/* python scripts/seed.py && node scripts/check_barra_periodo.js — guscio e dati sintetici. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");
const html = fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8");

async function prova(telefono) {
  const errori = [], vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const { window: w } = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.matchMedia = q => ({ matches: telefono && q === "(max-width: 860px)" });
      w.scrollTo = w.scrollBy = w.Element.prototype.scrollIntoView = noop;
      w.requestAnimationFrame = cb => w.setTimeout(() => cb(w.performance.now()), 16);
      w.cancelAnimationFrame = id => w.clearTimeout(id);
      w.HTMLCanvasElement.prototype.getContext = function () {
        return new Proxy({ canvas: this, measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }) },
          { get: (t, k) => k in t ? t[k] : noop });
      };
      w.fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => "" });
    } });
  const d = w.document, el = id => d.getElementById(id);
  try {
    if (d.readyState !== "complete") await new Promise(r => w.addEventListener("load", r, { once: true }));
    const M = w.MEDUZA, cal = el("cal"), toggle = el("cal-toggle"), sint = el("per-sint");
    const da = el("d-da"), a = el("d-a"), go = el("d-go");
    const tastoPeriodo = k => el("per").querySelector("[data-k='" + k + "']");
    const periodoVisibile = apri => {
      assert.equal(cal.hidden, !apri);
      assert.equal(toggle.getAttribute("aria-expanded"), String(apri));
    };
    const tasto = (e, key) => e.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    periodoVisibile(false);
    assert.ok(toggle.querySelector("svg"));
    assert.equal(tastoPeriodo("15"), null);
    assert.ok(tastoPeriodo("30"));
    if (telefono) sint.click();
    toggle.click();
    periodoVisibile(true);
    assert.equal(d.activeElement, da);
    const data = M.range(0).to;
    da.value = data;
    da.dispatchEvent(new w.Event("change", { bubbles: true }));
    assert.equal(M.getCustom(), null, "modificare Da non applica ancora l'intervallo");
    a.value = data;
    go.click();
    periodoVisibile(false);
    assert.equal(M.getCustom().from, data);
    assert.equal(M.getCustom().to, data);
    const ultimoPreset = JSON.stringify(M.rangePreset("30"));
    const giornoStorico = M.LIMITI.da;
    M.setCustom({ from: giornoStorico, to: giornoStorico });
    assert.equal(JSON.stringify(M.rangePreset("30")), ultimoPreset, "il preset in finestra non usa l'ancora Da/A globale");
    assert.equal(M.getCustom().to, giornoStorico, "il preset in finestra non modifica lo stato globale");
    M.setCustom({ from: data, to: data });
    assert.ok(toggle.classList.contains("on"));
    assert.equal(d.activeElement, telefono ? sint : toggle);
    if (telefono) { assert.equal(sint.getAttribute("aria-expanded"), "false"); sint.click(); }
    toggle.click();
    tasto(da, "Escape");
    periodoVisibile(false);
    assert.equal(d.activeElement, toggle);
    toggle.click();
    d.getElementById("phead").click();
    periodoVisibile(false);
    if (telefono) sint.click();
    toggle.click();
    el("d-clr").click();
    periodoVisibile(false);
    assert.equal(M.getCustom(), null);
    if (telefono) sint.click();
    toggle.click();
    tasto(a, "Enter");
    periodoVisibile(false);
    assert.ok(M.getCustom());
    tastoPeriodo("30").click();
    assert.equal(M.getCustom(), null);
    assert.equal(M.getPer(), "30");
    assert.equal(JSON.stringify(M.rangePreset("30")), JSON.stringify(M.range(0)));
    // Il preset non è in barra, ma i moduli della cassa possono ancora usarlo come default interno.
    M.setPer("15");
    assert.equal(M.range(0).gg, 15);
    assert.deepEqual(errori, []);
  } finally { await new Promise(r => setImmediate(r)); w.close(); }
}

(async () => {
  await prova(false); await prova(true);
  console.log("BARRA PERIODO OK — preset, calendario chiuso, Da/A, applicazione e focus su desktop e telefono");
})().catch(e => { console.error(e); process.exitCode = 1; });