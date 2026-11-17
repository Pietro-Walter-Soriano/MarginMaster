#!/usr/bin/env node
/* MEDUZA · check_budget_spesa.js — i BUDGET DI SPESA nella scheda del prodotto (D-263).
 *
 *   python scripts/seed.py && node scripts/check_budget_spesa.js     (PGlite in tmp/pglite per la parte API; senza, si salta e lo dice)
 *
 * 1. Le REGOLE (src/budget_spesa.js) con numeri a mente: il disponibile e' il budget al mese proporzionato ai giorni del periodo, i tre colori (verde sotto il 75%,
 *    giallo fino al 100%, rosso oltre), niente confronto con un budget assente o un periodo troppo corto, validazione.
 * 2. L'API su Postgres vero: permessi (leggere = contabili, scrivere = prezzi_base), validazione ricontrollata, registro, ripristino, altro locale invisibile, tetto,
 *    schema assente = 200 in sola lettura e 503 in scrittura, e la lettura insieme alle scelte condivise di /api/prezzi_base.
 * 3. La SCHEDA in JSDOM: il blocco «Budget di spesa» compare con i colori giusti secondo la spesa del periodo, un budget di SOTTOCATEGORIA somma tutti i prodotti che ci
 *    stanno sotto, salvare manda la richiesta giusta, e senza il permesso non c'e' modo di scrivere.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));
const BS = require(path.join(ROOT, "src", "budget_spesa.js"));
const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));

/* ============================================================ 1. le regole */
function provaRegole() {
  ok(BS.disponibile(10000, 30) === 10000 && BS.disponibile(10000, 15) === 5000 && BS.disponibile(10000, 7) === 2333.33, "10.000 €/mese: su 30 giorni 10.000, su 15 giorni 5.000, su 7 giorni 2.333,33");
  ok(BS.disponibile(0, 30) === null && BS.disponibile(100, 0) === null, "senza budget o senza giorni non c'e' un disponibile");
  let c = BS.confronto(3000, 10000, 30);
  ok(c.stato === "verde" && c.pct === 30 && c.resta === 7000 && c.disp === 10000, "3.000 su 10.000: VERDE, 30%, restano 7.000 €");
  c = BS.confronto(7499, 10000, 30); ok(c.stato === "verde", "7.499 su 10.000 (74,99%): ancora verde");
  c = BS.confronto(7500, 10000, 30); ok(c.stato === "giallo" && c.pct === 75, "7.500 su 10.000 (75%): GIALLO, ci si avvicina");
  c = BS.confronto(10000, 10000, 30); ok(c.stato === "giallo" && c.resta === 0, "esattamente 10.000 su 10.000: ancora giallo (non e' sforato), restano 0");
  c = BS.confronto(10000.01, 10000, 30); ok(c.stato === "rosso", "un centesimo oltre: ROSSO");
  c = BS.confronto(12500, 10000, 30); ok(c.stato === "rosso" && c.resta === -2500 && c.pct === 125, "12.500 su 10.000: ROSSO, sforato di 2.500 €, 125%");
  c = BS.confronto(2600, 10000, 15); ok(c.stato === "verde" && c.disp === 5000 && c.pct === 52, "in 15 giorni il disponibile e' la meta' (5.000): 2.600 € e' al 52% → verde");
  c = BS.confronto(4000, 10000, 15); ok(c.stato === "giallo" && c.pct === 80, "…e 4.000 € nello stesso periodo sono all'80% → giallo (su 30 giorni sarebbero il 40%, verde)");
  ok(BS.confronto(100, 0, 30).stato === null && BS.confronto(100, null, 30).stato === null, "senza budget: nessun colore");
  ok(BS.confronto(100, 1000, 1).stato === null && /corto/.test(BS.confronto(100, 1000, 1).motivo), "un periodo di un giorno solo non ha un confronto sensato, e lo dice");
  ok(BS.confronto(0, 1000, 30).stato === "verde" && BS.confronto(-50, 1000, 30).stato === "verde", "spesa zero (o con note di credito) = verde");
  /* validazione */
  const v = o => BS.valida(Object.assign({ livello: "prodotto", voce: "Polpo", importo: 100 }, o));
  ok(!!v({}).budget && v({}).budget.voce === "POLPO", "valida: un budget giusto passa, il prodotto va in maiuscolo");
  ok(v({ livello: "sottocategoria", voce: "Carne › Bovino", importo: 10000 }).budget.voce === "Carne › Bovino", "valida: una sottocategoria e' un percorso e resta com'e'");
  ok(!!v({ livello: "sottocategoria", voce: "Bovino" }).errore && !!v({ livello: "gruppo", voce: "Carne › Bovino" }).errore, "valida: una sottocategoria senza categoria e un gruppo senza sottocategoria si rifiutano");
  ok(!!v({ livello: "boh" }).errore && !!v({ voce: "  " }).errore && !!v({ voce: "a\u0000b" }).errore && !!v({ importo: 0 }).errore && !!v({ importo: -5 }).errore && !!v({ importo: "100" }).errore && !!v({ importo: 1e12 }).errore,
    "valida: livello sconosciuto, voce vuota o con caratteri di controllo, importo zero, negativo, testuale o enorme → rifiutati");
  ok(v({ importo: null }).togli === true && v({ importo: "" }).togli === true, "valida: importo vuoto = si toglie il budget");
  ok(v({ importo: 10.005 }).budget.importo === 10.01, "valida: l'importo si arrotonda ai centesimi");
  const pc = BS.percorsi({ macro: "FOOD", cat: "Carne", sub: "Bovino", grp: "Hamburger" });
  ok(pc.macro === "FOOD" && pc.categoria === "Carne" && pc.sottocategoria === "Carne › Bovino" && pc.gruppo === "Carne › Bovino › Hamburger", "i percorsi di un prodotto: macro, categoria, sottocategoria, gruppo");
  ok(!BS.percorsi({ macro: "FOOD", cat: "Carne", sub: "—", grp: null }).sottocategoria && !BS.percorsi({ macro: "FOOD", cat: "Carne", sub: "Bovino", grp: null }).gruppo, "senza sottocategoria o gruppo quei livelli non ci sono");
}

/* ============================================================ 2. l'API */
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
  ok(true, "schema.sql applicato due volte senza errori (budget_spesa e' idempotente)");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza','Meduza'),('tuka','Tuka')");
  const tr = await q("SELECT count(*)::int c FROM pg_trigger WHERE tgname='zz_mdz_istantanea' AND tgrelid = to_regclass('budget_spesa')");
  ok(tr.rows[0].c === 1, "budget_spesa ha il trigger del ripristino");
  const API = require(path.join(ROOT, "api", "_rotte", "budget_spesa.js"));
  const PB = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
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
  const GET = loc => chiama(API, "GET", undefined, loc), POST = c => chiama(API, "POST", Object.assign({ azione: "budget" }, c));
  let r = await GET();
  ok(r.s === 200 && r.j.schema_ok === true && r.j.budget.length === 0 && r.j.puo_scrivere === true, "GET a vuoto: schema ok, nessun budget, il livello 1 puo' scrivere");
  r = await POST({ livello: "sottocategoria", voce: "Carne › Bovino", importo: 10000 });
  ok(r.s === 200 && r.j.ok && r.j.budget.length === 1 && r.j.budget[0].importo === 10000 && r.j.budget[0].voce === "Carne › Bovino", "un budget di sottocategoria (10.000 €/mese) si crea (" + r.s + ")");
  r = await POST({ livello: "prodotto", voce: "gamberi rossi", importo: 350.5 });
  ok(r.s === 200 && r.j.budget.some(b => b.livello === "prodotto" && b.voce === "GAMBERI ROSSI" && b.importo === 350.5), "un budget di prodotto: la voce va in maiuscolo");
  r = await POST({ livello: "sottocategoria", voce: "Carne › Bovino", importo: 12000 });
  ok(r.s === 200 && r.j.budget.length === 2 && r.j.budget.find(b => b.voce === "Carne › Bovino").importo === 12000, "riscrivendolo cambia l'importo senza duplicarlo");
  const reg = (await chiama(AU, "GET", undefined)).j.righe.filter(x => x.entita === "budget_spesa");
  ok(reg.length === 3 && reg.some(x => x.azione === "modifica" && /10000|10\.000/.test(JSON.stringify(x.campi)) && /12000|12\.000/.test(JSON.stringify(x.campi))), "il registro ha le tre scritture, con prima e dopo (" + reg.length + ")");
  r = await POST({ livello: "sottocategoria", voce: "Carne › Bovino", importo: 12000 });
  ok(r.s === 200 && (await chiama(AU, "GET", undefined)).j.righe.filter(x => x.entita === "budget_spesa").length === 3, "riscrivere lo stesso importo non sporca il registro");
  r = await POST({ livello: "prodotto", voce: "x", importo: -1 }); ok(r.s === 400 && /importo/.test(r.j.errore), "il server ricontrolla: importo negativo → 400");
  r = await POST({ livello: "gruppo", voce: "Carne", importo: 5 }); ok(r.s === 400, "un gruppo senza percorso → 400");
  r = await POST({ livello: "boh", voce: "x", importo: 5 }); ok(r.s === 400, "livello sconosciuto → 400");
  r = await chiama(API, "POST", { azione: "altro" }); ok(r.s === 400, "azione sconosciuta → 400");
  /* permessi */
  SESS = { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { contabili: true, prezzi_base: false } };
  r = await GET(); ok(r.s === 200 && r.j.puo_scrivere === false && r.j.budget.length === 2, "con i soli contabili si leggono gli stessi budget ma non si scrive");
  r = await POST({ livello: "prodotto", voce: "x", importo: 5 }); ok(r.s === 403, "…scrivere da 403 (" + r.s + ")");
  SESS = { utente: "luca", livello: 3, locale: "meduza", fonte: "db", permessi: { contabili: false, prezzi_base: true } };
  r = await GET(); ok(r.s === 403, "senza i dati contabili non si legge niente (dipende dai contabili)");
  SESS = { utente: "walter", livello: 1, locale: "meduza", fonte: "db", permessi: P.tutti() };
  r = await GET("tuka"); ok(r.s === 200 && r.j.budget.length === 0, "l'altro locale non vede i budget di Meduza");
  r = await chiama(PB, "GET", undefined, "meduza");
  ok(r.s === 200 && r.j.budget_spesa_ok === true && r.j.budget_spesa.length === 2 && r.j.budget_spesa.every(b => typeof b.importo === "number"), "/api/prezzi_base porta i budget con le scelte condivise: l'app li legge all'avvio e la sincronia li rilegge");
  r = await chiama(PB, "GET", undefined, "tuka"); ok(r.j.budget_spesa.length === 0, "…per locale");
  /* togliere */
  r = await POST({ livello: "prodotto", voce: "gamberi rossi", importo: null });
  ok(r.s === 200 && r.j.budget.length === 1, "un budget si toglie (importo vuoto)");
  r = await POST({ livello: "prodotto", voce: "gamberi rossi", importo: null });
  ok(r.s === 200 && (await chiama(AU, "GET", undefined)).j.righe.filter(x => x.entita === "budget_spesa" && x.azione === "cancella").length === 1, "toglierlo di nuovo non fa danni e non sporca il registro");
  const regC = (await chiama(AU, "GET", undefined)).j.righe.filter(x => x.entita === "budget_spesa");
  ok(regC.length >= 3 && regC.every(x => x.ripristinabile === true), "le modifiche ai budget si possono annullare dal registro (ripristinabili " + regC.filter(x => x.ripristinabile).length + " su " + regC.length + ")");
  /* tetto */
  await pg.query("INSERT INTO budget_spesa (tenant_id, livello, voce, importo) SELECT 'meduza', 'prodotto', 'P' || g, 1 FROM generate_series(1, 2999) g");
  r = await POST({ livello: "prodotto", voce: "oltre il tetto", importo: 1 }); ok(r.s === 400 && /troppi/.test(r.j.errore), "oltre 3.000 budget il server dice basta (" + r.s + ")");
  /* senza la tabella */
  await pg.exec("DROP TABLE budget_spesa");
  r = await GET(); ok(r.s === 200 && r.j.schema_ok === false && r.j.budget.length === 0, "senza la tabella GET risponde 200 con schema_ok false: la scheda resta com'era");
  r = await POST({ livello: "prodotto", voce: "x", importo: 5 }); ok(r.s === 503, "…e scrivere risponde 503 chiaro, non 502 (" + r.s + ")");
  r = await chiama(PB, "GET", undefined, "meduza"); ok(r.s === 200 && r.j.budget_spesa_ok === false, "e il resto dell'app parte lo stesso: prezzi_base dice solo budget_spesa_ok false");
}

/* ============================================================ 3. la scheda */
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
async function provaPagina() {
  if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  const gira = async (perm, budget, mut) => {
    const errori = [], inviati = [];
    const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(String(e.message).slice(0, 200)));
    const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(w) {
        const noop = () => {};
        w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
        w.Element.prototype.scrollIntoView = noop; w.confirm = () => true; w.alert = noop; w.scrollTo = noop;
        w.MEDUZA_SESSIONE = { utente: "walter", livello: 1, locale: "meduza", locali: ["meduza"], nascoste: [], permessi: perm };
        w.BUDGET_SPESA_DB = budget; w.BUDGET_SPESA_OK = true;
        const risp = (status, corpo) => Promise.resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(JSON.parse(JSON.stringify(corpo))), text: () => Promise.resolve("") });
        w.fetch = (url, o) => {
          const u = String(url).split("?")[0];
          if (u === "/api/budget_spesa" && o && o.method === "POST") {
            const b = JSON.parse(o.body); inviati.push(b);
            const v = BS.valida(b); if (v.errore) return risp(400, { errore: v.errore });
            const lista = w.BUDGET_SPESA_DB.filter(x => !(x.livello === (v.togli ? v.livello : v.budget.livello) && x.voce === (v.togli ? v.voce : v.budget.voce)));
            if (!v.togli) lista.push(v.budget);
            return risp(200, { ok: true, schema_ok: true, puo_scrivere: true, budget: lista });
          }
          return risp(404, { errore: "non in prova" });
        };
        if (mut) mut(w);
      } });
    const w = dom.window;
    await new Promise(f => w.addEventListener("load", f));
    await attendi(150);
    return { w, D: w.document, M: w.MEDUZA, errori, inviati };
  };
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const PERM = { contabili: true, totali_categorie: true, prezzi_base: true, accessi: true };

  /* si sceglie un prodotto vero dei dati di prova e si legge cosa spende nel periodo */
  let pg = await gira(PERM, []);
  let { w, D, M } = pg;
  const R = M.range(0), albero = M.merceoPerMacro(M.merceoAgg(R));
  let scelto = null;
  for (const m of albero) for (const c of m.cats) for (const s of c.subs) for (const g of s.grps) for (const rf of g.refs)
    if (!scelto && rf.tot > 100 && c.k !== "Non classificato" && s.k !== "—") scelto = { macro: m.k, cat: c.k, sub: s.k, grp: g.k, nome: rf.k, tot: rf.tot, subTot: s.tot, catTot: c.tot };
  ok(!!scelto, "(un prodotto dei dati di prova con una spesa nel periodo: " + (scelto && scelto.nome) + ", " + (scelto && M.eur(scelto.tot)) + ")");
  if (!scelto) return;
  const apriScheda = async (win) => {
    win.MEDUZA_APRI_ARTICOLO({ prodotto: scelto.nome, fornitore: "", unita: "" });
    await attendi(120);
    return win.document.querySelector("[data-bs]");
  };
  /* senza budget: il blocco c'e', invita a scriverne uno, nessun colore */
  let blocco = await apriScheda(w);
  ok(!!blocco && /Budget di spesa/.test(txt(blocco)) && !blocco.dataset.bsStato && /Imposta un budget|Nessun budget/.test(txt(blocco)), "senza budget il blocco c'e', non ha un colore e invita a scriverne uno");
  const prima = (a, b) => !!(a && b && (a.compareDocumentPosition(b) & w.Node.DOCUMENT_POSITION_FOLLOWING));
  ok(prima(D.querySelector(".sa-bn"), blocco) && prima(blocco, D.querySelector(".sa-ch")), "il blocco sta dopo il benchmark e sopra il grafico dello storico");
  ok(!!D.querySelector("[data-bs-i='prodotto']") && !!D.querySelector("[data-bs-i='sottocategoria']") && !!D.querySelector("[data-bs-i='categoria']") && !!D.querySelector("[data-bs-i='macro']"), "si puo' scrivere un budget per il prodotto e per ognuno dei livelli sopra: sottocategoria, categoria, macro");
  /* scrivere un budget di SOTTOCATEGORIA: parte la richiesta giusta */
  const inp = D.querySelector("[data-bs-i='sottocategoria']"); inp.value = "10.000"; D.querySelector("[data-bs-ok='sottocategoria']").click(); await attendi(150);
  const inv = pg.inviati.find(b => b.azione === "budget");
  ok(inv && inv.livello === "sottocategoria" && inv.voce === scelto.cat + " › " + scelto.sub && inv.importo === 10000, "salvare parte con livello sottocategoria, voce «" + scelto.cat + " › " + scelto.sub + "» e 10.000 € (" + JSON.stringify(inv) + ")");
  D.querySelector("[data-bs-ok='prodotto']") && (D.querySelector("[data-bs-i='prodotto']").value = "");
  D.querySelector("[data-bs-ok='categoria']") && (D.querySelector("[data-bs-i='categoria']").value = "abc");
  D.querySelector("[data-bs-ok='categoria']") && D.querySelector("[data-bs-ok='categoria']").click(); await attendi(40);
  ok(pg.inviati.length === 1 && /maggiore di zero/.test(txt(D.querySelector("[data-bs-st='categoria']"))), "un importo scritto male si ferma nel browser, senza chiamare il server");
  ok(pg.errori.length === 0, "nessun errore JS" + (pg.errori.length ? ": " + pg.errori.slice(0, 2).join(" | ") : ""));

  /* i tre colori: lo stesso budget di sottocategoria, tre importi diversi rispetto alla spesa vera nel periodo */
  const spesa = scelto.subTot, gg = R.gg;
  const importoPer = quota => Math.round(spesa / (quota * gg / 30) * 100) / 100;       // un budget mensile tale che la spesa nel periodo sia `quota` del disponibile
  for (const [quota, atteso, nome] of [[0.4, "verde", "verde (40%)"], [0.85, "giallo", "gialla (85%)"], [1.3, "rosso", "rossa (130%)"]]) {
    const bud = [{ livello: "sottocategoria", voce: scelto.cat + " › " + scelto.sub, importo: importoPer(quota) }];
    const p2 = await gira(PERM, bud);
    const bl = await apriScheda(p2.w), D2 = p2.D;
    const riga = bl && bl.querySelector(".bs-r.bs-st-" + atteso);
    ok(bl && bl.dataset.bsStato === atteso && !!riga && !!riga.querySelector(".bs-bar i.bs-" + atteso), "la barra e' " + nome + ": la spesa nel periodo (" + p2.M.eur(spesa) + ") su un budget di " + p2.M.eur(bud[0].importo) + " al mese");
    ok(riga && /Sottocategoria/.test(txt(riga)) && new RegExp(String(Math.round(quota * 100))).test(txt(riga)), "…e dice il livello e la percentuale (" + txt(riga).slice(0, 110) + ")");
    if (atteso === "rosso") ok(/sforato di/.test(txt(riga)) && /budget superato/i.test(txt(bl)), "il rosso dice di quanto si e' sforato");
    if (atteso === "verde") ok(/restano/.test(txt(riga)), "il verde dice quanto resta");
    ok(p2.errori.length === 0, "nessun errore JS (" + atteso + ")");
  }
  /* un budget di prodotto E uno di sottocategoria: due barre; il colore del blocco e' il peggiore */
  const bud2 = [{ livello: "sottocategoria", voce: scelto.cat + " › " + scelto.sub, importo: importoPer(0.4) }, { livello: "prodotto", voce: scelto.nome.toUpperCase(), importo: Math.round(scelto.tot / (1.5 * gg / 30) * 100) / 100 }];
  const p3 = await gira(PERM, bud2);
  const bl3 = await apriScheda(p3.w);
  ok(bl3 && bl3.querySelectorAll(".bs-r").length >= 2 && bl3.dataset.bsStato === "rosso" && bl3.querySelector(".bs-r.bs-st-rosso") && bl3.querySelector(".bs-r.bs-st-verde"), "prodotto in rosso e sottocategoria in verde: due barre, e il blocco e' ROSSO (vale il peggiore)");
  /* «live»: cambiare il periodo in alto ricalcola la barra */
  const gg3 = p3.M.range(0).gg;
  const prima3 = txt(bl3);
  p3.D.querySelector("#per button[data-k='15']").click();
  await attendi(300);
  const bl3b = p3.D.querySelector("[data-bs]"), gg3b = p3.M.range(0).gg;
  ok(!!bl3b && gg3b === 15 && gg3b !== gg3 && /\(15 giorni\)/.test(txt(bl3b)) && txt(bl3b) !== prima3, "cambiando il periodo in alto (da " + gg3 + " a 15 giorni) il confronto si ricalcola da solo: «" + (txt(bl3b).match(/\(\d+ giorni\)/) || [""])[0] + "»");
  /* togliere */
  const bl3c = p3.D.querySelector("[data-bs]");
  const no = bl3c && bl3c.querySelector("[data-bs-no='prodotto']"); if (no) { no.click(); await attendi(150); }
  ok(no && p3.inviati.some(b => b.livello === "prodotto" && b.importo == null), "«Togli» manda lo stesso livello con importo vuoto");
  /* senza il permesso di scrivere: si vede, non si scrive */
  const p4 = await gira({ contabili: true, totali_categorie: true }, bud2);
  const bl4 = await apriScheda(p4.w);
  ok(bl4 && bl4.querySelectorAll(".bs-r").length >= 1 && !bl4.querySelector("input") && !bl4.querySelector("button"), "con i soli dati contabili la barra si vede ma non c'e' nessun campo ne' tasto per scrivere");
  /* senza «totali per categoria» la spesa e' mascherata: niente blocco */
  const p5 = await gira({ contabili: true }, bud2);
  const bl5 = await apriScheda(p5.w).catch(() => null);
  ok(!bl5, "senza «Totali per categoria» il blocco non compare (la spesa per voce e' mascherata, D-129)");
  /* tabella non ancora creata: il blocco non c'e', la scheda funziona */
  const p6 = await gira(PERM, [], w2 => { w2.BUDGET_SPESA_OK = false; });
  p6.w.BUDGET_SPESA_OK = false;
  const bl6 = await apriScheda(p6.w).catch(() => null);
  ok(!bl6 && !!p6.D.querySelector(".sa-bn"), "senza la tabella (schema non applicato) il blocco non compare e il resto della scheda e' intatto");
}

(async () => {
  provaRegole();
  await provaApi();
  await provaPagina();
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
