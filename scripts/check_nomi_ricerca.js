#!/usr/bin/env node
/* MEDUZA · check_nomi_ricerca.js — Salva/Annulla a destra, nomi rinominabili, ricerca che chiude i rami (D-206, D-207).
 *
 *   python scripts/seed.py && node scripts/check_nomi_ricerca.js     (dati sintetici, nessun DB)
 *
 * Richieste di Walter, 29/10:
 *   1. Salva/Annulla stanno a DESTRA del campo che si modifica, non sotto (scheda articolo, tutte le sezioni);
 *   2. il nome di una macro, categoria, sottocategoria o gruppo si cambia a mano: e' solo il nome MOSTRATO, la chiave di sistema resta;
 *   3. cercando mentre si scrive, il ramo aperto che non c'entra si chiude («aperto Mazzancolla, cerco "pat" → chiudi Mazzancolla»).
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
  compra(4, "PATELLE FRESCHE", "Patelle", 5, 150);
  /* un fornitore il cui NOME contiene «pat» vende anche mazzancolla: non deve tenere aperto il gruppo se il prodotto cercato e' un altro */
  DATA.acquisti.push({ numero: "P1", data: giorno(6), idSdi: "SDI-P1", fornitore: "PATRIA ITTICA SRL", totale: 90,
    righe: [{ prodotto: "MAZZANCOLLA ROSA", categoria: "Pesce", sottocategoria: SOTTO, gruppo: GRP, unita: "KG", qty: 9, totale: 90 }] });
  compra(3, "SCAMPI FRESCHI", "Scampi", 5, 150);
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  const M0 = DATA.merceologia || {}, E0 = M0.emoji || {};
  DATA.merceologia = Object.assign({}, M0, { zona_fallback: "Categoria non riconosciuta", zone: {}, zona_altro: {},
    macro: { mappa: { Pesce: "FOOD" } },
    emoji: Object.assign({}, E0, { gruppi: Object.assign({}, E0.gruppi, { Mazzancolla: "🦐", Scampi: "🦞", Patelle: "🐚" }) }) });
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const inviati = [], errori = [];
let nomi = [];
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
        const scritto = b.nomi ? b.nomi.map(v => Object.assign({ padre: "" }, v)) : [];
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
  const grp = g => D.querySelector("details[data-grp='" + g + "'][data-grp-sub='" + SOTTO + "']");
  /* dopo ogni salvataggio la pagina si ridisegna: il campo si ritrova ogni volta */
  const campo = () => D.querySelector("#s-referenze input[type=text][placeholder^='Cerca prodotto']");
  const scrivi = v => { const c = campo(); c.value = v; c.dispatchEvent(new w.Event("input", { bubbles: true })); };
  const aperti = () => [...D.querySelectorAll("#s-referenze details.lv[open]")].map(d => d.dataset.macro || d.dataset.cat || d.dataset.sub || d.dataset.grp || d.dataset.zona);
  ok(!!campo() && !!grp(GRP) && !!grp("Patelle"), "Articoli ha la barra di ricerca e i gruppi Mazzancolla e Patelle");
  if (!campo() || !grp(GRP)) return fine();

  /* ------------------------------------------------------------ 3. la ricerca chiude i rami che non c'entrano */
  const apriFinoA = d => { for (let p = d; p && p.id !== "s-referenze"; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true; };
  apriFinoA(grp(GRP)); apriFinoA(grp("Scampi"));
  ok(grp(GRP).open && grp("Scampi").open, "prima: Mazzancolla e Scampi sono aperti");
  scrivi("pat");
  ok(!grp(GRP).open && !grp("Scampi").open, "scrivo «pat»: Mazzancolla e Scampi si chiudono (non c'entrano)");
  ok(!grp(GRP).querySelector("details[open]"), "e con loro si chiude cio' che avevano aperto dentro");
  ok(!grp(GRP).open, "anche se un fornitore di Mazzancolla ha «pat» nel nome (PATRIA ITTICA): conta il prodotto, non il fornitore");
  ok(grp("Patelle").closest("details.lv-s").open && grp("Patelle").closest("details.lv-c").open && grp("Patelle").closest("details.lv-m").open,
    "i rami sopra (sottocategoria, categoria, macro) restano aperti: dentro c'e' ancora qualcosa che risponde");
  apriFinoA(grp("Patelle"));
  scrivi("pate");
  ok(grp("Patelle").open, "«pate»: il gruppo Patelle (dove c'e' un articolo che risponde) resta aperto");
  scrivi("patelle");
  ok(grp("Patelle").open, "«patelle»: resta aperto, il nome del gruppo risponde");
  apriFinoA(grp(GRP));
  scrivi("mazz");
  ok(grp(GRP).open, "«mazz»: Mazzancolla resta aperto (nome del gruppo e dei suoi articoli)");
  ok(!grp("Patelle").open, "«mazz»: Patelle si chiude");
  apriFinoA(grp(GRP)); apriFinoA(grp("Patelle"));
  scrivi(FORN.toLowerCase().slice(0, 6));
  ok(grp(GRP).open && grp("Patelle").open, "cercando il fornitore resta aperto cio' che ne contiene gli articoli (tutti dello stesso)");
  const sub = grp(GRP).closest("details.lv-s");
  scrivi("crosta");
  ok(sub.open, "«crosta»: la sottocategoria Crostacei resta aperta (il suo nome risponde)");
  const nAperti = aperti().length;
  scrivi("");
  ok(aperti().length === nAperti, "a campo vuoto l'albero non cambia");

  /* ------------------------------------------------------------ 2. rinominare */
  scrivi("");
  const b = () => grp(GRP).querySelector(":scope > summary [data-rin='gruppo']");
  ok(!!b(), "ogni riga ha il suo ✎ (qui il gruppo Mazzancolla)");
  ok(!D.querySelector("details.lv-m > summary [data-rin='macro']") && !!D.querySelector("details.lv-c > summary [data-rin='categoria']")
    && !!D.querySelector("details.lv-s > summary [data-rin='sottocategoria']"), "e anche categoria e sottocategoria; la macro no: si cambia solo da Setup (D-214)");
  ok(!D.querySelector("details.lv-nc > summary [data-rin]"), "«Non classificato» non si rinomina");
  b().click();
  const box = () => grp(GRP).querySelector(":scope > [data-rin-box]");
  ok(!!box() && /Cambia il nome del gruppo/.test(txt(box())), "il ✎ apre il pannello del nome sotto la riga");
  const az = box().querySelector(".ed-az");
  ok(az && az.querySelector("[data-rin-ok]") && az.querySelector("[data-rin-no]") && az.parentElement.classList.contains("ed-r")
    && box().querySelector(".ed-c [data-rin-nome]"), "Salva e Annulla stanno a destra del campo");
  box().querySelector("[data-rin-no]").click();
  ok(!box(), "Annulla chiude il pannello");
  b().click();
  box().querySelector("[data-rin-nome]").value = "Mazzancolla rossa";
  box().querySelector("[data-rin-ok]").click();
  await dopo(80);
  const r = inviati[inviati.length - 1];
  ok(r && r.nomi && r.nomi.length === 1 && r.nomi[0].livello === "gruppo" && r.nomi[0].voce === GRP && r.nomi[0].nome === "Mazzancolla rossa"
    && Object.keys(r).join() === "nomi", "rinomina: UNA richiesta `nomi` con livello, voce di sistema e nome");
  ok(w.MEDUZA.nomeVoce("gruppo", GRP) === "Mazzancolla rossa", "il browser segue cio' che il server ha scritto");
  ok(/Mazzancolla rossa/.test(txt(grp(GRP).querySelector(":scope > summary"))), "l'albero mostra il nome nuovo");
  ok(grp(GRP).dataset.grp === GRP, "la chiave di sistema (data-grp) non cambia");
  apriFinoA(grp(GRP)); apriFinoA(grp("Scampi"));
  scrivi("rossa");
  ok(grp(GRP).open && !grp("Scampi").open, "cercando il nome nuovo («rossa») resta aperto Mazzancolla e si chiude Scampi");
  const sug = D.querySelector("#s-referenze [id$='-sug']");
  ok(/Mazzancolla rossa/.test(txt(sug)), "la ricerca propone il gruppo col nome nuovo");
  scrivi("");

  /* nome di sistema = torna com'era */
  b().click();
  box().querySelector("[data-rin-reset]").click();
  await dopo(80);
  const r2 = inviati[inviati.length - 1].nomi[0];
  ok(r2.voce === GRP && r2.nome === null && w.MEDUZA.nomeVoce("gruppo", GRP) === GRP, "«Nome di sistema»: nome null, torna quello di prima");

  /* sottocategoria: il nome si lega alla categoria */
  const bs = grp(GRP).closest("details.lv-s").querySelector(":scope > summary [data-rin='sottocategoria']");
  ok(bs && bs.dataset.rinP === "Pesce", "la sottocategoria porta la sua categoria (padre)");
  bs.click();
  const boxS = grp(GRP).closest("details.lv-s").querySelector(":scope > [data-rin-box]");
  boxS.querySelector("[data-rin-nome]").value = "Gamberi e simili";
  boxS.querySelector("[data-rin-ok]").click();
  await dopo(80);
  const r3 = inviati[inviati.length - 1].nomi[0];
  ok(r3.livello === "sottocategoria" && r3.padre === "Pesce" && r3.voce === SOTTO && r3.nome === "Gamberi e simili", "sottocategoria: richiesta con il padre");
  ok(w.MEDUZA.nomeVoce("sottocategoria", SOTTO, "Pesce") === "Gamberi e simili" && w.MEDUZA.nomeVoce("sottocategoria", SOTTO, "Altra") === SOTTO,
    "il nome vale per quella categoria e non per un'altra con lo stesso nome");

  /* nome vuoto o troppo lungo non partono */
  const pre = inviati.length;
  grp(GRP).querySelector(":scope > summary [data-rin='gruppo']").click();
  box().querySelector("[data-rin-nome]").value = "";
  box().querySelector("[data-rin-ok]").click();
  ok(/scrivi il nome/.test(txt(box())) && inviati.length === pre, "un nome vuoto non parte");
  ok(errori.length === 0, "nessun errore JS" + (errori.length ? ": " + errori[0] : ""));

  /* ------------------------------------------------------------ 1. Salva/Annulla a destra: i form della scheda */
  ok(w.MEDUZA_APRI_ARTICOLO({ prodotto: "SCAMPI FRESCHI", fornitore: FORN, unita: "KG" }), "si apre la scheda di un articolo");
  const pan = [...D.querySelectorAll(".sa-pan")].find(p => p.querySelector("[data-sp-apri]")) || D.querySelector(".sa-pan");
  for (const [nome, sel] of [["Promemoria nuovo", "[id$='-save']"], ["«Sposta»", "[data-sp-ok]"], ["«Sottogruppo»", null]]) {
    if (!sel) continue;
    const bt = pan.querySelector(sel);
    ok(bt && bt.parentElement.classList.contains("ed-az") && bt.parentElement.parentElement.classList.contains("ed-r"),
      nome + ": Salva sta nella colonna a destra del campo (.ed-az dentro .ed-r)");
  }
  const sp = pan.querySelector("[data-sp-ok]");
  ok(sp && sp.parentElement.querySelector("[data-sp-no]"), "«Sposta»: Annulla accanto a Salva, a destra");
  const prm = pan.querySelector("[id$='-save']");
  ok(prm && prm.parentElement.querySelector("[id$='-cancel']"), "Promemoria: Annulla accanto a Salva, a destra");
  ok(errori.length === 0, "nessun errore JS alla fine" + (errori.length ? ": " + errori[0] : ""));
  await api();
  fine();
});

/* ------------------------------------------------------------- l'API dei nomi, con un database finto */
async function api() {
  const lib = p => path.join(ROOT, "api", "_lib", p);
  const finto = (f, exp) => { require.cache[f] = { id: f, filename: f, loaded: true, exports: exp }; };
  const query = [], audit = [];
  let sess = { utente: "prova", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  const db = { nomi: [["gruppo", "", "Polpo", "Polpo verace"]] };
  const cli = { query: async (sql, v) => {
    sql = sql.replace(/\s+/g, " ").trim();
    query.push([sql, v]);
    if (/^SELECT livello, padre, voce, nome FROM nome_voce/.test(sql)) return { rows: db.nomi.map(x => ({ livello: x[0], padre: x[1], voce: x[2], nome: x[3] })) };
    if (/^SELECT nome FROM nome_voce/.test(sql)) return { rows: db.nomi.filter(x => x[0] === v[1] && x[1] === v[2] && x[2] === v[3]).map(x => ({ nome: x[3] })) };
    if (/^SELECT voce FROM nome_voce/.test(sql)) return { rows: db.nomi.filter(x => x[0] === v[1] && x[1] === v[2] && x[3] === v[3] && x[2] !== v[4]).map(x => ({ voce: x[2] })) };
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
  const nome = (livello, voce, nome, padre) => ({ nomi: [Object.assign({ livello, voce, nome }, padre ? { padre } : {})] });

  let r = await chiama("GET");
  ok(r.code === 200 && JSON.stringify(r.j.nomi) === JSON.stringify([["gruppo", "", "Polpo", "Polpo verace"]]) && r.j.nomi_ok === true,
    "API GET: i nomi arrivano come [livello, padre, voce, nome] con nomi_ok");
  r = await chiama("POST", nome("categoria", "Pesce", "Ittico"));
  ok(r.code === 200 && query.some(q => /^INSERT INTO nome_voce/.test(q[0])), "API: rinominare scrive il nome");
  ok(audit.length === 1 && audit[0].entita === "nome_voce" && audit[0].azione === "crea" && audit[0].campi.nome.a === "Ittico",
    "API: il registro modifiche dice chi, cosa e da→a");
  for (const [nomeT, corpo, re] of [
    ["livello sconosciuto", nome("zona", "X", "Y"), /livello/],
    ["voce mancante", { nomi: [{ livello: "gruppo", nome: "Y" }] }, /voce/],
    ["nome con spazi ai bordi", nome("gruppo", "Polpo", " Polpo "), /nome/],
    ["nome oltre 80 caratteri", nome("gruppo", "Polpo", "x".repeat(81)), /nome/],
    ["sottocategoria senza categoria", nome("sottocategoria", "Crostacei", "Gamberi"), /categoria/],
    ["Non classificato", nome("categoria", "Non classificato", "Altro"), /Non classificato/],
  ]) { r = await chiama("POST", corpo); ok(r.code === 400 && re.test(r.j.errore), "API: " + nomeT + " si rifiuta (400)"); }
  r = await chiama("POST", nome("gruppo", "Polpo di scoglio", "Polpo verace"));
  ok(r.code === 409, "API: due voci con lo stesso nome mostrato si rifiutano (409)");
  query.length = 0; audit.length = 0;
  r = await chiama("POST", nome("gruppo", "Polpo", null));
  ok(r.code === 200 && query.some(q => /^DELETE FROM nome_voce/.test(q[0])) && audit[0].azione === "cancella", "API: nome null toglie la scelta, con il registro");
  r = await chiama("POST", nome("gruppo", "Polpo", "Polpo"));
  ok(r.code === 200 && r.j.scritto[0].nome === null, "API: un nome uguale a quello di sistema vale «nessuna scelta»");
  sess = { utente: "prova", livello: 2, permessi: { contabili: true, prezzi_base: false } };
  r = await chiama("POST", nome("gruppo", "Polpo", "Altro"));
  ok(r.code === 403, "API: senza il permesso dei prezzi base si rifiuta (403)");
  sess = { utente: "prova", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  const cliVecchio = { query: async sql => { if (/nome_voce/.test(sql)) throw new Error("relation \"nome_voce\" does not exist"); return { rows: [] }; } };
  finto(lib("db.js"), { pool: () => cliVecchio, transazione: async (p, fn) => fn(cliVecchio) });
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
  const H2 = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const res2 = { statusCode: 0, h: {}, setHeader() {}, end(b) { this.body = b; } };
  await H2({ method: "GET", url: "/api/prezzi_base", headers: {} }, res2);
  const j2 = JSON.parse(res2.body);
  ok(res2.statusCode === 200 && j2.nomi_ok === false && j2.nomi.length === 0, "API GET: senza la tabella `nomi_ok` e' false e il resto funziona");
}

function fine() {
  console.log(ko ? "\n✗ " + ko + " controlli falliti su " + n : "\n✓ " + n + " controlli verdi");
  process.exit(ko ? 1 : 0);
}
