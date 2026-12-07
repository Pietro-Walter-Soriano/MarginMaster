/* MEDUZA · GET /api/dati_foodcost?finestra=tutto — i prezzi pagati per il FOOD COST, per chi ha «Food cost — distinte» ma NON «Dati contabili» (D-308).
 *
 * Walter, 07/12: «si può dare accesso solo a food-cost ma senza avere accesso su "Dati contabili"». Il Food cost calcola i costi dall'ultima fattura di ogni prodotto,
 * quindi ha bisogno delle RIGHE di acquisto; non ha bisogno di fatturato, costi fissi, margini, totali per categoria, P.IVA, conti contabili né di merce che non e'
 * cibo o bevanda (affitti, utenze, consulenze…). Questa rotta li taglia QUI, sul server: il browser non riceve niente di piu'. Chi ha anche i contabili continua a usare
 * /api/dati (il payload intero) e questa rotta gli risponde lo stesso, uguale.
 *
 *   - restano le righe la cui categoria sta nelle macro FOOD o BEVERAGE (config/merceologia.json, piu' le categorie create dal cliente con una macro di cibo/bevande
 *     e i prodotti che il cliente ha spostato a mano in una di queste);
 *   - di ogni riga restano prodotto, descrizione, categoria, sottocategoria, gruppo, zona, unita', quantita', importo e prezzo unitario; spariscono codice articolo e conto;
 *   - di ogni fattura restano data, fornitore e il totale delle SOLE righe tenute; spariscono numero, id SdI e P.IVA (e con loro il link «Apri fattura», che resta dei contabili).
 *
 * Il payload di partenza e' lo stesso di /api/dati (payload_cache, stesso controllo di contratto D-049); la versione filtrata si tiene 5 minuti in memoria per istanza.
 */
"use strict";
const zlib = require("zlib");
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");

let MANIFEST = null;
try { MANIFEST = require("../_lib/contratto.json"); } catch (e) { console.error("api/_lib/contratto.json assente: il controllo di versione del payload e' DISATTIVO"); }
const FINESTRE = new Set((MANIFEST && MANIFEST.finestre) || ["tutto", "24m", "12m", "9m"]);
const FAMIGLIE = new Set(["FOOD", "BEVERAGE"]);
const TTL = 300e3, CACHE = new Map();       // `${tenant}|${finestra}` -> { t, generato, corpo }
const CAMPI_RIGA = ["prodotto", "descrizione", "categoria", "sottocategoria", "gruppo", "zona", "unita", "qty", "totale", "pu"];
const k = (d, f) => String(d || "").trim().toLowerCase() + "|" + String(f || "").trim().toLowerCase();

function mappaConfig() {
  try { return (require("../../config/merceologia.json").macro || {}).mappa || {}; } catch (e) { return {}; }
}
/* le categorie che il cliente ha creato da Setup con una macro di cibo/bevande, e i prodotti spostati a mano */
async function sceltePerFamiglia(p, tenant, mappa) {
  const cat = new Set(), prod = new Set();
  const lancia = (sql) => p.query(sql, [tenant]).then(r => r.rows, () => []);
  const [create, classi] = await Promise.all([
    lancia("SELECT livello, voce, macro, comporta FROM voce_creata WHERE tenant_id=$1"),
    lancia("SELECT descrizione, fornitore, categoria, macro FROM classe_manuale WHERE tenant_id=$1"),
  ]);
  const famMacro = m => { const c = create.find(x => x.livello === "macro" && x.voce === m); return (c && c.comporta) || m; };
  for (const x of create) if (x.livello === "categoria" && x.macro && FAMIGLIE.has(famMacro(x.macro))) cat.add(x.voce);
  const buona = c => (mappa[c] && FAMIGLIE.has(mappa[c])) || cat.has(c);
  for (const x of classi) if (buona(x.categoria) || (x.macro && FAMIGLIE.has(famMacro(x.macro)))) prod.add(k(x.descrizione, x.fornitore));
  return { cat, prod };
}

function filtra(payload, mappa, scelte) {
  const buona = r => { const c = r.categoria; return (c && ((mappa[c] && FAMIGLIE.has(mappa[c])) || scelte.cat.has(c))) || scelte.prod.has(k(r.descrizione || r.prodotto, null)) || false; };
  const out = [];
  for (const f of payload.acquisti || []) {
    const righe = [];
    for (const r of f.righe || []) {
      if (!(buona(r) || scelte.prod.has(k(r.descrizione || r.prodotto, f.fornitore)))) continue;
      const o = {};
      for (const c of CAMPI_RIGA) if (r[c] !== undefined && r[c] !== null) o[c] = r[c];
      righe.push(o);
    }
    if (!righe.length) continue;
    out.push({ idSdi: null, numero: null, data: f.data, fornitore: f.fornitore, piva: null, e_nota_credito: !!f.e_nota_credito, righe,
      totale: Math.round(righe.reduce((t, r) => t + (Number(r.totale) || 0), 0) * 100) / 100 });
  }
  const m = payload.meta || {};
  return {
    meta: { fonte: m.fonte, senza_contabili: true, solo_foodcost: true, periodo: m.periodo, contratto: m.contratto, generato: m.generato, assenti: {}, viste_spente: {} },
    ricavi: [], acquisti: out, referenze: [], costi_fissi: {}, merceologia: payload.merceologia || null,
  };
}

module.exports = async function datiFoodcost(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Vary", "Cookie, Accept-Encoding");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET, HEAD"); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "foodcost");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const fin = new URL(req.url, "http://x").searchParams.get("finestra") || "tutto";
  if (!FINESTRE.has(fin)) return male(400, "finestra non ammessa: " + fin);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale, chiave = tenant + "|" + fin;

  let r;
  try {
    r = await p.query("SELECT gz, generato, verificato, fonte, contratto FROM payload_cache WHERE tenant_id=$1 AND finestra=$2", [tenant, fin]);
  } catch (e) { console.error("dati_foodcost payload_cache:", e && e.message); return male(502, "database non raggiungibile"); }
  if (!r.rows.length) return male(404, "nessun payload per la finestra " + fin + ": la sincronizzazione non e' stata eseguita per quel periodo");
  const row = r.rows[0];
  if (row.fonte !== "aruba") return male(409, "il payload nel database non dichiara dati reali: non lo servo");
  if (MANIFEST && MANIFEST.versione && row.contratto !== MANIFEST.versione)
    return male(409, "i dati in cache sono stati calcolati da un'altra versione delle metriche: non li servo");
  if (MANIFEST && MANIFEST.versione) res.setHeader("X-Meduza-Contratto", MANIFEST.versione);
  res.setHeader("X-Meduza-Generato", new Date(row.generato).toISOString());
  res.setHeader("X-Meduza-Verificato", new Date(row.verificato || row.generato).toISOString());
  res.setHeader("Cache-Control", "no-store, private");

  const gen = new Date(row.generato).getTime();
  let c = CACHE.get(chiave);
  if (!c || c.generato !== gen || Date.now() - c.t > TTL) {
    try {
      const payload = JSON.parse(zlib.gunzipSync(row.gz).toString("utf8"));
      const mappa = mappaConfig(), scelte = await sceltePerFamiglia(p, tenant, mappa);
      c = { t: Date.now(), generato: gen, corpo: Buffer.from(JSON.stringify(filtra(payload, mappa, scelte))) };
      CACHE.set(chiave, c);
    } catch (e) { console.error("dati_foodcost filtro:", e && e.message); return male(502, "dati non leggibili"); }
  }
  const gz = /\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""));
  const corpo = gz ? zlib.gzipSync(c.corpo) : c.corpo;
  if (gz) res.setHeader("Content-Encoding", "gzip");
  res.setHeader("Content-Length", String(corpo.length));
  res.statusCode = 200;
  return req.method === "HEAD" ? res.end() : res.end(corpo);
};
module.exports.filtra = filtra;
module.exports._azzera = () => CACHE.clear();
