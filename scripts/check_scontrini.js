#!/usr/bin/env node
/* MEDUZA · check_scontrini.js — la sezione Scontrini: /api/vendite e la pagina (D-219).
 *
 *   python scripts/seed.py && node scripts/check_scontrini.js     (dati sintetici, nessun DB del cliente; PGlite in tmp/pglite)
 *
 * 1. /api/vendite su Postgres vero: 401 senza cookie, 403 senza il permesso «cassa», sola lettura (POST 405), schema assente = 200 con schema_ok false,
 *    l'ELENCO di un periodo (da/a) leggero e con i campi che servono, la GIORNATA DI CASSA (lo scontrino delle 00:10 sta nella serata prima), il conto
 *    diviso riconosciuto, UNO scontrino per intero (righe, varianti, tavolo aperto), i nomi decodificati, l'altro locale invisibile, gli input sbagliati rifiutati.
 * 2. La pagina vera in JSDOM con un server finto che rispetta da/a: la voce nel menu solo col permesso; il PERIODO lo decide la barra in alto (niente scelta del
 *    giorno) e entrando parte da 15 giorni, uscendo torna quello di prima; l'elenco segue il periodo; lo scontrino su carta (righe, varianti sotto il piatto,
 *    quote «1/3», sconti, totale, IVA); i dettagli fuori dalla carta; la quadratura (solo la V verde quando torna); il conto diviso con le altre parti; filtri,
 *    ricerca, ordinamento; periodo vuoto che dice dove sono i dati; nessun errore JavaScript.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));
const piuGg = (s, k) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10) + k)).toISOString().slice(0, 10);
const dIT = s => s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4);

/* I dati di prova, della forma di quelli veri di ZMenu (verificati il 4/11): `price` e' il totale della riga, `discount` negativo.
   g1 e g2 sono giorni di calendario CONSECUTIVI (g2 = g1 + 1): lo scontrino 201 e' battuto alle 00:10 di g2 ma appartiene alla serata di g1. g0 e' piu' indietro. */
function fixture(g1, g2, g0) {
  const T = (id, num, split, giorno, ora, tot, cop, extra) => Object.assign({ id, trans_num: num, split_num: split, trans_date: giorno + "T" + ora, bookkeeping_date: giorno + "T00:00:00",
    total_amount: tot, guests_num: cop, till_id: 12, operator_id: 7, table_operator_id: id === 100 ? 8 : (id === 101 ? null : 9), foxmenu_time_slot_id: 3, foxmenu_service_type_id: 3, transaction_causal_id: split ? 3 : undefined }, extra || {});
  const RG = (tid, giorno, h, art, q, p, extra) => Object.assign({ transaction_id: tid, hash_code: h, article_id: art, qty_weight: q, price: p, vat_percent: 10,
    input_timestamp: giorno + "T21:50:00", foxmenu_order_time: giorno + "T21:50:00.100000", foxmenu_call_time: giorno + "T22:05:00" }, extra || {});
  const TV = (tid, sala, tavolo, ap) => ({ transaction_id: tid, hall_num: sala, table_num: tavolo, opening_time: ap });
  const trans = [
    T(100, 5001, null, g1, "22:51:08", 56, 2),                                                                  // semplice, con variante e sconto, NON quadra (di proposito)
    T(101, 5002, 1, g1, "20:56:00", 19, 1), T(102, 5002, 2, g1, "20:56:30", 19, 1), T(103, 5002, 3, g1, "20:57:00", 19, 1),   // un conto diviso in tre
    T(104, 5003, null, g1, "23:10:00", 7.5, 1, { foxmenu_service_type_id: 1, foxmenu_time_slot_id: 2 }),       // al bar, senza tavolo
    T(201, 5004, null, g2, "00:10:00", 11, 2, { bookkeeping_date: g1 + "T00:00:00" }),                         // dopo mezzanotte: serata di g1
    T(200, 6001, null, g2, "21:00:00", 30, 3),                                                                  // senza righe
    T(300, 4001, null, g0, "20:00:00", 25, 2),                                                                  // piu' indietro
  ];
  const lotto = new Map(trans.map(t => [t.id, String(t.trans_date).slice(0, 10)]));
  const righe = [
    RG(100, g1, 2119, 1, 2, 5), RG(100, g1, 2120, 2, 1, 10), RG(100, g1, 2121, 3, 1, 16), RG(100, g1, 2122, 4, 1, 9), RG(100, g1, 2123, 5, 1, 1.5, { owner_hash_code: 2122 }),
    RG(100, g1, 2168, 6, 2, 10), RG(100, g1, 2494, 7, 1, 4.5, { discount: -0.5 }), RG(100, g1, 2495, 8, 1, 1.5),
    RG(101, g1, 3126, 1, 1, 2.5), RG(101, g1, 3127, 9, 0.334, 0.84), RG(101, g1, 3128, 10, 0.334, 2.66), RG(101, g1, 3132, 11, 0.334, 4.66), RG(101, g1, 3133, 12, 0.5, 8.34),
    RG(102, g1, 3226, 1, 1, 2.5), RG(102, g1, 3227, 9, 0.334, 0.84), RG(102, g1, 3228, 10, 0.334, 2.66), RG(102, g1, 3232, 11, 0.334, 4.66), RG(102, g1, 3233, 12, 0.5, 8.34),
    RG(103, g1, 3326, 1, 1, 2.5), RG(103, g1, 3327, 9, 0.333, 0.84), RG(103, g1, 3328, 10, 0.333, 2.66), RG(103, g1, 3332, 11, 0.333, 4.66), RG(103, g1, 3333, 12, 0.5, 8.34),
    RG(104, g1, 3400, 13, 3, 7.5),
    RG(201, g2, 7001, 13, 1, 11),
    RG(300, g0, 4000, 13, 5, 25),
  ];
  const tavoli = [TV(100, 1, "T19", g1 + "T21:42:00"), TV(101, 3, "S02", g1 + "T20:12:00"), TV(102, 3, "S02", g1 + "T20:12:00"), TV(103, 3, "S02", g1 + "T20:12:00")];
  const articoli = [[1, "COPERTO"], [2, "Bruschetta d'angus"], [3, "La galiziana"], [4, "DIAVOLA"], [5, "+CHIPS DI ZUCCHINE"], [6, "CALICE ROSSO"], [7, "CRISTAL 0,25"], [8, "ACQUA NATURALE 1LT"],
    [9, "ACQUA NATURALE 1LT"], [10, "Polpettine cacio e pepe"], [11, "PUGLIESE"], [12, "BUFALINA A CRUDO"], [13, "CAFFE"]].map(([id, d]) => ({ id, description: d, group_a_id: 1 }));
  return { trans, righe, tavoli, articoli, lotto };
}
const nomiAna = {
  foxmenu_time_slots: [{ id: 2, description: "PRANZO" }, { id: 3, description: "CENA" }],
  foxmenu_service_types: [{ id: 1, description: "BAR" }, { id: 3, description: "TAVOLI" }],
  transaction_causals: [{ id: 3, code: 2, description: "LUNCH TIME" }],
  operators: [{ id: 7, code: "1703", description: "ALBERTO" }, { id: 8, code: "1704", description: "ILARIA" }, { id: 9, code: "1705", description: "DENNIS" }],
  restaurant_halls: [{ id: 1, code: 1, description: "SALA PRINCIPALE" }, { id: 3, code: 3, description: "SALA ESTERNA" }],
};
const nomiPagina = { fascia: { 2: "PRANZO", 3: "CENA" }, servizio: { 1: "BAR", 3: "TAVOLI" }, causale: { 3: "LUNCH TIME" }, operatore: { 7: "ALBERTO", 8: "ILARIA", 9: "DENNIS" }, sala: { 1: "SALA PRINCIPALE", 3: "SALA ESTERNA" } };

/* ============================================================ 1. l'API su Postgres vero */
async function provaApi() {
  const dirPg = path.join(ROOT, "tmp", "pglite", "node_modules", "@electric-sql", "pglite");
  if (!fs.existsSync(dirPg)) { console.log("salto 1: PGlite non installato (npm i --prefix tmp/pglite @electric-sql/pglite@0.2.17)"); return; }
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
  const H = require(path.join(ROOT, "api", "_rotte", "vendite.js"));
  const chiama = (url, opz) => new Promise(async fine => {
    opz = opz || {};
    const req = { method: opz.metodo || "GET", url, headers: { cookie: opz.senzaCookie ? "" : COOKIE } };
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { let j = null; try { j = b ? JSON.parse(b.toString()) : null; } catch (e) { j = null; } fine({ status: this.statusCode, json: j }); } };
    await H(req, res);
  });

  ok(P.CATALOGO.some(p => p.id === "cassa") && P.DEFAULT[2].cassa === false && P.DEFAULT[3].cassa === false && P.effettivi(2, {}, {}).cassa === false && P.effettivi(1).cassa === true,
    "il permesso «cassa» c'e': spento di default per LV2 e LV3, acceso per il dirigente");

  /* schema assente: la sezione si apre e lo dice, non e' un 502 */
  let r = await chiama("/api/vendite");
  ok(r.status === 200 && r.json.schema_ok === false && Array.isArray(r.json.scontrini), "senza le tabelle: 200 con schema_ok false (non un 502)");

  await pg.exec(fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8"));
  await pg.query("INSERT INTO tenant (tenant_id, nome) VALUES ('meduza', 'Meduza Pizza Grill'), ('altro', 'Altro locale')");
  const g0 = "2026-10-04", g1 = "2026-10-24", g2 = "2026-10-25";
  const F = fixture(g1, g2, g0);
  const metti = async (tenant, tabella, lotto, lista, chiave) => {
    for (const d of lista) await pg.query("INSERT INTO zmenu_dato (tenant_id, tabella, lotto, chiave, dati) VALUES ($1,$2,$3,$4,$5::jsonb)", [tenant, tabella, lotto, String(chiave(d)), JSON.stringify(d)]);
  };
  for (const t of F.trans) await metti("meduza", "transactions", F.lotto.get(t.id), [t], d => d.id);
  for (const x of F.righe) await metti("meduza", "trans_articles", F.lotto.get(x.transaction_id), [x], d => d.transaction_id + "-" + d.hash_code);
  for (const x of F.tavoli) await metti("meduza", "trans_tables", F.lotto.get(x.transaction_id), [x], d => d.transaction_id + "|" + d.table_num);
  await metti("meduza", "articles", "anagrafica", F.articoli, d => d.id);
  for (const [t, l] of Object.entries(nomiAna)) await metti("meduza", t, "anagrafica", l, d => d.id);
  await metti("altro", "transactions", g1, [Object.assign({}, F.trans[0], { total_amount: 999 })], d => d.id);          // stessa id in un altro locale

  ok((await chiama("/api/vendite", { senzaCookie: true })).status === 401, "senza cookie: 401");
  ok((await chiama("/api/vendite", { metodo: "POST" })).status === 405, "POST: 405 (sola lettura)");
  const vecchio = A.accesso;
  A.accesso = async (req, cfg, perm) => { const s = { sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { contabili: true } } }; return !perm || P.puo(s.sess, perm) ? s : { codice: 403, errore: "non autorizzato: il tuo livello non ha questo permesso" }; };
  ok((await chiama("/api/vendite")).status === 403 && (await chiama("/api/vendite?id=100&lotto=" + g1)).status === 403, "senza il permesso «cassa» (anche con i contabili): 403 sull'elenco e sullo scontrino");
  A.accesso = async () => ({ sess: { utente: "mario", livello: 2, locale: "meduza", fonte: "db", permessi: { cassa: true } } });
  ok((await chiama("/api/vendite")).status === 200, "con «cassa» e senza i dati contabili: passa (non dipende da loro)");
  A.accesso = vecchio;

  /* ---- l'elenco, per periodo ---- */
  r = await chiama("/api/vendite");
  ok(r.status === 200 && r.json.schema_ok === true && r.json.locale === "Meduza Pizza Grill" && r.json.scontrini.length === 8 && r.json.troncato === false, "senza periodo: tutti gli scontrini del locale (8), non troncato");
  ok(r.json.primo === g0 && r.json.ultimo === g2, "...e dice la prima e l'ultima giornata di cassa che hanno scontrini (" + r.json.primo + " → " + r.json.ultimo + ")");
  ok(r.json.nomi.fascia[3] === "CENA" && r.json.nomi.servizio[1] === "BAR" && r.json.nomi.operatore[7] === "ALBERTO" && r.json.nomi.sala[3] === "SALA ESTERNA", "i nomi decodificati: fascia, servizio, operatore, sala (la sala per codice)");

  /* STATS: il conto diviso in tre vale UN conto; i coperti e le varianti non sono piatti; i conti divisi restano fuori dai calcoli per coperto */
  r = await chiama("/api/vendite?stats=1&da=" + g1 + "&a=" + g1);
  const st = r.json.stats;
  ok(r.status === 200 && st && st.conti === 4 && st.scontrini === 6 && st.divisi === 1 && st.incasso === 131.5, "stats: 6 scontrini = 4 conti (le tre parti sono un conto solo), incasso 131,50, un conto diviso dichiarato");
  ok(st.classifica.length > 0 && st.classifica.every(x => !/^coperto/i.test(x.n)) && st.classifica.every((x, i, a) => !i || a[i - 1].q >= x.q), "stats: classifica dei piatti in ordine, senza i coperti");
  ok(st.gruppi.tav.every(x => x.k !== null) && st.settimana.giorni.length === 7 && Array.isArray(st.insieme), "stats: gruppi per coperti, sette giorni, abbinamenti");
  ok((await chiama("/api/vendite?stats=1", { senzaCookie: true })).status === 401, "stats: senza cookie 401");
  const sa = (await chiama("/api/vendite?stats=1&senza=acqua&da=" + g1 + "&a=" + g1)).json.stats;
  ok(sa.senzaAcqua && sa.valoreAcqua > 0 && Math.abs(sa.incasso + sa.valoreAcqua - st.incasso) < 0.011, "stats senza acqua: l'incasso scende esattamente del valore dell'acqua (" + st.incasso + " → " + sa.incasso + ", acqua " + sa.valoreAcqua + ")");
  ok(sa.kpi.medio < st.kpi.medio && !sa.classifica.some(x => /^acqua/i.test(x.n)) && st.classifica.some(x => /^acqua/i.test(x.n)), "...lo scontrino medio scende e l'acqua non e' piu' fra le portate (prima c'era)");
  ok(sa.conti === st.conti && sa.scontrini === st.scontrini, "...i conti che hanno anche altro restano tutti (qui nessun conto era di sola acqua)");
  const prova = require("../api/_rotte/vendite.js").calcolaStats(
    [{ id: 1, g: g1, num: 1, tot: 6.5, cop: 2, parti: 1, d: g1 + "T21:00:00" }, { id: 2, g: g1, num: 2, tot: 20, cop: 2, parti: 1, d: g1 + "T21:10:00" }],
    [{ tid: 1, n: "Acqua naturale", q: 1, p: 1.5, s: 0, v: false }, { tid: 1, n: "Coperto", q: 2, p: 5, s: 0, v: false }, { tid: 2, n: "Pizza", q: 2, p: 18, s: 0, v: false }, { tid: 2, n: "Acqua naturale", q: 1, p: 2, s: 0, v: false }, { tid: 2, n: "Acqua tonica", q: 1, p: 2, s: 0, v: false }],
    { senzaAcqua: true });
  ok(prova.conti === 1 && prova.scontrini === 1 && prova.scontriniTotali === 2 && prova.incasso === 18 && prova.valoreAcqua === 3.5, "stats senza acqua: un conto di sola acqua (e coperti) esce dal conteggio (1 conto su 2); l'incasso e' 18 = 20 meno i 2 d'acqua del secondo conto, e l'acqua tonica non e' stata tolta");

  r = await chiama("/api/vendite?da=" + g1 + "&a=" + g1);
  let S = r.json.scontrini || [];
  ok(r.status === 200 && S.length === 6 && S.reduce((t, x) => t + x.tot, 0) === 131.5, "la giornata di cassa g1: 6 scontrini per 131,50 € (compreso quello delle 00:10 del giorno dopo)");
  ok(S[0].id === 201 && S[0].g === g1 && S[0].lotto === g2 && S[0].d.slice(0, 10) === g2, "...lo scontrino delle 00:10 e' in cima (il piu' recente), della giornata g1 ma arrivato nel lotto g2");
  ok(S.every((x, i, a) => !i || a[i - 1].d >= x.d), "...dal piu' recente al meno recente");
  const s100 = S.find(x => x.id === 100);
  ok(s100.num === 5001 && s100.tot === 56 && s100.cop === 2 && s100.nr === 8 && s100.sc === -0.5 && s100.tav.tavolo === "T19" && s100.tav.sala === 1, "l'elenco porta per ogni scontrino: numero, totale, coperti, quante righe, gli sconti e il tavolo");
  ok(/DIAVOLA/.test(s100.pz) && /Bruschetta d'angus/.test(s100.pz) && !("righe" in s100), "...e i nomi dei piatti (per la ricerca), ma NON le righe (e' un elenco leggero)");
  ok(S.find(x => x.id === 101).parte === 1 && S.find(x => x.id === 101).parti === 3 && S.find(x => x.id === 103).parte === 3, "il conto diviso in tre e' riconosciuto: parte 1, 2 e 3 di 3");
  ok(s100.parte === null && s100.parti === 1 && S.find(x => x.id === 104).tav === null, "un conto semplice non e' diviso; uno scontrino senza tavolo (bar) ha il tavolo vuoto");
  ok(!JSON.stringify(r.json).includes("999"), "i dati dell'altro locale non compaiono (stessa id 100, locale diverso)");

  r = await chiama("/api/vendite?da=" + g2 + "&a=" + g2);
  ok(r.json.scontrini.length === 1 && r.json.scontrini[0].id === 200 && r.json.scontrini[0].nr === 0, "la giornata g2 ha solo il suo scontrino: quello delle 00:10 NON c'e' (e' di g1); senza righe nr = 0");
  r = await chiama("/api/vendite?da=" + g1 + "&a=" + g2);
  ok(r.json.scontrini.length === 7, "da g1 a g2: 7 scontrini");
  r = await chiama("/api/vendite?da=" + g2 + "&a=" + g1);
  ok(r.status === 200 && r.json.scontrini.length === 7 && r.json.da === g1 && r.json.a === g2, "date invertite: si raddrizzano, non si rifiutano");
  r = await chiama("/api/vendite?da=2020-01-01&a=2020-01-02");
  ok(r.status === 200 && r.json.scontrini.length === 0 && r.json.primo === g0 && r.json.ultimo === g2, "un periodo senza scontrini: elenco vuoto, ma dice dove sono i dati (primo e ultimo)");
  ok((await chiama("/api/vendite?da=2026-02-30&a=2026-03-01")).status === 400 && (await chiama("/api/vendite?da=ieri&a=oggi")).status === 400 && (await chiama("/api/vendite?da=" + g1)).status === 400, "un periodo che non e' una data, o a meta': 400");

  r = await chiama("/api/vendite?limiti=1");
  ok(r.status === 200 && r.json.primo === g0 && r.json.ultimo === g2 && !("scontrini" in r.json), "?limiti=1: solo la prima e l'ultima giornata di cassa (" + r.json.primo + " → " + r.json.ultimo + "), senza l'elenco");
  ok((await chiama("/api/vendite?limiti=1", { senzaCookie: true })).status === 401, "...e anche questa richiede l'accesso");

  /* ---- UNO scontrino per intero ---- */
  r = await chiama("/api/vendite?id=100&lotto=" + g1);
  const u = r.json.scontrino;
  ok(r.status === 200 && u.id === 100 && u.righe.length === 8 && u.tot === 56 && u.num === 5001, "lo scontrino aperto: le sue 8 righe");
  ok(u.righe.find(x => x.a === 2).n === "Bruschetta d'angus" && u.righe.find(x => x.a === 1).q === 2 && u.righe.find(x => x.a === 1).p === 5, "...ogni riga col nome dell'articolo, la quantita' e il prezzo (che e' il totale della riga)");
  ok(u.righe.find(x => x.a === 5).o === 2122 && u.righe.find(x => x.a === 4).h === 2122 && u.righe.find(x => x.a === 7).s === -0.5, "...la variante punta al suo piatto, lo sconto della riga e' negativo");
  ok(u.tav.tavolo === "T19" && u.tav.aperto === g1 + "T21:42:00" && !("parte" in u), "...il tavolo con l'ora di apertura; il conto diviso lo conosce l'elenco, non lo scontrino");
  r = await chiama("/api/vendite?id=201&lotto=" + g2);
  ok(r.status === 200 && r.json.scontrino.righe.length === 1 && r.json.scontrino.righe[0].n === "CAFFE" && r.json.scontrino.d.slice(0, 10) === g2, "lo scontrino delle 00:10 si apre dal lotto in cui e' arrivato (g2)");
  ok((await chiama("/api/vendite?id=999&lotto=" + g1)).status === 404, "uno scontrino che non c'e': 404");
  ok((await chiama("/api/vendite?id=100&lotto=" + g2)).status === 404, "...e nel lotto sbagliato: 404");
  ok((await chiama("/api/vendite?id=abc&lotto=" + g1)).status === 400 && (await chiama("/api/vendite?id=100&lotto=ieri")).status === 400 && (await chiama("/api/vendite?id=100")).status === 400, "id o lotto non validi, o mancanti: 400");

  /* anagrafica degli articoli non ancora arrivata: il nome e' il numero, non sparisce la riga */
  await pg.query("DELETE FROM zmenu_dato WHERE tabella = 'articles'");
  r = await chiama("/api/vendite?id=100&lotto=" + g1);
  ok(r.status === 200 && r.json.scontrino.righe.some(x => /^Articolo n\. \d+$/.test(x.n)), "senza l'anagrafica degli articoli la riga resta, col numero («Articolo n. 3»)");
}

/* ============================================================ 2. la pagina */
const fileHtml = path.join(ROOT, "dist", "meduza-cruscotto.html");
function costruisci(permessi, rispondi) {
  const vc = new VirtualConsole();
  const errori = [];
  vc.on("jsdomError", e => errori.push(e.message));
  const html = fs.readFileSync(fileHtml, "utf8");
  const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      w.matchMedia = w.matchMedia || (() => ({ matches: false, addEventListener: noop, removeEventListener: noop }));
      w.confirm = () => true; w.alert = noop;
      w.CLASSI_MAN_DB = []; w.CLASSI_MAN_OK = true;
      w.MEDUZA_SESSIONE = { utente: "prova", livello: 2, locale: "meduza", locali: ["meduza"], nascoste: [], permessi: Object.assign({ contabili: true, totali_categorie: true }, permessi) };
      const risp = (status, j) => Promise.resolve({ ok: status < 400, status, json: async () => j });
      w.fetch = (url) => (/\/api\/vendite/.test(url) ? risp(200, rispondi(String(url), w)) : risp(404, { errore: "non in prova" }));
    } });
  return { dom, w: dom.window, errori };
}
const carico = x => new Promise(f => x.w.addEventListener("load", () => f(x)));

async function provaPagina() {
  if (!fs.existsSync(fileHtml)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); ko++; return; }
  const V = require(path.join(ROOT, "api", "_rotte", "vendite.js"));
  const richieste = [];
  let cache = null;
  /* il server finto: gli scontrini di prova, con le date relative alla fine del periodo della barra, filtrati per da/a come fa il vero */
  const risposta = (url, w) => {
    richieste.push(url);
    if (!cache) {
      /* la cassa e' un giorno PIU' AVANTI dell'ultima fattura (come in produzione: fatture fino al 2/11, scontrini fino al 3/11) */
      const fatt = w.MEDUZA.D.meta.periodo.a, g2 = piuGg(fatt, 1), g1 = fatt, g0 = piuGg(fatt, -19), fine = g2;
      const F = fixture(g1, g2, g0);
      const art = Object.fromEntries(F.articoli.map(a => [a.id, a]));
      const tutti = V.costruisciGiorno({ tr: F.trans, ta: F.righe, tt: F.tavoli, art, lotti: F.lotto });
      cache = { fine, fatt, g0, g1, g2, tutti };
    }
    const sp = new URL(url, "http://x").searchParams;
    const base = { ok: true, schema_ok: true, locale: "Meduza Pizza Grill", oggi: cache.fine, nomi: nomiPagina };
    if (sp.get("limiti") !== null) { const gg = cache.tutti.map(s => s.g).sort(); return { ok: true, schema_ok: true, primo: gg[0], ultimo: gg[gg.length - 1] }; }
    if (sp.get("id")) {
      const s = cache.tutti.find(x => String(x.id) === sp.get("id"));
      const c = JSON.parse(JSON.stringify(s)); delete c.parte; delete c.parti;
      return { ok: true, schema_ok: true, scontrino: c };
    }
    const da = sp.get("da") || "0001-01-01", a = sp.get("a") || "9999-12-31";
    if (sp.get("stats") !== null) {
      const sc = cache.tutti.filter(x => x.g >= da && x.g <= a);
      const righe = sc.flatMap(x => x.righe.map(r => ({ tid: x.id, n: r.n, q: r.q, p: r.p, s: r.s, v: !!r.o })));
      const st = V.calcolaStats(sc, righe, { senzaAcqua: sp.get("senza") === "acqua" });
      /* i conti di prova sono pochi per generare coppie: se ne aggiungono due sintetiche (una frequente, una molto legata) per provare la tabella degli abbinamenti */
      if (!st.insieme.length) st.insieme = [{ a: "Pizza", b: "Birra", n: 9, ca: 10, cb: 12, lift: 1.1 }, { a: "Bruschetta", b: "Vino", n: 5, ca: 6, cb: 7, lift: 3.2 }];
      return Object.assign(base, { da, a, troncato: false, stats: st });
    }
    const lista = cache.tutti.filter(s => s.g >= da && s.g <= a).map(s => {
      const c = JSON.parse(JSON.stringify(s));
      c.nr = c.righe.length; c.sc = Math.round(c.righe.reduce((t, r) => t + r.s, 0) * 100) / 100; c.pz = c.righe.map(r => r.n).join("|");
      c.tav = c.tav ? { sala: c.tav.sala, tavolo: c.tav.tavolo } : null; delete c.righe; return c;
    }).sort((x, y) => (x.d < y.d ? 1 : x.d > y.d ? -1 : y.id - x.id));
    const gg = cache.tutti.map(s => s.g).sort();
    return Object.assign(base, { da, a, primo: gg[0], ultimo: gg[gg.length - 1], troncato: false, scontrini: lista });
  };

  /* senza il permesso la voce non c'e' */
  let X = await carico(costruisci({ cassa: false }, risposta));
  ok(!X.w.document.querySelector("#nav button[data-t='scontrini']"), "senza il permesso «cassa» la voce Scontrini non e' nel menu");
  X.w.close();

  X = await carico(costruisci({ cassa: true }, risposta));
  const { w, errori } = X, D = w.document;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  const btn = $("#nav button[data-t='scontrini']");
  ok(!!btn && /Scontrini/.test(txt(btn)), "col permesso «cassa» la voce Scontrini e' nel menu");
  ok(!!btn.closest(".ng") && /Panoramica/i.test(txt(btn.closest(".ng").querySelector(".ng-t"))), "...sotto Panoramica");
  ok($("#per button.on") && $("#per button.on").dataset.k === "365", "prima di entrare la barra e' sul periodo di sempre (12 mesi)");
  /* l'ultimo giorno di cassa e' noto all'avvio (?limiti=1), PRIMA di entrare: la barra parte gia' da li' */
  await attendi(150);
  ok(richieste.some(u => /limiti=1/.test(u)), "all'avvio la pagina chiede solo i limiti della cassa (?limiti=1), non l'elenco");
  ok(!richieste.some(u => /da=/.test(u)), "...e l'elenco non viene chiesto finche' non si entra nella sezione");
  const fatture = w.MEDUZA.D.meta.periodo.a;
  btn.click();
  await attendi(250);
  const fine = cache.fine, g1 = cache.g1, g2 = cache.g2, g0 = cache.g0;
  ok(fine > fatture, "(nei dati di prova la cassa arriva a " + fine + ", un giorno OLTRE l'ultima fattura " + fatture + ")");
  ok(w.MEDUZA.range(0).to === fine && D.querySelector("#d-a").value === fine, "dentro la sezione la barra finisce sull'ULTIMO GIORNO DI CASSA (" + fine + "), non sull'ultima fattura (" + fatture + ")");
  ok(/Scontrini/.test(txt($("#phead h2"))) && /come lo leggeresti su carta/.test(txt($("#phead p"))), "la testata della pagina dice cosa si guarda");

  /* IL PERIODO: la barra in alto, 15 giorni di partenza, niente scelta del giorno */
  ok($("#per button.on") && $("#per button.on").dataset.k === "15", "entrando nella sezione la barra passa a 15 giorni");
  ok(!$("#sc-giorno") && !$("[data-sc='prima']") && !$("[data-sc='dopo']"), "non c'e' la tendina «Giorno» ne' le frecce: il periodo lo decide solo la barra in alto");
  ok(richieste.some(u => u.indexOf("da=" + piuGg(fine, -14) + "&a=" + fine) >= 0), "l'elenco si chiede per i 15 giorni della barra (da " + piuGg(fine, -14) + " a " + fine + ")");
  ok($$("#sc-lista tbody tr").length === 7, "l'elenco ha gli scontrini dei 15 giorni (7): quello di 20 giorni fa non c'e'");
  ok(/161,50 €/.test(txt($("#sc-kpi"))) && new RegExp("dal " + dIT(piuGg(fine, -14)).replace(/\//g, "\\/") + " al " + dIT(fine).replace(/\//g, "\\/")).test(txt($("#sc-kpi"))), "i riquadri dicono il periodo e l'incasso (161,50 €)");
  ok(/5 conti/.test(txt($("#sc-kpi"))) && /3 parti di conti divisi/.test(txt($("#sc-kpi"))) && /32,30 €/.test(txt($("#sc-kpi"))), "...i conti sono 5 (le 3 parti di un conto diviso valgono UN conto) e lo scontrino medio e' 161,50 / 5 = 32,30 €");

  /* l'ordine di base: il piu' recente per primo; lo scontrino delle 00:10 sta nella sua serata e lo dice */
  const righe0 = $$("#sc-lista tbody tr");
  ok(righe0[0].dataset.scSel === "200" && righe0[1].dataset.scSel === "201", "dal piu' recente: prima lo scontrino delle 21:00 di oggi, poi quello delle 00:10");
  ok(/dopo mezzanotte/.test(txt(righe0[1])) && !/dopo mezzanotte/.test(txt(righe0[0])), "quello delle 00:10 dice «dopo mezzanotte»: e' ancora la serata di ieri");
  ok(righe0[0].getAttribute("aria-pressed") === "true", "il primo scontrino e' gia' aperto");

  /* il periodo cambia dalla barra: 30 giorni */
  $("#per button[data-k='30']").click();
  await attendi(250);
  ok(richieste.some(u => u.indexOf("da=" + piuGg(fine, -29) + "&a=" + fine) >= 0), "scegliendo «30 giorni» in alto l'elenco si chiede di nuovo per i 30 giorni");
  ok($$("#sc-lista tbody tr").length === 8 && /186,50 €/.test(txt($("#sc-kpi"))), "...e ora ci sono anche gli scontrini di 20 giorni fa (8, 186,50 €)");
  ok(/6 conti/.test(txt($("#sc-kpi"))) && /31,08 €/.test(txt($("#sc-kpi"))), "...6 conti, scontrino medio 31,08 €");

  /* un periodo senza scontrini dice dove sono i dati, come in Fatture niente «guasto» */
  D.querySelector("#d-da").value = piuGg(fine, -300); D.querySelector("#d-a").value = piuGg(fine, -290);
  $("#d-go").click();
  await attendi(250);
  ok(/Nessuno scontrino in questo periodo/.test(txt($("#sc-msg"))) && new RegExp("dal " + dIT(g0)).test(txt($("#sc-msg"))) && new RegExp("al " + dIT(g2)).test(txt($("#sc-msg"))), "un periodo senza scontrini lo dice e indica dove la cassa ha dati (dal " + dIT(g0) + " al " + dIT(g2) + ")");
  ok($$("#sc-lista tbody tr").length === 0, "...e non lascia in vista l'elenco di prima");
  D.querySelector("#d-da").value = piuGg(fine, -9); D.querySelector("#d-a").value = piuGg(fine, -5);
  $("#d-go").click();
  await attendi(250);
  ok(/La cassa ha scontrini fino al/.test(txt($("#sc-msg"))) || $$("#sc-lista tbody tr").length === 0, "se i dati della cassa vanno oltre la fine del periodo scelto, lo si dice (non si nascondono i giorni dopo)");
  $("#d-clr").click();
  await attendi(250);
  $("#per button[data-k='30']").click();
  await attendi(250);

  /* lo scontrino a lato: aprire quello con la variante e lo sconto */
  const sel100 = $("#sc-lista tr[data-sc-sel='100']");
  ok(!!sel100, "lo scontrino 100 e' nell'elenco");
  sel100.click();
  await attendi(250);
  ok(richieste.some(u => u.indexOf("id=100&lotto=" + g1) >= 0), "aprire uno scontrino chiede solo quello al server (id e lotto)");
  const carta = $(".sc-carta");
  ok(!!carta && /MEDUZA PIZZA GRILL/.test(txt(carta)) && /SCONTRINO n\. 5001/.test(txt(carta)), "la carta: il nome del locale e il numero dello scontrino");
  ok(new RegExp(dIT(g1).replace(/\//g, "\\/") + " 22:51").test(txt(carta)) && /Tavolo T19/.test(txt(carta)) && /Sala principale/.test(txt(carta)) && /Coperti 2/.test(txt(carta)), "...data e ora, tavolo e sala, coperti");
  ok($$(".sc-carta .sc-r").length === 8, "...8 righe");
  const v = $(".sc-carta .sc-r.sc-v");
  ok(!!v && /CHIPS DI ZUCCHINE/.test(txt(v)) && v.previousElementSibling && /DIAVOLA/.test(txt(v.previousElementSibling)), "la variante sta SOTTO il suo piatto, rientrata");
  ok(/2 × 2,50/.test(txt(carta)) && /2 × 5,00/.test(txt(carta)), "una quantita' maggiore di uno mostra anche il prezzo unitario (2 × 2,50)");
  ok(/sconto −0,50 €/.test(txt(carta)), "lo sconto della riga si legge sotto la riga");
  ok(/TOTALE\s*56,00 €/.test(txt(carta)), "il totale della cassa: 56,00 €");
  ok(/IVA 10%/.test(txt(carta)), "l'IVA per aliquota in fondo");
  ok(/non valida ai fini fiscali/.test(txt(carta)), "e dice che e' una copia di consultazione");
  const det = txt($(".sc-det"));
  ok(/Cameriere\s*Ilaria/.test(det) && /Conto battuto da\s*Alberto/.test(det) && /Cassa\s*n\. 12/.test(det) && /Pranzo \/ cena\s*Cena/.test(det) && /Servizio\s*Tavoli/.test(det), "i dettagli (fuori dalla carta): chi, cassa, cena, servizio, con i nomi");
  ok(/Tavolo aperto alle\s*21:42/.test(det) && /Conto chiuso alle\s*22:51/.test(det) && /Tempo al tavolo\s*1 h 09 min/.test(det), "...gli orari e il tempo al tavolo (21:42 -> 22:51 = 1 h 09 min)");
  ok(/Numero interno ZMenu\s*100/.test(det), "...il numero interno");
  ok(!/Quello che non sta sulla carta/.test(det) && /Dettagli dello scontrino/.test(txt($(".sc-det h3"))), "sotto il titolo «Dettagli dello scontrino» non c'e' la frase «Quello che non sta sulla carta»");
  ok(/differenza/.test(det) && /1,00 €/.test(det), "la quadratura lo dice quando non torna: la somma delle righe e' 57,00 € contro 56,00 € di cassa");
  ok(!!$(".sc-det .sc-qd") && /Somma delle righe meno gli sconti: 57,00 € · totale della cassa: 56,00 €/.test(txt($(".sc-det .sc-qd"))) && !$(".sc-det .sc-ok"), "...e SOLO in quel caso compare la riga con le due somme a confronto (e non la V verde)");

  /* il conto diviso: quote e altre parti */
  $("#sc-lista tr[data-sc-sel='101']").click();
  await attendi(250);
  const c2 = txt($(".sc-carta"));
  ok(/conto diviso · parte 1 di 3/.test(c2), "il conto diviso dice che parte e'");
  ok(/1\/3/.test(c2) && /1\/2/.test(c2), "le quote si leggono «1/3» e «1/2», non 0,334");
  ok($$(".sc-altre button").length === 2 && /parte 2/.test(txt($(".sc-altre"))) && /Il conto intero vale 57,00 €/.test(txt($(".sc-altre"))), "i dettagli rimandano alle altre due parti e dicono quanto vale il conto intero (57,00 €)");
  const okV = $(".sc-det .sc-ok");
  ok(!!okV && txt(okV) === "✓" && !/✓ quadra|differenza/.test(txt($(".sc-det"))), "quando torna, la quadratura e' solo la V verde (✓), senza la parola «quadra»");
  ok(okV && /Quadra/.test(okV.getAttribute("aria-label")), "...ma chi usa un lettore di schermo la sente («Quadra: …»)");
  ok(!$(".sc-det .sc-qd") && !/Somma delle righe/.test(txt($(".sc-det"))), "quando torna, la riga con le due somme non c'e'");
  $(".sc-altre button").click();
  await attendi(250);
  ok(/parte 2 di 3/.test(txt($(".sc-carta"))), "si passa a un'altra parte dal pulsante");

  /* quantita' */
  const Q = w.MEDUZA_SCONTRINI._quantita;
  ok(Q(0.334) === "1/3" && Q(0.333) === "1/3" && Q(0.5) === "1/2" && Q(0.25) === "1/4" && Q(0.2) === "1/5" && Q(0.167) === "1/6" && Q(0.143) === "1/7" && Q(0.059) === "1/17" && Q(0.1) === "1/10", "le quote dei conti divisi (valori veri): 0,334 e 0,333 sono 1/3, 0,167 e 1/6, 0,143 e 1/7, 0,059 e 1/17");
  ok(Q(2) === "2" && Q(0.8) === "0,8" && Q(1.6) === "1,6" && Q(1.165) === "1,17" && Q(0.75) === "0,75", "le altre quantita' restano numeri: 0,8 non e' «4/5», 1,6 non e' «1,60», 0,75 non e' «3/4»");

  /* filtri */
  const q = $("#sc-q");
  q.value = "diavola"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  await attendi(80);
  ok($$("#sc-lista tbody tr").length === 1 && /22:51/.test(txt($("#sc-lista tbody"))), "la ricerca per piatto («diavola») trova lo scontrino che lo ha");
  q.value = "s02"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  await attendi(80);
  ok($$("#sc-lista tbody tr").length === 3, "...per tavolo («S02») trova le tre parti del conto diviso");
  $("[data-sc='azzera']").click();
  await attendi(80);
  ok($$("#sc-lista tbody tr").length === 8 && q.value === "", "«Togli i filtri» li azzera");
  const fs_ = $("#sc-servizio");
  fs_.value = "1"; fs_.dispatchEvent(new w.Event("change", { bubbles: true }));
  await attendi(80);
  ok($$("#sc-lista tbody tr").length === 1 && /Bar/.test(txt($("#sc-lista tbody"))), "il filtro per servizio («Bar») lascia lo scontrino del bar");
  ok(/1 di 8/.test(txt($("#sc-kpi"))) && /1 di 8 scontrino/.test(txt($("#sc-lista"))), "...e dice quanti su quanti");
  $("[data-sc='azzera']").click();
  await attendi(80);

  /* ordine dalle intestazioni */
  $("[data-sc-ord='tot']").click();
  await attendi(80);
  const tot1 = $$("#sc-lista tbody tr").map(r => txt(r.querySelector("td[data-lab='Totale']")));
  ok(tot1[0] === "56,00 €" && tot1[tot1.length - 1] === "7,50 €", "cliccando «Totale» l'elenco va dal piu' alto al piu' basso (" + tot1.join(" | ") + ")");

  /* frecce */
  $("#sc-lista tr[data-sc-sel='100']").click();
  await attendi(250);
  ok(/di 8/.test(txt($(".sc-nav"))), "sopra lo scontrino «n di 8», con le frecce per scorrere");

  /* uno scontrino senza righe lo dice */
  $("#sc-lista tr[data-sc-sel='200']").click();
  await attendi(250);
  ok(/nessuna riga/.test(txt($(".sc-carta"))), "uno scontrino senza righe lo dice, non resta vuoto");

  /* un server che risponde «ok» ma senza lo scontrino non manda la pagina in un ciclo: si vede l'errore, con «Riprova» */
  const X2 = await carico(costruisci({ cassa: true }, (url, w2) => (/id=/.test(url) ? { ok: true } : risposta(url, w2))));
  X2.w.document.querySelector("#nav button[data-t='scontrini']").click();
  await attendi(400);
  const R2 = X2.w.document.querySelector("#sc-lato");
  ok(/non si è caricato/.test(R2.textContent) && !!R2.querySelector("[data-sc-forza]") && !X2.errori.length, "una risposta senza lo scontrino mostra l'errore con «Riprova» (non resta a girare)");
  X2.w.close();

  /* uscendo dalla sezione la barra torna com'era; rientrando riparte da 15 */
  /* ---- STATS: la finestra */
  $("#sc-root [data-st='apri']").click();
  await attendi(250);
  const ov = () => D.querySelector("#st-ov");
  ok(!!ov() && /Stats/.test(txt(ov().querySelector("h3"))), "Stats: il tasto apre la finestra");
  ok(D.documentElement.classList.contains("mdz-scheda") && !!D.getElementById("mdz-barra"), "Stats: la barra del periodo resta sopra la finestra (classe mdz-scheda)");
  ok(/dal \d\d\/\d\d\/\d{4} al/.test(txt(ov().querySelector(".st-top"))), "Stats: la finestra dice il periodo che sta guardando");
  ok(richieste.some(u => /stats=1/.test(u) && /da=/.test(u)), "Stats: chiede le statistiche del periodo della barra");
  ok(ov().querySelectorAll(".st-k").length === 6, "Stats: la panoramica ha i sei numeri d'insieme");
  const sezBtn = k => ov().querySelector("[data-st-sez='" + k + "']");
  sezBtn("portate").click(); await attendi(60);
  const nomiCol = () => [...ov().querySelectorAll("#st-tp tbody tr")].map(r => r.cells[0].textContent);
  ok(/Portata/.test(txt(ov().querySelector("#st-tp thead"))) && !/Piatto/.test(txt(ov().querySelector("#st-tp thead"))), "Stats: la colonna si chiama «Portata», non «Piatto»");
  ok(nomiCol().some(n => /acqua naturale/i.test(n)), "Stats: l'acqua c'e' di default");
  const pezzi = () => [...ov().querySelectorAll("#st-tp tbody tr")].map(r => parseFloat(r.cells[2].textContent.replace(/\./g, "").replace(",", ".")));
  ok(pezzi().every((x, i, a) => !i || a[i - 1] >= x), "Stats: di partenza ordinata per pezzi, dal piu' venduto");
  ov().querySelector("[data-st-ord='portate|n']").click(); await attendi(60);
  ok(nomiCol().every((x, i, a) => !i || a[i - 1].localeCompare(x, "it") <= 0), "Stats: clic su «Portata» = ordine alfabetico");
  ov().querySelector("[data-st-ord='portate|n']").click(); await attendi(60);
  ok(nomiCol().every((x, i, a) => !i || a[i - 1].localeCompare(x, "it") >= 0), "...e un secondo clic lo inverte");
  ok(ov().querySelector("th[aria-sort='descending']") !== null, "...la colonna ordinata lo dice (aria-sort)");
  sezBtn("gruppi").click(); await attendi(60);
  ov().querySelector("[data-st-ord='gruppi|medio']").click(); await attendi(60);
  const medi = [...ov().querySelectorAll(".st-t tbody tr")].map(r => parseFloat(r.cells[2].textContent.replace(/\./g, "").replace(",", ".")));
  ok(medi.length > 1 && medi.every((x, i, a) => !i || a[i - 1] >= x), "Stats: anche «Chi prende cosa» si ordina dalle colonne");
  sezBtn("insieme").click(); await attendi(60);
  ok(!!ov().querySelector("#st-cop-c table") && ov().querySelectorAll("#st-cop-c tbody tr").length >= 2, "Stats: gli abbinamenti si aprono con la loro tabella");
  /* ---- Stats: i pulsanti si accendono e la finestra si aggiorna a pezzi, senza rifarsi */
  const guscio = ov().querySelector(".st-pan");
  ok(!ov().querySelector("[data-st-cop='legate']") && !/Più legate/.test(txt(ov().querySelector(".st-corpo")).replace(/.*«più legate».*/i, "")), "Stats: il pulsante «Più legate» non c'e' piu'");
  const freq = ov().querySelector("#st-freq");
  ok(!!freq && /Più frequenti/.test(txt(freq)) && freq.classList.contains("on") && freq.getAttribute("aria-pressed") === "true", "Stats: resta «Più frequenti», acceso di partenza (la tabella parte ordinata per frequenza)");
  const info = ov().querySelector("[data-st='info']"), box = ov().querySelector("#st-info");
  ok(!!info && /^i$/.test(txt(info)) && box.hidden && info.getAttribute("aria-expanded") === "false", "Stats: c'e' la i di info, e la spiegazione e' chiusa");
  info.click();
  ok(!box.hidden && info.classList.contains("on") && info.getAttribute("aria-expanded") === "true" && /più frequenti/i.test(txt(box)) && /più legate/i.test(txt(box)) && /Quanto più del caso/.test(txt(box)), "Stats: la i apre la spiegazione, che chiarisce frequenti e legate e rimanda alla colonna");
  ok(ov().querySelector("#st-info") === box && ov().querySelector("[data-st='info']") === info, "...sul posto, senza rifare la finestra");
  info.click();
  ok(box.hidden && !info.classList.contains("on"), "...e un secondo clic la richiude");
  ov().querySelector("[data-st-ord='coppie|lift']").click(); await attendi(60);
  ok(!ov().querySelector("#st-freq").classList.contains("on"), "Stats: ordinando per «Quanto più del caso» (la lettura «più legate») «Più frequenti» si spegne");
  ov().querySelector("#st-freq").click();
  ok(ov().querySelector("#st-freq").classList.contains("on") && ov().querySelector("th[aria-sort='descending'] .st-th").dataset.stOrd === "coppie|q", "...e cliccandolo si torna all'ordine per frequenza, acceso");
  sezBtn("gruppi").click(); await attendi(60);
  const gr = ov().querySelector("[data-st-grp='fascia']"), gruppiTab = ov().querySelector("#st-grp-c");
  gr.click();
  ok(gr.classList.contains("on") && !ov().querySelector("[data-st-grp='tav']").classList.contains("on") && ov().querySelector("#st-grp-c") === gruppiTab, "Stats: anche le divisioni di «Chi prende cosa» si accendono sul posto, cambiando solo il loro contenuto");
  ok(sezBtn("gruppi").classList.contains("on") && !sezBtn("insieme").classList.contains("on"), "Stats: la scheda attiva e' colorata");
  sezBtn("insieme").click(); await attendi(60);
  const acq = ov().querySelector("[data-st='acqua']");
  ok(!!acq && /Escludi acqua/.test(txt(acq)) && acq.getAttribute("aria-pressed") === "false", "Stats: il tasto «Escludi acqua» e' sempre in vista");
  const testataTutto = txt(ov().querySelector("#st-sub"));
  acq.click();
  ok(acq.classList.contains("on") && acq.getAttribute("aria-pressed") === "true" && /Acqua esclusa/.test(txt(acq)), "Stats: «Escludi acqua» si accende subito, prima ancora che arrivino i numeri");
  ok(ov().querySelector(".st-pan") === guscio && ov().querySelector("#st-acq") === acq, "...la finestra non si rifa': e' lo stesso pannello e lo stesso pulsante");
  ok(ov().querySelector(".st-corpo").classList.contains("st-carica") && txt(ov().querySelector("#st-vista")).length > 40 && !ov().querySelector(".spinner"), "...e mentre arrivano i numeri nuovi restano in vista quelli di prima (sbiaditi), senza lo spinner");
  await attendi(250);
  ok(!ov().querySelector(".st-corpo").classList.contains("st-carica"), "...poi subentrano i nuovi");
  acq.click(); await attendi(250);
  ok(!acq.classList.contains("on") && acq.getAttribute("aria-pressed") === "false" && /Escludi acqua/.test(txt(acq)), "Stats: un secondo clic spegne il pulsante e rimette l'acqua");
  acq.click(); await attendi(250);
  ok(richieste.some(u => /senza=acqua/.test(u)), "Stats: «Escludi acqua» lo chiede al server");
  ok(!/acqua naturale/i.test(txt(ov().querySelector(".st-corpo").querySelector("table") || ov().querySelector(".st-corpo"))) || /Acqua esclusa da/.test(txt(ov())), "Stats: con l'acqua esclusa il tasto resta in vista e dice cosa e' stato tolto");
  const tab = [...ov().querySelectorAll(".st-t tbody td:first-child")].map(x => x.textContent);
  ok(!tab.some(n => /acqua/i.test(n)), "Stats: l'acqua non e' piu' negli abbinamenti");
  ok(/Acqua esclusa/.test(txt(ov().querySelector("[data-st='acqua']"))) && ov().querySelector("[data-st='acqua']").getAttribute("aria-pressed") === "true", "...e il tasto mostra che e' attivo");
  const sub2 = txt(ov().querySelector("#st-sub"));
  ok(/incasso/.test(sub2) && sub2 !== testataTutto && !/aggiorno/.test(sub2), "Stats: con l'acqua esclusa la testata («N conti (M scontrini) · incasso …») si aggiorna: era «" + testataTutto + "», ora «" + sub2 + "»");
  ok(/Tolti anche i .* d’acqua dall’incasso/.test(txt(ov().querySelector(".note"))), "...e la nota dice quanta acqua e' stata tolta dall'incasso");
  sezBtn("portate").click(); await attendi(60);
  ok(!nomiCol().some(n => /acqua/i.test(n)), "...e nemmeno nelle portate");
  ok(/Acqua esclusa da portate/.test(txt(ov())) && /ACQUA NATURALE/i.test(txt(ov().querySelector(".note"))), "...con una nota che dice quale acqua e quanta e' stata tolta");
  /* cambiare periodo dalla barra con la finestra aperta: i numeri si rileggono */
  const prima = richieste.filter(u => /stats=1/.test(u)).length;
  D.querySelector("#per button[data-k='15']").click(); await attendi(300);
  ok(!!ov() && richieste.filter(u => /stats=1/.test(u)).length > prima, "Stats: cambiando periodo dalla barra con la finestra aperta, le statistiche si rileggono");
  w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await attendi(60);
  ok(!ov() && !D.documentElement.classList.contains("mdz-scheda"), "Stats: Esc chiude la finestra e la pagina torna libera");

  $("#nav button[data-t='cockpit']").click();
  await attendi(250);
  ok($("#per button.on") && $("#per button.on").dataset.k === "365" && w.MEDUZA.range(0).to === fatture, "uscendo dalla sezione la barra torna al periodo di prima (12 mesi) e alla fine di prima: le altre schermate non cambiano");
  $("#nav button[data-t='scontrini']").click();
  await attendi(250);
  ok($("#per button.on") && $("#per button.on").dataset.k === "15", "...e rientrando riparte da 15 giorni");
  ok(w.MEDUZA.range(0).to === fine && /15 giorni/.test(txt($("#per button.on"))), "(rientrando la barra finisce di nuovo sull'ultimo giorno di cassa e riparte da 15 giorni)");
  /* (Fatture ha di proposito il calendario oltre l'ultima fattura, per le scadenze: l'uscita si verifica verso un'altra schermata) */
  $("#nav button[data-t='cockpit']").click();
  await attendi(250);
  ok(w.MEDUZA.range(0).to === fatture && w.MEDUZA.LIMITI.a === fatture && w.MEDUZA.ancora().getTime() === w.MEDUZA.dparse(fatture).getTime(), "uscendo, tutto il resto torna alle fatture: la fine dei periodi e il limite del calendario sono l'ultima fattura (" + fatture + ")");
  ok(D.querySelector("#d-a").max === fatture, "...e il calendario in alto non offre piu' giorni oltre l'ultima fattura");
  ok(!errori.length, "nessun errore JavaScript (" + errori.slice(0, 2).join(" | ") + ")");
  w.close();
}

(async () => {
  try { await provaApi(); } catch (e) { ok(false, "parte 1 interrotta: " + (e && e.stack || e)); }
  try { await provaPagina(); } catch (e) { ok(false, "parte 2 interrotta: " + (e && e.stack || e)); }
  console.log("\n" + (n - ko) + "/" + n + " verifiche superate" + (ko ? ", " + ko + " FALLITE" : ""));
  process.exit(ko ? 1 : 0);
})();
