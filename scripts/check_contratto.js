#!/usr/bin/env node
/* MEDUZA · IL CANCELLO PRIMA DEL DEPLOY: i dati in cache combaciano col codice? (D-049)
 *
 *   node scripts/check_contratto.js                    # sul database di .env.local
 *   node scripts/check_contratto.js --url=postgres://… # su un altro database
 *
 * Esce 0 se si puo' pubblicare, 1 con il rimedio scritto se no.
 *
 * ============================ PERCHE' E' UN FILE E NON DUE RIGHE IN pubblica.sh ============================
 * Prima questo controllo era un `node -e '…'` dentro `pubblica.sh`, e questo lo rendeva
 * impossibile da provare senza deployare: l'unico modo di sapere se il cancello si chiudeva
 * davvero era pubblicare in produzione. Un controllo che non si puo' esercitare e' un
 * controllo di cui si spera. Qui e' un comando, quindi `check_contratto.js` ha un test che
 * gli sporca il database e pretende l'uscita 1 (D-047: si asserisce il sintomo, eseguendolo).
 *
 * ============================ LE TRE PRETESE ============================
 * 1. TUTTE le finestre pubblicate esistono in `payload_cache`. Una che manca da' un
 *    cruscotto che si apre e dice "dati non disponibili": il cliente vede il guasto.
 * 2. TUTTE dichiarano `fonte='aruba'`. Un payload sintetico dietro il login vero e' il
 *    guasto peggiore possibile su una demo cliente.
 * 3. TUTTE portano il CONTRATTO del codice che si sta pubblicando. E' la pretesa nuova, ed
 *    e' quella che chiude il difetto del 16/09: `tutto` e `12m` rimasero indietro di due
 *    deploy mentre `24m` era fresca, e il sito servi' codice nuovo su payload vecchio senza
 *    un errore da nessuna parte.
 *
 * ============================ PERCHE' NON SI SALTA SE MANCA L'URL ============================
 * La versione dentro pubblica.sh usciva 0 con un warning quando non trovava la connessione.
 * Un cancello che si apre da solo quando non riesce a guardare e' peggio di nessun cancello,
 * perche' "non ho l'URL" e "i dati sono vecchi" diventano lo stesso comportamento visibile.
 * Sul Pi l'URL c'e' sempre. Se non c'e': `MEDUZA_FORZA=1`, e allora e' una scelta dichiarata
 * di chi pubblica, non un caso.
 */
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

const ROOT = path.join(__dirname, "..");
const C = require(path.join(ROOT, "config", "contratto.js"));

const argv = process.argv.slice(2);
const opz = k => { const a = argv.find(x => x.startsWith("--" + k + "=")); return a ? a.split("=")[1] : null; };
/* `.env.local` lo scrive Vercel e i valori sono QUOTATI: la virgoletta va tolta qui,
 * altrimenti `pg` la prende per un pezzo di hostname e muore con `ENOTFOUND base`. */
const q = s => String(s).trim().replace(/^["']|["']$/g, "");
const env = k => {
  const f = path.join(ROOT, ".env.local");
  if (!fs.existsSync(f)) return null;
  const m = fs.readFileSync(f, "utf8").match(new RegExp("^" + k + "=(.+)$", "m"));
  return m ? q(m[1]) : null;
};

/* Ordine: la DIRETTA prima della pooler, come `sync.js`. Guardare un database e
 * scriverne un altro e' il modo di verificare dati che nessuno servira'. */
const URL = opz("url") ? q(opz("url"))
  : (process.env.DATABASE_URL ? q(process.env.DATABASE_URL)
    : env("DATABASE_URL_UNPOOLED") || env("DATABASE_URL") || env("DATABASE_URL_LOCAL"));

/* D-165: senza --tenant il cancello guarda TUTTI i tenant della tabella `tenant` (un locale con
 * payload vecchi servirebbe campi vuoti proprio come il primo). Con --tenant=<id> ne guarda uno. */
const TENANT_ARG = opz("tenant");

(async function main() {
  const V = C.versione();
  const ATTESE = C.FINESTRE;
  console.log(`   contratto del codice: ${V} · finestre pubblicate: ${ATTESE.join(", ")}`);

  if (!URL) {
    if (process.env.MEDUZA_FORZA === "1") {
      console.error("   ⚠ nessuna connessione e MEDUZA_FORZA=1: procedo SENZA verificare i dati");
      return process.exit(0);
    }
    console.error("   ✗ nessuna connessione al database: non posso verificare che i dati combacino\n" +
      "     col codice, e pubblicare adesso puo' mettere in vetrina KPI vecchi senza errori.\n" +
      "     Rimedio: esporta DATABASE_URL, oppure MEDUZA_FORZA=1 se sai cosa stai facendo.");
    return process.exit(1);
  }

  const locale = /localhost|127\.0\.0\.1/.test(URL);
  const cli = new Client({
    connectionString: URL,
    application_name: "meduza-check-contratto",
    ssl: locale ? false : { rejectUnauthorized: true },
  });
  await cli.connect();

  /* La colonna `contratto` e' nata con D-049: un database allineato al codice di ieri non
   * la ha, e `pg` risponde `column "contratto" does not exist` — un messaggio che sembra un
   * bug della query e manda a leggere questo file invece che ad applicare lo schema.
   * Si intercetta e si nomina il rimedio: e' lo stesso principio del `Not authorized` di
   * D-042, dove il messaggio del fornitore mandava a cercare nel posto sbagliato. */
  const TENANTS = TENANT_ARG ? [TENANT_ARG]
    : (await cli.query("SELECT tenant_id FROM tenant ORDER BY tenant_id").catch(() => ({ rows: [] }))).rows.map(x => x.tenant_id);
  if (!TENANTS.length) TENANTS.push(process.env.MEDUZA_TENANT || "tuka");
  let r;
  try {
    r = await cli.query(
      `SELECT tenant_id, finestra, fonte, coalesce(contratto,'assente') contratto, fatture,
              round(length(gz)/1048576.0,2) mb, generato
         FROM payload_cache WHERE tenant_id = ANY($1) ORDER BY tenant_id, finestra`, [TENANTS]);
  } catch (e) {
    await cli.end().catch(() => {});
    if (/column "contratto" does not exist/.test(String(e && e.message))) {
      console.error("   ✗ questo database e' PRE-D-049: manca payload_cache.contratto, quindi non puo'\n" +
        "     dire da quale versione delle metriche vengono i suoi payload.\n" +
        "     Rimedio (idempotente, non tocca i dati):  node scripts/sync.js --url=\"…\" --schema\n" +
        "     poi un sync completo:                     node scripts/sync.js --url=\"…\"");
      return process.exit(1);
    }
    throw e;
  }
  await cli.end();

  let ko = 0;
  const vuoti = [];
  for (const T of TENANTS) {
    const righe = r.rows.filter(x => x.tenant_id === T);
    /* Un tenant senza nessun payload e' un locale appena creato, non ancora caricato: non ferma il
     * deploy degli altri (D-165). Se ha ALMENO un payload, deve averli tutti e giusti. */
    if (!righe.length) { vuoti.push(T); continue; }
    const viste = new Map(righe.map(x => [x.finestra, x]));
    console.log(`   [${T}]`);
    for (const x of righe)
      console.log(`   ${x.finestra.padEnd(6)} ${x.fonte}\t${x.fatture} fatture\t${x.mb} MB gz\t` +
        `${new Date(x.generato).toISOString().slice(0, 16)}\t` +
        `${x.contratto === V ? "✓" : "✗ " + x.contratto}`);
    const mancanti = ATTESE.filter(f => !viste.has(f));
    const sintetiche = ATTESE.filter(f => viste.has(f) && viste.get(f).fonte !== "aruba");
    const vecchie = ATTESE.filter(f => viste.has(f) && viste.get(f).contratto !== V);
    if (mancanti.length) { console.error(`   ✗ [${T}] finestre pubblicate ASSENTI dal database: ${mancanti.join(", ")}`); ko = 1; }
    if (sintetiche.length) { console.error(`   ✗ [${T}] finestre che non dichiarano fonte=aruba: ${sintetiche.join(", ")}`); ko = 1; }
    if (vecchie.length) {
      console.error(`   ✗ [${T}] CODICE NUOVO SU PAYLOAD VECCHIO su: ` + vecchie.map(f => `${f}=${viste.get(f).contratto}`).join(", "));
      console.error(`     il codice calcola ${V}: servirle significa mostrare campi vuoti al posto di numeri veri.`);
      ko = 1;
    }
  }
  if (vuoti.length === TENANTS.length) {
    console.error(`   ✗ nessun payload per ${vuoti.join(", ")}: il sync non e' mai andato a buon fine`);
    ko = 1;
  } else if (vuoti.length) console.log(`   · senza payload (locale nuovo, non ancora caricato): ${vuoti.join(", ")}`);
  if (ko) {
    console.error(`\n   Rimedio (dati, nessun deploy), dal Pi:\n     set -a && . ./.env.local && set +a\n     node scripts/sync.js --url="$DATABASE_URL_UNPOOLED"\n`);
    return process.exit(1);
  }
  console.log(`   ✓ ${ATTESE.length} finestre pubblicate, tutte reali, tutte al contratto ${V} (tenant: ${TENANTS.filter(t => !vuoti.includes(t)).join(", ")})`);
  process.exit(0);
})().catch(e => { console.error("   ✗ " + (e && e.message ? e.message : e)); process.exit(1); });
