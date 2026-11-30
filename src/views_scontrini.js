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
 * alla data contabile della cassa (`bookkeeping_date`), non al giorno di calendario; sull'elenco gli scontrini dopo mezzanotte portano la giornata della serata (nessuna scritta in più: si vede solo la data della serata, es. «mer 25/11»); cercando il 26 si vedono quelli battuti a inizio 27, cercando il solo 27 non si vede nulla di quella serata.
 *
 * COSA STA SULLA CARTA E COSA FUORI. Sulla carta quello che c'e' su uno scontrino vero: il locale, il numero, la data e l'ora, il tavolo e i
 * coperti, le righe (con le varianti sotto il piatto e gli sconti sotto la riga), il totale e l'IVA per aliquota. Fuori, nel modo classico
 * (elenco etichetta-valore): chi l'ha battuto, la cassa, pranzo o cena, il servizio, quando e' stato aperto il tavolo, la durata, i tempi di comanda,
 * il numero interno e la QUADRATURA (la somma delle righe contro il totale della cassa), piu' le altre parti se il conto e' stato diviso.
 *
 * IL CONTO DIVISO. In ZMenu un conto diviso in tre e' tre scontrini veri, uno per persona, con la stessa riga in quota (1/3 di ogni piatto):
 * si leggono come scontrini separati e si dice quale parte sono («parte 2 di 3»). I totali delle parti SI SOMMANO (ognuna e' la sua quota: 19 + 19 + 19
 * = il conto di 57); i COPERTI invece no, e per questo non c'e' un totale dei coperti: nelle parti di uno stesso conto a volte sono uguali, a volte
 * diversi (2/1/1/1/1/1), e non ho verificato quale sia la regola della cassa. Meglio nessun numero che un numero che potrebbe essere sbagliato.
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
  srv: { dati: null, chiave: "", errore: null, caricando: false },
  det: new Map(),                 // id scontrino -> { dati, errore, caricando }
  sel: null,                      // l'id dello scontrino aperto
  q: "", fascia: "", servizio: "", sala: "", cam: "", doc: "",
  ord: { k: "d", dir: -1 }, mostra: PAGINA,
  aperto: false,                  // sul telefono lo scontrino si apre sopra la pagina
};
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.scontrini = () => { S.q = ""; };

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
      if (el("sc-root") && M.setFineSezione && window.MEDUZA_RENDER && !M.getCustom()) { M.setFineSezione(j.ultimo); window.MEDUZA_RENDER(); }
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
  if (!forza && R.dati && R.chiave === k) return;
  /* un periodo diverso = un altro elenco: quello di prima non si lascia in vista mentre arriva il nuovo (sembrerebbe quello giusto) */
  if (R.chiave !== k) R.dati = null;
  const richiesta = R.richiesta = {};
  R.caricando = true; R.errore = null; R.chiave = k;
  dipingiTutto();
  api(iv ? "da=" + iv.da + "&a=" + iv.a : "").then(j => {
    if (R.richiesta !== richiesta) return;      // anche tornando al periodo precedente, questa risposta è vecchia
    if (!j || (j.schema_ok !== false && !Array.isArray(j.scontrini))) throw new Error("risposta senza l'elenco degli scontrini");
    R.dati = j;
    if (!Array.isArray(j.scontrini)) j.scontrini = [];
    if (!(j.scontrini || []).some(s => s.id === S.sel)) { S.sel = null; S.aperto = false; }
  }).catch(e => { if (R.richiesta === richiesta) { R.errore = (e && e.message) || String(e); R.dati = null; } })
    .then(() => { if (R.richiesta === richiesta) { R.caricando = false; dipingiTutto(); dipingiElencoStats(); } });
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
    .then(() => {
      e.caricando = false;
      if (S.sel === s.id) dipingiLato();
      if (ST.documento && chiaveDettaglio(ST.documento) === k) dipingiDocumentoStats();
    });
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
    /* DUE RIGHE FERME IN ALTO scorrendo (Walter, 05/11): sulla prima, tutta su una riga, la ricerca e i filtri (pranzo/cena, servizio, sala); sulla seconda i
       quattro quadranti coi totali. Sotto di loro si fermano i nomi delle colonne e lo scontrino a lato (--sc-q-h = altezza delle due righe insieme). */
    + "<div class='sc-fisso'>"
    + "<div class='sc-r1'><div class='ft-barra'><input type='search' id='sc-q' placeholder='Cerca per numero, tavolo o piatto…' autocomplete='off' aria-label='Cerca per numero, tavolo o piatto' value='" + escA(S.q) + "'></div>"
    + "<div id='sc-sel-f' class='sc-sel'></div></div>"
    + "<div id='sc-kpi' class='ft-kpi'></div></div>"
    + "<div id='sc-msg'></div>"
    + "<div class='sc-cols'><div id='sc-lista' class='sc-elenco'></div><div id='sc-lato' class='sc-lato'></div></div>"
    + "</div>";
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
window.addEventListener("resize", () => { if (el("sc-root")) misuraFisso(); });
function dipingiTutto() { dipingiFiltri(); dipingiResto(); }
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
    + (filtroAttivo() ? "<button type='button' class='btn pv-mini sc-azz' data-sc='azzera' title='Togli i filtri e la ricerca'>✕ Togli i filtri</button>" : "")
    + "<button type='button' class='btn pv-mini sc-azz' data-st='apri' aria-haspopup='dialog' title='Statistiche e dettaglio scontrini del periodo'>Stats</button>";
  if (fuoco && el(fuoco) && el(fuoco).tagName === "SELECT") el(fuoco).focus();
  misuraFisso();                       // con o senza il pulsante la riga puo' cambiare altezza
}

function dipingiMsg() {
  const box = el("sc-msg"), R = S.srv, d = R.dati;
  if (!box) return;
  let h = "";
  const iv = intervallo();
  if (R.errore) h = "<div class='card' style='padding:18px'>⚠️ Gli scontrini non si sono caricati: " + esc(R.errore) + " <button type='button' class='btn pv-mini' data-sc='riprova'>Riprova</button></div>";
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
  const conti = new Set(ff.map(s => (s.g || "") + "|" + (s.num != null ? s.num : "id" + s.id))).size;
  const sconti = ff.reduce((t, s) => t + (s.sc || 0), 0);
  const divisi = ff.filter(s => s.parte != null).length;
  const iv = intervallo();
  const per = iv ? "dal <b>" + M.dIT(iv.da) + "</b> al <b>" + M.dIT(iv.a) + "</b>" : "<b>Tutto l’archivio</b>";
  const quando = filtroAttivo() ? "<b>" + M.num(ff.length) + "</b> di " + M.num(d.scontrini.length) + " scontrini" : per;
  const k = (lab, val, sotto) => "<div class='card ft-var'><span class='lab'>" + lab + "</span><b class='ft-var-t'>" + val + "</b><span class='dl'>" + sotto + "</span></div>";
  box.innerHTML =
    k("Incasso", eur(tot), quando)
    + k("Scontrini", M.num(ff.length), divisi ? M.num(conti) + " conti · " + M.num(divisi) + " parti di conti divisi" : M.num(conti) + (conti === 1 ? " conto" : " conti"))
    + k("Scontrino medio", conti ? eur(tot / conti) : "—", "per conto, i conti divisi contano una volta")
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
  if (!d || S.srv.errore || d.schema_ok === false || !d.scontrini.length) { box.innerHTML = ""; return; }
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
function dettagli(s, d, lista, conParti = true) {
  const rp = riepilogo(s), tutti = d.scontrini;
  const riga = (k, v) => "<div class='sc-dl'><span>" + k + "</span><b>" + v + "</b></div>";
  const ords = s.righe.map(r => r.ord).filter(Boolean).sort(), chs = s.righe.map(r => r.ch).filter(Boolean).sort();
  const dentro = s.tav && s.tav.aperto ? minuti(s.tav.aperto, s.d) : null;
  const apertoTxt = s.tav && s.tav.aperto ? (String(s.tav.aperto).slice(0, 10) === String(s.d).slice(0, 10) ? ora(s.tav.aperto) : dataOra(s.tav.aperto)) : "—";
  const altre = conParti && lista.parte != null ? tutti.filter(x => x.num === lista.num && x.g === lista.g && x.id !== lista.id).sort((a, b) => a.parte - b.parte) : [];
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
  root.addEventListener("input", e => { if (e.target.id === "sc-q") { S.q = e.target.value; S.sel = null; S.mostra = PAGINA; dipingiKpi(); dipingiLista(); dipingiLato(); dipingiFiltri(); } });
  root.addEventListener("change", e => {
    const t = e.target;
    const campo = { "sc-fascia": "fascia", "sc-servizio": "servizio", "sc-sala": "sala", "sc-cam": "cam", "sc-doc": "doc" }[t.id];
    if (campo) { S[campo] = t.value; S.sel = null; S.mostra = PAGINA; dipingiFiltri(); dipingiResto(); }
  });
  root.addEventListener("click", e => {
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
    if (a === "azzera") { vuota(); dipingiFiltri(); dipingiResto(); }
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
   I conti divisi sono fuori dai calcoli per coperto perche' i loro coperti non si sommano (vedi sopra). */
const ST = { aperto: false, sez: "panoramica", grp: "tav", senza: false, q: "", ord: {}, nCop: 25, info: false, dati: null, chiave: "", errore: null, caricando: false,
  elenco: false, docPeriodo: null, docQ: "", docPagina: 0, documento: null, docVisibili: [] };
const SEZ_ST = [["panoramica", "Dashboard"], ["portate", "Portate"], ["gruppi", "Chi prende cosa"], ["giorni", "Giorni"], ["insieme", "Abbinamenti"]];
const GRP_ST = [["tav", "Per coperti"], ["fascia", "Pranzo / cena"], ["servizio", "Servizio"], ["sala", "Sala"], ["cam", "Cameriere"], ["op", "Chi batte il conto"]];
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
  : nomi(d, { fascia: "fascia", servizio: "servizio", sala: "sala", cam: "operatore", op: "operatore" }[ST.grp], k, ST.grp);

/* Dashboard: i grafici sono decorativi per il lettore di schermo; ogni serie ha valori testuali. */
const ST_COLORI = ["#3997dd", "#20a78f", "#e49b36", "#9772dc", "#d5749c", "#8393a7"];
function stTorta(s, d) {
  const fasce = s.gruppi.fascia.slice().sort((a, b) => b.conti - a.conti);
  const somma = l => l.reduce((tot, x) => tot + x.conti, 0);
  const voci = fasce.slice(0, 4).map(x => ({ nome: nomi(d, "fascia", x.k, "fascia"), n: x.conti }));
  if (fasce.length > 4) voci.push({ nome: "Altre fasce", n: somma(fasce.slice(4)) });
  if (somma(fasce) < s.conti) voci.push({ nome: "Non indicata", n: s.conti - somma(fasce) });
  let t = 0;
  const settori = voci.map(({ n }, i) => { const prima = t; t += n; return ST_COLORI[i] + " " + prima / s.conti * 100 + "% " + t / s.conti * 100 + "%"; }).join(",");
  return "<figure class='card st-grafico'><figcaption><h4>Conti per fascia</h4><p class='sm'>Distribuzione tra pranzo, cena e altre fasce.</p></figcaption>"
    + "<div class='st-torta-corpo'><div class='st-torta' aria-hidden='true' style='background:conic-gradient(" + settori + ")'><span><b>" + M.num(s.conti) + "</b><small>conti</small></span></div>"
    + "<ul class='st-legenda' aria-label='Conti e percentuale per fascia'>" + voci.map(({ nome, n }, i) =>
      "<li><i aria-hidden='true' style='background:" + ST_COLORI[i] + "'></i><span>" + esc(nome) + "</span><b>" + M.num(n) + "</b><small>" + M.pct(n / s.conti * 100, 1) + "</small></li>").join("") + "</ul></div></figure>";
}
function stBarreGiorni(s) {
  const giorni = GG_ORD.map(i => s.settimana.giorni.find(g => g.wd === i));
  const min = Math.min(0, ...giorni.map(g => g?.inc || 0)), max = Math.max(0, ...giorni.map(g => g?.inc || 0));
  const amp = max - min || 1, zero = -min / amp * 100;
  return "<figure class='card st-grafico'><figcaption><h4>Fatturato per giorno</h4><p class='sm'>Somma per giorno della settimana, secondo la giornata di cassa.</p></figcaption>"
    + "<ul class='st-barre' aria-label='Importi per giorno della settimana'>" + giorni.map((g, i) => {
      const v = g?.inc || 0, pct = Math.abs(v) / amp * 100;
      return "<li><span>" + GIORNI[GG_ORD[i]] + "</span><span class='st-traccia' aria-hidden='true' style='--st-zero:" + zero + "%'><i" + (v < 0 ? " class='st-neg'" : "")
        + " style='left:" + Math.max(0, v < 0 ? zero - pct : zero) + "%;width:" + pct + "%'></i></span><b>" + (g?.giornate ? eur(v) : "—") + "</b></li>";
    }).join("") + "</ul></figure>";
}
function stDistribuzione(titolo, voci) {
  const max = Math.max(1, ...voci.map(x => x.n));
  return "<figure class='card st-grafico'><figcaption><h4>" + titolo + "</h4></figcaption>"
    + (voci.some(x => x.n > 0) ? "<ul class='st-barre st-barre-conti' aria-label='Numero di conti'>" + voci.map(({ lab, n }) =>
      "<li><span>" + esc(lab) + "</span><span class='st-traccia' aria-hidden='true' style='--st-zero:0%'><i style='left:0;width:" + n / max * 100 + "%'></i></span><b>" + M.num(n) + "</b></li>").join("") + "</ul>"
      : "<p class='sm'>Dati non disponibili per questo periodo.</p>") + "</figure>";
}
function stPanoramica(s, d) {
  const k = s.kpi, cop = k.coperti;
  const intestazioni = ["Coperti", "Fatturato", "Scontrino medio"];
  const celle = [[cop == null ? "—" : M.num(cop), cop == null ? "Dati non disponibili" : "Coperti rilevati"],
    [eur(s.incasso), s.senzaAcqua ? "Senza acqua" : "Totali di cassa"], [eur(k.medio), "Per conto · " + M.num(s.conti) + (s.conti === 1 ? " conto" : " conti")]];
  const fasciaOraria = h => (h + 18) % 24;
  const ore = s.ore.slice().sort((a, b) => fasciaOraria(a.h) - fasciaOraria(b.h))
    .map(o => ({ lab: String(o.h).padStart(2, "0") + ":00", n: o.conti }));
  const spesa = s.spesa.n.map((n, i) => ({ n, lab: i === 0 ? "< " + s.spesa.edges[1] + " €"
    : i === s.spesa.edges.length - 1 ? s.spesa.edges[i] + "+ €" : s.spesa.edges[i] + "–" + s.spesa.edges[i + 1] + " €" }));
  return "<div class='card st-riepilogo'><table aria-label='Riepilogo del periodo'><thead><tr>" + intestazioni.map(x => "<th scope='col'>" + x + "</th>").join("")
    + "</tr></thead><tbody><tr>" + celle.map(([val, lab]) => "<td><strong>" + val + "</strong><small>" + lab + "</small></td>").join("") + "</tr></tbody></table>"
    + "<p class='sm st-riepilogo-nota'>I conti divisi contano una volta nella media. Il dato sui coperti include solo i conti non divisi con coperti registrati.</p></div>"
    + "<div class='st-grafici'>" + stTorta(s, d) + stBarreGiorni(s) + "</div>"
    + "<details class='st-letture'><summary>Altri indicatori</summary><dl>"
    + [["Spesa a persona", k.perCop != null ? eur(k.perCop) : "—"], ["Coperti per conto", k.copMedi != null ? M.num(k.copMedi, 1) : "—"],
      ["Portate per conto", M.num(k.portateConto, 1)], ["Tempo al tavolo", minTxt(k.durata)], ["Fatturato medio per giornata", eur(k.incGg)]]
      .map(([lab, val]) => "<div><dt>" + lab + "</dt><dd>" + val + "</dd></div>").join("") + "</dl><div class='st-grafici'>"
    + stDistribuzione("Conti chiusi per ora", ore) + stDistribuzione("Conti per fascia di spesa a persona", spesa) + "</div></details>";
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
  const get = { k: x => (ST.grp === "tav" || ST.grp === "op" ? x.k : x.nome), conti: x => x.conti, medio: x => x.medio, perCop: x => x.perCop, durata: x => x.durata };
  const l = ordina(lista, "gruppi", get);
  const nota = ST.grp === "tav" ? " I conti divisi (" + M.num(s.divisi) + ") non entrano: i loro coperti non si sommano." : "";
  return "<div class='sm st-nota'>Per ogni gruppo: quanti conti, quanto spende e cosa ordina più spesso. Il numero a destra di ogni portata dice quanti punti è sopra (o sotto) la quota di tutti i conti: <b>oltre 5 punti</b> è un’abitudine del gruppo, meno è rumore." + nota + "</div>"
    + "<div class='tw'><table class='st-t'><thead><tr>" + thS("gruppi", "k", "Gruppo", true) + thS("gruppi", "conti", "Conti") + thS("gruppi", "medio", "Scontrino medio") + thS("gruppi", "perCop", "A persona") + thS("gruppi", "durata", "Tempo al tavolo") + "<th>Più ordinata</th></tr></thead><tbody>"
    + l.map(g => "<tr><td><b>" + esc(g.nome) + "</b></td><td class='n'>" + M.num(g.conti) + "</td><td class='n'>" + eur(g.medio) + "</td><td class='n'>" + (g.perCop != null ? eur(g.perCop) : "—") + "</td><td class='n'>" + minTxt(g.durata) + "</td><td>" + (g.top[0] ? esc(g.top[0].n) : "—") + "</td></tr>").join("")
    + "</tbody></table></div><h4>Cosa ordina ogni gruppo</h4>"
    + l.map(g => "<div class='card st-g'><div class='st-gh'><b>" + esc(g.nome) + "</b><span class='sm'>" + M.num(g.conti) + " conti</span></div>"
      + (g.conti < 10 ? "<div class='sm'>pochi conti: le portate sotto sono indicative</div>" : "")
      + (g.top.length ? g.top.map(x => { const dl = Math.round((x.pct - x.base) * 10) / 10; return "<div class='st-r'><span class='st-n'>" + esc(x.n) + "</span>" + barra(x.pct, 100) + "<span class='st-p'>" + M.num(x.pct, 0) + "%</span><span class='st-d " + (dl > 5 ? "su" : dl < -5 ? "giu" : "") + "' title='rispetto alla quota di tutti i conti (" + M.num(x.base, 0) + "%)'>" + (dl > 0 ? "+" : "") + M.num(dl, 0) + "</span></div>"; }).join("") : "<div class='sm'>nessuna portata ripetuta</div>")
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

/* Registro nella dashboard: riusa le testate del periodo, crea una pagina di righe a richiesta
   e scarica il documento completo solo quando si apre la sua riga. Il filtro acqua è analitico. */
const ST_DOC_PAGINA = 30;
function dipingiElencoStats() {
  const box = el("st-doc-lista");
  if (!box || !ST.aperto || !ST.elenco || ST.sez !== "panoramica") return;
  const R = S.srv, k = chiaveIv(intervallo()), d = R.chiave === k ? datiOra() : null;
  const q = el("st-doc-q"), pager = el("st-doc-pagine"), esito = el("st-doc-esito");
  q.disabled = !d?.scontrini.length;
  if (!d || d.schema_ok === false) {
    ST.docVisibili = []; pager.hidden = true; esito.textContent = "";
    box.innerHTML = R.chiave === k && R.errore ? "<p>Elenco non disponibile: " + esc(R.errore) + " <button type='button' class='btn' data-st='doc-riprova'>Riprova</button></p>"
      : d?.schema_ok === false ? "<p>Il registro di cassa non è disponibile in questo ambiente.</p>"
      : "<p role='status'>Caricamento degli scontrini…</p>";
    return;
  }
  const parole = piega(ST.docQ).split(/[^a-z0-9]+/).filter(Boolean);
  const tutti = d.scontrini, lista = parole.length ? tutti.filter(s => {
    const h = haystack(s) + " " + piega(s.doc);
    return parole.every(p => h.includes(p));
  }) : tutti;
  const pagine = Math.max(1, Math.ceil(lista.length / ST_DOC_PAGINA));
  ST.docPagina = Math.min(ST.docPagina, pagine - 1);
  const da = ST.docPagina * ST_DOC_PAGINA;
  const vis = ST.docVisibili = lista.slice(da, da + ST_DOC_PAGINA);
  if (!vis.some(s => s === ST.documento)) ST.documento = null;
  esito.textContent = lista.length ? M.num(da + 1) + "–" + M.num(da + vis.length) + " di " + M.num(lista.length)
    + (lista.length !== tutti.length ? " risultati su " + M.num(tutti.length) + " documenti" : " documenti") : "";
  pager.hidden = pagine < 2;
  el("st-doc-indice").textContent = "Pagina " + M.num(ST.docPagina + 1) + " di " + M.num(pagine);
  pager.querySelector("[data-st='doc-indietro']").disabled = ST.docPagina === 0;
  pager.querySelector("[data-st='doc-avanti']").disabled = ST.docPagina >= pagine - 1;
  const nota = d.troncato ? "<p class='note'>Sono disponibili i documenti più recenti. Restringi il periodo per consultare i precedenti.</p>" : "";
  box.innerHTML = nota + (vis.length ? "<ul class='st-doc-righe'>" + vis.map((s, i) => {
    const nome = (s.doc || "Scontrino") + " n. " + (s.num ?? s.id);
    return "<li><button type='button' class='st-doc-riga' id='st-doc-riga-" + i + "' data-st-doc='" + i + "' aria-expanded='false' aria-controls='st-doc-corpo-" + i + "'>"
      + "<span class='st-doc-testo'><strong>" + esc(nome) + "</strong><small>" + esc([s.g ? M.dIT(s.g) : "", ora(s.d), s.tav?.tavolo ? "Tavolo " + s.tav.tavolo : "", s.parte != null ? "Parte " + s.parte + "/" + s.parti : ""].filter(Boolean).join(" · ")) + "</small></span>"
      + "<b>" + eur(s.tot) + "</b><i class='st-freccia' aria-hidden='true'></i></button>"
      + "<div class='st-doc-corpo' id='st-doc-corpo-" + i + "' hidden></div></li>";
  }).join("") + "</ul>" : "<p>" + (tutti.length ? "Nessuno scontrino corrisponde alla ricerca." : "Nessuno scontrino nel periodo selezionato.") + "</p>");
  if (ST.documento) dipingiDocumentoStats();
}
function dipingiDocumentoStats() {
  const s = ST.documento, i = ST.docVisibili.indexOf(s);
  const riga = el("st-doc-riga-" + i), box = el("st-doc-corpo-" + i);
  if (!ST.aperto || !ST.elenco || ST.sez !== "panoramica" || !s || !riga || !box) return;
  riga.setAttribute("aria-expanded", "true"); box.hidden = false;
  const e = S.det.get(chiaveDettaglio(s));
  if (e?.dati) box.innerHTML = carta(e.dati, datiOra(), s) + dettagli(e.dati, datiOra(), s, false);
  else if (e?.errore) box.innerHTML = "<p role='status'>Dettaglio non disponibile: " + esc(e.errore) + " <button type='button' class='btn' data-st='doc-dettaglio-riprova'>Riprova</button></p>";
  else { box.innerHTML = "<p role='status'>Caricamento del dettaglio…</p>"; caricaScontrino(s); }
}
function selezionaDocumentoStats(i) {
  const s = ST.docVisibili[i], prima = ST.documento;
  if (!s) return;
  if (prima) {
    const p = ST.docVisibili.indexOf(prima), b = el("st-doc-corpo-" + p);
    el("st-doc-riga-" + p)?.setAttribute("aria-expanded", "false");
    if (b) { b.hidden = true; b.innerHTML = ""; }
  }
  ST.documento = prima === s ? null : s;
  if (ST.documento) dipingiDocumentoStats();
}
function periodoDocumentiStats() {
  const k = chiaveIv(intervallo());
  if (ST.docPeriodo === k) return;
  ST.docPeriodo = k; ST.docPagina = 0; ST.documento = null;
  el("st-doc-lista")?.replaceChildren();
  dipingiElencoStats();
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
    + "<div id='st-avvisi'></div><div id='st-vista'></div>"
    + "<details class='card st-doc' id='st-doc'><summary><strong>Dettaglio scontrini</strong><i class='st-freccia' aria-hidden='true'></i></summary>"
    + "<div class='st-doc-elenco'><p class='sm'>Documenti originali del periodo. Il filtro acqua vale solo per le statistiche.</p>"
    + "<div class='st-doc-bar'><label for='st-doc-q'>Cerca nel registro</label><input type='search' id='st-doc-q' placeholder='Numero, tavolo o portata…' autocomplete='off' value='" + escA(ST.docQ) + "'>"
    + "<span id='st-doc-esito' class='sm' role='status'></span></div><div id='st-doc-lista'></div>"
    + "<nav id='st-doc-pagine' class='st-doc-pagine' aria-label='Pagine degli scontrini' hidden><button type='button' class='btn' data-st='doc-indietro'>Precedente</button>"
    + "<span id='st-doc-indice' class='sm' tabindex='-1'></span><button type='button' class='btn' data-st='doc-avanti'>Successiva</button></nav></div></details></div></div>";
  const doc = el("st-doc"); doc.open = ST.elenco;
  doc.addEventListener("toggle", () => {
    if (!ST.aperto || doc !== el("st-doc")) return;
    ST.elenco = doc.open;
    if (doc.open) { periodoDocumentiStats(); dipingiElencoStats(); carica(false); }
  });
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
  if (!ST.caricando && !pronto) ST.sez = "panoramica";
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
  el("st-doc").hidden = ST.sez !== "panoramica";
  if (ST.elenco && ST.sez === "panoramica" && !el("st-doc-lista").hasChildNodes()) dipingiElencoStats();
  if (ST.caricando && d) return;
  const s = pronto ? d.stats : null;
  el("st-avvisi").innerHTML = s ? (s.senzaAcqua && s.esclusi.length ? "<div class='note'>Acqua esclusa da portate, giorni, gruppi e abbinamenti: " + s.esclusi.map(x => esc(x.n) + " (" + M.num(x.q, 0) + ")").join(", ") + ". Tolti anche i <b>" + eur(s.valoreAcqua) + "</b> d’acqua dall’incasso e dai conti qui sopra" + (s.scontriniTotali > s.scontrini ? " (" + M.num(s.scontriniTotali - s.scontrini) + " scontrini di sola acqua non contano più)" : "") + ".</div>" : "")
    + (d.troncato ? "<div class='note'>Statistiche parziali: il periodo supera il limite di consultazione. Restringilo per includere tutti i documenti dell’intervallo.</div>" : "") : "";
  if (ST.errore) vista.innerHTML = "<p>⚠️ Le statistiche non si sono caricate: " + esc(ST.errore) + " <button type='button' class='btn pv-mini' data-st='riprova'>Riprova</button></p>";
  else if (!d) vista.innerHTML = "<div style='padding:30px'><div class='spinner' role='status' aria-label='Calcolo le statistiche'></div></div>";
  else if (d.schema_ok === false) vista.innerHTML = "<p>Le statistiche di cassa non sono disponibili in questo ambiente.</p>";
  else if (!pronto) vista.innerHTML = "<p>" + (d.stats?.scontriniTotali && ST.senza ? "Nessun conto rimasto dopo aver escluso l’acqua. I documenti originali sono nel dettaglio qui sotto." : "Nessuno scontrino nel periodo selezionato.") + "</p>";
  else vista.innerHTML = ({ panoramica: () => stPanoramica(s, d), portate: () => stPortate(s), gruppi: () => stGruppi(s, d), giorni: () => stGiorni(s), insieme: () => stInsieme(s) }[ST.sez])();
}
function chiudiStats() {
  if (!ST.aperto) return;
  ST.aperto = false; ST.documento = null; ST.docVisibili = []; dipingiStats();
  document.querySelector("#sc-root [data-st='apri']")?.focus({ preventScroll: true });
}
function apriStats() {
  if (ST.aperto) return;
  ST.aperto = true; ST.sez = "panoramica"; ST.elenco = false;
  ST.docQ = ""; ST.docPagina = 0; periodoDocumentiStats();
  caricaStats(false); dipingiStats();
  el("st-ov").querySelector("[data-st='chiudi']").focus({ preventScroll: true });
}
/* la pagina si e' rifatta (cambio di periodo dalla barra): se la finestra e' aperta si rileggono i numeri del periodo nuovo */
function riallineaStats() { if (ST.aperto) { periodoDocumentiStats(); caricaStats(false); dipingiStats(); } }
window.MEDUZA_RICERCHE.scontrini = () => { S.q = ""; ST.q = ""; chiudiStats(); };

document.addEventListener("click", e => {
  const t = e.target.closest && e.target.closest("[data-st],[data-st-sez],[data-st-grp],[data-st-ord],[data-st-cop],[data-st-doc]");
  if (t) {
    if (t.dataset.stDoc != null) { selezionaDocumentoStats(Number(t.dataset.stDoc)); return; }
    if (t.dataset.stSez) {
      ST.sez = t.dataset.stSez; dipingiStats();
      if (ST.sez === "panoramica" && ST.elenco) dipingiElencoStats();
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
    if (a === "doc-riprova") { carica(true); dipingiElencoStats(); el("st-doc").querySelector("summary").focus(); return; }
    if (a === "doc-dettaglio-riprova" && ST.documento) {
      S.det.delete(chiaveDettaglio(ST.documento));
      el("st-doc-riga-" + ST.docVisibili.indexOf(ST.documento))?.focus({ preventScroll: true });
      dipingiDocumentoStats(); return;
    }
    if (a === "doc-avanti" || a === "doc-indietro") {
      if (t.disabled) return;
      ST.docPagina = Math.max(0, ST.docPagina + (a === "doc-avanti" ? 1 : -1)); ST.documento = null;
      dipingiElencoStats(); el("st-doc-indice").focus({ preventScroll: true }); return;
    }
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
  if (e.target.id === "st-doc-q") { ST.docQ = e.target.value; ST.docPagina = 0; ST.documento = null; dipingiElencoStats(); return; }
  if (e.target.id !== "st-q") return;
  ST.q = e.target.value;
  const box = el("st-tp");
  if (box && ST.dati) box.innerHTML = stTabPortate(ST.dati.stats);
});
document.addEventListener("keydown", e => {
  if (!ST.aperto || e.key !== "Escape" || e.defaultPrevented) return;
  e.preventDefault(); e.stopPropagation();
  const i = ST.docVisibili.indexOf(ST.documento);
  if (i >= 0 && el("st-doc-corpo-" + i)?.contains(e.target)) {
    selezionaDocumentoStats(i); el("st-doc-riga-" + i)?.focus();
  } else chiudiStats();
});

window.MEDUZA_SCONTRINI = { carica, fine: () => LIMITI.ultimo, _limiti: LIMITI, _stato: S, _quantita: quantita, _riepilogo: riepilogo, _intervallo: intervallo, _stats: ST, apriStats };
})();
