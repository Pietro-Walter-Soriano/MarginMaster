#!/usr/bin/env node
/* MEDUZA · check_servizio.js — gli ORDINI DI SERVIZIO (D-243): i menu delle feste, la lista della spesa dal Food cost, i conti del livello 1.
 *
 *   python scripts/seed.py && node scripts/check_servizio.js     (PGlite in tmp/pglite per la parte API; senza, si salta e lo dice)
 *
 * 1. Le REGOLE (src/ordini_servizio.js) con numeri a mente: extra, totale, il contratto come minimo, statistiche, validazione, integrazione della spesa.
 * 2. L'API su Postgres vero: i permessi a scala, il PREZZO CHE NON ESCE dal server per chi non e' livello 1 (ne' si scrive), il registro, il ripristino, la lista
 *    della spesa con flag, rigenerare senza buttare il confermato, altro locale invisibile, schema assente.
 * 3. Il FABBISOGNO dal Food cost in JSDOM: gli stessi conti di una distinta, per N persone (scarto, unita', distinta dentro distinta).
 * 4. La PAGINA in JSDOM: la cucina non vede un prezzo, il livello 1 si', la festa si scrive, si apre e si segna svolta.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));
const vicino = (a, b, e) => a != null && b != null && Math.abs(a - b) <= (e == null ? 0.005 : e);
const SV = require(path.join(ROOT, "src", "ordini_servizio.js"));
const P = require(path.join(ROOT, "api", "_lib", "permessi.js"));

/* ============================================================ 1. le regole */
function provaRegole() {
  /* il contratto e' un MINIMO: 40 firmate a 50 € */
  const base = { ospiti_contratto: 40, ospiti: 40, prezzo_persona: 50 };
  let e = SV.economia(base);
  ok(e.pagati === 40 && e.extra === 0 && e.base === 2000 && e.extraTot === 0 && e.totale === 2000, "40 persone da contratto a 50 €: 2.000 €, nessun extra");
  e = SV.economia(Object.assign({}, base, { ospiti: 47 }));
  ok(e.extra === 7 && e.pagati === 47 && e.base === 2000 && e.extraTot === 350 && e.totale === 2350, "47 presenti su 40: 7 extra = 350 €, totale 2.350 € (2.000 + 350)");
  e = SV.economia(Object.assign({}, base, { ospiti: 35 }));
  ok(e.extra === 0 && e.pagati === 40 && e.totale === 2000, "35 presenti su 40: si fattura il contratto (40), nessun extra, 2.000 €");
  e = SV.economia(Object.assign({}, base, { prezzo_persona: 45.5, ospiti: 41 }));
  ok(vicino(e.totale, 1865.5) && vicino(e.extraTot, 45.5), "45,50 € x 41 = 1.865,50: base 1.820 + extra 45,50 (" + e.totale + ")");
  e = SV.economia({ ospiti_contratto: 40, ospiti: 47, prezzo_persona: null });
  ok(e.totale === null && e.extra === 7 && e.prezzo === null, "senza prezzo i soldi sono null (non zero), ma gli extra si contano lo stesso");
  /* statistiche */
  const L = [
    { id: 1, data: "2026-03-10", stato: "svolta", ospiti_contratto: 40, ospiti: 47, prezzo_persona: 50, speso: 700, n_confermate: 5, titolo: "A" },
    { id: 2, data: "2026-04-02", stato: "svolta", ospiti_contratto: 60, ospiti: 55, prezzo_persona: 40, speso: 900, n_confermate: 4, titolo: "B" },
    { id: 3, data: "2026-05-01", stato: "svolta", ospiti_contratto: 20, ospiti: 20, prezzo_persona: null, titolo: "C" },
    { id: 4, data: "2026-06-01", stato: "confermata", ospiti_contratto: 30, ospiti: 30, prezzo_persona: 50, titolo: "D" },
    { id: 5, data: "2026-06-05", stato: "annullata", ospiti_contratto: 30, ospiti: 30, prezzo_persona: 50, titolo: "E" },
    { id: 6, data: "2025-12-20", stato: "svolta", ospiti_contratto: 10, ospiti: 10, prezzo_persona: 100, titolo: "F" },
  ];
  let s = SV.statistiche(L, "2026");
  ok(s.feste === 3 && s.persone === 47 + 55 + 20 && s.conPrezzo === 2 && s.senzaPrezzo === 1, "solo le SVOLTE dell'anno: 3 feste (la confermata, l'annullata e quella del 2025 non contano), 122 persone, una senza prezzo");
  ok(s.incassato === 2350 + 2400 && s.pagati === 47 + 60, "incassato 2.350 + 2.400 = 4.750 € su 107 persone fatturate (55 presenti ma 60 da contratto)");
  ok(vicino(s.medioPersona, 4750 / 107) && s.medioFesta === 2375, "scontrino medio = 4.750 / 107 = " + s.medioPersona + " €/persona; a festa 2.375 €");
  ok(s.speso === 1600 && s.conSpesa === 2, "materia prima spesa: 700 + 900 = 1.600 € in 2 feste");
  s = SV.statistiche(L, null);
  ok(s.feste === 4 && s.incassato === 4750 + 1000, "su tutti gli anni: 4 feste, 5.750 € (anche i 1.000 € del 2025)");
  s = SV.statistiche([], "2026");
  ok(s.feste === 0 && s.medioPersona === null && s.incassato === 0, "senza feste: nessuna media inventata");
  /* D-260: extra, quantita' a mano, food cost, cruscotto */
  ok(SV.validaExtra([{ descrizione: "  50 cocktail   in più ", importo: 180 }]).extra[0].descrizione === "50 cocktail in più" && SV.validaExtra(null).extra.length === 0, "extra: la descrizione si ripulisce, e senza extra la lista e' vuota");
  ok(!!SV.validaExtra([{ descrizione: "x", importo: 0 }]).errore && !!SV.validaExtra([{ descrizione: "", importo: 5 }]).errore && !!SV.validaExtra([{ descrizione: "x", importo: "5" }]).errore && !!SV.validaExtra("boh").errore, "extra: importo zero, senza descrizione, non numerico o non una lista → rifiutato");
  ok(!!SV.validaExtra(Array.from({ length: 31 }, () => ({ descrizione: "x", importo: 1 }))).errore, "extra: al massimo 30 voci");
  ok(SV.sommaExtra([{ importo: 180 }, { importo: 20.5 }]) === 200.5 && SV.sommaExtra(undefined) === 0, "la somma degli extra: 180 + 20,50 = 200,50");
  let qn = SV.quantitaNuova({ quantita: 10, costo: 40 }, 12);
  ok(qn.quantita === 12 && qn.costo === 48, "una quantita' corretta a mano: 10 kg a 40 € → 12 kg a 48 € (il costo segue, stesso prezzo unitario)");
  ok(SV.quantitaNuova({ quantita: 10, costo: null }, 12).costo === null && !!SV.quantitaNuova({ quantita: 10, costo: 1 }, 0).errore && !!SV.quantitaNuova({ quantita: 10, costo: 1 }, -2).errore, "senza prezzo resta senza; zero o negativa → rifiutata");
  let fcn = SV.foodCost({ lista_tot: 900, extra_tot: 180, ospiti: 60, speso: 400, n_senza_prezzo: 2, prezzo_persona: 50, ospiti_contratto: 50 });
  ok(fcn.tot === 1080 && fcn.perPersona === 18 && fcn.pct === 36 && fcn.speso === 580 && fcn.incasso === 3000 && fcn.senzaPrezzo === 2, "food cost della festa: 900 di lista + 180 di extra = 1.080 €, 18 € a persona, 36 % di 3.000 € incassati; speso 400 + 180 = 580");
  fcn = SV.foodCost({ lista_tot: 100, extra_tot: 0, ospiti: 10, speso: 0 });
  ok(fcn.pct === null && fcn.perPersona === 10, "senza costo a persona la percentuale non c'e' (null), non zero");
  const Lx = [
    { id: 1, data: "2026-03-10", stato: "svolta", ospiti_contratto: 40, ospiti: 47, prezzo_persona: 50, speso: 700, n_confermate: 5, extra_tot: 100, titolo: "A" },
    { id: 2, data: "2026-03-20", stato: "svolta", ospiti_contratto: 60, ospiti: 55, prezzo_persona: 40, speso: 900, n_confermate: 4, titolo: "B" },
    { id: 3, data: "2026-05-01", stato: "svolta", ospiti_contratto: 20, ospiti: 20, prezzo_persona: null, speso: 300, n_confermate: 2, titolo: "C" },
    { id: 4, data: "2026-05-09", stato: "svolta", ospiti_contratto: 10, ospiti: 10, prezzo_persona: 100, extra_tot: 50, n_confermate: 0, titolo: "D" },
  ];
  const sx = SV.statistiche(Lx, "2026");
  ok(sx.festa.find(f => f.id === 1).speso === 800 && sx.festa.find(f => f.id === 4).speso === 50, "la materia prima spesa comprende gli extra: festa A 700 + 100 = 800; festa D (solo extra) 50");
  ok(sx.festa.find(f => f.id === 1).fcPct === 34 && sx.festa.find(f => f.id === 1).resta === 1550, "festa A: incassa 2.350, spende 800 → food cost 34 %, restano 1.550 €");
  ok(sx.fc.feste === 3 && sx.fc.incassato === 2350 + 2400 + 1000 && sx.fc.speso === 800 + 900 + 50 && sx.fc.resta === 5750 - 1750, "il food cost totale conta solo le feste con incasso E spesa (la C non ha il prezzo): 3 feste, 5.750 € spesi 1.750");
  ok(sx.fc.pct === Math.round(1750 / 5750 * 1000) / 10 && sx.fc.restaPersona === Math.round(((5750 - 1750) / (47 + 55 + 10)) * 100) / 100, "…percentuale " + sx.fc.pct + " % e quanto resta a persona " + sx.fc.restaPersona + " €");
  ok(sx.extraPersone === 7 && sx.extraIncasso === 350 && sx.extraMateria === 150, "extra: 7 persone oltre il contratto (350 € incassati) e 150 € di acquisti extra");
  ok(sx.mesi.length === 2 && sx.mesi[0].ym === "2026-03" && sx.mesi[0].feste === 2 && sx.mesi[0].persone === 102 && sx.mesi[0].incassato === 4750 && sx.mesi[0].speso === 1700, "i mesi: marzo 2 feste, 102 persone, 4.750 € incassati, 1.700 € spesi");
  /* validazione */
  const b = { data: "2026-07-04", titolo: "Compleanno", ospiti_contratto: 40, ospiti: 40, menu: [{ sez: "Antipasti", nome: "Bruschetta", distinta: 3, q: 1 }] };
  const bad = (o, re, m, opz) => { const r = SV.valida(Object.assign({}, b, o), opz); ok(!!r.errore && re.test(r.errore), "valida: " + m + (r.errore ? " (" + r.errore + ")" : "")); };
  ok(!!SV.valida(b).ordine && SV.valida(b).ordine.menu[0].um === "PORZ" && SV.valida(b).ordine.stato === "confermata", "valida: un ordine giusto passa (stato e unita' di partenza)");
  ok(SV.valida(Object.assign({}, b, { prezzo_persona: 50 })).ordine.prezzo_persona === null, "valida: il prezzo NON entra se chi scrive non e' livello 1");
  ok(SV.valida(Object.assign({}, b, { prezzo_persona: 50.005 }), { prezzo: true }).ordine.prezzo_persona === 50.01, "valida: il prezzo del livello 1 entra, arrotondato ai centesimi");
  ok(SV.valida(Object.assign({}, b, { ospiti: undefined })).ordine.ospiti === 40, "valida: senza partecipanti valgono quelli del contratto");
  bad({ data: "2026-02-30" }, /data/, "data impossibile");
  bad({ data: "4/7/2026" }, /data/, "data scritta male");
  bad({ titolo: "  " }, /occasione/, "occasione vuota");
  bad({ ospiti_contratto: 0 }, /contratto/, "zero persone da contratto");
  bad({ ospiti_contratto: 12.5 }, /contratto/, "persone non intere");
  bad({ ospiti: -1 }, /partecipanti/, "partecipanti negativi");
  bad({ stato: "sospesa" }, /stato/, "stato sconosciuto");
  bad({ prezzo_persona: -3 }, /prezzo/, "prezzo negativo", { prezzo: true });
  bad({ prezzo_persona: "50" }, /prezzo/, "prezzo non numerico", { prezzo: true });
  bad({ menu: [{ nome: "" }] }, /nome del piatto/, "piatto senza nome");
  bad({ menu: [{ nome: "x", q: 0 }] }, /quantità/, "quantita' a persona zero");
  bad({ menu: [{ nome: "x", distinta: 0 }] }, /distinta/, "distinta non valida");
  bad({ menu: [{ nome: "x", um: "TONNELLATE" }] }, /unità/, "unita' sconosciuta");
  bad({ menu: Array.from({ length: 81 }, (_, i) => ({ nome: "p" + i })) }, /troppe/, "oltre 80 piatti");
  bad({ nota: "a\u0000b" }, /nota/, "caratteri di controllo nella nota");
  ok(SV.valida(Object.assign({}, b, { nota: "senza glutine\ntavolo 4" })).ordine.nota === "senza glutine\ntavolo 4", "valida: l'a capo nella nota si tiene");
  /* spesa */
  const sp = SV.speso([{ costo: 10, confermata: true }, { costo: 5.5, confermata: true }, { costo: 7, confermata: false }, { costo: null, confermata: true }]);
  ok(sp.speso === 15.5 && sp.confermate === 3 && sp.senzaCosto === 1 && sp.totLista === 22.5, "speso: solo il confermato (15,50), una riga confermata senza costo si dichiara, il totale lista 22,50");
  const v = SV.validaSpesa([{ descrizione: "Farina 00", fornitore: "Molino", unita: "kg", quantita: 2, costo: 3 }, { descrizione: " farina 00 ", fornitore: "molino", unita: "KG", quantita: 3, costo: 4.5 }]);
  ok(v.righe && v.righe.length === 1 && v.righe[0].quantita === 5 && v.righe[0].costo === 7.5, "validaSpesa: lo stesso prodotto due volte si somma (5 kg, 7,50 €), senza badare a maiuscole e spazi");
  ok(!!SV.validaSpesa([]).errore && !!SV.validaSpesa([{ descrizione: "x", quantita: 0 }]).errore && !!SV.validaSpesa([{ descrizione: "x", quantita: 1, costo: -1 }]).errore, "validaSpesa: lista vuota, quantita' zero e costo negativo si rifiutano");
  /* integrazione: gia' confermato 10, serve 12 → ne servono 2 */
  const nuove = [{ descrizione: "Farina", fornitore: "M", unita: "kg", quantita: 12, costo: 24, per: "Pizza" }, { descrizione: "Sale", fornitore: "M", unita: "kg", quantita: 1, costo: 1, per: "x" }, { descrizione: "Olio", fornitore: "M", unita: "lt", quantita: 4, costo: 40, per: "y" }];
  const inte = SV.integra(nuove, [{ descrizione: "farina", fornitore: "m", unita: "KG", quantita: 10 }, { descrizione: "Sale", fornitore: "M", unita: "kg", quantita: 3 }]);
  ok(inte.length === 2 && inte[0].descrizione === "Farina" && inte[0].quantita === 2 && vicino(inte[0].costo, 4) && inte[0].integrazione === true, "integra: 12 kg serviti, 10 gia' confermati → restano da comprare 2 kg (4 €, in proporzione)");
  ok(!inte.some(r => r.descrizione === "Sale") && inte[1].descrizione === "Olio" && inte[1].quantita === 4 && !inte[1].integrazione, "integra: il sale e' gia' coperto del tutto (3 confermati su 1 servito) e sparisce; l'olio resta intero");
  ok(SV.menuTesto([{ sez: "Primi", nome: "Tagliolini", q: 0.5 }, { nome: "Torta", q: 1 }]).indexOf("Primi: Tagliolini (0,5 a testa) · Torta") > 0 && SV.menuTesto([]) === "(menu vuoto)", "menuTesto: leggibile nel registro");
}

/* ============================================================ 2. l'API */
async function provaApi() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto la parte API: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); return; }
  const { PGlite } = require(dirPg);
  const pg = new PGlite();
  const q = async (t, p) => { const r = await pg.query(t, p || []); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
  globalThis.__meduza_pg__ = { query: q, connect: async () => ({ query: q, release() {} }) };
  process.env.DATABASE_URL = "postgres://pglite/prove";
  process.env.MEDUZA_TENANT = "meduza";
  const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
  process.env.MEDUZA_USER = "meduza"; process.env.MEDUZA_PASS_HASH = A.hashPassword("una-password-lunga-per-le-prove"); process.env.MEDUZA_COOKIE_SECRET = "s".repeat(48);
  const sql = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  await pg.exec(sql); await pg.exec(sql);
  ok(true, "schema.sql applicato due volte senza errori (le tabelle degli ordini di servizio sono idempotenti)");
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza','Meduza'),('tuka','Tuka')");
  const tr = await q("SELECT count(*)::int c FROM pg_trigger WHERE tgname='zz_mdz_istantanea' AND tgrelid IN (to_regclass('ordine_servizio'), to_regclass('servizio_spesa'))");
  ok(tr.rows[0].c === 2, "le due tabelle hanno il trigger del ripristino");
  const API = require(path.join(ROOT, "api", "_rotte", "ordini_servizio.js"));
  const AU = require(path.join(ROOT, "api", "_rotte", "audit.js"));
  const RIP = require(path.join(ROOT, "api", "_lib", "ripristino.js"));
  const LV1 = () => ({ utente: "walter", livello: 1, locale: "meduza", fonte: "db", permessi: P.tutti() });
  const staff = perm => ({ utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: Object.assign({}, perm) });
  let SESS = LV1();
  A.accesso = async (req, cfg, perm) => (perm && !P.puo(SESS, perm) ? { codice: 403, errore: "non autorizzato: il tuo livello non ha questo permesso" } : { sess: SESS });
  const chiama = (fn, metodo, corpo, loc, url) => new Promise(f => {
    const prima = SESS;
    SESS = Object.assign({}, SESS, { locale: loc || SESS.locale });
    const req = { method: metodo, url: url || "/api/x", headers: corpo !== undefined ? { "content-type": "application/json" } : {}, body: corpo === undefined ? undefined : JSON.stringify(corpo) };
    const res = { statusCode: 200, setHeader() {}, end(x) { let j = null; try { j = JSON.parse(x || "null"); } catch (e) { /* vuoto */ } SESS = prima; f({ s: this.statusCode, j, raw: x }); } };
    fn(req, res).catch(e => { SESS = prima; f({ s: 599, j: { errore: String(e) } }); });
  });
  const GET = (loc, id) => chiama(API, "GET", undefined, loc, "/api/ordini_servizio" + (id ? "?id=" + id : "")), POST = c => chiama(API, "POST", c);
  const festa = { azione: "ordine", data: "2026-07-04", titolo: "Compleanno 18 anni", cliente: "Famiglia Rossi", ospiti_contratto: 40, ospiti: 47, prezzo_persona: 50,
    menu: [{ sez: "Antipasti", nome: "Bruschetta", distinta: null, q: 1 }, { sez: "Primi", nome: "Tagliolini ai frutti di mare", distinta: 7, q: 1, um: "PORZ" }], nota: "2 celiaci, tavolo 4" };

  let r = await GET();
  ok(r.s === 200 && r.j.schema_ok === true && r.j.ordini.length === 0 && r.j.puo.economia === true && r.j.puo.modifica === true && r.j.puo.spesa === true, "GET a vuoto: schema ok, il livello 1 puo' tutto");
  r = await POST(festa);
  ok(r.s === 200 && r.j.ok && r.j.ordini.length === 1 && r.j.id === r.j.ordini[0].id && r.j.ordini[0].ospiti === 47 && r.j.ordini[0].prezzo_persona === 50, "il livello 1 crea una festa, col prezzo (" + r.s + ")");
  const id = r.j.id;
  /* LA CUCINA: legge, non vede soldi */
  SESS = staff({ servizio: true });
  r = await GET();
  const crudo = r.raw || "";
  ok(r.s === 200 && r.j.ordini.length === 1 && r.j.ordini[0].titolo === "Compleanno 18 anni" && r.j.ordini[0].menu.length === 2 && r.j.ordini[0].nota === "2 celiaci, tavolo 4", "la cucina (solo «vedere») legge menu, persone e note");
  ok(!("prezzo_persona" in r.j.ordini[0]) && !/prezzo/.test(crudo) && !/50/.test(JSON.stringify(r.j.ordini[0].menu)) && r.j.puo.economia === false, "il prezzo NON ESISTE nella risposta della cucina: non e' nascosto, non e' arrivato");
  ok(!("speso" in r.j.ordini[0]) && !("n_righe" in r.j.ordini[0]) && !("spesa" in r.j) && r.j.puo.spesa === false, "…e neppure la spesa della materia prima");
  r = await POST(Object.assign({}, festa, { titolo: "x" }));
  ok(r.s === 403 && /compilare/.test(r.j.errore), "chi puo' solo vedere non scrive: 403 col nome del permesso");
  r = await POST({ azione: "ordine-stato", id, stato: "svolta" });
  ok(r.s === 403, "…ne' cambia lo stato");
  r = await POST({ azione: "spesa-flag", id, tutte: true, confermata: true });
  ok(r.s === 403, "…ne' conferma acquisti");
  SESS = staff({});
  r = await GET();
  ok(r.s === 403, "senza «vedere» non si apre nemmeno la pagina (403)");
  /* chi COMPILA: scrive, ma il prezzo non lo vede e non lo cambia */
  SESS = staff({ servizio: true, servizio_modifica: true });
  r = await POST(Object.assign({}, festa, { id, titolo: "Compleanno 18 anni (rivisto)", ospiti: 52, prezzo_persona: 1 }));
  ok(r.s === 200 && r.j.ordini[0].ospiti === 52 && r.j.ordini[0].titolo.indexOf("rivisto") > 0 && !("prezzo_persona" in r.j.ordini[0]), "chi compila cambia persone e titolo, e nella risposta il prezzo non c'e'");
  SESS = LV1();
  r = await GET();
  ok(r.j.ordini[0].prezzo_persona === 50, "…e il prezzo che aveva tentato di scrivere (1 €) NON e' entrato: resta 50 €, il server non si fida del browser");
  SESS = staff({ servizio: true, servizio_modifica: true });
  r = await POST({ azione: "ordine", data: "2026-08-01", titolo: "Matrimonio", ospiti_contratto: 80, ospiti: 80, menu: [], prezzo_persona: 99 });
  ok(r.s === 200 && r.j.ordini.length === 2, "chi compila crea una festa nuova (senza prezzo)");
  SESS = LV1();
  r = await GET();
  const mat = r.j.ordini.find(o => o.titolo === "Matrimonio");
  ok(mat && mat.prezzo_persona === null, "…il prezzo scritto da lui (99 €) e' stato scartato: la festa nasce senza, lo mette il livello 1");
  /* validazione ricontrollata dal server */
  r = await POST(Object.assign({}, festa, { data: "2026-02-30" })); ok(r.s === 400 && /data/.test(r.j.errore), "il server ricontrolla: data impossibile → 400");
  r = await POST(Object.assign({}, festa, { ospiti_contratto: 0 })); ok(r.s === 400, "persone da contratto zero → 400");
  r = await POST(Object.assign({}, festa, { prezzo_persona: -5 })); ok(r.s === 400, "prezzo negativo → 400");
  r = await POST(Object.assign({}, festa, { menu: [{ nome: "" }] })); ok(r.s === 400, "piatto senza nome → 400");
  r = await POST(Object.assign({}, festa, { id: 99999 })); ok(r.s === 404, "modificare una festa che non c'e' → 404");
  r = await POST({ azione: "boh" }); ok(r.s === 400, "azione sconosciuta → 400");
  r = await chiama(API, "POST", undefined); ok(r.s === 400 || r.s === 415, "POST senza corpo → rifiutato (" + r.s + ")");
  /* registro */
  const reg = (await chiama(AU, "GET", undefined)).j.righe.filter(x => x.entita === "ordine_servizio");
  ok(reg.length >= 3 && reg.some(x => x.azione === "crea") && reg.some(x => x.azione === "modifica"), "il registro ha creazione e modifiche (" + reg.length + " righe)");
  const mod = reg.find(x => x.azione === "modifica" && x.chiave === String(id));
  ok(mod && mod.campi.partecipanti && mod.campi.partecipanti.da === 47 && mod.campi.partecipanti.a === 52, "…con prima e dopo: partecipanti 47 → 52");
  ok(reg.every(x => x.ripristinabile === true), "…e ogni modifica si puo' annullare dal registro");
  /* Il prezzo non compare nel registro letto da chi non e' livello 1? Il registro e' solo del livello 1 (permesso accessi): lo si verifica sul perimetro */
  const regCrea = reg.find(x => x.azione === "crea" && x.chiave === String(id));
  ok(regCrea && regCrea.campi.prezzo && /50/.test(regCrea.campi.prezzo.a), "il registro (solo livello 1) tiene il prezzo");
  /* stato */
  r = await POST({ azione: "ordine-stato", id, stato: "svolta" });
  ok(r.s === 200 && r.j.ordini.find(o => o.id === id).stato === "svolta", "la festa si segna svolta");
  r = await POST({ azione: "ordine-stato", id, stato: "chiusa" }); ok(r.s === 400, "stato sconosciuto → 400");
  r = await POST({ azione: "ordine-stato", id, stato: "confermata" }); ok(r.s === 200, "si riapre");

  /* LA LISTA DELLA SPESA */
  const riga = (d, f, u, qn, c, per) => ({ descrizione: d, fornitore: f, unita: u, quantita: qn, costo: c, per: per || "Tagliolini" });
  const lista = [riga("Tagliolini freschi", "Pastificio", "kg", 7.05, 56.4), riga("Cozze", "Pescheria", "kg", 10, 40), riga("Vongole", "Pescheria", "kg", 6, 72), riga("Olio EVO", "Frantoio", "lt", 1, null)];
  SESS = staff({ servizio: true, servizio_modifica: true });
  r = await POST({ azione: "spesa-genera", id, ospiti: 52, righe: lista });
  ok(r.s === 403, "chi compila ma non ha «lista della spesa» non la genera");
  SESS = staff({ servizio: true, servizio_spesa: true });
  r = await POST({ azione: "spesa-genera", id, ospiti: 52, righe: lista });
  ok(r.s === 200 && r.j.esito.nuove === 4 && r.j.spesa.righe.length === 4 && r.j.ordini.find(o => o.id === id).n_righe === 4 && r.j.ordini.find(o => o.id === id).speso === 0, "genera 4 righe: nessuna confermata, speso 0");
  ok(r.j.spesa.righe[0].fornitore === "Frantoio" && !("prezzo_persona" in r.j.ordini.find(o => o.id === id)), "…ordinate per fornitore; chi fa la spesa vede i costi ma NON il prezzo a persona");
  r = await POST({ azione: "spesa-genera", id, ospiti: 47, righe: lista });
  ok(r.s === 409 && /cambiati/.test(r.j.errore), "una lista calcolata per 47 persone quando ora sono 52 si ferma (409): mai comprare per i numeri vecchi");
  SESS = LV1();
  r = await GET(null, id);
  const rg = r.j.spesa.righe, cozze = rg.find(x => x.descrizione === "Cozze"), vong = rg.find(x => x.descrizione === "Vongole"), olio = rg.find(x => x.descrizione === "Olio EVO");
  ok(rg.length === 4 && cozze && olio.costo === null, "il livello 1 legge la stessa lista (con la riga senza prezzo)");
  SESS = staff({ servizio: true, servizio_spesa: true });
  r = await POST({ azione: "spesa-flag", id, righe: [cozze.id], confermata: true });
  ok(r.s === 200 && r.j.ordini.find(o => o.id === id).speso === 40 && r.j.ordini.find(o => o.id === id).n_confermate === 1 && r.j.spesa.righe.find(x => x.id === cozze.id).confermata, "si conferma una riga (cozze, 40 €): speso 40 €");
  r = await POST({ azione: "spesa-flag", id, righe: [vong.id, olio.id], confermata: true });
  ok(r.j.ordini.find(o => o.id === id).speso === 112 && r.j.ordini.find(o => o.id === id).n_confermate === 3 && r.j.ordini.find(o => o.id === id).n_senza_costo === 1, "…altre due: speso 40 + 72 = 112 €, e una confermata senza prezzo si dichiara (n_senza_costo 1)");
  r = await POST({ azione: "spesa-flag", id, righe: [987654], confermata: true });
  ok(r.s === 404, "confermare una riga che non c'e' → 404");
  r = await POST({ azione: "spesa-flag", id, righe: [], confermata: true }); ok(r.s === 400, "senza righe → 400");
  r = await POST({ azione: "spesa-flag", id, righe: [cozze.id], confermata: "si" }); ok(r.s === 400, "confermata non booleana → 400");
  const regSp = (await chiama(AU, "GET", undefined)); SESS = LV1();
  const regSp2 = (await chiama(AU, "GET", undefined)).j.righe.filter(x => x.entita === "servizio_spesa");
  ok(regSp2.some(x => x.campi && x.campi.confermate && x.campi.speso && /112/.test(x.campi.speso.a)), "il registro tiene la spesa: confermate 1 → 3, speso 40,00 € → 112,00 €");
  /* rigenerare con piu' persone NON butta il confermato: arrivano 10 in piu' (62), le cozze erano 10 kg e ora ne servono 12 */
  SESS = LV1();
  r = await POST(Object.assign({}, festa, { id, ospiti: 62 }));
  ok(r.s === 200 && r.j.ordini.find(o => o.id === id).ospiti === 62, "(i partecipanti salgono a 62)");
  SESS = staff({ servizio: true, servizio_spesa: true });
  const lista62 = [riga("Tagliolini freschi", "Pastificio", "kg", 8.4, 67.2), riga("Cozze", "Pescheria", "kg", 12, 48), riga("Vongole", "Pescheria", "kg", 6, 72), riga("Olio EVO", "Frantoio", "lt", 1, null), riga("Prezzemolo", "Orto", "kg", 0.3, 2.4)];
  r = await POST({ azione: "spesa-genera", id, ospiti: 62, righe: lista62 });
  ok(r.s === 200 && r.j.esito.confermate === 3 && r.j.esito.integrazioni === 1 && r.j.esito.nuove === 2, "rigenero per 62: 3 righe gia' confermate restano, 1 integrazione (cozze), 2 nuove (tagliolini, prezzemolo)");
  const rg2 = r.j.spesa.righe;
  ok(rg2.filter(x => x.confermata).length === 3 && rg2.find(x => x.descrizione === "Cozze" && x.confermata).quantita === 10 && rg2.find(x => x.descrizione === "Cozze" && !x.confermata).quantita === 2, "…le cozze: 10 kg confermati restano, ne restano da prendere 2 (la differenza)");
  ok(!rg2.some(x => x.descrizione === "Vongole" && !x.confermata) && !rg2.some(x => x.descrizione === "Olio EVO" && !x.confermata), "…vongole e olio, gia' confermati per intero, non tornano da comprare");
  ok(vicino(r.j.ordini.find(o => o.id === id).speso, 112), "…e la spesa fatta (112 €) non si e' mossa");
  r = await POST({ azione: "spesa-flag", id, tutte: true, confermata: true });
  ok(r.s === 200 && r.j.ordini.find(o => o.id === id).n_confermate === rg2.length, "«Conferma tutto» conferma ogni riga");
  r = await POST({ azione: "spesa-flag", id, tutte: true, confermata: false });
  ok(r.s === 200 && r.j.ordini.find(o => o.id === id).n_confermate === 0 && r.j.ordini.find(o => o.id === id).speso === 0, "«Togli tutte le conferme» le toglie e la spesa torna a zero");
  /* D-260 — la quantita' a mano */
  SESS = staff({ servizio: true, servizio_spesa: true });
  r = await GET(null, id);
  const cz = r.j.spesa.righe.find(x => x.descrizione === "Cozze" && x.quantita === 2), tg = r.j.spesa.righe.find(x => x.descrizione === "Tagliolini freschi");
  ok(cz && cz.quantita === 2 && cz.costo === 8 && tg && tg.manuale === false, "(le cozze da prendere: 2 kg a 8 €)");
  r = await POST({ azione: "spesa-quantita", id, riga: tg.id, quantita: 10 });
  const tg2 = r.s === 200 && r.j.spesa.righe.find(x => x.id === tg.id);
  ok(r.s === 200 && tg2.quantita === 10 && vicino(tg2.costo, tg.costo * 10 / tg.quantita) && tg2.manuale === true, "la quantita' si scrive a mano: il costo la segue allo stesso prezzo unitario (" + tg.quantita + " → 10 kg: " + tg.costo + " → " + (tg2 && tg2.costo) + " €)");
  ok(vicino(r.j.ordini.find(o => o.id === id).lista_tot, r.j.spesa.righe.reduce((t, x) => t + (x.costo || 0), 0)), "…e il food cost della festa (lista_tot) lo segue");
  r = await POST({ azione: "spesa-quantita", id, riga: tg.id, quantita: 0 }); ok(r.s === 400, "quantita' zero → 400");
  r = await POST({ azione: "spesa-quantita", id, riga: tg.id, quantita: "tanta" }); ok(r.s === 400, "quantita' non numerica → 400");
  r = await POST({ azione: "spesa-quantita", id, riga: 987654, quantita: 3 }); ok(r.s === 404, "una riga che non c'e' → 404");
  SESS = staff({ servizio: true, servizio_modifica: true });
  r = await POST({ azione: "spesa-quantita", id, riga: tg.id, quantita: 3 }); ok(r.s === 403, "senza «lista della spesa» non si cambia una quantita' (403)");
  SESS = LV1();
  const regQ = (await chiama(AU, "GET", undefined)).j.righe.filter(x => x.entita === "servizio_spesa" && x.campi && x.campi.quantita);
  ok(regQ.length === 1 && /8,4/.test(regQ[0].campi.quantita.da) && /10/.test(regQ[0].campi.quantita.a) && regQ[0].campi.costo.da && regQ[0].campi.costo.a, "il registro tiene quantita' e costo, prima e dopo");
  SESS = staff({ servizio: true, servizio_spesa: true });
  r = await POST({ azione: "spesa-genera", id, ospiti: 62, righe: lista62 });
  ok(r.s === 200 && r.j.spesa.righe.find(x => x.descrizione === "Tagliolini freschi" && x.manuale).quantita === 10, "rigenerare NON tocca una quantita' scritta a mano (10 kg restano 10 kg)");
  /* D-260 — gli extra */
  r = await POST({ azione: "spesa-extra", id, extra: [{ descrizione: "50 cocktail in più rispetto al preventivo", importo: 180 }, { descrizione: "Ghiaccio", importo: 20.5 }] });
  const oe = r.s === 200 && r.j.ordini.find(o => o.id === id);
  ok(r.s === 200 && oe.extra.length === 2 && oe.extra_tot === 200.5, "gli extra si scrivono: «50 cocktail in più…» 180 € + ghiaccio 20,50 € = 200,50 €");
  ok(vicino(oe.lista_tot, r.j.spesa.righe.reduce((t, x) => t + (x.costo || 0), 0)) && oe.speso === 0, "…il food cost = lista + extra (extra_tot a parte, la lista non cambia)");
  r = await POST({ azione: "spesa-extra", id, extra: [{ descrizione: "x", importo: -3 }] }); ok(r.s === 400, "un extra con importo negativo → 400");
  r = await POST({ azione: "spesa-extra", id, extra: [{ descrizione: "", importo: 3 }] }); ok(r.s === 400, "un extra senza descrizione → 400");
  r = await POST({ azione: "spesa-extra", id, extra: "boh" }); ok(r.s === 400, "extra non e' una lista → 400");
  SESS = staff({ servizio: true });
  r = await GET();
  ok(!JSON.stringify(r.j).includes("cocktail") && !("extra" in r.j.ordini.find(o => o.id === id)), "la cucina NON riceve gli extra (sono soldi): il campo non esiste nella sua risposta");
  SESS = staff({ servizio: true, servizio_modifica: true });
  r = await POST({ azione: "spesa-extra", id, extra: [] }); ok(r.s === 403, "chi compila senza «lista della spesa» non scrive extra (403)");
  SESS = LV1();
  const regE = (await chiama(AU, "GET", undefined)).j.righe.filter(x => x.entita === "ordine_servizio" && x.campi && x.campi.extra);
  ok(regE.length === 1 && /cocktail/.test(regE[0].campi.extra.a) && regE[0].campi.extra_totale.a === "200,50 €", "il registro tiene gli extra scritti");
  /* D-260 — la lista agli Ordini di «Feste private» */
  SESS = staff({ servizio: true, servizio_modifica: true });
  r = await POST({ azione: "spesa-ordini", id, tutte: true }); ok(r.s === 403, "senza «lista della spesa» non si manda agli Ordini (403)");
  SESS = staff({ servizio: true, servizio_spesa: true });
  r = await GET(null, id);
  const rr0 = r.j.spesa.righe, conForn = rr0.filter(x => x.fornitore), tuttePrima = rr0.length;
  r = await POST({ azione: "spesa-ordini", id, tutte: true });
  ok(r.s === 200 && r.j.esito.centro === "Feste private" && r.j.esito.centro_creato === true && r.j.esito.inviate === conForn.length, "«Manda agli Ordini»: il centro «Feste private» nasce da solo e riceve " + conForn.length + " prodotti");
  let cen = await q("SELECT id, nome, emoji FROM reparto WHERE tenant_id='meduza' AND nome='Feste private'");
  let ll = await q("SELECT descrizione, fornitore, unita, quantita, nota FROM lista_riga WHERE tenant_id='meduza' AND reparto_id=" + cen.rows[0].id + " ORDER BY descrizione");
  ok(cen.rows.length === 1 && ll.rows.length === conForn.length && ll.rows.every(x => /Compleanno/.test(x.nota)), "…le righe sono nella lista della spesa del centro (col nome della festa nella nota)");
  const tag = ll.rows.find(x => x.descrizione === "Tagliolini freschi");
  ok(tag && Number(tag.quantita) === 10 && tag.fornitore === "Pastificio" && tag.unita === "kg", "…con la quantita' scritta a mano (10 kg), il fornitore e l'unita' della fattura");
  ok(r.j.spesa.righe.filter(x => x.in_ordini_il).length === conForn.length, "…e la lista della festa segna cosa e' gia' negli Ordini");
  r = await POST({ azione: "spesa-ordini", id, tutte: true });
  ok(r.s === 409 && /già/.test(r.j.errore), "rimandare le stesse righe → 409: non si raddoppia l'ordine");
  r = await POST({ azione: "spesa-quantita", id, riga: tag ? rr0.find(x => x.descrizione === "Tagliolini freschi").id : 1, quantita: 3 });
  ok(r.s === 409 && /Ordini/.test(r.j.errore), "una riga gia' negli Ordini non si cambia dalla festa (409): la quantita' si cambia da Ordini");
  r = await POST({ azione: "spesa-genera", id, ospiti: 62, righe: lista62 });
  ok(r.s === 200 && r.j.spesa.righe.filter(x => x.in_ordini_il).length === conForn.length, "rigenerare non butta le righe gia' negli Ordini");
  /* una festa nuova che ordina lo stesso prodotto: si somma alla riga che c'e' */
  SESS = LV1();
  r = await POST(Object.assign({}, festa, { titolo: "Cena", data: "2026-09-09", ospiti_contratto: 20, ospiti: 20 }));
  const id2 = r.j.id;
  SESS = staff({ servizio: true, servizio_spesa: true });
  r = await POST({ azione: "spesa-genera", id: id2, ospiti: 20, righe: [riga("Cozze", "Pescheria", "kg", 4, 16), riga("Limoni", "", "kg", 1, 2), riga("Vongole", "Pescheria", "pz", 3, 9)] });
  ok(r.s === 200 && r.j.spesa.righe.length === 3, "(una seconda festa con tre prodotti: uno senza fornitore, uno con un'unita' diversa)");
  const cozzePrima = Number((await q("SELECT quantita FROM lista_riga WHERE tenant_id='meduza' AND reparto_id=" + cen.rows[0].id + " AND descrizione='Cozze'")).rows[0].quantita);
  r = await POST({ azione: "spesa-ordini", id: id2, tutte: true });
  ll = await q("SELECT quantita, unita, nota FROM lista_riga WHERE tenant_id='meduza' AND reparto_id=" + cen.rows[0].id + " AND descrizione='Cozze'");
  ok(r.s === 200 && r.j.esito.inviate === 1 && r.j.esito.senza_fornitore === 1 && r.j.esito.per_unita === 1, "i prodotti senza fornitore e con un'unita' diversa da quella gia' in lista si saltano e si dichiarano (inviati 1, senza fornitore 1, unita' diversa 1)");
  ok(ll.rows.length === 1 && Number(ll.rows[0].quantita) === cozzePrima + 4 && cozzePrima > 4 && /Compleanno/.test(ll.rows[0].nota) && /Cena/.test(ll.rows[0].nota), "…lo stesso prodotto di due feste si SOMMA nella lista del centro (" + cozzePrima + " + 4 = " + (cozzePrima + 4) + " kg) e la nota dice di quali feste");
  r = await POST({ azione: "spesa-ordini", id: id2, righe: [r.j.spesa.righe.find(x => x.descrizione === "Limoni").id] });
  ok(r.s === 409 && /fornitore/.test(r.j.errore), "una riga senza fornitore da sola non si puo' ordinare: 409 con la spiegazione");
  r = await POST({ azione: "spesa-ordini", id: id2, righe: [424242] }); ok(r.s === 404, "una riga che non c'e' → 404");
  SESS = LV1();
  r = await POST({ azione: "ordine-stato", id: id2, stato: "annullata" });
  SESS = staff({ servizio: true, servizio_spesa: true });
  r = await POST({ azione: "spesa-ordini", id: id2, tutte: true }); ok(r.s === 409 && /annullat/.test(r.j.errore), "una festa annullata non manda niente agli Ordini (409)");
  /* centro archiviato / limitato */
  SESS = LV1();
  await pg.query("UPDATE reparto SET attivo=false WHERE tenant_id='meduza' AND nome='Feste private'");
  r = await POST({ azione: "ordine-stato", id: id2, stato: "confermata" });
  SESS = staff({ servizio: true, servizio_spesa: true });
  r = await POST({ azione: "spesa-genera", id: id2, ospiti: 20, righe: [riga("Cozze", "Pescheria", "kg", 4, 16), riga("Limoni", "", "kg", 1, 2), riga("Vongole", "Pescheria", "pz", 3, 9)] });
  r = await POST({ azione: "spesa-ordini", id: id2, righe: [r.j.spesa.righe.find(x => x.descrizione === "Vongole").id] });
  ok(r.s === 409 && /archiviato/.test(r.j.errore), "se il centro «Feste private» e' archiviato non si manda niente e lo dice (409)");
  await pg.query("UPDATE reparto SET attivo=true WHERE tenant_id='meduza' AND nome='Feste private'");
  await pg.query("INSERT INTO reparto (tenant_id, nome, colore, attivo) VALUES ('meduza','Altro centro',6,true)");
  const altro = (await q("SELECT id FROM reparto WHERE tenant_id='meduza' AND nome='Altro centro'")).rows[0].id;
  await pg.query("INSERT INTO reparto_accesso (tenant_id, username, reparto_id) VALUES ('meduza','mario'," + altro + ")");
  r = await POST({ azione: "spesa-ordini", id: id2, tutte: true });
  ok(r.s === 403 && /centri/.test(r.j.errore), "chi usa solo alcuni centri (non «Feste private») non ci manda niente (403)");
  await pg.query("DELETE FROM reparto_accesso WHERE tenant_id='meduza' AND username='mario'");
  SESS = LV1();
  r = await POST({ azione: "ordine-elimina", id });
  ok(r.s === 409, "una festa con righe mandate agli Ordini non si elimina");
  /* eliminare */
  SESS = LV1();
  await POST({ azione: "spesa-flag", id, righe: [rg2[0].id], confermata: true });
  SESS = staff({ servizio: true, servizio_modifica: true });
  r = await POST({ azione: "ordine-elimina", id });
  ok(r.s === 409 && /acquist/.test(r.j.errore), "una festa con acquisti confermati NON si elimina (409): la spesa fatta non si cancella, si annulla");
  SESS = LV1();
  r = await POST(Object.assign({}, festa, { titolo: "Solo extra", data: "2026-10-10" }));
  const idX = r.j.id;
  SESS = staff({ servizio: true, servizio_spesa: true, servizio_modifica: true });
  await POST({ azione: "spesa-extra", id: idX, extra: [{ descrizione: "Cocktail", importo: 10 }] });
  r = await POST({ azione: "ordine-elimina", id: idX });
  ok(r.s === 409 && /extra/.test(r.j.errore), "anche una festa con extra scritti non si elimina (409): e' spesa fatta");
  await POST({ azione: "spesa-extra", id: idX, extra: [] });
  r = await POST({ azione: "ordine-elimina", id: idX });
  ok(r.s === 200, "…tolti gli extra, si elimina");
  SESS = LV1();
  r = await POST({ azione: "ordine-elimina", id: mat.id });
  ok(r.s === 200 && !r.j.ordini.some(o => o.titolo === "Matrimonio"), "una festa senza acquisti si elimina");
  r = await POST({ azione: "ordine-elimina", id: mat.id }); ok(r.s === 404, "eliminarla di nuovo → 404");
  r = await POST({ azione: "ordine-stato", id, stato: "annullata" });
  ok(r.s === 200, "…quella con la spesa si annulla");
  SESS = staff({ servizio: true, servizio_spesa: true });
  r = await POST({ azione: "spesa-genera", id, ospiti: 62, righe: lista62 });
  ok(r.s === 409 && /annullat/.test(r.j.errore), "su una festa annullata la lista non si genera (409)");
  /* ripristino dal registro */
  SESS = LV1();
  const regTutto = (await chiama(AU, "GET", undefined)).j.righe;
  const elim = regTutto.find(x => x.entita === "ordine_servizio" && x.azione === "cancella");
  ok(elim && elim.ripristinabile === true, "l'eliminazione e' nel registro e si puo' ripristinare");
  const ripr = await DB_ripristina(pg, elim.tx);
  ok(ripr === true, "ripristinata: la festa «Matrimonio» e' tornata");
  r = await GET();
  ok(r.j.ordini.some(o => o.titolo === "Matrimonio"), "…e compare di nuovo nell'elenco");
  /* altro locale */
  r = await GET("tuka");
  ok(r.s === 200 && r.j.ordini.length === 0, "l'altro locale non vede le feste di Meduza");
  r = await POST(Object.assign({}, festa, { id }));
  r = await chiama(API, "POST", Object.assign({}, festa, { id }), "tuka");
  ok(r.s === 404, "…e non puo' modificarne una per id (404)");
  /* tetto */
  await pg.query("INSERT INTO ordine_servizio (tenant_id, data, titolo, ospiti_contratto, ospiti) SELECT 'meduza', '2026-01-01', 'x' || g, 1, 1 FROM generate_series(1, 3000) g");
  r = await POST(Object.assign({}, festa, { titolo: "oltre" }));
  ok(r.s === 400 && /troppi/.test(r.j.errore), "oltre 3.000 ordini il server dice basta (" + r.s + ")");
  /* senza le tabelle */
  await pg.exec("DROP TABLE servizio_spesa; DROP TABLE ordine_servizio");
  r = await GET();
  ok(r.s === 200 && r.j.schema_ok === false && r.j.ordini.length === 0, "senza le tabelle (schema non applicato) GET risponde 200 con schema_ok false");
  r = await POST(festa);
  ok(r.s === 503, "…e scrivere risponde 503 chiaro, non 502 (" + r.s + ")");
}
/* il ripristino lo fa la rotta del registro: qui si chiama direttamente la funzione, nella transazione, come fa l'API */
async function DB_ripristina(pg, tx) {
  const DB = require(path.join(ROOT, "api", "_lib", "db.js"));
  const RIP = require(path.join(ROOT, "api", "_lib", "ripristino.js"));
  try {
    await DB.transazione(DB.pool(), cli => RIP.ripristina(cli, { tx, tenanti: ["meduza"], sess: { utente: "walter", livello: 1, fonte: "db" } }));
    return true;
  } catch (e) { console.error("ripristino:", e.message); return false; }
}

/* ============================================================ 3 e 4. il fabbisogno dal Food cost e la pagina */
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
function nuovaPagina(opt) {
  const errori = [], inviati = [];
  const stato = { ordini: opt.ordini || [], spesa: opt.spesa || { id: null, righe: [] }, sedia: 100, distinte: opt.distinte || [] };
  const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(String(e.message).slice(0, 200)));
  const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop; w.confirm = () => true; w.alert = noop; w.scrollTo = noop;
      w.MEDUZA_SESSIONE = { utente: "walter", livello: opt.livello || 1, locale: "meduza", locali: ["meduza"], nascoste: [], permessi: opt.permessi };
      const risp = (status, corpo) => Promise.resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(JSON.parse(JSON.stringify(corpo))), text: () => Promise.resolve("") });
      const vista = () => {
        const eco = !!opt.permessi.accessi, sp = !!opt.permessi.servizio_spesa;
        const ordini = stato.ordini.map(o => { const x = Object.assign({}, o); if (!eco) delete x.prezzo_persona; if (!sp) { for (const k of ["speso", "n_righe", "n_confermate", "n_senza_costo", "spesa_ospiti", "spesa_il", "lista_tot", "n_senza_prezzo", "n_in_ordini", "extra", "extra_tot"]) delete x[k]; } return x; });
        return { schema_ok: true, puo: { modifica: !!opt.permessi.servizio_modifica, spesa: sp, economia: eco }, ordini };
      };
      w.fetch = (url, o) => {
        const u = String(url).split("?")[0];
        if (u === "/api/ordini_servizio") {
          if (o && o.method === "POST") {
            const b = JSON.parse(o.body); inviati.push(b);
            if (b.azione === "ordine") {
              const v = SV.valida(b, { prezzo: !!opt.permessi.accessi }); if (v.errore) return risp(400, { errore: v.errore });
              const id = b.id || stato.sedia++;
              const vecchio = stato.ordini.find(x => x.id === id);
              const riga = Object.assign({ id, n_righe: 0, n_confermate: 0, n_senza_costo: 0, speso: 0, spesa_ospiti: null, spesa_il: null }, vecchio || {}, v.ordine);
              if (!opt.permessi.accessi && vecchio) riga.prezzo_persona = vecchio.prezzo_persona;
              stato.ordini = stato.ordini.filter(x => x.id !== id).concat([riga]);
              return risp(200, Object.assign({ ok: true, id }, vista()));
            }
            if (b.azione === "ordine-stato") { const x = stato.ordini.find(q => q.id === b.id); if (x) x.stato = b.stato; return risp(200, Object.assign({ ok: true, id: b.id }, vista())); }
            if (b.azione === "ordine-elimina") { stato.ordini = stato.ordini.filter(x => x.id !== b.id); return risp(200, Object.assign({ ok: true }, vista())); }
            if (b.azione === "spesa-genera") {
              stato.spesa = { id: b.id, righe: b.righe.map((r, i) => Object.assign({ id: 500 + i, confermata: false, confermata_il: null, confermata_da: null }, r)) };
              const x = stato.ordini.find(q => q.id === b.id); x.n_righe = b.righe.length; x.spesa_ospiti = b.ospiti; x.lista_tot = SV.r2(b.righe.reduce((t, r) => t + (r.costo || 0), 0)); x.n_senza_prezzo = b.righe.filter(r => r.costo == null).length;
              return risp(200, Object.assign({ ok: true, id: b.id, spesa: stato.spesa, esito: { nuove: b.righe.length, integrazioni: 0, eccedenti: 0, confermate: 0 } }, vista()));
            }
            if (b.azione === "spesa-extra") {
              const x = stato.ordini.find(q => q.id === b.id); x.extra = b.extra; x.extra_tot = SV.sommaExtra(b.extra);
              return risp(200, Object.assign({ ok: true, id: b.id, spesa: stato.spesa }, vista()));
            }
            if (b.azione === "spesa-quantita") {
              const rg = stato.spesa.righe.find(r => r.id === b.riga), n = SV.quantitaNuova(rg, b.quantita);
              rg.quantita = n.quantita; rg.costo = n.costo; rg.manuale = true;
              const x = stato.ordini.find(q => q.id === b.id); x.lista_tot = SV.r2(stato.spesa.righe.reduce((t, r) => t + (r.costo || 0), 0));
              return risp(200, Object.assign({ ok: true, id: b.id, spesa: stato.spesa }, vista()));
            }
            if (b.azione === "spesa-ordini") {
              const sel = (b.tutte ? stato.spesa.righe : stato.spesa.righe.filter(r => b.righe.indexOf(r.id) >= 0)).filter(r => r.fornitore && !r.in_ordini_il);
              for (const r of sel) r.in_ordini_il = "2026-07-01T10:00:00Z";
              return risp(200, Object.assign({ ok: true, id: b.id, spesa: stato.spesa, esito: { inviate: sel.length, gia: 0, senza_fornitore: 0, per_unita: 0, centro: "Feste private", centro_creato: true } }, vista()));
            }
            if (b.azione === "spesa-flag") {
              const sel = b.tutte ? stato.spesa.righe : stato.spesa.righe.filter(r => b.righe.indexOf(r.id) >= 0);
              for (const r of sel) { r.confermata = b.confermata; r.confermata_il = b.confermata ? "2026-07-01T10:00:00Z" : null; r.confermata_da = b.confermata ? "walter" : null; }
              const x = stato.ordini.find(q => q.id === b.id); const c = stato.spesa.righe.filter(r => r.confermata);
              x.n_confermate = c.length; x.speso = SV.r2(c.reduce((t, r) => t + (r.costo || 0), 0));
              return risp(200, Object.assign({ ok: true, id: b.id, spesa: stato.spesa }, vista()));
            }
          }
          const m = /[?&]id=(\d+)/.exec(String(url));
          return risp(200, Object.assign(vista(), m && opt.permessi.servizio_spesa && stato.spesa.id === Number(m[1]) ? { spesa: stato.spesa } : {}));
        }
        if (u === "/api/foodcost") return risp(200, { pronto: true, distinte: stato.distinte, benchmark: null });
        return risp(404, { errore: "non in prova" });
      };
    } });
  return { dom, errori, inviati, stato };
}

async function provaFabbisogno() {
  if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  /* una margherita come nel foglio di Walter (D-118): impasto 8 €/kg 30 g, pomodoro 6 €/kg 100 g, mozzarella 7,10 €/kg scarto 10% 100 g, olio 11,80 5 g, basilico 1,5 5 g.
     Tutti ingredienti «a mano» (nessuna fattura): il conto non dipende dai dati sintetici. Una distinta ha resa 1 porzione. */
  const man = (nome, p, g, scarto) => ({ t: "man", nome, um: "KG", p: String(p), q: String(g), u: "g", scarto: scarto || "" });
  const margherita = { id: 1, nome: "Margherita", sezione: "Pizze", prezzo: 7, iva: 10, resa: 1, resa_um: "PORZ", versione: 1, righe: [man("Impasto", 8, 30), man("Pomodoro", 6, 100), man("Mozzarella", 7.1, 100, "10"), man("Olio", 11.8, 5), man("Basilico", 1.5, 5)] };
  /* un sugo per 10 porzioni, usato dentro un primo: la distinta dentro la distinta */
  const sugo = { id: 2, nome: "Sugo base", sezione: "Basi", prezzo: null, iva: 10, resa: 10, resa_um: "PORZ", versione: 1, righe: [man("Pomodoro", 4, 1000), man("Cipolla", 2, 200)] };
  const primo = { id: 3, nome: "Penne al sugo", sezione: "Primi", prezzo: 12, iva: 10, resa: 1, resa_um: "PORZ", versione: 1, righe: [man("Penne", 3, 100), { t: "dis", id: 2, nome: "Sugo base", q: "1", u: "porz", um: "PORZ" }] };
  const { dom, errori } = nuovaPagina({ permessi: { contabili: true, foodcost: true, accessi: true, servizio: true, servizio_modifica: true, servizio_spesa: true }, distinte: [margherita, sugo, primo] });
  const w = dom.window, D = w.document;
  await new Promise(f => w.addEventListener("load", f));
  await attendi(150);
  const FC = w.MEDUZA_FOODCOST;
  ok(!!FC && typeof FC.fabbisogno === "function" && FC.puo() === true, "il Food cost espone il calcolo del fabbisogno");
  await FC.assicuraDistinte();
  ok(FC.distinteDelMenu().length === 3 && FC.distinteDelMenu()[0].sezione === "Basi", "le distinte del menu: 3, per gruppo e nome");
  let a = FC.fabbisogno(1, 30, "Margherita");
  const peso = n => (a.righe.find(r => r.descrizione === n) || {}).quantita;
  const costoTot = a.righe.reduce((t, r) => t + (r.costo || 0), 0);
  ok(a.righe.length === 5 && a.problemi.length === 0, "30 margherite: 5 ingredienti, nessun problema");
  ok(vicino(peso("Impasto"), 0.9, 1e-6) && vicino(peso("Pomodoro"), 3, 1e-6) && vicino(peso("Olio"), 0.15, 1e-6), "impasto 30 g x 30 = 0,9 kg, pomodoro 100 g x 30 = 3 kg, olio 5 g x 30 = 0,15 kg");
  ok(vicino(peso("Mozzarella"), 3.3, 1e-6), "la mozzarella con lo scarto del 10%: 100 g netti → 110 g lordi x 30 = 3,3 kg (si compra il LORDO)");
  const costoUna = 8 * 0.03 + 6 * 0.1 + 7.1 * 0.11 + 11.8 * 0.005 + 1.5 * 0.005;
  ok(vicino(costoTot, costoUna * 30, 0.01) && a.righe.every(r => r.unita === "kg"), "il costo di 30 pizze = 30 x il costo ricetta del Food cost (" + costoTot.toFixed(2) + " = 30 x " + costoUna.toFixed(4) + "): la spesa e il food cost non possono divergere");
  a = FC.fabbisogno(3, 50, "Penne al sugo");
  const pom = a.righe.filter(r => r.descrizione === "Pomodoro"), pen = a.righe.find(r => r.descrizione === "Penne");
  ok(vicino(pen.quantita, 5, 1e-6), "50 penne al sugo: 100 g x 50 = 5 kg di penne");
  ok(pom.length === 1 && vicino(pom[0].quantita, 5, 1e-6) && a.righe.some(r => r.descrizione === "Cipolla" && vicino(r.quantita, 1, 1e-6)), "la distinta dentro la distinta si scende e si somma: il sugo (resa 10) per 50 porzioni = 5 ricette → 5 kg di pomodoro e 1 kg di cipolla");
  ok(!a.righe.some(r => /Sugo/.test(r.descrizione)), "…e «Sugo base» non compare come riga: si compra cio' che c'e' dentro");
  a = FC.fabbisogno(99, 10, "Fantasma");
  ok(a.problemi.length === 1 && /non c'è più/.test(a.problemi[0]) && a.righe.length === 0, "una distinta che non c'e' piu' non sparisce in silenzio: finisce nei problemi");
  a = FC.fabbisogno(1, 0, "x"); ok(a.righe.length === 0, "zero persone → niente");
  ok(errori.length === 0, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  /* finestra lasciata aperta: process.exit la chiude, e JSDOM con pretendToBeVisual cade se si chiude con un rAF in coda */
}

async function provaPagina() {
  if (!fs.existsSync(file)) return;
  const festaA = { id: 1, data: "2026-07-04", titolo: "Compleanno 18 anni", cliente: "Famiglia Rossi", stato: "confermata", ospiti_contratto: 40, ospiti: 47, prezzo_persona: 50,
    menu: [{ sez: "Antipasti", nome: "Bruschetta", distinta: null, q: 1, um: "PORZ" }, { sez: "Primi", nome: "Penne al sugo", distinta: 3, q: 1, um: "PORZ" }], nota: "2 celiaci, tavolo 4",
    n_righe: 0, n_confermate: 0, n_senza_costo: 0, speso: 0, lista_tot: 0, n_senza_prezzo: 0, n_in_ordini: 0, extra: [], extra_tot: 0, spesa_ospiti: null, spesa_il: null, modificato: null, modificato_da: null };
  const festaB = { id: 2, data: "2026-03-10", titolo: "Cena aziendale", cliente: "Acme", stato: "svolta", ospiti_contratto: 30, ospiti: 30, prezzo_persona: 60, menu: [], nota: null,
    n_righe: 3, n_confermate: 3, n_senza_costo: 0, speso: 600, lista_tot: 600, n_senza_prezzo: 0, n_in_ordini: 0, extra: [{ descrizione: "Ghiaccio", importo: 40 }], extra_tot: 40, spesa_ospiti: 30, spesa_il: null, modificato: null, modificato_da: null };
  const man = (nome, p, g) => ({ t: "man", nome, um: "KG", p: String(p), q: String(g), u: "g" });
  const penne = { id: 3, nome: "Penne al sugo", sezione: "Primi", prezzo: 12, iva: 10, resa: 1, resa_um: "PORZ", versione: 1, righe: [man("Penne", 3, 100), man("Sugo", 5, 150)] };
  const risotto = { id: 4, nome: "Risotto ai funghi", sezione: "Primi", prezzo: 14, iva: 10, resa: 1, resa_um: "PORZ", versione: 1, righe: [man("Riso", 4, 80), man("Funghi", 9, 60)] };
  const tiramisu = { id: 5, nome: "Tiramisù", sezione: "Dolci", prezzo: 6, iva: 10, resa: 1, resa_um: "PORZ", versione: 1, righe: [man("Mascarpone", 8, 60)] };
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const imposta = (D, w, id, v, ev) => { const e = D.getElementById(id); e.value = v; e.dispatchEvent(new w.Event(ev || "input", { bubbles: true })); };

  /* --- LA CUCINA: vede, non scrive, non vede soldi --- */
  let P1 = nuovaPagina({ livello: 3, permessi: { servizio: true }, ordini: [Object.assign({}, festaA), Object.assign({}, festaB)] });
  let w = P1.dom.window, D = w.document;
  await new Promise(f => w.addEventListener("load", f)); await attendi(150);
  ok(!!D.querySelector("#nav button[data-t='servizio']"), "la scheda «Ordini di servizio» e' nel menu per chi ha il permesso di vederla");
  w.MEDUZA_NAV("servizio"); await attendi(200);
  let s = txt(D.querySelector("#s-servizio"));
  ok(/Compleanno 18 anni/.test(s) && /47/.test(s) && !/Nuova festa/.test(s), "la cucina vede l'elenco delle feste e non ha «+ Nuova festa»");
  ok(!/50,00|2\.350|Costo a persona|Totale|Scontrino medio|Incassato/.test(s) && !/Cruscotto feste private/.test(s), "…e in tutta la pagina NON c'e' un prezzo, un totale o un incasso");
  D.querySelector("tr[data-id='1']").click(); await attendi(100);
  s = txt(D.querySelector("#s-servizio"));
  ok(/Bruschetta/.test(s) && /Penne al sugo/.test(s) && /2 celiaci, tavolo 4/.test(s) && /da contratto 40/.test(s) && /7 in più/.test(s), "aperta una festa: menu per sezione, 47 persone (7 in piu' del contratto) e le note per la cucina");
  ok(!D.querySelector("[data-sv='modifica']") && !D.querySelector("#sv-spesa") && !/Conti della festa/.test(s) && !/50,00/.test(s), "…senza «Modifica», senza lista della spesa e senza i conti");
  ok(w.document.getElementById("perbox").style.display !== "none", "la barra del periodo resta com'e' (regola D-044: non si nasconde su nessuna scheda)");
  ok(!!D.querySelector("[data-sv='stampa']"), "la cucina ha «Stampa il foglio» (le serve piu' di tutti)");
  D.querySelector("[data-sv='stampa']").click(); await attendi(100);
  const fgC = txt(D.getElementById("sv-foglio-fr").contentDocument.body);
  ok(/Compleanno 18 anni/.test(fgC) && /47/.test(fgC) && /Bruschetta/.test(fgC) && /2 celiaci, tavolo 4/.test(fgC) && !/€|50,00|Totale|Costo|Food/.test(fgC), "il foglio della cucina: data, persone, menu e note, senza un costo");
  w.postMessage("chiudi-foglio", "*"); await attendi(60);
  ok(P1.errori.length === 0, "nessun errore JS (cucina)" + (P1.errori.length ? ": " + P1.errori.slice(0, 2).join(" | ") : ""));
  /* finestra lasciata aperta: process.exit la chiude, e JSDOM con pretendToBeVisual cade se si chiude con un rAF in coda */

  /* --- IL LIVELLO 1: tutto, coi conti --- */
  const perm1 = { contabili: true, foodcost: true, accessi: true, servizio: true, servizio_modifica: true, servizio_spesa: true };
  let P2 = nuovaPagina({ permessi: perm1, ordini: [Object.assign({}, festaA), Object.assign({}, festaB)], distinte: [penne, risotto, tiramisu] });
  w = P2.dom.window; D = w.document;
  await new Promise(f => w.addEventListener("load", f)); await attendi(150);
  w.MEDUZA_NAV("servizio"); await attendi(250);
  s = txt(D.querySelector("#s-servizio"));
  ok(/Cruscotto feste private/.test(s) && /Feste \(tutte\)/.test(s) && /Scontrino medio/.test(s), "il livello 1 vede in cima il cruscotto delle feste private, a caselle (di partenza «Tutte»)");
  ok(/Incassato4\.?150,00 €/.test(s) && /Feste \(tutte\)2/.test(s), "«Tutte» conta svolte e da svolgere insieme: 2 feste, 1.800 + 2.350 = 4.150 €");
  { const sel = D.getElementById("sv-quali"); sel.value = "svolte"; sel.dispatchEvent(new w.Event("change", { bubbles: true })); await attendi(60); s = txt(D.querySelector("#s-servizio")); }
  ok(/Incassato1\.?800,00 €/.test(s) && /Feste svolte1/.test(s) && /in media 1\.?800,00 € a festa/.test(s) && /Scontrino medio60,00 €/.test(s), "scegliendo «Svolte»: una festa (30 x 60 €), incassato 1.800 €, scontrino medio 60 € a persona");
  ok(/Food cost35,6 %/.test(s) && /640,00 € su 1 festa/.test(s) && /Margine sulla materia prima1\.?160,00 €/.test(s), "il cruscotto ha il food cost: 600 € di spesa + 40 € di extra = 640 € su 1.800 € incassati = 35,6 %, restano 1.160 €");
  ok(D.querySelectorAll("#sv-stat button.sv-cas").length === 7 && !D.querySelector(".sv-dett"), "le caselle principali sono 7 e il dettaglio e' chiuso: prima i numeri, poi si approfondisce");
  D.querySelector("button.sv-cas[data-k='fc']").click(); await attendi(60);
  ok(!!D.querySelector(".sv-dett") && /Food cost, festa per festa/.test(txt(D.querySelector(".sv-dett"))) && /Cena aziendale/.test(txt(D.querySelector(".sv-dett"))) && /di cui extra 40,00 €/.test(txt(D.querySelector(".sv-dett"))), "cliccando «Food cost» si apre il dettaglio festa per festa, con gli extra evidenziati");
  D.querySelector("button.sv-cas[data-k='persone']").click(); await attendi(60);
  ok(/Persone, festa per festa/.test(txt(D.querySelector(".sv-dett"))) && D.querySelectorAll(".sv-dett").length === 1, "cliccando un'altra casella il dettaglio cambia (uno solo aperto)");
  D.querySelector("button.sv-cas[data-k='persone']").click(); await attendi(60);
  ok(!D.querySelector(".sv-dett"), "cliccando di nuovo la stessa casella si richiude");
  ok(/Costo a persona/.test(s) && /2\.?350,00 €/.test(s), "nell'elenco ci sono costo a persona e totale (47 su 40 a 50 € = 2.350 €)");
  D.querySelector("[data-sv='filtro'][data-k='svolte']").click(); await attendi(60);
  ok(/640,00 € food cost \(extra 40,00 €\)/.test(txt(D.querySelector("tr[data-id='2']"))), "…e la colonna «Spesa materia prima» mostra il food cost della festa svolta con gli extra (600 + 40 = 640 €)");
  D.querySelector("[data-sv='filtro'][data-k='programma']").click(); await attendi(60);
  D.querySelector("tr[data-id='1'] [data-sv='apri']").click(); await attendi(150);
  s = txt(D.querySelector("#s-servizio"));
  ok(/Conti della festa/.test(s) && /Da contratto 40 persone2\.?000,00 €/.test(s) && /Extra 7 persone350,00 €/.test(s) && /Totale2\.?350,00 €/.test(s), "aperta la festa: costo a persona 50, da contratto 2.000, extra 7 persone 350, totale 2.350 €");
  ok(!!D.querySelector("#sv-spesa") && /Nessuna lista|Genera la lista/.test(s), "c'e' la lista della spesa, ancora da generare");
  D.querySelector("[data-sv='genera']").click(); await attendi(250);
  const inv = P2.inviati.find(b => b.azione === "spesa-genera");
  ok(inv && inv.ospiti === 47 && inv.righe.length === 2 && inv.righe.some(r => r.descrizione === "Penne" && Math.abs(r.quantita - 4.7) < 1e-6 && r.unita === "kg") && inv.righe.some(r => r.descrizione === "Sugo" && Math.abs(r.quantita - 7.05) < 1e-6),
    "«Genera»: parte la lista calcolata dal Food cost per 47 persone (penne 100 g x 47 = 4,7 kg, sugo 150 g x 47 = 7,05 kg) — solo il piatto collegato, non la bruschetta libera");
  ok(inv && vicino(inv.righe.find(r => r.descrizione === "Penne").costo, 14.1) && vicino(inv.righe.find(r => r.descrizione === "Sugo").costo, 35.25), "…con i costi: penne 4,7 kg x 3 € = 14,10 €, sugo 7,05 kg x 5 € = 35,25 €");
  s = txt(D.querySelector("#s-servizio"));
  ok(/Lista calcolata per 47 persone: 2 righe da comprare/.test(s) && /Da comprare2 righe · 49,35 €/.test(s), "la pagina dice cosa ha fatto e mostra il da comprare: 2 righe, 49,35 €");
  ok(/Food cost della festa/.test(s) && /Food cost totale/.test(s) && /Lista della spesa/.test(s) && /Extra/.test(s), "aperta la festa c'e' il blocco «Food cost della festa»: totale, lista, extra, % sull'incasso");
  ok(/Food cost totale49,35 €/.test(s) && /Sull'incasso2,1 %/.test(s) && /su 2\.?350,00 €/.test(s), "il food cost della festa (49,35 €) e la sua % sull'incasso (2,1 % di 2.350 €)");
  P2.stato.spesa.righe.forEach(r => { r.fornitore = "Pastificio"; });         // come un prodotto da fattura: ha un fornitore e si puo' ordinare
  /* gli extra */
  D.querySelector("[data-sv='extra-aggiungi']").click(); await attendi(40);
  const exD = D.querySelector("[data-sv-ex='d'][data-i='0']"), exI = D.querySelector("[data-sv-ex='i'][data-i='0']");
  exD.value = "50 cocktail in più rispetto al preventivo"; exD.dispatchEvent(new w.Event("input", { bubbles: true }));
  exI.value = "180,50"; exI.dispatchEvent(new w.Event("input", { bubbles: true }));
  ok(/Salva gli extra/.test(txt(D.querySelector("#sv-spesa"))), "«+ Aggiungi un extra» apre una riga: cosa e quanto, con «Salva gli extra»");
  D.querySelector("[data-sv='extra-salva']").click(); await attendi(150);
  const pe = P2.inviati.find(b => b.azione === "spesa-extra");
  ok(pe && pe.id === 1 && pe.extra.length === 1 && pe.extra[0].importo === 180.5 && pe.extra[0].descrizione === "50 cocktail in più rispetto al preventivo", "gli extra partono col testo e la cifra (180,50 €)");
  s = txt(D.querySelector("#s-servizio"));
  ok(/Extra180,50 €/.test(s) && /Food cost totale229,85 €/.test(s) && /Extra salvati/.test(s), "il food cost sale di 180,50 € (49,35 + 180,50 = 229,85 €) e la pagina dice «salvati»");
  /* la quantita' scritta a mano */
  const qin = D.querySelector("input[data-sv-q='500']");
  ok(!!qin && qin.value === "4,7", "ogni riga ha la quantita' scritta in un campo (penne: 4,7)");
  qin.value = "9,4"; qin.dispatchEvent(new w.Event("change", { bubbles: true })); await attendi(200);
  const pq = P2.inviati.find(b => b.azione === "spesa-quantita");
  s = txt(D.querySelector("#s-servizio"));
  ok(pq && pq.riga === 500 && pq.quantita === 9.4, "cambiare la quantita' manda la nuova cifra (9,4 kg)");
  ok(/28,20 €/.test(s) && /Food cost totale243,95 €/.test(s) && !!D.querySelector("input[data-sv-q='500']") && D.querySelector("input[data-sv-q='500']").value === "9,4", "il costo la segue (4,7 kg a 14,10 € → 9,4 kg a 28,20 €) e il food cost sale (63,45 + 180,50 = 243,95 €)");
  D.querySelector("input[data-sv-q='500']").value = "0"; D.querySelector("input[data-sv-q='500']").dispatchEvent(new w.Event("change", { bubbles: true })); await attendi(80);
  ok(/Quantità non valida/.test(txt(D.querySelector("#s-servizio"))), "una quantita' zero si ferma nel browser, con il motivo");
  /* gli ordini */
  D.querySelector("[data-sv='ordini-tutto']") && D.querySelector("[data-sv='ordini-tutto']").click(); await attendi(200);
  ok(P2.inviati.some(b => b.azione === "spesa-ordini" && b.tutte === true), "«→ Manda agli Ordini» chiama il server per tutta la lista");
  s = txt(D.querySelector("#s-servizio"));
  ok(/mandati alla lista di «Feste private» in Ordini/.test(s) && /negli Ordini/.test(s) && !D.querySelector("input[data-sv-q='500']"), "la pagina dice dove sono andati, segna le righe «negli Ordini» e non lascia piu' cambiare la loro quantita'");
  D.querySelector("[data-sv-chk='500']").checked = true; D.querySelector("[data-sv-chk='500']").dispatchEvent(new w.Event("change", { bubbles: true })); await attendi(200);
  s = txt(D.querySelector("#s-servizio"));
  ok(P2.inviati.some(b => b.azione === "spesa-flag" && b.righe.length === 1 && b.confermata === true) && /Confermato · speso1 riga · 28,20 €/.test(s), "il flag su una riga la conferma: speso 28,20 € (in parte, non tutto)");
  D.querySelector("[data-sv='conferma-tutto']").click(); await attendi(200);
  s = txt(D.querySelector("#s-servizio"));
  ok(/Confermato · speso2 righe · 63,45 €/.test(s), "«Conferma tutto»: speso 63,45 €");
  /* la stampa del foglio: il livello 1 vede i soldi in pagina, ma sul foglio non ce ne sono */
  ok(!!D.querySelector("[data-sv='stampa']"), "c'e' «Stampa il foglio»");
  D.querySelector("[data-sv='stampa']").click(); await attendi(100);
  const fr = D.getElementById("sv-foglio-fr");
  const fg = fr && fr.contentDocument ? txt(fr.contentDocument.body) : "";
  ok(!!fr && /Compleanno 18 anni/.test(fg) && /47/.test(fg) && /contratto 40, 7 in più/.test(fg) && /Primi/.test(fg) && /Penne al sugo/.test(fg) && /Bruschetta/.test(fg) && /2 celiaci, tavolo 4/.test(fg) && /luglio|04\/07\/2026/.test(fg),
    "il foglio ha data, occasione, persone (47, con il contratto), menu per sezione e le note della cucina");
  ok(!/€|euro|50,00|2\.?350|costo|Costo|totale|Totale|food|Food|extra\b.*€|cocktail/.test(fg) && !/Ghiaccio/.test(fg), "…e NESSUN costo, prezzo, totale, food cost o extra: nemmeno per il livello 1 che li vede in pagina");
  ok(!!fr.contentDocument.querySelector(".barra button.p") && /Stampa/.test(txt(fr.contentDocument.querySelector(".barra"))), "il foglio ha il suo tasto «Stampa» (e «Chiudi»)");
  w.postMessage("chiudi-foglio", "*"); await attendi(60);
  ok(!D.getElementById("sv-vel-foglio"), "«Chiudi» toglie il foglio e si torna alla festa");
  D.querySelector("[data-sv='stato'][data-s='svolta']").click(); await attendi(150);
  ok(P2.inviati.some(b => b.azione === "ordine-stato" && b.stato === "svolta") && /Svolta/.test(txt(D.querySelector(".sv-testa"))), "«Segna come svolta» cambia lo stato");
  D.querySelector("[data-sv='elenco']").click(); await attendi(100);
  s = txt(D.querySelector("#s-servizio"));
  ok(/Feste svolte2/.test(s) && /Incassato4\.?150,00 €/.test(s), "tornando all'elenco la festa svolta entra nei numeri (restando su «Svolte»): 2 feste, 1.800 + 2.350 = 4.150 €");
  /* una festa nuova, scritta dal modulo */
  D.querySelector("[data-sv='nuovo']").click(); await attendi(100);
  ok(!!D.querySelector("#sv-form") && !!D.querySelector("#sv-prezzo") && !!D.getElementById("sv-pick") && D.querySelectorAll("#sv-pick-l option").length >= 2, "«+ Nuova festa»: il modulo ha il costo a persona e UNA tendina con tutte le distinte del Food cost");
  ok(!D.getElementById("sv-stato") && !D.querySelector("[data-sv='aggiungi-riga']") && !D.getElementById("sv-m-0-nome"), "19/11: niente tendina «Stato» e niente riga per scrivere il piatto a mano");
  ok(!!D.getElementById("sv-cliente_email") && !!D.getElementById("sv-cliente_telefono") && !!D.getElementById("sv-cliente_indirizzo") && !!D.getElementById("sv-acconto"), "19/11 (livello 1): il cliente ha e-mail, telefono, indirizzo e l'acconto");
  imposta(D, w, "sv-data", "2026-09-12", "change"); imposta(D, w, "sv-titolo", "Matrimonio Verdi"); imposta(D, w, "sv-oc", "80"); imposta(D, w, "sv-op", "86"); imposta(D, w, "sv-prezzo", "70,50");
  await attendi(30);
  ok(/Totale6\.?063,00 €/.test(txt(D.querySelector("#sv-tot"))) && /Extra 6 persone423,00 €/.test(txt(D.querySelector("#sv-tot"))), "mentre scrivi il totale si calcola da solo: 86 x 70,50 = 6.063 € (80 da contratto 5.640 + 6 extra 423)");
  imposta(D, w, "sv-cliente", "Mario Verdi"); imposta(D, w, "sv-cliente_telefono", "333 1234567"); imposta(D, w, "sv-cliente_email", "mario@verdi.it"); imposta(D, w, "sv-cliente_indirizzo", "Via Roma 1, Bisceglie"); imposta(D, w, "sv-acconto", "500");
  imposta(D, w, "sv-pick", "Primi · Penne al sugo", "change"); await attendi(60);
  ok(!!D.getElementById("sv-m-0-sez") && D.getElementById("sv-m-0-sez").value === "Primi" && /Penne al sugo/.test(txt(D.querySelector(".sv-menu"))) && !!D.getElementById("sv-m-0-q"), "scelta una distinta dalla tendina: il piatto entra nel menu con la sezione e la quantita' a testa");
  ok(D.getElementById("sv-cliente_email").value === "mario@verdi.it" && D.getElementById("sv-titolo").value === "Matrimonio Verdi", "...e cio' che era scritto resta");
  imposta(D, w, "sv-pick", "Primi · Penne al sugo", "change"); await attendi(40);
  ok(D.querySelectorAll(".sv-riga").length === 1 && /c'è già/.test(txt(D.getElementById("sv-esito"))), "lo stesso piatto scelto due volte non si duplica");
  /* IL MENU INTERO: un gruppo del Food cost; scelto, compila tutte le sue portate (le gia' presenti non si ripetono) */
  ok([...D.querySelectorAll("#sv-pick-l option")].some(o => /MENÙ · Primi \(2 portate\)/.test(o.value)) && [...D.querySelectorAll("#sv-pick-l option")].some(o => /MENÙ · Dolci \(1 portata\)/.test(o.value)), "la tendina offre anche i MENU INTERI (i gruppi del Food cost), con quante portate hanno");
  imposta(D, w, "sv-pick", "🍽 MENÙ · Primi (2 portate)", "change"); await attendi(60);
  ok(D.querySelectorAll(".sv-riga").length === 2 && /Risotto ai funghi/.test(txt(D.querySelector(".sv-menu"))) && /1 portata aggiunta \(1 c'erano già\)/.test(txt(D.getElementById("sv-esito"))), "scelto un menu intero compila le portate che mancano (2 in tutto) e dice quante c'erano gia'");
  imposta(D, w, "sv-pick", "Dolci · Tiramisù", "change"); await attendi(40);
  imposta(D, w, "sv-pick", "non esiste", "change"); await attendi(40);
  ok(/scegli una voce della lista/.test(txt(D.getElementById("sv-esito"))) && D.querySelectorAll(".sv-riga").length === 3, "un testo che non e' una distinta non entra nel menu (niente piatti scritti a mano)");
  imposta(D, w, "sv-nota", "una torta con i fuochi");
  D.querySelector("[data-sv='salva']").click(); await attendi(200);
  const ps = P2.inviati.filter(b => b.azione === "ordine").pop();
  ok(ps && ps.titolo === "Matrimonio Verdi" && ps.ospiti_contratto === 80 && ps.ospiti === 86 && ps.prezzo_persona === 70.5 && ps.menu.length === 3 && ps.menu[0].distinta === 3 && ps.menu[1].distinta === 4 && ps.menu[2].nome === "Tiramisù" && ps.menu.every(r => r.distinta) && ps.nota === "una torta con i fuochi"
    && ps.cliente === "Mario Verdi" && ps.cliente_email === "mario@verdi.it" && ps.cliente_telefono === "333 1234567" && ps.cliente_indirizzo === "Via Roma 1, Bisceglie" && ps.acconto === 500,
    "il salvataggio parte con data, 80 + 86 persone, 70,50 €, tre piatti (tutti collegati a una distinta), la nota, il cliente con e-mail e telefono, e l'acconto");
  ok(/Festa salvata/.test(txt(D.querySelector("#s-servizio"))) && /Matrimonio Verdi/.test(txt(D.querySelector("#s-servizio"))), "la pagina dice «salvata» e apre la festa");
  D.querySelector("[data-sv='modifica']").click(); await attendi(60);
  imposta(D, w, "sv-prezzo", "-3"); D.querySelector("[data-sv='salva']").click(); await attendi(60);
  ok(/prezzo/.test(txt(D.getElementById("sv-esito"))) && P2.inviati.filter(b => b.azione === "ordine").length === 1, "un prezzo sbagliato si ferma nel browser, senza chiamare il server");
  ok(P2.errori.length === 0, "nessun errore JS (livello 1)" + (P2.errori.length ? ": " + P2.errori.slice(0, 2).join(" | ") : ""));
  /* finestra lasciata aperta: process.exit la chiude, e JSDOM con pretendToBeVisual cade se si chiude con un rAF in coda */

  /* --- CHI COMPILA senza prezzo: scrive, non vede soldi --- */
  let P3 = nuovaPagina({ livello: 2, permessi: { contabili: true, servizio: true, servizio_modifica: true }, ordini: [Object.assign({}, festaA)] });
  w = P3.dom.window; D = w.document;
  await new Promise(f => w.addEventListener("load", f)); await attendi(150);
  w.MEDUZA_NAV("servizio"); await attendi(200);
  D.querySelector("[data-sv='nuovo']").click(); await attendi(80);
  ok(!D.querySelector("#sv-prezzo") && !D.querySelector("#sv-tot"), "chi compila (non livello 1) non ha il campo del costo a persona ne' il totale");
  ok(!D.getElementById("sv-pick") && /serve il permesso «Food cost/.test(txt(D.querySelector("#sv-form"))), "senza il permesso del Food cost non c'e' la tendina dei piatti (il menu si compone solo dalle distinte) e la pagina dice perche'");
  ok(!D.getElementById("sv-cliente_email") && !D.getElementById("sv-acconto"), "chi compila (non livello 1) non vede e-mail, telefono, indirizzo e acconto del cliente");
  imposta(D, w, "sv-data", "2026-10-01", "change"); imposta(D, w, "sv-titolo", "Battesimo"); imposta(D, w, "sv-oc", "25");
  D.querySelector("[data-sv='salva']").click(); await attendi(150);
  const p3 = P3.inviati.find(b => b.azione === "ordine");
  ok(p3 && p3.ospiti === 25 && !("prezzo_persona" in p3) && !("acconto" in p3) && !("cliente_email" in p3), "il salvataggio non porta il prezzo, l'acconto ne' l'anagrafica; senza «partecipanti» valgono quelli del contratto (25)");
  /* finestra lasciata aperta: process.exit la chiude, e JSDOM con pretendToBeVisual cade se si chiude con un rAF in coda */
}

(async () => {
  provaRegole();
  await provaApi();
  await provaFabbisogno();
  await provaPagina();
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
