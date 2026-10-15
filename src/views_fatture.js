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
 * IL PERIODO IN ALTO NON COMANDA DA SOLO. E' un archivio: di default tutte le date, e «Il periodo
 * in alto» e' una delle scelte del filtro sulle date. Lo dice la riga sopra l'elenco.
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
  ne:  ["Netto a pagare", x => x.nes],
  sc:  ["Scadenza", x => x.sc],
  st:  ["Stato", x => (x.pag ? "2" + x.pag.il : x.scaduta ? "0" + x.sc : "1" + (x.sc || "9"))],
  nr:  ["Righe", x => x.nr],
};

/* ------------------------------------------------------------------ stato */
const S = {
  srv: { dati: null, errore: null, caricando: false, quando: 0 },
  idx: null, idxDi: null,              // sdi -> { cats, macro, testo } dalle righe del payload
  q: "", forn: "", stato: "tutte", tipo: "", cat: "", altro: "",
  quando: "tutte", campoData: "d", dal: "", al: "", min: "", max: "",
  ord: { k: "d", dir: -1 }, mostra: PAGINA,
  sel: new Set(), edit: null,          // edit: { s, il, nota, errore, salvo }
  selIl: "", occupato: false, msg: null,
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
  R.caricando = true; R.errore = null;
  if (!R.dati) dipingiTutto();
  api("GET").then(j => {
    const pag = new Map((j.pagate || []).map(p => [String(p.s), p]));
    const ff = (j.fatture || []).map(x => prepara(x, pag.get(String(x.s)) || null, j.oggi));
    R.dati = { fatture: ff, per: new Map(ff.map(x => [x.s, x])), pag_ok: j.pag_ok !== false,
      puo: !!j.puo_segnare, oggi: j.oggi || M.isoD(new Date()) };
    R.quando = Date.now();
    for (const s of [...S.sel]) if (!R.dati.per.has(s)) S.sel.delete(s);
  }).catch(e => { R.errore = e.message || String(e); })
    .then(() => { R.caricando = false; dipingiTutto(); });
}
/* Il segno del credito sugli importi, e cio' che serve a filtri e ordine calcolato una volta. */
function prepara(x, pag, oggi) {
  x.s = String(x.s);                   // la chiave torna dagli attributi data-*, che sono testo
  const sg = v => (v == null ? null : x.nc ? -Math.abs(v) : v);
  x.nes = sg(x.ne); x.ims = sg(x.im); x.ivs = sg(x.iv); x.tos = sg(x.to);
  impostaPag(x, pag, oggi);
  return x;
}
function impostaPag(x, pag, oggi) {
  x.pag = pag && pag.il ? pag : null;
  x.scaduta = !x.pag && !x.nc && !!x.sc && x.sc < (oggi || (S.srv.dati && S.srv.dati.oggi) || "");
}

/* Le righe del payload per fattura: descrizioni (per la ricerca) e categorie (per il filtro). */
function indice() {
  const acq = D.acquisti || [];
  if (S.idx && S.idxDi === acq) return S.idx;
  const m = new Map();
  for (const f of acq) {
    if (!f.idSdi) continue;
    let o = m.get(String(f.idSdi));
    if (!o) m.set(String(f.idSdi), o = { cats: new Set(), macro: new Set(), testo: [] });
    for (const r of f.righe || []) {
      const c = r.categoria || "Non classificato";
      o.cats.add(c); o.macro.add(M.macroDiCat(c));
      o.testo.push(r.descrizione || r.prodotto || "");
    }
  }
  for (const o of m.values()) o.testo = piega(o.testo.join(" "));
  S.idx = m; S.idxDi = acq;
  return m;
}

/* ------------------------------------------------------------------ filtri */
function intervallo() {
  if (S.quando === "periodo") { const r = M.range(0); return { da: r.from, a: r.to }; }
  if (S.quando === "date" && (S.dal || S.al)) return { da: S.dal || "", a: S.al || "" };
  return null;
}
const numero = s => { const v = parseFloat(String(s).replace(/\./g, "").replace(",", ".")); return isFinite(v) ? v : null; };
function filtrate() {
  const R = S.srv.dati;
  if (!R) return [];
  const I = indice();
  const parole = piega(S.q).split(/\s+/).filter(Boolean);
  const fo = piega(S.forn.trim());
  const iv = intervallo();
  const mn = numero(S.min), mx = numero(S.max);
  const [catTipo, catVal] = S.cat ? [S.cat.slice(0, 1), S.cat.slice(2)] : [null, null];
  const out = [];
  for (const x of R.fatture) {
    if (S.stato === "da" && x.pag) continue;
    if (S.stato === "pagate" && !x.pag) continue;
    if (S.stato === "scadute" && !x.scaduta) continue;
    if (S.tipo === "fatture" && x.nc) continue;
    if (S.tipo === "nc" && !x.nc) continue;
    if (S.tipo && S.tipo !== "fatture" && S.tipo !== "nc" && x.t !== S.tipo) continue;
    if (fo && !piega(x.f).includes(fo) && !(x.p && x.p.includes(fo))) continue;
    if (iv) {
      const d = S.campoData === "il" ? (x.pag && x.pag.il) : x[S.campoData];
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
    if (catTipo) {
      if (!ix) continue;
      if (catTipo === "m" ? !ix.macro.has(catVal) : !ix.cats.has(catVal)) continue;
    }
    if (parole.length) {
      if (!x._h) x._h = piega([x.n, x.f, x.p, x.s, x.c, tipoTxt(x.t), x.t, dIT(x.d)].join(" "));
      const h = x._h + " " + (x.pag && x.pag.nota ? piega(x.pag.nota) : "") + " " + (ix ? ix.testo : "");
      if (!parole.every(w => h.includes(w))) continue;
    }
    out.push(x);
  }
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
const filtroAttivo = () => !!(S.q.trim() || S.forn.trim() || S.stato !== "tutte" || S.tipo || S.cat || S.altro
  || S.quando !== "tutte" || S.min.trim() || S.max.trim());
function azzera() {
  Object.assign(S, { q: "", forn: "", stato: "tutte", tipo: "", cat: "", altro: "", quando: "tutte",
    campoData: "d", dal: "", al: "", min: "", max: "", mostra: PAGINA });
}

/* ------------------------------------------------------------------ vista */
V.fatture = function () {
  const h = "<div id='ft-root'>"
    + "<div class='sh'>Fatture<span class='mod'>archivio dalle fatture elettroniche</span></div>"
    + "<div class='sd'>Tutte le fatture ricevute. Cerca per fornitore, numero, prodotto; filtra e ordina come vuoi. "
    + "«📄 Apri» mostra la fattura com'è scritta nel file XML ricevuto dallo SdI. Il segno «pagata» si mette a mano.</div>"
    + "<div class='card ft-filtri'>"
    + "<div class='ft-barra'>"
    + "<input type='search' id='ft-q' placeholder='Cerca numero, fornitore, P.IVA, causale, prodotto…' autocomplete='off' value='" + esc(S.q) + "'>"
    + "<input type='search' id='ft-forn' list='ft-forn-l' placeholder='Fornitore' autocomplete='off' value='" + esc(S.forn) + "'>"
    + "<datalist id='ft-forn-l'></datalist>"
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
  const I = indice();
  const macro = new Map();
  for (const o of I.values()) for (const c of o.cats) {
    const m = M.macroDiCat(c);
    if (!macro.has(m)) macro.set(m, new Set());
    macro.get(m).add(c);
  }
  const r0 = M.range(0);
  const lab = (t, inner) => "<label class='ft-campo'><span class='fl2'>" + t + "</span>" + inner + "</label>";
  box.innerHTML =
    lab("Stato", "<select id='ft-stato'>" + opt("tutte", "Tutte", S.stato) + opt("da", "Da pagare", S.stato)
      + opt("pagate", "Pagate", S.stato) + opt("scadute", "Scadute e non pagate", S.stato) + "</select>")
    + lab("Tipo di documento", "<select id='ft-tipo'>" + opt("", "Tutti", S.tipo) + opt("fatture", "Solo fatture (senza note di credito)", S.tipo)
      + opt("nc", "Solo note di credito", S.tipo) + tipi.map(t => opt(t, t + " · " + tipoTxt(t), S.tipo)).join("") + "</select>")
    + lab("Date", "<select id='ft-quando'>" + opt("tutte", "Tutte le date", S.quando)
      + opt("periodo", "Il periodo in alto (" + dIT(r0.from) + " – " + dIT(r0.to) + ")", S.quando)
      + opt("date", "Dal… al…", S.quando) + "</select>")
    + (S.quando !== "tutte" ? lab("Data di", "<select id='ft-campo-d'>" + opt("d", "Fattura", S.campoData) + opt("r", "Ricezione", S.campoData)
      + opt("sc", "Scadenza", S.campoData) + opt("il", "Pagamento", S.campoData) + "</select>") : "")
    + (S.quando === "date" ? lab("Dal", "<input type='date' id='ft-dal' value='" + esc(S.dal) + "'>")
      + lab("Al", "<input type='date' id='ft-al' value='" + esc(S.al) + "'>") : "")
    + lab("Netto da (€)", "<input type='text' inputmode='decimal' id='ft-min' placeholder='min' value='" + esc(S.min) + "'>")
    + lab("Netto fino a (€)", "<input type='text' inputmode='decimal' id='ft-max' placeholder='max' value='" + esc(S.max) + "'>")
    + lab("Categoria dei prodotti", "<select id='ft-cat'>" + opt("", "Tutte", S.cat)
      + [...macro.keys()].sort().map(m => "<optgroup label='" + esc(m) + "'>" + opt("m:" + m, "Tutto " + m, S.cat)
        + [...macro.get(m)].sort((a, b) => a.localeCompare(b, "it")).map(c => opt("c:" + c, c, S.cat)).join("") + "</optgroup>").join("")
      + "</select>")
    + lab("Altro", "<select id='ft-altro'>" + opt("", "—", S.altro) + opt("ritenuta", "Con ritenuta d'acconto", S.altro)
      + opt("allegati", "Con allegati", S.altro) + opt("netto_diverso", "Netto diverso dal totale documento", S.altro)
      + opt("senza_scadenza", "Senza scadenza", S.altro) + opt("con_nota", "Pagamento con nota", S.altro)
      + opt("senza_xml", "XML non ancora caricato", S.altro) + "</select>")
    + lab("Ordina per", "<select id='ft-ord'>" + Object.keys(COL).map(k => [-1, 1].map(d =>
        opt(k + ":" + d, COL[k][0] + (d > 0 ? " ↑" : " ↓"), S.ord.k + ":" + S.ord.dir)).join("")).join("") + "</select>")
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
function dipingiKpi(ff) {
  const box = el("ft-kpi"), R = S.srv.dati;
  if (!box) return;
  if (!R) { box.innerHTML = ""; return; }
  const da = ff.filter(x => !x.pag), pg = ff.filter(x => x.pag), sc = ff.filter(x => x.scaduta);
  const k = (stato, lab, n, euro, cls) => "<button type='button' class='card ft-k" + (S.stato === stato ? " on" : "") + (cls ? " " + cls : "")
    + "' data-ft-stato='" + stato + "'><span class='lab'>" + lab + "</span><b>" + M.eur(euro, 2) + "</b><span class='dl'>"
    + M.num(n) + (n === 1 ? " fattura" : " fatture") + "</span></button>";
  box.innerHTML = k("tutte", "Trovate", ff.length, somma(ff, "nes"))
    + k("da", "Da pagare", da.length, somma(da, "nes"))
    + k("pagate", "Pagate", pg.length, somma(pg, "nes"))
    + k("scadute", "Scadute e non pagate", sc.length, somma(sc, "nes"), sc.length ? "ft-k-sc" : "");
}

function dipingiAzioni(ff) {
  const box = el("ft-azioni"), R = S.srv.dati;
  if (!box) return;
  if (!R) { box.innerHTML = ""; return; }
  let h = "";
  if (!R.pag_ok) h += "<div class='note'>⚠️ Il segno «pagata» non è ancora disponibile: il database non ha la tabella dei pagamenti. "
    + "Va aggiornato dal server del gestionale (<span class='mono'>sync.js --schema</span>).</div>";
  if (S.msg) h += "<div class='ft-msg " + (S.msg.ok ? "ok" : "ko") + "'>" + esc(S.msg.testo) + "</div>";
  const sel = [...S.sel].map(s => R.per.get(s)).filter(Boolean);
  if (R.puo && R.pag_ok && sel.length) {
    h += "<div class='card ft-selbar'><b>" + M.num(sel.length) + (sel.length === 1 ? " selezionata" : " selezionate") + "</b>"
      + "<span class='ft-sub'>netto " + M.eur(somma(sel, "nes"), 2) + "</span>"
      + "<label class='ft-inl'>pagate il <input type='date' id='ft-sel-il' max='" + esc(R.oggi) + "' value='" + esc(S.selIl || R.oggi) + "'></label>"
      + "<button type='button' class='btn' data-ft='sel-pagate'" + (S.occupato ? " disabled" : "") + ">✓ Segna pagate</button>"
      + "<button type='button' class='btn' data-ft='sel-da'" + (S.occupato ? " disabled" : "") + ">Segna da pagare</button>"
      + "<button type='button' class='btn pv-mini' data-ft='sel-via'>Deseleziona</button></div>";
  }
  box.innerHTML = h;
}

function cellaStato(x, R) {
  const [daLab, siLab] = x.nc ? ["Da compensare", "Compensata"] : ["Da pagare", "Pagata"];
  const E = S.edit && S.edit.s === x.s ? S.edit : null;
  if (E) {
    return "<div class='ft-ed'>"
      + "<label class='ft-inl'>" + siLab.toLowerCase() + " il <input type='date' data-fe='il' max='" + esc(R.oggi) + "' value='" + esc(E.il) + "'></label>"
      + "<input type='text' data-fe='nota' maxlength='300' placeholder='nota (bonifico, assegno…)' value='" + esc(E.nota) + "'>"
      + "<span class='ft-ed-b'><button type='button' class='btn pv-mini' data-ft='ed-salva'" + (E.salvo ? " disabled" : "") + ">Salva</button>"
      + (x.pag ? "<button type='button' class='btn pv-mini' data-ft='ed-togli'" + (E.salvo ? " disabled" : "") + ">" + esc(daLab) + "</button>" : "")
      + "<button type='button' class='btn pv-mini' data-ft='ed-annulla'>Annulla</button></span>"
      + (E.errore ? "<div class='ft-err'>" + esc(E.errore) + "</div>" : "") + "</div>";
  }
  const puo = R.puo && R.pag_ok;
  const titolo = x.pag ? (x.pag.chi ? "segnata da " + x.pag.chi + (x.pag.quando ? " il " + M.dtIT(x.pag.quando) : "") : "") : "";
  const pill = x.pag
    ? "<span class='pill g' title='" + esc(titolo) + "'>✓ " + siLab + " il " + dIT(x.pag.il) + "</span>"
    : x.scaduta ? "<span class='pill a'>Scaduta · " + daLab.toLowerCase() + "</span>"
    : "<span class='pill m'>" + daLab + "</span>";
  return (puo ? "<button type='button' class='ft-st' data-ft-ed='" + esc(x.s) + "' title='Cambia lo stato'>" + pill + "</button>" : pill)
    + (x.pag && x.pag.nota ? "<div class='sm'>" + esc(x.pag.nota) + "</div>" : "");
}

function intestazione(k, lab) {
  const on = S.ord.k === k;
  return "<th data-lab='" + esc(lab) + "'><button type='button' class='ft-th" + (on ? " on" : "") + "' data-ft-ord='" + k + "'>"
    + esc(lab) + (on ? (S.ord.dir > 0 ? " ↑" : " ↓") : "") + "</button></th>";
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
  const testa = "<div class='ft-testa'><span>" + (filtroAttivo()
      ? M.num(ff.length) + " di " + M.num(tot) + " fatture"
      : M.num(tot) + " fatture, tutte le date") + (iv && (iv.da || iv.a) ? " · " + ({ d: "data fattura", r: "ricezione", sc: "scadenza", il: "pagamento" }[S.campoData])
      + " " + (iv.da ? "dal " + dIT(iv.da) : "") + (iv.a ? " al " + dIT(iv.a) : "") : "") + "</span>"
    + "<span class='ft-az'>" + (R.puo && R.pag_ok && ff.length ? "<button type='button' class='btn pv-mini' data-ft='sel-tutte'>Seleziona le " + M.num(ff.length) + " trovate</button>" : "")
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
    + intestazione("ne", "Netto a pagare") + intestazione("sc", "Scadenza") + intestazione("st", "Stato")
    + "<th data-lab=''></th></tr>";
  const rows = vis.map(x => {
    const diverso = x.to != null && x.ne != null && Math.abs(Math.abs(x.to) - Math.abs(x.ne)) >= 0.01;
    return "<tr class='" + (S.sel.has(x.s) ? "ft-on" : "") + "'>"
      + "<td data-lab='Fattura'><div class='ft-tit'>" + (puoSel ? "<input type='checkbox' data-ft-sel='" + esc(x.s) + "'" + (S.sel.has(x.s) ? " checked" : "") + ">" : "")
      + "<span><button type='button' class='ft-forn' data-ft-forn='" + esc(x.f || "") + "' title='Solo le fatture di questo fornitore'>" + esc(x.f || "fornitore n/d") + "</button>"
      + "<span class='sm'>n. " + esc(x.n || "—") + " · " + esc(tipoTxt(x.t)) + (x.nc ? " <span class='pill a'>NC</span>" : "")
      + (x.al ? " · 📎 " + x.al : "") + "</span></span></div></td>"
      + "<td data-lab='Data'>" + dIT(x.d) + (x.r && x.r !== x.d ? "<div class='sm'>ricevuta " + dIT(x.r) + "</div>" : "") + "</td>"
      + "<td data-lab='Imponibile'>" + M.eur(x.ims, 2) + "<div class='sm'>" + M.num(x.nr) + (x.nr === 1 ? " riga" : " righe") + "</div></td>"
      + "<td data-lab='IVA'>" + M.eur(x.ivs, 2) + "</td>"
      + "<td data-lab='Netto a pagare'><b>" + M.eur(x.nes, 2) + "</b>"
      + (diverso || x.ri ? "<div class='sm'>totale doc. " + M.eur(x.tos, 2) + (x.ri ? " · ritenuta " + M.eur(x.ri, 2) : "") + "</div>" : "") + "</td>"
      + "<td data-lab='Scadenza'>" + dIT(x.sc) + "</td>"
      + "<td data-lab='Stato' class='ft-stc'>" + cellaStato(x, R) + "</td>"
      + "<td data-lab='' class='ft-ap'>" + (x.doc
        ? M.linkFattura(x.s) + "<div class='sm'><a class='ft-xml' href='" + esc(M.urlFattura(x.s) + "&formato=xml") + "' title='Scarica il file XML'>⬇ XML</a></div>"
        : "<span class='ft-sub' title='Il file XML di questa fattura non è ancora sul database: lo carica il server di notte' style='white-space:normal;display:inline-block;max-width:56px'>XML in arrivo</span>")
      + "</td></tr>";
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
    for (const p of j.scritte || []) { const x = R.per.get(p.s); if (x) impostaPag(x, p.il ? p : null, R.oggi); }
    fatte += b.length;
  })), Promise.resolve()).then(() => fatte, e => { e.fatte = fatte; throw e; }).then(dopo);
}
function salvaSel(il) {
  const R = S.srv.dati;
  const ids = [...S.sel].filter(s => R.per.has(s));
  if (!ids.length || S.occupato) return;
  if (il && !(il <= R.oggi)) { S.msg = { ok: false, testo: "La data del pagamento non può essere dopo oggi." }; dipingiResto(); return; }
  if (ids.length > 20 && !confirm((il ? "Segnare pagate " : "Segnare da pagare ") + ids.length + " fatture?")) return;
  S.occupato = true; S.msg = null; dipingiResto();
  /* «pagate il» su una gia' pagata la sposta a quella data e ne tiene la nota */
  const voci = ids.map(s => il ? { sdi: s, il, nota: (R.per.get(s).pag && R.per.get(s).pag.nota) || null } : { sdi: s, il: null });
  salva(voci, n => {
    S.msg = { ok: true, testo: n + (n === 1 ? " fattura segnata " : " fatture segnate ") + (il ? "pagate il " + dIT(il) : "da pagare") + "." };
    S.sel.clear();
  }).catch(e => {
    S.msg = { ok: false, testo: "Non salvato: " + (e.message || e) + (e.fatte ? " (le prime " + e.fatte + " sì)" : "") };
  }).then(() => { S.occupato = false; dipingiResto(); });
}
function salvaEdit(togli) {
  const E = S.edit, R = S.srv.dati;
  if (!E || E.salvo) return;
  if (!togli && !(E.il && E.il <= R.oggi)) { E.errore = "Scegli una data, al più oggi."; dipingiResto(); return; }
  E.salvo = true; E.errore = null; dipingiResto();
  salva([togli ? { sdi: E.s, il: null } : { sdi: E.s, il: E.il, nota: E.nota.trim() || null }], () => { S.edit = null; })
    .catch(e => { if (S.edit) { S.edit.salvo = false; S.edit.errore = "Non salvato: " + (e.message || e); } })
    .then(dipingiResto);
}

/* CSV per Excel all'italiana: punto e virgola, virgola decimale, BOM perche' apra gli accenti. */
function csv(ff) {
  const q = v => { const s = v == null ? "" : String(v); return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const e2 = v => (v == null ? "" : v.toFixed(2).replace(".", ","));
  const testa = ["Data", "Ricevuta", "Numero", "Tipo", "Fornitore", "P.IVA", "Imponibile", "IVA", "Totale documento", "Ritenuta",
    "Netto a pagare", "Scadenza", "Stato", "Pagata il", "Nota pagamento", "Righe", "Causale", "Id SdI"];
  const righe = ff.map(x => [dIT(x.d), x.r ? dIT(x.r) : "", x.n, tipoTxt(x.t), x.f, x.p, e2(x.ims), e2(x.ivs), e2(x.tos), e2(x.ri || 0),
    e2(x.nes), x.sc ? dIT(x.sc) : "", x.pag ? (x.nc ? "Compensata" : "Pagata") : x.scaduta ? "Scaduta" : (x.nc ? "Da compensare" : "Da pagare"),
    x.pag ? dIT(x.pag.il) : "", x.pag && x.pag.nota, x.nr, x.c, x.s].map(q).join(";"));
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
    if (t.dataset.fe && S.edit) { S.edit[t.dataset.fe] = t.value; return; }
    if (t.id === "ft-sel-il") { S.selIl = t.value; }
  });
  root.addEventListener("change", function (e) {
    const t = e.target;
    const sel = { "ft-stato": "stato", "ft-tipo": "tipo", "ft-quando": "quando", "ft-campo-d": "campoData", "ft-dal": "dal", "ft-al": "al",
      "ft-cat": "cat", "ft-altro": "altro" }[t.id];
    if (sel) { S[sel] = t.value; return cambiato(true); }
    if (t.id === "ft-ord") { const [k, d] = t.value.split(":"); S.ord = { k, dir: +d }; return cambiato(false); }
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
    if (b.dataset.ftForn != null) {
      S.forn = b.dataset.ftForn; const i = el("ft-forn"); if (i) i.value = S.forn;
      cambiato(false);
      const r = el("ft-root"); if (r && r.scrollIntoView) r.scrollIntoView({ block: "start" });
      return;
    }
    if (b.dataset.ftEd) {
      const x = S.srv.dati && S.srv.dati.per.get(b.dataset.ftEd);
      if (!x) return;
      S.edit = { s: x.s, il: x.pag ? x.pag.il : S.srv.dati.oggi, nota: x.pag && x.pag.nota || "", errore: null, salvo: false };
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
    if (a === "sel-pagate") { const i = el("ft-sel-il"); return salvaSel((i && i.value) || S.srv.dati.oggi); }
    if (a === "sel-da") return salvaSel(null);
    if (a === "ed-salva") return salvaEdit(false);
    if (a === "ed-togli") return salvaEdit(true);
    if (a === "ed-annulla") { S.edit = null; return dipingiResto(); }
    if (a === "csv") return csv(filtrate());
  });
}
})();
