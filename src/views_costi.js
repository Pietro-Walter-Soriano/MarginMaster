/* MEDUZA — Costi fuori fattura (D-242, Walter 13/11, punto 20).
 *
 * «Una sezione dove inserire tutti i costi che non sono rilevabili dal cassetto fiscale: assicurazioni, commissioni POS, fatture estere, carte di credito,
 * fitto, imposte e tasse, rimborsi km. Predisporre la possibilità di creare autonomamente una scheda fornitore, con le stesse caratteristiche di una
 * scheda fornitore creata dal ricevimento di una fattura.»
 *
 * DUE COSE IN UNA PAGINA.
 *   1. I COSTI: un elenco filtrabile (per tipo, per periodo, per fornitore) e un modulo per scriverne uno. Ogni costo ha importo, data di inizio e
 *      frequenza (una volta, mensile, trimestrale, semestrale, annuale). Quello che cade nel periodo scelto in alto entra nel Conto economico, nei KPI e nel
 *      Budget (`M.fissiIn`, app.js): una modifica sola per tutta l'app. Le regole sono in src/costi_extra.js, le stesse del server.
 *   2. I FORNITORI SENZA FATTURA: un fornitore nasce di solito dalla prima fattura (l'elenco di Fornitori viene dalle righe). Per uno che non manda mai fatture
 *      elettroniche (l'assicurazione, il padrone di casa, la banca, l'estero) si crea la sua scheda a mano: stessa `fornitore_scheda`, stessi campi
 *      (anagrafica, banca, pagamento), stessa chiave normalizzata. Da quel momento compare nell'elenco di Fornitori come ogni altro e i suoi costi si
 *      collegano per nome.
 *
 * D-260 (Walter, 16/11): le spese stanno in «Servizi» (sotto FORNITURE GENERALI) con una SOTTOCATEGORIA scelta o creata scrivendola (assicurazioni, POS, carte di
 * credito...): e' anche il filtro dell'elenco e il nome con cui il costo compare in Articoli. Ogni costo puo' avere dei FILE (polizza, ricevuta, fattura estera).
 *
 * Legge /api/costi_extra e /api/fornitori. Un costo gia' presente nelle fatture (una bolletta della luce che arriva via SdI) NON si scrive qui: andrebbe
 * contato due volte, e la pagina lo dice.
 */
(function () {
"use strict";
const M = window.MEDUZA;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const CE = window.MEDUZA_COSTI;
const API = "/api/costi_extra";
const el = id => document.getElementById(id);
const eur2 = v => M.eur(v, 2);
const numDa = s => { const t = String(s == null ? "" : s).trim().replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."); return t !== "" && isFinite(t) ? Number(t) : NaN; };
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const chiaveForn = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\./g, "").replace(/\b(SRLS|SRL|SAS|SNC|SPA|SAPA)\b/g, " ").replace(/[^A-Z0-9]/g, "");

const S = {
  srv: { dati: null, errore: null, caricando: false },
  ui: { tipo: "", cerca: "", forn: "", ord: { k: "inizio", dir: -1 }, form: null, formForn: null, msg: null, occupato: false, mostra: 50 },
};
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.costiextra = () => { S.ui.cerca = ""; S.ui.mostra = 50; };

/* ------------------------------------------------------------------ dati */
const lista = () => (Array.isArray(window.COSTI_EXTRA_DB) ? window.COSTI_EXTRA_DB : []);
const schemaOk = () => window.COSTI_EXTRA_OK !== false;
const puoScrivere = () => !!M.puo("costi_extra") && schemaOk();

function api(url, metodo, corpo) {
  const opt = { method: metodo, credentials: "same-origin", headers: { Accept: "application/json" } };
  if (corpo) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(corpo); }
  return fetch(url, opt).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => { if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status); return j; });
  });
}
/* dopo ogni scrittura la memoria segue lo stato che il server ha scritto davvero, e tutta l'app ricalcola (Conto economico, KPI, Budget) */
function applica(stato) {
  window.COSTI_EXTRA_DB = stato.costi || [];
  /* una sottocategoria nata ora e' gia' nel database (voce_creata): la memoria la segue, cosi' compare in Articoli e in Setup senza ricaricare */
  if (stato.create_nuove && stato.create_nuove.length && M.creaScritte)
    M.creaScritte(stato.create_nuove.map(n => ({ azione: "crea", livello: "sottocategoria", padre: CE.CATEGORIA, voce: n, macro: null })));
  if (M.rileggiScelte) M.rileggiScelte({ cestino: M.cestinoChiavi ? M.cestinoChiavi() : [] });
}
function posta(corpo) { return api(API, "POST", corpo).then(j => { applica(j); return j; }); }

/* il nome del tipo e l'importo che il periodo ha dentro, per ogni costo */
const periodo = () => M.range(0);
const dIT = s => (s ? M.dIT(s) : "");

/* ------------------------------------------------------------------ elenco */
const COL = { inizio: [c => c.inizio, "txt"], descrizione: [c => c.descrizione, "txt"], tipo: [c => CE.sottoDi(c), "txt"], importo: [c => c.importo],
  periodo: [c => CE.importoIn(c, periodo().from, periodo().to)], frequenza: [c => CE.FREQUENZE.indexOf(c.frequenza)] };
function ordinati(l) {
  const o = S.ui.ord, [f, tipo] = COL[o.k] || COL.inizio;
  return l.map((x, j) => ({ x, j, v: f(x) })).sort((a, b) => {
    const c = tipo === "txt" ? String(a.v).localeCompare(String(b.v), "it") : a.v - b.v;
    return c * o.dir || a.j - b.j;
  }).map(r => r.x);
}
function filtrati() {
  const U = S.ui, q = piega(U.cerca).split(/\s+/).filter(Boolean), f = U.forn ? chiaveForn(U.forn) : "";
  return lista().filter(c => (!U.tipo || piega(CE.sottoDi(c)) === piega(U.tipo)) && (!f || chiaveForn(c.fornitore) === f)
    && q.every(w => piega([c.descrizione, CE.voceDi(c), CE.sottoDi(c), c.fornitore, c.nota].join(" ")).indexOf(w) >= 0));
}
const th = (k, lab) => "<th data-lab='" + lab + "'><button type='button' class='ft-th" + (S.ui.ord.k === k ? " on" : "") + "' data-co-ord='" + k + "' title='Ordina per " + lab.toLowerCase() + "'>"
  + lab + (S.ui.ord.k === k ? (S.ui.ord.dir > 0 ? " ↑" : " ↓") : "") + "</button></th>";

function riepilogo(l, w) {
  const dentro = l.map(c => ({ c, imp: CE.importoIn(c, w.from, w.to) })).filter(x => x.imp > 0);
  const tot = dentro.reduce((t, x) => t + x.imp, 0);
  const voci = CE.perVoce(l, w.from, w.to);
  return "<div class='sd' style='margin:6px 0'>Nel periodo scelto in alto (dal <b>" + esc(dIT(w.from)) + "</b> al <b>" + esc(dIT(w.to)) + "</b>) cadono <b>" + M.num(dentro.length, 0)
    + (dentro.length === 1 ? " costo" : " costi") + "</b> per <b>" + eur2(tot) + "</b>"
    + (voci.length ? ": " + voci.slice(0, 4).map(v => esc(v.voce) + " " + eur2(v.importo)).join(" · ") + (voci.length > 4 ? " · …" : "") : "") + ". "
    + "Sono già nel Conto economico e nel Budget, dentro «Costi fissi e struttura».</div>";
}
function elencoHtml() {
  const U = S.ui, tutti = lista(), l = ordinati(filtrati()), w = periodo(), scrive = puoScrivere();
  const righe = l.slice(0, U.mostra).map(c => {
    const imp = CE.importoIn(c, w.from, w.to), ns = CE.scadenze(c, w.from, w.to).length;
    return "<tr><td data-lab='Dal'>" + esc(dIT(c.inizio)) + (c.fine ? "<div class='p sm'>fino al " + esc(dIT(c.fine)) + "</div>" : "") + "</td>"
      + "<td data-lab='Costo'><b>" + esc(c.descrizione) + "</b>" + (c.fornitore ? "<div class='p sm'>" + esc(c.fornitore) + "</div>" : "") + (c.nota ? "<div class='p sm fl'>" + esc(c.nota) + "</div>" : "") + fileLink(c) + "</td>"
      + "<td data-lab='Sottocategoria'>" + esc(CE.sottoDi(c)) + "<div class='p sm'>Servizi" + (CE.voceDi(c) !== CE.sottoDi(c) ? " · in conto: " + esc(CE.voceDi(c)) : "") + "</div></td>"
      + "<td data-lab='Importo'><b>" + eur2(c.importo) + "</b></td>"
      + "<td data-lab='Quando'>" + esc(CE.NOME_FREQ[c.frequenza]) + (c.frequenza !== "una_volta" && c.giorno ? " <span class='p sm'>il " + c.giorno + "</span>" : "") + "</td>"
      + "<td data-lab='Nel periodo'>" + (imp > 0 ? "<b>" + eur2(imp) + "</b>" + (ns > 1 ? " <span class='p sm'>(" + ns + " volte)</span>" : "") : "<span class='fl'>—</span>") + "</td>"
      + "<td>" + (scrive ? "<button type='button' class='btn pv-mini' data-co='modifica' data-id='" + c.id + "' title='Modifica' aria-label='Modifica'>✏️</button>" : "") + "</td></tr>";
  }).join("");
  return "<div class='card ft-filtri'><div class='ft-barra'><input type='search' id='co-q' placeholder='Cerca un costo, una voce o un fornitore…' autocomplete='off' value='" + escA(U.cerca) + "'></div>"
    + "<div class='ft-griglia'><label class='fo-c'><span class='fl'>Sottocategoria</span><select id='co-tipo'><option value=''>Tutte</option>"
    + CE.sottocategorie(tutti).map(n => "<option value='" + escA(n) + "'" + (piega(U.tipo) === piega(n) ? " selected" : "") + ">" + esc(n) + (tutti.some(c => piega(CE.sottoDi(c)) === piega(n)) ? "" : " (nessuno)") + "</option>").join("") + "</select></label></div></div>"
    + (tutti.length ? riepilogo(tutti, w) : "")
    + "<div class='card ft-card'><div class='tw'><table class='rsp tal'><thead><tr>" + th("inizio", "Dal") + th("descrizione", "Costo") + th("tipo", "Sottocategoria") + th("importo", "Importo")
    + th("frequenza", "Quando") + th("periodo", "Nel periodo") + "<th></th></tr></thead><tbody>" + righe
    + (l.length ? "" : "<tr><td colspan='7' class='p'>" + (tutti.length ? "Nessun costo corrisponde ai filtri." : "Nessun costo registrato.") + "</td></tr>") + "</tbody></table></div>"
    + (l.length > U.mostra ? "<button type='button' class='btn pv-mini ft-altre' data-co='altri'>Mostra altri " + Math.min(50, l.length - U.mostra) + " (ne restano " + (l.length - U.mostra) + ")</button>" : "") + "</div>";
}

/* ------------------------------------------------------------------ modulo di un costo */
const NUOVA = "__nuova__";            // un valore ASCII: un NUL dentro value='…' il parser HTML lo sostituisce e la scelta non combacerebbe mai
/* le sottocategorie del modulo: quelle di base, quelle gia' usate, quella del costo che si sta modificando, e «+ Crea nuova» */
function sottoOpzioni(F) {
  const ora = F.sotto && F.sotto !== NUOVA ? F.sotto : "";
  const nomi = CE.sottocategorie(lista().concat(ora ? [{ sottocategoria: ora }] : []));
  return nomi.map(n => "<option value='" + escA(n) + "'" + (piega(ora) === piega(n) ? " selected" : "") + ">" + esc(n) + "</option>").join("")
    + "<option value='" + NUOVA + "'" + (F.sotto === NUOVA ? " selected" : "") + ">+ Crea una sottocategoria nuova…</option>";
}
/* i file di un costo, nell'elenco e nel modulo */
const kb = n => (n >= 1048576 ? M.num(n / 1048576, 1) + " MB" : M.num(Math.max(1, Math.round(n / 1024)), 0) + " KB");
const fileLink = c => (c.documenti && c.documenti.length ? "<div class='p sm'>" + c.documenti.map(d => "<a href='" + escA(API + "?documento=" + d.id) + "' target='_blank' rel='noopener noreferrer'>📎 " + esc(d.nome) + "</a>").join(" · ") + "</div>" : "");
function fileForm(F) {
  if (!F.id) return "<div class='p sm' style='grid-column:1/-1'>I file (polizza, ricevuta, fattura estera) si aggiungono dopo aver salvato il costo.</div>";
  const c = lista().find(x => x.id === F.id), docs = (c && c.documenti) || [];
  return "<div style='grid-column:1/-1'><div class='fl'>File del costo</div>"
    + (docs.length ? docs.map(d => "<div class='co-doc'><a href='" + escA(API + "?documento=" + d.id) + "' target='_blank' rel='noopener noreferrer'><b>📎 " + esc(d.nome) + "</b></a> <span class='p sm'>" + kb(d.dimensione) + "</span>"
      + " <button type='button' class='btn pv-mini' data-co='doc-elimina' data-doc='" + d.id + "'>Togli</button></div>").join("") : "<div class='fl'>Nessun file.</div>")
    + "<div style='margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;align-items:center'><input type='file' id='co-file' accept='application/pdf,image/png,image/jpeg'>"
    + "<button type='button' class='btn pv-mini' data-co='doc-carica'" + (S.ui.occupato ? " disabled" : "") + ">Carica il file</button></div>"
    + "<div class='p sm'>PDF, PNG o JPG, fino a 3 MB.</div></div>";
}
const campo = (id, lab, v, extra) => "<label class='fo-c'><span class='fl'>" + esc(lab) + "</span><input type='text' id='co-" + id + "' value='" + escA(v == null ? "" : v) + "' autocomplete='off'" + (extra || "") + "></label>";
function formHtml() {
  const F = S.ui.form;
  if (!F) return "";
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const forn = fornitoriNomi();
  return "<div class='card co-form' id='co-form'><div class='lab'>" + (F.id ? "Modifica il costo" : "Nuovo costo") + "</div>"
    + "<div class='ft-griglia' style='margin-top:8px'>"
    + "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Che tipo di spesa è? <span class='p sm'>(finisce in Servizi, e la ritrovi in Articoli)</span></span><select id='co-sotto-f'>" + sottoOpzioni(F) + "</select></label>"
    + (F.sotto === NUOVA ? "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Nome del nuovo tipo (es. «Leasing», «Abbonamenti»)</span><input type='text' id='co-sotto-nuova' value='" + escA(F.sottoNuova || "") + "' maxlength='80' autocomplete='off'></label>" : "")
    + campo("descrizione", "Descrizione (es. «Polizza incendio»)", F.descrizione, " maxlength='200'")
    + campo("importo", "Importo (€)", F.importo, " inputmode='decimal' placeholder='es. 1200,00'")
    + "<label class='fo-c'><span class='fl'>Ogni quanto</span><select id='co-freq'>" + CE.FREQUENZE.map(f => "<option value='" + f + "'" + (F.frequenza === f ? " selected" : "") + ">" + esc(CE.NOME_FREQ[f]) + "</option>").join("") + "</select></label>"
    + "<label class='fo-c'><span class='fl'>" + (F.frequenza === "una_volta" ? "Data" : "A partire dal") + "</span><input type='date' id='co-inizio' value='" + escA(F.inizio || oggi) + "'></label>"
    + "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Nota (facoltativa)</span><input type='text' id='co-nota' value='" + escA(F.nota || "") + "' maxlength='400' autocomplete='off'></label>"
    + "<details class='co-altre' style='grid-column:1/-1'" + (F.fine || F.giorno || F.voce || F.natura || F.fornitore ? " open" : "") + "><summary>Altre opzioni <span class='p sm'>fornitore, fine, giorno del mese, conto economico</span></summary><div class='ft-griglia' style='margin-top:8px'>"
    + "<label class='fo-c'><span class='fl'>Fornitore</span><input type='text' id='co-forn' list='co-forn-l' value='" + escA(F.fornitore || "") + "' autocomplete='off' maxlength='300' placeholder='scrivi o scegli'>"
    + "<datalist id='co-forn-l'>" + forn.map(n => "<option value='" + escA(n) + "'>").join("") + "</datalist></label>"
    + (F.frequenza === "una_volta" ? "" : "<label class='fo-c'><span class='fl'>Finisce il (vuoto = non finisce)</span><input type='date' id='co-fine' value='" + escA(F.fine || "") + "'></label>"
      + campo("giorno", "Giorno del mese (vuoto = come la data)", F.giorno, " inputmode='numeric' maxlength='2' placeholder='es. 5'"))
    + "<label class='fo-c'><span class='fl'>Dove va nel Conto economico</span><select id='co-natura'><option value=''>Come la voce (" + esc(CE.tipoDi({ tipo: F.tipo || CE.tipoDaSotto(F.sotto && F.sotto !== NUOVA ? F.sotto : (F.sottoNuova || "")) }).natura) + ")</option>"
    + CE.NATURE.map(n => "<option value='" + escA(n) + "'" + (F.natura === n ? " selected" : "") + ">" + esc(n) + "</option>").join("") + "</select></label>"
    + campo("voce", "Nome della riga nel Conto economico", F.voce, " maxlength='80' placeholder='vuoto = come il tipo di spesa'")
    + "</div></details>"
    + fileForm(F) + "</div>"
    + "<div class='co-avviso'>⚠ Se arriva anche come fattura elettronica (una bolletta) <b>non scriverlo qui</b>: sarebbe contato due volte. Se l'importo cambia (il fitto sale), fai due costi: il primo con una data di fine, il secondo da quella data.</div>"
    + "<div class='co-az'><button type='button' class='btn' data-co='salva'" + (S.ui.occupato ? " disabled" : "") + ">Salva</button>"
    + "<button type='button' class='btn pv-mini' data-co='annulla'>Annulla</button>"
    + (F.id ? "<button type='button' class='ft-del' data-co='elimina'>Elimina questo costo</button>" : "") + "</div>"
    + "<div class='p sm' id='co-esito' role='status'>" + esc(F.errore || "") + "</div></div>";
}
/* i fornitori che si possono scegliere: quelli delle fatture e quelli con una scheda propria */
function fornitoriNomi() {
  const F = window.MEDUZA_FORNITORI;
  const nomi = new Set();
  try { for (const f of (F && F._elenco ? F._elenco() : [])) nomi.add(f.nome); } catch (e) { /* senza l'elenco si scrive a mano */ }
  for (const c of lista()) if (c.fornitore) nomi.add(c.fornitore);
  for (const s of schedeForn()) nomi.add(s.fornitore);
  return [...nomi].sort((a, b) => a.localeCompare(b, "it"));
}
const schedeForn = () => (S.srv.fornitori && S.srv.fornitori.schede) || [];
function leggiForm() {
  const v = id => { const e = el("co-" + id); return e ? e.value : ""; };
  const freq = v("freq");
  const imp = numDa(v("importo")), g = String(v("giorno")).trim();
  return { id: S.ui.form.id, descrizione: v("descrizione"), importo: isNaN(imp) ? NaN : imp, frequenza: freq, inizio: v("inizio"), fine: freq === "una_volta" ? "" : v("fine"),
    giorno: freq === "una_volta" || g === "" ? null : Number(g), sotto: el("co-sotto-f").value, sottoNuova: v("sotto-nuova"), voce: v("voce"), natura: v("natura"), fornitore: v("forn"), nota: v("nota") };
}

/* ------------------------------------------------------------------ la scheda di un fornitore creata a mano */
const CAMPI_F = [["piva", "Partita IVA"], ["cf", "Codice fiscale"], ["indirizzo", "Indirizzo"], ["telefono", "Telefono"], ["email", "E-mail"], ["pec", "PEC"], ["sito", "Sito"],
  ["referente", "Referente"], ["referente_tel", "Telefono del referente"]];
const BANCA_F = [["iban", "IBAN"], ["banca", "Banca"], ["intestatario", "Intestatario"], ["bic", "BIC"]];
function fornitoreHtml() {
  const G = S.ui.formForn;
  const aperto = !!G;
  const schede = schedeForn();
  const mie = schede.filter(s => !fornitoreInFattura(s.fornitore));
  let h = "<div class='card' id='co-forn-box'><div class='lab'>Fornitori senza fattura</div>"
    + "<div class='p sm' style='margin:4px 0 8px'>Un fornitore nasce di solito dalla sua prima fattura. Per uno che non ne manda (l'assicurazione, il padrone di casa, la banca, un fornitore estero) "
    + "crei qui la sua scheda: è la <b>stessa scheda</b> degli altri (anagrafica, banca, pagamento, documenti), compare nell'elenco di <b>Fornitori</b> e i suoi costi si collegano per nome.</div>";
  if (mie.length) h += "<div class='co-fl'>" + mie.map(s => "<button type='button' class='sa-btn' data-co='apri-forn' data-f='" + escA(s.fornitore) + "'>" + esc(s.fornitore) + "</button>").join(" ") + "</div>";
  if (!aperto) {
    return h + (puoScrivereForn() ? "<div style='margin-top:8px'><button type='button' class='btn pv-mini' data-co='nuovo-forn'>+ Nuovo fornitore</button></div>" : "<div class='p sm fl'>Solo il livello 1 crea le schede dei fornitori.</div>") + "</div>";
  }
  h += "<div class='ft-griglia' style='margin-top:10px'>"
    + "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Nome del fornitore</span><input type='text' id='cf-nome' maxlength='300' value='" + escA(G.nome || "") + "' autocomplete='off'" + (G.esiste ? " disabled" : "") + "></label>"
    + CAMPI_F.map(([k, l]) => "<label class='fo-c'><span class='fl'>" + esc(l) + "</span><input type='text' id='cf-" + k + "' value='" + escA(G[k] || "") + "' autocomplete='off'></label>").join("")
    + BANCA_F.map(([k, l]) => "<label class='fo-c'><span class='fl'>" + esc(l) + "</span><input type='text' id='cf-" + k + "' value='" + escA(G[k] || "") + "' autocomplete='off'></label>").join("")
    + "<label class='fo-c'><span class='fl'>Paga a (giorni)</span><input type='text' id='cf-pag_giorni' inputmode='numeric' maxlength='3' value='" + escA(G.pag_giorni == null ? "" : G.pag_giorni) + "' autocomplete='off'></label>"
    + "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Note</span><input type='text' id='cf-note' maxlength='600' value='" + escA(G.note || "") + "' autocomplete='off'></label></div>"
    + "<div style='margin-top:10px;display:flex;gap:8px'><button type='button' class='btn' data-co='salva-forn'" + (S.ui.occupato ? " disabled" : "") + ">Salva la scheda</button><button type='button' class='btn' data-co='annulla-forn'>Annulla</button></div>"
    + "<div class='p sm' id='cf-esito' role='status'>" + esc(G.errore || "") + "</div>";
  return h + "</div>";
}
const puoScrivereForn = () => !!(M.puo("accessi"));
const fornitoreInFattura = nome => { const F = window.MEDUZA_FORNITORI; try { return !!(F && F._elenco && F._elenco().some(f => f.k === chiaveForn(nome))); } catch (e) { return false; } };

/* ------------------------------------------------------------------ pagina */
function corpo() {
  const R = S.srv;
  if (!schemaOk()) return "<div class='note'>⚠️ I costi fuori fattura non sono ancora attivi su questo database: manca lo schema (lo applica il server con «sync.js --schema»). Intanto la pagina si vede ma non si può scrivere.</div>" + elencoHtml();
  let h = "";
  if (R.errore) h += "<div class='note'>⚠️ " + esc(R.errore) + "</div>";
  h += "<div id='co-msg' role='status'>" + (S.ui.msg ? "<div class='" + (S.ui.msg.ok ? "ok-msg" : "note") + "'>" + esc(S.ui.msg.testo) + "</div>" : "") + "</div>";
  h += "<div class='card' style='padding:12px 14px'><div class='sd' style='margin:0'><b>Cosa va qui.</b> I costi che il cassetto fiscale <b>non</b> vede: fitto, assicurazioni, commissioni POS e banca, "
    + "fatture estere, carte di credito, imposte e tasse, rimborsi chilometrici. Quello che cade nel periodo scelto in alto entra nel <b>Conto economico</b> (nei «Costi fissi e struttura»), nell'EBITDA e nel Budget. "
    + "Le fatture elettroniche (utenze, servizi, merce) sono già nei conti e <b>non vanno ripetute</b> qui.</div></div>";
  if (puoScrivere() && !S.ui.form) h += "<div style='margin:10px 0'><button type='button' class='btn' data-co='nuovo'>+ Nuovo costo</button></div>";
  h += formHtml();
  h += elencoHtml();
  h += fornitoreHtml();
  return h;
}
function ridisegna() {
  const box = el("co-corpo"); if (!box) return;
  const y = window.scrollY || 0, f = document.activeElement && document.activeElement.id;
  box.innerHTML = corpo();
  if (f && el(f) && el(f).tagName === "INPUT" && el(f).type === "search") { const i = el(f); i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (e) { /* senza cursore */ } }
  if (y > 0 && (window.scrollY || 0) !== y) window.scrollTo(0, y);
}
function caricaFornitori() {
  if (!puoScrivereForn() || S.srv.fornitori !== undefined) return Promise.resolve();
  S.srv.fornitori = null;
  return api("/api/fornitori", "GET").then(j => { S.srv.fornitori = j; }).catch(() => { S.srv.fornitori = { schede: [] }; }).then(ridisegna);
}
V.costiextra = function () {
  const h = "<div id='co-root'><div class='sh'>Altri costi di gestione<span class='mod'>cosa non vede il cassetto fiscale</span></div>"
    + "<div class='sd'>Fitto, assicurazioni, commissioni POS, imposte, rimborsi: i costi che non arrivano come fattura elettronica.</div><div id='co-corpo'></div></div>";
  return { html: h, after: function () { if (!el("co-root")) return; aggancia(el("co-root")); ridisegna(); caricaFornitori(); } };
};

function vuoto() { return { sotto: "Fitto", frequenza: "mensile", inizio: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }), errore: "" }; }
function aggancia(root) {
  if (root.dataset.agganciato) return;
  root.dataset.agganciato = "1";
  root.addEventListener("input", e => {
    if (e.target.id === "co-q") { S.ui.cerca = e.target.value; S.ui.mostra = 50; clearTimeout(aggancia._t); aggancia._t = setTimeout(ridisegna, 150); }
  });
  root.addEventListener("change", e => {
    if (e.target.id === "co-tipo") { S.ui.tipo = e.target.value; S.ui.mostra = 50; return ridisegna(); }
    /* cambiando frequenza o voce il modulo si ridisegna, tenendo cio' che e' stato scritto (la data cambia nome, la fine sparisce per «una volta») */
    if (S.ui.form && (e.target.id === "co-freq" || e.target.id === "co-sotto-f")) { const f = leggiForm(); S.ui.form = Object.assign(S.ui.form, f, { errore: "" }); return ridisegna(); }
  });
  root.addEventListener("click", e => {
    const b = e.target.closest("[data-co-ord]");
    if (b) { const k = b.dataset.coOrd, o = S.ui.ord; S.ui.ord = o.k === k ? { k, dir: -o.dir } : { k, dir: k === "descrizione" || k === "tipo" ? 1 : -1 }; return ridisegna(); }
    const t = e.target.closest("[data-co]"); if (!t) return;
    const a = t.dataset.co;
    if (a === "altri") { S.ui.mostra += 50; return ridisegna(); }
    if (a === "nuovo") { S.ui.form = vuoto(); S.ui.msg = null; return ridisegna(); }
    if (a === "annulla") { S.ui.form = null; return ridisegna(); }
    if (a === "modifica") { const c = lista().find(x => x.id === Number(t.dataset.id)); if (c) { S.ui.form = Object.assign({}, c, { importo: String(c.importo).replace(".", ","), sotto: CE.sottoDi(c), errore: "" }); S.ui.msg = null; ridisegna(); const f = el("co-form"); if (f && f.scrollIntoView) f.scrollIntoView({ block: "nearest" }); } return; }
    if (a === "salva") {
      if (S.ui.occupato) return;
      const x = leggiForm(), nomeSotto = x.sotto === NUOVA ? String(x.sottoNuova || "").trim() : x.sotto;
      if (x.sotto === NUOVA && !nomeSotto) { S.ui.form = Object.assign(S.ui.form, x, { errore: "⚠ scrivi il nome della nuova sottocategoria" }); return ridisegna(); }
      const v = CE.valida(Object.assign({}, x, { sottocategoria: nomeSotto, tipo: undefined }));
      if (v.errore) { S.ui.form.errore = "⚠ " + v.errore; return ridisegna(); }
      S.ui.occupato = true; S.ui.form.errore = "salvo…"; ridisegna();
      return posta(Object.assign({ azione: "costo", id: x.id || undefined, fornitore: x.fornitore || null }, v.costo)).then(j => {
        S.ui.form = null;
        S.ui.msg = { ok: true, testo: "Costo salvato." + (j.create_nuove && j.create_nuove.length ? " Nuova sottocategoria in Servizi: «" + j.create_nuove.join("», «") + "»." : "") };
      })
        .catch(err => { S.ui.form.errore = "⚠ non salvato: " + err.message; }).then(() => { S.ui.occupato = false; ridisegna(); });
    }
    if (a === "elimina") {
      const id = S.ui.form && S.ui.form.id; if (!id || S.ui.occupato) return;
      if (!confirm("Eliminare questo costo? Sparisce dal Conto economico.")) return;
      S.ui.occupato = true;
      return posta({ azione: "costo-elimina", id }).then(() => { S.ui.form = null; S.ui.msg = { ok: true, testo: "Costo eliminato." }; })
        .catch(err => { S.ui.form.errore = "⚠ non eliminato: " + err.message; }).then(() => { S.ui.occupato = false; ridisegna(); });
    }
    if (a === "doc-carica") {
      const fi = el("co-file"), file = fi && fi.files && fi.files[0], F = S.ui.form;
      if (!F || !F.id || S.ui.occupato) return;
      if (!file) { F.errore = "⚠ scegli un file"; return ridisegna(); }
      if (file.size > 3 * 1024 * 1024) { F.errore = "⚠ il file supera i 3 MB"; return ridisegna(); }
      Object.assign(F, leggiForm(), { errore: "carico il file…" });
      S.ui.occupato = true; ridisegna();
      const leggi = new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => ko(new Error("file non leggibile")); r.readAsDataURL(file); });
      return leggi.then(b64 => posta({ azione: "documento", costo: F.id, nome: file.name, mime: file.type, base64: b64 })).then(() => { F.errore = "File caricato."; })
        .catch(err => { F.errore = "⚠ non caricato: " + err.message; }).then(() => { S.ui.occupato = false; ridisegna(); });
    }
    if (a === "doc-elimina") {
      const F = S.ui.form; if (!F || S.ui.occupato || !confirm("Togliere questo file?")) return;
      Object.assign(F, leggiForm(), { errore: "" });
      S.ui.occupato = true;
      return posta({ azione: "documento-elimina", id: Number(t.dataset.doc) }).then(() => { F.errore = "File tolto."; })
        .catch(err => { F.errore = "⚠ non tolto: " + err.message; }).then(() => { S.ui.occupato = false; ridisegna(); });
    }
    if (a === "nuovo-forn") { S.ui.formForn = { errore: "" }; return ridisegna(); }
    if (a === "annulla-forn") { S.ui.formForn = null; return ridisegna(); }
    if (a === "apri-forn") {
      const s = schedeForn().find(x => x.fornitore === t.dataset.f); if (!s) return;
      S.ui.formForn = Object.assign({ errore: "", esiste: true, nome: s.fornitore }, s); return ridisegna();
    }
    if (a === "salva-forn") {
      if (S.ui.occupato) return;
      const v = id => { const i = el("cf-" + id); return i ? i.value.trim() : ""; };
      const nome = S.ui.formForn.esiste ? S.ui.formForn.nome : v("nome");
      if (!nome) { S.ui.formForn.errore = "⚠ scrivi il nome del fornitore"; return ridisegna(); }
      if (!chiaveForn(nome)) { S.ui.formForn.errore = "⚠ il nome deve avere lettere o cifre"; return ridisegna(); }
      const corpoF = { azione: "scheda", fornitore: nome };
      for (const [k] of CAMPI_F.concat(BANCA_F)) corpoF[k] = v(k);
      corpoF.note = v("note");
      const g = v("pag_giorni");
      if (g !== "") { if (!/^\d+$/.test(g) || Number(g) > 365) { S.ui.formForn.errore = "⚠ i giorni di pagamento sono un numero da 0 a 365"; return ridisegna(); } corpoF.pag_giorni = Number(g); corpoF.pag_fine_mese = true; }
      S.ui.occupato = true; S.ui.formForn.errore = "salvo…"; ridisegna();
      return api("/api/fornitori", "POST", corpoF).then(j => { S.srv.fornitori = j; S.ui.formForn = null; S.ui.msg = { ok: true, testo: "Scheda di «" + nome + "» salvata: ora compare anche in Fornitori." }; })
        .catch(err => { S.ui.formForn.errore = "⚠ non salvata: " + err.message; }).then(() => { S.ui.occupato = false; ridisegna(); });
    }
  });
}

window.MEDUZA_COSTI_UI = { _stato: S, _lista: lista, _filtrati: filtrati };
})();
