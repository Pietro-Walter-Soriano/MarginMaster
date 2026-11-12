/* MEDUZA — Dati ZMenu (Walter, 12/11): cio' che scarichiamo dalla cassa e che NON usiamo ancora, da spuntare «serve / non serve».
 *
 * La pagina e' corta di proposito. Cio' che l'app usa gia' (Scontrini e Stats) non si mostra: e' deciso. Si mostra:
 *   1. ARGOMENTI: cio' che scarichiamo e non usiamo, raggruppato per argomento («Documento fiscale», «Sconti e prezzi cambiati»…). Una scelta per argomento;
 *      i campi che lo compongono sono il dettaglio, da aprire.
 *   2. TABELLE INTERE scaricate e non usate (tavoli, gruppi, reparti, pagamenti): una voce ciascuna.
 *   3. COSA NON CONOSCIAMO: per ogni tabella, quanti dati ci sono in cassa che non scarichiamo e non sappiamo spiegare, solo come famiglie e conteggi,
 *      con una domanda sola: «manca qualcosa?». Nessun nome di colonna, nessun valore.
 * Niente esempi di valori. Le spiegazioni sono dedotte dai nomi dei campi (ZMenu non ha documentazione): la pagina lo dice.
 *
 * Legge e scrive /api/zmenu_scelte (permesso «zmenu_scelte»). Ogni clic salva subito e ridisegna dalla risposta del server.
 */
(function () {
"use strict";
const M = window.MEDUZA;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const API = "/api/zmenu_scelte";
const el = id => document.getElementById(id);
const dtIT = M.dtIT || (s => String(s || ""));
const ARG = "_argomento", ALTRI = "_altri";
const SEP = "\u0001";

const S = {
  srv: { dati: null, errore: null, caricando: false },
  occupato: false, msg: null,
  filtro: "tutti",                   // tutti | da-decidere | serve | non-serve
};

function api(metodo, corpo) {
  const opt = { method: metodo, credentials: "same-origin", headers: { Accept: "application/json" } };
  if (corpo) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(corpo); }
  return fetch(API, opt).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => {
      if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status);
      return j;
    });
  });
}

const statoDi = sc => (sc && sc.serve === true ? "serve" : sc && sc.serve === false ? "non-serve" : "da-decidere");
const num = n => new Intl.NumberFormat("it-IT").format(n);

/* tutte le voci su cui si decide, per i conteggi e i filtri */
function voci(d) {
  const out = [];
  for (const a of d.argomenti || []) out.push({ k: ARG + SEP + a.id, sc: a.scelta });
  for (const a of d.anagrafiche || []) out.push({ k: a.tabella + SEP, sc: a.scelta });
  for (const a of d.altri || []) out.push({ k: a.tabella + SEP + ALTRI, sc: a.scelta });
  return out;
}

function bottoni(tabella, colonna, sc) {
  const st = statoDi(sc);
  const b = (v, lab, cls) => "<button type='button' class='zm-b " + cls + (st === v ? " on" : "") + "' data-zm='scegli' data-t='" + escA(tabella) + "' data-c='" + escA(colonna) + "' data-v='" + v + "'"
    + " aria-pressed='" + (st === v ? "true" : "false") + "'" + (S.occupato ? " disabled" : "") + ">" + lab + "</button>";
  return "<span class='zm-bb' role='group' aria-label='Serve?'>" + b("serve", "Serve", "ok") + b("non-serve", "Non serve", "no") + b("da-decidere", "Da decidere", "nd") + "</span>";
}
function notaHtml(tabella, colonna, sc) {
  const nota = sc && sc.nota ? sc.nota : "";
  const k = tabella + SEP + colonna;
  return "<details class='zm-nota'" + (nota ? " open" : "") + "><summary>" + (nota ? "Nota: " + esc(nota.length > 70 ? nota.slice(0, 70) + "…" : nota) : "Aggiungi una nota") + "</summary>"
    + "<textarea rows='2' maxlength='400' data-zm-nota='" + escA(k) + "' placeholder='Per esempio: serve solo per l’asporto, o la descrizione giusta è…'" + (S.occupato ? " disabled" : "") + ">" + esc(nota) + "</textarea>"
    + "<button type='button' class='btn' data-zm='nota' data-t='" + escA(tabella) + "' data-c='" + escA(colonna) + "'" + (S.occupato ? " disabled" : "") + ">Salva la nota</button></details>";
}
const chi = sc => (sc && sc.chi && sc.quando ? "<div class='zm-chi'>" + esc(sc.chi) + " · " + esc(dtIT(sc.quando)) + "</div>" : "");
const passa = sc => S.filtro === "tutti" || statoDi(sc) === S.filtro;

function rigaVoce(titolo, corpo, tabella, colonna, sc) {
  return "<div class='zm-r st-" + statoDi(sc) + "'><div class='zm-c'><div class='zm-nm'>" + titolo + "</div>" + corpo + notaHtml(tabella, colonna, sc) + chi(sc) + "</div>"
    + "<div class='zm-sc'>" + bottoni(tabella, colonna, sc) + "</div></div>";
}

function bloccoArgomenti(d) {
  const aa = (d.argomenti || []).filter(a => passa(a.scelta));
  if (!aa.length) return "";
  return aa.map(a => {
    const det = "<details class='zm-det'><summary>I " + a.campi.length + " dati che lo compongono</summary><ul class='zm-campi'>"
      + a.campi.map(c => "<li><span class='mono'>" + esc(c.nome) + "</span>" + (c.desc ? " <span class='zm-ds'>" + esc(c.desc) + "</span>" : "") + "</li>").join("") + "</ul></details>";
    return rigaVoce(esc(a.nome), "<div class='zm-ds'>" + esc(a.desc) + "</div><div class='zm-pq'>" + esc(a.perche) + "</div>" + det, ARG, a.id, a.scelta);
  }).join("");
}
function bloccoAnagrafiche(d) {
  const aa = (d.anagrafiche || []).filter(a => passa(a.scelta));
  if (!aa.length) return "";
  return aa.map(a => rigaVoce(esc(a.nome) + (a.righe_n != null ? " <span class='zm-q'>· " + num(a.righe_n) + " righe nella cassa</span>" : ""),
    "<div class='zm-ds'>" + esc(a.desc) + "</div><div class='zm-pq'>" + esc(a.perche) + "</div>", a.tabella, "", a.scelta)).join("");
}
function bloccoAltri(d) {
  const aa = (d.altri || []).filter(a => passa(a.scelta));
  if (!aa.length) return "";
  return aa.map(a => {
    const fam = a.famiglie.map(f => esc(f.f) + " (" + f.n + ")").join(", ") + (a.altre_famiglie ? " e altre " + a.altre_famiglie + " famiglie" : "");
    return rigaVoce("<b>" + esc(a.nome) + "</b> <span class='zm-q'>· " + num(a.n) + " dati su " + num(a.totale) + " non scaricati e non spiegati</span>",
      "<div class='zm-ds'>Per famiglia di nome: " + fam + ".</div>"
      + "<div class='zm-pq'>Non sappiamo a cosa servano. Se pensi che qui dentro ci sia qualcosa che ci manca, segna «Serve» e scrivi cosa nella nota.</div>", a.tabella, ALTRI, a.scelta);
  }).join("");
}

function sezione(titolo, sotto, corpo) {
  return corpo ? "<div class='sh' style='margin-top:20px'>" + titolo + "</div><div class='sd'>" + sotto + "</div><div class='card zm-lista'>" + corpo + "</div>" : "";
}

function pagina() {
  const d = S.srv.dati;
  if (S.srv.errore) return "<div class='card' style='padding:18px'><b>Non riesco a leggere l’elenco.</b><br><span class='p'>" + esc(S.srv.errore) + "</span><br><button type='button' class='btn' data-zm='riprova' style='margin-top:8px'>Riprova</button></div>";
  if (!d) return "<div class='card' style='padding:18px'><span class='p'>Carico l’elenco…</span></div>";
  const vv = voci(d), c = { serve: 0, "non-serve": 0, "da-decidere": 0 };
  for (const v of vv) c[statoDi(v.sc)]++;
  let h = "";
  if (!d.scelte_ok) h += "<div class='note'>⚠️ Le scelte non sono ancora attive su questo database: si vede l’elenco ma non si può ancora spuntare. Manca lo schema (lo applica il Pi con «sync.js --schema»).</div>";
  h += "<div class='card zm-intro'><div class='sd' style='margin:0'><b>Come si usa.</b> I dati che già usiamo (gli scontrini, i piatti, i tavoli, gli operatori) non sono qui: sono a posto. "
    + "Qui c’è solo quello che <b>la cassa ci manda e noi non usiamo ancora</b>, e quello che <b>la cassa ha e non scarichiamo</b>. Per ogni voce scegli <b>Serve</b> o <b>Non serve</b>, "
    + "o lascia <b>Da decidere</b>: ogni clic si salva da solo. Le spiegazioni sono dedotte dai nomi dei campi (ZMenu non ha documentazione): se una è sbagliata, scrivilo nella nota.</div></div>";
  h += "<div class='zm-fisso'><div class='zm-tot'><div class='zm-k ok'><b>" + c.serve + "</b><span>servono</span></div><div class='zm-k no'><b>" + c["non-serve"] + "</b><span>non servono</span></div>"
    + "<div class='zm-k nd'><b>" + c["da-decidere"] + "</b><span>da decidere</span></div></div>"
    + "<div class='zm-filtri'><span class='zm-fb' role='group' aria-label='Mostra'>"
    + [["tutti", "Tutte"], ["da-decidere", "Da decidere"], ["serve", "Servono"], ["non-serve", "Non servono"]].map(([v, l]) =>
      "<button type='button' class='zm-f" + (S.filtro === v ? " on" : "") + "' data-zm='filtro' data-v='" + v + "' aria-pressed='" + (S.filtro === v ? "true" : "false") + "'>" + l + "</button>").join("")
    + "</span></div></div>";
  h += "<div id='zm-msg' role='status' aria-live='polite'>" + (S.msg ? "<div class='" + (S.msg.ok ? "ok-msg" : "note") + "'>" + esc(S.msg.testo) + "</div>" : "") + "</div>";
  const a1 = bloccoArgomenti(d), a2 = bloccoAnagrafiche(d), a3 = bloccoAltri(d);
  h += sezione("Quello che scarichiamo e non usiamo", "Arriva già da ZMenu e non lo mostriamo da nessuna parte. È un argomento per volta: apri i dati che lo compongono se vuoi vedere quali sono.", a1);
  h += sezione("Tabelle intere che scarichiamo e non usiamo", "Le scarichiamo ogni giorno ma nessuna sezione le legge ancora.", a2);
  h += sezione("Quello che la cassa ha e noi non scarichiamo", "Solo in aggregato, per capire se ci stiamo perdendo qualcosa: non sappiamo cosa siano, quindi non li mostriamo uno per uno.", a3);
  if (!a1 && !a2 && !a3) h += "<div class='card' style='padding:16px;margin-top:16px'><span class='p'>Niente da mostrare con questo filtro.</span></div>";
  h += "<div class='sd sm' style='margin-top:16px'>Già in uso e quindi non elencati: " + num(d.usati || 0) + " dati fra scontrini, righe, articoli, tavoli e decodifiche.</div>";
  return h;
}

function ridisegna() {
  const box = el("zm-corpo"); if (!box) return;
  const y = window.scrollY;
  box.innerHTML = pagina();
  if (window.scrollY !== y) window.scrollTo(0, y);
}
function carica() {
  if (S.srv.caricando) return;
  S.srv.caricando = true; S.srv.errore = null;
  return api("GET").then(j => { S.srv.dati = j; }).catch(e => { S.srv.errore = e.message; })
    .then(() => { S.srv.caricando = false; ridisegna(); });
}
function scrivi(corpo, ok) {
  if (S.occupato) return;
  S.occupato = true; S.msg = null; ridisegna();
  return api("POST", corpo).then(j => { S.srv.dati = j; S.msg = ok ? { ok: true, testo: ok } : null; })
    .catch(e => { S.msg = { ok: false, testo: "Non salvato: " + e.message }; })
    .then(() => { S.occupato = false; ridisegna(); });
}

V.zmenu = function () {
  const h = "<div id='zm-root'><div class='sh'>Dati ZMenu<span class='mod'>cosa ci serve</span></div>"
    + "<div class='sd'>Cosa ci manda la cassa e non usiamo ancora, da spuntare: quello che serve e quello che no.</div>"
    + "<div id='zm-corpo'></div></div>";
  return { html: h, after: function () { if (!el("zm-root")) return; aggancia(el("zm-root")); ridisegna(); if (!S.srv.dati) carica(); } };
};

function aggancia(root) {
  if (root.dataset.agganciato) return;
  root.dataset.agganciato = "1";
  root.addEventListener("click", e => {
    const t = e.target.closest("[data-zm]");
    if (!t || !root.contains(t)) return;
    const a = t.dataset.zm;
    if (a === "scegli") {
      const v = t.dataset.v;
      return scrivi({ tabella: t.dataset.t, colonna: t.dataset.c || undefined, serve: v === "serve" ? true : v === "non-serve" ? false : null });
    }
    if (a === "nota") {
      const k = t.dataset.t + SEP + t.dataset.c;
      const ta = [...root.querySelectorAll("textarea[data-zm-nota]")].find(x => x.dataset.zmNota === k);
      return scrivi({ tabella: t.dataset.t, colonna: t.dataset.c || undefined, nota: ta ? ta.value : "" }, "Nota salvata.");
    }
    if (a === "filtro") { S.filtro = t.dataset.v; return ridisegna(); }
    if (a === "riprova") { S.srv.errore = null; return carica(); }
  });
}

window.MEDUZA_ZMENU = { _stato: S, _carica: carica };
})();
