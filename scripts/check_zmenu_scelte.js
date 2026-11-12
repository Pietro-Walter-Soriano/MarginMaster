#!/usr/bin/env node
/* MEDUZA · check_zmenu_scelte.js — la sezione «Dati ZMenu»: /api/zmenu_scelte e la pagina.
 *
 *   python scripts/seed.py && node scripts/check_zmenu_scelte.js     (PGlite in tmp/pglite)
 *
 * 1. Catalogo: ogni colonna che zmenu.js scarica ha la sua spiegazione in italiano (una sola fonte per l'elenco, il testo sta nel catalogo).
 * 2. API su Postgres vero: 401 senza cookie, 403 senza il permesso, schema assente = sola lettura, struttura arrivata dal plugin (colonne,
 *    esempi, colonne riservate senza esempio, tabelle non scaricate senza esempio), scelta su colonna e su tabella, «serve» e nota indipendenti,
 *    «tutte», voci inventate rifiutate, registro (audit) con chi/cosa, altro locale invisibile.
 * 3. Pagina in JSDOM: voce nel menu solo col permesso, conteggi, tre pulsanti, clic = salvataggio e ridisegno dalla risposta, filtri, ricerca.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));

const CAT = require(path.join(ROOT, "api", "_lib", "zmenu_catalogo.js"));
const ZM = require(path.join(ROOT, "api", "_rotte", "zmenu.js"));
const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));

/* ------------------------------------------------------------ 1. catalogo */
function provaCatalogo() {
  for (const t of Object.keys(ZM.COLONNE)) {
    const senza = [...ZM.COLONNE[t]].filter(c => !(CAT.DESC[t] || {})[c]);
    ok(senza.length === 0, "ogni colonna scaricata di " + t + " ha la sua spiegazione" + (senza.length ? " — mancano: " + senza.join(", ") : ""));
  }
  const extra = Object.keys(CAT.DESC).flatMap(t => Object.keys(CAT.DESC[t]).filter(c => !ZM.COLONNE[t] || !ZM.COLONNE[t].has(c)).map(c => t + "." + c));
  ok(extra.length === 0, "...e nessuna spiegazione per colonne che non scarichiamo più" + (extra.length ? ": " + extra.join(", ") : ""));
  ok(P.CATALOGO.some(p => p.id === "zmenu_scelte" && p.dipende === null) && P.DEFAULT[2].zmenu_scelte === false && P.DEFAULT[3].zmenu_scelte === false && P.effettivi(1).zmenu_scelte === true,
    "il permesso «zmenu_scelte»: spento di default per LV2 e LV3, acceso per il dirigente, non dipende dai contabili");
  const s = CAT.componi({ struttura: [], scelte: [], colonneScaricate: ZM.COLONNE });
  ok(s.tabelle.length === CAT.TABELLE.length && s.tabelle.every(t => t.scaricata), "senza la struttura arrivata: le " + CAT.TABELLE.length + " tabelle scaricate si elencano lo stesso");
  const tr = s.tabelle.find(t => t.tabella === "transactions");
  ok(tr.colonne.length === ZM.COLONNE.transactions.size && tr.colonne.every(c => c.scaricata && c.desc), "...con tutte le colonne di transactions, spiegate");
}

/* ------------------------------------------------------------ 2. l'API */
const STRUTTURA = [
  { tabella: "transactions", colonne: [{ nome: "id", tipo: "int" }, { nome: "total_amount", tipo: "decimal" }, { nome: "trans_date", tipo: "datetime" }, { nome: "printer_serial", tipo: "varchar" }, { nome: "fiscal_receipt", tipo: "bit" }],
    righe_n: 1200, campione: [{ id: 5, total_amount: 56.5, trans_date: "2026-10-24T22:51:08", printer_serial: "XYZ-1", fiscal_receipt: "***" }] },
  { tabella: "operators", colonne: [{ nome: "id", tipo: "int" }, { nome: "description", tipo: "varchar" }, { nome: "surname", tipo: "varchar" }, { nome: "email", tipo: "varchar" }],
    righe_n: 4, campione: [{ id: 7, description: "ALBERTO", surname: "***", email: "***" }] },
  { tabella: "warehouse_stock", colonne: [{ nome: "id", tipo: "int" }, { nome: "qty", tipo: "decimal" }], righe_n: 90, campione: [{ id: 1, qty: 12 }] },
];

async function provaApi() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto 2: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); return; }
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
  const CFG = A.config(process.env);
  const COOKIE = A.COOKIE + "=" + A.cookieEnv(CFG);
  const H = require(path.join(ROOT, "api", "_rotte", "zmenu_scelte.js"));
  const chiama = (metodo, corpo, opz) => new Promise(async fine => {
    opz = opz || {};
    const req = { method: metodo, url: "/api/zmenu_scelte", headers: { cookie: opz.senzaCookie ? "" : COOKIE, "content-type": opz.ct || "application/json" },
      body: corpo === undefined ? undefined : (typeof corpo === "string" ? corpo : JSON.stringify(corpo)) };
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { let j = null; try { j = b ? JSON.parse(b.toString()) : null; } catch (e) { j = null; } fine({ status: this.statusCode, json: j }); } };
    await H(req, res);
  });
  const tab = (j, t) => j.tabelle.find(x => x.tabella === t);
  const col = (j, t, c) => tab(j, t).colonne.find(x => x.nome === c);

  ok((await chiama("GET", undefined, { senzaCookie: true })).status === 401, "senza cookie: 401");
  ok((await chiama("PUT", {})).status === 405, "PUT: 405");

  /* schema assente: si apre, sola lettura, e lo dice */
  let r = await chiama("GET");
  ok(r.status === 200 && r.json.scelte_ok === false && r.json.struttura_ok === false && r.json.tabelle.length === CAT.TABELLE.length, "senza le tabelle: 200, scelte_ok false (non un 502)");
  r = await chiama("POST", { tabella: "transactions", colonna: "id", serve: true });
  ok(r.status === 503 && /schema/.test(r.json.errore), "...e scrivere dà 503 che parla di schema");

  await pg.exec(fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8"));
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza'), ('altro', 'Altro')");
  for (const s of STRUTTURA) await pg.query("INSERT INTO zmenu_struttura (tenant_id, tabella, colonne, righe_n, campione) VALUES ('meduza',$1,$2::jsonb,$3,$4::jsonb)", [s.tabella, JSON.stringify(s.colonne), s.righe_n, JSON.stringify(s.campione)]);
  await pg.query("INSERT INTO zmenu_struttura (tenant_id, tabella, colonne, righe_n, campione) VALUES ('altro','tabella_di_altri','[{\"nome\":\"x\",\"tipo\":\"int\"}]'::jsonb,1,'[]'::jsonb)");

  const vecchio = A.accesso;
  A.accesso = async (req, cfg, perm) => { const s = { sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { contabili: true, cassa: true } } }; return !perm || P.puo(s.sess, perm) ? s : { codice: 403, errore: "non autorizzato" }; };
  ok((await chiama("GET")).status === 403 && (await chiama("POST", { tabella: "transactions", serve: true })).status === 403, "senza il permesso (anche con contabili e cassa): 403 in lettura e in scrittura");
  A.accesso = async () => ({ sess: { utente: "tony", livello: 2, locale: "meduza", fonte: "db", permessi: { zmenu_scelte: true } } });
  ok((await chiama("GET")).status === 200, "con «zmenu_scelte» e senza i contabili: passa");
  A.accesso = vecchio;

  r = await chiama("GET");
  const j = r.json;
  ok(r.status === 200 && j.scelte_ok === true && j.struttura_ok === true, "con lo schema: scelte attive");
  const tr = tab(j, "transactions");
  ok(tr.righe_n === 1200 && tr.in_struttura && tr.scaricata, "transactions: 1200 righe, scaricata");
  ok(col(j, "transactions", "total_amount").scaricata && col(j, "transactions", "total_amount").esempio === "56.5" && col(j, "transactions", "total_amount").tipo === "decimal" && col(j, "transactions", "total_amount").desc,
    "total_amount: scaricata, con tipo, spiegazione ed esempio vero (56.5)");
  const ps = col(j, "transactions", "printer_serial");
  ok(ps && ps.scaricata === false && ps.esempio === "XYZ-1", "printer_serial: esiste in cassa ma OGGI non la scarichiamo (e la pagina lo dice), con il suo esempio");
  ok(col(j, "transactions", "fiscal_receipt").riservata === true && col(j, "transactions", "fiscal_receipt").esempio === null, "una colonna dal nome riservato: segnata «riservata» e senza esempio");
  const op = tab(j, "operators");
  ok(col(j, "operators", "surname").riservata && col(j, "operators", "surname").esempio === null && col(j, "operators", "description").esempio === "ALBERTO", "operators (tabella intera): il cognome è riservato e senza esempio, il nome si vede");
  const ws = tab(j, "warehouse_stock");
  ok(ws && ws.scaricata === false && ws.colonne.length === 2 && ws.colonne.every(c => c.esempio === null && !c.scaricata), "una tabella che non scarichiamo compare, con i nomi delle colonne e SENZA esempi");
  ok(!tab(j, "tabella_di_altri"), "la struttura di un altro locale non si vede");
  ok(tab(j, "articles").in_struttura === false && tab(j, "articles").colonne.length > 0, "una tabella non ancora arrivata dal plugin: si elenca lo stesso e lo dice (in_struttura false)");

  /* scelte */
  r = await chiama("POST", { tabella: "transactions", colonna: "total_amount", serve: true });
  ok(r.status === 200 && col(r.json, "transactions", "total_amount").scelta.serve === true && col(r.json, "transactions", "total_amount").scelta.chi === "meduza", "«Serve» su una colonna: salvato, con chi l'ha fatto");
  r = await chiama("POST", { tabella: "transactions", colonna: "total_amount", nota: "  il totale   con IVA  " });
  const sc = col(r.json, "transactions", "total_amount").scelta;
  ok(r.status === 200 && sc.serve === true && sc.nota === "il totale con IVA", "la nota si aggiunge e NON toglie la spunta (nota ripulita dagli spazi)");
  r = await chiama("POST", { tabella: "transactions", colonna: "total_amount", serve: false });
  ok(col(r.json, "transactions", "total_amount").scelta.serve === false && col(r.json, "transactions", "total_amount").scelta.nota === "il totale con IVA", "cambiare la spunta NON cancella la nota");
  r = await chiama("POST", { tabella: "transactions", colonna: "printer_serial", serve: true });
  ok(r.status === 200 && col(r.json, "transactions", "printer_serial").scelta.serve === true, "«Serve» su un dato che oggi non scarichiamo: ammesso (è la richiesta di aggiungerlo)");
  r = await chiama("POST", { tabella: "warehouse_stock", serve: true, nota: "il magazzino della cassa" });
  ok(r.status === 200 && tab(r.json, "warehouse_stock").scelta.serve === true, "«Serve» su un'intera tabella che non scarichiamo");

  const prima = (await pg.query("SELECT count(*)::int AS c FROM audit WHERE entita='zmenu_scelta'")).rows[0].c;
  await chiama("POST", { tabella: "transactions", colonna: "total_amount", serve: false });
  ok((await pg.query("SELECT count(*)::int AS c FROM audit WHERE entita='zmenu_scelta'")).rows[0].c === prima, "la stessa scelta ripetuta non scrive niente nel registro");

  r = await chiama("POST", { tabella: "transactions", tutte: true, serve: false });
  ok(r.status === 200 && ZM.COLONNE.transactions.size === tab(r.json, "transactions").colonne.filter(c => c.scaricata && c.scelta && c.scelta.serve === false).length, "«Segna tutto Non serve»: tutte le colonne scaricate di transactions");
  ok(col(r.json, "transactions", "printer_serial").scelta.serve === true, "...ma i dati che non scarichiamo restano come li aveva scelti la persona");
  ok(col(r.json, "transactions", "total_amount").scelta.nota === "il totale con IVA", "...e le note restano");
  r = await chiama("POST", { tabella: "transactions", tutte: true, serve: null });
  ok(col(r.json, "transactions", "id").scelta === null && col(r.json, "transactions", "total_amount").scelta && col(r.json, "transactions", "total_amount").scelta.serve === null,
    "«Azzera»: le colonne senza nota tornano senza riga; quella con la nota resta, da decidere");
  r = await chiama("POST", { tabella: "transactions", colonna: "total_amount", nota: "" });
  ok(col(r.json, "transactions", "total_amount").scelta === null, "senza spunta e senza nota la riga sparisce");

  /* input sbagliati */
  ok((await chiama("POST", { tabella: "transactions", colonna: "inventata", serve: true })).status === 404, "una colonna che non c'è: 404");
  ok((await chiama("POST", { tabella: "tabella_di_altri", serve: true })).status === 404, "una tabella di un altro locale: 404");
  ok((await chiama("POST", { tabella: "t; DROP TABLE x", serve: true })).status === 400, "nome con caratteri strani: 400");
  ok((await chiama("POST", { tabella: "transactions", colonna: "id" })).status === 400, "né serve né nota: 400");
  ok((await chiama("POST", { tabella: "transactions", colonna: "id", serve: "si" })).status === 400, "serve non booleano: 400");
  ok((await chiama("POST", { tabella: "transactions", colonna: "id", nota: "x".repeat(401) })).status === 400, "nota di 401 caratteri: 400");
  ok((await chiama("POST", { tabella: "transactions", colonna: "id", nota: "a\u0007b" })).status === 400, "nota con caratteri di controllo: 400");
  ok((await chiama("POST", { tabella: "warehouse_stock", tutte: true, serve: true })).status === 404, "«tutte» su una tabella che non scarichiamo: 404 (si sceglie la tabella o una colonna alla volta)");
  ok((await chiama("POST", { tabella: "transactions", colonna: "id", tutte: true, serve: true })).status === 400, "«tutte» con una colonna: 400");
  ok((await chiama("POST", "{rotto")).status === 400 && (await chiama("POST", {}, { ct: "text/plain" })).status === 415, "JSON rotto 400, Content-Type sbagliato 415");

  /* registro e ripristino */
  const reg = (await pg.query("SELECT azione, etichetta, campi, chi FROM audit WHERE entita='zmenu_scelta' ORDER BY id")).rows;
  ok(reg.length > 0 && reg.every(x => x.chi === "meduza") && reg.some(x => x.etichetta === "transactions.total_amount" && x.azione === "crea"), "ogni scelta lascia la sua riga nel registro (" + reg.length + "), con la voce in chiaro");
  ok((await pg.query("SELECT count(*)::int AS c FROM pg_trigger WHERE tgname='zz_mdz_istantanea' AND tgrelid='zmenu_scelta'::regclass")).rows[0].c === 1, "zmenu_scelta ha il trigger del ripristino");
  ok((await pg.query("SELECT count(*)::int AS c FROM audit_istantanea WHERE tabella='zmenu_scelta'")).rows[0].c > 0, "...e le copie prima/dopo si scrivono");
  await pg.query("INSERT INTO zmenu_scelta (tenant_id, tabella, colonna, serve) VALUES ('altro','transactions','id',true)");
  r = await chiama("GET");
  ok(col(r.json, "transactions", "id").scelta === null, "la scelta di un altro locale non si vede");
}

/* ------------------------------------------------------------ 3. la pagina */
const fileHtml = path.join(ROOT, "dist", "meduza-cruscotto.html");
function costruisci(permessi, rispondi) {
  const vc = new VirtualConsole();
  const errori = [];
  vc.on("jsdomError", e => errori.push(e.message));
  const html = fs.readFileSync(fileHtml, "utf8");
  const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      w.scrollTo = noop;
      w.matchMedia = w.matchMedia || (() => ({ matches: false, addEventListener: noop, removeEventListener: noop }));
      w.confirm = () => true; w.alert = noop;
      w.CLASSI_MAN_DB = []; w.CLASSI_MAN_OK = true;
      w.MEDUZA_SESSIONE = { utente: "tony", livello: 2, locale: "meduza", locali: ["meduza"], nascoste: [], permessi: Object.assign({ contabili: true, totali_categorie: true }, permessi) };
      const risp = (status, j) => Promise.resolve({ ok: status < 400, status, json: async () => j });
      w.fetch = (url, opt) => (/\/api\/zmenu_scelte/.test(url) ? rispondi(opt || {}, risp) : risp(404, { errore: "non in prova" }));
    } });
  return { dom, w: dom.window, errori };
}
const carico = x => new Promise(f => x.w.addEventListener("load", () => f(x)));

async function provaPagina() {
  if (!fs.existsSync(fileHtml)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  /* un server finto che usa lo STESSO catalogo del vero: stesso formato di risposta, e ricorda le scelte */
  const scelte = new Map();
  const struttura = STRUTTURA.slice(0, 2).map(s => Object.assign({}, s));
  const posts = [];
  const stato = () => CAT.componi({ struttura, scelte: [...scelte.values()], colonneScaricate: ZM.COLONNE });
  const rispondi = (opt, risp) => {
    if ((opt.method || "GET") === "GET") return risp(200, stato());
    const c = JSON.parse(opt.body); posts.push(c);
    if (c.tutte) { const t = stato().tabelle.find(x => x.tabella === c.tabella); for (const k of t.colonne.filter(x => x.scaricata)) scelte.set(c.tabella + "|" + k.nome, { tabella: c.tabella, colonna: k.nome, serve: c.serve, nota: null, chi: "tony", quando: "2026-11-12T10:00:00Z" }); }
    else scelte.set(c.tabella + "|" + (c.colonna || ""), { tabella: c.tabella, colonna: c.colonna || "", serve: "serve" in c ? c.serve : null, nota: c.nota || null, chi: "tony", quando: "2026-11-12T10:00:00Z" });
    return risp(200, Object.assign({ ok: true }, stato()));
  };
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";

  let X = await carico(costruisci({ zmenu_scelte: false }, rispondi));
  ok(!X.w.document.querySelector("#nav button[data-t='zmenu']"), "senza il permesso la voce «Dati ZMenu» non è nel menu");
  X.w.close();

  X = await carico(costruisci({ zmenu_scelte: true }, rispondi));
  const { w, errori } = X, D = w.document;
  const voce = D.querySelector("#nav button[data-t='zmenu']");
  ok(!!voce && /Dati ZMenu/.test(txt(voce)), "col permesso la voce «Dati ZMenu» c'è nel menu");
  voce.click();
  await attendi(150);
  ok(!!D.querySelector("#zm-root") && D.querySelectorAll(".zm-tab").length >= CAT.TABELLE.length, "la pagina si apre con una scheda per ogni tabella (" + D.querySelectorAll(".zm-tab").length + ")");
  ok(/Come si usa/.test(txt(D.querySelector(".zm-intro"))) && /Serve/.test(txt(D.querySelector(".zm-intro"))), "in cima, in parole semplici, come si usa");
  const tot = () => [...D.querySelectorAll(".zm-k b")].map(b => +b.textContent);
  const totAtteso = Object.values(ZM.COLONNE).reduce((a, s) => a + s.size, 0) + 4 + 3;     // + le colonne scaricate di operators (4 in prova) ... vedi sotto
  const t0 = tot();
  ok(t0[0] === 0 && t0[1] === 0 && t0[2] === t0[3] && t0[3] > 100, "all'inizio niente è deciso: " + t0[2] + " dati da decidere su " + t0[3]);

  const tabTr = D.querySelector("details[data-zm-tab='transactions']");
  tabTr.open = true; tabTr.dispatchEvent(new w.Event("toggle"));
  const riga = D.querySelector(".zm-tab[data-zm-tab='transactions'] .zm-r[data-st]");
  ok(!!riga && riga.querySelectorAll(".zm-b").length === 3 && ["Serve", "Non serve", "Da decidere"].every(l => [...riga.querySelectorAll(".zm-b")].some(b => txt(b) === l)), "ogni dato ha tre pulsanti a parole: Serve / Non serve / Da decidere");
  ok(/Esempio:/.test(txt(D.querySelector(".zm-tab[data-zm-tab='transactions']"))), "ogni dato che ha un esempio lo mostra");
  const nome = txt(riga.querySelector(".zm-nm .mono"));
  riga.querySelector(".zm-b.ok").click();
  await attendi(60);
  ok(posts.length === 1 && posts[0].serve === true && posts[0].colonna === nome, "un clic su «Serve» salva subito (" + nome + ")");
  const dopo = D.querySelector(".zm-tab[data-zm-tab='transactions'] .zm-r[data-st]");
  ok(dopo.classList.contains("st-serve") && dopo.querySelector(".zm-b.ok").classList.contains("on") && dopo.querySelector(".zm-b.ok").getAttribute("aria-pressed") === "true", "...e il pulsante si accende dalla risposta del server");
  ok(D.querySelector("details[data-zm-tab='transactions']").open, "...la tabella resta aperta dopo il salvataggio");
  ok(tot()[0] === 1 && tot()[2] === t0[2] - 1, "i conteggi in alto si aggiornano (1 serve)");

  D.querySelector(".zm-tab[data-zm-tab='transactions'] [data-zm='tutte'][data-v='non-serve']").click();
  await attendi(60);
  ok(posts[1].tutte === true && tot()[1] === ZM.COLONNE.transactions.size, "«Segna tutto Non serve» su una tabella: " + tot()[1] + " non servono");

  /* filtri e ricerca */
  D.querySelector("[data-zm='filtro'][data-v='serve']").click();
  ok(D.querySelectorAll(".zm-r").length === 0, "filtro «Servono» dopo aver segnato tutto «Non serve»: niente da mostrare");
  D.querySelector("[data-zm='filtro'][data-v='non-serve']").click();
  ok(D.querySelectorAll(".zm-r").length === ZM.COLONNE.transactions.size, "filtro «Non servono»: solo quelle di transactions");
  D.querySelector("[data-zm='filtro'][data-v='tutti']").click();
  const qb = D.getElementById("zm-q"); qb.value = "coperti"; qb.dispatchEvent(new w.Event("input", { bubbles: true }));
  const nomi = [...D.querySelectorAll(".zm-r .zm-nm .mono")].map(txt);
  ok(nomi.includes("guests_num") && nomi.length < 6, "ricerca «coperti» (in italiano, dalla spiegazione): trova guests_num (" + nomi.join(", ") + ")");

  /* le note */
  qb.value = ""; qb.dispatchEvent(new w.Event("input", { bubbles: true }));
  const ta = D.querySelector(".zm-tab[data-zm-tab='transactions'] textarea[data-zm-nota]");
  ta.value = "serve per i coperti";
  ta.parentNode.querySelector("[data-zm='nota']").click();
  await attendi(60);
  ok(posts[2].nota === "serve per i coperti" && !("serve" in posts[2]), "la nota si salva da sola, senza toccare la spunta");

  ok(errori.length === 0, "nessun errore JavaScript" + (errori.length ? ": " + errori[0] : ""));
  X.w.close();
}

(async () => {
  provaCatalogo();
  await provaApi();
  await provaPagina();
  console.log("\n" + (n - ko) + "/" + n + " ok" + (ko ? ", " + ko + " FALLITI" : ""));
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
