/* MEDUZA — viste: magazzino, budget, stress test (il food cost sta in views_foodcost.js) */
(function () {
"use strict";
const M = window.MEDUZA, D = M.D;
const { eur, num, pct, kEur, esc, sum, byDesc, delta, dlHtml, chart, legend, bar, dIT } = M;
const V = window.VIEWS;
const card = V._card, canvasCard = V._canvasCard, tbl = V._tbl;

/* ============================================================ MAGAZZINO */
V.magazzino = function () {
  const mg = D.magazzino || [];
  /* D-232 (10/11): scheda «LAVORI IN CORSO». Coi dati veri ci sono i CARICHI (carico_45gg, valore, ultimo_carico) ma non la giacenza: `giacenza`
     e `copertura_gg` sono null per costruzione (build_reale.js: mancano gli scarichi). Nella demo invece ci sono (simulati). Si mostra quello che c'e'. */
  const conGiac = mg.some(x => x.giacenza != null);
  const val = sum(mg, x => x.valore);
  const maxV = mg.reduce((m, x) => Math.max(m, x.valore || 0), 0) || 1;
  const critici = conGiac ? mg.filter(x => x.copertura_gg != null && x.copertura_gg < 3).length : 0;

  /* Finestra PROPRIA (45 gg di carichi), decisa da build_reale.js e non dal selettore.
     Va dichiarato: una tendina che sembra filtrare e non filtra e' il modo di far leggere
     al cliente i numeri di un periodo diverso da quello che crede (D-044). */
  let h = "<div class='sh'>Magazzino<span class='mod'>M4 · dip. D1</span></div>"
    + "<div class='sd'>" + (conGiac ? "Giacenze valorizzate a prezzo medio di carico" : "Merce arrivata, valorizzata al prezzo di fattura") + " · ultimi 45 giorni di movimenti</div>"
    + V._periodoAltrove("Carichi degli ultimi 45 giorni, finestra fissa",
        (D.meta.periodo && D.meta.periodo.a) ? M.isoD(new Date(M.dparse(D.meta.periodo.a) - 44 * 864e5)) : null,
        D.meta.periodo && D.meta.periodo.a)
    + "<div class='gapb'><b>Lavori in corso.</b> I <b>carichi</b> arrivano dalle fatture (fonte solida). "
    + (conGiac
      ? "Gli <b>scarichi</b> no: nei numeri qui sotto il consumo è <b>simulato</b>."
      : "La <b>giacenza</b> e gli <b>scarichi</b> non ci sono ancora: servono lo scarico da ricetta a ogni piatto venduto (POS + ricette) oppure un inventario periodico. "
        + "Qui sotto vedi la merce <b>arrivata</b> negli ultimi 45 giorni, non quanto c'è in cella.")
    + "</div>";

  h += "<div class='grid " + (conGiac ? "g4" : "g3") + "'>"
    + card(conGiac ? "Valore giacenza" : "Valore arrivato (45 gg)", eur(val))
    + card("Articoli", num(mg.length))
    + (conGiac
      ? card("Copertura media", num(sum(mg, x => x.copertura_gg || 0) / (mg.length || 1), 1) + " gg")
        + card("Sotto 3 gg copertura", num(critici), critici ? "<span class='dn'>rischio rottura stock</span>" : "<span class='up'>ok</span>")
      : card("Ultimo carico", mg.length ? dIT(mg.reduce((m, x) => (x.ultimo_carico > m ? x.ultimo_carico : m), "")) : "—"))
    + "</div>";

  const colonne = conGiac
    ? ["Prodotto", "Categoria", "Giacenza", "Valore", "Copertura", "Ultimo lotto", "Ultimo carico", ""]
    : ["Prodotto", "Categoria", "Arrivato (45 gg)", "Valore", "Ultimo carico", ""];
  const riga = x => conGiac
    ? { c: [esc(x.prodotto), "<span class='p'>" + esc(x.categoria) + "</span>",
        (x.giacenza == null ? "—" : num(x.giacenza, 1) + " " + x.unita), eur(x.valore),
        x.copertura_gg == null ? "—" : "<span class='pill " + (x.copertura_gg < 3 ? "a" : x.copertura_gg < 7 ? "m" : "g") + "'>" + num(x.copertura_gg, 1) + " gg</span>",
        "<span class='p'>" + esc(x.ultimo_lotto || "—") + "</span>", dIT(x.ultimo_carico), bar(x.valore, maxV)] }
    : { c: [esc(x.prodotto), "<span class='p'>" + esc(x.categoria) + "</span>",
        (x.carico_45gg == null ? "—" : num(x.carico_45gg, 1) + " " + x.unita), eur(x.valore), dIT(x.ultimo_carico), bar(x.valore, maxV)] };
  h += "<div class='card' style='margin-top:14px'>"
    + (mg.length ? tbl(colonne, mg.map(riga)) : "<div class='sd'>Nessun carico negli ultimi 45 giorni.</div>")
    + "</div>";
  return { html: h };
};

/* ============================================================= FOOD COST */
/* In src/views_foodcost.js (D-118): distinte base, costo dai prezzi pagati, import dal foglio Excel.
   Prima qui c'era la tabella dimostrativa sui piatti sintetici del seed. */

/* ================================================================ BUDGET */
V.budget = function () {
  const r = M.range(0);
  const gg = r.gg;
  /* le voci delle fatture hanno un budget (= l'osservato); quelle fuori fattura (D-242) no: il budget e' quanto era stato pianificato, e per un costo scritto a
     mano la pianificazione e' lui stesso. Il loro scostamento e' zero: compaiono perche' pesano nel totale, non perche' si possano «sforare». */
  const extra = M.costiExtraIn(r).map(x => ({ voce: x.voce, eff: x.importo, bud: x.importo, d: 0 }));
  const rows = Object.entries(D.costi_fissi).map(([voce, v]) => {
    const eff = v * gg / 30, bud = D.budget[voce] * gg / 30;
    return { voce, eff, bud, d: eff - bud };
  }).concat(extra).sort(byDesc(x => Math.abs(x.d)));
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
  const annual = { fatt: k.fatt / k.r.gg * 365, mat: k.materie / k.r.gg * 365, fissi: M.fissiTot * 12 + M.costiExtraAnnuo(k.r) };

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
  ["confronto_locali", "Prezzi Tuka vs Meduza", "s-confronto_locali"],
  /* Fatture (D-141): l'archivio delle fatture, coi dati propri da /api/fatture. */
  ["fatture", "Fatture", "s-fatture"],
  /* Scontrini (D-219): gli scontrini della cassa (ZMenu), letti come su carta. Permesso proprio, «cassa»: non dipende dai dati contabili. */
  ["scontrini", "Registro di cassa", "s-scontrini"],
  ["centri-ricavo", "Centri di ricavo", "s-centri-ricavo"],
  ["camerieri", "Performance camerieri", "s-camerieri"],
  /* Centri di costo (D-190/D-191): spesa e budget per reparto, con un solo permesso, «reparti». */
  ["reparti", "Centri di costo", "s-reparti"],
  /* Ordini e consegne (D-191): lista della spesa per centro, ordini ai fornitori su WhatsApp, merce arrivata. Stesso permesso dei centri. */
  ["ordini", "Ordini", "s-ordini"],
  /* Fornitori (D-193): la scheda del fornitore, con dati bancari e contratti: solo il livello 1 (permesso «accessi»). */
  ["fornitori", "Fornitori", "s-fornitori"],
  /* Note articoli (D-246): gli articoli segnalati con 🚩 dalla scheda, con i commenti. Si legge con i contabili, si scrive con «promemoria». */
  ["noteart", "Note articoli", "s-noteart"],
  ["alert", "Monitoraggio statistico", "s-alert"],
  /* Preventivi (D-108): richieste di prezzo ad altri fornitori, con un permesso proprio. */
  ["preventivi", "Preventivi", "s-preventivi"],
  ["magazzino", "Magazzino", "s-magazzino"],
  ["foodcost", "Food cost", "s-foodcost"],
  ["confronto", "Confronto A/B", "s-confronto"],
  ["budget", "Budget", "s-budget"],
  ["stress", "Stress test", "s-stress"],
  /* Tracciabilità: non dipende dal payload contabile, gestisce i propri dati via API. */
  /* il modulo si chiama HACCP (D-140, richiesta del cliente); la chiave resta «tracciabilita» */
  ["tracciabilita", "HACCP", "s-tracciabilita"],
  /* Promemoria (09/10, richiesta del cliente): dopo Tracciabilita', senza emoji nel nome. */
  ["promemoria", "Promemoria", "s-promemoria"],
  /* Setup (D-209): macro, categorie, gruppi, emoji, cestino e le scelte fatte a mano, tutto modificabile in un posto. Permesso dei benchmark. */
  ["setup", "\u2699\uFE0F Setup", "s-setup"],
  /* Gestione accessi (D-072): la vede solo il livello 1. */
  /* Ordini di servizio (D-243): i menu delle feste contrattualizzate, letti dalla cucina. Permesso proprio, «servizio»; non dipende dai dati contabili. */
  ["servizio", "Ordini di servizio", "s-servizio"],
  ["dipendenti", "Gestione dipendenti", "s-dipendenti"],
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
  ["Entrate", ["cockpit", "overview", "ce", "ricavi", "scontrini", "centri-ricavo", "camerieri"]],
  ["Acquisti e prezzi", ["referenze", "confronto_locali", "fatture", "reparti", "ordini", "fornitori", "noteart", "alert", "preventivi"]],
  ["Cucina e magazzino", ["servizio", "magazzino", "foodcost"]],
  ["Analisi", ["confronto", "budget", "stress"]],
  ["Operativit\u00e0", ["tracciabilita", "promemoria"]],
  ["Amministrazione", ["dipendenti", "setup", "accessi"]],
];
/* Le schede con il badge: chiave -> testo (il CSS `.nb` lo mette in maiuscolo). Magazzino e' un lavoro in corso (D-232). */
const WIP = { magazzino: "Lavori in corso" };
/* La domanda a cui risponde ogni pagina: sta sotto il titolo, cosi' chi entra sa cosa guarda. */
const DOMANDA = {
  cockpit: "Come sta andando adesso: incassi, costi e margine a colpo d'occhio.",
  overview: "Ricavi, costi e margine per centro di lavoro.",
  ce: "Il conto economico del periodo scelto.",
  ricavi: "Quanto incassa ogni centro, per giorno e per coperto.",
  fatture: "Cercale, filtrale, aprile come sono nell'XML e segna quelle pagate.",
  reparti: "Quanto spende ogni reparto, a cosa serve e quanto manca al suo budget.",
  fornitori: "Anagrafica, dati bancari, contratti e obiettivi di ogni fornitore, e quanto compri da lui per gruppo.",
  servizio: "I menu delle feste: cosa ha scelto il cliente, quante persone, la lista della spesa e, per il livello 1, quanto vale la festa.",
  noteart: "Gli articoli segnalati con 🚩 e i commenti su ciascuno: cerca per articolo, archivia quelli risolti.",
  ordini: "La lista della spesa di ogni centro, l'ordine ai fornitori e la merce arrivata.",
  alert: "Quali prezzi sono cambiati, di quanto, e quanto ti costa.",
  preventivi: "Chiedi prezzi ad altri fornitori e confrontali con quelli che paghi.",
  magazzino: "Cosa è arrivato in cucina e, a lavori finiti, quanto ne resta.",
  foodcost: "Quanto costa ogni piatto, dai prezzi che paghi, e quanto pesa sul prezzo di vendita.",
  confronto: "Due periodi a confronto, voce per voce.",
  confronto_locali: "Quali articoli acquistati in entrambi i locali costano di più a Tuka o a Meduza?",
  budget: "Obiettivi contro risultato.",
  stress: "Cosa succede al margine se cambiano prezzi o volumi.",
  tracciabilita: "Registro HACCP della merce in arrivo.",
  promemoria: "I prezzi che hai annotato, prodotto per prodotto.",
  accessi: "",
  dipendenti: "Anagrafiche, mansioni, documenti privati e turni settimanali.",
  setup: "Modifica nomi, emoji, categorie, cestino e tutte le scelte fatte a mano: valgono anche per le fatture che arriveranno.",
};
/* nome a schermo: senza emoji iniziale ne' "— WIP" finale */
const pulito = lab => String(lab).replace(/^[^A-Za-z\u00C0-\u017F]+/, "").replace(/\s*\u2014\s*WIP$/, "");
const schedaCassa = k => k === "scontrini" || k === "camerieri" || k === "centri-ricavo";
/* D-312 (Walter, 07/12): Setup e' solo del livello 1 (non e' un permesso assegnabile). Senza sessione (file singolo) resta aperto come sempre. */
const eLivello1 = () => { const s = window.MEDUZA_SESSIONE; return !s || s.livello === 1; };
const permessoDi = k => k === "setup" ? "accessi" : k === "fornitori" ? "accessi" : schedaCassa(k) ? "cassa" : k === "servizio" ? "servizio" : (k === "tracciabilita" || k === "accessi" || k === "preventivi" || k === "foodcost" || k === "reparti") ? k : (k === "ordini" ? "reparti" : "contabili");
/* Ordini e consegne (D-217): si apre con «tutto» (reparti), con «Ordini — creare» o con «Consegne — registrare». Gli altri permessi restano uno solo. */
const puoVedere = k => k === "ordini" ? (M.puo("reparti") || M.puo("ordini_crea") || M.puo("ordini_consegna"))
  : k === "setup" ? eLivello1()
  : k === "dipendenti" ? window.MEDUZA_SESSIONE?.livello === 1
  : k === "centri-ricavo" ? M.puo("cassa") && (!window.MEDUZA_SESSIONE || window.MEDUZA_SESSIONE.locale === "meduza")
  : k === "confronto_locali" ? !!window.MEDUZA_SESSIONE && window.MEDUZA_SESSIONE.fonte !== "chat" && M.puo("confronto_locali") && ["tuka", "meduza"].every(id => window.MEDUZA_SESSIONE.locali?.some(l => l.id === id))
  : k === "fatture" ? (M.puo("fatture_tutte") || M.puo("fatture_fb"))           // D-312: archivio completo, o solo cibo e bevande
  : M.puo(permessoDi(k));
const TABS_OK = TABS.filter(t => puoVedere(t[0]));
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
const SPENTE = Object.assign({}, (D.meta && D.meta.viste_spente) || {});
/* ...tranne il Food cost (D-118), che da oggi ha una fonte sua: le distinte su /api/foodcost e i prezzi
   delle fatture gia' nel payload. Il notturno (build_reale.js) la dichiara ancora spenta perche' non
   calcola piatti, ed e' vero: non toccarlo vuol dire non cambiare il contratto dei dati. */
delete SPENTE.foodcost;
/* ...e il Magazzino (D-232): scheda attiva, con il badge «Lavori in corso». I carichi sono veri, le giacenze ancora no: lo dice la pagina. */
delete SPENTE.magazzino;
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
/* Si parte sempre da Articoli (Walter, 15/11); se il livello non la vede, dalla prima permessa. */
let TAB = TABS_ON.some(t => t[0] === "referenze") ? "referenze" : (TABS_ON.length ? TABS_ON[0][0] : "cockpit");

/* ------------------------------------------------- selettore periodo (preset + calendario)
 * Vive QUI, nell'header, e non dentro le viste: una tendina per vista significa tredici
 * stati che divergono, e il cliente che confronta due schede vedrebbe due periodi diversi
 * credendo di guardare lo stesso. Un solo stato in `app.js`, un solo selettore a schermo,
 * tutte le sezioni che ne discendono. Vedi D-044. */
let NOTA = "";                     // avviso dell'ultima validazione (es. intervallo ristretto)

/* IL CALENDARIO OLTRE I DATI (Walter, 09/11): in Fatture si guardano anche le scadenze future, quindi il calendario arriva fino a due anni dopo oggi.
   Si rimette ogni volta che si ridisegna la barra, cosi' vale anche se la sezione si apre senza passare da vaiA (pagina ricaricata). Uscendone,
   un intervallo scelto che andava oltre i dati si stringe di nuovo ai dati, come ha sempre fatto il calendario. */
const CALENDARIO_AVANTI = { fatture: 730 };
function limiteCalendario() {
  if (TAB === "referenze") {
    const ultima = (window.OMAGGI_ARTICOLO_DB || []).reduce((d, o) => o.data > d ? o.data : d, D.meta.periodo.a);
    M.setFineSezione(ultima);
    M.setLimiteA(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }));
    return;
  }
  const gg = CALENDARIO_AVANTI[TAB];
  if (!gg) { M.setLimiteA(null); return; }
  const d = new Date(); d.setDate(d.getDate() + gg);
  M.setLimiteA(M.isoD(d));
}
function dipingiPeriodo() {
  limiteCalendario();
  let cust = M.getCustom();
  if (cust && cust.to > M.LIMITI.a) { NOTA = M.setCustom({ from: cust.from, to: cust.to }) || ""; cust = M.getCustom(); }
  // Il periodo breve resta il default interno di Scontrini e Camerieri, non un pulsante della barra.
  document.getElementById("per").innerHTML = M.PERIODI.filter(p => p.k !== "15").map(p =>
    "<button data-k='" + p.k + "'"
    /* Con un intervallo a calendario attivo i preset NON restano accesi: mostrare
       "30 giorni" illuminato mentre si guarda agosto e' la bugia piu' facile da
       raccontare a un cruscotto. Si spengono e dichiarano chi comanda. */
    + (cust ? " class='off'" : (M.getPer() === p.k ? " class='on'" : "")) + ">" + p.lab + "</button>").join("");
  document.querySelectorAll("#per button").forEach(b => b.onclick = () => {
    M.setCustom(null); NOTA = ""; M.setPer(b.dataset.k); perChiudi(); renderPeriodo();
  });

  const da = document.getElementById("d-da"), a = document.getElementById("d-a");
  const cal = document.getElementById("cal"), tastoCal = document.getElementById("cal-toggle");
  if (da && a) {
    /* `min`/`max` sugli input: il calendario del browser non offre giorni che il
       database non ha. Meglio impedire la domanda che rispondere "nessun dato". */
    da.min = a.min = M.LIMITI.da; da.max = a.max = M.LIMITI.a;
    const r = cust || M.range(0);
    da.value = r.from; a.value = r.to;
    if (cal) cal.classList.toggle("on", !!cust);
    if (tastoCal) tastoCal.classList.toggle("on", !!cust);
  }
  const nota = document.getElementById("pernota");
  if (nota) {
    nota.innerHTML = NOTA ? "⚠ " + esc(NOTA)
      : (cust ? "<span style='color:var(--tx3)'>Intervallo scelto: <b style='color:var(--tx2)'>"
          + esc(dIT(cust.from)) + " \u2192 " + esc(dIT(cust.to)) + "</b> \u00b7 " + cust.gg
          + " giorni \u00b7 vale per tutte le sezioni</span>" : "");
  }
  /* la riga del telefono (D-124): il periodo scelto, in parole e date, e l'avviso se c'e' */
  const sint = document.getElementById("per-sint-t");
  if (sint) {
    const r = cust || M.range(0), p = M.PERIODI.find(x => x.k === M.getPer());
    sint.textContent = (NOTA ? "\u26a0 " : "") + (cust ? "dal " + dIT(cust.from) + " al " + dIT(cust.to)
      : (p ? p.lab + " \u00b7 " : "") + dIT(r.from) + " \u2192 " + dIT(r.to));
  }
}
function mostraCal(apri, tornaAlTasto = false) {
  const cal = document.getElementById("cal"), tasto = document.getElementById("cal-toggle");
  if (!cal || !tasto || cal.hidden === !apri) return;
  cal.hidden = !apri;
  tasto.setAttribute("aria-expanded", String(apri));
  if (apri) {
    const r = M.getCustom() || M.range(0), da = document.getElementById("d-da"), a = document.getElementById("d-a");
    da.value = r.from; a.value = r.to;
    da.focus({ preventScroll: true });
  } else if (tornaAlTasto) tasto.focus({ preventScroll: true });
  V._aggiornaFissi?.();
}
/* Aperta/chiusa sul telefono (D-124): si apre col tocco sulla riga, si richiude dopo la scelta. */
function perChiudi() {
  const b = document.getElementById("mdz-barra"), s = document.getElementById("per-sint");
  mostraCal(false);
  if (b) b.classList.remove("aperto");
  if (s) s.setAttribute("aria-expanded", "false");
}

function applicaCal() {
  const da = document.getElementById("d-da"), a = document.getElementById("d-a");
  if (!da || !a) return;
  if (!da.value) { da.reportValidity(); return; }
  if (!a.value) { a.reportValidity(); return; }
  const msg = M.setCustom({ from: da.value, to: a.value });
  NOTA = msg || "";
  if (!msg) chiudiCalApplicato();
  renderPeriodo();
}

function chiudiCalApplicato() {
  perChiudi();
  document.getElementById(window.matchMedia?.("(max-width: 860px)")?.matches ? "per-sint" : "cal-toggle")?.focus({ preventScroll: true });
}

function dipingiLato() {
  const app = document.querySelector(".app"), b = document.getElementById("nav-lato");
  if (app) app.classList.toggle("chiuso", LATO_CHIUSO);
  /* la barra del periodo ha la stessa griglia del menu (D-184): si stringe con lui */
  const bp = document.getElementById("mdz-barra");
  if (bp) bp.classList.toggle("chiuso", LATO_CHIUSO);
  if (!b) return;
  /* a menu chiuso il pulsante sta nella colonna del logo, sotto «Indietro» (le stesse misure: i tre si leggono come una colonna); a menu aperto
     sta nell'angolo del menu. E' lo STESSO elemento che cambia posto, quindi il gestore del clic e lo stato restano. */
  const sx = document.querySelector("#mdz-barra .per-sx"), nav = document.getElementById("nav");
  if (LATO_CHIUSO && sx) { if (b.parentNode !== sx) sx.appendChild(b); }
  else if (nav && nav.parentNode && b.nextSibling !== nav) nav.parentNode.insertBefore(b, nav);
  const t = LATO_CHIUSO ? "Apri il menu delle sezioni" : "Chiudi il menu delle sezioni";
  b.title = t; b.setAttribute("aria-label", t);
  b.setAttribute("aria-expanded", LATO_CHIUSO ? "false" : "true");
}
/* L'animazione c'e' solo al clic (classe `anima`). Finita, i grafici si ridisegnano sulla larghezza
   nuova come al cambio di tema, senza rifare la vista; i quadranti del Cruscotto non hanno
   __ridisegna e fissano la misura della tela alla nascita (D-116), quindi per loro si rifa' la vista. */
function latoCambia(chiuso, senzaMemoria) {
  LATO_CHIUSO = chiuso;
  /* la chiusura automatica (a ogni pagina aperta) NON si ricorda: ricaricando la pagina il menu e' come l'ha lasciato la scelta a mano */
  if (!senzaMemoria) { try { localStorage.setItem(K_LATO, chiuso ? "chiuso" : "aperto"); } catch (e) {} }
  const app = document.querySelector(".app"), bp = document.getElementById("mdz-barra");
  if (app) app.classList.add("anima");
  if (bp) bp.classList.add("anima");
  dipingiLato();
  clearTimeout(LATO_T);
  LATO_T = setTimeout(() => {
    if (app) app.classList.remove("anima");
    if (bp) bp.classList.remove("anima");
    const cv = [...document.querySelectorAll("section.on canvas")];
    if (cv.some(c => typeof c.__ridisegna !== "function")) { render(); return; }
    for (const c of cv) try { c.__ridisegna(); } catch (e) {}
  }, 340);
}

/* CAMBIARE PERIODO NON CHIUDE NIENTE (D-138, richiesta del cliente: «se cambio data non si deve chiudere la
   sezione in cui mi trovo e la vista, deve solo aggiornarsi»). La pagina si rifa' coi numeri nuovi, ma prima si
   ricorda quali tendine erano aperte e dove si era scesi, e dopo le riapre e torna li'. Una tendina si
   riconosce dai suoi attributi data-* e da quelli delle tendine che la contengono (data-cat, data-sub,
   data-grp...: non cambiano col periodo, il testo del titolo si'); una che nel periodo nuovo non c'e' resta
   fuori. Solo per il periodo: un salvataggio o un cambio di sezione ridisegnano come prima. */
let TIENI_VISTA = false;
const _firmaDet = d => [...d.attributes].filter(a => a.name.indexOf("data-") === 0 || (a.name === "id" && /^[a-z-]+$/i.test(a.value)))
  .map(a => a.name + "=" + a.value).sort().join("&");
function _chiaveDet(d, root) {
  const p = [];
  for (let x = d; x && x !== root; x = x.parentElement) {
    if (x.tagName !== "DETAILS") continue;
    const k = _firmaDet(x);
    if (!k) return null;
    p.push(k);
  }
  return p.reverse().join(">");
}
function vistaPrima(sec) {
  const aperte = [];
  sec.querySelectorAll("details[open]").forEach(d => { const k = _chiaveDet(d, sec); if (k) aperte.push(k); });
  return { aperte, y: window.scrollY || window.pageYOffset || 0 };
}
/* Piu' passate, dopo i «toggle»: certe tendine disegnano il contenuto solo quando si aprono (D-094), e
   quelle dentro esistono solo dopo. */
function vistaDopo(sec, v, dopoApertura) {
  const resto = new Set(v.aperte);
  const passa = () => {
    if (!resto.size) return;
    sec.querySelectorAll("details").forEach(d => {
      const k = _chiaveDet(d, sec);
      if (k && resto.has(k)) { resto.delete(k); if (!d.open) d.open = true; }
    });
  };
  /* si torna dove si era solo se ci si era mossi (e dove lo scroll non c'e', come nei test, non si chiede) */
  const torna = () => { if (v.y > 0 && (window.scrollY || 0) !== v.y) window.scrollTo(0, v.y); };
  passa();
  /* Articoli: ricostruisce i soli contenuti riaperti prima di misurare la posizione. */
  if (v.y > 0) dopoApertura?.();
  torna();
  let giri = 0;
  const ancora = () => { passa(); torna(); if (resto.size && ++giri < 6) setTimeout(ancora, 0); };
  setTimeout(ancora, 0);
}
/* LA FRECCIA INDIETRO (Walter, 28/10: «sempre, in alto a sinistra, fissa, per tornare alla schermata precedente, valida per tutte le sezioni»).
   Una PILA di schermate: ogni cambio di scheda mette in pila quella che si lascia (con il punto in cui si era arrivati scorrendo), e la freccia
   la riprende. UN SOLO punto cambia scheda, `vaiA`: menu, link fra schede e freccia passano tutti da li', cosi' la pila non si sfasa mai.
   Le regole: cambiare verso la scheda in cui si e' gia' non mette niente in pila; tornare indietro non mette in pila (altrimenti si girerebbe in
   cerchio); la pila e' di 30 voci; una scheda non piu' permessa si salta; con la pila vuota la freccia e' spenta, mai assente. */
const PILA = [];
const PILA_MAX = 30;
/* LE RICERCHE SI SVUOTANO ENTRANDO E USCENDO DA UNA SEZIONE (Walter, 29/10: «pulire il campo di ricerca se entro/esco dalla sezione»).
   Ogni vista che ha un campo di ricerca registra qui la funzione che lo azzera (`MEDUZA_RICERCHE[scheda] = () => …`); `vaiA` la chiama
   per la scheda che si lascia, prima di cambiare, cosi' tornandoci il campo e' vuoto e l'elenco intero. Restano i filtri a scelta
   (categoria, stato, ordine): sono scelte, non testo. La freccia «Indietro» ripristina la posizione, non il testo cercato. */
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
function svuotaRicerca(tab) {
  const f = window.MEDUZA_RICERCHE[tab];
  if (typeof f === "function") { try { f(); } catch (e) { /* una ricerca che non si azzera non deve fermare la navigazione */ } }
}
/* IL PERIODO DI PARTENZA DI UNA SEZIONE (Walter, 04/11: «in quella sezione il default del tempo deve essere 15 giorni»). Entrando in una sezione che ne ha
   uno, la barra in alto passa a quel periodo; uscendone torna quello che c'era prima, cosi' le altre schermate restano sul loro. Dentro la sezione la barra
   si usa come sempre. Si ricorda UNA volta sola: passare da una sezione con default a un'altra con default non perde il periodo originale. */
const PER_SEZIONE = { scontrini: "15", camerieri: "15", "centri-ricavo": "15" };
/* ...e dove FINISCE: di norma all'ultima fattura, ma una sezione con una fonte sua (la cassa) finisce sul suo ultimo giorno di dati (Walter, 04/11: «gli ultimi
   veri 15 giorni disponibili di scontrini»). Se l'ultimo giorno non e' ancora noto (prima richiesta) si parte dalle fatture e la sezione, appena lo sa,
   ridisegna la barra (window.MEDUZA_RENDER). Vale solo dentro la sezione: uscendone la fine torna quella di sempre. */
let PER_PRIMA = null;                   // { per, custom } di prima di entrare in una sezione con un periodo suo
function periodoDellaSezione(tab) {
  if (tab === TAB) return;
  if (schedaCassa(tab) && schedaCassa(TAB)) return;
  /* la fine dei preset che la sezione aveva spostato sui suoi dati si toglie SUBITO uscendo, prima di rimettere il periodo di prima */
  if ((PER_SEZIONE[TAB] && !PER_SEZIONE[tab]) || TAB === "referenze") M.setFineSezione(null);
  const nuovo = PER_SEZIONE[tab];
  if (nuovo) M.setFineSezione(window.MEDUZA_SCONTRINI?.fine?.());
  if (nuovo && !PER_PRIMA) PER_PRIMA = { per: M.getPer(), custom: M.getCustom() };
  if (nuovo) { M.setCustom(null); M.setPer(nuovo); NOTA = ""; return; }
  if (PER_PRIMA) {
    const p = PER_PRIMA; PER_PRIMA = null;
    if (p.custom) M.setCustom(p.custom); else { M.setCustom(null); M.setPer(p.per); }
    NOTA = "";
  }
}
function vaiA(tab, { indietro = false, y = 0, vista = null } = {}) {
  if (tab === TAB && TAB === "centri-ricavo" && window.MEDUZA_FESTE_RICAVI?.inModifica()) return true;
  if (tab !== TAB && TAB === "centri-ricavo" && window.MEDUZA_FESTE_RICAVI?.esci() === false) return false;
  if (tab !== TAB && TAB === "dipendenti" && window.MEDUZA_DIPENDENTI?.esci() === false) return false;
  if (tab !== TAB && TAB === "foodcost" && window.MEDUZA_FOODCOST?.primaDiUscire?.(true) === false) return false;
  if (tab !== TAB && TAB === "servizio") window.MEDUZA_SERVIZIO_UI?.esci();
  if (tab !== TAB) svuotaRicerca(TAB);
  periodoDellaSezione(tab);
  if (!indietro && tab !== TAB) {
    const articoli = TAB === "referenze" && document.getElementById("s-referenze");
    PILA.push({ tab: TAB, y: window.scrollY || 0, vista: articoli ? vistaPrima(articoli) : null });
    if (PILA.length > PILA_MAX) PILA.shift();
  }
  TAB = tab;
  render(vista);
  if (indietro && !vista) window.scrollTo(0, y || 0);
  else if (indietro && !y) window.scrollTo(0, 0);
  return true;
}
function tornaIndietro() {
  /* si salta quello che non c'e' piu' (una scheda non permessa nel locale cambiato) e quello che coincide con la scheda in cui si e' */
  while (PILA.length) {
    const v = PILA.pop();
    if (v.tab !== TAB && (TABS_ON.find(t => t[0] === v.tab) || TABS_OK.find(t => t[0] === v.tab))) {
      if (!vaiA(v.tab, { ...v, indietro: true })) PILA.push(v);
      return;
    }
  }
}
/* il bottone e' fisso fuori da ogni scheda (non si ridisegna con loro): qui si tiene solo acceso o spento, con l'etichetta della scheda di arrivo */
function aggiornaIndietro() {
  const b = document.getElementById("mdz-indietro");
  if (!b) return;
  let v = null;
  for (let i = PILA.length - 1; i >= 0 && !v; i--) if (PILA[i].tab !== TAB && (TABS_ON.find(t => t[0] === PILA[i].tab) || TABS_OK.find(t => t[0] === PILA[i].tab))) v = PILA[i];
  const t = v && (TABS_ON.find(x => x[0] === v.tab) || TABS_OK.find(x => x[0] === v.tab));
  b.disabled = !t;
  b.title = t ? "Torna a " + pulito(t[1]) : "Non c'\u00e8 una schermata precedente";
  b.setAttribute("aria-label", b.title);
}

function renderPeriodo() { TIENI_VISTA = true; render(undefined, true); }
function render(vistaIndietro, soloPeriodo = false) {
  dipingiPeriodo();
  const tieni = TIENI_VISTA;
  TIENI_VISTA = false;
  // Le viste della cassa aggiornano il periodo senza scollegare il guscio.
  if (schedaCassa(TAB) && TABS_ON.some(t => t[0] === TAB) && document.getElementById("s-" + TAB)?.classList.contains("on")
    && (TAB === "scontrini" ? window.MEDUZA_SCONTRINI?.aggiornaPeriodo?.(soloPeriodo)
      : TAB === "centri-ricavo" ? window.MEDUZA_SCONTRINI?.aggiornaCentri?.(soloPeriodo)
      : window.MEDUZA_SCONTRINI?.aggiornaCamerieri?.(soloPeriodo))) return;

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
    + esc(pulito(lab)) + (WIP[k] ? "<span class='nb'>" + esc(WIP[k]) + "</span>" : "") + "</button>";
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
    lato.innerHTML = "<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.4' stroke-linecap='round'"
      + " stroke-linejoin='round' aria-hidden='true'><path d='M4 7h16M4 12h16M4 17h16'/></svg>";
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
      const eraAperto = NAV_APERTO;
      NAV_APERTO = false;
      if (!vaiA(b.dataset.t)) { NAV_APERTO = eraAperto; return; }
      /* D-208 (Walter, 31/10): entrando in una sezione il menu laterale RESTA APERTO (prima si chiudeva da solo a ogni pagina, D-186).
         Si chiude solo a mano col pulsante ambra, e quella scelta si ricorda. Sul telefono il menu e' una tendina (NAV_APERTO). */
      /* sul telefono il menu sta sopra la pagina: dopo la scelta si va al titolo della pagina */
      const ph = document.getElementById("phead");
      if (ph && window.innerWidth <= 860 && typeof ph.scrollIntoView === "function") ph.scrollIntoView({ block: "start" });
    });
  const bAp = document.getElementById("nav-apri");
  /* Apri/chiudi il menu e «Non attive» NON ridisegnano la pagina: su Articoli (4 MB di HTML) ogni apertura costava 2 s sul computer, molti di piu' sul telefono. Si
     tocca solo il menu. */
  if (bAp) bAp.onclick = () => {
    NAV_APERTO = !NAV_APERTO;
    navEl.className = NAV_APERTO ? "aperto" : "";
    bAp.setAttribute("aria-expanded", NAV_APERTO ? "true" : "false");
    bAp.classList.toggle("aperto", NAV_APERTO);
  };
  const bSp = document.getElementById("nav-spente");
  if (bSp) bSp.onclick = () => {
    NAV_SPENTE = !NAV_SPENTE;
    bSp.setAttribute("aria-expanded", NAV_SPENTE ? "true" : "false");
    bSp.textContent = NAV_SPENTE ? "Nascondi non attive" : "Non attive (" + SPENTE_N + ")";
    const l = navEl.querySelector(".spente-l"); if (l) l.hidden = !NAV_SPENTE;
  };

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
  if (pbox && TAB === "dipendenti") pbox.style.display = "none"; // la matrice ha il suo selettore settimanale
  try { sessionStorage.setItem("mdz-tab", TAB); } catch (e) { /* senza memoria si riparte dalla scheda di default */ }
  const sec = document.getElementById(tab[2]);
  sec.className = "on";
  /* Testata della pagina: area, nome, e la domanda a cui la pagina risponde (D-111). */
  const ph = document.getElementById("phead");
  if (ph) {
    const g = GRUPPI.find(x => x[1].includes(tab[0]));
    ph.innerHTML = "<div class='ph-a'>" + (g ? g[0] : "") + "</div><h2>" + esc(pulito(tab[1]))
      + (WIP[tab[0]] ? " <span class='nb'>" + esc(WIP[tab[0]]) + "</span>" : "") + "</h2>"
      + (DOMANDA[tab[0]] ? "<p>" + DOMANDA[tab[0]] + "</p>" : "");
  }
  const vista = TAB === "referenze" && vistaIndietro?.aperte ? vistaIndietro : tieni ? vistaPrima(sec) : null;
  // Le riletture contabili non devono cancellare un campo del personale o un file selezionato.
  const out = TAB === "dipendenti" && sec.querySelector("#dip-root") ? null : V[TAB]();
  if (out) sec.innerHTML = out.html;

  /* Mostra il filtro prodotti nell'header solo sulla tab alert. */
  const attBox = document.getElementById("al-att-box");
  if (attBox) attBox.style.display = TAB === "alert" ? "" : "none";

  if (out?.after) out.after();
  /* l'avviso fisso degli aumenti di prezzo (views1.js): in ogni pagina, per chi ha la scheda Alert, finche' non lo si apre */
  if (window.MEDUZA_ALERT_AVVISO) { try { window.MEDUZA_ALERT_AVVISO(TABS_ON.some(t => t[0] === "alert")); } catch (e) { /* un guasto dell'avviso non ferma la pagina */ } }
  if (vista) vistaDopo(sec, vista, out?.dopoRipristino);
  /* la scheda dell'articolo aperta si riapre coi dati nuovi (D-134, views3.js) */
  if (window.MEDUZA_RIAPRI_SCHEDA) window.MEDUZA_RIAPRI_SCHEDA();
  aggiornaIndietro();
}
window.MEDUZA_RENDER = render;
window.MEDUZA_INDIETRO = { torna: tornaIndietro, pila: () => PILA.map(v => v.tab), aggiorna: aggiornaIndietro };
/* Ridisegna restando dov'ero (tendine aperte e scroll): per i salvataggi fatti dentro un elenco lungo, come l'assegnazione di
   una categoria in Non classificato (richiesta del cliente, 28/10: «esce da quella finestra e tocca rientrare») */
window.MEDUZA_RENDER_TIENI = function () { TIENI_VISTA = true; render(); };
/* Navigazione programmatica: cambia tab e ri-renderizza.
   opts.evidenzia = nome prodotto da cercare nell'input filtro alert (opzionale). */
window.MEDUZA_NAV = function (tab, opts) {
  if (!vaiA(tab)) return;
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
  const cal = document.getElementById("cal"), tastoCal = document.getElementById("cal-toggle");
  if (tastoCal && cal) tastoCal.onclick = () => mostraCal(cal.hidden);
  if (go) go.onclick = applicaCal;
  if (clr) clr.onclick = () => { M.setCustom(null); NOTA = ""; chiudiCalApplicato(); renderPeriodo(); };
  [da, a].forEach(el => el?.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); applicaCal(); } }));

  /* LA BARRA DEL PERIODO (D-124). Sul telefono la riga si apre e si chiude col tocco; un tocco fuori
     la richiude. Ferma in alto prende la classe `fisso` e si stringe: si guarda dove sta rispetto alla
     cima della finestra, una volta per fotogramma. */
  const barra = document.getElementById("mdz-barra"), sint = document.getElementById("per-sint");
  if (sint && barra) sint.onclick = () => {
    const on = !barra.classList.contains("aperto");
    barra.classList.toggle("aperto", on);
    sint.setAttribute("aria-expanded", on ? "true" : "false");
    if (!on) mostraCal(false);
  };
  barra?.addEventListener("keydown", e => {
    if (e.key === "Escape" && cal && !cal.hidden) { e.preventDefault(); e.stopPropagation(); mostraCal(false, true); }
  });
  document.addEventListener("click", e => {
    if (barra?.classList.contains("aperto") && !barra.contains(e.target)) perChiudi();
    else if (cal && !cal.hidden && !cal.contains(e.target) && !tastoCal?.contains(e.target)) mostraCal(false);
  });
  let inCoda = false;
  /* L'AGGANCIO IN ALTO SENZA SALTI (Walter, 05/11: «la barra non si aggancia bene al bordo superiore, lag e perdita di fluidita', specialmente nello
     scorrimento lento»). Misurato in Chrome, un pixel alla volta, c'erano tre difetti:
       1. da ferma la barra e' compatta (56px: logo e «Indietro» in riga) e da libera e' alta (100px: in colonna). Al cambio la pagina si accorciava di
          44px di colpo, il contenuto saltava, e su una pagina corta lo scorrimento si accorciava insieme e la barra tornava libera: un anello;
       2. il cambio avveniva quando la barra TOCCAVA la cima, ma lo `sticky` la ferma gia' il fotogramma prima: per un attimo restava ferma ma alta;
       3. `--mdz-barra` (la sua altezza, da cui dipendono tabelle e riquadri fermi sotto di lei) si aggiornava solo al colpo di scorrimento DOPO, e con
          lo scorrimento lento (o fermo) restava quello vecchio: 44px di scarto fra la barra e cio' che le sta sotto.
     Ora: (a) lo spazio che la barra perde accorciandosi si restituisce subito come margine (`--perbar-comp`), cosi' la pagina NON cambia altezza e il
     contenuto non si muove di un pixel (era la causa vera); (b) il cambio avviene esattamente all'aggancio, con una soglia di ritorno di 2px piu' alta
     perche' non rimbalzi; (c) nello stesso fotogramma si aggiorna `--mdz-barra` e si riposizionano gli elementi fermi (views1.js). */
  const SOGLIA_ON = 1, SOGLIA_OFF = 3;
  const fermo = () => {
    inCoda = false;
    if (!barra) return;
    const era = barra.classList.contains("fisso");
    const f = window.scrollY > 0 && barra.getBoundingClientRect().top <= (era ? SOGLIA_OFF : SOGLIA_ON);
    if (f === era) return;
    const h0 = barra.offsetHeight;
    barra.classList.toggle("fisso", f);
    /* quanto spazio ha perso (o riguadagnato): lo si rimette come margine sotto la barra, a pagina ferma in altezza */
    const comp = f ? Math.max(0, h0 - barra.offsetHeight) : 0;
    barra.style.setProperty("--perbar-comp", comp + "px");
    if (V._aggiornaFissi) V._aggiornaFissi();
  };
  window.addEventListener("scroll", () => { if (!inCoda) { inCoda = true; requestAnimationFrame(fermo); } }, { passive: true });
  fermo();
})();

/* hsub svuotato: il nome e il sottotitolo non servono */
document.getElementById("hsub").innerHTML = "";

/* La banda in testa resta SOLO per la demo, e dice che i numeri sono sintetici. Con i dati
   reali la banda verde non c'e' piu' (12/10, D-122): cio' che diceva — fatture, spesa, ora
   dei dati, scarti — sta nel riquadro della spunta in alto a destra (statoDati, sotto).
   Il testo della demo vive QUI e non nell'HTML statico: prima il markup nasceva gia'
   con "AMBIENTE DIMOSTRATIVO — dati sintetici" e lampeggiava in cima a ogni caricamento
   anche con i dati reali, prima che /api/dati rispondesse. Scriverlo da qui lo rende
   impossibile: l'avviso esiste solo se il payload e' davvero sintetico. */
const banda = document.getElementById("banda");
if (!SENZA_CONTABILI && D.meta.fonte !== "aruba") {
  /* SENZA_CONTABILI: nessun numero contabile a schermo, "AMBIENTE DIMOSTRATIVO" sarebbe falso */
  banda.className = "demo";
  banda.innerHTML = "\u26a0\ufe0f <b>AMBIENTE DIMOSTRATIVO</b> — dati sintetici generati per validare "
    + "struttura e navigazione. Nessun dato reale del locale. <b>"
    + num(D.ricavi.length) + " righe ricavo · " + num(D.acquisti.length) + " fatture acquisto</b>";
  /* La banda nasce `hidden`: si mostra solo ora, che il testo e' quello verificato sul payload. */
  banda.hidden = false;
}

/* STATO DEI DATI, accanto all'avatar (12/10, D-122): una spunta verde se i dati sono di oggi,
   una X rossa se il notturno e' fermo o se l'ultimo scarico ha lasciato fatture non lette.
   Col clic si apre il riquadro col perche'. Prende il posto della banda verde e del cartello
   rosso "dati non aggiornati", e ne tiene i testi: check_freschezza.js li legge.
   `boot.js` copia due intestazioni distinte, e la distinzione e' il cuore di questo
   blocco (23/09):
     `meta.database_generato`   — quando il notturno ha SCRITTO questi numeri;
     `meta.database_verificato` — quando la catena Aruba→classificazione→database ha
                                  girato per intero l'ultima volta senza errori.
   La soglia si misura sul SECONDO. Sul primo era un difetto: il caso normale del notturno
   e' il SALTO (zero fatture nuove nella finestra di 30 giorni → niente da ricalcolare →
   `generato` fermo per costruzione). Un allarme che compare ogni weekend e in ogni
   settimana di calma dei fornitori e' esattamente l'avviso che nessuno legge piu' il
   giorno che conta. Il notturno gira alle 3:15; oltre le 26 ore senza una passata riuscita
   qualcosa e' fermo, e il cliente deve vederlo senza dipendere dalla mia sentinella su
   Telegram. Sotto le 26 h e' una spunta. */
(function statoDati() {
  const st = document.getElementById("mdz-stato");
  if (!st || SENZA_CONTABILI || D.meta.fonte !== "aruba") return;
  const cp = D.meta.copertura || {}, cnt = D.meta.conteggi || {};
  /* L'ora dei DATI e' quella del database, con `generato` come fallback: `meta.generato` e'
     quando build_reale ha calcolato le metriche, e dopo un deploy senza sync i due istanti
     possono distare giorni. Il numero giusto da mostrare e' sempre quello del database. */
  const quandoDati = D.meta.database_generato || D.meta.generato;
  /* Fallback su `generato` quando `verificato` manca: payload servito da un'API vecchia o
     riga scritta prima della colonna. Tacere in assenza del dato nuovo spegnerebbe l'avviso
     proprio quando non si sa se il cron e' vivo. Senza nessuno dei due (modo single-file,
     nessuna API) l'eta' non si giudica. */
  const g = D.meta.database_generato;
  const v = D.meta.database_verificato || g;
  const ore = v ? (Date.now() - new Date(v).getTime()) / 36e5 : NaN;
  const vecchi = isFinite(ore) && ore >= 26;
  const scarti = +cnt.errori || 0;
  const bt = "<b id='bt'>" + esc(M.dtIT(String(quandoDati))) + "</b>";
  let testa, corpo = "", conBt = false;
  if (vecchi) {
    /* Si passa ai GIORNI solo da 48 h. `Math.floor(ore/24)` da 26 a 47 ore diceva
       "1 giorno", cioe' arrotondava per DIFETTO l'eta' dei dati proprio nell'avviso che
       esiste per dichiararla. Sotto le 48 h le ore dicono se e' saltata una passata o due. */
    const gg = Math.floor(ore / 24);
    const quando = gg >= 2 ? gg + " giorni" : Math.round(ore) + " ore";
    /* Si nominano ENTRAMBI gli istanti quando differiscono: davanti a un guasto la domanda
       e' "il notturno non gira, o gira e non trova fatture?". L'ora dei dati (#bt) sta dentro
       la frase, per non ripeterla due volte nello stesso riquadro. */
    let dettaglio;
    if (g && v && g !== v) {
      dettaglio = "Ultima passata riuscita " + esc(M.dtIT(String(v))) + ", dati calcolati il " + bt;
      conBt = true;
    } else if (v === quandoDati) {
      dettaglio = "Ultimo aggiornamento del database " + bt;
      conBt = true;
    } else dettaglio = "Ultimo aggiornamento del database " + esc(M.dtIT(String(v)));
    testa = "DATI NON AGGIORNATI DA " + quando.toUpperCase();
    corpo += "<p>" + dettaglio + ". L'aggiornamento automatico notturno non \u00e8 andato a buon fine: "
      + "i numeri del cruscotto sono veri ma <b>vecchi</b>, e non comprendono le fatture arrivate dopo.</p>";
  } else testa = scarti ? "FATTURE NON LETTE" : "DATI AGGIORNATI";
  if (scarti) corpo += "<p><b>" + num(scarti) + (scarti === 1 ? " fattura non letta" : " fatture non lette")
    + "</b> nell'ultimo scarico: " + (scarti === 1 ? "non \u00e8" : "non sono") + " nei totali.</p>";
  /* Notte senza fatture nuove: i dati restano quelli di ieri ma il controllo e' di stanotte.
     Detto, perche' una spunta verde accanto a una data di due giorni fa sembra un errore. */
  const salto = !vecchi && g && v && new Date(v) - new Date(g) > 36e5;
  if (quandoDati && !conBt) corpo += "<p>Aggiornati il " + bt
    + (salto ? "<br>ultimo controllo " + esc(M.dtIT(String(v))) + ", senza fatture nuove" : "") + "</p>";
  /* D-167: con categorie nascoste il totale di tutto l'archivio le rivelerebbe: si somma quello che si vede */
  corpo += "<p>" + num(D.acquisti.length) + " fatture · "
    + eur(M.NASCOSTE && M.NASCOSTE.size ? M.sum(D.acquisti, f => f.totale) : cp.spesa_totale) + " acquisti</p>";
  const ok = !vecchi && !scarti;
  const titolo = ok ? "Dati aggiornati" : testa.charAt(0) + testa.slice(1).toLowerCase();
  const icona = ok ? '<path d="M5 12.5l4.5 4.5L19 7.5"/>' : '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>';
  st.className = "mdz-menu " + (ok ? "ok" : "ko");
  st.innerHTML = '<summary title="' + esc(titolo) + '" aria-label="' + esc(titolo) + '">'
    + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" '
    + 'stroke-linejoin="round" aria-hidden="true">' + icona + '</svg></summary>'
    + '<div class="mdz-pop" role="status"><div class="mdz-ey">' + esc(testa) + '</div>' + corpo + '</div>';
  st.hidden = false;
})();

/* I menu in alto a destra (stato e avatar) sono <details>: si aprono da soli. Qui solo la
   chiusura col clic fuori e con Esc, cosi' ne resta aperto uno alla volta. */
(function () {
  const menu = () => document.querySelectorAll("#mdz-profilo details.mdz-menu[open]");
  document.addEventListener("click", e => { for (const d of menu()) if (!d.contains(e.target)) d.open = false; });
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    for (const d of menu()) { d.open = false; d.querySelector("summary").focus(); }
  });
})();

/* Cambio di locale (D-165): il selettore Tuka/Meduza ricarica la pagina; scheda e periodo si salvano prima
   (window.MEDUZA_STATO_VISTA, chiamata dallo script del selettore in api/gate.js) e si rimettono qui, una
   volta sola. Se la scheda non e' permessa nell'altro locale, render() ripiega sulla prima permessa. */
window.MEDUZA_STATO_VISTA = function () { return { tab: TAB, per: M.getPer(), custom: M.getCustom() }; };
/* la scheda in vista, per chi deve sapere cosa si sta guardando (la sincronia fra computer, src/sync.js, D-225) */
window.MEDUZA_TAB = function () { return TAB; };
try {
  const salvato = sessionStorage.getItem("mdz-vista-locale");
  sessionStorage.removeItem("mdz-vista-locale");
  if (salvato) {
    const v = JSON.parse(salvato);
    if (v && v.custom && v.custom.from && v.custom.to) M.setCustom(v.custom);
    else if (v && typeof v.per === "string") M.setPer(v.per);
    if (v && typeof v.tab === "string") TAB = v.tab;
  }
  /* Ricarica semplice (F5): si resta sulla scheda che si stava guardando. Se non e' permessa
     in questo locale, render() ripiega sulla prima permessa. */
  else { const t = sessionStorage.getItem("mdz-tab"); if (t) TAB = t; }
} catch (e) { /* sessionStorage bloccato o JSON rovinato: si parte dalla vista di default */ }
render();
(function () {
  const b = document.getElementById("mdz-indietro");
  if (b) b.onclick = tornaIndietro;
  /* Alt+\u2190, come nei browser: solo se non si sta scrivendo in un campo e non c'e' una scheda articolo aperta (Esc la chiude) */
  document.addEventListener("keydown", e => {
    if (!(e.altKey && e.key === "ArrowLeft") || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const t = e.target;
    if (t && t.closest && t.closest("input,textarea,select,[contenteditable]")) return;
    if (document.documentElement.classList.contains("mdz-scheda")) return;
    e.preventDefault(); tornaIndietro();
  });
  aggiornaIndietro();
})();
/* La notifica prezzi si nasconde finche' c'e' una finestra aperta, di QUALUNQUE sezione (22/11, Walter: «in Fornitori la X e' coperta
   dall'alert, controlla in tutte le sezioni»). Una finestra e' un `.sa-ov` visibile. Un solo osservatore del DOM; ogni volta che qualcosa compare o sparisce si ricontrolla. */
(function () {
  const finestraVisibile = () => {
    for (const o of document.querySelectorAll(".sa-ov")) {
      if (!o.isConnected) continue;
      const st = window.getComputedStyle ? window.getComputedStyle(o) : o.style;
      if (st.display !== "none" && st.visibility !== "hidden") return true;
    }
    return false;
  };
  let t = 0;
  const aggiorna = () => {
    t = 0;
    /* la classe sta sull'<html>, non sul banner: il banner si riscrive (className) a ogni giro e la perderebbe */
    document.documentElement.classList.toggle("mdz-finestra", finestraVisibile());
  };
  const pianifica = () => { if (!t) t = requestAnimationFrame(aggiorna); };
  new MutationObserver(pianifica).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
  window.MEDUZA_AVVISO_AGGIORNA = aggiorna;
  pianifica();
})();
let _lastWidth = window.innerWidth;
window.addEventListener("resize", () => {
  if (window.innerWidth !== _lastWidth) {
    _lastWidth = window.innerWidth;
    clearTimeout(window._rz);
    window._rz = setTimeout(render, 180);
  }
});
})();
