#!/usr/bin/env node
/* MEDUZA · check_peso.js — il cibo si misura in KG, col peso letto nella descrizione (D-114, 11/10).
 *
 *   python scripts/seed.py && node scripts/check_peso.js     (dati sintetici, nessun DB)
 *
 * Richiesta del cliente: «tutti i cibi devono essere misurati in Kg; non vuol dire che se l'unità è PZ la
 * cambiamo in KG, bensì che bisogna sempre risalire al peso in ogni fornitura: le patate steakhouse da 2,5 kg
 * costano 4,30, quindi 1,72 €/kg. Si deve poter fare manualmente la selezione dell'unità; se non c'è scritto il
 * peso nella descrizione lasciamo il default della fattura, e se qualcuno vuole cambiarlo in Kg mettiamo alert
 * e tasto bloccato». Si pretende che:
 *   1. la lettura del peso dica il giusto sulle descrizioni vere (quelle del banco di check_merceo) e non
 *      inventi niente: un peso solo → KG; piu' pesi o conteggi che non si sa se moltiplicano → da scegliere;
 *      nessun peso, intervalli, volumi, il peso di una busta contata a cartoni → resta com'e';
 *   2. le righe FOOD a pezzi col peso passino in KG (quantita' x peso, totale fermo, €/kg), quelle senza peso
 *      no, le bevande e i materiali no, i grammi diventino chili, i litri restino litri;
 *   3. la scheda dell'articolo mostri come si conta e lo faccia cambiare con un clic (KG ⇄ unita' della
 *      fattura), mandi UNA richiesta { peso_man }, e torni all'automatico togliendo la scelta;
 *   4. senza peso si possa scrivere a mano quanti kg (o pezzi, litri) sono in un'unita', con l'avviso che il
 *      peso non e' scritto (D-136: prima il KG era bloccato), e un numero sbagliato non parta;
 *   4b. «K2.5», «2,5 K» siano kg (D-136), e i pezzi o i litri letti nella descrizione si possano scegliere
 *      come unita' («UOVA 30PZ» a NR = 30 unità per NR, prezzi in €/UNITÀ: D-139, il pezzo singolo e' l'UNITÀ,
 *      non il PZ della fattura), con «misurato in» accanto a «in fattura»;
 *   5. coi pesi diversi si scelga fra quelli letti, anche da Non classificato › «Peso da scegliere»; D-137:
 *      l'elenco segue il periodo (e cambiarlo non lo chiude, D-138), il prodotto apre la sua scheda, «Salva», niente «ultima» ne' «·», pesi in kg;
 *   6. Alert prezzi: il benchmark fra fornitori al KG, il bollino «⚖ da PZ», il benchmark scritto prima in
 *      €/PZ che vale diviso per il peso, le serie del notturno in KG;
 *   7. prima che il Pi crei la tabella i tasti restino spenti, e lo si dica;
 *   8. l'API: permesso, forma di unita' e peso, transazione con audit leggibile, «fattura» = kg NULL.
 * Le righe sono inventate qui: non c'e' nessun dato del cliente.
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
const vicino = (a, b) => typeof a === "number" && Math.abs(a - b) < 1e-6;

const F1 = "SURGELATI DEL SUD SRL", F2 = "GELO MARE SPA", F3 = "LATTERIA BUONA SRL", F4 = "MOLINO SRL";
const UOVA = "UOVA FRESCHE CAT.A 30PZ";
const PAT = "PATATE STEAKHOUSE 2.5K", PAT2 = "PATATE STEAKHOUSE10MM 2,5KG", FDL = "FIOR DI LATTE 167 G VASC.1KG";
let html0 = fs.readFileSync(file, "utf8");
const html = html0.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  /* il seed non porta le macro: senza, nessuna categoria sarebbe FOOD. Si prendono dal config. */
  const MC = require(path.join(ROOT, "config", "merceologia.json")).macro;
  DATA.merceologia = Object.assign({}, DATA.merceologia,
    { macro: { mappa: MC.mappa, ordine: MC.ordine, non_classificato: MC.non_classificato } });
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  let nf = 0;
  const compra = (g, forn, desc, cat, sub, unita, p, qty, extra) => DATA.acquisti.push({ numero: "P" + (++nf), data: giorno(g),
    idSdi: "SDI-P-" + nf, fornitore: forn, totale: p * qty,
    righe: [Object.assign({ prodotto: desc, categoria: cat, sottocategoria: sub, unita, qty, totale: p * qty }, extra || {})] });
  /* l'esempio del cliente: 4,30 al pezzo da 2,5 kg = 1,72 €/kg; poi 4,50 = 1,80 */
  compra(20, F1, PAT, "Ortofrutta", "Verdura surgelata", "PZ", 4.30, 2, { gruppo: "Patate" });
  compra(4, F1, PAT, "Ortofrutta", "Verdura surgelata", "PZ", 4.50, 2, { gruppo: "Patate" });
  /* le stesse patate da un altro fornitore, a cartoni: 5,00 per 2,5 kg = 2,00 €/kg */
  compra(10, F2, PAT2, "Ortofrutta", "Verdura surgelata", "CT", 5.00, 1, { gruppo: "Patate" });
  compra(8, F3, FDL, "Latticini", "Mozzarella", "PZ", 8, 3);                      // due pesi: da scegliere
  compra(6, F4, "FARINA MANITOBA", "Farine e pasta", "Farine", "PZ", 2, 5);        // nessun peso
  compra(5, F3, "GRANA PADANO 1/8 (PESO 4/5KG)", "Latticini", "Formaggi", "PZ", 40, 1);   // un intervallo
  compra(7, F2, "GAMBERI SGUSCIATI", "Pesce", "Crostacei", "GR", 0.02, 500);       // 500 g a 10 €: 20 €/kg
  compra(3, F3, "LATTE INTERO 1LT", "Latticini", "Latte", "LT", 1.2, 10);          // a volume: resta in LT
  compra(6, F3, UOVA, "Latticini", "Uova", "NR", 9, 2);                            // 30 pezzi per NR (D-136)
  compra(9, "BEVANDE SPA", "ACQUA NATURALE 1,5KG", "Bevande", "Acqua", "PZ", 0.4, 12);   // non e' cibo
  compra(9, "CARTA SRL", "CARTA FORNO 5KG", "Materiali", "Materiale di consumo", "PZ", 6, 2);   // nemmeno
  /* la serie del notturno delle stesse patate, nell'unita' della fattura */
  DATA.alert_prezzi = (DATA.alert_prezzi || []).concat([{ prodotto: PAT, fornitore: F1, unita: "PZ", categoria: "Ortofrutta",
    prezzo_iniziale: 4.3, prezzo_attuale: 4.5, data_iniziale: giorno(20), data: giorno(4), forniture: 2, euro_periodo: 17.6,
    impatto_euro: 0.8, storia: [{ d: giorno(20), p: 4.3, fino: giorno(20), n: 1 }, { d: giorno(4), p: 4.5, fino: giorno(4), n: 1 }],
    cambi: 2, attivo: true, giorni_da_ultimo: 4, scostamento_pct: 4.7, severita: "media", qty_iniziale: 2, qty_attuale: 2,
    dich_iniziale: 4.3, dich_attuale: 4.5, um_mancante: false }]);
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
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
      /* un benchmark scritto prima, quando le patate erano a pezzi: 4,30 €/PZ */
      w.PREZZI_BASE_DB = { [PAT + "|" + F1 + "|PZ"]: 4.3 };
      if (opz && opz.tabellaAssente) w.PESO_MAN_OK = false;
      w.fetch = (url, o) => {
        if (o && o.method === "POST") {
          const b = JSON.parse(o.body); inviati.push(b);
          const scritto = (b.peso_man || []).map(x => [x.descrizione, x.fornitore, x.unita, x.kg].concat(x.a ? [x.a] : []));
          return Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve({ ok: true, scritto }) });
        }
        return Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
      };
    } });
  return new Promise(r => dom.window.addEventListener("load", () => r({ w: dom.window, errori, inviati })));
}
const pausa = ms => new Promise(r => setTimeout(r, ms));
const tx = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";

(async () => {
  /* ------------------------------------------------------------- 1. la lettura del peso */
  const { w, errori, inviati } = await apri();
  const M = w.MEDUZA, D = w.document;
  const certo = (d, u, kg) => { const p = M.pesoPer(d, u); return p.stato === "certo" && vicino(p.kg, kg); };
  const ambiguo = (d, u, kgs) => { const p = M.pesoPer(d, u);
    return p.stato === "ambiguo" && p.cand.length === kgs.length && p.cand.every((c, i) => vicino(c.kg, kgs[i])); };
  const assente = (d, u, motivo) => { const p = M.pesoPer(d, u); return p.stato === "assente" && p.motivo === motivo; };
  ok(certo(PAT, "PZ", 2.5) && M.pesoPer(PAT, "PZ").testo === "2.5K", "«PATATE STEAKHOUSE 2.5K»: 2,5 kg a pezzo, letto da «2.5K»");
  ok(certo(PAT2, "PZ", 2.5) && certo(PAT2, "CT", 2.5), "«…10MM 2,5KG»: 2,5 kg (il «10MM» e' il taglio, la virgola e' decimale)");
  ok(certo("CONFETTURA MENZ&GASSER 2K ALBIC. SECCHIO", "PZ", 2) && certo("BURRO 125 G", "PZ", 0.125)
    && certo("FARINA 00 KG 25", "SC", 25) && certo("MASCARPONE 1.000 GR", "PZ", 1),
    "«2K», «125 G», «KG 25», «1.000 GR» (punto delle migliaia)");
  ok(certo("POLPO CONGELATO IQF T6 MAURITANIA (OCC) - 12KG", "CT", 12) && certo("SEPPIA PULITA CONGELATA 100/200 IQF (CTC) - 5 KG", "CT", 5),
    "il cartone di pesce: 12 kg e 5 kg (il «100/200» e il «T6» sono pezzature)");
  ok(certo("SALMONE NORVEGIA A FILETTI TRIM C 1/1,4KG IVP X7KG C.", "CT", 7), "«1/1,4KG» e' la pezzatura del filetto, «X7KG» il collo");
  ok(certo("PASTA FILLO 12 X 450 GR", "CT", 5.4) && ambiguo("PASTA FILLO 12 X 450 GR", "PZ", [0.45, 5.4]),
    "«12 X 450 GR»: a CT 5,4 kg; a PZ non si sa se il pezzo e' la confezione o il cartone (da scegliere)");
  ok(certo("ALGA WAKAME 10PZ X 1KG", "PZ", 1) && certo("ALGA WAKAME 10PZ X 1KG", "CT", 10) && certo("FROLLIDEA 10 CF X 1 KG", "CF", 1),
    "«10PZ X 1KG» a PZ 1 kg, a CT 10 kg; «10 CF X 1 KG» a CF 1 kg");
  ok(certo("CREMA CAFFE SL  BUSTA DA 1 Kg CT* 16 PZ", "CT", 16) && certo("CREMA CAFFE SL  BUSTA DA 1 Kg CT* 16 PZ", "PZ", 1)
    && certo("ORZO BIO BST*200G CT*10", "CT", 2), "«BUSTA DA 1 Kg CT* 16 PZ»: il cartone 16 kg, il pezzo 1 kg; «BST*200G CT*10» a CT 2 kg");
  ok(certo("POLPETTE 15 GR CARNE TRAD. P. FORNO 3X1000 GR", "CT", 3), "«POLPETTE 15 GR … 3X1000 GR» a CT: 3 kg, i 15 g sono la polpetta");
  ok(ambiguo(FDL, "PZ", [0.167, 1]) && certo(FDL, "VS", 1), "«167 G VASC.1KG»: a PZ due pesi da scegliere, a vaschette 1 kg");
  ok(ambiguo("DELIZIA LIMONE MONO 12PZ 110GR SAL DE RISO", "PZ", [0.11, 1.32]), "«12PZ 110GR» non dice se 110 g e' il pezzo o la confezione");
  ok(assente("FARINA MANITOBA", "PZ", "nessuno") && assente("GRANA PADANO 1/8 (PESO 4/5KG)", "PZ", "intervallo")
    && assente("OLIO EXTRAVERGINE DI OLIVA RIBATTI 5LT", "PZ", "volume") && assente("GAMBERO ROSSO KG 20/30", "PZ", "nessuno"),
    "nessun peso, un intervallo, un volume, una pezzatura «KG 20/30»: niente da leggere");
  ok(assente("TONNO BUSTA 1KG SCUDO", "CT", "interno") && certo("TONNO BUSTA 1KG SCUDO", "PZ", 1)
    && assente("ZUCCHERO BUSTINE 5G", "CT", "interno"), "1 kg e' la busta: a pezzo si', a cartone no (quante buste, non si sa)");
  ok(certo("PATATE SURG. K2.5", "PZ", 2.5) && certo("PATATE K 2,5", "PZ", 2.5) && certo("PATATE FRITTE 2,5 K", "PZ", 2.5)
    && M.pesoPer("PATATE SURG. K2.5", "PZ").testo === "K2.5", "D-136: «K2.5», «K 2,5», «2,5 K» sono 2,5 kg anche senza la G");
  ok(ambiguo("PATATE K2.5 X4", "PZ", [2.5, 10]) && certo("PATATE K2.5 X4", "CT", 10) && assente("GRANA (PESO 4/5 K)", "PZ", "intervallo"),
    "«K2.5 X4» a PZ non si sa se moltiplica (da scegliere), a CT 10 kg; «4/5 K» resta un intervallo");
  const conti = (d, u) => M.contiPer(d, u).map(k => k.f + " " + k.a).join("|");
  ok(conti(UOVA, "NR") === "30 UNITÀ" && conti("PANNA DA CUCINA 1LT", "PZ") === "1 LT" && conti("ORZO BIO BST*200G CT*10", "CT") === "10 UNITÀ"
    && conti("PASTA FILLO 12 X 450 GR", "CT") === "12 UNITÀ" && conti("FARINA MANITOBA", "PZ") === "" && conti("ALGA WAKAME 10PZ X 1KG", "PZ") === "",
    "D-136: i conteggi letti: 30 unità per NR, 1 LT per PZ, 10 unità per CT, 12 unità per CT; niente dove non c'e' o e' gia' l'unita'");
  ok(conti("TORTINA CAROTE VEGANA GR 0,075 X24PZ - I DESSERT", "PZ") === "24 UNITÀ",
    "D-139: «TORTINA … X24PZ» a PZ sono 24 UNITÀ per PZ, non «24 PZ per PZ»");
  ok(certo("GAMBERONI", "GR", 0.001) && certo("X", "KGM", 1) && M.pesoPer("OLIO 5LT", "LT").stato === "volume"
    && M.pesoPer("X 1KG", "N/D").stato === "nd", "l'unita' e' gia' un peso (GR, KGM): fattore fisso; LT e N/D non si toccano");

  /* ------------------------------------------------------------- 2. le righe */
  const tutte = () => M.righeIn({ from: "0000-01-01", to: "9999-12-31" });
  const di = (desc, forn) => tutte().filter(r => r.prodotto === desc && (!forn || r.fornitore === forn));
  const pat = di(PAT, F1);
  ok(pat.length === 2 && pat.every(r => r.unita === "KG" && vicino(r.qty, 5) && r.qtyFatt === 2 && r.umConv === "PZ" && r.kgU === 2.5),
    "le patate a pezzi sono in KG: 2 PZ × 2,5 kg = 5 kg, e la fattura resta su qtyFatt/umConv");
  ok(vicino(pat[0].totale / pat[0].qty, 1.72) && vicino(pat[1].totale / pat[1].qty, 1.8), "il prezzo e' €/kg: 1,72 e 1,80 (il totale non cambia)");
  ok(di(PAT2)[0].unita === "KG" && vicino(di(PAT2)[0].qty, 2.5), "le patate a cartone: 1 CT × 2,5 kg");
  ok(di("GAMBERI SGUSCIATI")[0].unita === "KG" && vicino(di("GAMBERI SGUSCIATI")[0].qty, 0.5), "500 GR = 0,5 kg");
  ok(["FARINA MANITOBA", FDL, "GRANA PADANO 1/8 (PESO 4/5KG)"].every(d => di(d)[0].unita === "PZ" && di(d)[0].qtyFatt === undefined),
    "farina (senza peso), fior di latte (due pesi), grana (intervallo) restano a pezzi");
  ok(di("LATTE INTERO 1LT")[0].unita === "LT" && di("ACQUA NATURALE 1,5KG")[0].unita === "PZ" && di("CARTA FORNO 5KG")[0].unita === "PZ",
    "il latte resta in LT, l'acqua (bevanda) e la carta forno (materiale) restano a pezzi anche col peso scritto");

  /* ------------------------------------------------------------- 3. la scheda dell'articolo */
  D.querySelector("#per button[data-k='90']").click();
  const scheda = () => D.getElementById("mdz-scheda-art-inner");
  const box = () => scheda() && scheda().querySelector("[data-pk-box]");
  const tasti = () => box() ? [...box().querySelectorAll("button[data-pk]")] : [];
  const acceso = () => tx(tasti().find(b => b.classList.contains("on")));
  w.MEDUZA_APRI_ARTICOLO({ prodotto: PAT, fornitore: F1 });
  ok(!!box() && /UNITÀ DI MISURA/.test(tx(box())), "la scheda delle patate ha «⚖️ UNITÀ DI MISURA»");
  ok(acceso() === "2,5 kg per PZ" && tasti().some(b => tx(b) === "Come in fattura (PZ)"),
    "acceso «2,5 kg per PZ», accanto «Come in fattura (PZ)» (" + acceso() + ")");
  ok(/«2\.5K» nella descrizione/.test(tx(box())), "dice da dove viene il peso: «2.5K» nella descrizione");
  const tMin = tx(scheda().querySelector("[data-sa-pt='min']"));
  ok(/Minimo/.test(tMin) && /1,72\s€\/KG/.test(tMin), "i prezzi della scheda sono in €/KG: minimo 1,72 €/KG (" + tMin + ")");
  const inpB = scheda().querySelector("input[data-base-k]");
  ok(inpB && inpB.value === "1,72" && /Avevi scritto in €\/PZ \(4,3\)/.test(tx(scheda())),
    "il benchmark scritto prima a 4,30 €/PZ vale 1,72 €/KG, e la scheda lo dice");
  const ff = tx(scheda().querySelector("[id$='-ff']"));
  ok(/5,00\s*2,00 PZ × 2,5 kg/.test(ff), "fra le fatture: 5 kg, e sotto «2,00 PZ × 2,5 kg»");

  tasti().find(b => tx(b) === "Come in fattura (PZ)").click();
  await pausa(80);
  const b0 = inviati[0] && inviati[0].peso_man && inviati[0].peso_man[0];
  ok(inviati.length === 1 && Object.keys(inviati[0]).join() === "peso_man" && b0 && b0.descrizione === PAT && b0.fornitore === F1
    && b0.unita === "PZ" && b0.kg === "fattura", "«Come in fattura (PZ)»: UNA richiesta { peso_man } con descrizione, fornitore, PZ e «fattura»");
  ok(di(PAT, F1).every(r => r.unita === "PZ" && r.qty === 2 && r.pesoMan), "le patate tornano a pezzi, segnate come scelta a mano");
  const alP = M.D.alert_prezzi.find(a => a.prodotto === PAT);
  ok(alP && alP.unita === "PZ" && alP.prezzo_iniziale === 4.3 && alP.storia[1].p === 4.5, "...anche la serie del notturno, coi prezzi di prima esatti");
  ok(!!box() && acceso() === "Come in fattura (PZ)" && /✋ Scelto a mano: contato in PZ/.test(tx(box())),
    "la scheda si riapre da sola: acceso «Come in fattura (PZ)», «✋ Scelto a mano»");
  tasti().find(b => tx(b) === "2,5 kg per PZ").click();
  await pausa(80);
  ok(inviati[1] && inviati[1].peso_man[0].kg === null && di(PAT, F1).every(r => r.unita === "KG" && !r.pesoMan),
    "tornare a «2,5 kg per PZ» toglie la scelta a mano (kg null) e le patate tornano in KG da sole");

  /* ------------------------------------------------------------- 4. senza peso: si scrive a mano (D-136) */
  w.MEDUZA_APRI_ARTICOLO({ prodotto: "FARINA MANITOBA", fornitore: F4 });
  const avv = () => box() && box().querySelector("[data-pk-avv]");
  const nMan = () => box().querySelector("input[data-pk-n]"), aMan = () => box().querySelector("select[data-pk-a]");
  const usa = () => box().querySelector("button[data-pk-man]");
  ok(!tasti().some(b => /🔒/.test(tx(b))) && acceso() === "Come in fattura (PZ)" && nMan() && usa() && avv().hidden
    && /Se sai quanto pesa un PZ, scrivilo qui sotto/.test(tx(box())) && /⚠️ nella descrizione non c'è il peso: quello che scrivi vale/.test(tx(box())),
    "farina senza peso: «Come in fattura (PZ)» acceso, nessun lucchetto, il campo «a mano» con l'avviso che il peso non c'e'");
  const prima = inviati.length;
  nMan().value = "abc"; usa().click();
  await pausa(30);
  ok(!avv().hidden && /un numero sopra zero/.test(tx(avv())) && inviati.length === prima, "un numero sbagliato si dice e non parte");
  ok([...aMan().options].map(o => o.value).join() === "KG,UNITÀ,LT", "a mano si sceglie fra KG, UNITÀ e LT (non PZ)");
  nMan().value = "1"; aMan().value = "UNITÀ"; usa().click();
  await pausa(30);
  ok(/è come in fattura/.test(tx(avv())) && inviati.length === prima, "«1 unità per PZ» e' come in fattura: si dice e non parte");
  nMan().value = "1"; aMan().value = "KG"; usa().click();
  await pausa(80);
  const bf = inviati[inviati.length - 1].peso_man[0];
  ok(inviati.length === prima + 1 && bf.kg === 1 && bf.a === undefined && bf.unita === "PZ"
    && di("FARINA MANITOBA").every(r => r.unita === "KG" && r.qty === 5 && vicino(r.totale / r.qty, 2)),
    "scritto 1 kg a mano: { kg: 1 }, la farina e' 5 kg a 2 €/kg");
  ok(!!box() && acceso() === "1 kg per PZ" && /✋ Scelto a mano: 1 kg per PZ/.test(tx(box())) && nMan().value === "1",
    "la scheda si riapre: acceso «1 kg per PZ», e il campo dice 1");
  tasti().find(b => tx(b) === "Come in fattura (PZ)").click();
  await pausa(80);
  ok(inviati[inviati.length - 1].peso_man[0].kg === null && di("FARINA MANITOBA")[0].unita === "PZ", "«come in fattura» toglie la scelta: torna a pezzi");
  w.MEDUZA_APRI_ARTICOLO({ prodotto: "GRANA PADANO 1/8 (PESO 4/5KG)", fornitore: F3 });
  ok(/intervallo/.test(tx(box())) && /«4\/5KG»/.test(tx(box())) && !!nMan(), "il grana a intervallo: lo dice («4/5KG»), e il peso si puo' scrivere");

  /* ------------------------------------------------------------- 4b. in pezzi, col conteggio letto (D-136) */
  w.MEDUZA_APRI_ARTICOLO({ prodotto: UOVA, fornitore: F3 });
  ok(acceso() === "Come in fattura (NR)" && tasti().some(b => tx(b) === "30 unità per NR") && /in fattura NR\s*misurato in NR/.test(tx(box())),
    "le uova: «Come in fattura (NR)» e «30 unità per NR»; «in fattura NR», «misurato in NR»");
  tasti().find(b => tx(b) === "30 unità per NR").click();
  await pausa(80);
  const bu = inviati[inviati.length - 1].peso_man[0];
  ok(bu.kg === 30 && bu.a === "UNITÀ" && bu.unita === "NR" && di(UOVA).every(r => r.unita === "UNITÀ" && r.qty === 60 && vicino(r.totale / r.qty, 0.3)),
    "scelto «30 unità per NR»: { kg: 30, a: UNITÀ }, 60 uova a 0,30 €/UNITÀ");
  ok(acceso() === "30 unità per NR" && /✋ Scelto a mano: 30 unità per NR, prezzi in €\/UNITÀ/.test(tx(box())) && aMan().value === "UNITÀ"
    && /in fattura NR\s*misurato in UNITÀ/.test(tx(box())),
    "la scheda: acceso «30 unità per NR», «prezzi in €/UNITÀ», «in fattura NR» e «misurato in UNITÀ»");
  ok(/2,00 NR × 30 unità/.test(tx(scheda().querySelector("[id$='-ff']"))) && /Contato in UNITÀ: 30 unità per NR/.test(M.pesoNota(di(UOVA)[0])),
    "fra le fatture «2,00 NR × 30 unità», e il bollino «Contato in UNITÀ: 30 unità per NR»");
  ok(M.pesoManuale(UOVA, F3, "NR") === "UNITÀ:30" && M.convUnica(di(UOVA)).a === "UNITÀ", "la scelta si ricorda come «UNITÀ:30»");
  M.pesoManualeScritto([[UOVA, F3, "NR", 30, "PZ"]]);
  ok(M.pesoManuale(UOVA, F3, "NR") === "UNITÀ:30" && di(UOVA).every(r => r.unita === "UNITÀ"), "un «PZ» salvato prima di D-139 si legge come UNITÀ");
  nMan().value = "2,5"; aMan().value = "KG"; usa().click();
  await pausa(80);
  ok(inviati[inviati.length - 1].peso_man[0].kg === 2.5 && inviati[inviati.length - 1].peso_man[0].a === undefined
    && di(UOVA).every(r => r.unita === "KG" && r.qty === 5), "dal PZ si passa a mano a 2,5 kg per NR, col decimale con la virgola");
  tasti().find(b => tx(b) === "Come in fattura (NR)").click();
  await pausa(80);
  w.MEDUZA_APRI_ARTICOLO({ prodotto: "LATTE INTERO 1LT", fornitore: F3 });
  /* D-182: il latte in LT e' gia' una misura, ma lo si puo' lo stesso contare in un'altra unita' (a mano); l'automatico non c'e' */
  ok(scheda() && box() && box().querySelector("input[data-pk-n]") && !/Contato in KG/.test(tx(box())) && /Resta in LT, come in fattura/.test(tx(box())),
    "il latte in LT: resta come in fattura, ma ha il campo «a mano» per scegliere un'altra unità (D-182)");
  w.MEDUZA_APRI_ARTICOLO({ prodotto: "GAMBERI SGUSCIATI", fornitore: F2 });
  ok(box() && acceso() === "meno di 0,01 kg per GR" && /In fattura è già un peso \(GR\)/.test(tx(box())), "i gamberi a GR: gia' un peso, contato in KG");

  /* ------------------------------------------------------------- 5. due pesi: si sceglie, anche da Non classificato */
  D.querySelector("#nav button[data-t='referenze']").click();
  const sub = () => D.querySelector("details[data-sub-pk]");
  ok(sub() && sub().closest("details[data-cat='Non classificato']") && !sub().querySelector("[data-pk-riga]")
    && /si carica all'apertura/.test(tx(sub().querySelector("summary"))), "Non classificato › «⚖️ Peso da scegliere», chiusa e non ancora disegnata");
  sub().open = true;
  await pausa(30);
  const vFdl = () => [...sub().querySelectorAll("[data-pk-riga]")].find(r => tx(r).indexOf(FDL) === 0);
  ok(vFdl() && !/PATATE|FARINA/.test(tx(sub().querySelector("[data-pk-corpo]")).replace(/.*?fatture con la stessa descrizione dello stesso fornitore\./, "")),
    "dentro c'e' il fior di latte (due pesi), non le patate (un peso) ne' la farina (nessun peso)");
  ok(/prodotti contati a pezzi sono passati in KG da soli/.test(tx(sub())) && /restano come in fattura perché il peso non c'è/.test(tx(sub())),
    "l'elenco dice quanti sono passati in KG da soli e quanti restano senza peso");
  const tFdl = [...vFdl().querySelectorAll("button[data-pk]")].map(tx);
  ok(tFdl.join("|") === "Come in fattura (PZ)|0,17 kg per PZ|1 kg per PZ" && /più pesi possibili \(«167 G», «VASC\.1KG»\)/.test(tx(vFdl())),
    "tre tasti: come in fattura (acceso), 167 g o 1 kg per PZ, e dice quali pesi ha letto (" + tFdl.join(" | ") + ")");
  [...vFdl().querySelectorAll("button[data-pk]")].find(b => tx(b) === "1 kg per PZ").click();
  await pausa(80);
  ok(inviati[inviati.length - 1].peso_man[0].kg === 1 && di(FDL).every(r => r.unita === "KG" && r.qty === 3 && vicino(r.totale / r.qty, 8)),
    "scelto 1 kg: { kg: 1 }, e il fior di latte e' 3 kg a 8 €/kg");
  ok(sub() && sub().open && /scelti a mano/.test(tx(sub().querySelector("summary"))) && /✋ Scelto a mano: 1 kg per PZ/.test(tx(vFdl())),
    "l'elenco si riapre, e il fior di latte e' fra i «scelti a mano»");
  ok(M.pesoManuale("  fior di latte 167 g vasc.1kg", "Latteria Buona S.R.L.", "pz") === 1, "la scelta vale per descrizione, fornitore e unita' normalizzati");
  w.MEDUZA_APRI_ARTICOLO({ prodotto: FDL, fornitore: F3 });
  tasti().find(b => tx(b) === "Come in fattura (PZ)").click();
  await pausa(80);
  ok(inviati[inviati.length - 1].peso_man[0].kg === null && di(FDL).every(r => r.unita === "PZ" && r.qty === 3),
    "dalla scheda, «come in fattura» (che e' l'automatico) toglie la scelta: kg null, torna a pezzi");

  /* D-137: il periodo, il clic sul prodotto, «Salva», niente «ultima» ne' «·», i pesi in kg */
  ok(M.kgTxt(0.8) === "0,8 kg" && M.kgTxt(0.167) === "0,17 kg" && M.kgTxt(2.5) === "2,5 kg" && M.kgTxt(0.001) === "meno di 0,01 kg",
    "i pesi sempre in kg: 0,8 kg, 0,17 kg, 2,5 kg (mai «800 g»)");
  D.querySelector("#nav button[data-t='referenze']").click();
  sub().open = true;
  await pausa(30);
  ok(/trimestre: \d+ da scegliere/.test(tx(sub().querySelector("summary"))) && /Nel periodo scelto \(trimestre/.test(tx(sub())),
    "l'elenco dice il periodo della barra («trimestre»)");
  ok(!/ultima/.test(tx(sub().querySelector("[data-pk-corpo]"))) && !/·/.test(tx(sub()))
    && [...sub().querySelectorAll("button[data-pk-man]")].every(b => tx(b) === "Salva"),
    "niente «ultima gg/mm/aaaa», niente «·» come separatore, e il tasto e' «Salva»");
  ok(vFdl() && !/\d+ righ[ae]|€/.test(tx(vFdl().querySelector(".pk-d"))) && /in fattura PZ\s*misurato in PZ/.test(tx(vFdl())),
    "D-139: nella voce niente righe ne' spesa, e «in fattura PZ», «misurato in PZ»");
  const apriPk = vFdl() && vFdl().querySelector("button[data-pk-apri]");
  const apriVero = w.MEDUZA_APRI_ARTICOLO, aperti = [];
  w.MEDUZA_APRI_ARTICOLO = q => { aperti.push(q); return apriVero(q); };
  if (apriPk) apriPk.click();
  w.MEDUZA_APRI_ARTICOLO = apriVero;
  ok(apriPk && aperti.length === 1 && aperti[0].prodotto === FDL && aperti[0].fornitore === F3 && scheda() && tx(scheda()).indexOf(FDL) >= 0,
    "il fior di latte nell'elenco si clicca e apre la sua scheda");
  /* D-138: cambiare periodo non chiude la sezione aperta: si aggiorna e basta */
  for (let p = sub(); p; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;   // come chi ci arriva dall'albero
  await pausa(30);
  D.querySelector("#per button[data-k='30']").click();
  await pausa(60);
  const aperteSu = d => { for (let p = d; p; p = p.parentElement) if (p.tagName === "DETAILS" && !p.open) return false; return true; };
  ok(sub() && sub().open && aperteSu(sub()) && vFdl() && /30 giorni: \d+ da scegliere/.test(tx(sub().querySelector("summary"))),
    "D-138: a 30 giorni «Peso da scegliere» resta aperta (e l'albero sopra), col fior di latte e il periodo nuovo");
  D.querySelector("#per button[data-k='15']").click();
  await pausa(30);
  if (sub()) { sub().open = true; await pausa(30); }
  ok(!sub() || (vFdl() && /15 giorni/.test(tx(sub().querySelector("summary")))),
    "a 15 giorni il fior di latte (comprato 8 giorni fa) c'e' ancora: l'elenco segue il periodo");
  D.querySelector("#per button[data-k='90']").click();
  await pausa(30);

  /* ------------------------------------------------------------- 6. Alert prezzi */
  D.querySelector("#nav button[data-t='alert']").click();
  const sez = D.getElementById("al-bench");
  const cat = [...sez.querySelectorAll("details.bn-cat")].find(d => tx(d.querySelector(".bn-cat-t b")) === "Ortofrutta");
  if (cat) { cat.open = true; await pausa(30); }
  const riga = d => [...sez.querySelectorAll("tbody tr[data-fq]")].find(tr => tr.cells[0].textContent.indexOf(d) === 0);
  const r1 = riga(PAT), r2 = riga(PAT2);
  ok(r1 && r2 && /KG ⚖ da PZ/.test(tx(r1.cells[0])) && /KG ⚖ da CT/.test(tx(r2.cells[0])),
    "nel Benchmark le patate sono in KG, col bollino «⚖ da PZ» e «⚖ da CT»");
  ok(r1 && /^1,72\s€ a mano/.test(tx(r1.cells[2])), "il benchmark scritto a 4,30 €/PZ vale 1,72 €/KG, a mano (" + tx(r1 && r1.cells[2]) + ")");
  ok(r2 && /^1,72\s€/.test(tx(r2.cells[2])) && /\+16,3%/.test(tx(r2.cells[4])),
    "le patate a cartone (2,00 €/kg) si confrontano con le altre al KG: benchmark 1,72 €, +16,3%");
  ok(!/senza acquisti nel periodo scelto/.test(tx(sez)), "il benchmark in €/PZ non finisce fra quelli «senza acquisti nel periodo»");
  const al = M.D.alert_prezzi.find(a => a.prodotto === PAT);
  ok(al && al.unita === "KG" && vicino(al.prezzo_iniziale, 1.72) && vicino(al.prezzo_attuale, 1.8) && vicino(al.storia[0].p, 1.72)
    && vicino(al.qty_iniziale, 5) && al.scostamento_pct === 4.7 && al.impatto_euro === 0.8,
    "la serie del notturno in KG: 1,72 → 1,80 €/kg, tappe e quantita' convertite, percentuale ed euro fermi");
  ok(/⚖ da PZ/.test(M.pesoNota(al)) && /2,5 kg per PZ/.test(M.pesoNota(al)), "e porta il bollino col peso");

  /* ------------------------------------------------------------- 7. prima della tabella sul Pi */
  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  const b = await apri({ tabellaAssente: true });
  b.w.document.querySelector("#per button[data-k='90']").click();
  b.w.MEDUZA_APRI_ARTICOLO({ prodotto: PAT, fornitore: F1 });
  const bx = b.w.document.querySelector("#mdz-scheda-art-inner [data-pk-box]");
  ok(bx && [...bx.querySelectorAll("button[data-pk]")].every(x => x.disabled) && /si attiva quando il database avrà la tabella nuova/.test(tx(bx)),
    "senza la tabella su Neon i tasti sono spenti, e la scheda dice perche'");
  ok(!b.errori.length, "nessun errore JS senza la tabella");

  await suPostgres();
  await api();
  fine();
})().catch(e => { console.error(e); process.exit(1); });

/* ------------------------------------------------------------- 8a. l'API su un Postgres vero (PGlite) */
/* Come check_preventivi: PGlite sta in tmp/pglite, fuori dal repo. Senza, la parte si salta e lo dice. */
async function suPostgres() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto 8a: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); return; }
  const { PGlite } = require(dirPg);
  const pg = new PGlite();
  const q = async (t, p) => { const r = await pg.query(t, p || []); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove";
  process.env.MEDUZA_TENANT = "meduza";
  const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
  process.env.MEDUZA_USER = "meduza";
  process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove");
  process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const COOKIE = A.COOKIE + "=" + A.cookieEnv(A.config(process.env));
  const schema = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(schema);
  await pg.exec(schema);
  ok(true, "PG: schema.sql (con peso_manuale) si applica due volte di seguito");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza — Bisceglie')");
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
  const H = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const chiama = async (method, body) => {
    let fine; const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k] = v; }, end(b) { fine(b || ""); } };
    await H({ method, url: "/api/prezzi_base", headers: { cookie: COOKIE, "content-type": "application/json" },
      body: body == null ? undefined : JSON.stringify(body) }, res);
    const t = await fatto;
    return { code: res.statusCode, j: t ? JSON.parse(t) : null };
  };
  const riga = async () => (await pg.query("SELECT kg, chi FROM peso_manuale WHERE tenant_id='meduza' AND descrizione=$1", [PAT])).rows;
  let r = await chiama("GET");
  ok(r.code === 200 && r.j.peso_man_ok === true && r.j.peso_man.length === 0, "PG: GET con la tabella, vuota: peso_man_ok true");
  r = await chiama("POST", { peso_man: [{ descrizione: PAT, fornitore: F1, unita: "PZ", kg: 2.5 }] });
  let x = await riga();
  ok(r.code === 200 && x.length === 1 && Number(x[0].kg) === 2.5 && x[0].chi === "meduza", "PG: 2,5 kg scritti, con chi");
  r = await chiama("POST", { peso_man: [{ descrizione: PAT, fornitore: F1, unita: "PZ", kg: "fattura" }] });
  x = await riga();
  ok(r.code === 200 && x.length === 1 && x[0].kg === null, "PG: «fattura» diventa kg NULL sulla stessa riga");
  r = await chiama("GET");
  ok(JSON.stringify(r.j.peso_man) === JSON.stringify([[PAT, F1, "PZ", "fattura"]]), "PG: GET la rilegge come «fattura»");
  r = await chiama("POST", { peso_man: [{ descrizione: PAT, fornitore: F1, unita: "PZ", kg: 4, a: "PZ" }] });
  r = await chiama("GET");
  ok(JSON.stringify(r.j.peso_man) === JSON.stringify([[PAT, F1, "PZ", 4, "PZ"]]), "PG (D-136): 4 PZ per PZ si rilegge con a_unita");
  r = await chiama("POST", { peso_man: [{ descrizione: PAT, fornitore: F1, unita: "PZ", kg: "fattura" }] });
  r = await chiama("POST", { peso_man: [{ descrizione: PAT, fornitore: F1, unita: "PZ", kg: null }] });
  ok(r.code === 200 && !(await riga()).length, "PG: kg null cancella la riga: torna l'automatico");
  const au = (await pg.query("SELECT azione, entita, campi FROM audit WHERE entita='peso_manuale' ORDER BY id")).rows;
  ok(au.map(a => a.azione).join() === "crea,modifica,modifica,modifica,cancella"
    && au[1].campi.kg.da === "2.5 kg per PZ" && au[1].campi.kg.a === "come in fattura (PZ)",
    "PG: tre voci nel registro, nella stessa transazione: crea, modifica, cancella (" + au.map(a => a.azione).join() + ")");
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
}

/* ------------------------------------------------------------- 8. l'API, con un database finto */
async function api() {
  const lib = p => path.join(ROOT, "api", "_lib", p);
  const finto = (f, exp) => { require.cache[f] = { id: f, filename: f, loaded: true, exports: exp }; };
  const query = [], audit = [];
  let sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  let attuale, attualeA = null, rotta = false;
  const cli = { query: async (sql, v) => {
    query.push([sql.replace(/\s+/g, " ").trim(), v]);
    if (/^SELECT kg, a_unita FROM peso_manuale/.test(sql)) return { rows: attuale === undefined ? [] : [{ kg: attuale, a_unita: attualeA }] };
    if (/^SELECT descrizione, fornitore, unita, kg, a_unita FROM peso_manuale/.test(sql)) {
      if (rotta) throw new Error('relation "peso_manuale" does not exist');
      return { rows: [{ descrizione: "D", fornitore: "F", unita: "PZ", kg: "2.500000", a_unita: null }, { descrizione: "D2", fornitore: "F", unita: "CT", kg: null, a_unita: null },
        { descrizione: "D3", fornitore: "F", unita: "NR", kg: "30", a_unita: "PZ" }] };
    }
    return { rows: [] };
  } };
  finto(lib("auth.js"), Object.assign({}, require(lib("auth.js")), {
    config: () => ({ errore: null }), accesso: async () => ({ sess }) }));
  finto(lib("db.js"), { pool: () => cli, transazione: async (p, fn) => fn(cli) });
  finto(lib("audit.js"), Object.assign({}, require(lib("audit.js")), { scrivi: async (c, t, s, a) => audit.push(a) }));
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
  const H = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const chiama = async (method, body) => {
    const res = { statusCode: 0, h: {}, setHeader(k, v) { this.h[k] = v; }, end(b) { this.body = b; } };
    await H({ method, url: "/api/prezzi_base", headers: {}, body: body == null ? undefined : JSON.stringify(body) }, res);
    return { code: res.statusCode, j: res.body ? JSON.parse(res.body) : null };
  };
  const pm = (kg, unita, extra) => ({ peso_man: [Object.assign({ descrizione: PAT, fornitore: F1, unita: unita || "PZ", kg }, extra || {})] });
  let r = await chiama("GET");
  ok(r.code === 200 && JSON.stringify(r.j.peso_man) === JSON.stringify([["D", "F", "PZ", 2.5], ["D2", "F", "CT", "fattura"], ["D3", "F", "NR", 30, "PZ"]]) && r.j.peso_man_ok === true,
    "API GET: le scelte arrivano come [descrizione, fornitore, unita, kg | «fattura»], con peso_man_ok");
  rotta = true;
  r = await chiama("GET");
  ok(r.code === 200 && r.j.peso_man.length === 0 && r.j.peso_man_ok === false && r.j.prezzi,
    "API GET senza la tabella: peso_man vuoto, peso_man_ok false, il resto risponde");
  rotta = false;
  for (const [brutta, cosa] of [[pm(2.5, "pz"), "unita' minuscola"], [pm(2.5, "KG"), "un KG contato in kg (la stessa unità, D-182)"], [pm(2.5, "N/D"), "N/D"],
      [pm(0), "peso 0"], [pm(2000), "peso oltre 1.000 kg"], [pm("2,5"), "peso scritto come testo"], [pm(2.5, "PZ", { fornitore: "" }), "senza fornitore"], [pm(30, "NR", { a: "pz" }), "unita' in cui contare minuscola"],
      [pm(200000, "NR", { a: "PZ" }), "oltre 100.000 pezzi"]]) {
    r = await chiama("POST", brutta);
    ok(r.code === 400, "API: " + cosa + " si rifiuta (400)");
  }
  sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: false } };
  r = await chiama("POST", pm(2.5));
  ok(r.code === 403, "API: senza il permesso dei benchmark si rifiuta (403)");
  sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  query.length = 0;
  r = await chiama("POST", pm(2.5));
  const ins = query.find(q => /^INSERT INTO peso_manuale/.test(q[0]));
  ok(r.code === 200 && JSON.stringify(r.j.scritto) === JSON.stringify([[PAT, F1, "PZ", 2.5]])
    && ins && ins[1].join("|") === ["meduza", PAT, F1, "PZ", 2.5, "prova", null].join("|"),
    "API: il peso si scrive con tenant, descrizione, fornitore, unita', kg e chi");
  ok(audit.length === 1 && audit[0].entita === "peso_manuale" && audit[0].azione === "crea"
    && audit[0].campi.kg.da === "automatico" && audit[0].campi.kg.a === "2.5 kg per PZ", "API: il registro dice «automatico → 2.5 kg per PZ»");
  attuale = "2.500000"; query.length = 0;
  r = await chiama("POST", pm("fattura"));
  ok(r.code === 200 && r.j.scritto[0][3] === "fattura" && query.find(q => /^INSERT INTO peso_manuale/.test(q[0]))[1][4] === null
    && audit[1] && audit[1].azione === "modifica" && audit[1].campi.kg.a === "come in fattura (PZ)",
    "API: «fattura» si scrive come kg NULL, e il registro dice «come in fattura (PZ)»");
  attuale = null; query.length = 0;
  r = await chiama("POST", pm(null));
  ok(r.code === 200 && r.j.scritto[0][3] === null && query.some(q => /^DELETE FROM peso_manuale/.test(q[0]))
    && audit[2] && audit[2].azione === "cancella" && audit[2].campi.kg.a === "automatico", "API: kg null cancella la scelta e torna «automatico»");
  attuale = "2.500000";
  r = await chiama("POST", pm(2.5));
  ok(audit.length === 3, "API: riscrivere lo stesso peso non sporca il registro");
  query.length = 0;
  r = await chiama("POST", pm(30, "NR", { a: "UNITÀ" }));
  ok(r.code === 200 && JSON.stringify(r.j.scritto) === JSON.stringify([[PAT, F1, "NR", 30, "UNITÀ"]])
    && query.find(q => /^INSERT INTO peso_manuale/.test(q[0]))[1][6] === "UNITÀ" && audit[3] && audit[3].campi.kg.a === "30 UNITÀ per NR",
    "API (D-136, D-139): 30 unità per NR si scrive con a_unita UNITÀ, e il registro dice «30 UNITÀ per NR»");
  attuale = "30"; attualeA = "UNITÀ";
  r = await chiama("POST", pm(30, "NR", { a: "UNITÀ" }));
  ok(audit.length === 4, "API: riscrivere lo stesso conteggio non sporca il registro");
  r = await chiama("POST", pm(30, "NR"));
  ok(audit.length === 5 && audit[4].campi.kg.da === "30 UNITÀ per NR" && audit[4].campi.kg.a === "30 kg per NR",
    "API: da 30 unità a 30 kg per NR e' una modifica, anche col numero uguale");
}

function fine() {
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
}
