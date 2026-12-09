#!/usr/bin/env node
/* MEDUZA · check_rotte.js — una sola funzione Vercel, e tutte le API smistate dal gate (D-107).
 *
 *   node scripts/check_rotte.js     (nessun dato, nessun database)
 *
 * Sul piano Hobby, senza framework, ogni file in api/ e' una funzione e il tetto e' 12 per deploy:
 * con /api/abbattimento eravamo a 12. Ora la funzione e' solo api/gate.js, e /api/<nome> va al suo
 * handler in api/_rotte/. Controlla:
 *  - in api/ c'e' un solo file .js, il gate; vercel.json dichiara solo lui, con private/ e
 *    src/fatturapa.js nel pacchetto, e una sola rewrite verso di lui;
 *  - ROTTE nel gate e i file di api/_rotte/ coincidono, uno a uno, ognuno con un require scritto per
 *    esteso (il bundler di Vercel segue solo quelli) e un handler che si carica;
 *  - dal gate: ogni rotta arriva al suo handler (401 JSON senza cookie, la pagina della fattura per
 *    /api/fattura), una sconosciuta e' 404 JSON e non la pagina di login, `__proto__` non e' una rotta,
 *    /api/logout resta del gate; una rotta che non si carica da' 500 e le altre continuano.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

for (const k of ["DATABASE_URL", "POSTGRES_URL", "DATABASE_URL_LOCAL"]) delete process.env[k];
const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
process.env.MEDUZA_USER = "meduza";
process.env.MEDUZA_PASS_HASH = A.hashPassword("prova-rotte-1234");
process.env.MEDUZA_COOKIE_SECRET = "r".repeat(48);

/* --- struttura --- */
const inApi = fs.readdirSync(path.join(ROOT, "api")).filter(f => f.endsWith(".js"));
ok(inApi.join() === "gate.js", "in api/ c'è un solo file .js, il gate: una funzione su 12 (visti: " + inApi.join(", ") + ")");
const vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
const fn = Object.keys(vj.functions || {});
ok(fn.join() === "api/gate.js", "vercel.json configura solo api/gate.js (" + fn.join(", ") + ")");
const inc = String((vj.functions["api/gate.js"] || {}).includeFiles || "");
ok(/private\/\*\*/.test(inc) && /src\/fatturapa\.js/.test(inc), "nel pacchetto del gate: private/** e src/fatturapa.js (" + inc + ")");
ok((vj.functions["api/gate.js"] || {}).maxDuration >= 20, "maxDuration del gate almeno 20 s, come serviva a /api/dati");
ok(JSON.stringify(vj.rewrites) === JSON.stringify([{ source: "/(.*)", destination: "/api/gate" }]), "una sola rewrite: tutto al gate");

const gate = require(path.join(ROOT, "api", "gate.js"));
const R = gate.ROTTE || {};
const file = fs.readdirSync(path.join(ROOT, "api", "_rotte")).filter(f => f.endsWith(".js")).map(f => f.slice(0, -3)).sort();
ok(JSON.stringify(Object.keys(R).sort()) === JSON.stringify(file), "ROTTE e api/_rotte/ coincidono: " + file.length + " rotte");
const src = fs.readFileSync(path.join(ROOT, "api", "gate.js"), "utf8");
ok(file.every(k => src.indexOf('require("./_rotte/' + k + '.js")') >= 0), "ogni rotta ha il suo require scritto per esteso");
ok(file.every(k => typeof R[k]() === "function"), "ogni handler si carica ed è una funzione");

/* --- dal gate --- */
const chiama = (url, method) => new Promise(fatto => {
  const req = Readable.from([]);
  req.method = method || "GET"; req.url = url; req.headers = { host: "x" };
  const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, getHeader(k) { return this.h[k.toLowerCase()]; },
    end(b) { fatto({ status: this.statusCode, tipo: String(this.h["content-type"] || ""), corpo: String(b || ""), h: this.h }); } };
  Promise.resolve(gate(req, res)).catch(e => fatto({ status: "eccezione", corpo: e.message }));
});

(async () => {
  const sbagli = [];
  for (const k of file) {
    const r = await chiama("/api/" + k + (k === "fattura" ? "?sdi=X1" : ""), ["omaggi_articolo", "vendite_gruppo"].includes(k) ? "POST" : "GET");
    const json = /application\/json/.test(r.tipo);
    /* la fattura risponde con una PAGINA anche per il 401 (si apre in una scheda nuova, D-075) */
    const atteso = k === "fattura" ? r.status === 401 && /text\/html/.test(r.tipo) && /Sessione scaduta/.test(r.corpo)
      : r.status === 401 && json;
    if (!atteso) sbagli.push(k + ": " + r.status + " " + r.tipo);
  }
  ok(!sbagli.length, "ogni rotta arriva al suo handler: 401 senza cookie (" + file.length + ")" + (sbagli.length ? " — " + sbagli.join("; ") : ""));
  let r = await chiama("/api/dati/");
  ok(r.status === 401 && /json/.test(r.tipo), "anche con la barra finale (/api/dati/)");
  r = await chiama("/api/non_esiste");
  ok(r.status === 404 && /json/.test(r.tipo) && /API sconosciuta/.test(r.corpo), "rotta sconosciuta: 404 JSON, non la pagina di login");
  r = await chiama("/api/__proto__");
  const r2 = await chiama("/api/constructor");
  ok(r.status === 404 && r2.status === 404, "__proto__ e constructor non sono rotte");
  r = await chiama("/api/dati/altro");
  ok(r.status === 404 && /json/.test(r.tipo), "/api/dati/altro: 404 JSON");
  r = await chiama("/api/logout");
  ok(r.status === 302 && r.h.location === "/", "/api/logout resta del gate: 302 verso /");
  r = await chiama("/");
  ok(r.status === 401 && /text\/html/.test(r.tipo) && r.corpo.indexOf("<form method=\"POST\" action=\"/\">") >= 0,
    "/ resta la pagina del gate: il login, 401 senza cookie (" + r.status + ")");
  R.rotta_rotta = () => { throw new Error("modulo rotto per prova"); };
  const erroreLog = console.error; console.error = () => {};
  r = await chiama("/api/rotta_rotta");
  console.error = erroreLog;
  delete R.rotta_rotta;
  const dopo = await chiama("/api/preparazioni");
  ok(r.status === 500 && /json/.test(r.tipo) && dopo.status === 401, "una rotta che non si carica: 500 JSON, e le altre continuano");

  console.log((ko ? "FALLITO" : "OK") + " — " + (n - ko) + "/" + n);
  process.exit(ko ? 1 : 0);
})();
