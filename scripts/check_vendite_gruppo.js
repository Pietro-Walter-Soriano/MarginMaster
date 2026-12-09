/* D-348 — la rotta che sposta una voce di cassa in un'altra categoria: permessi, validazione, registro. Database simulato, nessun dato reale. */
"use strict";
const assert = require("node:assert/strict");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");
const rotta = require("../api/_rotte/vendite_gruppo.js");
const { chiaveCassa } = require("../api/_lib/vendite_menu.js");

(async () => {
  const salvati = { config: A.config, accesso: A.accesso, pool: DB.pool, transazione: DB.transazione, scrivi: AUD.scrivi };
  const righe = new Map(), audit = [];
  let sess = { locale: "meduza", livello: 1, utente: "walter" };
  const cli = { async query(sql, p) {
    if (sql.startsWith("SELECT gruppo")) return { rows: righe.has(p[1]) ? [{ gruppo: righe.get(p[1]) }] : [] };
    if (sql.startsWith("INSERT")) { righe.set(p[1], p[3]); return { rows: [] }; }
    if (sql.startsWith("DELETE")) { righe.delete(p[1]); return { rows: [] }; }
    assert.fail(sql);
  } };
  try {
    A.config = () => ({}); A.accesso = async (_r, _c, perm) => { assert.equal(perm, "cassa"); return { sess }; };
    DB.pool = () => ({}); DB.transazione = async (_p, fn) => fn(cli); AUD.scrivi = async (_c, t, _s, v) => { audit.push(v); };
    const chiama = async (corpo, extra = {}) => {
      const res = { setHeader() {}, end(c) { this.corpo = JSON.parse(c); } };
      await rotta({ method: "POST", headers: { "content-type": "application/json", ...extra }, body: corpo }, res);
      return res;
    };
    let r = await chiama({ azione: "sposta", nome: "+CAPPERI", gruppo: "Supplementi" });
    assert.equal(r.statusCode, 200);
    assert.equal(righe.get(chiaveCassa("+CAPPERI")), "Supplementi");
    assert.equal(audit[0].azione, "crea"); assert.equal(audit[0].entita, "cassa_voce_gruppo");
    assert.notEqual(chiaveCassa("+ NORCIA"), chiaveCassa("NORCIA"), "il segno resta nella chiave");
    r = await chiama({ azione: "sposta", nome: "+CAPPERI", gruppo: "Dolci" });
    assert.equal(audit[1].azione, "modifica"); assert.deepEqual(audit[1].campi.gruppo, { da: "Supplementi", a: "Dolci" });
    r = await chiama({ azione: "sposta", nome: "+CAPPERI", gruppo: "Dolci" });
    assert.equal(audit.length, 2, "nessuna riga di registro se non cambia nulla");
    assert.equal((await chiama({ azione: "sposta", nome: "X", gruppo: "Coperto" })).statusCode, 400, "il Coperto non e' una scelta");
    assert.equal((await chiama({ azione: "sposta", nome: "X", gruppo: "Inventata" })).statusCode, 400);
    assert.equal((await chiama({ azione: "sposta", nome: "  ", gruppo: "Dolci" })).statusCode, 400);
    assert.equal((await chiama({ azione: "boh", nome: "X" })).statusCode, 400);
    r = await chiama({ azione: "ripristina", nome: "+CAPPERI" });
    assert.equal(r.statusCode, 200); assert.equal(righe.size, 0); assert.equal(audit[2].azione, "cancella");
    assert.equal((await chiama({ azione: "sposta", nome: "X", gruppo: "Dolci" }, { "sec-fetch-site": "cross-site" })).statusCode, 403);
    for (const [s, atteso] of [[{ locale: "meduza", livello: 2 }, 403], [{ locale: "meduza", livello: 1, fonte: "chat" }, 403], [{ locale: "tuka", livello: 1 }, 404]]) {
      sess = s; assert.equal((await chiama({ azione: "sposta", nome: "X", gruppo: "Dolci" })).statusCode, atteso);
    }
    assert.equal(righe.size, 0);
    console.log("VENDITE GRUPPO OK — solo livello 1, categorie ammesse, registro e ripristino");
  } finally { Object.assign(A, { config: salvati.config, accesso: salvati.accesso }); Object.assign(DB, { pool: salvati.pool, transazione: salvati.transazione }); AUD.scrivi = salvati.scrivi; }
})().catch(e => { console.error(e); process.exitCode = 1; });
