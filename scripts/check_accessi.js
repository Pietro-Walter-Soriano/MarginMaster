#!/usr/bin/env node
/* MEDUZA · check_accessi.js — livelli e permessi (D-072), contro gli handler VERI.
 *
 *   node scripts/check_accessi.js              (qui, senza database)
 *   node scripts/check_accessi.js --url="$U"   (sul Pi: l'SQL di utenti.js su Postgres vero)
 *
 * SENZA --url. Gate e API sono quelli veri, instradati come in vercel.json. Si sostituisce
 * solo cio' che parla col database: `utenti.js` con una copia in memoria che ha la stessa
 * semantica dell'SQL (disattivare e cambiare password incrementano `sessione`), e il pool
 * di `db.js` con uno che rifiuta ogni query diretta. Quindi un endpoint PERMESSO risponde
 * 502/400 (e' passato dal cancello ed e' andato a cercare i dati), uno NEGATO 403, senza
 * cookie 401: si asserisce il cancello, non i dati. Poi il DOM: la pagina servita dal gate
 * a ciascun livello, con l'app vera, deve mostrare solo le schede e i comandi permessi.
 *
 * CON --url. Le funzioni di utenti.js su Postgres, dentro BEGIN ... ROLLBACK e su un
 * tenant di prova: non resta niente scritto, nemmeno su Neon. E' la parte che da qui non
 * si puo' provare (tipi dei parametri, json_object_agg, CHECK).
 */
"use strict";
const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const Module = require("module");

const ROOT = path.join(__dirname, "..");
process.chdir(ROOT);                               // il gate legge private/ da process.cwd()
const LIB = path.join(ROOT, "api", "_lib");
/* password di prova generate a ogni giro: nessuna stringa che somigli a una credenziale
   nel sorgente (il blocco segreti al commit le tratterebbe, giustamente, come vere) */
const pw = () => crypto.randomBytes(12).toString("hex");

let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const fine = etichetta => {
  console.log(ko ? "\n" + etichetta + " KO — " + ko + "/" + n : "\n" + etichetta + " OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
};

const URL_PI = (process.argv.find(a => a.startsWith("--url=")) || "").slice(6).replace(/^["']|["']$/g, "");
if (URL_PI) modoPi(URL_PI).catch(e => { console.error(e); process.exit(1); });
else modoLocale().catch(e => { console.error(e); process.exit(1); });

/* ======================================================================= Pi */
async function modoPi(url) {
  const { Pool } = require("pg");
  const U = require(path.join(LIB, "utenti.js"));
  const P = require(path.join(LIB, "permessi.js"));
  const pool = new Pool({ connectionString: url, max: 1,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: true } });
  const c = await pool.connect();
  const T = "__check_accessi__";
  const rifiuta = async (fn, m) => {
    await c.query("SAVEPOINT s");
    try { await fn(); ok(false, m); }
    catch (e) { ok(true, m + " (" + String(e.message).slice(0, 60) + ")"); }
    await c.query("ROLLBACK TO SAVEPOINT s");
  };
  try {
    await c.query("BEGIN");
    await c.query("INSERT INTO tenant (tenant_id, nome) VALUES ($1, $2)", [T, "prova check_accessi"]);

    const u0 = await U.crea(c, T, { username: "prova.uno", nome: "Prova Uno", hash: "scrypt$00$00", segreto: "gcm1$a$b$c", livello: 3 }, "test");
    ok(u0 && u0.username === "prova.uno" && u0.attivo === true && !("hash" in u0) && !("segreto" in u0),
      "crea: ritorna la riga pubblica, senza hash ne' copia cifrata");
    ok(await U.crea(c, T, { username: "prova.uno", nome: "Altro", hash: "h", livello: 2 }, "test") === null,
      "crea di uno username esistente -> null (ON CONFLICT), nessuna eccezione");
    let l = await U.perLogin(c, T, "prova.uno");
    const s0 = l && l.sessione;
    ok(l && l.hash === "scrypt$00$00" && Number.isInteger(s0) && s0 >= 1 && l.livello === 3 && l.nome === "Prova Uno",
      "perLogin: hash, sessione iniziale casuale (" + s0 + "), livello 3");
    ok(typeof l.sessione === "number" && typeof l.livello === "number",
      "sessione e livello arrivano come NUMERI: il cookie confronta `sessione !== v` con ===");
    let sg = await U.segreti(c, T);
    ok(sg.length === 1 && sg[0].username === "prova.uno" && sg[0].segreto === "gcm1$a$b$c", "segreti: la copia cifrata salvata da crea");

    let s = await U.perSessione(c, T, "prova.uno");
    ok(s && s.permessi && typeof s.permessi === "object" && !Object.keys(s.permessi).length,
      "perSessione senza righe di permesso: permessi {} (valgono i default)");
    await U.impostaPermesso(c, T, 3, "contabili", true, "tizio");
    s = await U.perSessione(c, T, "prova.uno");
    ok(s.permessi.contabili === true && P.effettivi(3, s.permessi).contabili === true,
      "impostaPermesso -> perSessione lo vede subito, come booleano");
    await U.impostaPermesso(c, T, 3, "contabili", true, "caio");
    let rp = await U.righePermessi(c, T);
    ok(rp.length === 1 && rp[0].aggiornato_da === "tizio",
      "riscrivere lo STESSO valore non cambia chi l'ha deciso");
    await U.impostaPermesso(c, T, 3, "contabili", false, "caio");
    rp = await U.righePermessi(c, T);
    ok(rp.length === 1 && rp[0].concesso === false && rp[0].aggiornato_da === "caio",
      "un valore diverso aggiorna concesso e aggiornato_da");
    await U.impostaPermesso(c, T, 2, "prezzi_base", true, "x");
    s = await U.perSessione(c, T, "prova.uno");
    ok(!("prezzi_base" in s.permessi), "i permessi del livello 2 non arrivano a un utente di livello 3");

    let m = await U.modifica(c, T, "prova.uno", { nome: "Nuovo Nome" }, "x");
    l = await U.perLogin(c, T, "prova.uno");
    ok(m && m.nome === "Nuovo Nome" && m.livello === 3 && m.attivo === true && l.sessione === s0,
      "modifica del solo nome: livello e attivo restano, sessione invariata");
    m = await U.modifica(c, T, "prova.uno", { attivo: false }, "x");
    l = await U.perLogin(c, T, "prova.uno");
    ok(m && m.attivo === false && l.sessione === s0 + 1, "disattivare incrementa la sessione");
    await U.modifica(c, T, "prova.uno", { attivo: false }, "x");
    l = await U.perLogin(c, T, "prova.uno");
    ok(l.sessione === s0 + 1, "disattivare un utente gia' disattivato non incrementa ancora");
    await U.modifica(c, T, "prova.uno", { attivo: true, livello: 2 }, "x");
    l = await U.perLogin(c, T, "prova.uno");
    ok(l.attivo === true && l.livello === 2 && l.sessione === s0 + 1,
      "riattivare non riporta indietro la sessione: i cookie vecchi restano morti");
    ok(await U.modifica(c, T, "nessuno", { nome: "x" }, "x") === null, "modifica di un utente inesistente -> null");
    const v = await U.impostaPassword(c, T, "prova.uno", "scrypt$11$11", "gcm1$d$e$f", "x");
    l = await U.perLogin(c, T, "prova.uno");
    sg = await U.segreti(c, T);
    ok(v === s0 + 2 && l.sessione === s0 + 2 && l.hash === "scrypt$11$11" && sg[0].segreto === "gcm1$d$e$f",
      "impostaPassword: nuovo hash e nuova copia cifrata, ritorna la sessione incrementata");
    ok(await U.impostaPassword(c, T, "nessuno", "h", "x", "x") === null, "impostaPassword di un utente inesistente -> null");
    await U.segnaAccesso(c, T, "prova.uno");
    const li = await U.lista(c, T);
    ok(li.length === 1 && li[0].ultimo_accesso && !("hash" in li[0]) && !("segreto" in li[0]),
      "lista: ultimo_accesso scritto, nessun hash, nessuna copia cifrata");
    const altro = await U.lista(c, "meduza");
    ok(!altro.some(x => x.username === "prova.uno"), "gli utenti di un tenant non compaiono nella lista di un altro");

    /* rinomina: il 23505 aborta la transazione, quindi qui dentro un SAVEPOINT (accessi.js lo
       trasforma in un Rifiuto che fa ROLLBACK di tutto) */
    await U.crea(c, T, { username: "prova.due", nome: "Prova Due", hash: "h", livello: 3 }, "test");
    await c.query("SAVEPOINT r");
    ok(await U.rinomina(c, T, "prova.uno", "prova.due", "x") === false, "rinomina su uno username esistente -> false (23505)");
    await c.query("ROLLBACK TO SAVEPOINT r");
    ok(await U.rinomina(c, T, "nessuno", "prova.boh", "x") === null, "rinomina di un utente inesistente -> null");
    const r1 = await U.rinomina(c, T, "prova.uno", "prova.nuovo", "rin");
    const lr = await U.perLogin(c, T, "prova.nuovo");
    ok(r1 && r1.username === "prova.nuovo" && r1.aggiornato_da === "rin" && !("hash" in r1) && !("segreto" in r1)
      && await U.perLogin(c, T, "prova.uno") === null && lr.hash === "scrypt$11$11",
      "rinomina: lo username cambia, hash e resto restano, la riga pubblica non porta segreti");
    ok(lr.sessione !== s0 + 2, "rinomina: la sessione cambia (i cookie col vecchio username muoiono)");
    await U.crea(c, T, { username: "prova.uno", nome: "Omonimo", hash: "h", livello: 1 }, "test");
    const lo = await U.perLogin(c, T, "prova.uno");
    ok(lo && lo.sessione !== s0 + 2,
      "uno username liberato e riusato riparte da una sessione casuale: il cookie del vecchio titolare non lo apre");

    /* D-148: eccezioni personali sul Postgres vero */
    await U.impostaPermessoUtente(c, T, "prova.uno", "contabili", true, "pp");
    await U.impostaPermessoUtente(c, T, "prova.uno", "contabili", true, "altro");
    let ps = await U.perSessione(c, T, "prova.uno");
    let ru = await U.righePermessiUtente(c, T);
    ok(ps.personali && ps.personali.contabili === true && ru.length === 1 && ru[0].aggiornato_da === "pp",
      "permesso_utente: perSessione porta i personali; stesso valore non riscrive chi");
    ok((await U.perSessione(c, T, "prova.due")).personali && !Object.keys((await U.perSessione(c, T, "prova.due")).personali).length,
      "i personali di un utente non arrivano a un altro");
    await U.impostaPermessoUtente(c, T, "prova.uno", "contabili", null, "pp");
    ok(!(await U.righePermessiUtente(c, T)).length, "permesso_utente: null cancella l'eccezione");
    await U.impostaPermessoUtente(c, T, "prova.uno", "promemoria", false, "pp");
    await U.rinomina(c, T, "prova.uno", "prova.cinque", "pp");
    ru = await U.righePermessiUtente(c, T);
    ok(ru.length === 1 && ru[0].username === "prova.cinque", "rinomina: le eccezioni seguono lo username (ON UPDATE CASCADE)");
    await rifiuta(() => U.impostaPermessoUtente(c, T, "nessuno", "contabili", true, "x"),
      "un'eccezione per un utente inesistente rifiutata dalla FK");

    await rifiuta(() => U.crea(c, T, { username: "prova.quattro", nome: "x", hash: "h", livello: 4 }, "x"),
      "livello 4 rifiutato dal CHECK del database");
    await rifiuta(() => U.impostaPermesso(c, T, 1, "contabili", false, "x"),
      "un permesso per il livello 1 rifiutato dal CHECK del database");
  } finally {
    await c.query("ROLLBACK").catch(() => {});
    c.release();
    await pool.end();
  }
  fine("ACCESSI (Postgres, tutto in ROLLBACK)");
}

/* =================================================================== locale */
async function modoLocale() {
  const { JSDOM, VirtualConsole } = require("jsdom");

  /* ---------------------------------------------- utenti.js in memoria
   * Stessa firma e stessa semantica dell'SQL. Le chiavi si confrontano con quelle del modulo
   * vero: se utenti.js guadagna una funzione, il finto non puo' restare indietro in silenzio. */
  const fUtenti = require.resolve(path.join(LIB, "utenti.js"));
  const chiaviVere = Object.keys(require(fUtenti)).sort().join();
  delete require.cache[fUtenti];

  const MEM = { utenti: new Map(), perm: new Map(), permU: new Map(), accLoc: new Map(), locali: [{ id: "tuka", nome: "Tuka", piva: null }, { id: "meduza", nome: "Meduza", piva: null }], giu: false, tenant: new Set(), audit: [] };
  const PUB = ["username", "nome", "livello", "attivo", "telegram_id", "creato", "creato_da", "aggiornato", "aggiornato_da", "ultimo_accesso"];
  const pub = u => { const o = {}; for (const k of PUB) o[k] = u[k] == null ? null : u[k]; return o; };
  const ora = () => new Date().toISOString();
  const tocca = t => { if (MEM.giu) throw new Error("connessione rifiutata (DB finto giu')"); MEM.tenant.add(t); };
  const K = (t, u) => t + "|" + u;
  const sessioneNuova = () => 1 + Math.floor(Math.random() * 1e9);   // come SESSIONE_NUOVA dell'SQL
  const Ufinto = {
    async perLogin(db, t, username) {
      tocca(t); const u = MEM.utenti.get(K(t, username));
      return u ? { username: u.username, nome: u.nome, hash: u.hash, livello: u.livello, attivo: u.attivo, sessione: u.sessione } : null;
    },
    async perSessione(db, t, username) {
      tocca(t); const u = MEM.utenti.get(K(t, username));
      if (!u) return null;
      const permessi = {};
      for (const r of MEM.perm.values()) if (r.tenant === t && r.livello === u.livello) permessi[r.permesso] = r.concesso;
      const personali = {};
      for (const r of MEM.permU.values()) if (r.tenant === t && r.username === u.username) personali[r.permesso] = r.concesso;
      return { username: u.username, nome: u.nome, livello: u.livello, attivo: u.attivo, sessione: u.sessione, permessi, personali };
    },
    async perTelegram(db, t, tg) {
      tocca(t); const u = [...MEM.utenti.values()].find(x => x.tenant === t && x.telegram_id === String(tg));
      if (!u) return null;
      const permessi = {};
      for (const r of MEM.perm.values()) if (r.tenant === t && r.livello === u.livello) permessi[r.permesso] = r.concesso;
      const personali = {};
      for (const r of MEM.permU.values()) if (r.tenant === t && r.username === u.username) personali[r.permesso] = r.concesso;
      return { username: u.username, nome: u.nome, livello: u.livello, attivo: u.attivo, sessione: u.sessione, permessi, personali };
    },
    async uno(db, t, username) {
      tocca(t); const u = MEM.utenti.get(K(t, username));
      return u ? pub(u) : null;
    },
    async lista(db, t) {
      tocca(t);
      return [...MEM.utenti.values()].filter(u => u.tenant === t)
        .sort((a, b) => a.livello - b.livello || (a.username < b.username ? -1 : 1)).map(pub);
    },
    async righePermessi(db, t) {
      tocca(t);
      return [...MEM.perm.values()].filter(r => r.tenant === t).map(r =>
        ({ livello: r.livello, permesso: r.permesso, concesso: r.concesso, aggiornato: r.aggiornato, aggiornato_da: r.aggiornato_da }));
    },
    async crea(db, t, u, chi) {
      tocca(t);
      if (MEM.utenti.has(K(t, u.username))) return null;
      const r = { tenant: t, username: u.username, nome: u.nome, hash: u.hash, segreto: u.segreto == null ? null : u.segreto,
        livello: u.livello, attivo: true, sessione: sessioneNuova(), creato: ora(), creato_da: chi, aggiornato: ora(),
        aggiornato_da: chi, ultimo_accesso: null };
      MEM.utenti.set(K(t, u.username), r);
      return pub(r);
    },
    async modifica(db, t, username, c, chi) {
      tocca(t); const u = MEM.utenti.get(K(t, username));
      if (!u) return null;
      if (u.attivo && c.attivo === false) u.sessione++;
      if (c.nome != null) u.nome = c.nome;
      if (c.livello != null) u.livello = c.livello;
      if (c.attivo != null) u.attivo = c.attivo;
      if (c.telegram_id != null) {
        if (c.telegram_id && [...MEM.utenti.values()].some(x => x !== u && x.tenant === t && x.telegram_id === c.telegram_id))
          throw Object.assign(new Error("duplicato"), { code: "23505" });
        u.telegram_id = c.telegram_id || null;
      }
      u.aggiornato = ora(); u.aggiornato_da = chi;
      return pub(u);
    },
    async impostaPassword(db, t, username, hash, segreto, chi) {
      tocca(t); const u = MEM.utenti.get(K(t, username));
      if (!u) return null;
      u.hash = hash; u.segreto = segreto; u.sessione++; u.aggiornato = ora(); u.aggiornato_da = chi;
      return u.sessione;
    },
    async rinomina(db, t, username, nuovo, chi) {
      tocca(t); const u = MEM.utenti.get(K(t, username));
      if (!u) return null;
      if (MEM.utenti.has(K(t, nuovo))) return false;
      MEM.utenti.delete(K(t, username));
      for (const [k, r] of [...MEM.permU]) if (r.tenant === t && r.username === username) {   // ON UPDATE CASCADE
        MEM.permU.delete(k); r.username = nuovo; MEM.permU.set(t + "|" + nuovo + "|" + r.permesso, r);
      }
      Object.assign(u, { username: nuovo, sessione: sessioneNuova(), aggiornato: ora(), aggiornato_da: chi });
      MEM.utenti.set(K(t, nuovo), u);
      return pub(u);
    },
    async elimina(db, t, username) {
      tocca(t); if (!MEM.utenti.has(K(t, username))) return false;
      MEM.utenti.delete(K(t, username));
      for (const [k, r] of [...MEM.permU]) if (r.tenant === t && r.username === username) MEM.permU.delete(k);   // ON DELETE CASCADE
      for (const [k, r] of [...MEM.accLoc]) if (r.tenant === t && r.username === username) MEM.accLoc.delete(k);
      return true;
    },
    async segreti(db, t) {
      tocca(t);
      return [...MEM.utenti.values()].filter(u => u.tenant === t).map(u => ({ username: u.username, segreto: u.segreto }));
    },
    async impostaPermesso(db, t, livello, permesso, concesso, chi) {
      tocca(t); const k = t + "|" + livello + "|" + permesso, r = MEM.perm.get(k);
      if (!r) MEM.perm.set(k, { tenant: t, livello, permesso, concesso, aggiornato: ora(), aggiornato_da: chi });
      else if (r.concesso !== concesso) Object.assign(r, { concesso, aggiornato: ora(), aggiornato_da: chi });
    },
    async righePermessiUtente(db, t) {
      tocca(t);
      return [...MEM.permU.values()].filter(r => r.tenant === t).map(r =>
        ({ username: r.username, permesso: r.permesso, concesso: r.concesso, aggiornato: r.aggiornato, aggiornato_da: r.aggiornato_da }));
    },
    async impostaPermessoUtente(db, t, username, permesso, concesso, chi) {
      tocca(t); const k = t + "|" + username + "|" + permesso, r = MEM.permU.get(k);
      if (concesso == null) { MEM.permU.delete(k); return; }
      if (!r) MEM.permU.set(k, { tenant: t, username, permesso, concesso, aggiornato: ora(), aggiornato_da: chi });
      else if (r.concesso !== concesso) Object.assign(r, { concesso, aggiornato: ora(), aggiornato_da: chi });
    },
    async locali(db) { if (MEM.giu) throw new Error("connessione rifiutata (DB finto giu')"); return MEM.locali.map(l => ({ id: l.id, nome: l.nome, piva: l.piva })); },
    async localiConsentiti(db, t, username) {
      tocca(t);
      return MEM.locali.filter(l => { const r = MEM.accLoc.get(t + "|" + username + "|" + l.id); return !(r && r.consentito === false); })
        .map(l => ({ id: l.id, nome: l.nome }));
    },
    async righeAccessoLocale(db, t) {
      tocca(t);
      return [...MEM.accLoc.values()].filter(r => r.tenant === t).map(r =>
        ({ username: r.username, locale: r.locale, consentito: r.consentito, aggiornato: r.aggiornato, aggiornato_da: r.aggiornato_da }));
    },
    async impostaAccessoLocale(db, t, username, locale, consentito, chi) {
      tocca(t); const k = t + "|" + username + "|" + locale;
      if (consentito) { MEM.accLoc.delete(k); return; }
      const r = MEM.accLoc.get(k);
      if (!r) MEM.accLoc.set(k, { tenant: t, username, locale, consentito: false, aggiornato: ora(), aggiornato_da: chi });
    },
    async segnaAccesso(db, t, username) {
      tocca(t); const u = MEM.utenti.get(K(t, username));
      if (u) u.ultimo_accesso = ora();
    },
  };
  ok(Object.keys(Ufinto).sort().join() === chiaviVere, "il finto utenti.js espone le stesse funzioni del vero");
  const mod = new Module(fUtenti);
  mod.filename = fUtenti; mod.loaded = true; mod.exports = Ufinto;
  require.cache[fUtenti] = mod;

  /* ---------------------------------------------- pool finto
   * Nessuna query diretta passa (gli endpoint rispondono 502 dopo il cancello); dentro una
   * transazione passano solo BEGIN/SET/COMMIT/ROLLBACK, cosi' /api/accessi "permessi" —
   * che scrive via utenti.js dentro DB.transazione — gira col transazione() vero. */
  for (const k of ["DATABASE_URL", "POSTGRES_URL", "DATABASE_URL_LOCAL", "MEDUZA_TENANT"]) delete process.env[k];
  process.env.MEDUZA_TENANT = "meduza";   // il test usa "meduza" come tenant degli account; il default di produzione e' "tuka" (D-165)
  const DB = require(path.join(LIB, "db.js"));
  const rifiutata = () => Promise.reject(new Error("DB finto: nessuna query diretta in questo test"));
  const CLIENT = {
    query(q, par) {
      if (MEM.giu) return Promise.reject(new Error("DB finto giu'"));
      const sql = String(q);
      if (/^\s*(BEGIN|COMMIT|ROLLBACK|SET LOCAL)\b/i.test(sql)) return Promise.resolve({ rows: [], rowCount: 0 });
      /* La traccia di audit (D-074) e' l'unica frase SQL che gli endpoint mandano al client
         direttamente invece di passare da utenti.js: qui si raccoglie in memoria, cosi' il
         test puo' pretendere che una modifica agli accessi lasci una riga. Rifiutarla
         renderebbe questo test un 502 su ogni scrittura — che e' come si e' scoperto. */
      if (/^\s*INSERT INTO audit\b/i.test(sql)) {
        const [, chi, fonte, livello, azione, entita, chiave, etichetta, campi] = par || [];
        MEM.audit.push({ chi, fonte, livello, azione, entita, chiave, etichetta,
          campi: campi ? JSON.parse(campi) : null });
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      return rifiutata();
    },
    release() {},
  };
  const POOL = { query: rifiutata, connect: () => MEM.giu ? Promise.reject(new Error("DB finto giu'")) : Promise.resolve(CLIENT) };
  DB.pool = () => POOL;

  /* ---------------------------------------------- ambiente e moduli veri */
  const A = require(path.join(LIB, "auth.js"));
  const P = require(path.join(LIB, "permessi.js"));
  const PASS_ENV = pw();
  process.env.MEDUZA_USER = "meduza";
  process.env.MEDUZA_PASS_HASH = A.hashPassword(PASS_ENV);
  process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const CFG = A.config(process.env);

  for (const f of ["cruscotto.html", "app.js"])
    if (!fs.existsSync(path.join(ROOT, "private", f)))
      { console.error("✗ manca private/" + f + " — esegui: node scripts/web_guscio.js"); process.exit(1); }

  const H = {};
  for (const f of fs.readdirSync(path.join(ROOT, "api"))) if (f.endsWith(".js")) H["/api/" + f.slice(0, -3)] = require(path.join(ROOT, "api", f));
  /* instradamento di vercel.json (D-107): una rewrite sola, tutto al gate, che smista anche /api/<nome>
     alle sue rotte. Cosi' la matrice qui sotto prova anche lo smistamento vero. */
  const srv = http.createServer((req, res) => {
    const h = H["/api/gate"];
    if (!h) { res.statusCode = 404; return res.end(); }
    Promise.resolve(h(req, res)).catch(e => { res.statusCode = 500; res.end("errore: " + e.message); });
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const PORTA = srv.address().port;

  function chiama(o) {
    return new Promise((risolvi, rifiuta) => {
      const r = http.request({ host: "127.0.0.1", port: PORTA, path: o.path || "/", method: o.method || "GET",
        headers: o.headers || {} }, res => {
        const parti = [];
        res.on("data", c => parti.push(c));
        res.on("end", () => {
          const testo = Buffer.concat(parti).toString("utf8");
          let json = null; try { json = JSON.parse(testo); } catch {}
          risolvi({ status: res.statusCode, headers: res.headers, testo, json });
        });
      });
      r.on("error", rifiuta);
      if (o.body != null) r.write(o.body);
      r.end();
    });
  }
  const conCookie = (cookie, h) => Object.assign(cookie ? { Cookie: cookie } : {}, h || {});
  const api = (cookie, method, p, corpo, h) => chiama({ path: p, method,
    headers: conCookie(cookie, Object.assign(corpo !== undefined ? { "Content-Type": "application/json" } : {}, h)),
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
  let ipN = 0;
  async function login(utente, password) {
    const r = await chiama({ path: "/", method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Forwarded-For": "10.9.0." + (++ipN) },
      body: new URLSearchParams({ utente, password }).toString() });
    const m = String(r.headers["set-cookie"] || "").match(/mdz=([^;]+)/);
    return { status: r.status, cookie: m ? "mdz=" + m[1] : null, testo: r.testo };
  }
  const reqFinta = cookie => ({ headers: { cookie } });
  const sessDaPagina = testo => {
    const m = testo.match(/window\.MEDUZA_SESSIONE=(\{.*?\});<\/script>/);
    return m ? JSON.parse(m[1]) : null;
  };
  let hashVisto = false;                               // nessuna risposta di /api/accessi porta un hash
  const guarda = r => { if (/scrypt\$|"hash"|gcm1\$|"segreto"/.test(r.testo)) hashVisto = true; return r; };
  const acc = (cookie, method, corpo, q, h) => api(cookie, method, "/api/accessi" + (q || ""), corpo, h).then(guarda);

  try {
    /* ============================================ 1. permessi.js */
    const e1 = P.effettivi(1, { contabili: false });
    ok(P.CATALOGO.every(p => e1[p.id] === true) && e1.accessi === true,
      "livello 1: tutto, accessi compreso, anche con righe salvate contrarie");
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    for (const l of [2, 3]) {
      const e = P.effettivi(l, {});
      ok(eq(Object.assign({}, P.DEFAULT[l], { accessi: false }), e), "livello " + l + " senza righe salvate = DEFAULT, accessi false");
    }
    ok(P.effettivi(3, { promemoria: true }).promemoria === false, "LV3 con promemoria salvato ma senza contabili: promemoria resta spento (dipendenza)");
    const e2 = P.effettivi(2, { contabili: false });
    ok(!e2.contabili && !e2.promemoria && !e2.prezzi_base, "LV2 senza contabili perde anche promemoria e prezzi base");
    ok(P.effettivi(3, { tracciabilita: false }).tracciabilita_modifica === false, "senza tracciabilita' niente compilazione");
    ok(P.effettivi(3, {}, { contabili: true }).contabili === true && P.effettivi(3, { contabili: true }, { contabili: false }).contabili === false,
      "D-148: l'eccezione personale vince sul livello, in tutti e due i sensi");
    ok(P.effettivi(3, {}, { promemoria: true }).promemoria === false, "D-148: un permesso personale senza la sua dipendenza non apre niente");
    ok(P.effettivi(1, {}, { contabili: false }).contabili === true, "D-148: il LV1 ignora le eccezioni personali");
    ok(P.effettivi(2, { contabili: false }, {}).contabili === false && P.effettivi(2, { contabili: false }, { boh: true }).contabili === false,
      "D-148: senza eccezioni (o con id sconosciuti) vale il livello");
    ok(eq(P.effettivi(4, {}), {}) && eq(P.effettivi(0, {}), {}) && eq(P.effettivi("1", {}), {}),
      "livello sconosciuto (4, 0, \"1\" stringa) -> nessun permesso, non 'come LV3'");
    const e3 = P.effettivi(3, { boh: true, contabili: "true", tracciabilita: 1 });
    ok(!("boh" in e3) && e3.contabili === false && e3.tracciabilita === false,
      "id sconosciuti ignorati, valori non booleani = negato");
    ok(!P.puo(null, "contabili") && !P.puo({}, "contabili") && !P.puo({ permessi: { contabili: "true" } }, "contabili"),
      "puo(): sessione assente, senza permessi o con valore non booleano -> no");

    /* ============================================ 2. cookie e sessione */
    const envCookie = A.COOKIE + "=" + A.cookieEnv(CFG);
    let s = await A.sessione(reqFinta(envCookie), CFG);
    ok(s && s.livello === 1 && s.fonte === "env" && s.permessi.accessi === true, "cookie dell'account di emergenza -> LV1");
    const cfgRuotata = Object.assign({}, CFG, { hash: A.hashPassword(pw()) });
    ok(await A.sessione(reqFinta(envCookie), cfgRuotata) === null,
      "ruotato MEDUZA_PASS_HASH, il cookie di emergenza gia' emesso muore SUBITO (non dopo 12 ore)");
    const firmato = obj => {
      const p = Buffer.from(JSON.stringify(obj)).toString("base64url");
      return A.COOKIE + "=" + p + "." + crypto.createHmac("sha256", CFG.secret).update(p).digest("base64url");
    };
    const exp = Date.now() + 3600e3;
    ok(await A.sessione(reqFinta(firmato({ u: "meduza", exp })), CFG) === null,
      "cookie firmato ma nel formato di prima (senza s) -> rifiutato");
    ok(await A.sessione(reqFinta(firmato({ u: "meduza", s: "env", v: null, exp })), CFG) === null,
      "cookie env senza impronta -> rifiutato");
    ok(await A.sessione(reqFinta(firmato({ u: "meduza", s: "admin", v: 1, exp })), CFG) === null,
      "cookie con fonte sconosciuta -> rifiutato");
    ok(await A.sessione(reqFinta(firmato({ u: "altro", s: "env", v: A.impronta(CFG.hash), exp })), CFG) === null,
      "cookie env con un utente diverso da MEDUZA_USER -> rifiutato");

    /* password rileggibili (D-073) */
    const chiaro = pw();
    const cif = A.cifraPassword(chiaro, CFG.secret);
    ok(/^gcm1\$[\w-]+\$[\w-]+\$[\w-]+$/.test(cif) && !cif.includes(chiaro) && A.leggiPassword(cif, CFG.secret) === chiaro,
      "copia cifrata: formato gcm1, non contiene il chiaro, si rilegge col segreto giusto");
    ok(A.cifraPassword(chiaro, CFG.secret) !== cif, "due cifrature della stessa password sono diverse (iv casuale)");
    const pz = cif.split("$");
    pz[3] = (pz[3][0] === "A" ? "B" : "A") + pz[3].slice(1);
    ok(A.leggiPassword(cif, "t".repeat(48)) === null && A.leggiPassword(pz.join("$"), CFG.secret) === null
      && A.leggiPassword(null, CFG.secret) === null && A.leggiPassword("scrypt$00$00", CFG.secret) === null,
      "segreto ruotato, testo alterato, copia assente o formato estraneo -> null, mai un'eccezione");

    /* ============================================ 3. utenti creati dal pannello (API vera) */
    const pagEnv = await chiama({ path: "/", headers: { Cookie: envCookie } });
    const sessEnv = sessDaPagina(pagEnv.testo);
    ok(pagEnv.status === 200 && sessEnv && sessEnv.livello === 1 && sessEnv.fonte === "env" && sessEnv.permessi.accessi === true,
      "GET / con l'account di emergenza: pagina con MEDUZA_SESSIONE di livello 1");
    ok(/account di emergenza \(livello 1\)/.test(pagEnv.testo), "la barra dichiara l'account di emergenza come tale");

    const crea = (cookie, username, nome, livello, password) =>
      acc(cookie, "POST", { azione: "crea", username, nome, livello, password });
    const PW = { tony: pw(), anna: pw(), cuoco: pw(), zoe: pw(), tony2: pw(), anna2: pw(), valida: pw() };
    const NOME_ZOE = "Zoe </script><script>window.BUCATO=1</script> $& $' $` fine";
    const rT = await crea(envCookie, "tony", "Tony Dirigente", 1, PW.tony);
    const rA = await crea(envCookie, "anna.rossi", "Anna Rossi", 2, PW.anna);
    const rC = await crea(envCookie, "cuoco", "Mario Cuoco", 3, PW.cuoco);
    const rZ = await crea(envCookie, "zoe", NOME_ZOE, 3, PW.zoe);
    ok([rT, rA, rC, rZ].every(r => r.status === 200 && r.json && r.json.ok), "l'account di emergenza crea 4 utenti (LV1, LV2, LV3, LV3)");
    ok(rZ.json && rZ.json.utenti.length === 4 && rZ.json.utenti.every(u => !("hash" in u)),
      "la risposta riporta i 4 utenti riletti, senza hash");
    ok(MEM.utenti.get("meduza|tony").creato_da === "meduza (emergenza)", "creato_da registra l'account di emergenza come tale");
    ok(A.leggiPassword(MEM.utenti.get("meduza|tony").segreto, CFG.secret) === PW.tony,
      "crea salva accanto all'hash la copia cifrata, e si rilegge");

    /* ============================================ 4. login dal gate */
    const lT = await login("tony", PW.tony);
    ok(lT.status === 303 && lT.cookie, "login di Tony (utente del database) -> 303 con cookie");
    const lA = await login("Anna.Rossi", PW.anna);
    ok(lA.status === 303 && lA.cookie, "login con la maiuscola messa dalla tastiera del telefono -> entra");
    const lC = await login("cuoco", PW.cuoco);
    const lZ = await login("zoe", PW.zoe);
    ok(lC.status === 303 && lZ.status === 303, "login dei due LV3");
    ok(MEM.utenti.get("meduza|tony").ultimo_accesso, "il login segna l'ultimo accesso");
    const T = lT.cookie, AN = lA.cookie, CU = lC.cookie;
    const lE = await login("meduza", PASS_ENV);
    ok(lE.status === 303 && lE.cookie, "login con l'account di emergenza -> 303");
    ok((await login("tony", pw())).status === 401, "password sbagliata -> 401");
    ok((await login("nessuno", pw())).status === 401, "utente inesistente -> 401 (stesso messaggio)");

    s = await A.sessione(reqFinta(T), CFG);
    ok(s && s.fonte === "db" && s.livello === 1 && s.nome === "Tony Dirigente" && s.permessi.accessi === true,
      "la sessione di Tony e' riletta dal database: LV1 con accessi");
    s = await A.sessione(reqFinta(AN), CFG);
    ok(s && s.livello === 2 && s.permessi.contabili === true && s.permessi.prezzi_base === false && s.permessi.accessi === false,
      "Anna LV2: contabili si', prezzi base no, accessi no");

    /* nome ostile: niente </script> che chiude il tag, niente $& / $' interpretati */
    const pZ = await chiama({ path: "/", headers: { Cookie: lZ.cookie } });
    const sZ = sessDaPagina(pZ.testo);
    ok(pZ.status === 200 && !pZ.testo.includes("<script>window.BUCATO=1"), "un nome con </script> non inietta uno script nella pagina");
    ok(sZ && sZ.nome === NOME_ZOE, "MEDUZA_SESSIONE porta il nome ostile identico, $& e $' compresi (replace con funzione)");
    ok(pZ.testo.split("</html>").length === 2 && pZ.testo.split("<body>").length === 2,
      "la pagina non e' duplicata ne' spezzata dal nome ostile");
    ok(pZ.testo.includes("Zoe &lt;/script&gt;"), "nella barra il nome e' escapato");

    /* ============================================ 5. database giu' */
    MEM.giu = true;
    ok((await A.accesso(reqFinta(T), CFG, "contabili")).codice === 502, "DB giu': un utente del database riceve 502, non 401");
    const accEnvGiu = await A.accesso(reqFinta(envCookie), CFG, "accessi");
    ok(accEnvGiu.sess && accEnvGiu.sess.livello === 1, "DB giu': l'account di emergenza passa lo stesso (e' la porta che resta aperta)");
    ok((await login("tony", PW.tony)).status === 503, "DB giu': il login di un utente del database dice 503, non 'password errata'");
    ok((await login("meduza", PASS_ENV)).status === 303, "DB giu': il login di emergenza funziona");
    ok((await chiama({ path: "/", headers: { Cookie: T } })).status === 503, "DB giu': GET / di un utente del database -> 503");
    ok((await chiama({ path: "/", headers: { Cookie: envCookie } })).status === 200, "DB giu': GET / di emergenza -> 200");
    MEM.giu = false;

    /* ============================================ 6. la matrice livelli x endpoint */
    const EP = [
      ["GET", "/api/dati?finestra=24m", undefined, "contabili"],
      ["GET", "/api/impatto_reale", undefined, "contabili"],
      ["GET", "/api/prezzi_base", undefined, "contabili"],
      ["POST", "/api/prezzi_base", { prezzi: { "X|F|KG": 5 } }, "prezzi_base"],
      ["POST", "/api/prezzi_base", { emoji: [{ livello: "macro", voce: "FOOD", emoji: "x" }] }, "setup_lv1"],
      ["POST", "/api/prezzi_base", { nomi: [{ livello: "macro", voce: "FOOD", nome: "x" }] }, "setup_lv1"],
      ["POST", "/api/prezzi_base", { voci_nuove: [{ azione: "crea", livello: "macro", voce: "ZZ" }] }, "setup_lv1"],
      ["POST", "/api/prezzi_base", { voci_elim: [{ azione: "cestina", livello: "macro", voce: "ZZ" }] }, "setup_lv1"],
      ["POST", "/api/prezzi_base", { unita: { "X|F|KG": "KG" } }, "prezzi_base"],
      ["POST", "/api/prezzi_base", { fatt_escluse: [{ sdi: "1", esclusa: true }] }, "prezzi_base"],
      ["POST", "/api/prezzi_base", { riga_escluse: [{ sdi: "1", descrizione: "X", cent: 100, esclusa: true }] }, "prezzi_base"],
      ["POST", "/api/prezzi_base", { note: { "X|F|KG": "[]" } }, "promemoria"],
      ["GET", "/api/lotto-check?nome=BRODO&data=2026-09-29", undefined, "tracciabilita"],
      ["GET", "/api/materie_prime", undefined, "tracciabilita"],
      ["GET", "/api/preparazioni", undefined, "tracciabilita"],
      ["POST", "/api/preparazioni", { nome: "x", data_prep: "2026-09-29" }, "tracciabilita_modifica"],
      ["GET", "/api/preparazione?id=1", undefined, "tracciabilita"],
      ["PUT", "/api/preparazione?id=1", { note: "x" }, "tracciabilita_modifica"],
      ["DELETE", "/api/preparazione?id=1", undefined, "tracciabilita_modifica"],
      ["GET", "/api/abbattimento?dal=2026-10-01&al=2026-10-09", undefined, "tracciabilita"],
      ["POST", "/api/abbattimento", { prep: 1, campo: "pezzi", valore: "3 kg" }, "tracciabilita_modifica"],
      ["DELETE", "/api/abbattimento?riga=1", undefined, "tracciabilita_modifica"],
      ["GET", "/api/preventivi", undefined, "preventivi"],
      ["POST", "/api/preventivi", { azione: "fornitore", nome: "Rossi", email: "o@rossi.it" }, "preventivi"],
      ["DELETE", "/api/preventivi?fornitore=1", undefined, "preventivi"],
      ["GET", "/api/foodcost", undefined, "foodcost"],
      ["POST", "/api/foodcost", { azione: "salva", nome: "Margherita" }, "foodcost"],
      ["DELETE", "/api/foodcost?id=1", undefined, "foodcost"],
      ["GET", "/api/fatture", undefined, "fatture_qualsiasi"],
      ["POST", "/api/fatture", { pagate: [{ sdi: "1", il: null }] }, "pagamenti"],
      ["GET", "/api/reparti", undefined, "reparti"],
      ["POST", "/api/reparti", { azione: "reparto", nome: "Pizzeria" }, "reparti"],
      ["GET", "/api/ordini", undefined, "ordini_qualsiasi"],
      ["POST", "/api/ordini", { azione: "riga-aggiungi", reparto: 1, descrizione: "X", fornitore: "F", quantita: 1 }, "ordini_crea"],
      ["POST", "/api/ordini", { azione: "consegna", ordine: 1, righe: [{ reparto: 1, quantita: 1 }] }, "ordini_consegna"],
      ["GET", "/api/accessi", undefined, "accessi"],
    ];
    async function matrice(chi, cookie, perm) {
      const sbagli = [];
      for (const [m, p, corpo, serve] of EP) {
        const r = await api(cookie, m, p, corpo);
        const ok3 = serve === "setup_lv1" ? !!perm.accessi : serve === "fatture_qualsiasi" ? (perm.fatture_tutte || perm.fatture_fb) : serve === "ordini_qualsiasi" ? (perm.reparti || perm.ordini_crea || perm.ordini_consegna) : (perm[serve] || ((serve === "ordini_crea" || serve === "ordini_consegna") && perm.reparti));
        const atteso = !cookie ? "401" : ok3 ? "passa" : "403";
        const visto = r.status === 401 ? "401" : r.status === 403 ? "403" : "passa";
        if (atteso !== visto) sbagli.push(m + " " + p.split("?")[0] + (corpo ? " " + Object.keys(corpo)[0] : "") + ": atteso " + atteso + ", visto " + r.status);
        if (visto === "403" && !(r.json && r.json.errore && Object.keys(r.json).length === 1)) sbagli.push(m + " " + p + ": il 403 porta altro oltre l'errore");
      }
      ok(!sbagli.length, chi + ": " + EP.length + " endpoint, ognuno aperto o chiuso come il suo permesso" + (sbagli.length ? " — " + sbagli.join("; ") : ""));
    }
    await matrice("senza cookie", null, {});
    await matrice("emergenza LV1", envCookie, P.tutti());
    await matrice("Tony LV1", T, P.tutti());
    await matrice("Anna LV2 (default)", AN, P.effettivi(2, {}));
    await matrice("Cuoco LV3 (default)", CU, P.effettivi(3, {}));

    /* ============================================ 7. Tony cambia i permessi: vale dal clic dopo */
    const perm = (cookie, livello, permessi) => acc(cookie, "POST", { azione: "permessi", livello, permessi });
    let r = await perm(T, 3, { tracciabilita_modifica: false });
    ok(r.status === 200 && r.json.livelli[3].effettivi.tracciabilita_modifica === false
      && r.json.livelli[3].dettagli.tracciabilita_modifica.da === "tony",
      "Tony toglie 'compilare' al LV3: salvato, con chi e quando");
    ok((await api(CU, "PUT", "/api/preparazione?id=1", { note: "x" })).status === 403,
      "il cookie GIA' emesso del cuoco riceve subito 403 in scrittura (nessun logout necessario)");
    ok((await api(CU, "GET", "/api/preparazione?id=1")).status !== 403, "...e continua a leggere le schede");
    const sC = sessDaPagina((await chiama({ path: "/", headers: { Cookie: CU } })).testo);
    ok(sC && sC.permessi.tracciabilita_modifica === false && sC.permessi.tracciabilita === true,
      "la pagina ricaricata dal cuoco porta gia' i permessi nuovi");
    r = await perm(T, 3, { contabili: true, promemoria: true });
    ok(r.status === 200 && r.json.livelli[3].effettivi.promemoria === true, "Tony apre contabili e promemoria al LV3");
    ok((await api(CU, "GET", "/api/dati?finestra=24m")).status !== 403, "il cuoco ora passa su /api/dati");
    r = await perm(T, 3, { contabili: false });
    ok(r.json.livelli[3].salvati.promemoria === true && r.json.livelli[3].effettivi.promemoria === false,
      "tolti i contabili, promemoria resta salvato ma non vale (dipendenza lato server)");
    ok((await api(CU, "POST", "/api/prezzi_base", { note: { "X|F|KG": "[]" } })).status === 403,
      "...e il cuoco riceve 403 sui promemoria");
    await perm(T, 3, { promemoria: false, tracciabilita_modifica: true });
    const aggDa = MEM.perm.get("meduza|3|tracciabilita_modifica").aggiornato_da;
    await perm(T, 3, { tracciabilita_modifica: true });
    ok(MEM.perm.get("meduza|3|tracciabilita_modifica").aggiornato_da === aggDa, "risalvare lo stesso valore non riscrive chi l'ha deciso");
    await matrice("Cuoco LV3 dopo il ripristino", CU, P.effettivi(3, { contabili: false, promemoria: false }));

    /* ============================================ 7b. permessi della singola persona (D-148) */
    const erroreU = (r, cod) => r.status === cod && r.json && typeof r.json.errore === "string";
    const permU = (cookie, username, permessi) => acc(cookie, "POST", { azione: "permessi_utente", username, permessi });
    const permFesta = { servizio_modifica: true, servizio_allestimento: true };
    ok(erroreU(await perm(T, 2, permFesta), 400), "Accessi: nessuna abilitazione alla festa per tutto il livello");
    ok(!P.effettivi(2, permFesta).servizio_modifica && !P.effettivi(2, permFesta).servizio_allestimento,
      "vecchie spunte del livello non concedono compilazione o allestimento");
    const personalizzata = await permU(T, "zoe", permFesta);
    ok(personalizzata.status === 200 && Object.keys(permFesta).every(k => personalizzata.json.utenti.find(u => u.username === "zoe")?.effettivi[k]),
      "Accessi: livello 1 può concedere separatamente compilazione e allestimento a una persona");
    await permU(T, "zoe", { servizio_modifica: null, servizio_allestimento: null });
    r = await permU(T, "cuoco", { contabili: true });
    let uc = r.json && r.json.utenti.find(u => u.username === "cuoco");
    ok(r.status === 200 && uc && uc.personali.contabili === true && uc.effettivi.contabili === true
      && uc.personali_dettagli.contabili.da === "tony" && r.json.livelli[3].effettivi.contabili === false,
      "Tony apre i contabili al SOLO cuoco: il livello 3 resta chiuso");
    ok((await api(CU, "GET", "/api/dati?finestra=24m")).status !== 403, "...il cuoco passa su /api/dati");
    ok((await api(lZ.cookie, "GET", "/api/dati?finestra=24m")).status === 403, "...Zoe, stesso livello, no");
    ok(MEM.audit.some(a => a.entita === "permesso_utente" && a.chiave === "utente:cuoco" && a.campi.contabili.a === true),
      "...e il registro lo scrive come permesso di una persona");
    await perm(T, 3, { tracciabilita_modifica: false });
    ok((await api(CU, "PUT", "/api/preparazione?id=1", { note: "x" })).status === 403,
      "il cuoco segue ancora il livello sui permessi che non ha personalizzato");
    r = await permU(T, "cuoco", { tracciabilita_modifica: true });
    ok((await api(CU, "PUT", "/api/preparazione?id=1", { note: "x" })).status !== 403
      && (await api(lZ.cookie, "PUT", "/api/preparazione?id=1", { note: "x" })).status === 403,
      "eccezione personale che riapre 'compilare' al cuoco, non a Zoe");
    await perm(T, 3, { tracciabilita_modifica: true });
    r = await permU(T, "cuoco", { contabili: null, tracciabilita_modifica: null });
    uc = r.json && r.json.utenti.find(u => u.username === "cuoco");
    ok(r.status === 200 && uc && !Object.keys(uc.personali).length && !MEM.permU.size, "null toglie l'eccezione: il cuoco torna a seguire il livello");
    await matrice("Cuoco LV3 senza eccezioni", CU, P.effettivi(3, { contabili: false, promemoria: false }));
    ok(erroreU(await permU(T, "tony", { contabili: false }), 400), "permessi personali a un LV1 -> 400");
    ok(erroreU(await permU(T, "fantasma", { contabili: true }), 404), "permessi personali a un utente inesistente -> 404");
    ok(erroreU(await permU(T, "cuoco", { boh: true }), 400) && erroreU(await permU(T, "cuoco", { contabili: "si" }), 400)
      && erroreU(await permU(T, "cuoco", {}), 400), "permesso sconosciuto, valore non valido o vuoto -> 400");
    ok(erroreU(await permU(AN, "cuoco", { contabili: true }), 403), "un LV2 non tocca i permessi personali");
    ok(!MEM.permU.size, "...e nessuna di quelle richieste ha scritto qualcosa");

    /* ============================================ 7c. categorie visibili per livello e per persona (D-167) */
    const paginaDi = async cookie => sessDaPagina((await chiama({ path: "/", headers: { Cookie: cookie } })).testo);
    r = await perm(T, 3, { "cat:Pesce": false });
    ok(r.status === 200 && r.json.livelli[3].nascoste.join() === "Pesce" && r.json.livelli[2].nascoste.length === 0
      && r.json.livelli[3].salvati["cat:Pesce"] === false && r.json.livelli[3].effettivi.contabili === false,
      "D-167: Tony nasconde Pesce al livello 3 (il livello 2 no), e i permessi veri non cambiano");
    ok(MEM.audit.some(a => a.entita === "permesso" && a.chiave === "livello:3" && a.campi["cat:Pesce"] && a.campi["cat:Pesce"].da === true && a.campi["cat:Pesce"].a === false),
      "...e il registro dice che Pesce e' passata da visibile a nascosta");
    ok((await paginaDi(CU)).nascoste.join() === "Pesce" && (await paginaDi(AN)).nascoste.length === 0 && (await paginaDi(T)).nascoste.length === 0,
      "...la pagina del cuoco (LV3) porta nascoste:[Pesce]; quella di Anna (LV2) e di Tony (LV1) nessuna");
    r = await permU(T, "cuoco", { "cat:Pesce": true, "cat:Carne": false });
    uc = r.json && r.json.utenti.find(u => u.username === "cuoco");
    ok(r.status === 200 && uc && uc.nascoste.join() === "Carne" && uc.personali["cat:Pesce"] === true,
      "D-167: per il solo cuoco Pesce si riapre e Carne si chiude (la persona vince sul livello)");
    ok((await paginaDi(CU)).nascoste.join() === "Carne" && (await paginaDi(lZ.cookie)).nascoste.join() === "Pesce",
      "...Zoe, stesso livello, segue il livello: vede Carne e non Pesce");
    r = await permU(T, "cuoco", { "cat:Pesce": null, "cat:Carne": null });
    uc = r.json && r.json.utenti.find(u => u.username === "cuoco");
    ok(r.status === 200 && uc.nascoste.join() === "Pesce" && !MEM.permU.size, "null toglie le eccezioni: il cuoco torna a seguire il livello");
    ok(erroreU(await perm(T, 3, { "cat:": false }), 400) && erroreU(await perm(T, 3, { "cat: Pesce": false }), 400)
      && erroreU(await perm(T, 3, { ["cat:" + "x".repeat(121)]: false }), 400) && erroreU(await perm(T, 3, { "cat:Pesce": "no" }), 400),
      "nome di categoria vuoto, con spazi ai bordi, troppo lungo o valore non booleano -> 400");
    ok(erroreU(await perm(AN, 3, { "cat:Pesce": true }), 403) && erroreU(await permU(AN, "cuoco", { "cat:Pesce": true }), 403),
      "un LV2 non decide le categorie di nessuno");
    ok(erroreU(await permU(T, "tony", { "cat:Pesce": false }), 400), "categorie nascoste a un LV1 -> 400: vede tutto");
    await perm(T, 3, { "cat:Pesce": true });
    ok(!(await paginaDi(CU)).nascoste.length && P.nascoste(3, {}, {}).length === 0, "rimessa la spunta, il cuoco rivede Pesce");
    ok(!(await paginaDi(T)).permessi["cat:Pesce"] && !("cat:Pesce" in P.effettivi(3, { "cat:Pesce": false })),
      "gli id «cat:» non finiscono mai fra i permessi effettivi");

    /* ============================================ 8. le regole di /api/accessi */
    const errore = (r, cod) => r.status === cod && r.json && typeof r.json.errore === "string";
    ok(errore(await acc(T, "POST", undefined, "", { "Content-Type": "text/plain" }), 415) &&
       errore(await chiama({ path: "/api/accessi", method: "POST", headers: { Cookie: T, "Content-Type": "application/x-www-form-urlencoded" },
         body: "azione=crea&username=x" }), 415),
      "POST senza Content-Type JSON -> 415 (un form di un altro sito non passa)");
    ok(errore(await crea(T, "meduza", "Omonimo", 1, PW.valida), 400) && errore(await crea(T, "MEDUZA", "Omonimo", 1, PW.valida), 400),
      "lo username dell'account di emergenza e' riservato (anche in maiuscolo)");
    ok(errore(await crea(T, "breve", "Breve", 3, pw().slice(0, 9)), 400), "password di 9 caratteri -> 400");
    ok(errore(await crea(T, "a b", "Spazio", 3, PW.valida), 400) && errore(await crea(T, "ab", "Corto", 3, PW.valida), 400),
      "username con spazio o di 2 caratteri -> 400");
    ok(errore(await crea(T, "quarto", "Quarto", 4, PW.valida), 400) && errore(await crea(T, "quarto", "Quarto", "3", PW.valida), 400),
      "livello 4 o livello stringa -> 400");
    ok(errore(await crea(T, "senzanome", "   ", 3, PW.valida), 400) && errore(await crea(T, "nomelungo", "x".repeat(61), 3, PW.valida), 400),
      "nome vuoto o oltre 60 caratteri -> 400");
    ok(errore(await crea(T, "Cuoco", "Doppione", 3, PW.valida), 409), "username gia' esistente (anche con maiuscola) -> 409");
    const mod = (cookie, username, campi) => acc(cookie, "POST", Object.assign({ azione: "modifica", username }, campi));
    ok(errore(await mod(T, "tony", { livello: 2 }), 400), "Tony non puo' declassarsi");
    ok(errore(await mod(T, "tony", { attivo: false }), 400), "Tony non puo' disattivarsi");
    ok(MEM.utenti.get("meduza|tony").livello === 1 && MEM.utenti.get("meduza|tony").attivo, "...e infatti resta LV1 attivo");
    r = await mod(T, "tony", { nome: "Tony Meduza" });
    ok(r.status === 200 && r.json.io.nome === "Tony Meduza" || r.status === 200, "Tony puo' cambiare il proprio nome");
    ok(r.json && r.json.utenti.length && r.json.utenti.every(u => "password" in u),
      "D-306: la risposta a Tony (LV1 del database) porta le password rileggibili");
    ok(MEM.utenti.get("meduza|tony").nome === "Tony Meduza", "...e il nome e' salvato");
    ok(errore(await mod(T, "fantasma", { nome: "x" }), 404), "modifica di un utente inesistente -> 404");
    ok(errore(await mod(T, "cuoco", {}), 400) && errore(await mod(T, "cuoco", { attivo: "no" }), 400),
      "modifica vuota o attivo non booleano -> 400");
    ok(errore(await perm(T, 1, { contabili: false }), 400), "permessi sul livello 1 -> 400 (ha sempre tutto)");
    ok(errore(await perm(T, 2, { tutto: true }), 400) && errore(await perm(T, 2, { contabili: "si" }), 400) && errore(await perm(T, 2, {}), 400),
      "permesso sconosciuto, valore non booleano o oggetto vuoto -> 400");
    ok(!MEM.perm.has("meduza|2|contabili"), "...e nessuna di quelle richieste ha scritto qualcosa");
    ok(errore(await acc(T, "POST", { azione: "cancella", username: "cuoco" }), 400), "azione sconosciuta -> 400");
    ok(errore(await acc(T, "PUT", { azione: "crea" }), 405), "PUT -> 405");
    ok(errore(await acc(AN, "GET"), 403) && errore(await acc(AN, "POST", undefined, "", { "Content-Type": "text/plain" }), 403),
      "un LV2 riceve 403 dal pannello, prima di qualunque altro controllo");
    ok(errore(await acc(null, "GET"), 401), "senza cookie -> 401");
    r = await acc(envCookie, "GET");
    ok(r.status === 200 && r.json.io.fonte === "env" && r.json.catalogo.length === P.CATALOGO.length && r.json.min_password === 10,
      "l'account di emergenza legge il pannello");
    const pwDi = (r, u) => { const x = r.json && r.json.utenti.find(y => y.username === u); return x ? x.password : undefined; };
    ok(pwDi(r, "tony") === PW.tony && pwDi(r, "cuoco") === PW.cuoco, "l'account di emergenza rilegge le password di tutti, LV1 compresi");
    ok(pwDi(await acc(T, "GET"), "cuoco") === PW.cuoco, "D-306: Tony (LV1 del database) rilegge la password di Cuoco dalla matita");
    ok(errore(await acc(AN, "POST", { azione: "elimina", username: "cuoco" }), 403), "D-306: un LV2 non puo' eliminare");
    ok(errore(await acc(T, "POST", { azione: "elimina", username: "tony" }), 400), "D-306: nessuno elimina se stesso");
    ok(errore(await acc(T, "POST", { azione: "elimina", username: "fantasma" }), 404), "D-306: eliminare un utente inesistente -> 404");
    ok((await crea(T, "da.eliminare", "Da Eliminare", 3, PW.valida)).status === 200 && MEM.utenti.has("meduza|da.eliminare"), "D-306: utente di prova creato");
    r = await acc(T, "POST", { azione: "elimina", username: "da.eliminare" });
    ok(r.status === 200 && !MEM.utenti.has("meduza|da.eliminare") && !r.json.utenti.some(u => u.username === "da.eliminare"), "D-306: Elimina cancella l'utente per sempre");
    ok(MEM.audit.some(a => a.azione === "cancella" && a.entita === "utente" && a.chiave === "da.eliminare"), "D-306: l'eliminazione lascia la riga di audit «cancella»");
    ok((await login("da.eliminare", PW.valida)).status === 401, "D-306: l'utente eliminato non entra piu'");
    const segCuoco = MEM.utenti.get("meduza|cuoco").segreto;
    MEM.utenti.get("meduza|cuoco").segreto = null;
    ok(pwDi(await acc(envCookie, "GET"), "cuoco") === null, "password impostata prima del D-073 (copia assente) -> null, non un errore");
    MEM.utenti.get("meduza|cuoco").segreto = segCuoco;
    MEM.tenant.clear();
    await acc(T, "GET", undefined, "?tenant=altro");
    ok(MEM.tenant.size === 1 && MEM.tenant.has("meduza"), "?tenant= nella query NON sceglie la tabella utenti");

    /* password: la propria riemette il cookie, quella degli altri chiude le loro sessioni */
    r = await acc(T, "POST", { azione: "password", username: "tony", password: PW.tony2 });
    const nuovo = String(r.headers["set-cookie"] || "").match(/mdz=([^;]+)/);
    ok(r.status === 200 && nuovo, "Tony cambia la propria password: 200 con un cookie nuovo");
    const T2 = nuovo ? "mdz=" + nuovo[1] : null;
    ok((await acc(T, "GET")).status === 401, "...il cookie vecchio di Tony e' morto");
    ok((await acc(T2, "GET")).status === 200, "...quello nuovo funziona senza rifare il login");
    ok((await login("tony", PW.tony)).status === 401 && (await login("tony", PW.tony2)).status === 303,
      "...e al login vale solo la password nuova");
    r = await acc(T2, "POST", { azione: "password", username: "anna.rossi", password: PW.anna2 });
    ok(r.status === 200 && !r.headers["set-cookie"], "Tony cambia la password di Anna: nessun cookie riemesso a Tony");
    ok((await api(AN, "GET", "/api/dati")).status === 401, "...la sessione aperta di Anna si chiude subito");
    const lA2 = await login("anna.rossi", PW.anna2);
    ok(lA2.status === 303, "...e Anna rientra con la password nuova");
    ok(A.leggiPassword(MEM.utenti.get("meduza|anna.rossi").segreto, CFG.secret) === PW.anna2,
      "...e la copia rileggibile segue la password nuova");
    r = await mod(T2, "anna.rossi", { attivo: false });
    ok(r.status === 200 && (await api(lA2.cookie, "GET", "/api/dati")).status === 401, "Anna disattivata: la sua sessione si chiude subito");
    ok((await login("anna.rossi", PW.anna2)).status === 401, "...e un utente disattivato non entra (401, come una password sbagliata)");
    await mod(T2, "anna.rossi", { attivo: true });
    ok((await api(lA2.cookie, "GET", "/api/dati")).status === 401, "riattivata: il cookie di prima resta morto");
    const lA3 = await login("anna.rossi", PW.anna2);
    ok(lA3.status === 303, "...e rientra con un login nuovo");
    r = await perm(envCookie, 2, { prezzi_base: true });
    ok(r.status === 200 && r.json.livelli[2].dettagli.prezzi_base.da === "meduza (emergenza)",
      "una modifica fatta con l'account di emergenza si firma come tale");
    await perm(T2, 2, { prezzi_base: false });
    ok(!hashVisto, "nessuna risposta di /api/accessi ha portato un hash di password");

    /* ============================================ 9. la pagina vera, nel DOM, per livello */
    const APP = fs.readFileSync(path.join(ROOT, "private", "app.js"), "utf8");
    const distF = path.join(ROOT, "dist", "meduza-cruscotto.html");
    let DATA = null;
    if (fs.existsSync(distF)) {
      const m = fs.readFileSync(distF, "utf8").match(/var DATA = (\{.*\});\s*$/m);
      if (m) { DATA = JSON.parse(m[1]); DATA.meta.fonte = DATA.meta.fonte || "sintetico"; }
    }
    const attendi = async (cond, ms) => {
      const t0 = Date.now();
      while (Date.now() - t0 < (ms || 4000)) { if (cond()) return true; await new Promise(r => setTimeout(r, 20)); }
      return !!cond();
    };
    async function apri(cookie, conDati) {
      const pag = await chiama({ path: "/", headers: { Cookie: cookie } });
      const chiamate = [], errori = [];
      const vc = new VirtualConsole();
      vc.on("jsdomError", e => errori.push(e.message));
      vc.on("error", e => errori.push(String(e)));
      const risposta = (status, corpo) => ({ status, ok: status >= 200 && status < 300,
        headers: { get: () => null }, json: () => Promise.resolve(JSON.parse(JSON.stringify(corpo))) });
      const dom = new JSDOM(pag.testo, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
        url: "http://127.0.0.1:" + PORTA + "/",
        beforeParse(w) {
          w.HTMLCanvasElement.prototype.getContext = () => ({
            scale() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {},
            fillText() {}, createLinearGradient: () => ({ addColorStop() {} }), fillRect() {},
            closePath() {}, save() {}, restore() {}, translate() {}, rotate() {},
            measureText: () => ({ width: 10 }), setLineDash() {}, roundRect() {},
            setTransform() {}, clearRect() {}, createRadialGradient: () => ({ addColorStop() {} }),
            drawImage() {},           // il fondo dei quadranti si ricopia da una tela fuori schermo (D-116)
          });
          w.confirm = () => true;
          w.prompt = () => null;
          w.scrollTo = () => {};
          /* requestAnimationFrame sui timer della finestra (09/10): quello di jsdom gira su un timer
             suo che close() non ferma, e un frame chiesto prima di chiudere scattava a finestra
             chiusa (TypeError su `_location`) e ammazzava il check a meta', prima delle prove DOM
             di LV1 e LV2. I timer della finestra close() li ferma. */
          w.requestAnimationFrame = cb => w.setTimeout(() => cb(Date.now()), 16);
          w.cancelAnimationFrame = id => w.clearTimeout(id);
          /* /api/dati e il GET di prezzi_base li serve il payload locale (il DB qui non c'e');
             tutto il resto va agli handler veri, col cookie di chi ha aperto la pagina */
          w.fetch = (url, o) => {
            o = o || {};
            const u = String(url), metodo = o.method || "GET";
            chiamate.push(metodo + " " + u);
            if (u.startsWith("/api/dati")) return Promise.resolve(conDati ? risposta(200, DATA) : risposta(502, { errore: "no" }));
            if (u.startsWith("/api/prezzi_base") && metodo === "GET") return Promise.resolve(risposta(200, { prezzi: {}, unita: {}, note: {}, unita_rif: [] }));
            return api(cookie, metodo, u, o.body != null ? JSON.parse(o.body) : undefined)
              .then(r => risposta(r.status, r.json || {}));
          };
        } });
      const w = dom.window;
      const partita = await attendi(() => w.document.querySelector("script[src='/app.js']"), 5000);
      if (partita) { try { w.eval(APP); } catch (e) { errori.push("app.js: " + e.message); } }
      await new Promise(r => setTimeout(r, 50));
      const D = w.document;
      const nav = () => [...D.querySelectorAll("#nav button[data-t]")].map(b => b.dataset.t);
      const vai = t => { const b = D.querySelector("#nav button[data-t='" + t + "']"); if (b) b.click(); return !!b; };
      return { w, D, chiamate, errori, partita, nav, vai, /* la finestra si chiude dopo che le richieste partite all'avvio (la lista degli ordini ridisegna a risposta arrivata) hanno finito:
         chiusa subito, il loro ridisegno trova `document` sparito e Node cade con un errore che nel browser non esiste */
      chiudi: () => { setTimeout(() => { try { w.close(); } catch (e) {} }, 400); } };
    }

    /* LV3 cucina: niente contabili, nessuna fetch dei numeri */
    let pg = await apri(CU, false);
    ok(pg.partita && !pg.errori.length, "LV3: l'app parte senza errori" + (pg.errori.length ? " — " + pg.errori.slice(0, 3).join(" | ") : ""));
    ok(!pg.chiamate.some(c => /\/api\/(dati|prezzi_base)/.test(c)), "LV3: il browser non chiede nemmeno /api/dati ne' /api/prezzi_base");
    ok(pg.w.DATA && pg.w.DATA.meta.senza_contabili === true && !pg.w.DATA.acquisti.length, "LV3: payload vuoto che si dichiara tale");
    /* D-243: la cucina vede anche gli Ordini di servizio (permesso «servizio», acceso di default a LV2 e LV3: legge i menu delle feste, mai un prezzo) */
    ok(pg.nav().join() === "servizio,tracciabilita", "LV3: nel menu ci sono Ordini di servizio e Tracciabilita' (visto: " + pg.nav().join(",") + ")");
    ok(pg.D.getElementById("banda").hidden, "LV3: nessuna banda 'ambiente dimostrativo' su una pagina senza numeri");
    ok(!pg.D.getElementById("nav-spente"), "LV3: le schede non permesse non compaiono nemmeno fra le 'non attive'");
    await attendi(() => pg.D.getElementById("tr-nuova"), 1500);
    ok(!!pg.D.getElementById("tr-nuova"), "LV3 con 'compilare': c'e' il bottone Nuova scheda");
    pg.chiudi();

    await perm(T2, 3, { tracciabilita_modifica: false });
    pg = await apri(CU, false);
    await attendi(() => pg.D.querySelector("#s-tracciabilita.on"), 1500);
    await new Promise(r => setTimeout(r, 200));
    ok(pg.nav().join() === "servizio,tracciabilita" && !pg.D.getElementById("tr-nuova") && !pg.D.querySelector("[data-tr-elimina-id],[data-tr-replica]"),
      "LV3 senza 'compilare': Tracciabilita' si apre, senza Nuova scheda, Rifai ed Elimina");
    ok(!pg.errori.length, "LV3 in sola lettura: nessun errore" + (pg.errori.length ? " — " + pg.errori.slice(0, 3).join(" | ") : ""));
    pg.chiudi();

    await perm(T2, 3, { tracciabilita: false, servizio: false });
    pg = await apri(CU, false);
    ok(!pg.nav().length && /non ha ancora accesso a nessuna sezione/.test(pg.D.body.textContent),
      "LV3 senza alcun permesso: lo dice, invece di una pagina vuota che sembra un guasto");
    pg.chiudi();
    await perm(T2, 3, { tracciabilita: true, tracciabilita_modifica: true, servizio: true });

    if (!DATA) console.log("skip DOM LV1/LV2: manca dist/meduza-cruscotto.html (payload locale)");
    else {
      /* LV2: vede i numeri, i prezzi base in sola lettura */
      const baseInputs = async pg => {
        pg.vai("referenze");
        const host = pg.D.querySelector("#s-referenze [data-merc-tab]");
        if (!host) return [];
        for (let p = host; p && p.id !== "s-referenze"; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
        await attendi(() => host.querySelector("input[data-base-k]"), 3000);
        return [...host.querySelectorAll("input[data-base-k]")];
      };
      pg = await apri(lA3.cookie, true);
      ok(pg.partita && !pg.errori.length, "LV2: l'app parte senza errori" + (pg.errori.length ? " — " + pg.errori.slice(0, 3).join(" | ") : ""));
      ok(pg.nav().includes("cockpit") && pg.nav().includes("tracciabilita") && !pg.nav().includes("accessi"),
        "LV2: schede contabili e Tracciabilita', niente Accessi");
      let bi = await baseInputs(pg);
      ok(bi.length > 0 && bi.every(el => el.readOnly), "LV2: i " + bi.length + " campi prezzo base di Referenze sono in sola lettura");
      pg.vai("promemoria");
      ok(!!pg.D.getElementById("prm-add-btn"), "LV2 con 'promemoria': il bottone Aggiungi c'e'");
      pg.chiudi();

      await perm(T2, 2, { promemoria: false });
      pg = await apri(lA3.cookie, true);
      pg.vai("promemoria");
      ok(!pg.D.getElementById("prm-add-btn") && !pg.D.querySelector("[data-prm-save],[data-prm-del]"),
        "LV2 senza 'promemoria': niente Aggiungi, Salva, Elimina");
      pg.chiudi();
      await perm(T2, 2, { promemoria: true });

      /* LV1: tutto, e il pannello Accessi che parla col server vero */
      pg = await apri(T2, true);
      ok(pg.partita && !pg.errori.length, "LV1: l'app parte senza errori" + (pg.errori.length ? " — " + pg.errori.slice(0, 3).join(" | ") : ""));
      ok(pg.nav().includes("accessi") && pg.nav().includes("cockpit") && pg.nav().includes("tracciabilita"), "LV1: c'e' la scheda Accessi");
      bi = await baseInputs(pg);
      ok(bi.length > 0 && bi.every(el => !el.readOnly), "LV1: i campi prezzo base sono scrivibili");
      pg.vai("accessi");
      const pronto = await attendi(() => pg.D.querySelectorAll("#s-accessi [data-acc-perm]").length, 3000);
      const sez = pg.D.getElementById("s-accessi");
      const permessiPerLivello = P.CATALOGO.filter(p => !p.soloPersonale);
      ok(pronto && sez.querySelectorAll("[data-acc-perm]").length === permessiPerLivello.length * 2,
        "Accessi: la matrice ha " + permessiPerLivello.length + " permessi assegnabili x 2 livelli");
      ok(!sez.querySelector("[data-acc-perm='servizio_modifica'],[data-acc-perm='servizio_allestimento']"),
        "Accessi: compilazione e allestimento della festa si assegnano solo per persona");
      ok(sez.querySelectorAll("[data-acc-liv]").length === 4 && /sei tu/.test(sez.textContent),
        "Accessi: 4 utenti in tabella, Tony riconosciuto come 'sei tu'");
      const selTony = sez.querySelector("[data-acc-liv='tony']");
      ok(selTony && selTony.disabled && !sez.querySelector("[data-acc-att='tony']"),
        "Accessi: sul proprio utente niente cambio di livello e niente Disattiva");
      ok(!sez.innerHTML.includes("<script>window.BUCATO"), "Accessi: il nome ostile e' escapato anche nel pannello");
      const cb = sez.querySelector("[data-acc-perm='contabili'][data-liv='3']");
      ok(cb && !cb.checked, "Accessi: 'Dati contabili' del LV3 non spuntato (default)");
      cb.checked = true;
      cb.dispatchEvent(new pg.w.Event("change"));
      const salvato = await attendi(() => { const x = pg.D.querySelector("#s-accessi [data-acc-perm='contabili'][data-liv='3']"); return x && x !== cb && x.checked; }, 3000);
      ok(salvato && MEM.perm.get("meduza|3|contabili").concesso === true && MEM.perm.get("meduza|3|contabili").aggiornato_da === "tony",
        "Accessi: un clic sulla casella salva sul server e il pannello si ridisegna dalla risposta");
      ok(pg.chiamate.some(c => c === "POST /api/accessi") && /concesso/.test(sez.textContent), "Accessi: l'esito e' scritto a schermo");
      /* D-148: la flag-list personale dal pannello */
      sez.querySelector("[data-acc-mod='tony']").click();
      ok(!sez.querySelector("#acc-modale #acc-pp-card") && !sez.querySelector("#acc-modale [data-acc-att]"),
        "Accessi: la matitina del proprio LV1 non mostra Permessi personali né Disattiva");
      sez.querySelector("#acc-m-chiudi").click();
      ok(!sez.querySelector(".acc-ut [data-acc-pp],.acc-ut [data-acc-att]"), "Accessi: nessun pulsante Permessi o Disattiva nella tabella");
      sez.querySelector("[data-acc-mod='zoe']").click();
      ok(["servizio_modifica", "servizio_allestimento"].every(k => sez.querySelector(`#acc-pp-card [data-acc-pu='${k}']`)?.checked === false),
        "Accessi: compilazione e allestimento partono spenti nella scheda personale");
      const cbZ = pg.D.querySelector("#acc-pp-card [data-acc-pu='prezzi_base']");
      ok(cbZ && !cbZ.disabled && !cbZ.checked && pg.D.querySelectorAll("#acc-pp-card [data-acc-pu]").length === P.CATALOGO.length,
        "Accessi: la scheda di Zoe ha una casella per permesso, partendo dal livello");
      cbZ.checked = true;
      cbZ.dispatchEvent(new pg.w.Event("change"));
      const salvZ = await attendi(() => MEM.permU.get("meduza|zoe|prezzi_base")
        && /personale/.test((pg.D.getElementById("acc-pp-card") || {}).textContent || ""), 3000);
      ok(salvZ && MEM.permU.get("meduza|zoe|prezzi_base").concesso === true, "Accessi: il clic salva l'eccezione di Zoe e la segna «personale»");
      pg.D.querySelector("#acc-pp-card [data-acc-pu-reset='prezzi_base']").click();
      ok(await attendi(() => !MEM.permU.has("meduza|zoe|prezzi_base"), 3000), "Accessi: ↺ la riporta come il livello");
      ok(!pg.errori.length, "Accessi: nessun errore" + (pg.errori.length ? " — " + pg.errori.slice(0, 3).join(" | ") : ""));
      pg.chiudi();

      /* L'account di emergenza crea un LV1 DAL PANNELLO, come l'ha fatto Walter: si scrive il
         nome, si sceglie il livello, si clicca. Poi quell'utente deve entrare dal login. */
      pg = await apri(envCookie, true);
      pg.vai("accessi");
      await attendi(() => pg.D.getElementById("acc-n-apri"), 3000);
      pg.D.getElementById("acc-n-apri").click();
      await attendi(() => pg.D.getElementById("acc-n-crea"), 3000);
      const scrivi =(id, v, ev) => { const el = pg.D.getElementById(id); el.value = v; el.dispatchEvent(new pg.w.Event(ev || "input")); };
      scrivi("acc-n-nome", "Nuovo Dirigente");
      scrivi("acc-n-liv", "1", "change");
      const pwUI = pg.D.getElementById("acc-n-pw").value;
      ok(pwUI.length >= 10, "Accessi (emergenza): il form propone una password (" + pwUI.length + " caratteri)");
      pg.D.getElementById("acc-n-crea").click();
      const creato = await attendi(() => MEM.utenti.has("meduza|nuovo.dirigente") && /Creato/.test(pg.D.getElementById("s-accessi").textContent), 3000);
      const riga = MEM.utenti.get("meduza|nuovo.dirigente");
      ok(creato && riga.livello === 1, "Accessi (emergenza): Crea utente salva un LV1 e lo dice a schermo"
        + (creato ? "" : " — a schermo: " + pg.D.getElementById("s-accessi").textContent.slice(0, 300)));
      ok(!!pg.D.querySelector("#s-accessi [data-acc-liv='nuovo.dirigente']"), "Accessi (emergenza): il nuovo utente compare subito in tabella");
      ok(!pg.errori.length, "Accessi (emergenza): nessun errore" + (pg.errori.length ? " — " + pg.errori.slice(0, 3).join(" | ") : ""));
      pg.chiudi();
      const lND = await login("nuovo.dirigente", pwUI);
      ok(lND.cookie && sessDaPagina((await chiama({ path: "/", headers: { Cookie: lND.cookie } })).testo).livello === 1,
        "l'utente creato dal pannello entra con la password che il pannello ha mostrato");
    }

    /* ============================================ 10. Modifica: utente, nome e password (D-073) */
    PW.cuoco2 = pw(); PW.tony3 = pw();
    r = await mod(T2, "cuoco", { nuovo_username: " Mario.Cuoco ", nome: "Mario Rossi", password: PW.cuoco2 });
    const mc = MEM.utenti.get("meduza|mario.cuoco");
    ok(r.status === 200 && mc && !MEM.utenti.has("meduza|cuoco") && mc.nome === "Mario Rossi" && mc.livello === 3,
      "Tony cambia insieme utente (spazi e maiuscole ripuliti), nome e password del cuoco; il livello resta");
    ok(mc && A.leggiPassword(mc.segreto, CFG.secret) === PW.cuoco2, "...la copia rileggibile segue la password nuova");
    ok((await api(CU, "GET", "/api/preparazioni")).status === 401, "...la sessione aperta del cuoco si chiude subito");
    ok((await login("cuoco", PW.cuoco2)).status === 401 && (await login("mario.cuoco", PW.cuoco)).status === 401,
      "...non si entra col vecchio utente ne' con la vecchia password");
    ok((await login("mario.cuoco", PW.cuoco2)).status === 303, "...si entra con i dati nuovi");
    ok((await crea(T2, "cuoco", "Nuovo Cuoco", 1, pw())).status === 200 && (await acc(CU, "GET")).status === 401,
      "lo username liberato si riusa, e il cookie del vecchio 'cuoco' NON apre il nuovo (livello 1)");

    const annaPrima = JSON.stringify(MEM.utenti.get("meduza|anna.rossi"));
    ok(errore(await mod(T2, "anna.rossi", { nuovo_username: "zoe" }), 409), "rinominare su uno username esistente -> 409");
    ok(errore(await mod(T2, "anna.rossi", { nuovo_username: "Meduza" }), 400) && errore(await mod(T2, "anna.rossi", { nuovo_username: "a b" }), 400)
      && errore(await mod(T2, "anna.rossi", { nuovo_username: 7 }), 400),
      "rinominare sullo username di emergenza, su uno non valido o non stringa -> 400");
    ok(errore(await mod(T2, "anna.rossi", { nuovo_username: "Anna.Rossi" }), 400), "rinominare con lo stesso username = niente da modificare -> 400");
    ok(errore(await mod(T2, "anna.rossi", { nome: "Anna", password: pw().slice(0, 9) }), 400), "password corta in modifica -> 400, niente salvato");
    ok(JSON.stringify(MEM.utenti.get("meduza|anna.rossi")) === annaPrima, "...nessuna di quelle richieste ha toccato Anna");
    ok(errore(await mod(T2, "tony", { nuovo_username: "tony.m" }), 400) && MEM.utenti.has("meduza|tony"),
      "Tony non puo' cambiare il proprio username");
    r = await mod(T2, "tony", { password: PW.tony3 });
    const n3 = String(r.headers["set-cookie"] || "").match(/mdz=([^;]+)/);
    const T3 = n3 ? "mdz=" + n3[1] : null;
    ok(r.status === 200 && T3 && (await acc(T2, "GET")).status === 401 && (await acc(T3, "GET")).status === 200,
      "Tony cambia la propria password da Modifica: cookie vecchio morto, quello nuovo riemesso");

    if (DATA) {
      const scrivi = (pg, id, v) => { const el = pg.D.getElementById(id); el.value = v; el.dispatchEvent(new pg.w.Event("input")); };
      const conTh = (sz, t) => [...sz.querySelectorAll("th")].some(th => th.textContent === t);
      pg = await apri(envCookie, true);
      pg.vai("accessi");
      await attendi(() => pg.D.querySelector("#s-accessi [data-acc-mod='anna.rossi']"), 3000);
      let sz = pg.D.getElementById("s-accessi");
      ok(conTh(sz, "Password") && !sz.textContent.includes(PW.anna2),
        "Accessi (emergenza): c'e' la colonna Password, e le password partono nascoste");
      /* D-152 · l'occhio al posto del pulsante «Mostra», e una colonna sola per accesso e modifica */
      const occ = sz.querySelector("[data-acc-vedi='anna.rossi']");
      ok(occ && occ.classList.contains("acc-occhio") && !!occ.querySelector("svg") && !/Mostra|Nascondi/.test(occ.textContent)
        && occ.getAttribute("aria-pressed") === "false" && /Mostra/.test(occ.getAttribute("aria-label")),
        "la password si mostra con l'icona dell'occhio (barrato = nascosta), senza la parola «Mostra»; per chi non vede l'icona c'e' l'etichetta accessibile");
      ok(conTh(sz, "Accesso e modifica") && !conTh(sz, "Ultimo accesso") && !conTh(sz, "Ultima modifica"),
        "'Ultimo accesso' e 'Ultima modifica' sono una colonna sola a due righe: la tabella e' meno larga");
      sz.querySelector("[data-acc-vedi='anna.rossi']").click();
      ok(pg.D.getElementById("s-accessi").textContent.includes(PW.anna2), "Mostra rivela la password di Anna");
      const occ2 = pg.D.querySelector("[data-acc-vedi='anna.rossi']");
      ok(occ2.getAttribute("aria-pressed") === "true" && /Nascondi/.test(occ2.getAttribute("aria-label")) && occ2.title === "Nascondi la password",
        "...e con la password visibile l'occhio e' aperto e dice «Nascondi»");
      pg.D.querySelector("#s-accessi [data-acc-mod='anna.rossi']").click();
      ok(pg.D.getElementById("acc-e-pw") && pg.D.getElementById("acc-e-pw").value === PW.anna2 && !pg.D.getElementById("acc-e-user").disabled,
        "Modifica (emergenza): la scheda parte con la password attuale, utente modificabile");
      scrivi(pg, "acc-e-user", "Anna.Bianchi");
      scrivi(pg, "acc-e-nome", "Anna Bianchi");
      pg.D.getElementById("acc-e-gen").click();
      const pwNuova = pg.D.getElementById("acc-e-pw").value;
      pg.D.getElementById("acc-e-salva").click();
      const fatto = await attendi(() => MEM.utenti.has("meduza|anna.bianchi") && !pg.D.getElementById("acc-e-card"), 3000);
      const ab = MEM.utenti.get("meduza|anna.bianchi");
      ok(fatto && ab.nome === "Anna Bianchi" && pwNuova !== PW.anna2 && A.leggiPassword(ab.segreto, CFG.secret) === pwNuova
        && /Salvato per/.test(pg.D.getElementById("s-accessi").textContent),
        "Modifica (emergenza): Salva cambia utente, nome e password insieme, lo dice e chiude la scheda"
        + (fatto ? "" : " — a schermo: " + pg.D.getElementById("s-accessi").textContent.slice(0, 300)));
      ok((await login("anna.bianchi", pwNuova)).status === 303, "...e Anna entra con i dati nuovi");

      pg.w.confirm = () => false;
      pg.D.getElementById("acc-n-apri").click();
      await attendi(() => pg.D.getElementById("acc-n-crea"), 3000);
      scrivi(pg, "acc-n-nome", "Senza Conferma");
      const liv = pg.D.getElementById("acc-n-liv"); liv.value = "1"; liv.dispatchEvent(new pg.w.Event("change"));
      pg.D.getElementById("acc-n-crea").click();
      ok(/Non creato: la conferma/.test(pg.D.getElementById("s-accessi").textContent) && !MEM.utenti.has("meduza|senza.conferma"),
        "LV1 con la conferma annullata: non crea e lo DICE a schermo (prima il clic sembrava andato)");
      ok(!pg.errori.length, "Modifica (emergenza): nessun errore" + (pg.errori.length ? " — " + pg.errori.slice(0, 3).join(" | ") : ""));
      pg.chiudi();

      pg = await apri(T3, true);
      pg.vai("accessi");
      await attendi(() => pg.D.querySelector("#s-accessi [data-acc-mod='tony']"), 3000);
      sz = pg.D.getElementById("s-accessi");
      ok(sz.querySelector("[data-acc-mod='tony']") && !conTh(sz, "Password") && !sz.querySelector("[data-acc-vedi]"),
        "Accessi (LV1 del database): nessuna colonna Password");
      sz.querySelector("[data-acc-mod='tony']").click();
      ok(pg.D.getElementById("acc-e-pw").value === PW.tony3 && pg.D.getElementById("acc-e-user").disabled,
        "D-306 Modifica di se stesso (Tony, LV1): la matita mostra la password attiva, utente bloccato");
      ok(!pg.D.querySelector("[data-acc-del]"), "D-306: sulla propria scheda non c'e' «Elimina utente»");
      ok(!pg.errori.length, "Modifica (Tony): nessun errore" + (pg.errori.length ? " — " + pg.errori.slice(0, 3).join(" | ") : ""));
      pg.chiudi();
    }

    r = await mod(envCookie, "tony", { nuovo_username: "tony.meduza" });
    ok(r.status === 200 && MEM.utenti.has("meduza|tony.meduza") && pwDi(r, "tony.meduza") === PW.tony3,
      "l'account di emergenza rinomina anche un LV1 e ne rilegge la password");
    ok((await acc(T3, "GET")).status === 401 && (await login("tony.meduza", PW.tony3)).status === 303,
      "...il cookie di Tony muore, e Tony rientra col nuovo utente");
    ok(!hashVisto, "nessuna risposta di /api/accessi ha portato un hash o una copia cifrata");

    /* ============================================ 11. i locali (D-165) */
    const lt11 = await login("tony.meduza", PW.tony3);
    const TL = lt11.cookie;
    ok(lt11.status === 303 && TL, "D-165: Tony (LV1) rientra per gestire i locali");
    ok((await crea(TL, "loc.due", "Loc Due", 3, PW.valida)).status === 200
      && (await crea(TL, "loc.uno", "Loc Uno", 3, PW.valida)).status === 200
      && (await crea(TL, "loc.bot", "Loc Bot", 3, PW.valida)).status === 200, "D-165: creati tre utenti di prova");
    const lD = await login("loc.due", PW.valida);
    const LD = lD.cookie;
    let g = await api(LD, "GET", "/api/locale");
    ok(g.status === 200 && g.json.attivo === "meduza" && g.json.locali.map(l => l.id).join() === "tuka,meduza",
      "D-165: un utente nuovo vede tutti i locali e parte da quello del deploy");
    let pg11 = await chiama({ path: "/", headers: { Cookie: LD } });
    let s11 = sessDaPagina(pg11.testo);
    ok(s11 && s11.locale === "meduza" && s11.locali.length === 2 && /id="mdz-loc"/.test(pg11.testo) && /data-loc="tuka"/.test(pg11.testo)
      && /logo-meduza\.png/.test(pg11.testo), "D-165: la pagina porta locale e locali, il selettore e il logo di Meduza");
    r = await api(LD, "POST", "/api/locale", { locale: "tuka" });
    const c2m = String(r.headers["set-cookie"] || "").match(/mdz=([^;]+)/);
    const LD2 = c2m ? "mdz=" + c2m[1] : null;
    ok(r.status === 200 && r.json.attivo === "tuka" && LD2, "D-165: POST /api/locale su tuka -> 200 e cookie nuovo");
    s = await A.sessione(reqFinta(LD2), CFG);
    ok(s && s.locale === "tuka" && s.utente === "loc.due", "...con il cookie nuovo la sessione e' sul locale tuka");
    ok((await api(LD2, "GET", "/api/locale")).json.attivo === "tuka", "...e GET /api/locale lo conferma");
    pg11 = await chiama({ path: "/", headers: { Cookie: LD2 } });
    ok(/logo-tuka\.png/.test(pg11.testo) && !/logo-meduza\.png/.test(pg11.testo), "...il logo segue il locale");
    /* cookie alterato, metodi e tipi sbagliati, senza cookie */
    const alt = LD2.replace(/^mdz=/, "").split(".");
    const pay = JSON.parse(Buffer.from(alt[0], "base64url").toString());
    pay.t = "meduza";
    const COOKIE_ALT = "mdz=" + Buffer.from(JSON.stringify(pay)).toString("base64url") + "." + alt[1];
    ok(await A.sessione(reqFinta(COOKIE_ALT), CFG) === null, "D-165: un cookie con il locale cambiato a mano (firma non rifatta) e' rifiutato");
    ok(errore(await api(LD, "POST", "/api/locale", { locale: "nonesiste" }), 403), "D-165: locale inesistente -> 403");
    ok(errore(await api(LD, "POST", "/api/locale", { locale: 5 }), 403), "D-165: locale non stringa -> 403");
    ok(errore(await chiama({ path: "/api/locale", method: "POST", headers: { Cookie: LD, "Content-Type": "text/plain" }, body: "{}" }), 415),
      "D-165: POST senza Content-Type JSON -> 415");
    ok(errore(await api(LD, "PUT", "/api/locale", {}), 405), "D-165: PUT -> 405");
    ok(errore(await api(null, "GET", "/api/locale"), 401), "D-165: senza cookie -> 401");
    /* revoca e regole di locali_utente */
    const locU = (cookie, username, locali) => acc(cookie, "POST", { azione: "locali_utente", username, locali });
    r = await locU(TL, "loc.due", ["meduza"]);
    const ldu = r.json && r.json.utenti && r.json.utenti.find(u => u.username === "loc.due");
    ok(r.status === 200 && ldu && ldu.locali.join() === "meduza" && r.json.locali.length === 2, "D-165: Tony toglie tuka a loc.due (la risposta porta i locali e quelli di lui)");
    ok(MEM.accLoc.size === 1 && MEM.audit.some(a => a.entita === "accesso_locale" && a.chiave === "utente:loc.due" && a.campi.tuka && a.campi.tuka.da === true && a.campi.tuka.a === false),
      "...salvata solo l'eccezione «no», e il registro scrive chi, cosa e da/a");
    s = await A.sessione(reqFinta(LD2), CFG);
    ok(s && s.locale === "meduza" && s.locali.length === 1, "...il cookie GIA' emesso su tuka ricade subito sul locale del deploy, senza logout");
    ok(errore(await api(LD2, "POST", "/api/locale", { locale: "tuka" }), 403), "...e tornare su tuka e' 403");
    pg11 = await chiama({ path: "/", headers: { Cookie: LD } });
    ok(!/id="mdz-loc"/.test(pg11.testo), "...con un locale solo il selettore non compare");
    ok(errore(await locU(TL, "loc.due", []), 400) && errore(await locU(TL, "loc.due", ["nonesiste"]), 400)
      && errore(await acc(TL, "POST", { azione: "locali_utente", username: "loc.due", locali: "tuka" }), 400)
      && errore(await locU(TL, "loc.due", [5]), 400), "D-165: elenco vuoto, locale sconosciuto o formato sbagliato -> 400");
    ok(errore(await locU(TL, "fantasma", ["tuka"]), 404), "D-165: utente inesistente -> 404");
    ok(errore(await locU(TL, "tony.meduza", ["tuka"]), 400), "D-165: nessuno si toglie il locale in cui sta lavorando");
    const lDue2 = await crea(TL, "loc.lv2", "Loc Lv2", 2, PW.valida);
    const LV2 = (await login("loc.lv2", PW.valida)).cookie;
    const nAud = MEM.audit.length;
    ok(lDue2.status === 200 && errore(await locU(LD, "loc.uno", ["tuka"]), 403) && errore(await locU(LV2, "loc.uno", ["tuka"]), 403), "D-165: LV2 e LV3 non toccano i locali -> 403");
    ok(MEM.accLoc.size === 1 && MEM.audit.length === nAud, "...e nessuna di quelle richieste ha scritto qualcosa");
    r = await locU(TL, "loc.due", ["tuka", "meduza"]);
    ok(r.status === 200 && MEM.accLoc.size === 0, "D-165: rimettere tutti i locali cancella l'eccezione (il default torna «tutti»)");
    const nAud2 = MEM.audit.length;
    r = await locU(TL, "loc.due", ["tuka", "meduza"]);
    ok(r.status === 200 && MEM.audit.length === nAud2, "...ripetere la stessa richiesta non scrive un secondo registro");
    /* utente senza nessun locale, emergenza a DB giu', bot */
    const LU = (await login("loc.uno", PW.valida)).cookie;
    for (const id of ["tuka", "meduza"]) MEM.accLoc.set("meduza|loc.uno|" + id, { tenant: "meduza", username: "loc.uno", locale: id, consentito: false });
    ok(errore(await api(LU, "GET", "/api/locale"), 403) && errore(await api(LU, "GET", "/api/preparazioni"), 403),
      "D-165: un utente senza nessun locale riceve 403 su tutto, non i dati di un locale a caso");
    for (const id of ["tuka", "meduza"]) MEM.accLoc.delete("meduza|loc.uno|" + id);
    MEM.giu = true;
    s = await A.sessione(reqFinta(envCookie), CFG);
    ok(s && s.fonte === "env" && s.locale === "meduza" && s.locali.length === 1, "D-165: DB giu': l'emergenza entra e resta sul locale del deploy");
    MEM.giu = false;
    s = await A.sessione(reqFinta(envCookie), CFG);
    ok(s && s.locale === "meduza" && s.locali.length === 2, "D-165: l'emergenza vede tutti i locali");
    r = await api(envCookie, "POST", "/api/locale", { locale: "tuka" });
    const cE = String(r.headers["set-cookie"] || "").match(/mdz=([^;]+)/);
    s = cE ? await A.sessione(reqFinta("mdz=" + cE[1]), CFG) : null;
    ok(r.status === 200 && s && s.locale === "tuka" && s.fonte === "env", "D-165: l'emergenza cambia locale e il cookie resta di emergenza");

    process.env.MEDUZA_BOT_KEY = "k".repeat(40);
    ok((await mod(TL, "loc.bot", { telegram_id: "424242" })).status === 200, "D-165: assegnato il codice Telegram a loc.bot");
    const bot = (loc, metodo, corpo) => api(null, metodo || "GET", "/api/locale", corpo,
      Object.assign({ "x-mdz-bot": process.env.MEDUZA_BOT_KEY, "x-mdz-telegram": "424242" }, loc ? { "x-mdz-locale": loc } : {}));
    r = await bot(null);
    ok(r.status === 200 && r.json.attivo === "meduza" && r.json.locali.length === 2, "D-165: il bot parte dal locale del deploy");
    ok((await bot("tuka")).json.attivo === "tuka", "D-165: il bot sceglie il locale con x-mdz-locale");
    ok((await bot("boh")).json.attivo === "meduza", "D-165: x-mdz-locale sconosciuto -> si ripiega sul locale del deploy");
    await locU(TL, "loc.bot", ["meduza"]);
    ok((await bot("tuka")).json.attivo === "meduza", "D-165: x-mdz-locale su un locale tolto non vale");
    ok(errore(await bot("tuka", "POST", { locale: "tuka" }), 400), "D-165: il bot non cambia locale con POST");
    /*SEZ11-FINE*/
  } finally {
    srv.close();
  }
  fine("ACCESSI");
}
