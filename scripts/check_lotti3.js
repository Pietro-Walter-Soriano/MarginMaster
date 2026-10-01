/* check_lotti3.js — dumpa gli XML grezzi dei fornitori senza lotto visibile.
 * Cerca il file XML per id_sdi nella cartella data/reale/ e mostra le righe.
 * Uso: node scripts/check_lotti3.js --url="postgres://..."
 */
const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
const urlArg = args.find(a => a.startsWith("--url="));
if (!urlArg) { console.error("Uso: node scripts/check_lotti3.js --url=\"$DATABASE_URL_UNPOOLED\""); process.exit(1); }
const url = urlArg.slice(6).replace(/^"|"$/g, "");
const p = new Pool({ connectionString: url, ssl: { rejectUnauthorized: false } });

// ID SDI campione per ogni fornitore (dal check_lotti2)
const CAMPIONI = {
  "DULCIDEMA":  "18197990307",
  "DELYGEL":    "18201824358",
  "ITOLIVA":    "18050128727",
  "KELBA":      "18225856372",
  "MFC":        "18135288050",
  "VALERIO":    "18241294222",
};

const ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data", "reale");

function trovaXml(idSdi) {
  // Cerca ricorsivamente in data/reale/ un file che contenga l'id_sdi nel nome o nel contenuto
  if (!fs.existsSync(DATA_DIR)) return null;
  // prima prova nel nome file
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) { const r = walk(full); if (r) return r; }
      else if (f.endsWith(".xml") && f.includes(idSdi)) return full;
    }
    return null;
  };
  let found = walk(DATA_DIR);
  if (found) return found;
  // seconda prova: cerca nell'interno del file (più lento)
  const walk2 = (dir) => {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) { const r = walk2(full); if (r) return r; }
      else if (f.endsWith(".xml")) {
        try {
          const txt = fs.readFileSync(full, "utf8");
          if (txt.includes(idSdi)) return full;
        } catch(_) {}
      }
    }
    return null;
  };
  return walk2(DATA_DIR);
}

function estraiDettaglioLinee(xml) {
  // Estrae ogni blocco DettaglioLinee e mostra i campi rilevanti
  const blocchi = [];
  const re = /<DettaglioLinee>([\s\S]*?)<\/DettaglioLinee>/gi;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const b = m[1];
    const get = (tag) => { const t = new RegExp(`<${tag}>([^<]*)<\/${tag}>`,'i').exec(b); return t ? t[1].trim() : null; };
    const adg = [];
    const adgRe = /<AltriDatiGestionali>([\s\S]*?)<\/AltriDatiGestionali>/gi;
    let a;
    while ((a = adgRe.exec(b)) !== null) {
      const ab = a[1];
      const getA = (tag) => { const t = new RegExp(`<${tag}>([^<]*)<\/${tag}>`,'i').exec(ab); return t ? t[1].trim() : null; };
      adg.push({ tipo: getA("TipoDato"), testo: getA("RiferimentoTesto"), num: getA("RiferimentoNumero") });
    }
    blocchi.push({
      n: get("NumeroLinea"),
      desc: get("Descrizione"),
      qty: get("Quantita"),
      pu: get("PrezzoUnitario"),
      codTipo: (() => { const t = /<CodiceTipo>([^<]*)<\/CodiceTipo>/i.exec(b); return t ? t[1].trim() : null; })(),
      codVal: (() => { const t = /<CodiceValore>([^<]*)<\/CodiceValore>/i.exec(b); return t ? t[1].trim() : null; })(),
      adg,
    });
  }
  return blocchi;
}

async function main() {
  for (const [nome, idSdi] of Object.entries(CAMPIONI)) {
    console.log(`\n${"=".repeat(60)}\n=== ${nome} (id_sdi: ${idSdi}) ===`);
    const xmlPath = trovaXml(idSdi);
    if (!xmlPath) {
      console.log(`  XML non trovato in ${DATA_DIR}`);
      continue;
    }
    console.log(`  File: ${xmlPath}`);
    const xml = fs.readFileSync(xmlPath, "utf8");
    const linee = estraiDettaglioLinee(xml);
    linee.slice(0, 10).forEach(l => {
      console.log(`  n=${l.n} qty=${l.qty} | ${l.desc}`);
      if (l.codTipo || l.codVal) console.log(`    CodiceArticolo: tipo=${l.codTipo} val=${l.codVal}`);
      if (l.adg.length) l.adg.forEach(a => console.log(`    ADG: tipo=${a.tipo} testo=${a.testo} num=${a.num}`));
    });
  }
}

main().catch(e => { console.error(e.message); process.exit(1); }).finally(() => p.end());
