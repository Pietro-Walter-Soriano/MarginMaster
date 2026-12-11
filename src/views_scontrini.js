/* MEDUZA — Scontrini (D-219): gli scontrini battuti in cassa (ZMenu), letti come su carta.
 *
 * Walter, 04/11: «una nuova sezione sul gestionale, la possibilita' di leggere gli scontrini in modo carino anche graficamente, con un disegno
 * di uno scontrino cartaceo appena strappato dalla macchina, che mostri tutto il necessario; cio' che deve stare fuori dallo scontrino lo
 * organizziamo nel modo classico». E poi: «rispetta sempre la riga temporale in alto, non il filtro Giorno con la tendina», «il default del tempo
 * in quella sezione deve essere 15 giorni».
 *
 * IL PERIODO LO DECIDE LA BARRA IN ALTO (D-145, come Fatture). Niente scelta del giorno qui: l'elenco segue sempre il periodo della barra (preset
 * o «Da… a…») e si rifa' a ogni scelta, perche' cambiare il periodo ridisegna la sezione. «Tutto» non mette limiti. Entrando nella sezione il
 * periodo diventa 15 giorni (views2.js, PER_SEZIONE) che finiscono sull'ULTIMO GIORNO DI CASSA, non sull'ultima fattura (FINE_SEZIONE); uscendone
 * tutto torna com'era: gli altri schermi restano sul loro.
 *
 * DA DOVE VENGONO. Da /api/vendite, che ricompone lo scontrino dai dati grezzi di ZMenu (D-218). Si carica l'ELENCO del periodo (leggero: niente
 * righe, solo testata, tavolo, numero di righe, sconti e i nomi dei piatti per la ricerca) e UNO scontrino per intero solo quando lo si apre; quelli
 * gia' aperti restano in memoria. Sola lettura: niente si scrive da qui.
 *
 * LA GIORNATA DI CASSA. Una serata finisce dopo mezzanotte: uno scontrino delle 00:10 di domenica e' ancora la serata di sabato. Il periodo si applica
 * alla giornata restituita dall'API: a Meduza 19:30–03:00 del giorno successivo, negli altri locali data contabile ZMenu.
 *
 * COSA STA SULLA CARTA E COSA FUORI. Sulla carta quello che c'e' su uno scontrino vero: il locale, il numero, la data e l'ora, il tavolo e i
 * coperti, le righe (con le varianti sotto il piatto e gli sconti sotto la riga), il totale e l'IVA per aliquota. Fuori, nel modo classico
 * (elenco etichetta-valore): chi l'ha battuto, la cassa, pranzo o cena, il servizio, quando e' stato aperto il tavolo, la durata, i tempi di comanda,
 * il numero interno e la QUADRATURA (la somma delle righe contro il totale della cassa), piu' le altre parti se il conto e' stato diviso.
 *
 * IL CONTO DIVISO. In ZMenu un conto diviso in tre e' tre scontrini veri, uno per persona, con la stessa riga in quota (1/3 di ogni piatto):
 * si leggono come scontrini separati e si dice quale parte sono («parte 2 di 3»). I totali delle parti SI SOMMANO (ognuna e' la sua quota: 19 + 19 + 19
 * = il conto di 57). Il Registro Meduza somma anche i coperti registrati sulle parti; altrove resta il criterio precedente (conti divisi esclusi dai coperti).
 */
(function () {
"use strict";
const M = window.MEDUZA;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const API = "/api/vendite";
const PAGINA = 100;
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
const eurSeNoto = n => n == null ? "—" : eur(n);
const mediaCoperti = (inc, cop) => inc != null && cop > 0 ? inc / cop : null;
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
  srv: { dati: null, chiave: "", chiaveDati: "", periodoDati: null, errore: null, caricando: false },
  det: new Map(),                 // id scontrino -> { dati, errore, caricando }
  sel: null,                      // l'id dello scontrino aperto
  q: "", fascia: "", servizio: "", sala: "", cam: "", doc: "",
  ord: { k: "d", dir: -1 }, mostra: PAGINA,
  menuQ: "", menuCat: "", menuMostra: "", menuOrd: null,   // tabella per categoria e voce: ricerca, filtri e ordinamento (D-349)
  metrica: "inc",
  punto: null, paginaPunto: 0,   // dettaglio del grafico, indipendente dall'elenco
  aperto: false,                  // sul telefono lo scontrino si apre sopra la pagina
};
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.scontrini = () => { S.q = ""; S.menuQ = ""; };

/* L'ULTIMO GIORNO DI CASSA (Walter, 04/11: «gli ultimi veri 15 giorni disponibili di scontrini»). La barra del periodo di norma finisce all'ultima FATTURA, che puo'
   essere indietro rispetto alla cassa (fatture fino al 2/11, scontrini fino al 3/11). In questa sezione i preset finiscono sull'ultimo giorno che ha scontrini:
   views2.js lo chiede qui (`fine()`) quando si entra. Si legge una volta all'avvio, con una richiesta minima (`?limiti=1`: solo primo e ultimo giorno), e se la
   risposta arriva a sezione gia' aperta la barra si ridisegna. Senza risposta (rete, nessun dato) si resta sull'ultima fattura, come prima. */
const LIMITI = { primo: null, ultimo: null, chiesto: false };
function chiediLimiti() {
  if (LIMITI.chiesto || typeof fetch !== "function") return;
  LIMITI.chiesto = true;
  fetch(API + "?limiti=1", { credentials: "same-origin", headers: { Accept: "application/json" } })
    .then(r => (r.ok ? r.json() : null))
    .then(j => {
      if (!j || !j.ultimo) { LIMITI.chiesto = false; return; }
      LIMITI.primo = j.primo; LIMITI.ultimo = j.ultimo;
      /* se ci si trova gia' dentro la sezione con la fine vecchia, la si sposta e si ridisegna la barra e l'elenco */
      if (document.querySelector("#s-scontrini.on,#s-camerieri.on,#s-centri-ricavo.on") && M.setFineSezione && window.MEDUZA_RENDER && !M.getCustom()) { M.setFineSezione(j.ultimo); window.MEDUZA_RENDER(); }
    })
    .catch(() => { LIMITI.chiesto = false; });
}
if (M.puo("cassa")) chiediLimiti();

/* L'intervallo che la barra in alto sta mostrando. «Tutto» (nessun intervallo) = senza limiti, come in Fatture. */
function intervallo() {
  if (!M.getCustom() && M.getPer() === "all") return null;
  const r = M.range(0);
  return { da: r.from, a: r.to };
}
const chiaveIv = iv => (iv ? iv.da + "|" + iv.a : "tutto");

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
function carica(forza) {
  const R = S.srv, iv = intervallo(), k = chiaveIv(iv);
  if (R.caricando && R.chiave === k) return;
  if (!forza && R.dati && R.chiaveDati === k) {
    R.richiesta = null; R.chiave = k; R.caricando = false; R.errore = null;
    dipingiAggiornamento();
    return;
  }
  const richiesta = R.richiesta = {};
  R.caricando = true; R.errore = null; R.chiave = k;
  // I dati precedenti restano consultabili, con il loro periodo esplicito.
  if (R.dati) dipingiAggiornamento(); else dipingiTutto();
  api(iv ? "da=" + iv.da + "&a=" + iv.a : "").then(j => {
    if (R.richiesta !== richiesta) return;      // anche tornando al periodo precedente, questa risposta è vecchia
    if (!j || (j.schema_ok !== false && !Array.isArray(j.scontrini))) throw new Error("risposta senza l'elenco degli scontrini");
    if (!Array.isArray(j.scontrini)) j.scontrini = [];
    if (R.chiaveDati !== k) S.punto = null;
    const scelto = sceltoOra();
    if (!scelto || !j.scontrini.some(s => chiaveDettaglio(s) === chiaveDettaglio(scelto))) { S.sel = null; S.aperto = false; }
    R.dati = j; R.chiaveDati = k; R.periodoDati = iv; R.caricando = false;
    dipingiTutto();
  }).catch(e => {
    if (R.richiesta !== richiesta) return;
    R.errore = (e && e.message) || String(e); R.caricando = false;
    if (R.dati) dipingiAggiornamento(); else dipingiTutto();
  });
}
const chiaveDettaglio = s => s.lotto + "|" + s.id;
function caricaScontrino(s) {
  const k = chiaveDettaglio(s);
  let e = S.det.get(k);
  if (e && (e.caricando || e.dati)) return;
  if (!e) S.det.set(k, e = {});
  e.caricando = true; e.errore = null;
  /* una risposta senza lo scontrino e' un errore, non «ancora da caricare»: altrimenti ogni ridisegno richiederebbe di nuovo lo stesso scontrino, senza fine */
  api("id=" + s.id + "&lotto=" + encodeURIComponent(s.lotto)).then(j => { if (j && j.scontrino && Array.isArray(j.scontrino.righe)) e.dati = j.scontrino; else throw new Error("risposta senza lo scontrino"); })
    .catch(x => { e.errore = (x && x.message) || String(x); })
    .then(() => { e.caricando = false; if (S.sel === s.id) dipingiLato(); });
}
/* I dati dell'elenco, o null. Una risposta che non e' un elenco (server che risponde {} o un errore travestito da «ok») non deve rompere la pagina:
   la si tratta come un errore di caricamento, con «Riprova». */
const datiOra = () => (S.srv.dati && Array.isArray(S.srv.dati.scontrini) ? S.srv.dati : null);
const sceltoOra = () => { const d = datiOra(); return d && d.scontrini.find(x => x.id === S.sel) || null; };

/* «SALA PRINCIPALE» -> «Sala principale», «ASPORTO E DOMICILIO» -> «Asporto e domicilio»; un nome che l'anagrafica non ha (ancora) resta il suo numero:
   «operatore 7», mai un nome inventato */
const titolo = n => { const t = String(n).trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const nomi = (d, k, id, prefisso) => {
  const n = d && d.nomi && d.nomi[k] && d.nomi[k][id];
  return n ? titolo(n) : (id == null ? "—" : prefisso + " " + id);
};

/* ------------------------------------------------------------------ elenco, filtri, ordine */
function haystack(s) {
  if (!s._h) { const d = datiOra(); s._h = piega([s.num, s.id, s.tav ? s.tav.tavolo : "", s.pz || "", s.cam != null && d && d.nomi && d.nomi.operatore ? d.nomi.operatore[s.cam] || "" : ""].join(" ")); }
  return s._h;
}
function filtrati(d) {
  const parole = piega(S.q).split(/[^a-z0-9]+/).filter(Boolean);
  return d.scontrini.filter(s => {
    if (S.fascia !== "" && String(s.fascia) !== S.fascia) return false;
    if (S.servizio !== "" && String(s.servizio) !== S.servizio) return false;
    if (S.sala !== "" && String(s.tav ? s.tav.sala : "") !== S.sala) return false;
    if (S.cam !== "" && String(s.cam == null ? "-" : s.cam) !== S.cam) return false;
    if (S.doc !== "" && (s.doc || "Scontrino") !== S.doc) return false;
    if (parole.length) { const h = haystack(s); if (!parole.every(w => h.includes(w))) return false; }
    return true;
  });
}
const tavNum = s => { const m = /^([A-Za-z]*)(\d+)/.exec(s.tav ? s.tav.tavolo : ""); return m ? m[1].toUpperCase() + String(m[2]).padStart(4, "0") : (s.tav ? s.tav.tavolo : "~"); };
const COL = { d: s => s.d, t: s => tavNum(s), c: s => s.cop, r: s => s.nr, tot: s => s.tot };
function ordinati(lista) {
  const f = COL[S.ord.k] || COL.d, dir = S.ord.dir;
  return lista.slice().sort((a, b) => {
    const x = f(a), y = f(b);
    return (x < y ? -1 : x > y ? 1 : 0) * dir || (a.d < b.d ? 1 : a.d > b.d ? -1 : b.id - a.id);
  });
}
const filtroAttivo = () => !!(S.q || S.fascia !== "" || S.servizio !== "" || S.sala !== "" || S.cam !== "" || S.doc !== "");
const vuota = () => { S.q = ""; S.fascia = ""; S.servizio = ""; S.sala = ""; S.cam = ""; S.doc = ""; S.sel = null; S.aperto = false; S.mostra = PAGINA; const q = el("sc-q"); if (q) q.value = ""; };

/* ------------------------------------------------------------------ pagina */
V.scontrini = function () {
  const h = "<div id='sc-root'>"
    + "<div class='sc-dashboard' role='region' aria-labelledby='sc-dashboard-titolo'><h3 id='sc-dashboard-titolo' tabindex='-1'>Dashboard</h3>"
    + "<p id='sc-aggiornamento' class='sm sc-aggiornamento' role='status'></p><div id='sc-dashboard-corpo'></div></div>"
    + "<div role='region' aria-labelledby='sc-elenco-titolo' class='sc-registro'>"
    + "<div class='sc-registro-testa'><h3 id='sc-elenco-titolo'>Elenco scontrini</h3>"
    + "<button type='button' class='btn pv-mini' data-st='apri' aria-haspopup='dialog'>Analisi avanzate</button></div>"
    /* DUE RIGHE FERME IN ALTO scorrendo (Walter, 05/11): sulla prima, tutta su una riga, la ricerca e i filtri (pranzo/cena, servizio, sala); sulla seconda i
       quattro quadranti coi totali. Sotto di loro si fermano i nomi delle colonne e lo scontrino a lato (--sc-q-h = altezza delle due righe insieme). */
    + "<div class='sc-fisso'>"
    + "<div class='sc-r1'><div class='ft-barra'><input type='search' id='sc-q' placeholder='Cerca per numero, tavolo o piatto…' autocomplete='off' aria-label='Cerca per numero, tavolo o piatto' value='" + escA(S.q) + "'></div>"
    + "<div id='sc-sel-f' class='sc-sel'></div></div>"
    + "<div id='sc-kpi' class='ft-kpi'></div></div>"
    + "<div id='sc-msg'></div>"
    + "<div class='sc-cols'><div id='sc-lista' class='sc-elenco'></div><div id='sc-lato' class='sc-lato'></div></div>"
    + "</div></div>";
  return { html: h, after: function () {
    const root = el("sc-root");
    if (!root) return;
    aggancia(root);
    misuraFisso();
    S.mostra = PAGINA;
    dipingiTutto();
    carica(false);
    riallineaStats();
  }};
};
/* L'altezza delle due righe ferme (filtri + quadranti): la usano il CSS dei nomi delle colonne e dello scontrino a lato (--sc-q-h) */
function misuraFisso() {
  const f = document.querySelector("#sc-root .sc-fisso");
  if (!f) return;
  const h = f.offsetHeight ? f.offsetHeight + "px" : "0px";
  if (document.documentElement.style.getPropertyValue("--sc-q-h") !== h) document.documentElement.style.setProperty("--sc-q-h", h);
}
window.addEventListener("resize", () => { if (el("sc-root")) { misuraFisso(); ripristinaTooltip(); } });
function aggiornaPeriodo(soloPeriodo) {
  if (!el("sc-root") || (!soloPeriodo && S.srv.chiave === chiaveIv(intervallo()))) return false;
  carica(false);
  riallineaStats();
  misuraFisso();
  return true;
}
function dipingiAggiornamento() {
  const R = S.srv, p = el("sc-aggiornamento"), corpo = el("sc-dashboard-corpo");
  if (!p || !corpo) return;
  const iv = R.periodoDati;
  const periodo = R.dati ? (iv ? "Dati dal " + M.dIT(iv.da) + " al " + M.dIT(iv.a) : "Dati di tutto l’archivio") : "";
  const avviso = R.caricando ? "Aggiornamento in corso…" : R.errore && R.dati ? "Aggiornamento non riuscito: restano i dati precedenti" : "";
  const testo = [periodo, R.dati?.serata ? "Fascia serale: 19:30–03:00 del giorno dopo" : "", avviso].filter(Boolean).join(" · ");
  const riprova = R.errore && R.dati ? " <button type='button' class='btn pv-mini' data-sc='riprova'>Riprova</button>" : "";
  if (p.dataset.stato !== testo) { p.innerHTML = esc(testo) + riprova; p.dataset.stato = testo; }
  corpo.setAttribute("aria-busy", String(R.caricando));
  el("sc-lista").setAttribute("aria-busy", String(R.caricando));
}
function dipingiTutto() { dipingiAggiornamento(); dipingiDashboard(); dipingiFiltri(); dipingiResto(); }
function dipingiDashboard() {
  const box = el("sc-dashboard-corpo");
  if (!box) return;
  const R = S.srv, d = datiOra();
  if (!d && R.errore) box.innerHTML = "<p class='card'>Dashboard non disponibile per il periodo selezionato. <button type='button' class='btn pv-mini' data-sc='riprova'>Riprova</button></p>";
  else if (!d) box.innerHTML = "<p class='card'>Caricamento della dashboard…</p>";
  else if (d.schema_ok === false) box.innerHTML = "<p class='card'>Dati di cassa non disponibili.</p>";
  else if (!d.dashboard) box.innerHTML = "<p class='card'>Riepilogo non disponibile. <button type='button' class='btn pv-mini' data-sc='riprova'>Ricarica</button></p>";
  else if (!d.dashboard.conti) box.innerHTML = "<p class='card'>Nessuno scontrino nel periodo selezionato.</p>";
  else {
    if (S.punto && cercaPunto(S.punto)?.[S.metrica] == null) S.punto = null;
    aggiornaDashboard(box, d);
    dipingiPunto();
  }
}
function aggiornaDashboard(box, d) {
  const nuovo = document.createElement("template");
  nuovo.innerHTML = htmlDashboard(d.dashboard, d);
  const parti = [".st-riepilogo", ".sc-dashboard-nota", ".st-torta", ".st-legenda", "[data-sc-trend]", "[data-sc-serie='ore']", "[data-sc-serie='spesa']"];
  const coppie = parti.map(sel => [box.querySelector(sel), nuovo.content.querySelector(sel)]);
  if (coppie.some(([a, b]) => !a || !b)) { box.replaceChildren(nuovo.content); return; }
  for (const [a, b] of coppie) {
    if (a.hidden !== b.hidden) a.hidden = b.hidden;
    if (a.dataset.scSerie === "ore" || a.hasAttribute("data-sc-trend")) {
      const selettori = a.hasAttribute("data-sc-trend") ? [".st-trend-plot", ".st-trend-note"] : [".st-ore-corpo", ".st-picco"];
      for (const sel of selettori) {
        const x = a.querySelector(sel), y = b.querySelector(sel);
        if (x.innerHTML !== y.innerHTML) x.innerHTML = y.innerHTML;
      }
      continue;
    }
    if (a.dataset.scSerie === "spesa" && aggiornaBarreDashboard(a, b)) continue;
    if (a.classList.contains("st-riepilogo")) {
      aggiornaRiepilogo(a, b);
      continue;
    }
    if (a.innerHTML !== b.innerHTML) a.innerHTML = b.innerHTML;
  }
}
/* D-348 — categoria scelta a mano per una voce di cassa (solo livello 1). Si salva sul server e si ricarica la dashboard, mantenendo i gruppi aperti. */
function spostaVoceMenu(sel) {
  const nome = sel.dataset.menuSposta, valore = sel.value;
  if (!valore) return;
  const corpo = valore === MENU_RIPRISTINA ? { azione: "ripristina", nome } : { azione: "sposta", nome, gruppo: valore };
  sel.disabled = true;
  fetch("/api/vendite_gruppo", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(corpo) })
    .then(r => r.json().catch(() => ({})).then(j => { if (!r.ok) throw new Error(j.errore || "il server ha risposto " + r.status); }))
    .then(() => carica(true))
    .catch(e => { sel.disabled = false; sel.value = ""; alert("Non riesco a spostare la voce: " + ((e && e.message) || e)); });
}
function apriGruppoMenu(b, aperto) {
  b.setAttribute("aria-expanded", String(aperto));
  for (const r of b.closest("tbody").rows) if (r.classList.contains("sc-menu-voce")) r.hidden = !aperto;
}
function aggiornaRiepilogo(a, b) {
  const accessi = box => [...box.querySelectorAll("[data-menu-gruppo]")];
  const aperti = new Set(accessi(a).filter(x => x.getAttribute("aria-expanded") === "true").map(x => x.dataset.menuGruppo));
  if (!(S.menuQ.trim() || S.menuCat || S.menuMostra)) for (const x of accessi(b)) apriGruppoMenu(x, aperti.has(x.dataset.menuGruppo));
  if (a.innerHTML !== b.innerHTML) {
    const scorrimento = a.querySelector(".sc-menu-scroll"), sinistra = scorrimento?.scrollLeft || 0;
    const attivo = document.activeElement;
    const focus = a.contains(attivo) ? attivo.dataset.menuGruppo : null;
    const campoId = a.contains(attivo) && /^sc-menu-(q|cat|mostra)$/.test(attivo.id || "") ? attivo.id : null;
    a.replaceChildren(...b.childNodes);
    const nuovo = a.querySelector(".sc-menu-scroll");
    if (nuovo) nuovo.scrollLeft = sinistra;
    const target = attivo === scorrimento ? nuovo : focus != null ? accessi(a).find(x => x.dataset.menuGruppo === focus) : null;
    target?.focus({ preventScroll: true });
    const campo = campoId && el(campoId);
    if (campo) { campo.focus({ preventScroll: true }); if (campo.setSelectionRange && campo.type !== "search") campo.setSelectionRange(campo.value.length, campo.value.length); }
  }
}
function aggiornaBarreDashboard(attuale, nuovo) {
  const a = [...attuale.querySelectorAll(".st-barre li")], b = [...nuovo.querySelectorAll(".st-barre li")];
  if (!a.length || a.length !== b.length || a.some((r, i) => r.firstElementChild.textContent !== b[i].firstElementChild.textContent)) return false;
  a.forEach((r, i) => {
    const x = r.querySelector(".st-traccia i"), y = b[i].querySelector(".st-traccia i");
    if (x.style.width !== y.style.width) x.style.width = y.style.width;
    const valore = b[i].lastElementChild.textContent;
    if (r.lastElementChild.textContent !== valore) r.lastElementChild.textContent = valore;
  });
  const media = attuale.querySelector(".st-picco"), prossima = nuovo.querySelector(".st-picco");
  if (media.innerHTML !== prossima.innerHTML) media.innerHTML = prossima.innerHTML;
  return true;
}
function dipingiResto() { dipingiMsg(); dipingiKpi(); dipingiLista(); dipingiLato(); }

function dipingiFiltri() {
  const box = el("sc-sel-f");
  if (!box) return;
  const fuoco = document.activeElement && document.activeElement.id;
  const d = datiOra();
  const opt = (v, lab, cur) => "<option value='" + escA(v) + "'" + (String(v) === String(cur) ? " selected" : "") + ">" + esc(lab) + "</option>";
  const lab = (t, inner) => "<label class='sc-campo'><span class='fl2'>" + t + "</span>" + inner + "</label>";
  /* le tendine di fascia, servizio e sala offrono solo cio' che c'e' nel periodo */
  const valori = f => d ? [...new Set(d.scontrini.map(f).filter(v => v != null))].sort((a, b) => (a < b ? -1 : 1)) : [];
  const docs = valori(s => s.doc || "Scontrino"), fasce = valori(s => s.fascia), servizi = valori(s => s.servizio), sale = valori(s => (s.tav ? s.tav.sala : null));
  const cams = valori(s => (s.cam == null ? "-" : s.cam)).sort((a, b) => (a === "-" ? 1 : b === "-" ? -1 : String(nomi(d, "operatore", a, "operatore")).localeCompare(String(nomi(d, "operatore", b, "operatore")), "it")));
  box.innerHTML =
    lab("Pranzo / cena", "<select id='sc-fascia'>" + opt("", "Tutti", S.fascia) + fasce.map(v => opt(v, nomi(d, "fascia", v, "fascia"), S.fascia)).join("") + "</select>")
    + lab("Servizio", "<select id='sc-servizio'>" + opt("", "Tutti", S.servizio) + servizi.map(v => opt(v, nomi(d, "servizio", v, "servizio"), S.servizio)).join("") + "</select>")
    + lab("Sala", "<select id='sc-sala'>" + opt("", "Tutte", S.sala) + sale.map(v => opt(v, nomi(d, "sala", v, "sala"), S.sala)).join("") + "</select>")
    + lab("Cameriere", "<select id='sc-cam'>" + opt("", "Tutti", S.cam) + cams.map(v => opt(v, v === "-" ? "Senza cameriere" : nomi(d, "operatore", v, "operatore"), S.cam)).join("") + "</select>")
    + (docs.length > 1 ? lab("Documento", "<select id='sc-doc'>" + opt("", "Tutti", S.doc) + docs.map(v => opt(v, v, S.doc)).join("") + "</select>") : "")
    + (filtroAttivo() ? "<button type='button' class='btn pv-mini sc-azz' data-sc='azzera' title='Togli i filtri e la ricerca'>✕ Togli i filtri</button>" : "");
  if (fuoco && el(fuoco) && el(fuoco).tagName === "SELECT") el(fuoco).focus();
  misuraFisso();                       // con o senza il pulsante la riga puo' cambiare altezza
}

function dipingiMsg() {
  const box = el("sc-msg"), R = S.srv, d = R.dati;
  if (!box) return;
  let h = "";
  const iv = R.periodoDati;
  if (!d && R.errore) h = "<div class='card' style='padding:18px'>⚠️ Gli scontrini non si sono caricati: " + esc(R.errore) + " <button type='button' class='btn pv-mini' data-sc='riprova'>Riprova</button></div>";
  else if (!d) h = "<div class='card' style='padding:24px'><div class='spinner' role='status' aria-label='Carico gli scontrini'></div></div>";
  else if (d.schema_ok === false) h = "<div class='card' style='padding:18px'><b>I dati della cassa non sono ancora attivi su questo database.</b><br>"
    + "<span class='fl'>Manca lo schema delle tabelle: lo applica il server (Pi) con «sync.js --schema».</span></div>";
  else if (!d.primo) h = "<div class='card' style='padding:18px'><b>Nessuno scontrino è ancora arrivato dalla cassa.</b><br>"
    + "<span class='fl'>Li manda il programma installato sul PC del locale, una volta al giorno. Se è appena stato installato, aspetta il primo invio.</span></div>";
  else if (!d.scontrini.length) {
    /* il periodo e' vuoto ma la cassa ha dati altrove: si dice DOVE, cosi' non sembra un guasto */
    h = "<div class='card' style='padding:18px'><b>Nessuno scontrino in questo periodo.</b><br><span class='fl'>La cassa ha scontrini dal <b>" + M.dIT(d.primo) + "</b> al <b>" + M.dIT(d.ultimo)
      + "</b>" + (iv ? " (il periodo scelto va dal " + M.dIT(iv.da) + " al " + M.dIT(iv.a) + ")" : "") + ". Cambia il periodo in alto.</span></div>";
  } else {
    /* gli ultimi giorni di cassa possono essere oltre la fine del periodo che la barra conosce (l'ultima fattura): lo si dice, non si nasconde */
    if (iv && d.ultimo && d.ultimo > iv.a) h += "<div class='note'>La cassa ha scontrini fino al <b>" + M.dIT(d.ultimo) + "</b>: il periodo scelto in alto finisce il <b>" + M.dIT(iv.a) + "</b>, quindi i giorni dopo non sono compresi.</div>";
    if (d.troncato) h += "<div class='note'>Il periodo ha moltissimi scontrini: se ne mostrano i più recenti. Restringi il periodo in alto per vederli tutti.</div>";
  }
  box.innerHTML = h;
}

function dipingiKpi() {
  const box = el("sc-kpi");
  if (!box) return;
  const d = datiOra();
  if (!d || !d.scontrini || !d.scontrini.length) { box.innerHTML = ""; box.hidden = true; misuraFisso(); return; }
  box.hidden = false;
  const ff = filtrati(d);
  const tot = ff.reduce((t, s) => t + s.tot, 0);
  const conti = new Set(ff.map(s => (s.g || "") + "|" + (s.num != null ? "num:" + s.num : "id:" + s.lotto + "|" + s.id))).size;
  const coperti = d.serata ? ff.reduce((n, s) => n + (s.cop > 0 ? s.cop : 0), 0) : null;
  const sconti = ff.reduce((t, s) => t + (s.sc || 0), 0);
  const divisi = ff.filter(s => s.parte != null).length;
  const iv = S.srv.periodoDati;
  const per = iv ? "dal <b>" + M.dIT(iv.da) + "</b> al <b>" + M.dIT(iv.a) + "</b>" : "<b>Tutto l’archivio</b>";
  const quando = filtroAttivo() ? "<b>" + M.num(ff.length) + "</b> di " + M.num(d.scontrini.length) + " scontrini" : per;
  const k = (lab, val, sotto) => "<div class='card ft-var'><span class='lab'>" + lab + "</span><b class='ft-var-t'>" + val + "</b><span class='dl'>" + sotto + "</span></div>";
  box.innerHTML =
    k("Incasso", eur(tot), quando)
    + k("Scontrini", M.num(ff.length), divisi ? M.num(conti) + " conti · " + M.num(divisi) + " parti di conti divisi" : M.num(conti) + (conti === 1 ? " conto" : " conti"))
    + k("Scontrino medio", d.serata ? eurSeNoto(mediaCoperti(tot, coperti)) : conti ? eur(tot / conti) : "—",
      d.serata ? (coperti ? "per coperto · " + M.num(coperti) + " coperti rilevati" : "nessun coperto rilevato") : "per conto, i conti divisi contano una volta")
    + k("Sconti", sconti ? segno(sconti) : eur(0), sconti ? "applicati sulle righe" : "nessuno");
  /* ricerca e quadranti stanno su una riga sola, ferma in alto: se ne misura l'altezza e sotto di lei si ferma il resto */
  misuraFisso();
}

function intestazione(k, lab) {
  const on = S.ord.k === k;
  return "<th data-lab='" + escA(lab) + "'><button type='button' class='ft-th" + (on ? " on" : "") + "' data-sc-ord='" + k + "'>" + esc(lab) + (on ? (S.ord.dir > 0 ? " ↑" : " ↓") : "") + "</button></th>";
}
function dipingiLista() {
  const box = el("sc-lista");
  if (!box) return;
  const d = datiOra();
  if (!d || d.schema_ok === false || !d.scontrini.length) { box.innerHTML = ""; return; }
  const ff = ordinati(filtrati(d));
  if (!ff.length) {
    box.innerHTML = "<div class='card' style='padding:18px'>Nessuno scontrino con questi filtri. <button type='button' class='btn pv-mini' data-sc='azzera'>✕ Togli i filtri</button></div>";
    return;
  }
  if (S.sel != null && !ff.some(s => s.id === S.sel)) { S.sel = null; S.aperto = false; }
  if (S.sel == null) { S.sel = ff[0].id; caricaScontrino(ff[0]); }
  const vis = ff.slice(0, S.mostra);
  const th = "<tr>" + intestazione("d", "Quando") + intestazione("t", "Tavolo") + "<th data-lab='Servizio'>Servizio</th>" + intestazione("c", "Coperti") + intestazione("r", "Righe") + intestazione("tot", "Totale") + "</tr>";
  const righe = vis.map(s => {
    const on = s.id === S.sel;
    const tav = s.tav ? esc(s.tav.tavolo) : "—";
    return "<tr tabindex='0' role='button' aria-pressed='" + (on ? "true" : "false") + "' class='sc-tr" + (on ? " ft-on sc-on" : "") + "' data-sc-sel='" + s.id + "'>"
      + "<td data-lab='Quando'><b>" + ora(s.d) + "</b><div class='sm'>" + esc(dataBreve(s.g)) + "</div></td>"
      + "<td data-lab='Tavolo'><b>" + tav + "</b>" + (s.tav && s.tav.sala != null ? "<div class='sm'>" + esc(nomi(d, "sala", s.tav.sala, "sala")) + "</div>" : "")
      + (s.cam != null ? "<div class='sm'>" + esc(nomi(d, "operatore", s.cam, "operatore")) + "</div>" : "")
      + (s.doc && s.doc !== "Scontrino" ? "<div class='sm'><span class='pill m'>" + esc(s.doc.toLowerCase()) + "</span></div>" : "")
      + (s.parte != null ? "<div class='sm'><span class='pill m'>conto diviso " + s.parte + "/" + s.parti + "</span></div>" : "") + "</td>"
      + "<td data-lab='Servizio'>" + esc(nomi(d, "servizio", s.servizio, "servizio")) + "<div class='sm'>" + esc(nomi(d, "fascia", s.fascia, "fascia").toLowerCase()) + "</div></td>"
      + "<td data-lab='Coperti'>" + (s.cop ? M.num(s.cop) : "—") + "</td>"
      + "<td data-lab='Righe'>" + M.num(s.nr) + "</td>"
      + "<td data-lab='Totale'><b>" + eur(s.tot) + "</b></td></tr>";
  }).join("");
  box.innerHTML = "<div class='ft-testa'><span>" + (filtroAttivo() ? M.num(ff.length) + " di " + M.num(d.scontrini.length) : M.num(ff.length)) + (ff.length === 1 ? " scontrino" : " scontrini")
    + "</span><span class='ft-az'>" + (S.srv.caricando ? "<span class='ft-sub'>aggiorno…</span>" : "<button type='button' class='btn pv-mini' data-sc='ricarica' title='Rileggi dal database'>↻</button>") + "</span></div>"
    + "<div class='card ft-card'><div class='tw'><table class='rsp ft-t sc-t'><thead>" + th + "</thead><tbody>" + righe + "</tbody></table></div>"
    + (ff.length > vis.length ? "<button type='button' class='btn pv-mini ft-altre' data-sc='altre'>Mostra altri " + M.num(Math.min(PAGINA, ff.length - vis.length)) + " (ne restano " + M.num(ff.length - vis.length) + ")</button>" : "")
    + "</div>";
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
function carta(s, d, lista) {
  const rp = riepilogo(s);
  const tav = s.tav ? "Tavolo <b>" + esc(s.tav.tavolo) + "</b>" + (s.tav.sala != null ? " · " + esc(nomi(d, "sala", s.tav.sala, "sala")) : "") : "Senza tavolo";
  return "<div class='sc-carta-w'><article class='sc-carta' aria-label='Scontrino " + escA(s.num != null ? s.num : s.id) + "'>"
    + "<div class='sc-t'>" + esc((d.locale || "").toUpperCase()) + "</div>"
    + "<div class='sc-c'>" + esc((s.doc || "Scontrino").toUpperCase()) + " n. " + esc(s.num != null ? s.num : s.id) + "</div>"
    + (lista.parte != null ? "<div class='sc-c sc-parte'>conto diviso · parte " + lista.parte + " di " + lista.parti + "</div>" : "")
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
function dettagli(s, d, lista) {
  const rp = riepilogo(s), tutti = d.scontrini;
  const riga = (k, v) => "<div class='sc-dl'><span>" + k + "</span><b>" + v + "</b></div>";
  const ords = s.righe.map(r => r.ord).filter(Boolean).sort(), chs = s.righe.map(r => r.ch).filter(Boolean).sort();
  const dentro = s.tav && s.tav.aperto ? minuti(s.tav.aperto, s.d) : null;
  const apertoTxt = s.tav && s.tav.aperto ? (String(s.tav.aperto).slice(0, 10) === String(s.d).slice(0, 10) ? ora(s.tav.aperto) : dataOra(s.tav.aperto)) : "—";
  const altre = lista.parte != null ? tutti.filter(x => x.num === lista.num && x.g === lista.g && x.id !== lista.id).sort((a, b) => a.parte - b.parte) : [];
  const quadra = Math.abs(rp.diff) < 0.011;
  return "<div class='card sc-det'><h3>Dettagli dello scontrino</h3>"
    + riga("Cameriere", s.cam != null ? esc(nomi(d, "operatore", s.cam, "operatore")) : "—")
    + riga("Conto battuto da", esc(nomi(d, "operatore", s.op, "operatore")))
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
    /* quadra = solo la V verde (il titolo dice gia' cosa si controlla); non quadra = la differenza e, sotto, i due numeri a confronto */
    + "<div class='sc-dl'><span>Quadratura</span><b>" + (quadra ? "<span class='sc-ok' role='img' aria-label='Quadra: la somma delle righe coincide con il totale della cassa' title='Quadra'>✓</span>"
      : "<span class='pill m'>differenza " + segno(rp.diff) + "</span>") + "</b></div>"
    + (quadra ? "" : "<div class='sm sc-qd'>Somma delle righe meno gli sconti: " + eur(rp.somma) + " · totale della cassa: " + eur(s.tot) + ". Può dipendere da arrotondamenti o da sconti applicati sul totale.</div>")
    + (altre.length ? "<div class='sc-altre'><span class='fl2'>Le altre parti di questo conto</span>" + altre.map(x => "<button type='button' class='btn pv-mini' data-sc-sel='" + x.id + "'>parte " + x.parte + " · " + eur(x.tot) + "</button>").join("")
      + "<div class='sm'>Il conto intero vale " + eur(tutti.filter(x => x.num === lista.num && x.g === lista.g).reduce((t, x) => t + x.tot, 0)) + ".</div></div>" : "")
    + "</div>";
}
function dipingiLato() {
  const box = el("sc-lato");
  if (!box) return;
  const d = datiOra(), l = sceltoOra();
  box.classList.toggle("aperto", !!(l && S.aperto));
  if (!d || !l) { box.innerHTML = ""; return; }
  const gg = ordinati(filtrati(d)), i = gg.findIndex(x => x.id === l.id);
  const e = S.det.get(chiaveDettaglio(l));
  let corpo;
  if (e && e.dati) corpo = carta(e.dati, d, l) + dettagli(e.dati, d, l);
  else if (e && e.errore) corpo = "<div class='card' style='padding:18px'>⚠️ Lo scontrino non si è caricato: " + esc(e.errore) + " <button type='button' class='btn pv-mini' data-sc-sel='" + l.id + "' data-sc-forza='1'>Riprova</button></div>";
  else { corpo = "<div class='card' style='padding:24px'><div class='spinner' role='status' aria-label='Carico lo scontrino'></div></div>"; caricaScontrino(l); }
  box.innerHTML = "<div class='sc-lato-i'>"
    + "<div class='sc-nav'><button type='button' class='btn pv-mini' data-sc='su'" + (i <= 0 ? " disabled" : "") + " aria-label='Lo scontrino prima'>↑ prima</button>"
    + "<span class='sm'>" + (i + 1) + " di " + gg.length + "</span>"
    + "<button type='button' class='btn pv-mini' data-sc='giu'" + (i < 0 || i >= gg.length - 1 ? " disabled" : "") + " aria-label='Lo scontrino dopo'>dopo ↓</button>"
    + "<button type='button' class='btn pv-mini sc-chiudi' data-sc='chiudi' aria-label='Chiudi' title='Chiudi (Esc)'>✕</button></div>"
    + corpo + "</div>";
}

/* ------------------------------------------------------------------ eventi */
function seleziona(id, apri) {
  const d = datiOra(), l = d && d.scontrini.find(x => x.id === id);
  if (!l) return;
  S.sel = id;
  if (apri && window.matchMedia && window.matchMedia("(max-width:860px)").matches) S.aperto = true;
  caricaScontrino(l);
  dipingiLista(); dipingiLato();
  const r = document.querySelector("#sc-lista tr[data-sc-sel='" + id + "']");
  if (r && r.scrollIntoView && !S.aperto) { try { r.scrollIntoView({ block: "nearest" }); } catch (e) { /* vecchi browser */ } }
}
function muovi(passo) {
  const d = datiOra();
  if (!d) return;
  const gg = ordinati(filtrati(d)), i = gg.findIndex(x => x.id === S.sel), n = gg[i + passo];
  if (n) { if (gg.indexOf(n) >= S.mostra) S.mostra = gg.indexOf(n) + 1; seleziona(n.id, false); }
}
function aggancia(root) {
  root.addEventListener("pointermove", e => {
    const b = e.target.closest?.("[data-sc-punto]");
    if (b && (e.pointerType === "mouse" || e.pointerType === "pen")) mostraTooltip(b, e);
  });
  root.addEventListener("pointerout", e => {
    if (e.target.closest?.("[data-sc-punto]") && !e.relatedTarget?.closest?.("[data-sc-punto]")) ripristinaTooltip();
  });
  root.addEventListener("focusin", e => {
    if (e.target.matches?.("[data-sc-punto]")) mostraTooltip(e.target);
  });
  root.addEventListener("focusout", e => {
    if (e.target.matches?.("[data-sc-punto]")) ripristinaTooltip(false);
  });
  root.addEventListener("input", e => {
    if (e.target.id === "sc-menu-q") { S.menuQ = e.target.value; return dipingiMenuTabella(); }
    if (e.target.id === "sc-q") { S.q = e.target.value; S.sel = null; S.mostra = PAGINA; dipingiKpi(); dipingiLista(); dipingiLato(); dipingiFiltri(); }
  });
  root.addEventListener("change", e => {
    const t = e.target;
    if (t.matches?.("select[data-menu-sposta]")) return spostaVoceMenu(t);
    if (t.id === "sc-menu-cat" || t.id === "sc-menu-mostra") { S[t.id === "sc-menu-cat" ? "menuCat" : "menuMostra"] = t.value; return dipingiMenuTabella(); }
    const campo = { "sc-fascia": "fascia", "sc-servizio": "servizio", "sc-sala": "sala", "sc-cam": "cam", "sc-doc": "doc" }[t.id];
    if (campo) { S[campo] = t.value; S.sel = null; S.mostra = PAGINA; dipingiFiltri(); dipingiResto(); }
  });
  root.addEventListener("click", e => {
    const ordMenu = e.target.closest?.("button[data-menu-ord]");
    if (ordMenu) {
      const k = ordMenu.dataset.menuOrd, primo = k === "n" ? 1 : -1, o = S.menuOrd;
      S.menuOrd = !o || o.k !== k ? { k, dir: primo } : o.dir === primo ? { k, dir: -primo } : null;   // terzo clic: torna all'ordine del menù
      dipingiMenuTabella();
      el("sc-menu")?.querySelector("button[data-menu-ord='" + k + "']")?.focus({ preventScroll: true });
      return;
    }
    if (e.target.closest?.("[data-menu-azzera]")) {
      S.menuQ = ""; S.menuCat = ""; S.menuMostra = ""; S.menuOrd = null;
      for (const id of ["sc-menu-q", "sc-menu-cat", "sc-menu-mostra"]) { const c = el(id); if (c) c.value = ""; }
      dipingiMenuTabella();
      return el("sc-menu-q")?.focus({ preventScroll: true });
    }
    const gruppoMenu = e.target.closest?.("button[data-menu-gruppo]");
    if (gruppoMenu) return apriGruppoMenu(gruppoMenu, gruppoMenu.getAttribute("aria-expanded") !== "true");
    const bPunto = e.target.closest && e.target.closest("[data-sc-punto]");
    if (bPunto) {
      const k = bPunto.dataset.scPunto;
      if (cercaPunto(k)?.[S.metrica] == null) return;
      S.punto = puntoAttivo(k) ? null : k;
      S.paginaPunto = 0;
      dipingiPunto();
      mostraTooltip(bPunto);
      return;
    }
    const m = e.target.closest && e.target.closest("[data-sc-metrica]");
    if (m && Object.hasOwn(ST_METRICHE, m.dataset.scMetrica)) {
      if (S.metrica === m.dataset.scMetrica) return;
      S.metrica = m.dataset.scMetrica;
      m.parentNode.querySelectorAll("[data-sc-metrica]").forEach(b => acceso(b, b === m));
      dipingiDashboard();
      return;
    }
    const o = e.target.closest && e.target.closest("[data-sc-ord]");
    if (o) { const k = o.dataset.scOrd; S.ord = S.ord.k === k ? { k, dir: -S.ord.dir } : { k, dir: k === "t" ? 1 : -1 }; S.mostra = PAGINA; return dipingiLista(); }
    const r = e.target.closest && e.target.closest("[data-sc-sel]");
    if (r) {
      const id = Number(r.dataset.scSel);
      const l = datiOra()?.scontrini.find(s => s.id === id);
      if (l && r.dataset.scForza) S.det.delete(chiaveDettaglio(l));
      return seleziona(id, true);
    }
    const b = e.target.closest && e.target.closest("[data-sc]");
    if (!b) return;
    const a = b.dataset.sc;
    if (a === "chiudi-punto") {
      const punto = bottonePunto(S.punto);
      S.punto = null;
      dipingiPunto();
      punto?.focus({ preventScroll: true });
    }
    else if (a === "pagina-punto") { S.paginaPunto += Number(b.dataset.passo); dipingiPunto(true); }
    else if (a === "azzera") { vuota(); dipingiFiltri(); dipingiResto(); }
    else if (a === "altre") { S.mostra += PAGINA; dipingiLista(); }
    else if (a === "chiudi") { S.aperto = false; dipingiLato(); }
    else if (a === "su") muovi(-1);
    else if (a === "giu") muovi(1);
    else if (a === "riprova" || a === "ricarica") { S.det.clear(); carica(true); }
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
}
document.addEventListener("keydown", e => { if (e.key === "Escape" && S.aperto && el("sc-root")) { S.aperto = false; dipingiLato(); } });

/* ------------------------------------------------------------------ finestra «Stats» */
/* Le statistiche del periodo scelto in alto, calcolate dal server (`?stats=1`, stesso intervallo dell'elenco) sui CONTI (le parti di un conto diviso contano una volta).
   - La barra del periodo resta SOPRA la finestra e si usa (come nella scheda articolo, D-135): cambiare periodo rifa' la pagina e le statistiche si rileggono da sole.
   - «Escludi acqua» e' un interruttore sempre in vista: toglie l'acqua da portate, abbinamenti, giorni e gruppi (il server la esclude, non il browser).
   - Ogni tabella si ordina cliccando sul nome della colonna (di nuovo = inverte).
   A Meduza i conti divisi contribuiscono con i coperti registrati nelle loro parti. */
const ST = { aperto: false, sez: "portate", grp: "tav", senza: false, q: "", ord: {}, nCop: 25, info: false, dati: null, chiave: "", errore: null, caricando: false };
const SEZ_ST = [["portate", "Portate"], ["gruppi", "Chi prende cosa"], ["giorni", "Giorni"], ["insieme", "Abbinamenti"]];
const GRP_ST = [["tav", "Per coperti"], ["fascia", "Pranzo / cena"], ["servizio", "Servizio"], ["sala", "Sala"]];
const GG_ORD = [1, 2, 3, 4, 5, 6, 0];                      // da lunedi' a domenica
const CORTI = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
const DEF_ORD = { portate: { k: "q", dir: -1 }, gruppi: { k: "k", dir: 1 }, giorni: { k: "ord", dir: 1 }, hm: { k: "tot", dir: -1 }, coppie: { k: "q", dir: -1 } };
const chiaveSt = iv => chiaveIv(iv) + "|" + (ST.senza ? "senza-acqua" : "tutto");

function caricaStats(forza) {
  const iv = intervallo(), k = chiaveSt(iv);
  if (ST.caricando && ST.chiave === k) return;
  if (!forza && ST.dati && ST.datiChiave === k && !ST.caricando) return;
  const richiesta = ST.richiesta = {};
  ST.errore = null; ST.caricando = true; ST.chiave = k;           // ST.dati resta quello di prima finche' non arrivano i nuovi
  dipingiStats();
  api("stats=1" + (ST.senza ? "&senza=acqua" : "") + (iv ? "&da=" + iv.da + "&a=" + iv.a : "")).then(j => {
    if (ST.richiesta !== richiesta) return;
    if (!j || (!j.stats && j.schema_ok !== false)) throw new Error("risposta senza le statistiche");
    ST.dati = j;
    ST.datiChiave = k;
  }).catch(e => { if (ST.richiesta === richiesta) { ST.errore = (e && e.message) || String(e); ST.dati = null; } })
    .then(() => { if (ST.richiesta === richiesta) { ST.caricando = false; dipingiStats(); } });
}

/* ordinamento a clic sulle colonne */
const ordDi = tab => ST.ord[tab] || DEF_ORD[tab];
function ordina(lista, tab, get) {
  const o = ordDi(tab), f = get[o.k] || get[DEF_ORD[tab].k];
  return lista.slice().sort((x, y) => {
    const a = f(x), b = f(y);
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return (typeof a === "string" ? a.localeCompare(b, "it") : a - b) * o.dir;
  });
}
const thS = (tab, k, lab, sx) => {
  const o = ordDi(tab), on = o.k === k;
  return "<th" + (sx ? "" : " class='n'") + " aria-sort='" + (on ? (o.dir > 0 ? "ascending" : "descending") : "none") + "'><button type='button' class='ft-th st-th" + (on ? " on" : "") + "' data-st-ord='" + tab + "|" + k + "' title='Ordina per “" + escA(lab) + "”'>"
    + esc(lab) + (on ? (o.dir > 0 ? " ↑" : " ↓") : "") + "</button></th>";
};
const barra = (pct, max) => "<span class='sc-bar'><i style='width:" + Math.max(1, Math.min(100, max ? pct / max * 100 : 0)).toFixed(1) + "%'></i></span>";
const minTxt = m => (m == null ? "—" : durata(m));
const nGruppo = (d, k) => ST.grp === "tav" ? (k >= 7 ? "Tavolo da 7+" : k === 1 ? "Una persona" : "Tavolo da " + k)
  : nomi(d, ST.grp, k, ST.grp);

/* Dashboard: ogni grafico offre gli stessi valori in testo, indipendentemente dai colori. */
const ST_COLORI = ["#3f8deb", "#20ad9a", "#a986f2", "#e49b36", "#d5749c", "#8193ad"];
const ST_METRICHE = { inc: ["Fatturato", eur], coperti: ["Coperti", n => M.num(n)], medio: ["Scontrino medio", eur] };
const ST_PASSI = { giorno: "Giornaliero", settimana: "Settimanale", mese: "Mensile", trimestre: "Trimestrale", anno: "Annuale" };
const ST_ICONE = {
  trend: "M3 17l6-6 4 4 7-8M15 7h5v5",
  fascia: "M10 3a9 9 0 1 0 11 11H10zM14 3v7h7a9 9 0 0 0-7-7z",
  ore: "M4 19h16M6 15V9m4 6V5m4 10v-4m4 4V7",
  spesa: "M4 6h13M4 12h16M4 18h9",
};
const stIcona = k => "<span class='st-icona' aria-hidden='true'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'><path d='" + ST_ICONE[k] + "'/></svg></span>";
const stTesta = (k, titolo, nota) => "<figcaption>" + stIcona(k) + "<div><h4>" + titolo + "</h4><p>" + nota + "</p></div></figcaption>";
const stIntervallo = p => p.da === p.a ? M.dIT(p.da) : M.dIT(p.da) + " – " + M.dIT(p.a);
const chiavePunto = p => p.da + "|" + p.a;
const puntoAttivo = k => S.punto === k;
const cercaPunto = k => datiOra()?.dashboard?.andamento?.punti.find(p => chiavePunto(p) === k);
const bottoniPunto = () => el("sc-dashboard-corpo")?.querySelectorAll("[data-sc-punto]") || [];
const bottonePunto = k => [...bottoniPunto()].find(b => b.dataset.scPunto === k);
function mostraTooltip(b, e) {
  const carta = b.closest(".st-trend-carta"), tip = carta.querySelector(".st-tooltip");
  if (tip.dataset.punto !== b.dataset.scPunto) {
    tip.firstElementChild.textContent = b.dataset.data;
    tip.lastElementChild.textContent = b.dataset.misura;
    tip.dataset.punto = b.dataset.scPunto;
  }
  tip.hidden = false;
  const r = carta.getBoundingClientRect(), punto = b.getBoundingClientRect(), scheda = carta.closest(".st-trend").getBoundingClientRect();
  const x = e ? e.clientX : punto.left + punto.width / 2, y = e ? e.clientY : punto.top + punto.height / 2;
  const { offsetWidth: w, offsetHeight: h } = tip;
  const sinistra = Math.max(4, scheda.left + 8), destra = Math.min(document.documentElement.clientWidth - 4, scheda.right - 8);
  const lato = x + 12 + w <= destra ? x + 12 : x - w - 12;
  const alto = y - h - 10 >= Math.max(4, scheda.top + 4) ? y - h - 10 : y + 12;
  tip.style.transform = "translate(" + (Math.max(sinistra, Math.min(destra - w, lato)) - r.left) + "px," + (alto - r.top) + "px)";
}
function ripristinaTooltip(focus = true) {
  const attivo = document.activeElement;
  const b = (focus && attivo?.matches("#sc-dashboard-corpo [data-sc-punto]") ? attivo : null) || bottonePunto(S.punto);
  if (b) mostraTooltip(b);
  else { const tip = el("sc-dashboard-corpo")?.querySelector(".st-tooltip"); if (tip) tip.hidden = true; }
}
const ST_PAGINA = 10;
function dipingiPunto(focusPagina = false) {
  const box = el("sc-dettaglio-punto"), d = datiOra(), p = cercaPunto(S.punto);
  if (!box) return;
  for (const b of bottoniPunto()) b.setAttribute("aria-expanded", String(puntoAttivo(b.dataset.scPunto)));
  box.hidden = !p;
  if (!p) { box.replaceChildren(); ripristinaTooltip(); return; }
  // L'API restituisce l'elenco in ordine dal più recente. Il punto comprende anche
  // le parti chiuse oltre mezzanotte: conta la giornata di cassa, non il lotto.
  const righe = d.scontrini.filter(s => s.g >= p.da && s.g <= p.a);
  const ultima = Math.max(0, Math.ceil(righe.length / ST_PAGINA) - 1);
  S.paginaPunto = Math.max(0, Math.min(ultima, S.paginaPunto));
  const da = S.paginaPunto * ST_PAGINA, a = Math.min(da + ST_PAGINA, righe.length);
  const valori = [["Fatturato", eur(p.inc)], ["Coperti rilevati", p.coperti == null ? "—" : M.num(p.coperti)], ["Scontrino medio", eurSeNoto(p.medio)]];
  const prima = S.paginaPunto === 0 ? " disabled" : "", dopo = S.paginaPunto === ultima ? " disabled" : "";
  const html = "<div class='st-punto-testa'><div><h5 id='sc-punto-titolo'>" + esc(stIntervallo(p)) + "</h5>"
    + "<p>" + M.num(righe.length) + (righe.length === 1 ? " documento" : " documenti") + " · " + M.num(p.conti) + (p.conti === 1 ? " conto" : " conti") + "</p></div>"
    + "<button type='button' class='btn pv-mini' data-sc='chiudi-punto' aria-label='Chiudi il dettaglio del grafico'>Chiudi</button></div>"
    + "<dl class='st-punto-kpi'>" + valori.map(([k,v]) => "<div><dt>" + k + "</dt><dd>" + v + "</dd></div>").join("") + "</dl>"
    + (d.troncato ? "<p class='sm'>Il periodo è parziale: restringilo in alto per includere tutti i documenti.</p>" : "")
    + (righe.length ? "<div class='st-punto-documenti'><table class='st-t' aria-label='Documenti del punto selezionato'><thead><tr><th scope='col'>Documento</th><th scope='col'>Tavolo / servizio</th><th scope='col' class='n'>Totale</th></tr></thead><tbody>"
      + righe.slice(da, a).map(s => "<tr data-sc-punto-doc='" + escA(chiaveDettaglio(s)) + "'><td><b>" + esc((s.doc || "Scontrino") + " n. " + (s.num ?? s.id)) + "</b>"
        + "<small>" + esc(dataOra(s.d)) + (s.parte != null ? " · parte " + esc(s.parte) + "/" + esc(s.parti) : "") + "</small></td>"
        + "<td>" + esc(s.tav?.tavolo || "—") + "<small>" + esc(nomi(d, "servizio", s.servizio, "servizio")) + (s.cop ? " · " + M.num(s.cop) + " cop." : "") + "</small></td>"
        + "<td class='n'><b>" + eur(s.tot) + "</b></td></tr>").join("") + "</tbody></table></div>" : "<p class='sm'>Nessuno scontrino disponibile per questo punto.</p>")
    + (ultima ? "<div class='st-punto-pagine'><button type='button' class='btn pv-mini' data-sc='pagina-punto' data-passo='-1'" + prima + ">Prima</button>"
      + "<span tabindex='-1' id='sc-punto-pagina'>" + M.num(da + 1) + "–" + M.num(a) + " di " + M.num(righe.length) + "</span>"
      + "<button type='button' class='btn pv-mini' data-sc='pagina-punto' data-passo='1'" + dopo + ">Dopo</button></div>" : "");
  if (box.innerHTML !== html) box.innerHTML = html;
  if (focusPagina) el("sc-punto-pagina")?.focus({ preventScroll: true });
  ripristinaTooltip();
}
const stEtichetta = (p, passo) => passo === "anno" ? p.da.slice(0, 4)
  : passo === "trimestre" ? "T" + Math.ceil(+p.da.slice(5, 7) / 3) + " ’" + p.da.slice(2, 4)
    : passo === "mese" ? MESI[+p.da.slice(5, 7) - 1].slice(0, 3) + " ’" + p.da.slice(2, 4)
      : p.da.slice(8, 10) + "/" + p.da.slice(5, 7);
const ST_FMT_ASSE = new Intl.NumberFormat("it-IT", { notation: "compact", maximumFractionDigits: 2 });
const stAsse = (v, denaro) => ST_FMT_ASSE.format(v) + (denaro ? " €" : "");
function stTrend(s) {
  const { punti = [], passo = "giorno" } = s.andamento || {};
  const [lab, fmt] = ST_METRICHE[S.metrica];
  const valori = punti.map(p => p[S.metrica]);
  const presenti = valori.filter(v => v != null);
  const curva = [];
  let grafico = "<p class='st-dato-assente'>Dati non disponibili per questa metrica.</p>";
  if (presenti.length) {
    const min = Math.min(0, ...presenti), max = Math.max(0, ...presenti);
    const basso = min, alto = max === min ? min + 1 : max;
    const x = i => valori.length === 1 ? 50 : i / (valori.length - 1) * 100;
    const y = v => 100 - (v - basso) / (alto - basso) * 100;
    const pxy = (v, i) => x(i).toFixed(2) + "," + y(v).toFixed(2);
    valori.forEach((v, i) => {
      if (v == null) return;
      if (i === 0 || valori[i - 1] == null) curva.push({ primo: i, coords: [] });
      curva.at(-1).coords.push(pxy(v, i));
    });
    const asse = [alto, (alto + basso) / 2, basso];
    const zero = y(0).toFixed(2);
    const aree = curva.filter(c => c.coords.length > 1).map(c => "<path fill='url(#sc-trend-fill)' d='M" + c.coords.join(" L") + " L" + x(c.primo + c.coords.length - 1) + "," + zero + " L" + x(c.primo) + "," + zero + " Z'/>").join("");
    const linee = curva.filter(c => c.coords.length > 1).map(c => "<path class='st-tline' vector-effect='non-scaling-stroke' d='M" + c.coords.join(" L") + "'/>").join("");
    const puntiVisibili = valori.map((v, i) => {
      if (v == null) return "";
      const p = punti[i], k = chiavePunto(p), data = stIntervallo(p), misura = lab + ": " + fmt(v);
      return "<button type='button' class='st-tdot' data-sc-punto='" + escA(k) + "' aria-expanded='false'"
        + " aria-controls='sc-dettaglio-punto' aria-label='" + escA(data + " · " + misura + " · Dettaglio scontrini")
        + "' data-data='" + escA(data) + "' data-misura='" + escA(misura)
        + "' style='--x:" + x(i).toFixed(2) + "%;--y:" + y(v).toFixed(2) + "%'></button>";
    }).join("");
    const indici = punti.length < 5 ? [...new Set([0, punti.length - 1])] : [0, Math.floor((punti.length - 1) / 2), punti.length - 1];
    grafico = "<div class='st-trend-vis'><div class='st-asse-y' aria-hidden='true'>" + asse.map(v => "<span>" + stAsse(v, S.metrica !== "coperti") + "</span>").join("") + "</div>"
      + "<div class='st-trend-carta' role='group' aria-label='Punti dell’andamento' style='--st-passo:" + 100 / Math.max(1, punti.length - 1) + "%'><svg viewBox='0 0 100 100' preserveAspectRatio='none' aria-hidden='true' focusable='false'><defs><linearGradient id='sc-trend-fill' gradientUnits='userSpaceOnUse' x2='0' y2='100'><stop stop-color='currentColor' stop-opacity='.32'/><stop offset='1' stop-color='currentColor' stop-opacity='.04'/></linearGradient></defs>"
      + aree + (min < 0 && max > 0 ? "<path class='st-tzero' vector-effect='non-scaling-stroke' d='M0," + zero + "H100'/>" : "") + linee + "</svg>" + puntiVisibili
      + "<div class='st-tooltip' hidden aria-hidden='true'><span></span><b></b></div></div>"
      + "<div class='st-asse-x' aria-hidden='true'>" + indici.map(i => "<span style='--x:" + x(i).toFixed(2) + "%'>" + stEtichetta(punti[i], passo) + "</span>").join("") + "</div></div>";
  }
  const note = punti.length ? (ST_PASSI[passo] || "") + " · " + (presenti.length < punti.length ? "I tratti vuoti indicano dati non rilevati." : "Tra la prima e l’ultima giornata registrata.") : "Nessuna giornata disponibile.";
  return "<figure class='card st-grafico st-trend'>" + stTesta("trend", "Andamento del periodo", "Fatturato, coperti o scontrino medio nel tempo.")
    + "<div class='st-metriche' role='group' aria-label='Metrica del grafico'>" + Object.entries(ST_METRICHE).map(([k, [nome]]) => "<button type='button' data-sc-metrica='" + k + "' aria-pressed='" + (k === S.metrica) + "'>" + nome + "</button>").join("") + "</div>"
    + "<div data-sc-trend><div class='st-trend-plot'>" + grafico + "</div><p class='st-trend-note'>" + esc(note) + "</p>"
    + "<div id='sc-dettaglio-punto' class='st-punto' role='region' aria-labelledby='sc-punto-titolo' hidden></div></div></figure>";
}
function stTorta(s, d) {
  const fasce = s.fasce.slice().sort((a, b) => b.conti - a.conti);
  const somma = l => l.reduce((tot, x) => tot + x.conti, 0);
  const voci = fasce.slice(0, 4).map(x => ({ nome: nomi(d, "fascia", x.k, "fascia"), n: x.conti }));
  if (fasce.length > 4) voci.push({ nome: "Altre fasce", n: somma(fasce.slice(4)) });
  if (somma(fasce) < s.conti) voci.push({ nome: "Non indicata", n: s.conti - somma(fasce) });
  let t = 0;
  const settori = voci.map(({ n }, i) => { const prima = t; t += n; return ST_COLORI[i] + " " + prima / s.conti * 100 + "% " + t / s.conti * 100 + "%"; }).join(",");
  return "<figure class='card st-grafico st-fasce'>" + stTesta("fascia", "Conti per fascia", "Il peso di pranzo, cena e altre fasce.")
    + "<div class='st-torta-corpo'><div class='st-torta' aria-hidden='true'><div class='st-torta-anello' style='background:conic-gradient(" + settori + ")'><span><b>" + M.num(s.conti) + "</b><small>conti</small></span></div></div>"
    + "<ul class='st-legenda' aria-label='Conti e percentuale per fascia'>" + voci.map(({ nome, n }, i) =>
      "<li><i aria-hidden='true' style='background:" + ST_COLORI[i] + "'></i><span>" + esc(nome) + "</span><b>" + M.num(n) + "</b><small>" + M.pct(n / s.conti * 100, 1) + "</small></li>").join("") + "</ul></div></figure>";
}
function stOre(voci) {
  const max = Math.max(...voci.map(x => x.n));
  const picchi = voci.filter(x => x.n === max).map(x => x.lab);
  return "<figure class='card st-grafico st-ore'>" + stTesta("ore", "Quando si chiudono i conti", "Numero di conti per fascia di tre ore.")
    + "<div data-sc-serie='ore'><div class='st-ore-corpo'>" + (max ? "<ul class='st-colonne' aria-label='Conti chiusi per fascia oraria'>" + voci.map(({ lab, n }) =>
      "<li><span class='st-col-traccia' aria-hidden='true'><i class='" + (n === max ? "st-col-picco" : "") + "' style='height:" + n / max * 100 + "%'></i></span><span>" + lab + "</span><b>" + M.num(n) + "</b></li>").join("") + "</ul>" : "<p class='st-dato-assente'>Orari non disponibili per questo periodo.</p>")
    + "</div><p class='st-picco'>" + (max ? (picchi.length === 1 ? "Fascia di punta: " : "Fasce di punta: ") + "<b>" + picchi.join(", ") + "</b> · " + M.num(max) + (max === 1 ? " conto" : " conti") : "") + "</p></div></figure>";
}
function stDistribuzione(voci, k) {
  const max = Math.max(1, ...voci.map(x => x.n));
  return "<figure class='card st-grafico st-spesa'>" + stTesta("spesa", "Spesa a persona", "Distribuzione dei conti con coperti rilevati.") + "<div data-sc-serie='spesa'>"
    + "<p class='st-picco'>" + (k.perCop == null ? "" : "Media per coperto <b>" + eur(k.perCop) + "</b>") + "</p>"
    + (voci.some(x => x.n > 0) ? "<ul class='st-barre st-barre-conti' aria-label='Numero di conti'>" + voci.map(({ lab, n }) =>
      "<li><span>" + esc(lab) + "</span><span class='st-traccia' aria-hidden='true'><i style='width:" + n / max * 100 + "%'></i></span><b>" + M.num(n) + "</b></li>").join("") + "</ul>"
      : "<p class='st-dato-assente'>Nessun conto con coperti utilizzabili nel periodo.</p>") + "</div></figure>";
}
const MENU_RIPRISTINA = "__ripristina__";
/* D-349 — ricerca, filtri e ordinamento della tabella per categoria e voce. Lavorano sui dati gia' arrivati: totali e quadratura non cambiano. */
const MENU_NON = "Non abbinate al menù", MENU_QUAD = "Differenza di quadratura";
function menuTesta() {
  const th = (k, lab) => { const on = S.menuOrd?.k === k;
    return "<th scope='col'" + (on ? " aria-sort='" + (S.menuOrd.dir > 0 ? "ascending" : "descending") + "'" : "") + "><button type='button' class='ft-th" + (on ? " on" : "") + "' data-menu-ord='" + k + "'>"
      + esc(lab) + (on ? (S.menuOrd.dir > 0 ? " ↑" : " ↓") : "") + "</button></th>"; };
  return "<tr>" + th("n", "Categoria / voce") + th("l", "Listino") + th("c", "Coperti") + th("f", "Fatturato") + th("m", "Scontrino medio") + "</tr>";
}
function menuOrdina(lista, valore) {
  const o = S.menuOrd;
  if (!o) return lista;
  const col = new Intl.Collator("it", { numeric: true });
  return lista.map((x, i) => [x, i]).sort(([a, i], [b, j]) => {
    const va = valore(a), vb = valore(b);
    if (va == null || vb == null) return va == null && vb == null ? i - j : va == null ? 1 : -1;   // senza valore: sempre in fondo
    return (typeof va === "string" ? col.compare(va, vb) : va - vb) * o.dir || i - j;
  }).map(x => x[0]);
}
function menuTabella(menu, totale) {
  const par = piega(S.menuQ).split(/[^a-z0-9]+/).filter(Boolean), corr = t => par.every(w => piega(t).includes(w));
  const filtro = S.menuMostra, cat = S.menuCat, attivo = !!(par.length || filtro || cat);
  const k = S.menuOrd?.k, prezzoMin = v => v.prezzi?.length ? Math.min(...v.prezzi.map(p => p[0])) : null;
  const val = x => k === "n" ? x.nome : k === "l" ? prezzoMin(x) : k === "c" ? x.coperti : k === "m" ? mediaCoperti(x.inc, x.coperti) : k ? x.inc : null;
  let totali = 0, mostrate = 0;
  const gruppi = [];
  for (const g of menu.gruppi) {
    totali += (g.voci || []).length;
    if (cat && g.nome !== cat) continue;
    const gOk = par.length > 0 && corr(g.nome);
    const voci = (g.voci || []).filter(v => {
      if (par.length && !gOk && !corr(v.nome + " " + (v.sezione || "") + " " + (v.dettaglio || ""))) return false;
      if (filtro === "vendite") return v.inc != null;
      if (filtro === "senza") return v.inc == null;
      if (filtro === "assegnare") return g.nome === MENU_NON;
      if (filtro === "manuali") return !!v.manuale;
      return true;
    });
    if ((par.length || filtro) && !voci.length && !(gOk && !filtro)) continue;
    mostrate += voci.length;
    gruppi.push({ ...g, voci: menuOrdina(voci, val) });
  }
  const fissi = x => x.nome === MENU_NON || x.nome === MENU_QUAD;
  const ordinati = [...menuOrdina(gruppi.filter(x => !fissi(x)), k === "l" ? () => null : val), ...gruppi.filter(fissi)];   // «Non abbinate» e quadratura restano in fondo
  return { html: stMenu({ ...menu, gruppi: ordinati }, totale, attivo), attivo, mostrate, totali };
}
const menuEsito = r => r.attivo ? (r.mostrate === 0 ? "Nessuna voce corrisponde" : r.mostrate + (r.mostrate === 1 ? " voce" : " voci") + " su " + r.totali) : "";
function menuFiltri(menu, r) {
  const opt = (v, lab, sel) => "<option value='" + escA(v) + "'" + (sel === v ? " selected" : "") + ">" + esc(lab) + "</option>";
  return "<div class='sc-menu-filtri' role='search' aria-label='Cerca e filtra la tabella per categoria e voce'>"
    + "<input id='sc-menu-q' type='search' value='" + escA(S.menuQ) + "' placeholder='Cerca una voce o una categoria…' aria-label='Cerca una voce o una categoria' autocomplete='off'>"
    + "<select id='sc-menu-cat' aria-label='Filtra per categoria'>" + opt("", "Tutte le categorie", S.menuCat) + menu.gruppi.filter(g => g.nome !== MENU_QUAD).map(g => opt(g.nome, g.nome, S.menuCat)).join("") + "</select>"
    + "<select id='sc-menu-mostra' aria-label='Filtra le voci'>" + opt("", "Tutte le voci", S.menuMostra) + opt("vendite", "Con vendite nel periodo", S.menuMostra) + opt("senza", "Senza vendite", S.menuMostra)
    + opt("assegnare", "Da assegnare (non abbinate)", S.menuMostra) + opt("manuali", "Scelte a mano", S.menuMostra) + "</select>"
    + "<button type='button' class='btn pv-mini' data-menu-azzera" + (r.attivo || S.menuOrd ? "" : " hidden") + ">Azzera</button>"
    + "<span id='sc-menu-esito' class='sm sc-menu-esito' role='status' aria-live='polite'>" + esc(menuEsito(r)) + "</span></div>";
}
function dipingiMenuTabella() {
  const t = el("sc-menu"), s = datiOra()?.dashboard;
  if (!t || !s?.menu) return;
  const aperti = new Set([...t.querySelectorAll("button[data-menu-gruppo][aria-expanded='true']")].map(x => x.dataset.menuGruppo));
  const scorrimento = t.closest(".sc-menu-scroll"), sinistra = scorrimento?.scrollLeft || 0;
  const r = menuTabella(s.menu, s.incasso);
  t.tHead.innerHTML = menuTesta();
  for (const b of [...t.tBodies]) if (b.classList.contains("sc-menu-gruppo")) b.remove();
  t.insertAdjacentHTML("beforeend", r.html);
  if (!r.attivo) for (const x of t.querySelectorAll("button[data-menu-gruppo]")) apriGruppoMenu(x, aperti.has(x.dataset.menuGruppo));
  if (scorrimento) { scorrimento.scrollLeft = sinistra; if (r.attivo || S.menuOrd) scorrimento.scrollTop = 0; }
  const esito = el("sc-menu-esito"); if (esito) esito.textContent = menuEsito(r);
  const az = t.closest(".st-riepilogo")?.querySelector("[data-menu-azzera]"); if (az) az.hidden = !(r.attivo || S.menuOrd);
}
function stMenu(menu, totale, aperte = false) {
  if (!menu) return "";
  const nd = "<span class='sc-menu-nd'>—</span>";
  const prezzi = v => v.prezzi?.map(([p, unita]) => "<span class='sc-menu-prezzo'>" + eur(p / 100)
    + (unita ? "<small>" + esc(unita === "/etto" ? "/ etto" : unita) + "</small>" : "") + "</span>").join("") || nd;
  const numeri = v => {
    const quota = v.inc != null && totale > 0 ? M.pct(v.inc / totale * 100, 1) : null;
    const importo = n => n == null ? nd : "<span class='sc-menu-euro'>" + eur(n) + "</span>";
    return "<td>" + (v.coperti == null ? nd : M.num(v.coperti)) + "</td><td>" + importo(v.inc)
      + (quota == null ? "" : "<small class='sc-menu-quota'>" + quota + "</small>") + "</td>"
      + "<td>" + importo(mediaCoperti(v.inc, v.coperti)) + "</td>";
  };
  return menu.gruppi.map(g => {
    const nome = g.voci?.length ? "<button type='button' data-menu-gruppo='" + escA(g.nome) + "' aria-expanded='" + aperte + "'>"
      + "<span class='sc-menu-freccia' aria-hidden='true'></span><span>" + esc(g.nome) + "</span></button>" : esc(g.nome);
    const righe = (g.voci || []).map(v => {
      const nota = [v.sezione !== g.nome && v.sezione, v.dettaglio].filter(Boolean).map(esc).join(" · ");
      const sposta = menu.modificabile && v.spostabile ? "<select class='sc-menu-sposta' data-menu-sposta='" + escA(v.nome) + "' aria-label='Sposta «" + escA(v.nome) + "» in un’altra categoria'>"
        + "<option value=''>" + (g.nome === "Non abbinate al menù" ? "Assegna a una categoria…" : "Sposta in…") + "</option>"
        + menu.scelta.filter(x => x !== g.nome).map(x => "<option value='" + escA(x) + "'>" + esc(x) + "</option>").join("")
        + (v.manuale ? "<option value='" + MENU_RIPRISTINA + "'>↩ Togli la scelta manuale</option>" : "") + "</select>" : "";
      return "<tr class='sc-menu-voce'" + (aperte ? "" : " hidden") + "><th scope='row'>" + esc(v.nome) + (v.manuale ? " <small class='sc-menu-manuale'>scelta a mano</small>" : "") + (nota ? "<small>" + nota + "</small>" : "") + sposta
        + "</th><td>" + prezzi(v) + "</td>" + numeri(v) + "</tr>";
    }).join("");
    return "<tbody class='sc-menu-gruppo'><tr class='sc-menu-categoria'><th scope='row'>" + nome + "</th><td>" + nd + "</td>"
      + numeri(g) + "</tr>" + righe + "</tbody>";
  }).join("");
}
function htmlDashboard(s, d) {
  const k = s.kpi, cop = k.coperti;
  const intestazioni = ["Coperti", "Fatturato", "Scontrino medio"];
  const celle = [[cop == null ? "—" : M.num(cop), cop == null ? "Dati non disponibili" : "Coperti rilevati"],
    [eur(s.incasso), "Totali di cassa"], [eurSeNoto(k.medio), d.serata ? "Fatturato ÷ coperti" : "Per conto · " + M.num(s.conti) + (s.conti === 1 ? " conto" : " conti")]];
  const turni = Array(8).fill(0);
  for (const o of s.ore) turni[Math.floor(((o.h + 18) % 24) / 3)] += o.conti;
  const hh = h => String(h % 24).padStart(2, "0");
  const ore = turni.map((n, i) => ({ lab: hh(6 + 3 * i) + "–" + hh(9 + 3 * i), n }));
  const spesa = s.spesa.n.map((n, i) => ({ n, lab: i === 0 ? "< " + s.spesa.edges[1] + " €"
    : i === s.spesa.edges.length - 1 ? s.spesa.edges[i] + "+ €" : s.spesa.edges[i] + "–" + s.spesa.edges[i + 1] + " €" }));
  const menu = s.menu, mt = menu ? menuTabella(menu, s.incasso) : null;
  return "<div class='card st-riepilogo'>" + (menu ? menuFiltri(menu, mt) : "") + (menu ? "<div class='sc-menu-scroll' tabindex='0' role='region' aria-label='Incassi per categoria e voce del menù'>" : "")
    + "<table" + (menu ? " id='sc-menu' class='sc-menu' aria-describedby='sc-menu-metodo'" : "") + " aria-label='Riepilogo del periodo'>"
    + (menu ? "<colgroup><col><col><col><col><col></colgroup>" : "")
    + "<thead>" + (menu ? menuTesta() : "<tr>" + intestazioni.map(x => "<th scope='col'>" + x + "</th>").join("") + "</tr>")
    + "</thead><tbody><tr" + (menu ? " class='sc-menu-tot'><th scope='row' colspan='2'>Totale</th>" : ">")
    + celle.map(([val, lab]) => "<td><strong>" + val + "</strong><small>" + lab + "</small></td>").join("") + "</tr></tbody>"
    + (menu ? mt.html : "") + "</table>" + (menu ? "</div><p class='sm sc-menu-indizio'>Scorri la tabella per vedere tutte le colonne →</p>" : "")
    + (menu ? "<p class='sm st-riepilogo-nota' id='sc-menu-metodo'><b>Coperti:</b> coperti registrati sui documenti, incluse le parti dei conti divisi. Le categorie e le voci possono sovrapporsi. <b>Scontrino medio:</b> fatturato ÷ coperti della riga; senza coperti non viene calcolato.</p>"
      + "<p class='sm st-riepilogo-nota'>Apri una categoria per vedere le voci e i prezzi del <a href='" + escA(menu.fonte) + "' target='_blank' rel='noopener noreferrer'>menù ufficiale Meduza</a>. Le voci non abbinate e l’eventuale scarto tra le righe e il totale di cassa restano separati.</p>"
      : d.serata ? "<p class='sm st-riepilogo-nota'>Il totale somma i coperti registrati sui documenti, incluse le parti dei conti divisi.</p>"
        : "<p class='sm st-riepilogo-nota'>I conti divisi contano una volta nella media. Il dato sui coperti include solo i conti non divisi con coperti registrati.</p>") + "</div>"
    + "<p class='note sc-dashboard-nota'" + (d.troncato ? "" : " hidden") + ">Dashboard parziale: restringi il periodo per includere tutti i documenti dell’intervallo.</p>"
    + "<div class='st-grafici'>" + stTrend(s) + stTorta(s, d) + stOre(ore) + stDistribuzione(spesa, k) + "</div>";
}

/* ---- Portate: classifica ordinabile, con ricerca */
const GET_PORTATE = { n: x => x.n, q: x => x.q, pct: x => x.pct, medio: x => x.medio, inc: x => x.inc };
function stTabPortate(s) {
  const par = piega(ST.q).split(/[^a-z0-9]+/).filter(Boolean);
  const l = ordina(s.classifica.filter(x => !par.length || par.every(w => piega(x.n).includes(w))), "portate", GET_PORTATE), m = Math.max(...s.classifica.map(x => x.q), 1);
  if (!l.length) return "<p class='sm'>Nessuna portata con queste lettere.</p>";
  return "<div class='tw'><table class='st-t'><thead><tr>" + thS("portate", "n", "Portata", true) + "<th></th>" + thS("portate", "q", "Pezzi") + thS("portate", "pct", "Nei conti") + thS("portate", "medio", "Prezzo medio") + thS("portate", "inc", "Incasso") + "</tr></thead><tbody>"
    + l.map(x => "<tr><td>" + esc(x.n) + "</td><td>" + barra(x.q, m) + "</td><td class='n'><b>" + M.num(x.q, x.q % 1 ? 1 : 0) + "</b></td><td class='n'>" + M.num(x.pct, 1) + "%</td><td class='n'>" + eur(x.medio) + "</td><td class='n'>" + eur(x.inc) + "</td></tr>").join("")
    + "</tbody></table></div>";
}
function stPortate(s) {
  if (!s.classifica.length) return "<p class='sm'>Nessuna portata nel periodo.</p>";
  return "<div class='st-bar'><input type='search' id='st-q' placeholder='Cerca una portata…' autocomplete='off' aria-label='Cerca una portata' value='" + escA(ST.q) + "'></div>"
    + "<div class='sm st-nota'>Le " + M.num(s.classifica.length) + " più ordinate. «Nei conti» = in quanti conti su cento c’è almeno una di quella portata. Coperti e varianti non sono portate. Clicca sul nome di una colonna per ordinare.</div>"
    + "<div id='st-tp'>" + stTabPortate(s) + "</div>"
    + (s.varianti.length ? "<h4>Varianti più chieste</h4><div class='st-chip'>" + s.varianti.map(v => "<span class='pill m'>" + esc(v.n) + " · " + M.num(v.q, 0) + "</span>").join(" ") + "</div>" : "");
}

/* ---- Chi prende cosa: una tabella riassuntiva ordinabile, poi per ogni gruppo le portate che lo distinguono */
function stGruppi(s, d) {
  return "<div class='pv-chips'>" + GRP_ST.map(([k, t]) => "<button type='button' class='btn pv-mini" + (ST.grp === k ? " on" : "") + "' data-st-grp='" + k + "' aria-pressed='" + (ST.grp === k ? "true" : "false") + "'>" + t + "</button>").join(" ") + "</div><div id='st-grp-c'>" + stGruppiCorpo(s, d) + "</div>";
}
function stGruppiCorpo(s, d) {
  const lista = (s.gruppi[ST.grp] || []).map(g => Object.assign({ nome: nGruppo(d, g.k) }, g));
  if (!lista.length) return "<p class='sm'>Nessun dato per questa divisione nel periodo.</p>";
  const get = { k: x => (ST.grp === "tav" ? x.k : x.nome), conti: x => x.conti, medio: x => x.medio, perCop: x => x.perCop };
  const l = ordina(lista, "gruppi", get);
  const nota = ST.grp === "tav" ? (d.serata ? " I conti divisi sono raggruppati e i loro coperti registrati si sommano." : " I conti divisi (" + M.num(s.divisi) + ") non entrano: i loro coperti non si sommano.") : "";
  return "<div class='sm st-nota'>Spesa e portate più ordinate per gruppo. Per ogni portata: incasso delle righe al netto degli sconti, quota di conti e differenza in punti rispetto alla quota complessiva." + nota + "</div>"
    + "<div class='tw'><table class='st-t'><thead><tr>" + thS("gruppi", "k", "Gruppo", true) + thS("gruppi", "conti", "Conti") + thS("gruppi", "medio", d.serata ? "Media per conto" : "Scontrino medio") + thS("gruppi", "perCop", "A persona") + "<th>Più ordinata</th></tr></thead><tbody>"
    + l.map(g => "<tr><td><b>" + esc(g.nome) + "</b></td><td class='n'>" + M.num(g.conti) + "</td><td class='n'>" + eur(g.medio) + "</td><td class='n'>" + (g.perCop != null ? eur(g.perCop) : "—") + "</td><td>" + (g.top[0] ? esc(g.top[0].n) : "—") + "</td></tr>").join("")
    + "</tbody></table></div><h4>Cosa ordina ogni gruppo</h4>"
    + l.map(g => "<div class='card st-g'><div class='st-gh'><b>" + esc(g.nome) + "</b><span class='sm'>" + M.num(g.conti) + " conti</span></div>"
      + (g.conti < 10 ? "<div class='sm'>pochi conti: le portate sotto sono indicative</div>" : "")
      + (g.top.length ? g.top.map(x => { const dl = Math.round((x.pct - x.base) * 10) / 10; return "<div class='st-r'><span class='st-n'>" + esc(x.n) + (x.inc == null ? "" : " <span class='sm'>· " + eur(x.inc) + "</span>") + "</span>" + barra(x.pct, 100) + "<span class='st-p'>" + M.num(x.pct, 0) + "%</span><span class='st-d " + (dl > 5 ? "su" : dl < -5 ? "giu" : "") + "' title='rispetto alla quota di tutti i conti (" + M.num(x.base, 0) + "%)'>" + (dl > 0 ? "+" : "") + M.num(dl, 0) + "</span></div>"; }).join("") : "<div class='sm'>nessuna portata ripetuta</div>")
      + "</div>").join("");
}

/* ---- Giorni: la settimana, e quando va di piu' ogni portata */
function stGiorni(s) {
  const g = s.settimana.giorni.map(x => Object.assign({ ord: GG_ORD.indexOf(x.wd) }, x)), mx = Math.max(...g.map(x => x.incGg), 1);
  const lg = ordina(g, "giorni", { ord: x => x.ord, incGg: x => (x.giornate ? x.incGg : null), contiGg: x => (x.giornate ? x.contiGg : null), giornate: x => x.giornate, inc: x => x.inc });
  const hmGet = { tot: x => x.tot, n: x => x.n, picco: x => (x.picco >= 0 ? x.idx[x.picco] : null) };
  for (let i = 0; i < 7; i++) hmGet["d" + i] = x => x.idx[i];
  const lp = ordina(s.settimana.piatti, "hm", hmGet);
  return "<div class='sm st-nota'>Media per giornata di cassa. Con poche settimane nel periodo un giorno ha pochi campioni: allarga il periodo in alto per numeri più solidi.</div>"
    + "<div class='tw'><table class='st-t'><thead><tr>" + thS("giorni", "ord", "Giorno", true) + "<th></th>" + thS("giorni", "incGg", "Incasso medio") + thS("giorni", "contiGg", "Conti medi") + thS("giorni", "giornate", "Giornate") + thS("giorni", "inc", "Incasso totale") + "</tr></thead><tbody>"
    + lg.map(x => "<tr><td>" + GIORNI[x.wd] + "</td><td>" + barra(x.incGg, mx) + "</td><td class='n'><b>" + (x.giornate ? eur(x.incGg) : "—") + "</b></td><td class='n'>" + (x.giornate ? M.num(x.contiGg, 0) : "—") + "</td><td class='n'>" + x.giornate + "</td><td class='n'>" + eur(x.inc) + "</td></tr>").join("")
    + "</tbody></table></div><h4>Quando va di più ogni portata</h4>"
    + "<div class='sm st-nota'>Indice: 1,0 = quel giorno la portata pesa quanto di solito sul totale delle portate vendute. <b>1,5</b> = una volta e mezza il normale. Cerchiato il giorno di picco; ordina per un giorno per vedere cosa “ha” quel giorno.</div>"
    + "<div class='tw'><table class='st-t st-hm'><thead><tr>" + thS("hm", "n", "Portata", true) + thS("hm", "tot", "Pezzi") + GG_ORD.map(i => thS("hm", "d" + i, CORTI[i])).join("") + thS("hm", "picco", "Picco") + "</tr></thead><tbody>"
    + lp.map(p => "<tr><td>" + esc(p.n) + "</td><td class='n'>" + M.num(p.tot, 0) + "</td>" + GG_ORD.map(i => { const v = p.idx[i]; const cl = v == null ? "" : v >= 1.4 ? "alto" : v >= 1.15 ? "medio" : v <= 0.6 ? "basso" : ""; return "<td class='n " + cl + (i === p.picco ? " pk" : "") + "'>" + (v == null ? "—" : M.num(v, 2)) + "</td>"; }).join("")
      + "<td class='n'><b>" + (p.picco >= 0 ? CORTI[p.picco] : "—") + "</b></td></tr>").join("")
    + "</tbody></table></div>";
}

/* ---- Abbinamenti: coppie nello stesso conto */
const INFO_COPPIE = "<b>Come leggere questa tabella.</b> Ogni riga è una coppia di portate che compaiono <b>nello stesso conto</b> (fra le 40 più ordinate).<ul>"
  + "<li><b>Insieme</b> e <b>% dei conti</b>: quante volte la coppia è uscita e in quanti conti su cento. È la lettura <b>«più frequenti»</b>: premia le portate che si vendono tanto, quindi in cima ci finiscono spesso coppie ovvie (due pizze base, una bibita e un coperto).</li>"
  + "<li><b>Quanto più del caso</b>: quante volte più spesso di quanto capiterebbe a caso. ×2 = escono insieme il doppio di quanto ci si aspetterebbe dato quanto sono vendute singolarmente; vicino a ×1 stanno insieme solo perché sono entrambe molto ordinate. È la lettura <b>«più legate»</b>: mostra gli abbinamenti veri, anche fra portate meno vendute.</li></ul>"
  + "Clicca sul nome di una colonna per passare dall’una all’altra lettura. Ordinando per «Quanto più del caso» si vedono solo le coppie viste almeno <b>5 volte</b>: con due o tre il numero è una coincidenza.";
/* L'ordine per frequenza e' quello di partenza; il pulsante serve a tornarci dopo aver ordinato altrove */
const perFrequenza = () => ordDi("coppie").k === "q" && ordDi("coppie").dir < 0;
function stInsieme(s) {
  return "<div class='pv-chips st-cop-bar'><button type='button' id='st-freq' class='btn pv-mini" + (perFrequenza() ? " on" : "") + "' data-st-cop='frequenti' aria-pressed='" + (perFrequenza() ? "true" : "false") + "' title='Ordina per numero di conti in cui le due portate stanno insieme'>Più frequenti</button>"
    + "<button type='button' class='st-i" + (ST.info ? " on" : "") + "' data-st='info' aria-expanded='" + (ST.info ? "true" : "false") + "' aria-controls='st-info' aria-label='Che differenza c’è fra più frequenti e più legate?' title='Che differenza c’è fra più frequenti e più legate?'>i</button></div>"
    + "<div id='st-info' class='st-info' role='note'" + (ST.info ? "" : " hidden") + ">" + INFO_COPPIE + "</div>"
    + "<div id='st-cop-c'>" + stInsiemeCorpo(s) + "</div>";
}
function stInsiemeCorpo(s) {
  if (!s.insieme.length) return "<p class='sm'>Servono più conti per trovare portate che escono insieme.</p>";
  const get = { n: x => x.a + " + " + x.b, q: x => x.n, quota: x => x.n / s.conti, lift: x => x.lift };
  const o = ordDi("coppie"), perLift = o.k === "lift";
  /* per «quanto più del caso» servono almeno 5 conti insieme: con due o tre il numero e' una coincidenza */
  const base = perLift ? s.insieme.filter(x => x.n >= 5) : s.insieme;
  const l = ordina(base, "coppie", Object.assign({}, get, { n: get.n }));
  const vis = l.slice(0, ST.nCop);
  return "<div class='sm st-nota'>Coppie di portate nello stesso conto, ordinate per «" + ({ n: "Portate", q: "Insieme", quota: "% dei conti", lift: "Quanto più del caso" }[o.k] || "Insieme") + "»."
    + (perLift ? " Solo le coppie viste almeno 5 volte." : "") + " Clicca sul nome di una colonna per cambiare l’ordine.</div>"
    + (vis.length ? "<div class='tw'><table class='st-t'><thead><tr>" + thS("coppie", "n", "Portate", true) + thS("coppie", "q", "Insieme") + thS("coppie", "quota", "% dei conti") + thS("coppie", "lift", "Quanto più del caso") + "</tr></thead><tbody>"
      + vis.map(x => "<tr><td>" + esc(x.a) + " + " + esc(x.b) + "</td><td class='n'>" + M.num(x.n) + " conti</td><td class='n'>" + M.num(x.n / s.conti * 100, 1) + "%</td><td class='n'><b>×" + M.num(x.lift, 1) + "</b></td></tr>").join("")
      + "</tbody></table></div>" + (l.length > vis.length ? "<button type='button' class='btn pv-mini ft-altre' data-st='altre'>Mostra altre (ne restano " + M.num(l.length - vis.length) + ")</button>" : "")
      : "<p class='sm'>Nessuna coppia abbastanza frequente.</p>");
}

/* LA FINESTRA SI AGGIORNA A PEZZI (Walter, 05/11): il guscio (titolo, interruttore acqua, schede, area dei numeri) si costruisce UNA volta; ogni clic cambia solo
   quello che cambia: il pulsante acceso/spento, la vista sotto, le note. Mentre arrivano numeri nuovi (acqua, periodo) restano in vista quelli di prima, un po'
   sbiaditi, e al loro posto subentrano appena pronti: niente lampo di caricamento, niente finestra rifatta, la posizione di scorrimento non si perde. */
function guscioStats() {
  let ov = el("st-ov");
  if (ov) return ov;
  ov = document.createElement("div"); ov.id = "st-ov"; ov.className = "sa-ov"; document.body.appendChild(ov);
  /* la barra del periodo resta sopra la finestra e si usa: il pannello parte sotto il suo bordo (stessa regola della scheda articolo) */
  const barraP = document.getElementById("mdz-barra");
  document.documentElement.style.setProperty("--sa-top", (barraP ? Math.max(0, Math.round(barraP.getBoundingClientRect().bottom)) : 0) + "px");
  // Il periodo resta utilizzabile, ma il menu e la pagina sotto il pannello no.
  ST.sfondo = document.querySelector("#sc-root")?.closest(".app");
  ST.sfondoInerte = ST.sfondo?.hasAttribute("inert");
  if (ST.sfondo) ST.sfondo.setAttribute("inert", "");
  ST.overflowPrima = document.body.style.overflow;
  ST.schedaPrima = document.documentElement.classList.contains("mdz-scheda");
  document.documentElement.classList.add("mdz-scheda"); document.body.style.overflow = "hidden";
  ov.innerHTML = "<div class='sa-pan st-pan' role='dialog' aria-labelledby='st-titolo'>"
    + "<div class='st-top'><div><span class='st-sopratitolo'>Registro di cassa</span><h3 id='st-titolo'>Statistiche</h3><div class='sm' id='st-sub' role='status'></div></div>"
    + "<div class='st-az'><button type='button' id='st-acq' class='btn pv-mini st-acq' data-st='acqua' aria-label='Escludi acqua dalle statistiche' title='Esclude l’acqua dalle statistiche, non dal registro'></button>"
    + "<button type='button' class='btn pv-mini' data-st='chiudi' aria-label='Chiudi' title='Chiudi (Esc)'>✕</button></div></div>"
    + "<div class='st-corpo' id='st-corpo'><div class='pv-chips st-sez' id='st-tabs' hidden>" + SEZ_ST.map(([k, t]) => "<button type='button' class='btn pv-mini' data-st-sez='" + k + "' aria-pressed='false'>" + t + "</button>").join(" ") + "</div>"
    + "<div id='st-avvisi'></div><div id='st-vista'></div></div></div>";
  return ov;
}
/* acceso/spento: un pulsante cambia colore e stato senza che altro si muova */
const acceso = (b, on) => { b.classList.toggle("on", !!on); b.setAttribute("aria-pressed", on ? "true" : "false"); };
function dipingiStats() {
  if (!ST.aperto) {
    const v = el("st-ov");
    if (v) {
      v.remove();
      if (!ST.schedaPrima) document.documentElement.classList.remove("mdz-scheda");
      document.body.style.overflow = ST.overflowPrima;
      if (!ST.sfondoInerte) ST.sfondo?.removeAttribute("inert");
      ST.sfondo = null;
    }
    return;
  }
  guscioStats();
  const d = ST.dati, iv = intervallo(), pronto = !!(d && d.stats && d.stats.conti);
  /* testata: periodo e conteggi; l'interruttore dell'acqua */
  const sub = pronto && !ST.caricando ? M.num(d.stats.conti) + (d.stats.conti === 1 ? " conto · " : " conti · ")
    + M.num(d.stats.scontrini) + (d.stats.scontrini === 1 ? " documento" : " documenti") : "";
  el("st-sub").innerHTML = (iv ? "dal " + M.dIT(iv.da) + " al " + M.dIT(iv.a) : "tutto l’archivio") + (sub ? " · " + sub : "") + (ST.caricando ? " · <span class='st-agg'>aggiorno…</span>" : "");
  const acq = el("st-acq"); acceso(acq, ST.senza); acq.textContent = "Escludi acqua";
  /* schede */
  const tabs = el("st-tabs"); tabs.hidden = !pronto;
  tabs.querySelectorAll("[data-st-sez]").forEach(b => acceso(b, b.dataset.stSez === ST.sez));
  /* numeri di prima ancora in vista mentre ne arrivano di nuovi */
  const vista = el("st-vista");
  vista.classList.toggle("st-carica", !!(ST.caricando && d));
  vista.setAttribute("aria-busy", String(ST.caricando));
  vista.inert = ST.caricando;
  if (ST.caricando && d) return;
  const s = pronto ? d.stats : null;
  el("st-avvisi").innerHTML = s ? (s.senzaAcqua && s.esclusi.length ? "<div class='note'>Acqua esclusa da portate, giorni, gruppi e abbinamenti: " + s.esclusi.map(x => esc(x.n) + " (" + M.num(x.q, 0) + ")").join(", ") + ". Tolti anche i <b>" + eur(s.valoreAcqua) + "</b> d’acqua dall’incasso e dai conti qui sopra" + (s.scontriniTotali > s.scontrini ? " (" + M.num(s.scontriniTotali - s.scontrini) + " scontrini di sola acqua non contano più)" : "") + ".</div>" : "")
    + (d.troncato ? "<div class='note'>Statistiche parziali: il periodo supera il limite di consultazione. Restringilo per includere tutti i documenti dell’intervallo.</div>" : "") : "";
  if (ST.errore) vista.innerHTML = "<p>⚠️ Le statistiche non si sono caricate: " + esc(ST.errore) + " <button type='button' class='btn pv-mini' data-st='riprova'>Riprova</button></p>";
  else if (!d) vista.innerHTML = "<div style='padding:30px'><div class='spinner' role='status' aria-label='Calcolo le statistiche'></div></div>";
  else if (d.schema_ok === false) vista.innerHTML = "<p>Le statistiche di cassa non sono disponibili in questo ambiente.</p>";
  else if (!pronto) vista.innerHTML = "<p>" + (d.stats?.scontriniTotali && ST.senza ? "Nessun conto dopo aver escluso l’acqua. L’elenco del Registro di cassa non cambia." : "Nessuno scontrino nel periodo selezionato.") + "</p>";
  else vista.innerHTML = ({ portate: () => stPortate(s), gruppi: () => stGruppi(s, d), giorni: () => stGiorni(s), insieme: () => stInsieme(s) }[ST.sez])();
}
function chiudiStats() {
  if (!ST.aperto) return;
  ST.aperto = false; dipingiStats();
  document.querySelector("#sc-root [data-st='apri']")?.focus({ preventScroll: true });
}
function apriStats() {
  if (ST.aperto) return;
  ST.aperto = true; ST.sez = "portate";
  caricaStats(false); dipingiStats();
  el("st-ov").querySelector("[data-st='chiudi']").focus({ preventScroll: true });
}
/* la pagina si e' rifatta (cambio di periodo dalla barra): se la finestra e' aperta si rileggono i numeri del periodo nuovo */
function riallineaStats() { if (ST.aperto) { caricaStats(false); dipingiStats(); } }
window.MEDUZA_RICERCHE.scontrini = () => { S.q = ""; S.punto = null; ST.q = ""; chiudiStats(); };

document.addEventListener("click", e => {
  const t = e.target.closest && e.target.closest("[data-st],[data-st-sez],[data-st-grp],[data-st-ord],[data-st-cop]");
  if (t) {
    if (t.dataset.stSez) {
      ST.sez = t.dataset.stSez; dipingiStats();
      if (el("st-ov")) el("st-ov").scrollTop = 0;
      return;
    }
    if (t.dataset.stGrp) { ST.grp = t.dataset.stGrp; t.parentNode.querySelectorAll("[data-st-grp]").forEach(b => acceso(b, b === t)); const c = el("st-grp-c"); if (c && ST.dati) c.innerHTML = stGruppiCorpo(ST.dati.stats, ST.dati); return; }
    if (t.dataset.stOrd) {
      const [tab, k] = t.dataset.stOrd.split("|"), o = ordDi(tab);
      ST.ord[tab] = o.k === k ? { k, dir: -o.dir } : { k, dir: (k === "n" || k === "k" || k === "ord") ? 1 : -1 };
      dipingiStats();
      el("st-vista").querySelector("[data-st-ord='" + t.dataset.stOrd + "']")?.focus({ preventScroll: true });
      return;
    }
    if (t.dataset.stCop) {
      /* «Più frequenti»: ordina per numero di conti insieme; si accende e la tabella cambia, senza rifare il resto */
      ST.ord.coppie = { k: "q", dir: -1 }; ST.nCop = 25;
      acceso(t, true);
      const c = el("st-cop-c"); if (c && ST.dati) c.innerHTML = stInsiemeCorpo(ST.dati.stats);
      return;
    }
    const a = t.dataset.st;
    if (a === "chiudi") return chiudiStats();
    if (a === "riprova") return caricaStats(true);
    if (a === "apri") return apriStats();
    if (a === "info") {
      /* la i apre e chiude la spiegazione sul posto */
      ST.info = !ST.info;
      t.classList.toggle("on", ST.info); t.setAttribute("aria-expanded", ST.info ? "true" : "false");
      const b = el("st-info"); if (b) b.hidden = !ST.info;
      return;
    }
    if (a === "altre") { ST.nCop += 25; return dipingiStats(); }
    if (a === "acqua") { ST.senza = !ST.senza; return caricaStats(false); }
    return;
  }
});
document.addEventListener("input", e => {
  if (e.target.id !== "st-q") return;
  ST.q = e.target.value;
  const box = el("st-tp");
  if (box && ST.dati) box.innerHTML = stTabPortate(ST.dati.stats);
});
document.addEventListener("keydown", e => {
  if (!ST.aperto || e.key !== "Escape" || e.defaultPrevented) return;
  e.preventDefault(); e.stopPropagation();
  chiudiStats();
});

/* Performance camerieri: solo aggregati, con lo stesso periodo del Registro. */
const CAM_METRICHE = {
  inc: ["Fatturato", eur], conti: ["Conti", n => M.num(n)], coperti: ["Coperti rilevati", n => M.num(n)],
  medio: ["Scontrino medio", eur], perCop: ["Spesa a persona", eur], durata: ["Tempo al tavolo", minTxt],
};
const CAM_COLONNE = { nome: ["Cameriere"], ...CAM_METRICHE, documenti: ["Documenti", n => M.num(n)], giornate: ["Giornate con conti", n => M.num(n)] };
const CAM = { metrica: "inc", ord: "inc", dir: -1, chiave: null, pronto: null, dati: null, richiesta: null, periodo: null, errore: false };
const camRoot = () => document.querySelector("#s-camerieri.on #sc-camerieri");
const camPeriodo = iv => iv ? "Dal " + M.dIT(iv.da) + " al " + M.dIT(iv.a) : "Tutto l’archivio";
function camStato(root) {
  const stato = root.querySelector("[role=status]");
  const testo = CAM.dati ? camPeriodo(CAM.periodo) + (CAM.richiesta ? " · Aggiornamento in corso…" : CAM.errore ? " · Aggiornamento non riuscito. Restano i dati precedenti." : "")
    : CAM.errore ? "Dati non caricati." : "Caricamento delle statistiche…";
  if (stato.textContent !== testo) stato.textContent = testo;
  root.querySelector("[data-cam-riprova]").hidden = !CAM.errore;
  root.querySelector(".cam-corpo").setAttribute("aria-busy", String(!!CAM.richiesta));
}
function caricaCamerieri(forza = false) {
  const iv = intervallo(), k = chiaveIv(iv), root = camRoot();
  if (CAM.richiesta && CAM.chiave === k) return;
  CAM.chiave = k; CAM.errore = false;
  if (!forza && CAM.dati && CAM.pronto === k) { CAM.richiesta = null; if (root) camStato(root); return; }
  const richiesta = CAM.richiesta = {};
  const precedenti = CAM.dati;
  if (root) camStato(root);
  api("camerieri=1" + (iv ? "&da=" + iv.da + "&a=" + iv.a : "")).then(j => {
    if (CAM.richiesta !== richiesta) return;
    if (!Array.isArray(j.camerieri) && j.schema_ok !== false) throw Error("Statistiche non disponibili");
    CAM.dati = j; CAM.pronto = k; CAM.periodo = iv;
  }).catch(() => { if (CAM.richiesta === richiesta) CAM.errore = true; }).finally(() => {
    if (CAM.richiesta !== richiesta) return;
    CAM.richiesta = null;
    const r = camRoot(); if (r) { if (CAM.dati === precedenti) camStato(r); else dipingiCamerieri(r); }
  });
}
function aggiornaCamerieri(soloPeriodo) {
  if (!camRoot() || (!soloPeriodo && CAM.chiave === chiaveIv(intervallo()))) return false;
  caricaCamerieri(); return true;
}
const camNome = (d, g) => g.id == null ? "Non attribuito" : nomi(d, "operatore", g.id, "Cameriere");
function camTorta(l, totale) {
  const assegnati = l.filter(x => x.id != null).sort((a,b) => b.conti - a.conti);
  const voci = assegnati.slice(0, 4).map(x => [x.nome, x.conti]);
  if (assegnati.length > 4) voci.push(["Altri camerieri", assegnati.slice(4).reduce((s,x) => s + x.conti, 0)]);
  const nd = l.find(x => x.id == null);
  if (nd) voci.push([nd.nome, nd.conti]);
  let fine = 0;
  const colori = voci.map(([nome, n], i) => {
    const prima = fine; fine += n;
    return (nome === "Non attribuito" ? "#8193ad" : ST_COLORI[i]) + " " + prima / totale * 100 + "% " + fine / totale * 100 + "%";
  });
  return "<figure class='card st-grafico st-fasce'>" + stTesta("fascia", "Distribuzione dei conti", "Quota di conti per cameriere.")
    + "<div class='st-torta-corpo'><div class='st-torta' aria-hidden='true'><div class='st-torta-anello' style='background:conic-gradient(" + colori.join(",") + ")'><span><b>" + M.num(totale) + "</b><small>conti</small></span></div></div>"
    + "<ul class='st-legenda' aria-label='Quota e numero di conti'>" + voci.map(([nome,n],i) => "<li><i aria-hidden='true' style='background:" + colori[i].split(" ")[0]
      + "'></i><span>" + esc(nome) + "</span><b>" + M.num(n) + "</b><small>" + M.pct(100 * n / totale, 1) + "</small></li>").join("") + "</ul></div></figure>";
}
function camBarre(l) {
  const k = CAM.metrica, [lab, fmt] = CAM_METRICHE[k];
  const voci = l.filter(x => x.id != null && x[k] != null).sort((a,b) => b[k] - a[k] || a.nome.localeCompare(b.nome, "it"));
  const visibili = voci.slice(0, 8);
  const min = Math.min(0, ...visibili.map(x => x[k])), max = Math.max(0, ...visibili.map(x => x[k]));
  const amp = max - min || 1, zero = -min / amp * 100;
  return "<figure class='card st-grafico cam-confronto'>" + stTesta("spesa", "Confronto per cameriere", "Seleziona la metrica da confrontare.")
    + "<div class='st-metriche' role='group' aria-label='Metrica del confronto'>" + Object.entries(CAM_METRICHE).map(([id,[nome]]) => "<button type='button' data-cam-metrica='" + id + "' aria-pressed='" + (id === k) + "'>" + nome + "</button>").join("") + "</div>"
    + (visibili.length ? "<ul class='cam-barre' aria-label='" + lab + " per cameriere'>" + visibili.map(x => "<li><span>" + esc(x.nome) + "</span><b>" + fmt(x[k])
      + "</b><span class='cam-traccia' aria-hidden='true' style='--zero:" + zero + "%'><i" + (x[k] < 0 ? " class='neg'" : "") + " style='left:" + (Math.min(0,x[k]) - min) / amp * 100 + "%;width:" + Math.abs(x[k]) / amp * 100 + "%'></i></span></li>").join("") + "</ul>"
      : "<p class='st-dato-assente'>Nessun dato attribuito per questa metrica.</p>")
    + (voci.length > 8 ? "<p class='sm st-nota'>Primi 8 · Tutti i valori sono nella tabella.</p>" : "") + "</figure>";
}
function camTabella(l) {
  const k = CAM.ord;
  const ordinate = l.slice().sort((a,b) => {
    if ((a.id == null) !== (b.id == null)) return a.id == null ? 1 : -1;
    if (a[k] == null || b[k] == null) return a[k] == null ? (b[k] == null ? 0 : 1) : -1;
    return CAM.dir * (k === "nome" ? a.nome.localeCompare(b.nome, "it") : a[k] - b[k]) || a.nome.localeCompare(b.nome, "it");
  });
  return "<div class='card cam-tabella'><h3 id='cam-tab-titolo'>Confronto completo</h3><div class='tw' tabindex='0' role='region' aria-labelledby='cam-tab-titolo'><table class='st-t'><thead><tr>"
    + Object.entries(CAM_COLONNE).map(([id,[lab]]) => "<th scope='col' class='" + (id === "nome" ? "" : "n") + "' aria-sort='" + (id === k ? CAM.dir < 0 ? "descending" : "ascending" : "none") + "'><button type='button' class='ft-th' data-cam-ord='" + id + "'>" + lab + (id === k ? CAM.dir < 0 ? " ↓" : " ↑" : "") + "</button></th>").join("") + "</tr></thead><tbody>"
    + ordinate.map(x => "<tr><th scope='row'>" + esc(x.nome) + "</th>" + Object.entries(CAM_COLONNE).slice(1).map(([id,[,fmt]]) => "<td class='n'>" + (x[id] == null ? "—" : fmt(x[id]))
      + (id === "durata" ? "<small>" + M.num(x.campioniDurata) + (x.campioniDurata === 1 ? " rilevazione" : " rilevazioni") + "</small>" : "") + "</td>").join("") + "</tr>").join("") + "</tbody></table></div></div>";
}
function dipingiCamerieri(root) {
  camStato(root);
  const box = root.querySelector(".cam-corpo"), d = CAM.dati;
  if (!d) return;
  const l = (d.camerieri || []).map(g => ({ ...g, nome: camNome(d,g) }));
  if (!l.length) { box.innerHTML = "<p class='card'>" + (d.schema_ok === false ? "Dati di cassa non disponibili." : "Nessun conto nel periodo selezionato.") + "</p>"; return; }
  const somma = (lista, k) => lista.reduce((tot,x) => tot + (x[k] || 0), 0);
  const assegnati = l.filter(x => x.id != null), conti = somma(l,"conti"), attribuiti = somma(assegnati,"conti"), inc = somma(assegnati,"inc");
  const riepilogo = [["Camerieri rilevati", M.num(assegnati.length)], ["Conti attribuiti", M.num(attribuiti)], ["Fatturato attribuito", eur(inc)], ["Copertura attribuzione", M.pct(attribuiti / conti * 100, 1)]];
  box.innerHTML = "<dl class='cam-kpi'>" + riepilogo.map(([lab,val]) => "<div class='card'><dt>" + lab + "</dt><dd>" + val + "</dd></div>").join("") + "</dl>"
    + (d.troncato ? "<p class='note'>Statistiche parziali: restringi il periodo per includere tutti i documenti.</p>" : "")
    + "<div class='st-grafici cam-grafici'>" + camTorta(l,conti) + camBarre(l) + "</div>" + camTabella(l)
    + "<p class='sm cam-nota'>L’attribuzione usa il cameriere del tavolo registrato in cassa, non chi batte il conto. Per i conti divisi l’importo si somma e il conto vale una volta; coperti e durata non entrano nelle medie. La durata si mostra da 3 rilevazioni. Le giornate indicano attività rilevata, non turni o ore lavorate.</p>";
}
V.camerieri = () => ({ html: "<div id='sc-camerieri' class='sc-dashboard'><div class='cam-stato'><p class='sm sc-aggiornamento' role='status'></p><button type='button' class='btn pv-mini' data-cam-riprova hidden>Riprova</button></div><div class='cam-corpo'></div></div>", after() {
  const root = camRoot(); if (!root) return;
  root.addEventListener("click", e => {
    const b = e.target.closest?.("[data-cam-metrica],[data-cam-ord],[data-cam-riprova]"); if (!b) return;
    if (b.hasAttribute("data-cam-riprova")) return caricaCamerieri(true);
    const m = b.dataset.camMetrica, k = b.dataset.camOrd;
    if (Object.hasOwn(CAM_METRICHE, m)) CAM.metrica = m;
    else if (Object.hasOwn(CAM_COLONNE, k)) { CAM.dir = CAM.ord === k ? -CAM.dir : k === "nome" ? 1 : -1; CAM.ord = k; }
    else return;
    dipingiCamerieri(root);
    root.querySelector(m ? "[data-cam-metrica='" + m + "']" : "[data-cam-ord='" + k + "']")?.focus({ preventScroll: true });
  });
  caricaCamerieri(); dipingiCamerieri(root);
} });
/* Centri di ricavo: stessi documenti del Registro, solo aggregati. */
const CR = { richiesta: null, chiave: null, dati: null, periodo: null, errore: false };
const centriRoot = () => document.querySelector("#s-centri-ricavo.on #sc-centri-ricavo");
function statoCentri(root) {
  const testo = CR.dati ? camPeriodo(CR.periodo) + " · Serate 19:30–03:00"
    + (CR.richiesta ? " · Aggiornamento in corso…" : CR.errore ? " · Aggiornamento non riuscito. Restano i dati del periodo indicato." : "")
    : CR.errore ? "Ricavi non caricati." : "Caricamento dei ricavi…";
  const stato = root.querySelector("[role=status]");
  if (stato.textContent !== testo) stato.textContent = testo;
  root.querySelector("[data-cr-riprova]").hidden = !CR.errore;
  root.querySelector(".cr-corpo").setAttribute("aria-busy", String(!!CR.richiesta));
}
function disegnaCentri(root) {
  statoCentri(root);
  const box = root.querySelector(".cr-corpo"), d = CR.dati;
  if (!d) return;
  if (d.schema_ok === false || !d.documenti) {
    box.innerHTML = "<p class='card'>" + (d.schema_ok === false ? "Dati di cassa non disponibili." : "Nessun documento di cassa nel periodo selezionato.") + "</p>";
    return;
  }
  const { totale, attribuiti, nonAttribuiti, quadratura, centri } = d.ricavi;
  const aperti = new Set([...box.querySelectorAll("details[open][data-cr-centro]")].map(e => e.dataset.crCentro));
  const focus = box.contains(document.activeElement) ? document.activeElement.closest("[data-cr-centro]")?.dataset.crCentro : null;
  const quota = inc => totale > 0 ? M.pct(inc / totale * 100, 1) : "—";
  const contaCategorie = n => M.num(n) + (n === 1 ? " categoria" : " categorie");
  const non = centri.find(c => c.id === "non-attribuito");
  const ordinati = centri.filter(c => c !== non).sort((a, b) => b.inc - a.inc || a.nome.localeCompare(b.nome, "it"));
  const scheda = c => {
    const id = escA(c.id), nome = esc(c.nome), inc = eur(c.inc), pct = quota(c.inc);
    const corpo = c.categorie.length ? "<table class='st-t' aria-label='Categorie: " + escA(c.nome) + "'><thead><tr><th scope='col'>Categoria</th><th scope='col' class='n'>Ricavi</th></tr></thead><tbody>"
      + c.categorie.slice().sort((a, b) => b.inc - a.inc || a.nome.localeCompare(b.nome, "it")).map(x => "<tr><th scope='row'>" + esc(x.nome) + "</th><td class='n'>" + eur(x.inc) + "</td></tr>").join("") + "</tbody></table>"
      : "<p class='sm cr-vuoto'>Nessuna categoria con dati nel periodo.</p>";
    const barra = totale > 0 ? "<span class='st-traccia cr-traccia' aria-hidden='true'><i style='width:" + Math.min(100, Math.max(0, c.inc / totale * 100)).toFixed(1) + "%'></i></span>" : "";
    return "<details class='card cr-centro' data-cr-centro='" + id + "'" + (aperti.has(c.id) ? " open" : "") + "><summary>"
      + "<span class='cr-nome'><b>" + nome + "</b><small>" + contaCategorie(c.categorie.length) + "</small></span>"
      + "<span class='cr-importo'><b>" + inc + "</b><small>" + (pct === "—" ? "Quota non calcolabile" : pct + " del totale") + "</small></span>" + barra + "</summary>" + corpo + "</details>";
  };
  const metriche = [["Totale di cassa", eur(totale)], ["Ricavi attribuiti", eur(attribuiti)], ["Non attribuiti", eur(nonAttribuiti)]];
  box.innerHTML = (d.troncato ? "<p class='note'>Riepilogo parziale: restringi il periodo per includere tutti i documenti.</p>" : "")
    + "<dl class='cam-kpi cr-kpi'>" + metriche.map(([lab, val]) => "<div class='card'><dt>" + lab + "</dt><dd>" + val + "</dd></div>").join("") + "</dl>"
    + "<div class='cr-centri' aria-label='Ricavi per reparto'>" + ordinati.map(scheda).join("") + "</div>"
    + ((non?.categorie.length || quadratura) ? "<div class='cr-verifica'><h3>Da verificare</h3>"
      + (non?.categorie.length ? scheda(non) : "")
      + (quadratura ? "<p class='note'>Differenza di quadratura: <b>" + eur(quadratura) + "</b>. È lo scarto fra testate e righe dei documenti, non assegnato a un centro.</p>" : "") + "</div>" : "")
    + "<p class='sm cr-metodo'>Importi di conti e scontrini ZMenu, al netto degli sconti registrati sulle righe. Sala comprende solo gli addebiti di coperto. I supplementi generici restano nei «Ricavi comuni»; le voci senza attribuzione non vengono ripartite.</p>";
  if (focus) [...box.querySelectorAll("[data-cr-centro]")].find(e => e.dataset.crCentro === focus)?.querySelector("summary").focus({ preventScroll: true });
}
function caricaCentri() {
  const iv = intervallo(), k = chiaveIv(iv);
  if (CR.richiesta && CR.chiave === k) return;
  CR.chiave = k; CR.errore = false;
  const richiesta = CR.richiesta = {};
  const root = centriRoot(); if (root) statoCentri(root);
  api("centri_ricavo=1" + (iv ? "&da=" + iv.da + "&a=" + iv.a : "")).then(j => {
    if (CR.richiesta !== richiesta) return;
    if (j.schema_ok !== false && !Array.isArray(j.ricavi?.centri)) throw Error("Ricavi non disponibili");
    CR.dati = j; CR.periodo = iv;
  }).catch(() => { if (CR.richiesta === richiesta) CR.errore = true; }).finally(() => {
    if (CR.richiesta !== richiesta) return;
    CR.richiesta = null;
    const r = centriRoot(); if (r) CR.errore ? statoCentri(r) : disegnaCentri(r);
  });
}
function aggiornaCentri(soloPeriodo) {
  if (!centriRoot() || (!soloPeriodo && CR.chiave === chiaveIv(intervallo()))) return false;
  caricaCentri(); return true;
}
V["centri-ricavo"] = () => ({ html: "<div id='sc-centri-ricavo' class='sc-dashboard'><div class='cam-stato'><p class='sm sc-aggiornamento' role='status'></p>"
  + "<button type='button' class='btn pv-mini cr-registro'>Apri il Registro di cassa</button>"
  + "<button type='button' class='btn pv-mini' data-cr-riprova hidden>Riprova</button></div><div class='cr-corpo'></div><div class='cr-feste-host'></div></div>", after() {
    const root = centriRoot(); if (!root) return;
    root.querySelector(".cr-registro").addEventListener("click", () => window.MEDUZA_NAV("scontrini"));
    root.querySelector("[data-cr-riprova]").addEventListener("click", caricaCentri);
    disegnaCentri(root); caricaCentri();
    window.MEDUZA_FESTE_RICAVI?.monta(root.querySelector(".cr-feste-host"));
  } });
window.MEDUZA_SCONTRINI = { carica, aggiornaPeriodo, aggiornaCamerieri, aggiornaCentri, fine: () => LIMITI.ultimo, _limiti: LIMITI, _stato: S, _quantita: quantita, _riepilogo: riepilogo, _intervallo: intervallo, _stats: ST, apriStats };
})();
