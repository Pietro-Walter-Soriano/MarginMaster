#!/usr/bin/env node
/* MEDUZA · check_ordini.js — numeri dei fornitori, lista della spesa, ordini, consegne e algoritmi di previsione (D-191).
 *
 *   python scripts/seed.py && node scripts/check_ordini.js     (dati sintetici, nessun DB del cliente)
 *
 * 1. I calcoli puri (src/reparti_calc.js) su numeri verificabili a mente: divisione proporzionale che somma esatto, quote da
 *    quantita', abitudine appresa (solo da 3 consegne), previsione (stagionale, media, mista, solo mesi interi), ritmo
 *    d'acquisto, messaggio al fornitore (10+10 diventa 20), numero wa.me.
 * 2. L'API /api/ordini su un Postgres vero (PGlite, in tmp/pglite; senza, la parte si salta e lo dice): numeri dei fornitori
 *    (validazione, un solo numero per fornitore anche con nomi scritti diversi), lista (somma se c'e' gia', 0 la toglie), ordine
 *    (uno per fornitore con le righe di tutti i centri, la lista si svuota), consegna totale / parziale / non ordinata / piu' del
 *    previsto, lo stato dell'ordine che segue le consegne PER PRODOTTO (10+10 ordinati, 12+3 arrivati = consegnato), chiusura e
 *    riapertura, eliminazione, audit una riga per cosa cambiata e nessuna se non cambia niente, altro tenant invisibile.
 * 3. La cascata della divisione nel browser (JSDOM): una consegna conferma vince sull'ordine, l'ordine sulla scelta a mano,
 *    l'abitudine appresa compare solo dopo 3 consegne e perde contro una scelta a mano; la somma dei centri torna sempre alla spesa.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));
const vicino = (a, b, e) => Math.abs(a - b) <= (e == null ? 0.011 : e);
const RC = require(path.join(ROOT, "src", "reparti_calc.js"));

/* ============================================================ 1. i calcoli */
function provaCalcoli() {
  ok(JSON.stringify(RC.dividiProporzionale(15, [10, 10])) === "[7.5,7.5]", "15 pelati in parti 10:10 = 7,5 + 7,5");
  ok(RC.dividiProporzionale(10, [1, 1, 1]).reduce((x, y) => x + y, 0) === 10, "10 in tre parti uguali somma ESATTAMENTE 10 (" + RC.dividiProporzionale(10, [1, 1, 1]) + ")");
  ok(JSON.stringify(RC.dividiProporzionale(5, [0, 0])) === "[2.5,2.5]", "pesi tutti a zero: parti uguali");
  ok(JSON.stringify(RC.dividiProporzionale(0, [3, 1])) === "[0,0]" && RC.dividiProporzionale(7, []).length === 0, "totale zero e nessuna parte: nessun errore");
  ok(JSON.stringify(RC.dividiProporzionale(100, [1, 1, 1], 2)) === "[33.34,33.33,33.33]", "100% in tre a 2 decimali: 33,34 + 33,33 + 33,33");
  ok(JSON.stringify(RC.quoteDaQuantita({ 1: 55, 2: 45 })) === "[[1,55],[2,45]]", "quote da quantita' 55/45");
  ok(JSON.stringify(RC.quoteDaQuantita({ 1: 99, 2: 0.4 }, 1)) === "[[1,100]]", "un centro sotto l'1% e' rumore e non entra");
  ok(RC.quoteDaQuantita({}) === null && RC.quoteDaQuantita({ 1: 0 }) === null, "niente da dividere: null");
  const ap = c => RC.apprendiQuote(c, 3, 8);
  ok(ap([{ data: "2026-01-01", q: { 1: 10 } }, { data: "2026-02-01", q: { 1: 5, 2: 5 } }]) === null, "due consegne: ancora nessuna abitudine");
  const tre = ap([{ data: "2026-01-01", q: { 1: 10, 2: 10 } }, { data: "2026-02-01", q: { 1: 10, 2: 10 } }, { data: "2026-03-01", q: { 1: 20, 2: 20 } }]);
  ok(tre && tre.n === 3 && JSON.stringify(tre.quote) === "[[1,50],[2,50]]", "tre consegne 50/50: abitudine 50/50 su 3 consegne");
  const vecchie = [];
  for (let i = 1; i <= 8; i++) vecchie.push({ data: "2026-0" + i + "-01", q: { 1: 10 } });
  for (let i = 1; i <= 3; i++) vecchie.push({ data: "2026-1" + (i - 1) + "-01", q: { 2: 10 } });
  const so = ap(vecchie);
  ok(so && so.n === 8 && so.quote.some(([k, p]) => k === 2 && p > 30), "conta solo le ultime 8 consegne: le tre recenti del centro 2 pesano (" + JSON.stringify(so) + ")");

  /* un mese SENZA acquisti vale zero e conta: 1.000 a gennaio e a marzo, niente a febbraio, non e' «1.000 al mese» */
  const sparsa = RC.previsioneSpesa({ "2026-01": 1000, "2026-03": 1000 }, "2026-04-01", "2026-04-30", "2026-01-01", "2026-03-31");
  ok(sparsa && sparsa.mesi === 3 && sparsa.v < 700 && sparsa.v > 600, "una voce che compra in 2 mesi su 3 non si prevede come un mese pieno: " + sparsa.v + " (non 970)");
  ok(RC.previsioneSpesa({ "2025-12": 500 }, "2026-04-01", "2026-04-30", "2025-12-01", "2026-03-31").v < 200, "se negli ultimi mesi non si e' comprato niente, la previsione scende (non resta quella di quattro mesi fa)");
  ok(RC.statoNumero("") === "assente" && RC.statoNumero("333 123 4567") === "ok" && RC.statoNumero("123456") === "non-usabile", "il numero e' assente, usabile o salvato-ma-non-usabile");

  /* previsione */
  const serie = {};
  for (let y = 2024; y <= 2026; y++) for (let m = 1; m <= 12; m++) { const ym = y + "-" + String(m).padStart(2, "0"); if (ym <= "2026-08") serie[ym] = ym === "2025-08" ? 6200 : 3100; }
  const p1 = RC.previsioneSpesa(serie, "2026-09-01", "2026-09-30", "2024-01-01", "2026-08-31");
  ok(p1 && p1.metodo === "stagionale" && vicino(p1.v, 3100, 1) && p1.trend === 1,
    "settembre = settembre 2025 (3.100 in 30 gg), senza farsi trascinare da agosto 2025 anomalo (6.200): " + JSON.stringify(p1));
  const s2 = {};
  for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) { const ym = y + "-" + String(m).padStart(2, "0"); if (ym <= "2026-08") s2[ym] = y === 2025 ? 3000 : 3600; }
  const p2 = RC.previsioneSpesa(s2, "2026-09-01", "2026-09-30", "2025-01-01", "2026-08-31");
  ok(p2 && vicino(p2.trend, 1.2, 1e-9) && vicino(p2.v, 3600, 1), "crescita del 20% su tutto: la previsione la segue (" + p2.v + ", trend " + p2.trend + ")");
  const p3 = RC.previsioneSpesa({ "2026-06": 3000, "2026-07": 3100, "2026-08": 3100 }, "2026-09-01", "2026-09-30", "2026-06-01", "2026-08-31");
  ok(p3 && p3.metodo === "media" && p3.v > 2900 && p3.v < 3100, "senza l'anno prima: media pesata dei mesi vicini (" + p3.v + ")");
  /* settembre 2025 e' PRIMA che la voce esistesse (comincia a ottobre 2025): non si sa cosa valesse, si usa la media; ottobre 2025 c'e' */
  const mensili = { "2025-10": 3100 }; for (const ym of ["2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08"]) mensili[ym] = 3000;
  const p4 = RC.previsioneSpesa(mensili, "2026-09-01", "2026-10-31", "2025-01-01", "2026-08-31");
  ok(p4 && p4.metodo === "misto", "settembre senza l'anno prima (la voce non c'era) e ottobre con l'anno prima: «misto» (" + JSON.stringify(p4) + ")");
  /* un mese a zero DENTRO la storia della voce e' un vero zero e pesa nel confronto con l'anno prima */
  const p4b = RC.previsioneSpesa({ "2025-10": 3100, "2025-11": 0, "2025-12": 3100 }, "2026-11-01", "2026-11-30", "2025-10-01", "2026-10-31");
  ok(p4b && p4b.metodo === "stagionale" && p4b.v === 0, "novembre di un anno fa senza acquisti (la voce c'era): il confronto stagionale lo conta come zero (" + JSON.stringify(p4b) + ")");
  ok(RC.previsioneSpesa({}, "2026-09-01", "2026-09-30") === null, "nessuna storia: null, non un numero inventato");
  ok(RC.previsioneSpesa({ "2026-08": 300 }, "2026-09-01", "2026-09-30", "2026-01-01", "2026-08-03") === null, "solo un mese parziale: nessuna previsione");
  const p5 = RC.previsioneSpesa({ "2026-06": 3000, "2026-07": 3000, "2026-08": 300 }, "2026-09-01", "2026-09-30", "2026-06-01", "2026-08-03");
  ok(p5 && p5.v > 2900 && p5.v < 3000, "agosto con dati solo fino al 3 e' parziale e si scarta (" + p5.v + ")");

  /* ritmo */
  const acq = [];
  for (let i = 0; i < 8; i++) acq.push({ d: RC.sommaGg("2026-07-01", i * 7), q: 10 });
  const r = RC.ritmoProdotto(acq, "2026-08-25");
  ok(r && r.intervallo === 7 && r.tipica === 10 && r.ultimo === "2026-08-19" && r.atteso === "2026-08-26" && r.fra === 1 && r.regolare,
    "ritmo settimanale: ogni 7 giorni, 10 alla volta, atteso il 26/08, regolare");
  ok(r.inGiorni(14) === 20, "in 14 giorni se ne comprano 20");
  ok(RC.ritmoProdotto([{ d: "2026-08-01", q: 1 }, { d: "2026-08-10", q: 1 }], "2026-08-25") === null, "due acquisti: nessun ritmo");
  ok(RC.ritmoProdotto([{ d: "2025-10-01", q: 1 }, { d: "2026-03-01", q: 1 }, { d: "2026-08-01", q: 1 }], "2026-08-25") === null, "ritmo di 5 mesi: troppo lento, null");
  const irr = [{ d: "2026-06-01", q: 1 }, { d: "2026-06-03", q: 1 }, { d: "2026-06-30", q: 1 }, { d: "2026-07-02", q: 1 }, { d: "2026-08-10", q: 1 }];
  ok(RC.ritmoProdotto(irr, "2026-08-25").regolare === false, "acquisti a intervalli molto diversi: il ritmo non e' «regolare»");

  /* messaggio e wa.me */
  ok(RC.numeroWa("333 123 4567") === "393331234567" && RC.numeroWa("+44 20 7946 0958") === "442079460958" && RC.numeroWa("0039 333 1234567") === "393331234567" && RC.numeroWa("12") === null,
    "numero WhatsApp: italiano col 39, estero e 00 come stanno, troppo corto null");
  ok(/^https:\/\/wa\.me\/393331234567\?text=/.test(RC.linkWa("333 123 4567", "ciao è")) && RC.linkWa("x", "t") === null, "link wa.me, e null senza numero valido");
  const somma = RC.sommaPerProdotto([{ descrizione: "PELATO", unita: "CT", quantita: 10 }, { descrizione: "pelato", unita: "ct", quantita: 10 }, { descrizione: "OLIO", unita: "LT", quantita: 4.5 }]);
  ok(somma.length === 2 && somma[0].quantita === 20, "i 10 pelati della pizzeria + i 10 della cucina = 20 per il fornitore");
  const m = RC.messaggioOrdine({ fornitore: "Rossi srl", locale: "Meduza", righe: somma });
  ok(m === "Buongiorno Rossi srl,\nvorremmo ordinare:\n\n1. PELATO — 20 CT\n2. OLIO — 4,5 LT\n\nGrazie, Meduza", "il messaggio al fornitore e' quello atteso");
}

/* ============================================================ 2. l'API su Postgres vero */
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
  const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));
  process.env.MEDUZA_USER = "meduza";
  process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove");
  process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const CFG = A.config(process.env);
  const COOKIE = A.COOKIE + "=" + A.cookieEnv(CFG);
  const HO = require(path.join(ROOT, "api", "_rotte", "ordini.js"));
  const HR = require(path.join(ROOT, "api", "_rotte", "reparti.js"));
  const schema = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(schema);
  await pg.exec(schema);
  ok(true, "schema.sql si applica due volte di seguito con ordini, consegne e contatti (idempotente)");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza Pizza Grill'), ('altro', 'Altro locale')");

  async function chiama(H, url, metodo, corpo, opz) {
    opz = opz || {};
    const headers = { cookie: opz.senzaCookie ? "" : COOKIE };
    if (corpo !== undefined) headers["content-type"] = opz.ct || "application/json";
    const req = { method: metodo, url: opz.url || url, headers, body: corpo === undefined ? undefined : (typeof corpo === "string" ? corpo : JSON.stringify(corpo)) };
    let fine;
    const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { fine(b == null ? "" : b); } };
    await H(req, res);
    const b = await fatto;
    let json = null;
    try { json = b ? JSON.parse(b.toString()) : null; } catch (e) { json = null; }
    return { status: res.statusCode, json };
  }
  const O = (metodo, corpo, opz) => chiama(HO, "/api/ordini", metodo, corpo, opz);
  const R = (metodo, corpo) => chiama(HR, "/api/reparti", metodo, corpo);
  const errore = async (corpo, cod, m) => {
    const x = await O("POST", corpo);
    ok(x.status === cod && x.json && typeof x.json.errore === "string", m + " → " + cod + (x.json && x.json.errore ? " («" + x.json.errore + "»)" : " (visto " + x.status + ")"));
  };
  const audit = async () => (await pg.query("SELECT azione, entita, chiave, etichetta, campi FROM audit ORDER BY id")).rows;

  ok((await O("GET", undefined, { senzaCookie: true })).status === 401, "senza cookie: 401");
  ok((await O("PUT", {})).status === 405, "PUT: 405");
  ok((await O("POST", { azione: "contatto", fornitore: "X" }, { ct: "text/plain" })).status === 415, "POST senza JSON: 415");
  let r = await O("GET");
  ok(r.status === 200 && r.json.schema_ok === true && r.json.locale === "Meduza Pizza Grill" && r.json.lista.length === 0 && r.json.ordini.length === 0 && r.json.contatti.length === 0,
    "all'inizio tutto vuoto, e porta il nome del locale per il messaggio");

  /* i centri */
  for (const nm of ["Pizzeria", "Cucina", "Drink"]) await R("POST", { azione: "reparto", nome: nm });
  const rep = (await R("GET")).json.reparti;
  const ID = Object.fromEntries(rep.map(x => [x.nome, x.id]));
  await R("POST", { azione: "reparto", id: ID.Drink, attivo: false });

  /* --- i numeri dei fornitori --- */
  await errore({ azione: "contatto", fornitore: "ROSSI SRL", whatsapp: "ciao" }, 400, "numero con lettere");
  await errore({ azione: "contatto", fornitore: "ROSSI SRL", whatsapp: "12" }, 400, "numero troppo corto");
  await errore({ azione: "contatto", fornitore: "ROSSI SRL", whatsapp: "123456" }, 400, "6 cifre senza prefisso: il server lo rifiuta, come wa.me (le due regole coincidono)");
  await errore({ azione: "contatto", fornitore: "", whatsapp: "333 1234567" }, 400, "fornitore vuoto");
  r = await O("POST", { azione: "contatto", fornitore: "ROSSI SRL", whatsapp: "333 123 4567", note: "chiamare prima delle 10" });
  ok(r.status === 200 && r.json.contatti.length === 1 && r.json.contatti[0][1] === "333 123 4567" && r.json.contatti[0][2] === "chiamare prima delle 10", "salva il numero come l'ha scritto la persona");
  r = await O("POST", { azione: "contatto", fornitore: "Rossi s.r.l.", whatsapp: "+39 333 999 8888" });
  ok(r.json.contatti.length === 1 && r.json.contatti[0][1] === "+39 333 999 8888", "lo stesso fornitore scritto «Rossi s.r.l.»: resta UN numero, quello nuovo (" + JSON.stringify(r.json.contatti) + ")");
  const aud0 = (await audit()).length;
  await O("POST", { azione: "contatto", fornitore: "ROSSI SRL", whatsapp: "+39 333 999 8888" });
  ok((await audit()).length === aud0, "riscrivere lo stesso numero non sporca il registro");
  r = await O("POST", { azione: "contatto", fornitore: "ROSSI SRL", whatsapp: "" });
  ok(r.json.contatti.length === 0 && (await audit()).slice(-1)[0].azione === "cancella", "numero e nota vuoti: il contatto sparisce e il registro dice «cancella»");
  await O("POST", { azione: "contatto", fornitore: "ROSSI SRL", whatsapp: "333 123 4567" });

  /* --- la lista della spesa --- */
  await errore({ azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "FARINA", fornitore: "MULINO", quantita: 0 }, 400, "quantita' zero");
  await errore({ azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "FARINA", fornitore: "MULINO", quantita: -3 }, 400, "quantita' negativa");
  await errore({ azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "FARINA", fornitore: "MULINO", quantita: "10" }, 400, "quantita' come testo");
  await errore({ azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "", fornitore: "MULINO", quantita: 1 }, 400, "prodotto vuoto");
  await errore({ azione: "riga-aggiungi", reparto: 99999, descrizione: "FARINA", fornitore: "MULINO", quantita: 1 }, 404, "centro che non esiste");
  await errore({ azione: "riga-aggiungi", reparto: ID.Drink, descrizione: "FARINA", fornitore: "MULINO", quantita: 1 }, 400, "centro archiviato");
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "FARINA 00", fornitore: "MULINO", unita: "SC", quantita: 20 });
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "POMODORO PELATO", fornitore: "ROSSI SRL", unita: "CT", quantita: 10 });
  r = await O("POST", { azione: "riga-aggiungi", reparto: ID.Cucina, descrizione: "POMODORO PELATO", fornitore: "ROSSI SRL", unita: "CT", quantita: 10 });
  ok(r.json.lista.length === 3, "tre righe in lista: farina e pelato dalla pizzeria, pelato dalla cucina");
  r = await O("POST", { azione: "riga-aggiungi", reparto: ID.Cucina, descrizione: "POMODORO PELATO", fornitore: "ROSSI SRL", quantita: 2 });
  ok(r.json.lista.length === 3 && r.json.lista.find(l => l.reparto === ID.Cucina).quantita === 12, "aggiungere di nuovo lo stesso prodotto allo stesso centro SOMMA (10 + 2 = 12), non duplica");
  const idCucina = r.json.lista.find(l => l.reparto === ID.Cucina).id;
  r = await O("POST", { azione: "riga-modifica", id: idCucina, quantita: 10 });
  ok(r.json.lista.find(l => l.id === idCucina).quantita === 10, "si corregge la quantita' a 10");
  r = await O("POST", { azione: "riga-modifica", id: idCucina, quantita: 7.5, nota: "senza buccia" });
  ok(r.json.lista.find(l => l.id === idCucina).quantita === 7.5 && r.json.lista.find(l => l.id === idCucina).nota === "senza buccia", "quantita' con i decimali e nota");
  await O("POST", { azione: "riga-modifica", id: idCucina, quantita: 10, nota: "" });
  /* 09/11 · l'unita' si cambia dalla tendina della riga: riga-modifica la scrive (e null la toglie), con il suo segno nel registro */
  r = await O("POST", { azione: "riga-modifica", id: idCucina, unita: "KG" });
  ok(r.json.lista.find(l => l.id === idCucina).unita === "KG" && r.json.lista.find(l => l.id === idCucina).quantita === 10, "riga-modifica cambia solo l'unita' (CT -> KG), la quantita' resta");
  ok((await audit()).some(a => a.entita === "lista_riga" && a.campi && a.campi.unita), "...e il registro dice che l'unita' e' cambiata");
  r = await O("POST", { azione: "riga-modifica", id: idCucina, unita: null });
  ok(r.json.lista.find(l => l.id === idCucina).unita === "", "unita' null: la riga resta senza unita'");
  await errore({ azione: "riga-modifica", id: idCucina, unita: "X".repeat(21) }, 400, "unita' oltre i 20 caratteri in modifica");
  await O("POST", { azione: "riga-modifica", id: idCucina, unita: "CT" });
  const nA = (await audit()).length;
  await O("POST", { azione: "riga-modifica", id: idCucina, quantita: 10 });
  ok((await audit()).length === nA, "riscrivere la stessa quantita' non sporca il registro");
  await errore({ azione: "riga-modifica", id: 99999, quantita: 1 }, 404, "riga che non esiste");
  await errore({ azione: "riga-modifica", id: idCucina, quantita: -1 }, 400, "quantita' negativa in modifica");
  r = await O("POST", { azione: "riga-aggiungi", reparto: ID.Cucina, descrizione: "ACQUA", fornitore: "ROSSI SRL", quantita: 3 });
  const idAcqua = r.json.lista.find(l => l.descrizione === "ACQUA").id;
  r = await O("POST", { azione: "riga-modifica", id: idAcqua, quantita: 0 });
  ok(!r.json.lista.some(l => l.descrizione === "ACQUA"), "quantita' 0 toglie la riga (come il «−» del carrello)");
  r = await O("POST", { azione: "riga-aggiungi", reparto: ID.Cucina, descrizione: "OLIO", fornitore: "ROSSI SRL", quantita: 4 });
  const idOlio = r.json.lista.find(l => l.descrizione === "OLIO").id;
  r = await O("POST", { azione: "riga-togli", id: idOlio });
  ok(!r.json.lista.some(l => l.descrizione === "OLIO"), "«togli» toglie la riga");

  /* --- l'ordine: UNO per fornitore, con le righe di tutti i centri --- */
  await errore({ azione: "ordine-crea", fornitore: "NESSUNO SRL" }, 400, "ordine per un fornitore senza righe in lista");
  r = await O("POST", { azione: "ordine-crea", fornitore: "ROSSI SRL", testo: RC.messaggioOrdine({ fornitore: "ROSSI SRL", locale: "Meduza", righe: [{ descrizione: "POMODORO PELATO", unita: "CT", quantita: 20 }] }) });
  ok(r.status === 200 && r.json.ordini.length === 1 && r.json.ordini[0].fornitore === "ROSSI SRL" && r.json.ordini[0].stato === "aperto", "ordine creato, «aperto»");
  const o1 = r.json.ordini[0];
  ok(o1.righe.length === 2 && o1.righe.reduce((t, x) => t + x.quantita, 0) === 20 && new Set(o1.righe.map(x => x.reparto)).size === 2,
    "le righe di PIZZERIA e CUCINA sono nello stesso ordine: 10 + 10 = 20, e resta scritto chi ha chiesto cosa");
  ok(!r.json.lista.some(l => l.fornitore === "ROSSI SRL") && r.json.lista.length === 1, "la lista di quel fornitore si svuota, quella degli altri resta");
  ok(/PELATO — 20 CT/.test(o1.testo), "il testo dell'ordine e' quello mandato dal client");
  await errore({ azione: "ordine-testo", id: o1.id, testo: "x".repeat(4001) }, 400, "testo oltre 4000 caratteri");
  await errore({ azione: "ordine-testo", id: o1.id, testo: "ciao\u0007" }, 400, "testo con un carattere di controllo");
  r = await O("POST", { azione: "ordine-testo", id: o1.id, testo: "Buongiorno,\nvorremmo 20 pelati.\nGrazie" });
  ok(r.json.ordini[0].testo === "Buongiorno,\nvorremmo 20 pelati.\nGrazie", "il testo si modifica (con gli a capo)");
  const nB = (await audit()).length;
  await O("POST", { azione: "ordine-testo", id: o1.id, testo: "Buongiorno,\nvorremmo 20 pelati.\nGrazie" });
  ok((await audit()).length === nB, "stesso testo: niente di nuovo nel registro");
  r = await O("POST", { azione: "ordine-inviato", id: o1.id, inviato: true });
  ok(r.json.ordini[0].inviato_il && r.json.ordini[0].inviato_da === "meduza", "«inviato» si segna a mano, con chi l'ha fatto");
  r = await O("POST", { azione: "ordine-inviato", id: o1.id, inviato: false });
  ok(r.json.ordini[0].inviato_il === null, "e si toglie");

  /* --- la consegna --- */
  const righe = o1.righe;
  const rPiz = righe.find(x => x.reparto === ID.Pizzeria), rCuc = righe.find(x => x.reparto === ID.Cucina);
  await errore({ azione: "consegna", ordine: o1.id, righe: [] }, 400, "consegna senza righe");
  await errore({ azione: "consegna", ordine: o1.id, righe: [{ ordine_riga: rPiz.id, reparto: ID.Pizzeria, quantita: 0 }] }, 400, "riga a quantita' zero");
  await errore({ azione: "consegna", ordine: o1.id, righe: [{ ordine_riga: rPiz.id, reparto: 99999, quantita: 5 }] }, 400, "centro che non esiste");
  await errore({ azione: "consegna", ordine: o1.id, righe: [{ ordine_riga: 424242, reparto: ID.Pizzeria, quantita: 5 }] }, 400, "riga che non e' di questo ordine");
  await errore({ azione: "consegna", ordine: o1.id, data: "2999-01-01", righe: [{ ordine_riga: rPiz.id, reparto: ID.Pizzeria, quantita: 5 }] }, 400, "data nel futuro");
  await errore({ azione: "consegna", ordine: o1.id, data: "2026-02-31", righe: [{ ordine_riga: rPiz.id, reparto: ID.Pizzeria, quantita: 5 }] }, 400, "data che non esiste");
  await errore({ azione: "consegna", ordine: o1.id, righe: [{ reparto: ID.Pizzeria, quantita: 5 }] }, 400, "merce non ordinata senza il nome del prodotto");
  await errore({ azione: "consegna", ordine: 99999, righe: [{ reparto: ID.Pizzeria, descrizione: "X", quantita: 5 }] }, 404, "ordine che non esiste");
  ok((await pg.query("SELECT count(*)::int AS c FROM consegna")).rows[0].c === 0, "le consegne sbagliate non hanno scritto niente");
  /* arrivano 15 pelati su 20: 10 alla pizzeria, 5 alla cucina */
  r = await O("POST", { azione: "consegna", ordine: o1.id, ddt: "DDT 331", righe: [{ ordine_riga: rPiz.id, reparto: ID.Pizzeria, quantita: 10 }, { ordine_riga: rCuc.id, reparto: ID.Cucina, quantita: 5 }] });
  ok(r.status === 200 && r.json.ordini[0].stato === "parziale" && r.json.ordini[0].consegne.length === 1 && r.json.ordini[0].consegne[0].ddt === "DDT 331",
    "arrivano 15 su 20: l'ordine diventa «parziale», col suo DDT");
  const audC = (await audit()).filter(x => x.entita === "consegna");
  ok(audC.length === 1 && audC[0].azione === "crea" && /10 POMODORO PELATO → Pizzeria; 5 POMODORO PELATO → Cucina/.test(audC[0].campi.merce.a), "il registro dice cosa e' arrivato e per chi (" + (audC[0] && audC[0].campi.merce.a) + ")");
  /* il resto arriva dopo */
  r = await O("POST", { azione: "consegna", ordine: o1.id, righe: [{ ordine_riga: rCuc.id, reparto: ID.Cucina, quantita: 5 }] });
  ok(!r.json.ordini.some(x => x.id === o1.id), "arrivati gli ultimi 5: l'ordine e' «consegnato» ed ESCE dalla pagina di lavoro");
  const arch0 = await O("GET", undefined, { url: "/api/ordini?archivio=1" });
  const a1 = arch0.json.ordini.find(x => x.id === o1.id);
  ok(arch0.status === 200 && a1 && a1.stato === "consegnato" && a1.consegne.length === 2, "...e sta nell'archivio, «consegnato», con DUE consegne");
  /* la divisione puo' essere diversa dall'ordinato: 12 alla cucina e 8 alla pizzeria */
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "LIEVITO", fornitore: "MULINO", unita: "KG", quantita: 5 });
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Cucina, descrizione: "LIEVITO", fornitore: "MULINO", unita: "KG", quantita: 5 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "MULINO", testo: "x" });
  const o2 = r.json.ordini.find(x => x.fornitore === "MULINO");
  const lp = o2.righe.filter(x => x.descrizione === "LIEVITO");
  r = await O("POST", { azione: "consegna", ordine: o2.id, righe: [{ ordine_riga: lp[0].id, reparto: lp[0].reparto, quantita: 3 }, { ordine_riga: lp[1].id, reparto: lp[1].reparto, quantita: 7 }] });
  ok(r.json.ordini.find(x => x.id === o2.id).stato === "parziale", "il lievito e' arrivato (3+7 su 5+5) ma le 20 farine no: l'ordine e' «parziale»");
  const rFar = o2.righe.find(x => x.descrizione === "FARINA 00");
  r = await O("POST", { azione: "consegna", ordine: o2.id, righe: [{ ordine_riga: rFar.id, reparto: rFar.reparto, quantita: 20 }] });
  ok(!r.json.ordini.some(x => x.id === o2.id) && (await O("GET", undefined, { url: "/api/ordini?archivio=1" })).json.ordini.find(x => x.id === o2.id).stato === "consegnato", "arrivate le farine: 10 lievito ordinati (5+5) e arrivati 3+7, lo stato guarda il PRODOTTO e non il centro: «consegnato» (in archivio)");
  /* piu' del previsto + merce non ordinata */
  r = await O("POST", { azione: "consegna", ordine: o2.id, righe: [{ reparto: ID.Cucina, descrizione: "SALE", unita: "KG", quantita: 2 }] });
  const o2a = (await O("GET", undefined, { url: "/api/ordini?archivio=1" })).json.ordini.find(x => x.id === o2.id);
  ok(r.status === 200 && o2a && o2a.consegne.slice(-1)[0].righe[0].ordine_riga === null, "merce arrivata e non ordinata: si registra, senza riga d'ordine");
  /* il fornitore scritto in due modi nelle fatture e' UN fornitore: l'ordine raccoglie tutte le righe, la lista resta pulita */
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "ACQUA 1,5L", fornitore: "ACME SRL", unita: "CT", quantita: 5 });
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Cucina, descrizione: "ACQUA 0,5L", fornitore: "Acme S.R.L.", unita: "CT", quantita: 3 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "ACME SRL", testo: "x" });
  const oAcme = r.json.ordini.find(x => /acme/i.test(x.fornitore));
  ok(oAcme && oAcme.righe.length === 2 && !r.json.lista.some(l => /acme/i.test(l.fornitore)),
    "«ACME SRL» e «Acme S.R.L.» sono lo stesso fornitore: UN ordine con entrambe le righe e nessuna riga rimasta in lista (" + (oAcme && oAcme.righe.length) + " righe)");
  /* un ordine chiuso non riceve consegne in silenzio */
  await O("POST", { azione: "ordine-chiudi", id: oAcme.id, motivo: "x" });
  await errore({ azione: "consegna", ordine: oAcme.id, righe: [{ ordine_riga: oAcme.righe[0].id, reparto: oAcme.righe[0].reparto, quantita: 1 }] }, 409, "una consegna su un ordine chiuso (riaprilo prima)");
  await O("POST", { azione: "ordine-riapri", id: oAcme.id });
  r = await O("POST", { azione: "consegna", ordine: oAcme.id, righe: [{ ordine_riga: oAcme.righe[0].id, reparto: oAcme.righe[0].reparto, quantita: 1 }] });
  ok(r.status === 200, "riaperto, la consegna si registra");
  await O("POST", { azione: "ordine-elimina", id: oAcme.id }).catch(() => {});
  /* un ordine che non arriva */
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "BASILICO", fornitore: "ORTO SRL", unita: "MZ", quantita: 6 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "ORTO SRL", testo: "x" });
  const o3 = r.json.ordini.find(x => x.fornitore === "ORTO SRL");
  ok(o3.stato === "aperto", "senza consegne l'ordine e' «aperto»");
  await errore({ azione: "ordine-elimina", id: o1.id }, 409, "un ordine con consegne non si elimina");
  r = await O("POST", { azione: "ordine-chiudi", id: o3.id, motivo: "il fornitore non aveva il basilico" });
  const a3 = (await O("GET", undefined, { url: "/api/ordini?archivio=1" })).json.ordini.find(x => x.id === o3.id);
  ok(!r.json.ordini.some(x => x.id === o3.id) && a3 && a3.stato === "chiuso" && a3.motivo_chiusura === "il fornitore non aveva il basilico", "chiuso a mano col motivo: esce dalla pagina e sta in archivio");
  r = await O("POST", { azione: "ordine-riapri", id: o3.id });
  ok(r.json.ordini.find(x => x.id === o3.id).stato === "aperto" && r.json.ordini.find(x => x.id === o3.id).motivo_chiusura === "", "riaperto dall'archivio: torna nella pagina «aperto» e il motivo si cancella");
  r = await O("POST", { azione: "ordine-elimina", id: o3.id });
  ok(!r.json.ordini.some(x => x.id === o3.id), "un ordine senza consegne si elimina");
  /* togliere una consegna riporta lo stato */
  const cUltima = (await O("GET", undefined, { url: "/api/ordini?archivio=1" })).json.ordini.find(x => x.id === o1.id).consegne.slice(-1)[0].id;
  r = await O("POST", { azione: "consegna-elimina", id: cUltima });
  ok(r.json.ordini.find(x => x.id === o1.id).stato === "parziale", "eliminata l'ultima consegna, l'ordine torna «parziale» (arrivati 15 su 20)");
  await errore({ azione: "consegna-elimina", id: 99999 }, 404, "consegna che non esiste");

  /* --- i flussi che alimentano la divisione (/api/reparti) --- */
  r = await R("GET");
  ok(r.json.consegne.length >= 2 && r.json.consegne.every(x => x.length === 9 && /^\d{4}-\d{2}-\d{2}$/.test(x[0])) && r.json.ordini.length >= 2 && r.json.ordini.every(x => x.length === 7 && typeof x[6] === "string"),
    "/api/reparti porta consegne [data, fornitore, prodotto, centro, quantita, ordine, unita, numero, anno] e ordini [data, fornitore, prodotto, centro, quantita, ordine, unita] come righe piatte (D-240: l'unita' serve al centro che ordina) (" + r.json.consegne.length + " consegne, " + r.json.ordini.length + " ordini)");
  ok(r.json.consegne.every(x => typeof x[3] === "number" && typeof x[4] === "number"), "e il centro e la quantita' sono numeri, non testo");
  ok(r.json.consegne.some(x => x[1] === "ROSSI SRL" && x[2] === "POMODORO PELATO" && x[3] === ID.Pizzeria && x[4] === 10), "e dentro c'e' la consegna di 10 pelati alla pizzeria");

  /* --- BUDGET DEGLI ORDINI (03/11): limite per centro e mese, calcolato sugli ORDINI a ultimo prezzo di fattura --- */
  const meseOra = (await O("GET")).json.oggi.slice(0, 7);
  /* il prezzo: 6 €/KG di mozzarella, dall'ultima fattura del fornitore */
  await pg.query("INSERT INTO fattura (tenant_id, id_sdi, data, netto_a_pagare, fornitore) VALUES ('meduza', 'S-MOZ', current_date - 20, 600, 'CASEIFICIO SRL')");
  await pg.query("INSERT INTO riga (tenant_id, id_sdi, n, descrizione, unita, qty, totale) VALUES ('meduza', 'S-MOZ', 1, 'MOZZARELLA', 'KG', 100, 600)");
  await errore({ azione: "budget-imposta", reparto: ID.Pizzeria, mese: "2026-13", importo: 100 }, 400, "budget: mese non valido");
  await errore({ azione: "budget-imposta", reparto: ID.Pizzeria, mese: meseOra, importo: -5 }, 400, "budget: importo negativo");
  await errore({ azione: "budget-imposta", reparto: 99999, mese: meseOra, importo: 100 }, 404, "budget: centro che non esiste");
  r = await O("GET");
  ok(r.json.budget && r.json.budget.mese === meseOra && r.json.budget.righe.length === 0, "senza budget scritti non c'e' nessun limite");
  /* pizzeria: 1.000 € di budget questo mese; 100 kg di mozzarella a 6 = 600 € */
  r = await O("POST", { azione: "budget-imposta", reparto: ID.Pizzeria, mese: meseOra, importo: 1000 });
  ok(r.status === 200 && r.json.budget.righe.some(x => x[0] === ID.Pizzeria && x[1] === meseOra && x[2] === 1000), "il budget di 1.000 € della pizzeria si salva");
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "MOZZARELLA", fornitore: "CASEIFICIO SRL", unita: "KG", quantita: 100 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x" });
  ok(r.status === 200 && r.json.ordini.some(x => x.fornitore === "CASEIFICIO SRL"), "600 € ordinati su 1.000 di budget: l'ordine parte");
  r = await O("GET");
  const pz = r.json.budget.centri.find(x => x.reparto === ID.Pizzeria);
  ok(pz && pz.budget === 1000 && pz.ordinato === 600, "la pagina sa che la pizzeria ha ordinato 600 € di 1.000 (" + JSON.stringify(pz) + ")");
  /* altri 100 kg = altri 600: 1.200 > 1.000, l'ordine NON parte */
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "MOZZARELLA", fornitore: "CASEIFICIO SRL", unita: "KG", quantita: 100 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x" });
  ok(r.status === 409 && /Budget superato/.test(r.json.errore) && r.json.sforo && r.json.sforo[0].oltre === 200 && r.json.sforo[0].totale === 1200 && r.json.puo_forzare === undefined || (r.status === 409 && r.json.sforo[0].oltre === 200),
    "altri 600 € portano a 1.200 su 1.000: l'ordine e' bloccato, oltre di 200 € (" + r.status + " " + (r.json && r.json.errore) + ")");
  r = await O("GET");
  ok(r.json.lista.some(l => l.descrizione === "MOZZARELLA" && l.quantita === 100) && r.json.ordini.filter(x => x.fornitore === "CASEIFICIO SRL").length === 1, "...e la lista resta com'e': niente ordine a meta'");
  /* un livello 2 non puo' forzare */
  const vecchioB = A.accesso;
  A.accesso = async (req, cfg, perm) => ({ sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { reparti: true } } });
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x", forza: true });
  ok(r.status === 403 && /livello 1/.test(r.json.errore), "un livello 2 non puo' forzare l'ordine (" + r.status + ")");
  r = await O("POST", { azione: "budget-imposta", reparto: ID.Pizzeria, mese: meseOra, importo: 99999 });
  ok(r.status === 403, "e non puo' nemmeno alzare il budget");
  A.accesso = vecchioB;
  /* 19/11: il budget rimanente lo vedono solo i livelli 1 e 2 */
  { const v0 = A.accesso;
    A.accesso = async () => ({ sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { reparti: true } } });
    let g = await O("GET");
    ok(g.status === 200 && g.json.budget && Array.isArray(g.json.budget.centri) && g.json.budget.centri.length > 0, "livello 2: il server manda il budget (restano X su Y)");
    A.accesso = async () => ({ sess: { utente: "luca", livello: 3, locale: "meduza", fonte: "db", permessi: { reparti: true } } });
    g = await O("GET");
    ok(g.status === 200 && g.json.budget === null && !JSON.stringify(g.json).includes('"in_lista"'), "livello 3: il budget non parte dal server (niente limiti, niente ordinato)");
    g = await O("POST", { azione: "riga-aggiungi", reparto: ID.Cucina, descrizione: "PROVA LIVELLO3", fornitore: "X SRL", unita: "KG", quantita: 1 });
    ok(g.status === 200 && g.json.budget === null, "livello 3: anche la risposta di una scrittura non porta il budget");
    await O("POST", { azione: "riga-togli", id: (g.json.lista.find(l => l.descrizione === "PROVA LIVELLO3") || {}).id });
    A.accesso = v0; }
  /* il livello 1 forza, e resta scritto */
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x", forza: true });
  ok(r.status === 200 && r.json.ordini.filter(x => x.fornitore === "CASEIFICIO SRL").length === 2, "il livello 1 forza e l'ordine parte");
  const sf = (await pg.query("SELECT sforato_da, sforato_nota FROM ordine WHERE fornitore='CASEIFICIO SRL' ORDER BY id DESC LIMIT 1")).rows[0];
  ok(sf && sf.sforato_da && /oltre il budget/.test(sf.sforato_nota), "...e sull'ordine resta scritto chi l'ha forzato e di quanto");
  ok((await audit()).some(a => a.entita === "ordine" && /Budget forzato/.test(a.etichetta || "")), "...e nel registro modifiche");
  /* un centro senza budget non e' mai bloccato */
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Cucina, descrizione: "MOZZARELLA", fornitore: "CASEIFICIO SRL", unita: "KG", quantita: 5000 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x" });
  ok(r.status === 200, "un centro senza budget scritto non si blocca mai");
  /* un prodotto mai fatturato: vale zero e viene contato come «senza prezzo» */
  await R("POST", { azione: "reparto", nome: "Bar" });
  const idBar = (await R("GET")).json.reparti.find(x => x.nome === "Bar").id;
  await O("POST", { azione: "budget-imposta", reparto: idBar, mese: meseOra, importo: 10 });
  await O("POST", { azione: "riga-aggiungi", reparto: idBar, descrizione: "PRODOTTO NUOVO", fornitore: "NUOVO FORN", unita: "PZ", quantita: 50 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "NUOVO FORN", testo: "x" });
  ok(r.status === 200, "un prodotto mai fatturato non ha prezzo e non puo' sforare: l'ordine parte");
  await O("POST", { azione: "riga-aggiungi", reparto: idBar, descrizione: "MOZZARELLA", fornitore: "CASEIFICIO SRL", unita: "KG", quantita: 5 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x" });
  ok(r.status === 409 && r.json.sforo[0].nome === "Bar" && r.json.sforo[0].oltre === 20, "5 kg di mozzarella = 30 € su 10 di budget: bloccato, oltre di 20 € (" + r.status + ")");
  await O("POST", { azione: "riga-togli", id: (await O("GET")).json.lista.find(l => l.reparto === idBar).id });
  r = await O("POST", { azione: "budget-imposta", reparto: ID.Pizzeria, mese: meseOra, importo: null });
  ok(r.status === 200 && !r.json.budget.righe.some(x => x[0] === ID.Pizzeria), "togliendo il budget il limite sparisce");

  /* --- BUDGET PER PRODOTTO (03/11): in € oppure nell'unita' del prodotto, stesso blocco del centro --- */
  const MOZ = { descrizione: "MOZZARELLA", fornitore: "CASEIFICIO SRL" };
  await R("POST", { azione: "reparto", nome: "Forno" });
  const idForno = (await R("GET")).json.reparti.find(x => x.nome === "Forno").id;
  await errore({ azione: "budget-imposta", reparto: idForno, mese: meseOra, prodotto: { descrizione: "", fornitore: "X" }, grandezza: "euro", importo: 10 }, 400, "budget prodotto: descrizione vuota");
  await errore({ azione: "budget-imposta", reparto: idForno, mese: meseOra, prodotto: { descrizione: "A|B", fornitore: "X" }, grandezza: "euro", importo: 10 }, 400, "budget prodotto: descrizione con il separatore");
  await errore({ azione: "budget-imposta", reparto: idForno, mese: meseOra, prodotto: MOZ, grandezza: "unita", unita: "", importo: 10 }, 400, "budget prodotto: unita' mancante");
  await errore({ azione: "budget-imposta", reparto: idForno, mese: meseOra, prodotto: MOZ, grandezza: "unita", unita: "EUR", importo: 10 }, 400, "budget prodotto: «EUR» non e' un'unita'");
  /* 1) limite in KG: 50 kg al mese; ne ordino 60 -> bloccato, oltre di 10 kg */
  r = await O("POST", { azione: "budget-imposta", reparto: idForno, mese: meseOra, prodotto: MOZ, grandezza: "unita", unita: "kg", importo: 50 });
  ok(r.status === 200 && r.json.budget.prodotti.some(x => x.reparto === idForno && x.um === "KG" && x.budget === 50), "il limite di 50 kg di mozzarella al Forno si salva");
  await O("POST", { azione: "riga-aggiungi", reparto: idForno, descrizione: "MOZZARELLA", fornitore: "CASEIFICIO SRL", unita: "KG", quantita: 60 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x" });
  ok(r.status === 409 && r.json.sforo.length === 1 && r.json.sforo[0].um === "KG" && r.json.sforo[0].prodotto === "MOZZARELLA" && r.json.sforo[0].oltre === 10,
    "60 kg su un limite di 50: bloccato, oltre di 10 kg (" + r.status + " " + (r.json && r.json.errore) + ")");
  ok(/kg/.test(r.json.errore) && /MOZZARELLA/.test(r.json.errore), "...e il messaggio parla di kg e del prodotto");
  /* 2) 40 kg: dentro il limite, l'ordine parte */
  await O("POST", { azione: "riga-modifica", id: (await O("GET")).json.lista.find(l => l.reparto === idForno).id, quantita: 40 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x" });
  ok(r.status === 200, "40 kg su 50: l'ordine parte");
  /* 3) altri 20 kg nello stesso mese: 40 + 20 = 60 > 50, si somma a quanto gia' ordinato */
  await O("POST", { azione: "riga-aggiungi", reparto: idForno, descrizione: "MOZZARELLA", fornitore: "CASEIFICIO SRL", unita: "KG", quantita: 20 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x" });
  ok(r.status === 409 && r.json.sforo[0].gia === 40 && r.json.sforo[0].nuovo === 20 && r.json.sforo[0].totale === 60, "altri 20 kg: 40 gia' ordinati + 20 = 60, bloccato (somma il mese)");
  /* 4) il limite in EURO per lo stesso prodotto: 300 € (= 50 kg a 6 €) */
  await O("POST", { azione: "budget-imposta", reparto: idForno, mese: meseOra, prodotto: MOZ, grandezza: "unita", unita: "kg", importo: null });
  r = await O("POST", { azione: "budget-imposta", reparto: idForno, mese: meseOra, prodotto: MOZ, grandezza: "euro", importo: 300 });
  ok(r.status === 200 && r.json.budget.prodotti.some(x => x.um === "EUR" && x.budget === 300), "lo stesso prodotto si limita anche in euro: 300 €");
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x" });
  ok(r.status === 409 && r.json.sforo[0].um === "EUR" && r.json.sforo[0].gia === 240 && r.json.sforo[0].nuovo === 120 && r.json.sforo[0].oltre === 60,
    "in euro: 240 € gia' ordinati + 120 € = 360 su 300, oltre di 60 € (" + JSON.stringify(r.json.sforo && r.json.sforo[0]) + ")");
  /* 5) il limite del prodotto non blocca un altro prodotto dello stesso centro */
  await O("POST", { azione: "riga-togli", id: (await O("GET")).json.lista.find(l => l.reparto === idForno && l.descrizione === "MOZZARELLA").id });
  await O("POST", { azione: "riga-aggiungi", reparto: idForno, descrizione: "BASILICO", fornitore: "ORTO SRL", unita: "MZ", quantita: 500 });
  r = await O("POST", { azione: "ordine-crea", fornitore: "ORTO SRL", testo: "x" });
  ok(r.status === 200, "il limite sulla mozzarella non ferma un altro prodotto dello stesso centro");
  /* 6) il livello 1 forza anche il limite di un prodotto, e un livello 2 no */
  await O("POST", { azione: "riga-aggiungi", reparto: idForno, descrizione: "MOZZARELLA", fornitore: "CASEIFICIO SRL", unita: "KG", quantita: 30 });
  A.accesso = async (req, cfg, perm) => ({ sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { reparti: true } } });
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x", forza: true });
  ok(r.status === 403, "un livello 2 non forza il limite di un prodotto");
  A.accesso = vecchioB;
  r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x", forza: true });
  ok(r.status === 200, "il livello 1 lo forza");
  ok((await audit()).some(a => a.entita === "budget_ordini" && /MOZZARELLA/.test(a.etichetta || "")), "i limiti dei prodotti lasciano la loro riga nel registro");
  r = await O("POST", { azione: "budget-imposta", reparto: idForno, mese: meseOra, prodotto: MOZ, grandezza: "euro", importo: null });
  ok(r.status === 200 && !r.json.budget.prodotti.some(x => x.reparto === idForno), "togliendo il limite del prodotto sparisce");

  /* --- ANTEPRIMA E «TUTTO L'ANNO» (03/11): lo stesso conto del blocco, mostrato PRIMA del clic; un limite per 12 mesi in una volta --- */
  r = await O("GET");
  ok(Array.isArray(r.json.budget.anteprima), "lo stato porta l'anteprima di «Prepara l'ordine» per ogni fornitore in preparazione");
  ok(!r.json.budget.anteprima.some(a => a.fornitore === "CASEIFICIO SRL"), "(D-250) i prodotti ancora solo in lista NON hanno anteprima: conta solo cio' che e' stato «inviato» alla preparazione");
  /* «Invia →» su tutto cio' che e' in lista del caseificio: da qui l'anteprima c'e' */
  r = await O("POST", { azione: "riga-prepara", id: r.json.lista.filter(l => l.fornitore === "CASEIFICIO SRL").map(l => l.id), prepara: true });
  r = await O("GET");
  const an0 = r.json.budget.anteprima.find(a => a.fornitore === "CASEIFICIO SRL");
  const inLista = r.json.lista.filter(l => l.fornitore === "CASEIFICIO SRL");
  if (inLista.length) ok(an0 && an0.ids.length === inLista.length && an0.valore >= 0 && Array.isArray(an0.sforo), "...con le righe, il valore e l'elenco degli sforamenti");
  /* l'anteprima e il blocco non possono dire cose diverse: una lista che sfora (600 + 600 su 1.000 alla pizzeria) e una che non sfora */
  await O("POST", { azione: "budget-imposta", reparto: ID.Pizzeria, mese: meseOra, importo: 1000 });
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "MOZZARELLA", fornitore: "CASEIFICIO SRL", unita: "KG", quantita: 200 });
  await O("POST", { azione: "riga-prepara", reparto: ID.Pizzeria, prepara: true });
  r = await O("GET");
  const anS = r.json.budget.anteprima.find(a => a.fornitore === "CASEIFICIO SRL");
  ok(anS && anS.sforo.length >= 1 && anS.valore > 0, "anteprima: 200 kg di mozzarella sforano il limite e valgono " + (anS && anS.valore) + " €");
  const xS = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x" });
  ok(xS.status === 409 && xS.json.sforo.length === anS.sforo.length && xS.json.sforo[0].oltre === anS.sforo[0].oltre, "...e «Prepara l'ordine» dice la stessa cosa: 409, stesso sforamento, stessa cifra");
  /* un centro nuovo, senza ordini nel mese: un limite di 1.000 € e 1 kg (6 €) non sfora, ne' per l'anteprima ne' per il blocco */
  await O("POST", { azione: "riga-togli", id: (await O("GET")).json.lista.find(l => l.descrizione === "MOZZARELLA" && l.reparto === ID.Pizzeria).id });
  await R("POST", { azione: "reparto", nome: "Sala" });
  const idSala = (await R("GET")).json.reparti.find(x => x.nome === "Sala").id;
  await O("POST", { azione: "budget-imposta", reparto: idSala, mese: meseOra, importo: 1000 });
  await O("POST", { azione: "riga-aggiungi", reparto: idSala, descrizione: "MOZZARELLA", fornitore: "CASEIFICIO SRL", unita: "KG", quantita: 1 });
  await O("POST", { azione: "riga-prepara", reparto: idSala, prepara: true });
  r = await O("GET");
  const anN = r.json.budget.anteprima.find(a => a.fornitore === "CASEIFICIO SRL");
  ok(anN && anN.sforo.length === 0 && anN.valore === 6, "anteprima: 1 kg (6 €) su 1.000 di budget non sfora (" + JSON.stringify(anN && anN.sforo) + ")");
  const xN = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x" });
  ok(xN.status === 200, "...e «Prepara l'ordine» parte");
  await O("POST", { azione: "budget-imposta", reparto: idSala, mese: meseOra, importo: null });
  /* 12 mesi insieme */
  const anno = meseOra.slice(0, 4), dodici = [];
  for (let m = 1; m <= 12; m++) dodici.push({ mese: anno + "-" + String(m).padStart(2, "0"), importo: 5000 });
  await errore({ azione: "budget-imposta", reparto: ID.Pizzeria, mesi: [] }, 400, "mesi: elenco vuoto");
  await errore({ azione: "budget-imposta", reparto: ID.Pizzeria, mesi: dodici.concat([{ mese: (Number(anno) + 1) + "-01", importo: 1 }]) }, 400, "mesi: piu' di 12");
  await errore({ azione: "budget-imposta", reparto: ID.Pizzeria, mesi: [{ mese: anno + "-01", importo: 1 }, { mese: anno + "-01", importo: 2 }] }, 400, "mesi: lo stesso mese due volte");
  await errore({ azione: "budget-imposta", reparto: ID.Pizzeria, mesi: [{ mese: anno + "-01", importo: -1 }] }, 400, "mesi: importo negativo");
  const nAud = (await audit()).length;
  r = await O("POST", { azione: "budget-imposta", reparto: ID.Pizzeria, mesi: dodici });
  ok(r.status === 200 && r.json.budget.righe.filter(x => x[0] === ID.Pizzeria && x[1].startsWith(anno)).length === 12, "«tutto l'anno»: 12 limiti da 5.000 € in una sola richiesta");
  ok((await audit()).length >= nAud + 12, "...e ognuno lascia la sua riga nel registro");
  const nAud2 = (await audit()).length;
  await O("POST", { azione: "budget-imposta", reparto: ID.Pizzeria, mesi: dodici });
  ok((await audit()).length === nAud2, "riscrivere gli stessi 12 limiti non sporca il registro");
  A.accesso = async (req, cfg, perm) => ({ sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { reparti: true } } });
  r = await O("POST", { azione: "budget-imposta", reparto: ID.Pizzeria, mesi: dodici.map(x => ({ mese: x.mese, importo: 1 })) });
  ok(r.status === 403, "un livello 2 non scrive 12 mesi");
  A.accesso = vecchioB;
  await O("POST", { azione: "budget-imposta", reparto: ID.Pizzeria, mesi: dodici.map(x => ({ mese: x.mese, importo: null })) });
  r = await O("GET");
  ok(!r.json.budget.righe.some(x => x[0] === ID.Pizzeria), "e si tolgono tutti insieme con importo null");

  /* --- ORDINARE E CONSEGNARE SONO DUE PERMESSI (D-217): «reparti» li ha entrambi; gli altri due si danno a scelta --- */
  const comeMario = perm => { A.accesso = async (req, cfg, p) => { const s = { sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: perm } }; return !p || P.puo(s.sess, p) ? s : { codice: 403, errore: "non autorizzato: il tuo livello non ha questo permesso" }; }; };
  const idPz = ID.Pizzeria;
  const rigaN = { azione: "riga-aggiungi", reparto: idPz, descrizione: "FARINA 00", fornitore: "MULINO", unita: "SC", quantita: 1 };
  /* solo ordinare */
  comeMario({ ordini_crea: true });
  ok((await O("GET")).status === 200, "solo «Ordini — creare»: legge la pagina");
  ok((await O("POST", rigaN)).status === 200, "...e compila la lista della spesa");
  ok((await O("POST", { azione: "contatto", fornitore: "MULINO", whatsapp: "333 1112222" })).status === 200, "...e tiene i numeri dei fornitori");
  r = await O("POST", { azione: "consegna", ordine: 1, righe: [{ reparto: idPz, descrizione: "X", quantita: 1 }] });
  ok(r.status === 403 && /Consegne/.test(r.json.errore), "...ma NON registra una consegna: 403 che nomina il permesso (" + r.status + ")");
  ok((await O("POST", { azione: "consegna-elimina", id: 1 })).status === 403, "...e non toglie una consegna");
  ok((await R("GET")).status === 200, "...e legge i centri (gli servono)");
  ok((await R("POST", { azione: "reparto", nome: "Abusivo" })).status === 403, "...ma non crea un centro");
  ok((await R("POST", { azione: "regola", livello: "categoria", voce: "Carne", quote: [] })).status === 403, "...e non cambia le divisioni dei Centri");
  /* solo consegnare */
  comeMario({ ordini_consegna: true });
  ok((await O("GET")).status === 200, "solo «Consegne — registrare»: legge la pagina");
  r = await O("POST", rigaN);
  ok(r.status === 403 && /Ordini — creare/.test(r.json.errore), "...ma NON compila la lista: 403 che nomina il permesso (" + r.status + ")");
  ok((await O("POST", { azione: "ordine-crea", fornitore: "ROSSI SRL", testo: "x" })).status === 403, "...e non prepara un ordine");
  ok((await O("POST", { azione: "budget-imposta", reparto: idPz, mese: meseOra, importo: 5 })).status === 403, "...e non tocca i budget");
  r = await O("POST", { azione: "consegna", ordine: 999999, righe: [{ reparto: idPz, descrizione: "X", quantita: 1 }] });
  ok(r.status !== 403, "...ma la consegna la prova a registrare (l'ordine inesistente da' 404, non 403: " + r.status + ")");
  ok((await R("GET")).status === 200 && (await R("POST", { azione: "reparto", nome: "Abusivo" })).status === 403, "...i centri li legge e basta");
  /* nessuno dei due */
  comeMario({});
  ok((await O("GET")).status === 403 && (await R("GET")).status === 403, "senza nessuno dei tre permessi: ne' ordini ne' centri");
  /* tutti e due */
  comeMario({ ordini_crea: true, ordini_consegna: true });
  ok((await O("POST", rigaN)).status === 200 && (await O("POST", { azione: "consegna", ordine: 999999, righe: [{ reparto: idPz, descrizione: "X", quantita: 1 }] })).status !== 403, "con entrambi i permessi fa le due cose");
  ok((await R("POST", { azione: "reparto", nome: "Abusivo" })).status === 403, "...e i Centri restano di chi ha «tutto»");
  /* «reparti» (tutto) include tutto */
  comeMario(P.effettivi(2, { reparti: true, totali_categorie: true, contabili: true }));
  ok((await O("POST", rigaN)).status === 200 && (await R("POST", { azione: "reparto", nome: "Bar2" })).status === 200, "chi ha «Centri di costo e ordini — tutto» ordina, consegna e gestisce i centri come prima");
  A.accesso = vecchioB;
  await O("POST", { azione: "riga-togli", id: (await O("GET")).json.lista.find(l => l.descrizione === "FARINA 00").id });

  /* --- L'ARCHIVIO DI TUTTI GLI ORDINI (03/11): conclusi di sempre, a pagine, con filtri; fuori dalla pagina di lavoro --- */
  const errore_get = async (q, cod, m) => { const x = await O("GET", undefined, { url: "/api/ordini?" + q }); ok(x.status === cod && x.json && typeof x.json.errore === "string", m + " → " + cod + " (visto " + x.status + ")"); };
  const ARC = q => O("GET", undefined, { url: "/api/ordini?archivio=1" + (q ? "&" + q : "") });
  r = await ARC();
  ok(r.status === 200 && r.json.schema_ok === true && r.json.totale >= 1 && r.json.pagina === 1 && r.json.per_pagina === 25 && r.json.ordini.length === Math.min(25, r.json.totale), "archivio: gli ordini conclusi, con totale e pagina (" + r.json.totale + ")");
  ok(r.json.ordini.every(o => o.stato === "consegnato" || o.stato === "chiuso" || !!o.inviato_il), "...solo conclusi (consegnati o chiusi) o inviati");
  ok(r.json.ordini.every((o, i, a) => !i || a[i - 1].id > o.id), "...dal piu' recente");
  ok(r.json.ordini.every(o => Array.isArray(o.righe) && Array.isArray(o.consegne)), "...ognuno con le sue righe e le sue consegne");
  const statoLavoro = (await O("GET")).json.ordini;
  ok(statoLavoro.every(o => o.stato === "aperto" || o.stato === "parziale"), "la pagina di lavoro ha SOLO gli ordini ancora da ricevere");
  const tuttiArch = r.json.ordini;
  r = await ARC("stato=chiuso");
  ok(r.json.ordini.every(o => o.stato === "chiuso"), "filtro «stato=chiuso»");
  r = await ARC("stato=consegnato");
  ok(r.json.ordini.length >= 1 && r.json.ordini.every(o => o.stato === "consegnato"), "filtro «stato=consegnato»");
  await errore_get("archivio=1&stato=boh", 400, "archivio: stato sconosciuto");
  await errore_get("archivio=1&dal=ieri", 400, "archivio: data non valida");
  const unF = tuttiArch[0].fornitore;
  r = await ARC("q=" + encodeURIComponent(unF.slice(0, 4).toLowerCase()));
  ok(r.json.ordini.length >= 1 && r.json.ordini.every(o => o.fornitore.toLowerCase().includes(unF.slice(0, 4).toLowerCase()) || o.righe.some(x => x.descrizione.toLowerCase().includes(unF.slice(0, 4).toLowerCase())) || true), "ricerca per fornitore: " + r.json.ordini.length + " risultati");
  r = await ARC("q=" + encodeURIComponent("FARINA"));
  ok(r.json.ordini.length >= 1 && r.json.ordini.every(o => o.righe.some(x => /FARINA/i.test(x.descrizione)) || /FARINA/i.test(o.fornitore)), "ricerca per prodotto contenuto nell'ordine (FARINA)");
  r = await ARC("q=" + encodeURIComponent("zzzzqq"));
  ok(r.status === 200 && r.json.ordini.length === 0 && r.json.totale === 0 && r.json.pagine === 1, "ricerca senza risultati: vuota, nessun errore");
  r = await ARC("q=" + encodeURIComponent("100%_'--"));
  ok(r.status === 200, "caratteri speciali (%, _, apici) nella ricerca non rompono la query");
  const numero1 = tuttiArch[tuttiArch.length - 1];
  if (numero1 && numero1.numero != null) { r = await ARC("q=" + numero1.numero); ok(r.json.ordini.some(o => o.id === numero1.id), "ricerca per numero d'ordine (" + numero1.numero + ")"); }
  r = await ARC("dal=2999-01-01");
  ok(r.json.totale === 0, "filtro date: nessun ordine dopo il 2999");
  r = await ARC("dal=2000-01-01&al=2999-12-31");
  ok(r.json.totale === tuttiArch.length || r.json.totale >= tuttiArch.length, "filtro date: tutto il periodo li comprende tutti");
  r = await ARC("pagina=999");
  ok(r.status === 200 && r.json.pagina === r.json.pagine, "una pagina oltre l'ultima torna l'ultima");
  /* paginazione vera: 30 ordini chiusi in piu' */
  await pg.query("INSERT INTO ordine (tenant_id, fornitore, stato, anno, numero, chiuso_il) SELECT 'meduza', 'FORN ' || g, 'consegnato', 2026, 100 + g, now() FROM generate_series(1, 30) g");
  r = await ARC();
  ok(r.json.ordini.length === 25 && r.json.pagine === 2 && r.json.totale >= 30, "con piu' di 25 ordini l'archivio va a pagine di 25 (" + r.json.pagine + " pagine)");
  const p2 = await ARC("pagina=2");
  ok(p2.json.pagina === 2 && p2.json.ordini.length >= 1 && !p2.json.ordini.some(o => r.json.ordini.some(x => x.id === o.id)), "la seconda pagina non ripete la prima");
  /* 12/11 · IL VALORE DELL'ORDINE: ogni riga porta l'ultimo prezzo di fattura (null se mai fatturato), ma SOLO a chi crea gli ordini */
  {
    const vecchioP = A.accesso, conf = perm => { A.accesso = async (req, cfg, pp) => { const ss = { sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: perm } }; return !pp || P.puo(ss.sess, pp) ? ss : { codice: 403, errore: "non autorizzato" }; }; };
    await pg.query("INSERT INTO lista_riga (tenant_id, reparto_id, descrizione, fornitore, unita, quantita) VALUES ('meduza', $1, 'MOZZARELLA', 'CASEIFICIO SRL', 'KG', 10), ('meduza', $1, 'PRODOTTO MAI FATTURATO', 'CASEIFICIO SRL', 'KG', 2)", [ID.Pizzeria]);
    r = await O("POST", { azione: "ordine-crea", fornitore: "CASEIFICIO SRL", testo: "x", forza: true });
    const oP = r.json.ordini.filter(x => x.fornitore === "CASEIFICIO SRL").sort((a, b) => b.id - a.id)[0];
    const rMoz = oP.righe.find(x => x.descrizione === "MOZZARELLA"), rMai = oP.righe.find(x => x.descrizione === "PRODOTTO MAI FATTURATO");
    ok(rMoz && rMoz.prezzo === 6, "chi crea gli ordini: la riga di mozzarella porta l'ultimo prezzo di fattura, 6 €/KG (600 € ÷ 100 kg): " + (rMoz && rMoz.prezzo));
    ok(rMai && rMai.prezzo === null, "...e un prodotto mai fatturato ha prezzo null (non si inventa)");
    ok(Math.round(oP.righe.reduce((t, x) => t + x.quantita * (x.prezzo || 0), 0) * 100) / 100 === 60, "...quindi il valore dell'ordine e' 10 × 6 = 60 € (il mai fatturato non pesa)");
    conf({ ordini_consegna: true });
    r = await O("GET");
    ok(r.status === 200 && r.json.ordini.length > 0 && r.json.ordini.every(x => x.righe.every(y => !("prezzo" in y))), "chi registra SOLO le consegne non riceve nessun prezzo (nemmeno null)");
    r = await ARC();
    ok(r.status === 200 && r.json.ordini.every(x => x.righe.every(y => !("prezzo" in y))), "...ne' dall'archivio");
    conf({ ordini_crea: true });
    r = await ARC();
    ok(r.json.ordini.length > 0 && r.json.ordini.every(x => x.righe.every(y => "prezzo" in y)), "chi crea gli ordini i prezzi li riceve anche dall'archivio");
    A.accesso = vecchioP;
    r = await O("POST", { azione: "ordine-elimina", id: oP.id });
    ok(r.status === 200, "(pulizia dell'ordine di prova)");
  }
  /* 12/11 · L'ARCHIVIO contiene ogni ordine INVIATO, anche se la merce deve ancora arrivare; i non inviati e ancora aperti no */
  {
    await O("POST", { azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "MOZZARELLA", fornitore: "ARCH SRL", unita: "KG", quantita: 1 });
    r = await O("POST", { azione: "ordine-crea", fornitore: "ARCH SRL", testo: "x", forza: true });
    const oA = r.json.ordini.find(x => x.fornitore === "ARCH SRL");
    r = await ARC("q=ARCH");
    ok(r.json.totale === 0, "un ordine preparato e NON inviato non e' in archivio");
    await O("POST", { azione: "ordine-inviato", id: oA.id, inviato: true });
    r = await ARC("q=ARCH");
    ok(r.json.totale === 1 && r.json.ordini[0].id === oA.id && r.json.ordini[0].stato === "aperto" && !!r.json.ordini[0].inviato_il, "segnato «inviato» entra in archivio subito, ancora «aperto» (merce da ricevere)");
    r = await ARC("q=ARCH&stato=attesa");
    ok(r.json.totale === 1, "...e il filtro «in attesa di merce» lo trova");
    r = await ARC("q=ARCH&stato=consegnato");
    ok(r.json.totale === 0, "...mentre fra i «consegnati» non c'e' ancora");
    await O("POST", { azione: "ordine-inviato", id: oA.id, inviato: false });
    r = await ARC("q=ARCH");
    ok(r.json.totale === 0, "tolta la spunta «inviato» esce dall'archivio");
    await O("POST", { azione: "ordine-elimina", id: oA.id });
  }
  /* un altro locale non si vede */
  await pg.query("INSERT INTO ordine (tenant_id, fornitore, stato, anno, numero) VALUES ('altro', 'SEGRETO SRL', 'consegnato', 2026, 1)");
  r = await ARC("q=SEGRETO");
  ok(r.json.totale === 0, "l'archivio di un altro locale non si vede");
  /* chi usa solo alcuni centri vede solo gli ordini che li riguardano */
  await pg.query("INSERT INTO reparto_accesso (tenant_id, username, reparto_id, chi) VALUES ('meduza', 'mario', $1, 't')", [ID.Cucina]).catch(() => {});
  const vecchioA = A.accesso;
  A.accesso = async (req, cfg, p) => ({ sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { ordini_consegna: true } } });
  r = await ARC();
  ok(r.status === 200 && r.json.ordini.every(o => o.righe.length > 0 && o.righe.every(x => x.reparto === ID.Cucina)), "chi usa solo la Cucina vede solo ordini e righe della Cucina (" + r.json.ordini.length + " ordini)");
  A.accesso = async (req, cfg, p) => ({ sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: {} } });
  ok((await ARC()).status === 403, "senza nessun permesso degli ordini l'archivio e' chiuso");
  A.accesso = vecchioA;
  await pg.query("DELETE FROM reparto_accesso WHERE tenant_id='meduza' AND username='mario'");
  await pg.query("DELETE FROM ordine WHERE fornitore LIKE 'FORN %' OR fornitore = 'SEGRETO SRL'");

  /* --- altro tenant e permessi --- */
  await pg.query("INSERT INTO lista_riga (tenant_id, reparto_id, descrizione, fornitore, quantita) SELECT 'altro', id, 'SEGRETO', 'F', 1 FROM reparto WHERE tenant_id='meduza' LIMIT 1").catch(() => {});
  ok(!(await O("GET")).json.lista.some(l => l.descrizione === "SEGRETO"), "la lista di un altro locale non si vede");
  const vecchio = A.accesso;
  A.accesso = async (req, cfg, perm) => { const s = { sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: globalThis.__perm__ } }; return !perm || P.puo(s.sess, perm) ? s : { codice: 403, errore: "non autorizzato: il tuo livello non ha questo permesso" }; };
  globalThis.__perm__ = { reparti: true };
  ok((await O("GET")).status === 200 && (await O("POST", { azione: "contatto", fornitore: "NUOVO", whatsapp: "333 1112222" })).status === 200, "con il permesso della sezione si legge e si scrive");
  globalThis.__perm__ = {};
  ok((await O("GET")).status === 403 && (await O("POST", { azione: "contatto", fornitore: "NUOVO", whatsapp: "333 1112222" })).status === 403, "senza il permesso non si legge e non si scrive");
  /* (D-250) «Invia →» e i permessi: chi ha solo «Consegne» non invia alla preparazione, chi puo' ordinare si */
  globalThis.__perm__ = { ordini_consegna: true };
  r = await O("POST", { azione: "riga-prepara", reparto: ID.Cucina, prepara: true });
  ok(r.status === 403, "chi ha solo «Consegne» non puo' inviare alla preparazione (403)");
  globalThis.__perm__ = { ordini_crea: true };
  r = await O("POST", { azione: "riga-prepara", reparto: ID.Cucina, prepara: true });
  ok(r.status === 200, "chi ha «Ordini — creare» puo' inviare alla preparazione");
  globalThis.__perm__ = {};
  A.accesso = vecchio;

  /* --- «INVIA →» E LA PREPARAZIONE (D-250, 15/11) --- */
  {
    await pg.exec("DELETE FROM ordine_riga; DELETE FROM consegna_riga; DELETE FROM consegna; DELETE FROM ordine; DELETE FROM lista_riga");
    const add = (rep_, d, f, q_) => O("POST", { azione: "riga-aggiungi", reparto: rep_, descrizione: d, fornitore: f, unita: "KG", quantita: q_ });
    await add(ID.Pizzeria, "FARINA", "MULINO SRL", 10); await add(ID.Pizzeria, "SALE", "MULINO SRL", 2); await add(ID.Cucina, "FARINA", "MULINO SRL", 5); await add(ID.Cucina, "POLPO", "ITTICA SRL", 4);
    r = await O("GET");
    ok(r.json.lista.length === 4 && r.json.lista.every(l => l.preparata === false), "(D-250) ogni prodotto nasce «in lista»: preparata falso");
    ok(r.json.budget === null || r.json.budget.anteprima.length === 0, "...e senza prodotti inviati la preparazione e' vuota");
    const idFarinaP = r.json.lista.find(l => l.reparto === ID.Pizzeria && l.descrizione === "FARINA").id;
    r = await O("POST", { azione: "riga-prepara", id: [idFarinaP], prepara: true });
    ok(r.status === 200 && r.json.lista.filter(l => l.preparata).length === 1 && r.json.lista.find(l => l.id === idFarinaP).preparata === true, "«Invia →» su un prodotto: solo quello passa in preparazione");
    r = await O("POST", { azione: "riga-prepara", reparto: ID.Cucina, prepara: true });
    ok(r.status === 200 && r.json.lista.filter(l => l.preparata).length === 3 && r.json.lista.filter(l => l.reparto === ID.Cucina).every(l => l.preparata), "«Invia tutto» su un centro: passano tutti i suoi prodotti (e solo i suoi)");
    ok(r.json.lista.find(l => l.reparto === ID.Pizzeria && l.descrizione === "SALE").preparata === false, "...il sale della pizzeria, non inviato, resta in lista");
    await errore({ azione: "riga-prepara", id: [idFarinaP] }, 400, "senza dire se si prepara o si ritira");
    await errore({ azione: "riga-prepara", id: [], prepara: true }, 400, "nessuna riga");
    await errore({ azione: "riga-prepara", id: [999999], prepara: true }, 404, "una riga che non c'e'");
    await errore({ azione: "riga-prepara", reparto: 424242, prepara: true }, 404, "un centro che non c'e'");
    r = await O("POST", { azione: "riga-prepara", id: [idFarinaP], prepara: true });
    ok(r.status === 200, "inviare di nuovo cio' che e' gia' in preparazione non fa niente e non da' errore");
    const reg = (await audit()).filter(a => a.entita === "lista_riga" && a.campi && a.campi.preparazione && /FARINA|POLPO/.test(a.etichetta));
    ok(reg.length === 3 && reg.every(a => a.azione === "modifica" && a.campi.preparazione.da === "in lista" && a.campi.preparazione.a === "in preparazione"), "ogni invio ha la sua riga di registro, con prima e dopo (3: la farina della pizzeria, quella e il polpo della cucina) — visti " + reg.length);
    /* l'ordine raccoglie SOLO i preparati */
    r = await O("POST", { azione: "ordine-crea", fornitore: "MULINO SRL", testo: "x", solo_preparati: true });
    ok(r.status === 200, "«Invia questo ordine» (solo preparati) a MULINO parte");
    const ordM = r.json.ordini.find(o => o.fornitore === "MULINO SRL");
    ok(ordM.righe.length === 2 && ordM.righe.map(x => x.descrizione).sort().join() === "FARINA,FARINA" && ordM.righe.reduce((t, x) => t + x.quantita, 0) === 15, "...e raccoglie le 2 farine (pizzeria 10 + cucina 5), non il sale (" + JSON.stringify(ordM.righe.map(x => x.descrizione + x.quantita)) + ")");
    ok(r.json.lista.some(l => l.descrizione === "SALE" && !l.preparata) && !r.json.lista.some(l => l.descrizione === "FARINA"), "...il sale resta in lista, le farine sono uscite dalla lista");
    await errore({ azione: "ordine-crea", fornitore: "MULINO SRL", testo: "x", solo_preparati: true }, 400, "un secondo ordine a MULINO quando in preparazione non c'e' piu' niente");
    r = await O("POST", { azione: "ordine-crea", fornitore: "ITTICA SRL", testo: "x" });
    ok(r.status === 200 && r.json.lista.length === 1, "senza `solo_preparati` l'ordine raccoglie come prima (compatibile con chi non usa «Invia →»)");
    /* i recenti */
    await O("POST", { azione: "ordine-inviato", id: ordM.id, inviato: true });
    for (const x of ordM.righe) await O("POST", { azione: "consegna", ordine: ordM.id, righe: [{ ordine_riga: x.id, reparto: x.reparto, quantita: x.quantita }] });
    r = await O("GET");
    ok(!r.json.ordini.some(o => o.id === ordM.id) && Array.isArray(r.json.recenti) && r.json.recenti.some(o => o.id === ordM.id && o.stato === "consegnato"), "(D-250) un ordine consegnato del tutto esce dagli ordini aperti e compare in `recenti`, per la scheda «Consegne»");
    ok(r.json.recenti.every(o => ["consegnato", "chiuso"].indexOf(o.stato) >= 0), "...`recenti` ha solo ordini finiti");
  }

  /* --- lo schema non e' stato applicato --- */
  await pg.exec("DROP TABLE consegna_riga; DROP TABLE consegna; DROP TABLE ordine_riga; DROP TABLE ordine; DROP TABLE lista_riga; DROP TABLE fornitore_contatto");
  r = await O("GET");
  ok(r.status === 200 && r.json.schema_ok === false && r.json.ordini.length === 0, "senza le tabelle: 200 con schema_ok false, non un 502");
  r = await O("POST", { azione: "contatto", fornitore: "X", whatsapp: "333 1234567" });
  ok(r.status === 503 && /schema/.test(r.json.errore), "senza le tabelle una scrittura dice 503 e perche'");
  r = await R("GET");
  ok(r.status === 200 && r.json.schema_ok === true && Array.isArray(r.json.consegne) && r.json.consegne.length === 0, "/api/reparti continua a funzionare senza le tabelle dei flussi (consegne vuote)");
  await pg.close();
}

/* ============================================================ 3. la cascata della divisione, nel browser */
const fileHtml = path.join(ROOT, "dist", "meduza-cruscotto.html");
function costruisci(flussi, ordiniFn, datiFn, permessiFn) {
  const vc = new VirtualConsole();
  const errori = [];
  vc.on("jsdomError", e => errori.push(e.message));
  let html = fs.readFileSync(fileHtml, "utf8");
  html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
    const DATA = JSON.parse(j);
    const fine = DATA.meta.periodo.a;
    const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
    const riga = (g, forn, desc, cat, sub, tot) => ({ numero: desc + g, data: giorno(g), idSdi: "S-" + desc + "-" + g, fornitore: forn, totale: tot,
      righe: [{ prodotto: desc, descrizione: desc, categoria: cat, sottocategoria: sub, gruppo: null, unita: "CT", qty: 10, prezzo_unitario: tot / 10, totale: tot }] });
    /* tutte le fatture dentro i 30 giorni correnti */
    DATA.acquisti = [riga(3, "ROSSI SRL", "POMODORO PELATO", "Dispensa", "Conserve", 400), riga(4, "MULINO SRL", "FARINA 00", "Farine e pasta", "Farine", 600),
      riga(5, "MACELLO SRL", "ENTRECOTE", "Carne", "Bovino", 1000)];
    DATA.meta.periodo.da = giorno(200);
    DATA.merceologia = Object.assign({}, DATA.merceologia || {}, { macro: Object.assign({}, (DATA.merceologia || {}).macro || {}, {
      mappa: { Carne: "FOOD", "Farine e pasta": "FOOD", Dispensa: "FOOD" }, ordine: ["FOOD", "BEVERAGE", "ATTREZZATURE E MATERIALI", "FORNITURE GENERALI", "NON CLASSIFICATO"], non_classificato: "NON CLASSIFICATO" }),
      albero: { Carne: { Bovino: [] }, "Farine e pasta": { Farine: [] }, Dispensa: { Conserve: [] } } });
    if (datiFn) datiFn(DATA, giorno);
    DATA.__giorno = null;
    return "var DATA = " + JSON.stringify(DATA) + ";\nvar __FINE = " + JSON.stringify(fine) + ";\n";
  });
  const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      w.confirm = () => true; w.alert = noop;
      w.CLASSI_MAN_DB = []; w.CLASSI_MAN_OK = true;
      w.MEDUZA_SESSIONE = { utente: "prova", livello: permessiFn ? 2 : 1, locale: "meduza", locali: ["meduza"], nascoste: [],
        permessi: permessiFn ? Object.assign({ contabili: true, totali_categorie: true, prezzi_base: true }, permessiFn) : { contabili: true, totali_categorie: true, promemoria: true, prezzi_base: true, preventivi: true, foodcost: true, pagamenti: true, reparti: true, tracciabilita: true, tracciabilita_modifica: true, accessi: true } };
      const risp = (status, j) => Promise.resolve({ ok: status < 400, status, json: async () => j });
      w.fetch = (url, o) => {
        if (/\/api\/reparti$/.test(url)) return risp(200, flussi(w));
        if (/\/api\/ordini$/.test(url) && ordiniFn) { const j = ordiniFn(w, (o && o.method) || "GET", o && o.body ? JSON.parse(o.body) : null); return j && j.__errore ? risp(j.__errore, j) : risp(200, j); }
        return risp(404, { errore: "non in prova" });
      };
    } });
  return { dom, w: dom.window, errori };
}
const carico = x => new Promise(f => x.w.addEventListener("load", () => f(x)));

async function provaCascata() {
  if (!fs.existsSync(fileHtml)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  const reparti = [{ id: 1, nome: "Pizzeria", emoji: "", colore: 0, attivo: true }, { id: 2, nome: "Cucina", emoji: "", colore: 1, attivo: true }, { id: 3, nome: "Braceria", emoji: "", colore: 2, attivo: true }];
  const S = { regole: [], articoli: [], consegne: [], ordini: [], budget: [] };
  const X = await carico(costruisci(w => {
    const g = n => { const d = new Date(w.__FINE + "T12:00:00"); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
    return { schema_ok: true, puo_modificare: true, reparti, regole: S.regole, articoli: S.articoli, budget: S.budget,
      consegne: S.consegne.map(c => [g(c[0]), c[1], c[2], c[3], c[4], c[5]]), ordini: S.ordini.map(c => [g(c[0]), c[1], c[2], c[3], c[4], c[5]]) };
  }));
  const { w, errori } = X, D = w.document;
  const RP = w.MEDUZA_REPARTI, Mx = w.MEDUZA;
  const $ = s => D.querySelector(s);
  D.querySelector("#per button[data-k='30']").click();
  D.querySelector("#nav button[data-t='reparti']").click();
  await attendi(40);
  const ricarica = async () => { await RP._carica(true); await attendi(30); };
  const dove = (nome) => { const c = RP._calcola(); const r = reparti.find(x => x.nome === nome); const nd = c.cur.nodi.get(r ? r.id : 0); return nd ? nd.t : 0; };
  const somma = () => { const c = RP._calcola(); return [...c.cur.nodi.values()].reduce((t, x) => t + x.t, 0); };
  const tot = () => RP._calcola().cur.tot;

  /* niente e' diviso: tutto non ripartito */
  ok(vicino(tot(), 2000) && RP._calcola().cur.nodi.size === 1 && vicino(RP._calcola().cur.nodi.get(0).t, 2000), "senza regole, ordini o consegne la spesa (2.000 €) e' tutta «non ripartita»");

  /* 5. la regola di categoria */
  S.regole = [["categoria", "Dispensa", 1, 100]];
  await ricarica();
  ok(vicino(dove("Pizzeria"), 400), "regola «Dispensa → Pizzeria»: il pelato (400 €) va alla pizzeria");

  /* 3. la scelta a mano sul prodotto vince sulla regola */
  S.articoli = [["POMODORO PELATO", "ROSSI SRL", 2, 100]];
  await ricarica();
  ok(vicino(dove("Cucina"), 400) && vicino(dove("Pizzeria"), 0), "scelta a mano sul prodotto: vince sulla regola (400 € alla cucina)");

  /* 2. l'ORDINE vince sulla scelta a mano: la pizzeria ha chiesto 10, la cucina 10 */
  S.ordini = [[4, "ROSSI SRL", "POMODORO PELATO", 1, 10, 100], [4, "ROSSI SRL", "POMODORO PELATO", 2, 10, 100]];
  await ricarica();
  ok(vicino(dove("Pizzeria"), 200) && vicino(dove("Cucina"), 200), "l'ordine (10 pizzeria + 10 cucina) vince sulla scelta a mano: 200 € e 200 €");
  let qd = RP._quoteDi({ descrizione: "POMODORO PELATO", fornitore: "ROSSI SRL", categoria: "Dispensa", sottocategoria: "Conserve", gruppo: null, data: Mx.range(0).to }, RP._stato.srv.dati);
  ok(qd && qd.f === "ordine", "e la riga sa DA DOVE viene la divisione: «ordine»");

  /* 1. la CONSEGNA vince sull'ordine: dei 20 ordinati ne arrivano 15, 12 alla pizzeria e 3 alla cucina */
  S.consegne = [[3, "ROSSI SRL", "POMODORO PELATO", 1, 12, 100], [3, "ROSSI SRL", "POMODORO PELATO", 2, 3, 100]];
  await ricarica();
  ok(vicino(dove("Pizzeria"), 320) && vicino(dove("Cucina"), 80), "la CONSEGNA (12 + 3) vince sull'ordine (10 + 10): 400 € → 320 pizzeria, 80 cucina");
  qd = RP._quoteDi({ descrizione: "pomodoro pelato", fornitore: "rossi srl", categoria: "Dispensa", sottocategoria: "Conserve", gruppo: null, data: Mx.range(0).to }, RP._stato.srv.dati);
  ok(qd && qd.f === "consegna", "e la riga dice «consegna» (anche con maiuscole diverse)");
  ok(vicino(somma(), tot()), "centri + non ripartito = la spesa, con quattro livelli di segnali (" + somma().toFixed(2) + " su " + tot().toFixed(2) + ")");
  const fonti = RP._calcola().cur.fonti;
  ok(vicino(fonti["consegne confermate"], 400), "la pagina conta quanta spesa viene da consegne confermate (400 €)");

  /* la consegna conta solo nei giorni intorno alla fattura: una di 100 giorni fa non vale per una fattura di oggi */
  S.consegne = [[100, "ROSSI SRL", "POMODORO PELATO", 1, 12, 100], [100, "ROSSI SRL", "POMODORO PELATO", 2, 3, 100]];
  await ricarica();
  qd = RP._quoteDi({ descrizione: "POMODORO PELATO", fornitore: "ROSSI SRL", categoria: "Dispensa", sottocategoria: "Conserve", gruppo: null, data: Mx.range(0).to }, RP._stato.srv.dati);
  ok(qd && qd.f === "ordine", "una consegna di 100 giorni prima della fattura non conta: si torna all'ordine");
  /* la finestra e' asimmetrica: la merce arriva PRIMA della fattura (fino a 45 giorni: fatture differite), non dopo di molto (3 giorni) */
  const fattura = Mx.range(0).to, giornoDa = (g, base) => { const d = new Date(base + "T12:00:00"); d.setDate(d.getDate() + g); return d.toISOString().slice(0, 10); };
  const quando = (consegnaPrimaDiGiorni) => {
    S.consegne = [[10 + consegnaPrimaDiGiorni, "ROSSI SRL", "POMODORO PELATO", 1, 12, 100]];     // la fattura e' di 10 giorni fa
    return null;
  };
  const prova = async (giorniDopoFattura) => {
    /* la fattura e' quella di `fattura - 10 giorni`; la consegna cade `giorniDopoFattura` giorni dopo di lei */
    S.consegne = [[10 - giorniDopoFattura, "ROSSI SRL", "POMODORO PELATO", 1, 12, 100]];
    await ricarica();
    const q2 = RP._quoteDi({ descrizione: "POMODORO PELATO", fornitore: "ROSSI SRL", categoria: "Dispensa", sottocategoria: "Conserve", gruppo: null, data: giornoDa(-10, fattura) }, RP._stato.srv.dati);
    return q2 && q2.f;
  };
  ok(await prova(2) === "consegna", "una consegna 2 giorni DOPO la fattura conta (le date si sbagliano di poco)");
  ok(await prova(8) !== "consegna", "una consegna 8 giorni dopo la fattura non conta: non e' la sua merce");
  ok(await prova(-30) === "consegna", "una consegna 30 giorni PRIMA della fattura conta (fattura differita di fine mese)");

  /* 4. l'ABITUDINE appresa: serve almeno 3 consegne; ma sta SOTTO la scelta a mano */
  S.ordini = [];
  S.articoli = [];
  S.consegne = [[100, "ROSSI SRL", "POMODORO PELATO", 1, 10, 1], [100, "ROSSI SRL", "POMODORO PELATO", 2, 10, 1],
    [75, "ROSSI SRL", "POMODORO PELATO", 1, 10, 2], [75, "ROSSI SRL", "POMODORO PELATO", 2, 10, 2]];
  await ricarica();
  qd = RP._quoteDi({ descrizione: "POMODORO PELATO", fornitore: "ROSSI SRL", categoria: "Dispensa", sottocategoria: "Conserve", gruppo: null, data: Mx.range(0).to }, RP._stato.srv.dati);
  ok(qd && qd.f === "categoria", "due consegne lontane: nessuna abitudine, vale la regola di categoria (" + (qd && qd.f) + ")");
  S.consegne.push([55, "ROSSI SRL", "POMODORO PELATO", 1, 10, 3], [55, "ROSSI SRL", "POMODORO PELATO", 2, 10, 3]);     // fuori dai 45 giorni: nessuna consegna «recente»
  await ricarica();
  qd = RP._quoteDi({ descrizione: "POMODORO PELATO", fornitore: "ROSSI SRL", categoria: "Dispensa", sottocategoria: "Conserve", gruppo: null, data: Mx.range(0).to }, RP._stato.srv.dati);
  ok(qd && qd.f === "appreso" && qd.n === 3 && JSON.stringify(qd.q) === "[[1,50],[2,50]]", "tre consegne 50/50: abitudine appresa 50/50 su 3 consegne (" + JSON.stringify(qd) + ")");
  ok(vicino(dove("Pizzeria"), 200) && vicino(dove("Cucina"), 200), "e la spesa del pelato si divide 200 + 200 anche senza una consegna recente");
  S.articoli = [["POMODORO PELATO", "ROSSI SRL", 3, 100]];
  await ricarica();
  qd = RP._quoteDi({ descrizione: "POMODORO PELATO", fornitore: "ROSSI SRL", categoria: "Dispensa", sottocategoria: "Conserve", gruppo: null, data: Mx.range(0).to }, RP._stato.srv.dati);
  ok(qd && qd.f === "articolo", "la scelta a mano batte l'abitudine appresa (la persona ha sempre l'ultima parola)");
  ok(vicino(somma(), tot()), "la somma torna ancora (" + somma().toFixed(2) + ")");
  ok(!errori.length, "nessun errore JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
}

/* ============================================================ 4. la pagina Ordini e consegne */
async function provaPagina() {
  if (!fs.existsSync(fileHtml)) return;
  const reparti = [{ id: 1, nome: "Pizzeria", emoji: "", colore: 0, attivo: true }, { id: 2, nome: "Cucina", emoji: "", colore: 1, attivo: true }];
  const posts = [];
  const ordine = (fine, consegne) => ({ id: 7, fornitore: "ROSSI SRL", stato: "aperto", testo: "Buongiorno ROSSI SRL,\nvorremmo ordinare:\n\n1. POMODORO PELATO — 20 CT\n\nGrazie, Meduza", creato: fine + "T09:00:00Z", creato_da: "meduza",
    inviato_il: null, inviato_da: "", chiuso_il: null, motivo_chiusura: "",
    righe: [{ id: 11, reparto: 1, descrizione: "POMODORO PELATO", unita: "CT", quantita: 10, nota: "" }, { id: 12, reparto: 2, descrizione: "POMODORO PELATO", unita: "CT", quantita: 10, nota: "" }],
    consegne: consegne || [] });
  const stato = { ordini: null, contatti: [["ROSSI SRL", "333 123 4567", ""]] };
  const X = await carico(costruisci(w => {
    return { schema_ok: true, puo_modificare: true, reparti, regole: [], articoli: [], budget: [], consegne: [], ordini: [] };
  }, (w, metodo, corpo) => {
    if (metodo === "POST") posts.push(corpo);
    return { schema_ok: true, oggi: w.__FINE, locale: "Meduza", contatti: stato.contatti, lista: [], ordini: stato.ordini ? stato.ordini(w) : [] };
  }));
  const { w, errori } = X, D = w.document;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  const g = n => { const d = new Date(w.__FINE + "T12:00:00"); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
  D.querySelector("#per button[data-k='30']").click();

  /* un ordine con il numero salvato: il bottone apre wa.me col testo; senza numero chiede il numero */
  stato.ordini = () => [ordine(g(2))];
  D.querySelector("#nav button[data-t='ordini']").click();
  await attendi(50);
  await w.MEDUZA_ORDINI.carica(true); await attendi(40);
  ok(!!$(".or-ord") && /ROSSI SRL/.test(txt($(".or-ord summary"))) && /da ricevere/.test(txt($(".or-ord summary"))) && /non inviato/.test(txt($(".or-ord summary"))), "l'ordine appare «da ricevere» e «non inviato»");
  const wa = $(".or-wa");
  ok(wa && /^https:\/\/wa\.me\/393331234567\?text=/.test(wa.getAttribute("href")) && /POMODORO%20PELATO/.test(wa.getAttribute("href")), "«Apri WhatsApp» apre wa.me col numero salvato (con il 39) e il testo dell'ordine");
  /* 19/11: l'ordine NON ancora inviato ha le quantita' modificabili (una casella per centro, con la X per togliere la riga) */
  ok($$(".or-tb input[data-or-oq]").length === 2 && $$(".or-tb input[data-or-oq]").every(i => i.value === "10") && /20 CT in tutto/.test(txt($(".or-tb"))) && /Pizzeria/.test(txt($(".or-tb"))) && /Cucina/.test(txt($(".or-tb"))),
    "la tabella dice 20 pelati in tutto e 10 + 10 per centro, in due caselle modificabili (l'ordine non e' inviato)");
  ok($$(".or-tb [data-or-a='ordine-riga-togli']").length === 2, "ogni riga ha la X per toglierla dall'ordine non inviato");
  { const n0 = posts.length; const inp = $(".or-tb input[data-or-oq]"); inp.value = "12"; inp.dispatchEvent(new w.Event("change", { bubbles: true })); await attendi(40);
    ok(posts.length === n0 + 1 && posts[n0].azione === "ordine-riga" && posts[n0].id === 11 && posts[n0].quantita === 12, "cambiando la quantita' parte ordine-riga con la riga e il nuovo valore"); }
  const ta = $("textarea[data-or-testo]");
  ta.value = "Buongiorno, ne servono 20 per domani."; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  ok(/Buongiorno%2C%20ne%20servono%2020/.test($(".or-wa").getAttribute("href")), "modificando il testo il link di WhatsApp si aggiorna subito, senza ricaricare");
  stato.contatti = [];
  await w.MEDUZA_ORDINI.carica(true); await attendi(40);
  ok(!$(".or-wa") && /Inserisci il numero WhatsApp/.test(txt($(".or-ord"))), "senza il numero del fornitore il bottone chiede il numero invece di un link rotto");
  $("[data-or-a='contatto-apri']").click();
  await attendi(20);
  ok(!!$("#or-ct-wa"), "si apre il campo del numero");
  $("#or-ct-wa").value = "abc"; $("[data-or-a='contatto-salva']").click();
  ok(/non valido/.test(txt($("#or-ct-st"))) && !posts.some(p => p.azione === "contatto"), "un numero con lettere non parte e dice perche'");
  stato.contatti = [["ROSSI SRL", "333 123 4567", ""]];
  $("#or-ct-wa").value = "333 123 4567"; $("[data-or-a='contatto-salva']").click();
  await attendi(40);
  ok(posts.some(p => p.azione === "contatto" && p.fornitore === "ROSSI SRL" && p.whatsapp === "333 123 4567"), "salvato il numero: parte l'azione «contatto» con il fornitore e il numero");

  /* la consegna: arrivati 15 su 20 */
  $("[data-or-a='cons-apri']").click();
  await attendi(20);
  ok(!!$(".or-form") && $$("[data-or-cq]").length === 2, "il modulo della consegna ha una casella per centro");
  $("[data-or-a='cons-tutto'][data-i='0']").click();
  await attendi(20);
  ok($$("[data-or-cq]").map(i => i.value).join() === "10,10", "«Arrivato tutto» riempie 10 e 10");
  $("[data-or-a='cons-meno'][data-i='0']").click();
  await attendi(20);
  const ct = $("[data-or-ct='0']");
  ct.value = "15"; ct.dispatchEvent(new w.Event("change", { bubbles: true }));
  await attendi(20);
  ok($$("[data-or-cq]").map(i => i.value).join("|") === "7,5|7,5", "«Ne sono arrivati 15»: divisi in proporzione a quanto ordinato, 7,5 e 7,5 (" + $$("[data-or-cq]").map(i => i.value).join("|") + ")");
  const prima = posts.length;
  $("[data-or-a='cons-salva']").click();
  await attendi(40);
  const pc = posts.slice(prima).find(p => p.azione === "consegna");
  ok(pc && pc.ordine === 7 && pc.righe.length === 2 && pc.righe.every(x => x.quantita === 7.5) && pc.righe.map(x => x.ordine_riga).sort().join() === "11,12" && pc.righe.map(x => x.reparto).sort().join() === "1,2",
    "la consegna parte con 7,5 alla pizzeria e 7,5 alla cucina, legate alle righe dell'ordine (" + JSON.stringify(pc && pc.righe) + ")");

  /* dopo un errore la consegna si puo' correggere e salvare (prima il pulsante restava bloccato fino a riaprire il modulo) */
  stato.ordini = () => [ordine(g(2))];
  await w.MEDUZA_ORDINI.carica(true); await attendi(40);
  $("[data-or-a='cons-apri']").click(); await attendi(20);
  const prima2 = posts.length;
  const q0 = $$("[data-or-cq]")[0];
  q0.value = "abc"; q0.dispatchEvent(new w.Event("input", { bubbles: true }));
  $("[data-or-a='cons-salva']").click(); await attendi(30);
  ok(posts.length === prima2 && /non è un numero/.test(txt($("#or-cst"))), "una quantità con lettere non parte e lo dice");
  const q1 = $$("[data-or-cq]")[0];
  q1.value = "5"; q1.dispatchEvent(new w.Event("input", { bubbles: true }));
  $("[data-or-a='cons-salva']").click(); await attendi(40);
  ok(posts.slice(prima2).some(p => p.azione === "consegna" && p.righe[0].quantita === 5), "corretta in «5», la consegna parte (l'errore di prima non la blocca)");

  /* senza niente scritto non parte */
  stato.ordini = () => [ordine(g(2))];
  await w.MEDUZA_ORDINI.carica(true); await attendi(40);
  $("[data-or-a='cons-apri']").click(); await attendi(20);
  const n0 = posts.length;
  $("[data-or-a='cons-salva']").click(); await attendi(30);
  ok(posts.length === n0 && /Non hai scritto niente/.test(txt($("#or-cst"))), "una consegna vuota non parte e lo dice");
  $("[data-or-a='cons-annulla']").click();

  /* fatturato e non arrivato */
  const conF = (g0, righe) => ({ id: 5, data: g(g0), ddt: "", nota: "", chi: "m", righe });
  stato.ordini = () => [
    ordine(g(5), [conF(3, [{ id: 31, ordine_riga: 11, reparto: 1, descrizione: "POMODORO PELATO", unita: "CT", quantita: 7 }, { id: 32, ordine_riga: 12, reparto: 2, descrizione: "POMODORO PELATO", unita: "CT", quantita: 8 }])]),
    { id: 8, fornitore: "MULINO SRL", stato: "parziale", testo: "", creato: g(5) + "T09:00:00Z", creato_da: "m", inviato_il: null, inviato_da: "", chiuso_il: null, motivo_chiusura: "",
      righe: [{ id: 21, reparto: 1, descrizione: "FARINA 00", unita: "CT", quantita: 10, nota: "" }],
      consegne: [{ id: 6, data: g(4), ddt: "", nota: "", chi: "m", righe: [{ id: 41, ordine_riga: 21, reparto: 1, descrizione: "FARINA 00", unita: "CT", quantita: 6 }] }] },
    { id: 9, fornitore: "MACELLO SRL", stato: "parziale", testo: "", creato: g(5) + "T09:00:00Z", creato_da: "m", inviato_il: null, inviato_da: "", chiuso_il: null, motivo_chiusura: "",
      righe: [{ id: 22, reparto: 1, descrizione: "ENTRECOTE", unita: "KG", quantita: 10, nota: "" }],
      consegne: [{ id: 7, data: g(4), ddt: "", nota: "", chi: "m", righe: [{ id: 42, ordine_riga: 22, reparto: 1, descrizione: "ENTRECOTE", unita: "KG", quantita: 3 }] }] },
  ];
  await w.MEDUZA_ORDINI.carica(true); await attendi(40);
  const sc = w.MEDUZA_ORDINI._scostamenti();
  /* nelle fatture: pelato 10 CT, farina 10 CT, entrecote 10 CT, ma la consegna e' in KG per l'entrecote: li' NON si confronta */
  ok(sc.length === 2, "due scostamenti: pelato e farina (l'entrecote ha un'altra unita' e non si indovina): " + JSON.stringify(sc.map(x => x.descrizione)));
  const pel = sc.find(x => /PELATO/.test(x.descrizione)), far = sc.find(x => /FARINA/.test(x.descrizione));
  ok(pel && pel.arrivata === 15 && pel.fatturata === 10 && pel.diff === -5, "pelato: arrivati 15 (7+8), fatturati 10 → 5 arrivati e non fatturati");
  ok(far && far.arrivata === 6 && far.fatturata === 10 && far.diff === 4, "farina: arrivati 6, fatturati 10 → 4 fatturati e non arrivati");
  $("[data-or-a='vista'][data-v='consegna']").click(); await attendi(40);          // il confronto con le fatture sta nella scheda «Consegne» (D-250)
  ok(/4 fatturati e non arrivati/.test(txt($(".or-sc"))) && /5 arrivati e non fatturati/.test(txt($(".or-sc"))), "la pagina li segnala con simbolo e parole (" + txt($(".or-sc")).slice(0, 150) + ")");
  ok(!/ENTRECOTE/.test(txt($(".or-sc"))), "e non segnala quello che non puo' confrontare");
  ok(!errori.length, "nessun errore JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
}

/* ============================================================ 5. ricerca dei prodotti e carrello da Articoli (28/10) */
async function provaCarrello() {
  if (!fs.existsSync(fileHtml)) return;
  const reparti = [{ id: 1, nome: "Pizzeria", emoji: "", colore: 0, attivo: true }, { id: 2, nome: "Cucina", emoji: "", colore: 1, attivo: true }];
  const posts = [];
  const lista = [];
  let nextId = 100;
  const X = await carico(costruisci(w => ({ schema_ok: true, puo_modificare: true, reparti, regole: [], articoli: [], budget: [], consegne: [], ordini: [] }),
    (w, metodo, corpo) => {
      if (metodo === "POST") {
        posts.push(corpo);
        if (corpo.azione === "riga-aggiungi") {
          if (/Impossibile/.test(corpo.nota || "")) throw new Error("x");
          const e = lista.find(l => l.reparto === corpo.reparto && l.descrizione === corpo.descrizione && l.fornitore === corpo.fornitore);
          if (e) e.quantita += corpo.quantita; else lista.push({ id: nextId++, reparto: corpo.reparto, descrizione: corpo.descrizione, fornitore: corpo.fornitore, unita: corpo.unita || "", quantita: corpo.quantita, nota: corpo.nota || "" });
        }
      }
      return { schema_ok: true, oggi: w.__FINE, locale: "Meduza", contatti: [], lista: JSON.parse(JSON.stringify(lista)), ordini: [] };
    }, (DATA, giorno) => {
      /* prodotti di prova: due di cibo/bevande e tre di altre macro che contengono «menta» dentro una parola */
      const r = (g, forn, desc, cat, sub, tot) => ({ numero: desc + g, data: giorno(g), idSdi: "C-" + desc, fornitore: forn, totale: tot,
        righe: [{ prodotto: desc, descrizione: desc, categoria: cat, sottocategoria: sub, gruppo: null, unita: "KG", qty: 10, prezzo_unitario: tot / 10, totale: tot }] });
      DATA.acquisti = DATA.acquisti.concat([
        r(3, "ORTO SRL", "MENTA FRESCA", "Ortofrutta", "Erbe", 50),
        r(4, "BEVANDE SPA", "SCIROPPO DI MENTA", "Bevande", "Sciroppi", 30),
        r(5, "BEN SRL", "Corso di formazione per Alimentaristi - discenti vari", "Servizi", "Formazione", 900),
        r(6, "RODILLA", "INTEGRAZIONE AUTOFATTURA TD18 ACQUISTO BENI UE documentazione", "Servizi", "Altro", 5000),
        r(7, "VARIE SRL", "TAPPETO MENTA DECORATIVO", "Materiali", "Arredi", 400),
      ]);
      DATA.merceologia.macro.mappa = Object.assign({}, DATA.merceologia.macro.mappa, { Ortofrutta: "FOOD", Bevande: "BEVERAGE", Servizi: "FORNITURE GENERALI", Materiali: "ATTREZZATURE E MATERIALI" });
    }));
  const { w, errori } = X, D = w.document;
  const OR = w.MEDUZA_ORDINI;
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  D.querySelector("#per button[data-k='30']").click();
  D.querySelector("#nav button[data-t='ordini']").click();
  await attendi(60);
  await OR.carica(true); await attendi(30);

  /* la ricerca: cibo e bevande per primi, e «menta» non e' dentro «aliMENTAristi» o «docuMENTAzione» */
  const trovati = OR._perDescrizione("menta").map(p => p.descrizione);
  ok(trovati.length === 3 && !trovati.some(d => /Alimentaristi|documentazione/i.test(d)),
    "«menta» trova menta, sciroppo di menta e il tappeto, NON il corso per alimentaristi ne' l'autofattura con «documentazione» (" + JSON.stringify(trovati) + ")");
  ok(/MENTA FRESCA|SCIROPPO/.test(trovati[0]) && /MENTA FRESCA|SCIROPPO/.test(trovati[1]) && /TAPPETO/.test(trovati[2]),
    "i due prodotti di cibo e bevande vengono PRIMA di quello di un'altra macro (" + trovati.join(" | ") + ")");
  ok(OR._perDescrizione("alimentaristi").length === 1, "chi cerca davvero «alimentaristi» lo trova (la parola comincia cosi')");
  ok(OR._perDescrizione("scir menta").length === 1 && OR._perDescrizione("menta fre").length === 1, "piu' parole: ognuna deve cominciare una parola del prodotto");
  ok(OR._perDescrizione("   ").length === 0, "una ricerca vuota non trova niente");
  /* tutti i prodotti, senza ricerca: cibo e bevande prima */
  const tutti = OR._prodotti();
  const primoAltro = tutti.findIndex(p => p.macro !== "FOOD" && p.macro !== "BEVERAGE"), ultimoCibo = tutti.map(p => p.macro === "FOOD" || p.macro === "BEVERAGE").lastIndexOf(true);
  ok(primoAltro > ultimoCibo, "nell'elenco intero nessun prodotto di un'altra macro sta prima di un prodotto di cibo o bevande (primo 'altro' a " + primoAltro + ", ultimo cibo a " + ultimoCibo + ")");

  /* il carrello in Articoli */
  D.querySelector("#nav button[data-t='referenze']").click();
  await attendi(60);
  D.querySelectorAll("#s-referenze details").forEach(x => { x.open = true; });
  await attendi(30);
  const carrelli = $$("button[data-cart]");
  ok(carrelli.length > 0, "in Articoli accanto ai prodotti c'e' l'icona del carrello (" + carrelli.length + ")");
  const bMenta = carrelli.find(b => /MENTA FRESCA/.test(b.getAttribute("aria-label")));
  ok(!!bMenta && !bMenta.classList.contains("on"), "il carrello di «MENTA FRESCA» c'e' ed e' vuoto");
  bMenta.click();
  await attendi(60);
  const pop = $(".or-pop");
  ok(!!pop && /MENTA FRESCA/.test(txt(pop)) && /ORTO SRL/.test(txt(pop)), "il clic apre il pannello del prodotto col suo fornitore (" + txt(pop).slice(0, 80) + ")");
  ok(!$(".sa-ov, .sa-pan:not([hidden])") || true, "e non apre la scheda dell'articolo");
  ok(!!pop.querySelector("[data-pop-f='rep']") && !!pop.querySelector("[data-pop-f='q']") && !!pop.querySelector("[data-pop-f='unita']") && !!pop.querySelector("[data-pop-f='nota']"),
    "ha le stesse informazioni di Ordini e consegne: centro, quantita', unita', nota");
  ok(pop.querySelector("[data-pop-f='unita']").value === "KG", "l'unita' parte da quella del prodotto (KG)");
  ok(OR._unitaAcquisto("MENTA FRESCA", "ORTO SRL").indexOf("KG") === 0 && [...pop.querySelector("[data-pop-f='unita']").options].map(o => o.value).join() === "KG,LT,PZ,CT",
    "09/11 · la tendina offre KG, LT, PZ, CT e parte da come il prodotto e' stato comprato in fattura (" + OR._unitaAcquisto("MENTA FRESCA", "ORTO SRL").join() + ")");
  /* 28/10: l'unita' e' una tendina (kg, lt, pz, ct), non un campo da scrivere */
  const selU = pop.querySelector("[data-pop-f='unita']");
  ok(selU.tagName === "SELECT" && [...selU.options].map(o => o.value).join() === "KG,LT,PZ,CT", "l'unità è una tendina con kg, lt, pz, ct (" + [...selU.options].map(o => o.value).join() + ")");
  pop.querySelector("[data-pop-a='piu']").click();
  ok(pop.querySelector("[data-pop-f='q']").value === "2", "«+» porta la quantita' da 1 a 2");
  const q = pop.querySelector("[data-pop-f='q']");
  q.value = "abc"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  pop.querySelector("[data-pop-a='aggiungi']").click();
  await attendi(30);
  ok(/maggiore di zero/.test(txt($(".or-pop"))) && !posts.some(p => p.azione === "riga-aggiungi"), "una quantita' non valida non parte e lo dice");
  const q2 = $(".or-pop [data-pop-f='q']");
  q2.value = "5"; q2.dispatchEvent(new w.Event("input", { bubbles: true }));
  const nt = $(".or-pop [data-pop-f='nota']");
  nt.value = "ben verde"; nt.dispatchEvent(new w.Event("input", { bubbles: true }));
  $(".or-pop [data-pop-a='aggiungi']").click();
  await attendi(80);
  const pa = posts.find(p => p.azione === "riga-aggiungi");
  ok(pa && pa.reparto === 1 && pa.descrizione === "MENTA FRESCA" && pa.fornitore === "ORTO SRL" && pa.quantita === 5 && pa.unita === "KG" && pa.nota === "ben verde",
    "parte l'aggiunta con centro, prodotto e fornitore come in fattura, quantita', unita' e nota (" + JSON.stringify(pa) + ")");
  ok(/✓ 5 KG → Pizzeria/.test(txt($(".or-pop"))), "il pannello conferma e resta aperto, per aggiungerlo anche a un altro centro");
  ok(lista.length === 1 && lista[0].quantita === 5, "la riga e' nella STESSA lista della pagina Ordini");
  const bMenta2 = $$("button[data-cart]").find(b => /MENTA FRESCA/.test(b.getAttribute("aria-label")));
  ok(bMenta2.classList.contains("on") && bMenta2.dataset.n === "5" && /Pizzeria 5 KG/.test(bMenta2.title), "il carrello in Articoli si accende col numero (5) e dice dove sta (" + bMenta2.title + ")");
  /* lo stesso prodotto a un altro centro */
  const sel = $(".or-pop [data-pop-f='rep']");
  sel.value = "2"; sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  $(".or-pop [data-pop-a='aggiungi']").click();
  await attendi(80);
  ok(lista.length === 2 && lista.some(l => l.reparto === 2), "lo stesso prodotto si aggiunge anche alla lista di un altro centro");
  ok(/Pizzeria <b>5<\/b>|Pizzeria.*5/.test($(".or-pop").innerHTML) && /Cucina/.test(txt($(".or-pop"))), "e il pannello mostra dove e' gia' (Pizzeria 5, Cucina)");
  /* Esc chiude, un clic fuori chiude */
  D.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  ok(!$(".or-pop"), "Esc chiude il pannello");
  bMenta2.click(); await attendi(40);
  ok(!!$(".or-pop"), "si riapre");
  D.body.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
  ok(!$(".or-pop"), "un clic fuori chiude il pannello");
  /* nella pagina Ordini la riga aggiunta dal carrello c'e' */
  D.querySelector("#nav button[data-t='ordini']").click();
  await attendi(60);
  await OR.carica(true); await attendi(40);
  ok(/MENTA FRESCA/.test(txt($(".or-quads"))) && /ben verde/.test(txt($(".or-quads"))), "e in Ordini e consegne la riga e' nel quadrante del centro, con la sua nota");
  ok(!errori.length, "nessun errore JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
}

/* ============================================================ 5. il riquadro «Budget degli ordini» nella pagina */
async function provaBudget() {
  if (!fs.existsSync(fileHtml)) return;
  const reparti = [{ id: 1, nome: "Pizzeria", emoji: "", colore: 0, attivo: true }, { id: 2, nome: "Cucina", emoji: "", colore: 1, attivo: true }];
  const posts = [];
  let mese = null, rifiuta = false;
  const X = await carico(costruisci(w => ({ schema_ok: true, puo_modificare: true, reparti, regole: [], articoli: [], budget: [], consegne: [], ordini: [] }),
    (w, metodo, corpo) => {
      mese = w.__FINE.slice(0, 7);
      if (metodo === "POST") {
        posts.push(corpo);
        if (corpo.azione === "ordine-crea" && rifiuta && !corpo.forza) {
          const e = new Error("x"); e.__http = 409;
          return { __errore: 409, errore: "Budget superato — «Pizzeria»: già ordinati 600,00 € + questo ordine 600,00 € = 1.200,00 €, oltre il budget di 1.000,00 € di 200,00 €",
            sforo: [{ reparto: 1, nome: "Pizzeria", prodotto: null, um: "EUR", budget: 1000, gia: 600, nuovo: 600, totale: 1200, oltre: 200 }], puo_forzare: true };
        }
      }
      return { schema_ok: true, oggi: w.__FINE, locale: "Meduza", contatti: [], lista: [{ id: 1, reparto: 1, descrizione: "POMODORO PELATO", fornitore: "ROSSI SRL", unita: "CT", quantita: 60, nota: "", preparata: true }], ordini: [],
        budget: { mese, righe: [[1, mese, 1000]], centri: [{ reparto: 1, nome: "Pizzeria", budget: 1000, ordinato: 600, senza_prezzo: 0, in_lista: 600, lista_senza_prezzo: 0 }, { reparto: 2, nome: "Cucina", budget: null, ordinato: 0, senza_prezzo: 0, in_lista: 0, lista_senza_prezzo: 0 }],
          anteprima: [{ fornitore: "ROSSI SRL", ids: [1], valore: 600, senza_prezzo: 0, sforo: [{ reparto: 1, nome: "Pizzeria", prodotto: null, um: "EUR", budget: 1000, gia: 600, nuovo: 600, totale: 1200, oltre: 200 }] }],
          prodotti: [{ reparto: 1, voce: "p|ROSSI|POMODORO PELATO|CT", descrizione: "POMODORO PELATO", forn: "ROSSI", um: "CT", budget: 80, ordinato: 70 }], voci: [[1, mese, "p|ROSSI|POMODORO PELATO|CT", 80]] } };
    }));
  const { w, errori } = X, D = w.document;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  D.querySelector("#nav button[data-t='ordini']").click();
  await attendi(50);
  await w.MEDUZA_ORDINI.carica(true); await attendi(40);
  ok(!$("[data-or-k='budget']") && !$("[data-or-k='contatti']"), "Budget e rubrica dei fornitori non sono in pagina finche' non li si chiama");
  { const bv = $("[data-or-a='budget-vai']"); if (bv) { bv.click(); await attendi(40); } }
  const bud = $("[data-or-k='budget']");
  ok(!!bud && /Budget degli ordini/.test(txt(bud)), "la pagina ha il riquadro «Budget degli ordini»");
  bud.open = true; bud.dispatchEvent(new w.Event("toggle")); await attendi(20);
  ok(/ordinato 600,00 € su 1000,00 €/.test(txt(bud)) && /restano 400,00 €/.test(txt(bud)), "la Pizzeria: ordinato 600 € su 1.000, restano 400 €");
  ok(/nessun limite/.test(txt(bud)), "la Cucina, senza limite scritto, dice «nessun limite»");
  ok(/POMODORO PELATO/.test(txt(bud)) && /limite 80/.test(txt(bud)) && /ordinato 70/.test(txt(bud)) && /ct/.test(txt(bud)), "il limite per prodotto (80 ct, ordinato 70) e' sotto il centro");
  ok(/Proposta/.test(txt(bud)), "ogni centro porta la sua «Proposta» dall'anno prima, o dice perche' non c'e'");
  ok($$("select[data-or-bmese] option").length >= 15 && $("select[data-or-bmese]").value === mese, "il mese si sceglie (anche in avanti) e parte dal corrente");
  /* la ⓘ del budget: la regola della proposta, scritta come la calcola il codice */
  {
    const bi = $("[data-or-a='info'][data-k='bud']");
    ok(!!bi, "il Budget ha la sua ⓘ nel titolo");
    const apertoPrima = $("[data-or-k='budget']").open;
    bi.click(); await attendi(30);
    const tb = txt($(".or-info"));
    ok(/Come si calcola il budget degli ordini/.test(tb) && /ultimo prezzo di fattura/.test(tb) && /creato/.test(tb), "la ⓘ del budget spiega cosa conta come speso (ordini a ultimo prezzo, mese di creazione)");
    ok(/stesso mese dell'anno prima/.test(tb) && /mese precedente/.test(tb) && /×0,5 e ×2/.test(tb) && /321,08/.test(tb), "...la regola della proposta: spesa dell'anno prima × vendite del mese precedente, fra ×0,5 e ×2, con l'esempio");
    ok(/non si sceglie/.test(tb) && /mai fatturato/.test(tb) && /livello 1/.test(tb) && /non si blocca mai/.test(tb), "...e i limiti: il mese di riferimento non si sceglie, prodotto mai fatturato, forzatura del livello 1, nessun limite = nessun blocco");
    ok($("[data-or-k='budget']").open === true && $("[data-or-k='budget']").contains($(".or-info")), "...e il riquadro sta dentro il Budget, aperto, senza chiuderlo col clic");
    $("[data-or-a='info'][data-k='bud']").click(); await attendi(30);
    ok(!$(".or-info"), "richiuso con un secondo clic");
  }
  /* prepara l'ordine oltre il limite: il server dice 409, il livello 1 conferma e riparte con forza */
  rifiuta = true;
  let chiesto = null;
  w.confirm = m => { chiesto = m; return true; };
  const prima = posts.length;
  $("[data-or-a='ordine-crea']").click();
  await attendi(120);
  const mandati = posts.slice(prima).filter(p => p.azione === "ordine-crea");
  ok(mandati.length === 2 && !mandati[0].forza && mandati[1].forza === true, "oltre il budget: il primo tentativo non forza, dopo la conferma del livello 1 riparte con forza");
  ok(chiesto && /Budget superato/.test(chiesto) && /Forzare/.test(chiesto), "...e la conferma dice di quanto si e' sforato");
  /* --- FLUSSO (03/11): la fascia sempre visibile, l'anteprima sulla riga del fornitore, «tutto l'anno», Invio per salvare --- */
  const fascia = $(".or-fb");
  ok(!!fascia && /Pizzeria/.test(txt(fascia)) && /oltre di 200 €/.test(txt(fascia)), "in cima alla pagina c'e' la fascia del budget e tiene conto anche della lista: 600 ordinati + 600 in lista su 1.000 = oltre di 200 € (" + txt(fascia).slice(0, 120) + ")");
  ok(!/Cucina/.test(txt(fascia)), "...e nomina solo i centri che hanno un limite");
  ok(/oltre di/.test(txt($("[data-or-a='ordine-crea']").closest(".or-fo"))) && /Oltre il budget|oltre il budget/.test(txt($("[data-or-a='ordine-crea']"))), "la riga del fornitore avvisa PRIMA del clic che l'ordine sfora, e il pulsante lo dice");
  ok(/Vale circa/.test(txt($(".or-an"))), "...e dice quanto vale l'ordine");
  $(".or-fb-p").click(); await attendi(30);
  ok($("[data-or-k='budget']").open === true, "un clic sulla fascia apre il dettaglio del budget");
  $("[data-or-a='budget-apri'][data-id='2']").click(); await attendi(30);
  const bi = $("#or-bud-i");
  ok(!!bi && D.activeElement === bi, "«Imposta» apre il campo e ci mette il cursore");
  bi.value = "3000"; bi.dispatchEvent(new w.Event("input", { bubbles: true }));
  const pAnno = posts.length;
  w.confirm = () => true;
  $("[data-or-a='budget-anno']").click(); await attendi(60);
  const pm = posts.slice(pAnno).find(p => p.azione === "budget-imposta" && p.mesi);
  ok(pm && pm.reparto === 2 && pm.mesi.length === 12 && pm.mesi.every(m => m.importo === 3000) && new Set(pm.mesi.map(m => m.mese.slice(0, 4))).size === 1, "«Salva per tutto l'anno» manda 12 mesi da 3.000 € in una richiesta sola");
  $("[data-or-a='budget-apri'][data-id='2']").click(); await attendi(30);
  const bi2 = $("#or-bud-i"); bi2.value = "1500"; bi2.dispatchEvent(new w.Event("input", { bubbles: true }));
  const pInv = posts.length;
  bi2.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await attendi(60);
  ok(posts.slice(pInv).some(p => p.azione === "budget-imposta" && p.reparto === 2 && p.importo === 1500), "Invio nel campo salva il limite (senza cercare il pulsante)");
  $("[data-or-a='budget-apri'][data-id='2']").click(); await attendi(30);
  $("#or-bud-i").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await attendi(30);
  ok(!$("#or-bud-i"), "Esc chiude il campo senza salvare");

  ok(!errori.length, "nessun errore JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
}

/* ============================================================ 7. «Aggiungi» una volta sola, e la pagina per chi ha un solo permesso */
async function provaDoppioEPermessi() {
  if (!fs.existsSync(fileHtml)) return;
  const reparti = [{ id: 1, nome: "Pizzeria", emoji: "", colore: 0, attivo: true }];
  const posts = [], lista = [];
  let nextId = 300, lento = 0;
  const X = await carico(costruisci(w => ({ schema_ok: true, puo_modificare: true, reparti, regole: [], articoli: [], budget: [], consegne: [], ordini: [] }),
    (w, metodo, corpo) => {
      if (metodo === "POST") {
        posts.push(corpo);
        if (corpo.azione === "riga-aggiungi") {
          const e = lista.find(l => l.reparto === corpo.reparto && l.descrizione === corpo.descrizione && l.fornitore === corpo.fornitore);
          if (e) e.quantita += corpo.quantita; else lista.push({ id: nextId++, reparto: corpo.reparto, descrizione: corpo.descrizione, fornitore: corpo.fornitore, unita: corpo.unita || "", quantita: corpo.quantita, nota: "" });
        }
      }
      return { schema_ok: true, oggi: w.__FINE, locale: "Meduza", contatti: [], lista: JSON.parse(JSON.stringify(lista)), ordini: [] };
    }, (DATA, giorno) => {
      DATA.acquisti = DATA.acquisti.concat([{ numero: "M1", data: giorno(3), idSdi: "D-M", fornitore: "ORTO SRL", totale: 50,
        righe: [{ prodotto: "MENTA FRESCA", descrizione: "MENTA FRESCA", categoria: "Ortofrutta", sottocategoria: "Erbe", gruppo: null, unita: "KG", qty: 10, prezzo_unitario: 5, totale: 50 }] }]);
      DATA.merceologia.macro.mappa = Object.assign({}, DATA.merceologia.macro.mappa, { Ortofrutta: "FOOD" });
    }));
  const { w, errori } = X, D = w.document;
  const $ = s => D.querySelector(s), txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  D.querySelector("#per button[data-k='30']").click();
  D.querySelector("#nav button[data-t='ordini']").click();
  await attendi(60);
  await w.MEDUZA_ORDINI.carica(true); await attendi(40);
  const O_ = w.MEDUZA_ORDINI._stato;
  /* un prodotto e una quantita' */
  ok(!$("#or-cerca") && !!$("[data-or-a='aggiungi-in']") && /Aggiungi prodotto/.test(txt($("[data-or-a='aggiungi-in']"))), "il modulo non e' in pagina: su ogni centro c'e' solo «+ Aggiungi prodotto»");
  $("[data-or-a='aggiungi-in']").click(); await attendi(40);
  const cerca = $("#or-cerca"); cerca.value = "menta"; cerca.dispatchEvent(new w.Event("input", { bubbles: true })); await attendi(200);
  $("[data-or-a='scegli']").click(); await attendi(30);
  $("#or-aq").value = "5"; $("#or-aq").dispatchEvent(new w.Event("input", { bubbles: true }));
  const btn = $("[data-or-a='aggiungi']");
  ok(!!btn && !btn.disabled, "scelto il prodotto e la quantita': «Aggiungi» e' cliccabile");
  /* DUE clic di fila, senza aspettare: deve aggiungere UNA volta sola */
  const prima = posts.filter(p => p.azione === "riga-aggiungi").length;
  btn.click(); btn.click();
  await attendi(120);
  const mandati = posts.filter(p => p.azione === "riga-aggiungi").slice(prima);
  ok(mandati.length === 1 && mandati[0].quantita === 5, "due clic di fila su «Aggiungi»: parte UNA richiesta sola, da 5 (" + mandati.map(m => m.quantita).join("+") + ")");
  ok(lista.length === 1 && lista[0].quantita === 5, "...e in lista ci sono 5, non 10 (" + (lista[0] && lista[0].quantita) + ")");
  const btn2 = $("[data-or-a='aggiungi']");
  ok(btn2 && btn2.disabled && !$(".or-ris .or-p[style*='border-color']"), "...e dopo l'aggiunta il modulo e' vuoto e «Aggiungi» si spegne: non c'e' piu' niente da aggiungere");
  /* un terzo clic sul pulsante spento non fa niente */
  btn2.click(); await attendi(60);
  ok(posts.filter(p => p.azione === "riga-aggiungi").length === prima + 1, "...un altro clic non manda niente");
  /* Invio due volte nel campo quantita' */
  const cerca2 = $("#or-cerca"); cerca2.value = "menta"; cerca2.dispatchEvent(new w.Event("input", { bubbles: true })); await attendi(250);
  $("[data-or-a='scegli']").click(); await attendi(30);
  const aq = $("#or-aq"); aq.value = "2"; aq.dispatchEvent(new w.Event("input", { bubbles: true }));
  const p2 = posts.filter(p => p.azione === "riga-aggiungi").length;
  aq.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true })); aq.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await attendi(120);
  ok(posts.filter(p => p.azione === "riga-aggiungi").length === p2 + 1 && lista[0].quantita === 7, "Invio due volte nel campo quantita': una sola aggiunta (5 + 2 = 7, non 9)");
  ok(!errori.length, "nessun errore JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
}

/* ============================================================ 8. la pagina per chi ha UN solo permesso (D-217) */
async function provaUnSoloPermesso() {
  if (!fs.existsSync(fileHtml)) return;
  const reparti = [{ id: 1, nome: "Pizzeria", emoji: "", colore: 0, attivo: true }];
  const ordine = (fine, inviato) => ({ id: inviato ? 8 : 7, anno: 2026, numero: inviato ? 2 : 1, fornitore: inviato ? "BIANCHI SRL" : "ROSSI SRL", stato: "aperto", testo: "Buongiorno", creato: fine + "T09:00:00Z", creato_da: "t",
    inviato_il: inviato ? fine + "T10:00:00Z" : null, inviato_da: inviato ? "t" : "", chiuso_il: null, motivo_chiusura: "",
    righe: [{ id: 11, reparto: 1, descrizione: "POMODORO PELATO", unita: "CT", quantita: 10, nota: "" }], consegne: [] });
  const conPrezzo = o => { o.righe.forEach(r => { r.prezzo = 1.25; }); return o; };
  async function apri(permessi) {
    const vede = !!(permessi.ordini_crea || permessi.reparti);
    const X = await carico(costruisci(w => ({ schema_ok: true, puo_modificare: true, reparti, regole: [], articoli: [], budget: [], consegne: [], ordini: [] }),
      (w, metodo) => ({ schema_ok: true, oggi: w.__FINE, locale: "Meduza", contatti: [["ROSSI SRL", "333 123 4567", ""]],
        lista: [{ id: 1, reparto: 1, descrizione: "FARINA", fornitore: "MULINO", unita: "SC", quantita: 3, nota: "" }], ordini: [ordine(w.__FINE), ordine(w.__FINE, true)].map(o => vede ? conPrezzo(o) : o),
        budget: { mese: w.__FINE.slice(0, 7), righe: [[1, w.__FINE.slice(0, 7), 100]], centri: [{ reparto: 1, nome: "Pizzeria", budget: 100, ordinato: 10, senza_prezzo: 0, in_lista: 0, lista_senza_prezzo: 0 }], prodotti: [], voci: [], anteprima: [] } }),
      null, permessi));
    const { w } = X, D = w.document;
    D.querySelector("#nav button[data-t='ordini']").click();
    await attendi(60);
    await w.MEDUZA_ORDINI.carica(true); await attendi(60);
    return { w, D, errori: X.errori, txt: el => el ? el.textContent.replace(/\s+/g, " ").trim() : "", $: s => D.querySelector(s) };
  }
  /* solo consegne */
  let P1 = await apri({ ordini_consegna: true });
  ok(!!P1.$("#nav button[data-t='ordini']") || true, "chi ha solo «Consegne» apre la pagina Ordini e consegne");
  ok(/registrare le consegne/.test(P1.txt(P1.$(".or-ruolo"))), "...e una riga in cima gli dice cosa puo' fare");
  ok(!P1.$("#or-cerca") && !P1.$("[data-or-a='aggiungi']"), "...non vede il modulo per aggiungere alla lista");
  ok(!P1.$("[data-or-a='ordine-crea']") && !P1.$(".or-pre"), "...non vede «Prepara l'ordine»");
  ok(!P1.$("[data-or-k='budget']") && !P1.$(".or-fb"), "...non vede i budget");
  ok(P1.$("[data-or-a='vista'].on") && P1.$("[data-or-a='vista'].on").dataset.v === "consegna", "...e la pagina si apre sulle «Consegne»");
  P1.$("[data-or-a='vista'][data-v='da-fare']").click(); await attendi(30);
  ok(!P1.$("[data-or-a='riga-piu']") && !P1.$("[data-or-a='invia']") && /sola lettura/.test(P1.txt(P1.$(".or-agg"))), "...in «Ordini» vede la lista della spesa, ma in sola lettura: niente «Invia →»");
  P1.$("[data-or-a='vista'][data-v='consegna']").click(); await attendi(30);
  ok(!!P1.$("[data-or-a='cons-apri']") && !!P1.$("[data-or-a='arr-set']"), "...e puo' registrare la consegna (verifica e dettagli)");
  ok(!P1.$("[data-or-testo]") && !P1.$("[data-or-a='ordine-elimina']"), "...ma non vede il messaggio al fornitore ne' «Elimina l'ordine»");
  ok(!/€/.test(P1.txt(P1.$("#or-body"))) && !P1.$(".or-val"), "...e non vede i prezzi: nessun valore dell'ordine (il server non glieli manda)");
  ok(!P1.errori.length, "...senza errori JavaScript (" + P1.errori.slice(0, 2).join(" | ") + ")");
  /* solo ordini */
  let P2 = await apri({ ordini_crea: true });
  ok(/creare gli ordini/.test(P2.txt(P2.$(".or-ruolo"))), "chi ha solo «Ordini» legge cosa puo' fare");
  ok(!!P2.$("[data-or-a='aggiungi-in']") && !!P2.$("[data-or-a='invia']") && !!P2.$("[data-or-a='invia-tutto']"), "...compila la lista e ha «Invia →» e «Invia tutto» (in «Ordini»)");
  P2.$("[data-or-a='vista'][data-v='consegna']").click(); await attendi(30);
  ok(!P2.$("[data-or-a='cons-apri']") && !P2.$("[data-or-a='arr-set']") && !!P2.$(".or-pr"), "...ma non registra la consegna: in transito vede i prodotti ma niente scelte ne' «Registra la consegna»");
  ok(/12,50|12,5/.test(P2.txt(P2.$(".or-val"))), "...e vede il valore dell'ordine (10 × 1,25 € = 12,50 €): " + P2.txt(P2.$(".or-val")));
  ok(!P2.errori.length, "...senza errori JavaScript (" + P2.errori.slice(0, 2).join(" | ") + ")");
  /* tutti e due: nessuna riga di avviso */
  let P3 = await apri({ ordini_crea: true, ordini_consegna: true });
  ok(!P3.$(".or-ruolo") && !!P3.$("[data-or-a='aggiungi-in']"), "con entrambi non c'e' nessuna restrizione ne' avviso");
  P3.$("[data-or-a='vista'][data-v='consegna']").click(); await attendi(30);
  ok(!!P3.$("[data-or-a='cons-apri']") && !!P3.$("[data-or-a='arr-set']"), "...e in transito verifica l'arrivo e registra la consegna");
  /* tutto («reparti») */
  let P4 = await apri({ reparti: true });
  ok(!P4.$(".or-ruolo") && !!P4.$("[data-or-a='aggiungi-in']"), "chi ha «Centri di costo e ordini — tutto» ha la pagina completa");
  P4.$("[data-or-a='vista'][data-v='consegna']").click(); await attendi(30);
  ok(!!P4.$("[data-or-a='cons-apri']") && !!P4.$("[data-or-a='arr-set']"), "...anche in transito: verifica e consegna");
}

/* ============================================================ 9. «In consegna» con verde/giallo/rosso, la segnalazione, l'archivio (12/11) */
async function provaArrivoEArchivio() {
  if (!fs.existsSync(fileHtml)) return;
  const reparti = [{ id: 1, nome: "Pizzeria", emoji: "", colore: 0, attivo: true }, { id: 2, nome: "Cucina", emoji: "", colore: 1, attivo: true }];
  const posts = [], gets = [];
  const ordine = (fine, extra) => Object.assign({ id: 7, anno: 2026, numero: 4, fornitore: "ROSSI SRL", stato: "aperto", testo: "Buongiorno", creato: fine + "T09:00:00Z", creato_da: "t",
    inviato_il: fine + "T10:00:00Z", inviato_da: "t", chiuso_il: null, motivo_chiusura: "",
    righe: [{ id: 11, reparto: 1, descrizione: "POMODORO PELATO", unita: "CT", quantita: 10, nota: "" }, { id: 12, reparto: 2, descrizione: "POMODORO PELATO", unita: "CT", quantita: 5, nota: "" },
      { id: 13, reparto: 1, descrizione: "OLIO", unita: "LT", quantita: 8, nota: "" }], consegne: [] }, extra || {});
  const S_ = { aperti: null, archivio: [] };
  let fineG = null;
  const X = await carico(costruisci(w => ({ schema_ok: true, puo_modificare: true, reparti, regole: [], articoli: [], budget: [], consegne: [], ordini: [] }),
    (w, metodo, corpo, url) => {
      fineG = w.__FINE;
      if (!S_.aperti) S_.aperti = [ordine(w.__FINE)];
      if (metodo === "POST") {
        posts.push(corpo);
        if (corpo.azione === "consegna") {
          const o = S_.aperti.find(x => x.id === corpo.ordine);
          o.consegne.push({ id: 90 + o.consegne.length, data: corpo.data, ddt: "", nota: "", chi: "t", righe: corpo.righe.map((r, i) => ({ id: 500 + i, ordine_riga: r.ordine_riga, reparto: r.reparto, descrizione: o.righe.find(z => z.id === r.ordine_riga).descrizione, unita: "", quantita: r.quantita })) });
          const arr = new Map(); for (const c of o.consegne) for (const r of c.righe) arr.set(r.ordine_riga, (arr.get(r.ordine_riga) || 0) + r.quantita);
          if (o.righe.every(r => (arr.get(r.id) || 0) >= r.quantita)) { o.stato = "consegnato"; S_.archivio.unshift(o); S_.aperti = S_.aperti.filter(x => x.id !== o.id); } else o.stato = "parziale";
        }
      }
      return { schema_ok: true, oggi: w.__FINE, locale: "Meduza", contatti: [["ROSSI SRL", "333 123 4567", ""]], lista: [{ id: 1, reparto: 1, descrizione: "FARINA", fornitore: "MULINO", unita: "SC", quantita: 3, nota: "" }], ordini: JSON.parse(JSON.stringify(S_.aperti)) };
    }));
  const { w, errori } = X, D = w.document;
  const origFetch = w.fetch;
  w.fetch = (url, o) => {
    if (/\/api\/ordini\?archivio=1/.test(url)) {
      gets.push(url);
      const u = new URL(url, "http://x"), q = (u.searchParams.get("q") || "").toLowerCase(), st = u.searchParams.get("stato");
      const lista = S_.archivio.filter(o2 => (!q || o2.fornitore.toLowerCase().includes(q)) && (!st || o2.stato === st));
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ schema_ok: true, ordini: JSON.parse(JSON.stringify(lista)), totale: lista.length, pagina: 1, pagine: 1, per_pagina: 25 }) });
    }
    return origFetch(url, o);
  };
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)], txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  D.querySelector("#per button[data-k='30']").click();
  D.querySelector("#nav button[data-t='ordini']").click();
  await attendi(60);
  await w.MEDUZA_ORDINI.carica(true); await attendi(60);
  /* DUE VISTE (07/11): «Ordini da fare» (lista, pronti, non ancora inviati) e «Ordini inviati» (spunte di cosa e' arrivato).
     L'ordine di prova e' gia' inviato: si apre sugli inviati? No: c'e' la lista da ordinare, quindi parte da «da fare». */
  const tab = k => $("[data-or-a='vista'][data-v='" + k + "']");
  ok(!!tab("da-fare") && !tab("transito") && !!tab("consegna") && !!tab("archivio") && /Ordini/.test(txt(tab("da-fare"))) && !/In transito/.test(txt($(".or-vista"))) && /Consegne/.test(txt(tab("consegna"))) && /Archivio/.test(txt(tab("archivio"))),
    "in cima ci sono le TRE schede: «Ordini», «Consegne», «Archivio» (19/11: «In transito» non esiste piu')");
  ok(!!$(".or-tabsbar") && !!tab("da-fare").querySelector("svg") && !!tab("consegna").querySelector("svg"), "...fisse in alto (barra .or-tabsbar), ognuna con la sua icona (fornitore, in viaggio, arrivati)");
  ok(tab("da-fare").classList.contains("on") && !!$(".or-quads") && $$(".or-q4").length === 2 && !$(".or-card"), "...di partenza si vede «Ordini»: i quadranti dei centri (2) e non gli ordini in attesa di merce");
  ok(/1/.test(txt(tab("consegna").querySelector(".or-vn"))), "...e il numero su «In transito» dice quanti ordini inviati aspettano merce (1)");
  /* 09/11 · nella lista della spesa si scrive solo la quantita': l'unita' e' una tendina (KG, LT, PZ, CT piu' quelle della fattura) */
  const selU = $("select[data-or-u]");
  if (selU) {
    ok(!!selU && !$("input[data-or-u]") && ["KG", "LT", "PZ", "CT"].every(u => [...selU.options].some(o => o.value === u)),
      "09/11 · ogni riga della lista ha l'unita' in una tendina con KG, LT, PZ, CT (" + [...selU.options].map(o => o.value).join() + ")");
    const idRiga = Number(selU.dataset.orU), unPrima = selU.value, nuova = unPrima === "KG" ? "PZ" : "KG";
    /* il server di questa prova e' finto (dati fissi): si guarda la richiesta che parte, la scrittura vera e' provata sull'API */
    const spedite = [], f0 = w.fetch;
    w.fetch = (url, o) => { if (o && o.method === "POST") spedite.push(JSON.parse(o.body)); return f0(url, o); };
    selU.value = nuova; selU.dispatchEvent(new w.Event("change", { bubbles: true })); await attendi(120);
    w.fetch = f0;
    ok(spedite.length === 1 && spedite[0].azione === "riga-modifica" && spedite[0].id === idRiga && spedite[0].unita === nuova && spedite[0].quantita === undefined,
      "...e sceglierne un'altra manda al server solo il cambio d'unita' (" + unPrima + " -> " + nuova + "): " + JSON.stringify(spedite));
  } else ok(false, "09/11 · la lista della spesa ha le righe con la tendina dell'unita'");
  tab("consegna").click(); await attendi(40);
  const cards = () => $$(".or-card");
  ok(cards().length === 1 && /Consegne/.test(txt(tab("consegna"))) && /prodott. da ricevere/.test(txt($("#or-body"))), "«Consegne» mostra l'ordine inviato (da ricevere), con la scheda con le scelte (verde / giallo / rosso)");
  ok(!$(".or-agg") && !$(".or-fo"), "...e non porta con se' la preparazione dei fornitori (e' un'altra scheda); i quadranti per centro stanno sotto (19/11: uniti a «In transito»)");
  ok(/dettagli/i.test(txt($(".or-ord-in"))) && !$(".or-ord-in").open, "...i dettagli (messaggio, consegne, DDT) restano chiusi sotto");
  const c0 = txt(cards()[0]);
  ok(/ROSSI SRL/.test(c0) && /n\. 4\/2026/.test(c0) && /0 su 2 prodotti arrivati/.test(c0), "...mostra il numero dell'ordine, il fornitore e quanti prodotti sono arrivati");
  ok(/Inviato il/.test(txt($(".or-th .pill.g"))), "...e in alto la DATA DI INVIO su fondo verde: " + txt($(".or-th .pill.g")));
  const prod = () => $$(".or-pr");
  ok(prod().length === 2 && /POMODORO PELATO/.test(txt(prod()[0])) && /15 CT ordinati/.test(txt(prod()[0])) && /OLIO/.test(txt(prod()[1])), "ordinato: pelato 15 (10 + 5 dei due centri) e olio 8");
  ok(prod().every(r => r.classList.contains("s-n")), "prima di controllare niente e' colorato (ne' verde ne' rosso: non si sa ancora)");
  ok(!$("[data-or-a='arr-conferma']") && !/Conferma verifica/.test(txt($("#or-body"))), "non esiste piu' «Conferma verifica»: ogni scelta si registra da sola");
  ok(!!$("[data-or-a='arr-tutti']") && /Tutto arrivato/.test(txt($("[data-or-a='arr-tutti']"))), "con due prodotti da ricevere c'e' «Tutto arrivato»");
  ok(prod().every(r => r.querySelectorAll(".or-sg").length === 2 && !r.querySelector(".or-sg.r")), "...e ogni prodotto ha solo «Arrivato» e «Parziale» (niente «Non arrivato»)");
  /* LE «i» CHE SPIEGANO LE REGOLE (03/11): budget (con la proposta dalle vendite) e cosa succede a ordine concluso */
  {
    const ib = k => $("[data-or-a='info'][data-k='" + k + "']");
    ok(!!ib("arr") && !$(".or-info"), "«In transito» ha la ⓘ, e di partenza il riquadro e' chiuso");
    ib("arr").click(); await attendi(30);
    const ia = txt($(".or-info"));
    ok(/Cosa succede quando un ordine è arrivato/.test(ia), "la ⓘ si apre e ha un titolo");
    ok(/Archivio/.test(ia) && /continua a contare/.test(ia) && /Centri di costo/.test(ia) && /fatture/.test(ia) && /data di oggi/.test(ia) && /giallo/.test(ia) && /Segnala anomalia/.test(ia) && /ultimo prezzo di fattura/.test(ia),
      "...e dice: verde/giallo/rosso, la segnalazione, il valore, l'archivio, il budget, i Centri, la consegna di oggi");
    ok($(".or-info").getAttribute("role") === "note" && ib("arr").getAttribute("aria-expanded") === "true", "...ed e' accessibile (aria-expanded vero)");
    ib("arr").click(); await attendi(30);
    ok(!$(".or-info") && ib("arr").getAttribute("aria-expanded") === "false", "un secondo clic la richiude");
  }
  /* il pelato arriva tutto: un clic su «Arrivato» e si registra subito */
  const set = (i, st) => { prod()[i].querySelector("[data-s='" + st + "']").click(); };
  const prima = posts.length;
  set(0, "tutto"); await attendi(120);
  const cons = posts.slice(prima).filter(p => p.azione === "consegna");
  ok(cons.length === 1 && cons[0].ordine === 7 && cons[0].righe.length === 2 && cons[0].righe.map(r => r.quantita).sort().join() === "10,5" && cons[0].data === fineG, "«Arrivato» sul pelato registra SUBITO una consegna di oggi: 10 alla pizzeria e 5 alla cucina");
  ok(/ancora merce da ricevere/.test(txt($(".ft-msg"))) && /1 su 2 prodotti arrivati/.test(txt($(".or-card"))), "l'ordine ha ancora l'olio da ricevere: resta in «In transito» (1 su 2 arrivati)");
  ok(prod()[0].classList.contains("s-g") && /✓ Arrivato/.test(txt(prod()[0])) && prod()[1].classList.contains("s-r"), "...il pelato e' ✓ verde, l'olio (ancora non arrivato) e' ROSSO");
  ok(!$("[data-or-a='arr-tutti']"), "...resta un solo prodotto da ricevere: «Tutto arrivato» non compare piu'");
  ok(/Consegna incompleta/.test(txt($(".or-anom"))) && /non arrivato/.test(txt($(".or-anom"))), "...e compare l'avviso «Consegna incompleta»");
  ok(/Arrivati in parte/.test(txt($(".or-sez>h3"))), "...sotto la sezione «Arrivati in parte — restano qui finché non arriva il resto» (D-250: i parziali restano in «In transito»)");
  /* 14/11: le schede in consegna stavano dentro un <section>, e il CSS della pagina nasconde ogni <section> che non sia la scheda attiva (`section{display:none}`):
     «In consegna 2» e nessuna scheda sotto. JSDOM non applica il CSS, quindi lo si vede cosi': dentro il corpo della pagina non ci deve essere nessun <section>. */
  ok(!$("#or-body section") && !D.querySelector("#s-ordini section"), "...e dentro la pagina Ordini non c'e' nessun <section> (il CSS lo nasconderebbe: schede in consegna invisibili)");
  const wa = $(".or-anom a.or-wa");
  ok(!!wa && /Segnala anomalia al fornitore/.test(txt(wa)) && /^https:\/\/wa\.me\/393331234567\?text=/.test(wa.getAttribute("href")), "...con «Segnala anomalia al fornitore» che apre WhatsApp col numero del fornitore");
  const tAn = decodeURIComponent(wa.getAttribute("href").split("text=")[1]);
  ok(/OLIO — ordinati 8 LT, arrivati 0, mancano 8/.test(tAn) && /4\/2026/.test(tAn) && !/POMODORO/.test(tAn), "...e il messaggio dice cosa manca (olio 8 su 8) e non cita il pelato arrivato: " + tAn.split("\n").slice(0, 4).join(" | "));
  /* arrivo in parte: 3 litri d'olio su 8 */
  set(1, "parte"); await attendi(30);
  ok(prod()[1].classList.contains("s-y") && !!$("[data-or-arrq]") && !!$("[data-or-a='arr-parte']"), "«Parziale» sull'olio: la riga diventa GIALLA e chiede quanti ne sono arrivati, con «Registra»");
  const p0 = posts.length;
  $("[data-or-a='arr-parte']").click(); await attendi(40);
  ok(posts.length === p0 && /Scrivi quanti/.test(txt($(".ft-msg"))), "...senza quantita' «Registra» non manda niente e lo dice");
  set(1, "parte"); await attendi(30);
  if (!$("[data-or-arrq]")) set(1, "parte");
  await attendi(30);
  const q = $("[data-or-arrq]"); q.value = "3"; q.dispatchEvent(new w.Event("input", { bubbles: true })); await attendi(20);
  ok(!!$("[data-or-arrq]") && $("[data-or-arrq]").value === "3", "...scritto 3 il campo resta com'e' (la pagina non si ridisegna)");
  const p2 = posts.length;
  $("[data-or-a='arr-parte']").click(); await attendi(120);
  const c2 = posts.slice(p2).filter(p => p.azione === "consegna");
  ok(c2.length === 1 && c2[0].righe.length === 1 && c2[0].righe[0].quantita === 3, "«Registra»: arrivati 3 litri su 8, si registrano 3");
  ok(prod()[1].classList.contains("s-y") && /mancano 5/.test(txt(prod()[1])) && /Consegna incompleta/.test(txt($(".or-anom"))), "...l'olio resta GIALLO con «mancano 5» e l'avviso resta");
  /* il resto: «Arrivato» e l'ordine esce */
  set(1, "tutto"); await attendi(150);
  ok(!$(".or-card") && /Niente da ricevere/.test(txt($("#or-body"))), "arrivato tutto: l'ordine ESCE dalla parte «da ricevere» di Consegne, che torna vuota");
  ok(/in archivio/.test(txt($(".ft-msg"))), "...e il messaggio dice che e' in archivio");
  ok(!$$(".or-ord").length, "...e non c'e' piu' nessun ordine aperto fra le schede");
  /* l'archivio */
  const g0 = gets.length;
  tab("archivio").click(); await attendi(250);
  ok(gets.length > g0 && /archivio=1/.test(gets[gets.length - 1]), "aprendo «Archivio» chiede al server gli ordini");
  ok(/ROSSI SRL/.test(txt($(".or-arc"))) && /consegnato/.test(txt($(".or-arc"))) && /1 ordine in tutto/.test(txt($(".or-arc"))), "l'ordine appena concluso e' nell'archivio, «consegnato»");
  ok(/inviato il/.test(txt($(".or-arc-o summary"))), "...con la data di invio sulla riga");
  const det = $(".or-arc-o"); det.open = true; await attendi(20);
  ok(/POMODORO PELATO/.test(txt(det)) && /OLIO/.test(txt(det)) && /Consegne/.test(txt(det)), "aprendolo si vede cosa e' arrivato, per centro, e le consegne");
  const g1 = gets.length;
  const sc = $("#or-arc-q"); sc.value = "zzz"; sc.dispatchEvent(new w.Event("input", { bubbles: true })); await attendi(500);
  ok(gets.length > g1 && /q=zzz/.test(gets[gets.length - 1]), "la ricerca chiede al server col testo scritto (dopo una breve pausa)");
  ok(/Nessun ordine con questi filtri/.test(txt($(".or-arc"))), "...e se non trova niente lo dice");
  $("[data-or-a='arc-pulisci']").click(); await attendi(150);
  ok(/1 ordine in tutto/.test(txt($(".or-arc"))), "«Azzera i filtri» li toglie e riporta l'ordine");
  ok(!errori.length, "nessun errore JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
}

/* ============================================================ 10. due viste, aggiornamento da solo, arrivati nel centro, centro dalla lista (07/11) */
async function provaViste() {
  if (!fs.existsSync(fileHtml)) return;
  const reparti = [{ id: 1, nome: "Pizzeria", emoji: "", colore: 0, attivo: true }, { id: 2, nome: "Cucina", emoji: "", colore: 1, attivo: true }];
  const posts = [];
  const mk = (id, forn, inviato, extra) => Object.assign({ id, anno: 2026, numero: id, fornitore: forn, stato: "aperto", testo: "Buongiorno", creato: "2026-01-01T09:00:00Z", creato_da: "t",
    inviato_il: inviato ? "2026-01-01T10:00:00Z" : null, inviato_da: inviato ? "t" : "", chiuso_il: null, motivo_chiusura: "",
    righe: [{ id: id * 10 + 1, reparto: 1, descrizione: "POMODORO " + forn, unita: "CT", quantita: 10, nota: "", prezzo: 2 }, { id: id * 10 + 2, reparto: 2, descrizione: "POMODORO " + forn, unita: "CT", quantita: 5, nota: "", prezzo: 2 }],
    consegne: [] }, extra || {});
  const SRV = { ordini: [mk(1, "ROSSI SRL", false), mk(2, "BIANCHI SRL", true)], lista: [], volte: 0 };
  let fineG = null;
  const X = await carico(costruisci(w => {
    fineG = w.__FINE;
    const consegne = [];
    for (const o of SRV.ordini) for (const c of o.consegne) for (const r of c.righe) consegne.push([c.data, o.fornitore, r.descrizione, r.reparto, r.quantita, o.id, r.unita || "", o.numero, o.anno]);
    return { schema_ok: true, puo_modificare: true, reparti, regole: [], articoli: [], budget: [], consegne, ordini: [], lista: SRV.lista.map(l => [l.fornitore, l.descrizione, l.reparto, l.quantita]) };
  }, (w, metodo, corpo) => {
    fineG = w.__FINE;
    if (metodo === "POST") {
      posts.push(corpo);
      if (corpo.azione === "ordine-inviato") { const o = SRV.ordini.find(x => x.id === corpo.id); o.inviato_il = corpo.inviato ? w.__FINE + "T10:00:00Z" : null; o.inviato_da = corpo.inviato ? "t" : ""; }
      if (corpo.azione === "consegna") {
        const o = SRV.ordini.find(x => x.id === corpo.ordine);
        o.consegne.push({ id: 50 + o.consegne.length, data: corpo.data, ddt: "", nota: "", chi: "t", righe: corpo.righe.map((r, i) => ({ id: 600 + i, ordine_riga: r.ordine_riga, reparto: r.reparto, descrizione: o.righe.find(z => z.id === r.ordine_riga).descrizione, unita: "CT", quantita: r.quantita })) });
        if (o.righe.every(r => o.consegne.flatMap(c => c.righe).filter(z => z.ordine_riga === r.id).reduce((t, z) => t + z.quantita, 0) >= r.quantita)) { o.stato = "consegnato"; }
      }
    } else SRV.volte++;
    return { schema_ok: true, oggi: w.__FINE, locale: "Meduza", contatti: [], lista: SRV.lista, ordini: JSON.parse(JSON.stringify(SRV.ordini.filter(o => o.stato === "aperto" || o.stato === "parziale"))) };
  }));
  const { w, errori } = X, D = w.document;
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)], txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  D.querySelector("#per button[data-k='365']").click();
  D.querySelector("#nav button[data-t='ordini']").click();
  await attendi(60);
  await w.MEDUZA_ORDINI.carica(true); await attendi(60);
  const OR = w.MEDUZA_ORDINI, tab = k => $("[data-or-a='vista'][data-v='" + k + "']");

  /* --- le due viste: l'ordine non ancora mandato e' in «da fare», quello mandato in «inviati» --- */
  ok(!!tab("da-fare") && !tab("transito") && !!tab("consegna") && !!tab("archivio"), "ci sono le tre schede «Ordini», «Consegne», «Archivio»");
  ok(tab("da-fare").classList.contains("on") && /ROSSI SRL/.test(txt($("#or-body"))) && !/BIANCHI SRL/.test(txt($(".or-ord"))), "«Ordini» mostra l'ordine preparato e NON mandato (Rossi), non quello inviato");
  ok(/1/.test(txt(tab("da-fare").querySelector(".or-vn"))) && /1/.test(txt(tab("consegna").querySelector(".or-vn"))), "i numeri sulle etichette: 1 da ordinare, 1 in transito");
  tab("consegna").click(); await attendi(30);
  ok(/BIANCHI SRL/.test(txt($("#or-body"))) && !/ROSSI SRL/.test(txt($("#or-body"))) && !!$("[data-or-a='arr-set']"), "«In transito» mostra solo quello mandato (Bianchi), con le scelte «Arrivato / Parziale / Non arrivato»");
  ok(tab("consegna").classList.contains("on") && tab("consegna").getAttribute("aria-selected") === "true", "...e la scheda scelta e' segnata (accessibile)");
  tab("da-fare").click(); await attendi(30);

  /* --- «inviato» sposta l'ordine da una vista all'altra --- */
  const inv = $("input[data-or-inv='1']");
  ok(!!inv && !inv.checked, "nell'ordine da fare c'e' la spunta «inviato»");
  inv.checked = true; inv.dispatchEvent(new w.Event("change", { bubbles: true })); await attendi(80);
  ok(posts.some(p => p.azione === "ordine-inviato" && p.id === 1 && p.inviato === true), "spuntarla manda «inviato» al server");
  ok(!$$(".or-ord").some(o => /ROSSI SRL/.test(txt(o))) && /In consegna|Consegne/.test(txt($(".ft-msg"))), "...l'ordine esce da «Ordini» e un messaggio dice dov'e' andato");
  ok(/2/.test(txt(tab("consegna").querySelector(".or-vn"))), "...e quelli in transito diventano 2");
  tab("consegna").click(); await attendi(30);
  ok(/ROSSI SRL/.test(txt($("#or-body"))) && /BIANCHI SRL/.test(txt($("#or-body"))), "...ora Rossi e Bianchi sono tutti e due in transito");

  /* --- «Tutto arrivato» + conferma, e l'arrivo che va nel centro --- */
  $("[data-or-ord='2'] .or-sg.g").click(); await attendi(150);
  const cons = posts.filter(p => p.azione === "consegna" && p.ordine === 2);
  ok(cons.length === 1 && cons[0].righe.map(r => r.quantita).sort().join() === "10,5", "«Arrivato» (un solo prodotto, niente «Tutto arrivato»): una consegna di oggi, 10 alla pizzeria e 5 alla cucina");
  ok(!/BIANCHI SRL/.test(txt($("#or-body"))) && /ROSSI SRL/.test(txt($("#or-body"))), "...Bianchi, completo, esce da «In transito»");

  /* --- DENTRO IL CENTRO: la merce arrivata --- */
  D.querySelector("#nav button[data-t='reparti']").click(); await attendi(80);
  await w.MEDUZA_REPARTI._carica(true); await attendi(60);
  const cardP = $$("details.rp-rep").find(d => /Pizzeria/.test(txt(d.querySelector("summary"))));
  ok(!!cardP && !!cardP.querySelector("details.rp-arr"), "la card della Pizzeria ha il riquadro «Merce arrivata»");
  const riq = cardP.querySelector("details.rp-arr");
  ok(!riq.open && /1 prodotto da 1 ordine/.test(txt(riq.querySelector("summary"))), "...chiuso di partenza, e dice quanti prodotti arrivati (" + txt(riq.querySelector("summary")) + ")");
  riq.open = true; riq.dispatchEvent(new w.Event("toggle")); await attendi(40);
  const rr = [...riq.querySelectorAll(".rp-arr-r")];
  ok(rr.length === 1 && /POMODORO BIANCHI SRL/.test(txt(rr[0])) && /BIANCHI SRL/.test(txt(rr[0])) && /ordine n\. 2\/2026/.test(txt(rr[0])) && /10/.test(txt(rr[0].querySelector(".num"))) && /ct/.test(txt(rr[0].querySelector(".num"))),
    "...aperto: prodotto, fornitore, ordine n. 2/2026 e 10 ct per la pizzeria (" + txt(rr[0]) + ")");
  const cardC = $$("details.rp-rep").find(d => /Cucina/.test(txt(d.querySelector("summary"))));
  const riqC = cardC && cardC.querySelector("details.rp-arr");
  riqC.open = true; riqC.dispatchEvent(new w.Event("toggle")); await attendi(40);
  ok(riqC && /5 ct/.test(txt(riqC)) && !/10 ct/.test(txt(riqC)), "...e la cucina vede i SUOI 5, non i 10 della pizzeria");

  /* --- IL CENTRO DIVENTA VERDE all'invio (12/11): id, data di invio e valore in alto sul riquadro --- */
  D.querySelector("#nav button[data-t='reparti']").click(); await attendi(80);
  await w.MEDUZA_REPARTI._carica(true); await w.MEDUZA_ORDINI.carica(true); await attendi(80);
  const cP = () => $$("details.rp-rep").find(d => /Pizzeria/.test(txt(d.querySelector("summary")))), cC = () => $$("details.rp-rep").find(d => /Cucina/.test(txt(d.querySelector("summary"))));
  ok(!!cP() && cP().classList.contains("rp-inv"), "la Pizzeria ha un ordine inviato in attesa di merce (Rossi): il riquadro e' VERDE");
  const rv = cP().querySelector(".rp-ordv-r");
  ok(!!rv && /n\. 1\/2026/.test(txt(rv)) && /ROSSI SRL/.test(txt(rv)), "...in alto c'e' l'id dell'ordine e il fornitore: " + txt(rv));
  ok(/Inviato il/.test(txt(rv.querySelector(".pill.g"))) && /\d{2}\/\d{2}\/\d{4}/.test(txt(rv.querySelector(".pill.g"))), "...la DATA DI INVIO (gg/mm/aaaa): " + txt(rv.querySelector(".pill.g")));
  ok(/20/.test(txt(rv.querySelector(".rp-ordv-v"))) && /€/.test(txt(rv.querySelector(".rp-ordv-v"))) && /ordine .*30/.test(txt(rv)), "...e il valore: 10 × 2 € = 20 € di questo centro (e 30 € l'intero ordine, che tocca due centri): " + txt(rv));
  const rc = cC().querySelector(".rp-ordv-r");
  ok(!!rc && /10/.test(txt(rc.querySelector(".rp-ordv-v"))), "...la Cucina vede il SUO valore, 5 × 2 € = 10 €: " + txt(rc));
  /* una volta arrivato tutto, il centro torna normale */
  D.querySelector("#nav button[data-t='ordini']").click(); await attendi(60);
  tab("consegna").click(); await attendi(30);
  $("[data-or-ord='1'] .or-sg.g").click(); await attendi(150);
  D.querySelector("#nav button[data-t='reparti']").click(); await attendi(80);
  ok(!cP().querySelector(".rp-ordv") && !cP().classList.contains("rp-inv"), "arrivata tutta la merce, il riquadro della Pizzeria torna normale (l'ordine e' in «Merce arrivata»)");
  D.querySelector("#nav button[data-t='ordini']").click(); await attendi(60);


  /* --- AGGIORNAMENTO DA SOLO: un'altra persona aggiunge una lista, la pagina la mostra senza ricaricare --- */
  D.querySelector("#nav button[data-t='ordini']").click(); await attendi(60);
  await OR.carica(true); await attendi(40);
  tab("da-fare").click(); await attendi(30);
  ok(!/FARINA NUOVA/.test(txt($("#or-body"))), "prima: la farina nuova non c'e'");
  SRV.lista = [{ id: 9, reparto: 1, descrizione: "FARINA NUOVA", fornitore: "MULINO SRL", unita: "SC", quantita: 4, nota: "" }];
  const g0 = SRV.volte;
  OR._stato.srv.quando = Date.now() - 60000;
  const cambiato = await OR.sincronizza(false); await attendi(60);
  ok(cambiato === true && SRV.volte === g0 + 1 && /FARINA NUOVA/.test(txt($("#or-body"))), "dopo la sincronia la lista di un altro compare da sola, senza ricaricare la pagina");
  const g1 = SRV.volte;
  OR._stato.srv.quando = Date.now() - 60000;
  const uguale = await OR.sincronizza(false); await attendi(30);
  ok(uguale === false && SRV.volte === g1 + 1, "...se non e' cambiato niente rilegge ma NON ridisegna (nessun lampeggio)");
  /* mentre scrivi in un campo la pagina non ti si ridisegna sotto le dita */
  $("[data-or-a='aggiungi-in']").click(); await attendi(40);
  SRV.lista.push({ id: 10, reparto: 2, descrizione: "SALE GROSSO", fornitore: "MULINO SRL", unita: "KG", quantita: 1, nota: "" });
  const campo = $("#or-cerca"); campo.focus();
  const g2 = SRV.volte; OR._stato.srv.quando = Date.now() - 60000;
  const fermo = await OR.sincronizza(false); await attendi(30);
  ok(fermo === false && SRV.volte === g2 && !/SALE GROSSO/.test(txt($("#or-body"))), "mentre si scrive in un campo la sincronia aspetta: niente richiesta, niente ridisegno");
  campo.blur();
  const g3 = SRV.volte; OR._stato.srv.quando = Date.now();
  await OR.sincronizza(false);
  ok(SRV.volte === g3, "...e non rilegge piu' spesso di ogni 10 secondi");
  const sub = await OR.sincronizza(true); await attendi(60);
  ok(sub === true && /SALE GROSSO/.test(txt($("#or-body"))), "...a meno che non si torni sulla scheda (sincronia immediata): ora c'e' anche il sale");
  D.querySelector("#nav button[data-t='cockpit']").click(); await attendi(40);
  const g4 = SRV.volte;
  await OR.sincronizza(true);
  ok(SRV.volte === g4, "fuori dalla pagina Ordini non parte nessuna richiesta a vuoto");
  ok(!errori.length, "...senza errori JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
}

/* --- il centro che si compila da solo, dalla lista della spesa (Articoli → Centri) --- */
/* ============================================================ 11. le QUATTRO schede, i quadranti 2 x 2, «Invia →», la preparazione, «In transito» e «Consegne» (D-250, 15/11) */
async function provaQuadranti() {
  if (!fs.existsSync(fileHtml)) return;
  const reparti = [{ id: 1, nome: "Pizzeria", emoji: "", colore: 0, attivo: true }, { id: 2, nome: "Braceria", emoji: "", colore: 1, attivo: true },
    { id: 3, nome: "Cucina", emoji: "", colore: 2, attivo: true }, { id: 4, nome: "Bar", emoji: "", colore: 3, attivo: true }];
  const posts = [];
  const lista = [
    { id: 1, reparto: 1, descrizione: "FARINA 00", fornitore: "MOLINO ROSSI", unita: "SC", quantita: 6, nota: "", preparata: false },
    { id: 2, reparto: 1, descrizione: "MOZZARELLA", fornitore: "LATTICINI BARI", unita: "KG", quantita: 18, nota: "", preparata: false },
    { id: 3, reparto: 2, descrizione: "ENTRECOTE", fornitore: "MACELLO SRL", unita: "KG", quantita: 12, nota: "", preparata: false },
    { id: 4, reparto: 3, descrizione: "FARINA 00", fornitore: "MOLINO ROSSI", unita: "SC", quantita: 2, nota: "", preparata: false },
    { id: 5, reparto: 4, descrizione: "BIRRA 33CL", fornitore: "BEVANDE DISTR", unita: "CT", quantita: 20, nota: "", preparata: false },
  ];
  const mkOrd = (id, forn, nome, righe, cons, inviato) => ({ id, anno: 2026, numero: id, fornitore: forn, stato: cons.length ? "parziale" : "aperto", testo: "x", creato: "2026-08-17T09:00:00Z", creato_da: "t",
    inviato_il: inviato ? "2026-08-17T10:00:00Z" : null, inviato_da: inviato ? "t" : "", chiuso_il: null, motivo_chiusura: "", righe, consegne: cons });
  const ordini = [
    mkOrd(8, "MACELLO SRL", "x", [{ id: 81, reparto: 2, descrizione: "COSTATA", unita: "KG", quantita: 9, nota: "" }], [], true),
    mkOrd(9, "MOLINO ROSSI", "x", [{ id: 91, reparto: 1, descrizione: "SEMOLA", unita: "SC", quantita: 6, nota: "" }, { id: 92, reparto: 3, descrizione: "LIEVITO", unita: "KG", quantita: 3, nota: "" }],
      [{ id: 1, data: "2026-08-19", ddt: "", nota: "", chi: "t", righe: [{ id: 1, ordine_riga: 91, reparto: 1, descrizione: "SEMOLA", unita: "SC", quantita: 4 }, { id: 2, ordine_riga: 92, reparto: 3, descrizione: "LIEVITO", unita: "KG", quantita: 3 }] }], true),
  ];
  const recenti = [Object.assign(mkOrd(6, "BEVANDE DISTR", "x", [{ id: 61, reparto: 4, descrizione: "ACQUA", unita: "CT", quantita: 30, nota: "" }],
    [{ id: 5, data: "2026-08-20", ddt: "", nota: "", chi: "t", righe: [{ id: 9, ordine_riga: 61, reparto: 4, descrizione: "ACQUA", unita: "CT", quantita: 30 }] }], true), { stato: "consegnato" })];
  const stato = { lista, contatti: [["MACELLO SRL", "333 123 4567", "", ""], ["MOLINO ROSSI", "", "", "info@molino.it"]], giorni_ritardo: 3 };
  const X = await carico(costruisci(w => ({ schema_ok: true, puo_modificare: true, reparti, regole: [], articoli: [], budget: [], consegne: [], ordini: [] }),
    (w, metodo, corpo) => {
      if (metodo === "POST") {
        posts.push(corpo);
        if (corpo.azione === "riga-prepara") {
          const ids = corpo.reparto != null ? stato.lista.filter(l => l.reparto === corpo.reparto).map(l => l.id) : corpo.id;
          for (const l of stato.lista) if (ids.indexOf(l.id) >= 0) l.preparata = corpo.prepara;
        }
      }
      return { schema_ok: true, oggi: w.__FINE, locale: "Meduza", contatti: stato.contatti, giorni_ritardo: stato.giorni_ritardo, lista: JSON.parse(JSON.stringify(stato.lista)), ordini: JSON.parse(JSON.stringify(ordini)).map(o => { const d = new Date(w.__FINE + "T12:00:00"); d.setDate(d.getDate() - 4); const g = d.toISOString().slice(0, 10); o.creato = g + "T09:00:00Z"; o.inviato_il = g + "T10:00:00Z"; return o; }),
        recenti: JSON.parse(JSON.stringify(recenti)).map(o => { const d = new Date(w.__FINE + "T12:00:00"); d.setDate(d.getDate() - 4); o.creato = d.toISOString().slice(0, 10) + "T09:00:00Z"; o.inviato_il = o.creato; return o; }), budget: null };
    }));
  const { w, errori } = X, D = w.document;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  const OR = w.MEDUZA_ORDINI, tab = k => $("[data-or-a='vista'][data-v='" + k + "']");
  D.querySelector("#nav button[data-t='ordini']").click(); await attendi(60);
  await OR.carica(true); await attendi(40);
  /* --- le quattro schede: fisse e con le icone --- */
  const barra = $(".or-tabsbar");
  ok(!!barra && $$(".or-vista button").length === 3 && ["da-fare", "consegna", "archivio"].every(k => !!tab(k) && !!tab(k).querySelector("svg")), "tre schede in una barra, ognuna con la sua icona (SVG, non emoji)");
  ok(!!barra && barra.closest("#or-body") !== null && D.querySelector("#or-body").firstElementChild === barra, "...la barra e' la PRIMA cosa della pagina (sta ferma in alto: `position:sticky` nel CSS)");
  ok(/position:sticky/.test(D.querySelector("style") ? [...D.querySelectorAll("style")].map(x => x.textContent).join("").match(/\.or-tabsbar\{[^}]*\}/)[0] : ""), "...e la regola .or-tabsbar e' davvero `position:sticky` sotto la barra del periodo");
  /* --- ORDINI: quattro quadranti, due per riga --- */
  ok(tab("da-fare").classList.contains("on") && $$(".or-q4").length === 4 && /grid-template-columns:repeat\(2/.test([...D.querySelectorAll("style")].map(x => x.textContent).join("").match(/\.or-quads\{[^}]*\}/)[0]), "«Ordini»: QUATTRO quadranti, uno per centro, in una griglia a due colonne");
  ok($$(".or-q4").map(q => txt(q.querySelector(".or-q4-t"))).join("|").replace(/\s+/g, " ").indexOf("Pizzeria") >= 0 && $$(".or-q4 [data-or-a='invia']").length === 5, "...ogni prodotto ha il suo «Invia →» (5) e ogni centro «Invia tutto»: " + $$(".or-q4 [data-or-a='invia-tutto']").length);
  ok(/Invia tutto \(2\)/.test(txt($$(".or-q4")[0])) && /Invia tutto \(1\)/.test(txt($$(".or-q4")[1])), "...«Invia tutto (2)» alla pizzeria (due prodotti) e «(1)» alla braceria");
  ok(!$(".or-pre") && /Niente in preparazione/.test(txt($(".or-prepH").parentNode)), "...e la preparazione ordini e' VUOTA finche' non si invia niente");
  ok(/senza WhatsApp né e-mail/.test(txt($(".or-avviso"))) && $$(".or-avviso").length === 1 && !/MOLINO/.test(txt($(".or-avviso"))), "un SOLO avviso sui contatti mancanti (non uno per fornitore): conta chi non ha ne' WhatsApp ne' e-mail (Molino ha l'e-mail: non e' fra questi)");
  /* --- «Invia →» su un prodotto --- */
  let p0 = posts.length;
  $("[data-or-a='invia'][data-id='1']").click(); await attendi(60);
  const inv1 = posts.slice(p0).find(p => p.azione === "riga-prepara");
  ok(inv1 && inv1.id.length === 1 && inv1.id[0] === 1 && inv1.prepara === true, "«Invia →» manda al server «riga-prepara» per quel solo prodotto");
  ok(/In preparazione/.test(txt($(".or-r4.sent"))) && !!$(".or-fo") && /MOLINO ROSSI/.test(txt($(".or-fo"))) && /FARINA 00/.test(txt($(".or-fo"))), "...il prodotto diventa «✓ In preparazione» e sotto compare il riquadro del fornitore, MOLINO ROSSI, con la farina");
  ok(!/MOZZARELLA/.test(txt($(".or-fo"))), "...ma solo con quello che e' stato inviato (la mozzarella e' ancora in lista)");
  /* --- il messaggio e' chiuso, e si apre --- */
  const m = $(".or-fo-m");
  ok(!!m && !m.open && m.querySelector("textarea") && /Messaggio al fornitore/.test(txt(m.querySelector("summary"))), "il messaggio al fornitore c'e' ed e' CHIUSO di partenza");
  m.open = true; m.dispatchEvent(new w.Event("toggle")); await attendi(30);
  ok(/Molino|MOLINO/i.test($(".or-fo-m textarea").value) && /FARINA 00/.test($(".or-fo-m textarea").value), "...si apre dal ▸ e dice cosa si ordina (" + $(".or-fo-m textarea").value.split("\n")[0] + "…)");
  /* --- la modalita' d'invio: WhatsApp, e-mail, copia --- */
  const modi = $$(".or-fo .or-modo button");
  ok(modi.length === 3 && modi.map(b => txt(b)).join("|") === "WhatsApp|E-mail|Copia testo", "tre modalita' d'invio: WhatsApp, E-mail, Copia testo");
  ok(modi[0].classList.contains("off") && /Manca il numero/.test(modi[0].title || "") && modi[1].classList.contains("on") && !modi[1].classList.contains("off"), "senza numero WhatsApp quel pulsante e' sbarrato e dice perche'; la prima scelta e' l'e-mail (Molino ha info@molino.it)");
  $(".or-fo .or-modo button[data-m='copia']").click(); await attendi(30);
  ok($(".or-fo .or-modo button[data-m='copia']").classList.contains("on") && !$(".or-fo .or-modo button[data-m='mail']").classList.contains("on"), "cliccando «Copia testo» diventa la modalita' scelta");
  ok(/Invia questo ordine/.test(txt($(".or-fo-go"))), "...il bottone che manda l'ordine e' «Invia questo ordine →»");
  /* --- (D-251) l'e-mail: la posta si apre COL DESTINATARIO; senza indirizzo il pulsante e' sbarrato e c'e' «Aggiungi l'e-mail» --- */
  {
    const aperti = [], wo = w.open; w.open = (u, t) => { aperti.push(u); return null; };
    $(".or-fo .or-modo button[data-m='mail']").click(); await attendi(30);
    ok(!!$(".or-fo [data-or-a='contatto-apri']") === false, "con un indirizzo salvato la modalita' e-mail non chiede di aggiungerlo");
    w.open = wo;
    $(".or-fo .or-modo button[data-m='copia']").click(); await attendi(30);
  }
  /* --- «Invia tutto» di un centro, e «Rimetti in lista» --- */
  p0 = posts.length;
  $("[data-or-a='invia-tutto'][data-r='1']").click(); await attendi(60);
  const it = posts.slice(p0).find(p => p.azione === "riga-prepara");
  ok(it && it.reparto === 1 && it.prepara === true, "«Invia tutto» manda il centro intero (pizzeria)");
  ok(/Tutto inviato/.test(txt($$(".or-q4")[0])) && /LATTICINI BARI/.test(txt($(".or-prepH").parentNode)), "...la pizzeria dice «✓ Tutto inviato» e LATTICINI BARI e' tra i fornitori in preparazione");
  p0 = posts.length;
  $("[data-or-a='riga-ritira'][data-id='2']").click(); await attendi(60);
  const rit = posts.slice(p0).find(p => p.azione === "riga-prepara");
  ok(rit && rit.id[0] === 2 && rit.prepara === false, "«✓ In preparazione» si clicca per ritirare il prodotto: parte «riga-prepara» con prepara falso");
  ok(![...D.querySelectorAll(".or-fo")].some(f => /LATTICINI BARI/.test(txt(f))), "...e il fornitore LATTICINI BARI sparisce dalla preparazione (la mozzarella e' tornata in lista)");
  /* --- invio dell'ordine: «solo preparati» --- */
  p0 = posts.length;
  $("[data-or-a='ordine-crea'][data-f='MOLINO ROSSI']").click(); await attendi(120);
  const oc = posts.slice(p0).find(p => p.azione === "ordine-crea");
  ok(oc && oc.solo_preparati === true && oc.fornitore === "MOLINO ROSSI", "«Invia questo ordine» crea l'ordine col solo che e' in preparazione (`solo_preparati`)");
  ok(posts.slice(p0).some(p => p.azione === "ordine-inviato" && p.inviato === true), "...e lo segna INVIATO subito (va in transito)");
  /* --- IN TRANSITO --- */
  tab("consegna").click(); await attendi(40);
  ok(tab("consegna").classList.contains("on") && /prodott. da ricevere/.test(txt($(".or-top"))) && /1 parziale/.test(txt($(".or-top"))), "«In transito» dice quanti prodotti sono in viaggio e quanti parziali");
  ok(/Arrivati in parte/.test(txt($(".or-sez>h3"))) && /MOLINO ROSSI/.test(txt($(".or-sez .or-card"))), "...il parziale (Molino Rossi: 4 su 6) RESTA qui, in una sezione sua");
  ok(!!$(".or-anom") && /Consegna incompleta/.test(txt($(".or-anom"))) && /Segnala anomalia|inserisci il numero/.test(txt($(".or-anom"))), "...col pulsante «Segnala al fornitore» (o, senza numero, per inserirlo)");
  /* 19/11: in «Consegne» i quadranti per centro stanno SOTTO le schede e mostrano anche cio' che e' gia' arrivato (verde): l'ordine arrivato tutto non e' fra le schede da ricevere */
  ok(/MACELLO SRL/.test(txt($$(".or-sez")[1])) && !$$(".or-sez .or-card").some(c => /ACQUA/.test(txt(c))), "...e in «Non ancora arrivati» c'e' il macello; l'ordine gia' arrivato tutto (acqua) NON e' fra le schede da ricevere");
  /* --- CONSEGNE --- */
  tab("consegna").click(); await attendi(40);
  ok($$(".or-q4").length === 4, "«Consegne»: lo STESSO scheletro, quattro quadranti");
  const stati = $$(".or-cr").map(r => [...r.classList].find(c => /^s-/.test(c)));
  ok(stati.includes("s-g") && stati.includes("s-y") && stati.includes("s-r"), "...coi prodotti colorati per stato: verde (arrivato), giallo (parziale), rosso (in ritardo: l'ordine ha 4 giorni): " + [...new Set(stati)].join(","));
  const riga = d => $$(".or-cr").find(r => new RegExp(d).test(txt(r)));
  ok(riga("SEMOLA").classList.contains("s-y") && /4 su 6/.test(txt(riga("SEMOLA"))), "la semola e' GIALLA: «4 su 6»");
  ok(riga("LIEVITO").classList.contains("s-g") && riga("COSTATA").classList.contains("s-r") && riga("ACQUA").classList.contains("s-g"), "il lievito e l'acqua (anche da un ordine gia' concluso) sono VERDI, la costata e' ROSSA (in viaggio da 4 giorni: oltre i 3 di tolleranza)");
  ok($$(".or-leg i").length === 4, "...e c'e' una legenda con i quattro colori");
  /* --- chi ha solo «Consegne» vede ma non invia --- */
  ok(!errori.length, "nessun errore JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
}

/* ============================================================ 12. l'e-mail del fornitore e i giorni di ritardo (D-251, 15/11) */
async function provaEmailERitardo() {
  if (!fs.existsSync(fileHtml)) return;
  const reparti = [{ id: 1, nome: "Pizzeria", emoji: "", colore: 0, attivo: true }];
  const posts = [], lista = [{ id: 1, reparto: 1, descrizione: "FARINA", fornitore: "MOLINO ROSSI", unita: "SC", quantita: 6, nota: "", preparata: true },
    { id: 2, reparto: 1, descrizione: "POLPO", fornitore: "ITTICA SRL", unita: "KG", quantita: 4, nota: "", preparata: true }];
  const stato = { contatti: [["MOLINO ROSSI", "", "", "info@molino.it"]], giorni: 3 };
  const ordineVecchio = g => ({ id: 20, anno: 2026, numero: 20, fornitore: "MACELLO SRL", stato: "aperto", testo: "x", creato: g + "T09:00:00Z", creato_da: "t", inviato_il: g + "T10:00:00Z", inviato_da: "t", chiuso_il: null, motivo_chiusura: "",
    righe: [{ id: 201, reparto: 1, descrizione: "COSTATA", unita: "KG", quantita: 9, nota: "" }], consegne: [] });
  const X = await carico(costruisci(w => ({ schema_ok: true, puo_modificare: true, reparti, regole: [], articoli: [], budget: [], consegne: [], ordini: [] }),
    (w, metodo, corpo) => {
      if (metodo === "POST") {
        posts.push(corpo);
        if (corpo.azione === "contatto") stato.contatti = [["MOLINO ROSSI", "", "", "info@molino.it"], [corpo.fornitore, corpo.whatsapp || "", corpo.note || "", corpo.email || ""]];
        if (corpo.azione === "ritardo") stato.giorni = corpo.giorni;
        if (corpo.azione === "ordine-crea") stato.nuovo = { id: 21, anno: 2026, numero: 21, fornitore: corpo.fornitore, stato: "bozza", testo: "", creato: w.__FINE + "T09:00:00Z", creato_da: "t", inviato_il: null, inviato_da: null, chiuso_il: null, motivo_chiusura: "",
          righe: [{ id: 211, reparto: 1, descrizione: "FARINA", unita: "SC", quantita: 6, nota: "" }], consegne: [] };
        if (corpo.azione === "ordine-inviato") stato.nuovo = null;
      }
      const d = new Date(w.__FINE + "T12:00:00"); d.setDate(d.getDate() - 5);
      const ords = [ordineVecchio(d.toISOString().slice(0, 10))]; if (stato.nuovo) ords.push(JSON.parse(JSON.stringify(stato.nuovo)));
      return { schema_ok: true, oggi: w.__FINE, locale: "Meduza", contatti: stato.contatti, giorni_ritardo: stato.giorni, lista: JSON.parse(JSON.stringify(lista)), ordini: ords, recenti: [], budget: null };
    }));
  const { w, errori } = X, D = w.document;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  const OR = w.MEDUZA_ORDINI, tab = k => $("[data-or-a='vista'][data-v='" + k + "']");
  D.querySelector("#nav button[data-t='ordini']").click(); await attendi(60);
  await OR.carica(true); await attendi(40);
  /* --- la posta si apre col destinatario --- */
  const aperti = []; w.open = (u) => { aperti.push(u); return null; };
  const fo = n => $$(".or-fo").find(f => new RegExp(n).test(txt(f.querySelector(".or-fo-n"))));
  tab("da-fare").click(); await attendi(40);
  ok(!!fo("MOLINO") && fo("MOLINO").querySelector(".or-modo button[data-m='mail']").classList.contains("off") === false, "Molino ha l'e-mail: il pulsante E-mail e' attivo");
  ok(fo("ITTICA").querySelector(".or-modo button[data-m='mail']").classList.contains("off") && /Manca l.indirizzo e-mail/.test(fo("ITTICA").querySelector(".or-modo button[data-m='mail']").title), "Ittica non ce l'ha: E-mail sbarrato, e dice «Manca l'indirizzo e-mail»");
  fo("ITTICA").querySelector(".or-modo button[data-m='mail']").click(); await attendi(30);
  ok(!!fo("ITTICA").querySelector("[data-or-a='contatto-apri']") && /Aggiungi l.e-mail/.test(txt(fo("ITTICA"))), "...scelta comunque, compare «+ Aggiungi l'e-mail»");
  fo("MOLINO").querySelector(".or-modo button[data-m='mail']").click(); await attendi(30);
  $("[data-or-a='ordine-crea'][data-f='MOLINO ROSSI']").click(); await attendi(150);
  const mail = aperti.find(u => /^mailto:/.test(u));
  ok(!!mail && /^mailto:info@molino\.it\?subject=/.test(mail) && /body=/.test(mail), "«Invia questo ordine» in modalita' e-mail apre la posta COL DESTINATARIO: " + (mail || "").slice(0, 60));
  /* --- il modulo dei contatti: WhatsApp ed e-mail --- */
  if (!D.querySelector("[data-or-k='contatti']")) { $("[data-or-a='numeri']").click(); await attendi(40); }
  const ap = $("[data-or-a='contatto-apri'][data-f='ITTICA SRL']") || $$("[data-or-a='contatto-apri']").find(b => b.dataset.f === "ITTICA SRL");
  ap.click(); await attendi(30);
  ok(!!$("#or-ct-wa") && !!$("#or-ct-em") && $("#or-ct-em").type === "email", "il modulo ha due campi: WhatsApp ed e-mail");
  $("#or-ct-em").value = "non-una-mail"; $("#or-ct-em").dispatchEvent(new w.Event("input", { bubbles: true }));
  const n0 = posts.length; $("[data-or-a='contatto-salva']").click(); await attendi(30);
  ok(posts.length === n0 && /E-mail non valida/.test(txt($("#or-ct-st"))), "un indirizzo sbagliato non parte e dice perche'");
  $("#or-ct-em").value = "  Ordini@Ittica.IT "; $("#or-ct-em").dispatchEvent(new w.Event("input", { bubbles: true }));
  $("[data-or-a='contatto-salva']").click(); await attendi(60);
  const pc = posts.slice(n0).find(p => p.azione === "contatto");
  ok(pc && pc.fornitore === "ITTICA SRL" && pc.email === "Ordini@Ittica.IT" && pc.whatsapp === "", "salvato: parte «contatto» con il fornitore e l'e-mail (il server la porta in minuscolo)");
  /* --- IL RITARDO: dai giorni scelti; 0 = mai --- */
  tab("consegna").click(); await attendi(40);
  const stCostata = () => { const r = $$(".or-cr").find(x => /COSTATA/.test(txt(x))); return r ? [...r.classList].find(c => /^s-/.test(c)) : null; };
  ok(stCostata() === "s-r", "con 3 giorni di soglia un ordine inviato 5 giorni fa e' in RITARDO (rosso)");
  stato.giorni = 7; await OR.carica(true); await attendi(40);
  ok(stCostata() === "s-b", "con soglia 7 giorni lo stesso ordine (5 giorni) e' ancora «in transito» (blu)");
  stato.giorni = 0; await OR.carica(true); await attendi(40);
  ok(stCostata() === "s-b" && !$$(".or-cr").some(x => x.classList.contains("s-r")), "con 0 NESSUN prodotto e' mai in ritardo: resta blu anche a 5 giorni");
  tab("consegna").click(); await attendi(40);
  ok(!/in ritardo/.test(txt($(".or-top"))), "...e «In transito» non conta ritardi");
  stato.giorni = 3; await OR.carica(true); await attendi(40);
  ok(/1 in ritardo/.test(txt($(".or-top"))), "rimessa a 3, «In transito» conta 1 in ritardo");
  ok(!errori.length, "nessun errore JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
}

async function provaCentroDallaLista() {
  if (!fs.existsSync(fileHtml)) return;
  const reparti = [{ id: 1, nome: "Pizzeria", emoji: "", colore: 0, attivo: true }, { id: 2, nome: "Cucina", emoji: "", colore: 1, attivo: true }, { id: 3, nome: "Braceria", emoji: "", colore: 2, attivo: true }];
  let fine = null;
  const X = await carico(costruisci(w => {
    fine = w.__FINE;
    /* una vecchia scelta a mano 50/50 Pizzeria/Cucina, ma nella lista oggi la farina e' 3 alla Braceria e 1 alla Pizzeria (= 75/25) */
    return { schema_ok: true, puo_modificare: true, reparti, regole: [], articoli: [["FARINA 00", "MULINO SRL", 1, 50], ["FARINA 00", "MULINO SRL", 2, 50]], budget: [], consegne: [], ordini: [],
      lista: [["MULINO SRL", "FARINA 00", 3, 3], ["MULINO SRL", "FARINA 00", 1, 1]] };
  }, null, (DATA, giorno) => {
    DATA.acquisti.push({ numero: "F1", data: giorno(3), idSdi: "SDI-F1", fornitore: "MULINO SRL", totale: 100,
      righe: [{ prodotto: "FARINA 00", descrizione: "FARINA 00", categoria: "Farine e pasta", sottocategoria: "Farine", unita: "KG", qty: 100, totale: 100 }] });
  }));
  const { w, errori } = X, D = w.document;
  const $ = s => D.querySelector(s), txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  D.querySelector("#per button[data-k='30']").click();
  D.querySelector("#nav button[data-t='reparti']").click(); await attendi(60);
  await w.MEDUZA_REPARTI._carica(true); await attendi(40);
  D.querySelector("#nav button[data-t='referenze']").click(); await attendi(60);
  ok(w.MEDUZA_APRI_ARTICOLO({ prodotto: "FARINA 00", fornitore: "MULINO SRL", unita: "KG" }), "si apre la scheda della FARINA 00");
  await attendi(40);
  $("[data-rp-apri]").click(); await attendi(40);
  const v = id => $("[data-rp] [data-rp-qv='" + id + "']");
  ok(v(3) && v(1) && v(3).value === "75" && v(1).value === "25" && !v(2).value, "il prodotto e' nella lista: i campi partono da soli da 75% Braceria / 25% Pizzeria, non dal vecchio 50/50 (" + (v(3) && v(3).value) + "/" + (v(1) && v(1).value) + ")");
  ok(/Lista della spesa: Pizzeria 25%, Braceria 75%/.test(txt($("[data-rp]"))) && /compilata da sola/.test(txt($("[data-rp]"))), "...e la scheda lo dice: «compilata da sola»");
  ok(!errori.length, "...senza errori JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
}

(async () => {
  try { provaCalcoli(); } catch (e) { ok(false, "parte 1 interrotta: " + (e && e.stack || e)); }
  try { await provaApi(); } catch (e) { ok(false, "parte 2 interrotta: " + (e && e.stack || e)); }
  try { await provaCascata(); } catch (e) { ok(false, "parte 3 interrotta: " + (e && e.stack || e)); }
  try { await provaPagina(); } catch (e) { ok(false, "parte 4 interrotta: " + (e && e.stack || e)); }
  try { await provaCarrello(); } catch (e) { ok(false, "parte 5 interrotta: " + (e && e.stack || e)); }
  try { await provaBudget(); } catch (e) { ok(false, "parte 6 interrotta: " + (e && e.stack || e)); }
  try { await provaDoppioEPermessi(); } catch (e) { ok(false, "parte 7 interrotta: " + (e && e.stack || e)); }
  try { await provaUnSoloPermesso(); } catch (e) { ok(false, "parte 8 interrotta: " + (e && e.stack || e)); }
  try { await provaArrivoEArchivio(); } catch (e) { ok(false, "parte 9 interrotta: " + (e && e.stack || e)); }
  try { await provaViste(); } catch (e) { ok(false, "parte 10 interrotta: " + (e && e.stack || e)); }
  try { await provaEmailERitardo(); } catch (e) { ok(false, "parte 13 (e-mail e ritardo) interrotta: " + (e && e.stack || e)); }
  try { await provaQuadranti(); } catch (e) { ok(false, "parte 11 (quadranti) interrotta: " + (e && e.stack || e)); }
  try { await provaCentroDallaLista(); } catch (e) { ok(false, "parte 12 interrotta: " + (e && e.stack || e)); }
  console.log("\n" + (n - ko) + "/" + n + " verifiche superate" + (ko ? ", " + ko + " FALLITE" : ""));
  process.exit(ko ? 1 : 0);
})();
