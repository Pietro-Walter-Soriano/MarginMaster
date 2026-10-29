#!/usr/bin/env node
/* MEDUZA · check_sottogruppi.js — i sottogruppi che il cliente crea da Articoli (D-200).
 *
 *   python scripts/seed.py && node scripts/check_sottogruppi.js     (dati sintetici, nessun DB)
 *
 * Richiesta di Walter: dividere «Mazzancolla» in quanti sottogruppi vuole (sgusciata o no, calibro…),
 * dal gestionale, senza toccare il config sul Pi, e assegnare i prodotti a mano.
 *   1. «➕ Sottogruppi» compare sul gruppo; crearne uno manda UNA richiesta `zone_voci` e il livello
 *      compare sotto il gruppo, con «Senza sottogruppo» in fondo a raccogliere i prodotti non assegnati;
 *   2. un prodotto si assegna con la stessa tendina delle zone (D-090): la richiesta e' `zone`, i totali si spostano;
 *   3. rinominare porta con se' le assegnazioni, togliere riporta i prodotti in «Senza sottogruppo»;
 *   4. un gruppo senza sottogruppi (Scampi) si disegna come prima;
 *   5. senza permesso o senza tabella il tasto non c'e';
 *   6. l'API: permesso, nome valido, nome dato a una zona del config, doppioni, rinomina/togli con le
 *      assegnazioni, audit, transazione; e `zone` accetta un sottogruppo creato.
 * Le righe sono inventate qui: non c'e' nessun dato del cliente.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

const FORN = "ITTICA PROVA SRL";
const SOTTO = "Crostacei", GRP = "Mazzancolla";
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  for (const f of DATA.acquisti) f.righe = f.righe.filter(r => r.sottocategoria !== SOTTO);
  const compra = (g, desc, gruppo, qty, tot) => DATA.acquisti.push({ numero: desc + g, data: giorno(g),
    idSdi: "SDI-" + desc + "-" + g, fornitore: FORN, totale: tot,
    righe: [{ prodotto: desc, categoria: "Pesce", sottocategoria: SOTTO, gruppo, unita: "KG", qty, totale: tot }] });
  compra(10, "MAZZANCOLLA SGUSCIATA 20/30", GRP, 20, 400);
  compra(8, "MAZZANCOLLA CON GUSCIO 16/20", GRP, 30, 360);
  compra(5, "MAZZANCOLLA TROPICALE BIKINI", GRP, 10, 100);
  compra(4, "SCAMPI FRESCHI", "Scampi", 5, 150);
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  const M0 = DATA.merceologia || {}, E0 = M0.emoji || {};
  /* il seed non porta zone: Mazzancolla non ne ha in config, come nel config vero */
  DATA.merceologia = Object.assign({}, M0, { zona_fallback: "Categoria non riconosciuta", zone: {}, zona_altro: {},
    macro: { mappa: { Pesce: "FOOD" } },
    emoji: Object.assign({}, E0, { gruppi: Object.assign({}, E0.gruppi, { Mazzancolla: "🦐", Scampi: "🦞" }) }) });
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const inviati = [], errori = [];
let voci = [], man = [];            // lo "stato del server" finto
const vc = new VirtualConsole();
vc.on("jsdomError", e => { if (!/scrollIntoView/.test(e.message)) errori.push(e.message); });
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLElement.prototype.scrollIntoView = noop;
    w.confirm = () => true;
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.fetch = (url, o) => {
      if (o && o.method === "POST") {
        const b = JSON.parse(o.body); inviati.push(b);
        const scritto = b.zone_voci ? b.zone_voci.map(v => Object.assign({ nuovo: null }, v))
          : (b.zone || []).map(z => [z.gruppo, z.descrizione, z.fornitore, z.zona]);
        return Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve({ ok: true, scritto }) });
      }
      return Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
    };
  } });
const w = dom.window;
const dopo = ms => new Promise(r => setTimeout(r, ms));

w.addEventListener("load", async () => {
  const D = w.document;
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='referenze']").click();
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const gr = () => D.querySelector("details[data-grp='" + GRP + "'][data-grp-sub='" + SOTTO + "']");
  const zone = () => gr() ? [...gr().querySelectorAll(":scope > details > summary.mt-z")].map(txt) : [];
  const g0 = gr();
  ok(!!g0, "il gruppo Mazzancolla c'e' in Articoli");
  if (!g0) return fine();

  /* 1. nessun sottogruppo: il gruppo si disegna come prima, ma ha il tasto */
  ok(zone().length === 0, "senza sottogruppi il gruppo non ha il livello in piu'");
  const btn = g0.querySelector(":scope > summary [data-sg-apri]");
  ok(!!btn && /Sottogruppi/.test(txt(btn)), "«➕ Sottogruppi» sta sulla riga del gruppo");
  const scampi = D.querySelector("details[data-grp='Scampi'][data-grp-sub='" + SOTTO + "']");
  ok(scampi && scampi.querySelector("[data-sg-apri]"), "il tasto c'e' su OGNI gruppo, non solo su Mazzancolla");
  const box = () => gr().querySelector(":scope > [data-sg]");
  ok(box() && box().hidden, "il pannello e' chiuso finche' non si clicca");
  btn.click();
  ok(!box().hidden && /Sottogruppi di Mazzancolla/.test(txt(box())) && /Nessun sottogruppo creato/.test(txt(box())),
    "il clic apre il pannello e dice che non ce ne sono");

  /* 2. creare: UNA richiesta, poi il livello compare con «Senza sottogruppo» */
  const crea = async nome => {
    const i = box().querySelector("[data-sg-nuovo]"); i.value = nome;
    box().querySelector("[data-sg-crea]").click();
    await dopo(80);
  };
  await crea("Sgusciata 20/30");
  const r0 = inviati[0];
  ok(r0 && r0.zone_voci && r0.zone_voci.length === 1 && Object.keys(r0).join() === "zone_voci"
    && r0.zone_voci[0].gruppo === GRP && r0.zone_voci[0].azione === "crea" && r0.zone_voci[0].zona === "Sgusciata 20/30",
    "crea: parte UNA richiesta con gruppo, azione e nome, e nient'altro");
  ok(w.MEDUZA.vociGruppo(GRP).join() === "Sgusciata 20/30", "il browser segue cio' che il server ha scritto");
  ok(zone().length === 1 && /Senza sottogruppo/.test(zone()[0]) && /60 kg/.test(zone()[0]) && /860 €/.test(zone()[0]),
    "tutti i prodotti stanno in «Senza sottogruppo» (60 kg, 860 €): " + zone().join(" | "));
  ok(gr().open && !box().hidden, "dopo il salvataggio il gruppo e il pannello restano aperti");
  await crea("Con guscio 16/20");
  ok(w.MEDUZA.vociGruppo(GRP).length === 2, "se ne creano quanti si vuole");
  await crea("Sgusciata 20/30");
  ok(/esiste già/.test(txt(box())) && inviati.length === 2, "un nome che esiste gia' non parte nemmeno");
  ok(/Sottogruppi \(2\)/.test(txt(gr().querySelector(":scope > summary [data-sg-apri]"))), "il tasto dice quanti sono: (2)");

  /* 3. assegnare a mano con la tendina delle zone */
  const nd = gr().querySelector(":scope > details[data-zona='Senza sottogruppo']");
  const righe = [...nd.querySelectorAll("[data-ref-k]")].map(txt);
  ok(righe.length === 3, "in «Senza sottogruppo» ci sono i tre prodotti (" + righe.join(", ") + ")");
  const tend = [...nd.querySelectorAll("select[data-zi]")].find(s => /SGUSCIATA/.test(txt(s.closest("tr"))));
  ok(tend && [...tend.options].map(o => o.value).join("|") === "|Sgusciata 20/30|Con guscio 16/20",
    "la tendina offre «Assegna…» e i soli sottogruppi del gruppo");
  if (tend) {
    tend.value = "Sgusciata 20/30"; tend.dispatchEvent(new w.Event("change", { bubbles: true }));
    await dopo(80);
    const b = inviati[inviati.length - 1].zone[0];
    ok(b.gruppo === GRP && b.descrizione === "MAZZANCOLLA SGUSCIATA 20/30" && b.fornitore === FORN && b.zona === "Sgusciata 20/30",
      "assegnare: richiesta `zone` con gruppo, descrizione, fornitore e sottogruppo");
    const z1 = zone();
    ok(z1.length === 2 && /Sgusciata 20\/30/.test(z1[0]) && /20 kg/.test(z1[0]) && /400 €/.test(z1[0])
      && /Senza sottogruppo/.test(z1[1]) && /40 kg/.test(z1[1]),
      "i totali si spostano: Sgusciata 20 kg 400 €, e il resto in «Senza sottogruppo» in fondo (" + z1.join(" | ") + ")");
    ok(w.MEDUZA.zonaManuale(GRP, " mazzancolla sgusciata 20/30", "Ittica Prova S.R.L.") === "Sgusciata 20/30",
      "la scelta vale per descrizione e fornitore normalizzati: la prossima fattura la prende");
  }

  /* 4. i benchmark non si mescolano: una chiave per sottogruppo */
  const rS = { gruppo: GRP, descrizione: "MAZZANCOLLA SGUSCIATA 20/30", prodotto: "MAZZANCOLLA SGUSCIATA 20/30", fornitore: FORN, categoria: "Pesce", sottocategoria: SOTTO, unita: "KG" };
  const rC = Object.assign({}, rS, { descrizione: "MAZZANCOLLA CON GUSCIO 16/20", prodotto: "MAZZANCOLLA CON GUSCIO 16/20" });
  ok(w.MEDUZA.benchChiave(rS) !== w.MEDUZA.benchChiave(rC),
    "il confronto prezzi di «Sgusciata» e quello di «Senza sottogruppo» sono due confronti");

  /* 5. rinomina: porta con se' le assegnazioni. Assegnare ridisegna la pagina: il pannello si riapre dal tasto */
  ok(box().hidden, "assegnare un prodotto ridisegna la pagina e il pannello torna chiuso");
  gr().querySelector(":scope > summary [data-sg-apri]").click();
  const li =() => [...box().querySelectorAll("[data-sg-voce]")].find(l => l.dataset.sgVoce === "Sgusciata 20/30");
  ok(li() && /1 prodotti assegnati/.test(txt(li())), "il pannello dice quanti prodotti ci sono dentro");
  li().querySelector("[data-sg-rin]").click();
  const campo = li().querySelector("[data-sg-nuovo-nome]");
  campo.value = "Sgusciata"; li().querySelector("[data-sg-ok]").click();
  await dopo(80);
  const rr = inviati[inviati.length - 1].zone_voci[0];
  ok(rr.azione === "rinomina" && rr.zona === "Sgusciata 20/30" && rr.nuovo === "Sgusciata", "rinomina: azione, nome vecchio e nuovo");
  ok(w.MEDUZA.zonaManuale(GRP, "MAZZANCOLLA SGUSCIATA 20/30", FORN) === "Sgusciata"
    && /Sgusciata/.test(zone()[0]) && /20 kg/.test(zone()[0]), "il prodotto assegnato segue il nuovo nome (" + zone().join(" | ") + ")");

  /* 6. togli: i prodotti tornano in «Senza sottogruppo» */
  const li2 = [...box().querySelectorAll("[data-sg-voce]")].find(l => l.dataset.sgVoce === "Sgusciata");
  li2.querySelector("[data-sg-del]").click();
  await dopo(80);
  ok(inviati[inviati.length - 1].zone_voci[0].azione === "togli", "togli: azione `togli`");
  ok(w.MEDUZA.zonaManuale(GRP, "MAZZANCOLLA SGUSCIATA 20/30", FORN) === null
    && zone().length === 1 && /Senza sottogruppo/.test(zone()[0]) && /60 kg/.test(zone()[0]),
    "il prodotto torna in «Senza sottogruppo» (" + zone().join(" | ") + ")");
  ok(w.MEDUZA.vociGruppo(GRP).join() === "Con guscio 16/20", "resta solo l'altro sottogruppo");

  /* 7. senza permesso o senza tabella il tasto non c'e' */
  ok(errori.length === 0, "nessun errore JS" + (errori.length ? ": " + errori[0] : ""));
  await api();
  fine();
});

/* ------------------------------------------------------------- l'API, con un database finto */
async function api() {
  const lib = p => path.join(ROOT, "api", "_lib", p);
  const finto = (f, exp) => { require.cache[f] = { id: f, filename: f, loaded: true, exports: exp }; };
  const query = [], audit = [];
  let sess = { utente: "prova", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  const db = { voci: [["Mazzancolla", "Sgusciata"]] };
  const cli = { query: async (sql, v) => {
    sql = sql.replace(/\s+/g, " ").trim();
    query.push([sql, v]);
    if (/^SELECT gruppo, zona FROM zona_voce/.test(sql)) return { rows: db.voci.map(x => ({ gruppo: x[0], zona: x[1] })) };
    if (/^SELECT zona FROM zona_voce/.test(sql))
      return { rows: db.voci.filter(x => x[0] === v[1] && x[1] === v[2]).map(x => ({ zona: x[1] })) };
    return { rows: [] };
  } };
  finto(lib("auth.js"), Object.assign({}, require(lib("auth.js")), { config: () => ({ errore: null }), accesso: async () => ({ sess }) }));
  finto(lib("db.js"), { pool: () => cli, transazione: async (p, fn) => fn(cli) });
  finto(lib("audit.js"), Object.assign({}, require(lib("audit.js")), { scrivi: async (c, t, s, a) => audit.push(a) }));
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
  const H = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const chiama = async (method, body) => {
    const res = { statusCode: 0, h: {}, setHeader(k, v) { this.h[k] = v; }, end(b) { this.body = b; } };
    await H({ method, url: "/api/prezzi_base", headers: {}, body: body == null ? undefined : JSON.stringify(body) }, res);
    return { code: res.statusCode, j: res.body ? JSON.parse(res.body) : null };
  };
  const voce = (azione, zona, extra, gruppo) => ({ zone_voci: [Object.assign({ gruppo: gruppo || "Mazzancolla", azione, zona }, extra || {})] });

  let r = await chiama("GET");
  ok(r.code === 200 && JSON.stringify(r.j.zone_voci) === JSON.stringify([["Mazzancolla", "Sgusciata"]]) && r.j.zone_voci_ok === true,
    "API GET: i sottogruppi arrivano come [gruppo, zona] con zone_voci_ok");
  r = await chiama("POST", voce("crea", "Con guscio"));
  ok(r.code === 200 && query.some(q => /^INSERT INTO zona_voce/.test(q[0])), "API: crea scrive la voce");
  ok(audit.length === 1 && audit[0].entita === "zona_voce" && audit[0].azione === "crea" && audit[0].campi.zona.a === "Con guscio",
    "API: il registro modifiche dice chi, cosa e da→a");
  for (const [nome, corpo, re] of [
    ["nome vuoto", voce("crea", ""), /nome/],
    ["spazi ai bordi", voce("crea", " Sgusciata "), /nome/],
    ["oltre 80 caratteri", voce("crea", "x".repeat(81)), /nome/],
    ["azione sconosciuta", voce("cancella", "A"), /azione/],
    ["rinomina senza nuovo nome", voce("rinomina", "Sgusciata"), /nuovo/],
    ["gruppo mancante", { zone_voci: [{ azione: "crea", zona: "A" }] }, /gruppo/],
    ["nome di una zona del config (Polpo › Senegal)", voce("crea", "Senegal", null, "Polpo"), /gia' una voce/],
    ["nome del fallback", voce("crea", "Categoria non riconosciuta", null, "Polpo"), /gia' una voce/],
    ["nome di «Altro» dei gamberi", voce("crea", "Altro", null, "Gambero rosso"), /gia' una voce/],
  ]) { r = await chiama("POST", corpo); ok(r.code === 400 && re.test(r.j.errore), "API: " + nome + " si rifiuta (400)"); }
  r = await chiama("POST", voce("crea", "Sgusciata"));
  ok(r.code === 409, "API: un doppione si rifiuta (409)");
  r = await chiama("POST", voce("togli", "Inesistente"));
  ok(r.code === 404, "API: togliere una voce che non c'e' si rifiuta (404)");
  query.length = 0; audit.length = 0;
  r = await chiama("POST", voce("rinomina", "Sgusciata", { nuovo: "Sgusciata 20/30" }));
  const sql = query.map(q => q[0]);
  ok(r.code === 200 && sql.some(s => /^UPDATE zona_manuale SET zona=\$4/.test(s)) && sql.some(s => /^DELETE FROM zona_voce/.test(s))
    && sql.some(s => /^INSERT INTO zona_voce/.test(s)), "API: rinomina riscrive anche le assegnazioni (zona_manuale) e la voce");
  ok(audit.length === 1 && audit[0].azione === "modifica" && audit[0].campi.zona.da === "Sgusciata" && audit[0].campi.zona.a === "Sgusciata 20/30",
    "API: rinomina → registro da→a");
  query.length = 0; audit.length = 0;
  r = await chiama("POST", voce("togli", "Sgusciata"));
  ok(r.code === 200 && query.some(q => /^DELETE FROM zona_manuale/.test(q[0])) && query.some(q => /^DELETE FROM zona_voce/.test(q[0]))
    && audit[0].azione === "cancella", "API: togli cancella anche le assegnazioni, con il registro");
  sess = { utente: "prova", livello: 2, permessi: { contabili: true, prezzi_base: false } };
  r = await chiama("POST", voce("crea", "Nuovo"));
  ok(r.code === 403, "API: senza il permesso dei prezzi base si rifiuta (403)");
  sess = { utente: "prova", livello: 2, permessi: { contabili: true, prezzi_base: true } };

  /* `zone`: un gruppo senza zone in config accetta i sottogruppi creati, e solo quelli */
  const zona = (z, g) => ({ zone: [{ gruppo: g || "Mazzancolla", descrizione: "MAZZANCOLLA X", fornitore: FORN, zona: z }] });
  db.voci = [["Mazzancolla", "Sgusciata"]];
  r = await chiama("POST", zona("Sgusciata"));
  ok(r.code === 200 && r.j.scritto[0][3] === "Sgusciata", "API zone: un sottogruppo creato si puo' assegnare");
  r = await chiama("POST", zona("Inventata"));
  ok(r.code === 400 && /non prevista/.test(r.j.errore), "API zone: un nome che non e' una voce si rifiuta (400)");
  r = await chiama("POST", zona("Sgusciata", "Scampi"));
  ok(r.code === 400 && /non ha zone/.test(r.j.errore), "API zone: un gruppo senza sottogruppi ne' zone resta rifiutato (400)");
  /* senza la tabella (schema non applicato) il GET dice che il tasto va spento */
  const cliVecchio = { query: async sql => { if (/zona_voce/.test(sql)) throw new Error("relation \"zona_voce\" does not exist"); return { rows: [] }; } };
  finto(lib("db.js"), { pool: () => cliVecchio, transazione: async (p, fn) => fn(cliVecchio) });
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
  const H2 = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const res2 = { statusCode: 0, h: {}, setHeader() {}, end(b) { this.body = b; } };
  await H2({ method: "GET", url: "/api/prezzi_base", headers: {} }, res2);
  const j2 = JSON.parse(res2.body);
  ok(res2.statusCode === 200 && j2.zone_voci_ok === false && j2.zone_voci.length === 0,
    "API GET: senza la tabella `zone_voci_ok` e' false e il resto funziona");
}

function fine() {
  console.log(ko ? "\n✗ " + ko + " controlli falliti su " + n : "\n✓ " + n + " controlli verdi");
  process.exit(ko ? 1 : 0);
}
