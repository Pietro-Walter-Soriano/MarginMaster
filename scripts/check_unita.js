#!/usr/bin/env node
/* MEDUZA · check_unita.js — l'unita' di misura assegnata a mano (D-093, 06/10).
 *
 *   python scripts/seed.py && node scripts/check_unita.js     (dati sintetici, nessun DB)
 *
 * Richiesta del cliente: «mostrare tutti i prodotti che non hanno un'unità (N/D o vuota) e
 * permetterne la scelta», come sottocategoria di Non classificato. Si pretende che:
 *   1. Articoli › Non classificato abbia «📏 Unità di misura mancante» con una voce per
 *      descrizione + fornitore delle righe food & beverage senza unita' (vuota, «N/D», «ND»),
 *      su TUTTE le fatture, e nessuna delle righe che un'unita' ce l'hanno ne' delle altre
 *      macro (07/10); l'elenco si disegna solo all'apertura;
 *   2. la sottocategoria NON sposti i totali: macro e categoria restano quelle di prima;
 *   3. scegliere un'unita' mandi UNA richiesta { unita_man: [...] }, e le righe di quel
 *      prodotto (anche di un'altra fattura, scritto in un altro modo) diventino in quell'unita',
 *      mentre l'unita' della fattura resta su `umFatt`; la riga che un'unita' ce l'ha non cambia;
 *   4. «Togli» la riporti senza unita';
 *   5. l'API: permesso, forma dell'unita', transazione con audit, cancellazione con null.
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

const FORN = "PROVA UNITA SRL";
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  /* il seed non porta le macro: senza, ogni categoria finirebbe in FORNITURE GENERALI e
     nessuna riga sarebbe food & beverage. Si prendono dal config, come fa build_reale.js */
  const MC = require(path.join(ROOT, "config", "merceologia.json")).macro;
  DATA.merceologia = Object.assign({}, DATA.merceologia,
    { macro: { mappa: MC.mappa, ordine: MC.ordine, non_classificato: MC.non_classificato } });
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  /* via ogni riga del seed senza unita': l'elenco deve contenere solo le nostre */
  for (const f of DATA.acquisti) f.righe = f.righe.filter(r => !/^(|N\/?D)$/i.test(String(r.unita == null ? "" : r.unita).trim()));
  const compra = (g, desc, unita, qty, tot, forn, cat) => DATA.acquisti.push({ numero: desc + g, data: giorno(g),
    idSdi: "SDI-" + desc + "-" + g, fornitore: forn || FORN, totale: tot,
    righe: [{ prodotto: desc, categoria: cat || "Ortofrutta", sottocategoria: cat ? null : "Frutta", unita, qty, totale: tot }] });
  compra(10, "MELE GOLDEN", "N/D", 20, 40);
  compra(5, "mele  golden", "", 10, 22, "Prova Unita S.R.L.");   // stessa voce, scritta in un altro modo
  compra(4, "PERE ABATE", "ND", 6, 18);
  compra(200, "ARANCE TAROCCO", null, 30, 45);                       // fuori dal trimestre, dentro i 12 mesi
  compra(3, "MELE GOLDEN", "KG", 15, 33);                            // ha l'unita': non si tocca
  compra(6, "BICCHIERI CARTA", "N/D", 100, 12, null, "Materiali");   // non e' food & beverage
  compra(7, "RIGA MISTERIOSA", "N/D", 1, 9, null, "Non classificato");
  compra(8, "POLPO VERACE", "N/D", 5, 60, null, "Pesce");            // polpo: KG da solo (07/10)
  DATA.acquisti[DATA.acquisti.length - 1].righe[0].gruppo = "Polpo";
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const errori = [], inviati = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.fetch = (url, o) => {
      if (o && o.method === "POST") {
        const b = JSON.parse(o.body); inviati.push(b);
        const scritto = (b.unita_man || []).map(u => [u.descrizione, u.fornitore, u.unita]);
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
  const sub = () => D.querySelector("details[data-sub-um]");
  const righe = () => [...sub().querySelectorAll("tr")].filter(tr => tr.querySelector("select[data-ui]"));
  /* spesa e percentuale della riga (09/10 la riga dice anche le quantita', che con un'unita' scelta
     passano giustamente da «senza unità» a «kg») */
  const cifre = el => el ? txt(el.querySelector(".mt-e")) + " " + txt(el.querySelector(".mt-p")) : "";
  const testaMacro = () => cifre(D.querySelector("details[data-macro='" + w.MEDUZA.MACRO_NC + "'] > summary"));
  const testaFrutta = () => cifre(D.querySelector("details[data-cat='Ortofrutta'] > summary"));
  const s0 = sub();
  ok(!!s0 && s0.closest("details[data-cat='Non classificato']"), "«Unità di misura mancante» sta dentro Non classificato");
  if (!s0) return fine();
  ok(!s0.querySelector("select[data-ui]") && /si carica all'apertura/.test(txt(s0.querySelector("summary"))),
    "chiusa, l'elenco non e' ancora disegnato");
  s0.open = true;
  await dopo(30);
  const r0 = righe().map(txt);
  ok(r0.length === 2, "due voci: mele (due scritture, una voce), pere (" + r0.length + ")");
  ok(r0.some(t => /MELE GOLDEN/.test(t) && /2 righe/.test(t)), "le mele scritte in due modi sono UNA voce con 2 righe");
  ok(!r0.some(t => /ARANCE TAROCCO/.test(t)) && /trimestre: 2 da scegliere/.test(txt(s0.querySelector("summary"))),
    "D-140: l'elenco segue il periodo della barra (trimestre): le arance di 200 giorni fa non ci sono");
  const apriVero = w.MEDUZA_APRI_ARTICOLO, aperti = [];
  w.MEDUZA_APRI_ARTICOLO = q => { aperti.push(q); return apriVero(q); };
  const bPere = [...s0.querySelectorAll("button[data-ui-apri]")].find(b => /PERE ABATE/.test(txt(b)));
  if (bPere) bPere.click();
  w.MEDUZA_APRI_ARTICOLO = apriVero;
  const sch = D.getElementById("mdz-scheda-art-inner");
  ok(bPere && aperti.length === 1 && aperti[0].prodotto === "PERE ABATE" && sch && /PERE ABATE/.test(txt(sch)),
    "D-140: le pere nell'elenco si cliccano e aprono la loro scheda");
  const chiudi = sch && D.querySelector("[data-sa-chiudi], .sa-x");
  if (chiudi) chiudi.click();
  for (let p = s0; p; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
  D.querySelector("#per button[data-k='365']").click();
  await dopo(60);
  ok(sub() && sub().open && /12 mesi: 3 da scegliere/.test(txt(sub().querySelector("summary"))) && righe().some(tr => /ARANCE TAROCCO/.test(txt(tr))),
    "D-140: scelto «12 mesi» l'elenco si aggiorna da solo (arance comprese) e resta aperto");
  D.querySelector("#per button[data-k='90']").click();
  await dopo(60);
  ok(sub() && sub().open && /trimestre: 2 da scegliere/.test(txt(sub().querySelector("summary"))), "...e tornato al trimestre resta aperto, con due voci");
  ok(!r0.some(t => /BICCHIERI|MISTERIOSA/.test(t)), "solo food & beverage: fuori i materiali e i non classificati");
  const polpo = w.MEDUZA.righeIn({ from: "0000-01-01", to: "9999-12-31" }).find(r => r.prodotto === "POLPO VERACE");
  ok(polpo && polpo.unita === "KG" && polpo.umFatt === "N/D" && !polpo.umMan && !r0.some(t => /POLPO/.test(t)),
    "il polpo senza unita' e' in KG da solo, e non sta nell'elenco da scegliere");
  ok(/2 da scegliere/.test(txt(sub().querySelector("summary"))), "il titolo dice quante ne restano da scegliere");
  const tend = righe()[0].querySelector("select[data-ui]");
  const opz = [...tend.options].map(o => o.value);
  ok(opz[0] === "" && opz.slice(1, 4).join() === "KG,LT,PZ" && opz[4] === "__altra__" && opz.length === 5, "la tendina (D-209): «scegli», poi solo KG LT PZ e «Altra unità…» (" + opz.join() + ")");
  const selCat = [...D.querySelectorAll("select")].find(s => [...s.options].some(o => o.value.startsWith("sub:")));
  ok(selCat && [...selCat.options].some(o => o.value === "sub:Non classificato:Unità di misura mancante"),
    "si sceglie anche dalla tendina delle categorie");
  const mPrima = testaMacro(), fPrima = testaFrutta();

  const mele = righe().find(tr => /MELE GOLDEN/.test(txt(tr))).querySelector("select[data-ui]");
  mele.value = "KG"; mele.dispatchEvent(new w.Event("change", { bubbles: true }));
  await dopo(60);
  const b = inviati[0] && inviati[0].unita_man && inviati[0].unita_man[0];
  ok(b && b.unita === "KG" && b.fornitore && /MELE/i.test(b.descrizione) && Object.keys(inviati[0]).join() === "unita_man",
    "scelto KG: parte UNA richiesta con descrizione, fornitore e unita', e nient'altro");
  const R = w.MEDUZA.righeIn({ from: "0000-01-01", to: "9999-12-31" }).filter(r => /^mele\s+golden$/i.test(r.prodotto));
  ok(R.length === 3 && R.every(r => r.unita === "KG"), "tutte le righe delle mele ora sono in KG, anche quella scritta in minuscolo");
  ok(R.filter(r => r.umMan).length === 2 && R.find(r => r.umMan && r.umFatt === "N/D") && R.find(r => r.umMan && r.umFatt === ""),
    "l'unita' della fattura resta su umFatt, e la riga che KG ce l'aveva non e' segnata a mano");
  ok(w.MEDUZA.umNorm(w.MEDUZA.righeIn({ from: "0000-01-01", to: "9999-12-31" }).find(r => r.prodotto === "PERE ABATE").unita) === w.MEDUZA.UM_ND,
    "le pere, non scelte, restano senza unita'");
  ok(sub() && sub().open, "dopo il salvataggio l'elenco si riapre da solo");
  ok(/1 da scegliere, 1 assegnate a mano/.test(txt(sub().querySelector("summary"))), "il titolo si aggiorna: 1 da scegliere, 1 a mano");
  const t2 = righe().find(tr => /MELE GOLDEN/.test(txt(tr))).querySelector("select[data-ui]");
  ok(t2.value === "KG" && [...t2.options].some(o => /Togli/.test(o.textContent)), "la voce assegnata mostra KG e si puo' togliere");
  ok(testaMacro() === mPrima && testaFrutta() === fPrima, "i totali di Non classificato e di Ortofrutta non si muovono");
  ok(w.MEDUZA.unitaManuale("  Mele Golden", "prova unita srl") === "KG", "la scelta vale per descrizione e fornitore normalizzati");

  t2.value = "__togli__"; t2.dispatchEvent(new w.Event("change", { bubbles: true }));
  await dopo(60);
  ok(inviati[1] && inviati[1].unita_man[0].unita === null && /2 da scegliere/.test(txt(sub().querySelector("summary"))),
    "«Togli» manda unita' null e le mele tornano da scegliere");
  const R2 = w.MEDUZA.righeIn({ from: "0000-01-01", to: "9999-12-31" }).filter(r => /^mele\s+golden$/i.test(r.prodotto));
  ok(R2.filter(r => r.unita === "KG").length === 1 && !R2.some(r => r.umMan), "e le loro righe tornano come in fattura");
  await api();
  fine();
});

/* ------------------------------------------------------------- 5. l'API, con un database finto */
async function api() {
  const lib = p => path.join(ROOT, "api", "_lib", p);
  const finto = (f, exp) => { require.cache[f] = { id: f, filename: f, loaded: true, exports: exp }; };
  const query = [], audit = [];
  let sess = { utente: "prova", livello: 2, locale: "meduza", permessi: { contabili: true, prezzi_base: true } };
  let attuale = null;
  const cli = { query: async (sql, v) => {
    query.push([sql.replace(/\s+/g, " ").trim(), v]);
    if (/^SELECT unita FROM unita_manuale/.test(sql)) return { rows: attuale ? [{ unita: attuale }] : [] };
    if (/^SELECT descrizione, fornitore, unita FROM unita_manuale/.test(sql)) return { rows: [{ descrizione: "D", fornitore: "F", unita: "PZ" }] };
    return { rows: [] };
  } };
  finto(lib("auth.js"), Object.assign({}, require(lib("auth.js")), {
    config: () => ({ errore: null }), accesso: async () => ({ sess }) }));
  finto(lib("db.js"), { pool: () => cli, transazione: async (p, fn) => fn(cli) });
  finto(lib("audit.js"), Object.assign({}, require(lib("audit.js")), { scrivi: async (c, t, s, a) => audit.push(a) }));
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
  const H = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const chiama = async (method, body) => {
    const res = { statusCode: 0, h: {}, setHeader(k, v) { this.h[k] = v; }, end(b) { this.body = b; } };
    await H({ method, url: "/api/prezzi_base", headers: {}, body: body == null ? undefined : JSON.stringify(body) }, res);
    return { code: res.statusCode, j: res.body ? JSON.parse(res.body) : null };
  };
  const um = u => ({ unita_man: [{ descrizione: "MELE GOLDEN", fornitore: FORN, unita: u }] });
  let r = await chiama("GET");
  ok(r.code === 200 && JSON.stringify(r.j.unita_man) === JSON.stringify([["D", "F", "PZ"]]),
    "API GET: le unita' assegnate arrivano come [descrizione, fornitore, unita]");
  for (const brutta of ["Kg", "KG.", "ND", "", "CHILOGRAMMI"]) {
    r = await chiama("POST", um(brutta));
    ok(r.code === 400, "API: «" + brutta + "» non e' un'unita' scritta come il payload le scrive (400)");
  }
  sess = { utente: "prova", livello: 2, locale: "meduza", permessi: { contabili: true, prezzi_base: false } };
  r = await chiama("POST", um("KG"));
  ok(r.code === 403, "API: senza il permesso dei prezzi base si rifiuta (403)");
  sess = { utente: "prova", livello: 2, locale: "meduza", permessi: { contabili: true, prezzi_base: true } };
  query.length = 0;
  r = await chiama("POST", um("KG"));
  ok(r.code === 200 && r.j.scritto[0][2] === "KG"
    && query.find(q => /^INSERT INTO unita_manuale/.test(q[0]))[1].join("|") === ["meduza", "MELE GOLDEN", FORN, "KG", "prova"].join("|"),
    "API: l'unita' si scrive con tenant, descrizione, fornitore, unita' e chi");
  ok(audit.length === 1 && audit[0].entita === "unita_manuale" && audit[0].azione === "crea"
    && audit[0].campi.unita.da === null && audit[0].campi.unita.a === "KG", "API: il registro modifiche dice chi, cosa e da→a");
  attuale = "KG"; query.length = 0;
  r = await chiama("POST", um(null));
  ok(r.code === 200 && query.some(q => /^DELETE FROM unita_manuale/.test(q[0])) && audit[1] && audit[1].azione === "cancella",
    "API: unita' null cancella la riga e lo registra");
  r = await chiama("POST", um("KG"));
  ok(audit.length === 2, "API: riscrivere la stessa unita' non sporca il registro");
}

function fine() {
  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
}
