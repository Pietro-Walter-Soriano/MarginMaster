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
/* TOTALI PER CATEGORIA (D-129): senza il permesso, al posto della somma di una macro, categoria,
   sottocategoria o micro-categoria si scrive «•••». Il singolo prodotto resta com'e'. */
const VEDE_TOT = puo("totali_categorie");
const TOT_MASCHERA = "<span class='tot-mask' title='Totale per categoria nascosto per il tuo livello: "
  + "lo apre il dirigente da Accessi'>•••</span>";
const totCat = html => VEDE_TOT ? html : TOT_MASCHERA;
/* CATEGORIE NASCOSTE (D-167): quelle che il livello o la persona non vede, scritte dal gate nella pagina. Come i totali
   (D-129) e' una maschera di lettura: le righe di quelle categorie escono dal payload appena caricato (`mascheraCategorie`),
   quindi nessuna vista le somma o le elenca. Il livello 1 e il file senza sessione non nascondono niente. */
const NASCOSTE = new Set(SESS && Array.isArray(SESS.nascoste) ? SESS.nascoste.filter(c => typeof c === "string") : []);

/* ---------------------------------------------------------------- utils */
/* UN FORMATTATORE PER NUMERO DI DECIMALI, RIUSATO. `toLocaleString(locale, opzioni)` ne costruisce uno
   nuovo a ogni chiamata: misurato in Chrome su 60.000 righe, la ricerca in Alert passava 1,8 s solo a
   scrivere euro e numeri. Stesso Intl.NumberFormat, stesse opzioni: stessa stringa, carattere per
   carattere. Un valore che non e' un numero (una stringa) passa dalla strada di prima, che lo lascia
   com'e'. */
const _nf = new Map();
/* MAI PIU' DI DUE DECIMALI (Walter, 29/10: «si ragiona in 2 cifre decimali, MAI 3, solo 2; arrotonda matematicamente»). Il tetto sta
   qui, in un punto solo: num, eur, pct, le quantita' e i pesi passano tutti da nfmt. Intl arrotonda in modo matematico (1,005 → 1,01,
   cosa che toFixed non fa); un valore che non e' un numero passa com'era. */
function nfmt(n, min, max) {
  max = Math.min(max, 2); min = Math.min(min, max);
  if (typeof n !== "number") return n.toLocaleString("it-IT", { minimumFractionDigits: min, maximumFractionDigits: max });
  const k = min * 100 + max;
  let f = _nf.get(k);
  if (!f) _nf.set(k, f = new Intl.NumberFormat("it-IT", { minimumFractionDigits: min, maximumFractionDigits: max }));
  return f.format(n);
}
/* il numero arrotondato a due decimali, per i valori che finiscono in un campo da modificare (1,005 → 1,01; -1,005 → -1,01) */
const r2 = v => v == null || !isFinite(v) ? v : Math.sign(v) * Number(Math.round(Math.abs(v) + "e2") + "e-2");
const eur = (n, dec) => (n == null || isNaN(n) ? "—" : nfmt(n, dec ?? 0, dec ?? 0) + " €");
const num = (n, dec) => (n == null || isNaN(n) ? "—" : nfmt(n, dec ?? 0, dec ?? 0));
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
  { k: "15", lab: "15 giorni", gg: 15 },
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
/* All'apertura 12 mesi, in tutte le sezioni (11/10, richiesta del cliente): era il Trimestre. */
let PER = "365";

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
let FINE_SEZ = null;                     // fine dei preset imposta da una sezione (setFineSezione), o null = l'ultima fattura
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
function giorniPreset(k, to) {
  const p = PERIODI.find(x => x.k === k);
  if (!p.mesi) return p.gg;
  return Math.round((to - meseIndietro(to, p.mesi)) / 864e5) + 1;
}
const perGg = () => CUSTOM ? CUSTOM.gg : giorniPreset(PER, ancora());
/* Fine del periodo osservato: la data "a" scelta, altrimenti l'ultimo giorno di dati.
 * Il cockpit la usa per ancorare i suoi quadranti (D-044). */
const ancora = () => (CUSTOM ? dparse(CUSTOM.to) : FINE_SEZ ? dparse(FINE_SEZ) : END);
/* L'ANCORA DI UNA SEZIONE (Walter, 04/11: in Scontrini «gli ultimi veri 15 giorni disponibili di scontrini»). Di norma i periodi finiscono all'ultima FATTURA
   (END); una sezione che ha una fonte sua, con dati piu' recenti, puo' spostare la fine dei preset sull'ultimo giorno di quella fonte, e solo finche' ci si
   trova dentro: `views2.js` la toglie uscendo. Allarga anche il limite del calendario (LIM.a), che non puo' restare indietro rispetto ai dati che la sezione ha.
   Le altre schermate non la vedono mai: leggono END come prima. */
const LIM_A_ORIG = LIM.a;
/* ...e IL CALENDARIO PUO' ANDARE OLTRE I DATI (Walter, 09/11: in Fatture «il calendario non va oltre la data corrente», e cosi' non si vedono le
   fatture da pagare con scadenza successiva). Una sezione puo' allargare SOLO il limite del calendario (`setLimiteA`), senza spostare la fine dei
   preset: serve a chi guarda date che stanno nel futuro (le scadenze). Uscendone il limite torna quello dei dati. */
let LIM_EXTRA = null;
const _isoOk = iso => typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso);
function _limA() {
  let a = LIM_A_ORIG;
  if (FINE_SEZ && FINE_SEZ > a) a = FINE_SEZ;
  if (LIM_EXTRA && LIM_EXTRA > a) a = LIM_EXTRA;
  LIM.a = a;
}
function setFineSezione(iso) {
  FINE_SEZ = _isoOk(iso) ? iso : null;
  _limA();
}
function setLimiteA(iso) {
  LIM_EXTRA = _isoOk(iso) ? iso : null;
  _limA();
}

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

function intervallo(fine, gg, offset) {
  const to = new Date(fine); to.setDate(to.getDate() - gg * offset);
  // "Tutto" vale 99999 gg: senza questo clamp i costi fissi verrebbero riproporzionati
  // su 99999/30 mesi e l'EBITDA del tab "Tutto" sarebbe -118 milioni.
  if (to < START) return { from: "9999-12-31", to: "9999-12-31", gg: 0 };
  let from = new Date(to); from.setDate(from.getDate() - gg + 1);
  if (from < START) from = new Date(START);
  const ggEff = Math.round((to - from) / 864e5) + 1;
  return { from: isoD(from), to: isoD(to), gg: ggEff };
}
const range = offset => intervallo(ancora(), perGg(), offset); // 0 = corrente, 1 = precedente
const rangePreset = k => { const fine = FINE_SEZ ? dparse(FINE_SEZ) : END; return intervallo(fine, giorniPreset(k, fine), 0); };
const inR = (d, r) => d >= r.from && d <= r.to;

/* Il periodo con cui si confronta, scritto come lo si legge: «al trimestre precedente», «ai 30 giorni precedenti».
   Segue la barra in alto (preset o «Da… a…»). E' l'unico posto che lo scrive: Fatture e Prezzi lo leggono da qui. */
function nomePrec() {
  if (CUSTOM) return CUSTOM.gg === 1 ? "al giorno precedente" : "ai " + CUSTOM.gg + " giorni precedenti";
  return { "15": "ai 15 giorni precedenti", "30": "ai 30 giorni precedenti",
    "90": "al trimestre precedente", "180": "al semestre precedente", "365": "ai 12 mesi precedenti",
    "730": "ai 24 mesi precedenti" }[PER] || "al periodo precedente";
}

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
   l'unita' di misura: quella assegnata a mano (D-093) e il cibo portato in KG col peso letto
   nella descrizione (D-114), tutti e due in `applicaUnita` piu' sotto. */
/* LE «NOTE» DI FATTURA (richiesta del cliente 26/10): righe a 0 € in cui il fornitore scrive un promemoria, non un prodotto
   («*** Note: RITIRARE VUOTI ACQUA E PEDANA»). Non sono articoli e non hanno spesa: restano fuori da Articoli, dai prezzi e dai
   Preventivi e finiscono in un cestino, che le elenca con il link alla fattura. La regola e' automatica per ogni nota, anche
   per quelle che arriveranno: niente scelta a mano, niente tabella. Il testo deve cominciare per «***» o «Note:» E il totale
   essere zero: un prodotto vero a 0 € (un omaggio) non ci finisce. */
const NOTE_CESTINO = [];
const eNotaFattura = rg => {
  if (Math.abs(Number(rg.totale) || 0) >= 0.005) return false;
  const t = String(rg.descrizione || rg.prodotto || "");
  return /^\W*\*{2,}/.test(t) || /^\W*note?\s*:/i.test(t);
};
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
      if (eNotaFattura(rg)) { NOTE_CESTINO.push(rg); continue; }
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
/* le note del periodo, dalla piu' recente: il cestino di Articoli */
function noteCestino(r) {
  return NOTE_CESTINO.filter(x => x.data >= r.from && x.data <= r.to)
    .sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0));
}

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
/* I COSTI FUORI FATTURA (D-242): assicurazioni, commissioni POS, fitto, imposte, rimborsi km... che il cassetto fiscale non vede. Li scrive la gente (tabella
   `costo_extra`, letti da boot.js in COSTI_EXTRA_DB) e a differenza dei fissi delle fatture NON sono una media: un costo cade in una data e pesa nel periodo che la
   contiene (src/costi_extra.js). Entrano qui perche' Conto economico, KPI, Budget e Cruscotto leggono tutti `fissiIn` / `fissiDettIn`: una modifica sola.
   Un costo gia' presente nelle fatture non va registrato due volte: lo dice la pagina («Costi fuori fattura»). */
const COSTI = (typeof window !== "undefined" && window.MEDUZA_COSTI) || null;
const costiExtra = () => (Array.isArray(window.COSTI_EXTRA_DB) ? window.COSTI_EXTRA_DB : []);
function costiExtraIn(r) { return COSTI && r && r.gg > 0 && costiExtra().length ? COSTI.perVoce(costiExtra(), r.from, r.to) : []; }
/* la media annua dei costi fuori fattura, per le proiezioni (Stress test, punto di pareggio): 12 mesi interi che finiscono dove finisce il periodo scelto */
const costiExtraAnnuo = r => (COSTI && r && r.gg > 0 && costiExtra().length ? COSTI.annuoA(costiExtra(), r.to) : 0);
function fissiIn(r) { return fissiTot * r.gg / 30.0 + costiExtraIn(r).reduce((t, x) => t + x.importo, 0); }
function fissiDettIn(r) {
  return Object.entries(D.costi_fissi).map(([k, v]) => ({ voce: k, importo: v * r.gg / 30.0 }))
    .concat(costiExtraIn(r).map(x => ({ voce: x.voce, importo: x.importo, extra: true })));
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
  c.font = "11px -apple-system,Segoe UI,sans-serif"; c.lineWidth = 1;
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
/* EMOJI SCELTE DAL CLIENTE (D-209): vincono su quelle del config. Su Neon (`voce_emoji`), righe [livello, voce, emoji]. */
let _emoIdx = null;
function emoScelta(liv, k) {
  if (!_emoIdx) {
    _emoIdx = new Map();
    for (const e of (Array.isArray(window.EMOJI_DB) ? window.EMOJI_DB : [])) if (e && e[0] && e[1] && e[2]) _emoIdx.set(e[0] + "\u0000" + e[1], e[2]);
  }
  return _emoIdx.get(liv + "\u0000" + k) || "";
}
function emojiScritte(scritto) {
  if (!Array.isArray(window.EMOJI_DB)) window.EMOJI_DB = [];
  const db = window.EMOJI_DB;
  for (const o of scritto || []) {
    for (let i = db.length - 1; i >= 0; i--) if (db[i][0] === o.livello && db[i][1] === o.voce) db.splice(i, 1);
    if (o.emoji) db.push([o.livello, o.voce, o.emoji]);
  }
  _emoIdx = null;
}
const emoMacro = k => emoScelta("macro", k) || (EMO.macro || {})[k] || "";
const emoCat = k => emoScelta("categoria", k) || (EMO.categorie || {})[k] || "";
const emoSub = k => emoScelta("sottocategoria", k) || (EMO.sottocategorie || {})[k] || "";
const emoGrp = k => emoScelta("gruppo", k) || (EMO.gruppi || {})[k] || "";
/* MACRO_MAN: la macro delle categorie create a mano (D-144), che il config non conosce */
let MACRO_MAN = {};
/* LE VOCI CREATE DA SETUP (D-214): macro, categorie, sottocategorie e gruppi che il config non conosce, anche vuoti. Righe [livello, padre, voce,
   macro|null] (`voce_creata`). Le macro create si aggiungono a MACRO_ORDINE (sul posto: chi lo legge vede l'array aggiornato) subito prima di
   «NON CLASSIFICATO»; le categorie create danno la loro macro a macroDiCat. */
const MACRO_ORDINE_CONFIG = MACRO_ORDINE.slice();
function creaLista() { return (Array.isArray(window.CREATE_DB) ? window.CREATE_DB : []).filter(e => e && e[0] && e[2]); }
function applicaCreate() {
  _famIdx = null;
  const nc = MACRO_ORDINE_CONFIG.indexOf(MACRO_NC);
  const base = nc >= 0 ? MACRO_ORDINE_CONFIG.slice(0, nc) : MACRO_ORDINE_CONFIG.slice();
  const coda = nc >= 0 ? MACRO_ORDINE_CONFIG.slice(nc) : [];
  const nuove = creaLista().filter(e => e[0] === "macro" && base.indexOf(e[2]) < 0).map(e => e[2]);
  MACRO_ORDINE.length = 0;
  MACRO_ORDINE.push(...base, ...nuove, ...coda);
  macroCreate();
}
/* la macro delle categorie create da Setup: va rimessa ogni volta che MACRO_MAN si rifa' (classeManuale, applicaClassi) */
function macroCreate() {
  for (const e of creaLista()) if (e[0] === "categoria" && e[3] && !MACRO_MAPPA[e[2]]) MACRO_MAN[e[2]] = e[3];
}
function creaScritte(scritto) {
  if (!Array.isArray(window.CREATE_DB)) window.CREATE_DB = [];
  const db = window.CREATE_DB;
  for (const o of scritto || []) {
    for (let i = db.length - 1; i >= 0; i--) if (db[i][0] === o.livello && (db[i][1] || "") === (o.padre || "") && db[i][2] === o.voce) db.splice(i, 1);
    if (o.azione === "crea") db.push([o.livello, o.padre || "", o.voce, o.macro || null, o.comporta || null]);
  }
  _alberoC = null;
  applicaCreate();
  applicaClassi();
  applicaUnita();
  _biVer++;
}
/* LA FAMIGLIA DI UNA MACRO (D-215). Il programma trattava le macro per nome: FOOD e' cibo (kg, peso nella descrizione, benchmark per gruppo),
   BEVERAGE bevande (litri), ATTREZZATURE E MATERIALI ha il benchmark; le altre sono solo spesa. Una macro creata da Setup sceglie a quale
   famiglia appartiene e da quel momento e' trattata ESATTAMENTE come quella: ogni controllo "e' cibo / e' merce / ha l'unita'" passa da qui. */
let _famIdx = null;
function famMacro(m) {
  if (!_famIdx) {
    _famIdx = new Map();
    for (const e of creaLista()) if (e[0] === "macro" && e[4]) _famIdx.set(e[2], e[4]);
  }
  return _famIdx.get(m) || m;
}
const eCreata = (liv, padre, voce) => creaLista().some(e => e[0] === liv && (e[1] || "") === (padre || "") && e[2] === voce);
const macroDiCat = c => (!c || c === "Non classificato") ? MACRO_NC
  : (MACRO_MAPPA[c] || MACRO_MAN[c] || "FORNITURE GENERALI");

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
/* MEMOIZZATA (D-225). Normalizzare costa sette espressioni regolari, e le passate sulle righe (classi, unita', peso, escluse, cestino) la
   chiedevano per OGNI riga, ogni volta: su 60.000 righe, 120 ms a ogni rilettura. Le coppie descrizione+fornitore distinte sono poche
   migliaia (una per prodotto), e il risultato dipende solo dai due testi: si ricorda per fornitore, poi per descrizione. Tetto a 50.000
   voci: oltre, si svuota (un uso anomalo non fa crescere la memoria senza limite). */
const _urMemo = new Map();
const _urMemoF = new Map();
function urChiave(desc, forn) {
  const f = forn == null ? "" : forn;
  let mf = _urMemo.get(f);
  if (mf === undefined) {
    if (_urMemo.size > 5000) { _urMemo.clear(); _urMemoF.clear(); }
    _urMemo.set(f, mf = new Map());
    _urMemoF.set(f, "|" + _urForn(f));
  }
  const d = desc == null ? "" : desc;
  let k = mf.get(d);
  if (k === undefined) {
    if (mf.size > 50000) mf.clear();
    mf.set(d, k = _urDesc(d) + _urMemoF.get(f));
  }
  return k;
}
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
  return UNITA_MACRO[famMacro(macro)] || null;
}

/* ------------------------------------------------- prezzi pagati (D-065) */
/* Stessi filtri delle serie di prezzo del notturno (build_reale.js): senza, il minimo di
   una referenza sarebbe un omaggio passato a 1 centesimo o una resa, e il medio un totale
   diviso per righe senza quantita'. Solo la `classe` (merce/servizio) non arriva qui. */
const OMAGGIO_EUR = (D.alert_meta && D.alert_meta.omaggio_soglia_eur) || 0.05;
/* D-176: il prezzo unitario di una riga e' quello SCRITTO in fattura (colonna PrezzoUnitario), non totale/qty: il totale e'
   arrotondato al centesimo, e dividerlo per la quantita' sporca la terza cifra (3,456 diventa 3,461). Il payload porta `pu`
   solo dove serve (build_reale.js `puRiga`): la riga senza `pu` e' quella in cui totale/qty coincide col dichiarato, o in cui
   uno sconto di riga rende il dichiarato diverso dal pagato (D-030). Una riga passata in KG (D-114) ha la quantita' moltiplicata
   per `kgU`: il dichiarato, riferito all'unita' della fattura, si divide per lo stesso peso. */
const prezzoUnit = r => (r.pu > 0 ? (r.kgU ? r.pu / r.kgU : r.pu) : r.totale / r.qty);
function prezzoRigaBase(r) {
  if (r.nc || !(r.qty > 0) || !(r.totale > OMAGGIO_EUR)) return null;
  const p = prezzoUnit(r);
  return isFinite(p) && p > 0 ? p : null;
}
/* FATTURE ESCLUSE DAI PREZZI (D-154). Richiesta del cliente (19/10): poter escludere delle fatture per non
   inquinare i dati con «errori di prezzo» (un prezzo battuto male dal fornitore, un'unita' sbagliata). Si
   esclude la fattura intera, per id SdI. Vale come per un omaggio o una resa: la riga NON e' un prezzo pagato
   (minimo, massimo, medio, benchmark, grafico, variazioni e food cost la saltano), ma la fattura e' vera: la
   spesa e le quantita' restano nei totali, che devono tornare con l'XML. Sta su Neon (`fattura_esclusa`) e si
   applica qui alla lettura; il notturno sul Pi (alert dei prezzi) non la legge ancora. */
const _ESC = new Map();                       // id SdI (testo) -> motivo | null
function applicaEscluse() {
  _ESC.clear();
  for (const e of (Array.isArray(window.FATT_ESCLUSE_DB) ? window.FATT_ESCLUSE_DB : []))
    if (e && e[0] != null && e[0] !== "") _ESC.set(String(e[0]), e[1] || null);
}
/* SINGOLE RIGHE ESCLUSE (D-175). Una riga sbagliata dentro una fattura che contiene anche lo stesso articolo col
   prezzo giusto: si toglie la riga, non la fattura. Identita' = fattura + descrizione (maiuscola, spazi singoli) +
   totale in centesimi, la stessa che salva il server e legge il notturno. La chiave si calcola una volta per riga. */
const _RESC = new Map();                      // chiave riga -> motivo | null
const normDescEsc = s => String(s == null ? "" : s).toUpperCase().replace(/\s+/g, " ").trim();
const chiaveRiga = (sdi, desc, cent) => String(sdi) + "\u0001" + normDescEsc(desc) + "\u0001" + cent;
function chiaveRigaDi(r) {
  if (r._ek === undefined) r._ek = r.sdi != null ? chiaveRiga(r.sdi, r.descrizione || r.prodotto, Math.round(Math.abs(r.totale) * 100)) : null;
  return r._ek;
}
function applicaRigheEscluse() {
  _RESC.clear();
  for (const e of (Array.isArray(window.RIGA_ESCLUSE_DB) ? window.RIGA_ESCLUSE_DB : []))
    if (e && e[0] != null && e[1]) _RESC.set(chiaveRiga(e[0], e[1], e[2]), e[3] || null);
}
const rigaEsclusaSola = r => _RESC.size > 0 && _RESC.has(chiaveRigaDi(r));
/* Il motivo scritto (stringa vuota se non c'e'), o null se la riga non e' esclusa di per se' */
const motivoRigaEsclusa = r => (rigaEsclusaSola(r) ? (_RESC.get(chiaveRigaDi(r)) || "") : null);
const rigaEsclusa = r => (_ESC.size > 0 && r.sdi != null && _ESC.has(String(r.sdi))) || rigaEsclusaSola(r);
function prezzoRiga(r) { return rigaEsclusa(r) ? null : prezzoRigaBase(r); }
/* Dopo un salvataggio: `scritto` = [id SdI, descrizione, centesimi, esclusa, motivo|null], … */
function righeEscluseScritte(voci) {
  if (!Array.isArray(window.RIGA_ESCLUSE_DB)) window.RIGA_ESCLUSE_DB = [];
  const db = window.RIGA_ESCLUSE_DB;
  for (const e of voci || []) {
    const k = chiaveRiga(e[0], e[1], e[2]);
    for (let i = db.length - 1; i >= 0; i--) if (chiaveRiga(db[i][0], db[i][1], db[i][2]) === k) db.splice(i, 1);
    if (e[3]) db.push([String(e[0]), normDescEsc(e[1]), e[2], e[4] || null]);
  }
  applicaRigheEscluse();
  _biVer++;
}
/* Il motivo scritto (stringa vuota se non c'e'), o null se la fattura non e' esclusa */
const fatturaEsclusa = sdi => (sdi != null && _ESC.has(String(sdi)) ? (_ESC.get(String(sdi)) || "") : null);
/* Dopo un salvataggio: la memoria segue `scritto` ([id SdI, esclusa, motivo|null], …) e tutto cio' che dipende dai prezzi si rifa' */
function fattureEscluseScritte(righe) {
  if (!Array.isArray(window.FATT_ESCLUSE_DB)) window.FATT_ESCLUSE_DB = [];
  const db = window.FATT_ESCLUSE_DB;
  for (const e of righe || []) {
    for (let i = db.length - 1; i >= 0; i--) if (String(db[i][0]) === String(e[0])) db.splice(i, 1);
    if (e[1]) db.push([String(e[0]), e[2] || null]);
  }
  applicaEscluse();
  _biVer++;                      // minimo, benchmark, albero e confronto cambiano (D-098)
}
applicaEscluse();
applicaRigheEscluse();
/* UM vuota o "N/D" e' un buco, non un'unita': gruppo a parte, come nel notturno.
   In cache: le unita' distinte sono poche decine, le righe 59.000 (D-039). */
const UM_ND = "(non indicata)";
const _umCache = new Map();
const umNorm = x => {
  let u = _umCache.get(x);
  if (u === undefined) {
    const s = String(x == null ? "" : x).trim().toUpperCase();
    /* «UNITA» scritta in fattura (senza accento) e' un pezzo: PZ (Walter, 31/10). «UNITÀ» con l'accento e' il pezzo singolo di D-139. */
    u = (!s || s === "N/D" || s === "ND") ? UM_ND : s === "UNITA" ? "PZ" : s;
    _umCache.set(x, u);
  }
  return u;
};
/* Riga che copre meta' della merce del giorno (`rappr` in build_reale.js): e' un prezzo
   scritto davvero in fattura. La media pesata darebbe un prezzo che nessuno ha pagato. */
function rigaMediana(righe) {
  const q = righe.reduce((s, r) => s + r.qty, 0);
  const ord = righe.slice().sort((a, b) => prezzoUnit(a) - prezzoUnit(b));
  let cum = 0, scelta = ord[0];
  for (const r of ord) { scelta = r; cum += r.qty; if (cum >= q / 2) break; }
  return scelta;
}
const _pxPunto = r => ({ p: prezzoUnit(r), d: r.data, f: r.fornitore });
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
    for (const r of rr) { const p = prezzoUnit(r); if (p < lo) lo = p; if (p > hi) hi = p; }
    /* \`r\` = la riga del prezzo mostrato, \`righe\` = quelle del giorno (riferimenti, non copie, D-039):
       portano idSdi e numero, cioe' la fattura da aprire (Confronto prezzi, D-103) */
    return { d, p: prezzoUnit(m), lo, hi, n: rr.length, forn: [...new Set(rr.map(r => r.fornitore))], r: m, righe: rr };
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
/* D-143: la zona «Altro» per gruppo (i gamberi senza zona scritta), {gruppo: nome} */
const ZONA_ALTRO = (D.merceologia && D.merceologia.zona_altro) || {};

/* ZONA ASSEGNATA A MANO (D-090). La riga che non dice da dove viene finisce in «Categoria non
   riconosciuta»; il cliente la assegna da Articoli e la scelta vale anche per le fatture che
   arriveranno. Sta su Neon (`zona_manuale`) come le eccezioni dell'unita' di riferimento, e
   come loro si applica ALLA LETTURA, con la stessa chiave (descrizione + fornitore
   normalizzati, `urChiave`): la fattura nuova la prende senza passare dal Pi. La scelta
   umana vince sulla zona letta dalla descrizione. Una zona che il gruppo non ha piu' in
   config non vale; due righe che dopo la normalizzazione coincidono con zone diverse non
   decidono niente (vale la zona automatica), come in `unitaRif`. */
let _zmIdx = null;
/* SOTTOGRUPPI CREATI DAL CLIENTE (D-200). Un gruppo che il config non divide in zone (Mazzancolla) puo' averne
   di proprie, create da Articoli: stesso livello, stessa assegnazione a mano. Le righe che non ci sono ancora
   finiscono in «Senza sottogruppo», in fondo. `zoneGruppo` = zone del config + sottogruppi del cliente. */
const SENZA_SOTT = "Senza sottogruppo";
let _vociIdx = null;
function vociGruppo(g) {
  if (!_vociIdx) {
    _vociIdx = new Map();
    for (const e of (Array.isArray(window.ZONE_VOCI_DB) ? window.ZONE_VOCI_DB : [])) {
      if (!(e && e[0] && e[1])) continue;
      if (!_vociIdx.has(e[0])) _vociIdx.set(e[0], []);
      if (_vociIdx.get(e[0]).indexOf(e[1]) < 0) _vociIdx.get(e[0]).push(e[1]);
    }
  }
  return _vociIdx.get(g) || [];
}
function zoneGruppo(g) {
  const v = vociGruppo(g);
  return v.length ? (ZONE_GRP[g] || []).concat(v.filter(z => (ZONE_GRP[g] || []).indexOf(z) < 0)) : (ZONE_GRP[g] || []);
}
/* la zona della riga come la vede l'utente: quella del server, «Senza sottogruppo» se il gruppo ha sottogruppi
   del cliente e la riga non ne ha, e per ultima la scelta a mano (che vince) */
function zonaRiga(r) {
  let z = r.zona == null ? null : r.zona;
  if (z == null && r.gruppo && vociGruppo(r.gruppo).length) z = SENZA_SOTT;
  if (z != null) { const zm = zonaManuale(r.gruppo, r.descrizione || r.prodotto, r.fornitore); if (zm) z = zm; }
  return z;
}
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
  return z && zoneGruppo(gruppo).indexOf(z) >= 0 ? z : null;
}
/* NOMI SCELTI DAL CLIENTE (D-207). Macro, categoria, sottocategoria e gruppo si possono rinominare da Articoli; il nome scelto e'
   solo il nome MOSTRATO. Il nome di sistema (quello del config e delle regole) resta la chiave di tutto il resto: benchmark scelti,
   sottogruppi, zone, centri di costo, permessi, categorie spostate a mano. Rinominare le chiavi li avrebbe spezzati tutti. Sta su Neon
   (`nome_voce`), righe [livello, padre, voce, nome]: `padre` e' la categoria per una sottocategoria (lo stesso nome puo' stare in
   due categorie), vuoto per gli altri livelli. `nomeVoce` e' l'unico punto che traduce: se non c'e' un nome scelto torna la voce. */
const NOMI_LIV = ["macro", "categoria", "sottocategoria", "gruppo"];
let _nomiIdx = null;
const _nk = (liv, padre, voce) => liv + "\u0000" + (liv === "sottocategoria" ? (padre || "") : "") + "\u0000" + voce;
function nomiMappa() {
  if (!_nomiIdx) {
    _nomiIdx = new Map();
    for (const e of (Array.isArray(window.NOMI_DB) ? window.NOMI_DB : []))
      if (e && NOMI_LIV.indexOf(e[0]) >= 0 && e[2] && e[3]) _nomiIdx.set(_nk(e[0], e[1], e[2]), e[3]);
  }
  return _nomiIdx;
}
function nomeVoce(liv, voce, padre) {
  if (voce == null || voce === "") return voce;
  return nomiMappa().get(_nk(liv, padre, voce)) || voce;
}
/* D-318: filtro della sola vista Articoli. Riconosce anche le voci rinominate in Setup;
   non confonde «Grandi attrezzature e impianti» con tutta la macro Attrezzature e materiali. */
const ARTICOLI_RISERVATE = new Set(["forniture generali", "grandi attrezzature e impianti"]);
const artNome = v => String(v ?? "").trim().replace(/\s+/g, " ").toLowerCase();
let _artNomi, _artRiservate = new Map();
function voceArticoliVisibile(liv, voce) {
  if (!SESS || SESS.livello === 1) return true;
  const nomi = nomiMappa(), k = _nk(liv, "", voce);
  if (_artNomi !== nomi) { _artNomi = nomi; _artRiservate = new Map(); }
  if (!_artRiservate.has(k)) _artRiservate.set(k, ARTICOLI_RISERVATE.has(artNome(voce)) || ARTICOLI_RISERVATE.has(artNome(nomi.get(k))));
  return !_artRiservate.get(k);
}
function categoriaArticoliVisibile(c, m = macroDiCat(c)) {
  return voceArticoliVisibile("categoria", c) && voceArticoliVisibile("macro", m);
}
const rigaArticoliVisibile = r => categoriaArticoliVisibile(r.categoria);
/* Dopo un salvataggio la memoria segue `scritto` ([{ livello, padre, voce, nome|null }]), mai cio' che sperava. */
function nomiScritti(scritto) {
  if (!Array.isArray(window.NOMI_DB)) window.NOMI_DB = [];
  const db = window.NOMI_DB;
  for (const o of scritto || []) {
    const k = _nk(o.livello, o.padre, o.voce);
    for (let i = db.length - 1; i >= 0; i--) if (_nk(db[i][0], db[i][1], db[i][2]) === k) db.splice(i, 1);
    if (o.nome) db.push([o.livello, o.livello === "sottocategoria" ? (o.padre || "") : "", o.voce, o.nome]);
  }
  _nomiIdx = null;
  _biVer++;                        // anche una rinomina può cambiare le voci visibili in Articoli
}
/* Dopo un salvataggio dei sottogruppi la memoria del browser segue cio' che il server dice di aver scritto
   (`scritto`, [{ gruppo, zona, azione, nuovo }]): rinominare porta con se' le assegnazioni, toglierle le cancella,
   come fa il server nella stessa transazione. */
function zoneVociScritte(scritto) {
  if (!Array.isArray(window.ZONE_VOCI_DB)) window.ZONE_VOCI_DB = [];
  if (!Array.isArray(window.ZONE_MAN_DB)) window.ZONE_MAN_DB = [];
  for (const o of scritto || []) {
    const voci = window.ZONE_VOCI_DB, man = window.ZONE_MAN_DB;
    const i = voci.findIndex(e => e[0] === o.gruppo && e[1] === o.zona);
    if (o.azione === "crea") { if (i < 0) voci.push([o.gruppo, o.zona]); continue; }
    if (i >= 0) voci.splice(i, 1);
    if (o.azione === "rinomina") {
      if (!voci.some(e => e[0] === o.gruppo && e[1] === o.nuovo)) voci.push([o.gruppo, o.nuovo]);
      for (const e of man) if (e[0] === o.gruppo && e[3] === o.zona) e[3] = o.nuovo;
    } else {
      for (let j = man.length - 1; j >= 0; j--) if (man[j][0] === o.gruppo && man[j][3] === o.zona) man.splice(j, 1);
    }
  }
  _vociIdx = null; _zmIdx = null;
  _biVer++;                      // il sottogruppo sposta la riga in un altro confronto (D-098)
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
const UNITA_GRUPPO = { "Polpo": "KG", "Calamaro": "KG", "Totano": "KG",
  "Calamaro e totano": "KG" };   // il nome di prima di D-142: vale finche' sul Pi non si riclassifica

/* ================ IL CIBO SI MISURA IN KG: IL PESO LETTO NELLA DESCRIZIONE (D-114) ================
   Richiesta del cliente (11/10): «tutti i cibi devono essere misurati in Kg; questo non vuol dire che se
   l'unità è PZ la cambiamo in KG, bensì che bisogna sempre risalire al peso in ogni fornitura». Le patate
   steakhouse da 2,5 kg pagate 4,30 al pezzo costano 1,72 €/kg, e il «2.5K» sta nella descrizione.
   Quindi una riga FOOD contata a pezzi, cartoni, buste... passa in KG solo se la descrizione dice QUANTO
   PESA UN'UNITA' DELLA FATTURA: quantita' x kg per unita', totale invariato, e il prezzo (totale/qty, D-057)
   diventa €/kg. Rietichettare senza convertire resta vietato (D-064).
   D-028 aveva scartato il formato letto dalla descrizione perche' «fallisce in silenzio sul resto». Qui non
   tace: ogni riga convertita porta il testo da cui viene il peso (`pesoTesto`), la scheda dell'articolo lo
   mostra e riporta all'unita' della fattura con un clic, e quando la lettura non e' univoca NON si converte:
    · «certo»   un peso solo per quell'unita' → KG da solo;
    · «ambiguo» piu' pesi («FIOR DI LATTE 167 G VASC.1KG») o un conteggio che non si sa se li moltiplica
                («12 X 450 GR» contato a PZ, «12PZ 110GR»): resta come in fattura, e il peso lo sceglie una
                persona fra quelli letti;
    · «assente» nessun peso, un intervallo («PESO 4/5KG»), un volume («5LT»), o il peso di una busta contata
                a cartoni («TONNO BUSTA 1KG» a CT): resta come in fattura e KG e' bloccato. Il peso che manca
                non si inventa.
   Nel dubbio l'automatico non prende mai il peso piu' grande: un peso troppo grande abbassa il €/kg, e quel
   prezzo diventerebbe il benchmark (il minimo fra i fornitori, D-098) di tutta la micro-categoria, cioe'
   rincari falsi per tutti gli altri. Un peso troppo piccolo alza il prezzo del solo prodotto, e oltre +150%
   sul benchmark la riga e' gia' «da verificare».
   Solo FOOD: le bevande hanno la loro unita' (LT, D-064) e un materiale non si compra al chilo. Le righe gia'
   a peso in un'altra scrittura (GR, HG, KGM) passano in KG col loro fattore; quelle a volume (LT) restano a
   volume: per i chili servirebbe la densita'. */
const _PD_KG = { KG: 1, KGM: 1, KGS: 1, KGR: 1, KILO: 1, KILI: 1, KILOGRAMMI: 1, KILOGRAMMO: 1, CHILO: 1,
  CHILI: 1, CHILOGRAMMI: 1, K: 1, G: 0.001, GR: 0.001, GRM: 0.001, GRAMMI: 0.001, GRAMMO: 0.001, HG: 0.1,
  ETTO: 0.1, ETTI: 0.1 };
const _PD_VOL = /^(LT|L|LTR|LITRI|LITRO|CL|ML|DL|HL)$/;
const _PD_LT = { LITRI: 1, LITRO: 1, LTR: 1, LT: 1, L: 1, DL: 0.1, CL: 0.01, ML: 0.001 };
/* Le unita' che contano pezzi, per famiglia: la fattura scrive «NR», la descrizione «10PZ X 1KG», ed e' la
   stessa cosa. CT sono i contenitori grandi (cartone, collo, box): un CT contiene le unita' piccole. */
const _PD_FAM = (function () {
  const f = Object.create(null);
  const metti = (k, l) => l.split(" ").forEach(x => { f[x] = k; });
  metti("PZ", "PZ PEZZI PEZZO PCS NR N NUM NUMERO U UN");
  metti("CF", "CF CONF CONFEZIONE CONFEZIONI CONFEZ PACCO PACCHI PAC PK PACK");
  metti("BS", "BS BST BUSTA BUSTE BUSTINA BUSTINE SACCHETTO SACCHETTI");
  metti("VS", "VS VASC VASCH VASCHETTA VASCHETTE");
  metti("SC", "SC SCAT SCATOLA SCATOLE");
  metti("BT", "BT BOTT BOTTIGLIA BOTTIGLIE");
  metti("VA", "VASO VASI VASETTO VASETTI BARATTOLO BARATTOLI LATTA LATTINA");
  metti("SE", "SECCHIO SECCHI SECCHIELLO TANICA TANICHE");
  metti("SA", "SACCO SACCHI");
  metti("MO", "MONO MONOPORZIONE MONOPORZIONI MONOPORZ MONODOSE MONODOSI PORZIONE PORZIONI");
  metti("CT", "CT CRT CART CARTONE CARTONI CTN COLLO COLLI CS BOX FD FARDELLO IMB IMBALLO");
  return f;
}());
/* Il contenitore al plurale davanti al peso («ZUCCHERO BUSTINE 5G»): 5 g e' una delle tante bustine, non
   l'unita' che la fattura conta, se la fattura non conta proprio bustine. */
const _PD_PLURALI = new Set(["BUSTINE", "BUSTE", "SACCHETTI", "VASCHETTE", "MONOPORZIONI", "MONODOSI",
  "PORZIONI", "CONFEZIONI", "PACCHI", "SCATOLE", "BARATTOLI", "VASETTI", "BOTTIGLIE", "SECCHI", "PEZZI"]);
const _PD_N = "(\\d+(?:\\.\\d+)?)", _PD_U = "(KILOGRAMMI|KILO|KILI|KGS|KGM|KG|GRAMMI|GRM|GR|HG|G|K)";
const RE_PD_INT = new RegExp(_PD_N + "(?:\\s*(?:KG|GR|G))?(?:\\s*\\/\\s*|-)" + _PD_N + "(\\s*)" + _PD_U + "(?![A-Z0-9])", "g");
const RE_PD_PESO = new RegExp(_PD_N + "(\\s*)" + _PD_U + "(?![A-Z0-9])", "g");
const RE_PD_PRIMA = /(KGS|KG|GR|K)\.?\s*(\d+(?:\.\d+)?)/g;
const RE_PD_VOLUME = /(\d+(?:\.\d+)?)\s*(LITRI|LITRO|LTR|LT|CL|ML|DL|L)(?![A-Z0-9])/g;
const RE_PD_EST = /(CARTONE|CARTONI|CART|CRT|CTN|CT|COLLO|COLLI|BOX|FD|CS|CONFEZIONE|CONFEZIONI|CONF|CF|SC)\.?\s*[*X:]?\s*(?:DA\s*)?(\d+)(\s*(?:PEZZI|PEZZO|PZ|PCS|NR|BUSTINE|BUSTE|BST|BS|VASCHETTE|VASC|CONF|CF|BOTTIGLIE|BT)(?![A-Z]))?/g;
const RE_PD_SCIOLTI = /(\d+)\s*(PEZZI|PEZZO|PZ|PCS|NR|BUSTINE|BUSTE|BST|VASCHETTE|VASC|MONOPORZIONI|MONOPORZ|MONO|PORZIONI|FETTE|CONFEZIONI|CONF|CF)(?![A-Z])/g;
const _pdTond = kg => Math.round(kg * 1e6) / 1e6;
/* Il valore di un peso scritto: «1.000 GR» col punto delle migliaia sono mille grammi, non uno. */
const _pdKg = (v, unita) => {
  const f = _PD_KG[unita];
  if (f === 0.001 && /^\d{1,3}\.\d{3}$/.test(v)) v = v.replace(".", "");
  const kg = parseFloat(v) * f;
  /* sotto il grammo o sopra il quintale non e' il peso di una confezione */
  return kg >= 0.001 && kg <= 100 ? _pdTond(kg) : null;
};
/* Cosa dice una descrizione, una volta per descrizione (sono migliaia, le righe 59.000): i pesi, con
   l'eventuale «N X» davanti e il contenitore che li porta; i conteggi del cartone («CT*10»); i pezzi
   sciolti («12PZ»); intervalli e volumi, per dire perche' un peso non c'e'. */
const _pdLetture = new Map();
function pesoLetto(desc) {
  const chiave = String(desc == null ? "" : desc);
  let L = _pdLetture.get(chiave);
  if (L) return L;
  /* stessa lunghezza del testo: le posizioni restano quelle della descrizione, e cio' che e' stato letto
     si mostra com'e' scritto in fattura */
  const T = chiave.toUpperCase().replace(/×/g, "X");
  let s = T.replace(/(\d),(?=\d)/g, "$1.");
  const via = (a, b) => { s = s.slice(0, a) + " ".repeat(b - a) + s.slice(b); };
  const lettera = c => c >= "A" && c <= "Z", cifra = c => c >= "0" && c <= "9";
  const tutte = re => { const o = []; let m; re.lastIndex = 0; while ((m = re.exec(s))) o.push(m); return o; };
  L = { pesi: [], esterni: [], sciolti: [], volumi: [], litri: [], intervalli: [] };
  /* 1. Intervalli: «PESO 4/5KG», «(0,8/1,2KG)», «1/1,4KG» sono la pezzatura, non quanto pesa un'unita' */
  for (const m of tutte(RE_PD_INT)) {
    const i = m.index, c = s[i - 1] || " ";
    if (lettera(c) || cifra(c) || c === ".") continue;
    L.intervalli.push(T.slice(i, i + m[0].length).trim());
    via(i, i + m[0].length);
  }
  /* 2. Pesi scritti dopo il numero: «2,5KG», «2.5K», «500 GR», con «N X» davanti se c'e' */
  for (const m of tutte(RE_PD_PESO)) {
    const i = m.index, c = s[i - 1] || " ";
    let fine = i + m[0].length;
    if (s.slice(i, fine) !== m[0]) continue;            // gia' letto come conteggio del peso prima
    /* «K» da sola e' il chilo anche staccata: «2.5K», «2,5 K» (D-136) */
    if (cifra(c) || (lettera(c) && c !== "X")) continue;
    const kg = _pdKg(m[1], m[3]);
    if (kg == null) continue;
    const prima = s.slice(0, i);
    let n = null, tok = null, est = null, a = i, aT = i;   // a: da dove si cancella; aT: da dove si mostra
    /* «12 X 450 GR», «10PZ X 1KG», «BOX*15BST*30G», «4X6X125G»: un conteggio che moltiplica il peso */
    const mm = prima.match(/(\d+)\s*(?:([A-Z]{1,12})\.?\s*)?[X*]\s*$/);
    if (mm) {
      let a0 = prima.length - mm[0].length, resto = s.slice(0, a0), nn = parseInt(mm[1], 10), mc;
      while ((mc = resto.match(/(\d+)\s*[X*]\s*$/))) {
        nn *= parseInt(mc[1], 10); a0 -= mc[0].length; resto = s.slice(0, a0);
      }
      const c0 = s[a0 - 1] || " ";
      const me = resto.match(/(?:^|[^A-Z])([A-Z]{2,12})\.?\s*[*X:]?\s*$/);
      const cartone = !!me && _PD_FAM[me[1]] === "CT";
      /* il conteggio sta da solo, o attaccato a un cartone («CT6X1KG»); «T6X1KG» non e' un conteggio */
      if (!cifra(c0) && c0 !== "." && (!lettera(c0) || cartone) && nn >= 2 && nn <= 1000) {
        n = nn; a = a0; aT = cartone ? resto.length - me[0].length + me[0].indexOf(me[1]) : a0;
        tok = mm[2] && _PD_FAM[mm[2]] ? _PD_FAM[mm[2]] : null;
        est = cartone ? "CT" : null;
      }
    }
    /* «BUSTA DA 1 KG», «VASC.1KG», «BST*200G», «SECCHIO 1,5KG»: il contenitore che pesa tanto; e il
       conteggio scritto dopo, «125G X 8» */
    let plur = false;
    if (n == null) {
      const mt = prima.match(/(?:^|[^A-Z])([A-Z]{2,12})\.?\s*(?:DA\s*)?[*X]?\s*$/);
      if (mt && _PD_FAM[mt[1]]) {
        tok = _PD_FAM[mt[1]]; plur = _PD_PLURALI.has(mt[1]);
        /* si mostra «VASC.1KG», non «1KG»; ma il «PZ» di «12PZ 110GR» e «180 PZ 4GR» e' del conteggio */
        const ts = prima.length - mt[0].length + mt[0].indexOf(mt[1]);
        if (!/\d\s*$/.test(s.slice(0, ts))) aT = ts;
      }
      const ms = s.slice(fine).match(/^\s*[X*]\s*(\d+)(?![\d.])(?!\s*(?:KILO|KGS|KGM|KG|GRAMMI|GR|G|K|HG|LITRI|LT|L|CL|ML)(?![A-Z]))/);
      const nn = ms ? parseInt(ms[1], 10) : 0;
      if (nn >= 2 && nn <= 1000) { n = nn; fine += ms[0].length; plur = false; }
    }
    L.pesi.push({ kg, n, tok, est, plur, testo: T.slice(aT, fine).trim() });
    via(a, fine);
  }
  /* 3. Pesi scritti prima del numero: «KG 2,5», «KG.1», «GR 500», «K2.5» (D-136: la K da sola e' il chilo).
     Non se dopo c'e' altro da leggere («KG 20/30» e' una pezzatura); «KG 1 X 10», «K2.5X4» sono un peso con
     un conteggio che non si sa se lo moltiplica: si legge, e resta da scegliere. */
  for (const m of tutte(RE_PD_PRIMA)) {
    const i = m.index, c = s[i - 1] || " ";
    let fine = i + m[0].length, n = null;
    if (lettera(c) || cifra(c)) continue;
    const ms = s.slice(fine).match(/^\s*[X*]\s*(\d+)(?![\d.])(?!\s*(?:KILO|KGS|KGM|KG|GRAMMI|GR|G|K|HG|LITRI|LT|L|CL|ML)(?![A-Z]))/);
    if (ms && +ms[1] >= 2 && +ms[1] <= 1000) { n = +ms[1]; fine += ms[0].length; }
    else if (/^\s*(?:[\/X*%-]|\d|(?:KG|GR|G|K|HG|L|LT|CL|ML|PZ|CM|MM)(?![A-Z]))/.test(s.slice(fine))) continue;
    const kg = _pdKg(m[2], m[1]);
    if (kg == null) continue;
    L.pesi.push({ kg, n, tok: null, est: null, testo: T.slice(i, fine).trim() });
    via(i, fine);
  }
  /* 4. Volumi: non sono un peso, ma dicono perche' il peso non c'e'; e quanti litri, se si vuole contare in LT
     (D-136), con l'eventuale «6X» davanti */
  for (const m of tutte(RE_PD_VOLUME)) {
    const c = s[m.index - 1] || " ";
    if (cifra(c) || (lettera(c) && c !== "X")) continue;
    const testo = T.slice(m.index, m.index + m[0].length).trim(), lt = parseFloat(m[1]) * _PD_LT[m[2]];
    const mn = s.slice(0, m.index).match(/(?:^|[^\d.])(\d+)\s*[X*]\s*$/);
    L.volumi.push(testo);
    if (lt >= 0.001 && lt <= 1000) L.litri.push({ lt: _pdTond(lt), n: mn && +mn[1] >= 2 && +mn[1] <= 1000 ? +mn[1] : null, testo });
  }
  /* 5. Il cartone e quante unita' contiene: «CT*10», «CT* 16 PZ», «CONF. DA 6». Non «CT 5KG», che e' un peso. */
  for (const m of tutte(RE_PD_EST)) {
    const i = m.index, fine = i + m[0].length, c = s[i - 1] || " ";
    if (lettera(c)) continue;
    if (/^\s*(?:[\/X*%]|\.\d|\d|(?:KG|GR|G|K|HG|L|LT|CL|ML|CM|MM)(?![A-Z]))/.test(s.slice(fine))) continue;
    const n = parseInt(m[2], 10);
    if (!(n >= 2 && n <= 1000)) continue;
    L.esterni.push({ fam: _PD_FAM[m[1]], n, dentro: m[3] ? _PD_FAM[m[3].trim()] || null : null, testo: T.slice(i, fine).trim() });
    via(i, fine);
  }
  /* 6. Pezzi sciolti: «12PZ 110GR» non dice se 110 g e' il pezzo o la confezione */
  for (const m of tutte(RE_PD_SCIOLTI)) {
    const c = s[m.index - 1] || " ";
    if (lettera(c) || cifra(c) || c === "." || c === "/") continue;
    const n = parseInt(m[1], 10);
    if (n >= 2 && n <= 5000) L.sciolti.push({ n, fam: _PD_FAM[m[2]] || null, testo: T.slice(m.index, m.index + m[0].length).trim() });
  }
  _pdLetture.set(chiave, L);
  return L;
}
/* Quanto pesa UN'UNITA' DELLA FATTURA (`um`) secondo la descrizione: { stato: "certo", kg, testo },
   { stato: "ambiguo", cand: [{kg, testo}] } dal piu' leggero, { stato: "assente", motivo, testo },
   oppure «volume»/«nd» per le unita' che non si convertono. In cache per descrizione + unita'. */
const _pdPer = new Map();
function pesoPer(desc, um) {
  const u = umNorm(um), k = u + "\u0000" + String(desc == null ? "" : desc);
  let P = _pdPer.get(k);
  if (!P) _pdPer.set(k, P = _pdRisolvi(desc, u));
  return P;
}
function _pdRisolvi(desc, u) {
  if (u === UM_ND) return { stato: "nd" };
  const uk = u.replace(/[^A-Z]/g, "");
  /* l'unita' e' gia' un peso, scritto in un altro modo: GR, HG, KGM... */
  if (_PD_KG[uk] != null && uk !== "K") return { stato: "certo", kg: _PD_KG[uk], testo: u, unita: true };
  if (_PD_VOL.test(uk)) return { stato: "volume" };
  const fam = _PD_FAM[uk] || null, cartone = fam === "CT";
  const L = pesoLetto(desc), cand = [], suo = [];
  let dubbio = false, interno = null;
  const metti = (kg, testo) => {
    kg = _pdTond(kg);
    if (kg > 0 && !cand.some(c => Math.abs(c.kg - kg) < 1e-9)) cand.push({ kg, testo });
  };
  /* il peso del pezzo dentro una confezione moltiplicata («POLPETTE 15 GR … 3X1000 GR»): non e' l'unita' */
  const pezzo = L.pesi.reduce((x, p) => p.n ? Math.max(x, p.kg) : x, 0);
  for (const p of L.pesi) {
    if (p.n) {
      if (cartone) metti(p.kg * p.n, p.testo);                     // «12 X 450 GR» a CT: il cartone
      else if (p.tok && p.tok === fam) metti(p.kg, p.testo);       // «10 CF X 1 KG» a CF: la confezione
      else if (p.est) metti(p.kg, p.testo);                        // «CT 6X1KG» a PZ: il pezzo
      else { metti(p.kg, p.testo); metti(p.kg * p.n, p.testo); dubbio = true; }
      continue;
    }
    if (p.kg < pezzo) continue;
    /* il contenitore davanti al peso e' proprio l'unita' della fattura («VASC.1KG» contato a VS) */
    if (p.tok && p.tok === fam && !L.esterni.length && !L.sciolti.length) suo.push(p);
    if (L.esterni.length) {
      /* «BUSTA DA 1 KG CT* 16 PZ»: la busta pesa 1 kg, il cartone 16 */
      const e = L.esterni[0];
      if (L.esterni.length > 1) dubbio = true;
      if (e.fam === fam || (cartone && e.fam === "CT")) metti(p.kg * e.n, p.testo + " · " + e.testo);
      else if (cartone) interno = p.testo;
      else metti(p.kg, p.testo);
    } else if (p.plur && p.tok !== fam) interno = p.testo;        // «ZUCCHERO BUSTINE 5G»: una delle bustine
    else if (cartone && p.tok && p.tok !== "CT") {
      /* «DELIZIA … 12PZ 110GR» a CT: forse 12 x 110 g; «TONNO BUSTA 1KG» a CT: quante buste, non si sa */
      if (L.sciolti.length) { metti(p.kg * L.sciolti[0].n, L.sciolti[0].testo + " · " + p.testo); dubbio = true; }
      else interno = p.testo;
    } else if (L.sciolti.length) {
      const c = L.sciolti[0];
      metti(p.kg, p.testo); metti(p.kg * c.n, c.testo + " · " + p.testo); dubbio = true;
    } else {
      metti(p.kg, p.testo);
      if (!cartone && p.tok === "CT") dubbio = true;               // «CARTONE 10KG» contato a PZ
    }
  }
  if (!cand.length) return { stato: "assente", testo: interno || L.intervalli[0] || L.volumi[0] || null,
    motivo: interno ? "interno" : L.intervalli.length ? "intervallo" : L.volumi.length ? "volume" : "nessuno" };
  cand.sort((a, b) => a.kg - b.kg);
  if (cand.length === 1 && !dubbio) return { stato: "certo", kg: cand[0].kg, testo: cand[0].testo };
  /* piu' pesi, ma uno solo e' scritto accanto all'unita' che la fattura conta: e' quello */
  if (!dubbio && suo.length && suo.every(p => Math.abs(p.kg - suo[0].kg) < 1e-9))
    return { stato: "certo", kg: _pdTond(suo[0].kg), testo: suo[0].testo };
  return { stato: "ambiguo", cand };
}
/* NON SOLO KG (D-136): la descrizione puo' dire anche quanti pezzi o quanti litri stanno in un'unita' della
   fattura («UOVA 30PZ» a NR, «CT*10», «12 X 450 GR» a CT, «PANNA 1LT» a PZ). Non passa mai da solo: e' una
   scelta in piu' accanto ai pesi, che fa una persona. [{ a, f, testo }]: a = l'unita' in cui contare, f =
   quante per unita' della fattura. «1 PZ per PZ» non c'e': sarebbe rietichettare, non contare (D-064). */
/* D-139: il pezzo singolo del prodotto e' l'UNITÀ, non «PZ»: in fattura PZ e' spesso la confezione
   («TORTINA … X24PZ» a PZ = 24 unità per PZ, non «24 PZ per PZ»). Le altre confezioni (CF, BS…) restano. */
const UNITA_PZ = "PZ";                 // 31/10: a schermo e nei dati il pezzo singolo e' «PZ» (prima «UNITÀ»); i salvataggi vecchi si leggono come PZ
const _pdA = f => f === "MO" || f === "PZ" || !f ? UNITA_PZ : f;
/* la famiglia di un'unita' della fattura («NR» e «PZ» sono pezzi) */
const famUm = um => _PD_FAM[umNorm(um).replace(/[^A-Z]/g, "")] || null;
function contiPer(desc, um) {
  const u = umNorm(um), uk = u.replace(/[^A-Z]/g, ""), fam = _PD_FAM[uk] || null, cartone = fam === "CT";
  const L = pesoLetto(desc), out = [];
  const metti = (a, f, testo) => {
    f = _pdTond(f);
    if (!(f > 0) || (f === 1 && (a === (fam || uk) || (a === UNITA_PZ && fam === "PZ")))) return;
    if (!out.some(c => c.a === a && Math.abs(c.f - f) < 1e-9)) out.push({ a, f, testo });
  };
  for (const x of L.sciolti) metti(_pdA(x.fam), x.n, x.testo);
  for (const e of L.esterni) if (e.fam === fam) metti(_pdA(e.dentro), e.n, e.testo);
  for (const p of L.pesi) if (p.n && (cartone || (!p.est && p.tok !== fam))) metti(_pdA(p.tok), p.n, p.testo);
  for (const v of L.litri) { metti("LT", v.lt, v.testo); if (v.n) metti("LT", v.lt * v.n, v.testo); }
  return out.sort((x, y) => x.a < y.a ? -1 : x.a > y.a ? 1 : x.f - y.f);
}
/* Una scelta a mano si scrive come un valore solo: «fattura», un numero (kg per unita') o «PZ:12» (12 PZ per
   unita', D-136). `pkConv` la apre in { a, f }, `pkVal` la richiude. */
const pkVal = (a, f) => !a || a === "KG" ? _pdTond(f) : a + ":" + _pdTond(f);
const pkConv = v => typeof v === "number" ? { a: "KG", f: v }
  : typeof v === "string" && v.indexOf(":") > 0 ? { a: v.slice(0, v.indexOf(":")), f: Number(v.slice(v.indexOf(":") + 1)) } : null;
/* LA SCELTA A MANO (D-114): per descrizione + fornitore + unita' della fattura, un peso (kg per unita', letto
   o scritto a mano, D-136), un conteggio in un'altra unita' («PZ:12», D-136) o «fattura» (contare come in
   fattura). Sta su Neon (`peso_manuale`, input umano) e arriva con /api/prezzi_base (boot.js ->
   window.PESO_MAN_DB, righe [descrizione, fornitore, unita, kg|"fattura", a_unita?]).
   Stessa chiave normalizzata di zone e unita' (`urChiave`), piu' l'unita': lo stesso articolo a PZ e a CT
   pesa diverso. Due righe che dopo la normalizzazione dicono cose diverse non decidono niente. */
let _pmIdx = null, _pmCoppie = null;
function pesoManuale(desc, forn, um) {
  if (!_pmIdx) {
    _pmIdx = new Map();
    const doppie = new Set();
    for (const e of (Array.isArray(window.PESO_MAN_DB) ? window.PESO_MAN_DB : [])) {
      if (!(e && e[0] && e[2])) continue;
      if (e[3] !== "fattura" && !(Number(e[3]) > 0)) continue;
      /* «PZ» scritto prima di D-139 per il pezzo singolo e' l'UNITÀ */
      const v = e[3] === "fattura" ? "fattura" : pkVal(e[4] === "UNITÀ" ? UNITA_PZ : e[4], Number(e[3]));
      const k = urChiave(e[0], e[1]) + "|" + umNorm(e[2]);
      if (_pmIdx.has(k) && _pmIdx.get(k) !== v) doppie.add(k);
      _pmIdx.set(k, v);
    }
    for (const k of doppie) _pmIdx.delete(k);
    /* le coppie descrizione|fornitore che hanno ALMENO un peso scelto (D-225): sono poche centinaia. Le altre ~59.000 righe escono da qui con
       UN lookup nella chiave gia' memoizzata, senza comporre la chiave per unita' ne' toccare la mappa grande. */
    _pmCoppie = new Set();
    for (const k of _pmIdx.keys()) _pmCoppie.add(k.slice(0, k.lastIndexOf("|")));
  }
  if (!_pmIdx.size) return undefined;
  const c = urChiave(desc, forn);
  if (!_pmCoppie.has(c)) return undefined;
  const k = c + "|" + umNorm(um);
  return _pmIdx.has(k) ? _pmIdx.get(k) : undefined;
}
/* LO SCARTO % DI UN PRODOTTO (Walter, 09/11): scritto in una distinta del Food cost, si ricorda per descrizione + fornitore (stessa chiave normalizzata di
   pesi e unita') e si ripropone ogni volta che il prodotto entra in una distinta; la scheda dell'articolo lo mostra con il PREZZO REALE al netto dello
   scarto. Sta su Neon (`scarto_prodotto`), arriva con /api/prezzi_base (boot.js -> window.SCARTO_DB, righe [descrizione, fornitore, scarto]).
   Due righe che dopo la normalizzazione cadono sulla stessa chiave: vale l'ultima (arrivano dalla piu' vecchia alla piu' recente). */
let _scIdx = null;
function scartoProdotto(desc, forn) {
  if (!_scIdx) {
    _scIdx = new Map();
    for (const e of (Array.isArray(window.SCARTO_DB) ? window.SCARTO_DB : [])) if (e && e[0] && e[1] && Number(e[2]) > 0) _scIdx.set(urChiave(e[0], e[1]), Number(e[2]));
  }
  const v = _scIdx.get(urChiave(desc, forn));
  return v === undefined ? null : v;
}
/* Dopo un salvataggio: `scritto` = [descrizione, fornitore, scarto | null] (null = tolto). */
function scartoScritto(r) {
  if (!r || !r[0] || !r[1]) return;
  if (!Array.isArray(window.SCARTO_DB)) window.SCARTO_DB = [];
  const db = window.SCARTO_DB, k = urChiave(r[0], r[1]);
  for (let i = db.length - 1; i >= 0; i--) if (urChiave(db[i][0], db[i][1]) === k) db.splice(i, 1);
  if (Number(r[2]) > 0) db.push([r[0], r[1], Number(r[2])]);
  _scIdx = null;
}
/* I SOTTOPRODOTTI DI UN PRODOTTO (Walter, 10/11, D-232): una pistola o una mezzena si compra intera e si divide in tagli scelti dalla persona
   (60% lombata, 40% polpa, picanha…). Stanno su Neon (`sottoprodotto`), arrivano con /api/prezzi_base (boot.js -> window.SOTTOPRODOTTI_DB, righe
   [descrizione, fornitore, nome, resa %, valore, ordine]) e si legano al prodotto con la stessa chiave normalizzata di scarto, pesi e unita'.
   Il costo di un taglio e' un COSTO CONGIUNTO ripartito a peso: 1 kg d'intero produce `resa/100` kg di ogni taglio e il calo (100 − somma delle rese) non
   vale niente, quindi un kg di taglio costa costo-dell'intero / (somma delle rese / 100). Con 60% lombata e 40% polpa (calo 0) lombata e polpa costano
   quanto l'intero al kg; con il 10% di calo, l'11% in piu'. Il coefficiente `valore` (1 = a peso) sposta il costo verso i tagli piu' pregiati:
   costo del taglio = costo-intero × valore / somma(resa/100 × valore). Il costo dell'intero lo pagano comunque i tagli, mai il calo. */
const SOTTOPRODOTTI_DIVISIBILI = /\b(PISTOLA|PISTOLE|MEZZENA|MEZZENE|MEZZANA|MEZZANE)\b/i;
let _spIdx = null;
function sottoprodotti(desc, forn) {
  if (!_spIdx) {
    _spIdx = new Map();
    for (const e of (Array.isArray(window.SOTTOPRODOTTI_DB) ? window.SOTTOPRODOTTI_DB : [])) {
      if (!(e && e[0] && e[1] && e[2] && Number(e[3]) > 0)) continue;
      const k = urChiave(e[0], e[1]);
      if (!_spIdx.has(k)) _spIdx.set(k, []);
      _spIdx.get(k).push({ nome: e[2], resa: Number(e[3]), valore: Number(e[4]) > 0 ? Number(e[4]) : 1, ordine: Number(e[5]) || 0 });
    }
    for (const v of _spIdx.values()) v.sort((a, b) => a.ordine - b.ordine);
  }
  const v = _spIdx.get(urChiave(desc, forn));
  return v ? v.slice() : [];
}
/* Si puo' dividere? Il nome del prodotto dice «pistola» o «mezzena»: la regola decide il prodotto, non la sottocategoria. */
const sottoprodottiAmmessi = desc => SOTTOPRODOTTI_DIVISIBILI.test(String(desc == null ? "" : desc));
/* Dopo un salvataggio: `scritto` = [descrizione, fornitore, [[nome, resa, valore, ordine]…]] (elenco vuoto = tolta la divisione). */
function sottoprodottiScritti(r) {
  if (!r || !r[0] || !r[1]) return;
  if (!Array.isArray(window.SOTTOPRODOTTI_DB)) window.SOTTOPRODOTTI_DB = [];
  const db = window.SOTTOPRODOTTI_DB, k = urChiave(r[0], r[1]);
  for (let i = db.length - 1; i >= 0; i--) if (urChiave(db[i][0], db[i][1]) === k) db.splice(i, 1);
  for (const t of Array.isArray(r[2]) ? r[2] : []) db.push([r[0], r[1], t[0], Number(t[1]), Number(t[2]), Number(t[3])]);
  _spIdx = null;
}
/* Il costo di UN kg di ogni taglio, dato il costo di un kg dell'intero. Ritorna [{ nome, resa, valore, costoKg }] o [] se non si puo' calcolare. */
function costoSottoprodotti(tagli, costoKgIntero) {
  if (!Array.isArray(tagli) || !tagli.length || !(costoKgIntero > 0)) return [];
  /* il costo di 1 kg d'intero ripartito sul valore: ogni kg intero produce `resa/100` kg di taglio, che vale `valore` volte un taglio "a peso" */
  const pesoValore = tagli.reduce((s, t) => s + (t.resa / 100) * t.valore, 0);
  if (!(pesoValore > 0)) return [];
  return tagli.map(t => ({ nome: t.nome, resa: t.resa, valore: t.valore, costoKg: costoKgIntero * t.valore / pesoValore }));
}
/* Il prezzo REALE d'acquisto al netto dello scarto: quanto costa 1 unita' UTILIZZABILE. Stessa formula del Food cost (D-149, Walter 19/10: lo scarto e' una
   percentuale SUL NETTO e si aggiunge: lordo = netto × (1 + scarto%)): per avere 1 kg buono se ne comprano 1,10 col 10% di scarto, quindi 10 €/kg
   pagati diventano 11,00 €/kg utilizzabili. Cosi' la scheda dell'articolo e le distinte dicono lo stesso numero. */
const prezzoNettoScarto = (p, s) => (p > 0 && s > 0 && s < 100 ? p * (1 + s / 100) : null);

/* Come si conta una riga: { kg, a, man } per portarla in KG (o nell'unita' `a` scelta a mano, D-136: `kg` e'
   allora quante `a` per unita' della fattura), false se una persona ha scelto «come in fattura», null se
   resta com'e'. Vale per le righe e per le serie del notturno. */
function convKg(r) {
  /* D-181: unita' e quantita' si scelgono per OGNI prodotto, ma fuori dal cibo non c'e' conversione automatica
     (il peso letto in «ACQUA 1,5KG» non cambia il prezzo da solo): conta solo la scelta a mano */
  const cibo = famMacro(macroDiCat(r.categoria)) === "FOOD";
  const um = umNorm(r.unita);
  if (um === UM_ND) return null;
  const desc = r.descrizione || r.prodotto;
  const m = pesoManuale(desc, r.fornitore, um);
  if (m === "fattura") return false;
  const mc = pkConv(m);
  /* D-182: anche una riga gia' in KG o in LT si puo' contare in un'altra unita' (1 KG = 4 PZ, 1 LT = 0,92 KG), se la persona lo sceglie */
  if (mc && mc.f > 0) return { kg: mc.f, a: mc.a, man: true, testo: null };
  if (!cibo || um === "KG") return null;
  const p = pesoPer(desc, um);
  return p.stato === "certo" ? { kg: p.kg, a: "KG", man: false, testo: p.testo } : null;
}
/* ============ CLASSIFICAZIONE SCELTA A MANO (D-144): il prodotto spostato dalla sua scheda ============
   Richiesta del cliente (15/10): spostare un prodotto in un'altra categoria › sottocategoria › gruppo, o in
   una nuova, dalla scheda. Sta su Neon (`classe_manuale`, per descrizione + fornitore come zone e unita',
   `urChiave`) e si applica qui, UNA volta sulle righe e prima dell'unita' di misura (il KG del cibo e
   l'unita' del gruppo dipendono da macro e gruppo): tutte le viste che leggono `r.categoria`, Articoli,
   Benchmark, Alert, Confronto, totali per categoria, la vedono senza saperlo. Vince sull'automatica, e la
   fattura nuova con la stessa descrizione dello stesso fornitore va da sola nello stesso posto. Quella
   automatica resta su `r.clsAuto` ([categoria, sottocategoria, gruppo, zona]): togliere la scelta la rimette.
   Nel nuovo gruppo la zona, se il gruppo ne ha, e' da assegnare («Altro» o «non riconosciuta»); stesso
   gruppo di prima = stessa zona. Non tocca cio' che calcola il notturno sul Pi (classe contabile, conto
   economico): li' il prodotto resta dov'era finche' build_reale.js non legge questa tabella. */
let _cmIdx = null;
function classeManuale(desc, forn) {
  if (!_cmIdx) {
    _cmIdx = new Map(); MACRO_MAN = {};
    for (const e of (Array.isArray(window.CLASSI_MAN_DB) ? window.CLASSI_MAN_DB : [])) {
      if (!(e && e[0] && e[1] && e[2] && e[3])) continue;
      if (e[5] && !MACRO_MAPPA[e[2]]) MACRO_MAN[e[2]] = e[5];
      const k = urChiave(e[0], e[1]), v = { c: e[2], s: e[3], g: e[4] || null };
      /* due righe che dopo la normalizzazione coincidono con posti diversi: non decide nessuna */
      const p = _cmIdx.get(k);
      _cmIdx.set(k, p === undefined ? v : p && p.c === v.c && p.s === v.s && p.g === v.g ? p : null);
    }
    macroCreate();
  }
  return _cmIdx.get(urChiave(desc, forn)) || null;
}
const _zonaNuova = (g, zAuto, gAuto) => g === gAuto ? zAuto
  : (ZONE_GRP[g] ? (ZONA_ALTRO[g] || ZONA_ND) : (vociGruppo(g).length ? SENZA_SOTT : null));
/* CATEGORIE, SOTTOCATEGORIE E GRUPPI ELIMINATI (D-209). Non si cancella nessuna fattura: la voce eliminata e' una REGOLA di rinvio verso
   la destinazione che ha scelto chi l'ha eliminata. Ogni prodotto che la classificazione (automatica o a mano) mette li' va nella
   destinazione, anche per le fatture che arriveranno. Righe [livello, padre, voce, categoria, sottocategoria, gruppo|null, macro|null]
   (`voce_eliminata`); `padre` = la categoria di una sottocategoria, la sottocategoria di un gruppo. Ripristinare = togliere la regola.
   Il rinvio segue la catena (una destinazione puo' essere a sua volta eliminata) con un tetto: nessun giro a vuoto. */
let _elIdx = null;
const _ek2 = (liv, padre, voce) => liv + "\u0000" + (padre || "") + "\u0000" + voce;
function elimMappa() {
  if (!_elIdx) {
    _elIdx = new Map();
    for (const e of (Array.isArray(window.ELIMINATE_DB) ? window.ELIMINATE_DB : [])) {
      if (!(e && e[0] && e[2] && e[3] && e[4])) continue;
      _elIdx.set(_ek2(e[0], e[1], e[2]), { c: e[3], s: e[4], g: e[5] || null });
      if (e[6] && !MACRO_MAPPA[e[3]]) MACRO_MAN[e[3]] = e[6];
    }
  }
  return _elIdx;
}
/* dove manda una voce eliminata (o null se non e' eliminata): la sua categoria, sottocategoria e gruppo di arrivo */
function rinvioDi(c, s, g) {
  const idx = elimMappa();
  if (!idx.size) return null;
  let cur = { c, s, g: g == null ? null : g }, mosso = false;
  for (let i = 0; i < 6; i++) {
    const r = (cur.g != null && idx.get(_ek2("gruppo", cur.s, cur.g))) || idx.get(_ek2("sottocategoria", cur.c, cur.s)) || idx.get(_ek2("categoria", "", cur.c));
    if (!r) break;
    cur = { c: r.c, s: r.s, g: r.g }; mosso = true;
  }
  return mosso ? cur : null;
}
const eliminataVoce = (liv, padre, voce) => elimMappa().has(_ek2(liv, padre, voce));
/* La voce e' VUOTA se nessuna riga di fattura ci sta dentro (D-239): una categoria, sottocategoria o gruppo senza prodotti si elimina senza dire dove
   vanno i prodotti (non ce ne sono). Si guarda dove le righe stanno ADESSO, cioe' dopo gli spostamenti a mano e i rinvii delle voci eliminate. */
function voceVuota(liv, padre, voce) {
  for (const r of _RIGHE) {
    if (liv === "categoria" ? r.categoria === voce : liv === "sottocategoria" ? (r.categoria === padre && r.sottocategoria === voce) : (r.sottocategoria === padre && r.gruppo === voce)) return false;
  }
  return true;
}
/* l'elenco per Setup: [{ livello, padre, voce, dest: { c, s, g } }] */
function elimElenco() { return [...elimMappa().entries()].map(([k, d]) => { const p = k.split("\u0000"); return { livello: p[0], padre: p[1], voce: p[2], dest: d }; }); }
function elimScritte(scritto) {
  if (!Array.isArray(window.ELIMINATE_DB)) window.ELIMINATE_DB = [];
  const db = window.ELIMINATE_DB;
  for (const o of scritto || []) {
    for (let i = db.length - 1; i >= 0; i--) if (db[i][0] === o.livello && (db[i][1] || "") === (o.padre || "") && db[i][2] === o.voce) db.splice(i, 1);
    if (o.azione === "elimina" && o.dest) db.push([o.livello, o.padre || "", o.voce, o.dest.categoria, o.dest.sottocategoria, o.dest.gruppo || null, o.dest.macro || null]);
  }
  _elIdx = null;
  applicaClassi();
  applicaUnita();
  _biVer++;
}
let _clsAny = false;             // qualche riga e' stata spostata: va rimessa a posto prima di rifare
function applicaClassi() {
  _cmIdx = null;
  _elIdx = null;
  _alberoC = null;
  const nMan = Array.isArray(window.CLASSI_MAN_DB) ? window.CLASSI_MAN_DB.length : 0;
  const nEl = Array.isArray(window.ELIMINATE_DB) ? window.ELIMINATE_DB.length : 0;
  /* nessuna scelta a mano, nessuna voce eliminata e nessuna riga spostata: niente da fare (urChiave su 60.000 righe costa) */
  if (!nMan && !nEl && !_clsAny) { MACRO_MAN = {}; macroCreate(); return; }
  _clsAny = false;
  /* la macro delle categorie nuove: prima quelle delle scelte a mano (costruiscono MACRO_MAN da zero), poi quelle delle regole */
  classeManuale("", "");
  elimMappa();
  macroCreate();
  for (const r of _RIGHE) {
    if (r.clsAuto !== undefined) {
      [r.categoria, r.sottocategoria, r.gruppo, r.zona] = r.clsAuto;
      r.clsAuto = undefined;
    }
    let m = nMan ? classeManuale(r.descrizione || r.prodotto, r.fornitore) : null;
    /* la voce eliminata rinvia, sia la classe automatica sia quella scelta a mano */
    const rv = nEl ? rinvioDi(m ? m.c : r.categoria, m ? m.s : r.sottocategoria, m ? m.g : r.gruppo) : null;
    if (rv) m = rv;
    if (!m) continue;
    _clsAny = true;
    r.clsAuto = [r.categoria, r.sottocategoria, r.gruppo, r.zona];
    const z = _zonaNuova(m.g, r.zona == null ? null : r.zona, r.gruppo == null ? null : r.gruppo);
    r.categoria = m.c; r.sottocategoria = m.s; r.gruppo = m.g; r.zona = z == null ? undefined : z;
  }
  /* le serie del notturno («Tutte le variazioni»): stessa scelta, stessa chiave */
  for (const a of D.alert_prezzi || []) {
    if (a._cls0) { Object.assign(a, a._cls0); delete a._cls0; }
    let m = nMan ? classeManuale(a.prodotto, a.fornitore) : null;
    const rv = nEl ? rinvioDi(m ? m.c : a.categoria, m ? m.s : a.sottocategoria, m ? m.g : a.gruppo) : null;
    if (rv) m = rv;
    if (!m) continue;
    a._cls0 = {};
    for (const f of ["categoria", "sottocategoria", "gruppo"]) if (f in a) a._cls0[f] = a[f];
    a.categoria = m.c;
    if ("sottocategoria" in a) a.sottocategoria = m.s;
    if ("gruppo" in a) a.gruppo = m.g;
  }
}
/* L'albero che la tendina dello «Sposta» offre: categoria → macro e sottocategorie → gruppi. Dal config
   (`merceologia.albero`, se il build lo porta), da tutte le righe (anche di prima del periodo) e dalle
   scelte a mano, cosi' una categoria creata a mano si offre anche al prodotto dopo. */
let _alberoC = null;
function alberoClassi() {
  if (_alberoC) return _alberoC;
  const A = new Map();
  const add = (c, s, g) => {
    if (!c || c === "Non classificato" || !s || NASCOSTE.has(c)) return;
    if (eliminataVoce("categoria", "", c) || eliminataVoce("sottocategoria", c, s) || (g != null && g !== "" && eliminataVoce("gruppo", s, g))) return;
    let x = A.get(c);
    if (!x) A.set(c, x = { macro: macroDiCat(c), subs: new Map() });
    if (s === "—") return;               // «senza sottocategoria»: la categoria c'e', ma «—» non e' una voce da offrire
    let y = x.subs.get(s);
    if (!y) x.subs.set(s, y = new Set());
    if (g != null && g !== "") y.add(g);
  };
  const cfg = (D.merceologia && D.merceologia.albero) || {};
  for (const c of Object.keys(cfg)) for (const s of Object.keys(cfg[c] || {})) {
    add(c, s, null);
    for (const g of cfg[c][s] || []) add(c, s, g);
  }
  for (const r of _RIGHE) {
    if (r.clsAuto !== undefined) add(r.clsAuto[0], r.clsAuto[1], r.clsAuto[2]);
    add(r.categoria, r.sottocategoria, r.gruppo);
  }
  /* le voci create da Setup (D-214), anche senza prodotti: una categoria creata e' nell'albero con la sua macro; le sottocategorie e i
     gruppi creati stanno sotto la loro categoria e sottocategoria */
  const cr = creaLista();
  for (const e of cr) if (e[0] === "categoria" && !A.has(e[2]) && !NASCOSTE.has(e[2]) && !eliminataVoce("categoria", "", e[2])) A.set(e[2], { macro: macroDiCat(e[2]), subs: new Map() });
  for (const e of cr) if (e[0] === "sottocategoria" && A.has(e[1]) && !A.get(e[1]).subs.has(e[2])) A.get(e[1]).subs.set(e[2], new Set());
  for (const e of cr) if (e[0] === "gruppo") for (const x of A.values()) { const y = x.subs.get(e[1]); if (y) y.add(e[2]); }
  const ord = new Map(MACRO_ORDINE.map((m, i) => [m, i]));
  _alberoC = [...A.entries()].map(([c, x]) => ({ c, macro: x.macro,
    subs: [...x.subs.entries()].map(([s, g]) => ({ s, gruppi: [...g].sort((a, b) => a.localeCompare(b, "it")) }))
      .sort((a, b) => a.s.localeCompare(b.s, "it")) }))
    .sort((a, b) => ((ord.has(a.macro) ? ord.get(a.macro) : 99) - (ord.has(b.macro) ? ord.get(b.macro) : 99))
      || a.c.localeCompare(b.c, "it"));
  return _alberoC;
}
/* Dopo un salvataggio: la memoria segue `scritto` ([descrizione, fornitore, categoria|null, sotto, gruppo, macro]). */
function classiManualiScritte(righe) {
  if (!Array.isArray(window.CLASSI_MAN_DB)) window.CLASSI_MAN_DB = [];
  const db = window.CLASSI_MAN_DB;
  for (const e of righe || []) {
    const k = urChiave(e[0], e[1]);
    for (let i = db.length - 1; i >= 0; i--) if (urChiave(db[i][0], db[i][1]) === k) db.splice(i, 1);
    if (e[2]) db.push(e.slice(0, 6));
  }
  applicaClassi();
  applicaUnita();
  _biVer++;                      // il prodotto cambia albero e confronto (D-098)
}
/* Dove la classificazione automatica mette la riga `r` (una del prodotto aperto), e se c'e' una scelta a
   mano: la scheda lo dice accanto allo «Sposta». */
function classeDi(r) {
  if (!r) return null;
  const auto = r.clsAuto !== undefined ? r.clsAuto : [r.categoria, r.sottocategoria, r.gruppo, r.zona];
  return { man: r.clsAuto !== undefined, auto: { c: auto[0], s: auto[1], g: auto[2] == null ? null : auto[2] },
    ora: { c: r.categoria, s: r.sottocategoria, g: r.gruppo == null ? null : r.gruppo } };
}
applicaCreate();
applicaClassi();

/* D-167: fuori le righe delle categorie nascoste, UNA volta e subito dopo la classificazione a mano (che puo' portare un
   prodotto dentro o fuori da una categoria nascosta). Si lavora sul posto: `_RIGHE`, `_FATT` e `D.acquisti` sono costanti
   condivise da tutte le viste. Una fattura fatta solo di righe nascoste sparisce (non conta fra le «N fatture»); una
   mista resta, col totale delle righe che si vedono. Le serie del notturno (alert) della categoria escono con lei. */
function mascheraCategorie() {
  if (!NASCOSTE.size) return;
  const tieni = (arr, ok) => { let j = 0; for (const x of arr) if (ok(x)) arr[j++] = x; arr.length = j; };
  tieni(_RIGHE, r => !NASCOSTE.has(r.categoria));
  for (const f of D.acquisti || []) {
    const n = (f.righe || []).length;
    if (!n) continue;
    f.righe = f.righe.filter(r => !NASCOSTE.has(r.categoria));
    if (f.righe.length !== n) f.totale = Math.round(sum(f.righe, r => r.totale || 0) * 100) / 100;
    if (!f.righe.length) f._nascosta = true;
  }
  tieni(D.acquisti, f => !f._nascosta);
  tieni(_FATT, f => !f._nascosta);
  if (Array.isArray(D.alert_prezzi)) D.alert_prezzi = D.alert_prezzi.filter(a => !NASCOSTE.has(a.categoria));
  _alberoC = null;
}
mascheraCategorie();

/* IL CESTINO DEI PRODOTTI (D-209). Un prodotto (descrizione + fornitore) cestinato esce da Articoli, prezzi, alert e totali del
   cruscotto, anche per le fatture che arriveranno: stessa chiave di zone e unita'. Si ripristina entro 30 giorni dal Cestino di Setup;
   dopo, resta escluso e non si vede piu'. Le righe delle fatture non si cancellano (documento fiscale, il Pi le riscrive ogni notte) e
   la pagina Fatture non cambia. Come per le categorie nascoste si lavora sul posto, UNA volta: cestinare o ripristinare ricarica la
   pagina. Righe `cestino` [descrizione, fornitore, prodotto|null, categoria|null, quando ISO]. */
const CESTINO_GIORNI = 30;
const cestinoVoci = () => (Array.isArray(window.CESTINO_DB) ? window.CESTINO_DB : []).filter(e => e && e[0] && e[1]).map(e => {
  const rimasti = Math.ceil((new Date(e[4]).getTime() + CESTINO_GIORNI * 864e5 - Date.now()) / 864e5);
  return { descrizione: e[0], fornitore: e[1], prodotto: e[2] || e[0], categoria: e[3] || null, quando: e[4], giorni: rimasti, scaduto: !(rimasti > 0) };
});
function escludiCestinati() {
  const voci = cestinoVoci();
  if (!voci.length) return;
  const chiavi = new Set(voci.map(v => urChiave(v.descrizione, v.fornitore)));
  const fuori = r => chiavi.has(urChiave(r.descrizione || r.prodotto, r.fornitore));
  const tieni = (arr, ok) => { let j = 0; for (const x of arr) if (ok(x)) arr[j++] = x; arr.length = j; };
  tieni(_RIGHE, r => !fuori(r));
  for (const f of D.acquisti || []) {
    const n = (f.righe || []).length;
    if (!n) continue;
    f.righe = f.righe.filter(r => !fuori(r));
    if (f.righe.length !== n) f.totale = Math.round(sum(f.righe, r => r.totale || 0) * 100) / 100;
    if (!f.righe.length) f._nascosta = true;
  }
  tieni(D.acquisti, f => !f._nascosta);
  tieni(_FATT, f => !f._nascosta);
  if (Array.isArray(D.alert_prezzi)) D.alert_prezzi = D.alert_prezzi.filter(a => !chiavi.has(urChiave(a.prodotto, a.fornitore)));
  _alberoC = null;
}
escludiCestinati();
/* Dopo un salvataggio: `scritto` = [azione, descrizione, fornitore, prodotto|null, categoria|null, quando|null]. Cestinare toglie le righe
   subito; ripristinare no (le righe non ci sono piu' in memoria): serve ricaricare la pagina, e lo dice il valore restituito. */
function cestinoScritto(scritto) {
  if (!Array.isArray(window.CESTINO_DB)) window.CESTINO_DB = [];
  const db = window.CESTINO_DB;
  let ricarica = false;
  for (const e of scritto || []) {
    const k = urChiave(e[1], e[2]);
    for (let i = db.length - 1; i >= 0; i--) if (urChiave(db[i][0], db[i][1]) === k) db.splice(i, 1);
    if (e[0] === "cestina") db.push([e[1], e[2], e[3] || null, e[4] || null, e[5]]); else ricarica = true;
  }
  escludiCestinati();
  _biVer++;
  return ricarica;
}
/* Ricarica la pagina tornando alla stessa scheda e allo stesso periodo (lo stesso meccanismo del cambio di locale, views2.js) */
function ricaricaVista() {
  try { sessionStorage.setItem("mdz-vista-locale", JSON.stringify(window.MEDUZA_STATO_VISTA ? window.MEDUZA_STATO_VISTA() : {})); } catch (e) { /* senza memoria si riparte dalla prima scheda */ }
  location.reload();
}

/* Le categorie che esistono, con la loro macro, per il pannello Accessi (D-167): quelle del config, le scelte a mano e
   quelle delle fatture. «Non classificato» no: e' lavoro da fare, non una categoria da mostrare o nascondere. */
function categorieElenco() {
  const m = new Map();
  for (const c of Object.keys(MACRO_MAPPA)) if (!eliminataVoce("categoria", "", c)) m.set(c, MACRO_MAPPA[c]);
  for (const x of alberoClassi()) m.set(x.c, x.macro);
  for (const r of _RIGHE) if (r.categoria && r.categoria !== "Non classificato" && !m.has(r.categoria)) m.set(r.categoria, macroDiCat(r.categoria));
  const ord = new Map(MACRO_ORDINE.map((x, i) => [x, i]));
  return [...m.entries()].map(([c, macro]) => ({ c, macro }))
    .sort((a, b) => ((ord.has(a.macro) ? ord.get(a.macro) : 99) - (ord.has(b.macro) ? ord.get(b.macro) : 99)) || a.c.localeCompare(b.c, "it"));
}

/* UNA passata sulle righe per l'unita' di misura, rifatta da capo dopo ogni scelta a mano:
   1. si torna ai fatti della fattura (quantita' e unita' di prima della conversione);
   2. la riga senza unita' prende quella scelta a mano (D-093) o quella del suo gruppo (D-097);
   3. il cibo con un peso per unita' passa in KG (D-114): `qtyFatt`, `umConv` e `kgU` dicono da dove. */
function applicaUnita() {
  for (const r of _RIGHE) {
    /* undefined e non `delete`: la riga tiene la sua forma e il motore JS la legge veloce (D-039). Misurato
       su 60.000 righe in jsdom: questa passata 17 ms, merceoAgg su «Tutto» invariato (140 ms, prima 153). */
    if (r.qtyFatt !== undefined) {
      r.qty = r.qtyFatt; r.unita = r.umConv;
      r.qtyFatt = r.umConv = r.kgU = r.pesoTesto = undefined;
    }
    if (r.pesoMan) r.pesoMan = undefined;
    if (r.umFatt !== undefined || umNorm(r.unita) === UM_ND) {
      if (r.umFatt === undefined) r.umFatt = r.unita == null ? null : r.unita;
      const u = unitaManuale(r.descrizione || r.prodotto, r.fornitore);
      const g = u ? null : (UNITA_GRUPPO[r.gruppo] || null);
      r.unita = u || g || r.umFatt;
      if (u) r.umMan = true; else delete r.umMan;
      if (g) r.umGruppo = true; else delete r.umGruppo;
    }
    const c = convKg(r);
    if (c === false) r.pesoMan = true;
    else if (c) {
      r.qtyFatt = r.qty; r.umConv = r.unita; r.kgU = c.kg;
      r.unita = c.a; r.qty = r.qty * c.kg;
      if (c.man) r.pesoMan = true; else if (c.testo) r.pesoTesto = c.testo;
    }
  }
  applicaUnitaAlert();
}
/* Le serie del notturno («Tutte le variazioni di prezzo», D.alert_prezzi) arrivano dal Pi nell'unita' della
   fattura: si portano in KG qui, con la stessa regola e la stessa scelta a mano delle righe, cosi' una serie
   non e' in €/PZ in una sezione e in €/kg nell'altra. Percentuali, euro e date non cambiano: i prezzi si
   dividono per il peso, le quantita' si moltiplicano. Gli originali restano su `_kg0`. */
const _AL_PX = ["prezzo_iniziale", "prezzo_attuale", "dich_iniziale", "dich_attuale"];
function applicaUnitaAlert() {
  for (const a of D.alert_prezzi || []) {
    if (a._kg0) {
      Object.assign(a, a._kg0.v);
      (a.storia || []).forEach((t, i) => { t.p = a._kg0.st[i]; });
      delete a._kg0; delete a.umConv; delete a.kgU; delete a.pesoTesto;
    }
    delete a.pesoMan;
    const c = convKg({ categoria: a.categoria, unita: a.unita, descrizione: a.prodotto, fornitore: a.fornitore });
    if (c === false) { a.pesoMan = true; continue; }
    if (!c) continue;
    const v = { unita: a.unita, qty_iniziale: a.qty_iniziale, qty_attuale: a.qty_attuale };
    for (const f of _AL_PX) v[f] = a[f];
    a._kg0 = { v, st: (a.storia || []).map(t => t.p) };
    for (const f of _AL_PX) if (a[f] != null) a[f] = a[f] / c.kg;
    if (a.qty_iniziale != null) a.qty_iniziale *= c.kg;
    if (a.qty_attuale != null) a.qty_attuale *= c.kg;
    for (const t of a.storia || []) if (t.p != null) t.p = t.p / c.kg;
    a.umConv = a.unita; a.kgU = c.kg; a.unita = c.a;
    if (c.man) a.pesoMan = true; else if (c.testo) a.pesoTesto = c.testo;
  }
}
applicaUnita();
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
  applicaUnita();
  _biVer++;                      // e l'unita' anche
}
/* ...e dopo la scelta del peso (`scritto`: [descrizione, fornitore, unita, kg | "fattura" | null, a_unita?],
   dove null = tolta, torna l'automatico). */
function pesoManualeScritto(righe) {
  if (!Array.isArray(window.PESO_MAN_DB)) window.PESO_MAN_DB = [];
  const db = window.PESO_MAN_DB;
  for (const [d, f, u, kg, a] of righe || []) {
    const k = urChiave(d, f) + "|" + umNorm(u);
    for (let i = db.length - 1; i >= 0; i--) if (urChiave(db[i][0], db[i][1]) + "|" + umNorm(db[i][2]) === k) db.splice(i, 1);
    if (kg != null) db.push(a ? [d, f, u, kg, a] : [d, f, u, kg]);
  }
  _pmIdx = null; _pmCoppie = null;
  applicaUnita();
  _biVer++;
}
/* Un peso da leggere, sempre in kg (D-137: «0,8 kg», non «800 g»: una sola unita' a schermo). */
const kgTxt = kg => (kg > 0 && kg < 0.005 ? "meno di 0,01" : nfmt(kg, 0, 2)) + " kg";   // un grammo (0,001) non diventa «0 kg»
/* ...o quante unita' `a` (D-136): «0,75 LT», «24 unità» (D-139); in KG e' il peso. */
const convTxt = (f, a) => !a || a === "KG" ? kgTxt(f) : (f > 0 && f < 0.005 ? "meno di 0,01" : nfmt(f, 0, 2)) + " " + a;
/* Il bollino accanto all'unita' di cio' che e' passato in KG: da quale unita', con quale peso, letto dove.
   `o` e' una riga, una serie del notturno o un elenco di righe; stringa vuota se niente e' convertito. */
function pesoNota(o) {
  const r = Array.isArray(o) ? o.find(x => x && x.umConv !== undefined) : o;
  if (!r || r.umConv === undefined) return "";
  const da = umNorm(r.umConv);
  const t = "Contato in " + r.unita + ": " + convTxt(r.kgU, r.unita) + " per " + da + (r.pesoMan ? ", scelto a mano"
    : r.pesoTesto && r.pesoTesto !== r.umConv ? ", letto nella descrizione («" + r.pesoTesto + "»)" : "")
    + ". Si cambia dalla scheda dell’articolo.";
  return " <span class='pill pk-kg' title='" + escA(t) + "'>⚖ da " + esc(da) + "</span>";
}
/* I prodotti food la cui descrizione dice piu' pesi possibili per un'unita' della fattura (da scegliere), e
   quelli scelti a mano (da cambiare): una voce per descrizione + fornitore + unita', sulle righe del periodo
   scelto `w` (D-137: prima su tutte le fatture; ora segue la barra del periodo come il resto di Articoli). `conti` dice quante voci food contate a pezzi sono
   passate in KG da sole e quante restano come in fattura perche' il peso non c'e'. */
const _pkDaContare = r => famMacro(macroDiCat(r.categoria)) === "FOOD" && !!(r.descrizione || r.prodotto);
/* Basta sapere se ce n'e' uno, per disegnare la voce: si ferma al primo, e si ricorda finche' una scelta a
   mano non cambia qualcosa (Articoli la chiede a ogni ridisegno). */
let _hpk = null, _hpkVer = "";
function haPesoDaScegliere(w, soloArticoli = false) {
  const ver = _biVer + "|" + w.from + "|" + w.to + "|" + soloArticoli;
  if (_hpkVer === ver) return _hpk;
  _hpkVer = ver; _hpk = false;
  for (const r of righeIn(w)) {
    if (!_pkDaContare(r) || (soloArticoli && !rigaArticoliVisibile(r))) continue;
    const u = umNorm(r.umConv !== undefined ? r.umConv : r.unita);
    if (u === UM_ND || u === "KG") continue;
    if (r.pesoMan || pesoPer(r.descrizione || r.prodotto, u).stato === "ambiguo") return (_hpk = true);
  }
  return _hpk;
}
/* Le righe di una serie in KG che vengono TUTTE dalla stessa unita' col peso uguale: un benchmark scritto
   prima in quell'unita' (€/PZ) vale ancora, diviso per il peso. Altrimenti null. `grezza` e' l'unita' come
   la scriveva la fattura: le chiavi di prezzi_base la portano cosi'. */
function convUnica(righe) {
  let da = null, grezza = null, kg = 0, a = null;
  for (const r of righe || []) {
    if (r.umConv === undefined) return null;
    const u = umNorm(r.umConv);
    if (da === null) { da = u; grezza = r.umConv; kg = r.kgU; a = r.unita; }
    else if (u !== da || r.unita !== a || Math.abs(r.kgU - kg) > 1e-9) return null;
  }
  return da === null ? null : { da, grezza, kg, a };
}
function pesoDaScegliere(w, soloArticoli = false) {
  const m = new Map(), conti = { auto: new Set(), assenti: new Set() };
  for (const r of righeIn(w)) {
    if (!_pkDaContare(r) || (soloArticoli && !rigaArticoliVisibile(r))) continue;
    const u = umNorm(r.umConv !== undefined ? r.umConv : r.unita);
    if (u === UM_ND || u === "KG") continue;
    const desc = r.descrizione || r.prodotto, k = urChiave(desc, r.fornitore) + "|" + u;
    const man = pesoManuale(desc, r.fornitore, u), p = pesoPer(desc, u);
    if (man === undefined && p.stato !== "ambiguo") {
      if (p.stato === "certo") conti.auto.add(k); else if (p.stato === "assente") conti.assenti.add(k);
      continue;
    }
    let x = m.get(k);
    if (!x) m.set(k, x = { descrizione: desc, prodotto: r.prodotto || desc, fornitore: r.fornitore || "", unita: u, categoria: r.categoria,
      sottocategoria: r.sottocategoria || null, p, man, tot: 0, qty: 0, n: 0, ultima: r.data });
    x.tot += r.totale; x.qty += Number(r.qtyFatt !== undefined ? r.qtyFatt : r.qty) || 0; x.n++;
    if (r.data > x.ultima) x.ultima = r.data;
  }
  const out = [...m.values()].sort((a, b) => (a.man !== undefined) - (b.man !== undefined) || b.tot - a.tot);
  out.conti = { auto: conti.auto.size, assenti: conti.assenti.size };
  return out;
}
/* I prodotti senza unita' in fattura, su TUTTE le fatture e non sul periodo: e' un elenco di
   lavoro, e una riga dell'anno scorso senza unita' sporca i prezzi tanto quanto una di ieri.
   Solo food & beverage (07/10, richiesta del cliente): e' li' che l'unita' decide il prezzo,
   e l'elenco di tutte le macro era lungo migliaia di voci. Una voce per descrizione +
   fornitore; prima quelle ancora da scegliere, poi per spesa. Costa una passata su tutte le
   righe: la vista la chiede solo quando si apre la sottocategoria, e per decidere se mostrarla
   le basta `haSenzaUnita`, che si ferma alla prima. */
const _umDaElencare = r => r.umFatt !== undefined && !r.umGruppo && !!(r.descrizione || r.prodotto)
  && MACRO_FB.indexOf(famMacro(macroDiCat(r.categoria))) >= 0;
/* D-140: sul periodo `w` della barra, come «Peso da scegliere» (D-137); senza `w`, tutte le fatture */
function haSenzaUnita(w, soloArticoli = false) {
  for (const r of (w ? righeIn(w) : _RIGHE)) if (_umDaElencare(r) && (!soloArticoli || rigaArticoliVisibile(r))) return true;
  return false;
}
function senzaUnita(w, soloArticoli = false) {
  const righe = w ? righeIn(w) : _RIGHE;
  return senzaUnitaDi(soloArticoli ? righe.filter(rigaArticoliVisibile) : righe);
}
/* Lo stesso elenco su un insieme di righe qualunque: la scheda di un articolo (D-180) lo chiede sulle sue */
function senzaUnitaDi(righe, tutte) {
  const m = new Map();
  for (const r of righe) {
    if (tutte ? !(r.umFatt !== undefined && !r.umGruppo && !!(r.descrizione || r.prodotto)) : !_umDaElencare(r)) continue;
    const desc = r.descrizione || r.prodotto;
    const k = urChiave(desc, r.fornitore);
    let x = m.get(k);
    /* l'unita' scelta e la quantita' in quell'unita', anche se il peso poi la porta in KG (D-114) */
    if (!x) m.set(k, x = { descrizione: desc, fornitore: r.fornitore || "", prodotto: r.prodotto || desc,
      categoria: r.categoria || "Non classificato", sottocategoria: r.sottocategoria || null,
      unita: r.umMan ? (r.umConv !== undefined ? r.umConv : r.unita) : null, tot: 0, qty: 0, n: 0, ultima: r.data });
    x.tot += r.totale; x.qty += Number(r.qtyFatt !== undefined ? r.qtyFatt : r.qty) || 0; x.n++;
    if (r.data > x.ultima) x.ultima = r.data;
  }
  return [...m.values()].sort((a, b) => (a.unita != null) - (b.unita != null) || b.tot - a.tot);
}
/* Le unita' che la tendina offre: SOLO quelle standard del food cost (kg, lt, pz: Walter, 31/10), piu' «✍️ Altra…» che la vista aggiunge
   per scriverne una a mano. Mai un testo libero senza regole: «Kg» e «KG.» sarebbero due unita' diverse (la vista le porta in maiuscolo). */
const UNITA_BASE = ["KG", "LT", "PZ"];
function unitaScelte() { return UNITA_BASE.slice(); }
/* Quantita' per unita' di misura, la piu' grande per prima, "(non indicata)" in fondo. Un
   elenco e non un numero: sommare KG e CT darebbe una cifra che non e' niente. */
function qtaDi(qum) {
  return Object.entries(qum).filter(([, n]) => Math.abs(n) > 1e-9)
    .map(([unita, n]) => ({ unita, n }))
    .sort((a, b) => (a.unita === UM_ND) - (b.unita === UM_ND) || b.n - a.n);
}

/* L'albero del periodo si calcola una volta e si ricorda finche' non cambiano il periodo o una zona,
   un'unita' o un peso scritti a mano (`_biVer`, D-116): lo chiedono Articoli a ogni ridisegno (ogni
   benchmark salvato ridisegna), la scheda dell'articolo per ritrovarlo e i Preventivi, e misurato
   in Chrome su 60.000 righe costava 150 ms a volta. Chi lo legge non lo modifica: `indiceArticoli`
   riscrive solo la posizione `_i`, sempre la stessa per lo stesso albero. */
let _maCache = null;
function merceoAgg(w) {
  const ck = w.from + "|" + w.to + "|" + _biVer;
  if (_maCache && _maCache.ck === ck) return _maCache.v;
  const v = merceoAggCalcola(w);
  _maCache = { ck, v };
  return v;
}
/* I COSTI FUORI FATTURA IN ARTICOLI (D-260, Walter 16/11). Ogni scadenza di un costo dentro il periodo diventa UNA riga sintetica in «Servizi» (macro FORNITURE GENERALI),
   sotto la sua sottocategoria (Assicurazioni, POS, Carte di credito, quelle create...). Entrano SOLO qui, nell'albero di Articoli: non in `_RIGHE`, quindi non toccano
   Food cost, alert, fatture, acquisti dei KPI, ne' i centri di costo (nei conti ci sono gia' una volta sola, dentro `fissiIn`). La riga porta `_cx` (e' sintetica). */
function righeCostiExtra(w) {
  if (!COSTI || !w || !costiExtra().length || NASCOSTE.has(COSTI.CATEGORIA)) return [];
  const out = [];
  /* un periodo che arriva all'ultimo giorno di dati (l'ultima fattura) comprende anche i giorni fino a OGGI: un costo scritto con scadenza oggi (o dopo l'ultima fattura) deve vedersi */
  const oggiIso = isoD(new Date()), fino = w.to >= isoD(END) && oggiIso > w.to ? oggiIso : w.to;
  for (const c of costiExtra()) {
    const sotto = COSTI.sottoDi(c);
    for (const d of COSTI.scadenze(c, w.from, fino))
      out.push({ data: d, fornitore: c.fornitore || "Fuori fattura", categoria: COSTI.CATEGORIA, sottocategoria: sotto, gruppo: null, prodotto: c.descrizione,
        descrizione: c.descrizione, qty: 1, unita: "PZ", totale: Number(c.importo) || 0, nc: false, sdi: null, num: null, codice: null, _cx: true, _cxId: c.id });
  }
  return out;
}
function merceoAggCalcola(w) {
  const cats = {};
  const ex = righeCostiExtra(w);
  /* le righe devono restare in ordine di data (l'ultimo giorno si azzera solo in avanti): con i costi in mezzo si riordina, il sort e' stabile */
  const righeAlbero = ex.length ? righeIn(w).concat(ex).sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0)) : righeIn(w);
  for (const r of righeAlbero) {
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
    let zona = zonaRiga(r), zman = false;
    if (zona != null) {
      const desc = r.descrizione || r.prodotto;
      zman = !!zonaManuale(r.gruppo, desc, r.fornitore);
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
        tot: 0, qty: 0, unita: r.unita, n: 0, ncN: 0, ncTot: 0, ncQty: 0, _rr: [], _forn: new Set(), _desc: new Map(), _px: {}, _esc: null });
    rf.tot += r.totale; rf.qty += r.qty; rf.n++;
    /* note di credito e resi (segno meno): la scheda dice quanto del netto ne e' stato tolto */
    if (r.nc || r.totale < 0) { rf.ncN++; rf.ncTot += r.totale; rf.ncQty += r.qty; }
    rf._rr.push(r);   // riferimenti (D-039): la scheda mostra fattura e nota di credito che si compensano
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
    } else if (rigaEsclusa(r) && prezzoRigaBase(r) != null) {
      /* una fattura esclusa dai prezzi: la scheda la elenca a parte, per poterla rimettere (D-154) */
      (rf._esc || (rf._esc = [])).push(r);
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
          righeAll: rf.ncN ? rf._rr : null,
          descForn: Object.fromEntries([...rf._desc.entries()].map(([k, v]) => [k, [...v]])),
          prezzi: prezziDi(rf._px),
          escluse: rf._esc || [],
        })).sort((a, b) => b.tot - a.tot);
        return { k: g.k, tot: g.tot, n: g.n, qta: qtaDi(g.qum), refs,
          /* zone in ordine di spesa, "Zona non indicata" sempre in fondo: e' lavoro, non origine */
          zone: Object.values(g.zone).map(z => ({ k: z.k, tot: z.tot, n: z.n, qta: qtaDi(z.qum),
            nd: z.k === ZONA_ND || z.k === SENZA_SOTT, altro: z.k === ZONA_ALTRO[g.k], refs: refs.filter(rf => rf.zona === z.k),
            coppie: [...z.cop.values()].map(c => ({ descrizione: c.descrizione, fornitore: c.fornitore,
              man: c.man, tot: c.tot, n: c.n, qta: qtaDi(c.qum) })).sort((a, b) => b.tot - a.tot) }))
            .sort((a, b) => a.nd - b.nd || a.altro - b.altro || b.tot - a.tot),
          /* le zone che si possono scegliere a mano per questo gruppo, e dove torna chi la toglie */
          zoneAmmesse: zoneGruppo(g.k), zonaTorna: ZONA_ALTRO[g.k] || (ZONE_GRP[g.k] ? ZONA_ND : SENZA_SOTT),
          /* D-200: quanti sottogruppi ha creato il cliente, per il tasto «Sottogruppi» del gruppo */
          voci: vociGruppo(g.k) };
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
   Il minimo e' quello degli ULTIMI 12 MESI fino alla fine del periodo scelto (D-142, `benchFin`: prima
   era quello del periodo, e cambiava col periodo), ed e' una riga vera di fattura (prezzoRiga: resi, omaggi
   e righe senza quantita' fuori) che porta con se' fornitore, descrizione e data: un benchmark che
   non dice da dove viene e' un'opinione (D-031). E' fragile per costruzione (una consegna sotto
   prezzo sposta tutto), per questo si vede sempre da dove viene. Non si salva mai in prezzi_base:
   e' un calcolo del periodo, non una scelta del cliente. Un benchmark scritto a mano vince sempre:
   `baseManuale(serie)` lo passa la vista, che sa dove sono salvati. */
const MACRO_BENCH = new Set(["FOOD", "BEVERAGE", "ATTREZZATURE E MATERIALI"]);
const GRUPPO_ND = "Altri articoli";           // il gruppo di fallback (config: gruppi.fallback)
const UM_MISURA = new Set(["KG", "LT"]);
/* D-208: le serie di prezzo e i benchmark raggruppano sul nome SENZA lotto ne' progressivo di consegna (match.js), cosi' le
   consegne dello stesso prodotto sono una serie sola. `descrizione` resta quella grezza (e' l'identita' di righe escluse, zone, unita'). */
const _normD = s => { const t = String(s == null ? "" : s), f = window.MEDUZA_MATCH && window.MEDUZA_MATCH.nomeProdotto;
  return (f ? f(t) : t).toUpperCase().replace(/\s+/g, " ").trim(); };
const chiaveSerie = (desc, forn, um) => _normD(forn) + "|" + _normD(desc) + "|" + umNorm(um);
/* Con chi si confronta una riga: "G" = micro-categoria (e zona), "A" = stesso articolo. null =
   nessun benchmark automatico (senza unita', o fuori dalle macro della merce). Ricordata per riga
   (Articoli la chiede per ogni referenza a ogni ridisegno) in una WeakMap, non sulla riga: il
   payload non si sporca. Si butta quando una zona o un'unita' scritte a mano cambiano. */
let _biVer = 0, _biCache = null, _biArt = null, _bkVer = 0, _bk = new WeakMap();
function chiaveBench(r) {
  if (_bkVer !== _biVer) { _bk = new WeakMap(); _bkVer = _biVer; }
  let k = _bk.get(r);
  if (k !== undefined) return k;
  k = null;
  const um = umNorm(r.unita), mc = macroDiCat(r.categoria);
  if (um !== UM_ND && MACRO_BENCH.has(famMacro(mc))) {
    const z = zonaRiga(r);
    k = famMacro(mc) === "FOOD" && UM_MISURA.has(um) && r.gruppo && r.gruppo !== GRUPPO_ND && !(z != null && z === ZONA_ND)
      ? "G\u0000" + r.sottocategoria + "\u0000" + r.gruppo + "\u0000" + (z == null ? "" : z) + "\u0000" + um
      : "A\u0000" + _normD(r.descrizione || r.prodotto) + "\u0000" + um;
  }
  _bk.set(r, k);
  return k;
}
/* D-142: il minimo si cerca sempre negli ULTIMI 12 MESI a calendario fino alla fine del periodo scelto
   (con i preset = l'ultimo giorno di dati), qualunque sia la durata del periodo: con «7 giorni» il
   minimo di una settimana sarebbe il prezzo di quella settimana, non il benchmark. Un periodo scelto
   nel passato guarda i suoi 12 mesi, non quelli di oggi. */
const BENCH_MESI_FORN = 6;   // finestra del benchmark quando il prodotto ha piu' fornitori
const benchFin = w => {
  const to = dparse(w.to);
  let from = meseIndietro(to, 12);
  if (from < START) from = new Date(START);
  return { from: isoD(from), to: w.to };
};
/* Il minimo di ogni confronto nei 12 mesi. Una passata sulle righe, ricordata finche' non cambiano
   fine del periodo, zona o unita' scritte a mano: Alert e Articoli la chiedono nello stesso ridisegno. */
function benchIdx(w, soloArticoli = false) {
  soloArticoli = soloArticoli && !!SESS && SESS.livello !== 1;
  const f = benchFin(w);
  const ck = f.from + "|" + f.to + "|" + _biVer;
  const cache = soloArticoli ? _biArt : _biCache;
  if (cache && cache.ck === ck) return cache.idx;
  const idx = new Map();
  const da6 = isoD(meseIndietro(dparse(w.to), BENCH_MESI_FORN));
  for (const r of righeIn(f)) {
    if (soloArticoli && !rigaArticoliVisibile(r)) continue;
    const p = prezzoRiga(r);
    if (p == null) continue;
    const k = chiaveBench(r);
    if (k == null) continue;
    let b = idx.get(k);
    if (!b) {
      const pz = k.split("\u0000");
      idx.set(k, b = { k, gruppo: pz[0] === "G", unita: pz[pz.length - 1],
        nome: pz[0] === "G" ? pz[2] + (pz[3] ? " › " + pz[3] : "") : null,
        p, r, forn: new Set(), forn6: new Set(), p6: null, r6: null, desc: new Set(), serie: new Map() });
    }
    if (p <= b.p) { b.p = p; b.r = r; }                       // a parita', il piu' recente
    b.forn.add(r.fornitore);
    /* Lo stesso prodotto da piu' fornitori (il gruppo e il suo sottogruppo): il benchmark e' il prezzo piu' basso degli
       ULTIMI 6 MESI (richiesta del cliente, 28/10), non dei 12. Si tiene a parte il minimo di quella finestra. */
    if (r.data >= da6) { b.forn6.add(r.fornitore); if (b.p6 == null || p <= b.p6) { b.p6 = p; b.r6 = r; } }
    const dn = _normD(r.descrizione || r.prodotto);
    b.desc.add(dn);
    /* il minimo di ogni prodotto (fornitore + descrizione + unita') del confronto: da qui si sceglie il benchmark a mano (D-180) */
    const sk = _normD(r.fornitore) + "|" + dn + "|" + umNorm(r.unita), sr = b.serie.get(sk);
    if (!sr) b.serie.set(sk, { p, r, n: 1 });
    else { sr.n++; if (p <= sr.p) { sr.p = p; sr.r = r; } }
  }
  for (const b of idx.values()) if (b.forn.size > 1 && b.r6) { b.p = b.p6; b.r = b.r6; b.fin6 = true; }
  /* Il benchmark scelto a mano per un confronto (D-180) vince sul piu' basso: vale il minimo dei 12 mesi di quel prodotto.
     Se quel prodotto nei 12 mesi non e' stato comprato resta il piu' basso, e la vista lo dice (`sceltoNo`). */
  for (const [k, sk] of benchScelteMappa()) {
    const b = idx.get(k), sr = b && b.serie.get(sk);
    if (!b) continue;
    if (sr) { b.p = sr.p; b.r = sr.r; b.scelto = true; } else b.sceltoNo = true;
  }
  if (soloArticoli) _biArt = { ck, idx }; else _biCache = { ck, idx };
  return idx;
}
/* ------------- il benchmark scelto a mano (D-180) */
/* Richiesta del cliente (26/10): «selezionare manualmente il benchmark tra quelli del gruppo come default per il gruppo».
   Il confronto e' quello di `chiaveBench` (gruppo + zona + unita', o lo stesso articolo); la scelta e' un prodotto di quel
   confronto (fornitore + descrizione), e il benchmark diventa il suo prezzo minimo dei 12 mesi, la stessa regola
   dell'automatico. Sta su Neon (`benchmark_scelto`, chiave = la chiave del confronto con «¦» al posto del separatore
   interno, che il database non ammette) e viaggia da /api/prezzi_base come le altre scelte a mano. */
const BS_SEP = "¦";
const benchSceltaChiave = bk => String(bk).split("\u0000").join(BS_SEP);
const _bsBk = ch => String(ch).split(BS_SEP).join("\u0000");
function benchScelteMappa() {
  const m = new Map();
  for (const e of (Array.isArray(window.BENCH_SCELTI_DB) ? window.BENCH_SCELTI_DB : [])) {
    if (!(e && e[0] && e[1] && e[2])) continue;
    const bk = _bsBk(e[0]), um = bk.split("\u0000").pop();
    m.set(bk, _normD(e[2]) + "|" + _normD(e[1]) + "|" + um);
  }
  return m;
}
/* Dopo un salvataggio: `scritto` = [chiave, descrizione|null, fornitore|null], null = tolta (torna l'automatico) */
function benchScelteScritte(righe) {
  if (!Array.isArray(window.BENCH_SCELTI_DB)) window.BENCH_SCELTI_DB = [];
  const db = window.BENCH_SCELTI_DB;
  for (const [ch, d, f] of righe || []) {
    for (let i = db.length - 1; i >= 0; i--) if (db[i][0] === ch) db.splice(i, 1);
    if (d && f) db.push([ch, d, f]);
  }
  _biVer++;
}
/* I prodotti fra cui si sceglie, per un confronto: il piu' basso per primo. `attuale` e' quello che oggi fa da benchmark. */
function benchCandidati(bk, w, soloArticoli = false) {
  const b = benchIdx(w, soloArticoli).get(bk);
  if (!b) return null;
  const lista = [...b.serie.values()].map(s => ({ p: s.p, d: s.r.data, f: s.r.fornitore, desc: s.r.descrizione || s.r.prodotto,
    n: s.n, r: s.r, attuale: s.r === b.r }))
    .sort((a, c) => a.p - c.p || (a.d < c.d ? 1 : a.d > c.d ? -1 : 0));
  return { lista, scelto: !!b.scelto, sceltoNo: !!b.sceltoNo, nome: b.nome, unita: b.unita, gruppo: b.gruppo };
}
/* Il benchmark di un confronto (quello che sta scritto accanto al prezzo), dalla sua chiave */
function benchPuntoDi(bk, w, soloArticoli = false) { const b = benchIdx(w, soloArticoli).get(bk); return b ? benchPunto(b) : null; }
/* Il benchmark automatico di un insieme di righe nella stessa unita' (la referenza aperta in
   Articoli, che puo' avere piu' descrizioni): il piu' basso dei loro confronti. */
function benchDi(righe, w, soloArticoli = false) {
  const idx = benchIdx(w, soloArticoli), viste = new Set();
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
/* ANOMALIE DI PREZZO (D-175). Un prezzo battuto male in fattura (BRISKET a 0,15 € quando di solito costa 15) fa due
   danni: e' un rincaro/ribasso falso e, se e' basso, diventa IL benchmark (il minimo dei 12 mesi). Si segnala ogni riga
   del periodo che si discosta di almeno ANOM_SOGLIA dal prezzo TIPICO della sua serie (stesso fornitore, stessa
   descrizione, stessa unita') negli ultimi 12 mesi: la mediana, perche' il minimo e' proprio cio' che l'errore sposta.
   Serve un minimo di acquisti (con due non si sa quale dei due sia sbagliato). Non si esclude nulla da sole: un prezzo
   cambiato davvero (listino nuovo, stagione) e' un'informazione, e l'esclusione e' una scelta di chi conosce la fattura
   («Escludi riga», D-175). Una riga gia' esclusa non c'e' piu' in prezzoRiga: esce dall'elenco e dalla mediana. */
const ANOM_SOGLIA = 0.20, ANOM_MIN = 3;
function anomaliePrezzo(w) {
  const f = benchFin(w), serie = new Map();
  for (const r of righeIn(f)) {
    const p = prezzoRiga(r);
    if (p == null) continue;
    const k = chiaveSerie(r.descrizione || r.prodotto, r.fornitore, r.unita);
    let s = serie.get(k);
    if (!s) serie.set(k, s = { ps: [], rr: [] });
    s.ps.push(p); s.rr.push(r);
  }
  const idx = benchIdx(w), out = [];
  for (const s of serie.values()) {
    if (s.ps.length < ANOM_MIN) continue;
    const ord = s.ps.slice().sort((a, b) => a - b), m = ord.length >> 1;
    const med = ord.length % 2 ? ord[m] : (ord[m - 1] + ord[m]) / 2;
    if (!(med > 0)) continue;
    for (let i = 0; i < s.rr.length; i++) {
      const r = s.rr[i];
      if (!inR(r.data, w)) continue;
      const sc = s.ps[i] / med - 1;
      if (Math.abs(sc) < ANOM_SOGLIA - 1e-9) continue;   // tolleranza: 15 su mediana 12,5 e' +20% esatto, non +19,999…
      const bk = chiaveBench(r), b = bk == null ? null : idx.get(bk);
      out.push({ r, p: s.ps[i], med, sc, n: s.ps.length, bench: b ? b.p : null, eMinimo: !!b && b.r === r });
    }
  }
  return out.sort((a, b) => Math.abs(b.sc) - Math.abs(a.sc));
}
/* Cio' che la vista scrive accanto al benchmark: quanto, da chi, quando, e contro quanti. `conv`: la riga
   del minimo era contata in un'altra unita' e il peso l'ha portata in KG (D-114), quindi si dice con che peso. */
const benchPunto = b => ({ k: b.k, scelto: !!b.scelto, sceltoNo: !!b.sceltoNo, p: b.p, d: b.r.data, f: b.r.fornitore, desc: b.r.descrizione || b.r.prodotto, r: b.r,
  serie: chiaveSerie(b.r.descrizione || b.r.prodotto, b.r.fornitore, b.r.unita),
  gruppo: b.gruppo, nome: b.nome, nForn: b.forn.size, nArt: b.desc.size,
  conv: b.r.umConv !== undefined ? { da: umNorm(b.r.umConv), kg: b.r.kgU, a: b.r.unita } : null });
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
    if (prezzoRiga(r) == null || !MACRO_BENCH.has(famMacro(macroDiCat(r.categoria)))) continue;
    if (umNorm(r.unita) === UM_ND) { senzaUm++; continue; }
    const desc = r.descrizione || r.prodotto || "";
    const k = chiaveSerie(desc, r.fornitore, r.unita);
    let s = S.get(k);
    if (!s) S.set(k, s = { k, prodotto: desc, nome: r.prodotto, fornitore: r.fornitore,
      unita: umNorm(r.unita), macro: macroDiCat(r.categoria), cat: r.categoria, sub: r.sottocategoria,
      grp: r.gruppo || null, zona: zonaRiga(r), bk: chiaveBench(r), righe: [] });
    s.righe.push(r);
  }
  const out = [...S.values()].map(s => {
    const R = s.righe;   // in ordine di data: righeIn() e' una fetta di _RIGHE
    let tot = 0, qty = 0, min = R[0], max = R[0];
    for (const r of R) {
      tot += r.totale; qty += r.qty;
      const p = prezzoUnit(r);
      if (p <= prezzoUnit(min)) min = r;   // a parita', il piu' recente
      if (p >= prezzoUnit(max)) max = r;
    }
    const b = s.bk == null ? null : idx.get(s.bk);
    const auto = b ? benchPunto(b) : null;
    const man = baseManuale ? baseManuale(s) : null;
    const minimo = auto ? auto.p : prezzoUnit(min);
    const base = man > 0 ? man : minimo;
    /* mezzo centesimo: sotto e' arrotondamento della fattura, non un prezzo diverso. Le differenze
       fattura per fattura, (prezzo - benchmark) x quantita': sopra e sotto sommate a parte. */
    let sopra = 0, piu = 0, meno = 0;
    for (const r of R) {
      if (prezzoUnit(r) - base > 0.005) sopra++;
      const d = r.totale - base * r.qty;
      if (d > 0) piu += d; else meno += d;
    }
    const ultD = R[R.length - 1].data;
    const ult = _pxPunto(rigaMediana(R.filter(r => r.data === ultD)));
    return { k: s.k, prodotto: s.prodotto, nome: s.nome, fornitore: s.fornitore, unita: s.unita,
      macro: s.macro, cat: s.cat, sub: s.sub, grp: s.grp, zona: s.zona,
      base, manuale: man > 0, man: man > 0 ? man : null, minimo, auto, min: Object.assign(_pxPunto(min), { r: min }), ult, righe: R,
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
   dato mancante. La macro non porta una quantita' (D-154, richiesta del cliente): «15.831 kg + 8.060 pz + 2.614
   unita' + altre» sommava merci che non si sommano, e non serviva; le quantita' stanno dalla categoria in giu'. */
function merceoPerMacro(cats) {
  const byM = {};
  for (const c of cats) {
    const m = byM[c.macro] || (byM[c.macro] = { k: c.macro, tot: 0, n: 0, cats: [] });
    m.tot += c.tot; m.n += c.n; m.cats.push(c);
  }
  /* Le macro e le categorie create da Setup si mostrano anche a 0 prodotti: servono per vederle e per ordinare il primo acquisto. */
  for (const e of creaLista()) {
    if (e[0] === "macro" && !byM[e[2]]) byM[e[2]] = { k: e[2], tot: 0, n: 0, cats: [] };
    else if (e[0] === "categoria" && e[3] && e[2] !== "Non classificato" && !cats.some(c => c.k === e[2])) {
      const m = byM[e[3]] || (byM[e[3]] = { k: e[3], tot: 0, n: 0, cats: [] });
      if (!m.cats.some(c => c.k === e[2])) m.cats.push({ k: e[2], macro: e[3], tot: 0, n: 0, qta: null, subs: [] });
    }
  }
  const ord = MACRO_ORDINE.length ? MACRO_ORDINE : Object.keys(byM).sort();
  const out = [];
  for (const k of ord) if (byM[k]) { out.push(byM[k]); delete byM[k]; }
  /* Una macro che esiste nei dati ma non nell'ordine non viene nascosta: sparire
     senza dirlo e' peggio che comparire in fondo. `check_merceo.js` la fa fallire. */
  for (const k of Object.keys(byM)) out.push(byM[k]);
  return out;
}

/* ------------- variazione dei prezzi di una categoria sul periodo precedente (D-154) */
/* Richiesta del cliente (19/10): nel riquadro della categoria, il confronto «speculare» del prezzo col periodo
   precedente, con un grafico dell'andamento in percentuale.
   COSA SI MISURA. Un prezzo medio di categoria non esiste: chili, pezzi e litri non si sommano, e una categoria che
   compra piu' pesce pregiato sembrerebbe «piu' cara» senza che nessun prezzo sia salito. Si confronta un PANIERE
   FISSO: gli articoli comprati in tutti e due i periodi (stesso fornitore, stessa descrizione in fattura, stessa unita':
   `chiaveSerie`). Ognuno ha il prezzo medio (spesa ÷ quantita') che aveva nel periodo precedente, `pp`. L'indice e'
       Σ spesa ÷ Σ (pp × quantita') − 1
   cioe' quanto costerebbe oggi il paniere comprato davvero se ogni prezzo fosse rimasto quello di allora. La stessa
   formula vale per tutto il periodo (il numero grosso) e per ogni intervallo del grafico: sommando gli intervalli si
   torna al numero grosso, e il periodo precedente fa 0% per costruzione. Cio' che non e' stato comprato in tutti e due
   non entra, e la copertura (articoli e quota di spesa) si dice sempre: un dato che non c'e' non si stima.
   IL GRAFICO. I due periodi hanno la stessa durata e si sovrappongono giorno per giorno (la «specularita'»), in al
   piu' PV_BUCKET intervalli. 0% = quanto pagavi in media nel periodo precedente.
   Valgono i filtri dei prezzi di sempre (`prezzoRiga`: resi, omaggi, righe senza quantita' fuori) e, senza unita',
   niente confronto: come il benchmark. Senza periodo precedente («Tutto», o prima dell'inizio dei dati) il confronto
   non c'e' e lo si dice. La preparazione e' una passata sulle righe dei due periodi, ricordata finche' non cambiano
   periodo o scelte a mano (`_biVer`); la categoria si calcola su richiesta. */
const PV_BUCKET = 12;
let _pvC = null, _pvArt = null;
const _giorniPiu = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const _gN = d => Math.round(d.getTime() / 864e5);          // il giorno come numero intero (l'ora legale non lo sposta)
function pvPrepara(w, wp, soloArticoli = false) {
  if (!wp || !(wp.gg > 0) || !(w.gg > 0)) return null;
  soloArticoli = soloArticoli && !!SESS && SESS.livello !== 1;
  const ck = w.from + "|" + w.to + "|" + wp.from + "|" + wp.to + "|" + _biVer;
  const cache = soloArticoli ? _pvArt : _pvC;
  if (cache && cache.ck === ck) return cache.v;
  /* durata nominale: la distanza fra le due fini. I periodi si allineano dall'inizio nominale, anche se uno dei due
     e' stato accorciato dall'inizio dei dati: i primi intervalli restano vuoti, non si spostano gli altri */
  const ggN = Math.round((dparse(w.to) - dparse(wp.to)) / 864e5);
  if (!(ggN > 0)) return null;
  const arts = new Map();
  for (const r of righeIn(w)) {
    if (soloArticoli && !rigaArticoliVisibile(r)) continue;
    if (prezzoRiga(r) == null) continue;
    const um = umNorm(r.unita);
    if (um === UM_ND) continue;
    const k = chiaveSerie(r.descrizione || r.prodotto, r.fornitore, um);
    let a = arts.get(k);
    if (!a) arts.set(k, a = { macro: macroDiCat(r.categoria), cat: r.categoria || "Non classificato",
      nT: 0, nQ: 0, pT: 0, pQ: 0, rn: [], rp: [] });
    a.nT += r.totale; a.nQ += r.qty; a.rn.push(r);
  }
  for (const r of righeIn(wp)) {
    if (soloArticoli && !rigaArticoliVisibile(r)) continue;
    if (prezzoRiga(r) == null) continue;
    const um = umNorm(r.unita);
    if (um === UM_ND) continue;
    const a = arts.get(chiaveSerie(r.descrizione || r.prodotto, r.fornitore, um));
    if (!a) continue;
    a.pT += r.totale; a.pQ += r.qty; a.rp.push(r);
  }
  const larg = Math.max(1, Math.ceil(ggN / PV_BUCKET));
  const a0 = _giorniPiu(dparse(w.to), -(ggN - 1)), p0 = _giorniPiu(dparse(wp.to), -(ggN - 1));
  const v = { arts, ggN, larg, nb: Math.ceil(ggN / larg), w, wp, a0, p0, a0n: _gN(a0), p0n: _gN(p0), gi: new Map(),
    rc: new Map(), rm: new Map() };
  if (soloArticoli) _pvArt = { ck, v }; else _pvC = { ck, v };
  return v;
}
/* Il confronto di un insieme di articoli (`filtro(a)`): il numero grosso, la copertura e, con `grafico`, gli intervalli
   e gli articoli che pesano di piu'. Senza `grafico` e' una passata sola e leggera (il segno accanto a ogni categoria). */
function pvDi(P, filtro, grafico) {
  const nb = P.nb, nu = [new Float64Array(nb), new Float64Array(nb)], de = [new Float64Array(nb), new Float64Array(nb)],
    nn = [new Int32Array(nb), new Int32Array(nb)];
  let nArt = 0, nConf = 0, spTot = 0, spConf = 0, sNum = 0, sDen = 0;
  const mov = [];
  const dN = s => { let v = P.gi.get(s); if (v === undefined) P.gi.set(s, v = _gN(dparse(s))); return v; };
  for (const a of P.arts.values()) {
    if (!filtro(a)) continue;
    nArt++; spTot += a.nT;
    if (!(a.pQ > 0)) continue;
    const pp = a.pT / a.pQ;
    nConf++; spConf += a.nT; sNum += a.nT; sDen += pp * a.nQ;
    if (!grafico) continue;
    const r0 = a.rn[0];
    const desc = r0.descrizione && r0.descrizione !== r0.prodotto ? r0.descrizione : "";
    mov.push({ nome: r0.prodotto || r0.descrizione, desc, fornitore: r0.fornitore || "", unita: umNorm(r0.unita),
      extra: a.nT - pp * a.nQ, pct: (a.nT / a.nQ / pp - 1) * 100, p0: pp, p1: a.nT / a.nQ });
    for (const [rr, base, i] of [[a.rp, P.p0n, 0], [a.rn, P.a0n, 1]]) {
      const bt = new Map();
      for (const r of rr) {
        const k = Math.min(nb - 1, Math.max(0, Math.floor((dN(r.data) - base) / P.larg)));
        const b = bt.get(k) || (bt.set(k, { t: 0, q: 0 }), bt.get(k));
        b.t += r.totale; b.q += r.qty;
      }
      for (const [k, b] of bt) { nu[i][k] += b.t; de[i][k] += pp * b.q; nn[i][k]++; }
    }
  }
  const delta = sDen > 0 ? (sNum / sDen - 1) * 100 : null, extra = sDen > 0 ? sNum - sDen : null;
  if (!grafico) return { nArt, nConf, spTot, spConf, delta, extra };
  const pt = (i, k) => nn[i][k] ? { v: (nu[i][k] / de[i][k] - 1) * 100, n: nn[i][k] } : null;
  const bucket = [];
  for (let k = 0; k < nb; k++) {
    const dA = _giorniPiu(P.a0, k * P.larg), aA = _giorniPiu(dA, P.larg - 1);
    const dP = _giorniPiu(P.p0, k * P.larg), aP = _giorniPiu(dP, P.larg - 1);
    bucket.push({ da: isoD(dA), a: isoD(aA > dparse(P.w.to) ? dparse(P.w.to) : aA),
      pda: isoD(dP), pa: isoD(aP > dparse(P.wp.to) ? dparse(P.wp.to) : aP), prec: pt(0, k), att: pt(1, k) });
  }
  mov.sort((x, y) => Math.abs(y.extra) - Math.abs(x.extra));
  /* `salite` (D-170): TUTTI gli articoli il cui prezzo e' salito nel periodo, dal maggior costo in su: «variazioni prodotti» */
  return { nArt, nConf, spTot, spConf, delta, extra, bucket, mov: mov.filter(m => Math.abs(m.extra) >= 0.005).slice(0, 3),
    salite: mov.filter(m => m.extra >= 0.005 && m.pct > 0).sort((x, y) => y.extra - x.extra) };
}

/* Il numero di una categoria (`tipo` "c") o di una macro ("m"), senza grafico, ricordato nel confronto */
function pvSintesi(P, tipo, k) {
  const m = tipo === "m" ? P.rm : P.rc;
  let v = m.get(k);
  if (v === undefined) m.set(k, v = pvDi(P, tipo === "m" ? (a => a.macro === k) : (a => a.cat === k), false));
  return v;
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
  /* i costi fuori fattura (D-242): con la natura che ha scelto chi li ha scritti */
  for (const x of costiExtraIn(w)) add(x.voce, x.natura === "Personale" || x.natura === "Tassazione su lavoro" || x.natura === "Ammortamenti" ? x.natura : "Fisso", x.importo);
  return Object.values(out).sort((a, b) => b.importo - a.importo);
}

/* aggregati di una finestra qualsiasi, riusabili dal confronto A/B */
function aggWindow(w) {
  const ric = ricaviIn(w), rg = righeIn(w);
  const fatt = haRicavi ? sum(ric, x => x.imponibile) : null;
  const materie = sum(rg, x => x.totale);
  const fissi = fissiIn(w);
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
  /* i fissi di ogni mese: la media delle fatture + i costi fuori fattura che cadono in QUEL mese (D-242) */
  const fissiM = ms.map(m => { const y = +m.slice(0, 4), mm = +m.slice(5, 7); return fissiTot + costiExtraIn({ from: m + "-01", to: m + "-" + String(new Date(Date.UTC(y, mm, 0)).getUTCDate()).padStart(2, "0"), gg: 30 }).reduce((t, x) => t + x.importo, 0); });
  return { ms, labels: ms.map(ymLabel), fatt, mat, cop, fissi: fissiM };
}

/* LA SINCRONIA FRA COMPUTER (D-224). Le scelte condivise (benchmark, zone, unita', pesi, classi, nomi, emoji, categorie create ed eliminate, cestino,
   fatture e righe escluse) stanno in variabili globali scritte da boot.js. Quando un altro computer le cambia, src/sync.js le riscrive e chiama
   QUESTA: ricostruisce tutti gli indici e le passate sulle righe, nell'ordine in cui lo fa il primo avvio, e invalida le cache dei calcoli
   (`_biVer`). Ritorna { ricarica }: true se serve ricaricare la pagina, perche' un prodotto TOLTO dal cestino non si puo' rimettere in memoria
   (le sue righe sono state tolte sul posto all'avvio). */
function rileggiScelte(prima) {
  _scIdx = null; _spIdx = null; _emoIdx = null; _nomiIdx = null; _zmIdx = null; _vociIdx = null; _umIdx = null; _pmIdx = null; _pmCoppie = null; _urIdx = null;
  _cmIdx = null; _elIdx = null; _alberoC = null; _famIdx = null;
  applicaEscluse();
  applicaRigheEscluse();
  applicaCreate();
  applicaClassi();
  applicaUnita();
  let ricarica = false;
  const ora = new Set((Array.isArray(window.CESTINO_DB) ? window.CESTINO_DB : []).filter(e => e && e[0] && e[1]).map(e => urChiave(e[0], e[1])));
  for (const k of (prima && prima.cestino) || []) if (!ora.has(k)) ricarica = true;
  escludiCestinati();
  if (window._MEDUZA_BASE && window._MEDUZA_BASE.rileggi) window._MEDUZA_BASE.rileggi();
  _biVer++;
  return { ricarica };
}
const cestinoChiavi = () => (Array.isArray(window.CESTINO_DB) ? window.CESTINO_DB : []).filter(e => e && e[0] && e[1]).map(e => urChiave(e[0], e[1]));

window.MEDUZA = { rileggiScelte, cestinoChiavi, D, SESS, puo, VEDE_TOT, totCat, TOT_MASCHERA, NASCOSTE, categorieElenco, eur, num, nfmt, pct, kEur, esc, escA, urlFattura, linkFattura, sum, byDesc, delta, dlHtml, chart, colTema, legend, bar,
  voceArticoliVisibile, categoriaArticoliVisibile,
  range, inR, ricaviIn, acquistiIn, righeIn, noteCestino, fissiIn, fissiDettIn, fissiTot, costiExtraIn, costiExtraAnnuo, kpis, mesi, serieMese,
  ymsIn, ymWindow, referenzeIn, aggWindow, ymOverlap, ymRevOverlap,
  refAgg, costiCat, START, merceoAgg, merceoPerMacro, ASSENTI, manca, haRicavi,
  emoMacro, emoCat, emoSub, emoGrp, macroDiCat, MACRO_NC, ZONA_ND, SENZA_SOTT, r2, zonaManuale, zonaManualeScritta, zoneVociScritte, zoneGruppo, vociGruppo, zonaRiga, nomeVoce, nomiScritti, NOMI_LIV, emojiScritte, creaScritte, creaLista, eCreata, famMacro, elimScritte, elimElenco, eliminataVoce, voceVuota, cestinoVoci, cestinoScritto, ricaricaVista, CESTINO_GIORNI, UNITA_BASE,
  classeManuale, classiManualiScritte, alberoClassi, classeDi, MACRO_ORDINE,
  unitaManuale, unitaManualeScritta, senzaUnita, haSenzaUnita, unitaScelte,
  unitaRif, urChiave, UNITA_MACRO, MACRO_FB, UNITA_GRUPPO,
  scartoProdotto, scartoScritto, prezzoNettoScarto, sottoprodotti, sottoprodottiAmmessi, sottoprodottiScritti, costoSottoprodotti,
  pesoLetto, pesoPer, pesoManuale, pesoManualeScritto, pesoDaScegliere, haPesoDaScegliere, pesoNota, kgTxt,
  contiPer, pkVal, pkConv, convTxt, UNITA_PZ, famUm,
  convUnica,
  benchFin, benchChiave: chiaveBench, benchChiaveDa: _bsBk, benchSceltaChiave, benchScelteScritte, benchCandidati, benchPuntoDi, senzaUnitaDi,
  prezzoUnit, serieBench, benchDi, anomaliePrezzo, ANOM_SOGLIA, ANOM_MIN, chiaveSerie, UM_ND, umNorm, prezziPerGiorno, prezzoRiga, rigaMediana,
  pvPrepara, pvDi, pvSintesi, MACRO_BENCH, fatturaEsclusa, fattureEscluseScritte, rigaEsclusa, rigaEsclusaSola, motivoRigaEsclusa, righeEscluseScritte, chiaveRiga,
  CENTRO_COL, CAT_COL, PERIODI, dLabel, ymLabel, END, dparse, isoD, dIT, dtIT,
  getPer: () => PER, setPer: v => { PER = v; }, nomePrec,
  getCustom: () => (CUSTOM ? { from: CUSTOM.from, to: CUSTOM.to, gg: CUSTOM.gg } : null),
  setCustom, ancora, setFineSezione, setLimiteA, LIMITI: LIM, rangePreset,
  perGg };
})();
