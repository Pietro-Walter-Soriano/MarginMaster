#!/usr/bin/env node
/* MEDUZA · check_veloce.js — velocita' senza perdere informazioni (D-116, 11/10).
 *
 *   python scripts/seed.py && node scripts/web_guscio.js && node scripts/check_veloce.js
 *
 * Richiesta del cliente: «migliora i punti piu' pesanti: caricamenti efficienti, senza lag, senza lunghe
 * attese o blocchi; MAI omettere o perdere le informazioni, solo ottimizzarne il caricamento in memoria».
 * Le misure stanno in DECISIONS.md (D-116, banco in tmp/perf). Qui si pretende che ogni ottimizzazione
 * NON cambi cio' che si legge:
 *   1. numeri ed euro scritti carattere per carattere come prima (formattatori riusati);
 *   2. l'albero di Articoli ricordato per il periodo, e rifatto quando una scelta a mano lo cambia;
 *   3. Acquisti: le prime 150 righe per spesa, «Mostra tutti» le mette tutte, i totali su tutte;
 *   4. Tutte le variazioni: 150 righe in pagina, la ricerca sceglie su TUTTE (conteggio, «Mostra tutti
 *      i N trovati», la ricerca unica conta tutte le righe trovate);
 *   5. Benchmark: ogni micro-categoria resta elencata coi suoi numeri, le righe oltre il tetto arrivano
 *      col tasto; una ricerca larga apre le prime categorie e dice quante altre ce ne sono;
 *   6. le ricerche digitate partono quando si smette di scrivere, quelle scritte dal codice subito;
 *   7. quadranti del Cruscotto: la tela si misura una volta, il fondo si disegna una volta;
 *   8. intestazioni ferme: si misurano solo le tabelle che si vedono;
 *   9. avvio: /app.js e /api/prezzi_base partono insieme a /api/dati, e senza /app.js anticipato si torna
 *      allo <script src> di prima.
 * Le righe sono inventate qui: non c'e' nessun dato del cliente.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
const guscio = path.join(ROOT, "private", "cruscotto.html");
if (!fs.existsSync(file) || !fs.existsSync(guscio)) {
  console.error("mancano dist/meduza-cruscotto.html o private/cruscotto.html: python scripts/seed.py && node scripts/web_guscio.js");
  process.exit(1);
}
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const pausa = ms => new Promise(r => setTimeout(r, ms));
const tx = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";

/* ------------------------------------------------------------- i dati di prova */
const MC = require(path.join(ROOT, "config", "merceologia.json")).macro;
let DATA0 = null;
const html = fs.readFileSync(file, "utf8").replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  DATA.merceologia = Object.assign({}, DATA.merceologia, { macro: { mappa: MC.mappa, ordine: MC.ordine, non_classificato: MC.non_classificato } });
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  let nf = 0;
  const compra = (g, forn, desc, cat, sub, grp, p, qty) => DATA.acquisti.push({ numero: "V" + (++nf), data: giorno(g),
    idSdi: "SDI-V-" + nf, fornitore: forn, totale: p * qty,
    righe: [{ prodotto: desc, categoria: cat, sottocategoria: sub, gruppo: grp, unita: "PZ", qty, totale: p * qty }] });
  /* Materiali: 8 micro-categorie da 40 prodotti, spesa decrescente da G1 a G8 (320 prodotti in una categoria) */
  for (let g = 1; g <= 8; g++) for (let i = 1; i <= 40; i++)
    compra(3 + (i % 20), "CARTA PROVA SRL", "BICCHIERE PROVA G" + g + " N" + i, "Materiali", "Monouso e packaging", "G" + g, 1 + (9 - g), 10);
  /* Bevande: 200 prodotti in una micro-categoria */
  for (let i = 1; i <= 200; i++) compra(4 + (i % 20), "BIBITE PROVA SPA", "ACQUA PROVA N" + i, "Bevande", "Acqua", "Acqua minerale", 0.5, 24);
  /* 400 serie del notturno: 300 «SERIE ALERT», 100 «ALTRA VOCE» */
  const al = [];
  for (let i = 1; i <= 400; i++) al.push({ prodotto: (i <= 300 ? "SERIE ALERT N" : "ALTRA VOCE N") + i, fornitore: "FORNITORE ALERT",
    unita: "KG", categoria: "Ortofrutta", prezzo_iniziale: 1, prezzo_attuale: 1.1, data_iniziale: giorno(30), data: giorno(2),
    forniture: 2, euro_periodo: 100 + i, impatto_euro: 10 + i / 10, storia: [], cambi: 1, attivo: true, giorni_da_ultimo: 2,
    scostamento_pct: 10, severita: "media", qty_iniziale: 1, qty_attuale: 1, um_mancante: false });
  DATA.alert_prezzi = al;
  /* D-128: «Tutte le variazioni» si rifa' dalle righe del periodo: ogni serie ha i suoi due acquisti,
     1 → 1,1 €/KG, con le quantita' che danno la stessa spesa (100 + i) e lo stesso impatto (10%). Senza
     categoria: fuori dal Benchmark, cosi' la ricerca unica le trova in una sezione sola, come prima */
  for (const [g, p] of [[30, 1], [2, 1.1]]) {
    const righe = al.map(x => { const q = x.euro_periodo / 2.1; return { prodotto: x.prodotto, categoria: null, unita: "KG", qty: q, totale: p * q }; });
    DATA.acquisti.push({ numero: "V" + (++nf), data: giorno(g), idSdi: "SDI-V-" + nf, fornitore: "FORNITORE ALERT",
      totale: righe.reduce((s, r) => s + r.totale, 0), righe });
  }
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  DATA0 = DATA;
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

function apri(pagina, opz) {
  opz = opz || {};
  const errori = [], conta = { cw: 0, img: 0, rect: 0 };
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const dom = new JSDOM(pagina, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, url: "http://127.0.0.1/",
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : k === "drawImage" ? () => { conta.img++; }
        : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      Object.defineProperty(w.HTMLCanvasElement.prototype, "clientWidth", { configurable: true, get() { conta.cw++; return 240; } });
      const gbr = w.Element.prototype.getBoundingClientRect;
      w.HTMLTableElement.prototype.getBoundingClientRect = function () { conta.rect++; return gbr.call(this); };
      w.Element.prototype.scrollIntoView = noop;
      if (opz.fetch) w.fetch = opz.fetch(w);
      else w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
    } });
  return new Promise(r => dom.window.addEventListener("load", () => r({ w: dom.window, D: dom.window.document, errori, conta })));
}

(async () => {
  const { w, D, errori, conta } = await apri(html);
  const M = w.MEDUZA;

  /* ------------------------------------------------------------- 1. numeri */
  const vecchio = (v, a, b) => v.toLocaleString("it-IT", { minimumFractionDigits: a, maximumFractionDigits: b });
  const valori = [0, -0, 1, -1, 0.5, 1.005, 2.675, 0.125, 1234567.891, -9876.54321, 1e-7, 99.995, 1e9 + 0.5];
  let uguali = true, prova = "";
  for (const v of valori) for (const [a, b] of [[0, 0], [1, 1], [2, 2], [3, 3], [0, 1], [0, 2], [2, 4]]) {
    const atteso = vecchio(v, Math.min(a, 2), Math.min(b, 2));   // MAI piu' di 2 decimali (29/10)
    if (M.nfmt(v, a, b) !== atteso) { uguali = false; prova = v + " " + a + "/" + b + ": " + M.nfmt(v, a, b) + " ≠ " + atteso; }
  }
  ok(uguali, "numeri ed euro: lo stesso testo di toLocaleString, carattere per carattere" + (prova ? " (" + prova + ")" : ""));
  ok(M.eur(1234.5, 2) === vecchio(1234.5, 2, 2) + " €" && M.num(12.3456, 3) === vecchio(12.3456, 2, 2) && M.eur(null) === "—"
    && M.num("12") === "12", "eur e num come prima, anche con null e con un testo");

  /* ------------------------------------------------------------- 2. albero ricordato */
  const r = M.range(0), a1 = M.merceoAgg(r), a2 = M.merceoAgg(r);
  M.pesoManualeScritto([]);                     // una scelta a mano (vuota) rifa' i conti
  const a3 = M.merceoAgg(r);
  ok(a1 === a2 && a3 !== a1 && JSON.stringify(a3.map(c => [c.k, c.tot, c.n])) === JSON.stringify(a1.map(c => [c.k, c.tot, c.n])),
    "l'albero del periodo si ricorda, e una scelta a mano lo rifa' (stessi totali)");

  /* ------------------------------------------------------------- 3. Acquisti */
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='acquisti']").click();
  const sA = () => D.getElementById("s-acquisti");
  const righeA = () => sA().querySelectorAll("table.rsp tbody tr").length;
  const testa = tx(sA().querySelector(".sd"));
  const bA = D.getElementById("a-tutti");
  ok(righeA() === 150 && bA && /^Mostra tutti i \d+/.test(tx(bA)) && /Se ne vedono i primi 150 per spesa, su \d+/.test(tx(bA.parentElement)),
    "Acquisti: 150 righe per spesa e «Mostra tutti i N» (" + righeA() + ", «" + tx(bA) + "»)");
  const nTot = +tx(bA).match(/(\d[\d.]*)$/)[1].replace(/\./g, "");
  bA.click();
  ok(righeA() === nTot && tx(sA().querySelector(".sd")) === testa && /Mostra solo i primi 150/.test(tx(D.getElementById("a-tutti"))),
    "«Mostra tutti»: tutte le " + nTot + " righe, e la testata coi totali non cambia");
  D.getElementById("a-tutti").click();

  /* ------------------------------------------------------------- 4. Tutte le variazioni */
  D.querySelector("#nav button[data-t='alert']").click();
  const sv = () => D.getElementById("al-var");
  sv().open = true;
  await pausa(30);
  const righeV = () => [...sv().querySelectorAll("tbody tr[data-fq]")];
  const bV = () => sv().querySelector("button[data-lunga-tutti]");
  ok(righeV().length === 150 && bV() && tx(bV()) === "Mostra tutti i 400 prodotti",
    "Variazioni: 150 righe in pagina su 400, e «Mostra tutti i 400 prodotti»");
  const qV = sv().querySelector(".al-filtro [data-filtro-q]");
  qV.value = "serie alert"; qV.dispatchEvent(new w.Event("input"));
  ok(righeV().length === 150 && righeV().every(tr => /SERIE ALERT/.test(tr.textContent))
    && tx(sv().querySelector("[data-filtro-n]")) === "300 di 400" && tx(bV()) === "Mostra tutti i 300 trovati",
    "la ricerca sceglie su tutte: «300 di 400», 150 in pagina, «Mostra tutti i 300 trovati»");
  ok(/spesa/.test(tx(sv().querySelector("[data-vista-som]"))) && /impatto/.test(tx(sv().querySelector("[data-vista-som]"))),
    "spesa e impatto della vista sommano tutte le 300 trovate");
  const somma300 = DATA0.alert_prezzi.slice(0, 300).reduce((s, x) => s + x.euro_periodo, 0);
  ok(tx(sv().querySelector("[data-vista-som]")).indexOf(M.eur(somma300)) >= 0, "...esattamente: spesa " + M.eur(somma300));
  bV().click();
  ok(righeV().length === 300 && tx(bV()) === "Mostra solo i primi 150", "«Mostra tutti»: le 300 trovate, tutte in pagina");
  bV().click();
  const th = sv().querySelector("thead th");
  th.click();
  ok(righeV().length === 150 && /ALERT N1\b|ALERT N10\b|ALERT N100\b/.test(righeV()[0].textContent),
    "ordinare per nome riordina fra tutte le trovate, non fra le 150 in pagina (" + tx(righeV()[0].cells[0]).slice(0, 20) + ")");
  qV.value = ""; qV.dispatchEvent(new w.Event("input"));
  /* la ricerca unica conta TUTTE le righe trovate, anche quelle oltre le 150 */
  const gq = D.getElementById("al-cerca");
  gq.value = "serie alert"; gq.dispatchEvent(new w.Event("input"));
  ok(/^300 righe in 1 sezione$/.test(tx(D.getElementById("al-cerca-n"))), "la ricerca unica conta tutte le 300 righe (" + tx(D.getElementById("al-cerca-n")) + ")");

  /* ------------------------------------------------------------- 6. ricerche digitate */
  gq.value = "altra voce";
  gq.oninput({ isTrusted: true });              // come una lettera scritta da tastiera
  const subito = tx(D.getElementById("al-cerca-n"));
  await pausa(260);
  ok(subito === "300 righe in 1 sezione" && /^100 righe in 1 sezione$/.test(tx(D.getElementById("al-cerca-n"))),
    "scrivendo da tastiera la ricerca parte quando si smette (prima «" + subito + "», poi «" + tx(D.getElementById("al-cerca-n")) + "»)");
  gq.value = ""; gq.dispatchEvent(new w.Event("input"));

  /* ------------------------------------------------------------- 5. Benchmark */
  const sb = D.getElementById("al-bench");
  sb.open = true;
  await pausa(20);
  const cat = nome => [...sb.querySelectorAll("details.bn-cat")].find(d => tx(d.querySelector(".bn-cat-t b")) === nome);
  cat("Materiali").open = true;
  await pausa(30);
  const corpoMat = () => cat("Materiali").querySelector(".bn-cat-b");
  const gruppi = [...corpoMat().querySelectorAll("tr.bn-grp")].map(tr => tx(tr));
  const righeMat = corpoMat().querySelectorAll("tr[data-fq]").length;
  const bott = [...corpoMat().querySelectorAll("button[data-bn-tutte]")].map(tx);
  ok(gruppi.length === 8 && gruppi.every(t => /40 prodotti · spesa/.test(t)) && righeMat === 200,
    "Materiali: tutte le 8 micro-categorie elencate coi loro numeri, 200 righe in pagina (" + righeMat + ")");
  ok(bott.length === 3 && bott.every(t => t === "Mostra i 40 prodotti") && /G6/.test(gruppi[5]) && /G1/.test(gruppi[0]),
    "le 3 micro-categorie oltre il tetto (5 × 40 = 200) hanno «Mostra i 40 prodotti», nell'ordine di spesa (" + bott.length + ")");
  corpoMat().querySelector("button[data-bn-tutte]").click();
  ok(corpoMat().querySelectorAll("tr[data-fq]").length === 240, "un clic: le 40 righe di quella micro-categoria arrivano");
  cat("Materiali").open = false;               // richiusa: la scelta di chi legge vale, qui si prova la ricerca
  await pausa(30);
  const qb = D.getElementById("bn-q");
  qb.value = "prova"; qb.dispatchEvent(new w.Event("input"));
  const avv = sb.querySelector("[data-bn-chiuse]");
  ok(cat("Bevande") && cat("Bevande").open && cat("Materiali") && !cat("Materiali").open
    && /Trovati in 2 categorie: 1 aperta, l'altra si apre con un clic/.test(tx(avv))
    && /^520 di /.test(tx(sb.querySelector(".bn-barra [data-filtro-n]"))),
    "ricerca larga: si apre la prima categoria, l'altra resta chiusa e si dice, e si contano tutte le 520");
  qb.value = "prov"; qb.oninput({ isTrusted: true });
  const vis0 = tx(sb.querySelector(".bn-barra [data-filtro-n]"));
  await pausa(260);
  ok(vis0 === tx(sb.querySelector(".bn-barra [data-filtro-n]")) && D.getElementById("bn-sug") != null,
    "nel Benchmark le righe aspettano che si smetta di scrivere");
  qb.value = ""; qb.dispatchEvent(new w.Event("input"));

  /* ------------------------------------------------------------- 7. quadranti */
  conta.cw = 0; conta.img = 0;
  D.querySelector("#nav button[data-t='cockpit']").click();
  await pausa(1200);                            // l'animazione dura 900 ms
  const tele = D.querySelectorAll("#s-cockpit canvas").length;
  ok(tele > 0 && conta.cw <= tele && conta.img >= tele * 10,
    "Cruscotto: la tela si misura una volta (" + conta.cw + " letture per " + tele + " quadranti), il fondo si ricopia (" + conta.img + " copie)");
  ok([...D.querySelectorAll("#s-cockpit canvas")].every(c => !c.id.startsWith("g-") || c._fondo), "ogni quadrante ha il suo fondo disegnato una volta");

  /* ------------------------------------------------------------- 8. intestazioni ferme */
  D.querySelector("#nav button[data-t='referenze']").click();
  await pausa(40);
  D.querySelector("#nav button[data-t='alert']").click();
  await pausa(40);
  conta.rect = 0;
  w.dispatchEvent(new w.Event("scroll"));
  await pausa(40);
  const tutte = D.querySelectorAll("table.rsp").length;
  const viste = [...D.querySelectorAll("section.on table.rsp")].filter(t => t.tHead && !t.closest("details:not([open])")).length;
  ok(tutte > viste && conta.rect <= viste, "intestazioni ferme: misurate " + conta.rect + " tabelle, quelle che si vedono (" + viste
    + "), non tutte le " + tutte + " del documento");
  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));

  /* ------------------------------------------------------------- 9. avvio */
  await avvio();
  fine();
})().catch(e => { console.error(e); process.exit(1); });

async function avvio() {
  const { appJs } = require(path.join(ROOT, "scripts", "bundle.js"));
  const APP = appJs(ROOT);
  const pagina = fs.readFileSync(guscio, "utf8");
  const datiS = JSON.parse(JSON.stringify(DATA0));
  datiS.meta.fonte = datiS.meta.fonte || "prova";
  const prova = async conApp => {
    const ord = [];
    const t0 = Date.now();
    const risp = (status, corpo, testo) => ({ status, ok: status >= 200 && status < 300, headers: { get: () => null },
      json: () => Promise.resolve(JSON.parse(JSON.stringify(corpo))), text: () => Promise.resolve(testo) });
    const p = await apri(pagina, { fetch: () => url => {
      const u = String(url);
      ord.push([u.split("?")[0], Date.now() - t0]);
      if (u.startsWith("/api/dati")) return new Promise(f => setTimeout(() => f(risp(200, datiS)), 150));
      if (u.startsWith("/api/prezzi_base")) return Promise.resolve(risp(200, { prezzi: {}, unita: {}, note: {} }));
      if (u === "/app.js" && conApp) return Promise.resolve(risp(200, null, APP));
      return Promise.resolve(risp(404, { errore: "no" }));
    } });
    for (let i = 0; i < 100 && !(p.w.MEDUZA || p.D.querySelector("script[src='/app.js']")); i++) await pausa(20);
    return Object.assign(p, { ord });
  };
  const a = await prova(true);
  const t = k => (a.ord.find(x => x[0] === k) || [null, 1e9])[1];
  ok(t("/app.js") < 100 && t("/api/prezzi_base") < 100 && t("/api/dati") < 100,
    "avvio: /app.js, /api/prezzi_base e /api/dati partono insieme (" + a.ord.map(x => x[0] + "@" + x[1]).join(", ") + ")");
  const inl = [...a.D.querySelectorAll("script:not([src])")].find(s => /sourceURL=http:\/\/127\.0\.0\.1\/app\.js\s*$/.test(s.textContent));
  ok(a.w.MEDUZA && a.D.querySelector("#nav button") && inl && !a.D.querySelector("script[src='/app.js']") && !a.errori.length,
    "il codice anticipato parte quando arrivano i dati, col nome /app.js negli errori, senza errori"
      + (a.errori.length ? ": " + a.errori.slice(0, 2).join(" | ") : ""));
  const b = await prova(false);
  ok(!!b.D.querySelector("script[src='/app.js']"), "se /app.js anticipato non arriva, si torna allo <script src> di prima");
}

function fine() {
  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
}
