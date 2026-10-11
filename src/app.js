/* MEDUZA cruscotto — app layer. Nessuna dipendenza esterna. */
(function () {
"use strict";
const D = DATA;
if (!D) { document.body.innerHTML = "<p style='padding:40px'>Dati non iniettati. Esegui scripts/seed.py</p>"; return; }

/* ---------------------------------------------------------------- permessi (D-072)
   Scritti dal gate nella pagina. Servono SOLO a non disegnare cio' che il server
   rifiuterebbe: il controllo vero e' nelle API. Senza sessione (file singolo aperto
   dal disco) si vede tutto tranne il pannello Accessi, che senza server non ha senso. */
const SESS = window.MEDUZA_SESSIONE || null;
const puo = p => SESS ? !!(SESS.permessi && SESS.permessi[p] === true) : p !== "accessi";

/* ---------------------------------------------------------------- utils */
const eur = (n, dec) => (n == null || isNaN(n) ? "—" :
  n.toLocaleString("it-IT", { minimumFractionDigits: dec ?? 0, maximumFractionDigits: dec ?? 0 }) + " €");
const num = (n, dec) => (n == null || isNaN(n) ? "—" :
  n.toLocaleString("it-IT", { minimumFractionDigits: dec ?? 0, maximumFractionDigits: dec ?? 0 }));
const pct = (n, dec) => (n == null || isNaN(n) ? "—" : num(n, dec ?? 1) + "%");
const kEur = n => Math.abs(n) >= 1000 ? num(n / 1000, 1) + "k €" : eur(n);
/* Escape anche degli apici (09/10, D-109). Prima toccava solo & < >, ma le viste lo usano anche DENTRO
 * attributi fra apici singoli (data-alert-prod='…', value='…', le chiavi dei promemoria e dei prezzi
 * base): «OLIO D'OLIVA» chiudeva l'attributo, «Vedi in Alert prezzi» cercava «OLIO D» e il promemoria
 * si salvava sotto una chiave troncata. Nel testo &#39; si legge «'», quindi a schermo non cambia
 * niente. `String(s)` come prima: null resta «null», nessuna vista cambia faccia. */
const esc = s => String(s).replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* "Apri fattura" (D-075): la fattura originale, impaginata da /api/fattura dall'XML che il Pi
 * carica ogni notte. Il link finisce DENTRO un attributo e porta una descrizione scritta dal
 * fornitore: encodeURIComponent lascia passare «'» ("OLIO D'OLIVA" chiuderebbe l'attributo).
 * Quindi escape completo, e l'apice si codifica.
 * Scheda nuova con noopener: la pagina della fattura non raggiunge il gestionale. */
const escA = s => String(s == null ? "" : s).replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const urlFattura = (sdi, evid) => "/api/fattura?sdi=" + encodeURIComponent(sdi)
  + (evid ? "&evid=" + encodeURIComponent(String(evid).slice(0, 300)).replace(/'/g, "%27") : "");
function linkFattura(sdi, evid, testo) {
  if (!sdi) return "<span class='pill m' title='fattura non risalibile: idSdi assente'>n/d</span>";
  return "<a href='" + escA(urlFattura(sdi, evid)) + "' target='_blank' rel='noopener noreferrer'"
    + " title='Apri la fattura originale (XML ricevuto via SdI) in una scheda nuova'"
    + " style='color:var(--acc,#58a6ff);text-decoration:none;white-space:nowrap'>"
    + (testo == null ? "📄 Apri" : testo) + "</a>";
}
const dparse = s => new Date(s + "T00:00:00");
/* Data locale in ISO. `toISOString()` NON si usa per le date del cruscotto: converte in
 * UTC e su Europe/Rome (UTC+1/+2) fa slittare il giorno a QUELLO PRIMA. Misurato:
 * `dparse("2026-09-14").toISOString()` -> "2026-09-13". Effetto: l'ultimo giorno di dati
 * non entrava in nessuna finestra e ogni periodo era spostato di 24 h. Invisibile finche'
 * il periodo lo scegli con un bottone "30 giorni"; evidente appena lo scrivi a calendario. */
const isoD = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0")
  + "-" + String(d.getDate()).padStart(2, "0");
/* Data ISO -> gg/mm/aaaa, per QUALUNQUE data mostrata a schermo. L'ISO resta la forma
 * interna (confronti stringa `x.data >= w.from` funzionano solo in ISO, e gli `<input
 * type=date>` accettano solo ISO): questa funzione tocca solo il testo visibile.
 * Non usa toLocaleDateString: passerebbe da un oggetto Date, cioe' dal fuso, ed e'
 * esattamente il giro che fa slittare il giorno di 24 h (vedi nota su isoD sopra).
 * Slice puro su una stringa: nessun fuso, nessun parsing. */
const dIT = s => (typeof s === "string" && s.length >= 10
  ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : (s == null ? "—" : String(s)));
/* Timestamp -> "gg/mm/aaaa hh:mm" in ORA ITALIANA.
 *
 * Qui la regola di `dIT` (slice, mai Date) NON vale, e per una ragione opposta: le DATE
 * del cruscotto sono giorni di calendario senza fuso, mentre i TIMESTAMP che arrivano
 * sono UTC. Slicearli significa stampare l'ora di Greenwich chiamandola ora nostra:
 * il notturno delle 03:15 finiva a schermo come "01:15", cioe' due ore prima, e il
 * commento che c'era qui ("e' ora locale del Pi") era falso alla fonte.
 *
 * Le due forme che circolano, e perche' vanno normalizzate entrambe:
 *   - `meta.generato`          `build_reale.js` scrive `toISOString().slice(0,19)`, cioe'
 *                              UTC SENZA la Z. Senza offset lo standard dice di leggerla
 *                              come ora LOCALE: passarla liscia da `new Date()` la
 *                              lascerebbe sbagliata, solo nel verso opposto.
 *   - `meta.database_generato` da `X-Meduza-Generato`, ISO completo CON la Z.
 * Quindi: se la stringa non porta fuso, glielo attacco (Z) e poi la converto.
 *
 * Zona FISSA `Europe/Rome`, non quella del browser: il locale e' a Bisceglie e il
 * notturno gira su ora italiana, quindi l'etichetta deve dire la stessa ora a chiunque
 * la apra, e un test puo' pretendere un valore esatto. La zona nominale gestisce anche
 * il cambio d'ora da sola (+1 d'inverno, +2 d'estate): un "+2" a mano sarebbe sbagliato
 * da novembre a marzo, cioe' proprio quando il locale e' chiuso e nessuno controlla. */
const HAFUSO = /[Zz]$|[+-]\d\d:?\d\d$/;
const FMT_IT = (typeof Intl !== "undefined" && Intl.DateTimeFormat)
  ? new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", day: "2-digit",
      month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
  : null;
const dtIT = s => {
  if (typeof s !== "string" || s.length < 16) return dIT(s);
  /* Fallback: se Intl manca o la stringa non e' una data valida, meglio l'orario grezzo
   * che "Invalid Date" — ma senza inventare una conversione che non ho potuto fare. */
  const grezzo = dIT(s.slice(0, 10)) + " " + s.slice(11, 16);
  if (!FMT_IT) return grezzo;
  const d = new Date(HAFUSO.test(s) ? s : s + "Z");
  return isNaN(d.getTime()) ? grezzo : FMT_IT.format(d).replace(",", "");
};
const MESI = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
const ymLabel = ym => MESI[+ym.slice(5, 7) - 1] + " " + ym.slice(2, 4);
const dLabel = s => s.slice(8, 10) + " " + MESI[+s.slice(5, 7) - 1];
const sum = (a, f) => a.reduce((t, x) => t + (f ? f(x) : x), 0);
const byDesc = f => (a, b) => f(b) - f(a);
const delta = (cur, prev) => (prev ? (cur - prev) / Math.abs(prev) * 100 : null);
const dlHtml = (v, suffix) => v == null ? "<span class='fl'>n/d</span>"
  : "<span class='" + (v > 0.5 ? "up" : v < -0.5 ? "dn" : "fl") + "'>"
    + (v > 0 ? "▲ " : v < 0 ? "▼ " : "· ") + pct(Math.abs(v)) + "</span> " + (suffix || "");

const END = dparse(D.meta.periodo.a);
const START = dparse(D.meta.periodo.da);
const CENTRO_COL = { "Ristorante": "#58a6ff", "Pizzeria": "#bc8cff", "Lido": "#3fb950",
  "Feste private": "#d29922", "DJ set": "#f778ba", "Bar": "#39c5cf" };
const CAT_COL = ["#58a6ff", "#bc8cff", "#3fb950", "#d29922", "#f778ba", "#39c5cf", "#f85149", "#8b949e"];

/* ---------------------------------------------------------------- periodi */
const PERIODI = [
  { k: "1", lab: "Giorno", gg: 1 },
  { k: "7", lab: "7 giorni", gg: 7 },
  { k: "30", lab: "30 giorni", gg: 30 },
  /* D-065: Trimestre e mesi vanno A CALENDARIO, dallo stesso giorno di N mesi prima,
     estremi inclusi. Con dati fino al 24/09 il Trimestre e' 24/06 -> 24/09 = 93 giorni:
     con 90 giorni fissi partiva dal 27/06, e "tre mesi" nessuno li legge cosi'.
     Qui `gg` e' solo l'ordine di grandezza: i giorni veri li conta `perGg()`. */
  { k: "90", lab: "Trimestre", gg: 90, mesi: 3 },
  /* Semestre (03/10, richiesta del cliente): sei mesi a calendario, stessa regola del
     Trimestre. Il periodo precedente dura gli stessi giorni (vedi perGg). */
  { k: "180", lab: "Semestre", gg: 180, mesi: 6 },
  { k: "365", lab: "12 mesi", gg: 365, mesi: 12 },
  /* 24 mesi serve al confronto anno su anno sugli acquisti: il periodo precedente
     cade sui 24 mesi prima, quindi "quest'anno vs l'anno prima" si legge senza
     cambiare tab. Se i dati sul disco coprono meno, `range()` tronca a START e `gg`
     lo dichiara: nessuna finestra finta. */
  { k: "730", lab: "24 mesi", gg: 730, mesi: 24 },
  { k: "all", lab: "Tutto", gg: 99999 },
];
let PER = "90";

/* ------------------------------------------------- periodo a calendario (da/a)
 * I preset restano, ma non bastano: "30 giorni" risponde a "come va adesso", non a
 * "com'e' andato agosto" ne' a "il periodo che sto contestando al fornitore". Un
 * gestionale di controllo deve saper rispondere su UN intervallo preciso.
 *
 * `CUSTOM` e' lo stato: quando c'e', vince sui preset e diventa l'ancora di TUTTE le
 * viste, cockpit incluso. Non e' un filtro parallelo: passa da `range()`, cioe' dallo
 * stesso imbuto che alimenta ogni aggregato. Un secondo percorso di filtro sarebbe il
 * modo sicuro di avere due totali diversi per lo stesso periodo. */
let CUSTOM = null;                       // { from, to, gg } oppure null
const LIM = { da: D.meta.periodo.da, a: D.meta.periodo.a };

/* Stesso giorno N mesi prima. Se quel mese e' piu' corto vale il suo ultimo giorno:
   31/05 meno 3 mesi = 28/02, non un 03/03 inventato da setMonth. */
function meseIndietro(d, n) {
  const y = d.getFullYear(), m = d.getMonth() - n;
  const ultimo = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(d.getDate(), ultimo));
}
/* Giorni del periodo scelto, estremi inclusi. E' l'unico punto che converte i mesi in
   giorni: range(), Alert e Tracciabilita' leggono tutti da qui, quindi restano sullo
   stesso intervallo. Il periodo precedente ha la STESSA durata in giorni (range(1)):
   con mesi di lunghezza diversa il delta confronterebbe 93 giorni con 90. */
const perGg = () => {
  if (CUSTOM) return CUSTOM.gg;
  const p = PERIODI.find(x => x.k === PER);
  if (!p.mesi) return p.gg;
  const to = ancora();
  return Math.round((to - meseIndietro(to, p.mesi)) / 864e5) + 1;
};
/* Fine del periodo osservato: la data "a" scelta, altrimenti l'ultimo giorno di dati.
 * Il cockpit la usa per ancorare i suoi quadranti (D-044). */
const ancora = () => (CUSTOM ? dparse(CUSTOM.to) : END);

/** Imposta l'intervallo. `null` torna ai preset. Ritorna null se ok, un messaggio se no.
 *  Le date si validano qui, una volta: se ogni vista si arrangiasse, la prima che
 *  dimentica un controllo mostrerebbe un totale su un intervallo impossibile. */
function setCustom(v) {
  if (!v) { CUSTOM = null; return null; }
  let { from, to } = v;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || "") || !/^\d{4}-\d{2}-\d{2}$/.test(to || ""))
    return "date incomplete";
  if (from > to) { const t = from; from = to; to = t; }   // invertite: si raddrizzano, non si rifiutano
  // Fuori dai dati non si estrapola: si stringe al disponibile e lo si dichiara a schermo.
  const clFrom = from < LIM.da ? LIM.da : from, clTo = to > LIM.a ? LIM.a : to;
  if (clFrom > LIM.a || clTo < LIM.da) return "intervallo fuori dai dati (" + LIM.da + " \u2192 " + LIM.a + ")";
  const gg = Math.round((dparse(clTo) - dparse(clFrom)) / 864e5) + 1;
  CUSTOM = { from: clFrom, to: clTo, gg };
  return (clFrom !== from || clTo !== to)
    ? "intervallo ristretto ai dati disponibili: " + clFrom + " \u2192 " + clTo : null;
}

function range(offset) { // offset 0 = periodo corrente, 1 = precedente
  const gg = perGg();
  const to = new Date(ancora()); to.setDate(to.getDate() - gg * offset);
  // "Tutto" vale 99999 gg: senza questo clamp i costi fissi verrebbero riproporzionati
  // su 99999/30 mesi e l'EBITDA del tab "Tutto" sarebbe -118 milioni.
  if (to < START) return { from: "9999-12-31", to: "9999-12-31", gg: 0 };
  let from = new Date(to); from.setDate(from.getDate() - gg + 1);
  if (from < START) from = new Date(START);
  const ggEff = Math.round((to - from) / 864e5) + 1;
  return { from: isoD(from), to: isoD(to), gg: ggEff };
}
const inR = (d, r) => d >= r.from && d <= r.to;

/* ---------------------------------------------------------------- slicing */
/* ================= D-039 · PERCHE' QUESTA PARTE E' SCRITTA COSI' =================
 * `righeIn()` era il collo di bottiglia REALE del cruscotto, e non era la rete.
 * Misurato sul corpus di produzione (59.329 righe): la versione precedente costruiva
 * un oggetto nuovo per riga con Object.assign, e ogni render di un tab la chiama sei
 * volte. Sul periodo "Tutto": 459 ms per chiamata, 3.030 ms per render, 355.974
 * oggetti creati e buttati a OGNI CLICK. Su un telefono di gamma media e' peggio.
 *
 * Le tre cose che lo rendono immediato, in ordine di importanza:
 *
 * 1. APPIATTIMENTO UNA VOLTA SOLA, all'avvio. `data` e `fornitore` finiscono sulla
 *    riga qui, non a ogni chiamata. Costa un passaggio su 59.329 righe una volta.
 *
 * 2. NESSUNA COPIA: si restituisce una FETTA dell'array, cioe' gli oggetti riga
 *    originali. E' lecito perche' nessuna vista muta una riga (verificato: zero
 *    assegnazioni a `r.<campo>` in tutti i src/*.js). Se un domani una vista dovesse
 *    scrivere su una riga, va copiata LEI, non tutte le 59.329 a ogni render.
 *
 * 3. RICERCA BINARIA invece di `filter`. Le righe sono ordinate per data (le fatture
 *    lo sono da `build_reale.js`), quindi un intervallo di date e' un intervallo
 *    CONTIGUO: due binary search e uno slice, O(log n) invece di O(n).
 *
 * Risultato misurato, stessi risultati byte per byte: render su "Tutto" da 3.030 ms a
 * 5 ms, su 24 mesi da 874 ms a 1 ms. Il periodo piu' ampio ora costa meno del piu'
 * stretto di prima, che e' il punto: il cliente clicca "Tutto" perche' ha comprato
 * l'analisi del suo storico, non per farsi del male. */
function ricaviIn(r) { return D.ricavi.filter(x => inR(x.data, r)); }

/* Righe appiattite UNA volta, ordinate per data. `_RIGHE` non va mutato da nessuno, salvo
   l'unita' di misura assegnata a mano (D-093, `applicaUnitaMan` piu' sotto). */
const _RIGHE = (function () {
  const out = [];
  for (const f of D.acquisti || []) {
    const righe = f.righe || [];
    for (let i = 0; i < righe.length; i++) {
      const rg = righe[i];
      /* si scrive sull'oggetto del payload: e' l'unico posto dove lo facciamo, e
         accade prima che qualunque vista lo veda. */
      rg.data = f.data; rg.fornitore = f.fornitore;
      /* "Apri fattura" (D-075): la riga porta il documento da cui viene. Stanno gia' sulla
         testata del payload, quindi non costano un byte di trasferimento. */
      rg.sdi = f.idSdi || null; rg.num = f.numero || null;
      /* una resa non e' un prezzo pagato: le statistiche di prezzo la saltano (D-065) */
      if (f.e_nota_credito) rg.nc = true;
      out.push(rg);
    }
  }
  /* `build_reale.js` ordina le fatture per data, ma non e' garantito che resti vero
     per sempre e una ricerca binaria su dati non ordinati sbaglia IN SILENZIO,
     restituendo meno righe: e' il tipo di guasto che diventa un totale sbagliato
     mostrato al cliente. Quindi si ordina qui, una volta, e non ci si fida. */
  out.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  return out;
})();

/* Primo indice con data >= d / primo indice con data > d. */
function _lower(d) {
  let lo = 0, hi = _RIGHE.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (_RIGHE[m].data < d) lo = m + 1; else hi = m; }
  return lo;
}
function _upper(d) {
  let lo = 0, hi = _RIGHE.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (_RIGHE[m].data <= d) lo = m + 1; else hi = m; }
  return lo;
}
function righeIn(r) { return _RIGHE.slice(_lower(r.from), _upper(r.to)); }

/* Le fatture: stesso trattamento, stesso motivo. `acquistiIn(r).length` finisce in un
   KPI a schermo, quindi girava un filter su 8.006 fatture per stampare un numero. */
const _FATT = (D.acquisti || []).slice().sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
function _lowerF(d) {
  let lo = 0, hi = _FATT.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (_FATT[m].data < d) lo = m + 1; else hi = m; }
  return lo;
}
function _upperF(d) {
  let lo = 0, hi = _FATT.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (_FATT[m].data <= d) lo = m + 1; else hi = m; }
  return lo;
}
function acquistiIn(r) { return _FATT.slice(_lowerF(r.from), _upperF(r.to)); }
/* Cosa il payload NON contiene, dichiarato dal payload stesso (meta.assenti).
   Serve a spegnere le viste prive di fonte invece di far loro calcolare zeri:
   un EBITDA di -6.700 € con i ricavi a zero non e' un dato mancante, e' un dato
   FALSO, e sembra vero. */
const ASSENTI = (D.meta && D.meta.assenti) || {};
const manca = k => ASSENTI[k] || null;
const haRicavi = !!(D.ricavi && D.ricavi.length);

/* costi fissi = mensili → prorata sui giorni del periodo */
const fissiTot = sum(Object.values(D.costi_fissi || {}));
function fissiIn(r) { return fissiTot * r.gg / 30.0; }
function fissiDettIn(r) {
  return Object.entries(D.costi_fissi).map(([k, v]) => ({ voce: k, importo: v * r.gg / 30.0 }));
}

/* Senza una fonte ricavi NON esistono fatturato, margine ed EBITDA: esistono solo i
   costi. Restituire 0 al posto di null sarebbe la bugia piu' pericolosa di tutto il
   progetto: EBITDA = 0 - costi da' un numero rosso credibile, con l'aria del dato
   vero, e nessuno guardando il cruscotto capirebbe che meta' del conto economico
   non e' stata misurata. null risale in `eur()`/`pct()` come "—": una casella vuota
   si nota, un margine sbagliato no. */
function kpis(offset) {
  const r = range(offset);
  const ric = ricaviIn(r), acq = righeIn(r);
  const fatt = haRicavi ? sum(ric, x => x.imponibile) : null;
  const materie = sum(acq, x => x.totale);
  const fissi = fissiIn(r);
  const coperti = haRicavi ? sum(ric, x => x.coperti) : null;
  return {
    r, fatt, materie, fissi, coperti,
    ticket: coperti ? fatt / coperti : null,
    foodPct: fatt ? materie / fatt * 100 : null,
    ml: fatt == null ? null : fatt - materie,
    mlPct: fatt ? (fatt - materie) / fatt * 100 : null,
    ebitda: fatt == null ? null : fatt - materie - fissi,
    ebitdaPct: fatt ? (fatt - materie - fissi) / fatt * 100 : null,
    nFatture: acquistiIn(r).length,
  };
}

/* ---------------------------------------------------------------- grafici */
/* Colore del tema per i canvas, che non leggono il CSS: la variabile se il tema la
   definisce, altrimenti il colore di sempre (lo scuro non definisce le --cv-*). */
const colTema = (nome, riserva) => {
  try { return getComputedStyle(document.documentElement).getPropertyValue(nome).trim() || riserva; }
  catch (e) { return riserva; }
};

function chart(el, series, opt) {
  opt = opt || {};
  /* Al cambio di tema si ridisegna solo il canvas, non la sezione (che perderebbe i form a
     meta'). Un canvas di una sezione nascosta ha larghezza 0: lo rifa render() quando la
     sezione torna visibile. */
  el.__ridisegna = () => { if (el.isConnected && el.clientWidth) chart(el, series, opt); };
  const dpr = window.devicePixelRatio || 1;
  const W = el.clientWidth || 600, H = opt.h || 190;
  el.width = W * dpr; el.height = H * dpr;
  el.style.height = H + "px";
  const c = el.getContext("2d"); c.scale(dpr, dpr);
  const pl = 52, pr = 10, pt = 10, pb = 22;
  const iw = W - pl - pr, ih = H - pt - pb;
  const labels = opt.labels || [];
  const n = labels.length || (series[0] ? series[0].v.length : 0);
  if (!n) return;
  let max = opt.max ?? Math.max(...series.flatMap(s => s.v));
  let min = opt.min ?? Math.min(0, ...series.flatMap(s => s.v));
  if (max === min) max = min + 1;
  const pad = (max - min) * 0.08; max += pad;
  const X = i => pl + (n === 1 ? iw / 2 : i * iw / (n - 1));
  const Y = v => pt + ih - (v - min) / (max - min) * ih;

  c.strokeStyle = colTema("--cv-griglia", "#232c37"); c.fillStyle = colTema("--cv-testo", "#6b7885");
  c.font = "10px -apple-system,Segoe UI,sans-serif"; c.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const v = min + (max - min) * g / 4, y = Math.round(Y(v)) + .5;
    c.beginPath(); c.moveTo(pl, y); c.lineTo(W - pr, y); c.stroke();
    c.textAlign = "right"; c.textBaseline = "middle";
    c.fillText(opt.fmt ? opt.fmt(v) : kEur(v), pl - 7, y);
  }
  c.textAlign = "center"; c.textBaseline = "top";
  const step = Math.max(1, Math.ceil(n / (opt.bars ? 14 : 9)));
  labels.forEach((l, i) => { if (i % step === 0 || i === n - 1) c.fillText(l, X(i), pt + ih + 7); });

  if (opt.bars) {
    const bw = Math.max(2, iw / n * 0.62), off = series.length > 1 ? bw / series.length : bw;
    series.forEach((s, si) => {
      c.fillStyle = s.c;
      s.v.forEach((v, i) => {
        const x = X(i) - bw / 2 + (series.length > 1 ? si * off : 0);
        const w = series.length > 1 ? off - 1 : bw;
        const y0 = Y(0), y1 = Y(v);
        c.fillRect(x, Math.min(y0, y1), w, Math.max(1, Math.abs(y1 - y0)));
      });
    });
  } else {
    series.forEach(s => {
      if (s.fill) {
        const gr = c.createLinearGradient(0, pt, 0, pt + ih);
        gr.addColorStop(0, s.c + "40"); gr.addColorStop(1, s.c + "00");
        c.beginPath(); c.moveTo(X(0), Y(s.v[0]));
        s.v.forEach((v, i) => c.lineTo(X(i), Y(v)));
        c.lineTo(X(n - 1), Y(min)); c.lineTo(X(0), Y(min)); c.closePath();
        c.fillStyle = gr; c.fill();
      }
      c.beginPath(); c.strokeStyle = s.c; c.lineWidth = s.w || 2;
      if (s.dash) c.setLineDash([5, 4]); else c.setLineDash([]);
      s.v.forEach((v, i) => i ? c.lineTo(X(i), Y(v)) : c.moveTo(X(i), Y(v)));
      c.stroke(); c.setLineDash([]);
    });
  }
}

function legend(series) {
  return "<div class='lg'>" + series.map(s =>
    "<span><i style='background:" + s.c + "'></i>" + esc(s.lab) + "</span>").join("") + "</div>";
}

function bar(v, max, col) {
  return "<div class='mini'><i style='width:" + Math.max(1, Math.min(100, v / (max || 1) * 100))
    + "%;background:" + (col || "var(--acc)") + "'></i></div>";
}

/* ---------------------------------------------------------------- serie mensili */
/* I mesi coperti dai dati. Vanno presi dall'UNIONE di ricavi e acquisti, non dai soli
   ricavi: con i dati reali dell'ingestione Aruba i ricavi possono essere assenti
   (manca il POS) mentre gli acquisti ci sono tutti. Leggendo i soli ricavi la lista
   tornava vuota e ogni vista che ci costruisce sopra un selettore di mese moriva su
   `ms[0].slice(...)`: un crash a valle causato dal dato mancante a monte. */
function mesi(nMax) {
  const set = new Set();
  for (const x of D.ricavi || []) set.add(x.data.slice(0, 7));
  for (const f of D.acquisti || []) set.add(f.data.slice(0, 7));
  if (!set.size && D.meta && D.meta.periodo) set.add(D.meta.periodo.a.slice(0, 7));
  const arr = [...set].sort();
  return nMax ? arr.slice(-nMax) : arr;
}

/* mesi coperti da un range di date: le serie per referenza hanno
   granularita' mensile, quindi vanno agganciate al periodo per mese, non per giorno. */
function ymsIn(r) {
  const out = mesi().filter(m => m >= r.from.slice(0, 7) && m <= r.to.slice(0, 7));
  return out.length ? out : [r.to.slice(0, 7)];
}

/* finestra da mese a mese, inclusiva: serve alle due sezioni di ricerca A/B */
function ymWindow(ymA, ymB) {
  if (ymA > ymB) { const t = ymA; ymA = ymB; ymB = t; }
  const y = +ymB.slice(0, 4), m = +ymB.slice(5, 7);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const from = ymA + "-01", to = ymB + "-" + String(lastDay).padStart(2, "0");
  const gg = Math.round((dparse(to) - dparse(from)) / 864e5) + 1;
  return { from, to, gg, ymA, ymB };
}

function referenzeIn(w) { return D.referenze.filter(x => x.ym >= w.from.slice(0, 7) && x.ym <= w.to.slice(0, 7)); }

/* Le referenze hanno granularita' MENSILE. Una finestra di 7 giorni non puo'
   prendersi il mese intero, altrimenti il tab "referenze" su 7 giorni mostrerebbe
   numeri 4 volte piu' grandi dei ricavi dello stesso periodo. Qui si calcola la
   frazione di ogni mese effettivamente coperta dalla finestra e si scala. */
function ymOverlap(ym, w) {
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7);
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mFrom = ym + "-01", mTo = ym + "-" + String(dim).padStart(2, "0");
  const from = w.from > mFrom ? w.from : mFrom;
  const to = w.to < mTo ? w.to : mTo;
  if (from > to) return 0;
  const gg = Math.round((dparse(to) - dparse(from)) / 864e5) + 1;
  return gg / dim;
}

/* Quota di mese pesata sui RICAVI REALI, per centro di lavoro.
   La quota per giorni (ymOverlap) e' sbagliata per le referenze: il fatturato non e'
   uniforme dentro il mese (sabato pesa 1.55, martedi 0.68) e il Lido chiude nov-mar.
   Una settimana di agosto non vale 7/31 di agosto. Con la quota per giorni il tab
   Referenze mostrava -34.9% di fatturato rispetto al tab Ricavi sullo stesso periodo.
   Le referenze derivano dal fatturato mensile di ogni centro, quindi la scala corretta
   e' la frazione di quel fatturato effettivamente caduta nella finestra. */
let RIC_IDX = null;
function ricIdx() {
  if (RIC_IDX) return RIC_IDX;
  RIC_IDX = {};
  for (const x of D.ricavi) {
    const k = x.data.slice(0, 7) + "|" + x.centro;
    const o = RIC_IDX[k] || (RIC_IDX[k] = { tot: 0, rows: [] });
    o.tot += x.imponibile; o.rows.push(x);
  }
  return RIC_IDX;
}
function ymRevOverlap(ym, centro, w) {
  const o = ricIdx()[ym + "|" + centro];
  if (!o || !o.tot) return ymOverlap(ym, w); // nessun ricavo noto: fallback sui giorni
  let s = 0;
  for (const x of o.rows) if (x.data >= w.from && x.data <= w.to) s += x.imponibile;
  return s / o.tot;
}

/* aggregazione referenze su una finestra: per piatto, quota pesata sui ricavi */
function refAgg(w) {
  const fr = {}, out = {};
  for (const x of referenzeIn(w)) {
    const ck = x.ym + "|" + x.centro;
    if (fr[ck] == null) fr[ck] = ymRevOverlap(x.ym, x.centro, w);
    const f = fr[ck];
    if (!f) continue;
    const k = x.piatto;
    const o = out[k] || (out[k] = { piatto: x.piatto, centro: x.centro, cat_menu: x.cat_menu,
      qty: 0, fatturato: 0, margine: 0 });
    o.qty += x.qty * f; o.fatturato += x.fatturato * f; o.margine += x.margine * f;
  }
  return Object.values(out);
}

/* ------------------------------------------------------------ merceologia */
/* Gerarchia MACRO > categoria > sottocategoria > gruppo > referenza sulle righe di
   acquisto. La categoria e' quella del PRODOTTO (tassonomia), non del fornitore:
   e' la correzione che tira l'Olio EVO fuori da "Ortofrutta".

   MACRO (FOOD/BEVERAGE/ATTREZZATURE E MATERIALI/MARKETING E COMUNICAZIONE/MANUTENZIONI/UTENZE/
   FORNITURE GENERALI, D-079 e D-092)
   non e' un livello nuovo di classificazione:
   e' un RAGGRUPPAMENTO delle categorie, e ogni categoria appartiene a UNA macro.
   Per questo la somma delle macro e' la spesa totale e non c'e' doppio conteggio.
   Serve perche' "quanto spendo di cibo" oggi richiede di sommare a mente 9 voci,
   ed e' l'unico modo di tenere utenze e servizi FUORI dal food cost.

   GRUPPO e' il quarto livello dentro la sottocategoria (Pesce > Molluschi
   cefalopodi > Polpo). Arriva calcolato dal server sulla riga (`r.gruppo`): non si
   ricalcola qui perche' la stessa riga non puo' avere due gruppi diversi a seconda
   di chi la guarda. `null` = sottocategoria senza dettaglio, e la vista salta il
   livello invece di mostrare uno strato con una sola voce vuota. */
const MACRO_MAPPA = (D.merceologia && D.merceologia.macro && D.merceologia.macro.mappa) || {};
const MACRO_ORDINE = (D.merceologia && D.merceologia.macro && D.merceologia.macro.ordine) || [];
const MACRO_NC = (D.merceologia && D.merceologia.macro && D.merceologia.macro.non_classificato)
  || "NON CLASSIFICATO";
const EMO = (D.merceologia && D.merceologia.emoji) || {};
/* L'emoji si chiede per NOME al dizionario che viaggia una volta nel payload.
   Non e' sulla riga: 59.000 righe x un'icona ripetuta sarebbero ~1 MB inutili. */
const emoMacro = k => (EMO.macro || {})[k] || "";
const emoCat = k => (EMO.categorie || {})[k] || "";
const emoSub = k => (EMO.sottocategorie || {})[k] || "";
const emoGrp = k => (EMO.gruppi || {})[k] || "";
const macroDiCat = c => (!c || c === "Non classificato") ? MACRO_NC : (MACRO_MAPPA[c] || "FORNITURE GENERALI");

/* UNITA' DI RIFERIMENTO di un prodotto (D-064): l'unita' in cui una PERSONA registra
   quantita' e prezzi di quel prodotto. La propone il promemoria del pannello Referenze e
   la precompila l'ingrediente di una scheda di Tracciabilita'.
   Regola: eccezione del cliente per (descrizione, fornitore) -> la sua unita'; altrimenti
   FOOD -> KG, BEVERAGE -> LT; altrimenti null, e chi chiama tiene il comportamento di prima.
   NON tocca i fatti della fattura: quantita', EUR/UM, Benchmark e alert restano nell'unita'
   scritta dal fornitore (D-028, D-057). Rietichettare senza convertire trasformerebbe un
   EUR/CT in EUR/KG lasciando lo stesso numero: un errore grande quanto il peso del collo.
   Le eccezioni sono input umano e stanno in Neon (`unita_riferimento`), non in git, perche'
   sono descrizioni e fornitori presi dalle fatture. Arrivano con /api/prezzi_base
   (boot.js -> window.UNITA_RIF_DB, righe [descrizione, fornitore, unita]) e si confrontano
   ALLA LETTURA: la fattura nuova che contiene un'eccezione la prende senza alcun passaggio.
   Confronto normalizzato (maiuscole, spazi e a capo, apostrofi, lotto nel testo, forma
   societaria: nel suo elenco il cliente ha lo stesso fornitore sia S.A.S. sia S.R.L.), MAI
   sulla sola descrizione: "BASILICO" a pezzi da un fornitore puo' essere a KG da un altro. */
const UNITA_MACRO = { FOOD: "KG", BEVERAGE: "LT" };
/* Le macro del food & beverage: le sole che hanno un'unita' di riferimento */
const MACRO_FB = Object.keys(UNITA_MACRO);
const _urTesto = s => String(s == null ? "" : s).toUpperCase()
  .replace(/[\u2018\u2019\u0060\u00b4^]/g, "'").replace(/\s+/g, " ").trim();
const _urForn = s => _urTesto(String(s == null ? "" : s).replace(/\./g, ""))
  .replace(/\b(SRLS|SRL|SAS|SNC|SPA|SAPA)\b/g, " ").replace(/,/g, " ").replace(/\s+/g, " ").trim();
/* Il lotto scritto nella descrizione cambia a ogni consegna ("Miscela Caffe' Extrabar //
   Lotto Crt/143"): se restasse nel confronto, l'eccezione smetterebbe di scattare dalla
   consegna dopo, senza avvisare. Si toglie da LOTTO in poi, con il "//" che lo precede;
   se non resta nulla vale il testo intero. */
const _urDesc = s => {
  const t = _urTesto(s), x = t.replace(/\s*(?:\/\/\s*)?\bLOTTO(?![A-Z]).*$/, "").trim();
  return x || t;
};
const urChiave = (desc, forn) => _urDesc(desc) + "|" + _urForn(forn);
let _urIdx = null;
/* `descrizioni`: una stringa, o l'elenco delle descrizioni in fattura di una referenza.
   Se piu' descrizioni hanno eccezioni DISACCORDI non si sceglie a caso: vale la macro. */
function unitaRif(descrizioni, fornitore, macro) {
  if (!_urIdx) {
    _urIdx = new Map();
    for (const e of (Array.isArray(window.UNITA_RIF_DB) ? window.UNITA_RIF_DB : [])) {
      if (!(e && e[0] && e[2])) continue;
      /* Due righe dell'elenco che dopo la normalizzazione coincidono con unita' diverse
         (lo stesso prodotto a due lotti, segnato una volta PZ e una KG): non vince l'ordine
         di arrivo, che dal database non e' garantito. La chiave resta vuota e vale la macro. */
      const k = urChiave(e[0], e[1]), u = _urTesto(e[2]);
      _urIdx.set(k, _urIdx.has(k) && _urIdx.get(k) !== u ? "" : u);
    }
  }
  const trovate = new Set();
  for (const d of [].concat(descrizioni || [])) {
    const u = _urIdx.get(urChiave(d, fornitore));
    if (u) trovate.add(u);
  }
  if (trovate.size === 1) return [...trovate][0];
  return UNITA_MACRO[macro] || null;
}

/* ------------------------------------------------- prezzi pagati (D-065) */
/* Stessi filtri delle serie di prezzo del notturno (build_reale.js): senza, il minimo di
   una referenza sarebbe un omaggio passato a 1 centesimo o una resa, e il medio un totale
   diviso per righe senza quantita'. Solo la `classe` (merce/servizio) non arriva qui. */
const OMAGGIO_EUR = (D.alert_meta && D.alert_meta.omaggio_soglia_eur) || 0.05;
function prezzoRiga(r) {
  if (r.nc || !(r.qty > 0) || !(r.totale > OMAGGIO_EUR)) return null;
  const p = r.totale / r.qty;
  return isFinite(p) && p > 0 ? p : null;
}
/* UM vuota o "N/D" e' un buco, non un'unita': gruppo a parte, come nel notturno.
   In cache: le unita' distinte sono poche decine, le righe 59.000 (D-039). */
const UM_ND = "(non indicata)";
const _umCache = new Map();
const umNorm = x => {
  let u = _umCache.get(x);
  if (u === undefined) {
    const s = String(x == null ? "" : x).trim().toUpperCase();
    u = (!s || s === "N/D" || s === "ND") ? UM_ND : s;
    _umCache.set(x, u);
  }
  return u;
};
/* Riga che copre meta' della merce del giorno (`rappr` in build_reale.js): e' un prezzo
   scritto davvero in fattura. La media pesata darebbe un prezzo che nessuno ha pagato. */
function rigaMediana(righe) {
  const q = righe.reduce((s, r) => s + r.qty, 0);
  const ord = righe.slice().sort((a, b) => a.totale / a.qty - b.totale / b.qty);
  let cum = 0, scelta = ord[0];
  for (const r of ord) { scelta = r; cum += r.qty; if (cum >= q / 2) break; }
  return scelta;
}
const _pxPunto = r => ({ p: r.totale / r.qty, d: r.data, f: r.fornitore });
/* Il grafico della scheda Referenze (D-066): un punto per giorno, dalle STESSE righe dei
   quattro prezzi. Il prezzo del giorno e' quello dell'ULTIMO PREZZO (rigaMediana); `lo` e
   `hi` sono il piu' basso e il piu' alto della giornata, cosi' massimo e minimo della scheda
   stanno sul grafico anche quando cadono in un giorno con altre righe. Si calcola solo per
   la referenza aperta, non per tutte a ogni render (D-039). */
function prezziPerGiorno(righe) {
  const g = new Map();
  for (const r of righe) { const a = g.get(r.data); if (a) a.push(r); else g.set(r.data, [r]); }
  return [...g.keys()].sort().map(d => {
    const rr = g.get(d), m = rigaMediana(rr);
    let lo = Infinity, hi = -Infinity;
    for (const r of rr) { const p = r.totale / r.qty; if (p < lo) lo = p; if (p > hi) hi = p; }
    /* \`r\` = la riga del prezzo mostrato, \`righe\` = quelle del giorno (riferimenti, non copie, D-039):
       portano idSdi e numero, cioe' la fattura da aprire (Confronto prezzi, D-103) */
    return { d, p: m.totale / m.qty, lo, hi, n: rr.length, forn: [...new Set(rr.map(r => r.fornitore))], r: m, righe: rr };
  });
}
/* Un gruppo per unita' di misura: prezzi al KG e al PZ non stanno nella stessa scala.
   Per primo il gruppo con la spesa piu' alta; quello senza unita' sempre in fondo. */
function prezziDi(px) {
  return Object.values(px).map(b => ({
    unita: b.unita, n: b.n, tot: b.tot, qty: b.qty, medio: b.tot / b.qty,
    min: _pxPunto(b.min), max: _pxPunto(b.max), ult: _pxPunto(rigaMediana(b.ult)),
    righe: b.righe,
  })).sort((a, b) => (a.unita === UM_ND) - (b.unita === UM_ND) || b.tot - a.tot);
}

/* Il nome della zona "non lo so" (D-089), dal payload: la vista la mette in fondo e la segna. */
const ZONA_ND = (D.merceologia && D.merceologia.zona_fallback) || null;
/* Le zone di ogni gruppo che ne ha, nell'ordine del config: la tendina offre solo queste. */
const ZONE_GRP = (D.merceologia && D.merceologia.zone) || {};

/* ZONA ASSEGNATA A MANO (D-090). La riga che non dice da dove viene finisce in «Categoria non
   riconosciuta»; il cliente la assegna da Articoli e la scelta vale anche per le fatture che
   arriveranno. Sta su Neon (`zona_manuale`) come le eccezioni dell'unita' di riferimento, e
   come loro si applica ALLA LETTURA, con la stessa chiave (descrizione + fornitore
   normalizzati, `urChiave`): la fattura nuova la prende senza passare dal Pi. La scelta
   umana vince sulla zona letta dalla descrizione. Una zona che il gruppo non ha piu' in
   config non vale; due righe che dopo la normalizzazione coincidono con zone diverse non
   decidono niente (vale la zona automatica), come in `unitaRif`. */
let _zmIdx = null;
function zonaManuale(gruppo, desc, forn) {
  if (!_zmIdx) {
    _zmIdx = new Map();
    for (const e of (Array.isArray(window.ZONE_MAN_DB) ? window.ZONE_MAN_DB : [])) {
      if (!(e && e[0] && e[1] && e[3])) continue;
      const k = e[0] + "\u0000" + urChiave(e[1], e[2]);
      _zmIdx.set(k, _zmIdx.has(k) && _zmIdx.get(k) !== e[3] ? "" : e[3]);
    }
  }
  const z = _zmIdx.get(gruppo + "\u0000" + urChiave(desc, forn));
  return z && (ZONE_GRP[gruppo] || []).indexOf(z) >= 0 ? z : null;
}
/* Dopo un salvataggio la memoria del browser segue cio' che il server dice di aver scritto
   (`scritto`, righe [gruppo, descrizione, fornitore, zona|null]), mai cio' che sperava. */
function zonaManualeScritta(righe) {
  if (!Array.isArray(window.ZONE_MAN_DB)) window.ZONE_MAN_DB = [];
  const db = window.ZONE_MAN_DB;
  for (const [g, d, f, z] of righe || []) {
    const k = g + "\u0000" + urChiave(d, f);
    for (let i = db.length - 1; i >= 0; i--)
      if (db[i][0] + "\u0000" + urChiave(db[i][1], db[i][2]) === k) db.splice(i, 1);
    if (z) db.push([g, d, f, z]);
  }
  _zmIdx = null;
  _biVer++;                      // la zona sposta la riga in un altro confronto (D-098)
}
/* UNITA' DI MISURA ASSEGNATA A MANO (D-093). La riga con UM vuota o «N/D» non dice in che cosa
   e' contata la sua quantita': i suoi prezzi finivano in «UM n.d.», fuori da ogni confronto, e
   frutta e verdura la scartavano. Il cliente la sceglie da Articoli › Non classificato › «Unità
   di misura mancante», per descrizione + fornitore (`urChiave`, come zona e unita' di
   riferimento), e la scelta vale anche per le fatture che arriveranno. Sta su Neon
   (`unita_manuale`) e si applica qui, UNA volta sulle righe: cosi' la vedono tutte le viste che
   leggono `r.unita` (prezzi, quantita', confronto, frutta e verdura) senza che ciascuna debba
   ricordarsene. Riempie un buco e basta: una riga che un'unita' ce l'ha la tiene, perche'
   rietichettarla senza convertire sbaglierebbe il prezzo di un fattore (D-064). L'unita' scritta
   in fattura resta su `r.umFatt`. Non tocca cio' che calcola il notturno (alert, benchmark del
   payload): li' la riga resta senza unita' finche' build_reale.js non legge questa tabella. */
let _umIdx = null;
function unitaManuale(desc, forn) {
  if (!_umIdx) {
    _umIdx = new Map();
    for (const e of (Array.isArray(window.UNITA_MAN_DB) ? window.UNITA_MAN_DB : [])) {
      if (!(e && e[0] && e[2])) continue;
      const k = urChiave(e[0], e[1]), u = _urTesto(e[2]);
      /* due righe che dopo la normalizzazione coincidono con unita' diverse: non decide nessuna */
      _umIdx.set(k, _umIdx.has(k) && _umIdx.get(k) !== u ? "" : u);
    }
  }
  return _umIdx.get(urChiave(desc, forn)) || null;
}
/* Gruppi che si comprano sempre a peso (07/10, richiesta del cliente: «polpi e calamari unità
   sempre in Kg»): senza unita' in fattura prendono KG da soli, senza passare dall'elenco. La
   scelta a mano, se c'e', vince. Come sopra, una riga che un'unita' ce l'ha la tiene. */
const UNITA_GRUPPO = { "Polpo": "KG", "Calamaro e totano": "KG" };
function applicaUnitaMan() {
  for (const r of _RIGHE) {
    if (r.umFatt === undefined) {
      if (umNorm(r.unita) !== UM_ND) continue;       // la fattura un'unita' ce l'ha: non si tocca
      r.umFatt = r.unita == null ? null : r.unita;
    }
    const u = unitaManuale(r.descrizione || r.prodotto, r.fornitore);
    const g = u ? null : (UNITA_GRUPPO[r.gruppo] || null);
    r.unita = u || g || r.umFatt;
    if (u) r.umMan = true; else delete r.umMan;
    if (g) r.umGruppo = true; else delete r.umGruppo;
  }
}
applicaUnitaMan();
/* Dopo un salvataggio: la memoria segue `scritto` ([descrizione, fornitore, unita|null]). */
function unitaManualeScritta(righe) {
  if (!Array.isArray(window.UNITA_MAN_DB)) window.UNITA_MAN_DB = [];
  const db = window.UNITA_MAN_DB;
  for (const [d, f, u] of righe || []) {
    const k = urChiave(d, f);
    for (let i = db.length - 1; i >= 0; i--) if (urChiave(db[i][0], db[i][1]) === k) db.splice(i, 1);
    if (u) db.push([d, f, u]);
  }
  _umIdx = null;
  applicaUnitaMan();
  _biVer++;                      // e l'unita' anche
}
/* I prodotti senza unita' in fattura, su TUTTE le fatture e non sul periodo: e' un elenco di
   lavoro, e una riga dell'anno scorso senza unita' sporca i prezzi tanto quanto una di ieri.
   Solo food & beverage (07/10, richiesta del cliente): e' li' che l'unita' decide il prezzo,
   e l'elenco di tutte le macro era lungo migliaia di voci. Una voce per descrizione +
   fornitore; prima quelle ancora da scegliere, poi per spesa. Costa una passata su tutte le
   righe: la vista la chiede solo quando si apre la sottocategoria, e per decidere se mostrarla
   le basta `haSenzaUnita`, che si ferma alla prima. */
const _umDaElencare = r => r.umFatt !== undefined && !r.umGruppo && !!(r.descrizione || r.prodotto)
  && MACRO_FB.indexOf(macroDiCat(r.categoria)) >= 0;
function haSenzaUnita() {
  for (const r of _RIGHE) if (_umDaElencare(r)) return true;
  return false;
}
function senzaUnita() {
  const m = new Map();
  for (const r of _RIGHE) {
    if (!_umDaElencare(r)) continue;
    const desc = r.descrizione || r.prodotto;
    const k = urChiave(desc, r.fornitore);
    let x = m.get(k);
    if (!x) m.set(k, x = { descrizione: desc, fornitore: r.fornitore || "", prodotto: r.prodotto || desc,
      categoria: r.categoria || "Non classificato", sottocategoria: r.sottocategoria || null,
      unita: r.umMan ? r.unita : null, tot: 0, qty: 0, n: 0, ultima: r.data });
    x.tot += r.totale; x.qty += Number(r.qty) || 0; x.n++;
    if (r.data > x.ultima) x.ultima = r.data;
  }
  return [...m.values()].sort((a, b) => (a.unita != null) - (b.unita != null) || b.tot - a.tot);
}
/* Le unita' che la tendina offre: le cinque di tutti i giorni e poi quelle che le fatture usano
   gia', per numero di righe. Mai un testo libero: «Kg» e «KG.» sarebbero due unita' diverse. */
const UNITA_BASE = ["KG", "LT", "PZ", "NR", "CT"];
let _umScelte = null;
function unitaScelte() {
  if (_umScelte) return _umScelte;
  const c = new Map();
  for (const r of _RIGHE) {
    if (r.umFatt !== undefined) continue;
    const u = umNorm(r.unita);
    if (/^[A-Z]{1,6}$/.test(u) && UNITA_BASE.indexOf(u) < 0) c.set(u, (c.get(u) || 0) + 1);
  }
  return (_umScelte = UNITA_BASE.concat([...c.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0])));
}
/* Quantita' per unita' di misura, la piu' grande per prima, "(non indicata)" in fondo. Un
   elenco e non un numero: sommare KG e CT darebbe una cifra che non e' niente. */
function qtaDi(qum) {
  return Object.entries(qum).filter(([, n]) => Math.abs(n) > 1e-9)
    .map(([unita, n]) => ({ unita, n }))
    .sort((a, b) => (a.unita === UM_ND) - (b.unita === UM_ND) || b.n - a.n);
}

function merceoAgg(w) {
  const cats = {};
  for (const r of righeIn(w)) {
    const ck = r.categoria || "Non classificato";
    const c = cats[ck] || (cats[ck] = { k: ck, macro: macroDiCat(r.categoria), tot: 0, n: 0, qum: {}, subs: {} });
    c.tot += r.totale; c.n++;
    const sk = r.sottocategoria || "—";
    const s = c.subs[sk] || (c.subs[sk] = { k: sk, tot: 0, n: 0, qum: {}, grps: {} });
    s.tot += r.totale; s.n++;
    /* Chiave "\u0000" = nessun gruppo previsto per questa sottocategoria. Distinta
       dal gruppo di fallback ("Altri articoli"), che invece e' lavoro da smaltire. */
    const gk = r.gruppo == null ? "\u0000" : r.gruppo;
    const g = s.grps[gk] || (s.grps[gk] =
      { k: r.gruppo == null ? null : r.gruppo, tot: 0, n: 0, qum: {}, zone: {}, refs: {} });
    g.tot += r.totale; g.n++;
    /* QUANTITA' del gruppo (D-089): «quanti polpi ho comprato in questo periodo» chiede chili,
       non euro. Per unita' di misura e mai sommate fra unita' diverse (10 KG e 2 CT non fanno
       12 di niente); le note di credito arrivano col segno meno e la tolgono. */
    const um = umNorm(r.unita), q = Number(r.qty) || 0;
    g.qum[um] = (g.qum[um] || 0) + q;
    /* ...e quella di sottocategoria e categoria: ogni riga dell'albero dice quanto (09/10) */
    s.qum[um] = (s.qum[um] || 0) + q;
    c.qum[um] = (c.qum[um] || 0) + q;
    /* ZONA (D-089): quinto livello, dentro il gruppo (Polpo › Senegal). Arriva dal server sulla
       riga come il gruppo; dove manca, il gruppo non ha zone e la vista salta il livello.
       Quella assegnata a mano (D-090) vince. Per zona si tengono anche le coppie descrizione
       + fornitore: sono l'unita' che il cliente assegna, perche' e' l'unita' che si ricorda. */
    let zona = r.zona == null ? null : r.zona, zman = false;
    if (zona != null) {
      const desc = r.descrizione || r.prodotto;
      const zm = zonaManuale(r.gruppo, desc, r.fornitore);
      if (zm) { zona = zm; zman = true; }
      const z = g.zone[zona] || (g.zone[zona] = { k: zona, tot: 0, n: 0, qum: {}, cop: new Map() });
      z.tot += r.totale; z.n++; z.qum[um] = (z.qum[um] || 0) + q;
      const ck = urChiave(desc, r.fornitore);
      const c = z.cop.get(ck) || { descrizione: desc, fornitore: r.fornitore, man: zman, tot: 0, n: 0, qum: {} };
      c.tot += r.totale; c.n++; c.qum[um] = (c.qum[um] || 0) + q;
      z.cop.set(ck, c);
    }
    /* Chiave case-insensitive: "TARALLI" e "taralli" dello stesso fornitore
       sono lo stesso prodotto. Il nome visualizzato è il primo incontrato.
       Dentro un gruppo con zone la chiave porta anche la zona: una referenza L2 che raccoglie
       polpo del Senegal e della Mauritania diventa due voci, una sotto ciascuna zona. */
    const rk = (zona != null ? zona + "\u0000" : "") + (r.prodotto || "").toUpperCase();
    const rf = g.refs[rk] || (g.refs[rk] =
      { k: r.prodotto, codice: r.codice || null, zona,
        tot: 0, qty: 0, unita: r.unita, n: 0, _forn: new Set(), _desc: new Map(), _px: {} });
    rf.tot += r.totale; rf.qty += r.qty; rf.n++;
    /* Massimo, minimo, medio e ultimo prezzo della scheda (D-065). Si tengono le RIGHE,
       non copie: nessun oggetto nuovo per riga (D-039). A parita' di prezzo vale la
       riga piu' recente, cioe' "l'ultima volta che l'hai pagato cosi'". */
    const p = prezzoRiga(r);
    if (p != null) {
      const um = umNorm(r.unita);
      const b = rf._px[um] || (rf._px[um] =
        { unita: um, tot: 0, qty: 0, n: 0, min: null, pMin: 0, max: null, pMax: 0, d: "", ult: [], righe: [] });
      b.tot += r.totale; b.qty += r.qty; b.n++;
      b.righe.push(r);   // per il grafico della scheda (D-066): riferimenti, non copie
      if (!b.min || p <= b.pMin) { b.min = r; b.pMin = p; }
      if (!b.max || p >= b.pMax) { b.max = r; b.pMax = p; }
      /* le righe arrivano in ordine di data: l'ultimo giorno si azzera solo in avanti */
      if (r.data !== b.d) { b.d = r.data; b.ult.length = 0; }
      b.ult.push(r);
    }
    if (r.fornitore) {
      rf._forn.add(r.fornitore);
      const desc = r.descrizione || r.prodotto;
      if (desc) {
        if (!rf._desc.has(r.fornitore)) rf._desc.set(r.fornitore, new Set());
        rf._desc.get(r.fornitore).add(desc);
      }
    }
  }
  return Object.values(cats).map(c => ({
    k: c.k, macro: c.macro, tot: c.tot, n: c.n, qum: c.qum, qta: qtaDi(c.qum),
    subs: Object.values(c.subs).map(s => {
      const grps = Object.values(s.grps).map(g => {
        const refs = Object.values(g.refs).map(rf => ({
          ...rf,
          fornitori: [...rf._forn],
          descForn: Object.fromEntries([...rf._desc.entries()].map(([k, v]) => [k, [...v]])),
          prezzi: prezziDi(rf._px),
        })).sort((a, b) => b.tot - a.tot);
        return { k: g.k, tot: g.tot, n: g.n, qta: qtaDi(g.qum), refs,
          /* zone in ordine di spesa, "Zona non indicata" sempre in fondo: e' lavoro, non origine */
          zone: Object.values(g.zone).map(z => ({ k: z.k, tot: z.tot, n: z.n, qta: qtaDi(z.qum),
            nd: z.k === ZONA_ND, refs: refs.filter(rf => rf.zona === z.k),
            coppie: [...z.cop.values()].map(c => ({ descrizione: c.descrizione, fornitore: c.fornitore,
              man: c.man, tot: c.tot, n: c.n, qta: qtaDi(c.qum) })).sort((a, b) => b.tot - a.tot) }))
            .sort((a, b) => a.nd - b.nd || b.tot - a.tot),
          /* le zone che si possono scegliere a mano per questo gruppo */
          zoneAmmesse: ZONE_GRP[g.k] || [] };
      }).sort((a, b) => b.tot - a.tot);
      return { k: s.k, tot: s.tot, n: s.n, qta: qtaDi(s.qum), grps,
        /* `refs` piatte restano disponibili: le sottocategorie senza dettaglio
           si disegnano identiche a prima, e nessun numero cambia per il solo
           fatto di aver aggiunto un livello di lettura. */
        refs: grps.reduce((a, g) => a.concat(g.refs), []).sort((a, b) => b.tot - a.tot) };
    }).sort((a, b) => b.tot - a.tot),
  })).sort((a, b) => b.tot - a.tot);
}

/* ------------- benchmark automatico: il prezzo piu' basso fra i fornitori (D-098) */
/* Richiesta del cliente (08/10): «inserire in automatico nel benchmark il prezzo piu' basso di
   acquisto del singolo prodotto tra tutti i fornitori che lo forniscono: tra tutti i polpi del
   Senegal, tra tutti i prosciutti della stessa micro-categoria». Prima valeva solo per frutta e
   verdura, e solo sulla stessa serie (D-065, D-069): la stessa descrizione dello stesso fornitore.
   COSA E' «LO STESSO PRODOTTO» — e' la scelta che decide se l'alert e' vero:
    · CIBO COMPRATO A PESO O A VOLUME (FOOD in KG o LT) dentro una micro-categoria vera: la
      micro-categoria (gruppo), e la zona dove il gruppo ne ha (Polpo › Senegal). Un chilo di crudo
      e' un chilo di crudo, qualunque fornitore lo fatturi: e' il confronto che il cliente chiede.
    · TUTTO IL RESTO — bevande, materiali, cibo a pezzo o a cartone, «Altri articoli», zona non
      riconosciuta: lo STESSO ARTICOLO (stessa descrizione in fattura) fra tutti i fornitori che lo
      vendono. Un bicchiere da 200 cc e uno da 400 cc stanno nella stessa micro-categoria e non sono
      lo stesso prodotto; due gin nemmeno; un PZ di mozzarella da 125 g e uno da 1 kg neppure, e il
      peso del collo non lo sappiamo (domanda 3 al cliente). Messi nello stesso confronto, il
      benchmark sarebbe il piatto piu' economico del catalogo e ogni bicchiere un rincaro falso.
   Sempre nella stessa unita': senza unita' niente benchmark (un prezzo al pezzo contro dei chili).
   Solo le macro della merce (cibo, bevande, attrezzature e materiali): un canone o una bolletta
   non hanno «un fornitore piu' economico» nello stesso senso.
   Il minimo e' quello del PERIODO scelto, ed e' una riga vera di fattura (prezzoRiga: resi, omaggi
   e righe senza quantita' fuori) che porta con se' fornitore, descrizione e data: un benchmark che
   non dice da dove viene e' un'opinione (D-031). E' fragile per costruzione (una consegna sotto
   prezzo sposta tutto), per questo si vede sempre da dove viene. Non si salva mai in prezzi_base:
   e' un calcolo del periodo, non una scelta del cliente. Un benchmark scritto a mano vince sempre:
   `baseManuale(serie)` lo passa la vista, che sa dove sono salvati. */
const MACRO_BENCH = new Set(["FOOD", "BEVERAGE", "ATTREZZATURE E MATERIALI"]);
const GRUPPO_ND = "Altri articoli";           // il gruppo di fallback (config: gruppi.fallback)
const UM_MISURA = new Set(["KG", "LT"]);
const _normD = s => String(s == null ? "" : s).toUpperCase().replace(/\s+/g, " ").trim();
const chiaveSerie = (desc, forn, um) => _normD(forn) + "|" + _normD(desc) + "|" + umNorm(um);
/* Con chi si confronta una riga: "G" = micro-categoria (e zona), "A" = stesso articolo. null =
   nessun benchmark automatico (senza unita', o fuori dalle macro della merce). Ricordata per riga
   (Articoli la chiede per ogni referenza a ogni ridisegno) in una WeakMap, non sulla riga: il
   payload non si sporca. Si butta quando una zona o un'unita' scritte a mano cambiano. */
let _biVer = 0, _biCache = null, _bkVer = 0, _bk = new WeakMap();
function chiaveBench(r) {
  if (_bkVer !== _biVer) { _bk = new WeakMap(); _bkVer = _biVer; }
  let k = _bk.get(r);
  if (k !== undefined) return k;
  k = null;
  const um = umNorm(r.unita), mc = macroDiCat(r.categoria);
  if (um !== UM_ND && MACRO_BENCH.has(mc)) {
    let z = r.zona == null ? null : r.zona;
    if (z != null) { const zm = zonaManuale(r.gruppo, r.descrizione || r.prodotto, r.fornitore); if (zm) z = zm; }
    k = mc === "FOOD" && UM_MISURA.has(um) && r.gruppo && r.gruppo !== GRUPPO_ND && !(z != null && z === ZONA_ND)
      ? "G\u0000" + r.sottocategoria + "\u0000" + r.gruppo + "\u0000" + (z == null ? "" : z) + "\u0000" + um
      : "A\u0000" + _normD(r.descrizione || r.prodotto) + "\u0000" + um;
  }
  _bk.set(r, k);
  return k;
}
/* Il minimo di ogni confronto nel periodo. Una passata sulle righe, ricordata finche' non cambiano
   periodo, zona o unita' scritte a mano: Alert e Articoli la chiedono nello stesso ridisegno. */
function benchIdx(w) {
  const ck = w.from + "|" + w.to + "|" + _biVer;
  if (_biCache && _biCache.ck === ck) return _biCache.idx;
  const idx = new Map();
  for (const r of righeIn(w)) {
    const p = prezzoRiga(r);
    if (p == null) continue;
    const k = chiaveBench(r);
    if (k == null) continue;
    let b = idx.get(k);
    if (!b) {
      const pz = k.split("\u0000");
      idx.set(k, b = { k, gruppo: pz[0] === "G", unita: pz[pz.length - 1],
        nome: pz[0] === "G" ? pz[2] + (pz[3] ? " › " + pz[3] : "") : null,
        p, r, forn: new Set(), desc: new Set() });
    }
    if (p <= b.p) { b.p = p; b.r = r; }                       // a parita', il piu' recente
    b.forn.add(r.fornitore);
    b.desc.add(_normD(r.descrizione || r.prodotto));
  }
  _biCache = { ck, idx };
  return idx;
}
/* Il benchmark automatico di un insieme di righe nella stessa unita' (la referenza aperta in
   Articoli, che puo' avere piu' descrizioni): il piu' basso dei loro confronti. */
function benchDi(righe, w) {
  const idx = benchIdx(w), viste = new Set();
  let best = null;
  for (const r of righe || []) {
    const k = chiaveBench(r);
    if (k == null || viste.has(k)) continue;
    viste.add(k);
    const b = idx.get(k);
    if (b && (!best || b.p < best.p)) best = b;
  }
  return best && benchPunto(best);
}
/* Cio' che la vista scrive accanto al benchmark: quanto, da chi, quando, e contro quanti. */
const benchPunto = b => ({ p: b.p, d: b.r.data, f: b.r.fornitore, desc: b.r.descrizione || b.r.prodotto,
  serie: chiaveSerie(b.r.descrizione || b.r.prodotto, b.r.fornitore, b.r.unita),
  gruppo: b.gruppo, nome: b.nome, nForn: b.forn.size, nArt: b.desc.size });
/* Ogni serie del periodo (fornitore + descrizione + unita', come il notturno) contro il suo
   BENCHMARK (D-113: una sezione sola): quello scritto a mano, se c'e' (`baseManuale(serie)`, lo passa
   la vista), altrimenti il VALORE PIU' BASSO fra i fornitori (D-098). Il valore piu' basso viaggia
   comunque (`auto`, `min`): accanto a un benchmark a mano si legge quanto si poteva spendere.
   Ogni serie porta macro, micro-categoria e zona per la divisione per categoria, le sue righe (sono
   riferimenti, non copie: D-039) per chi ne ricostruisce le tappe, e il prezzo MASSIMO pagato nel
   periodo (`alto`, con la riga di fattura che lo porta): un prezzo vero, non una soglia scritta a
   mano (D-113; il massimo a mano di D-083 non si legge piu'). */
function serieBench(w, baseManuale) {
  const idx = benchIdx(w);
  const S = new Map();
  let senzaUm = 0;
  for (const r of righeIn(w)) {
    if (prezzoRiga(r) == null || !MACRO_BENCH.has(macroDiCat(r.categoria))) continue;
    if (umNorm(r.unita) === UM_ND) { senzaUm++; continue; }
    const desc = r.descrizione || r.prodotto || "";
    const k = chiaveSerie(desc, r.fornitore, r.unita);
    let s = S.get(k);
    if (!s) S.set(k, s = { k, prodotto: desc, nome: r.prodotto, fornitore: r.fornitore,
      unita: umNorm(r.unita), macro: macroDiCat(r.categoria), cat: r.categoria, sub: r.sottocategoria,
      grp: r.gruppo || null, zona: r.zona == null ? null
        : (zonaManuale(r.gruppo, desc, r.fornitore) || r.zona), bk: chiaveBench(r), righe: [] });
    s.righe.push(r);
  }
  const out = [...S.values()].map(s => {
    const R = s.righe;   // in ordine di data: righeIn() e' una fetta di _RIGHE
    let tot = 0, qty = 0, min = R[0], max = R[0];
    for (const r of R) {
      tot += r.totale; qty += r.qty;
      const p = r.totale / r.qty;
      if (p <= min.totale / min.qty) min = r;   // a parita', il piu' recente
      if (p >= max.totale / max.qty) max = r;
    }
    const b = s.bk == null ? null : idx.get(s.bk);
    const auto = b ? benchPunto(b) : null;
    const man = baseManuale ? baseManuale(s) : null;
    const minimo = auto ? auto.p : min.totale / min.qty;
    const base = man > 0 ? man : minimo;
    /* mezzo centesimo: sotto e' arrotondamento della fattura, non un prezzo diverso. Le differenze
       fattura per fattura, (prezzo - benchmark) x quantita': sopra e sotto sommate a parte. */
    let sopra = 0, piu = 0, meno = 0;
    for (const r of R) {
      if (r.totale / r.qty - base > 0.005) sopra++;
      const d = r.totale - base * r.qty;
      if (d > 0) piu += d; else meno += d;
    }
    const ultD = R[R.length - 1].data;
    const ult = _pxPunto(rigaMediana(R.filter(r => r.data === ultD)));
    return { k: s.k, prodotto: s.prodotto, nome: s.nome, fornitore: s.fornitore, unita: s.unita,
      macro: s.macro, cat: s.cat, sub: s.sub, grp: s.grp, zona: s.zona,
      base, manuale: man > 0, man: man > 0 ? man : null, minimo, auto, min: _pxPunto(min), ult, righe: R,
      alto: Object.assign(_pxPunto(max), { r: max }),
      /* il minimo e' di questa stessa serie: «il tuo minimo», non un altro fornitore */
      propria: !!auto && auto.serie === s.k,
      medio: tot / qty, tot, qty, n: R.length, sopra, piu, meno,
      /* quanto hai speso in piu' rispetto a pagarlo sempre al benchmark (il saldo di piu' e meno) */
      extra: tot - base * qty };
  });
  out.senzaUm = senzaUm;
  return out;
}

/* Raggruppa il risultato di `merceoAgg` per MACRO, nell'ordine dichiarato in
   config (non alfabetico: FOOD prima di FORNITURE GENERALI e' una scelta di lettura). Le macro
   dichiarate ma vuote nel periodo non si mostrano: una voce a 0,00 € somiglia a un
   dato mancante. */
function merceoPerMacro(cats) {
  const byM = {};
  for (const c of cats) {
    const m = byM[c.macro] || (byM[c.macro] = { k: c.macro, tot: 0, n: 0, qum: {}, cats: [] });
    m.tot += c.tot; m.n += c.n; m.cats.push(c);
    for (const u in c.qum || {}) m.qum[u] = (m.qum[u] || 0) + c.qum[u];
  }
  for (const k in byM) byM[k].qta = qtaDi(byM[k].qum);
  const ord = MACRO_ORDINE.length ? MACRO_ORDINE : Object.keys(byM).sort();
  const out = [];
  for (const k of ord) if (byM[k]) { out.push(byM[k]); delete byM[k]; }
  /* Una macro che esiste nei dati ma non nell'ordine non viene nascosta: sparire
     senza dirlo e' peggio che comparire in fondo. `check_merceo.js` la fa fallire. */
  for (const k of Object.keys(byM)) out.push(byM[k]);
  return out;
}

/* La "Coda righe non riconosciute" (motore match.js nel browser, codaIn) e' stata tolta il
   06/10 su richiesta del cliente: misurava la REFERENZA canonica (L2, config/tassonomia.json),
   che oggi ha le sole 22 voci dell'MVP, quindi in coda finiva quasi tutta la merce, anche
   quella gia' nella categoria giusta. Le righe senza categoria restano in «Non classificato».
   Il codice e' nella storia di git prima di questo commit. */

/* costi del periodo riclassificati come li chiede il cliente:
   materie prime per categoria + fissi/personale/tassazione/ammortamenti */
function costiCat(w) {
  const out = {};
  const add = (cat, natura, v) => {
    const o = out[cat] || (out[cat] = { cat, natura, importo: 0 });
    o.importo += v;
  };
  for (const r of righeIn(w)) add(r.categoria, "Variabile", r.totale);
  for (const [voce, v] of Object.entries(D.costi_fissi)) {
    const nat = D.fissi_class[voce] || "Struttura";
    add(voce, nat === "Personale" || nat === "Tassazione su lavoro" || nat === "Ammortamenti" ? nat : "Fisso",
      v * w.gg / 30);
  }
  return Object.values(out).sort((a, b) => b.importo - a.importo);
}

/* aggregati di una finestra qualsiasi, riusabili dal confronto A/B */
function aggWindow(w) {
  const ric = ricaviIn(w), rg = righeIn(w);
  const fatt = haRicavi ? sum(ric, x => x.imponibile) : null;
  const materie = sum(rg, x => x.totale);
  const fissi = fissiTot * w.gg / 30;
  const coperti = haRicavi ? sum(ric, x => x.coperti) : null;
  return { w, fatt, materie, fissi, coperti,
    ticket: coperti ? fatt / coperti : null,
    ml: fatt == null ? null : fatt - materie,
    mlPct: fatt ? (fatt - materie) / fatt * 100 : null,
    foodPct: fatt ? materie / fatt * 100 : null,
    ebitda: fatt == null ? null : fatt - materie - fissi,
    ebitdaPct: fatt ? (fatt - materie - fissi) / fatt * 100 : null,
    nFatture: acquistiIn(w).length, ric, rg };
}

function serieMese(nMax) {
  const ms = mesi(nMax);
  const idx = {}; ms.forEach((m, i) => idx[m] = i);
  const fatt = ms.map(() => 0), mat = ms.map(() => 0), cop = ms.map(() => 0);
  for (const x of D.ricavi) { const i = idx[x.data.slice(0, 7)]; if (i != null) { fatt[i] += x.imponibile; cop[i] += x.coperti; } }
  for (const f of D.acquisti) { const i = idx[f.data.slice(0, 7)]; if (i != null) mat[i] += f.totale; }
  return { ms, labels: ms.map(ymLabel), fatt, mat, cop, fissi: ms.map(() => fissiTot) };
}

window.MEDUZA = { D, SESS, puo, eur, num, pct, kEur, esc, escA, urlFattura, linkFattura, sum, byDesc, delta, dlHtml, chart, colTema, legend, bar,
  range, inR, ricaviIn, acquistiIn, righeIn, fissiIn, fissiDettIn, fissiTot, kpis, mesi, serieMese,
  ymsIn, ymWindow, referenzeIn, aggWindow, ymOverlap, ymRevOverlap,
  refAgg, costiCat, START, merceoAgg, merceoPerMacro, ASSENTI, manca, haRicavi,
  emoMacro, emoCat, emoSub, emoGrp, macroDiCat, MACRO_NC, ZONA_ND, zonaManuale, zonaManualeScritta,
  unitaManuale, unitaManualeScritta, senzaUnita, haSenzaUnita, unitaScelte,
  unitaRif, urChiave, UNITA_MACRO, MACRO_FB, UNITA_GRUPPO,
  serieBench, benchDi, chiaveSerie, UM_ND, umNorm, prezziPerGiorno, prezzoRiga,
  CENTRO_COL, CAT_COL, PERIODI, dLabel, ymLabel, END, dparse, isoD, dIT, dtIT,
  getPer: () => PER, setPer: v => { PER = v; },
  getCustom: () => (CUSTOM ? { from: CUSTOM.from, to: CUSTOM.to, gg: CUSTOM.gg } : null),
  setCustom, ancora, LIMITI: LIM,
  perGg };
})();
