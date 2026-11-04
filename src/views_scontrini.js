/* MEDUZA — Scontrini (D-219): gli scontrini battuti in cassa (ZMenu), giorno per giorno, letti come su carta.
 *
 * Walter, 04/11: «una nuova sezione sul gestionale, la possibilita' di leggere gli scontrini in modo carino anche graficamente, con un disegno
 * di uno scontrino cartaceo appena strappato dalla macchina, che mostri tutto il necessario; cio' che deve stare fuori dallo scontrino lo
 * organizziamo nel modo classico».
 *
 * LA GIORNATA DI CASSA. Una serata finisce dopo mezzanotte: uno scontrino delle 00:10 di domenica e' ancora la serata di sabato. Le giornate sono quelle
 * della cassa (`bookkeeping_date`), non quelle di calendario; sull'elenco gli scontrini dopo mezzanotte lo dicono.
 *
 * DA DOVE VENGONO. Da /api/vendite, che ricompone lo scontrino dai dati grezzi di ZMenu (D-218): la testata, le righe, il tavolo, il nome di
 * ogni articolo. Si carica l'ELENCO dei giorni (quanti scontrini, quanto incasso) e poi un giorno solo per volta, quando lo si apre; i giorni
 * gia' aperti restano in memoria. Sola lettura: niente si scrive da qui.
 *
 * COSA STA SULLA CARTA E COSA FUORI. Sulla carta quello che c'e' su uno scontrino vero: il locale, il numero, la data e l'ora, il tavolo e i
 * coperti, le righe (con le varianti sotto il piatto e gli sconti sotto la riga), il totale e l'IVA per aliquota. Fuori, nel modo classico
 * (elenco etichetta-valore): chi l'ha battuto, la cassa, pranzo o cena, il servizio, quando e' stato aperto il tavolo, la durata, i tempi di comanda,
 * il numero interno e la QUADRATURA (la somma delle righe contro il totale della cassa), piu' le altre parti se il conto e' stato diviso.
 *
 * IL CONTO DIVISO. In ZMenu un conto diviso in tre e' tre scontrini veri, uno per persona, con la stessa riga in quota (1/3 di ogni piatto):
 * si leggono come scontrini separati e si dice quale parte sono («parte 2 di 3»). I totali delle parti SI SOMMANO (ognuna e' la sua quota: 19 + 19 + 19
 * = il conto di 57); i COPERTI invece no, e per questo non c'e' un totale dei coperti del giorno: nelle parti di uno stesso conto a volte sono uguali,
 * a volte diversi (2/1/1/1/1/1), e non ho verificato quale sia la regola della cassa. Meglio nessun numero che un numero che potrebbe essere sbagliato.
 */
(function () {
"use strict";
const M = window.MEDUZA;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const API = "/api/vendite";
const el = id => document.getElementById(id);
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const GIORNI = ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"];
const MESI = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
/* il giorno della settimana da una data ISO: a mezzogiorno UTC, cosi' il fuso non puo' spostarlo */
const nomeGiorno = g => GIORNI[new Date(g + "T12:00:00Z").getUTCDay()];
const dataLunga = g => nomeGiorno(g) + " " + (+g.slice(8, 10)) + " " + MESI[+g.slice(5, 7) - 1] + " " + g.slice(0, 4);
const dataBreve = g => nomeGiorno(g).slice(0, 3) + " " + g.slice(8, 10) + "/" + g.slice(5, 7);
const ora = s => (s && String(s).length >= 16 ? String(s).slice(11, 16) : "—");
/* gli orari della cassa sono gia' ora italiana, senza fuso: si leggono come stanno (dtIT li tratterebbe da UTC) */
const dataOra = s => (s && String(s).length >= 16 ? M.dIT(String(s).slice(0, 10)) + " " + String(s).slice(11, 16) : "—");
const eur = n => M.eur(n, 2);
const segno = n => (n < 0 ? "−" : "") + M.eur(Math.abs(n), 2);
const minuti = (a, b) => { const x = new Date(a), y = new Date(b); const m = Math.round((y - x) / 60000); return isFinite(m) ? m : null; };
const durata = m => (m == null || m < 0 ? "—" : m < 60 ? m + " min" : Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0") + " min");
/* La quota di un piatto diviso fra piu' persone: 0,334 si legge «1/3», 0,167 «1/6», 0,059 «1/17». Solo le frazioni con 1 sopra (e' quello che fa la cassa
   quando divide il conto in parti uguali) e con una tolleranza stretta: 0,8 NON e' «4/5», e' 0,8 (un peso o una porzione). Le altre quantita' restano numeri. */
function quantita(q) {
  if (Math.abs(q - Math.round(q)) < 0.0005) return String(Math.round(q));
  if (q > 0 && q < 1) for (let d = 2; d <= 30; d++) if (Math.abs(q - 1 / d) < 0.001) return "1/" + d;
  return M.nfmt(q, 0, 2);
}

/* ------------------------------------------------------------------ stato */
const S = {
  srv: { indice: null, errore: null, caricando: false },
  giorni: new Map(),              // giorno -> { dati, errore, caricando }
  g: null,                        // il giorno aperto
  sel: null,                      // l'id dello scontrino aperto
  q: "", fascia: "", servizio: "", sala: "",
  ord: { k: "d", dir: 1 },
  aperto: false,                  // sul telefono lo scontrino si apre sopra la pagina
};
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.scontrini = () => { S.q = ""; };

function api(q) {
  if (typeof fetch !== "function") return Promise.reject(new Error("rete non disponibile"));
  return fetch(API + (q ? "?" + q : ""), { credentials: "same-origin", headers: { Accept: "application/json" } }).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => {
      if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status);
      return j;
    });
  });
}
function caricaIndice(forza) {
  const R = S.srv;
  if (R.caricando || (!forza && R.indice)) return;
  R.caricando = true; R.errore = null;
  if (!R.indice) dipingiTutto();
  api("").then(j => {
    R.indice = j;
    const gg = j.giorni || [];
    if (gg.length && (!S.g || !gg.some(x => x.g === S.g))) S.g = gg[0].g;
  }).catch(e => { R.errore = (e && e.message) || String(e); })
    .then(() => { R.caricando = false; dipingiTutto(); if (S.g) caricaGiorno(S.g, !!forza); });
}
function caricaGiorno(g, forza) {
  let e = S.giorni.get(g);
  if (e && e.caricando) return;
  if (e && e.dati && !forza) return;
  if (!e) S.giorni.set(g, e = {});
  e.caricando = true; e.errore = null;
  dipingiResto();
  api("giorno=" + encodeURIComponent(g)).then(j => { e.dati = j; })
    .catch(x => { e.errore = (x && x.message) || String(x); })
    .then(() => { e.caricando = false; if (S.g === g) dipingiResto(); });
}
const giornoCorr = () => { const e = S.giorni.get(S.g); return e && e.dati ? e.dati : null; };
/* «SALA PRINCIPALE» -> «Sala principale», «ASPORTO E DOMICILIO» -> «Asporto e domicilio»; un nome che l'anagrafica non ha (ancora) resta il suo numero: «operatore 7», mai un nome inventato */
const titolo = n => { const t = String(n).trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const nomi = (d, k, id, prefisso) => {
  const n = d && d.nomi && d.nomi[k] && d.nomi[k][id];
  return n ? titolo(n) : (id == null ? "—" : prefisso + " " + id);
};

/* ------------------------------------------------------------------ elenco, filtri, ordine */
function haystack(s) {
  if (!s._h) s._h = piega([s.num, s.id, s.tav ? s.tav.tavolo : "", s.righe.map(r => r.n).join(" ")].join(" "));
  return s._h;
}
function filtrati(d) {
  const parole = piega(S.q).split(/[^a-z0-9]+/).filter(Boolean);
  return d.scontrini.filter(s => {
    if (S.fascia !== "" && String(s.fascia) !== S.fascia) return false;
    if (S.servizio !== "" && String(s.servizio) !== S.servizio) return false;
    if (S.sala !== "" && String(s.tav ? s.tav.sala : "") !== S.sala) return false;
    if (parole.length) { const h = haystack(s); if (!parole.every(w => h.includes(w))) return false; }
    return true;
  });
}
const tavNum = s => { const m = /^([A-Za-z]*)(\d+)/.exec(s.tav ? s.tav.tavolo : ""); return m ? m[1].toUpperCase() + String(m[2]).padStart(4, "0") : (s.tav ? s.tav.tavolo : "~"); };
const COL = {
  d: s => s.d, t: s => tavNum(s), c: s => s.cop, r: s => s.righe.length, tot: s => s.tot,
};
function ordinati(lista) {
  const f = COL[S.ord.k] || COL.d, dir = S.ord.dir;
  return lista.slice().sort((a, b) => {
    const x = f(a), y = f(b);
    return (x < y ? -1 : x > y ? 1 : 0) * dir || (a.d < b.d ? -1 : a.d > b.d ? 1 : a.id - b.id);
  });
}
const filtroAttivo = () => !!(S.q || S.fascia !== "" || S.servizio !== "" || S.sala !== "");

/* ------------------------------------------------------------------ pagina */
V.scontrini = function () {
  const h = "<div id='sc-root'>"
    + "<div class='sh'>Scontrini<span class='mod'>dalla cassa</span></div>"
    + "<div class='sd'>Gli scontrini battuti in cassa, una giornata alla volta: una serata resta nella sua giornata anche dopo mezzanotte. Scegli lo scontrino dall’elenco e si apre come su carta; "
    + "i dati che non stanno sullo scontrino (chi l’ha battuto, i tempi, la quadratura) sono sotto, nei dettagli.</div>"
    + "<div class='card ft-filtri'>"
    + "<div class='ft-barra'><input type='search' id='sc-q' placeholder='Cerca per numero, tavolo o piatto…' autocomplete='off' value='" + escA(S.q) + "'></div>"
    + "<div id='sc-sel-f' class='ft-griglia'></div></div>"
    + "<div id='sc-kpi' class='ft-kpi'></div>"
    + "<div id='sc-msg'></div>"
    + "<div class='sc-cols'><div id='sc-lista' class='sc-elenco'></div><div id='sc-lato' class='sc-lato'></div></div>"
    + "</div>";
  return { html: h, after: function () {
    const root = el("sc-root");
    if (!root) return;
    aggancia(root);
    dipingiTutto();
    caricaIndice(false);
    if (S.g) caricaGiorno(S.g, false);
  }};
};
function dipingiTutto() { dipingiFiltri(); dipingiResto(); }
function dipingiResto() { dipingiMsg(); dipingiKpi(); dipingiLista(); dipingiLato(); }

function dipingiFiltri() {
  const box = el("sc-sel-f");
  if (!box) return;
  const fuoco = document.activeElement && document.activeElement.id;
  const I = S.srv.indice, d = giornoCorr();
  const gg = I && I.giorni ? I.giorni : [];
  const opt = (v, lab, cur) => "<option value='" + escA(v) + "'" + (String(v) === String(cur) ? " selected" : "") + ">" + esc(lab) + "</option>";
  const lab = (t, inner, cl) => "<label class='ft-campo" + (cl ? " " + cl : "") + "'><span class='fl2'>" + t + "</span>" + inner + "</label>";
  const i = gg.findIndex(x => x.g === S.g);
  /* le tendine di fascia, servizio e sala offrono solo cio' che c'e' in quel giorno */
  const valori = f => d ? [...new Set(d.scontrini.map(f).filter(v => v != null))].sort((a, b) => (a < b ? -1 : 1)) : [];
  const fasce = valori(s => s.fascia), servizi = valori(s => s.servizio), sale = valori(s => (s.tav ? s.tav.sala : null));
  box.innerHTML =
    "<div class='ft-campo sc-giorno'><span class='fl2'>Giorno</span><div class='sc-gg'>"
    + "<button type='button' class='btn pv-mini' data-sc='prima' title='Il giorno prima' aria-label='Il giorno prima'" + (i < 0 || i >= gg.length - 1 ? " disabled" : "") + ">‹</button>"
    + "<select id='sc-giorno' aria-label='Giorno'>" + (gg.length ? gg.map(x => opt(x.g, dataBreve(x.g) + " · " + M.num(x.n) + (x.n === 1 ? " scontrino" : " scontrini") + " · " + eur(x.tot), S.g)).join("")
      : "<option>—</option>") + "</select>"
    + "<button type='button' class='btn pv-mini' data-sc='dopo' title='Il giorno dopo' aria-label='Il giorno dopo'" + (i <= 0 ? " disabled" : "") + ">›</button></div></div>"
    + lab("Pranzo / cena", "<select id='sc-fascia'>" + opt("", "Tutti", S.fascia) + fasce.map(v => opt(v, nomi(d, "fascia", v, "fascia"), S.fascia)).join("") + "</select>")
    + lab("Servizio", "<select id='sc-servizio'>" + opt("", "Tutti", S.servizio) + servizi.map(v => opt(v, nomi(d, "servizio", v, "servizio"), S.servizio)).join("") + "</select>")
    + lab("Sala", "<select id='sc-sala'>" + opt("", "Tutte", S.sala) + sale.map(v => opt(v, nomi(d, "sala", v, "sala"), S.sala)).join("") + "</select>")
    + "<div class='ft-campo ft-azz'>" + (filtroAttivo() ? "<button type='button' class='btn pv-mini' data-sc='azzera'>✕ Togli i filtri</button>" : "") + "</div>";
  if (fuoco && el(fuoco) && el(fuoco).tagName === "SELECT") el(fuoco).focus();
}

function dipingiMsg() {
  const box = el("sc-msg"), R = S.srv;
  if (!box) return;
  let h = "";
  if (R.errore) h = "<div class='card' style='padding:18px'>⚠️ Gli scontrini non si sono caricati: " + esc(R.errore) + " <button type='button' class='btn pv-mini' data-sc='riprova'>Riprova</button></div>";
  else if (!R.indice) h = "<div class='card' style='padding:24px'><div class='spinner' role='status' aria-label='Carico'></div></div>";
  else if (R.indice.schema_ok === false) h = "<div class='card' style='padding:18px'><b>I dati della cassa non sono ancora attivi su questo database.</b><br>"
    + "<span class='fl'>Manca lo schema delle tabelle: lo applica il server (Pi) con «sync.js --schema».</span></div>";
  else if (!(R.indice.giorni || []).length) h = "<div class='card' style='padding:18px'><b>Nessuno scontrino è ancora arrivato dalla cassa.</b><br>"
    + "<span class='fl'>Li manda il programma installato sul PC del locale, una volta al giorno. Se è appena stato installato, aspetta il primo invio.</span></div>";
  const e = S.g && S.giorni.get(S.g);
  if (!h && e && e.errore) h = "<div class='card' style='padding:18px'>⚠️ Questo giorno non si è caricato: " + esc(e.errore) + " <button type='button' class='btn pv-mini' data-sc='riprova'>Riprova</button></div>";
  box.innerHTML = h;
}

function dipingiKpi() {
  const box = el("sc-kpi");
  if (!box) return;
  const d = giornoCorr();
  if (!d || !d.scontrini.length) { box.innerHTML = ""; box.hidden = true; return; }
  box.hidden = false;
  const ff = filtrati(d);
  const tot = ff.reduce((t, s) => t + s.tot, 0);
  const conti = new Set(ff.map(s => s.num != null ? s.num : "id" + s.id)).size;
  const sconti = ff.reduce((t, s) => t + s.righe.reduce((u, r) => u + r.s, 0), 0);
  const divisi = ff.filter(s => s.parte != null).length;
  const quando = filtroAttivo() ? "<b>" + M.num(ff.length) + "</b> di " + M.num(d.scontrini.length) + " scontrini" : "<b>" + dataLunga(d.giorno) + "</b>";
  const k = (lab, val, sotto, cl) => "<div class='card ft-var'><span class='lab'>" + lab + "</span><b class='ft-var-t" + (cl ? " " + cl : "") + "'>" + val + "</b><span class='dl'>" + sotto + "</span></div>";
  box.innerHTML =
    k("Incasso", eur(tot), quando)
    + k("Scontrini", M.num(ff.length), divisi ? M.num(conti) + " conti · " + M.num(divisi) + " parti di conti divisi" : M.num(conti) + (conti === 1 ? " conto" : " conti"))
    + k("Scontrino medio", conti ? eur(tot / conti) : "—", "per conto, i conti divisi contano una volta")
    + k("Sconti", sconti ? segno(sconti) : eur(0), sconti ? "applicati sulle righe" : "nessuno");
  /* la striscia resta in vista scorrendo: lo scontrino a lato si ferma sotto di lei */
  document.documentElement.style.setProperty("--sc-kpi-h", box.offsetHeight ? box.offsetHeight + "px" : "0px");
}

function intestazione(k, lab) {
  const on = S.ord.k === k;
  return "<th data-lab='" + escA(lab) + "'><button type='button' class='ft-th" + (on ? " on" : "") + "' data-sc-ord='" + k + "'>" + esc(lab) + (on ? (S.ord.dir > 0 ? " ↑" : " ↓") : "") + "</button></th>";
}
function dipingiLista() {
  const box = el("sc-lista");
  if (!box) return;
  const d = giornoCorr(), R = S.srv, e = S.g && S.giorni.get(S.g);
  if (!R.indice || R.errore || !(R.indice.giorni || []).length) { box.innerHTML = ""; return; }
  if (!d) { box.innerHTML = e && e.errore ? "" : "<div class='card' style='padding:24px'><div class='spinner' role='status' aria-label='Carico il giorno'></div></div>"; return; }
  const ff = ordinati(filtrati(d));
  if (!ff.length) {
    box.innerHTML = "<div class='card' style='padding:18px'>" + (d.scontrini.length ? "Nessuno scontrino con questi filtri. <button type='button' class='btn pv-mini' data-sc='azzera'>✕ Togli i filtri</button>"
      : "Questo giorno non ha scontrini.") + "</div>";
    return;
  }
  if (!ff.some(s => s.id === S.sel)) S.sel = ff[0].id;
  const th = "<tr>" + intestazione("d", "Ora") + intestazione("t", "Tavolo") + "<th data-lab='Servizio'>Servizio</th>" + intestazione("c", "Coperti") + intestazione("r", "Righe") + intestazione("tot", "Totale") + "</tr>";
  const righe = ff.map(s => {
    const on = s.id === S.sel;
    const tav = s.tav ? esc(s.tav.tavolo) : "—";
    return "<tr tabindex='0' role='button' aria-pressed='" + (on ? "true" : "false") + "' class='sc-tr" + (on ? " ft-on sc-on" : "") + "' data-sc-sel='" + s.id + "'>"
      + "<td data-lab='Ora'><b>" + ora(s.d) + "</b>" + (String(s.d).slice(0, 10) !== d.giorno ? "<div class='sm'>dopo mezzanotte</div>" : "") + "</td>"
      + "<td data-lab='Tavolo'><b>" + tav + "</b>" + (s.tav && s.tav.sala != null ? "<div class='sm'>" + esc(nomi(d, "sala", s.tav.sala, "sala")) + "</div>" : "")
      + (s.parte != null ? "<div class='sm'><span class='pill m'>conto diviso " + s.parte + "/" + s.parti + "</span></div>" : "") + "</td>"
      + "<td data-lab='Servizio'>" + esc(nomi(d, "servizio", s.servizio, "servizio")) + "<div class='sm'>" + esc(nomi(d, "fascia", s.fascia, "fascia").toLowerCase()) + "</div></td>"
      + "<td data-lab='Coperti'>" + (s.cop ? M.num(s.cop) : "—") + "</td>"
      + "<td data-lab='Righe'>" + M.num(s.righe.length) + "</td>"
      + "<td data-lab='Totale'><b>" + eur(s.tot) + "</b></td></tr>";
  }).join("");
  box.innerHTML = "<div class='ft-testa'><span>" + (filtroAttivo() ? M.num(ff.length) + " di " + M.num(d.scontrini.length) : M.num(ff.length)) + (ff.length === 1 ? " scontrino" : " scontrini")
    + " · " + esc(dataLunga(d.giorno)) + "</span><span class='ft-az'><button type='button' class='btn pv-mini' data-sc='ricarica' title='Rileggi dal database'>↻</button></span></div>"
    + "<div class='card ft-card'><div class='tw'><table class='rsp ft-t sc-t'><thead>" + th + "</thead><tbody>" + righe + "</tbody></table></div></div>";
}

/* ------------------------------------------------------------------ lo scontrino su carta */
function riepilogo(s) {
  const lordo = s.righe.reduce((t, r) => t + r.p, 0), sconti = s.righe.reduce((t, r) => t + r.s, 0);
  const iva = new Map();
  for (const r of s.righe) {
    if (r.iva == null) continue;
    const l = r.p + r.s;
    iva.set(r.iva, (iva.get(r.iva) || 0) + l);
  }
  const perAliquota = [...iva.entries()].sort((a, b) => a[0] - b[0]).map(([a, l]) => { const imp = l / (1 + a / 100); return { a, imponibile: imp, imposta: l - imp }; });
  const somma = Math.round((lordo + sconti) * 100) / 100;
  return { lordo, sconti, somma, perAliquota, diff: Math.round((s.tot - somma) * 100) / 100 };
}
function righeCarta(s) {
  const righe = s.righe.slice().sort((a, b) => a.h - b.h), hs = new Set(righe.map(r => r.h));
  const figli = new Map();
  for (const r of righe) if (r.o && hs.has(r.o)) { if (!figli.has(r.o)) figli.set(r.o, []); figli.get(r.o).push(r); }
  const radici = righe.filter(r => !(r.o && hs.has(r.o)));
  const una = (r, v) => {
    const unit = Number.isInteger(r.q) && r.q > 1 && r.p > 0 ? "<div class='sc-s'>" + r.q + " × " + M.num(r.p / r.q, 2) + "</div>" : "";
    return "<div class='sc-r" + (v ? " sc-v" : "") + "'><span class='sc-q'>" + esc(quantita(r.q)) + "</span><span class='sc-n'>" + esc(r.n) + unit
      + (r.s ? "<div class='sc-s'>sconto " + segno(r.s) + "</div>" : "") + "</span><span class='sc-p'>" + M.num(r.p, 2) + "</span></div>";
  };
  return radici.map(r => una(r, false) + (figli.get(r.h) || []).map(f => una(f, true)).join("")).join("");
}
function carta(s, d) {
  const rp = riepilogo(s);
  const tav = s.tav ? "Tavolo <b>" + esc(s.tav.tavolo) + "</b>" + (s.tav.sala != null ? " · " + esc(nomi(d, "sala", s.tav.sala, "sala")) : "") : "Senza tavolo";
  return "<div class='sc-carta-w'><article class='sc-carta' aria-label='Scontrino " + escA(s.num != null ? s.num : s.id) + "'>"
    + "<div class='sc-t'>" + esc((d.locale || "").toUpperCase()) + "</div>"
    + "<div class='sc-c'>SCONTRINO n. " + esc(s.num != null ? s.num : s.id) + "</div>"
    + (s.parte != null ? "<div class='sc-c sc-parte'>conto diviso · parte " + s.parte + " di " + s.parti + "</div>" : "")
    + "<div class='sc-sep'></div>"
    + "<div class='sc-rg'><span>" + dataOra(s.d) + "</span></div>"
    + "<div class='sc-rg'><span>" + tav + "</span><span>Coperti <b>" + (s.cop ? M.num(s.cop) : "—") + "</b></span></div>"
    + "<div class='sc-sep'></div>"
    + (s.righe.length ? righeCarta(s) : "<div class='sc-vuoto'>nessuna riga su questo scontrino</div>")
    + "<div class='sc-sep'></div>"
    + (rp.sconti ? "<div class='sc-rg'><span>Subtotale</span><span>" + M.num(rp.lordo, 2) + "</span></div><div class='sc-rg'><span>Sconti</span><span>" + segno(rp.sconti) + "</span></div>" : "")
    + "<div class='sc-tot'><span>TOTALE</span><span>" + M.num(s.tot, 2) + " €</span></div>"
    + (rp.perAliquota.length ? "<div class='sc-sep'></div>" + rp.perAliquota.map(x => "<div class='sc-iva'><span>IVA " + M.num(x.a, 0) + "%</span><span>imp. " + M.num(x.imponibile, 2) + " · iva " + M.num(x.imposta, 2) + "</span></div>").join("") : "")
    + "<div class='sc-sep'></div><div class='sc-fine'>copia di consultazione<br>non valida ai fini fiscali</div>"
    + "</article></div>";
}
function dettagli(s, d) {
  const rp = riepilogo(s), tutti = d.scontrini;
  const riga = (k, v) => "<div class='sc-dl'><span>" + k + "</span><b>" + v + "</b></div>";
  const ords = s.righe.map(r => r.ord).filter(Boolean).sort(), chs = s.righe.map(r => r.ch).filter(Boolean).sort();
  const dentro = s.tav && s.tav.aperto ? minuti(s.tav.aperto, s.d) : null;
  const apertoTxt = s.tav && s.tav.aperto ? (String(s.tav.aperto).slice(0, 10) === String(s.d).slice(0, 10) ? ora(s.tav.aperto) : dataOra(s.tav.aperto)) : "—";
  const altre = s.parte != null ? tutti.filter(x => x.num === s.num && x.id !== s.id).sort((a, b) => a.parte - b.parte) : [];
  const quadra = Math.abs(rp.diff) < 0.011;
  return "<div class='card sc-det'><h3>Dettagli dello scontrino</h3><div class='hint'>Quello che non sta sulla carta.</div>"
    + riga("Battuto da", esc(nomi(d, "operatore", s.op, "operatore")))
    + riga("Cassa", s.cassa != null ? "n. " + esc(s.cassa) : "—")
    + riga("Pranzo / cena", esc(nomi(d, "fascia", s.fascia, "fascia")))
    + riga("Servizio", esc(nomi(d, "servizio", s.servizio, "servizio")))
    + (s.causale != null ? riga("Causale", esc(nomi(d, "causale", s.causale, "causale"))) : "")
    + riga("Tavolo aperto alle", esc(apertoTxt))
    + riga("Conto chiuso alle", ora(s.d))
    + riga("Tempo al tavolo", durata(dentro))
    + (ords.length ? riga("Prima comanda", ora(ords[0])) : "")
    + (chs.length ? riga("Ultima chiamata in sala", ora(chs[chs.length - 1])) : "")
    + riga("Righe battute", M.num(s.righe.length))
    + riga("Numero interno ZMenu", esc(s.id))
    + "<div class='sc-dl'><span>Quadratura</span><b>" + (quadra ? "<span class='pill g'>✓ quadra</span>" : "<span class='pill m'>differenza " + segno(rp.diff) + "</span>") + "</b></div>"
    + "<div class='sm sc-qd'>Somma delle righe meno gli sconti: " + eur(rp.somma) + " · totale della cassa: " + eur(s.tot) + "."
    + (quadra ? "" : " Può dipendere da arrotondamenti o da sconti applicati sul totale.") + "</div>"
    + (altre.length ? "<div class='sc-altre'><span class='fl2'>Le altre parti di questo conto</span>" + altre.map(x => "<button type='button' class='btn pv-mini' data-sc-sel='" + x.id + "'>parte " + x.parte + " · " + eur(x.tot) + "</button>").join("")
      + "<div class='sm'>Il conto intero vale " + eur(tutti.filter(x => x.num === s.num).reduce((t, x) => t + x.tot, 0)) + ".</div></div>" : "")
    + "</div>";
}
function dipingiLato() {
  const box = el("sc-lato");
  if (!box) return;
  const d = giornoCorr(), s = d && d.scontrini.find(x => x.id === S.sel);
  box.classList.toggle("aperto", !!(s && S.aperto));
  if (!s) { box.innerHTML = ""; return; }
  const gg = ordinati(filtrati(d)), i = gg.findIndex(x => x.id === s.id);
  box.innerHTML = "<div class='sc-lato-i'>"
    + "<div class='sc-nav'><button type='button' class='btn pv-mini' data-sc='su'" + (i <= 0 ? " disabled" : "") + " aria-label='Lo scontrino prima'>↑ prima</button>"
    + "<span class='sm'>" + (i + 1) + " di " + gg.length + "</span>"
    + "<button type='button' class='btn pv-mini' data-sc='giu'" + (i < 0 || i >= gg.length - 1 ? " disabled" : "") + " aria-label='Lo scontrino dopo'>dopo ↓</button>"
    + "<button type='button' class='btn pv-mini sc-chiudi' data-sc='chiudi'>✕ Chiudi</button></div>"
    + carta(s, d) + dettagli(s, d) + "</div>";
}

/* ------------------------------------------------------------------ eventi */
function seleziona(id, apri) {
  S.sel = id;
  if (apri && window.matchMedia && window.matchMedia("(max-width:860px)").matches) S.aperto = true;
  dipingiLista(); dipingiLato();
  const r = document.querySelector("#sc-lista tr[data-sc-sel='" + id + "']");
  if (r && r.scrollIntoView && !S.aperto) { try { r.scrollIntoView({ block: "nearest" }); } catch (e) { /* vecchi browser */ } }
}
function vaiGiorno(g) {
  if (!g || g === S.g) return;
  S.g = g; S.sel = null; S.aperto = false;
  dipingiFiltri();
  caricaGiorno(g, false);
  dipingiResto();
}
function muovi(passo) {
  const d = giornoCorr();
  if (!d) return;
  const gg = ordinati(filtrati(d)), i = gg.findIndex(x => x.id === S.sel), n = gg[i + passo];
  if (n) seleziona(n.id, false);
}
function aggancia(root) {
  root.addEventListener("input", e => { if (e.target.id === "sc-q") { S.q = e.target.value; S.sel = null; dipingiKpi(); dipingiLista(); dipingiLato(); dipingiFiltri(); } });
  root.addEventListener("change", e => {
    const t = e.target;
    if (t.id === "sc-giorno") return vaiGiorno(t.value);
    const campo = { "sc-fascia": "fascia", "sc-servizio": "servizio", "sc-sala": "sala" }[t.id];
    if (campo) { S[campo] = t.value; S.sel = null; dipingiFiltri(); dipingiResto(); }
  });
  root.addEventListener("click", e => {
    const o = e.target.closest && e.target.closest("[data-sc-ord]");
    if (o) { const k = o.dataset.scOrd; S.ord = S.ord.k === k ? { k, dir: -S.ord.dir } : { k, dir: k === "d" || k === "t" ? 1 : -1 }; return dipingiLista(); }
    const r = e.target.closest && e.target.closest("[data-sc-sel]");
    if (r) return seleziona(Number(r.dataset.scSel), true);
    const b = e.target.closest && e.target.closest("[data-sc]");
    if (!b) return;
    const a = b.dataset.sc, gg = (S.srv.indice && S.srv.indice.giorni) || [], i = gg.findIndex(x => x.g === S.g);
    if (a === "prima" && gg[i + 1]) vaiGiorno(gg[i + 1].g);
    else if (a === "dopo" && i > 0) vaiGiorno(gg[i - 1].g);
    else if (a === "azzera") { S.q = ""; S.fascia = ""; S.servizio = ""; S.sala = ""; S.sel = null; const q = el("sc-q"); if (q) q.value = ""; dipingiFiltri(); dipingiResto(); }
    else if (a === "chiudi") { S.aperto = false; dipingiLato(); }
    else if (a === "su") muovi(-1);
    else if (a === "giu") muovi(1);
    else if (a === "riprova" || a === "ricarica") { S.srv.errore = null; caricaIndice(true); }
  });
  root.addEventListener("keydown", e => {
    const r = e.target.closest && e.target.closest("tr[data-sc-sel]");
    if (!r) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); seleziona(Number(r.dataset.scSel), true); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = e.key === "ArrowDown" ? r.nextElementSibling : r.previousElementSibling;
      if (n && n.dataset.scSel) { seleziona(Number(n.dataset.scSel), false); const x = document.querySelector("#sc-lista tr[data-sc-sel='" + n.dataset.scSel + "']"); if (x) x.focus(); }
    }
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && S.aperto && el("sc-root")) { S.aperto = false; dipingiLato(); } });
}

window.MEDUZA_SCONTRINI = { carica: caricaIndice, _stato: S, _quantita: quantita, _riepilogo: riepilogo };
})();
