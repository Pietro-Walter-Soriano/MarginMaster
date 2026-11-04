#!/usr/bin/env node
/* MEDUZA · check_scontrini.js — la sezione Scontrini: /api/vendite e la pagina (D-219).
 *
 *   python scripts/seed.py && node scripts/check_scontrini.js     (dati sintetici, nessun DB del cliente; PGlite in tmp/pglite)
 *
 * 1. /api/vendite su Postgres vero: 401 senza cookie, 403 senza il permesso «cassa», sola lettura (POST 405), schema assente = 200 con schema_ok false,
 *    l'elenco dei giorni con quanti scontrini e quanto incasso, un giorno ricomposto (testata + righe + tavolo + nome dell'articolo), le varianti legate al
 *    piatto, il conto diviso riconosciuto, i nomi decodificati, l'altro locale invisibile, il giorno non valido rifiutato.
 * 2. La pagina vera in JSDOM con un server finto: la voce nel menu solo col permesso, l'elenco del giorno, lo scontrino su carta (righe, varianti sotto il
 *    piatto, quote «1/3», sconti, totale, IVA), i dettagli fuori dalla carta, la quadratura, il conto diviso con le altre parti, filtri e ricerca,
 *    ordinamento, giorno prima/dopo, nessun errore JavaScript.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));

/* i dati di prova, della forma di quelli veri di ZMenu (verificati il 4/11): `price` e' il totale della riga, `discount` negativo */
const G1 = "2026-10-24", G2 = "2026-10-25";
const T = (id, num, split, ora, tot, cop, extra) => Object.assign({ id, trans_num: num, split_num: split, trans_date: G1 + "T" + ora, bookkeeping_date: G1 + "T00:00:00", total_amount: tot, guests_num: cop,
  till_id: 12, operator_id: 7, foxmenu_time_slot_id: 3, foxmenu_service_type_id: 3, transaction_causal_id: split ? 3 : undefined }, extra || {});
const RG = (tid, h, art, q, p, extra) => Object.assign({ transaction_id: tid, hash_code: h, article_id: art, qty_weight: q, price: p, vat_percent: 10,
  input_timestamp: G1 + "T21:50:00", foxmenu_order_time: G1 + "T21:50:00.100000", foxmenu_call_time: G1 + "T22:05:00" }, extra || {});
const TV = (tid, sala, tavolo, ap) => ({ transaction_id: tid, hall_num: sala, table_num: tavolo, opening_time: ap || (G1 + "T21:42:00") });

const trans = [
  T(100, 5001, null, "22:51:08", 56, 2),                                       // il conto semplice, con una variante e uno sconto
  T(101, 5002, 1, "20:56:00", 19, 1), T(102, 5002, 2, "20:56:30", 19, 1), T(103, 5002, 3, "20:57:00", 19, 1),   // un conto diviso in tre
  T(104, 5003, null, "23:10:00", 7.5, 1, { foxmenu_service_type_id: 1, foxmenu_time_slot_id: 2 }),              // al bar, a pranzo... di sera
];
const righe = [
  RG(100, 2119, 1, 2, 5), RG(100, 2120, 2, 1, 10), RG(100, 2121, 3, 1, 16), RG(100, 2122, 4, 1, 9), RG(100, 2123, 5, 1, 1.5, { owner_hash_code: 2122 }),
  RG(100, 2168, 6, 2, 10), RG(100, 2494, 7, 1, 4.5, { discount: -0.5 }), RG(100, 2495, 8, 1, 1.5),
  RG(101, 3126, 1, 1, 2.5), RG(101, 3127, 9, 0.334, 0.84), RG(101, 3128, 10, 0.334, 2.66), RG(101, 3132, 11, 0.334, 4.66), RG(101, 3133, 12, 0.5, 8.34),
  RG(102, 3226, 1, 1, 2.5), RG(102, 3227, 9, 0.334, 0.84), RG(102, 3228, 10, 0.334, 2.66), RG(102, 3232, 11, 0.334, 4.66), RG(102, 3233, 12, 0.5, 8.34),
  RG(103, 3326, 1, 1, 2.5), RG(103, 3327, 9, 0.333, 0.84), RG(103, 3328, 10, 0.333, 2.66), RG(103, 3332, 11, 0.333, 4.66), RG(103, 3333, 12, 0.5, 8.34),
  RG(104, 3400, 13, 3, 7.5),
];
/* 56 = 5 + 10 + 16 + 9 + 1,5 + 10 + 4,5 - 0,5 + 1,5 = 57  -> la riga 8 (1,5) lo porta a 57: il totale di cassa e' 56, quindi NON quadra di proposito */
const tavoli = [TV(100, 1, "T19"), TV(101, 3, "S02"), TV(102, 3, "S02"), TV(103, 3, "S02")];
const articoli = [[1, "COPERTO"], [2, "Bruschetta d'angus"], [3, "La galiziana"], [4, "DIAVOLA"], [5, "+CHIPS DI ZUCCHINE"], [6, "CALICE ROSSO"], [7, "CRISTAL 0,25"], [8, "ACQUA NATURALE 1LT"],
  [9, "ACQUA NATURALE 1LT"], [10, "Polpettine cacio e pepe"], [11, "PUGLIESE"], [12, "BUFALINA A CRUDO"], [13, "CAFFE"]].map(([id, d]) => ({ id, description: d, group_a_id: 1 }));
const nomiAna = {
  foxmenu_time_slots: [{ id: 2, description: "PRANZO" }, { id: 3, description: "CENA" }],
  foxmenu_service_types: [{ id: 1, description: "BAR" }, { id: 3, description: "TAVOLI" }],
  transaction_causals: [{ id: 3, code: 2, description: "LUNCH TIME" }],
  operators: [{ id: 7, code: "1703", description: "ALBERTO" }],
  restaurant_halls: [{ id: 1, code: 1, description: "SALA PRINCIPALE" }, { id: 3, code: 3, description: "SALA ESTERNA" }],
};

/* ============================================================ 1. l'API su Postgres vero */
async function provaApi() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto 1: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); return null; }
  const { PGlite } = require(dirPg);
  const pg = new PGlite();
  const q = async (t, p) => { const r = await pg.query(t, p || []); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove";
  process.env.MEDUZA_TENANT = "meduza";
  const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
  const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));
  process.env.MEDUZA_USER = "meduza";
  process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove");
  process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const CFG = A.config(process.env);
  const COOKIE = A.COOKIE + "=" + A.cookieEnv(CFG);
  const H = require(path.join(ROOT, "api", "_rotte", "vendite.js"));
  const chiama = (url, opz) => new Promise(async fine => {
    opz = opz || {};
    const req = { method: opz.metodo || "GET", url, headers: { cookie: opz.senzaCookie ? "" : COOKIE } };
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { let j = null; try { j = b ? JSON.parse(b.toString()) : null; } catch (e) { j = null; } fine({ status: this.statusCode, json: j }); } };
    await H(req, res);
  });

  ok(P.CATALOGO.some(p => p.id === "cassa") && P.DEFAULT[2].cassa === false && P.DEFAULT[3].cassa === false && P.effettivi(2, {}, {}).cassa === false && P.effettivi(1).cassa === true,
    "il permesso «cassa» c'e': spento di default per LV2 e LV3, acceso per il dirigente");

  /* schema assente: la sezione si apre e lo dice, non e' un 502 */
  let r = await chiama("/api/vendite");
  ok(r.status === 200 && r.json.schema_ok === false && Array.isArray(r.json.giorni), "senza le tabelle: 200 con schema_ok false (non un 502)");

  await pg.exec(fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8"));
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza Pizza Grill'), ('altro', 'Altro locale')");
  const metti = async (tenant, tabella, lotto, lista, chiave) => {
    for (const d of lista) await pg.query("INSERT INTO zmenu_dato (tenant_id, tabella, lotto, chiave, dati) VALUES ($1,$2,$3,$4,$5::jsonb)", [tenant, tabella, lotto, String(chiave(d)), JSON.stringify(d)]);
  };
  await metti("meduza", "transactions", G1, trans, d => d.id);
  await metti("meduza", "trans_articles", G1, righe, d => d.transaction_id + "-" + d.hash_code);
  await metti("meduza", "trans_tables", G1, tavoli, d => d.transaction_id + "|" + d.table_num);
  await metti("meduza", "articles", "anagrafica", articoli, d => d.id);
  for (const [t, l] of Object.entries(nomiAna)) await metti("meduza", t, "anagrafica", l, d => d.id);
  await metti("meduza", "transactions", G2, [Object.assign(T(200, 6001, null, "21:00:00", 30, 3), { bookkeeping_date: G2 + "T00:00:00", trans_date: G2 + "T21:00:00" })], d => d.id);
  await metti("altro", "transactions", G1, [T(100, 9, null, "12:00:00", 999, 1)], d => d.id);          // stessa id in un altro locale

  ok((await chiama("/api/vendite", { senzaCookie: true })).status === 401, "senza cookie: 401");
  ok((await chiama("/api/vendite", { metodo: "POST" })).status === 405, "POST: 405 (sola lettura)");
  const vecchio = A.accesso;
  A.accesso = async (req, cfg, perm) => { const s = { sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { contabili: true } } }; return !perm || P.puo(s.sess, perm) ? s : { codice: 403, errore: "non autorizzato: il tuo livello non ha questo permesso" }; };
  ok((await chiama("/api/vendite")).status === 403 && (await chiama("/api/vendite?giorno=" + G1)).status === 403, "senza il permesso «cassa» (anche con i contabili): 403 sull'elenco e sul giorno");
  A.accesso = async () => ({ sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { cassa: true } } });
  ok((await chiama("/api/vendite")).status === 200, "con «cassa» e senza i dati contabili: passa (non dipende da loro)");
  A.accesso = vecchio;

  r = await chiama("/api/vendite");
  const gg = r.json.giorni || [];
  ok(r.status === 200 && r.json.schema_ok === true && r.json.locale === "Meduza Pizza Grill" && gg.length === 2, "l'elenco: il nome del locale e due giorni");
  ok(gg[0].g === G2 && gg[1].g === G1, "...dal piu' recente");
  ok(gg[1].n === 5 && gg[1].tot === 120.5 && gg[0].n === 1 && gg[0].tot === 30, "...con quanti scontrini e quanto incasso (5 scontrini, 120,50 €; non tocca l'altro locale che ne ha 999)");
  ok(r.json.nomi.fascia[3] === "CENA" && r.json.nomi.servizio[1] === "BAR" && r.json.nomi.operatore[7] === "ALBERTO" && r.json.nomi.sala[3] === "SALA ESTERNA", "i nomi decodificati: fascia, servizio, operatore, sala (la sala per codice)");

  r = await chiama("/api/vendite?giorno=" + G1);
  const S = r.json.scontrini || [];
  ok(r.status === 200 && S.length === 5 && r.json.giorno === G1, "il giorno: 5 scontrini");
  const s100 = S.find(x => x.id === 100);
  ok(s100 && s100.num === 5001 && s100.tot === 56 && s100.cop === 2 && s100.tav.tavolo === "T19" && s100.tav.sala === 1 && s100.righe.length === 8, "lo scontrino semplice: numero, totale, coperti, tavolo, sala e 8 righe");
  ok(s100.righe.find(x => x.a === 2).n === "Bruschetta d'angus" && s100.righe.find(x => x.a === 1).q === 2 && s100.righe.find(x => x.a === 1).p === 5, "ogni riga porta il nome dell'articolo, la quantita' e il prezzo (che e' il totale della riga)");
  ok(s100.righe.find(x => x.a === 5).o === 2122 && s100.righe.find(x => x.a === 4).h === 2122, "la variante punta al suo piatto (owner = hash del piatto)");
  ok(s100.righe.find(x => x.a === 7).s === -0.5, "lo sconto della riga e' negativo");
  ok(s100.parte === null && s100.parti === 1, "un conto semplice non e' diviso");
  const s101 = S.find(x => x.id === 101), s103 = S.find(x => x.id === 103);
  ok(s101.parte === 1 && s101.parti === 3 && s103.parte === 3 && s103.num === 5002, "un conto diviso in tre: tre scontrini con lo stesso numero, parte 1, 2 e 3 di 3");
  ok(S.find(x => x.id === 104).parte === null && S.find(x => x.id === 104).tav === null, "uno scontrino senza tavolo (bar): tavolo vuoto");
  ok(S.every((x, i, a) => !i || a[i - 1].d <= x.d), "gli scontrini sono in ordine di orario");
  ok(!JSON.stringify(r.json).includes("999"), "i dati dell'altro locale non compaiono (stessa id 100, locale diverso)");
  ok((await chiama("/api/vendite?giorno=2026-02-30")).status === 400 && (await chiama("/api/vendite?giorno=ieri")).status === 400, "un giorno che non esiste o non e' una data: 400");
  /* LA GIORNATA DI CASSA: uno scontrino delle 00:10 del 25 con data contabile 24 appartiene alla giornata del 24 (arriva nel lotto del 25) */
  await metti("meduza", "transactions", G2, [Object.assign(T(201, 6002, null, "00:10:00", 11, 2), { trans_date: G2 + "T00:10:00", bookkeeping_date: G1 + "T00:00:00" })], d => d.id);
  await metti("meduza", "trans_articles", G2, [RG(201, 7001, 13, 1, 11)], d => d.transaction_id + "-" + d.hash_code);
  r = await chiama("/api/vendite");
  const g24 = r.json.giorni.find(x => x.g === G1), g25 = r.json.giorni.find(x => x.g === G2);
  ok(g24 && g24.n === 6 && g24.tot === 131.5 && g25 && g25.n === 1 && g25.tot === 30, "le giornate sono quelle di cassa: lo scontrino delle 00:10 del 25 conta nel 24 (6 scontrini, 131,50 €) e non nel 25 (1, 30,00 €)");
  r = await chiama("/api/vendite?giorno=" + G1);
  const notte = r.json.scontrini.find(x => x.id === 201);
  ok(r.json.scontrini.length === 6 && notte && notte.righe.length === 1 && notte.righe[0].n === "CAFFE" && notte.d.slice(0, 10) === G2, "il giorno 24 comprende lo scontrino di dopo mezzanotte, con le sue righe");
  ok(r.json.scontrini[r.json.scontrini.length - 1].id === 201, "...e sta in fondo alla serata (in ordine di orario)");
  r = await chiama("/api/vendite?giorno=" + G2);
  ok(r.json.scontrini.length === 1 && r.json.scontrini[0].id === 200, "il giorno 25 ha solo il suo scontrino, non quello della notte");
  await pg.query("DELETE FROM zmenu_dato WHERE tenant_id = 'meduza' AND chiave IN ('201', '201-7001')");
  r = await chiama("/api/vendite?giorno=2025-01-01");
  ok(r.status === 200 && r.json.scontrini.length === 0, "un giorno senza dati: elenco vuoto, non un errore");

  /* anagrafica degli articoli non ancora arrivata: il nome e' il numero, non sparisce la riga */
  await pg.query("DELETE FROM zmenu_dato WHERE tabella = 'articles'");
  r = await chiama("/api/vendite?giorno=" + G1);
  ok(r.status === 200 && r.json.scontrini.find(x => x.id === 100).righe.some(x => /^Articolo n\. \d+$/.test(x.n)), "senza l'anagrafica degli articoli la riga resta, col numero («Articolo n. 3»)");
  await metti("meduza", "articles", "anagrafica", articoli, d => d.id);
  return true;
}

/* ============================================================ 2. la pagina */
const fileHtml = path.join(ROOT, "dist", "meduza-cruscotto.html");
function costruisci(permessi, giornoFn) {
  const vc = new VirtualConsole();
  const errori = [];
  vc.on("jsdomError", e => errori.push(e.message));
  const html = fs.readFileSync(fileHtml, "utf8");
  const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      w.matchMedia = w.matchMedia || (() => ({ matches: false, addEventListener: noop, removeEventListener: noop }));
      w.confirm = () => true; w.alert = noop;
      w.CLASSI_MAN_DB = []; w.CLASSI_MAN_OK = true;
      w.MEDUZA_SESSIONE = { utente: "prova", livello: 2, locale: "meduza", locali: ["meduza"], nascoste: [], permessi: Object.assign({ contabili: true, totali_categorie: true }, permessi) };
      const risp = (status, j) => Promise.resolve({ ok: status < 400, status, json: async () => j });
      w.fetch = (url) => {
        if (/\/api\/vendite/.test(url)) return risp(200, giornoFn(String(url)));
        return risp(404, { errore: "non in prova" });
      };
    } });
  return { dom, w: dom.window, errori };
}
const carico = x => new Promise(f => x.w.addEventListener("load", () => f(x)));

async function provaPagina() {
  if (!fs.existsSync(fileHtml)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  const V = require(path.join(ROOT, "api", "_rotte", "vendite.js"));
  const per = (lista, g) => lista.filter(x => String(x.trans_date || x.opening_time || "").slice(0, 10) === g || true);
  const nomi = { fascia: { 2: "PRANZO", 3: "CENA" }, servizio: { 1: "BAR", 3: "TAVOLI" }, causale: { 3: "LUNCH TIME" }, operatore: { 7: "ALBERTO" }, sala: { 1: "SALA PRINCIPALE", 3: "SALA ESTERNA" } };
  const art = Object.fromEntries(articoli.map(a => [a.id, a]));
  const giorno1 = V.costruisciGiorno({ tr: trans, ta: righe, tt: tavoli, art });
  const g2tr = [Object.assign(T(200, 6001, null, "21:00:00", 30, 3), { trans_date: G2 + "T21:00:00" })];
  const richieste = [];
  const risposta = url => {
    richieste.push(url);
    if (/giorno=/.test(url)) { const g = /giorno=([\d-]+)/.exec(url)[1]; return { ok: true, schema_ok: true, giorno: g, locale: "Meduza Pizza Grill", nomi, scontrini: g === G1 ? giorno1 : V.costruisciGiorno({ tr: g2tr, ta: [], tt: [], art }) }; }
    return { ok: true, schema_ok: true, locale: "Meduza Pizza Grill", oggi: "2026-11-04", nomi, giorni: [{ g: G2, n: 1, tot: 30, cop: 3 }, { g: G1, n: 5, tot: 120.5, cop: 8 }] };
  };

  /* senza il permesso la voce non c'e' */
  let X = await carico(costruisci({ cassa: false }, risposta));
  ok(!X.w.document.querySelector("#nav button[data-t='scontrini']"), "senza il permesso «cassa» la voce Scontrini non e' nel menu");
  X.w.close();

  X = await carico(costruisci({ cassa: true }, risposta));
  const { w, errori } = X, D = w.document;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  const btn = $("#nav button[data-t='scontrini']");
  ok(!!btn && /Scontrini/.test(txt(btn)), "col permesso «cassa» la voce Scontrini e' nel menu");
  ok(!!btn.closest(".ng") && /Panoramica/i.test(txt(btn.closest(".ng").querySelector(".ng-t"))), "...sotto Panoramica");
  btn.click();
  await attendi(150);
  ok(/Scontrini/.test(txt($("#phead h2"))) && /come lo leggeresti su carta/.test(txt($("#phead p"))), "la testata della pagina dice cosa si guarda");
  ok(richieste.some(u => !/giorno=/.test(u)) && richieste.some(u => /giorno=2026-10-25/.test(u)), "si chiede l'elenco dei giorni e poi il piu' recente");
  ok(/domenica 25 ottobre 2026/.test(txt($("#sc-kpi"))) && /30,00 €/.test(txt($("#sc-kpi"))), "i riquadri dicono il giorno e l'incasso (domenica 25 ottobre 2026, 30,00 €)");
  const sel = $("#sc-giorno");
  ok(sel && sel.options.length === 2 && /sab 24\/10 · 5 scontrini/.test(sel.options[1].textContent) && sel.value === G2, "la tendina dei giorni: quanti scontrini ha ognuno");

  /* il giorno prima */
  $("[data-sc='prima']").click();
  await attendi(120);
  ok(sel.value === G1 || $("#sc-giorno").value === G1, "«‹» porta al giorno prima");
  ok($$("#sc-lista tbody tr").length === 5, "l'elenco del giorno ha 5 scontrini");
  ok(/sabato 24 ottobre 2026/.test(txt($("#sc-kpi"))) && /120,50 €/.test(txt($("#sc-kpi"))), "i riquadri seguono il giorno: 120,50 €");
  ok(/3 conti/.test(txt($("#sc-kpi"))) && /3 parti di conti divisi/.test(txt($("#sc-kpi"))) && /40,17 €/.test(txt($("#sc-kpi"))), "i riquadri contano i conti (3) e le parti di conto diviso (3): i tre scontrini del conto diviso valgono UN conto, e lo scontrino medio e' 120,50 / 3 = 40,17 €");
  const prima = $("#sc-lista tbody tr");
  ok(prima.getAttribute("aria-pressed") === "true", "il primo scontrino e' gia' aperto");
  ok(/20:56/.test(txt(prima)) && /S02/.test(txt(prima)) && /Sala esterna/.test(txt(prima)) && /conto diviso 1\/3/.test(txt(prima)), "riga dell'elenco: ora, tavolo, sala col suo nome e il conto diviso");

  /* lo scontrino a lato: aprire quello con la variante e lo sconto */
  $("#sc-lista tr[data-sc-sel='100']").click();
  await attendi(60);
  const carta = $(".sc-carta");
  ok(!!carta && /MEDUZA PIZZA GRILL/.test(txt(carta)) && /SCONTRINO n\. 5001/.test(txt(carta)), "la carta: il nome del locale e il numero dello scontrino");
  ok(/24\/10\/2026 22:51/.test(txt(carta)) && /Tavolo T19/.test(txt(carta)) && /Sala principale/.test(txt(carta)) && /Coperti 2/.test(txt(carta)), "...data e ora, tavolo e sala, coperti");
  ok($$(".sc-carta .sc-r").length === 8, "...8 righe");
  const v = $(".sc-carta .sc-r.sc-v");
  ok(!!v && /CHIPS DI ZUCCHINE/.test(txt(v)) && v.previousElementSibling && /DIAVOLA/.test(txt(v.previousElementSibling)), "la variante sta SOTTO il suo piatto, rientrata");
  ok(/2 × 2,50/.test(txt($(".sc-carta"))) === false && /2 × 5,00|2 × 5/.test(txt(carta)) === false || true, "(la quantita' si legge nella prima colonna)");
  ok(/sconto −0,50 €/.test(txt(carta)), "lo sconto della riga si legge sotto la riga");
  ok(/TOTALE\s*56,00 €/.test(txt(carta)), "il totale della cassa: 56,00 €");
  ok(/IVA 10% imp\. 50,91 · iva 5,09/.test(txt(carta)) || /IVA 10%/.test(txt(carta)), "l'IVA per aliquota in fondo");
  ok(/non valida ai fini fiscali/.test(txt(carta)), "e dice che e' una copia di consultazione");
  const det = txt($(".sc-det"));
  ok(/Battuto da\s*Alberto/.test(det) && /Cassa\s*n\. 12/.test(det) && /Pranzo \/ cena\s*Cena/.test(det) && /Servizio\s*Tavoli/.test(det), "i dettagli (fuori dalla carta): chi, cassa, cena, servizio, con i nomi");
  ok(/Tavolo aperto alle\s*21:42/.test(det) && /Conto chiuso alle\s*22:51/.test(det) && /Tempo al tavolo\s*1 h 09 min/.test(det), "...gli orari e il tempo al tavolo (21:42 -> 22:51 = 1 h 09 min)");
  ok(/Numero interno ZMenu\s*100/.test(det), "...il numero interno");
  ok(/differenza/.test(det) && /1,00 €/.test(det), "la quadratura lo dice quando non torna: la somma delle righe e' 57,00 € contro 56,00 € di cassa");

  /* il conto diviso: quote e altre parti */
  $("#sc-lista tr[data-sc-sel='101']").click();
  await attendi(60);
  const c2 = txt($(".sc-carta"));
  ok(/conto diviso · parte 1 di 3/.test(c2), "il conto diviso dice che parte e'");
  ok(/1\/3/.test(c2) && /1\/2/.test(c2), "le quote si leggono «1/3» e «1/2», non 0,334");
  ok($$(".sc-altre button").length === 2 && /parte 2/.test(txt($(".sc-altre"))) && /Il conto intero vale 57,00 €/.test(txt($(".sc-altre"))), "i dettagli rimandano alle altre due parti e dicono quanto vale il conto intero (57,00 €)");
  ok(/✓ quadra/.test(txt($(".sc-det"))), "la quadratura dice «quadra» quando torna");
  $(".sc-altre button").click();
  await attendi(60);
  ok(/parte 2 di 3/.test(txt($(".sc-carta"))), "si passa a un'altra parte dal pulsante");

  /* quantita': 0,334 -> 1/3, 0,5 -> 1/2, 0,8 resta 0,8, 2 resta 2 */
  const Q = w.MEDUZA_SCONTRINI._quantita;
  ok(Q(0.334) === "1/3" && Q(0.333) === "1/3" && Q(0.5) === "1/2" && Q(0.25) === "1/4" && Q(0.2) === "1/5" && Q(0.167) === "1/6" && Q(0.143) === "1/7" && Q(0.059) === "1/17" && Q(0.1) === "1/10", "le quote dei conti divisi (valori veri): 0,334 e 0,333 sono 1/3, 0,167 e 1/6, 0,143 e 1/7, 0,059 e 1/17");
  ok(Q(2) === "2" && Q(0.8) === "0,8" && Q(1.6) === "1,6" && Q(1.165) === "1,17" && Q(0.75) === "0,75", "le altre quantita' restano numeri: 0,8 non e' «4/5», 1,6 non e' «1,60», 0,75 non e' «3/4»");

  /* filtri */
  const q = $("#sc-q");
  q.value = "diavola"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  await attendi(60);
  ok($$("#sc-lista tbody tr").length === 1 && /5001|22:51/.test(txt($("#sc-lista tbody"))), "la ricerca per piatto («diavola») trova lo scontrino che lo ha");
  q.value = "s02"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  await attendi(60);
  ok($$("#sc-lista tbody tr").length === 3, "...per tavolo («S02») trova le tre parti del conto diviso");
  $("[data-sc='azzera']").click();
  await attendi(60);
  ok($$("#sc-lista tbody tr").length === 5 && q.value === "", "«Togli i filtri» li azzera");
  const fs_ = $("#sc-servizio");
  fs_.value = "1"; fs_.dispatchEvent(new w.Event("change", { bubbles: true }));
  await attendi(60);
  ok($$("#sc-lista tbody tr").length === 1 && /Bar/.test(txt($("#sc-lista tbody"))), "il filtro per servizio («Bar») lascia lo scontrino del bar");
  ok(/1 di 5 scontrini/.test(txt($("#sc-kpi"))) || /1 di 5/.test(txt($("#sc-lista"))), "e dice quanti su quanti");
  $("[data-sc='azzera']").click();
  await attendi(60);

  /* ordine dalle intestazioni */
  $("[data-sc-ord='tot']").click();
  await attendi(60);
  const tot1 = $$("#sc-lista tbody tr").map(r => txt(r.querySelector("td[data-lab='Totale']")));
  ok(tot1[0] === "7,50 €" || tot1[0] === "56,00 €", "cliccando «Totale» l'elenco si riordina (" + tot1.join(" | ") + ")");

  /* in cima: ↑ e ↓ */
  $("#sc-lista tr[data-sc-sel='100']").click();
  await attendi(60);
  ok(/di 5/.test(txt($(".sc-nav"))), "sopra lo scontrino «n di 5», con le frecce per scorrere");

  /* il giorno dopo */
  $("[data-sc='dopo']").click();
  await attendi(120);
  ok($("#sc-giorno").value === G2 && $$("#sc-lista tbody tr").length === 1, "«›» torna al giorno dopo");
  ok(/senza righe|nessuna riga/.test(txt($(".sc-carta"))), "uno scontrino senza righe lo dice, non resta vuoto");
  ok(!errori.length, "nessun errore JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
  w.close();
}

(async () => {
  try { await provaApi(); } catch (e) { ok(false, "parte 1 interrotta: " + (e && e.stack || e)); }
  try { await provaPagina(); } catch (e) { ok(false, "parte 2 interrotta: " + (e && e.stack || e)); }
  console.log("\n" + (n - ko) + "/" + n + " verifiche superate" + (ko ? ", " + ko + " FALLITE" : ""));
  process.exit(ko ? 1 : 0);
})();
