/* MEDUZA · utenti e permessi sul database (D-072). Solo SQL, nessuna regola.
 *
 * Ogni funzione riceve `db` (il pool o il client di una transazione): chi chiama decide se
 * la frase sta dentro una transazione, e il test sul Pi (check_accessi.js --url) le fa
 * girare tutte dentro un BEGIN ... ROLLBACK senza lasciare traccia.
 *
 * Le regole (chi puo' cosa, niente auto-declassamento, formato di username e password)
 * stanno in api/_rotte/accessi.js e in permessi.js, non qui: una funzione SQL che decide anche
 * le regole e' una funzione che un giorno qualcuno chiama da un altro posto saltandole.
 *
 * I parametri hanno il tipo esplicito (`$4::smallint`): quando uno stesso parametro
 * compare in due punti, o dentro COALESCE, Postgres puo' non riuscire a dedurlo e
 * rispondere "could not determine data type of parameter" — su un database che da qui
 * non si puo' provare.
 */
"use strict";

const PUBBLICHE = "username, nome, livello, attivo, telegram_id, creato, creato_da, aggiornato, aggiornato_da, ultimo_accesso";

/** Per il login: e' l'unica lettura che porta fuori l'hash. */
async function perLogin(db, tenant, username) {
  const r = await db.query(
    "SELECT username, nome, hash, livello, attivo, sessione FROM utente WHERE tenant_id = $1 AND username = $2",
    [tenant, username]);
  return r.rows[0] || null;
}

/** Per ogni richiesta autenticata: utente + permessi salvati del suo livello + le sue eccezioni
 *  personali (D-148), in UNA
 *  frase (il pool ha una connessione sola: due frasi sono due giri di rete in fila). */
async function perSessione(db, tenant, username) {
  const r = await db.query(
    `SELECT u.username, u.nome, u.livello, u.attivo, u.sessione,
            COALESCE((SELECT json_object_agg(p.permesso, p.concesso)
                        FROM permesso_livello p
                       WHERE p.tenant_id = u.tenant_id AND p.livello = u.livello), '{}'::json) AS permessi,
            COALESCE((SELECT json_object_agg(q.permesso, q.concesso)
                        FROM permesso_utente q
                       WHERE q.tenant_id = u.tenant_id AND q.username = u.username), '{}'::json) AS personali
       FROM utente u
      WHERE u.tenant_id = $1 AND u.username = $2`,
    [tenant, username]);
  return r.rows[0] || null;
}

/** Come perSessione, ma cercando per codice Telegram (D-147): il bot del Pi. */
async function perTelegram(db, tenant, tg) {
  const r = await db.query(
    `SELECT u.username, u.nome, u.livello, u.attivo, u.sessione,
            COALESCE((SELECT json_object_agg(p.permesso, p.concesso)
                        FROM permesso_livello p
                       WHERE p.tenant_id = u.tenant_id AND p.livello = u.livello), '{}'::json) AS permessi,
            COALESCE((SELECT json_object_agg(q.permesso, q.concesso)
                        FROM permesso_utente q
                       WHERE q.tenant_id = u.tenant_id AND q.username = u.username), '{}'::json) AS personali
       FROM utente u
      WHERE u.tenant_id = $1 AND u.telegram_id = $2`,
    [tenant, String(tg)]);
  return r.rows[0] || null;
}

/** La riga pubblica di un solo utente: serve a conoscere lo stato PRIMA di una modifica,
 *  per il delta dell'audit (D-074). Senza, "cosa ha cambiato" sarebbe "cio' che ha inviato",
 *  che e' una cosa diversa: un campo rispedito identico non e' una modifica. */
async function uno(db, tenant, username) {
  const r = await db.query(
    `SELECT ${PUBBLICHE} FROM utente WHERE tenant_id = $1 AND username = $2`, [tenant, username]);
  return r.rows[0] || null;
}

async function lista(db, tenant) {
  const r = await db.query(
    `SELECT ${PUBBLICHE} FROM utente WHERE tenant_id = $1 ORDER BY livello, username`, [tenant]);
  return r.rows;
}

async function righePermessi(db, tenant) {
  const r = await db.query(
    `SELECT livello, permesso, concesso, aggiornato, aggiornato_da
       FROM permesso_livello WHERE tenant_id = $1 ORDER BY livello, permesso`, [tenant]);
  return r.rows;
}

/* `sessione` parte da un numero CASUALE, e cosi' ricomincia a ogni cambio di username
 * (D-073). Da quando uno username si puo' cambiare, si puo' anche liberare e riassegnare:
 * se partisse sempre da 1, il cookie rimasto sul telefono del vecchio "tony" (u:"tony",
 * v:1) aprirebbe l'account del nuovo "tony" appena creato, che ha anche lui sessione 1. */
const SESSIONE_NUOVA = "(floor(random() * 1000000000))::int + 1";

/** null se lo username esiste gia' (il vincolo e' la chiave primaria, non un SELECT prima). */
async function crea(db, tenant, u, chi) {
  const r = await db.query(
    `INSERT INTO utente (tenant_id, username, nome, hash, segreto, livello, sessione, creato_da, aggiornato_da)
     VALUES ($1, $2, $3, $4, $5, $6::smallint, ${SESSIONE_NUOVA}, $7, $7)
     ON CONFLICT (tenant_id, username) DO NOTHING
     RETURNING ${PUBBLICHE}`,
    [tenant, u.username, u.nome, u.hash, u.segreto == null ? null : u.segreto, u.livello, chi]);
  return r.rows[0] || null;
}

/** Campi assenti (undefined/null) restano come sono. Disattivare incrementa `sessione`:
 *  i cookie gia' emessi muoiono subito e non tornano validi se l'utente viene riattivato
 *  entro le 12 ore. */
async function modifica(db, tenant, username, c, chi) {
  const r = await db.query(
    `UPDATE utente
        SET nome = COALESCE($3::text, nome),
            livello = COALESCE($4::smallint, livello),
            attivo = COALESCE($5::boolean, attivo),
            telegram_id = CASE WHEN $7::text IS NULL THEN telegram_id ELSE NULLIF($7::text, '') END,
            sessione = sessione + CASE WHEN attivo AND $5::boolean IS FALSE THEN 1 ELSE 0 END,
            aggiornato = now(),
            aggiornato_da = $6
      WHERE tenant_id = $1 AND username = $2
      RETURNING ${PUBBLICHE}`,
    [tenant, username, c.nome == null ? null : c.nome, c.livello == null ? null : c.livello,
      c.attivo == null ? null : c.attivo, chi, c.telegram_id == null ? null : String(c.telegram_id)]);
  return r.rows[0] || null;
}

/** Nuova password = nuova versione di sessione: chi conosceva la vecchia e aveva gia' un
 *  cookie resta fuori subito. Ritorna la nuova versione (serve a rifare il cookie a chi
 *  ha cambiato la propria), o null se l'utente non esiste. */
async function impostaPassword(db, tenant, username, hash, segreto, chi) {
  const r = await db.query(
    `UPDATE utente SET hash = $3, segreto = $4, sessione = sessione + 1, aggiornato = now(), aggiornato_da = $5
      WHERE tenant_id = $1 AND username = $2
      RETURNING sessione`,
    [tenant, username, hash, segreto == null ? null : segreto, chi]);
  return r.rows[0] ? r.rows[0].sessione : null;
}

/** Nuovo username. null = l'utente non c'e', false = il nuovo nome e' gia' di un altro.
 *  I cookie dell'utente muoiono (portano il nome vecchio) e `sessione` riparte da un
 *  numero casuale: vedi SESSIONE_NUOVA. Le eccezioni personali (D-148) seguono il nome nuovo
 *  da sole (FK con ON UPDATE CASCADE). Le schede di tracciabilita' gia' firmate
 *  (`preparazione.chi`) restano col nome di allora: sono un registro, non si riscrivono.
 *  Dentro una transazione, false va trasformato in un errore: dopo il 23505 Postgres ha
 *  gia' annullato la transazione, e un COMMIT risponderebbe ROLLBACK senza lanciare. */
async function rinomina(db, tenant, username, nuovo, chi) {
  try {
    const r = await db.query(
      `UPDATE utente SET username = $3, sessione = ${SESSIONE_NUOVA}, aggiornato = now(), aggiornato_da = $4
        WHERE tenant_id = $1 AND username = $2
        RETURNING ${PUBBLICHE}`,
      [tenant, username, nuovo, chi]);
    return r.rows[0] || null;
  } catch (e) {
    if (e && e.code === "23505") return false;
    throw e;
  }
}

/** Le copie cifrate delle password: le legge SOLO /api/accessi, e solo per l'account di
 *  emergenza. Fuori da PUBBLICHE di proposito: nessun'altra lettura le porta con se'. */
async function segreti(db, tenant) {
  const r = await db.query("SELECT username, segreto FROM utente WHERE tenant_id = $1", [tenant]);
  return r.rows;
}

/** Una riga per permesso. `aggiornato`/`aggiornato_da` si muovono solo se il valore
 *  cambia davvero: altrimenti salvare la matrice senza toccarla riscriverebbe "chi ha
 *  deciso cosa" su tutte le righe. */
async function impostaPermesso(db, tenant, livello, permesso, concesso, chi) {
  await db.query(
    `INSERT INTO permesso_livello (tenant_id, livello, permesso, concesso, aggiornato_da)
     VALUES ($1, $2::smallint, $3, $4::boolean, $5)
     ON CONFLICT (tenant_id, livello, permesso) DO UPDATE
        SET concesso = EXCLUDED.concesso, aggiornato = now(), aggiornato_da = EXCLUDED.aggiornato_da
      WHERE permesso_livello.concesso IS DISTINCT FROM EXCLUDED.concesso`,
    [tenant, livello, permesso, concesso, chi]);
}

/** Le eccezioni personali (D-148) di tutti gli utenti del tenant. */
async function righePermessiUtente(db, tenant) {
  const r = await db.query(
    `SELECT username, permesso, concesso, aggiornato, aggiornato_da
       FROM permesso_utente WHERE tenant_id = $1 ORDER BY username, permesso`, [tenant]);
  return r.rows;
}

/** Un'eccezione personale. `concesso` null = la persona torna a seguire il livello: la riga si
 *  cancella (chi e quando restano nell'audit). Come per il livello, una riga gia' uguale non
 *  si riscrive. */
async function impostaPermessoUtente(db, tenant, username, permesso, concesso, chi) {
  if (concesso == null) {
    await db.query("DELETE FROM permesso_utente WHERE tenant_id = $1 AND username = $2 AND permesso = $3",
      [tenant, username, permesso]);
    return;
  }
  await db.query(
    `INSERT INTO permesso_utente (tenant_id, username, permesso, concesso, aggiornato_da)
     VALUES ($1, $2, $3, $4::boolean, $5)
     ON CONFLICT (tenant_id, username, permesso) DO UPDATE
        SET concesso = EXCLUDED.concesso, aggiornato = now(), aggiornato_da = EXCLUDED.aggiornato_da
      WHERE permesso_utente.concesso IS DISTINCT FROM EXCLUDED.concesso`,
    [tenant, username, permesso, concesso, chi]);
}

/* ---------------------------------------------------------------- locali (D-165) */

/** I locali che esistono (le righe di `tenant`), il piu' vecchio per primo. */
/* L'ELENCO DEI LOCALI SI RICORDA 30 SECONDI (D-225). Lo chiede la sessione dell'account di emergenza a OGNI richiesta, e cambia una volta ogni
   mesi (si aggiunge un locale): una query per richiesta, di cui ogni computer ne fa ~12 al minuto, per un dato quasi fisso. La memoria sta
   nell'istanza (globalThis, come il pool): dopo 30 s si rilegge. Un locale nuovo (tabella `tenant`, lo crea il Pi, non il web) compare quindi
   entro mezzo minuto. Il pannello Accessi, che deve vedere i locali com'e' adesso, legge sempre fresco: `fresco`. */
const MEMO_LOCALI_MS = 30000;
async function locali(db, fresco) {
  const g = globalThis, m = g.__mdz_locali__;
  if (!fresco && m && Date.now() - m.t < MEMO_LOCALI_MS) return m.rows;
  const r = await db.query("SELECT tenant_id AS id, nome, piva FROM tenant ORDER BY creato, tenant_id");
  g.__mdz_locali__ = { t: Date.now(), rows: r.rows };
  return r.rows;
}

/** I locali in cui puo' entrare questo utente: TUTTI tranne quelli con un'eccezione `consentito = false`.
 *  Una sola frase, riletta a ogni richiesta (come i permessi): togliere un locale vale dal clic dopo. */
async function localiConsentiti(db, tenant, username) {
  const r = await db.query(
    `SELECT t.tenant_id AS id, t.nome
       FROM tenant t
      WHERE NOT EXISTS (SELECT 1 FROM accesso_locale a
                         WHERE a.tenant_id = $1 AND a.username = $2 AND a.locale = t.tenant_id
                           AND a.consentito = false)
      ORDER BY t.creato, t.tenant_id`, [tenant, username]);
  return r.rows;
}

/** Le eccezioni di tutti gli utenti del tenant degli account (per la scheda Accessi). */
async function righeAccessoLocale(db, tenant) {
  const r = await db.query(
    `SELECT username, locale, consentito, aggiornato, aggiornato_da
       FROM accesso_locale WHERE tenant_id = $1 ORDER BY username, locale`, [tenant]);
  return r.rows;
}

/** `consentito` true = torna il default (la riga si cancella); false = eccezione scritta. Una riga gia'
 *  uguale non si riscrive. */
async function impostaAccessoLocale(db, tenant, username, locale, consentito, chi) {
  if (consentito) {
    await db.query("DELETE FROM accesso_locale WHERE tenant_id = $1 AND username = $2 AND locale = $3",
      [tenant, username, locale]);
    return;
  }
  await db.query(
    `INSERT INTO accesso_locale (tenant_id, username, locale, consentito, aggiornato_da)
     VALUES ($1, $2, $3, false, $4)
     ON CONFLICT (tenant_id, username, locale) DO UPDATE
        SET consentito = false, aggiornato = now(), aggiornato_da = EXCLUDED.aggiornato_da
      WHERE accesso_locale.consentito IS DISTINCT FROM false`,
    [tenant, username, locale, chi]);
}

/** Elimina l'utente per sempre (D-306). I figli con chiave esterna (permessi personali, locali, scarico) vanno via da soli
 *  (ON DELETE CASCADE); `reparto_accesso` non ha chiave esterna, si toglie qui. false = l'utente non c'era. */
async function elimina(db, tenant, username) {
  const r = await db.query("DELETE FROM utente WHERE tenant_id = $1 AND username = $2", [tenant, username]);
  if (!r.rowCount) return false;
  await db.query("DELETE FROM reparto_accesso WHERE username = $1", [username]);
  return true;
}

async function segnaAccesso(db, tenant, username) {
  await db.query("UPDATE utente SET ultimo_accesso = now() WHERE tenant_id = $1 AND username = $2",
    [tenant, username]);
}

module.exports = { perLogin, perSessione, perTelegram, uno, lista, righePermessi, crea, modifica, impostaPassword,
  rinomina, elimina, segreti, impostaPermesso, righePermessiUtente, impostaPermessoUtente, segnaAccesso,
  locali, localiConsentiti, righeAccessoLocale, impostaAccessoLocale };
