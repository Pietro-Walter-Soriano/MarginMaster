/* Riconciliazione: i numeri che due tab diverse mostrano per lo STESSO periodo
   devono coincidere. Lo smoke test non lo prende: entrambe le viste "girano". */
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const html = fs.readFileSync(path.join(__dirname, "..", "dist", "meduza-cruscotto.html"), "utf8");
const vc = new VirtualConsole();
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
Object.defineProperty(w.HTMLElement.prototype, "clientWidth", { get: () => 1200, configurable: true });

let bad = 0;
const fail = m => { console.error("FAIL " + m); bad = 1; };
const ok = m => console.log("ok   " + m);
const pc = (a, b) => b ? Math.abs(a - b) / Math.abs(b) * 100 : (a ? 100 : 0);

(async () => {
  await new Promise(r => w.addEventListener("load", r, { once: true }));
  const M = w.MEDUZA;

  /* ============ IL FOOD COST DI RIFERIMENTO, misurato sulla finestra piu' lunga ============
   * Serve all'asserzione 3, e va calcolato PRIMA del ciclo perche' e' il termine di paragone
   * di tutte le finestre. Su "tutto" (720 gg, 1.908 fatture) le consegne sono abbastanza
   * numerose da rappresentare il consumo: e' l'unica finestra dove `materie/fatturato` e' una
   * percentuale di food cost e non un artefatto del calendario delle consegne. */
  M.setPer("all");
  const rAll = M.aggWindow(M.range(0));
  const FC_LUNGO = rAll.fatt ? rAll.materie / rAll.fatt : null;
  if (FC_LUNGO == null || !(FC_LUNGO > 0.05 && FC_LUNGO < 0.9)) {
    fail("food cost di riferimento fuori scala (" + FC_LUNGO + "): senza, l'asserzione 3 non " +
      "ha un termine di paragone e direbbe verde per mancanza di dati");
  } else {
    ok("food cost di riferimento su 'tutto' (" + rAll.nFatture + " fatture): " +
      (FC_LUNGO * 100).toFixed(1) + "%");
  }

  for (const pk of ["1", "7", "30", "90", "365", "all"]) {
    M.setPer(pk);
    const r = M.range(0);
    const a = M.aggWindow(r);
    const ref = M.refAgg(r);
    const refFatt = ref.reduce((t, x) => t + x.fatturato, 0);
    const costi = M.costiCat(r);
    const tot = costi.reduce((t, x) => t + x.importo, 0);

    // 1) costi totali + EBITDA devono ricostruire il fatturato
    const d1 = pc(tot + a.ebitda, a.fatt);
    if (d1 > 0.5) fail("per=" + pk + " costi(" + Math.round(tot) + ")+EBITDA("
      + Math.round(a.ebitda) + ")=" + Math.round(tot + a.ebitda)
      + " ma fatturato=" + Math.round(a.fatt) + " → scarto " + d1.toFixed(1) + "%");
    else ok("per=" + pk + " costi+EBITDA riconcilia col fatturato (scarto " + d1.toFixed(2) + "%)");

    // 2) fatturato referenze vs fatturato ricavi, stesso periodo
    const d2 = pc(refFatt, a.fatt);
    if (d2 > 5) fail("per=" + pk + " fatturato referenze=" + Math.round(refFatt)
      + " ma ricavi=" + Math.round(a.fatt) + " → scarto " + d2.toFixed(1) + "%");
    else ok("per=" + pk + " referenze allineate ai ricavi (scarto " + d2.toFixed(2) + "%)");

    /* ==================== 3) il margine delle referenze non e' inventato ====================
     * RITARATA IL 17/09. Prima era una riga sola — `refMarg > a.ml * 1.35` su tutte le
     * finestre — e su `per=1` era ROSSA: refMarg 5.109 € contro ml 2.195 €, cioe' 2,33x.
     * Non era una regressione ne' un artefatto di Windows (la fixture ha seed fisso: lo
     * stesso rosso esce sul Pi). Era un'asserzione applicata dove NON e' strutturalmente
     * vera, e i due numeri non sono confrontabili a finestra corta:
     *   · `a.ml` = fatturato - `materie`, dove `materie` e' la somma delle righe delle
     *     fatture d'acquisto CADUTE NELLA FINESTRA. Le consegne sono grumose: una fornitura
     *     da 4.000 € arriva tutta in un giorno.
     *   · `refMarg` viene dalle ricette, pesato su `ymRevOverlap`, cioe' LISCIO.
     * Misurato sulla fixture, il rapporto refMarg/ml per finestra:
     *     1 gg 2,33x · 7 gg 1,19x · 30 gg 1,17x · 90 gg 1,11x · 365 gg 1,05x · tutto 1,05x
     * e il food cost apparente 65,9% a 1 giorno contro 24,5% su tutto. A un giorno non si
     * sta misurando il consumo: si sta misurando il calendario delle consegne.
     *
     * PERCHE' NON SI SALTA E BASTA. Un `if (r.gg < 30) continue` avrebbe fatto sparire il
     * rosso lasciando `per=1` senza NESSUNA pretesa: e' la trappola numero uno di STATE.md,
     * il verde che non guarda niente. Quindi la finestra corta cambia asserzione, non la
     * perde: si pretende il SINTOMO ATTESO (D-047), cioe' che l'eccesso sia spiegato dalle
     * consegne grumose e non da `refAgg` che si inventa margine. */
    const refMarg = ref.reduce((t, x) => t + x.margine, 0);
    const fcFin = a.fatt ? a.materie / a.fatt : null;

    /* 3a — VALE SU OGNI FINESTRA, ed e' la pretesa che conta: le ricette non possono
       produrre piu' margine di quello che il fatturato del periodo sopporta a food cost
       normale. Il denominatore e' il fatturato della finestra scontato del food cost di
       riferimento, non `materie` della finestra: cosi' il grumo delle consegne esce dal
       confronto e la stessa soglia e' onesta a 1 giorno come su 720. Misurato: 1,05-1,06x
       su TUTTE le finestre, quindi 1,35 e' un tetto con margine ma non lasso. */
    if (FC_LUNGO != null && a.fatt > 0) {
      const mlAtteso = a.fatt * (1 - FC_LUNGO);
      if (refMarg > mlAtteso * 1.35)
        fail("per=" + pk + " margine referenze=" + Math.round(refMarg) + " oltre il margine "
          + "sostenibile dal fatturato a food cost " + (FC_LUNGO * 100).toFixed(1) + "% ("
          + Math.round(mlAtteso) + "): le ricette stanno producendo margine che i ricavi non "
          + "reggono, e questo NON e' spiegabile col calendario delle consegne");
      else
        ok("per=" + pk + " margine referenze entro il sostenibile ("
          + (refMarg / mlAtteso).toFixed(2) + "x del fatturato a food cost di riferimento)");
    }

    /* 3b — la pretesa originale, tenuta SOLO dove le consegne sono abbastanza numerose da
       rappresentare il consumo. La soglia dei 30 gg e' misurata, non scelta: da 7 gg in su il
       rapporto sta sotto 1,19x, ma a 7 gg il margine dal tetto e' troppo sottile perche' una
       settimana con due consegne grosse lo sfondi senza che niente sia rotto. */
    if (r.gg >= 30 && a.ml > 0) {
      if (refMarg > a.ml * 1.35)
        fail("per=" + pk + " margine referenze=" + Math.round(refMarg)
          + " > margine lordo=" + Math.round(a.ml) + " (finestra di " + r.gg + " gg: qui i due "
          + "numeri SONO confrontabili, quindi lo scarto e' un difetto, non il calendario)");
      else
        ok("per=" + pk + " margine referenze vs margine lordo reale: "
          + (refMarg / a.ml).toFixed(2) + "x (finestra " + r.gg + " gg)");
    }

    /* 3c — LA FINESTRA CORTA NON RESTA SENZA PRETESE. Se refMarg supera `ml`, deve essere
       perche' il food cost apparente della finestra e' gonfiato dalle consegne: si pretende
       proprio quello. Il valore aggiunto e' nel futuro: quando arriveranno POS e scarichi
       (domanda 1 in SCOPE.md) il consumo sara' misurato invece che dedotto dagli acquisti,
       il food cost giornaliero smettera' di essere gonfio e QUESTA riga diventera' rossa —
       dicendo di promuovere `per=1` alla 3b invece di restare verde su una spiegazione che
       non vale piu'. Un test che invecchia ad alta voce. */
    if (r.gg < 30 && a.ml > 0 && refMarg > a.ml && fcFin != null) {
      if (fcFin > FC_LUNGO * 1.15)
        ok("per=" + pk + " (" + r.gg + " gg) refMarg " + (refMarg / a.ml).toFixed(2) + "x il "
          + "margine lordo, spiegato: food cost apparente " + (fcFin * 100).toFixed(1)
          + "% contro " + (FC_LUNGO * 100).toFixed(1) + "% — consegne grumose, non un difetto");
      else
        fail("per=" + pk + " (" + r.gg + " gg) margine referenze=" + Math.round(refMarg)
          + " supera il margine lordo=" + Math.round(a.ml) + " MA il food cost della finestra ("
          + (fcFin * 100).toFixed(1) + "%) e' in linea con quello di riferimento ("
          + (FC_LUNGO * 100).toFixed(1) + "%): la spiegazione 'sono le consegne grumose' non "
          + "regge piu'. Se e' arrivato il POS, questa finestra va promossa all'asserzione 3b.");
    }
  }

  // 4) i costi fissi hanno delta 0 per costruzione: e' vero o e' un bug?
  M.setPer("30");
  const c0 = M.costiCat(M.range(0)), c1 = M.costiCat(M.range(1));
  const i1 = {}; c1.forEach(x => i1[x.cat] = x.importo);
  const zero = c0.filter(x => x.natura !== "Variabile" && i1[x.cat] != null
    && pc(x.importo, i1[x.cat]) < 0.01);
  console.log("\ninfo costi non variabili con delta esattamente 0: " + zero.length
    + "/" + c0.filter(x => x.natura !== "Variabile").length
    + " → " + zero.map(x => x.cat).join(", "));

  // 5) scala delle barre: la piu' corta non deve apparire piena
  const ref30 = M.refAgg(M.range(0));
  const cm = {};
  for (const x of ref30) (cm[x.cat_menu] = cm[x.cat_menu] || { f: 0 }), cm[x.cat_menu].f += x.fatturato;
  const vals = Object.values(cm).map(x => x.f).sort((a, b) => b - a);
  console.log("info contributi categoria: max=" + Math.round(vals[0])
    + " min=" + Math.round(vals[vals.length - 1])
    + " → larghezza barra minima " + (vals[vals.length - 1] / vals[0] * 100).toFixed(1) + "%");

  process.exitCode = bad;
  if (!bad) console.log("\nRICONCILIAZIONE OK");
})();
