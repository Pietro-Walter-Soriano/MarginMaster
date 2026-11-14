/* MEDUZA — Note articoli (D-246, Walter 14/11).
 *
 * «Per gli articoli serve la possibilità di flaggarlo e spostarlo su un campo note con possibilità di aggiungere dei commenti. Di conseguenza servirebbe
 * un DB con tutte le note inserite ed una barra di ricerca per articolo.»
 *
 * DUE COSE.
 *   1. Il FLAG 🚩 nella scheda di un articolo (window.MEDUZA_NOTE_ART, usato da views3.js): un clic segnala l'articolo, un altro lo toglie. L'articolo
 *      segnalato finisce in questa pagina.
 *   2. La PAGINA «Note articoli»: tutti gli articoli segnalati, con i commenti in ordine di tempo (chi, quando), la barra di ricerca per articolo
 *      (e per fornitore o testo di un commento), «Risolta» per archiviare e «Riapri». Si scrive con «promemoria», si legge con i dati contabili.
 *
 * Dati: /api/note_articoli (api/_rotte/note_articoli.js). Senza le tabelle su Neon la pagina si apre in sola lettura e lo dice.
 */
(function () {
"use strict";
const M = window.MEDUZA;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const API = "/api/note_articoli";
const el = id => document.getElementById(id);
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const chiave = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim().toUpperCase();
const quandoIT = q => {
  if (!q) return "";
  const d = new Date(q);
  if (isNaN(d.getTime())) return String(q).slice(0, 10);
  try { return d.toLocaleString("it-IT", { timeZone: "Europe/Rome", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); }
  catch (e) { return String(q).slice(0, 16); }
};

const S = {
  srv: { dati: null, errore: null, caricando: false, caricato: false },
  ui: { cerca: "", vista: "aperte", msg: null, occupato: false, aperta: null, mostra: 40 },
};
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.noteart = () => { S.ui.cerca = ""; S.ui.mostra = 40; };

const puo = () => !!M.puo("promemoria");
const schemaOk = () => !S.srv.dati || S.srv.dati.schema_ok !== false;
const note = () => (S.srv.dati && Array.isArray(S.srv.dati.note) ? S.srv.dati.note : []);
const puoScrivere = () => puo() && schemaOk() && !(S.srv.dati && S.srv.dati.puo_scrivere === false);

function api(url, metodo, corpo) {
  const opt = { method: metodo, credentials: "same-origin", headers: { Accept: "application/json" } };
  if (corpo) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(corpo); }
  return fetch(url, opt).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => { if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status); return j; });
  });
}
function carica(forza) {
  const R = S.srv;
  if (R.caricando || (R.caricato && !forza)) return Promise.resolve();
  R.caricando = true;
  return api(API, "GET").then(j => { R.dati = j; R.errore = null; R.caricato = true; })
    .catch(e => { R.errore = e.message; }).then(() => { R.caricando = false; aggiornaTutto(); });
}
function posta(corpo) {
  return api(API, "POST", corpo).then(j => { S.srv.dati = j; S.srv.caricato = true; S.srv.errore = null; });
}
/* dopo ogni scrittura si ridisegna la pagina (se aperta) e il flag della scheda aperta */
function aggiornaTutto() {
  ridisegna();
  document.dispatchEvent(new CustomEvent("mdz-note-art"));
}

/* ------------------------------------------------------------------ il flag nella scheda articolo */
const cercaNota = nome => note().find(n => chiave(n.prodotto) === chiave(nome)) || null;
window.MEDUZA_NOTE_ART = {
  puo: () => puo() && schemaOk(),
  carica: () => carica(false),
  /* la nota aperta o risolta di questo articolo, o null */
  ha: x => cercaNota(x && x.nome),
  segnala: x => posta({ azione: "segnala", prodotto: x.nome, fornitore: (x.fornitori && x.fornitori[0]) || null, unita: x.unita || null }).then(aggiornaTutto),
  togli: x => { const n = cercaNota(x && x.nome); return n ? posta({ azione: "togli", id: n.id }).then(aggiornaTutto) : Promise.resolve(); },
  n: () => note().filter(n => n.stato === "aperta").length,
};

/* ------------------------------------------------------------------ elenco */
function filtrate() {
  const U = S.ui, q = piega(U.cerca).split(/\s+/).filter(Boolean);
  return note().filter(n => (U.vista === "tutte" || (U.vista === "risolte" ? n.stato === "risolta" : n.stato === "aperta"))
    && q.every(w => piega([n.prodotto, n.fornitore, n.commenti.map(c => c.testo).join(" ")].join(" ")).indexOf(w) >= 0));
}
function commentoHtml(n, c) {
  return "<div class='na-c'><div class='na-c-t'>" + esc(c.testo) + "</div><div class='p sm'>" + esc(c.chi || "?") + " · " + esc(quandoIT(c.quando))
    + (puoScrivere() ? " · <button type='button' class='na-x' data-na='del-c' data-id='" + c.id + "' title='Togli il commento'>✕</button>" : "") + "</div></div>";
}
function notaHtml(n) {
  const aperta = S.ui.aperta === n.id, risolta = n.stato === "risolta", sc = puoScrivere();
  let h = "<div class='card na-nota" + (risolta ? " na-ris" : "") + "' data-nota='" + n.id + "'>"
    + "<div class='na-testa'><div><span class='na-fl'>🚩</span> <b>" + esc(n.prodotto) + "</b>"
    + (n.fornitore ? "<span class='p sm'> · " + esc(n.fornitore) + "</span>" : "")
    + "<div class='p sm'>Segnalato da " + esc(n.chi || "?") + " il " + esc(quandoIT(n.quando))
    + (risolta ? " · <b>risolta</b> da " + esc(n.risolta_da || "?") + " il " + esc(quandoIT(n.risolta_il)) : "") + "</div></div>"
    + "<div class='na-az'>"
    + "<button type='button' class='btn pv-mini' data-na='scheda' data-id='" + n.id + "' title='Apri la scheda dell’articolo'>↗ Scheda</button>"
    + (sc ? "<button type='button' class='btn pv-mini' data-na='stato' data-id='" + n.id + "' data-stato='" + (risolta ? "aperta" : "risolta") + "'>" + (risolta ? "Riapri" : "✓ Risolta") + "</button>"
      + "<button type='button' class='btn pv-mini' data-na='togli' data-id='" + n.id + "' title='Toglie il flag e cancella la nota con i suoi commenti'>Togli il flag</button>" : "")
    + "</div></div>";
  h += n.commenti.length ? "<div class='na-cc'>" + n.commenti.map(c => commentoHtml(n, c)).join("") + "</div>"
    : "<div class='p sm fl' style='margin:6px 0'>Nessun commento ancora.</div>";
  if (sc) {
    h += aperta
      ? "<div class='na-form'><textarea id='na-t-" + n.id + "' rows='3' maxlength='2000' placeholder='Scrivi un commento…'></textarea>"
        + "<div class='na-fa'><button type='button' class='btn' data-na='invia' data-id='" + n.id + "'" + (S.ui.occupato ? " disabled" : "") + ">Aggiungi</button>"
        + "<button type='button' class='btn pv-mini' data-na='chiudi'>Annulla</button></div></div>"
      : "<div><button type='button' class='btn pv-mini' data-na='apri' data-id='" + n.id + "'>+ Commento</button></div>";
  }
  return h + "</div>";
}
function corpo() {
  const R = S.srv, U = S.ui;
  if (!R.caricato && R.caricando) return "<div class='p'>Carico le note…</div>";
  if (R.errore && !R.dati) return "<div class='note'>⚠️ " + esc(R.errore) + "</div>";
  if (!schemaOk()) return "<div class='note'>⚠️ Le note sugli articoli non sono ancora attive su questo database: manca lo schema (lo applica il server con «sync.js --schema»). Il flag 🚩 e questa pagina si accendono appena è fatto.</div>";
  const tutte = note(), l = filtrate();
  const nAp = tutte.filter(n => n.stato === "aperta").length, nRis = tutte.length - nAp;
  const tab = (k, lab) => "<button type='button' class='btn pv-mini" + (U.vista === k ? " on" : "") + "' data-na='vista' data-v='" + k + "'>" + lab + "</button>";
  let h = "";
  if (R.errore) h += "<div class='note'>⚠️ " + esc(R.errore) + "</div>";
  h += "<div id='na-msg' role='status'>" + (U.msg ? "<div class='" + (U.msg.ok ? "ok-msg" : "note") + "'>" + esc(U.msg.testo) + "</div>" : "") + "</div>";
  h += "<div class='card ft-filtri'><div class='ft-barra'><input type='search' id='na-q' placeholder='Cerca un articolo, un fornitore o una parola nei commenti…' autocomplete='off' value='" + escA(U.cerca) + "'></div>"
    + "<div class='na-tabs'>" + tab("aperte", "Aperte (" + nAp + ")") + tab("risolte", "Risolte (" + nRis + ")") + tab("tutte", "Tutte (" + tutte.length + ")") + "</div></div>";
  if (!puo()) h += "<div class='p sm fl' style='margin:6px 0'>Il tuo livello legge le note ma non le scrive.</div>";
  if (!l.length) {
    h += "<div class='card'><div class='p'>" + (tutte.length ? "Nessuna nota corrisponde." : "Nessun articolo segnalato. Apri la scheda di un articolo (Articoli) e premi <b>🚩 Segnala</b>.") + "</div></div>";
  } else {
    h += l.slice(0, U.mostra).map(notaHtml).join("");
    if (l.length > U.mostra) h += "<button type='button' class='btn pv-mini' data-na='altri'>Mostra altre " + Math.min(40, l.length - U.mostra) + " (ne restano " + (l.length - U.mostra) + ")</button>";
  }
  return h;
}
function ridisegna() {
  const box = el("na-corpo"); if (!box) return;
  const y = window.scrollY || 0, f = document.activeElement && document.activeElement.id;
  const t = f && /^na-t-/.test(f) ? el(f).value : null;
  box.innerHTML = corpo();
  if (f && el(f)) {
    const i = el(f);
    if (i.tagName === "INPUT" || i.tagName === "TEXTAREA") { if (t != null) i.value = t; i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (e) { /* senza cursore */ } }
  }
  if (y > 0 && (window.scrollY || 0) !== y) window.scrollTo(0, y);
}

V.noteart = function () {
  const h = "<div id='na-root'><div class='sh'>Note articoli<span class='mod'>articoli segnalati e commenti</span></div>"
    + "<div class='sd'>Gli articoli che hai segnalato con 🚩 dalla scheda, con i commenti di chi li ha seguiti. Cerca per articolo.</div><div id='na-corpo'></div></div>";
  return { html: h, after: function () { if (!el("na-root")) return; aggancia(el("na-root")); ridisegna(); carica(true); } };
};

function esito(ok, testo) { S.ui.msg = { ok, testo }; }
function lavora(promessa, okTesto) {
  if (S.ui.occupato) return;
  S.ui.occupato = true;
  promessa.then(() => { if (okTesto) esito(true, okTesto); })
    .catch(e => esito(false, "Non salvato: " + e.message)).then(() => { S.ui.occupato = false; aggiornaTutto(); });
}
function aggancia(root) {
  if (root.dataset.agganciato) return;
  root.dataset.agganciato = "1";
  root.addEventListener("input", e => {
    if (e.target.id === "na-q") { S.ui.cerca = e.target.value; S.ui.mostra = 40; clearTimeout(aggancia._t); aggancia._t = setTimeout(ridisegna, 150); }
  });
  root.addEventListener("click", e => {
    const t = e.target.closest("[data-na]"); if (!t) return;
    const a = t.dataset.na, id = Number(t.dataset.id);
    if (a === "vista") { S.ui.vista = t.dataset.v; S.ui.mostra = 40; return ridisegna(); }
    if (a === "altri") { S.ui.mostra += 40; return ridisegna(); }
    if (a === "apri") { S.ui.aperta = id; return ridisegna(); }
    if (a === "chiudi") { S.ui.aperta = null; return ridisegna(); }
    if (a === "scheda") {
      const n = note().find(x => x.id === id); if (!n) return;
      if (!window.MEDUZA_APRI_ARTICOLO || !window.MEDUZA_APRI_ARTICOLO({ prodotto: n.prodotto, fornitore: n.fornitore || undefined })) {
        esito(false, "La scheda di «" + n.prodotto + "» non si apre: nel periodo scelto non risulta fra gli articoli. Allarga il periodo in alto.");
        ridisegna();
      }
      return;
    }
    if (!puoScrivere()) return;
    if (a === "invia") {
      const i = el("na-t-" + id), testo = i ? i.value.trim() : "";
      if (!testo) { esito(false, "Scrivi il commento."); return ridisegna(); }
      S.ui.aperta = null;
      return lavora(posta({ azione: "commenta", id, testo }), "Commento aggiunto.");
    }
    if (a === "del-c") { if (!confirm("Togliere questo commento?")) return; return lavora(posta({ azione: "commento-elimina", id }), "Commento tolto."); }
    if (a === "stato") return lavora(posta({ azione: "stato", id, stato: t.dataset.stato }), t.dataset.stato === "risolta" ? "Nota archiviata fra le risolte." : "Nota riaperta.");
    if (a === "togli") {
      if (!confirm("Togliere il flag? La nota e tutti i suoi commenti vengono cancellati (si ripristinano dal Registro di Accessi).")) return;
      return lavora(posta({ azione: "togli", id }), "Flag tolto.");
    }
  });
}

window.MEDUZA_NOTE_UI = { _stato: S, _filtrate: filtrate };
})();
