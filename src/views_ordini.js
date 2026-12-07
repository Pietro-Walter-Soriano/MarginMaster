/* MEDUZA — Ordini e consegne (D-191): la lista della spesa di ogni centro, l'ordine al fornitore, la merce arrivata.
 *
 * Walter, 24/10: «il software deve suggerire una spesa ma noi dobbiamo fare la lista della spesa, da mandare al fornitore.
 * L'assegnazione delle quantita' avviene quando si fa la lista della spesa: la pizzeria ordina 20 farine e 10 pomodori, la cucina
 * 10 pelati; chiesta la lista al fornitore, il sistema sa quanti ne servono a cucina e quanti a pizzeria. La lista crea il
 * collegamento WhatsApp. La validazione di imputare al centro la quantita' avviene alla consegna.»
 * Walter, 27/10: numeri dei fornitori salvati; WhatsApp «manuale»; consegna parziale divisa in proporzione; la fattura che
 * non combacia con la consegna si segnala; tutto anche da chat; un permesso solo per tutta la sezione.
 *
 * IL FLUSSO, E CHI SA COSA.
 *   lista (per centro)  ->  ordine (UNO per fornitore, somma dei centri)  ->  consegna (cio' che e' ARRIVATO, per centro)  ->  fattura
 * Al fornitore va il TOTALE (20 pelati). Nel gestionale resta chi ha chiesto cosa (10 pizzeria, 10 cucina). La divisione della spesa
 * si imputa sulla CONSEGNA, non sull'ordine: l'ordine e' un'intenzione, la consegna il fatto. Dove la merce non e' ancora stata
 * registrata, vale l'ordine (views_reparti.js, cascata).
 *
 * IL GESTIONALE NON SPEDISCE NIENTE (D-108). Il bottone apre WhatsApp col testo pronto (wa.me): lo manda la persona, e «inviato» si
 * segna a mano, come nei Preventivi (D-109). Senza numero salvato per il fornitore il bottone chiede il numero.
 *
 * Il server e' /api/ordini (e /api/reparti per i centri). Qui il calcolo e' in reparti_calc.js, che gira anche in Node.
 */
(function () {
"use strict";
const M = window.MEDUZA;
const RC = window.MEDUZA_REPCALC;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const API = "/api/ordini";
const el = id => document.getElementById(id);
const TOL = 0.0005;
const STATI = { aperto: ["da ricevere", "m"], parziale: ["arrivato in parte", "m"], consegnato: ["consegnato", "g"], chiuso: ["chiuso", "a"] };

const itn = n => String(M.r2(n)).replace(".", ",");
const numDa = s => {
  const t = String(s == null ? "" : s).trim().replace(/\s/g, "").replace(",", ".");
  return t === "" || !/^\d+(\.\d+)?$/.test(t) ? NaN : Number(t);
};
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const chiaveForn = s => M.urChiave("", s);
const dataIT = s => (s ? M.dIT(String(s).slice(0, 10)) : "—");
/* il numero dell'ordine (28/10): «n. 12/2026», assegnato dal server alla creazione; gli ordini senza numero (database non ancora aggiornato) non lo mostrano */
const numOrd = o => (o && o.numero != null && o.anno != null ? "n. " + o.numero + "/" + o.anno : "");
/* Le note di servizio accompagnano la merce internamente; il messaggio al fornitore resta sulle quantità d'acquisto. */
const noteRighe = righe => [...new Set(righe.map(r => r.nota).filter(Boolean))]
  .map(n => "<div class='or-nota-riga sm fl'>" + esc(n) + "</div>").join("");

/* L'UNITA' SI SCEGLIE, NON SI SCRIVE (Walter, 28/10: «inserire manualmente solo la quantita'; kg, lt, pz, ct con una tendina, prendendo le
   modalita' d'acquisto dalla fattura»). La tendina offre KG, LT, PZ, CT; se il prodotto in fattura e' contato in altro (CF, NR, BT…) quella
   unita' c'e' in piu', in cima. La scelta di partenza e' quella della fattura, riportata alla forma canonica («KGM» e «Kg.» sono KG). */
const UNITA_BASE = ["KG", "LT", "PZ", "CT"];
const unitaCan = u => {
  const t = String(u == null ? "" : u).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!t || t === "ND") return "";
  if (/^(KG|KGM|KGS|KGR|KILO|CHILO|KILOGRAMMI|KILOGRAMMO)$/.test(t)) return "KG";
  if (/^(LT|L|LTR|LITRI|LITRO)$/.test(t)) return "LT";
  if (/^(PZ|PEZZI|PEZZO|PCS|NR|N)$/.test(t)) return "PZ";
  if (/^(CT|CRT|CARTONE|CARTONI)$/.test(t)) return "CT";
  return String(u).trim().toUpperCase().slice(0, 20);
};
/* `altre`: le unita' con cui quel prodotto e' stato comprato nelle fatture (09/11: «prendere le modalita' d'acquisto dalla fattura»). Quelle fuori dalle
   quattro di base (CF, BT, SC…) si aggiungono in cima, come la scelta gia' fatta. */
function unitaSelect(attrs, scelta, vuota, altre) {
  const c = unitaCan(scelta), o = UNITA_BASE.slice();
  for (const u of (altre || []).map(unitaCan).reverse()) if (u && o.indexOf(u) < 0) o.unshift(u);
  if (c && o.indexOf(c) < 0) o.unshift(c);
  return "<select " + attrs + " aria-label='Unità di misura'>" + (c ? "" : "<option value='' selected>" + esc(vuota || "— unità —") + "</option>")
    + o.map(x => "<option value='" + escA(x) + "'" + (x === c ? " selected" : "") + ">" + esc(x.toLowerCase()) + "</option>").join("") + "</select>";
}

/* ------------------------------------------------------------------ stato */
const S = {
  srv: { dati: null, errore: null, caricando: false, quando: 0, firma: "" },
  ui: { vista: null, apriFeste: false, modo: {}, scelta: null, msg: null, occupato: false, aggiungendo: false, cerca: "", agg: { rep: null, forn: "", q: "", unita: "", k: null }, sugg: false,
    aperti: new Set(), info: new Set(), arrParte: null, cons: null, contatto: null, testo: new Map(), budget: null, meseBud: null, arr: new Map(), arch: { q: "", stato: "", dal: "", al: "", pagina: 1, dati: null, caricando: false, errore: "" } },
};
let _prodotti = null, _prodottiVer = "", _prodMappa = null;
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.ordini = () => { S.ui.cerca = ""; S.ui.agg.q = ""; };

function api(metodo, corpo) {
  if (typeof fetch !== "function") return Promise.reject(new Error("rete non disponibile"));
  const opt = { method: metodo, credentials: "same-origin", headers: { "Accept": "application/json" } };
  if (corpo) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(corpo); }
  return fetch(API, opt).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => {
      if (!r.ok) { const e = new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status); if (j && j.sforo) { e.sforo = j.sforo; e.puoForzare = !!j.puo_forzare; } throw e; }
      return j;
    });
  });
}
function applica(j) {
  const contatti = new Map();
  for (const [f, wa, note, email] of j.contatti || []) contatti.set(chiaveForn(f), { f, wa, note, email: email || "" });
  S.srv.dati = { schema_ok: j.schema_ok !== false, oggi: j.oggi, locale: j.locale || "", contatti, giorni_ritardo: Number.isInteger(j.giorni_ritardo) ? j.giorni_ritardo : 3, scarico: !!j.scarico, limitato: !!j.limitato, lista: j.lista || [], ordini: j.ordini || [], recenti: j.recenti || [], budget: j.budget ? Object.assign({ voci: [], prodotti: [], anteprima: [] }, j.budget) : null };
}
function carica(forza) {
  const R = S.srv;
  if (R.richiesta) return R.richiesta;
  if (R.caricando || (!forza && R.dati && Date.now() - R.quando < 60000)) return Promise.resolve();
  R.caricando = true; R.errore = null;
  let p;
  try { p = api("GET"); } catch (e) { p = Promise.reject(e); }
  R.richiesta = p.then(j => { applica(j); R.quando = Date.now(); R.firma = JSON.stringify(j); })
    .catch(e => { R.errore = (e && e.message) || String(e); })
    .finally(() => { R.caricando = false; R.richiesta = null; })
    .then(() => { dipingi(); avvisa(); });
  return R.richiesta;
}
/* AGGIORNAMENTO AUTOMATICO (Walter, 07/11: «non bisogna aggiornare ogni volta la pagina per vedere i dati aggiornati»). Una lista aggiunta dalla cucina
   sul telefono, un ordine segnato inviato da un altro dispositivo: la pagina li rilegge da sola, ogni 30 secondi e appena si torna sulla scheda.
   Solo se la pagina e' quella in vista (nessuna richiesta a vuoto), mai mentre si scrive in un campo o c'e' un salvataggio in corso, e si ridisegna SOLO se
   il server ha davvero qualcosa di diverso (niente lampeggi, niente scroll che salta). Un errore di rete qui e' muto: resta quello che si vede. */
const SYNC_MS = 30000, SYNC_MIN_MS = 10000;
const inVista = () => { const b = el("or-body"); return !!(b && b.closest("section.on") && !document.hidden); };
function staScrivendo() {
  const a = document.activeElement, r = el("or-root");
  return !!(a && r && r.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== "checkbox" && a.type !== "radio");
}
function sincronizza(subito) {
  const R = S.srv, U = S.ui;
  if (!inVista() || R.caricando || U.occupato || U.aggiungendo || !R.dati) return Promise.resolve(false);
  if (!subito && Date.now() - R.quando < SYNC_MIN_MS) return Promise.resolve(false);
  if (staScrivendo()) return Promise.resolve(false);
  R.caricando = true;
  let p;
  try { p = api("GET"); } catch (e) { p = Promise.reject(e); }
  R.richiesta = p.then(j => {
    R.quando = Date.now();
    const f = JSON.stringify(j);
    if (f === R.firma) return false;
    R.firma = f; applica(j); S.ui.arch.dati = null;
    /* la lista e le consegne cambiano anche la divisione dei centri e il carrello di Articoli */
    if (window.MEDUZA_REPARTI) window.MEDUZA_REPARTI.carica(true);
    segnaTutti();
    if (!staScrivendo()) dipingi();
    avvisa();
    return true;
  }).catch(() => false).finally(() => { R.caricando = false; R.richiesta = null; });
  return R.richiesta;
}
function posta(corpo) {
  return api("POST", corpo).then(j => {
    applica(j); S.srv.quando = Date.now(); S.srv.firma = JSON.stringify(j);
    S.ui.arch.dati = null;                  // l'archivio contiene anche gli ordini appena inviati: va riletto
    /* una consegna cambia la divisione della spesa: i centri si rileggono */
    if (window.MEDUZA_REPARTI && /^(consegna|ordine|riga)/.test(corpo.azione)) window.MEDUZA_REPARTI.carica(true);
    avvisa();
    return j;
  });
}
const rep = id => { const l = window.MEDUZA_REPARTI && window.MEDUZA_REPARTI.tutti().find(r => r.id === id); return l || { id, nome: "centro " + id, emoji: "", colore: 0, attivo: false }; };
/* D-217: cosa puo' fare chi guarda la pagina. «reparti» (tutto) fa tutto; altrimenti ordinare e consegnare sono due cose separate. */
const puoOrdinare = () => !!(M.puo("reparti") || M.puo("ordini_crea"));
const puoConsegnare = () => !!(M.puo("reparti") || M.puo("ordini_consegna"));
/* D-313: gli ordini ai fornitori raccolgono i prodotti di TUTTI i centri: chi usa solo alcuni centri li prepara ma non li invia (il server risponderebbe 403).
   Lo dice la pagina, prima del clic, invece dell'errore dopo. */
const puoInviareOrdini = () => puoOrdinare() && !(S.srv.dati && S.srv.dati.limitato);
const centri = () => (window.MEDUZA_REPARTI ? window.MEDUZA_REPARTI.centri() : []);
const nomeRep = r => (r.emoji ? r.emoji + " " : "") + r.nome;
const dotRep = r => "<i class='rp-dot' style='--rp:var(--rp-" + r.colore + ")'></i>";
const centroFeste = r => r.nome.trim().toLowerCase() === "feste private";
const puoAprireListaFeste = () => puoOrdinare() || puoConsegnare();
function apriListaFeste() {
  if (!puoAprireListaFeste() || !window.MEDUZA_NAV) return;
  S.ui.apriFeste = true;
  S.ui.vista = "da-fare";
  window.MEDUZA_NAV("ordini");
}

/* ------------------------------------------------------------------ i prodotti che si possono ordinare */
/* Dagli ultimi 12 mesi di acquisti: per ogni prodotto il fornitore abituale (quello da cui si compra di piu'), l'unita' e il
   ritmo d'acquisto. Chiave = descrizione + fornitore COME IN FATTURA, perche' e' la chiave che aggancia prezzi e divisione. */
function prodotti() {
  const w = M.LIMITI, da = RC.sommaGg(w.a, -365);
  const ver = da + "|" + w.a + "|" + (S.srv.dati ? S.srv.dati.oggi : "");
  if (_prodotti && _prodottiVer === ver) return _prodotti;
  const per = new Map();
  for (const r of M.righeIn({ from: da, to: w.a })) {
    if (r.nc || !(r.qty > 0) || !(Number(r.totale) > 0)) continue;
    const desc = r.descrizione || r.prodotto;
    if (!desc || !r.fornitore) continue;
    const k = M.urChiave(desc, r.fornitore);
    let p = per.get(k);
    /* l'unita' e' quella COSI' COM'E' IN FATTURA (o scelta in anagrafica, se la fattura non la dice): non quella in cui l'app ha convertito il cibo
       a pezzi (CT -> KG col peso letto nella descrizione), perche' si ordina come si compra */
    const um = r.umConv !== undefined ? r.umConv : r.unita;
    if (!p) per.set(k, p = { k, descrizione: desc, fornitore: r.fornitore, unita: um || "", categoria: r.categoria || "", macro: M.macroDiCat(r.categoria), tot: 0, acq: [], umAcq: new Map() });
    p.tot += Number(r.totale);
    p.acq.push({ d: r.data, q: Number(r.qty) });
    const uc = unitaCan(um);
    if (uc) p.umAcq.set(uc, (p.umAcq.get(uc) || 0) + 1);
    if (r.data >= (p.ult || "")) { p.ult = r.data; p.unita = um || p.unita; }
  }
  /* Cibo e bevande PRIMA di tutto il resto (Walter, 28/10: nella lista della spesa si ordina soprattutto merce da mangiare e bere;
     autofatture, corsi, insegne e canoni stanno nelle fatture ma non si «ordinano»). Dentro ogni gruppo, dal piu' comprato. */
  _prodotti = [...per.values()].sort((a, b) => livello(a) - livello(b) || b.tot - a.tot);
  _prodMappa = new Map(_prodotti.map(p => [p.k, p]));
  /* le parole di ricerca si calcolano qui, una volta: prima si rifacevano per ogni prodotto a ogni tasto premuto */
  for (const p of _prodotti) { p._nome = parole(p.descrizione); p._altro = parole(p.fornitore + " " + p.categoria); }
  _prodottiVer = ver;
  return _prodotti;
}
/* Le unita' con cui un prodotto (descrizione + fornitore) e' stato comprato, dalla piu' usata: per le tendine. */
function unitaAcquisto(desc, forn) {
  prodotti();
  const p = _prodMappa && _prodMappa.get(M.urChiave(desc, forn));
  return p ? [...p.umAcq.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]) : [];
}
const livello = p => (M.famMacro(p.macro) === "FOOD" || M.famMacro(p.macro) === "BEVERAGE" ? 0 : 1);
const parole = s => piega(s).split(/[^a-z0-9]+/).filter(Boolean);
/* La ricerca confronta l'INIZIO delle parole, non un pezzo qualunque: «menta» trova «menta fresca» e «mentuccia», non «ali-menta-ristI»
   (il corso di formazione per alimentaristi) ne' «docu-menta-zione». Ogni parola cercata deve cominciare una parola del prodotto,
   del fornitore o della categoria. Ordine: cibo e bevande prima; poi chi ha la parola nel NOME prima di chi la ha solo nel fornitore;
   poi il piu' comprato. */
function perDescrizione(testo) {
  const q = parole(testo);
  if (!q.length) return [];
  const out = [];
  for (const p of prodotti()) {
    const nome = p._nome, altro = p._altro;
    let nelNome = 0, ok = true;
    for (const x of q) {
      if (nome.some(w => w.startsWith(x))) nelNome++;
      else if (!altro.some(w => w.startsWith(x))) { ok = false; break; }
    }
    if (ok) out.push({ p, voto: nelNome === q.length ? 0 : 1, prima: nome[0] && nome[0].startsWith(q[0]) ? 0 : 1 });
  }
  return out.sort((a, b) => livello(a.p) - livello(b.p) || a.voto - b.voto || a.prima - b.prima || b.p.tot - a.p.tot).map(x => x.p);
}
/* I prodotti da riordinare: quelli con un ritmo regolare e il prossimo acquisto atteso entro `giorni`. NON e' la giacenza. */
function suggeriti(oggi, giorni) {
  const gia = new Set(S.srv.dati.lista.map(l => M.urChiave(l.descrizione, l.fornitore)));
  const inOrdine = new Set();
  for (const o of S.srv.dati.ordini) if (o.stato === "aperto" || o.stato === "parziale") for (const r of o.righe) inOrdine.add(M.urChiave(r.descrizione, o.fornitore));
  const out = [];
  for (const p of prodotti()) {
    if (gia.has(p.k) || inOrdine.has(p.k)) continue;
    const r = RC.ritmoProdotto(p.acq, oggi);
    if (!r || !r.regolare || r.fra > giorni || r.fra < -r.intervallo) continue;
    out.push({ p, r });
  }
  return out.sort((a, b) => livello(a.p) - livello(b.p) || a.r.fra - b.r.fra || b.p.tot - a.p.tot).slice(0, 30);
}

/* ------------------------------------------------------------------ cio' che e' arrivato, cio' che manca */
/* Per ogni riga d'ordine: quanto e' arrivato in totale (tutti i centri, tutte le consegne) */
function arrivatoPerRiga(o) {
  const m = new Map();
  for (const c of o.consegne) for (const r of c.righe) if (r.ordine_riga != null) m.set(r.ordine_riga, (m.get(r.ordine_riga) || 0) + r.quantita);
  return m;
}
/* Per PRODOTTO (le righe dei vari centri sommate): ordinato, arrivato, mancante. Il resto e' merce non ordinata. */
function riepilogoOrdine(o) {
  const arr = arrivatoPerRiga(o), per = new Map();
  for (const r of o.righe) {
    const k = r.descrizione.toUpperCase().trim() + "\u0000" + (r.unita || "").toUpperCase().trim();
    const x = per.get(k) || { descrizione: r.descrizione, unita: r.unita, ordinata: 0, arrivata: 0, righe: [] };
    x.ordinata += r.quantita; x.arrivata += arr.get(r.id) || 0; x.righe.push(r);
    per.set(k, x);
  }
  const extra = [];
  for (const c of o.consegne) for (const r of c.righe) if (r.ordine_riga == null) extra.push(r);
  return { prodotti: [...per.values()].map(x => Object.assign(x, { manca: Math.max(0, x.ordinata - x.arrivata) })), extra };
}

/* ------------------------------------------------------------------ la fattura che non combacia con la consegna (D-191, punto 9) */
/* Per ogni prodotto consegnato (fornitore + prodotto + unita'), quanto e' arrivato in tutto contro quanto dicono le fatture che
   arrivano da 3 giorni prima della prima consegna in poi. Si confronta SOLO dove l'unita' e' la stessa (la fattura puo' dire
   cartoni e la consegna pezzi: li' non si indovina) e solo dove una fattura c'e': una consegna non ancora fatturata non e' un
   problema. Le note di credito pesano col segno meno, quindi una resa gia' fatturata non crea un falso allarme. */
function scostamenti() {
  const d = S.srv.dati, out = [];
  if (!d) return out;
  const per = new Map();
  const conclusi = (S.ui.arch.dati ? S.ui.arch.dati.ordini : []).filter(o => !d.ordini.some(x => x.id === o.id));
  for (const o of d.ordini.concat(conclusi)) for (const c of o.consegne) for (const r of c.righe) {
    const k = M.urChiave(r.descrizione, o.fornitore) + "|" + M.umNorm(r.unita);
    let x = per.get(k);
    if (!x) per.set(k, x = { k, descrizione: r.descrizione, fornitore: o.fornitore, unita: r.unita, arrivata: 0, da: c.data, um: M.umNorm(r.unita) });
    x.arrivata += r.quantita;
    if (c.data < x.da) x.da = c.data;
  }
  if (!per.size) return out;
  const prima = [...per.values()].reduce((m, x) => (x.da < m ? x.da : m), "9999-12-31");
  const dalle = RC.sommaGg(prima, -3);
  const fatt = new Map();
  for (const r of M.righeIn({ from: dalle, to: M.LIMITI.a })) {
    const k = M.urChiave(r.descrizione || r.prodotto, r.fornitore) + "|" + M.umNorm(r.unita);
    if (!per.has(k)) continue;
    let a = fatt.get(k);
    if (!a) fatt.set(k, a = []);
    a.push(r);
  }
  for (const x of per.values()) {
    const da = RC.sommaGg(x.da, -3), righe = (fatt.get(x.k) || []).filter(r => r.data >= da);
    if (!righe.length) continue;                                       // non ancora fatturato: niente da dire
    const fatturata = righe.reduce((t, r) => t + (Number(r.qty) || 0), 0);
    const diff = Math.round((fatturata - x.arrivata) * 1000) / 1000;
    if (Math.abs(diff) <= Math.max(0.001, x.arrivata * 0.005)) continue;
    out.push({ descrizione: x.descrizione, fornitore: x.fornitore, unita: x.unita, arrivata: x.arrivata, fatturata, diff, fatture: [...new Set(righe.map(r => r.num).filter(Boolean))] });
  }
  return out.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
}
function scostamentiHtml() {
  const sc = scostamenti();
  if (!sc.length) return "";
  return "<div class='card or-sc'><b>Fatture e consegne che non combaciano</b> <span class='fl'>" + sc.length + (sc.length === 1 ? " prodotto" : " prodotti") + "</span>"
    + "<div class='sd' style='margin:6px 0 8px'>Quanto è arrivato secondo le consegne contro quanto dicono le fatture, dello stesso prodotto e nella stessa unità. "
    + "Una merce fatturata e non arrivata va contestata al fornitore; una arrivata e non fatturata può essere una fattura ancora da ricevere.</div>"
    + sc.map(x => "<div class='or-sc-r'><span><b>" + esc(x.descrizione) + "</b> <span class='fl'>" + esc(x.fornitore) + (x.fatture.length ? " · fatt. " + esc(x.fatture.slice(0, 3).join(", ")) : "") + "</span></span>"
      + "<span>arrivati " + itn(x.arrivata) + " · fatturati " + itn(x.fatturata) + " " + esc(x.unita || "") + " → "
      + (x.diff > 0 ? "<span class='dn'>▲ " + itn(x.diff) + " fatturati e non arrivati</span>" : "<span class='wr'>⚠ " + itn(-x.diff) + " arrivati e non fatturati</span>") + "</span></div>").join("")
    + "</div>";
}

/* ------------------------------------------------------------------ pagina */
V.ordini = function () {
  const h = "<div id='or-root'>"
    + "<div class='sh'>Ordini<span class='mod'>da ordinare, consegne, archivio</span></div>"
    + "<div id='or-body'></div></div>";
  return { html: h, after: function () {
    const root = el("or-root");
    if (!root) return;
    aggancia(root);
    const feste = S.ui.apriFeste;
    S.ui.apriFeste = false;
    dipingi();
    const centriPronti = window.MEDUZA_REPARTI?.carica(feste).then(dipingi);
    const listaPronta = carica(feste);
    if (feste) Promise.all([centriPronti, listaPronta]).then(() => {
      if (!root.isConnected || !root.closest("section.on") || S.ui.vista !== "da-fare") return;
      if (S.srv.errore) {
        S.ui.msg = { ok: false, testo: "Non riesco a ricaricare gli Ordini: riprova." };
        dipingi();
        return;
      }
      const centro = root.querySelector("[data-or-feste]");
      if (centro) {
        centro.focus({ preventScroll: true });
        centro.scrollIntoView?.({ block: "start" });
      } else {
        S.ui.msg = { ok: false, testo: "Feste private non è tra i centri disponibili per questo locale e accesso." };
        dipingi();
      }
    });
    /* Il rinfresco da solo lo fa il giro unico di src/sync.js (D-224/D-225): un controllo leggero ogni ~5 s, e si rilegge la pagina solo se qualcuno ha
       cambiato qualcosa. Il timer che questa pagina aveva (ogni 30 s, D-223) faceva richieste in piu' per lo stesso risultato: tolto. */
  }};
};
const msgHtml = () => S.ui.msg ? "<div class='ft-msg " + (S.ui.msg.ok ? "ok" : "ko") + "' role='status'>" + esc(S.ui.msg.testo) + "</div>" : "";
function dipingi() {
  const box = el("or-body");
  if (!box) return;
  const y = window.scrollY || 0;
  const fuoco = document.activeElement && document.activeElement.id;
  box.innerHTML = corpo();
  if (fuoco && el(fuoco) && el(fuoco).tagName === "INPUT") { const f = el(fuoco); f.focus(); try { f.setSelectionRange(f.value.length, f.value.length); } catch (e) {} }
  if (y > 0 && (window.scrollY || 0) !== y) window.scrollTo(0, y);
}
function corpo() {
  const R = S.srv, d = R.dati;
  if (!d) {
    return R.errore
      ? "<div class='card' style='padding:18px'>⚠️ Gli ordini non si sono caricati: " + esc(R.errore) + " <button type='button' class='btn pv-mini' data-or-a='ricarica'>Riprova</button></div>"
      : "<div class='card' style='padding:18px'>Carico gli ordini…</div>";
  }
  if (!d.schema_ok)
    return "<div class='card' style='padding:18px'><b>Gli ordini non sono ancora attivi su questo database.</b><br>"
      + "<span class='fl'>Manca lo schema delle tabelle: lo applica il server (Pi) con «sync.js --schema».</span></div>";
  if (!window.MEDUZA_REPARTI || !window.MEDUZA_REPARTI.schemaOk() || !centri().length)
    return msgHtml() + salaBtn() + "<div class='card' style='padding:18px'><b>Prima servono i centri.</b> La lista della spesa è per centro: creali in <a href='#' data-or-a='vai-centri'>Centri di costo</a>.</div>";
  const vista = vistaCorrente(d);
  return tabsHtml(d, vista) + msgHtml() + avvisoRuoloHtml()
    + (vista === "consegna" ? consegnePaginaHtml(d) + scostamentiHtml()
      : vista === "archivio" ? archivioHtml(d)
      : (puoOrdinare() ? fasciaBudgetHtml(d) + quadrantiOrdiniHtml(d) + preparazioneHtml(d) + (S.ui.aperti.has("budget") || S.ui.budget ? budgetHtml(d) : "") + (S.ui.aperti.has("contatti") || S.ui.contatto ? contattiHtml(d) : "") : listaSolaLetturaHtml(d)));
}

/* ---- LE TRE VISTE (Walter, 12/11: «migliorare la sezione ordini inviati e consegna»; prima, 07/11: «dividere ordini da consegne perche' cosi' e' un manicomio»).
   DA ORDINARE: la lista della spesa dei centri, i fornitori pronti, gli ordini preparati ma non ancora mandati (messaggio, WhatsApp, «ho inviato l'ordine»).
   IN CONSEGNA: gli ordini inviati che aspettano la merce, con la stessa scheda degli altri ordini; chi riceve controlla ogni prodotto: arrivato (verde),
   parziale (giallo), non arrivato (rosso). Dai parziali parte la segnalazione al fornitore.
   ARCHIVIO: tutti gli ordini inviati, anche quelli gia' conclusi. Segnare «inviato» sposta l'ordine da DA ORDINARE a IN CONSEGNA e lo mette in archivio. */
const inviato = o => !!(o.inviato_il || (o.consegne && o.consegne.length));
const inAttesa = o => o.stato === "aperto" || o.stato === "parziale";
const ordiniDaInviare = d => d.ordini.filter(o => inAttesa(o) && !inviato(o));
const ordiniInviati = d => d.ordini.filter(o => inAttesa(o) && inviato(o));
const K_VISTA = "meduza.ordini.vista";
/* LE QUATTRO SCHEDE (D-250, Walter 15/11): ORDINI (i quadranti dei centri e la preparazione degli ordini) · IN TRANSITO (gli ordini inviati, la merce non ancora arrivata,
   i parziali da segnalare) · CONSEGNE (gli stessi quadranti, coi prodotti colorati per stato) · ARCHIVIO. Le chiavi vecchie («da-fare», «consegna») si leggono ancora. */
const VISTE = ["da-fare", "consegna", "archivio"];
/* Il GIORNO in cui e' stato inviato, a Roma: un ordine mandato dopo mezzanotte (al ristorante succede) non deve risultare del giorno prima. */
function giornoRoma(ts) {
  if (!ts) return "";
  try { const g = new Date(ts).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }); if (/^\d{4}-\d{2}-\d{2}$/.test(g)) return g; } catch (e) { /* senza Intl si usa il giorno scritto */ }
  return String(ts).slice(0, 10);
}
const dataInvio = o => (o && o.inviato_il ? M.dIT(giornoRoma(o.inviato_il)) : "—");
/* da fare = i prodotti in lista che non sono ancora stati «inviati» alla preparazione + gli ordini preparati e non ancora mandati al fornitore */
function nDaFare(d) {
  return (puoOrdinare() ? d.lista.filter(l => !l.preparata).length : 0) + ordiniDaInviare(d).length;
}
function vistaCorrente(d) {
  let v = S.ui.vista;
  if (!v) { try { v = localStorage.getItem(K_VISTA); } catch (e) { v = null; } }
  if (v === "inviati" || v === "transito") v = "consegna";     // «In transito» non esiste piu' (19/11): le sue schede sono in Consegne
  if (VISTE.indexOf(v) < 0) v = !puoOrdinare() ? "consegna" : (!nDaFare(d) && ordiniInviati(d).length ? "consegna" : "da-fare");
  /* Consegne vuota non si mostra: chi non ordina va all'archivio, chi ordina alla lista. Succede anche quando l'ultimo ordine in attesa arriva. */
  if (v === "consegna" && !consegneUtili(d)) v = puoOrdinare() ? "da-fare" : "archivio";
  return v;
}
/* LA BARRA DELLE SCHEDE (D-250): resta ferma in alto mentre si scorre (come i riquadri di Fatture, sotto la barra del periodo) e ogni scheda ha la sua icona:
   🏭 il fornitore / la lista · 🚚 in viaggio · 📦 arrivati · 🗂 archivio. Le icone sono SVG (le emoji sul Pi diventano quadratini) e si leggono anche in bianco e nero:
   accanto c'e' sempre la parola. */
const SVG = (d, extra) => "<svg viewBox='0 0 24 24' width='20' height='20' fill='none' stroke='currentColor' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'" + (extra || "") + ">" + d + "</svg>";
const ICONE = {
  "da-fare": SVG("<path d='M3 21V9l6 3V9l6 3V5h4v16z'/><path d='M7 21v-4M11 21v-4M15 21v-4'/>"),                 // il fornitore (un magazzino)
  consegna: SVG("<path d='M21 8l-9-5-9 5v8l9 5 9-5z'/><path d='M3.3 7.5L12 12l8.7-4.5M12 12v9'/><path d='M8.5 14.5l2 2 3.5-3.5' stroke-width='2.2'/>"),   // il pacco arrivato (spunta)
  archivio: SVG("<rect x='3' y='4' width='18' height='4' rx='1'/><path d='M5 8v11h14V8M10 12h4'/>"),
};
/* LA SCHEDA «CONSEGNE» SI MOSTRA SOLO SE C'E' QUALCOSA (Walter, 28/11: «se non c'e' nulla, non lo mostrare»): ordini inviati che aspettano la merce. Vuota sparisce dalla
   barra; se e' proprio quella aperta (la persona ci era gia') resta, per non far sparire la pagina sotto i piedi. */
const consegneUtili = d => ordiniInviati(d).length > 0;
const salaBtn = () => M.puo("servizio") ? "<button type='button' class='btn or-sala-link' data-or-a='vai-sala'>Ordini di sala</button>" : "";
function tabsHtml(d, vista) {
  const nCons = ordiniInviati(d).length;
  const b = (k, testo, n, cl) => "<button type='button' role='tab' aria-selected='" + (vista === k ? "true" : "false") + "'" + (vista === k ? " class='on'" : "") + " data-or-a='vista' data-v='" + k + "'>"
    + "<span class='or-ic'>" + ICONE[k] + "</span><span class='or-tt'>" + testo + "</span>" + (n ? "<span class='or-vn" + (cl ? " " + cl : "") + "'>" + n + "</span>" : "") + "</button>";
  return "<div class='or-tabsbar'><div class='seg or-vista' role='tablist' aria-label='Ordini: ordini, consegne, archivio'>"
    + b("da-fare", "Ordini", nDaFare(d)) + (consegneUtili(d) || vista === "consegna" ? b("consegna", "Consegne", nCons) : "") + b("archivio", "Archivio", 0)
    + "</div>" + salaBtn() + "</div>";
}
/* quanti prodotti sono arrivati e da guardare: gli arrivi (anche parziali) degli ordini ancora aperti e di quelli finiti da poco */
function consegneDaVedere(d) {
  let n = 0;
  for (const o of ordiniInviati(d)) for (const p of riepilogoOrdine(o).prodotti) if (p.arrivata > TOL) n++;
  return n;
}

/* ---- il valore di un ordine (12/11): somma, per ogni riga, di quantita' × ultimo prezzo di fattura di quel prodotto. Il server manda `prezzo` SOLO a chi crea gli
   ordini (chi registra le consegne non vede i prezzi): senza il campo il valore non c'e' e non si mostra. Le righe mai fatturate non hanno prezzo e si dicono a parte. */
function valoreRighe(righe) {
  let tot = 0, senza = 0, ok = false;
  for (const r of righe) { if (!("prezzo" in r)) continue; ok = true; if (r.prezzo == null) senza++; else tot += r.quantita * r.prezzo; }
  return { tot: M.r2(tot), senza, ok };
}
function valoreHtml(righe) {
  const v = valoreRighe(righe);
  if (!v.ok) return "";
  return "<span class='or-val' title='Somma di quantità × ultimo prezzo di fattura di ogni prodotto ordinato'>" + M.eur(v.tot, 2) + "</span>"
    + (v.senza ? " <span class='fl' title='Prodotti mai fatturati: non hanno un prezzo e non sono nel totale'>+ " + v.senza + " senza prezzo</span>" : "");
}
/* La testata di un ordine, uguale ovunque: id, fornitore, DATA DI INVIO (verde se inviato), valore. */
function testaOrdine(o, avanzamento, opz) {
  opz = opz || {};
  return "<header class='or-th'><div class='or-th-1'><b class='or-num'>" + esc(numOrd(o) || "ordine " + o.id) + "</b><span class='or-fn'>" + esc(o.fornitore) + "</span>"
    + (o.inviato_il ? "<span class='pill g'>Inviato il " + esc(dataInvio(o)) + "</span>" : "<span class='pill m'>Non inviato</span>") + "</div>"
    + "<div class='or-th-2'>" + (opz.senzaValore ? "" : valoreHtml(o.righe)) + (avanzamento ? (opz.html ? avanzamento : "<span class='fl'>" + avanzamento + "</span>") : "") + "</div></header>";
}
/* IN TRANSITO (D-250): gli ordini INVIATI che aspettano ancora merce, per fornitore. Ogni prodotto non ancora arrivato ha il suo stato: in attesa (blu), arrivato in parte (giallo,
   con quanto manca), in ritardo (rosso: l'ordine e' di piu' di 3 giorni). I parziali RESTANO qui finche' non arriva il resto, con «Segnala al fornitore». Chi puo' registrare le
   consegne controlla qui ogni prodotto e conferma (come nella vecchia «In consegna»): la merce arrivata passa alle «Consegne». */
/* DOPO QUANTI GIORNI UN PRODOTTO E' «IN RITARDO» (D-251, Walter 15/11): lo sceglie chi usa Setup. 0 = nessun prodotto e' mai in ritardo. Senza il dato (server vecchio) valgono 3. */
const ggRitardo = d => (d && Number.isInteger(d.giorni_ritardo) ? d.giorni_ritardo : 3);
const inRitardo = (d, o) => { const g = ggRitardo(d); return g > 0 && giorniDa(d, o) >= g; };
function giorniDa(d, o) { const g = (Date.parse(d.oggi) - Date.parse(giornoRoma(o.inviato_il) || String(o.creato).slice(0, 10))) / 864e5; return isFinite(g) ? Math.round(g) : 0; }
function daRicevereHtml(d) {
  const inv = ordiniInviati(d), puo = puoConsegnare();
  const nParz = inv.filter(parzialmenteConsegnato).length, nRit = inv.filter(o => inRitardo(d, o) && !parzialmenteConsegnato(o)).length;
  const nProd = inv.reduce((t, o) => t + riepilogoOrdine(o).prodotti.filter(p => p.manca > TOL).length, 0);
  const top = "<div class='or-top'><span class='or-top-t'><span class='or-ic big'>" + ICONE.consegna + "</span><b>" + (inv.length ? nProd + (nProd === 1 ? " prodotto da ricevere" : " prodotti da ricevere") : "Niente da ricevere") + "</b>"
    + (nParz ? " <span class='or-chip y'>" + nParz + (nParz === 1 ? " parziale" : " parziali") + "</span>" : "") + (nRit ? " <span class='or-chip r'>" + nRit + " in ritardo</span>" : "")
    + "</span>" + infoBtn("arr") + "</div>" + infoBox("arr");
  if (!inv.length) return top + "<div class='or-vuoto'><b>Tutto a posto.</b><div class='fl'>Un ordine inviato compare qui finché non è arrivato tutto; poi resta nell'Archivio.</div></div>";
  const parz = inv.filter(parzialmenteConsegnato), attesa = inv.filter(o => !parzialmenteConsegnato(o));
  const sez = (titolo, lista) => lista.length ? "<div class='or-sez'><h3>" + titolo + " <span class='or-vn'>" + lista.length + "</span></h3><div class='or-trs'>" + lista.map(o => cardConsegna(d, o, puo)).join("") + "</div></div>" : "";
  return top + sez("Arrivati in parte — restano qui finché non arriva il resto", parz) + sez("Non ancora arrivati", attesa);
}
/* CONSEGNE (D-250): lo stesso scheletro della scheda Ordini, quattro quadranti 2 × 2, uno per centro. Ogni prodotto e' colorato per stato: verde arrivato, giallo arrivato in parte,
   blu non ancora arrivato, rosso in ritardo. Sono righe d'ordine inviato, per centro. */
function righeConsegne(d) {
  const out = [];
  /* gli ordini arrivati per intero non compaiono mai in Consegne: appena arriva qualcosa l'ordine e' «parziale», e quando arriva tutto va nell'Archivio */
  for (const o of ordiniInviati(d)) {
    const arr = arrivatoPerRiga(o), rit = inRitardo(d, o);
    for (const r of o.righe) {
      const a = arr.get(r.id) || 0, manca = Math.max(0, r.quantita - a);
      const st = manca <= TOL ? "g" : a > TOL ? "y" : o.stato === "chiuso" ? "r" : rit ? "r" : "b";
      out.push({ o, r, a, manca, st });
    }
  }
  return out;
}
const ST_CONS = { g: ["✓ Arrivato", "g"], y: ["◐ Parziale", "y"], b: ["Non ancora arrivato", "b"], r: ["⚠ In ritardo", "r"] };
function consegnePaginaHtml(d) {
  const att = centri(), rr = righeConsegne(d);
  const legenda = "<div class='or-leg'><span><i class='g'></i>Arrivato (totale)</span><span><i class='y'></i>Parziale</span><span><i class='b'></i>Non ancora arrivato</span><span><i class='r'></i>In ritardo</span></div>";
  if (!rr.length) return daRicevereHtml(d) + "<div class='or-vuoto'><b>Nessuna consegna da vedere.</b><div class='fl'>Quando un ordine viene inviato, i suoi prodotti compaiono qui, nel quadrante del centro che li ha chiesti.</div></div>";
  return daRicevereHtml(d) + legenda + "<div class='or-quads'>" + att.map(r => {
    const mie = rr.filter(x => x.r.reparto === r.id).sort((x, y) => "gybr".indexOf(x.st) - "gybr".indexOf(y.st) || x.r.descrizione.localeCompare(y.r.descrizione, "it"));
    const n = k => mie.filter(x => x.st === k).length;
    return "<div class='card or-q4' style='--rp:var(--rp-" + r.colore + ")'><div class='or-q4-h'><div class='or-q4-t'>" + dotRep(r) + "<b>" + esc(nomeRep(r)) + "</b></div>"
      + "<div class='or-conta'>" + ["g", "y", "b", "r"].filter(k => n(k)).map(k => "<span class='or-chip " + k + "'>" + n(k) + " " + { g: "✓", y: "◐", b: "🚚", r: "⚠" }[k] + "</span>").join("") + "</div></div>"
      + (mie.length ? mie.map(x => "<div class='or-cr s-" + x.st + "'><i class='or-cb'></i><div class='or-r-d'><b>" + esc(x.r.descrizione) + "</b><div class='sm fl'>" + esc(x.o.fornitore) + " · " + itn(x.r.quantita) + " " + esc(x.r.unita || "")
          + (x.st === "y" ? " · arrivati " + itn(x.a) : "") + "</div>" + noteRighe([x.r]) + "</div><span class='or-chip " + x.st + "'>" + (x.st === "y" ? "◐ " + itn(x.a) + " su " + itn(x.r.quantita) : ST_CONS[x.st][0]) + "</span></div>").join("")
        : "<div class='fl or-vuota'>Niente per questo centro</div>") + "</div>";
  }).join("") + "</div>";
}
/* «parzialmente consegnato» = e' gia' stata registrata una consegna e manca ancora qualcosa (anche un prodotto del tutto assente: dopo la verifica e' rosso) */
const parzialmenteConsegnato = o => o.consegne.length > 0 && riepilogoOrdine(o).prodotti.some(p => p.manca > TOL);

/* Una riga, in cima, che dice con quale permesso si sta lavorando: chi ha solo una delle due metà non deve chiedersi perche' mancano dei pulsanti. */
function avvisoRuoloHtml() {
  if (S.srv.dati && S.srv.dati.scarico) return "<div class='note' role='status'>🔓 Hai il <b>permesso scarico</b>: vedi tutti i centri di costo e tutti gli ordini. Registri le consegne solo se hai anche «Consegne — registrare».</div>"
    + (puoOrdinare() && puoConsegnare() ? "" : "");
  if (puoOrdinare() && puoConsegnare()) return "";
  return "<div class='or-ruolo sd'>" + (puoOrdinare()
    ? "Puoi <b>creare gli ordini</b> ma non registrare le consegne: quelle le fa chi ha il permesso «Consegne — registrare»."
    : "Puoi <b>registrare le consegne</b> ma non creare gli ordini: la lista della spesa e i budget li gestisce chi ha il permesso «Ordini — creare».") + "</div>";
}
/* La lista della spesa di ogni centro, senza i controlli per cambiarla: serve a chi riceve la merce per sapere cosa e' in arrivo. */
function listaSolaLetturaHtml(d) {
  const att = centri();
  if (!d.lista.length && !att.some(centroFeste)) return "";
  return "<div class='card or-agg'><b>Lista della spesa</b> <span class='fl'>sola lettura</span></div>"
    + "<div class='or-cols'>" + att.map(r => {
      const rr = d.lista.filter(l => l.reparto === r.id);
      return "<div class='card or-col'" + (centroFeste(r) ? " data-or-feste tabindex='-1'" : "") + " style='--rp:var(--rp-" + r.colore + ")'><div class='or-col-t'>" + dotRep(r) + "<b>" + esc(nomeRep(r)) + "</b> <span class='fl'>" + rr.length + (rr.length === 1 ? " prodotto" : " prodotti") + "</span></div>"
        + (rr.length ? rr.map(l => "<div class='or-riga'><div class='or-r-d'><b>" + esc(l.descrizione) + "</b><div class='sm fl'>" + esc(l.fornitore) + "</div></div><div class='or-q'><b>" + esc(itn(l.quantita)) + "</b> <span class='sm fl'>" + esc(l.unita || "") + "</span></div></div>").join("")
          : "<div class='fl or-vuota'>Lista vuota</div>") + "</div>";
    }).join("") + "</div>";
}

/* ---- il budget degli ordini: un limite per centro e per mese (03/11). Si conta sugli ORDINI a ultimo prezzo di fattura, non sulle fatture
   (arrivano settimane dopo). Oltre il limite l'ordine non parte; solo il livello 1 lo forza. Il livello 1 imposta i limiti. */
const MESI_IT = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const meseTxt = m => MESI_IT[Number(m.slice(5, 7)) - 1] + " " + m.slice(0, 4);
const livello1 = () => { const s = window.MEDUZA_SESSIONE; return !!s && s.livello === 1; };
/* LA FASCIA: chi ordina la vede SEMPRE, in cima alla pagina, senza aprire niente. Una pillola per centro con un limite: quanto resta nel mese, considerando anche
   cio' che e' gia' nella lista. Rossa se la lista sfora, ambra sopra l'85%. Un clic apre il dettaglio. Senza limiti scritti non compare. */
function fasciaBudgetHtml(d) {
  const B = d.budget;
  if (!B) return "";
  const eur = v => M.eur(v, 0);
  const pill = B.centri.filter(c => c.budget != null).map(c => {
    const r = rep(c.reparto), usato = c.ordinato + c.in_lista, pct = c.budget > 0 ? usato / c.budget * 100 : (usato > 0 ? 101 : 0);
    const cl = pct > 100 ? "a" : pct >= 85 ? "m" : "g", resta = c.budget - usato;
    return "<button type='button' class='or-fb-p " + cl + "' data-or-a='budget-vai' title='" + escA(nomeRep(r) + ": ordinato " + M.eur(c.ordinato, 2) + (c.in_lista ? " + in lista " + M.eur(c.in_lista, 2) : "") + " su " + M.eur(c.budget, 2)) + "'>"
      + dotRep(r) + "<b>" + esc(nomeRep(r)) + "</b> " + (resta >= 0.5 ? "restano <b>" + eur(resta) + "</b>" : resta > -0.5 ? "<b>budget esaurito</b>" : "<b>oltre di " + eur(-resta) + "</b>") + " <span class='fl'>su " + eur(c.budget) + "</span></button>";
  });
  const prod = (B.prodotti || []).filter(x => x.budget > 0 && (x.ordinato + x.in_lista) / x.budget >= 0.85).length;
  if (!pill.length) return "";
  /* il totale rimanente di tutti i centri con un budget (19/11, livelli 1 e 2) */
  const conB = B.centri.filter(c => c.budget != null), totB = conB.reduce((t, c) => t + c.budget, 0), totU = conB.reduce((t, c) => t + c.ordinato + c.in_lista, 0), totR = totB - totU;
  const pTot = conB.length > 1 ? "<span class='or-fb-p " + (totR < 0 ? "a" : totU / totB >= 0.85 ? "m" : "g") + "' title='Somma dei budget dei centri con un limite, meno ordinato e lista'><b>Totale</b> " + (totR >= 0 ? "restano <b>" + eur(totR) + "</b>" : "<b>oltre di " + eur(-totR) + "</b>") + " <span class='fl'>su " + eur(totB) + "</span></span>" : "";
  const finiti = conB.filter(c => c.budget - (c.ordinato + c.in_lista) < 0.5);
  const avviso = finiti.length ? "<span class='or-fb-al' role='alert'>⚠ " + (finiti.length === 1 ? "Budget esaurito: " : "Budget esaurito per " + finiti.length + " centri: ")
    + finiti.map(c => esc(nomeRep(rep(c.reparto))) + (c.budget - (c.ordinato + c.in_lista) < -0.5 ? " (oltre di " + eur(c.ordinato + c.in_lista - c.budget) + ")" : "")).join(", ")
    + ". " + (livello1() ? "Un nuovo ordine oltre il limite va forzato." : "Un nuovo ordine oltre il limite non parte: lo forza il livello 1.") + "</span>" : "";
  return "<div class='or-fb' role='status' aria-label='Budget del mese'>" + avviso + "<span class='fl'>Budget di " + esc(meseTxt(B.mese)) + "</span> " + pill.join("") + pTot
    + (prod ? " <button type='button' class='or-fb-p m' data-or-a='budget-vai'>" + prod + (prod === 1 ? " prodotto vicino al limite" : " prodotti vicini al limite") + "</button>" : "") + "</div>";
}

function budgetHtml(d) {
  const B = d.budget;
  if (!B) return "";
  const att = centri(), U = S.ui, ed = U.budget, RP = window.MEDUZA_REPARTI;
  const eur = v => M.eur(v, 2);
  const mese = U.meseBud || B.mese, corrente = mese === B.mese;
  const limiteDi = id => { const x = B.righe.find(r => r[0] === id && r[1] === mese); return x ? x[2] : null; };
  const vociDi = id => B.voci.filter(x => x[0] === id && x[1] === mese);
  /* mesi proposti: da 2 mesi fa a 14 mesi avanti (si fissa il budget dell'anno prima che inizi) */
  const opz = [];
  for (let i = -2; i <= 14; i++) { const m = RC.ymPiu(B.mese, i); opz.push("<option value='" + m + "'" + (m === mese ? " selected" : "") + ">" + esc(meseTxt(m)) + "</option>"); }
  const righe = att.map(r => {
    const cc = corrente ? B.centri.find(x => x.reparto === r.id) : null;
    const lim = limiteDi(r.id), ordinato = cc ? cc.ordinato : null, pct = lim > 0 && ordinato != null ? ordinato / lim * 100 : null;
    const stato = lim == null ? ["nessun limite", "m"] : pct == null ? ["impostato", "g"] : pct > 100 ? ["oltre il budget", "a"] : pct >= 85 ? ["quasi al limite", "m"] : ["nel budget", "g"];
    const prop = RP && RP.propostaBudget ? RP.propostaBudget(r.id, mese) : { ok: false, motivo: "i centri non sono ancora caricati" };
    const modC = ed && ed.rep === r.id && ed.prod == null;
    const mod = modC
      ? "<input type='text' inputmode='decimal' id='or-bud-i' value='" + escA(ed.v) + "' placeholder='€ per " + escA(MESI_IT[Number(mese.slice(5, 7)) - 1]) + "' style='width:110px'> "
        + (prop.ok ? "<button type='button' class='btn pv-mini' data-or-a='budget-usa' data-v='" + prop.valore + "' title='Scrive la proposta nel campo: poi la puoi cambiare'>Usa la proposta</button> " : "")
        + "<button type='button' class='btn pv-mini' data-or-a='budget-salva' data-id='" + r.id + "'>Salva</button> "
        + "<button type='button' class='btn pv-mini' data-or-a='budget-anno' data-id='" + r.id + "' title='Stesso importo in tutti i mesi dell’anno di " + escA(meseTxt(mese)) + ", poi li ritocchi uno per uno'>Salva per tutto " + esc(mese.slice(0, 4)) + "</button> "
        + "<button type='button' class='btn pv-mini' data-or-a='budget-annulla'>Annulla</button>"
      : (livello1() ? "<button type='button' class='btn pv-mini' data-or-a='budget-apri' data-id='" + r.id + "' title='" + (lim == null ? "Imposta il budget" : "Modifica il budget") + "'>" + (lim == null ? "Imposta" : "✏️") + "</button> "
        + "<button type='button' class='btn pv-mini' data-or-a='bprod-apri' data-id='" + r.id + "' title='Un limite per un singolo prodotto'>+ Prodotto</button>" : "");
    const trend = prop.ok && prop.trend ? " × vendite " + (prop.trend.v >= 1 ? "+" : "") + M.num((prop.trend.v - 1) * 100, 1) + "%" : "";
    const pTxt = prop.ok
      ? "<div class='or-bud-p fl'>Proposta: <b>" + eur(prop.valore) + "</b> = spesa di " + esc(meseTxt(prop.anno.mese)) + " " + eur(prop.anno.tot) + trend
        + (prop.trend ? "" : (M.haRicavi ? " (vendite non confrontabili: nessuna correzione)" : " (senza vendite: nessuna correzione)")) + "</div>"
      : "<div class='or-bud-p fl'>Proposta non disponibile: " + esc(prop.motivo) + ".</div>";
    const voci = vociDi(r.id).map(([, , voce, imp]) => {
      const pr = B.prodotti.find(x => x.reparto === r.id && x.voce === voce);
      const p = voce.split("|"), um = p[p.length - 1], desc = p.slice(2, -1).join("|");
      const o = corrente && pr ? pr.ordinato : null, pc = o != null && imp > 0 ? o / imp * 100 : null;
      const f = v => um === "EUR" ? eur(v) : M.num(v, 3) + " " + um.toLowerCase();
      return "<div class='or-bud-pr'><span><b>" + esc(desc) + "</b> <span class='fl'>limite " + f(imp) + (o != null ? " · ordinato " + f(o) : "") + "</span> "
        + (pc != null ? "<span class='pill " + (pc > 100 ? "a" : pc >= 85 ? "m" : "g") + "'>" + (pc > 100 ? "oltre" : M.num(pc, 0) + "%") + "</span>" : "") + "</span>"
        + (livello1() ? "<button type='button' class='btn pv-mini fc-rosso' data-or-a='bprod-togli' data-id='" + r.id + "' data-voce='" + escA(voce) + "'>Togli</button>" : "") + "</div>";
    }).join("");
    const nuovoP = ed && ed.rep === r.id && ed.prod != null ? formProdotto(r, mese, ed) : "";
    return "<div class='or-bud-r'><div class='or-bud-n'>" + dotRep(r) + "<b>" + esc(nomeRep(r)) + "</b> <span class='pill " + stato[1] + "'>" + stato[0] + "</span></div>"
      + "<div class='or-bud-v'>" + (lim == null ? "<span class='fl'>nessun limite scritto" + (ordinato != null ? " · ordinato " + eur(ordinato) : "") + "</span>"
        : (ordinato != null ? "ordinato <b class='" + (pct > 100 ? "dn" : "") + "'>" + eur(ordinato) + "</b> su <b>" + eur(lim) + "</b> · restano <b class='" + (lim - ordinato < 0 ? "dn" : "up") + "'>" + eur(Math.max(0, lim - ordinato)) + "</b>"
          : "limite <b>" + eur(lim) + "</b>")
        + (cc && cc.senza_prezzo ? " <span class='fl' title='Prodotti mai fatturati: non hanno un prezzo e non entrano nel conto'>(" + cc.senza_prezzo + (cc.senza_prezzo === 1 ? " riga senza prezzo" : " righe senza prezzo") + ")</span>" : "")) + "</div>"
      + (lim != null && pct != null ? "<div class='or-bud-b'>" + M.bar(Math.min(pct, 100), 100, pct > 100 ? "var(--bad)" : pct >= 85 ? "var(--warn)" : "var(--ok)") + "</div>" : "<div></div>")
      + "<div class='or-bud-a'>" + mod + "</div>"
      + "<div class='or-bud-x'>" + (livello1() || lim == null ? pTxt : "") + voci + nuovoP + "</div></div>";
  }).join("");
  return "<details class='card' data-or-k='budget' style='margin-top:20px'" + (U.aperti.has("budget") || ed ? " open" : "") + "><summary><b>Budget degli ordini</b> <span class='fl'>" + esc(meseTxt(mese)) + "</span>" + infoBtn("bud") + "</summary>" + infoBox("bud")
    + "<div class='sd' style='margin:6px 0 8px'>Quanto ogni centro, e ogni prodotto, può ordinare nel mese. Il conto è sugli <b>ordini</b>, a ultimo prezzo di fattura (le fatture arrivano dopo). "
    + "Oltre il limite l’ordine <b>non parte</b>; solo il livello 1 può forzarlo o cambiare i budget. Un prodotto mai fatturato non ha prezzo e non entra nel conto in euro. Senza un limite scritto non si blocca niente. "
    + "La <b>proposta</b> è la spesa fatturata dello stesso mese dell’anno prima, corretta da quanto sono cambiate le vendite: la vedi, la cambi, la salvi tu.</div>"
    + "<label class='or-bud-m'>Mese <select data-or-bmese>" + opz.join("") + "</select></label>"
    + (righe || "<div class='fl or-vuota'>Nessun centro attivo.</div>") + "</details>";
}
/* il modulo di un limite per prodotto: si cerca fra i prodotti comprati, si sceglie euro o l'unita' del prodotto, si vede cosa si e' speso l'anno prima */
function formProdotto(r, mese, ed) {
  const sc = ed.prod && ed.prod.k ? prodotti().find(x => x.k === ed.prod.k) : null;
  const cerca = !sc && ed.cerca && ed.cerca.trim() ? perDescrizione(ed.cerca).slice(0, 6) : [];
  const RP = window.MEDUZA_REPARTI, pp = sc && RP ? RP.propostaProdotto(r.id, mese, sc.descrizione, sc.fornitore) : null;
  const um = sc ? (unitaCan(sc.unita) || "PZ") : "PZ";
  const hint = !pp ? (sc ? "<div class='or-bud-p fl'>Nessuna spesa di questo prodotto per il centro nel mese dell’anno prima.</div>" : "")
    : "<div class='or-bud-p fl'>Anno prima: <b>" + M.eur(pp.eur, 2) + "</b>" + (pp.qta != null ? " · " + M.num(pp.qta, 2) + " " + esc(String(pp.um).toLowerCase()) : "")
      + " → proposto <b>" + (ed.prod.grandezza === "euro" ? M.eur(pp.eurProposto, 2) : pp.qtaProposta != null ? M.num(pp.qtaProposta, 2) + " " + esc(String(pp.um).toLowerCase()) : "—") + "</b>"
      + (pp.trend ? "" : " (senza correzione vendite)") + "</div>";
  return "<div class='or-bud-f'><b>Limite per un prodotto</b>"
    + (sc ? "<div><b>" + esc(sc.descrizione) + "</b> <span class='fl'>" + esc(sc.fornitore) + "</span> <button type='button' class='or-x' data-or-a='bprod-cambia' title='Cambia prodotto' aria-label='Cambia prodotto'>✕</button></div>"
      : "<input type='search' id='or-bud-c' autocomplete='off' placeholder='Cerca il prodotto…' value='" + escA(ed.cerca || "") + "'>"
        + (cerca.length ? "<div class='or-ris'>" + cerca.map(p => "<button type='button' class='or-p' data-or-a='bprod-scegli' data-k='" + escA(p.k) + "'><b>" + esc(p.descrizione) + "</b> <span class='fl'>" + esc(p.fornitore) + "</span></button>").join("") + "</div>" : ""))
    + (sc ? "<div class='or-agg-r'><label>In<select data-or-bgr><option value='euro'" + (ed.prod.grandezza === "euro" ? " selected" : "") + ">euro (€)</option><option value='unita'" + (ed.prod.grandezza === "unita" ? " selected" : "") + ">" + esc(um.toLowerCase()) + " (unità del prodotto)</option></select></label>"
      + "<label>Limite<input type='text' inputmode='decimal' id='or-bud-pv' value='" + escA(ed.prod.v || "") + "' style='width:100px'></label>"
      + "<button type='button' class='btn pv-mini' data-or-a='bprod-salva' data-id='" + r.id + "'>Salva</button> <button type='button' class='btn pv-mini' data-or-a='budget-annulla'>Annulla</button></div>" + hint : "")
    + "</div>";
}

/* ---- la lista della spesa: una colonna per centro */
/* I QUADRANTI (D-250): un riquadro per centro, due per riga. Ogni prodotto ha «Invia →» (passa alla preparazione degli ordini) e il centro ha «Invia tutto». Una riga
   gia' inviata dice «In preparazione» e si puo' rimettere in lista con un clic. Sotto i quadranti il modulo per aggiungere un prodotto, che resta quello di prima. */
function quadranteHtml(d, r) {
  const rr = d.lista.filter(l => l.reparto === r.id), da = rr.filter(l => !l.preparata), pre = rr.length - da.length;
  const puo = puoOrdinare();
  return "<div class='card or-q4'" + (centroFeste(r) ? " data-or-feste tabindex='-1'" : "") + " style='--rp:var(--rp-" + r.colore + ")'><div class='or-q4-h'><div class='or-q4-t'>" + dotRep(r) + "<b>" + esc(nomeRep(r)) + "</b> <span class='fl'>" + rr.length + (rr.length === 1 ? " prodotto" : " prodotti") + "</span></div>"
    + (!rr.length ? "" : da.length ? "<button type='button' class='btn pri or-invia' data-or-a='invia-tutto' data-r='" + r.id + "'" + (S.ui.occupato ? " disabled" : "") + ">Invia tutto (" + da.length + ") →</button>"
      : "<span class='or-chip g'>✓ Tutto inviato</span>") + "</div>"
    + (rr.length ? rr.map(l => "<div class='or-riga or-r4" + (l.preparata ? " sent" : "") + "'><div class='or-r-d'><b>" + esc(l.descrizione) + "</b><div class='sm fl'>" + esc(l.fornitore) + (l.nota ? " · " + esc(l.nota) : "") + "</div></div>"
        + "<div class='or-q'><button type='button' class='or-pm' data-or-a='riga-meno' data-id='" + l.id + "' aria-label='Una in meno'>−</button>"
        + "<input type='text' inputmode='decimal' class='or-qi' id='or-q-" + l.id + "' data-or-q='" + l.id + "' value='" + escA(itn(l.quantita)) + "' aria-label='Quantità di " + escA(l.descrizione) + "'>"
        + "<button type='button' class='or-pm' data-or-a='riga-piu' data-id='" + l.id + "' aria-label='Una in più'>+</button>"
        + unitaSelect("class='or-un-s' data-or-u='" + l.id + "'" + (puo ? "" : " disabled"), l.unita, "unità", unitaAcquisto(l.descrizione, l.fornitore)) + "</div>"
        + "<div class='or-r4-a'>" + (l.preparata
          ? (() => {
            /* stesso controllo del pulsante in «Preparazione ordini» (D-313): se l'ordine non puo' partire lo si dice qui, invece di mostrare l'errore dopo il clic */
            const an = anteprimaDi(d, d.lista.filter(x => x.preparata && chiaveForn(x.fornitore) === chiaveForn(l.fornitore)));
            const blocco = !puoInviareOrdini() ? "Il tuo accesso è limitato ad alcuni centri: gli ordini ai fornitori li invia chi li usa tutti"
              : an && an.sforo.length && !livello1() ? "Supera il budget: solo il livello 1 può forzare l’ordine" : "";
            return "<button type='button' class='or-chip " + (blocco ? "m" : "g") + " or-chipb' data-or-a='conferma' data-f='" + escA(l.fornitore) + "'" + (blocco ? " disabled" : "") + " title='" + (blocco ? escA(blocco) : "Conferma l’ordine a " + escA(l.fornitore) + " e invialo") + "' aria-label='Conferma l’ordine a " + escA(l.fornitore) + "'>" + (blocco ? "🔒 Non consentito" : "✓ Conferma") + "</button>";
          })()
          + "<button type='button' class='or-x' data-or-a='riga-ritira' data-id='" + l.id + "' title='Rimetti in lista: non andrà nell’ordine' aria-label='Rimetti in lista " + escA(l.descrizione) + "'>↺</button>"
          : "<button type='button' class='btn or-invia1' data-or-a='invia' data-id='" + l.id + "' aria-label='Invia " + escA(l.descrizione) + " alla preparazione'" + (S.ui.occupato ? " disabled" : "") + ">Invia →</button>")
        + "<button type='button' class='or-x' data-or-a='riga-togli' data-id='" + l.id + "' title='Togli dalla lista' aria-label='Togli " + escA(l.descrizione) + "'>✕</button></div></div>").join("")
      : "<div class='fl or-vuota'>Lista vuota</div>")
    + "<button type='button' class='or-q4-add' data-or-a='aggiungi-in' data-r='" + r.id + "'>+ Aggiungi prodotto</button></div>";
}
function quadrantiOrdiniHtml(d) {
  const att = centri(), U = S.ui;
  const sel = U.agg.rep != null && att.some(r => r.id === U.agg.rep) ? U.agg.rep : att[0].id;
  const sug = U.sugg ? suggeriti(d.oggi, 7) : null;
  const scelto = U.agg.k ? prodotti().find(x => x.k === U.agg.k) || null : null;
  const cerca = U.cerca.trim() ? perDescrizione(U.cerca).slice(0, 8) : [];
  const senzaNumero = [...new Set(d.lista.concat(d.ordini).map(x => x.fornitore))].filter(f => { const c = d.contatti.get(chiaveForn(f)); return !(c && (c.wa || c.email)); });
  const aperto = U.aperti.has("aggiungi");
  return (senzaNumero.length ? "<div class='or-avviso' role='note'><span><b>" + senzaNumero.length + (senzaNumero.length === 1 ? " fornitore senza" : " fornitori senza") + " WhatsApp né e-mail.</b> <span class='fl'>Aggiungili una volta: restano salvati per gli ordini futuri.</span></span>"
      + "<button type='button' class='btn pv-mini' data-or-a='numeri'>Aggiungi i contatti</button></div>" : "")
    + "<div class='or-quads'>" + att.map(r => quadranteHtml(d, r)).join("") + "</div>"
    + (!aperto ? "" : "<div class='card or-agg' data-or-k='aggiungi'><div class='or-agg-h'><b>Aggiungi prodotto</b><button type='button' class='or-x' data-or-a='aggiungi-chiudi' title='Chiudi' aria-label='Chiudi'>✕</button></div>"
    + "<div class='or-agg-r'><label>Centro<select data-or-rep>" + att.map(r => "<option value='" + r.id + "'" + (r.id === sel ? " selected" : "") + ">" + esc(nomeRep(r)) + "</option>").join("") + "</select></label></div>"
    + "<div class='ft-barra'><input type='search' id='or-cerca' autocomplete='off' aria-label='Prodotto' placeholder='Cerca un prodotto tra quelli comprati nell’ultimo anno…' value='" + escA(U.cerca) + "'></div>"
    + (scelto ? "<div class='or-ris'><div class='or-p' style='cursor:default;border-color:var(--acc)'><b>" + esc(scelto.descrizione) + "</b> <span class='fl'>" + esc(scelto.fornitore) + (scelto.unita ? " · " + esc(scelto.unita) : "") + "</span> "
      + "<button type='button' class='or-x' data-or-a='scegli-togli' title='Cambia prodotto' aria-label='Cambia prodotto'>✕</button></div></div>" : "")
    + (!scelto && cerca.length ? "<div class='or-ris'>" + cerca.map(p => {
      const ritmo = RC.ritmoProdotto(p.acq, d.oggi);
      return "<button type='button' class='or-p' data-or-a='scegli' data-k='" + escA(p.k) + "'><b>" + esc(p.descrizione) + "</b> <span class='fl'>" + esc(p.fornitore) + (p.unita ? " · " + esc(p.unita) : "")
        + (p.macro && livello(p) ? " · " + esc(String(p.macro).toLowerCase()) : "")
        + (ritmo ? " · di solito " + itn(ritmo.tipica) + " ogni " + itn(ritmo.intervallo) + " gg" : "") + "</span></button>";
    }).join("") + "</div>" : (!scelto && U.cerca.trim() ? "<div class='fl or-vuota'>Nessun prodotto comprato nell’ultimo anno con questo testo.</div>" : ""))
    + "<div class='or-agg-r'><label>Quantità<input type='text' inputmode='decimal' id='or-aq' value='" + escA(U.agg.q) + "' placeholder='es. 10' style='width:90px'></label>"
    + "<label>Unità" + unitaSelect("id='or-au'", U.agg.unita || (scelto && scelto.unita) || "", "come in fattura", scelto ? [...scelto.umAcq.keys()] : []) + "</label>"
    + "<button type='button' class='btn pri' data-or-a='aggiungi' style='align-self:flex-end'" + (scelto && !U.aggiungendo ? "" : " disabled") + ">" + (U.aggiungendo ? "Aggiungo…" : "Aggiungi") + "</button>"
    + "<span class='fl' style='align-self:flex-end;padding-bottom:6px'>" + (scelto ? "Scrivi la quantità e premi Aggiungi; poi si cambia con − e +." : "Prima scegli il prodotto dall’elenco, poi la quantità.") + "</span></div>"
    + "<div class='or-agg-r'><button type='button' class='btn pv-mini' data-or-a='sugg'>" + (U.sugg ? "Nascondi i suggerimenti" : "💡 Cosa si compra di solito in questi giorni") + "</button></div>"
    + (sug ? suggeritiHtml(sug) : "") + "</div>");
}
function suggeritiHtml(sug) {
  if (!sug.length) return "<div class='fl or-vuota'>Nessun prodotto con un ritmo d’acquisto regolare in scadenza nei prossimi 7 giorni.</div>";
  return "<div class='sd' style='margin:8px 0 4px'>Prodotti che compri a intervalli regolari e che è ora di ricomprare. È una <b>stima dal ritmo d’acquisto</b>, non la giacenza: il sistema non sa quanto ne hai in magazzino (serve la cassa).</div>"
    + "<div class='or-ris'>" + sug.map(({ p, r }) => "<button type='button' class='or-p' data-or-a='scegli' data-k='" + escA(p.k) + "' data-q='" + escA(itn(r.tipica)) + "'><b>" + esc(p.descrizione) + "</b> <span class='fl'>"
      + esc(p.fornitore) + " · di solito " + itn(r.tipica) + " " + esc(p.unita || "") + " ogni " + itn(r.intervallo) + " gg · "
      + (r.fra < 0 ? "in ritardo di " + (-r.fra) + " gg" : r.fra === 0 ? "atteso oggi" : "tra " + r.fra + " gg") + "</span></button>").join("") + "</div>";
}

/* D-313: «dopo questo ordine restano X» per ogni centro con un limite toccato dall'ordine; «il budget finisce» se arriva a zero; «oltre» se sfora */
function effettoHtml(an) {
  const e = an && an.effetto;
  if (!e || !e.length) return "";
  const eur = v => M.eur(v, 0);
  return "<div class='or-eff' aria-label='Budget dopo questo ordine'>" + e.map(z => {
    const r = rep(z.reparto), sfora = z.resta < -0.5, fine = !sfora && z.resta < 0.5, cl = sfora ? "a" : fine || (z.budget > 0 && z.dopo / z.budget >= 0.85) ? "m" : "g";
    return "<span class='or-fb-p " + cl + "' title='" + escA(nomeRep(r) + ": già ordinato nel mese + questo ordine = " + M.eur(z.dopo, 2) + " su " + M.eur(z.budget, 2)) + "'>" + dotRep(r) + "<b>" + esc(nomeRep(r)) + "</b> "
      + (sfora ? "oltre di <b>" + eur(-z.resta) + "</b>" : fine ? "il budget <b>finisce</b> con questo ordine" : "dopo l’ordine restano <b>" + eur(z.resta) + "</b>") + " <span class='fl'>su " + eur(z.budget) + "</span></span>";
  }).join("") + "</div>";
}
/* l'anteprima del server per il gruppo di righe di un fornitore (lo stesso conto del blocco): null se il server non l'ha mandata */
function anteprimaDi(d, righe) {
  const A = d.budget && d.budget.anteprima;
  if (!A || !righe.length) return null;
  const ids = new Set(righe.map(l => l.id));
  return A.find(a => a.ids.some(i => ids.has(i))) || null;
}
/* LE «i» CHE SPIEGANO LE REGOLE (03/11): un bottone ⓘ apre un riquadro con il calcolo, scritto come lo fa il codice. Un bottone e non un suggerimento al passaggio
   del mouse, perche' sul telefono il passaggio non c'e'. Il testo e' qui, in un posto solo, accanto alle funzioni che descrive. */
const INFO = {
  bud: ["Come si calcola il budget degli ordini",
    ["<b>Cosa conta come speso.</b> Gli <b>ordini</b>, non le fatture (arrivano settimane dopo). Ogni riga d'ordine vale quantità × <b>ultimo prezzo di fattura</b> di quel prodotto (stesso fornitore, stessa unità). "
      + "Il mese è quello in cui l'ordine è stato <b>creato</b>. La fascia in cima e l'avviso sulla riga del fornitore contano anche ciò che è già nella lista della spesa.",
     "<b>Prodotto mai fatturato.</b> Non ha un prezzo: nel limite in euro vale 0 € e viene segnalato come «riga senza prezzo». Nel limite in kg/pz/litri conta invece la quantità.",
     "<b>Proposta «stesso mese dell'anno prima».</b> È la spesa <b>fatturata</b> di quel centro nello stesso mese dell'anno prima (la sua quota, con la divisione dei prodotti fra i centri che usi già in Centri di costo), "
      + "<b>moltiplicata per l'andamento delle vendite</b>: vendite (imponibile) del mese <b>precedente</b> a quello scelto ÷ vendite dello stesso mese un anno prima. Il rapporto è tenuto fra ×0,5 e ×2.",
     "<b>Esempio.</b> Entrecote dell'anno prima 600 €, metà alla braceria = 300 €; vendite +7% → 300 × 1,07 = <b>321,08 €</b>.",
     "<b>Quando non c'è correzione.</b> Se le vendite mancano, o un mese è a zero, la proposta è la sola spesa dell'anno prima e lo dice. Se l'anno prima non ci sono fatture, la proposta non c'è: non si inventa un numero.",
     "<b>Il mese di riferimento non si sceglie.</b> Si sceglie il mese del <b>limite</b> (anche futuro, per fissare l'anno); per le vendite si guarda sempre il solo mese prima, come hai chiesto. La proposta è solo un suggerimento: scrivi tu l'importo.",
     "<b>Blocco.</b> Oltre il limite del centro, o del singolo prodotto, «Prepara l'ordine» si ferma e dice di quanto. Solo il livello 1 può forzarlo, dopo una conferma: resta scritto sull'ordine e nel registro modifiche. Un centro o un prodotto senza limite scritto non si blocca mai."]],
  arr: ["Cosa succede quando un ordine è arrivato",
    ["<b>Da ordinare, in consegna, archivio.</b> Un ordine preparato sta in <b>Da ordinare</b> finché non lo mandi: apri WhatsApp, lo invii, spunti <b>ho inviato l’ordine</b> e passa in <b>In consegna</b> (e in <b>Archivio</b>). In consegna controlli ogni prodotto: <b>verde</b> arrivato, <b>giallo</b> arrivato in parte, <b>rosso</b> non arrivato. La merce arrivata compare anche dentro il centro, in <b>Centri di costo → il centro → Merce arrivata</b>, e un ordine inviato rende verde il riquadro del centro finché la merce non è arrivata.",
     "<b>Ordine completo</b> (ogni prodotto arrivato) o <b>chiuso con mancanze</b>: esce da «In consegna» e resta nell'<b>Archivio</b>. Da lì si apre per rivedere cosa è arrivato; un ordine chiuso con mancanze si può riaprire.",
     "<b>Consegna parziale.</b> Un prodotto arrivato solo in parte è giallo e l'ordine finisce fra gli «Ordini parzialmente consegnati»: da lì «Segnala anomalia al fornitore» apre WhatsApp col messaggio già scritto (cosa è stato ordinato, cosa è arrivato, cosa manca). Il gestionale non spedisce: lo manda la persona.",
     "<b>Valore dell'ordine.</b> Somma, per ogni prodotto ordinato, di quantità × <b>ultimo prezzo di fattura</b> (stesso fornitore, stessa unità). I prodotti mai fatturati non hanno un prezzo e sono contati a parte. Chi registra solo le consegne non vede i prezzi.",
     "<b>Lista della spesa.</b> Era già pulita: «Prepara l'ordine» sposta le righe di quel fornitore dalla lista all'ordine. Alla conclusione non c'è altro da azzerare.",
     "<b>Budget.</b> L'ordine concluso <b>continua a contare</b> nel budget del mese. Se contasse solo finché è aperto, ogni arrivo libererebbe di nuovo il limite e il blocco non servirebbe a niente.",
     "<b>Pagina Centri di costo.</b> Non cambia alla conclusione: calcola la spesa dalle <b>fatture</b>. Le consegne le servono solo per dividere la spesa fra i centri (è il segnale più forte). Per questo i prezzi e la spesa per centro si aggiornano quando arriva la fattura, non quando arriva la merce.",
     "<b>Arrivo.</b> Ogni scelta si registra subito, come <b>una consegna con la data di oggi</b>. «Arrivato» vale quanto ancora manca di quel prodotto; «Parziale» apre la quantità: scrivila e premi «Registra» (divisa fra i centri in proporzione a quanto avevano chiesto). Con più prodotti da ricevere c'è anche «Tutto arrivato». Un prodotto che non arriva non si registra: dopo la prima consegna resta rosso. Per DDT, una data diversa o merce non ordinata si usa «Registra la consegna» nei dettagli dell'ordine."]],
};
function infoBtn(k) {
  const on = S.ui.info.has(k);
  return " <button type='button' class='or-ib" + (on ? " on" : "") + "' data-or-a='info' data-k='" + k + "' aria-expanded='" + (on ? "true" : "false") + "' aria-label='Come funziona: " + escA(INFO[k][0]) + "' title='Come funziona'>ⓘ</button>";
}
function infoBox(k) {
  if (!S.ui.info.has(k)) return "";
  return "<div class='or-info' role='note'><b>" + esc(INFO[k][0]) + "</b>" + INFO[k][1].map(t => "<p>" + t + "</p>").join("") + "</div>";
}

/* ---- IN CONSEGNA (12/11): la scheda di un ordine inviato. Ogni prodotto e' verde (arrivato tutto), giallo (arrivato in parte) o rosso (non arrivato); finche' nessuno
   l'ha controllato e' neutro. Chi riceve sceglie per ogni prodotto «Arrivato / Parziale / Non arrivato» (con «Parziale» scrive quanti ne sono arrivati) e preme
   «Conferma verifica»: nasce UNA consegna di oggi con cio' che e' arrivato. Il rosso dopo la verifica e' un prodotto di un ordine gia' controllato che non e' arrivato.
   Il resto (messaggio, consegne registrate, DDT) sta in «Dettagli», chiuso. Chi non puo' registrare consegne la vede in sola lettura. */
const chiaveProd = p => p.righe.map(r => r.id).join(",");
const STATO_TXT = { g: "Arrivato", y: "Parziale", r: "Non arrivato", n: "In attesa" };
const ST_CL = { tutto: "g", parte: "y", zero: "r" };
function statoProdotto(o, p, bozza) {
  const s = bozza && bozza.get(chiaveProd(p));
  if (s) return s.st === "parte" && numDa(s.q) >= p.manca - TOL && p.manca > TOL ? "g" : ST_CL[s.st];
  if (p.manca <= TOL) return "g";
  if (p.arrivata > TOL) return "y";
  return o.consegne.length ? "r" : "n";
}
/* A che punto e' la verifica di un ordine: quanti prodotti ancora attesi hanno una scelta valida, e se almeno uno arriva (se non arriva niente non c'e' nulla da registrare). */
function verifica(o, bozza) {
  const pend = riepilogoOrdine(o).prodotti.filter(p => p.manca > TOL);
  const valida = s => !!s && (s.st !== "parte" || numDa(s.q) > 0);
  const nSt = pend.filter(p => valida(bozza.get(chiaveProd(p)))).length;
  const arrivera = pend.some(p => { const s = bozza.get(chiaveProd(p)); return !!s && (s.st === "tutto" || (s.st === "parte" && numDa(s.q) > 0)); });
  return { pend, nSt, arrivera, pronta: pend.length > 0 && nSt === pend.length && arrivera };
}
function rigaProdotto(o, p, bozza, puo) {
  const k = chiaveProd(p), s = bozza.get(k), st = statoProdotto(o, p, bozza), compl = p.manca <= TOL;
  const um = p.unita ? " " + esc(p.unita) : "";
  const sub = p.arrivata > TOL ? " · arrivati " + itn(p.arrivata) + (compl ? "" : " · mancano " + itn(p.manca)) : "";
  let az;
  if (compl) az = "<span class='or-chip g'>✓ Arrivato</span>";
  else if (!puo) az = "<span class='or-chip " + st + "'>" + STATO_TXT[st] + "</span>";
  else {
    const b = (x, t) => "<button type='button' class='or-sg " + ST_CL[x] + (s && s.st === x ? " on" : "") + "' data-or-a='arr-set' data-id='" + o.id + "' data-k='" + escA(k) + "' data-s='" + x + "' aria-pressed='" + (s && s.st === x ? "true" : "false") + "'>" + t + "</button>";
    az = "<span class='or-sgs' role='group' aria-label='Esito di " + escA(p.descrizione) + "'>" + b("tutto", "Arrivato") + b("parte", "Parziale") + "</span>";
  }
  const quanti = puo && !compl && s && s.st === "parte"
    ? "<div class='or-pq'><label>Quanti ne sono arrivati? <input type='text' inputmode='decimal' id='or-pq-" + o.id + "-" + k.replace(/,/g, "_") + "' data-or-arrq='" + o.id + "|" + escA(k) + "' value='" + escA(s.q) + "' placeholder='0' aria-label='Quantità arrivata di " + escA(p.descrizione) + "'></label>"
      + "<button type='button' class='btn pri pv-mini' data-or-a='arr-parte' data-id='" + o.id + "' data-k='" + escA(k) + "'" + (S.ui.occupato ? " disabled" : "") + ">Registra</button>"
      + "<span class='fl'>su " + itn(p.manca) + um + " ancora attesi</span></div>" : "";
  return "<div class='or-pr s-" + st + (compl ? " done" : "") + "'><div class='or-pr-d'><b>" + esc(p.descrizione) + "</b><span class='fl'>" + itn(p.ordinata) + um + " ordinati" + sub + "</span>" + noteRighe(p.righe) + "</div>"
    + "<div class='or-pr-a'>" + az + "</div>" + quanti + "</div>";
}
function cardConsegna(d, o, puo) {
  const ri = riepilogoOrdine(o), bozza = S.ui.arr.get(o.id) || new Map();
  const tot = ri.prodotti.length, fatti = ri.prodotti.filter(p => p.manca <= TOL).length;
  const V = verifica(o, bozza), gialli = V.pend.filter(p => p.arrivata > TOL), rossi = V.pend.filter(p => p.arrivata <= TOL);
  const sc = (Date.parse(d.oggi) - Date.parse(String(o.creato).slice(0, 10))) / 864e5;
  const extra = ri.extra.length ? "<div class='sm' style='margin:6px 0'><b>Arrivato e non ordinato:</b> " + ri.extra.map(r => esc(r.descrizione) + " " + itn(r.quantita) + " (" + esc(rep(r.reparto).nome) + ")").join("; ") + "</div>" : "";
  const az = puo && V.pend.length > 1
    ? "<div class='or-az'><button type='button' class='btn or-conf' data-or-a='arr-tutti' data-id='" + o.id + "'" + (S.ui.occupato ? " disabled" : "") + ">✓ Tutto arrivato (" + V.pend.length + " prodotti)</button></div>" : "";
  const anomalia = parzialmenteConsegnato(o)
    ? "<div class='or-anom'><span><b>⚠ Consegna incompleta.</b> <span class='fl'>" + [gialli.length ? gialli.length + (gialli.length === 1 ? " prodotto arrivato in parte" : " prodotti arrivati in parte") : "", rossi.length ? rossi.length + (rossi.length === 1 ? " non arrivato" : " non arrivati") : ""].filter(Boolean).join(" · ") + "</span></span>" + anomaliaBtn(d, o) + "</div>" : "";
  return "<article class='or-card sent' data-or-ord='" + o.id + "'>"
    + testaOrdine(o, "<span class='or-nums' aria-label='Stato dei prodotti'>"
      + [["g", fatti, "arrivati", "arrivato"], ["y", gialli.length, "in parte", "in parte"], ["r", rossi.length, "non arrivati", "non arrivato"]].filter(x => x[1]).map(x => "<span class='or-chip " + x[0] + "'><b>" + x[1] + "</b> " + (x[1] === 1 ? x[3] : x[2]) + "</span>").join("")
      + "</span>" + (isFinite(sc) && sc >= 1 ? "<span class='fl'>ordine di " + Math.round(sc) + (Math.round(sc) === 1 ? " giorno fa" : " giorni fa") + "</span>" : ""), { senzaValore: true, html: true })
    + "<div class='or-prog' aria-hidden='true'><i style='width:" + (tot ? Math.round(fatti / tot * 100) : 0) + "%'></i></div>"
    + "<div class='or-prs'>" + ri.prodotti.map(p => rigaProdotto(o, p, bozza, puo)).join("") + "</div>"
    + extra + anomalia + az + ordineHtml(d, o, true) + "</article>";
}
/* LA SEGNALAZIONE AL FORNITORE (12/11): dai prodotti gialli parte un messaggio con cio' che manca. Come per l'ordine, il gestionale non spedisce niente (D-108):
   apre WhatsApp col testo pronto, lo manda la persona. Senza numero salvato il bottone lo chiede (a chi puo' salvarlo). */
function testoAnomalia(d, o) {
  const mancano = riepilogoOrdine(o).prodotti.filter(p => p.manca > TOL);
  return "Buongiorno" + (o.fornitore ? " " + o.fornitore : "") + ",\nsull’ordine " + (numOrd(o) ? numOrd(o).replace(/^n\. /, "") + " " : "") + "del " + dataIT(o.creato) + " la consegna è risultata incompleta:\n\n"
    + mancano.map((p, i) => (i + 1) + ". " + String(p.descrizione).trim() + " — ordinati " + itn(p.ordinata) + (p.unita ? " " + p.unita : "") + ", arrivati " + itn(p.arrivata) + ", mancano " + itn(p.manca)).join("\n")
    + "\n\nVi chiediamo di verificare e di confermarci quando arriverà il resto.\n\nGrazie" + (d.locale ? ", " + d.locale : "");
}
function anomaliaBtn(d, o) {
  const c = d.contatti.get(chiaveForn(o.fornitore)), link = c && c.wa ? RC.linkWa(c.wa, testoAnomalia(d, o)) : null;
  if (link) return "<a class='btn or-wa' href='" + escA(link) + "' target='_blank' rel='noopener noreferrer' data-or-a='wa-anomalia'>Segnala anomalia al fornitore</a>";
  return puoOrdinare() ? "<button type='button' class='btn' data-or-a='contatto-apri' data-f='" + escA(o.fornitore) + "' title='Serve il numero WhatsApp del fornitore'>Segnala anomalia: inserisci il numero</button>"
    : "<span class='fl'>manca il numero WhatsApp del fornitore: lo inserisce chi crea gli ordini</span>";
}

/* ---- L'ARCHIVIO (12/11): ogni ordine INVIATO, anche quello che aspetta ancora la merce, e ogni ordine concluso, di sempre. Si carica quando si apre la vista;
   ricerca, stato e date; a pagine. Ogni ordine e' una riga chiusa con id, data di invio e valore; dentro, il dettaglio. */
function archivioHtml(d) {
  const A = S.ui.arch, dati = A.dati;
  if (!dati && !A.caricando && !A.errore) Promise.resolve().then(caricaArchivio);       // la prima volta lo chiede da solo
  const fil = !!(A.q || A.stato || A.dal || A.al);
  const opt = (v, t) => "<option value='" + v + "'" + (A.stato === v ? " selected" : "") + ">" + t + "</option>";
  const filtri = "<div class='or-arc-f'><input type='search' id='or-arc-q' placeholder='Cerca fornitore, n. ordine o prodotto…' autocomplete='off' value='" + escA(A.q) + "'>"
    + "<label>Stato <select data-or-arc='stato'>" + opt("", "tutti") + opt("attesa", "in attesa di merce") + opt("consegnato", "consegnati") + opt("chiuso", "chiusi con mancanze") + "</select></label>"
    + "<label>Dal <input type='date' data-or-arc='dal' value='" + escA(A.dal) + "'></label><label>Al <input type='date' data-or-arc='al' value='" + escA(A.al) + "'></label>"
    + (fil ? "<button type='button' class='btn pv-mini' data-or-a='arc-pulisci'>Azzera i filtri</button>" : "") + "</div>";
  let corpo;
  if (A.errore) corpo = "<div class='sd'>⚠ " + esc(A.errore) + " <button type='button' class='btn pv-mini' data-or-a='arc-ricarica'>Riprova</button></div>";
  else if (!dati) corpo = "<div class='sd'>Carico l’archivio…</div>";
  else {
    const rr = dati.ordini.map(o => {
      const ri = riepilogoOrdine(o), tot = ri.prodotti.length, st = STATI[o.stato] || [o.stato, "m"];
      const ult = o.consegne.length ? o.consegne[o.consegne.length - 1].data : null;
      const man = ri.prodotti.filter(p => p.manca > TOL);
      return "<details class='or-arc-o" + (o.inviato_il ? " sent" : "") + "' data-or-k='ao:" + o.id + "'" + (S.ui.aperti.has("ao:" + o.id) ? " open" : "") + "><summary>"
        + "<b class='or-num'>" + esc(numOrd(o) || "ordine " + o.id) + "</b> <span class='or-fn'>" + esc(o.fornitore) + "</span> <span class='pill " + st[1] + "'>" + st[0] + "</span> "
        + "<span class='fl'>" + (o.inviato_il ? "inviato il " + dataInvio(o) : "ordine del " + dataIT(o.creato) + " · non inviato") + (ult ? " · ultima consegna " + dataIT(ult) : "") + " · " + tot + (tot === 1 ? " prodotto" : " prodotti")
        + (man.length ? " · <span class='wr'>" + man.length + (man.length === 1 ? " non arrivato" : " non arrivati") + "</span>" : "") + "</span> " + valoreHtml(o.righe) + "</summary>"
        + "<table class='rp-tb or-tb'><thead><tr><th>Prodotto</th><th class='num'>Ordinato</th><th class='num'>Arrivato</th><th class='num'>Manca</th><th>Per centro</th></tr></thead><tbody>"
        + ri.prodotti.map(p => { const arr = arrivatoPerRiga(o);
          return "<tr><td><b>" + esc(p.descrizione) + "</b>" + noteRighe(p.righe) + "</td><td class='num'>" + itn(p.ordinata) + " " + esc(p.unita || "") + "</td><td class='num'>" + (p.arrivata ? itn(p.arrivata) : "—") + "</td>"
            + "<td class='num'>" + (p.manca > TOL ? "<span class='dn'>" + itn(p.manca) + "</span>" : "<span class='up'>✓</span>") + "</td><td>"
            + p.righe.map(r => { const rp = rep(r.reparto); return "<span class='or-pc'>" + dotRep(rp) + esc(rp.nome) + " " + itn(r.quantita) + (arr.get(r.id) ? " <span class='fl'>(arrivati " + itn(arr.get(r.id)) + ")</span>" : "") + "</span>"; }).join(" ") + "</td></tr>"; }).join("")
        + "</tbody></table>"
        + (ri.extra.length ? "<div class='sm' style='margin:6px 0'><b>Arrivato e non ordinato:</b> " + ri.extra.map(r => esc(r.descrizione) + " " + itn(r.quantita) + " (" + esc(rep(r.reparto).nome) + ")").join("; ") + "</div>" : "")
        + (o.consegne.length ? "<div class='or-cons'><b>Consegne</b>" + o.consegne.map(c2 => "<div class='or-cons-r'><span>" + dataIT(c2.data) + (c2.ddt ? " · DDT " + esc(c2.ddt) : "") + " · "
          + c2.righe.map(r => itn(r.quantita) + " " + esc(r.descrizione) + " → " + esc(rep(r.reparto).nome)).join("; ") + (c2.nota ? " · " + esc(c2.nota) : "") + "</span></div>").join("") + "</div>" : "")
        + (o.stato === "chiuso" ? "<div class='sm fl' style='margin-top:6px'>Chiuso il " + dataIT(o.chiuso_il) + (o.motivo_chiusura ? ": " + esc(o.motivo_chiusura) : "") + "</div>" : "")
        + (puoOrdinare() && o.stato === "chiuso" ? "<div class='or-az'><button type='button' class='btn pv-mini' data-or-a='arc-riapri' data-id='" + o.id + "'>Riapri l’ordine</button></div>" : "")
        + "</details>";
    }).join("");
    const pag = dati.pagine > 1 ? "<div class='or-arc-p'><button type='button' class='btn pv-mini' data-or-a='arc-pag' data-p='" + (dati.pagina - 1) + "'" + (dati.pagina <= 1 ? " disabled" : "") + ">← Più recenti</button> "
      + "<span class='fl'>pagina " + dati.pagina + " di " + dati.pagine + "</span> <button type='button' class='btn pv-mini' data-or-a='arc-pag' data-p='" + (dati.pagina + 1) + "'" + (dati.pagina >= dati.pagine ? " disabled" : "") + ">Più vecchi →</button></div>" : "";
    corpo = "<div class='fl' style='margin:6px 0'>" + dati.totale + (dati.totale === 1 ? " ordine" : " ordini") + (fil ? " con questi filtri" : " in tutto") + "</div>"
      + (rr || "<div class='fl or-vuota'>Nessun ordine" + (fil ? " con questi filtri" : " ancora") + ".</div>") + pag;
  }
  return "<div class='or-arc'>" + filtri + corpo + "</div>";
}
function caricaArchivio() {
  const A = S.ui.arch;
  if (A.caricando) return Promise.resolve();
  A.caricando = true; A.errore = "";
  const q = new URLSearchParams({ archivio: "1", pagina: String(A.pagina) });
  if (A.q.trim()) q.set("q", A.q.trim());
  if (A.stato) q.set("stato", A.stato);
  if (A.dal) q.set("dal", A.dal);
  if (A.al) q.set("al", A.al);
  return fetch(API + "?" + q.toString(), { credentials: "same-origin", headers: { "Accept": "application/json" } })
    .then(r => r.status === 401 ? (location.href = "/", Promise.reject(new Error("sessione scaduta"))) : r.json().catch(() => ({})).then(j => { if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status); return j; }))
    .then(j => { A.dati = j; A.pagina = j.pagina || A.pagina; }, e => { A.errore = (e && e.message) || String(e); })
    .then(() => { A.caricando = false; dipingi(); });
}

/* ---- gli ordini */
/* LA PREPARAZIONE DEGLI ORDINI (D-250): sotto i quadranti, un riquadro per fornitore con i prodotti «inviati» dai centri. Il messaggio c'e' ma e' CHIUSO (si apre dal ▸ e
   si modifica); la modalita' d'invio si sceglie con tre pulsanti: WhatsApp, e-mail, copia testo. Il gestionale non spedisce niente (D-108): apre l'app e lo manda la persona.
   «Invia questo ordine» crea l'ordine (con solo i prodotti inviati) e lo mette in transito; «Invia tutti gli ordini» lo fa per ogni fornitore con un invio possibile. */
const modoDi = (d, f) => { const c = d.contatti.get(chiaveForn(f)); const m = S.ui.modo[chiaveForn(f)]; return m || (c && c.wa ? "wa" : c && c.email ? "mail" : "copia"); };
function preparazioneHtml(d) {
  const perForn = new Map();
  for (const l of d.lista) {
    if (!l.preparata) continue;
    const k = chiaveForn(l.fornitore);
    let x = perForn.get(k);
    if (!x) perForn.set(k, x = { f: l.fornitore, righe: [] });
    x.righe.push(l);
  }
  const daFare = [...perForn.values()].sort((a, b) => a.f.localeCompare(b.f, "it"));
  const ap = ordiniDaInviare(d);
  const nProd = daFare.reduce((t, x) => t + RC.sommaPerProdotto(x.righe).length, 0) + ap.reduce((t, o) => t + riepilogoOrdine(o).prodotti.length, 0);
  const tutti = daFare.length + ap.length;
  /* un solo fornitore su un solo centro: il riepilogo aggregato in testata ripeterebbe quello che c'e' gia' nel centro e nella scheda sotto (Walter, 07/12) */
  const unico = daFare.length === 1 && !ap.length && new Set(daFare[0].righe.map(l => l.reparto)).size === 1;
  const valoreTot = daFare.reduce((t, x) => { const an = anteprimaDi(d, x.righe); return t + (an && an.valore > 0 ? an.valore : 0); }, 0);
  let h = "<details class='or-prep' data-or-k='prep'" + (S.ui.aperti.has("prep") ? " open" : "") + "><summary class='or-prepH'><span class='or-prepT'><span class='or-prepC' aria-hidden='true'></span><h3>Preparazione ordini</h3>"
    + (tutti && !unico ? "<span class='or-vn b'>" + tutti + (tutti === 1 ? " fornitore" : " fornitori") + " · " + nProd + (nProd === 1 ? " prodotto" : " prodotti") + "</span>" : "") + "</span>"
    + (valoreTot > 0 && !unico ? "<span class='or-prepV'>circa <b>" + M.eur(valoreTot, 2) + "</b></span>" : "") + "</summary>"
    + (tutti > 1 ? "<div class='or-prepB'><span class='fl'>Hai " + tutti + " ordini pronti: mandali uno per uno, o tutti insieme.</span><button type='button' class='btn ok' data-or-a='invia-tutti-ordini'" + (S.ui.occupato || !puoInviareOrdini() ? " disabled" : "") + ">Invia tutti gli ordini (" + tutti + ") →</button></div>" : "");
  if (!tutti) return h + "<div class='or-vuoto'><b>Niente in preparazione.</b><div class='fl'>Premi «Invia →» su un prodotto, o «Invia tutto» su un centro: qui compare l’ordine per ogni fornitore.</div></div></details>";
  h += daFare.map(x => {
    const tot = RC.sommaPerProdotto(x.righe), c = d.contatti.get(chiaveForn(x.f));
    const an = anteprimaDi(d, x.righe), sfora = !!(an && an.sforo.length), modo = modoDi(d, x.f), kf = chiaveForn(x.f);
    const aperto = S.ui.aperti.has("msg:" + kf);
    const testo = RC.messaggioOrdine({ fornitore: x.f, locale: d.locale, righe: tot });
    const senzaC = !(c && (c.wa || c.email));
    const stato = sfora ? " fo-r" : senzaC ? " fo-y" : "";
    const scelta = S.ui.scelta === kf && !!(c && c.wa && c.email);
    const sforoTxt = sfora ? an.sforo.map(z => z.nome + (z.prodotto ? " · " + z.prodotto : "") + " oltre di " + (z.um === "EUR" ? M.eur(z.oltre, 2) : M.num(z.oltre, 2) + " " + String(z.um).toLowerCase())).join("; ") : "";
    return "<div class='card or-fo" + stato + "' data-or-forn='" + escA(kf) + "'><div class='or-fo-h'><div class='or-fo-t'><b class='or-fo-n'>" + esc(x.f) + "</b> <span class='fl'>" + tot.length + (tot.length === 1 ? " prodotto" : " prodotti") + "</span></div>"
      + (an && an.valore > 0 ? "<div class='or-an'>Vale circa <b>" + M.eur(an.valore, 2) + "</b>" + (an.senza_prezzo ? "<span class='fl'>" + an.senza_prezzo + (an.senza_prezzo === 1 ? " riga senza prezzo" : " righe senza prezzo") + "</span>" : "") + "</div>" : "") + "</div>"
      + effettoHtml(an)
      + (sfora ? "<div class='or-ban r' role='alert'>⚠ <span>Supera il budget: " + esc(sforoTxt) + (livello1() ? "" : ". <b>Solo il livello 1 può forzare l’ordine.</b>") + "</span></div>" : "")
      + (!puoInviareOrdini() ? "<div class='or-ban y' role='status'>🔒 <span>Il tuo accesso è limitato ad alcuni centri: l’ordine a questo fornitore raccoglie i prodotti di tutti i centri, quindi lo invia chi li usa tutti.</span></div>" : "")
      + (senzaC ? "<div class='or-ban y'>Mancano WhatsApp ed e-mail di questo fornitore: aggiungili per poter inviare.</div>" : "")
       + "<div class='or-fo-r'>" + tot.map(t => {
         const uguali = (a, b) => String(a || "").trim().toUpperCase() === String(b || "").trim().toUpperCase();
         const righe = x.righe.filter(l => uguali(l.descrizione, t.descrizione) && uguali(l.unita, t.unita));
         return "<div class='or-fo-p'><div class='or-fo-d'>" + esc(t.descrizione) + noteRighe(righe) + "</div><span class='or-fo-q'>" + itn(t.quantita) + " " + esc(t.unita || "") + "</span><span class='or-cd'>"
           + righe.map(l => dotRep(rep(l.reparto))).join("") + "</span></div>";
       }).join("") + "</div>"
      + "<details class='or-fo-m' data-or-k='msg:" + escA(kf) + "'" + (aperto ? " open" : "") + "><summary>Messaggio al fornitore <span class='fl'>· tocca per leggerlo</span></summary>"
      + "<textarea readonly rows='" + Math.min(10, testo.split("\n").length + 1) + "' aria-label='Messaggio a " + escA(x.f) + "'>" + esc(testo) + "</textarea><div class='sm fl'>Si scrive da sé dai prodotti; dopo «Invia» resta modificabile nell’ordine.</div></details>"
      + "<div class='or-fo-a'>"
      + (scelta ? "<div class='or-fo-via'><span class='or-fo-l'>Come lo invii?</span>"
        + "<button type='button' class='btn ok or-fo-go' data-or-a='ordine-crea' data-f='" + escA(x.f) + "' data-solo='1' data-m='wa'" + (S.ui.occupato ? " disabled" : "") + ">WhatsApp</button>"
        + "<button type='button' class='btn ok or-fo-go' data-or-a='ordine-crea' data-f='" + escA(x.f) + "' data-solo='1' data-m='mail'" + (S.ui.occupato ? " disabled" : "") + ">E-mail</button>"
        + "<button type='button' class='btn pv-mini' data-or-a='conferma-annulla'>Annulla</button></div>"
        : "<button type='button' class='btn " + (sfora ? "pri" : "ok") + " or-fo-go' data-or-a='conferma' data-f='" + escA(x.f) + "'" + (S.ui.occupato || !puoInviareOrdini() || (sfora && !livello1()) ? " disabled" : "")
          + (!puoInviareOrdini() ? " title='Il tuo accesso è limitato ad alcuni centri: gli ordini ai fornitori li invia chi li usa tutti'" : sfora ? " title='Supera il budget: " + (livello1() ? "puoi forzarlo dopo una conferma" : "solo il livello 1 può forzarlo") + "'" : (c && c.wa && c.email ? " title='Poi scegli: WhatsApp o e-mail'" : ""))
          + ">" + (!puoInviareOrdini() ? "Invio non consentito" : sfora ? (livello1() ? "Conferma (oltre il budget)…" : "Oltre il budget: non parte") : "Conferma") + "</button>")
      + "<button type='button' class='btn or-fo-rm' data-or-a='riporta' data-f='" + escA(x.f) + "' title='Rimetti questi prodotti nella lista dei centri'>↺ Rimetti in lista</button></div></div>";
  }).join("");
  h += ap.map(o => ordineHtml(d, o)).join("");
  return h + "</details>";
}
function ordineHtml(d, o, dettagli) {
  const c = d.contatti.get(chiaveForn(o.fornitore)), st = STATI[o.stato] || [o.stato, "m"];
  const ri = riepilogoOrdine(o), k = "o:" + o.id;
  /* fra gli inviati l'ordine e' gia' sopra con le sue spunte: qui restano chiusi i dettagli (messaggio, consegne, DDT), che si aprono a richiesta */
  const aperto = dettagli ? S.ui.aperti.has(k) || !!(S.ui.cons && S.ui.cons.ordine === o.id) : S.ui.aperti.has(k) || o.stato === "aperto" || o.stato === "parziale";
  const testoNow = S.ui.testo.has(o.id) ? S.ui.testo.get(o.id) : o.testo;
  const link = c && c.wa ? RC.linkWa(c.wa, testoNow || "") : null;
  const mancano = ri.prodotti.filter(p => p.manca > TOL);
  const attesa = o.stato === "parziale" || o.stato === "aperto";
  /* un ordine creato ma NON ancora inviato (e senza consegne) si puo' ancora cambiare o cancellare (19/11) */
  const modificabile = puoOrdinare() && !dettagli && !o.inviato_il && !o.consegne.length;
  return "<details class='" + (dettagli ? "or-ord or-ord-in" : "card or-ord") + "' data-or-k='" + k + "'" + (aperto ? " open" : "") + "><summary>"
    + (dettagli ? "<span class='fl'>Dettagli · messaggio al fornitore, consegne registrate, DDT</span>"
      : (numOrd(o) ? "<b class='or-num'>" + esc(numOrd(o)) + "</b> · " : "") + "<b>" + esc(o.fornitore) + "</b> <span class='pill " + st[1] + "'>" + st[0] + "</span> "
    + "<span class='fl'>ordine del " + dataIT(o.creato) + " · " + ri.prodotti.length + (ri.prodotti.length === 1 ? " prodotto" : " prodotti")
    + (o.inviato_il ? " · inviato il " + dataIT(o.inviato_il) : " · <span class='dn'>non inviato</span>")
    + (attesa && mancano.length && o.consegne.length ? " · mancano " + mancano.length : "") + "</span> " + valoreHtml(o.righe)) + "</summary>"
    /* per centro: chi ha chiesto cosa. Fra gli ordini in consegna la tabella non serve: i prodotti sono gia' nella scheda sopra */
    + (dettagli ? "" : ""
    + (modificabile ? "<div class='sm fl' style='margin:6px 0'>Non ancora inviato: puoi cambiare le quantità (si salva da sola) o togliere un prodotto con ✕; senza prodotti l'ordine sparisce.</div>" : "")
    + "<table class='rp-tb or-tb'><thead><tr><th>Prodotto</th><th class='num'>Ordinato</th><th class='num'>Arrivato</th><th class='num'>Manca</th><th>Per centro</th></tr></thead><tbody>"
    + ri.prodotti.map(p => {
      const arr = arrivatoPerRiga(o);
      const per = p.righe.map(r => { const rp = rep(r.reparto); return "<span class='or-pc'>" + dotRep(rp) + esc(rp.nome) + " " + itn(r.quantita) + (arr.get(r.id) ? " <span class='fl'>(arrivati " + itn(arr.get(r.id)) + ")</span>" : "") + "</span>"; }).join("");
      const sem = p.manca <= TOL ? "<span class='up'>✓ tutto</span>" : p.arrivata > TOL ? "<span class='wr'>⚠ " + itn(p.manca) + "</span>" : (o.consegne.length ? "<span class='dn'>▲ " + itn(p.manca) + "</span>" : "<span class='fl'>—</span>");
      const ordCell = modificabile
        ? p.righe.map(r => "<span class='or-oq'><input type='text' inputmode='decimal' class='or-qi' data-or-oq='" + r.id + "' value='" + escA(itn(r.quantita)) + "' aria-label='Quantità di " + escA(p.descrizione) + (p.righe.length > 1 ? " per " + escA(rep(r.reparto).nome) : "") + "'>"
          + "<button type='button' class='or-x' data-or-a='ordine-riga-togli' data-id='" + r.id + "' title='Togli dall’ordine' aria-label='Togli " + escA(p.descrizione) + " dall’ordine'>✕</button></span>").join(" ") + " " + esc(p.unita || "") + (p.righe.length > 1 ? " <span class='fl'>= " + itn(p.ordinata) + " " + esc(p.unita || "") + " in tutto</span>" : "")
        : itn(p.ordinata) + " " + esc(p.unita || "");
      return "<tr><td><b>" + esc(p.descrizione) + "</b>" + noteRighe(p.righe) + "</td><td class='num'>" + ordCell + "</td><td class='num'>" + (p.arrivata ? itn(p.arrivata) : "—") + "</td><td class='num'>" + sem + "</td><td>" + per + "</td></tr>";
    }).join("")
    + "</tbody></table>"
    + (ri.extra.length ? "<div class='sm' style='margin:6px 0'><b>Arrivato e non ordinato:</b> " + ri.extra.map(r => esc(r.descrizione) + " " + itn(r.quantita) + " (" + esc(rep(r.reparto).nome) + ")").join("; ") + "</div>" : ""))
    /* il messaggio */
    + (!puoOrdinare() ? "" : "<div class='or-msg'><label>Messaggio al fornitore<textarea data-or-testo='" + o.id + "' rows='" + Math.min(12, (testoNow || "").split("\n").length + 1) + "'>" + esc(testoNow || "") + "</textarea></label>"
    + "<div class='or-az'>"
    + (link ? "<a class='btn or-wa' href='" + escA(link) + "' target='_blank' rel='noopener noreferrer' data-or-a='wa-aperto' data-id='" + o.id + "'>Apri WhatsApp</a>"
      : "<button type='button' class='btn' data-or-a='contatto-apri' data-f='" + escA(o.fornitore) + "'>Inserisci il numero WhatsApp</button>")
    + "<button type='button' class='btn pv-mini' data-or-a='testo-rifai' data-id='" + o.id + "' title='Rifà il testo dalle righe dell’ordine'>Rifai il testo</button>"
    + "<button type='button' class='btn pv-mini' data-or-a='copia' data-id='" + o.id + "'>Copia testo</button>"
    + "<label class='or-inv'><input type='checkbox' data-or-inv='" + o.id + "'" + (o.inviato_il ? " checked" : "") + "> ho inviato l’ordine</label></div>"
    + "<div class='sm fl'>Il gestionale non spedisce: apre WhatsApp col testo pronto, lo manda la persona e poi spunta «ho inviato l’ordine».</div></div>")
    /* le consegne */
    + (o.consegne.length ? "<div class='or-cons'><b>Consegne registrate</b>" + o.consegne.map(c2 => "<div class='or-cons-r'><span>" + dataIT(c2.data) + (c2.ddt ? " · DDT " + esc(c2.ddt) : "") + " · "
      + c2.righe.map(r => itn(r.quantita) + " " + esc(r.descrizione) + " → " + esc(rep(r.reparto).nome)).join("; ") + (c2.nota ? " · " + esc(c2.nota) : "") + "</span>"
      + (puoConsegnare() ? "<button type='button' class='or-x' data-or-a='consegna-elimina' data-id='" + c2.id + "' title='Elimina questa consegna' aria-label='Elimina la consegna'>✕</button>" : "") + "</div>").join("") + "</div>" : "")
    + (S.ui.cons && S.ui.cons.ordine === o.id ? consegnaForm(d, o, ri) : "")
    + "<div class='or-az' style='margin-top:10px'>"
    + (puoConsegnare() && (attesa || o.stato === "consegnato") ? "<button type='button' class='btn' data-or-a='cons-apri' data-id='" + o.id + "'>" + (o.consegne.length ? "Registra un’altra consegna" : "Registra la consegna") + "</button>" : "")
    + (puoOrdinare() && attesa && o.consegne.length && mancano.length ? "<button type='button' class='btn pv-mini' data-or-a='ordine-chiudi' data-id='" + o.id + "' title='Quello che manca non arriverà'>Chiudi: il resto non arriva</button>" : "")
    + (puoOrdinare() && o.stato === "chiuso" ? "<button type='button' class='btn pv-mini' data-or-a='ordine-riapri' data-id='" + o.id + "'>Riapri</button>" : "")
    + (puoOrdinare() && !o.consegne.length ? "<button type='button' class='btn pv-mini' data-or-a='ordine-elimina' data-id='" + o.id + "'>Elimina l’ordine</button>" : "")
    + "</div>"
    + (o.stato === "chiuso" ? "<div class='sm fl' style='margin-top:6px'>Chiuso il " + dataIT(o.chiuso_il) + (o.motivo_chiusura ? ": " + esc(o.motivo_chiusura) : "") + "</div>" : "")
    + "</details>";
}

/* ---- il modulo della consegna: la quantita' arrivata, divisa per centro */
function consegnaForm(d, o, ri) {
  const C = S.ui.cons;
  const prod = ri.prodotti.map((p, i) => {
    const c = C.righe[i] || {};
    const parti = p.righe.map(r => {
      const rp = rep(r.reparto), v = c.q && c.q[r.id] != null ? c.q[r.id] : "";
      return "<label class='or-cq'>" + dotRep(rp) + esc(rp.nome) + " <span class='fl'>ordinati " + itn(r.quantita) + "</span>"
        + "<input type='text' inputmode='decimal' data-or-cq='" + i + ":" + r.id + "' value='" + escA(v) + "' placeholder='0' aria-label='Arrivati per " + escA(rp.nome) + "'></label>";
    }).join("");
    const inCorso = (c.tot != null && c.tot !== "") ? "<div class='or-cr'><label>Arrivati in tutto <input type='text' inputmode='decimal' data-or-ct='" + i + "' value='" + escA(c.tot) + "' style='width:80px'></label> "
      + "<span class='fl'>divisi in proporzione a quanto ordinato; correggi sotto se serve</span></div>" : "";
    return "<div class='or-cp'><div class='or-cp-t'><b>" + esc(p.descrizione) + "</b> <span class='fl'>ordinati " + itn(p.ordinata) + " " + esc(p.unita || "") + (p.arrivata > TOL ? " · già arrivati " + itn(p.arrivata) : "") + "</span>"
      + "<span class='or-cb'><button type='button' class='btn pv-mini' data-or-a='cons-tutto' data-i='" + i + "'>Arrivato tutto</button>"
      + "<button type='button' class='btn pv-mini' data-or-a='cons-meno' data-i='" + i + "'>Ne sono arrivati…</button>"
      + "<button type='button' class='btn pv-mini' data-or-a='cons-zero' data-i='" + i + "'>Niente</button></span></div>" + inCorso + "<div class='or-cqs'>" + parti + "</div></div>";
  }).join("");
  const extra = C.extra.map((e, j) => "<div class='or-cp or-ce'><div class='or-cp-t'><b>Merce non ordinata</b></div><div class='or-cqs'>"
    + "<label class='or-cq'>Prodotto<input type='text' data-or-ex='" + j + ":d' value='" + escA(e.d) + "' placeholder='cosa è arrivato'></label>"
    + "<label class='or-cq'>Unità" + unitaSelect("data-or-ex='" + j + ":u'", e.u) + "</label>"
    + "<label class='or-cq'>Centro<select data-or-ex='" + j + ":r'>" + centri().map(r => "<option value='" + r.id + "'" + (r.id === e.r ? " selected" : "") + ">" + esc(r.nome) + "</option>").join("") + "</select></label>"
    + "<label class='or-cq'>Quantità<input type='text' inputmode='decimal' data-or-ex='" + j + ":q' value='" + escA(e.q) + "' style='width:80px'></label>"
    + "<button type='button' class='or-x' data-or-a='cons-extra-togli' data-i='" + j + "' aria-label='Togli la riga'>✕</button></div></div>").join("");
  return "<div class='or-form'><div><b>Cosa è arrivato</b> <span class='fl'>scrivi per ogni prodotto quanto è andato a ciascun centro; lascia vuoto o 0 quello che non è arrivato</span></div>"
    + prod + extra
    + "<div class='or-az'><button type='button' class='btn pv-mini' data-or-a='cons-extra'>+ Merce arrivata e non ordinata</button></div>"
    + "<div class='or-az'><label>Data<input type='date' data-or-cd value='" + escA(C.data) + "' max='" + escA(d.oggi) + "'></label>"
    + "<label>DDT<input type='text' data-or-cdd value='" + escA(C.ddt) + "' maxlength='60' placeholder='facoltativo' style='width:120px'></label>"
    + "<label>Nota<input type='text' data-or-cn value='" + escA(C.nota) + "' maxlength='300' placeholder='facoltativa' style='width:200px'></label></div>"
    + "<div class='or-az'><button type='button' class='btn' data-or-a='cons-salva'" + (S.ui.occupato ? " disabled" : "") + ">Conferma la consegna</button>"
    + "<button type='button' class='btn' data-or-a='cons-annulla'>Annulla</button><span class='sm' id='or-cst'>" + esc(C.errore || "") + "</span></div></div>";
}
function consegnaNuova(o) {
  const ri = riepilogoOrdine(o);
  return { ordine: o.id, data: "", ddt: "", nota: "", errore: "", extra: [], righe: ri.prodotti.map(() => ({ q: {}, tot: "" })), ri };
}
/* "Arrivato tutto" = quanto ancora mancava, per centro; "Ne sono arrivati N" = N diviso in proporzione a quanto ancora manca */
function riempiRiga(o, i, modo, tot) {
  const ri = riepilogoOrdine(o), p = ri.prodotti[i], arr = arrivatoPerRiga(o);
  if (!p) return;
  const manca = p.righe.map(r => Math.max(0, r.quantita - (arr.get(r.id) || 0)));
  const C = S.ui.cons, rg = C.righe[i];
  if (modo === "zero") { rg.q = {}; rg.tot = ""; return; }
  if (modo === "tutto") { p.righe.forEach((r, j) => { rg.q[r.id] = manca[j] > TOL ? itn(manca[j]) : ""; }); rg.tot = ""; return; }
  const t = numDa(tot);
  if (!(t >= 0)) return;
  const parti = RC.dividiProporzionale(t, manca.some(m => m > TOL) ? manca : p.righe.map(r => r.quantita));
  p.righe.forEach((r, j) => { rg.q[r.id] = parti[j] > 0 ? itn(parti[j]) : ""; });
  rg.tot = String(tot);
}

/* ---- i numeri dei fornitori */
function contattiHtml(d) {
  const forn = new Map();
  const aggiungiF = f => { if (f && !forn.has(chiaveForn(f))) forn.set(chiaveForn(f), f); };
  for (const l of d.lista) aggiungiF(l.fornitore);
  for (const o of d.ordini) aggiungiF(o.fornitore);
  for (const c of d.contatti.values()) aggiungiF(c.f);
  const C = S.ui.contatto;
  const righe = [...forn.entries()].sort((a, b) => a[1].localeCompare(b[1], "it")).map(([k, f]) => {
    const c = d.contatti.get(k);
    if (C && C.f === f) return "<div class='or-ct or-ct-ed'><b>" + esc(f) + "</b><input type='text' inputmode='tel' id='or-ct-wa' value='" + escA(C.wa) + "' placeholder='WhatsApp: 333 123 4567 oppure +39 080 123456' aria-label='Numero WhatsApp'>"
      + "<input type='email' id='or-ct-em' value='" + escA(C.email || "") + "' maxlength='200' placeholder='E-mail: ordini@fornitore.it' autocomplete='off' aria-label='Indirizzo e-mail'>"
      + "<input type='text' id='or-ct-nt' value='" + escA(C.note) + "' maxlength='300' placeholder='nota (facoltativa)'>"
      + "<button type='button' class='btn pv-mini' data-or-a='contatto-salva'>Salva</button><button type='button' class='btn pv-mini' data-or-a='contatto-annulla'>Annulla</button><span class='sm' id='or-ct-st'>" + esc(C.errore || "") + "</span></div>";
    return "<div class='or-ct'><b>" + esc(f) + "</b><span>" + (c && c.wa ? esc(c.wa) : "<span class='fl'>nessun numero</span>") + " · " + (c && c.email ? esc(c.email) : "<span class='fl'>nessuna e-mail</span>") + (c && c.note ? " <span class='fl'>· " + esc(c.note) + "</span>" : "") + "</span>"
      + "<button type='button' class='btn pv-mini' data-or-a='contatto-apri' data-f='" + escA(f) + "' title='" + (c && (c.wa || c.email) ? "Modifica il contatto" : "Inserisci il contatto") + "'>" + (c && (c.wa || c.email) ? "✏️" : "Inserisci") + "</button></div>";
  }).join("");
  const nuovo = C && !forn.has(chiaveForn(C.f)) ? "" : "";
  return "<details class='card' data-or-k='contatti'" + (S.ui.aperti.has("contatti") || C ? " open" : "") + " style='margin-top:20px'><summary><b>WhatsApp ed e-mail dei fornitori</b> <span class='fl'>"
    + [...forn.keys()].filter(k => d.contatti.has(k) && d.contatti.get(k).wa).length + " su " + forn.size + "</span></summary>"
    + "<div class='sd' style='margin:6px 0 8px'>Si salvano una volta e servono ogni volta che si manda un ordine. Un numero senza +39 si intende italiano. Compaiono i fornitori che hai in lista o in ordine; per aggiungerne un altro, mettilo prima in una lista.</div>"
    + (righe || "<div class='fl or-vuota'>Nessun fornitore ancora.</div>") + nuovo + "</details>";
}

/* ------------------------------------------------------------------ eventi */
function aggancia(root) {
  root.addEventListener("toggle", e => {
    const k = e.target && e.target.dataset && e.target.dataset.orK;
    if (k) { if (e.target.open) S.ui.aperti.add(k); else S.ui.aperti.delete(k); }
    /* l'archivio si chiede al server SOLO quando lo si apre (e la prima volta): la pagina di lavoro non lo porta con se' */
    if (k === "archivio" && e.target.open && !S.ui.arch.dati && !S.ui.arch.caricando) caricaArchivio().then(() => {});
    if (k === "archivio" && e.target.open && !S.ui.arch.dati) { const b = el("or-body"); if (b && !e.target.querySelector(".or-arc-f")) dipingi(); }
  }, true);
  root.addEventListener("input", e => {
    const t = e.target, U = S.ui;
    if (t.id === "or-cerca") { U.cerca = t.value; return rinfresca(); }
    if (t.id === "or-aq") { U.agg.q = t.value; return; }
    if (t.id === "or-arc-q") { U.arch.q = t.value; U.arch.pagina = 1; clearTimeout(_tArc); _tArc = setTimeout(caricaArchivio, 300); return; }
    if (t.dataset.orArrq) {
      const i = t.dataset.orArrq.indexOf("|"), oid = Number(t.dataset.orArrq.slice(0, i)), k = t.dataset.orArrq.slice(i + 1);
      const m = S.ui.arr.get(oid), x = m && m.get(k);
      if (x) x.q = t.value;
      return;
    }
    if (t.id === "or-bud-i" && U.budget) { U.budget.v = t.value; return; }
    if (t.id === "or-bud-pv" && U.budget && U.budget.prod) { U.budget.prod.v = t.value; return; }
    if (t.id === "or-bud-c" && U.budget) { U.budget.cerca = t.value; return rinfresca(); }
    if (t.id === "or-au") { U.agg.unita = t.value; return; }
    if (t.dataset.orTesto) {
      S.ui.testo.set(Number(t.dataset.orTesto), t.value);
      /* il link di WhatsApp segue il testo che si sta scrivendo, senza ridisegnare (il cursore resterebbe fuori dal campo) */
      const d0 = S.srv.dati, o = d0 && d0.ordini.find(x => x.id === Number(t.dataset.orTesto)), box = t.closest(".or-ord");
      const wa = box && box.querySelector(".or-wa"), c = o && d0.contatti.get(chiaveForn(o.fornitore));
      if (wa && c) wa.href = RC.linkWa(c.wa, t.value) || wa.href;
      return;
    }
    /* il numero di un fornitore che si sta scrivendo si tiene anche se nel frattempo la pagina si ridisegna */
    if (U.contatto) {
      if (t.id === "or-ct-wa") { U.contatto.wa = t.value; return; }
      if (t.id === "or-ct-em") { U.contatto.email = t.value; return; }
      if (t.id === "or-ct-nt") { U.contatto.note = t.value; return; }
    }
    if (!U.cons) return;
    if (t.dataset.orCq) { const [i, rid] = t.dataset.orCq.split(":"); U.cons.righe[+i].q[+rid] = t.value; return; }
    if (t.dataset.orCt !== undefined) { const i = +t.dataset.orCt; U.cons.righe[i].tot = t.value; return; }
    if (t.dataset.orCd !== undefined) U.cons.data = t.value;
    if (t.dataset.orCdd !== undefined) U.cons.ddt = t.value;
    if (t.dataset.orCn !== undefined) U.cons.nota = t.value;
    if (t.dataset.orEx) { const [j, f] = t.dataset.orEx.split(":"); U.cons.extra[+j][f] = t.value; }
  });
  root.addEventListener("change", e => {
    const t = e.target, U = S.ui, d = S.srv.dati;
    if (t.dataset.orRep !== undefined) { U.agg.rep = Number(t.value); return; }
    if (t.dataset.orArc !== undefined) { U.arch[t.dataset.orArc] = t.value; U.arch.pagina = 1; return void caricaArchivio(); }
    if (t.dataset.orBmese !== undefined) { U.meseBud = t.value; U.budget = null; U.aperti.add("budget"); return dipingi(); }
    if (t.dataset.orBgr !== undefined && U.budget && U.budget.prod) { U.budget.prod.grandezza = t.value; return dipingi(); }
    if (t.dataset.orOq) {
      const v = numDa(t.value);
      if (!(v >= 0)) { S.ui.msg = { ok: false, testo: "Scrivi una quantità." }; return dipingi(); }
      return azioneSrv({ azione: "ordine-riga", id: Number(t.dataset.orOq), quantita: v });
    }
    if (t.dataset.orU) return azioneSrv({ azione: "riga-modifica", id: Number(t.dataset.orU), unita: t.value || null }, true);
    if (t.dataset.orQ) {
      const id = Number(t.dataset.orQ), v = numDa(t.value);
      if (!(v >= 0)) { S.ui.msg = { ok: false, testo: "Scrivi una quantità." }; return dipingi(); }
      return azioneSrv({ azione: "riga-modifica", id, quantita: v });
    }
    if (t.dataset.orInv) {
      const sped = t.checked;
      return azioneSrv({ azione: "ordine-inviato", id: Number(t.dataset.orInv), inviato: sped }, true).then(() => {
        if (U.msg && !U.msg.ok) return;
        U.msg = { ok: true, testo: sped ? "Ordine segnato come inviato: ora è in «Consegne», dove verifichi cosa arriva, e in «Archivio»." : "Rimesso fra gli ordini da ordinare." };
        dipingi();
      });
    }
    if (t.dataset.orTesto) return azioneSrv({ azione: "ordine-testo", id: Number(t.dataset.orTesto), testo: t.value }, true);
    if (U.cons && t.dataset.orCt !== undefined) {
      const o = d.ordini.find(x => x.id === U.cons.ordine);
      riempiRiga(o, +t.dataset.orCt, "meno", t.value); return dipingi();
    }
    if (t.id === "or-au") { U.agg.unita = t.value; return; }
    if (U.cons && t.dataset.orEx) { const [j, f] = t.dataset.orEx.split(":"); U.cons.extra[+j][f] = f === "r" ? Number(t.value) : t.value; }
    if (U.cons && t.dataset.orCd !== undefined) U.cons.data = t.value;
  });
  root.addEventListener("keydown", e => {
    if (e.key === "Enter" && e.target.id === "or-aq" && S.ui.agg.k && !S.ui.aggiungendo) { e.preventDefault(); S.ui.agg.q = e.target.value; azione("aggiungi", e.target); }
    if (e.key === "Enter" && e.target.id === "or-bud-i" && S.ui.budget) { e.preventDefault(); const bt = root.querySelector("[data-or-a='budget-salva']"); if (bt) azione("budget-salva", bt); }
    if (e.key === "Enter" && e.target.id === "or-bud-pv" && S.ui.budget) { e.preventDefault(); const bt = root.querySelector("[data-or-a='bprod-salva']"); if (bt) azione("bprod-salva", bt); }
    if (e.key === "Escape" && S.ui.budget && (e.target.id === "or-bud-i" || e.target.id === "or-bud-pv" || e.target.id === "or-bud-c")) { S.ui.budget = null; dipingi(); }
  });
  root.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-or-a]");
    if (!b || !root.contains(b)) return;
    if (b.dataset.orA !== "wa-aperto" && b.dataset.orA !== "wa-anomalia") e.preventDefault();
    azione(b.dataset.orA, b);
  });
}
let _tArc = 0;
let _t = null;
function rinfresca() { clearTimeout(_t); _t = setTimeout(dipingi, 120); }
const ok = testo => { S.ui.msg = { ok: true, testo }; S.ui.occupato = false; };
const ko = e => { S.ui.msg = { ok: false, testo: "Non salvato: " + ((e && e.message) || e) }; S.ui.occupato = false; };
function azioneSrv(corpo, silenziosa) {
  return posta(corpo).then(() => { if (!silenziosa) S.ui.msg = null; S.ui.occupato = false; }, ko).then(dipingi);
}

function azione(a, b) {
  const d = S.srv.dati, U = S.ui;
  if (a === "ricarica") return carica(true);
  if (a === "vai-centri") { if (window.MEDUZA_NAV) window.MEDUZA_NAV("reparti"); return; }
  if (a === "vai-sala") { if (M.puo("servizio")) window.MEDUZA_NAV?.("servizio"); return; }
  if (!d) return;
  if (a === "info") {
    const k = b.dataset.k;
    if (U.info.has(k)) U.info.delete(k); else { U.info.add(k); if (k === "bud") U.aperti.add("budget"); }
    return dipingi();
  }
  const id = b.dataset.id ? Number(b.dataset.id) : null;
  U.msg = null;
  if (a === "sugg") { U.sugg = !U.sugg; return dipingi(); }
  if (a === "invia" || a === "riga-ritira") {
    if (U.occupato) return;
    U.occupato = true;
    return posta({ azione: "riga-prepara", id: [id], prepara: a === "invia" })
      .then(() => { U.occupato = false; U.msg = null; }, ko).then(dipingi);
  }
  if (a === "invia-tutto") {
    if (U.occupato) return;
    const n = d.lista.filter(l => l.reparto === Number(b.dataset.r) && !l.preparata).length;
    U.occupato = true;
    return posta({ azione: "riga-prepara", reparto: Number(b.dataset.r), prepara: true })
      .then(() => { U.occupato = false; ok(n + (n === 1 ? " prodotto" : " prodotti") + " in preparazione: sotto trovi l’ordine per ogni fornitore."); }, ko).then(dipingi);
  }
  if (a === "riporta") {
    const ids = d.lista.filter(l => l.preparata && chiaveForn(l.fornitore) === chiaveForn(b.dataset.f)).map(l => l.id);
    if (!ids.length || U.occupato) return;
    U.occupato = true;
    return posta({ azione: "riga-prepara", id: ids, prepara: false }).then(() => { U.occupato = false; }, ko).then(dipingi);
  }
  if (a === "aggiungi-chiudi") { U.aperti.delete("aggiungi"); U.agg.k = null; U.agg.q = ""; U.cerca = ""; return dipingi(); }
  if (a === "aggiungi-in") {
    U.agg.rep = Number(b.dataset.r); U.aperti.add("aggiungi"); dipingi();
    const ci = el("or-cerca"); if (ci) { ci.focus(); if (ci.scrollIntoView) ci.scrollIntoView({ block: "center", behavior: "smooth" }); }
    return;
  }
  if (a === "numeri") { U.aperti.add("contatti"); dipingi(); const bx = document.querySelector("[data-or-k='contatti']"); if (bx) { bx.open = true; bx.scrollIntoView({ block: "start", behavior: "smooth" }); } return; }
  if (a === "modo") { U.modo[b.dataset.f] = b.dataset.m; return dipingi(); }
  /* «Conferma» (Walter, 28/11): con il solo WhatsApp (o la sola e-mail) salvato parte subito l'invio; con tutti e due chiede quale. Senza contatti si copia il testo. */
  if (a === "conferma-annulla") { U.scelta = null; return dipingi(); }
  if (a === "conferma") {
    const f = b.dataset.f, c = d.contatti.get(chiaveForn(f));
    if (c && c.wa && c.email) { U.scelta = chiaveForn(f); U.aperti.add("prep"); return dipingi(); }
    U.scelta = null;
    return azione("ordine-crea", { dataset: { f, solo: "1" } });
  }
  if (a === "invia-tutti-ordini") return inviaTutti();
  if (a === "vista") {
    U.vista = VISTE.indexOf(b.dataset.v) >= 0 ? b.dataset.v : "da-fare"; U.msg = null;
    try { localStorage.setItem(K_VISTA, U.vista); } catch (e) { /* senza memoria vale per la sessione */ }
    return dipingi();
  }
  if (a === "scegli") {
    U.agg.k = b.dataset.k; U.cerca = ""; U.agg.unita = "";      // un prodotto nuovo riparte dall'unita' della sua fattura
    if (b.dataset.q) U.agg.q = b.dataset.q;
    dipingi();
    const qi = el("or-aq"); if (qi) { qi.focus(); qi.select(); }
    return;
  }
  if (a === "scegli-togli") { U.agg.k = null; dipingi(); const ci = el("or-cerca"); if (ci) ci.focus(); return; }
  if (a === "aggiungi") {
    const p = prodotti().find(x => x.k === U.agg.k);
    if (!p) return;
    const sel = document.querySelector("[data-or-rep]"), repId = sel ? Number(sel.value) : (U.agg.rep != null ? U.agg.rep : centri()[0].id);
    const qtxt = U.agg.q || "1", q = numDa(qtxt);
    if (!(q > 0)) { U.msg = { ok: false, testo: "Scrivi una quantità maggiore di zero." }; return dipingi(); }
    if (U.aggiungendo) return;                       // un solo invio alla volta: il secondo clic (o Invio) mentre il primo e' in viaggio non fa niente
    U.agg.rep = repId;
    /* Si CONSUMA subito: prodotto e quantita' escono dal modulo al primo clic, il pulsante si spegne, e un secondo clic non trova piu' niente
       da aggiungere. Se il server rifiuta, si rimette tutto com'era (niente da riscrivere). */
    const salvato = { k: U.agg.k, q: U.agg.q, cerca: U.cerca, unita: U.agg.unita };
    U.aggiungendo = true; U.agg.k = null; U.agg.q = ""; U.cerca = "";
    dipingi();
    return posta({ azione: "riga-aggiungi", reparto: repId, descrizione: p.descrizione, fornitore: p.fornitore, unita: unitaCan(salvato.unita || p.unita) || null, quantita: q })
      .then(() => { ok("Aggiunto: " + itn(q) + " " + p.descrizione + " → " + rep(repId).nome + "."); },
        e => { U.agg.k = salvato.k; U.agg.q = salvato.q; U.cerca = salvato.cerca; ko(e); })
      .then(() => { U.aggiungendo = false; dipingi(); });
  }
  if (a === "riga-piu" || a === "riga-meno") {
    const l = d.lista.find(x => x.id === id);
    if (!l) return;
    const nuova = Math.round((l.quantita + (a === "riga-piu" ? 1 : -1)) * 1000) / 1000;
    return azioneSrv({ azione: "riga-modifica", id, quantita: Math.max(0, nuova) });
  }
  if (a === "riga-togli") return azioneSrv({ azione: "riga-togli", id });
  if (a === "ordine-riga-togli") { if (!confirm("Togliere questo prodotto dall’ordine? Se era l’ultimo, l’ordine sparisce.")) return; return azioneSrv({ azione: "ordine-riga", id, togli: true }); }
  if (a === "ordine-crea") {
    const f = b.dataset.f, righe = d.lista.filter(l => chiaveForn(l.fornitore) === chiaveForn(f) && (b.dataset.solo !== "1" || l.preparata));
    U.occupato = true; dipingi();
    /* il testo lo scrive il client (ha i nomi e il locale), poi resta modificabile */
    const testo = RC.messaggioOrdine({ fornitore: f, locale: d.locale, righe: RC.sommaPerProdotto(righe) });
    /* il numero lo assegna il server alla creazione: appena torna, il messaggio si riscrive con numero e data (Walter, 28/10) */
    return posta({ azione: "ordine-crea", fornitore: f, testo, forza: b.dataset.forza === "1", solo_preparati: b.dataset.solo === "1" })
      .then(j => {
        const nuovo = (j.ordini || []).filter(o => chiaveForn(o.fornitore) === chiaveForn(f) && o.numero != null).sort((x, y) => y.id - x.id)[0];
        if (!nuovo) return;
        const t2 = RC.messaggioOrdine({ fornitore: nuovo.fornitore, locale: d.locale, numero: numOrd(nuovo), data: dataIT(nuovo.creato), righe: RC.sommaPerProdotto(nuovo.righe) });
        const modo = b.dataset.solo === "1" ? (b.dataset.m || modoDi(d, f)) : null;
        return posta({ azione: "ordine-testo", id: nuovo.id, testo: t2 }).then(() => {
          if (!modo) return ok("Ordine " + numOrd(nuovo) + " a " + f + " pronto: controlla il messaggio e aprilo in WhatsApp.");
          /* dalla preparazione l'ordine nasce GIA' inviato: si apre l'app e si va in transito (si toglie la spunta da «In transito» se non e' partito) */
          const nuovoAgg = Object.assign({}, nuovo, { testo: t2 }), esito = aprireApp(S.srv.dati, nuovoAgg, modo);
          return posta({ azione: "ordine-inviato", id: nuovo.id, inviato: true }).then(() => ok("Ordine " + numOrd(nuovo) + " a " + f + ": " + esito + ". Ora è in «Consegne»."));
        });
      })
      .then(undefined, e => {
        /* budget superato: il server dice dove e di quanto; il livello 1 puo' forzare, gli altri no */
        if (e && e.sforo) {
          U.occupato = false;
          if (e.puoForzare && confirm(e.message + "\n\nForzare l’ordine? Resterà scritto chi l’ha forzato.")) {
            U.occupato = true; dipingi();
            return posta({ azione: "ordine-crea", fornitore: f, testo, forza: true, solo_preparati: b.dataset.solo === "1" }).then(() => ok("Ordine a " + f + " forzato oltre il budget: resta scritto."), ko);
          }
          U.msg = { ok: false, testo: e.message };
          return;
        }
        return ko(e);
      }).then(dipingi);
  }
  if (a === "budget-apri") {
    const B = d.budget, cc = B && B.centri.find(x => x.reparto === id);
    const mB = U.meseBud || B.mese, xr = B.righe.find(r => r[0] === id && r[1] === mB);
    U.budget = { rep: id, v: xr ? itn(xr[2]) : "", prod: null };
    U.aperti.add("budget"); dipingi();
    const i = el("or-bud-i"); if (i) { i.focus(); i.select(); }
    return;
  }
  if (a === "budget-annulla") { U.budget = null; return dipingi(); }
  if (a === "arc-ricarica") return void caricaArchivio();
  if (a === "arc-pulisci") { U.arch.q = ""; U.arch.stato = ""; U.arch.dal = ""; U.arch.al = ""; U.arch.pagina = 1; return void caricaArchivio(); }
  if (a === "arc-pag") { U.arch.pagina = Math.max(1, Number(b.dataset.p) || 1); return void caricaArchivio(); }
  if (a === "arc-riapri") return posta({ azione: "ordine-riapri", id }).then(() => { ok("Ordine riaperto: è tornato fra quelli da ricevere."); }, ko).then(() => caricaArchivio());
  /* ---- In arrivo */
  /* ogni scelta si registra SUBITO (niente «Conferma verifica»): «Arrivato» = tutto cio' che manca di quel prodotto, «Parziale» = la quantita' scritta + «Registra» */
  if (a === "arr-tutti") {
    const o = d.ordini.find(x => x.id === id); if (!o) return;
    const m = new Map(); for (const p of riepilogoOrdine(o).prodotti) if (p.manca > TOL) m.set(chiaveProd(p), { st: "tutto", q: "" });
    return confermaArrivo(id, m);
  }
  if (a === "arr-set") {
    const k = b.dataset.k, st = b.dataset.s;
    if (st === "tutto") return confermaArrivo(id, new Map([[k, { st: "tutto", q: "" }]]));
    const m = U.arr.get(id) || new Map(), ora = m.get(k);
    U.arr.set(id, m);
    if (ora && ora.st === st) m.delete(k); else m.set(k, { st, q: ora ? ora.q : "" });
    dipingi();
    if (m.get(k)) { const qi = el("or-pq-" + id + "-" + k.replace(/,/g, "_")); if (qi) qi.focus(); }
    return;
  }
  if (a === "arr-parte") {
    const k = b.dataset.k, m = U.arr.get(id), x = m && m.get(k);
    if (!x) return;
    const qi = el("or-pq-" + id + "-" + k.replace(/,/g, "_")); if (qi) x.q = qi.value;
    return confermaArrivo(id, new Map([[k, x]]));
  }
  if (a === "wa-anomalia") return;
  if (a === "budget-vai") { U.aperti.add("budget"); dipingi(); const bx = document.querySelector("[data-or-k='budget']"); if (bx) { bx.open = true; bx.scrollIntoView({ block: "start", behavior: "smooth" }); } return; }
  if (a === "budget-anno") {
    const mB = U.meseBud || d.budget.mese, v = el("or-bud-i") ? el("or-bud-i").value.trim() : "", n = numDa(v);
    if (!(n >= 0)) { U.msg = { ok: false, testo: "Scrivi un importo mensile in euro (0 o più)." }; return dipingi(); }
    const y = mB.slice(0, 4), mesi = [];
    for (let m = 1; m <= 12; m++) mesi.push({ mese: y + "-" + String(m).padStart(2, "0"), importo: n });
    if (!confirm("Scrivere " + M.eur(n, 2) + " per ogni mese del " + y + " per questo centro? I limiti già scritti per quei mesi vengono sostituiti.")) return;
    return posta({ azione: "budget-imposta", reparto: id, mesi })
      .then(() => { U.budget = null; ok("Budget di " + M.eur(n, 2) + " al mese scritto per tutto il " + y + "."); }, ko).then(dipingi);
  }
  if (a === "budget-usa") { if (U.budget) U.budget.v = itn(Number(b.dataset.v)); dipingi(); const bi = el("or-bud-i"); if (bi) { bi.focus(); bi.select(); } return; }
  if (a === "bprod-apri") { U.budget = { rep: id, v: "", cerca: "", prod: { k: null, grandezza: "euro", v: "" } }; U.aperti.add("budget"); dipingi(); const i = el("or-bud-c"); if (i) i.focus(); return; }
  if (a === "bprod-cambia") { if (U.budget && U.budget.prod) { U.budget.prod.k = null; U.budget.prod.v = ""; } dipingi(); const i = el("or-bud-c"); if (i) i.focus(); return; }
  if (a === "bprod-scegli") { if (U.budget && U.budget.prod) { U.budget.prod.k = b.dataset.k; U.budget.cerca = ""; } dipingi(); const i = el("or-bud-pv"); if (i) i.focus(); return; }
  if (a === "bprod-togli") {
    const p = b.dataset.voce.split("|"), um = p[p.length - 1], desc = p.slice(2, -1).join("|");
    const fo = (d.lista.concat(d.ordini.flatMap(o => o.righe.map(r => ({ descrizione: r.descrizione, fornitore: o.fornitore })))).find(x => x.descrizione === desc && chiaveForn(x.fornitore) === p[1]) || {}).fornitore
      || (prodotti().find(x => x.descrizione === desc && chiaveForn(x.fornitore) === p[1]) || {}).fornitore;
    if (!fo) { U.msg = { ok: false, testo: "Non trovo il fornitore di questo prodotto: riapri il limite e rimettilo." }; return dipingi(); }
    return posta({ azione: "budget-imposta", reparto: id, mese: U.meseBud || d.budget.mese, prodotto: { descrizione: desc, fornitore: fo }, grandezza: um === "EUR" ? "euro" : "unita", unita: um === "EUR" ? undefined : um, importo: null })
      .then(() => ok("Limite del prodotto tolto."), ko).then(dipingi);
  }
  if (a === "bprod-salva") {
    const E = U.budget, pr = E && E.prod && E.prod.k ? prodotti().find(x => x.k === E.prod.k) : null;
    if (!pr) { U.msg = { ok: false, testo: "Scegli prima il prodotto." }; return dipingi(); }
    const v = numDa(String(E.prod.v || "").trim());
    if (!(v >= 0)) { U.msg = { ok: false, testo: "Scrivi il limite (0 o più)." }; return dipingi(); }
    const um = unitaCan(pr.unita) || "PZ";
    return posta({ azione: "budget-imposta", reparto: id, mese: U.meseBud || d.budget.mese, prodotto: { descrizione: pr.descrizione, fornitore: pr.fornitore }, grandezza: E.prod.grandezza === "unita" ? "unita" : "euro",
      unita: E.prod.grandezza === "unita" ? um : undefined, importo: v })
      .then(() => { U.budget = null; ok("Limite per " + pr.descrizione + " salvato."); }, ko).then(dipingi);
  }
  if (a === "budget-salva") {
    const v = el("or-bud-i") ? el("or-bud-i").value.trim() : "";
    const num = v === "" ? null : numDa(v);
    if (v !== "" && !(num >= 0)) { U.msg = { ok: false, testo: "Scrivi un importo in euro (0 o più)." }; return dipingi(); }
    const mBud = U.meseBud || d.budget.mese;
    return posta({ azione: "budget-imposta", reparto: id, mese: mBud, importo: num })
      .then(() => { U.budget = null; ok(num == null ? "Budget tolto." : "Budget di " + meseTxt(mBud) + " salvato: " + M.eur(num, 2) + "."); }, ko).then(dipingi);
  }
  if (a === "testo-rifai") {
    const o = d.ordini.find(x => x.id === id);
    const testo = RC.messaggioOrdine({ fornitore: o.fornitore, locale: d.locale, numero: numOrd(o), data: dataIT(o.creato), righe: RC.sommaPerProdotto(o.righe) });
    U.testo.set(id, testo);
    return posta({ azione: "ordine-testo", id, testo }).then(() => { U.testo.delete(id); }, ko).then(dipingi);
  }
  if (a === "copia") {
    const o = d.ordini.find(x => x.id === id), testo = U.testo.has(id) ? U.testo.get(id) : o.testo;
    const fine = () => { U.msg = { ok: true, testo: "Testo copiato." }; dipingi(); };
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(testo).then(fine, () => { U.msg = { ok: false, testo: "Non riesco a copiare: seleziona il testo e copialo a mano." }; dipingi(); });
    U.msg = { ok: false, testo: "Il browser non permette di copiare: seleziona il testo e copialo a mano." }; return dipingi();
  }
  if (a === "wa-aperto") {
    /* il clic apre WhatsApp (link): il testo modificato va salvato, e l'ordine resta «non inviato» finche' non lo spunta chi l'ha mandato */
    const o = d.ordini.find(x => x.id === id);
    if (U.testo.has(id) && U.testo.get(id) !== o.testo) posta({ azione: "ordine-testo", id, testo: U.testo.get(id) }).then(() => U.testo.delete(id), () => {}).then(dipingi);
    return;
  }
  if (a === "ordine-chiudi") {
    const m = prompt("Perché si chiude? (facoltativo) Quello che manca non verrà più atteso.", "");
    if (m === null) return;
    return azioneSrv({ azione: "ordine-chiudi", id, motivo: m || null });
  }
  if (a === "ordine-riapri") return azioneSrv({ azione: "ordine-riapri", id });
  if (a === "ordine-elimina") { if (!confirm("Eliminare questo ordine? Le righe non tornano nella lista.")) return; return azioneSrv({ azione: "ordine-elimina", id }); }
  if (a === "consegna-elimina") { if (!confirm("Eliminare questa consegna? L’ordine torna a mancare quella merce.")) return; return azioneSrv({ azione: "consegna-elimina", id }); }
  /* ---- consegna */
  if (a === "cons-apri") {
    const o = d.ordini.find(x => x.id === id);
    U.cons = Object.assign(consegnaNuova(o), { data: d.oggi });
    U.aperti.add("o:" + id);
    dipingi();
    const f = document.querySelector(".or-form"); if (f && f.scrollIntoView) f.scrollIntoView({ block: "center" });
    return;
  }
  if (a === "cons-annulla") { U.cons = null; return dipingi(); }
  if (a === "cons-tutto" || a === "cons-zero") { riempiRiga(d.ordini.find(x => x.id === U.cons.ordine), Number(b.dataset.i), a === "cons-tutto" ? "tutto" : "zero"); return dipingi(); }
  if (a === "cons-meno") { U.cons.righe[Number(b.dataset.i)].tot = U.cons.righe[Number(b.dataset.i)].tot || "0"; dipingi(); const i = document.querySelector("[data-or-ct='" + b.dataset.i + "']"); if (i) { i.focus(); i.select(); } return; }
  if (a === "cons-extra") { U.cons.extra.push({ d: "", u: "", r: centri()[0].id, q: "" }); return dipingi(); }
  if (a === "cons-extra-togli") { U.cons.extra.splice(Number(b.dataset.i), 1); return dipingi(); }
  if (a === "cons-salva") return salvaConsegna();
  /* ---- numeri dei fornitori */
  if (a === "contatto-apri") {
    const c = d.contatti.get(chiaveForn(b.dataset.f));
    U.contatto = { f: c ? c.f : b.dataset.f, wa: c ? c.wa : "", email: c ? c.email : "", note: c ? c.note : "", errore: "" };
    U.aperti.add("contatti"); dipingi();
    const i = el("or-ct-wa"); if (i) { i.focus(); if (i.scrollIntoView) i.scrollIntoView({ block: "center" }); }
    return;
  }
  if (a === "contatto-annulla") { U.contatto = null; return dipingi(); }
  if (a === "contatto-salva") {
    const C = U.contatto;
    if (!C) return;
    C.wa = (el("or-ct-wa") || {}).value || ""; C.email = ((el("or-ct-em") || {}).value || "").trim(); C.note = (el("or-ct-nt") || {}).value || "";
    const errC = t => { C.errore = t; const s = el("or-ct-st"); if (s) s.textContent = t; };
    if (C.wa.trim() && !RC.numeroWa(C.wa)) return errC("Numero non valido: servono da 8 a 15 cifre.");
    if (C.email && !/^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/.test(C.email)) return errC("E-mail non valida: ne serve una sola, come ordini@fornitore.it.");
    return posta({ azione: "contatto", fornitore: C.f, whatsapp: C.wa.trim(), email: C.email, note: C.note.trim() })
      .then(() => { U.contatto = null; ok("Contatti di " + C.f + " salvati."); }, e => { ko(e); C.errore = e.message; }).then(dipingi);
  }
}
/* «Invia questo ordine» crea l'ordine e lo segna inviato SUBITO, poi apre l'app scelta (WhatsApp, e-mail) o copia il testo: il gestionale non spedisce, lo manda la persona.
   «Invia tutti gli ordini» lo fa per ogni fornitore in preparazione. Se l'invio non riesce (un blocco del budget, una rete che cade) quell'ordine resta in preparazione. */
function aprireApp(d, o, modo) {
  const c = d.contatti.get(chiaveForn(o.fornitore)), testo = o.testo || "";
  if (modo === "wa" && c && c.wa) { const l = RC.linkWa(c.wa, testo); if (l) { window.open(l, "_blank", "noopener"); return "WhatsApp aperto con il testo pronto"; } }
  if (modo === "mail") { window.open("mailto:" + (c && c.email ? encodeURIComponent(c.email).replace(/%40/g, "@") : "") + "?subject=" + encodeURIComponent("Ordine " + (numOrd(o) || "") + " — " + (d.locale || "")) + "&body=" + encodeURIComponent(testo), "_self"); return "e-mail aperta con il testo pronto"; }
  if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(testo).catch(() => {}); return "testo copiato"; }
  return "testo pronto nell’ordine (copialo a mano)";
}
function inviaTutti() {
  const d = S.srv.dati, U = S.ui;
  if (!d || U.occupato) return;
  const forn = [...new Set(d.lista.filter(l => l.preparata).map(l => l.fornitore))];
  if (!forn.length) return;
  U.occupato = true; dipingi();
  const esiti = [];
  return forn.reduce((p, f) => p.then(() => {
    const d2 = S.srv.dati, righe = d2.lista.filter(l => l.preparata && chiaveForn(l.fornitore) === chiaveForn(f));
    if (!righe.length) return;
    const testo = RC.messaggioOrdine({ fornitore: f, locale: d2.locale, righe: RC.sommaPerProdotto(righe) });
    return posta({ azione: "ordine-crea", fornitore: f, testo, forza: false, solo_preparati: true }).then(j => {
      const nuovo = (j.ordini || []).filter(o => chiaveForn(o.fornitore) === chiaveForn(f) && o.numero != null).sort((x, y) => y.id - x.id)[0];
      if (!nuovo) return;
      const t2 = RC.messaggioOrdine({ fornitore: nuovo.fornitore, locale: d2.locale, numero: numOrd(nuovo), data: dataIT(nuovo.creato), righe: RC.sommaPerProdotto(nuovo.righe) });
      return posta({ azione: "ordine-testo", id: nuovo.id, testo: t2 }).then(() => posta({ azione: "ordine-inviato", id: nuovo.id, inviato: true })).then(() => esiti.push({ f, ok: true }));
    }).then(undefined, e => { esiti.push({ f, ok: false, m: (e && e.message) || String(e) }); });
  }), Promise.resolve()).then(() => {
    const ok_ = esiti.filter(x => x.ok).length, ko_ = esiti.filter(x => !x.ok);
    U.occupato = false;
    U.msg = ko_.length ? { ok: false, testo: ok_ + " ordini inviati, " + ko_.length + " no: " + ko_.map(x => x.f + " (" + x.m + ")").join("; ") + ". Quelli non inviati restano in preparazione." }
      : { ok: true, testo: ok_ + (ok_ === 1 ? " ordine inviato" : " ordini inviati") + ": ora sono in «Consegne». Il messaggio di ognuno si apre da lì." };
    dipingi();
  });
}
/* «Conferma verifica»: dalle scelte nasce UNA consegna di oggi. «Arrivato» vale quanto ancora manca di quel prodotto, «Parziale» la quantita' scritta (divisa fra i centri
   in proporzione a quanto ancora manca a ciascuno), «Non arrivato» non registra niente. Dopo, se l'ordine e' completo il server lo manda fuori da «In consegna»
   (resta in archivio); la lista dei centri e la fascia del budget si rileggono da zero. */
function confermaArrivo(id, scelte) {
  const d = S.srv.dati, o = d.ordini.find(x => x.id === id), bozza = scelte || S.ui.arr.get(id);
  if (!o || !bozza || !bozza.size || S.ui.occupato) return;
  const arr = arrivatoPerRiga(o), righe = [];
  for (const p of riepilogoOrdine(o).prodotti) {
    const s = bozza.get(chiaveProd(p));
    if (!s || s.st === "zero" || p.manca <= TOL) continue;
    const manca = p.righe.map(r => Math.max(0, r.quantita - (arr.get(r.id) || 0)));
    let quote;
    if (s.st === "tutto") quote = manca;
    else {
      const q = numDa(s.q);
      if (!(q > 0)) { S.ui.msg = { ok: false, testo: "Scrivi quanti «" + p.descrizione + "» sono arrivati (un numero maggiore di zero)." }; return dipingi(); }
      quote = RC.dividiProporzionale(q, manca.some(m => m > TOL) ? manca : p.righe.map(r => r.quantita));
    }
    p.righe.forEach((r, j) => { if (quote[j] > 0) righe.push({ ordine_riga: r.id, reparto: r.reparto, quantita: quote[j] }); });
  }
  if (!righe.length) { S.ui.msg = { ok: false, testo: "Non è arrivato niente: non c’è nulla da registrare." }; return dipingi(); }
  S.ui.occupato = true; S.ui.msg = null; dipingi();
  return posta({ azione: "consegna", ordine: id, data: d.oggi, righe })
    .then(j => {
      const mm = S.ui.arr.get(id); if (mm && scelte) { for (const k of scelte.keys()) mm.delete(k); if (!mm.size) S.ui.arr.delete(id); } else S.ui.arr.delete(id);
      const resta = (j.ordini || []).some(x => x.id === id);
      ok(resta ? "Arrivo registrato: l’ordine ha ancora merce da ricevere." : "Ordine completo: è in archivio e «In consegna» riparte pulita.");
    }, ko).then(() => { S.ui.occupato = false; dipingi(); });
}
function salvaConsegna() {
  const d = S.srv.dati, C = S.ui.cons, o = d.ordini.find(x => x.id === C.ordine);
  if (!o) return;
  const errore = t => { C.errore = t; const s = el("or-cst"); if (s) s.textContent = t; };
  /* l'errore di un tentativo precedente non deve bloccare questo: si riparte da zero */
  C.errore = "";
  const righe = [];
  const ri = riepilogoOrdine(o);
  let sbagliata = null;
  ri.prodotti.forEach((p, i) => {
    for (const r of p.righe) {
      const t = (C.righe[i].q[r.id] || "").trim();
      if (t === "") continue;
      const q = numDa(t);
      if (!(q >= 0)) { sbagliata = sbagliata || "La quantità di «" + p.descrizione + "» per " + rep(r.reparto).nome + " non è un numero."; continue; }
      if (q > 0) righe.push({ ordine_riga: r.id, reparto: r.reparto, quantita: q });
    }
  });
  if (sbagliata) return errore(sbagliata);
  for (let j = 0; j < C.extra.length; j++) {
    const e = C.extra[j], q = numDa(e.q);
    if (!e.d.trim() && !(q > 0)) continue;
    if (!e.d.trim() || !(q > 0)) return errore("La merce non ordinata ha bisogno del nome del prodotto e di una quantità.");
    righe.push({ reparto: e.r, descrizione: e.d.trim(), unita: e.u.trim() || null, quantita: q });
  }
  if (!righe.length) return errore("Non hai scritto niente: se non è arrivato nulla, annulla.");
  /* più arrivato di quanto ordinato: si registra, ma si dice (succede: il fornitore manda di più) */
  S.ui.occupato = true; C.errore = "";
  return posta({ azione: "consegna", ordine: C.ordine, data: C.data || d.oggi, ddt: C.ddt || null, nota: C.nota || null, righe })
    .then(() => { S.ui.cons = null; ok("Consegna registrata."); }, e => { ko(e); C.errore = e.message; }).then(dipingi);
}

/* ------------------------------------------------------------------ il carrello da Articoli (stile negozio online) */
/* Walter, 28/10: «accanto al prodotto, in Articoli, un'icona carrello: se la clicchi aggiungi le stesse informazioni che ritrovi in
   Ordini e consegne». Un pannello leggero sotto il tasto: centro, quantita', unita', nota (e il fornitore se il prodotto ne ha piu'
   d'uno). Aggiunge alla STESSA lista della pagina Ordini (stessa API, stesso codice) e resta aperto per aggiungerlo anche a un altro
   centro. Il tasto mostra quante righe di quel prodotto sono gia' nel carrello. */
let _pop = null, _segnati = [];
/* le coppie «descrizione in fattura + fornitore» di un articolo di Articoli: sono la chiave della lista della spesa */
function coppieDi(x) {
  const out = [];
  for (const [f, ds] of Object.entries(x.descForn || {})) for (const dd of ds) out.push({ descrizione: dd, fornitore: f });
  if (!out.length) for (const f of x.fornitori || []) out.push({ descrizione: x.nome, fornitore: f });
  return out;
}
function inListaDi(x) {
  const d = S.srv.dati;
  if (!d) return [];
  const ks = new Set(coppieDi(x).map(c => M.urChiave(c.descrizione, c.fornitore)));
  return d.lista.filter(l => ks.has(M.urChiave(l.descrizione, l.fornitore)));
}
/* Segna i tasti carrello di `root`: pieno e col numero se il prodotto e' gia' in lista. `registra` = ricordati di rifarlo dopo ogni aggiunta. */
function segna(root, indice, registra) {
  if (registra && !_segnati.some(s => s[0] === root)) _segnati.push([root, indice]);
  const d = S.srv.dati;
  root.querySelectorAll("button[data-cart]").forEach(b => {
    const tr = b.closest("tr[data-i]"), x = tr && indice[+tr.dataset.i];
    const l = x && d ? inListaDi(x) : [];
    b.classList.toggle("on", l.length > 0);
    b.dataset.n = l.length ? itn(l.reduce((t, r) => t + r.quantita, 0)) : "";
    b.title = l.length ? "Nel carrello: " + l.map(r => rep(r.reparto).nome + " " + itn(r.quantita) + (r.unita ? " " + r.unita : "")).join(", ") + ". Clic per aggiungere altro."
      : "Aggiungi al carrello (lista della spesa)";
  });
}
function segnaTutti() {
  _segnati = _segnati.filter(s => s[0].isConnected);
  for (const [r, i] of _segnati) segna(r, i, false);
}
function chiudiCarrello() {
  if (!_pop) return;
  _pop.remove(); _pop = null;
  document.removeEventListener("keydown", _escPop, true);
  document.removeEventListener("mousedown", _fuoriPop, true);
}
const _escPop = e => { if (e.key === "Escape") chiudiCarrello(); };
const _fuoriPop = e => { if (_pop && !_pop.contains(e.target) && !(e.target.closest && e.target.closest("button[data-cart]"))) chiudiCarrello(); };
function posiziona(box, ancora) {
  if (window.matchMedia && window.matchMedia("(max-width:700px)").matches) { box.style.left = ""; box.style.top = ""; box.classList.add("or-pop-m"); return; }
  const r = ancora.getBoundingClientRect(), w = box.offsetWidth || 340, h = box.offsetHeight || 260;
  let left = Math.min(Math.max(8, r.left), (window.innerWidth || 1000) - w - 8);
  let top = r.bottom + 6;
  if (top + h > (window.innerHeight || 800) - 8) top = Math.max(8, r.top - h - 6);
  box.style.left = left + "px"; box.style.top = top + "px";
}
function apriCarrello(x, ancora) {
  chiudiCarrello();
  const R = window.MEDUZA_REPARTI;
  if (!R || !R.puo()) return;
  const box = document.createElement("div");
  box.className = "or-pop"; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Aggiungi al carrello: " + x.nome);
  box.innerHTML = "<div class='fl' style='padding:8px'>Carico…</div>";
  document.body.appendChild(box);
  _pop = box;
  posiziona(box, ancora);
  document.addEventListener("keydown", _escPop, true);
  document.addEventListener("mousedown", _fuoriPop, true);
  const c0 = coppieDi(x)[0], u0 = c0 && unitaAcquisto(c0.descrizione, c0.fornitore)[0];
  const st = { rep: S.ui.agg.rep, forn: "", q: "1", unita: u0 || unitaCan(x.unita), nota: "", msg: "", occupato: false };
  const disegna = () => {
    if (_pop !== box) return;
    const d = S.srv.dati, att = R.centri();
    let h;
    if (!d || !d.schema_ok) h = "<div style='padding:6px'>Gli ordini non sono ancora attivi su questo database.</div>";
    else if (!att.length) h = "<div style='padding:6px'>Prima servono i centri: creali in <a href='#' data-pop-a='vai-centri'>Centri di costo</a>.</div>";
    else {
      const forn = [...new Set(coppieDi(x).map(c => c.fornitore))];
      if (!forn.includes(st.forn)) st.forn = forn[0] || "";
      if (st.rep == null || !att.some(r => r.id === st.rep)) st.rep = att[0].id;
      const gia = inListaDi(x);
      h = "<div class='or-pop-t'><b>" + esc(x.nome) + "</b><button type='button' class='or-x' data-pop-a='chiudi' aria-label='Chiudi'>✕</button></div>"
        + "<div class='sm fl'>" + esc(forn.join(" · ") || "fornitore n/d") + "</div>"
        + (gia.length ? "<div class='or-pop-g'>Già nel carrello: " + gia.map(r => dotRep(rep(r.reparto)) + esc(rep(r.reparto).nome) + " <b>" + itn(r.quantita) + "</b>" + (r.unita ? " " + esc(r.unita) : "")).join(" · ") + "</div>" : "")
        + "<div class='or-pop-f'><label>Centro<select data-pop-f='rep'>" + att.map(r => "<option value='" + r.id + "'" + (r.id === st.rep ? " selected" : "") + ">" + esc(nomeRep(r)) + "</option>").join("") + "</select></label>"
        + (forn.length > 1 ? "<label>Fornitore<select data-pop-f='forn'>" + forn.map(f => "<option value='" + escA(f) + "'" + (f === st.forn ? " selected" : "") + ">" + esc(f) + "</option>").join("") + "</select></label>" : "")
        + "</div><div class='or-pop-f'><label>Quantità<span class='or-q'><button type='button' class='or-pm' data-pop-a='meno' aria-label='Una in meno'>−</button>"
        + "<input type='text' inputmode='decimal' class='or-qi' data-pop-f='q' value='" + escA(st.q) + "' aria-label='Quantità'>"
        + "<button type='button' class='or-pm' data-pop-a='piu' aria-label='Una in più'>+</button></span></label>"
        + "<label>Unità" + unitaSelect("data-pop-f='unita'", st.unita, "", (coppieDi(x).find(c => c.fornitore === st.forn) ? [unitaAcquisto(coppieDi(x).find(c => c.fornitore === st.forn).descrizione, st.forn)] : []).flat()) + "</label></div>"
        + "<label class='or-pop-n'>Nota<input type='text' data-pop-f='nota' maxlength='300' value='" + escA(st.nota) + "' placeholder='facoltativa (es. «frollatura 21 giorni»)'></label>"
        + "<div class='or-az'><button type='button' class='btn or-pop-ok' data-pop-a='aggiungi'" + (st.occupato ? " disabled" : "") + ">🛒 Aggiungi al carrello</button>"
        + "<button type='button' class='btn pv-mini' data-pop-a='vai'>Vai a Ordini</button></div>"
        + "<div class='sm or-pop-msg' role='status'>" + esc(st.msg) + "</div>";
    }
    box.innerHTML = h;
    posiziona(box, ancora);
  };
  box.addEventListener("input", e => { const f = e.target.dataset && e.target.dataset.popF; if (f && f !== "rep" && f !== "forn") st[f] = e.target.value; });
  box.addEventListener("change", e => { const f = e.target.dataset && e.target.dataset.popF; if (f === "rep") st.rep = Number(e.target.value); if (f === "forn") { st.forn = e.target.value; const c = coppieDi(x).find(y => y.fornitore === st.forn); const u = c && unitaAcquisto(c.descrizione, c.fornitore)[0]; if (u) st.unita = u; disegna(); } if (f === "unita") st.unita = e.target.value; });
  box.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-pop-a]");
    if (!b) return;
    e.preventDefault();
    const a = b.dataset.popA;
    if (a === "chiudi") return chiudiCarrello();
    if (a === "vai-centri" || a === "vai") { chiudiCarrello(); if (window.MEDUZA_NAV) window.MEDUZA_NAV(a === "vai" ? "ordini" : "reparti"); return; }
    if (a === "piu" || a === "meno") {
      const v = numDa(st.q);
      st.q = itn(Math.max(0.001, Math.round(((v > 0 ? v : 1) + (a === "piu" ? 1 : -1)) * 1000) / 1000));
      return disegna();
    }
    if (a === "aggiungi") {
      if (st.occupato) return;                   // la richiesta di prima e' ancora in viaggio: un secondo clic non ne manda un'altra
      const q = numDa(st.q);
      if (!(q > 0)) { st.msg = "Scrivi una quantità maggiore di zero."; return disegna(); }
      const c = coppieDi(x).find(y => y.fornitore === st.forn) || coppieDi(x)[0];
      if (!c) { st.msg = "Questo prodotto non ha un fornitore nelle fatture: non si può ordinare da qui."; return disegna(); }
      st.occupato = true; st.msg = ""; disegna();
      posta({ azione: "riga-aggiungi", reparto: st.rep, descrizione: c.descrizione, fornitore: c.fornitore, unita: st.unita || null, quantita: q, nota: st.nota || null })
        .then(() => { S.ui.agg.rep = st.rep; st.msg = "✓ " + itn(q) + " " + (st.unita || "") + " → " + rep(st.rep).nome + ". Puoi aggiungerlo anche a un altro centro."; st.nota = ""; })
        .catch(err => { st.msg = "Non aggiunto: " + ((err && err.message) || err); })
        .then(() => { st.occupato = false; segnaTutti(); dipingi(); disegna(); });
    }
  });
  Promise.all([carica(false), R.carica(false)]).then(disegna, disegna);
}

/* ------------------------------------------------------------------ per i Centri di costo (12/11)
   «Quando invio l'ordine deve diventare verde, nel centro di costo»: ogni centro mostra, in alto, gli ordini INVIATI che aspettano ancora la merce, ciascuno con id,
   data di invio e valore. Il valore e' quello delle righe di quel centro (e quello dell'intero ordine, se l'ordine tocca piu' centri). Chi non vede i prezzi non li riceve. */
const _oss = new Set();
function osserva(f) { _oss.add(f); }
function avvisa() { for (const f of [..._oss]) { try { if (f() === false) _oss.delete(f); } catch (e) { _oss.delete(f); } } }
function inviatiDiCentro(repId) {
  const d = S.srv.dati;
  if (!d || !d.schema_ok) return [];
  return ordiniInviati(d).map(o => {
    const righe = o.righe.filter(r => r.reparto === repId);
    if (!righe.length) return null;
    return { id: o.id, numero: numOrd(o) || "ordine " + o.id, fornitore: o.fornitore, giorno: giornoRoma(o.inviato_il), righe,
      valore: valoreRighe(righe), totale: valoreRighe(o.righe), centri: new Set(o.righe.map(r => r.reparto)).size };
  }).filter(Boolean);
}

window.MEDUZA_ORDINI = {
  apriListaFeste, puoAprireListaFeste,
  carica, sincronizza, osserva, inviatiDiCentro, giornoRoma, _stato: S, _prodotti: prodotti, _suggeriti: suggeriti, _scostamenti: scostamenti,
  apriCarrello, chiudiCarrello, segna, segnaTutti, _perDescrizione: perDescrizione, _unitaAcquisto: unitaAcquisto, _inListaDi: inListaDi,
};
})();
