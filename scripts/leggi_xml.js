#!/usr/bin/env node
/* MEDUZA · legge gli XML GIA' SU DISCO e produce data/reale/fatture.json.
 *
 *   node scripts/leggi_xml.js                 # tutto quello che c'e' su disco
 *   node scripts/leggi_xml.js --anni=2025,2026
 *   node scripts/leggi_xml.js --dal=2024-01-01 --al=2026-12-31
 *
 * ZERO RETE, ZERO CREDENZIALI.
 *
 * Perche' esiste (il buco che chiude): D-025 ha separato lo scarico dal calcolo, ma
 * a metà. `scarica_xml.js` mette gli XML sul disco, `riclassifica.js` classifica
 * `fatture.json`, `build_reale.js` costruisce il cruscotto — e in mezzo mancava chi
 * trasforma 6878 XML in `fatture.json`. L'unico codice che lo faceva viveva dentro
 * `ingest.js`, cioe' dentro lo scarico: per rileggere lo storico servivano di nuovo
 * le credenziali e 6878 chiamate di rete. `notturno.sh` chiamava questo file da
 * ieri; non esisteva.
 *
 * Tre mestieri, tre comandi (D-025 + D-027):
 *   scarica_xml.js   rete      → data/reale/xml/<idSdi>.xml + indice.json
 *   leggi_xml.js     disco     → data/reale/fatture.json          ← QUESTO
 *   riclassifica.js  disco     → data/reale/classificate.json
 *   build_reale.js   disco     → dist/meduza-cruscotto-reale.html
 *
 * REGOLE (ereditate, non negoziabili)
 *  - `indice.json` e' la controparte INDIPENDENTE: il pannello dichiara un totale,
 *    l'XML ne dichiara un altro. Se divergono lo conto e lo dico (D-025). Non
 *    "aggiusto" l'XML sul pannello: l'XML e' il documento fiscale.
 *  - il totale fattura e' il NETTO A PAGARE (DatiPagamento/ImportoPagamento), non
 *    ImportoTotaleDocumento (D-025).
 *  - le ATTIVE non sono costi: `e_acquisto === false` si scarta e si conta.
 *  - dedup su idSdi, che e' il nome del file.
 *  - "zero fatture" non e' un successo: exit != 0.
 *  - il CESSIONARIO viene contato: se in archivio ci sono fatture intestate a una
 *    partita IVA diversa da quella del locale, sommarle sarebbe un errore di
 *    perimetro invisibile a valle. Le mostro, non le nascondo.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const REALE = require("./_tenant.js").percorsi(require("./_tenant.js").daArgv()).reale;
const XMLDIR = path.join(REALE, "xml");
const FPA = require(path.join(ROOT, "src", "fatturapa.js"));

const ora = () => new Date().toISOString();
const r2 = n => Math.round(n * 100) / 100;
const eur = n => (n == null ? "n/d" : n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €");
const morte = (m, code) => { console.error("\n✗ " + m + "\n"); process.exit(code || 1); };
const arg = k => {
  const a = process.argv.slice(2).find(x => x.startsWith("--" + k + "="));
  return a ? a.split("=").slice(1).join("=") : null;
};

/* ------------------------------------------------------------------ ingresso */
if (!fs.existsSync(XMLDIR)) morte(
  "manca data/reale/xml/ — serve prima uno scarico:\n" +
  "    node scripts/scarica_xml.js --giorni=2200", 64);

const fIdx = path.join(REALE, "indice.json");
let IDX = null;
if (fs.existsSync(fIdx)) { try { IDX = JSON.parse(fs.readFileSync(fIdx, "utf8")); } catch (_) { IDX = null; } }

/* L'indice e' la fonte dei metadati di TRASPORTO (data di ricezione, totale
   dichiarato dal pannello). Se manca, si legge comunque il disco: si perde il
   controllo incrociato e la data di ricezione, e lo si dichiara. */
const meta = new Map();
if (IDX && Array.isArray(IDX.voci))
  for (const v of IDX.voci) if (v.idSdi && !v.errore) meta.set(String(v.idSdi), v);

const files = fs.readdirSync(XMLDIR).filter(f => f.endsWith(".xml")).sort();
if (!files.length) morte("data/reale/xml/ e' vuota. Non e' 'zero fatture': e' uno scarico mai fatto.", 2);

const anniFiltro = arg("anni") ? new Set(arg("anni").split(",").map(s => s.trim())) : null;
const dal = arg("dal"), al = arg("al");

console.log("[" + ora() + "] file XML sul disco: " + files.length +
  (IDX ? " · indice con " + meta.size + " voci di trasporto" : " · ⚠ indice.json assente: nessun controllo incrociato"));

/* ------------------------------------------------------------------- lettura */
const fatture = [];         // forma `perSeed`, quella che riclassifica.js si aspetta
const avvisi = [], errori = [], metaOut = [];
const cessionari = new Map();
const visti = new Set();
let nonAcquisto = 0, duplicate = 0, fuoriFinestra = 0, senzaMeta = 0;
let scostamenti = [], confronti = 0, spiegatiDaRitenuta = 0;
let conRitenuta = 0, ritenuteTot = 0, nettoDaTotale = 0, ritenutaDedotta = 0;
const perAnno = new Map();

let n = 0;
for (const nome of files) {
  n++;
  if (n % 1000 === 0) console.log("[" + ora() + "] lette " + n + "/" + files.length + " · fatture " + fatture.length);

  const idSdi = nome.replace(/\.xml$/, "");
  const mv = meta.get(idSdi) || null;
  if (!mv) senzaMeta++;

  if (anniFiltro && mv && !anniFiltro.has(String(mv.anno))) { fuoriFinestra++; continue; }

  let raw;
  try { raw = fs.readFileSync(path.join(XMLDIR, nome), "utf8"); }
  catch (e) { errori.push({ idSdi, errore: "illeggibile: " + e.message }); continue; }
  /* Lo scarico sbusta i .p7m, ma un file arrivato per altra via puo' essere firmato. */
  const xml = raw.trimStart().startsWith("<") ? raw : (FPA.sbustaP7M(raw) || raw);

  let ing;
  try { ing = FPA.ingerisci(xml); }
  catch (e) { errori.push({ idSdi, errore: e.message }); continue; }
  if (!ing.fatture.length) { errori.push({ idSdi, errore: "XML valido ma nessuna fattura estratta" }); continue; }

  /* Chi e' il cessionario: perimetro, non curiosita'. */
  const ces = ing.parsed && ing.parsed.cessionario ? ing.parsed.cessionario : null;
  const kces = ces ? ((ces.piva || ces.cf || "?") + " · " + (ces.nome || "?")) : "(assente)";
  const cc = cessionari.get(kces) || { n: 0, euro: 0 };
  cc.n++;
  cessionari.set(kces, cc);

  for (const fa of ing.fatture) {
    /* Un file, di norma, una fattura: la chiave e' l'idSdi. Se un lotto ne porta
       piu' d'una, l'indice discrimina col numero documento. */
    const chiave = ing.fatture.length > 1 ? idSdi + "#" + fa.numero : idSdi;
    if (visti.has(chiave)) { duplicate++; continue; }

    if (fa.e_acquisto === false) { nonAcquisto++; continue; }

    const dataDoc = fa.data || (mv && mv.data_documento) || null;
    if (dal && dataDoc && dataDoc < dal) { fuoriFinestra++; continue; }
    if (al && dataDoc && dataDoc > al) { fuoriFinestra++; continue; }

    visti.add(chiave);

    const netto = fa.netto_a_pagare != null ? fa.netto_a_pagare : fa.importo_totale;
    cc.euro = r2(cc.euro + (netto || 0));

    /* Controllo incrociato XML vs pannello (D-025). Tolleranza al centesimo, con
       segno gestito: sulle note di credito il pannello mostra il valore assoluto.

       ⚠️ Il pannello Aruba mostra in griglia ImportoTotaleDocumento, che e' LORDO
       di ritenuta d'acconto; noi teniamo il NETTO A PAGARE, che e' il numero che
       si paga davvero. Confrontarli nudi vuol dire chiamare "scostamento" una
       differenza dovuta per legge: su DR.ALBRIZIO 2023-08-10 il Δ era 505,50 €,
       cioe' esattamente la RT01 al 20% (2.701,39 + 505,50 = 3.206,89). Un allarme
       che suona quando tutto e' corretto e' peggio di nessun allarme: insegna a
       ignorarlo, e cosi' il giorno del disallineamento vero nessuno guarda.
       Quindi si confronta a parita' di grandezza, riportando il netto a lordo. */
    if (mv && mv.pannello_totale_documento != null && netto != null) {
      confronti++;
      const p = Number(mv.pannello_totale_documento);
      const rit = fa.ritenuta || 0;
      const lordo = r2(netto + (netto < 0 ? -rit : rit));
      const d = Math.min(
        Math.abs(lordo - p), Math.abs(Math.abs(lordo) - Math.abs(p)),
        /* anche il netto nudo: alcuni fornitori scrivono il pannello al netto */
        Math.abs(netto - p), Math.abs(Math.abs(netto) - Math.abs(p)));
      if (d > 0.011) scostamenti.push({ idSdi, numero: fa.numero, data: dataDoc,
        fornitore: fa.fornitore, xml_netto: r2(netto), ritenuta: r2(rit),
        xml_lordo: lordo, pannello: r2(p), delta: r2(lordo - p) });
      else if (rit) spiegatiDaRitenuta++;
    }

    if (fa.ritenuta) { conRitenuta++; ritenuteTot = r2(ritenuteTot + fa.ritenuta); }
    if (fa.netto_da_totale) nettoDaTotale++;
    if (fa.netto_ritenuta_dedotta) ritenutaDedotta++;

    const anno = (dataDoc || "????").slice(0, 4);
    const pa = perAnno.get(anno) || { fatture: 0, euro: 0, righe: 0 };
    pa.fatture++; pa.euro = r2(pa.euro + (netto || 0)); pa.righe += (fa.righe || []).length;
    perAnno.set(anno, pa);

    fatture.push({
      idSdi,
      data: dataDoc,
      data_ricezione: mv ? mv.data_ricezione : null,
      numero: fa.numero,
      tipo_documento: fa.tipo_documento || (mv ? mv.tipo : null),
      fornitore: fa.fornitore,
      piva: fa.piva,
      e_nota_credito: !!fa.e_nota_credito,
      e_acquisto: fa.e_acquisto !== false,
      netto_a_pagare: fa.netto_a_pagare,
      netto_da_totale: fa.netto_da_totale,
      netto_ritenuta_dedotta: fa.netto_ritenuta_dedotta || 0,
      ritenuta: fa.ritenuta || 0,
      importo_totale: fa.importo_totale,
      /* Segnali di LUOGO. Devono arrivare a valle o l'attribuzione del centro
         resta cieca: Meduza e Tuka hanno la stessa P.IVA, quindi senza questi
         campi `riclassifica.js` puo' solo dire "non attribuito" su tutto. */
      cessionario_nome: fa.cessionario_nome || null,
      /* Perimetro (D-038): la P.IVA a cui la fattura e' intestata viaggia con la
         fattura fino al database. Il conteggio qui sotto la mostra a schermo, ma
         `sync.js` non legge lo schermo: senza questo campo `tenant.piva` resta NULL
         e la guardia sul perimetro vive solo in questo script. */
      cessionario_piva: fa.cessionario_piva || null,
      cessionario_sede: fa.cessionario_sede || null,
      indirizzo_resa: fa.indirizzo_resa || null,
      causale: fa.causale || null,
      pannello_totale: mv ? mv.pannello_totale_documento : null,
      scadenza: (fa.dati_pagamento && fa.dati_pagamento.length && fa.dati_pagamento[0].scadenza) || null,
      righe: (fa.righe || []).map(r => ({
        descrizione: r.descrizione, unita: r.unita, qty: r.qty, totale: r.totale,
        prezzo_unitario: r.prezzo_unitario, codice_articolo: r.codice_articolo,
        aliquota_iva: r.aliquota_iva, e_merce: r.e_merce,
        /* altri_dati_gestionali: necessario per estrarre il lotto fornitore in sync.js.
           Inclusi solo se presenti, per non gonfiare fatture.json con array vuoti. */
        altri_dati_gestionali: (r.altri_dati_gestionali && r.altri_dati_gestionali.length)
          ? r.altri_dati_gestionali : undefined,
      })),
    });
    metaOut.push({ idSdi, anno, tipo: fa.tipo_documento || null, firmato: false });
  }
  for (const a of ing.avvisi) avvisi.push(Object.assign({ idSdi }, a));
}

if (!fatture.length) morte(
  "ZERO fatture d'acquisto estratte da " + files.length + " file (" +
  nonAcquisto + " non d'acquisto, " + duplicate + " duplicate, " + errori.length + " illeggibili).\n" +
  "  Non lo tratto come successo.", 2);

/* ------------------------------------------------------------------ scrittura */
const date = fatture.map(f => f.data).filter(Boolean).sort();
const ric = fatture.map(f => f.data_ricezione).filter(Boolean).sort();
const righe = fatture.reduce((t, f) => t + f.righe.length, 0);
const totale = r2(fatture.reduce((t, f) => t + (f.netto_a_pagare != null ? f.netto_a_pagare : (f.importo_totale || 0)), 0));

fs.writeFileSync(path.join(REALE, "fatture.json"), JSON.stringify({
  quando: ora(),
  rotta: "E (lettura dal disco: data/reale/xml/, nessuna rete)",
  finestra: {
    dal: date[0] || null, al: date[date.length - 1] || null,
    base: "data documento",
    ricezione_dal: ric[0] || null, ricezione_al: ric[ric.length - 1] || null,
    filtro: (anniFiltro ? "anni=" + [...anniFiltro].join(",") : "") + (dal || al ? " dal=" + dal + " al=" + al : "") || "tutto il disco",
  },
  conteggi: {
    file_su_disco: files.length, elencate: files.length, scaricate: fatture.length,
    fatture: fatture.length, righe,
    duplicate, non_acquisto: nonAcquisto, fuori_finestra: fuoriFinestra,
    senza_metadati_trasporto: senzaMeta, errori: errori.length,
    confronti_col_pannello: confronti, scostamenti: scostamenti.length,
    con_ritenuta: conRitenuta, netto_da_totale: nettoDaTotale,
    netto_con_ritenuta_dedotta: ritenutaDedotta,
  },
  controllo_incrociato: {
    fonte: "indice.json · pannello_totale_documento (LORDO) vs XML netto_a_pagare + ritenuta",
    nota: "Il pannello mostra ImportoTotaleDocumento, lordo di ritenuta d'acconto. " +
      "Il confronto riporta il netto a lordo, altrimenti ogni fattura di un professionista " +
      "apparirebbe come scostamento.",
    confronti, spiegati_da_ritenuta: spiegatiDaRitenuta,
    scostamenti: scostamenti.slice(0, 200),
  },
  ritenuta_acconto: {
    fatture: conRitenuta, totale: ritenuteTot,
    nota: "netto_a_pagare = totale documento - ritenuta, su ENTRAMBI i rami di calcolo. " +
      "Il ripiego su ImportoTotaleDocumento (fatture senza DatiPagamento) prima non la " +
      "deduceva: costo sovrastimato in silenzio.",
  },
  per_anno: [...perAnno.entries()].sort().map(([a, v]) => Object.assign({ anno: a }, v)),
  cessionari: [...cessionari.entries()].sort((a, b) => b[1].euro - a[1].euro)
    .map(([k, v]) => ({ cessionario: k, fatture: v.n, euro: v.euro })),
  errori, avvisi, meta: metaOut, fatture,
}, null, 2), { mode: 0o600 });

/* --------------------------------------------------------------------- report */
console.log("");
console.log("  LETTURA DAL DISCO  ·  " + files.length + " file  →  " + fatture.length + " fatture d'acquisto, " + righe + " righe");
console.log("  finestra documento " + (date[0] || "?") + " → " + (date[date.length - 1] || "?") +
            "   ·   ricezione " + (ric[0] || "?") + " → " + (ric[ric.length - 1] || "?"));
console.log("  totale netto a pagare: " + eur(totale));
console.log("");
console.log("  Per anno (data documento):");
for (const [a, v] of [...perAnno.entries()].sort())
  console.log("     " + a + "   " + String(v.fatture).padStart(5) + " fatture  " + eur(v.euro).padStart(16) + "  " + String(v.righe).padStart(6) + " righe");
console.log("");
console.log("  Scartate: " + nonAcquisto + " non d'acquisto (attive/autofatture in uscita) · " +
            duplicate + " duplicate · " + fuoriFinestra + " fuori finestra · " + errori.length + " illeggibili");
if (senzaMeta) console.log("  ⚠ " + senzaMeta + " file senza voce in indice.json: nessuna data di ricezione, nessun controllo incrociato");

console.log("");
if (confronti) {
  const pct = ((confronti - scostamenti.length) / confronti * 100).toFixed(2);
  console.log("  CONTROLLO INCROCIATO col pannello: " + confronti + " confronti · " +
              scostamenti.length + " scostamenti · " + pct + "% identici al centesimo");
  if (spiegatiDaRitenuta) console.log("     " + spiegatiDaRitenuta + " quadrano solo tenendo conto della ritenuta d'acconto (pannello = lordo)");
  scostamenti.slice(0, 8).forEach(s => console.log("     · " + s.data + " " + (s.fornitore || "?").slice(0, 28) +
    " n." + s.numero + "  XML " + eur(s.xml_lordo) + " vs pannello " + eur(s.pannello) + "  Δ " + eur(s.delta)));
  if (scostamenti.length > 8) console.log("     … altri " + (scostamenti.length - 8) + " in data/reale/fatture.json");
} else console.log("  ⚠ nessun confronto col pannello possibile (indice.json assente o senza totali)");

console.log("");
console.log("  CESSIONARIO (a chi sono intestate) — se non e' uno solo, il perimetro va deciso:");
/* CRITERIO D'USCITA DI D-038, verificato a ogni lettura e non affidato alla memoria:
   il perimetro e' la partita IVA. Una P.IVA cessionaria diversa da quella del gruppo
   significa che un'attivita' si e' separata fiscalmente, e da quel momento sommare
   tutto in un unico cruscotto e' un errore di perimetro. Va urlato qui, dove si
   leggono i documenti, non scoperto tre mesi dopo guardando un totale che non torna. */
{
  const pive = new Set();
  for (const k of cessionari.keys()) {
    const p = String(k).split(" \u00b7 ")[0].replace(/^IT/, "").trim();
    if (p && p !== "?" && p !== "(assente)") pive.add(p);
  }
  if (pive.size > 1)
    console.log("\n  \u26a0 PIU' DI UNA P.IVA CESSIONARIA: " + [...pive].join(", ") +
      "\n     D-038 (perimetro = partita IVA) DECADE: il cruscotto non puo' piu' sommare " +
      "tutto in un gruppo solo.\n     Riattivare l'attribuzione per centro in " +
      "riclassifica.js (attribuzione_centro.in_uso).");
}

for (const [k, v] of [...cessionari.entries()].sort((a, b) => b[1].euro - a[1].euro).slice(0, 8))
  console.log("     " + String(v.n).padStart(5) + " fatt.  " + eur(v.euro).padStart(16) + "   " + k);

console.log("");
console.log("  RITENUTA D'ACCONTO: " + conRitenuta + " fatture · " + eur(ritenuteTot) +
            "  (dedotta dal netto su entrambi i rami)");
console.log("  Netto preso dal totale documento (nessun DatiPagamento): " + nettoDaTotale +
            " fatture, di cui " + ritenutaDedotta + " con ritenuta dedotta a mano");

if (avvisi.length) {
  const perCod = new Map();
  for (const a of avvisi) perCod.set(a.codice, (perCod.get(a.codice) || 0) + 1);
  console.log("");
  console.log("  Avvisi FatturaPA: " + avvisi.length + " — " +
    [...perCod.entries()].sort((a, b) => b[1] - a[1]).map(([c, k]) => c + " x" + k).join(" · "));
}

console.log("\n✓ data/reale/fatture.json   " + fatture.length + " fatture, " + righe + " righe");
console.log("  Prossimo passo:  node scripts/riclassifica.js  &&  node scripts/build_reale.js");
if (errori.length) {
  console.log("\n  ⚠ " + errori.length + " file illeggibili:");
  errori.slice(0, 5).forEach(e => console.log("     · " + e.idSdi + ": " + e.errore));
}
