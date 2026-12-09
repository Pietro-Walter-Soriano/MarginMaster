"use strict";
const A = require("../_lib/auth.js"), DB = require("../_lib/db.js");
const P = require("../_lib/permessi.js");
const { LOCALI, confronta } = require("../_lib/confronto_locali.js");

function dataOk(s) {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(s || "")) return false;
  const d = new Date(s + "T00:00:00Z");
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === s;
}

module.exports = async function confrontoLocali(req, res) {
  A.headerBase(res);
  res.setHeader("Vary", "Cookie");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const rispondi = (codice, corpo) => { res.statusCode = codice; return res.end(req.method === "HEAD" ? undefined : JSON.stringify(corpo)); };
  const errore = (codice, testo) => rispondi(codice, { errore: testo });
  if (!["GET", "HEAD"].includes(req.method)) { res.setHeader("Allow", "GET, HEAD"); return errore(405, "Metodo non consentito."); }
  const { sess, codice, errore: motivo } = await A.accesso(req, A.config(process.env), "contabili");
  if (!sess) return errore(codice, motivo);
  if (!P.puo(sess, "confronto_locali") || sess.fonte === "chat" || !LOCALI.every(id => sess.locali?.some(l => l.id === id)))
    return errore(403, "Il confronto richiede il relativo permesso e l’accesso a entrambi i locali.");

  const q = new URL(req.url, "http://locale").searchParams, dal = q.get("dal"), al = q.get("al");
  if (!dataOk(dal) || !dataOk(al) || dal > al) return errore(400, "Intervallo non valido.");
  const dettaglio = q.has("articolo") || q.has("unita") ? { nome: q.get("articolo")?.trim(), unita: q.get("unita")?.trim() } : null;
  if (dettaglio && (!dettaglio.nome || dettaglio.nome.length > 4096 || !dettaglio.unita || dettaglio.unita.length > 128))
    return errore(400, "Articolo o unità non validi.");
  const p = DB.pool();
  if (!p) return errore(503, "Database non configurato.");
  if (req.method === "HEAD") return rispondi(200);
  try {
    const { rows } = await p.query(`
      SELECT f.tenant_id, f.fornitore, f.piva, r.descrizione, r.unita, r.codice_articolo, r.qty, r.totale,
             COALESCE(m.categoria, r.categoria) AS categoria, COALESCE(m.sottocategoria, r.sottocategoria) AS sottocategoria,
             m.categoria IS NOT NULL AS classe_manuale, m.gruppo
             ${dettaglio ? ", f.id_sdi, f.numero, to_char(f.data, 'YYYY-MM-DD') AS data" : ""}
        FROM fattura f JOIN riga r ON (r.tenant_id, r.id_sdi) = (f.tenant_id, f.id_sdi)
        LEFT JOIN classe_manuale m ON (m.tenant_id, m.descrizione, m.fornitore) = (r.tenant_id, r.descrizione, f.fornitore)
       WHERE f.tenant_id = ANY($1::text[]) AND f.data BETWEEN $2::date AND $3::date
         AND NOT f.e_nota_credito AND r.classe IN ('merce', 'nonfood') AND r.qty > 0 AND r.totale > 0.05
         AND NULLIF(trim(r.unita), '') IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM fattura_esclusa e WHERE (e.tenant_id, e.id_sdi) = (f.tenant_id, f.id_sdi))
         AND NOT EXISTS (SELECT 1 FROM riga_esclusa e WHERE (e.tenant_id, e.id_sdi) = (r.tenant_id, r.id_sdi)
           AND e.totale_cent = round(r.totale * 100)::bigint AND e.descrizione = trim(regexp_replace(upper(r.descrizione), '[[:space:]]+', ' ', 'g')))
         AND NOT EXISTS (SELECT 1 FROM prodotto_cestinato c WHERE c.tenant_id = r.tenant_id
           AND c.descrizione = r.descrizione AND c.fornitore = f.fornitore)
    `, [LOCALI, dal, al]);
    const esito = confronta(rows, dettaglio);
    if (dettaglio) {
      const [articolo] = esito.articoli;
      if (esito.ambigui) return errore(409, "Nel periodo scelto lo stesso fornitore usa codici diversi per questo articolo: i prezzi non sono confrontabili.");
      return rispondi(200, { dal, al, articolo: articolo ?? null });
    }
    return rispondi(200, { dal, al, ...esito });
  } catch (e) {
    console.error("confronto_locali:", e.code || e.name);
    return errore(502, "Non è stato possibile leggere gli acquisti dei due locali.");
  }
};