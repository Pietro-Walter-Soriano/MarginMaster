#!/usr/bin/env node
/* MEDUZA · check_sposta.js — il prodotto spostato a mano dalla sua scheda (D-144).
 *
 *   python scripts/seed.py && node scripts/check_sposta.js     (dati sintetici, nessun DB)
 *
 * Sull'app vera in JSDOM: la scheda dell'articolo ha «📂 Sposta», tre tendine a cascata con le voci
 * che esistono e «➕ Nuova…»; una categoria nuova chiede la macro; la scelta parte con una richiesta per
 * tutte le coppie descrizione + fornitore, il prodotto cambia posto nell'albero e nella scheda, la sua
 * macro e' quella scelta; «Torna all'automatica» lo rimette dov'era, zona compresa; nel gruppo con zone
 * la zona e' da assegnare. Poi l'API con un database finto: validazioni, permesso, scrittura e registro.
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

const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "merceologia.json"), "utf8"));
const ZF = CFG.gruppi.zona_fallback;
const FORN = "ITTICA SPOSTA SRL", FORN2 = "ALTRO PESCE SRL", PROD = "GAMBERONI PROVA SPOSTA";
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  for (const f of DATA.acquisti) f.righe = f.righe.filter(r => r.sottocategoria !== "Crostacei" && r.sottocategoria !== "Molluschi cefalopodi");
  const compra = (g, forn, desc, sub, gruppo, zona, qty, tot) => DATA.acquisti.push({ numero: desc + g, data: giorno(g),
    idSdi: "SDI-" + desc + "-" + g, fornitore: forn, totale: tot,
    righe: [Object.assign({ prodotto: PROD, descrizione: desc, categoria: "Pesce", sottocategoria: sub, gruppo,
      unita: "KG", qty, totale: tot }, zona == null ? {} : { zona })] });
  /* lo stesso prodotto con due descrizioni da due fornitori: si sposta tutto insieme */
  compra(10, FORN, "GAMBERONI 16/20 IQF", "Crostacei", "Gambero", "Altro", 10, 180);
  compra(4, FORN2, "GAMBERONI 16/20", "Crostacei", "Gambero", "Altro", 5, 95);
  DATA.acquisti.push({ numero: "P1", data: giorno(6), idSdi: "SDI-P1", fornitore: FORN, totale: 300,
    righe: [{ prodotto: "POLPO SENEGAL", descrizione: "POLPO SENEGAL", categoria: "Pesce", sottocategoria: "Molluschi cefalopodi",
      gruppo: "Polpo", zona: "Senegal", unita: "KG", qty: 20, totale: 300 }] });
  /* un servizio senza quantita' ne' unita' (luce e gas: «0,0 n/d acquistati»): niente prezzo per unita', ma si sposta e le fatture si vedono */
  DATA.acquisti.push({ numero: "SV1", data: giorno(8), idSdi: "SDI-SV1", fornitore: "LUCE E GAS SRL", totale: 1200,
    righe: [{ prodotto: "SERVIZI DI VENDITA", descrizione: "SERVIZI DI VENDITA", categoria: "Non classificato", sottocategoria: "Non classificato",
      gruppo: null, unita: "", qty: 0, totale: 1200 }] });
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  const M0 = DATA.merceologia || {};
  DATA.merceologia = Object.assign({}, M0, { zona_fallback: ZF,
    zone: { Polpo: ["Senegal", "Mauritania"], Gambero: ["Argentina", "Mediterraneo"] }, zona_altro: { Gambero: "Altro" },
    macro: Object.assign({}, M0.macro || {}, { mappa: Object.assign({}, (M0.macro || {}).mappa || {}, { Pesce: "FOOD" }),
      ordine: ["FOOD", "BEVERAGE", "ATTREZZATURE E MATERIALI", "FORNITURE GENERALI", "NON CLASSIFICATO"], non_classificato: "NON CLASSIFICATO" }),
    albero: { Pesce: { Crostacei: ["Gambero", "Mazzancolla"], "Molluschi cefalopodi": ["Polpo"], "Pesce fresco": ["Orata"] } } });
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const errori = [], inviati = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.Element.prototype.scrollIntoView = noop;
    w.CLASSI_MAN_DB = []; w.CLASSI_MAN_OK = true;
    /* il server finto: scrive cio' che gli si chiede, come quello vero */
    w.fetch = (url, o) => {
      if (o && o.method === "POST") {
        const b = JSON.parse(o.body); inviati.push(b);
        const scritto = (b.classi_man || []).map(x => x.categoria == null ? [x.descrizione, x.fornitore, null, null, null, null]
          : [x.descrizione, x.fornitore, x.categoria, x.sottocategoria, x.gruppo == null ? null : x.gruppo, x.macro || null]);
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
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='referenze']").click();
  await dopo(20);
  const pan = () => D.querySelector(".sa-pan:not([hidden])") || D.querySelector(".sa-pan");
  const scheda = () => [...D.querySelectorAll(".sa-pan")].find(p => p.offsetParent !== null || p.closest("[style*='display: block']")) || pan();
  const apri = () => { ok(w.MEDUZA_APRI_ARTICOLO({ prodotto: PROD, fornitore: FORN, unita: "KG" }), "la scheda di " + PROD + " si apre"); };
  apri();
  await dopo(20);
  let sp = D.querySelector("[data-sp-apri]");
  ok(sp && !sp.disabled && /📂 Sposta/.test(txt(sp)), "nella scheda c'e' «📂 Sposta» (" + txt(sp) + ")");
  const box = () => D.querySelector("[data-sp]");
  ok(box() && box().hidden, "il pannello dello spostamento e' chiuso finche' non si preme");
  sp.click();
  ok(!box().hidden && /ora in Pesce › Crostacei › Gambero/.test(txt(box())), "si apre e dice dove sta ora: " + txt(box()).slice(0, 60));
  const q = s => box().querySelector(s);
  const cambia = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("change")); };
  ok(q("[data-sp-cat]").value === "Pesce" && q("[data-sp-sub]").value === "Crostacei" && q("[data-sp-grp]").value === "Gambero",
    "le tendine partono da Pesce › Crostacei › Gambero");
  const vals = sel => [...q(sel).options].map(o => o.value);
  ok(["Crostacei", "Molluschi cefalopodi", "Pesce fresco"].every(s => vals("[data-sp-sub]").indexOf(s) >= 0)
    && vals("[data-sp-sub]").slice(-1)[0] === "__nuova__"
    && vals("[data-sp-grp]").indexOf("Mazzancolla") >= 0 && vals("[data-sp-grp]").slice(-1)[0] === "__nuova__",
    "sottocategorie e gruppi dal config e dalle fatture, ognuno con «➕ Nuova…» (" + vals("[data-sp-sub]").join(", ") + ")");
  cambia(q("[data-sp-sub]"), "Pesce fresco");
  ok(vals("[data-sp-grp]").join("|") === "__nessuno__|Orata|__nuova__" && q("[data-sp-grp]").value === "Orata",
    "cambiata la sottocategoria, i gruppi sono i suoi (" + vals("[data-sp-grp]").join(", ") + ")");

  /* categoria, sottocategoria e gruppo nuovi */
  cambia(q("[data-sp-cat]"), "__nuova__");
  /* dall'1/11 (1bbf849) la sottocategoria e il gruppo sono facoltativi: una categoria nuova parte «senza sottocategoria» e il campo non c'e' */
  ok(!q("[data-sp-cat-n]").hidden && !q("[data-sp-macro]").hidden && q("[data-sp-sub]").value === "__nessuno__" && q("[data-sp-sub-n]").hidden,
    "«➕ Nuova categoria»: il campo del nome e la macro; la sottocategoria parte «senza sottocategoria» (e' facoltativa)");
  cambia(q("[data-sp-sub]"), "__nuova__");
  ok(!q("[data-sp-sub-n]").hidden, "…e «➕ Nuova sottocategoria» apre il suo campo");
  q("[data-sp-ok]").click();
  ok(/scrivi il nome di categoria/.test(txt(q("[data-sp-st]"))) && !inviati.length, "senza nome non parte niente: lo dice");
  q("[data-sp-cat-n]").value = "  Surgelati   speciali ";
  q("[data-sp-sub-n]").value = "Gamberi panati";
  cambia(q("[data-sp-grp]"), "__nuova__");
  q("[data-sp-grp-n]").value = "Panati";
  cambia(q("[data-sp-macro]"), "FOOD");
  q("[data-sp-ok]").click();
  await dopo(60);
  const b0 = inviati[0] && inviati[0].classi_man;
  ok(b0 && b0.length === 2 && Object.keys(inviati[0]).join() === "classi_man"
    && b0.every(x => x.categoria === "Surgelati speciali" && x.sottocategoria === "Gamberi panati" && x.gruppo === "Panati" && x.macro === "FOOD")
    && b0.map(x => x.fornitore).sort().join("|") === [FORN2, FORN].sort().join("|"),
    "parte UNA richiesta per le due coppie descrizione + fornitore, coi nomi puliti e la macro");
  ok(M.macroDiCat("Surgelati speciali") === "FOOD", "la categoria nuova sta in FOOD");
  const bc = () => txt(D.querySelector(".sa-pan .sa-bc"));
  ok(/FOOD › Surgelati speciali › Gamberi panati › .*Panati/.test(bc()) && !/🔹/.test(bc()),
    "la scheda si riapre nel posto nuovo, senza zona (" + bc() + ")");
  sp = D.querySelector("[data-sp-apri]");
  ok(sp && /a mano/.test(txt(sp)) && /spostato in Surgelati speciali/.test(txt(D.querySelector("[data-sp-msg]"))),
    "il bottone dice «a mano» e accanto «✓ spostato in…»");
  const cat = D.querySelector("details[data-cat='Surgelati speciali']");
  ok(cat && /GAMBERONI PROVA SPOSTA/.test(cat.textContent) && !(D.querySelector("details[data-grp='Gambero']") || { textContent: "" }).textContent.includes(PROD),
    "in Articoli il prodotto sta sotto la categoria nuova, e non piu' sotto Gambero");
  ok(M.alberoClassi().some(c => c.c === "Surgelati speciali" && c.macro === "FOOD" && c.subs.some(s => s.s === "Gamberi panati" && s.gruppi[0] === "Panati")),
    "la categoria nuova si offre anche agli altri prodotti");

  /* torna all'automatica: posto e zona di prima */
  sp.click();
  ok(/spostato a mano; l'automatica lo metterebbe in Pesce › Crostacei › Gambero/.test(txt(box())) && q("[data-sp-auto]"),
    "aperto di nuovo: dice che e' a mano e dove lo metterebbe l'automatica, e offre di tornarci");
  q("[data-sp-auto]").click();
  await dopo(60);
  ok(inviati[1] && inviati[1].classi_man.length === 2 && inviati[1].classi_man.every(x => x.categoria === null),
    "«Torna all'automatica» manda categoria null per le due coppie");
  ok(/Pesce › .*Crostacei › .*Gambero › 🔹\s?Altro/.test(bc()) && !/a mano/.test(txt(D.querySelector("[data-sp-apri]"))),
    "e il prodotto torna in Pesce › Crostacei › Gambero › Altro (" + bc() + ")");
  ok(!D.querySelector("details[data-cat='Surgelati speciali']"), "la categoria nuova, vuota, sparisce da Articoli");

  /* in un gruppo con zone la zona e' da assegnare */
  D.querySelector("[data-sp-apri]").click();
  cambia(q("[data-sp-sub]"), "Molluschi cefalopodi");
  ok(q("[data-sp-grp]").value === "Polpo", "Molluschi cefalopodi propone Polpo");
  q("[data-sp-ok]").click();
  await dopo(60);
  ok(new RegExp("Polpo › 🔹\\s?" + ZF).test(bc()), "nel Polpo, che ha zone, la zona e' «" + ZF + "» da assegnare (" + bc() + ")");
  ok(M.classeManuale("gamberoni 16/20 iqf", "Ittica Sposta S.R.L.").g === "Polpo", "la scelta vale per descrizione e fornitore normalizzati");
  D.querySelector("[data-sp-apri]").click();
  q("[data-sp-auto]").click();
  await dopo(60);

  /* prodotto senza quantita' ne' unita': «Sposta» c'e' (attivo) e le fatture si elencano con «n/d» */
  inviati.length = 0;
  ok(w.MEDUZA_APRI_ARTICOLO({ prodotto: "SERVIZI DI VENDITA", fornitore: "LUCE E GAS SRL", unita: "" }), "la scheda del servizio senza quantita' si apre");
  await dopo(20);
  const sp0 = D.querySelector("[data-sp-apri]");
  ok(sp0 && !sp0.disabled, "anche senza quantita' ne' unita' c'e' «📂 Sposta», attivo");
  const ff0 = D.querySelector(".sa-pan [id$='-ff']");
  ok(ff0 && /1 acquisto su 1 fattura/.test(txt(ff0.querySelector("summary"))) && /n\/d/.test(txt(ff0)),
    "le fatture del servizio si vedono, col prezzo «n/d» (" + txt(ff0 && ff0.querySelector("summary")) + ")");
  sp0.click();
  const b1 = D.querySelector("[data-sp]");
  b1.querySelector("[data-sp-cat]").value = "Pesce"; b1.querySelector("[data-sp-cat]").dispatchEvent(new w.Event("change"));
  b1.querySelector("[data-sp-ok]").click();
  await dopo(60);
  ok(inviati[0] && inviati[0].classi_man && inviati[0].classi_man[0].fornitore === "LUCE E GAS SRL" && inviati[0].classi_man[0].categoria === "Pesce",
    "e lo spostamento parte (descrizione + fornitore)");

  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  await api();
  fine();
});

/* ------------------------------------------------------------- l'API, con un database finto */
async function api() {
  const lib = p => path.join(ROOT, "api", "_lib", p);
  const finto = (f, exp) => { require.cache[f] = { id: f, filename: f, loaded: true, exports: exp }; };
  const query = [], audit = [];
  let sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  let attuale = null;
  const cli = { query: async (sql, v) => {
    query.push([sql.replace(/\s+/g, " ").trim(), v]);
    if (/^SELECT categoria, sottocategoria, gruppo, macro FROM classe_manuale/.test(sql)) return { rows: attuale ? [attuale] : [] };
    if (/^SELECT descrizione, fornitore, categoria/.test(sql))
      return { rows: [{ descrizione: "D", fornitore: "F", categoria: "Pesce", sottocategoria: "Crostacei", gruppo: null, macro: null }] };
    return { rows: [] };
  } };
  finto(lib("auth.js"), Object.assign({}, require(lib("auth.js")), { config: () => ({ errore: null }), accesso: async () => ({ sess }) }));
  finto(lib("db.js"), { pool: () => cli, transazione: async (p, fn) => fn(cli) });
  finto(lib("audit.js"), Object.assign({}, require(lib("audit.js")), { scrivi: async (c, t, s, a) => audit.push(a) }));
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
  const H = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const chiama = async (method, body) => {
    const res = { statusCode: 0, h: {}, setHeader(k, v) { this.h[k] = v; }, end(b) { this.body = b; } };
    await H({ method, url: "/api/prezzi_base", headers: {}, body: body == null ? undefined : JSON.stringify(body) }, res);
    return { code: res.statusCode, j: res.body ? JSON.parse(res.body) : null };
  };
  const sposta = o => ({ classi_man: [Object.assign({ descrizione: "GAMBERONI 16/20", fornitore: FORN }, o)] });
  const cat0 = Object.keys(CFG.macro.mappa).find(c => c !== "Non classificato");

  let r = await chiama("GET");
  ok(r.code === 200 && JSON.stringify(r.j.classi_man) === JSON.stringify([["D", "F", "Pesce", "Crostacei", null, null]]) && r.j.classi_man_ok === true,
    "API GET: classi_man come [descrizione, fornitore, categoria, sottocategoria, gruppo, macro] e classi_man_ok");
  r = await chiama("POST", sposta({ categoria: "Nuova roba", sottocategoria: "X" }));
  ok(r.code === 400 && /serve la macro/.test(r.j.errore), "API: categoria nuova senza macro rifiutata (" + (r.j && r.j.errore) + ")");
  r = await chiama("POST", sposta({ categoria: "Nuova roba", sottocategoria: "X", macro: "NON CLASSIFICATO" }));
  ok(r.code === 400, "API: la macro «NON CLASSIFICATO» non vale per una categoria nuova");
  r = await chiama("POST", sposta({ categoria: "Non classificato", sottocategoria: "X" }));
  ok(r.code === 400 && /non e' una destinazione/.test(r.j.errore), "API: «Non classificato» non e' una destinazione");
  r = await chiama("POST", sposta({ categoria: cat0, sottocategoria: " spazi " }));
  ok(r.code === 400, "API: nomi con spazi ai bordi rifiutati");
  r = await chiama("POST", sposta({ categoria: cat0, sottocategoria: "x".repeat(121) }));
  ok(r.code === 400, "API: nomi oltre 120 caratteri rifiutati");
  sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: false } };
  r = await chiama("POST", sposta({ categoria: cat0, sottocategoria: "X" }));
  ok(r.code === 403, "API: senza il permesso dei prezzi base si rifiuta (403)");
  sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  query.length = 0;
  r = await chiama("POST", sposta({ categoria: "Nuova roba", sottocategoria: "Sotto", gruppo: "Gr", macro: "FOOD" }));
  const ins = query.find(x => /^INSERT INTO classe_manuale/.test(x[0]));
  ok(r.code === 200 && JSON.stringify(r.j.scritto[0]) === JSON.stringify(["GAMBERONI 16/20", FORN, "Nuova roba", "Sotto", "Gr", "FOOD"])
    && ins && ins[1].join("|") === ["meduza", "GAMBERONI 16/20", FORN, "Nuova roba", "Sotto", "Gr", "FOOD", "prova"].join("|"),
    "API: si scrive con tenant, descrizione, fornitore, categoria, sottocategoria, gruppo, macro e chi");
  ok(audit.length === 1 && audit[0].entita === "classe_manuale" && audit[0].azione === "crea"
    && audit[0].campi.classe.da === "automatica" && audit[0].campi.classe.a === "Nuova roba › Sotto › Gr (FOOD)",
    "API: il registro dice da «automatica» a «Nuova roba › Sotto › Gr (FOOD)»");
  query.length = 0;
  r = await chiama("POST", sposta({ categoria: cat0, sottocategoria: "Sotto", macro: "BEVERAGE" }));
  ok(r.code === 200 && r.j.scritto[0][5] === null, "API: una categoria del config non tiene la macro (la decide il config)");
  attuale = { categoria: "Nuova roba", sottocategoria: "Sotto", gruppo: "Gr", macro: "FOOD" }; query.length = 0;
  r = await chiama("POST", sposta({ categoria: null }));
  ok(r.code === 200 && query.some(x => /^DELETE FROM classe_manuale/.test(x[0])) && audit[audit.length - 1].azione === "cancella"
    && JSON.stringify(r.j.scritto[0]) === JSON.stringify(["GAMBERONI 16/20", FORN, null, null, null, null]),
    "API: categoria null cancella la scelta e lo registra");
  const nAud = audit.length;
  r = await chiama("POST", sposta({ categoria: "Nuova roba", sottocategoria: "Sotto", gruppo: "Gr", macro: "FOOD" }));
  ok(audit.length === nAud, "API: riscrivere lo stesso posto non sporca il registro");
}

function fine() {
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
}
