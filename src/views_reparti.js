/* MEDUZA — Centri di costo (D-190, esteso in D-191): ogni acquisto al suo reparto, un budget per reparto, la previsione.
 *
 * Walter, 24/10: «ogni acquisto deve essere collocato nel suo centro, ulteriore imputazione del prodotto per dire a quale
 * centro appartiene; i centri hanno un budget di spesa definibile nel periodo, di base quello del periodo precedente;
 * alcuni acquisti vanno direttamente nel proprio centro, altri sono promiscui: il sistema deve far scegliere per ogni
 * prodotto come dividerlo, con modifica a mano in ogni momento dalla scheda articoli.»
 * Walter, 27/10: budget anche «in percentuale» (variazione E quota del centro); il confronto si sceglie da una lista (periodo
 * precedente, stesso periodo dell'anno prima, previsione); il sistema «deve imparare e prevedere sulla base passata».
 *
 * «CENTRO» NEL LINGUAGGIO DEL CLIENTE, `reparto` NEL CODICE: `config/centri.json` e `src/centro.js` chiamano gia' «centro»
 * il LOCALE fisico (Tuka / Meduza). Qui si parla di cio' che sta DENTRO un locale.
 *
 * DA DOVE VIENE LA DIVISIONE. Non da un campo della fattura (non c'e'): da una cascata, dal segnale piu' forte al piu' debole,
 * e ogni riga porta con se' quale l'ha decisa (la pagina somma la spesa per fonte):
 *   1. la CONSEGNA confermata: chi ha ricevuto la merce ha scritto quanto e' andato a ciascun centro (fornitore + prodotto,
 *      nei giorni intorno alla fattura). E' il fatto, non un'intenzione;
 *   2. l'ORDINE: la lista della spesa dice chi ha chiesto cosa, anche se la merce non e' ancora stata registrata;
 *   3. la scelta a mano per QUEL PRODOTTO (descrizione + fornitore, dalla sua scheda in Articoli);
 *   4. l'ABITUDINE: la media delle ultime consegne di quel prodotto, solo se sono almeno 3 (reparti_calc.js);
 *   5. la regola del GRUPPO, poi della SOTTOCATEGORIA, poi della CATEGORIA («tutta la Carne alla Braceria»);
 *   6. nessuna: «NON RIPARTITA», si conta e si dichiara. Non si spalma a caso (stessa regola di `centro.js`).
 * La divisione e' sempre in percento e somma 100. Si applica ALLA LETTURA, sulle righe gia' classificate: nessun cambio al
 * contratto del notturno, nessun handoff verso il Pi oltre allo schema. Qui si PESANO le righe (percentuali): le quantita'
 * stanno negli ordini e nelle consegne (views_ordini.js).
 *
 * COSA CONTA COME SPESA. Gli acquisti di MERCE (cibo, bevande, attrezzature e materiali, non classificato). Utenze,
 * manutenzioni, marketing, servizi e partite finanziarie restano fuori e la pagina dice quanto valgono.
 *
 * IL BUDGET NON SI MATERIALIZZA. Di base e' il valore di RIFERIMENTO dello stesso centro: la spesa del periodo precedente, o
 * dello stesso periodo dell'anno prima, o la previsione dal passato (lo sceglie chi guarda). Le eccezioni scritte a mano sono tre:
 * un importo AL MESE (riportato ai giorni del periodo), una variazione % sul riferimento, una QUOTA % del budget di tutto il
 * centro. Dove il riferimento non c'e' (nessun periodo prima, nessuna storia) il budget automatico e' «n/d» e lo dice.
 *
 * Il server e' /api/reparti (permesso «reparti», uno solo per tutta la sezione). Qui: la pagina, e il pannello «Centri» che la
 * scheda dell'articolo (views3.js) monta con `window.MEDUZA_REPARTI`.
 */
(function () {
"use strict";
const M = window.MEDUZA;
const RC = window.MEDUZA_REPCALC;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const API = "/api/reparti";
const SEP = " › ";
const NC = "Non classificato";
const MESE_GG = 365 / 12;
const FINESTRA_PRIMA = 45, FINESTRA_DOPO = 3;          // giorni fra consegna e fattura: la merce arriva prima della fattura
const el = id => document.getElementById(id);
/* la merce: cio' che un reparto ordina. Il resto (utenze, servizi, partite finanziarie…) e' fuori dal calcolo */
const inPerimetro = m => M.MACRO_BENCH.has(M.famMacro(m)) || m === M.MACRO_NC;
const BASE = [["🍕", "Pizzeria"], ["🔥", "Braceria"], ["🍳", "Cucina"], ["🍹", "Drink"]];
/* La lista da cui si sceglie con cosa confrontare (e su cosa si basa il budget automatico) */
const CONF = [["prec", "Periodo immediatamente precedente"], ["anno", "Stesso periodo dell’anno precedente"], ["prev", "Previsione dal passato (algoritmo)"]];
const K_CONF = "meduza.reparti.confronto";
const FONTI = { lista: "lista della spesa", consegna: "consegne confermate", ordine: "ordini", articolo: "scelta a mano sul prodotto", ordinato: "centro che lo ordina", appreso: "abitudine appresa dalle consegne",
  gruppo: "regole di categoria", sottocategoria: "regole di categoria", categoria: "regole di categoria", nd: "non ripartito" };

const itn = n => String(n).replace(".", ",");
const numDa = s => {
  const t = String(s == null ? "" : s).trim().replace(/\s/g, "").replace(",", ".").replace(/^[−–]/, "-");
  return t === "" || !/^-?\d+(\.\d+)?$/.test(t) ? NaN : Number(t);
};
const leggiConf = () => { try { const v = localStorage.getItem(K_CONF); return CONF.some(c => c[0] === v) ? v : "prec"; } catch (e) { return "prec"; } };

/* ------------------------------------------------------------------ stato */
const S = {
  srv: { dati: null, errore: null, caricando: false, quando: 0 },
  ver: 0,
  calc: null, serie: null, serieVer: -1,
  ui: { aperte: new Set(["nr"]), regola: null, budget: null, msg: null, occupato: false, conf: leggiConf() },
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
  if (R.richiesta) return R.richiesta;
  if (R.caricando || (!forza && R.dati && Date.now() - R.quando < 60000)) return Promise.resolve();
  /* D-230: se il server risponde le stesse cose di prima non si ridisegna niente (una finestra aperta o uno scroll non vengono toccati
     dalla modifica di un collega che riguarda altro). Un errore, prima o dopo, ridisegna sempre. */
  const eraErrore = !!R.errore;
  let uguale = false;
  R.caricando = true; R.errore = null;
  let p;
  try { p = api("GET"); } catch (e) { p = Promise.reject(e); }
  R.richiesta = p.then(j => {
    const f = JSON.stringify(j);
    R.quando = Date.now();
    if (R.dati && f === R.firma) { uguale = true; return; }
    applica(j); R.firma = f;
  })
    .catch(e => { R.errore = (e && e.message) || String(e); })
    .finally(() => { R.caricando = false; R.richiesta = null; })
    .then(() => { if (!(uguale && !eraErrore && !R.errore)) ripaint(); });
  return R.richiesta;
}
/* I flussi (consegne e ordini) per prodotto: Map(chiave del prodotto → [{d, rep, q, oid}]), gia' in ordine di data. */
function indiceFlusso(righe) {
  const m = new Map();
  for (const [d, f, desc, rep, q, oid, um, num, anno] of righe || []) {
    const k = M.urChiave(desc, f);
    let a = m.get(k);
    if (!a) m.set(k, a = []);
    a.push({ d, rep, q, oid, f, desc, um: um || "", num: num == null ? null : num, anno: anno == null ? null : anno });
  }
  return m;
}
/* La lista della spesa per prodotto: Map(chiave → [[centro, %]…]). Le quantita' di ogni centro diventano la sua quota
   (1 kg in pizzeria + 1 kg in cucina = 50% e 50%). Cambia a ogni riga aggiunta o tolta dalla lista, quindi e' sempre aggiornata. */
function indiceLista(righe) {
  const q = new Map();
  for (const [f, desc, rep, qta] of righe || []) {
    const k = M.urChiave(desc, f);
    const x = q.get(k) || {};
    x[rep] = (x[rep] || 0) + qta;
    q.set(k, x);
  }
  const m = new Map();
  for (const [k, x] of q) { const v = RC.quoteDaQuantita(x, 0); if (v) m.set(k, v); }
  return m;
}
/* IL CENTRO CHE ORDINA (D-240): per ogni prodotto, in quali centri e in che quantita' e' stato ordinato. Tutti gli ordini che il server manda (gli ultimi 800
   giorni, anche quelli ancora aperti o chiusi con mancanze: l'ordine e' l'intenzione, e l'intenzione basta a dire a quale centro appartiene il prodotto).
   Map(chiave del prodotto → { quote: [[centro, %]…], n: quanti ordini }). Le quantita' di unita' diverse non si confrontano (10 KG e 2 CT): si somma
   solo nell'unita' piu' usata dal prodotto, come fa il resto della pagina. Un centro che ha ordinato meno di 1% resta fuori (rumore). */
function indiceOrdinato(righe) {
  const per = new Map();
  for (const [, f, desc, rep, q, oid, um] of righe || []) {
    const k = M.urChiave(desc, f);
    let p = per.get(k);
    if (!p) per.set(k, p = { u: new Map(), ord: new Set() });
    const u = String(um || "").toUpperCase();
    let a = p.u.get(u);
    if (!a) p.u.set(u, a = { n: 0, q: {} });
    a.n++; a.q[rep] = (a.q[rep] || 0) + q;
    p.ord.add(oid);
  }
  const m = new Map();
  for (const [k, p] of per) {
    const u = [...p.u.values()].sort((a, b) => b.n - a.n)[0];
    const v = u && RC.quoteDaQuantita(u.q, 1);
    if (v) m.set(k, { quote: v, n: p.ord.size });
  }
  return m;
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
    schema_ok: j.schema_ok !== false, puoMod: j.puo_modificare !== false, reparti,
    perId: new Map(reparti.map(r => [r.id, r])), regole, artic, budget, nArtic: grezzo.size,
    esclusi: new Set((j.articoli_esclusi || []).map(([d, f]) => M.urChiave(d, f))),
    // Il POST non rilegge i flussi: non azzerarli al salvataggio di un'assegnazione.
    cons: j.consegne ? indiceFlusso(j.consegne) : S.srv.dati?.cons || new Map(),
    ord: j.ordini ? indiceFlusso(j.ordini) : S.srv.dati?.ord || new Map(), appr: new Map(),
    lista: j.lista ? indiceLista(j.lista) : S.srv.dati?.lista || new Map(),
    ordinato: j.ordini ? indiceOrdinato(j.ordini) : S.srv.dati?.ordinato || new Map(),
  };
  S.ver++;
  S.calc = calcola();
}
function posta(corpo) {
  return api("POST", corpo).then(j => { applica(j); S.srv.firma = null; S.srv.quando = Date.now(); return j; });
}
const repAttivi = () => (S.srv.dati ? S.srv.dati.reparti.filter(r => r.attivo) : []);

/* ------------------------------------------------------------------ la divisione di una riga */
/* Le quote che vengono dai flussi (consegne o ordini) di quel prodotto nei giorni intorno alla fattura. */
function dalFlusso(arr, data) {
  if (!arr || !data) return null;
  const da = RC.sommaGg(data, -FINESTRA_PRIMA), a = RC.sommaGg(data, FINESTRA_DOPO);
  let q = null;
  for (const x of arr) {
    if (x.d < da) continue;
    if (x.d > a) break;
    (q || (q = {}))[x.rep] = (q[x.rep] || 0) + x.q;
  }
  return q ? RC.quoteDaQuantita(q, 0.5) : null;
}
/* L'abitudine di un prodotto: la media delle sue ultime consegne (una per ordine). Cache per versione dello stato. */
function appreso(I, k) {
  if (!I.cons.has(k)) return null;
  let v = I.appr.get(k);
  if (v === undefined) {
    const per = new Map();
    for (const x of I.cons.get(k)) {
      let c = per.get(x.oid);
      if (!c) per.set(x.oid, c = { data: x.d, q: {} });
      if (x.d > c.data) c.data = x.d;
      c.q[x.rep] = (c.q[x.rep] || 0) + x.q;
    }
    v = RC.apprendiQuote([...per.values()], 3, 8) || false;
    I.appr.set(k, v);
  }
  return v || null;
}
/* La regola di voce (gruppo > sottocategoria > categoria) di una riga, o null */
function dallaRegola(r, I) {
  if (!I.regole.size) return null;
  const c = r.categoria || NC, s = r.sottocategoria, g = r.gruppo;
  let v, x;
  if (g != null && s && (x = I.regole.get(v = c + SEP + s + SEP + g))) return { q: x.q, f: "gruppo", v };
  if (s && (x = I.regole.get(v = c + SEP + s))) return { q: x.q, f: "sottocategoria", v };
  if ((x = I.regole.get(v = c))) return { q: x.q, f: "categoria", v };
  return null;
}
const chiaveRiga = r => (r._rk !== undefined ? r._rk : (r._rk = M.urChiave(r.descrizione || r.prodotto, r.fornitore)));
/* { q: [[reparto, %]…], f: da dove viene, v: la voce che l'ha decisa } oppure null (= non ripartita) */
function quoteDi(r, I) {
  const k = chiaveRiga(r);
  if (I.esclusi?.has(k)) return null;
  const manuale = I.artic.get(k);
  if (manuale) return { q: manuale.q, f: "articolo", v: null };
  /* il prodotto e' nella lista della spesa adesso: la divisione e' quella delle quantita' scritte nella lista (live) */
  const li = I.lista && I.lista.get(k);
  if (li) return { q: li, f: "lista", v: null };
  if (I.cons.size || I.ord.size) {
    const c = dalFlusso(I.cons.get(k), r.data);
    if (c) return { q: c, f: "consegna", v: null };
    const o = dalFlusso(I.ord.get(k), r.data);
    if (o) return { q: o, f: "ordine", v: null };
  }
  /* D-240 (Walter, 13/11, punto 18): «se viene ordinata la farina da un centro di costo lo stesso articolo si posiziona automaticamente in quel centro». Gli
     ordini ricordano il centro anche quando la fattura arriva mesi dopo (i flussi di sopra guardano solo i giorni intorno alla fattura): il prodotto va nei
     centri che lo hanno ordinato, in proporzione alle quantita'. Una scelta a mano sul prodotto vince sempre (sta sopra). */
  const od = I.ordinato && I.ordinato.get(k);
  if (od) return { q: od.quote, f: "ordinato", v: null, n: od.n };
  if (I.cons.size) {
    const p = appreso(I, k);
    if (p) return { q: p.quote, f: "appreso", v: null, n: p.n };
  }
  return dallaRegola(r, I);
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
  const out = { tot: 0, fuori: 0, nodi: new Map(), fonti: {} };
  for (const r of M.righeIn(w)) {
    const t = Number(r.totale) || 0;
    if (!inPerimetro(M.macroDiCat(r.categoria))) { out.fuori += t; continue; }
    out.tot += t;
    const c = r.categoria || NC, s = r.sottocategoria || "—", g = r.gruppo == null ? null : r.gruppo;
    const d = quoteDi(r, I);
    const dove = id => { let n = out.nodi.get(id); if (!n) out.nodi.set(id, n = nodoNuovo()); return n; };
    const f = FONTI[d ? d.f : "nd"];
    out.fonti[f] = (out.fonti[f] || 0) + t;
    if (!d) { aggiungi(dove(0), c, s, g, t); continue; }
    for (const [id, q] of d.q) aggiungi(dove(id), c, s, g, t * q / 100);
  }
  return out;
}
/* Lo stesso arco di date, un anno prima (come Fatture, D-174): si sposta il calendario, un 29/02 diventa 28/02. */
function annoPrima(w) {
  const prima = s => {
    const y = +s.slice(0, 4) - 1, m = +s.slice(5, 7), g = +s.slice(8, 10);
    const ult = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return String(y).padStart(4, "0") + "-" + s.slice(5, 7) + "-" + String(Math.min(g, ult)).padStart(2, "0");
  };
  return { from: prima(w.from), to: prima(w.to) };
}
function calcola() {
  const d = S.srv.dati;
  if (!d || !d.schema_ok) return null;
  const w = M.range(0), tipo = S.ui.conf;
  let wp = null, parziale = false, nome = "", base = "";
  if (tipo === "prec") {
    const p = M.range(1);
    /* "Tutto" non ha un precedente: range() lo dichiara con 0 giorni */
    if (p.gg > 0 && p.from <= p.to && p.from !== "9999-12-31") { wp = p; parziale = p.gg < w.gg; }
    nome = M.nomePrec();
    base = "la spesa " + nome.replace(/^ai /, "dei ").replace(/^al /, "del ").replace(/^allo /, "dello ");
  } else if (tipo === "anno") {
    const a = annoPrima(w);
    if (a.to >= M.LIMITI.da) {
      parziale = a.from < M.LIMITI.da;
      wp = { from: parziale ? M.LIMITI.da : a.from, to: a.to };
      wp.gg = RC.diffGg(wp.from, wp.to) + 1;
    }
    nome = "allo stesso periodo dell’anno precedente";
    base = "la spesa dello stesso periodo dell’anno precedente";
  } else {
    nome = "alla previsione";
    base = "la previsione dal passato";
  }
  S.calc = { w, tipo, nome, base, wp, parziale, cur: null, prec: null };
  S.calc.cur = aggrega(w, d);
  S.calc.prec = wp ? aggrega(wp, d) : null;
  return S.calc;
}

/* ------------------------------------------------------------------ riferimento, previsione, budget */
/* Le serie mensili di ogni centro e di ogni sua voce, per la previsione: Map(reparto → Map(percorso → {AAAA-MM: €})). */
function serie() {
  if (S.serie && S.serieVer === S.ver) return S.serie;
  const out = new Map(), I = S.srv.dati;
  const add = (rep, path, ym, t) => {
    let m = out.get(rep);
    if (!m) out.set(rep, m = new Map());
    let s = m.get(path);
    if (!s) m.set(path, s = {});
    s[ym] = (s[ym] || 0) + t;
  };
  for (const r of M.righeIn({ from: M.LIMITI.da, to: M.LIMITI.a })) {
    if (!inPerimetro(M.macroDiCat(r.categoria))) continue;
    const t = Number(r.totale) || 0, ym = r.data.slice(0, 7);
    const c = r.categoria || NC, s = r.sottocategoria || "—", g = r.gruppo == null ? null : r.gruppo;
    const d = quoteDi(r, I);
    for (const [id, q] of (d ? d.q : [[0, 100]])) {
      const x = t * q / 100;
      add(id, "", ym, x); add(id, c, ym, x); add(id, c + SEP + s, ym, x);
      if (g != null) add(id, c + SEP + s + SEP + g, ym, x);
    }
  }
  S.serie = out; S.serieVer = S.ver;
  return out;
}
const serieDi = (rep, path) => { const m = serie().get(rep); return (m && m.get(path.join(SEP))) || {}; };
const previsione = (rep, path, da, a) => RC.previsioneSpesa(serieDi(rep, path), da, a, M.LIMITI.da, M.LIMITI.a);
/* Il valore con cui si confronta un nodo: null = non c'e' (nessun periodo prima, nessuna storia), 0 = c'era il periodo ma la voce no */
function rif(rep, path) {
  const C = S.calc;
  if (C.tipo === "prev") {
    if (!previsione(rep, [], C.w.from, C.w.to)) return null;
    const p = path.length ? previsione(rep, path, C.w.from, C.w.to) : previsione(rep, [], C.w.from, C.w.to);
    return p ? p.v : 0;
  }
  if (!C.prec) return null;
  let n = C.prec.nodi.get(rep);
  if (!n) return 0;
  for (const pz of path) { n = n.k.get(pz); if (!n) return 0; }
  return n.t;
}
/* Il budget di una voce nel periodo: { v: euro | null (n/d), man: scritto a mano, modo, valore }. `totBud` = il budget di tutto
   il centro (serve alla quota). */
function budgetDi(id, liv, voce, rifV, totBud) {
  const m = S.srv.dati.budget.get(id + "|" + liv + "|" + voce);
  const gg = S.calc.w.gg;
  if (m) {
    if (m.modo === "euro") return { v: m.valore * gg / MESE_GG, man: true, modo: m.modo, valore: m.valore };
    if (m.modo === "quota_pct") return { v: totBud == null ? null : totBud * m.valore / 100, man: true, modo: m.modo, valore: m.valore };
    return { v: rifV == null ? null : rifV * (1 + m.valore / 100), man: true, modo: m.modo, valore: m.valore };
  }
  return { v: rifV == null ? null : rifV, man: false };
}
const budgetCentro = id => budgetDi(id, "totale", "", rif(id, []), null);
/* oltre il budget = rosso (▲), vicino = ambra (⚠), dentro = verde (✓): sempre col simbolo, mai solo il colore */
function statoBudget(spesa, bud) {
  if (bud == null || !(bud > 0.005)) return { pct: null, cls: "fl", sym: "", txt: "n/d" };
  const pct = spesa / bud * 100;
  if (pct > 100.0001) return { pct, cls: "dn", sym: "▲", txt: "oltre il budget" };
  if (pct >= 90) return { pct, cls: "wr", sym: "⚠", txt: "vicino al limite" };
  return { pct, cls: "up", sym: "✓", txt: "nel budget" };
}
const eur0 = v => M.eur(v, 0);
const testoBudgetMano = b => b.modo === "euro" ? itn(b.valore) + " € al mese" : b.modo === "quota_pct" ? itn(b.valore) + "% del budget del centro"
  : (b.valore > 0 ? "+" : "") + itn(b.valore) + "% sul confronto";

/* ------------------------------------------------------------------ editor delle quote (pagina e scheda articolo) */
/* `model.quote`: Map(reparto → testo della percentuale). Il modello e' lo stato dell'editor: si ridisegna da lui. */
const nuovoModello = (quote, manuale = false) => ({ quote: new Map(quote || []), manuale });
function quoteDaRegola(q) { return (q || []).map(([id, p]) => [id, itn(p)]); }
function uguali(model) {
  const ids = [...model.quote.keys()], n = ids.length;
  if (!n) return;
  const parti = RC.dividiProporzionale(100, ids.map(() => 1), 2);
  ids.forEach((id, i) => model.quote.set(id, itn(parti[i])));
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
  if (!att.length) return "<div class='sm'>Nessun centro attivo: creane uno in «Centri di costo» (menu).</div>";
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
    if (!model.manuale) uguali(model);
    rifai();
    w.querySelector(`[data-rp-qc='${id}']`)?.focus();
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
    + "<div class='sh'>Centri di costo<span class='mod'>spesa, budget e previsione per reparto</span></div>"
    + "<div class='sd'>A quale reparto va ogni acquisto. La divisione si dà per categoria («la carne va alla braceria»), per "
    + "singolo prodotto dalla sua scheda in Articoli, oppure la dicono gli ordini e le consegne; quello che nessuno ha diviso resta "
    + "«non ripartito» e si vede.</div>"
    + "<div id='rp-body'></div></div>";
  return { html: h, after: function () {
    const root = el("rp-root");
    if (!root) return;
    aggancia(root);
    S.calc = calcola();
    dipingi();
    carica(false);
    /* gli ordini inviati in cima ai centri (12/11): si leggono qui e la pagina si ridisegna quando cambiano (invio, consegna, rilettura) */
    const O = window.MEDUZA_ORDINI;
    if (O && O.carica) { if (!S.agganciatoOrdini && O.osserva) { S.agganciatoOrdini = true; O.osserva(() => { if (el("rp-body")) dipingi(); else S.agganciatoOrdini = false; return !!el("rp-body"); }); } O.carica(false); }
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
    return "<div class='card' style='padding:18px'><b>I centri di costo non sono ancora attivi su questo database.</b><br>"
      + "<span class='fl'>Manca lo schema delle tabelle: lo applica il server (Pi) con «sync.js --schema». Finché non c'è, nessuna divisione si può salvare.</span></div>";
  if (!d.reparti.length) return msgHtml() + vuoto(d);
  const C = S.calc;
  return msgHtml() + perimetro(C) + tessere(C, d) + divisione(C, d) + fontiHtml(C) + (C.cur.nodi.has(0) ? nonRipartito(C, d) : "")
    + d.reparti.map(r => cardReparto(C, d, r)).join("") + previsioneHtml(C, d) + regoleHtml(d) + gestioneHtml(d);
}
function vuoto(d) {
  return "<div class='card rp-vuoto'><b>Nessun centro ancora.</b> Un centro è un reparto del locale con le sue spese e il suo budget "
    + "(pizzeria, braceria, cucina, drink…). "
    + "<div style='margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center'>"
    + "<button type='button' class='btn' data-rp-a='crea-base'" + (S.ui.occupato ? " disabled" : "") + ">Crea " + BASE.map(b => b[1]).join(", ").replace(/, ([^,]*)$/, " e $1") + "</button>"
    + "<span class='fl'>oppure aggiungi i tuoi sotto</span></div>" + gestioneHtml(d, true) + "</div>";
}

/* ---- il perimetro, il periodo e con cosa si confronta */
function perimetro(C) {
  const sel = "<label class='rp-conf'><span>Confronta e calcola il budget con</span><select data-rp-conf aria-label='Con cosa confrontare'>"
    + CONF.map(([k, t]) => "<option value='" + k + "'" + (k === C.tipo ? " selected" : "") + ">" + esc(t) + "</option>").join("") + "</select></label>";
  let nota = "";
  if (C.tipo === "prev") nota = "<div class='rp-per fl'>La previsione usa solo i mesi interi prima di questo periodo: lo stesso mese dell’anno prima, corretto dall’andamento recente, "
    + "oppure la media dei mesi vicini. Dove non c’è abbastanza storia dice «n/d». È una stima dagli acquisti, non dai consumi.</div>";
  else if (!C.wp) nota = "<div class='rp-per fl'>Con questo periodo non c'è un confronto (" + (C.tipo === "anno" ? "un anno prima i dati non ci sono" : "non c'è un periodo precedente")
    + "): il budget automatico e i confronti sono «n/d».</div>";
  else if (C.parziale) nota = "<div class='rp-per fl'>⚠ Il confronto ha dati solo per " + M.num(C.wp.gg) + " giorni su " + M.num(C.w.gg) + ": il budget automatico è parziale.</div>";
  return "<div class='rp-per'>Dal <b>" + esc(M.dIT(C.w.from)) + "</b> al <b>" + esc(M.dIT(C.w.to)) + "</b> · acquisti di merce <b>" + eur0(C.cur.tot)
    + "</b> (cibo, bevande, attrezzature e materiali). Fuori dal calcolo: utenze, manutenzioni, servizi e partite finanziarie, " + eur0(C.cur.fuori) + ".</div>"
    + sel + nota;
}

/* ---- le tessere: un riquadro per centro */
function deltaHtml(cur, prev) {
  if (prev == null) return "<span class='fl'>confronto n/d</span>";
  if (Math.abs(prev) < 0.005) return "<span class='fl'>prima: 0 €</span>";
  const diff = cur - prev, p = diff / Math.abs(prev) * 100;
  if (Math.abs(diff) < 0.005) return "<span class='fl'>· invariato</span>";
  return "<span class='" + (diff > 0 ? "dn" : "up") + "'>" + (diff > 0 ? "▲ +" : "▼ −") + M.num(Math.abs(p), 1) + "%</span> <span class='fl'>rispetto " + esc(S.calc.nome) + "</span>";
}
function barraBudget(st) {
  if (st.pct == null) return "";
  return "<div class='rp-bb' role='img' aria-label='Budget usato al " + Math.round(st.pct) + "%'><i class='" + st.cls + "' style='width:" + Math.min(100, st.pct).toFixed(1) + "%'></i></div>";
}
const visibili = (C, d) => d.reparti.filter(r => r.attivo || (C.cur.nodi.get(r.id) && Math.abs(C.cur.nodi.get(r.id).t) > 0.005));
function tessere(C, d) {
  const tile = r => {
    const n = C.cur.nodi.get(r.id) || nodoNuovo(), p = rif(r.id, []);
    const b = budgetCentro(r.id), st = statoBudget(n.t, b.v);
    return "<div class='card rp-k' style='--rp:var(--rp-" + r.colore + ")'>"
      + "<div class='lab'><i class='rp-dot'></i>" + esc((r.emoji ? r.emoji + " " : "") + r.nome) + (r.attivo ? "" : " <span class='pill m'>archiviato</span>") + "</div>"
      + "<b>" + eur0(n.t) + "</b><div class='dl'>" + deltaHtml(n.t, p) + "</div>"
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

/* ---- da dove viene la divisione: quanto e' certo cio' che si vede */
function fontiHtml(C) {
  const ordine = ["consegne confermate", "ordini", "scelta a mano sul prodotto", "centro che lo ordina", "abitudine appresa dalle consegne", "regole di categoria", "non ripartito"];
  const voci = ordine.filter(k => (C.cur.fonti[k] || 0) > 0.005);
  if (!voci.length || !(C.cur.tot > 0)) return "";
  return "<details class='card rp-fonti' data-rp-k='fonti'" + (S.ui.aperte.has("fonti") ? " open" : "") + "><summary><b>Quanto è sicura la divisione</b> <span class='fl'>"
    + M.num((C.cur.fonti["consegne confermate"] || 0) / C.cur.tot * 100, 0) + "% da consegne confermate</span></summary>"
    + "<div class='sd' style='margin:6px 0 8px'>Dal più sicuro al più debole. Una consegna confermata è un fatto; una regola di categoria è un’ipotesi.</div>"
    + voci.map(k => "<div class='rp-rr'><span class='rp-n'>" + esc(k) + "</span><span class='num'><b>" + M.num(C.cur.fonti[k] / C.cur.tot * 100, 1) + "%</b> <span class='fl'>" + eur0(C.cur.fonti[k]) + "</span></span></div>").join("")
    + "</details>";
}

/* ---- il non ripartito */
function nonRipartito(C, d) {
  const n = C.cur.nodi.get(0), pct = C.cur.tot > 0 ? n.t / C.cur.tot * 100 : null;
  const cats = [...n.k.entries()].sort((a, b) => b[1].t - a[1].t);
  const dividi = (liv, voce) => "<button type='button' class='btn pv-mini' data-rp-a='dividi' data-l='" + liv + "' data-v='" + escA(voce) + "'>Dividi…</button>";
  const righe = cats.map(([c, cn]) => {
    const subs = [...cn.k.entries()].sort((a, b) => b[1].t - a[1].t);
    return "<details class='rp-det' data-rp-k='nr:" + escA(c) + "'" + (S.ui.aperte.has("nr:" + c) ? " open" : "") + ">"
      + "<summary class='rp-r rp-r3'><span class='rp-n'><span class='rp-chev'>▸</span>" + esc(c) + "</span><span class='num'>" + eur0(cn.t) + "</span>" + dividi("categoria", c) + "</summary>"
      + subs.map(([s, sn]) => "<div class='rp-r rp-r3' style='--rp-pr:1'><span class='rp-n'><span class='rp-chev'></span>" + esc(s) + "</span><span class='num'>" + eur0(sn.t) + "</span>"
        + (s === "—" ? "<span></span>" : dividi("sottocategoria", c + SEP + s)) + "</div>").join("") + "</details>";
  }).join("");
  return "<details class='card rp-nr' data-rp-k='nr'" + (S.ui.aperte.has("nr") ? " open" : "") + "><summary><b>Non ripartito</b> · " + eur0(n.t)
    + (pct == null ? "" : " (" + M.num(pct, 1) + "% della spesa)") + "</summary>"
    + "<div class='sd' style='margin:6px 0 8px'>Spesa che nessun centro ha ancora: manca una regola per la categoria, una scelta sul prodotto o una consegna. "
    + "«Dividi…» dà una regola a quella voce (vale per tutti i suoi prodotti, anche quelli che arriveranno).</div>"
    + "<div class='rp-rh rp-r3'><span>Voce</span><span class='num'>Speso</span><span></span></div>" + righe + "</details>";
}

/* ---- la card di un centro: l'albero con il budget */
function cardReparto(C, d, r) {
  const n = C.cur.nodi.get(r.id) || nodoNuovo();
  if (!r.attivo && Math.abs(n.t) < 0.005) return "";
  const b = budgetCentro(r.id), st = statoBudget(n.t, b.v);
  const k = "rep:" + r.id;
  const ed = S.ui.budget && S.ui.budget.id === r.id ? editorBudget(C, d, r) : "";
  const cats = [...n.k.entries()].sort((a, b2) => b2[1].t - a[1].t);
  const tot = rigaBudget(d, r, "totale", "", "Tutto il centro", n.t, rif(r.id, []), null, -1, false, true);
  const inv = inviatiHtml(r);
  return "<details class='card rp-rep" + (inv ? " rp-inv" : "") + "' data-rp-k='" + k + "'" + (S.ui.aperte.has(k) || ed ? " open" : "") + " style='--rp:var(--rp-" + r.colore + ")'>"
    + "<summary><i class='rp-dot'></i><b>" + esc((r.emoji ? r.emoji + " " : "") + r.nome) + "</b> · " + eur0(n.t)
    + (st.pct == null ? "" : " · <span class='" + st.cls + "'>" + st.sym + " " + Math.round(st.pct) + "% del budget</span>")
    + (r.attivo ? "" : " <span class='pill m'>archiviato</span>") + "</summary>"
    + inv + ed
    + "<div class='rp-rh rp-r5'><span>Voce</span><span class='num'>Speso</span><span class='num'>Budget</span><span class='num'>Usato</span><span></span></div>"
    + tot
    + (cats.length ? cats.map(([c, cn]) => ramo(d, r, cn, "categoria", [c], 0, b.v)).join("")
      : "<div class='sd' style='margin:8px 2px'>Nessuna spesa assegnata a questo centro nel periodo.</div>")
    + arrivatoHtml(C, d, r) + "</details>";
}
/* GLI ORDINI INVIATI (Walter, 12/11: «quando invio l'ordine deve diventare verde, nel centro di costo»; «data di invio ordine, in alto su ogni riquadro del centro, con
   id-ordine e valore»). Per ogni ordine inviato che aspetta ancora la merce e ha righe di questo centro: una riga verde con id, fornitore, DATA DI INVIO e valore (le righe
   del centro, ultimo prezzo di fattura; se l'ordine tocca piu' centri, il totale resta fra parentesi). Quando la merce e' arrivata tutta la riga sparisce e resta in «Merce arrivata». */
function inviatiHtml(r) {
  const O = window.MEDUZA_ORDINI;
  const lista = O && O.inviatiDiCentro ? O.inviatiDiCentro(r.id) : [];
  if (!lista.length) return "";
  return "<div class='rp-ordv' role='status' aria-label='Ordini inviati a questo centro'>" + lista.map(x => {
    const v = x.valore, valore = v.ok ? "<b class='rp-ordv-v' title='Righe di questo centro: quantità × ultimo prezzo di fattura'>" + eur2(v.tot) + "</b>"
      + (x.centri > 1 && x.totale.ok ? " <span class='fl' title='Valore dell’intero ordine, tutti i centri'>(ordine " + eur2(x.totale.tot) + ")</span>" : "")
      + (v.senza ? " <span class='fl'>+ " + v.senza + " senza prezzo</span>" : "") : "";
    return "<div class='rp-ordv-r'><span class='rp-ordv-i' aria-hidden='true'>✓</span><span class='rp-ordv-n'><b>" + esc(x.numero) + "</b> · " + esc(x.fornitore) + "</span>"
      + "<span class='pill g'>Inviato il " + esc(x.giorno ? M.dIT(x.giorno) : "—") + "</span>" + valore + "</div>";
  }).join("") + "</div>";
}
const eur2 = v => M.eur(v, 2);
/* LA MERCE ARRIVATA IN QUESTO CENTRO (Walter, 07/11: «cliccando nel centro vedere li' dentro quali sono gli ordini arrivati»). Le consegne registrate
   (spunta «arrivato» in Ordini) con la quantita' di QUESTO centro, nel periodo della barra in alto: per giorno, con l'ordine e il fornitore. Minimale:
   chiusa di partenza, una riga per prodotto. Cio' che e' stato ordinato e non e' ancora arrivato non c'e' qui: sta nella riga verde degli ordini inviati, in cima al centro, e in Ordini → In consegna. */
function arrivatoDi(d, r, w) {
  const per = new Map();
  for (const [k, arr] of d.cons) for (const x of arr) {
    if (x.rep !== r.id || x.d < w.from || x.d > w.to) continue;
    const g = per.get(x.d) || per.set(x.d, new Map()).get(x.d);
    const kk = x.oid + "|" + k;
    const y = g.get(kk) || g.set(kk, { desc: x.desc, f: x.f, um: x.um, q: 0, oid: x.oid, num: x.num, anno: x.anno }).get(kk);
    y.q += x.q;
  }
  return [...per.entries()].sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
}
function arrivatoHtml(C, d, r) {
  const k = "arr:" + r.id, giorni = arrivatoDi(d, r, C.w);
  const nProd = giorni.reduce((t, g) => t + g[1].size, 0), nOrd = new Set(giorni.flatMap(g => [...g[1].values()].map(y => y.oid))).size;
  const aperto = S.ui.aperte.has(k);
  return "<details class='rp-arr' data-rp-k='" + k + "'" + (aperto ? " open" : "") + "><summary><b>📦 Merce arrivata</b> <span class='fl'>"
    + (nProd ? nProd + (nProd === 1 ? " prodotto" : " prodotti") + " da " + nOrd + (nOrd === 1 ? " ordine" : " ordini") + " nel periodo" : "nessuna nel periodo") + "</span></summary>"
    + "<div data-rp-arrc>" + (aperto ? arrivatoCorpo(giorni) : "") + "</div></details>";
}
/* il corpo si disegna quando il riquadro e' aperto e si riempie QUI DENTRO (come la previsione): la pagina non si ridisegna all'apertura */
function arrivatoCorpo(giorni) {
  return (giorni.length
      ? giorni.map(([g, m]) => "<div class='rp-arr-g'><div class='rp-arr-d'>" + esc(M.dIT(g)) + "</div>"
        + [...m.values()].sort((a, b) => a.desc.localeCompare(b.desc, "it")).map(y => "<div class='rp-arr-r'><span class='rp-arr-ok' aria-hidden='true'>✓</span><span class='rp-arr-n'><b>"
          + esc(y.desc) + "</b> <span class='fl'>" + esc(y.f) + (y.num != null ? " · ordine n. " + y.num + "/" + y.anno : "") + "</span></span><span class='num'>" + itn(M.r2(y.q))
          + (y.um ? " " + esc(String(y.um).toLowerCase()) : "") + "</span></div>").join("") + "</div>").join("")
      : "<div class='sd' style='margin:6px 2px'>Nessuna merce registrata come arrivata per questo centro nel periodo scelto. Si verifica in <b>Ordini → In consegna</b>.</div>");
}
function ramo(d, r, cn, liv, path, prof, totBud) {
  const voce = path.join(SEP), nome = path[path.length - 1];
  const figli = [...cn.k.entries()].sort((a, b) => b[1].t - a[1].t);
  const sotto = liv === "categoria" ? "sottocategoria" : "gruppo";
  const riga = rigaBudget(d, r, liv, voce, nome, cn.t, rif(r.id, path), totBud, prof, figli.length > 0, false);
  if (!figli.length || liv === "gruppo") return riga;
  const k = "v:" + r.id + ":" + voce;
  return "<details class='rp-det' data-rp-k='" + escA(k) + "'" + (S.ui.aperte.has(k) ? " open" : "") + ">" + riga.replace(/^<div /, "<summary ").replace(/<\/div>$/, "</summary>")
    + figli.map(([nm, fn]) => ramo(d, r, fn, sotto, path.concat(nm), prof + 1, totBud)).join("") + "</details>";
}
function rigaBudget(d, r, liv, voce, nome, t, rifV, totBud, prof, haFigli, totale) {
  const b = budgetDi(r.id, liv, voce, rifV, totBud), st = statoBudget(t, b.v);
  /* automatico = il riferimento: se la voce non c'era, "0 €" sembrerebbe un budget scelto. Si dice com'e'. */
  const nuova = b.v != null && !b.man && b.v < 0.005 && t > 0.005;
  const cella = b.v == null ? "<span class='fl'>n/d</span>"
    : nuova ? "<span class='fl' title='Nel riferimento questa voce non aveva spesa, quindi il budget automatico non esiste. Scrivine uno a mano con la matita.'>voce nuova</span>"
    : eur0(b.v) + (b.man ? " <span class='pill bn-mano' title='" + escA(testoBudgetMano(b)) + "'>a mano</span>" : "");
  const usato = st.pct == null ? "<span class='fl'>n/d</span>" : "<span class='" + st.cls + "' title='" + escA(st.txt) + "'>" + st.sym + " " + Math.round(st.pct) + "%</span>";
  return "<div class='rp-r rp-r5" + (totale ? " rp-tot" : "") + "' style='--rp-pr:" + Math.max(0, prof) + "'>"
    + "<span class='rp-n'><span class='rp-chev'>" + (haFigli ? "▸" : "") + "</span>" + esc(nome) + "</span>"
    + "<span class='num'>" + eur0(t) + "</span><span class='num'>" + cella + "</span><span class='num'>" + usato + "</span>"
    + "<button type='button' class='rp-ed' data-rp-a='bud-apri' data-id='" + r.id + "' data-l='" + liv + "' data-v='" + escA(voce) + "' title='Imposta il budget di questa voce' aria-label='Imposta il budget di " + escA(nome) + "'>✎</button>"
    + "</div>";
}
/* l'editor del budget di una voce, in testa alla card del centro */
function editorBudget(C, d, r) {
  const B = S.ui.budget, voce = B.voce, path = voce ? voce.split(SEP) : [];
  const totB = budgetCentro(r.id).v;
  const b = budgetDi(r.id, B.liv, voce, rif(r.id, path), totB);
  const mensile = b.v == null ? null : b.v / (C.w.gg / MESE_GG);
  const quotaOk = B.liv !== "totale";
  if (B.modo === "quota_pct" && !quotaOk) B.modo = "euro";
  const radio = (v, t) => "<label><input type='radio' name='rp-bm' value='" + v + "'" + (B.modo === v ? " checked" : "") + "> " + t + "</label>";
  return "<div class='rp-edbox' data-rp-edbox><div><b>Budget · " + esc(r.nome) + (voce ? SEP + esc(voce) : " · tutto il centro") + "</b></div>"
    + "<div class='sm fl'>Ora: " + (b.v == null ? "n/d" : eur0(b.v) + (b.man ? " (scritto a mano: " + esc(testoBudgetMano(b)) + ")" : " (= " + esc(C.base) + ")")) + ". "
    + "Il budget di una voce è indipendente da quello delle voci sotto di lei.</div>"
    + "<div class='rp-edrow'>" + radio("euro", "Importo al mese") + radio("var_pct", "Variazione sul confronto")
    + (quotaOk ? radio("quota_pct", "Quota del budget del centro") : "") + "</div>"
    + "<div class='rp-edrow'><input type='text' inputmode='decimal' id='rp-bv' value='" + escA(B.val) + "' placeholder='" + escA(placeholderBudget(B.modo, mensile)) + "'> <span id='rp-bu'>" + unitaBudget(B.modo) + "</span></div>"
    + "<div class='rp-edrow'><button type='button' class='btn' data-rp-a='bud-salva'" + (S.ui.occupato ? " disabled" : "") + ">Salva</button>"
    + (b.man ? "<button type='button' class='btn' data-rp-a='bud-auto'>Torna automatico</button>" : "")
    + "<button type='button' class='btn' data-rp-a='bud-annulla'>Annulla</button><span class='sm' id='rp-bst'>" + esc(B.errore || "") + "</span></div></div>";
}
const unitaBudget = m => m === "euro" ? "€ al mese" : "%";
const placeholderBudget = (m, mensile) => m === "euro" ? (mensile == null ? "€ al mese" : "es. " + Math.round(mensile)) : m === "quota_pct" ? "es. 30" : "es. 5 oppure −10";
function voceNodo(radice, voce) {
  if (!radice) return null;
  if (voce === "") return radice;            // «tutto il centro»: la radice stessa
  let n = radice;
  for (const pz of voce.split(SEP)) { n = n && n.k.get(pz); if (!n) return null; }
  return n;
}

/* ---- la previsione del periodo che viene */
function previsioneHtml(C, d) {
  const w = C.w, da = RC.sommaGg(w.to, 1), a = RC.sommaGg(w.to, w.gg);
  const att = d.reparti.filter(r => r.attivo);
  if (!att.length) return "";
  const aperto = S.ui.aperte.has("previsione");
  return "<details class='card rp-prev' data-rp-k='previsione'" + (aperto ? " open" : "") + "><summary><b>Previsione per il periodo che viene</b> <span class='fl'>dal "
    + esc(M.dIT(da)) + " al " + esc(M.dIT(a)) + "</span></summary>"
    + "<div class='sd' style='margin:6px 0 8px'>Stima degli <b>acquisti</b> di ogni centro dal passato: non sono i consumi (per quelli serve la cassa) e dove la storia non basta dice «n/d» invece di inventare un numero.</div>"
    /* il corpo si calcola solo quando il blocco e' aperto (costa: scorre tutte le righe) e si riempie QUI DENTRO, senza ricreare il <details>:
       ridisegnarlo all'apertura lo faceva nascere gia' aperto, quindi un altro evento di apertura, un altro ridisegno, e cosi' via */
    + "<div data-rp-pvc>" + (aperto ? previsioneCorpo(C, d, da, a) : "") + "</div></details>";
}
function previsioneCorpo(C, d, da, a) {
  const att = d.reparti.filter(r => r.attivo);
  const METODO = { stagionale: "lo stesso periodo dell’anno prima, corretto dall’andamento recente", media: "la media pesata degli ultimi mesi", misto: "l’anno prima dove c’è, la media degli ultimi mesi per il resto" };
  let corpoH = "";
  {
    corpoH = att.map(r => {
      const p = previsione(r.id, [], da, a), n = C.cur.nodi.get(r.id) || nodoNuovo();
      if (!p) return "<div class='rp-rr'><span class='rp-n'><i class='rp-dot' style='--rp:var(--rp-" + r.colore + ")'></i>" + esc(r.nome) + "</span><span class='fl'>n/d: serve almeno un mese intero di storia di questo centro</span></div>";
      const top = [...n.k.entries()].sort((x, y) => y[1].t - x[1].t).slice(0, 5)
        .map(([c, cn]) => { const pc = previsione(r.id, [c], da, a); return "<tr><td>" + esc(c) + "</td><td class='num'>" + eur0(cn.t) + "</td><td class='num'>" + (pc ? eur0(pc.v) : "<span class='fl'>n/d</span>") + "</td></tr>"; }).join("");
      return "<div class='rp-pv'><div class='rp-rr'><span class='rp-n'><i class='rp-dot' style='--rp:var(--rp-" + r.colore + ")'></i>" + esc((r.emoji ? r.emoji + " " : "") + r.nome)
        + "</span><span class='num'><b>" + eur0(p.v) + "</b> <span class='fl'>previsti · ultimo periodo " + eur0(n.t) + " · " + deltaPrev(p.v, n.t) + "</span></span></div>"
        + "<div class='sm fl' style='margin:0 0 6px 16px'>Metodo: " + esc(METODO[p.metodo]) + " · su " + p.mesi + " mesi di storia"
        + (p.trend != null ? " · andamento recente ×" + itn(Math.round(p.trend * 100) / 100) : "") + "</div>"
        + (top ? "<table class='rp-tb'><thead><tr><th>Categoria</th><th class='num'>Ultimo periodo</th><th class='num'>Previsto</th></tr></thead><tbody>" + top + "</tbody></table>" : "") + "</div>";
    }).join("");
  }
  return corpoH;
}
function deltaPrev(prev, ultimo) {
  if (!(ultimo > 0.005)) return "ultimo periodo 0 €";
  const p = (prev - ultimo) / ultimo * 100;
  if (Math.abs(p) < 0.05) return "come prima";
  return (p > 0 ? "▲ +" : "▼ −") + M.num(Math.abs(p), 1) + "% sull’ultimo periodo";
}

/* ---- le regole di divisione per voce */
function regoleHtml(d) {
  const lista = [...d.regole.entries()].sort((a, b) => a[0].localeCompare(b[0], "it"));
  const R = S.ui.regola;
  return "<details class='card rp-reg' data-rp-k='regole'" + (S.ui.aperte.has("regole") || R ? " open" : "") + "><summary><b>Regole di divisione per categoria</b> <span class='fl'>" + lista.length + "</span></summary>"
    + "<div class='sd' style='margin:6px 0 8px'>«Tutta la categoria Carne va alla Braceria», «Farine: 70% Pizzeria, 30% Cucina». Valgono dove non c’è di meglio: "
    + "una consegna confermata, un ordine o una scelta sul prodotto (dalla sua scheda in Articoli) vincono sulla regola, e fra le regole la più specifica "
    + "(gruppo, poi sottocategoria, poi categoria).</div>"
    + (lista.length ? lista.map(([voce, x]) => "<div class='rp-rr'><span class='rp-n'>" + esc(voce) + " <span class='fl'>" + esc(x.liv) + "</span></span>"
      + "<span class='rp-rd'>" + x.q.map(([id, q]) => { const r = d.perId.get(id); return "<span><i class='rp-dot' style='--rp:var(--rp-" + (r ? r.colore : 0) + ")'></i>" + esc(r ? r.nome : "centro " + id) + " <b>" + itn(q) + "%</b></span>"; }).join("") + "</span>"
      + "<span class='rp-ra'><button type='button' class='btn pv-mini' data-rp-a='regola-edita' data-l='" + escA(x.liv) + "' data-v='" + escA(voce) + "' title='Modifica' aria-label='Modifica'>✏️</button>"
      + "<button type='button' class='btn pv-mini' data-rp-a='regola-togli' data-l='" + escA(x.liv) + "' data-v='" + escA(voce) + "'>Togli</button></span></div>").join("")
      : "<div class='fl' style='margin:4px 2px 8px'>Nessuna regola ancora.</div>")
    + (R ? editorRegola(d, R) : "<button type='button' class='btn' data-rp-a='regola-nuova' style='margin-top:8px'>+ Nuova regola</button>") + "</details>";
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
    if (!k) return;
    if (e.target.open) S.ui.aperte.add(k); else S.ui.aperte.delete(k);
    /* la previsione si riempie dentro il suo blocco, MAI ridisegnando la pagina: un ridisegno ricrea il <details> gia' aperto e
       fa ripartire questo stesso evento (il ciclo che bloccava i clic successivi) */
    if (/^arr:/.test(k) && e.target.open && S.srv.dati && S.calc) {
      const c = e.target.querySelector("[data-rp-arrc]"), r = S.srv.dati.perId.get(Number(k.slice(4)));
      if (c && r && !c.firstChild) c.innerHTML = arrivatoCorpo(arrivatoDi(S.srv.dati, r, S.calc.w));
    }
    if (k === "previsione" && e.target.open && S.srv.dati && S.calc) {
      const c = e.target.querySelector("[data-rp-pvc]");
      if (c && !c.firstChild) {
        const w = S.calc.w;
        c.innerHTML = previsioneCorpo(S.calc, S.srv.dati, RC.sommaGg(w.to, 1), RC.sommaGg(w.to, w.gg));
      }
    }
  }, true);
  root.addEventListener("input", e => { if (S.ui.regola && gestisciEditor(e, S.ui.regola.model, el("rp-body"))) return; });
  root.addEventListener("change", e => {
    const t = e.target;
    if (S.ui.regola && gestisciEditor(e, S.ui.regola.model, el("rp-body"))) return;
    if (t.matches && t.matches("[data-rp-conf]")) {
      S.ui.conf = t.value;
      try { localStorage.setItem(K_CONF, t.value); } catch (er) {}
      if (S.srv.dati) { S.calc = calcola(); dipingi(); }
      return;
    }
    if (t.matches && t.matches("[data-rp-r]") && S.ui.regola) {
      const R = S.ui.regola, f = t.dataset.rpR;
      if (f === "c") { R.c = t.value; R.s = ""; R.g = ""; } else if (f === "s") { R.s = t.value; R.g = ""; } else R.g = t.value;
      dipingi();
      return;
    }
    if (t.name === "rp-bm" && S.ui.budget) {
      S.ui.budget.modo = t.value;
      const u = el("rp-bu"); if (u) u.textContent = unitaBudget(t.value);
      const i = el("rp-bv"); if (i) i.placeholder = placeholderBudget(t.value, null);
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
    const C = S.calc, path = voce ? voce.split(SEP) : [];
    const bb = budgetDi(id, liv, voce, rif(id, path), budgetCentro(id).v);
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
      if (modo === "quota_pct" && (v < 0 || v > 100)) { B.errore = "La quota va da 0% a 100%."; return errore(el("rp-bst"), B.errore); }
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
const testoQuote = (q, d) => q.map(([id, p]) => esc((d.perId.get(id) || { nome: "centro " + id }).nome) + " " + itn(p) + "%").join(", ");
function infoArticolo(riga, d) {
  const k = chiaveRiga(riga);
  const manuale = d.artic.get(k) || null, regola = dallaRegola(riga, d);
  const ap = appreso(d, k), nc = d.cons.has(k) ? new Set(d.cons.get(k).map(x => x.oid)).size : 0;
  return { manuale, escluso: d.esclusi.has(k), regola, ap, nc, ordinato: (d.ordinato && d.ordinato.get(k)) || null };
}
function pannelloHtml() {
  return "<div class='sa-sp' data-rp hidden style='margin:10px 0;padding:10px 12px;border:1px solid var(--acc);border-radius:8px;background:var(--sa-k)'></div>";
}
function bottoneHtml() {
  return "<button type='button' class='sa-btn' data-rp-apri title='A quale centro di costo (pizzeria, braceria…) va la spesa di questo prodotto'>📊 Centri</button><span class='p sm' data-rp-msg></span>";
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
      const I = infoArticolo(riga, d), laLista = d.lista.get(chiaveRiga(riga)) || null;
      if (!model) model = nuovoModello(quoteDaRegola(I.escluso ? [] : I.manuale?.q), true);
      const righe = [];
      righe.push("<b>Assegnazione:</b> " + (I.escluso ? "Nessun centro" : I.manuale ? testoQuote(I.manuale.q, d) : "Automatica"));
      righe.push("<b>Lista della spesa:</b> " + (laLista ? testoQuote(laLista, d) : "<span class='fl'>il prodotto non è nella lista</span>"));
      righe.push("<b>Ordinato da:</b> " + (I.ordinato ? testoQuote(I.ordinato.quote, d) + " <span class='fl'>(" + I.ordinato.n + (I.ordinato.n === 1 ? " ordine" : " ordini") + "; vale da solo, senza regole)</span>" : "<span class='fl'>nessun centro lo ha ancora ordinato</span>"));
      righe.push("<b>Regola di categoria:</b> " + (I.regola ? esc(I.regola.v) + " → " + testoQuote(I.regola.q, d) : "nessuna"));
      righe.push("<b>Abitudine appresa:</b> " + (I.ap ? testoQuote(I.ap.quote, d) + " <span class='fl'>(su " + I.ap.n + " consegne)</span>"
        : I.nc ? "<span class='fl'>ancora poche consegne (" + I.nc + "): ne servono almeno 3</span>" : "<span class='fl'>nessuna consegna ancora</span>"));
      h = "<div style='font-size:13.5px;margin-bottom:6px'><b>Centri di costo</b></div>"
        + "<div class='rp-info'>" + righe.map(t => "<div>" + t + "</div>").join("") + "</div>"
        + "<div class='p sm' style='margin:4px 0 8px'>Una scelta manuale prevale sulle proposte automatiche. Se salvi senza centri, la spesa resta in «Non ripartito». Gli ordini e le consegne già registrati non cambiano.</div>"
        + (!d.puoMod ? "<div class='sm'>Assegnazione in sola lettura.</div>" : "<div class='ed-r'><div class='ed-c' data-rp-qwrap>" + editorHtml(model) + "</div>"
        + "<div class='ed-az'>"
        + "<button type='button' class='sa-btn on' data-rp-ok" + (occupato ? " disabled" : "") + ">Salva</button>"
        + "<button type='button' class='sa-btn' data-rp-nessuno" + (occupato ? " disabled" : "") + ">Nessun centro</button>"
        + "<button type='button' class='sa-btn' data-rp-no>Annulla</button>"
        + (I.manuale || I.escluso ? "<button type='button' class='sa-btn' data-rp-auto" + (occupato ? " disabled" : "") + ">Torna all'automatica</button>" : "")
        + "<span class='ed-st' role='status' data-rp-st>" + esc(errTxt) + "</span></div></div>")
        + "<div class='p sm' style='margin-top:6px'>Vale per le fatture di questo prodotto, anche quelle che arriveranno, per tutti i dispositivi.</div>";
    }
    box.innerHTML = h;
    return true;
  };
  S.osservatori.add(disegna);
  btn.onclick = function () {
    box.hidden = !box.hidden;
    if (!box.hidden) { model = null; errTxt = ""; carica(false); disegna(); }
  };
  const salva = (quote, fattoTxt, senza_centri = false) => {
    if (occupato || !S.srv.dati?.puoMod) return;
    if (!coppie.length) { errTxt = "⚠ nessuna fattura di questo prodotto nel periodo"; return disegna(); }
    occupato = true; errTxt = "salvo…"; disegna();
    posta({ azione: "articolo", articoli: coppie, quote, senza_centri }).then(() => {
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
    if (e.target.closest("[data-rp-nessuno]")) return salva([], "✓ prodotto senza centri", true);
    if (e.target.closest("[data-rp-ok]")) {
      const L = leggiModello(model);
      if (L.errore) { errTxt = "⚠ " + L.errore; return disegna(); }
      salva(L.quote, L.quote.length ? "✓ divisione salvata" : "✓ prodotto senza centri", !L.quote.length);
    }
  });
}

/* ------------------------------------------------------------------ la PROPOSTA di budget degli ordini (03/11)
   Per un centro e un mese: la spesa FATTURATA dello stesso mese dell'anno prima (la parte di quel centro, con la divisione di sempre),
   corretta dal trend delle vendite: le vendite del MESE PRIMA di quello scelto contro lo stesso mese un anno prima (Walter, 03/11: «fai solo
   1 mese prima»), tenuto fra 0,5 e 2. Dove le vendite non ci sono (o un termine e' zero) il trend non si applica e lo dice. Mai un numero senza il suo metodo. */
const ultimoDelMese = ym => ym + "-" + String(RC.ggMese(ym)).padStart(2, "0");
function trendVendite(mese) {
  if (!M.haRicavi) return null;
  const ym = RC.ymPiu(mese, -1), ymP = RC.ymPiu(ym, -12);
  if (ultimoDelMese(ym) > M.LIMITI.a || ymP + "-01" < M.LIMITI.da) return null;
  const somma = m => M.ricaviIn({ from: m + "-01", to: ultimoDelMese(m) }).reduce((t, x) => t + (Number(x.imponibile) || 0), 0);
  const a = somma(ym), b = somma(ymP);
  if (!(a > 0 && b > 0)) return null;
  return { v: Math.min(2, Math.max(0.5, a / b)), grezzo: a / b, mesi: 1, mese: ym, prec: ymP };
}
/* La spesa fatturata di un centro nel mese dell'anno prima: totale, e per prodotto (euro e quantita' per unita'). */
function spesaAnnoPrima(rep, mese) {
  const d = S.srv.dati, ymP = RC.ymPiu(mese, -12), da = ymP + "-01", a = ultimoDelMese(ymP);
  if (!d || a < M.LIMITI.da || da > M.LIMITI.a) return null;
  const out = { mese: ymP, tot: 0, prodotti: new Map() };
  for (const r of M.righeIn({ from: da, to: a })) {
    if (r.nc || !inPerimetro(M.macroDiCat(r.categoria))) continue;
    const q = quoteDi(r, d);
    const sh = q ? (q.q.find(x => x[0] === rep) || [0, 0])[1] : 0;
    if (!(sh > 0)) continue;
    const t = (Number(r.totale) || 0) * sh / 100;
    out.tot += t;
    const k = chiaveRiga(r);
    let p = out.prodotti.get(k);
    if (!p) out.prodotti.set(k, p = { k, descrizione: r.descrizione || r.prodotto, fornitore: r.fornitore, eur: 0, um: new Map() });
    p.eur += t;
    const u = M.umNorm(r.unita);
    p.um.set(u, (p.um.get(u) || 0) + (Number(r.qty) || 0) * sh / 100);
  }
  return out;
}
function propostaBudget(rep, mese) {
  const s = spesaAnnoPrima(rep, mese);
  if (!s) return { ok: false, motivo: "non ci sono fatture di " + mese.slice(5, 7) + "/" + (Number(mese.slice(0, 4)) - 1) + " nei dati" };
  if (!(s.tot > 0)) return { ok: false, motivo: "questo centro nel mese dell’anno prima non ha spesa fatturata", anno: s };
  const t = trendVendite(mese);
  const v = Math.round(s.tot * (t ? t.v : 1) * 100) / 100;
  return { ok: true, anno: s, trend: t, valore: v };
}
function propostaProdotto(rep, mese, descrizione, fornitore) {
  const s = spesaAnnoPrima(rep, mese);
  const p = s && s.prodotti.get(M.urChiave(descrizione, fornitore));
  if (!p) return null;
  const t = trendVendite(mese), f = t ? t.v : 1;
  const um = [...p.um.entries()].filter(([u]) => u !== M.UM_ND).sort((a, b) => b[1] - a[1])[0] || null;
  return { eur: p.eur, eurProposto: Math.round(p.eur * f * 100) / 100, um: um ? um[0] : null, qta: um ? um[1] : null, qtaProposta: um ? Math.round(um[1] * f * 100) / 100 : null, trend: t };
}

/* Assegna in blocco a dei centri tutti i prodotti scelti in Articoli (selezione multipla). `host` = il contenitore; `coppie` = [{descrizione, fornitore}].
   Disegna l'editor delle percentuali e salva con la stessa azione «articolo» del pannello della scheda (a blocchi). */
function assegnaGruppo(host, coppie, fatto) {
  if (!host || !coppie.length) return;
  let model = nuovoModello([], true), occupato = false, msg = "";
  const disegna = () => {
    const d = S.srv.dati;
    if (!d) { host.innerHTML = "<div class='sm'>Carico i centri…</div>"; return; }
    if (!d.schema_ok) { host.innerHTML = "<div class='sm'>Non ancora disponibile: manca lo schema dei centri sul database.</div>"; return; }
    host.innerHTML = "<div class='p sm' style='margin-bottom:6px'>Divisione per tutti i prodotti scelti (" + coppie.length + " voci di fattura). Senza centri selezionati i prodotti restano in «Non ripartito».</div>"
      + "<div class='ed-r'><div class='ed-c' data-rp-qwrap>" + editorHtml(model) + "</div><div class='ed-az'>"
      + "<button type='button' class='sa-btn on' data-rp-gok" + (occupato ? " disabled" : "") + ">Assegna</button>"
      + "<button type='button' class='sa-btn' data-rp-gauto" + (occupato ? " disabled" : "") + ">Torna all’automatica</button>"
      + "<span class='ed-st'>" + esc(msg) + "</span></div></div>"
      + "<div class='p sm' style='margin-top:6px'>La scelta manuale prevale sulle assegnazioni automatiche.</div>";
  };
  host.addEventListener("input", e => gestisciEditor(e, model, host));
  host.addEventListener("change", e => gestisciEditor(e, model, host));
  host.addEventListener("click", e => {
    if (gestisciEditor(e, model, host)) return;
    const automatica = !!e.target.closest("[data-rp-gauto]");
    if ((!automatica && !e.target.closest("[data-rp-gok]")) || occupato || !S.srv.dati?.puoMod) return;
    const L = automatica ? { quote: [] } : leggiModello(model);
    if (L.errore) { msg = "⚠ " + L.errore; return disegna(); }
    occupato = true; msg = "salvo…"; disegna();
    let da = 0;
    const passo = () => da >= coppie.length ? Promise.resolve()
      : posta({ azione: "articolo", articoli: coppie.slice(da, da + 400), quote: L.quote, senza_centri: !automatica && !L.quote.length }).then(() => { da += 400; return passo(); });
    passo().then(() => { occupato = false; msg = ""; ripaint(); fatto(automatica ? "✓ tornati alla divisione automatica" : L.quote.length ? "✓ prodotti assegnati ai centri" : "✓ prodotti senza centri"); },
      err => { occupato = false; msg = "⚠ non salvato: " + ((err && err.message) || "errore"); disegna(); });
  });
  carica(false).then(disegna); disegna();
}

window.MEDUZA_REPARTI = {
  assegnaGruppo, propostaBudget, propostaProdotto, trendVendite,
  puo: () => !!M.puo("reparti"),
  puoMod: () => !!M.puo("reparti"),
  /* D-217: chi ha solo ordini o solo consegne ha comunque i centri in lettura */
  puoLeggere: () => !!(M.puo("reparti") || M.puo("ordini_crea") || M.puo("ordini_consegna")),
  bottoneHtml, pannelloHtml, aggancia: agganciaArticolo,
  /* per la pagina degli ordini (views_ordini.js): i centri attivi e come rileggere lo stato dopo una consegna */
  centri: () => repAttivi(), tutti: () => (S.srv.dati ? S.srv.dati.reparti : []), carica, osserva: f => S.osservatori.add(f),
  schemaOk: () => !!(S.srv.dati && S.srv.dati.schema_ok),
  /* per Setup: crea, modifica e archivia i centri; lo stato e' lo stesso della pagina Centri, che si ridisegna subito */
  scrivi: corpo => posta(corpo).then(j => { ripaint(); return j; }),
  /* per i test: lo stato calcolato e le funzioni pure */
  _stato: S, _carica: carica, _calcola: calcola, _quoteDi: quoteDi, _rif: rif, _previsione: previsione,
};
})();
