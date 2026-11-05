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
 * alla data contabile della cassa (`bookkeeping_date`), non al giorno di calendario; sull'elenco gli scontrini dopo mezzanotte lo dicono.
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
  q: "", fascia: "", servizio: "", sala: "",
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
  R.caricando = true; R.errore = null; R.chiave = k;
  dipingiTutto();
  api(iv ? "da=" + iv.da + "&a=" + iv.a : "").then(j => {
    if (R.chiave !== k) return;                 // nel frattempo la barra e' cambiata: questa risposta e' vecchia
    if (!j || (j.schema_ok !== false && !Array.isArray(j.scontrini))) throw new Error("risposta senza l'elenco degli scontrini");
    R.dati = j;
    if (!Array.isArray(j.scontrini)) j.scontrini = [];
    if (!(j.scontrini || []).some(s => s.id === S.sel)) { S.sel = null; S.aperto = false; }
  }).catch(e => { if (R.chiave === k) { R.errore = (e && e.message) || String(e); R.dati = null; } })
    .then(() => { if (R.chiave === k) { R.caricando = false; dipingiTutto(); } });
}
function caricaScontrino(s) {
  let e = S.det.get(s.id);
  if (e && (e.caricando || e.dati)) return;
  if (!e) S.det.set(s.id, e = {});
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
  if (!s._h) s._h = piega([s.num, s.id, s.tav ? s.tav.tavolo : "", s.pz || ""].join(" "));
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
const COL = { d: s => s.d, t: s => tavNum(s), c: s => s.cop, r: s => s.nr, tot: s => s.tot };
function ordinati(lista) {
  const f = COL[S.ord.k] || COL.d, dir = S.ord.dir;
  return lista.slice().sort((a, b) => {
    const x = f(a), y = f(b);
    return (x < y ? -1 : x > y ? 1 : 0) * dir || (a.d < b.d ? 1 : a.d > b.d ? -1 : b.id - a.id);
  });
}
const filtroAttivo = () => !!(S.q || S.fascia !== "" || S.servizio !== "" || S.sala !== "");
const vuota = () => { S.q = ""; S.fascia = ""; S.servizio = ""; S.sala = ""; S.sel = null; S.aperto = false; S.mostra = PAGINA; const q = el("sc-q"); if (q) q.value = ""; };

/* ------------------------------------------------------------------ pagina */
V.scontrini = function () {
  const h = "<div id='sc-root'>"
    + "<div class='sh'>Scontrini<span class='mod'>dalla cassa</span></div>"
    + "<div class='sd'>Gli scontrini battuti in cassa nel periodo scelto in alto. Una serata resta nella sua giornata anche dopo mezzanotte. Scegli lo scontrino dall’elenco e si apre come su carta; "
    + "i dati che non stanno sullo scontrino (chi l’ha battuto, i tempi, la quadratura) sono sotto, nei dettagli.</div>"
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
  const fasce = valori(s => s.fascia), servizi = valori(s => s.servizio), sale = valori(s => (s.tav ? s.tav.sala : null));
  box.innerHTML =
    lab("Pranzo / cena", "<select id='sc-fascia'>" + opt("", "Tutti", S.fascia) + fasce.map(v => opt(v, nomi(d, "fascia", v, "fascia"), S.fascia)).join("") + "</select>")
    + lab("Servizio", "<select id='sc-servizio'>" + opt("", "Tutti", S.servizio) + servizi.map(v => opt(v, nomi(d, "servizio", v, "servizio"), S.servizio)).join("") + "</select>")
    + lab("Sala", "<select id='sc-sala'>" + opt("", "Tutte", S.sala) + sale.map(v => opt(v, nomi(d, "sala", v, "sala"), S.sala)).join("") + "</select>")
    + (filtroAttivo() ? "<button type='button' class='btn pv-mini sc-azz' data-sc='azzera' title='Togli i filtri e la ricerca'>✕ Togli i filtri</button>" : "")
    + "<button type='button' class='btn pv-mini sc-azz' data-st='apri' title='Statistiche del periodo: piatti, tavoli, giorni, abbinamenti'>📊 Stats</button>";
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
    const dopoMezzanotte = String(s.d).slice(0, 10) !== s.g;
    return "<tr tabindex='0' role='button' aria-pressed='" + (on ? "true" : "false") + "' class='sc-tr" + (on ? " ft-on sc-on" : "") + "' data-sc-sel='" + s.id + "'>"
      + "<td data-lab='Quando'><b>" + ora(s.d) + "</b><div class='sm'>" + esc(dataBreve(s.g)) + (dopoMezzanotte ? " · dopo mezzanotte" : "") + "</div></td>"
      + "<td data-lab='Tavolo'><b>" + tav + "</b>" + (s.tav && s.tav.sala != null ? "<div class='sm'>" + esc(nomi(d, "sala", s.tav.sala, "sala")) + "</div>" : "")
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
    + "<div class='sc-c'>SCONTRINO n. " + esc(s.num != null ? s.num : s.id) + "</div>"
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
  const e = S.det.get(l.id);
  let corpo;
  if (e && e.dati) corpo = carta(e.dati, d, l) + dettagli(e.dati, d, l);
  else if (e && e.errore) corpo = "<div class='card' style='padding:18px'>⚠️ Lo scontrino non si è caricato: " + esc(e.errore) + " <button type='button' class='btn pv-mini' data-sc-sel='" + l.id + "' data-sc-forza='1'>Riprova</button></div>";
  else { corpo = "<div class='card' style='padding:24px'><div class='spinner' role='status' aria-label='Carico lo scontrino'></div></div>"; caricaScontrino(l); }
  box.innerHTML = "<div class='sc-lato-i'>"
    + "<div class='sc-nav'><button type='button' class='btn pv-mini' data-sc='su'" + (i <= 0 ? " disabled" : "") + " aria-label='Lo scontrino prima'>↑ prima</button>"
    + "<span class='sm'>" + (i + 1) + " di " + gg.length + "</span>"
    + "<button type='button' class='btn pv-mini' data-sc='giu'" + (i < 0 || i >= gg.length - 1 ? " disabled" : "") + " aria-label='Lo scontrino dopo'>dopo ↓</button>"
    + "<button type='button' class='btn pv-mini sc-chiudi' data-sc='chiudi'>✕ Chiudi</button></div>"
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
    const campo = { "sc-fascia": "fascia", "sc-servizio": "servizio", "sc-sala": "sala" }[t.id];
    if (campo) { S[campo] = t.value; S.sel = null; S.mostra = PAGINA; dipingiFiltri(); dipingiResto(); }
  });
  root.addEventListener("click", e => {
    const o = e.target.closest && e.target.closest("[data-sc-ord]");
    if (o) { const k = o.dataset.scOrd; S.ord = S.ord.k === k ? { k, dir: -S.ord.dir } : { k, dir: k === "t" ? 1 : -1 }; S.mostra = PAGINA; return dipingiLista(); }
    const r = e.target.closest && e.target.closest("[data-sc-sel]");
    if (r) {
      const id = Number(r.dataset.scSel);
      if (r.dataset.scForza) { S.det.delete(id); }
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
   Ogni numero dice su cosa e' calcolato; i conti divisi sono fuori dai calcoli per coperto perche' i loro coperti non si sommano (vedi sopra). */
const ST = { aperto: false, sez: "piatti", grp: "tav", dati: null, chiave: "", errore: null, caricando: false };
const SEZ_ST = [["piatti", "Piatti"], ["gruppi", "Chi prende cosa"], ["giorni", "Giorni"], ["insieme", "Abbinamenti"]];
const GRP_ST = [["tav", "Per coperti"], ["fascia", "Pranzo / cena"], ["servizio", "Servizio"], ["sala", "Sala"], ["op", "Operatore"]];
const GG_ORD = [1, 2, 3, 4, 5, 6, 0];                      // da lunedi' a domenica
function caricaStats(forza) {
  const iv = intervallo(), k = chiaveIv(iv);
  if (ST.caricando && ST.chiave === k) return;
  if (!forza && ST.dati && ST.chiave === k) return;
  ST.dati = null; ST.errore = null; ST.caricando = true; ST.chiave = k;
  dipingiStats();
  api("stats=1" + (iv ? "&da=" + iv.da + "&a=" + iv.a : "")).then(j => {
    if (ST.chiave !== k) return;
    if (!j || !j.stats) throw new Error("risposta senza le statistiche");
    ST.dati = j;
  }).catch(e => { if (ST.chiave === k) ST.errore = (e && e.message) || String(e); })
    .then(() => { if (ST.chiave === k) { ST.caricando = false; dipingiStats(); } });
}
const barra = (pct, max) => "<span class='st-b'><i style='width:" + Math.max(1, Math.min(100, max ? pct / max * 100 : 0)).toFixed(1) + "%'></i></span>";
function stPiatti(s) {
  if (!s.classifica.length) return "<p class='sm'>Nessun piatto nel periodo.</p>";
  const m = s.classifica[0].q;
  return "<div class='sm st-nota'>I più ordinati per quantità. «Nei conti» = in quanti conti su cento c’è almeno uno di quel piatto. I coperti e le varianti non sono piatti.</div>"
    + "<table class='st-t'><thead><tr><th>#</th><th>Piatto</th><th></th><th>Pezzi</th><th>Nei conti</th><th>Incasso</th></tr></thead><tbody>"
    + s.classifica.map((x, i) => "<tr><td>" + (i + 1) + "</td><td>" + esc(x.n) + "</td><td>" + barra(x.q, m) + "</td><td><b>" + M.num(x.q, x.q % 1 ? 1 : 0) + "</b></td><td>" + M.num(x.pct, 1) + "%</td><td>" + eur(x.inc) + "</td></tr>").join("")
    + "</tbody></table>"
    + (s.varianti.length ? "<h4>Varianti più chieste</h4><div class='st-chip'>" + s.varianti.map(v => "<span class='pill m'>" + esc(v.n) + " · " + M.num(v.q, 0) + "</span>").join(" ") + "</div>" : "");
}
function stGruppi(s, d) {
  const lista = s.gruppi[ST.grp] || [];
  const nome = k => ST.grp === "tav" ? (k >= 7 ? "Tavolo da 7+" : k === 1 ? "Una persona" : "Tavolo da " + k)
    : nomi(d, { fascia: "fascia", servizio: "servizio", sala: "sala", op: "operatore" }[ST.grp], k, ST.grp);
  const tabs = "<div class='pv-chips'>" + GRP_ST.map(([k, t]) => "<button type='button' class='btn pv-mini" + (ST.grp === k ? " on" : "") + "' data-st-grp='" + k + "'>" + t + "</button>").join(" ") + "</div>";
  if (!lista.length) return tabs + "<p class='sm'>Nessun dato per questa divisione nel periodo.</p>";
  const nota = ST.grp === "tav" ? " I conti divisi (" + M.num(s.divisi) + ") non entrano: i loro coperti non si sommano." : "";
  return tabs + "<div class='sm st-nota'>Per ogni gruppo: quanto spende e cosa ordina più spesso. Il numero a destra dice quanti punti è sopra (o sotto) la quota di tutti i conti: <b>oltre 5 punti</b> è un’abitudine del gruppo, meno è rumore." + nota + "</div>"
    + lista.map(g => "<div class='card st-g'><div class='st-gh'><b>" + esc(nome(g.k)) + "</b><span class='sm'>" + M.num(g.conti) + " conti · scontrino medio <b>" + eur(g.medio) + "</b>"
      + (g.perCop != null ? " · a persona <b>" + eur(g.perCop) + "</b>" : "") + "</span></div>"
      + (g.conti < 10 ? "<div class='sm'>pochi conti: i piatti sotto sono indicativi</div>" : "")
      + g.top.map(x => { const dl = Math.round((x.pct - x.base) * 10) / 10; return "<div class='st-r'><span class='st-n'>" + esc(x.n) + "</span>" + barra(x.pct, 100) + "<span class='st-p'>" + M.num(x.pct, 0) + "%</span><span class='st-d " + (dl > 5 ? "su" : dl < -5 ? "giu" : "") + "'>" + (dl > 0 ? "+" : "") + M.num(dl, 0) + "</span></div>"; }).join("")
      + "</div>").join("");
}
function stGiorni(s) {
  const g = s.settimana.giorni, mx = Math.max(...g.map(x => x.incGg), 1);
  const corti = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
  const piatti = s.settimana.piatti;
  return "<div class='sm st-nota'>Media per giornata di cassa. Con poche settimane nel periodo un giorno ha pochi campioni: allarga il periodo in alto per numeri più solidi.</div>"
    + "<table class='st-t'><thead><tr><th>Giorno</th><th></th><th>Incasso medio</th><th>Conti medi</th><th>Giornate</th></tr></thead><tbody>"
    + GG_ORD.map(i => { const x = g[i]; return "<tr><td>" + GIORNI[i] + "</td><td>" + barra(x.incGg, mx) + "</td><td><b>" + (x.giornate ? eur(x.incGg) : "—") + "</b></td><td>" + (x.giornate ? M.num(x.contiGg, 0) : "—") + "</td><td>" + x.giornate + "</td></tr>"; }).join("")
    + "</tbody></table><h4>Quando va di più ogni piatto</h4>"
    + "<div class='sm st-nota'>Indice: 1,0 = quel giorno il piatto pesa quanto di solito sul totale dei piatti venduti. <b>1,5</b> = una volta e mezza il normale. Evidenziato il giorno di picco.</div>"
    + "<div class='tw'><table class='st-t st-hm'><thead><tr><th>Piatto</th>" + GG_ORD.map(i => "<th>" + corti[i] + "</th>").join("") + "<th>Picco</th></tr></thead><tbody>"
    + piatti.map(p => "<tr><td>" + esc(p.n) + "</td>" + GG_ORD.map(i => { const v = p.idx[i]; const cl = v == null ? "" : v >= 1.4 ? "alto" : v >= 1.15 ? "medio" : v <= 0.6 ? "basso" : ""; return "<td class='" + cl + (i === p.picco ? " pk" : "") + "'>" + (v == null ? "—" : M.num(v, 2)) + "</td>"; }).join("")
      + "<td><b>" + (p.picco >= 0 ? corti[p.picco] : "—") + "</b></td></tr>").join("")
    + "</tbody></table></div>";
}
const coppieTab = l => (l.length ? "<table class='st-t'><thead><tr><th>Piatti</th><th>Insieme</th><th>Quanto più del caso</th></tr></thead><tbody>"
  + l.map(x => "<tr><td>" + esc(x.a) + " + " + esc(x.b) + "</td><td>" + M.num(x.n) + " conti</td><td><b>×" + M.num(x.lift, 1) + "</b></td></tr>").join("") + "</tbody></table>" : "<p class='sm'>Nessuna coppia abbastanza frequente.</p>");
function stInsieme(s) {
  if (!s.insieme.length) return "<p class='sm'>Servono più conti per trovare piatti che escono insieme.</p>";
  return "<div class='sm st-nota'>Coppie di piatti nello stesso conto (fra i 40 più ordinati, almeno 4 volte). «Quanto più del caso»: ×2 = escono insieme il doppio di quanto capiterebbe a caso; vicino a ×1 è solo perché sono entrambi molto ordinati.</div>"
    + "<h4>Le coppie più legate</h4>" + coppieTab(s.insieme.filter(x => x.n >= 6).sort((a, b) => b.lift - a.lift).slice(0, 12))
    + "<h4>Le coppie più frequenti</h4>" + coppieTab(s.insieme.slice(0, 12));
}
function dipingiStats() {
  let ov = el("st-ov");
  if (!ST.aperto) { if (ov) ov.remove(); return; }
  const prima = ov && ov.querySelector(".st-corpo"), sc = prima ? prima.scrollTop : 0;
  if (!ov) { ov = document.createElement("div"); ov.id = "st-ov"; ov.className = "sa-ov"; document.body.appendChild(ov); }
  const d = ST.dati, iv = intervallo();
  let corpo;
  if (ST.errore) corpo = "<p>⚠️ Le statistiche non si sono caricate: " + esc(ST.errore) + " <button type='button' class='btn pv-mini' data-st='riprova'>Riprova</button></p>";
  else if (!d) corpo = "<div style='padding:30px'><div class='spinner' role='status' aria-label='Calcolo le statistiche'></div></div>";
  else if (!d.stats.conti) corpo = "<p>Nessuno scontrino nel periodo scelto in alto.</p>";
  else {
    const s = d.stats;
    corpo = "<div class='pv-chips'>" + SEZ_ST.map(([k, t]) => "<button type='button' class='btn pv-mini" + (ST.sez === k ? " on" : "") + "' data-st-sez='" + k + "'>" + t + "</button>").join(" ") + "</div>"
      + (d.troncato ? "<div class='note'>Il periodo ha moltissimi scontrini: le statistiche usano i più recenti.</div>" : "")
      + ({ piatti: () => stPiatti(s), gruppi: () => stGruppi(s, d), giorni: () => stGiorni(s), insieme: () => stInsieme(s) }[ST.sez])();
  }
  const sub = d && d.stats.conti ? M.num(d.stats.conti) + " conti (" + M.num(d.stats.scontrini) + " scontrini) · incasso " + eur(d.stats.incasso) : "";
  ov.innerHTML = "<div class='sa-pan st-pan' role='dialog' aria-modal='true' aria-label='Statistiche degli scontrini'>"
    + "<div class='st-top'><div><div class='lab'>Statistiche della cassa</div><h3 style='margin:2px 0 2px'>Stats</h3>"
    + "<div class='sm'>" + (iv ? "dal " + M.dIT(iv.da) + " al " + M.dIT(iv.a) : "tutto l’archivio") + (sub ? " · " + sub : "") + "</div></div>"
    + "<button type='button' class='btn pv-mini' data-st='chiudi'>✕ Chiudi</button></div><div class='st-corpo'>" + corpo + "</div></div>";
  const c = ov.querySelector(".st-corpo"); if (c && sc) c.scrollTop = sc;
}
function apriStats() { ST.aperto = true; caricaStats(false); dipingiStats(); }
document.addEventListener("click", e => {
  const t = e.target.closest && e.target.closest("[data-st],[data-st-sez],[data-st-grp]");
  if (t) {
    if (t.dataset.stSez) { ST.sez = t.dataset.stSez; dipingiStats(); const c = el("st-ov") && el("st-ov").querySelector(".st-corpo"); if (c) c.scrollTop = 0; return; }
    if (t.dataset.stGrp) { ST.grp = t.dataset.stGrp; return dipingiStats(); }
    if (t.dataset.st === "chiudi") { ST.aperto = false; return dipingiStats(); }
    if (t.dataset.st === "riprova") return caricaStats(true);
    if (t.dataset.st === "apri") return apriStats();
    return;
  }
  if (ST.aperto && e.target.id === "st-ov") { ST.aperto = false; dipingiStats(); }
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && ST.aperto) { ST.aperto = false; dipingiStats(); } });

window.MEDUZA_SCONTRINI = { carica, fine: () => LIMITI.ultimo, _limiti: LIMITI, _stato: S, _quantita: quantita, _riepilogo: riepilogo, _intervallo: intervallo, _stats: ST, apriStats };
})();
