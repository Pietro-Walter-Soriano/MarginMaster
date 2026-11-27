/* D-284 · legge le tabelle di input umano (quelle col trigger zz_mdz_istantanea) e le cancellazioni recenti. SOLA LETTURA.
 * Uso: DATABASE_URL_UNPOOLED=… node leggi.js <cartella-del-progetto> [data-da]  →  JSON su stdout */
const { Client } = require(process.argv[2] + "/node_modules/pg");
const DA = process.argv[3] || "2026-11-19";
(async () => {
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  const c = new Client({ connectionString: url, ssl: /neon/.test(url) ? { rejectUnauthorized: false } : undefined });
  await c.connect();
  await c.query("SET default_transaction_read_only = on");
  const tabs = (await c.query("select event_object_table t from information_schema.triggers where trigger_name='zz_mdz_istantanea' group by 1 order by 1")).rows.map(r => r.t);
  const out = { tabelle: {}, cancellate: [] };
  for (const n of tabs) {
    const pk = (await c.query("select a.attname from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=('public.'||$1)::regclass and i.indisprimary order by array_position(i.indkey,a.attnum)", [n])).rows.map(r => r.attname);
    out.tabelle[n] = { pk, righe: (await c.query(`select to_jsonb(t) j from "${n}" t`)).rows.map(r => r.j) };
  }
  out.cancellate = (await c.query("select tabella, quando, prima from audit_istantanea where op='D' and quando >= $1", [DA])).rows;
  process.stdout.write(JSON.stringify(out));
  await c.end();
})().catch(e => { console.error("ERR", e.message); process.exit(1); });
