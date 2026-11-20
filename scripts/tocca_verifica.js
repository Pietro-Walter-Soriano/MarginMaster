#!/usr/bin/env node
/* MEDUZA · tocca_verifica.js — timbra "la catena ha girato, e non c'era niente da fare".
 *
 *   node scripts/tocca_verifica.js                  # usa DATABASE_URL_UNPOOLED da .env.local
 *   node scripts/tocca_verifica.js --url=postgres://…
 *   node scripts/tocca_verifica.js --tenant=meduza
 *
 * ═══════════════════════════════ PERCHE' ESISTE ═══════════════════════════════
 * Il caso NORMALE del notturno e' il salto: zero fatture nuove nella finestra di 30 giorni
 * e nessuna regola di classificazione modificata, quindi rileggere 88 MB di JSON e
 * riscrivere quattro payload identici sarebbe CPU buttata. Giusto. Ma il salto non tocca
 * `payload_cache.generato`, e fino al 23/09 l'eta' dei dati sul cruscotto si misurava
 * proprio su quello.
 *
 * Conseguenza misurata, non ipotetica: il 23/09 il notturno e' partito alle 03:15:01, ha
 * chiuso alle 03:15:08 con esito `ok`/`salto`, e l'ultimo `generato` era del 22/09 alle
 * 18:57. Alle 20:57 dello stesso giorno — con il cron perfettamente vivo — il cliente
 * avrebbe letto in cima al cruscotto "⚠ DATI NON AGGIORNATI DA 26 ORE — l'aggiornamento
 * automatico notturno non e' andato a buon fine". Falso, e falso nel modo peggiore: un
 * cartello rosso che compare ogni weekend e in ogni settimana di calma dei fornitori e' un
 * cartello che si impara a saltare con gli occhi, e lo si saltera' anche la notte in cui il
 * notturno e' morto per davvero. E' lo stesso errore che la soglia delle 26 h esisteva per
 * NON fare ("un avviso che compare ogni giorno e' un avviso che nessuno legge piu' il
 * giorno che conta", src/views2.js).
 *
 * Quindi: due fatti, due colonne. `generato` = quando questi numeri sono stati calcolati,
 * ed e' cio' che il footer deve dire. `verificato` = l'ultima volta che la catena
 * Aruba→XML→classificazione→database ha girato fino in fondo senza errori, ed e' cio' su
 * cui si misura "il cron e' vivo?". Questo script scrive SOLO la seconda.
 *
 * ═══════════════════════ PERCHE' NON UN `UPDATE` INLINE IN notturno.sh ═══════════════════════
 * Perche' allora la credenziale del database finirebbe in una riga di shell dentro un
 * `psql "$URL" -c …`, cioe' in `ps aux` per la durata del comando. Il resto della passata
 * legge `.env.local` da dentro node esattamente per questo. Inoltre `psql` sul Pi e' la 17
 * contro Neon 18.6, la stessa incompatibilita' di versione che ha tenuto `pg_dump` fuori da
 * `backup_correzione.js`: si usa il driver che il progetto ha gia'.
 *
 * ═══════════════════════════ COSA NON FA, DELIBERATAMENTE ═══════════════════════════
 * Non crea righe. Se `payload_cache` e' vuota non c'e' niente da timbrare: significa che il
 * sync non e' MAI andato a buon fine, e in quel caso il cartello "dati non aggiornati" e'
 * corretto e deve restare. Un `INSERT` qui fabbricherebbe una freschezza che non esiste.
 *
 * Non tocca `generato` per nessun motivo. Se lo facesse, il footer del cruscotto direbbe
 * "aggiornato stanotte" su numeri di tre giorni fa: si trasformerebbe un allarme falso in
 * un dato falso, che e' un peggioramento netto.
 *
 * Esce 0 anche se non aggiorna niente e lo DICE. Non e' un guasto che meriti di far fallire
 * la passata: i dati veri restano pubblicati, e la sentinella su Telegram legge comunque
 * `tmp/notturno.stato.json`.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

const argv = process.argv.slice(2);
const opz = k => { const a = argv.find(x => x.startsWith("--" + k + "=")); return a ? a.slice(k.length + 3) : null; };
const morte = m => { console.error("✗ " + m); process.exit(1); };

/* Le virgolette vanno via qui: `vercel env pull` scrive i valori quotati e `pg` prende la
 * virgoletta per un pezzo di hostname, morendo con `getaddrinfo ENOTFOUND base`. Quarto
 * punto del progetto che deve saperlo (sync.js, backup_correzione.js, notturno.sh). */
function env(k) {
  if (process.env[k]) return process.env[k].trim().replace(/^["']|["']$/g, "");   /* sul server (D-276) le variabili le da' systemd, non c'e' .env.local */
  const f = path.join(__dirname, "..", ".env.local");
  if (!fs.existsSync(f)) return null;
  const m = fs.readFileSync(f, "utf8").match(new RegExp("^" + k + "=(.*)$", "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : null;
}
const URL = (opz("url") || env("DATABASE_URL_UNPOOLED") || env("DATABASE_URL") ||
  morte("nessuna connessione: passa --url=… oppure metti DATABASE_URL_UNPOOLED in .env.local")
).replace(/^["']|["']$/g, "");
const TENANT = opz("tenant") || "tuka";

(async () => {
  /* TLS deciso nel codice e non lasciato al `sslmode=require` dentro l'URL: il driver `pg`
   * non traduce quel parametro in una vera configurazione TLS. Stessa scelta di sync.js. */
  const locale = /localhost|127\.0\.0\.1/.test(URL);
  const cli = new Client({ connectionString: URL, ssl: locale ? false : { rejectUnauthorized: true } });
  await cli.connect();
  try {
    /* La colonna puo' non esistere su un database che non ha ancora visto lo schema nuovo.
     * `ADD COLUMN IF NOT EXISTS` e' idempotente e costa una query: meglio di un fallimento
     * che il notturno segnalerebbe come guasto quando invece e' solo una migrazione in
     * ritardo. Lo stesso `ALTER` sta in schema.sql, che e' la fonte di verita'. */
    await cli.query("ALTER TABLE payload_cache ADD COLUMN IF NOT EXISTS verificato timestamptz");
    const r = await cli.query(
      "UPDATE payload_cache SET verificato=now() WHERE tenant_id=$1 RETURNING finestra", [TENANT]);
    if (!r.rowCount) {
      console.log("· nessuna riga in payload_cache per il tenant " + TENANT +
        ": niente da timbrare (il sync non e' mai andato a buon fine, e il cartello " +
        "\"dati non aggiornati\" sul cruscotto e' corretto)");
      return;
    }
    const q = await cli.query(
      "SELECT max(generato) g, max(verificato) v FROM payload_cache WHERE tenant_id=$1", [TENANT]);
    const ore = (Date.now() - new Date(q.rows[0].g).getTime()) / 36e5;
    console.log(`✓ verifica timbrata su ${r.rowCount} finestre (${r.rows.map(x => x.finestra).join(", ")})`);
    console.log(`  dati fermi a ${new Date(q.rows[0].g).toISOString()} (${ore.toFixed(1)} h fa) ` +
      `— legittimo: nessuna fattura nuova. Il cruscotto non mostrera' l'avviso di guasto.`);
  } finally {
    /* `finally` e non una riga dopo: una sessione lasciata aperta verso Neon resta `idle in
     * transaction` e blocca un `CREATE INDEX` del sync successivo SENZA dare errore —
     * sei minuti di silenzio e diagnosi a mano su `pg_stat_activity`. Gia' pagato una volta. */
    await cli.end();
  }
})().catch(e => { console.error("✗ " + (e && e.message ? e.message : e)); process.exit(1); });
