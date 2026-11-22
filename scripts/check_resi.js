#!/usr/bin/env node
/* MEDUZA · check_resi.js — i resi al fornitore (D-278, 22/11).
 *
 *   node scripts/check_resi.js     (PGlite in tmp/pglite; senza, si salta e lo dice)
 *
 * Walter: «prevedere per il fornitore la possibilita' di gestire i resi, ad esempio la mozzarella». Un reso si registra e si segue: da ritirare -> reso -> accreditato.
 * Qui, sul database vero: lo schema si applica due volte, il reso si crea/modifica/accredita/elimina, i controlli rifiutano i valori sbagliati, chi non e' livello 1 non
 * ci arriva, un altro locale non lo vede, ogni passo resta nel registro, e senza la tabella la scheda del fornitore si apre lo stesso (resi_ok falso).
 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

(async () => {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); return; }
  const { PGlite } = require(dirPg);
  const pg = new PGlite();
  const q = async (t, p) => { const r = await pg.query(t, p || []); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove"; process.env.MEDUZA_TENANT = "meduza";
  const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
  const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));
  process.env.MEDUZA_USER = "meduza"; process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove"); process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const sql = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(sql); await pg.exec(sql);
  ok(true, "schema.sql applicato due volte senza errori (fornitore_reso e' idempotente)");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza','Meduza'),('tuka','Tuka')");
  const tr = await q("SELECT count(*)::int c FROM pg_trigger WHERE tgname='zz_mdz_istantanea' AND tgrelid = to_regclass('fornitore_reso')");
  ok(tr.rows[0].c === 1, "fornitore_reso ha il trigger del ripristino");
  const API = require(path.join(ROOT, "api", "_rotte", "fornitori.js"));
  let SESS = { utente: "walter", livello: 1, locale: "meduza", fonte: "db", permessi: P.tutti() };
  A.accesso = async (req, cfg, perm) => (perm && !P.puo(SESS, perm) ? { codice: 403, errore: "non autorizzato" } : { sess: SESS });
  const chiama = (metodo, corpo, loc) => new Promise(f => {
    const prima = SESS; SESS = Object.assign({}, SESS, { locale: loc || SESS.locale });
    const req = { method: metodo, url: "/api/fornitori", headers: corpo !== undefined ? { "content-type": "application/json" } : {}, body: corpo === undefined ? undefined : JSON.stringify(corpo) };
    const res = { statusCode: 200, setHeader() {}, end(x) { let j = null; try { j = JSON.parse(x); } catch (e) { /* non json */ } SESS = prima; f({ s: this.statusCode, j }); } };
    API(req, res).catch(e => { SESS = prima; f({ s: 599, j: { errore: String(e) } }); });
  });
  const reso = { azione: "reso", fornitore: "Caseificio Rossi S.r.l.", prodotto: "Mozzarella fior di latte", quantita: 5, unita: "KG", data: "2026-11-20", motivo: "arrivata calda", importo: 42.5 };

  let r = await chiama("GET");
  ok(r.s === 200 && r.j.schema_ok && r.j.resi_ok === true && Array.isArray(r.j.resi) && r.j.resi.length === 0, "all'inizio non ci sono resi (e la tabella c'e')");
  r = await chiama("POST", reso);
  const id = r.j && r.j.resi && r.j.resi[0] && r.j.resi[0].id;
  ok(r.s === 200 && r.j.resi.length === 1 && id > 0 && r.j.resi[0].stato === "da_ritirare" && r.j.resi[0].importo === 42.5 && r.j.resi[0].quantita === 5, "un reso nuovo nasce «da ritirare», con quantita' e importo atteso (" + r.s + ")");
  ok(r.j.resi[0].chiave === "CASEIFICIOROSSI" && r.j.resi[0].data === "2026-11-20", "e si lega al fornitore per la sua chiave normalizzata (S.r.l. non conta)");
  /* il passaggio di stato */
  r = await chiama("POST", Object.assign({}, reso, { id, stato: "reso" }));
  ok(r.s === 200 && r.j.resi[0].stato === "reso" && r.j.resi[0].credito === null, "da ritirare -> reso (senza credito)");
  r = await chiama("POST", Object.assign({}, reso, { id, stato: "accreditato" }));
  ok(r.s === 200 && r.j.resi[0].stato === "accreditato" && r.j.resi[0].credito === 42.5, "reso -> accreditato: senza una cifra, l'accredito e' l'importo atteso (42,50)");
  r = await chiama("POST", Object.assign({}, reso, { id, stato: "accreditato", credito: 40 }));
  ok(r.s === 200 && r.j.resi[0].credito === 40, "…o quello vero, se diverso: 40 €");
  r = await chiama("POST", Object.assign({}, reso, { id, stato: "reso", credito: 40 }));
  ok(r.s === 200 && r.j.resi[0].credito === null, "tornando indietro di stato l'accredito si azzera");
  /* i controlli */
  const male = async (c, re, m) => { const x = await chiama("POST", c); ok(x.s === 400 && re.test(x.j.errore), m + " (" + x.s + " " + (x.j && x.j.errore) + ")"); };
  await male(Object.assign({}, reso, { prodotto: "" }), /prodotto/, "senza prodotto non vale");
  await male(Object.assign({}, reso, { stato: "perso" }), /stato/, "uno stato che non esiste non vale");
  await male(Object.assign({}, reso, { quantita: 0 }), /quantit/, "quantita' zero non vale");
  await male(Object.assign({}, reso, { importo: -3 }), /importo/, "un importo negativo non vale");
  await male(Object.assign({}, reso, { data: "2026-02-30" }), /data/, "una data che non esiste non vale");
  await male(Object.assign({}, reso, { fornitore: "" }), /fornitore/, "senza fornitore non vale");
  r = await chiama("POST", Object.assign({}, reso, { id: 99999 }));
  ok(r.s === 404, "modificare un reso che non c'e' da' 404");
  r = await chiama("POST", Object.assign({}, reso, { quantita: null, importo: null, unita: null, motivo: null, prodotto: "Latte" }));
  ok(r.s === 200 && r.j.resi.length === 2, "quantita', importo e motivo sono facoltativi: basta il prodotto");
  /* permessi e locali */
  SESS = Object.assign({}, SESS, { livello: 2, permessi: { contabili: true } });
  r = await chiama("POST", reso); ok(r.s === 403, "chi non e' livello 1 (senza «accessi») non registra resi (" + r.s + ")");
  r = await chiama("GET"); ok(r.s === 403, "…e non li legge");
  SESS = { utente: "walter", livello: 1, locale: "meduza", fonte: "db", permessi: P.tutti() };
  r = await chiama("GET", undefined, "tuka");
  ok(r.s === 200 && r.j.resi.length === 0, "un altro locale (Tuka) non vede i resi di Meduza");
  /* registro */
  const a = (await pg.query("SELECT azione, entita, etichetta FROM audit WHERE entita='fornitore_reso' ORDER BY id")).rows;
  ok(a.length >= 5 && a[0].azione === "crea" && /Mozzarella/.test(a[0].etichetta) && a.some(x => x.azione === "modifica"), "ogni passo resta nel registro modifiche (" + a.length + " voci)");
  /* elimina */
  r = await chiama("POST", { azione: "reso-elimina", id });
  ok(r.s === 200 && r.j.resi.length === 1, "eliminare un reso lo toglie");
  r = await chiama("POST", { azione: "reso-elimina", id });
  ok(r.s === 404, "…e toglierlo due volte da' 404, senza fare danni");
  ok((await pg.query("SELECT count(*)::int c FROM audit WHERE azione='cancella' AND entita='fornitore_reso'")).rows[0].c === 1, "l'eliminazione e' nel registro");
  /* senza la tabella */
  await pg.exec("DROP TABLE fornitore_reso");
  r = await chiama("GET");
  ok(r.s === 200 && r.j.schema_ok === true && r.j.resi_ok === false && r.j.resi.length === 0, "senza la tabella (schema non applicato) la scheda fornitore si apre lo stesso: resi_ok falso, nessun errore");
  r = await chiama("POST", reso);
  ok(r.s === 503, "…e scrivere un reso risponde 503 chiaro (" + r.s + ")");

  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
