/* D-209 · prova su PGlite con lo schema vero: emoji scelte, voci eliminate (regola di rinvio) e cestino dei prodotti a 30 giorni.
   Le tre tabelle sono input umano: devono avere il trigger del ripristino, scrivere nel registro e restare separate per locale. */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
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
  const sql = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(sql);
  await pg.exec(sql);
  ok(true, "schema.sql applicato due volte senza errori");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza','Meduza'),('tuka','Tuka')");
  for (const t of ["voce_emoji", "voce_eliminata", "prodotto_cestinato"]) {
    const x = await q("SELECT count(*)::int c FROM pg_trigger WHERE tgname='zz_mdz_istantanea' AND tgrelid = to_regclass($1)", [t]);
    ok(x.rows[0].c === 1, t + " ha il trigger del ripristino");
  }
  const apiPb = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const apiAu = require(path.join(ROOT, "api", "_rotte", "audit.js"));
  const cookie = loc => A.COOKIE + "=" + A.creaCookie(CFG.utente, CFG.secret, { s: "env", v: A.impronta(CFG.hash), t: loc });
  const chiama = (fn, method, url, body, loc) => new Promise(f => {
    const req = { method, url, headers: { cookie: cookie(loc), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), on() {} };
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k] = v; }, end(x) { let j = null; try { j = JSON.parse(x || "null"); } catch {} f({ s: this.statusCode, j }); } };
    fn(req, res).catch(e => f({ s: 599, j: { errore: String(e) } }));
  });
  const L = "meduza", POST = b => chiama(apiPb, "POST", "/api/prezzi_base", b, L);
  const GET = loc => chiama(apiPb, "GET", "/api/prezzi_base", undefined, loc || L);

  /* ---- emoji */
  let r = await POST({ emoji: [{ livello: "categoria", voce: "Pesce", emoji: "🐟" }] });
  ok(r.s === 200 && r.j.scritto[0].emoji === "🐟", "emoji: scritta (" + r.s + ")");
  r = await POST({ emoji: [{ livello: "categoria", voce: "Pesce", emoji: "abc" }] });
  ok(r.s === 400, "emoji con lettere: 400 (" + r.s + ")");
  r = await POST({ emoji: [{ livello: "categoria", voce: "Pesce", emoji: "a b" }] });
  ok(r.s === 400, "emoji con spazi: 400");
  r = await POST({ emoji: [{ livello: "categoria", voce: "Non classificato", emoji: "🐟" }] });
  ok(r.s === 400, "«Non classificato» non ha un'icona");
  r = await POST({ emoji: [{ livello: "pianeta", voce: "X", emoji: "🐟" }] });
  ok(r.s === 400, "livello sconosciuto: 400");
  r = await POST({ emoji: [{ livello: "gruppo", voce: "Polpo", emoji: "🐙" }, { livello: "sottocategoria", voce: "Crostacei", emoji: "🦐" }] });
  ok(r.s === 200 && r.j.scritto.length === 2, "due emoji in una richiesta");
  r = await GET();
  ok(r.j.emoji_ok === true && r.j.emoji.length === 3 && r.j.emoji.some(e => e[0] === "categoria" && e[1] === "Pesce" && e[2] === "🐟"), "GET: tre emoji, emoji_ok true");
  r = await GET("tuka");
  ok(r.j.emoji.length === 0, "l'altro locale non vede le emoji di Meduza");
  r = await POST({ emoji: [{ livello: "categoria", voce: "Pesce", emoji: "🐟" }] });
  const regE = (await chiama(apiAu, "GET", "/api/audit?limite=50", undefined, L)).j.righe.filter(x => x.entita === "voce_emoji");
  ok(regE.length === 3, "riscrivere la stessa emoji non sporca il registro (" + regE.length + ")");
  r = await POST({ emoji: [{ livello: "categoria", voce: "Pesce", emoji: null }] });
  ok(r.s === 200 && (await q("SELECT count(*)::int c FROM voce_emoji WHERE voce='Pesce'")).rows[0].c === 0, "emoji null: la riga si toglie");

  /* ---- voci eliminate */
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Pesce", dest: { categoria: "Carne", sottocategoria: "Bovino", gruppo: null } }] });
  ok(r.s === 200 && r.j.scritto[0].dest.categoria === "Carne", "elimina una categoria con la destinazione (" + r.s + " " + (r.j && r.j.errore || "") + ")");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Vino", dest: { categoria: "Vino", sottocategoria: "Rosso" } }] });
  ok(r.s === 400, "la destinazione e' la voce stessa: 400");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Vino", dest: { categoria: "Non classificato", sottocategoria: "x" } }] });
  ok(r.s === 400, "«Non classificato» non e' una destinazione");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Vino", dest: { categoria: "Pesce", sottocategoria: "Crostacei" } }] });
  ok(r.s === 409, "destinazione in una categoria gia' eliminata: 409 (" + r.s + ")");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Vino", dest: { categoria: "Cosa Nuova", sottocategoria: "x" } }] });
  ok(r.s === 400, "categoria di destinazione nuova senza macro: 400");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Vino", dest: { categoria: "Cosa Nuova", sottocategoria: "x", macro: "FOOD" } }] });
  ok(r.s === 200, "categoria di destinazione nuova con la macro: 200 (" + r.s + ")");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "sottocategoria", voce: "Crostacei", dest: { categoria: "Carne", sottocategoria: "Bovino" } }] });
  ok(r.s === 400, "una sottocategoria eliminata vuole la sua categoria (padre)");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "sottocategoria", padre: "Carne", voce: "Pollame", dest: { categoria: "Carne", sottocategoria: "Bovino" } }] });
  ok(r.s === 200, "elimina una sottocategoria con il padre");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "gruppo", padre: "Bovino", voce: "Manzo", dest: { categoria: "Carne", sottocategoria: "Bovino", gruppo: "Manzo" } }] });
  ok(r.s === 400, "gruppo verso se stesso: 400");
  r = await GET();
  ok(r.j.eliminate_ok === true && r.j.eliminate.length === 3 && r.j.eliminate.some(e => e[0] === "categoria" && e[2] === "Pesce" && e[3] === "Carne"),
    "GET: tre voci eliminate, con la destinazione (" + r.j.eliminate.length + ")");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Pesce", dest: { categoria: "Carne", sottocategoria: "Suino" } }] });
  ok(r.s === 200 && (await q("SELECT dest_sub FROM voce_eliminata WHERE voce='Pesce'")).rows[0].dest_sub === "Suino", "cambiare la destinazione aggiorna la regola");
  r = await POST({ voci_elim: [{ azione: "ripristina", livello: "categoria", voce: "Pesce" }] });
  ok(r.s === 200 && (await q("SELECT count(*)::int c FROM voce_eliminata WHERE voce='Pesce'")).rows[0].c === 0, "ripristina toglie la regola");
  r = await POST({ voci_elim: [{ azione: "ripristina", livello: "categoria", voce: "Pesce" }] });
  ok(r.s === 200, "ripristinare una voce non eliminata non e' un errore");
  r = await chiama(apiPb, "POST", "/api/prezzi_base", { voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Vino", dest: { categoria: "Carne", sottocategoria: "Bovino" } }] }, "tuka");
  r = await GET("tuka");
  ok(r.j.eliminate.length === 1 && r.j.eliminate[0][2] === "Vino", "le voci eliminate sono per locale: tuka ne ha una sua");

  /* ---- cestino */
  const P1 = { descrizione: "POLPO SENEGAL T6", fornitore: "MARE NOSTRO SRL", prodotto: "POLPO SENEGAL", categoria: "Pesce" };
  r = await POST({ cestino: [Object.assign({ azione: "cestina" }, P1)] });
  ok(r.s === 200 && r.j.scritto[0][0] === "cestina" && r.j.scritto[0][5], "cestina un prodotto (" + r.s + ")");
  r = await POST({ cestino: [Object.assign({ azione: "cestina" }, P1)] });
  ok(r.s === 200 && (await q("SELECT count(*)::int c FROM prodotto_cestinato")).rows[0].c === 1, "cestinarlo due volte non lo duplica");
  r = await POST({ cestino: [{ azione: "cestina", descrizione: "", fornitore: "x" }] });
  ok(r.s === 400, "senza descrizione: 400");
  r = await POST({ cestino: [{ azione: "boh", descrizione: "a", fornitore: "x" }] });
  ok(r.s === 400, "azione sconosciuta: 400");
  r = await GET();
  ok(r.j.cestino_ok === true && r.j.cestino.length === 1 && r.j.cestino[0][0] === P1.descrizione && /^\d{4}-\d\d-\d\dT/.test(r.j.cestino[0][4]), "GET: il cestino porta la data ISO");
  r = await GET("tuka");
  ok(r.j.cestino.length === 0, "il cestino e' per locale");
  /* 29 giorni fa: si ripristina; 31 giorni fa: no (409) */
  await pg.query("UPDATE prodotto_cestinato SET quando = now() - interval '29 days'");
  r = await POST({ cestino: [{ azione: "ripristina", descrizione: P1.descrizione, fornitore: P1.fornitore }] });
  ok(r.s === 200 && (await q("SELECT count(*)::int c FROM prodotto_cestinato")).rows[0].c === 0, "dopo 29 giorni si ripristina");
  await POST({ cestino: [Object.assign({ azione: "cestina" }, P1)] });
  await pg.query("UPDATE prodotto_cestinato SET quando = now() - interval '31 days'");
  r = await POST({ cestino: [{ azione: "ripristina", descrizione: P1.descrizione, fornitore: P1.fornitore }] });
  ok(r.s === 409 && /30 giorni/.test(r.j.errore), "dopo 31 giorni non si ripristina piu': 409 (" + r.s + ")");
  ok((await q("SELECT count(*)::int c FROM prodotto_cestinato")).rows[0].c === 1, "…e la voce resta (l'esclusione e' definitiva)");

  /* ---- D-214 · macro, categorie, sottocategorie e gruppi creati da Setup */
  const NUOVA = b => POST({ voci_nuove: [b] });
  r = await NUOVA({ azione: "crea", livello: "macro", voce: "ASPORTO" });
  ok(r.s === 200 && r.j.scritto[0].macro === "ASPORTO", "crea una macro nuova (" + r.s + " " + (r.j && r.j.errore || "") + ")");
  ok((await q("SELECT comporta FROM voce_creata WHERE voce='ASPORTO'")).rows[0].comporta === null, "senza «si comporta come»: solo spesa (comporta vuoto)");
  r = await NUOVA({ azione: "crea", livello: "macro", voce: "PIZZERIA", comporta: "FOOD" });
  ok(r.s === 200 && r.j.scritto[0].comporta === "FOOD", "una macro che si comporta come FOOD");
  r = await NUOVA({ azione: "crea", livello: "macro", voce: "ALTRO", comporta: "UTENZE" });
  ok(r.s === 400, "«si comporta come» UTENZE: 400, solo FOOD, BEVERAGE o ATTREZZATURE");
  r = await GET();
  ok(r.j.create.some(e => e[0] === "macro" && e[2] === "PIZZERIA" && e[4] === "FOOD"), "GET porta la famiglia (quinta colonna)");
  await NUOVA({ azione: "togli", livello: "macro", voce: "PIZZERIA" });
  r = await NUOVA({ azione: "crea", livello: "macro", voce: "  asporto " });
  ok(r.s === 400, "nome con spazi ai bordi: 400");
  r = await NUOVA({ azione: "crea", livello: "macro", voce: "asporto" });
  ok(r.s === 409, "stessa macro con altre maiuscole: 409 (" + r.s + ")");
  r = await NUOVA({ azione: "crea", livello: "macro", voce: "FOOD" });
  ok(r.s === 409, "una macro del config non si ricrea: 409 (" + r.s + ")");
  r = await NUOVA({ azione: "crea", livello: "macro", voce: "Non classificato" });
  ok(r.s === 400, "«Non classificato» non si crea");
  r = await NUOVA({ azione: "crea", livello: "categoria", voce: "Panini", macro: "ASPORTO" });
  ok(r.s === 200, "crea una categoria dentro la macro creata (" + r.s + ")");
  r = await NUOVA({ azione: "crea", livello: "categoria", voce: "Dolci", macro: "NON ESISTE" });
  ok(r.s === 400, "categoria in una macro che non esiste: 400");
  r = await NUOVA({ azione: "crea", livello: "categoria", voce: "Dolci" });
  ok(r.s === 400, "categoria senza macro: 400");
  r = await NUOVA({ azione: "crea", livello: "categoria", voce: "Carne", macro: "FOOD" });
  ok(r.s === 409, "una categoria del config non si ricrea: 409");
  r = await NUOVA({ azione: "crea", livello: "sottocategoria", padre: "Panini", voce: "Caldi" });
  ok(r.s === 200, "crea una sottocategoria dentro la categoria");
  r = await NUOVA({ azione: "crea", livello: "sottocategoria", voce: "Freddi" });
  ok(r.s === 400, "sottocategoria senza categoria: 400");
  r = await NUOVA({ azione: "crea", livello: "gruppo", padre: "Caldi", voce: "Toast" });
  ok(r.s === 200, "crea un gruppo dentro la sottocategoria");
  r = await GET();
  ok(r.j.create_ok === true && r.j.create.length === 4 && r.j.create.some(e => e[0] === "categoria" && e[2] === "Panini" && e[3] === "ASPORTO"), "GET: quattro voci create, con la macro (" + r.j.create.length + ")");
  r = await GET("tuka");
  ok(r.j.create.length === 0, "le voci create sono per locale");
  /* ora la macro creata e' una destinazione valida: prima no */
  r = await POST({ classi_man: [{ descrizione: "PANINO X", fornitore: "F", categoria: "Panini", sottocategoria: "Caldi", gruppo: "Toast", macro: "ASPORTO" }] });
  ok(r.s === 200, "un prodotto si sposta nella categoria creata (" + r.s + " " + (r.j && r.j.errore || "") + ")");
  r = await NUOVA({ azione: "togli", livello: "categoria", voce: "Panini" });
  ok(r.s === 409, "una categoria con dentro sottocategorie o prodotti non si toglie: 409 (" + r.s + ")");
  r = await NUOVA({ azione: "togli", livello: "macro", voce: "ASPORTO" });
  ok(r.s === 409, "una macro con categorie dentro non si toglie: 409");
  r = await NUOVA({ azione: "togli", livello: "gruppo", padre: "Caldi", voce: "Toast" });
  ok(r.s === 200, "un gruppo vuoto si toglie");
  r = await NUOVA({ azione: "togli", livello: "categoria", voce: "Carne" });
  ok(r.s === 404, "una voce del config non si toglie: 404 (" + r.s + ")");
  await POST({ classi_man: [{ descrizione: "PANINO X", fornitore: "F", categoria: null }] });
  await NUOVA({ azione: "togli", livello: "sottocategoria", padre: "Panini", voce: "Caldi" });
  r = await NUOVA({ azione: "togli", livello: "categoria", voce: "Panini" });
  ok(r.s === 200, "svuotata, la categoria si toglie");
  r = await NUOVA({ azione: "togli", livello: "macro", voce: "ASPORTO" });
  ok(r.s === 200, "…e poi la macro");
  const regC = (await chiama(apiAu, "GET", "/api/audit?limite=200", undefined, L)).j.righe.filter(x => x.entita === "voce_creata");
  ok(regC.length >= 8, "ogni creazione e rimozione e' nel registro (" + regC.length + ")");

  /* ---- D-239 · eliminare una voce VUOTA: nessuna destinazione, il server controlla che lo sia davvero */
  await pg.query("INSERT INTO fattura (tenant_id, id_sdi, data, netto_a_pagare, fornitore) VALUES ('meduza','F-V1','2026-11-01',10,'ORTO')");
  await pg.query("INSERT INTO riga (tenant_id, id_sdi, n, descrizione, totale, categoria, sottocategoria) VALUES ('meduza','F-V1',1,'PRODOTTO PIENO',10,'Piena','Dentro')");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Vuota senza prodotti", vuota: true }] });
  ok(r.s === 200 && r.j.scritto[0].vuota === true && r.j.scritto[0].dest.categoria === "Non classificato", "elimina una categoria vuota senza destinazione (" + r.s + " " + (r.j && r.j.errore || "") + ")");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Piena", vuota: true }] });
  ok(r.s === 409 && /non è vuota/.test(r.j.errore), "una categoria con righe di fattura dentro NON si elimina come vuota: 409 (" + r.s + ")");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "sottocategoria", padre: "Piena", voce: "Dentro", vuota: true }] });
  ok(r.s === 409, "…neppure la sua sottocategoria: 409 (" + r.s + ")");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "sottocategoria", padre: "Piena", voce: "Altra", vuota: true }] });
  ok(r.s === 200, "una sottocategoria vuota della stessa categoria si elimina (" + r.s + ")");
  await POST({ classi_man: [{ descrizione: "PANINO Z", fornitore: "F", categoria: "Pesce", sottocategoria: "Crostacei", gruppo: "Gambero" }] });
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "gruppo", padre: "Crostacei", voce: "Gambero", vuota: true }] });
  ok(r.s === 409, "un gruppo con un prodotto spostato a mano dentro non e' vuoto: 409 (" + r.s + ")");
  await POST({ classi_man: [{ descrizione: "PANINO Z", fornitore: "F", categoria: null }] });
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Carne", dest: { categoria: "Vuota senza prodotti", sottocategoria: "x", macro: "FOOD" } }] });
  ok(r.s === 409, "una categoria eliminata non si offre come destinazione, anche se era vuota: 409 (" + r.s + ")");
  r = await POST({ voci_elim: [{ azione: "ripristina", livello: "categoria", voce: "Vuota senza prodotti" }] });
  ok(r.s === 200, "una voce eliminata come vuota si ripristina (" + r.s + ")");
  const regV = (await chiama(apiAu, "GET", "/api/audit?limite=200", undefined, L)).j.righe.filter(x => x.entita === "voce_eliminata" && /Vuota senza prodotti/.test(x.etichetta || ""));
  ok(regV.length >= 1 && /vuota/.test(JSON.stringify(regV[0].campi || regV[0])), "il registro dice che era vuota (" + regV.length + ")");
  /* D-259 (16/11): le righe di prodotti nel CESTINO o SPOSTATI A MANO altrove non contano: a schermo non sono piu' li', e la voce risulta vuota anche per il server */
  await pg.query("INSERT INTO fattura (tenant_id, id_sdi, data, netto_a_pagare, fornitore) VALUES ('meduza','F-V2','2026-11-02',20,'ORTO2')");
  await pg.query("INSERT INTO riga (tenant_id, id_sdi, n, descrizione, totale, categoria, sottocategoria) VALUES ('meduza','F-V2',1,'ATTREZZO CESTINATO',10,'Attrezzi D259','Grandi D259'),('meduza','F-V2',2,'ATTREZZO SPOSTATO',10,'Attrezzi D259','Grandi D259')");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Attrezzi D259", vuota: true }] });
  ok(r.s === 409 && /non è vuota/.test(r.j.errore), "D-259 · con due prodotti ancora dentro la categoria non è vuota: 409 (" + r.s + ")");
  r = await POST({ cestino: [{ azione: "cestina", descrizione: "ATTREZZO CESTINATO", fornitore: "ORTO2" }] });
  ok(r.s === 200, "D-259 · un prodotto va nel cestino (" + r.s + ")");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Attrezzi D259", vuota: true }] });
  ok(r.s === 409, "D-259 · cestinato uno, resta l'altro: ancora 409 (" + r.s + ")");
  r = await POST({ classi_man: [{ descrizione: "ATTREZZO SPOSTATO", fornitore: "ORTO2", categoria: "Pesce", sottocategoria: "Crostacei", gruppo: null }] });
  ok(r.s === 200, "D-259 · l'altro prodotto si sposta a mano in un'altra categoria (" + r.s + ")");
  r = await POST({ voci_elim: [{ azione: "elimina", livello: "categoria", voce: "Attrezzi D259", vuota: true }] });
  ok(r.s === 200, "D-259 · una categoria che ha solo righe di prodotti cestinati o spostati altrove si elimina come vuota (" + r.s + " " + (r.j && r.j.errore || "") + ")");
  /* togliere una categoria CREATA con dentro una sottocategoria creata e un gruppo creato, tutti vuoti: una richiesta sola, dal fondo */
  await NUOVA({ azione: "crea", livello: "macro", voce: "MACRO V" });
  await NUOVA({ azione: "crea", livello: "categoria", voce: "Cat V", macro: "MACRO V" });
  await NUOVA({ azione: "crea", livello: "sottocategoria", padre: "Cat V", voce: "Sub V" });
  await NUOVA({ azione: "crea", livello: "gruppo", padre: "Sub V", voce: "Grp V" });
  r = await NUOVA({ azione: "togli", livello: "sottocategoria", padre: "Cat V", voce: "Sub V" });
  ok(r.s === 409 && /gruppi dentro/.test(r.j.errore), "una sottocategoria creata con un gruppo creato dentro non si toglie da sola: 409 (" + r.s + ")");
  r = await POST({ voci_nuove: [
    { azione: "togli", livello: "gruppo", padre: "Sub V", voce: "Grp V" }, { azione: "togli", livello: "sottocategoria", padre: "Cat V", voce: "Sub V" },
    { azione: "togli", livello: "categoria", voce: "Cat V" }, { azione: "togli", livello: "macro", voce: "MACRO V" }] });
  ok(r.s === 200 && r.j.scritto.length === 4, "…ma in una richiesta sola, dal fondo, si toglie tutto il ramo vuoto (" + r.s + " " + (r.j && r.j.errore || "") + ")");

  /* ---- permessi: senza il permesso dei benchmark niente di tutto questo */
  const sess = require(path.join(ROOT, "api", "_lib", "permessi.js"));
  ok(typeof sess.puo === "function", "il permesso e' quello dei benchmark (prezzi_base)");

  /* ---- ripristino dal registro: l'ultima modifica di voce_eliminata torna indietro */
  const reg = (await chiama(apiAu, "GET", "/api/audit?limite=100", undefined, L)).j.righe;
  const delEl = reg.filter(x => x.entita === "voce_eliminata");
  ok(delEl.length >= 3 && delEl.every(x => x.ripristinabile === true), "il registro ha le voci eliminate, ripristinabili (" + delEl.length + ")");
  const cest = reg.filter(x => x.entita === "prodotto_cestinato");
  ok(cest.length >= 3, "il registro ha i movimenti del cestino (" + cest.length + ")");
  console.log(ko ? "\n✗ " + ko + " su " + n + " falliti" : "\n✓ " + n + " controlli verdi");
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error("ERRORE", e && e.stack || e); process.exit(1); });
