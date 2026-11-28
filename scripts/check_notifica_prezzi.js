/* python scripts/seed.py && node scripts/check_notifica_prezzi.js — usa il bundle e il dataset sintetico. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");

const html = fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8");
const errori = [], scroll = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    // I timer della finestra si fermano con close(); quelli interni a requestAnimationFrame di jsdom no.
    w.requestAnimationFrame = cb => w.setTimeout(() => cb(w.performance.now()), 16);
    w.cancelAnimationFrame = id => w.clearTimeout(id);
    w.scrollTo = noop;
    w.Element.prototype.scrollIntoView = function () { scroll.push(this.id); };
    w.HTMLCanvasElement.prototype.getContext = function () {
      return new Proxy({ canvas: this, measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }) },
        { get: (t, k) => k in t ? t[k] : noop });
    };
    w.fetch = async () => ({ status: 404, ok: false, json: async () => ({}), text: async () => "" });
  } });
const w = dom.window, d = w.document;
const frame = () => new Promise(r => w.requestAnimationFrame(r));

(async () => {
  if (d.readyState !== "complete") await new Promise(r => w.addEventListener("load", r, { once: true }));
  const notifica = () => d.getElementById("al-notifica");
  const slot = d.getElementById("al-notifiche");
  assert.ok(slot?.closest("#mdz-barra #perbox"), "lo slot è nella barra del periodo");
  assert.equal(d.getElementById("al-banner"), null, "nessuna striscia a tutta larghezza");
  const b = notifica();
  assert.ok(b && b.parentElement === slot, "il seed contiene un alert recente, mostrato nello slot");
  assert.ok(b.querySelector("svg[aria-hidden='true']"), "campanella decorativa");
  assert.match(b.textContent.trim(), /^(?:[1-9]\d?|99\+)$/, "solo il contatore è visibile");
  assert.match(b.getAttribute("aria-label"), /monitoraggio prezzi: .+ in aumento/);
  assert.match(b.title, /alta, .+ media, .+ lieve/);

  w.MEDUZA_ALERT_AVVISO(false);
  assert.equal(notifica(), null, "senza permesso non si mostra la notifica");
  assert.equal(slot.isConnected, true, "lo spazio non viene rimosso");
  w.MEDUZA_ALERT_AVVISO(true);
  const ov = d.createElement("div"); ov.className = "sa-ov"; ov.style.display = "block"; d.body.append(ov);
  await frame(); await frame();
  assert.equal(w.getComputedStyle(notifica()).display, "none", "non compare sopra una finestra");
  ov.remove();
  await frame(); await frame();
  assert.notEqual(w.getComputedStyle(notifica()).display, "none");

  notifica().click(); await frame(); await frame();
  const aumenti = d.getElementById("al-aum");
  assert.ok(aumenti?.open && aumenti.closest("section.on"), "il clic apre la sezione Aumenti nel Monitoraggio");
  assert.equal(d.activeElement, aumenti.querySelector("summary"), "il focus segue la navigazione");
  assert.ok(scroll.includes("al-aum"));
  assert.match(w.localStorage.getItem("mm_alert_visto") || "", /^\d{4}-\d{2}-\d{2}$/);
  w.MEDUZA_ALERT_AVVISO(true);
  assert.equal(notifica(), null, "l'alert letto non ricompare");
  assert.deepEqual(errori, []);
  console.log("NOTIFICA PREZZI OK — slot, contatore, permesso, finestre, focus e stato letto");
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => w.close());