#!/usr/bin/env node
/* MEDUZA · Test di unità e integrazione per il Modulo Tracciabilità Preparati (D-058/D-059).
 *
 * Verifica:
 *  1. Sintassi e correttezza dei moduli API (esportano funzioni async compatibili con Vercel/Node)
 *  2. Helper di autenticazione e gestione errori (405, 401, 400, validazione parametri)
 *  3. Generazione corretta del codice lotto interno (formato AAA-GG-MM, NOME) e suffissi collisione
 *  4. Struttura del bundle UI: `views_tracciabilita.js` monta correttamente `VIEWS.tracciabilita`
 *     e contiene i markup per lista, form, modali, autocomplete e layout di stampa HACCP Mod 9.01
 *  5. Integrazione nel cruscotto: TAB "tracciabilita" registrata in TABS e sezione HTML collegata
 *  6. Idempotenza dello schema SQL per tabelle e indici di tracciabilità
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (cond, msg) => {
  n++;
  if (cond) {
    console.log("ok   " + msg);
  } else {
    ko++;
    console.error("FAIL " + msg);
  }
};

console.log("=== TEST MODULO TRACCIABILITÀ PREPARATI (D-058/D-059) ===\n");

/* ------------------------------------------------------------------ 1. FILE & SINTASSI */
const files = [
  "api/_rotte/preparazioni.js",
  "api/_rotte/preparazione.js",
  "api/_rotte/materie_prime.js",
  "src/views_tracciabilita.js",
  "scripts/schema.sql"
];

for (const f of files) {
  const p = path.join(ROOT, f);
  ok(fs.existsSync(p), `File presente: ${f}`);
}

/* ------------------------------------------------------------------ 2. SCHEMA SQL */
const sql = fs.readFileSync(path.join(ROOT, "scripts/schema.sql"), "utf8");
ok(sql.includes("ALTER TABLE riga ADD COLUMN IF NOT EXISTS lotto text;"), "Schema SQL contiene colonna riga.lotto");
ok(sql.includes("CREATE TABLE IF NOT EXISTS preparazione ("), "Schema SQL contiene CREATE TABLE preparazione");
ok(sql.includes("CREATE TABLE IF NOT EXISTS preparazione_ingrediente ("), "Schema SQL contiene CREATE TABLE preparazione_ingrediente");
ok(sql.includes("REFERENCES preparazione (tenant_id, id) ON DELETE CASCADE"), "Schema SQL ha vincolo FK con CASCADE");
ok(sql.includes("conservazione text"), "Schema SQL contiene colonna conservazione");

/* ------------------------------------------------------------------ 3. API MODULES & HANDLERS */
const apiPrep = require(path.join(ROOT, "api", "_rotte", "preparazioni.js"));
const apiSingola = require(path.join(ROOT, "api", "_rotte", "preparazione.js"));
const apiMat = require(path.join(ROOT, "api", "_rotte", "materie_prime.js"));

ok(typeof apiPrep === "function", "api/preparazioni esporta una funzione");
ok(typeof apiSingola === "function", "api/preparazione esporta una funzione");
ok(typeof apiMat === "function", "api/materie_prime esporta una funzione");

/* Mock helper per test chiamate HTTP */
function mockReqRes(method, url, body) {
  const req = {
    method,
    url,
    headers: { cookie: "" },
    on: function (event, cb) {
      if (event === "data" && body) cb(typeof body === "string" ? body : JSON.stringify(body));
      if (event === "end") cb();
    }
  };
  const res = {
    statusCode: 200,
    headers: {},
    body: "",
    setHeader: function (k, v) { this.headers[k] = v; },
    end: function (chunk) { if (chunk) this.body += chunk; }
  };
  return { req, res };
}

(async () => {
  /* Test 405 Method Not Allowed */
  const { req: r1, res: s1 } = mockReqRes("PATCH", "/api/preparazioni");
  await apiPrep(r1, s1);
  ok(s1.statusCode === 405, "api/preparazioni rifiuta PATCH con 405");

  const { req: r2, res: s2 } = mockReqRes("POST", "/api/materie_prime");
  await apiMat(r2, s2);
  ok(s2.statusCode === 405, "api/materie_prime rifiuta POST con 405");

  /* Test 401 Unauthorized senza cookie */
  const { req: r3, res: s3 } = mockReqRes("GET", "/api/preparazioni");
  await apiPrep(r3, s3);
  ok(s3.statusCode === 401 || s3.statusCode === 503, "api/preparazioni protetta da auth (401 o 503 se senza env)");

  /* ------------------------------------------------------------------ 4. LOGICA LOTTO INTERNO */
  const apiPrepSrc = fs.readFileSync(path.join(ROOT, "api", "_rotte", "preparazioni.js"), "utf8");
  ok(apiPrepSrc.includes("generaLotto"), "api/preparazioni implementa generaLotto");
  ok(apiPrepSrc.includes("slice(1, 4)"), "api/preparazioni calcola AAA dalle ultime 3 cifre anno (es. 2026 -> 026)");

  /* ------------------------------------------------------------------ 5. BUNDLE UI & VIEWS */
  const guscio = fs.readFileSync(path.join(ROOT, "src", "cruscotto.html"), "utf8");

  const dom = new JSDOM(guscio.replace(/<script[\s\S]*?<\/script>/g, ""), {
    runScripts: "outside-only",
    pretendToBeVisual: true
  });
  const w = dom.window;

  /* Mock completo per views_tracciabilita isolato */
  w.VIEWS = {};
  w.MEDUZA = {
    esc: s => String(s == null ? "" : s),
    dIT: s => (s ? s.split("-").reverse().join("/") : "—"),
    range: () => ({ from: "2026-01-01", to: "2026-12-31" })
  };
  w.fetch = async () => ({ ok: true, json: async () => ({ schede: [] }) });

  const vtCode = fs.readFileSync(path.join(ROOT, "src", "views_tracciabilita.js"), "utf8");
  w.eval(vtCode);

  ok(typeof w.VIEWS.tracciabilita === "function", "VIEWS.tracciabilita montato correttamente nel namespace VIEWS");

  /* Verifica rendering HTML vista */
  const resView = w.VIEWS.tracciabilita();
  const htmlOut = resView && resView.html ? resView.html : "";
  ok(htmlOut.includes("Registro tracciabilità"), "Vista contiene intestazione 'Registro tracciabilità'");
  ok(htmlOut.includes("Mod 9.01"), "Vista cita riferimento HACCP 'Mod 9.01'");
  ok(htmlOut.includes("Nuova scheda"), "Vista espone pulsante per Nuova Scheda");
  ok(htmlOut.includes("id='tr-q'"), "Vista include filtro Cerca");

  /* Il clic su una scheda esistente (D-074): la firma "Creata da / Ultima modifica" e la
     riga di lista di una scheda modificata passano da dtIT. Senza l'import nella vista,
     "dtIT is not defined" al primo clic: la lista vuota qui sopra non ci arriva mai. */
  const scEs = { id: 7, nome: "Brodo", data_prep: "2026-09-30", lotto_interno: "BRO-273-026",
    conservazione: "+2", chi: "tony", creato: "2026-09-30T09:12:00Z",
    modificato_da: "tony", modificato: "2026-09-30T10:40:00Z", ingredienti: [], allergeni: [] };
  let htmlDett = "", errDett = null;
  try {
    Object.assign(w.VIEWS._trStato, { vistaForm: true, idForm: 7, datiForm: scEs, erroreForm: null });
    const r = w.VIEWS.tracciabilita();
    htmlDett = r && r.html ? r.html : "";
  } catch (e) { errDett = e; }
  ok(!errDett && !htmlDett.includes("Creata da") && !htmlDett.includes("Ultima modifica") && !htmlDett.includes("tr-storico"),
    "Dettaglio di una scheda esistente: nessuna firma creazione/modifica (solo in Accessi > Registro modifiche)"
      + (errDett ? " — " + errDett.message : ""));
  let htmlRiga = "", errRiga = null;
  try {
    Object.assign(w.VIEWS._trStato, { vistaForm: false, idForm: null, datiForm: null,
      schede: [Object.assign({ num_ingredienti: 0 }, scEs)], totale: 1, errore: null, caricando: false });
    const r = w.VIEWS.tracciabilita();
    htmlRiga = r && r.html ? r.html : "";
  } catch (e) { errRiga = e; }
  ok(!errRiga && htmlRiga.includes("data-tr-apri='7'") && !htmlRiga.includes("Ultima modifica"),
    "Lista con una scheda modificata: nessuna colonna Ultima modifica"
      + (errRiga ? " — " + errRiga.message : ""));

  /* Verifica TABS in views2.js */
  const v2Src = fs.readFileSync(path.join(ROOT, "src", "views2.js"), "utf8");
  ok(v2Src.includes('["tracciabilita", "HACCP", "s-tracciabilita"]'), "TABS in views2.js include la tab 'tracciabilita'");

  /* Verifica web_guscio rigenerabile */
  const { appJs } = require(path.join(ROOT, "scripts", "bundle.js"));
  const fullApp = appJs(ROOT);
  ok(fullApp.includes("V.tracciabilita = function"), "scripts/bundle.js include views_tracciabilita.js nel bundle finale");

  console.log(`\nEsito: ${n - ko}/${n} asserzioni passate.`);
  if (ko > 0) {
    console.error(`\nFALLIMENTO: ${ko} test non superati.`);
    process.exit(1);
  } else {
    console.log("TUTTI I TEST SUPERATI CON SUCCESSO.");
  }
})();
