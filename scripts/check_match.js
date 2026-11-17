/* MEDUZA — test del motore di classificazione (src/match.js).
   Regola guida: un FALSO POSITIVO e' peggio di nessun match. Percio' i casi
   "deve rifiutare" pesano quanto i casi "deve riconoscere", e un match giusto
   sulla referenza sbagliata conta come fallimento, non come mezzo successo.   */
const path = require("path");
const M = require(path.join(__dirname, "..", "src", "match.js"));
const tass = require(path.join(__dirname, "..", "config", "tassonomia.json"));
const conti = require(path.join(__dirname, "..", "config", "conti.json"));

const IDX = M.costruisci(tass);
let bad = 0, n = 0;
const fail = m => { console.error("FAIL " + m); bad = 1; };
const ok = m => { n++; console.log("ok   " + m); };

/* ------------------------------------------------ 0. coerenza della config */
const errCfg = M.validaConfig(tass);
if (errCfg.length) { errCfg.forEach(e => fail("config: " + e)); }
else ok("config tassonomia coerente (alias vs token, conv identita')");

if (IDX.collisioni.length) IDX.collisioni.forEach(c => fail(`alias condiviso "${c.alias}": ${c.a} / ${c.b}`));

/* ---------------------------------------------------- 1. normalizzazione */
const NORM = [
  ["MOLL.BIV.VIVI CT/10", "MOLL BIV VIVI CT 10"],
  ["OLIO E.V.O. CORATINA", "OLIO E V O CORATINA"],
  ["Mozzarella  fior di latte", "MOZZARELLA FIOR DI LATTE"],
  ["PARM.REGG.24 MESI", "PARM REGG 24 MESI"],
  ["Perché", "PERCHE"],
  ["BURRATA GR.300", "BURRATA GR 300"],
];
for (const [inp, att] of NORM) {
  const got = M.norm(inp);
  got === att ? ok(`norm "${inp}" -> "${got}"`) : fail(`norm "${inp}": atteso "${att}", ottenuto "${got}"`);
}
// l'espansione deve sciogliere le abbreviazioni, non inventare parole
M.expand("MOLL.BIV.VIVI CT/10").includes("MOLLUSCHI BIVALVI")
  ? ok("expand scioglie MOLL.BIV. -> MOLLUSCHI BIVALVI")
  : fail("expand non scioglie MOLL.BIV.: " + M.expand("MOLL.BIV.VIVI CT/10"));

// hasToken deve ancorare a inizio parola, non fare substring nudo
M.hasToken("COZZE NERE", "COZZ") ? ok("hasToken COZZ in COZZE NERE") : fail("hasToken COZZ");
!M.hasToken("SCOZZESE", "COZZ") ? ok("hasToken NON matcha COZZ dentro SCOZZESE") : fail("hasToken substring nudo su SCOZZESE");

/* --------------------------------------- 2. DEVONO essere riconosciuti */
const ACCETTA = [
  ["COZZE NERE KG",                  "PSC-BIV-COZZE-NERE",     { unita: "KG", qty: 20, totale: 90 }],
  ["MOLL.BIV.VIVI CT/10",            "PSC-BIV-COZZE-NERE",     { unita: "CT", qty: 3, totale: 135 }],
  ["Cozze nere pulite",              "PSC-BIV-COZZE-NERE",     { unita: "KG", qty: 10, totale: 55 }],
  ["GAMB.ROSSO GALLIPOLI CT",        "PSC-CRO-GAMBERO-ROSSO",  { unita: "CT", qty: 2, totale: 420 }],
  ["POLIPO FRESCO",                  "PSC-CEF-POLPO",          { unita: "KG", qty: 8, totale: 96 }],
  ["BRANZINO ALLEV.CT 5KG",          "PSC-FRE-BRANZINO",       { unita: "CT", qty: 4, totale: 210 }],
  ["SPIGOLA ALLEVAMENTO",            "PSC-FRE-BRANZINO",       { unita: "KG", qty: 12, totale: 126 }],
  ["MOZZ.FIORDILATTE KG",            "LAT-FIL-MOZZARELLA",     { unita: "KG", qty: 15, totale: 105 }],
  ["FIOR DI LATTE PIZZERIA",         "LAT-FIL-MOZZARELLA",     { unita: "CT", qty: 5, totale: 108 }],
  ["BURRATE ANDRIA NR",              "LAT-FIL-BURRATA",        { unita: "NR", qty: 40, totale: 132 }],
  ["PARM.REGG.24 MESI",              "LAT-STA-PARMIGIANO",     { unita: "KG", qty: 6, totale: 108 }],
  ["FAR.00 W300 SACCO 25KG",         "FAR-TEN-FARINA00-W300",  { unita: "SACCO", qty: 8, totale: 176 }],
  ["SEMOLA RIMAC.",                  "FAR-DUR-SEMOLA",         { unita: "SACCO", qty: 2, totale: 44 }],
  ["POM.DATTERINO CT 5KG",           "ORT-FRU-DATTERINO",      { unita: "CT", qty: 6, totale: 138 }],
  ["ZUCCHINE SCURE NOSTRANE",        "ORT-FRU-ZUCCHINE",       { unita: "KG", qty: 20, totale: 34 }],
  ["INSAL.MISTA BUSTE",              "ORT-FOG-INSALATA",       { unita: "BUSTA", qty: 12, totale: 42 }],
  ["OLIO EVO CORATINA LATTA 5LT",    "GRA-OLI-EVO-CORATINA",   { unita: "LATTA", qty: 4, totale: 340 }],
  ["OLIO EXTRAV.OLIVA CORATINA",     "GRA-OLI-EVO-CORATINA",   { unita: "LT", qty: 20, totale: 340 }],
  ["SCOTTONA F.QUARTO",              "CAR-BOV-SCOTTONA",       { unita: "KG", qty: 25, totale: 312 }],
  ["POLLO BUSTO CT 10KG",            "CAR-AVI-POLLO",          { unita: "CT", qty: 3, totale: 108 }],
  ["BIRRA ARTIG.33 CL",              "BEV-BIR-ARTIGIANALE33",  { unita: "CT", qty: 5, totale: 210 }],
  ["ACQUA NAT.1LT VETRO CT/12",      "BEV-ACQ-1LT-VETRO",      { unita: "CT", qty: 10, totale: 66 }],
  ["COCA COLA CL 20",                "BEV-BIB-COCACOLA20",     { unita: "CT", qty: 4, totale: 62 }],
  ["PRIMITIVO DOC BOT.750ML",        "VIN-ROS-PRIMITIVO",      { unita: "BOT", qty: 24, totale: 168 }],
  ["VERDECA SALENTO IGP",            "VIN-BIA-VERDECA",        { unita: "CT", qty: 6, totale: 198 }],
  ["DETERG.PROFESSIONALE",           "NFD-DET-PROFESSIONALE",  { unita: "TANICA", qty: 4, totale: 96 }],
  ["TOVAGLIETTE MONOUSO",            "NFD-MON-TOVAGLIATO",     { unita: "CT", qty: 2, totale: 78 }],
];
for (const [desc, codice, opts] of ACCETTA) {
  const r = M.matchRiga(desc, Object.assign({ indice: IDX }, opts));
  if (!r.ok) fail(`"${desc}" NON riconosciuta (atteso ${codice}) — ${r.motivo}`);
  else if (r.codice !== codice) fail(`"${desc}" -> ${r.codice}, atteso ${codice}`);
  else ok(`"${desc}" -> ${r.nome} [${r.metodo} ${r.score}]`);
}

/* ---------- 2b. refusi del SEPARATORE e troncamenti (D-021) ----------
   Due famiglie di errore che il corpus Aruba ha trovato e che il motore
   perdeva in silenzio (finivano in coda, cioe' costo manuale):
     - separatore scivolato di un carattere: `PAR.MREGG` invece di `PARM.REGG`
     - descrizione troncata dal gestionale del fornitore: `BRANZI.`
   La regola di sicurezza resta: la variante raddrizzata deve cadere su un
   alias ESATTO. Non partecipa al punteggio.                                */
const SEPARATORE = [
  ["PAR.MREGG.24 MESI",     "LAT-STA-PARMIGIANO",    { unita: "KG", qty: 6, totale: 108 }],
  ["POMD.ATTERINO CT 5KG",  "ORT-FRU-DATTERINO",     { unita: "CT", qty: 6, totale: 138 }],
  ["BIRRA AR.T33CL BOTT.",  "BEV-BIR-ARTIGIANALE33", { unita: "CT", qty: 5, totale: 210 }],
];
for (const [desc, codice, opts] of SEPARATORE) {
  const r = M.matchRiga(desc, Object.assign({ indice: IDX }, opts));
  if (!r.ok) fail(`separatore "${desc}" NON riconosciuta (atteso ${codice}) — ${r.motivo}`);
  else if (r.codice !== codice) fail(`separatore "${desc}" -> ${r.codice}, atteso ${codice}`);
  else if (!(r.avvisi || []).some(a => a.includes("raddrizzata")))
    fail(`separatore "${desc}": riconosciuta ma senza avviso di correzione`);
  else ok(`separatore scivolato "${desc}" -> ${r.nome} [${r.metodo}] con avviso`);
}

const TRONCATE = [
  ["BRANZI.",              "PSC-FRE-BRANZINO"],
  ["ZUCCHI.CT 8KG",        "ORT-FRU-ZUCCHINE"],
  ["DATTER.ROSSI",         "ORT-FRU-DATTERINO"],
  ["PRIMIT.DI MANDUR.DOC", "VIN-ROS-PRIMITIVO"],
];
for (const [desc, codice] of TRONCATE) {
  const r = M.matchRiga(desc, { indice: IDX, unita: "KG", qty: 5, totale: 60 });
  if (!r.ok) fail(`troncata "${desc}" NON riconosciuta (atteso ${codice}) — ${r.motivo}`);
  else if (r.codice !== codice) fail(`troncata "${desc}" -> ${r.codice}, atteso ${codice}`);
  else ok(`troncata "${desc}" -> ${r.nome} [${r.metodo} ${r.score}]`);
}

// Il gate del token si apre sul TRONCAMENTO, non sulla sostituzione di lettera.
M.hasTokenFuzzy("BRANZI", "BRANZIN") && M.hasTokenFuzzy("BRANZION", "BRANZIN")
  ? ok("hasTokenFuzzy: troncamento e trasposizione superano il gate")
  : fail("hasTokenFuzzy non regge troncamento/trasposizione");
!M.hasTokenFuzzy("POLP", "POLL") && !M.hasTokenFuzzy("GRANO", "GRANA")
  ? ok("hasTokenFuzzy: nessuna sostituzione di lettera (POLPO/POLLO, GRANO/GRANA)")
  : fail("hasTokenFuzzy accetta una sostituzione di lettera: apre POLLO/POLPO");
const VS = M.variantiSeparatore("PAR MREGG 24 MESI");
VS.includes("PARM REGG 24 MESI")
  ? ok("variantiSeparatore sposta un carattere attraverso il confine di parola")
  : fail("variantiSeparatore non genera PARM REGG: " + JSON.stringify(VS));
M.variantiSeparatore("COZZE").length === 0
  ? ok("variantiSeparatore su parola singola: nessuna variante")
  : fail("variantiSeparatore inventa varianti su una parola sola");

/* ------------------------------------- 3. DEVONO essere rifiutati (D-009) */
const RIFIUTA = [
  ["Mitili sgusciati 5kg",        "SGUSCIAT",   "prodotto trasformato: peso e resa non confrontabili"],
  ["FILETTO DI BRANZINO",         "FILETT",     "filetto != pesce intero: prezzo/kg incomparabile"],
  ["MAZZANCOLLE ARGENTINE KG",    null,         "specie diversa dal gambero rosso"],
  ["POLPO CONGELATO CT/6",        "CONGELAT",   "congelato != fresco"],
  ["MOSCARDINI FRESCHI KG",       "MOSCARDIN",  "specie diversa dal polpo"],
  ["MOZZARELLA DI BUFALA KG",     "BUFALA",     "bufala != fiordilatte"],
  ["STRACCIATELLA DI BURRATA",    "STRACCIATELL", "semilavorato, non la burrata"],
  ["PARMIGIANO GRATTUGIATO KG",   "GRATTUGIAT", "grattugiato: resa diversa"],
  ["PARMIGIANO REGGIANO 30 MESI", "30 MESI",    "stagionatura diversa = prezzo diverso"],
  ["FARINA MANITOBA SACCO 25KG",  "MANITOB",    "farina diversa da W300"],
  ["POMODORI PELATI CT 12",       "PELAT",      "conserva, non il fresco"],
  ["FIORI DI ZUCCA CT",           "FIORI",      "referenza diversa"],
  ["RUCOLA BUSTE",                "RUCOL",      "referenza diversa dall'insalata mista"],
  ["OLIO DI SEMI DI GIRASOLE LT", "SEMI",       "olio da frittura, non EVO"],
  ["MACINATO DI SCOTTONA KG",     "MACINAT",    "lavorato"],
  ["PETTO DI POLLO KG",           "PETTO",      "taglio, non il busto"],
  ["BIRRA FUSTO 30LT",            "FUSTO",      "formato diverso"],
  ["ACQUA 0,5 PET CT/24",         null,         "formato diverso"],
  ["COCA COLA ZERO 33CL",         "ZERO",       "referenza diversa"],
  ["PRIMITIVO DOC RISERVA MAGNUM", "RISERVA",   "referenza diversa"],
  ["BRILLANTANTE LAVASTOVIGLIE 5LT", null,      "prodotto diverso dal detergente"],
  ["TOVAGLIOLI MONOUSO CT/500",   "TOVAGLIOL",  "tovagliolo != tovagliato"],
  ["PANE CARASAU CT",             null,         "referenza non in tassonomia"],
  ["SERVIZIO TRASPORTO",          null,         "non e' una merce"],
  ["", null, "descrizione vuota"],
  /* --- D-021: il raddrizzamento del separatore NON deve aprire un varco.
     Se la variante ricostruita e' un prodotto da rifiutare, il rifiuto deve
     vincere comunque: i token esclusi si valutano SULLA variante.          */
  ["FILETT.ODI BRANZINO",         "FILETT",     "separatore su un filetto: resta un filetto"],
  ["PARM.REGG.30 MESI",           "30 MESI",    "separatore + stagionatura diversa: rifiuto"],
  ["MOZZ.DI BUFALA KG",           "BUFALA",     "separatore su bufala: non diventa fiordilatte"],
  ["BIRRA FUST.O30LT",            "FUSTO",      "separatore su fusto: formato diverso"],
];
for (const [desc, tokenAtteso, perche] of RIFIUTA) {
  const r = M.matchRiga(desc, { indice: IDX, unita: "KG", qty: 5, totale: 50 });
  if (r.ok) { fail(`"${desc}" ACCETTATA come ${r.codice} (${perche}) — falso positivo`); continue; }
  if (tokenAtteso) {
    const citato = (r.motivo || "").includes(tokenAtteso) ||
      (r.scartati || []).some(s => s.motivo.includes(tokenAtteso));
    if (!citato) { fail(`"${desc}" rifiutata ma senza citare "${tokenAtteso}": ${r.motivo}`); continue; }
  }
  ok(`"${desc}" rifiutata — ${r.motivo}`);
}

/* --------------------------------------------- 4. conversione unita' */
const c1 = M.matchRiga("MOLL.BIV.VIVI CT/10", { indice: IDX, unita: "CT", qty: 3, totale: 135 });
c1.qta_canonica === 30 ? ok("CT x3 -> 30 kg") : fail("conv CT: atteso 30, ottenuto " + c1.qta_canonica);
c1.prezzo_kg === 4.5 ? ok("prezzo/kg 135/30 = 4,50") : fail("prezzo/kg: " + c1.prezzo_kg);

// olio: um canonica lt, densita' dichiarata -> kg lecito
const c2 = M.matchRiga("OLIO EVO CORATINA LATTA 5LT", { indice: IDX, unita: "LATTA", qty: 4, totale: 340 });
c2.qta_canonica === 20 ? ok("LATTA x4 -> 20 lt") : fail("conv LATTA: " + c2.qta_canonica);
c2.qta_kg === 18.32 ? ok("20 lt x 0,916 -> 18,32 kg (densita' dichiarata)") : fail("qta_kg olio: " + c2.qta_kg);

// birra: um canonica pz, NESSUNA densita' -> kg deve restare n/d, non stimato
const c3 = M.matchRiga("BIRRA ARTIG.33 CL", { indice: IDX, unita: "CT", qty: 5, totale: 210 });
c3.qta_canonica === 120 ? ok("CT x5 -> 120 pz") : fail("conv birra: " + c3.qta_canonica);
c3.qta_kg === null ? ok("birra: qta_kg = n/d (nessuna densita', non si stima — D-009)") : fail("birra qta_kg stimato: " + c3.qta_kg);

// conversione dichiarata illecita in tassonomia (NR sulle cozze) -> n/d + avviso
const c4 = M.matchRiga("COZZE NERE", { indice: IDX, unita: "NR", qty: 100, totale: 400 });
c4.ok && c4.qta_canonica === null && c4.avvisi.some(a => /illecita/.test(a))
  ? ok("cozze in NR: quantita' n/d con avviso, match comunque valido")
  : fail("cozze NR: " + JSON.stringify({ q: c4.qta_canonica, a: c4.avvisi }));

// unita' fuori tabella -> match valido ma prezzo/um n/d
const c5 = M.matchRiga("ZUCCHINE", { indice: IDX, unita: "BANCALE", qty: 2, totale: 300 });
c5.ok && c5.prezzo_um === null && c5.avvisi.length
  ? ok("unita' ignota BANCALE: prezzo/kg n/d con avviso")
  : fail("unita' ignota: " + JSON.stringify(c5.avvisi));

/* ------------------------------------------------------ 5. livello 1 */
const L1 = [
  [{ nome: "ITTICA ADRIATICA SRL" }, "MAT-FOOD"],
  [{ nome: "Caseificio Andriese Srl" }, "MAT-FOOD"],
  [{ nome: "MOLINO DEL SUD SPA" }, "MAT-FOOD"],
  [{ nome: "PUGLIA BEVERAGE SRL" }, "MAT-BEV"],
  [{ nome: "CANTINE SALENTINE" }, "MAT-BEV"],
  [{ nome: "PULIMAX FORNITURE" }, "MAT-NONFOOD"],
  [{ nome: "ENEL ENERGIA SPA" }, "UTE-ENERGIA"],
  [{ nome: "ITALGAS RETI" }, "UTE-GAS"],
  [{ nome: "ACQUEDOTTO PUGLIESE" }, "UTE-ACQUA"],
  [{ nome: "STUDIO TRIBUTARIO ROSSI" }, "SER-COMMERC"],
  [{ nome: "IMPIANTI FRIGO SERVICE" }, "SER-MANUT"],
  [{ nome: "ALLIANZ SPA" }, "STR-ASSIC"],
];
for (const [f, atteso] of L1) {
  const r = M.matchFornitore(f, conti);
  r.ok && r.conto === atteso
    ? ok(`fornitore "${f.nome}" -> ${r.conto} [${r.metodo}:${r.chiave}]`)
    : fail(`fornitore "${f.nome}": atteso ${atteso}, ottenuto ${r.ok ? r.conto : r.motivo}`);
}
const fx = M.matchFornitore({ nome: "TRASPORTI VELOCI SRL" }, conti);
!fx.ok ? ok(`fornitore sconosciuto rifiutato — ${fx.motivo}`) : fail("fornitore sconosciuto accettato: " + fx.conto);

// P.IVA batte la ragione sociale
const contiPiva = JSON.parse(JSON.stringify(conti));
contiPiva.regole_fornitore.per_piva["01234567890"] = "MAT-BEV";
const fp = M.matchFornitore({ nome: "ITTICA ADRIATICA SRL", piva: "IT 01234567890" }, contiPiva);
fp.ok && fp.conto === "MAT-BEV" && fp.metodo === "piva"
  ? ok("P.IVA prevale sul token della ragione sociale")
  : fail("precedenza P.IVA: " + JSON.stringify(fp));

/* --------------------------- 6. il prodotto corregge il fornitore (Olio EVO) */
const evo = M.classificaRiga({
  fornitore: { nome: "ORTOFRUTTA MURGIA SRL" }, fornitore_nome: "ORTOFRUTTA MURGIA SRL",
  descrizione: "OLIO EVO CORATINA LATTA 5LT", unita: "LATTA", qty: 4, totale: 340,
}, { indice: IDX, tassonomia: tass, conti });
evo.ok && evo.categoria === "Grassi e oli" && evo.L1.conto === "MAT-FOOD"
  ? ok(`Olio EVO da fornitore ortofrutta: categoria "${evo.categoria}" (non Ortofrutta), conto ${evo.conto} — ${evo.conto_fonte}`)
  : fail("Olio EVO: " + JSON.stringify({ cat: evo.categoria, conto: evo.conto, f: evo.conto_fonte }));

// vino da fornitore ortofrutta: il conto deve diventare MAT-BEV, non restare MAT-FOOD
const vino = M.classificaRiga({
  fornitore: { nome: "ORTOFRUTTA MURGIA SRL" }, fornitore_nome: "ORTOFRUTTA MURGIA SRL",
  descrizione: "PRIMITIVO DOC", unita: "BOT", qty: 12, totale: 84,
}, { indice: IDX, tassonomia: tass, conti });
vino.conto === "MAT-BEV" && /correzione/.test(vino.conto_fonte)
  ? ok(`vino da fornitore ortofrutta -> ${vino.conto} (${vino.conto_fonte})`)
  : fail("correzione conto vino: " + JSON.stringify({ conto: vino.conto, f: vino.conto_fonte }));

/* ------------------------------------------------- 7. coda + contatore */
const fatture = [{
  data: "2026-08-18", fornitore: "ITTICA ADRIATICA SRL",
  righe: [
    { prodotto: "COZZE NERE KG", unita: "KG", qty: 20, totale: 90 },
    { prodotto: "FILETTO DI BRANZINO", unita: "KG", qty: 6, totale: 132 },
    { prodotto: "PANE CARASAU CT", unita: "CT", qty: 2, totale: 24 },
  ],
}, {
  data: "2026-08-20", fornitore: "ITTICA ADRIATICA SRL",
  righe: [
    { prodotto: "FILETTO DI BRANZINO", unita: "KG", qty: 10, totale: 220 },
    { prodotto: "POLIPO FRESCO", unita: "KG", qty: 8, totale: 96 },
  ],
}];
const res = M.classificaFatture(fatture, { indice: IDX, tassonomia: tass, conti });
const ct = res.contatore;
ct.righe_totali === 5 && ct.non_riconosciute === 3 && ct.distinte === 2
  ? ok(`coda: 3/5 righe non riconosciute, 2 descrizioni distinte`)
  : fail("contatore coda: " + JSON.stringify(ct));

const lista = res.coda.lista();
lista[0].chiave === "FILETTO DI BRANZINO" && lista[0].n === 2 && lista[0].euro === 352
  ? ok("coda ordinata per EURO: FILETTO DI BRANZINO x2 = 352 € in testa")
  : fail("ordinamento coda: " + JSON.stringify(lista.map(x => [x.chiave, x.n, x.euro])));
// 90 + 96 = 186 € classificati su 562 € totali = 33,1%
ct.copertura_euro_pct === 33.1
  ? ok("copertura euro 33,1% (186/562 € classificati)")
  : fail("copertura euro: " + ct.copertura_euro_pct + " (atteso 33.1)");
lista.every(g => g.motivo && g.prima && g.ultima)
  ? ok("ogni voce in coda porta motivo + prima/ultima data")
  : fail("voce in coda senza motivo o date");

/* ------------------------- 7b. contabile vs referenze: due coperture distinte */
/* Una bolletta della luce NON ha una referenza da trovare: il conto del fornitore
   la classifica per intero. Contarla come "lavoro da fare" gonfia la coda con
   righe che nessuno potra' mai smaltire, e schiaccia la copertura in euro a valori
   che fanno sembrare rotto un motore che funziona. Misurato sulle 120 fatture del
   banco: 21,4% "euro" su tutto contro 100% contabile e 9,2% di merce da lavorare. */
const mix = [{
  data: "2026-08-05", fornitore: "ENEL ENERGIA SPA", piva: null,
  righe: [{ prodotto: "ENERGIA ELETTRICA F1 MAGGIO", unita: "KWH", qty: 4200, totale: 900 }],
}, {
  data: "2026-08-06", fornitore: "STUDIO TRIBUTARIO ROSSI", piva: null,
  righe: [{ prodotto: "ELABORAZIONE CEDOLINI PAGA", unita: null, qty: 1, totale: 100 }],
}, {
  data: "2026-08-07", fornitore: "ITTICA ADRIATICA SRL", piva: null,
  righe: [
    { prodotto: "COZZE NERE KG", unita: "KG", qty: 20, totale: 90 },   // riconosciuta
    { prodotto: "FILETTO DI BRANZINO", unita: "KG", qty: 5, totale: 110 }, // in coda, e' merce
  ],
}];
const rm = M.classificaFatture(mix, { indice: IDX, tassonomia: tass, conti });
const cm = rm.contatore;

cm.euro_totali === 1200 && cm.euro_con_conto === 1200 && cm.copertura_contabile_pct === 100
  ? ok("copertura contabile 100%: utenza e servizio sono classificati dal fornitore, senza referenza")
  : fail("copertura contabile: " + JSON.stringify({ tot: cm.euro_totali, conto: cm.euro_con_conto, pct: cm.copertura_contabile_pct }));

cm.euro_merce === 200 && cm.euro_merce_in_coda === 110 && cm.copertura_referenze_pct === 45
  ? ok("copertura referenze 45% calcolata SOLO sulla merce (110 su 200 €), non su tutti gli euro")
  : fail("copertura referenze: " + JSON.stringify({ merce: cm.euro_merce, coda: cm.euro_merce_in_coda, pct: cm.copertura_referenze_pct }));

/* 90 € di cozze su 1.200 € totali = 7,5%. E' il numero che, letto da solo, fa
   concludere "il motore riconosce il 7% della spesa": falso. La spesa e'
   classificata al 100%, e la merce da lavorare e' il 55% di 200 €. */
cm.copertura_euro_pct === 7.5 && cm.copertura_referenze_pct > cm.copertura_euro_pct
  ? ok("la copertura su tutti gli euro resta esposta (7,5%) ma non e' quella da leggere")
  : fail("copertura euro su tutto: " + cm.copertura_euro_pct + " (atteso 7.5, inferiore a quella su merce)");

// una riga di servizio e' CONTABILMENTE completa anche senza referenza
const bolletta = M.classificaRiga({
  fornitore: { nome: "ENEL ENERGIA SPA" }, fornitore_nome: "ENEL ENERGIA SPA",
  descrizione: "ENERGIA ELETTRICA F1 MAGGIO", unita: "KWH", qty: 4200, totale: 900,
}, { indice: IDX, tassonomia: tass, conti });
bolletta.attesa_referenza === false && bolletta.completo === true && bolletta.ok === false
  ? ok("bolletta: completo=true (conto assegnato), ok=false (nessuna referenza), attesa_referenza=false")
  : fail("esito bolletta: " + JSON.stringify({ a: bolletta.attesa_referenza, c: bolletta.completo, ok: bolletta.ok, conto: bolletta.conto }));

// la merce invece PRETENDE la referenza: non deve mai passare per completa senza L2
const pesce = M.classificaRiga({
  fornitore: { nome: "ITTICA ADRIATICA SRL" }, fornitore_nome: "ITTICA ADRIATICA SRL",
  descrizione: "FILETTO DI BRANZINO", unita: "KG", qty: 5, totale: 110,
}, { indice: IDX, tassonomia: tass, conti });
pesce.attesa_referenza === true && pesce.completo === false
  ? ok("merce senza referenza: attesa_referenza=true e completo=false (resta lavoro da fare)")
  : fail("esito merce: " + JSON.stringify({ a: pesce.attesa_referenza, c: pesce.completo, conto: pesce.conto }));

// un fornitore sconosciuto NON e' un servizio: la referenza resta dovuta
const ignoto = M.classificaRiga({
  fornitore: { nome: "TRASPORTI VELOCI SRL" }, fornitore_nome: "TRASPORTI VELOCI SRL",
  descrizione: "COSA IGNOTA", unita: null, qty: 1, totale: 50,
}, { indice: IDX, tassonomia: tass, conti });
ignoto.attesa_referenza === true && ignoto.completo === false
  ? ok("fornitore sconosciuto: la referenza resta dovuta (non si presume che sia un servizio)")
  : fail("fornitore sconosciuto: " + JSON.stringify({ a: ignoto.attesa_referenza, c: ignoto.completo }));

/* ------------------------------------------------ 8. determinismo */
const a1 = JSON.stringify(M.matchRiga("GAMB.ROSSO GALLIPOLI CT", { indice: IDX, unita: "CT", qty: 2, totale: 420 }));
const a2 = JSON.stringify(M.matchRiga("GAMB.ROSSO GALLIPOLI CT", { indice: IDX, unita: "CT", qty: 2, totale: 420 }));
a1 === a2 ? ok("motore deterministico") : fail("output non deterministico");

/* ------------------------------------------------ 9. il periodo nel nome (01/11): stessa voce ogni mese = stessa scheda */
{
  const np = M.nomeProdotto, chiave = d => np(d).toUpperCase();
  const mesi = ["ELABORAZIONI AGOSTO 2026", "ELABORAZIONI GIUGNO 2026", "Elaborazioni aprile 2026", "ELABORAZIONI MARZO 2026"];
  new Set(mesi.map(chiave)).size === 1 && chiave(mesi[0]) === "ELABORAZIONI"
    ? ok("«ELABORAZIONI MESE ANNO»: stessa voce, maiuscole e minuscole non contano")
    : fail("elaborazioni per mese: " + JSON.stringify(mesi.map(np)));
  const casi = [["Canone di marzo 2026", "Canone"], ["Affitto novembre/dicembre 2025", "Affitto"], ["FORNITURA GAS 01/2026", "FORNITURA GAS"],
    ["Compenso del mese di aprile", "Compenso"], ["Servizio set 2026", "Servizio"], ["VINO ROSSO 2019", "VINO ROSSO"]];
  for (const [i, o] of casi) np(i) === o ? ok("periodo tolto in coda: " + i + " → " + o) : fail("periodo: " + i + " → " + np(i));
  /* l'intervallo di date (14/11): il canone TIM di ogni mese e' lo stesso prodotto */
  const tim = ["TIM Full Fibra 2,5 GIGA", "TIM Full Fibra 2,5 GIGA 01/11/25 - 30/11/25", "TIM Full Fibra 2,5 GIGA 01/12/25 - 31/12/25", "TIM Full Fibra 2,5 GIGA 01/11/2025 - 30/11/2025",
    "TIM Full Fibra 2,5 GIGA dal 01/12/25 al 31/12/25", "TIM Full Fibra 2,5 GIGA 01.11.25-30.11.25"];
  new Set(tim.map(chiave)).size === 1 && np(tim[0]) === "TIM Full Fibra 2,5 GIGA"
    ? ok("«TIM Full Fibra 2,5 GIGA» con l'intervallo di date: una scheda sola")
    : fail("intervallo di date: " + JSON.stringify(tim.map(np)));
  /* 16/11: i canoni «a fattura» hanno la fattura come unita' (qty 1, prezzo = importo): TIM Full Fibra, con o senza intervallo di date; non altro */
  const MM = require(path.join(__dirname, "..", "src", "match.js"));
  for (const d of tim) MM.aFattura(d) ? ok("a fattura: " + d) : fail("TIM doveva essere «a fattura»: " + d);
  /* 17/11: anche «TIM Guardian Silver Fisso» e' un canone a fattura, con o senza intervallo di date o mese */
  const guardian = ["TIM Guardian Silver Fisso", "TIM GUARDIAN SILVER FISSO", "TIM Guardian Silver Fisso 01/11/25 - 30/11/25", "TIM Guardian Silver Fisso dal 01/12/25 al 31/12/25"];
  for (const d of guardian) MM.aFattura(d) ? ok("a fattura: " + d) : fail("TIM Guardian doveva essere «a fattura»: " + d);
  new Set(guardian.map(chiave)).size === 1 ? ok("«TIM Guardian Silver Fisso» con o senza intervallo di date: una scheda sola") : fail("TIM Guardian: schede diverse per lo stesso canone");
  for (const d of ["TIM Guardian Gold", "Guardian Silver Fisso", "TIM Guardiano"]) !MM.aFattura(d) ? ok("non a fattura: " + d) : fail("non doveva essere «a fattura»: " + d);
  for (const d of ["Fibra TIM", "TIMO FRESCO 100 G", "TIM", "Abbonamento Vodafone"]) !MM.aFattura(d) ? ok("non a fattura: " + d) : fail("non doveva essere «a fattura»: " + d);
  MM.UM_FATTURA === "FATTURA" ? ok("l'unita' si chiama FATTURA") : fail("unita': " + MM.UM_FATTURA);
  for (const [i, o] of [["Canone del 05/11/25", "Canone"], ["Canone dal 01/11/25", "Canone"]]) np(i) === o ? ok("data dopo dal/del/al tolta: " + i) : fail("data: " + i + " → " + np(i));
  for (const i of ["FARINA 00 25/11/25", "01/11/25 - 30/11/25"]) np(i) === i ? ok("resta com'è (una data sola non e' un periodo): " + i) : fail("non doveva cambiare: " + i + " → " + np(i));
  /* prudenza: un mese in mezzo al nome, un nome fatto solo di mese o di anno, una misura: restano come sono */
  for (const i of ["SALSICCIA DI MAGGIO FRESCA", "PIZZA MARZO 12", "MARZO", "2026", "ACQUA 0,5 LT", "PASSATA 3 KG"])
    np(i) === i ? ok("resta com'è: " + i) : fail("non doveva cambiare: " + i + " → " + np(i));
}

/* ------------------------------------------------ 10. il codice di partenza (05/11): M250/B42/B125 CICATELLI = stessa scheda */
{
  const np = M.nomeProdotto, chiave = d => np(d).toUpperCase();
  const c = ["M250 CICATELLI DI LATTE DI BUFALA LOTTO 304", "B42 CICATELLI DI LATTE DI BUFALA LOTTO 304", "B125 CICATELLI DI LATTE DI BUFALA LOTTO 26"];
  new Set(c.map(chiave)).size === 1 && chiave(c[0]) === "CICATELLI DI LATTE DI BUFALA"
    ? ok("codice iniziale + lotto: M250/B42/B125 CICATELLI = una scheda sola")
    : fail("cicatelli: " + JSON.stringify(c.map(np)));
  for (const i of ["T55 FARINA DI GRANO", "W260 FARINA MANITOBA", "B12 VITAMINA", "M250 CICATELLI", "A1 PASTA FRESCA"])
    np(i) === i ? ok("codice, resta com'è: " + i) : fail("non doveva cambiare: " + i + " → " + np(i));
  np("NIP241258 CURVA D 50") === "CURVA D 50" ? ok("NIP: regola di prima intatta") : fail("NIP → " + np("NIP241258 CURVA D 50"));
}

console.log(bad ? "\nMATCH FAIL" : `\nMATCH OK — ${n} asserzioni`);
process.exit(bad);
