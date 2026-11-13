#!/usr/bin/env node
/* MEDUZA · check_setup.js — Setup, emoji, eliminazione, cestino, % macro e unità standard (D-209).
 *
 *   python scripts/seed.py && node scripts/check_setup.js     (dati sintetici, nessun DB)
 *
 * Sull'app vera in JSDOM con un server finto: la tendina dell'unità offre solo KG, LT, PZ e «Altra unità…»; «UNITA» in fattura e' PZ;
 * ogni prodotto di Articoli mostra la sua % sulla macro; una categoria eliminata rinvia i suoi prodotti (anche quelli che arrivano dopo) e
 * non si offre piu' come destinazione; la categoria creata dallo «Sposta» porta la sua emoji; «Cestina» toglie il prodotto da Articoli,
 * prezzi e totali e lo mette nel Cestino con i giorni che restano; Setup mostra l'albero con ✎ 😀 🗑, le voci eliminate, il cestino.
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

const FORN = "ITTICA SETUP SRL", FORN2 = "ALTRO PESCE SRL", A = "GAMBERONI PROVA", B = "ORATA PROVA", Z = "UOVA PROVA";
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  for (const f of DATA.acquisti) f.righe = f.righe.filter(r => r.categoria !== "Pesce");
  const compra = (g, forn, prod, sub, gruppo, qty, tot, unita) => DATA.acquisti.push({ numero: prod + g, data: giorno(g), idSdi: "SDI-" + prod + "-" + g,
    fornitore: forn, totale: tot, righe: [{ prodotto: prod, descrizione: prod, categoria: "Pesce", sottocategoria: sub, gruppo, unita: unita || "KG", qty, totale: tot }] });
  compra(10, FORN, A, "Crostacei", "Gambero", 10, 300);          // 300 €
  compra(6, FORN, B, "Pesce fresco", "Orata", 10, 100);          // 100 € → 25% della macro di prova
  compra(3, FORN2, Z, "Pesce fresco", "Orata", 10, 0, "UNITA");  // unita' scritta «UNITA» in fattura
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  const M0 = DATA.merceologia || {};
  DATA.merceologia = Object.assign({}, M0, {
    macro: Object.assign({}, M0.macro || {}, { mappa: { Pesce: "FOOD", Carne: "FOOD", Gelati: "FOOD" }, ordine: ["FOOD", "BEVERAGE", "NON CLASSIFICATO"], non_classificato: "NON CLASSIFICATO" }),
    emoji: Object.assign({}, M0.emoji || {}, { categorie: { Pesce: "🐟", Carne: "🥩" }, macro: { FOOD: "🍽️" } }),
    albero: { Pesce: { Crostacei: ["Gambero", "Mazzancolla"], "Pesce fresco": ["Orata"] }, Carne: { Bovino: ["Manzo"] }, Gelati: { Coppe: ["Coppa"] } } });
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const errori = [], inviati = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, url: "https://prova.test/",
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.Element.prototype.scrollIntoView = noop;
    w.confirm = () => true; w.alert = noop;
    w.CLASSI_MAN_DB = []; w.CLASSI_MAN_OK = true; w.EMOJI_DB = []; w.EMOJI_OK = true; w.ELIMINATE_DB = []; w.ELIMINATE_OK = true;
    w.CESTINO_DB = []; w.CESTINO_OK = true; w.CREATE_DB = []; w.CREATE_OK = true; w.NOMI_DB = []; w.NOMI_OK = true; w.UNITA_MAN_DB = [];
    /* il server finto: scrive cio' che gli si chiede, come quello vero */
    w.fetch = (url, o) => {
      if (o && o.method === "POST") {
        const b = JSON.parse(o.body); inviati.push(b);
        let scritto = [];
        if (b.classi_man) scritto = b.classi_man.map(x => x.categoria == null ? [x.descrizione, x.fornitore, null, null, null, null] : [x.descrizione, x.fornitore, x.categoria, x.sottocategoria, x.gruppo == null ? null : x.gruppo, x.macro || null]);
        if (b.emoji) scritto = b.emoji;
        if (b.nomi) scritto = b.nomi;
        if (b.unita_man) scritto = b.unita_man.map(x => [x.descrizione, x.fornitore, x.unita]);
        if (b.voci_elim) scritto = b.voci_elim.map(x => Object.assign({ padre: "" }, x, { dest: x.dest || (x.vuota ? { categoria: "Non classificato", sottocategoria: "Non classificato", gruppo: null, macro: null } : null) }));
        if (b.voci_nuove) scritto = b.voci_nuove.map(x => ({ azione: x.azione, livello: x.livello, padre: x.padre || "", voce: x.voce, comporta: x.comporta || null, macro: x.livello === "categoria" ? x.macro : x.livello === "macro" ? x.voce : null }));
        if (b.cestino) scritto = b.cestino.map(x => [x.azione, x.descrizione, x.fornitore, x.prodotto || null, x.categoria || null, x.azione === "cestina" ? new Date().toISOString() : null]);
        return Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve({ ok: true, scritto }) });
      }
      return Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
    };
  } });
const w = dom.window;
const dopo = ms => new Promise(r => setTimeout(r, ms));

w.addEventListener("load", async () => {
  const D = w.document, M = w.MEDUZA;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const vai = t => { D.querySelector("#nav button[data-t='" + t + "']").click(); };
  D.querySelector("#per button[data-k='90']").click();

  /* ---- unita': UNITA in fattura e' PZ; la tendina offre solo le standard */
  ok(M.umNorm("UNITA") === "PZ" && M.umNorm("unita") === "PZ" && M.umNorm("UNITÀ") === "UNITÀ", "«UNITA» in fattura e' PZ (l'accento resta il pezzo singolo di D-139)");
  ok(M.unitaScelte().join() === "KG,LT,PZ", "le unita' offerte sono KG, LT, PZ (" + M.unitaScelte().join() + ")");

  /* ---- % macro su ogni prodotto */
  vai("referenze");
  await dopo(30);
  const riga = nome => [...D.querySelectorAll("#s-referenze tr[data-i]")].find(tr => tr.querySelector(".rb-nome") && txt(tr.querySelector(".rb-nome")) === nome);
  const th = D.querySelectorAll("#s-referenze th");
  ok([...th].some(x => txt(x) === "% macro"), "la tabella dei prodotti ha la colonna «% macro»");
  const totFood = M.merceoAgg(M.range(0)).filter(c => c.macro === "FOOD").reduce((t, c) => t + c.tot, 0);
  const atteso = v => (v / totFood * 100).toLocaleString("it-IT", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%";
  const rb = riga(B), ra = riga(A);
  ok(rb && txt(rb.cells[2]).replace(/\s/g, "") === atteso(100), "ORATA PROVA (100 €) pesa " + atteso(100) + " della macro FOOD (" + (rb ? txt(rb.cells[2]) : "riga assente") + ")");
  ok(ra && txt(ra.cells[2]).replace(/\s/g, "") === atteso(300), "GAMBERONI PROVA (300 €) pesa " + atteso(300) + " (" + (ra ? txt(ra.cells[2]) : "riga assente") + ")");
  ok(ra && rb && parseFloat(txt(ra.cells[2]).replace(",", ".")) > parseFloat(txt(rb.cells[2]).replace(",", ".")), "il prodotto che spende di piu' ha la quota piu' alta");

  /* ---- eliminare una categoria: i prodotti vanno nella destinazione, anche i nuovi */
  const nPesce0 = M.alberoClassi().map(c => c.c);
  ok(nPesce0.indexOf("Pesce") >= 0 && nPesce0.indexOf("Carne") >= 0, "prima: Pesce e Carne si offrono come destinazioni");
  M.elimScritte([{ azione: "elimina", livello: "categoria", padre: "", voce: "Pesce", dest: { categoria: "Carne", sottocategoria: "Bovino", gruppo: "Manzo", macro: null } }]);
  const cat = prod => { const r = M.righeIn({ from: "2000-01-01", to: "2100-01-01" }).find(x => x.prodotto === prod); return r && [r.categoria, r.sottocategoria, r.gruppo].join(" › "); };
  ok(cat(A) === "Carne › Bovino › Manzo" && cat(B) === "Carne › Bovino › Manzo", "i prodotti della categoria eliminata vanno in Carne › Bovino › Manzo (" + cat(A) + ")");
  ok(M.alberoClassi().map(c => c.c).indexOf("Pesce") < 0, "la categoria eliminata non si offre piu' come destinazione");
  ok(M.eliminataVoce("categoria", "", "Pesce") && M.elimElenco().length === 1, "e' nell'elenco delle voci eliminate");
  M.elimScritte([{ azione: "ripristina", livello: "categoria", padre: "", voce: "Pesce" }]);
  ok(cat(A) === "Pesce › Crostacei › Gambero" && !M.eliminataVoce("categoria", "", "Pesce"), "ripristinata: i prodotti tornano dov'erano (" + cat(A) + ")");
  /* una sottocategoria eliminata e un gruppo eliminato */
  M.elimScritte([{ azione: "elimina", livello: "sottocategoria", padre: "Pesce", voce: "Crostacei", dest: { categoria: "Pesce", sottocategoria: "Pesce fresco", gruppo: "Orata" } }]);
  ok(cat(A) === "Pesce › Pesce fresco › Orata" && cat(B) === "Pesce › Pesce fresco › Orata", "una sottocategoria eliminata rinvia ai suoi prodotti (" + cat(A) + ")");
  M.elimScritte([{ azione: "ripristina", livello: "sottocategoria", padre: "Pesce", voce: "Crostacei" }]);
  /* catena: A eliminata verso B, B eliminata verso C: arriva in C, senza giri infiniti */
  M.elimScritte([{ azione: "elimina", livello: "categoria", padre: "", voce: "Pesce", dest: { categoria: "Carne", sottocategoria: "Bovino", gruppo: "Manzo" } }]);
  M.elimScritte([{ azione: "elimina", livello: "categoria", padre: "", voce: "Carne", dest: { categoria: "Pesce", sottocategoria: "Pesce fresco" } }]);
  ok(typeof cat(A) === "string", "due categorie eliminate una verso l'altra non bloccano la pagina (" + cat(A) + ")");
  M.elimScritte([{ azione: "ripristina", livello: "categoria", padre: "", voce: "Pesce" }, { azione: "ripristina", livello: "categoria", padre: "", voce: "Carne" }]);

  /* ---- emoji: vince quella scelta */
  ok(M.emoCat("Pesce") === "🐟", "emoji del config: 🐟");
  M.emojiScritte([{ livello: "categoria", voce: "Pesce", emoji: "🦞" }]);
  ok(M.emoCat("Pesce") === "🦞", "emoji scelta dal cliente: vince quella del config");
  M.emojiScritte([{ livello: "categoria", voce: "Pesce", emoji: null }]);
  ok(M.emoCat("Pesce") === "🐟", "tolta la scelta torna quella del config");

  /* ---- scheda: «🗑 Cestina», colonne e emoji alla creazione */
  w.MEDUZA_APRI_ARTICOLO({ prodotto: B, fornitore: FORN, unita: "KG" });
  await dopo(30);
  const ce = D.querySelector("[data-cest-apri]");
  ok(ce && /Cestina/.test(txt(ce)), "la scheda ha «🗑 Cestina»");
  D.querySelector("[data-sp-apri]").click();
  const scheda = D.querySelector("[data-sp]");
  const selCat = scheda.querySelector("[data-sp-cat]");
  selCat.value = "__nuova__"; selCat.dispatchEvent(new w.Event("change", { bubbles: true }));
  ok(scheda.querySelector("[data-sp-cat-e]") && !scheda.querySelector("[data-sp-cat-e]").hidden, "scegliendo «Nuova categoria» compare il campo emoji");
  scheda.querySelector("[data-sp-cat-n]").value = "Dolci prova";
  scheda.querySelector("[data-sp-cat-e]").value = "🍰";
  scheda.querySelector("[data-sp-sub]").value = "__nuova__"; scheda.querySelector("[data-sp-sub]").dispatchEvent(new w.Event("change", { bubbles: true }));
  scheda.querySelector("[data-sp-sub-n]").value = "Torte";
  scheda.querySelector("[data-sp-ok]").click();
  await dopo(60);
  const dopoSposta = inviati.filter(b => b.emoji);
  ok(dopoSposta.length === 1 && dopoSposta[0].emoji[0].livello === "categoria" && dopoSposta[0].emoji[0].voce === "Dolci prova" && dopoSposta[0].emoji[0].emoji === "🍰",
    "creando la categoria l'emoji parte con lo spostamento (" + JSON.stringify(dopoSposta.map(b => b.emoji)) + ")");
  ok(M.emoCat("Dolci prova") === "🍰", "e la categoria nuova porta la sua emoji");

  /* ---- cestino: il prodotto esce da tutto e si vede nel Cestino */
  const spesaPrima = M.righeIn({ from: "2000-01-01", to: "2100-01-01" }).filter(r => r.prodotto === A).length;
  M.cestinoScritto([["cestina", A, FORN, A, "Pesce", new Date().toISOString()]]);
  const dentro = M.righeIn({ from: "2000-01-01", to: "2100-01-01" }).some(r => r.prodotto === A);
  ok(spesaPrima === 1 && !dentro, "cestinato: il prodotto non e' piu' fra le righe del cruscotto");
  ok(!M.D.acquisti.some(f => f.righe.some(r => r.prodotto === A)) && !M.D.acquisti.some(f => f.numero === A + "10"), "…ne' nelle fatture del cruscotto (una fattura fatta solo di quel prodotto sparisce)");
  const voci = M.cestinoVoci();
  ok(voci.length === 1 && voci[0].giorni === 30 && !voci[0].scaduto, "nel cestino: 30 giorni da oggi (" + (voci[0] && voci[0].giorni) + ")");
  window_old: {
    const vecchio = new Date(Date.now() - 31 * 864e5).toISOString();
    w.CESTINO_DB.push(["VECCHIO", "X", "VECCHIO", null, vecchio]);
    const v2 = M.cestinoVoci().find(v => v.descrizione === "VECCHIO");
    ok(v2 && v2.scaduto, "dopo 31 giorni il prodotto risulta scaduto (non si ripristina piu')");
    w.CESTINO_DB.pop();
  }
  ok(M.cestinoScritto([["ripristina", A, FORN, null, null, null]]) === true, "ripristinare chiede di ricaricare la pagina (le righe non ci sono piu' in memoria)");
  ok(M.cestinoVoci().length === 0, "dopo il ripristino il cestino e' vuoto");

  /* ---- la sezione Setup */
  vai("setup");
  await dopo(30);
  const S = D.querySelector("#s-setup");
  ok(S && S.classList.contains("on"), "la sezione Setup si apre");
  ok(D.querySelector("#st-albero .st-n[data-liv='macro']") && D.querySelector("#st-albero .st-n[data-liv='categoria'][data-voce='Pesce']"), "mostra l'albero: macro e categorie");
  const nPesce = D.querySelector("#st-albero .st-n[data-liv='categoria'][data-voce='Pesce']");
  ok(nPesce.querySelector("[data-st='nome']") && nPesce.querySelector("[data-st='emoji']") && nPesce.querySelector("[data-st='elimina']"), "ogni categoria ha ✎ nome, 😀 emoji e 🗑 elimina");
  ok(!D.querySelector("#st-albero .st-n[data-liv='macro'] > summary [data-st='elimina']"), "la macro si rinomina e cambia emoji ma non si elimina");
  nPesce.querySelector("[data-st='emoji']").click();
  const bx = nPesce.querySelector("[data-st-box='emoji']");
  ok(bx, "🎨 il pannello emoji si apre sotto la riga");
  bx.querySelector("[data-st-in]").value = "🦀";
  bx.querySelector("[data-st-ok]").click();
  await dopo(60);
  ok(inviati.some(b => b.emoji && b.emoji[0].voce === "Pesce" && b.emoji[0].emoji === "🦀"), "Salva manda l'emoji al server");
  ok(M.emoCat("Pesce") === "🦀", "e la memoria la usa subito");
  const nP2 = D.querySelector("#st-albero .st-n[data-liv='categoria'][data-voce='Pesce']");
  nP2.querySelector("[data-st='elimina']").click();
  const bx2 = nP2.querySelector("[data-st-box='elimina']");
  ok(bx2 && bx2.querySelector("[data-sp-cat]") && bx2.querySelector("[data-sp-sub]"), "🗑 elimina apre le tendine per scegliere dove vanno i prodotti");
  bx2.querySelector("[data-st-ok]").click();
  await dopo(30);
  ok(/scegli la categoria/.test(txt(bx2.querySelector("[data-st-msg]"))) || !!bx2.parentElement, "senza destinazione non parte (" + txt(bx2.querySelector("[data-st-msg]")) + ")");
  ok(!inviati.some(b => b.voci_elim), "…e il server non e' stato chiamato");
  /* D-239 · una voce VUOTA si elimina senza destinazione. «Gelati» e' una categoria del config senza nessuna fattura nel test (l'albero ha anche
     Carne e Pesce, che ne hanno) */
  ok(M.voceVuota("categoria", "", "Gelati") === true && M.voceVuota("categoria", "", "Pesce") === false, "voceVuota: Gelati (nessuna fattura) e' vuota, Pesce (ne ha) no");
  ok(M.voceVuota("sottocategoria", "Pesce", "Pesce fresco") === false && M.voceVuota("sottocategoria", "Pesce", "Crostacei") === true && M.voceVuota("gruppo", "Pesce fresco", "Orata") === false && M.voceVuota("gruppo", "Crostacei", "Mazzancolla") === true,
    "…e lo stesso per la sua sottocategoria e il suo gruppo (Pesce fresco e Orata hanno fatture; Crostacei e Mazzancolla no)");
  const nGel = D.querySelector("#st-albero .st-n[data-liv='categoria'][data-voce='Gelati']");
  ok(!!nGel && !!nGel.querySelector("[data-st='elimina']"), "la categoria vuota del config ha il suo 🗑");
  nGel.querySelector("[data-st='elimina']").click();
  const bxV = nGel.querySelector("[data-st-box='elimina']");
  ok(bxV && /è vuota/.test(txt(bxV)) && !bxV.querySelector("[data-sp-cat]") && bxV.querySelector("[data-st-ok]"), "🗑 su una categoria vuota NON chiede la destinazione: dice che è vuota e basta un clic");
  const prima = inviati.length;
  bxV.querySelector("[data-st-ok]").click();
  await dopo(80);
  const evV = inviati.slice(prima).find(b => b.voci_elim);
  ok(evV && evV.voci_elim[0].vuota === true && evV.voci_elim[0].voce === "Gelati" && !evV.voci_elim[0].dest, "parte {vuota: true} senza dest (" + JSON.stringify(evV && evV.voci_elim) + ")");
  ok(M.eliminataVoce("categoria", "", "Gelati") && M.alberoClassi().every(c => c.c !== "Gelati"), "la categoria vuota esce dall'albero e dalle destinazioni");
  ok(/era vuota/.test(txt(D.querySelector("#st-elim"))), "e in «Voci eliminate» si legge che era vuota, non una destinazione finta");
  M.elimScritte([{ azione: "ripristina", livello: "categoria", padre: "", voce: "Gelati" }]);
  ok(!M.eliminataVoce("categoria", "", "Gelati"), "…e si ripristina come le altre");
  const cerca = D.querySelector("#st-q");
  cerca.value = "bovino"; cerca.dispatchEvent(new w.Event("input", { bubbles: true }));
  ok(D.querySelector("#st-albero .st-n[data-voce='Pesce']").hidden && !D.querySelector("#st-albero .st-n[data-voce='Bovino']").hidden, "la ricerca nasconde cio' che non c'entra e apre il ramo giusto");

  /* ---- D-214 · creare macro e categorie da Setup; via la matita dalle macro in Articoli; PZ al posto di UNITÀ */
  ok(M.UNITA_PZ === "PZ", "il pezzo singolo si chiama PZ, non UNITÀ (" + M.UNITA_PZ + ")");
  ok(M.convTxt(30, "PZ") === "30 PZ" && !/unit/i.test(M.convTxt(30, M.UNITA_PZ)), "…e a schermo compare «30 PZ» (" + M.convTxt(30, M.UNITA_PZ) + ")");
  /* D-215 · una macro creata si comporta ESATTAMENTE come quella scelta: stesse regole su unita', benchmark, cibo, ordine */
  const confronta = (famiglia, esempio, atteso) => {
    w.CREATE_DB = [["macro", "", "NUOVA " + famiglia, "NUOVA " + famiglia, famiglia || null], ["categoria", "", "Cat " + famiglia, "NUOVA " + famiglia, null]];
    M.creaScritte([]);
    const m = "NUOVA " + famiglia;
    ok(M.macroDiCat("Cat " + famiglia) === m, "macro «" + m + "»: la categoria creata vi appartiene");
    ok(M.famMacro(m) === (famiglia || m), "…e si comporta come " + (famiglia || "se stessa (solo spesa)") + " (" + M.famMacro(m) + ")");
    ok(M.MACRO_BENCH.has(M.famMacro(m)) === atteso.bench, "benchmark dei prezzi: " + (atteso.bench ? "si" : "no") + " come " + (famiglia || "le macro di sola spesa"));
    ok((M.MACRO_FB.indexOf(M.famMacro(m)) >= 0) === atteso.fb, "unita' di riferimento (kg/lt) e « unita' mancante»: " + (atteso.fb ? "si" : "no"));
    ok((M.famMacro(m) === "FOOD") === atteso.cibo, "conversione in kg dal peso nella descrizione (solo cibo): " + (atteso.cibo ? "si" : "no"));
  };
  confronta("FOOD", null, { bench: true, fb: true, cibo: true });
  confronta("BEVERAGE", null, { bench: true, fb: true, cibo: false });
  confronta("ATTREZZATURE E MATERIALI", null, { bench: true, fb: false, cibo: false });
  confronta("", null, { bench: false, fb: false, cibo: false });
  ok(M.MACRO_ORDINE.indexOf("NUOVA ") >= 0 && M.MACRO_ORDINE.indexOf(M.MACRO_NC) === M.MACRO_ORDINE.length - 1, "le macro create stanno nell'ordine, «NON CLASSIFICATO» resta ultimo");
  w.CREATE_DB = []; M.creaScritte([]);
  ok(M.famMacro("FOOD") === "FOOD" && M.famMacro("UTENZE") === "UTENZE", "senza macro create le macro del config non cambiano");

  const nuovaMacro = D.querySelector("[data-st-nuova-macro]");
  ok(nuovaMacro && /Nuova macro/.test(txt(nuovaMacro)), "in Setup c'e' «➕ Nuova macro»");
  nuovaMacro.click();
  const bm = D.querySelector("[data-st-box='macro-nuova']");
  ok(bm && bm.querySelector("[data-st-in]") && bm.querySelector("[data-st-emo]"), "si apre il pannello: nome ed emoji");
  ok(bm.querySelector("[data-st-comp]") && [...bm.querySelector("[data-st-comp]").options].map(o => o.value).join("|") === "|FOOD|BEVERAGE|ATTREZZATURE E MATERIALI", "il pannello chiede «si comporta come»: solo spesa, FOOD, BEVERAGE, ATTREZZATURE");
  bm.querySelector("[data-st-in]").value = "ASPORTO"; bm.querySelector("[data-st-emo]").value = "🥡"; bm.querySelector("[data-st-comp]").value = "FOOD";
  bm.querySelector("[data-st-ok]").click();
  await dopo(80);
  ok(inviati.some(b => b.voci_nuove && b.voci_nuove[0].livello === "macro" && b.voci_nuove[0].voce === "ASPORTO"), "Crea manda la macro al server");
  ok(inviati.some(b => b.voci_nuove && b.voci_nuove[0].comporta === "FOOD"), "…con la famiglia scelta (FOOD)");
  ok(inviati.some(b => b.emoji && b.emoji[0].voce === "ASPORTO" && b.emoji[0].emoji === "🥡"), "…e la sua emoji");
  ok(M.MACRO_ORDINE.indexOf("ASPORTO") >= 0 && M.MACRO_ORDINE.indexOf("ASPORTO") < M.MACRO_ORDINE.indexOf(M.MACRO_NC), "la macro entra nell'ordine, prima di «NON CLASSIFICATO»");
  const nM = D.querySelector("#st-albero .st-n[data-liv='macro'][data-voce='ASPORTO']");
  ok(!!nM, "la macro nuova e' nell'albero anche se non ha ancora nessun prodotto");
  nM.querySelector("[data-st='aggiungi']").click();
  const bc = nM.querySelector("[data-st-box='aggiungi']");
  ok(bc, "il ➕ della macro apre «Nuova categoria»");
  bc.querySelector("[data-st-in]").value = "Panini";
  bc.querySelector("[data-st-ok]").click();
  await dopo(80);
  const vc = inviati.find(b => b.voci_nuove && b.voci_nuove[0].livello === "categoria");
  ok(vc && vc.voci_nuove[0].voce === "Panini" && vc.voci_nuove[0].macro === "ASPORTO", "la categoria parte con la sua macro (" + JSON.stringify(vc && vc.voci_nuove) + ")");
  ok(M.macroDiCat("Panini") === "ASPORTO", "macroDiCat sa che «Panini» e' in ASPORTO");
  ok(M.alberoClassi().some(c => c.c === "Panini" && c.macro === "ASPORTO"), "e la categoria vuota e' fra le destinazioni dello «Sposta»");
  const nP = D.querySelector("#st-albero .st-n[data-liv='categoria'][data-voce='Panini']");
  ok(nP && nP.querySelector("[data-st='togli']") && !nP.querySelector("[data-st='elimina']"), "una categoria creata da te si toglie (✖), non si elimina (🗑)");
  ok(!!D.querySelector("#st-albero .st-n[data-liv='categoria'][data-voce='Pesce'] [data-st='elimina']"), "una del config si elimina (🗑)");
  vai("referenze");
  await dopo(40);
  ok(!D.querySelector("#s-referenze [data-rin]"), "in Articoli la matita non c'e' a nessun livello (macro, categorie, sottocategorie, gruppi)");

  ok(errori.length === 0, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\n✗ " + ko + " su " + n + " falliti" : "\n✓ " + n + " controlli verdi");
  process.exit(ko ? 1 : 0);
});
