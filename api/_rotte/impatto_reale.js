/* MEDUZA · /api/impatto_reale — calcolo esatto dell'impatto contro il benchmark scritto a mano.
 *
 * GET ?prodotto=…&fornitore=…&base=…&dal=aaaa-mm-gg&al=aaaa-mm-gg
 *
 * Risponde con:
 *   { impatto: <numero>, spesa: <numero>, righe: <n>, unita: "<testo>" }
 *
 * impatto = SUM((prezzo_unitario - base) * qty) su tutte le righe del prodotto
 *           nella finestra, con la stessa unità di misura delle righe esistenti.
 *           Se unita è mista o assente su tutte le righe → 422 con spiegazione.
 *
 * Autenticazione: stesso cookie HMAC di /api/dati.
 */
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");

const TENANT_DEFAULT = process.env.MEDUZA_TENANT || "meduza";

module.exports = async function impatto_reale(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  const male = (codice, msg) => {
    res.statusCode = codice;
    return res.end(JSON.stringify({ errore: msg }));
  };

  if (req.method !== "GET" && req.method !== "HEAD")  {
    res.setHeader("Allow", "GET, HEAD");
    return male(405, "metodo non consentito");
  }

  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "contabili");
  if (!acc.sess) return male(acc.codice, acc.errore);

  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");

  const u = new URL(req.url, "http://x");
  const tenant   = u.searchParams.get("tenant")    || TENANT_DEFAULT;
  const prodotto = u.searchParams.get("prodotto")  || "";
  const fornitore= u.searchParams.get("fornitore") || "";
  const unita    = u.searchParams.get("unita")     || "";   /* opzionale: filtra per UM */
  const base     = parseFloat(u.searchParams.get("base") || "");
  const dal      = u.searchParams.get("dal")       || "";
  const al       = u.searchParams.get("al")        || "";

  if (!prodotto || !fornitore)   return male(400, "prodotto e fornitore obbligatori");
  if (!isFinite(base) || base <= 0) return male(400, "base deve essere un numero positivo");
  if (!dal || !al)               return male(400, "dal e al obbligatori (aaaa-mm-gg)");

  if (req.method === "HEAD") { res.statusCode = 200; return res.end(); }

  let rows;
  try {
    /* Join riga → fattura per ottenere fornitore e data documento.
     * Si usa totale/qty (prezzo effettivo pagato) e NON prezzo_unitario (dichiarato):
     * il notturno costruisce le serie di prezzo su totale/qty per la stessa ragione —
     * uno sconto che scade non appare nel dichiarato ma si vede nel pagato. */
    /* Se l'unità è specificata (chiave a 3 segmenti) filtra su di essa: evita il 422
     * quando lo stesso prodotto è fatturato in UM diverse (es. PZ e CF nello stesso periodo). */
    const params = [tenant, prodotto, fornitore, dal, al];
    const filtroUnita = unita ? " AND UPPER(TRIM(r.unita)) = UPPER($6)" : "";
    if (unita) params.push(unita);
    const r = await p.query(`
      SELECT
        r.totale / r.qty AS prezzo_eff,
        r.qty,
        r.unita
      FROM riga r
      JOIN fattura f ON f.tenant_id = r.tenant_id AND f.id_sdi = r.id_sdi
      WHERE r.tenant_id   = $1
        AND r.descrizione = $2
        /* D-087: stesso fornitore anche se scritto con punti o maiuscole diverse (un benchmark
           salvato prima dell'accorpamento porta il nome com'era) */
        AND regexp_replace(upper(f.fornitore), '[^A-Z0-9]', '', 'g') = regexp_replace(upper($3), '[^A-Z0-9]', '', 'g')
        AND f.data        BETWEEN $4 AND $5
        AND r.unita IS NOT NULL
        AND r.qty   IS NOT NULL AND r.qty > 0
        AND r.totale IS NOT NULL AND r.totale > 0
        ${filtroUnita}
    `, params);
    rows = r.rows;
  } catch (e) {
    console.error("impatto_reale query:", e && e.message);
    return male(502, "database non raggiungibile");
  }

  if (!rows.length) {
    res.statusCode = 200;
    return res.end(JSON.stringify({ impatto: null, spesa: null, righe: 0, unita: null,
      nota: "nessuna riga con unità e prezzo nel periodo" }));
  }

  /* Verifica che l'unità sia uniforme (case-insensitive): KG / kg / Kg = stessa cosa. */
  const unitaNorm = rows[0].unita.trim().toUpperCase();
  const mista = rows.some(r => r.unita.trim().toUpperCase() !== unitaNorm);
  if (mista) {
    const unita_viste = [...new Set(rows.map(r => r.unita.trim()))].join(", ");
    return male(422, "unità miste nel periodo (" + unita_viste + "): confronto non affidabile");
  }

  let impatto = 0, spesa = 0;
  for (const r of rows) {
    const p_eff = Number(r.prezzo_eff);
    const q     = Number(r.qty);
    spesa   += p_eff * q;           /* = r.totale, ricostruito */
    impatto += (p_eff - base) * q;
  }

  /* Tetto aritmetico: |impatto| non può superare la spesa totale (D-047).
   * Se succede la base è quasi certamente in un'unità diversa dai prezzi in fattura.
   * Non si silenzia: si restituisce il numero con base_errata=true per dichiararlo. */
  const impattoR = Math.round(impatto * 100) / 100;
  const spesaR   = Math.round(spesa   * 100) / 100;
  const baseErrata = Math.abs(impattoR) > Math.abs(spesaR) + 0.01;

  res.statusCode = 200;
  return res.end(JSON.stringify({
    impatto:      impattoR,
    spesa:        spesaR,
    righe:        rows.length,
    unita:        rows[0].unita.trim(),
    base_errata:  baseErrata || undefined,
  }));
};
