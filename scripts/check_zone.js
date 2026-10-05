#!/usr/bin/env node
/* MEDUZA · check_zone.js — il quinto livello a schermo: Polpo › Senegal (D-089, 05/10).
 *
 *   python scripts/seed.py && node scripts/check_zone.js     (dati sintetici, nessun DB)
 *
 * La domanda del cliente e' «quanti polpi ho acquistato in questo periodo». Si pretende che
 * Articoli › Acquisti per merceologia risponda senza fare somme a mente:
 *   1. il gruppo Polpo porta la QUANTITA' del periodo, per unita' di misura (kg e cartoni non
 *      si sommano), e la spesa: entrambe nette delle note di credito;
 *   2. sotto il gruppo, una voce per zona (Senegal, Mauritania, Marocco), che sommano al
 *      gruppo, e «Zona non indicata» in fondo;
 *   3. la referenza sta sotto la sua zona, e il suo dettaglio dice la zona nel percorso;
 *   4. «Polpo» si sceglie nella tendina delle categorie come sotto-sotto-categoria, e lascia
 *      aperto solo lui;
 *   5. un gruppo senza zone (Calamaro) si disegna come prima: niente livello in piu'.
 * Le righe sono inventate qui sopra il seed: non c'e' nessun dato del cliente.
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

const ZF = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "merceologia.json"), "utf8")).gruppi.zona_fallback;
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  /* via ogni riga del seed nei cefalopodi: i conti qui sotto devono essere solo i nostri */
  for (const f of DATA.acquisti) f.righe = f.righe.filter(r => r.sottocategoria !== "Molluschi cefalopodi");
  const compra = (g, desc, gruppo, zona, unita, qty, tot, nc) => DATA.acquisti.push({ numero: desc + g, data: giorno(g),
    idSdi: "SDI-" + desc + "-" + g, fornitore: "ITTICA PROVA SRL", totale: tot, e_nota_credito: !!nc,
    righe: [Object.assign({ prodotto: desc, categoria: "Pesce", sottocategoria: "Molluschi cefalopodi", gruppo,
      unita, qty, totale: tot }, zona == null ? {} : { zona })] });
  compra(10, "POLPO SENEGAL T6", "Polpo", "Senegal", "KG", 100, 1300);
  compra(5, "POLPO SENEGAL T6", "Polpo", "Senegal", "KG", 50, 650);
  compra(4, "POLPO SENEGAL T6", "Polpo", "Senegal", "KG", -10, -130, true);      // resa
  compra(8, "POLPO IQF T6 MAURITANIA", "Polpo", "Mauritania", "KG", 60, 720);
  compra(6, "POLPO T6 MAROCCO", "Polpo", "Marocco", "KG", 30, 330);
  compra(3, "POLPO FR.CT/6", "Polpo", ZF, "CT", 2, 180);
  compra(7, "CALAMARO PATAGONIA", "Calamaro e totano", null, "KG", 20, 240);
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  /* il seed non porta il dizionario delle emoji: quelle dei due gruppi le mettiamo noi */
  const M0 = DATA.merceologia || {}, E0 = M0.emoji || {};
  DATA.merceologia = Object.assign({}, M0, { zona_fallback: ZF,
    emoji: Object.assign({}, E0, { gruppi: Object.assign({}, E0.gruppi, { Polpo: "🐙", "Calamaro e totano": "🦑" }) }) });
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const errori = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
  } });
const w = dom.window;

w.addEventListener("load", () => {
  const D = w.document;
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='referenze']").click();
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const grp = D.querySelector("details[data-grp='Polpo'][data-grp-sub='Molluschi cefalopodi']");
  ok(!!grp, "il gruppo Polpo e' un ramo dell'albero dentro Molluschi cefalopodi");
  if (!grp) return fine();
  const testa = txt(grp.querySelector(":scope > summary"));
  /* 100 + 50 - 10 (resa) + 60 + 30 = 230 kg; 2 cartoni a parte; 1.300+650-130+720+330+180 = 3.050 € */
  ok(/230 kg \+ 2 ct/.test(testa), "Polpo dice quanti: 230 kg + 2 ct, resa tolta e unita' non sommate (" + testa + ")");
  /* it-IT non separa le migliaia sotto le 5 cifre (3050 €): e' il formato vero del browser */
  ok(/3\.?050 €/.test(testa), "Polpo dice la spesa netta del periodo: 3.050 € (" + testa + ")");

  const zone = [...grp.querySelectorAll(":scope > details > summary.mt-z")].map(txt);
  ok(zone.length === 4, "quattro zone sotto Polpo: " + zone.map(z => z.split(" ").slice(0, 3).join(" ")).join(" | "));
  ok(/Senegal/.test(zone[0]) && /140 kg/.test(zone[0]) && /1\.?820 €/.test(zone[0]),
    "Senegal per primo, 140 kg e 1.820 € (" + zone[0] + ")");
  ok(/Mauritania/.test(zone[1]) && /60 kg/.test(zone[1]) && /Marocco/.test(zone[2]) && /30 kg/.test(zone[2]),
    "poi Mauritania 60 kg e Marocco 30 kg, in ordine di spesa");
  ok(new RegExp(ZF).test(zone[3]) && /2 ct/.test(zone[3]) && /❔/.test(zone[3]),
    "«" + ZF + "» in fondo, segnata come lavoro e non come origine (" + zone[3] + ")");

  const sen = grp.querySelector(":scope > details");
  const refSen = [...sen.querySelectorAll("[data-ref-k]")].map(txt);
  ok(refSen.length === 1 && /POLPO SENEGAL T6/.test(refSen[0]), "sotto Senegal c'e' la sua referenza e solo lei");

  /* il dettaglio della referenza dice gruppo e zona nel percorso */
  sen.querySelector("[data-ref-k]").click();
  const modale = [...D.querySelectorAll("[id$='-res-inner']")].map(txt).join(" ");
  ok(/Molluschi cefalopodi › 🐙 Polpo › 📍 Senegal/.test(modale),
    "il dettaglio della referenza dice il percorso fino alla zona");

  /* Calamaro: nessun quinto livello */
  const cal = D.querySelector("details[data-grp='Calamaro e totano']");
  ok(cal && !cal.querySelector("summary.mt-z") && /20 kg/.test(txt(cal.querySelector(":scope > summary"))),
    "Calamaro e totano senza zone: si disegna come prima, con la sua quantita'");

  /* la tendina delle categorie: Polpo come sotto-sotto-categoria */
  const sel = [...D.querySelectorAll("select")].find(s => [...s.options].some(o => o.value.startsWith("grp:")));
  const opt = sel && [...sel.options].find(o => o.value === "grp:Pesce:Molluschi cefalopodi:Polpo");
  ok(!!opt && /🐙 Polpo/.test(opt.textContent), "la tendina offre «🐙 Polpo» sotto Molluschi cefalopodi");
  if (opt) {
    sel.value = opt.value; sel.dispatchEvent(new w.Event("change"));
    const vis = el => el.style.display !== "none";
    ok(grp.open && vis(grp) && cal.style.display === "none",
      "scelto Polpo: resta aperto lui, il Calamaro della stessa sottocategoria si nasconde");
    const altraCat = [...D.querySelectorAll("details[data-cat]")].find(d => d.dataset.cat !== "Pesce");
    ok(!altraCat || altraCat.style.display === "none", "e le altre categorie si nascondono");
    sel.value = ""; sel.dispatchEvent(new w.Event("change"));
    ok(vis(cal) && vis(grp), "tolto il filtro, tornano tutti");
  }
  fine();
});

function fine() {
  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
}
