/* MEDUZA · cosa e' «cibo e bevande» (FOOD / BEVERAGE) — UNA sola definizione, usata da /api/dati_foodcost (D-308) e dall'archivio Fatture (D-312).
 *
 * Una riga di fattura e' di cibo o bevande se:
 *   - la sua categoria sta nelle macro FOOD o BEVERAGE (config/merceologia.json);
 *   - oppure e' una categoria creata dal cliente da Setup con una macro di cibo/bevande;
 *   - oppure il cliente ha spostato quel prodotto a mano in una di queste.
 * Una FATTURA e' «di cibo e bevande» se ha almeno una riga cosi': la fattura di un fornitore di alimentari con un detersivo nel mezzo si vede; l'affitto, le utenze,
 * il commercialista no. La regola e' scritta qui e nel permesso (api/_lib/permessi.js): chi la cambia cambia entrambi.
 *
 * Il payload da cui si decide e' quello della finestra «tutto» (payload_cache), lo stesso di /api/dati: una fattura non ancora entrata nel payload (arrivata dopo
 * l'ultima sincronizzazione) non e' classificabile, quindi per chi vede solo cibo e bevande compare al prossimo giro. Se il payload non c'e' non si mostra niente.
 */
"use strict";
const zlib = require("zlib");

const FAMIGLIE = new Set(["FOOD", "BEVERAGE"]);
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

/** Una riga di fattura del payload e' di cibo o bevande? `fornitore` = quello della fattura (serve ai prodotti spostati a mano). */
function rigaBuona(r, fornitore, mappa, scelte) {
  const c = r.categoria;
  const base = !!(c && ((mappa[c] && FAMIGLIE.has(mappa[c])) || scelte.cat.has(c))) || scelte.prod.has(k(r.descrizione || r.prodotto, null));
  return base || scelte.prod.has(k(r.descrizione || r.prodotto, fornitore));
}

/** Gli id SdI delle fatture del payload con almeno una riga di cibo o bevande. */
function fattureFB(payload, mappa, scelte) {
  const out = new Set();
  for (const f of (payload && payload.acquisti) || []) {
    if (f.idSdi == null || f.idSdi === "") continue;
    if ((f.righe || []).some(r => rigaBuona(r, f.fornitore, mappa, scelte))) out.add(String(f.idSdi));
  }
  return out;
}

const TTL = 300e3, CACHE = new Map();       // tenant -> { t, generato, set }
/** L'insieme degli id SdI «di cibo e bevande» del locale, o `null` se non si puo' decidere (nessun payload): chi chiama, in quel caso, non mostra niente. */
async function insiemeFatture(p, tenant) {
  let r;
  try { r = await p.query("SELECT gz, generato FROM payload_cache WHERE tenant_id=$1 AND finestra='tutto'", [tenant]); }
  catch (e) { console.error("famiglie_fb payload_cache:", e && e.message); return null; }
  if (!r.rows.length) return null;
  const gen = new Date(r.rows[0].generato).getTime();
  const c = CACHE.get(tenant);
  if (c && c.generato === gen && Date.now() - c.t < TTL) return c.set;
  try {
    const payload = JSON.parse(zlib.gunzipSync(r.rows[0].gz).toString("utf8"));
    const mappa = mappaConfig(), scelte = await sceltePerFamiglia(p, tenant, mappa);
    const set = fattureFB(payload, mappa, scelte);
    CACHE.set(tenant, { t: Date.now(), generato: gen, set });
    return set;
  } catch (e) { console.error("famiglie_fb filtro:", e && e.message); return null; }
}

module.exports = { FAMIGLIE, k, mappaConfig, sceltePerFamiglia, rigaBuona, fattureFB, insiemeFatture, _azzera: () => CACHE.clear() };
