/* MEDUZA — LE COLONNE DICHIARATE IN schema.sql ESISTONO DAVVERO NEL DATABASE?
 *
 * Il difetto che questo file chiude, misurato il 24/09 e costato una mattina a Walter.
 * Il commit `b9a5248` aggiungeva il promemoria: una riga in `scripts/schema.sql`
 * (`ALTER TABLE prezzi_base ADD COLUMN IF NOT EXISTS note text`) e una `SELECT ... note`
 * in `api/_rotte/prezzi_base.js`. Il push e' salito, il build e' passato, il deploy e' andato
 * Ready. Ma **nessuno applica schema.sql a Neon quando si pubblica**: lo fa `sync.js`,
 * che gira sul Pi. Quindi in produzione il codice chiedeva una colonna inesistente e la
 * funzione rispondeva `502 "database non raggiungibile"` — un messaggio che manda a
 * cercare un guasto di rete mentre il database era perfettamente sano e raggiungibile.
 *
 * PERCHE' IL CANCELLO ESISTENTE NON LO VEDEVA. `check_contratto.js` chiede "i numeri
 * sono stati calcolati da questo codice?", cioe' guarda il CONTENUTO di `payload_cache`.
 * Ma il contratto (D-049) e' l'hash di `build_reale.js` + finestre + classificazione, e
 * una colonna nuova su `prezzi_base` non tocca nessuno dei tre: il contratto restava
 * identico e il cancello, correttamente, taceva. Il buco non era nel cancello, era nella
 * domanda: **nessuno chiedeva se la FORMA del database combaciasse col codice**.
 *
 * PERCHE' NON APPLICARE LO SCHEMA DAL BUILD, CHE SAREBBE PIU' COMODO. Perche' un DDL
 * lanciato dall'immagine di build di Vercel e' una migrazione senza sorveglianza su un
 * database di produzione: se un giorno `schema.sql` contenesse un `ALTER` che riscrive
 * una tabella da 59.435 righe, lo scoprirebbe il cliente. Il Pi resta l'unico posto da
 * cui si tocca la struttura (D-035/036): qui si VERIFICA, non si modifica. Un controllo
 * che si limita a guardare non puo' rompere niente da solo.
 *
 * PERCHE' FALLIRE E' LA COSA GIUSTA. Identico a D-051: un build fermo lascia online la
 * versione precedente, intatta e coerente col suo database. Lo stato peggiore diventa
 * "il push non e' salito", che si ripara in 5 secondi con `sync.js --schema`, invece di
 * "una schermata del cruscotto risponde 502 e sembra un guasto di Neon".
 *
 * COSA ASSERISCE, ESATTAMENTE. Estrae da `scripts/schema.sql` le colonne dichiarate
 * (CREATE TABLE + ALTER TABLE ... ADD COLUMN) e pretende che ognuna esista in
 * `information_schema.columns`. Non confronta i TIPI: un tipo diverso e' un caso raro e
 * ambiguo (`text` vs `varchar` sono intercambiabili per questo codice), e un cancello che
 * si lamenta di cose innocue viene disattivato. Le tabelle assenti si dichiarano e
 * fermano: una tabella intera mancante e' il caso peggiore, non il piu' benigno.
 *
 * Uso:  node scripts/check_schema_db.js          (usa DATABASE_URL, come api/*)
 *       node scripts/check_schema_db.js --url=…  (per puntare la diretta/unpooled)
 * Esce 0 se la forma combacia, 1 se manca qualcosa o se non riesce a guardare —
 * come check_contratto.js: un cancello che si apre perche' e' cieco non e' un cancello.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

const ROOT = path.join(__dirname, "..");
const arg = (n) => {
  const p = process.argv.find((a) => a.startsWith("--" + n + "="));
  return p ? p.slice(n.length + 3) : null;
};
const URL_DB = arg("url") || process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

const morte = (m) => { console.error("\n✗ " + m + "\n"); process.exit(1); };
if (!URL_DB) morte("manca DATABASE_URL: non posso verificare la forma del database.\n"
  + "  Dal Pi:  set -a && . ./.env.local && set +a && node scripts/check_schema_db.js");

/* ------------------------------------------------- cosa dichiara schema.sql */
/* Il parser e' volutamente stupido e per righe: `schema.sql` e' scritto a mano con una
 * colonna per riga, e un parser SQL completo qui sarebbe piu' fragile del file che deve
 * controllare (piu' codice = piu' modi di sbagliare in silenzio). Se un giorno lo schema
 * diventasse generato, questo file va riscritto — non aggirato. */
const sql = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
const atteso = new Map();               // tabella -> Set(colonne)
const aggiungi = (t, c) => {
  const k = t.toLowerCase();
  if (!atteso.has(k)) atteso.set(k, new Set());
  atteso.get(k).add(c.toLowerCase());
};

let tabCorrente = null;
for (const rigaRaw of sql.split("\n")) {
  const riga = rigaRaw.replace(/--.*$/, "").trim();
  if (!riga) continue;

  const create = riga.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)/i);
  if (create) { tabCorrente = create[1]; aggiungi(tabCorrente, "__tabella__"); continue; }

  const alter = riga.match(/^ALTER\s+TABLE\s+([a-z_][a-z0-9_]*)\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)/i);
  if (alter) { aggiungi(alter[1], alter[2]); continue; }

  if (tabCorrente) {
    if (/^\)/.test(riga)) { tabCorrente = null; continue; }
    /* vincoli di tabella: non sono colonne */
    if (/^(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|CONSTRAINT|EXCLUDE)\b/i.test(riga)) continue;
    const col = riga.match(/^([a-z_][a-z0-9_]*)\s+[a-z]/i);
    if (col) aggiungi(tabCorrente, col[1]);
  }
}
for (const [, cols] of atteso) cols.delete("__tabella__");
if (!atteso.size) morte("schema.sql non ha prodotto nessuna colonna: il parser e' rotto, "
  + "e un controllo che non controlla niente e' peggio di nessun controllo");

/* -------------------------------------------------------- cosa c'e' davvero */
(async () => {
  const locale = /localhost|127\.0\.0\.1/.test(URL_DB);
  const cli = new Client({
    connectionString: URL_DB,
    application_name: "meduza-check-schema",
    ssl: locale ? false : { rejectUnauthorized: true },
    /* Senza timeout un cancello appeso blocca il build in silenzio: e' il difetto
     * gia' a verbale per check_contratto.js. Qui non si ripete. */
    connectionTimeoutMillis: 15000,
    query_timeout: 20000,
    statement_timeout: 20000,
  });
  try { await cli.connect(); }
  catch (e) { morte("database non raggiungibile: " + (e && e.message)); }

  let r;
  try {
    r = await cli.query(
      "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public'");
  } catch (e) { await cli.end().catch(() => {}); morte("information_schema illeggibile: " + (e && e.message)); }
  await cli.end().catch(() => {});

  const reale = new Map();
  for (const x of r.rows) {
    const t = x.table_name.toLowerCase();
    if (!reale.has(t)) reale.set(t, new Set());
    reale.get(t).add(x.column_name.toLowerCase());
  }

  const dove = URL_DB.replace(/\/\/[^@]*@/, "//<credenziali>@").split("?")[0];
  console.log("→ " + dove);

  const mancanti = [];
  let nTab = 0, nCol = 0;
  for (const [tab, cols] of atteso) {
    nTab++;
    const vive = reale.get(tab);
    if (!vive) { mancanti.push("TABELLA " + tab + " assente (" + cols.size + " colonne)"); continue; }
    for (const c of cols) {
      nCol++;
      if (!vive.has(c)) mancanti.push(tab + "." + c);
    }
  }

  if (mancanti.length) {
    console.error("\n✗ il database non ha la forma che il codice pretende:");
    mancanti.forEach((m) => console.error("   manca  " + m));
    console.error("\n  Non e' un guasto del database: e' schema.sql che non e' stato applicato "
      + "a QUESTO database.\n  Rimedio, dal Pi (idempotente, ~5 s, nessun dato toccato):\n"
      + "    set -a && . ./.env.local && set +a\n"
      + "    node scripts/sync.js --schema --url=\"$DATABASE_URL_UNPOOLED\"\n");
    process.exit(1);
  }

  console.log("   ✓ " + nCol + " colonne su " + nTab + " tabelle: la forma del database combacia con schema.sql");
})().catch((e) => morte("crash: " + (e && (e.stack || e.message))));
