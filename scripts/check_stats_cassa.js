/* Bundle sintetico: python scripts/seed.py && node scripts/check_stats_cassa.js */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");
const vendite = require("../api/_rotte/vendite.js");
const { aggregaMenu } = require("../api/_lib/vendite_menu.js");
const { aggregaCentri } = require("../api/_lib/vendite_centri.js");
const { calcolaDashboard, calcolaStats, calcolaCamerieri, costruisciGiorno } = vendite;

const g = "2026-11-26", giornoDopo = "2026-11-27";
const nomi = { fascia: { 1: "Pranzo", 2: "Cena" }, servizio: { 1: "Sala" }, operatore: { 1: "Ada", 2: "Bruno" } };
const doc = (id, tot, extra = {}) => ({ id, num: 9000 + id, lotto: g, g, d: g + "T22:30:00", doc: "Scontrino", tot,
  cop: 0, parti: 1, fascia: 2, servizio: 1, nr: 1, sc: 0, pz: "Pizza", tav: { tavolo: "A1" }, ...extra });
const documenti = [doc(1, 60, { cop: 3, fascia: 1, doc: "Conto" }), doc(2, 20, { num: 42, parti: 2, parte: 1, cop: 3 }),
  doc(3, 20, { num: 42, parti: 2, parte: 2, cop: 7, lotto: giornoDopo, d: giornoDopo + "T00:10:00" }),
  doc(4, 10, { fascia: null }), doc(5, 4, { cop: 1, pz: "Acqua naturale" }),
  ...Array.from({ length: 29 }, (_, i) => {
    const giorno = i === 0 ? "2026-11-22" : i === 1 ? "2026-11-23" : g;
    return doc(i + 6, 10, { g: giorno, lotto: giorno, d: giorno + "T21:00:00" });
  })];
const righe = documenti.map(s => ({ tid: s.id, n: s.pz, q: 1, p: s.tot, s: 0, v: false }));
const stats = calcolaStats(documenti, righe);
const dashboard = calcolaDashboard(documenti);
assert.equal(dashboard.incasso, stats.incasso);
assert.equal(dashboard.kpi.medio, stats.kpi.medio);
assert.equal(dashboard.kpi.coperti, stats.kpi.coperti);
assert.deepEqual(dashboard.giorni, stats.settimana.giorni);
assert.deepEqual(dashboard.ore, stats.ore);
assert.deepEqual(dashboard.spesa, stats.spesa);
assert.equal(calcolaDashboard([doc(90, 5, { d: "" })]).ore.length, 0, "un orario mancante non vale mezzanotte");
assert.equal(stats.kpi.coperti, 4, "non sommare i coperti dei conti divisi o mancanti");
assert.equal(stats.incasso, 404);
assert.equal(stats.conti, 33);
assert.equal(stats.kpi.medio, 12.24);
const perPersona = calcolaDashboard(documenti, true);
assert.equal(perPersona.conti, 33, "le parti dello stesso conto continuano a valere un solo conto");
assert.equal(perPersona.kpi.coperti, 14, "si sommano anche i coperti registrati sulle parti");
assert.equal(perPersona.kpi.medio, 28.86, "fatturato totale / coperti rilevati, non numero di conti");
assert.equal(perPersona.andamento.punti.at(-1).coperti, 14);
assert.equal(perPersona.andamento.punti.at(-1).medio, 27.43);
assert.equal(perPersona.andamento.punti[0].medio, null, "senza coperti non c'è uno scontrino medio");
assert.equal(calcolaStats(documenti, righe, { senzaAcqua: true, perPersona: true }).kpi.medio, 30.77);
assert.equal(stats.settimana.giorni[4].inc, 384, "dopo mezzanotte vale ancora la giornata di cassa");
assert.deepEqual(dashboard.andamento.punti.map(p => [p.da, p.inc, p.coperti, p.medio]), [
  ["2026-11-22", 10, null, 10], ["2026-11-23", 10, null, 10], ["2026-11-24", null, null, null],
  ["2026-11-25", null, null, null], [g, 384, 4, 12.39],
]);
const suMesi = calcolaDashboard([doc(101, 20, { g: "2026-01-10" }), doc(102, 15, { g: "2026-01-10" }), doc(103, 100, { g: "2026-01-11" }), doc(104, -5, { g: "2026-08-12" })]);
assert.equal(suMesi.andamento.passo, "mese");
assert.equal(suMesi.andamento.punti[0].medio, 45, "media ponderata sui conti, non sulle giornate");
assert.equal(suMesi.andamento.punti[1].inc, null, "nessun dato non equivale a zero");
assert.equal(suMesi.andamento.punti.at(-1).inc, -5);
const senza = calcolaStats(documenti, righe, { senzaAcqua: true });
const statsMeduza = calcolaStats(documenti, righe, { perPersona: true });
const senzaMeduza = calcolaStats(documenti, righe, { senzaAcqua: true, perPersona: true });
assert.equal(statsMeduza.kpi.coperti, perPersona.kpi.coperti);
assert.equal(statsMeduza.gruppi.tav.find(x => x.k === 7).conti, 1);
assert.equal(senza.kpi.coperti, 3);
assert.equal(senza.incasso, 400);
assert.equal(senza.scontriniTotali, 34);
assert.equal(calcolaStats([doc(7, 5)], []).kpi.coperti, null);
const senzaNumero = costruisciGiorno({ tr: [{ id: 15, guests_num: 2, total_amount: 12, bookkeeping_date: g },
  { id: 16, guests_num: 4, total_amount: 18, bookkeeping_date: g }], ta: [], tt: [], art: {} });
assert.equal(calcolaStats(senzaNumero, []).kpi.coperti, 6, "due numeri mancanti non fanno un conto diviso");
const docsCam = [doc(1, 60, { cam: 1, op: 2, cop: 3, min: 40 }), doc(2, 22, { cam: "1", num: 42, parti: 2, cop: 3 }),
  doc(3, 18, { cam: 1, num: 42, parti: 2, cop: 7, lotto: giornoDopo }), doc(4, 20, { cam: 1, cop: 2, min: 20 }),
  doc(5, 20, { cam: 1, min: 30 }), doc(6, 30, { cam: 2, cop: 2, num: 43 }), doc(7, 10, { cam: 1, num: 43 }),
  doc(8, -5, { cam: null, op: 2 }), doc(9, 12, { cam: 2, cop: 1 })];
const cam = calcolaCamerieri(docsCam);
assert.deepEqual(cam[0], { id: "1", conti: 4, documenti: 5, giornate: 1, inc: 140, coperti: 5, medio: 35, perCop: 16, durata: 30, campioniDurata: 3 });
assert.deepEqual(cam.find(x => x.id == null), { id: null, conti: 2, documenti: 3, giornate: 1, inc: 35, coperti: null, medio: 17.5, perCop: null, durata: null, campioniDurata: 0 });
assert.equal(cam.reduce((s,x) => s + x.conti, 0), calcolaDashboard(docsCam).conti);
assert.equal(cam.reduce((s,x) => s + x.inc, 0), calcolaDashboard(docsCam).incasso);
assert.equal(stats.gruppi.cam, undefined);
assert.equal(stats.gruppi.fascia.flatMap(x => x.top).find(x => x.n === "Pizza").inc, 330);

async function provaRottaCamerieri() {
  const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js");
  const { config, accesso } = A, { pool, poolZmenu } = DB;
  let consenti = false, interrogazioni = 0;
  const query = async (sql, p) => {
    interrogazioni++;
    assert.equal(p[0], "locale-fixture", "il locale viene solo dalla sessione");
    assert.doesNotMatch(sql, /articles/, "la vista non legge le righe articolo");
    if (sql.includes("FROM tenant")) return { rows: [{ nome: "Demo" }] };
    if (p[1] === "operators") return { rows: [{ dati: { id: 1, description: "Ada" } }] };
    if (sql.includes("'transactions'")) return { rows: [{ lotto: g, dati: { id: 91, trans_num: 91, total_amount: 90, guests_num: 3, table_operator_id: 1, operator_id: 2 } }] };
    if (sql.includes("'trans_tables'")) return { rows: [] };
    assert.fail("Query inattesa: " + sql);
  };
  try {
    A.config = () => ({});
    A.accesso = async (_req, _cfg, permesso) => {
      assert.equal(permesso, "cassa");
      return consenti ? { sess: { locale: "locale-fixture" } } : { codice: 403, errore: "Non consentito" };
    };
    DB.pool = DB.poolZmenu = () => ({ query });
    const leggi = async () => {
      const res = { setHeader() {}, end(corpo) { this.corpo = JSON.parse(corpo); } };
      await vendite({ method: "GET", url: "/api/vendite?camerieri=1&tenant=altro&da=" + g + "&a=" + g, headers: {} }, res);
      return res;
    };
    assert.equal((await leggi()).statusCode, 403);
    assert.equal(interrogazioni, 0);
    consenti = true;
    const r = await leggi();
    assert.equal(r.statusCode, 200);
    assert.equal(r.corpo.camerieri[0].perCop, 30);
    assert.equal(r.corpo.nomi.operatore[1], "Ada");
    assert.equal(r.corpo.scontrini, undefined);
  } finally { Object.assign(A, { config, accesso }); Object.assign(DB, { pool, poolZmenu }); }
}

const vc = new VirtualConsole(), errori = []; vc.on("jsdomError", e => errori.push(e.message));
const richiesteDet = [];
let richiesteStats = 0;
const richiesteCam = [];
const giornoSingolo = "2026-11-25", senzaDocumenti = "2026-11-24";
const unico = doc(80, 100, { cop: 5, g: giornoSingolo, lotto: giornoSingolo, d: giornoSingolo + "T12:30:00", pz: "Pasta" });
const statsUnico = calcolaStats([unico], []), statsVuote = calcolaStats([], []);
const richiesteInAttesa = new Map();
const richiesteCentri = new Map();
let trattieniElenco = false;
const dom = new JSDOM(fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8"), {
  url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.scrollTo = w.Element.prototype.scrollIntoView = noop;
    w.requestAnimationFrame = cb => w.setTimeout(() => cb(w.performance.now()), 16);
    w.cancelAnimationFrame = id => w.clearTimeout(id);
    w.HTMLCanvasElement.prototype.getContext = function () {
      return new Proxy({ canvas: this, measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }) },
        { get: (o, k) => k in o ? o[k] : noop });
    };
    w.fetch = async url => {
      const u = new URL(url, w.location.href);
      const p = u.searchParams;
      const ok = j => ({ status: 200, ok: true, json: async () => j });
      if (u.pathname !== "/api/vendite") return { status: 404, ok: false, json: async () => ({}) };
      if (p.has("limiti")) return ok({ primo: g, ultimo: g });
      if (p.has("id")) {
        richiesteDet.push([p.get("id"), p.get("lotto")]);
        const s = [...documenti, unico].find(s => String(s.id) === p.get("id") && s.lotto === p.get("lotto"));
        assert.ok(s, "il documento è letto con id e lotto corretti");
        return ok({ scontrino: { ...s, righe: [{ h: 1, n: s.pz, q: 1, p: s.tot, s: 0, iva: 10 }] } });
      }
      const a = p.get("a");
      if (p.has("centri_ricavo")) {
        assert.ok(!p.has("camerieri") && !p.has("stats"));
        return new Promise(resolve => richiesteCentri.set(a, somma => {
          const documenti = somma == null ? 0 : 3;
          resolve(ok({ documenti, da: p.get("da"), a, troncato: a === g,
            ricavi: aggregaCentri("meduza", { gruppi: documenti ? [{ nome: "Pizze", inc: somma - 7 }, { nome: "Non abbinate al menù", inc: 5 }] : [] }, somma || 0) }));
        }));
      }
      if (p.has("camerieri")) {
        richiesteCam.push(a);
        return ok({ nomi, camerieri: a === senzaDocumenti ? [] : cam });
      }
      if (p.has("stats")) {
        richiesteStats++;
        return ok({ nomi, serata: true, troncato: a === giornoSingolo,
          stats: a === giornoSingolo ? statsUnico : a === senzaDocumenti ? statsVuote : p.has("senza") ? senzaMeduza : statsMeduza });
      }
      const scontrini = a === giornoSingolo ? [unico] : a === senzaDocumenti ? [] : documenti;
      const dashboard = calcolaDashboard(scontrini, true);
      if (scontrini.length) {
        const [s] = scontrini;
        dashboard.menu = aggregaMenu("meduza", [{ lotto: s.lotto, tid: s.id, aid: "1", inc: a === giornoSingolo ? 10 : 72 }],
          new Map([["1", { d: "Margherita" }]]), dashboard.incasso, scontrini);
      }
      const risposta = ok({ nomi, serata: true, troncato: a === giornoSingolo, scontrini, dashboard,
        locale: "Locale demo", primo: senzaDocumenti, ultimo: g });
      if (!trattieniElenco) return risposta;
      return new Promise(resolve => richiesteInAttesa.set(a, esito => resolve(esito === "errore"
        ? { status: 502, ok: false, json: async () => ({ errore: "Errore simulato" }) } : risposta)));
    };
  },
});
const w = dom.window, d = w.document;
const el = id => d.getElementById(id);
async function attendi(fn) {
  for (let i = 0; i < 80; i++) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 15)); }
  assert.fail("Stato non raggiunto");
}
const clic = async sel => (await attendi(() => d.querySelector(sel))).click();

(async () => {
  await provaRottaCamerieri();
  if (d.readyState !== "complete") await new Promise(r => w.addEventListener("load", r, { once: true }));
  w.MEDUZA_NAV("scontrini");
  await attendi(() => el("sc-lista")?.querySelector("[data-sc-sel]"));
  await attendi(() => d.querySelector(".st-riepilogo"));
  assert.equal(el("st-ov"), null);
  assert.equal(richiesteStats, 0, "la dashboard non interroga le analisi avanzate");
  const dash = el("sc-dashboard-corpo"), elenco = el("sc-lista");
  assert.equal(w.getComputedStyle(dash.parentElement).display, "block", "il contenitore dashboard è visibile");
  assert.ok(dash.compareDocumentPosition(elenco) & w.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(dash.querySelectorAll(".st-grafico").length, 4);
  assert.deepEqual([...d.querySelectorAll(".st-riepilogo thead th")].map(e => e.textContent), ["Categoria / voce", "Listino", "Coperti", "Fatturato", "Scontrino medio"]);
  assert.deepEqual([...d.querySelectorAll(".st-riepilogo strong")].map(e => e.textContent.replace(/\s/g, "")), ["14", "404,00€", "28,86€"]);
  assert.match(el("sc-aggiornamento").textContent, /19:30–03:00/);
  assert.match(el("sc-kpi").textContent, /28,86/);
  const riepilogo = dash.querySelector(".st-riepilogo"), pizze = () => el("sc-menu").querySelector("button[data-menu-gruppo='Pizze']");
  const vociPizza = () => [...pizze().closest("tbody").querySelectorAll("tr.sc-menu-voce")];
  const margherita = () => vociPizza().find(r => r.cells[0].childNodes[0].textContent === "Margherita");
  const valori = r => [...r.querySelectorAll("td")].map(x => x.textContent.replace(/\s/g, ""));
  const valoriPizza = () => valori(pizze().closest("tr"));
  const tMenu = el("sc-menu");
  assert.equal(riepilogo.querySelectorAll("table").length, 1);
  assert.equal(tMenu.tBodies[0].rows[0].cells[0].textContent, "Totale");
  assert.deepEqual(valoriPizza(), ["—", "3", "72,00€17,8%", "24,00€"]);
  assert.match(tMenu.textContent, /½ tagliere/);
  assert.match(tMenu.textContent, /\/ etto/);
  assert.equal(vociPizza().length, 33);
  assert.deepEqual(valori(margherita()), ["7,00€", "3", "72,00€17,8%", "24,00€"]);
  assert.deepEqual(valori(vociPizza().find(r => r.cells[0].childNodes[0].textContent === "Bufalina")), ["10,00€", "—", "—", "—"]);
  assert.ok(vociPizza().every(r => r.hidden && r.cells.length === 5));
  pizze().click();
  assert.equal(pizze().getAttribute("aria-expanded"), "true");
  assert.ok(vociPizza().every(r => !r.hidden));
  pizze().click();
  assert.ok(vociPizza().every(r => r.hidden));
  pizze().click();
  // D-349: ricerca, filtri e ordinamento della tabella; intestazione fissa; totali invariati.
  {
    const tab = () => el("sc-menu"), righeVisibili = () => [...tab().querySelectorAll("tr.sc-menu-voce")].filter(r => !r.hidden);
    const scrivi = (id, v) => { const c = el(id); c.value = v; c.dispatchEvent(new w.Event(c.tagName === "SELECT" ? "change" : "input", { bubbles: true })); };
    const nomiVoci = () => righeVisibili().map(r => r.cells[0].childNodes[0].textContent);
    assert.match(w.getComputedStyle(tab().tHead.rows[0].cells[0]).position, /sticky/, "l'intestazione resta ferma mentre si scorre");
    assert.equal(w.getComputedStyle(tab().closest(".sc-menu-scroll")).overflowY, "auto");
    assert.ok(el("sc-menu-q") && el("sc-menu-cat") && el("sc-menu-mostra"));
    scrivi("sc-menu-q", "margherita");
    assert.ok(nomiVoci().includes("Margherita") && nomiVoci().length < 10, "la ricerca restringe le voci e apre i gruppi");
    assert.match(el("sc-menu-esito").textContent, /voc.* su \d+/);
    assert.equal(tab().querySelector(".sc-menu-tot").textContent.replace(/\s/g, "").includes("404,00€"), true, "i totali non cambiano");
    scrivi("sc-menu-q", "xyzxyz");
    assert.equal(el("sc-menu-esito").textContent, "Nessuna voce corrisponde");
    scrivi("sc-menu-q", "");
    scrivi("sc-menu-mostra", "vendite");
    assert.deepEqual(nomiVoci(), ["Margherita"], "solo le voci con vendite");
    scrivi("sc-menu-mostra", "senza");
    assert.ok(!nomiVoci().includes("Margherita") && nomiVoci().length > 100);
    scrivi("sc-menu-mostra", "");
    scrivi("sc-menu-cat", "Pizze");
    assert.deepEqual([...tab().querySelectorAll("button[data-menu-gruppo]")].map(b => b.dataset.menuGruppo), ["Pizze"], "filtro per categoria");
    scrivi("sc-menu-cat", "");
    const ordine = k => tab().querySelector("button[data-menu-ord='" + k + "']");
    ordine("n").click();
    assert.equal(tab().tHead.rows[0].cells[0].getAttribute("aria-sort"), "ascending");
    const gruppi = () => [...tab().querySelectorAll("button[data-menu-gruppo]")].map(b => b.dataset.menuGruppo);
    assert.deepEqual(gruppi().slice(0, 3), [...gruppi().slice(0, 3)].sort((x, y) => x.localeCompare(y, "it")), "ordine alfabetico delle categorie");
    ordine("n").click();
    assert.equal(tab().tHead.rows[0].cells[0].getAttribute("aria-sort"), "descending");
    ordine("n").click();
    assert.equal(tab().tHead.rows[0].cells[0].getAttribute("aria-sort"), null, "il terzo clic torna all'ordine del menù");
    ordine("f").click();
    assert.equal(gruppi()[0], "Pizze", "per fatturato decrescente la prima categoria e' quella con piu' incasso");
    d.querySelector("[data-menu-azzera]").click();
    assert.equal(el("sc-menu-q").value, ""); assert.equal(tab().tHead.rows[0].cells[0].getAttribute("aria-sort"), null);
    assert.equal(tab().tBodies[0].rows[0].cells[0].textContent, "Totale");
  }
  assert.ok(d.querySelector(".st-torta"));
  assert.match(d.querySelector(".st-legenda").textContent, /Non indicata/);
  assert.equal(dash.querySelectorAll(".st-trend-carta .st-tline").length, 1, "non collegare giorni senza registrazioni");
  assert.equal(dash.querySelectorAll(".st-trend-carta .st-tdot").length, 3);
  assert.equal(dash.querySelectorAll(".st-colonne li").length, 8);
  assert.equal(dash.querySelectorAll(".st-barre-conti li").length, 8);
  const metrica = dash.querySelector("[data-sc-metrica='medio']");
  assert.doesNotMatch(dash.textContent, /Valori del grafico/);
  metrica.focus(); metrica.click();
  assert.equal(d.activeElement, metrica);
  assert.equal(metrica.getAttribute("aria-pressed"), "true");
  const punto = giorno => dash.querySelector(`[data-sc-punto='${giorno}|${giorno}']`);
  assert.match(punto(g).getAttribute("aria-label"), /Scontrino medio: 27,43/);
  const tooltip = () => dash.querySelector(".st-tooltip");
  assert.equal(tooltip().hidden, true);
  punto(g).focus();
  assert.equal(tooltip().hidden, false);
  assert.match(tooltip().textContent, /27,43/);
  // JSDOM non calcola il layout: simuliamo i confini del riquadro per il test del posizionamento.
  const schedaTrend = punto(g).closest(".st-trend");
  const cartaTrend = punto(g).closest(".st-trend-carta");
  Object.defineProperty(d.documentElement, "clientWidth", { configurable: true, value: 400 });
  schedaTrend.getBoundingClientRect = () => ({ left: 10, right: 390, top: 0 });
  cartaTrend.getBoundingClientRect = () => ({ left: 25, top: 40 });
  Object.defineProperties(tooltip(), { offsetWidth: { value: 110 }, offsetHeight: { value: 40 } });
  const muoviPuntatore = (b, x) => b.dispatchEvent(Object.assign(new w.MouseEvent("pointermove", {
    bubbles: true, clientX: x, clientY: 80,
  }), { pointerType: "mouse" }));
  muoviPuntatore(punto(g), 10);
  const posizione = tooltip().style.transform;
  muoviPuntatore(punto(g), 28);
  assert.notEqual(tooltip().style.transform, posizione, "l’etichetta segue il puntatore");
  assert.equal(elenco.querySelectorAll("tr[data-sc-sel]").length, 34);
  const q = el("sc-q");
  q.value = "Acqua naturale";
  q.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.equal(elenco.querySelectorAll("tr[data-sc-sel]").length, 1);
  assert.match(dash.textContent, /404,00/, "la ricerca filtra solo l'elenco");
  await clic("#sc-lista [data-sc-sel='5']");
  await attendi(() => el("sc-lato").querySelector(".sc-carta")?.textContent.includes("Acqua naturale"));
  assert.match(el("sc-lato").textContent, /Conto battuto da/, "il dato resta nel dettaglio dello scontrino");
  assert.deepEqual(richiesteDet.at(-1), ["5", g]);
  const globale = [el("d-da").value, el("d-a").value];
  const rigaOriginale = elenco.querySelector("[data-sc-sel='5']");
  const cartaOriginale = el("sc-lato").firstElementChild;
  const dettaglio = el("sc-dettaglio-punto");
  assert.equal(dettaglio.previousElementSibling.className, "st-trend-note");
  assert.equal(dettaglio.closest("figure"), punto(g).closest("figure"));
  assert.equal(dettaglio.hidden, true);
  punto(g).focus(); punto(g).click();
  assert.equal(d.activeElement, punto(g));
  assert.equal(q.value, "Acqua naturale", "la ricerca dell’elenco non viene toccata");
  assert.deepEqual([el("d-da").value, el("d-a").value], globale);
  assert.equal(punto(g).getAttribute("aria-expanded"), "true");
  assert.equal(punto("2026-11-22"), null, "nessun punto della media senza coperti");
  punto(g).dispatchEvent(new w.MouseEvent("pointerout", { bubbles: true, relatedTarget: dettaglio }));
  assert.match(tooltip().textContent, /27,43/, "uscendo dal grafico l’etichetta torna al punto selezionato");
  assert.equal(dettaglio.hidden, false);
  assert.match(dettaglio.textContent, /32 documenti · 31 conti/);
  assert.match(dettaglio.textContent, /384,00/);
  const documentiPunto = () => [...dettaglio.querySelectorAll("[data-sc-punto-doc]")].map(r => r.dataset.scPuntoDoc);
  const tuttiPunto = documentiPunto();
  assert.equal(tuttiPunto.length, 10);
  for (let i = 0; i < 3; i++) {
    await clic("[data-sc='pagina-punto'][data-passo='1']");
    tuttiPunto.push(...documentiPunto());
  }
  assert.equal(new Set(tuttiPunto).size, 32);
  assert.ok(tuttiPunto.includes(`${giornoDopo}|3`), "la parte dopo mezzanotte appartiene alla giornata di cassa");
  assert.equal(elenco.querySelector("[data-sc-sel='5']"), rigaOriginale);
  assert.equal(el("sc-lato").firstElementChild, cartaOriginale);
  await clic("[data-sc='chiudi-punto']");
  assert.equal(dettaglio.hidden, true);
  assert.equal(punto(g).getAttribute("aria-expanded"), "false");
  assert.equal(d.activeElement, punto(g));
  assert.equal(elenco.querySelector("[data-sc-sel='5']"), rigaOriginale);
  await clic("[data-sc='azzera']");
  assert.equal(elenco.querySelectorAll("tr[data-sc-sel]").length, 34);
  const latoOriginale = el("sc-lato");
  await clic("[data-st='apri']");
  await attendi(() => el("st-vista")?.querySelector(".st-t"));
  assert.equal(d.activeElement.dataset.st, "chiudi");
  assert.equal(el("mdz-barra").closest("[inert]"), null, "il periodo resta utilizzabile");
  await clic("[data-st-sez='gruppi']");
  assert.deepEqual([...el("st-vista").querySelectorAll("[data-st-grp]")].map(b => b.textContent),
    ["Per coperti", "Pranzo / cena", "Servizio", "Sala"]);
  await clic("[data-st-grp='fascia']");
  assert.doesNotMatch(el("st-vista").textContent, /Tempo al tavolo/);
  assert.match(el("st-vista").textContent, /330,00/);
  await clic("#st-acq");
  await attendi(() => el("st-avvisi").textContent.includes("4,00"));
  assert.equal(el("sc-lato"), latoOriginale);
  assert.match(dash.textContent, /404,00/, "il filtro acqua è solo nelle analisi avanzate");
  d.activeElement.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  assert.equal(el("st-ov"), null);
  assert.equal(d.activeElement.dataset.st, "apri");
  punto(g).click();
  const root = el("sc-root"), grafici = dash.querySelector(".st-grafici");
  const barra = dash.querySelector("[data-sc-serie='spesa'] .st-traccia i");
  const vecchiaRiga = elenco.querySelector("tr[data-sc-sel]");
  trattieniElenco = true;
  const scegliData = giorno => {
    el("d-da").value = giorno; el("d-a").value = giorno;
    el("d-go").click();
  };
  scegliData(giornoSingolo);
  assert.equal(el("sc-root"), root);
  assert.equal(el("sc-q"), q);
  assert.equal(dash.querySelector(".st-grafici"), grafici);
  assert.equal(elenco.querySelector("tr[data-sc-sel]"), vecchiaRiga);
  assert.match(dash.textContent, /404,00/);
  assert.match(el("sc-aggiornamento").textContent, /Aggiornamento in corso/);
  assert.equal(dash.getAttribute("aria-busy"), "true");
  assert.equal(root.querySelector(".spinner"), null);
  assert.equal(dettaglio.hidden, false, "il dettaglio resta aperto durante l’aggiornamento");
  scegliData(senzaDocumenti);
  richiesteInAttesa.get(senzaDocumenti)("errore");
  await attendi(() => el("sc-aggiornamento").textContent.includes("restano i dati precedenti"));
  assert.equal(elenco.querySelector("tr[data-sc-sel]"), vecchiaRiga);
  richiesteInAttesa.get(giornoSingolo)();
  await new Promise(r => setTimeout(r, 25));
  assert.match(dash.textContent, /404,00/, "una risposta superata non si applica");
  scegliData(giornoSingolo);
  richiesteInAttesa.get(giornoSingolo)();
  await attendi(() => el("sc-dashboard-corpo").textContent.includes("100,00"));
  assert.equal(el("sc-root"), root);
  assert.equal(dash.querySelector(".st-grafici"), grafici);
  assert.equal(dash.querySelector("[data-sc-serie='spesa'] .st-traccia i"), barra);
  assert.equal(dash.querySelector(".st-riepilogo"), riepilogo);
  assert.equal(pizze().getAttribute("aria-expanded"), "true");
  assert.deepEqual(valoriPizza(), ["—", "5", "10,00€10,0%", "2,00€"]);
  assert.deepEqual(valori(margherita()), ["7,00€", "5", "10,00€10,0%", "2,00€"]);
  assert.equal(margherita().hidden, false);
  assert.match(riepilogo.querySelector(".sc-menu-tot").textContent, /100,00/);
  assert.match(dash.querySelector(".st-spesa .st-picco").textContent, /20,00/, "anche la media per coperto cambia");
  assert.equal(dettaglio.hidden, true, "un nuovo periodo riuscito chiude il dettaglio del punto");
  assert.equal(metrica.getAttribute("aria-pressed"), "true");
  punto(giornoSingolo).focus();
  assert.match(tooltip().textContent, /20,00/);
  assert.equal(dash.getAttribute("aria-busy"), "false");
  assert.ok(el("sc-lista").querySelector("[data-sc-sel='80']"));
  assert.equal(el("sc-lista").querySelectorAll("tr[data-sc-sel]").length, 1);
  assert.match(el("sc-dashboard-corpo").textContent, /Dashboard parziale/);
  scegliData(senzaDocumenti);
  richiesteInAttesa.get(senzaDocumenti)();
  await attendi(() => el("sc-dashboard-corpo").textContent.includes("Nessuno scontrino nel periodo"));
  assert.equal(d.querySelector(".st-riepilogo"), null);
  assert.equal(el("sc-menu"), null);
  assert.match(el("sc-msg").textContent, /Nessuno scontrino in questo periodo/);
  assert.equal(richiesteStats, 2, "cambiare il periodo a pannello chiuso non carica le analisi avanzate");
  assert.equal(richiesteCam.length, 0);
  const voceCam = d.querySelector("#nav [data-t='camerieri']");
  assert.match(voceCam.textContent, /Performance camerieri/);
  assert.equal(voceCam.closest(".ng").querySelector(".ng-t").textContent, "Entrate");
  scegliData(giornoSingolo);
  richiesteInAttesa.get(giornoSingolo)();
  voceCam.click();
  const cr = el("sc-camerieri");
  await attendi(() => cr.querySelector(".cam-tabella"));
  assert.deepEqual(richiesteCam, [giornoSingolo], "le due viste di cassa condividono il periodo");
  assert.ok(cr.querySelector(".st-torta-anello"));
  assert.match(cr.querySelector(".cam-barre").textContent, /Ada140,00/);
  assert.match(cr.querySelector(".st-legenda").textContent, /Non attribuito/);
  await clic("[data-cam-metrica='medio']");
  assert.match(cr.querySelector(".cam-barre").textContent, /Ada35,00/);
  assert.equal(d.activeElement.dataset.camMetrica, "medio");
  await clic("[data-cam-ord='nome']");
  assert.equal(cr.querySelector("[data-cam-ord='nome']").closest("th").getAttribute("aria-sort"), "ascending");
  scegliData(senzaDocumenti);
  assert.equal(el("sc-camerieri"), cr);
  assert.ok(cr.querySelector(".cam-barre"));
  await attendi(() => cr.textContent.includes("Nessun conto nel periodo"));
  assert.deepEqual(richiesteCam, [giornoSingolo, senzaDocumenti]);
  scegliData(g);
  await attendi(() => richiesteCam.at(-1) === g);
  const voceCentri = d.querySelector("#nav [data-t='centri-ricavo']");
  assert.equal(voceCentri.closest(".ng").querySelector(".ng-t").textContent, "Entrate");
  voceCentri.click();
  const centri = el("sc-centri-ricavo");
  assert.deepEqual([el("d-da").value, el("d-a").value], [g, g], "il passaggio mantiene il periodo personalizzato della cassa");
  richiesteCentri.get(g)(107);
  const pizza = () => centri.querySelector("[data-cr-centro='pizzeria']");
  await attendi(pizza);
  assert.match(pizza().querySelector("summary").textContent, /Pizzeria.*100,00.*93,5%/);
  assert.match(centri.querySelector(".cr-verifica").textContent, /Differenza di quadratura.*2,00/);
  assert.match(centri.textContent, /Riepilogo parziale/);
  pizza().querySelector("summary").click();
  assert.ok(pizza().open);
  assert.equal(pizza().querySelector("tbody th").textContent, "Pizze");
  scegliData(senzaDocumenti);
  scegliData(giornoSingolo);
  richiesteCentri.get(senzaDocumenti)(null);
  assert.equal(centri.querySelector(".cr-corpo").getAttribute("aria-busy"), "true");
  assert.match(pizza().textContent, /100,00/);
  richiesteCentri.get(giornoSingolo)(57);
  await attendi(() => pizza().textContent.includes("50,00"));
  assert.equal(el("sc-centri-ricavo"), centri);
  assert.ok(pizza().open);
  scegliData(senzaDocumenti);
  richiesteCentri.get(senzaDocumenti)(null);
  await attendi(() => centri.textContent.includes("Nessun documento di cassa"));
  assert.deepEqual(errori, []);
  console.log("STATS CASSA OK — dashboard, registro, performance camerieri, permessi e cambio periodo");
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => w.close());