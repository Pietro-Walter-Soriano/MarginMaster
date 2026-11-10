#!/usr/bin/env node
/* MEDUZA · check_magazzino_menu.js — il menu dopo D-232 (10/11/2026): via Acquisti e Struttura costi, Magazzino «Lavori in corso».
 *
 *   python scripts/seed.py && node scripts/check_magazzino_menu.js
 *
 * Walter: «elimina le 2 sezioni "in lavorazione" e crea "Magazzino", mettilo "LAVORI IN CORSO"». Si pretende che:
 *   1. Acquisti e Struttura costi non siano piu' nel menu, ne' fra le schede spente, ne' nel DOM;
 *   2. Magazzino sia una scheda ATTIVA (cliccabile, non barrata) con il badge «Lavori in corso» nel menu e nel titolo della pagina;
 *   3. nessun'altra scheda porti il badge, e la scritta vecchia «in lavorazione» non compaia piu';
 *   4. la pagina si apra senza errori coi dati SINTETICI (giacenze simulate) e con dati REALI (giacenza e copertura null: e' il caso vero in
 *      produzione, dove la vista prima andava in errore), e nel secondo caso dica che sono carichi e non giacenze, senza «simulato».
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }

function apri(html) {
  const errori = [];
  const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(e.message));
  const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop;
      w.fetch = () => Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
    } });
  return new Promise(r => dom.window.addEventListener("load", () => setTimeout(() => r({ w: dom.window, errori }), 300)));
}

/* i dati reali hanno giacenza e copertura null (build_reale.js: mancano gli scarichi) */
function comeReale(html) {
  const a = html.indexOf('"magazzino":[');
  if (a < 0) throw new Error("payload senza magazzino");
  const b = html.indexOf("],", a);
  const mg = JSON.parse(html.slice(a + '"magazzino":'.length, b + 1));
  const reale = mg.map(x => Object.assign({}, x, { giacenza: null, copertura_gg: null, ultimo_lotto: null, carico_45gg: x.giacenza == null ? 10 : 10 }));
  return html.slice(0, a) + '"magazzino":' + JSON.stringify(reale) + html.slice(b + 1);
}

(async () => {
  const html = fs.readFileSync(file, "utf8");

  /* ---- 1-3. il menu ---- */
  const S = await apri(html);
  const D = S.w.document, M = S.w.MEDUZA;
  const voci = [...D.querySelectorAll("#nav button")];
  const chiavi = voci.map(b => b.dataset.t).filter(Boolean);
  ok(!chiavi.includes("acquisti") && !chiavi.includes("costi"), "nel menu non ci sono piu' Acquisti e Struttura costi (" + chiavi.join(",") + ")");
  ok(!D.getElementById("s-acquisti") && !D.getElementById("s-costi"), "...e nemmeno le loro sezioni nella pagina");
  ok(![...D.querySelectorAll("#nav button")].some(b => /Acquisti|Struttura costi/.test(b.textContent)), "...ne' fra le schede «Non attive»");
  const mag = D.querySelector("#nav button[data-t='magazzino']");
  ok(mag && !mag.disabled, "Magazzino e' una scheda attiva, non barrata");
  ok(mag && /Lavori in corso/i.test(mag.textContent), "...col badge «Lavori in corso» nel menu (" + (mag && mag.textContent.replace(/\s+/g, " ")) + ")");
  const conBadge = voci.filter(b => b.querySelector(".nb"));
  ok(conBadge.length === 1 && conBadge[0].dataset.t === "magazzino", "il badge e' solo su Magazzino (" + conBadge.map(b => b.dataset.t).join(",") + ")");
  ok(!/in lavorazione/i.test(D.getElementById("nav").textContent), "la scritta vecchia «in lavorazione» non compare piu'");
  mag.click();
  const h2 = D.querySelector("#phead h2");
  ok(h2 && /Magazzino/.test(h2.textContent) && /Lavori in corso/i.test(h2.textContent), "il titolo della pagina dice «Magazzino» e «Lavori in corso»");
  ok(!!D.querySelector("#s-magazzino table") || /Nessun carico/.test(D.getElementById("s-magazzino").textContent), "la pagina Magazzino si disegna (sintetico)");
  ok(!S.errori.length, "nessun errore JavaScript (sintetico)" + (S.errori.length ? ": " + S.errori.slice(0, 2).join(" | ") : ""));
  S.w.close();

  /* ---- 4. coi dati veri: giacenza null ---- */
  const R = await apri(comeReale(html));
  const DR = R.w.document;
  DR.querySelector("#nav button[data-t='magazzino']").click();
  const testo = DR.getElementById("s-magazzino").textContent.replace(/\s+/g, " ");
  ok(DR.querySelector("#s-magazzino table") && R.errori.length === 0, "coi dati reali (giacenza null) la pagina si apre senza errori" + (R.errori.length ? ": " + R.errori.slice(0, 2).join(" | ") : ""));
  ok(/Lavori in corso/.test(testo) && /non ci sono ancora/.test(testo) && !/simulato/.test(testo), "...e dice che la giacenza non c'e' ancora, senza «consumo simulato»");
  ok(!/Copertura|rischio rottura/.test(testo), "...e non mostra una copertura che non esiste");
  R.w.close();

  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
