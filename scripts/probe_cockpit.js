/* Sonda + asserzioni sul cockpit: la semantica che il cliente ha chiesto è
   "lancetta a zero = entrate pari alle uscite, sotto zero = le uscite superano
   le entrate". Qui si dimostra, non si guarda a occhio. Vedi D-010. */
const fs = require("fs"), path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const html = fs.readFileSync(path.join(__dirname, "..", "dist", "meduza-cruscotto.html"), "utf8");
const vc = new VirtualConsole();
vc.on("jsdomError", e => console.error("jsdomError: " + (e.stack || e.message)));
const dom = new JSDOM(html, { runScripts: "dangerously", virtualConsole: vc, pretendToBeVisual: true });
const w = dom.window;
const noop = () => {};
w.HTMLCanvasElement.prototype.getContext = function () {
  return { canvas: this, scale: noop, beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop,
    fill: noop, fillRect: noop, closePath: noop, setLineDash: noop, fillText: noop,
    measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }),
    arc: noop, roundRect: noop, save: noop, restore: noop, translate: noop, rotate: noop,
    clip: noop, clearRect: noop, setTransform: noop,
    createRadialGradient: () => ({ addColorStop: noop }) };
};
Object.defineProperty(w.HTMLElement.prototype, "clientWidth", { get: () => 240, configurable: true });

let bad = 0;
const fail = m => { console.error("FAIL " + m); bad++; };
const ok = m => console.log("ok   " + m);

(async () => {
  await new Promise(r => w.addEventListener("load", r, { once: true }));
  const doc = w.document;
  doc.querySelector("#nav button[data-t='cockpit']").click();
  const S = w.CK_STATE, M = w.MEDUZA;
  const e0 = n => n.toLocaleString("it-IT", { maximumFractionDigits: 0 });
  const KS = ["giorno", "settimana", "mese", "anno"];
  // frazione della corsa: 0 = estremo sinistro, 0.5 = centro, 1 = estremo destro
  const posOf = (cfg, v) => (v - cfg.min) / (cfg.max - cfg.min);

  console.log("quadr.      giorni     entrate      uscite        saldo    fondoscala   lancetta");
  for (const k of KS) {
    const x = S.m[k], cfg = S.SC[k];
    console.log(
      k.padEnd(11) + String(x.gg).padStart(5) + e0(x.entrate).padStart(12) +
      e0(x.uscite).padStart(12) + ((x.saldo >= 0 ? "+" : "−") + e0(Math.abs(x.saldo))).padStart(13) +
      ("±" + e0(cfg.max)).padStart(12) + (posOf(cfg, x.saldo) * 100).toFixed(1).padStart(10) + "%" +
      (x.smooth ? "  [forniture media 90gg]" : ""));
  }

  console.log("\n--- semantica dello zero (la richiesta del cliente) ---");
  for (const k of KS) {
    const cfg = S.SC[k];
    const zero = posOf(cfg, 0);
    if (Math.abs(zero - 0.5) > 1e-9)
      fail(k + ": lo zero non è al centro del quadrante (sta al " + (zero * 100).toFixed(1) + "%)");
    else ok(k + ": zero esattamente al centro della corsa");
    if (!(cfg.min < 0)) fail(k + ": la scala non scende sotto zero, un saldo negativo non è mostrabile");
    if (cfg.ref !== 0) fail(k + ": l'indice di riferimento non è sullo zero (è " + cfg.ref + ")");
  }

  console.log("\n--- la lancetta si muove, o è piantata a fondo scala? ---");
  for (const k of KS) {
    const x = S.m[k], cfg = S.SC[k], p = posOf(cfg, x.saldo);
    if (p <= 0.001 || p >= 0.999)
      fail(k + ": lancetta a fondo corsa (" + (p * 100).toFixed(1) + "%), non comunica più nulla");
    else ok(k + ": lancetta al " + (p * 100).toFixed(1) + "% della corsa, dentro la scala");
    if (Math.abs(x.saldo) > cfg.max)
      fail(k + ": saldo " + e0(x.saldo) + " fuori dal fondo scala ±" + e0(cfg.max));
  }

  console.log("\n--- un saldo negativo finisce a sinistra dello zero? ---");
  for (const k of KS) {
    const cfg = S.SC[k];
    const neg = posOf(cfg, -Math.abs(S.m[k].saldo) || -1);
    const pos = posOf(cfg, Math.abs(S.m[k].saldo) || 1);
    if (!(neg < 0.5)) fail(k + ": un saldo negativo NON cade a sinistra dello zero");
    if (!(pos > 0.5)) fail(k + ": un saldo positivo NON cade a destra dello zero");
    // colore: rosso sotto zero, non-rosso sopra
    const cNeg = cfg.needle(-cfg.max * 0.5), cPos = cfg.needle(cfg.max * 0.5);
    if (cNeg === cPos) fail(k + ": la lancetta ha lo stesso colore in perdita e in utile");
  }
  if (!bad) ok("segno del saldo → lato del quadrante, coerente su tutti e 4");

  console.log("\n--- ogni quadrante ha la sua scala? (giornaliero vs annuale) ---");
  const maxes = KS.map(k => S.SC[k].max);
  console.log("fondi scala:", KS.map((k, i) => k + "=±" + e0(maxes[i])).join("  "));
  if (new Set(maxes).size === 1)
    fail("tutti i quadranti condividono lo stesso fondo scala: il giornaliero sarà illeggibile");
  else ok("scale indipendenti per periodo");
  if (!(maxes[3] > maxes[0])) fail("il fondo scala annuale non è maggiore di quello giornaliero");

  console.log("\n--- etichette: stanno dentro il vetro? ---");
  for (const k of KS) {
    const cfg = S.SC[k];
    const n = Math.round((cfg.max - cfg.min) / cfg.major);
    const labs = Array.from({ length: n + 1 }, (_, i) => cfg.fmt(cfg.min + i * cfg.major));
    const tooLong = labs.filter(l => l.length > 6);
    console.log("  " + k.padEnd(10) + labs.join("  "));
    if (tooLong.length) fail(k + ": etichette troppo lunghe per il quadrante: " + tooLong.join(","));
    if (labs.filter(l => l === "0").length !== 1)
      fail(k + ": lo zero non è etichettato una volta sola");
  }

  console.log("\n--- il quadrante 'Giorno' dichiara cosa misura davvero? ---");
  const g = S.m.giorno;
  console.log("sottotitolo: '" + g.sub + "'  finestra: " + g.w.from + " → " + g.w.to);
  if (/media/i.test(g.sub))
    fail("il sottotitolo dice 'media' ma le entrate sono di un singolo giorno");
  else ok("nessuna dichiarazione di 'media' sulle entrate di un giorno singolo");
  if (!g.sub || g.sub.length < 4) fail("il quadrante Giorno non dichiara la data che sta mostrando");

  process.exitCode = bad ? 1 : 0;
  console.log(bad ? "\n" + bad + " asserzioni violate" : "\nCOCKPIT OK — zero al centro, saldo firmato, scale indipendenti");
})();
