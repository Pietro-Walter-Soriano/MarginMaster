#!/usr/bin/env node
/* MEDUZA · carica sul database il documento ORIGINALE di ogni fattura (D-075).
 *
 *   node scripts/carica_documenti.js --url=postgres://…   # solo i nuovi o cambiati
 *   node scripts/carica_documenti.js --prova              # misura e basta: niente database
 *
 * Legge data/reale/xml/<idSdi>.xml (li scarica scarica_xml.js) e li scrive in
 * `fattura_documento`, compressi e SENZA il contenuto degli allegati. ZERO RETE VERSO
 * ARUBA. Il pulsante "Apri fattura" del sito legge da qui, e il sito non chiama mai Aruba:
 * l'API ufficiale col PDF non e' attiva su questo account, quella in uso e' il backend del
 * pannello, e le credenziali stanno solo sul Pi (D-019, D-075).
 *
 * PERCHE' SI TOGLIE IL CONTENUTO DEGLI ALLEGATI. 1.429 fatture su 8.045 portano dentro un
 * PDF di cortesia del fornitore, in base64: 296 MB su 380 (misurato sul Pi il 30/09). Il
 * resto dell'XML, cioe' la fattura con valore fiscale, pesa 83 MB e compresso una decina.
 * L'elemento <Attachment> resta, vuoto, e nome, formato e peso finiscono in `allegati`: la
 * pagina dice che l'allegato esiste e dove sta, invece di fingere che non ci sia.
 *
 * I BYTE RESTANO QUELLI DEL FILE. Il taglio si fa sulla vista latin1 del buffer, che
 * mappa ogni byte su un carattere e torna identica: un XML senza allegati arriva sul
 * database uguale al file byte per byte, qualunque codifica dichiari (check_documenti.js).
 *
 * IDEMPOTENTE E RIPRENDIBILE. Si confronta lo sha256 del file con quello gia' caricato:
 * rilanciarlo non riscrive niente. Ogni blocco e' un INSERT a se': se la connessione cade a
 * meta' del primo caricamento, il giro dopo riparte da dove si era fermato.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const FPA = require("../src/fatturapa.js");

const ROOT = path.join(__dirname, "..");
const XMLDIR = path.join(require("./_tenant.js").percorsi(require("./_tenant.js").daArgv()).reale, "xml");
const LOTTO = 200;      // ~2-3 KB compressi a documento: ~0,5 MB per INSERT

const morte = m => { console.error("\n✗ " + m + "\n"); process.exit(1); };

/* Apertura e chiusura di un elemento, con o senza prefisso di namespace (p:, ns2:, ...).
 * `<NomeAttachment>` non combacia con "Attachment": dopo "<" il prefisso deve finire in ":". */
const APRE = n => "<(?:[A-Za-z_][\\w.-]*:)?" + n + "(?:\\s[^>]*)?>";
const CHIUDE = n => "</(?:[A-Za-z_][\\w.-]*:)?" + n + "\\s*>";

function testo(blocco, nome) {
  const m = blocco.match(new RegExp(APRE(nome) + "([\\s\\S]*?)" + CHIUDE(nome)));
  return m ? FPA.unent(Buffer.from(m[1], "latin1").toString("utf8")).trim() || null : null;
}

/** buffer del file -> { xml: Buffer senza contenuto degli allegati, allegati: [...], firmato } */
function prepara(buf) {
  let b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  let firmato = false;
  /* Come leggi_xml.js: lo scarico sbusta i .p7m, ma un file arrivato per altra via puo'
     essere ancora firmato. Il BOM UTF-8, visto in latin1, sono tre caratteri. */
  if (!/^(?:\xEF\xBB\xBF)?\s*</.test(b.toString("latin1", 0, 256))) {
    const x = FPA.sbustaP7M(b);
    if (!x) throw new Error("non e' un XML e non contiene una FatturaElettronica");
    b = Buffer.from(x, "utf8");
    firmato = true;
  }
  const s = b.toString("latin1");
  const allegati = [];
  for (const m of s.matchAll(new RegExp(APRE("Allegati") + "([\\s\\S]*?)" + CHIUDE("Allegati"), "g"))) {
    const a = m[1].match(new RegExp(APRE("Attachment") + "([\\s\\S]*?)" + CHIUDE("Attachment")));
    const b64 = a ? a[1].replace(/\s+/g, "") : "";
    const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
    allegati.push({
      nome: testo(m[1], "NomeAttachment"),
      formato: testo(m[1], "FormatoAttachment"),
      descrizione: testo(m[1], "DescrizioneAttachment"),
      byte: Math.max(0, Math.floor(b64.length * 3 / 4) - pad),
    });
  }
  const t = s.replace(new RegExp("(" + APRE("Attachment") + ")[\\s\\S]*?(" + CHIUDE("Attachment") + ")", "g"), "$1$2");
  return { xml: t.length === s.length ? b : Buffer.from(t, "latin1"), allegati, firmato };
}

const mb = x => (x / 1048576).toLocaleString("it-IT", { maximumFractionDigits: 1 }) + " MB";

async function main() {
  const argv = process.argv.slice(2);
  /* slice e non split("="): un URL di Neon ha "=" nei parametri (?sslmode=require). */
  const opz = k => { const a = argv.find(x => x.startsWith("--" + k + "=")); return a ? a.slice(k.length + 3) : null; };
  const prova = argv.includes("--prova");
  const tenant = opz("tenant") || "meduza";

  if (!fs.existsSync(XMLDIR)) morte("manca " + path.relative(ROOT, XMLDIR) + ": gli XML li scarica scarica_xml.js, sul Pi");
  const nomi = fs.readdirSync(XMLDIR).filter(f => f.endsWith(".xml")).sort();

  let cli = null;
  const gia = new Map();
  if (!prova) {
    /* Nessun default su .env.local, come sync.js: si scrive su un database solo col gesto
       esplicito di nominarlo. Un URL vuoto (la variabile non letta) si ferma qui. */
    const url = (opz("url") || process.env.DATABASE_URL || "").replace(/^["']|["']$/g, "");
    if (!url) morte("manca --url=… (o DATABASE_URL): nessun database di default");
    const { Client } = require("pg");
    const locale = /localhost|127\.0\.0\.1/.test(url);
    cli = new Client({ connectionString: url, application_name: "meduza-documenti",
      ssl: locale ? false : { rejectUnauthorized: true } });
    await cli.connect();
    console.log("→ " + url.replace(/\/\/[^@]*@/, "//<credenziali>@").split("?")[0]);
    try {
      const r = await cli.query("SELECT id_sdi, sha256 FROM fattura_documento WHERE tenant_id=$1", [tenant]);
      for (const x of r.rows) gia.set(x.id_sdi, x.sha256);
    } catch (e) {
      if (e && e.code === "42P01") morte("manca la tabella fattura_documento: prima node scripts/sync.js --schema --url=…");
      throw e;
    }
  }

  const da = [], errori = [];
  let invariati = 0, conAllegati = 0, firmati = 0, byteFile = 0, byteXml = 0, byteGz = 0;
  for (const nome of nomi) {
    const id = nome.slice(0, -4);
    let buf;
    try { buf = fs.readFileSync(path.join(XMLDIR, nome)); }
    catch (e) { errori.push(id + ": illeggibile (" + e.code + ")"); continue; }
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    if (gia.get(id) === sha) { invariati++; continue; }
    let p;
    try { p = prepara(buf); }
    catch (e) { errori.push(id + ": " + e.message); continue; }
    const gz = zlib.gzipSync(p.xml, { level: 9 });
    byteFile += buf.length; byteXml += p.xml.length; byteGz += gz.length;
    if (p.allegati.length) conAllegati++;
    if (p.firmato) firmati++;
    da.push([id, gz, sha, buf.length, JSON.stringify(p.allegati)]);
  }

  if (!prova && da.length) {
    for (let i = 0; i < da.length; i += LOTTO) {
      const lotto = da.slice(i, i + LOTTO), par = [], val = [];
      lotto.forEach((r, j) => {
        const b = j * 6;
        val.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6}::jsonb)`);
        par.push(tenant, ...r);
      });
      await cli.query(
        `INSERT INTO fattura_documento (tenant_id,id_sdi,xml_gz,sha256,byte_file,allegati)
         VALUES ${val.join(",")}
         ON CONFLICT (tenant_id,id_sdi) DO UPDATE SET xml_gz=EXCLUDED.xml_gz, sha256=EXCLUDED.sha256,
           byte_file=EXCLUDED.byte_file, allegati=EXCLUDED.allegati, caricato=now()`, par);
      process.stdout.write(`\r  caricati ${Math.min(i + LOTTO, da.length)}/${da.length}`);
    }
    process.stdout.write("\n");
  }

  let nDb = null;
  if (!prova) {
    nDb = Number((await cli.query("SELECT count(*)::int n FROM fattura_documento WHERE tenant_id=$1", [tenant])).rows[0].n);
    /* Rilettura di controllo: l'ultimo documento scritto deve tornare identico. Costa una
       query, e dice che il sito leggera' esattamente cio' che e' partito dal Pi. */
    if (da.length) {
      const [id, gz] = da[da.length - 1];
      const r = await cli.query("SELECT xml_gz FROM fattura_documento WHERE tenant_id=$1 AND id_sdi=$2", [tenant, id]);
      if (!r.rows[0] || !zlib.gunzipSync(r.rows[0].xml_gz).equals(zlib.gunzipSync(gz)))
        morte("rilettura di " + id + ": il database restituisce un documento diverso da quello scritto");
    }
    await cli.end();
  }

  console.log(`\n✓ documenti${prova ? " (prova: nessuna scrittura)" : ""}: ${nomi.length} file sul Pi`
    + (nDb != null ? ` · ${nDb} nel database` : ""));
  console.log(`  ${prova ? "da caricare" : "caricati ora"}: ${da.length} (${mb(byteFile)} di file → ${mb(byteXml)} `
    + `senza allegati → ${mb(byteGz)} compressi) · invariati: ${invariati}`);
  if (conAllegati) console.log(`  ${conAllegati} con allegato: il contenuto resta sul Pi, sul database solo nome e peso`);
  if (firmati) console.log(`  ${firmati} ancora firmati (.p7m): caricato l'XML estratto`);
  /* Un file illeggibile non ferma gli altri (come leggi_xml.js), ma si dice ad alta voce. */
  if (errori.length) {
    console.log(`\n⚠ ${errori.length} file NON caricati:`);
    errori.slice(0, 10).forEach(e => console.log("  · " + e));
    if (errori.length > 10) console.log(`  … e altri ${errori.length - 10}`);
  }
}

module.exports = { prepara };
if (require.main === module)
  main().catch(e => { console.error("\n✗ " + (e && e.message ? e.message : e)); process.exit(1); });
