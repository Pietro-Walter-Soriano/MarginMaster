/* MEDUZA · /api/note_articoli — gli articoli SEGNALATI con un flag e i commenti che ci si scrivono sopra (D-246).
 *
 *   GET  → { schema_ok, puo_scrivere, note: [ {id, prodotto, fornitore, unita, stato, chi, quando, risolta_da, risolta_il,
 *                                              commenti: [ {id, testo, chi, quando} ] } ] }
 *   POST { azione: "segnala", prodotto, fornitore?, unita?, testo? }   mette il flag (se c'e' gia', lo riapre; il testo e' il primo commento)
 *   POST { azione: "togli", id }                                        toglie il flag: sparisce la nota con i suoi commenti
 *   POST { azione: "commenta", id, testo }                              aggiunge un commento
 *   POST { azione: "commento-elimina", id }                             toglie un commento
 *   POST { azione: "stato", id, stato: "aperta" | "risolta" }           archivia / riapre
 *        → { ok, …lo stato di GET }
 *
 * LEGGERE basta «contabili» (i nomi degli articoli e i prezzi stanno li'); SCRIVERE vuole «promemoria» (lo stesso di chi scrive i promemoria di prezzo).
 * Una nota per articolo (chiave: nome in maiuscolo): segnalare due volte lo stesso articolo non ne crea due. Ogni scrittura ha la sua riga di registro
 * (audit) nella STESSA transazione e la copia per il ripristino dal trigger (D-202). Il tenant e' quello della sessione (D-165).
 * Senza le tabelle (schema non ancora applicato dal Pi) GET risponde 200 con `schema_ok: false` e la pagina si apre in sola lettura.
 */
"use strict";
const A = require("../_lib/auth.js");
const P = require("../_lib/permessi.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");

const MAX_NOTE = 3000;
const MAX_COMMENTI = 200;       // per nota
const MAX_TESTO = 2000;
const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;       // a capo e tab vanno bene nei commenti

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "";
    req.on("data", c => { d += c; if (d.length > 16384) { req.destroy(); ko(new Error("troppo grande")); } });
    req.on("end", () => ok(d));
    req.on("error", ko);
  });
}

/* testo di un campo libero: stringa, senza caratteri di controllo, di lunghezza limitata */
function testo(v, nome, max, obbligatorio) {
  if (v == null || String(v).trim() === "") { if (obbligatorio) throw new DB.Rifiuto(400, nome + ": scrivi qualcosa"); return null; }
  if (typeof v !== "string") throw new DB.Rifiuto(400, nome + " non valido");
  const t = v.replace(/\r\n?/g, "\n").trim();
  if (t.length > max) throw new DB.Rifiuto(400, nome + ": al massimo " + max + " caratteri");
  if (CTRL.test(t)) throw new DB.Rifiuto(400, nome + ": contiene caratteri non ammessi");
  return t;
}
const idNota = v => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new DB.Rifiuto(400, "nota non valida"); return n; };

async function leggiStato(db, tenant) {
  const n = await db.query(
    `SELECT id, prodotto, fornitore, unita, stato, chi, quando, risolta_da, risolta_il FROM nota_articolo WHERE tenant_id=$1
      ORDER BY (stato='aperta') DESC, quando DESC, id DESC LIMIT ${MAX_NOTE}`, [tenant]);
  const c = await db.query(
    `SELECT id, nota_id, testo, chi, quando FROM nota_articolo_commento WHERE tenant_id=$1 ORDER BY id`, [tenant]);
  const per = new Map();
  for (const r of c.rows) {
    const k = Number(r.nota_id);
    if (!per.has(k)) per.set(k, []);
    per.get(k).push({ id: Number(r.id), testo: r.testo, chi: r.chi, quando: r.quando });
  }
  return { schema_ok: true, note: n.rows.map(x => Object.assign({}, x, { id: Number(x.id), commenti: per.get(Number(x.id)) || [] })) };
}

async function leggiNota(cli, tenant, id) {
  const r = (await cli.query(`SELECT id, prodotto, stato FROM nota_articolo WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenant, id])).rows[0];
  if (!r) throw new DB.Rifiuto(404, "nota non trovata");
  return r;
}

async function aggiungiCommento(cli, tenant, sess, nota, t) {
  const n = Number((await cli.query("SELECT count(*)::int AS n FROM nota_articolo_commento WHERE tenant_id=$1 AND nota_id=$2", [tenant, nota.id])).rows[0].n);
  if (n >= MAX_COMMENTI) throw new DB.Rifiuto(400, "troppi commenti su questa nota (al massimo " + MAX_COMMENTI + ")");
  const r = await cli.query(
    `INSERT INTO nota_articolo_commento (tenant_id, nota_id, testo, chi) VALUES ($1,$2,$3,$4) RETURNING id`, [tenant, nota.id, t, sess.utente || "?"]);
  await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "nota_articolo_commento", chiave: String(r.rows[0].id), etichetta: nota.prodotto,
    campi: { commento: { da: null, a: t.length > 200 ? t.slice(0, 200) + "…" : t } } });
}

async function segnala(cli, tenant, sess, c) {
  const prodotto = testo(c.prodotto, "articolo", 300, true).replace(/\s+/g, " ");
  const fornitore = testo(c.fornitore, "fornitore", 300, false);
  const unita = testo(c.unita, "unità", 30, false);
  const primo = testo(c.testo, "commento", MAX_TESTO, false);
  const ex = (await cli.query(
    `SELECT id, prodotto, stato FROM nota_articolo WHERE tenant_id=$1 AND upper(prodotto)=upper($2) FOR UPDATE`, [tenant, prodotto])).rows[0];
  let nota;
  if (ex) {
    nota = { id: Number(ex.id), prodotto: ex.prodotto };
    if (ex.stato !== "aperta") {
      await cli.query(`UPDATE nota_articolo SET stato='aperta', risolta_da=NULL, risolta_il=NULL WHERE tenant_id=$1 AND id=$2`, [tenant, nota.id]);
      await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "nota_articolo", chiave: String(nota.id), etichetta: ex.prodotto, campi: { stato: { da: ex.stato, a: "aperta" } } });
    }
  } else {
    const n = Number((await cli.query("SELECT count(*)::int AS n FROM nota_articolo WHERE tenant_id=$1", [tenant])).rows[0].n);
    if (n >= MAX_NOTE) throw new DB.Rifiuto(400, "troppi articoli segnalati (al massimo " + MAX_NOTE + ")");
    let r;
    try {
      r = await cli.query(`INSERT INTO nota_articolo (tenant_id, prodotto, fornitore, unita, chi) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [tenant, prodotto, fornitore, unita, sess.utente || "?"]);
    } catch (e) {
      if (e && e.code === "23505") throw new DB.Rifiuto(409, "questo articolo è già segnalato: riprova");
      throw e;
    }
    nota = { id: Number(r.rows[0].id), prodotto };
    await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "nota_articolo", chiave: String(nota.id), etichetta: prodotto,
      campi: { segnalato: { da: null, a: prodotto + (fornitore ? " · " + fornitore : "") } } });
  }
  if (primo) await aggiungiCommento(cli, tenant, sess, nota, primo);
}

async function togli(cli, tenant, sess, c) {
  const nota = await leggiNota(cli, tenant, idNota(c.id));
  const n = Number((await cli.query("SELECT count(*)::int AS n FROM nota_articolo_commento WHERE tenant_id=$1 AND nota_id=$2", [tenant, nota.id])).rows[0].n);
  await cli.query(`DELETE FROM nota_articolo WHERE tenant_id=$1 AND id=$2`, [tenant, nota.id]);
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "nota_articolo", chiave: String(nota.id), etichetta: nota.prodotto,
    campi: { segnalato: { da: nota.prodotto + (n ? " (con " + n + (n === 1 ? " commento)" : " commenti)") : ""), a: null } } });
}

async function commenta(cli, tenant, sess, c) {
  const nota = await leggiNota(cli, tenant, idNota(c.id));
  await aggiungiCommento(cli, tenant, sess, nota, testo(c.testo, "commento", MAX_TESTO, true));
}

async function commentoElimina(cli, tenant, sess, c) {
  const id = idNota(c.id);
  const r = await cli.query(`DELETE FROM nota_articolo_commento WHERE tenant_id=$1 AND id=$2 RETURNING nota_id, testo`, [tenant, id]);
  if (!r.rows.length) throw new DB.Rifiuto(404, "commento non trovato");
  const nota = (await cli.query(`SELECT prodotto FROM nota_articolo WHERE tenant_id=$1 AND id=$2`, [tenant, r.rows[0].nota_id])).rows[0];
  const t = r.rows[0].testo;
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "nota_articolo_commento", chiave: String(id), etichetta: nota ? nota.prodotto : null,
    campi: { commento: { da: t.length > 200 ? t.slice(0, 200) + "…" : t, a: null } } });
}

async function stato(cli, tenant, sess, c) {
  if (c.stato !== "aperta" && c.stato !== "risolta") throw new DB.Rifiuto(400, "stato non valido");
  const nota = await leggiNota(cli, tenant, idNota(c.id));
  if (nota.stato === c.stato) return;
  if (c.stato === "risolta") await cli.query(`UPDATE nota_articolo SET stato='risolta', risolta_da=$3, risolta_il=now() WHERE tenant_id=$1 AND id=$2`, [tenant, nota.id, sess.utente || "?"]);
  else await cli.query(`UPDATE nota_articolo SET stato='aperta', risolta_da=NULL, risolta_il=NULL WHERE tenant_id=$1 AND id=$2`, [tenant, nota.id]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "nota_articolo", chiave: String(nota.id), etichetta: nota.prodotto, campi: { stato: { da: nota.stato, a: c.stato } } });
}

module.exports = async function noteArticoli(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "contabili");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const puoScrivere = P.puo(acc.sess, "promemoria");
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;

  if (req.method === "GET" || req.method === "HEAD") {
    let st;
    try { st = await leggiStato(p, tenant); }
    catch (e) {
      if (!manca(e)) { console.error("note_articoli GET:", e && e.message); return male(502, "database non raggiungibile"); }
      st = { schema_ok: false, note: [] };
    }
    res.statusCode = 200;
    return req.method === "HEAD" ? res.end() : res.end(JSON.stringify(Object.assign({ puo_scrivere: puoScrivere }, st)));
  }

  if (!puoScrivere) return male(403, "non autorizzato: serve il permesso «Promemoria — scrivere»");
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!c || typeof c !== "object" || Array.isArray(c)) return male(400, "body non valido");
  const AZ = { segnala, togli, commenta, "commento-elimina": commentoElimina, stato };
  const fn = Object.prototype.hasOwnProperty.call(AZ, c.azione) ? AZ[c.azione] : null;
  if (!fn) return male(400, "azione non riconosciuta");
  let st;
  try {
    st = await DB.transazione(p, async (cli) => { await fn(cli, tenant, acc.sess, c); return leggiStato(cli, tenant); });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (manca(e)) return male(503, "le note non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
    console.error("note_articoli POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non è stato cambiato nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(Object.assign({ ok: true, puo_scrivere: true }, st)));
};

module.exports.leggiStato = leggiStato;
