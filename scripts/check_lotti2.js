/* check_lotti2.js — approfondisce i fornitori senza lotto in descrizione.
 * Per GOLOSIA: mostra le righe vicine alla riga-lotto per capire se viene prima o dopo il prodotto.
 * Per gli altri: mostra tutti i AltriDatiGestionali presenti.
 * Uso: node scripts/check_lotti2.js --url="postgres://..."
 */
const { Pool } = require("pg");

const args = process.argv.slice(2);
const urlArg = args.find(a => a.startsWith("--url="));
if (!urlArg) { console.error("Uso: node scripts/check_lotti2.js --url=\"$DATABASE_URL_UNPOOLED\""); process.exit(1); }
const url = urlArg.slice(6).replace(/^"|"$/g, "");
const p = new Pool({ connectionString: url, ssl: { rejectUnauthorized: false } });

async function main() {

  // 1. GOLOSIA: righe in ordine di numero_linea per una fattura campione
  //    così vediamo se la riga-lotto precede o segue il prodotto
  const r1 = await p.query(`
    SELECT r.n, r.descrizione, r.qty, r.lotto
    FROM riga r
    JOIN fattura f ON f.id_sdi=r.id_sdi AND f.tenant_id=r.tenant_id
    WHERE r.tenant_id='meduza' AND f.fornitore ILIKE '%GOLOSIA%'
    ORDER BY f.data DESC, r.n
    LIMIT 30
  `);
  console.log("\n=== GOLOSIA: righe in ordine per fattura più recente ===");
  r1.rows.forEach(r => console.log(`  n=${r.n} qty=${r.qty} | ${r.descrizione}`));

  // 2. KELBA, MFC, VALERIO, DELYGEL, DULCIDEMA, ITOLIVA:
  //    Cerca righe XML grezze — leggiamo il file XML direttamente per una fattura campione
  //    Ma nel DB abbiamo solo i campi parsati. Mostriamo TUTTI i campi di riga disponibili.
  const r2 = await p.query(`
    SELECT f.fornitore, f.data, r.n, r.descrizione, r.qty, r.unita, r.lotto,
           r.ref_codice, r.ref_nome, r.conto
    FROM riga r
    JOIN fattura f ON f.id_sdi=r.id_sdi AND f.tenant_id=r.tenant_id
    WHERE r.tenant_id='meduza'
      AND (
        f.fornitore ILIKE '%KELBA%' OR f.fornitore ILIKE '%MFC%' OR
        f.fornitore ILIKE '%VALERIO%' OR f.fornitore ILIKE '%DELYGEL%' OR
        f.fornitore ILIKE '%DULCIDEMA%' OR f.fornitore ILIKE '%ITOLIVA%'
      )
    ORDER BY f.fornitore, f.data DESC, r.n
    LIMIT 60
  `);
  console.log("\n=== Altri fornitori: tutti i campi riga (prime 60 righe) ===");
  const byF = {};
  r2.rows.forEach(r => { (byF[r.fornitore] = byF[r.fornitore] || []).push(r); });
  Object.entries(byF).forEach(([forn, righe]) => {
    console.log(`\n  [${forn}] — ${righe.length} righe totali, mostro prime 8`);
    righe.slice(0,8).forEach(r =>
      console.log(`    n=${r.n} | desc: ${r.descrizione} | qty: ${r.qty} | ref_codice: ${r.ref_codice || "-"} | ref_nome: ${r.ref_nome || "-"} | conto: ${r.conto || "-"}`)
    );
  });

  // 3. Cerca i path XML delle fatture campione di ogni fornitore
  const r3 = await p.query(`
    SELECT DISTINCT ON (f.fornitore) f.fornitore, f.id_sdi, f.data
    FROM fattura f
    WHERE f.tenant_id='meduza'
      AND (
        f.fornitore ILIKE '%KELBA%' OR f.fornitore ILIKE '%MFC%' OR
        f.fornitore ILIKE '%VALERIO%' OR f.fornitore ILIKE '%DELYGEL%' OR
        f.fornitore ILIKE '%DULCIDEMA%' OR f.fornitore ILIKE '%ITOLIVA%' OR
        f.fornitore ILIKE '%GOLOSIA%'
      )
    ORDER BY f.fornitore, f.data DESC
  `);
  console.log("\n=== ID SDI delle fatture più recenti per fornitore ===");
  r3.rows.forEach(r => console.log(`  [${r.fornitore}] data: ${r.data ? r.data.toISOString().slice(0,10) : "?"} id_sdi: ${r.id_sdi}`));
}

main().catch(e => { console.error(e.message); process.exit(1); }).finally(() => p.end());
