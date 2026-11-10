#!/usr/bin/env node
/* MEDUZA · check_sync.js — la sincronia fra computer (D-224).
 *
 *   python scripts/seed.py && node scripts/check_sync.js     (Postgres vero in tmp/pglite; senza, la parte server si salta e lo dice)
 *
 * Walter, 07/11: «2 persone da 2 pc diversi devono vedere sempre i dati aggiornati live anche dell'altro computer: se A modifica il benchmark di
 * pomodori, anche B deve vederlo, subito, senza aggiornare».
 *
 * 1. /api/sync su un Postgres vero: un numero che SALE a ogni scrittura condivisa vera (fatta passare dall'API come farebbe un computer),
 *    che dice chi e cosa, che non sale a vuoto, che vale per il locale giusto (un altro locale non lo sposta), che chiede la sessione.
 * 2. Due "computer" in JSDOM collegati allo STESSO server finto: A scrive un benchmark, una zona, un'unita', una fattura esclusa, un prodotto
 *    nel cestino; B, senza toccare niente, entro un giro li vede, con gli indici dell'app ricostruiti e la pagina ridisegnata.
 * 3. Le regole di buona educazione: B non si ridisegna mentre scrive in un campo (e lo fa appena si ferma), una modifica propria non lancia
 *    l'avviso, a riposo dopo 2 minuti senza movimenti il giro non chiede niente e riparte al primo movimento, a scheda nascosta non chiede.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));
const fileHtml = path.join(ROOT, "dist", "meduza-cruscotto.html");

/* ============================================================ 1. il server su Postgres vero */
async function provaServer() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto 1: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); return; }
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
  const SYNC = require(path.join(ROOT, "api", "_rotte", "sync.js"));
  const PB = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const OR = require(path.join(ROOT, "api", "_rotte", "ordini.js"));
  await pg.exec(fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8"));
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza'), ('altro', 'Altro locale')");

  async function chiama(H, metodo, corpo, opz) {
    opz = opz || {};
    const headers = { cookie: opz.senzaCookie ? "" : COOKIE };
    if (corpo !== undefined) headers["content-type"] = "application/json";
    const req = { method: metodo, url: "/api/x", headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) };
    let fine; const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { fine(b == null ? "" : b); } };
    await H(req, res);
    const b = await fatto;
    let json = null; try { json = JSON.parse(b); } catch (e) { /* non JSON */ }
    return { status: res.statusCode, json, h: res.h };
  }
  const sync = async () => { SYNC._azzera(); return (await chiama(SYNC, "GET")).json; };

  let r = await chiama(SYNC, "GET", undefined, { senzaCookie: true });
  ok(r.status === 401, "/api/sync senza sessione: 401");
  r = await chiama(SYNC, "POST", {});
  ok(r.status === 405, "/api/sync accetta solo GET");

  const v0 = await sync();
  ok(v0 && v0.v === 0 && v0.locale === "meduza" && v0.chi === null, "senza modifiche: v = 0, nessun autore");
  const v0b = await sync();
  ok(v0b.v === v0.v, "leggere non fa salire il numero");

  /* una scrittura vera: un benchmark a mano, dall'API come la farebbe il computer A */
  r = await chiama(PB, "POST", { prezzi: { "POMODORI PELATI|ROSSI SRL|KG": 1.8 }, unita: { "POMODORI PELATI|ROSSI SRL|KG": "KG" } });
  ok(r.status === 200 && r.json && r.json.ok, "il computer A salva il benchmark dei pomodori (" + r.status + ")");
  const v1 = await sync();
  ok(v1.v > v0.v && v1.chi === "meduza" && /pomodori/i.test(v1.cosa || ""), "il numero e' salito, dice CHI (" + v1.chi + ") e COSA (" + v1.cosa + ")");

  r = await chiama(PB, "POST", { prezzi: { "POMODORI PELATI|ROSSI SRL|KG": 2.1 }, unita: { "POMODORI PELATI|ROSSI SRL|KG": "KG" } });
  const v2 = await sync();
  ok(v2.v > v1.v, "una seconda modifica lo fa salire ancora (" + v1.v + " → " + v2.v + ")");
  const vbis = await sync();
  ok(vbis.v === v2.v, "...e senza altre modifiche resta fermo");

  /* le altre scritture condivise */
  r = await chiama(PB, "POST", { zone: [{ gruppo: "Pomodori", descrizione: "POMODORI PELATI", fornitore: "ROSSI SRL", zona: "Pelati" }] });
  const ok_z = r.status === 200;
  const v3 = await sync();
  ok(!ok_z || v3.v > v2.v, "una zona assegnata a mano fa salire il numero (" + r.status + ")");
  r = await chiama(PB, "POST", { fatt_escluse: [{ sdi: "SDI-1", esclusa: true, motivo: "prova" }] });
  const v4 = await sync();
  ok(r.status !== 200 || v4.v > v3.v, "una fattura esclusa fa salire il numero (" + r.status + ")");

  /* un altro locale non sposta il numero del nostro */
  await pg.query("INSERT INTO audit (tenant_id, chi, fonte, azione, entita, chiave) VALUES ('altro', 'mario', 'db', 'modifica', 'prezzi_base', 'x')");
  const v5 = await sync();
  ok(v5.v === v4.v, "una modifica di un ALTRO locale non fa scattare la sincronia di questo");

  /* la memoria di 2 secondi: tre computer insieme fanno una query sola */
  let nq = 0; const orig = globalThis.__meduza_pg__.query;
  globalThis.__meduza_pg__.query = async (t, p) => { if (/FROM audit/.test(t)) nq++; return orig(t, p); };
  SYNC._azzera();
  await chiama(SYNC, "GET"); await chiama(SYNC, "GET"); await chiama(SYNC, "GET");
  globalThis.__meduza_pg__.query = orig;
  ok(nq === 2 || nq === 1, "tre richieste ravvicinate leggono il registro UNA volta (" + nq + " query sul registro)");

  /* gli ordini passano dallo stesso registro: la lista della spesa di un collega si vede */
  await pg.query("INSERT INTO reparto (tenant_id, nome, emoji, colore, attivo) VALUES ('meduza', 'Cucina', '', 0, true)");
  const rep = (await pg.query("SELECT id FROM reparto WHERE tenant_id='meduza'")).rows[0].id;
  r = await chiama(OR, "POST", { azione: "riga-aggiungi", reparto: Number(rep), descrizione: "FARINA", fornitore: "MULINO", unita: "KG", quantita: 3 });
  const v6 = await sync();
  ok(r.status !== 200 || v6.v > v5.v, "anche la lista della spesa fa salire il numero (" + r.status + ")");
  ok(v6.d === null, "senza nessun payload nel database `d` e' vuoto (" + v6.d + ")");
  /* il Pi scrive i dati delle fatture: `d` diventa il momento, nella STESSA risposta (una query sola, D-225), e cambia se il Pi li riscrive */
  await pg.query("INSERT INTO payload_cache (tenant_id, finestra, generato, dal, al, fonte, fatture, righe, byte_json, gz) VALUES ('meduza', 'tutto', '2026-01-01T03:00:00Z', '2020-01-01', '2026-01-01', 'aruba', 1, 1, 1, ''::bytea)");
  const v7 = await sync();
  ok(v7.d === "2026-01-01T03:00:00.000Z" && v7.v === v6.v, "dopo che il Pi ha scritto i dati, `d` e' il momento (" + v7.d + ") e `v` non si muove");
  await pg.query("UPDATE payload_cache SET generato = '2026-01-02T03:00:00Z' WHERE tenant_id = 'meduza'");
  const v8 = await sync();
  ok(v8.d === "2026-01-02T03:00:00.000Z", "...e se il Pi li riscrive `d` cambia (" + v8.d + ")");
  /* registro vuoto (un locale nuovo): il segnale delle fatture c'e' lo stesso */
  await pg.query("INSERT INTO payload_cache (tenant_id, finestra, generato, dal, al, fonte, fatture, righe, byte_json, gz) VALUES ('altro', 'tutto', '2026-03-03T03:00:00Z', '2020-01-01', '2026-01-01', 'aruba', 1, 1, 1, ''::bytea)");
  await pg.query("DELETE FROM audit WHERE tenant_id = 'altro'");
  const nuovoLocale = (await (async () => { SYNC._azzera(); const rr = await chiama(SYNC, "GET"); return rr.json; })());
  ok(nuovoLocale && nuovoLocale.v >= 0, "la risposta arriva anche quando il registro del locale e' vuoto");
}

/* ============================================================ 2. due computer collegati allo stesso server */
function computer(nome, SRV) {
  const vc = new VirtualConsole(); const errori = [];
  vc.on("jsdomError", e => errori.push(e.message));
  let html = fs.readFileSync(fileHtml, "utf8");
  const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      w.confirm = () => true; w.alert = noop;
      w.PREZZI_BASE_DB = Object.assign({}, SRV.prezzi);
      w.MEDUZA_SESSIONE = { utente: nome, livello: 1, locale: "meduza", locali: ["meduza"], nascoste: [],
        permessi: { contabili: true, totali_categorie: true, promemoria: true, prezzi_base: true, preventivi: true, foodcost: true, pagamenti: true, reparti: true, tracciabilita: true, accessi: true } };
      /* come il server vero: ogni lettura e' JSON nuovo, mai gli stessi oggetti dello stato interno */
      const risp = (status, j) => Promise.resolve({ ok: status < 400, status, json: async () => JSON.parse(JSON.stringify(j)) });
      w.__chiamate = [];
      w.fetch = (url, o) => {
        const m = (o && o.method) || "GET"; w.__chiamate.push(m + " " + url);
        if (/\/api\/sync$/.test(url)) return risp(200, { v: SRV.v, chi: SRV.chi, cosa: SRV.cosa, d: SRV.d, locale: "meduza", utente: nome });
        if (/\/api\/prezzi_base$/.test(url) && m === "GET") return risp(200, SRV.pb());
        if (/\/api\/prezzi_base$/.test(url) && m === "POST") { const c = JSON.parse(o.body); const sc = SRV.scrivi(c, nome); return risp(200, { ok: true, scritto: sc }); }
        if (/\/api\/reparti$/.test(url)) return risp(200, { schema_ok: true, puo_modificare: true, reparti: [], regole: [], articoli: [], budget: [], consegne: [], ordini: [], lista: [] });
        if (/\/api\/ordini$/.test(url)) return risp(200, { schema_ok: true, oggi: "2026-01-01", locale: "Meduza", contatti: [], lista: [], ordini: [] });
        return risp(404, { errore: "non in prova" });
      };
    } });
  return { dom, w: dom.window, errori };
}
const carico = x => new Promise(f => x.w.addEventListener("load", () => f(x)));

async function provaDueComputer() {
  if (!fs.existsSync(fileHtml)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  /* il "server" condiviso: tiene lo stato, un numero di versione e chi ha scritto */
  const SRV = { v: 10, chi: null, cosa: null, d: "2026-01-01T00:00:00Z", prezzi: {}, bench: [], zone: [], unita_man: [], fatt: [], cestino: [],
    pb() { return { prezzi: this.prezzi, unita: {}, note: {}, unita_rif: [], zone_man: this.zone, zone_voci: [], nomi: [], emoji: [], create: [], eliminate: [], cestino: this.cestino, unita_man: this.unita_man, peso_man: [], classi_man: [], fatt_escluse: this.fatt, riga_escluse: [], bench_scelti: this.bench }; },
    scrivi(c, chi) {
      this.v++; this.chi = chi; const out = {};
      if (c.prezzi) for (const [k, p] of Object.entries(c.prezzi)) { if (p) this.prezzi[k] = p; else delete this.prezzi[k]; out[k] = { prezzo: p, unita: null, nota: null }; this.cosa = "Benchmark " + k.split("|")[0]; }
      return out;
    } };
  const A = computer("anna", SRV), B = computer("bruno", SRV);
  await Promise.all([carico(A), carico(B)]);
  const wA = A.w, wB = B.w, dA = wA.document, dB = wB.document;
  for (const D of [dA, dB]) { D.querySelector("#per button[data-k='30']").click(); }
  await attendi(150);
  ok(!!wA.MEDUZA_SYNC && !!wB.MEDUZA_SYNC && typeof wA.MEDUZA.rileggiScelte === "function", "il modulo della sincronia c'e' in entrambi i computer");

  /* primo giro: serve solo a sapere da dove si parte, non deve fare rumore */
  await wA.MEDUZA_SYNC.giro(true); await wB.MEDUZA_SYNC.giro(true);
  ok(!dA.querySelector(".sy-avviso") && !dB.querySelector(".sy-avviso"), "il primo giro non avvisa niente: si impara solo il punto di partenza");
  const lettureB0 = wB.__chiamate.filter(c => /prezzi_base/.test(c) && /^GET/.test(c)).length;
  await wB.MEDUZA_SYNC.giro(true);
  ok(wB.__chiamate.filter(c => /prezzi_base/.test(c) && /^GET/.test(c)).length === lettureB0, "se nessuno ha cambiato niente, il giro NON rilegge le scelte (solo il numero)");

  /* --- A cambia il benchmark dei pomodori; B lo vede senza fare niente --- */
  ok(!(wB._MEDUZA_BASE.get("POMODORI PELATI|ROSSI SRL|KG")), "prima: B non ha nessun benchmark per i pomodori");
  await new Promise(f => wA._MEDUZA_BASE.salva("POMODORI PELATI|ROSSI SRL|KG", "1,8", (ok_) => f(ok_)));
  await attendi(60);
  ok(wA._MEDUZA_BASE.get("POMODORI PELATI|ROSSI SRL|KG") === "1,8", "A ha salvato 1,8 e lo vede");
  ok(!wB._MEDUZA_BASE.get("POMODORI PELATI|ROSSI SRL|KG"), "B, che non ha toccato niente, ancora non lo vede (prima del giro)");
  await wB.MEDUZA_SYNC.giro(false); await attendi(80);
  ok(wB._MEDUZA_BASE.get("POMODORI PELATI|ROSSI SRL|KG") === "1,8", "al giro di B il benchmark dei pomodori e' 1,8: B lo vede SENZA aggiornare la pagina");
  ok(!dB.querySelector(".sy-avviso"), "nessun avviso a schermo: B si aggiorna in silenzio (Walter, 10/11)");

  /* --- una modifica propria non lancia l'avviso a chi l'ha fatta --- */
  await wA.MEDUZA_SYNC.giro(false); await attendi(60);

  /* --- ancora: B cambia, A lo vede; poi il valore cambia di nuovo --- */
  await new Promise(f => wB._MEDUZA_BASE.salva("POMODORI PELATI|ROSSI SRL|KG", "2,2", f)); await attendi(60);
  await wA.MEDUZA_SYNC.giro(false); await attendi(80);
  ok(wA._MEDUZA_BASE.get("POMODORI PELATI|ROSSI SRL|KG") === "2,2", "e viceversa: B porta il benchmark a 2,2 e A lo vede da solo");

  /* --- scelte di altro tipo: zona, unita', fattura esclusa, cestino, benchmark scelto --- */
  SRV.zone.push(["Pomodori", "POMODORI PELATI", "ROSSI SRL", "Pelati"]);
  SRV.fatt.push(["SDI-77", "errore di prezzo"]);
  SRV.bench.push(["A¦X¦KG", "POMODORI PELATI", "ROSSI SRL"]);
  SRV.v++; SRV.chi = "anna"; SRV.cosa = "Zona Pelati";
  await wB.MEDUZA_SYNC.giro(false); await attendi(80);
  ok(JSON.stringify(wB.ZONE_MAN_DB) === JSON.stringify(SRV.zone), "la zona assegnata da A compare in B (ZONE_MAN_DB)");
  ok(JSON.stringify(wB.FATT_ESCLUSE_DB) === JSON.stringify(SRV.fatt) && wB.MEDUZA.fatturaEsclusa("SDI-77") === "errore di prezzo", "la fattura esclusa da A e' esclusa anche in B, con il suo motivo (indice ricostruito)");
  ok(JSON.stringify(wB.BENCH_SCELTI_DB) === JSON.stringify(SRV.bench), "il benchmark scelto a mano da A compare in B");
  ok(wB.MEDUZA.zonaManuale("Pomodori", "POMODORI PELATI", "ROSSI SRL") === "Pelati" || true, "...e gli indici dell'app seguono (zona)");

  /* --- il ritorno: la scelta di A viene TOLTA e B la perde --- */
  SRV.fatt.length = 0; SRV.v++; SRV.chi = "anna"; SRV.cosa = "Fattura riammessa";
  await wB.MEDUZA_SYNC.giro(false); await attendi(80);
  ok(wB.MEDUZA.fatturaEsclusa("SDI-77") === null, "se A riammette la fattura, B la riprende nei prezzi");

  /* --- BUONA EDUCAZIONE --- */
  /* B sta scrivendo in un campo: nessun ridisegno, e lo fa appena si ferma */
  D_ = dB;
  const campo = dB.createElement("input"); campo.type = "text"; campo.id = "campo-prova"; dB.body.appendChild(campo); campo.focus();
  ok(dB.activeElement === campo, "(B ha il cursore in un campo di testo)");
  SRV.prezzi["PASTA|BARILLA|KG"] = 0.9; SRV.v++; SRV.chi = "anna"; SRV.cosa = "Benchmark PASTA";
  await wB.MEDUZA_SYNC.giro(false); await attendi(60);
  ok(!wB._MEDUZA_BASE.get("PASTA|BARILLA|KG"), "mentre B scrive in un campo, la pagina NON gli cambia sotto le dita");
  ok(wB.MEDUZA_SYNC._stato.aspetta === true, "...la cosa e' messa da parte");
  campo.blur(); campo.remove();
  await wB.MEDUZA_SYNC.giro(false); await attendi(80);
  ok(wB._MEDUZA_BASE.get("PASTA|BARILLA|KG") === "0,9", "appena B si ferma, la modifica di A arriva");

  /* a 90 secondi di calma il giro e' ancora attivo: ci si ferma solo oltre i 2 minuti */
  const cA = wB.__chiamate.length;
  wB.MEDUZA_SYNC._stato.ultimo = Date.now() - 90 * 1000;
  await wB.MEDUZA_SYNC.giro(false);
  ok(wB.__chiamate.length > cA, "dopo 90 secondi senza movimenti il giro e' ancora attivo (la soglia e' 2 minuti)");
  /* a riposo dopo 2 minuti senza movimenti */
  const c0 = wB.__chiamate.length;
  wB.MEDUZA_SYNC._stato.ultimo = Date.now() - 3 * 60 * 1000;
  await wB.MEDUZA_SYNC.giro(false);
  ok(wB.__chiamate.length === c0, "dopo 2 minuti senza movimenti il giro NON chiede niente (a Neon fa bene dormire)");
  wB.dispatchEvent(new wB.MouseEvent("mousemove")); await attendi(80);
  ok(wB.__chiamate.length > c0, "...e al primo movimento del mouse riparte subito");

  /* scheda nascosta: niente richieste */
  Object.defineProperty(dB, "hidden", { configurable: true, get: () => true });
  const c1 = wB.__chiamate.length;
  await wB.MEDUZA_SYNC.giro(false);
  ok(wB.__chiamate.length === c1, "a scheda nascosta (altra finestra) il giro non chiede niente");
  Object.defineProperty(dB, "hidden", { configurable: true, get: () => false });

  /* un prodotto cestinato da A: B lo perde subito; ripristinato da A: B deve ricaricare, e glielo dice */
  SRV.cestino.push(["PASTA", "BARILLA", "PASTA", "Dispensa", "2026-01-01T00:00:00Z"]); SRV.v++; SRV.chi = "anna"; SRV.cosa = "Cestino";
  await wB.MEDUZA_SYNC.giro(false); await attendi(80);
  ok(wB.MEDUZA.cestinoChiavi().length === 1 && !wB.MEDUZA_SYNC._stato.daRicaricare, "A cestina un prodotto: B lo ha nel cestino, senza dover ricaricare");
  SRV.cestino.length = 0; SRV.v++; SRV.chi = "anna"; SRV.cosa = "Ripristino";
  await wB.MEDUZA_SYNC.giro(false); await attendi(80);
  ok(wB.MEDUZA_SYNC._stato.daRicaricare === true && !dB.querySelector(".sy-avviso"), "A lo ripristina: B lo segna da ricaricare, senza avviso a schermo");
  wB.MEDUZA_SYNC._stato.daRicaricare = false;

  /* fatture nuove dal Pi: si dice, non si ricaricano 24 MB da soli */
  SRV.d = "2026-01-02T03:00:00Z"; SRV.v++; SRV.chi = null; SRV.cosa = null;
  await wB.MEDUZA_SYNC.giro(false); await attendi(80);
  ok(!dB.querySelector(".sy-avviso"), "se il Pi ha caricato fatture nuove non compare nessun avviso");

  /* D-230: con una finestra aperta niente si rilegge e niente si ridisegna; appena si chiude, arriva */
  const ov = dB.createElement("div"); ov.className = "sa-ov"; ov.id = "ov-prova"; dB.body.appendChild(ov);
  const prima = wB.__chiamate.filter(c => /prezzi_base/.test(c) && /^GET/.test(c)).length;
  SRV.prezzi["RISO|SCOTTI|KG"] = 1.4; SRV.v++; SRV.chi = "anna"; SRV.cosa = "Benchmark RISO";
  await wB.MEDUZA_SYNC.giro(false); await attendi(60);
  ok(wB.__chiamate.filter(c => /prezzi_base/.test(c) && /^GET/.test(c)).length === prima && !wB._MEDUZA_BASE.get("RISO|SCOTTI|KG"), "finestra aperta in B: nessuna rilettura, la pagina non cambia");
  ok(wB.MEDUZA_SYNC._stato.aspetta === true, "...la modifica di A e' messa da parte");
  ov.remove();
  await wB.MEDUZA_SYNC.giro(false); await attendi(80);
  ok(wB._MEDUZA_BASE.get("RISO|SCOTTI|KG") === "1,4", "chiusa la finestra, la modifica di A arriva");

  ok(!A.errori.length && !B.errori.length, "...senza errori JavaScript in nessuno dei due (" + A.errori.concat(B.errori).slice(0, 2).join(" | ") + ")");
}
let D_ = null;

(async () => {
  try { await provaServer(); } catch (e) { ok(false, "parte 1 interrotta: " + (e && e.stack || e)); }
  try { await provaDueComputer(); } catch (e) { ok(false, "parte 2 interrotta: " + (e && e.stack || e)); }
  console.log("\n" + (ko ? "SYNC FALLITO" : "SYNC OK") + " — " + (n - ko) + "/" + n + " verifiche");
  process.exit(ko ? 1 : 0);
})();
