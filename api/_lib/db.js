/* MEDUZA · accesso al database dalle funzioni serverless.
 *
 * UN CLIENT PER ISTANZA, RIUSATO. In serverless il processo sopravvive fra invocazioni
 * (warm start): aprire una connessione per richiesta significa pagare l'handshake TLS
 * ogni volta e, soprattutto, saturare il limite di connessioni del database quando
 * arrivano richieste in parallelo. Il client si tiene su `globalThis` e non in una
 * variabile di modulo perche' il bundler puo' istanziare il modulo piu' volte.
 *
 * `Pool` con max=1 e non `Client`: un `Client` che cade (rete, riavvio del database)
 * resta rotto per sempre e ogni richiesta successiva fallisce finche' l'istanza non
 * viene riciclata — un guasto di trenta secondi diventa un guasto di ore. Il pool
 * ricrea la connessione da solo.
 */
const { Pool } = require("pg");

const CHIAVE = "__meduza_pg__";

function url() {
  /* Ordine deliberato: DATABASE_URL e' il nome che scrive l'integrazione Postgres di
   * Vercel, POSTGRES_URL quello che scrivono alcuni provider. Nessun default su
   * localhost: in produzione un fallback silenzioso su un database vuoto darebbe un
   * cruscotto senza numeri invece di un errore leggibile. */
  return process.env.DATABASE_URL || process.env.POSTGRES_URL ||
    process.env.DATABASE_URL_LOCAL || null;
}

function creaPool(chiave, u, nome) {
  if (!u) return null;
  if (!globalThis[chiave]) {
    globalThis[chiave] = new Pool({
      connectionString: u,
      max: Number(process.env.PG_POOL_MAX) || 1,   // serverless: 1 per istanza. Server (VPS, D-275): server/index.js lo alza
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 8000,
      application_name: nome,
      /* TLS obbligatorio verso qualunque host che non sia la macchina stessa: i dati
       * fiscali di un cliente non attraversano una rete in chiaro. `rejectUnauthorized`
       * resta attivo, cioe' un certificato non valido fa fallire la connessione invece
       * di degradare in silenzio a una sessione non verificata. */
      ssl: /localhost|127\.0\.0\.1/.test(u) ? false : { rejectUnauthorized: true },
    });
  }
  return globalThis[chiave];
}

function pool() { return creaPool(CHIAVE, url(), "meduza-web"); }

/* I DATI GREZZI DELLA CASSA ZMENU (zmenu_dato, zmenu_struttura) stanno su un SECONDO progetto Neon (D-269): il piano Free ha 512 MB per progetto e la
 * cassa e' la parte che cresce. Se ZMENU_DATABASE_URL non c'e', tutto resta sul database di sempre (cosi' VS Code, i test e un deploy senza la variabile
 * continuano a funzionare). Il resto del gestionale NON passa da qui. */
function poolZmenu() {
  const u = process.env.ZMENU_DATABASE_URL;
  return u ? creaPool("__meduza_pg_zmenu__", u, "meduza-zmenu") : pool();
}

module.exports = { pool, poolZmenu, url };

/* ============================ TRANSAZIONI (D-067) ============================
 * Unico modo ammesso di scrivere piu' di una riga dal web. Tre regole che prima
 * erano lasciate a ogni endpoint, e che un endpoint aveva violato:
 *
 * 1. CLIENT DEDICATO. `BEGIN` e `COMMIT` mandati con `pool.query()` funzionano solo
 *    finche' il pool ha UNA connessione: con max>1 le due frasi possono finire su
 *    connessioni diverse, e la "transazione" non e' piu' una transazione.
 * 2. OGNI USCITA CHIUDE LA TRANSAZIONE. Un `return` fra BEGIN e COMMIT (era il caso di
 *    PUT /api/preparazione con data o lotto non validi) lasciava la connessione con una
 *    transazione aperta: la richiesta dopo scriveva DENTRO quella transazione, mai
 *    confermata, e lo schermo diceva "salvato". Qui il COMMIT arriva solo se `fn`
 *    ritorna; qualunque eccezione o uscita anticipata passa dal ROLLBACK.
 * 3. UN CLIENT CHE NON SA DOVE SI TROVA NON TORNA NEL POOL. Se anche il ROLLBACK
 *    fallisce la connessione e' in uno stato ignoto: `release(err)` la distrugge.
 *
 * I timeout sono LOCAL: valgono per questa transazione e muoiono con lei. Un blocco
 * (lock atteso, rete appesa) diventa un errore leggibile invece di una funzione che
 * resta appesa fino al maxDuration di Vercel con un lock in mano.
 */
async function transazione(p, fn) {
  const cli = await p.connect();
  let rotto = null;
  try {
    await cli.query("BEGIN");
    await cli.query("SET LOCAL statement_timeout = '10s'");
    await cli.query("SET LOCAL lock_timeout = '5s'");
    await cli.query("SET LOCAL idle_in_transaction_session_timeout = '15s'");
    const esito = await fn(cli);
    await cli.query("COMMIT");
    return esito;
  } catch (e) {
    try { await cli.query("ROLLBACK"); } catch (e2) { rotto = e2; }
    throw e;
  } finally {
    cli.release(rotto || undefined);
  }
}

/* Errore "voluto" dentro una transazione: esce col ROLLBACK e porta con se' il codice
 * HTTP da rispondere. Serve per i controlli che si possono fare solo sotto lock (la
 * scheda e' cambiata nel frattempo?): fuori dalla transazione sarebbero una corsa. */
class Rifiuto extends Error {
  constructor(codice, msg, extra) { super(msg); this.codice = codice; this.extra = extra || null; }
}

module.exports.transazione = transazione;
module.exports.Rifiuto = Rifiuto;
