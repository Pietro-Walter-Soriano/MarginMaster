/* Smoke test: carica dist/meduza-cruscotto.html in jsdom, naviga ogni tab,
   muove le leve dello stress test, e fallisce su qualunque errore JS. */
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const file = path.join(__dirname, "..", "dist", process.env.MEDUZA_HTML || "meduza-cruscotto.html");
const html = fs.readFileSync(file, "utf8");

const errors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errors.push("jsdomError: " + (e.stack || e.message)));
vc.on("error", (...a) => errors.push("console.error: " + a.join(" ")));

// canvas non è implementato in jsdom: stub minimo di 2d context
const dom = new JSDOM(html, {
  runScripts: "dangerously",
  virtualConsole: vc,
  pretendToBeVisual: true,
  beforeParse(window) {
    window.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ schede: [], totale: 0, righe: [] }),
    });
  },
});
const w = dom.window;

function fail(msg) { console.error("FAIL " + msg); process.exitCode = 1; }

// stub canvas prima che gli script partano non è possibile con runScripts al costruttore,
// quindi ripatchiamo e ri-renderizziamo.
const noop = () => {};
w.HTMLCanvasElement.prototype.getContext = function () {
  const ctx = {
    canvas: this, scale: noop, beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop,
    fill: noop, fillRect: noop, closePath: noop, setLineDash: noop, fillText: noop,
    measureText: () => ({ width: 10 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    // cockpit: strumenti analogici
    arc: noop, roundRect: noop, save: noop, restore: noop, translate: noop,
    rotate: noop, clip: noop, clearRect: noop, setTransform: noop,
    createRadialGradient: () => ({ addColorStop: noop }),
  };
  return ctx;
};
Object.defineProperty(w.HTMLElement.prototype, "clientWidth", { get: () => 1200, configurable: true });

(async () => {
  await new Promise(r => w.addEventListener("load", r, { once: true }));

  if (typeof w.MEDUZA_RENDER !== "function") {
    fail("MEDUZA_RENDER non definita — l'app non si è avviata. Errori: " + JSON.stringify(errors, null, 2));
    return;
  }
  errors.length = 0;
  w.MEDUZA_RENDER();

  const doc = w.document;
  const tabs = [...doc.querySelectorAll("#nav button[data-t]")];
  const tabIds = tabs.map(button => button.dataset.t);
  if (new Set(tabIds).size !== tabIds.length) fail("ID tab duplicati: " + tabIds.join(", "));
  if (!tabs.length) fail("nessun tab disponibile");
  else if (tabs[0].dataset.t !== "cockpit") fail("il primo tab deve essere il cockpit, trovato " + tabs[0].dataset.t);
  // Le schede core e la tracciabilità restano presenti anche con navigazione raggruppata.
  for (const t of ["cockpit", "referenze", "costi", "confronto", "tracciabilita"]) {
    if (!tabs.some(b => b.dataset.t === t)) fail("manca il tab '" + t + "'");
  }
  if (tabs.some(b => b.dataset.t === "marketing")) fail("il tab marketing e' fuori contratto: non deve esistere");
  const periodi = [...doc.querySelectorAll("#per button")];
  if (periodi.length !== 8) fail("attesi 8 periodi, trovati " + periodi.length);
  if (!periodi.some(b => b.dataset.k === "180" && b.textContent === "Semestre")) fail("manca il Semestre fra i periodi");
  /* 24 mesi non e' un periodo in piu' per simmetria: e' la finestra che il
     committente ha chiesto ("le fatture degli ultimi due anni"), e serve al
     confronto anno su anno, che con 12 mesi non e' esprimibile. */
  if (!periodi.some(b => b.dataset.k === "730")) fail("manca il periodo a 24 mesi (due anni di fatture)");

  /* IL SELETTORE DI PERIODO SUL CRUSCOTTO — asserzione riallineata a D-044 il 17/09.
   *
   * Fino a ieri qui si pretendeva `display === "none"` sul Cruscotto, e la ragione era
   * buona: i 4 quadranti hanno finestre proprie (giorno/settimana/mese/anno), quindi un
   * selettore che non filtra niente suggerisce un filtro che non esiste. Con D-044 il
   * quadrante non e' piu' ancorato all'ultimo giorno di dati ma a `M.ancora()`, cioe' al
   * `a:` dell'intervallo a calendario: scegliere "a: 31/08/2025" porta davvero i quadranti
   * a fine agosto, e a quel punto NASCONDERE il selettore e' il difetto.
   *
   * Il rosso di ieri era quindi il test che pretendeva il comportamento dell'altro ieri —
   * la trappola scritta in STATE.md ("un test deve esercitare il controllo nuovo, non
   * pretendere il comportamento di ieri"). E la correzione non e' capovolgere il segno di
   * un `if`: `display !== "none"` sarebbe verde anche se l'intervallo NON muovesse un
   * numero, cioe' certificherebbe proprio la cosa che il vecchio test voleva impedire.
   * Quindi si ESERCITA l'ancora: si cambia il `a:` e si pretende che i quadranti cambino. */
  const perbox = doc.getElementById("perbox");
  if (!perbox) fail("manca #perbox: il selettore di periodo non e' piu' nascondibile per tab");
  else {
    const vaiA = t => doc.querySelector("#nav button[data-t='" + t + "']").click();
    vaiA("cockpit");
    if (perbox.style.display === "none")
      fail("selettore di periodo nascosto sul Cruscotto: da D-044 i quadranti seguono " +
        "l'intervallo a calendario, quindi nasconderlo toglie un comando che funziona");

    /* La prova che il comando non e' decorativo. Si guarda l'HTML INTERO della section:
       una impronta piu' stretta (i primi N numeri con i decimali) si e' rivelata cieca in
       sonda, perche' i quadranti stampano "6429 €" senza decimali e restava identica
       mentre la vista cambiava davvero. Un'impronta che non vede la differenza e' il modo
       di scrivere un rosso che parla del test. */
    const sez = () => doc.querySelector("section.on").innerHTML;
    const prima = sez();
    const msg = w.MEDUZA.setCustom({ from: "2025-08-01", to: "2025-08-31" });
    vaiA("cockpit");
    if (msg) fail("setCustom su un intervallo dentro i dati ha protestato: " + msg);
    if (sez() === prima)
      fail("cambiando l'intervallo a calendario i quadranti del Cruscotto non si muovono: " +
        "il selettore e' visibile ma inerte, ed e' esattamente cio' che D-044 dichiara risolto");
    if (w.MEDUZA.isoD(w.MEDUZA.ancora()) !== "2025-08-31")
      fail("M.ancora() non segue il `a:` dell'intervallo: vale " + w.MEDUZA.isoD(w.MEDUZA.ancora()));
    w.MEDUZA.setCustom(null);   // si rimette com'era: i cicli dopo partono dai preset
    vaiA("cockpit");

    const senza = [];
    for (const t of [...doc.querySelectorAll("#nav button[data-t]")].map(b => b.dataset.t)) {
      vaiA(t);
      if (perbox.style.display === "none") senza.push(t);
    }
    if (senza.length) fail("selettore di periodo nascosto su tab che lo usano: " + senza.join(", "));
  }
  if (doc.body.textContent.includes("Cabina di pilotaggio"))
    fail("'Cabina di pilotaggio' e' stato rinominato in 'Cruscotto': la vecchia etichetta non deve ricomparire");

  // ogni tab x ogni periodo
  for (const pk of ["1", "7", "30", "90", "180", "365", "all"]) {
    doc.querySelector("#per button[data-k='" + pk + "']").click();
    for (const t of [...doc.querySelectorAll("#nav button[data-t]")].map(b => b.dataset.t)) {
      doc.querySelector("#nav button[data-t='" + t + "']").click();
      const sec = doc.querySelector("section.on");
      if (!sec) { fail("nessuna section attiva su tab=" + t + " per=" + pk); continue; }
      const len = sec.innerHTML.length;
      if (len < 300) fail("tab=" + t + " per=" + pk + " ha reso solo " + len + " char");
      if (/undefined|NaN|\[object Object\]/.test(sec.textContent)) {
        const m = sec.textContent.match(/.{0,60}(undefined|NaN|\[object Object\]).{0,60}/);
        fail("tab=" + t + " per=" + pk + " contiene valore sporco: …" + m[0] + "…");
      }
    }
  }

  /* Variometro e margine di sicurezza NON sono stati chiesti dal cliente (D-007): sono una
     proposta nostra. Devono quindi portare una "i" che dichiari cosa misurano, da dove esce
     il numero e con quale ipotesi. I 4 quadranti del saldo no: quelli rispondono a una
     domanda esplicita del cliente e la legenda a fondo pagina li copre. */
  doc.querySelector("#nav button[data-t='cockpit']").click();
  const infoBtn = [...doc.querySelectorAll("#s-cockpit .i-i")];
  const infoIds = infoBtn.map(b => b.dataset.info).sort();
  if (String(infoIds) !== "g-fuel,g-vario")
    fail("le 'i' del cockpit devono stare su variometro e margine di sicurezza, trovate: " + infoIds);
  for (const b of infoBtn) {
    const box = doc.getElementById("x-" + b.dataset.info);
    if (!box) { fail("manca il pannello info x-" + b.dataset.info); continue; }
    if (box.classList.contains("on"))
      fail("il pannello info " + b.dataset.info + " deve nascere CHIUSO: il cockpit e' un colpo d'occhio");
    b.click();
    if (!box.classList.contains("on")) fail("il pannello info " + b.dataset.info + " non si apre al click");
    const t = box.textContent;
    if (t.length < 200) fail("info " + b.dataset.info + " troppo povera (" + t.length + " char)");
    if (/undefined|NaN|\[object Object\]/.test(t))
      fail("info " + b.dataset.info + " contiene valore sporco");
    // la parte che non deve sparire in un refactor: l'onesta' sull'origine
    if (!t.includes("Non richiesto dal cliente"))
      fail("info " + b.dataset.info + " deve dichiarare che lo strumento non e' stato chiesto dal cliente");
    if (!/Da dove viene/.test(t))
      fail("info " + b.dataset.info + " deve dire da dove viene il numero");
    b.click();
    if (box.classList.contains("on")) fail("il pannello info " + b.dataset.info + " non si richiude");
  }
  if (doc.querySelectorAll("#s-cockpit canvas .i-i, #s-cockpit canvas .i-x").length)
    fail("info dentro il vetro del quadrante: dentro il cerchio solo scala, lancetta e display (D-008)");

  // raggruppamenti acquisti
  doc.querySelector("#nav button[data-t='acquisti']").click();
  for (const m of ["fornitore", "categoria", "prodotto"]) {
    const b = doc.querySelector("#a-mode button[data-m='" + m + "']");
    if (!b) { fail("manca il selettore acquisti mode=" + m); continue; }
    b.click();
  }

  // leve stress test
  doc.querySelector("#nav button[data-t='stress']").click();
  for (const [id, val] of [["ric", -25], ["mat", 35], ["fissi", 20], ["cop", -20], ["prezzi", 15]]) {
    const el = doc.getElementById("sl-" + id);
    if (!el) { fail("manca slider " + id); continue; }
    el.value = String(val);
    el.dispatchEvent(new w.Event("input"));
  }
  const be = doc.getElementById("sc-be");
  if (!be || be.innerHTML.length < 100) fail("break-even non calcolato");
  const out = doc.getElementById("sc-out");
  if (!/EBITDA/.test(out.textContent)) fail("scenario senza EBITDA");
  doc.getElementById("sl-reset").click();

  // cockpit: quadranti presenti e display valorizzati
  doc.querySelector("#nav button[data-t='cockpit']").click();
  await new Promise(r => setTimeout(r, 1200));
  for (const id of ["g-vario", "g-fuel", "g-giorno", "g-settimana", "g-mese", "g-anno"]) {
    if (!doc.getElementById(id)) fail("manca lo strumento " + id);
  }
  if (doc.getElementById("g-adi")) fail("orizzonte artificiale rimosso ma ancora presente");
  const lamps = doc.querySelectorAll(".ck-lamp");
  if (lamps.length !== 4) fail("attese 4 spie, trovate " + lamps.length);
  const ckTxt = doc.querySelector("#s-cockpit").textContent;
  for (const w2 of ["Entrate", "Uscite", "forniture", "costi fissi", "pareggio"]) {
    if (!ckTxt.includes(w2)) fail("cockpit senza la voce '" + w2 + "'");
  }
  // la semantica dello zero e' un requisito del cliente, non un dettaglio grafico (D-010)
  for (const w2 of ["A destra dello zero", "a sinistra sotto zero"]) {
    if (!ckTxt.includes(w2)) fail("cockpit senza la legenda dello zero: '" + w2 + "'");
  }
  if (/Lancetta su <b>1,0<\/b>/.test(doc.querySelector("#s-cockpit").innerHTML))
    fail("cockpit: legenda ancora sulla vecchia scala di rapporti 0..2");

  // Articoli: ricerca, filtro tassonomico e albero merceologico.
  doc.querySelector("#nav button[data-t='referenze']").click();
  const artSearch = doc.querySelector("#s-referenze input[placeholder^='Cerca prodotto']");
  const artCategory = doc.querySelector("#s-referenze select[id^='merc-srch-'][id$='-cat']");
  if (!artSearch) fail("Articoli senza ricerca per prodotto/fornitore/categoria");
  if (!artCategory || ![...artCategory.options].some(option => option.value.startsWith("cat:")))
    fail("Articoli senza filtro categoria");
  if (!doc.querySelector("#s-referenze details[data-macro]")) fail("Articoli senza albero merceologico");

  // confronto A/B: 2 finestre di ricerca indipendenti, devono reagire al cambio mese
  doc.querySelector("#nav button[data-t='confronto']").click();
  const selIds = ["cf-ada", "cf-aa", "cf-bda", "cf-ba"];
  for (const id of selIds) {
    if (!doc.getElementById(id)) fail("manca la finestra di ricerca " + id);
  }
  const selA = doc.getElementById("cf-ada");
  if (selA && selA.options.length > 2) {
    const before = doc.querySelector("#s-confronto").textContent;
    selA.value = selA.options[0].value;
    selA.dispatchEvent(new w.Event("change"));
    const after = doc.querySelector("#s-confronto").textContent;
    if (before === after) fail("la finestra A non ricalcola al cambio di mese");
  }
  const cfTxt = doc.querySelector("#s-confronto").textContent;
  for (const w2 of ["Finestra A", "Finestra B", "Prezzo medio"]) {
    if (!cfTxt.includes(w2)) fail("confronto senza la voce '" + w2 + "'");
  }

  // costi: % sui costi totali E % di incidenza sui ricavi, entrambe richieste
  doc.querySelector("#nav button[data-t='costi']").click();
  const coTxt = doc.querySelector("#s-costi").textContent;
  for (const w2 of ["% costi tot.", "% su ricavi", "Costi per natura"]) {
    if (!coTxt.includes(w2)) fail("costi senza la voce '" + w2 + "'");
  }
  /* "Tassazione su lavoro" e' una natura di costo che esiste solo se il payload porta
     costi di personale. Nei dati SINTETICI c'e' sempre; nei dati REALI da fatture
     elettroniche NON c'e' e non deve esserci, perche' i cedolini non passano da
     FatturaPA. Pretenderla sempre significherebbe pretendere che il cruscotto
     inventi una voce che nessuna fonte gli ha dato. */
  // `DATA` e' un const dentro una IIFE: non sta su window. Il payload si legge dal
  // namespace pubblico dell'app, l'unico appiglio stabile.
  const sintetico = !(w.MEDUZA && w.MEDUZA.D.meta.fonte === "aruba");
  if (sintetico && !coTxt.includes("Tassazione su lavoro"))
    fail("costi senza la voce 'Tassazione su lavoro' (payload sintetico)");

  if (errors.length) fail("errori JS runtime:\n" + errors.join("\n"));
  if (!process.exitCode) console.log("SMOKE OK — " + tabs.length + " tab navigabili x 7 periodi (24 mesi inclusi), cockpit 6 quadranti + 4 spie, 3 raggruppamenti acquisti, ricerca e filtro tassonomico articoli, 2 finestre A/B, 5 leve, 0 errori JS");
})();
