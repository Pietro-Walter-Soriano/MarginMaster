#!/usr/bin/env node
/* MEDUZA · check_apici.js — un apostrofo nel nome non spezza piu' niente (D-109).
 *
 *   python scripts/seed.py && node scripts/check_apici.js     (dati sintetici, nessun DB)
 *
 * Fino al 09/10 `M.esc` toccava solo & < >, ma le viste lo usano anche dentro attributi fra apici
 * singoli. Con «OLIO D'OLIVA» comprato da «L'ORTO DI NONNA SRL»: «Vedi in Alert prezzi» cercava
 * «OLIO D», il prezzo base scritto nell'elenco di Articoli e le modifiche ai promemoria si salvavano
 * sotto una chiave troncata, il clic sul nome non apriva la scheda. Qui, sull'app vera in JSDOM:
 * la chiave che arriva al server e' quella intera, ovunque.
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

const PROD = "OLIO D'OLIVA EXTRAVERGINE", FORN = "L'ORTO DI NONNA SRL", K = PROD + "|" + FORN + "|LT";
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  DATA.acquisti.push({ numero: "APICE", data: fine, idSdi: "SDI-APICE", fornitore: FORN, totale: 40,
    righe: [{ prodotto: PROD, descrizione: PROD + " 5 LT", categoria: "Drogheria", sottocategoria: "Snack e frutta secca",
      unita: "LT", qty: 5, prezzo_unitario: 8, totale: 40 }] });
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});
const errori = [], post = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    /* un promemoria gia' salvato per l'olio, come lo darebbe /api/prezzi_base */
    w.PREZZI_BASE_NOTE = { [K]: JSON.stringify([{ prezzo: "7,50", unita: "LT", fornitore: "Frantoio X", data: "01/10/2026" }]) };
    w.Element.prototype.scrollIntoView = noop;   /* jsdom non lo ha: MEDUZA_NAV lo chiama */
    w.confirm = () => true;
    w.alert = noop;
    /* come /api/prezzi_base: `scritto` riporta lo stato INTERO della chiave dopo la scrittura */
    const riga = { [K]: { prezzo: null, unita: "LT", nota: w.PREZZI_BASE_NOTE[K], massimo: null } };
    w.fetch = (url, o) => {
      const corpo = o && o.body ? JSON.parse(o.body) : null;
      if (corpo) post.push({ url, corpo });
      const scritto = {};
      const campo = { prezzi: "prezzo", note: "nota", massimi: "massimo" };
      for (const g of Object.keys(campo)) for (const k of Object.keys((corpo && corpo[g]) || {})) {
        const r = riga[k] || (riga[k] = { prezzo: null, unita: null, nota: null, massimo: null });
        r[campo[g]] = corpo[g][k];
        scritto[k] = Object.assign({}, r);
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, aggiornati: 1, scritto }) });
    };
  } });
const w = dom.window;
const attendi = ms => new Promise(f => setTimeout(f, ms));

w.addEventListener("load", async () => {
  const D = w.document, M = w.MEDUZA;
  const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  const vai = t => $("#nav button[data-t='" + t + "']").click();
  const chiaviIn = c => Object.keys(c.prezzi || {}).concat(Object.keys(c.note || {}), Object.keys(c.massimi || {}));

  ok(M.esc("D'O \"x\" <b>&") === "D&#39;O &quot;x&quot; &lt;b&gt;&amp;", "esc: apici e virgolette escapati come & < >");
  ok(M.esc(null) === "null", "esc(null) resta «null», come prima (nessuna vista cambia faccia)");

  /* Articoli: la riga dell'olio */
  vai("referenze");
  const inp = $$("input[data-base-k]").find(i => i.dataset.baseK.indexOf("OLIO D") === 0);
  ok(inp && inp.dataset.baseK === K, "Articoli: il campo del prezzo base porta la chiave intera («" + (inp && inp.dataset.baseK) + "»)");
  const span = $$("span[data-ref-k]").find(s => s.dataset.refK.indexOf("OLIO D") === 0);
  ok(span && span.dataset.refK === K && txt(span) === PROD, "il nome cliccabile porta la chiave intera e si legge «" + PROD + "»");
  if (inp && !inp.readOnly) {
    inp.value = "7,90";
    inp.dispatchEvent(new w.Event("blur"));
    await attendi(20);
    const p = post.filter(x => /prezzi_base/.test(x.url)).pop();
    ok(p && chiaviIn(p.corpo).indexOf(K) >= 0, "il prezzo base scritto nell'elenco va al server sotto la chiave intera");
  }

  /* la scheda dell'articolo */
  const aperta = w.MEDUZA_APRI_ARTICOLO({ prodotto: PROD, fornitore: FORN, unita: "LT" });
  const bA = $("[data-alert-prod]");
  ok(aperta && bA && bA.dataset.alertProd === PROD && bA.dataset.alertForn === FORN,
    "scheda: «Vedi in Alert prezzi» porta prodotto e fornitore interi");
  /* nei dati sintetici la tabella del benchmark non c'e': si guarda cosa arriva alla navigazione */
  const nav = w.MEDUZA_NAV, viste = [];
  w.MEDUZA_NAV = (t, o) => { viste.push([t, o && o.evidenzia]); return nav(t, o); };
  bA.click();
  await attendi(30);
  ok(viste.length === 1 && viste[0][0] === "alert" && viste[0][1] === PROD && $("section.on").id === "s-alert",
    "...e Alert prezzi si apre cercando «" + PROD + "», non «OLIO D» (" + (viste[0] && viste[0][1]) + ")");

  /* D-134: la scheda si chiude solo con la ✕. Il benchmark scritto o cancellato e il periodo cambiato
     rifanno la pagina: la scheda resta aperta sullo stesso articolo, coi numeri nuovi. */
  vai("referenze");
  w.MEDUZA_APRI_ARTICOLO({ prodotto: PROD, fornitore: FORN, unita: "LT" });
  const pan = () => [...D.querySelectorAll(".sa-ov")].filter(o => o.style.display === "block").map(o => o.querySelector(".sa-pan"))[0];
  const inS = () => pan() && pan().querySelector("input[data-base-k]");
  pan().parentNode.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  ok(!!pan(), "un clic fuori dal pannello non chiude la scheda");
  inS().value = "6,10";
  inS().dispatchEvent(new w.Event("blur"));
  await attendi(30);
  ok(pan() && inS() && /^6,10?$/.test(inS().value) && /a mano/.test(txt(pan().querySelector(".sa-bn")))
    && /salvato/.test(txt(pan().querySelector(".sa-bn-st"))) && pan().classList.contains("sa-fermo"),
    "benchmark scritto a mano: la scheda resta aperta, ferma, col valore e «a mano» (" + txt(pan() && pan().querySelector(".sa-bn")) + ")");
  inS().value = "";
  inS().dispatchEvent(new w.Event("blur"));
  await attendi(30);
  const pz = post.filter(x => /prezzi_base/.test(x.url)).pop();
  ok(pan() && inS().value === "" && !/a mano/.test(txt(pan().querySelector(".sa-bn"))) && pz && pz.corpo.prezzi[K] === null,
    "benchmark cancellato: si cancella sul server, la scheda resta aperta e torna l'automatico");
  const nP = post.length;
  inS().dispatchEvent(new w.Event("blur"));
  await attendi(10);
  ok(post.length === nP, "uscire dal campo senza cambiarlo non salva niente");
  const perOn = $("#per button.on"), per = $$("#per button").find(b => b !== perOn);
  per.click();
  await attendi(30);
  ok(pan() && /OLIO D/.test(txt(pan().querySelector(".sa-nome"))), "cambiato il periodo («" + txt(per) + "») la scheda resta aperta sullo stesso articolo");
  perOn.click();
  await attendi(30);
  pan().querySelector("button[id$='-close']").click();
  ok(!pan(), "la ✕ la chiude");
  per.click();
  await attendi(30);
  ok(!pan(), "chiusa, un ridisegno non la riapre");
  perOn.click();
  await attendi(30);
  /* aperta dall'elenco di Articoli: la sua finestra sta nella sezione, che il ridisegno ricostruisce */
  $$("span[data-ref-k]").find(s => s.dataset.refK === K).dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await attendi(20);
  const daArt = pan() && pan().closest("#s-referenze");
  per.click();
  await attendi(30);
  ok(daArt && pan() && /OLIO D/.test(txt(pan().querySelector(".sa-nome"))) && D.body.style.overflow === "hidden"
    && [...D.querySelectorAll(".sa-ov")].filter(o => o.style.display === "block").length === 1,
    "aperta da Articoli e cambiato il periodo: una scheda sola, ancora aperta sullo stesso articolo");
  ok(D.documentElement.classList.contains("mdz-scheda") && /^\d+px$/.test(D.documentElement.style.getPropertyValue("--sa-top")),
    "scheda aperta: la barra del periodo sale sopra la finestra (mdz-scheda) e il pannello parte sotto di lei (--sa-top)");
  pan().querySelector("button[id$='-close']").click();
  ok(!pan() && D.body.style.overflow === "" && !D.documentElement.classList.contains("mdz-scheda"),
    "la ✕ la chiude, la pagina torna a scorrere e la barra torna al suo posto");
  perOn.click();

  /* Promemoria */
  vai("promemoria");
  const bS = $("[data-prm-save]"), bD = $("[data-prm-del]");
  ok(bS && bS.dataset.prmSave === K && bD && bD.dataset.prmDel === K, "Promemoria: Salva ed Elimina portano la chiave intera");
  const nPost = post.length;
  if (bS) bS.click();
  await attendi(20);
  const pN = post.slice(nPost).find(x => /prezzi_base/.test(x.url));
  ok(pN && chiaviIn(pN.corpo).join() === K, "il promemoria modificato si salva sotto la chiave intera");
  ok(/Frantoio X/.test(txt($("#s-promemoria"))) && /OLIO D'OLIVA EXTRAVERGINE/.test(txt($("#s-promemoria"))), "a schermo l'apostrofo si legge come prima");

  ok(!errori.length, "nessun errore JavaScript" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log("\n" + (n - ko) + "/" + n + " ok");
  process.exit(ko ? 1 : 0);
});
