/* MEDUZA · /api/vendite — gli scontrini della cassa, ricomposti dai dati grezzi di ZMenu (D-219).
 *
 *   GET ?da=AAAA-MM-GG&a=AAAA-MM-GG   → { ok, schema_ok, locale, oggi, nomi, da, a, primo, ultimo, troncato,
 *                                          scontrini: [ {id, lotto, num, parte, parti, d, g, tot, cop, cassa, op, fascia, servizio, causale, nr, sc, pz,
 *                                                        tav: {sala, tavolo}} ] }
 *        l'ELENCO dell'intervallo, leggero (niente righe): `nr` righe, `sc` sconti, `pz` i piatti (per la ricerca). `primo` e `ultimo` sono la prima e
 *        l'ultima giornata di cassa che hanno scontrini, comunque sia l'intervallo; `troncato` dice che ce n'erano piu' di MAX_LISTA.
 *   GET ?limiti=1                     → { ok, schema_ok, primo, ultimo }   solo le giornate estreme, per ancorare la barra del periodo
 *   GET ?id=N&lotto=AAAA-MM-GG        → { ok, scontrino: {…come sopra, piu' tav.aperto e righe: [ {h, o, a, n, q, p, s, iva, ord, ch} ]} }
 *        UNO scontrino per intero, quando lo si apre.
 *
 * SOLA LETTURA, e non interpreta niente di nuovo: legge `zmenu_dato` (D-218, i dati che il plugin del locale manda da ZMenu) e rimette insieme
 * lo scontrino: la testata (transactions), le righe (trans_articles), il tavolo (trans_tables) e il nome di ogni articolo (articles).
 * Cosa significano i campi, VERIFICATO sui dati veri del locale (4/11): `price` e' il TOTALE della riga (non il prezzo unitario: 2 coperti
 * da 2,50 sono `qty_weight` 2 e `price` 5), `discount` e' negativo e si somma, e somma dei prezzi + sconti = `total_amount` dello scontrino
 * (1.257 scontrini su 1.279). `owner_hash_code` lega una variante («+CHIPS DI ZUCCHINE») al suo piatto. Una quantita' come 0,334 e' una QUOTA
 * di un conto diviso fra tre; `split_num` e `trans_num` dicono quale parte del conto.
 * LA GIORNATA DI CASSA e' la data contabile (`bookkeeping_date`), non il giorno di calendario: lo scontrino delle 00:10 di domenica e' ancora la serata
 * di sabato. Uno scontrino della giornata X puo' stare nel lotto X o nel lotto X+1 (il plugin scarica per giorno di calendario): per questo si leggono due lotti.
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

const MAX_LISTA = 6000;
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
const piuGiorni = (s, n) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10) + n)).toISOString().slice(0, 10);
const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

/* La giornata di cassa di uno scontrino: la sua data contabile; se manca, il giorno del lotto in cui e' arrivato. */
const giornata = (t, lotto) => (/^\d{4}-\d{2}-\d{2}/.test(String(t.bookkeeping_date || "")) ? String(t.bookkeeping_date).slice(0, 10) : lotto);
/* la stessa regola, in SQL */
const SQL_GIORNATA = `CASE WHEN dati->>'bookkeeping_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(dati->>'bookkeeping_date', 10) ELSE lotto END`;
const SQL_LOTTO = `lotto ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`;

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

/* La testata di uno scontrino, nella forma che il browser usa sia per l'elenco sia per lo scontrino aperto. */
function testata(t, lotto) {
  return {
    id: t.id, lotto, num: t.trans_num != null ? t.trans_num : null, parte: null, parti: 1,
    d: t.trans_date || "", g: giornata(t, lotto),
    tot: r2(t.total_amount), cop: num(t.guests_num), cassa: t.till_id != null ? t.till_id : null, op: t.operator_id != null ? t.operator_id : null,
    fascia: t.foxmenu_time_slot_id != null ? t.foxmenu_time_slot_id : null, servizio: t.foxmenu_service_type_id != null ? t.foxmenu_service_type_id : null,
    causale: t.transaction_causal_id != null ? t.transaction_causal_id : null, split: t.split_num != null ? num(t.split_num) : null,
  };
}
const tavoloDi = tv => (tv ? { sala: tv.hall_num != null ? tv.hall_num : null, tavolo: tv.table_num != null ? String(tv.table_num) : "", aperto: tv.opening_time || null } : null);
/* Il conto diviso: piu' scontrini con lo stesso numero di conto nella stessa giornata di cassa sono le parti di UN conto. */
function segnaParti(lista) {
  const conta = new Map();
  for (const s of lista) { const k = s.g + "|" + s.num; conta.set(k, (conta.get(k) || 0) + 1); }
  for (const s of lista) {
    const n = conta.get(s.g + "|" + s.num) || 1;
    s.parti = n;
    s.parte = n > 1 && s.split != null ? s.split : null;
    delete s.split;
  }
}

/* Rimette insieme gli scontrini con le loro righe. Pura (nessun database): e' la parte che si prova con i dati veri. */
function costruisciGiorno({ tr, ta, tt, art, lotti }) {
  const per = (lista, chiave) => { const m = new Map(); for (const x of lista) { const k = x[chiave]; if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
  const righe = per(ta, "transaction_id"), tavoli = per(tt, "transaction_id");
  const scontrini = tr.map(t => {
    const s = testata(t, lotti && lotti.get(t.id) || (t.trans_date ? String(t.trans_date).slice(0, 10) : ""));
    s.tav = tavoloDi((tavoli.get(t.id) || [])[0]);
    s.righe = (righe.get(t.id) || []).map(x => ({
      h: x.hash_code, o: x.owner_hash_code || null, a: x.article_id,
      n: (art[x.article_id] && art[x.article_id].description) ? String(art[x.article_id].description).trim() : "Articolo n. " + x.article_id,
      q: num(x.qty_weight), p: r2(x.price), s: r2(x.discount), iva: x.vat_percent != null ? num(x.vat_percent) : null,
      ord: x.foxmenu_order_time || x.input_timestamp || null, ch: x.foxmenu_call_time || null,
    }));
    return s;
  }).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.id - b.id));
  segnaParti(scontrini);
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
  const id = sp.get("id"), lotto = sp.get("lotto");
  let da = sp.get("da"), a = sp.get("a");
  /* ?limiti=1: solo la prima e l'ultima giornata di cassa che hanno scontrini. Serve alla pagina PRIMA di disegnare la barra del periodo (che in questa
     sezione finisce sull'ultimo giorno di cassa, non sull'ultima fattura), senza scaricare l'elenco. */
  if (sp.get("limiti") !== null) {
    try {
      const lim = await p.query(`SELECT min(g) AS primo, max(g) AS ultimo FROM (SELECT ${SQL_GIORNATA} AS g FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'transactions' AND ${SQL_LOTTO}) x`, [tenant]);
      res.statusCode = 200;
      return res.end(JSON.stringify({ ok: true, schema_ok: true, primo: lim.rows[0].primo || null, ultimo: lim.rows[0].ultimo || null }));
    } catch (e) {
      if (manca(e)) { res.statusCode = 200; return res.end(JSON.stringify({ ok: true, schema_ok: false, primo: null, ultimo: null })); }
      console.error("vendite limiti:", e && e.message);
      return male(502, "database non raggiungibile");
    }
  }
  if (id !== null) {
    if (!/^\d{1,12}$/.test(id) || !giornoOk(lotto)) return male(400, "serve ?id=numero&lotto=AAAA-MM-GG");
  } else {
    if (da === null && a === null) { da = "0001-01-01"; a = "9999-12-31"; }
    if (!giornoOk(da) && da !== "0001-01-01" || !giornoOk(a) && a !== "9999-12-31") return male(400, "serve ?da=AAAA-MM-GG&a=AAAA-MM-GG");
    if (da > a) { const t = da; da = a; a = t; }          // invertite: si raddrizzano, non si rifiutano
  }

  let fuori;
  try {
    const loc = await p.query("SELECT nome FROM tenant WHERE tenant_id = $1", [tenant]);
    const locale = (loc.rows[0] && loc.rows[0].nome) || tenant;
    if (id !== null) {
      /* UNO scontrino, per intero */
      const t = (await p.query("SELECT dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'transactions' AND lotto = $2 AND chiave = $3", [tenant, lotto, id])).rows[0];
      if (!t) return male(404, "scontrino non trovato");
      const ta = (await p.query("SELECT dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'trans_articles' AND lotto = $2 AND dati->>'transaction_id' = $3 ORDER BY chiave", [tenant, lotto, id])).rows.map(x => x.dati);
      const tt = (await p.query("SELECT dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'trans_tables' AND lotto = $2 AND dati->>'transaction_id' = $3", [tenant, lotto, id])).rows.map(x => x.dati);
      const aid = [...new Set(ta.map(x => String(x.article_id)))];
      const art = {};
      if (aid.length) for (const x of (await p.query("SELECT dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'articles' AND lotto = 'anagrafica' AND chiave = ANY($2::text[])", [tenant, aid])).rows) art[x.dati.id] = x.dati;
      const s = costruisciGiorno({ tr: [t.dati], ta, tt, art, lotti: new Map([[t.dati.id, lotto]]) })[0];
      delete s.parte; delete s.parti;               // il conto diviso lo conosce l'elenco, che vede le altre parti
      fuori = { ok: true, schema_ok: true, scontrino: s };
    } else {
      const nomi = await tuttiNomi(p, tenant);
      /* la giornata di cassa X sta nel lotto X o nel lotto X+1: si leggono i lotti da `da` a `a`+1 e si tengono le giornate dell'intervallo */
      const l1 = da === "0001-01-01" ? "0001-01-01" : da, l2 = a === "9999-12-31" ? a : piuGiorni(a, 1);
      const r = await p.query(
        `WITH t AS (SELECT lotto, chiave, dati, ${SQL_GIORNATA} AS g FROM zmenu_dato
                     WHERE tenant_id = $1 AND tabella = 'transactions' AND ${SQL_LOTTO} AND lotto >= $2 AND lotto <= $3)
         SELECT lotto, dati FROM t WHERE g >= $4 AND g <= $5 ORDER BY dati->>'trans_date' DESC, chiave DESC LIMIT ${MAX_LISTA + 1}`, [tenant, l1, l2, da, a]);
      const troncato = r.rows.length > MAX_LISTA;
      const righe = r.rows.slice(0, MAX_LISTA);
      const lista = righe.map(x => testata(x.dati, x.lotto));
      const ids = lista.map(s => String(s.id));
      const lotti = [...new Set(lista.map(s => s.lotto))];
      const agg = new Map(), tav = new Map();
      if (ids.length) {
        for (const x of (await p.query(
          `SELECT ta.dati->>'transaction_id' AS tid, count(*)::int AS nr,
                  coalesce(sum(CASE WHEN ta.dati->>'discount' ~ '^-?[0-9.]+$' THEN (ta.dati->>'discount')::numeric END), 0)::float8 AS sc,
                  string_agg(DISTINCT a.dati->>'description', '|') AS pz
             FROM zmenu_dato ta LEFT JOIN zmenu_dato a ON a.tenant_id = ta.tenant_id AND a.tabella = 'articles' AND a.lotto = 'anagrafica' AND a.chiave = ta.dati->>'article_id'
            WHERE ta.tenant_id = $1 AND ta.tabella = 'trans_articles' AND ta.lotto = ANY($2::text[]) AND ta.dati->>'transaction_id' = ANY($3::text[])
            GROUP BY 1`, [tenant, lotti, ids])).rows) agg.set(x.tid, x);
        for (const x of (await p.query(
          `SELECT DISTINCT ON (dati->>'transaction_id') dati->>'transaction_id' AS tid, dati FROM zmenu_dato
            WHERE tenant_id = $1 AND tabella = 'trans_tables' AND lotto = ANY($2::text[]) AND dati->>'transaction_id' = ANY($3::text[])
            ORDER BY dati->>'transaction_id', chiave`, [tenant, lotti, ids])).rows) tav.set(x.tid, x.dati);
      }
      for (const s of lista) {
        const g = agg.get(String(s.id));
        s.nr = g ? g.nr : 0; s.sc = g ? r2(g.sc) : 0; s.pz = g && g.pz ? String(g.pz).slice(0, 400) : "";
        const tv = tavoloDi(tav.get(String(s.id)));
        s.tav = tv ? { sala: tv.sala, tavolo: tv.tavolo } : null;
      }
      segnaParti(lista);
      const lim = await p.query(
        `SELECT min(g) AS primo, max(g) AS ultimo FROM (SELECT ${SQL_GIORNATA} AS g FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'transactions' AND ${SQL_LOTTO}) x`, [tenant]);
      fuori = { ok: true, schema_ok: true, locale, oggi: oggi(), nomi, da, a, primo: lim.rows[0].primo || null, ultimo: lim.rows[0].ultimo || null, troncato, scontrini: lista };
    }
  } catch (e) {
    if (manca(e)) { res.statusCode = 200; return res.end(JSON.stringify({ ok: true, schema_ok: false, scontrini: [], nomi: {} })); }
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
