/* MEDUZA — Fatture (D-141): l'archivio di tutte le fatture ricevute, con ricerca, filtri,
 * ordinamenti e il segno «pagata» messo a mano.
 *
 * Walter, 15/10: «visualizzare il database con tutte le fatture, opzione di ricerca per fornitore,
 * flag pagate vs non pagate (per ora solo manuale), opzioni filtro e ordinamento di ogni tipo
 * possibile e barra di ricerca. La fattura visualizzata e' la ricostruzione dal file XML.»
 *
 * DA DOVE VENGONO. Le testate da /api/fatture (tabella `fattura` su Neon: netto a pagare, totale
 * documento, ritenuta, scadenza, tipo; imponibile e IVA sommati dalle righe), tutte in una volta:
 * ricerca, filtri e ordine girano qui, senza una richiesta per tasto. Il segno «pagata» sta in
 * `fattura_pagamento` e lo scrive solo chi ha il permesso «pagamenti». Le righe del payload
 * (`D.acquisti`) servono a due cose sole: cercare dentro le descrizioni dei prodotti e filtrare
 * per categoria; dove il payload non c'e' (finestra piu' corta) le fatture restano, senza righe.
 * La fattura si apre in una scheda nuova da /api/fattura, impaginata dall'XML originale (D-075).
 *
 * LE DATE LE DECIDE IL PERIODO IN ALTO (D-145). Niente filtro date proprio: l'elenco segue sempre il
 * periodo scelto in alto (preset o «Da… a…») e si rifa' a ogni scelta, perche' cambiare il periodo
 * ridisegna la sezione. «Tutto» non mette limiti, nemmeno quelli della finestra del payload: e'
 * l'archivio intero. Il periodo vale sulla data della fattura. Lo dice la riga ferma in alto, insieme
 * ai totali «Ricevute» e «Da pagare» e alla variazione sul periodo precedente (restano in vista scorrendo l'elenco).
 *
 * CATEGORIE E RIGHE (D-150). Non c'e' un filtro a tendina: prodotto, categoria, sottocategoria e gruppo
 * si cercano nella barra. Se la ricerca tocca un ARTICOLO (non il fornitore), la riga della fattura si
 * evidenzia e sotto il fornitore compare il percorso giallo di cio' che e' stato trovato (macro > categoria
 * > sottocategoria > gruppo); il clic sul fornitore apre la fattura con le righe trovate evidenziate di giallo.
 *
 * PAGAMENTI PARZIALI (D-265, Walter 17/11). Una fattura si puo' pagare in piu' volte, con importi e date diversi: ogni pagamento ha data, importo, nota e metodo.
 * «Pagata» vuol dire pagata PER INTERO (la somma dei pagamenti arriva al netto): e' cio' che contano i riquadri, i filtri, il CSV e le scadute. Una fattura con pagamenti
 * che non arrivano al netto e' «Pagata in parte»: resta da pagare per il residuo e (se la scadenza e' passata) scaduta per quello che manca.
 * La barra «pagate il» in blocco salda il RESIDUO di ogni fattura selezionata a quella data. La data scelta li' vale per quel gruppo e poi si svuota.
 *
 * NOTE DI CREDITO. Il netto a pagare si mostra col segno del credito (meno), cosi' le somme sono
 * debiti veri verso i fornitori; al posto di «da pagare / pagata» dicono «da compensare /
 * compensata», e non scadono.
 */
(function () {
"use strict";
const M = window.MEDUZA, D = M.D;
const V = window.VIEWS = window.VIEWS || {};
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dIT = s => (s ? M.dIT(s) : "—");
const API = "/api/fatture";
const PAGINA = 100, BLOCCO = 500;
/* Metodo di pagamento (D-177): scelta fissa, in questo ordine; vuoto = non indicato */
const METODI = [["cash", "Cash"], ["bonifico", "Bonifico"], ["addebito_conto", "Addebito in conto"],
  ["carta_credito", "Carta di credito"], ["assegno", "Assegno"]];
const metodoTxt = m => { const t = METODI.find(x => x[0] === m); return t ? t[1] : ""; };
const selMetodo = (attr, cur, vuoto) => "<select " + attr + " aria-label='Metodo di pagamento'><option value=''>" + esc(vuoto) + "</option>"
  + METODI.map(m => "<option value='" + m[0] + "'" + (m[0] === cur ? " selected" : "") + ">" + esc(m[1]) + "</option>").join("") + "</select>";
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const el = id => document.getElementById(id);

/* I tipi di documento della FatturaPA, come li legge una persona. */
const TIPI = {
  TD01: "Fattura", TD02: "Acconto su fattura", TD03: "Acconto su parcella", TD04: "Nota di credito",
  TD05: "Nota di debito", TD06: "Parcella", TD07: "Fattura semplificata", TD08: "Nota di credito semplificata",
  TD09: "Nota di debito semplificata", TD16: "Integrazione reverse charge", TD17: "Integrazione servizi dall'estero",
  TD18: "Integrazione beni intra-UE", TD19: "Integrazione beni ex art. 17", TD20: "Autofattura",
  TD21: "Autofattura splafonamento", TD22: "Estrazione da deposito IVA", TD23: "Estrazione da deposito IVA con IVA",
  TD24: "Fattura differita", TD25: "Fattura differita (triangolare)", TD26: "Cessione di beni ammortizzabili",
  TD27: "Autoconsumo o cessione gratuita", TD28: "Acquisti da San Marino",
};
const tipoTxt = t => (t ? (TIPI[t] || t) : "—");

/* Le colonne ordinabili: chiave, nome, valore. Valori mancanti sempre in fondo. */
const COL = {
  d:   ["Data", x => x.d],
  r:   ["Ricevuta", x => x.r],
  n:   ["Numero", x => x.n && piega(x.n)],
  f:   ["Fornitore", x => x.f && piega(x.f)],
  t:   ["Tipo", x => x.t],
  im:  ["Imponibile", x => x.ims],
  iv:  ["IVA", x => x.ivs],
  ne:  ["Netto", x => x.nes],
  sc:  ["Scadenza", x => x.sc],
  st:  ["Stato", x => (x.pag ? "2" + x.pag.il : x.scaduta ? "0" + x.sc : "1" + (x.sc || "9"))],       // le «in parte» stanno con le da pagare (hanno ancora un residuo)
  nr:  ["Righe", x => x.nr],
};

/* ------------------------------------------------------------------ stato */
const S = {
  srv: { dati: null, errore: null, caricando: false, quando: 0 },
  idx: null, idxDi: null,              // sdi -> { cats: Map(cat -> {macro, h}), testo } dalle righe del payload
  q: "", forn: "", stato: "tutte", tipo: "", altro: "",
  min: "", max: "",
  campoData: "d",                     // a cosa vale il periodo in alto: "d" data della fattura, "sc" scadenza (09/11)
  ord: { k: "d", dir: -1 }, mostra: PAGINA,
  sel: new Set(), edit: null,          // edit: { s, id (il pagamento che si corregge, null = uno nuovo), il, importo, nota, metodo, errore, salvo }
  selParz: false, selImp: "",           // «Parziale» aperto nella barra delle selezionate e l'importo scritto
  selIl: "", selMetodo: "bonifico", occupato: false, msg: null,           // selIl: la data scelta nella barra «pagate il»; si svuota dopo ogni salvataggio (D-265)
};

/* ------------------------------------------------------------------ server */
function api(metodo, corpo) {
  const opt = { method: metodo, credentials: "same-origin", headers: { "Accept": "application/json" } };
  if (corpo) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(corpo); }
  return fetch(API, opt).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => {
      if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status);
      return j;
    });
  });
}
/* Si rilegge entrando nella scheda (al piu' ogni 60 s): i segni messi da un altro dispositivo
   arrivano senza un «Aggiorna». */
function carica(forza) {
  const R = S.srv;
  if (R.caricando || (!forza && R.dati && Date.now() - R.quando < 60000)) return;
  /* D-230: dati identici a quelli gia' in pagina = niente ridisegno (non si perdono selezione, filtri aperti e scroll) */
  const eraErrore = !!R.errore;
  let uguale = false;
  R.caricando = true; R.errore = null;
  if (!R.dati) dipingiTutto();
  api("GET").then(j => {
    const f = JSON.stringify(j);
    if (R.dati && f === R.firma) { uguale = true; R.quando = Date.now(); return; }
    R.firma = f;
    const pag = new Map((j.pagate || []).map(p => [String(p.s), p]));          // s -> { s, il (se pagata per intero), vers: [pagamenti] }
    const ff = (j.fatture || []).map(x => prepara(x, pag.get(String(x.s)) || null, j.oggi));
    R.dati = { fatture: ff, per: new Map(ff.map(x => [x.s, x])), pag_ok: j.pag_ok !== false,
      puo: !!j.puo_segnare, oggi: j.oggi || M.isoD(new Date()), soloFb: !!j.solo_fb, fbOk: j.fb_ok !== false };
    R.quando = Date.now();
    for (const s of [...S.sel]) if (!R.dati.per.has(s)) S.sel.delete(s);
  }).catch(e => { R.errore = e.message || String(e); })
    .then(() => { R.caricando = false; if (!(uguale && !eraErrore && !R.errore)) dipingiTutto(); });
}
/* Il segno del credito sugli importi, e cio' che serve a filtri e ordine calcolato una volta. */
function prepara(x, pag, oggi) {
  x.s = String(x.s);                   // la chiave torna dagli attributi data-*, che sono testo
  const sg = v => (v == null ? null : x.nc ? -Math.abs(v) : v);
  x.nes = sg(x.ne); x.ims = sg(x.im); x.ivs = sg(x.iv); x.tos = sg(x.to);
  impostaPag(x, pag, oggi);
  return x;
}
/* D-265: `pag` e' il pagamento PER INTERO (come prima, con la data dell'ultimo pagamento); `vers` sono tutti i pagamenti, `pagato` la loro somma, `residuo` quello che manca.
   «Scaduta» = non pagata per intero e con la scadenza passata (anche se in parte). */
const r2 = v => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
function impostaPag(x, pag, oggi) {
  const vers = pag && Array.isArray(pag.vers) ? pag.vers : (pag && pag.il ? [{ id: null, il: pag.il, importo: null, nota: pag.nota || null, metodo: pag.metodo || null, chi: pag.chi || null }] : []);
  x.vers = vers;
  const netto = x.nes != null ? Math.abs(x.nes) : null;
  /* un pagamento senza importo noto (risposta di un server di prima) vale l'intero importo */
  x.pagato = r2(vers.reduce((t, v) => t + (v.importo == null ? (netto || 0) : v.importo), 0));
  x.residuo = netto == null ? null : Math.max(0, r2(netto - x.pagato));
  x.inParte = vers.length > 0 && x.residuo != null && x.residuo > 0.005 && !(pag && pag.il);
  x.pag = pag && pag.il ? pag : null;
  x.scaduta = !x.pag && !x.nc && !!x.sc && x.sc < (oggi || (S.srv.dati && S.srv.dati.oggi) || "");
  /* il «da pagare» di una fattura e' quello che manca, col segno del credito (come `nes`); si ricalcola a ogni cambio dei pagamenti, non solo al caricamento */
  x.res = x.pag ? 0 : (x.nc ? -1 : 1) * (x.residuo != null ? x.residuo : Math.abs(x.ne || 0));
}

/* Le righe del payload per fattura: ogni riga con la sua descrizione e il percorso macro › categoria ›
   sottocategoria › gruppo, per la ricerca e per l'evidenziazione (D-150). */
function indice() {
  const acq = D.acquisti || [];
  if (S.idx && S.idxDi === acq) return S.idx;
  const m = new Map();
  for (const f of acq) {
    if (!f.idSdi) continue;
    let o = m.get(String(f.idSdi));
    if (!o) m.set(String(f.idSdi), o = { righe: [], testo: "" });
    for (const r of f.righe || []) {
      const c = r.categoria || "Non classificato";
      const percorso = [M.macroDiCat(c), c, r.sottocategoria, r.gruppo].filter((v, i, a) => v && v !== "—" && a.indexOf(v) === i);
      const desc = r.descrizione || r.prodotto || "";
      /* il payload omette `descrizione` quando e' uguale a `prodotto` (97,8% delle righe, build_reale.js):
         il testo come sta nell'XML e' allora il prodotto */
      o.righe.push({ desc, xml: desc, percorso, h: piega(desc + " " + percorso.join(" ")) });
    }
  }
  for (const o of m.values()) o.testo = piega(o.righe.map(l => l.h).join(" "));
  S.idx = m; S.idxDi = acq;
  return m;
}
const paroleQ = () => piega(S.q).split(/\s+/).filter(Boolean);

/* ------------------------------------------------------------------ filtri */
function intervallo() {
  if (!M.getCustom() && M.getPer() === "all") return null;
  const r = M.range(0);
  return { da: r.from, a: r.to };
}
const numero = s => { const v = parseFloat(String(s).replace(/\./g, "").replace(",", ".")); return isFinite(v) ? v : null; };
/* `ivX` (D-163): un altro intervallo al posto del periodo in alto, per il confronto col periodo precedente; stessi filtri,
   nessun ordine (serve solo la somma). */
function filtrate(ivX) {
  const R = S.srv.dati;
  if (!R) return [];
  const I = indice();
  const parole = paroleQ();
  const fo = piega(S.forn.trim());
  const iv = ivX === undefined ? intervallo() : ivX;
  const mn = numero(S.min), mx = numero(S.max);
  const out = [];
  for (const x of R.fatture) {
    if (S.stato === "da" && x.pag) continue;
    if (S.stato === "pagate" && !x.pag) continue;
    if (S.stato === "scadute" && !x.scaduta) continue;
    if (S.stato === "parte" && !x.inParte) continue;
    if (S.tipo === "fatture" && x.nc) continue;
    if (S.tipo === "nc" && !x.nc) continue;
    if (S.tipo && S.tipo !== "fatture" && S.tipo !== "nc" && x.t !== S.tipo) continue;
    if (fo && !piega(x.f).includes(fo) && !(x.p && x.p.includes(fo))) continue;
    if (iv) {
      const d = S.campoData === "sc" ? x.sc : x.d;
      if (!d || (iv.da && d < iv.da) || (iv.a && d > iv.a)) continue;
    }
    if (mn != null && !(x.nes != null && x.nes >= mn)) continue;
    if (mx != null && !(x.nes != null && x.nes <= mx)) continue;
    if (S.altro === "ritenuta" && !x.ri) continue;
    if (S.altro === "allegati" && !x.al) continue;
    if (S.altro === "senza_xml" && x.doc) continue;
    if (S.altro === "senza_scadenza" && x.sc) continue;
    if (S.altro === "netto_diverso" && !(x.to != null && x.ne != null && Math.abs(Math.abs(x.to) - Math.abs(x.ne)) >= 0.01)) continue;
    if (S.altro === "con_nota" && !(x.pag && x.pag.nota)) continue;
    const ix = I.get(x.s);
    if (parole.length) {
      if (!x._h) x._h = piega([x.n, x.f, x.p, x.s, x.c, tipoTxt(x.t), x.t, dIT(x.d)].join(" "));
      const h = x._h + " " + (x.pag && x.pag.nota ? piega(x.pag.nota) : "") + " " + (x.pag && x.pag.metodo ? piega(metodoTxt(x.pag.metodo)) : "") + " " + (ix ? ix.testo : "");
      if (!parole.every(w => h.includes(w))) continue;
    }
    out.push(x);
  }
  if (ivX !== undefined) return out;
  const [, val] = COL[S.ord.k] || COL.d, dir = S.ord.dir;
  out.sort((a, b) => {
    const va = val(a), vb = val(b);
    const na = va == null || va === "", nb = vb == null || vb === "";
    if (na || nb) return na === nb ? 0 : na ? 1 : -1;
    if (va < vb) return -dir;
    if (va > vb) return dir;
    return a.d < b.d ? 1 : a.d > b.d ? -1 : 0;
  });
  return out;
}
/* LA SINCRONIA (D-224): chi segna una fattura pagata da un altro computer, qui si vede senza ricaricare. Solo se la pagina Fatture e' in vista e
   nessuna fattura e' in modifica (la nota che si sta scrivendo non si butta via). */
window.MEDUZA_FATTURE = { carica: forza => { if (!el("ft-sel-f") || S.edit) return; return carica(forza); } };
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.fatture = () => { S.q = ""; S.forn = ""; };
const filtroAttivo = () => !!(S.q.trim() || S.forn.trim() || S.stato !== "tutte" || S.tipo || S.altro
  || S.min.trim() || S.max.trim() || S.campoData !== "d");
function azzera() {
  Object.assign(S, { q: "", forn: "", stato: "tutte", tipo: "", altro: "", campoData: "d",
    min: "", max: "", mostra: PAGINA });
}

/* ------------------------------------------------------------------ vista */
V.fatture = function () {
  const h = "<div id='ft-root'>"
    + "<div class='sh'>Fatture<span class='mod'>archivio dalle fatture elettroniche</span></div>"
    + "<div class='sd'>Cerca per fornitore, numero, prodotto o categoria; filtra e ordina come vuoi. "
    + "Il clic sul fornitore apre la fattura com'è scritta nel file XML ricevuto dallo SdI. Il segno «pagata» si mette a mano.</div>"
    + "<div class='card ft-filtri'>"
    + "<div class='ft-barra'>"
    + "<input type='search' id='ft-forn' list='ft-forn-l' placeholder='Fornitore' autocomplete='off' value='" + esc(S.forn) + "'>"
    + "<datalist id='ft-forn-l'></datalist>"
    + "<input type='search' id='ft-q' placeholder='Cerca in tutti i filtri: numero, P.IVA, prodotto, categoria, sottocategoria, gruppo…' autocomplete='off' value='" + esc(S.q) + "'>"
    + "</div>"
    + "<div id='ft-sel-f' class='ft-griglia'></div>"
    + "</div>"
    + "<div id='ft-kpi' class='ft-kpi'></div>"
    + "<div id='ft-azioni'></div>"
    + "<div id='ft-lista'></div>"
    + "</div>";
  return { html: h, after: function () {
    const root = el("ft-root");
    if (!root) return;
    aggancia(root);
    dipingiTutto();
    carica(false);
  }};
};

function dipingiTutto() { dipingiFiltri(); dipingiFornitori(); dipingiResto(); }
function dipingiResto() { const ff = filtrate(); dipingiKpi(ff); dipingiAzioni(ff); dipingiLista(ff); }

const opt = (v, lab, cur) => "<option value='" + esc(v) + "'" + (v === cur ? " selected" : "") + ">" + esc(lab) + "</option>";
function dipingiFiltri() {
  const box = el("ft-sel-f");
  if (!box) return;
  const R = S.srv.dati;
  const tipi = R ? [...new Set(R.fatture.map(x => x.t).filter(Boolean))].sort() : [];
  const lab = (t, inner) => "<label class='ft-campo'><span class='fl2'>" + t + "</span>" + inner + "</label>";
  box.innerHTML =
    lab("Il periodo vale sulla", "<select id='ft-vale-su' title='Il periodo scelto in alto conta sulla data della fattura o sulla sua scadenza: con la scadenza si vedono anche le fatture da pagare nei giorni a venire'>"
      + opt("d", "Data fattura", S.campoData) + opt("sc", "Scadenza (anche future)", S.campoData) + "</select>")
    + lab("Stato", "<select id='ft-stato'>" + opt("tutte", "Tutte", S.stato) + opt("da", "Da pagare", S.stato)
      + opt("pagate", "Pagate", S.stato) + opt("parte", "Pagate in parte", S.stato) + opt("scadute", "Scadute e non pagate", S.stato) + "</select>")
    + lab("Tipo di documento", "<select id='ft-tipo'>" + opt("", "Tutti", S.tipo) + opt("fatture", "Solo fatture (senza note di credito)", S.tipo)
      + opt("nc", "Solo note di credito", S.tipo) + tipi.map(t => opt(t, t + " · " + tipoTxt(t), S.tipo)).join("") + "</select>")
    + lab("Netto da (€)", "<input type='text' inputmode='decimal' id='ft-min' placeholder='min' value='" + esc(S.min) + "'>")
    + lab("Netto fino a (€)", "<input type='text' inputmode='decimal' id='ft-max' placeholder='max' value='" + esc(S.max) + "'>")
    + lab("Altro", "<select id='ft-altro'>" + opt("", "—", S.altro) + opt("ritenuta", "Con ritenuta d'acconto", S.altro)
      + opt("allegati", "Con allegati", S.altro) + opt("netto_diverso", "Netto diverso dal totale documento", S.altro)
      + opt("senza_scadenza", "Senza scadenza", S.altro) + opt("con_nota", "Pagamento con nota", S.altro)
      + opt("senza_xml", "XML non ancora caricato", S.altro) + "</select>")
    + "<div class='ft-campo ft-azz'>" + (filtroAttivo() ? "<button type='button' class='btn pv-mini' data-ft='azzera'>✕ Togli i filtri</button>" : "") + "</div>";
}
function dipingiFornitori() {
  const dl = el("ft-forn-l"), R = S.srv.dati;
  if (!dl || !R) return;
  const c = new Map();
  for (const x of R.fatture) if (x.f) c.set(x.f, (c.get(x.f) || 0) + 1);
  dl.innerHTML = [...c.keys()].sort((a, b) => a.localeCompare(b, "it"))
    .map(f => "<option value='" + esc(f) + "'>" + esc(c.get(f) + (c.get(f) === 1 ? " fattura" : " fatture")) + "</option>").join("");
}

const somma = (ff, k) => ff.reduce((t, x) => t + (x[k] || 0), 0);

/* Lo stesso arco di date, un anno prima (D-174): 01/05–30/06/2026 -> 01/05–30/06/2025; semestre -> lo stesso semestre dell'anno
   prima. Si sposta il calendario, non si sottraggono 365 giorni (un 29/02 diventa 28/02). Giorni in UTC: niente fusi. */
function periodoPrecedente(iv) {
  const prima = s => {
    const y = +s.slice(0, 4) - 1, m = +s.slice(5, 7), g = +s.slice(8, 10);
    const ult = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return String(y).padStart(4, "0") + "-" + s.slice(5, 7) + "-" + String(Math.min(g, ult)).padStart(2, "0");
  };
  const T = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return { da: prima(iv.da), a: prima(iv.a), gg: Math.round((T(iv.a) - T(iv.da)) / 864e5) + 1 };
}
/* Come si legge il confronto: «allo stesso semestre dell'anno precedente» (preset trimestre/semestre), altrimenti «allo stesso
   periodo dell'anno precedente». */
function nomeAnnoPrec() {
  const n = !M.getCustom() && { "90": "trimestre", "180": "semestre" }[M.getPer()];
  return "allo stesso " + (n || "periodo") + " dell’anno precedente";
}
const MENO = "−";
const segno = v => (v > 0.004 ? "+" : v < -0.004 ? MENO : "");
/* Il riquadro della variazione: quanto e' cambiato il totale «Ricevute», in euro e in %, rispetto al periodo precedente,
   a parita' di filtri. Spesa in su = rosso, in giu' = verde, come i prezzi del resto dell'app. */
/* Il totale «Ricevute» in grande, come gli altri riquadri; sotto, in rosso o verde, la differenza in euro e in % sul periodo
   precedente. Spesa in su = rosso, in giu' = verde. */
function riquadroVariazione(ff, iv) {
  const nF = n => M.num(n) + (n === 1 ? " fattura" : " fatture");
  if (!iv) return "<div class='card ft-var'><span class='lab'>Periodo precedente</span><b class='ft-var-t'>—</b>"
    + "<span class='dl'>con «Tutto» non c’è un periodo dell’anno precedente da confrontare</span></div>";
  const p = periodoPrecedente(iv), fp = filtrate(p);
  /* D-177: l'etichetta e' il periodo dell'anno prima; il numero grande e' il totale di QUEL periodo; la percentuale dice di quanto
     e' cambiato il periodo scelto in alto rispetto a lui (spesa in su = rosso, in giu' = verde). */
  const lab = "<span class='lab'>Periodo precedente</span>";
  const per = "<span class='dl'>dal <b>" + dIT(p.da) + "</b> al <b>" + dIT(p.a) + "</b></span>";
  const att = somma(ff, "nes"), pre = somma(fp, "nes");
  if (!fp.length) return "<div class='card ft-var'>" + lab + "<b class='ft-var-t'>" + M.eur(0, 2) + "</b>"
    + "<span class='dl'>" + nF(0) + "</span>" + per + "</div>";
  /* La percentuale e' del dato del riquadro (28/10, richiesta del cliente): quanto il periodo dell'anno prima, che e' il numero grande,
     sta sopra (+) o sotto (-) il periodo corrente. Il colore resta quello della spesa: sopra il corrente = rosso. */
  const d = pre - att;
  const pc = att ? d / Math.abs(att) * 100 : null;
  const c = pc == null || Math.abs(d) < 0.005 ? "fl" : d > 0 ? "dn" : "up";
  const fr = c === "fl" ? "·" : d > 0 ? "▲" : "▼";
  return "<div class='card ft-var' title='" + esc("Periodo scelto: " + M.eur(att, 2) + " (" + nF(ff.length) + "). Il periodo dell'anno prima rispetto al corrente: " + segno(d) + M.eur(Math.abs(d), 2)) + "'>"
    + lab + "<span class='ft-tr ft-var-d " + c + "'>" + (pc == null ? "—" : fr + " " + segno(pc) + M.num(Math.abs(pc), 1) + "%") + "</span>"
    + "<b class='ft-var-t'>" + M.eur(pre, 2) + "</b>"
    + "<span class='dl'>" + nF(fp.length) + "</span>" + per + "</div>";
}
function dipingiKpi(ff) {
  const box = el("ft-kpi"), R = S.srv.dati;
  if (!box) return;
  if (!R) { box.innerHTML = ""; return; }
  const iv = intervallo();
  /* D-168: sotto l'importo c'e' il periodo (dal ... al ...), non il numero di fatture, che sta gia' sopra l'elenco. Con «Tutto»
     (nessun intervallo) si dice «Tutto l'archivio». */
  const per = iv ? (S.campoData === "sc" ? "scadenza " : "") + "dal <b>" + dIT(iv.da) + "</b> al <b>" + dIT(iv.a) + "</b>" : "<b>Tutto l’archivio</b>";
  const k = (stato, lab, n, euro, extra, cl) => "<button type='button' class='card ft-k" + (S.stato === stato ? " on" : "")
    + "' data-ft-stato='" + stato + "' title='" + M.num(n) + (n === 1 ? " fattura" : " fatture") + "'><span class='lab'>" + lab + "</span>" + (extra || "") + "<b"
    + (cl ? " class='" + cl + "'" : "") + ">" + M.eur(euro, 2) + "</b><span class='dl'>" + M.num(n) + (n === 1 ? " fattura" : " fatture") + "</span><span class='dl'>" + per + "</span></button>";
  /* Ricevute: quanto pesano gli acquisti sul fatturato dello stesso periodo. Imponibile contro imponibile (il fatturato e' senza
     IVA); senza fonte ricavi, o a fatturato zero, il dato non c'e' e si dice, niente stima. */
  const fatt = M.haRicavi && S.campoData !== "sc" ? M.sum(M.ricaviIn(M.range(0)), x => x.imponibile) : null;
  const pf = fatt > 0 ? somma(ff, "ims") / fatt * 100 : null;
  const extraPf = "<span class='ft-tr ft-pf' title='Imponibile delle fatture ricevute diviso il fatturato (senza IVA) dello stesso periodo'>"
    + (pf == null ? "n/d" : "<b>" + M.num(pf, 1) + "%</b> del fatturato") + "</span>";
  /* Da pagare / Pagate / Scadute si leggono sempre tutte insieme: con un riquadro scelto (filtro Stato) gli altri non vanno a zero */
  const st = S.stato; S.stato = "tutte";
  let base; try { base = filtrate(); } finally { S.stato = st; }
  const pagate = base.filter(x => x.pag), scadute = base.filter(x => x.scaduta);
  box.innerHTML = k("tutte", "Ricevute", ff.length, somma(ff, "nes"), extraPf)
    + k("da", "Da pagare", base.filter(x => !x.pag).length, somma(base.filter(x => !x.pag), "res"), base.some(x => x.inParte) ? "<span class='ft-tr ft-pf' title='Il «da pagare» conta il residuo: quanto manca alle fatture pagate in parte'>"
      + base.filter(x => x.inParte).length + " in parte</span>" : "")
    + k("pagate", "Pagate", pagate.length, somma(pagate, "nes") + somma(base.filter(x => x.inParte), "pagato"), base.some(x => x.inParte) ? "<span class='ft-tr ft-pf' title='Comprende anche quanto già pagato sulle fatture pagate in parte'>incl. pagamenti parziali</span>" : "", "up")
    + k("scadute", "Scadute e non pagate", scadute.length, somma(scadute, "res"), "", scadute.length ? "dn" : "")
    + riquadroVariazione(ff, iv);
  /* le intestazioni della tabella ripartono sotto questa striscia */
  document.documentElement.style.setProperty("--ft-kpi-h", box.offsetHeight ? box.offsetHeight + "px" : "0px");
}

function dipingiAzioni(ff) {
  const box = el("ft-azioni"), R = S.srv.dati;
  if (!box) return;
  if (!R) { box.innerHTML = ""; return; }
  let h = "";
  /* D-312: chi vede solo cibo e bevande lo deve sapere, altrimenti un'assenza sembra un errore */
  if (R.soloFb) h += "<div class='note' id='ft-fb'><b>Solo cibo e bevande.</b> Vedi le fatture che hanno almeno una riga di cibo o bevande; le altre (affitti, utenze, consulenze…) non compaiono"
    + (R.fbOk ? "." : ". <b>Al momento non riesco a classificarle</b> (i dati non sono ancora stati sincronizzati): riprova più tardi.") + "</div>";
  if (!R.pag_ok) h += "<div class='note'>⚠️ Il segno «pagata» non è ancora disponibile: il database non ha la tabella dei pagamenti. "
    + "Va aggiornato dal server del gestionale (<span class='mono'>sync.js --schema</span>).</div>";
  if (S.msg) h += "<div class='ft-msg " + (S.msg.ok ? "ok" : "ko") + "'>" + esc(S.msg.testo) + "</div>";
  const sel = [...S.sel].map(s => R.per.get(s)).filter(Boolean);
  if (R.puo && R.pag_ok && sel.length) {
    h += "<div class='card ft-selbar'><b>" + M.num(sel.length) + (sel.length === 1 ? " selezionata" : " selezionate") + "</b>"
      + "<span class='ft-netto'>netto <b>" + M.eur(somma(sel, "nes"), 2) + "</b></span>"
      + "<label class='ft-inl'>data del pagamento <input type='date' id='ft-sel-il' max='" + esc(R.oggi) + "' value='" + esc(S.selIl || R.oggi) + "' title='Vale per questo gruppo di fatture: dopo il salvataggio si svuota'></label>"
      + "<label class='ft-inl'>metodo " + selMetodo("id='ft-sel-metodo'", S.selMetodo, "non indicato") + "</label>"
      + "<span class='ft-paga'><b>Paga</b>"
      + "<button type='button' class='btn' data-ft='sel-pagate'" + (S.occupato ? " disabled" : "") + " title='Salda il residuo di ogni fattura scelta (a quelle già pagate in parte aggiunge quello che manca)'>✓ Intera</button>"
      + "<button type='button' class='btn" + (S.selParz ? " on" : "") + "' data-ft='sel-parz'" + (S.occupato || sel.length !== 1 ? " disabled" : "")
      + " title='" + (sel.length === 1 ? "Registra un pagamento di una parte dell'importo" : "Il pagamento parziale si fa su una fattura per volta") + "'>Parziale</button></span>"
      + (S.selParz && sel.length === 1 ? "<span class='ft-paga ft-parz'><label class='ft-inl'>importo € <input type='text' inputmode='decimal' id='ft-sel-imp' placeholder='"
        + (sel[0].residuo != null ? "residuo " + String(sel[0].residuo).replace(".", ",") : "quanto paghi") + "' value='" + esc(S.selImp) + "'></label>"
        + "<button type='button' class='btn' data-ft='sel-parz-ok'" + (S.occupato ? " disabled" : "") + ">Registra</button></span>" : "")
      /* 19/11: se fra le selezionate ce n'e' qualcuna gia' pagata (anche in parte) si puo' riportarla su «da pagare» */
      + (sel.some(x => x.pag || (x.vers && x.vers.length)) ? "<button type='button' class='btn pv-mini' data-ft='sel-da'" + (S.occupato ? " disabled" : "") + " title='Toglie i pagamenti registrati sulle fatture scelte: tornano da pagare'>↩ Riporta su «da pagare»</button>" : "")
      + "<button type='button' class='btn pv-mini' data-ft='sel-via' title='Deseleziona' aria-label='Deseleziona'>✕</button></div>";
  }
  box.innerHTML = h;
  /* la barra delle selezionate resta sotto i riquadri fissi: si misura la loro altezza */
  const kpi = el("ft-kpi"), root = el("ft-root");
  if (kpi && root) root.style.setProperty("--ft-kpi-h", kpi.offsetHeight + "px");
}

/* LA CELLA DELLO STATO (D-265). Fuori dalla modifica: la pillola (da pagare / in parte / pagata) e, se ci sono pagamenti, l'elenco con data e importo. Dentro la modifica
   si lavora su UN pagamento: nuovo («+ Aggiungi un pagamento»), corretto o tolto. La data proposta per un nuovo pagamento e' OGGI, mai l'ultima scelta (D-265). */
const eurp = v => M.eur(v, 2);
function righePagamenti(x, R, puo) {
  if (!x.vers.length) return "";
  const nc = x.nc;
  return "<ul class='ft-pv'>" + x.vers.map(v => "<li><span class='ft-pv-d'>" + dIT(v.il) + "</span><b>" + (v.importo == null ? "" : eurp(v.importo)) + "</b>"
    + (v.metodo ? " <span class='sm'>" + esc(metodoTxt(v.metodo)) + "</span>" : "") + (v.nota ? " <span class='sm'>" + esc(v.nota) + "</span>" : "")
    + (puo ? " <button type='button' class='ft-pv-m' data-ft-pv='" + esc(x.s) + "' data-pv='" + (v.id == null ? "" : v.id) + "' title='Correggi o elimina questo " + (nc ? "importo compensato" : "pagamento") + "' aria-label='Modifica il pagamento del " + dIT(v.il) + "'>✏️</button>" : "") + "</li>").join("")
    + "</ul>";
}
function cellaStato(x, R) {
  const [daLab, siLab] = x.nc ? ["Da compensare", "Compensata"] : ["Da pagare", "Pagata"];
  const E = S.edit && S.edit.s === x.s ? S.edit : null;
  const puo = R.puo && R.pag_ok;
  if (E) {
    const nuovo = E.id == null || E.id === "";
    const resto = x.residuo;
    const riepilogo = x.vers.length
      ? "<div class='ft-ed-r'>" + (x.inParte ? "Già pagati " : "Già " + (x.nc ? "compensati " : "pagati ")) + "<b>" + eurp(x.pagato) + "</b> su " + eurp(Math.abs(x.nes || 0))
        + (resto > 0.005 ? " · restano <b>" + eurp(resto) + "</b>" : "") + "</div>"
      : "";
    const titolo = nuovo ? (x.vers.length ? "Nuovo pagamento" : (x.nc ? "Registra la compensazione" : "Registra il pagamento")) : "Correggi il pagamento";
    return "<div class='ft-ed'><div class='ft-ed-t'>" + titolo + "</div>" + riepilogo
      + "<div class='ft-ed-g'>"
      + "<label class='ft-ed-c'><span>Data</span><input type='date' data-fe='il' max='" + esc(R.oggi) + "' value='" + esc(E.il) + "'></label>"
      + "<label class='ft-ed-c'><span>Importo €</span><input type='text' inputmode='decimal' data-fe='importo' placeholder='" + (resto > 0.005 && nuovo ? "tutto: " + String(resto).replace(".", ",") : "es. 120,50") + "' value='" + esc(E.importo) + "'></label>"
      + "<label class='ft-ed-c'><span>Come</span>" + selMetodo("data-fe='metodo'", E.metodo, "non indicato") + "</label>"
      + "<label class='ft-ed-c ft-ed-l'><span>Nota</span><input type='text' data-fe='nota' maxlength='300' placeholder='facoltativa (n. bonifico, assegno…)' value='" + esc(E.nota) + "'></label></div>"
      + (nuovo && resto > 0.005 ? "<div class='ft-ed-h'>Lascia l'importo vuoto per saldare tutto (" + eurp(resto) + "); scrivine uno più piccolo per un acconto.</div>" : "")
      + "<span class='ft-ed-b'><button type='button' class='btn' data-ft='ed-salva'" + (E.salvo ? " disabled" : "") + ">" + (nuovo ? "Registra" : "Salva") + "</button>"
      + "<button type='button' class='btn pv-mini' data-ft='ed-annulla'>Annulla</button></span>"
      + (E.errore ? "<div class='ft-err'>" + esc(E.errore) + "</div>" : "")
      + ((!nuovo || x.vers.length)
        ? "<div class='ft-ed-d'>" + (!nuovo ? "<button type='button' class='ft-del' data-ft='ed-togli-pv'" + (E.salvo ? " disabled" : "") + ">Elimina questo pagamento</button>" : "")
          + (x.vers.length > 1 || (x.vers.length && nuovo) ? "<button type='button' class='ft-del' data-ft='ed-togli'" + (E.salvo ? " disabled" : "") + ">Torna «" + esc(daLab.toLowerCase()) + "» (elimina tutti i pagamenti)</button>" : "") + "</div>"
        : "") + "</div>";
  }
  const pill = x.pag
    ? "<span class='pill g'>✓ " + siLab + " il " + dIT(x.pag.il) + "</span>"
    : x.inParte ? "<span class='pill m' title='Mancano " + esc(eurp(x.residuo)) + "'>◐ " + siLab + " in parte · " + eurp(x.pagato) + " su " + eurp(Math.abs(x.nes || 0)) + "</span>"
    : x.scaduta ? "<span class='pill a'>Scaduta · " + daLab.toLowerCase() + "</span>"
    : "<span class='pill m'>" + daLab + "</span>";
  const scadParte = x.inParte && x.scaduta ? "<div class='sm'><span class='pill a'>Scaduta · mancano " + eurp(x.residuo) + "</span></div>" : x.inParte ? "<div class='sm'>mancano <b>" + eurp(x.residuo) + "</b></div>" : "";
  return (puo ? "<button type='button' class='ft-st' data-ft-ed='" + esc(x.s) + "' title='" + (x.vers.length ? "Aggiungi un pagamento o correggi lo stato" : "Segna come pagata, o registra un pagamento parziale") + "'>" + pill + "</button>" : pill)
    + scadParte + righePagamenti(x, R, puo)
    + (puo && x.vers.length && !x.pag ? "<div class='sm'><button type='button' class='ft-pv-m' data-ft-ed='" + esc(x.s) + "' title='Registra un altro pagamento'>+ un altro pagamento</button></div>" : "");
}

function intestazione(k, lab) {
  const on = S.ord.k === k;
  return "<th data-lab='" + esc(lab) + "'><button type='button' class='ft-th" + (on ? " on" : "") + "' data-ft-ord='" + k + "'>"
    + esc(lab) + (on ? (S.ord.dir > 0 ? " ↑" : " ↓") : "") + "</button></th>";
}
/* LE RIGHE TROVATE DALLA RICERCA (D-150). Le parole che toccano una riga della fattura (nella descrizione del
   prodotto o nel suo percorso macro › categoria › sottocategoria › gruppo) sono «parole di articolo»; quelle
   che toccano solo fornitore, numero o data no, e non evidenziano niente («rossi» da solo non colora righe).
   Si prendono le righe che hanno tutte le parole di articolo, se nessuna le ha tutte quelle che ne hanno
   almeno una. Servono a due cose: le etichette gialle sotto il fornitore (il percorso di ciò che si e'
   cercato: «polp» -> FOOD › Pesce › Molluschi cefalopodi › Polpo) e le righe da evidenziare quando si
   apre la fattura. */
function righeTrovate(x, parole, I) {
  const ix = parole.length && I.get(x.s);
  if (!ix) return [];
  const art = parole.filter(w => ix.righe.some(l => l.h.includes(w)));
  if (!art.length) return [];
  const tutte = ix.righe.filter(l => art.every(w => l.h.includes(w)));
  return tutte.length ? tutte : ix.righe.filter(l => art.some(w => l.h.includes(w)));
}
/* Il link alla fattura col suo evidenziatore: le righe esatte se le conosciamo, altrimenti le parole cercate
   (una fattura fuori dalla finestra del payload non ha righe qui, ma l'XML si, e il server le cerca). */
function urlFatturaTrovate(x, trovate, I) {
  const u = M.urlFattura(x.s);
  const desc = [...new Set(trovate.map(l => l.xml).filter(Boolean))].slice(0, 12);
  if (desc.length) {
    /* le righe esatte, e insieme le parole d'articolo: se la descrizione dell'XML non combacia al carattere con
       quella del payload (il nome della tassonomia, spazi), il server evidenzia comunque le righe che le contengono */
    const art = paroleQ().filter(w => trovate.some(l => l.h.includes(w))).join(" ");
    return u + desc.map(d => "&evid=" + encodeURIComponent(d.slice(0, 300)).replace(/'/g, "%27")).join("")
      + (art ? "&cerca=" + encodeURIComponent(art.slice(0, 200)).replace(/'/g, "%27") : "");
  }
  /* fattura fuori dalla finestra del payload (le righe qui non ci sono): si passano al server le parole che
     non sono gia' spiegate da fornitore, numero o data, e il server evidenzia le righe dell'XML che le contengono */
  const q = I.get(x.s) ? "" : paroleQ().filter(w => !(x._h || "").includes(w)).join(" ");
  return q ? u + "&cerca=" + encodeURIComponent(q.slice(0, 200)).replace(/'/g, "%27") : u;
}
function dipingiLista(ff) {
  const box = el("ft-lista"), R = S.srv.dati;
  if (!box) return;
  if (!R) {
    box.innerHTML = "<div class='card' style='padding:24px'>" + (S.srv.errore
      ? "⚠️ Le fatture non si sono caricate: " + esc(S.srv.errore) + " <button type='button' class='btn pv-mini' data-ft='riprova'>Riprova</button>"
      : "Carico le fatture…") + "</div>";
    return;
  }
  const iv = intervallo();
  const tot = R.fatture.length;
  const testa = "<div class='ft-testa'><span>" + (filtroAttivo() || iv
      ? M.num(ff.length) + " di " + M.num(tot) + " fatture"
      : M.num(ff.length) + " fatture") + "</span>"
    + "<span class='ft-az'>" + (R.puo && R.pag_ok && ff.length ? "<button type='button' class='btn pv-mini' data-ft='sel-tutte'>Seleziona le " + M.num(ff.length) + " ricevute</button>" : "")
    + (ff.length ? "<button type='button' class='btn pv-mini' data-ft='csv'>⬇ Scarica CSV</button>" : "")
    + (S.srv.caricando ? "<span class='ft-sub'>aggiorno…</span>" : "<button type='button' class='btn pv-mini' data-ft='riprova' title='Rileggi dal database'>↻</button>")
    + "</span></div>";
  if (!ff.length) {
    box.innerHTML = testa + "<div class='card' style='padding:20px'>" + (tot ? "Nessuna fattura corrisponde ai filtri." : "Nessuna fattura nel database.") + "</div>";
    return;
  }
  const vis = ff.slice(0, S.mostra);
  const puoSel = R.puo && R.pag_ok;
  const tutteSel = puoSel && vis.every(x => S.sel.has(x.s));
  const th = "<tr><th data-lab='Fattura'>" + (puoSel ? "<input type='checkbox' data-ft-tutte" + (tutteSel ? " checked" : "") + " title='Seleziona quelle a schermo'> " : "")
    + "<button type='button' class='ft-th" + (S.ord.k === "f" ? " on" : "") + "' data-ft-ord='f'>Fornitore" + (S.ord.k === "f" ? (S.ord.dir > 0 ? " ↑" : " ↓") : "") + "</button> · "
    + "<button type='button' class='ft-th" + (S.ord.k === "n" ? " on" : "") + "' data-ft-ord='n'>numero" + (S.ord.k === "n" ? (S.ord.dir > 0 ? " ↑" : " ↓") : "") + "</button></th>"
    + intestazione("d", "Data") + intestazione("im", "Imponibile") + intestazione("iv", "IVA")
    + intestazione("ne", "Netto") + intestazione("sc", "Scadenza") + intestazione("st", "Stato")
    + "</tr>";
  const parole = paroleQ(), I = indice();
  const rows = vis.map(x => {
    const tr = righeTrovate(x, parole, I);
    const ct = [...new Set(tr.map(l => l.percorso.join(" › ")).filter(Boolean))];
    const diverso = x.to != null && x.ne != null && Math.abs(Math.abs(x.to) - Math.abs(x.ne)) >= 0.01;
    return "<tr class='" + (S.sel.has(x.s) ? "ft-on" : "") + (ct.length ? " ft-cat" : "") + (x.pag ? " ft-pagata" : "") + "'>"
      + "<td data-lab='Fattura'><div class='ft-tit'>" + (puoSel ? "<input type='checkbox' data-ft-sel='" + esc(x.s) + "'" + (S.sel.has(x.s) ? " checked" : "") + ">" : "")
      /* il nome del fornitore apre la fattura (D-146): niente «📄 Apri» a parte, e il clic non filtra */
      + "<span>" + (x.doc
        ? "<a class='ft-forn' href='" + esc(urlFatturaTrovate(x, tr, I)) + "' target='_blank' rel='noopener noreferrer'"
          + " title='Apri la fattura originale (XML ricevuto via SdI) in una scheda nuova" + (tr.length ? ", con le righe trovate evidenziate" : "") + "'>" + esc(x.f || "fornitore n/d") + "</a>"
        : "<span class='ft-forn ft-forn-no' title='Il file XML di questa fattura non è ancora sul database: lo carica il server di notte'>"
          + esc(x.f || "fornitore n/d") + "</span>")
      /* niente P.IVA in tabella (D-168): si cerca ancora e sta nel CSV */
      + "<span class='sm'>n. " + esc(x.n || "—") + " · " + esc(tipoTxt(x.t)) + (x.nc ? " <span class='pill a'>NC</span>" : "")
      + (M.fatturaEsclusa(x.s) !== null ? " <span class='pill a' title='" + esc("Esclusa dal calcolo dei prezzi" + (M.fatturaEsclusa(x.s) ? ": " + M.fatturaEsclusa(x.s) : "")
        + ". La spesa resta nei totali; si rimette dalla scheda dell'articolo.") + "'>esclusa dai prezzi</span>" : "")
      + (x.al ? " · 📎 " + x.al : "") + "</span>"
      + (ct.length ? "<span class='ft-chips'>" + ct.slice(0, 3).map(c => "<span class='ft-chip'>" + esc(c) + "</span>").join("")
        + (ct.length > 3 ? "<span class='ft-chip'>+" + (ct.length - 3) + "</span>" : "") + "</span>" : "")
      + "</span></div></td>"
      + "<td data-lab='Data'>" + dIT(x.d) + (x.r && x.r !== x.d ? "<div class='sm'>ricevuta " + dIT(x.r) + "</div>" : "") + "</td>"
      + "<td data-lab='Imponibile'>" + M.eur(x.ims, 2) + "</td>"
      + "<td data-lab='IVA' class='ft-ivc'>" + M.eur(x.ivs, 2) + "</td>"
      + "<td data-lab='Netto'><b>" + M.eur(x.nes, 2) + "</b>"
      + (diverso || x.ri ? "<div class='sm'>totale doc. " + M.eur(x.tos, 2) + (x.ri ? " · ritenuta " + M.eur(x.ri, 2) : "") + "</div>" : "") + "</td>"
      + "<td data-lab='Scadenza'>" + dIT(x.sc) + "</td>"
      + "<td data-lab='Stato' class='ft-stc'>" + cellaStato(x, R) + "</td>"
      + "</tr>";
  }).join("");
  box.innerHTML = testa + "<div class='card ft-card'><div class='tw'><table class='rsp ft-t'><thead>" + th + "</thead><tbody>" + rows + "</tbody></table></div>"
    + (ff.length > vis.length ? "<button type='button' class='btn pv-mini ft-altre' data-ft='altre'>Mostra altre "
      + M.num(Math.min(PAGINA, ff.length - vis.length)) + " (ne restano " + M.num(ff.length - vis.length) + ")</button>" : "")
    + "</div>";
}

/* ------------------------------------------------------------------ scritture */
function salva(voci, dopo) {
  const R = S.srv.dati;
  const blocchi = [];
  for (let i = 0; i < voci.length; i += BLOCCO) blocchi.push(voci.slice(i, i + BLOCCO));
  let fatte = 0;
  /* a blocchi, in fila: ogni blocco e' una transazione; se uno fallisce, i precedenti restano */
  return blocchi.reduce((pr, b) => pr.then(() => api("POST", { pagate: b }).then(j => {
    for (const p of j.scritte || []) { const x = R.per.get(p.s); if (x) impostaPag(x, p.il || (p.vers && p.vers.length) ? p : null, R.oggi); }
    fatte += b.length;
  })), Promise.resolve()).then(() => fatte, e => { e.fatte = fatte; throw e; }).then(dopo);
}
function salvaSel(il, metodo) {
  const R = S.srv.dati;
  const ids = [...S.sel].filter(s => R.per.has(s));
  if (!ids.length || S.occupato) return;
  if (il && !(il <= R.oggi)) { S.msg = { ok: false, testo: "La data del pagamento non può essere dopo oggi." }; dipingiResto(); return; }
  if (ids.length > 20 && !confirm((il ? "Segnare pagate " : "Segnare da pagare ") + ids.length + " fatture?")) return;
  S.occupato = true; S.msg = null; dipingiResto();
  /* «pagate il» salda il RESIDUO di ogni fattura a quella data (una gia' pagata per intero con un pagamento solo viene spostata, come prima) */
  const voci = ids.map(s => il ? { sdi: s, il, nota: (R.per.get(s).pag && R.per.get(s).pag.nota) || null, metodo: metodo || null } : { sdi: s, il: null });
  salva(voci, n => {
    S.msg = { ok: true, testo: n + (n === 1 ? " fattura segnata " : " fatture segnate ") + (il ? "pagate il " + dIT(il) + (metodo ? " (" + metodoTxt(metodo).toLowerCase() + ")" : "") : "da pagare") + "." };
    S.sel.clear();
    S.selIl = ""; S.selMetodo = "bonifico";                                      // D-265: la data (e il metodo) scelti valgono per QUEL gruppo, poi si svuotano
  }).catch(e => {
    S.msg = { ok: false, testo: "Non salvato: " + (e.message || e) + (e.fatte ? " (le prime " + e.fatte + " sì)" : "") };
  }).then(() => { S.occupato = false; dipingiResto(); });
}
/* Pagamento PARZIALE dalla barra delle selezionate: un versamento di quell'importo sulla fattura scelta, senza passare dalle «pagate» (data e metodo della barra) */
function salvaParziale() {
  const R = S.srv.dati, id = [...S.sel].filter(s => R.per.has(s))[0], x = id && R.per.get(id);
  if (!x || S.sel.size !== 1 || S.occupato) return;
  const i = el("ft-sel-il"), il = (i && i.value) || R.oggi, imp = importoDa(S.selImp);
  const ko = t => { S.msg = { ok: false, testo: t }; dipingiResto(); };
  if (!(il <= R.oggi)) return ko("La data del pagamento non può essere dopo oggi.");
  if (!(imp > 0)) return ko("Scrivi l'importo da pagare (maggiore di zero).");
  if (x.residuo != null && imp > x.residuo + 0.005) return ko("Il pagamento supera il residuo: restano " + M.eur(x.residuo, 2) + ".");
  S.occupato = true; S.msg = null; dipingiResto();
  api("POST", { azione: "versamento", sdi: id, il, importo: imp, nota: null, metodo: S.selMetodo || null }).then(j => {
    for (const p of j.scritte || []) { const f = R.per.get(p.s); if (f) impostaPag(f, p.il || (p.vers && p.vers.length) ? p : null, R.oggi); }
    S.msg = { ok: true, testo: "Pagamento parziale di " + M.eur(imp, 2) + " registrato" + (x.residuo > 0.005 ? ": restano " + M.eur(x.residuo, 2) + "." : ": la fattura è saldata.") };
    S.sel.clear(); S.selParz = false; S.selImp = ""; S.selIl = ""; S.selMetodo = "bonifico";
  }).catch(e => { S.msg = { ok: false, testo: "Non salvato: " + (e.message || e) }; })
    .then(() => { S.occupato = false; dipingiResto(); });
}
const importoDa = t => { const v = String(t == null ? "" : t).trim().replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."); return v === "" ? null : Number(v); };
/* un pagamento: nuovo (azione «versamento»), corretto («versamento-modifica») o tolto («versamento-togli»); «togli» senza id = tutti i pagamenti (torna da pagare) */
function salvaEdit(togli, soloQuesto) {
  const E = S.edit, R = S.srv.dati;
  if (!E || E.salvo) return;
  const x = R.per.get(E.s);
  const nuovo = E.id == null || E.id === "";
  if (!togli && !(E.il && E.il <= R.oggi)) { E.errore = "Scegli una data, al più oggi."; dipingiResto(); return; }
  let corpo;
  if (togli && soloQuesto) corpo = { azione: "versamento-togli", sdi: E.s, id: E.id === "" ? null : E.id };
  else if (togli) corpo = { pagate: [{ sdi: E.s, il: null }] };
  else {
    const imp = importoDa(E.importo);
    if (E.importo.trim() !== "" && !(imp > 0)) { E.errore = "L'importo deve essere un numero maggiore di zero (o vuoto per il saldo)."; dipingiResto(); return; }
    if (!nuovo && imp == null) { E.errore = "Scrivi quanto è stato pagato."; dipingiResto(); return; }
    if (imp != null && x.residuo != null && nuovo && imp > x.residuo + 0.005) { E.errore = "Il pagamento supera il residuo: restano " + M.eur(x.residuo, 2) + "."; dipingiResto(); return; }
    corpo = { azione: nuovo ? "versamento" : "versamento-modifica", sdi: E.s, id: nuovo ? undefined : E.id, il: E.il, importo: imp == null ? undefined : imp, nota: E.nota.trim() || null, metodo: E.metodo || null };
  }
  E.salvo = true; E.errore = null; dipingiResto();
  const R2 = S.srv.dati;
  api("POST", corpo).then(j => {
    for (const p of j.scritte || []) { const f = R2.per.get(p.s); if (f) impostaPag(f, p.il || (p.vers && p.vers.length) ? p : null, R2.oggi); }
    S.edit = null;
  }).catch(e => { if (S.edit) { S.edit.salvo = false; S.edit.errore = "Non salvato: " + (e.message || e); } })
    .then(dipingiResto);
}

/* CSV per Excel all'italiana: punto e virgola, virgola decimale, BOM perche' apra gli accenti. */
function csv(ff) {
  const q = v => { const s = v == null ? "" : String(v); return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const e2 = v => (v == null ? "" : v.toFixed(2).replace(".", ","));
  const testa = ["Data", "Ricevuta", "Numero", "Tipo", "Fornitore", "P.IVA", "Imponibile", "IVA", "Totale documento", "Ritenuta",
    "Netto", "Scadenza", "Stato", "Pagata il", "Metodo pagamento", "Nota pagamento", "Righe", "Causale", "Id SdI"];
  const righe = ff.map(x => [dIT(x.d), x.r ? dIT(x.r) : "", x.n, tipoTxt(x.t), x.f, x.p, e2(x.ims), e2(x.ivs), e2(x.tos), e2(x.ri || 0),
    e2(x.nes), x.sc ? dIT(x.sc) : "", x.pag ? (x.nc ? "Compensata" : "Pagata") : x.scaduta ? "Scaduta" : (x.nc ? "Da compensare" : "Da pagare"),
    x.pag ? dIT(x.pag.il) : "", x.pag && metodoTxt(x.pag.metodo), x.pag && x.pag.nota, x.nr, x.c, x.s].map(q).join(";"));
  const blob = new Blob(["﻿" + [testa.join(";")].concat(righe).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "fatture_" + (S.srv.dati ? S.srv.dati.oggi : "") + ".csv";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ------------------------------------------------------------------ eventi */
function cambiato(ridisegnaFiltri) {
  S.mostra = PAGINA; S.msg = null;
  if (ridisegnaFiltri) dipingiFiltri(); else aggiornaAzzera();
  dipingiResto();
}
/* Mentre si scrive non si ridisegnano i filtri (il cursore resterebbe fuori dal campo): si
   aggiorna solo il tasto «Togli i filtri». */
function aggiornaAzzera() {
  const b = document.querySelector("#ft-sel-f .ft-azz");
  if (b) b.innerHTML = filtroAttivo() ? "<button type='button' class='btn pv-mini' data-ft='azzera'>✕ Togli i filtri</button>" : "";
}
function aggancia(root) {
  root.addEventListener("input", function (e) {
    const t = e.target;
    if (t.id === "ft-q") { S.q = t.value; return cambiato(false); }
    if (t.id === "ft-forn") { S.forn = t.value; return cambiato(false); }
    if (t.id === "ft-min") { S.min = t.value; return cambiato(false); }
    if (t.id === "ft-max") { S.max = t.value; return cambiato(false); }
    if (t.dataset.fe && S.edit) { S.edit[t.dataset.fe === "importo" ? "importo" : t.dataset.fe] = t.value; return; }
    if (t.id === "ft-sel-il") { S.selIl = t.value; }
    if (t.id === "ft-sel-imp") { S.selImp = t.value; }
  });
  root.addEventListener("change", function (e) {
    const t = e.target;
    const sel = { "ft-stato": "stato", "ft-tipo": "tipo", "ft-vale-su": "campoData",
      "ft-cat": "cat", "ft-altro": "altro" }[t.id];
    if (sel) { S[sel] = t.value; return cambiato(true); }
    if (t.id === "ft-ord") { const [k, d] = t.value.split(":"); S.ord = { k, dir: +d }; return cambiato(false); }
    if (t.id === "ft-sel-metodo") { S.selMetodo = t.value; return; }
    if (t.dataset.fe === "metodo" && S.edit) { S.edit.metodo = t.value; return; }
    if (t.dataset.ftSel != null) {
      if (t.checked) S.sel.add(t.dataset.ftSel); else S.sel.delete(t.dataset.ftSel);
      S.msg = null;
      const tr = t.closest("tr"); if (tr) tr.classList.toggle("ft-on", t.checked);
      return dipingiAzioni(filtrate());
    }
    if (t.dataset.ftTutte != null) {
      for (const x of filtrate().slice(0, S.mostra)) { if (t.checked) S.sel.add(x.s); else S.sel.delete(x.s); }
      S.msg = null;
      return dipingiResto();
    }
  });
  root.addEventListener("keydown", function (e) {
    const t = e.target;
    if (e.key === "Escape" && (t.id === "ft-q" || t.id === "ft-forn")) { t.value = ""; S[t.id === "ft-q" ? "q" : "forn"] = ""; cambiato(false); }
    if (t.dataset && t.dataset.fe) {
      if (e.key === "Enter") { e.preventDefault(); salvaEdit(false); }
      if (e.key === "Escape") { S.edit = null; dipingiResto(); }
    }
  });
  root.addEventListener("click", function (e) {
    const b = e.target.closest("button");
    if (!b || !root.contains(b)) return;
    if (b.dataset.ftOrd) {
      const k = b.dataset.ftOrd;
      /* testi dalla A, stato e scadenza dalla piu' urgente; numeri e date dal piu' grande/recente */
      S.ord = S.ord.k === k ? { k, dir: -S.ord.dir } : { k, dir: ["f", "n", "t", "st", "sc"].includes(k) ? 1 : -1 };
      return cambiato(true);
    }
    if (b.dataset.ftStato) { S.stato = S.stato === b.dataset.ftStato ? "tutte" : b.dataset.ftStato; return cambiato(true); }
    if (b.dataset.ftEd || b.dataset.ftPv) {
      if (!b.dataset.ftEd) b.dataset.ftEd = b.dataset.ftPv;
      const x = S.srv.dati && S.srv.dati.per.get(b.dataset.ftEd);
      if (!x) return;
      /* un pagamento esistente (✎): si corregge; altrimenti ne nasce uno NUOVO, con la data di OGGI (mai l'ultima data scelta) e l'importo vuoto = saldo */
      const pv = b.dataset.pv !== undefined ? x.vers.find(v => String(v.id == null ? "" : v.id) === b.dataset.pv) : null;
      S.edit = pv
        ? { s: x.s, id: pv.id == null ? "" : pv.id, il: pv.il, importo: pv.importo == null ? "" : String(pv.importo).replace(".", ","), nota: pv.nota || "", metodo: pv.metodo || "", errore: null, salvo: false }
        : { s: x.s, id: null, il: S.srv.dati.oggi, importo: "", nota: "", metodo: "bonifico", errore: null, salvo: false };
      dipingiResto();
      const i = document.querySelector("#ft-lista [data-fe='il']"); if (i) i.focus();
      return;
    }
    const a = b.dataset.ft;
    if (a === "azzera") { azzera(); const q = el("ft-q"), f = el("ft-forn"); if (q) q.value = ""; if (f) f.value = ""; return cambiato(true); }
    if (a === "riprova") return carica(true);
    if (a === "altre") { S.mostra += PAGINA; return dipingiLista(filtrate()); }
    if (a === "sel-tutte") { for (const x of filtrate()) S.sel.add(x.s); S.msg = null; return dipingiResto(); }
    if (a === "sel-via") { S.sel.clear(); return dipingiResto(); }
    if (a === "sel-pagate") { const i = el("ft-sel-il"); return salvaSel((i && i.value) || S.srv.dati.oggi, S.selMetodo); }
    if (a === "sel-da") {
      const R = S.srv.dati, n = [...S.sel].map(x => R.per.get(x)).filter(x => x && (x.pag || (x.vers && x.vers.length))).length;
      if (!n || !confirm("Riportare su «da pagare» " + n + (n === 1 ? " fattura" : " fatture") + "? I pagamenti registrati su " + (n === 1 ? "di essa" : "di esse") + " vengono tolti.")) return;
      return salvaSel(null);
    }
    if (a === "sel-parz") { S.selParz = !S.selParz; return dipingiAzioni(filtrate()); }
    if (a === "sel-parz-ok") return salvaParziale();
    if (a === "ed-salva") return salvaEdit(false);
    if (a === "ed-togli") return salvaEdit(true);
    if (a === "ed-togli-pv") return salvaEdit(true, true);
    if (a === "ed-annulla") { S.edit = null; return dipingiResto(); }
    if (a === "csv") return csv(filtrate());
  });
}
})();
