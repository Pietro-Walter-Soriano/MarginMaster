#!/usr/bin/env node
/* MEDUZA · check_centri_persone.js — chi usa quale centro, e il numero dell'ordine (D-196).
 *   node scripts/check_centri_persone.js     (Postgres vero in memoria con PGlite, tmp/pglite; senza, si salta e lo dice)
 *
 * 1. Il numero dell'ordine: progressivo per locale e per anno, senza buchi, uguale al secondo ordine dello stesso fornitore, che riparte
 *    da 1 con l'anno nuovo, che nasce nel messaggio, e che gli ordini già esistenti ricevono dallo schema (in ordine di creazione).
 * 2. «L'operatore Valerio usa solo la pizzeria»: Valerio vede e scrive solo sul suo centro; chi non ha righe li usa tutti; il livello 1 li
 *    usa sempre tutti e solo lui assegna; l'elenco non cambia i dati degli altri.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const RC = require(path.join(ROOT, "src", "reparti_calc.js"));

ok(/ordine n\. 12\/2026 del 28\/10\/2026/.test(RC.messaggioOrdine({ fornitore: "ROSSI", numero: "n. 12/2026", data: "28/10/2026", righe: [{ descrizione: "X", quantita: 1, unita: "KG" }] })), "il messaggio al fornitore porta numero e data dell'ordine");
ok(!/ordine n\./.test(RC.messaggioOrdine({ fornitore: "ROSSI", righe: [{ descrizione: "X", quantita: 1 }] })), "senza numero (database vecchio) il messaggio è quello di prima");

async function main() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); return; }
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
  const HO = require(path.join(ROOT, "api", "_rotte", "ordini.js"));
  const HR = require(path.join(ROOT, "api", "_rotte", "reparti.js"));
  const HA = require(path.join(ROOT, "api", "_rotte", "accessi.js"));
  const schema = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");

  /* ---- 0. lo schema vecchio con degli ordini senza numero: lo schema nuovo li numera */
  const sNuovo = schema;
  const iNum = sNuovo.indexOf("-- NUMERO DELL'ORDINE (D-196)");
  await pg.exec(sNuovo.slice(0, iNum) + "COMMIT;");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza Pizza Grill'), ('altro', 'Altro locale')");
  await pg.query("INSERT INTO ordine (tenant_id, fornitore, creato) VALUES ('meduza','VECCHIO A','2025-03-10 10:00+01'), ('meduza','VECCHIO B','2025-09-01 10:00+02'), ('meduza','VECCHIO C','2026-01-05 10:00+01'), ('altro','ALTRO','2026-02-02 10:00+01')");
  await pg.exec(schema);
  await pg.exec(schema);
  ok(true, "lo schema nuovo si applica due volte (idempotente) anche con ordini già presenti");
  const num = async () => (await pg.query("SELECT fornitore, anno, numero FROM ordine ORDER BY id")).rows.map(x => x.fornitore + ":" + x.numero + "/" + x.anno).join(" ");
  ok(await num() === "VECCHIO A:1/2025 VECCHIO B:2/2025 VECCHIO C:1/2026 ALTRO:1/2026", "gli ordini esistenti prendono il numero in ordine di creazione, per anno e per locale (" + await num() + ")");

  /* ---- la sessione la scelgo io: livello 1 o un operatore */
  let SESS = { utente: "walter", livello: 1, locale: "meduza", fonte: "db", permessi: { reparti: true } };
  /* come nel server vero: il permesso lo decide la sessione. «accessi» ce l'ha solo il livello 1; «reparti» chi e' nel suo elenco */
  A.accesso = async (req, cfg, perm) => (perm === "accessi" && SESS.livello !== 1
    ? { codice: 403, errore: "non autorizzato: il tuo livello non ha questo permesso" } : { sess: SESS });
  async function chiama(H, metodo, corpo, url) {
    const req = { method: metodo, url: url || "/api/x", headers: corpo !== undefined ? { "content-type": "application/json" } : {}, body: corpo === undefined ? undefined : JSON.stringify(corpo) };
    let fine; const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, setHeader() {}, end(b) { fine(b == null ? "" : b); } };
    await H(req, res);
    let json = null; try { json = JSON.parse(await fatto); } catch (e) { json = null; }
    return { status: res.statusCode, json };
  }
  const O = (m, c) => chiama(HO, m, c), R = (m, c) => chiama(HR, m, c), AC = (m, c) => chiama(HA, m, c);
  /* l'assegnazione dei centri alle persone sta nella schermata Accessi (28/10): azione «centri_utente» di /api/accessi */
  const assegna = (username, reparti) => AC("POST", { azione: "centri_utente", username, reparti });
  const come = (utente, livello) => { SESS = { utente, livello, locale: "meduza", fonte: "db", permessi: { reparti: true } }; };

  for (const nm of ["Pizzeria", "Cucina", "Drink"]) await R("POST", { azione: "reparto", nome: nm });
  const ID = Object.fromEntries((await R("GET")).json.reparti.map(x => [x.nome, x.id]));
  await pg.query("INSERT INTO utente (tenant_id, username, nome, hash, livello) VALUES ('meduza','valerio','Valerio','x',3), ('meduza','laura','Laura','x',2), ('meduza','vecchio','Vecchio','x',3), ('meduza','capo','Capo','x',1)");
  await pg.query("UPDATE utente SET attivo=false WHERE username='vecchio'");

  /* ---- 1. il numero dell'ordine */
  for (const [rep, forn] of [["Pizzeria", "ROSSI SRL"], ["Cucina", "ROSSI SRL"], ["Pizzeria", "MULINO"]])
    await O("POST", { azione: "riga-aggiungi", reparto: ID[rep], descrizione: "PRODOTTO " + forn + rep, fornitore: forn, unita: "KG", quantita: 5 });
  let r = await O("POST", { azione: "ordine-crea", fornitore: "ROSSI SRL", testo: "x" });
  const anno = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 4);
  let o1 = r.json.ordini.find(o => o.fornitore === "ROSSI SRL");
  ok(r.status === 200 && o1.anno === +anno && o1.numero === 2, "il primo ordine nuovo segue l'ultimo dell'anno (VECCHIO C era l'1/" + anno + "): è il n. 2 (anno e numero tornano al client)");
  r = await O("POST", { azione: "ordine-crea", fornitore: "MULINO", testo: "x" });
  ok(r.json.ordini.find(o => o.fornitore === "MULINO").numero === 3, "il successivo, anche di un altro fornitore, è il n. 3");
  const au = (await pg.query("SELECT etichetta, campi FROM audit WHERE entita='ordine' ORDER BY id DESC LIMIT 1")).rows[0];
  ok(/n\. 3\/\d{4}/.test(au.etichetta) && au.campi.numero.a === "3/" + anno, "il registro modifiche dice il numero dell'ordine (" + au.etichetta + ")");
  await pg.query("INSERT INTO ordine (tenant_id, anno, numero, fornitore, creato) VALUES ('meduza', 2099, 7, 'FUTURO', now())");
  ok(!(await pg.query("SELECT 1 FROM ordine WHERE tenant_id='meduza' AND anno=" + anno + " AND numero=4")).rows.length, "il numero riparte per anno: l'ordine del 2099 (n. 7) non sposta il " + anno);
  let doppio = false;
  try { await pg.query("INSERT INTO ordine (tenant_id, anno, numero, fornitore) VALUES ('meduza', " + anno + ", 1, 'DOPPIO')"); } catch (e) { doppio = true; }
  ok(doppio, "due ordini non possono avere lo stesso numero nello stesso anno (indice unico)");
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Cucina, descrizione: "ALTRO PRODOTTO", fornitore: "MULINO", unita: "KG", quantita: 1 });
  const rr = await Promise.all([O("POST", { azione: "ordine-crea", fornitore: "MULINO", testo: "x" })]);
  ok(rr[0].json.ordini.filter(o => o.fornitore === "MULINO").map(o => o.numero).sort().join() === "3,4", "il successivo è il n. 4 (senza buchi)");

  /* ---- 2. Valerio usa solo la pizzeria */
  come("walter", 1);
  /* due righe nella lista (gli ordini di prima hanno svuotato la lista): una per la pizzeria e una per la cucina */
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "POMODORO PELATO", fornitore: "ORTO SRL", unita: "KG", quantita: 4 });
  await O("POST", { azione: "riga-aggiungi", reparto: ID.Cucina, descrizione: "POMODORO PELATO", fornitore: "ORTO SRL", unita: "KG", quantita: 6 });
  r = await assegna("valerio", [ID.Pizzeria]);
  ok(r.status === 200 && r.json.utenti.find(u => u.username === "valerio").centri.join() === String(ID.Pizzeria), "dalla schermata Accessi il livello 1 assegna: Valerio → Pizzeria (lo stato di Accessi lo porta con la persona)");
  ok(r.json.centri.map(c => c.nome).join() === "Pizzeria,Cucina,Drink", "lo stato di Accessi porta i centri attivi del locale, per costruire le caselle (" + r.json.centri.map(c => c.nome) + ")");
  ok((await assegna("valerio", [ID.Pizzeria])).status === 200 && (await pg.query("SELECT count(*)::int AS n FROM audit WHERE entita='reparto_accesso'")).rows[0].n === 1, "riassegnare lo stesso elenco non sporca il registro");
  const e1 = async (c, cod, m) => { const x = await R("POST", c); ok(x.status === cod, m + " → " + cod + (x.json && x.json.errore ? " («" + x.json.errore + "»)" : "")); };
  const e2 = async (u, rep, cod, m) => { const x = await assegna(u, rep); ok(x.status === cod, m + " → " + cod + (x.json && x.json.errore ? " («" + x.json.errore + "»)" : "")); };
  await e2("nessuno", [ID.Pizzeria], 404, "una persona che non esiste");
  await e2("capo", [ID.Pizzeria], 400, "il livello 1 usa sempre tutti i centri, non ha un elenco");
  await e2("valerio", [99999], 400, "un centro che non esiste");
  await e2("valerio", "tutti", 400, "centri non in elenco");
  await e1({ azione: "accesso", username: "valerio", reparti: [ID.Pizzeria] }, 400, "la vecchia azione di /api/reparti non c'è più: si assegna da Accessi");

  come("valerio", 3);
  r = await R("GET");
  ok(r.json.reparti.length === 1 && r.json.reparti[0].nome === "Pizzeria" && r.json.puo_modificare === false, "Valerio vede solo la Pizzeria e non può gestire i centri");
  await e1({ azione: "reparto", nome: "Nuovo" }, 403, "Valerio non crea centri");
  come("valerio", 3);
  ok((await AC("POST", { azione: "centri_utente", username: "valerio", reparti: [] })).status === 403, "Valerio non si toglie l'elenco da solo: la schermata Accessi è del livello 1");
  r = await O("GET");
  ok(r.json.lista.every(l => l.reparto === ID.Pizzeria) && r.json.lista.length >= 1, "nella lista della spesa vede solo le righe della pizzeria (" + r.json.lista.length + ")");
  ok(r.json.ordini.every(o => o.righe.every(x => x.reparto === ID.Pizzeria)) && r.json.ordini.every(o => o.righe.length), "negli ordini vede solo le righe della pizzeria, e non gli ordini che non lo riguardano (" + r.json.ordini.length + ")");
  r = await O("POST", { azione: "riga-aggiungi", reparto: ID.Pizzeria, descrizione: "FARINA 00", fornitore: "MULINO", unita: "KG", quantita: 10 });
  ok(r.status === 200 && r.json.lista.some(l => l.descrizione === "FARINA 00"), "Valerio aggiunge un prodotto alla lista della pizzeria");
  r = await O("POST", { azione: "riga-aggiungi", reparto: ID.Cucina, descrizione: "FARINA 00", fornitore: "MULINO", unita: "KG", quantita: 10 });
  ok(r.status === 403, "...ma non alla lista della cucina → 403");
  const rigaCucina = (await pg.query("SELECT id FROM lista_riga WHERE reparto_id=$1 LIMIT 1", [ID.Cucina])).rows[0];
  if (rigaCucina) ok((await O("POST", { azione: "riga-togli", id: Number(rigaCucina.id) })).status === 403, "non toglie una riga della cucina → 403");
  ok((await O("POST", { azione: "ordine-crea", fornitore: "MULINO", testo: "x" })).status === 403, "non prepara l'ordine a un fornitore (raccoglie le liste di tutti i centri) → 403");
  ok((await O("POST", { azione: "contatto", fornitore: "MULINO", whatsapp: "333 123 4567" })).status === 200, "il numero WhatsApp di un fornitore resta di tutti");
  const ordA = (await pg.query("SELECT id FROM ordine WHERE fornitore='ROSSI SRL'")).rows[0];
  r = await O("POST", { azione: "consegna", ordine: Number(ordA.id), righe: [{ reparto: ID.Cucina, descrizione: "X", unita: "KG", quantita: 1 }] });
  ok(r.status === 403, "non registra merce arrivata per la cucina → 403");

  come("laura", 2);
  r = await R("GET");
  ok(r.json.reparti.length === 3 && r.json.puo_modificare === true, "Laura, senza elenco, usa tutti i centri e li gestisce");
  r = await O("GET");
  ok(r.json.lista.some(l => l.reparto === ID.Cucina) && r.json.lista.some(l => l.reparto === ID.Pizzeria), "...e vede le liste di tutti");
  come("walter", 1);
  r = await O("GET");
  ok(r.json.lista.some(l => l.reparto === ID.Cucina) && r.json.lista.some(l => l.reparto === ID.Pizzeria), "il livello 1 vede tutto");
  await assegna("valerio", []);
  come("valerio", 3);
  ok((await R("GET")).json.reparti.length === 3, "tolto l'elenco, Valerio torna a usare tutti i centri");
  come("walter", 1);
  await assegna("valerio", [ID.Pizzeria, ID.Drink]);
  await R("POST", { azione: "reparto", id: ID.Drink, attivo: false });
  come("valerio", 3);
  ok((await R("GET")).json.reparti.map(x => x.nome).join() === "Pizzeria,Drink", "un centro archiviato resta nell'elenco (si vede, non si sceglie): " + (await R("GET")).json.reparti.map(x => x.nome));
  /* altro locale */
  await pg.query("INSERT INTO reparto (tenant_id, nome) VALUES ('altro','Reparto altrui')");
  ok(!JSON.stringify((await R("GET")).json).includes("Reparto altrui"), "i centri di un altro locale non compaiono");
  /* D-237 (Walter, 13/11): i centri di TUTTE le societa' nello stesso pannello, e a una persona si assegna «cucina» di una e «pizzeria» dell'altra.
     Ogni societa' ha le sue regole: nessuna spunta in una societa' = in quella usa tutti i suoi centri. */
  come("walter", 1);
  await pg.query("DELETE FROM reparto WHERE tenant_id='altro'");
  await pg.query("INSERT INTO reparto (tenant_id, nome) VALUES ('altro','Cucina Altro'), ('altro','Sala Altro')");
  const IDA = Object.fromEntries((await pg.query("SELECT id, nome FROM reparto WHERE tenant_id='altro'")).rows.map(x => [x.nome, Number(x.id)]));
  await assegna("valerio", []);
  r = await AC("GET");
  ok(r.json.centri.length === 4 && r.json.centri.every(c => c.locale && c.locale_nome), "lo stato di Accessi porta i centri di tutte le societa', ognuno con la sua (" + r.json.centri.map(c => c.locale + ":" + c.nome) + ")");
  const locOrd = r.json.centri.map(c => c.locale).filter((l, i, a) => !i || a[i - 1] !== l);
  ok(locOrd.length === 2 && new Set(locOrd).size === 2, "i centri arrivano raggruppati per societa': ogni societa' e' un blocco unico (" + locOrd.join(" → ") + ")");
  r = await assegna("valerio", [ID.Pizzeria, IDA["Cucina Altro"]]);
  ok(r.status === 200 && r.json.utenti.find(u => u.username === "valerio").centri.slice().sort().join() === [ID.Pizzeria, IDA["Cucina Altro"]].sort().join(),
    "un'unica richiesta assegna a Valerio la pizzeria di una societa' e la cucina dell'altra");
  const righe2 = (await pg.query("SELECT tenant_id, reparto_id FROM reparto_accesso WHERE username='valerio' ORDER BY tenant_id")).rows;
  ok(righe2.length === 2 && righe2.find(x => x.tenant_id === "altro") && Number(righe2.find(x => x.tenant_id === "altro").reparto_id) === IDA["Cucina Altro"]
    && Number(righe2.find(x => x.tenant_id === "meduza").reparto_id) === ID.Pizzeria, "ogni assegnazione e' scritta nella societa' del suo centro");
  ok((await pg.query("SELECT count(*)::int AS n FROM audit WHERE entita='reparto_accesso' AND tenant_id='altro'")).rows[0].n === 1, "e il registro dice chi ha toccato quale societa'");
  /* nella societa' Meduza Valerio vede solo la pizzeria; l'altra societa' ha la sua regola */
  come("valerio", 3);
  ok((await R("GET")).json.reparti.map(x => x.nome).join() === "Pizzeria", "nella societa' Meduza vede solo la Pizzeria");
  SESS = { utente: "valerio", livello: 3, locale: "altro", fonte: "db", permessi: { reparti: true } };
  ok((await R("GET")).json.reparti.map(x => x.nome).join() === "Cucina Altro", "nell'altra societa' vede solo la Cucina");
  come("walter", 1);
  r = await assegna("valerio", [ID.Pizzeria]);
  ok(r.status === 200 && (await pg.query("SELECT count(*)::int AS n FROM reparto_accesso WHERE username='valerio' AND tenant_id='altro'")).rows[0].n === 0, "tolta la spunta in una societa', in quella torna a usare tutti i centri");
  const x1 = await assegna("valerio", [ID.Pizzeria, 999999]);
  ok(x1.status === 400, "un centro che non esiste in nessuna societa' si rifiuta (" + x1.status + ")");
  await pg.query("DELETE FROM reparto WHERE tenant_id='altro'");
  await assegna("valerio", [ID.Pizzeria, ID.Drink]);
  /* senza tabella */
  await pg.exec("DROP TABLE reparto_accesso");
  come("valerio", 3);
  ok((await R("GET")).status === 200 && (await R("GET")).json.reparti.length === 3, "senza la tabella (schema non ancora applicato) tutti vedono tutti i centri e nessuno si blocca");
}

main().then(() => {
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
}).catch(e => { console.error(e); process.exit(1); });
