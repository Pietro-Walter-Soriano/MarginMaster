/* MEDUZA — Centri di ricavo (D-190): ogni acquisto al suo reparto, un budget per reparto.
 *
 * Walter, 24/10: «ogni acquisto deve essere collocato nel suo centro, ulteriore imputazione del prodotto per dire a quale
 * centro appartiene; i centri hanno un budget di spesa definibile nel periodo, di base quello del periodo precedente;
 * alcuni acquisti vanno direttamente nel proprio centro, altri sono promiscui: il sistema deve far scegliere per ogni
 * prodotto come dividerlo, con modifica a mano in ogni momento dalla scheda articoli.»
 *
 * «CENTRO» NEL LINGUAGGIO DEL CLIENTE, `reparto` NEL CODICE: `config/centri.json` e `src/centro.js` chiamano gia' «centro»
 * il LOCALE fisico (Tuka / Meduza). Qui si parla di cio' che sta DENTRO un locale.
 *
 * DA DOVE VIENE LA DIVISIONE. Non da un campo della fattura (non c'e'): da una cascata, dal segnale piu' specifico al piu'
 * generico, e ogni riga porta con se' quale l'ha decisa:
 *   1. la divisione scelta a mano per QUEL PRODOTTO (descrizione + fornitore, dalla sua scheda in Articoli);
 *   2. la regola del GRUPPO, poi della SOTTOCATEGORIA, poi della CATEGORIA («tutta la Carne va alla Braceria»);
 *   3. nessuna: la spesa resta «NON RIPARTITA», si conta e si dichiara. Non si spalma a caso: un numero inventato
 *      sembra vero (stessa regola di `centro.js`).
 * La divisione e' sempre in percento e somma 100 (lo impone anche il server). Si applica ALLA LETTURA, sulle righe gia'
 * classificate (anche quelle spostate a mano, D-144): nessun cambio al contratto del notturno, nessun handoff verso il Pi
 * oltre allo schema.
 *
 * COSA CONTA COME SPESA. Gli acquisti di MERCE (cibo, bevande, attrezzature e materiali, non classificato). Utenze,
 * manutenzioni, marketing, servizi e partite finanziarie restano fuori dal calcolo e la pagina dice quanto valgono: non
 * sono prodotti che un reparto «ordina».
 *
 * IL BUDGET NON SI MATERIALIZZA. Di base e' la spesa dello STESSO reparto nel periodo precedente (stesso arco di giorni,
 * quello che la barra in alto chiama «precedente»). Le eccezioni scritte a mano sono due: un importo AL MESE (riportato ai
 * giorni del periodo) o una variazione % sul periodo precedente. Per il "Tutto" non c'e' un periodo precedente: il budget
 * automatico e' «n/d» e lo dice, non si inventa.
 *
 * Il server e' /api/reparti (permessi «reparti» e «reparti_modifica», D-190). Qui: la pagina, e il pannello «Centri» che
 * la scheda dell'articolo (views3.js) monta con `window.MEDUZA_REPARTI`.
 */
(function () {
"use strict";
const M = window.MEDUZA;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const API = "/api/reparti";
const SEP = " › ";
const NC = "Non classificato";
const MESE_GG = 365 / 12;
const el = id => document.getElementById(id);
/* la merce: cio' che un reparto ordina. Il resto (utenze, servizi, partite finanziarie…) e' fuori dal calcolo */
const PERIMETRO = new Set([...M.MACRO_BENCH, M.MACRO_NC]);
const BASE = [["🍕", "Pizzeria"], ["🔥", "Braceria"], ["🍳", "Cucina"], ["🍹", "Drink"]];

const itn = n => String(n).replace(".", ",");
const numDa = s => {
  const t = String(s == null ? "" : s).trim().replace(/\s/g, "").replace(",", ".");
  return t === "" || !/^-?\d+(\.\d+)?$/.test(t) ? NaN : Number(t);
};
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/* ------------------------------------------------------------------ stato */
const S = {
  srv: { dati: null, errore: null, caricando: false, quando: 0 },
  ver: 0,
  calc: null,
  ui: { aperte: new Set(["nr"]), regola: null, budget: null, msg: null, occupato: false },
  osservatori: new Set(),
};

/* ------------------------------------------------------------------ server */
function api(metodo, corpo) {
  if (typeof fetch !== "function") return Promise.reject(new Error("rete non disponibile"));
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
/* Si rilegge entrando (al piu' ogni 60 s): le modifiche di un altro dispositivo arrivano senza un «Aggiorna». */
function carica(forza) {
  const R = S.srv;
  if (R.caricando || (!forza && R.dati && Date.now() - R.quando < 60000)) return;
  R.caricando = true; R.errore = null;
  let p;
  try { p = api("GET"); } catch (e) { p = Promise.reject(e); }
  p.then(j => { applica(j); R.quando = Date.now(); })
    .catch(e => { R.errore = (e && e.message) || String(e); })
    .then(() => { R.caricando = false; ripaint(); });
}
/* Lo stato che il server manda (anche dopo ogni scrittura) diventa l'unico stato: niente copie da riallineare. */
function applica(j) {
  const reparti = (j.reparti || []).map(r => Object.assign({}, r));
  const regole = new Map(), artic = new Map(), budget = new Map();
  for (const [liv, voce, rep, q] of j.regole || []) {
    let x = regole.get(voce);
    if (!x) regole.set(voce, x = { liv, q: [] });
    x.q.push([rep, q]);
  }
  /* per prodotto: stessa chiave normalizzata di Zone e Sposta (`urChiave`). Due scritture che dopo la normalizzazione
     coincidono con divisioni diverse non decidono niente (come classeManuale): meglio «non ripartito» che a caso. */
  const grezzo = new Map();
  for (const [d, f, rep, q] of j.articoli || []) {
    const k = d + "\u0000" + f;
    let x = grezzo.get(k);
    if (!x) grezzo.set(k, x = { d, f, q: [] });
    x.q.push([rep, q]);
  }
  for (const x of grezzo.values()) {
    const k = M.urChiave(x.d, x.f), sig = x.q.map(y => y[0] + ":" + y[1]).join(",");
    const p = artic.get(k);
    if (p === undefined) artic.set(k, { q: x.q, sig }); else if (p && p.sig !== sig) artic.set(k, null);
  }
  for (const [rep, liv, voce, modo, valore] of j.budget || []) budget.set(rep + "|" + liv + "|" + voce, { modo, valore });
  S.srv.dati = {
    schema_ok: j.schema_ok !== false, puoMod: !!j.puo_modificare, reparti,
    perId: new Map(reparti.map(r => [r.id, r])), regole, artic, budget, nArtic: grezzo.size,
  };
  S.ver++;
  S.calc = calcola();
}
function posta(corpo) {
  return api("POST", corpo).then(j => { applica(j); S.srv.quando = Date.now(); return j; });
}
const repAttivi = () => (S.srv.dati ? S.srv.dati.reparti.filter(r => r.attivo) : []);

/* ------------------------------------------------------------------ la divisione di una riga */
/* { q: [[reparto, %]…], f: da dove viene, v: la voce/prodotto che l'ha decisa } oppure null (= non ripartita) */
function quoteDi(r, I) {
  if (I.artic.size) {
    let k = r._rk;
    if (k === undefined) k = r._rk = M.urChiave(r.descrizione || r.prodotto, r.fornitore);
    const a = I.artic.get(k);
    if (a) return { q: a.q, f: "articolo", v: null };
  }
  if (I.regole.size) {
    const c = r.categoria || NC, s = r.sottocategoria, g = r.gruppo;
    let v, x;
    if (g != null && s && (x = I.regole.get(v = c + SEP + s + SEP + g))) return { q: x.q, f: "gruppo", v };
    if (s && (x = I.regole.get(v = c + SEP + s))) return { q: x.q, f: "sottocategoria", v };
    if ((x = I.regole.get(v = c))) return { q: x.q, f: "categoria", v };
  }
  return null;
}
const nodoNuovo = () => ({ t: 0, k: new Map() });
const figlio = (n, k) => { let x = n.k.get(k); if (!x) n.k.set(k, x = nodoNuovo()); return x; };
function aggiungi(radice, c, s, g, t) {
  radice.t += t;
  const a = figlio(radice, c); a.t += t;
  const b = figlio(a, s); b.t += t;
  if (g != null) figlio(b, g).t += t;
}
/* L'albero della spesa di un periodo per reparto (0 = non ripartito): reparto › categoria › sottocategoria › gruppo. */
function aggrega(w, I) {
  const out = { tot: 0, fuori: 0, nodi: new Map() };
  for (const r of M.righeIn(w)) {
    const t = Number(r.totale) || 0;
    if (!PERIMETRO.has(M.macroDiCat(r.categoria))) { out.fuori += t; continue; }
    out.tot += t;
    const c = r.categoria || NC, s = r.sottocategoria || "—", g = r.gruppo == null ? null : r.gruppo;
    const d = quoteDi(r, I);
    const dove = id => { let n = out.nodi.get(id); if (!n) out.nodi.set(id, n = nodoNuovo()); return n; };
    if (!d) { aggiungi(dove(0), c, s, g, t); continue; }
    for (const [id, q] of d.q) aggiungi(dove(id), c, s, g, t * q / 100);
  }
  return out;
}
function calcola() {
  const d = S.srv.dati;
  if (!d || !d.schema_ok) return null;
  const w = M.range(0), wp = M.range(1);
  /* "Tutto" non ha un precedente: range() lo dichiara con 0 giorni */
  const ok = wp.gg > 0 && wp.from <= wp.to && wp.from !== "9999-12-31";
  return { w, wp: ok ? wp : null, parziale: ok && wp.gg < w.gg, cur: aggrega(w, d), prec: ok ? aggrega(wp, d) : null };
}

/* ------------------------------------------------------------------ budget */
/* Il budget di una voce nel periodo: { v: euro | null (n/d), man: scritto a mano, modo, valore } */
function budgetDi(id, liv, voce, precT) {
  const m = S.srv.dati.budget.get(id + "|" + liv + "|" + voce);
  const gg = S.calc.w.gg;
  if (m) {
    if (m.modo === "euro") return { v: m.valore * gg / MESE_GG, man: true, modo: m.modo, valore: m.valore };
    return { v: precT == null ? null : precT * (1 + m.valore / 100), man: true, modo: m.modo, valore: m.valore };
  }
  return { v: precT == null ? null : precT, man: false };
}
/* oltre il budget = rosso (▲), vicino = ambra (⚠), dentro = verde (✓): sempre col simbolo, mai solo il colore */
function statoBudget(spesa, bud) {
  if (bud == null || !(bud > 0.005)) return { pct: null, cls: "fl", sym: "", txt: "n/d" };
  const pct = spesa / bud * 100;
  if (pct > 100.0001) return { pct, cls: "dn", sym: "▲", txt: "oltre il budget" };
  if (pct >= 90) return { pct, cls: "wr", sym: "⚠", txt: "vicino al limite" };
  return { pct, cls: "up", sym: "✓", txt: "nel budget" };
}
const eur0 = v => M.eur(v, 0);

/* ------------------------------------------------------------------ editor delle quote (pagina e scheda articolo) */
/* `model.quote`: Map(reparto → testo della percentuale). Il modello e' lo stato dell'editor: si ridisegna da lui. */
const nuovoModello = (quote) => ({ quote: new Map(quote || []) });
function quoteDaRegola(q) { return (q || []).map(([id, p]) => [id, itn(p)]); }
function uguali(model) {
  const ids = [...model.quote.keys()], n = ids.length;
  if (!n) return;
  const base = Math.floor(10000 / n), resto = 10000 - base * n;
  ids.forEach((id, i) => model.quote.set(id, itn((base + (i === 0 ? resto : 0)) / 100)));
}
function leggiModello(model) {
  const quote = [];
  let cent = 0;
  for (const [id, s] of model.quote) {
    const v = numDa(s), r = S.srv.dati.perId.get(id);
    if (!(v > 0 && v <= 100)) return { errore: "La percentuale di «" + (r ? r.nome : "un centro") + "» non è valida (da 0 a 100)." };
    cent += Math.round(v * 100);
    quote.push({ reparto: id, quota: Math.round(v * 100) / 100 });
  }
  if (quote.length && cent !== 10000) return { errore: "Le percentuali sommano " + itn(cent / 100) + "%: devono fare 100%." };
  return { quote };
}
function sommaHtml(model) {
  if (!model.quote.size) return "<span class='fl'>Nessun centro scelto: resta «non ripartito».</span>";
  let cent = 0, ko = false;
  for (const s of model.quote.values()) { const v = numDa(s); if (v > 0) cent += Math.round(v * 100); else ko = true; }
  if (!ko && cent === 10000) return "<span class='up'>✓ Somma 100%</span>";
  return "<span class='dn'>▲ Somma " + itn(cent / 100) + "%: deve fare 100%</span>";
}
function editorHtml(model) {
  const att = repAttivi();
  if (!att.length) return "<div class='sm'>Nessun centro attivo: creane uno in «Centri di ricavo» (menu).</div>";
  return "<div class='rp-q'>" + att.map(r => {
    const on = model.quote.has(r.id);
    return "<label class='rp-qr" + (on ? " on" : "") + "'><input type='checkbox' data-rp-qc='" + r.id + "'" + (on ? " checked" : "") + ">"
      + "<i class='rp-dot' style='--rp:var(--rp-" + r.colore + ")'></i><span class='rp-qn'>" + esc((r.emoji ? r.emoji + " " : "") + r.nome) + "</span>"
      + "<input type='text' inputmode='decimal' class='rp-qv' data-rp-qv='" + r.id + "' value='" + escA(on ? model.quote.get(r.id) : "") + "'"
      + (on ? "" : " disabled") + " aria-label='Percentuale " + escA(r.nome) + "'><span>%</span></label>";
  }).join("") + "</div><div class='rp-qs' data-rp-qs>" + sommaHtml(model) + "</div>"
    + "<button type='button' class='btn pv-mini' data-rp-eq" + (model.quote.size > 1 ? "" : " hidden") + ">Parti uguali</button>";
}
/* Gestisce un evento dentro un editor. Ritorna true se l'ha preso. `wrap` = l'elemento con dentro [data-rp-qwrap]. */
function gestisciEditor(e, model, wrap) {
  const t = e.target;
  if (!t || !t.closest || !wrap) return false;
  const w = wrap.querySelector("[data-rp-qwrap]");
  if (!w) return false;
  const rifai = () => { w.innerHTML = editorHtml(model); };
  if (e.type === "change" && t.matches("[data-rp-qc]")) {
    const id = Number(t.dataset.rpQc);
    if (t.checked) model.quote.set(id, ""); else model.quote.delete(id);
    uguali(model); rifai();
    return true;
  }
  if (e.type === "input" && t.matches("[data-rp-qv]")) {
    model.quote.set(Number(t.dataset.rpQv), t.value);
    const s = w.querySelector("[data-rp-qs]");
    if (s) s.innerHTML = sommaHtml(model);
    return true;
  }
  if (e.type === "click" && t.closest("[data-rp-eq]")) { uguali(model); rifai(); return true; }
  return false;
}

/* ------------------------------------------------------------------ la pagina */
V.reparti = function () {
  const h = "<div id='rp-root'>"
    + "<div class='sh'>Centri di ricavo<span class='mod'>spesa e budget per reparto</span></div>"
    + "<div class='sd'>A quale reparto va ogni acquisto. La divisione si dà per categoria («la carne va alla braceria») o per "
    + "singolo prodotto dalla sua scheda in Articoli; quello che nessuno ha diviso resta «non ripartito» e si vede.</div>"
    + "<div id='rp-body'></div></div>";
  return { html: h, after: function () {
    const root = el("rp-root");
    if (!root) return;
    aggancia(root);
    S.calc = calcola();
    dipingi();
    carica(false);
  }};
};
function ripaint() {
  dipingi();
  for (const f of [...S.osservatori]) { try { if (f() === false) S.osservatori.delete(f); } catch (e) { S.osservatori.delete(f); } }
}

const msgHtml = () => S.ui.msg
  ? "<div class='ft-msg " + (S.ui.msg.ok ? "ok" : "ko") + "' role='status'>" + esc(S.ui.msg.testo) + "</div>" : "";

function dipingi() {
  const box = el("rp-body");
  if (!box) return;
  const y = window.scrollY || 0;
  box.innerHTML = corpo();
  if (y > 0 && (window.scrollY || 0) !== y) window.scrollTo(0, y);
}
function corpo() {
  const R = S.srv, d = R.dati;
  if (!d) {
    return R.errore
      ? "<div class='card' style='padding:18px'>⚠️ I centri non si sono caricati: " + esc(R.errore)
        + " <button type='button' class='btn pv-mini' data-rp-a='ricarica'>Riprova</button></div>"
      : "<div class='card' style='padding:18px'>Carico i centri…</div>";
  }
  if (!d.schema_ok)
    return "<div class='card' style='padding:18px'><b>I centri di ricavo non sono ancora attivi su questo database.</b><br>"
      + "<span class='fl'>Manca lo schema delle tabelle: lo applica il server (Pi) con «sync.js --schema». Finché non c'è, nessuna divisione si può salvare.</span></div>";
  if (!d.reparti.length) return msgHtml() + vuoto(d);
  const C = S.calc;
  return msgHtml() + perimetro(C) + tessere(C, d) + divisione(C, d) + (C.cur.nodi.has(0) ? nonRipartito(C, d) : "")
    + d.reparti.map(r => cardReparto(C, d, r)).join("") + regoleHtml(d) + gestioneHtml(d);
}
function vuoto(d) {
  return "<div class='card rp-vuoto'><b>Nessun centro ancora.</b> Un centro è un reparto del locale con le sue spese e il suo budget "
    + "(pizzeria, braceria, cucina, drink…). " + (d.puoMod
      ? "<div style='margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center'>"
        + "<button type='button' class='btn' data-rp-a='crea-base'" + (S.ui.occupato ? " disabled" : "") + ">Crea " + BASE.map(b => b[1]).join(", ").replace(/, ([^,]*)$/, " e $1") + "</button>"
        + "<span class='fl'>oppure aggiungi i tuoi sotto</span></div>" + gestioneHtml(d, true)
      : "<div class='fl' style='margin-top:6px'>Sola lettura per il tuo livello: li crea chi può modificare i centri.</div>") + "</div>";
}

/* ---- il perimetro e il periodo */
function perimetro(C) {
  return "<div class='rp-per'>Dal <b>" + esc(M.dIT(C.w.from)) + "</b> al <b>" + esc(M.dIT(C.w.to)) + "</b> · acquisti di merce <b>" + eur0(C.cur.tot)
    + "</b> (cibo, bevande, attrezzature e materiali). Fuori dal calcolo: utenze, manutenzioni, servizi e partite finanziarie, " + eur0(C.cur.fuori) + ".</div>"
    + (!C.wp ? "<div class='rp-per fl'>Con questo periodo non c'è un periodo precedente: il budget automatico e i confronti sono «n/d».</div>"
      : C.parziale ? "<div class='rp-per fl'>⚠ Il periodo precedente ha dati solo per " + M.num(C.wp.gg) + " giorni su " + M.num(C.w.gg)
        + ": il budget automatico è parziale.</div>" : "");
}

/* ---- le tessere: un riquadro per centro */
function deltaHtml(cur, prev) {
  if (prev == null) return "<span class='fl'>confronto n/d</span>";
  if (Math.abs(prev) < 0.005) return "<span class='fl'>prima: 0 €</span>";
  const diff = cur - prev, p = diff / Math.abs(prev) * 100;
  if (Math.abs(diff) < 0.005) return "<span class='fl'>· invariato</span>";
  return "<span class='" + (diff > 0 ? "dn" : "up") + "'>" + (diff > 0 ? "▲ +" : "▼ −") + M.num(Math.abs(p), 1) + "%</span> <span class='fl'>rispetto " + esc(M.nomePrec()) + "</span>";
}
function barraBudget(st) {
  if (st.pct == null) return "";
  return "<div class='rp-bb' role='img' aria-label='Budget usato al " + Math.round(st.pct) + "%'><i class='" + st.cls + "' style='width:" + Math.min(100, st.pct).toFixed(1) + "%'></i></div>";
}
const visibili = (C, d) => d.reparti.filter(r => r.attivo || (C.cur.nodi.get(r.id) && Math.abs(C.cur.nodi.get(r.id).t) > 0.005));
function tessere(C, d) {
  const tile = r => {
    const n = C.cur.nodi.get(r.id) || nodoNuovo(), p = C.prec ? (C.prec.nodi.get(r.id) || nodoNuovo()) : null;
    const b = budgetDi(r.id, "totale", "", p ? p.t : null), st = statoBudget(n.t, b.v);
    return "<div class='card rp-k' style='--rp:var(--rp-" + r.colore + ")'>"
      + "<div class='lab'><i class='rp-dot'></i>" + esc((r.emoji ? r.emoji + " " : "") + r.nome) + (r.attivo ? "" : " <span class='pill m'>archiviato</span>") + "</div>"
      + "<b>" + eur0(n.t) + "</b><div class='dl'>" + deltaHtml(n.t, p ? p.t : null) + "</div>"
      + "<div class='dl'>" + (st.pct == null ? "budget " + (b.man ? "a mano" : "n/d")
        : "<span class='" + st.cls + "'>" + st.sym + " " + Math.round(st.pct) + "% del budget</span> <span class='fl'>(" + eur0(b.v) + ")</span>") + "</div>"
      + barraBudget(st) + "</div>";
  };
  return "<div class='rp-kpi'>" + visibili(C, d).map(tile).join("") + "</div>";
}

/* ---- la barra della divisione */
function divisione(C, d) {
  const voci = visibili(C, d).map(r => ({ id: r.id, nome: (r.emoji ? r.emoji + " " : "") + r.nome, t: (C.cur.nodi.get(r.id) || { t: 0 }).t, col: "var(--rp-" + r.colore + ")" }));
  const nr = C.cur.nodi.get(0);
  if (nr) voci.push({ id: 0, nome: "Non ripartito", t: nr.t, col: "var(--rp-nd)" });
  const pos = voci.filter(x => x.t > 0.005), tot = pos.reduce((s, x) => s + x.t, 0);
  if (!(tot > 0)) return "";
  return "<div class='card rp-div'><div class='rp-div-t'>Come si divide la spesa del periodo</div>"
    + "<div class='rp-split' role='img' aria-label='" + escA(pos.map(x => x.nome + " " + Math.round(x.t / tot * 100) + "%").join(", ")) + "'>"
    + pos.map(x => "<i style='flex:" + x.t.toFixed(2) + " 1 0;background:" + x.col + "' title='" + escA(x.nome + " · " + eur0(x.t) + " · " + M.num(x.t / tot * 100, 1) + "%") + "'></i>").join("") + "</div>"
    + "<div class='rp-leg'>" + pos.map(x => "<span><i class='rp-dot' style='--rp:" + x.col + "'></i>" + esc(x.nome) + " <b>" + M.num(x.t / tot * 100, 1) + "%</b> <span class='fl'>" + eur0(x.t) + "</span></span>").join("") + "</div></div>";
}

/* ---- il non ripartito */
function nonRipartito(C, d) {
  const n = C.cur.nodi.get(0), pct = C.cur.tot > 0 ? n.t / C.cur.tot * 100 : null;
  const cats = [...n.k.entries()].sort((a, b) => b[1].t - a[1].t);
  const dividi = (liv, voce) => d.puoMod ? "<button type='button' class='btn pv-mini' data-rp-a='dividi' data-l='" + liv + "' data-v='" + escA(voce) + "'>Dividi…</button>" : "<span></span>";
  const righe = cats.map(([c, cn]) => {
    const subs = [...cn.k.entries()].sort((a, b) => b[1].t - a[1].t);
    return "<details class='rp-det' data-rp-k='nr:" + escA(c) + "'" + (S.ui.aperte.has("nr:" + c) ? " open" : "") + ">"
      + "<summary class='rp-r rp-r3'><span class='rp-n'><span class='rp-chev'>▸</span>" + esc(c) + "</span><span class='num'>" + eur0(cn.t) + "</span>" + dividi("categoria", c) + "</summary>"
      + subs.map(([s, sn]) => "<div class='rp-r rp-r3' style='--rp-pr:1'><span class='rp-n'><span class='rp-chev'></span>" + esc(s) + "</span><span class='num'>" + eur0(sn.t) + "</span>"
        + (s === "—" ? "<span></span>" : dividi("sottocategoria", c + SEP + s)) + "</div>").join("") + "</details>";
  }).join("");
  return "<details class='card rp-nr' data-rp-k='nr'" + (S.ui.aperte.has("nr") ? " open" : "") + "><summary><b>Non ripartito</b> · " + eur0(n.t)
    + (pct == null ? "" : " (" + M.num(pct, 1) + "% della spesa)") + "</summary>"
    + "<div class='sd' style='margin:6px 0 8px'>Spesa che nessun centro ha ancora: manca una regola per la categoria o una scelta sul prodotto. "
    + (d.puoMod ? "«Dividi…» dà una regola a quella voce (vale per tutti i suoi prodotti, anche quelli che arriveranno)." : "Sola lettura per il tuo livello.") + "</div>"
    + "<div class='rp-rh rp-r3'><span>Voce</span><span class='num'>Speso</span><span></span></div>" + righe + "</details>";
}

/* ---- la card di un centro: l'albero con il budget */
function cardReparto(C, d, r) {
  const n = C.cur.nodi.get(r.id) || nodoNuovo(), p = C.prec ? (C.prec.nodi.get(r.id) || nodoNuovo()) : null;
  if (!r.attivo && Math.abs(n.t) < 0.005) return "";
  const b = budgetDi(r.id, "totale", "", p ? p.t : null), st = statoBudget(n.t, b.v);
  const k = "rep:" + r.id;
  const ed = S.ui.budget && S.ui.budget.id === r.id ? editorBudget(C, d, r, p) : "";
  const cats = [...n.k.entries()].sort((a, b2) => b2[1].t - a[1].t);
  const tot = rigaBudget(d, r, "totale", "", "Tutto il centro", n.t, p ? p.t : null, -1, false, true);
  return "<details class='card rp-rep' data-rp-k='" + k + "'" + (S.ui.aperte.has(k) || ed ? " open" : "") + " style='--rp:var(--rp-" + r.colore + ")'>"
    + "<summary><i class='rp-dot'></i><b>" + esc((r.emoji ? r.emoji + " " : "") + r.nome) + "</b> · " + eur0(n.t)
    + (st.pct == null ? "" : " · <span class='" + st.cls + "'>" + st.sym + " " + Math.round(st.pct) + "% del budget</span>")
    + (r.attivo ? "" : " <span class='pill m'>archiviato</span>") + "</summary>"
    + ed
    + "<div class='rp-rh rp-r5'><span>Voce</span><span class='num'>Speso</span><span class='num'>Budget</span><span class='num'>Usato</span><span></span></div>"
    + tot
    + (cats.length ? cats.map(([c, cn]) => ramo(d, r, cn, p ? p.k.get(c) : null, "categoria", [c], 0)).join("")
      : "<div class='sd' style='margin:8px 2px'>Nessuna spesa assegnata a questo centro nel periodo.</div>") + "</details>";
}
function ramo(d, r, cn, pn, liv, path, prof) {
  const voce = path.join(SEP), nome = path[path.length - 1];
  const figli = [...cn.k.entries()].sort((a, b) => b[1].t - a[1].t);
  const sotto = liv === "categoria" ? "sottocategoria" : "gruppo";
  const riga = rigaBudget(d, r, liv, voce, nome, cn.t, C_prec(pn), prof, figli.length > 0, false);
  if (!figli.length || liv === "gruppo") return riga;
  const k = "v:" + r.id + ":" + voce;
  return "<details class='rp-det' data-rp-k='" + escA(k) + "'" + (S.ui.aperte.has(k) ? " open" : "") + ">" + riga.replace(/^<div /, "<summary ").replace(/<\/div>$/, "</summary>")
    + figli.map(([nm, fn]) => ramo(d, r, fn, pn ? pn.k.get(nm) : null, sotto, path.concat(nm), prof + 1)).join("") + "</details>";
}
/* il precedente di un nodo: 0 se il periodo precedente c'e' ma la voce non c'era, null se non c'e' un periodo precedente */
function C_prec(pn) { return S.calc.prec ? (pn ? pn.t : 0) : null; }
function rigaBudget(d, r, liv, voce, nome, t, tPrec, prof, haFigli, totale) {
  const b = budgetDi(r.id, liv, voce, tPrec), st = statoBudget(t, b.v);
  /* automatico = la spesa del periodo precedente: se la voce non c'era, "0 €" sembrerebbe un budget scelto. Si dice com'e'. */
  const nuova = b.v != null && !b.man && b.v < 0.005 && t > 0.005;
  const cella = b.v == null ? "<span class='fl'>n/d</span>"
    : nuova ? "<span class='fl' title='Nel periodo precedente questa voce non aveva spesa, quindi il budget automatico non esiste. Scrivine uno a mano con la matita.'>voce nuova</span>"
    : eur0(b.v) + (b.man ? " <span class='pill bn-mano' title='" + escA(b.modo === "euro" ? itn(b.valore) + " € al mese" : (b.valore > 0 ? "+" : "") + itn(b.valore) + "% sul periodo precedente") + "'>a mano</span>" : "");
  const usato = st.pct == null ? "<span class='fl'>n/d</span>" : "<span class='" + st.cls + "' title='" + escA(st.txt) + "'>" + st.sym + " " + Math.round(st.pct) + "%</span>";
  return "<div class='rp-r rp-r5" + (totale ? " rp-tot" : "") + "' style='--rp-pr:" + Math.max(0, prof) + "'>"
    + "<span class='rp-n'><span class='rp-chev'>" + (haFigli ? "▸" : "") + "</span>" + esc(nome) + "</span>"
    + "<span class='num'>" + eur0(t) + "</span><span class='num'>" + cella + "</span><span class='num'>" + usato + "</span>"
    + (d.puoMod ? "<button type='button' class='rp-ed' data-rp-a='bud-apri' data-id='" + r.id + "' data-l='" + liv + "' data-v='" + escA(voce) + "' title='Imposta il budget di questa voce' aria-label='Imposta il budget di " + escA(nome) + "'>✎</button>" : "<span></span>")
    + "</div>";
}
/* l'editor del budget di una voce, in testa alla card del centro */
function editorBudget(C, d, r, p) {
  const B = S.ui.budget, voce = B.voce;
  const pn = voce ? voceNodo(p, B.liv, voce) : p;
  const b = budgetDi(r.id, B.liv, voce, C.prec ? (pn ? pn.t : 0) : null);
  const mensile = b.v == null ? null : b.v / (C.w.gg / MESE_GG);
  return "<div class='rp-edbox' data-rp-edbox><div><b>Budget · " + esc(r.nome) + (voce ? SEP + esc(voce) : " · tutto il centro") + "</b></div>"
    + "<div class='sm fl'>Ora: " + (b.v == null ? "n/d" : eur0(b.v) + (b.man ? " (scritto a mano)" : " (= la spesa " + esc(M.nomePrec().replace(/^ai /, "dei ").replace(/^al /, "del ")) + ")")) + ". "
    + "Il budget di una voce è indipendente da quello delle voci sotto di lei.</div>"
    + "<div class='rp-edrow'><label><input type='radio' name='rp-bm' value='euro'" + (B.modo === "euro" ? " checked" : "") + "> Importo al mese</label>"
    + "<label><input type='radio' name='rp-bm' value='var_pct'" + (B.modo === "var_pct" ? " checked" : "") + "> Variazione sul periodo precedente</label></div>"
    + "<div class='rp-edrow'><input type='text' inputmode='decimal' id='rp-bv' value='" + escA(B.val) + "' placeholder='" + escA(B.modo === "euro" ? (mensile == null ? "€ al mese" : "es. " + Math.round(mensile)) : "es. 5 oppure −10") + "'> <span id='rp-bu'>" + (B.modo === "euro" ? "€ al mese" : "%") + "</span></div>"
    + "<div class='rp-edrow'><button type='button' class='btn' data-rp-a='bud-salva'" + (S.ui.occupato ? " disabled" : "") + ">Salva</button>"
    + (b.man ? "<button type='button' class='btn' data-rp-a='bud-auto'>Torna automatico</button>" : "")
    + "<button type='button' class='btn' data-rp-a='bud-annulla'>Annulla</button><span class='sm' id='rp-bst'>" + esc(B.errore || "") + "</span></div></div>";
}
function voceNodo(radice, liv, voce) {
  if (!radice) return null;
  if (voce === "") return radice;            // «tutto il centro»: la radice stessa
  let n = radice;
  for (const pz of voce.split(SEP)) { n = n && n.k.get(pz); if (!n) return null; }
  return n;
}

/* ---- le regole di divisione per voce */
function regoleHtml(d) {
  const lista = [...d.regole.entries()].sort((a, b) => a[0].localeCompare(b[0], "it"));
  const R = S.ui.regola;
  return "<details class='card rp-reg' data-rp-k='regole'" + (S.ui.aperte.has("regole") || R ? " open" : "") + "><summary><b>Regole di divisione per categoria</b> <span class='fl'>" + lista.length + "</span></summary>"
    + "<div class='sd' style='margin:6px 0 8px'>«Tutta la categoria Carne va alla Braceria», «Farine: 70% Pizzeria, 30% Cucina». La più specifica vince: "
    + "il prodotto (dalla sua scheda in Articoli), poi il gruppo, la sottocategoria, la categoria.</div>"
    + (lista.length ? lista.map(([voce, x]) => "<div class='rp-rr'><span class='rp-n'>" + esc(voce) + " <span class='fl'>" + esc(x.liv) + "</span></span>"
      + "<span class='rp-rd'>" + x.q.map(([id, q]) => { const r = d.perId.get(id); return "<span><i class='rp-dot' style='--rp:var(--rp-" + (r ? r.colore : 0) + ")'></i>" + esc(r ? r.nome : "centro " + id) + " <b>" + itn(q) + "%</b></span>"; }).join("") + "</span>"
      + (d.puoMod ? "<span class='rp-ra'><button type='button' class='btn pv-mini' data-rp-a='regola-edita' data-l='" + escA(x.liv) + "' data-v='" + escA(voce) + "'>Modifica</button>"
        + "<button type='button' class='btn pv-mini' data-rp-a='regola-togli' data-l='" + escA(x.liv) + "' data-v='" + escA(voce) + "'>Togli</button></span>" : "") + "</div>").join("")
      : "<div class='fl' style='margin:4px 2px 8px'>Nessuna regola ancora.</div>")
    + (d.puoMod ? (R ? editorRegola(d, R) : "<button type='button' class='btn' data-rp-a='regola-nuova' style='margin-top:8px'>+ Nuova regola</button>")
      : "<div class='fl'>Sola lettura per il tuo livello.</div>") + "</details>";
}
function editorRegola(d, R) {
  const A = M.alberoClassi();
  const opt = (v, t, sel) => "<option value='" + escA(v) + "'" + (sel ? " selected" : "") + ">" + esc(t) + "</option>";
  const perM = new Map();
  for (const c of A) { if (!perM.has(c.macro)) perM.set(c.macro, []); perM.get(c.macro).push(c); }
  const cat = A.find(x => x.c === R.c), sub = cat && cat.subs.find(x => x.s === R.s);
  /* una voce gia' scritta puo' non essere piu' nell'albero (categoria rinominata): resta selezionabile cosi' com'e' */
  const extraC = R.c && !cat ? opt(R.c, R.c + " (non più presente)", true) : "";
  const selC = "<select data-rp-r='c'>" + opt("", "— scegli la categoria —", !R.c) + extraC
    + [...perM.entries()].map(([m, cs]) => "<optgroup label='" + escA(m) + "'>" + cs.map(x => opt(x.c, x.c, x.c === R.c)).join("") + "</optgroup>").join("") + "</select>";
  const selS = "<select data-rp-r='s'" + (R.c ? "" : " disabled") + ">" + opt("", "— tutta la categoria —", !R.s)
    + (R.s && !sub ? opt(R.s, R.s + " (non più presente)", true) : "")
    + (cat ? cat.subs.map(x => opt(x.s, x.s, x.s === R.s)).join("") : "") + "</select>";
  const selG = "<select data-rp-r='g'" + (R.s ? "" : " disabled") + ">" + opt("", "— tutta la sottocategoria —", !R.g)
    + (R.g && !(sub && sub.gruppi.includes(R.g)) ? opt(R.g, R.g + " (non più presente)", true) : "")
    + (sub ? sub.gruppi.map(g => opt(g, g, g === R.g)).join("") : "") + "</select>";
  const voce = R.c ? [R.c, R.s, R.g].filter(Boolean).join(SEP) : "";
  return "<div class='rp-edbox' data-rp-regbox><div><b>" + (R.nuova ? "Nuova regola" : "Modifica regola") + "</b>" + (voce ? " · " + esc(voce) : "") + "</div>"
    + "<div class='rp-edrow'><label>Categoria " + (R.nuova ? selC : "<b>" + esc(R.c) + "</b>") + "</label>"
    + "<label>Sottocategoria " + (R.nuova ? selS : "<b>" + esc(R.s || "tutta") + "</b>") + "</label>"
    + "<label>Gruppo " + (R.nuova ? selG : "<b>" + esc(R.g || "tutto") + "</b>") + "</label></div>"
    + "<div data-rp-qwrap>" + editorHtml(R.model) + "</div>"
    + "<div class='rp-edrow'><button type='button' class='btn' data-rp-a='regola-salva'" + (S.ui.occupato ? " disabled" : "") + ">Salva la regola</button>"
    + "<button type='button' class='btn' data-rp-a='regola-annulla'>Annulla</button><span class='sm' id='rp-rst'>" + esc(R.errore || "") + "</span></div></div>";
}

/* ---- gestione dei centri (nome, emoji, archivio) */
function gestioneHtml(d, dentro) {
  if (!d.puoMod) return "";
  const righe = d.reparti.map(r => "<div class='rp-gr'><i class='rp-dot' style='--rp:var(--rp-" + r.colore + ")'></i>"
    + "<input type='text' class='rp-em' maxlength='8' value='" + escA(r.emoji || "") + "' data-rp-ge='" + r.id + "' aria-label='Emoji di " + escA(r.nome) + "' placeholder='🙂'>"
    + "<input type='text' class='rp-nm' maxlength='60' value='" + escA(r.nome) + "' data-rp-gn='" + r.id + "' aria-label='Nome del centro'>"
    + "<button type='button' class='btn pv-mini' data-rp-a='centro-salva' data-id='" + r.id + "'>Salva</button>"
    + "<button type='button' class='btn pv-mini' data-rp-a='centro-arch' data-id='" + r.id + "' data-on='" + (r.attivo ? 0 : 1) + "'>" + (r.attivo ? "Archivia" : "Riattiva") + "</button></div>").join("");
  const nuovo = "<div class='rp-gr'><i class='rp-dot' style='--rp:var(--rp-nd)'></i><input type='text' class='rp-em' maxlength='8' id='rp-n-em' placeholder='🙂' aria-label='Emoji del nuovo centro'>"
    + "<input type='text' class='rp-nm' maxlength='60' id='rp-n-nm' placeholder='Nome del nuovo centro' aria-label='Nome del nuovo centro'>"
    + "<button type='button' class='btn pv-mini' data-rp-a='centro-aggiungi'" + (S.ui.occupato ? " disabled" : "") + ">Aggiungi centro</button></div>";
  if (dentro) return "<div style='margin-top:10px'>" + nuovo + "</div>";
  return "<details class='card rp-gest' data-rp-k='gest'" + (S.ui.aperte.has("gest") ? " open" : "") + "><summary><b>Gestisci i centri</b></summary>"
    + "<div class='sd' style='margin:6px 0 8px'>Un centro non si cancella, si archivia: lo storico delle divisioni resta leggibile. Al massimo 8 centri attivi.</div>"
    + righe + nuovo + "</details>";
}

/* ------------------------------------------------------------------ eventi */
function aggancia(root) {
  root.addEventListener("toggle", e => {
    const k = e.target && e.target.dataset && e.target.dataset.rpK;
    if (k) { if (e.target.open) S.ui.aperte.add(k); else S.ui.aperte.delete(k); }
  }, true);
  root.addEventListener("input", e => { if (S.ui.regola && gestisciEditor(e, S.ui.regola.model, el("rp-body"))) return; });
  root.addEventListener("change", e => {
    const t = e.target;
    if (S.ui.regola && gestisciEditor(e, S.ui.regola.model, el("rp-body"))) return;
    if (t.matches && t.matches("[data-rp-r]") && S.ui.regola) {
      const R = S.ui.regola, f = t.dataset.rpR;
      if (f === "c") { R.c = t.value; R.s = ""; R.g = ""; } else if (f === "s") { R.s = t.value; R.g = ""; } else R.g = t.value;
      dipingi();
      return;
    }
    if (t.name === "rp-bm" && S.ui.budget) {
      S.ui.budget.modo = t.value;
      const u = el("rp-bu"); if (u) u.textContent = t.value === "euro" ? "€ al mese" : "%";
      const i = el("rp-bv"); if (i) i.placeholder = t.value === "euro" ? "es. 1000" : "es. 5 oppure −10";
    }
  });
  root.addEventListener("keydown", e => {
    if (e.key === "Enter" && e.target && e.target.id === "rp-bv") { e.preventDefault(); azione("bud-salva", e.target); }
    if (e.key === "Escape" && S.ui.budget && e.target && e.target.id === "rp-bv") azione("bud-annulla", e.target);
  });
  root.addEventListener("click", e => {
    if (S.ui.regola && gestisciEditor(e, S.ui.regola.model, el("rp-body"))) return;
    const b = e.target.closest && e.target.closest("[data-rp-a]");
    if (!b || !root.contains(b)) return;
    e.preventDefault();       // un tasto dentro un <summary> non deve aprire o chiudere la tendina
    azione(b.dataset.rpA, b);
  });
}
const errore = (box, testo) => { if (box) box.textContent = testo; };
function fatto(testo) { S.ui.msg = { ok: true, testo }; S.ui.occupato = false; }
function fallito(e) { S.ui.msg = { ok: false, testo: "Non salvato: " + ((e && e.message) || e) }; S.ui.occupato = false; }

function azione(a, b) {
  const d = S.srv.dati;
  if (a === "ricarica") return carica(true);
  if (!d) return;
  const id = b.dataset.id ? Number(b.dataset.id) : null;
  S.ui.msg = null;
  if (a === "crea-base") {
    S.ui.occupato = true; dipingi();
    return BASE.reduce((p, [emoji, nome]) => p.then(() => posta({ azione: "reparto", nome, emoji })), Promise.resolve())
      .then(() => fatto("Creati i centri " + BASE.map(x => x[1]).join(", ") + ". Ora dai una regola alle categorie."), fallito).then(ripaint);
  }
  if (a === "centro-aggiungi") {
    const nome = (el("rp-n-nm") || {}).value, emoji = (el("rp-n-em") || {}).value;
    if (!nome || !nome.trim()) { S.ui.msg = { ok: false, testo: "Scrivi il nome del nuovo centro." }; return dipingi(); }
    S.ui.occupato = true; dipingi();
    return posta({ azione: "reparto", nome, emoji: emoji || null }).then(() => fatto("Centro «" + nome.trim() + "» creato."), fallito).then(ripaint);
  }
  if (a === "centro-salva") {
    const nome = document.querySelector("[data-rp-gn='" + id + "']"), emoji = document.querySelector("[data-rp-ge='" + id + "']");
    return posta({ azione: "reparto", id, nome: nome.value, emoji: emoji.value || null }).then(() => fatto("Centro salvato."), fallito).then(ripaint);
  }
  if (a === "centro-arch") {
    const r = d.perId.get(id), on = b.dataset.on === "1";
    if (!on && !confirm("Archiviare «" + r.nome + "»? Le divisioni che lo usano restano (la sua spesa continua a contarsi) finché non le cambi.")) return;
    return posta({ azione: "reparto", id, attivo: on }).then(() => fatto("Centro «" + r.nome + "» " + (on ? "riattivato" : "archiviato") + "."), fallito).then(ripaint);
  }
  if (a === "regola-nuova") { S.ui.regola = { nuova: true, c: "", s: "", g: "", model: nuovoModello(), errore: "" }; S.ui.aperte.add("regole"); return dipingi(); }
  if (a === "dividi") {
    const pz = b.dataset.v.split(SEP);
    S.ui.regola = { nuova: true, c: pz[0], s: pz[1] || "", g: "", model: nuovoModello(), errore: "" };
    S.ui.aperte.add("regole");
    dipingi();
    const x = document.querySelector("[data-rp-regbox]"); if (x && x.scrollIntoView) x.scrollIntoView({ block: "center" });
    return;
  }
  if (a === "regola-edita") {
    const x = d.regole.get(b.dataset.v), pz = b.dataset.v.split(SEP);
    S.ui.regola = { nuova: false, c: pz[0], s: pz[1] || "", g: pz[2] || "", model: nuovoModello(quoteDaRegola(x && x.q)), errore: "" };
    S.ui.aperte.add("regole"); dipingi();
    const y = document.querySelector("[data-rp-regbox]"); if (y && y.scrollIntoView) y.scrollIntoView({ block: "center" });
    return;
  }
  if (a === "regola-annulla") { S.ui.regola = null; return dipingi(); }
  if (a === "regola-salva") {
    const R = S.ui.regola;
    if (!R) return;
    if (!R.c) { R.errore = "Scegli la categoria."; return errore(el("rp-rst"), R.errore); }
    const L = leggiModello(R.model);
    if (L.errore) { R.errore = L.errore; return errore(el("rp-rst"), R.errore); }
    if (!L.quote.length) { R.errore = "Scegli almeno un centro (per togliere una regola usa «Togli»)."; return errore(el("rp-rst"), R.errore); }
    const livello = R.g ? "gruppo" : R.s ? "sottocategoria" : "categoria", voce = [R.c, R.s, R.g].filter(Boolean).join(SEP);
    S.ui.occupato = true; dipingi();
    return posta({ azione: "regola", livello, voce, quote: L.quote }).then(() => { S.ui.regola = null; fatto("Regola salvata: " + voce + "."); }, e => { fallito(e); if (S.ui.regola) S.ui.regola.errore = e.message; }).then(ripaint);
  }
  if (a === "regola-togli") {
    if (!confirm("Togliere la regola «" + b.dataset.v + "»? La sua spesa torna «non ripartita» (salvo regole o scelte più generiche o più specifiche).")) return;
    return posta({ azione: "regola", livello: b.dataset.l, voce: b.dataset.v, quote: [] }).then(() => fatto("Regola tolta: " + b.dataset.v + "."), fallito).then(ripaint);
  }
  if (a === "bud-apri") {
    const liv = b.dataset.l, voce = b.dataset.v;
    const m = d.budget.get(id + "|" + liv + "|" + voce);
    const C = S.calc, pn = C.prec ? voceNodo(C.prec.nodi.get(id) || nodoNuovo(), liv, voce) : null;   // voce "" = la radice
    const bb = budgetDi(id, liv, voce, C.prec ? (pn ? pn.t : 0) : null);
    S.ui.budget = { id, liv, voce, modo: m ? m.modo : "euro",
      val: m ? itn(m.valore) : (bb.v == null ? "" : String(Math.round(bb.v / (C.w.gg / MESE_GG)))), errore: "" };
    S.ui.aperte.add("rep:" + id);
    dipingi();
    const x = document.querySelector("[data-rp-edbox]"); if (x && x.scrollIntoView) x.scrollIntoView({ block: "center" });
    const i = el("rp-bv"); if (i) i.focus();
    return;
  }
  if (a === "bud-annulla") { S.ui.budget = null; return dipingi(); }
  if (a === "bud-salva" || a === "bud-auto") {
    const B = S.ui.budget;
    if (!B) return;
    const modo = (document.querySelector("input[name='rp-bm']:checked") || {}).value || B.modo;
    let corpo = { azione: "budget", reparto: B.id, livello: B.liv, voce: B.voce, modo: null };
    if (a === "bud-salva") {
      const v = numDa((el("rp-bv") || {}).value);
      if (!Number.isFinite(v)) { B.errore = "Scrivi un numero."; return errore(el("rp-bst"), B.errore); }
      if (modo === "euro" && v < 0) { B.errore = "Il budget in euro non può essere negativo."; return errore(el("rp-bst"), B.errore); }
      corpo = Object.assign(corpo, { modo, valore: v });
    }
    S.ui.occupato = true; dipingi();
    return posta(corpo).then(() => { S.ui.budget = null; fatto(a === "bud-auto" ? "Budget tornato automatico." : "Budget salvato."); },
      e => { fallito(e); if (S.ui.budget) S.ui.budget.errore = e.message; }).then(ripaint);
  }
}

/* ------------------------------------------------------------------ il pannello nella scheda dell'articolo */
/* La scheda (views3.js) monta il bottone «📊 Centri» e questo pannello accanto a «📂 Sposta». La divisione scelta qui vale
   per tutte le coppie descrizione + fornitore del prodotto, come Sposta, e per le fatture che arriveranno. */
function sorgenteTxt(o) {
  if (!o) return "Nessuna divisione: la spesa di questo prodotto è «non ripartita».";
  if (o.f === "articolo") return "Divisione scelta a mano per questo prodotto.";
  return "Segue la regola «" + o.v + "» (" + o.f + "). Una scelta qui sotto vince sulla regola.";
}
function pannelloHtml() {
  return "<div class='sa-sp' data-rp hidden style='margin:10px 0;padding:10px 12px;border:1px solid var(--acc);border-radius:8px;background:var(--sa-k)'></div>";
}
function bottoneHtml() {
  return "<button type='button' class='sa-btn' data-rp-apri title='A quale centro di ricavo (pizzeria, braceria…) va la spesa di questo prodotto'>📊 Centri</button><span class='p sm' data-rp-msg></span>";
}
function agganciaArticolo(K, x, riga) {
  const box = K.inner.querySelector("[data-rp]"), btn = K.inner.querySelector("[data-rp-apri]");
  if (!box || !btn || !riga) return;
  const coppie = [];
  for (const [f, ds] of Object.entries(x.descForn || {})) for (const dd of ds) coppie.push({ descrizione: dd, fornitore: f });
  let model = null, occupato = false, errTxt = "";
  const disegna = () => {
    if (!box.isConnected) return false;
    const R = S.srv, d = R.dati;
    let h;
    if (!d) h = R.errore ? "<div class='sm'>⚠ I centri non si sono caricati: " + esc(R.errore) + "</div>" : "<div class='sm'>Carico i centri…</div>";
    else if (!d.schema_ok) h = "<div class='sm'>Non ancora disponibile: manca lo schema delle tabelle sul database (lo applica il server).</div>";
    else {
      const o = quoteDi(riga, d);
      if (!model) model = nuovoModello(o ? quoteDaRegola(o.q) : []);
      h = "<div style='font-size:13.5px;margin-bottom:6px'><b>Centri di ricavo</b> · " + esc(sorgenteTxt(o)) + "</div>"
        + (d.puoMod ? "<div data-rp-qwrap>" + editorHtml(model) + "</div>"
          + "<div style='display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px'>"
          + "<button type='button' class='sa-btn on' data-rp-ok" + (occupato ? " disabled" : "") + ">Salva</button>"
          + (o && o.f === "articolo" ? "<button type='button' class='sa-btn' data-rp-auto" + (occupato ? " disabled" : "") + ">Torna all'automatica</button>" : "")
          + "<button type='button' class='sa-btn' data-rp-no>Chiudi</button><span class='p sm' data-rp-st>" + esc(errTxt) + "</span></div>"
          + "<div class='p sm' style='margin-top:6px'>Vale per le fatture di questo prodotto, anche quelle che arriveranno, per tutti i dispositivi.</div>"
          : "<div class='sm'>" + (o ? o.q.map(([id, q]) => esc((d.perId.get(id) || { nome: "centro " + id }).nome) + " " + itn(q) + "%").join(", ") : "—") + " · sola lettura per il tuo livello</div>");
    }
    box.innerHTML = h;
    return true;
  };
  S.osservatori.add(disegna);
  btn.onclick = function () {
    box.hidden = !box.hidden;
    if (!box.hidden) { model = null; errTxt = ""; carica(false); disegna(); }
  };
  const salva = (quote, fattoTxt) => {
    if (!coppie.length) { errTxt = "⚠ nessuna fattura di questo prodotto nel periodo"; return disegna(); }
    occupato = true; errTxt = "salvo…"; disegna();
    posta({ azione: "articolo", articoli: coppie, quote }).then(() => {
      occupato = false; errTxt = ""; model = null;
      const m = K.inner.querySelector("[data-rp-msg]"); if (m) m.textContent = fattoTxt;
      ripaint();
    }, e => { occupato = false; errTxt = "⚠ non salvato: " + ((e && e.message) || "errore"); disegna(); });
  };
  box.addEventListener("input", e => { if (model) gestisciEditor(e, model, box); });
  box.addEventListener("change", e => { if (model) gestisciEditor(e, model, box); });
  box.addEventListener("click", e => {
    if (model && gestisciEditor(e, model, box)) return;
    if (e.target.closest("[data-rp-no]")) { box.hidden = true; return; }
    if (e.target.closest("[data-rp-auto]")) return salva([], "✓ tornato alla divisione automatica");
    if (e.target.closest("[data-rp-ok]")) {
      const L = leggiModello(model);
      if (L.errore) { errTxt = "⚠ " + L.errore; return disegna(); }
      salva(L.quote, L.quote.length ? "✓ divisione salvata" : "✓ tornato alla divisione automatica");
    }
  });
}

window.MEDUZA_REPARTI = {
  puo: () => !!M.puo("reparti"),
  puoMod: () => !!M.puo("reparti_modifica"),
  bottoneHtml, pannelloHtml, aggancia: agganciaArticolo,
  /* per i test: lo stato calcolato e le funzioni pure */
  _stato: S, _carica: carica, _calcola: calcola, _quoteDi: quoteDi,
};
})();
