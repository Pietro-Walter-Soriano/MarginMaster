/* MEDUZA · la traccia di chi ha scritto cosa (D-074).
 *
 * UNA SOLA REGOLA, E NON E' NEGOZIABILE: la riga di audit si scrive con lo STESSO client
 * della transazione che scrive il dato. Non "dopo", non "in parallelo", non in un
 * `.catch(() => {})` che tiene in piedi il salvataggio quando la traccia fallisce. Se la
 * traccia non entra, il dato non entra: e' l'unico modo perche' "tutto e' tracciato" sia
 * un fatto e non una speranza. Una traccia best-effort manca esattamente nei momenti
 * anomali, che sono i soli in cui qualcuno la va a cercare.
 *
 * COSA SI REGISTRA. Non lo stato finale, ma il DELTA: {campo: {da, a}} dei soli campi
 * cambiati. "Chi ha fatto l'ultima modifica e cosa ha cambiato" deve leggersi da una riga
 * sola; ricostruirlo confrontando due versioni e' il lavoro che nessuno fara'.
 *
 * COSA NON SI REGISTRA MAI. Password, hash, copie cifrate, segreti di sessione. Di una
 * password si registra CHE e' stata cambiata (`{password: {da:"***", a:"***"}}`), non il
 * valore: un audit leggibile che contiene credenziali e' un secondo posto da cui rubarle.
 * `SEGRETI` e' la lista chiusa dei nomi di campo che vengono mascherati sempre.
 *
 * PERCHE' `chi` PUO' ESSERE L'ACCOUNT DI EMERGENZA. Quell'account e' un LV1 che vive
 * nell'ambiente Vercel e non nella tabella utenti: si registra col suo nome e con
 * `fonte='env'`, cosi' una modifica fatta dall'assistenza non si confonde con una fatta
 * dal dirigente del cliente.
 */
"use strict";

/* Nomi di campo il cui VALORE non entra mai nell'audit. Non e' una regex: una lista
 * chiusa si legge, si discute e non cattura per sbaglio un campo innocuo. */
const SEGRETI = new Set(["password", "hash", "segreto", "pw", "sessione"]);

/** Normalizza un valore per il confronto e per il JSON: Date -> ISO (le date di Postgres
 *  arrivano come oggetti e `!==` fra due Date uguali e' sempre vero), numerici di pg
 *  (numeric arriva come stringa) -> numero, undefined -> null. */
function norm(v) {
  if (v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(norm);
  return v;
}

/** Uguaglianza "abbastanza profonda" per valori di colonna: scalari, array, oggetti piani.
 *  JSON.stringify basta perche' i valori confrontati vengono da colonne, non da grafi. */
function uguali(a, b) {
  const x = norm(a), y = norm(b);
  if (x === y) return true;
  if (x == null || y == null) return false;
  if (typeof x === "number" || typeof y === "number") return Number(x) === Number(y);
  return JSON.stringify(x) === JSON.stringify(y);
}

/* Un valore lungo non entra per intero nell'audit: i promemoria sono JSON che arrivano a
 * 20.000 caratteri, e due copie per ogni salvataggio farebbero crescere la tabella piu' del
 * dato che deve ricordare. Si tiene l'inizio e si dichiara il taglio: "cosa e' cambiato"
 * resta leggibile, "il testo completo di allora" non e' una promessa che questa tabella fa. */
const MAX_VAL = 300;
function taglia(v) {
  if (typeof v !== "string" || v.length <= MAX_VAL) return v;
  return v.slice(0, MAX_VAL) + "… (" + v.length + " caratteri)";
}

/** Delta fra due oggetti {campo: valore}: solo i campi PRESENTI in `dopo` e diversi.
 *  I campi segreti compaiono mascherati se cambiati, cosi' "ha cambiato la password"
 *  resta visibile senza esporre niente. */
function delta(prima, dopo) {
  const out = {};
  for (const k of Object.keys(dopo || {})) {
    if (SEGRETI.has(k)) {
      if (dopo[k] !== undefined) out[k] = { da: "***", a: "***" };
      continue;
    }
    const a = norm(dopo[k]);
    const d = prima ? norm(prima[k]) : null;
    if (!uguali(d, a)) out[k] = { da: taglia(d), a: taglia(a) };
  }
  return Object.keys(out).length ? out : null;
}

/** Il "chi" da registrare, dalla sessione di auth.js. */
function chiDa(sess) {
  return { chi: sess && sess.utente ? String(sess.utente) : "?",
    fonte: sess && (sess.fonte === "env" || sess.fonte === "chat") ? sess.fonte : "db",
    livello: sess && Number.isInteger(sess.livello) ? sess.livello : null };
}

/** Scrive UNA riga di traccia. `cli` DEVE essere il client della transazione del dato.
 *  `campi` null = azione senza delta (creazione, cancellazione): l'azione lo dice gia'.
 *  Non ritorna niente e non ingoia errori: un errore qui deve far fallire la transazione. */
async function scrivi(cli, tenant, sess, { azione, entita, chiave, etichetta, campi }) {
  const c = chiDa(sess);
  await cli.query(
    `INSERT INTO audit (tenant_id, chi, fonte, livello, azione, entita, chiave, etichetta, campi, tx)
     VALUES ($1, $2, $3, $4::smallint, $5, $6, $7, $8, $9::jsonb, txid_current())`,
    [tenant, c.chi, c.fonte, c.livello, azione, entita, String(chiave),
      etichetta == null ? null : String(etichetta).slice(0, 300),
      campi ? JSON.stringify(campi) : null]);
}

/** Come `scrivi`, ma N righe in UNA INSERT (D-141: cento fatture segnate pagate con un clic sono
 *  cento righe di traccia, e cento giri fino a Neon non stanno nei 20 s di una funzione). Stessa
 *  regola: stesso client della transazione, nessun errore ingoiato. */
async function scriviMolte(cli, tenant, sess, voci) {
  if (!voci.length) return;
  const c = chiDa(sess);
  const par = [], val = [];
  for (const v of voci) {
    const b = par.length;
    par.push(tenant, c.chi, c.fonte, c.livello, v.azione, v.entita, String(v.chiave),
      v.etichetta == null ? null : String(v.etichetta).slice(0, 300), v.campi ? JSON.stringify(v.campi) : null);
    val.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}::smallint, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8}, $${b + 9}::jsonb, txid_current())`);
  }
  await cli.query(
    `INSERT INTO audit (tenant_id, chi, fonte, livello, azione, entita, chiave, etichetta, campi, tx)
     VALUES ${val.join(", ")}`, par);
}

/* RIPRISTINO (D-202). `tx` e' la transazione che ha scritto la riga: le copie "prima/dopo" delle righe di dati che ha toccato
 * (tabella `audit_istantanea`, scritta da trigger) hanno lo stesso numero. Una riga del registro e' ripristinabile se quelle
 * copie ci sono ancora (dopo `GIORNI_RIPRISTINO` giorni si cancellano, la riga del registro resta) e non si tratta della
 * creazione di un utente (un utente non si cancella, si disattiva). Il calcolo sta in SQL per non portare le copie nel browser. */
const GIORNI_RIPRISTINO = 15;
const COL_RIPRISTINO = `audit.tx::text AS tx,
       (audit.tx IS NOT NULL
        AND EXISTS (SELECT 1 FROM audit_istantanea s WHERE s.tx = audit.tx AND s.quando > now() - interval '${GIORNI_RIPRISTINO} days')
        AND NOT EXISTS (SELECT 1 FROM audit_istantanea s WHERE s.tx = audit.tx AND s.tabella = 'utente' AND s.op = 'I')) AS ripristinabile`;

/** Cancella le copie piu' vecchie di 15 giorni. Al piu' una volta l'ora per istanza; un errore non ferma la lettura del registro. */
async function pulisciIstantanee(db) {
  const g = globalThis;
  if (g.__mdz_pulizia && Date.now() - g.__mdz_pulizia < 3600e3) return;
  g.__mdz_pulizia = Date.now();
  try { await db.query(`DELETE FROM audit_istantanea WHERE quando < now() - interval '${GIORNI_RIPRISTINO} days'`); }
  catch (e) { console.error("audit: pulizia delle copie:", e && e.message); }
}

/** Le ultime righe di traccia di una cosa precisa (per il pannello "storico"). */
async function storico(db, tenant, entita, chiave, limite) {
  const r = await db.query(
    `SELECT quando, chi, fonte, azione, campi, ${COL_RIPRISTINO}
       FROM audit
      WHERE tenant_id = $1 AND entita = $2 AND chiave = $3
      ORDER BY quando DESC, id DESC
      LIMIT $4`,
    [tenant, entita, String(chiave), Math.min(Math.max(Number(limite) || 20, 1), 200)]);
  return r.rows;
}

/** Le ultime scritture di tutto il tenant (per la vista "Registro modifiche"). */
async function ultime(db, tenant, { limite, entita, chi } = {}) {
  /* `tenant` puo' essere un elenco (D-165): il registro mostra le scritture del locale attivo E quelle degli
     account, che stanno sul tenant degli account. */
  const par = [Array.isArray(tenant) ? tenant : [tenant]];
  let w = "";
  if (entita) { par.push(entita); w += ` AND entita = $${par.length}`; }
  if (chi) { par.push(chi); w += ` AND chi = $${par.length}`; }
  par.push(Math.min(Math.max(Number(limite) || 100, 1), 500));
  const r = await db.query(
    `SELECT quando, chi, fonte, livello, azione, entita, chiave, etichetta, campi, ${COL_RIPRISTINO}
       FROM audit WHERE tenant_id = ANY($1::text[])${w}
      ORDER BY quando DESC, id DESC LIMIT $${par.length}`, par);
  return r.rows;
}

module.exports = { SEGRETI, MAX_VAL, GIORNI_RIPRISTINO, taglia, delta, norm, uguali, chiDa, scrivi, scriviMolte, storico, ultime, pulisciIstantanee };
