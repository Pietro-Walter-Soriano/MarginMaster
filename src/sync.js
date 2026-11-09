/* MEDUZA — sincronia fra computer (D-224).
 *
 * Walter, 07/11: «2 persone da 2 pc diversi devono vedere sempre i dati aggiornati live anche dell'altro computer: se A modifica il
 * benchmark dei pomodori, anche B deve vederlo, subito, senza aggiornare».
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
 * Un avviso piccolo in basso a destra dice «Mario ha aggiornato i dati» quando cambia qualcosa per mano d'altri.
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
  ["prezzi", "PREZZI_BASE_DB", "oggetto"], ["unita", "PREZZI_BASE_UM", "oggetto"], ["note", "PREZZI_BASE_NOTE", "oggetto"],
  ["unita_rif", "UNITA_RIF_DB", "lista"], ["zone_man", "ZONE_MAN_DB", "lista"], ["zone_voci", "ZONE_VOCI_DB", "lista"],
  ["nomi", "NOMI_DB", "lista"], ["emoji", "EMOJI_DB", "lista"], ["create", "CREATE_DB", "lista"], ["eliminate", "ELIMINATE_DB", "lista"],
  ["cestino", "CESTINO_DB", "lista"], ["unita_man", "UNITA_MAN_DB", "lista"], ["peso_man", "PESO_MAN_DB", "lista"], ["scarti", "SCARTO_DB", "lista"],
  ["classi_man", "CLASSI_MAN_DB", "lista"], ["fatt_escluse", "FATT_ESCLUSE_DB", "lista"], ["riga_escluse", "RIGA_ESCLUSE_DB", "lista"],
  ["bench_scelti", "BENCH_SCELTI_DB", "lista"],
];
const stabile = x => JSON.stringify(x, (k, v) => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.keys(v).sort().reduce((o, c) => { o[c] = v[c]; return o; }, {}) : v));

const S = { daRicaricare: false, v: null, ultimo: Date.now(), timer: 0, inCorso: false, ripresa: false, firma: null, avviso: null, tAvviso: 0, aspetta: false };

/* ------------------------------------------------------------------ cosa si puo' ridisegnare adesso */
function staScrivendo() {
  const a = document.activeElement;
  return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== "checkbox" && a.type !== "radio" && a.type !== "button" && a.type !== "date");
}
/* una scheda aperta in modifica (articolo, distinta, ordine in compilazione…): il ridisegno la butterebbe via */
function inModifica() {
  if (staScrivendo()) return true;
  const d = document.documentElement;
  if (d.classList.contains("mdz-scheda")) return true;       // la scheda articolo e' aperta sopra la pagina
  return !!document.querySelector("#s-foodcost .fc-ed:not([hidden]), .sa-ov [data-esc-form], .or-form, .or-ct-ed");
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
  /* tiene sezioni aperte e scroll; i moduli con dati propri si rileggono da soli (sotto) */
  (window.MEDUZA_RENDER_TIENI || window.MEDUZA_RENDER || function () {})();
}
/* Quale modulo serve a quale scheda. Si rilegge SOLO quello della pagina che si sta guardando: gli altri non li guarda nessuno, e quando ci si
   entra, `carica()` rilegge da solo se sono passati piu' di 30-60 secondi (D-225: prima erano 6 richieste a ogni modifica di un collega,
   5 sprecate). */
const MODULI = {
  ordini: [["MEDUZA_ORDINI", O => O.sincronizza && O.sincronizza(true)], ["MEDUZA_REPARTI", R => R.carica && R.carica(true)]],
  reparti: [["MEDUZA_REPARTI", R => R.carica && R.carica(true)]],
  fatture: [["MEDUZA_FATTURE", F => F.carica && F.carica(true)]],
  fornitori: [["MEDUZA_FORNITORI", F => F.carica && F.carica(true)]],
  preventivi: [["MEDUZA_PREVENTIVI", P => P.rileggi && P.rileggi()]],
  foodcost: [["MEDUZA_FOODCOST", F => F.rileggi && F.rileggi()]],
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
async function giro(forza) {
  if (S.inCorso) return;
  if (document.hidden) return;
  if (!forza && Date.now() - S.ultimo > SPENTO_DOPO_MS) { S.ripresa = true; return; }   // nessuno tocca la pagina da un po': a riposo
  S.inCorso = true;
  try {
    /* qualcosa era in sospeso perche' stavi scrivendo: se ora ti sei fermato, si fa */
    if (S.aspetta && !inModifica()) { S.aspetta = false; await rileggi(); }
    const j = await leggi("/api/sync");
    const nuovo = j.v + "|" + (j.d || "");
    if (S.v === null) { S.v = nuovo; return; }
    if (nuovo === S.v) return;
    const dalle = S.v;
    S.v = nuovo;
    const cambiato = await rileggi(j.chi, j.cosa);
    /* le fatture nuove (il Pi ha rigenerato i dati) non si riapplicano da qui: pesano 24 MB. Si dice e basta. */
    const fatture = (dalle.split("|")[1] || "") !== (j.d || "") && dalle.split("|")[1] !== undefined && j.d;
    if (S.daRicaricare) avvisa((j.chi || "Un collega") + " ha ripristinato un prodotto dal cestino.", "Aggiorna la pagina per rivederlo", true);
    else if (fatture) avvisa("Ci sono fatture nuove.", "Aggiorna la pagina per vederle", true);
    else if (cambiato || j.chi) avvisa(j.chi && j.chi !== (window.MEDUZA_SESSIONE || {}).utente ? j.chi + " ha aggiornato i dati" : "Dati aggiornati", j.cosa, false);
  } catch (e) { /* di notte, senza rete o col server giu': si riprova al giro dopo */ }
  finally { S.inCorso = false; }
}

/* ------------------------------------------------------------------ l'avviso discreto */
function avvisa(testo, sotto, aggiorna) {
  if (!document.body) return;
  let b = S.avviso;
  if (!b || !b.isConnected) {
    b = S.avviso = document.createElement("div");
    b.className = "sy-avviso"; b.setAttribute("role", "status"); b.setAttribute("aria-live", "polite");
    document.body.appendChild(b);
  }
  b.innerHTML = "<span class='sy-pt' aria-hidden='true'></span><span class='sy-t'><b></b><small></small></span>" + (aggiorna ? "<button type='button' class='sy-b'>Aggiorna</button>" : "");
  b.querySelector("b").textContent = testo;
  b.querySelector("small").textContent = sotto || "";
  const bt = b.querySelector(".sy-b");
  if (bt) bt.onclick = () => location.reload();
  b.classList.add("on");
  clearTimeout(S.tAvviso);
  if (!aggiorna) S.tAvviso = setTimeout(() => b.classList.remove("on"), 4500);
}

/* ------------------------------------------------------------------ avvio */
function movimento() {
  S.ultimo = Date.now();
  if (S.ripresa) { S.ripresa = false; giro(true); }
}
function avvia() {
  if (S.timer) return;
  /* il giro parte dopo il boot, quando il resto si e' calmato; il primo giro serve solo a sapere da dove si parte */
  setTimeout(() => giro(true), 1500);
  S.timer = setInterval(() => giro(false), GIRO_MS);
  for (const ev of ["mousemove", "keydown", "click", "touchstart", "scroll"]) window.addEventListener(ev, movimento, { passive: true, capture: true });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { S.ultimo = Date.now(); giro(true); } });
  window.addEventListener("focus", () => giro(true));
}
window.MEDUZA_SYNC = { giro, rileggi, avvia, _stato: S, _scelteCambiate: scelteCambiate, _applica: applicaScelte, GIRO_MS };
avvia();
})();
