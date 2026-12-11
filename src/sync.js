/* MEDUZA — sincronia fra computer (D-224).
 *
 * Walter, 07/11: «2 persone da 2 pc diversi devono vedere sempre i dati aggiornati live anche dell'altro computer: se A modifica il
 * benchmark dei pomodori, anche B deve vederlo, subito, senza aggiornare».
 *
 * IN DIRETTA (D-281). Sul server del gestionale le modifiche arrivano da sole, appena salvate: vedi `diretta()` sotto. Il giro qui descritto resta
 * la riserva (Vercel, connessione in diretta caduta).
 *
 * IL GIRO. Ogni ~5 secondi il browser chiede a /api/sync UN numero (`v`, l'ultima riga del registro delle modifiche). Se e' lo stesso di prima:
 * niente. Se e' salito, qualcuno ha cambiato qualcosa: si rilegge /api/prezzi_base (tutte le scelte condivise: benchmark, zone, unita', pesi,
 * classi, nomi, emoji, categorie create ed eliminate, cestino, fatture e righe escluse, promemoria) e il modulo che si sta guardando
 * (ordini, centri, fatture, preventivi, food cost, fornitori). Se le scelte condivise sono davvero diverse da quelle in memoria, si
 * riapplicano e si ridisegna la pagina TENENDO LA VISTA (sezioni aperte e scroll, come dopo un cambio di periodo).
 *
 * LA MODIFICA CHE HAI FATTO TU NON FA RUMORE. Le tue scritture aggiornano gia' la tua memoria dalla risposta del server; il numero salito per
 * colpa tua e' lo stesso che il giro trova subito dopo. Per non ridisegnare a vuoto, la rilettura confronta il CONTENUTO: se identico, niente.
 *
 * DISCRETO. Mai mentre scrivi in un campo (il ridisegno ti toglierebbe il cursore), mai a pagina nascosta, mai con una scheda articolo aperta in
 * modifica; in quel caso aspetta e lo fa appena ti fermi. Dopo 2 minuti senza nemmeno un movimento del mouse o un tasto, il giro si ferma (a
 * Neon fa bene dormire la notte) e riparte al primo movimento. Un errore di rete e' muto: resta quello che si vede.
 * Nessun avviso a schermo (10/11): si aggiorna in silenzio. Con una finestra aperta (fornitore, scontrini, scheda articolo…) non si rilegge e non si
 * ridisegna niente, nemmeno i moduli: si aspetta che la si chiuda (D-230).
 *
 * Le scelte condivise sono variabili globali scritte da boot.js (BENCH_SCELTI_DB, ZONE_MAN_DB…). Qui si riscrivono con la stessa tabella di
 * boot.js e si dice all'app di ricostruire i suoi indici (MEDUZA.rileggiScelte, app.js): niente fra le due liste deve divergere.
 */
(function () {
"use strict";
const M = window.MEDUZA;
if (!M || !M.rileggiScelte) return;

const GIRO_MS = 5000;               // ogni quanto si chiede se e' cambiato qualcosa
const SPENTO_DOPO_MS = 2 * 60 * 1000;
/* le variabili globali che portano le scelte condivise: [campo della risposta di /api/prezzi_base, variabile, "lista"|"oggetto"|"bool"] */
const CAMPI = [
  ["omaggi_articolo", "OMAGGI_ARTICOLO_DB", "lista"],
  ["prezzi", "PREZZI_BASE_DB", "oggetto"], ["unita", "PREZZI_BASE_UM", "oggetto"], ["note", "PREZZI_BASE_NOTE", "oggetto"],
  ["unita_rif", "UNITA_RIF_DB", "lista"], ["zone_man", "ZONE_MAN_DB", "lista"], ["zone_voci", "ZONE_VOCI_DB", "lista"],
  ["nomi", "NOMI_DB", "lista"], ["emoji", "EMOJI_DB", "lista"], ["create", "CREATE_DB", "lista"], ["eliminate", "ELIMINATE_DB", "lista"],
  ["cestino", "CESTINO_DB", "lista"], ["unita_man", "UNITA_MAN_DB", "lista"], ["peso_man", "PESO_MAN_DB", "lista"], ["scarti", "SCARTO_DB", "lista"],
  ["classi_man", "CLASSI_MAN_DB", "lista"], ["fatt_escluse", "FATT_ESCLUSE_DB", "lista"], ["riga_escluse", "RIGA_ESCLUSE_DB", "lista"],
  ["bench_scelti", "BENCH_SCELTI_DB", "lista"], ["sottoprodotti", "SOTTOPRODOTTI_DB", "lista"], ["costi_extra", "COSTI_EXTRA_DB", "lista"], ["budget_spesa", "BUDGET_SPESA_DB", "lista"],
];
const stabile = x => JSON.stringify(x, (k, v) => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.keys(v).sort().reduce((o, c) => { o[c] = v[c]; return o; }, {}) : v));

const S = { daRicaricare: false, v: null, ultimo: Date.now(), timer: 0, inCorso: false, ripresa: false, firma: null, aspetta: false,
  es: null, diretta: false, coda: null };

/* ------------------------------------------------------------------ cosa si puo' ridisegnare adesso */
function staScrivendo() {
  const a = document.activeElement;
  return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== "checkbox" && a.type !== "radio" && a.type !== "button" && a.type !== "date");
}
/* una scheda aperta in modifica (articolo, distinta, ordine in compilazione…): il ridisegno la butterebbe via.
   ECCEZIONE, la scheda articolo (D-282): si riapre da sola coi dati nuovi dopo ogni ridisegno (D-134), con sezioni aperte e scroll al loro posto. Fino
   al 26/11 il solo fatto che fosse aperta bloccava la sincronia: il benchmark cambiato da un collega (o da un'altra finestra) non compariva nella
   pillola finche' non la si chiudeva. Ora la scheda non blocca, a meno che non ci sia qualcosa di non salvato dentro (`MEDUZA_SCHEDA_SPORCA`). */
function inModifica() {
  if (staScrivendo()) return true;
  const sporca = window.MEDUZA_SCHEDA_SPORCA ? window.MEDUZA_SCHEDA_SPORCA() : null;   // null = nessuna scheda articolo aperta
  if (sporca) return true;
  const d = document.documentElement;
  if (d.classList.contains("mdz-scheda") && sporca === null) return true;                // scheda aperta ma non e' quella dell'articolo
  if (finestraAperta() || document.querySelector("dialog.cl-dettaglio[open]")) return true; // non perdere il dettaglio durante il ridisegno
  /* Food cost (D-282): una distinta aperta ma pulita non blocca; blocca solo con qualcosa di non salvato (il modulo lo sa) */
  const fc = window.MEDUZA_FOODCOST && window.MEDUZA_FOODCOST.inModifica ? window.MEDUZA_FOODCOST.inModifica() : undefined;
  if (fc === true) return true;
  if (window.MEDUZA_SERVIZIO_UI?.inModifica()) return true;
  if (window.MEDUZA_FESTE_RICAVI?.inModifica()) return true;
  return !!document.querySelector((fc === undefined ? "#s-foodcost #fc-stato, " : "") + ".sa-ov [data-esc-form], .or-form, .or-ct-ed");
}
/* una finestra (.sa-ov) davvero visibile: quelle create a priori ma nascoste (display:none) non contano; la scheda articolo non conta (vedi sopra) */
function finestraAperta() {
  const scheda = window.MEDUZA_SCHEDA_OV ? window.MEDUZA_SCHEDA_OV() : null;
  for (const o of document.querySelectorAll(".sa-ov")) {
    if (!o.isConnected || o === scheda) continue;
    const st = window.getComputedStyle ? window.getComputedStyle(o) : o.style;
    if (st.display !== "none" && st.visibility !== "hidden") return true;
  }
  return false;
}

/* ------------------------------------------------------------------ rileggere le scelte condivise */
function leggi(url) {
  return fetch(url, { credentials: "same-origin", headers: { Accept: "application/json" } }).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    if (!r.ok) throw new Error("risposta " + r.status);
    return r.json();
  });
}
/* Confronta il contenuto: ritorna true se le scelte del server sono diverse da quelle in memoria. */
function scelteCambiate(pb) {
  for (const [campo, nome, tipo] of CAMPI) {
    const nuovo = pb[campo];
    if (tipo === "lista" ? !Array.isArray(nuovo) : !(nuovo && typeof nuovo === "object")) continue;
    const vecchio = window[nome];
    if (vecchio === undefined && (tipo === "lista" ? !nuovo.length : !Object.keys(nuovo).length)) continue;
    if (stabile(vecchio === undefined ? (tipo === "lista" ? [] : {}) : vecchio) !== stabile(nuovo)) return true;
  }
  return false;
}
function applicaScelte(pb) {
  const cestino = M.cestinoChiavi();
  for (const [campo, nome, tipo] of CAMPI) {
    const nuovo = pb[campo];
    if (tipo === "lista" ? Array.isArray(nuovo) : (nuovo && typeof nuovo === "object")) window[nome] = nuovo;
  }
  return M.rileggiScelte({ cestino });
}

/* ------------------------------------------------------------------ il giro */
function ridisegna() {
  try { if (window.MEDUZA_FOODCOST && window.MEDUZA_FOODCOST.dopoScelte) window.MEDUZA_FOODCOST.dopoScelte(); } catch (e) { /* il ridisegno parte comunque */ }
  /* tiene sezioni aperte e scroll; i moduli con dati propri si rileggono da soli (sotto) */
  (window.MEDUZA_RENDER_TIENI || window.MEDUZA_RENDER || function () {})();
}
/* Quale modulo serve a quale scheda. Si rilegge SOLO quello della pagina che si sta guardando: gli altri non li guarda nessuno, e quando ci si
   entra, `carica()` rilegge da solo se sono passati piu' di 30-60 secondi (D-225: prima erano 6 richieste a ogni modifica di un collega,
   5 sprecate). */
const MODULI = {
  ordini: [["MEDUZA_ORDINI", O => O.sincronizza && O.sincronizza(true)], ["MEDUZA_REPARTI", R => R.carica && R.carica(true)]],
  reparti: [["MEDUZA_REPARTI", R => R.carica && R.carica(true)], ["MEDUZA_ORDINI", O => O.carica && O.carica(true)]],   // gli ordini inviati in cima ai centri (D-236)
  fatture: [["MEDUZA_FATTURE", F => F.carica && F.carica(true)]],
  fornitori: [["MEDUZA_FORNITORI", F => F.carica && F.carica(true)]],
  preventivi: [["MEDUZA_PREVENTIVI", P => P.rileggi && P.rileggi()]],
  foodcost: [["MEDUZA_FOODCOST", F => F.rileggi && F.rileggi()]],
  servizio: [["MEDUZA_SERVIZIO_UI", S => S.sincronizza()]],
};
function rileggiModuli() {
  const tab = window.MEDUZA_TAB ? window.MEDUZA_TAB() : null;
  const lavori = [];
  for (const [nome, fn] of MODULI[tab] || []) {
    try { const x = window[nome] && fn(window[nome]); if (x && x.then) lavori.push(x.catch(() => {})); } catch (e) { /* un modulo che non risponde non ferma gli altri */ }
  }
  return Promise.all(lavori);
}
async function rileggi(chi, cosa) {
  let cambiato = false;
  /* D-230: mentre si scrive o c'e' una finestra aperta NIENTE si rilegge e niente si ridisegna, nemmeno i moduli (fatture, fornitori, centri…):
     il ridisegno chiudeva la finestra e riportava in cima. Si fa appena ci si ferma (S.aspetta, al giro dopo). */
  if (inModifica()) { S.aspetta = true; return false; }
  try {
    const pb = await leggi("/api/prezzi_base");
    if (scelteCambiate(pb)) {
      if (inModifica()) { S.aspetta = true; return false; }     // lo si fa appena ci si ferma
      const esito = applicaScelte(pb);
      cambiato = true;
      /* un prodotto tolto dal cestino da un altro computer: le sue righe sono state tolte dalla memoria all'avvio e non tornano da sole */
      if (esito && esito.ricarica) S.daRicaricare = true;
    }
  } catch (e) { /* senza risposta resta quello che si vede */ }
  await rileggiModuli();
  if (cambiato) ridisegna();
  return cambiato;
}
/* un nuovo stato dal server (dal flusso in diretta o dal giro): se e' diverso dall'ultimo visto, si rilegge */
async function nuovoStato(j) {
  const nuovo = j.v + "|" + (j.d || "");
  if (S.v === null) { S.v = nuovo; return; }
  if (nuovo === S.v) return;
  S.v = nuovo;
  /* niente avvisi a schermo (Walter, 10/11): la pagina si aggiorna in silenzio. Le fatture nuove dal Pi (24 MB) e un prodotto tolto dal
     cestino da un altro computer si vedono al prossimo caricamento della pagina; S.daRicaricare resta segnato per chi ne ha bisogno. */
  if (document.hidden) { S.aspetta = true; return; }        // a scheda nascosta non si rilegge: lo si fa appena torna visibile
  await rileggi(j.chi, j.cosa);
}
async function giro(forza) {
  if (S.inCorso) return;
  if (document.hidden) return;
  S.inCorso = true;
  try {
    /* qualcosa era in sospeso perche' stavi scrivendo (o la scheda era nascosta): se ora ti sei fermato, si fa */
    if (S.aspetta && !inModifica()) { S.aspetta = false; await rileggi(); }
    if (S.diretta) return;                                    // in diretta il numero arriva da solo: nessuna domanda al server
    if (!forza && Date.now() - S.ultimo > SPENTO_DOPO_MS) { S.ripresa = true; return; }   // nessuno tocca la pagina da un po': a riposo
    await nuovoStato(await leggi("/api/sync"));
  } catch (e) { /* di notte, senza rete o col server giu': si riprova al giro dopo */ }
  finally { S.inCorso = false; }
}

/* ------------------------------------------------------------------ in diretta (D-281)
   Sul server (VPS) GET /api/live e' un flusso Server-Sent Events: il database avvisa il server a ogni modifica salvata (NOTIFY), il server
   manda il nuovo numero a tutti i browser dello stesso locale. Nessuna domanda ogni 5 secondi: la modifica di un collega arriva appena e'
   salvata. Il browser tiene UNA connessione, che EventSource riapre da solo se cade; a ogni riapertura il server manda subito lo stato
   attuale, quindi un buco di rete non fa perdere niente. Su Vercel /api/live non c'e' (404): si resta al giro di /api/sync, come prima. */
function diretta() {
  if (!window.EventSource || S.es) return;
  let aperta = false;
  const es = new EventSource("/api/live");
  S.es = es;
  es.addEventListener("open", () => { aperta = true; S.diretta = true; });
  es.addEventListener("v", ev => {
    let j; try { j = JSON.parse(ev.data); } catch (e) { return; }
    S.diretta = true;
    if (S.inCorso) { S.coda = j; return; }
    S.inCorso = true;
    nuovoStato(j).catch(() => {}).finally(() => {
      S.inCorso = false;
      if (S.coda) { const q = S.coda; S.coda = null; es.dispatchEvent(new MessageEvent("v", { data: JSON.stringify(q) })); }
    });
  });
  /* il server chiude il flusso a chi non e' piu' autorizzato: /api/sync dice se la sessione e' scaduta (e rimanda al login) */
  es.addEventListener("fine", () => { es.close(); S.es = null; S.diretta = false; giro(true); });
  es.addEventListener("error", () => {
    if (es.readyState !== 2) { S.diretta = false; return; }   // si sta riconnettendo da solo: intanto il giro fa da riserva
    S.es = null; S.diretta = false;
    if (!aperta) return;                                      // mai aperta (Vercel, 404): si resta al giro
    setTimeout(diretta, 5000);                                // chiusa dal server (riavvio): si riapre
    giro(true);
  });
}

/* ------------------------------------------------------------------ avvio */
function movimento() {
  S.ultimo = Date.now();
  if (S.ripresa) { S.ripresa = false; giro(true); }
}
function avvia() {
  if (S.timer) return;
  /* il giro parte dopo il boot, quando il resto si e' calmato; il primo giro serve solo a sapere da dove si parte */
  setTimeout(() => { diretta(); giro(true); }, 1500);
  S.timer = setInterval(() => giro(false), GIRO_MS);   // in diretta non chiede niente al server: svolge solo cio' che era in sospeso
  for (const ev of ["mousemove", "keydown", "click", "touchstart", "scroll"]) window.addEventListener(ev, movimento, { passive: true, capture: true });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { S.ultimo = Date.now(); giro(true); } });
  window.addEventListener("focus", () => giro(true));
}
window.MEDUZA_SYNC = { giro, rileggi, avvia, diretta, _stato: S, _scelteCambiate: scelteCambiate, _applica: applicaScelte, GIRO_MS };
avvia();
})();
