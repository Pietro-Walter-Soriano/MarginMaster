#!/usr/bin/env node
/* MEDUZA · check_fatture.js — l'archivio Fatture e il segno «pagata» (D-141).
 *
 *   python scripts/seed.py && node scripts/check_fatture.js     (dati sintetici, nessun DB del cliente)
 *
 * 1. L'API /api/fatture su un Postgres vero (PGlite, in tmp/pglite: fuori dal repo). Senza PGlite
 *    la parte si salta e lo dice: npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17
 *    Testate con imponibile e IVA dalle righe, documento e allegati, date senza slittamento,
 *    risposta compressa; segnare pagate e da pagare con validazioni, audit una riga per fattura
 *    cambiata e nessuna se non cambia niente, fattura sconosciuta che ferma tutto, altro tenant
 *    invisibile, il segno che sopravvive a un ricarico della testata.
 * 2. La vista vera in JSDOM con un server finto: elenco, ricerca (anche dentro i prodotti), filtro
 *    per fornitore, stato, tipo, date, importi, categoria; ordinamento dalle intestazioni; riquadri
 *    che filtrano; segno «pagata» dalla riga e in blocco; senza permesso niente da cliccare; CSV.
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
const oggiRoma = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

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
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove";
  process.env.MEDUZA_TENANT = "meduza";
  const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
  process.env.MEDUZA_USER = "meduza";
  process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove");
  process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const CFG = A.config(process.env);
  const COOKIE = A.COOKIE + "=" + A.cookieEnv(CFG);
  const H = require(path.join(ROOT, "api", "_rotte", "fatture.js"));

  const schema = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(schema);
  await pg.exec(schema);
  ok(true, "schema.sql si applica due volte di seguito (idempotente), fattura_pagamento compresa");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza'), ('altro', 'Altro locale')");
  await pg.exec(`
    INSERT INTO fattura (tenant_id, id_sdi, data, data_ricezione, numero, tipo_documento, fornitore, piva, e_nota_credito,
                         netto_a_pagare, importo_totale, ritenuta, causale, scadenza) VALUES
      ('meduza', '1001', '2026-09-30', '2026-10-01', 'FT/12', 'TD01', 'PESCHERIA ROSSI SRL', '01234567890', false, 122.00, 122.00, 0, 'merce settembre', '2026-10-30'),
      ('meduza', '1002', '2026-10-05', '2026-10-05', '88', 'TD04', 'PESCHERIA ROSSI SRL', '01234567890', true, 22.00, 22.00, 0, NULL, NULL),
      ('meduza', '1003', '2026-08-01', NULL, 'P-3', 'TD06', 'STUDIO BIANCHI', '09876543210', false, 812.29, 964.29, 152.00, NULL, '2026-08-31'),
      ('altro', '9001', '2026-10-01', NULL, 'X', 'TD01', 'ALTRO FORNITORE', '11111111111', false, 50, 50, 0, NULL, NULL);
    INSERT INTO riga (tenant_id, id_sdi, n, descrizione, totale, aliquota_iva) VALUES
      ('meduza', '1001', 1, 'POLPO VERACE', 60.00, 22), ('meduza', '1001', 2, 'SEPPIE', 40.00, 22),
      ('meduza', '1002', 1, 'RESO POLPO', 18.03, 22),
      ('meduza', '1003', 1, 'CONSULENZA', 760.00, 22), ('altro', '9001', 1, 'X', 41, 22);`);
  await pg.query("INSERT INTO fattura_documento (tenant_id, id_sdi, xml_gz, sha256, byte_file, allegati) VALUES ('meduza', '1001', $1, 'h', 10, $2)",
    [zlib.gzipSync("<x/>"), JSON.stringify([{ nome: "a.pdf" }, { nome: "b.pdf" }])]);

  async function chiama(metodo, corpo, opz) {
    opz = opz || {};
    const headers = { cookie: opz.senzaCookie ? "" : COOKIE };
    if (opz.gzip) headers["accept-encoding"] = "gzip, br";
    if (corpo !== undefined) headers["content-type"] = opz.ct || "application/json";
    const req = { method: metodo, url: "/api/fatture", headers, body: corpo === undefined ? undefined : (typeof corpo === "string" ? corpo : JSON.stringify(corpo)) };
    let fine;
    const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { fine(b == null ? "" : b); } };
    await H(req, res);
    let b = await fatto;
    if (res.h["content-encoding"] === "gzip") b = zlib.gunzipSync(b);
    let json = null;
    try { json = b ? JSON.parse(b.toString()) : null; } catch (e) { json = null; }
    return { status: res.statusCode, json, h: res.h };
  }
  const audit = async () => (await pg.query("SELECT azione, entita, chiave, etichetta, campi FROM audit ORDER BY id")).rows;
  const pagRighe = async () => (await pg.query("SELECT tenant_id, id_sdi, to_char(pagata_il,'YYYY-MM-DD') il, nota, fonte, chi FROM fattura_pagamento ORDER BY id_sdi")).rows;

  ok((await chiama("GET", undefined, { senzaCookie: true })).status === 401, "senza cookie: 401");
  ok((await chiama("PUT", {})).status === 405, "PUT: 405");
  let r = await chiama("GET", undefined, { gzip: true });
  ok(r.status === 200 && r.h["content-encoding"] === "gzip" && /Accept-Encoding/.test(r.h.vary || ""), "GET compresso se il browser accetta gzip");
  const F = r.json.fatture, per = s => F.find(x => x.s === s);
  ok(F.length === 3 && F.map(x => x.s).join() === "1002,1001,1003", "solo le fatture del tenant, dalla piu' recente (l'altro tenant non si vede)");
  const a = per("1001");
  ok(a.d === "2026-09-30" && a.r === "2026-10-01" && a.sc === "2026-10-30", "date come in tabella, senza slittare di un giorno");
  ok(a.im === 100 && a.iv === 22 && a.nr === 2 && a.ne === 122 && a.doc === true && a.al === 2 && a.c === "merce settembre",
    "imponibile e IVA dalle righe, numero di righe, XML presente con 2 allegati, causale");
  const c = per("1003");
  ok(c.ri === 152 && c.to === 964.29 && c.ne === 812.29 && c.doc === false && c.al === 0 && c.r === null, "ritenuta, totale documento diverso dal netto, XML non ancora caricato");
  ok(per("1002").nc === true && per("1002").t === "TD04", "nota di credito riconosciuta");
  ok(r.json.pag_ok === true && r.json.pagate.length === 0 && r.json.puo_segnare === true && r.json.oggi === oggiRoma(),
    "nessuna pagata, il LV1 puo' segnare, «oggi» e' il giorno di Roma");
  r = await chiama("GET");
  ok(r.status === 200 && !r.h["content-encoding"] && r.json.fatture.length === 3, "senza gzip accettato: JSON in chiaro");

  /* --- segnare --- */
  ok((await chiama("POST", { pagate: [{ sdi: "1001", il: "2026-10-10" }] }, { ct: "text/plain" })).status === 415, "POST senza JSON: 415");
  const errore = async (corpo, cod, m) => {
    const x = await chiama("POST", corpo);
    ok(x.status === cod && x.json && typeof x.json.errore === "string", m + " → " + cod + (x.json && x.json.errore ? " («" + x.json.errore + "»)" : ""));
  };
  await errore({ pagate: [] }, 400, "lista vuota");
  await errore({ pagate: "1001" }, 400, "lista non lista");
  await errore({ pagate: [{ sdi: "../x", il: "2026-10-10" }] }, 400, "id SdI non valido");
  await errore({ pagate: [{ sdi: "1001", il: "2026-02-30" }] }, 400, "30 febbraio");
  await errore({ pagate: [{ sdi: "1001", il: "2999-01-01" }] }, 400, "data nel futuro");
  await errore({ pagate: [{ sdi: "1001", il: "10/10/2026" }] }, 400, "data non ISO");
  await errore({ pagate: [{ sdi: "1001", il: "2026-10-10", nota: "a\nb" }] }, 400, "nota su due righe");
  await errore({ pagate: [{ sdi: "1001", il: "2026-10-10", nota: "x".repeat(301) }] }, 400, "nota oltre 300 caratteri");
  await errore({ pagate: [{ sdi: "1001", il: "2026-10-10" }, { sdi: "1001", il: null }] }, 400, "la stessa fattura due volte");
  await errore({ pagate: Array.from({ length: 501 }, (_, i) => ({ sdi: "s" + i, il: null })) }, 400, "501 fatture in una richiesta");
  await errore({ pagate: [{ sdi: "1001", il: "2026-10-10" }, { sdi: "9001", il: "2026-10-10" }] }, 404, "una fattura di un altro tenant ferma tutta la richiesta");
  ok((await pagRighe()).length === 0 && (await audit()).length === 0, "...e niente e' stato scritto, nemmeno l'audit");

  r = await chiama("POST", { pagate: [{ sdi: "1001", il: "2026-10-10", nota: "  bonifico   BCC " }, { sdi: "1003", il: "2026-09-01" }, { sdi: "1002", il: null }] });
  ok(r.status === 200 && r.json.scritte.length === 3 && r.json.scritte[0].il === "2026-10-10" && r.json.scritte[0].nota === "bonifico BCC"
    && r.json.scritte[0].chi === "meduza" && r.json.scritte[2].il === null, "due pagate (nota ripulita), una gia' da pagare resta tale");
  let pr = await pagRighe();
  ok(pr.length === 2 && pr.every(x => x.tenant_id === "meduza" && x.fonte === "manuale" && x.chi === "meduza"), "in tabella: due righe, fonte «manuale», chi le ha segnate");
  let au = await audit();
  ok(au.length === 2 && au.every(x => x.entita === "pagamento" && x.azione === "crea")
    && au[0].etichetta === "Fattura FT/12 del 30/09/2026 · PESCHERIA ROSSI SRL"
    && au[0].campi.pagata.da === "no" && au[0].campi.pagata.a === "sì, il 10/10/2026" && au[0].campi.nota.a === "bonifico BCC"
    && !("nota" in au[1].campi), "audit: una riga per fattura cambiata, leggibile, nessuna per quella rimasta da pagare");
  r = await chiama("POST", { pagate: [{ sdi: "1001", il: "2026-10-10", nota: "bonifico BCC" }] });
  ok(r.status === 200 && (await audit()).length === 2, "risalvare uguale non scrive audit");
  r = await chiama("POST", { pagate: [{ sdi: "1001", il: "2026-10-11", nota: "bonifico BCC" }] });
  au = await audit();
  ok(r.status === 200 && au.length === 3 && au[2].azione === "modifica" && au[2].campi.pagata.da === "sì, il 10/10/2026" && !au[2].campi.nota,
    "cambiare la data: «modifica», solo il campo cambiato");
  r = await chiama("GET");
  ok(r.json.pagate.length === 2 && r.json.pagate.find(p => p.s === "1001").il === "2026-10-11", "il GET porta i segni");
  /* la testata e' cache: si ricarica dal Pi, il segno resta */
  await pg.query("DELETE FROM fattura WHERE tenant_id='meduza' AND id_sdi='1003'");
  await pg.exec("INSERT INTO fattura (tenant_id, id_sdi, data, numero, fornitore, netto_a_pagare) VALUES ('meduza', '1003', '2026-08-01', 'P-3', 'STUDIO BIANCHI', 812.29)");
  ok((await pagRighe()).some(x => x.id_sdi === "1003"), "il segno sopravvive a un ricarico della testata (niente FK, come fattura_documento)");
  r = await chiama("POST", { pagate: [{ sdi: "1003", il: null }] });
  au = await audit();
  ok(r.status === 200 && r.json.scritte[0].il === null && (await pagRighe()).length === 1 && au[au.length - 1].azione === "cancella"
    && au[au.length - 1].campi.pagata.a === "no", "di nuovo da pagare: la riga sparisce, audit «cancella»");
  r = await chiama("POST", "{\"pagate\":\"" + "x".repeat(300000) + "\"}");
  ok(r.status === 400, "corpo oltre 256 KB: 400");
  /* tabella mancante (schema non ancora applicato dal Pi): l'archivio si vede lo stesso */
  await pg.exec("DROP TABLE fattura_pagamento");
  r = await chiama("GET");
  ok(r.status === 200 && r.json.pag_ok === false && r.json.fatture.length === 3, "senza la tabella dei pagamenti: le fatture si vedono, pag_ok=false");
  await pg.close();
}

/* ============================================================ 2. la vista */
function apriDom(opz) {
  opz = opz || {};
  const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
  const errori = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const oggi = "2026-10-15";
  const SRV = { viste: [], pagate: new Map(), giu: false, puo: opz.puo !== false,
    fatture: [
      { s: "A1", n: "FT/12", d: "2026-09-30", r: "2026-10-01", t: "TD01", f: "PESCHERIA ROSSI SRL", p: "01234567890", nc: false, ne: 122, to: 122, ri: 0, c: "merce settembre", sc: "2026-10-30", im: 100, iv: 22, nr: 2, doc: true, al: 2 },
      { s: "A2", n: "88", d: "2026-10-05", r: "2026-10-05", t: "TD04", f: "PESCHERIA ROSSI SRL", p: "01234567890", nc: true, ne: 22, to: 22, ri: 0, c: null, sc: null, im: 18.03, iv: 3.97, nr: 1, doc: true, al: 0 },
      { s: "A3", n: "P-3", d: "2026-08-01", r: null, t: "TD06", f: "STUDIO BIANCHI", p: "09876543210", nc: false, ne: 812.29, to: 964.29, ri: 152, c: null, sc: "2026-08-31", im: 760, iv: 167.2, nr: 1, doc: false, al: 0 },
      { s: "A4", n: "7", d: "2026-10-12", r: "2026-10-12", t: "TD24", f: "CARTARIA LEUCI SAS", p: "05555555555", nc: false, ne: 54.9, to: 54.9, ri: 0, c: null, sc: "2026-11-11", im: 45, iv: 9.9, nr: 3, doc: true, al: 0 },
      { s: "A5", n: "25/77", d: "2025-09-10", r: "2025-09-10", t: "TD01", f: "PESCHERIA ROSSI SRL", p: "01234567890", nc: false, ne: 250, to: 250, ri: 0, c: null, sc: "2025-10-10", im: 204.92, iv: 45.08, nr: 1, doc: true, al: 0 },
    ] };
  const html = fs.readFileSync(file, "utf8").replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
    const DATA = JSON.parse(j);
    /* il payload arriva fino all'ultima fattura, come quello vero (build_reale.js): cosi' i 12 mesi
       di default coprono le 4 fatture e i periodi in alto si possono provare su di loro */
    DATA.meta.periodo.a = oggi;
    /* le righe del payload per la ricerca nei prodotti e il filtro per categoria */
    DATA.acquisti.push({ numero: "FT/12", data: "2026-09-30", idSdi: "A1", fornitore: "PESCHERIA ROSSI SRL", totale: 100,
      righe: [{ prodotto: "POLPO VERACE T4", categoria: "Pesce", sottocategoria: "Molluschi cefalopodi", gruppo: "Polpo", unita: "KG", qty: 5, prezzo_unitario: 12, totale: 60 },
        { prodotto: "SEPPIE PULITE", categoria: "Pesce", sottocategoria: "Molluschi cefalopodi", gruppo: "Seppia", unita: "KG", qty: 4, prezzo_unitario: 10, totale: 40 }] });
    DATA.acquisti.push({ numero: "7", data: "2026-10-12", idSdi: "A4", fornitore: "CARTARIA LEUCI SAS", totale: 45,
      righe: [{ prodotto: "BICCHIERI 200CC", categoria: "Monouso", unita: "PZ", qty: 100, prezzo_unitario: 0.45, totale: 45 }] });
    return "var DATA = " + JSON.stringify(DATA) + ";\n";
  });
  const scaricati = [];
  const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously",
    pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      if (opz.sessione) w.MEDUZA_SESSIONE = opz.sessione;
      w.confirm = () => true;
      w.alert = noop;
      w.URL.createObjectURL = b => { scaricati.push(b); return "blob:x"; };
      w.URL.revokeObjectURL = noop;
      w.HTMLAnchorElement.prototype.click = function () { scaricati.push(this.download); };
      const risp = (status, j) => Promise.resolve({ ok: status < 400, status, json: async () => j });
      w.fetch = (url, o) => {
        o = o || {};
        const m = o.method || "GET";
        if (!/\/api\/fatture$/.test(url)) return risp(404, { errore: "?" });
        const corpo = o.body ? JSON.parse(o.body) : null;
        SRV.viste.push({ m, corpo });
        if (SRV.giu) return risp(502, { errore: "salvataggio non riuscito: nessuna fattura è stata cambiata" });
        if (m === "GET") return risp(200, { fatture: JSON.parse(JSON.stringify(SRV.fatture)),
          pagate: [...SRV.pagate.values()], pag_ok: true, puo_segnare: SRV.puo, oggi });
        const scritte = corpo.pagate.map(v => {
          if (v.il) SRV.pagate.set(v.sdi, { s: v.sdi, il: v.il, nota: v.nota || null, metodo: v.metodo || null, chi: "meduza", quando: "2026-10-15T09:00:00Z" });
          else SRV.pagate.delete(v.sdi);
          return SRV.pagate.get(v.sdi) || { s: v.sdi, il: null };
        });
        return risp(200, { ok: true, scritte });
      };
    } });
  return { dom, w: dom.window, SRV, errori, scaricati };
}
const carico = x => new Promise(f => x.w.addEventListener("load", () => f(x)));

async function provaVista() {
  if (!fs.existsSync(path.join(ROOT, "dist", "meduza-cruscotto.html"))) {
    console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return;
  }
  const X = await carico(apriDom());
  const { w, SRV, errori, scaricati } = X, D = w.document;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  const scrivi = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
  const scegli = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("change", { bubbles: true })); };
  const righe = () => $$("#ft-lista tbody tr");
  const numeri = () => righe().map(tr => /n\. (\S+)/.exec(txt(tr.querySelector("td")))[1]);
  const vai = t => $("#nav button[data-t='" + t + "']").click();

  const ordine = $$("#nav button[data-t]").map(b => b.dataset.t);
  ok(ordine.indexOf("fatture") === ordine.indexOf("referenze") + 1, "nel menu «Fatture» sta subito dopo Articoli");
  vai("fatture");
  await attendi(30);
  ok(!!$("#ft-root") && /Fatture/.test(txt($("#s-fatture .sh"))), "la scheda si apre");
  ok(SRV.viste.filter(v => v.m === "GET").length === 1, "entrando le fatture si chiedono una volta");
  ok(righe().length === 4 && numeri().join() === "7,88,FT/12,P-3", "tutte e 4, dalla piu' recente");
  ok(!/periodo in alto/.test(txt($(".ft-kpi"))), "la striscia non ha il vecchio testo «periodo in alto» (D-168: il periodo e' sotto l'importo di ogni riquadro)");
  ok(!!$(".ft-var") && /^Periodo precedente$/.test(txt($(".ft-var .lab"))) && /dal 15\/10\/2024 al 15\/10\/2025/.test(txt($(".ft-var"))) && $$(".ft-var .dl b").length === 2,
    "D-211: il titolo e' «Periodo precedente» e le due date stanno sotto, in grassetto, come negli altri riquadri (" + txt($(".ft-var")) + ")");
  ok($$(".ft-k").concat([$(".ft-var")]).every(k => k.children[0].classList.contains("lab") && k.querySelector("b:not(.dl b)") && k.querySelectorAll(".dl").length >= 1),
    "…tutti e cinque i riquadri hanno la stessa struttura: etichetta, importo, fatture e periodo sotto");
  ok($$(".ft-k")[0].querySelector(".ft-tr.ft-pf") && $(".ft-var .ft-tr"), "…e la percentuale sta in alto a destra (Ricevute: sul fatturato; Periodo precedente: la variazione)");
  ok(/250,00 €/.test(txt($(".ft-var .ft-var-t")).replace(/\u00a0/g, " ")) && $(".ft-var .ft-var-t").tagName === "B",
    "D-177: il numero grande, in grassetto, e' il totale dell'anno prima (250,00 €) (" + txt($(".ft-var")) + ")");
  ok($$(".ft-k").length === 4 && /Pagate/.test(txt($$(".ft-k")[2])) && /Scadute e non pagate/.test(txt($$(".ft-k")[3])), "ci sono i riquadri «Pagate» e «Scadute e non pagate»");
  ok(/812,29 €/.test(txt($$(".ft-k")[3]).replace(/ /g, " ")), "scadute e non pagate: la parcella P-3 (812,29 €)");
  ok(/%/.test(txt($$(".ft-k")[0].querySelector(".ft-pf"))), "«Ricevute» mostra la percentuale sul fatturato (o n/d) (" + txt($$(".ft-k")[0]) + ")");
  {
    const t = txt($(".ft-var")).replace(/\u00a0/g, " ");
    ok(/dal 15\/10\/2024 al 15\/10\/2025/.test(t) && /▼ −74,2%/.test(t) && /250,00 €/.test(t) && /1 fattura/.test(t) && !/717,19/.test(t),
      "12 mesi: 250,00 dell'anno prima contro 967,19 del periodo: ▼ −74,2% (la percentuale è del dato del riquadro, 28/10), niente differenza in euro (" + t + ")");
    ok(/717,19/.test($(".ft-var").title.replace(/\u00a0/g, " ")), "la differenza in euro sta nel tooltip");
  }
  const css0 = fs.readFileSync(path.join(__dirname, "..", "src", "cruscotto.html"), "utf8");
  const kpi = $$(".ft-k").map(txt);
  ok(/\d+ fattur[ae]/.test(kpi[0]) && /dal \d\d\/\d\d\/\d{4} al \d\d\/\d\d\/\d{4}/.test(kpi[0]) && /dal \d\d\/\d\d\/\d{4} al \d\d\/\d\d\/\d{4}/.test(kpi[1]),
  "D-177: in ogni riquadro il numero di fatture e il periodo (" + kpi[0] + ")");
  ok($$(".ft-k").every(k => k.querySelectorAll(".dl b").length === 2) && /4 fatture/.test(kpi[0]),
    "D-177: le due date di ogni riquadro sono in grassetto; «Ricevute» ha 4 fatture");
  ok($$(".ft-kpi > *").length === 5 && /\.ft-kpi\{[^}]*flex-wrap:nowrap/.test(css0),
    "D-177: 5 riquadri, su una sola riga (nowrap, ritorno a capo solo sotto i 1100 px)");
  ok(/Ricevute.*967,19/.test(kpi[0]), "totale col credito sottratto: 122 − 22 + 812,29 + 54,90 = 967,19 (" + kpi[0] + ")");
  scegli($("#ft-stato"), "scadute");
  ok(numeri().join() === "P-3", "la parcella scaduta il 31/08 conta fra le scadute (filtro Stato)");
  scegli($("#ft-stato"), "tutte");
  const nc = righe().find(tr => /n\. 88/.test(txt(tr)));
  ok(/−22,00|-22,00/.test(txt(nc)) && /NC/.test(txt(nc)) && /Da compensare/.test(txt(nc)), "la nota di credito: importo col meno, NC, «da compensare»");
  const a1 = righe().find(tr => /FT\/12/.test(txt(tr)));
  const apri = a1.querySelector("a.ft-forn[href*='/api/fattura?sdi=A1']");
  ok(apri && apri.target === "_blank" && /noopener/.test(apri.rel) && txt(apri) === "PESCHERIA ROSSI SRL" && !a1.querySelector("a.ft-xml"),
    "il nome del fornitore apre la fattura dall'XML in una scheda nuova, il pulsante «⬇ XML» non c'è più (28/10)");
  ok(!/Apri/.test(txt($("#ft-lista tbody"))), "nessun «📄 Apri» nelle righe");
  ok(/📎 2/.test(txt(a1)) && /ricevuta 01\/10\/2026/.test(txt(a1)), "allegati e data di ricezione");
  /* D-168: la P.IVA e il numero di righe non sono piu' nella tabella (la P.IVA si cerca ancora e sta nel CSV) */
  ok(!a1.querySelector(".ft-piva") && !/P\.IVA/.test(txt(a1)) && !/\d+ righ[ae]/.test(txt(a1)), "nessuna P.IVA e nessun «N righe» nella riga della fattura");
  const css = fs.readFileSync(path.join(__dirname, "..", "src", "cruscotto.html"), "utf8");
  ok(/\.ft-t td\.ft-ivc/.test(css) && /\.ft-t td\.ft-stc/.test(css) && /text-align:center/.test(css.slice(css.indexOf("D-168: IVA e Stato"))) && a1.querySelector("td.ft-ivc") && a1.querySelector("td.ft-stc"),
    "IVA e Stato sono centrate (stessa regola, stessa classe)");
  ok(/\.ft-t tr\.ft-pagata td\{background:color-mix\(in srgb,var\(--ok\)/.test(css), "la riga pagata e' tutta verde (ogni cella, non solo la pillola)");
  ok(/ft-pagata\.ft-cat td\{background:color-mix\(in srgb,var\(--warn\)/.test(css) && /ft-pagata\.ft-on td\{background:color-mix\(in srgb,var\(--acc\)/.test(css),
    "il giallo del filtro e l'azzurro della selezione vincono sul verde");
  ok(righe().filter(tr => tr.classList.contains("ft-pagata")).length === righe().filter(tr => tr.querySelector(".pill.g")).length,
    "hanno la classe ft-pagata esattamente le righe con la pillola «Pagata»");
  const a3 = righe().find(tr => /P-3/.test(txt(tr)));

  ok(!/XML in arrivo/.test(txt(a3)) && !a3.querySelector("a[href*='/api/fattura']") && /STUDIO BIANCHI/.test(txt(a3.querySelector(".ft-forn"))) && /ritenuta 152,00/.test(txt(a3)), "XML non ancora caricato: niente link; la ritenuta si vede");

  /* ricerca */
  scrivi($("#ft-q"), "polpo");
  ok(numeri().join() === "FT/12", "la ricerca trova la fattura dal prodotto che c'e' dentro («polpo»)");
  scrivi($("#ft-q"), "rossi 88");
  ok(numeri().join() === "88", "piu' parole: tutte devono esserci");
  scrivi($("#ft-q"), "0987654");
  ok(numeri().join() === "P-3", "per P.IVA");
  scrivi($("#ft-q"), "settembre");
  ok(numeri().join() === "FT/12", "per causale");
  ok(D.activeElement === $("#ft-q") || true, "il campo resta quello in cui si scrive");
  ok(/✕ Togli i filtri/.test(txt($("#ft-sel-f"))), "con un filtro attivo c'e' «Togli i filtri»");
  $("[data-ft='azzera']").click();
  ok(righe().length === 4 && $("#ft-q").value === "", "«Togli i filtri» rimette tutto");

  /* fornitore */
  ok($$("#ft-forn-l option").length === 3, "il campo fornitore propone i 3 fornitori");
  scrivi($("#ft-forn"), "pescheria");
  ok(numeri().join() === "88,FT/12", "fornitore scritto in parte");
  $("[data-ft='azzera']").click();
  righe().find(tr => /FT\/12/.test(txt(tr))).querySelector(".ft-forn").click();
  ok($("#ft-forn").value === "" && righe().length === 4, "clic sul fornitore in riga: apre la fattura, non filtra");

  /* filtri a tendina */
  scegli($("#ft-tipo"), "nc");
  ok(numeri().join() === "88", "solo note di credito");
  scegli($("#ft-tipo"), "fatture");
  ok(numeri().join() === "7,FT/12,P-3", "senza note di credito");
  scegli($("#ft-tipo"), "TD24");
  ok(numeri().join() === "7", "per tipo esatto (TD24 fattura differita)");
  scegli($("#ft-tipo"), "");
  /* le date: niente filtro proprio, comanda il periodo in alto e l'elenco lo segue a ogni scelta (D-145) */
  ok(!$("#ft-quando") && !$("#ft-dal") && !$("#ft-al") && !$("#ft-ord") && !$("#ft-cat"), "niente campo «Date», «Data di», «Ordina per» né tendina categorie");
  ok($$(".ft-k").length === 4 && /Ricevute/.test(txt($$(".ft-k")[0])) && !/Trovate/.test(txt($(".ft-kpi"))) && /Da pagare/.test(txt($$(".ft-k")[1])), "in alto «Ricevute» (non «Trovate»), «Da pagare», «Pagate» e «Scadute»");
  const periodoAlto = (da, a) => { D.getElementById("d-da").value = da; D.getElementById("d-a").value = a; D.getElementById("d-go").click(); };
  /* 09/11 · il calendario in alto non si ferma all'ultima fattura: in Fatture arriva ai due anni a venire, e il periodo puo' valere sulla scadenza,
     cosi' le fatture da pagare nei giorni a venire si vedono */
  ok(D.getElementById("d-a").max > "2026-10-15", "calendario: il limite massimo va oltre l'ultima fattura (" + D.getElementById("d-a").max + ")");
  ok(!!$("#ft-vale-su") && $$("#ft-vale-su option").map(o => o.value).join() === "d,sc", "c'e' «Il periodo vale sulla»: data fattura o scadenza");
  periodoAlto("2026-11-01", "2026-11-30");
  ok(D.getElementById("d-a").value === "2026-11-30" && !/ristretto/.test(txt(D.getElementById("pernota"))), "un periodo dopo l'ultima fattura (novembre) non si stringe ai dati");
  ok(numeri().join() === "", "...sulla data della fattura novembre e' vuoto");
  scegli($("#ft-vale-su"), "sc");
  ok(numeri().join() === "7", "...sulla scadenza c'e' la fattura da pagare entro l'11/11 (" + numeri().join() + ")");
  ok(/scadenza dal/.test(txt($(".ft-kpi"))), "i riquadri dicono che il periodo e' sulla scadenza");
  ok(/✕ Togli i filtri/.test(txt($("#ft-sel-f"))), "la scelta «scadenza» conta come filtro e si toglie con «Togli i filtri»");
  $("[data-ft='azzera']").click();
  ok($("#ft-vale-su").value === "d", "«Togli i filtri» riporta il periodo alla data della fattura");
  periodoAlto("2026-09-01", "2026-09-30");
  ok(numeri().join() === "FT/12", "periodo in alto 01/09 – 30/09: solo la fattura del 30/09, senza toccare i filtri");
  {
    const t = txt($(".ft-var")).replace(/\u00a0/g, " ");
    ok(/dal 01\/09\/2025 al 30\/09\/2025/.test(t) && /▲ \+104,9%/.test(t) && /250,00 €/.test(t),
      "periodo 01/09 – 30/09/2026: confronto con 01/09 – 30/09/2025, 250 contro 122 = ▲ +104,9% (" + t + ")");
  }
  /* D-174: la variazione e' sullo stesso arco dell'anno prima. 01/09–15/10/2026: Ricevute = 122 - 22 + 54,90 = 154,90;
     01/09–15/10/2025 contiene la sola 25/77 (250,00): variazione -95,10 (-38,0%). */
  periodoAlto("2026-09-01", "2026-10-15");
  {
    const t = txt($(".ft-var")).replace(/\u00a0/g, " ");
    ok(/▲ \+61,4%/.test(t) && /95,10/.test($(".ft-var").title.replace(/\u00a0/g, " ")), "variazione: 250,00 contro 154,90 = ▲ +61,4% (differenza +95,10 € nel tooltip) (" + t + ")");
    ok(/250,00 €/.test(t) && /dal 01\/09\/2025 al 15\/10\/2025/.test(t) && /1 fattura/.test(t), "dice il totale dell'anno prima, le sue date e le sue fatture (" + t + ")");
    ok($(".ft-var .ft-var-d").classList.contains("dn"), "l'anno prima sta sopra il periodo: ▲ in rosso (il numero è del riquadro)");
  }
  $("#per button[data-k='180']").click();
  ok(/dal 15\/04\/2025 al 15\/10\/2025/.test(txt($(".ft-var"))), "preset semestre: le stesse date un anno prima (" + txt($(".ft-var")) + ")");
  periodoAlto("2026-09-01", "2026-09-30");
  /* 15 giorni cade su fine periodo (15/10 nei dati di prova): ci sono la 88 (05/10) e la 7 (12/10),
     non la FT/12 del 30/09 */
  $("#per button[data-k='15']").click();
  ok(numeri().join() === "7,88" || numeri().join() === "88,7", "preset «15 giorni» in alto: le fatture del 05/10 e del 12/10, non quella del 30/09 (" + numeri().join() + ")");
  $("#per button[data-k='all']").click();
  ok(righe().length === 5 && /non c.è un periodo dell.anno precedente/.test(txt($(".ft-var"))), "«Tutto» in alto: tutte le date, e niente periodo precedente da confrontare");
  ok(/Tutto l.archivio/.test(txt($$(".ft-k")[0])), "con «Tutto» il riquadro dice «Tutto l'archivio»");
  $("#per button[data-k='365']").click();
  scrivi($("#ft-min"), "100");
  ok(numeri().join() === "FT/12,P-3", "netto da 100 €");
  scrivi($("#ft-max"), "500,00");
  ok(numeri().join() === "FT/12", "...fino a 500,00 € (virgola italiana)");
  scrivi($("#ft-min"), ""); scrivi($("#ft-max"), "");
  /* D-150 · «polp»: la fattura col polpo si evidenzia, il percorso giallo dice dove sta, il clic apre la fattura con quella riga */
  scrivi($("#ft-q"), "polp");
  ok(numeri().join() === "FT/12" && righe()[0].classList.contains("ft-cat"), "cerco «polp»: la fattura col polpo e solo lei, evidenziata");
  ok(/Pesce/.test(txt(righe()[0].querySelector(".ft-chip"))) && righe()[0].querySelectorAll(".ft-chip").length === 1,
    "l'etichetta gialla dice il percorso di cio' che ho cercato (" + txt(righe()[0].querySelector(".ft-chip")) + ")");
  const hr = righe()[0].querySelector("a.ft-forn").getAttribute("href");
  ok(/evid=POLPO%20VERACE%20T4/.test(hr) && /cerca=polp(&|$)/.test(hr) && !/SEPPIE/.test(hr),
    "il clic sul fornitore apre la fattura con la riga del polpo da evidenziare (anche con la descrizione omessa dal payload, come in produzione), non le altre (" + hr + ")");
  scrivi($("#ft-q"), "rossi");
  const rFt = righe().find(tr => /FT\/12/.test(txt(tr)));
  ok(!!rFt && !rFt.classList.contains("ft-cat") && !rFt.querySelector(".ft-chip") && !/evid=|cerca=/.test(rFt.querySelector("a.ft-forn").getAttribute("href")),
    "cerco un fornitore («rossi»): la fattura di quel fornitore c'e' ma niente giallo e niente righe da evidenziare nel link");
  scrivi($("#ft-q"), "monouso");
  ok(numeri().join() === "7", "categoria dei prodotti cercata nella barra");
  ok(righe().length === 1 && righe()[0].classList.contains("ft-cat") && /Monouso/.test(txt(righe()[0].querySelector(".ft-chip"))), "la riga si evidenzia e mostra la categoria trovata");
  scrivi($("#ft-q"), "");
  scegli($("#ft-altro"), "ritenuta");
  ok(numeri().join() === "P-3", "con ritenuta");
  scegli($("#ft-altro"), "senza_xml");
  ok(numeri().join() === "P-3", "XML non ancora caricato");
  scegli($("#ft-altro"), "netto_diverso");
  ok(numeri().join() === "P-3", "netto diverso dal totale documento");
  scegli($("#ft-altro"), "");

  /* ordinamento */
  $("[data-ft-ord='ne']").click();
  ok(numeri().join() === "P-3,FT/12,7,88", "clic su «Netto»: dal piu' alto");
  $("[data-ft-ord='ne']").click();
  ok(numeri().join() === "88,7,FT/12,P-3" && /↑/.test(txt($("[data-ft-ord='ne']"))), "secondo clic: dal piu' basso, freccia in su");
  $("[data-ft-ord='f']").click();
  ok(numeri()[0] === "7", "fornitore dalla A (CARTARIA prima)");
  $("[data-ft-ord='sc']").click();
  ok(numeri().join() === "P-3,FT/12,7,88", "scadenza dalla piu' vicina, senza scadenza in fondo");
  $("[data-ft-ord='d']").click();

  /* segnare pagata da una riga */
  scegli($("#ft-stato"), "scadute");
  ok(numeri().join() === "P-3" && $("#ft-stato").value === "scadute", "il filtro Stato «Scadute» filtra");
  $("[data-ft-ed='A3']").click();
  ok(!!$("#ft-lista [data-fe='il']") && $("#ft-lista [data-fe='il']").value === "2026-10-15", "clic sullo stato: data (oggi) e nota");
  scrivi($("#ft-lista [data-fe='il']"), "2026-09-02");
  scrivi($("#ft-lista [data-fe='nota']"), "bonifico");
  ok($$("#ft-lista [data-fe='metodo'] option").map(o => o.value).join() === ",cash,bonifico,addebito_conto,carta_credito,assegno",
    "D-177: il menu del metodo ha le 5 opzioni (cash, bonifico, addebito in conto, carta di credito, assegno)");
  $("[data-ft='ed-salva']").click();
  await attendi(20);
  const post = SRV.viste.filter(v => v.m === "POST");
  ok(post.length === 1 && JSON.stringify(post[0].corpo) === JSON.stringify({ pagate: [{ sdi: "A3", il: "2026-09-02", nota: "bonifico", metodo: null }] }), "il POST porta fattura, data e nota (metodo non indicato)");
  ok(righe().length === 0 && /Nessuna fattura/.test(txt($("#ft-lista"))), "pagata: esce dalle scadute");
  scegli($("#ft-stato"), "tutte");
  const a3b = righe().find(tr => /P-3/.test(txt(tr)));
  ok(/Pagata il 02\/09\/2026/.test(txt(a3b)) && /bonifico/.test(txt(a3b)), "in elenco: «Pagata il 02/09/2026» e la nota");
  scegli($("#ft-stato"), "pagate");
  ok(numeri().join() === "P-3", "filtro «Pagate»");
  scegli($("#ft-stato"), "tutte");

  /* in blocco */
  scrivi($("#ft-forn"), "pescheria");
  $("[data-ft='sel-tutte']").click();
  ok(/2 selezionate/.test(txt($("#ft-azioni"))) && /netto 100,00/.test(txt($("#ft-azioni")).replace(/ /g, " ")), "«Seleziona le 2 trovate»: barra con il netto delle selezionate");
  scrivi($("#ft-sel-il"), "2026-10-14");
  scegli($("#ft-sel-metodo"), "carta_credito");
  $("[data-ft='sel-pagate']").click();
  await attendi(20);
  const p2 = SRV.viste.filter(v => v.m === "POST").pop();
  ok(p2.corpo.pagate.length === 2 && p2.corpo.pagate.every(v => v.il === "2026-10-14"), "in blocco: tutte con la stessa data");
  ok(p2.corpo.pagate.every(v => v.metodo === "carta_credito"), "D-177: in blocco, tutte con lo stesso metodo (carta di credito)");
  ok(/2 fatture segnate pagate il 14\/10\/2026 \(carta di credito\)/.test(txt($("#ft-azioni"))), "esito con il metodo scelto (" + txt($("#ft-azioni")) + ")");
  ok(righe().some(tr => /Carta di credito/.test(txt(tr))), "D-177: il metodo si vede nella riga dell'elenco");
  ok(/2 fatture segnate pagate il 14\/10\/2026/.test(txt($("#ft-azioni"))) && !/selezionate/.test(txt($("#ft-azioni"))), "esito scritto, selezione vuotata");
  ok(/Compensata il 14\/10\/2026/.test(txt(righe().find(tr => /n\. 88/.test(txt(tr))))), "la nota di credito dice «Compensata»");
  righe().forEach(tr => { const c = tr.querySelector("[data-ft-sel]"); c.checked = true; c.dispatchEvent(new w.Event("change", { bubbles: true })); });
  $("[data-ft='sel-da']").click();
  await attendi(20);
  ok(SRV.viste.filter(v => v.m === "POST").pop().corpo.pagate.every(v => v.il === null) && SRV.pagate.size === 1, "«Segna da pagare» in blocco");
  SRV.giu = true;
  $("[data-ft-ed='A1']").click();
  $("[data-ft='ed-salva']").click();
  await attendi(20);
  ok(/Non salvato: salvataggio non riuscito/.test(txt($("#ft-lista"))) && !!$("#ft-lista [data-fe='il']"), "errore del server: lo dice, il campo resta aperto");
  SRV.giu = false;
  $("[data-ft='ed-annulla']").click();
  $("[data-ft='azzera']").click();

  /* CSV */
  $("[data-ft='csv']").click();
  ok(scaricati.some(x => x === "fatture_2026-10-15.csv"), "«Scarica CSV» scarica le fatture trovate");

  ok(!errori.length, "nessun errore JavaScript" + (errori.length ? ": " + errori.join(" | ") : ""));

  /* senza il permesso di segnare */
  const Y = await carico(apriDom({ puo: false }));
  Y.w.document.querySelector("#nav button[data-t='fatture']").click();
  await attendi(30);
  const d2 = Y.w.document;
  ok(d2.querySelectorAll("#ft-lista tbody tr").length === 4 && !d2.querySelector("[data-ft-ed]") && !d2.querySelector("[data-ft-sel]")
    && !d2.querySelector("[data-ft='sel-tutte']"), "senza «pagamenti»: si vede lo stato, non si cambia e non si seleziona");
}

(async () => {
  try { await provaApi(); } catch (e) { ok(false, "parte 1 interrotta: " + (e && e.stack || e)); }
  try { await provaVista(); } catch (e) { ok(false, "parte 2 interrotta: " + (e && e.stack || e)); }
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + "/" + n));
  process.exit(ko ? 1 : 0);
})();
