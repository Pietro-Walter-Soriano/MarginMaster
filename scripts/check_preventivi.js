#!/usr/bin/env node
/* MEDUZA · check_preventivi.js — il modulo Preventivi (D-108).
 *
 *   python scripts/seed.py && node scripts/check_preventivi.js     (dati sintetici, nessun DB del cliente)
 *
 * Walter, 09/10: «selezionare i prodotti e formare una lista da inviare ad altri fornitori per
 * richiedere quotazione prezzi; l'invio deve avvenire tramite WhatsApp o e-mail».
 *
 * 1. L'API /api/preventivi su un Postgres vero (PGlite, installato in tmp/pglite: fuori dal repo).
 *    Senza PGlite questa parte si salta e lo dice: npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17
 *    schema.sql applicato due volte; rubrica con validazioni, nome unico, audit del solo cambiato;
 *    invio che crea la richiesta e quelli dopo che si appendono; recapito preso dal database e non
 *    dal client; chiavi sconosciute che non entrano; cancellazioni; altro tenant invisibile; ogni
 *    invio nasce «non inviata» e «inviata» si segna a mano (D-109), con audit solo se cambia.
 * 2. La vista vera in JSDOM, con un server finto: scelta dei prodotti dal periodo, lista con righe a
 *    mano, rubrica, anteprima senza il prezzo di oggi ne' il fornitore di oggi, link wa.me e mailto
 *    giusti (numeri all'italiana col 39), invii in fila sulla stessa richiesta, lista cambiata =
 *    richiesta nuova, errore del server mostrato, bozza ricordata dal browser, storico che riprende
 *    una lista, «+ Preventivo» dalla scheda di Articoli, scheda nascosta senza il permesso; aperto =
 *    «non inviata», «Segna come inviata» e ritorno, spunta non salvata che non cambia; scelta di
 *    macro/categorie/sottocategorie/micro-categorie/zone da una barra (D-110), anche piu' d'una;
 *    Promemoria dopo Tracciabilita', senza emoji.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));

/* ============================================================ 1. API su Postgres vero */
async function provaApi() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) {
    console.log("salto 1: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)");
    return;
  }
  const { PGlite } = require(dirPg);
  const pg = new PGlite();
  const q = async (t, p) => {
    const r = await pg.query(t, p || []);
    return { rows: r.rows, rowCount: r.affectedRows || r.rows.length };
  };
  /* il pool che api/_lib/db.js tiene su globalThis: una sessione sola, le prove vanno in fila */
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove";
  process.env.MEDUZA_TENANT = "meduza";
  const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
  process.env.MEDUZA_USER = "meduza";
  process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove");
  process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const CFG = A.config(process.env);
  const COOKIE = A.COOKIE + "=" + A.cookieEnv(CFG);
  const H = require(path.join(ROOT, "api", "_rotte", "preventivi.js"));

  const schema = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(schema);
  await pg.exec(schema);
  ok(true, "schema.sql si applica due volte di seguito (idempotente)");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza — Bisceglie'), ('altro', 'Altro locale')");

  async function chiama(metodo, url, corpo, opz) {
    opz = opz || {};
    const headers = { cookie: opz.senzaCookie ? "" : COOKIE };
    if (corpo !== undefined) headers["content-type"] = opz.ct || "application/json";
    const req = { method: metodo, url, headers, body: corpo === undefined ? undefined : (typeof corpo === "string" ? corpo : JSON.stringify(corpo)) };
    let fine;
    const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { fine(b || ""); } };
    await H(req, res);
    const testo = await fatto;
    let json = null;
    try { json = testo ? JSON.parse(testo) : null; } catch (e) { json = null; }
    return { status: res.statusCode, json };
  }
  const conta = async (t, w) => Number((await pg.query("SELECT count(*)::int n FROM " + t + (w ? " WHERE " + w : ""))).rows[0].n);
  const audit = async () => (await pg.query("SELECT azione, entita, chiave, etichetta, campi FROM audit ORDER BY id")).rows;

  ok((await chiama("GET", "/api/preventivi", undefined, { senzaCookie: true })).status === 401, "senza cookie: 401");
  ok((await chiama("PUT", "/api/preventivi", {})).status === 405, "PUT: 405");
  let r = await chiama("GET", "/api/preventivi");
  ok(r.status === 200 && r.json.locale === "Meduza — Bisceglie" && !r.json.fornitori.length && !r.json.richieste.length,
    "GET a vuoto: il nome del locale dal tenant, rubrica e storico vuoti");

  /* --- rubrica --- */
  ok((await chiama("POST", "/api/preventivi", { azione: "fornitore", nome: "Rossi", whatsapp: "3331234567" }, { ct: "text/plain" })).status === 415,
    "POST senza Content-Type JSON: 415");
  const errore = async (corpo, cod, m) => {
    const x = await chiama("POST", "/api/preventivi", corpo);
    ok(x.status === cod && x.json && typeof x.json.errore === "string", m + " → " + cod + (x.json && x.json.errore ? " («" + x.json.errore + "»)" : ""));
  };
  await errore({ azione: "fornitore", nome: "Rossi" }, 400, "fornitore senza recapiti");
  await errore({ azione: "fornitore", nome: "  ", whatsapp: "3331234567" }, 400, "nome vuoto");
  await errore({ azione: "fornitore", nome: "x".repeat(121), whatsapp: "3331234567" }, 400, "nome oltre 120 caratteri");
  await errore({ azione: "fornitore", nome: "Rossi", whatsapp: "333-12" }, 400, "numero con meno di 6 cifre");
  await errore({ azione: "fornitore", nome: "Rossi", whatsapp: "333 123 4567 int. 2" }, 400, "numero con lettere");
  await errore({ azione: "fornitore", nome: "Rossi", email: "rossi@" }, 400, "e-mail senza dominio");
  await errore({ azione: "fornitore", nome: "Rossi", email: "a b@rossi.it" }, 400, "e-mail con spazio");
  await errore({ azione: "fornitore", nome: "Ros\u0007si", email: "o@rossi.it" }, 400, "carattere di controllo nel nome");
  await errore({ azione: "boh" }, 400, "azione sconosciuta");
  r = await chiama("POST", "/api/preventivi", { azione: "fornitore", nome: "  Ortofrutta   Rossi ", whatsapp: "+39 333 123 4567", note: "consegna il martedì" });
  ok(r.status === 200 && r.json.fornitore.id > 0 && r.json.fornitore.nome === "Ortofrutta Rossi" && r.json.fornitore.email === null,
    "fornitore nuovo: nome ripulito dagli spazi, e-mail assente = null");
  const ROSSI = r.json.fornitore.id;
  await errore({ azione: "fornitore", nome: "ORTOFRUTTA rossi", email: "x@y.it" }, 409, "stesso nome a meno di maiuscole");
  r = await chiama("POST", "/api/preventivi", { azione: "fornitore", nome: "Bianchi Ittica", email: "ordini@bianchi.it" });
  const BIANCHI = r.json.fornitore.id;
  ok(r.status === 200 && BIANCHI > ROSSI, "secondo fornitore, solo e-mail");
  await errore({ azione: "fornitore", id: BIANCHI, nome: "Ortofrutta Rossi", email: "ordini@bianchi.it" }, 409, "rinominare un fornitore col nome di un altro");
  await errore({ azione: "fornitore", id: 99999, nome: "Fantasma", email: "f@f.it" }, 404, "modificare un fornitore che non c'e'");
  r = await chiama("POST", "/api/preventivi", { azione: "fornitore", id: ROSSI, nome: "Ortofrutta Rossi", whatsapp: "+39 333 123 4567", email: "rossi@orto.it", note: "consegna il martedì" });
  let au = await audit();
  const ultimaR = au[au.length - 1];
  ok(r.status === 200 && r.json.fornitore.email === "rossi@orto.it" && ultimaR.azione === "modifica"
    && ultimaR.entita === "fornitore_preventivo" && Object.keys(ultimaR.campi).join() === "email"
    && ultimaR.campi.email.da === null && ultimaR.campi.email.a === "rossi@orto.it",
    "modifica: nell'audit c'e' solo il campo cambiato (email, da null)");
  const nAud = au.length;
  await chiama("POST", "/api/preventivi", { azione: "fornitore", id: ROSSI, nome: "Ortofrutta Rossi", whatsapp: "+39 333 123 4567", email: "rossi@orto.it", note: "consegna il martedì" });
  ok((await audit()).length === nAud, "risalvare uguale non scrive audit");

  /* --- invii --- */
  const righe = [
    { k: "POLPO|Senegal", prodotto: "POLPO VERACE — Senegal", qta: "20", unita: "KG", nota: "T4", rif: { p: 12.5, u: "KG", f: "PESCHERIA X", d: "2026-10-01" }, cattivo: "<script>" },
    { k: "mano:1", prodotto: "Bicchieri 200 cc", qta: "", unita: "PZ", nota: "" },
  ];
  await errore({ azione: "invio", fornitore: ROSSI, canale: "whatsapp", righe: [] }, 400, "invio con la lista vuota");
  await errore({ azione: "invio", fornitore: ROSSI, canale: "piccione", righe }, 400, "canale sconosciuto");
  await errore({ azione: "invio", fornitore: ROSSI, canale: "whatsapp", righe: [{ prodotto: "" }] }, 400, "riga senza prodotto");
  await errore({ azione: "invio", fornitore: ROSSI, canale: "whatsapp", righe: [{ prodotto: "x", rif: { p: "12" } }] }, 400, "prezzo di riferimento non numerico");
  await errore({ azione: "invio", fornitore: ROSSI, canale: "whatsapp", righe: Array.from({ length: 301 }, (_, i) => ({ prodotto: "p" + i })) }, 400, "301 righe");
  await errore({ azione: "invio", fornitore: 99999, canale: "whatsapp", righe }, 404, "fornitore che non c'e'");
  ok(await conta("preventivo_richiesta") === 0, "...e nessuna richiesta e' nata dagli invii rifiutati");
  r = await chiama("POST", "/api/preventivi", { azione: "invio", fornitore: ROSSI, canale: "whatsapp", righe,
    intro: "vorremmo un'offerta.", chiusura: "Grazie" });
  const RICH = r.json && r.json.richiesta && r.json.richiesta.id;
  ok(r.status === 200 && RICH > 0 && r.json.invio.recapito === "+39 333 123 4567" && r.json.invio.fornitore === "Ortofrutta Rossi"
    && r.json.invio.canale === "whatsapp" && r.json.invio.aperto_da === "meduza" && r.json.invio.aperto,
    "primo invio: la richiesta nasce, recapito e nome copiati dalla rubrica");
  ok(r.json.invio.inviata === false && r.json.invio.segnata === null, "l'invio nasce «non inviata» (D-109)");
  const INV1 = r.json.invio.id;
  const salvata = (await pg.query("SELECT righe, intro, chiusura FROM preventivo_richiesta WHERE id=$1", [RICH])).rows[0];
  ok(salvata.righe.length === 2 && salvata.righe[0].rif.p === 12.5 && !("cattivo" in salvata.righe[0])
    && !("qta" in salvata.righe[1]) && salvata.intro === "vorremmo un'offerta.",
    "righe salvate con il prezzo di riferimento, senza chiavi sconosciute ne' campi vuoti");
  await errore({ azione: "invio", fornitore: BIANCHI, canale: "whatsapp", richiesta: RICH }, 400, "WhatsApp a chi in rubrica ha solo l'e-mail");
  r = await chiama("POST", "/api/preventivi", { azione: "invio", fornitore: BIANCHI, canale: "email", richiesta: RICH,
    righe: [{ prodotto: "IGNORATA" }] });
  ok(r.status === 200 && r.json.richiesta.id === RICH && r.json.invio.recapito === "ordini@bianchi.it"
    && await conta("preventivo_richiesta") === 1 && await conta("preventivo_invio") === 2,
    "secondo invio con la richiesta: si appende (una richiesta, due invii), le righe mandate di nuovo non contano");
  await errore({ azione: "invio", fornitore: BIANCHI, canale: "email", richiesta: 4242 }, 404, "richiesta che non c'e'");
  au = await audit();
  ok(au.filter(x => x.entita === "preventivo" && x.azione === "crea").length === 3
    && au.some(x => x.etichetta === "Richiesta di preventivo n. " + RICH + " · 2 prodotti" && /POLPO VERACE/.test(x.campi.prodotti.a))
    && au.some(x => /a Bianchi Ittica via e-mail$/.test(x.etichetta) && x.campi.recapito.a === "ordini@bianchi.it"),
    "audit: la richiesta coi prodotti, e un rigo per invio con fornitore, canale e recapito");

  /* --- «inviata» a mano (D-109) --- */
  await errore({ azione: "segna", inviata: true }, 400, "segna senza invio");
  await errore({ azione: "segna", invio: INV1, inviata: "si" }, 400, "segna con inviata non booleano");
  await errore({ azione: "segna", invio: 99999, inviata: true }, 404, "segna un invio che non c'e'");
  const nAud2 = (await audit()).length;
  r = await chiama("POST", "/api/preventivi", { azione: "segna", invio: INV1, inviata: true });
  au = await audit();
  ok(r.status === 200 && r.json.invio.inviata === true && r.json.invio.segnata_da === "meduza" && r.json.invio.segnata
    && au.length === nAud2 + 1 && au[au.length - 1].azione === "modifica" && au[au.length - 1].campi.inviata.da === false
    && au[au.length - 1].campi.inviata.a === true && /a Ortofrutta Rossi via WhatsApp$/.test(au[au.length - 1].etichetta),
    "«Segna come inviata»: salvata con chi e quando, audit da false a true");
  r = await chiama("POST", "/api/preventivi", { azione: "segna", invio: INV1, inviata: true });
  ok(r.status === 200 && r.json.invio.inviata === true && (await audit()).length === nAud2 + 1, "risegnarla uguale non scrive audit");
  r = await chiama("POST", "/api/preventivi", { azione: "segna", invio: INV1, inviata: false });
  ok(r.status === 200 && r.json.invio.inviata === false && (await audit()).length === nAud2 + 2, "e si toglie: torna «non inviata», con la sua riga di audit");
  await chiama("POST", "/api/preventivi", { azione: "segna", invio: INV1, inviata: true });

  /* --- un altro tenant non si vede --- */
  await pg.query("INSERT INTO preventivo_fornitore (tenant_id, nome, email) VALUES ('altro', 'Segreto Srl', 's@s.it')");
  const idAltro = Number((await pg.query("SELECT id FROM preventivo_fornitore WHERE tenant_id='altro'")).rows[0].id);
  r = await chiama("GET", "/api/preventivi");
  ok(r.status === 200 && r.json.fornitori.map(f => f.nome).join("|") === "Bianchi Ittica|Ortofrutta Rossi"
    && r.json.richieste.length === 1 && r.json.richieste[0].invii.map(x => x.canale + ":" + x.inviata).join() === "whatsapp:true,email:false",
    "GET: rubrica in ordine alfabetico, la richiesta coi suoi due invii in ordine (con la spunta), niente dell'altro tenant");
  ok(typeof r.json.richieste[0].id === "number" && typeof r.json.fornitori[0].id === "number", "gli id arrivano come numeri");
  await errore({ azione: "invio", fornitore: idAltro, canale: "email", righe }, 404, "invio a un fornitore di un altro tenant");
  ok((await chiama("DELETE", "/api/preventivi?fornitore=" + idAltro)).status === 404, "cancellare un fornitore di un altro tenant: 404");
  const ra = (await pg.query("INSERT INTO preventivo_richiesta (tenant_id, righe) VALUES ('altro', '[]') RETURNING id")).rows[0].id;
  const ia = (await pg.query("INSERT INTO preventivo_invio (tenant_id, richiesta_id, fornitore, canale, recapito) VALUES ('altro', $1, 'Segreto Srl', 'email', 's@s.it') RETURNING id", [ra])).rows[0].id;
  await errore({ azione: "segna", invio: Number(ia), inviata: true }, 404, "segnare un invio di un altro tenant");

  /* --- cancellazioni --- */
  ok((await chiama("DELETE", "/api/preventivi")).status === 400 && (await chiama("DELETE", "/api/preventivi?fornitore=1&richiesta=1")).status === 400,
    "DELETE senza id o con due id: 400");
  r = await chiama("DELETE", "/api/preventivi?fornitore=" + ROSSI);
  ok(r.status === 200 && await conta("preventivo_fornitore", "tenant_id='meduza'") === 1
    && await conta("preventivo_invio", "fornitore = 'Ortofrutta Rossi'") === 1,
    "tolto Rossi dalla rubrica: l'invio fatto a lui resta, col suo nome");
  ok((await chiama("DELETE", "/api/preventivi?fornitore=" + ROSSI)).status === 404, "cancellarlo di nuovo: 404");
  r = await chiama("DELETE", "/api/preventivi?richiesta=" + RICH);
  au = await audit();
  ok(r.status === 200 && await conta("preventivo_richiesta", "tenant_id='meduza'") === 0 && await conta("preventivo_invio", "tenant_id='meduza'") === 0
    && au[au.length - 1].azione === "cancella" && au[au.length - 1].chiave === "richiesta:" + RICH,
    "tolta la richiesta: vanno anche i suoi invii (CASCADE), audit «cancella»");
  r = await chiama("POST", "/api/preventivi", "{\"azione\":\"invio\",\"righe\":\"" + "x".repeat(300000) + "\"}");
  ok(r.status === 400, "corpo oltre 256 KB: 400");
  await pg.close();
}

/* ============================================================ 2. la vista */
function apriDom(opz) {
  opz = opz || {};
  const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
  const errori = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const SRV = { fornitori: [{ id: 1, nome: "Ortofrutta Rossi", whatsapp: "333 123 4567", email: null, note: "consegna il martedì" },
    { id: 2, nome: "Bianchi Ittica", whatsapp: "+44 7700 900123", email: "ordini@bianchi.it", note: null },
    { id: 3, nome: "Pesce Fresco", whatsapp: "080 1234567", email: null, note: null }],
    richieste: [], prossimaR: 10, prossimoI: 100, giu: false, viste: [] };
  const aperti = [], copiati = [];
  /* il sintetico non ha micro-categorie ne' zone (D-089): due righe di polpo, Senegal e Mauritania */
  const html = fs.readFileSync(file, "utf8").replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
    const DATA = JSON.parse(j), fine = DATA.meta.periodo.a;
    const polpo = (zona, qty, totale) => ({ prodotto: "POLPO VERACE T4 " + zona.toUpperCase(), descrizione: "POLPO VERACE T4",
      categoria: "Pesce", sottocategoria: "Molluschi cefalopodi", gruppo: "Polpo", zona, unita: "KG", qty, prezzo_unitario: totale / qty, totale });
    DATA.acquisti.push({ numero: "POLPI", data: fine, idSdi: "SDI-POLPI", fornitore: "PESCHERIA DI PROVA", totale: 230,
      righe: [polpo("Senegal", 10, 120), polpo("Mauritania", 10, 110)] });
    return "var DATA = " + JSON.stringify(DATA) + ";\n";
  });
  const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously",
    pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      if (opz.sessione) w.MEDUZA_SESSIONE = opz.sessione;
      if (opz.bozza) w.localStorage.setItem("meduza.preventivi.bozza", JSON.stringify(opz.bozza));
      w.confirm = () => true;
      w.alert = noop;
      w.HTMLAnchorElement.prototype.click = function () { aperti.push({ href: this.href, target: this.target }); };
      Object.defineProperty(w.navigator, "clipboard", { configurable: true, value: { writeText: async t => { copiati.push(t); } } });
      const risp = (status, j) => Promise.resolve({ ok: status < 400, status, json: async () => j });
      w.fetch = (url, o) => {
        o = o || {};
        const m = o.method || "GET";
        if (!/\/api\/preventivi/.test(url)) return risp(404, { errore: "?" });
        const corpo = o.body ? JSON.parse(o.body) : null;
        SRV.viste.push({ m, url, corpo });
        if (SRV.giu) return risp(502, { errore: "invio non registrato: il database non ha risposto" });
        if (m === "GET") return risp(200, { locale: "Meduza — Bisceglie", fornitori: SRV.fornitori.slice(),
          richieste: JSON.parse(JSON.stringify(SRV.richieste)) });
        if (m === "DELETE") {
          const idF = /fornitore=(\d+)/.exec(url), idR = /richiesta=(\d+)/.exec(url);
          if (idF) SRV.fornitori = SRV.fornitori.filter(f => f.id !== +idF[1]);
          if (idR) SRV.richieste = SRV.richieste.filter(x => x.id !== +idR[1]);
          return risp(200, { ok: true });
        }
        if (corpo.azione === "segna") {
          for (const x of SRV.richieste) for (const v of x.invii) if (v.id === corpo.invio) {
            if (v.inviata !== corpo.inviata) { v.inviata = corpo.inviata; v.segnata = "2026-10-09T13:20:00Z"; v.segnata_da = "meduza"; }
            return risp(200, { ok: true, invio: JSON.parse(JSON.stringify(v)) });
          }
          return risp(404, { errore: "invio non trovato" });
        }
        if (corpo.azione === "fornitore") {
          const f = { id: corpo.id || 50 + SRV.fornitori.length, nome: corpo.nome.trim(), whatsapp: corpo.whatsapp || null,
            email: corpo.email || null, note: corpo.note || null };
          SRV.fornitori = SRV.fornitori.filter(x => x.id !== f.id).concat([f]);
          return risp(200, { ok: true, fornitore: f });
        }
        let rich = corpo.richiesta ? SRV.richieste.find(x => x.id === corpo.richiesta) : null;
        if (!rich) {
          rich = { id: SRV.prossimaR++, creato: "2026-10-09T13:00:00Z", creato_da: "meduza", righe: corpo.righe,
            intro: corpo.intro, chiusura: corpo.chiusura, invii: [] };
          SRV.richieste.unshift(rich);
        }
        const f = SRV.fornitori.find(x => x.id === corpo.fornitore);
        const inv = { id: SRV.prossimoI++, richiesta_id: rich.id, fornitore_id: f.id, fornitore: f.nome, canale: corpo.canale,
          recapito: corpo.canale === "whatsapp" ? f.whatsapp : f.email, aperto: "2026-10-09T13:05:00Z", aperto_da: "meduza",
          inviata: false, segnata: null, segnata_da: null };
        rich.invii.push(inv);
        const fuori = JSON.parse(JSON.stringify(rich)); fuori.invii = [];
        return risp(200, { ok: true, richiesta: fuori, invio: inv });
      };
    } });
  return { dom, w: dom.window, SRV, aperti, copiati, errori };
}
const carico = x => new Promise(f => x.w.addEventListener("load", () => f(x)));

async function provaVista() {
  if (!fs.existsSync(path.join(ROOT, "dist", "meduza-cruscotto.html"))) {
    console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return;
  }
  const X = await carico(apriDom());
  const { w, SRV, aperti, copiati } = X, D = w.document, M = w.MEDUZA;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  const scrivi = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
  const vai = t => $("#nav button[data-t='" + t + "']").click();
  const bottone = (az, f) => $("[data-pv='" + az + "']" + (f != null ? "[data-f='" + f + "']" : ""));

  ok(!!$("#nav button[data-t='preventivi']"), "nel menu c'e' la scheda Preventivi");
  const ordine = $$("#nav button[data-t]").map(b => b.dataset.t);
  ok(ordine.indexOf("promemoria") === ordine.indexOf("tracciabilita") + 1 && txt($("#nav button[data-t='promemoria']")) === "Promemoria",
    "Promemoria sta subito dopo Tracciabilita', e il nome non ha l'emoji");
  vai("preventivi");
  await attendi(30);
  ok(!!$("#pv-root") && /Preventivi/.test(txt($("#s-preventivi .sh"))), "la scheda si apre");
  ok(SRV.viste.filter(v => v.m === "GET").length === 1, "entrando, rubrica e storico si chiedono una volta al server");
  const art = $$(".pv-art input[data-art]");
  const nArt = M.merceoAgg(M.range(0)).reduce((s, c) => s + Object.values(c.subs).reduce((s2, sb) =>
    s2 + Object.values(sb.grps).reduce((s3, g) => s3 + Object.keys(g.refs).length, 0), 0), 0);
  ok(art.length === 0 && nArt > 0 && !/articoli nel periodo/.test(txt($("#pv-trovati"))),
    "all'apertura l'elenco e' vuoto (" + nArt + " articoli nel periodo, nessuno in pagina) finche' non si scrive");
  ok($$(".pv-forn").length === 3 && /Ortofrutta Rossi/.test(txt($("#pv-rubrica"))), "la rubrica arriva dal server");
  ok(/vi scriviamo da Meduza — Bisceglie/.test($("#pv-intro").value) && /Meduza — Bisceglie$/.test($("#pv-chiusura").value),
    "il testo proposto porta il nome del locale arrivato dal server");

  /* di default l'elenco dei prodotti e' VUOTO: solo la barra di ricerca (26/10) */
  ok($$(".pv-art").length === 0 && !!$("#pv-q"), "di default nessun prodotto in elenco, solo la barra di ricerca");

  /* cerca e scegli */
  const I = M.merceoAgg(M.range(0));
  const tutte = w.VIEWS._indiceArticoli(M.merceoPerMacro(I)).sort((a, b) => b.tot - a.tot);
  const primo = tutte.find(x => (x.prezzi || [])[0] && x.fornitori && x.fornitori.length);
  scrivi($("#pv-q"), primo.nome.toLowerCase());
  const trovato = $$(".pv-art").find(l => txt(l.querySelector("b")) === primo.nome + (primo.zona != null ? " — " + primo.zona : ""));
  ok(!!trovato, "la ricerca (minuscolo) trova «" + primo.nome + "»");
  trovato.querySelector("input").click();
  const B = () => JSON.parse(w.localStorage.getItem("meduza.preventivi.bozza"));
  ok($$(".pv-riga").length === 1 && B().righe.length === 1 && B().righe[0].rif && B().righe[0].rif.f === primo.prezzi[0].ult.f,
    "spuntato: va nella lista, con il prezzo pagato all'ultimo acquisto, e la bozza e' nel browser");
  ok(/oggi paghi/.test(txt($(".pv-riga .pv-rif"))) && /non va nel messaggio/.test(txt($(".pv-riga .pv-rif"))),
    "accanto alla riga si legge quanto si paga oggi, «non va nel messaggio»");
  ok(/Aggiungi tutti i/.test(txt($("#pv-trovati"))) || $$(".pv-art input:not(:checked)").length === 0,
    "con una ricerca attiva c'e' «Aggiungi tutti i … trovati»");
  scrivi($("#pv-q"), "");
  ok(!/Aggiungi tutti i/.test(txt($("#pv-trovati"))), "senza ricerca niente «Aggiungi tutti» (sarebbe tutto il periodo)");

  /* --- categorie da una barra (D-110) --- */
  ok(!$("#pv-macro") && !!$("#pv-cat-q"), "la tendina delle sole macro non c'e' piu': c'e' la barra delle categorie");
  /* i nodi attesi, calcolati dall'indice: ogni livello presente, col suo percorso */
  const LIV = ["macro", "cat", "sub", "grp", "zona"], attesi = new Map();
  for (const x of tutte) {
    const via = [];
    for (const l of LIV) { if (x[l] == null || x[l] === "" || x[l] === "—") continue; via.push(x[l]); const k = l + "|" + via.join("\u203a"); attesi.set(k, (attesi.get(k) || 0) + 1); }
  }
  const cq = $("#pv-cat-q"), sug = () => $("#pv-cat-sug");
  cq.dispatchEvent(new w.FocusEvent("focusin", { bubbles: true }));
  const nodi = () => $$("#pv-cat-sug [data-nodo]");
  ok(!sug().hidden && nodi().length === Math.min(80, attesi.size) && nodi().every(n => attesi.has(n.dataset.nodo)),
    "entrando nella barra si apre l'albero intero (" + attesi.size + " nodi su " + new Set([...attesi.keys()].map(k => k.split("|")[0])).size + " livelli)");
  const livelli = new Set(nodi().map(n => n.dataset.nodo.split("|")[0]));
  ok(livelli.has("macro") && livelli.has("cat") && livelli.has("sub"), "ci sono macro, categorie e sottocategorie (" + [...livelli].join(", ") + ")");
  /* una sottocategoria con piu' articoli, cercata per nome */
  const kSub = [...attesi].filter(([k, n]) => k.indexOf("sub|") === 0 && n >= 2).sort((a, b) => b[1] - a[1])[0][0];
  const nomeSub = kSub.split("\u203a").pop();
  scrivi(cq, nomeSub.toLowerCase().slice(0, 6));
  ok(nodi().some(n => n.dataset.nodo === kSub), "scrivendo «" + nomeSub.toLowerCase().slice(0, 6) + "» esce la sottocategoria «" + nomeSub + "»");
  scrivi(cq, nomeSub.toLowerCase());
  ok(nodi()[0] && nodi()[0].dataset.nodo === kSub, "col nome intero e' la prima proposta");
  cq.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  const nSub = attesi.get(kSub);
  ok($$("#pv-cat-sel .pv-chip").length === 1 && /Sottocategoria/.test(txt($("#pv-cat-sel"))) && cq.value === ""
    && $$(".pv-art").length === Math.min(50, nSub) && new RegExp(nSub + " articol[oi] trovat").test(txt($("#pv-trovati"))),
    "Invio: la sottocategoria e' scelta (chip) e restano i suoi " + nSub + " articoli");
  ok(/Aggiungi tutti i/.test(txt($("#pv-trovati"))) || $$(".pv-art input:not(:checked)").length === 0,
    "con la sola categoria scelta c'e' «Aggiungi tutti i … trovati»");
  /* una seconda scelta, di un altro ramo, col mouse: si sommano */
  const kCat = [...attesi.keys()].find(k => k.indexOf("cat|") === 0 && kSub.indexOf(k.slice(4)) < 0);
  scrivi(cq, kCat.split("\u203a").pop().toLowerCase());
  const nodoCat = nodi().find(n => n.dataset.nodo === kCat);
  nodoCat.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
  const nUnione = tutte.filter(x => { const v = [x.macro, x.cat, x.sub].filter(Boolean); return v.join("\u203a").indexOf(kSub.slice(4)) === 0 || v.slice(0, 2).join("\u203a") === kCat.slice(4); }).length;
  ok($$("#pv-cat-sel .pv-chip").length === 2 && new RegExp(nUnione + " articol[oi] trovat").test(txt($("#pv-trovati"))),
    "seconda scelta col mouse (una categoria di un altro ramo): passano gli articoli dell'una O dell'altra (" + nUnione + ")");
  ok(!nodi().some(n => n.dataset.nodo === kCat || n.dataset.nodo === kSub), "le categorie gia' scelte non si propongono di nuovo");
  /* ricerca prodotto + categoria: si combinano */
  const unoSub = tutte.find(x => x.sub === nomeSub);
  scrivi($("#pv-q"), unoSub.nome.toLowerCase());
  ok($$(".pv-art").some(l => txt(l.querySelector("b")).indexOf(unoSub.nome) === 0) && $$(".pv-art").length <= nUnione,
    "la ricerca del prodotto vale dentro le categorie scelte");
  scrivi($("#pv-q"), "");
  /* togliere: ✕ e Backspace */
  $("#pv-cat-sel [data-pv='cat-x']").click();
  ok($$("#pv-cat-sel .pv-chip").length === 1, "✕ toglie una scelta");
  cq.value = "";
  cq.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
  ok(!$$("#pv-cat-sel .pv-chip").length && $$(".pv-art").length === 0, "Backspace nel campo vuoto toglie l'ultima: l'elenco torna vuoto");
  /* frecce ed Esc */
  scrivi(cq, "");
  cq.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  ok($$("#pv-cat-sug .pv-nodo")[1] && $$("#pv-cat-sug .pv-nodo")[1].classList.contains("on"), "freccia giu' sposta la proposta evidenziata");
  cq.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  ok(sug().hidden, "Esc chiude la lista");
  /* micro-categoria e zona (D-089), il cuore della richiesta */
  scrivi(cq, "polpo");
  const kMicro = nodi().map(n => n.dataset.nodo).find(k => k.indexOf("grp|") === 0 && /\u203aPolpo$/.test(k));
  const kZona = nodi().map(n => n.dataset.nodo).find(k => k.indexOf("zona|") === 0 && /Polpo\u203aSenegal$/.test(k));
  ok(kMicro && kZona && /Micro-categoria/.test(txt(nodi().find(n => n.dataset.nodo === kMicro))),
    "«polpo» propone la micro-categoria Polpo e le sue zone, col percorso (Pesce › Molluschi cefalopodi)");
  scrivi(cq, "micro");
  ok(nodi().length > 0 && nodi().every(n => n.dataset.nodo.indexOf("grp|") === 0), "«micro» elenca solo le micro-categorie");
  scrivi(cq, "polpo");
  nodi().find(n => n.dataset.nodo === kMicro).dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
  ok($$(".pv-art").length === 2 && $$(".pv-art").every(l => /POLPO VERACE T4/.test(txt(l))) && /Micro-categoria Polpo \(2\)/.test(txt($("#pv-cat-sel"))),
    "scelta la micro-categoria Polpo: i due polpi, Senegal e Mauritania");
  $("#pv-cat-sel [data-pv='cat-x']").click();
  scrivi(cq, "senegal");
  nodi().find(n => n.dataset.nodo === kZona).dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
  ok($$(".pv-art").length === 1 && /Senegal/.test(txt($(".pv-art"))) && /Sottogruppo Senegal \(1\)/.test(txt($("#pv-cat-sel"))),
    "scelta la zona Senegal: solo il polpo del Senegal");
  $("#pv-cat-sel [data-pv='cat-x']").click();

  /* la scelta resta al cambio di periodo */
  scrivi(cq, nomeSub.toLowerCase());
  cq.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  $("#per button[data-k='365']").click();
  await attendi(20);
  ok($$("#pv-cat-sel .pv-chip").length === 1 && /Sottocategoria/.test(txt($("#pv-cat-sel"))), "cambiando periodo la categoria scelta resta");
  $("#per button[data-k='90']").click();
  await attendi(20);
  $("#pv-cat-sel [data-pv='cat-x']").click();
  cq.dispatchEvent(new w.FocusEvent("focusout", { bubbles: true }));

  /* riga a mano + campi */
  bottone("a-mano").click();
  ok($$(".pv-riga").length === 2 && D.activeElement === $$(".pv-riga")[1].querySelector("[data-campo='prodotto']")
    && $$(".pv-riga")[1].querySelector("[data-campo='prodotto']").classList.contains("pv-vuoto"),
    "«+ Prodotto non in elenco»: riga nuova col cursore nel nome, segnata finche' e' vuota");
  let ante = txt($(".pv-ante"));
  ok(!/^\s*2\./m.test($(".pv-ante").textContent), "una riga senza nome non va nel messaggio");
  scrivi($$(".pv-riga")[1].querySelector("[data-campo='prodotto']"), "Bicchieri 200 cc");
  scrivi($$(".pv-riga")[1].querySelector("[data-campo='qta']"), "500");
  scrivi($$(".pv-riga")[1].querySelector("[data-campo='unita']"), "PZ");
  scrivi($$(".pv-riga")[1].querySelector("[data-campo='nota']"), "in cartone");
  scrivi($$(".pv-riga")[0].querySelector("[data-campo='qta']"), "20");
  ante = $(".pv-ante").textContent;
  const px0 = primo.prezzi[0];
  ok(/^2\. Bicchieri 200 cc — 500 PZ \(in cartone\)$/m.test(ante) && /Le quantità sono indicative: è una richiesta di prezzo, non un ordine\./.test(ante),
    "nel messaggio: «2. Bicchieri 200 cc — 500 PZ (in cartone)» e la frase che non e' un ordine");
  ok(ante.indexOf(M.eur(px0.ult.p, px0.ult.p < 10 ? 3 : 2)) < 0 && primo.fornitori.every(f => ante.indexOf(f) < 0),
    "nel messaggio NON ci sono ne' il prezzo di oggi ne' il fornitore di oggi");
  ok($$(".pv-riga input")[0] === $$(".pv-riga")[0].querySelector("[data-campo='prodotto']"), "scrivere non ridisegna la lista (il cursore resta)");

  /* rubrica: nuovo fornitore */
  bottone("nuovo-f").click();
  const ff = c => $("#pv-form [data-ff='" + c + "']");
  scrivi(ff("nome"), "Cartaria Nuova");
  bottone("salva-f").click();
  await attendi(10);
  ok(/Serve almeno un recapito/.test(txt($("#pv-form"))) && !SRV.viste.some(v => v.corpo && v.corpo.azione === "fornitore"),
    "fornitore senza recapiti: lo dice e non chiama il server");
  scrivi(ff("email"), "info@cartaria.it");
  bottone("salva-f").click();
  await attendi(20);
  ok(!$("#pv-form") && /Cartaria Nuova salvato in rubrica/.test(txt($("#pv-rubrica"))) && B().dest.indexOf(50 + 3) >= 0,
    "salvato: esce dal form, e il fornitore nuovo e' gia' spuntato per l'invio");

  /* scelta dei destinatari */
  $("[data-dest='1']").click();
  $("[data-dest='2']").click();
  $("[data-dest='3']").click();
  ok($$(".pv-dest").length === 4 && /Anteprima per Cartaria Nuova/.test(txt($(".pv-ante-t"))) && /^Buongiorno Cartaria Nuova,/.test($(".pv-ante").textContent),
    "quattro destinatari; l'anteprima comincia col nome del primo");
  const dest = id => $$(".pv-dest").find(d => d.querySelector("[data-f='" + id + "']"));
  ok(dest(1).querySelector("[data-pv='mail']").disabled && !dest(1).querySelector("[data-pv='wa']").disabled
    && dest(53).querySelector("[data-pv='wa']").disabled, "senza numero niente WhatsApp, senza e-mail niente posta");

  /* invio: WhatsApp a Rossi */
  bottone("wa", 1).click();
  ok(aperti.length === 1 && aperti[0].target === "_blank" && /^https:\/\/wa\.me\/393331234567\?text=/.test(aperti[0].href),
    "WhatsApp: wa.me col 39 davanti a «333 123 4567», in una scheda nuova");
  const testoWa = decodeURIComponent(aperti[0].href.split("?text=")[1]);
  ok(/^Buongiorno Ortofrutta Rossi,\n/.test(testoWa) && /\n1\. .+ — 20 /.test(testoWa) && /\n2\. Bicchieri 200 cc — 500 PZ \(in cartone\)/.test(testoWa),
    "il testo per WhatsApp e' quello dell'anteprima, col nome di Rossi");
  /* subito anche l'e-mail a Bianchi, prima che il primo invio sia tornato: in fila */
  bottone("mail", 2).click();
  ok(aperti.length === 2 && !aperti[1].target && /^mailto:ordini@bianchi\.it\?subject=Richiesta%20di%20preventivo%20%E2%80%94%20Meduza/.test(aperti[1].href)
    && /&body=Buongiorno%20Bianchi%20Ittica%2C%0D%0A/.test(aperti[1].href),
    "e-mail: mailto con l'oggetto, il corpo e gli a capo CRLF, senza scheda nuova");
  await attendi(30);
  const invii = SRV.viste.filter(v => v.corpo && v.corpo.azione === "invio");
  ok(invii.length === 2 && invii[0].corpo.righe && invii[0].corpo.righe.length === 2 && invii[0].corpo.righe[0].rif
    && invii[1].corpo.richiesta === 10 && !invii[1].corpo.righe,
    "due invii in fila: il primo crea la richiesta (righe col riferimento), il secondo si appende alla n. 10");
  ok(B().rid === 10 && /richiesta n\. 10/.test(txt($("#pv-invio"))) && /WhatsApp aperto il .* non inviata Segna come inviata/.test(txt(dest(1)))
    && /e-mail aperto il .* non inviata/.test(txt(dest(2))),
    "la lista ora e' la richiesta n. 10; accanto a Rossi e Bianchi «aperto il …», «non inviata» di default (D-109)");
  ok(/Ortofrutta Rossi — WhatsApp aperto il/.test(txt($("#pv-storico"))) && /Storico delle richieste \(1\)/.test(txt($("#pv-storico-t")))
    && /0 inviate su 2/.test(txt($("#pv-storico"))),
    "nello storico la richiesta con i suoi invii, 0 inviate su 2");
  ok(/ultima richiesta il .* · non inviata/.test(txt($$(".pv-forn").find(f => /Ortofrutta Rossi/.test(f.textContent)))),
    "in rubrica: «ultima richiesta il … · non inviata»");
  /* la spunta a mano */
  const segnaDi = d => d.querySelector("[data-pv='segna']");
  const idInvRossi = +segnaDi(dest(1)).dataset.i;
  segnaDi(dest(1)).click();
  await attendi(20);
  const vSegna = SRV.viste.filter(v => v.corpo && v.corpo.azione === "segna").pop();
  ok(vSegna && vSegna.corpo.invio === idInvRossi && vSegna.corpo.inviata === true
    && /WhatsApp aperto il .* inviata Segna come non inviata/.test(txt(dest(1))) && !/segnata da/.test(txt(dest(1)))
    && /1 inviata su 2/.test(txt($("#pv-storico"))) && /· inviata/.test(txt($$(".pv-forn").find(f => /Ortofrutta Rossi/.test(f.textContent)))),
    "«Segna come inviata»: la spunta va al server e torna ovunque (invio, storico, rubrica), con chi l'ha segnata");
  SRV.giu = true;
  segnaDi(dest(1)).click();
  await attendi(20);
  ok(/inviata Segna come non inviata/.test(txt(dest(1))) && /✗ non salvato/.test(txt(dest(1))),
    "server giu': la spunta resta com'era nel database, e la ✗ dice che non si e' salvata");
  SRV.giu = false;
  segnaDi(dest(1)).click();
  await attendi(20);
  ok(/non inviata Segna come inviata/.test(txt(dest(1))) && !/✗/.test(txt(dest(1))), "«Segna come non inviata» la toglie");

  /* numeri: +44 resta com'e', 080 diventa 39080 */
  bottone("wa", 2).click(); bottone("wa", 3).click();
  ok(/wa\.me\/447700900123\?/.test(aperti[2].href) && /wa\.me\/390801234567\?/.test(aperti[3].href),
    "numeri: «+44 7700 900123» resta 44…, il fisso «080 1234567» prende il 39");
  await attendi(30);

  /* la lista cambia: richiesta nuova */
  scrivi($$(".pv-riga")[1].querySelector("[data-campo='qta']"), "1000");
  ok(B().rid === null && !dest(1).querySelector(".pv-inv"), "cambiata una quantita': la lista non e' piu' la richiesta n. 10, gli invii di prima non si mostrano qui");
  bottone("wa", 1).click();
  await attendi(30);
  const ult = SRV.viste.filter(v => v.corpo && v.corpo.azione === "invio").pop();
  ok(ult.corpo.righe && !ult.corpo.richiesta && ult.corpo.righe[1].qta === "1000" && B().rid === 11,
    "il prossimo invio crea la richiesta n. 11 con la quantita' nuova");

  /* errore del server */
  SRV.giu = true;
  bottone("wa", 3).click();
  await attendi(30);
  ok(/✗ invio non registrato: invio non registrato: il database non ha risposto/.test(txt(dest(3)))
    && aperti[aperti.length - 1].href.indexOf("wa.me/390801234567") > 0,
    "server giu': WhatsApp si apre lo stesso e accanto al fornitore c'e' la ✗ col motivo");
  SRV.giu = false;

  /* copia */
  bottone("copia", 2).click();
  await attendi(10);
  ok(copiati.length === 1 && /^Buongiorno Bianchi Ittica,/.test(copiati[0]) && /✓ Copiato/.test(txt(bottone("copia", 2))),
    "«Copia testo»: il messaggio di quel fornitore negli appunti");

  /* testo cambiato a mano, e ripristino */
  scrivi($("#pv-intro"), "ci servirebbe un listino.");
  ok(/,\nci servirebbe un listino\.\n/.test($(".pv-ante").textContent) && B().intro === "ci servirebbe un listino.", "il testo prima della lista si cambia, e resta nella bozza");
  bottone("testo-std").click();
  ok(B().intro === null && /vi scriviamo da Meduza/.test($("#pv-intro").value), "«Rimetti il testo proposto»");

  /* storico: riprendi la n. 10 */
  const riprendi10 = $$("[data-pv='riusa']").find(b => b.dataset.r === "10");
  riprendi10.click();
  ok(B().rid === 10 && B().righe[1].qta === "500" && $$(".pv-riga")[1].querySelector("[data-campo='qta']").value === "500",
    "«Riprendi questa lista»: torna la n. 10 com'era, e gli invii si aggiungerebbero a lei");
  bottone("wa", 3).click();
  await attendi(30);
  ok(SRV.viste.filter(v => v.corpo && v.corpo.azione === "invio").pop().corpo.richiesta === 10, "...infatti il prossimo invio va sulla n. 10");

  /* elimina richiesta e fornitore */
  $$("[data-pv='elimina-r']").find(b => b.dataset.r === "10").click();
  await attendi(30);
  ok(B().rid === null && !$$("[data-pv='riusa']").some(b => b.dataset.r === "10"), "tolta la n. 10 dallo storico: la lista non e' piu' legata a lei");
  bottone("elimina-f", 3).click();
  await attendi(30);
  ok(!$("[data-dest='3']") && B().dest.indexOf(3) < 0, "tolto un fornitore: sparisce dalla rubrica e dai destinatari");

  /* togli e svuota */
  $$(".pv-riga")[0].querySelector("[data-pv='togli']").click();
  ok($$(".pv-riga").length === 1, "✕ toglie la riga");
  bottone("svuota").click();
  ok(!$$(".pv-riga").length && B().righe.length === 0 && dest(1).querySelector("[data-pv='wa']").disabled,
    "«Svuota la lista»: niente da mandare, i bottoni si spengono");

  /* «+ Preventivo» dalla scheda di Articoli */
  vai("referenze");
  const okApri = w.MEDUZA_APRI_ARTICOLO({ prodotto: primo.nome, fornitore: primo.fornitori[0], unita: primo.unita });
  const bP = $("[data-prev-add]");
  ok(okApri && !!bP && /\+ Preventivo/.test(txt(bP)) && $("[data-prev-apri]").hidden, "nella scheda dell'articolo c'e' «+ Preventivo»");
  bP.click();
  ok(/Nella lista dei preventivi \(1\)/.test(txt(bP)) && !$("[data-prev-apri]").hidden && B().righe.length === 1,
    "un clic: l'articolo e' nella lista (1) e compare «Apri Preventivi»");
  $("[data-prev-apri]").click();
  await attendi(20);
  ok(!!$("#pv-root") && $$(".pv-riga").length === 1, "«Apri Preventivi» porta alla scheda, con l'articolo nella lista");
  ok(!X.errori.length, "nessun errore JavaScript" + (X.errori.length ? ": " + X.errori.slice(0, 3).join(" | ") : ""));

  /* la bozza sopravvive al ricaricamento */
  /* le finestre non si chiudono: close() ferma i timer e un frame gia' chiesto (requestAnimationFrame)
     cadrebbe su una finestra senza documento, come in check_accessi (D-106) */
  const bozza = B();
  const Y = await carico(apriDom({ bozza }));
  Y.w.document.querySelector("#nav button[data-t='preventivi']").click();
  await attendi(30);
  ok(Y.w.document.querySelectorAll(".pv-riga").length === 1, "ricaricata la pagina, la lista e' ancora li' (bozza del browser)");

  /* senza il permesso la scheda non c'e' */
  const Z = await carico(apriDom({ sessione: { utente: "anna", nome: "Anna", livello: 2, fonte: "db",
    permessi: { contabili: true, promemoria: true, prezzi_base: false, preventivi: false, tracciabilita: true } } }));
  ok(!Z.w.document.querySelector("#nav button[data-t='preventivi']") && Z.w.document.querySelector("#nav button[data-t='referenze']"),
    "un livello senza «Preventivi» non vede la scheda (vede il resto)");
  Z.w.MEDUZA_APRI_ARTICOLO({ prodotto: primo.nome, fornitore: primo.fornitori[0], unita: primo.unita });
  ok(!Z.w.document.querySelector("[data-prev-add]"), "...e nella scheda dell'articolo non c'e' «+ Preventivo»");
}

(async () => {
  try { await provaApi(); } catch (e) { ok(false, "parte 1 interrotta: " + (e && e.stack || e)); }
  try { await provaVista(); } catch (e) { ok(false, "parte 2 interrotta: " + (e && e.stack || e)); }
  console.log("\n" + (n - ko) + "/" + n + " ok");
  process.exit(ko ? 1 : 0);
})();
