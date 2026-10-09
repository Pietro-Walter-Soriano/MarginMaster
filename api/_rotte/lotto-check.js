/* MEDUZA · /api/lotto-check — restituisce il prossimo lotto interno univoco
 * per una coppia (nome, data_prep), interrogando il DB reale.
 *
 * GET ?nome=<testo>&data=<YYYY-MM-DD>
 *     → { lotto: "026-25-09, BRODO DI PESCE" }      // o con suffisso " (2)" ecc.
 *
 * Usato dal form di tracciabilità per il calcolo lato server del lotto già
 * durante la digitazione del nome — così eventuali collisioni con schede fuori
 * dal range corrente vengono rilevate prima del salvataggio.
 */
const A  = require("../_lib/auth.js");
const DB = require("../_lib/db.js");

const TENANT_DEFAULT = process.env.MEDUZA_TENANT || "meduza";

module.exports = async function lottoCheck(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  const male = (codice, msg) => {
    res.statusCode = codice;
    return res.end(JSON.stringify({ errore: msg }));
  };

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return male(405, "metodo non consentito");
  }

  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "tracciabilita");
  if (!acc.sess) return male(acc.codice, acc.errore);

  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");

  const u      = new URL(req.url, "http://x");
  const tenant = u.searchParams.get("tenant") || TENANT_DEFAULT;
  const nome   = (u.searchParams.get("nome") || "").trim();
  const data   = (u.searchParams.get("data") || "").trim();

  if (!nome || !/^\d{4}-\d{2}-\d{2}$/.test(data))
    return male(400, "nome e data (YYYY-MM-DD) obbligatori");

  if (req.method === "HEAD") return res.end();

  /* Ricalcola il lotto base con la stessa logica del POST */
  const aaa    = data.slice(1, 4);
  const gg     = data.slice(8, 10);
  const mm     = data.slice(5, 7);
  const nomeUp = nome.toUpperCase().replace(/[^A-Z0-9\s]/g, "").replace(/\s+/g, " ").trim();
  const base   = `${aaa}-${gg}-${mm}, ${nomeUp}`;

  /* Trova il primo lotto libero nel DB */
  const esiste = async (l) => {
    const r = await p.query(
      "SELECT 1 FROM preparazione WHERE tenant_id=$1 AND lotto_interno=$2 LIMIT 1",
      [tenant, l]
    );
    return r.rowCount > 0;
  };

  try {
    let lotto = base;
    if (await esiste(base)) {
      for (let i = 2; i <= 99; i++) {
        const cand = `${base} (${i})`;
        if (!(await esiste(cand))) { lotto = cand; break; }
        if (i === 99) lotto = `${base} (${Date.now()})`;
      }
    }
    return res.end(JSON.stringify({ lotto }));
  } catch (e) {
    console.error("lotto-check:", e && e.message);
    return male(500, "errore interno");
  }
};
