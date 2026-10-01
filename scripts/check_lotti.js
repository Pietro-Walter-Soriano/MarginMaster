/* check_lotti.js — analizza dove i fornitori noti mettono il numero di lotto.
 * Uso: node scripts/check_lotti.js --url="postgres://..."
 */
const { Pool } = require("pg");

const args = process.argv.slice(2);
const urlArg = args.find(a => a.startsWith("--url="));
if (!urlArg) { console.error("Uso: node scripts/check_lotti.js --url=\"$DATABASE_URL_UNPOOLED\""); process.exit(1); }
const url = urlArg.slice(6).replace(/^"|"$/g, "");

const p = new Pool({ connectionString: url, ssl: { rejectUnauthorized: false } });

const FORNITORI_WHERE = `(
  f.fornitore ILIKE '%VALERIO%' OR f.fornitore ILIKE '%KELBA%' OR
  f.fornitore ILIKE '%GOLOSIA%' OR f.fornitore ILIKE '%DELYGEL%' OR
  f.fornitore ILIKE '%DULCIDEMA%' OR f.fornitore ILIKE '%MFC%' OR
  f.fornitore ILIKE '%ITOLIVA%'
)`;

async function main() {
  // 1. Descrizioni che contengono "lotto" (case-insensitive)
  const r1 = await p.query(`
    SELECT f.fornitore, r.descrizione, r.lotto
    FROM riga r JOIN fattura f ON f.id_sdi=r.id_sdi AND f.tenant_id=r.tenant_id
    WHERE r.tenant_id='meduza' AND ${FORNITORI_WHERE}
      AND r.descrizione ILIKE '%lotto%'
    ORDER BY f.fornitore, f.data DESC LIMIT 40
  `);
  console.log("\n=== Descrizioni di riga con la parola 'lotto' ===");
  if (!r1.rows.length) console.log("  (nessuna)");
  r1.rows.forEach(r => console.log(`  [${r.fornitore}]\n    desc : ${r.descrizione}\n    lotto DB: ${r.lotto || "NULL"}`));

  // 2. Righe che hanno già il lotto nel DB
  const r2 = await p.query(`
    SELECT f.fornitore, r.descrizione, r.lotto
    FROM riga r JOIN fattura f ON f.id_sdi=r.id_sdi AND f.tenant_id=r.tenant_id
    WHERE r.tenant_id='meduza' AND ${FORNITORI_WHERE} AND r.lotto IS NOT NULL
    ORDER BY f.fornitore, f.data DESC LIMIT 20
  `);
  console.log("\n=== Righe con lotto già nel DB ===");
  if (!r2.rows.length) console.log("  (nessuna — nessuno di questi fornitori ha TipoDato=LOTTO)");
  r2.rows.forEach(r => console.log(`  [${r.fornitore}] ${r.descrizione} → ${r.lotto}`));

  // 3. Per ogni fornitore: 5 descrizioni recenti per capire il formato
  const r3 = await p.query(`
    SELECT f.fornitore, r.descrizione, r.lotto, f.data
    FROM riga r JOIN fattura f ON f.id_sdi=r.id_sdi AND f.tenant_id=r.tenant_id
    WHERE r.tenant_id='meduza' AND ${FORNITORI_WHERE}
    ORDER BY f.fornitore, f.data DESC, r.n
  `);
  console.log("\n=== Tutte le descrizioni per fornitore (prime 5 per ognuno) ===");
  const by = {};
  r3.rows.forEach(r => { (by[r.fornitore] = by[r.fornitore] || []).push(r); });
  Object.entries(by).forEach(([forn, righe]) => {
    console.log(`\n  [${forn}]`);
    righe.slice(0, 5).forEach(r => console.log(`    ${r.data ? r.data.toISOString().slice(0,10) : "?"} | ${r.descrizione} | lotto: ${r.lotto || "NULL"}`));
  });
}

main().catch(e => { console.error(e.message); process.exit(1); }).finally(() => p.end());
