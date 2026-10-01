#!/usr/bin/env node
/* MEDUZA · INGESTIONE DA ZIP/CARTELLA — la rotta 4, quella che non puo' fallire.
 *
 *   node scripts/ingest_zip.js data/aruba/scarico.zip
 *   node scripts/ingest_zip.js data/aruba/xml/            # cartella
 *   node scripts/ingest_zip.js a.zip b.zip cartella/ --secco
 *
 * Perche' esiste: le rotte A e B (API documentata / backend del pannello) dipendono
 * da permessi Aruba che non controlliamo. Se il direct grant risponde
 * `unauthorized_client`, oggi pomeriggio restiamo a mani vuote con le credenziali
 * in mano. Questa rotta invece funziona SEMPRE, perche' l'unico prerequisito e'
 * un umano che nel pannello fa: Fatture ricevute → Seleziona tutti → Azioni →
 * Scarica XML. Cinque minuti al mese, zero credenziali sul Pi.
 *
 * ============================ LA DIFFERENZA CHE CONTA ============================
 * Lo ZIP del pannello NON porta i metadati di trasporto: non c'e' `idSdi`, non c'e'
 * la DATA DI RICEZIONE. Conseguenze dichiarate, non aggirate:
 *  1. la finestra temporale NON la applico qui. L'ha applicata l'umano scegliendo
 *     cosa selezionare nel pannello (dove il filtro E' sulla ricezione). Applicare
 *     un secondo filtro sulla data DOCUMENTO scarterebbe le fatture differite:
 *     esattamente il bug che `--giorni>=30` esiste per evitare.
 *  2. il dedup non puo' usare idSdi: uso `piva|numero|data`, che e' la chiave
 *     univoca fiscale (un cedente non emette due volte lo stesso numero nell'anno).
 *     E' piu' debole di idSdi e va detto: se il cliente ri-scarica lo stesso mese,
 *     le fatture si riconoscono; se un fornitore riusa un numero, no.
 *
 * ZIP letto con zlib nativo (central directory + inflateRaw): zero dipendenze e
 * nessun `unzip` di sistema da avere installato. Zip annidati inclusi: Aruba a
 * volte impacchetta uno zip per mese dentro lo zip grande.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "data", "reale");
const DIR = path.join(ROOT, "data", "aruba");
const LOG = path.join(DIR, "ingest.log");

const FPA = require(path.join(ROOT, "src", "fatturapa.js"));
const M = require(path.join(ROOT, "src", "match.js"));

const ora = () => new Date().toISOString();
function log(m) {
  const r = "[" + ora() + "] zip · " + m;
  console.log(r);
  try { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(LOG, r + "\n"); } catch (_) {}
}
const morte = (m, code) => { console.error("\n✗ " + m + "\n"); process.exit(code || 1); };

/* ======================================================= lettore ZIP nativo */
/* Si parte dall'End Of Central Directory e si scorre la central directory: e' il
 * modo corretto di leggere uno zip. Scandire i local header a caso funziona
 * finche' non incontri un descrittore di dati posticipato, e poi mente. */
function vociZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;                       // non e' uno zip
  let n = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  // zip64: i campi a 32 bit saturano a 0xffffffff e il vero offset sta nel record zip64
  if (off === 0xffffffff || n === 0xffff) {
    for (let i = eocd - 20; i >= 0; i--) {
      if (buf.readUInt32LE(i) === 0x07064b50) {             // zip64 locator
        const z = Number(buf.readBigUInt64LE(i + 8));
        if (buf.readUInt32LE(z) === 0x06064b50) {           // zip64 EOCD
          n = Number(buf.readBigUInt64LE(z + 32));
          off = Number(buf.readBigUInt64LE(z + 48));
        }
        break;
      }
    }
  }
  const voci = [];
  let p = off;
  for (let i = 0; i < n && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const metodo = buf.readUInt16LE(p + 10);
    const compressa = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const nome = buf.slice(p + 46, p + 46 + nl).toString("utf8");
    voci.push({ nome, metodo, compressa, lho });
    p += 46 + nl + el + cl;
  }
  return voci;
}

function estrai(buf, v) {
  if (buf.readUInt32LE(v.lho) !== 0x04034b50) throw new Error("local header assente per " + v.nome);
  const nl = buf.readUInt16LE(v.lho + 26), el = buf.readUInt16LE(v.lho + 28);
  const dati = v.lho + 30 + nl + el;
  const grezzo = buf.slice(dati, dati + v.compressa);
  if (v.metodo === 0) return grezzo;                       // stored
  if (v.metodo === 8) return zlib.inflateRawSync(grezzo);  // deflate
  throw new Error("metodo di compressione " + v.metodo + " non supportato (" + v.nome + ")");
}

/* ============================================ raccolta dei file da elaborare */
const eXml = n => /\.xml$/i.test(n);
const eP7m = n => /\.p7m$/i.test(n);
const eZip = n => /\.zip$/i.test(n);
const utile = n => !/(^|\/)__MACOSX\//.test(n) && !/(^|\/)\._/.test(n) &&
                   (eXml(n) || eP7m(n) || eZip(n));

/** Ritorna [{nome, buf}] per ogni XML trovato, scendendo negli zip annidati. */
function raccogli(nome, buf, prof, fuori) {
  if (prof > 4) { fuori.push({ nome, errore: "annidamento zip troppo profondo" }); return; }
  if (eZip(nome)) {
    const voci = vociZip(buf);
    if (!voci) { fuori.push({ nome, errore: "non e' uno zip leggibile" }); return; }
    for (const v of voci) {
      if (v.nome.endsWith("/") || !utile(v.nome)) continue;
      try { raccogli(v.nome, estrai(buf, v), prof + 1, fuori); }
      catch (e) { fuori.push({ nome: v.nome, errore: e.message }); }
    }
    return;
  }
  fuori.push({ nome, buf });
}

function daPercorso(p, fuori) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const f of fs.readdirSync(p).sort()) {
      const q = path.join(p, f);
      if (fs.statSync(q).isDirectory()) daPercorso(q, fuori);
      else if (utile(f)) daPercorso(q, fuori);
    }
    return;
  }
  raccogli(path.basename(p), fs.readFileSync(p), 0, fuori);
}

/* =============================================================== elaborazione */
function xmlDa(nome, buf) {
  if (eP7m(nome)) {
    const x = FPA.sbustaP7M(buf);
    if (!x) throw new Error("busta di firma .p7m illeggibile: nessun XML dentro");
    return x;
  }
  // qualche pannello consegna XML dichiarati .xml ma con busta dentro: si prova comunque
  const s = buf.toString("utf8");
  if (/FatturaElettronica/.test(s)) return s;
  const x = FPA.sbustaP7M(buf);
  if (x) return x;
  throw new Error("nessun elemento FatturaElettronica nel file");
}

(function () {
  const argv = process.argv.slice(2);
  const secco = argv.includes("--secco");
  const percorsi = argv.filter(a => !a.startsWith("--"));

  if (!percorsi.length) {
    morte(`serve almeno uno ZIP o una cartella.

  Come ottenere lo ZIP (5 minuti, nessuna credenziale in mano nostra):
    pannello Aruba → Fatture ricevute → filtra per data di RICEZIONE
    → Seleziona tutti → Azioni → Scarica XML

  Poi:
    node scripts/ingest_zip.js ~/Downloads/fatture.zip`, 64);
  }
  for (const p of percorsi) if (!fs.existsSync(p)) morte("percorso inesistente: " + p, 64);

  /* ---------------------------------------------------------- raccolta file */
  const trovati = [];
  for (const p of percorsi) daPercorso(p, trovati);
  const files = trovati.filter(t => t.buf);
  const scartiTrasporto = trovati.filter(t => t.errore);

  log("percorsi " + percorsi.length + " · file fattura trovati " + files.length +
      " · scarti di trasporto " + scartiTrasporto.length);
  if (!files.length)
    morte("nessun file .xml/.xml.p7m dentro i percorsi indicati.\n" +
          "  Non lo tratto come 'zero fatture': e' uno ZIP sbagliato o vuoto.\n" +
          (scartiTrasporto.length ? "  scarti: " + scartiTrasporto.slice(0, 5).map(s => s.nome + " → " + s.errore).join("; ") : ""), 2);

  /* ------------------------------------------------- parsing + dedup fiscale */
  /* Dedup incrementale su chiave fiscale, perche' lo ZIP non porta idSdi. Lo stato
   * vive nello stesso file delle altre rotte: chi ha gia' ingerito via API non
   * ri-ingerisce lo stesso mese via ZIP. */
  const statoF = path.join(OUT, "visti.json");
  let stato = { idSdi: [], chiavi: [] };
  try { stato = Object.assign(stato, JSON.parse(fs.readFileSync(statoF, "utf8"))); } catch (_) {}
  const viste = new Set(stato.chiavi || []);

  const fatture = [], avvisi = [], meta = [], errori = [];
  let duplicate = 0, nonAcquisto = 0;

  for (const f of files) {
    let ing;
    try { ing = FPA.ingerisci(xmlDa(f.nome, f.buf)); }
    catch (e) { errori.push({ filename: f.nome, errore: e.message }); continue; }
    if (!ing.fatture.length) { errori.push({ filename: f.nome, errore: "XML valido ma nessuna fattura estratta" }); continue; }

    for (const fa of ing.fatture) {
      const chiave = [(fa.piva || fa.fornitore || "?"), fa.numero, fa.data].join("|");
      if (viste.has(chiave)) { duplicate++; continue; }
      /* Le attive (fatture emesse da Meduza) non sono costi: se l'umano ha scaricato
       * anche il ciclo attivo, NON le sommo agli acquisti. Sarebbero ricavi, e i
       * ricavi hanno un'altra fonte (D3). */
      if (fa.e_acquisto === false) { nonAcquisto++; continue; }
      viste.add(chiave);
      fatture.push(fa);
      meta.push({ idSdi: null, filename: f.nome, firmato: eP7m(f.nome), tipo: fa.tipo_documento || null });
    }
    for (const a of ing.avvisi) avvisi.push(Object.assign({ filename: f.nome }, a));
  }

  if (!fatture.length)
    morte("ZERO fatture nuove da questi file (" + duplicate + " gia' viste, " +
          nonAcquisto + " non d'acquisto, " + errori.length + " illeggibili).\n" +
          "  Non e' un successo. Se il pannello ne mostra di piu' nel periodo, il difetto e' qui.", 2);

  /* --------------------------------------------------- classificazione L1+L2 */
  const tass = require(path.join(ROOT, "config", "tassonomia.json"));
  const conti = require(path.join(ROOT, "config", "conti.json"));
  const ctx = { indice: M.costruisci(tass), tassonomia: tass, conti };

  const perSeed = fatture.map(f => ({
    data: f.data, numero: f.numero, fornitore: f.fornitore, piva: f.piva,
    e_nota_credito: !!f.e_nota_credito, e_acquisto: f.e_acquisto !== false,
    righe: (f.righe || []).map(r => ({
      descrizione: r.descrizione, unita: r.unita, qty: r.qty, totale: r.totale,
      prezzo_unitario: r.prezzo_unitario, codice_articolo: r.codice_articolo, e_merce: r.e_merce,
    })),
  }));
  const cls = M.classificaFatture(perSeed, ctx);

  const date = perSeed.map(f => f.data).filter(Boolean).sort();

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "fatture.json"), JSON.stringify({
    quando: ora(),
    rotta: "D (ZIP dal pannello, export manuale)",
    /* La finestra NON e' una nostra scelta: e' la selezione fatta nel pannello.
       Scrivo cosa copre davvero, cioe' le date documento viste, e dichiaro che il
       filtro sulla ricezione l'ha applicato un umano a monte. */
    finestra: {
      dal: date[0] || null, al: date[date.length - 1] || null,
      base: "data documento (lo ZIP non porta la data di ricezione)",
      filtro: "selezione manuale nel pannello Aruba, sulla data di ricezione",
    },
    conteggi: {
      elencate: files.length, scaricate: fatture.length,
      duplicate, non_acquisto: nonAcquisto,
      errori: errori.length + scartiTrasporto.length,
      fatture: fatture.length, righe: cls.righe.length,
    },
    errori: errori.concat(scartiTrasporto.map(s => ({ filename: s.nome, errore: s.errore }))),
    avvisi, meta, fatture: perSeed,
  }, null, 2), { mode: 0o600 });

  const coda = cls.coda.lista ? cls.coda.lista() : [];
  fs.writeFileSync(path.join(OUT, "classificate.json"), JSON.stringify({
    quando: ora(), contatore: cls.contatore,
    coda: coda.map(v => ({ descrizione: v.descrizione, n: v.n, euro: v.euro,
      motivo: v.motivo, prima: v.prima, ultima: v.ultima,
      fornitori: v.fornitori ? [...v.fornitori] : [] })),
    righe: cls.righe.map(r => ({
      data: r.riga.data, fornitore: r.riga.fornitore_nome, descrizione: r.riga.descrizione,
      unita: r.riga.unita, qty: r.riga.qty, totale: r.riga.totale,
      ok: r.ok, conto: r.conto, conto_fonte: r.conto_fonte,
      categoria: r.categoria, sottocategoria: r.sottocategoria,
      codice: r.L2 && r.L2.ok ? r.L2.codice : null,
      nome: r.L2 && r.L2.ok ? r.L2.nome : null,
      metodo: r.L2 && r.L2.ok ? r.L2.metodo : null,
      score: r.L2 && r.L2.ok ? r.L2.score : null,
      motivo: r.ok ? null : (r.L2.ok ? r.L1.motivo : r.L2.motivo),
      avvisi: (r.L2 && r.L2.avvisi) || [],
    })),
  }, null, 2), { mode: 0o600 });

  fs.writeFileSync(statoF, JSON.stringify({
    aggiornato: ora(), idSdi: stato.idSdi || [], chiavi: [...viste],
  }, null, 2), { mode: 0o600 });

  const c = cls.contatore;
  log("CLASSIFICAZIONE — righe " + c.righe_totali + " · contabile " + c.copertura_contabile_pct +
      "% · referenze sulla merce " + c.copertura_referenze_pct + "% · in coda " +
      c.righe_merce_in_coda + " righe di merce (" + c.euro_merce_in_coda + " €)");

  console.log(`
✓ data/reale/fatture.json      ${fatture.length} fatture, ${cls.righe.length} righe (${date[0]} → ${date[date.length - 1]})
✓ data/reale/classificate.json contabile ${c.copertura_contabile_pct}% · referenze ${c.copertura_referenze_pct}% · coda ${c.righe_merce_in_coda} righe di merce
✓ data/reale/visti.json        ${viste.size} chiavi fiscali note (le prossime passate sono incrementali)`);
  if (duplicate) console.log(`  ${duplicate} fatture gia' viste, saltate`);
  if (nonAcquisto) console.log(`  ${nonAcquisto} documenti NON d'acquisto scartati (le attive non sono costi)`);
  if (errori.length + scartiTrasporto.length) {
    console.log(`  ⚠️  ${errori.length + scartiTrasporto.length} file illeggibili — elencati in data/reale/fatture.json:`);
    errori.slice(0, 5).forEach(e => console.log("     · " + e.filename + ": " + e.errore));
  }

  if (secco) { console.log("\n(--secco: non ricostruisco il cruscotto)"); return; }
  console.log("");
  const { spawnSync } = require("child_process");
  const r = spawnSync(process.execPath, [path.join(__dirname, "build_reale.js")], { stdio: "inherit", cwd: ROOT });
  process.exitCode = r.status === 0 ? 0 : (r.status || 1);
})();
