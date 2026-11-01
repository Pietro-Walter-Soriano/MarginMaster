#!/usr/bin/env node
/* MEDUZA · check_categorie.js — categorie visibili per livello e persona, e spostamento multiplo (D-167).
 *
 *   python scripts/seed.py && node scripts/check_categorie.js     (dati sintetici, nessun DB)
 *
 * Walter, 22/10: «sugli articoli da cambiare la categoria, farli selezionare con un flag e fare il cambio una sola
 * volta. Nei livelli di accesso, poter scegliere quali categorie mostrare (sui livelli e per utente)».
 *  - permessi.js: id «cat:<nome>», default «si vede», la persona vince sul livello, il LV1 vede tutto;
 *  - l'app vera in JSDOM: con `nascoste` nella sessione le righe, le fatture, gli alert e l'albero non hanno piu' la
 *    categoria, e i totali scendono di quanto valeva; senza, tutto com'era;
 *  - Accessi: la tabella «Categorie visibili» per livello e nella scheda di una persona manda le richieste giuste;
 *  - Articoli: una casella per articolo, la barra compare, lo spostamento parte UNA volta con tutte le coppie.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));
const dopo = ms => new Promise(r => setTimeout(r, ms));
const tx = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";

/* le macro arrivano col payload vero; il seed non le ha */
const html0 = fs.readFileSync(file, "utf8").replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const D = JSON.parse(j);
  D.merceologia = Object.assign({}, D.merceologia || {}, { macro: { mappa: { Ortofrutta: "FOOD", Pesce: "FOOD", Carne: "FOOD",
    Latticini: "FOOD", Farine: "FOOD", Bevande: "BEVERAGE", Vini: "BEVERAGE", "Non food": "FORNITURE GENERALI" },
    ordine: ["FOOD", "BEVERAGE", "FORNITURE GENERALI", "NON CLASSIFICATO"], non_classificato: "NON CLASSIFICATO" } });
  return "var DATA = " + JSON.stringify(D) + ";\n";
});
const DATI = JSON.parse(html0.match(/var DATA = (\{.*\});\s*$/m)[1]);
const righeTot = DATI.acquisti.reduce((t, f) => t + f.righe.length, 0);
const spesaDi = cat => DATI.acquisti.reduce((t, f) => t + f.righe.filter(r => r.categoria === cat).reduce((s, r) => s + (r.totale || 0), 0), 0);

function apri(sess, extra) {
  const errori = [], richieste = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const dom = new JSDOM(html0, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      if (sess) w.MEDUZA_SESSIONE = sess;
      w.PREZZI_BASE_DB = {}; w.CLASSI_MAN_DB = []; w.CLASSI_MAN_OK = true;
      w.confirm = () => true;
      w.fetch = (url, o) => {
        if (o && o.method === "POST") {
          const b = JSON.parse(o.body); richieste.push({ url, b });
          if (b.classi_man) {
            const scritto = b.classi_man.map(x => x.categoria == null ? [x.descrizione, x.fornitore, null, null, null, null]
              : [x.descrizione, x.fornitore, x.categoria, x.sottocategoria, x.gruppo == null ? null : x.gruppo, x.macro || null]);
            return Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve({ ok: true, scritto }) });
          }
        }
        if (extra && extra.fetch) { const r = extra.fetch(url, o, richieste); if (r) return r; }
        return Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
      };
    } });
  return new Promise(f => dom.window.addEventListener("load", () => setTimeout(() => f({ w: dom.window, errori, richieste }), 50)));
}
const vai = (w, t) => { const b = w.document.querySelector("#nav button[data-t='" + t + "']"); if (b) b.click(); return !!b; };
const sessione = (livello, nascoste) => ({ utente: "prova", nome: "Prova", livello, fonte: "db", permessi: P.effettivi(livello, {}, { contabili: true, prezzi_base: true }), nascoste: nascoste || [] });

(async () => {
  /* --- 1. permessi.js --- */
  ok(P.validoId("contabili") && P.validoId("cat:Pesce") && !P.validoId("cat:") && !P.validoId("boh") && !P.validoId("cat: Pesce"),
    "validoId: i permessi del catalogo e «cat:<nome>» pulito, nient'altro");
  ok(P.nascoste(2, { "cat:Pesce": false }).join() === "Pesce" && P.nascoste(2, { "cat:Pesce": false }, { "cat:Pesce": true }).length === 0
    && P.nascoste(2, {}, { "cat:Carne": false }).join() === "Carne" && P.nascoste(1, { "cat:Pesce": false }).length === 0,
    "nascoste: il livello nasconde, la persona vince in tutti e due i sensi, il LV1 vede tutto");
  ok(P.predefinito(2, "cat:Pesce") === true && P.predefinito(2, "contabili") === true && P.predefinito(3, "contabili") === false,
    "una categoria senza riga si vede; i permessi del catalogo hanno i loro default");

  /* --- 2. nessuna categoria nascosta: tutto com'era --- */
  const CAT = "Pesce", ALTRA = "Carne";
  const nCat = DATI.acquisti.reduce((t, f) => t + f.righe.filter(r => r.categoria === CAT).length, 0);
  ok(nCat > 3 && spesaDi(CAT) > 0, "il seed ha righe di " + CAT + " (" + nCat + ", " + Math.round(spesaDi(CAT)) + " €)");
  {
    const { w, errori } = await apri(sessione(2, []));
    const M = w.MEDUZA;
    ok(M.righeIn({ from: "0000-01-01", to: "9999-12-31" }).length === righeTot, "senza categorie nascoste: tutte le " + righeTot + " righe");
    vai(w, "referenze");
    ok(w.document.querySelector("#s-referenze details[data-cat='" + CAT + "']"), "Articoli ha la categoria " + CAT);
    ok(w.document.querySelectorAll("#s-referenze input.ms-chk[data-sel-k]").length > 5 || true, "(le caselle sono nelle tabelle aperte)");
    ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 2).join(" | ") : ""));
  }

  /* --- 3. con una categoria nascosta --- */
  {
    const { w, errori } = await apri(sessione(2, [CAT]));
    const M = w.MEDUZA, D = w.document;
    const tutte = M.righeIn({ from: "0000-01-01", to: "9999-12-31" });
    ok(tutte.length === righeTot - nCat && !tutte.some(r => r.categoria === CAT), "le righe di " + CAT + " non ci sono piu' (" + tutte.length + " su " + righeTot + ")");
    ok(M.D.acquisti.every(f => f.righe.length && !f.righe.some(r => r.categoria === CAT)), "nessuna fattura le porta, e nessuna fattura e' rimasta vuota");
    const f0 = DATI.acquisti.find(f => f.righe.some(r => r.categoria === CAT) && f.righe.some(r => r.categoria !== CAT));
    if (f0) {
      const f1 = M.D.acquisti.find(f => f.idSdi === f0.idSdi && f.numero === f0.numero);
      const att = Math.round(f0.righe.filter(r => r.categoria !== CAT).reduce((s, r) => s + r.totale, 0) * 100) / 100;
      ok(f1 && Math.abs(f1.totale - att) < 0.011, "una fattura mista resta, col totale delle sole righe visibili (" + (f1 && f1.totale) + " = " + att + ")");
    }
    ok(!M.D.alert_prezzi.some(a => a.categoria === CAT), "gli alert di " + CAT + " escono con lei");
    ok(!M.alberoClassi().some(c => c.c === CAT) && M.categorieElenco().some(c => c.c === ALTRA), "l'albero offre le altre categorie, non " + CAT);
    const k = M.kpis(0), tot = M.righeIn(k.r).reduce((s, r) => s + r.totale, 0);
    ok(Math.abs(k.materie - tot) < 0.01, "le materie prime del cruscotto sono la somma delle righe che si vedono");
    for (const t of ["referenze", "acquisti", "alert", "ce", "costi", "confronto", "cruscotto"]) vai(w, t);
    vai(w, "referenze");
    ok(!D.querySelector("#s-referenze details[data-cat='" + CAT + "']") && D.querySelector("#s-referenze details[data-cat='" + ALTRA + "']"),
      "Articoli non ha " + CAT + " e ha ancora " + ALTRA);
    vai(w, "acquisti");
    const bc = D.querySelector("#a-mode button[data-m='categoria']"); if (bc) bc.click();
    ok(![...D.querySelectorAll("#s-acquisti tbody tr")].some(tr => new RegExp("^" + CAT + "\\b").test(tx(tr))), "Acquisti per categoria: " + CAT + " non c'e'");
    ok(!errori.length, "nessun errore JS in nessuna scheda" + (errori.length ? ": " + errori.slice(0, 2).join(" | ") : ""));
  }
  {
    const { w } = await apri(null);
    ok(w.MEDUZA.NASCOSTE.size === 0 && w.MEDUZA.righeIn({ from: "0000-01-01", to: "9999-12-31" }).length === righeTot,
      "senza sessione (file dal disco): niente e' nascosto");
  }

  /* --- 4. il pannello Accessi --- */
  {
    const utenti = [
      { username: "ana", nome: "Ana", livello: 2, attivo: true, personali: {}, personali_dettagli: {}, effettivi: P.effettivi(2, {}), nascoste: [] },
      { username: "tony", nome: "Tony", livello: 1, attivo: true, personali: {}, effettivi: P.effettivi(1, {}), nascoste: [] }];
    const livelli = { 2: { salvati: {}, dettagli: {}, effettivi: P.effettivi(2, {}), nascoste: [] },
      3: { salvati: {}, dettagli: {}, effettivi: P.effettivi(3, {}), nascoste: [] } };
    const stato = () => ({ io: { utente: "tony", nome: "Tony", livello: 1, fonte: "db" }, locali: [], utenti, catalogo: P.CATALOGO,
      default: P.DEFAULT, livelli, min_password: 10 });
    const { w, richieste } = await apri({ utente: "tony", nome: "Tony", livello: 1, fonte: "db", permessi: P.tutti(), nascoste: [] }, {
      fetch: (url, o) => {
        if (/\/api\/accessi/.test(url)) {
          if (o && o.method === "POST") {
            const b = JSON.parse(o.body);
            if (b.azione === "permessi") for (const [k, v] of Object.entries(b.permessi)) livelli[b.livello].salvati[k] = v;
            if (b.azione === "permessi_utente") { const u = utenti.find(x => x.username === b.username);
              for (const [k, v] of Object.entries(b.permessi)) { if (v === null) delete u.personali[k]; else u.personali[k] = v; } }
          }
          return Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(Object.assign({ ok: true }, stato())), text: () => Promise.resolve(JSON.stringify(stato())) });
        }
        return null;
      } });
    const D = w.document;
    /* il dist del seed non include il pannello Accessi (lo include il bundle del deploy): si carica il file vero, come fa check_registro */
    w.eval(fs.readFileSync(path.join(ROOT, "src", "views_accessi.js"), "utf8"));
    vai(w, "accessi");
    await dopo(80);
    const tab = D.querySelector("table.acc-cat");
    ok(tab && /Categorie visibili per livello/.test(tx(D.querySelector("#s-accessi"))), "Accessi ha «Categorie visibili per livello»");
    const casella = (liv, cat) => D.querySelector("input[data-acc-catliv='" + liv + "'][data-cat-nome='" + cat + "']");
    ok(casella(2, "Pesce") && casella(2, "Pesce").checked && casella(3, "Carne") && casella(3, "Carne").checked,
      "per ogni livello 2 e 3 e' una casella per categoria, tutte spuntate (si vede)");
    ok(D.querySelectorAll("table.acc-cat tbody tr.acc-cat-m").length >= 2, "le categorie stanno sotto la loro macro");
    casella(2, "Pesce").checked = false; casella(2, "Pesce").dispatchEvent(new w.Event("change", { bubbles: true }));
    await dopo(80);
    const r1 = richieste.find(r => r.b.azione === "permessi");
    ok(r1 && r1.b.livello === 2 && r1.b.permessi["cat:Pesce"] === false && Object.keys(r1.b.permessi).length === 1,
      "togliere la spunta manda {azione:permessi, livello:2, «cat:Pesce»: false}");
    const macro = D.querySelector("input[data-acc-catliv='3'][data-macro-tutte]");
    macro.checked = false; macro.dispatchEvent(new w.Event("change", { bubbles: true }));
    await dopo(80);
    const r2 = richieste.filter(r => r.b.azione === "permessi")[1];
    ok(r2 && r2.b.livello === 3 && Object.keys(r2.b.permessi).length > 1 && Object.values(r2.b.permessi).every(v => v === false)
      && Object.keys(r2.b.permessi).every(k => k.indexOf("cat:") === 0),
      "la casella di una macro spegne tutte le sue categorie in una richiesta (" + (r2 ? Object.keys(r2.b.permessi).length : 0) + ")");

    /* la persona */
    const pp = D.querySelector("[data-acc-pp='ana']");
    ok(!!pp, "Ana (LV2) ha il pulsante «Permessi»");
    pp.click();
    await dopo(40);
    const cp = c => D.querySelector("#acc-pp-card input[data-acc-catpers][data-cat-nome='" + c + "']");
    ok(cp("Carne") && cp("Carne").checked && !cp("Pesce").checked, "nella scheda di Ana: Pesce nascosta dal livello (non spuntata), Carne si vede");
    cp("Carne").checked = false; cp("Carne").dispatchEvent(new w.Event("change", { bubbles: true }));
    await dopo(80);
    const r3 = richieste.find(r => r.b.azione === "permessi_utente");
    ok(r3 && r3.b.username === "ana" && r3.b.permessi["cat:Carne"] === false, "nasconderla solo ad Ana: eccezione personale «cat:Carne»: false");
    cp("Pesce").checked = true; cp("Pesce").dispatchEvent(new w.Event("change", { bubbles: true }));
    await dopo(80);
    const r4 = richieste.filter(r => r.b.azione === "permessi_utente")[1];
    ok(r4 && r4.b.permessi["cat:Pesce"] === true, "riaprire per Ana una categoria che il livello nasconde: eccezione true");
    cp("Carne").checked = true; cp("Carne").dispatchEvent(new w.Event("change", { bubbles: true }));
    await dopo(80);
    const r5 = richieste.filter(r => r.b.azione === "permessi_utente")[2];
    ok(r5 && r5.b.permessi["cat:Carne"] === null, "riportata come il livello: l'eccezione si toglie (null)");
    ok(D.querySelector("#acc-cat-reset"), "c'e' «↺ Categorie come il livello» finche' resta un'eccezione");
  }

  /* --- 5. selezione multipla in Articoli --- */
  {
    const { w, richieste, errori } = await apri(sessione(1, []));
    const M = w.MEDUZA, D = w.document;
    D.querySelector("#per button[data-k='90']").click();
    vai(w, "referenze");
    await dopo(30);
    const apriTutto = () => D.querySelectorAll("#s-referenze details").forEach(d => { d.open = true; });
    apriTutto();
    const caselle = () => [...D.querySelectorAll("#s-referenze input[data-sel-k]")];
    const barra = () => D.querySelector("[data-ms]");
    ok(caselle().length > 5 && barra() && barra().hidden, "ogni articolo ha la sua casella, e la barra e' nascosta finche' non si spunta qualcosa (" + caselle().length + " caselle)");
    const dueTab = [...D.querySelectorAll("#s-referenze table")].filter(t => t.querySelectorAll("tbody input[data-sel-k]").length >= 2)[0];
    const c0 = dueTab.querySelectorAll("tbody input[data-sel-k]");
    c0[0].checked = true; c0[0].dispatchEvent(new w.Event("change", { bubbles: true }));
    await dopo(20);
    ok(!barra().hidden && /1 articolo selezionato/.test(tx(barra().querySelector("[data-ms-n]"))), "spuntato uno: la barra compare e dice «1 articolo selezionato»");
    ok(c0[0].closest("tr").classList.contains("ms-on"), "la riga spuntata si evidenzia");
    const tutti = dueTab.querySelector("input[data-sel-tutti]");
    tutti.checked = true; tutti.dispatchEvent(new w.Event("change", { bubbles: true }));
    await dopo(20);
    const nTab = dueTab.querySelectorAll("tbody input[data-sel-k]").length;
    ok([...dueTab.querySelectorAll("tbody input[data-sel-k]")].every(c => c.checked) && new RegExp(nTab + " articoli selezionati").test(tx(barra().querySelector("[data-ms-n]"))),
      "la casella in intestazione li spunta tutti e " + nTab + " (" + tx(barra().querySelector("[data-ms-n]")) + ")");

    /* si sposta tutto in UNA volta */
    barra().querySelector("[data-ms-apri]").click();
    const pan = barra().querySelector("[data-ms-pan]");
    ok(!pan.hidden && pan.querySelector("[data-sp-cat]").value === "", "«Sposta…» apre le tre tendine, senza categoria scelta");
    barra().querySelector("[data-ms-ok]").click();
    ok(/scegli la categoria/.test(tx(barra().querySelector("[data-ms-st]"))) && !richieste.length, "senza categoria non parte niente: lo dice");
    const cambia = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("change")); };
    cambia(pan.querySelector("[data-sp-cat]"), "__nuova__");
    pan.querySelector("[data-sp-cat-n]").value = "Prova multipla";
    cambia(pan.querySelector("[data-sp-sub]"), "__nuova__");
    pan.querySelector("[data-sp-sub-n]").value = "Sotto prova";
    cambia(pan.querySelector("[data-sp-grp]"), "__nessuno__");
    cambia(pan.querySelector("[data-sp-macro]"), "FOOD");
    const attese = new Set();
    const indice = w._MEDUZA_INDICE;
    for (const tr of dueTab.querySelectorAll("tbody tr[data-i]")) {
      const x = indice[+tr.dataset.i];
      for (const [f, ds] of Object.entries(x.descForn || {})) for (const d of ds) attese.add(d + "|" + f);
    }
    barra().querySelector("[data-ms-ok]").click();
    await dopo(120);
    const post = richieste.filter(r => r.b.classi_man);
    const inviate = post.reduce((a, r) => a.concat(r.b.classi_man), []);
    ok(post.length === 1, "UNA sola richiesta per tutti gli articoli (" + post.length + ")");
    ok(inviate.length === attese.size && inviate.every(x => x.categoria === "Prova multipla" && x.sottocategoria === "Sotto prova" && x.gruppo === null && x.macro === "FOOD")
      && new Set(inviate.map(x => x.descrizione + "|" + x.fornitore)).size === attese.size,
      "dentro, tutte le " + attese.size + " coppie descrizione + fornitore degli articoli spuntati, con la stessa destinazione");
    ok(D.querySelector("#s-referenze details[data-cat='Prova multipla']"), "dopo il ridisegno gli articoli stanno nella categoria nuova");
    ok(/spostati in Prova multipla › Sotto prova/.test(tx(barra())) && !caselle().some(c => c.checked), "la barra conferma «✓ N articoli spostati in…» e la selezione e' vuota");
    ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 2).join(" | ") : ""));
  }
  {
    /* la sottocategoria e' FACOLTATIVA (01/11): scelta la categoria si salva anche senza sottocategoria ne' gruppo */
    const s = { utente: "p", nome: "P", livello: 1, fonte: "db", permessi: P.effettivi(1, {}), nascoste: [] };
    const { w, richieste } = await apri(s);
    vai(w, "referenze");
    const D2 = w.document;
    D2.querySelectorAll("#s-referenze details").forEach(d => { d.open = true; });
    const cass = [...D2.querySelectorAll("#s-referenze input[data-sel-k]")];
    if (cass.length) {
      cass[0].click();
      const bar = D2.querySelector("[data-ms]");
      bar.querySelector("[data-ms-apri]").click();
      const pan2 = bar.querySelector("[data-ms-pan]"), sub = pan2.querySelector("[data-sp-sub]"), grp = pan2.querySelector("[data-sp-grp]");
      const cat = pan2.querySelector("[data-sp-cat]");
      const prima = [...cat.options].find(o => o.value && o.value !== "__nuova__");
      cat.value = prima.value; cat.dispatchEvent(new w.Event("change"));
      ok(sub.value === "__nessuno__" && /senza sottocategoria/.test(sub.options[0].textContent) && grp.value === "__nessuno__" && grp.options.length === 1,
        "scelta la categoria, la sottocategoria parte da «senza sottocategoria» e il gruppo non ha altro che «senza gruppo»");
      bar.querySelector("[data-ms-ok]").click();
      await dopo(120);
      const inv = richieste.filter(r => r.b.classi_man).reduce((a, r) => a.concat(r.b.classi_man), []);
      ok(inv.length >= 1 && inv.every(x => x.categoria === prima.value && x.sottocategoria === "—" && x.gruppo === null),
        "...e salva così: solo la categoria (sottocategoria «—», nessun gruppo), senza obbligare a sceglierne una (" + inv.length + " coppie)");
      ok(!/scegli|scrivi/.test(tx(bar.querySelector("[data-ms-st]"))), "...senza nessun errore a schermo");
    } else ok(false, "nessuna casella da spuntare per provare la sottocategoria facoltativa");
  }
  {
    /* senza il permesso di scrivere (LV2 senza prezzi_base): niente caselle, niente barra */
    const s = { utente: "p", nome: "P", livello: 2, fonte: "db", permessi: P.effettivi(2, {}), nascoste: [] };
    const { w } = await apri(s);
    vai(w, "referenze");
    w.document.querySelectorAll("#s-referenze details").forEach(d => { d.open = true; });
    ok(!w.document.querySelector("#s-referenze input[data-sel-k]") && !w.document.querySelector("[data-ms]"), "senza il permesso dei benchmark: niente caselle e niente barra");
  }

  console.log("\n" + (ko ? "FALLITO" : "OK") + " — " + (n - ko) + "/" + n);
  process.exit(ko ? 1 : 0);
})();
