/* MEDUZA — leggibilita' MISURATA su un browser vero, non asserita sul CSS.
 *
 * `check_tabelle.js` gira su jsdom: jsdom non impagina, quindi puo' solo dire che la regola
 * CSS esiste e che ogni cella porta la sua etichetta. Non puo' dire se qualcosa esce dallo
 * schermo — che e' esattamente il difetto segnalato ("non si legge su mobile"). Questo test
 * apre Chromium alle larghezze vere e misura:
 *   1. nessun elemento sfora la viewport a 390 e 700px (telefono in verticale e in
 *      orizzontale): se la PAGINA scorre di lato, rendere le tabelle a schedine non serve;
 *   2. sopra la soglia, dove la tabella resta una tabella e lo scorrimento laterale e'
 *      legittimo, la prima colonna e' davvero ADESIVA — cioe' scorrendo non si perde il
 *      nome del prodotto e la riga non diventa una fila di numeri senza soggetto.
 * Il punto 2 esiste perche' `position:sticky` si disattiva in silenzio (basta un antenato
 * con overflow o transform): senza misura sarebbe una riga di CSS che si crede attiva.
 *
 * Legge `tmp/prova.html` (guscio+app ATTUALI sul payload reale): `dist/meduza-reale.html`
 * e' l'ultimo build e guardare quello e' il modo di dichiarare risolto un difetto ancora
 * a schermo. Rigenerare con `node scripts/prova_html.js`.
 */
"use strict";
const path = require("path");
const fs = require("fs");
const { chromium } = require("/usr/lib/node_modules/openclaw/node_modules/playwright-core");
const ROOT = path.join(__dirname, "..");
const FILE = "file://" + path.join(ROOT, "tmp", "prova.html");

if (!fs.existsSync(path.join(ROOT, "tmp", "prova.html"))) {
  console.error("manca tmp/prova.html — esegui prima: node scripts/prova_html.js");
  process.exit(1);
}

let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

/* la soglia dichiarata nel guscio: il test la LEGGE, cosi' spostarla non lascia il test
   a misurare una larghezza che non c'entra piu' niente */
const guscio = fs.readFileSync(path.join(ROOT, "src", "cruscotto.html"), "utf8");
const mS = guscio.match(/@media\(max-width:(\d+)px\)\{\s*\n?\s*table\.rsp\{display:block\}/);
const SOGLIA = mS ? Number(mS[1]) : 640;
console.log("     soglia schedine letta dal guscio: " + SOGLIA + "px");

const sezioni = ["Alert", "Acquisti", "Articoli", "Struttura costi"];

(async () => {
  const b = await chromium.launch({ executablePath: "/usr/bin/chromium",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--allow-file-access-from-files"] });

  /* ---- 1. niente sfora la viewport sotto la soglia ---- */
  for (const W of [390, 700]) {
    const p = await b.newPage({ viewport: { width: W, height: 1200 } });
    const errs = [];
    p.on("pageerror", e => errs.push(String(e)));
    await p.goto(FILE, { waitUntil: "load", timeout: 240000 });
    await p.waitForTimeout(2500);
    for (const sez of sezioni) {
      const trovata = await p.evaluate(s => {
        const x = [...document.querySelectorAll("#nav button")].find(b => new RegExp(s, "i").test(b.textContent));
        if (!x || x.disabled) return false;
        x.click(); return true;
      }, sez);
      if (!trovata) continue;
      await p.waitForTimeout(600);
      const r = await p.evaluate(() => {
        const vw = window.innerWidth, bad = [];
        for (const el of document.querySelectorAll("body *")) {
          const b = el.getBoundingClientRect();
          if (b.width === 0 || b.right <= vw + 1) continue;
          if (bad.some(x => x.el.contains(el))) continue;      // solo il piu' esterno
          bad.push({ el, s: el.tagName.toLowerCase() + (el.className ? "." + String(el.className).trim().split(/\s+/).join(".") : "")
            + " (largo " + Math.round(b.width) + "px su " + vw + ")" });
        }
        return { doc: document.documentElement.scrollWidth, vw, bad: bad.map(x => x.s) };
      });
      ok(r.bad.length === 0 && r.doc <= W + 1,
        sez + " a " + W + "px: niente esce dallo schermo (contenuto " + r.doc + "px)"
        + (r.bad.length ? " — sforano: " + r.bad.join(" · ") : ""));
    }
    ok(errs.length === 0, "nessun errore JS a " + W + "px" + (errs.length ? ": " + errs[0] : ""));
    await p.close();
  }

  /* ---- 2. sopra la soglia: la prima colonna resta ferma mentre si scorre di lato ---- */
  const W2 = SOGLIA + 140;
  const p = await b.newPage({ viewport: { width: W2, height: 1000 } });
  await p.goto(FILE, { waitUntil: "load", timeout: 240000 });
  await p.waitForTimeout(2500);
  await p.evaluate(() => { const x = [...document.querySelectorAll("#nav button")].find(b => /Alert/i.test(b.textContent)); x && x.click(); });
  await p.waitForTimeout(900);
  const s = await p.evaluate(() => {
    const tw = [...document.querySelectorAll("section.on .tw")].find(x => x.scrollWidth > x.clientWidth + 4);
    if (!tw) return null;
    const td = tw.querySelector("tbody tr td:first-child");
    const prima = td.getBoundingClientRect().left;
    tw.scrollLeft = tw.scrollWidth;
    return { testo: td.textContent.trim().slice(0, 34), prima: Math.round(prima),
      dopo: Math.round(td.getBoundingClientRect().left),
      position: getComputedStyle(td).position, scroll: tw.scrollWidth - tw.clientWidth };
  });
  if (!s) console.log("     a " + W2 + "px nessuna tabella scorre: colonna adesiva non applicabile");
  else ok(Math.abs(s.prima - s.dopo) <= 1 && s.position === "sticky",
    "a " + W2 + "px la prima colonna resta ferma scorrendo di " + s.scroll + "px (\"" + s.testo + "\")"
    + (Math.abs(s.prima - s.dopo) > 1 ? " — scivolata da " + s.prima + " a " + s.dopo : ""));
  await p.close();
  await b.close();

  console.log(ko ? "\nMOBILE KO — " + ko + "/" + n : "\nMOBILE OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
})();
