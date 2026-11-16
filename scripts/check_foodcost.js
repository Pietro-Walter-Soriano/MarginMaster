#!/usr/bin/env node
/* MEDUZA · check_foodcost.js — il modulo Food cost (D-118).
 *
 *   python scripts/seed.py && node scripts/check_foodcost.js     (dati sintetici, nessun DB del cliente)
 *
 * Walter, 12/10: «la distinta si inserisce [dal foglio] oppure si crea live: pizza margherita,
 * inserisco il prodotto-fornitore, quantita' e il sistema calcola il food-cost», col foglio Excel della
 * Margherita: IMPASTO 8 €/kg 30 g, POMODORO 6 €/kg 100 g, MOZZARELLA 7,10 €/kg scarto 10% 100 g,
 * OLIO 11,80 €/kg 5 g, BASILICO 1,5 €/kg 5 g → costo ricetta 1,70, prezzo vendita 7, prezzo netto 6,36,
 * moltiplicatore 4,13, food cost 26,64%. E' il caso di prova: i conti devono tornare uguali al foglio.
 *
 * 1. L'API /api/foodcost su un Postgres vero (PGlite in tmp/pglite, fuori dal repo; senza, 1 e 3 si
 *    saltano e lo dicono): validazioni, nome unico, versione contro le sovrascritture al buio, audit
 *    del solo cambiato, distinta usata come ingrediente che non si cancella, altro tenant invisibile,
 *    tabella assente = `pronto: false` e 503 in scrittura.
 * 2. I conti e la lettura del foglio: le celle incollate, un .xlsx e un .ods costruiti qui (zip vero,
 *    deflate vero), scarto scritto come 10 o come 10%, piu' ricette in un foglio, IVA dal prezzo netto.
 * 3. La vista vera in JSDOM, collegata alla stessa API su PGlite: le due strade a vuoto, la distinta
 *    live (prodotto-fornitore dalla ricerca col prezzo dell'ultima fattura, grammi, scarto, prezzo,
 *    riquadri), il salvataggio da solo, l'import incollato con «come nel foglio», una riga a mano
 *    collegata alla fattura, la distinta come ingrediente e il giro escluso, server giu' con la bozza
 *    che sopravvive al ricarico, tabella assente, versione salvata altrove, cancellazione, permesso.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));
const vicino = (a, b, eps) => a != null && b != null && Math.abs(a - b) < (eps || 0.005);
/* il costo esatto della Margherita del foglio (il foglio lo mostra arrotondato: 1,70) e il suo food cost */
/* D-149: lo scarto e' sul netto, lordo = netto × (1 + scarto%): la mozzarella è 7,10 × 0,110 = 0,781 (nel foglio, con la formula vecchia, 0,79) */
const TOT_M = 8 * 0.03 + 6 * 0.1 + 7.1 * 0.11 + 11.8 * 0.005 + 1.5 * 0.005;
const FC_M = TOT_M / (7 / 1.1) * 100;

/* --------------------------------------------------------------- il foglio della Margherita */
const MARGHERITA = [
  ["MARGHERITA", "", "", "COSTO RICETTA", "1.70"],
  [],
  ["INGREDIENTI", "COSTO / KG O PEZZO", "SCARTO %", "GRAMMI PER PORZIONE", "COSTO TOT. PER INGREDIENTE", "MOLTIPLICATORE", "PREZZO VENDITA", "PREZZO NETTO", "FOOD COST %"],
  ["IMPASTO", "8.00 €", "0", "30", "0.24", "4.13", "7", "6.36", "26.64%"],
  ["POMODORO", "6.00 €", "0", "100", "0.60"],
  ["MOZZARELLA", "7.10 €", "10", "100", "0.79"],
  ["OLIO", "11.80 €", "0", "5", "0.06"],
  ["BASILICO", "1.5", "", "5", "0.01"],
  ["", "", "", "", "0.00"], ["", "", "", "", "0.00"], ["", "", "", "", "0.00"],
];
const TSV = MARGHERITA.map(r => r.join("\t")).join("\n");

/* Uno zip vero (deflate, indice centrale), come lo scrivono Excel e LibreOffice. */
function zipDi(files) {
  const parti = [], centrale = [];
  let off = 0;
  for (const [nome, txt] of Object.entries(files)) {
    const dati = Buffer.from(txt, "utf8"), comp = zlib.deflateRawSync(dati), nb = Buffer.from(nome, "utf8");
    const crc = typeof zlib.crc32 === "function" ? zlib.crc32(dati) >>> 0 : 0;
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(8, 8);
    loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(comp.length, 18); loc.writeUInt32LE(dati.length, 22); loc.writeUInt16LE(nb.length, 26);
    parti.push(loc, nb, comp);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(dati.length, 24); cen.writeUInt16LE(nb.length, 28);
    cen.writeUInt32LE(off, 42);
    centrale.push(cen, nb);
    off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(centrale), fine = Buffer.alloc(22);
  const k = Object.keys(files).length;
  fine.writeUInt32LE(0x06054b50, 0); fine.writeUInt16LE(k, 8); fine.writeUInt16LE(k, 10);
  fine.writeUInt32LE(cd.length, 12); fine.writeUInt32LE(off, 16);
  const b = Buffer.concat(parti.concat([cd, fine]));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);   // come File.arrayBuffer()
}
const xe = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const COL = i => String.fromCharCode(65 + i);
/* Un .xlsx: due fogli (Margherita con le formule e i valori in cache, Marinara con lo scarto in % = 0,1
   e due ricette una sotto l'altra), stringhe condivise, numeri veri. */
function xlsx() {
  const ss = [], sIdx = s => { let i = ss.indexOf(s); if (i < 0) { ss.push(s); i = ss.length - 1; } return i; };
  const cella = (r, c, v, f) => {
    const ref = COL(c) + (r + 1);
    if (v == null || v === "") return "";
    if (typeof v === "number") return "<c r='" + ref + "'>" + (f ? "<f>" + xe(f) + "</f>" : "") + "<v>" + v + "</v></c>";
    return "<c r='" + ref + "' t='s'><v>" + sIdx(v) + "</v></c>";
  };
  const foglio = righe => "<?xml version='1.0' encoding='UTF-8'?><worksheet xmlns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'><sheetData>"
    + righe.map((r, i) => "<row r='" + (i + 1) + "'>" + r.map((v, j) => Array.isArray(v) ? cella(i, j, v[0], v[1]) : cella(i, j, v)).join("") + "</row>").join("")
    + "</sheetData></worksheet>";
  const H = ["INGREDIENTI", "COSTO / KG O PEZZO", "SCARTO %", "GRAMMI PER PORZIONE", "COSTO TOT. PER INGREDIENTE", "MOLTIPLICATORE", "PREZZO VENDITA", "PREZZO NETTO", "FOOD COST %"];
  const f1 = foglio([
    ["MARGHERITA", "", "", "COSTO RICETTA", [1.6955, "SUM(E4:E15)"]], [], H,
    ["IMPASTO", 8, 0, 30, [0.24, "B4*D4/1000/(1-C4/100)"], [4.128575, "G4/E1"], 7, [6.363636, "G4/1.1"], [0.26643, "E1/H4"]],
    ["POMODORO", 6, 0, 100, [0.6, "B5*D5/1000"]],
    ["MOZZARELLA", 7.1, 10, 100, [0.788889, "B6*D6/1000/(1-C6/100)"]],
    ["OLIO", 11.8, 0, 5, [0.059, "B7*D7/1000"]],
    ["BASILICO", 1.5, "", 5, [0.0075, "B8*D8/1000"]],
  ]);
  const f2 = foglio([
    ["MARINARA", "", "", "COSTO RICETTA", 0.9], [], H,
    ["IMPASTO", 8, 0, 30, 0.24, 0, 5, 4.545455, 0.198],
    ["POMODORO", 6, 0, 100, 0.6],
    ["AGLIO", 9, 0.1, 2, 0.02],                // scarto in percentuale: 10% scritto 0,1
    ["ORIGANO", 20, 0, 2, 0.04],
    [], [],
    ["DIAVOLA", "", "", "COSTO RICETTA", 2.06], [], H,
    ["IMPASTO", 8, 0, 30, 0.24, 0, 8, 7.272727, 0.283],
    ["POMODORO", 6, 0, 100, 0.6],
    ["MOZZARELLA", 7.1, 10, 100, 0.79],
    ["SALAME PICCANTE", 14.3, 0, 30, 0.43],
  ]);
  return zipDi({
    "[Content_Types].xml": "<?xml version='1.0'?><Types xmlns='http://schemas.openxmlformats.org/package/2006/content-types'/>",
    "xl/workbook.xml": "<?xml version='1.0' encoding='UTF-8'?><workbook xmlns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'"
      + " xmlns:r='http://schemas.openxmlformats.org/officeDocument/2006/relationships'><sheets>"
      + "<sheet name='Margherita' sheetId='1' r:id='rId1'/><sheet name='Rosse' sheetId='2' r:id='rId2'/></sheets></workbook>",
    "xl/_rels/workbook.xml.rels": "<?xml version='1.0'?><Relationships xmlns='http://schemas.openxmlformats.org/package/2006/relationships'>"
      + "<Relationship Id='rId1' Type='worksheet' Target='worksheets/sheet1.xml'/><Relationship Id='rId2' Type='worksheet' Target='/xl/worksheets/sheet2.xml'/></Relationships>",
    "xl/worksheets/sheet1.xml": f1,
    "xl/worksheets/sheet2.xml": f2,
    "xl/sharedStrings.xml": "<?xml version='1.0' encoding='UTF-8'?><sst xmlns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'>"
      + ss.map(s => "<si><t>" + xe(s) + "</t></si>").join("") + "</sst>",
  });
}
/* Un .ods (LibreOffice): celle ripetute, righe vuote ripetute, una percentuale vera. */
function ods() {
  const c = v => v == null || v === "" ? "<table:table-cell/>"
    : typeof v === "number" ? "<table:table-cell office:value-type='float' office:value='" + v + "'><text:p>" + v + "</text:p></table:table-cell>"
    : "<table:table-cell office:value-type='string'><text:p>" + xe(v) + "</text:p></table:table-cell>";
  const r = cc => "<table:table-row>" + cc.map(c).join("") + "<table:table-cell table:number-columns-repeated='1000'/></table:table-row>";
  const H = ["INGREDIENTI", "COSTO / KG O PEZZO", "SCARTO %", "GRAMMI PER PORZIONE", "COSTO TOT. PER INGREDIENTE", "MOLTIPLICATORE", "PREZZO VENDITA", "PREZZO NETTO", "FOOD COST %"];
  const corpo = r(["MARGHERITA", null, null, "COSTO RICETTA", 1.6955])
    + "<table:table-row table:number-rows-repeated='1'><table:table-cell table:number-columns-repeated='1024'/></table:table-row>"
    + r(H)
    + "<table:table-row>" + ["IMPASTO", 8, 0, 30, 0.24, 4.13, 7, 6.3636].map(c).join("")
    + "<table:table-cell office:value-type='percentage' office:value='0.2664'><text:p>26.64%</text:p></table:table-cell></table:table-row>"
    + r(["POMODORO", 6, 0, 100, 0.6]) + r(["MOZZARELLA", 7.1, 10, 100, 0.7889]) + r(["OLIO", 11.8, 0, 5, 0.059]) + r(["BASILICO", 1.5, null, 5, 0.0075])
    + "<table:table-row table:number-rows-repeated='1048000'><table:table-cell table:number-columns-repeated='1024'/></table:table-row>";
  return zipDi({
    "mimetype": "application/vnd.oasis.opendocument.spreadsheet",
    "content.xml": "<?xml version='1.0' encoding='UTF-8'?><office:document-content xmlns:office='urn:oasis:names:tc:opendocument:xmlns:office:1.0'"
      + " xmlns:table='urn:oasis:names:tc:opendocument:xmlns:table:1.0' xmlns:text='urn:oasis:names:tc:opendocument:xmlns:text:1.0'>"
      + "<office:body><office:spreadsheet><table:table table:name='Foglio1'>" + corpo + "</table:table></office:spreadsheet></office:body></office:document-content>",
  });
}

/* ============================================================ PGlite e l'handler vero */
async function apriDb() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) return null;
  const { PGlite } = require(dirPg);
  const pg = new PGlite();
  const q = async (t, p) => { const r = await pg.query(t, p || []); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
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
  const H = require(path.join(ROOT, "api", "_rotte", "foodcost.js"));
  const schema = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(schema);
  await pg.exec(schema);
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
  return { pg, chiama, schema, H };
}

/* ============================================================ 1. API */
async function provaApi(DB) {
  const { pg, chiama, schema, H } = DB;
  ok(true, "schema.sql si applica due volte di seguito (idempotente)");
  const audit = async () => (await pg.query("SELECT azione, entita, chiave, etichetta, campi FROM audit WHERE entita='distinta' ORDER BY id")).rows;
  const errore = async (corpo, cod, m) => {
    const x = await chiama("POST", "/api/foodcost", corpo);
    ok(x.status === cod && x.json && typeof x.json.errore === "string", m + " → " + cod + (x.json && x.json.errore ? " («" + x.json.errore + "»)" : ""));
  };
  ok((await chiama("GET", "/api/foodcost", undefined, { senzaCookie: true })).status === 401, "senza cookie: 401");
  ok((await chiama("PUT", "/api/foodcost", {})).status === 405, "PUT: 405");
  let r = await chiama("GET", "/api/foodcost");
  ok(r.status === 200 && r.json.pronto === true && Array.isArray(r.json.distinte) && !r.json.distinte.length, "GET a vuoto: pronto, nessuna distinta");
  ok((await chiama("POST", "/api/foodcost", { azione: "salva", nome: "x" }, { ct: "text/plain" })).status === 415, "POST senza JSON: 415");
  const S = (o) => Object.assign({ azione: "salva", nome: "Margherita", prezzo: 7, iva: 10, resa: 1, resa_um: "PORZ", righe: [] }, o);
  await errore({ azione: "boh" }, 400, "azione sconosciuta");
  await errore(S({ nome: "  " }), 400, "nome vuoto");
  await errore(S({ nome: "x".repeat(121) }), 400, "nome oltre 120 caratteri");
  await errore(S({ prezzo: "7" }), 400, "prezzo come testo");
  await errore(S({ resa: 0 }), 400, "ricetta per 0");
  await errore(S({ resa_um: "QB" }), 400, "unità della resa sconosciuta");
  await errore(S({ righe: [{ t: "boh", nome: "x" }] }), 400, "ingrediente di tipo sconosciuto");
  await errore(S({ righe: [{ t: "man", nome: "Olio", um: "KG", q: -1 }] }), 400, "quantità negativa");
  await errore(S({ righe: [{ t: "man", nome: "Olio", um: "KG", q: 5, scarto: 100 }] }), 400, "scarto al 100%");
  await errore(S({ righe: [{ t: "acq", desc: "MOZZARELLA", um: "KG", q: 100 }] }), 400, "prodotto comprato senza fornitore");
  await errore(S({ righe: [{ t: "man", um: "KG", q: 5 }] }), 400, "riga a mano senza nome");
  await errore(S({ righe: [{ t: "dis", id: "x", q: 5 }] }), 400, "distinta ingrediente senza id valido");
  await errore(S({ righe: Array.from({ length: 81 }, (_, i) => ({ t: "man", nome: "x" + i, um: "KG" })) }), 400, "81 ingredienti");
  ok(!(await pg.query("SELECT count(*)::int n FROM distinta")).rows[0].n, "...e nessuna distinta e' nata dai rifiuti");

  /* D-231: tab, a capo e simili nei testi presi dalla fattura non bloccano il salvataggio: diventano uno spazio (prima «ingrediente 9: descrizione: caratteri non ammessi») */
  r = await chiama("POST", "/api/foodcost", S({ nome: "Prova caratteri", righe: [{ t: "acq", forn: "Caseificio\tMurgia", desc: "MOZZARELLA\r\nFIOR\u0000DI   LATTE", um: "KG\t", q: 100, u: "g" }] }));
  const rc = r.json && r.json.distinta && r.json.distinta.righe && r.json.distinta.righe[0];
  ok(r.status === 200 && rc && rc.desc === "MOZZARELLA FIOR DI LATTE" && rc.forn === "Caseificio Murgia" && rc.um === "KG",
    "descrizione, fornitore e unita' con tab, a capo o caratteri di controllo: si salva, ripulita (" + (r.json && (r.json.errore || (rc && rc.desc))) + ")");
  await errore(S({ nome: "Altra prova", righe: [{ t: "man", nome: "Olio\tx", um: "KG", q: 5 }] }), 400, "il NOME di un ingrediente a mano con un tab si rifiuta ancora (lo scrive una persona)");
  await pg.query("DELETE FROM distinta WHERE nome='Prova caratteri'");
  await pg.query("DELETE FROM audit WHERE entita='distinta'");

  const righe = [
    { t: "man", nome: "IMPASTO", um: "KG", p: 8, q: 30, u: "g" },
    { t: "acq", forn: "Caseificio Murgia", desc: "MOZZARELLA FIOR DI LATTE", um: "KG", q: 100, u: "g", scarto: 10, p: 99, cattivo: "<script>" },
  ];
  r = await chiama("POST", "/api/foodcost", S({ nome: "  Pizza   margherita ", sezione: " Pizze ", righe }));
  const ID = r.json && r.json.distinta && r.json.distinta.id;
  ok(r.status === 200 && ID > 0 && r.json.distinta.nome === "Pizza margherita" && r.json.distinta.sezione === "Pizze" && r.json.distinta.versione === 1,
    "distinta nuova: nome e sezione ripuliti, versione 1");
  const rr = r.json.distinta.righe;
  ok(rr[1].p === 99 && rr[1].cattivo === undefined && rr[1].forn === "Caseificio Murgia" && rr[1].scarto === 10 && rr[0].p === 8,
    "le chiavi sconosciute non si salvano; il prezzo a mano si' (anche su un prodotto comprato, D-149)");
  ok(r.json.distinta.prezzo === 7 && r.json.distinta.iva === 10 && r.json.distinta.resa === 1, "prezzo, IVA e resa tornano come numeri");
  let au = await audit();
  ok(au.length === 1 && au[0].azione === "crea" && au[0].chiave === "distinta:" + ID && /MOZZARELLA FIOR DI LATTE 100 g \(scarto 10%\)/.test(au[0].campi.composizione.a),
    "audit «crea» con la composizione leggibile");
  await errore(S({ nome: "PIZZA MARGHERITA" }), 409, "stesso nome a meno di maiuscole");
  r = await chiama("POST", "/api/foodcost", S({ id: ID, versione: 1, nome: "Pizza margherita", sezione: "Pizze", prezzo: 7.5, righe }));
  au = await audit();
  ok(r.status === 200 && r.json.distinta.versione === 2 && au.length === 2 && au[1].azione === "modifica"
    && Object.keys(au[1].campi).join() === "prezzo" && au[1].campi.prezzo.da === 7 && au[1].campi.prezzo.a === 7.5,
    "modifica: versione 2, nell'audit solo il prezzo (7 → 7,5)");
  await errore(S({ id: ID, versione: 1, nome: "Pizza margherita", prezzo: 8, righe }), 409, "salvataggio con una versione vecchia (un altro l'ha salvata)");
  r = await chiama("POST", "/api/foodcost", S({ id: ID, versione: 2, nome: "Pizza margherita", sezione: "Pizze", prezzo: 7.5, righe }));
  ok(r.status === 200 && (await audit()).length === 2, "risalvare uguale non scrive audit");
  await errore(S({ id: 99999, nome: "Fantasma" }), 404, "distinta che non c'e'");
  await errore(S({ id: ID, nome: "Pizza margherita", righe: [{ t: "dis", id: ID, nome: "x", q: 1, u: "porz" }] }), 400, "distinta ingrediente di se stessa");

  r = await chiama("POST", "/api/foodcost", S({ nome: "Impasto", prezzo: null, resa: 1, resa_um: "KG",
    righe: [{ t: "man", nome: "Farina", um: "KG", p: 0.8, q: 600, u: "g" }] }));
  const IMP = r.json.distinta.id;
  ok(r.status === 200 && r.json.distinta.prezzo === null && r.json.distinta.resa_um === "KG", "semilavorato: senza prezzo, ricetta per 1 kg");
  r = await chiama("POST", "/api/foodcost", S({ id: ID, nome: "Pizza margherita", sezione: "Pizze", prezzo: 7.5,
    righe: righe.concat([{ t: "dis", id: IMP, nome: "Impasto", q: 250, u: "g" }]) }));
  ok(r.status === 200 && r.json.distinta.righe[2].id === IMP, "l'impasto entra nella margherita come ingrediente");
  r = await chiama("DELETE", "/api/foodcost?id=" + IMP);
  ok(r.status === 409 && /Pizza margherita/.test(r.json.errore), "una distinta usata come ingrediente non si cancella, e si dice dove sta («" + (r.json && r.json.errore) + "»)");
  ok((await chiama("DELETE", "/api/foodcost?id=abc")).status === 400, "DELETE senza id: 400");

  /* gruppi (D-120): nome ed emoji su tutto il gruppo, cestino del gruppo */
  await errore({ azione: "gruppo", da: "pizze", a: "🍕" }, 400, "gruppo con la sola emoji");
  await errore({ azione: "gruppo", da: "pizze", a: "x".repeat(121) }, 400, "nome del gruppo oltre 120 caratteri");
  await errore({ azione: "gruppo", da: "Nessuno", a: "Altro" }, 404, "gruppo che non c'e'");
  const nAu = (await audit()).length;
  r = await chiama("POST", "/api/foodcost", { azione: "gruppo", da: "PIZZE", a: "  🍕   Pizze " });
  au = await audit();
  ok(r.status === 200 && r.json.distinte.length === 1 && r.json.distinte[0].sezione === "🍕 Pizze" && r.json.distinte[0].versione === 5
    && au.length === nAu + 1 && au[nAu].chiave === "gruppo:pizze" && au[nAu].campi.sezione.da === "Pizze" && au[nAu].campi.sezione.a === "🍕 Pizze",
    "rinomina: «Pizze» (scritto PIZZE, a meno di maiuscole) → «🍕 Pizze», versione su, una riga sola nel registro");
  r = await chiama("POST", "/api/foodcost", { azione: "gruppo", da: "pizze", a: "🍕 Pizze" });
  ok(r.status === 200 && !r.json.distinte.length && (await audit()).length === nAu + 1, "la chiave non guarda l'emoji: rinominare uguale non cambia niente e non scrive");
  r = await chiama("DELETE", "/api/foodcost?gruppo=");
  ok(r.status === 409 && /Pizza margherita/.test(r.json.errore), "cestino di «senza gruppo»: l'Impasto e' ingrediente della margherita (fuori), non si cancella");
  await chiama("POST", "/api/foodcost", S({ nome: "Spritz", sezione: "Bar", prezzo: 6 }));
  r = await chiama("DELETE", "/api/foodcost?gruppo=" + encodeURIComponent("🍹 BAR"));
  au = await audit();
  ok(r.status === 200 && r.json.cancellate === 1 && au[au.length - 1].azione === "cancella" && au[au.length - 1].etichetta === "Spritz (gruppo Bar)",
    "cestino del gruppo «Bar» (chiesto come «🍹 BAR»): 1 distinta cancellata, col gruppo nel registro");
  ok((await chiama("DELETE", "/api/foodcost?gruppo=Bar")).status === 404, "il gruppo vuoto: 404");

  /* l'archivio (D-125) */
  r = await chiama("GET", "/api/foodcost");
  ok(r.json.archivio_pronto === true && r.json.distinte.every(d => d.archiviata === null), "GET: archivio pronto, nessuna in archivio");
  const pm = r.json.distinte.find(d => d.nome === "Pizza margherita");
  await errore({ azione: "archivia", id: pm.id }, 400, "archivia senza true/false");
  await errore({ azione: "archivia", id: 99999, archivia: true }, 404, "archivia una distinta che non c'è");
  r = await chiama("POST", "/api/foodcost", { azione: "archivia", id: pm.id, archivia: true });
  const auA = (await pg.query("SELECT campi FROM audit WHERE entita='distinta' AND chiave=$1 ORDER BY id DESC LIMIT 1", ["distinta:" + pm.id])).rows[0];
  ok(r.status === 200 && r.json.distinta.archiviata && r.json.distinta.archiviata_da === "meduza" && auA.campi.attiva.da === true && auA.campi.attiva.a === false,
    "in archivio: quando e chi, audit «attiva: sì → no»");
  const nA = (await pg.query("SELECT count(*)::int n FROM audit")).rows[0].n;
  await chiama("POST", "/api/foodcost", { azione: "archivia", id: pm.id, archivia: true });
  ok((await pg.query("SELECT count(*)::int n FROM audit")).rows[0].n === nA, "rimetterla in archivio: niente da scrivere");
  r = await chiama("POST", "/api/foodcost", S({ nome: "pizza MARGHERITA" }));
  ok(r.status === 409 && /in archivio: riattivala o cambia nome/.test(r.json.errore), "il nome di una distinta in archivio è occupato, e lo si dice");
  /* il cestino del gruppo lascia le distinte in archivio */
  await chiama("POST", "/api/foodcost", S({ nome: "Diavola", sezione: "🍕 Pizze" }));
  r = await chiama("DELETE", "/api/foodcost?gruppo=pizze");
  const resto = (await chiama("GET", "/api/foodcost")).json.distinte;
  ok(r.status === 200 && r.json.cancellate === 1 && resto.some(d => d.id === pm.id) && !resto.some(d => d.nome === "Diavola"),
    "cestino di «Pizze»: via la Diavola, la margherita in archivio resta");
  r = await chiama("POST", "/api/foodcost", { azione: "archivia", id: pm.id, archivia: false });
  ok(r.status === 200 && r.json.distinta.archiviata === null && r.json.distinta.archiviata_da === null, "riattivata");
  /* prima che il Pi aggiunga la colonna: tutto il resto funziona, l'archivio no */
  await pg.exec("ALTER TABLE distinta DROP COLUMN archiviata; ALTER TABLE distinta DROP COLUMN archiviata_da");
  H._azzeraArchivio();
  r = await chiama("GET", "/api/foodcost");
  ok(r.status === 200 && r.json.archivio_pronto === false && r.json.distinte.length > 0 && r.json.distinte.every(d => d.archiviata === null),
    "senza la colonna: il GET funziona e dice archivio_pronto:false");
  ok((await chiama("POST", "/api/foodcost", S({ nome: "Senza archivio" }))).status === 200, "...e si salva lo stesso");
  r = await chiama("POST", "/api/foodcost", { azione: "archivia", id: pm.id, archivia: true });
  ok(r.status === 503 && /archivio non c'è ancora/.test(r.json.errore), "...ma non si archivia (503 che lo dice)");
  await pg.exec(schema);
  r = await chiama("GET", "/api/foodcost");
  ok(r.json.archivio_pronto === true, "aggiunta la colonna, l'archivio si accende da solo alla richiesta dopo");
  await chiama("DELETE", "/api/foodcost?id=" + r.json.distinte.find(d => d.nome === "Senza archivio").id);
  r = await chiama("POST", "/api/foodcost", { azione: "gruppo", da: "pizze", a: "🍕 " + "P".repeat(110) });
  ok(r.status === 200 && r.json.distinte[0].sezione.length > 100, "un nome di gruppo lungo (110 lettere) si salva intero");
  await chiama("POST", "/api/foodcost", { azione: "gruppo", da: "P".repeat(110), a: "🍕 Pizze" });

  /* il benchmark scelto a mano (D-123) */
  r = await chiama("GET", "/api/foodcost");
  ok(r.json.benchmark === null && r.json.benchmark_pronto === true, "all'inizio nessun benchmark");
  await errore({ azione: "benchmark", fc: 0 }, 400, "benchmark 0");
  await errore({ azione: "benchmark", fc: 120 }, 400, "benchmark oltre 100");
  await errore({ azione: "benchmark", fc: "28" }, 400, "benchmark come testo");
  r = await chiama("POST", "/api/foodcost", { azione: "benchmark", fc: 28.456 });
  au = await audit();
  const auB = (await pg.query("SELECT azione, entita, campi FROM audit WHERE entita='foodcost_benchmark' ORDER BY id")).rows;
  ok(r.status === 200 && r.json.benchmark.fc === 28.46 && auB.length === 1 && auB[0].azione === "crea" && auB[0].campi.benchmark.a === 28.46,
    "benchmark 28,456 → salvato a due decimali (28,46), audit «crea»");
  r = await chiama("POST", "/api/foodcost", { azione: "benchmark", fc: 28.46 });
  ok(r.status === 200 && (await pg.query("SELECT count(*)::int n FROM audit WHERE entita='foodcost_benchmark'")).rows[0].n === 1, "uguale: niente audit");
  r = await chiama("POST", "/api/foodcost", { azione: "benchmark", fc: 30 });
  ok(r.json.benchmark.fc === 30 && (await chiama("GET", "/api/foodcost")).json.benchmark.fc === 30, "cambiato: 30");
  r = await chiama("POST", "/api/foodcost", { azione: "benchmark", fc: null });
  ok(r.status === 200 && r.json.benchmark === null && (await chiama("GET", "/api/foodcost")).json.benchmark === null
    && (await pg.query("SELECT azione FROM audit WHERE entita='foodcost_benchmark' ORDER BY id DESC LIMIT 1")).rows[0].azione === "cancella",
    "tolto (null): nessun benchmark, audit «cancella»");

  /* altro tenant: invisibile e intoccabile */
  await pg.query("INSERT INTO distinta (tenant_id, nome) VALUES ('altro', 'Pizza margherita')");
  const ALT = Number((await pg.query("SELECT id FROM distinta WHERE tenant_id='altro'")).rows[0].id);
  r = await chiama("GET", "/api/foodcost");
  ok(r.json.distinte.length === 2 && r.json.distinte.every(d => d.id !== ALT) && r.json.distinte[0].nome === "Impasto", "GET: solo il tenant del deploy, A→Z");
  ok((await chiama("DELETE", "/api/foodcost?id=" + ALT)).status === 404, "la distinta di un altro tenant non si cancella (404)");
  ok((await chiama("POST", "/api/foodcost", S({ id: ALT, nome: "Rubata" }))).status === 404, "...ne' si riscrive");

  r = await chiama("DELETE", "/api/foodcost?id=" + ID);
  au = await audit();
  ok(r.status === 200 && au[au.length - 1].azione === "cancella" && au[au.length - 1].etichetta === "Pizza margherita", "cancellata, audit «cancella»");
  ok((await chiama("DELETE", "/api/foodcost?id=" + IMP)).status === 200, "tolta la margherita, l'impasto si cancella");
  r = await chiama("POST", "/api/foodcost", "{\"azione\":\"salva\",\"nome\":\"" + "x".repeat(300000) + "\"}");
  ok(r.status === 400, "corpo oltre 256 KB: 400");

  /* ---- 12/11 · gruppi vuoti e benchmark per gruppo ---- */
  const auG = async () => (await pg.query("SELECT azione, entita, chiave, etichetta FROM audit WHERE entita IN ('foodcost_gruppo','foodcost_benchmark') ORDER BY id")).rows;
  await errore({ azione: "gruppo-nuovo", nome: "" }, 400, "gruppo nuovo senza nome");
  await errore({ azione: "gruppo-nuovo", nome: "🍕" }, 400, "gruppo nuovo con la sola emoji");
  await errore({ azione: "gruppo-nuovo", nome: "x".repeat(121) }, 400, "gruppo nuovo con un nome oltre 120 caratteri");
  r = await chiama("POST", "/api/foodcost", { azione: "gruppo-nuovo", nome: "  🥗   Antipasti " });
  ok(r.status === 200 && r.json.gruppi_vuoti.length === 1 && r.json.gruppi_vuoti[0].chiave === "antipasti" && r.json.gruppi_vuoti[0].nome === "🥗 Antipasti",
    "gruppo nuovo: creato vuoto, chiave senza emoji e minuscola, nome ripulito (" + JSON.stringify(r.json.gruppi_vuoti) + ")");
  r = await chiama("GET", "/api/foodcost");
  ok(r.json.gruppi_pronto === true && r.json.gruppi_vuoti.some(g => g.chiave === "antipasti"), "...il GET lo riporta fra i gruppi vuoti");
  await errore({ azione: "gruppo-nuovo", nome: "antipasti" }, 409, "lo stesso gruppo due volte (anche senza emoji e in minuscolo)");
  const aug = await auG();
  ok(aug.length >= 1 && aug.some(x => x.azione === "crea" && x.entita === "foodcost_gruppo" && /Antipasti/.test(x.etichetta)), "...e lascia la sua riga nel registro (" + aug.map(x => x.azione + ":" + x.entita).join(", ") + ")");
  ok((await pg.query("SELECT count(*)::int AS c FROM pg_trigger WHERE tgname='zz_mdz_istantanea' AND tgrelid='foodcost_gruppo'::regclass")).rows[0].c === 1, "foodcost_gruppo ha il trigger del ripristino");
  /* una distinta che nomina il gruppo: errore se il gruppo c'e' gia' con distinte */
  r = await chiama("POST", "/api/foodcost", S({ nome: "Bruschetta", sezione: "🥗 Antipasti", prezzo: 5 }));
  ok(r.status === 200, "una distinta nel gruppo vuoto: salvata");
  await errore({ azione: "gruppo-nuovo", nome: "Antipasti" }, 409, "un gruppo che ha gia' una distinta");
  /* benchmark per gruppo */
  await errore({ azione: "benchmark", gruppo: 5, fc: 30 }, 400, "benchmark con un gruppo che non e' un testo");
  r = await chiama("POST", "/api/foodcost", { azione: "benchmark", gruppo: "🥗 Antipasti", fc: 24.5 });
  ok(r.status === 200 && r.json.benchmark.fc === 24.5, "benchmark del gruppo: 24,50 (chiave dal nome con l'emoji)");
  r = await chiama("GET", "/api/foodcost");
  ok(r.json.benchmark_gruppi.antipasti && r.json.benchmark_gruppi.antipasti.fc === 24.5 && r.json.benchmark === null, "...il GET lo porta per gruppo, e il benchmark del menu resta vuoto");
  await chiama("POST", "/api/foodcost", { azione: "benchmark", fc: 28 });
  r = await chiama("GET", "/api/foodcost");
  ok(r.json.benchmark.fc === 28 && r.json.benchmark_gruppi.antipasti.fc === 24.5, "...il benchmark del menu e quello del gruppo convivono");
  const augb = await auG();
  ok(augb.some(a => a.entita === "foodcost_benchmark" && a.chiave === "benchmark:antipasti") && augb.some(a => a.chiave === "benchmark:menu"), "...ognuno con la sua riga di registro");
  /* rinomina: il benchmark segue il nome */
  r = await chiama("POST", "/api/foodcost", { azione: "gruppo", da: "antipasti", a: "🥗 Antipasti caldi" });
  r = await chiama("GET", "/api/foodcost");
  ok(r.json.benchmark_gruppi["antipasti caldi"] && r.json.benchmark_gruppi["antipasti caldi"].fc === 24.5 && !r.json.benchmark_gruppi.antipasti, "rinominando il gruppo il suo benchmark lo segue");
  await chiama("POST", "/api/foodcost", { azione: "benchmark", gruppo: "antipasti caldi", fc: null });
  r = await chiama("GET", "/api/foodcost");
  ok(!r.json.benchmark_gruppi["antipasti caldi"], "benchmark del gruppo tolto con fc null");
  /* un gruppo vuoto si rinomina e si elimina */
  await chiama("POST", "/api/foodcost", { azione: "gruppo-nuovo", nome: "Dolci" });
  r = await chiama("POST", "/api/foodcost", { azione: "gruppo", da: "dolci", a: "🍰 Dolci" });
  r = await chiama("GET", "/api/foodcost");
  ok(r.json.gruppi_vuoti.some(g => g.chiave === "dolci" && g.nome === "🍰 Dolci"), "un gruppo vuoto si rinomina (con l'emoji)");
  await errore({ azione: "gruppo", da: "dolci", a: "Antipasti caldi" }, 409, "...ma non nel nome di un gruppo che c'e' gia'");
  r = await chiama("DELETE", "/api/foodcost?gruppo=" + encodeURIComponent("🍰 Dolci"));
  ok(r.status === 200 && r.json.cancellate === 0, "un gruppo vuoto si elimina (0 distinte)");
  r = await chiama("GET", "/api/foodcost");
  ok(!r.json.gruppi_vuoti.some(g => g.chiave === "dolci"), "...e sparisce");
  ok((await chiama("DELETE", "/api/foodcost?gruppo=Inesistente")).status === 404, "un gruppo che non c'e' da nessuna parte: 404");
  await chiama("DELETE", "/api/foodcost?gruppo=" + encodeURIComponent("🥗 Antipasti caldi"));
  await pg.exec("DELETE FROM foodcost_benchmark; DELETE FROM foodcost_gruppo;");

  /* tabella assente: il Pi non ha ancora applicato lo schema */
  await pg.exec("DROP TABLE distinta");
  r = await chiama("GET", "/api/foodcost");
  ok(r.status === 200 && r.json.pronto === false && !r.json.distinte.length, "tabella assente: GET risponde pronto:false, non 502");
  await pg.exec("DROP TABLE foodcost_benchmark");
  r = await chiama("GET", "/api/foodcost");
  ok(r.status === 200 && r.json.benchmark_pronto === false && r.json.benchmark === null, "tabella del benchmark assente: GET dice benchmark_pronto:false");
  r = await chiama("POST", "/api/foodcost", { azione: "benchmark", fc: 28 });
  ok(r.status === 503 && /tabella/.test(r.json.errore), "...e il benchmark non si salva (503 che lo dice)");
  r = await chiama("POST", "/api/foodcost", S({ nome: "Prova" }));
  ok(r.status === 503 && /tabella/.test(r.json.errore), "tabella assente: POST 503 che lo dice");
  ok((await chiama("DELETE", "/api/foodcost?id=1")).status === 503, "tabella assente: DELETE 503");
  await pg.exec(schema);
  await pg.exec("DELETE FROM distinta");
}

/* ============================================================ 2. conti e foglio, 3. vista */
function apriDom(DB, opz) {
  opz = opz || {};
  const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
  const errori = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const RETE = { giu: false, viste: [] };
  const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously",
    pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      if (opz.sessione) w.MEDUZA_SESSIONE = opz.sessione;
      if (opz.bozza) w.localStorage.setItem("meduza.foodcost.bozza", opz.bozza);
      w.confirm = () => true;
      w.alert = noop;
      w.DecompressionStream = DecompressionStream;
      w.TextDecoder = TextDecoder;
      w.fetch = async (url, o) => {
        o = o || {};
        const m = o.method || "GET";
        if (!/\/api\/foodcost/.test(url)) return { ok: false, status: 404, json: async () => ({ errore: "?" }) };
        RETE.viste.push({ m, url, corpo: o.body ? JSON.parse(o.body) : null });
        if (RETE.giu) return { ok: false, status: 502, json: async () => ({ errore: "database non raggiungibile" }) };
        const r = await DB.chiama(m, url, o.body);
        return { ok: r.status < 400, status: r.status, json: async () => r.json };
      };
    } });
  return { dom, w: dom.window, RETE, errori };
}
const carico = x => new Promise(f => x.w.addEventListener("load", () => f(x)));

const M2 = v => (Math.round(v * 100) / 100).toFixed(2);
async function provaConti(F) {
  ok(F.numIt("7,10") === 7.1 && F.numIt("8.00 €") === 8 && F.numIt("1.234,50") === 1234.5 && F.numIt("26.64%") === 26.64
    && F.numIt("") === null && F.numIt("due") === null && F.numIt(0) === 0, "numeri come li scrive una persona o un foglio");
  /* le celle incollate dal foglio */
  const bb = F.blocchiDa(F.grigliaTesto(TSV), null);
  ok(bb.length === 1 && bb[0].nome === "MARGHERITA" && bb[0].righe.length === 5 && bb[0].prezzo === 7 && bb[0].iva === 10 && bb[0].costoFile === 1.7,
    "celle incollate: MARGHERITA, 5 ingredienti, prezzo 7, IVA 10% (dal prezzo netto), costo del foglio 1,70");
  const c = F.calcola(F.daBlocco(bb[0]));
  ok(vicino(c.tot, TOT_M, 1e-9) && M2(c.tot) === "1.69" && vicino(c.netto, 6.3636) && M2(c.molt) === "4.15" && M2(c.fc) === "26.52",
    "i conti del foglio con lo scarto sul netto: costo 1,69 · netto 6,36 · moltiplicatore 4,15 · food cost 26,52% (" + c.fc.toFixed(3) + "%)");
  ok(vicino(c.righe[2].costo, 0.781, 1e-9) && c.righe[4].costo === 0.0075, "lo scarto si aggiunge al netto: mozzarella 7,10 × 0,11 = 0,781; basilico 0,0075");
  ok(c.minimo === undefined, "nessun «prezzo minimo» legato a una soglia fissa: il metro e' la media del menu");
  /* il file .xlsx */
  const bx = await F.daFile(xlsx(), "ricette.xlsx");
  ok(bx.length === 3 && bx.map(b => b.nome).join() === "MARGHERITA,MARINARA,DIAVOLA", ".xlsx: tre ricette da due fogli, una sotto l'altra nel secondo");
  const cx = F.calcola(F.daBlocco(bx[0]));
  ok(vicino(cx.tot, TOT_M, 1e-9) && vicino(bx[0].costoFile, 1.6955, 1e-9) && vicino(cx.fc, FC_M, 1e-9) && bx[0].iva === 10, ".xlsx: Margherita uguale al foglio (formule lette dal valore in cache)");
  const ag = bx[1].righe.find(r => r.nome === "AGLIO");
  ok(ag && ag.scarto === 10 && vicino(F.calcola(F.daBlocco(bx[1])).tot, 0.9, 0.006), ".xlsx: scarto scritto come 10% (0,1) letto come 10, costo della Marinara 0,90 come nel foglio");
  ok(bx[2].righe.length === 4 && bx[2].prezzo === 8 && !bx[1].righe.some(r => r.nome === "DIAVOLA"), ".xlsx: il nome della ricetta sotto non diventa un ingrediente di quella sopra");
  /* il gruppo: il titolo del file, o il nome del foglio quando e' suo */
  const bg = await F.daFile(xlsx(), "PIZZE.xlsx");
  ok(bg[0].gruppo === "PIZZE" && bg[1].gruppo === "Rosse" && bg[2].gruppo === "Rosse",
    "gruppo: il titolo del file («PIZZE.xlsx» → PIZZE) per il foglio che porta il nome della ricetta, «Rosse» per il foglio con due ricette");
  ok((await F.daFile(ods(), "food_cost_antipasti.ods"))[0].gruppo === "food cost antipasti", "«Foglio1» non e' un gruppo: vale il titolo del file");
  const lungo = "FOOD COST PIZZERIA MEDUZA STAGIONE 2026 AGGIORNATO AL 12 OTTOBRE CON I PREZZI NUOVI";
  ok((await F.daFile(ods(), lungo + ".ods"))[0].gruppo === lungo, "il titolo del file si prende intero (" + lungo.length + " caratteri), non tagliato a 60");
  /* il gruppo scritto nel foglio, sopra le ricette (D-123) */
  const conTitoli = ["PIZZE BIANCHE", ""].concat(TSV.split("\n"), ["", "PIZZE ROSSE"],
    TSV.replace("MARGHERITA", "MARINARA").split("\n"), [""], TSV.replace("MARGHERITA", "DIAVOLA").split("\n")).join("\n");
  const bt = F.blocchiDa(F.grigliaTesto(conTitoli), null);
  ok(bt.map(b => b.nome + ":" + b.gruppoFoglio).join("|") === "MARGHERITA:PIZZE BIANCHE|MARINARA:PIZZE ROSSE|DIAVOLA:PIZZE ROSSE",
    "una riga con un testo solo sopra le ricette e' il loro gruppo, fino al gruppo dopo (" + bt.map(b => b.nome + ":" + b.gruppoFoglio).join(", ") + ")");
  ok(F.blocchiDa(F.grigliaTesto(TSV), null)[0].gruppoFoglio === null, "senza quella riga nessun gruppo inventato");
  ok(F.chiaveGruppo("🍕 Pizze") === "pizze" && F.chiaveGruppo("  PIZZE ") === "pizze" && F.chiaveGruppo("🇮🇹 Pizze  bianche") === "pizze bianche"
    && F.chiaveGruppo("2026 Menu") === "2026 menu", "chiave del gruppo: senza emoji, maiuscole e spazi (i numeri restano)");
  const HS = require(path.join(ROOT, "api", "_rotte", "foodcost.js"));
  const campioni = ["🍕 Pizze", "PIZZE", "  pizze ", "🍹🍸 Bar", "👨‍🍳 Cucina", "2026 Menu", "", "Senza emoji"];
  ok(campioni.every(x => HS.chiaveGruppo(x) === F.chiaveGruppo(x)), "la chiave del gruppo e' la stessa nel client e nel server");
  /* il file .ods */
  const bo = await F.daFile(ods(), "ricette.ods");
  ok(bo.length === 1 && bo[0].nome === "MARGHERITA" && bo[0].righe.length === 5 && vicino(F.calcola(F.daBlocco(bo[0])).fc, FC_M, 1e-9),
    ".ods: celle e righe ripetute (un milione di righe vuote) senza bloccarsi, conti uguali");
  let e1 = null;
  try { await F.daFile(new Uint8Array([1, 2, 3, 4]).buffer, "x.xlsx"); } catch (e) { e1 = e.message; }
  ok(/xlsx/.test(e1 || ""), "un file che non e' uno zip: errore che dice cosa fare («" + e1 + "»)");
  let e2 = null;
  try { await F.daFile(new Uint8Array([1]).buffer, "vecchio.xls"); } catch (e) { e2 = e.message; }
  ok(/\.xls vecchio/.test(e2 || ""), ".xls vecchio: si chiede di salvarlo come .xlsx");
  ok(!F.blocchiDa(F.grigliaTesto("mozzarella 100 g\nolio 5 ml"), null).length, "un testo senza la riga INGREDIENTI non inventa distinte");
  const inKg = F.blocchiDa(F.grigliaTesto(TSV.replace("\t30\t0.24", "\t0.03\t0.24").replace("\t100\t0.60", "\t0.1\t0.60")), null)[0];
  ok(inKg.righe[0].q === 30 && inKg.righe[1].q === 100 && inKg.righe.every(r => r.u === "g"),
    "un foglio con le quantità in kg (0,03) arriva in grammi (30 g): lo dice il suo COSTO TOT.");
}

const numeroScarto = r => { const v = parseFloat(String(r.scarto == null ? "" : r.scarto).replace(",", ".")); return isFinite(v) ? v : 0; };
async function provaVista(DB) {
  const X = await carico(apriDom(DB));
  const { w, RETE } = X, D = w.document, M = w.MEDUZA, F = w.VIEWS._foodcost;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const $ = s => D.querySelector(s);
  /* 12/11 · i gruppi del Food cost partono CHIUSI: chi cerca le righe delle distinte (tr.fc-apri) apre prima, con un clic, i gruppi chiusi */
  const apriGruppi = () => { for (let i = 0; i < 20; i++) { const c = D.querySelector("#fc-lista tr.fc-grp.fc-chiuso [data-fc='gruppo-apri']"); if (!c) break; c.click(); } };
  const $$ = s => { if (/tr.fc-apri/.test(s)) apriGruppi(); return [...D.querySelectorAll(s)]; };
  const scrivi = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
  const cambia = (el, v) => { if (v != null) el.value = v; el.dispatchEvent(new w.Event("change", { bubbles: true })); };
  const tasto = (el, k) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true }));
  const vai = t => $("#nav button[data-t='" + t + "']").click();
  const fc = (az, extra) => $("[data-fc='" + az + "']" + (extra || ""));
  const post = () => RETE.viste.filter(v => v.m === "POST");

  await provaConti(F);

  const bFc = $("#nav button[data-t='foodcost']");
  ok(bFc && !bFc.disabled && /Cucina e magazzino/.test(txt(bFc.closest(".ng"))), "il Food cost e' una sezione attiva, in «Cucina e magazzino»");
  vai("foodcost");
  await attendi(30);
  ok(RETE.viste.filter(v => v.m === "GET").length === 1, "entrando, le distinte si chiedono una volta al server");
  ok(fc("importa") && fc("nuova") && /Importa dal foglio Excel/.test(txt($("#fc-root"))) && /Crea una distinta qui/.test(txt($("#fc-root"))),
    "a vuoto: le due strade e nient'altro");
  ok(/ultimo prezzo pagato/.test(txt($("#fc-root .sd"))), "si dice da dove viene il prezzo (l'ultimo pagato, non il periodo in alto)");

  /* ---- la distinta live ---- */
  fc("nuova").click();
  ok(!!$("#fc-nome") && D.activeElement === $("#fc-nome") && /Scrivi il nome/.test(txt($("#fc-stato"))), "nuova distinta: il cursore sul nome, e si dice che senza nome non si salva");
  scrivi($("#fc-nome"), "Pizza margherita");
  cambia($("#fc-nome"));
  await attendi(40);
  ok(post().length === 1 && /✓ Salvata/.test(txt($("#fc-stato"))), "lasciato il nome, la distinta si salva da sola (✓ Salvata)");
  const mozz = F.cercaProdotti("mozzarella fior", 1)[0];
  scrivi($("#fc-cerca"), "mozzarella fior");
  $("#fc-cerca").dispatchEvent(new w.FocusEvent("focusin", { bubbles: true }));
  ok(/Prodotti comprati/.test(txt($("#fc-sug"))) && txt($("#fc-sug .fc-opt")).indexOf(mozz.desc) >= 0 && txt($("#fc-sug .fc-opt")).indexOf(mozz.forn) >= 0,
    "la ricerca propone prodotto + fornitore col prezzo (" + mozz.desc + " · " + mozz.forn + ")");
  tasto($("#fc-cerca"), "Enter");
  await attendi(30);
  const r0 = $(".fc-riga[data-r='0']");
  /* D-187: la mozzarella si compra al kg, la quantita' e' in g ma si puo' scrivere anche in kg (menu g/kg) */
  const selQ = r0 && r0.querySelector("select[data-fc-in='u']");
  ok(r0 && r0.querySelector("input[data-fc-in='nome']") && r0.querySelector("input[data-fc-in='nome']").value === mozz.desc && selQ && [...selQ.options].map(o => o.value).join() === "kg,l,pz" && selQ.value === "kg"
    && D.activeElement === $("[data-fc-in='q'][data-r='0']"), "Invio: riga col prodotto, quantità in kg di default (si compra al kg), il menu offre solo kg, lt e pz (28/10), il cursore lì");
  ok(txt($("#fc-th-q")) === "Netto per porzione" && /Costo unitario/.test(txt($(".fc-th"))) && /Lordo/.test(txt($(".fc-th"))) && !/Grammi/.test(txt($(".fc-th"))),
    "le colonne: «Costo unitario», «Netto per porzione», «Lordo» (non più «Grammi»)");
  const pxM = (() => { const b = mozz.px[mozz.umUlt]; const r = M.rigaMediana(b.righe); return r.totale / r.qty; })();
  ok(txt(r0).indexOf(M.eur(pxM, pxM < 1 ? 3 : 2) + "/kg") >= 0 && !/ultima fattura/.test(txt(r0)) && /\d\d\/\d\d\/\d{4}/.test(txt(r0)) && !r0.querySelector(".fc-c-nome .fc-sub").textContent.match(/ · (?!.*·).*$/) , "il prezzo e' quello dell'ultima fattura, con la data (senza la dicitura «ultima fattura» e senza la categoria)");
  scrivi($("[data-fc-in='q'][data-r='0']"), "0,1");
  scrivi($("[data-fc-in='scarto'][data-r='0']"), "10");
  const atteso = pxM * 0.11;
  ok(txt($("#fc-l-0 b")) === "0,11 kg" && /scarto 0,01 kg/.test(txt($("#fc-l-0"))) && vicino(F.calcola(F.stato().ed).righe[0].lordo, 0.11, 1e-9),
    "lordo: 0,1 kg netti con lo scarto del 10% sul netto = 0,11 kg dal magazzino (0,01 kg di scarto)");
  ok(vicino(F.calcola(F.stato().ed).righe[0].costo, pxM * 110 / 1000, 1e-12), "il costo e' il costo al kg × i grammi lordi");
  ok(txt($("#fc-c-0")).indexOf(M.eur(atteso, 2)) === 0 && txt($("#fc-k-costo")) === M.eur(atteso, 2),
    "0,1 kg con lo scarto del 10%: " + M.eur(atteso, 2) + " nella riga e nel costo ricetta, subito");
  /* 09/11 · LO SCARTO SI RICORDA: scritto in una riga, si salva per quel prodotto di quel fornitore e si ripropone la volta dopo */
  await attendi(900);
  const scr = (await DB.pg.query("SELECT descrizione, fornitore, scarto, chi FROM scarto_prodotto WHERE tenant_id='meduza'")).rows;
  ok(scr.length === 1 && scr[0].descrizione === mozz.desc && scr[0].fornitore === mozz.forn && Number(scr[0].scarto) === 10 && scr[0].chi === "meduza",
    "09/11 · lo scarto 10% scritto in una riga si ricorda per il prodotto (descrizione + fornitore), con chi l'ha scritto (" + JSON.stringify(scr) + ")");
  ok(M.scartoProdotto(mozz.desc, mozz.forn) === 10 && vicino(M.prezzoNettoScarto(10, 10), 11, 1e-9), "...il browser lo sa subito (10) e il prezzo reale al netto dello scarto di 10 € e' 11 €");
  /* lo stesso prodotto aggiunto di nuovo (a un altro piatto) riparte con il 10% gia' scritto */
  scrivi($("#fc-cerca"), "mozzarella fior"); tasto($("#fc-cerca"), "Enter"); await attendi(60);
  const nR = F.stato().ed.righe.length - 1;
  ok(F.stato().ed.righe[nR].scarto === "10" && $("[data-fc-in='scarto'][data-r='" + nR + "']").value === "10",
    "09/11 · aggiungendo di nuovo lo stesso prodotto lo scarto e' gia' 10 (riproposto), modificabile");
  /* azzerarlo lo toglie */
  scrivi($("[data-fc-in='scarto'][data-r='" + nR + "']"), "");
  await attendi(900);
  ok(!(await DB.pg.query("SELECT 1 FROM scarto_prodotto WHERE tenant_id='meduza'")).rows.length && M.scartoProdotto(mozz.desc, mozz.forn) === null,
    "09/11 · svuotando il campo lo scarto ricordato si toglie (e il browser lo dimentica)");
  scrivi($("[data-fc-in='scarto'][data-r='" + nR + "']"), "10"); await attendi(900);
  tasto($("#fc-cerca"), "Escape");
  $("[data-fc='togli'][data-r='" + nR + "']").click(); await attendi(30);
  /* 09/11 · IL RECUPERO: gli scarti scritti nelle distinte PRIMA di questa funzione diventano lo scarto ricordato del prodotto */
  await DB.pg.query("DELETE FROM scarto_prodotto WHERE tenant_id='meduza'");
  const mk = (nome, scarto, extra) => ({ azione: "salva", nome, prezzo: 5, iva: 10, resa: 1, resa_um: "PORZ",
    righe: [Object.assign({ t: "acq", forn: "ITTICA SUD SRL", desc: "COZZE ALLEVATE SPAGNA (MSM)", um: "KG", q: 0.2, u: "kg", scarto }, extra || {})] });
  const dA = (await DB.chiama("POST", "/api/foodcost", mk("RECUPERO A", 10))).json.distinta;
  await attendi(30);
  const dB = (await DB.chiama("POST", "/api/foodcost", mk("RECUPERO B", 25))).json.distinta;
  await DB.chiama("POST", "/api/foodcost", { azione: "salva", id: dA.id, versione: dA.versione, nome: "RECUPERO A", prezzo: 5, iva: 10, resa: 1, resa_um: "PORZ",
    righe: dA.righe });                                       // A modificata per ultima: il suo 10 decide
  await DB.chiama("POST", "/api/foodcost", { azione: "salva", nome: "RECUPERO C", prezzo: 5, iva: 10, resa: 1, resa_um: "PORZ",
    righe: [{ t: "acq", forn: "F2 SRL", desc: "ALTRO PRODOTTO", um: "KG", q: 1, u: "kg", scarto: 7.5 }, { t: "man", nome: "SALE", um: "KG", p: 1, q: 1, u: "kg", scarto: 50 },
      { t: "acq", forn: "F2 SRL", desc: "SENZA SCARTO", um: "KG", q: 1, u: "kg" }] });
  let rc = await DB.chiama("POST", "/api/foodcost", { azione: "scarti-da-distinte" });
  const rows = (await DB.pg.query("SELECT descrizione, fornitore, scarto FROM scarto_prodotto WHERE tenant_id='meduza' ORDER BY descrizione")).rows;
  ok(rc.status === 200 && rows.length === 3 && Number(rows.find(x => /COZZE/.test(x.descrizione)).scarto) === 10 && Number(rows.find(x => /ALTRO/.test(x.descrizione)).scarto) === 7.5,
    "09/11 · recupero: gli scarti gia' nelle distinte diventano ricordati (cozze 10, altro prodotto 7,5, e la mozzarella gia' scritta nella MARGHERITA); le righe a mano e quelle senza scarto no (" + JSON.stringify(rows) + ")");
  ok(rc.json.conflitti.length === 1 && /COZZE/.test(rc.json.conflitti[0].desc) && rc.json.conflitti[0].scelto === 10 && rc.json.conflitti[0].altri.join() === "25",
    "09/11 · recupero: lo stesso prodotto con scarti diversi (10 e 25) prende quello della distinta modificata per ultima, e l'altro e' elencato fra i conflitti");
  rc = await DB.chiama("POST", "/api/foodcost", { azione: "scarti-da-distinte" });
  ok(rc.status === 200 && rc.json.scritti.length === 0, "09/11 · recupero: ripetuto non scrive niente (idempotente)");
  await DB.pg.query("UPDATE scarto_prodotto SET scarto=40 WHERE tenant_id='meduza' AND descrizione LIKE 'COZZE%'");
  await DB.chiama("POST", "/api/foodcost", { azione: "scarti-da-distinte" });
  ok(Number((await DB.pg.query("SELECT scarto FROM scarto_prodotto WHERE descrizione LIKE 'COZZE%'")).rows[0].scarto) === 40,
    "09/11 · recupero: non sovrascrive mai uno scarto gia' ricordato (40 resta 40)");
  ok((await DB.pg.query("SELECT 1 FROM audit WHERE entita='scarto_prodotto' AND azione='crea'")).rows.length >= 2, "09/11 · recupero: ogni scarto recuperato lascia la sua riga nel registro");
  await DB.pg.query("DELETE FROM scarto_prodotto WHERE tenant_id='meduza'");
  for (const d of [dA, dB]) { const g = (await DB.chiama("GET", "/api/foodcost")).json.distinte.find(x => x.nome === d.nome); if (g) await DB.chiama("DELETE", "/api/foodcost?id=" + g.id); }
  for (const nome of ["RECUPERO C"]) { const g = (await DB.chiama("GET", "/api/foodcost")).json.distinte.find(x => x.nome === nome); if (g) await DB.chiama("DELETE", "/api/foodcost?id=" + g.id); }
  /* 09/11 · il recupero PARTE DA SOLO aprendo il Food cost: lo scarto della distinta c'e', quello ricordato no (come per i prodotti scritti prima) */
  await DB.pg.query("DELETE FROM scarto_prodotto WHERE tenant_id='meduza'");
  w.SCARTO_DB = []; M.scartoScritto([mozz.desc, mozz.forn, null]);
  ok(M.scartoProdotto(mozz.desc, mozz.forn) === null && F.stato().srv.lista.some(d => d.righe.some(r => r.t === "acq" && numeroScarto(r) > 0)),
    "09/11 · partenza: la distinta ha lo scarto ma il prodotto non lo ricorda");
  const nPost0 = post().length;
  F.stato().srv.quando = 0; w.MEDUZA_FOODCOST.rileggi();
  await attendi(400);
  ok(M.scartoProdotto(mozz.desc, mozz.forn) === 10 && post().length > nPost0 && post().some(v => v.corpo && v.corpo.azione === "scarti-da-distinte"),
    "09/11 · aprendo il Food cost lo scarto della distinta e' ricordato da solo (10), con UNA richiesta di recupero");
  const nPost1 = post().length;
  F.stato().srv.quando = 0; w.MEDUZA_FOODCOST.rileggi();
  await attendi(300);
  ok(post().length === nPost1, "09/11 · una volta recuperato non si richiede piu' (nessuna richiesta in piu')");
  /* l'API: validazioni */
  let rs = await DB.chiama("POST", "/api/foodcost", { azione: "scarto", forn: "F", desc: "D", scarto: 100 });
  ok(rs.status === 400, "09/11 · API: scarto 100% rifiutato");
  rs = await DB.chiama("POST", "/api/foodcost", { azione: "scarto", forn: "F", desc: "D", scarto: -1 });
  ok(rs.status === 400, "09/11 · API: scarto negativo rifiutato");
  rs = await DB.chiama("POST", "/api/foodcost", { azione: "scarto", forn: "", desc: "D", scarto: 5 });
  ok(rs.status === 400, "09/11 · API: senza fornitore rifiutato");
  rs = await DB.chiama("POST", "/api/foodcost", { azione: "scarto", forn: "F", desc: "D", scarto: 5.555 });
  ok(rs.status === 200 && rs.json.scritto[2] === 5.56, "09/11 · API: due decimali (5,555 -> 5,56)");
  ok((await DB.pg.query("SELECT 1 FROM audit WHERE entita='scarto_prodotto'")).rows.length >= 2, "09/11 · API: ogni cambio lascia la sua riga nel registro");
  await DB.chiama("POST", "/api/foodcost", { azione: "scarto", forn: "F", desc: "D", scarto: null });
  /* l'olio, a litri */
  scrivi($("#fc-cerca"), "olio evo");
  tasto($("#fc-cerca"), "Enter");
  await attendi(30);
  const olio = F.stato().ed.righe[1];
  const rO = $(".fc-riga[data-r='1']"), selO = rO && rO.querySelector("select[data-fc-in='u']");
  ok(olio && olio.t === "acq" && F.canUm(olio.um) === "LT" && olio.u === "l" && selO && selO.value === "l" && txt(selO.options[selO.selectedIndex]) === "lt"
    && [...selO.options].map(o => o.value).join() === "l,kg,pz", "l'olio si compra a litri: la quantità è in lt di default, e il menu offre solo lt, kg e pz");
  scrivi($("[data-fc-in='q'][data-r='1']"), "0,5");
  const pxO = F.calcola(F.stato().ed).righe[1];
  ok(vicino(pxO.costo, pxO.p * 0.5, 1e-12) && /0,5 lt/.test(txt($("#fc-l-1"))), "0,5 lt d'olio = prezzo al litro × 0,5, e il lordo dice «0,5 lt»");
  /* cambiare unita': 50 cl = 0,5 lt */
  /* cl, ml e g non sono più nel menu (28/10), ma una distinta salvata così si legge e si calcola: si simula una riga d'archivio */
  const unitaArchivio = (sel, u) => { if (![...sel.options].some(o => o.value === u)) sel.add(new w.Option(u, u)); sel.value = u; };
  scrivi($("[data-fc-in='q'][data-r='1']"), "50");
  unitaArchivio(selO, "cl"); selO.dispatchEvent(new w.Event("change", { bubbles: true }));
  await attendi(30);
  const pxO2 = F.calcola(F.stato().ed).righe[1];
  ok(F.stato().ed.righe[1].u === "cl" && vicino(pxO2.costo, pxO2.p * 0.5, 1e-12) && /50 cl/.test(txt($("#fc-l-1"))), "scelti i cl: 50 cl = 0,5 lt, stesso costo");
  const selO2 = $(".fc-riga[data-r='1'] select[data-fc-in='u']");
  unitaArchivio(selO2, "ml"); selO2.dispatchEvent(new w.Event("change", { bubbles: true }));
  await attendi(30);
  scrivi($("[data-fc-in='q'][data-r='1']"), "5");
  ok(vicino(F.calcola(F.stato().ed).righe[1].costo, pxO.p * 5 / 1000, 1e-12), "…e 5 ml = prezzo al litro × 0,005");
  /* D-188: si puo' SEMPRE scegliere: anche i grammi su un liquido (1 ml = 1 g), e la riga lo dice */
  const selO3 = $(".fc-riga[data-r='1'] select[data-fc-in='u']");
  unitaArchivio(selO3, "g"); selO3.dispatchEvent(new w.Event("change", { bubbles: true }));
  await attendi(30);
  const cG = F.calcola(F.stato().ed).righe[1];
  ok(cG.costo != null && vicino(cG.costo, cG.p * 5 / 1000, 1e-12) && cG.incrocio === true && /1 ml = 1 g/.test(txt($("#fc-l-1"))),
    "5 g d'olio si possono scegliere: contano come 5 ml (1 ml = 1 g), stesso costo, e la riga lo dice");
  const selO4 = $(".fc-riga[data-r='1'] select[data-fc-in='u']");
  unitaArchivio(selO4, "ml"); selO4.dispatchEvent(new w.Event("change", { bubbles: true }));
  await attendi(30);
  scrivi($("[data-fc-in='q'][data-r='1']"), "5");
  /* l'unita' del prezzo come la scrive la fattura: «LT.», «Litri», «KGM» sono litri e chili, non «unita' sconosciute» */
  ok(F.canUm("LT.") === "LT" && F.canUm("Litri") === "LT" && F.canUm("lt") === "LT" && F.canUm("KGM") === "KG" && F.canUm("Kg") === "KG" && F.canUm("CARTONI") === "CARTONI",
    "«LT.», «Litri», «lt» sono litri, «KGM», «Kg» chili; «CARTONI» resta un conteggio");
  const rLt = F.calcola({ righe: [{ t: "man", nome: "OLIO", um: "LT.", p: 8, q: "100", u: "ml" }], resa: 1, resa_um: "PORZ" }).righe[0];
  ok(rLt.costo != null && vicino(rLt.costo, 8 * 0.1, 1e-12), "un prezzo scritto «LT.» (fattura) si legge come litri: 100 ml = 0,1 lt = 0,80 €");
  ok(F.unitaQ("LT").join() === "l,kg,pz" && F.unitaQ("KG").join() === "kg,l,pz" && F.unitaQ("PZ").join() === "pz,kg,l" && F.unitaQ("CARTONI").join() === "cartoni,kg,l,pz"
    && F.uDefault("KG") === "kg" && F.uDefault("LT") === "l" && F.uDefault("CF") === "cf" && F.uDefault("LT.") === "l",
    "le unità: solo kg, lt e pz; per prima quella del prodotto (kg, lt, o il conteggio della fattura: cartoni, cf…)");
  /* D-189: nel menu ci sono TUTTE le unita' che compaiono nelle fatture, qualunque sia il prodotto */
  const uf = F.unitaFatture().map(x => x.u);
  ok(uf.indexOf("pz") >= 0 && uf.every(x => !/^(g|kg|ml|cl|l|lt)$/.test(x)), "le unità delle fatture (oltre a peso e volume) sono raccolte: " + uf.join(", "));
  ok(uf.every(x => F.unitaQ("KG").indexOf(x) >= 0 && F.unitaQ("LT").indexOf(x) >= 0 && F.unitaQ("PZ").indexOf(x) >= 0),
    "…e compaiono nel menu di ogni riga: kg, lt e pz le vedono tutte");
  const rFt = $(".fc-riga[data-r='0'] select[data-fc-in='u']");
  ok([...rFt.options].map(o => o.value).join() === "kg,l,pz",
    "…nel menu della mozzarella ci sono solo kg, lt e pz (" + [...rFt.options].map(o => o.textContent).join(", ") + ")");
  /* un conteggio (cartoni) contato in g non si converte senza sapere quanto pesa: non si calcola e lo dice, mai in silenzio */
  const errG = F.calcola({ righe: [{ t: "man", nome: "SCATOLE", um: "CT", p: 0.9, q: "100", u: "g" }], resa: 1, resa_um: "PORZ" }).righe[0];
  ok(errG.costo === null && /quantità in g, ma il costo è a ct: per contarlo così serve sapere quanto pesa o contiene un ct/.test(errG.problema) && errG.convProblema === true,
    "un cartone contato in g NON si calcola e dice cosa fare: " + errG.problema);
  /* un prodotto comprato a pezzi: D-187 la quantita' si conta in quel conteggio (pz, ct, cf…), non in grammi */
  const pz = F.cercaProdotti("primitivo", 1)[0];
  scrivi($("#fc-cerca"), "primitivo");
  ok(pz && pz.umUlt !== "KG" && new RegExp("si compra a " + F.contaTxt(pz.umUlt) + ": la quantità si conta in " + F.contaTxt(pz.umUlt), "i").test(txt($("#fc-sug"))),
    "nella ricerca, chi si compra a " + (pz && pz.umUlt) + " dice in che cosa si conta la quantità (" + (pz && F.contaTxt(pz.umUlt)) + ")");
  tasto($("#fc-cerca"), "Enter");
  await attendi(30);
  const rP = $(".fc-riga[data-r='2']");
  const selP = rP.querySelector("select[data-fc-in='u']");
  ok(F.stato().ed.righe[2].u === F.contaTxt(pz.umUlt) && selP && selP.value === F.contaTxt(pz.umUlt) && [...selP.options].map(o => o.value)[0] === F.contaTxt(pz.umUlt)
    && [...selP.options].map(o => o.value).join() === F.contaTxt(pz.umUlt) + ",kg,l,pz".replace(new RegExp("," + F.contaTxt(pz.umUlt) + "(?=,|$)"), ""), "scelto: la quantità è in " + F.contaTxt(pz.umUlt) + " di default, e il menu offre quell'unità più kg, lt e pz");
  scrivi($("[data-fc-in='q'][data-r='2']"), "3");
  const cP = F.calcola(F.stato().ed).righe[2];
  ok(cP.costo != null && vicino(cP.costo, cP.p * 3, 1e-12) && new RegExp("^3 " + F.contaTxt(pz.umUlt)).test(txt($("#fc-l-2 b"))),
    "3 " + F.contaTxt(pz.umUlt) + " × il prezzo al " + F.contaTxt(pz.umUlt) + " = " + (cP.costo != null ? cP.costo.toFixed(2) : "?") + " €, e il lordo dice «3 " + F.contaTxt(pz.umUlt) + "»");
  /* il peso lordo della ricetta non somma i pezzi ai grammi */
  ok(/esclus[oi] 1 ingrediente a conteggio/.test(txt($("#fc-tot-l"))), "il peso lordo della ricetta esclude gli ingredienti a conteggio e lo dice");
  $("[data-fc='togli'][data-r='2']").click();
  await attendi(30);
  /* il costo a mano */
  scrivi($("#fc-cerca"), "basilico fresco");
  fc("a-mano").click();
  await attendi(30);
  ok(F.stato().ed.righe[2].t === "man" && F.stato().ed.righe[2].nome === "basilico fresco" && D.activeElement === $("[data-fc-in='p'][data-r='2']"),
    "«+ Ingrediente con costo a mano» prende il nome cercato, il cursore sul costo");
  scrivi($("[data-fc-in='p'][data-r='2']"), "1,5");
  scrivi($("[data-fc-in='q'][data-r='2']"), "0,005");
  scrivi($("#fc-prezzo"), "7");
  const c = F.calcola(F.stato().ed);
  ok(txt($("#fc-k-netto")) === M.eur(7 / 1.1, 2) && txt($("#fc-k-molt")) === M.num(7 / c.unita, 2) && txt($("#fc-k-fc")) === M.pct(c.fc, 2),
    "prezzo 7: netto " + txt($("#fc-k-netto")) + ", moltiplicatore " + txt($("#fc-k-molt")) + ", food cost " + txt($("#fc-k-fc")));
  ok(!/prezzo vendita ÷ costo/.test(txt($("#fc-k-molt").parentElement)), "il riquadro Moltiplicatore non ha più la scritta «prezzo vendita ÷ costo»");
  ok(/^partenza \d+,\d\d%$/.test(txt($("#fc-k-ini"))) && /^partenza \d+,\d\d\s?€$/.test(txt($("#fc-k-costo-ini")).replace(/ /g, " ")),
    "09/11 · in alto a destra: la percentuale di partenza nel riquadro del food cost e il costo di partenza in quello del costo (" + txt($("#fc-k-ini")) + " · " + txt($("#fc-k-costo-ini")) + ")");
  await attendi(250);
  ok(/^Media del periodo, dal \d\d\/\d\d\/\d{4} al \d\d\/\d\d\/\d{4}: \d+,\d\d%$/.test(txt($("#fc-k-media"))),
    "09/11 · il riquadro del food cost dice la media del periodo (" + txt($("#fc-k-media")) + ")");
  /* 16/11 · la distanza dal benchmark e la media del periodo stanno dietro una «i»: chiuse di partenza, si aprono con un clic */
  ok(!!$("#fc-k-fc-c .fc-i") && $("#fc-k-info").hidden === true, "16/11 · nel riquadro del food cost c'è la «i», e la riga con media e distanza dal benchmark è chiusa di partenza");
  $("#fc-k-fc-c .fc-i").click();
  ok($("#fc-k-info").hidden === false && /Media del periodo/.test(txt($("#fc-k-info"))) && $("#fc-k-fc-c .fc-i").getAttribute("aria-expanded") === "true", "16/11 · un clic sulla «i» apre le due righe (media del periodo e distanza dal benchmark)");
  $("#fc-k-fc-c .fc-i").click();
  ok($("#fc-k-info").hidden === true, "16/11 · un secondo clic le richiude");
  const mappa = (((w.MEDUZA_DATI || {}).merceologia || {}).macro || {}).mappa;
  ok(F.indice().voci.length > 0 && F.indice().voci.every(x => ["FOOD", "BEVERAGE"].indexOf(M.famMacro(x.macro)) >= 0 || !mappa || !Object.keys(mappa).length), "nei prodotti trovati solo macro Food e Beverage (dove c'è la mappa delle macro)");
  ok(!/fc-[agm]\b/.test($("#fc-k-fc-c").className) && !/benchmark non scelto|margine/.test(txt($("#fc-k-fc-s")))
    && !/30%|35%|obiettivo/.test(txt($("#fc-root"))),
    "senza benchmark scelto: nessun colore, nessuna soglia inventata e nessuna frase di margine; il food cost iniziale sta nella «i»");
  ok(txt($("#fc-tot-l")).indexOf("120 g") === 0, "in fondo il peso lordo della ricetta (somma dei lordi: 110 + 5 + 5 g)");
  await attendi(1000);
  const ultimo = post()[post().length - 1].corpo;
  ok(ultimo.prezzo === 7 && ultimo.righe.length === 3 && ultimo.righe[0].forn === mozz.forn && ultimo.righe[0].desc === mozz.desc
    && ultimo.righe[0].p === undefined && ultimo.righe[0].q === 0.1 && ultimo.righe[0].scarto === 10 && ultimo.righe[2].p === 1.5,
    "dopo una pausa si salva da sola: prodotto + fornitore + quantità, senza il prezzo di fattura; il costo a mano si'");
  ok(/✓ Salvata/.test(txt($("#fc-stato"))) && !w.localStorage.getItem("meduza.foodcost.bozza"), "salvata: nessuna bozza resta nel browser");
  /* D-149 · ricerca: letterale (inizio di parola) e solo i riferimenti arrivati negli ultimi 30 giorni */
  ok(!F.cercaProdotti("ozzarell", 0, true).length && F.cercaProdotti("mozzarell", 0, true).length > 0,
    "la ricerca e' letterale: «ozzarell» (dentro la parola) non trova nulla, «mozzarell» si'");
  const soglia = F.sogliaRecente(), tuttiM = F.cercaProdotti("mozzarella", 0, true), recM = F.cercaProdotti("mozzarella");
  ok(recM.every(x => x.ultD >= soglia) && tuttiM.length >= recM.length && /^\d{4}-\d\d-\d\d$/.test(soglia),
    "i riferimenti proposti sono quelli arrivati dopo " + soglia + " (30 giorni prima dell'ultimo dato): " + recM.length + " su " + tuttiM.length);
  const vecchioP = F.indice().voci.find(x => x.ultD < soglia);
  if (vecchioP) {
    const q = vecchioP.desc.split(/\s+/)[0];
    ok(!F.cercaProdotti(q).some(x => x.k === vecchioP.k) && F.cercaProdotti(q, 0, true).some(x => x.k === vecchioP.k),
      "un prodotto non comprato da piu' di 30 giorni non e' proposto («" + vecchioP.desc + "»), ma esiste per chi lo ha gia' in distinta");
  } else ok(true, "(nessun prodotto piu' vecchio di 30 giorni nei dati sintetici)");
  /* D-149 · «N prodotti più vecchi di 30 giorni»: la riga si clicca, i datati compaiono e si scelgono */
  if (vecchioP) {
    const q = vecchioP.desc.split(/\s+/)[0];
    scrivi($("#fc-cerca"), q);
    $("#fc-cerca").dispatchEvent(new w.FocusEvent("focusin", { bubbles: true }));
    const riga = $("#fc-sug [data-fc='mostra-vecchi']");
    ok(!!riga && /più vecchi di 30 giorni/.test(txt(riga)) && !/ultimo acquisto/.test(txt($("#fc-sug"))), "la riga «N prodotti più vecchi» e' cliccabile, e prima del clic i datati non ci sono");
    riga.click();
    ok(/ultimo acquisto \d\d\/\d\d\/\d{4}/.test(txt($("#fc-sug"))) && !!$("#fc-sug .fc-datato") && !!$("#fc-sug [data-fc='nascondi-vecchi']"),
      "dopo il clic i prodotti datati sono in lista, con la data dell'ultimo acquisto, e c'e' «Nascondi»");
    const dat = $$("#fc-sug .fc-opt").findIndex(o => o.classList.contains("fc-datato"));
    const prima = F.stato().ed.righe.length;
    $$("#fc-sug .fc-opt")[dat].click();
    await attendi(40);
    const nuova = F.stato().ed.righe[F.stato().ed.righe.length - 1];
    ok(F.stato().ed.righe.length === prima + 1 && nuova.t === "acq" && F.cercaProdotti(q, 0, true).some(x => x.forn === nuova.forn && x.desc === nuova.desc),
      "un prodotto datato si sceglie come gli altri: entra in distinta col suo ultimo prezzo di fattura");
    $("[data-fc='togli'][data-r='" + prima + "']").click();
    await attendi(40);
    /* D-168: i datati valgono per la ricerca in cui si e' cliccato; scrivendone un'altra tornano nascosti */
    scrivi($("#fc-cerca"), q);
    $("#fc-cerca").dispatchEvent(new w.FocusEvent("focusin", { bubbles: true }));
    $("#fc-sug [data-fc='mostra-vecchi']").click();
    ok(!!$("#fc-sug .fc-datato"), "(prova) aperti i prodotti piu' vecchi di «" + q + "»");
    scrivi($("#fc-cerca"), q + "a");
    ok(!$("#fc-sug .fc-datato") && !/ultimo acquisto/.test(txt($("#fc-sug"))) && F.stato().cerca.vecchiSi === false,
      "D-168: cambiando la ricerca i prodotti piu' vecchi tornano nascosti (restano dietro «Mostra N prodotti»)");
    scrivi($("#fc-cerca"), q);
    ok(!$("#fc-sug .fc-datato"), "...e tornando alla ricerca di prima non si riaprono da soli");
  } else ok(true, "(nessun prodotto datato nei dati sintetici)");
  scrivi($("#fc-cerca"), "");
  /* D-149 · il prezzo di fattura si corregge a mano, e si torna indietro */
  const r0c = F.calcola(F.stato().ed).righe[0];
  $("[data-fc='prezzo-man'][data-r='0']").click();
  ok(!!$("[data-fc-in='p'][data-r='0']") && /prezzo scritto a mano/.test(txt($(".fc-riga[data-r='0']"))) && /ultima fattura/.test(txt($(".fc-riga[data-r='0']")))
    && F.stato().ed.righe[0].t === "acq", "«modifica prezzo»: il campo si apre col prezzo di fattura, che resta accanto");
  scrivi($("[data-fc-in='p'][data-r='0']"), "9");
  ok(vicino(F.calcola(F.stato().ed).righe[0].costo, 9 * 110 / 1000, 1e-12), "con 9 €/kg scritti a mano il costo e' 9 × 0,110 = 0,99");
  await attendi(1000);
  ok(post()[post().length - 1].corpo.righe[0].p === 9 && post()[post().length - 1].corpo.righe[0].desc === mozz.desc,
    "il prezzo a mano si salva sulla riga, insieme al prodotto");
  $("[data-fc='prezzo-auto'][data-r='0']").click();
  await attendi(60);
  ok(F.stato().ed.righe[0].p === undefined && vicino(F.calcola(F.stato().ed).righe[0].costo, r0c.costo, 1e-12)
    && post()[post().length - 1].corpo.righe[0].p === undefined, "«torna all'ultima fattura»: il prezzo a mano sparisce e il costo e' quello di prima");
  /* D-149 · rincari e storico nel periodo */
  const per = F.periodoFc();
  /* D-210 · lo storico parte dalla creazione della distinta: creata oggi (dopo l'ultima fattura) ha un giorno solo, nessuna variazione */
  const edS = F.stato().ed;
  ok(!!edS.creato && F.periodoStorico(edS).da === edS.creato.slice(0, 10), "la distinta porta la sua data di creazione e lo storico parte da lei (" + F.periodoStorico(edS).da + ")");
  ok(D.getElementById("perbox").style.display === "none", "dentro la distinta la barra del periodo e' spenta");
  edS.creato = per.da + "T08:00:00.000Z";                 // come se l'avessi creata all'inizio del periodo
  ok(F.periodoStorico(edS).da === per.da && F.periodoStorico(edS).a === M.D.meta.periodo.a, "creata a inizio periodo: lo storico va da quel giorno all'ultimo dei dati");
  scrivi($("[data-fc-in='scarto'][data-r='0']"), "10");   // stesso valore: rifa' il grafico
  ok(per && per.da < per.a, "il periodo del food cost e' quello in alto (" + (per && per.da) + " → " + (per && per.a) + ")");
  const kc = F.confronto(F.stato().ed, per);
  ok(kc && kc.c0.unita > 0 && kc.c1.unita > 0 && vicino(kc.dE, kc.c1.unita - kc.c0.unita, 1e-12) && vicino(kc.dP, kc.dE / kc.c0.unita * 100, 1e-9),
    "il confronto fra inizio e fine periodo: aumento in € e in % sul costo di inizio");
  await attendi(250);
  /* 12/11 · il grafico dell'andamento NON si vede subito: il riquadro e' chiuso, con titolo e riassunto; si disegna quando lo si apre */
  const boxSt = $("#fc-st-box");
  ok(!!boxSt && !boxSt.open && /Andamento dalla creazione/.test(txt(boxSt.querySelector("summary"))) && /clic per vedere il grafico/.test(txt(boxSt.querySelector("summary"))) && !$("#fc-g1 svg"),
    "12/11 · l'andamento parte CHIUSO (si legge il titolo e «clic per vedere il grafico»), il grafico non e' ancora disegnato");
  boxSt.open = true; boxSt.dispatchEvent(new w.Event("toggle"));
  await attendi(30);
  ok(!!$("#fc-g1 svg.fc-svg"), "12/11 · aprendo il riquadro il grafico si disegna");
  const GR = "#fc-g1 svg.fc-svg";
  ok(!!$(GR) && /Andamento dalla creazione/.test(txt($("#fc-storico"))) && /Food cost %/.test(txt($("#fc-storico .fc-st-t"))),
    "nella distinta: «Andamento nel periodo» col grafico del food cost (SVG, non piu' un'immagine)");
  const ptsS = F.puntiStorico(F.stato().ed, per), dots = $$(GR + " .dot");
  ok(ptsS.length > 1 && dots.length === ptsS.length - 1 && /ogni pallino/.test(txt($("#fc-storico .fc-st-t"))),
    "i pallini sono i giorni in cui un prezzo di fattura ha cambiato il costo: " + dots.length + " nel periodo, uno per variazione");
  ok(ptsS.slice(1).every(p => p.cambio && Math.abs(p.cambio.dE) > 0 && p.cambio.ing.length >= 1),
    "...e ogni pallino sa cosa l'ha cambiato (ingrediente, prezzo prima e dopo)");
  const muovi = (x, tipo) => { const e = new w.Event(tipo || "pointermove", { bubbles: true }); Object.defineProperty(e, "clientX", { value: x }); $(GR).dispatchEvent(e); };
  const tip = () => $("#fc-tip1");
  ok(tip().hidden, "a mouse fermo fuori dal grafico non c'e' nessun riquadro");
  muovi(+dots[0].getAttribute("cx") + 3);
  ok(!tip().hidden && /\d+,\d\d%/.test(txt(tip())) && /▲|▼/.test(txt(tip())) && /→/.test(txt(tip())) && !$("#fc-xh").hasAttribute("hidden"),
    "col mouse vicino a un pallino: la percentuale, la variazione (▲/▼ in punti e €) e l'ingrediente che l'ha spostata, con la linea guida (" + txt(tip()) + ")");
  ok(Math.abs(+$("#fc-pt").getAttribute("cx") - +dots[0].getAttribute("cx")) < 0.6, "...e il riquadro si aggancia al pallino");
  const mezzo = +$$(GR + " .g")[0].getAttribute("x1") + 5;
  muovi(mezzo);
  ok(!tip().hidden && /^\d\d\/\d\d\/\d{4}\d+,\d\d%/.test(txt(tip()).replace(/\s/g, "")) && /invariato dal|valore a inizio/.test(txt(tip())),
    "su un giorno qualunque: data e percentuale di quel giorno, con «invariato dal …» (" + txt(tip()) + ")");
  muovi(+dots[dots.length - 1].getAttribute("cx"), "pointerdown");
  ok(!tip().hidden && /▲|▼/.test(txt(tip())), "il clic (o il tocco) sul disegno mostra lo stesso riquadro");
  const kb = () => $(GR).dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  $(GR).dispatchEvent(new w.KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  ok(/valore a inizio periodo/.test(txt(tip())), "da tastiera: «Home» va all'inizio del periodo");
  kb();
  ok(/▲|▼/.test(txt(tip())), "...e la freccia destra passa alla prima variazione");
  $(GR).dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  ok(tip().hidden, "Esc nasconde il riquadro");
  const ev = new w.Event("pointerleave", { bubbles: false }); muovi(mezzo); $(GR).dispatchEvent(ev);
  ok(tip().hidden, "il mouse che esce dal grafico lo nasconde");
  ok(!!$("#fc-storico details") && $$("#fc-storico details tbody tr").length === dots.length,
    "ogni valore e' anche in elenco, senza mouse: «Le N variazioni del periodo, una per una» (" + dots.length + " righe)");
  ok(!!$("#fc-g2 svg.fc-svg") && /Incassi del locale/.test(txt($("#fc-storico"))) && /POS/.test(txt($("#fc-storico"))),
    "...e sotto gli incassi del locale (grafico a parte), con la nota che i piatti venduti arrivano col POS");
  const bar = $("#fc-g2 .bar"), g2 = $("#fc-g2 svg");
  const e2 = new w.Event("pointermove", { bubbles: true }); Object.defineProperty(e2, "clientX", { value: +bar.getAttribute("x") + 2 }); g2.dispatchEvent(e2);
  ok(bar.classList.contains("on") && /dal \d\d\/\d\d\/\d{4} al \d\d\/\d\d\/\d{4}/.test(txt($("#fc-g2 .fc-tip"))) && /€/.test(txt($("#fc-g2 .fc-tip"))),
    "passando su una barra degli incassi: il tratto e il totale (" + txt($("#fc-g2 .fc-tip")) + ")");
  /* togli una riga */
  $("[data-fc='togli'][data-r='1']").click();
  await attendi(40);
  ok(F.stato().ed.righe.length === 2 && post()[post().length - 1].corpo.righe.length === 2, "✕ toglie l'olio e salva subito");
  fc("indietro").click();
  await attendi(30);
  /* D-149 · nell'elenco: «Rincari nel periodo», sempre col periodo in alto; o dice che nulla costa di piu' */
  /* 09/11 · i rincari sono a richiesta: all'apertura c'e' solo il tasto, il confronto non si disegna */
  ok(!$("#fc-rincari .fc-rinc") && !!$("#fc-rincari [data-fc='rincari-apri']") && !/costa(no)? di più/.test(txt($("#fc-rincari"))),
    "elenco: i rincari sono nascosti all'apertura, c'e' solo il tasto «Mostra i rincari nel periodo»");
  $("#fc-rincari [data-fc='rincari-apri']").click(); await attendi(20);
  ok(!!$("#fc-rincari .fc-rinc") && /Rincari nel periodo/.test(txt($("#fc-rincari"))) && /dal \d\d\/\d\d\/\d{4} al \d\d\/\d\d\/\d{4}/.test(txt($("#fc-rincari h3")))
    && (/Nessuna distinta costa di più/.test(txt($("#fc-rincari"))) || /costa(no)? di più/.test(txt($("#fc-rincari")))),
    "elenco: il riquadro «Rincari nel periodo» c'e', col periodo in alto e il verdetto");
  /* ...e quando un costo sale la tabella si disegna: si cerca fra i periodi del selettore uno in cui succede */
  let conRincari = null;
  for (const b of $$("#per button[data-k]")) {
    b.click(); await attendi(20);
    if (!$("#fc-rincari .fc-rinc") && $("#fc-rincari [data-fc='rincari-apri']")) { $("#fc-rincari [data-fc='rincari-apri']").click(); await attendi(10); }
    if ($("#fc-rincari tbody tr")) { conRincari = b.dataset.k; break; }
  }
  if (conRincari) ok(/⚠️/.test(txt($("#fc-rincari"))) && /\+\d+,\d%/.test(txt($("#fc-rincari tbody"))) && /→/.test(txt($("#fc-rincari tbody"))),
    "periodo «" + conRincari + "»: la tabella dei rincari mostra distinta, aumento in % ed €, food cost prima → ora e chi l'ha spinto");
  else ok(true, "(nei dati sintetici nessun periodo del selettore ha una distinta piu' cara: la tabella non si disegna)");
  $("#per button[data-k='365']").click(); await attendi(20);
  /* 12/11 · di default TUTTI i gruppi partono chiusi: si vedono solo le intestazioni (nessuna distinta), e la colonna si chiama «Categoria» */
  ok(D.querySelectorAll("#fc-lista tr.fc-grp").length >= 1 && D.querySelectorAll("#fc-lista tr.fc-apri").length === 0 && [...D.querySelectorAll("#fc-lista tr.fc-grp")].every(t => t.classList.contains("fc-chiuso")),
    "12/11 · all'apertura tutti i gruppi sono chiusi: solo le intestazioni, nessuna distinta in vista");
  ok(/^Categoria/.test(txt($("#fc-lista thead th"))), "12/11 · la prima colonna si chiama «Categoria» (non piu' «Distinta»)");
  $("#fc-lista tr.fc-grp [data-fc='gruppo-apri']").click();
  const riga = $$("#fc-lista tr.fc-apri")[0];
  ok(riga && /Pizza margherita/.test(txt(riga)) && txt(riga).indexOf(M.pct(F.calcola(F.stato().srv.lista[0]).fc, 2)) >= 0,
    "nell'elenco: la distinta col suo food cost");
  const kpi = txt($("#fc-root .grid"));
  ok(/Distinte/.test(kpi) && /Food cost medio/.test(kpi) && /Benchmark/.test(kpi) && /Sopra il benchmark/.test(kpi) && !/35/.test(kpi)
    && /non scelto: clic per sceglierlo/.test(kpi), "in cima: distinte, food cost medio, benchmark (non scelto), sopra il benchmark, da completare");
  ok(/Senza gruppo/.test(txt($("#fc-lista tr.fc-grp"))), "una distinta senza gruppo sta sotto «Senza gruppo»");

  /* ---- l'import dal foglio, incollato, nel gruppo scritto a mano ---- */
  fc("importa").click();
  scrivi($("#fc-imp-t"), TSV);
  await attendi(300);
  ok(/1 ricetta trovata/.test(txt($("#fc-imp"))) && /nel foglio 1,70/.test(txt($("#fc-imp"))) && /26,52%/.test(txt($("#fc-imp"))),
    "incollate le celle: 1 ricetta trovata, con lo scarto sul netto il costo (1,69) differisce dal foglio e lo dice («⚠ nel foglio 1,70»), food cost 26,52%");
  ok(/senza gruppo/.test(txt($("#fc-imp-g-0"))), "incollate, non hanno un titolo di file: senza gruppo finche' non lo si scrive");
  $("#fc-imp-g").focus();
  scrivi($("#fc-imp-g"), "PIZZE");
  await attendi(300);
  ok(txt($("#fc-imp-g-0")) === "🍕 PIZZE" && D.activeElement === $("#fc-imp-g"),
    "scritto il gruppo «PIZZE», l'anteprima lo mostra con la 🍕 di default (e il campo non perde il cursore)");
  fc("imp-vai").click();
  await attendi(80);
  const imp = F.stato().srv.lista.find(d => d.nome === "MARGHERITA");
  ok(imp && imp.righe.length === 5 && imp.righe.every(r => r.t === "man" && r.um === "KG" && r.u === "g") && imp.righe[2].scarto === 10 && imp.prezzo === 7
    && imp.sezione === "🍕 PIZZE", "importata nel gruppo «🍕 PIZZE»: 5 ingredienti a mano al kg, in grammi, scarto e prezzo dal foglio");
  ok(!$("#fc-imp .fc-imp") && /Importata 1 distinta/.test(txt($("#fc-root"))), "il pannello si chiude e dice quante");
  /* due piatti col prezzo: la media e' un'informazione, non una soglia */
  const mm = F.mediaMenu(), fcP = F.calcola(F.stato().srv.lista.find(d => d.nome === "Pizza margherita")).fc;
  const carte = () => $$("#fc-root .grid .card");
  ok(vicino(mm.valore, (fcP + FC_M) / 2, 1e-9) && txt(carte()[1].querySelector(".val")) === M.pct(mm.valore, 2),
    "food cost medio = media dei due piatti, a due decimali (" + M.pct(mm.valore, 2) + ")");
  const pillM = () => $$("#fc-lista tr.fc-apri").find(t => /MARGHERITA/.test(txt(t))).querySelector(".pill:last-child");
  ok(!/\b(a|g)\b/.test(pillM().className.replace("pill", "")) && txt(carte()[3].querySelector(".val")) === "—",
    "senza benchmark nessuna pillola colorata e «Sopra il benchmark» vuoto, anche con due piatti: la media non decide");

  /* ---- il benchmark si sceglie a mano (D-123) ---- */
  $("[data-fc='bench-apri']").click();
  ok(!!$("#fc-bench-in") && D.activeElement === $("#fc-bench-in"), "clic sulla scheda «Benchmark»: si scrive il valore");
  fc("bench-media").click();
  ok($("#fc-bench-in").value === M.num(Math.round(mm.valore * 100) / 100, 2) && post().every(v => v.corpo.azione !== "benchmark"),
    "«la media» scrive la media di oggi nel campo, ma non salva");
  scrivi($("#fc-bench-in"), "150");
  fc("bench-salva").click();
  await attendi(30);
  ok(/fra 0 e 100/.test(txt($("#fc-root"))) && !!$("#fc-bench-in"), "150%: non si salva, e si dice perché");
  /* al centesimo: il food cost della MARGHERITA (26,522…%) contro 26,52 e' «uguale», non «sopra» */
  scrivi($("#fc-bench-in"), "26,52");
  tasto($("#fc-bench-in"), "Enter");
  await attendi(60);
  const pb = post()[post().length - 1].corpo;
  ok(pb.azione === "benchmark" && pb.fc === 26.52 && txt(carte()[2].querySelector(".val")) === "26,52%" && /scelto · clic per cambiarlo/.test(txt(carte()[2])) && !/meduza/.test(txt(carte()[2])),
    "Invio: benchmark 26,52% salvato, con chi l'ha scelto");
  ok(pillM().classList.contains("g") && Math.round(FC_M * 100) / 100 === 26.52, "MARGHERITA a 26,522…% contro 26,52%: al centesimo è uguale, quindi verde (non sopra)");
  const sopraB = [fcP, FC_M].filter(v => Math.round(v * 100) / 100 > 26.52).length;
  ok(txt(carte()[3].querySelector(".val")) === String(sopraB), "«Sopra il benchmark»: " + sopraB);
  ok((await DB.chiama("GET", "/api/foodcost")).json.benchmark.fc === 26.52, "il benchmark sta sul server: lo vedono tutti i dispositivi");
  $$("#fc-lista tr.fc-apri").find(t => /MARGHERITA/.test(txt(t))).click();
  await attendi(30);
  ok(/uguale al benchmark \(26,52%\)/.test(txt($("#fc-k-fc-s"))) && /fc-g/.test($("#fc-k-fc-c").className), "nell'editor: «uguale al benchmark (26,52%)», verde");
  scrivi($("#fc-prezzo"), "6,50");
  ok(/^\d+,\d\d punti sopra il benchmark \(26,52%\): per tornarci/.test(txt($("#fc-k-fc-s"))) && /fc-a/.test($("#fc-k-fc-c").className),
    "prezzo più basso: «X,XX punti sopra il benchmark», rosso, col prezzo per tornarci");
  scrivi($("#fc-prezzo"), "8");
  ok(/^\d+,\d\d punti sotto il benchmark \(26,52%\)/.test(txt($("#fc-k-fc-s"))) && /fc-g/.test($("#fc-k-fc-c").className),
    "prezzo più alto: «X,XX punti sotto il benchmark», verde");
  scrivi($("#fc-prezzo"), "7");
  await attendi(1000);
  fc("indietro").click();
  await attendi(30);
  ok(/PIZZE/.test(txt($$("#fc-lista tr.fc-grp")[0])) && /Senza gruppo/.test(txt($$("#fc-lista tr.fc-grp")[1])), "gruppi A→Z, «Senza gruppo» in fondo");

  /* ---- ordinamento per ogni colonna ---- */
  const ordine = () => $$("#fc-lista tr.fc-apri").map(t => txt(t.querySelector("td b")));
  for (const [k, lab] of [["nome", "Categoria"], ["costo", "Costo ricetta"], ["prezzo", "Prezzo vendita"], ["molt", "Moltiplicatore"], ["fc", "Food cost %"]]) {
    const b = $("[data-fc='ordina'][data-k='" + k + "']");
    ok(b && txt(b).indexOf(lab) === 0, "«" + lab + "» si ordina col clic");
  }
  /* metto le due nello stesso gruppo per vederle ordinate fra loro */
  for (const d of (await DB.chiama("POST", "/api/foodcost", { azione: "gruppo", da: "", a: "PIZZE" })).json.distinte)
    Object.assign(F.stato().srv.lista.find(x => x.id === d.id), d);
  w.MEDUZA_RENDER();
  await attendi(30);
  $("[data-fc='ordina'][data-k='nome']").click();
  ok(ordine().join("|") === "MARGHERITA|Pizza margherita" && $("th[aria-sort]") && $("th[aria-sort]").getAttribute("aria-sort") === "ascending",
    "Categoria: A→Z al primo clic");
  $("[data-fc='ordina'][data-k='nome']").click();
  ok(ordine().join("|") === "Pizza margherita|MARGHERITA" && $("th[aria-sort]").getAttribute("aria-sort") === "descending", "...Z→A al secondo");
  $("[data-fc='ordina'][data-k='costo']").click();
  const costi = F.stato().srv.lista.filter(d => /argherita/i.test(d.nome)).map(d => [d.nome, F.calcola(d).unita]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
  ok(ordine().join("|") === costi.join("|"), "Costo ricetta: dal più alto al primo clic");
  $("[data-fc='ordina'][data-k='costo']").click();
  ok(ordine().join("|") === costi.slice().reverse().join("|"), "...dal più basso al secondo");
  ok(JSON.parse(w.localStorage.getItem("meduza.foodcost.ordine")).k === "costo", "l'ordine lo ricorda il browser");
  cambia($("#fc-ord-m"), "fc:-1");
  ok($("[data-fc='ordina'][data-k='fc']").classList.contains("on"), "sul telefono l'ordine si sceglie dalla tendina, con lo stesso effetto");

  /* ---- nome ed emoji del gruppo ---- */
  $("#fc-lista tr.fc-grp [data-fc='rinomina-gruppo']").click();
  ok(!!$("#fc-rin-n") && $("#fc-rin-n").value === "PIZZE" && D.activeElement === $("#fc-rin-n"), "la matita apre nome ed emoji del gruppo, col cursore sul nome");
  /* (il selettore di jsdom non regge le emoji dentro un attributo: si cerca dal dataset) */
  $$("[data-fc='emoji']").find(b => b.dataset.e === "🍕").click();
  ok($$("[data-fc='emoji']").find(b => b.dataset.e === "🍕").classList.contains("on") && txt($(".fc-rin-e")) === "🍕", "scelta l'emoji, si vede accanto al nome");
  scrivi($("#fc-rin-n"), "Pizze");
  tasto($("#fc-rin-n"), "Enter");
  await attendi(80);
  ok(F.stato().srv.lista.filter(d => /argherita/i.test(d.nome)).every(d => d.sezione === "🍕 Pizze") && /🍕 Pizze/.test(txt($("#fc-lista tr.fc-grp")))
    && /Gruppo «🍕 Pizze» salvato/.test(txt($("#fc-root"))), "Invio: tutte le distinte del gruppo passano a «🍕 Pizze»");
  /* un foglio nuovo che dice «pizze» entra nello stesso gruppo, con l'emoji */
  fc("importa").click();
  scrivi($("#fc-imp-t"), TSV.replace("MARGHERITA", "MARINARA"));
  await attendi(300);
  scrivi($("#fc-imp-g"), "pizze");
  await attendi(300);
  ok(txt($("#fc-imp-g-0")) === "🍕 Pizze", "un gruppo scritto «pizze» si riconosce: «🍕 Pizze», non un gruppo gemello");
  fc("imp-vai").click();
  await attendi(80);
  ok(F.stato().srv.lista.find(d => d.nome === "MARINARA").sezione === "🍕 Pizze" && $$("#fc-lista tr.fc-grp").length === 1, "importata nel gruppo con l'emoji, un gruppo solo");
  ok(!/da rivedere/.test(txt($("#fc-root .grid"))), "nessuna scritta «da rivedere: ricetta o prezzo»");

  /* ---- D-186: ferme in alto restano SOLO la barra di ricerca e i nomi delle colonne; «Da completare» cliccabile ---- */
  const fisso = $("#fc-root .fc-fisso");
  ok(!!fisso && fisso.querySelector("#fc-q") && fisso.querySelector("[data-fc='nuova']") && fisso.querySelector("#fc-ord-m"),
    "D-186: la barra di ricerca (nuova, importa, cerca, ordina) sta nella sua striscia ferma");
  ok($$("#fc-root .grid .kpi").length === 5 && !fisso.querySelector(".kpi") && !fisso.querySelector(".grid") && !$("#fc-lista").querySelector("#fc-q"),
    "…i 5 riquadri NON sono nella striscia ferma (scorrono), e la barra non è ripetuta nell'elenco");
  const cssFc = fs.readFileSync(path.join(__dirname, "..", "src", "cruscotto.html"), "utf8");
  ok(/\.fc-fisso\{position:sticky;top:var\(--mdz-barra,0px\)/.test(cssFc), "…la barra è sticky sotto la barra del periodo, con il fondo pieno");
  ok(/#fc-root \.tw-ferma table\.rsp thead th\{top:calc\(var\(--th-top,0px\) \+ var\(--fc-barra-h,0px\)\)\}/.test(cssFc),
    "…e i nomi delle colonne si agganciano subito sotto la barra (--fc-barra-h)");
  /* una distinta con un ingrediente senza costo e uno senza grammi */
  const incompleto = (await DB.chiama("POST", "/api/foodcost", { azione: "salva", nome: "PIATTO INCOMPLETO", sezione: "Prova", prezzo: 10, iva: 10, resa: 1, resa_um: "PORZ",
    righe: [{ t: "man", nome: "Burrata", um: "KG", q: 100 }, { t: "man", nome: "Rucola", um: "KG", p: 9, u: "g" }, { t: "man", nome: "Olio", um: "KG", p: 8, q: 10, u: "g" }] })).json.distinta;
  const vuoto = (await DB.chiama("POST", "/api/foodcost", { azione: "salva", nome: "PIATTO VUOTO", sezione: "Prova", prezzo: 5, iva: 10, resa: 1, resa_um: "PORZ", righe: [] })).json.distinta;
  F.stato().srv.lista.push(incompleto, vuoto);
  w.MEDUZA_RENDER();
  await attendi(120);
  const dc = F.stato().srv.lista.filter(d => F.daCompletare({ d, c: F.calcola(d) }));
  const btnC = () => $("#fc-root .grid [data-fc='solo-completare']");
  ok(dc.length >= 2 && btnC() && btnC().tagName === "BUTTON" && txt(btnC()).indexOf("Da completare" + dc.length) === 0 && /clic per vedere dove/.test(txt(btnC())),
    "D-185: «Da completare» è un tasto col numero giusto (" + dc.length + ") e dice «clic per vedere dove» [" + txt(btnC()) + "]");
  const tuttePrima = $$("#fc-lista tr.fc-apri").length;
  btnC().click();
  await attendi(40);
  const righeC = $$("#fc-lista tr.fc-apri");
  ok(F.stato().solo === "completare" && righeC.length === dc.length && righeC.length < tuttePrima && /Solo le distinte da completare/.test(txt($("#fc-lista .fc-solo"))),
    "…un clic filtra l'elenco sulle sole " + dc.length + " distinte da completare (prima " + tuttePrima + "), e lo dice");
  const rInc = righeC.find(r => /PIATTO INCOMPLETO/.test(txt(r))), rVuo = righeC.find(r => /PIATTO VUOTO/.test(txt(r)));
  ok(rInc && /Burrata: manca il costo/.test(txt(rInc)) && /Rucola: manca la quantità/.test(txt(rInc)) && !/Olio/.test(txt(rInc.querySelector(".fc-probl"))),
    "…sotto ogni distinta, l'ingrediente e cosa manca: Burrata (manca il costo), Rucola (manca la quantità), Olio (a posto) non c'è (" + txt(rInc && rInc.querySelector(".fc-probl")) + ")");
  ok(rVuo && /nessun ingrediente/.test(txt(rVuo)), "…una distinta senza ingredienti lo dice");
  ok(btnC().getAttribute("aria-pressed") === "true" && /clic per tornare a tutte/.test(txt(btnC())), "…il riquadro resta acceso e propone di tornare a tutte");
  rInc.click();
  await attendi(40);
  ok(F.stato().vista === "distinta" && F.stato().ed && F.stato().ed.nome === "PIATTO INCOMPLETO", "un clic sulla distinta nell'elenco filtrato la apre");
  fc("indietro").click();
  await attendi(40);
  ok(F.stato().solo === "completare", "tornando all'elenco il filtro resta com'era");
  $("#fc-lista [data-fc='solo-completare']").click();
  await attendi(40);
  ok(F.stato().solo === null && $$("#fc-lista tr.fc-apri").length === tuttePrima + 2 - 0 || F.stato().solo === null, "«Mostra tutte» toglie il filtro");
  scrivi($("#fc-q"), "burrata");
  btnC().click();
  await attendi(40);
  ok($$("#fc-lista tr.fc-apri").length === 1 && /PIATTO INCOMPLETO/.test(txt($("#fc-lista"))), "il filtro e la ricerca lavorano insieme (burrata + da completare = 1)");
  btnC().click();
  scrivi($("#fc-q"), "");
  await attendi(40);
  /* le due distinte di prova escono: non devono sporcare i controlli che seguono (la ricerca «olio» le troverebbe) */
  await DB.chiama("DELETE", "/api/foodcost?id=" + incompleto.id);
  await DB.chiama("DELETE", "/api/foodcost?id=" + vuoto.id);
  F.stato().srv.lista = F.stato().srv.lista.filter(d => d.id !== incompleto.id && d.id !== vuoto.id);
  w.MEDUZA_RENDER();
  await attendi(40);

  /* ---- 🍕 di default, solo per «pizz…» (D-121) ---- */
  ok(F.gruppoCanonico("PIZZERIA") === "🍕 PIZZERIA" && F.gruppoCanonico("Le pizze bianche") === "🍕 Le pizze bianche"
    && F.gruppoCanonico("Antipasti") === "Antipasti" && F.gruppoCanonico("🍔 Pizze burger") === "🍔 Pizze burger"
    && F.gruppoCanonico("Spizzichi") === "Spizzichi", "🍕 a ogni gruppo nuovo con una parola «pizz…», a nessun altro; un'emoji scelta vince");

  /* ---- ricerca in tutti i gruppi o in uno solo, gruppi che si chiudono (D-121) ---- */
  const insalata = (await DB.chiama("POST", "/api/foodcost", { azione: "salva", nome: "Insalata di mare", sezione: "Insalate", prezzo: 12,
    righe: [{ t: "man", nome: "OLIO", um: "KG", p: 50, q: 10, u: "g" }] })).json.distinta;
  F.stato().srv.lista.push(insalata);
  w.MEDUZA_RENDER();
  await attendi(30);
  const nomi = () => $$("#fc-lista tr.fc-apri").map(t => txt(t.querySelector("td b")));
  ok($$("#fc-dove option").map(o => txt(o)).join("|") === "In tutti i gruppi|Solo in Insalate|Solo in 🍕 Pizze", "«Dove cercare»: tutti i gruppi, o uno solo");
  scrivi($("#fc-q"), "olio");
  ok(nomi().sort().join("|") === "Insalata di mare|MARGHERITA|MARINARA", "«olio» in tutti i gruppi: Insalata, Margherita, Marinara");
  cambia($("#fc-dove"), "g:insalate");
  ok(nomi().join("|") === "Insalata di mare" && $$("#fc-lista tr.fc-grp").length === 1, "...solo nelle Insalate: l'Insalata");
  /* 09/11 · i cinque riquadri seguono il gruppo che si guarda: «Distinte» conta quelle del gruppo, non tutto il menu */
  const kpiDistinte = () => txt($(".fc-k5 .card"));
  const kpiVal = () => txt($(".fc-k5 .card .val"));
  ok(/^Distinte · Insalate/.test(kpiDistinte()) && kpiVal() === "1" && /su 4 in tutto/.test(txt($(".fc-k5"))),
    "riquadri: con «Solo in Insalate» contano le distinte del gruppo (1 su 4), col suo nome");
  cambia($("#fc-dove"), "*");
  ok(!/Distinte ·/.test(kpiDistinte()) && kpiVal() === "4", "...e tornando a «In tutti i gruppi» contano tutte (4)");
  /* 09/11 · inserire e spostare le distinte fra i gruppi, dall'elenco */
  const idIns = insalata.id;
  $("[data-fc='sposta-apri'][data-id='" + idIns + "']").click();
  ok(!!$("#fc-sp-g") && !$("#fc-sp-n"), "📂 apre il form «Sposta in…» sotto la distinta, con i gruppi esistenti");
  cambia($("#fc-sp-g"), "g:pizze");
  $("[data-fc='sposta-salva']").click();
  await attendi(60);
  const gDi = id => F.stato().srv.lista.find(x => x.id === id).sezione;
  ok(/Pizze/.test(gDi(idIns)) && !$("#fc-sp-g") && /spostata in/.test(txt($("#fc-root"))), "spostata in un gruppo esistente: salvata, il form si chiude (" + gDi(idIns) + ")");
  ok(!$$("#fc-lista tr.fc-grp").some(t => /Insalate/.test(txt(t))), "...e il gruppo rimasto vuoto sparisce dall'elenco");
  $("[data-fc='sposta-apri'][data-id='" + idIns + "']").click();
  cambia($("#fc-sp-g"), "__nuovo__");
  ok(!!$("#fc-sp-n"), "«Nuovo gruppo…» mostra il campo per il nome");
  $("[data-fc='sposta-salva']").click();
  ok(/nome del nuovo gruppo/.test(txt($("#fc-root"))) && /Pizze/.test(gDi(idIns)), "senza nome non parte, e lo dice");
  scrivi($("#fc-sp-n"), "Insalate");
  $("[data-fc='sposta-salva']").click();
  await attendi(60);
  ok(gDi(idIns) === "Insalate" && $$("#fc-lista tr.fc-grp").some(t => /Insalate/.test(txt(t))), "in un gruppo nuovo: nasce col nome scritto");
  $("[data-fc='sposta-apri'][data-id='" + idIns + "']").click();
  $("[data-fc='sposta-annulla']").click();
  ok(!$("#fc-sp-g"), "«Annulla» chiude il form senza toccare niente");
  scrivi($("#fc-q"), "");
  const grPizze = () => [...D.querySelectorAll("#fc-lista tr.fc-grp")].find(t => /Pizze/.test(txt(t)));
  const grIns = () => [...D.querySelectorAll("#fc-lista tr.fc-grp")].find(t => /Insalate/.test(txt(t)));
  const righeDi = () => [...D.querySelectorAll("#fc-lista tr.fc-apri")].map(t => txt(t.querySelector("td b")));
  /* 12/11 · tutti i gruppi PARTONO chiusi; aprirne uno NON chiude gli altri; ricaricando la sezione tornano tutti chiusi (non si ricordano) */
  scrivi($("#fc-q"), "");
  F.stato().aperti.clear();                 // lo spostamento qui sopra aveva aperto il gruppo di arrivo (voluto: si vede dov'e' finita); riparto da zero
  w.MEDUZA_RENDER();
  await attendi(30);
  ok(grPizze().classList.contains("fc-chiuso") && grIns().classList.contains("fc-chiuso") && righeDi().length === 0,
    "12/11 · tornando nella sezione i gruppi sono tutti chiusi");
  grPizze().querySelector("[data-fc='gruppo-apri']").click();
  ok(!grPizze().classList.contains("fc-chiuso") && grPizze().querySelector("[aria-expanded='true']") && grIns().classList.contains("fc-chiuso") && righeDi().length === 3,
    "12/11 · si apre «Pizze»: le sue 3 distinte si vedono, «Insalate» resta com'era (righe: " + righeDi().join("|") + ")");
  grIns().querySelector("[data-fc='gruppo-apri']").click();
  ok(!grPizze().classList.contains("fc-chiuso") && !grIns().classList.contains("fc-chiuso") && righeDi().length === 4,
    "12/11 · si apre anche «Insalate»: «Pizze» NON si chiude (prima aprirne uno ne chiudeva un altro)");
  grPizze().querySelector("[data-fc='gruppo-apri']").click();
  ok(grPizze().classList.contains("fc-chiuso") && !grIns().classList.contains("fc-chiuso") && righeDi().join("|") === "Insalata di mare", "un clic sul gruppo aperto lo chiude, gli altri restano");
  ok(w.localStorage.getItem("meduza.foodcost.chiusi") === null, "12/11 · lo stato aperto/chiuso non si ricorda nel browser");
  F.stato().aperti.clear();               // il 'ricaricare' vero e' una nuova visita: lo stato dei gruppi aperti non sopravvive
  w.MEDUZA_RENDER();
  await attendi(30);
  ok(grPizze().classList.contains("fc-chiuso") && grIns().classList.contains("fc-chiuso"), "...tornando nella sezione sono di nuovo tutti chiusi (" + [...D.querySelectorAll("#fc-lista tr.fc-grp")].map(t => txt(t).slice(0,30) + ":" + t.className).join(" / ") + ")");
  scrivi($("#fc-q"), "marinara");
  ok(nomi().join("|") === "MARINARA" && /1 trovata su 3/.test(txt(grPizze())), "con una ricerca il gruppo chiuso si apre e dice quante ne ha trovate");
  scrivi($("#fc-q"), "");
  ok(grPizze().classList.contains("fc-chiuso"), "finita la ricerca torna chiuso");
  grPizze().querySelector("[data-fc='gruppo-apri']").click();
  ok(!grPizze().classList.contains("fc-chiuso") && nomi().length === 4, "un altro clic lo riapre");

  /* ---- il costo che manca, suggerito dal resto del gruppo (D-121) ---- */
  fc("nuova").click();
  scrivi($("#fc-nome"), "Capricciosa"); cambia($("#fc-nome"));
  scrivi($("#fc-sez"), "pizze"); cambia($("#fc-sez"));
  await attendi(40);
  for (const nome of ["olio", "olio extravergine", "rucola"]) { scrivi($("#fc-cerca"), nome); fc("a-mano").click(); await attendi(30); }
  ok(/manca il costo/.test(txt($("#fc-c-0"))) && /media del gruppo: 11,80 €\/kg/.test(txt($("#fc-c-0"))) && /OLIO · 2 distinte/.test(txt($("#fc-c-0"))),
    "olio senza costo: suggerita la media dell'OLIO nel resto del gruppo (11,80 €/kg su 2 distinte), non quella delle Insalate (50 €/kg)");
  ok(/simili: OLIO/.test(txt($("#fc-c-1"))) && /11,80/.test(txt($("#fc-c-1"))), "«olio extravergine»: nessuno con quel nome, si usano i simili (OLIO)");
  ok(/manca il costo/.test(txt($("#fc-c-2"))) && !/media/.test(txt($("#fc-c-2"))), "rucola: nessuno nel gruppo, nessun suggerimento");
  ok(F.stato().ed.righe.every(r => !r.p) && post()[post().length - 1].corpo.righe.every(r => r.p === undefined)
    && post()[post().length - 1].corpo.sezione === "🍕 Pizze", "di default il costo resta vuoto (anche nel salvato), e «pizze» entra in «🍕 Pizze»");
  $("#fc-c-0 [data-fc='usa-media']").click();
  await attendi(40);
  ok(F.stato().ed.righe[0].p === "11,8" && $("[data-fc-in='p'][data-r='0']").value === "11,8" && /manca la quantità/.test(txt($("#fc-c-0")))
    && post()[post().length - 1].corpo.righe[0].p === 11.8, "«usa»: il costo diventa 11,80 €/kg, nel campo e nel salvato (ora manca solo la quantità)");
  fc("elimina").click();
  await attendi(60);
  await DB.chiama("DELETE", "/api/foodcost?id=" + insalata.id);
  F.stato().srv.lista = F.stato().srv.lista.filter(d => d.id !== insalata.id);
  w.MEDUZA_RENDER();
  await attendi(30);
  fc("importa").click();
  scrivi($("#fc-imp-t"), TSV);
  await attendi(300);
  /* D-125: di base si aggiunge; col nome gia' usato l'avviso, e si sceglie */
  ok($("#fc-imp input[data-imp='0']").checked && /1 ricetta ha un nome già usato/.test(txt($("#fc-imp")))
    && /c'è già una distinta «MARGHERITA»: cosa faccio\?/.test(txt($("#fc-imp"))) && fc("imp-vai").disabled
    && /Scegli per 1 ricetta col nome già usato/.test(txt(fc("imp-vai"))),
    "riincollata: spuntata (si aggiunge), ma col nome già usato l'avviso e «Importa» aspetta la scelta");
  ok($$("#fc-imp [data-scelta='0']").map(r => r.value).join() === "sostituisci,rinomina,salta"
    && /Aggiungi come «MARGHERITA \(2\)»/.test(txt($("#fc-imp"))), "tre strade: sostituisci, aggiungi come «MARGHERITA (2)», non importarla");
  fc("imp-chiudi").click();

  /* ---- la riga a mano si collega alla fattura ---- */
  $$("#fc-lista tr.fc-apri").find(t => /MARGHERITA/.test(txt(t))).click();
  await attendi(30);
  ok(txt($("#fc-k-costo")) === M.eur(TOT_M, 2) && txt($("#fc-k-fc")) === "26,52%" && txt($("#fc-k-molt")) === "4,15" && txt($("#fc-k-netto")) === "6,36 €",
    "la Margherita del foglio, aperta: costo ricetta 1,69 €, netto 6,36 €, moltiplicatore 4,15, food cost 26,52%");
  const sug = $("#fc-s-2");
  ok(sug && /nelle fatture/.test(txt(sug)) && /MOZZARELLA/.test(txt(sug)), "sotto MOZZARELLA (a mano) il prodotto comprato che le somiglia, col suo prezzo");
  sug.querySelector("[data-fc='usa']").click();
  await attendi(40);
  const rgM = F.stato().ed.righe[2];
  ok(rgM.t === "acq" && rgM.nome === "MOZZARELLA" && rgM.q === "100" && rgM.scarto === "10" && rgM.u === "g",
    "«usa questo prezzo»: la riga segue la fattura, stessi 100 g e stesso scarto, il nome del foglio resta");

  /* D-210 · la barra del periodo torna nell'elenco e nelle altre schede */
  fc("indietro").click();
  await attendi(30);
  ok(D.getElementById("perbox").style.display !== "none", "tornati all'elenco delle distinte la barra del periodo e' di nuovo accesa (serve ai rincari)");
  $$("#fc-lista tr.fc-apri").find(t => /MARGHERITA/.test(txt(t))).click();
  await attendi(30);
  ok(D.getElementById("perbox").style.display === "none", "riaperta una distinta e' spenta");
  D.querySelector("#nav button[data-t='cockpit']").click();
  await attendi(30);
  ok(D.getElementById("perbox").style.display !== "none", "in un'altra scheda la barra del periodo c'e' sempre");
  D.querySelector("#nav button[data-t='foodcost']").click();
  await attendi(60);
  if (!$("#fc-nome")) { $$("#fc-lista tr.fc-apri").find(t => /MARGHERITA/.test(txt(t))).click(); await attendi(30); }

  /* ---- D-210 · il nome si cambia anche su una riga gia' collegata (importata da Excel): i riferimenti compaiono man mano che scrivo ---- */
  const rgC = F.stato().ed.righe[2];
  const inN = $("[data-fc-in='nome'][data-r='2']");
  ok(rgC.t === "acq" && inN && inN.value === "MOZZARELLA", "una riga gia' collegata alla fattura ha il nome modificabile (" + (inN && inN.value) + ")");
  ok(!/ultima fattura|modificata a mano/.test(txt($(".fc-riga[data-r='2']"))) && !$(".fc-riga[data-r='2'] .pk-kg"),
    "…e nella riga non c'e' piu' «ultima fattura» ne' l'etichetta dell'unita' modificata a mano");
  ok(txt($(".fc-riga[data-r='2'] .fc-c-nome .fc-sub")) === rgC.desc + " · " + rgC.forn, "…ne' la categoria del prodotto: solo descrizione in fattura e fornitore (" + txt($(".fc-riga[data-r='2'] .fc-c-nome .fc-sub")) + ")");
  scrivi(inN, "mozz");
  await attendi(200);
  const sgC = $("#fc-s-2");
  ok(sgC && /nelle fatture/.test(txt(sgC)) && sgC.querySelectorAll("[data-fc='usa']").length >= 1, "scrivendo «mozz» compaiono i prodotti delle fatture (" + (sgC && sgC.querySelectorAll("[data-fc='usa']").length) + ")");
  scrivi(inN, "m");
  await attendi(200);
  ok(!$("#fc-s-2").textContent.trim(), "con una lettera sola non propone niente");
  scrivi(inN, "MOZZARELLA");
  await attendi(200);
  ok(![...$("#fc-s-2").querySelectorAll("[data-k]")].some(b => b.dataset.k === rgC.forn + "|" + rgC.desc), "il prodotto gia' collegato non si propone a se stesso");
  F.stato().ed.righe[2].nome = "MOZZARELLA";

  /* ---- la distinta come ingrediente, e il giro escluso ---- */
  fc("indietro").click();
  fc("nuova").click();
  scrivi($("#fc-nome"), "IMPASTO"); cambia($("#fc-nome"));
  cambia($("#fc-resa-um"), "KG");
  scrivi($("#fc-cerca"), "farina 00"); tasto($("#fc-cerca"), "Enter");
  await attendi(40);
  scrivi($("[data-fc-in='q'][data-r='0']"), "0,6");
  await attendi(1000);
  const impasto = F.stato().srv.lista.find(d => d.nome === "IMPASTO");
  ok(impasto && impasto.resa_um === "KG" && impasto.righe[0].q === 0.6, "IMPASTO: ricetta per 1 kg, farina 0,6 kg, salvata");
  fc("indietro").click();
  $$("#fc-lista tr.fc-apri").find(t => /MARGHERITA/.test(txt(t))).click();
  await attendi(30);
  const sugI = $("#fc-s-0");
  ok(sugI && /c'è la distinta IMPASTO/.test(txt(sugI)), "sotto IMPASTO (a mano) si propone la distinta IMPASTO");
  sugI.querySelector("[data-fc='usa-dis']").click();
  await attendi(40);
  const cI = F.calcola(impasto).unita;
  ok(F.stato().ed.righe[0].t === "dis" && vicino(F.calcola(F.stato().ed).righe[0].costo, cI * 0.03, 1e-9), "l'impasto entra al suo costo al kg × 30 g");
  fc("indietro").click();
  $$("#fc-lista tr.fc-apri").find(t => /IMPASTO/.test(txt(t))).click();
  await attendi(30);
  scrivi($("#fc-cerca"), "margh");
  $("#fc-cerca").dispatchEvent(new w.FocusEvent("focusin", { bubbles: true }));
  const propDis = $$("#fc-sug .fc-opt b").map(b => txt(b));
  ok(propDis.indexOf("Pizza margherita") >= 0 && propDis.indexOf("MARGHERITA") < 0,
    "nell'IMPASTO si propone «Pizza margherita» ma non la MARGHERITA che lo contiene (niente giri)");
  ok(/per porzioni: la quantità si conta in porzioni/.test(txt($("#fc-sug"))), "...e si dice che, essendo per porzioni, la quantità si conta in porzioni");
  scrivi($("#fc-cerca"), "");
  fc("indietro").click();

  /* ---- una distinta salvata con D-118 (kg, ml) o D-119 (tutto in grammi) si riapre nell'unita' del prezzo, con lo stesso costo ---- */
  const vecchia = (await DB.chiama("POST", "/api/foodcost", { azione: "salva", nome: "Vecchia", prezzo: 5, righe: [
    { t: "man", nome: "Sale", um: "KG", p: 0.5, q: 0.01, u: "kg" }, { t: "man", nome: "Olio", um: "LT", p: 10, q: 5, u: "ml" },
    { t: "man", nome: "Uovo", um: "PZ", p: 0.3, q: 1, u: "pz" }] })).json.distinta;
  F.stato().srv.lista.push(vecchia);
  w.MEDUZA_RENDER();
  $$("#fc-lista tr.fc-apri").find(t => /Vecchia/.test(txt(t))).click();
  await attendi(30);
  ok(F.stato().ed.righe[0].u === "kg" && F.stato().ed.righe[1].u === "ml" && $("[data-fc-in='q'][data-r='0']").value === "0,01",
    "una distinta salvata in kg e ml si riapre com'è, nell'unità valida per il prezzo: il sale al kg in 0,01 kg, l'olio al litro in 5 ml");
  const cVec = F.calcola(F.stato().ed).righe;
  ok(vicino(cVec[0].costo, 0.5 * 10 / 1000, 1e-12) && vicino(cVec[1].costo, 10 * 5 / 1000, 1e-12), "…e il costo non cambia (0,005 € e 0,05 €)");
  ok(F.stato().ed.righe[2].u === "pz" && cVec[2].costo != null && vicino(cVec[2].costo, 0.3, 1e-12), "l'uovo a pezzi: 1 pz × 0,30 € = 0,30 €, ora si calcola");
  fc("elimina").click();
  await attendi(60);

  /* ---- server giu': la bozza sopravvive, anche al ricarico ---- */
  $$("#fc-lista tr.fc-apri").find(t => /Pizza margherita/.test(txt(t))).click();
  await attendi(30);
  RETE.giu = true;
  scrivi($("#fc-prezzo"), "8");
  await attendi(1000);
  ok(/✗ Non salvata/.test(txt($("#fc-stato"))) && !!fc("riprova"), "server giu': «✗ Non salvata» col motivo e «Riprova»");
  const bozza = w.localStorage.getItem("meduza.foodcost.bozza");
  ok(bozza && JSON.parse(bozza).ed.prezzo === "8", "...e la distinta resta nel browser");
  RETE.giu = false;
  const Y = await carico(apriDom(DB, { bozza }));
  Y.w.document.querySelector("#nav button[data-t='foodcost']").click();
  await attendi(80);
  const dY = (await DB.chiama("GET", "/api/foodcost")).json.distinte.find(d => d.nome === "Pizza margherita");
  ok(Y.w.document.querySelector("#fc-prezzo") && Y.w.document.querySelector("#fc-prezzo").value === "8" && dY.prezzo === 8
    && /✓ Salvata/.test(txt(Y.w.document.querySelector("#fc-stato"))), "ricaricata la pagina: la bozza si riapre e si salva appena il server risponde");

  /* ---- salvata nel frattempo da un altro dispositivo ---- */
  fc("riprova").click();
  await attendi(40);
  await DB.chiama("POST", "/api/foodcost", { azione: "salva", id: dY.id, versione: dY.versione, nome: "Pizza margherita", prezzo: 9, righe: dY.righe });
  scrivi($("#fc-prezzo"), "8,5");
  await attendi(1000);
  ok(/l'ha salvata/.test(txt($("#fc-stato"))) && !!fc("rileggi"), "un altro dispositivo l'ha salvata: lo si dice, con «Prendi la versione salvata»");
  fc("rileggi").click();
  await attendi(60);
  ok($("#fc-prezzo").value === "9" && /✓ Salvata/.test(txt($("#fc-stato"))), "...e la si prende (prezzo 9)");

  /* ---- elimina ---- */
  fc("elimina").click();
  await attendi(60);
  ok(!F.stato().srv.lista.some(d => d.nome === "Pizza margherita") && /eliminata/.test(txt($("#fc-root"))) && !!$("#fc-lista"), "«Elimina distinta»: tolta, si torna all'elenco e lo si dice");
  $$("#fc-lista tr.fc-apri").find(t => /IMPASTO/.test(txt(t))).click();
  await attendi(30);
  fc("elimina").click();
  await attendi(60);
  ok(/è un ingrediente di: MARGHERITA/.test(txt($("#fc-stato"))), "l'IMPASTO usato nella MARGHERITA non si elimina, e si dice perché");
  fc("indietro").click();

  /* ---- il cestino del gruppo ---- */
  for (const nome of ["Spritz", "Negroni"])
    F.stato().srv.lista.push((await DB.chiama("POST", "/api/foodcost", { azione: "salva", nome, sezione: "🍹 Bar", prezzo: 8,
      righe: [{ t: "man", nome: "Bitter", um: "LT", p: 15, q: 40, u: "g" }] })).json.distinta);
  w.MEDUZA_RENDER();
  await attendi(30);
  const grBar = $$("#fc-lista tr.fc-grp").find(t => /🍹 Bar/.test(txt(t)));
  ok(grBar && /2 distinte/.test(txt(grBar)) && grBar.querySelector("[data-fc='elimina-gruppo'] svg"), "il gruppo «🍹 Bar» ha il suo cestino");
  /* l'IMPASTO (senza gruppo) e' un ingrediente della MARGHERITA (🍕 Pizze): il suo gruppo non si cancella */
  $$("#fc-lista tr.fc-grp").find(t => /Senza gruppo/.test(txt(t))).querySelector("[data-fc='elimina-gruppo']").click();
  await attendi(60);
  ok(/non eliminato: alcune distinte del gruppo sono ingredienti di: MARGHERITA/.test(txt($("#fc-root")))
    && F.stato().srv.lista.some(d => d.nome === "IMPASTO"), "un gruppo con un ingrediente usato fuori non si cancella, e si dice da chi");
  $$("#fc-lista tr.fc-grp").find(t => /🍹 Bar/.test(txt(t))).querySelector("[data-fc='elimina-gruppo']").click();
  await attendi(60);
  const dopo = (await DB.chiama("GET", "/api/foodcost")).json.distinte;
  ok(!dopo.some(d => /Bar/.test(d.sezione || "")) && !F.stato().srv.lista.some(d => d.nome === "Spritz")
    && /Gruppo «🍹 Bar» eliminato: 2 distinte/.test(txt($("#fc-root"))) && !$$("#fc-lista tr.fc-grp").some(t => /Bar/.test(txt(t))),
    "cestino: il gruppo e le sue 2 distinte se ne vanno, e lo si dice");

  /* ---- 12/11 · Crea ▸ Distinta | Gruppo, flag «lista», benchmark per gruppo, scarto uguale ovunque ---- */
  if (!$("#fc-lista")) { w.MEDUZA_RENDER(); await attendi(30); }
  const menuCrea = $("#fc-crea");
  ok(!!menuCrea && /Crea/.test(txt(menuCrea.querySelector("summary"))) && !$("[data-fc='nuova'][class*='fc-pri']"), "12/11 · un solo pulsante «+ Crea» al posto di «+ Nuova distinta»");
  ok([...menuCrea.querySelectorAll("[role='menuitem']")].map(b => txt(b.querySelector("b"))).join("|") === "Distinta|Gruppo", "12/11 · «Crea» offre due voci: Distinta e Gruppo");
  menuCrea.open = true;
  menuCrea.querySelector("[data-fc='gruppo-nuovo']").click();
  ok(!menuCrea.open && !!$("#fc-gn-n") && D.activeElement === $("#fc-gn-n"), "12/11 · «Gruppo»: il menu si chiude e compare il campo del nome, col cursore dentro");
  scrivi($("#fc-gn-n"), "  ");
  $("[data-fc='gn-salva']").click();
  ok(/scrivi il nome del gruppo/.test(txt($("#fc-root"))) && !F.stato().srv.vuoti.length, "12/11 · senza nome non parte, e lo dice");
  scrivi($("#fc-gn-n"), "Pizze");
  $("[data-fc='gn-salva']").click();
  ok(/c’è già/.test(txt($("#fc-root"))), "12/11 · un nome gia' usato (Pizze) lo dice, senza aprire un gruppo gemello");
  scrivi($("#fc-gn-n"), "Dessert");
  tasto($("#fc-gn-n"), "Enter");
  await attendi(80);
  ok(!$("#fc-gn-n") && F.stato().srv.vuoti.some(g => g.chiave === "dessert") && /Gruppo «Dessert» creato/.test(txt($("#fc-root"))), "12/11 · Invio crea il gruppo «Dessert», salvato sul server, e lo dice");
  const grDessert = () => [...D.querySelectorAll("#fc-lista tr.fc-grp")].find(t => /Dessert/.test(txt(t)));
  ok(!!grDessert() && /nessuna distinta ancora/.test(txt(grDessert())), "12/11 · il gruppo vuoto compare nell'elenco, con «nessuna distinta ancora»");
  ok($$("#fc-dove option").some(o => /Dessert/.test(txt(o))), "12/11 · ...e si puo' scegliere in «Dove cercare» e fra i gruppi dove spostare una distinta");
  /* nel nuovo gruppo si crea una distinta con «Crea ▸ Distinta» mentre si guarda quel gruppo */
  cambia($("#fc-dove"), "g:dessert");
  ok(F.stato().dove === "dessert", "(prova) «Solo in Dessert» scelto: dove = " + F.stato().dove + "; select = " + JSON.stringify($("#fc-dove").value) + "; opzioni: " + $$("#fc-dove option").map(o => JSON.stringify(o.value)).join(","));
  fc("nuova").click();
  ok(F.stato().ed && F.stato().ed.sezione === "Dessert", "12/11 · «Distinta» creata mentre si guarda «Dessert»: nasce gia' nel gruppo (" + (F.stato().ed && JSON.stringify(F.stato().ed.sezione)) + ")");
  fc("indietro").click();
  await attendi(40);
  cambia($("#fc-dove"), "*");
  /* 16/11 · il flag «lista» sceglie quali gruppi contano nei riquadri in alto; la riga «Food cost medio dei gruppi in lista» non c'è più */
  ok(D.querySelectorAll(".fc-lista-c input[data-fc-lista]").length >= 2 && !$("#fc-media-lista") && !/medio dei gruppi in lista/.test(txt($("#fc-root"))),
    "16/11 · ogni gruppo ha il flag «lista»; la riga «Food cost medio dei gruppi in lista» non c'è più");
  const flag = k => $("input[data-fc-lista='" + k + "']");
  const card = i => txt($$("#fc-kpi .fc-k5 .card")[i]);
  ok(!/riquadri contano solo/.test(txt($("#fc-kpi"))) && /^Distinte/.test(card(0)) && !/Distinte ·/.test(card(0)), "senza flag i riquadri in alto contano tutto il menu");
  flag("pizze").checked = true; flag("pizze").dispatchEvent(new w.Event("change", { bubbles: true }));
  const dPizze = F.stato().srv.lista.filter(d => /Pizze/.test(d.sezione || "") && !d.archiviata);
  const mPizze = F.mediaMenu(dPizze);
  ok(/riquadri contano solo i gruppi spuntati/.test(txt($("#fc-kpi"))) && /^Distinte · .*Pizze/.test(card(0)) && mPizze.valore != null && card(1).indexOf(M.pct(mPizze.valore, 2)) >= 0,
    "16/11 · spuntando «Pizze» i riquadri in alto contano solo le Pizze: food cost medio " + M.pct(mPizze.valore, 2) + ", col nome del gruppo (" + card(0) + ")");
  ok(JSON.parse(w.localStorage.getItem("meduza.foodcost.lista")).indexOf("pizze") >= 0, "12/11 · la scelta dei gruppi in lista la ricorda il browser");
  const valMedio = () => txt($$("#fc-kpi .fc-k5 .card")[1].querySelector(".val"));
  const antes = valMedio();
  flag("dessert").checked = true; flag("dessert").dispatchEvent(new w.Event("change", { bubbles: true }));
  ok(valMedio() === antes && /Dessert/.test(txt($("#fc-kpi"))), "16/11 · un secondo gruppo (vuoto) spuntato: la media non cambia, e il suo nome compare nei riquadri");
  $("#fc-kpi [data-fc='lista-svuota']").click();
  ok(!/riquadri contano solo/.test(txt($("#fc-kpi"))) && !flag("pizze").checked, "16/11 · «mostra tutti» toglie i flag: i riquadri tornano su tutto il menu");
  /* benchmark per gruppo, dalla riga del gruppo */
  const bgDi = k => [...D.querySelectorAll("#fc-lista tr.fc-grp")].find(t => t.querySelector("[data-fc='gruppo-apri'][data-k='" + k + "']"));
  ok(/Benchmark.*scegli/.test(txt(bgDi("pizze").querySelector(".fc-bg"))), "12/11 · nella riga del gruppo c'e' il suo benchmark, da scegliere");
  bgDi("pizze").querySelector("[data-fc='bg-apri']").click();
  ok(!!$("#fc-bg-in") && D.activeElement === $("#fc-bg-in"), "12/11 · «scegli» apre il campo del benchmark del gruppo, col cursore dentro");
  scrivi($("#fc-bg-in"), "abc");
  $("[data-fc='bg-salva']").click();
  ok(/food cost fra 0 e 100/.test(txt($("#fc-root"))), "12/11 · un valore non valido lo dice");
  scrivi($("#fc-bg-in"), "27,5");
  tasto($("#fc-bg-in"), "Enter");
  await attendi(80);
  ok(F.stato().srv.benchG.pizze && F.stato().srv.benchG.pizze.fc === 27.5 && /27,50%/.test(txt(bgDi("pizze").querySelector(".fc-bg"))), "12/11 · Invio salva il benchmark delle Pizze: 27,50%, sul server");
  const post0 = post().filter(x => x.corpo && x.corpo.azione === "benchmark").pop();
  ok(post0 && post0.corpo.gruppo === "pizze" && post0.corpo.fc === 27.5, "12/11 · la richiesta porta il gruppo e il valore");
  const dCol = F.stato().srv.lista.find(d => /Pizze/.test(d.sezione || "") && !d.archiviata && F.calcola(d).fc != null);
  const pillP = dCol && $$("#fc-lista tr.fc-apri").find(t => t.dataset.id === String(dCol.id));
  const fcPm = dCol ? F.calcola(dCol).fc : null;
  ok(!!pillP && pillP.querySelector(".pill:last-child").className.indexOf(fcPm > 27.5 ? "a" : "g") >= 0, "12/11 · le distinte del gruppo si colorano col benchmark del GRUPPO (" + (dCol && dCol.nome) + ": " + M.pct(fcPm, 2) + " contro 27,50%)");
  bgDi("pizze").querySelector("[data-fc='bg-apri']").click();
  $("[data-fc='bg-togli']").click();
  await attendi(80);
  ok(!F.stato().srv.benchG.pizze && /Benchmark.*scegli/.test(txt(bgDi("pizze").querySelector(".fc-bg"))), "12/11 · «Togli»: il gruppo torna a usare il benchmark del menu");
  /* il gruppo vuoto si elimina */
  grDessert().querySelector("[data-fc='elimina-gruppo']").click();
  await attendi(80);
  ok(!grDessert() && !F.stato().srv.vuoti.some(g => g.chiave === "dessert"), "12/11 · il gruppo vuoto si elimina (anche dal server)");

  /* lo SCARTO e' del prodotto: la stessa % su ogni distinta che lo usa */
  const mozzS = F.stato().srv.lista.flatMap(d => d.righe).find(r => r.t === "acq" && /MOZZARELLA/.test(r.desc));
  if (mozzS) {
    M.scartoScritto([mozzS.desc, mozzS.forn, 15]);
    const altre = F.stato().srv.lista.filter(d => d.righe.some(r => r.t === "acq" && r.desc === mozzS.desc && r.forn === mozzS.forn));
    ok(altre.length >= 1 && altre.every(d => F.calcola(d).righe.filter((x, i) => d.righe[i].desc === mozzS.desc).every(x => x.lordo == null || vicino(x.lordo / x.netto, 1.15, 1e-9))),
      "12/11 · scarto del prodotto a 15%: OGNI distinta che lo usa lo applica (lordo = netto × 1,15), anche dove la riga ne aveva un altro (" + altre.length + " distinte)");
    M.scartoScritto([mozzS.desc, mozzS.forn, null]);
  } else ok(true, "(nessuna mozzarella comprata nelle distinte di prova)");

  /* ---- l'archivio: disattivare senza eliminare (D-125) ---- */
  const prima = F.mediaMenu();
  $$("#fc-lista tr.fc-apri").find(t => /MARINARA/.test(txt(t))).click();
  await attendi(30);
  fc("archivia").click();
  await attendi(80);
  const mar = F.stato().srv.lista.find(d => d.nome === "MARINARA");
  ok(mar && mar.archiviata && !$$("#fc-lista tr.fc-apri").some(t => /MARINARA/.test(txt(t))) && /è in archivio: la ritrovi in fondo/.test(txt($("#fc-root"))),
    "«Disattiva»: la MARINARA esce dall'elenco (non è cancellata) e si dice dove ritrovarla");
  ok(/Archivio/.test(txt($("#fc-archivio"))) && /1 distinta disattivata/.test(txt($("#fc-archivio"))) && /MARINARA/.test(txt($("#fc-archivio"))),
    "in fondo, «Archivio · 1 distinta disattivata» con la MARINARA");
  ok(F.mediaMenu().n === prima.n - 1, "in archivio non conta nel food cost medio (" + prima.n + " → " + F.mediaMenu().n + " piatti)");
  ok((await DB.chiama("GET", "/api/foodcost")).json.distinte.find(d => d.nome === "MARINARA").archiviata, "sul server è in archivio, non cancellata");
  /* un foglio con lo stesso nome: c'e' gia', in archivio */
  fc("importa").click();
  scrivi($("#fc-imp-t"), TSV.replace("MARGHERITA", "MARINARA") + "\n\n" + TSV.replace("MARGHERITA", "NAPOLI") + "\n\n" + TSV.replace("MARGHERITA", "NAPOLI"));
  await attendi(300);
  ok(/c'è già una distinta «MARINARA», in archivio/.test(txt($("#fc-imp"))) && /torna attiva/.test(txt($("#fc-imp")))
    && /il nome torna due volte nel file/.test(txt($("#fc-imp"))) && /2 ricette hanno un nome già usato/.test(txt($("#fc-imp"))),
    "anche un nome in archivio è un nome già usato; e due NAPOLI nel file: avviso su entrambe le ripetute");
  ok($$("#fc-imp [data-scelta='2']").map(r => r.value).join() === "rinomina,salta", "la NAPOLI ripetuta: aggiungerla con un altro nome o no (non c'è niente da sostituire)");
  const sc = (i, v) => { const r = $$("#fc-imp [data-scelta='" + i + "']").find(x => x.value === v); r.checked = true; r.dispatchEvent(new w.Event("change", { bubbles: true })); };
  sc(0, "sostituisci");
  ok(fc("imp-vai").disabled, "una scelta su due: «Importa» aspetta ancora");
  sc(2, "rinomina");
  ok(!fc("imp-vai").disabled && /Importa 3 distinte/.test(txt(fc("imp-vai"))), "scelte tutte: «Importa 3 distinte»");
  fc("imp-vai").click();
  await attendi(150);
  const L = F.stato().srv.lista;
  ok(L.find(d => d.nome === "MARINARA" && d.id === mar.id && !d.archiviata) && L.some(d => d.nome === "NAPOLI") && L.some(d => d.nome === "NAPOLI (2)")
    && /Importate 3 distinte \(1 sostituite, 1 con un nome nuovo\)/.test(txt($("#fc-root"))),
    "la MARINARA sostituita (stessa distinta) torna attiva; NAPOLI e «NAPOLI (2)»; il messaggio dice com'è andata");
  /* lasciare fuori */
  fc("importa").click();
  scrivi($("#fc-imp-t"), TSV.replace("MARGHERITA", "NAPOLI"));
  await attendi(300);
  sc(0, "salta");
  fc("imp-vai").click();
  await attendi(80);
  ok(F.stato().srv.lista.filter(d => /^NAPOLI/.test(d.nome)).length === 2 && /Importate 0 distinte \(1 lasciate fuori\)/.test(txt($("#fc-root"))),
    "«Non importarla»: niente di nuovo, e lo si dice");
  /* riattivare dall'archivio, e il cestino del gruppo che lascia l'archivio */
  $$("#fc-lista tr.fc-apri").find(t => /NAPOLI \(2\)/.test(txt(t))).click();
  await attendi(30);
  fc("archivia").click();
  await attendi(80);
  $("#fc-archivio details").open = true;
  $("#fc-archivio [data-fc='riattiva-id']").click();
  await attendi(80);
  ok(!F.stato().srv.lista.find(d => d.nome === "NAPOLI (2)").archiviata && $$("#fc-lista tr.fc-apri").some(t => /NAPOLI \(2\)/.test(txt(t)))
    && /di nuovo attiva/.test(txt($("#fc-root"))) && !txt($("#fc-archivio")), "«Riattiva» dall'archivio: torna nell'elenco, l'archivio vuoto sparisce");

  /* ---- tabella assente ---- */
  await DB.pg.exec("DROP TABLE distinta");
  const Z = await carico(apriDom(DB));
  Z.w.document.querySelector("#nav button[data-t='foodcost']").click();
  await attendi(60);
  const zt = txt(Z.w.document.querySelector("#fc-root"));
  ok(/Il salvataggio delle distinte si attiva/.test(zt) && !!Z.w.document.querySelector("[data-fc='nuova']"), "tabella assente: si dice, e si puo' calcolare lo stesso");
  Z.w.document.querySelector("[data-fc='nuova']").click();
  const zn = Z.w.document.querySelector("#fc-nome");
  zn.value = "Prova"; zn.dispatchEvent(new Z.w.Event("change", { bubbles: true }));
  await attendi(40);
  ok(/il database va aggiornato/.test(txt(Z.w.document.querySelector("#fc-stato"))) && !Z.RETE.viste.some(v => v.m === "POST"),
    "...e senza tabella non si prova nemmeno a salvare: la distinta resta nel browser (" + txt(Z.w.document.querySelector("#fc-stato")) + " · POST " + Z.RETE.viste.filter(v => v.m === "POST").length + ")");
  await DB.pg.exec(DB.schema);

  /* ---- permesso ---- */
  const P = await carico(apriDom(DB, { sessione: { utente: "anna", nome: "Anna", livello: 2, fonte: "db",
    permessi: { contabili: true, promemoria: true, prezzi_base: false, preventivi: true, foodcost: false, tracciabilita: true } } }));
  ok(!P.w.document.querySelector("#nav button[data-t='foodcost']"), "senza il permesso «Food cost — distinte» la sezione non c'e'");
  ok(!X.errori.length && !Y.errori.length && !Z.errori.length, "nessun errore JavaScript" + (X.errori.length ? ": " + X.errori.join(" | ") : ""));
}

(async () => {
  if (!fs.existsSync(path.join(ROOT, "dist", "meduza-cruscotto.html"))) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }
  const DB = await apriDb();
  if (!DB) {
    console.log("salto 1 e 3: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)");
    const X = await carico(apriDom({ chiama: async () => ({ status: 200, json: { pronto: true, distinte: [] } }) }));
    await provaConti(X.w.VIEWS._foodcost);
  } else {
    await provaApi(DB);
    await provaVista(DB);
    await DB.pg.close();
  }
  console.log("\n" + (n - ko) + "/" + n + (ko ? " — " + ko + " FALLITI" : " ok"));
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
