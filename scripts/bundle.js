/* MEDUZA · l'ordine dei file dell'app, scritto UNA volta.
 *
 * Serve a due costruttori diversi: `build_reale.js` (single-file, dati inline) e
 * `web_guscio.js` (guscio servito da database). Se l'elenco vivesse in due posti,
 * divergerebbe — ed e' lo stesso difetto di D-033, applicato al bundle invece che a
 * una metrica: due implementazioni della stessa cosa, la seconda si scopre rotta
 * davanti al cliente.
 *
 * L'ORDINE NON E' ALFABETICO ED E' OBBLIGATORIO. `match.js` definisce le utilita' che
 * `app.js` usa; `app.js` pubblica `window.MEDUZA`, da cui leggono tutte le viste;
 * `views2.js` sta per ultimo perche' contiene la chiamata a `render()` che avvia il
 * disegno. Spostarlo in mezzo significa disegnare viste non ancora definite.
 */
const fs = require("fs");
const path = require("path");

const ORDINE = ["match.js", "costi_extra.js", "ordini_servizio.js", "budget_spesa.js", "app.js", "views1.js", "views3.js", "views_prezzi.js", "cockpit.js", "etichetta_niimbot.js", "views_tracciabilita.js", "views_haccp_doc.js", "views_accessi.js", "views_preventivi.js", "views_foodcost.js", "views_fatture.js", "views_scontrini.js", "reparti_calc.js", "views_reparti.js", "views_ordini.js", "affidabilita.js", "views_fornitori.js", "views_setup.js", "views_note.js", "views_servizio.js", "views_dipendenti.js", "views_confronto_locali.js", "sync.js", "views2.js"];

function appJs(root) {
  return ORDINE.map(f => fs.readFileSync(path.join(root, "src", f), "utf8")).join("\n");
}

module.exports = { ORDINE, appJs };
