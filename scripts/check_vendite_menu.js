/* Controllo del listino e della rotta con ZMenu sintetico, senza database. */
"use strict";
const assert = require("node:assert/strict");
const menu = require("../config/menu_meduza.json");
const { aggregaMenu, chiaveCassa } = require("../api/_lib/vendite_menu.js");
const { aggregaCentri } = require("../api/_lib/vendite_centri.js");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js");
const vendite = require("../api/_rotte/vendite.js");

const voci = menu.sezioni.flatMap(s => s.voci);
assert.equal(menu.sezioni.length, 28);
assert.equal(new Set(voci.map(v => v[0])).size, 208);
assert.equal(voci.flatMap(v => v[2]).length, 210);
assert.equal(voci.filter(v => v[2][0][1] === "/etto").length, 10);
assert.equal(new Set(voci.filter(v => v[1].startsWith("Il Pumo")).map(v => v[3])).size, 2);
assert.deepEqual(voci.find(v => v[0] === "d0203")[2], [[2600, "1 tagliere"], [1500, "½ tagliere"]]);
assert.deepEqual(voci.find(v => v[0] === "d0204")[2], [[3600, "1 tagliere"], [2000, "½ tagliere"]]);
assert.deepEqual(menu.supplementi, [["Coperto", 250], ["Aggiunte", 150], ["Impasto senza glutine", 400]]);

const articoli = new Map([
  ["1", { d: " Pizza MARGHERITA " }], ["2", { d: "Spaghetti all'Assassina" }],
  ["3", { d: "TOMAHAWK DI IRISH ANGUS" }], ["4", { d: "PIATTO VECCHIO" }],
  ["5", { d: "COPERTI" }], ["6", { d: "+ SALSA" }], ["7", { d: "Acqua naturale" }],
  ["8", { d: "IBERICO", breve: "1/2 Tagliere Iberico" }], ["9", { d: "Pork", breve: "Pulled Pork" }],
  ["10", { d: "Impasto senza glutine" }],
]);
const righe = [
  { aid: "1", inc: "7.50" }, { aid: "2", inc: 13 }, { aid: "3", inc: 48 },
  { aid: "4", inc: 4 }, { aid: "5", inc: 5 }, { aid: "6", padre: "1", variante: true, inc: 2 },
  { aid: "7", inc: 3 }, { aid: "1", inc: -1.50 }, { aid: "8", inc: 18 },
  { aid: "9", inc: 9 }, { aid: "6", padre: "4", variante: true, inc: 1 },
  { aid: "1", variante: true, inc: 0.5 }, { aid: "10", variante: true, inc: 4 }, { aid: "99", inc: 0.25 },
];
const totale = 113.25;
const test = aggregaMenu("meduza", righe, articoli, totale);
const perCentro = aggregaCentri("meduza", test, totale);
assert.deepEqual(perCentro.centri.slice(0, 6).map(c => [c.nome, c.inc]), [
  ["Cucina", 31], ["Braceria", 48], ["Pizzeria", 8], ["Bar / Drink", 0], ["Sala", 5], ["Ricavi comuni", 4],
]);
assert.deepEqual(perCentro.centri.find(c => c.id === "sala").categorie, [{ nome: "Coperto", inc: 5 }]);
assert.equal(perCentro.nonAttribuiti, 17.75);
assert.equal(perCentro.quadratura, -0.5);
assert.equal(perCentro.totale, 113.25);
assert.equal(perCentro.attribuiti, 96);
const gruppiListino = new Set(menu.sezioni.map(s => s.gruppo));
assert.deepEqual(new Set(perCentro.centri.flatMap(c => c.categorie.map(x => x.nome)).filter(n => gruppiListino.has(n))), gruppiListino);
assert.ok(perCentro.centri.at(-1).categorie.every(x => !gruppiListino.has(x.nome)), "tutte le categorie del menù hanno un centro");
assert.equal(aggregaCentri("tuka", test, totale), null);
assert.equal(aggregaCentri("meduza", { gruppi: [{ nome: "Categoria nuova", inc: -0.15 }] }, -0.2).quadratura, -0.05);
const gruppo = n => test.gruppi.find(g => g.nome === n);
assert.equal(aggregaMenu("tuka", righe, articoli, totale), null);
assert.equal(test.gruppi.reduce((s, g) => s + Math.round(g.inc * 100), 0) / 100, totale);
assert.equal(gruppo("Primi").inc, 13);
assert.equal(gruppo("Carni").inc, 48);
assert.deepEqual(gruppo("Carni").voci.find(v => v.nome.startsWith("Tomahawk")).prezzi, [[900, "/etto"]]);
assert.equal(gruppo("Pizze").inc, 8, "sconti/rimborsi e varianti collegate restano nella categoria della pizza");
assert.equal(gruppo("Pizze").voci.find(v => v.nome === "Margherita").inc, 8);
assert.equal(gruppo("Dolci").inc, 0);
assert.equal(gruppo("Dolci").voci[0].inc, null);
assert.equal(gruppo("Taglieri").inc, 18);
assert.equal(gruppo("Coperto").inc, 5);
assert.equal(gruppo("Supplementi").inc, 4);
assert.equal(gruppo("Non abbinate al menù").inc, 17.75, "acqua non pubblicata, nomi discordanti e varianti orfane non vengono assegnati per ipotesi");
assert.equal(gruppo("Differenza di quadratura").inc, -0.50);
const omonimo = aggregaMenu("meduza", [{ aid: "11", inc: 20 }], new Map([["11", { d: "DOMODO - CANTINE SAN MARZANO" }]]), 20);
assert.equal(omonimo.gruppi.find(g => g.nome === "Vini").inc, 20);
const vini = omonimo.gruppi.find(g => g.nome === "Vini").voci;
assert.ok(vini.filter(v => v.prezzi).every(v => v.inc == null));
assert.equal(vini.find(v => !v.prezzi).inc, 20, "l'omonimia resta visibile come riga di cassa senza scegliere un formato");

const lex = aggregaMenu("meduza", [{ aid: "21", inc: 10 }, { aid: "22", variante: true, inc: 0 }, { aid: "23", inc: 7 }, { aid: "24", inc: 8 }, { aid: "25", variante: true, inc: 1 }, { aid: "7", inc: 3 }, { aid: "8", inc: 18 }],
  new Map([["21", { d: "PUGLIESE" }], ["22", { d: "+CAPPERI" }], ["24", { d: "NORCIA" }], ["25", { d: "+ NORCIA" }], ["23", { d: "NOME MAI VISTO" }], ["7", { d: "Acqua naturale" }], ["8", { d: "IBERICO", breve: "1/2 Tagliere Iberico" }]]), 47);
const gl = n => lex.gruppi.find(g => g.nome === n);
assert.equal(gl("Pizze").inc, 18, "lessico: NORCIA pizza, distinta da + NORCIA");
assert.equal(gl("Supplementi").inc, 1);
assert.equal(gl("Pizze").inc, 18, "lessico: nome di pizza non nel listino");
assert.equal(gl("Non abbinate al menù").inc, 10, "voci ignote restano fuori; l'acqua non e' nel lessico di prova");
assert.equal(gl("Taglieri").inc, 18, "il listino ha la precedenza e non cambia");


// D-348: scelta manuale (vince su listino e lessico) e flag per l'interfaccia.
const man = aggregaMenu("meduza", [{ aid: "21", inc: 10 }, { aid: "23", inc: 7 }],
  new Map([["21", { d: "PUGLIESE" }], ["23", { d: "NOME MAI VISTO" }]]), 17, [], new Map([[chiaveCassa("NOME MAI VISTO"), "Dolci"], [chiaveCassa("PUGLIESE"), "Antipasti"]]), true);
const gm = n => man.gruppi.find(g => g.nome === n);
assert.equal(gm("Dolci").inc, 7, "la scelta manuale assegna una voce ignota");
assert.equal(gm("Antipasti").inc, 10, "la scelta manuale vince sul lessico");
assert.equal(gm("Pizze").inc, 0);
assert.ok(man.modificabile && man.scelta.includes("Supplementi") && !man.scelta.includes("Coperto"));
assert.ok(gm("Dolci").voci.find(v => v.spostabile && v.manuale), "la voce spostata resta ripristinabile");
// Una +X spostata a mano resta nella categoria scelta, anche se il suo piatto non e' riconosciuto o e' orfana (segnalato da Walter, 10/12).
const varMan = aggregaMenu("meduza", [{ aid: "4", inc: 4 }, { aid: "6", padre: "4", variante: true, inc: 1 }, { aid: "22", variante: true, inc: 2 }],
  new Map([["4", { d: "PIATTO VECCHIO" }], ["6", { d: "+ SALSA" }], ["22", { d: "+CAPPERI" }]]), 7, [],
  new Map([[chiaveCassa("+ SALSA"), "Pizze"], [chiaveCassa("+CAPPERI"), "Dolci"]]), true);
const gv = n => varMan.gruppi.find(g => g.nome === n);
assert.equal(gv("Pizze").inc, 1, "variante con piatto non riconosciuto: segue la sua scelta");
assert.equal(gv("Dolci").inc, 2, "variante orfana spostata fuori da Supplementi");
assert.equal(gv("Non abbinate al menù").inc, 4, "restano fuori solo le righe non spostate");
assert.ok(!gv("Non abbinate al menù").voci.some(v => v.manuale));
const senza = aggregaMenu("meduza", [{ aid: "23", inc: 7 }], new Map([["23", { d: "NOME MAI VISTO" }]]), 7);
assert.equal(senza.modificabile, undefined, "solo il livello 1 vede lo spostamento");
assert.ok(senza.gruppi.find(g => g.nome === "Non abbinate al menù").voci[0].spostabile);

const lotto = "2026-12-08", dopo = "2026-12-09";
const docsCop = [{ lotto, id: 1, cop: 4, parti: 1 }, { lotto: dopo, id: 1, cop: 2, parti: 1 },
  { lotto, id: 3, cop: 8, parti: 2 }, { lotto, id: 4, cop: 0, parti: 1 }];
const menuCop = aggregaMenu("meduza", [
  { lotto, tid: "1", aid: "1", inc: 14 }, { lotto, tid: "1", aid: "6", padre: "1", variante: true, inc: 1 },
  { lotto, tid: "1", aid: "3", inc: 25 }, { lotto: dopo, tid: "1", aid: "3", inc: 30 },
  { lotto, tid: "3", aid: "1", inc: 7 }, { lotto, tid: "4", aid: "2", inc: 13 },
], articoli, 90, docsCop);
const gCop = n => menuCop.gruppi.find(x => x.nome === n);
assert.equal(gCop("Pizze").coperti, 12, "una volta per documento nella categoria, anche se il conto è diviso");
assert.equal(gCop("Pizze").inc, 22, "il conto diviso continua a contare nel fatturato");
assert.equal(gCop("Pizze").voci.find(v => v.nome === "Margherita").coperti, 12, "la variante non raddoppia i coperti della portata");
assert.equal(gCop("Pizze").voci.find(v => v.nome === "Margherita").inc, 22);
assert.equal(gCop("Pizze").voci.find(v => v.nome === "Bufalina").inc, null);
assert.equal(gCop("Carni").coperti, 6, "stesso documento con categorie sovrapposte; stesso id su due lotti distinti");
assert.equal(gCop("Carni").voci.find(v => v.nome.startsWith("Tomahawk")).coperti, 6);
assert.equal(gCop("Primi").coperti, null, "categoria presente ma coperti non rilevati");
assert.equal(gCop("Dolci").coperti, 0, "categoria assente con coperti disponibili nel periodo");

async function provaRotta() {
  const { config, accesso } = A, { pool, poolZmenu } = DB;
  const giorno = "2026-12-08", dopoMezzanotte = "2026-12-09";
  let locale = "meduza", consenti = false, tabellaManuali = false, livello = 1, query = 0, queryMenu = 0, soloCentri = false;
  const doc = (id, lotto, total_amount, trans_num = 9, guests_num = 8) => ({ lotto, g: giorno, dati: { id, trans_num, total_amount, guests_num,
    bookkeeping_date: lotto, trans_date: lotto + (lotto === giorno ? "T19:30:00" : "T03:00:00") } });
  const fascia = sql => {
    assert.doesNotMatch(sql, /bookkeeping_date/);
    assert.match(sql, />= '19:30' THEN lotto/);
    assert.match(sql, /< '03:00' OR substring\(dati->>'trans_date' from 12\) ~ '\^03:00\(:00\(\[\.\]0\+\)\?\)\?\$' THEN to_char\(lotto::date - 1/);
  };
  async function interroga(sql, p) {
    query++;
    assert.equal(p[0], locale);
    if (soloCentri) assert.doesNotMatch(sql, /trans_tables|GROUP BY 1|tabella = \$2/);
    if (sql.includes("FROM tenant")) return { rows: [{ nome: "Locale prova" }] };
    if (sql.includes("FROM cassa_voce_gruppo")) { if (!tabellaManuali) throw Object.assign(new Error("relation \"cassa_voce_gruppo\" does not exist"), { code: "42P01" }); return { rows: [{ chiave: chiaveCassa("PIATTO VECCHIO"), gruppo: "Dolci" }] }; }
    if (sql.includes("tabella = $2")) return { rows: [] };
    if (sql.includes("GROUP BY 1")) return { rows: [] };
    if (sql.includes("FROM t WHERE")) {
      assert.deepEqual(p.slice(1), [giorno, dopoMezzanotte, giorno, giorno]);
      if (locale === "meduza") fascia(sql);
      else assert.match(sql, /bookkeeping_date/);
      return { rows: [doc(2, dopoMezzanotte, 53.25), doc(1, giorno, 60), doc(3, giorno, 0, 10, 2)] };
    }
    if (sql.includes("'transactions'") && sql.includes("chiave = $3")) {
      fascia(sql);
      assert.equal(p[1], dopoMezzanotte);
      const t = doc(Number(p[2]), dopoMezzanotte, 53.25);
      if (p[2] === "4") { t.g = null; t.dati.trans_date = dopoMezzanotte + "T03:00:01"; }
      return { rows: [t] };
    }
    if (sql.includes("'articles'")) return { rows: [...articoli].map(([chiave, a]) => ({ chiave, ...a })) };
    if (sql.includes("'trans_articles'") && sql.includes("ORDER BY chiave")) return { rows: [] };
    if (sql.includes("'trans_tables'")) return { rows: [] };
    if (sql.startsWith("SELECT min(g)")) {
      if (locale === "meduza") fascia(sql);
      return { rows: [{ primo: giorno, ultimo: giorno }] };
    }
    if (sql.startsWith("WITH selezione")) {
      queryMenu++;
      assert.equal(locale, "meduza");
      assert.deepEqual(p.slice(1), [[dopoMezzanotte, giorno, giorno], ["2", "1", "3"], [dopoMezzanotte, giorno]]);
      assert.match(sql, /s\.lotto = z\.lotto AND s\.tid = z\.dati->>'transaction_id'/);
      assert.match(sql, /pa\.lotto = r\.lotto AND pa\.tid = r\.tid AND pa\.h = r\.o/);
      assert.match(sql, /GROUP BY r\.lotto, r\.tid, r\.aid/);
      return { rows: [...righe.map(r => ({ ...r, lotto: dopoMezzanotte, tid: "2" })), { lotto: giorno, tid: "3", aid: "2", inc: 0 }] };
    }
    if (sql.includes("AS v")) return { rows: [] }; // Analisi avanzate, che resta indipendente.
    assert.fail(sql);
  }
  try {
    A.config = () => ({});
    A.accesso = async (_req, _cfg, permesso) => {
      assert.equal(permesso, "cassa");
      return consenti ? { sess: { locale, livello, utente: "walter" } } : { codice: 403, errore: "Non consentito" };
    };
    DB.pool = DB.poolZmenu = () => ({ query: interroga });
    const leggi = async (extra = "") => {
      const res = { setHeader() {}, end(corpo) { this.corpo = JSON.parse(corpo); } };
      soloCentri = extra.includes("centri_ricavo");
      try { await vendite({ method: "GET", url: `/api/vendite?tenant=meduza&da=${giorno}&a=${giorno}${extra}`, headers: {} }, res); }
      finally { soloCentri = false; }
      return res;
    };
    assert.equal((await leggi()).statusCode, 403);
    assert.equal((await leggi("&centri_ricavo=1")).statusCode, 403);
    assert.equal(query, 0);
    consenti = true;
    const r = await leggi();
    assert.equal(r.statusCode, 200);
    assert.equal(r.corpo.dashboard.conti, 2);
    assert.equal(r.corpo.dashboard.incasso, totale);
    assert.equal(r.corpo.dashboard.kpi.coperti, 18);
    assert.equal(r.corpo.dashboard.kpi.medio, 6.29);
    assert.equal(r.corpo.dashboard.andamento.punti[0].coperti, 18);
    assert.equal(r.corpo.scontrini[0].g, giorno, "l'ora notturna prevale sulla data contabile");
    assert.equal((await leggi("&limiti=1")).corpo.ultimo, giorno);
    const det = await leggi("&id=2&lotto=" + dopoMezzanotte);
    assert.equal(det.corpo.scontrino.g, giorno);
    assert.equal(det.corpo.scontrino.lotto, dopoMezzanotte, "il lotto originale serve a trovare le righe");
    assert.equal((await leggi("&id=4&lotto=" + dopoMezzanotte)).statusCode, 404);
    assert.equal(r.corpo.dashboard.menu.gruppi.find(g => g.nome === "Primi").coperti, 10);
    assert.equal(r.corpo.dashboard.menu.gruppi.find(g => g.nome === "Pizze").coperti, 8);
    assert.deepEqual(r.corpo.dashboard.menu.gruppi.map(g => [g.nome, g.inc]), test.gruppi.map(g => [g.nome, g.inc]));
    assert.equal(r.corpo.dashboard.menu.modificabile, true, "il livello 1 puo' spostare le voci");
    tabellaManuali = true;
    const m2 = await leggi();
    assert.equal(m2.statusCode, 200);
    assert.equal(m2.corpo.dashboard.menu.gruppi.find(g => g.nome === "Dolci").inc, 5, "PIATTO VECCHIO (4) e la sua variante (1) spostati a mano in Dolci");
    const centri = await leggi("&centri_ricavo=1");
    assert.equal(centri.statusCode, 200);
    assert.equal(centri.corpo.documenti, 3, "conti e parti fiscalizzate usano la stessa selezione del Registro");
    assert.deepEqual(centri.corpo.ricavi, aggregaCentri("meduza", m2.corpo.dashboard.menu, m2.corpo.dashboard.incasso));
    for (const k of ["scontrini", "nomi", "dashboard"]) assert.equal(centri.corpo[k], undefined);
    livello = 2;
    assert.equal((await leggi()).corpo.dashboard.menu.modificabile, undefined, "il livello 2 non vede lo spostamento");
    livello = 1; tabellaManuali = false;
    assert.equal((await leggi("&stats=1")).statusCode, 200);
    locale = "tuka";
    const t = await leggi();
    assert.equal(t.statusCode, 200);
    assert.equal(t.corpo.dashboard.menu, undefined);
    assert.equal(t.corpo.dashboard.kpi.coperti, 2, "Tuka mantiene il criterio precedente");
    const q = query;
    assert.equal((await leggi("&centri_ricavo=1")).statusCode, 404);
    assert.equal(query, q, "il parametro tenant non sblocca la lettura per Tuka");
    assert.equal(queryMenu, 4, "una lettura del listino per ogni dashboard/centri del locale con menu, nessuna per Tuka");
  } finally { Object.assign(A, { config, accesso }); Object.assign(DB, { pool, poolZmenu }); }
}
provaRotta().then(() => console.log("MENU CASSA OK — listino, importi, quadratura, tenant e permessi")).catch(e => { console.error(e); process.exitCode = 1; });