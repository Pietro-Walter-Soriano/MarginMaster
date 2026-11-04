/* MEDUZA · /api/vendite — gli scontrini della cassa, ricomposti dai dati grezzi di ZMenu (D-219).
 *
 *   GET                       → { ok, schema_ok, locale, oggi, giorni: [ {g, n, tot, cop} ], nomi }       le GIORNATE DI CASSA che hanno scontrini
 *   GET ?giorno=AAAA-MM-GG    → { ok, giorno, locale, nomi, scontrini (della giornata di cassa, anche quelli dopo mezzanotte): [ {id, num, parte, parti, d, tot, cop, cassa, op, fascia, servizio,
 *                                 causale, tav: {sala, tavolo, aperto}, righe: [ {h, o, a, n, q, p, s, iva, ord, ch} ] } ] }
 *
 * SOLA LETTURA, e non interpreta niente di nuovo: legge `zmenu_dato` (D-218, i dati che il plugin del locale manda da ZMenu) e rimette insieme
 * lo scontrino: la testata (transactions), le righe (trans_articles), il tavolo (trans_tables) e il nome di ogni articolo (articles).
 * Cosa significano i campi, VERIFICATO sui dati veri del locale (4/11): `price` e' il TOTALE della riga (non il prezzo unitario: 2 coperti
 * da 2,50 sono `qty_weight` 2 e `price` 5), `discount` e' negativo e si somma, e somma dei prezzi + sconti = `total_amount` dello scontrino
 * (1.257 scontrini su 1.279). `owner_hash_code` lega una variante («+CHIPS DI ZUCCHINE») al suo piatto. Una quantita' come 0,334 e' una QUOTA
 * di un conto diviso fra tre; `split_num` e `trans_num` dicono quale parte del conto.
 * I nomi (fascia, servizio, causale, operatore, sala) arrivano dalle anagrafiche; se l'anagrafica intera non e' ancora arrivata si usano le righe di
 * esempio della struttura, che per le tabelle piccole (fasce, servizi, causali) sono gia' tutte. Quello che non si sa resta un numero.
 *
 * Permesso «cassa»: i dati di vendita non passano dal payload contabile (fatture) e mostrano operatore, coperti e tavolo di ogni scontrino.
 * Il locale e' quello della sessione (D-165), mai la query. Nessuna scrittura, nessuna tabella nuova.
 */
"use strict";
const zlib = require("zlib");
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");

const GIORNO = /^(\d{4})-(\d{2})-(\d{2})$/;
const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = v => Math.round(num(v) * 100) / 100;
const giornoOk = s => {
  const m = GIORNO.exec(String(s || ""));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

/* La giornata di cassa di uno scontrino: la sua data contabile; se manca, il giorno del lotto in cui e' arrivato. */
const giornata = (t, lotto) => (/^\d{4}-\d{2}-\d{2}/.test(String(t.bookkeeping_date || "")) ? String(t.bookkeeping_date).slice(0, 10) : lotto);

/* Le tabelle di decodifica: [tabella, campo dell'id, campo del nome]. La sala si lega per `code`, non per `id` (trans_tables.hall_num). */
const NOMI = {
  fascia: ["foxmenu_time_slots", "id", "description"],
  servizio: ["foxmenu_service_types", "id", "description"],
  causale: ["transaction_causals", "id", "description"],
  operatore: ["operators", "id", "description"],
  sala: ["restaurant_halls", "code", "description"],
};

async function nomiDi(p, tenant, [tabella, id, nome]) {
  let righe = (await p.query("SELECT dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = $2 AND lotto = 'anagrafica'", [tenant, tabella])).rows.map(x => x.dati);
  if (!righe.length) {
    const s = await p.query("SELECT campione FROM zmenu_struttura WHERE tenant_id = $1 AND tabella = $2", [tenant, tabella]);
    righe = (s.rows[0] && Array.isArray(s.rows[0].campione)) ? s.rows[0].campione : [];
  }
  const m = {};
  for (const d of righe) if (d && d[id] != null && d[nome]) m[d[id]] = String(d[nome]).trim();
  return m;
}
async function tuttiNomi(p, tenant) {
  const out = {};
  for (const k of Object.keys(NOMI)) out[k] = await nomiDi(p, tenant, NOMI[k]);
  return out;
}

/* Rimette insieme gli scontrini di un giorno. Pura (nessun database): e' la parte che si prova con i dati veri. */
function costruisciGiorno({ tr, ta, tt, art }) {
  const per = (lista, chiave) => { const m = new Map(); for (const x of lista) { const k = x[chiave]; if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
  const righe = per(ta, "transaction_id"), tavoli = per(tt, "transaction_id");
  /* il conto diviso: piu' scontrini con lo stesso numero di conto nello stesso giorno sono le parti di UN conto */
  const parti = new Map();
  for (const t of tr) parti.set(t.trans_num, (parti.get(t.trans_num) || 0) + 1);
  const scontrini = tr.map(t => {
    const tv = (tavoli.get(t.id) || [])[0] || null;
    return {
      id: t.id, num: t.trans_num != null ? t.trans_num : null,
      parte: parti.get(t.trans_num) > 1 && t.split_num != null ? num(t.split_num) : null, parti: parti.get(t.trans_num) || 1,
      d: t.trans_date || "", g: t.bookkeeping_date ? String(t.bookkeeping_date).slice(0, 10) : null,
      tot: r2(t.total_amount), cop: num(t.guests_num), cassa: t.till_id != null ? t.till_id : null, op: t.operator_id != null ? t.operator_id : null,
      fascia: t.foxmenu_time_slot_id != null ? t.foxmenu_time_slot_id : null, servizio: t.foxmenu_service_type_id != null ? t.foxmenu_service_type_id : null,
      causale: t.transaction_causal_id != null ? t.transaction_causal_id : null,
      tav: tv ? { sala: tv.hall_num != null ? tv.hall_num : null, tavolo: tv.table_num != null ? String(tv.table_num) : "", aperto: tv.opening_time || null } : null,
      righe: (righe.get(t.id) || []).map(x => ({
        h: x.hash_code, o: x.owner_hash_code || null, a: x.article_id,
        n: (art[x.article_id] && art[x.article_id].description) ? String(art[x.article_id].description).trim() : "Articolo n. " + x.article_id,
        q: num(x.qty_weight), p: r2(x.price), s: r2(x.discount), iva: x.vat_percent != null ? num(x.vat_percent) : null,
        ord: x.foxmenu_order_time || x.input_timestamp || null, ch: x.foxmenu_call_time || null,
      })),
    };
  }).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.id - b.id));
  return scontrini;
}

module.exports = async function vendite(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Vary", "Cookie, Accept-Encoding");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET, HEAD"); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "cassa");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;
  const sp = new URL(req.url || "/", "http://x").searchParams;
  const giorno = sp.get("giorno");
  if (giorno !== null && !giornoOk(giorno)) return male(400, "giorno non valido (serve AAAA-MM-GG)");

  let fuori;
  try {
    const loc = await p.query("SELECT nome FROM tenant WHERE tenant_id = $1", [tenant]);
    const locale = (loc.rows[0] && loc.rows[0].nome) || tenant;
    const nomi = await tuttiNomi(p, tenant);
    if (giorno === null) {
      /* LA GIORNATA DI CASSA, non il giorno di calendario: uno scontrino battuto all'1:10 di domenica e' ancora la serata di sabato
         (`bookkeeping_date`, la data contabile della cassa). Raggrupparli per data di calendario sposterebbe l'incasso di sabato sera alla domenica:
         il 25/10 avrebbe 83 scontrini su 113 (5.217 € su 8.202 €) che sono del 24. */
      const r = await p.query(
        `SELECT g, count(*)::int AS n, coalesce(sum(tot), 0)::float8 AS tot, coalesce(sum(cop), 0)::float8 AS cop FROM (
           SELECT CASE WHEN dati->>'bookkeeping_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(dati->>'bookkeeping_date', 10) ELSE lotto END AS g,
                  CASE WHEN dati->>'total_amount' ~ '^-?[0-9.]+$' THEN (dati->>'total_amount')::numeric END AS tot,
                  CASE WHEN dati->>'guests_num' ~ '^-?[0-9.]+$' THEN (dati->>'guests_num')::numeric END AS cop
             FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'transactions' AND lotto ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') x
          GROUP BY g ORDER BY g DESC`, [tenant]);
      fuori = { ok: true, schema_ok: true, locale, oggi: oggi(), nomi, giorni: r.rows.map(x => ({ g: x.g, n: x.n, tot: r2(x.tot), cop: num(x.cop) })) };
    } else {
      /* la giornata di cassa X = gli scontrini del giorno X dalle 6 in poi + quelli del giorno dopo fino alle 6: due lotti, filtrati per data contabile */
      const dopo = new Date(Date.UTC(+giorno.slice(0, 4), +giorno.slice(5, 7) - 1, +giorno.slice(8, 10) + 1)).toISOString().slice(0, 10);
      const lotti = [giorno, dopo];
      const leggi = async (tabella, ids) => (await p.query(
        `SELECT lotto, dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = $2 AND lotto = ANY($3::text[])
            AND ($4::text[] IS NULL OR dati->>'transaction_id' = ANY($4::text[])) ORDER BY lotto, chiave`, [tenant, tabella, lotti, ids])).rows;
      const tr = (await leggi("transactions", null)).filter(x => giornata(x.dati, x.lotto) === giorno).map(x => x.dati);
      const ids = tr.map(t => String(t.id));
      const ta = ids.length ? (await leggi("trans_articles", ids)).map(x => x.dati) : [], tt = ids.length ? (await leggi("trans_tables", ids)).map(x => x.dati) : [];
      const aid = [...new Set(ta.map(x => String(x.article_id)))];
      const art = {};
      if (aid.length) for (const x of (await p.query("SELECT dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'articles' AND lotto = 'anagrafica' AND chiave = ANY($2::text[])", [tenant, aid])).rows) art[x.dati.id] = x.dati;
      fuori = { ok: true, schema_ok: true, giorno, locale, nomi, scontrini: costruisciGiorno({ tr, ta, tt, art }) };
    }
  } catch (e) {
    if (manca(e)) { res.statusCode = 200; return res.end(JSON.stringify({ ok: true, schema_ok: false, giorni: [], nomi: {} })); }
    console.error("vendite GET:", e && e.message);
    return male(502, "database non raggiungibile");
  }
  res.statusCode = 200;
  if (req.method === "HEAD") return res.end();
  const corpo = Buffer.from(JSON.stringify(fuori));
  if (/\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""))) {
    res.setHeader("Content-Encoding", "gzip");
    return res.end(zlib.gzipSync(corpo));
  }
  return res.end(corpo);
};

module.exports.costruisciGiorno = costruisciGiorno;
module.exports.giornata = giornata;
