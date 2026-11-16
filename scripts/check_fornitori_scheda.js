#!/usr/bin/env node
/* MEDUZA · check_fornitori_scheda.js — la scheda del fornitore (D-193).
 *
 *   node scripts/check_fornitori_scheda.js     (Postgres vero in memoria con PGlite, tmp/pglite; senza, la parte API si salta)
 *
 * 1. La chiave del fornitore (maiuscole, punti, forma societaria, accenti non contano) e il calcolo della scadenza concordata
 *    (data + giorni; fine mese + giorni, anche a cavallo d'anno e a febbraio).
 * 2. L'API /api/fornitori: solo il livello 1; IBAN controllato (mod 97) e nel registro solo l'ultima parte; scheda per fornitore
 *    anche con nomi scritti diversi; documenti (tipo e contenuto coerenti, 3 MB, download, eliminazione); obiettivi (validazione,
 *    modifica, eliminazione); scadenze concordate sulle fatture (solo dove manca, «vale sempre» per le altre, note di credito mai).
 * 3. Il sync notturno non riscrive una scadenza concordata (la clausola di sync.js, provata sullo stesso SQL).
 */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

const { chiaveForn } = require(path.join(ROOT, "api", "_lib", "fornitore_chiave.js"));
const HF = require(path.join(ROOT, "api", "_rotte", "fornitori.js"));

/* ============================================================ 1. calcoli puri */
ok(chiaveForn("Universalab S.r.l.s.") === chiaveForn("UNIVERSALAB SRLS") && chiaveForn("Calligaro Giosuè") === chiaveForn("CALLIGARO GIOSUE'"),
  "chiave del fornitore: punti, maiuscole, accenti e apostrofi non contano");
ok(chiaveForn("CARTARIA LEUCI S.A.S.") === chiaveForn("Cartaria Leuci SAS") && chiaveForn("A SRL") !== chiaveForn("B SRL"), "...e due fornitori diversi restano diversi");
ok(HF.scadenzaDa("2026-01-10", 30, false) === "2026-02-09", "10/01 + 30 giorni = 09/02");
ok(HF.scadenzaDa("2026-01-10", 60, true) === "2026-04-01", "fine gennaio (31/01) + 60 giorni = 01/04");
ok(HF.scadenzaDa("2026-12-15", 30, true) === "2027-01-30", "fine dicembre + 30 giorni passa l'anno: 30/01/2027");
ok(HF.scadenzaDa("2028-02-10", 0, true) === "2028-02-29", "fine febbraio 2028 (bisestile) = 29/02");
ok(HF.ibanOk("IT60X0542811101000000123456") && !HF.ibanOk("IT60X0542811101000000123457") && !HF.ibanOk("ITXX") && HF.ibanOk("DE89370400440532013000"),
  "IBAN: il controllo mod 97 accetta quelli veri e scarta una cifra sbagliata");

/* ============================================================ 2. l'API */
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
  const schema = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(schema);
  await pg.exec(schema);
  ok(true, "schema.sql si applica due volte di seguito con le tabelle del fornitore (idempotente)");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza'), ('altro', 'Altro locale')");

  async function chiama(url, metodo, corpo, opz) {
    opz = opz || {};
    const headers = { cookie: opz.senzaCookie ? "" : COOKIE };
    if (corpo !== undefined) headers["content-type"] = opz.ct || "application/json";
    const req = { method: metodo, url, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) };
    let fine;
    const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { fine(b == null ? "" : b); } };
    await HF(req, res);
    const b = await fatto;
    let json = null;
    try { json = b && !Buffer.isBuffer(b) ? JSON.parse(b) : null; } catch (e) { json = null; }
    return { status: res.statusCode, json, raw: b, h: res.h };
  }
  const POST = c => chiama("/api/fornitori", "POST", c);
  const GET = () => chiama("/api/fornitori", "GET");
  const err = async (c, cod, m) => { const x = await POST(c); ok(x.status === cod && x.json && typeof x.json.errore === "string", m + " → " + cod + (x.json && x.json.errore ? " («" + x.json.errore + "»)" : " (visto " + x.status + ")")); };
  const audit = async () => (await pg.query("SELECT azione, entita, chiave, etichetta, campi FROM audit ORDER BY id")).rows;

  ok((await chiama("/api/fornitori", "GET", undefined, { senzaCookie: true })).status === 401, "senza cookie: 401");
  ok((await chiama("/api/fornitori", "PUT", {})).status === 405, "PUT: 405");
  ok((await chiama("/api/fornitori", "POST", { azione: "scheda" }, { ct: "text/plain" })).status === 415, "POST senza JSON: 415");
  let r = await GET();
  ok(r.status === 200 && r.json.schema_ok === true && r.json.schede.length === 0 && r.json.documenti.length === 0 && r.json.obiettivi.length === 0, "all'inizio tutto vuoto");

  /* ---- scheda */
  await err({ azione: "scheda", fornitore: "" }, 400, "fornitore senza nome");
  await err({ azione: "scheda", fornitore: "X", iban: "IT60X0542811101000000123457" }, 400, "IBAN con una cifra sbagliata");
  await err({ azione: "scheda", fornitore: "X", pag_giorni: 400 }, 400, "giorni di pagamento oltre 365");
  await err({ azione: "scheda", fornitore: "X", email: "a".repeat(200) }, 400, "e-mail troppo lunga");
  await err({ azione: "boh" }, 400, "azione sconosciuta");
  r = await POST({ azione: "scheda", fornitore: "Ingrosso Napoletano S.r.l.", piva: "01234567890", iban: "it60 x054 2811 1010 0000 0123 456", banca: "Banca Prova", email: "info@esempio.it", pag_giorni: 60, pag_fine_mese: true });
  ok(r.status === 200 && r.json.schede.length === 1 && r.json.schede[0].iban === "IT60X0542811101000000123456" && r.json.schede[0].pag_giorni === 60 && r.json.schede[0].pag_fine_mese === true,
    "scheda creata: IBAN normalizzato (maiuscolo, senza spazi), 60 giorni fine mese");
  const a1 = await audit();
  ok(a1.length === 1 && a1[0].azione === "crea" && a1[0].entita === "fornitore_scheda", "una riga di registro: creata");
  ok(!JSON.stringify(a1[0].campi).includes("IT60X0542811101000000123456") && JSON.stringify(a1[0].campi).includes("…3456"), "...e dell'IBAN nel registro resta solo l'ultima parte");
  r = await POST({ azione: "scheda", fornitore: "INGROSSO NAPOLETANO SRL", piva: "01234567890", iban: "IT60X0542811101000000123456", banca: "Banca Prova", email: "info@esempio.it", pag_giorni: 60, pag_fine_mese: true });
  ok(r.json.schede.length === 1 && (await audit()).length === 1, "lo stesso fornitore scritto in un altro modo è la stessa scheda, e senza modifiche il registro non cresce");
  r = await POST({ azione: "scheda", fornitore: "Ingrosso Napoletano", piva: "01234567890", iban: "", pag_giorni: 60, pag_fine_mese: true, banca: "Altra banca" });
  ok(r.json.schede[0].iban === null && r.json.schede[0].banca === "Altra banca" && (await audit()).length === 2, "un campo lasciato vuoto si toglie; una riga di registro in più");

  /* ---- documenti */
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n").toString("base64");
  await err({ azione: "documento", fornitore: "Ingrosso Napoletano", nome: "c.pdf", mime: "text/html", base64: pdf }, 400, "documento di tipo non ammesso");
  await err({ azione: "documento", fornitore: "Ingrosso Napoletano", nome: "c.pdf", mime: "image/png", base64: pdf }, 400, "un PDF dichiarato come PNG");
  await err({ azione: "documento", fornitore: "Ingrosso Napoletano", nome: "c.pdf", mime: "application/pdf", base64: Buffer.alloc(3 * 1024 * 1024 + 10, 0x25).toString("base64") }, 413, "file oltre 3 MB");
  await err({ azione: "documento", fornitore: "Ingrosso Napoletano", nome: "c.pdf", mime: "application/pdf", base64: pdf, tipo: "boh" }, 400, "tipo di documento sconosciuto");
  await err({ azione: "documento", fornitore: "Ingrosso Napoletano", nome: "c.pdf", mime: "application/pdf", base64: pdf, scade: "2026-13-40" }, 400, "scadenza del documento non valida");
  r = await POST({ azione: "documento", fornitore: "Ingrosso Napoletano", nome: "contratto 2026.pdf", tipo: "contratto", mime: "application/pdf", base64: pdf, scade: "2026-12-31" });
  ok(r.status === 200 && r.json.documenti.length === 1 && r.json.documenti[0].tipo === "contratto" && r.json.documenti[0].scade === "2026-12-31" && !("contenuto" in r.json.documenti[0]),
    "documento caricato; l'elenco non porta il file");
  const idDoc = r.json.documenti[0].id;
  const dl = await chiama("/api/fornitori?documento=" + idDoc, "GET");
  ok(dl.status === 200 && dl.h["content-type"] === "application/pdf" && dl.raw && Buffer.from(dl.raw).subarray(0, 4).toString() === "%PDF" && /attachment/.test(dl.h["content-disposition"]),
    "il download restituisce il file com'era, come allegato");
  ok((await chiama("/api/fornitori?documento=999", "GET")).status === 404, "un documento che non c'è: 404");
  r = await POST({ azione: "documento-elimina", id: idDoc });
  ok(r.json.documenti.length === 0 && (await POST({ azione: "documento-elimina", id: idDoc })).status === 404, "documento eliminato; eliminarlo di nuovo: 404");

  /* ---- obiettivi */
  const ob = { azione: "obiettivo", fornitore: "Ingrosso Napoletano", descrizione: "500 bottiglie di rosso", grandezza: "quantita", unita: "PZ", gruppo: "Vino rosso", valore: 500, da: "2026-01-01", a: "2026-12-31" };
  await err(Object.assign({}, ob, { descrizione: "" }), 400, "obiettivo senza descrizione");
  await err(Object.assign({}, ob, { valore: 0 }), 400, "valore zero");
  await err(Object.assign({}, ob, { unita: "" }), 400, "obiettivo di quantità senza unità");
  await err(Object.assign({}, ob, { da: "2026-12-31", a: "2026-01-01" }), 400, "il periodo finisce prima di cominciare");
  await err(Object.assign({}, ob, { grandezza: "peso" }), 400, "grandezza sconosciuta");
  r = await POST(ob);
  ok(r.status === 200 && r.json.obiettivi.length === 1 && r.json.obiettivi[0].valore === 500 && r.json.obiettivi[0].gruppo === "Vino rosso", "obiettivo creato");
  const idOb = r.json.obiettivi[0].id;
  r = await POST(Object.assign({}, ob, { id: idOb, valore: 600 }));
  ok(r.json.obiettivi.length === 1 && r.json.obiettivi[0].valore === 600, "obiettivo modificato (600), senza duplicarlo");
  r = await POST({ azione: "obiettivo", fornitore: "Ingrosso Napoletano", descrizione: "30.000 € nell'anno", grandezza: "spesa", valore: 30000, da: "2026-01-01", a: "2026-12-31" });
  ok(r.json.obiettivi.length === 2 && r.json.obiettivi.find(o => o.grandezza === "spesa").unita === null, "obiettivo di spesa (senza unità)");
  r = await POST({ azione: "obiettivo-elimina", id: idOb });
  ok(r.json.obiettivi.length === 1 && (await POST({ azione: "obiettivo-elimina", id: idOb })).status === 404, "obiettivo eliminato; di nuovo: 404");

  /* ---- scadenze concordate sulle fatture */
  const F = (id, forn, data, scad, nc) => pg.query("INSERT INTO fattura (tenant_id, id_sdi, data, fornitore, e_nota_credito, scadenza, netto_a_pagare) VALUES ('meduza', $1, $2, $3, $4, $5, 0)", [id, data, forn, !!nc, scad]);
  await F("a1", "INGROSSO NAPOLETANO SRL", "2026-01-10", null);
  await F("a2", "Ingrosso Napoletano S.r.l.", "2026-02-20", "2026-03-05");
  await F("a3", "INGROSSO NAPOLETANO SRL", "2026-03-01", null, true);
  await F("b1", "ALTRO FORNITORE SRL", "2026-01-10", null);
  const sc = async id => (await pg.query("SELECT to_char(scadenza,'YYYY-MM-DD') AS s, scadenza_concordata AS c FROM fattura WHERE tenant_id='meduza' AND id_sdi=$1", [id])).rows[0];
  await err({ azione: "applica-scadenze", fornitore: "Fornitore Mai Visto" }, 409, "scadenze senza giorni concordati in scheda");
  r = await POST({ azione: "applica-scadenze", fornitore: "Ingrosso Napoletano" });
  ok(r.json.scadenze_cambiate === 1, "una sola fattura senza scadenza prende quella concordata");
  let x = await sc("a1");
  ok(x.s === "2026-04-01" && x.c === true, "10/01: fine mese (31/01) + 60 giorni = 01/04, segnata «concordata»");
  x = await sc("a2");
  ok(x.s === "2026-03-05" && x.c === false, "quella che aveva già la scadenza dell'XML resta com'era");
  ok((await sc("a3")).s === null && (await sc("b1")).s === null, "la nota di credito e le fatture di un altro fornitore non si toccano");
  r = await POST({ azione: "applica-scadenze", fornitore: "Ingrosso Napoletano", rifai: true });
  ok(r.json.scadenze_cambiate === 0 && (await sc("a2")).s === "2026-03-05", "«rifai» non basta: senza «vale sempre» in scheda l'XML resta");
  await POST({ azione: "scheda", fornitore: "Ingrosso Napoletano", banca: "Altra banca", pag_giorni: 60, pag_fine_mese: true, pag_sempre: true });
  r = await POST({ azione: "applica-scadenze", fornitore: "Ingrosso Napoletano", rifai: true });
  x = await sc("a2");
  ok(r.json.scadenze_cambiate === 1 && x.s === "2026-04-29" && x.c === true, "con «vale sempre» anche quella dell'XML: 20/02, fine mese (28/02) + 60 = 29/04");
  const au = await audit();
  ok(au.some(a => a.entita === "fornitore_scheda" && a.campi && a.campi.scadenze_applicate), "le scadenze applicate lasciano la loro riga nel registro");

  /* ---- 3. il notturno non le riscrive */
  await pg.query("INSERT INTO fattura (tenant_id, id_sdi, data, fornitore, scadenza, netto_a_pagare) VALUES ('meduza','n1','2026-01-10','X','2026-02-09', 0)");
  const sync = fs.readFileSync(path.join(ROOT, "scripts", "sync.js"), "utf8");
  ok(/CASE WHEN fattura\.scadenza_concordata THEN fattura\.scadenza ELSE EXCLUDED\.scadenza END/.test(sync), "sync.js: la scadenza concordata non viene riscritta da quella dell'XML");
  await pg.query(`INSERT INTO fattura (tenant_id, id_sdi, data, fornitore, scadenza, netto_a_pagare) VALUES ('meduza','a1','2026-01-10','INGROSSO NAPOLETANO SRL','2026-02-09', 0), ('meduza','a2','2026-02-20','INGROSSO NAPOLETANO SRL','2026-03-05', 0), ('meduza','n1','2026-01-10','X','2026-09-09', 0)
    ON CONFLICT (tenant_id,id_sdi) DO UPDATE SET scadenza=CASE WHEN fattura.scadenza_concordata THEN fattura.scadenza ELSE EXCLUDED.scadenza END`);
  ok((await sc("a1")).s === "2026-04-01" && (await sc("a2")).s === "2026-04-29", "dopo una risincronizzazione le fatture con scadenza concordata la tengono");
  ok((await sc("n1")).s === "2026-09-09", "...mentre le altre prendono quella nuova dell'XML");

  /* ---- un altro locale non vede niente */
  await pg.query("INSERT INTO fornitore_scheda (tenant_id, chiave, fornitore, banca) VALUES ('altro', 'ZETA', 'Zeta', 'Banca altrui')");
  r = await GET();
  ok(!JSON.stringify(r.json).includes("Banca altrui"), "i dati di un altro locale non compaiono");
}

/* ============================================================ 3. la vista nel browser (JSDOM) */
async function provaVista() {
  const { JSDOM, VirtualConsole } = require("jsdom");
  const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
  if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  const errori = [], vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(String(e.message || e).slice(0, 160)));
  vc.on("error", e => errori.push(String(e).slice(0, 160)));
  const stato = { json: { schema_ok: true, schede: [], documenti: [], obiettivi: [] }, posts: [] };
  const html = fs.readFileSync(file, "utf8");
  const crea = livello => new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop; w.confirm = () => true; w.alert = noop; w.scrollTo = noop;
      const tutti = { contabili: true, totali_categorie: true, promemoria: true, prezzi_base: true, preventivi: true, foodcost: true, pagamenti: true, reparti: true, tracciabilita: true, tracciabilita_modifica: true, accessi: livello === 1 };
      w.MEDUZA_SESSIONE = { utente: "prova", livello, locale: "meduza", locali: ["meduza"], nascoste: [], permessi: tutti };
      w.fetch = (url, o) => {
        const r = (status, j) => Promise.resolve({ ok: status < 400, status, json: async () => j });
        if (/\/api\/fornitori/.test(url)) {
          if (o && o.method === "POST") { stato.posts.push(JSON.parse(o.body)); return r(200, Object.assign({ ok: true, scadenze_cambiate: 2 }, stato.json)); }
          return r(200, stato.json);
        }
        return r(404, { errore: "non in prova" });
      };
    } });
  const pronto = d => new Promise(f => d.window.addEventListener("load", () => f(d)));
  const att = ms => new Promise(f => setTimeout(f, ms));
  const nav = d => [...d.window.document.querySelectorAll("#nav button[data-t]")].map(b => b.dataset.t);

  /* il livello 2 non ha la scheda fornitori nel menu */
  const d2 = await pronto(crea(2));
  ok(!nav(d2).includes("fornitori"), "livello 2: la scheda «Fornitori» non è nel menu (IBAN e contratti restano al dirigente)");
  d2.window.close();

  const dom = await pronto(crea(1));
  const w = dom.window, D = w.document;
  ok(nav(dom).includes("fornitori"), "livello 1: la scheda «Fornitori» è nel menu");
  w.MEDUZA_NAV("fornitori");
  await att(150);
  const F = w.MEDUZA_FORNITORI;
  ok(!!D.querySelector("#fo-root") && !!D.querySelector("#fo-q"), "la pagina Fornitori si apre, con la ricerca");
  const elenco = F._elenco();
  ok(elenco.length > 3 && elenco[0].tot >= elenco[1].tot, "l'elenco dei fornitori viene dalle fatture del periodo, dal più pagato (" + elenco.length + ")");
  const righe = D.querySelectorAll("#fo-body tbody tr").length;
  ok(righe >= 3, "...e si vede in tabella (" + righe + " righe)");
  const prima = elenco[0];
  /* i due testi tolti il 28/10: la spiegazione sotto il titolo e il conteggio sopra l'elenco */
  ok(!/Scegli un fornitore: vedi quanto hai comprato/.test(D.querySelector("#fo-root").textContent) && !/fornitori con acquisti nel periodo scelto/.test(D.querySelector("#fo-root").textContent) && !D.querySelector("#fo-root .sh"),
    "la spiegazione sotto il titolo e il conteggio «N di N fornitori…» non ci sono più");
  /* i filtri della ricerca */
  const celleEl = () => [...D.querySelectorAll("#fo-el-r tbody tr")].filter(tr => tr.querySelector("[data-fo-apri]")).map(tr => tr.querySelector("[data-fo-apri]").dataset.foApri);
  const imposta = async (id, v, ev) => { const e = D.getElementById(id); e.value = v; e.dispatchEvent(new w.Event(ev || "change", { bubbles: true })); await att(220); };
  ok(!D.querySelector("#fo-f-in") && !D.querySelector("#fo-f-ord") && !!D.querySelector("#fo-f-sch") && !!D.querySelector("#fo-f-min"), "D-211: via «Cerca in» e «Ordina»; restano scheda e spesa minima");
  const intest = () => [...D.querySelectorAll("#fo-el-r thead th")].map(t => t.textContent.replace(/[↑↓]/g, "").trim());
  ok(intest().join() === "Fornitore,Punteggio,Giudizio,Rincaro medioi,Spesa,% acquisti", "D-237: colonne Fornitore, Punteggio, Giudizio, Rincaro medio (con la «i»), Spesa, % acquisti (" + intest().join() + ")");
  const totAll = F._elenco().reduce((t, x) => t + x.tot, 0);
  const pcPrima = D.querySelector("#fo-el-r tbody tr td[data-lab='% acquisti']").textContent.replace(/\s|%/g, "").replace(",", ".");
  ok(Math.abs(parseFloat(pcPrima) - F._elenco()[0].tot / totAll * 100) < 0.06, "la % di acquisto e' la spesa sul totale degli acquisti del periodo (" + pcPrima + "%)");
  const tuttiK = F._elenco().map(x => x.k);
  const clicca = async k => { D.querySelector("#fo-el-r [data-fo-ord='" + k + "']").click(); await att(120); };
  ok(/↓/.test(D.querySelector("[data-fo-ord='spesa']").textContent), "all'inizio: per spesa, dalla piu' alta (↓)");
  await clicca("az");
  const nomiAz = celleEl().map(k => F._elenco().find(x => x.k === k).nome);
  ok(nomiAz.length > 3 && nomiAz.every((n, i) => !i || nomiAz[i - 1].localeCompare(n, "it") <= 0), "ordine alfabetico: " + nomiAz.slice(0, 3).join(", ") + "…");
  await clicca("az");
  const nomiZa = celleEl().map(k => F._elenco().find(x => x.k === k).nome);
  ok(nomiZa.every((n, i) => !i || nomiZa[i - 1].localeCompare(n, "it") >= 0), "un secondo clic sulla colonna inverte l'ordine (Z→A)");
  await clicca("spesa");
  const spA = celleEl().map(k => F._elenco().find(x => x.k === k).tot);
  ok(spA.every((v, i) => !i || spA[i - 1] >= v), "clic su Spesa: dalla piu' alta alla piu' bassa");
  await clicca("spesa");
  const spB = celleEl().map(k => F._elenco().find(x => x.k === k).tot);
  ok(spB.every((v, i) => !i || spB[i - 1] <= v), "e un altro clic: dalla piu' bassa");
  await clicca("spesa");
  await imposta("fo-f-min", String(Math.round(elenco[2].tot)), "input");
  ok(celleEl().length >= 1 && celleEl().length <= 3 && celleEl().every(k => F._elenco().find(x => x.k === k).tot >= Math.round(elenco[2].tot)), "spesa minima: restano solo i fornitori sopra la soglia (" + celleEl().length + ")");
  await imposta("fo-f-min", "", "input");
  await imposta("fo-f-sch", "si");
  ok(celleEl().length === 0, "«scheda compilata»: all'inizio nessuno ha la scheda (" + celleEl().length + ")");
  await imposta("fo-f-sch", "no");
  ok(celleEl().length === tuttiK.length || celleEl().length === 40, "«scheda da compilare»: tutti, a 40 alla volta (" + celleEl().length + ")");
  await imposta("fo-f-sch", "");
  /* cercare nei prodotti e nelle categorie: una parola che sta in una riga di fattura del primo fornitore, non nel suo nome */
  const righeP = w.MEDUZA.righeIn(w.MEDUZA.range(0)).filter(r => F._chiave(r.fornitore) === prima.k && (r.descrizione || r.prodotto));
  const parolaP = String(righeP[0].descrizione || righeP[0].prodotto).split(/\s+/).filter(x => x.length > 4)[0].toLowerCase();
  await imposta("fo-q", parolaP, "input");
  const inProd = celleEl();
  ok(inProd.includes(prima.k), "cercare «" + parolaP + "» trova " + prima.nome + " (che lo vende) anche senza dire dove cercare: " + inProd.length + " fornitori");
  const catP = righeP.find(r => r.categoria).categoria.toLowerCase().split(/\s+/)[0];
  await imposta("fo-q", catP, "input");
  ok(celleEl().includes(prima.k), "cercare la categoria «" + catP + "» trova " + prima.nome);
  await imposta("fo-q", "", "input");
  ok(D.querySelector("#fo-q").value === "", "la ricerca si azzera");

  /* al clic: l'inquadratura va sulla scheda, con l'animazione */
  let scroll = null; w.scrollTo = o => { scroll = o; };
  w.requestAnimationFrame = f => { f(); return 1; };
  D.querySelector("[data-fo-apri='" + prima.k + "']").click();
  await att(30);
  ok(!!D.querySelector("#fo-ov.sa-ov #fo-scheda.sa-pan"), "al clic su un fornitore la scheda si apre in una finestra sopra l'elenco");
  ok(!/Prezzo medio/.test(D.querySelector("#fo-scheda").textContent), "la scheda non mostra il prezzo medio del fornitore");
  ok(!!D.querySelector("#fo-scheda") && D.querySelector("#fo-scheda svg circle.fo-rivela") && D.querySelector("#fo-scheda svg [mask]"), "la torta si disegna a giro (maschera animata)");
  D.querySelector("[data-fo-apri='" + prima.k + "']") && 0;
  ok(/Scheda fornitore/.test(D.querySelector("#fo-body").textContent) && D.querySelector("#fo-body h3").textContent === prima.nome, "il clic su un fornitore apre la sua scheda: " + prima.nome);
  const pg = F._perGruppo(prima.k);
  const somma = pg.gruppi.reduce((t, g) => t + g.tot, 0);
  ok(pg.gruppi.length >= 1 && Math.abs(somma - pg.tot) < 0.01, "gli acquisti per gruppo sommano alla spesa del fornitore (" + pg.gruppi.length + " gruppi, " + Math.round(pg.tot) + " €)");
  ok(pg.gruppi.every((g, i, a) => !i || a[i - 1].tot >= g.tot) && Math.abs(pg.gruppi.reduce((t, g) => t + g.quota, 0) - 100) < 0.01, "...dal più speso, e le quote fanno 100%");
  ok(D.querySelectorAll("#fo-body svg path").length >= 1 && /spesa/.test(D.querySelector("#fo-body svg").textContent), "la torta è disegnata (SVG), con la spesa al centro");
  const ver = D.querySelectorAll("#fo-body .lg span").length;
  ok(ver >= 1 && ver <= 8, "la legenda ha una voce per fetta, al massimo 8 (7 + «Altri»): " + ver);
  D.querySelector("[data-fo-forma='colonne']").click();
  await att(30);
  ok(D.querySelectorAll("#fo-body svg path").length >= 1 && !/^spesa/.test(D.querySelector("#fo-body svg text").textContent), "con «Colonne» il grafico cambia: colonne al posto della torta");
  /* l'albero (categoria > sottocategoria > gruppo > prodotto): le categorie sommano alla spesa, e ogni livello si apre dal suo clic */
  const cat = [...D.querySelectorAll("#fo-body .fo-alb > details.fo-l0")];
  const eurDi = el => Number(el.querySelector(":scope > summary .fo-t").textContent.replace(/[^\d,-]/g, "").replace(",", ".")) || 0;
  ok(cat.length >= 1 && cat.every(c => !c.open && c.querySelector(".fo-et")), "l'albero parte chiuso: una riga per categoria, con la sua etichetta (" + cat.length + " categorie)");
  ok(Math.abs(cat.reduce((t, c) => t + eurDi(c), 0) - pg.tot) <= cat.length, "...e le categorie sommano alla spesa del fornitore (a meno degli arrotondamenti)");
  cat[0].open = true; cat[0].dispatchEvent(new w.Event("toggle"));
  const sub = cat[0].querySelectorAll(":scope > .fo-fg > details.fo-l1");
  ok(sub.length >= 1, "aperta una categoria, sotto ci sono le sottocategorie (" + sub.length + ")");
  sub[0].open = true; sub[0].dispatchEvent(new w.Event("toggle"));
  const grp = sub[0].querySelectorAll(":scope > .fo-fg > details.fo-l2");
  ok(grp.length >= 1, "aperta una sottocategoria, sotto ci sono i gruppi (" + grp.length + ")");
  grp[0].open = true; grp[0].dispatchEvent(new w.Event("toggle"));
  ok(grp[0].querySelectorAll(":scope > .fo-fg > .fo-np").length >= 1, "aperto un gruppo, sotto ci sono i prodotti");
  D.querySelector("[data-fo-forma='torta']").click();
  await att(30);
  ok(D.querySelector("#fo-body .fo-alb details.fo-l0").open, "ridisegnando la scheda, le voci aperte restano aperte");
  ok(pg.gruppi.every(g => g.principale && g.altre.every(a => a.u !== g.principale.u)), "ogni gruppo ha una sola unità principale; le altre unità stanno a parte, mai sommate");

  const periodoInizio = w.MEDUZA.getPer();
  /* D-237 (13/11): l'affidabilita' sta nell'elenco della pagina Fornitori (punteggio, giudizio, rincaro medio con la «i», spesa, % acquisti);
     «Prodotti che cambiano prezzo piu' spesso» sta in Alert prezzi, sezione chiusa che si calcola all'apertura. */
  ok(!D.querySelector("#fo-aff") && !D.querySelector("#fo-aff-q"), "D-237: in Fornitori non c'è più la sezione «Affidabilità e aumenti»");
  await att(60);
  const W = F._aff();
  ok(W.righe.length > 100 && /^\d{4}-\d{2}-\d{2}$/.test(W.da) && W.da <= W.a, "le righe dell'analisi sono quelle del periodo, con un prezzo vero (" + W.righe.length + " righe, dal " + W.da + ")");
  const righeEl = () => [...D.querySelectorAll("#fo-el-r tbody tr")].filter(tr => tr.querySelector("[data-fo-apri]"));
  ok(righeEl().length >= 3 && righeEl().every(tr => tr.querySelector("td[data-lab='Punteggio']") && tr.querySelector("td[data-lab='Giudizio']") && tr.querySelector("td[data-lab='Rincaro medio']")),
    "ogni fornitore dell'elenco ha punteggio, giudizio e rincaro medio (" + righeEl().length + " righe)");
  const conPunti = righeEl().filter(tr => /\d/.test(tr.querySelector("td[data-lab='Punteggio']").textContent));
  ok(conPunti.length >= 1, "almeno un fornitore ha il punteggio (" + conPunti.length + ")");
  ok(conPunti.every(tr => /stabile|tenere d|sale spesso/.test(tr.querySelector("td[data-lab='Giudizio']").textContent)), "il giudizio è scritto in parole, non solo a colori");
  ok(conPunti.every(tr => /\d+% dei passaggi/.test(tr.querySelector("td[data-lab='Rincaro medio']").textContent)), "sotto il rincaro medio c'è la frequenza dei rincari");
  ok(righeEl().every(tr => /€/.test(tr.querySelector("td[data-lab='Spesa']").textContent) && /%/.test(tr.querySelector("td[data-lab='% acquisti']").textContent)), "…e restano spesa e % acquisti");
  ok(!D.querySelector("#fo-el-r .fo-info") && !!D.querySelector("#fo-el-r button.fo-i"), "la «i» è accanto al titolo «Rincaro medio» e la spiegazione è chiusa");
  D.querySelector("#fo-el-r button.fo-i").click(); await att(40);
  ok(!!D.querySelector("#fo-el-r .fo-info") && /Rincaro medio/.test(D.querySelector("#fo-el-r .fo-info").textContent) && /Punteggio/.test(D.querySelector("#fo-el-r .fo-info").textContent) && /80/.test(D.querySelector("#fo-el-r .fo-info").textContent),
    "un clic sulla «i» apre la spiegazione dei rincari (cos'è il rincaro medio, il punteggio e le fasce)");
  D.querySelector("#fo-el-r button.fo-i").click(); await att(40);
  ok(!D.querySelector("#fo-el-r .fo-info"), "un secondo clic la richiude");
  /* le colonne nuove si ordinano; chi non ha cifra resta sempre in fondo */
  const num0 = t => { const m = String(t).replace(/\./g, "").match(/-?\d+(,\d+)?/); return m ? Number(m[0].replace(",", ".")) : null; };
  const colEl = i => righeEl().map(r => r.querySelectorAll("td")[i].textContent.replace(/\s+/g, " ").trim());
  await (async () => { D.querySelector("#fo-el-r [data-fo-ord='punteggio']").click(); await att(120); })();
  const pt = colEl(1).map(t => /—/.test(t) ? null : num0(t)), pv = pt.findIndex(v => v == null);
  ok(pt.filter(v => v != null).every((v, i, a) => !i || a[i - 1] <= v) && (pv < 0 || pt.slice(pv).every(v => v == null)), "clic su «Punteggio»: dal più basso, e i fornitori senza punteggio restano in fondo");
  D.querySelector("#fo-el-r [data-fo-ord='punteggio']").click(); await att(120);
  const pt2 = colEl(1).map(t => /—/.test(t) ? null : num0(t)), pv2 = pt2.findIndex(v => v == null);
  ok(pt2.filter(v => v != null).every((v, i, a) => !i || a[i - 1] >= v) && (pv2 < 0 || pt2.slice(pv2).every(v => v == null)), "…e invertito: dal più alto, ma i senza-punteggio restano comunque in fondo");
  D.querySelector("#fo-el-r [data-fo-ord='rincaro']").click(); await att(120);
  ok(righeEl().length >= 3, "clic su «Rincaro medio»: l'elenco si riordina senza perdere righe");
  D.querySelector("#fo-el-r [data-fo-ord='spesa']").click(); await att(120);

  /* ---- D-241 · gli aumenti per fornitore, in % e in soldi: la sezione in Fornitori e il blocco nell'anagrafica ---- */
  w.MEDUZA_NAV("fornitori"); await att(250);
  const aum = D.querySelector("#fo-aum");
  ok(!!aum && !aum.open && !D.querySelector("#fo-aum-r table"), "«Aumenti per fornitore»: sezione chiusa di partenza, senza calcolo finché non si apre");
  aum.open = true; aum.dispatchEvent(new w.Event("toggle")); await att(80);
  const tabA = () => D.querySelector("#fo-aum-r table");
  ok(!!tabA() && [...tabA().querySelectorAll("thead th")].map(t => t.textContent.replace(/[↑↓]/g, "").trim()).join() === "Fornitore,Aumento %,Aumenti €,Ribassi,Prodotti saliti,Ultimo aumento,Differenza",
    "aperta: tabella con Fornitore, Aumento %, Aumenti €, Ribassi, Prodotti saliti, Ultimo aumento, Differenza (16/11: «Soldi in più» → «Aumenti €», «Spesa» → aumenti meno ribassi)");
  const righeA = () => [...tabA().querySelectorAll("tbody tr")].filter(r => r.querySelector("[data-fo-aum-apri]"));
  const dati = F._aumRighe();
  ok(dati.length >= 1 && righeA().length === Math.min(25, dati.length), "una riga per fornitore con almeno un prodotto acquistato due volte, 25 alla volta (" + righeA().length + " di " + dati.length + ")");
  const col = i => righeA().map(r => r.querySelectorAll("td")[i].textContent.replace(/\s+/g, " ").trim());
  const nA = t => { const m = String(t).replace(/\./g, "").match(/-?\d+(,\d+)?/); return m ? Number(m[0].replace(",", ".")) : 0; };
  const clicA = k => D.querySelector("#fo-aum [data-fo-aumord='" + k + "']").click();
  const soldi0 = col(2).map(nA);
  ok(soldi0.length > 1 && soldi0.every((v, i, a) => !i || a[i - 1] >= v), "all'inizio: per soldi in più, dal più alto");
  clicA("pct");
  const pct = col(1).map(nA);
  ok(pct.every((v, i, a) => !i || a[i - 1] >= v), "clic su «Aumento %»: dalla percentuale più alta");
  clicA("pct");
  ok(col(1).map(nA).every((v, i, a) => !i || a[i - 1] <= v), "…un secondo clic: dalla più bassa");
  clicA("fornitore");
  const nomiA = col(0);
  ok(nomiA.every((n, i, v) => !i || v[i - 1].localeCompare(n, "it") <= 0), "clic su «Fornitore»: ordine alfabetico dalla A");
  clicA("fornitore");
  ok(col(0).every((n, i, v) => !i || v[i - 1].localeCompare(n, "it") >= 0), "…un secondo clic: dalla Z");
  clicA("data");
  const dd = righeA().map(r => { const m = r.querySelectorAll("td")[5].textContent.trim().match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? m[3] + m[2] + m[1] : ""; });
  const conData = dd.filter(Boolean);
  ok(conData.every((v, i, a) => !i || a[i - 1] >= v) && dd.slice(conData.length).every(v => v === ""), "clic su «Ultimo aumento»: dalla data più recente, chi non ha aumenti in fondo");
  clicA("eur");
  D.querySelector("#fo-aum-q").value = "zzzzzz"; D.querySelector("#fo-aum-q").dispatchEvent(new w.Event("input", { bubbles: true })); await att(220);
  ok(/Nessun fornitore corrisponde/.test(D.querySelector("#fo-aum-r").textContent), "una ricerca senza risultati lo dice");
  const campoQ = D.querySelector("#fo-aum-q");
  D.querySelector("#fo-aum-q").value = dati[0].fornitore.slice(0, 4); D.querySelector("#fo-aum-q").dispatchEvent(new w.Event("input", { bubbles: true })); await att(220);
  ok(D.querySelector("#fo-aum-q") === campoQ && righeA().length >= 1 && righeA().every(r => r.querySelectorAll("td")[0].textContent.toLowerCase().indexOf(dati[0].fornitore.slice(0, 4).toLowerCase()) >= 0),
    "scrivendo si ridisegna solo la tabella (il campo resta lo stesso) e restano i fornitori che c'entrano");
  D.querySelector("#fo-aum-q").value = ""; D.querySelector("#fo-aum-q").dispatchEvent(new w.Event("input", { bubbles: true })); await att(220);
  /* la % e i soldi della prima riga tornano con il calcolo (stessa fonte: affidabilita.js) */
  const top = dati.slice().sort((a, b) => b.aum.extra - a.aum.extra)[0];
  const rTop = righeA().find(r => r.querySelectorAll("td")[0].textContent.trim() === top.fornitore);
  ok(!rTop || Math.abs(nA(rTop.querySelectorAll("td")[2].textContent) - Math.round(top.aum.extra * 100) / 100) < 0.011, "i soldi in più di " + top.fornitore + " in tabella = quelli del calcolo (" + top.aum.extra.toFixed(2) + ")");
  /* un clic sul nome apre la scheda direttamente sull'anagrafica, col blocco degli aumenti */
  D.querySelector("[data-fo-aum-apri]").click(); await att(60);
  ok(!!D.querySelector("#fo-scheda") && !!D.querySelector("#fo-scheda .fo-aum") && !D.querySelector("#fo-iban"), "dall'elenco degli aumenti la scheda si apre sulla «Variazione prezzi» (16/11: separata dall'anagrafica)");
  ok(/Variazione prezzi/.test(D.querySelector("#fo-scheda .fo-aum .lab").textContent) && D.querySelector("[data-fo-sez='variazioni']").classList.contains("on"), "il blocco si chiama «Variazione prezzi» e la sua scheda è quella attiva");
  ok([...D.querySelectorAll("#fo-scheda [data-fo-sez]")].map(b => b.textContent.trim()).join("|") === "Acquisti per gruppo|Variazione prezzi|Anagrafica|Omaggi", "le schede sono: Acquisti per gruppo, Variazione prezzi, Anagrafica, Omaggi (pagamento, documenti e obiettivi stanno in Anagrafica)");
  ok(/Aumento/.test(D.querySelector("#fo-scheda .fo-aum").textContent) && /Aumenti €/.test(D.querySelector("#fo-scheda .fo-aum").textContent) && !/Soldi in più/.test(D.querySelector("#fo-scheda .fo-aum").textContent) && /Differenza/.test(D.querySelector("#fo-scheda .fo-aum").textContent) && /Ribassi/.test(D.querySelector("#fo-scheda .fo-aum").textContent) && /Prodotti saliti/.test(D.querySelector("#fo-scheda .fo-aum").textContent),
    "il blocco ha Aumento (%), Aumenti €, Differenza, Ribassi e Prodotti saliti");
  const nomeScheda = D.querySelector("#fo-scheda h3").textContent.trim();
  const fSel = F._aumRighe().find(x => x.fornitore === nomeScheda);
  const cifra = v => Math.abs(v).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\s/g, "");
  const testoBlocco = D.querySelector("#fo-scheda .fo-aum").textContent.replace(/\s| /g, "");
  ok(!!fSel && (fSel.aum.extra < 0.005 || testoBlocco.indexOf(cifra(fSel.aum.extra)) >= 0), "i soldi in più nel blocco (" + (fSel ? cifra(fSel.aum.extra) : "?") + " €) sono quelli dell'elenco e del calcolo, per " + nomeScheda);
  D.querySelector("[data-fo='chiudi']").click(); await att(40);

  /* ---- «Prodotti che cambiano prezzo più spesso» in Alert prezzi ---- */
  w.MEDUZA_NAV("alert"); await att(250);
  const pi = D.querySelector("#al-pi");
  ok(!!pi && !pi.open && !D.querySelector("#al-pi-q"), "D-237: in Alert prezzi c'è la sezione «Prodotti che cambiano prezzo più spesso», chiusa, senza calcolo finché non si apre");
  pi.open = true; pi.dispatchEvent(new w.Event("toggle")); await att(120);
  ok(!!D.querySelector("#al-pi-q") && D.querySelectorAll("#al-pi table").length === 1, "aperta: la ricerca e la tabella dei prodotti");
  const ps = D.querySelectorAll("#al-pi table")[0].querySelectorAll("tbody tr");
  ok(ps.length >= 1 && /\d+ su \d+ acquisti/.test(ps[0].cells[1].textContent), "i prodotti dicono quanti cambi su quanti acquisti");
  const solo = D.querySelector("#al-pi-solo");
  solo.checked = false; solo.dispatchEvent(new w.Event("change", { bubbles: true })); await att(40);
  ok(D.querySelectorAll("#al-pi table")[0].querySelectorAll("tbody tr").length >= ps.length, "togliendo «solo saliti» compaiono anche quelli che sono solo scesi");
  D.querySelector("#al-pi-q").value = "zzzzzz"; D.querySelector("#al-pi-q").dispatchEvent(new w.Event("input", { bubbles: true })); await att(220);
  ok(/Nessun prodotto con almeno 3 acquisti/.test(D.querySelector("#al-pi").textContent), "una ricerca senza risultati lo dice");
  const campoAff = D.querySelector("#al-pi-q");
  ok(D.querySelector("#al-pi-q") === campoAff && campoAff.value === "zzzzzz", "scrivendo si ridisegna solo la tabella: il campo resta lo stesso (e non perde il cursore)");
  D.querySelector("#al-pi-q").value = ""; D.querySelector("#al-pi-q").dispatchEvent(new w.Event("input", { bubbles: true })); await att(220);
  {
    const tabP = () => D.querySelectorAll("#al-pi table")[0];
    const colTxt = (tab, i) => [...tab.querySelectorAll("tbody tr")].filter(r => r.querySelectorAll("td").length > 2).map(r => r.querySelectorAll("td")[i].textContent.replace(/\s+/g, " ").trim());
    const clic = k => { D.querySelector("#al-pi [data-fo-aord='p:" + k + "']").click(); };
    ok(D.querySelectorAll("#al-pi th button[data-fo-aord]").length === 5, "le 5 intestazioni della tabella dei prodotti sono cliccabili");
    D.querySelector("#al-pi-solo").click(); await att(40);
    clic("prodotto");
    const prodN = colTxt(tabP(), 0);
    ok(prodN.length > 1 && prodN.every((n, i, v) => !i || v[i - 1].localeCompare(n, "it") <= 0), "clic su «Prodotto»: ordine alfabetico");
    clic("cambi");
    const cambi = colTxt(tabP(), 1).map(num0);
    ok(cambi.every((v, i, a) => !i || a[i - 1] >= v), "clic su «Cambi di prezzo»: dal numero più alto");
    clic("cambi");
    ok(colTxt(tabP(), 1).map(num0).every((v, i, a) => !i || a[i - 1] <= v), "...invertito");
    clic("rincaro");
    const rm = colTxt(tabP(), 3).map(t => t === "—" ? null : num0(t));
    const iv = rm.findIndex(v => v == null);
    ok(rm.filter(v => v != null).every((v, i, a) => !i || a[i - 1] >= v) && (iv < 0 || rm.slice(iv).every(v => v == null)), "clic su «Rincaro medio»: dal più alto, i prodotti senza rincari in fondo");
    const q = D.querySelector("#al-pi-q"); q.value = ""; q.dispatchEvent(new w.Event("input", { bubbles: true })); await att(220);
    ok(/↓/.test(tabP().querySelector("[data-fo-aord='p:rincaro']").textContent), "scrivendo nella ricerca la colonna scelta resta quella (la freccia non sparisce)");
  }
  w.MEDUZA_NAV("fornitori"); await att(250);
  {
    /* l'elenco in alto: anche «% acquisti» */
    const elenco = () => [...D.querySelectorAll("#fo-el-r table tbody tr")].filter(r => r.querySelectorAll("td").length > 2);
    ok(!!D.querySelector("#fo-el-r [data-fo-ord='quota']"), "nell'elenco dei fornitori anche «% acquisti» e' cliccabile");
    D.querySelector("#fo-el-r [data-fo-ord='quota']").click(); await att(120);
    const quote = elenco().map(r => num0(r.querySelector("td[data-lab='% acquisti']").textContent));
    ok(quote.length > 1 && quote.every((v, i, a) => !i || a[i - 1] >= v), "clic su «% acquisti»: dalla quota piu' alta");
    D.querySelector("#fo-el-r [data-fo-ord='quota']").click(); await att(120);
    ok(elenco().map(r => num0(r.querySelector("td[data-lab='% acquisti']").textContent)).every((v, i, a) => !i || a[i - 1] <= v), "...e un secondo clic: dalla piu' bassa");
    D.querySelector("#fo-el-r [data-fo-ord='spesa']").click(); await att(120);
  }
  /* tutto dentro il periodo scelto in alto (richiesta di Walter, 28/10): nessun fornitore e nessun prodotto fuori dal periodo */
  const per0 = w.MEDUZA.range(0);
  ok(W.da === per0.from && W.a === per0.to && W.righe.every(x => x.data >= per0.from && x.data <= per0.to), "l'analisi usa SOLO le righe del periodo scelto (" + W.da + " → " + W.a + ")");
  const fornPer = new Set(F._elenco().map(x => x.k));
  const nomiAff = [...F._affForn().keys()];
  ok(nomiAff.length >= 1 && nomiAff.every(k => fornPer.has(k)), "ogni fornitore con punteggio ha acquisti nel periodo, e compare nell'elenco (" + nomiAff.length + ")");
  /* cambio il periodo: l'elenco e l'analisi seguono (la memoria dei calcoli e' per periodo) */
  const nForn0 = F._elenco().length, primaAff = W.righe.length;
  D.querySelector("#per button[data-k='30']").click(); await att(250);
  w.MEDUZA_NAV("fornitori"); await att(250);
  const W2 = F._aff();
  ok(W2.righe.length < primaAff && F._elenco().length <= nForn0 && W2.righe.every(x => x.data >= w.MEDUZA.range(0).from), "con 30 giorni le righe e i fornitori sono meno (" + primaAff + " → " + W2.righe.length + " righe, " + nForn0 + " → " + F._elenco().length + " fornitori)");
  ok(righeEl().length === Math.min(40, F._elenco().length) && F._elenco().every(f => f.tot !== undefined) && [...F._affForn().keys()].every(k => F._elenco().some(f => f.k === k)),
    "la pagina si ricalcola sul periodo nuovo: l'elenco e i punteggi sono quelli dei 30 giorni");
  D.querySelector("#per button[data-k='" + periodoInizio + "']").click(); await att(250);
  w.MEDUZA_NAV("fornitori"); await att(250);
  D.querySelector("[data-fo-apri='" + prima.k + "']").click(); await att(40);

  /* anagrafica */
  D.querySelector("[data-fo-sez='anagrafica']").click(); await att(30);
  ok(!!D.querySelector("#fo-iban") && !D.querySelector("#fo-iban").disabled, "anagrafica: il campo IBAN c'è ed è modificabile");
  D.querySelector("#fo-iban").value = "IT60X0542811101000000123456"; D.querySelector("#fo-banca").value = "Banca Prova"; D.querySelector("#fo-piva").value = "01234567890";
  D.querySelector("[data-fo='salva-scheda']").click(); await att(60);
  const p1 = stato.posts[stato.posts.length - 1];
  ok(p1 && p1.azione === "scheda" && p1.fornitore === prima.nome && p1.iban === "IT60X0542811101000000123456" && p1.piva === "01234567890", "«Salva» manda la scheda con il fornitore, la P.IVA e l'IBAN");

  /* obiettivi: monitoraggio contro le fatture */
  const g0 = pg.gruppi[0], u0 = g0.principale.u;
  const da = w.MEDUZA.range(0).from, a = w.MEDUZA.range(0).to;
  stato.json.obiettivi = [{ id: 7, chiave: prima.k, descrizione: "Obiettivo quantità", grandezza: "quantita", unita: u0, gruppo: g0.nome, valore: g0.principale.q * 2, da, a },
    { id: 8, chiave: prima.k, descrizione: "Obiettivo spesa", grandezza: "spesa", unita: null, gruppo: null, valore: pg.tot / 2, da, a }];
  await F.carica(true);
  D.querySelector("[data-fo-sez='anagrafica']").click(); await att(30);
  ok(!!D.querySelector("#fo-pag_giorni") && !!D.querySelector("#fo-file") && !!D.querySelector("[data-fo='nuovo-ob']") && !!D.querySelector("#fo-iban"),
    "16/11 · l'anagrafica porta anche pagamento, documenti e obiettivi, uno sotto l'altro");
  const cons = F._consumo(stato.json.obiettivi[0], prima.k), consS = F._consumo(stato.json.obiettivi[1], prima.k);
  ok(Math.abs(cons - g0.principale.q) < 0.01, "monitoraggio quantità: quanto comprato nel gruppo = " + cons.toFixed(2) + " " + u0);
  ok(Math.abs(consS - pg.tot) < 0.01, "monitoraggio spesa: quanto speso da quel fornitore nel periodo = " + Math.round(consS) + " €");
  const t = D.querySelector("#fo-body").textContent;
  ok(/50%/.test(t) && /200%/.test(t) && /raggiunto/.test(t), "la scheda dice 50% per l'obiettivo doppio, 200% e «raggiunto» per quello dimezzato");
  D.querySelector("[data-fo='nuovo-ob']").click(); await att(30);
  D.querySelector("#fo-ob-descrizione").value = "Prova"; D.querySelector("#fo-ob-valore").value = "0";
  D.querySelector("[data-fo='salva-ob']").click(); await att(30);
  ok(/maggiore di zero/.test(D.querySelector("#fo-body").textContent), "un obiettivo con valore 0 non parte: lo si dice");

  /* pagamento */
  D.querySelector("#fo-pag_giorni").value = "abc"; D.querySelector("[data-fo='salva-pag']").click(); await att(30);
  ok(/numero intero/.test(D.querySelector("#fo-body").textContent), "giorni di pagamento non numerici: non parte");
  D.querySelector("#fo-pag_giorni").value = "60";
  const n0 = stato.posts.length;
  D.querySelector("[data-fo='salva-pag']").click(); await att(100);
  const nuovi = stato.posts.slice(n0);
  ok(nuovi.length === 2 && nuovi[0].azione === "scheda" && nuovi[0].pag_giorni === 60 && nuovi[0].pag_fine_mese === true && nuovi[1].azione === "applica-scadenze", "«Salva e aggiorna le fatture»: prima la scheda (60 giorni fine mese), poi l'applicazione");
  ok(/2 fatture aggiornate/.test(D.querySelector("#fo-body").textContent), "...e dice quante fatture ha aggiornato");

  /* omaggi: una riga di merce a 0 € di questo fornitore si legge come omaggio, valorizzata al prezzo pagato per lo stesso prodotto */
  const FF = w.MEDUZA_FORNITORI, Mx = w.MEDUZA, kF = S_FORN();
  function S_FORN() { return w.MEDUZA_FORNITORI._stato.ui.forn; }
  const finestra = { from: Mx.range(0).from, to: Mx.range(0).to };
  const proprie = Mx.righeIn({ from: "2000-01-01", to: "2999-12-31" }).filter(r => r.fornitore && FF._chiave(r.fornitore) === kF && r.qty > 0 && r.totale > 0 && r.data >= finestra.from && r.data <= finestra.to);
  const campione = proprie[proprie.length - 1];
  if (campione) {
    const tot0 = campione.totale;
    const prima = FF._omaggi(kF, finestra);
    campione.totale = 0;
    const dopo = FF._omaggi(kF, finestra);
    ok(dopo.righe === prima.righe + 1 && dopo.voci.some(g => g.q >= campione.qty - 1e-9), "omaggi: una riga a 0 € con quantità compare fra gli omaggi");
    campione.totale = tot0;
  } else ok(true, "omaggi: nessuna riga di prova nel periodo (salto)");
  D.querySelector("[data-fo-sez='omaggi']").click(); await att(30);
  ok(/Omaggi|omaggio|Valore regalato/.test(D.querySelector("#fo-scheda").textContent), "omaggi: la sezione si apre e dice cosa mostra");

  /* documenti */
  D.querySelector("[data-fo-sez='anagrafica']").click(); await att(30);
  ok(!!D.querySelector("#fo-file") && /Nessun documento/.test(D.querySelector("#fo-body").textContent), "documenti: nessuno, con il campo per caricarne");
  D.querySelector("[data-fo='carica-doc']").click(); await att(30);
  ok(/Scegli un file/.test(D.querySelector("#fo-body").textContent), "«Carica» senza file: lo dice");
  ok(errori.length === 0, "nessun errore JavaScript" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  w.close();
}

provaApi().then(provaVista).then(() => {
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
}).catch(e => { console.error(e); process.exit(1); });
