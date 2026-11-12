/* MEDUZA — Dati ZMenu (Walter, 12/11): l'elenco di cio' che scarichiamo dalla cassa, da spuntare voce per voce.
 *
 * Chi conosce ZMenu (Tony) apre la scheda e, per ogni tabella e ogni dato, dice «Serve» o «Non serve» (o lo lascia «Da decidere»), con una nota
 * facoltativa. Walter vede le stesse scelte: la pagina e' una sola. Ogni dato ha la sua spiegazione in italiano e un esempio di valore vero.
 * Le descrizioni sono DEDOTTE dai nomi dei campi (ZMenu non ha documentazione): la pagina lo dice e la nota serve a correggerle.
 *
 * Legge e scrive /api/zmenu_scelte (permesso «zmenu_scelte»). Ogni clic salva subito e ridisegna dalla risposta del server, non da cio' che
 * si e' cliccato: se il salvataggio non riesce il pulsante torna com'era e il motivo resta scritto.
 */
(function () {
"use strict";
const M = window.MEDUZA;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const API = "/api/zmenu_scelte";
const el = id => document.getElementById(id);
const piega = s => String(s == null ? "" : s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const dtIT = M.dtIT || (s => String(s || ""));

const S = {
  srv: { dati: null, errore: null, caricando: false },
  occupato: false, msg: null,
  q: "", filtro: "tutti",            // tutti | da-decidere | serve | non-serve
  aperte: new Set(),                 // tabelle aperte
  tuttiAperti: false,
};
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.zmenu = () => { S.q = ""; };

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

/* ------------------------------------------------------------------ calcoli */
const statoDi = sc => (sc && sc.serve === true ? "serve" : sc && sc.serve === false ? "non-serve" : "da-decidere");
const NOMI_STATO = { serve: "Serve", "non-serve": "Non serve", "da-decidere": "Da decidere" };

/* i conteggi sulle voci su cui si decide: le colonne delle tabelle scaricate. Una tabella senza colonne (o non scaricata) conta come voce a se'. */
function conta(d) {
  const c = { serve: 0, "non-serve": 0, "da-decidere": 0, tot: 0 };
  for (const t of d.tabelle) {
    if (!t.scaricata) continue;
    const voci = t.colonne.filter(x => x.scaricata);
    for (const x of voci) { c[statoDi(x.scelta)]++; c.tot++; }
  }
  return c;
}
function contaTabella(t) {
  const c = { serve: 0, "non-serve": 0, "da-decidere": 0, tot: 0 };
  for (const x of t.colonne) { if (t.scaricata && !x.scaricata) continue; c[statoDi(x.scelta)]++; c.tot++; }
  return c;
}
const passa = (x, q) => !q || piega(x.nome + " " + (x.desc || "") + " " + (x.esempio || "")).includes(q);

/* ------------------------------------------------------------------ pezzi di pagina */
function bottoni(chiave, sc) {
  const st = statoDi(sc);
  const b = (v, lab, cls) => "<button type='button' class='zm-b " + cls + (st === v ? " on" : "") + "' data-zm='scegli' data-k='" + escA(chiave) + "' data-v='" + v + "'"
    + " aria-pressed='" + (st === v ? "true" : "false") + "'" + (S.occupato ? " disabled" : "") + ">" + lab + "</button>";
  return "<span class='zm-bb' role='group' aria-label='Serve?'>" + b("serve", "Serve", "ok") + b("non-serve", "Non serve", "no") + b("da-decidere", "Da decidere", "nd") + "</span>";
}
const chiaveDi = (t, c) => t + "\u0001" + (c || "");

function rigaColonna(t, x) {
  const k = chiaveDi(t.tabella, x.nome);
  const nota = x.scelta && x.scelta.nota ? x.scelta.nota : "";
  const nodoNota = "<details class='zm-nota'" + (nota ? " open" : "") + "><summary>" + (nota ? "Nota: " + esc(nota.length > 60 ? nota.slice(0, 60) + "…" : nota) : "Aggiungi una nota") + "</summary>"
    + "<textarea rows='2' maxlength='400' data-zm-nota='" + escA(k) + "' placeholder='Per esempio: serve ma solo dal 2025, oppure la descrizione giusta è…'" + (S.occupato ? " disabled" : "") + ">" + esc(nota) + "</textarea>"
    + "<button type='button' class='btn' data-zm='nota' data-k='" + escA(k) + "'" + (S.occupato ? " disabled" : "") + ">Salva la nota</button></details>";
  const ch = x.scelta && x.scelta.chi && x.scelta.quando ? "<div class='zm-chi'>" + esc(x.scelta.chi) + " · " + esc(dtIT(x.scelta.quando)) + "</div>" : "";
  return "<div class='zm-r st-" + statoDi(x.scelta) + "' data-q='" + escA(piega(x.nome + " " + x.desc)) + "' data-st='" + statoDi(x.scelta) + "'>"
    + "<div class='zm-c'><div class='zm-nm'><span class='mono'>" + esc(x.nome) + "</span>"
    + (x.tipo ? " <span class='zm-tp'>" + esc(x.tipo) + "</span>" : "")
    + (x.riservata ? " <span class='pill m' title='Il valore esce dal PC del locale già nascosto (***)'>riservato</span>" : "") + "</div>"
    + (x.desc ? "<div class='zm-ds'>" + esc(x.desc) + "</div>" : "<div class='zm-ds zm-nd'>Nessuna spiegazione: dillo tu nella nota.</div>")
    + (x.esempio ? "<div class='zm-es'>Esempio: <b>" + esc(x.esempio) + "</b></div>" : "") + nodoNota + ch + "</div>"
    + "<div class='zm-sc'>" + bottoni(k, x.scelta) + "</div></div>";
}

function bloccoTabella(t, q, filtro) {
  const c = contaTabella(t);
  let righe = t.colonne.filter(x => !(t.scaricata && !x.scaricata));
  const altre = t.scaricata ? t.colonne.filter(x => !x.scaricata) : [];
  const verso = x => filtro === "tutti" || statoDi(x.scelta) === filtro;
  const tab = q ? righe.filter(x => passa(x, q)) : righe;
  const visibili = tab.filter(verso);
  const altreV = (q ? altre.filter(x => passa(x, q)) : altre).filter(verso);
  const nomeOk = !q || piega(t.nome + " " + t.tabella + " " + t.desc).includes(q);
  if ((q || filtro !== "tutti") && !visibili.length && !altreV.length && !(nomeOk && !q && filtro === "tutti")) return "";
  const k = chiaveDi(t.tabella, "");
  const aperta = S.tuttiAperti || S.aperte.has(t.tabella) || !!q || filtro !== "tutti";
  const ris = c.tot ? "<span class='zm-conta'><b class='ok'>" + c.serve + "</b> serve · <b class='no'>" + c["non-serve"] + "</b> non serve · <b class='nd'>" + c["da-decidere"] + "</b> da decidere</span>" : "";
  const barra = c.tot ? "<span class='zm-barra' aria-hidden='true'><i class='ok' style='width:" + (100 * c.serve / c.tot) + "%'></i><i class='no' style='width:" + (100 * c["non-serve"] / c.tot) + "%'></i></span>" : "";
  const testa = "<summary class='zm-t'><span class='zm-tn'>" + esc(t.nome) + (t.nome !== t.tabella ? " <span class='mono zm-id'>" + esc(t.tabella) + "</span>" : "")
    + "</span><span class='zm-tm'>" + (t.scaricata ? "<span class='pill g'>la scarichiamo</span> <span class='zm-q'>" + esc(t.quando) + "</span>" : "<span class='pill sv-l'>oggi non la scarichiamo</span>")
    + (t.righe_n != null ? " <span class='zm-q'>· " + new Intl.NumberFormat("it-IT").format(t.righe_n) + " righe nella cassa</span>" : "") + "</span>" + ris + barra + "</summary>";
  let corpo = "<div class='zm-corpo'>" + (t.desc ? "<div class='zm-td'>" + esc(t.desc) + "</div>" : "");
  if (t.scaricata) {
    corpo += "<div class='zm-tutte'><span>Tutta la tabella:</span> "
      + "<button type='button' class='btn' data-zm='tutte' data-t='" + escA(t.tabella) + "' data-v='serve'" + (S.occupato ? " disabled" : "") + ">Segna tutto «Serve»</button> "
      + "<button type='button' class='btn' data-zm='tutte' data-t='" + escA(t.tabella) + "' data-v='non-serve'" + (S.occupato ? " disabled" : "") + ">Segna tutto «Non serve»</button> "
      + "<button type='button' class='btn' data-zm='tutte' data-t='" + escA(t.tabella) + "' data-v='da-decidere'" + (S.occupato ? " disabled" : "") + ">Azzera</button></div>";
  } else {
    corpo += "<div class='zm-tutte'><span>Questa tabella serve?</span> " + bottoni(k, t.scelta) + "</div>";
  }
  if (!t.in_struttura) corpo += "<div class='note'>Di questa tabella non è ancora arrivato l’elenco dei dati dal PC del locale: appare dopo il prossimo invio del plugin.</div>";
  corpo += visibili.map(x => rigaColonna(t, x)).join("");
  if (!visibili.length && !altreV.length) corpo += "<div class='p sm' style='padding:8px 2px'>Niente da mostrare con questi filtri.</div>";
  if (altreV.length) {
    corpo += "<div class='zm-altre-t'>Dati di questa tabella che <b>oggi non scarichiamo</b> (" + altre.length + ")</div>"
      + "<div class='p sm' style='margin:0 0 6px'>Se uno di questi serve, segnalo «Serve»: lo aggiungiamo allo scarico.</div>" + altreV.map(x => rigaColonna(t, x)).join("");
  }
  corpo += "</div>";
  return "<details class='zm-tab" + (t.scaricata ? "" : " zm-non") + "' data-zm-tab='" + escA(t.tabella) + "'" + (aperta ? " open" : "") + ">" + testa + corpo + "</details>";
}

function pagina() {
  const d = S.srv.dati;
  if (S.srv.errore) return "<div class='card' style='padding:18px'><b>Non riesco a leggere l’elenco.</b><br><span class='p'>" + esc(S.srv.errore) + "</span><br><button type='button' class='btn' data-zm='riprova' style='margin-top:8px'>Riprova</button></div>";
  if (!d) return "<div class='card' style='padding:18px'><span class='p'>Carico l’elenco…</span></div>";
  const c = conta(d);
  const q = piega(S.q).trim();
  const scaricate = d.tabelle.filter(t => t.scaricata), altre = d.tabelle.filter(t => !t.scaricata);
  let h = "";
  if (!d.scelte_ok) h += "<div class='note'>⚠️ Le scelte non sono ancora attive su questo database: si vede l’elenco ma non si può ancora spuntare. Manca lo schema (lo applica il Pi con «sync.js --schema»).</div>";
  if (!d.struttura_ok || (!scaricate.some(t => t.in_struttura))) h += "<div class='note'>L’elenco completo dei dati arriva dal PC del locale: finché il plugin non ha mandato la struttura qui non vedi gli esempi e alcune tabelle sono vuote.</div>";
  h += "<div class='card zm-intro'><div class='sd' style='margin:0'><b>Come si usa.</b> Qui sotto c’è tutto ciò che scarichiamo dalla cassa ZMenu, tabella per tabella. "
    + "Per ogni dato scegli <b>Serve</b>, <b>Non serve</b> o lascia <b>Da decidere</b>. Ogni clic si salva da solo. "
    + "Le spiegazioni sono dedotte dai nomi dei campi (ZMenu non ha documentazione): se una è sbagliata o manca, scrivilo nella nota. "
    + "Alla fine di ogni tabella trovi anche i dati che <b>oggi non scarichiamo</b>: se ne serve qualcuno, segnalo «Serve».</div></div>";
  h += "<div class='zm-fisso'>"
    + "<div class='zm-tot'><div class='zm-k ok'><b>" + c.serve + "</b><span>servono</span></div><div class='zm-k no'><b>" + c["non-serve"] + "</b><span>non servono</span></div>"
    + "<div class='zm-k nd'><b>" + c["da-decidere"] + "</b><span>da decidere</span></div><div class='zm-k'><b>" + c.tot + "</b><span>dati scaricati</span></div></div>"
    + "<div class='zm-filtri'><div class='ft-barra'><input type='search' id='zm-q' placeholder='Cerca un dato: nome, spiegazione, esempio…' autocomplete='off' aria-label='Cerca un dato' value='" + escA(S.q) + "'></div>"
    + "<span class='zm-fb' role='group' aria-label='Mostra'>"
    + [["tutti", "Tutti"], ["da-decidere", "Da decidere"], ["serve", "Servono"], ["non-serve", "Non servono"]].map(([v, l]) =>
      "<button type='button' class='zm-f" + (S.filtro === v ? " on" : "") + "' data-zm='filtro' data-v='" + v + "' aria-pressed='" + (S.filtro === v ? "true" : "false") + "'>" + l + "</button>").join("")
    + "</span><button type='button' class='btn' data-zm='apri-tutte'>" + (S.tuttiAperti ? "Chiudi tutte" : "Apri tutte") + "</button></div></div>";
  h += "<div id='zm-msg' role='status' aria-live='polite'>" + (S.msg ? "<div class='" + (S.msg.ok ? "ok-msg" : "note") + "'>" + esc(S.msg.testo) + "</div>" : "") + "</div>";
  const filtro = S.filtro;
  const blocchi = scaricate.map(t => bloccoTabella(t, q, filtro)).join("");
  h += "<div class='sh' style='margin-top:18px'>Quello che scarichiamo</div>" + (blocchi || "<div class='card' style='padding:14px'><span class='p'>Nessun dato corrisponde a questa ricerca.</span></div>");
  if (altre.length) {
    const bl = altre.map(t => bloccoTabella(t, q, filtro)).join("");
    h += "<div class='sh' style='margin-top:22px'>Altre tabelle di ZMenu <span class='p sm'>(" + altre.length + ", oggi non le scarichiamo)</span></div>"
      + "<div class='sd'>Sono le altre tabelle del database della cassa. Se una contiene qualcosa che ci serve (magazzino, ricette, costi…), apri e segnala «Serve».</div>"
      + (bl || "<div class='card' style='padding:14px'><span class='p'>Nessun dato corrisponde a questa ricerca.</span></div>");
  }
  return h;
}

/* ------------------------------------------------------------------ vista */
function ridisegna() {
  const r = el("zm-root"); if (!r) return;
  const box = el("zm-corpo"); if (!box) return;
  const y = window.scrollY, ae = document.activeElement, idq = ae && ae.id === "zm-q" ? ae.selectionStart : null;
  box.innerHTML = pagina();
  if (idq !== null && el("zm-q")) { el("zm-q").focus(); try { el("zm-q").setSelectionRange(idq, idq); } catch (e) { /* tipo di campo senza selezione */ } }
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
    + "<div class='sd'>L’elenco dei dati che scarichiamo dalla cassa, da spuntare: quelli che servono e quelli che no.</div>"
    + "<div id='zm-corpo'></div></div>";
  return { html: h, after: function () { if (!el("zm-root")) return; aggancia(el("zm-root")); S.srv.dati ? ridisegna() : (ridisegna(), carica()); } };
};

function aggancia(root) {
  if (root.dataset.agganciato) return;
  root.dataset.agganciato = "1";
  root.addEventListener("click", e => {
    const t = e.target.closest("[data-zm]");
    if (!t || !root.contains(t)) return;
    const a = t.dataset.zm;
    if (a === "scegli") {
      const [tab, col] = t.dataset.k.split("\u0001");
      const v = t.dataset.v;
      return scrivi({ tabella: tab, colonna: col || undefined, serve: v === "serve" ? true : v === "non-serve" ? false : null });
    }
    if (a === "tutte") {
      const v = t.dataset.v;
      return scrivi({ tabella: t.dataset.t, tutte: true, serve: v === "serve" ? true : v === "non-serve" ? false : null }, "Fatto: scelta applicata a tutti i dati scaricati di questa tabella.");
    }
    if (a === "nota") {
      const [tab, col] = t.dataset.k.split("\u0001");
      const ta = root.querySelector("textarea[data-zm-nota='" + (window.CSS && CSS.escape ? CSS.escape(t.dataset.k) : t.dataset.k.replace(/'/g, "\\'")) + "']");
      return scrivi({ tabella: tab, colonna: col || undefined, nota: ta ? ta.value : "" }, "Nota salvata.");
    }
    if (a === "filtro") { S.filtro = t.dataset.v; return ridisegna(); }
    if (a === "apri-tutte") { S.tuttiAperti = !S.tuttiAperti; if (!S.tuttiAperti) S.aperte.clear(); return ridisegna(); }
    if (a === "riprova") { S.srv.errore = null; return carica(); }
  });
  /* aprire e chiudere una tabella si ricorda, cosi' un salvataggio (che ridisegna) non la richiude */
  root.addEventListener("toggle", e => {
    const d = e.target;
    if (!d || !d.dataset || !d.dataset.zmTab) return;
    if (d.open) S.aperte.add(d.dataset.zmTab); else S.aperte.delete(d.dataset.zmTab);
  }, true);
  root.addEventListener("input", e => {
    if (e.target.id !== "zm-q") return;
    S.q = e.target.value; ridisegna();
  });
}

window.MEDUZA_ZMENU = { _stato: S, _carica: carica };
})();
