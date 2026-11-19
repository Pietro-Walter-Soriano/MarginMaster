#!/usr/bin/env node
/* MEDUZA · check_costi_extra.js — i costi fuori fattura (D-242): fitto, assicurazioni, commissioni POS, imposte, rimborsi km...
 *
 *   python scripts/seed.py && node scripts/check_costi_extra.js     (PGlite in tmp/pglite per la parte API; senza, si salta e lo dice)
 *
 * 1. Il CALCOLO (src/costi_extra.js), con numeri verificabili a mente: una scadenza e' un giorno preciso, un periodo contiene le sue scadenze, il mese corto, la
 *    fine, l'annuo per le proiezioni, la validazione.
 * 2. L'API su Postgres vero: permessi (leggere = contabili, scrivere = costi_extra), validazione ricontrollata, registro, ripristino, altro locale invisibile,
 *    schema assente = sola lettura, e la lettura insieme alle scelte condivise di /api/prezzi_base.
 * 3. La PAGINA e i CONTI in JSDOM: la finestra unica «+ Fornitore / costo» in Fornitori (19/11: la sezione Altri costi non c esiste piu): un costo scritto entra davvero nel Conto economico, nell EBITDA e nel Budget; le rate a date;
 *    fornitore senza fattura e' la stessa scheda degli altri e compare in Fornitori.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));
const vicino = (a, b, e) => Math.abs(a - b) <= (e == null ? 0.005 : e);
const CE = require(path.join(ROOT, "src", "costi_extra.js"));
const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));

/* ============================================================ 1. il calcolo */
function provaCalcolo() {

  /* LE RATE A DATE SCELTE (19/11): l'importo cade in ognuna delle date */
  { const v = CE.valida({ descrizione: "Rate impianto", importo: 300, frequenza: "date", date: ["2026-12-05", "2026-11-20", "2027-01-10"], sottocategoria: "Leasing" });
    ok(!v.errore && v.costo.date.join() === "2026-11-20,2026-12-05,2027-01-10" && v.costo.inizio === "2026-11-20" && v.costo.fine === "2027-01-10", "rate: le date si ordinano, la prima e' l'inizio e l'ultima la fine");
    ok(CE.scadenze(v.costo, "2026-11-01", "2026-12-31").join() === "2026-11-20,2026-12-05" && CE.importoIn(v.costo, "2026-11-01", "2027-12-31") === 900, "rate: un periodo contiene solo le rate che ci cadono (2 su 3 = 600 qui, 3 su tutto = 900)");
    ok(CE.importoIn(v.costo, "2026-11-01", "2026-12-31") === 600 && CE.annuoA([v.costo], "2027-02-01") === 900, "rate: l'annuo conta le rate dei 12 mesi");
    ok(!!CE.valida({ descrizione: "x", importo: 1, frequenza: "date", date: [], sottocategoria: "F" }).errore, "rate: senza date non vale");
    ok(!!CE.valida({ descrizione: "x", importo: 1, frequenza: "date", date: ["2026-02-30"], sottocategoria: "F" }).errore, "rate: una data che non esiste non vale");
    ok(!!CE.valida({ descrizione: "x", importo: 1, frequenza: "mensile", inizio: "2026-01-01", date: ["2026-01-01"], sottocategoria: "F" }).errore, "le date scelte valgono solo con «a date scelte»");
    ok(CE.valida({ descrizione: "x", importo: 1, frequenza: "date", date: ["2026-01-01", "2026-01-01"], sottocategoria: "F" }).costo.date.length === 1, "rate: una data ripetuta vale una volta"); }
  const fitto = { descrizione: "Fitto", importo: 1200, frequenza: "mensile", inizio: "2026-01-05", giorno: 5, tipo: "fitto" };
  ok(CE.scadenze(fitto, "2026-03-01", "2026-05-31").join() === "2026-03-05,2026-04-05,2026-05-05", "fitto il 5 di ogni mese: tre scadenze fra marzo e maggio");
  ok(CE.importoIn(fitto, "2026-10-01", "2026-10-15") === 1200 && CE.importoIn(fitto, "2026-10-06", "2026-10-20") === 0,
    "un periodo di 15 giorni pesa 1.200 € se la scadenza (il 5) cade dentro, 0 se no: e' come si paga davvero, non una media");
  ok(CE.importoIn(fitto, "2026-10-05", "2026-10-05") === 1200 && CE.importoIn(fitto, "2026-10-04", "2026-10-04") === 0, "gli estremi del periodo sono compresi");
  ok(CE.importoIn(fitto, "2025-01-01", "2025-12-31") === 0, "prima dell'inizio non c'e' niente (il fitto e' cominciato a gennaio 2026)");
  ok(CE.importoIn(fitto, "2026-01-01", "2026-12-31") === 12 * 1200, "un anno intero: 12 scadenze, 14.400 €");
  const corto = { descrizione: "Fitto", importo: 1000, frequenza: "mensile", inizio: "2026-01-31", giorno: 31, tipo: "fitto" };
  ok(CE.scadenze(corto, "2026-02-01", "2026-04-30").join() === "2026-02-28,2026-03-31,2026-04-30", "il 31 in un mese corto cade nell'ultimo giorno del mese (28 febbraio, 30 aprile)");
  ok(CE.scadenze(Object.assign({}, corto, { inizio: "2028-01-31" }), "2028-02-01", "2028-02-29").join() === "2028-02-29", "…e in un anno bisestile e' il 29");
  const finito = Object.assign({}, fitto, { fine: "2026-06-30" });
  ok(CE.importoIn(finito, "2026-01-01", "2026-12-31") === 6 * 1200, "con una data di fine si ferma: gennaio-giugno, 6 scadenze");
  const ass = { descrizione: "Polizza", importo: 3000, frequenza: "annuale", inizio: "2025-03-10", tipo: "assicurazione" };
  ok(CE.scadenze(ass, "2025-01-01", "2027-12-31").join() === "2025-03-10,2026-03-10,2027-03-10", "una polizza annuale cade una volta l'anno, lo stesso giorno");
  const tri = { descrizione: "Imposta", importo: 900, frequenza: "trimestrale", inizio: "2026-02-16", tipo: "imposte" };
  ok(CE.scadenze(tri, "2026-01-01", "2026-12-31").join() === "2026-02-16,2026-05-16,2026-08-16,2026-11-16", "trimestrale: ogni 3 mesi dal mese d'inizio");
  const sem = { descrizione: "x", importo: 10, frequenza: "semestrale", inizio: "2026-01-10", tipo: "altro" };
  ok(CE.scadenze(sem, "2026-01-01", "2027-06-30").join() === "2026-01-10,2026-07-10,2027-01-10", "semestrale: ogni 6 mesi");
  const una = { descrizione: "Commissione", importo: 45.5, frequenza: "una_volta", inizio: "2026-06-12", tipo: "pos" };
  ok(CE.importoIn(una, "2026-06-01", "2026-06-30") === 45.5 && CE.importoIn(una, "2026-07-01", "2026-07-31") === 0 && CE.importoIn(una, "2026-06-12", "2026-06-12") === 45.5, "«una volta»: pesa solo nel periodo che ha il suo giorno");
  ok(CE.scadenze(fitto, "2026-10-20", "2026-10-01").length === 0 && CE.scadenze(null, "2026-01-01", "2026-12-31").length === 0, "un periodo rovesciato o un costo vuoto non danno scadenze, non cadono");
  /* l'annuo per le proiezioni: 12 mesi interi che finiscono dove finisce il periodo */
  ok(CE.annuoA([fitto], "2026-12-31") === 14400 && CE.annuoA([fitto], "2026-10-15") === 12000, "annuo: 12 mesi interi. Il fitto nato a gennaio ha 10 scadenze a ottobre (12.000), 12 a dicembre (14.400): e' cio' che e' stato pagato");
  ok(CE.annuoA([ass], "2026-10-15") === 3000 && CE.annuoA([una], "2026-10-15") === 45.5 && CE.annuoA([una], "2027-10-15") === 0, "annuo: la polizza vale 3.000; una commissione di giugno vale per i 12 mesi dopo e non piu' oltre");
  /* per voce */
  const v = CE.perVoce([fitto, ass, una, Object.assign({}, fitto, { descrizione: "Magazzino", importo: 300, tipo: "fitto" })], "2026-03-01", "2026-06-30");
  ok(v.length === 3 && v[0].voce === "Fitto" && vicino(v[0].importo, 4 * 1200 + 4 * 300) && v[0].n === 8 && v[1].voce === "Assicurazioni" && v[1].importo === 3000 && v[2].voce === "Commissioni POS e banca" && v[2].importo === 45.5,
    "per voce, da marzo a giugno: due costi di «Fitto» si sommano (4 x 1.200 + 4 x 300 = 6.000, 8 scadenze), poi la polizza del 10 marzo (3.000) e la commissione (45,50), in ordine di importo");
  const vv = CE.perVoce([Object.assign({}, fitto, { voce: "Fitto magazzino", natura: "Servizi" })], "2026-01-01", "2026-01-31");
  ok(vv[0].voce === "Fitto magazzino" && vv[0].natura === "Servizi", "il nome della riga e la natura del Conto economico si possono scegliere");
  /* validazione */
  const base = { descrizione: "Fitto", importo: 1200, frequenza: "mensile", inizio: "2026-01-05", tipo: "fitto" };
  const bad = (o, re, m) => { const r = CE.valida(Object.assign({}, base, o)); ok(!!r.errore && re.test(r.errore), "valida: " + m + (r.errore ? " (" + r.errore + ")" : "")); };
  ok(!!CE.valida(base).costo && CE.valida(base).costo.importo === 1200, "valida: un costo giusto passa");
  bad({ descrizione: "  " }, /descrizione/, "descrizione vuota rifiutata");
  bad({ importo: 0 }, /importo/, "importo zero rifiutato");
  bad({ importo: -5 }, /importo/, "importo negativo rifiutato");
  bad({ importo: "12" }, /importo/, "importo non numerico rifiutato");
  bad({ frequenza: "settimanale" }, /frequenza/, "frequenza sconosciuta rifiutata");
  bad({ inizio: "2026-02-30" }, /inizio/, "data impossibile (30 febbraio) rifiutata");
  bad({ inizio: "5/1/2026" }, /inizio/, "data scritta male rifiutata");
  bad({ fine: "2025-01-01" }, /fine/, "fine prima dell'inizio rifiutata");
  bad({ frequenza: "una_volta", fine: "2026-12-31" }, /una volta/, "«una volta» con una fine rifiutata");
  bad({ giorno: 32 }, /giorno/, "giorno 32 rifiutato");
  bad({ tipo: "pizza" }, /tipo/, "tipo sconosciuto rifiutato");
  bad({ natura: "Stipendi" }, /natura/, "natura sconosciuta rifiutata");
  ok(CE.valida(Object.assign({}, base, { importo: 10.005 })).costo.importo === 10.01, "valida: l'importo si arrotonda ai centesimi (10,005 → 10,01)");
  /* D-260: la sottocategoria di Servizi */
  const sc = x => CE.valida(Object.assign({}, base, { tipo: undefined }, x));
  ok(sc({ sottocategoria: "  carte di CREDITO " }).costo.tipo === "carta" && sc({ sottocategoria: "carte di CREDITO" }).costo.sottocategoria === "carte di CREDITO", "sottocategoria: un nome di base («carte di credito») dà il suo tipo e resta com'è scritto");
  ok(sc({ sottocategoria: "Leasing auto" }).costo.tipo === "altro" && CE.naturaDi(sc({ sottocategoria: "Leasing auto" }).costo) === "Servizi", "una sottocategoria nuova («Leasing auto») vale «altro» e va nei Servizi del Conto economico");
  ok(CE.sottoDi({ tipo: "pos" }) === "Commissioni POS e banca" && CE.voceDi({ tipo: "pos", sottocategoria: "POS Nexi" }) === "POS Nexi", "un costo scritto prima (senza sottocategoria) vale il nome del suo tipo; col nome nuovo, la voce nel conto lo segue");
  ok(CE.voceDi({ tipo: "pos", sottocategoria: "POS Nexi", voce: "Nexi canone" }) === "Nexi canone", "una voce scritta a mano nel Conto economico vince sulla sottocategoria");
  ok(CE.sottocategorie([{ sottocategoria: "Leasing" }, { sottocategoria: "leasing" }, { sottocategoria: "assicurazioni" }]).filter(n => /leasing/i.test(n)).length === 1
    && CE.sottocategorie([{ sottocategoria: "Leasing" }]).slice(-1)[0] === "Altro", "le sottocategorie: niente doppioni (maiuscole e accenti non contano), «Altro» in fondo");
  ok(!!sc({ sottocategoria: "x".repeat(81) }).errore && !!sc({ sottocategoria: "a\u0000b" }).errore, "una sottocategoria troppo lunga o con caratteri di controllo si rifiuta");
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
  ok(true, "schema.sql applicato due volte senza errori (la tabella costo_extra e' idempotente)");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza','Meduza'),('tuka','Tuka')");
  const tr = await q("SELECT count(*)::int c FROM pg_trigger WHERE tgname='zz_mdz_istantanea' AND tgrelid = to_regclass('costo_extra')");
  ok(tr.rows[0].c === 1, "costo_extra ha il trigger del ripristino");
  const API = require(path.join(ROOT, "api", "_rotte", "costi_extra.js"));
  const PB = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const AU = require(path.join(ROOT, "api", "_rotte", "audit.js"));
  let SESS = { utente: "walter", livello: 1, locale: "meduza", fonte: "db", permessi: P.tutti() };
  A.accesso = async (req, cfg, perm) => (perm && !P.puo(SESS, perm) ? { codice: 403, errore: "non autorizzato: il tuo livello non ha questo permesso" } : { sess: SESS });
  /* il locale passato vale per UNA chiamata sola: dopo la sessione torna a Meduza (altrimenti ogni lettura «di un altro locale» sposterebbe le prove seguenti) */
  const chiama = (fn, metodo, corpo, loc, url) => new Promise(f => {
    const prima = SESS;
    SESS = Object.assign({}, SESS, { locale: loc || SESS.locale });
    const req = { method: metodo, url: url || "/api/x", headers: corpo !== undefined ? { "content-type": "application/json" } : {}, body: corpo === undefined ? undefined : JSON.stringify(corpo) };
    const res = { statusCode: 200, setHeader() {}, end(x) { let j = null; const raw = ArrayBuffer.isView(x) ? Buffer.from(x.buffer, x.byteOffset, x.byteLength).toString("latin1") : x; try { j = JSON.parse(raw || "null"); } catch (e) { /* vuoto o un file */ } SESS = prima; f({ s: this.statusCode, j, raw }); } };
    fn(req, res).catch(e => { SESS = prima; f({ s: 599, j: { errore: String(e) } }); });
  });
  const GET = loc => chiama(API, "GET", undefined, loc), POST = c => chiama(API, "POST", c);
  const fitto = { azione: "costo", descrizione: "Fitto via Roma", importo: 1200, frequenza: "mensile", inizio: "2026-01-05", giorno: 5, tipo: "fitto", fornitore: "Immobiliare Rossi" };

  let r = await GET();
  ok(r.s === 200 && r.j.schema_ok === true && r.j.costi.length === 0 && r.j.puo_scrivere === true, "GET a vuoto: schema ok, nessun costo, il livello 1 puo' scrivere");
  r = await POST(fitto);
  ok(r.s === 200 && r.j.ok === true && r.j.costi.length === 1 && r.j.costi[0].importo === 1200 && r.j.costi[0].inizio === "2026-01-05" && r.j.costi[0].fornitore === "Immobiliare Rossi", "un costo si crea: torna lo stato scritto (" + r.s + ")");
  const id = r.j.costi[0].id;
  r = await POST(Object.assign({}, fitto, { id, importo: 1250 }));
  ok(r.s === 200 && r.j.costi.length === 1 && r.j.costi[0].importo === 1250, "…e si modifica (1.250 €), senza duplicarlo");
  const reg = (await chiama(AU, "GET", undefined)).j.righe.filter(x => x.entita === "costo_extra");
  ok(reg.length === 2 && reg.some(x => x.azione === "crea") && reg.some(x => x.azione === "modifica" && /1200|1250|1\.250/.test(JSON.stringify(x.campi || x))), "il registro ha la creazione e la modifica, con prima e dopo (" + reg.length + " righe)");
  r = await POST(Object.assign({}, fitto, { importo: -1 }));
  ok(r.s === 400 && /importo/.test(r.j.errore), "il server ricontrolla: importo negativo → 400 («" + (r.j && r.j.errore) + "»)");
  r = await POST(Object.assign({}, fitto, { inizio: "2026-02-30" }));
  ok(r.s === 400, "data impossibile → 400");
  r = await POST(Object.assign({}, fitto, { tipo: "pizza" }));
  ok(r.s === 400, "tipo inventato → 400");
  r = await POST(Object.assign({}, fitto, { fornitore: "x\u0000y" }));
  ok(r.s === 400, "caratteri di controllo nel fornitore → 400");
  r = await POST({ azione: "costo", id: 99999, descrizione: "x", importo: 1, frequenza: "una_volta", inizio: "2026-01-01", tipo: "altro" });
  ok(r.s === 404, "modificare un costo che non c'e' → 404");
  r = await POST({ azione: "boh" });
  ok(r.s === 400, "azione sconosciuta → 400");
  /* permessi: leggere = contabili, scrivere = costi_extra */
  SESS = { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { contabili: true, costi_extra: false } };
  r = await GET();
  ok(r.s === 200 && r.j.puo_scrivere === false && r.j.costi.length === 1, "con i soli contabili si leggono gli stessi costi (stesso EBITDA per tutti) ma non si scrive");
  r = await POST(fitto);
  ok(r.s === 403 && /Costi fuori fattura/.test(r.j.errore), "…e scrivere da 403 con il nome del permesso (" + r.s + ")");
  SESS = { utente: "luca", livello: 3, locale: "meduza", fonte: "db", permessi: { contabili: false, costi_extra: true } };
  r = await GET();
  ok(r.s === 403, "senza i dati contabili non si legge niente, neppure con il permesso di scrivere: dipende dai contabili (" + r.s + ")");
  SESS = { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { contabili: true, costi_extra: true } };
  r = await POST(Object.assign({}, fitto, { descrizione: "Polizza", importo: 3000, frequenza: "annuale", tipo: "assicurazione", fornitore: null }));
  ok(r.s === 200 && r.j.costi.length === 2, "con il permesso un livello 2 scrive (2 costi)");
  SESS = { utente: "walter", livello: 1, locale: "meduza", fonte: "db", permessi: P.tutti() };
  /* D-260: la sottocategoria nuova nasce in voce_creata (come da Setup) e i costi la portano */
  const mini = Object.assign({}, fitto, { descrizione: "Canone POS", importo: 25, frequenza: "mensile", tipo: undefined, sottocategoria: "Terminali POS" });
  r = await POST(mini);
  const cPos = r.s === 200 && r.j.costi.find(c => c.descrizione === "Canone POS");
  ok(r.s === 200 && cPos && cPos.sottocategoria === "Terminali POS" && cPos.tipo === "altro" && r.j.create_nuove && r.j.create_nuove[0] === "Terminali POS" && r.j.id === cPos.id,
    "una sottocategoria nuova si crea scrivendola: il costo la porta e la risposta dice quale e' nata (" + r.s + ")");
  let vc = await q("SELECT livello, padre, voce FROM voce_creata WHERE tenant_id='meduza' AND voce='Terminali POS'");
  ok(vc.rows.length === 1 && vc.rows[0].livello === "sottocategoria" && vc.rows[0].padre === "Servizi", "…ed e' in voce_creata come sottocategoria di «Servizi»: la vedono Articoli, Setup e lo «Sposta»");
  r = await POST(Object.assign({}, mini, { id: cPos.id, descrizione: "Canone POS 2", sottocategoria: "  terminali pos " }));
  vc = await q("SELECT 1 FROM voce_creata WHERE tenant_id='meduza' AND lower(voce)='terminali pos'");
  ok(r.s === 200 && !r.j.create_nuove && vc.rows.length === 1, "lo stesso nome (maiuscole e spazi non contano) non si crea due volte");
  r = await POST(Object.assign({}, mini, { descrizione: "Polizza base", sottocategoria: "Noleggi" }));
  vc = await q("SELECT 1 FROM voce_creata WHERE tenant_id='meduza' AND voce='Noleggi'");
  ok(r.s === 200 && !r.j.create_nuove && vc.rows.length === 0, "una sottocategoria che esiste gia' nel config di Servizi («Noleggi») non si ricrea");
  r = await POST(Object.assign({}, mini, { sottocategoria: "x".repeat(81) }));
  ok(r.s === 400 && /sottocategoria/.test(r.j.errore), "una sottocategoria troppo lunga → 400");
  /* i file del costo */
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64");
  r = await POST({ azione: "documento", costo: cPos.id, nome: "polizza.pdf", mime: "application/pdf", base64: pdf });
  const dPos = r.s === 200 && r.j.costi.find(c => c.id === cPos.id).documenti[0];
  ok(r.s === 200 && dPos && dPos.nome === "polizza.pdf" && dPos.dimensione > 10, "un PDF si allega al costo e torna nell'elenco (" + r.s + ")");
  r = await chiama(API, "GET", undefined, undefined, "/api/costi_extra?documento=" + (dPos && dPos.id));
  ok(r.s === 200 && /%PDF/.test(r.raw || ""), "e si riscarica");
  r = await POST({ azione: "documento", costo: cPos.id, nome: "finto.pdf", mime: "application/pdf", base64: Buffer.from("non sono un pdf").toString("base64") });
  ok(r.s === 400 && /non corrisponde/.test(r.j.errore), "un file che non e' quello che dice → 400");
  r = await POST({ azione: "documento", costo: cPos.id, nome: "x.exe", mime: "application/x-msdownload", base64: pdf });
  ok(r.s === 400, "un tipo di file non ammesso → 400");
  r = await POST({ azione: "documento", costo: cPos.id, nome: "enorme.pdf", mime: "application/pdf", base64: Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(3 * 1024 * 1024)]).toString("base64") });
  ok(r.s === 413, "oltre 3 MB → 413");
  r = await POST({ azione: "documento", costo: 999999, nome: "a.pdf", mime: "application/pdf", base64: pdf });
  ok(r.s === 404, "un costo che non c'e' → 404");
  SESS = { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { contabili: true, costi_extra: false } };
  r = await POST({ azione: "documento", costo: cPos.id, nome: "a.pdf", mime: "application/pdf", base64: pdf });
  ok(r.s === 403, "senza il permesso di scrivere non si carica niente");
  r = await chiama(API, "GET", undefined, undefined, "/api/costi_extra?documento=" + (dPos && dPos.id));
  ok(r.s === 200, "…ma chi legge i conti puo' aprire il file");
  SESS = { utente: "walter", livello: 1, locale: "meduza", fonte: "db", permessi: P.tutti() };
  r = await chiama(API, "GET", undefined, "tuka", "/api/costi_extra?documento=" + (dPos && dPos.id));
  ok(r.s === 404, "un altro locale non vede il file");
  const regD = (await chiama(AU, "GET", undefined)).j.righe.filter(x => x.entita === "costo_extra_documento");
  ok(regD.length === 1 && regD[0].azione === "crea", "il caricamento e' nel registro");
  r = await POST({ azione: "documento-elimina", id: dPos.id });
  ok(r.s === 200 && r.j.costi.find(c => c.id === cPos.id).documenti.length === 0, "il file si toglie");
  r = await POST({ azione: "documento-elimina", id: dPos.id });
  ok(r.s === 404, "togliere un file gia' tolto → 404");
  r = await POST({ azione: "documento", costo: cPos.id, nome: "ricevuta.pdf", mime: "application/pdf", base64: pdf });
  r = await POST({ azione: "costo-elimina", id: cPos.id });
  const resto = await q("SELECT count(*)::int c FROM costo_extra_documento WHERE costo_id=" + cPos.id);
  ok(r.s === 200 && resto.rows[0].c === 0, "eliminando il costo si portano via anche i suoi file");
  r = await POST({ azione: "costo-elimina", id: (await GET()).j.costi.find(c => c.descrizione === "Polizza base").id });
  /* un altro locale non vede i costi di questo */
  r = await GET("tuka");
  ok(r.s === 200 && r.j.costi.length === 0, "l'altro locale non vede i costi di Meduza");
  /* con le scelte condivise */
  r = await chiama(PB, "GET", undefined, "meduza");
  ok(r.s === 200 && r.j.costi_extra_ok === true && r.j.costi_extra.length === 2 && r.j.costi_extra.every(c => typeof c.importo === "number" && /^\d{4}-\d{2}-\d{2}$/.test(c.inizio)),
    "/api/prezzi_base porta i costi con le scelte condivise: l'app li legge all'avvio e la sincronia li rilegge (" + (r.j.costi_extra || []).length + ")");
  r = await chiama(PB, "GET", undefined, "tuka");
  ok(r.j.costi_extra.length === 0, "…per locale");
  /* ripristino dal registro */
  const regC = (await chiama(AU, "GET", undefined)).j.righe.filter(x => x.entita === "costo_extra");
  ok(regC.length >= 3 && regC.every(x => x.ripristinabile === true), "le modifiche ai costi si possono annullare dal registro (ripristinabili: " + regC.filter(x => x.ripristinabile).length + " su " + regC.length + ")");
  /* eliminare */
  r = await POST({ azione: "costo-elimina", id });
  ok(r.s === 200 && r.j.costi.length === 1 && r.j.costi[0].descrizione === "Polizza", "si elimina un costo");
  r = await POST({ azione: "costo-elimina", id });
  ok(r.s === 404, "eliminarlo di nuovo → 404");
  ok((await chiama(AU, "GET", undefined)).j.righe.some(x => x.entita === "costo_extra" && x.azione === "cancella"), "l'eliminazione e' nel registro");
  /* tetto */
  await pg.query("INSERT INTO costo_extra (tenant_id, descrizione, importo, frequenza, inizio, tipo) SELECT 'meduza', 'x' || g, 1, 'una_volta', '2026-01-01', 'altro' FROM generate_series(1, 1999) g");
  r = await POST(Object.assign({}, fitto, { descrizione: "il duemillesimo" }));
  ok(r.s === 400 && /troppi/.test(r.j.errore), "oltre 2.000 costi il server dice basta (" + r.s + ")");
  /* senza la tabella */
  await pg.exec("DROP TABLE costo_extra_documento; DROP TABLE costo_extra");
  r = await GET();
  ok(r.s === 200 && r.j.schema_ok === false && r.j.costi.length === 0, "senza la tabella (schema non applicato) GET risponde 200 con schema_ok false: la pagina si apre in sola lettura");
  r = await POST(fitto);
  ok(r.s === 503, "…e scrivere risponde 503 chiaro, non 502 (" + r.s + ")");
  r = await chiama(PB, "GET", undefined, "meduza");
  ok(r.s === 200 && r.j.costi_extra_ok === false, "e il resto dell'app parte lo stesso: prezzi_base dice solo costi_extra_ok false");
}

/* ============================================================ 3. la pagina e i conti */
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
async function provaPagina() {
  if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  const errori = [], inviati = [], DB = { costi: [], sedia: 1, schede: [] };
  const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(String(e.message).slice(0, 160)));
  const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop; w.confirm = () => true; w.alert = noop; w.scrollTo = noop;
      w.MEDUZA_SESSIONE = { utente: "walter", livello: 1, locale: "meduza", locali: ["meduza"], nascoste: [],
        permessi: { contabili: true, totali_categorie: true, accessi: true, prezzi_base: true, reparti: true, costi_extra: true, promemoria: true, pagamenti: true } };
      w.COSTI_EXTRA_DB = []; w.COSTI_EXTRA_OK = true;
      const risp = (status, corpo) => Promise.resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(JSON.parse(JSON.stringify(corpo))), text: () => Promise.resolve("") });
      const statoF = () => ({ ok: true, schema_ok: true, schede: DB.schede, documenti: [], obiettivi: [] });
      w.fetch = (url, o) => {
        const u = String(url).split("?")[0];
        if (u === "/api/costi_extra" && o && o.method === "POST") {
          const b = JSON.parse(o.body); inviati.push(b);
          if (b.azione === "costo") {
            const v = CE.valida(b); if (v.errore) return risp(400, { errore: v.errore });
            const riga = Object.assign({ id: b.id || DB.sedia++, fornitore: b.fornitore || null }, v.costo);
            DB.costi = DB.costi.filter(x => x.id !== riga.id).concat([riga]);
          } else if (b.azione === "costo-elimina") DB.costi = DB.costi.filter(x => x.id !== b.id);
          else if (b.azione === "documento") { const c = DB.costi.find(x => x.id === b.costo); c.documenti = (c.documenti || []).concat([{ id: DB.sedia++, nome: b.nome, mime: b.mime, dimensione: 1234 }]); }
          else if (b.azione === "documento-elimina") DB.costi.forEach(c => { c.documenti = (c.documenti || []).filter(d => d.id !== b.id); });
          const nuove = b.azione === "costo" && b.sottocategoria && !CE.TIPI.some(t => t.nome.toLowerCase() === b.sottocategoria.toLowerCase()) ? [b.sottocategoria] : undefined;
          return risp(200, { ok: true, schema_ok: true, puo_scrivere: true, costi: DB.costi, create_nuove: nuove });
        }
        if (u === "/api/fornitori" && o && o.method === "POST") {
          const b = JSON.parse(o.body); inviati.push(b);
          DB.schede = DB.schede.filter(s => s.fornitore !== b.fornitore).concat([Object.assign({}, b, { chiave: b.fornitore.toUpperCase().replace(/[^A-Z0-9]/g, "") })]);
          return risp(200, statoF());
        }
        if (u === "/api/fornitori") return risp(200, statoF());
        return risp(404, { errore: "non in prova" });
      };
    } });
  const w = dom.window, D = w.document, M = w.MEDUZA;
  await new Promise(f => w.addEventListener("load", f));
  await attendi(150);
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const imposta = (id, v, ev) => { const e = D.getElementById(id); e.value = v; e.dispatchEvent(new w.Event(ev || "input", { bubbles: true })); };
  const clic = sel => { const e = D.querySelector(sel); if (!e) throw new Error("manca " + sel); e.click(); };
  ok(!D.querySelector("#nav button[data-t='costiextra']") && !D.getElementById("s-costiextra"), "la sezione «Altri costi di gestione» non c'e' piu': e' tutto in Fornitori");
  ok(!!D.querySelector("#nav button[data-t='fornitori']"), "(Fornitori e' nel menu)");
  const r = M.range(0), oggi = r.to;
  const K0 = M.kpis(0), fissi0 = K0.fissi, ebitda0 = K0.ebitda;

  /* la finestra unica: «+ Fornitore / costo» */
  w.MEDUZA_NAV("fornitori"); await attendi(200);
  ok(!!D.querySelector("[data-fo='nuovo-fc']"), "in Fornitori c'e' un solo pulsante «+ Fornitore / costo»");
  clic("[data-fo='nuovo-fc']"); await attendi(40);
  ok(!!D.getElementById("nf-nome") && !!D.getElementById("nf-iban") && !!D.getElementById("nf-piva") && !!D.getElementById("nf-pag_giorni") && !!D.getElementById("nf-importo") && !!D.getElementById("nf-freq"),
    "in un'unica finestra: anagrafica (nome, P.IVA, IBAN, pagamento) e dati economici (importo, ogni quanto)");
  ok(D.querySelectorAll("#nf-sotto option").length === CE.TIPI.length + 1, "il tipo di spesa ha tutte le sottocategorie di Servizi + «Crea nuova»");
  /* senza nome non parte */
  clic("[data-fo='nf-salva']"); await attendi(30);
  ok(/nome del fornitore/.test(txt(D.getElementById("nf-esito"))) && inviati.length === 0, "senza nome del fornitore non parte niente (" + txt(D.getElementById("nf-esito")) + ")");
  imposta("nf-nome", "Immobiliare Mare S.r.l."); imposta("nf-piva", "01234567890"); imposta("nf-iban", "IT60X0542811101000000123456");
  ok(D.getElementById("nf-sotto").value === "Altro", "il tipo di spesa parte da «Altro»: non si indovina al posto di chi scrive");
  imposta("nf-sotto", "Fitto", "change"); await attendi(30);
  imposta("nf-descrizione", "Fitto locale"); imposta("nf-importo", "1.200,50"); imposta("nf-freq", "una_volta", "change"); await attendi(30);
  ok(!D.getElementById("nf-fine") && !D.getElementById("nf-giorno") && D.getElementById("nf-nome").value === "Immobiliare Mare S.r.l." && D.getElementById("nf-descrizione").value === "Fitto locale",
    "«una volta»: sparisce la fine e il giorno del mese, e cio' che hai scritto resta");
  imposta("nf-inizio", oggi, "change");
  clic("[data-fo='nf-salva']"); await attendi(120);
  const pS = inviati.find(b => b.azione === "scheda"), pC = inviati.find(b => b.azione === "costo");
  ok(pS && pS.fornitore === "Immobiliare Mare S.r.l." && pS.piva === "01234567890" && pS.iban === "IT60X0542811101000000123456", "parte la scheda del fornitore con i suoi dati");
  ok(pC && pC.fornitore === "Immobiliare Mare S.r.l." && pC.importo === 1200.5 && pC.frequenza === "una_volta" && pC.inizio === oggi, "…e il costo, legato a quel fornitore, con 1.200,50 «una volta» alla data scelta");
  ok(!D.getElementById("nf-ov") && /Costo salvato/.test(txt(D.getElementById("fo-body"))), "la finestra si chiude e dice «costo salvato»");
  ok(!!D.getElementById("fo-ov") && /Immobiliare Mare/.test(txt(D.getElementById("fo-ov"))) && /Fitto locale/.test(txt(D.getElementById("fo-ov"))), "si apre la scheda del fornitore, sezione Costi, col suo fitto");
  const K1 = M.kpis(0);
  ok(vicino(K1.fissi - fissi0, 1200.5) && vicino(ebitda0 - K1.ebitda, 1200.5, 0.01), "il costo e' nei conti: i costi fissi salgono di 1.200,50 e l'EBITDA scende della stessa cifra (" + (K1.fissi - fissi0).toFixed(2) + ")");
  ok(M.fissiDettIn(r).some(f => f.voce === "Fitto" && f.extra && vicino(f.importo, 1200.5)), "e ha la sua riga «Fitto» nel dettaglio dei costi fissi");
  w.MEDUZA_NAV("ce"); await attendi(120);
  ok(/Fitto-1201 €/.test(txt(D.querySelector("#s-ce"))), "il Conto economico ha la riga «Fitto» da -1201 € (1.200,50 arrotondato)");
  w.MEDUZA_NAV("budget"); await attendi(120);
  ok(/Fitto/.test(txt(D.querySelector("#s-budget"))), "il Budget ha la riga «Fitto»");

  /* il fornitore senza fattura sta nell'elenco di Fornitori, e il suo costo si modifica con la matita */
  w.MEDUZA_NAV("fornitori"); await attendi(150);
  ok(/Immobiliare Mare/.test(txt(D.getElementById("fo-body"))), "il fornitore fuori fattura compare nell'elenco di Fornitori, come ogni altro");
  const apri = [...D.querySelectorAll("[data-fo-apri]")].find(b => /Immobiliare/.test(b.textContent)); apri.click(); await attendi(40);
  const sezCosti = [...D.querySelectorAll("[data-fo-sez]")].find(b => b.dataset.foSez === "costi");
  ok(!!sezCosti, "nella scheda del fornitore c'e' la sezione «Costi fuori fattura»");
  sezCosti.click(); await attendi(30);
  ok(/Fitto locale/.test(txt(D.getElementById("fo-ov"))) && !!D.querySelector("[data-fo-cmod]") && !!D.querySelector("[data-fo-cnuovo]"), "la sezione elenca il costo con la matita ✏️ e «+ Nuovo costo»");
  clic("[data-fo-cmod]"); await attendi(40);
  ok(D.getElementById("nf-importo").value === "1200,5" && D.getElementById("nf-descrizione").value === "Fitto locale" && !!D.querySelector("[data-fo='nf-elimina']") && !D.getElementById("nf-nome"), "la matita riapre il costo con i suoi valori e offre «Elimina» (il fornitore non si ritocca da qui)");
  ok(!!D.getElementById("nf-file") && !!D.querySelector("[data-fo='nf-doc']"), "aprendo un costo salvato c'e' «Carica il file» (polizza, ricevuta)");
  clic("[data-fo='nf-doc']"); await attendi(30);
  ok(/scegli un file/.test(txt(D.getElementById("nf-esito"))), "senza file scelto lo dice");

  /* sottocategoria nuova al volo */
  imposta("nf-sotto", "__nuova__", "change"); await attendi(30);
  ok(!!D.getElementById("nf-sotto-nuova"), "«+ Crea una sottocategoria nuova…» apre il campo per il nome");
  clic("[data-fo='nf-salva']"); await attendi(30);
  ok(/nome della nuova sottocategoria/.test(txt(D.getElementById("nf-esito"))), "senza il nome della nuova sottocategoria non parte niente");
  imposta("nf-sotto-nuova", "Leasing auto"); clic("[data-fo='nf-salva']"); await attendi(120);
  const pL = inviati.find(b => b.azione === "costo" && b.sottocategoria === "Leasing auto");
  ok(pL && pL.id === 1, "la sottocategoria nuova parte col costo (modifica dello stesso costo)");
  ok(M.creaLista().some(e => e[0] === "sottocategoria" && e[1] === "Servizi" && e[2] === "Leasing auto"), "…ed e' subito nelle voci create (Setup, Sposta, Articoli) senza ricaricare");

  /* LE RATE A DATE SCELTE (19/11): «ogni quanto» da calendario */
  clic("[data-fo-cnuovo]"); await attendi(40);
  imposta("nf-descrizione", "Rate impianto"); imposta("nf-importo", "300"); imposta("nf-freq", "date", "change"); await attendi(30);
  ok(!D.getElementById("nf-inizio") && !!D.getElementById("nf-nuovadata") && !!D.querySelector("[data-fo='nf-adddata']"), "«a date scelte (rate)»: al posto della data di inizio c'e' il calendario con «+ Aggiungi la data»");
  clic("[data-fo='nf-salva']"); await attendi(30);
  ok(/scegli.*data|rate/.test(txt(D.getElementById("nf-esito"))) && !inviati.some(b => b.descrizione === "Rate impianto"), "senza date non parte (" + txt(D.getElementById("nf-esito")) + ")");
  imposta("nf-nuovadata", oggi); clic("[data-fo='nf-adddata']"); await attendi(30);
  const futuro = new Date(Date.UTC(+oggi.slice(0, 4), +oggi.slice(5, 7), 28)).toISOString().slice(0, 10);
  imposta("nf-nuovadata", futuro); clic("[data-fo='nf-adddata']"); await attendi(30);
  ok(D.querySelectorAll("[data-fo-nf-deldata]").length === 2 && /2 rate da 300,00 € = 600,00 € in tutto/.test(txt(D.getElementById("nf-pan"))) && D.getElementById("nf-descrizione").value === "Rate impianto", "due date scelte: mostra «2 rate da 300,00 € = 600,00 € in tutto» e non perde cio' che era scritto");
  imposta("nf-nuovadata", oggi); clic("[data-fo='nf-adddata']"); await attendi(30);
  ok(D.querySelectorAll("[data-fo-nf-deldata]").length === 2 && /già/.test(txt(D.getElementById("nf-esito"))), "una data gia' presente non si ripete");
  clic("[data-fo='nf-salva']"); await attendi(120);
  const pR = inviati.find(b => b.descrizione === "Rate impianto");
  ok(pR && pR.frequenza === "date" && pR.date.length === 2 && pR.date[0] === oggi && pR.inizio === oggi && pR.fine === futuro, "parte un costo «a date» con le due date, prima come inizio e ultima come fine");
  ok(vicino(M.kpis(0).fissi - fissi0, 1200.5 + 300), "nel periodo conta solo la rata che ci cade dentro (300 €), non quella futura");

  /* voce di Conto economico nuova */
  clic("[data-fo-cnuovo]"); await attendi(40);
  imposta("nf-descrizione", "Canone software"); imposta("nf-importo", "50"); imposta("nf-natura", "__nuova__", "change"); await attendi(30);
  ok(!!D.getElementById("nf-natura-nuova"), "in «Dove va nel Conto economico» c'e' «+ Nuova voce…» che apre il nome");
  imposta("nf-natura-nuova", "Abbonamenti"); imposta("nf-inizio", oggi, "change"); clic("[data-fo='nf-salva']"); await attendi(120);
  const pV = inviati.find(b => b.descrizione === "Canone software");
  ok(pV && pV.voce === "Abbonamenti", "la voce nuova diventa il nome della riga nel Conto economico («Abbonamenti»)");
  ok(M.fissiDettIn(r).some(f => f.voce === "Abbonamenti" && f.extra), "…e compare nel dettaglio dei costi fissi");

  /* Articoli: ogni scadenza e' una riga in Servizi, sotto la sua sottocategoria */
  const dbSalvato = w.COSTI_EXTRA_DB.slice();
  const rr = M.range(0);
  w.COSTI_EXTRA_DB = [{ id: 1, descrizione: "Polizza incendio", importo: 600, frequenza: "una_volta", inizio: rr.to, fine: null, giorno: null, tipo: "assicurazione", sottocategoria: "Assicurazioni", voce: null, natura: null, nota: null, fornitore: null }];
  M.rileggiScelte({ cestino: [] });
  const albero = M.merceoPerMacro(M.merceoAgg(rr));
  const serv = albero.flatMap(m => m.cats).find(c => c.k === "Servizi");
  const sott = serv && serv.subs.find(x => x.k === "Assicurazioni");
  ok(sott && sott.tot === 600 && sott.refs[0].k === "Polizza incendio", "in Articoli, sotto Servizi, c'e' la sottocategoria «Assicurazioni» con la polizza (600 €)");
  const K0b = M.kpis(0);
  w.COSTI_EXTRA_DB = []; M.rileggiScelte({ cestino: [] });
  const K1b = M.kpis(0);
  ok(vicino(K0b.materie, K1b.materie) && K0b.nFatture === K1b.nFatture, "i costi fuori fattura NON entrano negli acquisti, nel food cost % ne' nel conto delle fatture (stanno una volta sola nei costi fissi)");
  w.COSTI_EXTRA_DB = dbSalvato; M.rileggiScelte({ cestino: [] });

  /* un costo FUORI dal periodo non pesa; il periodo lungo pesa tutte le scadenze */
  const prima = M.kpis(0).fissi;
  w.COSTI_EXTRA_DB = w.COSTI_EXTRA_DB.concat([{ id: 77, descrizione: "Vecchio", importo: 5000, frequenza: "una_volta", inizio: "2019-01-01", fine: null, giorno: null, tipo: "altro", voce: null, natura: null, nota: null, fornitore: null }]); M.rileggiScelte({ cestino: [] });
  ok(vicino(M.kpis(0).fissi, prima), "un costo di anni fa non pesa nel periodo scelto");
  w.COSTI_EXTRA_DB = [{ id: 1, descrizione: "Fitto", importo: 1000, frequenza: "mensile", inizio: M.range(0).to.slice(0, 4) + "-01-05", fine: null, giorno: 5, tipo: "fitto", voce: null, natura: null, nota: null, fornitore: null }];
  M.rileggiScelte({ cestino: [] });
  D.querySelector("#per button[data-k='365']").click(); await attendi(150);
  const r365 = M.range(0), nScad = CE.scadenze(w.COSTI_EXTRA_DB[0], r365.from, r365.to).length;
  ok(nScad >= 1 && vicino(M.costiExtraIn(r365).reduce((t, x) => t + x.importo, 0), nScad * 1000), "su 12 mesi il fitto mensile pesa tutte le sue scadenze (" + nScad + " x 1.000 €)");
  ok(M.costiExtraAnnuo(r365) === CE.annuoA(w.COSTI_EXTRA_DB, r365.to), "lo Stress test usa l'annuo (12 mesi interi), non il periodo scelto proporzionato");
  D.querySelector("#per button[data-k='30']").click(); await attendi(100);

  /* eliminare un costo dalla sua finestra */
  w.COSTI_EXTRA_DB = dbSalvato; M.rileggiScelte({ cestino: [] });
  w.MEDUZA_NAV("fornitori"); await attendi(120);
  const ap2 = [...D.querySelectorAll("[data-fo-apri]")].find(b => /Immobiliare/.test(b.textContent)); if (ap2) { ap2.click(); await attendi(30); const sc2 = [...D.querySelectorAll("[data-fo-sez]")].find(b => b.dataset.foSez === "costi"); if (sc2) { sc2.click(); await attendi(30); } }
  const nPrima = inviati.length;
  if (D.querySelector("[data-fo-cmod]")) {
    clic("[data-fo-cmod]"); await attendi(40);
    imposta("nf-importo", "-3"); clic("[data-fo='nf-salva']"); await attendi(40);
    ok(/importo/.test(txt(D.getElementById("nf-esito"))) && inviati.length === nPrima, "un importo sbagliato si ferma nel browser, senza chiamare il server (" + txt(D.getElementById("nf-esito")) + ")");
    clic("[data-fo='nf-elimina']"); await attendi(80);
    ok(inviati.length === nPrima + 1 && inviati[nPrima].azione === "costo-elimina", "«Elimina questo costo» toglie il costo");
  } else ok(false, "manca la matita per modificare un costo del fornitore");
  ok(errori.length === 0, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  w.close();
}

(async () => {
  provaCalcolo();
  await provaApi();
  await provaPagina();
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
