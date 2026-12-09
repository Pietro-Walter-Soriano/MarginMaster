/* Confronto prezzi: dati sintetici, rotta reale con DB simulato e vista in JSDOM. */
"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { gzipSync } = require("node:zlib");
const { JSDOM } = require("jsdom");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js");
const P = require("../api/_lib/permessi.js");
const { confronta } = require("../api/_lib/confronto_locali.js");
const handler = require("../api/_rotte/confronto_locali.js");
const fattura = require("../api/_rotte/fattura.js");
const riga = (tenant_id, descrizione, unita, qty, totale, extra = {}) => ({ tenant_id, descrizione, unita, qty, totale, ...extra });
const coppia = (nome, tu = {}, me = {}) => [riga("tuka", nome, "PZ", 1, 4, tu), riga("meduza", nome, "PZ", 1, 5, me)];
const classeCaffe = { categoria: "Dispensa", sottocategoria: "Caffetteria", gruppo: "Caffè", classe_manuale: true };
const classeLatte = { categoria: "Latticini", sottocategoria: "Latte e panna", gruppo: "Latte", classe_manuale: true };
const righe = [
  riga("tuka", "  Caffè   grani ", "g", 1000, 12, { ...classeCaffe, fornitore: "Torrefazione A", piva: "IT01" }),
  riga("tuka", "CAFFÈ GRANI", "KGM", 3, 24, { ...classeCaffe, fornitore: "Torrefazione B", piva: "IT02" }),
  riga("meduza", "Caffè grani", "KG", 2, 24, { ...classeCaffe, categoria: "Bevande", fornitore: "Torrefazione C", piva: "IT03" }),
  riga("tuka", "Caffè grani", "KG", 500, 0.05),
  riga("terzo", "Caffè grani", "KG", 1, 100),
  riga("meduza", "Caffè grani", "CF", 1, 20),
  riga("tuka", "Solo Tuka", "KG", 1, 20),
  riga("tuka", "Latte intero", "ml", 1000, 3, classeLatte), riga("meduza", "Latte intero", "L", 1, 2, classeLatte),
  riga("tuka", "Acqua", "LT", 2, 2), riga("meduza", "Acqua", "LT", 5, 5),
  ...coppia("Articolo ambiguo", { piva: "IT10", codice_articolo: "A" }, { piva: "IT10", codice_articolo: "B" }),
  ...coppia("Articolo senza unità", { unita: "N/D" }, { unita: "N/D" }),
  ...coppia("Taglia diversa", { descrizione: "Bicchiere 200 ml" }, { descrizione: "Bicchiere 300 ml" }),
  ...coppia("Fornitori distinti", { ...classeCaffe, piva: "IT20", codice_articolo: "A" }, { ...classeCaffe, piva: "IT21", codice_articolo: "B" }),
];
const risultati = confronta(righe);
const dal = "2026-11-01", al = "2026-11-30";
const conDocumenti = righe.map((r, i) => ({ ...r, id_sdi: i < 2 ? "100" : String(100 + i), numero: i < 2 ? "A/1" : "B/2", data: i < 2 ? "2026-11-07" : "2026-11-08" }));
const dettaglio = confronta(conDocumenti, { nome: "CAFFÈ GRANI", unita: "KG" }).articoli[0];
assert.equal(risultati.articoli.length, 3);
assert.equal(risultati.uguali, 1);
assert.equal(risultati.ambigui, 1);
const caffe = risultati.articoli.find(r => r.nome === "CAFFÈ GRANI");
assert.deepEqual([caffe.tuka.qty, caffe.tuka.medio, caffe.meduza.medio, caffe.delta, caffe.conviene], [4, 9, 12, 3, "tuka"]);
assert.ok(Math.abs(caffe.percentuale - 100 / 3) < 1e-9);
assert.deepEqual(caffe.tuka.fornitori, ["Torrefazione A", "Torrefazione B"]);
assert.deepEqual(caffe.tuka.classe, ["Dispensa", "Caffetteria", "Caffè"]);
assert.deepEqual(caffe.meduza.classe, ["Bevande", "Caffetteria", "Caffè"]);
assert.deepEqual([dettaglio.tuka.medio, dettaglio.tuka.minimo, dettaglio.tuka.massimo, dettaglio.tuka.mediana, dettaglio.tuka.ultimo, dettaglio.tuka.spesa], [9, 8, 12, 10, 9, 36]);
assert.equal(dettaglio.tuka.fatture.length, 1, "due righe dello stesso documento fanno un'unica fattura");
assert.equal(dettaglio.tuka.fatture[0].qty, 4);
assert.equal(dettaglio.tuka.fatture[0].medio, 9);
assert.deepEqual(dettaglio.tuka.serie, [{ data: "2026-11-07", qty: 4, medio: 9, spesa: 36 }]);
assert.equal(dettaglio.meduza.fatture.length, 1, "la riga in confezioni non entra nel dettaglio kg");
const polpo = { categoria: "Pesce", sottocategoria: "Molluschi cefalopodi" };
assert.deepEqual(confronta(coppia("Polpo", polpo, { ...polpo, classe_manuale: true, gruppo: null })).articoli.map(r => [r.tuka.classe, r.meduza.classe]),
  [[["Pesce", "Molluschi cefalopodi", "Polpo"], ["Pesce", "Molluschi cefalopodi", ""]]], "gruppo automatico e assenza di gruppo scelta a mano");

async function provaApi() {
  const originali = [A.config, A.accesso, DB.pool];
  let chiamate = 0, sess = null;
  A.config = () => ({});
  A.accesso = async (_req, _cfg, permesso) => {
    assert.equal(permesso, "contabili");
    return sess ? { sess } : { codice: 401, errore: "non autenticato" };
  };
  DB.pool = () => ({ query: async (sql, params) => {
    chiamate++;
    assert.deepEqual(params[0], ["tuka", "meduza"]);
    for (const filtro of ["fattura_esclusa", "riga_esclusa", "prodotto_cestinato", "NOT f.e_nota_credito", "r.classe IN ('merce', 'nonfood')", "LEFT JOIN classe_manuale", "COALESCE(m.sottocategoria, r.sottocategoria)"]) assert.ok(sql.includes(filtro));
    return { rows: /f\.id_sdi, f\.numero/.test(sql) ? conDocumenti.filter(r => r.data >= params[1] && r.data <= params[2]) : righe };
  } });
  const chiama = async (q = "?dal=2026-11-01&al=2026-11-30", method = "GET") => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.data = v && JSON.parse(v); } };
    await handler({ method, url: "/api/confronto_locali" + q, headers: {} }, res);
    return res;
  };
  try {
    const locali = [{ id: "tuka" }, { id: "meduza" }];
    assert.equal((await chiama()).statusCode, 401);
    for (const s of [{ livello: 2, locali, permessi: P.effettivi(2, { confronto_locali: false }) },
      { livello: 3, locali, permessi: P.effettivi(3) }, { livello: 2, locali: [{ id: "meduza" }], permessi: P.effettivi(2) },
      { livello: 1, locali, fonte: "chat", permessi: P.tutti() }]) {
      sess = s;
      assert.equal((await chiama()).statusCode, 403);
      assert.equal((await chiama("?dal=2026-11-01&al=2026-11-30&articolo=CAFF%C3%88+GRANI&unita=KG")).statusCode, 403);
    }
    sess = { livello: 2, locali, fonte: "db", permessi: P.effettivi(2) };
    assert.equal((await chiama("?dal=2026-02-30&al=2026-11-30")).statusCode, 400);
    assert.equal((await chiama("?dal=2026-12-01&al=2026-11-30")).statusCode, 400);
    assert.equal((await chiama("?dal=2026-11-01&al=2026-11-30&articolo=CAFF%C3%88+GRANI")).statusCode, 400);
    assert.equal((await chiama(undefined, "POST")).statusCode, 405);
    assert.equal(chiamate, 0);
    const res = await chiama("?dal=2026-11-01&al=2026-11-30&tenant=terzo");
    assert.equal(res.statusCode, 200);
    assert.match(res.headers["Cache-Control"], /no-store/);
    assert.deepEqual(res.data.articoli, risultati.articoli);
    assert.ok(res.data.articoli.every(a => !a.tuka.fatture && !a.tuka.serie && !Object.hasOwn(a.tuka, "minimo")));
    const singolo = await chiama("?dal=2026-11-01&al=2026-11-30&articolo=CAFF%C3%88+GRANI&unita=KG");
    assert.equal(singolo.statusCode, 200);
    assert.deepEqual(singolo.data, { dal, al, articolo: dettaglio });
    const c = "&articolo=CAFF%C3%88+GRANI&unita=KG";
    const soloTuka = await chiama("?dal=2026-11-07&al=2026-11-07" + c);
    assert.equal(soloTuka.statusCode, 200);
    assert.equal(soloTuka.data.articolo.tuka.medio, 9);
    assert.equal(soloTuka.data.articolo.meduza.medio, null);
    assert.deepEqual(soloTuka.data.articolo.meduza.fatture, []);
    assert.equal(soloTuka.data.articolo.delta, null);
    const nessuno = await chiama("?dal=2026-11-09&al=2026-11-10" + c);
    assert.equal(nessuno.statusCode, 200);
    assert.equal(nessuno.data.articolo, null);
    const stesso = await chiama("?dal=2026-11-01&al=2026-11-30&articolo=ACQUA&unita=LT");
    assert.equal(stesso.statusCode, 200);
    assert.equal(stesso.data.articolo.delta, 0);
    assert.equal(stesso.data.articolo.conviene, null);
    assert.equal((await chiama("?dal=2026-11-01&al=2026-11-30&articolo=Articolo+ambiguo&unita=PZ")).statusCode, 409);
    const head = await chiama(undefined, "HEAD");
    assert.equal(head.statusCode, 200);
    assert.equal(head.data, undefined);
    assert.equal(chiamate, 6);
  } finally { [A.config, A.accesso, DB.pool] = originali; }
}

async function provaDocumento() {
  const originali = [A.config, A.accesso, DB.pool];
  const locali = [{ id: "tuka" }, { id: "meduza" }], permessi = { fatture_tutte: true, contabili: true };
  let sess = { livello: 1, fonte: "db", locale: "meduza", locali, permessi }, lette = [];
  A.config = () => ({}); A.accesso = async () => ({ sess });
  DB.pool = () => ({ query: async (_sql, params) => { lette.push(params); return { rows: [{ xml_gz: gzipSync("<fattura/>") }] }; } });
  const chiama = async (q = "&locale=tuka") => {
    const res = { setHeader() {}, end(v) { this.data = v; } };
    await fattura({ method: "GET", url: "/api/fattura?sdi=100&formato=xml" + q, headers: {} }, res);
    return res;
  };
  try {
    for (const modifica of [{ livello: 2 }, { locali: [{ id: "meduza" }] }, { permessi: { fatture_tutte: true } }, { fonte: "chat" }]) {
      const originale = sess; sess = { ...sess, ...modifica };
      assert.equal((await chiama()).statusCode, 403);
      sess = originale;
    }
    assert.equal((await chiama("&locale=terzo")).statusCode, 403);
    assert.equal(lette.length, 0);
    assert.equal((await chiama()).statusCode, 200);
    assert.equal((await chiama("")).statusCode, 200);
    assert.deepEqual(lette, [["tuka", "100"], ["meduza", "100"]]);
    const pagina = require("../api/_lib/fattura_html.js").pagina({ doc: { fatture: [] }, sdi: "100", locale: "tuka" });
    assert.match(pagina, /sdi=100&amp;formato=xml&amp;locale=tuka/);
  } finally { [A.config, A.accesso, DB.pool] = originali; }
}

async function provaVista() {
  const dom = new JSDOM("<section class='on'></section>", { runScripts: "outside-only" }), w = dom.window;
  try {
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    w.MEDUZA = { esc, escA: esc, num: String, dIT: s => s, range: () => ({ from: dal, to: al }),
      PERIODI: [{ k: "15", lab: "15 giorni" }, { k: "30", lab: "30 giorni" }, { k: "90", lab: "Trimestre" }, { k: "all", lab: "Tutto" }],
      getCustom: () => null, getPer: () => "30", rangePreset: k => ({ from: k === "all" ? "2025-01-01" : k === "90" ? "2026-08-30" : dal, to: al }),
      nfmt: (n, min, max) => n.toLocaleString("it-IT", { minimumFractionDigits: min, maximumFractionDigits: max }) };
    const richieste = [];
    w.MEDUZA_SESSIONE = { livello: 1 };
    w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event("close")); };
    const esito = j => ({ ok: true, json: async () => j });
    let rispondiLenta;
    w.fetch = async (url, opt) => {
      richieste.push([url, opt]);
      const q = new URL(url, "http://locale").searchParams, d = q.get("dal"), a = q.get("al");
      if (!q.has("articolo")) return esito({ dal, al, ...risultati });
      if (d === "2026-08-30") return new Promise(resolve => { rispondiLenta = resolve; });
      const singolo = confronta(conDocumenti.filter(r => r.data >= d && r.data <= a), { nome: q.get("articolo"), unita: q.get("unita") }).articoli[0];
      return esito({ dal: d, al: a, articolo: singolo ?? null });
    };
    w.eval(fs.readFileSync(path.join(__dirname, "../src/views_confronto_locali.js"), "utf8"));
    const vista = w.VIEWS.confronto_locali();
    w.document.querySelector("section").innerHTML = vista.html;
    vista.after();
    await new Promise(r => setImmediate(r));
    const d = w.document;
    assert.equal(richieste[0][0], "/api/confronto_locali?dal=2026-11-01&al=2026-11-30");
    assert.equal(richieste[0][1].cache, "no-store");
    const articoli = () => [...d.querySelectorAll("[data-cl-articolo]")];
    const nomi = () => articoli().map(tr => tr.firstElementChild.firstChild.textContent);
    const seleziona = (id, v) => {
      const campo = d.getElementById(id); campo.value = v; assert.equal(campo.value, v);
      campo.dispatchEvent(new w.Event("change"));
    };
    const ordina = id => d.querySelector(`[data-cl-ordina='${id}']`).click();
    assert.equal(articoli().length, 3);
    assert.equal(d.querySelectorAll(".cl-gruppo").length, 2);
    assert.match(d.querySelector(".cl-gruppo").textContent, /Dispensa › Caffetteria › Caffè.*2 confronti/);
    ordina("tuka");
    assert.deepEqual(nomi().filter(n => n !== "LATTE INTERO"), ["FORNITORI DISTINTI", "CAFFÈ GRANI"]);
    ordina("tuka");
    assert.deepEqual(nomi().filter(n => n !== "LATTE INTERO"), ["CAFFÈ GRANI", "FORNITORI DISTINTI"]);
    assert.equal(d.querySelector("thead [aria-sort]").getAttribute("aria-sort"), "descending");
    assert.equal(d.activeElement.dataset.clOrdina, "tuka");
    seleziona("cl-raggruppa", "0");
    assert.equal(d.querySelectorAll(".cl-gruppo").length, 0);
    assert.deepEqual(nomi(), ["CAFFÈ GRANI", "FORNITORI DISTINTI", "LATTE INTERO"]);
    ordina("percentuale");
    assert.deepEqual(nomi(), ["LATTE INTERO", "CAFFÈ GRANI", "FORNITORI DISTINTI"]);
    seleziona("cl-raggruppa", "3");
    seleziona("cl-classe-0", '["Bevande"]');
    assert.deepEqual([...d.getElementById("cl-classe-1").options].map(o => o.textContent), ["Tutte le sottocategorie", "Caffetteria"]);
    seleziona("cl-classe-1", '["Bevande","Caffetteria"]');
    seleziona("cl-classe-2", '["Bevande","Caffetteria","Caffè"]');
    assert.deepEqual(nomi(), ["CAFFÈ GRANI"]);
    assert.match(d.querySelector(".cl-gruppo").textContent, /Bevande › Caffetteria › Caffè/);
    assert.match(articoli()[0].firstElementChild.textContent, /Tuka: Dispensa.*Meduza: Bevande/);
    seleziona("cl-classe-0", "");
    assert.equal(d.getElementById("cl-classe-1").value, "");
    assert.equal(d.getElementById("cl-classe-2").value, "");
    const cerca = d.getElementById("cl-cerca");
    cerca.value = "caffe torrefazione";
    cerca.dispatchEvent(new w.Event("input"));
    assert.equal(articoli().length, 1);
    assert.match(articoli()[0].textContent, /CAFFÈ GRANI.*9,00.*12,00.*3,00.*Tuka/);
    assert.equal(richieste.length, 1, "nessuna richiesta di dettaglio mentre si filtra la lista");
    assert.equal(d.querySelector("dialog"), null);
    articoli()[0].querySelector("details summary").click();
    assert.equal(richieste.length, 1, "aprire i fornitori non apre il dettaglio");
    articoli()[0].lastElementChild.click();
    await new Promise(r => setImmediate(r));
    const parametri = new URL(richieste[1][0], "http://locale").searchParams;
    assert.equal(parametri.get("articolo"), "CAFFÈ GRANI");
    assert.equal(parametri.get("unita"), "KG");
    assert.equal(parametri.get("dal"), dal);
    const dialog = d.querySelector("dialog[open]");
    assert.equal(dialog.querySelectorAll("svg circle").length, 2);
    assert.match(dialog.querySelector(".cl-stat").textContent, /Prezzo minimo.*8,00.*12,00.*\+4,00/);
    assert.deepEqual([...dialog.querySelectorAll(".cl-fatture a")].map(a => new URL(a.href, "http://locale").searchParams.get("locale")), ["tuka", "meduza"]);
    assert.ok(dialog.querySelector(".cl-grafico").compareDocumentPosition(dialog.querySelector(".cl-fatture")) & w.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.equal(dialog.querySelector("[data-cl-periodo='15']"), null);
    assert.equal(dialog.querySelector("[data-cl-periodo][aria-pressed='true']").dataset.clPeriodo, "30");
    const cal = dialog.querySelector("[data-cl-cal]"), form = dialog.querySelector("form");
    assert.ok(form.hidden);
    dialog.querySelector("[data-cl-periodo='90']").click();
    const signalLenta = richieste.at(-1)[1].signal;
    assert.match(richieste.at(-1)[0], /dal=2026-08-30/);
    assert.match(dialog.querySelector(".cl-dettaglio-corpo").textContent, /Caricamento/);
    cal.click();
    const [dDa, dA] = form.querySelectorAll("input");
    assert.deepEqual([dDa.value, dA.value, form.hidden], ["2026-08-30", al, false]);
    dDa.value = "2026-12-01";
    form.requestSubmit();
    assert.equal(richieste.length, 3, "il periodo invertito non genera richieste");
    assert.equal(dA.validity.customError, true);
    dDa.value = dA.value = "2026-11-07";
    dA.dispatchEvent(new w.Event("input", { bubbles: true }));
    form.requestSubmit();
    assert.ok(signalLenta.aborted);
    await new Promise(r => setImmediate(r));
    assert.equal(d.querySelector("dialog[open]"), dialog);
    assert.equal(form.hidden, true);
    assert.match(dialog.querySelector("#cl-periodo-attivo").textContent, /2026-11-07 – 2026-11-07/);
    assert.equal(dialog.querySelectorAll("svg.cl-grafico circle").length, 1);
    assert.equal(dialog.querySelectorAll(".cl-fatture a").length, 1);
    assert.match(dialog.querySelector(".cl-fatture-lato:last-child").textContent, /Meduza · 0.*Nessun acquisto/);
    assert.match(dialog.querySelector(".cl-stat tbody tr").textContent, /9,00.*——/);
    rispondiLenta(esito({ dal, al, articolo: dettaglio }));
    await new Promise(r => setImmediate(r));
    assert.equal(dialog.querySelectorAll(".cl-fatture a").length, 1, "una risposta obsoleta non sovrascrive il nuovo periodo");
    cal.click();
    assert.equal(dialog.dispatchEvent(new w.Event("cancel", { cancelable: true })), false);
    assert.ok(form.hidden);
    assert.equal(d.activeElement, cal);
    cal.click();
    dDa.value = dA.value = "2026-11-10";
    form.requestSubmit();
    await new Promise(r => setImmediate(r));
    assert.match(dialog.querySelector(".cl-dettaglio-corpo").textContent, /Nessun acquisto confrontabile/);
    dialog.querySelector("[data-cl-periodo='all']").click();
    assert.match(richieste.at(-1)[0], /dal=2025-01-01/);
    dialog.querySelector("[data-cl-chiudi]").click();
    assert.ok(richieste.at(-1)[1].signal.aborted);
    await new Promise(r => setImmediate(r));
    assert.equal(d.querySelector("dialog"), null);
    assert.equal(d.activeElement.className, "cl-articolo");
    w.MEDUZA_SESSIONE.livello = 2;
    articoli()[0].querySelector(".cl-articolo").click();
    await new Promise(r => setImmediate(r));
    const staff = d.querySelector("dialog[open]");
    assert.equal(staff.querySelectorAll(".cl-fatture a").length, 0);
    assert.equal(staff.querySelectorAll(".cl-fatture li").length, 2);
    staff.querySelector("[data-cl-chiudi]").click();
    cerca.value = "latticini panna"; cerca.dispatchEvent(new w.Event("input"));
    assert.deepEqual(nomi(), ["LATTE INTERO"]);
    cerca.value = ""; cerca.dispatchEvent(new w.Event("input"));
    const locale = d.getElementById("cl-locale");
    locale.value = "meduza"; locale.dispatchEvent(new w.Event("change"));
    assert.equal(articoli().length, 1);
    assert.match(articoli()[0].textContent, /LATTE INTERO.*Meduza/);
  } finally { w.close(); }
}

(async () => {
  await provaApi();
  await provaDocumento();
  await provaVista();
  console.log("CONFRONTO LOCALI OK — prezzi, filtri, dettaglio con periodo live e permessi fatture");
})().catch(e => { console.error(e); process.exitCode = 1; });