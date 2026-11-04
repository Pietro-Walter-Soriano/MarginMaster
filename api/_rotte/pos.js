/* MEDUZA · /api/pos — le vendite della cassa ZMenu, mandate dal plugin del locale (D-218).
 *
 *   GET  → { ok, locale }                       prova della chiave (il comando `test-api` del plugin)
 *   POST body [ vendita, … ]  (max 500)         scrive le vendite; la stessa vendita riscritta aggiorna, non raddoppia
 *        vendita = { id, date, saleItems: [ { itemId, quantity, cost, name } ], netAmount, finalAmount }
 *     → { ok, locale, ricevute, scritte, righe }
 *
 * Il formato e' quello che il plugin mandava gia' a iammi: cambiano solo indirizzo e chiave, non la lettura della cassa.
 *
 * NIENTE COOKIE, UNA CHIAVE PER LOCALE. Chi chiama non e' una persona ma un servizio Windows sul PC del locale: non ha una sessione.
 * Autentica con `Authorization: Bearer <chiave>`, e la chiave sta nell'ambiente di Vercel come MEDUZA_POS_KEY_<TENANT> (almeno 32
 * caratteri). Il LOCALE lo decide la chiave, mai il corpo ne' un'intestazione: una chiave di Meduza non puo' scrivere in Tuka.
 * Si confrontano tutte le chiavi a tempo costante, senza fermarsi alla prima che combacia.
 *
 * Scrive solo `vendita` e `vendita_riga`. Non tocca fatture, classificazione ne' payload: e' un canale in ingresso a se'. Finche'
 * il Pi non applica lo schema le tabelle non ci sono: risponde 503 e il plugin riprova al giro dopo (non salva lo stato).
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");

const MAX_VENDITE = 500;
const MAX_RIGHE = 500;
const MAX_BYTE = 4 * 1024 * 1024;

const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));

/* Il locale che questa chiave rappresenta, o null. Tutte le chiavi si confrontano sempre: fermarsi alla prima che combacia
   direbbe, dal tempo di risposta, quante ce ne sono prima. */
function localeDaChiave(env, k) {
  if (!k) return null;
  let trovato = null;
  for (const nome of Object.keys(env)) {
    const m = /^MEDUZA_POS_KEY_([A-Z0-9_]+)$/.exec(nome);
    const v = env[nome];
    if (!m || !v || String(v).length < 32) continue;
    if (A.eqSicuro(k, v) && !trovato) trovato = m[1].toLowerCase();
  }
  return trovato;
}

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", x => { d += x; if (d.length > MAX_BYTE) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}

const num = (v, def) => { const n = Number(v); return Number.isFinite(n) ? n : def; };
const testo = (v, max) => String(v == null ? "" : v).slice(0, max);

/* Una vendita del plugin -> la riga da scrivere, o una stringa col motivo per cui non va. */
function vendita(v, i) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return `vendita ${i + 1}: non e' un oggetto`;
  const id = testo(v.id, 64).trim();
  if (!id) return `vendita ${i + 1}: manca l'id`;
  const quando = new Date(v.date);
  if (!v.date || isNaN(quando.getTime())) return `vendita ${id}: data non valida`;
  const righe = Array.isArray(v.saleItems) ? v.saleItems : [];
  if (righe.length > MAX_RIGHE) return `vendita ${id}: troppe righe (${righe.length})`;
  return {
    id, data: quando.toISOString(),
    netto: Math.round(num(v.netAmount, 0) * 100) / 100,
    totale: Math.round(num(v.finalAmount, 0) * 100) / 100,
    righe: righe.map(r => ({
      codice: testo(r && r.itemId, 64),
      descrizione: testo(r && r.name, 200),
      quantita: num(r && r.quantity, 0),
      costo: num(r && r.cost, 0),
    })),
  };
}

/* Scrive il lotto. Le righe di una vendita gia' presente si rifanno da zero (se in cassa e' cambiato il numero di righe, non ne
   resta una vecchia). Una sola transazione: o entra tutto il lotto o niente, e il plugin lo rimanda. */
async function scrivi(cli, tenant, lista) {
  const ids = lista.map(v => v.id);
  await cli.query(
    `INSERT INTO vendita (tenant_id, id_transazione, data, giorno, netto, totale, righe_n, agg)
     SELECT $1, t.id, t.data::timestamptz, (t.data::timestamptz AT TIME ZONE 'Europe/Rome')::date, t.netto, t.totale, t.righe_n, now()
       FROM unnest($2::text[], $3::text[], $4::numeric[], $5::numeric[], $6::int[]) AS t(id, data, netto, totale, righe_n)
     ON CONFLICT (tenant_id, id_transazione) DO UPDATE
       SET data = EXCLUDED.data, giorno = EXCLUDED.giorno, netto = EXCLUDED.netto, totale = EXCLUDED.totale,
           righe_n = EXCLUDED.righe_n, agg = now()`,
    [tenant, ids, lista.map(v => v.data), lista.map(v => v.netto), lista.map(v => v.totale), lista.map(v => v.righe.length)]);
  await cli.query("DELETE FROM vendita_riga WHERE tenant_id = $1 AND id_transazione = ANY($2::text[])", [tenant, ids]);
  const tid = [], num_ = [], cod = [], des = [], qta = [], cst = [];
  for (const v of lista) v.righe.forEach((r, k) => {
    tid.push(v.id); num_.push(k + 1); cod.push(r.codice); des.push(r.descrizione); qta.push(r.quantita); cst.push(r.costo);
  });
  if (tid.length)
    await cli.query(
      `INSERT INTO vendita_riga (tenant_id, id_transazione, riga, codice, descrizione, quantita, costo_unitario)
       SELECT $1, t.id, t.riga, t.codice, t.descrizione, t.quantita, t.costo
         FROM unnest($2::text[], $3::int[], $4::text[], $5::text[], $6::numeric[], $7::numeric[]) AS t(id, riga, codice, descrizione, quantita, costo)`,
      [tenant, tid, num_, cod, des, qta, cst]);
  return tid.length;
}

module.exports = async function pos(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  if (req.method !== "GET" && req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return male(405, "metodo non consentito"); }

  const h = String(req.headers.authorization || "");
  const tenant = localeDaChiave(process.env, /^Bearer\s+(\S+)$/i.test(h) ? h.replace(/^Bearer\s+/i, "") : "");
  if (!tenant) {
    /* come il login: un tentativo sbagliato costa tempo, cosi' indovinare la chiave non e' un lavoro da ciclo veloce */
    await new Promise(r => setTimeout(r, 300 + Math.floor(Math.random() * 200)));
    return male(401, "chiave non valida");
  }

  if (req.method === "GET") { res.statusCode = 200; return res.end(JSON.stringify({ ok: true, locale: tenant })); }

  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let corpo;
  try { corpo = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!Array.isArray(corpo)) return male(400, "il corpo deve essere un elenco di vendite");
  if (corpo.length > MAX_VENDITE) return male(400, `troppe vendite in una volta (massimo ${MAX_VENDITE})`);
  if (!corpo.length) { res.statusCode = 200; return res.end(JSON.stringify({ ok: true, locale: tenant, ricevute: 0, scritte: 0, righe: 0 })); }

  /* Un lotto con una vendita sbagliata si rifiuta tutto, col motivo: meglio un errore chiaro che mezza giornata scritta. */
  const ultime = new Map();                    // la stessa vendita due volte nello stesso lotto: vale l'ultima, una riga sola
  for (let i = 0; i < corpo.length; i++) {
    const v = vendita(corpo[i], i);
    if (typeof v === "string") return male(400, v);
    ultime.set(v.id, v);
  }
  const daScrivere = [...ultime.values()];

  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  let righe;
  try { righe = await DB.transazione(p, cli => scrivi(cli, tenant, daScrivere)); }
  catch (e) {
    if (manca(e)) return male(503, "le vendite non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
    if (e && e.code === "23503") return male(400, "locale sconosciuto: " + tenant);
    console.error("pos POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non e' stato scritto nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, locale: tenant, ricevute: corpo.length, scritte: daScrivere.length, righe: righe }));
};

module.exports.localeDaChiave = localeDaChiave;
module.exports.vendita = vendita;
