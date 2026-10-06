/* MEDUZA · regole condivise dalle schede di tracciabilita' (POST e PUT), D-067.
 *
 * Stanno qui e non duplicate nei due endpoint perche' la validazione DEVE essere la
 * stessa e DEVE girare prima del BEGIN: un ingrediente scartato dal PUT e accettato dal
 * POST e' una scheda che si crea ma non si salva piu'.
 */

/* Versione della scheda = `modificato` in microsecondi, come testo. Testo e non numero:
 * un bigint in microsecondi supera Number.MAX_SAFE_INTEGER e JSON lo arrotonderebbe,
 * cioe' ogni confronto darebbe "modificata da un altro" anche quando non lo e'. */
const VERSIONE_SQL = "(floor(extract(epoch from modificato) * 1000000))::bigint::text";

/* YYYY-MM-DD che esiste davvero: "2026-02-31" passa la regex ma fa fallire il cast
 * dentro la transazione, cioe' un 502 al posto di un 400 leggibile. */
function dataValida(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/* UNA COLONNA `date` NON E' UN ISTANTE, E toISOString() LA SPOSTA.
 * `node-postgres` restituisce un `date` come Date a MEZZANOTTE LOCALE. A est di Greenwich
 * `toISOString()` la riporta al giorno PRECEDENTE (30/09 locale -> "2026-09-29T22:00Z"), e
 * con `.slice(0,10)` il form riceveva il giorno prima. Misurato il 30/09 su una scheda
 * salvata il 30: il GET diceva 30/09, ma il valore reale in tabella era il 29 — cioe' ogni
 * salvataggio dal form spostava la data di preparazione di un giorno indietro, su un
 * registro HACCP dove la data di preparazione E' il dato. Si formatta dai componenti
 * locali, che sono quelli che Postgres ha inteso. */
function isoLocale(v) {
  if (v instanceof Date) {
    const z = n => String(n).padStart(2, "0");
    return v.getFullYear() + "-" + z(v.getMonth() + 1) + "-" + z(v.getDate());
  }
  return typeof v === "string" ? v.slice(0, 10) : v;
}

const MAX_ING = 100;

/* Ingredienti normalizzati. Un numero non valido e' un ERRORE, non uno zero: prima
 * `Number("abc")` diventava NaN, Postgres rifiutava la riga a meta' ciclo e l'utente
 * leggeva "database non raggiungibile". Righe senza descrizione si saltano, come prima. */
function normalizzaIngredienti(input) {
  if (!Array.isArray(input)) return { errore: "ingredienti deve essere un elenco" };
  if (input.length > MAX_ING) return { errore: `troppi ingredienti (max ${MAX_ING})` };
  const lista = [];
  for (let i = 0; i < input.length; i++) {
    const ing = input[i] || {};
    const desc = (typeof ing.descrizione === "string" ? ing.descrizione : "").trim();
    if (!desc) continue;
    let qty = null;
    if (ing.qty != null && ing.qty !== "") {
      qty = Number(ing.qty);
      if (!isFinite(qty) || qty < 0 || qty >= 1e10)
        return { errore: `quantità non valida per "${desc}"` };
    }
    let nRiga = null;
    if (ing.n_riga != null && ing.n_riga !== "") {
      nRiga = Number(ing.n_riga);
      if (!Number.isInteger(nRiga) || nRiga < 0 || nRiga > 2147483647)
        return { errore: `riga di fattura non valida per "${desc}"` };
    }
    const txt = v => (v == null || v === "" ? null : String(v));
    lista.push({ descrizione: desc, qty, unita: txt(ing.unita), id_sdi: txt(ing.id_sdi),
      n_riga: nRiga, lotto_fornitore: txt(ing.lotto_fornitore), note: txt(ing.note) });
  }
  return { lista };
}

/* Un solo INSERT multi-riga invece di N: meno andate e ritorni dentro la transazione,
 * quindi lock tenuti per meno tempo. La numerazione `n` e' compatta (1..k). */
async function inserisciIngredienti(cli, tenant, prepId, lista) {
  if (!lista.length) return;
  const vals = [], righe = [];
  lista.forEach((ing, i) => {
    const b = vals.length;
    vals.push(tenant, prepId, i + 1, ing.descrizione, ing.qty, ing.unita,
      ing.id_sdi, ing.n_riga, ing.lotto_fornitore, ing.note);
    righe.push("(" + Array.from({ length: 10 }, (_, j) => "$" + (b + j + 1)).join(",") + ")");
  });
  await cli.query(
    `INSERT INTO preparazione_ingrediente
       (tenant_id, preparazione_id, n, descrizione, qty, unita,
        id_sdi, n_riga, lotto_fornitore, note)
     VALUES ${righe.join(",")}`, vals);
}

/* Conservazione e abbattimento (06/10). Tre modalita': '+2' frigo, '-18' congelato, 'amb'
 * temperatura ambiente. L'abbattimento non e' piu' sinonimo di -18: per il +2 lo sceglie lo
 * chef, per il -18 e' obbligato (si abbatte prima di congelare), a temperatura ambiente no.
 * La regola sta QUI, non nel form: un client vecchio o un body scritto a mano non deve poter
 * salvare un -18 non abbattuto. Valori sconosciuti ricadono sul +2, come prima del 06/10. */
function normConservazione(c, abb) {
  const s = String(c == null ? "" : c).trim().toLowerCase();
  const conservazione = /^-\s*18/.test(s) ? "-18" : /^amb/.test(s) ? "amb" : "+2";
  const abbattimento = conservazione === "-18" ? true : conservazione === "amb" ? false : abb === true;
  return { conservazione, abbattimento };
}
/* Le schede nate prima della colonna hanno abbattimento NULL: valgono come allora (solo il -18). */
const ABBATTIMENTO_SQL = "COALESCE(abbattimento, conservazione = '-18')";

module.exports = { VERSIONE_SQL, ABBATTIMENTO_SQL, isoLocale, dataValida, normalizzaIngredienti,
  inserisciIngredienti, normConservazione, MAX_ING };
