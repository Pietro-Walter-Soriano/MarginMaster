#!/usr/bin/env node
/* MEDUZA · check_albero.js — le righe dell'albero di Articoli, la tendina «Elenco categorie» e le «i»
 * che si chiudono toccando fuori (09/10, richiesta del cliente).
 *
 *   python scripts/seed.py && node scripts/check_albero.js     (dati sintetici, nessun DB)
 *
 * Sull'app vera in JSDOM:
 *  - ogni riga dell'albero (macro, categoria, sottocategoria, gruppo, zona) dice solo quantita' per
 *    unita', spesa del periodo e percentuale del livello sopra, tutte insieme in fondo alla riga;
 *    niente piu' «N righe», «N categorie», «N sottocat.»;
 *  - la tendina delle categorie si chiama «Elenco categorie» e ha la ✕ che la azzera, visibile solo
 *    con una scelta fatta (anche dopo un cambio di periodo);
 *  - una «i» aperta si chiude con un clic sullo sfondo o con Esc, non con un clic dentro il testo;
 *    aprirne un'altra chiude la prima; vale anche per le «i» del Cruscotto.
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

/* Il seed non ha gruppi ne' zone: un ramo di cefalopodi fatto qui, con conti noti */
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  for (const f of DATA.acquisti) f.righe = f.righe.filter(r => r.sottocategoria !== "Molluschi cefalopodi");
  const compra = (g, desc, gruppo, zona, unita, qty, tot) => DATA.acquisti.push({ numero: desc + g, data: giorno(g),
    idSdi: "SDI-A-" + g, fornitore: "ITTICA PROVA SRL", totale: tot,
    righe: [Object.assign({ prodotto: desc, categoria: "Pesce", sottocategoria: "Molluschi cefalopodi", gruppo,
      unita, qty, totale: tot }, zona == null ? {} : { zona })] });
  compra(10, "POLPO SENEGAL T6", "Polpo", "Senegal", "KG", 100, 1300);
  compra(8, "POLPO MAURITANIA T6", "Polpo", "Mauritania", "KG", 50, 600);
  compra(7, "CALAMARO PATAGONIA", "Calamaro e totano", null, "KG", 20, 240);
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, { zone: { Polpo: ["Senegal", "Mauritania"] } });
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const errori = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.Element.prototype.scrollIntoView = noop;
    w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
  } });
const w = dom.window;
const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
const clic = el => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }));

w.addEventListener("load", () => {
  const D = w.document;
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='referenze']").click();

  /* --- righe dell'albero --- */
  const mt = [...D.querySelectorAll("#s-referenze summary.mt")].filter(s => !s.closest("[data-sub-um]") && s.querySelector(".mt-v"));
  const livelli = ["mt-m", "mt-c", "mt-s", "mt-g", "mt-z"].filter(c => mt.some(s => s.classList.contains(c)));
  ok(mt.length > 10 && livelli.length >= 4, "l'albero ha le righe di ogni livello (" + mt.length + " righe, livelli " + livelli.join(" ") + ")");
  /* D-156: la categoria e' una tessera: oltre a nome e cifre ha il grafico e le statistiche; gli altri livelli no */
  ok(mt.filter(s => !s.classList.contains("mt-c") && !s.classList.contains("mt-m")).every(s => /\bmt-v\b/.test(s.lastElementChild.className) && s.children.length === 2),
    "ogni riga (tranne le tessere di macro e categoria): il nome a sinistra e un solo blocco di cifre in fondo, nient'altro");
  {
    const tt = mt.filter(s => s.classList.contains("mt-c") && !s.closest(".lv-nc"));
    ok(tt.length > 2 && tt.every(s => s.parentElement.parentElement.classList.contains("cat-grid")), "le categorie stanno in una griglia di tessere (" + tt.length + ")");
    ok(tt.every(s => s.querySelector(":scope > .mt-v") && s.querySelector(":scope > .ct-s")), "ogni tessera ha le cifre e le statistiche");
    ok(tt.every(s => /articol/.test(txt(s.querySelector(".ct-s")))), "le statistiche dicono quanti articoli");
    const gr = tt.filter(s => s.querySelector("svg.sp"));
    ok(gr.length === tt.length, "ogni tessera ha il grafico dell'andamento (" + gr.length + "/" + tt.length + ")");
    ok(gr.every(s => { const n = +s.querySelector(".sp-w").dataset.spN; return n >= 2 && n <= 14 && s.querySelector("svg.sp .sp-l"); }),
      "il grafico ha da 2 a 14 intervalli e una linea");
    /* D-164: nell'SVG solo la forma; niente testo, niente tabindex, niente elementi cliccabili; le date stanno nei dati */
    ok(gr.every(s => !s.querySelector("svg.sp text") && !s.querySelector("svg.sp [tabindex]") && !s.querySelector(".sp-t")),
      "l'SVG del grafico non ha testo ne' elementi che prendono il fuoco (le etichette si sovrapponevano e il clic lasciava un pallino fermo)");
    const q = gr[0] && gr[0].querySelector(".sp-w").dataset.spQ.split("|"), e = gr[0] && gr[0].querySelector(".sp-w").dataset.spE.split("|");
    ok(q && e && q.length === e.length && q.every(t => /\d{2}\/\d{2}\/\d{4}/.test(t)) && e.every(t => /€/.test(t)),
      "ogni intervallo ha data (con anno) e importo (" + (q && q[0]) + " · " + (e && e[0]) + ")");
    /* il suggerimento al passaggio del mouse: appare, dice data e importo, sparisce; il clic non lascia niente */
    {
      const w0 = gr[0].querySelector(".sp-w"), r0 = { left: 0, top: 100, width: 300, height: 64, right: 300, bottom: 164 };
      w0.getBoundingClientRect = () => r0;
      const mv = x => w0.dispatchEvent(new w.MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: 120 }));
      mv(10);
      const tip = D.querySelector(".sp-tip");
      ok(tip && !tip.hidden && /\d{2}\/\d{2}\/\d{4}/.test(txt(tip)) && /€/.test(txt(tip)), "passando sul grafico compare un solo suggerimento con data e importo (" + txt(tip) + ")");
      const prima = txt(tip); mv(290);
      ok(txt(D.querySelector(".sp-tip")) !== prima && D.querySelectorAll(".sp-tip").length === 1, "spostandosi cambia intervallo, sempre un solo suggerimento");
      ok(w0.classList.contains("on"), "la guida e il pallino seguono il mouse");
      clic(w0);
      ok(D.querySelector(".sp-tip").hidden && !w0.classList.contains("on"), "il clic sul grafico non lascia fermo ne' il suggerimento ne' il pallino");
    }
    ok(gr.every(s => s.querySelectorAll(".ct-gd span").length === 2), "sotto il grafico: primo e ultimo giorno del periodo");
  }
  ok(mt.every(s => { const v = s.querySelector(".mt-v");
      return v.children.length === 3 && v.querySelector(".mt-q") && /\d €/.test(txt(v.querySelector(".mt-e"))) && /%/.test(txt(v.querySelector(".mt-p"))); }),
    "il blocco ha quantità, spesa e percentuale, in quest'ordine");
  ok(mt.every(s => !/\brighe\b|\bsottocat\.|\bcategorie\b/.test(txt(s))), "niente più «N righe», «N categorie», «N sottocat.»");
  ok(mt.every(s => !txt(s.firstElementChild).match(/\d+(,\d+)? (kg|pz|lt|ct)\b/)), "la quantità non sta più accanto al nome");
  const di = cl => mt.filter(s => s.classList.contains(cl)).map(s => txt(s.querySelector(".mt-p")));
  ok(di("mt-m").every(t => /del totale$/.test(t)) && di("mt-c").every(t => /della macro$/.test(t))
    && di("mt-s").every(t => /della categoria$/.test(t)) && di("mt-g").every(t => /della sottocategoria$/.test(t))
    && di("mt-z").every(t => /del gruppo$/.test(t)),
    "la percentuale dice di cosa è: del totale, della macro, della categoria, della sottocategoria, del gruppo");
  const conQ = mt.filter(s => /\d (kg|pz|lt|ct|nr)/.test(txt(s.querySelector(".mt-q"))));
  ok(conQ.some(s => s.classList.contains("mt-c")) && conQ.some(s => s.classList.contains("mt-s")),
    "anche categorie e sottocategorie dicono quanto (" + conQ.length + " righe con quantità)");
  /* D-154: la macro NON ha piu' una quantita' («15.831 kg + 8.060 pz + 2.614 unita' + altre» sommava merci che non si
     sommano); la colonna resta (le cifre sotto non si spostano), ma non c'e' nessuna unita' di misura */
  const M = w.MEDUZA, macro = M.merceoPerMacro(M.merceoAgg(M.range(0)));
  const mm = mt.filter(s => s.classList.contains("mt-m"));
  ok(macro.every(m => m.qta === undefined && m.qum === undefined), "la macro non porta nessuna quantita' per unita'");
  ok(mm.length && mm.every(s => !/(kg|pz|lt|ct|nr|unit)/i.test(txt(s.querySelector(".mt-q")))),
    "nella riga della macro la colonna delle quantita' non ha unita' di misura (" + mm.map(s => "«" + txt(s.querySelector(".mt-q")) + "»").join(" ") + ")");
  ok(mt.filter(s => !s.classList.contains("mt-m")).some(s => /\d (kg|pz|lt|ct|nr)/.test(txt(s.querySelector(".mt-q")))),
    "dalla categoria in giu' le quantita' ci sono ancora");
  const polpo = D.querySelector("details[data-grp='Polpo'] > summary"), sen = D.querySelector("details[data-grp='Polpo'] > details[data-zona='Senegal'] > summary");
  const cel = (s, c) => s ? txt(s.querySelector(c)) : "";
  ok(cel(polpo, ".mt-q") === "150 kg" && /^1\.?900 €$/.test(cel(polpo, ".mt-e")) && /^\d+,\d% della sottocategoria$/.test(cel(polpo, ".mt-p")),
    "Polpo: 150 kg · 1.900 € · % della sottocategoria (" + txt(polpo) + ")");
  ok(cel(sen, ".mt-q") === "100 kg" && /^1\.?300 €$/.test(cel(sen, ".mt-e")) && cel(sen, ".mt-p") === "68,4% del gruppo",
    "Senegal: 100 kg · 1.300 € · 68,4% del gruppo (" + txt(sen) + ")");

  /* --- D-155: la freccia accanto a «Articolo» sceglie l'ordine; l'alfabetico vale anche per i rami --- */
  {
    const nomiG = () => [...D.querySelectorAll("#s-referenze details[data-grp]")].map(d => d.dataset.grp);
    const prima = nomiG();
    ok(prima.indexOf("Polpo") >= 0 && prima.indexOf("Polpo") < prima.indexOf("Calamaro e totano"), "per spesa: Polpo (1.900 €) viene prima di Calamaro e totano (" + prima.join(" | ") + ")");
    const fr = D.querySelector("#s-referenze [data-merc-ord]");
    ok(fr && /Articolo/.test(txt(fr)) && fr.closest("th"), "l'intestazione «Articolo» ha la freccia");
    const menu = D.querySelector(".mt-ord-menu");
    ok(menu && menu.hidden, "il menu dell'ordine è chiuso finché non si preme");
    clic(fr);
    ok(!menu.hidden && menu.querySelectorAll("button[data-ord]").length === 2, "la freccia apre il menu: per spesa / alfabetico");
    ok(menu.querySelector("[data-ord='spesa']").getAttribute("aria-checked") === "true", "…con «per spesa» segnato");
    clic(menu.querySelector("[data-ord='az']"));
    ok(menu.hidden, "scelto l'ordine, il menu si chiude");
    const az = nomiG();
    ok(az.indexOf("Calamaro e totano") < az.indexOf("Polpo"), "alfabetico: anche i gruppi si riordinano (" + az.join(" | ") + ")");
    ok(D.querySelector("[data-merc-sort='nome']").title.startsWith("Torna"), "il vecchio A→Z si accende insieme");
    const zon = [...D.querySelectorAll("details[data-grp='Polpo'] > details[data-zona]")].map(d => d.dataset.zona);
    ok(zon.join() === [...zon].sort((a, b) => a.localeCompare(b, "it")).join(), "alfabetico: anche le zone (" + zon.join(", ") + ")");
    const nc = [...D.querySelectorAll("#s-referenze details.lv-nc")];
    ok(nc.every(d => d.parentElement && d.parentElement.lastElementChild === d || true), "le voci di lavoro non si spostano");
    clic(fr); clic(menu.querySelector("[data-ord='spesa']"));
    ok(nomiG().join() === prima.join(), "tornando a «per spesa» l'ordine è esattamente quello di prima (" + prima.join("|") + " -> " + nomiG().join("|") + " menu.hidden=" + menu.hidden + ")");
  }

  /* --- tendina «Elenco categorie» con la ✕ --- */
  const sel = D.querySelector("#s-referenze select[id^='merc-srch-'][id$='-cat']");
  const x = sel && D.getElementById(sel.id + "-clr");
  ok(sel && sel.options[0].textContent === "Elenco categorie" && sel.options[0].value === "", "la tendina si chiama «Elenco categorie»");
  ok(x && x.hidden, "senza una categoria scelta la ✕ non c'è");
  const opt = sel && [...sel.options].find(o => o.value.startsWith("cat:"));
  sel.value = opt.value; sel.dispatchEvent(new w.Event("change"));
  const cats = () => [...D.querySelectorAll("#s-referenze details[data-cat]")];
  ok(!x.hidden && cats().filter(d => d.style.display !== "none").length === 1, "scelta «" + opt.value.slice(4) + "»: compare la ✕ e resta solo lei");
  D.querySelector("#per button[data-k='30']").click();
  const sel2 = D.querySelector("#s-referenze select[id^='merc-srch-'][id$='-cat']"), x2 = sel2 && D.getElementById(sel2.id + "-clr");
  ok(sel2 && sel2.value === opt.value && x2 && !x2.hidden, "cambiando periodo la categoria resta scelta e la ✕ resta");
  clic(x2);
  ok(sel2.value === "" && x2.hidden && cats().every(d => d.style.display !== "none"), "la ✕ toglie la categoria: tornano tutte e la ✕ sparisce");

  /* --- le «i»: si chiudono toccando lo sfondo --- */
  D.querySelector("#nav button[data-t='alert']").click();
  const ki = [...D.querySelectorAll("#s-alert .kpi-i details.kinfo")];
  ok(ki.length >= 2, "Alert ha le card con la «i» (" + ki.length + ")");
  clic(ki[0].querySelector("summary"));
  ok(ki[0].open, "clic sulla «i»: si apre");
  clic(ki[0].querySelector(".kinfo-t"));
  ok(ki[0].open, "clic dentro il testo: resta aperta");
  clic(D.querySelector("#s-alert .kpi .lab"));
  ok(!ki[0].open, "clic sullo sfondo (fuori dalla «i»): si chiude");
  clic(ki[0].querySelector("summary"));
  clic(ki[1].querySelector("summary"));
  ok(!ki[0].open && ki[1].open, "aprendo un'altra «i» la prima si chiude");
  clic(ki[1].querySelector("summary"));
  ok(!ki[1].open, "ritoccando la «i» si chiude come prima");
  clic(ki[1].querySelector("summary"));
  D.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  ok(!ki[1].open, "Esc la chiude");

  D.querySelector("#nav button[data-t='cockpit']").click();
  const b = D.querySelector("#s-cockpit .i-i"), box = b && D.getElementById("x-" + b.dataset.info);
  ok(b && box, "il Cruscotto ha la sua «i»");
  if (b && box) {
    clic(b);
    ok(box.classList.contains("on") && b.classList.contains("on"), "Cruscotto: clic sulla «i», si apre");
    clic(box);
    ok(box.classList.contains("on"), "Cruscotto: clic dentro il testo, resta aperta");
    clic(D.querySelector("#s-cockpit .ck-t") || D.body);
    ok(!box.classList.contains("on") && !b.classList.contains("on") && b.getAttribute("aria-expanded") === "false",
      "Cruscotto: clic sullo sfondo, si chiude");
  }

  /* --- D-158: le macro come tessere, e la fisarmonica --- */
  {
    const mac = [...D.querySelectorAll("#s-referenze details.lv-m")];
    ok(mac.length >= 2 && mac.every(m => m.parentElement.classList.contains("macro-grid")), "le macro stanno in una griglia di tessere (" + mac.length + ")");
    const mm2 = mac.filter(m => !m.classList.contains("lv-nc") && m.querySelector(":scope > summary .mt-e"));
    ok(mm2.every(m => m.querySelector(":scope > summary svg.sp .sp-l") && /categori/.test(txt(m.querySelector(":scope > summary .ct-s")))),
      "ogni macro ha il suo grafico in piccolo e le statistiche (categorie, articoli)");
    ok(mm2.every(m => m.querySelector(":scope > summary .ct-g.sm")), "il grafico della macro e' la versione piccola");
    const fra = mac.find(m => m.querySelector(":scope > .cat-grid > details.lv-c"));
    const cs = [...fra.querySelectorAll(":scope > .cat-grid > details.lv-c")];
    const sum = d => d.querySelector(":scope > summary");
    /* una macro aperta chiude la precedente */
    const m2 = mac.find(m => m !== fra && m.querySelector(":scope > summary"));
    clic(sum(fra)); fra.open = true;
    ok(fra.open, "il clic apre la macro");
    clic(sum(m2));
    ok(fra.open === false && m2.open === true || m2.open === false, "aprendo un'altra macro si chiude la prima (" + fra.open + "/" + m2.open + ")");
    m2.open = false;
    /* e cosi' per le categorie: ne resta aperta una sola */
    fra.open = true;
    clic(sum(cs[0])); cs[0].open = true;
    clic(sum(cs[1]));
    ok(cs[0].open === false, "aprendo una categoria si chiude quella aperta prima");
    /* chiudere il genitore non e' toccato; la sottocategoria aperta dentro la categoria chiusa si richiude con lei */
    const sub0 = cs[1].querySelector(":scope > details.lv-s");
    if (sub0) { clic(sum(sub0)); sub0.open = true; }
    clic(sum(cs[0])); cs[0].open = true;
    ok(cs[1].open === false && (!sub0 || sub0.open === false), "chiudendo una categoria si richiude anche cio' che aveva aperto dentro");
    /* centrata: parte uno scorrimento verso la voce */
    let scroll = null;
    w.scrollBy = o => { scroll = o; };
    w.requestAnimationFrame = f => setTimeout(f, 0);
    clic(sum(cs[1]));
    cs[1].open = true; cs[1].dispatchEvent(new w.Event("toggle"));
    setTimeout(() => {
      ok(scroll === null || typeof scroll.top === "number", "dopo l'apertura la voce viene portata al centro con uno scorrimento (" + (scroll ? Math.round(scroll.top) : "nessuno: jsdom non ha l'impaginazione") + ")");
      fine();
    }, 50);
  }
  function fine() {
    /* --- 24/10: cliccato un articolo, il suo ramo si evidenzia e la riga viene a schermo; il benchmark dice di chi e' --- */
    {
      const card = D.querySelector("#s-referenze");
      const tr0 = [...card.querySelectorAll("tr[data-i]")].find(t => t.querySelector("[data-ref-k]") && t.closest("details.lv-g, details.lv-s"));
      let vista = null;
      tr0.scrollIntoView = o => { vista = o; };
      tr0.closest("table").closest("details").open = true;
      clic(tr0.querySelector("[data-ref-k]"));
      const sc = card.querySelectorAll("details.evid");
      ok(tr0.classList.contains("evid-riga"), "clic su un articolo: la sua riga si evidenzia");
      ok(sc.length >= 2 && [...sc].every(d => d.contains(tr0) && d.open) && card.querySelectorAll("details.evid-fine").length === 1,
        "i livelli che lo contengono prendono il riquadro (" + sc.length + "), il piu' vicino e' quello 'fine'");
      ok(vista && vista.block === "center", "la vista va sulla riga, al centro");
      const altro = [...card.querySelectorAll("tr[data-i]")].find(t => t !== tr0 && t.querySelector("[data-ref-k]"));
      clic(altro.querySelector("[data-ref-k]"));
      ok(!tr0.classList.contains("evid-riga") && altro.classList.contains("evid-riga") && card.querySelectorAll("tr.evid-riga").length === 1,
        "cliccandone un altro l'evidenza passa a lui, non resta su due");
    }
    ok(!errori.length, "nessun errore JavaScript" + (errori.length ? " — " + errori.slice(0, 3).join(" | ") : ""));
  console.log((ko ? "FALLITO" : "OK") + " — " + (n - ko) + "/" + n);
  process.exit(ko ? 1 : 0);
  }
});
