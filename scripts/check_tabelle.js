/* MEDUZA — leggibilita' delle tabelle, con misura sul DOM vero.
 *
 * Nasce da una segnalazione di Walter: "la tabella Alert e' poco chiara da leggere,
 * soprattutto lato mobile". Il rischio di una modifica cosi' e' fare un lavoro che sembra
 * fatto perche' su desktop non si nota niente. Qui si asserisce cio' che rende la tabella
 * leggibile su telefono, non l'estetica:
 *   1. ogni cella porta l'etichetta della sua colonna (`data-lab`), perche' sotto i 640px
 *      l'intestazione e' nascosta e senza etichetta il numero perde il nome;
 *   2. le etichette sono TESTO, non markup (`<span class='mod'>` finirebbe a schermo);
 *   3. `data-lab` e' allineato all'ordine reale delle colonne, riga per riga;
 *   4. nessun dato e' stato perso nel riordino (il conteggio righe regge);
 *   5. il CSS che serve esiste davvero nel guscio: la classe `rsp`, il `::before` con
 *      `attr(data-lab)`, il gutter orizzontale nelle celle.
 * Il punto 5 esiste perche' i punti 1-4 possono essere verdi con il CSS mancante: sarebbe
 * di nuovo un test verde che non protegge niente (la lezione di check_ingest del 15/09). */
"use strict";
const fs = require("fs"), path = require("path");
const { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");

let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

/* payload reale: lo stesso che serve la produzione */
const { execFileSync } = require("child_process");
const cache = path.join(ROOT, "tmp", "payload_test.json");
let DATA;
if (fs.existsSync(cache)) DATA = JSON.parse(fs.readFileSync(cache, "utf8"));
else {
  /* il payload vero esiste solo sul Pi (dist/meduza-reale.html, dati reali fuori da git): su un'altra macchina si prova sul sintetico di seed.py,
     le stesse viste con dati inventati. Le asserzioni sono sulla struttura delle tabelle, non sui valori. */
  const reale = path.join(ROOT, "dist", "meduza-reale.html");
  const html = fs.readFileSync(fs.existsSync(reale) ? reale : path.join(ROOT, "dist", "meduza-cruscotto.html"), "utf8");
  DATA = JSON.parse(html.match(/DATA\s*=\s*(\{[\s\S]*?\});\s*\n/)[1]);
}

const guscio = fs.readFileSync(path.join(ROOT, "src", "cruscotto.html"), "utf8");
const bundle = require("./bundle.js").appJs(ROOT);   // stesso elenco e stesso ordine del sito (scripts/bundle.js)

const dom = new JSDOM(guscio.replace(/<script[\s\S]*?<\/script>/g, ""),
  { runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
w.HTMLCanvasElement.prototype.getContext = () => ({
  scale() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {},
  fillText() {}, createLinearGradient: () => ({ addColorStop() {} }), fillRect() {},
  closePath() {}, save() {}, restore() {}, translate() {}, rotate() {},
  measureText: () => ({ width: 10 }), setLineDash() {},
});
/* JSDOM non ha fetch: le schede che parlano con le API (HACCP, Fatture, Food cost...) cadevano e
   interrompevano il disegno. Un 404 pulito le fa mostrare lo stato vuoto, come senza rete. */
w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }), text: () => Promise.resolve("") });
w.eval("var DATA=" + JSON.stringify(DATA) + ";");
w.eval(bundle);
const D = w.document;

/* ---- 5. il CSS che rende vera la resa mobile (prima di tutto: se manca, il resto e' vacuo)
 * La soglia si LEGGE, non si scrive nel test. Prima era `@media\(max-width:640px\)[\s\S]*`
 * ancorata a 640: spostata la soglia a 860 l'asserzione restava verde perche' `[\s\S]*`
 * scavalcava un ALTRO blocco @media 640px (quello del selettore di periodo) e arrivava
 * comunque a `table.rsp{display:block}`. Verde, e non guardava piu' la regola giusta:
 * la stessa trappola di check_ingest del 15/09, in versione CSS. */
const mS = guscio.match(/@media\(max-width:(\d+)px\)\{\s*\n\s*table\.rsp\{display:block\}/);
ok(!!mS, "il guscio ha la regola @media che trasforma le tabelle in schedine"
  + (mS ? " (soglia " + mS[1] + "px)" : ""));
ok(mS && Number(mS[1]) >= 860,
  "la soglia deve coprire il telefono in ORIZZONTALE e il tablet piccolo: a 700px una tabella"
  + " da 12 colonne misura ancora ~2900px (soglia attuale: " + (mS ? mS[1] : "?") + "px)");
ok(/table\.rsp td::before\{content:attr\(data-lab\)/.test(guscio),
  "il CSS stampa l'etichetta della colonna dall'attributo data-lab");
ok(/table\.rsp thead\{display:none\}/.test(guscio),
  "su mobile l'intestazione va nascosta: le etichette stanno nelle celle");
const tdRule = (guscio.match(/^td\{padding:([^;]+);/m) || [])[1] || "";
ok(/\d+px\s+\d+px/.test(tdRule) && !/^\s*\d+px\s+0\s*$/.test(tdRule),
  "le celle hanno respiro ORIZZONTALE (padding attuale: \"" + tdRule + "\"): era `8px 0` e i numeri si toccavano");
/* La colonna che NON va a capo e' cio' che gonfiava la tabella a 2896px: il testo lungo di
 * una sola colonna trascina fuori schermo tutte le altre. Si asserisce il limite, non lo stile.
 * Le proprieta' si cercano UNA PER UNA dentro la regola: l'asserzione era ancorata alla riga
 * esatta `{white-space:normal;min-width:170px;max-width:340px}` ed e' diventata rossa appena si
 * e' aggiunta una quarta proprieta' alla stessa regola — un rosso che non segnalava nessun
 * difetto, cioe' l'equivalente in negativo del test verde vacuo. */
const rTd1 = (guscio.match(/^td:first-child\{([^}]*)\}/m) || [])[1] || "";
ok(/white-space:normal/.test(rTd1) && /min-width:\d+px/.test(rTd1) && /max-width:\d+px/.test(rTd1),
  "la prima colonna va a capo ed e' limitata in larghezza su OGNI tabella, non solo su .tal"
  + " (regola attuale: \"" + rTd1 + "\")");
/* E deve andare a capo anche DENTRO una parola. `max-width` limita il box, non il contenuto:
 * misurato a 390px, `DHGDGE8Z,DHGFFDGQ,DHGFGJ3C,DHGFHAXL,` (36 caratteri senza spazi) misurava
 * 351px in una cella da 286 e faceva scorrere di lato la pagina intera. `break-word` non
 * basta: rompe fra le parole, e qui di parole ce n'e' una sola. */
ok(/overflow-wrap:anywhere/.test(rTd1),
  "la prima colonna deve spezzare anche una stringa senza spazi (codici, idSdi, IBAN):"
  + " senza `overflow-wrap:anywhere` una cella sfora e trascina fuori tutta la pagina");
ok(/position:sticky;left:0/.test(guscio),
  "la prima colonna e' adesiva dove resta scorrimento laterale: scorrendo non si perde il nome del prodotto");

/* ---- 1-3. le celle sono etichettate, su ogni vista attiva */
const schede = [...D.querySelectorAll("#nav button:not([disabled])")];
let tabelle = 0, celle = 0, senzaLab = 0, conMarkup = 0, disallineate = 0;
const senzaRsp = [];   /* si accumula e si asserisce UNA volta: 75 righe di "ok" sono rumore,
                          e col messaggio al negativo un verde si legge come un errore. */
for (const b of schede) {
  b.click();
  for (const t of D.querySelectorAll("section.on table")) {
    tabelle++;
    if (!t.classList.contains("rsp")) senzaRsp.push(b.textContent.trim());
    const head = [...t.querySelectorAll("thead th")].map(h => h.textContent.replace(/\s+/g, " ").trim());
    for (const tr of t.querySelectorAll("tbody tr")) {
      const tds = [...tr.children];
      if (tds.length === 1 && tds[0].hasAttribute("colspan")) continue;   // "Nessun dato"
      tds.forEach((td, i) => {
        celle++;
        const lab = td.getAttribute("data-lab");
        if (lab == null) senzaLab++;
        else {
          if (/[<>]/.test(lab)) conMarkup++;
          if (head[i] != null && lab && head[i].indexOf(lab) !== 0 && lab !== head[i]) disallineate++;
        }
      });
    }
  }
}
console.log("     " + tabelle + " tabelle, " + celle + " celle esaminate su " + schede.length + " sezioni attive");
ok(tabelle >= 8, "attese piu' tabelle nelle sezioni attive (trovate " + tabelle + ")");
ok(senzaRsp.length === 0, "tutte le " + tabelle + " tabelle hanno la classe rsp (si rendono a schedine su telefono)"
  + (senzaRsp.length ? " — mancante in: " + [...new Set(senzaRsp)].join(", ") : ""));
ok(senzaLab === 0, "ogni cella deve portare data-lab: senza, su mobile il numero perde il nome (mancanti " + senzaLab + ")");
ok(conMarkup === 0, "le etichette devono essere testo puro, non markup (con tag: " + conMarkup + ")");
ok(disallineate === 0, "data-lab deve seguire l'ordine reale delle colonne (disallineate " + disallineate + ")");

/* ---- 4. nessun dato perso: la sezione Alert continua a mostrare tutto */
const bAlert = schede.find(x => /Alert/i.test(x.textContent));
bAlert.click();
/* D-048: la vista si apre su ATTIVI, che sono un SOTTOINSIEME dichiarato (128 su 400).
   Contare le righe col filtro di default e pretendere il totale del payload significa
   asserire che il filtro non esista: il test diventerebbe rosso per il motivo sbagliato, e
   la reazione naturale sarebbe togliere il filtro invece di correggere il test.
   L'asserzione giusta e' che NESSUNA riga sia irraggiungibile: si porta il filtro su
   "Tutti" e si conta la'. Il filtro va ESERCITATO dal test, non aggirato: se il bottone
   sparisse o smettesse di ridipingere, questa riga se ne accorge. */
const segAtt = D.querySelector("#al-att");
ok(!!segAtt, "Alert: manca il filtro Attivi/Non piu' attivi (D-048)");
const bTutti = segAtt && [...segAtt.querySelectorAll("button")].find(b => b.dataset.a === "tutti");
ok(!!bTutti, "Alert: il filtro deve avere la scheda 'Tutti', altrimenti una parte dei dati non e' raggiungibile");
if (bTutti) bTutti.click();
/* D-116: «Tutte le variazioni di prezzo» si carica all'apertura e disegna le prime 150 righe; il
   resto sta dietro «Mostra tutti». Il test apre la sezione e clicca, come farebbe una persona, poi
   chiede che le righe a schermo siano quante la sezione dichiara («N prodotti nel periodo»). */
const sezVar = D.querySelector("#al-var");
ok(!!sezVar, "Alert: manca la sezione «Tutte le variazioni di prezzo»");
if (sezVar) { sezVar.open = true; if (sezVar._carica) sezVar._carica(); }
const bPiu = sezVar && sezVar.querySelector("button[data-lunga-tutti]");
if (bPiu && /Mostra tutti/.test(bPiu.textContent)) bPiu.click();
/* dall'1/11 la sezione ha prima la tabella «Per gruppo»: le righe dei PRODOTTI sono quelle con la chiave di ricerca (data-fq) */
const righe = sezVar ? sezVar.querySelectorAll("tbody tr[data-fq]").length : 0;
const dichiarate = sezVar ? Number(((sezVar.querySelector(":scope > summary .sez-m") || {}).textContent || "").replace(/\./g, "").match(/^\s*(\d+)/)?.[1]) : NaN;
const nAlert = (DATA.alert_prezzi || []).length;
ok(righe > 0 && righe === dichiarate, "Alert: " + righe + " righe a schermo (Mostra tutti) per " + dichiarate
  + " prodotti dichiarati dalla sezione (payload: " + nAlert + " variazioni, il periodo ne sceglie una parte): nessuna persa");
/* e le due schede devono sommare al totale: una riga ne' attiva ne' dismessa resterebbe
   invisibile in entrambe, che e' il modo silenzioso di perdere dati. */
const MA = DATA.alert_meta || {};
/* il conteggio lo scrive il payload vero (build_reale.js); quello sintetico di seed.py non lo ha: senza, non c'e' niente da sommare */
if (MA.attivi_n != null && MA.dismessi_n != null)
  ok(MA.attivi_n + MA.dismessi_n === nAlert,
    "Alert: attivi (" + MA.attivi_n + ") + non piu' attivi (" + MA.dismessi_n + ") devono fare "
    + nAlert + ": una riga fuori da entrambe le schede e' invisibile");
else console.log("salto: il payload sintetico non dichiara attivi_n / dismessi_n (si controlla sul Pi, col payload vero)");
const primaCella = D.querySelector("#al-var tbody tr td");
ok(primaCella && primaCella.textContent.trim().length > 0,
  "la prima colonna (nome prodotto) non puo' essere vuota: e' il titolo della schedina su mobile");
ok(!/NaN|undefined|Invalid Date/.test(D.querySelector("section.on").textContent),
  "nessun NaN/undefined/Invalid Date nella sezione Alert");

console.log(ko ? "\nTABELLE KO — " + ko + "/" + n : "\nTABELLE OK — " + n + " asserzioni");
process.exit(ko ? 1 : 0);
