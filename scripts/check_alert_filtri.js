#!/usr/bin/env node
/* MEDUZA · check_alert_filtri.js — la ricerca in ogni sezione di Alert prezzi (04/10).
 *
 *   python scripts/seed.py && node scripts/check_alert_filtri.js     (dati sintetici, nessun DB)
 *
 * Ogni sezione con un elenco ha la sua barra. Il Benchmark (D-113) una barra sola che cerca
 * categoria, micro-categoria, prodotto e fornitore, e propone l'albero intero e i fornitori da
 * scegliere come chip; Tutte le variazioni la vista per livelli (D-101). Dicono quante righe
 * restano e restano impostate cambiando periodo. Il Confronto a scelta ha la sua tendina di
 * categoria accanto alla ricerca.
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

let FINE = null;
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = FINE = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  const compra = (g, forn, desc, cat, sub, unita, p, qty) => DATA.acquisti.push({ numero: desc + g, data: giorno(g),
    idSdi: "SDI-" + desc + "-" + g, fornitore: forn, totale: p * qty,
    righe: [{ prodotto: desc, descrizione: desc, categoria: cat, sottocategoria: sub, unita, qty, prezzo_unitario: p, totale: p * qty }] });
  /* 20 serie di frutta e verdura da due fornitori, due acquisti l'una a prezzi diversi */
  for (let i = 1; i <= 10; i++) {
    compra(12, "ORTO NORD SRL", "MELE " + i, "Ortofrutta", "Frutta", "KG", 1, 10);
    compra(2, "ORTO NORD SRL", "MELE " + i, "Ortofrutta", "Frutta", "KG", 1 + i / 10, 10);
    compra(12, "ORTO SUD SRL", "LATTUGA " + i, "Ortofrutta", "Ortaggi da foglia", "KG", 1, 10);
    compra(2, "ORTO SUD SRL", "LATTUGA " + i, "Ortofrutta", "Ortaggi da foglia", "KG", 1 + i / 100, 10);
  }
  /* due serie con un benchmark scritto a mano, e un prezzo anomalo */
  compra(20, "OLEIFICIO PROVA", "OLIO PROVA", "Dispensa", "Grassi e oli", "LT", 8, 5);
  compra(20, "CANTINA PROVA", "VINO PROVA", "Bevande", "Vini e spumanti", "PZ", 5, 6);
  compra(20, "DOLCI SPA", "CREMA PROVA", "Gelateria e dessert", "Semilavorati e decorazioni", "KG", 3, 2);
  /* D-128: «Tutte le variazioni» si rifa' dalle righe del periodo, quindi le tre serie hanno anche
     il loro secondo acquisto, al prezzo nuovo */
  compra(3, "OLEIFICIO PROVA", "OLIO PROVA", "Dispensa", "Grassi e oli", "LT", 9, 5);
  compra(3, "CANTINA PROVA", "VINO PROVA", "Bevande", "Vini e spumanti", "PZ", 5.5, 6);
  compra(3, "DOLCI SPA", "CREMA PROVA", "Gelateria e dessert", "Semilavorati e decorazioni", "KG", 12.6, 2);
  const serie = (prodotto, fornitore, unita, extra) => Object.assign({ prodotto, fornitore, unita,
    prezzo_iniziale: 8, prezzo_attuale: 9, data_iniziale: giorno(20), data: giorno(3), forniture: 2, euro_periodo: 85,
    impatto_euro: 5, scostamento_pct: 12.5, severita: "media", attivo: true,
    storia: [{ d: giorno(20), fino: giorno(10), p: 8, n: 1 }, { d: giorno(3), fino: giorno(3), p: 9, n: 1 }] }, extra || {});
  DATA.alert_prezzi.push(serie("OLIO PROVA", "OLEIFICIO PROVA", "LT"), serie("VINO PROVA", "CANTINA PROVA", "PZ"),
    serie("CREMA PROVA", "DOLCI SPA", "KG", { scostamento_pct: 320, severita: "alta", prezzo_iniziale: 3, prezzo_attuale: 12.6 }));
  /* le macro arrivano col payload vero (config/merceologia.json); il seed non le ha, e senza
     macro il benchmark (D-098) non sa che cosa e' merce */
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, { macro: { mappa: { Ortofrutta: "FOOD",
    Dispensa: "FOOD", "Gelateria e dessert": "FOOD", Bevande: "BEVERAGE" }, ordine: [], non_classificato: "NON CLASSIFICATO" } });
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const errori = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, url: "http://localhost/",
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.PREZZI_BASE_DB = { "OLIO PROVA|OLEIFICIO PROVA|LT": 8, "VINO PROVA|CANTINA PROVA|PZ": 5 };
    w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
  } });
const w = dom.window;

w.addEventListener("load", async () => {
  const D = w.document;
  const pausa = ms => new Promise(r => setTimeout(r, ms));
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='alert']").click();
  const barra = id => D.querySelector(".al-filtro[data-filtro='" + id + "']");
  const q = id => barra(id).querySelector("[data-filtro-q]");
  const sel = id => barra(id).querySelector("[data-filtro-cat]");
  const scrivi = (id, v) => { q(id).value = v; q(id).dispatchEvent(new w.Event("input")); };
  const scegli = (id, v) => { sel(id).value = v; sel(id).dispatchEvent(new w.Event("change")); };
  const visibili = id => [...D.getElementById(id).querySelectorAll("[data-fq]")].filter(el => !el.hidden);
  const nomi = id => visibili(id).map(el => el.textContent);

  const liv = (id, k) => barra(id).querySelector("select[data-liv='" + k + "']");
  const opz = (id, k) => [...liv(id, k).options].map(o => o.textContent);
  const tx = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";

  /* «Tutte le variazioni di prezzo» si carica all'apertura (11/10, richiesta del cliente): aprendo Alert
     c'e' il titolo col conteggio, nient'altro; al clic arrivano righe e barra */
  const sezVar = () => D.getElementById("al-var");
  ok(sezVar() && !sezVar().open && !barra("al-var") && !sezVar().querySelector("[data-fq]")
    && /^nel periodo scelto · si carica all'apertura$/.test(tx(sezVar().querySelector(".sez-m"))),
    "aprendo Alert, «Tutte le variazioni di prezzo» ha solo il titolo: nessuna riga, nessuna barra, «si carica all'apertura»");
  sezVar().querySelector("summary").click();
  if (!sezVar().open) sezVar().open = true;
  await pausa(30);
  ok(sezVar().open && barra("al-var") && sezVar().querySelectorAll("[data-fq]").length > 0
    && /^\d+ prodott[oi] nel periodo$/.test(tx(sezVar().querySelector(".sez-m"))),
    "al clic si apre e si carica: righe, barra, e nel titolo resta il conteggio");
  /* le variazioni PER GRUPPO (01/11): i prodotti dello stesso gruppo piu' piccolo in una riga sola, con variazioni, aumento, impatto e score */
  const gvRighe = [...sezVar().querySelectorAll("[data-gv-corpo] table.al-gv-t tbody tr")];
  const cel = r => [...r.querySelectorAll("td")].map(tx), eurN = t => Number(t.replace(/[^\d,-]/g, "").replace(",", ".")) || 0;
  ok(gvRighe.length >= 2 && gvRighe.length <= 25 && gvRighe.reduce((t, r) => t + Number(cel(r)[1]), 0) > gvRighe.length,
    "il riquadro «Per gruppo di acquisto» ha una riga per gruppo che raccoglie più prodotti (" + gvRighe.length + " gruppi)");
  ok(gvRighe.every(r => { const c = cel(r); return /^\d+$/.test(c[1]) && /^\d+ ↑ · \d+ ↓$/.test(c[2]) && /^[+−]?[\d,]+%$|^—$/.test(c[3]) && /%$/.test(c[4]) && /€/.test(c[5]) && /€/.test(c[6]); }),
    "...ogni riga ha prodotti, variazioni (↑ rincari, ↓ ribassi), aumento medio e totale, impatto e spesa");
  ok(gvRighe.every(r => { const m = cel(r)[7].match(/^(\d+) \/ 100/); return cel(r)[7] === "—" || (m && +m[1] >= 0 && +m[1] <= 100); }), "...e uno score da 0 a 100 (o «—» se ci sono troppo pochi acquisti)");
  ok(gvRighe.every((r, i, v) => !i || eurN(cel(v[i - 1])[5]) >= eurN(cel(r)[5])), "...ordinate per impatto in euro, dal più alto");
  /* le intestazioni dei gruppi si cliccano: per Spesa dal più alto, un secondo clic inverte; per Gruppo dalla A */
  const gvOrd = i => { const b = sezVar().querySelector("[data-gv-ord='" + i + "']"); b.click(); return [...sezVar().querySelectorAll("[data-gv-corpo] table.al-gv-t tbody tr")]; };
  let gr = gvOrd(6);
  ok(gr.every((r, i, v) => !i || eurN(cel(v[i - 1])[6]) >= eurN(cel(r)[6])), "clic su «Spesa»: i gruppi si ordinano per spesa, dal più alto");
  gr = gvOrd(6);
  ok(gr.every((r, i, v) => !i || eurN(cel(v[i - 1])[6]) <= eurN(cel(r)[6])), "...un secondo clic inverte l'ordine");
  gr = gvOrd(0);
  ok(gr.every((r, i, v) => !i || cel(v[i - 1])[0].localeCompare(cel(r)[0], "it") <= 0), "clic su «Gruppo»: ordine alfabetico");
  gvOrd(5); gvOrd(5);
  /* ALERT (03/11, 05/11): aumenti da +0,01 € nel periodo della barra in alto, una riga per prodotto con grafico e confronto */
  const sezAum = () => D.getElementById("al-aum");
  ok(!!sezAum() && /Alert/.test(tx(sezAum().querySelector(".sez-t"))), "«Alert»: la sezione si chiama Alert");
  sezAum().open = true; sezAum().dispatchEvent(new w.Event("toggle")); await pausa(30);
  const aumRighe = () => [...sezAum().querySelectorAll("table.al-aum-t tbody tr")];
  ok(!sezAum().querySelector("[data-aum-w]") && !/Quando/.test(sezAum().textContent), "...niente barra del tempo: vale il periodo scelto in alto");
  ok(aumRighe().length > 0 || /Nessun aumento/.test(sezAum().textContent), "...aperta mostra gli aumenti del periodo (o dice che non ce ne sono)");
  if (aumRighe().length) {
    const celA = r => [...r.querySelectorAll("td")].map(tx);
    ok(aumRighe().every(r => r.querySelectorAll("td").length === 10 && r.querySelector("svg") && r.querySelector("[data-aum-apri]")), "...ogni riga: prodotto, fornitore, grafico, prima → ora, aumento, su medio, su minimo, acquisti, data, scheda");
    ok(aumRighe().every(r => { const c = celA(r); return /\+[\d,]+%\s*(lieve|media|alta)/.test(c[4]); }), "...ogni riga ha l'aumento in % con l'etichetta di gravità");
    ok(aumRighe().every(r => { const c = celA(r), pct = Number(c[4].match(/\+([\d.,]+)%/)[1].replace(/\./g, "").replace(",", ".")); const g = /alta/.test(c[4]) ? "alta" : /media/.test(c[4]) ? "media" : "lieve"; return g === (pct >= 18 ? "alta" : pct >= 5 ? "media" : "lieve") || Math.abs(pct - 18) < 0.06 || Math.abs(pct - 5) < 0.06; }), "...la gravità segue la soglia: lieve sotto il 5%, media dal 5%, alta dal 18%");
    sezAum().querySelector("[data-aum-ord='0']").click();
    const nomiA = aumRighe().map(r => tx(r.querySelector("td")));
    ok(nomiA.every((n, i, v) => !i || v[i - 1].localeCompare(n, "it") <= 0), "...clic su «Prodotto»: ordine alfabetico");
  }
  /* l'avviso fisso: c'e' finche' la sezione non e' stata aperta */
  ok(!D.getElementById("al-banner"), "...aperta la sezione, l'avviso fisso sparisce");
  /* CONTRASSEGNI DELL'ELENCO ACQUISTI (05/11): la spunta compariva ma non restava, e il conteggio saliva senza righe. La chiave di un prodotto contiene un NUL,
     che un attributo HTML trasforma in U+FFFD: il clic salvava la chiave alterata. */
  {
    const elenco = D.getElementById("al-elenco");
    elenco.open = true; elenco.dispatchEvent(new w.Event("toggle")); await pausa(30);
    w.localStorage.removeItem("mm_elenco_flag");
    const spunte = () => [...elenco.querySelectorAll("#ea-corpo [data-ea-flag]")];
    const testata = () => tx(elenco.querySelector("#ea-corpo .sd"));
    elenco.querySelector("#ea-q").value = ""; elenco.querySelector("#ea-q").oninput();
    /* D-262: nell'Elenco acquisti si cerca anche col nome della MACRO («beverage», non solo «bevande» che e' la categoria) */
    {
      const cerca = t => { const q = elenco.querySelector("#ea-q"); q.value = t; q.oninput(); return tx(elenco.querySelector("#ea-corpo")); };
      const tutti = cerca("");
      const nTutti = elenco.querySelectorAll("#ea-corpo tbody tr").length;
      const bev = cerca("beverage"), nBev = elenco.querySelectorAll("#ea-corpo tbody tr").length;
      ok(nBev > 0 && nBev < nTutti && /BEVERAGE/i.test(bev), "elenco acquisti: cercando «beverage» (la macro) escono i prodotti delle bevande (" + nBev + " su " + nTutti + ")");
      const cat = cerca("bevande"), nCat = elenco.querySelectorAll("#ea-corpo tbody tr").length;
      ok(nCat > 0 && nCat <= nBev, "…e il nome della categoria («bevande») funziona ancora (" + nCat + ")");
      const food = cerca("food"), nFood = elenco.querySelectorAll("#ea-corpo tbody tr").length;
      ok(nFood > 0 && nFood + nBev <= nTutti, "…e «food» da' i prodotti del cibo, senza quelli delle bevande (" + nFood + ")");
      cerca("");
      const sotto = [...elenco.querySelectorAll("#ea-corpo tbody tr td:nth-child(2) > div.p.sm")].map(tx);
      ok(sotto.length > 3 && sotto.every(t => /^.+ › .+$/.test(t)) && sotto.some(t => /^BEVERAGE › /i.test(t)), "ogni prodotto dice la sua macro e la sua categoria («Macro › Categoria»): " + sotto.slice(0, 2).join(" | "));
      cerca("");
    }
    ok(spunte().length >= 3, "contrassegni: l'elenco ha prodotti con la loro spunta (" + spunte().length + ")");
    for (const i of [0, 2]) { const c = spunte()[i]; c.checked = true; c.onchange(); }
    ok(spunte().filter(c => c.checked).length === 2 && /2 contrassegnati/.test(testata()), "...due clic: due spunte accese e «2 contrassegnati» (" + testata() + ")");
    ok(Object.keys(JSON.parse(w.localStorage.getItem("mm_elenco_flag"))).every(k => k.indexOf(" ") >= 0 && k.indexOf("�") < 0), "...la chiave salvata è quella vera, senza il carattere sostitutivo");
    elenco.querySelector("#ea-solo").checked = true; elenco.querySelector("#ea-solo").onchange();
    ok(spunte().length === 2 && spunte().every(c => c.checked), "...«solo contrassegnati» mostra proprio quei due, con la spunta");
    w.localStorage.setItem("mm_elenco_flag", JSON.stringify(Object.fromEntries(Object.keys(JSON.parse(w.localStorage.getItem("mm_elenco_flag"))).map(k => [k.replace(/ /g, "�"), "x"]))));
    elenco.querySelector("#ea-solo").onchange();
    ok(spunte().length === 2 && spunte().every(c => c.checked), "...anche i contrassegni già salvati con la chiave alterata tornano a vedersi");
    w.localStorage.setItem("mm_elenco_flag", JSON.stringify({ "A NON ESISTE KG": "NON ESISTE › KG" }));
    elenco.querySelector("#ea-solo").onchange();
    ok(/NON ESISTE/.test(tx(elenco.querySelector("#ea-corpo"))) && /senza acquisti nel periodo/.test(testata()), "...un contrassegnato senza acquisti nel periodo si vede lo stesso, con la sua spunta per toglierlo");
    spunte()[0].checked = false; spunte()[0].onchange();
    ok(!spunte().length && JSON.parse(w.localStorage.getItem("mm_elenco_flag"))["A NON ESISTE KG"] === undefined, "...toglierla lo elimina dalla memoria");
    elenco.querySelector("#ea-solo").checked = false; elenco.querySelector("#ea-solo").onchange();
    w.localStorage.removeItem("mm_elenco_flag");
    /* D-264: macro a scelta multipla, ordine crescente, quote, cumulata, taglio «il N% degli acquisti», CSV */
    {
      const ea = elenco.querySelector("#ea-corpo"), M = w.MEDUZA;
      const num = t => parseFloat(String(t).replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", "."));
      const righe = () => [...ea.querySelectorAll("tbody tr")].filter(r => r.querySelector("[data-ea-flag]") && r.querySelector(".ea-sp"));
      const spese = () => righe().map(r => num(tx(r.querySelector(".ea-sp"))));
      const quote = () => righe().map(r => num(tx(r.querySelector(".ea-pq"))));
      const cum = () => righe().map(r => r.querySelector(".ea-pc") ? num(tx(r.querySelector(".ea-pc"))) : null);
      const imposta = (id, v) => { const e = elenco.querySelector("#" + id); e.value = v; (e.onchange || e.oninput).call(e); };
      const macroBtn = m => elenco.querySelector("[data-ea-macro='" + m + "']");
      const somma = a => a.reduce((x, y) => x + y, 0);
      imposta("ea-q", ""); imposta("ea-taglio", ""); imposta("ea-minp", ""); imposta("ea-ord", "spesa");
      macroBtn("").click();
      const macros = [...elenco.querySelectorAll("button[data-ea-macro]")].map(b => b.dataset.eaMacro).filter(Boolean);
      ok(macros.length >= 2 && /Tutte le macro/.test(tx(macroBtn(""))), "una macro per bottone (" + macros.join(", ") + ") e «Tutte le macro»");
      ok(macros.every(m => /€/.test(tx(macroBtn(m))) && /%/.test(tx(macroBtn(m)))), "ogni macro dice la sua spesa e la sua quota sul totale");
      const tuttiN = righe().length, sTot = somma(spese());
      ok(spese().every((v, i, a) => i === 0 || a[i - 1] >= v), "di partenza: dal più alto al più basso (" + tuttiN + " prodotti)");
      ok(Math.abs(somma(quote()) - 100) < 1.5 + tuttiN * 0.05, "le quote sommano 100% sul totale degli acquisti (" + somma(quote()).toFixed(1) + ")");
      ok(cum().every((v, i, a) => v != null && (i === 0 || a[i - 1] <= v + 0.11)) && Math.abs(cum()[cum().length - 1] - 100) < 0.2, "la % cumulata cresce fino al 100% (" + cum().slice(0, 3).join(", ") + " … " + cum()[cum().length - 1] + ")");
      imposta("ea-ord", "spesa_su");
      ok(spese().length === tuttiN && spese().every((v, i, a) => i === 0 || a[i - 1] <= v) && !righe().some(r => r.querySelector(".ea-pc")), "ordine «dal più basso»: crescente, e senza la cumulata (non avrebbe senso)");
      imposta("ea-ord", "spesa");
      /* due macro insieme */
      const due = macros.slice(0, 2);
      due.forEach(m => macroBtn(m).click());
      const dueSomma = somma(spese());
      const dueN = righe().length;
      ok(dueN > 0 && elenco.querySelectorAll("button[data-ea-macro].on").length === 2 && (macros.length < 3 ? dueN === tuttiN : dueN < tuttiN), "scelte due macro (" + due.join(" + ") + "): restano solo i loro prodotti (" + dueN + " su " + tuttiN + ")");
      macroBtn(due[1]).click();
      const unaN = righe().length;
      ok(unaN > 0 && unaN < tuttiN && elenco.querySelectorAll("button[data-ea-macro].on").length === 1 && righe().every(r => tx(r.querySelector("td:nth-child(2) > div.p.sm")).indexOf(M.nomeVoce("macro", due[0]) + " ›") === 0),
        "scelta una macro (" + due[0] + "): restano i suoi prodotti (" + unaN + " su " + tuttiN + ") e nessun altro");
      macroBtn(due[1]).click();
      ok(righe().every(r => due.some(m => tx(r.querySelector("td:nth-child(2) > div.p.sm")).indexOf(M.nomeVoce("macro", m) + " ›") === 0)), "…e tutti sono di quelle due macro");
      ok(Math.abs(somma(quote()) - 100) < 1.5 + righe().length * 0.05, "la quota si ricalcola sul totale delle due macro: torna a 100% (" + somma(quote()).toFixed(1) + ")");
      ok(/del totale di /.test(tx(ea.querySelector(".sd"))), "la testata dice su quale totale sono le quote");
      imposta("ea-ord", "spesa_su");
      ok(spese().every((v, i, a) => i === 0 || a[i - 1] <= v), "le due macro in ordine crescente di importo");
      imposta("ea-ord", "spesa");
      /* il taglio: il 70% degli acquisti, su tutto */
      macroBtn("").click();
      imposta("ea-taglio", "70");
      const n70 = righe().length, c70 = cum();
      ok(n70 > 0 && n70 < tuttiN && c70[c70.length - 1] >= 69.9 && (c70.length < 2 || c70[c70.length - 2] < 70), "«il 70% degli acquisti» su tutto: " + n70 + " prodotti su " + tuttiN + ", l'ultimo porta la cumulata a " + c70[c70.length - 1] + "% e il penultimo è sotto il 70 (" + c70[c70.length - 2] + ")");
      ok(/fanno il 70% degli acquisti/.test(tx(ea.querySelector(".sd"))) && /restano fuori/.test(tx(ea.querySelector(".sd"))), "la testata dice «fanno il 70%» e quanti prodotti restano fuori");
      ok(somma(spese()) / sTot * 100 >= 69.9, "la spesa dei prodotti mostrati è almeno il 70% del totale (" + (somma(spese()) / sTot * 100).toFixed(1) + "%)");
      /* il taglio su macro scelte: il 70% DI QUELLE MACRO, non del totale */
      due.forEach(m => macroBtn(m).click());
      const nM = righe().length, cM = cum();
      ok(nM > 0 && cM[cM.length - 1] >= 69.9 && (cM.length < 2 || cM[cM.length - 2] < 70) && somma(spese()) / dueSomma * 100 >= 69.9, "il 70% su due macro è il 70% DI QUELLE macro: " + nM + " prodotti, " + (somma(spese()) / dueSomma * 100).toFixed(1) + "% del loro totale");
      imposta("ea-taglio", "100");
      const n100 = righe().length;
      imposta("ea-taglio", "");
      ok(n100 === righe().length, "taglio al 100% = tutti i prodotti delle macro scelte (" + n100 + ")");
      /* quota minima */
      macroBtn("").click();
      imposta("ea-minp", "2");
      ok(righe().length > 0 && righe().length < tuttiN && quote().every(v => v >= 1.9), "quota minima 2%: restano i prodotti che pesano almeno il 2% (" + righe().length + ")");
      imposta("ea-minp", "");
      /* il CSV */
      /* il Blob lo costruisce la pagina: per leggerne il testo lo si sostituisce con un finto che tiene i pezzi (JSDOM non ha Blob.text) */
      let csvPezzi = null; const BlobVero = w.Blob, crea = w.URL.createObjectURL, rev = w.URL.revokeObjectURL, click0 = w.HTMLAnchorElement.prototype.click;
      w.Blob = function (pezzi) { csvPezzi = pezzi; return new BlobVero(pezzi); };
      w.URL.createObjectURL = () => "blob:prova"; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = function () {};
      elenco.querySelector("[data-ea-csv]").click(); await pausa(1100);
      w.Blob = BlobVero; w.URL.createObjectURL = crea; w.URL.revokeObjectURL = rev; w.HTMLAnchorElement.prototype.click = click0;
      const testoCsv = csvPezzi ? csvPezzi.join("") : "";
      ok(testoCsv.indexOf("Prodotto;Macro;Categoria;Fornitori;Unità;Quantità;Più basso;Più alto;Medio;Spesa;% del totale;% cumulata") === 1 && testoCsv.split("\r\n").length === tuttiN + 1, "il CSV ha le colonne (con le quote) e una riga per prodotto (" + (testoCsv.split("\r\n").length - 1) + ")");
      imposta("ea-q", ""); imposta("ea-taglio", ""); imposta("ea-minp", "");
      ok(righe().length === tuttiN, "tolti i filtri tornano tutti i prodotti");
    }
  }
  ok(["al-bench", "al-var"].every(id => barra(id) && q(id)) && !D.getElementById("al-base"),
    "ogni sezione con un elenco ha la sua barra: Benchmark e Tutte le variazioni; «Variazioni rispetto al prezzo-base» non c'è più");
  ok(/Cerca categoria, micro-categoria, prodotto o fornitore/.test(q("al-bench").placeholder),
    "benchmark: una barra sola per categoria, micro-categoria, prodotto e fornitore");

  /* BENCHMARK (D-113): tutti i prodotti del periodo, divisi per categoria. Le categorie sono
     chiuse: le righe si contano dalla testata, e si disegnano aprendo o cercando. */
  /* la sezione si ridisegna a ogni cambio di periodo: si ricerca ogni volta */
  const sezB = () => D.getElementById("al-bench");
  const totB = +tx(sezB().querySelector(".sez-m")).match(/^([\d.]+) prodott/)[1].replace(/\./g, "");
  const catOrto = [...sezB().querySelectorAll("details.bn-cat")].find(d => tx(d.querySelector(".bn-cat-t b")) === "Ortofrutta");
  const nOrto = catOrto ? +tx(catOrto.querySelector(".bn-cat-m")).match(/^(\d+) prodott/)[1] : 0;
  ok(nOrto >= 20 && totB > nOrto && !sezB().querySelectorAll("tr[data-fq]").length,
    "benchmark: " + totB + " prodotti, " + nOrto + " di frutta e verdura; categorie chiuse, nessuna riga disegnata");
  /* la lista sotto la barra: l'albero intero e i fornitori */
  const sugB = () => [...D.querySelectorAll("#bn-sug .pv-nodo")];
  const nodo = (nome, lab) => sugB().find(el => tx(el.querySelector("b")) === nome && (!lab || tx(el).indexOf(lab + " ·") >= 0));
  q("al-bench").focus();
  const sOrto = nodo("Ortofrutta", "Categoria"), sFrutta = nodo("Frutta", "Sottocategoria");
  ok(!D.getElementById("bn-sug").hidden && nodo("FOOD", "Macro") && sOrto && new RegExp("Categoria · " + nOrto + "$").test(tx(sOrto))
    && sFrutta && /padding-left:42px/.test(sFrutta.getAttribute("style") || "") && nodo("ORTO NORD SRL", "Fornitore")
    && /Fornitori/.test(tx(D.getElementById("bn-sug"))),
    "entrando nella barra: l'albero intero rientrato per livello (FOOD › Ortofrutta (" + nOrto + ") › Frutta) e poi i fornitori");
  const scegliNodo = (cerca, nome, lab) => {
    q("al-bench").focus();
    scrivi("al-bench", cerca);
    const el = nodo(nome, lab);
    if (el) el.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    return !!el;
  };
  const visB = () => [...sezB().querySelectorAll("tr[data-fq]")].filter(el => !el.hidden);
  const nomiB = () => visB().map(el => el.textContent);
  const conta = () => tx(barra("al-bench").querySelector("[data-filtro-n]"));

  scrivi("al-bench", "orto sud");
  ok(visB().length === 10 && nomiB().every(t => /LATTUGA/.test(t)) && conta() === "10 di " + totB,
    "cercando il fornitore «orto sud»: le 10 lattughe, la categoria si apre da sola, «10 di " + totB + "» (" + conta() + ")");
  scrivi("al-bench", "lattugà 7");
  ok(visB().length === 1 && /LATTUGA 7/.test(nomiB()[0]), "piu' parole, accenti ignorati: «lattugà 7» trova LATTUGA 7");
  scrivi("al-bench", "ortaggi da foglia");
  ok(visB().length >= 10 && visB().every(el => el.dataset.fs === "Ortaggi da foglia"), "si cerca anche scrivendo la sottocategoria");
  scrivi("al-bench", "");
  ok(scegliNodo("frutta", "Frutta", "Sottocategoria") && q("al-bench").value === ""
    && /Sottocategoria Frutta/.test(tx(D.getElementById("bn-sel"))), "scelta dalla lista: la sottocategoria Frutta diventa un chip, il campo si svuota");
  scrivi("al-bench", "orto nord");
  ok(visB().length === 10 && nomiB().every(t => /MELE/.test(t)), "chip Frutta + «orto nord»: le mele");
  scrivi("al-bench", "");
  sezB().querySelector("#bn-sel [data-bn-x]").click();
  ok(scegliNodo("foglia", "Ortaggi da foglia", "Sottocategoria"), "chip Ortaggi da foglia");
  scrivi("al-bench", "orto nord");
  ok(!visB().length && /Nessun prodotto corrisponde/.test(tx(D.getElementById("bn-corpo"))),
    "Ortaggi da foglia + un fornitore che non li vende: nessuna riga, e lo dice");
  scrivi("al-bench", "");
  ok(scegliNodo("frutta", "Frutta", "Sottocategoria") && visB().length >= 20
    && visB().every(el => el.dataset.fs === "Frutta" || el.dataset.fs === "Ortaggi da foglia")
    && visB().some(el => el.dataset.fs === "Frutta") && visB().some(el => el.dataset.fs === "Ortaggi da foglia"),
    "due sottocategorie scelte = l'una o l'altra: frutta e ortaggi da foglia insieme (" + visB().length + ")");
  ok(scegliNodo("orto sud", "ORTO SUD SRL", "Fornitore") && visB().length === 10 && nomiB().every(t => /LATTUGA/.test(t)),
    "una categoria e un fornitore = tutte e due: le lattughe di ORTO SUD");
  /* cambiando periodo le scelte restano */
  D.querySelector("#per button[data-k='180']").click();
  ok(D.querySelectorAll("#bn-sel .pv-chip").length === 3 && visB().length === 10 && nomiB().every(t => /LATTUGA/.test(t)),
    "cambiando periodo (Semestre) le scelte restano impostate e applicate");
  D.querySelector("#al-bench [data-bn-reset]").click();
  ok(!D.querySelectorAll("#bn-sel .pv-chip").length && !visB().length && conta() === "", "«✕ Tutto» toglie scelte e ricerca");
  D.querySelector("#per button[data-k='90']").click();
  scrivi("al-bench", "zzz");
  ok(!visB().length && /Nessun prodotto corrisponde/.test(tx(D.getElementById("bn-corpo"))) && conta() === "0 di " + totB,
    "nessun risultato: lo dice, «0 di " + totB + "»");
  /* la ricerca resta cambiando periodo */
  scrivi("al-bench", "orto nord");
  D.querySelector("#per button[data-k='180']").click();
  ok(q("al-bench").value === "orto nord" && visB().length === 10 && nomiB().every(t => /MELE/.test(t)),
    "cambiando periodo (Semestre) la ricerca resta impostata e applicata");
  scrivi("al-bench", "");
  D.querySelector("#per button[data-k='90']").click();

  /* i benchmark scritti a mano sono nella stessa sezione (D-113), anche su prodotti comprati una
     volta sola e sempre allo stesso prezzo (olio, vino) */
  scrivi("al-bench", "oleificio");
  ok(visB().length === 1 && /OLIO PROVA/.test(nomiB()[0]) && /8,00 €\s*a mano/.test(tx(visB()[0].cells[2])),
    "benchmark a mano: «oleificio» trova l'olio, col suo benchmark 8,00 € «a mano»");
  scrivi("al-bench", "");
  const vino = () => visB().find(el => /VINO PROVA/.test(el.textContent));
  ok(scegliNodo("bevande", "Bevande", "Categoria") && visB().length > 1 && visB().every(el => el.dataset.fc === "Bevande")
    && vino() && /a mano/.test(tx(vino().cells[2])) && visB().filter(el => /a mano/.test(tx(el.cells[2]))).length === 1
    && /1 a mano/.test(tx(D.querySelector("#al-bench details.bn-cat .bn-cat-m"))),
    "categoria Bevande: tutte le bevande col loro benchmark, il vino «a mano» accanto agli altri, e la testata conta «1 a mano»");
  D.querySelector("#al-bench [data-bn-reset]").click();

  /* D-101: la vista per livelli resta in Tutte le variazioni */
  ok(["macro", "cat", "sub", "grp", "zona"].every(k => liv("al-var", k))
    && /MACRO.*CATEGORIA.*SOTTOCATEGORIA.*MICRO-CATEGORIA.*SOTTOGRUPPO/.test(barra("al-var").textContent),
    "tutte le variazioni: vista per livelli macro › categoria › sottocategoria › micro-categoria › sottogruppo");

  /* Tutte le variazioni (D-100): anche il +320% e' una riga come le altre, e si cerca per categoria */
  ok(opz("al-var", "cat").some(t => /Gelateria e dessert/.test(t)), "tutte le variazioni: la vista ha la categoria del +320%");
  scrivi("al-var", "dolci");
  ok(visibili("al-var").some(el => /CREMA PROVA/.test(el.textContent)) && visibili("al-var").every(el => /DOLCI SPA/.test(el.textContent)),
    "tutte le variazioni: cercando il fornitore resta la sua riga");
  scrivi("al-var", "gelateria");
  ok(visibili("al-var").length >= 1 && visibili("al-var").every(el => el.dataset.fc === "Gelateria e dessert"),
    "tutte le variazioni: si cerca anche scrivendo la categoria («gelateria»)");
  scrivi("al-var", "");
  ok(!D.getElementById("al-sosp") && !/Prezzi anomali/.test(D.getElementById("s-alert").textContent),
    "niente piu' «Da verificare» ne' «Prezzi anomali»: nessun limite del 150%");

  /* richiusa, e ridisegnata da un cambio di periodo: torna da caricare */
  sezVar().open = false;
  await pausa(30);
  D.querySelector("#per button[data-k='90']").click();
  ok(!sezVar().open && !barra("al-var") && !sezVar().querySelector("[data-fq]"),
    "richiusa, al cambio di periodo «Tutte le variazioni» resta chiusa e non caricata");

  /* Ricerca unica in cima: la stessa parola in ogni sezione, si aprono quelle che trovano. Una parola da
     cercare carica anche «Tutte le variazioni»: senza, la ricerca la salterebbe senza dirlo */
  const gq = D.getElementById("al-cerca");
  ok(!!gq && /prodotto, categoria o fornitore/.test(gq.placeholder), "in cima c'e' la ricerca unica di Alert prezzi");
  gq.focus();
  gq.value = "oleificio"; gq.dispatchEvent(new w.Event("input"));
  ok(q("al-var").value === "oleificio" && q("al-bench").value === "oleificio", "la parola arriva nella barra di ogni sezione");
  ok(visibili("al-var").length === 1 && /OLIO PROVA/.test(nomi("al-var")[0]) && D.getElementById("al-var").open
    && D.getElementById("al-bench").open && visB().length === 1 && /OLIO PROVA/.test(nomiB()[0]) && D.getElementById("bn-sug").hidden,
    "le sezioni che trovano qualcosa si aprono, con le sole righe giuste; la lista del benchmark resta chiusa");
  ok(/^2 righe in 2 sezioni$/.test(D.getElementById("al-cerca-n").textContent), "e dice quante righe in quante sezioni: «"
    + D.getElementById("al-cerca-n").textContent + "»");
  D.querySelector("#per button[data-k='180']").click();
  ok(D.getElementById("al-cerca").value === "oleificio" && visibili("al-var").length === 1, "cambiando periodo la ricerca unica resta");
  const gq2 = D.getElementById("al-cerca");
  gq2.value = ""; gq2.dispatchEvent(new w.Event("input"));
  ok(q("al-var").value === "" && D.getElementById("al-cerca-n").textContent === "", "svuotata, si svuotano tutte");

  /* D-128: «Tutte le variazioni» segue il periodo scelto in alto. Negli ultimi 10 giorni l'olio ha un
     acquisto solo (il secondo, a 9 €): nel periodo non e' cambiato, quindi non c'e'. Col periodo
     largo torna, da 8 a 9. */
  const giornoT = g => { const d = new Date(FINE + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  D.getElementById("d-da").value = giornoT(10); D.getElementById("d-a").value = FINE; D.getElementById("d-go").click();
  await pausa(30);
  sezVar().open = true;
  await pausa(30);
  const olio = () => [...sezVar().querySelectorAll("tbody tr")].find(tr => /OLIO PROVA/.test(tr.textContent));
  ok(!olio() && /dal \d\d\/\d\d\/\d{4} al \d\d\/\d\d\/\d{4}/.test(tx(sezVar().querySelector(".sez-b .sd")))
    && /^\d+ prodott[oi] nel periodo$/.test(tx(sezVar().querySelector(".sez-m"))),
    "ultimi 10 giorni: l'olio (un acquisto solo nel periodo) non c'è, e la sezione dice il periodo");
  D.querySelector("#per button[data-k='90']").click();
  await pausa(30);
  if (!sezVar().open) sezVar().open = true;
  await pausa(30);
  ok(olio() && /8,00/.test(olio().textContent) && /9,00/.test(olio().textContent) && /\+12,5%/.test(olio().textContent),
    "90 giorni: l'olio torna, 8,00 → 9,00 (+12,5%), dalle righe del periodo");
  sezVar().open = false;
  await pausa(30);

  /* Confronto a scelta: tendina di categoria */
  const cfrSel = D.querySelector("[id^='al-cfr-'][id$='-cat']");
  const cfrInp = D.querySelector("[id^='al-cfr-'][id$='-inp']");
  const sug = D.querySelector("[id^='al-cfr-'][id$='-sug']");
  ok(!!cfrSel && [...cfrSel.options].some(o => /Ortaggi da foglia/.test(o.textContent)), "confronto: c'e' la tendina di categoria accanto alla ricerca");
  cfrSel.value = "s:Ortofrutta|Ortaggi da foglia"; cfrSel.dispatchEvent(new w.Event("change"));
  const voci = [...sug.querySelectorAll("[data-i]")].map(e => e.textContent);
  ok(sug.style.display === "block" && voci.length >= 10 && voci.every(t => /Ortaggi da foglia/.test(t)),
    "confronto: scelta la sottocategoria, la lista mostra i suoi articoli anche senza scrivere (" + voci.length + ")");
  cfrInp.value = "lattuga 3"; cfrInp.dispatchEvent(new w.Event("input"));
  ok([...sug.querySelectorAll("[data-i]")].length === 1, "confronto: categoria e parole insieme");

  /* a schedine (telefono) una riga nascosta resta nascosta */
  ok(/tr\[hidden\][^{]*\{display:none!important\}/.test(D.querySelector("style").textContent),
    "CSS: tr[hidden] vince su tr{display:block} delle schedine");

  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nFILTRI ALERT KO — " + ko + "/" + n : "\nFILTRI ALERT OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
});
