#!/usr/bin/env node
/* MEDUZA · check_note_articoli.js — le note sugli articoli (D-246): flag 🚩 dalla scheda, pagina «Note articoli» con commenti e ricerca.
 *
 *   python scripts/seed.py && node scripts/check_note_articoli.js     (PGlite in tmp/pglite per la parte API; senza, si salta e lo dice)
 *
 * 1. L'API su Postgres vero: permessi (leggere = contabili, scrivere = promemoria), una nota per articolo, commenti, risolta/riapri, validazione,
 *    registro e ripristino, altro locale invisibile, schema assente = sola lettura.
 * 2. La PAGINA in JSDOM: nel menu, elenco, ricerca per articolo, commento, risolta, flag dalla scheda dell'articolo.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));
const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));

async function provaApi() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto la parte API: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); return; }
  const { PGlite } = require(dirPg);
  const pg = new PGlite();
  const q = async (t, p) => { const r = await pg.query(t, p || []); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove";
  process.env.MEDUZA_TENANT = "meduza";
  const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
  process.env.MEDUZA_USER = "meduza"; process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove"); process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const sql = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(sql); await pg.exec(sql);
  ok(true, "schema.sql applicato due volte senza errori");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza','Meduza'),('tuka','Tuka')");
  for (const t of ["nota_articolo", "nota_articolo_commento"]) {
    const tr = await q("SELECT count(*)::int c FROM pg_trigger WHERE tgname='zz_mdz_istantanea' AND tgrelid = to_regclass($1)", [t]);
    ok(tr.rows[0].c === 1, t + " ha il trigger del ripristino");
  }
  const API = require(path.join(ROOT, "api", "_rotte", "note_articoli.js"));
  const AU = require(path.join(ROOT, "api", "_rotte", "audit.js"));
  let SESS = { utente: "walter", livello: 1, locale: "meduza", fonte: "db", permessi: P.tutti() };
  A.accesso = async (req, cfg, perm) => (perm && !P.puo(SESS, perm) ? { codice: 403, errore: "non autorizzato: il tuo livello non ha questo permesso" } : { sess: SESS });
  const chiama = (fn, metodo, corpo, loc) => new Promise(f => {
    const prima = SESS;
    SESS = Object.assign({}, SESS, { locale: loc || SESS.locale });
    const req = { method: metodo, url: "/api/x", headers: corpo !== undefined ? { "content-type": "application/json" } : {}, body: corpo === undefined ? undefined : JSON.stringify(corpo) };
    const res = { statusCode: 200, setHeader() {}, end(x) { let j = null; try { j = JSON.parse(x || "null"); } catch (e) { /* vuoto */ } SESS = prima; f({ s: this.statusCode, j }); } };
    fn(req, res).catch(e => { SESS = prima; f({ s: 599, j: { errore: String(e) } }); });
  });
  const GET = loc => chiama(API, "GET", undefined, loc), POST = (c, loc) => chiama(API, "POST", c, loc);

  let r = await GET();
  ok(r.s === 200 && r.j.schema_ok === true && r.j.note.length === 0 && r.j.puo_scrivere === true, "GET a vuoto: schema ok, nessuna nota");
  r = await POST({ azione: "segnala", prodotto: "Polpo", fornitore: "Pescheria Rossi", unita: "KG", testo: "Prezzo troppo alto" });
  ok(r.s === 200 && r.j.note.length === 1 && r.j.note[0].prodotto === "Polpo" && r.j.note[0].stato === "aperta" && r.j.note[0].commenti.length === 1 && r.j.note[0].commenti[0].testo === "Prezzo troppo alto" && r.j.note[0].commenti[0].chi === "walter",
    "segnalare crea la nota col primo commento e chi l'ha scritto");
  const id = r.j.note[0].id;
  r = await POST({ azione: "segnala", prodotto: "  polpo " });
  ok(r.s === 200 && r.j.note.length === 1 && r.j.note[0].commenti.length === 1, "segnalare di nuovo lo stesso articolo (maiuscole e spazi diversi) non duplica");
  r = await POST({ azione: "commenta", id, testo: "Chiamare il fornitore\ne chiedere lo sconto" });
  ok(r.s === 200 && r.j.note[0].commenti.length === 2 && /\n/.test(r.j.note[0].commenti[1].testo), "si aggiunge un commento (anche su piu' righe)");
  r = await POST({ azione: "commenta", id, testo: "   " });
  ok(r.s === 400, "commento vuoto → 400");
  r = await POST({ azione: "commenta", id, testo: "x".repeat(2001) });
  ok(r.s === 400, "commento oltre 2.000 caratteri → 400");
  r = await POST({ azione: "commenta", id, testo: "a\u0000b" });
  ok(r.s === 400, "caratteri di controllo → 400");
  r = await POST({ azione: "commenta", id: 99999, testo: "ciao" });
  ok(r.s === 404, "commentare una nota che non c'e' → 404");
  r = await POST({ azione: "segnala", prodotto: "" });
  ok(r.s === 400, "articolo senza nome → 400");
  r = await POST({ azione: "stato", id, stato: "risolta" });
  ok(r.s === 200 && r.j.note[0].stato === "risolta" && r.j.note[0].risolta_da === "walter", "«risolta» archivia e ricorda chi");
  r = await POST({ azione: "stato", id, stato: "boh" });
  ok(r.s === 400, "stato sconosciuto → 400");
  r = await POST({ azione: "segnala", prodotto: "Polpo" });
  ok(r.s === 200 && r.j.note[0].stato === "aperta" && r.j.note[0].risolta_da == null, "segnalare una nota risolta la riapre");
  r = await POST({ azione: "boh" });
  ok(r.s === 400, "azione sconosciuta → 400");
  r = await POST({ azione: "segnala", prodotto: "Burrata" });
  ok(r.s === 200 && r.j.note.length === 2, "un secondo articolo, una seconda nota");
  /* permessi */
  SESS = { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { contabili: true, promemoria: false } };
  r = await GET();
  ok(r.s === 200 && r.j.puo_scrivere === false && r.j.note.length === 2, "con i soli contabili si leggono le note ma non si scrive");
  r = await POST({ azione: "commenta", id, testo: "x" });
  ok(r.s === 403 && /Promemoria/.test(r.j.errore), "…scrivere da 403 col nome del permesso");
  SESS = { utente: "luca", livello: 3, locale: "meduza", fonte: "db", permessi: { contabili: false, promemoria: true } };
  r = await GET();
  ok(r.s === 403, "senza i dati contabili non si legge niente");
  SESS = { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { contabili: true, promemoria: true } };
  r = await POST({ azione: "commenta", id, testo: "Visto con Mario" });
  ok(r.s === 200 && r.j.note.find(x => x.id === id).commenti.some(c => c.chi === "mario"), "con «promemoria» un livello 2 commenta, e il commento porta il suo nome");
  SESS = { utente: "walter", livello: 1, locale: "meduza", fonte: "db", permessi: P.tutti() };
  r = await GET("tuka");
  ok(r.s === 200 && r.j.note.length === 0, "l'altro locale non vede le note di Meduza");
  r = await POST({ azione: "segnala", prodotto: "Polpo" }, "tuka");
  ok(r.s === 200 && r.j.note.length === 1, "…e Tuka puo' segnalare lo stesso nome per conto suo");
  /* commento eliminato */
  const cid = (await GET()).j.note.find(x => x.id === id).commenti[0].id;
  r = await POST({ azione: "commento-elimina", id: cid });
  ok(r.s === 200 && r.j.note.find(x => x.id === id).commenti.every(c => c.id !== cid), "si toglie un commento");
  r = await POST({ azione: "commento-elimina", id: cid });
  ok(r.s === 404, "toglierlo di nuovo → 404");
  /* registro e ripristino */
  const reg = (await chiama(AU, "GET", undefined)).j.righe.filter(x => /^nota_articolo/.test(x.entita));
  ok(reg.some(x => x.entita === "nota_articolo" && x.azione === "crea") && reg.some(x => x.entita === "nota_articolo_commento" && x.azione === "crea")
    && reg.some(x => x.entita === "nota_articolo" && x.azione === "modifica") && reg.some(x => x.entita === "nota_articolo_commento" && x.azione === "cancella"),
    "il registro ha segnalazioni, commenti, cambi di stato e cancellazioni (" + reg.length + " righe)");
  ok(reg.every(x => x.ripristinabile === true), "ogni modifica alle note si puo' annullare dal registro");
  /* togli il flag: sparisce con i commenti */
  r = await POST({ azione: "togli", id });
  ok(r.s === 200 && r.j.note.every(x => x.id !== id), "togliere il flag cancella la nota");
  ok((await q("SELECT count(*)::int c FROM nota_articolo_commento WHERE nota_id=$1", [id])).rows[0].c === 0, "…e i suoi commenti (a cascata)");
  r = await POST({ azione: "togli", id });
  ok(r.s === 404, "toglierlo di nuovo → 404");
  /* senza tabelle */
  await pg.exec("DROP TABLE nota_articolo_commento; DROP TABLE nota_articolo");
  r = await GET();
  ok(r.s === 200 && r.j.schema_ok === false && r.j.note.length === 0, "senza le tabelle GET risponde 200 con schema_ok false");
  r = await POST({ azione: "segnala", prodotto: "Polpo" });
  ok(r.s === 503, "…e scrivere risponde 503 chiaro (" + r.s + ")");
}

const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
async function provaPagina() {
  if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  const errori = [], inviati = [];
  const DB = { note: [], sedia: 1, cid: 1 };
  const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(String(e.message).slice(0, 160)));
  const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop; w.confirm = () => true; w.alert = noop; w.scrollTo = noop;
      w.MEDUZA_SESSIONE = { utente: "walter", livello: 1, locale: "meduza", locali: ["meduza"], nascoste: [],
        permessi: { contabili: true, totali_categorie: true, accessi: true, prezzi_base: true, reparti: true, promemoria: true, pagamenti: true } };
      const risp = (status, corpo) => Promise.resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(JSON.parse(JSON.stringify(corpo))), text: () => Promise.resolve("") });
      const stato = () => ({ schema_ok: true, puo_scrivere: true, note: DB.note });
      w.fetch = (url, o) => {
        const u = String(url).split("?")[0];
        if (u !== "/api/note_articoli") return risp(404, { errore: "non in prova" });
        if (!o || o.method !== "POST") return risp(200, stato());
        const b = JSON.parse(o.body); inviati.push(b);
        const ora = new Date().toISOString();
        if (b.azione === "segnala") {
          let x = DB.note.find(k => k.prodotto.toUpperCase() === b.prodotto.toUpperCase());
          if (!x) { x = { id: DB.sedia++, prodotto: b.prodotto, fornitore: b.fornitore || null, unita: b.unita || null, stato: "aperta", chi: "walter", quando: ora, risolta_da: null, risolta_il: null, commenti: [] }; DB.note.push(x); }
          if (b.testo) x.commenti.push({ id: DB.cid++, testo: b.testo, chi: "walter", quando: ora });
        } else if (b.azione === "commenta") DB.note.find(k => k.id === b.id).commenti.push({ id: DB.cid++, testo: b.testo, chi: "walter", quando: ora });
        else if (b.azione === "stato") { const x = DB.note.find(k => k.id === b.id); x.stato = b.stato; x.risolta_da = b.stato === "risolta" ? "walter" : null; x.risolta_il = b.stato === "risolta" ? ora : null; }
        else if (b.azione === "togli") DB.note = DB.note.filter(k => k.id !== b.id);
        return risp(200, Object.assign({ ok: true }, stato()));
      };
    } });
  const w = dom.window, D = w.document, M = w.MEDUZA;
  await new Promise(f => w.addEventListener("load", f));
  await attendi(150);
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const imposta = (id, v, ev) => { const e = D.getElementById(id); e.value = v; e.dispatchEvent(new w.Event(ev || "input", { bubbles: true })); };
  ok(!!D.querySelector("#nav button[data-t='noteart']"), "«Note articoli» e' nel menu");
  w.MEDUZA_NAV("noteart"); await attendi(200);
  ok(/Nessun articolo segnalato/.test(txt(D.querySelector("#s-noteart"))) && !!D.getElementById("na-q"), "pagina vuota: dice cosa fare e ha la barra di ricerca");
  /* il flag dal modulo condiviso (lo stesso che usa la scheda) */
  const NA = w.MEDUZA_NOTE_ART;
  ok(!!NA && NA.puo() === true, "il modulo del flag e' attivo per chi puo' scrivere");
  await NA.segnala({ nome: "POLPO", fornitori: ["Pescheria Rossi"], unita: "KG" });
  await NA.segnala({ nome: "BURRATA", fornitori: ["Caseificio Verdi"], unita: "KG" });
  await NA.segnala({ nome: "FARINA 00", fornitori: ["Molino"], unita: "KG" });
  await attendi(60);
  ok(inviati.filter(b => b.azione === "segnala").length === 3 && inviati[0].fornitore === "Pescheria Rossi", "il flag manda articolo e fornitore");
  ok(NA.ha({ nome: "polpo" }) && NA.n() === 3 && !NA.ha({ nome: "Pizza" }), "ha() riconosce l'articolo senza badare alle maiuscole, n() conta le aperte");
  ok(D.querySelectorAll("#s-noteart [data-nota]").length === 3, "la pagina mostra le tre note");
  /* ricerca */
  imposta("na-q", "bur"); await attendi(250);
  ok(D.querySelectorAll("#s-noteart [data-nota]").length === 1 && /BURRATA/.test(txt(D.querySelector("#s-noteart"))), "la ricerca per articolo tiene solo la burrata");
  imposta("na-q", "molino"); await attendi(250);
  ok(D.querySelectorAll("#s-noteart [data-nota]").length === 1 && /FARINA 00/.test(txt(D.querySelector("#s-noteart"))), "…e funziona anche per fornitore");
  imposta("na-q", ""); await attendi(250);
  /* commento */
  D.querySelector("[data-na='apri'][data-id='1']").click(); await attendi(30);
  ok(!!D.getElementById("na-t-1"), "«+ Commento» apre il campo");
  D.querySelector("[data-na='invia'][data-id='1']").click(); await attendi(30);
  ok(/Scrivi il commento/.test(txt(D.querySelector("#s-noteart"))) && !inviati.some(b => b.azione === "commenta"), "un commento vuoto non parte");
  ok(!!D.getElementById("na-t-1"), "dopo l'errore il campo resta aperto");
  D.getElementById("na-t-1").value = "Chiedere sconto sul prezzo";
  D.querySelector("[data-na='invia'][data-id='1']").click(); await attendi(100);
  ok(inviati.some(b => b.azione === "commenta" && b.id === 1 && b.testo === "Chiedere sconto sul prezzo") && /Chiedere sconto sul prezzo/.test(txt(D.querySelector("[data-nota='1']"))) && /walter/.test(txt(D.querySelector("[data-nota='1']"))),
    "il commento parte, compare sotto l'articolo con chi l'ha scritto");
  imposta("na-q", "sconto"); await attendi(250);
  ok(D.querySelectorAll("#s-noteart [data-nota]").length === 1, "si trova anche cercando una parola di un commento");
  imposta("na-q", ""); await attendi(250);
  /* risolta */
  D.querySelector("[data-na='stato'][data-id='1']").click(); await attendi(100);
  ok(D.querySelectorAll("#s-noteart [data-nota]").length === 2 && /Aperte \(2\)/.test(txt(D.querySelector("#s-noteart"))) && /Risolte \(1\)/.test(txt(D.querySelector("#s-noteart"))), "«Risolta» la toglie dalle aperte");
  D.querySelector("[data-na='vista'][data-v='risolte']").click(); await attendi(30);
  ok(D.querySelectorAll("#s-noteart [data-nota]").length === 1 && /Riapri/.test(txt(D.querySelector("#s-noteart"))), "e la mette in «Risolte», con «Riapri»");
  D.querySelector("[data-na='stato'][data-id='1']").click(); await attendi(100);
  D.querySelector("[data-na='vista'][data-v='aperte']").click(); await attendi(30);
  ok(D.querySelectorAll("#s-noteart [data-nota]").length === 3, "riaperta, torna fra le aperte");
  /* togli */
  D.querySelector("[data-na='togli'][data-id='3']").click(); await attendi(100);
  ok(D.querySelectorAll("#s-noteart [data-nota]").length === 2 && !NA.ha({ nome: "FARINA 00" }), "«Togli il flag» la cancella");
  /* la scheda articolo mostra il flag */
  const ind = w._MEDUZA_INDICE || [];
  const primo = ind.find(r => r && r.nome);
  if (primo) {
    w.MEDUZA_NAV("referenze"); await attendi(200);
    const aperta = w.MEDUZA_APRI_ARTICOLO({ prodotto: primo.nome });
    await attendi(200);
    const b = D.querySelector("[data-na-flag]");
    ok(!aperta || !!b, "la scheda di un articolo ha il tasto «🚩 Segnala»" + (aperta ? "" : " (articolo non apribile nel periodo: saltato)"));
    if (b) {
      b.click(); await attendi(250);
      ok(NA.ha({ nome: primo.nome }) && /Segnalato/.test(txt(D.querySelector("[data-na-flag]"))), "un clic lo segnala e il tasto diventa «Segnalato»");
      D.querySelector("[data-na-flag]").click(); await attendi(250);
      ok(!NA.ha({ nome: primo.nome }) && /Segnala/.test(txt(D.querySelector("[data-na-flag]"))) && !/Segnalato/.test(txt(D.querySelector("[data-na-flag]"))), "un secondo clic toglie il flag");
    }
  }
  ok(errori.length === 0, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  w.close();
}

(async () => {
  await provaApi();
  await provaPagina();
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
