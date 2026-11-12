/* MEDUZA · /api/zmenu_scelte — quali dati di ZMenu servono davvero (sezione «Dati ZMenu»).
 *
 *   GET  → { schema_ok, scelte_ok, struttura_ok, tabelle: [ {tabella, nome, desc, quando, scaricata, righe_n, n_colonne, scelta, colonne: [...]} ] }
 *   POST { tabella, colonna?, serve?: true|false|null, nota?: testo|null }   segna una tabella (colonna assente) o una colonna; serve null = «da decidere».
 *        `serve` e `nota` sono indipendenti: quello che manca resta com'era.
 *   POST { tabella, tutte: true, serve }   la stessa scelta su tutte le colonne che scarichiamo di quella tabella
 *
 * Permesso «zmenu_scelte». Chi lo ha vede nomi di tabelle e colonne di ZMenu e UN esempio di valore per colonna (preso dalle 3 righe di
 * campione che il plugin manda con la struttura; le colonne riservate e le tabelle che non scarichiamo non mostrano esempi).
 * Le scelte sono input umano: una riga di registro (audit) nella STESSA transazione, copia per il ripristino dal trigger (D-202).
 * Senza la tabella `zmenu_scelta` (schema non ancora applicato dal Pi) la pagina si apre in sola lettura e lo dice.
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const CAT = require("../_lib/zmenu_catalogo.js");
const { COLONNE } = require("./zmenu.js");

const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const CTRL = /[\u0000-\u001f\u007f]/;
const MAX_NOTA = 400;
const NOME = /^[A-Za-z0-9_.]{1,80}$/;

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "";
    req.on("data", c => { d += c; if (d.length > 8192) { req.destroy(); ko(new Error("troppo grande")); } });
    req.on("end", () => ok(d));
    req.on("error", ko);
  });
}

async function leggiStato(db, tenant) {
  let struttura = [], scelte = [], struttura_ok = true, scelte_ok = true;
  try { struttura = (await db.query("SELECT tabella, colonne, righe_n::float8 AS righe_n, campione FROM zmenu_struttura WHERE tenant_id = $1 ORDER BY tabella", [tenant])).rows; }
  catch (e) { if (!manca(e)) throw e; struttura_ok = false; }
  try { scelte = (await db.query("SELECT tabella, colonna, serve, nota, chi, quando FROM zmenu_scelta WHERE tenant_id = $1", [tenant])).rows; }
  catch (e) { if (!manca(e)) throw e; scelte_ok = false; }
  return CAT.componi({ struttura, scelte, colonneScaricate: COLONNE, scelte_ok, struttura_ok });
}

module.exports = async function zmenuScelte(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "zmenu_scelte");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;

  if (req.method === "GET" || req.method === "HEAD") {
    let stato;
    try { stato = await leggiStato(p, tenant); }
    catch (e) { console.error("zmenu_scelte GET:", e && e.message); return male(502, "database non raggiungibile"); }
    res.statusCode = 200;
    return req.method === "HEAD" ? res.end() : res.end(JSON.stringify(stato));
  }

  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!c || typeof c !== "object" || Array.isArray(c)) return male(400, "body non valido");
  const tabella = typeof c.tabella === "string" ? c.tabella : "";
  const colonna = c.colonna == null ? "" : c.colonna;
  if (!NOME.test(tabella) || typeof colonna !== "string" || (colonna !== "" && !NOME.test(colonna))) return male(400, "tabella o colonna non valide");
  /* `serve` e `nota` sono facoltativi e indipendenti: chi non c'e' resta com'era (spuntare «Serve» non cancella la nota, scrivere la nota non toglie la spunta) */
  const haServe = Object.prototype.hasOwnProperty.call(c, "serve"), haNota = Object.prototype.hasOwnProperty.call(c, "nota");
  if (!haServe && !haNota) return male(400, "serve almeno «serve» o «nota»");
  if (haServe && c.serve !== true && c.serve !== false && c.serve !== null) return male(400, "serve: deve essere true, false o null");
  let nota;
  if (haNota) {
    if (c.nota !== null && typeof c.nota !== "string") return male(400, "nota: deve essere un testo");
    const t = String(c.nota == null ? "" : c.nota).trim().replace(/[ \t]+/g, " ");
    if (t.length > MAX_NOTA || CTRL.test(t.replace(/\n/g, " "))) return male(400, "nota: al massimo " + MAX_NOTA + " caratteri, senza caratteri strani");
    nota = t === "" ? null : t;
  }
  const tutte = c.tutte === true;
  if (tutte && (colonna !== "" || !haServe || haNota)) return male(400, "«tutte» vale per una tabella intera e cambia solo «serve»");

  /* PRIMA della transazione: una SELECT su una tabella che non c'e' aborta la transazione, e il 503 chiaro diventerebbe un 502 */
  try {
    const pre = await leggiStato(p, tenant);
    if (!pre.scelte_ok) return male(503, "le scelte non sono ancora attive: manca lo schema sul database (lo applica il Pi)");
  } catch (e) { console.error("zmenu_scelte POST:", e && e.message); return male(502, "database non raggiungibile"); }

  let stato;
  try {
    stato = await DB.transazione(p, async (cli) => {
      /* si puo' scegliere solo su una voce che la pagina mostra: niente righe inventate da chi scrive il JSON a mano */
      const attuale = await leggiStato(cli, tenant);
      const valide = CAT.vociValide(attuale);
      const voci = [];
      /* UNA voce: legge la riga com'e', applica solo cio' che e' stato chiesto, scrive (o toglie, se non resta niente) e prepara la riga di registro */
      const una = async (col) => {
        const cur = (await cli.query("SELECT serve, nota FROM zmenu_scelta WHERE tenant_id=$1 AND tabella=$2 AND colonna=$3 FOR UPDATE", [tenant, tabella, col])).rows[0] || null;
        const dopoServe = haServe ? c.serve : (cur ? cur.serve : null);
        const dopoNota = haNota ? nota : (cur ? cur.nota : null);
        const prima = { serve: cur ? cur.serve : null, nota: cur ? cur.nota : null };
        if (prima.serve === dopoServe && (prima.nota || null) === (dopoNota || null)) return;          // niente di cambiato: niente riga di registro
        const etichetta = tabella + (col ? "." + col : "");
        const campi = {};
        if (prima.serve !== dopoServe) campi.serve = { da: prima.serve, a: dopoServe };
        if ((prima.nota || null) !== (dopoNota || null)) campi.nota = { da: prima.nota, a: dopoNota };
        if (dopoServe === null && dopoNota === null) {
          await cli.query("DELETE FROM zmenu_scelta WHERE tenant_id=$1 AND tabella=$2 AND colonna=$3", [tenant, tabella, col]);
          voci.push({ azione: "cancella", entita: "zmenu_scelta", chiave: etichetta, etichetta, campi });
        } else {
          await cli.query(
            `INSERT INTO zmenu_scelta (tenant_id, tabella, colonna, serve, nota, chi) VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (tenant_id, tabella, colonna) DO UPDATE SET serve=EXCLUDED.serve, nota=EXCLUDED.nota, chi=EXCLUDED.chi, quando=now()`,
            [tenant, tabella, col, dopoServe, dopoNota, acc.sess.utente]);
          voci.push({ azione: cur ? "modifica" : "crea", entita: "zmenu_scelta", chiave: etichetta, etichetta, campi });
        }
      };
      if (tutte) {
        /* tutte le colonne che SCARICHIAMO di questa tabella (le altre, quelle da aggiungere, si scelgono una per una) */
        const t = attuale.tabelle.find(x => x.tabella === tabella);
        if (!t || !t.scaricata) throw new DB.Rifiuto(404, "questa tabella non c'è nell'elenco di quelle scaricate");
        for (const col of t.colonne) if (col.scaricata) await una(col.nome);
      } else {
        if (!valide.has(tabella + CAT.SEP + colonna)) throw new DB.Rifiuto(404, "questa voce non c'è nell'elenco");
        await una(colonna);
      }
      await AUD.scriviMolte(cli, tenant, acc.sess, voci);
      return leggiStato(cli, tenant);
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    console.error("zmenu_scelte POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non è stato cambiato nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(Object.assign({ ok: true }, stato)));
};
