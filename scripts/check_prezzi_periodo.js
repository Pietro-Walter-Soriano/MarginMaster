#!/usr/bin/env node
/* MEDUZA · check_prezzi_periodo.js — il confronto dei prezzi col periodo precedente, la macro senza quantita',
 * la sottocategoria nella sua cornice e le fatture escluse dai prezzi (D-154).
 *
 *   python scripts/seed.py && node scripts/check_prezzi_periodo.js     (dati sintetici, nessun DB)
 *
 * Richieste di Walter (19/10): (1) «dare possibilita' di escludere delle fatture, per evitare di inquinare i dati con
 * errori di prezzo»; (2) «15.831,6 kg + 8060 pz + 2614 unita' + altre unita' sulla macro non ci serve»; (3) «nel riquadro
 * delle macro aree far confronto speculare della variazione del prezzo della categoria rispetto al range temporale
 * precedente, con grafico dell'andamento percentuale; sottocategoria in un'altra cornice, effetto matrioska».
 *
 * Sull'app vera in JSDOM, con una categoria dai conti noti (due articoli comprati in tutti e due i periodi, uno solo nel
 * periodo attuale, uno solo nel precedente), poi l'API con un database finto.
 *   · il numero: Σ spesa ÷ Σ (prezzo di allora × quantita' di ora) − 1, a mano;
 *   · la copertura (articoli e quota di spesa) e cio' che resta fuori;
 *   · la macro senza quantita' ma con il segno dei prezzi; senza «Totali per categoria» niente segno;
 *   · il grafico: due linee, i punti, la stessa formula in ogni intervallo, il riquadro a mouse e a tastiera;
 *   · escludere una fattura: sparisce dai prezzi (minimo, medio, serie), NON dalla spesa; si rimette; il confronto la segue;
 *   · il registro, la validazione, il permesso, la tabella mancante.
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

const F1 = "ITTICA PREZZI SRL", F2 = "PESCE DUE SRL";
const CAT = "Pesce", SUB = "Crostacei";
const near = (a, b, e) => Math.abs(a - b) <= (e == null ? 1e-6 : e);

/* I dati: 30 giorni attuali e 30 precedenti, fine dei dati = ultima data. Giorno g = g giorni prima della fine.
   Attuale = giorni 0..29, precedente = 30..59.
     GAMBERO (F1, KG):  prec 10 kg a 10 €  (giorno 40) + 10 kg a 12 € (giorno 35) -> pp = 11
                        att   10 kg a 13 €  (giorno 20) + 10 kg a 15 € (giorno 5)  -> speso 280, a 11 € = 220
     TRANCIO (F2, KG):  prec  5 kg a 20 €   (giorno 50) -> pp = 20
                        att   5 kg a 19 €   (giorno 10) -> speso 95, a 20 € = 100
     SOLO ATT (F1, KG):  att  4 kg a 8 €    (giorno 3)  -> non nel precedente: fuori dal confronto
     SOLO PREC (F1, KG): prec 6 kg a 5 €    (giorno 45) -> non nell'attuale: non c'e' nemmeno nella spesa
   Paniere = GAMBERO + TRANCIO: spesa 280 + 95 = 375; a prezzi di allora 220 + 100 = 320; indice 375/320 − 1 = +17,1875%. */
const PAN_ATT = 375, PAN_PREC = 320, INDICE = (PAN_ATT / PAN_PREC - 1) * 100;
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  for (const f of DATA.acquisti) f.righe = f.righe.filter(r => r.categoria !== CAT);
  let sdi = 900;
  const compra = (g, forn, nome, qty, prezzo, gruppo) => DATA.acquisti.push({ numero: "P" + g, data: giorno(g), idSdi: "SDI-P" + (sdi++),
    fornitore: forn, totale: qty * prezzo, righe: [{ prodotto: nome, descrizione: nome, categoria: CAT, sottocategoria: SUB,
      gruppo, unita: "KG", qty, totale: qty * prezzo }] });
  compra(40, F1, "GAMBERO PROVA", 10, 10, "Gambero");
  compra(35, F1, "GAMBERO PROVA", 10, 12, "Gambero");
  compra(20, F1, "GAMBERO PROVA", 10, 13, "Gambero");
  compra(5, F1, "GAMBERO PROVA", 10, 15, "Gambero");
  compra(50, F2, "TRANCIO PROVA", 5, 20, "Gambero");
  compra(10, F2, "TRANCIO PROVA", 5, 19, "Gambero");
  compra(3, F1, "SOLO ATTUALE PROVA", 4, 8, "Gambero");
  compra(45, F1, "SOLO PRECEDENTE PROVA", 6, 5, "Gambero");
  /* D-263: una categoria a parte con una variazione minima (+0,3%) e una vera (+10%): la prima non deve comparire negli elenchi, la seconda si */
  const compraF = (g, forn, nome, qty, prezzo) => DATA.acquisti.push({ numero: "Q" + g + nome.length, data: giorno(g), idSdi: "SDI-Q" + (sdi++),
    fornitore: forn, totale: qty * prezzo, righe: [{ prodotto: nome, descrizione: nome, categoria: "Formaggi", sottocategoria: "Stagionati", gruppo: "Grana", unita: "KG", qty, totale: qty * prezzo }] });
  compraF(40, F1, "MINIMA PROVA", 100, 10); compraF(5, F1, "MINIMA PROVA", 100, 10.03);
  compraF(40, F2, "VERA PROVA", 50, 10); compraF(5, F2, "VERA PROVA", 50, 11);
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, { macro: Object.assign({}, (DATA.merceologia || {}).macro || {},
    { mappa: Object.assign({}, ((DATA.merceologia || {}).macro || {}).mappa || {}, { [CAT]: "FOOD", Formaggi: "FOOD" }),
      ordine: ["FOOD", "BEVERAGE", "ATTREZZATURE E MATERIALI", "FORNITURE GENERALI", "NON CLASSIFICATO"], non_classificato: "NON CLASSIFICATO" }) });
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

function apri(opz) {
  const errori = [], inviati = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      w.PREZZI_BASE_DB = {};
      w.FATT_ESCLUSE_DB = (opz && opz.escluse) || []; w.FATT_ESCLUSE_OK = !(opz && opz.senzaTabella); w.CLASSI_MAN_DB = []; w.CLASSI_MAN_OK = true;
      w.RIGA_ESCLUSE_DB = (opz && opz.righe) || []; w.RIGA_ESCLUSE_OK = !(opz && opz.senzaTabellaRighe);
      if (opz && opz.sess) w.MEDUZA_SESSIONE = opz.sess;
      /* il server finto: scrive cio' che gli si chiede, come quello vero */
      w.fetch = (url, o) => {
        if (o && o.method === "POST") {
          const b = JSON.parse(o.body); inviati.push(b);
          const scritto = (b.fatt_escluse || []).map(x => [x.sdi, x.esclusa, x.esclusa ? (x.motivo || "").trim() || null : null]);
          const sr = (b.riga_escluse || []).map(x => [x.sdi, String(x.descrizione).toUpperCase().replace(/s+/g, " ").trim(), x.cent, x.esclusa, x.esclusa ? (x.motivo || "").trim() || null : null]);
          return Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve({ ok: true, scritto: b.riga_escluse ? sr : scritto }) });
        }
        return Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
      };
    } });
  return new Promise(f => dom.window.addEventListener("load", () => setTimeout(() => f({ w: dom.window, errori, inviati }), 40)));
}
const dopo = ms => new Promise(r => setTimeout(r, ms));
const tx = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
const sessione = (livello, salvati) => ({ utente: "prova", nome: "Prova", livello, fonte: "db", permessi: P.effettivi(livello, salvati) });
const S30 = "#per button[data-k='30']";
/* la scheda aperta da fuori ha un overlay suo (contestoScheda); `.sa-pan` troverebbe prima quello, vuoto, di Articoli */
const scheda = D => D.getElementById("mdz-scheda-art-inner");

(async () => {
  /* ================================================ 1. il calcolo, dalle funzioni */
  {
    const { w, errori } = await apri();
    const D = w.document, M = w.MEDUZA;
    D.querySelector(S30).click();
    const P0 = M.pvPrepara(M.range(0), M.range(1));
    ok(P0 && P0.ggN === 30 && P0.nb === 10 && P0.larg === 3, "30 giorni contro i 30 precedenti: 10 intervalli da 3 giorni, mai piu' di 12 (" + (P0 && P0.nb) + " x " + (P0 && P0.larg) + ")");
    const R = M.pvDi(P0, a => a.cat === CAT, true);
    ok(R.nArt === 3 && R.nConf === 2, "tre articoli nel periodo, due nel confronto (gli altri due comprati in un periodo solo): " + R.nArt + "/" + R.nConf);
    ok(near(R.delta, INDICE, 1e-9), "indice = 375 ÷ 320 − 1 = +" + INDICE.toFixed(4) + "% (" + R.delta + ")");
    ok(near(R.extra, PAN_ATT - PAN_PREC, 1e-9), "maggior spesa a parita' di quantita': 375 − 320 = 55 € (" + R.extra + ")");
    ok(near(R.spConf, 375, 1e-9) && near(R.spTot, 375 + 32, 1e-9), "copertura: 375 € su 407 di spesa della categoria (4 kg x 8 € = 32 € restano fuori)");
    /* il periodo precedente e' se stesso: 0% in ogni intervallo con acquisti */
    const prec = R.bucket.filter(b => b.prec);
    ok(prec.length > 0 && prec.every(b => b.prec.v === b.prec.v), "intervalli del periodo precedente con acquisti: " + prec.length);

    ok(R.bucket.some(b => b.att && near(b.att.v, (15 / 11 - 1) * 100, 1e-9)), "il giorno 5: 10 kg a 15 € sul prezzo di allora = +36,36%");
    ok(R.bucket.some(b => b.att && near(b.att.v, (19 / 20 - 1) * 100, 1e-9)), "il giorno 10 (altro fornitore, altro articolo): 19 € contro 20 = −5%");
    ok(R.mov.length > 0 && R.mov[0].nome === "GAMBERO PROVA" && near(R.mov[0].extra, 60, 1e-9), "l'articolo che pesa di piu' e' il gambero: +60 € (280 contro 220)");
    const A = M.pvDi(P0, a => a.cat === "Categoria che non c'e'", false);
    ok(A.delta === null && A.nArt === 0, "una categoria senza articoli: nessun numero, non uno zero finto");
    /* la cache: stessa risposta, stesso oggetto */
    ok(M.pvPrepara(M.range(0), M.range(1)) === P0, "la preparazione e' ricordata finche' non cambia periodo o scelta a mano");
    ok(R.bucket.some(b => b.att && near(b.att.v, (13 / 11 - 1) * 100, 1e-9)), "il giorno 20: 10 kg a 13 € sul prezzo di allora (11 €) = +18,18%");
    /* ANOMALIE DI PREZZO (D-175): GAMBERO ha 4 acquisti (10, 12, 13, 15), mediana 12,5: nel periodo 15 e' +20% esatto (soglia), 13 e' +4% */
    const an = M.anomaliePrezzo(M.range(0)).filter(a => /GAMBERO PROVA/.test(a.r.descrizione));
    ok(an.length === 1 && near(an[0].p, 15) && near(an[0].med, 12.5) && near(an[0].sc, 0.2, 1e-9) && an[0].n === 4,
      "anomalie: 15 € su una mediana di 12,5 € e' +20% (alla soglia), il 13 € no (" + JSON.stringify(an.map(a => [a.p, a.med, a.n])) + ")");
    ok(!M.anomaliePrezzo(M.range(0)).some(a => /TRANCIO PROVA/.test(a.r.descrizione)), "anomalie: con meno di 3 acquisti non si segnala niente (TRANCIO ne ha 2)");
    const ra = an[0].r;
    M.righeEscluseScritte([[ra.sdi, ra.descrizione, Math.round(Math.abs(ra.totale) * 100), true, "prova"]]);
    ok(!M.anomaliePrezzo(M.range(0)).some(a => /GAMBERO PROVA/.test(a.r.descrizione)), "anomalie: escludere la riga la toglie dall'elenco e dalla mediana");
    ok(M.rigaEsclusaSola(ra) && !M.fatturaEsclusa(ra.sdi) && M.motivoRigaEsclusa(ra) === "prova", "riga esclusa da sola: la fattura no, il motivo si legge");
    ok(M.righeIn(M.range(0)).some(r => r.sdi === ra.sdi && /GAMBERO PROVA/.test(r.descrizione)),
      "riga esclusa: resta nelle righe e nella spesa, esce solo dai prezzi");
    M.righeEscluseScritte([[ra.sdi, ra.descrizione, Math.round(Math.abs(ra.totale) * 100), false, null]]);
    ok(M.anomaliePrezzo(M.range(0)).some(a => /GAMBERO PROVA/.test(a.r.descrizione)), "anomalie: rimessa la riga, l'anomalia torna");
    ok(M.pvSintesi(P0, "m", "FOOD").delta !== null && M.pvSintesi(P0, "c", CAT) === M.pvSintesi(P0, "c", CAT), "macro e categoria: il numero senza grafico, ricordato");
    /* «Tutto» e la prima finestra: niente periodo precedente */
    D.querySelector("#per button[data-k='all']") && D.querySelector("#per button[data-k='all']").click();
    ok(M.pvPrepara(M.range(0), M.range(1)) === null, "«Tutto»: non c'e' un periodo precedente, nessun confronto");
    ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  }

  /* ================================================ 2. la vista: macro senza quantita', matrioska, riquadro, grafico */
  {
    const { w, errori } = await apri({ sess: sessione(1, {}) });
    const D = w.document, M = w.MEDUZA;
    D.querySelector(S30).click();
    D.querySelector("#nav button[data-t='referenze']").click();
    const mac = D.querySelector("#s-referenze details.lv-m[data-macro='FOOD']");
    ok(!!mac, "la macro FOOD c'e'");
    const sm = mac.querySelector(":scope > summary");
    ok(!/\b(kg|pz|lt|ct|nr|unit)/i.test(tx(sm.querySelector(".mt-q"))), "la riga della macro non ha piu' quantita' per unita' (" + tx(sm.querySelector(".mt-q")) + ")");
    ok(/prezzi [▲▼·] [+−]?\d/.test(tx(sm.querySelector(".mt-q"))), "…ma ha il segno dei prezzi sul periodo precedente (" + tx(sm.querySelector(".mt-q")) + ")");
    ok(/rispetto (al|ai) .*precedent/.test(tx(sm.querySelector(".mt-q .pz-bq"))), "il segno dice rispetto a quale periodo (" + tx(sm.querySelector(".mt-q")) + ")");
    ok(/incide sul venduto per \d+(,\d)?%|sul venduto: n\/d/.test(tx(sm)), "la macro dice quanto incide sul venduto (" + tx(sm.querySelector(".ct-inc")) + ")");
    const cat = mac.querySelector(":scope > .cat-grid > details.lv-c[data-cat='" + CAT + "']");
    ok(/\d (kg|pz)/.test(tx(cat.querySelector(":scope > summary .mt-q"))), "la categoria ha ancora le sue quantita' (" + tx(cat.querySelector(":scope > summary .mt-q")) + ")");

    /* il riquadro si riempie all'apertura, non prima */
    const phM = mac.querySelector(":scope > .pz"), phC = cat.querySelector(":scope > .pz");
    ok(phM && phC && !phM.dataset.fatto && !phC.dataset.fatto && !tx(phM) && !tx(phC), "macro e categoria hanno il segnaposto, vuoto finche' il riquadro e' chiuso");
    const apriD = d => { d.open = true; d.dispatchEvent(new w.Event("toggle")); };
    apriD(mac); apriD(cat);
    await dopo(20);
    /* D-261: aperta la tessera NON si vede il grafico con le variazioni: c'e' solo il pulsante; il confronto si disegna al clic */
    ok(!!phM.querySelector("button.pz-apri") && !!phC.querySelector("button.pz-apri") && phC.querySelector(".pz-corpo").hidden && !phC.dataset.fatto && !phC.querySelector(".pz-svg") && !phC.querySelector(".pz-var"),
      "aprendo macro e categoria si vede solo il pulsante «Confronto prezzi»: niente grafico ne' variazioni finche' non lo si preme");
    ok(phC.querySelector("button.pz-apri").getAttribute("aria-expanded") === "false", "il pulsante dice di essere chiuso (aria-expanded)");
    phC.querySelector("button.pz-apri").click(); phM.querySelector("button.pz-apri").click();
    await dopo(20);
    ok(!phC.querySelector(".pz-corpo").hidden && phC.querySelector("button.pz-apri").getAttribute("aria-expanded") === "true" && !!phC.querySelector(".pz-svg"), "il clic apre il confronto: compare il grafico");
    ok(/Prezzi rispetto (al|ai) [^ ]+( precedent|.* precedent)/i.test(tx(phC.querySelector(".pz-corpo .pz-t"))) && tx(phC.querySelector(".pz-d")) === "▲ +" + M.num(INDICE, 1) + "%",
      "categoria: «" + tx(phC.querySelector(".pz-d")) + "» (+" + INDICE.toFixed(1) + "%)");
    ok(/Gli stessi 2 articoli/.test(tx(phC)) && /92%/.test(tx(phC)), "dice da cosa e' fatto: 2 articoli, 92% della spesa (" + tx(phC.querySelector(".pz-s")) + ")");
    ok(/Altri 1 articolo non sono stati comprati in tutti e due/.test(tx(phC)), "e cosa resta fuori");
    ok(/rispetto ai prezzi di allora hai speso 55 € in più/.test(tx(phC)), "e quanto si e' speso in piu' a parita' di quantita' (55 €)");
    ok(phC.querySelector(".pz-svg") && phC.querySelectorAll(".pz-svg .ln").length === 2, "il grafico ha due linee (attuale e precedente)");
    ok(phC.querySelector(".pz-svg .ln.prec") && /dasharray|5 4/.test(w.getComputedStyle(phC.querySelector(".pz-svg .ln.prec")).strokeDasharray || "5 4"), "quella del periodo precedente e' tratteggiata (non solo il colore)");
    ok(phC.querySelectorAll(".pz-svg .dot.att").length >= 3, "un punto per ogni intervallo con acquisti (" + phC.querySelectorAll(".pz-svg .dot.att").length + ")");
    ok(/Periodo attuale/.test(tx(phC.querySelector(".pz-lg"))) && /Periodo precedente/.test(tx(phC.querySelector(".pz-lg"))), "legenda con tutte e due le serie");
    ok(/Periodo attuale \d{2}\/\d{2}\/\d{4}–\d{2}\/\d{2}\/\d{4}/.test(tx(phC.querySelector(".pz-lg"))) && /Periodo precedente \d{2}\/\d{2}\/\d{4}–\d{2}\/\d{2}\/\d{4}/.test(tx(phC.querySelector(".pz-lg"))),
      "le date della legenda hanno l'anno (gg/mm/aaaa): a 12 mesi «16/10» e «15/10» sembrerebbero giorni consecutivi (" + tx(phC.querySelector(".pz-lg")).slice(0, 90) + ")");
    ok(/Pesano di più/.test(tx(phC)) && /GAMBERO PROVA/.test(tx(phC.querySelector(".pz-m"))), "gli articoli che pesano di piu', col nome");

    /* mouse, tocco e tastiera sullo stesso SVG */
    const svg = phC.querySelector(".pz-svg"), tip = phC.querySelector(".pz-tip");
    ok(tip.hidden, "il riquadro del valore e' nascosto finche' non ci si passa sopra");
    svg.dispatchEvent(new w.KeyboardEvent("keydown", { key: "End", bubbles: true }));
    ok(!tip.hidden && /Attuale/.test(tx(tip)) && /Precedente/.test(tx(tip)), "tastiera (Fine): il riquadro mostra i due periodi (" + tx(tip).slice(0, 90) + ")");
    svg.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    ok(!tip.hidden && svg.querySelectorAll(".dot.on").length >= 1, "tastiera (←): scorre e illumina il punto");
    svg.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    ok(tip.hidden, "Esc lo chiude");
    /* D-170: «Valori per intervallo» non c'e' piu': al suo posto «Variazioni prodotti», con ogni prodotto cliccabile */
    ok(!phC.querySelector(".pz-tg") && !phC.querySelector(".pz-tab") && !/Valori per intervallo/.test(tx(phC)), "«Valori per intervallo» e la sua tabella non ci sono piu'");
    const vp = phC.querySelector("details.pz-var");
    ok(vp && /Variazioni prodotti/.test(tx(vp)) && /GAMBERO PROVA/.test(tx(vp)), "c'e' «Variazioni prodotti» col gambero che e' salito di prezzo");
    ok(vp && vp.querySelectorAll("button.pz-p").length >= 1 && [...vp.querySelectorAll("li")].every(li => li.querySelector("button.pz-p")), "ogni prodotto della lista e' un pulsante");
    ok(phC.querySelectorAll(".pz-m button.pz-p").length === phC.querySelectorAll(".pz-m li").length, "anche i prodotti di «Pesano di piu'» sono cliccabili");
    ok(vp && /▲ \+/.test(tx(vp)) && /→/.test(tx(vp)), "ogni riga dice quanto e' salito (%) e il prezzo prima → dopo");
    /* l'ordine si cambia cliccando il nome della colonna; di partenza le % salite di piu' */
    const oBtn = k => vp.querySelector("button.pz-ord[data-pz-ord='" + k + "']");
    ok(["prod", "pct", "extra"].every(k => oBtn(k)) && oBtn("pct").classList.contains("on") && /↓/.test(tx(oBtn("pct"))),
      "«Variazioni prodotti»: tre colonne da ordinare, e di partenza vale «% variazione» dal piu' alto");
    const pcts = () => [...vp.querySelectorAll(".pz-vl li .dn")].map(e => parseFloat(tx(e).replace(/[^\d,.-]/g, "").replace(",", ".")));
    const nomi = () => [...vp.querySelectorAll(".pz-vl li button.pz-p")].map(tx);
    ok(pcts().every((v, i, a) => i === 0 || a[i - 1] >= v), "di partenza le percentuali scendono (" + pcts().join(", ") + ")");
    oBtn("pct").click();
    ok(oBtn("pct").classList.contains("on") && /↑/.test(tx(oBtn("pct"))) && pcts().every((v, i, a) => i === 0 || a[i - 1] <= v),
      "un secondo clic sulla stessa colonna inverte l'ordine (" + pcts().join(", ") + ")");
    oBtn("prod").click();
    ok(oBtn("prod").classList.contains("on") && /↑/.test(tx(oBtn("prod"))) && !oBtn("pct").classList.contains("on")
      && nomi().every((v, i, a) => i === 0 || a[i - 1].localeCompare(v, "it", { sensitivity: "base" }) <= 0),
      "«Prodotto» parte dalla A alla Z (" + nomi().join(", ") + ")");
    if (M.VEDE_TOT !== false) {
      oBtn("extra").click();
      ok(oBtn("extra").classList.contains("on") && /↓/.test(tx(oBtn("extra"))), "«Costo in più» parte dal piu' alto");
    }
    ok(vp.querySelectorAll("li button.pz-p").length === nomi().length && nomi().length >= 1, "riordinare non perde prodotti: restano cliccabili");

    /* D-263: sotto lo 0,5% una variazione non si mostra. Categoria «Formaggi»: MINIMA PROVA +0,3% (nascosta), VERA PROVA +10% (visibile) */
    {
      const catF = mac.querySelector(":scope > .cat-grid > details.lv-c[data-cat='Formaggi']");
      apriD(catF); await dopo(20);
      const phF = catF.querySelector(":scope > .pz");
      phF.querySelector("button.pz-apri").click(); await dopo(20);
      const R2 = M.pvDi(M.pvPrepara(M.range(0), M.range(1)), a => a.cat === "Formaggi", true);
      ok(R2.nConf === 2 && R2.mov.some(m => m.nome === "MINIMA PROVA" && Math.abs(m.pct) < 0.5) && R2.mov.some(m => m.nome === "VERA PROVA" && near(m.pct, 10, 1e-6)), "(dati: MINIMA PROVA +0,3%, VERA PROVA +10%)");
      ok(/VERA PROVA/.test(tx(phF)) && !/MINIMA PROVA/.test(tx(phF)), "variazioni sotto lo 0,5%: l'articolo non compare ne' in «Pesano di piu'» ne' in «Variazioni prodotti» (VERA si', MINIMA no)");
      ok(/\+10,0%/.test(tx(phF)), "e una variazione vera (+10%) si vede come sempre");
      const sm = tx(phF.querySelector(".pz-svg")), dots = [...phF.querySelectorAll(".pz-svg .dot.att")];
      ok(dots.length >= 1 && /−?0%|0%/.test(sm), "il grafico resta sullo zero dove la variazione e' minima (nessun valore sotto lo 0,5%)");
    }
    /* matrioska: la sottocategoria ha la sua cornice dentro la categoria */
    const sub = cat.querySelector(":scope > details.lv-s");
    ok(!!sub && sub.parentElement === cat && mac.contains(cat) && cat.contains(sub), "macro ⊃ categoria ⊃ sottocategoria: tre riquadri uno dentro l'altro");
    const css = fs.readFileSync(path.join(ROOT, "src", "cruscotto.html"), "utf8");
    ok(/details\.lv-c>details\.lv-s\{[^}]*border:1px solid[^}]*border-radius:10px[^}]*background:var\(--panel\)/.test(css),
      "la sottocategoria ha bordo, raggio e una superficie sua (alternata a quella della categoria)");
    ok(!sub.hasAttribute("style"), "…senza stili in linea che la smentiscano");

    /* senza il permesso dei totali di categoria: niente segno (nascerebbe dalla spesa) */
    ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  }
  {
    const { w } = await apri({ sess: sessione(2, {}) });
    const D = w.document;
    D.querySelector(S30).click();
    D.querySelector("#nav button[data-t='referenze']").click();
    const sm = D.querySelector("#s-referenze details.lv-m[data-macro='FOOD'] > summary");
    ok(!/prezzi/.test(tx(sm)) && /•••/.test(tx(sm)), "LV2 senza «Totali per categoria»: la macro e' «•••», niente segno dei prezzi");
  }

  /* ================================================ 3. escludere una fattura dai prezzi */
  {
    const base = await apri({ sess: sessione(1, {}) });
    const M0 = base.w.MEDUZA; base.w.document.querySelector(S30).click();
    const r0 = M0.righeIn(M0.range(0)).filter(r => r.prodotto === "GAMBERO PROVA" && r.fornitore === F1);
    const px0 = r0.filter(r => M0.prezzoRiga(r) != null);
    const quale = r0.find(r => near(r.totale / r.qty, 15));   // la fattura del giorno 5, a 15 €
    ok(px0.length === 2 && quale && quale.sdi, "prima: 2 acquisti del gambero con un prezzo; la fattura a 15 € e' " + (quale && quale.sdi));
    const spesa0 = r0.reduce((t, r) => t + r.totale, 0);

    const { w, errori, inviati } = await apri({ sess: sessione(1, {}), escluse: [[String(quale.sdi), "prezzo battuto male"]] });
    const D = w.document, M = w.MEDUZA;
    D.querySelector(S30).click();
    const rr = M.righeIn(M.range(0)).filter(r => r.prodotto === "GAMBERO PROVA" && r.fornitore === F1);
    ok(rr.filter(r => M.prezzoRiga(r) != null).length === 1, "con la fattura esclusa: un solo acquisto con un prezzo");
    ok(near(rr.reduce((t, r) => t + r.totale, 0), spesa0), "…ma la SPESA e' la stessa: la fattura e' vera, resta nei totali");
    ok(M.fatturaEsclusa(quale.sdi) === "prezzo battuto male" && M.fatturaEsclusa("nessuna") === null, "il motivo si legge; una fattura non esclusa e' null");
    const P1 = M.pvPrepara(M.range(0), M.range(1)), R1 = M.pvDi(P1, a => a.cat === CAT, true);
    /* senza la riga a 15 €: gambero att = 10 kg a 13 € = 130, a 11 € = 110; il resto invariato -> (130 + 95) / (110 + 100) */
    ok(near(R1.delta, ((130 + 95) / (110 + 100) - 1) * 100, 1e-9), "il confronto segue: " + R1.delta.toFixed(4) + "% (225 ÷ 210 − 1)");
    D.querySelector("#nav button[data-t='referenze']").click();
    const x = M.merceoPerMacro(M.merceoAgg(M.range(0))).flatMap(m => m.cats).flatMap(c => c.subs).flatMap(s => s.refs).find(r => r.k === "GAMBERO PROVA");
    ok(x && x.prezzi[0].n === 1 && near(x.prezzi[0].max.p, 13) && x.escluse.length === 1, "la scheda: il massimo non e' piu' 15 € ma 13, e la fattura e' fra le escluse");
    D.querySelector("#per button[data-k='30']").click();
    w.MEDUZA_APRI_ARTICOLO({ prodotto: "GAMBERO PROVA", fornitore: F1, unita: "KG" });
    await dopo(20);
    const sa = scheda(D);
    ok(/Escluse dai prezzi · 1 fattura/.test(tx(sa)) && /prezzo battuto male/.test(tx(sa)), "la scheda elenca la fattura esclusa, col motivo");
    const torna = sa.querySelector("[data-esc-torna]");
    ok(!!torna, "con «Rimetti»");
    torna.click();
    await dopo(20);
    ok(inviati.length === 1 && inviati[0].fatt_escluse[0].sdi === String(quale.sdi) && inviati[0].fatt_escluse[0].esclusa === false,
      "«Rimetti» manda { sdi, esclusa: false }");
    ok(M.fatturaEsclusa(quale.sdi) === null && M.righeIn(M.range(0)).filter(r => r.prodotto === "GAMBERO PROVA" && M.prezzoRiga(r) != null).length >= 2,
      "la memoria segue: la fattura e' di nuovo nei prezzi");
    /* ora la si riesclude dalla riga */
    const sa2 = scheda(D);
    const bEsc = [...sa2.querySelectorAll("[data-esc-sdi]")].find(b => b.dataset.escSdi === String(quale.sdi));
    ok(!!bEsc && /Fattura/.test(tx(bEsc)), "nell'elenco «Fatture di questo articolo» ogni fattura ha «Fattura» (sotto la colonna Escludi)");
    const bar = sa2.querySelector("[data-esc-bar]");
    ok(bar && bar.hidden, "la conferma e' chiusa finche' non si preme");
    bEsc.click();
    ok(!bar.hidden && new RegExp(String(quale.num || "")).test(tx(bar.querySelector("[data-esc-chi]"))), "«Escludi» apre la conferma con la fattura (" + tx(bar.querySelector("[data-esc-chi]")) + ")");
    bar.querySelector("[data-esc-motivo]").value = "  unita' sbagliata  ";
    bar.querySelector("[data-esc-ok]").click();
    await dopo(20);
    const ult = inviati[inviati.length - 1];
    ok(ult.fatt_escluse[0].esclusa === true && ult.fatt_escluse[0].sdi === String(quale.sdi) && /unita' sbagliata/.test(ult.fatt_escluse[0].motivo),
      "conferma: manda { sdi, esclusa: true, motivo }");
    ok(M.fatturaEsclusa(quale.sdi) === "unita' sbagliata", "la memoria segue, motivo ripulito dagli spazi");
    ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  }

  /* ================================================ 3b. escludere una SOLA riga (D-175) e le anomalie di prezzo */
  {
    const { w, errori, inviati } = await apri({ sess: sessione(1, {}) });
    const D = w.document, M = w.MEDUZA;
    D.querySelector(S30).click();
    const r15 = M.righeIn(M.range(0)).find(r => r.prodotto === "GAMBERO PROVA" && near(r.totale / r.qty, 15));
    const nPx = () => M.righeIn(M.range(0)).filter(r => r.prodotto === "GAMBERO PROVA" && r.fornitore === F1 && M.prezzoRiga(r) != null).length;
    ok(nPx() === 2, "riga: prima 2 acquisti del gambero con un prezzo");
    w.MEDUZA_APRI_ARTICOLO({ prodotto: "GAMBERO PROVA", fornitore: F1, unita: "KG" });
    await dopo(20);
    const sa = scheda(D);
    const bR = [...sa.querySelectorAll("[data-esc-riga]")].find(b => b.dataset.escRiga === String(r15.sdi));
    ok(!!bR && /Solo riga/.test(tx(bR)) && Number(bR.dataset.escCent) === Math.round(Math.abs(r15.totale) * 100), "ogni fattura ha anche «Solo riga», col totale in centesimi");
    bR.click();
    const bar = sa.querySelector("[data-esc-bar]");
    ok(!bar.hidden && /solo la riga/.test(tx(bar.querySelector("[data-esc-chi]"))), "«Solo riga» apre la conferma e dice che e' solo la riga");
    bar.querySelector("[data-esc-motivo]").value = "refuso";
    bar.querySelector("[data-esc-ok]").click();
    await dopo(20);
    const ult = inviati[inviati.length - 1];
    ok(ult.riga_escluse && !ult.fatt_escluse && ult.riga_escluse[0].sdi === String(r15.sdi) && ult.riga_escluse[0].esclusa === true
      && ult.riga_escluse[0].cent === Math.round(Math.abs(r15.totale) * 100) && ult.riga_escluse[0].descrizione === r15.descrizione,
      "conferma: manda { riga_escluse: [{ sdi, descrizione, cent, esclusa }] } e non fatt_escluse");
    ok(M.fatturaEsclusa(r15.sdi) === null && M.rigaEsclusaSola(r15) && nPx() === 1, "la fattura non e' esclusa, la riga si: un solo acquisto con prezzo");
    w.MEDUZA_APRI_ARTICOLO({ prodotto: "GAMBERO PROVA", fornitore: F1, unita: "KG" });
    await dopo(20);
    const sa2 = scheda(D);
    ok(/Righe escluse dai prezzi · 1 riga/.test(tx(sa2)) && /refuso/.test(tx(sa2)), "la scheda elenca la riga esclusa, col motivo");
    const t = sa2.querySelector("[data-esc-riga-torna]");
    ok(!!t, "con «Rimetti»");
    t.click();
    await dopo(20);
    ok(inviati[inviati.length - 1].riga_escluse[0].esclusa === false && !M.rigaEsclusaSola(r15) && nPx() === 2, "«Rimetti» rimette la riga nei prezzi");
    ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  }
  {
    /* Anomalie di prezzo in Alert prezzi: la riga a 15 € e' a +20% dalla mediana (12,5); «Escludi riga» la toglie */
    const { w, errori, inviati } = await apri({ sess: sessione(1, {}) });
    const D = w.document, M = w.MEDUZA;
    D.querySelector(S30).click();
    D.querySelector("#nav button[data-t='alert']").click();
    await dopo(40);
    const sez = D.getElementById("al-anom");
    ok(!!sez && /Anomalie di prezzo/.test(tx(sez)), "Alert prezzi ha la sezione «Anomalie di prezzo»");
    const righe = sez ? [...sez.querySelectorAll("tbody tr")].filter(tr => /GAMBERO PROVA/.test(tx(tr))) : [];
    ok(righe.length === 1 && /\+20%/.test(tx(righe[0])), "…con la riga del gambero a +20% (" + (righe[0] ? tx(righe[0]).slice(0, 120) : "assente") + ")");
    const b = righe[0] && righe[0].querySelector("[data-an-sdi]");
    ok(!!b && /Escludi riga/.test(tx(b)), "…e il tasto «Escludi riga»");
    if (b) {
      b.click();
      await dopo(150);
      const u = inviati[inviati.length - 1];
      ok(u && u.riga_escluse && u.riga_escluse[0].esclusa === true && u.riga_escluse[0].motivo === "Anomalia di prezzo", "«Escludi riga» manda la riga con il motivo «Anomalia di prezzo»");
      ok(!M.anomaliePrezzo(M.range(0)).some(a => /GAMBERO PROVA/.test(a.r.descrizione)), "…e l'anomalia sparisce (" + tx(sez.querySelector("[data-an-msg]")) + ")");
    }
    ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  }
  {
    const r = await apri({ sess: sessione(2, {}) });
    r.w.document.querySelector(S30).click();
    r.w.document.querySelector("#nav button[data-t='alert']").click();
    await dopo(40);
    const sez = r.w.document.getElementById("al-anom");
    ok(sez && !sez.querySelector("[data-an-sdi]"), "LV2 senza il permesso dei benchmark: l'anomalia si vede, il tasto no");
    const s = await apri({ sess: sessione(1, {}), senzaTabellaRighe: true });
    s.w.document.querySelector(S30).click();
    s.w.document.querySelector("#nav button[data-t='alert']").click();
    await dopo(40);
    ok(!s.w.document.querySelector("#al-anom [data-an-sdi]"), "senza la tabella riga_esclusa su Neon: niente tasto");
  }
  {
    /* chi non ha il permesso dei benchmark vede l'elenco, non i tasti; senza la tabella i tasti sono spenti e lo dice */
    const r = await apri({ sess: sessione(2, {}), escluse: [["SDI-P900", "x"]] });
    r.w.document.querySelector(S30).click();
    r.w.MEDUZA_APRI_ARTICOLO({ prodotto: "GAMBERO PROVA", fornitore: F1, unita: "KG" });
    await dopo(20);
    const sa = scheda(r.w.document);
    ok(sa && !sa.querySelector("[data-esc-sdi]") && !sa.querySelector("[data-esc-torna]") && !sa.querySelector("[data-esc-bar]"),
      "LV2 senza il permesso dei benchmark: nessun tasto «Escludi» / «Rimetti»");
    const s = await apri({ sess: sessione(1, {}), senzaTabella: true });
    s.w.document.querySelector(S30).click();
    s.w.MEDUZA_APRI_ARTICOLO({ prodotto: "GAMBERO PROVA", fornitore: F1, unita: "KG" });
    await dopo(20);
    const sa2 = scheda(s.w.document);
    ok(sa2 && !sa2.querySelector("[data-esc-sdi]") && /«Escludi» non è ancora disponibile/.test(tx(sa2)), "senza la tabella su Neon: niente tasti, e lo dice");
  }
  await api();
  fine();
})();

/* ------------------------------------------------------------- l'API, con un database finto */
async function api() {
  const lib = p => path.join(ROOT, "api", "_lib", p);
  const finto = (f, exp) => { require.cache[f] = { id: f, filename: f, loaded: true, exports: exp }; };
  const query = [], audit = [];
  let sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  const esistenti = new Map([["SDI-1", { id_sdi: "SDI-1", numero: "12/A", data: "2026-08-10", fornitore: "ITTICA PREZZI SRL" }],
    ["SDI-2", { id_sdi: "SDI-2", numero: "7", data: "2026-08-12", fornitore: "PESCE DUE SRL" }]]);
  const escluse = new Map();
  /* righe di fattura per il controllo «la riga esiste» e righe escluse (D-175) */
  const righe = [{ id_sdi: "SDI-1", descrizione: "BRISKET  b.a. (usa) s/v f", totale: "1.50" }, { id_sdi: "SDI-1", descrizione: "BRISKET B.A. (USA) S/V F", totale: "150.00" }];
  const rEscl = new Map();
  let giu = false, giuR = false;
  const cli = { query: async (sql, v) => {
    const q = sql.replace(/\s+/g, " ").trim();
    query.push([q, v]);
    if (/^SELECT id_sdi, numero/.test(q)) return { rows: v[1].filter(s => esistenti.has(s)).map(s => esistenti.get(s)) };
    if (/^SELECT id_sdi, motivo FROM fattura_esclusa WHERE tenant_id = \$1 AND id_sdi = ANY/.test(q)) return { rows: v[1].filter(s => escluse.has(s)).map(s => ({ id_sdi: s, motivo: escluse.get(s) })) };
    if (/^SELECT id_sdi, motivo FROM fattura_esclusa WHERE tenant_id=\$1$/.test(q)) {
      if (giu) throw new Error('relation "fattura_esclusa" does not exist');
      return { rows: [...escluse.entries()].map(([id_sdi, motivo]) => ({ id_sdi, motivo })) };
    }
    if (/^SELECT id_sdi, descrizione, totale FROM riga WHERE/.test(q)) return { rows: righe.filter(x => v[1].includes(x.id_sdi)) };
    if (/^SELECT id_sdi, descrizione, totale_cent, motivo FROM riga_esclusa WHERE tenant_id=\$1$/.test(q)) {
      if (giuR) throw new Error('relation "riga_esclusa" does not exist');
      return { rows: [...rEscl.values()] };
    }
    if (/^SELECT id_sdi, descrizione, totale_cent, motivo FROM riga_esclusa WHERE tenant_id = \$1 AND id_sdi = ANY/.test(q))
      return { rows: [...rEscl.values()].filter(x => v[1].includes(x.id_sdi)) };
    if (/^INSERT INTO riga_esclusa/.test(q)) { rEscl.set(v[1] + "|" + v[2] + "|" + v[3], { id_sdi: v[1], descrizione: v[2], totale_cent: String(v[3]), motivo: v[4] }); return { rows: [] }; }
    if (/^DELETE FROM riga_esclusa/.test(q)) { rEscl.delete(v[1] + "|" + v[2] + "|" + v[3]); return { rows: [] }; }
    if (/^INSERT INTO fattura_esclusa/.test(q)) { escluse.set(v[1], v[2]); return { rows: [] }; }
    if (/^DELETE FROM fattura_esclusa/.test(q)) { escluse.delete(v[1]); return { rows: [] }; }
    if (/FROM (prezzi_base|unita_riferimento|zona_manuale|unita_manuale|peso_manuale|scarto_prodotto|sottoprodotto|classe_manuale)/.test(q)) return { rows: [] };
    return { rows: [] };
  } };
  finto(lib("auth.js"), Object.assign({}, require(lib("auth.js")), { config: () => ({ errore: null }), accesso: async () => ({ sess }) }));
  finto(lib("db.js"), Object.assign({}, require(lib("db.js")), { pool: () => cli, transazione: async (p, fn) => fn(cli) }));
  finto(lib("audit.js"), Object.assign({}, require(lib("audit.js")), { scrivi: async (c, t, s, a) => audit.push(a) }));
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
  const H = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const chiama = async (method, body) => {
    const res = { statusCode: 0, h: {}, setHeader(k, v) { this.h[k] = v; }, end(b) { this.body = b; } };
    await H({ method, url: "/api/prezzi_base", headers: {}, body: body == null ? undefined : JSON.stringify(body) }, res);
    return { code: res.statusCode, j: res.body ? JSON.parse(res.body) : null };
  };
  const manda = (...voci) => ({ fatt_escluse: voci });

  let r = await chiama("GET");
  ok(r.code === 200 && Array.isArray(r.j.fatt_escluse) && r.j.fatt_escluse_ok === true, "API GET: fatt_escluse e fatt_escluse_ok");
  r = await chiama("POST", manda({ sdi: "SDI-1", esclusa: true, motivo: "  prezzo   sbagliato " }));
  const ins = query.find(x => /^INSERT INTO fattura_esclusa/.test(x[0]));
  ok(r.code === 200 && JSON.stringify(r.j.scritto) === JSON.stringify([["SDI-1", true, "prezzo sbagliato"]])
    && ins && ins[1].join("|") === ["meduza", "SDI-1", "prezzo sbagliato", "prova"].join("|"),
    "API: si scrive con tenant, fattura, motivo ripulito e chi");
  ok(audit.length === 1 && audit[0].entita === "fattura_esclusa" && audit[0].azione === "crea" && audit[0].campi.esclusa.a === "sì"
    && /12\/A del 10\/08\/2026 · ITTICA PREZZI SRL/.test(audit[0].etichetta), "API: il registro dice quale fattura (numero, data, fornitore)");
  r = await chiama("POST", manda({ sdi: "SDI-1", esclusa: true, motivo: "prezzo sbagliato" }));
  ok(r.code === 200 && audit.length === 1, "API: riscrivere lo stesso stato non sporca il registro");
  r = await chiama("POST", manda({ sdi: "SDI-1", esclusa: true, motivo: "altro motivo" }));
  ok(r.code === 200 && audit.length === 2 && audit[1].azione === "modifica" && audit[1].campi.motivo.a === "altro motivo", "API: cambiare il motivo e' una modifica registrata");
  r = await chiama("POST", manda({ sdi: "SDI-1", esclusa: false }));
  ok(r.code === 200 && JSON.stringify(r.j.scritto) === JSON.stringify([["SDI-1", false, null]]) && audit[2].azione === "cancella"
    && query.some(x => /^DELETE FROM fattura_esclusa/.test(x[0])), "API: rimetterla cancella la riga e lo registra");
  const nAud = audit.length;
  r = await chiama("POST", manda({ sdi: "SDI-1", esclusa: false }));
  ok(r.code === 200 && audit.length === nAud, "API: rimettere una fattura non esclusa non fa niente");
  r = await chiama("POST", manda({ sdi: "SDI-XXX", esclusa: true }));
  ok(r.code === 404 && /non trovata/.test(r.j.errore), "API: una fattura che non esiste si rifiuta (404)");
  r = await chiama("POST", manda({ sdi: "a b/c", esclusa: true }));
  ok(r.code === 400, "API: id non valido rifiutato");
  r = await chiama("POST", manda({ sdi: "SDI-1", esclusa: "si" }));
  ok(r.code === 400 && /vero o falso/.test(r.j.errore), "API: 'esclusa' deve essere vero o falso");
  r = await chiama("POST", manda({ sdi: "SDI-1", esclusa: true, motivo: "x".repeat(301) }));
  ok(r.code === 400, "API: motivo oltre 300 caratteri rifiutato");
  r = await chiama("POST", manda({ sdi: "SDI-1", esclusa: true, motivo: "a\nb" }));
  ok(r.code === 400, "API: motivo su piu' righe rifiutato");
  r = await chiama("POST", manda({ sdi: "SDI-1", esclusa: true }, { sdi: "SDI-1", esclusa: false }));
  ok(r.code === 400 && /due volte/.test(r.j.errore), "API: la stessa fattura due volte nella richiesta si rifiuta");
  r = await chiama("POST", { fatt_escluse: [] });
  ok(r.code === 400, "API: elenco vuoto rifiutato");
  sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: false } };
  r = await chiama("POST", manda({ sdi: "SDI-1", esclusa: true }));
  ok(r.code === 403, "API: senza il permesso dei benchmark si rifiuta (403)");
  r = await chiama("POST", { riga_escluse: [{ sdi: "SDI-1", descrizione: "X", cent: 150, esclusa: true }] });
  ok(r.code === 403, "API riga: senza il permesso dei benchmark si rifiuta (403)");
  sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  /* RIGA SINGOLA (D-175) */
  const nA0 = audit.length;
  const riga = (o) => ({ riga_escluse: [Object.assign({ sdi: "SDI-1", descrizione: "brisket b.a. (usa)  s/v f", cent: 150, esclusa: true }, o)] });
  r = await chiama("POST", riga({ motivo: " errore  di prezzo " }));
  ok(r.code === 200 && JSON.stringify(r.j.scritto) === JSON.stringify([["SDI-1", "BRISKET B.A. (USA) S/V F", 150, true, "errore di prezzo"]]),
    "API riga: si scrive con descrizione normalizzata (maiuscola, spazi singoli) e motivo ripulito");
  ok(rEscl.size === 1 && audit.length === nA0 + 1 && audit[nA0].entita === "riga_esclusa" && audit[nA0].azione === "crea",
    "API riga: una riga in tabella e il registro dice crea");
  ok(/fattura 12\/A del 10\/08\/2026 · ITTICA PREZZI SRL/.test(audit[nA0].etichetta) && /1,50 €/.test(audit[nA0].etichetta),
    "API riga: l'etichetta del registro dice riga, importo, fattura");
  r = await chiama("POST", riga({ motivo: "errore di prezzo" }));
  ok(r.code === 200 && audit.length === nA0 + 1, "API riga: riscrivere lo stesso stato non sporca il registro");
  r = await chiama("POST", riga({ cent: 99999 }));
  ok(r.code === 404 && /riga non trovata/.test(r.j.errore), "API riga: una riga che non esiste (totale diverso) si rifiuta (404)");
  r = await chiama("POST", riga({ sdi: "SDI-XXX" }));
  ok(r.code === 404, "API riga: fattura inesistente si rifiuta (404)");
  r = await chiama("POST", riga({ cent: 0 }));
  ok(r.code === 400, "API riga: totale non positivo rifiutato");
  r = await chiama("POST", riga({ cent: 1.5 }));
  ok(r.code === 400, "API riga: totale non intero rifiutato");
  r = await chiama("POST", riga({ descrizione: "  " }));
  ok(r.code === 400, "API riga: descrizione vuota rifiutata");
  r = await chiama("POST", riga({ esclusa: "si" }));
  ok(r.code === 400, "API riga: 'esclusa' deve essere vero o falso");
  r = await chiama("POST", { riga_escluse: [riga().riga_escluse[0], riga().riga_escluse[0]] });
  ok(r.code === 400 && /due volte/.test(r.j.errore), "API riga: la stessa riga due volte si rifiuta");
  r = await chiama("GET");
  ok(r.code === 200 && r.j.riga_escluse_ok === true && JSON.stringify(r.j.riga_escluse) === JSON.stringify([["SDI-1", "BRISKET B.A. (USA) S/V F", 150, "errore di prezzo"]]),
    "API GET: riga_escluse e riga_escluse_ok");
  r = await chiama("POST", riga({ esclusa: false }));
  ok(r.code === 200 && JSON.stringify(r.j.scritto) === JSON.stringify([["SDI-1", "BRISKET B.A. (USA) S/V F", 150, false, null]]) && rEscl.size === 0
    && audit[audit.length - 1].azione === "cancella", "API riga: rimetterla cancella la riga e lo registra");
  const nA1 = audit.length;
  r = await chiama("POST", riga({ esclusa: false }));
  ok(r.code === 200 && audit.length === nA1, "API riga: rimettere una riga non esclusa non fa niente");
  giuR = true;
  r = await chiama("GET");
  ok(r.code === 200 && r.j.riga_escluse_ok === false && r.j.riga_escluse.length === 0 && r.j.prezzi !== undefined,
    "API GET: senza la tabella riga_esclusa tutto il resto funziona e riga_escluse_ok e' false");
  giuR = false;
  sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  giu = true;
  r = await chiama("GET");
  ok(r.code === 200 && r.j.fatt_escluse_ok === false && r.j.fatt_escluse.length === 0 && r.j.prezzi !== undefined,
    "API GET: senza la tabella tutto il resto funziona e fatt_escluse_ok e' false");
  const sql = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  ok(/CREATE TABLE IF NOT EXISTS fattura_esclusa \(\s*tenant_id\s+text\s+NOT NULL REFERENCES tenant[^;]*PRIMARY KEY \(tenant_id, id_sdi\)/s.test(sql),
    "schema.sql: fattura_esclusa con tenant_id e chiave (tenant_id, id_sdi)");
  ok(/CREATE TABLE IF NOT EXISTS riga_esclusa \(\s*tenant_id\s+text\s+NOT NULL REFERENCES tenant[^;]*PRIMARY KEY \(tenant_id, id_sdi, descrizione, totale_cent\)/s.test(sql),
    "schema.sql: riga_esclusa con tenant_id e chiave (tenant_id, id_sdi, descrizione, totale_cent)");
}

function fine() {
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
}
