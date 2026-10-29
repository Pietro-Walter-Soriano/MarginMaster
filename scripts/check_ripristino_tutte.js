#!/usr/bin/env node
/* MEDUZA · check_ripristino_tutte.js — il ripristino funziona su ogni modifica, in tutti e due i locali (D-202, 29/10).
 *
 *   node scripts/check_ripristino_tutte.js        (PGlite in tmp/pglite: nessun database vero, nessun dato del cliente)
 *
 * Controlla il MECCANISMO, non l'interfaccia: Meduza e Tuka, piu' modifiche in fila su cose diverse, e per ognuna la riga del registro dice
 * «ripristinabile». Poi si ripristina dalla piu' recente alla piu' vecchia (l'ordine che il sistema pretende) e i dati tornano com'erano; un
 * ripristino fuori ordine e' rifiutato (409); i due locali non si toccano fra loro.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
if (!fs.existsSync(dirPg)) { console.log("salto: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); process.exit(0); }
const { PGlite } = require(dirPg);
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

(async () => {
  const pg = new PGlite();
  const q = async (t, p) => { const r = await pg.query(t, p || []); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove";
  process.env.MEDUZA_TENANT = "meduza";
  const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
  process.env.MEDUZA_USER = "meduza"; process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove");
  process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const CFG = A.config(process.env);
  await pg.exec(fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8"));
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza','Meduza'),('tuka','Tuka')");
  const apiPb = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const apiAu = require(path.join(ROOT, "api", "_rotte", "audit.js"));
  const cookie = loc => A.COOKIE + "=" + A.creaCookie(CFG.utente, CFG.secret, { s: "env", v: A.impronta(CFG.hash), t: loc });
  const chiama = (fn, method, url, body, loc) => new Promise(f => {
    const req = { method, url, headers: { cookie: cookie(loc), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), on() {} };
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k] = v; }, end(x) { let j = null; try { j = JSON.parse(x || "null"); } catch {} f({ s: this.statusCode, j }); } };
    fn(req, res).catch(e => f({ s: 599, j: { errore: String(e) } }));
  });
  /* il registro di un locale include anche le righe del tenant degli account (D-165, qui Meduza): si tengono solo quelle con il nome del locale */
  const reg = async loc => (await chiama(apiAu, "GET", "/api/audit?limite=100", undefined, loc)).j.righe.filter(x => String(x.chiave + x.etichetta).includes("@" + loc) || x.entita === "ripristino" && String(x.campi.ripristinata.a).includes("@" + loc));
  const prezzo = async (loc, k) => ((await q("SELECT prezzo::float p FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [loc, k])).rows[0] || {}).p;
  const zona = async loc => ((await q("SELECT zona FROM zona_manuale WHERE tenant_id=$1", [loc])).rows[0] || {}).zona;
  const unita = async loc => ((await q("SELECT unita FROM unita_manuale WHERE tenant_id=$1", [loc])).rows[0] || {}).unita;
  const rip = (loc, tx) => chiama(apiAu, "POST", "/api/audit", { azione: "ripristina", tx: String(tx) }, loc);

  const K = loc => "PRODOTTO|FORN|KG@" + loc;
  for (const loc of ["meduza", "tuka"]) {
    const K1 = K(loc);
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K1]: 5 }, unita: { [K1]: "KG" } }, loc);
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K1]: 6 } }, loc);
    await chiama(apiPb, "POST", "/api/prezzi_base", { prezzi: { [K1]: 7 } }, loc);
    await chiama(apiPb, "POST", "/api/prezzi_base", { zone: [{ gruppo: "Polpo", descrizione: "D@" + loc, fornitore: "F", zona: "Senegal" }] }, loc);
    await chiama(apiPb, "POST", "/api/prezzi_base", { unita_man: [{ descrizione: "X@" + loc, fornitore: "F", unita: "KG" }] }, loc);
  }

  for (const loc of ["meduza", "tuka"]) {
    const r = (await reg(loc)).filter(x => x.entita !== "ripristino");
    ok(r.length === 5, loc + ": cinque modifiche nel registro (" + r.length + ")");
    ok(r.every(x => x.tx != null && x.ripristinabile === true), loc + ": OGNUNA e' ripristinabile, non solo l'ultima");
    ok(new Set(r.map(x => x.tx)).size === 5, loc + ": ognuna ha la sua operazione (numeri di transazione tutti diversi)");
  }
  ok((await reg("meduza")).every(x => x.chiave !== undefined) && (await reg("meduza")).length === 5 && (await reg("tuka")).length === 5,
    "ogni locale vede solo le sue modifiche");

  /* fuori ordine: la modifica a 6 non si ripristina finche' c'e' quella a 7 sopra */
  for (const loc of ["meduza", "tuka"]) {
    const r = await reg(loc);
    const a6 = r.find(x => x.entita === "prezzi_base" && x.campi.prezzo && x.campi.prezzo.a === 6);
    const fuori = await rip(loc, a6.tx);
    ok(fuori.s === 409 && (await prezzo(loc, K(loc))) === 7, loc + ": fuori ordine rifiutato (409) e il prezzo resta 7");
  }

  /* in ordine, dalla piu' recente: unita, zona, 7, 6, creazione */
  for (const loc of ["meduza", "tuka"]) {
    const altro = loc === "meduza" ? "tuka" : "meduza";
    const prima = { p: await prezzo(altro, K(altro)), z: await zona(altro), u: await unita(altro) };
    let r = (await reg(loc)).filter(x => x.entita !== "ripristino");
    const passi = [];
    while (r.length) {
      const x = r[0];                                      // la piu' recente fra quelle ancora da ripristinare
      const e = await rip(loc, x.tx);
      passi.push(x.entita + ":" + e.s);
      if (e.s !== 200) break;
      r = r.slice(1);
    }
    ok(passi.length === 5 && passi.every(s => /:200$/.test(s)), loc + ": le cinque modifiche si ripristinano una dopo l'altra, dalla piu' recente (" + passi.join(", ") + ")");
    ok((await prezzo(loc, K(loc))) === undefined && (await zona(loc)) === undefined && (await unita(loc)) === undefined, loc + ": i dati sono tornati come all'inizio (niente prezzo, zona e unita')");
    ok((await prezzo(altro, K(altro))) === prima.p && (await zona(altro)) === prima.z && (await unita(altro)) === prima.u, loc + ": l'altro locale (" + altro + ") non e' stato toccato");
    ok((await reg(loc)).filter(x => x.entita === "ripristino").length === 5, loc + ": ogni ripristino ha la sua riga nel registro");
  }

  console.log(ko ? "\n✗ " + ko + " su " + n + " falliti" : "\n✓ " + n + " controlli verdi");
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error("ERRORE", e && e.stack || e); process.exit(1); });
