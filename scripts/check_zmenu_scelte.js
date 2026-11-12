#!/usr/bin/env node
/* MEDUZA · check_zmenu_scelte.js — la sezione «Dati ZMenu»: /api/zmenu_scelte e la pagina.
 *
 *   python scripts/seed.py && node scripts/check_zmenu_scelte.js     (PGlite in tmp/pglite)
 *
 * 1. Catalogo: ogni colonna che zmenu.js scarica e' o USATA dall'app o in un argomento, e mai in due; le colonne usate compaiono davvero in vendite.js;
 *    ogni colonna di un argomento ha la sua spiegazione.
 * 2. API su Postgres vero: 401, 403 senza permesso, schema assente = sola lettura; la risposta NON porta valori di esempio ne' nomi delle colonne
 *    sconosciute; argomenti, anagrafiche, aggregato; scelte su argomento / tabella / «_altri»; serve e nota indipendenti; voci inventate rifiutate;
 *    registro e trigger; altro locale invisibile.
 * 3. Pagina in JSDOM: menu col solo permesso, tre blocchi corti, le colonne usate non compaiono, nessun valore, clic che salva, filtri, note.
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
  const nelGruppo = new Map();
  for (const g of CAT.GRUPPI) for (const [t, c] of g.voci) { const k = t + "." + c; nelGruppo.set(k, (nelGruppo.get(k) || 0) + 1); }
  const doppie = [...nelGruppo.entries()].filter(([, v]) => v > 1).map(([k]) => k);
  ok(doppie.length === 0, "nessuna colonna sta in due argomenti" + (doppie.length ? ": " + doppie.join(", ") : ""));
  const sovrap = [];
  for (const t of Object.keys(CAT.USATE)) for (const c of CAT.USATE[t]) if (nelGruppo.has(t + "." + c)) sovrap.push(t + "." + c);
  ok(sovrap.length === 0, "...e nessuna colonna e' insieme USATA e in un argomento" + (sovrap.length ? ": " + sovrap.join(", ") : ""));
  for (const t of Object.keys(ZM.COLONNE)) {
    const note = new Set(CAT.USATE[t] || []);
    for (const g of CAT.GRUPPI) for (const [tt, c] of g.voci) if (tt === t) note.add(c);
    const senza = [...ZM.COLONNE[t]].filter(c => !note.has(c));
    ok(senza.length === 0, "ogni colonna scaricata di " + t + " e' usata o in un argomento" + (senza.length ? " — fuori da tutto: " + senza.join(", ") : ""));
  }
  const fantasma = CAT.GRUPPI.flatMap(g => g.voci.filter(([t, c]) => !ZM.COLONNE[t] || !ZM.COLONNE[t].has(c)).map(([t, c]) => g.id + ":" + t + "." + c));
  ok(fantasma.length === 0, "gli argomenti nominano solo colonne che scarichiamo davvero" + (fantasma.length ? ": " + fantasma.join(", ") : ""));
  const senzaDesc = CAT.GRUPPI.flatMap(g => g.voci.filter(([t, c]) => !(CAT.DESC[t] || {})[c]).map(([t, c]) => t + "." + c));
  ok(senzaDesc.length === 0, "ogni colonna di un argomento ha la sua spiegazione" + (senzaDesc.length ? ": " + senzaDesc.join(", ") : ""));
  ok(CAT.GRUPPI.every(g => g.nome && g.desc && g.perche && g.voci.length), "ogni argomento ha nome, spiegazione, «servirebbe a» e almeno un campo");
  /* le colonne USATE compaiono davvero nel codice che legge la cassa: se qualcuno toglie un campo da vendite.js, l'elenco non resta bugiardo */
  const vend = fs.readFileSync(path.join(ROOT, "api", "_rotte", "vendite.js"), "utf8");
  const righe = vend.split("\n").filter(l => !/^\s*(\/\*|\*|\/\/)/.test(l)).join("\n");
  const nonLette = Object.entries(CAT.USATE).flatMap(([t, cc]) => cc.filter(c => !new RegExp("\\b" + c + "\\b").test(righe)).map(c => t + "." + c));
  ok(nonLette.length === 0, "le colonne dette USATE le legge davvero api/_rotte/vendite.js" + (nonLette.length ? " — non le trovo: " + nonLette.join(", ") : ""));
  ok(P.CATALOGO.some(p => p.id === "zmenu_scelte" && p.dipende === null) && P.DEFAULT[2].zmenu_scelte === false && P.DEFAULT[3].zmenu_scelte === false && P.effettivi(1).zmenu_scelte === true,
    "il permesso «zmenu_scelte»: spento di default per LV2 e LV3, acceso per il dirigente, non dipende dai contabili");
  const s = CAT.componi({ struttura: [], scelte: [] });
  ok(s.argomenti.length === CAT.GRUPPI.length && s.anagrafiche.length === CAT.TABELLE.filter(t => !t.usata).length && s.altri.length === 0,
    "senza la struttura arrivata: argomenti e tabelle intere si elencano lo stesso, l'aggregato no (" + s.argomenti.length + " argomenti, " + s.anagrafiche.length + " tabelle)");
}

/* ------------------------------------------------------------ 2. l'API */
const STRUTTURA = [
  { tabella: "transactions", righe_n: 1200, colonne: [{ nome: "id", tipo: "int" }, { nome: "total_amount", tipo: "decimal" }, { nome: "fiscal_receipt", tipo: "bit" },
    { nome: "printer_serial", tipo: "varchar" }, { nome: "printer_model", tipo: "varchar" }, { nome: "printer_fw", tipo: "varchar" }, { nome: "sync_flag", tipo: "bit" },
    { nome: "customer_email", tipo: "varchar" }] },
  { tabella: "articles", righe_n: 300, colonne: [{ nome: "id", tipo: "int" }, { nome: "description", tipo: "varchar" }, { nome: "ean_code", tipo: "varchar" }, { nome: "ean_type", tipo: "varchar" }] },
  { tabella: "payments", righe_n: 12, colonne: [{ nome: "id", tipo: "int" }, { nome: "description", tipo: "varchar" }] },
  { tabella: "warehouse_stock", righe_n: 90, colonne: [{ nome: "id", tipo: "int" }, { nome: "qty", tipo: "decimal" }] },
];
const CAMPIONE_SEGRETO = "VALORE-SEGRETO-DEL-CLIENTE-123";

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
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { let j = null; try { j = b ? JSON.parse(b.toString()) : null; } catch (e) { j = null; } fine({ status: this.statusCode, json: j, testo: b ? b.toString() : "" }); } };
    await H(req, res);
  });
  const arg = (j, id) => j.argomenti.find(x => x.id === id);
  const ana = (j, t) => j.anagrafiche.find(x => x.tabella === t);
  const alt = (j, t) => j.altri.find(x => x.tabella === t);

  ok((await chiama("GET", undefined, { senzaCookie: true })).status === 401, "senza cookie: 401");
  ok((await chiama("PUT", {})).status === 405, "PUT: 405");

  /* schema assente: si apre, sola lettura, e lo dice */
  let r = await chiama("GET");
  ok(r.status === 200 && r.json.scelte_ok === false && r.json.struttura_ok === false && r.json.argomenti.length === CAT.GRUPPI.length, "senza le tabelle: 200, scelte_ok false (non un 502)");
  r = await chiama("POST", { tabella: "_argomento", colonna: "fiscale", serve: true });
  ok(r.status === 503 && /schema/.test(r.json.errore), "...e scrivere da' 503 che parla di schema");

  await pg.exec(fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8"));
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza'), ('altro', 'Altro')");
  for (const s of STRUTTURA) await pg.query("INSERT INTO zmenu_struttura (tenant_id, tabella, colonne, righe_n, campione) VALUES ('meduza',$1,$2::jsonb,$3,$4::jsonb)",
    [s.tabella, JSON.stringify(s.colonne), s.righe_n, JSON.stringify([{ id: 1, printer_serial: CAMPIONE_SEGRETO, ean_code: CAMPIONE_SEGRETO }])]);
  await pg.query("INSERT INTO zmenu_struttura (tenant_id, tabella, colonne, righe_n, campione) VALUES ('altro','transactions','[{\"nome\":\"x\",\"tipo\":\"int\"}]'::jsonb,1,'[]'::jsonb)");

  const vecchio = A.accesso;
  A.accesso = async (req, cfg, perm) => { const s = { sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { contabili: true, cassa: true } } }; return !perm || P.puo(s.sess, perm) ? s : { codice: 403, errore: "non autorizzato" }; };
  ok((await chiama("GET")).status === 403 && (await chiama("POST", { tabella: "_argomento", colonna: "fiscale", serve: true })).status === 403, "senza il permesso (anche con contabili e cassa): 403 in lettura e in scrittura");
  A.accesso = async () => ({ sess: { utente: "tony", livello: 2, locale: "meduza", fonte: "db", permessi: { zmenu_scelte: true } } });
  ok((await chiama("GET")).status === 200, "con «zmenu_scelte» e senza i contabili: passa");
  A.accesso = vecchio;

  r = await chiama("GET");
  const j = r.json;
  ok(r.status === 200 && j.scelte_ok === true && j.struttura_ok === true, "con lo schema: scelte attive");
  /* NESSUN VALORE: ne' il campione del plugin ne' esempi */
  ok(!r.testo.includes(CAMPIONE_SEGRETO) && !/"esempio"|"campione"/.test(r.testo), "la risposta NON porta valori di esempio ne' il campione del plugin");
  /* la lista corta: solo cio' che non usiamo */
  const nomiCampi = j.argomenti.flatMap(a => a.campi.map(c => c.tabella + "." + c.nome));
  const usate = Object.entries(CAT.USATE).flatMap(([t, cc]) => cc.map(c => t + "." + c));
  ok(usate.every(u => nomiCampi.indexOf(u) < 0) && !JSON.stringify(j.anagrafiche).includes("restaurant_halls"), "i dati che l'app USA gia' non compaiono fra le cose da decidere");
  ok(j.argomenti.length === CAT.GRUPPI.length && j.argomenti.every(a => a.campi.length > 0 && a.desc && a.perche), "gli argomenti sono " + j.argomenti.length + ", ognuno con spiegazione e campi");
  ok(j.usati === Object.values(CAT.USATE).reduce((a, l) => a + l.length, 0), "...e dice quanti dati usiamo gia' (" + j.usati + ")");
  /* le anagrafiche non usate */
  ok(["restaurant_tables", "groups", "production_centers", "payments"].every(t => !!ana(j, t)) && !ana(j, "operators"), "le tabelle intere scaricate e non usate sono 4 (tavoli, gruppi, reparti, pagamenti); gli operatori, che usiamo, no");
  ok(ana(j, "payments").righe_n === 12 && ana(j, "payments").in_struttura === true && ana(j, "groups").in_struttura === false, "...con le righe che hanno in cassa, e dicono se la struttura non e' ancora arrivata");
  /* l'aggregato: quanti dati NON conosciamo, per famiglia, mai per nome */
  const at = alt(j, "transactions");
  ok(at && at.n === 5 && at.totale === 8, "transactions: 5 dati non conosciuti su 8 (id e total_amount li usiamo, fiscal_receipt e' in un argomento)");
  ok(at.famiglie.some(f => f.f === "printer" && f.n === 3) && at.famiglie.some(f => f.f === "dati riservati" && f.n === 1) && at.famiglie.some(f => f.f === "sync" && f.n === 1),
    "...raggruppati per famiglia di nome: printer (3), sync (1), dati riservati (1: l'e-mail del cliente)");
  ok(!JSON.stringify(j.altri).includes("printer_serial") && !JSON.stringify(j.altri).includes("customer_email") && !JSON.stringify(j.altri).includes("ean_code"),
    "...e i NOMI delle colonne sconosciute non escono dal server");
  ok(alt(j, "articles") && alt(j, "articles").n === 2 && !alt(j, "payments") && !alt(j, "warehouse_stock"), "articles: 2 dati sconosciuti (ean); payments non ha niente di sconosciuto; una tabella che non scarichiamo non compare");
  ok(!JSON.stringify(j).includes("warehouse_stock"), "le altre tabelle del database di ZMenu NON compaiono");
  ok(!alt(j, "transactions").scelta && !(await pg.query("SELECT 1 FROM zmenu_scelta")).rows.length, "all'inizio nessuna scelta");
  /* l'altro locale */
  ok(alt(j, "transactions").totale === 8, "la struttura di un altro locale non si mescola (stesso nome di tabella, 8 colonne)");

  /* scelte */
  r = await chiama("POST", { tabella: "_argomento", colonna: "fiscale", serve: true });
  ok(r.status === 200 && arg(r.json, "fiscale").scelta.serve === true && arg(r.json, "fiscale").scelta.chi === "meduza", "«Serve» su un argomento: salvato, con chi l'ha fatto");
  r = await chiama("POST", { tabella: "_argomento", colonna: "fiscale", nota: "  per i conti non fiscali   " });
  ok(arg(r.json, "fiscale").scelta.serve === true && arg(r.json, "fiscale").scelta.nota === "per i conti non fiscali", "la nota si aggiunge e NON toglie la spunta (ripulita dagli spazi)");
  r = await chiama("POST", { tabella: "_argomento", colonna: "fiscale", serve: false });
  ok(arg(r.json, "fiscale").scelta.serve === false && arg(r.json, "fiscale").scelta.nota === "per i conti non fiscali", "cambiare la spunta NON cancella la nota");
  r = await chiama("POST", { tabella: "payments", serve: true });
  ok(r.status === 200 && ana(r.json, "payments").scelta.serve === true, "«Serve» su una tabella intera (pagamenti)");
  r = await chiama("POST", { tabella: "transactions", colonna: "_altri", serve: true, nota: "manca il numero della stampante fiscale" });
  ok(r.status === 200 && alt(r.json, "transactions").scelta.serve === true && /stampante/.test(alt(r.json, "transactions").scelta.nota), "«Serve» sui dati sconosciuti di una tabella, con la nota di cosa manca");
  const prima = (await pg.query("SELECT count(*)::int AS c FROM audit WHERE entita='zmenu_scelta'")).rows[0].c;
  await chiama("POST", { tabella: "_argomento", colonna: "fiscale", serve: false });
  ok((await pg.query("SELECT count(*)::int AS c FROM audit WHERE entita='zmenu_scelta'")).rows[0].c === prima, "la stessa scelta ripetuta non scrive niente nel registro");
  r = await chiama("POST", { tabella: "_argomento", colonna: "fiscale", serve: null, nota: "" });
  ok(arg(r.json, "fiscale").scelta === null, "senza spunta e senza nota la riga sparisce");

  /* input sbagliati */
  ok((await chiama("POST", { tabella: "_argomento", colonna: "inventato", serve: true })).status === 404, "un argomento che non c'e': 404");
  ok((await chiama("POST", { tabella: "transactions", colonna: "id", serve: true })).status === 404, "una colonna singola: 404 (si sceglie per argomento)");
  ok((await chiama("POST", { tabella: "warehouse_stock", serve: true })).status === 404, "una tabella che la pagina non mostra: 404");
  ok((await chiama("POST", { tabella: "operators", serve: true })).status === 404, "una tabella che gia' usiamo: 404");
  ok((await chiama("POST", { tabella: "t; DROP TABLE x", serve: true })).status === 400, "nome con caratteri strani: 400");
  ok((await chiama("POST", { tabella: "_argomento", colonna: "fiscale" })).status === 400, "né serve né nota: 400");
  ok((await chiama("POST", { tabella: "_argomento", colonna: "fiscale", serve: "si" })).status === 400, "serve non booleano: 400");
  ok((await chiama("POST", { tabella: "_argomento", colonna: "fiscale", nota: "x".repeat(401) })).status === 400, "nota di 401 caratteri: 400");
  ok((await chiama("POST", { tabella: "_argomento", colonna: "fiscale", nota: "a\u0007b" })).status === 400, "nota con caratteri di controllo: 400");
  ok((await chiama("POST", "{rotto")).status === 400 && (await chiama("POST", {}, { ct: "text/plain" })).status === 415, "JSON rotto 400, Content-Type sbagliato 415");

  /* registro e ripristino */
  const reg = (await pg.query("SELECT azione, etichetta, chi FROM audit WHERE entita='zmenu_scelta' ORDER BY id")).rows;
  ok(reg.length > 0 && reg.every(x => x.chi === "meduza") && reg.some(x => x.etichetta === "_argomento.fiscale" && x.azione === "crea"), "ogni scelta lascia la sua riga nel registro (" + reg.length + ")");
  ok((await pg.query("SELECT count(*)::int AS c FROM pg_trigger WHERE tgname='zz_mdz_istantanea' AND tgrelid='zmenu_scelta'::regclass")).rows[0].c === 1, "zmenu_scelta ha il trigger del ripristino");
  await pg.query("INSERT INTO zmenu_scelta (tenant_id, tabella, colonna, serve) VALUES ('altro','_argomento','fiscale',true)");
  r = await chiama("GET");
  ok(arg(r.json, "fiscale").scelta === null, "la scelta di un altro locale non si vede");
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
  const struttura = STRUTTURA.map(s => ({ tabella: s.tabella, colonne: s.colonne, righe_n: s.righe_n }));
  const posts = [];
  const stato = () => CAT.componi({ struttura, scelte: [...scelte.values()] });
  const rispondi = (opt, risp) => {
    if ((opt.method || "GET") === "GET") return risp(200, stato());
    const c = JSON.parse(opt.body); posts.push(c);
    const k = c.tabella + "|" + (c.colonna || "");
    const cur = scelte.get(k) || { tabella: c.tabella, colonna: c.colonna || "", serve: null, nota: null };
    scelte.set(k, Object.assign({}, cur, { chi: "tony", quando: "2026-11-12T10:00:00Z" }, "serve" in c ? { serve: c.serve } : {}, "nota" in c ? { nota: c.nota || null } : {}));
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
  ok(!!D.querySelector("#zm-root"), "la pagina si apre");
  const righe = () => [...D.querySelectorAll("#zm-corpo .zm-r")];
  const nRighe = CAT.GRUPPI.length + CAT.TABELLE.filter(t => !t.usata).length + 2;       // argomenti + tabelle intere + (transactions, articles) con dati sconosciuti
  ok(righe().length === nRighe, "la lista e' CORTA: " + righe().length + " voci in tutto (" + CAT.GRUPPI.length + " argomenti, " + CAT.TABELLE.filter(t => !t.usata).length + " tabelle intere, 2 aggregati) invece di centinaia");
  ok(D.querySelectorAll("#zm-corpo .sh").length === 3, "tre blocchi: quello che scarichiamo e non usiamo / tabelle intere / quello che la cassa ha e non scarichiamo");
  const corpo = txt(D.querySelector("#zm-corpo"));
  ok(!/Nessuna spiegazione|dillo tu nella nota/.test(corpo), "nessun dato «senza spiegazione»");
  ok(!/Esempio:/.test(corpo) && !corpo.includes(CAMPIONE_SEGRETO), "nessun valore di esempio");
  ok(!/\b708\b|Altre tabelle di ZMenu/.test(corpo) && !/warehouse_stock/.test(corpo), "le «altre tabelle di ZMenu» non compaiono");
  /* lo stesso nome puo' stare in due tabelle (operator_id nello scontrino, usato; nella riga, no): si confronta (tabella, colonna), non il solo nome */
  const mostrati = new Set(CAT.GRUPPI.flatMap(g => g.voci.map(v => v[0] + "." + v[1])));
  ok(Object.entries(CAT.USATE).every(([t, cc]) => cc.every(c => !mostrati.has(t + "." + c))), "i dati che l'app usa gia' non compaiono (controllo per tabella e colonna)");
  ok(/Per famiglia di nome/.test(corpo) && /printer \(3\)/.test(corpo) && !/printer_serial/.test(corpo), "i dati sconosciuti si vedono solo per famiglia («printer (3)»), mai per nome");
  ok(/Già in uso e quindi non elencati/.test(corpo), "in fondo dice quanti dati usiamo gia'");
  const tot = () => [...D.querySelectorAll(".zm-k b")].map(b => +b.textContent);
  ok(tot()[0] === 0 && tot()[1] === 0 && tot()[2] === nRighe, "all'inizio niente e' deciso: " + tot()[2] + " da decidere");

  const prima = righe()[0];
  ok(prima.querySelectorAll(".zm-b").length === 3 && ["Serve", "Non serve", "Da decidere"].every(l => [...prima.querySelectorAll(".zm-b")].some(b => txt(b) === l)), "ogni voce ha tre pulsanti a parole: Serve / Non serve / Da decidere");
  prima.querySelector("details.zm-det summary").click();
  ok(prima.querySelectorAll(".zm-campi li").length > 0, "un argomento si apre sui campi che lo compongono");
  prima.querySelector(".zm-b.ok").click();
  await attendi(60);
  ok(posts.length === 1 && posts[0].tabella === "_argomento" && posts[0].serve === true, "un clic su «Serve» salva subito, per argomento");
  ok(righe()[0].classList.contains("st-serve") && righe()[0].querySelector(".zm-b.ok").getAttribute("aria-pressed") === "true", "...e il pulsante si accende dalla risposta del server");
  ok(tot()[0] === 1 && tot()[2] === nRighe - 1, "i conteggi in alto si aggiornano");
  righe()[1].querySelector(".zm-b.no").click();
  await attendi(60);
  D.querySelector("[data-zm='filtro'][data-v='serve']").click();
  ok(righe().length === 1, "filtro «Servono»: 1 voce");
  D.querySelector("[data-zm='filtro'][data-v='non-serve']").click();
  ok(righe().length === 1, "filtro «Non servono»: 1 voce");
  D.querySelector("[data-zm='filtro'][data-v='tutti']").click();
  ok(righe().length === nRighe, "«Tutte»: tornano tutte");
  const ta = D.querySelector("textarea[data-zm-nota]");
  ta.value = "serve solo per i conti non fiscali";
  ta.parentNode.querySelector("[data-zm='nota']").click();
  await attendi(60);
  const ultimo = posts[posts.length - 1];
  ok(ultimo.nota === "serve solo per i conti non fiscali" && !("serve" in ultimo), "la nota si salva da sola, senza toccare la spunta");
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
