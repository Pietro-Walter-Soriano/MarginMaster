/* MEDUZA — Preventivi (D-108): si scelgono i prodotti, si sceglie a chi chiedere, la lista parte
 * via WhatsApp o e-mail.
 *
 * Walter, 09/10: «predisporre la possibilita' di selezionare i prodotti e formare una lista da
 * inviare ad altri fornitori per richiedere quotazione prezzi. L'invio deve avvenire tramite
 * WhatsApp o e-mail. Lo chiameremo modulo preventivi.»
 *
 * IL GESTIONALE NON SPEDISCE NIENTE DA SE'. Il bottone apre WhatsApp (wa.me) o il programma di
 * posta (mailto:) di chi lo preme, col testo gia' scritto: il messaggio parte dal suo telefono o dal
 * suo indirizzo, e lo manda lui. Cosi' nessuna credenziale di posta o di WhatsApp sta sul server e
 * il fornitore risponde a una persona vera. Il server tiene la rubrica e registra a chi e quando la
 * lista e' stata aperta (/api/preventivi). Aperta non vuol dire spedita: ogni invio nasce «non
 * inviata», e «inviata» la segna a mano chi l'ha mandato davvero (D-109).
 *
 * COSA NON ESCE MAI NEL MESSAGGIO: il prezzo pagato oggi e il nome del fornitore attuale. Si
 * vedono accanto a ogni riga, per chi chiede, e si salvano con la richiesta per confrontare le
 * offerte; nel testo per il fornitore ci sono solo prodotto, quantita', unita' e nota.
 *
 * La lista in preparazione (la «bozza») vive nel browser: resta se si cambia scheda o si ricarica
 * la pagina, non segue la persona su un altro dispositivo. Diventa una richiesta nel database al
 * primo invio, e da li' si puo' riprendere dallo storico su qualunque dispositivo.
 */
(function () {
"use strict";
const M = window.MEDUZA, D = M.D;
const V = window.VIEWS = window.VIEWS || {};
/* Escape COMPLETO, apici compresi: nomi, numeri e note sono testo libero e finiscono anche
   dentro attributi (M.esc non tocca gli apici). */
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dtIT = M.dtIT || (s => String(s || ""));
const dIT = M.dIT;
const PUO = M.puo("preventivi");
const API = "/api/preventivi";
const K_BOZZA = "meduza.preventivi.bozza";
const MAX_RIGHE = 300, PAGINA = 50;
const UNITA = ["KG", "LT", "PZ", "CT", "CF", "BT", "GR", "ML", "MT", "SC", "VS"];
const CANALE = { whatsapp: "WhatsApp", email: "e-mail" };

/* Minuscolo e senza accenti: «qualita» trova «qualità», «polpo» trova «POLPO». */
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/* ------------------------------------------------------------------ stato */
const S = {
  bozza: leggiBozza(),
  q: "", mostra: PAGINA,
  /* le categorie scelte (D-110): chiavi di nodo «livello|percorso», un articolo passa se sta in
     ALMENO UNA. Restano al cambio di periodo; una che nel periodo nuovo non ha articoli lo dice. */
  cats: [], catQ: "", catAperto: false, catEv: 0,
  ind: null,                 // { chiave, voci } articoli del periodo, rifatti quando cambia il periodo
  srv: { dati: null, errore: null, caricando: false, quando: 0 },
  form: null,                // voce di rubrica aperta: { id, nome, whatsapp, email, note, errore, salvo }
  esiti: {},                 // id fornitore -> { stato: "corso" | "ok" | "ko", canale, msg }
  coda: Promise.resolve(),   // gli invii in fila: il secondo usa la richiesta nata col primo
  occupato: {},              // "f:<id>" | "r:<id>" -> cancellazione in corso, "i:<id>" -> spunta «inviata» in corso
  errSegna: {},              // id invio -> perche' la spunta «inviata» non si e' salvata
  msg: null,                 // { ok, testo } esito dell'ultima azione su rubrica o storico
};

function leggiBozza() {
  let b = null;
  try { b = JSON.parse(localStorage.getItem(K_BOZZA) || "null"); } catch (e) { b = null; }
  const ok = !!(b && typeof b === "object" && Array.isArray(b.righe));
  const str = v => (typeof v === "string" ? v : "");
  return {
    righe: ok ? b.righe.filter(r => r && typeof r.prodotto === "string").slice(0, MAX_RIGHE).map(r => ({
      k: str(r.k), prodotto: r.prodotto, qta: str(r.qta), unita: str(r.unita), nota: str(r.nota),
      rif: r.rif && typeof r.rif.p === "number" ? r.rif : null })) : [],
    intro: ok && typeof b.intro === "string" ? b.intro : null,       // null = il testo proposto
    chiusura: ok && typeof b.chiusura === "string" ? b.chiusura : null,
    dest: ok && Array.isArray(b.dest) ? b.dest.filter(Number.isInteger) : [],
    rid: ok && Number.isInteger(b.rid) ? b.rid : null,                // la richiesta gia' nata da questa lista
  };
}
/* Memoria del browser: in navigazione privata o con i dati del sito bloccati lancia, e una bozza
   che non si ricorda non deve fermare la scheda. */
function salvaBozza() { try { localStorage.setItem(K_BOZZA, JSON.stringify(S.bozza)); } catch (e) {} }
/* La lista o il testo sono cambiati: il prossimo invio e' una richiesta nuova, non un altro
   invio di quella di prima (lo storico deve dire cosa e' stato mandato a chi). */
function listaCambiata() {
  if (S.bozza.rid != null) { S.bozza.rid = null; S.esiti = {}; }
  salvaBozza();
}

/* ------------------------------------------------------------------ server */
function api(metodo, query, corpo) {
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
/* La rubrica e lo storico si rileggono entrando nella scheda (al massimo ogni 30 s): cio' che ha
   scritto un altro dispositivo arriva senza un «Aggiorna». */
function carica(forza) {
  const R = S.srv;
  if (R.caricando || (!forza && R.dati && Date.now() - R.quando < 30000)) return;
  R.caricando = true; R.errore = null;
  if (!R.dati) dipingiRubrica();
  api("GET").then(j => {
    R.dati = { locale: j.locale || null, fornitori: j.fornitori || [], richieste: j.richieste || [] };
    R.quando = Date.now();
    /* fornitori tolti da un altro dispositivo escono anche dalla scelta; una richiesta sparita
       dallo storico non e' piu' quella a cui appendere gli invii */
    const ids = new Set(R.dati.fornitori.map(f => f.id));
    S.bozza.dest = S.bozza.dest.filter(id => ids.has(id));
    if (S.bozza.rid != null && !R.dati.richieste.some(x => x.id === S.bozza.rid)) S.bozza.rid = null;
    salvaBozza();
  }).catch(e => { R.errore = e.message || String(e); })
    .then(() => { R.caricando = false; testiProposti(); dipingiTutto(); });
}
/* Il testo proposto porta il nome del locale, che arriva col server: i campi ancora sul testo
   proposto si riscrivono (quelli cambiati a mano no, e nemmeno quello in cui si sta scrivendo). */
function testiProposti() {
  for (const [id, campo, fn] of [["pv-intro", "intro", () => intro()], ["pv-chiusura", "chiusura", () => chiusura()]]) {
    const t = el(id);
    if (t && S.bozza[campo] == null && document.activeElement !== t) t.value = fn();
  }
}
const fornitori = () => (S.srv.dati ? S.srv.dati.fornitori : []);
const fornDi = id => fornitori().find(f => f.id === id) || null;
const richDi = id => (S.srv.dati ? S.srv.dati.richieste.find(x => x.id === id) : null) || null;
/* l'ultimo invio fatto a un fornitore, su tutto lo storico caricato */
function ultimoInvio(idF) {
  let u = null;
  for (const r of S.srv.dati ? S.srv.dati.richieste : [])
    for (const x of r.invii) if (x.fornitore_id === idF && (!u || x.aperto > u.aperto)) u = x;
  return u;
}
function invioDi(id) {
  for (const r of S.srv.dati ? S.srv.dati.richieste : []) for (const x of r.invii) if (x.id === id) return x;
  return null;
}
/* Un invio: quando si e' aperto WhatsApp o la posta, e se il messaggio e' partito davvero. «Inviata»
   la segna a mano chi l'ha mandato (D-109): di default no. */
function rigaInvio(x, conNome) {
  return "<span class='pv-inv'>"
    + (conNome ? "<b>" + esc(x.fornitore) + "</b> — " : "")
    + esc(CANALE[x.canale] || x.canale) + " aperto il " + esc(dtIT(String(x.aperto)))
    + " <span class='pill " + (x.inviata ? "g'>inviata" : "m'>non inviata") + "</span> "
    + "<button type='button' class='btn pv-mini' data-pv='segna' data-i='" + x.id + "' data-v='" + (x.inviata ? "0" : "1") + "'"
    + (S.occupato["i:" + x.id] ? " disabled" : "") + ">" + (x.inviata ? "Segna come non inviata" : "Segna come inviata") + "</button>"
    + (x.inviata && x.segnata ? "<span class='pv-sub'>segnata da " + esc(x.segnata_da || "?") + " il " + esc(dtIT(String(x.segnata))) + "</span>" : "")
    + (S.errSegna[x.id] ? "<span class='pv-sub dn'>✗ " + esc(S.errSegna[x.id]) + "</span>" : "")
    + "</span>";
}

/* ------------------------------------------------------------------ articoli */
/* Gli articoli comprati nel periodo scelto in alto, come in Articoli (stesso indice, D-102): una
   passata sola per periodo. Per un prodotto mai comprato c'e' la riga scritta a mano. */
function articoli() {
  const r = M.range(0);
  const ch = r.from + "|" + r.to;
  if (!S.ind || S.ind.chiave !== ch) {
    const voci = V._indiceArticoli ? V._indiceArticoli(M.merceoPerMacro(M.merceoAgg(r))) : [];
    const nodi = new Map();
    for (const x of voci) {
      x._k = chiaveArt(x);
      x._q = piega([x.nome, x.macro, x.cat, x.sub, x.grp, x.zona].concat(x.fornitori || []).filter(Boolean).join(" "));
      /* i nodi dell'albero in cui sta l'articolo, dalla macro alla zona: la chiave porta tutto il
         percorso, perche' lo stesso nome puo' stare sotto due genitori */
      x._nodi = new Set();
      const via = [];
      for (const [liv, , lab] of LIVELLI) {
        const v = x[liv];
        /* «—» e' il segnaposto di merceoAgg per la riga senza sottocategoria: non e' una categoria
           da scegliere, e l'articolo si trova dalla sua categoria */
        if (v == null || v === "" || v === "—") continue;
        via.push(v);
        const k = liv + "|" + via.join("\u203a");
        x._nodi.add(k);
        const nd = nodi.get(k) || { k, liv, lab, nome: String(v), via: via.slice(0, -1), n: 0 };
        nd.n++;
        nodi.set(k, nd);
      }
    }
    voci.sort((a, b) => b.tot - a.tot);
    voci.forEach((x, i) => { x._n = i; });
    /* nell'ordine dell'albero: ogni genitore prima dei suoi figli, i fratelli A→Z */
    const albero = [...nodi.values()].sort((a, b) => {
      const pa = a.via.concat(a.nome), pb = b.via.concat(b.nome);
      for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
        const c = pa[i].localeCompare(pb[i], "it");
        if (c) return c;
      }
      return pa.length - pb.length;
    });
    for (const nd of albero) nd._q = piega(nd.via.concat(nd.nome).join(" ") + " " + nd.lab);
    S.ind = { chiave: ch, voci, r, nodi, albero };
  }
  return S.ind;
}
/* Lo stesso articolo in due zone (polpo del Senegal e della Mauritania) sono due voci, come in
   Articoli. */
const chiaveArt = x => String(x.nome || "").toUpperCase() + (x.zona != null ? "|" + x.zona : "");
const inLista = k => S.bozza.righe.some(r => r.k === k);
/* L'ultimo prezzo pagato (D-065), sull'unita' con la spesa piu' alta: resta accanto alla riga e
   nella richiesta salvata, MAI nel messaggio. */
function rifDi(x) {
  const px = (x.prezzi || [])[0];
  if (!px || !px.ult || !isFinite(px.ult.p)) return null;
  const o = { p: Math.round(px.ult.p * 10000) / 10000 };
  if (px.unita && px.unita !== M.UM_ND) o.u = px.unita;
  if (px.ult.f) o.f = String(px.ult.f).slice(0, 200);
  if (px.ult.d) o.d = String(px.ult.d).slice(0, 10);
  return o;
}
function rigaDa(x) {
  const rif = rifDi(x);
  const um = rif && rif.u ? rif.u : (M.umNorm(x.unita) !== M.UM_ND ? M.umNorm(x.unita) : "");
  return { k: x._k || chiaveArt(x), prodotto: x.nome + (x.zona != null ? " — " + x.zona : ""),
    qta: "", unita: um.slice(0, 20), nota: "", rif };
}
function aggiungi(x) {
  const k = x._k || chiaveArt(x);
  if (inLista(k)) return false;
  if (S.bozza.righe.length >= MAX_RIGHE) return false;
  S.bozza.righe.push(rigaDa(x));
  listaCambiata();
  return true;
}
function togli(k) {
  const n = S.bozza.righe.length;
  S.bozza.righe = S.bozza.righe.filter(r => r.k !== k);
  if (S.bozza.righe.length !== n) listaCambiata();
}
function trovati() {
  const I = articoli();
  const parole = piega(S.q).split(/\s+/).filter(Boolean);
  return I.voci.filter(x => (!S.cats.length || S.cats.some(k => x._nodi.has(k))) && parole.every(p => x._q.indexOf(p) >= 0));
}
const filtrato = () => !!(S.q.trim() || S.cats.length);
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.preventivi = () => { S.q = ""; S.catQ = ""; S.mostra = PAGINA; };

/* ------------------------------------------------- categorie (D-110) */
/* I livelli di Alert prezzi (D-101): macro › categoria › sottocategoria › micro-categoria › zona. */
const LIVELLI = [["macro", "m", "Macro"], ["cat", "c", "Categoria"], ["sub", "s", "Sottocategoria"],
  ["grp", "g", "Micro-categoria"], ["zona", "z", "Zona"]];
const emoNodo = nd => (nd.liv === "macro" ? M.emoMacro(nd.nome) : nd.liv === "cat" ? M.emoCat(nd.nome)
  : nd.liv === "sub" ? M.emoSub(nd.nome) : nd.liv === "grp" ? M.emoGrp(nd.nome) : "\ud83d\udccd") || "";
const SUG_MAX = 80;
/* I nodi che la barra propone: ogni parola nel nome, nel percorso o nel livello («micro» = tutte le
   micro-categorie). Senza parole, tutto l'albero in ordine. Con le parole, prima i nomi che cominciano
   con la prima parola, poi quelli che la contengono, poi i figli trovati dal percorso. Gia' scelti fuori. */
function nodiProposti() {
  const I = articoli();
  const parole = piega(S.catQ).split(/\s+/).filter(Boolean);
  const scelti = new Set(S.cats);
  const tt = I.albero.filter(nd => !scelti.has(nd.k) && parole.every(p => nd._q.indexOf(p) >= 0));
  if (!parole.length) return tt;
  const rango = nd => { const n = piega(nd.nome); return n.indexOf(parole[0]) === 0 ? 0 : n.indexOf(parole[0]) >= 0 ? 1 : 2; };
  return tt.map((nd, i) => [rango(nd), i, nd]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(z => z[2]);
}
function scegliCat(k) {
  if (!k || S.cats.indexOf(k) >= 0) return;
  S.cats.push(k);
  S.catQ = ""; S.catEv = 0; S.mostra = PAGINA;
  const q = el("pv-cat-q");
  if (q) q.value = "";
  dipingiCatSel(); dipingiCatSug(); dipingiTrovati();
}
function dipingiCatSel() {
  const box = el("pv-cat-sel");
  if (!box) return;
  const I = articoli();
  box.innerHTML = S.cats.map(k => {
    const nd = I.nodi.get(k);
    const liv = LIVELLI.find(l => l[0] === k.split("|")[0]);
    const via = k.slice(k.indexOf("|") + 1).split("\u203a");
    const nome = nd ? nd.nome : via[via.length - 1];
    return "<span class='pv-chip" + (nd ? "" : " pv-chip-vuoto") + "' title='" + esc(via.join(" \u203a ")) + "'>"
      + "<span class='pv-sub' style='display:inline'>" + esc(liv ? liv[2] : "") + "</span> "
      + esc(nome) + (nd ? " <span class='pv-sub' style='display:inline'>(" + nd.n + ")</span>" : " <span class='pv-sub' style='display:inline'>nessun articolo nel periodo</span>")
      + "<button type='button' class='pv-chip-x' data-pv='cat-x' data-k='" + esc(k) + "' aria-label='Togli " + esc(nome) + "'>\u2715</button></span>";
  }).join("")
    + (S.cats.length > 1 ? "<button type='button' class='btn pv-mini' data-pv='cat-tutte'>Togli tutte</button>" : "");
}
function dipingiCatSug() {
  const box = el("pv-cat-sug"), q = el("pv-cat-q");
  if (!box) return;
  if (q) q.setAttribute("aria-expanded", S.catAperto ? "true" : "false");
  if (!S.catAperto) { box.hidden = true; box.innerHTML = ""; return; }
  const tt = nodiProposti();
  if (S.catEv >= Math.min(tt.length, SUG_MAX)) S.catEv = 0;
  const cerca = !!S.catQ.trim();
  box.hidden = false;
  box.innerHTML = (tt.length ? tt.slice(0, SUG_MAX).map((nd, i) =>
    "<div class='pv-nodo" + (i === S.catEv ? " on" : "") + "' role='option' data-nodo='" + esc(nd.k) + "'"
    + (cerca ? "" : " style='padding-left:" + (10 + 16 * LIVELLI.findIndex(l => l[0] === nd.liv)) + "px'") + ">"
    + "<span>" + (emoNodo(nd) ? emoNodo(nd) + " " : "") + "<b>" + esc(nd.nome) + "</b>"
    + (cerca && nd.via.length ? " <span class='pv-sub' style='display:inline'>" + esc(nd.via.join(" \u203a ")) + "</span>" : "") + "</span>"
    + "<span class='pv-sub' style='display:inline;white-space:nowrap'>" + esc(nd.lab) + " \u00b7 " + nd.n + "</span></div>").join("")
    : "<div class='pv-sub' style='padding:8px 10px'>Nessuna categoria corrisponde.</div>")
    + (tt.length > SUG_MAX ? "<div class='pv-sub' style='padding:6px 10px'>Altre " + (tt.length - SUG_MAX) + ": scrivi per restringere.</div>" : "");
  const on = box.querySelector(".pv-nodo.on");
  if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
}

/* ------------------------------------------------------------------ messaggio */
const locale = () => (S.srv.dati && S.srv.dati.locale) || "";
const introDef = () => (locale() ? "vi scriviamo da " + locale() + ": vorremmo" : "vorremmo")
  + " ricevere la vostra migliore offerta per i prodotti qui sotto.";
const chiusuraDef = () => "Per ogni prodotto vi chiediamo il prezzo unitario IVA esclusa, il formato di "
  + "vendita, i tempi di consegna e le condizioni di pagamento.\n\nGrazie, cordiali saluti"
  + (locale() ? "\n" + locale() : "");
const intro = () => (S.bozza.intro != null ? S.bozza.intro : introDef());
const chiusura = () => (S.bozza.chiusura != null ? S.bozza.chiusura : chiusuraDef());
const righeVere = () => S.bozza.righe.filter(r => r.prodotto.trim());
function rigaMsg(r) {
  const q = r.qta.trim(), u = r.unita.trim(), n = r.nota.trim();
  return r.prodotto.trim() + (q ? " — " + q + (u ? " " + u : "") : u ? " — prezzo per " + u : "") + (n ? " (" + n + ")" : "");
}
/* Il testo che riceve il fornitore. Solo prodotto, quantita', unita' e nota: il prezzo di oggi e
   il fornitore di oggi restano qui. */
function messaggio(nomeForn) {
  const rr = righeVere();
  const qta = rr.some(r => r.qta.trim());
  return "Buongiorno" + (nomeForn ? " " + nomeForn : "") + ",\n"
    + intro().trim() + "\n\n"
    + rr.map((r, i) => (i + 1) + ". " + rigaMsg(r)).join("\n") + "\n"
    + (qta ? "\nLe quantità sono indicative: è una richiesta di prezzo, non un ordine.\n" : "")
    + (chiusura().trim() ? "\n" + chiusura().trim() : "");
}
const oggetto = () => "Richiesta di preventivo" + (locale() ? " — " + locale() : "");
/* Il numero per wa.me: solo cifre, col prefisso internazionale. Un numero scritto all'italiana
   (333 123 4567, 080 123456) prende il 39; uno con + o 00 resta com'e'. null = non usabile. */
function numeroWa(v) {
  const s = String(v || "").trim();
  let d = s.replace(/\D/g, "");
  const intl = /^\s*(\+|00)/.test(s);
  if (/^\s*00/.test(s)) d = d.replace(/^00/, "");
  if (!intl && (d[0] === "3" || d[0] === "0") && d.length >= 6 && d.length <= 11) d = "39" + d;
  return d.length >= 8 && d.length <= 15 ? d : null;
}
const linkWa = (f, testo) => "https://wa.me/" + numeroWa(f.whatsapp) + "?text=" + encodeURIComponent(testo);
/* mailto: il corpo con gli a capo CRLF (RFC 6068); nell'indirizzo si codificano solo i caratteri
   che chiuderebbero l'indirizzo, la chiocciola resta (qualche programma di posta non la decodifica). */
const linkMail = (f, testo) => "mailto:" + String(f.email).replace(/[?&#%]/g, c => encodeURIComponent(c))
  + "?subject=" + encodeURIComponent(oggetto()) + "&body=" + encodeURIComponent(testo.replace(/\r?\n/g, "\r\n"));
/* Oltre i ~2.000 caratteri alcuni programmi di posta (Outlook sul PC) tagliano il link: lo si dice,
   e «Copia testo» resta la strada sicura. */
const MAILTO_MAX = 2000;

/* Apre il link dentro il clic (i blocchi dei popup lasciano passare solo quello). WhatsApp in una
   scheda nuova; la posta senza scheda, se no resta una scheda vuota aperta. */
function apri(url, nuova) {
  const a = document.createElement("a");
  a.href = url;
  if (nuova) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
function copia(testo) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(testo);
  return new Promise((ok, ko) => {
    const t = document.createElement("textarea");
    t.value = testo; t.setAttribute("readonly", ""); t.style.cssText = "position:fixed;left:-9999px";
    document.body.appendChild(t); t.select();
    let fatto = false;
    try { fatto = document.execCommand("copy"); } catch (e) { fatto = false; }
    t.remove();
    if (fatto) ok(); else ko(new Error("copia non riuscita"));
  });
}

/* Registra l'invio. Le richieste vanno in fila: con due fornitori cliccati di seguito, il secondo
   invio si appende alla richiesta nata col primo invece di crearne un'altra uguale. Se la lista
   cambia mentre la richiesta e' in volo, quella nata non diventa la richiesta della lista nuova. */
function registra(f, canale) {
  S.esiti[f.id] = { stato: "corso", canale };
  dipingiInvio();
  const prima = JSON.stringify([S.bozza.righe, S.bozza.intro, S.bozza.chiusura]);
  S.coda = S.coda.then(() => {
    const corpo = { azione: "invio", fornitore: f.id, canale };
    if (S.bozza.rid != null) corpo.richiesta = S.bozza.rid;
    else Object.assign(corpo, { righe: righeVere().map(r => {
        const o = { k: r.k, prodotto: r.prodotto.trim(), qta: r.qta.trim(), unita: r.unita.trim(), nota: r.nota.trim() };
        if (r.rif) o.rif = r.rif;
        return o;
      }), intro: intro(), chiusura: chiusura() });
    return api("POST", "", corpo).then(j => {
      const R = S.srv.dati;
      if (R) {
        let x = R.richieste.find(y => y.id === j.richiesta.id);
        if (!x) { x = j.richiesta; R.richieste.unshift(x); }
        x.invii.push(j.invio);
      }
      if (JSON.stringify([S.bozza.righe, S.bozza.intro, S.bozza.chiusura]) === prima) {
        S.bozza.rid = j.richiesta.id;
        salvaBozza();
      }
      S.esiti[f.id] = { stato: "ok", canale };
    }).catch(e => {
      S.esiti[f.id] = { stato: "ko", canale, msg: e.message || String(e) };
    }).then(() => { dipingiInvio(); dipingiRubrica(); dipingiStorico(); });
  });
}

/* ================================================================== VISTA */
V.preventivi = function () {
  if (!PUO) return { html: "<div class='card' style='padding:24px'>Il tuo livello non ha il permesso «Preventivi».</div>" };
  const I = articoli();
  const h = "<div id='pv-root'>"
    + "<div class='sh'>Preventivi<span class='mod'>richieste di prezzo ai fornitori</span></div>"
    + "<div class='sd'>Scegli i prodotti, scegli a chi chiedere e manda la lista via WhatsApp o e-mail. "
    + "Il messaggio parte dal tuo WhatsApp o dalla tua posta: il gestionale lo prepara e ricorda a chi l'hai mandato. "
    + "Il prezzo che paghi oggi e il fornitore di oggi non compaiono mai nel messaggio.</div>"

    /* 1 · prodotti */
    + "<div class='card pv-blocco'><h3>1 · Prodotti da far quotare <span id='pv-n' class='mod'></span></h3>"
    + "<div class='hint'>Articoli comprati dal " + esc(dIT(I.r.from)) + " al " + esc(dIT(I.r.to))
    + " (il periodo in alto). Scrivi il nome nella barra: i prodotti compaiono a ogni lettera, dal più acquistato. Un prodotto che non c'è si aggiunge a mano.</div>"
    + "<div class='pv-barra'>"
    + "<input type='text' id='pv-q' placeholder='Cerca prodotto, categoria o fornitore…' autocomplete='off' value='" + esc(S.q) + "'>"
    /* la scelta delle categorie (D-110): tutti i livelli dell'albero, cercabili */
    + "<div class='pv-cat'><input type='text' id='pv-cat-q' role='combobox' aria-autocomplete='list' aria-expanded='false'"
    + " aria-controls='pv-cat-sug' autocomplete='off' spellcheck='false' value='" + esc(S.catQ) + "'"
    + " placeholder='Scegli macro, categoria, sottocategoria, micro-categoria…'>"
    + "<div id='pv-cat-sug' class='pv-cat-sug' role='listbox' hidden></div></div>"
    + "</div>"
    + "<div id='pv-cat-sel' class='pv-chips'></div>"
    + "<div id='pv-trovati'></div>"
    + "<div class='pv-lista-t'><b>La lista</b><span class='pv-az'>"
    + "<button type='button' class='btn' data-pv='a-mano'>+ Prodotto non in elenco</button>"
    + "<button type='button' class='btn' data-pv='svuota'>Svuota la lista</button></span></div>"
    + "<div id='pv-lista'></div>"
    + "<datalist id='pv-um'>" + UNITA.map(u => "<option value='" + u + "'>").join("") + "</datalist>"
    + "</div>"

    /* 2 · fornitori */
    + "<div class='card pv-blocco'><h3>2 · A chi chiederlo</h3>"
    + "<div class='hint'>La rubrica dei fornitori a cui chiedere un prezzo, anche quelli da cui non hai mai comprato. "
    + "Spunta quelli a cui mandare la lista.</div>"
    + "<div id='pv-rubrica'></div>"
    + "<datalist id='pv-noti'>" + nomiNoti().map(n => "<option value='" + esc(n) + "'>").join("") + "</datalist>"
    + "</div>"

    /* 3 · messaggio e invio */
    + "<div class='card pv-blocco'><h3>3 · Messaggio e invio</h3>"
    + "<div class='hint'>«Buongiorno» col nome del fornitore e la lista dei prodotti li scrive il gestionale; "
    + "il testo prima e dopo la lista lo puoi cambiare.</div>"
    + "<div class='pv-testi'>"
    + "<label class='fl2' for='pv-intro'>Prima della lista</label>"
    + "<textarea id='pv-intro' rows='2' maxlength='4000'>" + esc(intro()) + "</textarea>"
    + "<label class='fl2' for='pv-chiusura'>Dopo la lista</label>"
    + "<textarea id='pv-chiusura' rows='5' maxlength='4000'>" + esc(chiusura()) + "</textarea>"
    + "<button type='button' class='btn pv-mini' data-pv='testo-std'>Rimetti il testo proposto</button>"
    + "</div>"
    + "<div id='pv-invio'></div>"
    + "</div>"

    /* storico */
    + "<details class='dt' id='pv-storico-d'><summary id='pv-storico-t'>Storico delle richieste</summary>"
    + "<div class='dtb' id='pv-storico'></div></details>"
    + "</div>";

  return { html: h, after: function () {
    const root = document.getElementById("pv-root");
    if (!root) return;
    aggancia(root);
    dipingiTutto();
    carica(false);
  }};
};

/* I nomi dei fornitori delle fatture: proposti nel campo «Nome», per chi vuole chiedere un prezzo
   anche a chi gia' fornisce altro. */
function nomiNoti() {
  const s = new Set();
  for (const f of D.acquisti || []) if (f.fornitore) s.add(f.fornitore);
  return [...s].sort((a, b) => a.localeCompare(b, "it"));
}

function dipingiTutto() {
  dipingiCatSel(); dipingiCatSug(); dipingiTrovati(); dipingiLista(); dipingiRubrica(); dipingiInvio(); dipingiStorico();
}
const el = id => document.getElementById(id);
const eur3 = (p, u) => M.eur(p, p < 10 ? 3 : 2) + (u ? "/" + esc(u) : "");

function dipingiTrovati() {
  const box = el("pv-trovati");
  if (!box) return;
  /* 26/10, richiesta del cliente: di default l'elenco e' VUOTO, c'e' solo la barra di ricerca. I prodotti compaiono man mano che si
     scrive (o si sceglie una categoria), senza mai riversare tutto il periodo in pagina. */
  if (!filtrato()) { box.innerHTML = ""; return; }
  const tt = trovati();
  if (!tt.length) {
    box.innerHTML = "<div class='sd' style='margin:10px 0'>" + (articoli().voci.length
      ? "Nessun articolo del periodo corrisponde alla ricerca."
      : "Nessun articolo comprato nel periodo scelto in alto: allarga il periodo o aggiungi il prodotto a mano.") + "</div>";
    return;
  }
  const vis = tt.slice(0, S.mostra);
  const nuovi = tt.filter(x => !inLista(x._k)).length;
  box.innerHTML = "<div class='pv-trovati-t'><span>" + M.num(tt.length) + (tt.length === 1 ? " articolo" : " articoli")
    + (filtrato() ? " trovati" : " nel periodo") + "</span>"
    + (nuovi && filtrato()
      ? "<button type='button' class='btn pv-mini' data-pv='tutti'>Aggiungi tutti i " + M.num(nuovi) + " trovati</button>" : "")
    + "</div>"
    + "<div class='pv-trovati'>" + vis.map(x => {
      const dentro = inLista(x._k), rif = rifDi(x);
      return "<label class='pv-art" + (dentro ? " on" : "") + "'>"
        + "<input type='checkbox' data-art='" + x._n + "'" + (dentro ? " checked" : "") + ">"
        + "<span class='pv-art-n'><b>" + esc(x.nome) + (x.zona != null ? " — " + esc(x.zona) : "") + "</b>"
        + "<span class='pv-sub'>" + esc([x.cat, x.sub].filter(Boolean).join(" › ")) + "</span></span>"
        + "<span class='pv-art-d'>" + (rif ? "ultimo " + eur3(rif.p, rif.u) : "")
        + "<span class='pv-sub'>" + esc((x.fornitori || []).slice(0, 2).join(", ")
          + ((x.fornitori || []).length > 2 ? " +" + (x.fornitori.length - 2) : "")) + "</span></span>"
        + "</label>";
    }).join("") + "</div>"
    + (tt.length > vis.length
      ? "<button type='button' class='btn pv-mini' data-pv='altri'>Mostra altri " + M.num(Math.min(PAGINA, tt.length - vis.length))
        + " (di " + M.num(tt.length - vis.length) + ")</button>" : "");
}

function dipingiLista() {
  const box = el("pv-lista"), n = el("pv-n");
  const rr = S.bozza.righe;
  if (n) n.textContent = rr.length ? rr.length + (rr.length === 1 ? " prodotto" : " prodotti") : "lista vuota";
  if (!box) return;
  if (!rr.length) {
    box.innerHTML = "<div class='sd' style='margin:8px 0 0'>Nessun prodotto nella lista: spunta gli articoli qui sopra, "
      + "aggiungili dalla scheda di un articolo (Articoli › «+ Preventivo») o scrivili a mano.</div>";
    return;
  }
  box.innerHTML = "<div class='pv-righe'>" + rr.map((r, i) =>
    "<div class='pv-riga' data-r='" + i + "'>"
    + "<span class='pv-num'>" + (i + 1) + ".</span>"
    + "<input type='text' data-campo='prodotto' maxlength='200' placeholder='Prodotto' value='" + esc(r.prodotto) + "'"
    + (r.prodotto.trim() ? "" : " class='pv-vuoto'") + " aria-label='Prodotto'>"
    + "<input type='text' data-campo='qta' maxlength='30' placeholder='Quantità' value='" + esc(r.qta) + "' aria-label='Quantità (facoltativa)'>"
    + "<input type='text' data-campo='unita' maxlength='20' list='pv-um' placeholder='Unità' value='" + esc(r.unita) + "' aria-label='Unità'>"
    + "<input type='text' data-campo='nota' maxlength='300' placeholder='Nota per il fornitore (facoltativa)' value='" + esc(r.nota) + "' aria-label='Nota'>"
    + "<button type='button' class='pv-x' data-pv='togli' title='Togli dalla lista' aria-label='Togli dalla lista'>✕</button>"
    + (r.rif ? "<span class='pv-rif'>oggi paghi " + eur3(r.rif.p, r.rif.u)
      + (r.rif.f ? " · " + esc(r.rif.f) : "") + (r.rif.d ? " · " + esc(dIT(r.rif.d)) : "")
      + " — <i>non va nel messaggio</i></span>" : "")
    + "</div>").join("") + "</div>";
}

function dipingiRubrica() {
  const box = el("pv-rubrica");
  if (!box) return;
  const R = S.srv;
  if (!R.dati) {
    box.innerHTML = R.errore
      ? "<div class='gapb'><b>Rubrica non disponibile.</b> " + esc(R.errore)
        + " <button type='button' class='btn pv-mini' data-pv='ricarica'>Riprova</button></div>"
      : "<div class='spinner' style='margin:14px auto'></div>";
    return;
  }
  const FF = R.dati.fornitori;
  const msg = S.msg ? "<div class='pv-msg " + (S.msg.ok ? "up" : "dn") + "'>" + esc(S.msg.testo) + "</div>" : "";
  let h = msg + (FF.length ? "<div class='pv-rub'>" + FF.map(f => {
    const sel = S.bozza.dest.indexOf(f.id) >= 0, u = ultimoInvio(f.id);
    if (S.form && S.form.id === f.id) return formFornitore();
    return "<div class='pv-forn" + (sel ? " on" : "") + "'>"
      + "<label class='pv-forn-n'><input type='checkbox' data-dest='" + f.id + "'" + (sel ? " checked" : "") + ">"
      + "<span><b>" + esc(f.nome) + "</b>"
      + "<span class='pv-sub'>" + [f.whatsapp ? "📱 " + esc(f.whatsapp) : "", f.email ? "✉ " + esc(f.email) : ""].filter(Boolean).join(" · ")
      + "</span>"
      + (f.note ? "<span class='pv-sub'>" + esc(f.note) + "</span>" : "")
      + (u ? "<span class='pv-sub'>ultima richiesta il " + esc(dtIT(String(u.aperto))) + " via " + esc(CANALE[u.canale] || u.canale)
        + " · " + (u.inviata ? "inviata" : "non inviata") + "</span>" : "")
      + "</span></label>"
      + "<span class='pv-az'>"
      + "<button type='button' class='btn pv-mini' data-pv='modifica' data-f='" + f.id + "'>Modifica</button>"
      + "<button type='button' class='btn pv-mini pv-rosso' data-pv='elimina-f' data-f='" + f.id + "'"
      + (S.occupato["f:" + f.id] ? " disabled" : "") + ">Elimina</button></span>"
      + "</div>";
  }).join("") + "</div>" : "<div class='sd'>La rubrica è vuota: aggiungi il primo fornitore a cui chiedere un prezzo.</div>");
  h += S.form && S.form.id == null ? formFornitore()
    : "<button type='button' class='btn' data-pv='nuovo-f' style='margin-top:10px'>+ Nuovo fornitore</button>";
  box.innerHTML = h;
}
function formFornitore() {
  const F = S.form;
  return "<div class='pv-form' id='pv-form'>"
    + "<div class='pv-form-t'>" + (F.id == null ? "Nuovo fornitore" : "Modifica fornitore") + "</div>"
    + "<div class='pv-form-g'>"
    + "<label><span class='fl2'>Nome</span><input type='text' data-ff='nome' maxlength='120' list='pv-noti' value='" + esc(F.nome) + "' placeholder='es. Ortofrutta Rossi'></label>"
    + "<label><span class='fl2'>WhatsApp</span><input type='tel' data-ff='whatsapp' maxlength='30' value='" + esc(F.whatsapp) + "' placeholder='es. 333 123 4567'></label>"
    + "<label><span class='fl2'>E-mail</span><input type='email' data-ff='email' maxlength='200' value='" + esc(F.email) + "' placeholder='es. ordini@rossi.it'></label>"
    + "<label><span class='fl2'>Note</span><input type='text' data-ff='note' maxlength='300' value='" + esc(F.note) + "' placeholder='es. ortofrutta, consegna il martedì'></label>"
    + "</div>"
    + "<div class='pv-sub' style='margin:6px 0 10px'>Serve almeno un recapito. Un numero senza +39 si intende italiano.</div>"
    + "<div class='pv-az'><button type='button' class='btn pv-verde' data-pv='salva-f'" + (F.salvo ? " disabled" : "") + ">"
    + (F.salvo ? "Salvo…" : "Salva") + "</button>"
    + "<button type='button' class='btn' data-pv='annulla-f'>Annulla</button></div>"
    + (F.errore ? "<div class='pv-msg dn'>" + esc(F.errore) + "</div>" : "")
    + "</div>";
}

function dipingiInvio() {
  const box = el("pv-invio");
  if (!box) return;
  const rr = righeVere();
  const sel = S.bozza.dest.map(fornDi).filter(Boolean);
  const primo = sel[0] || null;
  const rich = S.bozza.rid != null ? richDi(S.bozza.rid) : null;
  let h = "<div class='pv-ante-t'>Anteprima" + (primo ? " per " + esc(primo.nome) : "") + "</div>"
    + "<pre class='pv-ante'>" + esc(messaggio(primo ? primo.nome : "")) + "</pre>";
  if (!rr.length) h += "<div class='note'>Metti almeno un prodotto nella lista (con il nome) per poterla mandare.</div>";
  if (!S.srv.dati) { box.innerHTML = h; return; }
  if (!sel.length) {
    h += "<div class='sd' style='margin:10px 0 0'>Spunta in rubrica i fornitori a cui mandarla.</div>";
    box.innerHTML = h; return;
  }
  if (rich) h += "<div class='pv-sub' style='margin:10px 0 0'>Questa lista è la richiesta n. " + rich.id
    + " del " + esc(dtIT(String(rich.creato))) + ": gli invii si aggiungono a lei. Se cambi lista o testo, il prossimo invio è una richiesta nuova.</div>";
  h += "<div class='pv-dests'>" + sel.map(f => {
    const testo = messaggio(f.nome);
    const wa = f.whatsapp && numeroWa(f.whatsapp), lungo = f.email && linkMail(f, testo).length > MAILTO_MAX;
    const es = S.esiti[f.id];
    const fatti = rich ? rich.invii.filter(x => x.fornitore_id === f.id) : [];
    const no = !rr.length;
    return "<div class='pv-dest'>"
      + "<div class='pv-dest-n'><b>" + esc(f.nome) + "</b>"
      + fatti.map(x => rigaInvio(x, false)).join("")
      + (es && es.stato === "corso" ? "<span class='pv-sub'>registro l'invio…</span>" : "")
      + (es && es.stato === "ko" ? "<span class='pv-sub dn'>✗ invio non registrato: " + esc(es.msg)
          + " (il messaggio è stato aperto lo stesso)</span>" : "")
      + (lungo ? "<span class='pv-sub' style='color:var(--warn)'>Messaggio lungo: se la posta lo taglia, usa «Copia testo» e incollalo.</span>" : "")
      + "</div><div class='pv-az'>"
      + "<button type='button' class='btn pv-wa' data-pv='wa' data-f='" + f.id + "'" + (no || !wa ? " disabled" : "")
      + " title='" + (wa ? "Apre WhatsApp con il messaggio pronto" : "Nessun numero WhatsApp valido in rubrica") + "'>WhatsApp</button>"
      + "<button type='button' class='btn pv-mail' data-pv='mail' data-f='" + f.id + "'" + (no || !f.email ? " disabled" : "")
      + " title='" + (f.email ? "Apre la posta con il messaggio pronto" : "Nessuna e-mail in rubrica") + "'>E-mail</button>"
      + "<button type='button' class='btn' data-pv='copia' data-f='" + f.id + "'" + (no ? " disabled" : "") + ">Copia testo</button>"
      + "</div></div>";
  }).join("") + "</div>"
    + "<div class='pv-sub' style='margin-top:8px'>Aprire WhatsApp o la posta registra la richiesta come «non inviata»: "
    + "il messaggio lo mandi tu, da lì, e quando è partito davvero premi «Segna come inviata».</div>";
  box.innerHTML = h;
}

function dipingiStorico() {
  const box = el("pv-storico"), t = el("pv-storico-t");
  if (!box) return;
  const R = S.srv.dati;
  const RR = R ? R.richieste : [];
  if (t) t.textContent = "Storico delle richieste" + (R ? " (" + RR.length + (RR.length >= 50 ? ", le ultime 50" : "") + ")" : "");
  if (!R) { box.innerHTML = "<div class='sd'>" + (S.srv.errore ? "Storico non disponibile." : "Carico…") + "</div>"; return; }
  if (!RR.length) { box.innerHTML = "<div class='sd'>Nessuna richiesta finora.</div>"; return; }
  box.innerHTML = RR.map(x => {
    const n = x.righe.length, nInv = x.invii.filter(v => v.inviata).length;
    return "<div class='pv-rich'>"
      + "<div class='pv-rich-t'><b>n. " + x.id + "</b> · " + esc(dtIT(String(x.creato)))
      + (x.creato_da ? " · " + esc(x.creato_da) : "") + " · " + n + (n === 1 ? " prodotto" : " prodotti")
      + (x.invii.length ? " · " + nInv + (nInv === 1 ? " inviata" : " inviate") + " su " + x.invii.length : "")
      + (S.bozza.rid === x.id ? " <span class='pill g'>in lista ora</span>" : "") + "</div>"
      + (x.invii.length ? x.invii.map(v => rigaInvio(v, true)).join("") : "<div class='pv-sub'>nessun invio</div>")
      + "<details class='pv-rich-p'><summary>I prodotti</summary><ol>" + x.righe.map(r => "<li>" + esc(rigaMsg({
          prodotto: r.prodotto || "", qta: r.qta || "", unita: r.unita || "", nota: r.nota || "" }))
          + (r.rif ? " <span class='pv-sub' style='display:inline'>· pagato " + eur3(r.rif.p, r.rif.u)
            + (r.rif.f ? " da " + esc(r.rif.f) : "") + "</span>" : "") + "</li>").join("") + "</ol></details>"
      + "<div class='pv-az'><button type='button' class='btn pv-mini' data-pv='riusa' data-r='" + x.id + "'>Riprendi questa lista</button>"
      + "<button type='button' class='btn pv-mini pv-rosso' data-pv='elimina-r' data-r='" + x.id + "'"
      + (S.occupato["r:" + x.id] ? " disabled" : "") + ">Elimina</button></div>"
      + "</div>";
  }).join("");
}

/* ------------------------------------------------------------------ eventi */
/* Delegati sul contenitore della scheda, che ogni render() ricrea: agganciarli alla <section>
   li moltiplicherebbe a ogni ridisegno. Scrivere in un campo non ridisegna il campo stesso
   (il cursore resta dov'e'): si aggiornano solo l'anteprima e i bottoni. */
function aggancia(root) {
  root.addEventListener("input", function (e) {
    const t = e.target;
    if (t.id === "pv-q") { S.q = t.value; S.mostra = PAGINA; dipingiTrovati(); return; }
    if (t.id === "pv-cat-q") { S.catQ = t.value; S.catAperto = true; S.catEv = 0; dipingiCatSug(); return; }
    if (t.id === "pv-intro") { S.bozza.intro = t.value; listaCambiata(); dipingiInvio(); return; }
    if (t.id === "pv-chiusura") { S.bozza.chiusura = t.value; listaCambiata(); dipingiInvio(); return; }
    if (t.dataset.ff && S.form) { S.form[t.dataset.ff] = t.value; return; }
    const rg = t.closest("[data-r]");
    if (t.dataset.campo && rg && rg.classList.contains("pv-riga")) {
      const r = S.bozza.righe[+rg.dataset.r];
      if (!r) return;
      r[t.dataset.campo] = t.value;
      if (t.dataset.campo === "prodotto") t.classList.toggle("pv-vuoto", !t.value.trim());
      listaCambiata();
      dipingiInvio();
    }
  });
  root.addEventListener("change", function (e) {
    const t = e.target;
    if (t.dataset.art != null) {
      const x = articoli().voci[+t.dataset.art];
      if (!x) return;
      if (t.checked) aggiungi(x); else togli(x._k);
      dipingiTrovati(); dipingiLista(); dipingiInvio();
      return;
    }
    if (t.dataset.dest != null) {
      const id = +t.dataset.dest;
      S.bozza.dest = S.bozza.dest.filter(x => x !== id);
      if (t.checked) S.bozza.dest.push(id);
      salvaBozza();
      dipingiRubrica(); dipingiInvio();
    }
  });
  root.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && e.target.dataset && e.target.dataset.ff) { e.preventDefault(); salvaFornitore(); }
    if (e.key === "Escape" && e.target.id === "pv-q") { e.target.value = S.q = ""; dipingiTrovati(); }
    if (e.target.id === "pv-cat-q") {
      const n = Math.min(nodiProposti().length, SUG_MAX);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!S.catAperto) S.catAperto = true;
        else if (n) S.catEv = (S.catEv + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
        dipingiCatSug();
      } else if (e.key === "Enter") {
        e.preventDefault();
        const nd = S.catAperto ? nodiProposti()[S.catEv] : null;
        if (nd) scegliCat(nd.k);
      } else if (e.key === "Escape") {
        if (S.catAperto) { S.catAperto = false; dipingiCatSug(); }
        else { e.target.value = S.catQ = ""; }
      } else if (e.key === "Backspace" && !e.target.value && S.cats.length) {
        S.cats.pop(); S.mostra = PAGINA; dipingiCatSel(); dipingiCatSug(); dipingiTrovati();
      }
    }
  });
  /* la lista delle categorie si apre entrando nel campo e si chiude uscendo; la scelta avviene al
     mousedown, prima che il campo perda il fuoco */
  root.addEventListener("focusin", function (e) {
    if (e.target.id === "pv-cat-q" && !S.catAperto) { S.catAperto = true; S.catEv = 0; dipingiCatSug(); }
  });
  root.addEventListener("focusout", function (e) {
    if (e.target.id === "pv-cat-q" && S.catAperto) { S.catAperto = false; dipingiCatSug(); }
  });
  root.addEventListener("mousedown", function (e) {
    const nd = e.target.closest && e.target.closest("[data-nodo]");
    if (!nd) return;
    e.preventDefault();
    scegliCat(nd.dataset.nodo);
  });
  root.addEventListener("click", function (e) {
    const b = e.target.closest("[data-pv]");
    if (!b || b.disabled) return;
    const az = b.dataset.pv, idF = b.dataset.f != null ? +b.dataset.f : null, idR = b.dataset.r != null ? +b.dataset.r : null;
    if (az === "segna") { segna(+b.dataset.i, b.dataset.v === "1"); return; }
    if (az === "altri") { S.mostra += PAGINA; dipingiTrovati(); }
    else if (az === "cat-x") {
      S.cats = S.cats.filter(k => k !== b.dataset.k); S.mostra = PAGINA;
      dipingiCatSel(); dipingiCatSug(); dipingiTrovati();
    }
    else if (az === "cat-tutte") { S.cats = []; S.mostra = PAGINA; dipingiCatSel(); dipingiCatSug(); dipingiTrovati(); }
    else if (az === "tutti") {
      const tt = trovati().filter(x => !inLista(x._k));
      const posto = MAX_RIGHE - S.bozza.righe.length;
      if (tt.length > posto) alert("Nella lista ci stanno al massimo " + MAX_RIGHE + " prodotti: ne aggiungo " + Math.max(posto, 0) + ".");
      else if (tt.length > 40 && !confirm("Aggiungere " + tt.length + " prodotti alla lista?")) return;
      for (const x of tt.slice(0, Math.max(posto, 0))) aggiungi(x);
      dipingiTrovati(); dipingiLista(); dipingiInvio();
    }
    else if (az === "a-mano") {
      if (S.bozza.righe.length >= MAX_RIGHE) { alert("Nella lista ci stanno al massimo " + MAX_RIGHE + " prodotti."); return; }
      S.bozza.righe.push({ k: "mano:" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        prodotto: "", qta: "", unita: "", nota: "", rif: null });
      listaCambiata();
      dipingiLista(); dipingiInvio();
      const ult = root.querySelector(".pv-riga:last-child input[data-campo='prodotto']");
      if (ult) ult.focus();
    }
    else if (az === "togli") {
      const rg = b.closest(".pv-riga"), r = rg && S.bozza.righe[+rg.dataset.r];
      if (r) togli(r.k);
      dipingiTrovati(); dipingiLista(); dipingiInvio();
    }
    else if (az === "svuota") {
      if (!S.bozza.righe.length || !confirm("Togliere tutti i prodotti dalla lista?")) return;
      S.bozza.righe = []; listaCambiata();
      dipingiTrovati(); dipingiLista(); dipingiInvio();
    }
    else if (az === "testo-std") {
      S.bozza.intro = null; S.bozza.chiusura = null; listaCambiata();
      el("pv-intro").value = intro(); el("pv-chiusura").value = chiusura();
      dipingiInvio();
    }
    else if (az === "ricarica") carica(true);
    else if (az === "nuovo-f") { S.form = { id: null, nome: "", whatsapp: "", email: "", note: "", errore: null }; S.msg = null; dipingiRubrica(); fuocoForm(); }
    else if (az === "modifica") {
      const f = fornDi(idF);
      if (!f) return;
      S.form = { id: f.id, nome: f.nome, whatsapp: f.whatsapp || "", email: f.email || "", note: f.note || "", errore: null };
      S.msg = null; dipingiRubrica(); fuocoForm();
    }
    else if (az === "annulla-f") { S.form = null; dipingiRubrica(); }
    else if (az === "salva-f") salvaFornitore();
    else if (az === "elimina-f") eliminaFornitore(idF);
    else if (az === "wa" || az === "mail") {
      const f = fornDi(idF);
      if (!f || !righeVere().length) return;
      const testo = messaggio(f.nome);
      if (az === "wa") { if (!numeroWa(f.whatsapp)) return; apri(linkWa(f, testo), true); }
      else { if (!f.email) return; apri(linkMail(f, testo), false); }
      registra(f, az === "wa" ? "whatsapp" : "email");
    }
    else if (az === "copia") {
      const f = fornDi(idF);
      if (!f) return;
      copia(messaggio(f.nome)).then(() => { b.textContent = "✓ Copiato"; },
        () => { b.textContent = "Copia non riuscita"; })
        .then(() => setTimeout(() => { b.textContent = "Copia testo"; }, 1800));
    }
    else if (az === "riusa") riprendi(idR);
    else if (az === "elimina-r") eliminaRichiesta(idR);
  });
}
function fuocoForm() {
  const i = document.querySelector("#pv-form input[data-ff='nome']");
  if (i) i.focus();
}

function salvaFornitore() {
  const F = S.form;
  if (!F || F.salvo) return;
  if (!F.nome.trim()) { F.errore = "Scrivi il nome del fornitore."; dipingiRubrica(); fuocoForm(); return; }
  if (!F.whatsapp.trim() && !F.email.trim()) { F.errore = "Serve almeno un recapito: un numero WhatsApp o un'e-mail."; dipingiRubrica(); return; }
  F.salvo = true; F.errore = null; dipingiRubrica();
  const corpo = { azione: "fornitore", nome: F.nome, whatsapp: F.whatsapp, email: F.email, note: F.note };
  if (F.id != null) corpo.id = F.id;
  api("POST", "", corpo).then(j => {
    const R = S.srv.dati, f = j.fornitore;
    R.fornitori = R.fornitori.filter(x => x.id !== f.id).concat([f])
      .sort((a, b) => a.nome.toLowerCase().localeCompare(b.nome.toLowerCase(), "it") || a.id - b.id);
    /* un fornitore nuovo e' quasi sempre quello a cui si sta per mandare la lista */
    if (F.id == null && S.bozza.dest.indexOf(f.id) < 0) { S.bozza.dest.push(f.id); salvaBozza(); }
    S.form = null;
    S.msg = { ok: true, testo: "✓ " + f.nome + " salvato in rubrica." };
    dipingiRubrica(); dipingiInvio();
  }).catch(e => {
    if (S.form !== F) return;
    F.salvo = false; F.errore = "Non salvato: " + (e.message || e);
    dipingiRubrica();
  });
}
function eliminaFornitore(id) {
  const f = fornDi(id);
  if (!f || !confirm("Togliere " + f.nome + " dalla rubrica? Le richieste già mandate restano nello storico.")) return;
  S.occupato["f:" + id] = true; dipingiRubrica();
  api("DELETE", "?fornitore=" + id).then(() => {
    const R = S.srv.dati;
    R.fornitori = R.fornitori.filter(x => x.id !== id);
    S.bozza.dest = S.bozza.dest.filter(x => x !== id); salvaBozza();
    S.msg = { ok: true, testo: f.nome + " tolto dalla rubrica." };
  }).catch(e => { S.msg = { ok: false, testo: "Non tolto: " + (e.message || e) }; })
    .then(() => { delete S.occupato["f:" + id]; dipingiRubrica(); dipingiInvio(); });
}
/* La spunta «inviata»: si ridisegna dalla risposta del server, non dal clic (come Accessi): una spunta
   che il database non ha sarebbe una richiesta che si crede partita e non lo e'. */
function segna(id, v) {
  const x = invioDi(id);
  if (!x || S.occupato["i:" + id]) return;
  S.occupato["i:" + id] = true; delete S.errSegna[id];
  dipingiInvio(); dipingiStorico();
  api("POST", "", { azione: "segna", invio: id, inviata: v }).then(j => { Object.assign(x, j.invio); })
    .catch(e => { S.errSegna[id] = "non salvato: " + (e.message || e); })
    .then(() => { delete S.occupato["i:" + id]; dipingiInvio(); dipingiStorico(); dipingiRubrica(); });
}
function riprendi(id) {
  const x = richDi(id);
  if (!x) return;
  if (S.bozza.righe.length && S.bozza.rid !== id
    && !confirm("Sostituire la lista di adesso con quella della richiesta n. " + id + "?")) return;
  S.bozza.righe = x.righe.map(r => ({ k: r.k || "mano:" + id + ":" + Math.random().toString(36).slice(2, 8),
    prodotto: r.prodotto || "", qta: r.qta || "", unita: r.unita || "", nota: r.nota || "", rif: r.rif || null }));
  S.bozza.intro = x.intro || null; S.bozza.chiusura = x.chiusura || null;
  /* stessa lista e stesso testo: chi la manda a un altro fornitore la aggiunge a quella richiesta */
  S.bozza.rid = x.id; S.esiti = {};
  salvaBozza();
  el("pv-intro").value = intro(); el("pv-chiusura").value = chiusura();
  dipingiTutto();
  const c = document.querySelector("#pv-root .pv-blocco");
  if (c && c.scrollIntoView) c.scrollIntoView({ behavior: "smooth", block: "start" });
}
function eliminaRichiesta(id) {
  if (!confirm("Togliere dallo storico la richiesta n. " + id + "? Si perde anche a chi è stata mandata.")) return;
  S.occupato["r:" + id] = true; dipingiStorico();
  api("DELETE", "?richiesta=" + id).then(() => {
    const R = S.srv.dati;
    R.richieste = R.richieste.filter(x => x.id !== id);
    if (S.bozza.rid === id) { S.bozza.rid = null; S.esiti = {}; salvaBozza(); }
  }).catch(e => alert("Richiesta non tolta: " + (e.message || e)))
    .then(() => { delete S.occupato["r:" + id]; dipingiStorico(); dipingiRubrica(); dipingiInvio(); });
}

/* ------------------------------------------- dalla scheda di un articolo (Articoli, D-102) */
/* «+ Preventivo» nella scheda: mette l'articolo nella lista senza lasciare Articoli. */
window.MEDUZA_PREVENTIVI = {
  rileggi: () => { if (el("pv-root") || document.querySelector("#s-preventivi .card")) carica(true); },
  puo: () => PUO,
  ha: x => inLista(chiaveArt(x)),
  /* true = aggiunto, false = c'era gia' o la lista e' piena */
  aggiungi: x => aggiungi(x),
  togli: x => togli(chiaveArt(x)),
  n: () => S.bozza.righe.length,
};
})();
