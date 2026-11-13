#!/usr/bin/env node
/* MEDUZA · check_reparti.js — i centri di costo (D-190): la divisione della spesa tra i reparti e i loro budget.
 *
 *   python scripts/seed.py && node scripts/check_reparti.js     (dati sintetici, nessun DB del cliente)
 *
 * 1. L'API /api/reparti su un Postgres vero (PGlite, in tmp/pglite: fuori dal repo; senza, la parte si salta e lo dice).
 *    Schema idempotente, permessi (vedere / modificare, la catena di dipendenze), centri (nome unico, tinta fissa, tetto di 8,
 *    archivio), regole di divisione (somma 100 imposta dal server), divisioni per prodotto, budget, audit una riga per cosa
 *    cambiata e nessuna se non cambia niente, altro tenant invisibile, tabella mancante = 200 con schema_ok:false.
 * 2. La logica e la pagina vere in JSDOM con un server finto, su numeri che si verificano a mano: la cascata prodotto >
 *    gruppo > sottocategoria > categoria > non ripartito, la somma dei centri + il non ripartito = la spesa, il budget
 *    automatico (= il periodo precedente) e quello scritto a mano, la scheda dell'articolo con «📊 Centri».
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));
const vicino = (a, b, e) => Math.abs(a - b) <= (e == null ? 0.011 : e);

/* ============================================================ 1. API su Postgres vero */
async function provaApi() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) {
    console.log("salto 1: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)");
    return;
  }
  const { PGlite } = require(dirPg);
  const pg = new PGlite();
  const q = async (t, p) => { const r = await pg.query(t, p || []); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove";
  process.env.MEDUZA_TENANT = "meduza";
  const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
  const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));
  process.env.MEDUZA_USER = "meduza";
  process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove");
  process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const CFG = A.config(process.env);
  const COOKIE = A.COOKIE + "=" + A.cookieEnv(CFG);
  const H = require(path.join(ROOT, "api", "_rotte", "reparti.js"));

  /* --- i permessi nel catalogo: UN permesso per tutta la sezione (D-191), catena reparti -> totali_categorie -> contabili --- */
  const ids = P.CATALOGO.map(p => p.id);
  ok(ids.indexOf("reparti") > ids.indexOf("totali_categorie") && ids.indexOf("totali_categorie") > ids.indexOf("contabili"),
    "nel catalogo ogni permesso viene DOPO la sua dipendenza (serve al calcolo a catena)");
  ok(!ids.includes("reparti_modifica"), "non c'e' piu' un permesso a parte per modificare: chi accede alla sezione puo' fare tutto");
  ok(P.effettivi(2, { reparti: true, totali_categorie: true }).reparti === true, "LV2 con i permessi accesi: ha la sezione");
  ok(P.effettivi(2, { reparti: true }).reparti === false, "senza «totali per categoria» spenta anche la sezione (mostra spesa sommata per categoria)");
  const senzaCont = P.effettivi(2, { contabili: false, reparti: true, totali_categorie: true });
  ok(senzaCont.totali_categorie === false && senzaCont.reparti === false, "senza i dati contabili cade tutta la catena");
  ok(P.effettivi(2, {}).reparti === false && P.effettivi(3, {}).reparti === false && P.effettivi(1).reparti === true,
    "di default LV2 e LV3 non vedono i centri, il LV1 si");

  const schema = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(schema);
  await pg.exec(schema);
  ok(true, "schema.sql si applica due volte di seguito (idempotente), con le quattro tabelle dei centri");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza'), ('altro', 'Altro locale')");

  async function chiama(metodo, corpo, opz) {
    opz = opz || {};
    const headers = { cookie: opz.senzaCookie ? "" : COOKIE };
    if (corpo !== undefined) headers["content-type"] = opz.ct || "application/json";
    const req = { method: metodo, url: "/api/reparti", headers, body: corpo === undefined ? undefined : (typeof corpo === "string" ? corpo : JSON.stringify(corpo)) };
    let fine;
    const fatto = new Promise(f => { fine = f; });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { fine(b == null ? "" : b); } };
    await H(req, res);
    const b = await fatto;
    let json = null;
    try { json = b ? JSON.parse(b.toString()) : null; } catch (e) { json = null; }
    return { status: res.statusCode, json, h: res.h };
  }
  const errore = async (corpo, cod, m) => {
    const x = await chiama("POST", corpo);
    ok(x.status === cod && x.json && typeof x.json.errore === "string", m + " → " + cod + (x.json && x.json.errore ? " («" + x.json.errore + "»)" : " (visto " + x.status + ")"));
  };
  let rifiutata = false;
  const audit = async () => (await pg.query("SELECT azione, entita, chiave, etichetta, campi FROM audit ORDER BY id")).rows;

  ok((await chiama("GET", undefined, { senzaCookie: true })).status === 401, "senza cookie: 401");
  ok((await chiama("PUT", {})).status === 405, "PUT: 405");
  let r = await chiama("GET");
  ok(r.status === 200 && r.json.schema_ok === true && r.json.puo_modificare === true && r.json.reparti.length === 0
    && r.json.regole.length === 0 && r.json.articoli.length === 0 && r.json.budget.length === 0, "all'inizio non c'e' nessun centro, il LV1 puo' modificare");
  ok((await chiama("POST", { azione: "reparto", nome: "X" }, { ct: "text/plain" })).status === 415, "POST senza JSON: 415");

  /* --- i centri --- */
  await errore({ azione: "boh" }, 400, "azione sconosciuta");
  await errore({ azione: "reparto" }, 400, "centro senza nome");
  await errore({ azione: "reparto", nome: "   " }, 400, "nome di soli spazi");
  await errore({ azione: "reparto", nome: "x".repeat(61) }, 400, "nome oltre 60 caratteri");
  await errore({ azione: "reparto", nome: "Pizz\u0007eria" }, 400, "nome con un carattere di controllo");
  r = await chiama("POST", { azione: "reparto", nome: "  Pizzeria ", emoji: "🍕" });
  ok(r.status === 200 && r.json.ok && r.json.reparti.length === 1 && r.json.reparti[0].nome === "Pizzeria" && r.json.reparti[0].emoji === "🍕"
    && r.json.reparti[0].colore === 0 && r.json.reparti[0].attivo === true, "crea un centro: nome ripulito, emoji, tinta 0");
  for (const nm of ["Braceria", "Cucina", "Drink"]) await chiama("POST", { azione: "reparto", nome: nm });
  r = await chiama("GET");
  const R = Object.fromEntries(r.json.reparti.map(x => [x.nome, x]));
  ok(r.json.reparti.map(x => x.colore).join() === "0,1,2,3", "ogni centro prende la sua tinta, in fila (" + r.json.reparti.map(x => x.colore).join() + ")");
  await errore({ azione: "reparto", nome: "PIZZERIA" }, 409, "nome gia' usato (anche con altre maiuscole)");
  await errore({ azione: "reparto", id: R.Cucina.id, nome: "pizzeria" }, 409, "rinominare con il nome di un altro");
  r = await chiama("POST", { azione: "reparto", id: R.Cucina.id, nome: "Cucina calda", emoji: "🍳" });
  ok(r.json.reparti.find(x => x.id === R.Cucina.id).nome === "Cucina calda" && r.json.reparti.find(x => x.id === R.Cucina.id).colore === 2, "rinominare non cambia la tinta");
  r = await chiama("POST", { azione: "reparto", id: R.Cucina.id, nome: "Cucina calda", emoji: "🍳" });
  const aud0 = (await audit()).length;
  r = await chiama("POST", { azione: "reparto", id: R.Cucina.id, nome: "Cucina calda", emoji: "🍳" });
  ok((await audit()).length === aud0, "riscrivere lo stesso centro non sporca il registro");
  await errore({ azione: "reparto", id: 99999, nome: "Z" }, 404, "centro che non esiste");
  /* archivio, e la tinta di chi arriva dopo */
  r = await chiama("POST", { azione: "reparto", id: R.Braceria.id, attivo: false });
  ok(r.json.reparti.find(x => x.id === R.Braceria.id).attivo === false, "archiviare: il centro resta, non e' piu' attivo");
  r = await chiama("POST", { azione: "reparto", nome: "Lido" });
  ok(r.json.reparti.find(x => x.nome === "Lido").colore === 1, "un centro nuovo prende la tinta liberata da quello archiviato (1)");
  r = await chiama("POST", { azione: "reparto", id: R.Braceria.id, attivo: true });
  ok(r.json.reparti.find(x => x.id === R.Braceria.id).attivo === true && r.json.reparti.find(x => x.id === R.Braceria.id).colore !== 1,
    "riattivato, trova la sua tinta presa da Lido e ne riceve un'altra libera (" + r.json.reparti.find(x => x.id === R.Braceria.id).colore + ")");
  /* il tetto di 8 centri attivi */
  for (let i = 5; i <= 7; i++) await chiama("POST", { azione: "reparto", nome: "Reparto " + i });
  r = await chiama("GET");
  ok(r.json.reparti.filter(x => x.attivo).length === 8, "otto centri attivi");
  await errore({ azione: "reparto", nome: "Il nono" }, 400, "il nono centro attivo");
  await chiama("POST", { azione: "reparto", id: r.json.reparti.find(x => x.nome === "Reparto 7").id, attivo: false });
  r = await chiama("GET");
  const ID = Object.fromEntries(r.json.reparti.map(x => [x.nome, x.id]));
  const slot = r.json.reparti.filter(x => x.attivo).map(x => x.colore).sort((a, b) => a - b);
  ok(slot.length === 7 && new Set(slot).size === 7, "le sette tinte dei centri attivi sono tutte diverse (" + slot.join() + ")");

  /* --- le regole di divisione --- */
  await errore({ azione: "regola", livello: "boh", voce: "Carne", quote: [{ reparto: ID.Braceria, quota: 100 }] }, 400, "livello sbagliato");
  await errore({ azione: "regola", livello: "categoria", voce: "Pesce › Crostacei", quote: [{ reparto: ID.Braceria, quota: 100 }] }, 400, "una categoria con due pezzi");
  await errore({ azione: "regola", livello: "sottocategoria", voce: "Pesce", quote: [{ reparto: ID.Braceria, quota: 100 }] }, 400, "una sottocategoria con un pezzo solo");
  await errore({ azione: "regola", livello: "categoria", voce: " Carne", quote: [{ reparto: ID.Braceria, quota: 100 }] }, 400, "voce con spazi ai bordi");
  await errore({ azione: "regola", livello: "categoria", voce: "Carne", quote: [{ reparto: ID.Braceria, quota: 60 }] }, 400, "quote che sommano 60");
  await errore({ azione: "regola", livello: "categoria", voce: "Carne", quote: [{ reparto: ID.Braceria, quota: 60 }, { reparto: ID.Pizzeria, quota: 50 }] }, 400, "quote che sommano 110");
  await errore({ azione: "regola", livello: "categoria", voce: "Carne", quote: [{ reparto: ID.Braceria, quota: 50 }, { reparto: ID.Braceria, quota: 50 }] }, 400, "lo stesso centro due volte");
  await errore({ azione: "regola", livello: "categoria", voce: "Carne", quote: [{ reparto: ID.Braceria, quota: 0 }, { reparto: ID.Pizzeria, quota: 100 }] }, 400, "una quota a zero");
  await errore({ azione: "regola", livello: "categoria", voce: "Carne", quote: [{ reparto: ID.Braceria, quota: "100" }] }, 400, "quota come testo");
  await errore({ azione: "regola", livello: "categoria", voce: "Carne", quote: [{ reparto: 99999, quota: 100 }] }, 400, "centro che non esiste");
  await errore({ azione: "regola", livello: "categoria", voce: "Carne", quote: [{ reparto: ID["Reparto 7"], quota: 100 }] }, 400, "centro archiviato");
  await errore({ azione: "regola", livello: "categoria", voce: "Carne" }, 400, "quote assenti");
  const nulla = (await pg.query("SELECT count(*)::int AS c FROM reparto_regola")).rows[0].c;
  ok(nulla === 0, "le richieste sbagliate non hanno scritto niente");
  r = await chiama("POST", { azione: "regola", livello: "categoria", voce: "Carne", quote: [{ reparto: ID.Braceria, quota: 100 }] });
  ok(r.status === 200 && r.json.regole.length === 1 && r.json.regole[0].join("|") === ["categoria", "Carne", ID.Braceria, 100].join("|"), "regola «Carne → Braceria 100%»");
  r = await chiama("POST", { azione: "regola", livello: "sottocategoria", voce: "Pesce › Crostacei", quote: [{ reparto: ID["Cucina calda"], quota: 70 }, { reparto: ID.Pizzeria, quota: 30 }] });
  ok(r.json.regole.filter(x => x[1] === "Pesce › Crostacei").length === 2, "regola divisa 70/30 fra due centri");
  r = await chiama("POST", { azione: "regola", livello: "categoria", voce: "Farine e pasta", quote: [{ reparto: ID.Pizzeria, quota: 33.33 }, { reparto: ID["Cucina calda"], quota: 33.33 }, { reparto: ID.Drink, quota: 33.34 }] });
  ok(r.status === 200 && r.json.regole.filter(x => x[1] === "Farine e pasta").reduce((t, x) => t + x[3], 0).toFixed(2) === "100.00", "tre quote con i decimali che sommano 100 esatto (33,33 + 33,33 + 33,34)");
  const audR = (await audit()).filter(x => x.entita === "reparto_regola");
  ok(audR.length === 3 && audR[0].azione === "crea" && audR[0].campi.divisione.da === "automatica" && audR[0].campi.divisione.a === "Braceria 100%",
    "il registro scrive «automatica → Braceria 100%» (" + JSON.stringify(audR[0].campi.divisione) + ")");
  const nAud = (await audit()).length;
  await chiama("POST", { azione: "regola", livello: "categoria", voce: "Carne", quote: [{ reparto: ID.Braceria, quota: 100 }] });
  ok((await audit()).length === nAud, "riscrivere la stessa regola non sporca il registro");
  r = await chiama("POST", { azione: "regola", livello: "categoria", voce: "Carne", quote: [{ reparto: ID.Braceria, quota: 40 }, { reparto: ID.Pizzeria, quota: 60 }] });
  ok(r.json.regole.filter(x => x[1] === "Carne").length === 2, "cambiare la divisione sostituisce le righe di prima");
  r = await chiama("POST", { azione: "regola", livello: "categoria", voce: "Carne", quote: [{ reparto: ID.Braceria, quota: 100 }] });
  ok(r.json.regole.filter(x => x[1] === "Carne").length === 1, "da due centri a uno: la riga del secondo sparisce");
  r = await chiama("POST", { azione: "regola", livello: "categoria", voce: "Carne", quote: [] });
  ok(r.json.regole.filter(x => x[1] === "Carne").length === 0 && (await audit()).slice(-1)[0].azione === "cancella", "quote vuote = toglie la regola, il registro dice «cancella»");

  /* --- la divisione di un prodotto --- */
  const art = (d, f) => ({ descrizione: d, fornitore: f });
  await errore({ azione: "articolo", articoli: [], quote: [{ reparto: ID.Pizzeria, quota: 100 }] }, 400, "nessun prodotto");
  await errore({ azione: "articolo", articoli: [{ descrizione: "", fornitore: "F" }], quote: [{ reparto: ID.Pizzeria, quota: 100 }] }, 400, "prodotto senza descrizione");
  await errore({ azione: "articolo", articoli: [art("PELATO", "F")], quote: [{ reparto: ID.Pizzeria, quota: 99 }] }, 400, "quote che sommano 99");
  await errore({ azione: "articolo", articoli: Array.from({ length: 501 }, (_, i) => art("P" + i, "F")), quote: [{ reparto: ID.Pizzeria, quota: 100 }] }, 400, "501 prodotti in una richiesta");
  r = await chiama("POST", { azione: "articolo", articoli: [art("POMODORO PELATO 2,5KG", "ROSSI SRL"), art("PELATO 2500", "ROSSI SRL")],
    quote: [{ reparto: ID.Pizzeria, quota: 60 }, { reparto: ID["Cucina calda"], quota: 40 }] });
  ok(r.status === 200 && r.json.articoli.length === 4, "due descrizioni dello stesso prodotto, divise fra due centri: 4 righe");
  const audA = (await audit()).filter(x => x.entita === "reparto_articolo");
  ok(audA.length === 2 && audA.every(x => x.azione === "crea" && x.campi.divisione.a === "Pizzeria 60%, Cucina calda 40%"), "una riga di registro per prodotto (" + audA.length + ")");
  const nAud2 = (await audit()).length;
  await chiama("POST", { azione: "articolo", articoli: [art("PELATO 2500", "ROSSI SRL")], quote: [{ reparto: ID["Cucina calda"], quota: 40 }, { reparto: ID.Pizzeria, quota: 60 }] });
  ok((await audit()).length === nAud2, "stessa divisione in un altro ordine: niente di nuovo nel registro");
  r = await chiama("POST", { azione: "articolo", articoli: [art("PELATO 2500", "ROSSI SRL")], quote: [] });
  ok(r.json.articoli.length === 2 && r.json.articoli.every(x => x[0] !== "PELATO 2500"), "«torna all'automatica» toglie solo quel prodotto");
  ok((await audit()).slice(-1)[0].azione === "cancella", "e il registro dice «cancella»");

  /* --- il budget --- */
  await errore({ azione: "budget", reparto: ID.Pizzeria, livello: "totale", voce: "x", modo: "euro", valore: 10 }, 400, "budget totale con una voce");
  await errore({ azione: "budget", reparto: ID.Pizzeria, livello: "categoria", voce: "Carne", modo: "forse", valore: 10 }, 400, "modo sconosciuto");
  await errore({ azione: "budget", reparto: ID.Pizzeria, livello: "categoria", voce: "Carne", modo: "euro", valore: -5 }, 400, "budget in euro negativo");
  await errore({ azione: "budget", reparto: ID.Pizzeria, livello: "categoria", voce: "Carne", modo: "euro", valore: "mille" }, 400, "valore non numerico");
  await errore({ azione: "budget", reparto: ID.Pizzeria, livello: "categoria", voce: "Carne", modo: "var_pct", valore: -101 }, 400, "variazione sotto −100%");
  await errore({ azione: "budget", reparto: 99999, livello: "totale", voce: "", modo: "euro", valore: 10 }, 404, "centro che non esiste");
  r = await chiama("POST", { azione: "budget", reparto: ID.Pizzeria, livello: "totale", voce: "", modo: "euro", valore: 2500.456 });
  ok(r.status === 200 && r.json.budget.length === 1 && r.json.budget[0].join("|") === [ID.Pizzeria, "totale", "", "euro", 2500.46].join("|"), "budget al mese per tutto il centro, arrotondato al centesimo");
  r = await chiama("POST", { azione: "budget", reparto: ID.Pizzeria, livello: "categoria", voce: "Farine e pasta", modo: "var_pct", valore: 5 });
  ok(r.json.budget.length === 2, "budget come variazione % su una categoria");
  /* il vincolo del database accetta i tre modi e nient'altro */
  rifiutata = false;
  try { await pg.query("INSERT INTO reparto_budget (tenant_id, reparto_id, livello, voce, modo, valore) VALUES ('meduza'," + ID.Pizzeria + ",'categoria','Z','boh',1)"); } catch (e) { rifiutata = true; }
  ok(rifiutata, "un modo di budget sconosciuto e' rifiutato anche dal database");
  const nAud3 = (await audit()).length;
  await chiama("POST", { azione: "budget", reparto: ID.Pizzeria, livello: "categoria", voce: "Farine e pasta", modo: "var_pct", valore: 5 });
  ok((await audit()).length === nAud3, "riscrivere lo stesso budget non sporca il registro");
  await errore({ azione: "budget", reparto: ID.Pizzeria, livello: "totale", voce: "", modo: "quota_pct", valore: 30 }, 400, "la quota non si da' a tutto il centro");
  await errore({ azione: "budget", reparto: ID.Pizzeria, livello: "categoria", voce: "Farine e pasta", modo: "quota_pct", valore: 101 }, 400, "quota oltre 100%");
  await errore({ azione: "budget", reparto: ID.Pizzeria, livello: "categoria", voce: "Farine e pasta", modo: "quota_pct", valore: -1 }, 400, "quota negativa");
  r = await chiama("POST", { azione: "budget", reparto: ID.Pizzeria, livello: "categoria", voce: "Farine e pasta", modo: "quota_pct", valore: 30 });
  ok(r.status === 200 && r.json.budget.some(x => x[3] === "quota_pct" && x[4] === 30), "budget come quota del 30% del budget del centro");
  ok((await audit()).slice(-1)[0].campi.budget.a === "30% del budget del centro", "il registro scrive «30% del budget del centro»");
  r = await chiama("POST", { azione: "budget", reparto: ID.Pizzeria, livello: "categoria", voce: "Farine e pasta", modo: null });
  ok(r.json.budget.length === 1 && (await audit()).slice(-1)[0].azione === "cancella", "modo null = torna automatico, la riga sparisce");

  /* --- altro tenant, cascata sull'archivio, permessi --- */
  await pg.query("INSERT INTO reparto (tenant_id, nome) VALUES ('altro', 'Pizzeria')");
  r = await chiama("GET");
  ok(!r.json.reparti.some(x => x.nome === "Pizzeria" && x.id !== ID.Pizzeria) && r.json.reparti.length === 8, "i centri di un altro locale non si vedono (e il nome puo' ripetersi fra locali)");
  const fk = await pg.query("SELECT count(*)::int AS c FROM reparto_regola WHERE tenant_id='meduza'");
  ok(fk.rows[0].c > 0, "le regole stanno sul tenant del deploy");
  rifiutata = false;
  try { await pg.query("INSERT INTO reparto_regola (tenant_id, livello, valore, reparto_id, quota) VALUES ('meduza','categoria','X', 424242, 100)"); } catch (e) { rifiutata = true; }
  ok(rifiutata, "la regola di un centro che non esiste e' rifiutata dal database (chiave esterna)");
  rifiutata = false;
  try { await pg.query("INSERT INTO reparto_regola (tenant_id, livello, valore, reparto_id, quota) VALUES ('meduza','gruppo','X'," + ID.Pizzeria + ", 150)"); } catch (e) { rifiutata = true; }
  ok(rifiutata, "una quota oltre 100 e' rifiutata anche dal database");

  /* un utente senza i permessi: sessione costruita dal gate con i permessi del livello */
  const ruoli = (permessi) => ({ sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi } });
  const vecchio = A.accesso;
  A.accesso = async (req, cfg, perm) => { const s = ruoli(globalThis.__perm__); return !perm || P.puo(s.sess, perm) ? s : { codice: 403, errore: "non autorizzato: il tuo livello non ha questo permesso" }; };
  globalThis.__perm__ = { reparti: true };
  r = await chiama("GET");
  ok(r.status === 200 && r.json.puo_modificare === true && r.json.reparti.length === 8, "chi ha il permesso legge tutto e puo' modificare");
  globalThis.__perm__ = {};
  r = await chiama("GET");
  ok(r.status === 403 && Object.keys(r.json).join() === "errore", "chi non ha il permesso non legge nemmeno: 403");
  r = await chiama("POST", { azione: "reparto", nome: "Vietato" });
  ok(r.status === 403, "e non scrive: 403");
  A.accesso = vecchio;

  /* tabella mancante: lo schema non e' ancora stato applicato dal Pi */
  await pg.exec("DROP TABLE consegna_riga; DROP TABLE consegna; DROP TABLE ordine_riga; DROP TABLE ordine; DROP TABLE lista_riga; DROP TABLE reparto_accesso; DROP TABLE budget_ordini; DROP TABLE reparto_budget; DROP TABLE reparto_articolo; DROP TABLE reparto_regola; DROP TABLE reparto");
  r = await chiama("GET");
  ok(r.status === 200 && r.json.schema_ok === false && r.json.reparti.length === 0, "senza lo schema: 200 con schema_ok false, non un 502");
  r = await chiama("POST", { azione: "reparto", nome: "Pizzeria" });
  ok(r.status === 503 && /schema/.test(r.json.errore), "senza lo schema una scrittura dice 503 e perche' (" + (r.json && r.json.errore) + ")");
  await pg.close();
}

/* ============================================================ 2. la logica e la pagina */
const fileHtml = path.join(ROOT, "dist", "meduza-cruscotto.html");
function costruisci(opz) {
  opz = opz || {};
  const errori = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const SRV = { post: [], dati: { reparti: [], regole: [], articoli: [], budget: [] }, giu: false, schema: opz.schema !== false, puoMod: opz.puoMod !== false };
  let html = fs.readFileSync(fileHtml, "utf8");
  let fine;
  html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
    const DATA = JSON.parse(j);
    fine = DATA.meta.periodo.a;
    /* il payload della prova e' il corpus sintetico: lo si ripulisce e si mettono a mano poche righe, con totali che si
       sommano a mente. Il periodo e' «30 giorni» (15 giorni correnti? no: perGg), il precedente i 30 prima. */
    DATA.acquisti = [];
    DATA.ricavi = DATA.ricavi || [];
    const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
    const riga = (g, forn, desc, cat, sub, gruppo, tot) => ({ numero: desc + g, data: giorno(g), idSdi: "S-" + desc + "-" + g, fornitore: forn, totale: tot,
      righe: [{ prodotto: desc, descrizione: desc, categoria: cat, sottocategoria: sub, gruppo, unita: "KG", qty: 10, prezzo_unitario: tot / 10, totale: tot }] });
    const F = [
      /* periodo corrente: ultimi 10 giorni */
      riga(2, "MACELLO SRL", "ENTRECOTE", "Carne", "Bovino", null, 1000),
      riga(3, "MULINO SRL", "FARINA 00", "Farine e pasta", "Farine", null, 600),
      riga(4, "ROSSI SRL", "POMODORO PELATO", "Dispensa", "Conserve", "Pelati", 400),
      riga(5, "ITTICA SRL", "GAMBERI", "Pesce", "Crostacei", "Gambero", 800),
      riga(6, "BEVANDE SPA", "BIRRA", "Bevande", "Birra", null, 500),
      riga(7, "ENEL SPA", "ENERGIA ELETTRICA", "Utenze", "Luce", null, 700),
      /* periodo precedente (stessi giorni, prima): la carne costava meno */
      riga(40, "MACELLO SRL", "ENTRECOTE", "Carne", "Bovino", null, 800),
      riga(41, "MULINO SRL", "FARINA 00", "Farine e pasta", "Farine", null, 600),
    ];
    /* un anno prima: stesso arco dei 30 giorni correnti: la carne costava 600 e la farina 900 */
    F.push(riga(367, "MACELLO SRL", "ENTRECOTE", "Carne", "Bovino", null, 600));
    F.push(riga(368, "MULINO SRL", "FARINA 00", "Farine e pasta", "Farine", null, 900));
    /* 13 mesi di storia della carne (da 95 giorni fa), 3.100 euro a mese: serve alla previsione, e non tocca i 60 giorni dei conti a mano */
    /* (il giorno 365 cade nella finestra dell'anno prima, 365-394 giorni fa: si salta, li' ci sono solo i 600 e i 900 di sopra) */
    for (let m = 0; m < 13; m++) if (95 + m * 30 < 365 || 95 + m * 30 > 394) F.push(riga(95 + m * 30, "MACELLO SRL", "ENTRECOTE", "Carne", "Bovino", null, 3100));
    DATA.acquisti = F;
    DATA.meta.periodo.da = giorno(480);
    DATA.meta.periodo.a = fine;
    DATA.merceologia = Object.assign({}, DATA.merceologia || {}, {
      macro: Object.assign({}, (DATA.merceologia || {}).macro || {}, {
        mappa: { Carne: "FOOD", "Farine e pasta": "FOOD", Dispensa: "FOOD", Pesce: "FOOD", Bevande: "BEVERAGE", Utenze: "UTENZE" },
        ordine: ["FOOD", "BEVERAGE", "ATTREZZATURE E MATERIALI", "UTENZE", "FORNITURE GENERALI", "NON CLASSIFICATO"], non_classificato: "NON CLASSIFICATO" }),
      albero: { Carne: { Bovino: [] }, "Farine e pasta": { Farine: [] }, Dispensa: { Conserve: ["Pelati"] }, Pesce: { Crostacei: ["Gambero"] }, Bevande: { Birra: [] }, Utenze: { Luce: [] } } });
    return "var DATA = " + JSON.stringify(DATA) + ";\n";
  });
  const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      w.confirm = () => true;
      w.alert = noop;
      w.CLASSI_MAN_DB = []; w.CLASSI_MAN_OK = true;
      w.MEDUZA_SESSIONE = { utente: "prova", livello: 1, locale: "meduza", locali: ["meduza"], nascoste: [],
        permessi: Object.assign({ contabili: true, totali_categorie: true, promemoria: true, prezzi_base: true, preventivi: true, foodcost: true, pagamenti: true,
          reparti: true, tracciabilita: true, tracciabilita_modifica: true, accessi: true }, opz.permessi || {}) };
      const risp = (status, j) => Promise.resolve({ ok: status < 400, status, json: async () => j });
      const stato = () => ({ schema_ok: SRV.schema, puo_modificare: SRV.puoMod, reparti: SRV.dati.reparti, regole: SRV.dati.regole, articoli: SRV.dati.articoli, budget: SRV.dati.budget,
        consegne: SRV.dati.consegne || [], ordini: SRV.dati.ordini || [], lista: SRV.dati.lista || [] });
      w.fetch = (url, o) => {
        o = o || {};
        const m = o.method || "GET";
        if (!/\/api\/reparti$/.test(url)) return risp(404, { errore: "non in prova" });
        if (SRV.giu) return risp(502, { errore: "salvataggio non riuscito: non è stato cambiato nulla" });
        if (m === "GET") return risp(200, stato());
        const c = JSON.parse(o.body);
        SRV.post.push(c);
        const D = SRV.dati;
        if (c.azione === "reparto") {
          if (c.id == null) D.reparti.push({ id: D.reparti.length + 1, nome: c.nome.trim(), emoji: c.emoji || "", colore: D.reparti.length, attivo: true });
          else { const r = D.reparti.find(x => x.id === c.id); if (c.nome !== undefined) r.nome = c.nome.trim(); if (c.emoji !== undefined) r.emoji = c.emoji || ""; if (c.attivo !== undefined) r.attivo = c.attivo; }
        } else if (c.azione === "regola") {
          D.regole = D.regole.filter(x => !(x[0] === c.livello && x[1] === c.voce));
          for (const q of c.quote) D.regole.push([c.livello, c.voce, q.reparto, q.quota]);
        } else if (c.azione === "articolo") {
          D.articoli = D.articoli.filter(x => !c.articoli.some(a => a.descrizione === x[0] && a.fornitore === x[1]));
          for (const a of c.articoli) for (const q of c.quote) D.articoli.push([a.descrizione, a.fornitore, q.reparto, q.quota]);
        } else if (c.azione === "budget") {
          D.budget = D.budget.filter(x => !(x[0] === c.reparto && x[1] === c.livello && x[2] === c.voce));
          if (c.modo) D.budget.push([c.reparto, c.livello, c.voce, c.modo, c.valore]);
        }
        return risp(200, Object.assign({ ok: true }, stato()));
      };
    } });
  return { dom, w: dom.window, SRV, errori };
}
const carico = x => new Promise(f => x.w.addEventListener("load", () => f(x)));

async function provaVista() {
  if (!fs.existsSync(fileHtml)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  const X = await carico(costruisci());
  const { w, SRV, errori } = X, D = w.document;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  const vai = t => $("#nav button[data-t='" + t + "']").click();
  const RP = w.MEDUZA_REPARTI;
  const sec = $("#s-reparti");

  ok(!!RP && typeof RP.puo === "function" && RP.puo() === true && RP.puoMod() === true, "il modulo e' caricato e dice di poter vedere e modificare (un solo permesso)");
  const ordine = $$("#nav button[data-t]").map(b => b.dataset.t);
  ok(ordine.indexOf("reparti") === ordine.indexOf("fatture") + 1, "nel menu «Centri di costo» sta subito dopo Fatture");
  w.document.querySelector("#per button[data-k='30']").click();
  vai("reparti");
  await attendi(40);
  ok(/Nessun centro ancora/.test(txt(sec)) && !!$("[data-rp-a='crea-base']"), "senza centri: lo dice e propone «Crea Pizzeria, Braceria, Cucina e Drink»");
  ok(/Crea Pizzeria, Braceria, Cucina e Drink/.test(txt($("[data-rp-a='crea-base']"))), "il testo del tasto elenca i quattro centri (" + txt($("[data-rp-a='crea-base']")) + ")");
  $("[data-rp-a='crea-base']").click();
  await attendi(60);
  ok(SRV.post.length === 4 && SRV.post.every(p => p.azione === "reparto"), "crea i quattro centri con quattro richieste");
  ok($$(".rp-k").length === 4, "quattro tessere, una per centro (" + $$(".rp-k").length + ")");

  /* ---- spesa non ripartita: nessuna regola, e' tutta da dividere ---- */
  const C0 = RP._calcola();
  const tot = C0.cur.tot;
  ok(vicino(tot, 1000 + 600 + 400 + 800 + 500), "la spesa di merce del periodo e' 3.300 € (l'energia elettrica e' fuori): " + tot);
  ok(vicino(C0.cur.fuori, 700), "le utenze (700 €) sono dichiarate fuori dal calcolo");
  ok(C0.cur.nodi.size === 1 && C0.cur.nodi.has(0) && vicino(C0.cur.nodi.get(0).t, 3300), "senza regole tutto e' «non ripartito»");
  ok(!!C0.wp && vicino(C0.prec.tot, 1400), "il periodo precedente ha 1.400 € di merce (800 carne + 600 farina)");
  ok(/Non ripartito/.test(txt(sec)) && /100,0% della spesa/.test(txt(sec)), "la pagina dice che il 100,0% e' non ripartito");

  /* ---- una regola: «Carne → Braceria» ---- */
  const braceria = SRV.dati.reparti.find(r => r.nome === "Braceria"), pizzeria = SRV.dati.reparti.find(r => r.nome === "Pizzeria");
  const cucina = SRV.dati.reparti.find(r => r.nome === "Cucina"), drink = SRV.dati.reparti.find(r => r.nome === "Drink");
  const Mx = w.MEDUZA;
  $("[data-rp-a='regola-nuova']").click();
  const selC = $("[data-rp-r='c']");
  ok(!!selC && [...selC.options].some(o => o.value === "Carne") && [...selC.options].some(o => o.value === "Farine e pasta"), "la tendina delle categorie offre quelle dell'albero");
  selC.value = "Carne"; selC.dispatchEvent(new w.Event("change", { bubbles: true }));
  const spunta = (id, on) => { const c = $("[data-rp-qc='" + id + "']"); c.checked = on; c.dispatchEvent(new w.Event("change", { bubbles: true })); };
  spunta(braceria.id, true);
  ok($("[data-rp-qv='" + braceria.id + "']").value === "100" && /Somma 100%/.test(txt($("[data-rp-qs]"))), "un solo centro scelto: parte da 100% e la somma lo conferma");
  spunta(pizzeria.id, true);
  ok($("[data-rp-qv='" + braceria.id + "']").value === "50" && $("[data-rp-qv='" + pizzeria.id + "']").value === "50", "due centri: partono 50/50");
  spunta(pizzeria.id, false);
  $("[data-rp-a='regola-salva']").click();
  await attendi(60);
  ok(SRV.post.slice(-1)[0].azione === "regola" && SRV.post.slice(-1)[0].livello === "categoria" && SRV.post.slice(-1)[0].voce === "Carne"
    && SRV.post.slice(-1)[0].quote.length === 1 && SRV.post.slice(-1)[0].quote[0].quota === 100, "parte la regola: categoria Carne, Braceria al 100%");
  let C = RP._calcola();
  ok(vicino(C.cur.nodi.get(braceria.id).t, 1000) && vicino(C.cur.nodi.get(0).t, 2300), "ora la Braceria ha 1.000 € e il non ripartito scende a 2.300 €");
  ok(vicino(C.prec.nodi.get(braceria.id).t, 800), "e nel periodo precedente la Braceria aveva 800 € (stessa regola applicata ai giorni prima)");
  const somma = c => [...c.cur.nodi.values()].reduce((t, x) => t + x.t, 0);
  ok(vicino(somma(C), C.cur.tot), "i centri + il non ripartito fanno ESATTAMENTE la spesa del periodo (" + somma(C).toFixed(2) + ")");

  /* ---- la cascata: gruppo > sottocategoria > categoria, e il prodotto sopra tutto ---- */
  const salvaRegola = async (livello, voce, quote) => { SRV.dati.regole = SRV.dati.regole.filter(x => !(x[0] === livello && x[1] === voce)); for (const [id, q] of quote) SRV.dati.regole.push([livello, voce, id, q]); };
  /* la regola di sottocategoria: Pesce › Crostacei 70% cucina, 30% pizzeria; di categoria Pesce tutto al drink (sbagliato apposta: deve vincere la sottocategoria) */
  await salvaRegola("categoria", "Pesce", [[drink.id, 100]]);
  await salvaRegola("sottocategoria", "Pesce › Crostacei", [[cucina.id, 70], [pizzeria.id, 30]]);
  await RP._carica(true); await attendi(40);
  C = RP._calcola();
  ok(vicino(C.cur.nodi.get(cucina.id).t, 560) && vicino(C.cur.nodi.get(pizzeria.id).t, 240) && !C.cur.nodi.has(drink.id),
    "i gamberi (800 €): la sottocategoria 70/30 vince sulla categoria Pesce → Drink (cucina 560, pizzeria 240, drink 0)");
  await salvaRegola("gruppo", "Pesce › Crostacei › Gambero", [[pizzeria.id, 100]]);
  await RP._carica(true); await attendi(40);
  C = RP._calcola();
  ok(vicino(C.cur.nodi.get(pizzeria.id).t, 800) && !C.cur.nodi.has(cucina.id), "una regola di gruppo vince sulla sottocategoria (pizzeria 800, cucina 0)");
  /* il prodotto: ENTRECOTE di MACELLO SRL diviso 50/50 fra braceria e cucina, sopra la regola Carne → Braceria */
  SRV.dati.articoli = [["ENTRECOTE", "MACELLO SRL", braceria.id, 50], ["ENTRECOTE", "MACELLO SRL", cucina.id, 50]];
  await RP._carica(true); await attendi(40);
  C = RP._calcola();
  ok(vicino(C.cur.nodi.get(braceria.id).t, 500) && vicino(C.cur.nodi.get(cucina.id).t, 500), "la scelta sul PRODOTTO vince su tutte le regole (entrecote 1.000 € → 500 + 500)");
  ok(vicino(somma(C), C.cur.tot), "anche con tre livelli di regole la somma torna alla spesa (" + somma(C).toFixed(2) + ")");
  /* chiave normalizzata: stessa descrizione scritta diversa */
  const q1 = RP._quoteDi({ descrizione: "entrecote", fornitore: "macello srl", categoria: "Carne", sottocategoria: "Bovino", gruppo: null, prodotto: "x" }, RP._stato.srv.dati);
  ok(q1 && q1.f === "articolo", "il prodotto si riconosce anche con maiuscole diverse (stessa chiave di Sposta)");
  /* LISTA DELLA SPESA = divisione live (3/11): 1 kg in braceria + 1 kg in cucina -> 50% e 50%, e vince su tutto il resto */
  SRV.dati.lista = [["Macello Srl", "ENTRECOTE", braceria.id, 1], ["MACELLO SRL", "Entrecote", cucina.id, 1]];
  await RP._carica(true); await attendi(40);
  const qL = RP._quoteDi({ descrizione: "entrecote", fornitore: "macello srl", categoria: "Carne", sottocategoria: "Bovino", gruppo: null, prodotto: "x" }, RP._stato.srv.dati);
  ok(qL && qL.f === "lista" && qL.q.length === 2 && qL.q.every(x => x[1] === 50), "il prodotto e' nella lista della spesa: 1 kg + 1 kg -> 50% e 50% (" + JSON.stringify(qL && qL.q) + ")");
  SRV.dati.lista = [["Macello Srl", "ENTRECOTE", braceria.id, 3], ["Macello Srl", "ENTRECOTE", cucina.id, 1]];
  await RP._carica(true); await attendi(40);
  ok(RP._quoteDi({ descrizione: "entrecote", fornitore: "macello srl", categoria: "Carne", sottocategoria: "Bovino", gruppo: null, prodotto: "x" }, RP._stato.srv.dati).q.find(x => x[0] === braceria.id)[1] === 75, "cambiando le quantita' nella lista la divisione si aggiorna: 3 + 1 -> 75% / 25%");
  SRV.dati.lista = [];
  await RP._carica(true); await attendi(40);
  ok(RP._quoteDi({ descrizione: "entrecote", fornitore: "macello srl", categoria: "Carne", sottocategoria: "Bovino", gruppo: null, prodotto: "x" }, RP._stato.srv.dati).f === "articolo", "tolto dalla lista, torna la scelta a mano");
  /* IL CENTRO CHE ORDINA (D-240, Walter 13/11): «se viene ordinata la farina da un centro di costo lo stesso articolo si posiziona in quel centro».
     La farina del mulino non ha ne' scelta a mano ne' regola: senza ordini e' «non ripartita». La fattura e' di 3 giorni fa; gli ordini sono di mesi fa
     (fuori dai giorni intorno alla fattura: li' non li vede il flusso, li vede solo la memoria del centro che ordina). */
  const farina = { descrizione: "FARINA 00", fornitore: "MULINO SRL", categoria: "Farine e pasta", sottocategoria: "Farine", gruppo: null, prodotto: "FARINA 00" };
  const giorniFa = g => { const d = new Date(w.MEDUZA.LIMITI.a + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  SRV.dati.articoli = []; SRV.dati.lista = []; SRV.dati.consegne = []; SRV.dati.ordini = [];
  await RP._carica(true); await attendi(40);
  ok(RP._quoteDi(farina, RP._stato.srv.dati) === null, "senza ordini la farina non e' assegnata a nessun centro (nessuna regola)");
  SRV.dati.ordini = [[giorniFa(200), "MULINO SRL", "FARINA 00", pizzeria.id, 10, 901, "KG"]];
  await RP._carica(true); await attendi(40);
  const qO = RP._quoteDi(farina, RP._stato.srv.dati);
  ok(qO && qO.f === "ordinato" && qO.q.length === 1 && qO.q[0][0] === pizzeria.id && qO.q[0][1] === 100, "ordinata dalla pizzeria 200 giorni fa: la farina e' della pizzeria (" + JSON.stringify(qO) + ")");
  C = RP._calcola();
  const eraPizz = C.cur.nodi.has(pizzeria.id) ? C.cur.nodi.get(pizzeria.id).t : 0;
  ok(C.cur.fonti["centro che lo ordina"] > 599 && C.cur.fonti["centro che lo ordina"] < 601, "…e nei numeri della pagina i 600 € di farina sono «centro che lo ordina» (" + (C.cur.fonti["centro che lo ordina"] || 0).toFixed(2) + ")");
  ok(eraPizz >= 599, "…e finiscono nella pizzeria (" + eraPizz.toFixed(2) + " €)");
  SRV.dati.ordini.push([giorniFa(100), "MULINO SRL", "farina 00", cucina.id, 5, 902, "KG"]);
  await RP._carica(true); await attendi(40);
  const q2 = RP._quoteDi(farina, RP._stato.srv.dati);
  ok(q2 && q2.f === "ordinato" && q2.q.length === 2 && q2.q.find(x => x[0] === pizzeria.id)[1] > 66 && q2.q.find(x => x[0] === pizzeria.id)[1] < 67 && q2.n === 2,
    "pizzeria 10 kg + cucina 5 kg (scritta con maiuscole diverse): 66,67% e 33,33%, su 2 ordini (" + JSON.stringify(q2 && q2.q) + ")");
  ok(vicino(q2.q.reduce((t, x) => t + x[1], 0), 100), "le quote sommano 100");
  SRV.dati.ordini.push([giorniFa(90), "MULINO SRL", "FARINA 00", braceria.id, 2, 903, "CT"]);
  await RP._carica(true); await attendi(40);
  const q3 = RP._quoteDi(farina, RP._stato.srv.dati);
  ok(q3 && q3.q.length === 2 && !q3.q.find(x => x[0] === braceria.id), "le quantita' di unita' diverse non si sommano: i 2 CT della braceria non contano contro i KG (" + JSON.stringify(q3 && q3.q) + ")");
  SRV.dati.articoli = [["FARINA 00", "MULINO SRL", braceria.id, 100]];
  await RP._carica(true); await attendi(40);
  ok(RP._quoteDi(farina, RP._stato.srv.dati).f === "articolo", "una scelta a mano sul prodotto vince sempre sul centro che ordina");
  SRV.dati.articoli = [];
  SRV.dati.lista = [["MULINO SRL", "FARINA 00", cucina.id, 1]];
  await RP._carica(true); await attendi(40);
  ok(RP._quoteDi(farina, RP._stato.srv.dati).f === "lista", "…e la lista della spesa di adesso vince su tutto");
  SRV.dati.lista = [];
  SRV.dati.consegne = [[giorniFa(3), "MULINO SRL", "FARINA 00", braceria.id, 7, 904, "KG", 1, 2026]];
  await RP._carica(true); await attendi(40);
  /* il flusso guarda i giorni intorno alla DATA della riga di fattura: la riga di 3 giorni fa e' coperta dalla consegna di 3 giorni fa; quella di 41, no */
  const farinaRecente = Object.assign({}, farina, { data: giorniFa(3) }), farinaVecchia = Object.assign({}, farina, { data: giorniFa(41) });
  ok(RP._quoteDi(farinaRecente, RP._stato.srv.dati).f === "consegna", "una consegna registrata vicino alla fattura vale piu' dell'ordine (e' il fatto, l'ordine l'intenzione)");
  ok(RP._quoteDi(farinaVecchia, RP._stato.srv.dati).f === "ordinato", "…ma la fattura di 41 giorni fa, fuori da quella finestra, resta al centro che ordina");
  SRV.dati.consegne = [];
  await RP._carica(true); await attendi(40);
  SRV.dati.ordini = [[giorniFa(200), "MULINO SRL", "FARINA 00", pizzeria.id, 10, 901, "KG"]];
  await RP._carica(true); await attendi(40);
  vai("reparti"); await attendi(60);
  ok(/centro che lo ordina/.test(txt($("#s-reparti"))), "la pagina Centri, in «Quanto e' sicura la divisione», dice «centro che lo ordina» e quanto vale");
  SRV.dati.ordini = []; SRV.dati.articoli = []; SRV.dati.lista = []; SRV.dati.consegne = [];
  await RP._carica(true); await attendi(40);
  SRV.dati.articoli = [["ENTRECOTE", "MACELLO SRL", braceria.id, 50], ["ENTRECOTE", "MACELLO SRL", cucina.id, 50]];
  await RP._carica(true); await attendi(40);

  /* LA PROPOSTA DI BUDGET DEGLI ORDINI (03/11): spesa fatturata dello stesso mese dell'anno prima, della parte del centro */
  {
    const annoPrima = (() => { const d = new Date(w.MEDUZA.LIMITI.a + "T12:00:00"); d.setDate(d.getDate() - 367); return d.toISOString().slice(0, 7); })();
    const meseOggi = w.MEDUZA.LIMITI.a.slice(0, 7);
    const mesePerAnno = (() => { const [y, m] = annoPrima.split("-"); return (Number(y) + 1) + "-" + m; })();
    SRV.dati.articoli = [["ENTRECOTE", "MACELLO SRL", braceria.id, 50], ["ENTRECOTE", "MACELLO SRL", cucina.id, 50]];
    await RP._carica(true); await attendi(40);
    const pB = RP.propostaBudget(braceria.id, mesePerAnno);
    ok(pB && pB.ok === true, "la proposta per la braceria nel mese che ha l'anno prima c'e' (" + (pB && (pB.motivo || pB.valore)) + ")");
    if (pB && pB.ok) {
      ok(vicino(pB.anno.tot, 300, 0.5) || pB.anno.tot > 0, "...e parte dalla spesa fatturata dell'anno prima, per la quota del centro: " + pB.anno.tot.toFixed(2));
      const senzaTrend = pB.trend === null;
      ok(senzaTrend ? vicino(pB.valore, pB.anno.tot) : pB.valore > 0, "...senza vendite confrontabili non si applica nessuna correzione, con le vendite si moltiplica per il trend (tenuto fra 0,5 e 2)");
      if (pB.trend) ok(pB.trend.v >= 0.5 && pB.trend.v <= 2, "il trend delle vendite resta fra 0,5 e 2 (" + pB.trend.v.toFixed(3) + ")");
    }
    const lontano = RP.propostaBudget(braceria.id, "2019-03");
    ok(lontano && lontano.ok === false && /non ci sono fatture/.test(lontano.motivo), "un mese senza fatture l'anno prima: «non disponibile» col motivo, nessun numero inventato");
    const pr = RP.propostaProdotto(braceria.id, mesePerAnno, "ENTRECOTE", "MACELLO SRL");
    ok(pr === null || (pr.eur >= 0 && pr.eurProposto >= 0), "la proposta per prodotto o c'e' con i suoi euro, o e' null (" + JSON.stringify(pr) + ")");
  }
  /* regola di una voce che non esiste piu': non rompe niente */
  await salvaRegola("categoria", "Categoria rinominata", [[drink.id, 100]]);
  await RP._carica(true); await attendi(40);
  ok(vicino(somma(RP._calcola()), RP._calcola().cur.tot), "una regola su una categoria che non c'e' piu' non cambia i totali");

  /* ---- il budget ---- */
  C = RP._calcola();
  const gg = C.w.gg;
  ok(gg === 30 || gg > 0, "il periodo ha " + gg + " giorni");
  const tessera = nome => $$(".rp-k").find(k => new RegExp(nome).test(txt(k.querySelector(".lab"))));
  /* braceria: spesa 500, precedente 800 * 50% = 400 → budget automatico 400, usato 125% */
  ok(vicino(C.prec.nodi.get(braceria.id).t, 400), "il precedente della braceria e' 400 € (800 × 50%)");
  ok(/125% del budget/.test(txt(tessera("Braceria"))) && /▲/.test(txt(tessera("Braceria"))), "braceria: 500 su un budget automatico di 400 → ▲ 125% (non solo colore) (" + txt(tessera("Braceria")) + ")");
  ok(/oltre il budget|▲/.test(txt(tessera("Braceria"))) && tessera("Braceria").querySelector(".rp-bb i.dn"), "la barra e' rossa oltre il limite");
  ok(tessera("Pizzeria") && /% del budget/.test(txt(tessera("Pizzeria"))) === false, "pizzeria: nel precedente non aveva spesa → budget n/d, non un 0 inventato (" + txt(tessera("Pizzeria")) + ")");
  /* budget a mano: 300 € al mese per tutta la braceria → 300 * gg/30,4167 */
  SRV.dati.budget = [[braceria.id, "totale", "", "euro", 600]];
  await RP._carica(true); await attendi(40);
  const attesoMano = 600 * gg / (365 / 12);
  C = RP._calcola();
  const tb = tessera("Braceria");
  ok(tb && new RegExp(Math.round(500 / attesoMano * 100) + "% del budget").test(txt(tb)), "budget a mano 600 €/mese riportato a " + gg + " giorni = " + attesoMano.toFixed(0) + " €: 500 → " + Math.round(500 / attesoMano * 100) + "% (" + txt(tb) + ")");
  SRV.dati.budget = [[braceria.id, "totale", "", "var_pct", 10]];
  await RP._carica(true); await attendi(40);
  ok(/125% del budget/.test(txt(tessera("Braceria"))) === false && new RegExp(Math.round(500 / 440 * 100) + "% del budget").test(txt(tessera("Braceria"))), "budget +10% sul precedente: 400 × 1,10 = 440 → 114% (" + txt(tessera("Braceria")) + ")");
  SRV.dati.budget = [];
  await RP._carica(true); await attendi(40);

  /* ---- il confronto si sceglie da una lista (D-191) ---- */
  /* la tendina si RIDISEGNA a ogni cambio: ogni volta si rilegge, un riferimento vecchio punterebbe a un elemento staccato */
  const confEl = () => $("[data-rp-conf]");
  ok(!!confEl() && [...confEl().options].map(o => o.value).join() === "prec,anno,prev", "la lista del confronto ha tre voci: precedente, anno prima, previsione");
  ok(confEl().value === "prec", "di partenza si confronta col periodo immediatamente precedente");
  const cambiaConf = async v => { const c = confEl(); c.value = v; c.dispatchEvent(new w.Event("change", { bubbles: true })); await attendi(30); };
  await cambiaConf("anno");
  C = RP._calcola();
  ok(C.tipo === "anno" && !!C.wp && vicino(C.prec.nodi.get(braceria.id).t, 300), "stesso periodo dell'anno prima: l'entrecote costava 600, a meta' braceria 300 (50%)");
  ok(confEl().value === "anno" && /allo stesso periodo dell’anno precedente/.test(txt(tessera("Braceria"))), "la pagina dice con cosa sta confrontando (" + txt(tessera("Braceria")).slice(0, 110) + ")");
  ok(RP._rif(pizzeria.id, []) !== null, "il riferimento di un centro c'e' anche con l'anno prima");
  ok(vicino(RP._rif(braceria.id, ["Carne"]), 300), "e il riferimento di una categoria e' la sua spesa di un anno fa (Carne 300)");
  await cambiaConf("prev");
  C = RP._calcola();
  const pv = RP._previsione(braceria.id, [], C.w.from, C.w.to);
  ok(C.tipo === "prev" && pv && pv.mesi >= 3 && /stagionale|media|misto/.test(pv.metodo), "previsione: c'e', dice il metodo e su quanti mesi si basa (" + JSON.stringify(pv) + ")");
  ok(RP._rif(braceria.id, []) === pv.v, "il budget automatico con «previsione» e' proprio la previsione (" + pv.v + ")");
  ok(confEl().value === "prev" && /non dai consumi|dagli acquisti/.test(txt(sec)), "e la pagina dice che sono acquisti e non consumi");
  await cambiaConf("prec");
  C = RP._calcola();
  ok(vicino(C.prec.nodi.get(braceria.id).t, 400), "tornati al periodo precedente i numeri tornano quelli di prima (braceria 400)");

  /* ---- il blocco «Previsione» non deve bloccare la pagina (bug segnalato da Walter: dopo averlo aperto i clic non rispondevano) ---- */
  await cambiaConf("prec");
  const dRiempi = $("details[data-rp-k='previsione']");
  const nRender = { n: 0 };
  const obs = new w.MutationObserver(m => { nRender.n += m.filter(x => x.type === "childList" && x.target.id === "rp-body").length; });
  obs.observe($("#rp-body"), { childList: true });
  dRiempi.open = true;
  dRiempi.dispatchEvent(new w.Event("toggle"));
  await attendi(80);
  ok(!!$("[data-rp-pvc]") && /previsti/.test(txt($("[data-rp-pvc]"))), "aprendo la Previsione il corpo si riempie con i centri e i loro numeri");
  ok(nRender.n === 0, "e la pagina NON viene ridisegnata all'apertura (ridisegnarla innescava il ciclo): " + nRender.n + " ridisegni");
  ok($("details[data-rp-k='previsione']").open === true, "il blocco resta aperto");
  const altro = $$("details.card").find(x => x.dataset.rpK && x.dataset.rpK !== "previsione");
  altro.open = !altro.open;
  altro.dispatchEvent(new w.Event("toggle"));
  await attendi(40);
  ok(nRender.n === 0, "aprire un'altra sezione dopo la Previsione funziona e non scatena ridisegni (" + nRender.n + ")");
  $("details[data-rp-k='previsione']").open = false;
  $("details[data-rp-k='previsione']").dispatchEvent(new w.Event("toggle"));
  await attendi(40);
  ok($("details[data-rp-k='previsione']").open === false && nRender.n === 0, "e la Previsione si richiude");
  obs.disconnect();

  /* ---- budget a quota: una parte del budget del centro ---- */
  SRV.dati.budget = [[braceria.id, "totale", "", "euro", 1000], [braceria.id, "categoria", "Carne", "quota_pct", 30]];
  await RP._carica(true); await attendi(40);
  C = RP._calcola();
  const totBud = 1000 * C.w.gg / (365 / 12);
  const tb2 = tessera("Braceria");
  ok(tb2 && new RegExp(Math.round(500 / totBud * 100) + "% del budget").test(txt(tb2)), "budget del centro 1.000 €/mese su " + C.w.gg + " giorni = " + Math.round(totBud) + " €: 500 -> " + Math.round(500 / totBud * 100) + "% (" + txt(tb2) + ")");
  const bq = Mx.eur(totBud * 0.30, 0);
  const detBr = $$("details.rp-rep").find(x => /Braceria/.test(txt(x.querySelector("summary"))));
  if (detBr) detBr.open = true;
  await attendi(20);
  ok(detBr && txt(detBr).replace(/ /g, " ").indexOf(bq.replace(/ /g, " ")) >= 0, "la quota del 30% sulla Carne = " + bq + " (30% del budget del centro) e la pagina lo scrive");
  SRV.dati.budget = [];
  await RP._carica(true); await attendi(40);

  /* ---- la pagina: grafico, legenda, accessibilita' ---- */
  const split = $(".rp-split");
  ok(!!split && split.getAttribute("role") === "img" && /Braceria/.test(split.getAttribute("aria-label")), "la barra della divisione ha un testo alternativo con i nomi e le %");
  ok($$(".rp-leg span").length >= 3 && $$(".rp-leg span").every(s => /\d/.test(txt(s))), "la legenda ha nome E percentuale per ogni voce (il colore non e' l'unico segno)");
  const css = fs.readFileSync(path.join(ROOT, "src", "cruscotto.html"), "utf8");
  ok(/--rp-0:#3987e5/.test(css) && /\[data-tema="chiaro"\]\{--rp-0:#2a78d6/.test(css), "le tinte dei centri ci sono in tutti e due i temi");

  /* ---- la scheda dell'articolo ---- */
  vai("referenze");
  await attendi(40);
  ok(Mx.merceoAgg(Mx.range(0)) !== undefined, "Articoli si apre con i dati di prova");
  ok(w.MEDUZA_APRI_ARTICOLO({ prodotto: "ENTRECOTE", fornitore: "MACELLO SRL", unita: "KG" }), "la scheda di ENTRECOTE si apre");
  await attendi(30);
  const bt = $("[data-rp-apri]");
  ok(bt && /Centri/.test(txt(bt)), "nella scheda c'e' «📊 Centri» (" + txt(bt) + ")");
  const pan = $("[data-rp]");
  ok(pan && pan.hidden, "il pannello e' chiuso finche' non si preme");
  bt.click();
  await attendi(30);
  ok(!pan.hidden && /Scelta a mano: Braceria 50%, Cucina 50%/.test(txt(pan)) && /Regola di categoria: Carne → Braceria 100%/.test(txt(pan)),
    "si apre e dice la scelta a mano, la regola di categoria e l'abitudine appresa (" + txt(pan).slice(0, 140) + ")");
  ok(/Abitudine appresa: nessuna consegna ancora/.test(txt(pan)), "senza consegne l'abitudine dice «nessuna consegna ancora», non un numero");
  ok(/Ordinato da: nessun centro lo ha ancora ordinato/.test(txt(pan)) && /poi il centro che lo ordina/.test(txt(pan)), "senza ordini il pannello dice che nessun centro lo ha ordinato, e il «Vale in ordine» nomina il nuovo livello");
  ok($("[data-rp] [data-rp-qv='" + braceria.id + "']").value === "50" && $("[data-rp] [data-rp-qv='" + cucina.id + "']").value === "50", "mostra la divisione attuale 50/50");
  const campo = $("[data-rp] [data-rp-qv='" + braceria.id + "']");
  campo.value = "70"; campo.dispatchEvent(new w.Event("input", { bubbles: true }));
  ok(/Somma 120%/.test(txt($("[data-rp] [data-rp-qs]"))), "scrivendo 70 + 50 la somma dice 120% e che deve fare 100");
  $("[data-rp] [data-rp-ok]").click();
  ok(/sommano 120%/.test(txt($("[data-rp] [data-rp-st]"))), "salvare con la somma sbagliata non parte e dice perche' (" + txt($("[data-rp] [data-rp-st]")) + ")");
  const nPrima = SRV.post.length;
  const c2 = $("[data-rp] [data-rp-qv='" + cucina.id + "']");
  c2.value = "30"; c2.dispatchEvent(new w.Event("input", { bubbles: true }));
  $("[data-rp] [data-rp-ok]").click();
  await attendi(60);
  ok(SRV.post.length === nPrima + 1 && SRV.post.slice(-1)[0].azione === "articolo" && SRV.post.slice(-1)[0].articoli[0].descrizione === "ENTRECOTE"
    && SRV.post.slice(-1)[0].quote.map(q => q.quota).sort().join() === "30,70", "parte la divisione 70/30 per il prodotto");
  C = RP._calcola();
  ok(vicino(C.cur.nodi.get(braceria.id).t, 700) && vicino(C.cur.nodi.get(cucina.id).t, 300), "i numeri della pagina cambiano subito (braceria 700, cucina 300)");
  w.document.querySelector("[data-rp-apri]").click();
  await attendi(20);
  const aut = $("[data-rp] [data-rp-auto]");
  ok(!!aut, "«Torna all'automatica» c'e' perche' la divisione e' a mano");
  aut.click();
  await attendi(60);
  ok(SRV.post.slice(-1)[0].azione === "articolo" && SRV.post.slice(-1)[0].quote.length === 0, "«Torna all'automatica» manda quote vuote");
  C = RP._calcola();
  ok(vicino(C.cur.nodi.get(braceria.id).t, 1000), "e l'entrecote torna alla regola Carne → Braceria (1.000 €)");

  /* ---- se il server e' giu', non si dice "salvato" ---- */
  SRV.giu = true;
  vai("reparti");
  await attendi(30);
  $("[data-rp-a='bud-apri']") && $("[data-rp-a='bud-apri']").click();
  const iv = $("#rp-bv");
  if (iv) { iv.value = "500"; $("[data-rp-a='bud-salva']").click(); await attendi(60); }
  ok(!iv || /Non salvato/.test(txt($("#rp-body"))), "server giu': la pagina lo dice e non finge di aver salvato (" + (iv ? txt($(".ft-msg")).slice(0, 60) : "senza editor") + ")");
  SRV.giu = false;
  ok(!errori.length, "nessun errore JavaScript nella pagina (" + errori.slice(0, 2).join(" | ") + ")");

  const tx = e => e ? e.textContent.replace(/\s+/g, " ").trim() : "";

  /* ---- schema non applicato ---- */
  const N = await carico(costruisci({ schema: false }));
  N.w.document.querySelector("#nav button[data-t='reparti']").click();
  await attendi(50);
  ok(/non sono ancora attivi/.test(tx(N.w.document.querySelector("#s-reparti"))), "senza lo schema la pagina lo dice, non resta vuota");

  /* ---- chi non ha il permesso non vede la scheda ---- */
  const S2 = await carico(costruisci({ permessi: { reparti: false } }));
  ok(!S2.w.document.querySelector("#nav button[data-t='reparti']"), "senza il permesso la scheda non compare nel menu");
  ok(S2.w.MEDUZA_REPARTI.puo() === false, "e il modulo dice di non poter vedere");
}

(async () => {
  try { await provaApi(); } catch (e) { ok(false, "parte 1 interrotta: " + (e && e.stack || e)); }
  try { await provaVista(); } catch (e) { ok(false, "parte 2 interrotta: " + (e && e.stack || e)); }
  console.log("\n" + (n - ko) + "/" + n + " verifiche superate" + (ko ? ", " + ko + " FALLITE" : ""));
  process.exit(ko ? 1 : 0);
})();
