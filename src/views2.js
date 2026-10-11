/* MEDUZA — viste: magazzino, food cost, budget, stress test */
(function () {
"use strict";
const M = window.MEDUZA, D = M.D;
const { eur, num, pct, kEur, esc, sum, byDesc, delta, dlHtml, chart, legend, bar, dIT } = M;
const V = window.VIEWS;
const card = V._card, canvasCard = V._canvasCard, tbl = V._tbl;

/* ============================================================ MAGAZZINO */
V.magazzino = function () {
  const mg = D.magazzino;
  const val = sum(mg, x => x.valore);
  const maxV = mg.length ? mg[0].valore : 1;
  const critici = mg.filter(x => x.copertura_gg < 3).length;

  /* Finestra PROPRIA (45 gg di carichi), decisa da build_reale.js e non dal selettore.
     Va dichiarato: una tendina che sembra filtrare e non filtra e' il modo di far leggere
     al cliente i numeri di un periodo diverso da quello che crede (D-044). */
  let h = "<div class='sh'>Magazzino<span class='mod'>M4 · dip. D1</span></div>"
    + "<div class='sd'>Giacenze valorizzate a prezzo medio di carico · ultimi 45 giorni di movimenti</div>"
    + V._periodoAltrove("Carichi degli ultimi 45 giorni, finestra fissa",
        (D.meta.periodo && D.meta.periodo.a) ? M.isoD(new Date(M.dparse(D.meta.periodo.a) - 44 * 864e5)) : null,
        D.meta.periodo && D.meta.periodo.a)
    + "<div class='gapb'><b>Questo è il modulo più fragile del perimetro.</b> I <b>carichi</b> arrivano dalle fatture "
    + "(fonte solida). Gli <b>scarichi</b> no: servono lo scarico da ricetta a ogni piatto venduto (POS + anagrafica ricette, "
    + "cioè D3+D1) oppure l'inventario periodico manuale. Nei numeri qui sotto il consumo è <b>simulato</b>. "
    + "Senza decidere quale dei due meccanismi si adotta, \"giacenza in tempo reale\" non è consegnabile.</div>";

  h += "<div class='grid g4'>"
    + card("Valore giacenza", eur(val))
    + card("Articoli", num(mg.length))
    + card("Copertura media", num(sum(mg, x => x.copertura_gg) / (mg.length || 1), 1) + " gg")
    + card("Sotto 3 gg copertura", num(critici), critici ? "<span class='dn'>rischio rottura stock</span>" : "<span class='up'>ok</span>")
    + "</div>";

  h += "<div class='card' style='margin-top:14px'>"
    + tbl(["Prodotto", "Categoria", "Giacenza", "Valore", "Copertura", "Ultimo lotto", "Ultimo carico", ""],
        mg.map(x => ({ c: [esc(x.prodotto), "<span class='p'>" + esc(x.categoria) + "</span>",
          num(x.giacenza, 1) + " " + x.unita, eur(x.valore),
          "<span class='pill " + (x.copertura_gg < 3 ? "a" : x.copertura_gg < 7 ? "m" : "g") + "'>"
            + num(x.copertura_gg, 1) + " gg</span>",
          "<span class='p'>" + esc(x.ultimo_lotto) + "</span>", dIT(x.ultimo_carico), bar(x.valore, maxV)] })))
    + "</div>";
  return { html: h };
};

/* ============================================================= FOOD COST */
V.foodcost = function () {
  const fc = [...D.foodcost].sort((a, b) => b.food_cost_pct - a.food_cost_pct);
  const medio = sum(fc, x => x.food_cost_pct) / (fc.length || 1);
  const peggiori = fc.filter(x => x.food_cost_pct > 35);

  /* Come magazzino: finestra propria di 60 gg sui prezzi medi, non il selettore. */
  let h = "<div class='sh'>Food cost e margine per articolo<span class='mod'>M6 · dip. D1</span></div>"
    + "<div class='sd'>Costo materie da prezzo medio d'acquisto degli ultimi 60 giorni, applicato alle distinte base</div>"
    + V._periodoAltrove("Prezzi medi degli ultimi 60 giorni, finestra fissa",
        (D.meta.periodo && D.meta.periodo.a) ? M.isoD(new Date(M.dparse(D.meta.periodo.a) - 59 * 864e5)) : null,
        D.meta.periodo && D.meta.periodo.a)
    + "<div class='gapb'><b>Fuori perimetro contrattuale (D1).</b> Food cost e magazzino stanno formalmente in Parte 3, "
    + "ma senza di essi \"margine per articolo\" e \"margine per cameriere\" di Parte 1 non esistono. "
    + "Serve inoltre che qualcuno <b>lato cliente</b> compili l'anagrafica ricette: 10 piatti demo qui, un menu reale ne ha 80–150. "
    + "Non è lavoro di sviluppo, è data entry, e va assegnato in contratto.</div>";

  h += "<div class='grid g4'>"
    + card("Food cost medio", pct(medio), medio > 32 ? "<span class='dn'>sopra soglia sana 28–32%</span>" : "<span class='up'>in target</span>")
    + card("Piatti in distinta", num(fc.length), "<span class='fl'>su menu reale ~80–150</span>")
    + card("Sopra il 35%", num(peggiori.length), peggiori.length ? "<span class='dn'>da riprezzare</span>" : "")
    + card("Margine medio", eur(sum(fc, x => x.margine_eur) / (fc.length || 1), 2) + "/piatto")
    + "</div>";

  h += "<div class='card' style='margin-top:14px'>"
    + tbl(["Piatto", "Centro", "Prezzo", "Costo materie", "Food cost %", "Margine €", "Margine %", ""],
        fc.map(x => ({ c: [esc(x.piatto), "<span class='p' style='color:" + (M.CENTRO_COL[x.centro] || "#8b949e") + "'>"
            + esc(x.centro) + "</span>", eur(x.prezzo_vendita, 2), eur(x.costo_materie, 2),
          "<span class='pill " + (x.food_cost_pct > 35 ? "a" : x.food_cost_pct > 28 ? "m" : "g") + "'>"
            + pct(x.food_cost_pct) + "</span>", eur(x.margine_eur, 2),
          pct(x.margine_eur / x.prezzo_vendita * 100),
          bar(x.food_cost_pct, 60, x.food_cost_pct > 35 ? "#f85149" : "#3fb950")] })))
    + "</div>";

  const worst = fc[0];
  if (worst) {
    h += "<div class='card' style='margin-top:14px'><h3>Distinta base — " + esc(worst.piatto) + "</h3>"
      + "<div class='hint'>Il piatto con il food cost più alto: da qui si vede se il problema è la ricetta o il prezzo d'acquisto</div>"
      + tbl(["Ingrediente", "Quantità", "Prezzo medio", "Costo"],
          worst.ingredienti.map(i => ({ c: [esc(i.prodotto), num(i.qty, 3),
            eur(i.prezzo_medio, 3), eur(i.costo, 2)] }))
          .concat([{ _cls: "tot", c: ["<b>Totale materie</b>", "", "", "<b>" + eur(worst.costo_materie, 2) + "</b>"] }]))
      + "</div>";
  }
  return { html: h };
};

/* ================================================================ BUDGET */
V.budget = function () {
  const r = M.range(0);
  const gg = r.gg;
  const rows = Object.entries(D.costi_fissi).map(([voce, v]) => {
    const eff = v * gg / 30, bud = D.budget[voce] * gg / 30;
    return { voce, eff, bud, d: eff - bud };
  }).sort(byDesc(x => Math.abs(x.d)));
  const totEff = sum(rows, x => x.eff), totBud = sum(rows, x => x.bud);

  const s = M.serieMese(12);
  const budRic = s.fatt.map(v => v * 1.06);

  let h = "<div class='sh'>Budget e previsionale<span class='mod'>M7</span></div>"
    + "<div class='sd'>Bilancio di previsione auto-popolato dall'anno precedente (+3% costi, +6% ricavi) con alert scostamento</div>"
    + "<div class='note'>Il previsionale qui è generato con una regola fissa. Nella versione reale l'utente deve poter "
    + "<b>editare ogni voce</b> e il sistema deve tenere traccia di chi ha modificato cosa: un budget che non si può "
    + "sovrascrivere a mano non viene usato da nessun ristoratore.</div>";

  h += "<div class='grid g3'>"
    + card("Costi effettivi", eur(totEff), "periodo di " + gg + " gg")
    + card("Budget di periodo", eur(totBud))
    + card("Scostamento", eur(totEff - totBud), dlHtml(delta(totEff, totBud)))
    + "</div>";

  h += "<div class='card' style='margin-top:14px'><h3>Scostamento per voce di costo</h3>"
    + "<div class='hint'>Ordinato per scostamento assoluto</div>"
    + tbl(["Voce", "Effettivo", "Budget", "Δ €", "Δ %", "Stato"],
        rows.map(x => ({ c: [esc(x.voce), eur(x.eff), eur(x.bud), eur(x.d),
          dlHtml(delta(x.eff, x.bud)),
          "<span class='pill " + (x.d > x.bud * 0.05 ? "a" : x.d > 0 ? "m" : "g") + "'>"
            + (x.d > x.bud * 0.05 ? "fuori budget" : x.d > 0 ? "attenzione" : "in linea") + "</span>"] }))
        .concat([{ _cls: "tot", c: ["<b>Totale</b>", "<b>" + eur(totEff) + "</b>", "<b>" + eur(totBud) + "</b>",
          "<b>" + eur(totEff - totBud) + "</b>", dlHtml(delta(totEff, totBud)), ""] }]), "ce")
    + "</div>";

  h += "<div class='card' style='margin-top:14px'><h3>Ricavi effettivi vs obiettivo</h3>"
    + "<div class='hint'>Ultimi 12 mesi</div><canvas id='c-bd1'></canvas><div id='c-bd1-lg'></div></div>";

  return { html: h, after: function () {
    const ss = [{ lab: "Ricavi effettivi", v: s.fatt, c: "#58a6ff", fill: 1 },
                { lab: "Obiettivo", v: budRic, c: "#d29922", dash: 1 }];
    chart(document.getElementById("c-bd1"), ss, { labels: s.labels, h: 210 });
    document.getElementById("c-bd1-lg").innerHTML = legend(ss);
  }};
};

/* ============================================================ STRESS TEST */
const SC = { ric: 0, mat: 0, fissi: 0, cop: 0, prezzi: 0 };
V.stress = function () {
  const k = M.kpis(0);
  const annual = { fatt: k.fatt / k.r.gg * 365, mat: k.materie / k.r.gg * 365, fissi: M.fissiTot * 12 };

  const sliders = [
    ["ric", "Variazione ricavi", -30, 30],
    ["cop", "Variazione coperti", -30, 30],
    ["prezzi", "Variazione prezzi di vendita", -15, 20],
    ["mat", "Variazione costo materie prime", -20, 40],
    ["fissi", "Variazione costi fissi", -15, 30],
  ];

  let h = "<div class='sh'>Stress test scenari<span class='mod'>M8</span></div>"
    + "<div class='sd'>Base: periodo selezionato annualizzato. Muovi le leve e guarda l'effetto sul conto economico.</div>"
    + "<div class='grid g2'><div class='card'><h3>Leve</h3><div class='hint'>Scostamenti percentuali rispetto alla base</div>";
  for (const [k2, lab, mn, mx] of sliders) {
    h += "<div class='sl'><div class='r'><span>" + lab + "</span><b id='v-" + k2 + "'>"
      + (SC[k2] > 0 ? "+" : "") + SC[k2] + "%</b></div>"
      + "<input type='range' id='sl-" + k2 + "' min='" + mn + "' max='" + mx + "' step='1' value='" + SC[k2] + "'></div>";
  }
  h += "<button class='btn' id='sl-reset'>Azzera scenario</button>"
    + "<div class='hint' style='margin-top:12px'>Coperti e prezzi agiscono in modo composto sui ricavi: "
    + "±10% coperti e ±10% prezzi non fanno ±20% ma ±21%.</div></div>";

  h += "<div class='card'><h3>Effetto sul conto economico annuo</h3>"
    + "<div class='hint'>Base annualizzata dal periodo selezionato</div>"
    + "<div id='sc-out'></div></div></div>";

  h += "<div class='card' style='margin-top:14px'><h3>Punto di pareggio</h3>"
    + "<div class='hint'>Fatturato minimo per coprire materie prime e costi fissi</div><div id='sc-be'></div></div>";

  function calc() {
    const fatt = annual.fatt * (1 + SC.ric / 100) * (1 + SC.cop / 100) * (1 + SC.prezzi / 100);
    // le materie seguono i coperti, non i prezzi di vendita
    const mat = annual.mat * (1 + SC.ric / 100) * (1 + SC.cop / 100) * (1 + SC.mat / 100);
    const fissi = annual.fissi * (1 + SC.fissi / 100);
    return { fatt, mat, fissi, ml: fatt - mat, ebitda: fatt - mat - fissi,
      ebitdaPct: fatt ? (fatt - mat - fissi) / fatt * 100 : 0,
      mlPct: fatt ? (fatt - mat) / fatt * 100 : 0 };
  }
  const base = (function () { const s = Object.assign({}, SC); for (const k2 in SC) SC[k2] = 0;
    const b = calc(); Object.assign(SC, s); return b; })();

  function paint() {
    const c = calc();
    const rows = [
      { _cls: "tot", c: ["Ricavi", eur(base.fatt), eur(c.fatt), dlHtml(delta(c.fatt, base.fatt))] },
      { c: ["Materie prime", eur(-base.mat), eur(-c.mat), dlHtml(delta(c.mat, base.mat))] },
      { _cls: "tot", c: ["Margine lordo", eur(base.ml), eur(c.ml), dlHtml(delta(c.ml, base.ml))] },
      { c: ["Costi fissi", eur(-base.fissi), eur(-c.fissi), dlHtml(delta(c.fissi, base.fissi))] },
      { _cls: "tot", c: ["EBITDA", eur(base.ebitda), eur(c.ebitda), dlHtml(delta(c.ebitda, base.ebitda))] },
      { c: ["EBITDA %", pct(base.ebitdaPct), "<b class='" + (c.ebitdaPct >= base.ebitdaPct ? "up" : "dn") + "'>"
          + pct(c.ebitdaPct) + "</b>", num(c.ebitdaPct - base.ebitdaPct, 1) + " pt"] },
    ];
    document.getElementById("sc-out").innerHTML =
      tbl(["Voce", "Base", "Scenario", "Δ"], rows, "ce")
      + (c.ebitda < 0 ? "<div class='gapb' style='margin-top:12px'><b>Scenario in perdita.</b> "
          + "EBITDA negativo per " + eur(Math.abs(c.ebitda)) + " su base annua.</div>"
        : c.ebitda < base.ebitda * 0.5 && base.ebitda > 0
          ? "<div class='note' style='margin-top:12px'><b>EBITDA più che dimezzato</b> rispetto alla base.</div>" : "");

    const mlRatio = c.fatt ? c.ml / c.fatt : 0;
    const be = mlRatio > 0 ? c.fissi / mlRatio : null;
    document.getElementById("sc-be").innerHTML =
      "<div class='grid g3'>"
      + card("Break-even annuo", be ? eur(be) : "—", "margine lordo " + pct(mlRatio * 100))
      + card("Break-even mensile", be ? eur(be / 12) : "—")
      + card("Margine di sicurezza", be && c.fatt ? pct((c.fatt - be) / c.fatt * 100) : "—",
          be && c.fatt > be ? "<span class='up'>sopra il pareggio</span>" : "<span class='dn'>sotto il pareggio</span>")
      + "</div>";
  }

  return { html: h, after: function () {
    for (const [k2] of sliders) {
      const el = document.getElementById("sl-" + k2);
      el.oninput = () => {
        SC[k2] = +el.value;
        document.getElementById("v-" + k2).textContent = (SC[k2] > 0 ? "+" : "") + SC[k2] + "%";
        paint();
      };
    }
    document.getElementById("sl-reset").onclick = () => {
      for (const k2 in SC) SC[k2] = 0;
      window.MEDUZA_RENDER();
    };
    paint();
  }};
};

/* =================================================================== APP */
const TABS = [
  ["cockpit", "Cruscotto", "s-cockpit"],
  ["overview", "Quadro analitico", "s-overview"],
  ["ce", "Conto economico", "s-ce"],
  ["ricavi", "Ricavi e sala", "s-ricavi"],
  ["referenze", "Articoli", "s-referenze"],
  ["alert", "Alert prezzi", "s-alert"],
  /* Preventivi (D-108): richieste di prezzo ad altri fornitori, con un permesso proprio. */
  ["preventivi", "Preventivi", "s-preventivi"],
  ["magazzino", "Magazzino", "s-magazzino"],
  ["foodcost", "Food cost", "s-foodcost"],
  ["confronto", "Confronto A/B", "s-confronto"],
  ["budget", "Budget", "s-budget"],
  ["stress", "Stress test", "s-stress"],
  /* Tracciabilità: non dipende dal payload contabile, gestisce i propri dati via API. */
  ["tracciabilita", "Tracciabilit\u00e0", "s-tracciabilita"],
  /* Promemoria (09/10, richiesta del cliente): dopo Tracciabilita', senza emoji nel nome. */
  ["promemoria", "Promemoria", "s-promemoria"],
  /* Sezioni in lavorazione: spostate alla fine */
  ["acquisti", "\uD83D\uDEA7 Acquisti \u2014 WIP", "s-acquisti"],
  ["costi", "\uD83D\uDEA7 Struttura costi \u2014 WIP", "s-costi"],
  /* Gestione accessi (D-072): la vede solo il livello 1. */
  ["accessi", "\uD83D\uDD11 Accessi", "s-accessi"],
];
/* ------------------------------------------------------- schede per permesso (D-072)
 * Una scheda che il livello non puo' aprire NON si mostra, nemmeno fra le spente: "spenta"
 * qui vuol dire "manca la fonte", e chi non ha il permesso ci leggerebbe un guasto.
 * Tracciabilita', Accessi e Preventivi hanno un permesso proprio (quello dei Preventivi vale
 * solo con i contabili: lo decide il server); tutte le altre leggono lo stesso
 * payload contabile, quindi un permesso solo. Il controllo vero e' nelle API: qui si evita
 * soltanto di disegnare cio' che il server rifiuterebbe. */
/* Aree del menu (D-111). L'ordine qui e' l'ordine a schermo. */
const GRUPPI = [
  ["Panoramica", ["cockpit", "overview", "ce", "ricavi"]],
  ["Acquisti e prezzi", ["referenze", "alert", "preventivi", "acquisti", "costi"]],
  ["Cucina e magazzino", ["magazzino", "foodcost"]],
  ["Analisi", ["confronto", "budget", "stress"]],
  ["Operativit\u00e0", ["tracciabilita", "promemoria"]],
  ["Amministrazione", ["accessi"]],
];
const WIP = { acquisti: 1, costi: 1 };
/* La domanda a cui risponde ogni pagina: sta sotto il titolo, cosi' chi entra sa cosa guarda. */
const DOMANDA = {
  cockpit: "Come sta andando adesso: incassi, costi e margine a colpo d'occhio.",
  overview: "Ricavi, costi e margine per centro di lavoro.",
  ce: "Il conto economico del periodo scelto.",
  ricavi: "Quanto incassa ogni centro, per giorno e per coperto.",
  referenze: "Cosa compri e quanto spendi, dalla macro-categoria al singolo articolo.",
  alert: "Quali prezzi sono cambiati, di quanto, e quanto ti costa.",
  preventivi: "Chiedi prezzi ad altri fornitori e confrontali con quelli che paghi.",
  acquisti: "Spesa per prodotto, fornitore e categoria, contro il periodo precedente.",
  costi: "Come si divide la spesa e quanto pesa ogni voce.",
  magazzino: "Giacenze e rotazione della merce.",
  foodcost: "Quanto costa ogni piatto rispetto al prezzo di vendita.",
  confronto: "Due periodi a confronto, voce per voce.",
  budget: "Obiettivi contro risultato.",
  stress: "Cosa succede al margine se cambiano prezzi o volumi.",
  tracciabilita: "Registro HACCP della merce in arrivo.",
  promemoria: "I prezzi che hai annotato, prodotto per prodotto.",
  accessi: "Chi entra e cosa pu\u00f2 vedere.",
};
/* nome a schermo: senza emoji iniziale ne' "— WIP" finale */
const pulito = lab => String(lab).replace(/^[^A-Za-z\u00C0-\u017F]+/, "").replace(/\s*\u2014\s*WIP$/, "");
const permessoDi = k => (k === "tracciabilita" || k === "accessi" || k === "preventivi") ? k : "contabili";
const TABS_OK = TABS.filter(t => M.puo(permessoDi(t[0])));
/* payload vuoto di boot.js per chi non ha i dati contabili: niente banda. Il selettore di
   periodo invece resta: e' lui che filtra le schede della Tracciabilita'. */
const SENZA_CONTABILI = !!(D.meta && D.meta.senza_contabili);
/* ---------------------------------------------- viste spente per mancanza di fonte */
/* Con i dati reali meta' del conto economico non esiste: i ricavi non stanno nelle
 * fatture d'acquisto. Una vista "Conto economico" che mostra i costi veri e i ricavi a
 * zero non e' incompleta, e' INGANNEVOLE: il margine risulta -100% e sembra un dato.
 * Percio' le viste prive di fonte non si mostrano vuote, si SPENGONO, e il perche' resta
 * scritto in chiaro. La lista arriva dal payload (`meta.viste_spente`), non da qui: chi
 * decide cosa manca e' chi costruisce i dati, non chi li disegna. */
const SPENTE = (D.meta && D.meta.viste_spente) || {};
const TABS_ON = TABS_OK.filter(t => !SPENTE[t[0]]);
const SPENTE_N = TABS_OK.length - TABS_ON.length;
let NAV_SPENTE = false;
let NAV_APERTO = false;           // menu a tendina sul telefono (D-111)
/* Menu laterale chiuso (11/10, richiesta del cliente): sul computer si stringe e si riapre col
   bottoncino, e la pagina si allarga restando centrata. La scelta la ricorda il browser, come il
   tema: try/catch perche' in navigazione privata localStorage lancia. */
const K_LATO = "meduza.menu";
let LATO_CHIUSO = (() => { try { return localStorage.getItem(K_LATO) === "chiuso"; } catch (e) { return false; } })();
let LATO_T = null;
let TAB = TABS_ON.length ? TABS_ON[0][0] : "cockpit";

/* ------------------------------------------------- selettore periodo (preset + calendario)
 * Vive QUI, nell'header, e non dentro le viste: una tendina per vista significa tredici
 * stati che divergono, e il cliente che confronta due schede vedrebbe due periodi diversi
 * credendo di guardare lo stesso. Un solo stato in `app.js`, un solo selettore a schermo,
 * tutte le sezioni che ne discendono. Vedi D-044. */
let NOTA = "";                     // avviso dell'ultima validazione (es. intervallo ristretto)

function dipingiPeriodo() {
  const cust = M.getCustom();
  document.getElementById("per").innerHTML = M.PERIODI.map(p =>
    "<button data-k='" + p.k + "'"
    /* Con un intervallo a calendario attivo i preset NON restano accesi: mostrare
       "30 giorni" illuminato mentre si guarda agosto e' la bugia piu' facile da
       raccontare a un cruscotto. Si spengono e dichiarano chi comanda. */
    + (cust ? " class='off'" : (M.getPer() === p.k ? " class='on'" : "")) + ">" + p.lab + "</button>").join("");
  document.querySelectorAll("#per button").forEach(b => b.onclick = () => {
    M.setCustom(null); NOTA = ""; M.setPer(b.dataset.k); render();
  });

  const da = document.getElementById("d-da"), a = document.getElementById("d-a");
  const cal = document.getElementById("cal");
  if (da && a) {
    /* `min`/`max` sugli input: il calendario del browser non offre giorni che il
       database non ha. Meglio impedire la domanda che rispondere "nessun dato". */
    da.min = a.min = M.LIMITI.da; da.max = a.max = M.LIMITI.a;
    const r = cust || M.range(0);
    da.value = r.from; a.value = r.to;
    if (cal) cal.className = cust ? "cal on" : "cal";
  }
  const nota = document.getElementById("pernota");
  if (nota) {
    nota.innerHTML = NOTA ? "⚠ " + esc(NOTA)
      : (cust ? "<span style='color:var(--tx3)'>Intervallo scelto: <b style='color:var(--tx2)'>"
          + esc(dIT(cust.from)) + " \u2192 " + esc(dIT(cust.to)) + "</b> \u00b7 " + cust.gg
          + " giorni \u00b7 vale per tutte le sezioni</span>" : "");
  }
}

function applicaCal() {
  const da = document.getElementById("d-da"), a = document.getElementById("d-a");
  if (!da || !a) return;
  const msg = M.setCustom({ from: da.value, to: a.value });
  NOTA = msg || "";
  render();
}

function dipingiLato() {
  const app = document.querySelector(".app"), b = document.getElementById("nav-lato");
  if (app) app.classList.toggle("chiuso", LATO_CHIUSO);
  if (!b) return;
  const t = LATO_CHIUSO ? "Mostra il menu" : "Nascondi il menu";
  b.title = t; b.setAttribute("aria-label", t);
  b.setAttribute("aria-expanded", LATO_CHIUSO ? "false" : "true");
}
/* L'animazione c'e' solo al clic (classe `anima`). Finita, i grafici si ridisegnano sulla larghezza
   nuova come al cambio di tema, senza rifare la vista; i quadranti del Cruscotto non hanno
   __ridisegna e fissano la misura della tela alla nascita (D-116), quindi per loro si rifa' la vista. */
function latoCambia(chiuso) {
  LATO_CHIUSO = chiuso;
  try { localStorage.setItem(K_LATO, chiuso ? "chiuso" : "aperto"); } catch (e) {}
  const app = document.querySelector(".app");
  if (app) app.classList.add("anima");
  dipingiLato();
  clearTimeout(LATO_T);
  LATO_T = setTimeout(() => {
    if (app) app.classList.remove("anima");
    const cv = [...document.querySelectorAll("section.on canvas")];
    if (cv.some(c => typeof c.__ridisegna !== "function")) { render(); return; }
    for (const c of cv) try { c.__ridisegna(); } catch (e) {}
  }, 340);
}

function render() {
  dipingiPeriodo();

  /* Il Cruscotto ha quadranti a finestra fissa (giorno/settimana/mese/anno) e prima il
     selettore era NASCOSTO qui, perche' non filtrava niente. Con l'intervallo a
     calendario resta visibile: i quadranti sono ancorati a `M.ancora()` (D-044), quindi
     scegliere "a: 31/08" li porta davvero a fine agosto. Cambiare il periodo e vedere il
     Cruscotto immobile sarebbe stato letto come un guasto — giustamente. */
  const pbox = document.getElementById("perbox");
  if (pbox) pbox.style.display = "";

  /* MENU PER AREE (10/10, D-111): le schede non stanno piu' in fila nella testata ma in un
     menu laterale diviso per area, cosi' si capisce a colpo d'occhio dove sta cosa. Il testo
     del bottone e' il nome pulito (niente emoji, che sul Pi diventano quadratini); "WIP"
     diventa un'etichetta "in lavorazione". */
  const voce = (k, lab) => "<button data-t='" + k + "'" + (TAB === k ? " class='on' aria-current='page'" : "") + ">"
    + esc(pulito(lab)) + (WIP[k] ? "<span class='nb'>in lavorazione</span>" : "") + "</button>";
  const visti = new Set();
  let navH = "";
  for (const [nome, chiavi] of GRUPPI) {
    const qui = TABS_ON.filter(t => chiavi.includes(t[0]));
    qui.forEach(t => visti.add(t[0]));
    if (qui.length) navH += "<div class='ng'><div class='ng-t'>" + nome + "</div>" + qui.map(t => voce(t[0], t[1])).join("") + "</div>";
  }
  const altre = TABS_ON.filter(t => !visti.has(t[0]));
  if (altre.length) navH += "<div class='ng'><div class='ng-t'>Altro</div>" + altre.map(t => voce(t[0], t[1])).join("") + "</div>";
  /* Sul telefono il menu sta chiuso dietro un bottone che dice dove sei: aperto, occupava
     mezza schermata prima del primo numero. */
  const corrente = TABS_ON.find(t => t[0] === TAB) || TABS_ON[0];
  /* Il bottone sta FUORI da #nav: dentro #nav ogni <button> e' una scheda (lo assumono i test
     e MEDUZA_NAV). */
  const navEl = document.getElementById("nav");
  let apri = document.getElementById("nav-apri");
  if (!apri) {
    apri = document.createElement("button");
    apri.type = "button"; apri.id = "nav-apri"; apri.className = "nav-apri";
    navEl.parentNode.insertBefore(apri, navEl);
  }
  /* Il bottoncino del menu laterale, fuori da #nav per lo stesso motivo. Si crea una volta e la
     classe `chiuso` si mette senza animazione: all'apertura della pagina il menu non si chiude
     sotto gli occhi. */
  let lato = document.getElementById("nav-lato");
  if (!lato) {
    lato = document.createElement("button");
    lato.type = "button"; lato.id = "nav-lato"; lato.className = "nav-lato";
    lato.setAttribute("aria-controls", "nav");
    lato.innerHTML = "<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.2' stroke-linecap='round'"
      + " stroke-linejoin='round' aria-hidden='true'><path d='M15 6l-6 6 6 6'/></svg>";
    navEl.parentNode.insertBefore(lato, navEl);
    lato.onclick = () => latoCambia(!LATO_CHIUSO);
  }
  dipingiLato();
  apri.setAttribute("aria-expanded", NAV_APERTO ? "true" : "false");
  apri.innerHTML = "<span>Sezione: <b>" + esc(corrente ? pulito(corrente[1]) : "") + "</b></span><span class='nav-fr' aria-hidden='true'></span>";
  apri.classList.toggle("aperto", NAV_APERTO);
  navH = "<div class='nav-c'>" + navH;
  navEl.className = NAV_APERTO ? "aperto" : "";
  document.getElementById("nav").innerHTML = navH
    /* Le spente si dichiarano, non si nascondono: se sparissero, il cliente crederebbe
       che il prodotto non le abbia. Sono bottoni disabilitati che dicono cosa manca. */
    /* ...ma raccolte dietro UN bottone (D-071): a 390px le spente, barrate, occupavano
       mezza prima schermata e spingevano i numeri sotto la piega. Il bottone dice quante
       sono; aperto, le mostra con il loro perche' come prima. */
    + (SPENTE_N ? "<div class='ng ng-off'><button type='button' class='spente' id='nav-spente' aria-expanded='" + (NAV_SPENTE ? "true" : "false")
      + "'>" + (NAV_SPENTE ? "Nascondi non attive" : "Non attive (" + SPENTE_N + ")") + "</button>"
      + "<span class='spente-l'" + (NAV_SPENTE ? "" : " hidden") + ">"
      + TABS_OK.filter(t => SPENTE[t[0]]).map(([k, lab]) =>
        "<button disabled title=\"" + esc(SPENTE[k]) + "\" style=\"opacity:.45;cursor:not-allowed;"
        + "text-decoration:line-through\">" + esc(pulito(lab)) + "</button>").join("") + "</span></div>" : "") + "</div>";
  document.querySelectorAll("#nav button[data-t]:not([disabled])").forEach(b =>
    b.onclick = () => {
      TAB = b.dataset.t; NAV_APERTO = false; render();
      /* sul telefono il menu sta sopra la pagina: dopo la scelta si va al titolo della pagina */
      const ph = document.getElementById("phead");
      if (ph && window.innerWidth <= 860 && typeof ph.scrollIntoView === "function") ph.scrollIntoView({ block: "start" });
    });
  const bAp = document.getElementById("nav-apri");
  if (bAp) bAp.onclick = () => { NAV_APERTO = !NAV_APERTO; render(); };
  const bSp = document.getElementById("nav-spente");
  if (bSp) bSp.onclick = () => { NAV_SPENTE = !NAV_SPENTE; render(); };

  document.querySelectorAll("section").forEach(s => s.className = "");
  /* Nessuna scheda per questo livello: lo si dice, invece di aprire una pagina vuota che
     sembra un guasto. */
  if (!TABS_ON.length) {
    const s0 = document.getElementById("s-cockpit");
    s0.className = "on";
    s0.innerHTML = "<div class='card' style='padding:28px;text-align:center'>Il tuo livello non ha ancora "
      + "accesso a nessuna sezione.<br><span style='color:var(--tx3)'>Chiedi al dirigente di "
      + "assegnarti i permessi dal pannello Accessi.</span></div>";
    return;
  }
  /* Una navigazione verso una scheda non permessa (link da un'altra vista, MEDUZA_NAV)
     ripiega sulla prima permessa invece di aprirla. */
  let tab = TABS_ON.find(t => t[0] === TAB) || TABS_OK.find(t => t[0] === TAB);
  if (!tab) { tab = TABS_ON[0]; TAB = tab[0]; }
  const sec = document.getElementById(tab[2]);
  sec.className = "on";
  /* Testata della pagina: area, nome, e la domanda a cui la pagina risponde (D-111). */
  const ph = document.getElementById("phead");
  if (ph) {
    const g = GRUPPI.find(x => x[1].includes(tab[0]));
    ph.innerHTML = "<div class='ph-a'>" + (g ? g[0] : "") + "</div><h2>" + esc(pulito(tab[1]))
      + (WIP[tab[0]] ? " <span class='nb'>in lavorazione</span>" : "") + "</h2>"
      + (DOMANDA[tab[0]] ? "<p>" + DOMANDA[tab[0]] + "</p>" : "");
  }
  const out = V[TAB]();
  sec.innerHTML = out.html;

  /* Mostra il filtro prodotti nell'header solo sulla tab alert. */
  const attBox = document.getElementById("al-att-box");
  if (attBox) attBox.style.display = TAB === "alert" ? "" : "none";

  if (out.after) out.after();
}
window.MEDUZA_RENDER = render;
/* Navigazione programmatica: cambia tab e ri-renderizza.
   opts.evidenzia = nome prodotto da cercare nell'input filtro alert (opzionale). */
window.MEDUZA_NAV = function (tab, opts) {
  TAB = tab;
  render();
  if (opts && opts.evidenzia) {
    /* Dopo il render imposta il filtro attivi/dismessi su "tutti" e popola il filtro
       testuale se esiste un campo apposito, oppure scrolla alla sezione. */
    requestAnimationFrame(function () {
      /* Il prodotto si cerca nella tabella del benchmark (D-098), che ha tutti i prodotti del
         periodo: la sezione si apre e la ricerca si compila. «al-cerca-prod» non esiste piu'
         dal 30/09 (era la lista dei rialzi): senza questa, il bottone apriva Alert e basta. */
      const sezB = document.getElementById("al-bench");
      const cercaInp = sezB && sezB.querySelector(".al-filtro [data-filtro-q]");
      if (cercaInp) {
        sezB.open = true;
        cercaInp.value = opts.evidenzia;
        cercaInp.dispatchEvent(new Event("input"));
      }
      /* Scrolla alla sezione del benchmark, o in cima alla scheda */
      const sec = sezB || document.querySelector("section.on");
      if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
};

/* Gli handler del calendario si agganciano UNA volta: stanno nell'header, che `render()`
 * non riscrive. Riagganciarli a ogni render li moltiplicherebbe. */
(function () {
  const go = document.getElementById("d-go"), clr = document.getElementById("d-clr");
  const da = document.getElementById("d-da"), a = document.getElementById("d-a");
  if (go) go.onclick = applicaCal;
  if (clr) clr.onclick = () => { M.setCustom(null); NOTA = ""; render(); };
  /* Invio applica: chi scrive una data a mano si aspetta che Invio confermi, e senza
     questo il valore resta nell'input dando l'idea di un filtro attivo che non lo e'. */
  [da, a].forEach(el => el && el.addEventListener("keydown", e => { if (e.key === "Enter") applicaCal(); }));
  /* `change` scatta quando si sceglie dal calendario nativo: applica solo se entrambe
     le date sono piene, altrimenti a metà selezione partirebbe un render inutile. */
  [da, a].forEach(el => el && el.addEventListener("change", () => { if (da.value && a.value) applicaCal(); }));
})();

/* hsub svuotato: il nome e il sottotitolo non servono, la banda verde dice tutto */
document.getElementById("hsub").innerHTML = "";

/* La banda in testa dice CHE COSA si sta guardando. Con i dati reali diventa verde e
   riporta i conteggi dell'ingestione: fatture lette, righe classificate, copertura in
   euro. Deve dire anche cosa NON c'e' dentro, perche' un cruscotto con i costi veri e
   i ricavi assenti e' leggibile solo se dichiara quale meta' manca. */
const banda = document.getElementById("banda");
if (SENZA_CONTABILI) {
  /* nessun numero contabile a schermo: la banda (reale o dimostrativa) non ha niente da
     dichiarare, e "AMBIENTE DIMOSTRATIVO" sarebbe falso. Resta nascosta. */
} else if (D.meta.fonte === "aruba") {
  const cp = D.meta.copertura || {};
  const cnt = D.meta.conteggi || {};
  banda.className = "demo reale";
  /* Diceva: "lette da A (API documentata) il <data>". Due parole nostre in una riga che
     legge il cliente: `meta.rotta` e' il nome INTERNO della via di ingestione (serve a
     noi nel diario, non a lui), e "lette ... il <meta.generato>" non era nemmeno vero —
     `generato` e' quando build_reale ha CALCOLATO le metriche, non quando le fatture
     sono state scaricate. Resta il fatto che conta: da dove vengono e a che ora sono
     state ricalcolate. La rotta continua a viaggiare nel payload per noi. */
  /* "dal provider di fatturazione elettronica" e non "dal cassetto fiscale": le fatture
     passive arrivano dallo SDI via provider del cliente, l'Agenzia delle Entrate qui non
     c'entra (README, "Ingestione fatture"). Scriverlo sbagliato sarebbe una fonte finta. */
  /* `database_generato` PRIMA di `generato`, con quello come fallback (23/09). Questa e'
     rimasta l'UNICA riga in cui il cliente legge l'eta' dei dati: il footer che la portava
     (`#bt`) e' stato rimosso in a9104bc insieme al testo "MVP dimostrativo", e con lui e'
     uscito di scena il solo punto che mostrava l'ora del DATABASE. `meta.generato` e'
     quando build_reale ha calcolato le metriche — su un payload rigenerato dal notturno i
     due istanti distano minuti, ma dopo un deploy senza sync possono distare giorni, e il
     numero giusto da mostrare qui e' sempre quello del database. */
  const quandoDati = D.meta.database_generato || D.meta.generato;
  banda.innerHTML = "✅ <b>DATI REALI</b>"
    + " · " + num(D.acquisti.length) + " fatture"
    + " · " + eur(cp.spesa_totale) + " acquisti"
    + " · aggiornato <span id='bt'>" + esc(M.dtIT(String(quandoDati))) + "</span>"
    + (cnt.errori ? " · <b style='color:var(--tx-bad,#ffa198)'>" + num(cnt.errori) + " scarti</b>" : "");
} else {
  /* Il testo della demo vive QUI e non nell'HTML statico: prima il markup nasceva gia'
     con "AMBIENTE DIMOSTRATIVO — dati sintetici" e questo ramo ci attaccava solo i
     conteggi. Con i dati reali quel testo lampeggiava in cima a ogni caricamento, prima
     che /api/dati rispondesse. Scriverlo da qui costa una riga e lo rende impossibile:
     l'avviso esiste solo se il payload e' davvero sintetico. */
  banda.className = "demo";
  banda.innerHTML = "\u26a0\ufe0f <b>AMBIENTE DIMOSTRATIVO</b> — dati sintetici generati per validare "
    + "struttura e navigazione. Nessun dato reale del locale. <b>"
    + num(D.ricavi.length) + " righe ricavo · " + num(D.acquisti.length) + " fatture acquisto</b>";
}
/* La banda nasce `hidden`: si mostra solo ora, che il testo e' quello verificato sul payload. */
banda.hidden = SENZA_CONTABILI;
/* ETA' DEI DATI, a schermo e non solo in un'intestazione HTTP.
   `boot.js` copia due intestazioni distinte, e la distinzione e' il cuore di questo
   blocco (23/09):
     `meta.database_generato`   — quando il notturno ha SCRITTO questi numeri;
     `meta.database_verificato` — quando la catena Aruba→classificazione→database ha
                                  girato per intero l'ultima volta senza errori.
   La soglia si misura sul SECONDO. Sul primo era un difetto: il caso normale del notturno
   e' il SALTO (zero fatture nuove nella finestra di 30 giorni → niente da ricalcolare →
   `generato` fermo per costruzione). Il 23/09 il cron e' girato alle 03:15 con esito ok, e
   alle 20:57 dello stesso giorno questo blocco avrebbe scritto al cliente "l'aggiornamento
   automatico notturno non e' andato a buon fine". Un cartello rosso che compare ogni
   weekend e in ogni settimana di calma dei fornitori e' esattamente l'avviso che nessuno
   legge piu' il giorno che conta — la ragione per cui esiste la soglia, girata contro se
   stessa.
   Il notturno gira alle 3:15; oltre le 26 ore senza una passata riuscita qualcosa e'
   fermo, e il cliente deve vederlo senza dipendere dalla mia sentinella su Telegram.
   Sotto le 26 h non si scrive nulla. */
(function eta() {
  /* Fallback su `generato` quando `verificato` manca: payload servito da un'API vecchia o
     riga scritta prima della colonna. Il comportamento vecchio (soglia su `generato`) e'
     peggiore ma noto; l'alternativa — tacere in assenza del dato nuovo — spegnerebbe
     l'avviso proprio nel caso in cui non si sa se il cron e' vivo, ed e' inaccettabile:
     questo cartello esiste per il guasto silenzioso. */
  const g = D.meta.database_generato;
  const v = D.meta.database_verificato || g;
  if (!v) return;                       // modo single-file: nessuna API, nessuna eta'
  const ore = (Date.now() - new Date(v).getTime()) / 36e5;
  if (!isFinite(ore) || ore < 26) return;
  /* Si passa ai GIORNI solo da 48 h. `Math.floor(ore/24)` da 26 a 47 ore diceva
     "1 giorno", cioe' arrotondava per DIFETTO l'eta' dei dati proprio nel cartello
     che esiste per dichiararla: a 30 h di ritardo (notturno morto da una notte e
     mezza) il cliente leggeva un numero piu' rassicurante del vero. Sotto le 48 h
     le ore sono anche l'unita' utile: dicono se e' saltata una passata o due. */
  const gg = Math.floor(ore / 24);
  const quando = gg >= 2 ? gg + " giorni" : Math.round(ore) + " ore";
  const av = document.createElement("div");
  av.className = "demo";
  av.style.cssText = "border-left:3px solid #f85149";
  /* Si nominano ENTRAMBI gli istanti quando differiscono. Un cartello che dice solo
     "ultimo aggiornamento del database <data>" davanti a un guasto lascia aperta la
     domanda che serve per capirlo: il notturno non gira, o gira e non trova fatture?
     Dirlo qui costa una riga e risparmia la telefonata. */
  const dettaglio = (g && v && g !== v)
    ? "ultima passata riuscita " + esc(M.dtIT(String(v)))
      + ", dati calcolati il " + esc(M.dtIT(String(g)))
    : "ultimo aggiornamento del database " + esc(M.dtIT(String(v)));
  av.innerHTML = "\u26a0 <b>DATI NON AGGIORNATI DA " + esc(quando.toUpperCase()) + "</b> \u2014 "
    + dettaglio
    + ". L'aggiornamento automatico notturno non \u00e8 andato a buon fine: "
    + "i numeri qui sotto sono veri ma <b>vecchi</b>, e non comprendono le fatture arrivate dopo.";
  banda.parentNode.insertBefore(av, banda.nextSibling);
})();

/* `#bt` vive DENTRO la banda (vedi sopra), non piu' in un footer: quello con `id="bt"` e'
   stato rimosso in a9104bc. La riga che lo cercava nel documento restava qui a non trovare
   niente — codice morto che dava l'impressione che l'ora del database fosse ancora scritta
   da qualche parte, mentre nessuno la mostrava piu'. Non serve piu' nulla qui. */
render();
let _lastWidth = window.innerWidth;
window.addEventListener("resize", () => {
  if (window.innerWidth !== _lastWidth) {
    _lastWidth = window.innerWidth;
    clearTimeout(window._rz);
    window._rz = setTimeout(render, 180);
  }
});
})();
