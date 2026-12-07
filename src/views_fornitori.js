/* MEDUZA — Fornitori (D-193): la scheda di ogni fornitore.
 *
 * Walter, 28/10: «una scheda/anagrafica fornitore con tutti i dati anagrafici, dati bancari, documentazione contrattuale, obiettivi
 * da raggiungere in quantità e relativo monitoraggio rispetto all'acquistato, scadenze concordate che aggiornano le fatture. E per
 * fornitore un raggruppamento per gruppi di acquisto (Ingrosso Napoletano: quante bottiglie di rosso, rosato, bianco…), anche con
 * un grafico a torta o a colonne.»
 *
 * DUE FONTI. Gli acquisti per gruppo e il monitoraggio degli obiettivi si calcolano dalle righe delle fatture già nel browser
 * (le stesse del resto del cruscotto, stesso periodo scelto in alto). Anagrafica, banca, contratti, obiettivi e termine di pagamento
 * stanno su /api/fornitori, che è SOLO del livello 1 (IBAN e contratti non viaggiano in nessun altro payload).
 *
 * Le quantità non si sommano mai fra unità diverse (10 KG e 2 CT non fanno 12): ogni gruppo mostra la sua unità principale, quella
 * con più spesa, e dice se ne ha altre.
 */
(function () {
"use strict";
const M = window.MEDUZA;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const API = "/api/fornitori";
const el = id => document.getElementById(id);
const TORTA_MAX = 7;
const AF = window.MEDUZA_AFFID;
const PAG_PREZZI = 25;
const nuoviFiltriPrezzi = () => ({ vista: "prodotti", q: "", tipo: "", prodotto: null, ord: "impatto", mostra: PAG_PREZZI, ritorno: null });

const S = {
  srv: { dati: null, errore: null, caricando: false },
  ui: { forn: null, mostra: 40, anima: false, fScheda: "", fMin: "", ord: { k: "spesa", dir: -1 }, ordP: { k: "cambi", dir: -1 }, prodMostra: 15, aumOrd: { k: "eur", dir: -1 }, aumCerca: "", aumMostra: 25, aumOpen: false, soloRincari: true, affCerca: "", cerca: "", sez: "gruppi", forma: "torta", msg: null, occupato: false, formObb: null, formReso: null, soloAperti: false, alb: new Set(), nuovo: null, costo: null },
};
S.ui.prezzi = nuoviFiltriPrezzi();

window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.fornitori = () => { S.ui.cerca = ""; S.ui.affCerca = ""; S.ui.aumCerca = ""; S.ui.mostra = 40; S.ui.prodMostra = 15; S.ui.aumMostra = 25; };
/* la ricerca dei «prodotti che cambiano prezzo» sta ora in Alert prezzi (D-237): si azzera con la sua pagina */
{ const prima = window.MEDUZA_RICERCHE.alert; window.MEDUZA_RICERCHE.alert = () => { if (prima) prima(); S.ui.affCerca = ""; S.ui.prodMostra = 15; }; }
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const _ck = new Map();
const chiaveForn = s => {
  const k = s == null ? "" : String(s);
  let v = _ck.get(k);
  if (v === undefined) {
    v = k.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\./g, "").replace(/\b(SRLS|SRL|SAS|SNC|SPA|SAPA)\b/g, " ").replace(/[^A-Z0-9]/g, "");
    if (_ck.size > 6000) _ck.clear();
    _ck.set(k, v);
  }
  return v;
};

const numIT = (n, d) => M.nfmt(n, 0, d == null ? 1 : d);
const eur0 = n => M.eur(n, 0), eur2 = n => M.eur(n, 2);
const numDa = s => { const t = String(s == null ? "" : s).trim().replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."); return t !== "" && isFinite(t) ? Number(t) : NaN; };

function api(metodo, corpo, query) {
  const opt = { method: metodo, credentials: "same-origin", headers: { "Accept": "application/json" } };
  if (corpo) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(corpo); }
  return fetch(API + (query || ""), opt).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => {
      if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status);
      return j;
    });
  });
}
function applica(j) {
  const schede = new Map();
  for (const s of j.schede || []) schede.set(s.chiave, s);
  S.srv.dati = { schema_ok: j.schema_ok !== false, schede, documenti: j.documenti || [], obiettivi: j.obiettivi || [], resi: j.resi || [], resi_ok: j.resi_ok !== false };
  if (_cache) _cache.tutti = null;
}
function carica(forza) {
  const R = S.srv;
  if (R.caricando || (!forza && R.dati)) return Promise.resolve();
  /* D-230: dati identici a quelli gia' in pagina = niente ridisegno (la finestra del fornitore non si chiude e lo scroll non salta) */
  const eraErrore = !!R.errore;
  let uguale = false;
  R.caricando = true; R.errore = null;
  return api("GET").then(j => {
    const f = JSON.stringify(j);
    if (R.dati && f === R.firma) { uguale = true; return; }
    applica(j); R.firma = f;
  }).catch(e => { R.errore = (e && e.message) || String(e); })
    .then(() => { R.caricando = false; if (!(uguale && !eraErrore && !R.errore)) dipingi(); });
}
function posta(corpo) {
  return api("POST", corpo).then(j => { applica(j); return j; });
}

/* ------------------------------------------------------------------ i dati dalle fatture */
/* tutti i fornitori del periodo, dal piu' pagato: nome (il piu' frequente), chiave, spesa, righe */
/* I calcoli di questa pagina si fanno una volta per periodo (si butta via la memoria a ogni apertura della pagina, V.fornitori). */
let _cache = null;
function cache() {
  const w = M.range(0), k = w.from + "|" + w.to;
  if (!_cache || _cache.k !== k) _cache = { k, tutti: null, aff: null, righeAff: null, prezzi: null, prodInst: null, albero: null };
  return _cache;
}
function elenco() {
  const c = cache();
  if (!c.tutti) {
    c.tutti = elencoCalcola();
    /* I FORNITORI FUORI FATTURA (19/11): chi ha una scheda propria o dei costi scritti a mano ma nessuna fattura nel periodo sta nell'elenco lo stesso (assicurazione, fitto, banca…) */
    const ci = new Set(c.tutti.map(f => f.k));
    const aggiungi = (nome, extra) => { const k = chiaveForn(nome); if (!k || ci.has(k)) return; ci.add(k); c.tutti.push(Object.assign({ k, nomi: new Map([[nome, 1]]), nome, tot: 0, n: 0, prod: new Set(), cat: new Set(), fuori: true }, extra || {})); };
    for (const x of costiLista()) if (x.fornitore) aggiungi(x.fornitore);
    if (S.srv.dati) for (const sc of S.srv.dati.schede.values()) aggiungi(sc.fornitore);
    for (const f of c.tutti) { f._p = piega(f.nome); f._pr = piega([...f.prod].join(" ")); f._ct = piega([...f.cat].join(" ")); f.prod = f.cat = null; }
  }
  return c.tutti;
}
/* ---- I COSTI FUORI FATTURA DENTRO IL FORNITORE (19/11, Walter: «la sezione Altri costi si puo' eliminare e spostare tutto in fornitore»).
   Un costo e' legato al fornitore dal nome (stessa chiave normalizzata). Le regole sono in src/costi_extra.js (window.MEDUZA_COSTI), le stesse del server. */
const CE = window.MEDUZA_COSTI;
const costiLista = () => (Array.isArray(window.COSTI_EXTRA_DB) ? window.COSTI_EXTRA_DB : []);
const costiDi = k => costiLista().filter(c => c.fornitore && chiaveForn(c.fornitore) === k);
const costiOk = () => window.COSTI_EXTRA_OK !== false;
const puoCosti = () => !!M.puo("costi_extra") && costiOk();
const API_C = "/api/costi_extra";
function apiC(corpo) {
  return fetch(API_C, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(corpo) }).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => { if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status); return j; });
  });
}
/* dopo ogni scrittura la memoria segue cio' che il server ha scritto davvero e tutta l'app ricalcola (Conto economico, KPI, Budget, Articoli) */
function applicaC(j) {
  window.COSTI_EXTRA_DB = j.costi || [];
  if (j.create_nuove && j.create_nuove.length && M.creaScritte) M.creaScritte(j.create_nuove.map(n => ({ azione: "crea", livello: "sottocategoria", padre: CE.CATEGORIA, voce: n, macro: null })));
  if (M.rileggiScelte) M.rileggiScelte({ cestino: M.cestinoChiavi ? M.cestinoChiavi() : [] });
  _cache = null;
}
function elencoCalcola() {
  const per = new Map();
  for (const r of M.righeIn(M.range(0))) {
    if (!r.fornitore) continue;
    const k = chiaveForn(r.fornitore);
    if (!k) continue;
    let f = per.get(k);
    if (!f) per.set(k, f = { k, nomi: new Map(), tot: 0, n: 0, prod: new Set(), cat: new Set() });
    f.tot += Number(r.totale) || 0; f.n++;
    f.prod.add(r.descrizione || r.prodotto || "");
    if (r.categoria) f.cat.add(r.categoria);
    if (r.sottocategoria) f.cat.add(r.sottocategoria);
    if (r.gruppo) f.cat.add(r.gruppo);
    f.nomi.set(r.fornitore, (f.nomi.get(r.fornitore) || 0) + 1);
  }
  return [...per.values()].map(f => Object.assign(f, { nome: [...f.nomi.entries()].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.tot - a.tot);
}
/* LE RIGHE PER L'AFFIDABILITA' (D-195, corretto il 28/10): SOLO il periodo scelto in alto, come tutto il resto della pagina. Una lista di fornitori o
   di prodotti che non seguisse il periodo mostrerebbe cose che nel periodo non ci sono. Solo righe con un prezzo vero (note di credito, omaggi e
   righe escluse restano fuori, lo decide prezzoRiga). Fornitore col nome accorpato. */
function righeAff() {
  const c = cache();
  if (c.righeAff) return c.righeAff;
  const w = M.range(0), out = [], nomi = new Map();
  for (const r of M.righeIn(w)) {
    const p = M.prezzoRiga(r);
    if (p == null || !r.fornitore) continue;
    const k = chiaveForn(r.fornitore);
    if (!k) continue;
    if (!nomi.has(k)) nomi.set(k, r.fornitore);
    /* il nome SENZA lotto ne' progressivo (D-208, `prodotto` della riga): la stessa merce con un lotto diverso a ogni fattura e' una serie sola,
       come nell'analisi sui dati veri. La descrizione grezza la spezzerebbe in tante serie da un acquisto. */
    out.push({ fornitore: nomi.get(k), prodotto: r.prodotto || r.descrizione, unita: M.umNorm(r.unita), data: r.data, p, t: Number(r.totale) || 0, sdi: r.sdi, desc: r.descrizione });
  }
  return (c.righeAff = { righe: out, da: w.from, a: w.to });
}
/* L'AFFIDABILITA' DI OGNI FORNITORE sta nell'elenco principale (D-237, Walter 13/11: «spostare l'indice di affidabilita' sulla schermata iniziale
   dove e' presente tutto l'elenco: punteggio, giudizio, rincaro medio, spesa, percentuale di acquisto»). Si calcola una volta per periodo e si
   aggancia al fornitore con la stessa chiave dell'elenco. */
function affFornitori() {
  const c = cache();
  if (!c.aff) {
    const m = new Map();
    if (AF) for (const f of AF.perFornitore(righeAff().righe)) m.set(chiaveForn(f.fornitore), f);
    c.aff = m;
  }
  return c.aff;
}
/* I prodotti che cambiano prezzo piu' spesso: solo quando si apre la sezione, in Alert prezzi (D-237: «spostarla nella sezione alert prezzi,
   poi troveremo una sistemazione definitiva»). Chiavi di ricerca pronte: scrivendo nel campo non si rifa nessuna normalizzazione. */
function affProdotti() {
  const c = cache();
  if (!c.prodInst) {
    const W = righeAff();
    const prod = AF ? AF.prodottiInstabili(W.righe, false) : [];
    for (const x of prod) x._p = piega(x.prodotto + " " + x.fornitore);
    c.prodInst = { W, prod };
  }
  return c.prodInst;
}
/* Le colonne ordinabili della tabella dei prodotti. Testo dalla A, numeri dal piu' alto; un valore mancante va SEMPRE in fondo, qualunque
   sia il verso. A parita' si tiene l'ordine di prima (piu' cambi). */
const COL_P = { prodotto: [x => x.prodotto, "txt"], cambi: [x => x.cambi], rincari: [x => x.rincari], rincaro: [x => (x.rincari ? x.rincaroMedio : null)], totale: [x => x.totale] };
function ordinaPer(lista, def, o) {
  const [f, tipo] = def[o.k] || def[Object.keys(def)[0]];
  return lista.map((x, j) => ({ x, j, v: f(x) })).sort((a, b) => {
    const na = a.v == null, nb = b.v == null;
    if (na !== nb) return na ? 1 : -1;
    const c = na ? 0 : tipo === "txt" ? String(a.v).localeCompare(String(b.v), "it") : a.v - b.v;
    return c * o.dir || a.j - b.j;
  }).map(r => r.x);
}
/* l'intestazione cliccabile: stessa resa di quella dell'elenco (freccia sulla colonna scelta, un secondo clic inverte) */
const thAff = (tab, k, lab, o, nome) => "<th data-lab='" + lab + "'" + (nome ? " title='" + nome + "'" : "") + "><button type='button' class='ft-th" + (o.k === k ? " on" : "") + "' data-fo-aord='" + tab + ":" + k
  + "' title='Ordina per " + lab.toLowerCase() + "'>" + lab + (o.k === k ? (o.dir > 0 ? " ↑" : " ↓") : "") + "</button></th>";
const pcS = v => (v > 0 ? "+" : v < 0 ? "−" : "") + numIT(Math.abs(v), 1) + "%";
const COL_BANDA = { "stabile": "g", "monitorare": "m", "sale spesso": "a", "dati insufficienti": "m" };
/* La spiegazione dietro la «i» del rincaro medio (D-237): dove si leggono i rincari, come si calcolano il punteggio e il giudizio. */
function infoRincari() {
  return "<details class='fo-lettura'><summary>Come leggere i numeri</summary><div class='fo-info'>"
    + "<p><b>Rincaro medio:</b> confronta acquisti successivi dello stesso prodotto e unità. Usa le serie con almeno tre giorni d’acquisto, pesate per spesa. Le serie senza rincari valgono zero. Il numero entra nel punteggio.</p>"
    + "<p><b>Impatto netto sulla spesa:</b> è quanto hai pagato in più o in meno a parità di quantità rispetto al primo prezzo del periodo. Somma i maggiori costi e sottrae i risparmi. Bastano due giorni d’acquisto per la stessa serie.</p>"
    + "<p>I due indicatori rispondono a domande diverse. I cambi sotto l’1% non contano; resi, omaggi, righe escluse e voci come cauzioni, servizi e trasporto restano fuori dai confronti di prezzo.</p></div></details>";
}
/* GLI AUMENTI IN % E IN SOLDI (D-241, Walter 13/11, punto 19): «sulla scheda fornitore, nell'anagrafica, la situazione in % ed in soldi degli aumenti effettuati nel corso di
   un determinato periodo; lo stesso dato per tutti i fornitori in un elenco filtrabile per ordine alfabetico, %, soldi e data». Il PERIODO e' quello della barra in alto, come
   ogni altro numero della pagina. I soldi sono QUANTO E' STATO PAGATO IN PIU' rispetto al primo prezzo del periodo (non una stima: vedi affidabilita.js `serie`); la % e' quei
   soldi sulla spesa che ci sarebbe stata a prezzo fermo. Sotto l'1% e' arrotondamento di fattura e non conta (come per il punteggio). */
const COL_A = { fornitore: [x => x.fornitore, "txt"], pct: [x => x.aum.pct], eur: [x => x.aum.extra], ribasso: [x => x.aum.ribasso], saliti: [x => x.aum.saliti],
  data: [x => x.aum.ultimo, "txt"], diff: [x => x.aum.extra - x.aum.ribasso] };
const thAum = (k, lab, o) => "<th data-lab='" + lab + "'><button type='button' class='ft-th" + (o.k === k ? " on" : "") + "' data-fo-aumord='" + k + "' title='Ordina per " + lab.toLowerCase() + "'>"
  + lab + (o.k === k ? (o.dir > 0 ? " ↑" : " ↓") : "") + "</button></th>";
const eurS = v => (v > 0.005 ? "+" : v < -0.005 ? "−" : "") + eur2(Math.abs(v));
/* LA DIFFERENZA (Walter, 16/11): aumenti meno ribassi = quanto e' costato in piu' (o in meno) il cambio dei prezzi nel periodo. Rosso se si e' pagato di piu', verde se di meno. */
const senzaDato = (motivo = "Dati insufficienti") => "<span class='fl' title='" + escA(motivo) + "' aria-label='" + escA(motivo) + "'>—</span>";
const segnoClasse = d => (d > 0 ? "dn" : d < 0 ? "up" : "");
const diffHtml = a => a ? "<b class='" + (Math.abs(a.netto) < 0.005 ? "" : segnoClasse(a.netto)) + "'>" + eurS(a.netto) + "</b>" : senzaDato("Serve almeno un prodotto acquistato in due giorni diversi");
const rincaroHtml = a => a?.rincaroMedio == null ? senzaDato() : "<b class='" + segnoClasse(a.rincaroMedio) + "'>" + pcS(a.rincaroMedio) + "</b>";
const punteggioHtml = a => a?.score == null ? senzaDato() : "<b>" + a.score + "</b><span class='p sm'> / 100</span>";
const giudizioHtml = a => a?.score == null ? "<span class='fl'>Dati insufficienti</span>" : "<span class='pill " + (COL_BANDA[a.banda] || "m") + "'>" + esc(a.banda) + "</span>";
const quotaHtml = (f, totale) => totale > 0 ? numIT(f.tot / totale * 100, 1) + "%" : senzaDato("Nessuna spesa da confrontare");
const spesaAcquisti = () => elenco().reduce((t, f) => t + f.tot, 0);
const impattoDi = a => a?.aum?.serie ? a.aum : null;
const periodoPrezzi = () => { const W = M.range(0); return "dal " + esc(M.dIT(W.from)) + " al " + esc(M.dIT(W.to)); };
function aumentiRighe() {
  return [...affFornitori().values()].filter(x => x.aum && x.aum.serie > 0);
}
function aumentiRisultati() {
  const U = S.ui, o = U.aumOrd, q = piega(U.aumCerca).split(/\s+/).filter(Boolean);
  const tutti = aumentiRighe();
  const lista = ordinaPer(q.length ? tutti.filter(x => q.every(w => piega(x.fornitore).indexOf(w) >= 0)) : tutti, COL_A, o);
  const tot = lista.reduce((t, x) => ({ e: t.e + x.aum.extra, r: t.r + x.aum.ribasso, b: t.b + x.aum.base }), { e: 0, r: 0, b: 0 });
  const W = righeAff();
  const ORD = [["fornitore:1", "Fornitore (A → Z)"], ["fornitore:-1", "Fornitore (Z → A)"], ["pct:-1", "Maggior costo % (dal più alto)"], ["pct:1", "Maggior costo % (dal più basso)"],
    ["eur:-1", "Maggior costo € (dal più alto)"], ["eur:1", "Maggior costo € (dal più basso)"], ["data:-1", "Ultimo rincaro (dal più recente)"], ["data:1", "Ultimo rincaro (dal più vecchio)"],
    ["saliti:-1", "Serie con rincari (dal numero più alto)"], ["diff:-1", "Impatto netto (dal più alto)"]];
  const cur = o.k + ":" + o.dir;
  const barraOrd = "<div class='fo-aum-ord'><label class='fo-c'><span class='fl'>Ordina per</span><select id='fo-aum-ord'>"
    + (ORD.some(x => x[0] === cur) ? "" : "<option value='" + cur + "' selected>" + esc(o.k) + "</option>")
    + ORD.map(([v, t]) => "<option value='" + v + "'" + (v === cur ? " selected" : "") + ">" + t + "</option>").join("") + "</select></label></div>";
  return barraOrd + "<div class='sd sm' style='margin:6px 0'>" + numIT(lista.length, 0) + " fornitori con almeno un prodotto acquistato due volte nel periodo · in tutto <b>" + eur0(tot.e) + "</b> pagati in più"
    + (tot.b > 0 ? " (<b>" + numIT(tot.e / tot.b * 100, 1) + "%</b> sulla spesa a prezzo fermo)" : "") + (tot.r > 0.005 ? ", " + eur0(tot.r) + " risparmiati sui ribassi" : "") + ".</div>"
    + "<div class='tw'><table class='rsp tal'><thead><tr>" + thAum("fornitore", "Fornitore", o) + thAum("pct", "Maggior costo %", o) + thAum("eur", "Maggior costo €", o) + thAum("ribasso", "Risparmio", o)
    + thAum("saliti", "Serie con rincari", o) + thAum("data", "Ultimo rincaro", o) + thAum("diff", "Impatto netto sulla spesa", o) + "</tr></thead><tbody>"
    + lista.slice(0, U.aumMostra).map(x => {
      const a = x.aum;
      return "<tr><td data-lab='Fornitore'><button type='button' class='sa-link' data-fo-aum-apri='" + escA(chiaveForn(x.fornitore)) + "' title='Apri la scheda: variazione prezzi'><b>" + esc(x.fornitore) + "</b></button></td>"
        + "<td data-lab='Maggior costo %'>" + pcS(a.pct) + "</td>"
        + "<td data-lab='Maggior costo €'>" + eurS(a.extra) + "</td>"
        + "<td data-lab='Risparmio'>" + eurS(-a.ribasso) + "</td>"
        + "<td data-lab='Serie con rincari'>" + numIT(a.saliti, 0) + " <span class='p sm'>su " + numIT(a.serie, 0) + "</span></td>"
        + "<td data-lab='Ultimo rincaro'>" + (a.ultimo ? esc(M.dIT(a.ultimo)) : "<span class='fl'>—</span>") + "</td>"
        + "<td data-lab='Impatto netto sulla spesa'>" + diffHtml(a) + "</td></tr>";
    }).join("")
    + (lista.length ? "" : "<tr><td colspan='7' class='p'>Nessun fornitore corrisponde" + (tutti.length ? "." : ": nel periodo scelto nessun prodotto è stato acquistato due volte.") + "</td></tr>") + "</tbody></table></div>"
    + (lista.length > U.aumMostra ? "<button type='button' class='btn pv-mini ft-altre' data-fo='aum-altri'>Mostra altri " + numIT(Math.min(25, lista.length - U.aumMostra), 0) + " (ne restano " + numIT(lista.length - U.aumMostra, 0) + ")</button>" : "")
    + "<div class='p sm' style='margin-top:6px'>Periodo: dal <b>" + esc(M.dIT(W.da)) + "</b> al <b>" + esc(M.dIT(W.a)) + "</b>. Il maggior costo % è calcolato sulla spesa al primo prezzo; l’impatto netto sottrae anche il risparmio. Una serie confronta lo stesso prodotto nella stessa unità.</div>";
}
function aumentiSezioneHtml() {
  if (!AF) return "";
  return "<details class='sez' id='fo-aum'" + (S.ui.aumOpen ? " open" : "") + "><summary><span class='sez-f' aria-hidden='true'></span><span class='sez-t'>Impatto prezzi per fornitore</span>"
    + "<span class='sez-m'>Maggior costo e risparmio nel periodo scelto</span></summary>"
    + "<div class='sez-b'><div class='ft-barra'><input type='search' id='fo-aum-q' placeholder='Cerca un fornitore…' autocomplete='off' value='" + escA(S.ui.aumCerca) + "'></div>"
    + "<div id='fo-aum-r'>" + (S.ui.aumOpen ? aumentiRisultati() : "") + "</div></div></details>";
}
/* La scheda e l'elenco leggono la stessa scheda numerica, non ricalcolano indicatori diversi. */
function riepilogoPrezzi(f) {
  const x = affFornitori().get(f.k), a = impattoDi(x);
  const k = (id, lab, v, sotto) => "<div class='sa-k' data-fo-kpi='" + id + "'><div class='sa-kl'>" + lab + "</div><div class='sa-kv'>" + v + "</div><div class='sa-ks'>" + sotto + "</div></div>";
  const copertura = x?.score == null ? "Servono almeno 3 serie con 3 giorni d’acquisto" : numIT(x.serie, 0) + " serie valutate";
  return "<div class='fo-aum'><h4>Riepilogo del periodo</h4><p class='sd'>" + periodoPrezzi() + " · stesso periodo dell’elenco</p><div class='sa-px'>"
    + k("rincaro", "Rincaro medio", rincaroHtml(x), "Tra acquisti successivi")
    + k("impatto", "Impatto netto sulla spesa", diffHtml(a), a ? "Rispetto al primo prezzo" + (a.base > 0 ? " · " + pcS(a.netto / a.base * 100) : "") : "Servono due giorni d’acquisto per lo stesso prodotto e unità")
    + k("punteggio", "Punteggio", punteggioHtml(x), giudizioHtml(x))
    + k("spesa", "Spesa", eur0(f.tot), quotaHtml(f, spesaAcquisti()) + " degli acquisti") + "</div>"
    + "<p class='sd'>" + copertura + "." + (a ? " Confronto di spesa su " + numIT(a.serie, 0) + " serie prodotto–unità." : "") + "</p>"
    + (a ? "<dl class='fo-prezzi-conti'><div><dt>Spesa al primo prezzo</dt><dd>" + eur2(a.base) + "</dd></div><div><dt>Maggior costo</dt><dd>" + eurS(a.extra)
      + "</dd></div><div><dt>Risparmio</dt><dd>" + eurS(-a.ribasso) + "</dd></div></dl>" : "") + infoRincari() + "</div>";
}

function dettaglioPrezzi(f) {
  const c = cache();
  if (c.prezzi?.k === f.k) return c.prezzi;
  const serie = AF ? AF.serie(righeAff().righe.filter(r => chiaveForn(r.fornitore) === f.k), true) : [];
  serie.forEach((s, i) => { s.i = i; s.key = JSON.stringify([s.prodotto, s.unita]); s.q = piega(s.prodotto + " " + s.unita); });
  const variazioni = serie.flatMap(s => s.variazioni.map(v => ({ s, ...v }))).sort((a, b) => b.a.localeCompare(a.a) || a.s.prodotto.localeCompare(b.s.prodotto, "it"));
  const rincari = variazioni.reduce((n, v) => n + (v.pc > 0), 0);
  return (c.prezzi = { k: f.k, serie, variazioni, rincari, ribassi: variazioni.length - rincari });
}
const pxUM = u => !u || u === M.UM_ND ? "unità n.d." : u;
const labelSerie = s => esc(s.prodotto) + " <span class='p sm'>· " + esc(pxUM(s.unita)) + "</span>";
const prezzoPassaggio = (p, sdi, desc) => sdi && M.puo("fatture_tutte") ? M.linkFattura(sdi, desc, eur2(p)) : eur2(p);
function prezziRisultati(f) {
  const W = dettaglioPrezzi(f), U = S.ui.prezzi, parole = piega(U.q).trim().split(/\s+/).filter(Boolean);
  const match = s => (!U.prodotto || s.key === U.prodotto) && parole.every(p => s.q.includes(p));
  const storico = U.vista === "storico";
  const dati = storico ? W.variazioni.filter(v => match(v.s) && (U.tipo === "su" ? v.pc > 0 : U.tipo === "giu" ? v.pc < 0 : true))
    : W.serie.filter(s => match(s) && (U.tipo === "su" ? s.rincari : U.tipo === "giu" ? s.ribassi : true));
  if (storico && U.ord === "variazione") dati.sort((a, b) => Math.abs(b.pc) - Math.abs(a.pc));
  if (!storico) dati.sort((a, b) => (U.ord === "nome" ? 0 : U.ord === "cambi" ? b.variazioni.length - a.variazioni.length
    : Math.abs(b.extra - b.ribasso) - Math.abs(a.extra - a.ribasso)) || a.prodotto.localeCompare(b.prodotto, "it"));
  const cols = storico ? ["Data", "Prodotto / unità", "Prezzo prima", "Prezzo dopo", "Variazione"]
    : ["Prodotto / unità", "Primo prezzo", "Ultimo prezzo", "Dal primo all’ultimo", "Variazioni", "Impatto netto"];
  const cella = (i, v) => "<td data-lab='" + escA(cols[i]) + "'>" + v + "</td>";
  const righe = dati.slice(0, U.mostra).map(v => {
    if (storico) return "<tr>" + cella(0, "<b>" + esc(M.dIT(v.a)) + "</b>") + cella(1, labelSerie(v.s))
      + cella(2, prezzoPassaggio(v.prima, v.sdiPrima, v.descPrima) + " <small class='fl'>" + esc(M.dIT(v.da)) + "</small>")
      + cella(3, prezzoPassaggio(v.dopo, v.sdiDopo, v.descDopo)) + cella(4, "<b class='" + segnoClasse(v.pc) + "'>" + pcS(v.pc) + "</b> <span class='sm'>" + (v.pc > 0 ? "Rincaro" : "Ribasso") + "</span>") + "</tr>";
    const confrontabile = v.passaggi > 0;
    const cambi = v.rincari + " rincari · " + v.ribassi + " ribassi";
    return "<tr>" + cella(0, "<b>" + labelSerie(v) + "</b><div class='p sm'>" + v.acquisti + (v.acquisti === 1 ? " giorno d’acquisto" : " giorni d’acquisto") + "</div>")
      + cella(1, eur2(v.primo)) + cella(2, eur2(v.ultimo)) + cella(3, confrontabile ? "<b class='" + segnoClasse(v.totale) + "'>" + pcS(v.totale) + "</b>" : senzaDato("Un solo giorno d’acquisto"))
      + cella(4, v.variazioni.length ? "<button type='button' class='sa-link' data-fo-px-prodotto='" + v.i + "' aria-label='Variazioni di " + escA(v.prodotto + " · " + pxUM(v.unita)) + "'>" + cambi + "</button>" : confrontabile ? "Nessuna" : senzaDato("Un solo giorno d’acquisto"))
      + cella(5, diffHtml(confrontabile ? { netto: v.extra - v.ribasso } : null)) + "</tr>";
  }).join("");
  return "<p class='sd' role='status'>" + Math.min(dati.length, U.mostra) + " di " + dati.length + (storico ? " variazioni" : " serie prodotto–unità") + "</p>"
    + (righe ? "<div class='tw'><table class='rsp tal' aria-label='" + (storico ? "Storico variazioni di prezzo" : "Prezzi aggregati per prodotto") + "'><thead><tr>" + cols.map(l => "<th scope='col'>" + l + "</th>").join("") + "</tr></thead><tbody>" + righe + "</tbody></table></div>"
      : "<p class='fo-info'>" + (U.q || U.tipo || U.prodotto ? "Nessun risultato con questi filtri." : storico ? "Nessun rincaro o ribasso di almeno l’1% nel periodo." : "Nessun prezzo di acquisto disponibile nel periodo.") + "</p>")
    + (dati.length > U.mostra ? "<button type='button' class='btn ft-altre' data-fo='px-altri'>Mostra altre " + Math.min(PAG_PREZZI, dati.length - U.mostra) + " righe</button>" : "");
}
function variazioniHtml(f) {
  const W = dettaglioPrezzi(f), U = S.ui.prezzi;
  if (U.prodotto && !W.serie.some(s => s.key === U.prodotto)) Object.assign(U, nuoviFiltriPrezzi(), U.ritorno?.filtri);
  const storico = U.vista === "storico", s = W.serie.find(s => s.key === U.prodotto);
  const testa = s ? "<div class='fo-px-testa' id='fo-px-testa'><button type='button' class='btn fo-px-indietro' data-fo='px-tutti' id='fo-px-indietro'><span aria-hidden='true'>←</span> Torna a tutti i prodotti</button>"
    + "<h4 id='fo-px-titolo' tabindex='-1'>Variazioni di " + labelSerie(s) + "</h4></div>"
    : "<h4>Dettaglio prezzi</h4><p class='sd'>Nel periodo: " + W.rincari + " rincari · " + W.ribassi + " ribassi. Prezzi confrontati per prodotto e unità, su giorni d’acquisto diversi.</p>"
      + "<div class='pv-chips' role='group' aria-label='Vista del dettaglio prezzi'>" + [["prodotti", "Per prodotto"], ["storico", "Tutte le variazioni"]].map(([k, l]) => "<button type='button' class='btn" + (U.vista === k ? " on" : "") + "' id='fo-px-" + k + "' data-fo-px-vista='" + k + "' aria-pressed='" + (U.vista === k) + "'>" + l + "</button>").join(" ") + "</div>";
  return riepilogoPrezzi(f) + "<div class='fo-prezzi-dettaglio'>" + testa
    + "<div class='fo-prezzi-filtri'>" + (s ? "" : "<label class='fo-c'><span>Cerca prodotto o unità</span><input type='search' id='fo-px-q' value='" + escA(U.q) + "' placeholder='Es. polpo kg'></label>")
    + "<label class='fo-c'><span>Tipo di variazione</span><select id='fo-px-tipo'>" + optS([["", "Tutti"], ["su", "Rincari"], ["giu", "Ribassi"]], U.tipo) + "</select></label>"
    + "<label class='fo-c'><span>Ordina per</span><select id='fo-px-ord'>" + optS(storico ? [["data", "Data più recente"], ["variazione", "Variazione maggiore"]] : [["impatto", "Impatto maggiore"], ["cambi", "Più variazioni"], ["nome", "Prodotto A–Z"]], U.ord) + "</select></label></div>"
    + "<div id='fo-px-r'>" + prezziRisultati(f) + "</div></div>";
}

/* I PRODOTTI CHE CAMBIANO PREZZO PIU' SPESSO, per Alert prezzi: la tabella con la ricerca e «solo saliti». */
function piRisultati() {
  const U = S.ui, { prod: prodTutti } = affProdotti(), q = piega(U.affCerca).split(/\s+/).filter(Boolean);
  const prod = ordinaPer(prodTutti.filter(x => (!U.soloRincari || x.rincari > 0) && q.every(w => x._p.indexOf(w) >= 0)), COL_P, U.ordP);
  const oP = U.ordP;
  return "<h4 style='margin:10px 0 6px'>Prodotti che cambiano prezzo più spesso nel periodo <span class='fl'>(" + numIT(prod.length, 0) + ") · clicca un titolo per ordinare</span></h4>"
    + "<label class='ft-inl' style='margin-bottom:6px'><input type='checkbox' id='al-pi-solo'" + (U.soloRincari ? " checked" : "") + "> solo i prodotti che sono saliti almeno una volta</label>"
    + "<div class='tw'><table class='rsp tal'><thead><tr>" + thAff("p", "prodotto", "Prodotto", oP) + thAff("p", "cambi", "Cambi di prezzo", oP) + thAff("p", "rincari", "Rincari", oP)
    + thAff("p", "rincaro", "Rincaro medio", oP) + thAff("p", "totale", "Dal primo all’ultimo", oP) + "</tr></thead><tbody>"
    + prod.slice(0, U.prodMostra).map(x => "<tr><td data-lab='Prodotto'><b>" + esc(x.prodotto) + "</b><div class='p sm'>" + esc(x.fornitore) + " · " + esc(String(x.unita).toLowerCase() || "unità n.d.") + "</div></td>"
      + "<td data-lab='Cambi'><b>" + numIT(x.cambi, 0) + "</b> su " + numIT(x.passaggi, 0) + " acquisti <span class='p sm'>(" + numIT(x.quotaCambi, 0) + "%)</span></td>"
      + "<td data-lab='Rincari'>" + numIT(x.rincari, 0) + (x.ribassi ? "<span class='p sm'> · " + numIT(x.ribassi, 0) + " ribassi</span>" : "") + "</td>"
      + "<td data-lab='Rincaro medio'>" + (x.rincari ? "<span class='dn'>" + pcS(x.rincaroMedio) + "</span>" : "—") + "</td>"
      + "<td data-lab='In tutto'><span class='" + (x.totale > 0.5 ? "dn" : x.totale < -0.5 ? "up" : "fl") + "'>" + pcS(x.totale) + "</span> <span class='p sm'>" + eur2(x.primo) + " → " + eur2(x.ultimo) + "</span></td></tr>").join("")
    + (prod.length ? "" : "<tr><td colspan='5' class='p'>Nessun prodotto con almeno 3 acquisti e un cambio di prezzo nel periodo scelto.</td></tr>") + "</tbody></table></div>"
    + (prod.length > U.prodMostra ? "<button type='button' class='btn pv-mini ft-altre' data-pi='altri'>Mostra altri " + numIT(Math.min(15, prod.length - U.prodMostra), 0) + " (ne restano " + numIT(prod.length - U.prodMostra, 0) + ")</button>" : "");
}
function piCorpo() {
  const { W } = affProdotti();
  return "<div class='sd'>Nel periodo scelto in alto, dal <b>" + esc(M.dIT(W.da)) + "</b> al <b>" + esc(M.dIT(W.a)) + "</b>: i prodotti senza almeno 3 acquisti nel periodo non compaiono. "
    + "Un cambio sotto l’1% è arrotondamento di fattura e non conta. Cauzioni, diritti, manodopera, servizi, trasporti e canoni non sono merce. "
    + "Il punteggio di ogni fornitore è nella pagina <b>Fornitori</b>.</div>"
    + "<div class='ft-barra'><input type='search' id='al-pi-q' placeholder='Cerca prodotto o fornitore…' autocomplete='off' value='" + escA(S.ui.affCerca) + "'></div>"
    + "<div data-pi-r>" + piRisultati() + "</div>";
}
/* La sezione per Alert prezzi (D-237): titolo, riga di spiegazione e un corpo che si calcola alla prima apertura, come «Tutte le variazioni di prezzo». */
function prodottiInstabiliHtml(sezApre, chiude) {
  if (!AF) return "";
  _cache = null;                              // Alert si ridisegna dopo ogni cambio di dati o di periodo: niente cifre vecchie
  return sezApre("Prodotti che cambiano prezzo più spesso", "nel periodo scelto · si carica all'apertura", "al-pi")
    + "<div data-pi-corpo><div class='sd'>Si carica all'apertura…</div></div>" + chiude;
}
function agganciaProdottiInstabili(sez) {
  const corpo = sez && sez.querySelector("[data-pi-corpo]");
  if (!corpo) return;
  let tq = 0;
  const rifa = () => { const r = corpo.querySelector("[data-pi-r]"); if (r) r.innerHTML = piRisultati(); };
  const carica = () => { if (corpo.dataset.fatto) return; corpo.dataset.fatto = "1"; corpo.innerHTML = piCorpo(); };
  sez._carica = carica;
  sez.addEventListener("toggle", () => { if (sez.open) carica(); });
  if (sez.open) carica();
  corpo.addEventListener("input", e => { if (e.target && e.target.id === "al-pi-q") { S.ui.affCerca = e.target.value; S.ui.prodMostra = 15; clearTimeout(tq); tq = setTimeout(rifa, 120); } });
  corpo.addEventListener("change", e => { if (e.target && e.target.id === "al-pi-solo") { S.ui.soloRincari = e.target.checked; S.ui.prodMostra = 15; rifa(); } });
  corpo.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("button"); if (!b) return;
    if (b.dataset.foAord) {
      const k = b.dataset.foAord.split(":")[1], o = S.ui.ordP;
      if (!COL_P[k]) return;
      if (o.k === k) o.dir = -o.dir; else { o.k = k; o.dir = COL_P[k][1] === "txt" ? 1 : -1; }
      return void rifa();
    }
    if (b.dataset.pi === "altri") { S.ui.prodMostra += 15; rifa(); }
  });
}

/* i gruppi di acquisto di un fornitore (Vino rosso, Vino rosato…) con spesa, quantita' per unita' e prezzo medio, su una finestra data.
   Serve alla tendina dei gruppi degli obiettivi (la scheda "Acquisti per gruppo" usa perAlbero). Senza gruppo si usa la sottocategoria, poi la categoria. */
function perGruppo(chiave, finestra) {
  const G = new Map();
  let tot = 0;
  for (const r of M.righeIn(finestra || M.range(0))) {
    if (!r.fornitore || chiaveForn(r.fornitore) !== chiave) continue;
    const nome = r.gruppo || r.sottocategoria || r.categoria || "Non classificato";
    let g = G.get(nome);
    if (!g) G.set(nome, g = { nome, tot: 0, n: 0, um: new Map(), cat: r.categoria || "" });
    const t = Number(r.totale) || 0, q = Number(r.qty) || 0, u = M.umNorm(r.unita);
    g.tot += t; g.n++; tot += t;
    const x = g.um.get(u) || { u, q: 0, t: 0 };
    x.q += q; x.t += t; g.um.set(u, x);
  }
  const out = [...G.values()].map(g => {
    const um = [...g.um.values()].sort((a, b) => b.t - a.t);
    return Object.assign(g, { principale: um[0], altre: um.slice(1), quota: 0 });
  }).sort((a, b) => b.tot - a.tot);
  for (const g of out) g.quota = tot > 0 ? g.tot / tot * 100 : 0;
  return { gruppi: out, tot };
}
/* L'ALBERO DEGLI ACQUISTI DI UN FORNITORE: categoria > sottocategoria > gruppo > prodotto, con spesa e quantita' a ogni livello. Ogni nodo
   porta { nome, tot, n, um, figli }. Voci mancanti: "-" per la sottocategoria, "(senza gruppo)" per il gruppo, "Non classificato" per la categoria. */
function perAlbero(chiave) {
  const c = cache(), m = c.albero || (c.albero = new Map());
  if (m.has(chiave)) return m.get(chiave);
  const radice = { nome: "", tot: 0, n: 0, um: new Map(), figli: new Map() };
  const tocca = (mappa, nome) => { let n = mappa.get(nome); if (!n) mappa.set(nome, n = { nome, tot: 0, n: 0, um: new Map(), figli: new Map() }); return n; };
  const somma = (n, t, q, u) => { n.tot += t; n.n++; const x = n.um.get(u) || { u, q: 0, t: 0 }; x.q += q; x.t += t; n.um.set(u, x); };
  for (const r of M.righeIn(M.range(0))) {
    if (!r.fornitore || chiaveForn(r.fornitore) !== chiave) continue;
    const t = Number(r.totale) || 0, q = Number(r.qty) || 0, u = M.umNorm(r.unita);
    const cn = tocca(radice.figli, r.categoria || "Non classificato"), sn = tocca(cn.figli, r.sottocategoria || "\u2014");
    const gn = tocca(sn.figli, r.gruppo || "(senza gruppo)"), pn = tocca(gn.figli, r.descrizione || r.prodotto || "(senza nome)");
    for (const n of [radice, cn, sn, gn, pn]) somma(n, t, q, u);
  }
  m.set(chiave, radice);
  return radice;
}
/* quanto e' stato comprato per un obiettivo, nel suo periodo */
function consumo(o, chiave) {
  let v = 0;
  for (const r of M.righeIn({ from: o.da, to: o.a })) {
    if (!r.fornitore || chiaveForn(r.fornitore) !== chiave) continue;
    if (o.gruppo && (r.gruppo || r.sottocategoria || r.categoria || "Non classificato") !== o.gruppo) continue;
    if (o.grandezza === "spesa") v += Number(r.totale) || 0;
    else if (M.umNorm(r.unita) === M.umNorm(o.unita)) v += Number(r.qty) || 0;
  }
  return v;
}

/* ------------------------------------------------------------------ grafici */
const COL = () => (M.CAT_COL || ["#58a6ff", "#bc8cff", "#3fb950", "#d29922", "#f778ba", "#39c5cf", "#f85149", "#8b949e"]);
/* le prime TORTA_MAX voci con il loro colore fisso, il resto in «Altri» grigio: il colore segue la voce, non la sua posizione nel filtro */
function fette(gruppi) {
  const c = COL(), v = gruppi.slice(0, TORTA_MAX).map((g, i) => ({ nome: g.nome, tot: g.tot, col: c[i % c.length] }));
  const resto = gruppi.slice(TORTA_MAX);
  if (resto.length) v.push({ nome: "Altri (" + resto.length + ")", tot: resto.reduce((t, g) => t + g.tot, 0), col: "var(--tx3)" });
  return v;
}
function torta(vv, tot, anima) {
  const R = 78, r = 46, C = 90;
  let a0 = -Math.PI / 2, p = "";
  for (const f of vv) {
    const fr = tot > 0 ? f.tot / tot : 0;
    if (fr <= 0) continue;
    const a1 = a0 + (fr >= 0.9999 ? 2 * Math.PI - 0.0001 : fr * 2 * Math.PI), g = a1 - a0 > Math.PI ? 1 : 0;
    const P = (rad, a) => (C + rad * Math.cos(a)).toFixed(2) + " " + (C + rad * Math.sin(a)).toFixed(2);
    p += "<path d='M" + P(R, a0) + " A" + R + " " + R + " 0 " + g + " 1 " + P(R, a1) + " L" + P(r, a1) + " A" + r + " " + r + " 0 " + g + " 0 " + P(r, a0)
      + " Z' fill='" + f.col + "' stroke='var(--panel)' stroke-width='2'><title>" + esc(f.nome + ": " + eur0(f.tot) + " (" + numIT(fr * 100) + "%)") + "</title></path>";
    a0 = a1;
  }
  /* LA RIVELAZIONE: un cerchio spesso che si disegna in senso orario da ore 12 e fa da maschera alle fette (stroke-dashoffset con pathLength=100) */
  const maschera = anima ? "<defs><mask id='fo-tm'><circle class='fo-rivela' cx='90' cy='90' r='62' pathLength='100' fill='none' stroke='#fff' stroke-width='124' transform='rotate(-90 90 90)'/></mask></defs>" : "";
  return "<svg viewBox='0 0 180 180' width='200' height='200' role='img' aria-label='Spesa per gruppo di acquisto'>" + maschera + "<g" + (anima ? " mask='url(#fo-tm)'" : "") + ">" + p + "</g>"
    + "<text x='90' y='86' text-anchor='middle' style='font-size:11px;fill:var(--tx3)'>spesa</text>"
    + "<text x='90' y='104' text-anchor='middle' style='font-size:15px;font-weight:700;fill:var(--tx)'>" + esc(eur0(tot)) + "</text></svg>";
}
function colonne(vv, anima) {
  const W = 420, H = 190, pad = 24, base = H - 30, max = Math.max(1, ...vv.map(f => f.tot));
  const lw = (W - pad) / Math.max(1, vv.length), bw = Math.min(46, lw - 10);
  let s = "<line x1='" + pad + "' y1='" + base + "' x2='" + W + "' y2='" + base + "' stroke='var(--line)'/>";
  vv.forEach((f, i) => {
    const h = Math.max(2, f.tot / max * (base - 20)), x = pad + i * lw + (lw - bw) / 2;
    s += "<g" + (anima ? " class='fo-sale' style='animation-delay:" + (i * 70) + "ms'" : "") + "><title>" + esc(f.nome + ": " + eur0(f.tot)) + "</title><path d='M" + x + " " + base + " V" + (base - h + 4) + " Q" + x + " " + (base - h) + " " + (x + 4) + " " + (base - h)
      + " H" + (x + bw - 4) + " Q" + (x + bw) + " " + (base - h) + " " + (x + bw) + " " + (base - h + 4) + " V" + base + " Z' fill='" + f.col + "'/>"
      + "<text x='" + (x + bw / 2) + "' y='" + (base - h - 5) + "' text-anchor='middle' style='font-size:10.5px;fill:var(--tx2)'>" + esc(eur0(f.tot)) + "</text>"
      + "<text x='" + (x + bw / 2) + "' y='" + (base + 14) + "' text-anchor='middle' style='font-size:10.5px;fill:var(--tx2)'>" + esc(f.nome.length > 11 ? f.nome.slice(0, 10) + "…" : f.nome) + "</text></g>";
  });
  return "<svg viewBox='0 0 " + W + " " + H + "' width='100%' style='max-width:520px' role='img' aria-label='Spesa per gruppo di acquisto, a colonne'>" + s + "</svg>";
}
function legenda(vv, tot) {
  return "<div class='lg' style='flex-direction:column;align-items:flex-start;gap:4px'>" + vv.map(f => "<span><i style='background:" + f.col + "'></i>"
    + esc(f.nome) + " <b>" + esc(numIT(tot > 0 ? f.tot / tot * 100 : 0)) + "%</b></span>").join("") + "</div>";
}

/* ------------------------------------------------------------------ pagina */
V.fornitori = function () {
  const h = "<div id='fo-root'>"
    + "<div id='fo-body'></div></div>";
  return { html: h, after: function () { _cache = null; const r = el("fo-root"); if (!r) return; aggancia(r); dipingi(); carica(false); } };
};
const msgHtml = () => S.ui.msg ? "<div class='ft-msg " + (S.ui.msg.ok ? "ok" : "ko") + "' role='status'>" + esc(S.ui.msg.testo) + "</div>" : "";
function dipingi() {
  const box = el("fo-body");
  if (!box) return;
  const y = window.scrollY || 0, f = document.activeElement && document.activeElement.id;
  const ov0 = el("fo-ov"), yo = ov0 ? ov0.scrollTop : 0;
  box.innerHTML = corpo();
  /* la finestra della scheda: la pagina sotto non scorre, e la finestra resta dov'era quando si ridisegna */
  document.body.style.overflow = el("fo-ov") ? "hidden" : "";
  const ov1 = el("fo-ov"); if (ov1 && yo) ov1.scrollTop = yo;
  S.ui.anima = false;
  if (f && el(f) && el(f).tagName === "INPUT" && el(f).type === "search") { const i = el(f); i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (e) { /* senza cursore */ } }
  if (y > 0 && (window.scrollY || 0) !== y) window.scrollTo(0, y);
}
function corpo() {
  const R = S.srv;
  if (!R.dati) return R.errore
    ? "<div class='card' style='padding:18px'>⚠️ Le schede non si sono caricate: " + esc(R.errore) + " <button type='button' class='btn pv-mini' data-fo='ricarica'>Riprova</button></div>"
    : "<div class='card' style='padding:18px'>Carico le schede…</div>";
  const tutti = elenco();
  const f = S.ui.forn && tutti.find(x => x.k === S.ui.forn);
  return "<div" + (f ? " inert" : "") + ">" + msgHtml() + (R.dati.schema_ok ? "" : "<div class='note'>⚠️ Anagrafica, contratti e obiettivi non sono ancora attivi: manca lo schema sul database (lo applica il server con «sync.js --schema»). Gli acquisti per gruppo funzionano lo stesso.</div>")
    + elencoHtml() + aumentiSezioneHtml() + "</div>" + (f ? schedaHtml(f) : "") + nuovoHtml();
}
const FILTRO_SCHEDA = [["", "Tutti"], ["si", "Scheda compilata"], ["no", "Scheda da compilare"]];
const optS = (lista, v) => lista.map(([k, t]) => "<option value='" + k + "'" + (k === v ? " selected" : "") + ">" + esc(t) + "</option>").join("");
function elencoHtml() {
  const U = S.ui;
  const puoNuovo = !!M.puo("accessi") && S.srv.dati.schema_ok;
  return "<div class='card ft-filtri'><div class='ft-barra'><input type='search' id='fo-q' placeholder='Cerca fornitore…' autocomplete='off' value='" + escA(U.cerca) + "'>"
    + (puoNuovo ? "<button type='button' class='btn ok' data-fo='nuovo-fc' title='Crea un fornitore (anche senza fatture) e, se vuoi, il suo costo'>Crea fornitore</button>" : "") + "</div>"
    + "<div class='ft-griglia fo-filtri-g'>"
    + "<label class='fo-c'><span class='fl'>Scheda</span><select id='fo-f-sch'>" + optS(FILTRO_SCHEDA, U.fScheda) + "</select></label>"
    + "<label class='fo-c'><span class='fl'>Spesa minima nel periodo (€)</span><input type='text' id='fo-f-min' inputmode='decimal' placeholder='es. 1000' autocomplete='off' value='" + escA(U.fMin) + "'></label>"
    + "</div></div><div class='fo-prezzi-guida'><p class='sd'>Periodo: " + periodoPrezzi() + ". <b>Rincaro medio</b> confronta acquisti successivi; <b>impatto netto</b> misura quanto hai pagato in più o in meno rispetto al primo prezzo. Apri il fornitore per il dettaglio.</p>" + infoRincari() + "</div>"
    + "<div id='fo-el-r'>" + elencoRisultati() + "</div>";
}
/* Scrivendo nella ricerca si ridisegna solo l'elenco. Gli indicatori si calcolano dopo il primo disegno. */
const COL_EL = { punteggio: a => a?.score, giudizio: a => a?.score, rincaro: a => a?.rincaroMedio, impatto: a => impattoDi(a)?.netto };
function elencoRisultati() {
  const tutti = elenco(), D = S.srv.dati;
  const U = S.ui, q = piega(U.cerca).split(/\s+/).filter(Boolean), min = numDa(U.fMin) || 0;
  const pronta = !!cache().aff;
  if (!pronta) setTimeout(() => { affFornitori(); const r = el("fo-el-r"); if (r) r.innerHTML = elencoRisultati(); }, 0);
  const aff = pronta ? affFornitori() : new Map();
  /* Si cerca ovunque (31/10: via «Cerca in»): nome, prodotti, categorie e gruppi insieme; ogni parola deve esserci */
  const dove = f => f._p + " " + f._pr + " " + f._ct;
  const totAcq = spesaAcquisti();
  let vis = tutti.filter(f => (!q.length || q.every(w => dove(f).indexOf(w) >= 0)) && f.tot >= min
    && (U.fScheda === "si" ? D.schede.has(f.k) : U.fScheda === "no" ? !D.schede.has(f.k) : true));
  /* l'ordine si sceglie cliccando l'intestazione di una colonna: un secondo clic lo inverte. Un valore che manca (fornitore senza punteggio) va
     SEMPRE in fondo, qualunque sia il verso */
  const o = U.ord, dir = o.dir;
  const dc = COL_EL[o.k];
  vis = vis.slice().sort((a, b) => {
    if (dc) {
      const va = dc(aff.get(a.k)), vb = dc(aff.get(b.k));
      if ((va == null) !== (vb == null)) return va == null ? 1 : -1;
      if (va != null && va !== vb) return (va - vb) * dir;
      return b.tot - a.tot || a.nome.localeCompare(b.nome, "it");
    }
    return (o.k === "az" ? a.nome.localeCompare(b.nome, "it") * dir : o.k === "quota" ? (a.tot - b.tot) * dir : o.k === "righe" ? (a.n - b.n) * dir
      : o.k === "scheda" ? ((D.schede.has(a.k) ? 1 : 0) - (D.schede.has(b.k) ? 1 : 0)) * dir : (a.tot - b.tot) * dir) || b.tot - a.tot || a.nome.localeCompare(b.nome, "it");
  });
  const th = (k, lab) => "<th scope='col' data-lab='" + lab + "'" + (o.k === k ? " aria-sort='" + (dir > 0 ? "ascending" : "descending") + "'" : "") + "><button type='button' class='ft-th" + (o.k === k ? " on" : "") + "' data-fo-ord='" + k + "' title='Ordina per " + lab.toLowerCase() + "'>"
    + lab + (o.k === k ? (dir > 0 ? " ↑" : " ↓") : "") + "</button></th>";
  const parte = vis.slice(0, U.mostra);
  const cifra = (f, fn) => { const a = aff.get(f.k); return !pronta ? "<span class='fl'>…</span>" : fn(a); };
  return "<div class='card ft-card'><div class='tw'><table class='rsp tal' aria-label='Confronto fornitori'><thead><tr>" + th("az", "Fornitore")
    + th("rincaro", "Rincaro medio") + th("impatto", "Impatto netto sulla spesa") + th("punteggio", "Punteggio") + th("giudizio", "Giudizio") + th("spesa", "Spesa") + th("quota", "% acquisti") + "</tr></thead><tbody>"
    + parte.map(f => "<tr" + (S.ui.forn === f.k ? " class='ft-on'" : "") + "><td data-lab='Fornitore'><button type='button' class='sa-link' data-fo-apri='" + escA(f.k) + "' aria-label='Apri prezzi di " + escA(f.nome) + "'><b>" + esc(f.nome) + "</b></button></td>"
      + "<td data-lab='Rincaro medio'>" + cifra(f, rincaroHtml) + "</td>"
      + "<td data-lab='Impatto netto sulla spesa'>" + cifra(f, a => diffHtml(impattoDi(a))) + "</td>"
      + "<td data-lab='Punteggio'>" + cifra(f, punteggioHtml) + "</td><td data-lab='Giudizio'>" + cifra(f, giudizioHtml) + "</td>"
      + "<td data-lab='Spesa'>" + eur0(f.tot) + "</td><td data-lab='% acquisti'>" + quotaHtml(f, totAcq) + "</td></tr>").join("")
    + (vis.length ? "" : "<tr><td colspan='7' class='p'>Nessun fornitore corrisponde.</td></tr>") + "</tbody></table></div>"
    + (vis.length > parte.length ? "<button type='button' class='btn pv-mini ft-altre' data-fo='altri'>Mostra altri " + numIT(Math.min(40, vis.length - parte.length), 0) + " (ne restano " + numIT(vis.length - parte.length, 0) + ")</button>" : "")
    + "</div>";
}
function schedaHtml(f) {
  const sez = [["anagrafica", "Anagrafica"], ["variazioni", "Prezzi"], ["gruppi", "Acquisti per gruppo"], ["omaggi", "Omaggi"], ["resi", "Resi" + (resiAperti(f.k) ? " (" + resiAperti(f.k) + ")" : "")]];
  if (S.ui.sez === "costi") S.ui.sez = "anagrafica";   // «Costi fuori fattura» non e' piu' una scheda: i costi stanno sotto l'anagrafica, il tasto verde ne aggiunge uno
  const aggCosto = costiOk() && puoCosti() ? "<button type='button' class='btn ok' data-fo-cnuovo='" + escA(f.nome) + "' title='Aggiungi un costo fuori fattura di questo fornitore'>+ Aggiungi costo</button> " : "";
  /* Una finestra sopra l'elenco, come la scheda prodotto (overlay `sa-ov` + pannello `sa-pan`): gli obiettivi con il raggiungimento stanno subito in cima */
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const ob = S.srv.dati.obiettivi.filter(o => o.chiave === f.k);
  const obTop = ob.length && S.ui.sez === "gruppi" ? "<div style='margin:0 0 12px'><div class='lab' style='margin-bottom:6px'>Obiettivi</div>" + ob.map(o => cardObiettivo(o, f.k, oggi, false)).join("") + "</div>" : "";
  return "<div class='sa-ov' id='fo-ov'><div class='sa-pan" + (S.ui.sez === "variazioni" ? " fo-scheda-prezzi" : "") + (S.ui.anima ? "" : "' style='animation:none") + "' id='fo-scheda' role='dialog' aria-modal='true' aria-labelledby='fo-scheda-titolo'><div style='display:flex;justify-content:space-between;gap:10px;align-items:flex-start;flex-wrap:wrap'>"
    + "<div><div class='lab'>Scheda fornitore</div><h3 id='fo-scheda-titolo' tabindex='-1' style='margin:2px 0 8px'>" + esc(f.nome) + "</h3></div>"
    + "<button type='button' class='btn pv-mini' data-fo='chiudi' aria-label='Chiudi' title='Chiudi (Esc)'>✕</button></div>"
    + obTop
    + "<div class='pv-chips fo-scheda-nav' role='group' aria-label='Sezioni del fornitore'>" + sez.map(([k, t]) => "<button type='button' class='btn pv-mini" + (S.ui.sez === k ? " on" : "") + "' id='fo-sez-" + k + "' data-fo-sez='" + k + "' aria-pressed='" + (S.ui.sez === k) + "'>" + t + "</button>").join(" ") + (S.ui.sez === "anagrafica" ? " " + aggCosto : "") + "</div>"
    + ({ gruppi: gruppiHtml, variazioni: variazioniHtml, anagrafica: anagraficaHtml, omaggi: omaggiHtml, costi: costiHtml, resi: resiHtml }[S.ui.sez] || gruppiHtml)(f) + "</div></div>";
}

/* ---- acquisti per gruppo: un albero che si apre un livello alla volta (categoria > sottocategoria > gruppo > prodotti) */
const PROD_MAX = 40;
function qtaPm(n) {
  const um = [...n.um.values()].sort((a, b) => b.t - a.t), p = um[0], un = p && p.u !== M.UM_ND ? String(p.u).toLowerCase() : "";
  return {
    q: p ? "<b>" + numIT(p.q, p.q < 10 ? 2 : 0) + "</b> " + esc(un || "(unità n.d.)") + (um.length > 1 ? "<span class='p sm' title='" + escA(um.slice(1).map(a => numIT(a.q, a.q < 10 ? 2 : 0) + " " + String(a.u).toLowerCase()).join(", ")) + "'> + altre</span>" : "") : "—",
  };
}
function nodoAlbero(n, liv, padre, path, base, col) {
  const k = path + "\u0001" + n.nome, qp = qtaPm(n), quota = base > 0 ? numIT(n.tot / base * 100) + "%" : "—";
  const nome = liv === 0 ? ((M.emoCat(n.nome) ? M.emoCat(n.nome) + " " : "") + M.nomeVoce("categoria", n.nome))
    : liv === 1 ? (n.nome === "—" ? "—" : (M.emoSub(n.nome) ? M.emoSub(n.nome) + " " : "") + M.nomeVoce("sottocategoria", n.nome, padre))
    : liv === 2 ? (n.nome === "(senza gruppo)" ? n.nome : (M.emoGrp(n.nome) ? M.emoGrp(n.nome) + " " : "") + M.nomeVoce("gruppo", n.nome)) : n.nome;
  const etichetta = liv === 0 ? "<span class='fo-et' style='--c:" + col + "'>" + esc(nome) + "</span>" : "<span class='fo-nm'>" + esc(nome) + "</span>";
  const colonne = "<span class='fo-q'>" + qp.q + "</span><span class='fo-t'><b>" + eur0(n.tot) + "</b></span><span class='fo-p'>" + quota + "</span>";
  if (liv === 3) return "<div class='fo-np'>" + etichetta + colonne + "</div>";
  const figli = [...n.figli.values()].sort((a, b) => b.tot - a.tot);
  const vis = liv === 2 ? figli.slice(0, PROD_MAX) : figli;
  return "<details class='fo-n fo-l" + liv + "' data-fo-n='" + escA(k) + "'" + (S.ui.alb.has(k) ? " open" : "") + "><summary>" + etichetta
    + "<span class='fo-sub p sm'>" + numIT(figli.length, 0) + (liv === 0 ? (figli.length === 1 ? " sottocategoria" : " sottocategorie") : liv === 1 ? (figli.length === 1 ? " gruppo" : " gruppi") : (figli.length === 1 ? " prodotto" : " prodotti")) + "</span>"
    + colonne + "</summary><div class='fo-fg'>"
    + vis.map(f => nodoAlbero(f, liv + 1, liv === 0 ? n.nome : padre, k, n.tot, col)).join("")
    + (figli.length > vis.length ? "<div class='p sm' style='padding:6px 12px'>Primi " + PROD_MAX + " per spesa, su " + numIT(figli.length, 0) + " prodotti.</div>" : "")
    + "</div></details>";
}
function gruppiHtml(f) {
  const alb = perAlbero(f.k), r = M.range(0), tot = alb.tot;
  const cats = [...alb.figli.values()].sort((a, b) => b.tot - a.tot);
  if (!cats.length) return "<div class='sd'>Nessun acquisto di questo fornitore nel periodo scelto.</div>";
  const vv = fette(cats), pal = COL();
  const nGruppi = cats.reduce((t, c) => t + [...c.figli.values()].reduce((u, s) => u + s.figli.size, 0), 0);
  return "<div class='sd'>Dal <b>" + esc(M.dIT(r.from)) + "</b> al <b>" + esc(M.dIT(r.to)) + "</b>: " + eur0(tot) + " in " + numIT(cats.length, 0) + (cats.length === 1 ? " categoria" : " categorie")
    + " e " + numIT(nGruppi, 0) + (nGruppi === 1 ? " gruppo" : " gruppi") + " di acquisto. Clicca una categoria per aprire le sottocategorie, poi i gruppi e i prodotti.</div>"
    + "<div class='pv-chips' style='margin:6px 0'><button type='button' class='btn pv-mini" + (S.ui.forma === "torta" ? " on" : "") + "' data-fo-forma='torta'>◔ Torta</button> "
    + "<button type='button' class='btn pv-mini" + (S.ui.forma === "colonne" ? " on" : "") + "' data-fo-forma='colonne'>▥ Colonne</button></div>"
    + "<div style='display:flex;gap:22px;flex-wrap:wrap;align-items:center;margin-bottom:12px'>" + (S.ui.forma === "torta" ? torta(vv, tot, S.ui.anima) : colonne(vv, S.ui.anima)) + legenda(vv, tot) + "</div>"
    + "<div class='fo-alb'><div class='fo-nh'><span>Voce</span><span class='fo-q'>Quantità</span><span class='fo-t'>Spesa</span><span class='fo-p' title='Quota sul livello sopra'>Quota</span></div>"
    + cats.map((c, i) => nodoAlbero(c, 0, "", f.k, tot, i < TORTA_MAX ? pal[i % pal.length] : "var(--tx3)")).join("") + "</div>"
    + "<div class='sd sm' style='margin-top:6px'>Le quantità non si sommano fra unità diverse: ogni voce mostra l’unità in cui ha speso di più. La quota è sul livello sopra (le categorie sul totale del fornitore).</div>";
}
/* ---- anagrafica e banca */
const CAMPI = [["piva", "Partita IVA"], ["cf", "Codice fiscale"], ["indirizzo", "Indirizzo"], ["telefono", "Telefono"], ["email", "E-mail"], ["pec", "PEC"], ["sito", "Sito"],
  ["referente", "Referente"], ["referente_tel", "Telefono referente"]];
const BANCA = [["iban", "IBAN"], ["banca", "Banca"], ["intestatario", "Intestatario del conto"], ["bic", "BIC"]];
const campo = (id, lab, v, ro) => "<label class='fo-c'><span class='fl'>" + esc(lab) + "</span><input type='text' id='fo-" + id + "' value='" + escA(v == null ? "" : v) + "'" + (ro ? " disabled" : "") + " autocomplete='off'></label>";
function anagraficaHtml(f) {
  const s = S.srv.dati.schede.get(f.k) || {}, ok = S.srv.dati.schema_ok;
  // la P.IVA delle fatture, se la scheda non ce l'ha ancora
  return "<div class='ft-griglia'>" + CAMPI.map(([k, l]) => campo(k, l, s[k], !ok)).join("") + "</div>"
    + "<label class='fo-c ft-sub' style='margin-top:10px'><span class='fl'>Note</span><textarea id='fo-note' rows='3' maxlength='600'" + (ok ? "" : " disabled") + ">" + esc(s.note || "") + "</textarea></label>"
    + "<h4 style='margin:16px 0 6px'>🏦 Dati bancari</h4><div class='ft-griglia'>" + BANCA.map(([k, l]) => campo(k, l, s[k], !ok)).join("") + "</div>"
    + "<div style='margin-top:12px'><button type='button' class='btn' data-fo='salva-scheda'" + (ok && !S.ui.occupato ? "" : " disabled") + ">Salva</button></div>"
    /* D-259 (Walter, 16/11): pagamento, documenti e obiettivi stanno nell'anagrafica, uno sotto l'altro */
    + "<h4 style='margin:22px 0 6px'>💳 Pagamento</h4>" + pagamentoHtml(f)
    + "<h4 style='margin:22px 0 6px'>📎 Documenti</h4>" + documentiHtml(f)
    + "<h4 style='margin:22px 0 6px'>🎯 Obiettivi</h4>" + obiettiviHtml(f)
    + (costiOk() && (costiDi(f.k).length || f.fuori) ? "<h4 style='margin:22px 0 6px'>💶 Costi fuori fattura</h4>" + costiHtml(f) : "");
}

/* ---- pagamento concordato */
function pagamentoHtml(f) {
  const s = S.srv.dati.schede.get(f.k) || {}, ok = S.srv.dati.schema_ok;
  return "<div class='sd'>I giorni di pagamento concordati con il fornitore. Salvandoli, le sue fatture <b>senza scadenza</b> prendono la scadenza concordata "
    + "(fine del mese di arrivo della fattura + giorni). Con «vale sempre» la scadenza concordata sostituisce anche quella scritta nella fattura. "
    + "Le fatture che arriveranno dopo si aggiornano con «Applica alle fatture».</div>"
    + "<div class='ft-griglia'>" + campo("pag_giorni", "Giorni dopo la fine del mese di arrivo", s.pag_giorni, !ok)
    + campo("pag_nota", "Nota sul pagamento", s.pag_nota, !ok) + "</div>"
    + "<label class='ft-inl' style='margin-top:10px'><input type='checkbox' id='fo-pag_sempre'" + (s.pag_sempre ? " checked" : "") + (ok ? "" : " disabled") + "> vale sempre, anche dove la fattura ha già una scadenza</label>"
    + "<div style='margin-top:12px;display:flex;gap:8px;flex-wrap:wrap'><button type='button' class='btn' data-fo='salva-pag'" + (ok && !S.ui.occupato ? "" : " disabled") + ">Salva e aggiorna le fatture</button>"
    + (s.pag_giorni != null ? "<button type='button' class='btn pv-mini' data-fo='applica'" + (S.ui.occupato ? " disabled" : "") + ">Applica alle fatture</button>" : "") + "</div>";
}

/* ---- omaggi: i prodotti in fattura a 0 € ----
   Un omaggio e' una riga di merce con quantita' e totale zero. Il VALORE «regalato» e' una stima dichiarata: la quantita' per il prezzo
   unitario che si e' pagato per lo STESSO prodotto (stesso fornitore, stessa unita'), quello della fattura piu' vicina nel tempo
   (prima la piu' recente prima dell'omaggio, altrimenti la prima dopo). Dove il prodotto non e' mai stato pagato, il valore e' «n/d»
   e non entra nel totale: niente prezzi inventati. */
function omaggiDi(chiave, finestra) {
  const prezzi = new Map();                        // «prodotto|unita» -> [{d, p}] in ordine di data
  const lista = [];
  for (const r of M.righeIn({ from: "2000-01-01", to: "2999-12-31" })) {
    if (r.nc || !r.fornitore || chiaveForn(r.fornitore) !== chiave) continue;
    const q = Number(r.qty) || 0, t = Number(r.totale) || 0, k = M.urChiave(r.descrizione || r.prodotto, r.fornitore) + "|" + M.umNorm(r.unita);
    if (t > 0.004 && q > 0) { let a = prezzi.get(k); if (!a) prezzi.set(k, a = []); a.push({ d: r.data, p: t / q }); }
    else if (Math.abs(t) < 0.005 && q > 0 && r.data >= finestra.from && r.data <= finestra.to) lista.push({ r, k, q });
  }
  const per = new Map();
  for (const { r, k, q } of lista) {
    const a = prezzi.get(k) || [];
    let ref = null;
    for (const x of a) { if (x.d <= r.data) ref = x; else { if (!ref) ref = x; break; } }
    const nome = r.descrizione || r.prodotto || "(senza nome)", u = M.umNorm(r.unita), kk = nome + "|" + u;
    let g = per.get(kk);
    if (!g) per.set(kk, g = { nome, u, q: 0, val: 0, nVal: 0, n: 0, ultimo: "" });
    g.q += q; g.n++;
    if (r.data > g.ultimo) g.ultimo = r.data;
    if (ref) { g.val += q * ref.p; g.nVal++; }
  }
  const voci = [...per.values()].sort((a, b) => b.val - a.val || b.q - a.q);
  return { voci, val: voci.reduce((t, g) => t + g.val, 0), righe: lista.length, senza: voci.filter(g => g.nVal < g.n).length };
}
function omaggiHtml(f) {
  const w = M.range(0), O = omaggiDi(f.k, { from: w.from, to: w.to });
  const sd = "<div class='sd'>Prodotti in fattura a <b>0 €</b>, dal <b>" + esc(M.dIT(w.from)) + "</b> al <b>" + esc(M.dIT(w.to)) + "</b>. Il valore è una stima: quantità × prezzo che hai pagato per lo stesso prodotto dallo stesso fornitore.</div>";
  if (!O.voci.length) return sd + "<div class='fl' style='margin:8px 0'>Nessun omaggio in questo periodo.</div>";
  return sd + "<div class='ft-griglia' style='margin:8px 0'><div class='card' style='padding:10px 12px'><span class='lab'>Valore regalato</span><br><b style='font-size:20px'>" + eur2(O.val) + "</b></div>"
    + "<div class='card' style='padding:10px 12px'><span class='lab'>Righe in omaggio</span><br><b style='font-size:20px'>" + numIT(O.righe, 0) + "</b> <span class='p sm'>su " + numIT(O.voci.length, 0) + (O.voci.length === 1 ? " prodotto" : " prodotti") + "</span></div></div>"
    + "<div class='tw'><table class='rsp tal'><thead><tr><th data-lab='Prodotto'>Prodotto</th><th data-lab='Quantità'>Quantità</th><th data-lab='Valore'>Valore</th><th data-lab='Ultimo'>Ultimo</th></tr></thead><tbody>"
    + O.voci.map(g => "<tr><td data-lab='Prodotto'><b>" + esc(g.nome) + "</b></td><td data-lab='Quantità'>" + numIT(g.q, g.q < 10 ? 2 : 0) + " " + esc(g.u === M.UM_ND ? "" : String(g.u).toLowerCase()) + "</td>"
      + "<td data-lab='Valore'>" + (g.nVal ? eur2(g.val) + (g.nVal < g.n ? " <span class='p sm' title='Una parte delle righe non ha un prezzo di confronto'>parziale</span>" : "") : "<span class='fl' title='Questo prodotto non è mai stato pagato: non si può valorizzare'>n/d</span>") + "</td>"
      + "<td data-lab='Ultimo'>" + esc(M.dIT(g.ultimo)) + "</td></tr>").join("") + "</tbody></table></div>"
    + (O.senza ? "<div class='sd sm' style='margin-top:6px'>" + numIT(O.senza, 0) + (O.senza === 1 ? " prodotto non ha" : " prodotti non hanno") + " un prezzo di confronto (o l’hanno solo in parte): il loro valore non è nel totale.</div>" : "");
}

/* ---- documenti */
const TIPO_DOC = { contratto: "Contratto", listino: "Listino", altro: "Altro" };
const kb = n => (n >= 1048576 ? numIT(n / 1048576) + " MB" : numIT(Math.max(1, n / 1024), 0) + " KB");
function documentiHtml(f) {
  const D = S.srv.dati, doc = D.documenti.filter(d => d.chiave === f.k), ok = D.schema_ok;
  return "<div class='sd'>Contratti, listini e altri documenti del fornitore (PDF o immagine, al massimo 3 MB). Li vede solo chi gestisce gli accessi.</div>"
    + (doc.length ? "<div class='tw'><table class='rsp tal'><thead><tr><th data-lab='Documento'>Documento</th><th data-lab='Tipo'>Tipo</th><th data-lab='Scade'>Scade</th><th data-lab='Caricato'>Caricato</th><th data-lab=''></th></tr></thead><tbody>"
      + doc.map(d => {
        const scad = d.scade ? (d.scade < M.dIT && false ? "" : esc(M.dIT(d.scade))) : "—";
        return "<tr><td data-lab='Documento'><a href='" + escA(API + "?documento=" + d.id) + "' target='_blank' rel='noopener noreferrer'><b>" + esc(d.nome) + "</b></a> <span class='p sm'>" + kb(d.dimensione) + "</span></td>"
          + "<td data-lab='Tipo'>" + esc(TIPO_DOC[d.tipo] || d.tipo) + "</td><td data-lab='Scade'>" + scad + "</td>"
          + "<td data-lab='Caricato'>" + esc(String(d.quando || "").slice(0, 10)) + "</td>"
          + "<td data-lab=''><button type='button' class='btn pv-mini fc-rosso' data-fo-doc-del='" + d.id + "'>Elimina</button></td></tr>";
      }).join("") + "</tbody></table></div>" : "<div class='fl' style='margin:8px 0'>Nessun documento.</div>")
    + (ok ? "<div style='margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end'>"
      + "<label class='fo-c'><span class='fl'>File</span><input type='file' id='fo-file' accept='application/pdf,image/png,image/jpeg'></label>"
      + "<label class='fo-c'><span class='fl'>Tipo</span><select id='fo-doc-tipo'><option value='contratto'>Contratto</option><option value='listino'>Listino</option><option value='altro'>Altro</option></select></label>"
      + "<label class='fo-c'><span class='fl'>Scade il (facoltativo)</span><input type='date' id='fo-doc-scade'></label>"
      + "<button type='button' class='btn' data-fo='carica-doc'" + (S.ui.occupato ? " disabled" : "") + ">Carica</button></div>" : "");
}

/* ---- obiettivi e monitoraggio */
/* la scheda di un obiettivo: quanto fatto, quanto atteso a oggi, stato. `azioni` = pulsanti Modifica/Elimina */
function cardObiettivo(o, chiave, oggi, azioni) {
    const fatto = consumo(o, chiave), pc = o.valore > 0 ? fatto / o.valore * 100 : 0;
    const gg = Math.max(1, M.dparse(o.a) - M.dparse(o.da)) / 864e5 + 1, tr = Math.min(gg, Math.max(0, (M.dparse(oggi) - M.dparse(o.da)) / 864e5 + 1));
    const atteso = oggi < o.da ? 0 : oggi > o.a ? 100 : tr / gg * 100, finito = oggi > o.a;
    const stato = pc >= 100 ? ["raggiunto", "g"] : finito ? ["non raggiunto", "a"] : atteso === 0 ? ["non iniziato", "m"] : pc + 0.5 >= atteso ? ["in linea", "g"] : ["in ritardo", "a"];
    const u = o.grandezza === "spesa" ? "€" : String(o.unita).toLowerCase(), fmt = v => o.grandezza === "spesa" ? eur0(v) : numIT(v, v < 10 ? 2 : 0) + " " + u;
    return "<div class='card' style='padding:10px 12px;margin-bottom:8px'><div style='display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap'>"
      + "<b>" + esc(o.descrizione) + "</b><span class='pill " + stato[1] + "'>" + stato[0] + "</span></div>"
      + "<div class='p sm'>" + esc(M.dIT(o.da)) + " – " + esc(M.dIT(o.a)) + (o.gruppo ? " · " + esc(o.gruppo) : " · tutti gli acquisti") + "</div>"
      + "<div style='margin:6px 0 2px'>" + M.bar(pc, 100, pc >= 100 ? "var(--ok)" : "var(--acc)") + "</div>"
      + "<div><b>" + esc(fmt(fatto)) + "</b> di " + esc(fmt(o.valore)) + " · <b>" + numIT(pc, 0) + "%</b>"
      + (!finito && oggi >= o.da && pc < 100 ? " <span class='p sm'>(a oggi se ne attende " + numIT(atteso, 0) + "%; mancano " + esc(fmt(Math.max(0, o.valore - fatto))) + ")</span>" : "") + "</div>"
      + (azioni ? "<div style='margin-top:6px'><button type='button' class='btn pv-mini' data-fo-ob-mod='" + o.id + "' title='Modifica' aria-label='Modifica'>✏️</button> <button type='button' class='btn pv-mini fc-rosso' data-fo-ob-del='" + o.id + "'>Elimina</button></div>" : "") + "</div>";
}
function obiettiviHtml(f) {
  const D = S.srv.dati, ob = D.obiettivi.filter(o => o.chiave === f.k), ok = D.schema_ok, oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const gruppi = perGruppo(f.k, { from: M.START ? M.isoD(M.START) : "2000-01-01", to: M.range(0).to }).gruppi.map(g => g.nome);
  const corpoOb = ob.map(o => cardObiettivo(o, f.k, oggi, true)).join("");
  const F = S.ui.formObb;
  return "<div class='sd'>Un obiettivo dice quanto vuoi comprare da questo fornitore in un periodo (in quantità di un gruppo, o in spesa). Il monitoraggio lo confronta con le fatture ricevute.</div>"
    + (corpoOb || "<div class='fl' style='margin:8px 0'>Nessun obiettivo.</div>")
    + (ok ? (F ? formObiettivo(F, gruppi) : "<button type='button' class='btn' data-fo='nuovo-ob'>+ Nuovo obiettivo</button>") : "");
}
function formObiettivo(F, gruppi) {
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  return "<div class='card' style='padding:12px 14px;margin-top:8px'><b>" + (F.id ? "Modifica l’obiettivo" : "Nuovo obiettivo") + "</b><div class='ft-griglia' style='margin-top:8px'>"
    + campo("ob-descrizione", "Descrizione (es. 500 bottiglie di rosso)", F.descrizione)
    + "<label class='fo-c'><span class='fl'>In</span><select id='fo-ob-grandezza'><option value='quantita'" + (F.grandezza === "spesa" ? "" : " selected") + ">quantità</option><option value='spesa'" + (F.grandezza === "spesa" ? " selected" : "") + ">spesa (€)</option></select></label>"
    + campo("ob-valore", "Da raggiungere", F.valore)
    + campo("ob-unita", "Unità (KG, PZ, LT…)", F.unita || "PZ")
    + "<label class='fo-c'><span class='fl'>Gruppo (vuoto = tutti)</span><input type='text' id='fo-ob-gruppo' list='fo-gruppi' value='" + escA(F.gruppo || "") + "'><datalist id='fo-gruppi'>" + gruppi.map(g => "<option value='" + escA(g) + "'>").join("") + "</datalist></label>"
    + "<label class='fo-c'><span class='fl'>Dal</span><input type='date' id='fo-ob-da' value='" + escA(F.da || oggi.slice(0, 4) + "-01-01") + "'></label>"
    + "<label class='fo-c'><span class='fl'>Al</span><input type='date' id='fo-ob-a' value='" + escA(F.a || oggi.slice(0, 4) + "-12-31") + "'></label></div>"
    + "<div style='margin-top:10px;display:flex;gap:8px'><button type='button' class='btn' data-fo='salva-ob'" + (S.ui.occupato ? " disabled" : "") + ">Salva</button><button type='button' class='btn pv-mini' data-fo='annulla-ob'>Annulla</button></div></div>";
}

/* ---- I RESI AL FORNITORE (22/11, Walter: «prevedere per il fornitore la possibilita' di gestire i resi, ad esempio la mozzarella»).
   Un reso si registra quando si decide di restituire la merce e si segue fino all'accredito: da ritirare -> reso -> accreditato. Il totale «da recuperare» e' quanto si
   aspetta di riavere (importo atteso) dei resi non ancora accreditati. Solo livello 1, come la scheda. */
const STATO_RESO = { da_ritirare: ["Da ritirare", "a"], reso: ["Reso, in attesa di accredito", "m"], accreditato: ["Accreditato", "g"] };
const SUCCESSIVO = { da_ritirare: "reso", reso: "accreditato" };
const resiDi = k => (S.srv.dati && S.srv.dati.resi ? S.srv.dati.resi : []).filter(r => r.chiave === k);
const resiAperti = k => resiDi(k).filter(r => r.stato !== "accreditato").length;
function resiHtml(f) {
  const D = S.srv.dati, ok = D.schema_ok && D.resi_ok;
  const tutti = resiDi(f.k), U = S.ui, l = U.soloAperti ? tutti.filter(r => r.stato !== "accreditato") : tutti;
  const daRecuperare = tutti.filter(r => r.stato !== "accreditato").reduce((t, r) => t + (r.importo || 0), 0);
  const accreditato = tutti.filter(r => r.stato === "accreditato").reduce((t, r) => t + (r.credito || 0), 0);
  const F = U.formReso;
  return "<div class='sd'>I resi di merce non conforme (la mozzarella arrivata calda, una cassa rotta): si registrano quando decidi di restituirla e si seguono fino alla nota di credito. "
    + "Quando la nota arriva in fattura la ritrovi anche nelle «Note di credito» del prodotto.</div>"
    + (!ok ? "<div class='note'>⚠️ I resi non sono ancora attivi su questo database: manca lo schema (lo applica il server con «sync.js --schema»).</div>" : "")
    + (tutti.length ? "<div class='ft-griglia' style='margin:8px 0'><div class='card' style='padding:10px 12px'><span class='fl'>Da recuperare</span><div><b>" + eur2(daRecuperare) + "</b></div><div class='p sm'>"
      + resiAperti(f.k) + (resiAperti(f.k) === 1 ? " reso aperto" : " resi aperti") + "</div></div>"
      + "<div class='card' style='padding:10px 12px'><span class='fl'>Già accreditato</span><div><b>" + eur2(accreditato) + "</b></div><div class='p sm'>"
      + tutti.filter(r => r.stato === "accreditato").length + " chiusi</div></div></div>"
      + "<label class='ft-inl' style='margin:4px 0'><input type='checkbox' id='fo-reso-aperti'" + (U.soloAperti ? " checked" : "") + "> mostra solo quelli ancora aperti</label>" : "")
    + (l.length ? "<div class='tw'><table class='rsp tal'><thead><tr><th data-lab='Data'>Data</th><th data-lab='Prodotto'>Prodotto</th><th data-lab='Quantità'>Quantità</th><th data-lab='Atteso'>Atteso</th><th data-lab='Stato'>Stato</th><th></th></tr></thead><tbody>"
      + l.map(r => {
        const st = STATO_RESO[r.stato] || [r.stato, "m"], prox = SUCCESSIVO[r.stato];
        return "<tr><td data-lab='Data'>" + esc(M.dIT(r.data)) + "</td>"
          + "<td data-lab='Prodotto'><b>" + esc(r.prodotto) + "</b>" + (r.motivo ? "<div class='p sm'>" + esc(r.motivo) + "</div>" : "") + (r.nota ? "<div class='p sm fl'>" + esc(r.nota) + "</div>" : "") + "</td>"
          + "<td data-lab='Quantità'>" + (r.quantita != null ? numIT(r.quantita, r.quantita < 10 ? 2 : 0) + " " + esc(String(r.unita || "").toLowerCase()) : "<span class='fl'>—</span>") + "</td>"
          + "<td data-lab='Atteso'>" + (r.importo != null ? eur2(r.importo) : "<span class='fl'>—</span>") + (r.stato === "accreditato" && r.credito != null ? "<div class='p sm up'>accreditati " + eur2(r.credito) + "</div>" : "") + "</td>"
          + "<td data-lab='Stato'><span class='pill " + st[1] + "'>" + esc(st[0]) + "</span></td>"
          + "<td>" + (ok ? (prox ? "<button type='button' class='btn pv-mini' data-fo-reso-avanza='" + r.id + "' title='Passa a: " + esc(STATO_RESO[prox][0]) + "'>→ " + esc(STATO_RESO[prox][0].split(",")[0]) + "</button> " : "")
            + "<button type='button' class='btn pv-mini' data-fo-reso-mod='" + r.id + "' title='Modifica' aria-label='Modifica'>✏️</button>" : "") + "</td></tr>";
      }).join("") + "</tbody></table></div>" : "<div class='fl' style='margin:8px 0'>" + (tutti.length ? "Nessun reso aperto." : "Nessun reso registrato per questo fornitore.") + "</div>")
    + (ok ? (F ? formResoHtml(F, f) : "<div style='margin-top:10px'><button type='button' class='btn ok' data-fo='nuovo-reso'>+ Registra un reso</button></div>") : "");
}
function formResoHtml(F, f) {
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const prodotti = [...new Set(righeAff().righe.filter(r => chiaveForn(r.fornitore) === f.k).map(r => r.prodotto).filter(Boolean))].sort((a, b) => a.localeCompare(b, "it"));
  const c = (id, lab, v, extra) => "<label class='fo-c'><span class='fl'>" + esc(lab) + "</span><input type='text' id='fo-rs-" + id + "' value='" + escA(v == null ? "" : v) + "' autocomplete='off'" + (extra || "") + "></label>";
  return "<div class='card' style='padding:12px 14px;margin-top:8px'><b>" + (F.id ? "Modifica il reso" : "Nuovo reso") + "</b><div class='ft-griglia' style='margin-top:8px'>"
    + "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Prodotto (scegli fra quelli di questo fornitore o scrivilo)</span><input type='text' id='fo-rs-prodotto' list='fo-rs-l' value='" + escA(F.prodotto || "") + "' maxlength='200' autocomplete='off' placeholder='es. Mozzarella fior di latte'>"
    + "<datalist id='fo-rs-l'>" + prodotti.map(p => "<option value='" + escA(p) + "'>").join("") + "</datalist></label>"
    + c("quantita", "Quantità", F.quantita, " inputmode='decimal' placeholder='es. 5'") + c("unita", "Unità (KG, PZ…)", F.unita, " maxlength='20'")
    + "<label class='fo-c'><span class='fl'>Data</span><input type='date' id='fo-rs-data' value='" + escA(F.data || oggi) + "' max='" + oggi + "'></label>"
    + c("importo", "Importo atteso (€)", F.importo, " inputmode='decimal' placeholder='quanto pensi di riavere'")
    + "<label class='fo-c'><span class='fl'>Stato</span><select id='fo-rs-stato'>" + Object.keys(STATO_RESO).map(k => "<option value='" + k + "'" + ((F.stato || "da_ritirare") === k ? " selected" : "") + ">" + esc(STATO_RESO[k][0]) + "</option>").join("") + "</select></label>"
    + ((F.stato || "") === "accreditato" ? c("credito", "Importo accreditato (€) — vuoto = come l'atteso", F.credito, " inputmode='decimal'") : "")
    + "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Motivo</span><input type='text' id='fo-rs-motivo' value='" + escA(F.motivo || "") + "' maxlength='300' autocomplete='off' placeholder='es. arrivata calda, confezione aperta'></label>"
    + "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Nota (facoltativa)</span><input type='text' id='fo-rs-nota' value='" + escA(F.nota || "") + "' maxlength='400' autocomplete='off'></label></div>"
    + "<div style='margin-top:10px;display:flex;gap:8px;flex-wrap:wrap'><button type='button' class='btn' data-fo='salva-reso'" + (S.ui.occupato ? " disabled" : "") + ">Salva</button>"
    + "<button type='button' class='btn pv-mini' data-fo='annulla-reso'>Annulla</button>"
    + (F.id ? "<button type='button' class='btn pv-mini fc-rosso' data-fo='elimina-reso'>Elimina questo reso</button>" : "") + "</div>"
    + "<div class='p sm' id='fo-rs-esito' role='status'>" + esc(F.errore || "") + "</div></div>";
}
function leggiReso() {
  const F = S.ui.formReso, v = id => { const e = el("fo-rs-" + id); return e ? e.value : undefined; };
  for (const k of ["prodotto", "quantita", "unita", "data", "importo", "stato", "credito", "motivo", "nota"]) { const x = v(k); if (x !== undefined) F[k] = x; }
  return F;
}
function corpoReso(nome) {
  const F = leggiReso(), q = String(F.quantita == null ? "" : F.quantita).trim(), im = String(F.importo == null ? "" : F.importo).trim(), cr = String(F.credito == null ? "" : F.credito).trim();
  const n = t => (t === "" ? null : numDaF(t));
  const quantita = n(q), importo = n(im), credito = n(cr);
  if (!String(F.prodotto || "").trim()) return { errore: "scrivi il prodotto" };
  if ((q !== "" && !(quantita > 0)) || (im !== "" && !(importo >= 0)) || (cr !== "" && !(credito >= 0))) return { errore: "quantità e importi: numeri validi (importi da 0 in su, quantità maggiore di zero)" };
  return { corpo: { azione: "reso", id: F.id || undefined, fornitore: nome, prodotto: F.prodotto, quantita, unita: F.unita || null, data: F.data, motivo: F.motivo || null,
    importo, stato: F.stato || "da_ritirare", credito, nota: F.nota || null } };
}

/* ---- la sezione «Costi fuori fattura» di un fornitore: elenco dei suoi costi, con la matita per cambiarli */
function costiHtml(f) {
  const l = costiDi(f.k), w = M.range(0), scrive = puoCosti();
  const tot = l.reduce((t, c) => t + CE.importoIn(c, w.from, w.to), 0);
  return "<div class='sd'>I costi che questo fornitore non manda come fattura elettronica (fitto, polizza, canone, rate…). Quello che cade nel periodo scelto in alto entra nel <b>Conto economico</b> "
    + "(nei «Costi fissi e struttura»), nell'EBITDA e nel Budget, e in <b>Articoli</b> sotto Servizi. Una bolletta che arriva già come fattura <b>non va ripetuta</b> qui.</div>"
    + (l.length ? "<div class='sd' style='margin:6px 0'>Nel periodo: <b>" + eur2(tot) + "</b></div>"
      + "<div class='tw'><table class='rsp tal'><thead><tr><th data-lab='Costo'>Costo</th><th data-lab='Importo'>Importo</th><th data-lab='Quando'>Quando</th><th data-lab='Nel periodo'>Nel periodo</th><th></th></tr></thead><tbody>"
      + l.map(c => {
        const imp = CE.importoIn(c, w.from, w.to), ns = CE.scadenze(c, w.from, w.to).length;
        const quando = c.frequenza === "date" ? (c.date || []).map(d => esc(M.dIT(d))).join(", ") : esc(CE.NOME_FREQ[c.frequenza]) + (c.frequenza !== "una_volta" ? " dal " + esc(M.dIT(c.inizio)) : " · " + esc(M.dIT(c.inizio))) + (c.fine && c.frequenza !== "una_volta" ? " al " + esc(M.dIT(c.fine)) : "");
        return "<tr><td data-lab='Costo'><b>" + esc(c.descrizione) + "</b><div class='p sm'>" + esc(CE.sottoDi(c)) + (c.nota ? " · " + esc(c.nota) : "") + "</div></td>"
          + "<td data-lab='Importo'><b>" + eur2(c.importo) + "</b></td><td data-lab='Quando'>" + quando + "</td>"
          + "<td data-lab='Nel periodo'>" + (imp > 0 ? "<b>" + eur2(imp) + "</b>" + (ns > 1 ? " <span class='p sm'>(" + ns + " volte)</span>" : "") : "<span class='fl'>—</span>") + "</td>"
          + "<td>" + (scrive ? "<button type='button' class='btn pv-mini' data-fo-cmod='" + c.id + "' title='Modifica' aria-label='Modifica'>✏️</button>" : "") + "</td></tr>";
      }).join("") + "</tbody></table></div>" : "<div class='fl' style='margin:8px 0'>Nessun costo registrato per questo fornitore.</div>")
    + (scrive ? "<div style='margin-top:10px'><button type='button' class='btn' data-fo-cnuovo='" + escA(f.nome) + "'>+ Nuovo costo</button></div>" : "");
}

/* ---- LA FINESTRA UNICA «+ Fornitore / costo» (19/11): anagrafica e dati economici nello stesso modulo. Si apre per un fornitore nuovo, o per un costo di un fornitore che c'e' gia'. */
const NUOVA = "__nuova__";
function sottoOpz(F) {
  const ora = F.sotto && F.sotto !== NUOVA ? F.sotto : "";
  const nomi = CE.sottocategorie(costiLista().concat(ora ? [{ sottocategoria: ora }] : []));
  return nomi.map(n => "<option value='" + escA(n) + "'" + (piega(ora) === piega(n) ? " selected" : "") + ">" + esc(n) + "</option>").join("")
    + "<option value='" + NUOVA + "'" + (F.sotto === NUOVA ? " selected" : "") + ">+ Crea una sottocategoria nuova…</option>";
}
/* le voci del Conto economico fra cui scegliere: le nature di base e quelle gia' usate dai costi (19/11: «altre voci in dove va nel centro economico») */
function vociCE() {
  const m = new Map();
  for (const n of CE.NATURE) m.set(piega(n), n);
  for (const c of costiLista()) { const v = c.voce && String(c.voce).trim(); if (v && !m.has(piega(v))) m.set(piega(v), v); }
  return [...m.values()];
}
const numDaF = t => { const v = String(t == null ? "" : t).trim().replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."); return v !== "" && isFinite(v) ? Number(v) : NaN; };
const cmp = (id, lab, v, extra) => "<label class='fo-c'><span class='fl'>" + esc(lab) + "</span><input type='text' id='nf-" + id + "' value='" + escA(v == null ? "" : v) + "' autocomplete='off'" + (extra || "") + "></label>";
function nuovoHtml() {
  const F = S.ui.nuovo;
  if (!F) return "";
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const solo = !!F.soloCosto;
  const dateList = F.date || [];
  const freq = F.frequenza || "mensile";
  const voci = vociCE();
  return "<div class='sa-ov' id='nf-ov'><div class='sa-pan' id='nf-pan' role='dialog' aria-modal='true' style='animation:none'>"
    + "<div style='display:flex;justify-content:space-between;gap:10px;align-items:flex-start'><div><div class='lab'>" + (F.idCosto ? "Modifica il costo" : solo ? "Nuovo costo" : "Nuovo fornitore / costo") + "</div>"
    + "<h3 style='margin:2px 0 8px'>" + (solo ? esc(F.nome) : "Fornitore e costo insieme") + "</h3></div><button type='button' class='btn pv-mini' data-fo='nf-chiudi' aria-label='Chiudi' title='Chiudi (Esc)'>✕</button></div>"
    + (solo ? "" : "<h4 style='margin:10px 0 6px'>🏢 Anagrafica</h4><div class='ft-griglia'>"
      + "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Nome del fornitore</span><input type='text' id='nf-nome' list='nf-forn-l' maxlength='300' value='" + escA(F.nome || "") + "' autocomplete='off' placeholder='nuovo, o scegli uno che c’è già'>"
      + "<datalist id='nf-forn-l'>" + elenco().map(f => "<option value='" + escA(f.nome) + "'>").join("") + "</datalist></label>"
      + CAMPI.map(([k, l]) => cmp(k, l, F[k])).join("") + BANCA.map(([k, l]) => cmp(k, l, F[k])).join("")
      + "<label class='fo-c'><span class='fl'>Paga a (giorni)</span><input type='text' id='nf-pag_giorni' inputmode='numeric' maxlength='3' value='" + escA(F.pag_giorni == null ? "" : F.pag_giorni) + "' autocomplete='off'></label></div>")
    + (solo ? "" : "<h4 style='margin:16px 0 6px'>📎 Documento <span class='p sm'>(facoltativo: contratto, listino… PDF o immagine, fino a 3 MB; gli altri li aggiungi dalla scheda appena creata)</span></h4>"
      + "<div style='display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end'><label class='fo-c'><span class='fl'>File</span><input type='file' id='nf-docfile' accept='application/pdf,image/png,image/jpeg'></label>"
      + "<label class='fo-c'><span class='fl'>Tipo</span><select id='nf-doctipo'><option value='contratto'>Contratto</option><option value='listino'>Listino</option><option value='altro'>Altro</option></select></label></div>")
    + "<h4 style='margin:16px 0 6px'>💶 Costo " + (solo ? "" : "<span class='p sm'>(facoltativo: lascia vuoto l’importo per creare solo il fornitore)</span>") + "</h4>"
    + "<div class='ft-griglia'>"
    + "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Che tipo di spesa è? <span class='p sm'>(finisce in Servizi, e la ritrovi in Articoli)</span></span><select id='nf-sotto'>" + sottoOpz(F) + "</select></label>"
    + (F.sotto === NUOVA ? "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Nome del nuovo tipo (es. «Leasing», «Abbonamenti»)</span><input type='text' id='nf-sotto-nuova' value='" + escA(F.sottoNuova || "") + "' maxlength='80' autocomplete='off'></label>" : "")
    + cmp("descrizione", "Descrizione (es. «Polizza incendio»)", F.descrizione, " maxlength='200'")
    + cmp("importo", "Importo (€)" + (freq === "date" ? " di ogni rata" : ""), F.importo, " inputmode='decimal' placeholder='es. 1200,00'")
    + "<label class='fo-c'><span class='fl'>Ogni quanto</span><select id='nf-freq'>" + CE.FREQUENZE.map(f => "<option value='" + f + "'" + (freq === f ? " selected" : "") + ">" + esc(CE.NOME_FREQ[f]) + "</option>").join("") + "</select></label>"
    + (freq === "date" ? "" : "<label class='fo-c'><span class='fl'>" + (freq === "una_volta" ? "Data" : "A partire dal") + "</span><input type='date' id='nf-inizio' value='" + escA(F.inizio || oggi) + "'></label>")
    + (freq === "date" ? "<div style='grid-column:1/-1'><div class='fl'>Date di scadenza delle rate <span class='p sm'>(scegli dal calendario e premi «Aggiungi»)</span></div>"
      + "<div style='display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:4px 0'><input type='date' id='nf-nuovadata' value=''><button type='button' class='btn pv-mini' data-fo='nf-adddata'>+ Aggiungi la data</button></div>"
      + (dateList.length ? "<div class='pv-chips'>" + dateList.slice().sort().map(d => "<span class='pill m'>" + esc(M.dIT(d)) + " <button type='button' class='or-x' data-fo-nf-deldata='" + escA(d) + "' title='Togli questa data' aria-label='Togli la data'>✕</button></span>").join(" ") + "</div>"
        + "<div class='p sm' style='margin-top:4px'>" + dateList.length + (dateList.length === 1 ? " rata" : " rate") + (numDaF(F.importo) > 0 ? " da " + eur2(numDaF(F.importo)) + " = " + eur2(numDaF(F.importo) * dateList.length) + " in tutto" : "") + "</div>" : "<div class='fl'>Nessuna data ancora.</div>") + "</div>" : "")
    + "<label class='fo-c' style='grid-column:1/-1'><span class='fl'>Nota (facoltativa)</span><input type='text' id='nf-nota' value='" + escA(F.nota || "") + "' maxlength='400' autocomplete='off'></label>"
    + "<details class='co-altre' style='grid-column:1/-1'" + (F.fine || F.giorno || F.voce || F.natura ? " open" : "") + "><summary>Altre opzioni <span class='p sm'>fine, giorno del mese, conto economico</span></summary><div class='ft-griglia' style='margin-top:8px'>"
    + (freq === "una_volta" || freq === "date" ? "" : "<label class='fo-c'><span class='fl'>Finisce il (vuoto = non finisce)</span><input type='date' id='nf-fine' value='" + escA(F.fine || "") + "'></label>"
      + cmp("giorno", "Giorno del mese (vuoto = come la data)", F.giorno, " inputmode='numeric' maxlength='2' placeholder='es. 5'"))
    + "<label class='fo-c'><span class='fl'>Dove va nel Conto economico</span><select id='nf-natura'><option value=''>Come la voce (" + esc(CE.tipoDi({ tipo: CE.tipoDaSotto(F.sotto && F.sotto !== NUOVA ? F.sotto : (F.sottoNuova || "")) }).natura) + ")</option>"
    + voci.map(n => "<option value='" + escA(n) + "'" + (F.natura === n ? " selected" : "") + ">" + esc(n) + "</option>").join("") + "<option value='" + NUOVA + "'" + (F.natura === NUOVA ? " selected" : "") + ">+ Nuova voce…</option></select></label>"
    + (F.natura === NUOVA ? cmp("natura-nuova", "Nome della nuova voce", F.naturaNuova, " maxlength='80'") : "")
    + cmp("voce", "Nome della riga nel Conto economico", F.voce, " maxlength='80' placeholder='vuoto = come il tipo di spesa'")
    + "</div></details></div>"
    + fileCostoHtml(F)
    + "<div class='co-avviso' style='margin-top:10px'>⚠ Se arriva anche come fattura elettronica (una bolletta) <b>non scriverlo qui</b>: sarebbe contato due volte.</div>"
    + "<div style='margin-top:12px;display:flex;gap:8px;flex-wrap:wrap'><button type='button' class='btn' data-fo='nf-salva'" + (S.ui.occupato ? " disabled" : "") + ">Salva</button>"
    + "<button type='button' class='btn pv-mini' data-fo='nf-chiudi'>Annulla</button>"
    + (F.idCosto ? "<button type='button' class='btn pv-mini fc-rosso' data-fo='nf-elimina'>Elimina questo costo</button>" : "") + "</div>"
    + "<div class='p sm' id='nf-esito' role='status'>" + esc(F.errore || "") + "</div></div></div>";
}
/* i file di un costo (polizza, ricevuta, fattura estera): si aggiungono dopo aver salvato il costo */
const kbC = n => (n >= 1048576 ? numIT(n / 1048576, 1) + " MB" : numIT(Math.max(1, Math.round(n / 1024)), 0) + " KB");
function fileCostoHtml(F) {
  if (!F.idCosto) return "<div class='p sm' style='margin-top:10px'>I file (polizza, ricevuta, fattura estera) si aggiungono dopo aver salvato il costo.</div>";
  const c = costiLista().find(x => x.id === F.idCosto), docs = (c && c.documenti) || [];
  return "<div style='margin-top:10px'><div class='fl'>File del costo</div>"
    + (docs.length ? docs.map(d => "<div class='co-doc'><a href='" + escA(API_C + "?documento=" + d.id) + "' target='_blank' rel='noopener noreferrer'><b>📎 " + esc(d.nome) + "</b></a> <span class='p sm'>" + kbC(d.dimensione) + "</span>"
      + " <button type='button' class='btn pv-mini' data-fo-nf-docdel='" + d.id + "'>Togli</button></div>").join("") : "<div class='fl'>Nessun file.</div>")
    + "<div style='margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;align-items:center'><input type='file' id='nf-file' accept='application/pdf,image/png,image/jpeg'>"
    + "<button type='button' class='btn pv-mini' data-fo='nf-doc'" + (S.ui.occupato ? " disabled" : "") + ">Carica il file</button></div><div class='p sm'>PDF, PNG o JPG, fino a 3 MB.</div></div>";
}
/* legge i campi del modulo e li rimette nello stato (cosi' un ridisegno non perde cio' che e' stato scritto) */
function leggiNuovo() {
  const F = S.ui.nuovo, v = id => { const e = el("nf-" + id); return e ? e.value : undefined; };
  const campi = ["nome", "descrizione", "importo", "nota", "giorno", "fine", "inizio", "voce", "sotto-nuova", "natura-nuova", "pag_giorni"].concat(CAMPI.map(c => c[0]), BANCA.map(c => c[0]));
  for (const k of campi) { const x = v(k); if (x !== undefined) F[k === "sotto-nuova" ? "sottoNuova" : k === "natura-nuova" ? "naturaNuova" : k] = x; }
  const sf = v("sotto"), fr = v("freq"), na = v("natura");
  if (sf !== undefined) F.sotto = sf; if (fr !== undefined) F.frequenza = fr; if (na !== undefined) F.natura = na;
  return F;
}
function salvaNuovo() {
  const F = leggiNuovo(), solo = !!F.soloCosto;
  const ko = m => { F.errore = "⚠ " + m; dipingi(); };
  const nome = String(F.nome || "").trim().replace(/\s+/g, " ");
  if (!nome) return ko("scrivi il nome del fornitore");
  if (!chiaveForn(nome)) return ko("il nome deve avere lettere o cifre");
  const haImporto = String(F.importo || "").trim() !== "";
  if (solo && !haImporto) return ko("scrivi l’importo");
  /* le voci di Conto economico nuove: il nome scritto diventa la voce della riga */
  let natura = F.natura, voce = String(F.voce || "").trim();
  if (natura === NUOVA) { const nn = String(F.naturaNuova || "").trim(); if (!nn) return ko("scrivi il nome della nuova voce"); voce = voce || nn; natura = ""; }
  let corpoC = null;
  if (haImporto) {
    const imp = numDaF(F.importo);
    const nomeSotto = F.sotto === NUOVA ? String(F.sottoNuova || "").trim() : F.sotto;
    if (F.sotto === NUOVA && !nomeSotto) return ko("scrivi il nome della nuova sottocategoria");
    const g = String(F.giorno == null ? "" : F.giorno).trim(), fr = F.frequenza || "mensile";
    const x = { descrizione: F.descrizione, importo: isNaN(imp) ? NaN : imp, frequenza: fr, inizio: fr === "date" ? undefined : F.inizio, fine: fr === "una_volta" || fr === "date" ? "" : (F.fine || ""),
      giorno: fr === "una_volta" || fr === "date" || g === "" ? null : Number(g), sottocategoria: nomeSotto, voce, natura: natura || "", nota: F.nota, date: fr === "date" ? (F.date || []) : undefined };
    const v = CE.valida(x);
    if (v.errore) return ko(v.errore);
    corpoC = Object.assign({ azione: "costo", id: F.idCosto || undefined, fornitore: nome }, v.costo);
  }
  const giorni = String(F.pag_giorni == null ? "" : F.pag_giorni).trim();
  if (giorni !== "" && (!/^\d+$/.test(giorni) || Number(giorni) > 365)) return ko("i giorni di pagamento sono un numero da 0 a 365");
  S.ui.occupato = true; F.errore = "salvo…"; dipingi();
  /* prima l'anagrafica (solo se non e' «solo costo»), poi il costo: se il costo e' sbagliato il fornitore resta comunque creato */
  const prima = solo || !S.srv.dati.schema_ok ? Promise.resolve() : (() => {
    const c = { azione: "scheda", fornitore: nome };
    const esist = S.srv.dati.schede.get(chiaveForn(nome)) || {};
    for (const [k] of CAMPI.concat(BANCA)) { const nuovo = String(F[k] == null ? "" : F[k]).trim(); c[k] = nuovo !== "" ? nuovo : (esist[k] == null ? "" : esist[k]); }
    c.note = esist.note || "";
    if (giorni !== "") { c.pag_giorni = Number(giorni); c.pag_fine_mese = true; c.pag_sempre = !!esist.pag_sempre; c.pag_nota = esist.pag_nota || ""; }
    else if (esist.pag_giorni != null) { c.pag_giorni = esist.pag_giorni; c.pag_fine_mese = true; c.pag_sempre = !!esist.pag_sempre; c.pag_nota = esist.pag_nota || ""; }
    return posta(c);
  })();
  const fd = !solo && el("nf-docfile") && el("nf-docfile").files && el("nf-docfile").files[0];
  if (fd && fd.size > 3 * 1024 * 1024) return ko("il documento supera i 3 MB");
  const doc = fd ? new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => no(new Error("file non leggibile")); r.readAsDataURL(fd); })
    .then(b64 => posta({ azione: "documento", fornitore: nome, nome: fd.name, tipo: (el("nf-doctipo") || {}).value || "altro", mime: fd.type, base64: b64 })) : null;
  return prima.then(() => doc).then(() => corpoC ? apiC(corpoC).then(j => { applicaC(j); return j; }) : null)
    .then(j => {
      S.ui.nuovo = null;
      S.ui.forn = chiaveForn(nome); S.ui.sez = "anagrafica"; S.ui.anima = true;
      S.ui.msg = { ok: true, testo: (solo ? "" : "Fornitore «" + nome + "» salvato. ") + (corpoC ? "Costo salvato." : "") + (j && j.create_nuove && j.create_nuove.length ? " Nuova sottocategoria in Servizi: «" + j.create_nuove.join("», «") + "»." : "") };
    })
    .catch(e => { F.errore = "⚠ non salvato: " + ((e && e.message) || e); })
    .then(() => { S.ui.occupato = false; _cache = null; dipingi(); });
}

/* ------------------------------------------------------------------ azioni */
const val = id => { const e = el("fo-" + id); return e ? e.value : ""; };
const nomeSel = () => { const f = elenco().find(x => x.k === S.ui.forn); return f ? f.nome : null; };
function conferma(p, ok) {
  S.ui.occupato = true; S.ui.msg = null; dipingi();
  return p.then(j => { S.ui.msg = { ok: true, testo: ok(j) }; return j; })
    .catch(e => { S.ui.msg = { ok: false, testo: "Non salvato: " + ((e && e.message) || e) }; })
    .then(() => { S.ui.occupato = false; dipingi(); });
}
function corpoScheda(nome, campi) {
  const c = { azione: "scheda", fornitore: nome };
  const s = S.srv.dati.schede.get(S.ui.forn) || {};
  for (const [k] of CAMPI.concat(BANCA)) c[k] = s[k] == null ? "" : s[k];
  c.note = s.note || ""; c.pag_giorni = s.pag_giorni; c.pag_fine_mese = true; c.pag_sempre = !!s.pag_sempre; c.pag_nota = s.pag_nota || "";
  return Object.assign(c, campi);
}
function aggancia(root) {
  /* scrivendo si ridisegna SOLO la tabella dei risultati, e solo quando si smette per un attimo: il campo non si tocca (niente cursore perso) */
  let tEl = 0, tAum = 0, tPrezzi = 0, sorgente = null;
  const rifaAum = () => { const r = el("fo-aum-r"); if (r) r.innerHTML = aumentiRisultati(); };
  const rifaEl = () => { const r = el("fo-el-r"); if (r) r.innerHTML = elencoRisultati(); };
  const rifaPrezzi = () => { const r = el("fo-px-r"), f = r && elenco().find(x => x.k === S.ui.forn); if (f) r.innerHTML = prezziRisultati(f); };
  const apriPrezzi = (k, b) => {
    sorgente = { k, attr: b.hasAttribute("data-fo-apri") ? "data-fo-apri" : "data-fo-aum-apri" };
    Object.assign(S.ui, { forn: k, sez: "variazioni", msg: null, formObb: null, anima: true, prezzi: nuoviFiltriPrezzi() });
    dipingi(); el("fo-scheda-titolo")?.focus({ preventScroll: true });
  };
  const chiudi = () => {
    S.ui.forn = null; S.ui.msg = null; dipingi();
    if (sorgente) [...root.querySelectorAll("[" + sorgente.attr + "]")].find(b => b.getAttribute(sorgente.attr) === sorgente.k)?.focus({ preventScroll: true });
    sorgente = null;
  };
  const cambiaVistaPrezzi = (vista, prodotto = null) => {
    clearTimeout(tPrezzi);
    const U = S.ui.prezzi;
    Object.assign(U, { vista, prodotto, mostra: PAG_PREZZI, ord: vista === "storico" ? "data" : "impatto" });
    dipingi();
    if (prodotto) {
      el("fo-px-testa")?.scrollIntoView({ block: "start" });
      el("fo-px-titolo")?.focus({ preventScroll: true });
    } else el("fo-px-" + vista)?.focus({ preventScroll: true });
  };
  root.addEventListener("input", e => {
    const id = e.target && e.target.id;
    if (id === "fo-aum-q") { S.ui.aumCerca = e.target.value; S.ui.aumMostra = 25; clearTimeout(tAum); tAum = setTimeout(rifaAum, 120); }
    else if (id === "fo-f-min") { S.ui.fMin = e.target.value; S.ui.mostra = 40; clearTimeout(tEl); tEl = setTimeout(rifaEl, 120); }
    else if (id === "fo-q") { S.ui.cerca = e.target.value; S.ui.mostra = 40; clearTimeout(tEl); tEl = setTimeout(rifaEl, 120); }
    else if (id === "fo-px-q") { S.ui.prezzi.q = e.target.value; S.ui.prezzi.mostra = PAG_PREZZI; clearTimeout(tPrezzi); tPrezzi = setTimeout(rifaPrezzi, 120); }
  });
  /* aprire o chiudere la sezione NON ridisegna la pagina: ricreare un <details> gia' aperto rilancia «toggle» e si girava a vuoto */
  root.addEventListener("toggle", e => {
    const kn = e.target && e.target.dataset && e.target.dataset.foN;
    if (kn !== undefined) { if (e.target.open) S.ui.alb.add(kn); else S.ui.alb.delete(kn); return; }
    if (e.target && e.target.id === "fo-aum") {
      S.ui.aumOpen = e.target.open;
      const r = el("fo-aum-r");
      if (e.target.open && r && !r.firstChild) { r.innerHTML = "<div class='sd'>Calcolo…</div>"; setTimeout(() => { const r2 = el("fo-aum-r"); if (r2 && S.ui.aumOpen) r2.innerHTML = aumentiRisultati(); }, 0); }
      return;
    }
  }, true);
  root.addEventListener("change", e => {
    const id = e.target && e.target.id;
    if (S.ui.formReso && id === "fo-rs-stato") { leggiReso(); S.ui.formReso.errore = ""; dipingi(); return; }
    if (id === "fo-reso-aperti") { S.ui.soloAperti = e.target.checked; dipingi(); return; }
    if (id === "fo-f-sch") { S.ui.fScheda = e.target.value; S.ui.mostra = 40; rifaEl(); }
    if (id === "fo-px-tipo" || id === "fo-px-ord") {
      S.ui.prezzi[id === "fo-px-tipo" ? "tipo" : "ord"] = e.target.value;
      S.ui.prezzi.mostra = PAG_PREZZI; clearTimeout(tPrezzi); rifaPrezzi(); return;
    }
    if (id === "fo-aum-ord") { const [k, d] = e.target.value.split(":"); if (COL_A[k]) { S.ui.aumOrd = { k, dir: Number(d) === 1 ? 1 : -1 }; S.ui.aumMostra = 25; rifaAum(); } return; }
    /* cambiando frequenza, tipo di spesa o voce il modulo si ridisegna tenendo cio' che e' stato scritto */
    if (S.ui.nuovo && (id === "nf-freq" || id === "nf-sotto" || id === "nf-natura")) { leggiNuovo(); S.ui.nuovo.errore = ""; dipingi(); return; }
    /* scegliendo un fornitore che c'e' gia', i suoi dati si riportano nel modulo */
    if (S.ui.nuovo && id === "nf-nome" && !S.ui.nuovo.soloCosto) {
      const k = chiaveForn(e.target.value), sc = S.srv.dati.schede.get(k);
      if (sc) { const F = leggiNuovo(); for (const [c] of CAMPI.concat(BANCA)) if (!String(F[c] || "").trim() && sc[c]) F[c] = sc[c]; if (F.pag_giorni == null || F.pag_giorni === "") F.pag_giorni = sc.pag_giorni; dipingi(); }
    }

  });
  root.addEventListener("keydown", e => {
    const dialog = el("fo-scheda");
    if (!dialog || S.ui.nuovo) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); chiudi(); return; }
    if (e.key !== "Tab") return;
    const f = [...dialog.querySelectorAll("button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary")]
      .filter(n => !n.closest("[hidden]") && [...dialog.querySelectorAll("details:not([open])")].every(d => !d.contains(n) || d.firstElementChild === n));
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (i === -1 || (e.shiftKey ? i === 0 : i === f.length - 1)) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
  });
  root.addEventListener("click", e => {
    if (e.target && e.target.id === "fo-ov") return void chiudi();
    const b = e.target.closest("button"); if (!b) return;
    const D = S.srv.dati, nome = nomeSel();
    if (b.dataset.foOrd) {
      const k = b.dataset.foOrd, o = S.ui.ord;
      S.ui.ord = o.k === k ? { k, dir: -o.dir } : { k, dir: k === "az" || k === "punteggio" || k === "giudizio" ? 1 : -1 };
      S.ui.mostra = 40; rifaEl();
      [...root.querySelectorAll("[data-fo-ord]")].find(e => e.dataset.foOrd === k)?.focus({ preventScroll: true });
      return;
    }
    if (b.dataset.foAumApri || b.dataset.foApri) return void apriPrezzi(b.dataset.foAumApri || b.dataset.foApri, b);
    if (b.dataset.foPxVista) return void cambiaVistaPrezzi(b.dataset.foPxVista);
    if (b.dataset.foPxProdotto !== undefined) {
      const f = elenco().find(x => x.k === S.ui.forn), s = f && dettaglioPrezzi(f).serie[Number(b.dataset.foPxProdotto)];
      if (s) {
        const U = S.ui.prezzi;
        U.ritorno = { filtri: { q: U.q, tipo: U.tipo, ord: U.ord, mostra: U.mostra }, prodotto: s.key, y: el("fo-ov")?.scrollTop || 0 };
        U.q = ""; U.tipo = "";
        cambiaVistaPrezzi("storico", s.key);
      }
      return;
    }
    if (b.dataset.foAumord) {
      const k = b.dataset.foAumord, o = S.ui.aumOrd;
      if (!COL_A[k]) return;
      if (o.k === k) o.dir = -o.dir; else { o.k = k; o.dir = k === "fornitore" ? 1 : -1; }
      S.ui.aumMostra = 25; return void rifaAum();
    }
    if (b.dataset.fo === "aum-altri") { S.ui.aumMostra += 25; return void rifaAum(); }
    if (b.dataset.foResoMod) { const r = (D.resi || []).find(x => x.id === Number(b.dataset.foResoMod)); if (r) { S.ui.formReso = Object.assign({}, r, { quantita: r.quantita == null ? "" : String(r.quantita).replace(".", ","), importo: r.importo == null ? "" : String(r.importo).replace(".", ","), credito: r.credito == null ? "" : String(r.credito).replace(".", ","), errore: "" }); dipingi(); } return; }
    if (b.dataset.foResoAvanza) {
      const r = (D.resi || []).find(x => x.id === Number(b.dataset.foResoAvanza)); if (!r || S.ui.occupato || !SUCCESSIVO[r.stato]) return;
      const st = SUCCESSIVO[r.stato];
      return void conferma(posta({ azione: "reso", id: r.id, fornitore: nome || r.chiave, prodotto: r.prodotto, quantita: r.quantita, unita: r.unita, data: r.data, motivo: r.motivo, importo: r.importo, stato: st, credito: st === "accreditato" ? (r.importo != null ? r.importo : null) : null, nota: r.nota }),
        () => "Reso di «" + r.prodotto + "»: " + STATO_RESO[st][0].toLowerCase() + ".");
    }
    if (b.dataset.foCnuovo) { S.ui.nuovo = { soloCosto: true, nome: b.dataset.foCnuovo, sotto: "Altro", frequenza: "mensile", errore: "" }; dipingi(); return; }
    if (b.dataset.foCmod) {
      const c = costiLista().find(x => x.id === Number(b.dataset.foCmod)); if (!c) return;
      S.ui.nuovo = { soloCosto: true, idCosto: c.id, nome: c.fornitore, sotto: CE.sottoDi(c), descrizione: c.descrizione, importo: String(c.importo).replace(".", ","), frequenza: c.frequenza,
        inizio: c.inizio, fine: c.fine || "", giorno: c.giorno == null ? "" : String(c.giorno), nota: c.nota || "", voce: c.voce || "", natura: c.natura || "", date: (c.date || []).slice(), errore: "" };
      dipingi(); return;
    }
    if (b.dataset.foNfDocdel) {
      const F = S.ui.nuovo; if (!F || S.ui.occupato || !confirm("Togliere questo file?")) return;
      leggiNuovo(); S.ui.occupato = true;
      return void apiC({ azione: "documento-elimina", id: Number(b.dataset.foNfDocdel) }).then(j => { applicaC(j); F.errore = "File tolto."; })
        .catch(e => { F.errore = "⚠ non tolto: " + e.message; }).then(() => { S.ui.occupato = false; dipingi(); });
    }
    if (b.dataset.foNfDeldata) { leggiNuovo(); S.ui.nuovo.date = (S.ui.nuovo.date || []).filter(d => d !== b.dataset.foNfDeldata); dipingi(); return; }
    if (b.dataset.foSez) { S.ui.sez = b.dataset.foSez; S.ui.msg = null; dipingi(); if (el("fo-ov")) el("fo-ov").scrollTop = 0; el("fo-sez-" + b.dataset.foSez)?.focus({ preventScroll: true }); return; }
    if (b.dataset.foForma) { S.ui.forma = b.dataset.foForma; S.ui.anima = true; dipingi(); return; }
    if (b.dataset.foDocDel) { if (confirm("Eliminare il documento?")) conferma(posta({ azione: "documento-elimina", id: Number(b.dataset.foDocDel) }), () => "Documento eliminato."); return; }
    if (b.dataset.foObDel) { if (confirm("Eliminare l’obiettivo?")) conferma(posta({ azione: "obiettivo-elimina", id: Number(b.dataset.foObDel) }), () => "Obiettivo eliminato."); return; }
    if (b.dataset.foObMod) { const o = D.obiettivi.find(x => x.id === Number(b.dataset.foObMod)); if (o) { S.ui.formObb = Object.assign({}, o); dipingi(); } return; }
    const az = b.dataset.fo;
    if (!az) return;
    if (az === "ricarica") return void carica(true);
    if (az === "px-tutti") {
      clearTimeout(tPrezzi);
      const R = S.ui.prezzi.ritorno;
      S.ui.prezzi = Object.assign(nuoviFiltriPrezzi(), R?.filtri);
      dipingi();
      const ov = el("fo-ov"), f = elenco().find(x => x.k === S.ui.forn);
      if (ov && R) ov.scrollTop = R.y;
      const s = f && dettaglioPrezzi(f).serie.find(x => x.key === R?.prodotto);
      (s && ov?.querySelector("[data-fo-px-prodotto='" + s.i + "']") || el("fo-px-prodotti"))?.focus({ preventScroll: !!s });
      return;
    }
    if (az === "px-altri") {
      const i = S.ui.prezzi.mostra;
      S.ui.prezzi.mostra += PAG_PREZZI; rifaPrezzi();
      const riga = el("fo-px-r")?.querySelectorAll("tbody tr")[i];
      if (riga) { riga.tabIndex = -1; riga.focus(); }
      return;
    }
    if (az === "altri") { S.ui.mostra += 40; return void rifaEl(); }
    if (az === "chiudi") return void chiudi();
    if (az === "nuovo-fc") { S.ui.nuovo = { nome: "", sotto: "Altro", frequenza: "mensile", errore: "" }; S.ui.msg = null; return void dipingi(); }
    if (az === "nf-chiudi") { S.ui.nuovo = null; return void dipingi(); }
    if (az === "nf-adddata") {
      const F = leggiNuovo(), i = el("nf-nuovadata"), d = i && i.value;
      if (!d) { F.errore = "⚠ scegli una data dal calendario"; return void dipingi(); }
      if ((F.date || []).indexOf(d) >= 0) { F.errore = "⚠ questa data c’è già"; return void dipingi(); }
      F.date = (F.date || []).concat([d]).sort(); F.errore = ""; return void dipingi();
    }
    if (az === "nf-doc") {
      const F = S.ui.nuovo, fi = el("nf-file"), file = fi && fi.files && fi.files[0];
      if (!F || !F.idCosto || S.ui.occupato) return;
      if (!file) { F.errore = "⚠ scegli un file"; return void dipingi(); }
      if (file.size > 3 * 1024 * 1024) { F.errore = "⚠ il file supera i 3 MB"; return void dipingi(); }
      leggiNuovo(); S.ui.occupato = true; F.errore = "carico il file…"; dipingi();
      const leggi = new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => ko(new Error("file non leggibile")); r.readAsDataURL(file); });
      return void leggi.then(b64 => apiC({ azione: "documento", costo: F.idCosto, nome: file.name, mime: file.type, base64: b64 })).then(j => { applicaC(j); F.errore = "File caricato."; })
        .catch(e => { F.errore = "⚠ non caricato: " + e.message; }).then(() => { S.ui.occupato = false; dipingi(); });
    }
    if (az === "nf-salva") { if (S.ui.occupato) return; return void salvaNuovo(); }
    if (az === "nf-elimina") {
      const F = S.ui.nuovo; if (!F || !F.idCosto || S.ui.occupato || !confirm("Eliminare questo costo? Sparisce dal Conto economico.")) return;
      S.ui.occupato = true;
      return void apiC({ azione: "costo-elimina", id: F.idCosto }).then(j => { applicaC(j); S.ui.nuovo = null; S.ui.msg = { ok: true, testo: "Costo eliminato." }; })
        .catch(e => { F.errore = "⚠ non eliminato: " + e.message; }).then(() => { S.ui.occupato = false; dipingi(); });
    }
    if (S.ui.occupato || !nome) return;
    if (az === "nuovo-reso") { S.ui.formReso = { stato: "da_ritirare", errore: "" }; return void dipingi(); }
    if (az === "annulla-reso") { S.ui.formReso = null; return void dipingi(); }
    if (az === "salva-reso") {
      const r = corpoReso(nome); if (r.errore) { S.ui.formReso.errore = "⚠ " + r.errore; return void dipingi(); }
      return void conferma(posta(r.corpo), () => { S.ui.formReso = null; return "Reso salvato."; });
    }
    if (az === "elimina-reso") {
      const F = S.ui.formReso; if (!F || !F.id || !confirm("Eliminare questo reso?")) return;
      return void conferma(posta({ azione: "reso-elimina", id: F.id }), () => { S.ui.formReso = null; return "Reso eliminato."; });
    }
    if (az === "nuovo-ob") { S.ui.formObb = { grandezza: "quantita" }; return void dipingi(); }
    if (az === "annulla-ob") { S.ui.formObb = null; return void dipingi(); }
    if (az === "salva-scheda") {
      const c = {};
      for (const [k] of CAMPI.concat(BANCA)) c[k] = val(k);
      c.note = val("note");
      return void conferma(posta(corpoScheda(nome, c)), () => "Scheda salvata.");
    }
    if (az === "salva-pag" || az === "applica") {
      const giorni = az === "applica" ? undefined : val("pag_giorni").trim();
      if (az === "salva-pag" && (giorni === "" || !/^\d+$/.test(giorni))) { S.ui.msg = { ok: false, testo: "Scrivi i giorni di pagamento (un numero intero, da 0 a 365)." }; return void dipingi(); }
      const dati = az === "applica" ? {} : { pag_giorni: Number(giorni), pag_fine_mese: true, pag_sempre: !!(el("fo-pag_sempre") && el("fo-pag_sempre").checked), pag_nota: val("pag_nota") };
      const prima = az === "applica" ? Promise.resolve() : posta(corpoScheda(nome, dati));
      return void conferma(prima.then(() => posta({ azione: "applica-scadenze", fornitore: nome, rifai: true })),
        j => (az === "applica" ? "" : "Scheda salvata. ") + (j.scadenze_cambiate ? j.scadenze_cambiate + (j.scadenze_cambiate === 1 ? " fattura aggiornata" : " fatture aggiornate") + ": rileggi l’elenco in Fatture con ↻." : "Nessuna fattura da aggiornare."));
    }
    if (az === "carica-doc") {
      const fi = el("fo-file"), file = fi && fi.files && fi.files[0];
      if (!file) { S.ui.msg = { ok: false, testo: "Scegli un file." }; return void dipingi(); }
      if (file.size > 3 * 1024 * 1024) { S.ui.msg = { ok: false, testo: "Il file supera i 3 MB." }; return void dipingi(); }
      const tipo = val("doc-tipo"), scade = val("doc-scade");
      const leggi = new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => ko(new Error("file non leggibile")); r.readAsDataURL(file); });
      return void conferma(leggi.then(b64 => posta({ azione: "documento", fornitore: nome, nome: file.name, tipo, mime: file.type, base64: b64, scade: scade || undefined })), () => "Documento caricato.");
    }
    if (az === "salva-ob") {
      const F = S.ui.formObb || {}, grand = val("ob-grandezza"), v = numDa(val("ob-valore"));
      if (!(v > 0)) { S.ui.msg = { ok: false, testo: "«Da raggiungere»: scrivi un numero maggiore di zero." }; S.ui.formObb = Object.assign({}, F, { descrizione: val("ob-descrizione"), grandezza: grand, unita: val("ob-unita"), gruppo: val("ob-gruppo"), da: val("ob-da"), a: val("ob-a"), valore: val("ob-valore") }); return void dipingi(); }
      return void conferma(posta({ azione: "obiettivo", id: F.id, fornitore: nome, descrizione: val("ob-descrizione"), grandezza: grand, unita: grand === "quantita" ? val("ob-unita") : undefined,
        gruppo: val("ob-gruppo") || undefined, valore: v, da: val("ob-da"), a: val("ob-a") }), () => { S.ui.formObb = null; return "Obiettivo salvato."; });
    }
  });
}

window.MEDUZA_FORNITORI = { carica: forza => (document.getElementById("fo-root") ? carica(forza) : undefined), _aff: righeAff, _aumRighe: aumentiRighe, _affForn: affFornitori, _affProd: affProdotti, prodottiInstabiliHtml, agganciaProdottiInstabili, _stato: S, _perGruppo: perGruppo, _elenco: elenco, _consumo: consumo, _omaggi: omaggiDi, _chiave: chiaveForn };
})();
