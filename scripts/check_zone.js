#!/usr/bin/env node
/* MEDUZA · check_zone.js — il quinto livello a schermo: Polpo › Senegal (D-089, D-090, 05/10).
 *
 *   python scripts/seed.py && node scripts/check_zone.js     (dati sintetici, nessun DB)
 *
 * La domanda del cliente e' «quanti polpi ho acquistato in questo periodo». Si pretende che
 * Articoli › Acquisti per merceologia risponda senza fare somme a mente:
 *   1. il gruppo Polpo porta la QUANTITA' del periodo, per unita' di misura (kg e cartoni non
 *      si sommano), e la spesa: entrambe nette delle note di credito;
 *   2. sotto il gruppo, una voce per zona, e «Categoria non riconosciuta» in fondo;
 *   3. la referenza sta sotto la sua zona, e il suo dettaglio dice la zona nel percorso;
 *   4. «Polpo» si sceglie nella tendina delle categorie come sotto-sotto-categoria;
 *   5. un gruppo senza zone (Calamaro) si disegna come prima: niente livello in piu'.
 * E l'assegnazione a mano (D-090):
 *   6. in «Categoria non riconosciuta» ogni descrizione + fornitore ha una tendina con le sole
 *      zone del gruppo; sceglierne una manda la richiesta giusta, sposta la riga e i suoi kg,
 *      riapre il ramo; nella zona nuova la riga si puo' togliere e torna indietro;
 *   7. la scelta vale per descrizione e fornitore normalizzati (la fattura nuova la prende), e
 *      una zona che il gruppo non ha non vale;
 *   8. l'API: permesso, zona ammessa, transazione con audit, cancellazione con null.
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

const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "merceologia.json"), "utf8"));
const ZF = CFG.gruppi.zona_fallback;
const ZONE_POLPO = CFG.gruppi.regole.find(R => R.gruppo === "Polpo").zone.map(z => z.zona);
const R_GAMB = CFG.gruppi.regole.find(R => R.gruppo === "Gambero rosso");
const ZONE_GAMB = R_GAMB.zone.map(z => z.zona);
const FORN = "ITTICA PROVA SRL";
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  /* via ogni riga del seed nei cefalopodi: i conti qui sotto devono essere solo i nostri */
  for (const f of DATA.acquisti) f.righe = f.righe.filter(r => r.sottocategoria !== "Molluschi cefalopodi");
  const compra = (g, desc, gruppo, zona, unita, qty, tot, nc) => DATA.acquisti.push({ numero: desc + g, data: giorno(g),
    idSdi: "SDI-" + desc + "-" + g, fornitore: FORN, totale: tot, e_nota_credito: !!nc,
    righe: [Object.assign({ prodotto: desc, categoria: "Pesce", sottocategoria: "Molluschi cefalopodi", gruppo,
      unita, qty, totale: tot }, zona == null ? {} : { zona })] });
  compra(10, "POLPO SENEGAL T6", "Polpo", "Senegal", "KG", 100, 1300);
  compra(5, "POLPO SENEGAL T6", "Polpo", "Senegal", "KG", 50, 650);
  compra(4, "POLPO SENEGAL T6", "Polpo", "Senegal", "KG", -10, -130, true);      // resa
  compra(8, "POLPO IQF T6 MAURITANIA", "Polpo", "Mauritania", "KG", 60, 720);
  compra(6, "POLPO T6 MAROCCO", "Polpo", "Marocco", "KG", 30, 330);
  compra(3, "POLPO FR.CT/6", "Polpo", ZF, "CT", 2, 180);
  compra(7, "CALAMARO PATAGONIA", "Calamaro e totano", null, "KG", 20, 240);
  /* D-143: gamberi rossi, uno del Mediterraneo e uno senza zona scritta, che va in «Altro» */
  for (const f of DATA.acquisti) f.righe = f.righe.filter(r => r.sottocategoria !== "Crostacei");
  const gamb = (g, desc, zona, qty, tot) => DATA.acquisti.push({ numero: desc + g, data: giorno(g),
    idSdi: "SDI-" + desc + "-" + g, fornitore: FORN, totale: tot,
    righe: [{ prodotto: desc, categoria: "Pesce", sottocategoria: "Crostacei", gruppo: "Gambero rosso",
      unita: "KG", qty, totale: tot, zona }] });
  gamb(9, "GAMBERO ROSSO MAZARA", "Mediterraneo", 10, 450);
  gamb(2, "GAMBERO ROSSO SURGELATO", "Altro", 5, 150);
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  /* il seed non porta il dizionario delle emoji ne' le zone: le mettiamo noi, come build_reale */
  const M0 = DATA.merceologia || {}, E0 = M0.emoji || {};
  DATA.merceologia = Object.assign({}, M0, { zona_fallback: ZF, zone: { Polpo: ZONE_POLPO, "Gambero rosso": ZONE_GAMB },
    zona_altro: { "Gambero rosso": "Altro" },
    emoji: Object.assign({}, E0, { gruppi: Object.assign({}, E0.gruppi, { Polpo: "🐙", "Calamaro e totano": "🦑",
      "Gambero rosso": "🦐" }) }) });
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
    /* il server finto: risponde a POST zone con cio' che gli si chiede, come fa quello vero */
    w.fetch = (url, o) => {
      if (o && o.method === "POST") {
        const b = JSON.parse(o.body); inviati.push(b);
        const scritto = (b.zone || []).map(z => [z.gruppo, z.descrizione, z.fornitore, z.zona]);
        return Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve({ ok: true, scritto }) });
      }
      return Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
    };
  } });
const w = dom.window;
const dopo = ms => new Promise(r => setTimeout(r, ms));

w.addEventListener("load", async () => {
  const D = w.document;
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='referenze']").click();
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const polpo = () => D.querySelector("details[data-grp='Polpo'][data-grp-sub='Molluschi cefalopodi']");
  const zone = () => [...polpo().querySelectorAll(":scope > details > summary.mt-z")].map(txt);
  const zonaEl = k => polpo().querySelector(":scope > details[data-zona='" + k + "']");
  const grp = polpo();
  ok(!!grp, "il gruppo Polpo e' un ramo dell'albero dentro Molluschi cefalopodi");
  if (!grp) return fine();
  const testa = txt(grp.querySelector(":scope > summary"));
  /* 100 + 50 - 10 (resa) + 60 + 30 = 230 kg; 2 cartoni a parte; 1.300+650-130+720+330+180 = 3.050 € */
  ok(/230 kg \+ 2 ct/.test(testa), "Polpo dice quanti: 230 kg + 2 ct, resa tolta e unita' non sommate (" + testa + ")");
  /* it-IT non separa le migliaia sotto le 5 cifre (3050 €): e' il formato vero del browser */
  ok(/3\.?050 €/.test(testa), "Polpo dice la spesa netta del periodo: 3.050 € (" + testa + ")");

  const z0 = zone();
  ok(z0.length === 4, "quattro zone sotto Polpo: " + z0.map(z => z.split(" ").slice(0, 3).join(" ")).join(" | "));
  ok(/Senegal/.test(z0[0]) && /140 kg/.test(z0[0]) && /1\.?820 €/.test(z0[0]),
    "Senegal per primo, 140 kg e 1.820 € (" + z0[0] + ")");
  ok(/Mauritania/.test(z0[1]) && /60 kg/.test(z0[1]) && /Marocco/.test(z0[2]) && /30 kg/.test(z0[2]),
    "poi Mauritania 60 kg e Marocco 30 kg, in ordine di spesa");
  ok(new RegExp(ZF).test(z0[3]) && /2 ct/.test(z0[3]) && /❔/.test(z0[3]),
    "«" + ZF + "» in fondo, segnata come lavoro e non come origine (" + z0[3] + ")");

  const sen = grp.querySelector(":scope > details");
  const refSen = [...sen.querySelectorAll("[data-ref-k]")].map(txt);
  ok(refSen.length === 1 && /POLPO SENEGAL T6/.test(refSen[0]), "sotto Senegal c'e' la sua referenza e solo lei");
  ok(!sen.querySelector("select[data-zi]"), "nelle zone lette dalla fattura non c'e' niente da assegnare");

  sen.querySelector("[data-ref-k]").click();
  const modale = [...D.querySelectorAll("[id$='-res-inner']")].map(txt).join(" ");
  ok(/Molluschi cefalopodi › 🐙 Polpo › 🔹 Senegal/.test(modale), "il dettaglio della referenza dice il percorso fino alla zona");

  const cal = D.querySelector("details[data-grp='Calamaro e totano']");
  ok(cal && !cal.querySelector("summary.mt-z") && /20 kg/.test(txt(cal.querySelector(":scope > summary"))),
    "Calamaro e totano senza zone: si disegna come prima, con la sua quantita'");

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

  /* ---------------------------------------------- 6. assegnazione a mano (D-090) */
  const nd = zonaEl(ZF);
  const tend = nd && nd.querySelector("select[data-zi]");
  ok(!!tend && [...tend.options].map(o => o.value).slice(1).join("|") === ZONE_POLPO.join("|"),
    "in «" + ZF + "» la riga ha una tendina con le sole zone del Polpo, nell'ordine del config");
  /* D-102: la tendina sta ACCANTO AL NOME dell'articolo, nella sua riga; la lista ripetuta sotto,
     «Assegna la zona a mano», non c'e' piu' */
  const riga = tend && tend.closest("tr");
  ok(riga && tend.closest("td") === riga.cells[0] && /POLPO FR\.CT\/6/.test(txt(riga.cells[0])) && txt(riga).indexOf(FORN) >= 0
    && !/Assegna la zona a mano/.test(txt(nd)) && nd.querySelectorAll("select[data-zi]").length === nd.querySelectorAll("tbody tr").length,
    "la tendina sta accanto al nome dell'articolo, col suo fornitore, e sotto non si ripete la lista");
  if (tend) {
    tend.value = "Mauritania"; tend.dispatchEvent(new w.Event("change", { bubbles: true }));
    await dopo(60);
    const b = inviati[0] && inviati[0].zone && inviati[0].zone[0];
    ok(b && b.gruppo === "Polpo" && b.descrizione === "POLPO FR.CT/6" && b.fornitore === FORN && b.zona === "Mauritania"
      && Object.keys(inviati[0]).join() === "zone", "scelta Mauritania: parte UNA richiesta con gruppo, descrizione, fornitore e zona, e nient'altro");
    const z1 = zone();
    ok(z1.length === 3 && !z1.some(z => new RegExp(ZF).test(z)), "la riga lascia «" + ZF + "», che sparisce perche' vuota");
    ok(/60 kg \+ 2 ct/.test(z1.find(z => /Mauritania/.test(z)) || ""), "Mauritania prende i suoi 2 ct: 60 kg + 2 ct");
    const mau = zonaEl("Mauritania");
    ok(mau && mau.open && polpo().open, "il ramo su cui si lavorava si riapre da solo dopo il salvataggio");
    const t2 = mau && mau.querySelector("select[data-zi]");
    ok(t2 && t2.value === "Mauritania" && [...t2.options].some(o => /Togli/.test(o.textContent)) && /assegnato a mano/.test(t2.title),
      "in Mauritania la riga e' segnata «assegnata a mano» e si puo' cambiare o togliere");
    ok(w.MEDUZA.zonaManuale("Polpo", "  polpo fr.ct/6", "Ittica Prova S.R.L.") === "Mauritania",
      "la scelta vale per descrizione e fornitore normalizzati: la prossima fattura la prende");
    if (t2) {
      t2.value = "__togli__"; t2.dispatchEvent(new w.Event("change", { bubbles: true }));
      await dopo(60);
      ok(inviati[1] && inviati[1].zone[0].zona === null && zone().length === 4 && /2 ct/.test(zone()[3]),
        "«Togli» manda zona null e la riga torna in «" + ZF + "»");
    }
  }
  w.MEDUZA.zonaManualeScritta([["Polpo", "POLPO T6 MAROCCO", FORN, "Atlantide"]]);
  ok(w.MEDUZA.zonaManuale("Polpo", "POLPO T6 MAROCCO", FORN) === null, "una zona che il gruppo non ha non vale");

  /* ---------------------------------------------- 7. gamberi: «Altro», non «non riconosciuta» (D-143) */
  ok(R_GAMB.zona_altro === "Altro", "config: i gamberi hanno la zona «Altro» (" + R_GAMB.zona_altro + ")");
  const gr = () => D.querySelector("details[data-grp='Gambero rosso'][data-grp-sub='Crostacei']");
  const zg = () => gr() ? [...gr().querySelectorAll(":scope > details > summary.mt-z")].map(txt) : [];
  ok(zg().length === 2 && /🔹 Mediterraneo/.test(zg()[0]) && /➕ Altro/.test(zg()[1]) && !zg().some(z => z.indexOf(ZF) >= 0),
    "Gambero rosso: Mediterraneo e «➕ Altro» in fondo, nessun «" + ZF + "» (" + zg().join(" | ") + ")");
  const altro = gr() && gr().querySelector(":scope > details[data-zona='Altro']");
  const tg = altro && altro.querySelector("select[data-zi]");
  ok(tg && tg.options[0].value === "" && /Assegna il sottogruppo/.test(tg.options[0].textContent)
    && [...tg.options].map(o => o.value).slice(1).join("|") === ZONE_GAMB.join("|"),
    "in «Altro» il gambero si può assegnare a mano, con le zone dei gamberi");
  if (tg) {
    tg.value = "Argentina"; tg.dispatchEvent(new w.Event("change", { bubbles: true }));
    await dopo(60);
    const b = inviati[inviati.length - 1].zone[0];
    ok(b.gruppo === "Gambero rosso" && b.zona === "Argentina" && zg().length === 2 && /Argentina/.test(zg().join(" "))
      && !/Altro/.test(zg().join(" ")), "assegnato all'Argentina: lascia «Altro» (" + zg().join(" | ") + ")");
    const t3 = gr().querySelector(":scope > details[data-zona='Argentina'] select[data-zi]");
    const togli = t3 && [...t3.options].find(o => o.value === "__togli__");
    ok(togli && /torna in «Altro»/.test(togli.textContent), "«Togli» dice che torna in «Altro» (" + (togli && togli.textContent) + ")");
    if (t3) {
      t3.value = "__togli__"; t3.dispatchEvent(new w.Event("change", { bubbles: true }));
      await dopo(60);
      ok(/➕ Altro/.test(zg().join(" ")) && gr().querySelector(":scope > details[data-zona='Altro']").open,
        "tolta la zona, il gambero torna in «Altro», che si riapre");
    }
  }
  await api();
  fine();
});

/* ------------------------------------------------------------- 8. l'API, con un database finto */
async function api() {
  const lib = p => path.join(ROOT, "api", "_lib", p);
  const finto = (f, exp) => { require.cache[f] = { id: f, filename: f, loaded: true, exports: exp }; };
  const query = [], audit = [];
  let sess = { utente: "prova", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  let attuale = null;
  const cli = { query: async (sql, v) => {
    query.push([sql.replace(/\s+/g, " ").trim(), v]);
    if (/^SELECT zona FROM zona_manuale/.test(sql)) return { rows: attuale ? [{ zona: attuale }] : [] };
    if (/^SELECT gruppo, descrizione, fornitore, zona/.test(sql)) return { rows: [{ gruppo: "Polpo", descrizione: "D", fornitore: "F", zona: "Senegal" }] };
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
  const zona = (z, g) => ({ zone: [{ gruppo: g || "Polpo", descrizione: "POLPO T6 IQF", fornitore: FORN, zona: z }] });

  let r = await chiama("GET");
  ok(r.code === 200 && JSON.stringify(r.j.zone_man) === JSON.stringify([["Polpo", "D", "F", "Senegal"]]),
    "API GET: le zone assegnate arrivano come [gruppo, descrizione, fornitore, zona]");
  r = await chiama("POST", zona("Atlantide"));
  ok(r.code === 400 && /non prevista/.test(r.j.errore), "API: una zona che il gruppo non ha si rifiuta (400)");
  r = await chiama("POST", zona("Senegal", "Calamaro e totano"));
  ok(r.code === 400 && /non ha zone/.test(r.j.errore), "API: un gruppo senza zone si rifiuta (400)");
  sess = { utente: "prova", livello: 2, permessi: { contabili: true, prezzi_base: false } };
  r = await chiama("POST", zona("Senegal"));
  ok(r.code === 403, "API: senza il permesso dei prezzi base si rifiuta (403)");
  sess = { utente: "prova", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  query.length = 0;
  r = await chiama("POST", zona("Senegal"));
  ok(r.code === 200 && r.j.scritto[0][3] === "Senegal" && query.some(q => /^INSERT INTO zona_manuale/.test(q[0]))
    && query.find(q => /^INSERT/.test(q[0]))[1].join("|") === ["meduza", "Polpo", "POLPO T6 IQF", FORN, "Senegal", "prova"].join("|"),
    "API: la zona si scrive con tenant, gruppo, descrizione, fornitore, zona e chi");
  ok(audit.length === 1 && audit[0].entita === "zona_manuale" && audit[0].azione === "crea"
    && audit[0].campi.zona.da === null && audit[0].campi.zona.a === "Senegal", "API: il registro modifiche dice chi, cosa e da→a");
  attuale = "Senegal"; query.length = 0;
  r = await chiama("POST", zona(null));
  ok(r.code === 200 && query.some(q => /^DELETE FROM zona_manuale/.test(q[0])) && audit[1] && audit[1].azione === "cancella",
    "API: zona null cancella la riga e lo registra");
  r = await chiama("POST", zona("Senegal"));
  ok(audit.length === 2, "API: riscrivere la stessa zona non sporca il registro");
}

function fine() {
  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
}
