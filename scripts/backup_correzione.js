#!/usr/bin/env node
/* MEDUZA · backup della tabella `correzione` — l'UNICA cosa non rigenerabile.
 *
 *   node scripts/backup_correzione.js                       # usa DATABASE_URL_UNPOOLED
 *   node scripts/backup_correzione.js --url=postgres://…
 *   node scripts/backup_correzione.js --dir=data/backup     # default
 *
 * ═══════════════════════════════ PERCHE' ESISTE ═══════════════════════════════
 * `schema.sql` lo dichiara da subito: fattura, riga e payload_cache sono CACHE — se il
 * database sparisce si rilancia ingest+riclassifica+sync e tornano identiche. `correzione`
 * no: e' LAVORO UMANO. Quando il cliente correggera' a mano 300 classificazioni sbagliate
 * (e lo fara', vedi L2 all'1,4%), quelle righe non stanno in nessun XML e non si deducono
 * da nulla. Un `DROP` per distrazione, un branch Neon ripristinato al punto sbagliato, un
 * progetto scaduto: in tutti e tre i casi si riparte da zero sul solo dato che costa tempo
 * di persone.
 * Si scrive ORA che la tabella e' VUOTA, non il giorno in cui e' piena: un backup provato
 * per la prima volta durante un incidente non e' un backup, e' una speranza.
 *
 * ═════════════════════════════ PERCHE' NON pg_dump ═════════════════════════════
 * Sul Pi c'e' pg_dump 17 (Debian 13), Neon gira 18.6 e pg_dump RIFIUTA un server piu'
 * nuovo di se' ("aborting because of server version mismatch"). Le vie erano: aggiungere
 * il repo PGDG e inseguire la versione di un servizio gestito che si aggiorna quando
 * vuole, oppure leggere la tabella con il driver che il progetto usa gia'. La seconda non
 * ha versioni da inseguire e nessuna dipendenza nuova: 9 colonne di testo e un timestamp
 * non hanno bisogno di un formato binario.
 *
 * ═════════════════════════════ FORMATO: JSONL, NON SQL ═════════════════════════
 * Una riga JSON per record. Diff leggibile, append-friendly, e il ripristino e' un INSERT
 * generato al momento invece di un file .sql da fidarsi a occhi chiusi. `--ripristina`
 * rimette tutto con ON CONFLICT DO UPDATE: idempotente, si puo' rilanciare due volte.
 *
 * ═════════════════════════════ DOVE FINISCE, E IL LIMITE ═══════════════════════
 * `data/backup/` — cioe' DENTRO `data/`, che e' in .gitignore per red line (dati cliente
 * mai in git). Conseguenza da guardare in faccia: questa copia sta sullo STESSO Pi che e'
 * la fonte di verita' di tutto il resto. Protegge dal disastro lato Neon, NON dal disastro
 * lato Pi. Il giorno che `correzione` avra' righe vere servira' una terza copia fuori da
 * qui; finche' e' vuota, scriverlo qui e' onesto e sufficiente.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

const argv = process.argv.slice(2);
const opz = k => { const a = argv.find(x => x.startsWith("--" + k + "=")); return a ? a.slice(k.length + 3) : null; };
const flag = k => argv.includes("--" + k);

const morte = m => { console.error("✗ " + m); process.exit(1); };

/* L'URL: stesso trattamento delle virgolette di sync.js e notturno.sh. `vercel env pull`
 * scrive i valori quotati e `pg` prende la virgoletta per un pezzo di hostname, morendo
 * con `getaddrinfo ENOTFOUND base`. Terzo punto del progetto che deve saperlo. */
function env(k) {
  if (process.env[k]) return process.env[k].trim().replace(/^["']|["']$/g, "");   /* sul server (D-276) le variabili le da' systemd, non c'e' .env.local */
  const f = path.join(__dirname, "..", ".env.local");
  if (!fs.existsSync(f)) return null;
  const m = fs.readFileSync(f, "utf8").match(new RegExp("^" + k + "=(.*)$", "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : null;
}
const URL = opz("url") || env("DATABASE_URL_UNPOOLED") || env("DATABASE_URL") ||
  morte("nessuna connessione: passa --url=… oppure metti DATABASE_URL_UNPOOLED in .env.local");
const TENANT = opz("tenant") || "tuka";
const DIR = path.join(__dirname, "..", opz("dir") || "data/backup");
const TIENI = Number(opz("tieni") || 30);   // quante copie conservare

const COLONNE = ["tenant_id", "id_sdi", "n", "campo", "valore", "chi", "quando", "nota"];

function cliente() {
  const locale = /localhost|127\.0\.0\.1/.test(URL);
  return new Client({
    connectionString: URL,
    application_name: "meduza-backup-correzione",
    ssl: locale ? false : { rejectUnauthorized: true },
  });
}

/* ------------------------------------------------------------------ salva */
async function salva() {
  const cli = cliente();
  await cli.connect();
  const { rows } = await cli.query(
    `SELECT ${COLONNE.join(",")} FROM correzione WHERE tenant_id=$1
      ORDER BY id_sdi, n, campo`, [TENANT]);
  await cli.end();

  fs.mkdirSync(DIR, { recursive: true });
  const oggi = new Date().toISOString().slice(0, 10);
  const file = path.join(DIR, `correzione-${oggi}.jsonl`);

  /* `quando` in ISO: il driver lo restituisce come Date e JSON.stringify lo scriverebbe
   * comunque in ISO, ma renderlo esplicito evita che un cambio di driver silenziosamente
   * cambi il formato di un file d'archivio. */
  const testo = rows.map(r => JSON.stringify({
    ...r, quando: r.quando instanceof Date ? r.quando.toISOString() : r.quando,
  })).join("\n") + (rows.length ? "\n" : "");
  fs.writeFileSync(file, testo);

  /* Copia stabile per gli script: chi ripristina non deve indovinare la data. */
  fs.writeFileSync(path.join(DIR, "correzione-ultimo.jsonl"), testo);

  /* Rotazione: senza, in un anno sono 365 file per una tabella che cambia di rado. */
  const vecchi = fs.readdirSync(DIR)
    .filter(f => /^correzione-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
  let rimossi = 0;
  for (const f of vecchi.slice(0, Math.max(0, vecchi.length - TIENI))) {
    fs.unlinkSync(path.join(DIR, f)); rimossi++;
  }

  const kb = (Buffer.byteLength(testo) / 1024).toFixed(1);
  console.log(`✓ backup correzione: ${rows.length} righe → ${path.relative(process.cwd(), file)} (${kb} KB)` +
    (rimossi ? ` · ${rimossi} copie vecchie rimosse (tieni=${TIENI})` : ""));
  if (rows.length === 0)
    console.log("  (tabella vuota: nessuna correzione manuale ancora inserita — il percorso di backup e' comunque provato)");
  return rows.length;
}

/* ------------------------------------------------------- ripristina (--ripristina) */
async function ripristina() {
  const file = opz("da") || path.join(DIR, "correzione-ultimo.jsonl");
  if (!fs.existsSync(file)) morte(`file di backup assente: ${file}`);
  const righe = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
  if (!righe.length) { console.log("· il backup e' vuoto: niente da ripristinare"); return 0; }

  const cli = cliente();
  await cli.connect();
  await cli.query("BEGIN");
  try {
    for (const r of righe) {
      /* ON CONFLICT DO UPDATE e non DELETE+INSERT: un ripristino parziale non deve
       * cancellare correzioni piu' recenti fatte dopo il backup. */
      await cli.query(
        `INSERT INTO correzione (tenant_id,id_sdi,n,campo,valore,chi,quando,nota)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (tenant_id,id_sdi,n,campo) DO UPDATE
           SET valore=EXCLUDED.valore, chi=EXCLUDED.chi,
               quando=EXCLUDED.quando, nota=EXCLUDED.nota`,
        COLONNE.map(c => r[c] ?? null));
    }
    await cli.query("COMMIT");
  } catch (e) { await cli.query("ROLLBACK"); await cli.end(); morte("ripristino annullato: " + e.message); }
  await cli.end();
  console.log(`✓ ripristinate ${righe.length} righe da ${path.relative(process.cwd(), file)}`);
  return righe.length;
}

(async () => {
  try { await (flag("ripristina") ? ripristina() : salva()); }
  catch (e) { morte(e.message); }
})();
