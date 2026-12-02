/* MEDUZA · /api/articolo — cerca un ARTICOLO di fattura per nome (anche storpiato) e dice il suo prezzo e la sua storia.
 *
 * GET ?prodotto=<testo>[&fornitore=<testo>][&righe=<n>]
 *   → { ok, locale, trovato, ambiguo, articolo, alternative, storia, sconti, altri }
 *     trovato     true se un articolo supera la soglia di somiglianza
 *     ambiguo     true se due articoli diversi stanno a testa a testa: NON si sceglie, `alternative` li elenca (al massimo 5)
 *     articolo    { fornitore, descrizione, righe, ultima, punteggio } — il migliore
 *     storia      le ultime `righe` (default 10, max 30) righe di fattura dell'articolo: { data, sdi, qta, unita, prezzo, totale }
 *     sconti      righe negative o «sconto» sulle stesse fatture
 *     altri       gli altri candidati simili (nome, fornitore, ultima fattura), senza storia
 *
 * Nata dalla voce (Walter, 02/12): «l'agente non deve fare calcoli, deve usare le API del gestionale». Prima la voce teneva un catalogo suo e
 * una ricerca sua; ora la ricerca sta qui (api/_lib/articolo_cerca.js), una volta sola. Sola lettura. Permesso «contabili», come l'archivio
 * fatture e Alert prezzi. Il tenant e' il locale della sessione, mai la query. Il catalogo (fornitore, descrizione, n righe, ultima data) si
 * tiene in memoria 5 minuti per istanza: e' un elenco di qualche migliaio di voci, non il database.
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const CERCA = require("../_lib/articolo_cerca.js");

const CACHE = new Map();            // tenant -> { t, catalogo }
const TTL = 300e3;
const NORMALIZZA = "btrim(regexp_replace(r.descrizione, '[[:space:]]+', ' ', 'g'))";

async function catalogo(p, tenant) {
  const c = CACHE.get(tenant);
  if (c && Date.now() - c.t < TTL) return c.catalogo;
  const r = await p.query(
    `SELECT f.fornitore, ${NORMALIZZA} AS descrizione, count(*)::int AS righe, to_char(max(f.data), 'YYYY-MM-DD') AS ultima
       FROM riga r JOIN fattura f ON f.tenant_id = r.tenant_id AND f.id_sdi = r.id_sdi
      WHERE r.tenant_id = $1 GROUP BY 1, 2`, [tenant]);
  const cat = r.rows.map(x => ({ fornitore: x.fornitore || "", descrizione: x.descrizione || "", righe: x.righe, ultima: x.ultima }));
  if (cat.length) CACHE.set(tenant, { t: Date.now(), catalogo: cat });
  return cat;
}

module.exports = async function articolo(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET, HEAD"); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "contabili");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;

  const u = new URL(req.url, "http://x");
  const prodotto = (u.searchParams.get("prodotto") || "").trim().slice(0, 200);
  const fornitore = (u.searchParams.get("fornitore") || "").trim().slice(0, 120);
  const n = Math.min(30, Math.max(1, Number(u.searchParams.get("righe")) || 10));
  if (!prodotto) return male(400, "prodotto obbligatorio");
  if (req.method === "HEAD") { res.statusCode = 200; return res.end(); }

  let fuori;
  try {
    const cat = await catalogo(p, tenant);
    const t = CERCA.cerca(cat, prodotto, fornitore, 8);
    fuori = { ok: true, locale: tenant, trovato: !!t.migliore, ambiguo: t.ambiguo, articolo: t.migliore, alternative: t.alternative, storia: [], sconti: [], altri: [] };
    if (t.migliore && !t.ambiguo) {
      const b = t.migliore;
      const st = await p.query(
        `SELECT to_char(f.data, 'YYYY-MM-DD') AS data, f.id_sdi, r.qty, r.unita, r.prezzo_unitario, r.totale
           FROM riga r JOIN fattura f ON f.tenant_id = r.tenant_id AND f.id_sdi = r.id_sdi
          WHERE r.tenant_id = $1 AND f.fornitore = $2 AND ${NORMALIZZA} = $3
          ORDER BY f.data DESC, f.id_sdi DESC LIMIT $4`, [tenant, b.fornitore, b.descrizione, n]);
      fuori.storia = st.rows.map(x => ({ data: x.data, sdi: x.id_sdi, qta: x.qty == null ? null : Number(x.qty), unita: x.unita || null,
        prezzo: x.prezzo_unitario == null ? null : Number(x.prezzo_unitario), totale: x.totale == null ? null : Number(x.totale) }));
      const ids = [...new Set(st.rows.map(x => x.id_sdi))].slice(0, 6);
      if (ids.length) {
        const sc = await p.query(
          `SELECT to_char(f.data, 'YYYY-MM-DD') AS data, left(${NORMALIZZA}, 70) AS descrizione, r.qty, r.prezzo_unitario, r.totale
             FROM riga r JOIN fattura f ON f.tenant_id = r.tenant_id AND f.id_sdi = r.id_sdi
            WHERE r.tenant_id = $1 AND r.id_sdi = ANY($2::text[]) AND (r.totale < 0 OR ${NORMALIZZA} ILIKE '%sconto%')
            ORDER BY f.data DESC LIMIT 12`, [tenant, ids]);
        fuori.sconti = sc.rows.map(x => ({ data: x.data, descrizione: x.descrizione, qta: x.qty == null ? null : Number(x.qty),
          prezzo: x.prezzo_unitario == null ? null : Number(x.prezzo_unitario), totale: x.totale == null ? null : Number(x.totale) }));
      }
      fuori.altri = t.candidati.filter(c => c !== b && !CERCA.stessoArticolo(c, b)).slice(0, 3);
    }
  } catch (e) {
    console.error("articolo GET:", e && e.message);
    return male(502, "database non raggiungibile");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(fuori));
};
