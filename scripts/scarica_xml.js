#!/usr/bin/env node
/* MEDUZA · scarica gli XML GREZZI sul disco e li tiene.
 *
 * Perche' esiste: `ingest.js` scaricava l'XML, ne estraeva le righe e poi lo
 * buttava. Cosi' ogni domanda nuova ("quanto e' il NETTO A PAGARE?", "c'e' una
 * ritenuta?", "che aliquota IVA?") richiede una passata di rete nuova, e la
 * risposta dipende da cosa il parser ha deciso di conservare quel giorno.
 * L'XML e' il documento fiscale: e' lui la verita', va tenuto.
 *
 *   node scripts/scarica_xml.js --giorni=45
 *
 * Scrive `data/reale/xml/<idSdi>.xml` (sbustato dal .p7m quando serve) e
 * `data/reale/indice.json` con i campi che il pannello dichiara, cosi' il
 * confronto pannello-vs-XML si fa senza rete.
 * Sola lettura verso Aruba. Non ricalcola nulla: separare lo scarico dal
 * calcolo e' esattamente cio' che mancava.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const PANNELLO = require(path.join(ROOT, "src", "aruba_panel.js"));
const FPA = require(path.join(ROOT, "src", "fatturapa.js"));

const TEN = require("./_tenant.js").percorsi(require("./_tenant.js").daArgv());
const OUT = TEN.reale;
const XMLDIR = path.join(OUT, "xml");
const dorme = ms => new Promise(r => setTimeout(r, ms));
const ora = () => new Date().toISOString();
function log(m) { console.log("[" + ora() + "] " + m); }

function credenziali() {
  let u = process.env.ARUBA_USER, p = process.env.ARUBA_PASS;
  if (!u || !p) {
    const f = path.join(TEN.aruba, "credenziali.json");
    if (fs.existsSync(f)) {
      const j = JSON.parse(fs.readFileSync(f, "utf8"));
      u = u || j.username; p = p || j.password;
    }
  }
  if (!u || !p) {
    console.error("✗ credenziali assenti: servono ARUBA_USER/ARUBA_PASS nell'ambiente\n" +
      "  oppure data/aruba/credenziali.json { username, password } con chmod 600.");
    process.exit(64);
  }
  return { u, p };
}

async function main() {
  const arg = (process.argv.find(a => a.startsWith("--giorni=")) || "--giorni=45").split("=")[1];
  const giorni = parseInt(arg, 10);
  if (!Number.isFinite(giorni) || giorni < 1) { console.error("✗ --giorni non valido"); process.exit(64); }

  /* Credenziali: ambiente prima, poi `data/aruba/credenziali.json` (chmod 600,
     fuori da git per .gitignore). Il file serve al cron notturno: un job che
     gira alle 3 non ha nessuno che digiti una password, e metterla in una riga
     di crontab la esporrebbe a `ps aux` e ai log del sistema. */
  const cred = credenziali();
  const u = cred.u, p = cred.p;

  fs.mkdirSync(XMLDIR, { recursive: true, mode: 0o700 });

  const ses = await PANNELLO.apriSessione(u, p, log);
  const al = new Date(), dal = new Date(Date.now() - giorni * 86400000);
  const lista = await PANNELLO.elencoRicevute(ses, dal, al, log);
  log("in finestra (data di RICEZIONE): " + lista.length + " fatture");

  /* ⚠️ L'INDICE SI FONDE, NON SI SOSTITUISCE.
     Qui c'era il difetto piu' pericoloso di tutta la pipeline, e non dava errore.
     `indice.json` conteneva le 8.000 voci dello scarico storico (--giorni=2200).
     Una passata notturna con --giorni=30 elenca ~130 fatture e RISCRIVEVA il file
     con quelle 130: le altre 7.870 perdevano `data_ricezione` e
     `pannello_totale_documento`. Conseguenza a valle, tutta silenziosa:
       · `leggi_xml.js` mette data_ricezione=null su 7.870 fatture ⇒ in Neon la
         colonna si azzera e ogni analisi per data di ricezione mente;
       · il controllo incrociato XML-vs-pannello (D-025), cioe' la prova che gli
         importi sono giusti al centesimo, scende da 8.000 confronti a 130;
       · nessuno stadio della pipeline fallisce: il cruscotto resta verde.
     L'indice e' uno STORICO cumulativo di metadati di trasporto. Le voci vecchie
     restano, quelle nuove si aggiungono, quelle riviste sovrascrivono la loro. */
  const idxPrec = new Map();
  const fIdxPrec = path.join(OUT, "indice.json");
  if (fs.existsSync(fIdxPrec)) {
    try {
      const j = JSON.parse(fs.readFileSync(fIdxPrec, "utf8"));
      for (const v of (j.voci || [])) if (v && v.idSdi) idxPrec.set(String(v.idSdi), v);
      log("indice precedente: " + idxPrec.size + " voci conservate (merge, non sovrascrittura)");
    } catch (e) {
      /* Un indice illeggibile non si ignora: sostituirlo con 130 voci sarebbe
         esattamente il danno che questo blocco esiste per evitare. */
      throw new Error("indice.json presente ma illeggibile (" + e.message + "): " +
        "mi fermo invece di ricostruirlo con la sola finestra corrente");
    }
  }

  const indice = [];
  let nuovi = 0, giaSuDisco = 0, errori = 0;

  for (const rec of lista) {
    const idSdi = rec.IdSdi != null ? String(rec.IdSdi) : ("id" + rec.Id);
    const dest = path.join(XMLDIR, idSdi + ".xml");
    let xml = null;

    if (fs.existsSync(dest)) { xml = fs.readFileSync(dest, "utf8"); giaSuDisco++; }
    else {
      try {
        const buf = await PANNELLO.scaricaXml(ses, rec);
        const testo = buf.toString("utf8");
        // il pannello serve l'XML nudo, ma se un giorno arriva firmato lo sbusto
        xml = testo.trimStart().startsWith("<") ? testo : (FPA.sbustaP7M(buf) || testo);
        fs.writeFileSync(dest, xml, { mode: 0o600 });
        nuovi++;
        await dorme(250);                       // cortesia verso il backend
      } catch (e) {
        errori++;
        indice.push({ idSdi, id: rec.Id, anno: rec._anno, errore: e.message });
        continue;
      }
    }

    /* Campi che il PANNELLO dichiara: servono come controparte indipendente per
       verificare che l'XML sia stato letto bene. Non sostituiscono l'XML. */
    indice.push({
      idSdi, id: rec.Id, anno: rec._anno,
      file: path.relative(ROOT, dest),
      sdi_filename: rec.SdiFileName || null,
      mittente: rec.Mittente || null,
      data_ricezione: rec._dataRicezione,
      data_documento: rec._dataDocumento,
      numero: rec.Numero != null ? String(rec.Numero) : null,
      tipo: rec.Tipo || null,
      /* `TotaleDocumento` del pannello = il "Netto a pagare" della griglia,
         IVA INCLUSA. E' il numero che Walter vede a schermo. */
      pannello_totale_documento: rec.TotaleDocumento != null ? rec.TotaleDocumento : null,
    });
  }

  /* Merge: la finestra corrente vince sulla voce vecchia con lo stesso idSdi
     (il pannello puo' aver corretto un totale), tutto il resto sopravvive. */
  for (const v of indice) if (v && v.idSdi) idxPrec.set(String(v.idSdi), v);
  const vociTotali = [...idxPrec.values()];

  fs.writeFileSync(path.join(OUT, "indice.json"),
    JSON.stringify({ quando: ora(), giorni, elencate: lista.length,
      scaricati_ora: nuovi, gia_su_disco: giaSuDisco, errori,
      voci_finestra: indice.length, voci_totali: vociTotali.length,
      voci: vociTotali }, null, 2),
    { mode: 0o600 });

  log("XML su disco: " + (nuovi + giaSuDisco) + " (nuovi " + nuovi + ", gia' presenti " + giaSuDisco + ") · errori " + errori);
  log("indice.json: " + indice.length + " voci dalla finestra, " + vociTotali.length + " voci in totale");
  console.log("\n✓ " + path.relative(ROOT, XMLDIR) + "/  ·  ✓ " + path.relative(ROOT, path.join(OUT, "indice.json")));
  if (errori) process.exit(3);
}

main().catch(e => { console.error("\n✗ " + (e && e.message ? e.message : e)); process.exit(1); });
