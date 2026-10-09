/* MEDUZA · /api/materie_prime — suggeritore materie prime per schede tracciabilità.
 *
 * GET ?q=<testo>&fornitore=<testo>&dal=<YYYY-MM-DD>&al=<YYYY-MM-DD>&limite=<n>
 *
 * Cerca nelle righe di fattura per descrizione (ILIKE) e opzionalmente per
 * fornitore (ILIKE). Restituisce le ultime 2 forniture per ogni combinazione
 * (descrizione, fornitore), ordinate per data discendente.
 *
 * Cerca ANCHE nei preparati già salvati (tabella preparazione): vengono restituiti
 * con tipo="preparato", così il frontend li distingue visivamente e li tratta come
 * materie prime con lotto_fornitore = lotto_interno del preparato.
 *
 * Usato dall'autocomplete nel form di creazione/modifica scheda preparazione.
 *
 * Autenticazione: STESSO cookie HMAC di /api/dati.
 */
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");

const TENANT_DEFAULT = process.env.MEDUZA_TENANT || "meduza";

module.exports = async function materie_prime(req, res) {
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

  const u = new URL(req.url, "http://x");
  const tenant = u.searchParams.get("tenant") || TENANT_DEFAULT;
  const q = (u.searchParams.get("q") || "").trim();
  const qForn = (u.searchParams.get("fornitore") || "").trim();
  const dal = u.searchParams.get("dal") || null;
  const al = u.searchParams.get("al") || null;
  /* limite = max righe totali restituite (default 40: 2 forniture x ~20 prodotti) */
  const limite = Math.min(200, Math.max(1, Number(u.searchParams.get("limite")) || 40));

  const esc_like = s => s.replace(/[%_\\]/g, "\\$&");
  const patternDesc = q ? "%" + esc_like(q) + "%" : null;
  const patternForn = qForn ? "%" + esc_like(qForn) + "%" : null;

  let rows;
  try {
    /* Per ogni combinazione (descrizione, fornitore) restituisce le ultime 2
     * forniture ordinate per data discendente, poi riordina l'intero set per
     * data DESC in modo che la più recente stia sempre in cima.
     *
     * $1 = tenant, $2 = dal (null → default 365gg), $3 = al (null → no limite),
     * poi i filtri opzionali desc/forn, poi limite. */
    const params = [tenant, dal || null, al || null];
    let filtriWhere = "";

    if (patternDesc) {
      params.push(patternDesc);
      filtriWhere += ` AND r.descrizione ILIKE $${params.length}`;
    }
    if (patternForn) {
      params.push(patternForn);
      filtriWhere += ` AND f.fornitore ILIKE $${params.length}`;
    }
    params.push(limite);

    const result = await p.query(
      `SELECT * FROM (
         SELECT
           r.descrizione,
           r.unita,
           r.categoria,  /* per l'unita' di riferimento (D-064): la regola sta nel client */
           r.lotto       AS lotto_fornitore,
           f.fornitore,
           f.data        AS data_fattura,
           f.id_sdi,
           r.n           AS n_riga,
           ROW_NUMBER() OVER (
             PARTITION BY upper(r.descrizione), regexp_replace(upper(f.fornitore), '[^A-Z0-9]', '', 'g')
             ORDER BY f.data DESC
           ) AS rn
         FROM riga r
         JOIN fattura f ON (f.tenant_id = r.tenant_id AND f.id_sdi = r.id_sdi)
         WHERE r.tenant_id = $1
           AND r.qty IS NOT NULL
           AND r.qty > 0
           AND f.data >= COALESCE($2::date, CURRENT_DATE - INTERVAL '365 days')
           AND ($3::date IS NULL OR f.data <= $3::date)
           ${filtriWhere}
       ) ranked
       WHERE rn <= 2
       ORDER BY data_fattura DESC
       LIMIT $${params.length}`,
      params
    );
    rows = result.rows;
  } catch (e) {
    console.error("materie_prime GET:", e && e.message);
    return male(502, "database non raggiungibile");
  }

  /* ---- Cerca anche tra i preparati già salvati ---- */
  let preparati = [];
  try {
    const paramsPrep = [tenant];
    let filtroPrep = "";
    if (patternDesc) {
      paramsPrep.push(patternDesc);
      filtroPrep += ` AND (p.nome ILIKE $${paramsPrep.length} OR p.lotto_interno ILIKE $${paramsPrep.length})`;
    }
    paramsPrep.push(20); /* max 20 preparati nel suggeritore */
    const resPrep = await p.query(
      `SELECT p.id, p.nome, p.lotto_interno, p.data_prep, p.allergeni
       FROM preparazione p
       WHERE p.tenant_id = $1
         ${filtroPrep}
       ORDER BY p.data_prep DESC
       LIMIT $${paramsPrep.length}`,
      paramsPrep
    );
    preparati = resPrep.rows.map(function(r) {
      return {
        tipo:            "preparato",
        descrizione:     r.nome,
        lotto_fornitore: r.lotto_interno,
        unita:           null,
        fornitore:       "Preparato interno",
        data_fattura:    r.data_prep,
        preparato_id:    r.id,
        allergeni:       r.allergeni || [],   /* propagati al form padre quando si aggiunge il preparato */
        id_sdi:          null,
        n_riga:          null
      };
    });
  } catch (e) {
    console.error("materie_prime GET preparati:", e && e.message);
    /* Non blocca: i preparati sono un'aggiunta, le fatture si vedono comunque */
  }

  /* Preparati in testa, poi materie prime da fattura */
  const righe = preparati.concat(rows);

  res.statusCode = 200;
  if (req.method === "HEAD") return res.end();
  return res.end(JSON.stringify({ righe }));
};
