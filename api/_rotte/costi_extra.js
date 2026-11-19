/* MEDUZA · /api/costi_extra — i costi che non passano dal cassetto fiscale (D-242): assicurazioni, commissioni POS, fatture estere, carte di credito,
 * fitto, imposte e tasse, rimborsi km...
 *
 *   GET  → { schema_ok, costi: [ {id, descrizione, importo, frequenza, inizio, fine, giorno, tipo, voce, natura, fornitore, nota, chi, quando} ] }
 *   POST { azione: "costo", id?, descrizione, importo, frequenza, inizio, fine?, giorno?, tipo, voce?, natura?, fornitore?, nota? }   crea (senza id) o modifica
 *   POST { azione: "costo-elimina", id }
 *   POST { azione: "documento", costo, nome, mime, base64 }   allega un file (PDF, PNG o JPG, al massimo 3 MB) a un costo (D-260)
 *   POST { azione: "documento-elimina", id }
 *   GET  ?documento=ID → il file (D-260)
 *        → { ok, id?, create_nuove?: [nomi], …lo stato di GET }
 *
 * D-260 (Walter, 16/11): ogni costo sta in «Servizi» (macro FORNITURE GENERALI) con una SOTTOCATEGORIA scelta o creata scrivendola (Assicurazioni, POS, Carte di
 * credito...). Una sottocategoria nuova nasce anche in `voce_creata` (come da Setup), cosi' compare in Articoli, Setup e nello «Sposta».
 *
 * Le regole (importo, date, frequenza) stanno in src/costi_extra.js: la stessa funzione `valida` gira nel browser e qui. Il server non si fida del
 * browser: ricontrolla tutto. LEGGERE basta «contabili»: i costi sono dentro il Conto economico e dentro l'EBITDA, e chi vede quei numeri deve vedere gli
 * STESSI costi (se no due persone leggerebbero due EBITDA diversi). SCRIVERE vuole «costi_extra», spento di partenza. Ogni scrittura ha la sua riga di
 * registro (audit) nella STESSA transazione e la copia per il ripristino dal trigger (D-202). Il tenant e' quello della sessione (D-165).
 * Senza la tabella (schema non ancora applicato dal Pi) GET risponde 200 con `schema_ok: false` e la pagina si apre in sola lettura.
 */
"use strict";
const A = require("../_lib/auth.js");
const P = require("../_lib/permessi.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const CE = require("../../src/costi_extra.js");

const MAX_COSTI = 2000, MAX_DOC = 3 * 1024 * 1024, MAX_DOC_COSTO = 10;
const MIME = new Set(["application/pdf", "image/png", "image/jpeg"]);
const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const CTRL = /[\u0000-\u001f\u007f]/;

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "";
    req.on("data", c => { d += c; if (d.length > 5 * 1024 * 1024) { req.destroy(); ko(new Error("troppo grande")); } });
    req.on("end", () => ok(d));
    req.on("error", ko);
  });
}

async function leggiStato(db, tenant) {
  const r = await db.query(
    `SELECT id, descrizione, importo, frequenza, to_char(inizio,'YYYY-MM-DD') AS inizio, to_char(fine,'YYYY-MM-DD') AS fine, giorno, tipo, sottocategoria, voce, natura,
            fornitore, nota, chi, quando, (SELECT array_agg(to_char(d,'YYYY-MM-DD') ORDER BY d) FROM unnest(date_rate) AS d) AS date FROM costo_extra WHERE tenant_id=$1 ORDER BY inizio DESC, id DESC`, [tenant]);
  let docs = new Map();
  try {
    const d = await db.query("SELECT id, costo_id, nome, mime, dimensione, chi, quando FROM costo_extra_documento WHERE tenant_id=$1 ORDER BY id", [tenant]);
    for (const x of d.rows) { const k = Number(x.costo_id); if (!docs.has(k)) docs.set(k, []); docs.get(k).push({ id: Number(x.id), nome: x.nome, mime: x.mime, dimensione: Number(x.dimensione), chi: x.chi, quando: x.quando }); }
  } catch (e) { if (!manca(e)) throw e; }
  return { schema_ok: true, costi: r.rows.map(x => Object.assign({}, x, { id: Number(x.id), importo: Number(x.importo), giorno: x.giorno == null ? null : Number(x.giorno), documenti: docs.get(Number(x.id)) || [] })) };
}

const leggibile = c => c ? c.descrizione + " · " + String(Number(c.importo)).replace(".", ",") + " € " + (CE.NOME_FREQ[c.frequenza] || c.frequenza)
  + " dal " + c.inizio + (c.fine ? " al " + c.fine : "") : "—";

async function costo(cli, tenant, sess, c) {
  const v = CE.valida(c);
  if (v.errore) throw new DB.Rifiuto(400, v.errore);
  const x = v.costo;
  let fornitore = null;
  if (c.fornitore != null && String(c.fornitore).trim() !== "") {
    fornitore = String(c.fornitore).trim().replace(/\s+/g, " ");
    if (fornitore.length > 300 || CTRL.test(fornitore)) throw new DB.Rifiuto(400, "fornitore: al massimo 300 caratteri");
  }
  const campi = [x.descrizione, x.importo, x.frequenza, x.inizio, x.fine, x.giorno, x.tipo, x.voce, x.natura, fornitore, x.nota, x.sottocategoria, x.date || null];
  const nuove = x.sottocategoria ? await sottocategoriaNuova(cli, tenant, sess, x.sottocategoria) : [];
  if (c.id == null) {
    const n = Number((await cli.query("SELECT count(*)::int AS n FROM costo_extra WHERE tenant_id=$1", [tenant])).rows[0].n);
    if (n >= MAX_COSTI) throw new DB.Rifiuto(400, "troppi costi registrati (al massimo " + MAX_COSTI + ")");
    const r = await cli.query(
      `INSERT INTO costo_extra (tenant_id, descrizione, importo, frequenza, inizio, fine, giorno, tipo, voce, natura, fornitore, nota, sottocategoria, date_rate, chi)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`, [tenant].concat(campi, [sess.utente || "?"]));
    const id = Number(r.rows[0].id);
    await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "costo_extra", chiave: String(id), etichetta: x.descrizione,
      campi: { costo: { da: null, a: leggibile(Object.assign({}, x, { importo: x.importo })) } } });
    return { id, nuove };
  }
  const id = Number(c.id);
  if (!Number.isInteger(id) || id < 1) throw new DB.Rifiuto(400, "costo non valido");
  const prima = (await cli.query(
    `SELECT descrizione, importo, frequenza, to_char(inizio,'YYYY-MM-DD') AS inizio, to_char(fine,'YYYY-MM-DD') AS fine, sottocategoria FROM costo_extra WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenant, id])).rows[0];
  if (!prima) throw new DB.Rifiuto(404, "costo non trovato");
  await cli.query(
    `UPDATE costo_extra SET descrizione=$3, importo=$4, frequenza=$5, inizio=$6, fine=$7, giorno=$8, tipo=$9, voce=$10, natura=$11, fornitore=$12, nota=$13, sottocategoria=$14, date_rate=$15, chi=$16, quando=now()
      WHERE tenant_id=$1 AND id=$2`, [tenant, id].concat(campi, [sess.utente || "?"]));
  const da = leggibile(prima), a = leggibile(x);
  const campiAud = { costo: { da, a } };
  if ((prima.sottocategoria || null) !== (x.sottocategoria || null)) campiAud.sottocategoria = { da: prima.sottocategoria || null, a: x.sottocategoria || null };
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "costo_extra", chiave: String(id), etichetta: x.descrizione, campi: campiAud });
  return { id, nuove };
}


/* LE SOTTOCATEGORIE DI «SERVIZI» (D-260). Quelle del config (Consulenze e paghe, Noleggi, Pulizie...) esistono gia'; ogni altro nome e' nuovo e nasce in `voce_creata`
 * (livello sottocategoria, padre «Servizi»), come se l'avesse creato Setup: cosi' compare in Articoli, Setup e nello «Sposta». Un nome gia' creato non si ripete
 * (maiuscole, accenti e spazi non contano). Ritorna i nomi creati ORA. Senza la tabella (schema vecchio) non fa nulla: il costo si salva lo stesso. */
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
let SOTTO_CFG;
function sottoDiConfig() {
  if (SOTTO_CFG === undefined) {
    SOTTO_CFG = new Set();
    try { for (const r of require("../../config/merceologia.json").regole || []) if (r && r.categoria === CE.CATEGORIA && r.sottocategoria) SOTTO_CFG.add(piega(r.sottocategoria)); }
    catch (e) { console.error("costi_extra: config illeggibile:", e && e.message); }
  }
  return SOTTO_CFG;
}
async function sottocategoriaNuova(cli, tenant, sess, nome) {
  if (sottoDiConfig().has(piega(nome))) return [];
  let r;
  try { r = await cli.query("SELECT voce FROM voce_creata WHERE tenant_id=$1 AND livello='sottocategoria' AND padre=$2", [tenant, CE.CATEGORIA]); }
  catch (e) { if (manca(e)) return []; throw e; }
  if (r.rows.some(x => piega(x.voce) === piega(nome))) return [];
  await cli.query("INSERT INTO voce_creata (tenant_id, livello, padre, voce, macro, comporta, chi, quando) VALUES ($1,'sottocategoria',$2,$3,NULL,NULL,$4, now())", [tenant, CE.CATEGORIA, nome, sess.utente || "?"]);
  await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "voce_creata", chiave: "sottocategoria||" + CE.CATEGORIA + "|" + nome, etichetta: "sottocategoria · " + CE.CATEGORIA + " › " + nome, campi: { voce: { da: null, a: nome } } });
  return [nome];
}

/* I FILE DI UN COSTO (D-260): la polizza, la ricevuta, la fattura estera. Come i documenti del fornitore: PDF o immagine, al massimo 3 MB, il contenuto deve
 * combaciare col tipo dichiarato. */
async function documento(cli, tenant, sess, c) {
  const costo = Number(c.costo);
  if (!Number.isInteger(costo) || costo < 1) throw new DB.Rifiuto(400, "costo non valido");
  const k = (await cli.query("SELECT descrizione FROM costo_extra WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenant, costo])).rows[0];
  if (!k) throw new DB.Rifiuto(404, "costo non trovato");
  const nome = typeof c.nome === "string" ? c.nome.trim().replace(/\s+/g, " ") : "";
  if (!nome || nome.length > 200 || CTRL.test(nome)) throw new DB.Rifiuto(400, "nome del file: da 1 a 200 caratteri");
  if (!MIME.has(c.mime)) throw new DB.Rifiuto(400, "il file deve essere un PDF o un'immagine (PNG, JPG)");
  if (typeof c.base64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(c.base64)) throw new DB.Rifiuto(400, "file non leggibile");
  const buf = Buffer.from(c.base64, "base64");
  if (!buf.length) throw new DB.Rifiuto(400, "il file è vuoto");
  if (buf.length > MAX_DOC) throw new DB.Rifiuto(413, "il file supera i 3 MB: riducilo o dividilo");
  const inizio = buf.subarray(0, 4).toString("latin1");
  const coerente = c.mime === "application/pdf" ? inizio === "%PDF" : c.mime === "image/png" ? buf[0] === 0x89 && inizio.slice(1, 4) === "PNG" : buf[0] === 0xff && buf[1] === 0xd8;
  if (!coerente) throw new DB.Rifiuto(400, "il contenuto non corrisponde al tipo di file dichiarato");
  const n = Number((await cli.query("SELECT count(*)::int AS n FROM costo_extra_documento WHERE tenant_id=$1 AND costo_id=$2", [tenant, costo])).rows[0].n);
  if (n >= MAX_DOC_COSTO) throw new DB.Rifiuto(409, "troppi file per questo costo (al massimo " + MAX_DOC_COSTO + ")");
  const r = await cli.query("INSERT INTO costo_extra_documento (tenant_id, costo_id, nome, mime, dimensione, contenuto, chi) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
    [tenant, costo, nome, c.mime, buf.length, buf, sess.utente || "?"]);
  await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "costo_extra_documento", chiave: String(r.rows[0].id), etichetta: k.descrizione + " · " + nome,
    campi: { file: { da: null, a: nome }, dimensione: { da: null, a: buf.length } } });
  return { id: costo };
}
async function documentoElimina(cli, tenant, sess, c) {
  const id = Number(c.id);
  if (!Number.isInteger(id) || id < 1) throw new DB.Rifiuto(400, "file non valido");
  const r = await cli.query(
    `DELETE FROM costo_extra_documento d USING costo_extra k WHERE d.tenant_id=$1 AND d.id=$2 AND k.tenant_id=d.tenant_id AND k.id=d.costo_id RETURNING d.nome, d.costo_id, k.descrizione`, [tenant, id]);
  if (!r.rowCount) throw new DB.Rifiuto(404, "file non trovato: forse è già stato tolto");
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "costo_extra_documento", chiave: String(id), etichetta: r.rows[0].descrizione + " · " + r.rows[0].nome, campi: { file: { da: r.rows[0].nome, a: null } } });
  return { id: Number(r.rows[0].costo_id) };
}

async function costoElimina(cli, tenant, sess, c) {
  const id = Number(c.id);
  if (!Number.isInteger(id) || id < 1) throw new DB.Rifiuto(400, "costo non valido");
  const r = await cli.query(
    `DELETE FROM costo_extra WHERE tenant_id=$1 AND id=$2 RETURNING descrizione, importo, frequenza, to_char(inizio,'YYYY-MM-DD') AS inizio, to_char(fine,'YYYY-MM-DD') AS fine`, [tenant, id]);
  if (!r.rows.length) throw new DB.Rifiuto(404, "costo non trovato");
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "costo_extra", chiave: String(id), etichetta: r.rows[0].descrizione, campi: { costo: { da: leggibile(r.rows[0]), a: null } } });
  return { id };
}

module.exports = async function costiExtra(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "contabili");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const puoScrivere = P.puo(acc.sess, "costi_extra");
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;

  if (req.method === "GET" || req.method === "HEAD") {
    const qd = new URL(req.url || "/", "http://x").searchParams.get("documento");
    if (qd != null) {
      const did = Number(qd);
      if (!Number.isInteger(did) || did < 1) return male(400, "file non valido");
      let f;
      try { f = (await p.query("SELECT nome, mime, contenuto FROM costo_extra_documento WHERE tenant_id=$1 AND id=$2", [tenant, did])).rows[0]; }
      catch (e) { if (manca(e)) return male(404, "file non trovato"); console.error("costi_extra GET documento:", e && e.message); return male(502, "database non raggiungibile"); }
      if (!f) return male(404, "file non trovato");
      res.statusCode = 200;
      res.setHeader("Content-Type", f.mime);
      res.setHeader("Content-Disposition", "inline; filename*=UTF-8''" + encodeURIComponent(f.nome));
      res.setHeader("X-Content-Type-Options", "nosniff");
      return req.method === "HEAD" ? res.end() : res.end(f.contenuto);
    }
    let stato;
    try { stato = await leggiStato(p, tenant); }
    catch (e) {
      if (!manca(e)) { console.error("costi_extra GET:", e && e.message); return male(502, "database non raggiungibile"); }
      stato = { schema_ok: false, costi: [] };
    }
    res.statusCode = 200;
    return req.method === "HEAD" ? res.end() : res.end(JSON.stringify(Object.assign({ puo_scrivere: puoScrivere }, stato)));
  }

  if (!puoScrivere) return male(403, "non autorizzato: serve il permesso «Costi fuori fattura — registrare»");
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!c || typeof c !== "object" || Array.isArray(c)) return male(400, "body non valido");
  const AZ = { costo, "costo-elimina": costoElimina, documento, "documento-elimina": documentoElimina };
  const fn = Object.prototype.hasOwnProperty.call(AZ, c.azione) ? AZ[c.azione] : null;
  if (!fn) return male(400, "azione non riconosciuta");
  let stato, extra = {};
  try {
    stato = await DB.transazione(p, async (cli) => {
      const r = await fn(cli, tenant, acc.sess, c);
      if (r && Number.isInteger(r.id) && c.azione !== "costo-elimina") extra.id = r.id;           // il costo appena creato o toccato: la pagina ci allega i file
      if (r && Array.isArray(r.nuove) && r.nuove.length) extra.create_nuove = r.nuove;             // sottocategorie nate ora: la pagina le mette nell'albero di Articoli
      return leggiStato(cli, tenant);
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (manca(e)) return male(503, "i costi extra non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
    console.error("costi_extra POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non è stato cambiato nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(Object.assign({ ok: true, puo_scrivere: true }, stato, extra)));
};

module.exports.leggiStato = leggiStato;
