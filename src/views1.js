/* MEDUZA — viste: overview, conto economico, ricavi, acquisti, alert */
(function () {
"use strict";
const M = window.MEDUZA, D = M.D;
const M2 = M;                       // in V.alert `M` e' l'alert_meta del payload: alias per il modulo
const { eur, num, pct, kEur, esc, escA, sum, byDesc, delta, dlHtml, chart, legend, bar, dIT } = M;
const V = window.VIEWS = window.VIEWS || {};

function card(lab, val, dl, hint) {
  return "<div class='card kpi'><div class='lab'>" + esc(lab) + "</div><div class='val'>" + val
    + "</div><div class='dl'>" + (dl || "") + (hint ? " <span class='fl'>" + esc(hint) + "</span>" : "") + "</div></div>";
}
/* Card con una «i» che spiega cosa misura (30/09, "non capisco cosa indicano"). Un <details>
 * e non un title: sul telefono un title non si vede. La «i» sta in alto a destra, il testo
 * scende dentro la card. `info` e' HTML: l'escape lo fa chi chiama. */
function cardInfo(lab, val, dl, hint, info) {
  return "<div class='card kpi kpi-i'><div class='lab'>" + esc(lab) + "</div><div class='val'>" + val
    + "</div><div class='dl'>" + (dl || "") + (hint ? " <span class='fl'>" + esc(hint) + "</span>" : "") + "</div>"
    + "<details class='kinfo'><summary title='Cosa indica'>i</summary><div class='kinfo-t'>" + info + "</div></details></div>";
}
/* Una «i» aperta si chiude anche toccando lo sfondo, cioe' fuori da lei (09/10, richiesta del
 * cliente: prima solo ritoccando la «i»), o con Esc. Vale per le «i» delle card e delle
 * intestazioni (details.kinfo) e per quelle del Cruscotto (.i-i apre .i-x). Un tocco dentro il
 * testo lo lascia aperto: lo si sta leggendo. Un ascoltatore solo, sul documento: le viste si
 * ridisegnano e non devono riagganciare niente. Il clic su un'altra «i» chiude questa e apre
 * quella: il details si apre dopo l'evento, il pulsante del Cruscotto prima (e qui si salta). */
function chiudiInfo(dentro) {
  document.querySelectorAll("details.kinfo[open]").forEach(d => { if (!dentro || !d.contains(dentro)) d.open = false; });
  document.querySelectorAll(".i-x.on").forEach(x => {
    const b = document.querySelector(".i-i[data-info='" + x.id.slice(2) + "']");
    if (dentro && (x.contains(dentro) || (b && b.contains(dentro)))) return;
    x.classList.remove("on");
    if (b) { b.classList.remove("on"); b.setAttribute("aria-expanded", "false"); }
  });
}
document.addEventListener("click", e => chiudiInfo(e.target));
document.addEventListener("keydown", e => { if (e.key === "Escape") chiudiInfo(null); });
function canvasCard(title, hint, id, mod) {
  return "<div class='card'><h3>" + esc(title) + (mod ? "<span class='mod'>" + mod + "</span>" : "")
    + "</h3><div class='hint'>" + esc(hint) + "</div><canvas id='" + id + "'></canvas><div id='" + id + "-lg'></div></div>";
}
/* L'intestazione puo' contenere markup (<span class='mod'>...</span>): come etichetta
 * ripetuta accanto al valore serve il solo testo. */
function etich(h) {
  return esc(String(h).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim());
}
/* `data-lab` su ogni cella: su schermo largo non si vede, sotto la soglia il CSS lo mostra
 * davanti al valore e la riga diventa una schedina leggibile (vedi `table.rsp` in
 * cruscotto.html). Attributo inerte: nessun JS, nessun costo su desktop.
 * Lo porta anche il `<th>`: cosi' una colonna si puo' allineare per SIGNIFICATO
 * (`[data-lab="Fornitore"]` = testo, quindi a sinistra) invece che per posizione. Con
 * `nth-child` la stessa regola avrebbe allineato a sinistra la seconda colonna di ogni
 * tabella, comprese quelle in cui e' un numero — e un numero fuori incolonnamento e' il
 * difetto che stiamo togliendo, non uno da aggiungere. */
function tbl(head, rows, cls) {
  /* `rsp` su TUTTE le tabelle: la resa a schedine sotto i 640px non e' un caso speciale
   * degli alert, e' il comportamento giusto per qualunque tabella su telefono. Passando
   * da qui vale per tutte (23 nel cruscotto) senza toccarle una a una. */
  return "<div class='tw'><table class='rsp " + (cls || "") + "'><thead><tr>"
    + head.map(h => "<th data-lab=\"" + etich(h) + "\">" + h + "</th>").join("") + "</tr></thead><tbody>"
    + (rows.length ? righeTbl(head, rows)
      : "<tr><td colspan='" + head.length + "' class='p'>Nessun dato nel periodo</td></tr>")
    + "</tbody></table></div>";
}
/* Le sole righe, per chi le ridisegna dentro un tbody gia' in pagina (le tabelle lunghe di Alert). Le
   etichette delle colonne si ripuliscono una volta per tabella, non una per cella (D-116). */
function righeTbl(head, rows) {
  const lab = head.map(h => etich(h == null ? "" : h));
  return rows.map(r => "<tr"
    + (r._cls    ? " class='" + r._cls + "'"  : "")
    + (r.rowAttr ? " " + r.rowAttr            : "")
    + ">"
    + r.c.map((c, i) => "<td data-lab=\"" + (lab[i] == null ? "" : lab[i]) + "\">" + c + "</td>").join("") + "</tr>").join("");
}
V._card = card; V._canvasCard = canvasCard; V._tbl = tbl;

/* Sezione richiudibile (30/09, richiesta del cliente): chiusa di default, con una freccia
 * grande nel colore d'accento. Il titolo sta nel <summary>, quindi si apre toccando tutta la
 * riga e non solo la freccia. Titolo e meta sono HTML: l'escape lo fa chi chiama.
 * Chiusa di default (tranne chi passa `aperta`: per ora solo Acquisti per merceologia), ma non
 * a ogni ridisegno: cambiare periodo rifa' la vista, e riaprire o richiudere la sezione che si
 * stava leggendo sarebbe un dispetto. Lo stato vive in memoria per id, solo per le sezioni che
 * qualcuno ha toccato: ricaricando la pagina si riparte dai default. L'evento "toggle" non
 * risale: si ascolta in cattura. */
const SEZ_STATO = new Map();          // id -> aperta?
document.addEventListener("toggle", e => {
  const d = e.target;
  if (d && d.classList && d.classList.contains("sez") && d.id) SEZ_STATO.set(d.id, d.open);
}, true);
function sezApre(titolo, meta, id, aperta) {
  const st = id ? SEZ_STATO.get(id) : undefined;
  const on = st === undefined ? !!aperta : st;
  return "<details class='sez'" + (id ? " id='" + id + "'" : "") + (on ? " open" : "") + "><summary>"
    + "<span class='sez-f' aria-hidden='true'></span><span class='sez-t'>" + titolo + "</span>"
    + (meta ? "<span class='sez-m'>" + meta + "</span>" : "") + "</summary><div class='sez-b'>";
}
const SEZ_CHIUDE = "</div></details>";
/* La sezione che non si chiude (06/10): per la scheda che ne ha una sola, dove chiuderla
   lascerebbe la pagina vuota. Stesse classi, cosi' ricerca e intestazioni ferme la trattano
   come una sezione aperta. */
function sezFissa(titolo, meta, id) {
  return "<div class='sez sez-fissa'" + (id ? " id='" + id + "'" : "") + "><div class='sez-h'>"
    + "<span class='sez-t'>" + titolo + "</span>"
    + (meta ? "<span class='sez-m'>" + meta + "</span>" : "") + "</div><div class='sez-b'>";
}
V._sezApre = sezApre; V._sezChiude = SEZ_CHIUDE;
V._sezFissa = sezFissa; V._sezFissaChiude = "</div></div>";

/* Intestazioni delle tabelle FERME sotto le barre in alto (06/10), solo sopra la soglia delle
 * schedine. In CSS non si puo': `.tw` ha `overflow-x:auto`, diventa lui il contenitore dello
 * `sticky` e `top:0` si aggancia a lui, non alla finestra — scorrendo la pagina il thead se ne
 * andava comunque (e la barra di sessione, adesiva anche lei, copriva il titolo di sezione).
 * Qui si sposta il thead con un translateY fino alla linea sotto cio' che e' gia' fermo in alto:
 * barra di sessione (#mdz-barra: dal 12/10, D-122, non c'e' piu' e la sua linea vale 0; la
 * misura resta per chi la rimettesse adesiva), titolo della sezione aperta, ed eventuale
 * blocco `[data-fisso]` della sezione (la ricerca del Confronto prezzi). Mai oltre il fondo
 * della tabella. La stessa misura posiziona titoli e blocchi fissi sotto la barra. */
(function () {
  /* senza matchMedia (jsdom dei check) si resta fermi: nessun errore che fermi le viste */
  const largo = window.matchMedia ? window.matchMedia("(min-width:861px)") : { matches: false };
  let inCoda = false;
  function giu(el, px) {                      // px dal bordo alto della finestra, o 0
    const v = px ? "translateY(" + px + "px)" : "";
    if (el._dy === px) return;
    el._dy = px;
    for (const th of el.tHead.querySelectorAll("th")) th.style.transform = v;
  }
  /* Linea sotto cio' che resta fermo sopra la tabella, per lo `sticky` vero: misure di
     altezza, non di posizione, perche' `top` vale per tutto lo scorrimento. */
  function lineaFissa(t, barra) {
    const sez = t.closest(".sez[open], .sez-fissa");
    if (!sez) return barra;
    const sm = sez.querySelector(":scope>summary"), f = sez.querySelector("[data-fisso]");
    return barra + (sm ? sm.offsetHeight : 0) + (f && !f.contains(t) ? f.offsetHeight : 0);
  }
  /* SOLO CIO' CHE SI VEDE, E PRIMA TUTTE LE LETTURE POI TUTTE LE SCRITTURE (11/10, D-116). Prima si
     passavano tutte le tabelle del documento — anche quelle delle schede nascoste e dei rami chiusi di
     Articoli, centinaia — e per ognuna si alternava una misura (offsetWidth, getBoundingClientRect) a
     una scrittura di stile: ogni misura dopo una scrittura obbliga il browser a rifare l'impaginazione.
     Misurato in Chrome con «Tutto»: 1,8 s ad aprire Articoli, 3,7 s alla prima ricerca di Alert. Ora
     le tabelle sono quelle della scheda aperta fuori dai <details> chiusi (una tabella nascosta non ha
     niente da tenere fermo; quando si apre, il "toggle" rimette in coda la passata), e le passate sono
     quattro: si misura, si scrive, si rimisura dove serve, si scrive. Al piu' due impaginazioni. */
  const visibile = el => !el.closest("details:not([open])");
  function aggiorna() {
    inCoda = false;
    const b = document.getElementById("mdz-barra");
    /* D-160: l'ALTEZZA della barra (sempre uguale), non la sua posizione: scorrendo la posizione cala da 204 a 52 e
       con lei si muoveva tutto cio' che e' fermo sotto, a ogni fotogramma */
    const barra = b ? b.offsetHeight : 0;
    const bar0 = Math.max(0, barra);
    const qui = document.querySelector("section.on") || document;
    const fissi = [...qui.querySelectorAll(".sez[open] [data-fisso], .sez-fissa [data-fisso]")].filter(visibile)
      .map(f => { const sm = f.closest(".sez").querySelector(":scope>summary");
        return [f, (bar0 + (sm ? sm.offsetHeight : 0)) + "px"]; });
    /* 1. misure di larghezza: la tabella sta nella sua colonna? */
    const tab = [];
    for (const t of qui.querySelectorAll("table.rsp")) {
      /* una tabella dentro un riquadro che scorre da solo (`data-scroll-proprio`, il registro di Accessi) tiene ferma
         la sua intestazione per conto suo, rispetto al riquadro e non alla finestra */
      if (!t.tHead || !visibile(t) || t.closest("[data-scroll-proprio]")) continue;
      /* Tabella che sta nella sua larghezza (06/10): lo scorrimento laterale non serve, `.tw`
         torna `overflow:visible` e l'intestazione e' `sticky` vera, mossa dal browser senza
         il frame di ritardo del translateY (che "laggava"). Il translateY resta solo per le
         tabelle piu' larghe dello schermo, dove `.tw` deve scorrere di lato. */
      const tw = t.parentElement && t.parentElement.closest(".tw");
      const ferma = !!(largo.matches && tw && t.offsetWidth <= tw.clientWidth + 1);
      tab.push({ t, tw, ferma, top: ferma ? lineaFissa(t, bar0) + "px" : null });
    }
    /* 2. scritture */
    const px = bar0 + "px";
    if (document.documentElement.style.getPropertyValue("--mdz-barra") !== px)
      document.documentElement.style.setProperty("--mdz-barra", px);
    for (const [f, top] of fissi) if (f.style.top !== top) f.style.top = top;
    for (const x of tab) {
      if (x.tw && x.tw.classList.contains("tw-ferma") !== x.ferma) x.tw.classList.toggle("tw-ferma", x.ferma);
      if (x.ferma) {
        giu(x.t, 0);
        if (x.t.style.getPropertyValue("--th-top") !== x.top) x.t.style.setProperty("--th-top", x.top);
      }
    }
    /* 3. le tabelle larghe: dove sono rispetto a cio' che resta fermo in alto */
    const vh = window.innerHeight, sposta = [];
    for (const x of tab) {
      if (x.ferma) continue;
      const t = x.t, r = t.getBoundingClientRect();
      if (!largo.matches || r.bottom < 0 || r.top > vh || !r.height) { sposta.push([t, 0]); continue; }
      let linea = barra;
      const sez = t.closest(".sez[open], .sez-fissa");
      if (sez) {
        const sm = sez.querySelector(":scope>summary");
        if (sm) linea = Math.max(linea, sm.getBoundingClientRect().bottom);
        const f = sez.querySelector("[data-fisso]");
        if (f && !f.contains(t)) linea = Math.max(linea, f.getBoundingClientRect().bottom);
      }
      sposta.push([t, Math.round(Math.max(0, Math.min(linea - r.top, r.height - t.tHead.offsetHeight)))]);
    }
    /* 4. scritture */
    for (const [t, dy] of sposta) giu(t, dy);
  }
  function coda() { if (!inCoda) { inCoda = true; requestAnimationFrame(aggiorna); } }
  window.addEventListener("scroll", coda, { passive: true });
  window.addEventListener("resize", coda);
  document.addEventListener("toggle", coda, true);
  /* dopo ogni render: i thead nuovi partono da fermi, quelli vecchi possono essere spariti */
  new MutationObserver(coda).observe(document.documentElement, { childList: true, subtree: true });
  coda();
  /* la barra del periodo cambia altezza (compatta/alta) e lo dice qui, nello stesso fotogramma: `--mdz-barra` e tutto cio' che e' fermo sotto di
     lei si riallineano subito, senza aspettare il prossimo colpo di scorrimento (views2.js, `fermo`) */
  V._aggiornaFissi = aggiorna;
})();

/* ============ BARRA DI SCORRIMENTO ORIZZONTALE FERMA IN BASSO (D-131, richiesta del cliente) ============
 * Una tabella piu' larga dello schermo scorre di lato (`.tw`), ma la sua barra sta in fondo alla tabella:
 * con cento righe era cinque schermate piu' giu', e la parte destra non si raggiungeva. Ora, solo dove
 * serve (computer, tabella piu' larga della sua colonna, sezione aperta), sotto la tabella c'e' una barra
 * `sticky` in fondo alla finestra, legata allo scorrimento della tabella; quella nativa si nasconde.
 * Sul telefono le tabelle diventano schede e non scorrono di lato: niente barra. */
(function () {
  const largo = window.matchMedia ? window.matchMedia("(min-width:861px)") : { matches: false };
  let inCoda = false;
  let sistema = function () {
    inCoda = false;
    const qui = document.querySelector("section.on");
    if (!qui) return;
    const tws = [...qui.querySelectorAll(".tw")];
    /* prima tutte le misure, poi le scritture */
    const m = tws.map(tw => ({ tw, b: tw.nextElementSibling && tw.nextElementSibling.classList.contains("tw-barra") ? tw.nextElementSibling : null,
      serve: largo.matches && !tw.closest("details:not([open])") && tw.scrollWidth > tw.clientWidth + 1,
      w: tw.clientWidth, sw: tw.scrollWidth }));
    for (const x of m) {
      if (!x.serve) {
        if (x.b && !x.b.hidden) { x.b.hidden = true; x.tw.classList.remove("tw-con-barra"); }
        continue;
      }
      let b = x.b;
      if (!b) {
        b = document.createElement("div");
        b.className = "tw-barra";
        b.appendChild(document.createElement("div"));
        x.tw.after(b);
        const tw = x.tw;
        b.addEventListener("scroll", () => { if (tw.scrollLeft !== b.scrollLeft) tw.scrollLeft = b.scrollLeft; }, { passive: true });
        tw.addEventListener("scroll", () => { if (b.scrollLeft !== tw.scrollLeft) b.scrollLeft = tw.scrollLeft; }, { passive: true });
      }
      if (b.hidden) b.hidden = false;
      x.tw.classList.add("tw-con-barra");
      if (b.style.width !== x.w + "px") b.style.width = x.w + "px";
      if (b.firstChild.style.width !== x.sw + "px") b.firstChild.style.width = x.sw + "px";
      if (b.scrollLeft !== x.tw.scrollLeft) b.scrollLeft = x.tw.scrollLeft;
    }
  };
  function coda() { if (!inCoda) { inCoda = true; requestAnimationFrame(sistema); } }
  /* una tabella si allarga anche senza cambiare l'albero (caratteri e emoji che arrivano dopo, una
     colonna che si riempie): ogni .tw vista si osserva anche nelle misure */
  const ro = window.ResizeObserver ? new ResizeObserver(coda) : null, viste = new WeakSet();
  const osserva = () => {
    if (!ro) return;
    const qui = document.querySelector("section.on");
    if (qui) for (const tw of qui.querySelectorAll(".tw")) if (!viste.has(tw)) {
      viste.add(tw); ro.observe(tw); if (tw.firstElementChild) ro.observe(tw.firstElementChild);
    }
  };
  const sistema0 = sistema;
  sistema = function () { osserva(); sistema0(); };
  window.addEventListener("resize", coda);
  document.addEventListener("toggle", coda, true);
  /* i cambi di sola riga della barra non ritoccano l'albero: niente giri a vuoto */
  new MutationObserver(ls => { if (ls.some(l => ![...l.addedNodes].every(n => n.classList && n.classList.contains("tw-barra")))) coda(); })
    .observe(document.documentElement, { childList: true, subtree: true });
  if (largo.addEventListener) largo.addEventListener("change", coda);
  coda();
  V._barreTw = () => sistema();  // per le prove
})();

/* =============================================================== OVERVIEW */
V.overview = function () {
  const k = M.kpis(0), p = M.kpis(1);
  const s = M.serieMese(14);
  const ebitdaSerie = s.fatt.map((f, i) => f - s.mat[i] - s.fissi[i]);

  // ricavi per centro nel periodo
  const ric = M.ricaviIn(k.r);
  const perCentro = {};
  for (const x of ric) {
    const c = perCentro[x.centro] || (perCentro[x.centro] = { centro: x.centro, fatt: 0, cop: 0 });
    c.fatt += x.imponibile; c.cop += x.coperti;
  }
  const centri = Object.values(perCentro).sort(byDesc(x => x.fatt));
  const maxC = centri.length ? centri[0].fatt : 1;

  const alertAlti = D.alert_prezzi.filter(a => a.severita === "alta").length;

  let h = "<div class='sh'>Quadro analitico</div><div class='sd'>Periodo "
    + dIT(k.r.from) + " → " + dIT(k.r.to) + " (" + k.r.gg + " gg) · confronto con i " + k.r.gg + " gg precedenti</div>";

  h += "<div class='grid g4'>"
    + card("Fatturato", eur(k.fatt), dlHtml(delta(k.fatt, p.fatt), "vs prec."))
    + card("Materie prime", eur(k.materie), dlHtml(delta(k.materie, p.materie), "vs prec."), "incidenza " + pct(k.foodPct))
    + card("Margine lordo", eur(k.ml), dlHtml(delta(k.mlPct, p.mlPct), "punti margine"), pct(k.mlPct) + " sul fatturato")
    + card("EBITDA stimato", eur(k.ebitda), dlHtml(delta(k.ebitda, p.ebitda), "vs prec."), pct(k.ebitdaPct) + " sul fatturato")
    + "</div>";

  h += "<div class='grid g4' style='margin-top:14px'>"
    + card("Coperti", num(k.coperti), dlHtml(delta(k.coperti, p.coperti), "vs prec."))
    + card("Scontrino medio", eur(k.ticket, 2), dlHtml(delta(k.ticket, p.ticket), "vs prec."))
    + card("Fatture acquisto", num(k.nFatture), "<span class='fl'>" + num(M.righeIn(k.r).length) + " righe</span>")
    + card("Alert prezzo attivi", num(D.alert_prezzi.length),
        alertAlti ? "<span class='dn'>" + alertAlti + " ad alta severità</span>" : "<span class='up'>nessuno critico</span>")
    + "</div>";

  h += "<div class='grid g2' style='margin-top:14px'>"
    + canvasCard("Fatturato vs materie prime", "Ultimi 14 mesi, valori mensili", "c-ov1", "M1")
    + canvasCard("EBITDA mensile", "Fatturato − materie − costi fissi", "c-ov2", "M5")
    + "</div>";

  h += "<div class='grid g2' style='margin-top:14px'>"
    + "<div class='card'><h3>Ricavi per centro di lavoro<span class='mod'>M6</span></h3>"
    + "<div class='hint'>Nel periodo selezionato</div>"
    + tbl(["Centro", "Fatturato", "%", "Coperti", "Ticket", ""],
        centri.map(c => ({ c: [
          "<span style='color:" + (M.CENTRO_COL[c.centro] || "#8b949e") + "'>●</span> " + esc(c.centro),
          eur(c.fatt), pct(k.fatt ? c.fatt / k.fatt * 100 : 0), num(c.cop),
          eur(c.cop ? c.fatt / c.cop : 0, 2), bar(c.fatt, maxC, M.CENTRO_COL[c.centro])] })))
    + "</div>";

  const fc = [...D.foodcost].sort(byDesc(x => x.margine_eur)).slice(0, 6);
  h += "<div class='card'><h3>Top margine per piatto<span class='mod'>M6 · dip. D1</span></h3>"
    + "<div class='hint'>Food cost su prezzo medio acquisto ultimi 60 gg</div>"
    + tbl(["Piatto", "Prezzo", "Costo", "FC%", "Margine"],
        fc.map(x => ({ c: [esc(x.piatto), eur(x.prezzo_vendita, 2), eur(x.costo_materie, 2),
          "<span class='pill " + (x.food_cost_pct > 35 ? "a" : x.food_cost_pct > 28 ? "m" : "g") + "'>"
            + pct(x.food_cost_pct) + "</span>", eur(x.margine_eur, 2)] })))
    + "</div></div>";

  h += "<div class='gapb' style='margin-top:16px'><b>Cosa in questo cruscotto non ha ancora una fonte dati reale.</b><br>"
    + "Coperti, scontrino medio, mix articoli e performance camerieri richiedono l'integrazione col <b>POS del locale</b> (D3). "
    + "Food cost e margine per piatto richiedono <b>anagrafica ricette + scarichi di magazzino</b> (D1, formalmente Parte 3). "
    + "Qui sono popolati con dati sintetici per validare la struttura.</div>";

  return { html: h, after: function () {
    const s1 = [{ lab: "Fatturato", v: s.fatt, c: "#58a6ff", fill: 1 },
                { lab: "Materie prime", v: s.mat, c: "#f778ba" }];
    chart(document.getElementById("c-ov1"), s1, { labels: s.labels });
    document.getElementById("c-ov1-lg").innerHTML = legend(s1);
    const s2 = [{ lab: "EBITDA", v: ebitdaSerie, c: "#3fb950" }];
    chart(document.getElementById("c-ov2"), s2, { labels: s.labels, bars: 1 });
    document.getElementById("c-ov2-lg").innerHTML = legend(s2);
  }};
};

/* ============================================================ CONTO ECON. */
V.ce = function () {
  const k = M.kpis(0), p = M.kpis(1);
  const rows = [];
  const line = (lab, cur, prev, cls) => {
    rows.push({ _cls: cls, c: [esc(lab), eur(cur), pct(k.fatt ? cur / k.fatt * 100 : 0),
      eur(prev), dlHtml(delta(cur, prev))] });
  };
  line("Ricavi", k.fatt, p.fatt, "tot");
  const ric = M.ricaviIn(k.r), ricP = M.ricaviIn(p.r);
  for (const c of D.centri) {
    const cur = sum(ric.filter(x => x.centro === c), x => x.imponibile);
    if (!cur) continue;
    line(c, cur, sum(ricP.filter(x => x.centro === c), x => x.imponibile), "ind");
  }
  line("Costo materie prime", -k.materie, -p.materie, "tot");
  const rg = M.righeIn(k.r), rgP = M.righeIn(p.r);
  const cats = [...new Set(rg.map(x => x.categoria))].sort();
  /* D-129: le righe per categoria sono totali di categoria; il totale delle materie prime resta */
  for (const c of cats) {
    if (!M.VEDE_TOT) { rows.push({ _cls: "ind", c: [esc(c), M.TOT_MASCHERA, M.TOT_MASCHERA, M.TOT_MASCHERA, M.TOT_MASCHERA] }); continue; }
    line(c, -sum(rg.filter(x => x.categoria === c), x => x.totale),
      -sum(rgP.filter(x => x.categoria === c), x => x.totale), "ind");
  }
  line("MARGINE LORDO", k.ml, p.ml, "tot");
  line("Costi fissi e struttura", -k.fissi, -p.fissi, "tot");
  /* il periodo precedente della stessa voce: la media mensile delle fatture, o (D-242) i costi fuori fattura che cadono nel periodo precedente */
  const fPrec = new Map(M.fissiDettIn(p.r).map(x => [x.voce, x.importo]));
  const fVoci = new Map();
  for (const f of M.fissiDettIn(k.r)) fVoci.set(f.voce, f.importo);
  for (const [voce, imp] of fPrec) if (!fVoci.has(voce) && imp > 0.005) fVoci.set(voce, 0);       // una voce che c'era e adesso non c'e' (un costo finito)
  for (const [voce, importo] of fVoci) line(voce, -importo, -(fPrec.get(voce) || 0), "ind");
  line("EBITDA", k.ebitda, p.ebitda, "tot");

  let h = "<div class='sh'>Conto economico gestionale<span class='mod'>M1 · M5</span></div>"
    + "<div class='sd'>Periodo " + dIT(k.r.from) + " → " + dIT(k.r.to)
    + " · costi fissi mensili riproporzionati sui giorni del periodo</div>"
    + "<div class='note'>I costi fissi qui sono un <b>modello mensile costante</b> riproporzionato. "
    + "Nella versione reale arrivano dai mastrini del commercialista: senza quell'export, EBITDA e incidenze restano stime.</div>"
    + "<div class='card'>"
    + tbl(["Voce", "Periodo", "% ricavi", "Precedente", "Δ"], rows, "ce")
    + "</div>";

  const s = M.serieMese(18);
  h += "<div class='card' style='margin-top:14px'><h3>Composizione mensile</h3>"
    + "<div class='hint'>Ricavi, materie prime, costi fissi</div>"
    + "<canvas id='c-ce1'></canvas><div id='c-ce1-lg'></div></div>";

  return { html: h, after: function () {
    const ss = [{ lab: "Ricavi", v: s.fatt, c: "#58a6ff" },
                { lab: "Materie", v: s.mat, c: "#f778ba" },
                { lab: "Costi fissi", v: s.fissi, c: "#d29922", dash: 1 }];
    chart(document.getElementById("c-ce1"), ss, { labels: s.labels, h: 220 });
    document.getElementById("c-ce1-lg").innerHTML = legend(ss);
  }};
};

/* =============================================================== RICAVI */
V.ricavi = function () {
  const k = M.kpis(0);
  const ric = M.ricaviIn(k.r);
  const gg = {};
  for (const x of ric) (gg[x.data] = gg[x.data] || { d: x.data, f: 0, c: 0 }), gg[x.data].f += x.imponibile, gg[x.data].c += x.coperti;
  const days = Object.values(gg).sort((a, b) => a.d < b.d ? -1 : 1);

  // matrice centro x mese
  const ms = M.mesi(12);
  const mat = {};
  for (const x of D.ricavi) {
    const m = x.data.slice(0, 7); if (!ms.includes(m)) continue;
    (mat[x.centro] = mat[x.centro] || {})[m] = (mat[x.centro][m] || 0) + x.imponibile;
  }

  let h = "<div class='sh'>Segmentazione ricavi<span class='mod'>M6</span></div>"
    + "<div class='sd'>Per centro di lavoro e per giorno · " + dIT(k.r.from) + " → " + dIT(k.r.to) + "</div>"
    + "<div class='grid g2'>"
    + canvasCard("Andamento giornaliero", "Fatturato per giorno nel periodo", "c-rv1")
    + canvasCard("Coperti per giorno", "Dipende dall'integrazione POS (D3)", "c-rv2", "dip. D3")
    + "</div>";

  h += "<div class='card' style='margin-top:14px'><h3>Stagionalità per centro di lavoro</h3>"
    + "<div class='hint'>Fatturato mensile, ultimi 12 mesi. Il Lido chiude nov–mar, il DJ set gira solo ven/sab.</div>"
    + tbl(["Centro"].concat(ms.map(M.ymLabel)).concat(["Totale"]),
        D.centri.filter(c => mat[c]).map(c => {
          const row = ms.map(m => mat[c][m] || 0);
          const mx = Math.max(...row);
          return { c: [ "<span style='color:" + M.CENTRO_COL[c] + "'>●</span> " + esc(c) ]
            .concat(row.map(v => v ? "<span style='opacity:" + (0.45 + 0.55 * v / (mx || 1)).toFixed(2) + "'>" + kEur(v) + "</span>" : "<span class='fl'>—</span>"))
            .concat(["<b>" + kEur(sum(row)) + "</b>"]) };
        }))
    + "</div>";

  const cam = {};
  for (const x of ric) {
    const c = cam[x.cameriere] || (cam[x.cameriere] = { n: x.cameriere, f: 0, cop: 0, ml: 0 });
    c.f += x.imponibile; c.cop += x.coperti; c.ml += x.margine_lordo;
  }
  const camL = Object.values(cam).sort(byDesc(x => x.f));
  const maxF = camL.length ? camL[0].f : 1;
  h += "<div class='card' style='margin-top:14px'><h3>Performance sala<span class='mod'>M9 · dip. D3+D1</span></h3>"
    + "<div class='hint'>Interamente sintetico: richiede l'assegnazione tavolo→cameriere dal POS</div>"
    + tbl(["Cameriere", "Fatturato", "Coperti", "Ticket medio", "Margine", ""],
        camL.map(x => ({ c: [esc(x.n), eur(x.f), num(x.cop), eur(x.cop ? x.f / x.cop : 0, 2),
          eur(x.ml), bar(x.f, maxF)] })))
    + "</div>";

  return { html: h, after: function () {
    const lab = days.map(x => M.dLabel(x.d));
    const s1 = [{ lab: "Fatturato/gg", v: days.map(x => x.f), c: "#58a6ff", fill: 1 }];
    chart(document.getElementById("c-rv1"), s1, { labels: lab });
    document.getElementById("c-rv1-lg").innerHTML = legend(s1);
    const s2 = [{ lab: "Coperti/gg", v: days.map(x => x.c), c: "#bc8cff" }];
    chart(document.getElementById("c-rv2"), s2, { labels: lab, fmt: v => num(v) });
    document.getElementById("c-rv2-lg").innerHTML = legend(s2);
  }};
};

/* ================================================================ ALERT */
/* D-031 — un alert deve essere RISALIBILE al documento. L'idSdi e' l'unico
 * identificativo stabile della fattura nello SdI: senza di esso, davanti al
 * fornitore, resta la parola del cruscotto contro la sua. Il numero interno del
 * fornitore non basta: si ripete fra anni e fra sezionali. Quando manca si scrive
 * n/d, non si nasconde la colonna (D-009). */
/* D-075: l'idSdi e' anche il pulsante che apre la fattura originale, con la riga di quel
 * prodotto evidenziata. Senza l'helper (una vista caricata a mano in un test) resta testo. */
function apriSdi(sdi, prodotto) {
  if (!sdi) return "n/d";
  return M2.linkFattura ? M2.linkFattura(sdi, prodotto, "📄 " + esc(String(sdi))) : esc(String(sdi));
}
function sdiCell(x) {
  const i = x.sdi_iniziale, f = x.sdi_attuale;
  if (!i && !f) return "<span class='pill m' title='fattura non risalibile: idSdi assente'>n/d</span>";
  if (i === f) return "<span class='p mono'>" + apriSdi(i, x.prodotto) + "</span>";
  return "<span class='p mono'>" + apriSdi(i, x.prodotto) + " → " + apriSdi(f, x.prodotto) + "</span>";
}

/* ------------------------------------------------------------ colonna DICHIARATO
 * Dice UNA cosa: i due prezzi mostrati accanto (iniziale e attuale, quelli pagati)
 * coincidono con il prezzo unitario scritto in fattura per quelle stesse due date?
 * Com'era: la cella si accendeva su `righe_scontate`, che conta gli sconti su TUTTA
 * la serie. Conseguenza doppia e invisibile: un prodotto con uno sconto vecchio di un
 * anno mostrava "sconto" accanto a due estremi identici al dichiarato, e — peggio —
 * due estremi divergenti uscivano etichettati "= al pagato". Una colonna che afferma
 * il contrario di ciò che ha in cella è peggio di una colonna assente.
 * Ora il confronto è per estremo, con tolleranza di UN CENTESIMO (nessuna soglia
 * percentuale: su una riga da 900 € lascerebbe passare 4,50 € di differenza).
 * Tre stati, tutti espliciti: non dichiarato · = al pagato · ≠ pagato con i valori. */
function dichCell(x) {
  const di = x.dich_iniziale, df = x.dich_attuale;
  if (di == null && df == null)
    return "<span class='pill m' title='il fornitore non compila PrezzoUnitario: "
      + "non c'è un dichiarato da confrontare'>non dich.</span>";
  const divergono = x.dich_diverge_iniziale === true || x.dich_diverge_attuale === true;
  if (!divergono)
    return "<span class='p sm' title='prezzo unitario in fattura uguale al pagato su "
      + "entrambe le date mostrate (entro 1 centesimo)'>= al pagato</span>";
  const marca = (v, div) => (v == null ? "n/d" : eur(v, 2) + (div === true ? " <b>≠</b>" : ""));
  return "<span class='dn sm' title='il prezzo dichiarato in fattura non coincide col pagato "
    + "su almeno una delle due date: sconto di riga, oppure quantità × prezzo ≠ totale'>"
    + marca(di, x.dich_diverge_iniziale) + " → " + marca(df, x.dich_diverge_attuale)
    + " · <b>≠ pagato</b></span>";
}

/* ------------------------------------------------------- catena delle variazioni
 * D-048, richiesta del committente: "tutte le variazioni di prezzo che ci sono state,
 * separate da freccia (4 -> 6 -> 4), consultabili, con la relativa data e fattura".
 *
 * Perche' serviva: il titolo della riga confronta il PRIMO prezzo con l'ULTIMO. Su una
 * serie da 149 forniture quel confronto guarda 2 punti e tace sugli altri 147. Un prezzo
 * salito e rientrato (4 -> 6 -> 4) esce come "nessuna variazione" e non compare affatto.
 *
 * Due livelli, non uno: in cella la catena COMPATTA (fino a 6 tappe, cliccabile), e nel
 * <details> tutte le tappe con data, fino-a, forniture, numero fattura e idSdi. Mettere
 * 41 prezzi in una cella di tabella significa renderla illeggibile, cioe' rifare il
 * difetto che D-046/D-047 hanno appena tolto.
 * Il verso della freccia colora la tappa: sale = rosso, scende = verde. Un elenco di
 * numeri neri non si legge, si conta. */
/* ------------------------------------------------------------- ALERT: impaginazione
 * Com'era: quattro blocchi di spiegazione PRIMA dei dati e una tabella da 12 colonne
 * con 90 righe tutte allo stesso peso visivo. Il risultato e' che l'occhio non trova
 * la telefonata da fare: c'e' tutto e non si vede niente, che per un cruscotto di alert
 * equivale a non averlo. Nessun dato e' stato tolto — e' stato ordinato per priorita'
 * d'azione (D-045):
 *   1. KPI       — quanto costa il problema, in euro
 *   2. sospetti  — le 4 righe che NON sono rincari e vanno chieste, non contestate
 * Dal 30/09, su richiesta del cliente: il Confronto tra prodotti a scelta sta IN ALTO; la
 * lista dei 10 rialzi (con il dettaglio tappa per tappa), il Confronto per sottocategoria e
 * «Come funziona il confronto prezzi» sono tolti: cosa misura ogni riquadro lo dice la sua «i».
 * Ogni sezione e' un `<details class='sez'>` CHIUSO di default (sezApre).
 * `<details>` nativo: si apre senza JS; il solo stato ricordato e' quali sezioni hai aperto. */
/* Barra "il periodo scelto non vale qui", condivisa (D-044).
 * Tre viste hanno una finestra PROPRIA, decisa a monte e non dal selettore: magazzino
 * (45 gg di carichi), food cost (60 gg di prezzi medi), alert prezzi (serie ricostruite
 * dal notturno). Confronto A/B ne ha due, indipendenti per definizione.
 * La tentazione e' lasciare la tendina li' senza dire niente: sembra coerente e non da'
 * errori. E' anche il modo di far portare al fornitore i numeri di un altro periodo.
 * Quindi: la tendina resta visibile (togliere e rimettere un controllo fra le schede e'
 * peggio), ma quando l'intervallo scelto NON e' quello mostrato, lo si dichiara. */
/* Il 4o argomento (`coda`) e' testo GIA' pronto da appendere dopo l'intervallo e PRIMA
 * dell'avviso: l'avviso deve restare l'ultima cosa che si legge, altrimenti la riga che
 * dice "questi numeri non sono del periodo che hai scelto" finisce in mezzo a dettagli. */
V._periodoAltrove = function (etichetta, da, a, coda) {
  const sel = M.getCustom ? M.getCustom() : null;
  const diverso = sel && (sel.from !== da || sel.to !== a);
  return "<div class='pbar'>" + esc(etichetta)
    + (da && a ? ": <b>" + esc(dIT(da)) + " \u2192 " + esc(dIT(a)) + "</b>" : "")
    + (coda || "")
    + (diverso
        ? " \u00b7 <span class='wr'>\u26a0 il periodo scelto in alto (" + esc(dIT(sel.from)) + " \u2192 "
          + esc(dIT(sel.to)) + ") non si applica a questa sezione</span>"
        : "")
    + "</div>";
};

/* La catena dei prezzi (D-048) in una cella: fino a 6 tappe, la freccia rossa se il prezzo sale e
   verde se scende; tutte le tappe, con data e fattura, nel tooltip. */
function catenaCell(x) {
  const st = x.storia || [];
  if (!st.length) return "<span class='p'>—</span>";
  const idx = st.length <= 6 ? st.map((t, i) => i) : [0, 1, -1, st.length - 3, st.length - 2, st.length - 1];
  let h = "";
  for (const i of idx) {
    if (i < 0) { h += " <span class='p'>… " + num(st.length - 5) + " tappe …</span>"; continue; }
    const t = st[i], su = i > 0 && t.p > st[i - 1].p;
    if (i > 0) h += " <span class='" + (su ? "dn" : "up") + "'>" + (su ? "↑" : "↓") + "</span> ";
    h += num(t.p, 2);
  }
  const tit = st.map(t => dIT(t.d) + (t.fino && t.fino !== t.d ? "–" + dIT(t.fino) : "") + ": " + num(t.p, 2)
    + " € (" + t.n + (t.n === 1 ? " fornitura" : " forniture") + (t.num ? ", fattura " + t.num : "") + ")").join("\n");
  return "<span class='sm' style='white-space:nowrap' title='" + escA(tit) + "'>" + h + "</span>";
}

/* ------------------------------------------------------------- cella IMPATTO €
 * L'impatto e' `variazione% x euro spesi sulla serie`. Formula utile, ma non limitata:
 * su una variazione a tre-quattro cifre restituiva più euro di quanti ne sono usciti
 * (403.414 € su una serie da 670 €). Ora è limitato al totale speso, e quando il limite
 * scatta lo si DICE: un massimo teorico letto come misura è peggio di un numero assente,
 * perché finisce in una telefonata al fornitore. */
function impCell(x) {
  const cls = x.impatto_euro > 0 ? "dn" : "up";
  let s = "<b class='" + cls + "'>" + eur(x.impatto_euro) + "</b>";
  /* L'etichetta va SOTTO il numero, non accanto: in linea spingeva l'importo a sinistra e in
   * una colonna di euro allineati a destra due righe su dieci uscivano dall'incolonnamento,
   * cioe' la colonna diventava piu' difficile da leggere proprio dove segnala qualcosa. */
  if (x.impatto_limitato)
    s += "<div class='sm'><span class='pill m' title='la stima grezza (" + eur(x.impatto_grezzo)
      + ") supera i " + eur(x.euro_periodo) + " realmente spesi su questo prodotto: "
      + "un rincaro non pu\u00f2 costare pi\u00f9 di quanto \u00e8 uscito, quindi il valore "
      + "\u00e8 limitato al totale speso'>al max speso</span></div>";
  return s;
}

/* ------------------------------------------------- pastiglia DESCRIZIONE AMBIGUA
 * `giorni_ambigui` conta i giorni in cui la stessa descrizione, dallo stesso fornitore
 * e con la stessa UM, portava prezzi unitari incompatibili (oltre `ambiguita_rapporto`).
 * Il prezzo del giorno e' allora una SCELTA fra piu' candidati, non una lettura: va
 * dichiarato accanto alla riga. Caso che ha aperto la questione: "Tovaglia Rotonda
 * Diam. 300" = il tessuto a 59 EUR/pz e il lavaggio a 3,10 EUR/pz sotto lo stesso nome.
 * E' anche la lista di lavoro utile: sono le descrizioni da spaccare in due referenze. */
function ambPill(x) {
  if (!x.giorni_ambigui) return "";
  return " <span class='pill m' title='In " + x.giorni_ambigui + " giorn"
    + (x.giorni_ambigui === 1 ? "o" : "i") + " questa stessa descrizione porta prezzi "
    + "unitari molto diversi nella stessa fattura: probabilmente indica due cose diverse "
    + "(merce e servizio, pezzo e cartone). Il prezzo mostrato \u00e8 quello della riga "
    + "mediana, non una media. Da separare in due articoli.'>2 voci</span>";
}

/* stato del filtro ATTIVI/DISMESSI (D-048). Vive fuori da V.alert perche' il render
 * ricostruisce la vista da zero a ogni clic: una variabile locale si azzererebbe. */
let AL_ATT = "attivi";

/* ================= CONFRONTO PREZZI TRA PRODOTTI A SCELTA (03/10) =================
 * Tre richieste del cliente, e il difetto che stava sotto ciascuna:
 *  1. «Se cambio data non deve cambiare la scelta»: la scelta viveva DENTRO il render, e il
 *     render ricostruisce la scheda a ogni cambio di periodo. Ora vive qui, come AL_ATT.
 *  2. «Nel periodo devono uscire solo i prodotti che esistono in quel periodo, senza nascondere
 *     la scelta fatta»: l'elenco della ricerca si costruisce dalle righe del periodo scelto; un
 *     prodotto gia' scelto che nel periodo nuovo non ha acquisti resta fra le scelte, dichiarato.
 *  3. «Alcuni articoli non uscivano nella ricerca»: l'elenco era `alert_prezzi`, cioe' solo i
 *     prodotti saliti o scesi dell'8%. Un articolo comprato una volta, o sempre allo stesso
 *     prezzo, non c'era; e la lista si fermava a 40. Ora c'e' ogni articolo della scheda
 *     Articoli, uno per fornitore e unita' di misura, e la lista non tronca niente.
 * La chiave (nome dell'articolo, fornitore, unita') non dipende dal periodo: e' quella che
 * tiene ferma la scelta mentre le date cambiano. */
const CFR_SEL = [];          // [{ k, prodotto, fornitore, unita }] nell'ordine in cui li hai scelti
const CFR_PAGINA = 200;      // la lista dei suggerimenti si allunga scorrendo, non si tronca
let CFR_CAT = "";            // categoria o sottocategoria della ricerca (04/10), come AL_FILTRI
let CFR_Q = "";              // il testo della barra (07/10): cambiare periodo non lo cancella
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.confronto = () => { CFR_Q = ""; };

/* fondo pieno delle tendine: il colore di --panel2 steso sul fondo della pagina (D-128) */
const SUG_PIENO = "linear-gradient(var(--panel2,#151b23),var(--panel2,#151b23)),var(--bg,#0d1117)";
const piegaCfr = s => String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const chiaveCfr = (nome, fornitore, um) => String(nome).toUpperCase() + "|" + (fornitore || "") + "|" + um;

/* Gli articoli del periodo, dalle stesse righe della scheda Articoli (stesso nome: `prodotto`). */
function indiceConfronto(w) {
  const m = new Map();
  for (const r of M2.righeIn(w)) {
    const nome = r.prodotto || r.descrizione;
    if (!nome) continue;
    const um = M2.umNorm(r.unita);
    const k = chiaveCfr(nome, r.fornitore, um);
    let x = m.get(k);
    if (!x) m.set(k, x = { k, prodotto: nome, fornitore: r.fornitore || "", unita: um,
      categoria: r.categoria || null, sottocategoria: r.sottocategoria || null, tot: 0, n: 0, righe: [], _t: null });
    x.tot += r.totale; x.n++;
    /* per il prezzo valgono gli stessi filtri della scheda Articoli: niente rese, omaggi, qty 0 */
    if (M2.prezzoRiga(r) != null) x.righe.push(r);
  }
  return m;
}

/* Le tappe di prezzo di un articolo nel periodo: giorni consecutivi allo stesso prezzo diventano
   una tappa sola, come le serie degli alert. Il prezzo del giorno e' quello della scheda
   Articoli (prezziPerGiorno). */
function tappeConfronto(x) {
  const out = [];
  if (!x) return out;
  for (const q of M2.prezziPerGiorno(x.righe)) {
    /* spesa e quantita' vere delle righe della tappa: la differenza in euro dal benchmark (09/10) */
    let tot = 0, qty = 0;
    for (const r of q.righe) { tot += r.totale; qty += r.qty; }
    const u = out[out.length - 1];
    if (u && Math.abs(u.p - q.p) < 0.0005) { u.fino = q.d; u.n += q.n; u.tot += tot; u.qty += qty; }
    else out.push({ d: q.d, fino: q.d, p: q.p, n: q.n, tot, qty });
  }
  return out;
}
/* Una differenza in euro col suo segno: + in rosso (pagato di piu'), − in verde (pagato di meno) */
const eurSegno = v => "<b class='" + (v > 0.005 ? "dn" : "up") + "'>"
  + (v > 0.005 ? "+" : v < -0.005 ? "\u2212" : "") + eur(Math.abs(v), 2) + "</b>";
/* Il riepilogo delle differenze dal benchmark (09/10, richiesta del cliente: «il totale delle
   differenze di prezzo sia in negativo che positivo»). `n` = quanti prodotti, quando la ricerca ne
   lascia solo una parte; null = tutti. */
function testoDiffBase(piu, meno, spesa, n) {
  return "Nel periodo scelto" + (n != null ? ", per la ricerca (<b>" + num(n) + "</b> prodott" + (n === 1 ? "o" : "i") + ")" : "")
    + ": pagato <b>in più</b> del benchmark " + eurSegno(piu) + " · <b>in meno</b> " + eurSegno(meno)
    + " · <b>saldo</b> " + eurSegno(piu + meno) + " <span class='p sm'>su " + eur(spesa, 2) + " di spesa</span>";
}

/* ============ RICERCA IN OGNI SEZIONE DI ALERT PREZZI (04/10, richiesta del cliente) ============
 * Una barra per sezione: un campo unico per prodotto o fornitore, e una tendina categoria ›
 * sottocategoria fatta SOLO di quelle presenti nella sezione (una voce che non trova niente non
 * si offre). Filtra le righe gia' disegnate (attributi data-fq/fc/fs), senza ridisegnare: il
 * cursore resta nel campo. Lo stato vive qui, come AL_ATT: cambiando periodo la ricerca resta. */
/* id sezione -> { q, cat }, con cat = "" | "c:<cat>" | "s:<cat>|<sub>". Separatore "|" e non un
   carattere NUL: in un attributo HTML il NUL diventa U+FFFD e la scelta non tornerebbe uguale. */
const AL_FILTRI = {};
const AL_FILTRI_AZZERA = () => { for (const k of Object.keys(AL_FILTRI)) AL_FILTRI[k].q = ""; };
/* La ricerca unica in cima ad Alert (D-100): scrive la stessa parola in tutte le sezioni */
let AL_CERCA = "";
/* Ordinamento delle righe del benchmark (06/10 per frutta e verdura, richiesta del cliente;
   dall'08/10 tutti i prodotti, D-098; dall'11/10 dentro ogni categoria e micro-categoria, D-113),
   ordinabili da ogni colonna. Default: AUMENTO dell'ultimo prezzo sul benchmark, dal piu' alto. Le
   colonne di prezzo con la percentuale accanto si ordinano per quella percentuale, che e' cio' che
   la colonna fa leggere. */
const BENCH_COL = [
  [s => s.prodotto, "txt"], [s => s.fornitore, "txt"], [s => s.base], [s => (s.alto.p - s.base) / s.base],
  [s => (s.ult.p - s.base) / s.base], [s => (s.medio - s.base) / s.base],
  [s => s.n ? s.sopra / s.n : 0], [s => s.tot], [s => s.extra]];
/* Tutte le variazioni di prezzo (D-100): stesse regole. Default: impatto in euro, dal rincaro che
   pesa di piu' (D-029); l'ultima colonna (le fatture) non si ordina. */
const VAR_COL = [
  [x => x.prodotto, "txt"], [x => x.fornitore, "txt"], [x => x.prezzo_iniziale], [x => x.prezzo_attuale],
  [x => x.scostamento_pct], [x => (x.storia || []).length || null], [x => x.forniture], [x => x.euro_periodo],
  [x => x.impatto_euro], [null, "no"]];
/* «Tutte le variazioni di prezzo» NEL PERIODO SCELTO IN ALTO (D-128, 13/10, Walter: «attivare la
   selezione del range»). Fino al 13/10 erano le serie del notturno su tutte le fatture, qualunque
   periodo si scegliesse. Le serie restano quelle del notturno (fornitore + descrizione + unita' della
   fattura, solo merce e non-food: la classe qui non arriva), ma prezzi, tappe, forniture, spesa e
   impatto si rifanno dalle sole righe del periodo, con le regole di build_reale.js: il prezzo del
   giorno e' la riga mediana, la tappa cambia dal centesimo (nell'unita' della fattura), l'impatto non
   supera la spesa. Una serie che nel periodo non cambia prezzo, o ha un giorno d'acquisto solo, non
   c'e'. Attivo/dismesso e «2 voci» restano quelli della serie intera: dicono del prodotto, non del
   periodo. */
/* l'unita' della chiave: quella della fattura, e il buco ("", "N/D", "(non indicata)") uno solo */
const umChiaveVar = u => { const n = M2.umNorm(u); return n === M2.UM_ND || n === "(NON INDICATA)" ? "" : n; };
function variazioniPeriodo(lista, w) {
  const perK = new Map();
  for (const x of lista)
    perK.set(M2.chiaveSerie(x.prodotto, x.fornitore, umChiaveVar(x.umConv !== undefined ? x.umConv : x.unita)), { x, righe: [] });
  for (const r of M2.righeIn(w)) {
    if (M2.prezzoRiga(r) == null) continue;
    const u = r.umFatt !== undefined ? r.umFatt : r.umConv !== undefined ? r.umConv : r.unita;
    const s = perK.get(M2.chiaveSerie(r.descrizione || r.prodotto, r.fornitore, umChiaveVar(u)));
    if (s) s.righe.push(r);
  }
  const out = [];
  for (const { x, righe } of perK.values()) {
    if (righe.length < 2) continue;
    const gg = M2.prezziPerGiorno(righe);
    if (gg.length < 2) continue;
    const kg = righe[0].kgU || 1;
    const storia = [];
    for (const q of gg) {
      const u = storia[storia.length - 1];
      if (u && Math.abs(q.p - u.p) * kg < 0.01) { u.fino = q.d; u.n++; continue; }
      storia.push({ d: q.d, p: q.p, fino: q.d, n: 1, num: q.r.num || null, sdi: q.r.sdi || null });
    }
    if (storia.length < 2) continue;
    const g0 = gg[0], g1 = gg[gg.length - 1], pI = g0.p, pF = g1.p;
    let euro = 0;
    for (const r of righe) euro += r.totale;
    const v = (pF - pI) / pI * 100, grezzo = (pF - pI) / pI * euro;
    const lim = Math.abs(grezzo) > Math.abs(euro) + 0.005;
    out.push(Object.assign({}, x, {
      prezzo_iniziale: pI, prezzo_attuale: pF, data_iniziale: g0.d, data: g1.d,
      forniture: gg.length, euro_periodo: euro, storia, cambi: storia.length,
      impatto_euro: lim ? Math.sign(grezzo) * Math.abs(euro) : grezzo, impatto_limitato: lim, impatto_grezzo: lim ? grezzo : null,
      scostamento_pct: Math.round(v * 10) / 10, severita: Math.abs(v) >= 18 ? "alta" : "media",
      sdi_iniziale: g0.r.sdi || null, sdi_attuale: g1.r.sdi || null,
      fattura_iniziale: g0.r.num || null, fattura_attuale: g1.r.num || null }));
  }
  return out;
}
/* GLI ALERT DI PREZZO (Walter, 03/11 e 05/11: «sezione che invia alert giornaliero su aumento del prodotto»; «non ci serve la barra temporale, e' gia' in alto»).
   Un aumento e' un acquisto il cui prezzo unitario supera di ALMENO 0,01 € quello dell'acquisto precedente dello stesso prodotto (stesso
   fornitore, stessa descrizione e unita'). Si legge su TUTTA la storia (il prezzo di prima puo' essere di mesi fa), ma si MOSTRANO gli aumenti
   avvenuti nel periodo della barra in alto: una riga per prodotto, il piu' recente. Fatture escluse dai prezzi, note di credito e omaggi non
   contano (prezzoRiga). La gravita' e' in % sul prezzo di prima. Ogni riga porta il confronto: prima → ora, contro il prezzo medio e il minimo
   degli acquisti precedenti, quanti acquisti, il grafico, e la scheda del prodotto.
   AVVISO FISSO: l'ultimo giorno con aumenti (entro 7 giorni dall'ultima fattura) resta in alto, sotto la barra del periodo, finche' non lo si
   apre (clic sull'avviso o apertura della sezione): lo ricorda il browser (AL_VISTO), quindi riappare solo con un giorno nuovo. */
const AUM_MIN_EUR = 0.01;
const AUM_GRAVITA = [[18, "alta", "a"], [5, "media", "m"], [0, "lieve", "sv-l"]];       // soglia % (da quella in su), etichetta, classe del pill
const gravitaAum = pct => AUM_GRAVITA.find(g => pct >= g[0]) || AUM_GRAVITA[AUM_GRAVITA.length - 1];
const AUM = { i: 4, dir: -1, tutti: false };
/* colonne: [valore per ordinare, tipo] o null se non si ordina */
const AUM_COL = [[x => x.nome, "txt"], [x => x.forn, "txt"], null, [x => x.p1], [x => x.pct], [x => x.vsMedio], [x => x.vsMin], [x => x.n], [x => x.d], null];
const AUM_NOMI = ["Prodotto", "Fornitore", "Andamento", "Prima → Ora", "Aumento", "Su prezzo medio", "Su minimo", "Acquisti", "Data", "Scheda"];
const AUM_TUTTO = { from: "0000-01-01", to: "9999-12-31" };
const AUM_PTI = 24;                                    // punti del grafico di ogni riga
const AL_VISTO = "mm_alert_visto";
let AL_VISTO_MEM = "";                                 // se il browser non ha memoria (navigazione privata) l'avviso resta chiuso almeno fino al ricaricamento
const alVisto = () => { let v = ""; try { v = localStorage.getItem(AL_VISTO) || ""; } catch (e) { /* ripiego in memoria */ } return v > AL_VISTO_MEM ? v : AL_VISTO_MEM; };
const alSegna = d => { if (d > AL_VISTO_MEM) AL_VISTO_MEM = d; try { localStorage.setItem(AL_VISTO, d); } catch (e) { /* resta quello in memoria */ } };
function aumentiPrezzo() {
  const per = new Map();
  for (const r of M2.righeIn(AUM_TUTTO)) {
    if (M2.prezzoRiga(r) == null) continue;
    const k = M2.chiaveSerie(r.descrizione || r.prodotto, r.fornitore, r.unita);
    let a = per.get(k);
    if (!a) per.set(k, a = []);
    a.push(r);
  }
  const ev = [];
  for (const righe of per.values()) {
    if (righe.length < 2) continue;
    const gg = M2.prezziPerGiorno(righe);
    let somma = gg[0] ? gg[0].p : 0, min = gg[0] ? gg[0].p : 0;
    for (let i = 1; i < gg.length; i++) {
      const dE = gg[i].p - gg[i - 1].p;
      if (dE >= AUM_MIN_EUR - 1e-9) {
        const r = gg[i].r, medio = somma / i;
        ev.push({ nome: r.prodotto || r.descrizione, desc: r.descrizione || r.prodotto, forn: r.fornitore, unita: r.unita, d: gg[i].d, dPrima: gg[i - 1].d,
          p0: gg[i - 1].p, p1: gg[i].p, dE, pct: dE / gg[i - 1].p * 100, n: i + 1, medio, min,
          vsMedio: medio > 0 ? (gg[i].p - medio) / medio * 100 : 0, vsMin: min > 0 ? (gg[i].p - min) / min * 100 : 0,
          ser: gg.slice(Math.max(0, i + 1 - AUM_PTI), i + 1).map(q => ({ d: q.d, p: q.p })) });
      }
      somma += gg[i].p; if (gg[i].p < min) min = gg[i].p;
    }
  }
  return ev;
}
/* gli aumenti sono gli stessi finche' non cambiano le righe: l'avviso li chiede a ogni disegno, la sezione li rifa' all'apertura */
let AUM_EV = null, AUM_EV_N = -1;
function aumentiTutti(rifai) {
  const n = M2.righeIn(AUM_TUTTO).length;
  if (rifai || !AUM_EV || AUM_EV_N !== n) { AUM_EV = aumentiPrezzo(); AUM_EV_N = n; }
  return AUM_EV;
}
/* gli aumenti dentro il periodo della barra in alto, uno per prodotto (il piu' recente) */
function aumentiInPeriodo(ev) {
  const w = M2.range(0), m = new Map();
  for (const e of ev) {
    if (e.d < w.from || e.d > w.to) continue;
    const k = e.forn + "\u0000" + e.desc + "\u0000" + e.unita, c = m.get(k);
    if (!c || e.d >= c.d) m.set(k, e);
  }
  return { lista: [...m.values()], da: w.from, a: w.to };
}
/* l'alert del giorno: gli aumenti dell'ultimo giorno che ne ha, se e' recente (7 giorni dall'ultima fattura) */
function alertDelGiorno() {
  const ev = aumentiTutti(), fine = M2.LIMITI.a;
  let d = "";
  for (const e of ev) if (e.d <= fine && e.d > d) d = e.d;
  if (!d) return null;
  const t = new Date(fine + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() - 6);
  if (d < t.toISOString().slice(0, 10)) return null;
  return { d, lista: ev.filter(e => e.d === d).sort((a, b) => b.pct - a.pct) };
}
const pcSegno = v => (v > 0 ? "+" : v < 0 ? "−" : "") + num(Math.abs(v), 1) + "%";
/* il grafico di una riga: l'andamento del prezzo, grigio, e l'ultimo tratto (l'aumento) rosso con il pallino. Al passaggio, data e prezzo di ogni punto. */
function sparkAum(x) {
  const ser = x.ser, n = ser.length, W = 124, H = 32, P = 5;
  const ps = ser.map(q => q.p), lo = Math.min(...ps), hi = Math.max(...ps), sc = hi - lo || 1;
  const X = i => n === 1 ? W / 2 : P + i * (W - 2 * P) / (n - 1), Y = p => P + (hi - p) / sc * (H - 2 * P);
  const pt = i => X(i).toFixed(1) + "," + Y(ps[i]).toFixed(1);
  const lin = (punti, col) => "<polyline points='" + punti.join(" ") + "' fill='none' stroke='" + col + "' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/>";
  let g = "";
  if (n > 2) g += lin(ps.slice(0, n - 1).map((_, i) => pt(i)), "var(--tx3)");
  if (n > 1) g += lin([pt(n - 2), pt(n - 1)], "var(--bad)");
  g += "<circle cx='" + X(n - 1).toFixed(1) + "' cy='" + Y(ps[n - 1]).toFixed(1) + "' r='4' fill='var(--bad)' stroke='var(--panel)' stroke-width='2'/>";
  g += ser.map((q, i) => "<circle cx='" + X(i).toFixed(1) + "' cy='" + Y(q.p).toFixed(1) + "' r='6' fill='transparent'><title>" + esc(dIT(q.d) + ": " + eur(q.p, 2)) + "</title></circle>").join("");
  return "<svg width='" + W + "' height='" + H + "' viewBox='0 0 " + W + " " + H + "' role='img' style='display:block;overflow:visible' aria-label='"
    + escA("Andamento del prezzo di " + x.nome + " dal " + dIT(ser[0].d) + " al " + dIT(ser[n - 1].d) + ": da " + eur(ser[0].p, 2) + " a " + eur(ps[n - 1], 2)) + "'>" + g + "</svg>";
}
function aumentiHtml(ev) {
  const { lista, da, a } = aumentiInPeriodo(ev);
  const col = AUM_COL[AUM.i], d = AUM.dir;
  lista.sort((p, q) => {
    const va = col[0](p), vb = col[0](q);
    const c = col[1] === "txt" ? String(va).localeCompare(String(vb), "it") : va - vb;
    return c * d || q.pct - p.pct;
  });
  const nAlta = lista.filter(x => x.pct >= 18).length, nMedia = lista.filter(x => x.pct >= 5 && x.pct < 18).length, nLieve = lista.length - nAlta - nMedia;
  const head = AUM_NOMI.map((n, i) => AUM_COL[i]
    ? "<button type='button' class='ft-th" + (AUM.i === i ? " on" : "") + "' data-aum-ord='" + i + "' title='Ordina per " + n.toLowerCase() + "'>" + n
      + (AUM.i === i ? (d > 0 ? " ▲" : " ▼") : " <span style=\"opacity:.4\">⇅</span>") + "</button>"
    : n);
  const LIM = 200, vis = AUM.tutti ? lista : lista.slice(0, LIM);
  const righe = vis.map(x => { const g = gravitaAum(x.pct); const um = x.unita && x.unita !== M2.UM_ND ? "/" + esc(x.unita) : ""; return { c: [
    "<b title='" + escA(x.nome) + "'>" + esc(x.nome) + "</b>",
    "<span class='p'>" + esc(x.forn) + "</span>",
    sparkAum(x),
    eur(x.p0, 2) + " → <b>" + eur(x.p1, 2) + "</b><span class='p sm'> " + um + "</span><div class='p sm'>prima il " + esc(dIT(x.dPrima)) + "</div>",
    "<b class='dn'>+" + num(x.pct, 1) + "%</b> <span class='pill " + g[2] + "' title='Gravità in base all’aumento sul prezzo di prima: lieve sotto il 5%, media dal 5%, alta dal 18%'>" + g[1] + "</span>"
      + "<div class='p sm'>+" + eur(x.dE, 2) + "</div>",
    "<b class='" + (x.vsMedio > 0.05 ? "dn" : "") + "'>" + pcSegno(x.vsMedio) + "</b><div class='p sm'>medio " + eur(x.medio, 2) + "</div>",
    "<b class='" + (x.vsMin > 0.05 ? "dn" : "") + "'>" + pcSegno(x.vsMin) + "</b><div class='p sm'>minimo " + eur(x.min, 2) + "</div>",
    "<b>" + num(x.n) + "</b><div class='p sm'>giorni d’acquisto</div>",
    esc(dIT(x.d)),
    "<button type='button' class='sa-btn' data-aum-apri data-p='" + escA(x.nome) + "' data-f='" + escA(x.forn) + "' data-u='" + escA(x.unita || "") + "' title='Apri la scheda del prodotto'>Scheda</button>"] }; });
  return "<div class='sd'>Prodotti il cui prezzo è <b>salito di almeno 0,01 €</b> rispetto all’acquisto precedente dello stesso prodotto dallo stesso fornitore, "
    + "nel <b>periodo scelto in alto</b>. Per ogni prodotto: l’andamento, il prezzo di prima e di ora, e di quanto ora supera il <b>prezzo medio</b> e il <b>minimo</b> degli acquisti precedenti "
    + "(tutte le fatture ricevute, non solo il periodo). L’ultima fattura è del <b>" + esc(dIT(M2.LIMITI.a)) + "</b>. "
    + "La gravità è l’aumento in % sul prezzo di prima: <span class='pill sv-l'>lieve</span> sotto il 5%, <span class='pill m'>media</span> dal 5%, <span class='pill a'>alta</span> dal 18%.</div>"
    + (lista.length
      ? "<div class='sd'>Dal <b>" + esc(dIT(da)) + "</b> al <b>" + esc(dIT(a)) + "</b>: <b>" + num(lista.length) + "</b> " + (lista.length === 1 ? "prodotto" : "prodotti")
        + " in aumento (<b>" + num(nAlta) + "</b> alta, <b>" + num(nMedia) + "</b> media, <b>" + num(nLieve) + "</b> lieve).</div>"
        + tbl(head, righe, "tal al-aum-t")
        + (lista.length > LIM ? "<div class='sd sm' style='margin-top:8px'><button type='button' data-aum-tutti style='font:inherit;font-size:13.5px;padding:4px 12px;border:1px solid var(--acc);"
          + "border-radius:5px;background:none;color:var(--acc);cursor:pointer'>" + (AUM.tutti ? "Mostra solo i primi " + LIM : "Mostra tutti i " + num(lista.length)) + "</button></div>" : "")
      : "<div class='sd'><b>Nessun aumento di prezzo nel periodo scelto</b> (dal " + esc(dIT(da)) + " al " + esc(dIT(a)) + ").</div>");
}
/* L'AVVISO FISSO: una striscia dentro la barra del periodo, in ogni pagina, finche' l'alert del giorno non e' stato aperto. */
function alertAvviso(permesso) {
  let b = document.getElementById("al-banner");
  const a = permesso ? alertDelGiorno() : null;
  if (!a || alVisto() >= a.d) { if (b) b.remove(); return; }
  const nAlta = a.lista.filter(x => x.pct >= 18).length, nMedia = a.lista.filter(x => x.pct >= 5 && x.pct < 18).length;
  if (!b) {
    /* DENTRO la barra del periodo (che resta ferma in alto): la sua altezza e' gia' quella da cui dipendono intestazioni di tabella,
       titoli di sezione e menu (--mdz-barra), quindi l'avviso le sposta tutte sotto di se' senza coprirle */
    const bar = document.getElementById("mdz-barra");
    if (!bar) return;
    b = document.createElement("button");
    b.type = "button"; b.id = "al-banner";
    bar.appendChild(b);
    b.onclick = () => { const al = alertDelGiorno(); if (al) alSegna(al.d); b.remove(); window.MEDUZA_ALERT_VAI(); };
    /* l'avviso e' dentro la barra del periodo: se compare con la scheda aperta, la barra cambia altezza e il pannello va riposizionato */
    if (window.MEDUZA_SCHEDA_RIALLINEA) requestAnimationFrame(window.MEDUZA_SCHEDA_RIALLINEA);
    /* nato mentre una finestra e' aperta: si nasconde subito, senza aspettare il prossimo giro dell'osservatore */
    if (window.MEDUZA_AVVISO_AGGIORNA) window.MEDUZA_AVVISO_AGGIORNA();
  }
  b.className = "al-banner" + (nAlta ? " alta" : "");
  b.innerHTML = "<svg viewBox='0 0 24 24' width='16' height='16' fill='none' stroke='currentColor' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>"
    + "<path d='M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0'/></svg>"
    + "<span class='al-b-t'><b>" + num(a.lista.length) + (a.lista.length === 1 ? " prodotto" : " prodotti") + " in aumento</b>"
    + (nAlta ? " · " + num(nAlta) + (nAlta === 1 ? " di rilievo" : " di rilievo") : "") + "</span>"
    + "<span class='al-b-go'>Apri ›</span>";
  /* il dettaglio (data, ripartizione, i primi prodotti) sta nel suggerimento: l'avviso resta una riga breve */
  b.title = "Monitoraggio statistico del " + dIT(a.d) + ": " + a.lista.length + " in aumento (" + nAlta + " alta, " + nMedia + " media, " + (a.lista.length - nAlta - nMedia) + " lieve) · "
    + a.lista.slice(0, 3).map(x => x.nome + " +" + num(x.pct, 1) + "%").join(" · ") + (a.lista.length > 3 ? " · …" : "") + ". Apre il monitoraggio.";
}
window.MEDUZA_ALERT_AVVISO = alertAvviso;
/* dall'avviso: la pagina Alert, la sezione aperta, e giu' fino a lei */
window.MEDUZA_ALERT_VAI = function () {
  if (window.MEDUZA_NAV) window.MEDUZA_NAV("alert");
  requestAnimationFrame(() => {
    const s = document.getElementById("al-aum");
    if (!s) return;
    s.open = true; SEZ_STATO.set("al-aum");
    if (s._carica) s._carica();
    s.scrollIntoView({ behavior: "smooth", block: "start" });
  });
};
/* LE VARIAZIONI PER GRUPPO (Walter, 01/11): i prodotti dello stesso gruppo piu' piccolo si leggono insieme (i pomodori tutti insieme, non
   «pomodoro rosso», «giallo»...). Gruppo = gruppo, altrimenti sottocategoria, altrimenti categoria. Si parte dalle SERIE di affidabilita.js
   (le stesse della pagina Fornitori: nome senza lotto, niente cauzioni/SIAE/manodopera) sulle righe del periodo scelto, TUTTE, anche
   quelle che non hanno cambiato prezzo, altrimenti la frequenza dei rincari verrebbe gonfiata. Per gruppo:
     · variazioni = cambi di prezzo oltre l'1% fra un acquisto e il successivo (rincari + ribassi), sommati sui prodotti;
     · aumento medio = rincaro medio dei soli rincari, pesato sulla spesa; aumento complessivo = primo contro ultimo prezzo, pesato sulla spesa;
     · impatto € = per prodotto aumento complessivo × spesa, mai piu' della spesa (come la tabella dei prodotti), sommato;
     · score = la formula del fornitore (100 − 60 × frequenza − 40 × rincaro medio/20%), con soglie minime piu' basse: un gruppo ha pochi prodotti. */
const GV_SOGLIE = { minSerie: 1, minPassaggi: 3 };
function variazioniPerGruppo(w) {
  const AF = window.MEDUZA_AFFID;
  if (!AF) return [];
  const righe = [], gruppoDi = new Map();
  for (const r of M2.righeIn(w)) {
    const p = M2.prezzoRiga(r);
    if (p == null || !r.fornitore) continue;
    const prodotto = r.prodotto || r.descrizione, unita = M2.umNorm(r.unita);
    righe.push({ fornitore: r.fornitore, prodotto, unita, data: r.data, p, t: Number(r.totale) || 0 });
    const k = r.fornitore + "\u0000" + prodotto + "\u0000" + (unita || "");
    if (!gruppoDi.has(k)) {
      const nome = r.gruppo || r.sottocategoria || r.categoria || "Non classificato", cat = r.categoria || "Non classificato";
      gruppoDi.set(k, { k: cat + "\u0001" + (r.sottocategoria || "") + "\u0001" + nome, nome, cat, sub: r.sottocategoria || "", liv: r.gruppo ? "gruppo" : r.sottocategoria ? "sottocategoria" : "categoria" });
    }
  }
  const G = new Map();
  for (const s of AF.serie(righe)) {
    const g = gruppoDi.get(s.fornitore + "\u0000" + s.prodotto + "\u0000" + (s.unita || ""));
    if (!g || !s.valutabile || !(s.passaggi > 0)) continue;
    let x = G.get(g.k);
    if (!x) G.set(g.k, x = Object.assign({ serie: [], prodotti: 0, cambi: 0, rincari: 0, ribassi: 0, spesa: 0, impatto: 0, pesoTot: 0, aumento: 0 }, g));
    const imp = Math.max(-s.tot, Math.min(s.tot, s.totale / 100 * s.tot));
    x.serie.push(s); x.prodotti++; x.cambi += s.rincari + s.ribassi; x.rincari += s.rincari; x.ribassi += s.ribassi;
    x.spesa += s.tot; x.impatto += imp; x.pesoTot += Math.max(s.tot, 0.01); x.aumento += Math.max(s.tot, 0.01) * s.totale;
  }
  return [...G.values()].map(x => {
    const su = x.serie.filter(s => s.rincari > 0), pesoSu = su.reduce((a, s) => a + Math.max(s.tot, 0.01), 0);
    return Object.assign(x, { aumentoMedio: pesoSu ? su.reduce((a, s) => a + Math.max(s.tot, 0.01) * s.rincaroMedio, 0) / pesoSu : 0,
      aumentoTot: x.aumento / x.pesoTot, sc: AF.score(x.serie, GV_SOGLIE) });
  }).filter(x => x.cambi > 0).sort((a, b) => b.impatto - a.impatto || b.cambi - a.cambi);
}
const BANDA_PILL = { "stabile": "g", "monitorare": "m", "sale spesso": "a", "dati insufficienti": "m" };
const GV_LIM = 25;
/* La tabella «Per gruppo» si ordina cliccando l'intestazione di una colonna (un secondo clic inverte); di base impatto, dal piu' alto.
   Lo stato resta cambiando periodo. Lo score mancante va sempre in fondo. */
const GV_COL = [[x => x.nome, "txt"], [x => x.prodotti], [x => x.cambi], [x => (x.rincari ? x.aumentoMedio : null)], [x => x.aumentoTot],
  [x => x.impatto], [x => x.spesa], [x => x.sc.score]];
const GV_NOMI = ["Gruppo", "Prodotti", "Variazioni", "Aumento medio", "Aumento totale", "Impatto", "Spesa", "Score"];
const GV_ORD = { i: 5, dir: -1 };
function ordinaGruppi(gv) {
  const [f, tipo] = GV_COL[GV_ORD.i], d = GV_ORD.dir;
  return gv.map((x, j) => ({ x, j, v: f(x) })).sort((a, b) => {
    const na = a.v == null, nb = b.v == null;
    if (na !== nb) return na ? 1 : -1;
    const c = na ? 0 : tipo === "txt" ? String(a.v).localeCompare(String(b.v), "it") : a.v - b.v;
    return c * d || a.j - b.j;
  }).map(o => o.x);
}
function gruppiVarHtml(gv0, tutti) {
  const gv = ordinaGruppi(gv0);
  if (!gv.length) return "<div class='sd'><b>Nessun gruppo con prezzi cambiati nel periodo scelto.</b></div>";
  const pc = v => (v > 0 ? "+" : v < 0 ? "−" : "") + num(Math.abs(v), 1) + "%";
  const righe = (tutti ? gv : gv.slice(0, GV_LIM)).map(x => {
    const sc = x.sc;
    return { c: [
      "<b>" + esc(x.nome) + "</b>" + (x.liv !== "categoria" ? "<div class='p sm'>" + esc(x.cat + (x.sub && x.liv === "gruppo" ? " › " + x.sub : "")) + "</div>" : ""),
      num(x.prodotti),
      "<b>" + num(x.cambi) + "</b><div class='p sm'>" + num(x.rincari) + " ↑ · " + num(x.ribassi) + " ↓</div>",
      "<b class='" + (x.aumentoMedio > 0 ? "dn" : "") + "'>" + (x.rincari ? pc(x.aumentoMedio) : "—") + "</b>",
      "<b class='" + (x.aumentoTot > 0 ? "dn" : x.aumentoTot < 0 ? "up" : "") + "'>" + pc(x.aumentoTot) + "</b>",
      "<b class='" + (x.impatto > 0 ? "dn" : "up") + "'>" + eur(x.impatto) + "</b>",
      eur(x.spesa),
      sc.score == null ? "<span class='fl' title='Pochi acquisti per un punteggio'>—</span>" : "<b>" + sc.score + "</b><span class='p sm'> / 100</span> <span class='pill " + (BANDA_PILL[sc.banda] || "m") + "'>" + esc(sc.banda) + "</span>"] };
  });
  const head = GV_NOMI.map((n, i) => "<button type='button' class='ft-th" + (GV_ORD.i === i ? " on" : "") + "' data-gv-ord='" + i + "' title='Ordina per "
    + n.toLowerCase() + "'>" + n + (GV_ORD.i === i ? (GV_ORD.dir > 0 ? " ▲" : " ▼") : " <span style=\"opacity:.4\">⇅</span>") + "</button>");
  return "<div class='sd'><b>Per gruppo di acquisto</b>: i prodotti dello stesso gruppo più piccolo (tutti i pomodori insieme, non rosso o giallo). "
    + "<b>Variazioni</b> = quante volte il prezzo è cambiato (oltre l’1%) fra un acquisto e il successivo, sommate sui prodotti del gruppo. "
    + "<b>Aumento medio</b> = di quanto sale ogni rincaro; <b>aumento totale</b> = primo contro ultimo prezzo; entrambi pesati sulla spesa. "
    + "<b>Impatto</b> = aumento totale × spesa, mai più della spesa. <b>Score</b> 0-100 come per i fornitori (più basso = più rincari, più spesso): "
    + "soglie minime ridotte per i gruppi piccoli, è un’ipotesi da tarare. Sono contati tutti i prodotti acquistati nel periodo, anche quelli rimasti fermi.</div>"
    + tbl(head, righe, "tal al-gv-t")
    + (gv.length > GV_LIM ? "<div class='sd sm' style='margin-top:8px'><button type='button' data-gv-tutti style='font:inherit;font-size:13.5px;padding:4px 12px;"
      + "border:1px solid var(--acc);border-radius:5px;background:none;color:var(--acc);cursor:pointer'>"
      + (tutti ? "Mostra solo i primi " + num(GV_LIM) : "Mostra tutti i " + num(gv.length) + " gruppi") + "</button> "
      + (tutti ? "Si vedono tutti." : "Se ne vedono i primi " + num(GV_LIM) + " per impatto, su " + num(gv.length) + ".") + "</div>" : "")
    + "<h4 style='margin:18px 0 6px'>Per prodotto</h4>";
}
/* TABELLE LUNGHE di Alert. Con tutti i prodotti le righe sono migliaia: in pagina vanno le prime
   LUNGA_LIM nell'ordine scelto fra quelle che passano la ricerca, tutte con «Mostra tutti», e la
   ricerca sceglie sui dati (agganciaLunga, D-116). Misurato: con tutte le righe disegnate ogni riga
   pesava ~1,8 KB di HTML e il ridisegno di Alert si moltiplicava per dieci a ogni cambio di
   periodo. Ordine e «Mostra tutti» vivono qui, per sezione: cambiando periodo restano. */
const LUNGA_LIM = 150;
const LUNGA = { "al-var": { i: 8, dir: -1, tutti: false } };
function ordinaLunga(lista, col, st) {
  const [f, tipo] = col[st.i], d = st.dir;
  if (!f) return lista.slice();
  return lista.map((s, j) => ({ s, j, v: f(s) })).sort((a, b) => {
    const na = a.v == null || (tipo !== "txt" && !isFinite(a.v)), nb = b.v == null || (tipo !== "txt" && !isFinite(b.v));
    if (na !== nb) return na ? 1 : -1;
    const c = na ? 0 : tipo === "txt" ? String(a.v).localeCompare(String(b.v), "it") : a.v - b.v;
    return c * d || a.j - b.j;
  }).map(o => o.s);
}
/* «Mostra tutti»: quante righe ci sono e quante se ne vedono, sempre dette */
const testoTutti = (st, n, attivo) => st.tutti ? "Mostra solo i primi " + num(LUNGA_LIM)
  : "Mostra tutti i " + num(n) + (attivo ? " trovati" : " prodotti");
const bottoneTutti = (st, n, attivo) => n > LUNGA_LIM
  ? "<div class='sd sm' style='margin-top:8px'><button data-lunga-tutti style='font:inherit;font-size:13.5px;"
    + "padding:4px 12px;border:1px solid var(--acc);border-radius:5px;background:none;color:var(--acc);cursor:pointer'>"
    + testoTutti(st, n, attivo) + "</button> "
    + (st.tutti ? "Si vedono tutti i " + num(n) + (attivo ? " trovati" : "") + "."
      : "Se ne vedono i primi " + num(LUNGA_LIM) + " nell'ordine scelto, su " + num(n) + (attivo ? " trovati" : "") + ".")
    + "</div>" : "";
/* Dopo il render: ricerca, «Mostra tutti» e ordinamento, SUI DATI (11/10, D-116).
   L = { id, lista, col, riga, head, cls, meta }; `meta` da' per ogni voce i campi della ricerca
   (fq testo, fc/fs categoria e sottocategoria, fm/fg/fz macro, micro-categoria e zona, tot/ex le
   somme). Prima alla prima ricerca si disegnavano TUTTE le righe (fino a 2.000) e poi si
   nascondevano quelle che non passavano: la pagina restava con migliaia di righe da impaginare,
   misurato in Chrome 4 s a ogni lettera. Ora la ricerca sceglie fra i dati e nel tbody vanno le
   prime LUNGA_LIM che passano nell'ordine scelto, o tutte con «Mostra tutti». Conteggio, spesa e
   impatto della vista contano sempre TUTTE quelle che passano, e la ricerca unica legge `_conta`.
   Va chiamata DOPO agganciaFiltri(): `applicaFiltro` passa da `box._dati`. */
function agganciaLunga(L) {
  const sez = document.getElementById(L.id);
  const tab = sez && sez.querySelector("table." + L.cls);
  if (!tab || !tab.tHead || !tab.tBodies[0]) return;
  const st = LUNGA[L.id], tb = tab.tBodies[0];
  const box = sez.querySelector(".al-filtro"), piu = sez.querySelector("[data-lunga-piu]");
  let trovate = L.lista;
  const disegna = () => {
    const fs = AL_FILTRI[L.id] || { q: "", cat: "" };
    const parole = piegaCfr(fs.q).split(/\s+/).filter(Boolean);
    const cat = fs.cat || "";
    const c = cat.startsWith("c:") ? cat.slice(2) : cat.startsWith("s:") ? cat.slice(2).split("|")[0] : "";
    const s = cat.startsWith("s:") ? cat.slice(2).split("|")[1] : "";
    const liv = fs.liv || {}, livSc = LIVELLI.filter(l => liv[l[0]]);
    const attivo = !!(parole.length || c || livSc.length);
    let somT = 0, somE = 0;
    trovate = L.lista.filter(x => {
      const m = L.meta.get(x);
      const ok = parole.every(p => m.fq.indexOf(p) >= 0) && (!c || m.fc === c) && (!s || m.fs === s)
        && livSc.every(([k, a]) => m[a] === liv[k]);
      if (ok) { somT += m.tot; somE += m.ex; }
      return ok;
    });
    tb.innerHTML = righeTbl(L.head, (st.tutti ? trovate : trovate.slice(0, LUNGA_LIM)).map(L.riga));
    if (box) {
      const som = box.querySelector("[data-vista-som]");
      /* D-129: la somma di una scelta per categoria e' un totale di categoria */
      if (som) som.innerHTML = !(attivo && trovate.length) ? "" : (c || livSc.length) && !M2.VEDE_TOT ? "· spesa " + M2.TOT_MASCHERA
        : "· spesa <b>" + eur(somT) + "</b>"
        + (box.dataset.som ? " · " + esc(box.dataset.som) + " <b class='" + (somE > 0 ? "dn" : "up") + "'>"
          + (somE > 0 ? "+" : "") + eur(somE) + "</b>" : "");
      const n = box.querySelector("[data-filtro-n]");
      if (n) n.textContent = attivo ? trovate.length + " di " + L.lista.length : "";
      const vuoto = box.nextElementSibling;
      if (vuoto && vuoto.hasAttribute("data-filtro-vuoto")) vuoto.hidden = !(attivo && !trovate.length);
    }
    if (piu) piu.innerHTML = bottoneTutti(st, trovate.length, attivo);
  };
  if (box) { box._dati = disegna; box._conta = () => trovate.length; }
  if (piu) piu.onclick = e => {
    if (!e.target.closest || !e.target.closest("button[data-lunga-tutti]")) return;
    st.tutti = !st.tutti;
    disegna();
  };
  const ths = [...tab.tHead.rows[0].cells];
  const segna = () => ths.forEach((th, i) => {
    if (L.col[i][1] === "no") return;
    let sp = th.querySelector("[data-vo]");
    if (!sp) { sp = document.createElement("span"); sp.dataset.vo = i; th.appendChild(sp); }
    const on = st.i === i;
    sp.textContent = on ? (st.dir > 0 ? " ▲" : " ▼") : " ⇅";
    sp.style.cssText = "font-size:11px;" + (on ? "color:var(--acc)" : "opacity:.4");
  });
  ths.forEach((th, i) => {
    if (L.col[i][1] === "no") return;
    th.style.cursor = "pointer"; th.style.userSelect = "none"; th.title = "Ordina per questa colonna";
    th.onclick = () => {
      if (st.i === i) st.dir = -st.dir;
      else { st.i = i; st.dir = L.col[i][1] === "txt" ? 1 : -1; }
      L.lista = ordinaLunga(L.lista, L.col, st);
      disegna();
      segna();
    };
  });
  segna();
  disegna();
}
let _catRighe = null;
/* Categoria, sottocategoria e micro-categoria di una serie degli alert (descrizione in fattura +
   fornitore), dalle righe di acquisto: il payload degli alert porta al piu' la categoria. Una volta
   per sessione. */
function catDiRiga(desc, forn) {
  if (!_catRighe) {
    _catRighe = new Map();
    for (const r of M2.righeIn({ from: "0000-01-01", to: "9999-12-31" })) {
      const k = String(r.descrizione || r.prodotto || "").toUpperCase() + "|" + (r.fornitore || "");
      if (!_catRighe.has(k)) _catRighe.set(k, { macro: M2.macroDiCat(r.categoria), cat: r.categoria || "Non classificato",
        sub: r.sottocategoria || null, grp: r.gruppo || null, zona: M2.zonaRiga(r) });
    }
  }
  return _catRighe.get(String(desc || "").toUpperCase() + "|" + (forn || ""))
    || { macro: null, cat: null, sub: null, grp: null, zona: null };
}
/* Il testo cercabile di una riga: nome, fornitore, e anche categoria e sottocategoria (08/10,
   D-100: «in Alert bisogna sempre poter cercare per nome, categoria, fornitore»). `altro`: la
   referenza, la micro-categoria, cio' che la sezione sa in piu'. */
function attrFiltro(prodotto, fornitore, cat, sub, altro) {
  return "data-fq='" + escA(piegaCfr([prodotto, fornitore, cat, sub, altro].filter(Boolean).join(" "))) + "'"
    + " data-fc='" + escA(cat || "") + "' data-fs='" + escA(sub || "") + "'";
}
/* La tendina: categorie con le loro sottocategorie, nell'ordine di quante righe hanno. */
function opzioniCategorie(voci, scelta, tutte) {
  const cats = new Map();
  for (const x of voci) {
    if (!x.cat) continue;
    const c = cats.get(x.cat) || { n: 0, subs: new Map() };
    c.n++;
    if (x.sub) c.subs.set(x.sub, (c.subs.get(x.sub) || 0) + 1);
    cats.set(x.cat, c);
  }
  const opt = (val, lab) => "<option value='" + escA(val) + "'" + (val === scelta ? " selected" : "") + ">" + esc(lab) + "</option>";
  let h = opt("", tutte || "Tutte le categorie");
  for (const [c, x] of [...cats].sort((a, b) => b[1].n - a[1].n)) {
    const e = M2.emoCat ? M2.emoCat(c) : "";
    h += opt("c:" + c, (e ? e + " " : "") + c + " (" + x.n + ")");
    for (const [s, n] of [...x.subs].sort((a, b) => b[1] - a[1])) {
      const es = M2.emoSub ? M2.emoSub(s) : "";
      h += opt("s:" + c + "|" + s, "\u00a0\u00a0\u00a0\u21b3 " + (es ? es + " " : "") + s + " (" + n + ")");
    }
  }
  return h;
}
/* ================= VISTA PER LIVELLI (D-101, 08/10, richiesta del cliente) =================
 * «Poter selezionare la vista di tutte le categorie, macro e micro-categorie, in modo chiaro e ben
 * visibile.» Cinque tendine in fila — macro › categoria › sottocategoria › micro-categoria › zona —
 * ognuna fatta SOLO delle voci presenti sotto le scelte di sinistra, con quante righe ha. Cambiare un
 * livello azzera quelli a destra. Sopra, in chiaro, il percorso scelto e quante righe lo
 * compongono, con spesa e costo extra (o impatto) della vista. La ricerca per parola resta sotto, e
 * la ricerca unica in cima ad Alert ci scrive come nelle altre barre. Lo stato vive in AL_FILTRI:
 * cambiando periodo resta, e una voce che nel periodo nuovo non c'e' piu' torna «tutte». */
const LIVELLI = [["macro", "fm", "Macro"], ["cat", "fc", "Categoria"], ["sub", "fs", "Sottocategoria"],
  ["grp", "fg", "Micro-categoria"], ["zona", "fz", "Sottogruppo"]];
const VISTE = {};              // id sezione -> voci del render corrente: [{ macro, cat, sub, grp, zona }]
const emoLiv = (k, v) => k === "macro" ? M2.emoMacro(v) : k === "cat" ? M2.emoCat(v) : k === "sub" ? M2.emoSub(v)
  : k === "grp" ? M2.emoGrp(v) : "🔹";
/* sulla riga: macro, micro-categoria e zona (categoria e sottocategoria le scrive gia' attrFiltro) */
const attrVista = v => " data-fm='" + escA(v.macro || "") + "' data-fg='" + escA(v.grp || "") + "' data-fz='" + escA(v.zona || "") + "'";
function selectsVista(id) {
  const voci = VISTE[id] || [], st = AL_FILTRI[id], liv = st.liv;
  let h = "", sotto = voci;
  for (const [k, , lab] of LIVELLI) {
    const c = new Map();
    for (const v of sotto) if (v[k]) c.set(v[k], (c.get(v[k]) || 0) + 1);
    if (liv[k] && !c.has(liv[k])) delete liv[k];          // non c'e' piu' nel periodo: torna «tutte»
    const op = [...c].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), "it"));
    h += "<label style='display:flex;flex-direction:column;gap:2px;flex:1 1 150px;min-width:0;font-size:12.5px;"
      + "font-weight:600;color:var(--tx2);letter-spacing:.03em'>" + lab.toUpperCase()
      + "<select data-liv='" + k + "' aria-label='" + escA(lab) + "'" + (op.length ? "" : " disabled")
      + " style='font:inherit;font-size:14.5px;font-weight:400;padding:5px 6px;border-radius:6px;min-width:0;"
      + "border:1px solid " + (liv[k] ? "var(--acc)" : "var(--line)") + ";background:var(--panel);color:var(--tx)'>"
      + "<option value=''>" + (op.length ? "Tutte (" + num(sotto.length) + ")" : "—") + "</option>"
      + op.map(([v, n]) => { const e = emoLiv(k, v);
          return "<option value='" + escA(v) + "'" + (liv[k] === v ? " selected" : "") + ">"
            + esc((e ? e + " " : "") + v + " (" + n + ")") + "</option>"; }).join("")
      + "</select></label>";
    if (liv[k]) sotto = sotto.filter(v => v[k] === liv[k]);
  }
  return h;
}
function percorsoVista(st) {
  const scelte = LIVELLI.map(l => st.liv[l[0]] ? (emoLiv(l[0], st.liv[l[0]]) ? emoLiv(l[0], st.liv[l[0]]) + " " : "") + st.liv[l[0]] : null).filter(Boolean);
  return scelte.length ? scelte.map(esc).join(" › ") : "tutte le macro e le categorie";
}
/* `somma`: l'etichetta della seconda cifra della vista («costo extra», «impatto»), letta da data-ex */
function barraVista(id, voci, somma) {
  VISTE[id] = voci;
  const st = AL_FILTRI[id] || (AL_FILTRI[id] = { q: "", cat: "" });
  st.liv = st.liv || {};
  const sel = selectsVista(id);
  return "<div class='al-filtro al-vista' data-filtro='" + escA(id) + "' data-som='" + escA(somma || "") + "'"
    + " style='border:1px solid var(--acc);border-radius:8px;padding:10px 12px;margin:6px 0 12px;background:var(--panel2)'>"
    + "<div style='display:flex;gap:8px;flex-wrap:wrap;align-items:baseline;margin-bottom:8px'>"
    + "<b style='font-size:15px'>🔎 Vista:</b> <span data-vista-path style='font-size:15px;font-weight:600'>"
    + percorsoVista(st) + "</span><span class='p sm' data-filtro-n></span><span class='sm' data-vista-som></span>"
    + "<button type='button' data-vista-reset style='margin-left:auto;font:inherit;font-size:13.5px;padding:3px 10px;"
    + "border:1px solid var(--line);border-radius:5px;background:none;color:var(--tx2);cursor:pointer'>✕ Tutto</button></div>"
    + "<div data-vista-sel style='display:flex;gap:8px;flex-wrap:wrap'>" + sel + "</div>"
    + "<input type='text' data-filtro-q autocomplete='off' spellcheck='false' value='" + escA(st.q || "") + "'"
    + " placeholder='Cerca prodotto, categoria o fornitore\u2026' aria-label='Cerca prodotto, categoria o fornitore'"
    + " style='width:100%;box-sizing:border-box;margin-top:8px'></div>"
    + "<div class='sd' data-filtro-vuoto hidden>Nessun prodotto della sezione corrisponde alla vista scelta.</div>";
}
/* Le righe della sezione che passano: ogni parola nel nome o nel fornitore, e la categoria. Se il
   filtro e' attivo e una riga che passa sta in un riquadro chiuso («gli altri prodotti»), si apre. */
function applicaFiltro(box) {
  if (box._dati) return box._dati();         // tabella lunga: si filtra sui dati (agganciaLunga)
  const id = box.dataset.filtro, st = AL_FILTRI[id] || { q: "", cat: "" };
  const sez = box.closest(".sez") || box.parentElement;
  const parole = piegaCfr(st.q).split(/\s+/).filter(Boolean);
  const cat = st.cat || "";
  const c = cat.startsWith("c:") ? cat.slice(2) : cat.startsWith("s:") ? cat.slice(2).split("|")[0] : "";
  const s = cat.startsWith("s:") ? cat.slice(2).split("|")[1] : "";
  const liv = st.liv || {}, livSc = LIVELLI.filter(l => liv[l[0]]);
  const attivo = !!(parole.length || c || livSc.length);
  let tot = 0, vis = 0, somT = 0, somE = 0;
  /* righe oltre le prime (data-oltre, tabella del benchmark): nascoste solo senza ricerca */
  const tutte = attivo || sez.hasAttribute("data-tutti");
  sez.querySelectorAll("[data-fq]").forEach(el => {
    tot++;
    const ok = parole.every(p => el.dataset.fq.indexOf(p) >= 0) && (!c || el.dataset.fc === c) && (!s || el.dataset.fs === s)
      && livSc.every(([k, a]) => el.dataset[a] === liv[k]);
    el.hidden = !ok || (!tutte && el.hasAttribute("data-oltre"));
    if (ok) { vis++; somT += +el.dataset.tot || 0; somE += +el.dataset.ex || 0; }
  });
  const som = box.querySelector("[data-vista-som]");
  /* D-129: la somma di una scelta per categoria e' un totale di categoria */
  if (som) som.innerHTML = !(attivo && vis) ? "" : (c || livSc.length) && !M2.VEDE_TOT ? "· spesa " + M2.TOT_MASCHERA
    : "· spesa <b>" + eur(somT) + "</b>"
    + (box.dataset.som ? " · " + esc(box.dataset.som) + " <b class='" + (somE > 0 ? "dn" : "up") + "'>"
      + (somE > 0 ? "+" : "") + eur(somE) + "</b>" : "");
  if (attivo) sez.querySelectorAll("details.dt").forEach(d => { if (d.querySelector("[data-fq]:not([hidden])")) d.open = true; });
  const n = box.querySelector("[data-filtro-n]");
  if (n) n.textContent = attivo ? vis + " di " + tot : "";
  const vuoto = box.nextElementSibling;
  if (vuoto && vuoto.hasAttribute("data-filtro-vuoto")) vuoto.hidden = !(attivo && !vis);
}
/* `dove`: solo le barre dentro quel nodo (una sezione caricata all'apertura); di default tutte */
function agganciaFiltri(dove) {
  (dove || document).querySelectorAll(".al-filtro").forEach(box => {
    if (box.hasAttribute("data-bn")) return;          // il benchmark ha la sua barra (D-113)
    const id = box.dataset.filtro;
    const st = AL_FILTRI[id] || (AL_FILTRI[id] = { q: "", cat: "" });
    const q = box.querySelector("[data-filtro-q]"), sel = box.querySelector("[data-filtro-cat]");
    if (q) q.oninput = () => { st.q = q.value; applicaFiltro(box); };
    if (sel) sel.onchange = () => { st.cat = sel.value; applicaFiltro(box); };
    /* una categoria scelta che nel periodo nuovo non c'e' piu' torna «tutte» */
    if (sel && st.cat && sel.value !== st.cat) st.cat = "";
    const vs = box.querySelector("[data-vista-sel]");
    if (vs) {
      const path = box.querySelector("[data-vista-path]");
      const scegli = () => {
        vs.innerHTML = selectsVista(id);
        if (path) path.innerHTML = percorsoVista(st);
        vs.querySelectorAll("select[data-liv]").forEach(se => se.onchange = () => {
          /* si puo' scegliere un livello qualunque (anche solo la micro-categoria); cambiarne uno
             azzera quelli alla sua destra, che dipendono da lui */
          const i = LIVELLI.findIndex(l => l[0] === se.dataset.liv);
          for (const [k2] of LIVELLI.slice(i + 1)) delete st.liv[k2];
          st.liv[se.dataset.liv] = se.value;
          scegli();
          applicaFiltro(box);
        });
      };
      scegli();
      const az = box.querySelector("[data-vista-reset]");
      if (az) az.onclick = () => { st.liv = {}; scegli(); applicaFiltro(box); };
    }
    applicaFiltro(box);
  });
}

/* Tutti gli articoli che contengono OGNI parola cercata (nome, fornitore, categoria), senza
   accenti. Prima chi comincia con la prima parola, poi per spesa nel periodo. Con `cat` (stessa
   forma di AL_FILTRI) solo gli articoli di quella categoria o sottocategoria; con la sola
   categoria e nessuna parola, tutti i suoi articoli. */
function cercaConfronto(idx, q, cat) {
  const parole = piegaCfr(q).split(/\s+/).filter(Boolean);
  const c = cat && cat.startsWith("c:") ? cat.slice(2) : cat && cat.startsWith("s:") ? cat.slice(2).split("|")[0] : "";
  const s = cat && cat.startsWith("s:") ? cat.slice(2).split("|")[1] : "";
  if (!parole.length && !c) return [];
  const out = [];
  for (const x of idx.values()) {
    if (c && (x.categoria || "Non classificato") !== c) continue;
    if (s && x.sottocategoria !== s) continue;
    const t = x._t || (x._t = piegaCfr(x.prodotto + " " + x.fornitore + " " + (x.categoria || "") + " " + (x.sottocategoria || "")));
    if (parole.every(p => t.indexOf(p) >= 0)) out.push(x);
  }
  const p0 = parole[0] || "", inizia = x => p0 && piegaCfr(x.prodotto).indexOf(p0) === 0 ? 1 : 0;
  return out.sort((a, b) => (inizia(b) - inizia(a)) || (b.tot - a.tot));
}

/* Benchmark scritti a mano: chiave = prodotto + "|" + fornitore + "|" + unita, valore =
 * stringa dell'input (normalizzata in float al momento del calcolo).
 * Oggetto a livello di modulo per la stessa ragione di AL_ATT: sopravvive ai render.
 * Inizializzato con i dati del DB se boot.js ha già fatto la fetch. */
let AL_BASE = {}, AL_BASE_UM = {}, AL_BASE_NOTE = {};
/* Si leggono dalle variabili che boot.js riempie (e che src/sync.js riscrive quando un altro computer cambia un benchmark, D-224). */
function leggiBaseDaDb() {
  const o = {}, db = window.PREZZI_BASE_DB;
  if (db && typeof db === "object") Object.keys(db).forEach(k => { const n = db[k]; if (n > 0) o[k] = String(n).replace(".", ","); });
  AL_BASE = o;
  /* Unità e note salvate nel DB per ogni chiave: PREZZI_BASE_UM e PREZZI_BASE_NOTE. */
  AL_BASE_UM = (window.PREZZI_BASE_UM && typeof window.PREZZI_BASE_UM === "object") ? Object.assign({}, window.PREZZI_BASE_UM) : {};
  AL_BASE_NOTE = (window.PREZZI_BASE_NOTE && typeof window.PREZZI_BASE_NOTE === "object") ? Object.assign({}, window.PREZZI_BASE_NOTE) : {};
  riallineaFornitoriBase();
}

/* UN FORNITORE, UN NOME (D-087). Nel payload ogni fornitore ha ormai un nome solo
 * (src/fornitore.js), ma benchmark e promemoria salvati prima portano nella chiave
 * il nome com'era scritto su quella fattura («UNIVERSALAB SRLS» invece di «UNIVERSALAB S.R.L.S.»).
 * Si riportano al nome del payload, confrontando lettere e cifre: vale la chiave gia' giusta se
 * c'e', altrimenti quella vecchia. Il database non si tocca: al prossimo salvataggio la chiave
 * scritta sara' quella nuova. */
function riallineaFornitoriBase() {
  const chiaveF = s => String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase().replace(/[^A-Z0-9]/g, "");
  /* una normalizzazione per nome di fornitore, non due per fattura (D-116): le fatture sono migliaia,
     i fornitori poche centinaia. Vince il primo nome incontrato, come prima. */
  const nomi = new Map(), visti = new Set();
  for (const f of D.acquisti || []) {
    if (!f.fornitore || visti.has(f.fornitore)) continue;
    visti.add(f.fornitore);
    const k = chiaveF(f.fornitore);
    if (!nomi.has(k)) nomi.set(k, f.fornitore);
  }
  if (!nomi.size) return;
  const giusta = k => {
    const p = String(k).split("|");
    if (p.length < 3) return k;
    const c = nomi.get(chiaveF(p[p.length - 2]));
    if (!c || c === p[p.length - 2]) return k;
    p[p.length - 2] = c;
    return p.join("|");
  };
  for (const o of [AL_BASE, AL_BASE_UM, AL_BASE_NOTE]) {
    for (const k of Object.keys(o)) {
      const g = giusta(k);
      if (g === k) continue;
      if (!(g in o)) o[g] = o[k];
      delete o[k];
    }
  }
}
leggiBaseDaDb();

/* Esponi AL_BASE e la logica di salvataggio su window: views3.js (merceologia)
 * le usa per leggere/scrivere benchmark e note direttamente dalla tabella referenze. */
window._MEDUZA_BASE = {
  rileggi: leggiBaseDaDb,
  get:     function (k) { return AL_BASE[k] || ""; },
  /* Restituisce l'array di promemoria [{prezzo,unita,fornitore,data}, …] o [] */
  getNota: function (k) {
    const raw = AL_BASE_NOTE[k];
    if (!raw) return [];
    try {
      const p = JSON.parse(raw);
      /* migrazione da oggetto singolo a array */
      if (Array.isArray(p)) return p;
      if (p && typeof p === "object") return [p];
      return [];
    } catch { return []; }
  },
  /* Restituisce tutti i promemoria: { chiave: [{…}, …], … } */
  getTutteNote: function () {
    const out = {};
    const self = window._MEDUZA_BASE;
    Object.keys(AL_BASE_NOTE).forEach(function (k) {
      const arr = self.getNota(k);
      if (arr.length) out[k] = arr;
    });
    return out;
  },
  set: function (k, v) {
    if (v) { AL_BASE[k] = v; } else { delete AL_BASE[k]; }
  },
  /* Salvataggi: la memoria del browser si aggiorna SOLO con cio' che il server dice di aver
   * scritto (`scritto` nella risposta, D-067). Prima si aggiornava AL_BASE prima della
   * risposta: con un POST fallito lo schermo continuava a mostrare un valore mai salvato,
   * cioe' il falso salvataggio. E il promemoria non rispedisce piu' il prezzo: prima
   * riscriveva il benchmark con quello in memoria, anche se un altro dispositivo l'aveva
   * cambiato. Un salvataggio fallito lascia il valore di prima e lo dice (onDone(false)). */
  _posta: function (body, onDone) {
    fetch("/api/prezzi_base", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (r) {
      if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
      return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
    }).then(function (x) {
      if (x.ok && x.j.scritto) {
        const gP = window.PREZZI_BASE_DB || (window.PREZZI_BASE_DB = {}), gU = window.PREZZI_BASE_UM || (window.PREZZI_BASE_UM = {}), gN = window.PREZZI_BASE_NOTE || (window.PREZZI_BASE_NOTE = {});
        Object.keys(x.j.scritto).forEach(function (k) {
          const w = x.j.scritto[k];
          if (w.prezzo > 0) { AL_BASE[k] = String(w.prezzo).replace(".", ","); gP[k] = Number(w.prezzo); } else { delete AL_BASE[k]; delete gP[k]; }
          if (w.unita) { AL_BASE_UM[k] = w.unita; gU[k] = w.unita; } else { delete AL_BASE_UM[k]; delete gU[k]; }
          if (w.nota) { AL_BASE_NOTE[k] = w.nota; gN[k] = w.nota; } else { delete AL_BASE_NOTE[k]; delete gN[k]; }
        });
      }
      if (onDone) onDone(!!x.ok, x.j && x.j.errore);
    }).catch(function (e) { if (onDone) onDone(false, e && e.message); });
  },
  /* Salva benchmark: si manda SOLO il prezzo (la nota resta com'e' sul server). */
  salva: function (k, v, onDone) {
    /* senza permesso (D-072) non si prova nemmeno: il server risponderebbe 403 */
    if (!M.puo("prezzi_base")) { if (onDone) onDone(false, "il tuo livello non puo' modificare i benchmark"); return; }
    const n = v ? parseFloat(String(v).replace(",", ".")) : null;
    if (v && !(n > 0)) { if (onDone) onDone(false, "prezzo non valido"); return; }
    const parti = k.split("|");
    const um = parti.length >= 3 ? parti[parti.length - 1] : "";
    window._MEDUZA_BASE._posta({ prezzi: { [k]: n }, unita: um ? { [k]: um } : {} }, function (ok, err) {
      if (onDone) onDone(ok, err);
      /* resta dov'era: tendine aperte e scroll (30/10: dopo il benchmark tornava in cima, macro chiuse) */
      (window.MEDUZA_RENDER_TIENI || window.MEDUZA_RENDER)();
    });
  },
  /* Salva l'intero array di promemoria per la chiave k. null/[] cancella.
   * Si manda SOLO la nota: il benchmark non si tocca. */
  salvaNota: function (k, arr, onDone) {
    if (!M.puo("promemoria")) { if (onDone) onDone(false, "il tuo livello non puo' modificare i promemoria"); return; }
    const pulito = Array.isArray(arr) ? arr.filter(function(o){return o&&(o.prezzo||o.fornitore||o.data);}) : [];
    const raw = pulito.length ? JSON.stringify(pulito) : null;
    window._MEDUZA_BASE._posta({ note: { [k]: raw } }, onDone);
  },
  /* Aggiunge una voce all'array, poi salva. */
  aggiungiNota: function (k, obj, onDone) {
    const self = window._MEDUZA_BASE;
    const arr = self.getNota(k).slice();
    arr.push(obj);
    self.salvaNota(k, arr, onDone);
  },
  /* Rimuove la voce all'indice i dall'array, poi salva. */
  rimuoviNota: function (k, i, onDone) {
    const self = window._MEDUZA_BASE;
    const arr = self.getNota(k).slice();
    arr.splice(i, 1);
    self.salvaNota(k, arr.length ? arr : null, onDone);
  },
  /* Aggiorna la voce all'indice i. */
  aggiornaNota: function (k, i, obj, onDone) {
    const self = window._MEDUZA_BASE;
    const arr = self.getNota(k).slice();
    arr[i] = obj;
    self.salvaNota(k, arr, onDone);
  },
};
/* ================= BENCHMARK (D-113, 11/10, richiesta del cliente) =================
 * Walter: «la finestra dei benchmark deve essere univoca: sia quelli modificati/inseriti a mano che
 * quelli presi dal prezzo minore, suddivisi per categoria (e TUTTE le microcategorie) e barra di
 * ricerca che ricerca categoria, microcategorie TUTTE, prodotto, per fornitore». Ogni prodotto del
 * periodo (una serie: descrizione + fornitore + unita') col SUO benchmark: quello scritto a mano se
 * c'e', altrimenti il valore piu' basso fra i fornitori (D-098, `serieBench`). TUTTI, anche quelli
 * pagati sempre al benchmark: e' l'elenco dei benchmark, non dei soli rincari, e cosi' ogni
 * micro-categoria del periodo c'e'.
 *  - Divisi per CATEGORIA, in riquadri richiudibili (chiusi all'inizio: la testata dice gia'
 *    prodotti, spesa e differenze), e dentro per micro-categoria e zona, con la sottocategoria davanti.
 *  - Una BARRA: ogni parola cercata nel prodotto, nel fornitore e in tutti i livelli; sotto propone
 *    l'albero intero — tutte le micro-categorie, rientrate per livello — e i fornitori, da scegliere
 *    come chip (come i Preventivi, D-110): piu' categorie insieme = l'una o l'altra, una categoria e
 *    un fornitore = tutte e due.
 *  - Le righe si disegnano solo nelle categorie aperte, al piu' BN_LIM per micro-categoria finche'
 *    non si chiedono tutte: con «Tutto» sono migliaia (D-098), e un tetto per categoria avrebbe
 *    nascosto micro-categorie intere dietro la piu' grossa. Nelle righe non ci sono campi (il massimo
 *    a mano non c'e' piu'), quindi ogni cambio ridisegna l'elenco e la barra tiene il suo cursore.
 * Ricerca, scelte, ordine, categorie aperte e tappe vivono qui: cambiando periodo restano. */
const BN = { q: "", cats: [], aperto: false, ev: -1, i: 4, dir: -1,
  aperte: new Set(), tutte: new Set(), tappe: new Set() };
const BN_LIM = 50;           // righe per micro-categoria prima di «Mostra tutti»
const BN_APRI_RIGHE = 300;   // righe che una ricerca puo' far disegnare aprendo da sola le categorie (D-116)
const BN_SUG_MAX = 400;      // voci della lista sotto la barra: l'albero intero ci sta
/* RICERCHE CHE PARTONO QUANDO SI SMETTE DI SCRIVERE (D-116). Ogni lettera rifaceva la ricerca su tutte
   le sezioni: scrivendo «olio» si pagavano quattro ricerche, tre delle quali gia' vecchie. Solo per la
   digitazione vera (`isTrusted`): una ricerca scritta dal codice — la ricerca unica che riempie le
   barre, «Vedi in Alert prezzi», i check — parte subito, perche' chi la scrive legge subito l'esito. */
const ATTESA_RICERCA = 180;
const dopoLaDigitazione = fn => {
  let t = 0;
  return e => {
    clearTimeout(t);
    if (e && e.isTrusted) t = setTimeout(fn, ATTESA_RICERCA);
    else fn();
  };
};
let BN_D = null;             // il render corrente: righe, nodi, fornitori, categorie trovate
const BN_HEAD = ["Prodotto", "Fornitore", "Benchmark", "Massimo", "Ultimo", "Medio",
  "Forniture sopra il benchmark", "Spesa", "Costo extra"];
const bnPr = n => num(n) + (n === 1 ? " prodotto" : " prodotti");
const bnCatK = s => (s.macro || "") + "›" + (s.cat || "Non classificato");
/* la micro-categoria con la sua sottocategoria e la zona: «Molluschi cefalopodi › Polpo › Senegal» */
const bnGrpLab = s => [s.sub && s.sub !== "—" ? s.sub : null, s.grp, s.zona].filter(Boolean).join(" › ");
const posMacro = m => {
  const o = M.MACRO_ORDINE || [];        // include le macro create da Setup (D-215)
  const i = o.indexOf(m);
  return i < 0 ? 99 : i;
};
const bnParole = () => piegaCfr(BN.q).split(/\s+/).filter(Boolean);

/* Testo cercabile e nodi dell'albero di ogni riga. La chiave di un nodo porta tutto il percorso
   (lo stesso nome sotto due genitori resta distinto), come nei Preventivi. */
function bnPrepara(bench) {
  const nodi = new Map(), forn = new Map(), catN = new Map(), perK = new Map();
  for (const s of bench) {
    perK.set(s.k, s);
    catN.set(bnCatK(s), (catN.get(bnCatK(s)) || 0) + 1);
    s._q = piegaCfr([s.prodotto, s.nome, s.fornitore, s.macro, s.cat || "Non classificato", s.sub, s.grp, s.zona,
      s.auto && s.auto.nome, s.manuale ? "benchmark a mano" : ""].filter(Boolean).join(" "));
    s._nodi = new Set();
    const via = [];
    for (const [liv, , lab] of LIVELLI) {
      const v = liv === "cat" ? s.cat || "Non classificato" : s[liv];
      /* «—» e' il segnaposto della riga senza sottocategoria: non e' una categoria da scegliere */
      if (v == null || v === "" || v === "—") continue;
      via.push(v);
      const k = liv + "|" + via.join("›");
      s._nodi.add(k);
      const nd = nodi.get(k) || { k, liv, lab, nome: String(v), via: via.slice(0, -1), n: 0 };
      nd.n++;
      nodi.set(k, nd);
    }
    const kf = "forn|" + s.fornitore;
    s._nodi.add(kf);
    const f = forn.get(kf) || { k: kf, liv: "forn", lab: "Fornitore", nome: String(s.fornitore || ""), via: [], n: 0 };
    f.n++;
    forn.set(kf, f);
  }
  /* nell'ordine dell'albero: le macro come in Articoli, poi ogni genitore prima dei figli, A→Z */
  const albero = [...nodi.values()].sort((a, b) => {
    const pa = a.via.concat(a.nome), pb = b.via.concat(b.nome);
    const m = posMacro(pa[0]) - posMacro(pb[0]);
    if (m) return m;
    for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
      const c = pa[i].localeCompare(pb[i], "it");
      if (c) return c;
    }
    return pa.length - pb.length;
  });
  for (const nd of albero) nd._q = piegaCfr(nd.via.concat(nd.nome).join(" ") + " " + nd.lab);
  const fornL = [...forn.values()].sort((a, b) => a.nome.localeCompare(b.nome, "it"));
  for (const nd of fornL) nd._q = piegaCfr(nd.nome + " fornitore");
  const tutti = new Map(nodi);
  for (const f of fornL) tutti.set(f.k, f);
  return { righe: bench, nodi: tutti, albero, forn: fornL, catN, perK, gruppi: new Map(), vis: bench.length };
}
/* Le voci proposte sotto la barra: ogni parola nel nome, nel percorso o nel livello («micro» = tutte
   le micro-categorie, «fornitore» = tutti i fornitori). Senza parole, l'albero e poi i fornitori;
   con le parole, prima i nomi che cominciano con la prima. Gia' scelte fuori. */
function bnProposti() {
  if (!BN_D) return [];
  const parole = bnParole(), scelti = new Set(BN.cats);
  const passa = nd => !scelti.has(nd.k) && parole.every(p => nd._q.indexOf(p) >= 0);
  const tt = BN_D.albero.filter(passa).concat(BN_D.forn.filter(passa));
  if (!parole.length) return tt;
  const rango = nd => { const n = piegaCfr(nd.nome); return n.indexOf(parole[0]) === 0 ? 0 : n.indexOf(parole[0]) >= 0 ? 1 : 2; };
  return tt.map((nd, i) => [rango(nd), i, nd]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(z => z[2]);
}
function bnDipingiSug() {
  const box = document.getElementById("bn-sug"), q = document.getElementById("bn-q");
  if (!box) return;
  if (q) q.setAttribute("aria-expanded", BN.aperto ? "true" : "false");
  if (!BN.aperto) { box.hidden = true; box.innerHTML = ""; return; }
  const tt = bnProposti(), cerca = !!BN.q.trim();
  if (BN.ev >= Math.min(tt.length, BN_SUG_MAX)) BN.ev = -1;
  let h = "", primoF = true;
  tt.slice(0, BN_SUG_MAX).forEach((nd, i) => {
    if (nd.liv === "forn" && primoF) { primoF = false; h += "<div class='pv-sub bn-sug-t'>Fornitori</div>"; }
    const rientro = cerca || nd.liv === "forn" ? 0 : LIVELLI.findIndex(l => l[0] === nd.liv);
    const e = nd.liv === "forn" ? "" : emoLiv(nd.liv, nd.nome);
    h += "<div class='pv-nodo" + (i === BN.ev ? " on" : "") + "' role='option' data-bn-nodo='" + escA(nd.k) + "'"
      + (rientro > 0 ? " style='padding-left:" + (10 + 16 * rientro) + "px'" : "") + ">"
      + "<span>" + (e ? e + " " : "") + "<b>" + esc(nd.nome) + "</b>"
      + (cerca && nd.via.length ? " <span class='pv-sub' style='display:inline'>" + esc(nd.via.join(" › ")) + "</span>" : "") + "</span>"
      + "<span class='pv-sub' style='display:inline;white-space:nowrap'>" + esc(nd.lab) + " · " + num(nd.n) + "</span></div>";
  });
  box.hidden = false;
  box.innerHTML = (h || "<div class='pv-sub' style='padding:8px 10px'>Nessuna categoria e nessun fornitore con questo nome: "
      + "la ricerca vale sui prodotti, qui sotto.</div>")
    + (tt.length > BN_SUG_MAX ? "<div class='pv-sub' style='padding:6px 10px'>Altre " + num(tt.length - BN_SUG_MAX)
      + ": scrivi per restringere.</div>" : "");
  const on = box.querySelector(".pv-nodo.on");
  if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
}
/* Le scelte, come chip con la ✕. Una che nel periodo nuovo non ha prodotti resta, tratteggiata. */
function bnDipingiSel() {
  const box = document.getElementById("bn-sel");
  if (!box || !BN_D) return;
  box.innerHTML = BN.cats.map(k => {
    const nd = BN_D.nodi.get(k), liv = k.slice(0, k.indexOf("|")), resto = k.slice(k.indexOf("|") + 1);
    const via = liv === "forn" ? [resto] : resto.split("›");
    const nome = nd ? nd.nome : via[via.length - 1];
    const lab = liv === "forn" ? "Fornitore" : (LIVELLI.find(l => l[0] === liv) || ["", "", ""])[2];
    return "<span class='pv-chip" + (nd ? "" : " pv-chip-vuoto") + "' title='" + escA(via.join(" › ")) + "'>"
      + "<span class='pv-sub' style='display:inline'>" + esc(lab) + "</span> " + esc(nome)
      + " <span class='pv-sub' style='display:inline'>" + (nd ? "(" + num(nd.n) + ")" : "nessun prodotto nel periodo") + "</span>"
      + "<button type='button' class='pv-chip-x' data-bn-x='" + escA(k) + "' aria-label='Togli " + escA(nome) + "'>✕</button></span>";
  }).join("");
}
function bnScegli(k) {
  if (!k || BN.cats.indexOf(k) >= 0) return;
  BN.cats.push(k);
  BN.q = ""; BN.ev = -1;
  const q = document.getElementById("bn-q");
  if (q) q.value = "";
  bnDipingiSel(); bnDipingiSug(); bnDipingi();
}
/* Le tappe di prezzo di un prodotto contro il suo benchmark (09/10, nella sezione dei benchmark a
   mano; dall'11/10 per ogni prodotto, a richiesta): ogni tappa (prezzo pagato − benchmark) ×
   quantita', e i giorni sopra, sotto e pari. */
function bnTappe(s) {
  const base = s.base;
  const tappe = tappeConfronto(s).map(t => ({ p: t.p, dal: t.d, fino: t.fino, n: t.n, eu: t.tot - base * t.qty,
    gg: Math.max(1, Math.round((new Date(t.fino) - new Date(t.d)) / 864e5)), diff: t.p - base, scost: (t.p - base) / base * 100 }));
  const gg = f => tappe.filter(f).reduce((x, t) => x + t.gg, 0);
  const ggSopra = gg(t => t.diff > 0.005), ggSotto = gg(t => t.diff < -0.005), ggPari = gg(t => Math.abs(t.diff) <= 0.005);
  return "<div class='sd sm' style='margin:2px 0 6px'>Prezzi pagati nel periodo, tappa per tappa, contro il benchmark "
    + eur(base, 2) + "/" + esc(s.unita) + ". Sopra il benchmark: <b class='dn'>" + num(ggSopra) + " gg</b>"
    + " · sotto: <b class='up'>" + num(ggSotto) + " gg</b>" + (ggPari ? " · pari: <b>" + num(ggPari) + " gg</b>" : "") + "</div>"
    + tbl(["Dal", "Fino a", "Prezzo pagato", "vs Benchmark", "Differenza", "Giorni", "Forniture"], tappe.map(t => {
      const pari = Math.abs(t.diff) <= 0.005, cls = t.diff > 0 ? "dn" : "up";
      return { rowAttr: Math.abs(t.scost) < 0.5 ? "" : "style='background:" + (t.scost > 0 ? "rgba(220,53,53,0.13)" : "rgba(40,167,80,0.13)") + "'",
        c: ["<span class='p'>" + esc(dIT(t.dal)) + "</span>", "<span class='p'>" + esc(dIT(t.fino)) + "</span>",
          "<b>" + eur(t.p, 2) + "</b>",
          "<b class='" + cls + "'>" + (t.diff > 0 ? "+" : "") + num(t.diff, 2) + " €</b> <span class='p sm'><b class='" + cls + "'>"
            + (pari ? "0%" : (t.diff > 0 ? "+" : "") + num(t.scost, 1) + "%") + "</b></span>",
          eurSegno(t.eu), "<span class='p'>" + num(t.gg) + "</span>", "<span class='p'>" + num(t.n) + "</span>"] };
    }), "bn-tappe-t");
}
function bnRiga(s) {
  const a = s.auto, plur = (n, x, y) => num(n) + " " + (n === 1 ? x : y);
  /* D-131: la percentuale SOTTO l'euro, non accanto: la colonna resta stretta */
  const vsB = p => {
    const d = (p - s.base) / s.base * 100;
    return Math.abs(p - s.base) <= 0.005 ? "<div class='p sm bn-pct'>= benchmark</div>"
      : "<div class='p sm bn-pct'><b class='" + (d > 0 ? "dn" : "up") + "'>" + (d > 0 ? "+" : "") + num(d, 1) + "%</b></div>";
  };
  /* 📄 che apre la fattura di una riga (il prezzo massimo, il valore piu' basso) */
  const fattDi = (r, cosa) => r && r.sdi && M2.urlFattura ? " <a href='" + escA(M2.urlFattura(r.sdi, r.descrizione || r.prodotto)) + "'"
    + " target='_blank' rel='noopener noreferrer' data-bn-fatt title='" + escA("La fattura " + cosa + (r.num ? " (n. " + r.num + ")" : "")
      + " del " + dIT(r.data)) + "' style='text-decoration:none'>📄</a>" : "";
  /* con che cosa si confronta il valore piu' basso: la micro-categoria (e la zona), o lo stesso
     articolo da piu' fornitori */
  const conChi = !a ? ""
    : a.gruppo ? "<div class='p sm'>📍 " + esc(a.nome) + " · " + plur(a.nForn, "fornitore", "fornitori") + "</div>"
    : a.nForn > 1 ? "<div class='p sm'>stesso articolo da " + num(a.nForn) + " fornitori</div>" : "";
  /* da dove viene il valore piu' basso: chi l'ha fatturato e quando; quale articolo e contro quanti
     fornitori nel tooltip, per non allargare la colonna */
  /* D-131: sempre cliccabile. Il nome di chi l'ha fatturato apre la scheda di quell'articolo, 📄 la fattura */
  const fMin = a ? a.f : s.fornitore, rMin = a ? a.r : s.min.r;
  const daDove = (a && !s.propria ? "" : "il tuo minimo · ")
    + "<b data-bn-min='" + escA(s.k) + "' class='bn-nome' title='" + escA("Apri la scheda dell’articolo di " + fMin) + "'>" + esc(fMin) + "</b>"
    + " · " + esc(dIT(a ? a.d : s.min.d)) + fattDi(rMin, "del valore più basso");
  const tit = a ? " title='" + escA("Il prezzo più basso pagato nel periodo " + (a.gruppo ? "in «" + a.nome + "»" : "per questo articolo")
    + " fra " + plur(a.nForn, "fornitore", "fornitori") + (a.gruppo ? " e " + plur(a.nArt, "articolo", "articoli") : "")
    + ": " + a.desc + " di " + a.f + " il " + dIT(a.d)
    + (a.conv ? " (contato in " + a.conv.a + ": " + M2.convTxt(a.conv.kg, a.conv.a) + " per " + a.conv.da + ")" : "") + ".") + "'" : "";
  const cBench = "<b>" + eur(s.base, 2) + "</b>"
    + (s.manuale
      ? " <span class='pill bn-mano' title='Benchmark scritto a mano in Articoli'>a mano</span>"
        + "<div class='p sm bn-da'" + tit + ">valore più basso " + eur(s.minimo, 2) + " · " + daDove + "</div>"
      : "<div class='p sm bn-da'" + tit + ">valore più basso · " + daDove + "</div>");
  /* D-131: niente data, solo 📄 accanto al prezzo (la data e' nel tooltip) */
  const cMax = eur(s.alto.p, 2) + fattDi(s.alto.r, "del prezzo massimo") + vsB(s.alto.p);
  const tp = BN.tappe.has(s.k);
  const c = [
    "<b data-bn-apri='" + escA(s.k) + "' class='bn-nome' title='Apri la scheda dell’articolo'>" + esc(s.prodotto) + "</b>"
      + " <span class='p'>" + esc(s.unita) + "</span>" + M2.pesoNota(s.righe) + conChi
      + "<div><button type='button' class='bn-link' data-bn-tappe='" + escA(s.k) + "' aria-expanded='" + tp + "'>"
      + (tp ? "▾ chiudi le tappe" : "▸ tappe di prezzo") + "</button></div>",
    "<span class='p'>" + esc(s.fornitore) + "</span>",
    cBench, cMax,
    eur(s.ult.p, 2) + vsB(s.ult.p) + "<div class='p sm'>" + esc(dIT(s.ult.d)) + "</div>",
    eur(s.medio, 2) + vsB(s.medio),
    num(s.sopra) + " su " + num(s.n),
    eur(s.tot),
    "<b class='" + (s.extra > 0.005 ? "dn" : "up") + "'>" + (s.extra > 0.005 ? "+" : "") + eur(s.extra) + "</b>"
      + (s.meno < -0.005 ? "<div class='p sm bn-ex'>in più " + eurSegno(s.piu) + " · in meno " + eurSegno(s.meno) + "</div>" : "")];
  const attr = attrFiltro(s.prodotto, s.fornitore, s.cat || "Non classificato", s.sub,
    [s.nome, s.grp, s.zona, a && a.nome].filter(Boolean).join(" ")) + attrVista(s)
    + " data-tot='" + s.tot + "' data-ex='" + s.extra + "'";
  return "<tr" + (s.manuale ? " class='bn-man'" : "") + " " + attr + ">"
    + c.map((x, i) => "<td data-lab=\"" + esc(BN_HEAD[i]) + "\">" + x + "</td>").join("") + "</tr>"
    + (tp ? "<tr class='bn-tappe'><td colspan='" + BN_HEAD.length + "' data-lab=''>" + bnTappe(s) + "</td></tr>" : "");
}
/* Il contenuto di una categoria aperta: le sue micro-categorie (per spesa), e dentro i prodotti
   nell'ordine scelto, al piu' BN_LIM per micro-categoria finche' non si chiedono tutti. */
/* Righe disegnate al piu' per categoria aperta (D-116): ogni micro-categoria resta sempre in elenco con
   prodotti, spesa e saldo, ma oltre questo numero le sue righe arrivano col tasto. Prima una categoria
   con trenta micro-categorie disegnava fino a 1.500 righe in un colpo: misurato in Chrome un secondo
   di blocco ad aprirla. Le micro-categorie vanno per spesa, quindi a schermo c'e' prima cio' che pesa. */
const BN_CAT_RIGHE = 200;
/* «Mostra tutti» di una micro-categoria oltre il tetto di righe */
const bnPiu = (qui, m, kt, n) => qui.length < m.righe.length ? "<tr class='bn-piu'><td colspan='" + n + "' data-lab=''><button type='button' class='bn-btn'"
  + " data-bn-tutte='" + escA(kt) + "'>" + (qui.length ? "Mostra tutti i " : "Mostra i ") + num(m.righe.length) + " prodotti</button>"
  + " <span class='p sm'>" + (qui.length ? "se ne vedono " + num(qui.length) + " nell'ordine scelto"
    : "la categoria è lunga: per non bloccare la pagina queste righe arrivano col tasto") + "; la ricerca li trova tutti</span></td></tr>" : "";
function bnCorpoCat(g) {
  /* D-132, «non è chiara l'organizzazione dei prodotti»: due livelli dentro la categoria, ognuno
     dichiarato. Prima la SOTTOCATEGORIA (riga piena, col suo nome e i suoi numeri), sotto le sue
     MICRO-CATEGORIE (rientrate, con la zona), poi i prodotti. Prima era una riga sola
     «sottocategoria › micro-categoria › zona» per combinazione, che si leggeva come un prodotto. */
  const st = { i: BN.i, dir: BN.dir }, subs = new Map(), n = BN_HEAD.length;
  for (const s of g.righe) {
    const sk = s.sub && s.sub !== "—" ? s.sub : "";
    let su = subs.get(sk);
    if (!su) subs.set(sk, su = { lab: sk, mm: new Map(), n: 0, tot: 0, piu: 0, meno: 0 });
    const k = bnGrpLab(s);
    let m = su.mm.get(k);
    if (!m) su.mm.set(k, m = { lab: k, mic: [s.grp, s.zona].filter(Boolean).join(" › "), grp: s.grp, righe: [], tot: 0, piu: 0, meno: 0 });
    m.righe.push(s); m.tot += s.tot; m.piu += s.piu; m.meno += s.meno;
    su.n++; su.tot += s.tot; su.piu += s.piu; su.meno += s.meno;
  }
  let h = "", resto = BN_CAT_RIGHE;
  for (const su of [...subs.values()].sort((a, b) => b.tot - a.tot)) {
    const es = su.lab && M2.emoSub ? M2.emoSub(su.lab) : "";
    h += "<tr class='bn-sub'><td colspan='" + n + "' data-lab=''>" + (es ? es + " " : "") + "<b>" + esc(su.lab || "Senza sottocategoria") + "</b>"
      + "<span class='bn-liv'>sottocategoria</span> <span class='p sm'>· " + bnPr(su.n) + " · "
      + M2.totCat("spesa " + eur(su.tot) + " · saldo " + eurSegno(su.piu + su.meno)) + "</span></td></tr>";
    for (const m of [...su.mm.values()].sort((a, b) => b.tot - a.tot)) {
      const kt = g.k + " | " + m.lab;
      const lim = BN.tutte.has(kt) ? Infinity : Math.min(BN_LIM, Math.max(0, resto));
      const qui = lim ? ordinaLunga(m.righe, BENCH_COL, st).slice(0, lim) : [];
      resto -= qui.length;
      const eg = m.grp && M2.emoGrp ? M2.emoGrp(m.grp) : "";
      /* una sottocategoria senza micro-categorie: la riga «Senza micro-categoria» non direbbe niente */
      const solo = !m.mic && su.mm.size === 1;
      h += solo ? qui.map(bnRiga).join("") + bnPiu(qui, m, kt, n) : "<tr class='bn-grp'><td colspan='" + n + "' data-lab=''>" + (eg || "📍") + " <b>" + esc(m.mic || "Senza micro-categoria") + "</b>"
        + "<span class='bn-liv'>micro-categoria</span> <span class='p sm'>· " + bnPr(m.righe.length) + " · "
        + M2.totCat("spesa " + eur(m.tot) + " · saldo " + eurSegno(m.piu + m.meno)) + "</span></td></tr>"
        + qui.map(bnRiga).join("") + bnPiu(qui, m, kt, n);
    }
  }
  const th = BN_HEAD.map((t, i) => "<th data-lab=\"" + esc(t) + "\" data-bn-ord='" + i + "' title='Ordina per questa colonna'"
    + " style='cursor:pointer;user-select:none'>" + esc(t) + "<span style='font-size:11px;"
    + (BN.i === i ? "color:var(--acc)'>" + (BN.dir > 0 ? " ▲" : " ▼") : "opacity:.4'> ⇅") + "</span></th>").join("");
  return "<div class='tw'><table class='rsp tal bn-t'><thead><tr>" + th + "</tr></thead><tbody>" + h + "</tbody></table></div>";
}
function bnCategoria(g, attivo) {
  const open = attivo || BN.aperte.has(g.k), tot = BN_D.catN.get(g.k) || g.righe.length;
  const e = M2.emoCat ? M2.emoCat(g.cat) : "";
  return "<details class='bn-cat' data-bn-cat='" + escA(g.k) + "'" + (open ? " open" : "") + "><summary>"
    + "<span class='bn-cat-t'>" + (e ? e + " " : "") + "<b>" + esc(g.cat) + "</b>"
    + (g.macro ? "<span class='bn-liv'>" + esc(g.macro) + "</span>" : "") + "</span>"
    + "<span class='bn-cat-m'>" + (g.righe.length < tot ? num(g.righe.length) + " di " + bnPr(tot) : bnPr(tot))
    + (g.man ? " · " + num(g.man) + " a mano" : "") + " · " + M2.totCat("spesa " + eur(g.tot)
    + " · in più " + eurSegno(g.piu) + " · in meno " + eurSegno(g.meno) + " · saldo " + eurSegno(g.piu + g.meno)) + "</span>"
    + "</summary><div class='bn-cat-b'>" + (open ? bnCorpoCat(g) : "") + "</div></details>";
}
/* Le righe che passano (ogni parola, e le scelte: una categoria O l'altra, E il fornitore), divise
   per categoria; il riepilogo in piu' / in meno segue la ricerca. */
function bnDipingi() {
  const sez = document.getElementById("al-bench"), corpo = document.getElementById("bn-corpo");
  if (!sez || !corpo || !BN_D) return;
  const parole = bnParole(), attivo = !!(parole.length || BN.cats.length);
  const cat = BN.cats.filter(k => k.indexOf("forn|") !== 0), fo = BN.cats.filter(k => k.indexOf("forn|") === 0);
  const vis = BN_D.righe.filter(s => (!cat.length || cat.some(k => s._nodi.has(k)))
    && (!fo.length || fo.some(k => s._nodi.has(k))) && parole.every(p => s._q.indexOf(p) >= 0));
  BN_D.vis = vis.length;
  let piu = 0, meno = 0, spesa = 0;
  const G = new Map();
  for (const s of vis) {
    piu += s.piu; meno += s.meno; spesa += s.tot;
    const k = bnCatK(s);
    let g = G.get(k);
    if (!g) G.set(k, g = { k, macro: s.macro, cat: s.cat || "Non classificato", righe: [], tot: 0, piu: 0, meno: 0, man: 0 });
    g.righe.push(s); g.tot += s.tot; g.piu += s.piu; g.meno += s.meno;
    if (s.manuale) g.man++;
  }
  BN_D.gruppi = G;
  const dt = sez.querySelector("[data-diff-tot]");
  /* D-129: con una categoria o micro-categoria scelta il riepilogo e' un totale di categoria */
  if (dt) dt.innerHTML = cat.length && !M2.VEDE_TOT ? "Totali della categoria scelta: " + M2.TOT_MASCHERA
    : testoDiffBase(piu, meno, spesa, attivo ? vis.length : null);
  const n = sez.querySelector(".bn-barra [data-filtro-n]");
  if (n) n.textContent = attivo ? num(vis.length) + " di " + num(BN_D.righe.length) : "";
  const rs = sez.querySelector("[data-bn-reset]");
  if (rs) rs.hidden = !attivo;
  const gs = [...G.values()].sort((a, b) => posMacro(a.macro) - posMacro(b.macro) || b.tot - a.tot);
  /* Con la ricerca si aprono da sole le categorie che trovano qualcosa, nell'ordine, finche' le righe
     da disegnare restano poche (BN_APRI_RIGHE, D-116); la prima sempre. Una ricerca larghissima («a»)
     apriva tutte le categorie: migliaia di righe in pagina, misurato in Chrome 4 s di blocco a ogni
     lettera. Le altre restano chiuse col loro «N di M prodotti», contate nel totale: un clic e si aprono. */
  const apri = new Set();
  if (attivo) {
    let righe = 0;
    for (const g of gs) {
      const stima = Math.min(BN_CAT_RIGHE, g.righe.length);
      if (apri.size && righe + stima > BN_APRI_RIGHE) break;
      apri.add(g.k); righe += stima;
    }
  }
  /* restano aperte anche quelle che chi legge aveva aperto: l'avviso conta solo le chiuse */
  const aperte = gs.filter(g => apri.has(g.k) || BN.aperte.has(g.k)).length;
  const chiuse = attivo ? gs.length - aperte : 0;
  corpo.innerHTML = gs.length ? (chiuse ? "<div class='sd sm' data-bn-chiuse>Trovati in " + num(gs.length) + " categorie: "
      + num(aperte) + (aperte === 1 ? " aperta, " : " aperte, ")
      + (chiuse === 1 ? "l'altra si apre" : "le altre " + num(chiuse) + " si aprono")
      + " con un clic (i prodotti sono già contati sopra).</div>" : "")
      + gs.map(g => bnCategoria(g, apri.has(g.k))).join("")
    : "<div class='sd' data-filtro-vuoto>" + (attivo ? "Nessun prodotto corrisponde alla ricerca." : "Nessun acquisto di merce nel periodo scelto.") + "</div>";
  /* l'apertura disegnata qui non e' una scelta di chi legge: il toggle che ne segue si ignora */
  corpo.querySelectorAll("details.bn-cat").forEach(d => { d._reso = d.open; });
}
function bnRidisegnaCat(el) {
  const d = el.closest("details.bn-cat"), b = d && d.querySelector(".bn-cat-b");
  const g = d && BN_D.gruppi.get(d.dataset.bnCat);
  if (b && g) b.innerHTML = bnCorpoCat(g);
}
function bnSezione(bench, orfani, labFin) {
  BN_D = bnPrepara(bench);
  /* il campo ridisegnato non ha il fuoco: la lista sotto riparte chiusa */
  BN.aperto = false; BN.ev = -1;
  if (!bench.length && !orfani.length) return "";
  const nMan = bench.filter(s => s.manuale).length;
  let piu = 0, meno = 0;
  for (const s of bench) { piu += s.piu; meno += s.meno; }
  return sezApre("Benchmark — " + esc(labFin),
      bnPr(bench.length) + (nMan ? " · " + num(nMan) + " a mano" : "")
      + (bench.length ? " · " + eurSegno(piu) + " / " + eurSegno(meno) : "")
      + (orfani.length ? " · " + num(orfani.length) + " a mano senza acquisti" : ""), "al-bench")
    + "<div class='sd'>Ogni prodotto comprato nel periodo col suo <b>benchmark</b>: quello <b>scritto a mano</b> in "
    + "<b>Articoli</b> (colonna <i>Benchmark €</i> o scheda dell'articolo), se c'è; altrimenti il <b>valore più basso</b> "
    + "pagato negli <b>ultimi 12 mesi</b> (fino alla fine del periodo scelto, qualunque sia la sua durata) per lo stesso "
    + "prodotto, fra tutti i fornitori che lo vendono. Per il cibo a peso o a volume (KG, LT) "
    + "lo stesso prodotto è la <b>micro-categoria</b>, e il sottogruppo dove c'è: tutti i polpi del Senegal, tutti i prosciutti crudi, "
    + "le patate fritte da una parte e le crocchè dall'altra. "
    + "Per bevande, materiali e prodotti a pezzo o a cartone è lo <b>stesso articolo</b>: un bicchiere da 200 cc e uno da "
    + "400 cc non sono lo stesso prodotto. Sempre nella stessa unità. Accanto a un benchmark a mano resta scritto il valore "
    + "più basso; sotto il valore più basso c'è chi l'ha fatturato e quando (una sola consegna sotto prezzo lo sposta). "
    + "<b>Massimo</b> = il prezzo più alto pagato nel periodo, con la sua fattura. <b>Costo extra</b> = (prezzo pagato − "
    + "benchmark) × quantità, fattura per fattura: <b>in più</b> somma quelle sopra il benchmark, <b>in meno</b> quelle sotto, "
    + "il saldo è quanto hai speso in più rispetto a pagarlo sempre al benchmark. Divisi per <b>categoria</b> e, dentro, per "
    + "<b>micro-categoria</b> e sottogruppo: apri una categoria per vederne i prodotti; «▸ tappe di prezzo» mostra i prezzi pagati, "
    + "tappa per tappa.</div>"
    + "<div data-diff-tot class='bn-tot'></div>"
    + "<div class='al-filtro bn-barra' data-bn data-filtro='al-bench'><div class='pv-cat'>"
    + "<input type='text' id='bn-q' data-filtro-q role='combobox' aria-autocomplete='list' aria-expanded='false'"
    + " aria-controls='bn-sug' autocomplete='off' spellcheck='false' value='" + escA(BN.q) + "'"
    + " placeholder='Cerca categoria, micro-categoria, prodotto o fornitore…'"
    + " aria-label='Cerca categoria, micro-categoria, prodotto o fornitore'>"
    + "<div id='bn-sug' class='pv-cat-sug' role='listbox' hidden></div></div>"
    + "<span class='p sm' data-filtro-n></span>"
    + "<button type='button' class='bn-btn' data-bn-reset hidden>✕ Tutto</button></div>"
    + "<div id='bn-sel' class='pv-chips'></div>"
    + "<div class='sd sm' style='margin:0 0 6px'>Nella barra, sotto, ci sono tutte le categorie e micro-categorie del "
    + "periodo e i fornitori: scegline una o più. Clic sul nome di una colonna per ordinare i prodotti, di nuovo per "
    + "invertire; clic sul nome di un prodotto per aprirne la scheda.</div>"
    + "<div id='bn-corpo'></div>"
    + (orfani.length
      ? "<div class='sd sm' style='margin-top:14px'>Benchmark scritti a mano <b>senza acquisti nel periodo scelto</b> "
        + "(o in un'altra unità di misura): " + orfani.map(b => {
          const pz = b.k.split("|");
          return "<b>" + esc(pz.slice(0, -2).join("|")) + "</b> · " + esc(pz[pz.length - 2]) + " · "
            + eur(b.v, 2) + "/" + esc(pz[pz.length - 1]);
        }).join("; ") + ". Allarga il periodo in alto per vederli.</div>" : "")
    + (bench.senzaUm
      ? "<div class='sd sm' style='margin-top:8px'>" + num(bench.senzaUm) + " righe senza unità di misura sono "
        + "escluse: senza unità il benchmark può essere un prezzo al pezzo messo contro dei chili. L'unità si "
        + "assegna in Articoli › Non classificato › Unità di misura mancante.</div>" : "")
    + SEZ_CHIUDE;
}

/* ELENCO ACQUISTI (28/10, richiesta del cliente): tutti i prodotti comprati nel periodo, aggregati fino al GRUPPO (lo
   stesso confronto del benchmark: micro-categoria e zona, o lo stesso articolo), senza scendere ai prodotti del sottogruppo.
   Per ognuno quantita' totale, prezzo piu' basso, piu' alto, medio e spesa. Si filtra per quantita' e per spesa minime, si
   ordina, si contrassegnano gli articoli da portare alla trattativa (restano nel browser). Con piu' fornitori, il «▸» apre
   il sottogruppo: gli stessi numeri per fornitore.
   D-264 (Walter, 17/11): scelta di una o piu' MACRO (nessuna = tutte), ordine per spesa decrescente O CRESCENTE, colonna «% del totale» (sul totale delle macro scelte),
   «% cumulata» e «Mostra i prodotti che fanno il N% degli acquisti» (il taglio alla Pareto: 70% = i prodotti piu' pesanti finche' la somma arriva al 70%, su tutto o sulle
   macro scelte). Quota minima in %. Scarica CSV. Dichiara cio' che resta fuori dall'elenco (righe senza prezzo unitario: resi, omaggi, righe escluse). */
const EA = { ord: "spesa", q: "", minQ: "", minE: "", minP: "", taglio: "", macro: new Set(), solo: false, aperti: new Set() };
const EA_FLAG = "mm_elenco_flag";
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.alert = () => {
  AL_CERCA = ""; BN.q = ""; BN.ev = -1; EA.q = ""; AL_FILTRI_AZZERA();
};
/* i contrassegni stanno in memoria come {chiave: nome}: col nome si mostra anche un prodotto senza acquisti nel periodo scelto (prima era
   un contrassegno «fantasma»: contato in testata, ma senza riga e senza spunta). Il vecchio formato (solo chiavi) si legge ancora. */
/* LA CAUSA DELLE SPUNTE CHE NON USCIVANO (Walter, 05/11): la chiave di un prodotto contiene il carattere NUL (\u0000) e, scritta in un attributo HTML
   (data-ea-flag), il browser la cambia nel carattere sostitutivo U+FFFD. Il clic salvava la chiave alterata: il conteggio saliva ma nessuna riga combaciava, quindi nessuna spunta.
   Le chiavi si rimettono in forma qui, in lettura (anche quelle gia' salvate male) e dall'attributo. */
const eaChiave = k => String(k).replace(/\uFFFD/g, "\u0000");
const eaFlagMappa = () => {
  try {
    const v = JSON.parse(localStorage.getItem(EA_FLAG) || "{}"), o = {};
    if (Array.isArray(v)) { for (const k of v) o[eaChiave(k)] = eaChiave(k).split("\u0000").slice(1).filter(Boolean).join(" › ") || "Prodotto"; return o; }
    if (v && typeof v === "object") for (const k of Object.keys(v)) o[eaChiave(k)] = v[k];
    return o;
  } catch (e) { return {}; }
};
const eaFlag = () => new Set(Object.keys(eaFlagMappa()));
const eaSalva = o => { try { localStorage.setItem(EA_FLAG, JSON.stringify(o)); } catch (e) { /* senza memoria resta per la sessione */ } };
function eaDati() {
  const G = new Map();
  for (const r of M2.righeIn(M2.range(0))) {
    const p = M2.prezzoRiga(r);
    if (p == null) continue;
    /* D-266: il raggruppamento è quello del benchmark (gruppo e sottogruppo per il cibo a peso, stesso articolo per il resto). Le macro che il benchmark non confronta
       (servizi, utenze, forniture generali) NON si escludono più: «tutte le macro» le comprende, e le quote sul totale devono tornare. Per loro vale lo stesso articolo. */
    const um0 = M2.umNorm(r.unita);
    const k = M2.benchChiave(r) || ("S\u0000" + String(r.descrizione || r.prodotto || "").toUpperCase().replace(/\s+/g, " ").trim() + "\u0000" + um0);
    let g = G.get(k);
    if (!g) {
      const pz = k.split("\u0000"), gr = pz[0] === "G";
      G.set(k, g = { k, nome: gr ? [pz[2], pz[3]].filter(Boolean).join(" › ") : (r.descrizione || r.prodotto || pz[1]),
        unita: pz[pz.length - 1], cat: r.categoria || "", macro: M2.macroDiCat(r.categoria), qty: 0, tot: 0, min: p, max: p, F: new Map() });
    }
    const agg = o => { o.qty += r.qty; o.tot += r.totale; if (p < o.min) o.min = p; if (p > o.max) o.max = p; };
    agg(g);
    let f = g.F.get(r.fornitore);
    if (!f) g.F.set(r.fornitore, f = { nome: r.fornitore, qty: 0, tot: 0, min: p, max: p });
    agg(f);
  }
  return [...G.values()];
}
const eaNum = v => parseFloat(String(v == null ? "" : v).replace(",", ".")) || 0;
/* le righe del periodo che NON entrano nell'elenco: senza un prezzo unitario (resi, omaggi, righe o fatture escluse dai prezzi). Si dice quanto valgono, non si nascondono. */
function eaFuoriElenco() {
  let tot = 0, n = 0;
  for (const r of M2.righeIn(M2.range(0))) if (M2.prezzoRiga(r) == null) { tot += r.totale; n++; }
  return { tot, n };
}
/* STAMPA (PDF dal dialogo di stampa del browser): tutte le colonne dell'elenco, in ordine, con il filtro attivo nell'intestazione. */
function eaStampa(L, base, cumDi, conCum) {
  const n2 = v => (v == null || !isFinite(v) ? "" : (Math.round(v * 100) / 100).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const R = M2.range(0);
  const win = window.open("", "_blank", "width=1000,height=800");
  if (!win) { alert("Abilita i popup per stampare l'elenco."); return; }
  const macro = EA.macro.size ? [...EA.macro].map(m => M2.nomeVoce("macro", m)).join(", ") : "tutte le macro";
  const tot = L.reduce((a, g) => a + g.tot, 0);
  const righe = L.map(g => "<tr><td>" + esc(g.nome) + "</td><td>" + esc(M2.nomeVoce("macro", g.macro)) + "</td><td>" + esc(g.cat) + "</td><td>" + esc([...g.F.keys()].join(", "))
    + "</td><td>" + esc(g.unita) + "</td><td class='n'>" + n2(g.qty) + "</td><td class='n'>" + n2(g.min) + "</td><td class='n'>" + n2(g.max) + "</td><td class='n'>" + n2(g.qty ? g.tot / g.qty : null)
    + "</td><td class='n'><b>" + n2(g.tot) + "</b></td><td class='n'>" + n2(base > 0 ? g.tot / base * 100 : null) + "</td>"
    + (conCum ? "<td class='n'>" + (cumDi.has(g.k) ? n2(cumDi.get(g.k)) : "") + "</td>" : "") + "</tr>").join("");
  win.document.write("<!DOCTYPE html><html lang='it'><head><meta charset='utf-8'><title>Elenco acquisti per gruppo</title><style>"
    + "@page{size:A4 landscape;margin:10mm}body{font-family:Arial,Helvetica,sans-serif;font-size:10px;color:#000;margin:0}"
    + "h1{font-size:15px;margin:0 0 2px}.s{font-size:10.5px;color:#333;margin:0 0 8px}"
    + "table{width:100%;border-collapse:collapse}th,td{border:1px solid #666;padding:3px 5px;vertical-align:top}"
    + "th{background:#eee;text-align:left;font-size:9.5px}thead{display:table-header-group}tr{page-break-inside:avoid}.n{text-align:right;white-space:nowrap}"
    + "</style></head><body><h1>Elenco acquisti per gruppo</h1>"
    + "<div class='s'>Periodo " + esc(String(R.from || "").split("-").reverse().join("/")) + " – " + esc(String(R.to || "").split("-").reverse().join("/")) + " · " + esc(macro) + " · " + L.length + " prodotti · spesa " + n2(tot) + " €</div>"
    + "<table><thead><tr><th>Prodotto</th><th>Macro</th><th>Categoria</th><th>Fornitori</th><th>Unità</th><th>Quantità</th><th>Più basso €</th><th>Più alto €</th><th>Medio €</th><th>Spesa €</th><th>% del totale</th>"
    + (conCum ? "<th>% cumulata</th>" : "") + "</tr></thead><tbody>" + righe + "</tbody></table></body></html>");
  win.document.close(); win.focus();
  setTimeout(function () { win.print(); }, 400);
}
function eaDipingi() {
  const box = document.getElementById("ea-corpo");
  if (!box) return;
  const fl = eaFlag(), q = EA.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const minQ = eaNum(EA.minQ), minE = eaNum(EA.minE), minP = eaNum(EA.minP), taglio = Math.min(100, eaNum(EA.taglio));
  const tutti = eaDati(), inPeriodo = new Set(tutti.map(g => g.k));
  /* le macro che nel periodo hanno acquisti, nell'ordine dell'app; una macro scelta che nel periodo nuovo non c'e' piu' si toglie dalla scelta */
  const perMacro = new Map();
  for (const g of tutti) perMacro.set(g.macro, (perMacro.get(g.macro) || 0) + g.tot);
  for (const m of [...EA.macro]) if (!perMacro.has(m)) EA.macro.delete(m);
  const ordMacro = (M2.MACRO_ORDINE || []).filter(m => perMacro.has(m)).concat([...perMacro.keys()].filter(m => (M2.MACRO_ORDINE || []).indexOf(m) < 0));
  const inMacro = g => !EA.macro.size || EA.macro.has(g.macro);
  /* LA BASE DEL 100%: il totale delle macro scelte (nessuna scelta = tutti gli acquisti dell'elenco). Le % e il taglio usano questa */
  const base = tutti.filter(inMacro).reduce((a, g) => a + g.tot, 0);
  const quota = g => (base > 0 ? g.tot / base * 100 : 0);
  const S = tutti.filter(g => inMacro(g) && g.qty >= minQ && g.tot >= minE && quota(g) >= minP
    && q.every(w => (g.nome + " " + g.cat + " " + g.macro + " " + M2.nomeVoce("macro", g.macro) + " " + [...g.F.keys()].join(" ")).toLowerCase().indexOf(w) >= 0));
  /* la cumulata e il taglio si fanno SEMPRE dal piu' pesante: «il 70% degli acquisti» = i prodotti che pesano di piu' finche' la somma arriva al 70% */
  const perSpesa = S.slice().sort((a, b) => b.tot - a.tot);
  const cumDi = new Map(), dentro = new Set();
  let cum = 0, tagliato = 0;
  for (const g of perSpesa) {
    if (taglio > 0 && cum >= taglio - 1e-9) { tagliato = perSpesa.length - dentro.size; break; }
    cum += quota(g); cumDi.set(g.k, cum); dentro.add(g.k);
  }
  const conCum = EA.ord === "spesa";
  /* i contrassegnati vengono sempre mostrati se si chiede «solo contrassegnati», o se non c'e' nessun filtro che li escluderebbe */
  const senzaFiltri = !q.length && !EA.macro.size && !(taglio > 0);
  const L = tutti.filter(g => (fl.has(g.k) && (EA.solo || senzaFiltri)) || (S.indexOf(g) >= 0 && (!EA.solo || fl.has(g.k)) && (!(taglio > 0) || dentro.has(g.k))));
  const ord = { spesa: (a, b) => b.tot - a.tot, spesa_su: (a, b) => a.tot - b.tot, qty: (a, b) => b.qty - a.qty, az: (a, b) => a.nome.localeCompare(b.nome, "it") }[EA.ord] || ((a, b) => b.tot - a.tot);
  L.sort((a, b) => (fl.has(b.k) ? 1 : 0) - (fl.has(a.k) ? 1 : 0) || ord(a, b));          // i contrassegnati sempre in cima
  const fuori = Object.entries(eaFlagMappa()).filter(([k]) => !inPeriodo.has(k));
  const ncol = 9 + (conCum ? 1 : 0);
  const cella = (o, sub) => "<td>" + num(o.qty, o.qty < 10 ? 2 : 0) + "</td><td>" + eur(o.min, 2) + "</td><td>" + eur(o.max, 2)
    + "</td><td>" + eur(o.tot / o.qty, 2) + "</td><td class='ea-sp'><b>" + eur(o.tot) + "</b></td>"
    + (sub ? "<td class='ea-pq p sm'>" + pct(base > 0 ? o.tot / base * 100 : null, 1) + "</td>" : "<td class='ea-pq'>" + pct(quota(o), 1) + "</td>")
    + (conCum ? (sub ? "<td></td>" : "<td class='ea-pc'>" + (cumDi.has(o.k) ? pct(cumDi.get(o.k), 1) : "<span class='fl'>—</span>") + "</td>") : "");
  const tot = L.reduce((a, g) => a + g.tot, 0);
  const nomeMacro = m => M2.nomeVoce("macro", m);
  /* le macro come bottoni a scelta multipla: la spesa e la quota di ognuna, e «Tutte» per toglierle */
  let h = "<div class='ea-macro' role='group' aria-label='Macro'>"
    + "<button type='button' class='sa-btn" + (EA.macro.size ? "" : " on") + "' data-ea-macro='' aria-pressed='" + (!EA.macro.size) + "'>Tutte le macro</button>"
    + ordMacro.map(m => { const t = perMacro.get(m), tt = tutti.reduce((a, g) => a + g.tot, 0);
      return "<button type='button' class='sa-btn" + (EA.macro.has(m) ? " on" : "") + "' data-ea-macro='" + escA(m) + "' aria-pressed='" + EA.macro.has(m) + "' title='Scegli una o più macro: mostra solo i loro prodotti'>"
        + esc(nomeMacro(m)) + " <span class='p sm'>" + eur(t, 0) + " · " + pct(tt > 0 ? t / tt * 100 : null, 0) + "</span></button>"; }).join("") + "</div>";
  h += "<div class='sd ea-ris'>" + num(L.length) + (L.length === 1 ? " prodotto" : " prodotti") + " · spesa " + eur(tot) + (base > 0 ? " · " + pct(tot / base * 100, 1) + " del totale " + (EA.macro.size ? "di " + [...EA.macro].map(nomeMacro).join(" + ") : "acquisti") + " (" + eur(base) + ")" : "")
    + (fl.size ? " · " + num(fl.size - fuori.length) + " contrassegnati" + (fuori.length ? " + " + num(fuori.length) + " senza acquisti nel periodo" : "") : "")
    + (taglio > 0 ? " · <b>fanno il " + num(taglio, taglio % 1 ? 1 : 0) + "% degli acquisti</b>" + (tagliato ? " (altri " + num(tagliato) + " prodotti, meno pesanti, restano fuori)" : "") : "") + "</div>";
  const ext = eaFuoriElenco();
  if (ext.n) h += "<div class='sd sm'>Fuori dall'elenco: " + num(ext.n) + (ext.n === 1 ? " riga senza" : " righe senza") + " prezzo unitario (resi, omaggi, righe escluse dai prezzi), " + eur(ext.tot) + ": non sono nel totale.</div>";
  h += "<div style='margin:6px 0'><button type='button' class='btn pv-mini' data-ea-stampa" + (L.length ? "" : " disabled") + ">🖨 Stampa</button></div>";
  h += "<div class='tw'><table class='rsp tal ea-t'><thead><tr><th>⚑</th><th>Prodotto</th><th>Unità</th><th>Quantità</th><th>Più basso</th><th>Più alto</th><th>Medio</th><th>Spesa</th>"
    + "<th title='Quota sul totale delle macro scelte (nessuna scelta = tutti gli acquisti)'>% del totale</th>"
    + (conCum ? "<th title='Somma delle quote dal prodotto più pesante in giù'>% cumulata</th>" : "") + "</tr></thead><tbody>";
  for (const [k, nome] of fuori) h += "<tr class='bn-tappe'><td><input type='checkbox' data-ea-flag='" + escA(k) + "' checked title='Togli il contrassegno'></td>"
    + "<td colspan='" + (ncol - 1) + "'><b>" + esc(nome) + "</b> <span class='p sm'>contrassegnato, ma senza acquisti nel periodo scelto</span></td></tr>";
  for (const g of L.slice(0, 400)) {
    const molti = g.F.size > 1, ap = EA.aperti.has(g.k);
    h += "<tr><td><input type='checkbox' data-ea-flag='" + escA(g.k) + "'" + (fl.has(g.k) ? " checked" : "") + " title='Contrassegna per la trattativa'></td>"
      + "<td><b>" + esc(g.nome) + "</b>" + (molti ? " <button type='button' class='bn-link' data-ea-forn='" + escA(g.k) + "'>" + (ap ? "▾" : "▸") + " " + g.F.size + " fornitori</button>"
        : " <span class='p sm'>" + esc([...g.F.keys()][0] || "") + "</span>") + "<div class='p sm'>" + esc(nomeMacro(g.macro)) + " › " + esc(g.cat) + "</div></td><td>" + esc(g.unita) + "</td>" + cella(g, false) + "</tr>";
    if (molti && ap) for (const f of [...g.F.values()].sort((a, b) => a.min - b.min))
      h += "<tr class='bn-tappe'><td></td><td colspan='2'>↳ " + esc(f.nome) + "</td>" + cella(f, true) + "</tr>";
  }
  box.innerHTML = h + "</tbody></table></div>" + (L.length > 400 ? "<div class='sd sm'>Primi 400 su " + num(L.length) + ": restringi con le macro, la ricerca, il taglio % o i filtri.</div>" : "");
  const nomi = new Map(tutti.map(g => [g.k, g.nome]));
  box.querySelectorAll("[data-ea-flag]").forEach(c => c.onchange = () => { const f = eaFlagMappa(), k = eaChiave(c.dataset.eaFlag);
    if (c.checked) f[k] = nomi.get(k) || f[k] || "Prodotto"; else delete f[k];
    eaSalva(f); eaDipingi(); });
  box.querySelectorAll("[data-ea-forn]").forEach(b => b.onclick = () => { const k = eaChiave(b.dataset.eaForn); EA.aperti.has(k) ? EA.aperti.delete(k) : EA.aperti.add(k); eaDipingi(); });
  box.querySelectorAll("[data-ea-macro]").forEach(b => b.onclick = () => {
    const m = b.dataset.eaMacro;
    if (!m) EA.macro.clear(); else if (EA.macro.has(m)) EA.macro.delete(m); else EA.macro.add(m);
    eaDipingi();
  });
  const bc = box.querySelector("[data-ea-stampa]"); if (bc) bc.onclick = () => eaStampa(L, base, cumDi, conCum);
}
function eaSezione() {
  return sezApre("Elenco acquisti per gruppo", "quantità, prezzi e spesa", "al-elenco")
    + "<div class='sd'>Cosa hai comprato nel <b>periodo scelto in alto</b>, dal prodotto che pesa di più. Scegli le <b>macro</b> qui sotto, oppure scrivi <b>70</b> in «Solo i prodotti che fanno il…» per vedere i pochi prodotti che da soli fanno il 70% della spesa.</div>"
    + "<div class='ea-f'>"
    + "<label class='ea-c ea-ric'><span>Cerca</span><input type='text' id='ea-q' placeholder='prodotto, macro (es. beverage), categoria o fornitore' value='" + escA(EA.q) + "'></label>"
    + "<label class='ea-c'><span>Ordina</span><select id='ea-ord' aria-label='Ordine'><option value='spesa'>Spesa: dalla più alta</option><option value='spesa_su'>Spesa: dalla più bassa</option><option value='qty'>Quantità</option><option value='az'>A → Z</option></select></label>"
    + "<label class='ea-c' title='Dal prodotto che pesa di più in giù, finché la somma delle quote arriva a questa percentuale'><span>Solo i prodotti che fanno il</span><span class='ea-u'><input type='text' id='ea-taglio' inputmode='decimal' placeholder='es. 70' size='4' value='" + escA(EA.taglio) + "'> % degli acquisti</span></label>"
    + "<details class='ea-altri'" + (EA.minP || EA.minQ || EA.minE || EA.solo ? " open" : "") + "><summary>Altri filtri</summary><div class='ea-f2'>"
    + "<label class='ea-c'><span>Quota minima</span><span class='ea-u'><input type='text' id='ea-minp' inputmode='decimal' placeholder='es. 2' size='5' value='" + escA(EA.minP) + "'> %</span></label>"
    + "<label class='ea-c'><span>Quantità minima</span><input type='text' id='ea-minq' inputmode='decimal' placeholder='es. 10' size='7' value='" + escA(EA.minQ) + "'></label>"
    + "<label class='ea-c'><span>Spesa minima</span><span class='ea-u'><input type='text' id='ea-mine' inputmode='decimal' placeholder='es. 500' size='7' value='" + escA(EA.minE) + "'> €</span></label>"
    + "<label class='ft-inl ea-sol'><input type='checkbox' id='ea-solo'" + (EA.solo ? " checked" : "") + "> solo i contrassegnati ⚑</label></div></details></div>"
    + "<div id='ea-corpo'></div>" + SEZ_CHIUDE;
}
function eaAggancia() {
  const sez = document.getElementById("al-elenco");
  if (!sez) return;
  const set = (id, k, ev) => { const e = document.getElementById(id); if (e) e[ev || "oninput"] = () => { EA[k] = e.type === "checkbox" ? e.checked : e.value; eaDipingi(); }; return e; };
  set("ea-q", "q"); set("ea-minq", "minQ"); set("ea-mine", "minE"); set("ea-minp", "minP"); set("ea-taglio", "taglio"); set("ea-solo", "solo", "onchange");
  const o = set("ea-ord", "ord", "onchange"); if (o) o.value = EA.ord;
  eaDipingi();
}
function bnToggle(e) {
  const d = e.target;
  if (!d || !d.classList || !d.classList.contains("bn-cat") || d.open === d._reso) return;
  d._reso = d.open;
  const k = d.dataset.bnCat, b = d.querySelector(".bn-cat-b");
  if (d.open) BN.aperte.add(k); else BN.aperte.delete(k);
  const g = BN_D && BN_D.gruppi.get(k);
  if (d.open && b && !b.firstChild && g) b.innerHTML = bnCorpoCat(g);
}
function bnAggancia() {
  const sez = document.getElementById("al-bench");
  if (!sez || !BN_D) return;
  const q = document.getElementById("bn-q"), box = sez.querySelector(".bn-barra");
  /* la ricerca unica in cima ad Alert conta le righe trovate qui: le categorie chiuse non le disegnano */
  if (box) box._conta = () => BN_D ? BN_D.vis : 0;
  if (q) {
    /* la lista sotto la barra segue ogni lettera; le righe quando si smette di scrivere (D-116) */
    const righeDopo = dopoLaDigitazione(bnDipingi);
    q.oninput = e => {
      BN.q = q.value; BN.ev = -1;
      /* scritta dalla ricerca unica o da «Vedi in Alert prezzi» la lista sotto non si apre */
      if (document.activeElement === q) BN.aperto = true;
      bnDipingiSug(); righeDopo(e);
    };
    /* la lista si apre entrando nel campo e si chiude uscendo; la scelta avviene al mousedown,
       prima che il campo perda il fuoco */
    q.onfocus = () => { if (!BN.aperto) { BN.aperto = true; BN.ev = -1; bnDipingiSug(); } };
    q.onblur = () => { if (BN.aperto) { BN.aperto = false; bnDipingiSug(); } };
    q.onkeydown = e => {
      const n = Math.min(bnProposti().length, BN_SUG_MAX);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const giu = e.key === "ArrowDown";
        if (!BN.aperto) BN.aperto = true;
        else if (n) BN.ev = BN.ev < 0 ? (giu ? 0 : n - 1) : (BN.ev + (giu ? 1 : n - 1)) % n;
        bnDipingiSug();
      } else if (e.key === "Enter") {
        /* Invio sceglie solo la voce evidenziata con le frecce: il testo scritto e' gia' una ricerca */
        e.preventDefault();
        const nd = BN.aperto && BN.ev >= 0 ? bnProposti()[BN.ev] : null;
        if (nd) bnScegli(nd.k);
      } else if (e.key === "Escape") {
        if (BN.aperto) { BN.aperto = false; bnDipingiSug(); }
        else if (q.value) { q.value = ""; q.oninput(); }
      } else if (e.key === "Backspace" && !q.value && BN.cats.length) {
        BN.cats.pop(); bnDipingiSel(); bnDipingiSug(); bnDipingi();
      }
    };
  }
  sez.onmousedown = e => {
    const nd = e.target.closest && e.target.closest("[data-bn-nodo]");
    if (!nd) return;
    e.preventDefault();
    bnScegli(nd.dataset.bnNodo);
  };
  sez.onclick = e => {
    const t = e.target;
    if (!t || !t.closest) return;
    const x = t.closest("[data-bn-x]");
    if (x) { BN.cats = BN.cats.filter(k => k !== x.dataset.bnX); bnDipingiSel(); bnDipingiSug(); bnDipingi(); return; }
    if (t.closest("[data-bn-reset]")) {
      BN.cats = []; BN.q = "";
      if (q) q.value = "";
      bnDipingiSel(); bnDipingi();
      return;
    }
    const o = t.closest("[data-bn-ord]");
    if (o) {
      const i = +o.dataset.bnOrd;
      if (BN.i === i) BN.dir = -BN.dir;
      else { BN.i = i; BN.dir = BENCH_COL[i][1] === "txt" ? 1 : -1; }
      bnDipingi();
      return;
    }
    const tp = t.closest("[data-bn-tappe]");
    if (tp) {
      const k = tp.dataset.bnTappe;
      if (BN.tappe.has(k)) BN.tappe.delete(k); else BN.tappe.add(k);
      bnRidisegnaCat(tp);
      return;
    }
    const tu = t.closest("[data-bn-tutte]");
    if (tu) { BN.tutte.add(tu.dataset.bnTutte); bnRidisegnaCat(tu); return; }
    /* chi ha il valore piu' basso (D-131): la scheda di quell'articolo, di quel fornitore */
    const mi = t.closest("[data-bn-min]");
    const sm = mi && BN_D.perK.get(mi.dataset.bnMin);
    if (sm && window.MEDUZA_APRI_ARTICOLO) {
      const a = sm.auto, rr = a ? a.r : sm.min.r, f = a ? a.f : sm.fornitore;
      const apri = p => p && window.MEDUZA_APRI_ARTICOLO({ prodotto: p, fornitore: f, unita: sm.unita });
      if (!apri(rr && rr.prodotto) && !apri(rr && rr.descrizione) && !apri(sm.nome || sm.prodotto))
        mi.title = "Questo articolo non si trova fra gli articoli del periodo: apri la fattura col 📄";
      return;
    }
    /* il nome: la scheda dell'articolo, la stessa di Articoli (D-102) */
    const ap = t.closest("[data-bn-apri]");
    const s = ap && BN_D.perK.get(ap.dataset.bnApri);
    if (s && window.MEDUZA_APRI_ARTICOLO) {
      const apri = p => window.MEDUZA_APRI_ARTICOLO({ prodotto: p, fornitore: s.fornitore, unita: s.unita });
      if (!apri(s.nome || s.prodotto) && !(s.nome && s.nome !== s.prodotto && apri(s.prodotto)))
        ap.title = "Questo articolo non si trova fra gli articoli del periodo: la scheda non si apre";
    }
  };
  /* il toggle non risale: si ascolta in cattura, come le sezioni */
  sez.addEventListener("toggle", bnToggle, true);
  bnDipingiSel();
  bnDipingi();
}

V.alert = function () {
  const tutte = D.alert_prezzi;
  const M = D.alert_meta || {};
  const per = M.periodo || (D.meta && D.meta.periodo) || {};

  /* ============ D-048 · ATTIVI / NON PIU' ATTIVI ============
   * Misurato prima del filtro: 272 righe su 400 erano prodotti fermi da oltre un anno.
   * Chi apre questa sezione vuole sapere chi chiamare, e su un articolo dismesso non c'e'
   * niente da rinegoziare: la lista d'azione stava spendendo il suo spazio migliore su
   * merce morta.
   * I dismessi NON si buttano (D-009): restano a un clic, perche' servono a un'altra
   * domanda — "perche' abbiamo smesso di comprarlo, e a che prezzo eravamo arrivati?".
   * Il filtro e' esplicito e mostra i conteggi di entrambi i lati, cosi' nessuno crede
   * che l'elenco sia tutto quello che esiste. */
  const attivi = tutte.filter(x => x.attivo !== false);
  const dismessi = tutte.filter(x => x.attivo === false);
  const a = AL_ATT === "tutti" ? tutte : AL_ATT === "dismessi" ? dismessi : attivi;

  /* D-100: nessuna soglia e niente piu' «da verificare» oltre il 150%: ogni serie e' un rialzo, un
     ribasso, o un prezzo cambiato e tornato al primo (4 -> 6 -> 4). */
  const rialzi = a.filter(x => x.scostamento_pct > 0);
  const ribassi = a.filter(x => x.scostamento_pct < 0);
  const tornati = a.length - rialzi.length - ribassi.length;
  /* le tabelle lunghe della scheda: si agganciano in after() (agganciaLunga) */
  const LUNGHE = [];
  /* Rincari forti = RIALZI con severita' "alta". Prima il riquadro "Da chiamare" contava tutti
   * gli "alta", e "alta" vale per |variazione| >= 18%: contava anche i fornitori che avevano
   * ABBASSATO il prezzo di oltre il 18% (corretto il 30/09). */
  const forti = rialzi.filter(x => x.severita === "alta");
  const costoRialzi = rialzi.reduce((s, x) => s + (x.impatto_euro || 0), 0);
  const risparmio = ribassi.reduce((s, x) => s + (x.impatto_euro || 0), 0);
  const GG = M.attivo_giorni || 365;

  /* RIQUADRI IN CIMA (10/10, D-111): la risposta prima della spiegazione. Erano sotto la ricerca
   * e il Confronto, cioe' fuori dalla prima schermata. */
  /* I quattro riquadri: nomi e «i» del 30/09 (il cliente: "non capisco cosa indicano"). Le
   * spiegazioni si costruiscono dalle STESSE soglie, dallo stesso periodo e dallo stesso filtro
   * del calcolo: una spiegazione scritta a mano direbbe una cosa e ne conterebbe un'altra. */
  const pr = n => num(n) + (n === 1 ? " prodotto" : " prodotti");
  const S18 = num(M.soglia_alta_pct || 18);
  const dalAl = per.da && per.a ? " dal " + esc(dIT(per.da)) + " al " + esc(dIT(per.a)) : " nel periodo delle serie";
  const quali = AL_ATT === "tutti" ? "tutti i prodotti, anche quelli non più acquistati"
    : AL_ATT === "dismessi" ? "solo i prodotti non più acquistati da oltre " + num(GG) + " giorni"
    : "solo i prodotti ancora acquistati (ultimo acquisto negli ultimi " + num(GG) + " giorni)";
  const filtro = "<br><br>Conta " + quali + ": si cambia col filtro Attivi / Non più attivi / Tutti in alto.";
  const kpiH = "<div class='grid g4 al-kpi'>"
    + cardInfo("Costo stimato dei rincari", eur(costoRialzi), "<span class='dn'>" + pr(rialzi.length) + " saliti</span>", "",
        "Per ogni prodotto il cui prezzo è salito fra il primo e l'ultimo acquisto, anche di un centesimo: "
        + "aumento in % × quanto ci hai speso" + dalAl + ". È quanto in più costerebbero gli stessi acquisti "
        + "al prezzo di oggi rispetto al primo prezzo: <b>una stima, non denaro già pagato in più</b>. Per nessun "
        + "prodotto supera la spesa." + filtro)
    + cardInfo("Rincari forti (" + S18 + "% e oltre)", num(forti.length),
        "<span class='dn'>da discutere col fornitore</span>", "su " + pr(rialzi.length) + " saliti",
        "Prodotti saliti del " + S18 + "% o più fra il primo e l'ultimo acquisto: i rincari da discutere col fornitore. "
        + "Sono compresi nei " + pr(rialzi.length) + " di «Costo stimato dei rincari». Non contano i cali di prezzo." + filtro)
    + cardInfo("Variazioni di prezzo", num(a.length),
        "<span class='dn'>" + num(rialzi.length) + " saliti</span> · <span class='up'>" + num(ribassi.length) + " scesi</span>",
        tornati ? num(tornati) + " tornati al primo prezzo" : "",
        "Tutti i prodotti il cui prezzo è cambiato almeno una volta, anche di un centesimo, fra il primo e l'ultimo "
        + "acquisto" + dalAl + ". Nessuna soglia: le variazioni grandi (un cartone fatturato come un pezzo, un "
        + "articolo diverso sotto lo stesso nome) ci sono come le piccole, e la riga porta le fatture per "
        + "controllarle. L'elenco, rifatto sul periodo scelto in alto, è in «Tutte le variazioni di prezzo», qui sotto." + filtro)
    + cardInfo("Risparmio stimato dai ribassi", eur(Math.abs(risparmio)), "<span class='up'>" + pr(ribassi.length) + " scesi</span>", "",
        "Lo stesso calcolo dei rincari, al contrario: per ogni prodotto sceso, anche di un centesimo, calo in % × "
        + "quanto ci hai speso" + dalAl + ". È quanto in meno costerebbero gli stessi acquisti al prezzo di oggi: "
        + "<b>una stima, non denaro già risparmiato</b>." + filtro)
    + "</div>";
  let h = kpiH + "<div class='sh'>Variazioni di prezzo per prodotto<span class='mod'>M3</span><details class='sd-i'><summary title='Cosa indica' aria-label='Cosa indica'>i</summary><div class='sd-i-t'>Prezzo alla <b>prima</b> fornitura contro la <b>pi\u00f9 recente</b>, per ogni prodotto "
    + "di ogni fornitore, con <b>tutte le tappe intermedie</b>. <b>Ogni variazione</b>, da un centesimo; severit\u00e0 alta \u226518%. "
    + "Ordinati per <b>impatto in euro</b>: un +60% su 30 \u20ac non merita una telefonata, un +9% su "
    + "12.000 \u20ac s\u00ec.</div></details></div>";

  /* Il periodo degli alert e' quello del NOTTURNO, non quello del selettore: le serie di
   * prezzo sono ricostruite a monte sull'intera finestra. Se il cliente ha scelto un
   * intervallo diverso va detto in chiaro, altrimenti legge questi numeri come se fossero
   * filtrati e li porta al fornitore sbagliati. Dichiararlo costa una riga; scoprirlo in
   * riunione costa la credibilita' del cruscotto. */
  /* La riga diceva "ricostruite dal notturno su: 03/02/2021 → 16/09/2026". Due difetti
   * misurati sul campo: "notturno" e' parola nostra (il cliente non sa che esiste un
   * processo alle 3:15), e "su <intervallo>" si legge come un periodo SCELTO, mentre qui
   * l'intervallo e' semplicemente quanto arriva indietro lo storico delle fatture.
   * Ogni data ora dice di che data si tratta: quelle grandi sono date DOCUMENTO, la
   * finestra di ingestione e' su data di RICEZIONE (che puo' essere piu' avanti: una
   * differita su DDT arriva settimane dopo), e l'ora e' l'ultimo giro del controllo. */
  const ing = (D.meta && D.meta.finestra_ingestione) || null;
  /* "ultimo controllo automatico" e' `verificato`, non `generato` (23/09): la frase promette
     l'ultima volta che il processo ha GUARDATO, e nelle notti senza fatture nuove il notturno
     guarda e non riscrive nulla. Con `generato` questa riga invecchiava di giorni mentre il
     cron girava ogni notte, cioe' mentiva sull'unica cosa che afferma. */
  const ctrl = D.meta && (D.meta.database_verificato || D.meta.database_generato || D.meta.generato);
  let coda = "";
  if (ing && ing.al) coda += " · fatture <b>ricevute</b> fino al <b>" + esc(dIT(ing.al)) + "</b>";
  /* `M2` e non `M`: qui dentro `M` e' l'alert_meta del payload (riga 476), non il modulo. */
  if (ctrl) coda += " · ultimo controllo automatico <b>" + esc(M2.dtIT(String(ctrl))) + "</b>";
  h += V._periodoAltrove("Serie di prezzo ricostruite su tutte le fatture disponibili",
    per.da, per.a, coda);
  /* RICERCA UNICA (D-100, «in Alert bisogna sempre poter cercare per nome, categoria, fornitore»):
     la parola va nella barra di ogni sezione, e le sezioni che hanno qualcosa si aprono. */
  h += "<div class='al-cerca' style='display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0 14px'>"
    + "<input id='al-cerca' type='text' autocomplete='off' spellcheck='false' value='" + escA(AL_CERCA) + "'"
    + " placeholder='Cerca in tutto il monitoraggio: prodotto, categoria o fornitore\u2026'"
    + " aria-label='Cerca in tutto il monitoraggio: prodotto, categoria o fornitore' style='flex:1 1 260px;min-width:0'>"
    + "<span id='al-cerca-n' class='p sm'></span></div>";

  /* ===================================================================
   * SEZIONE C — Confronto libero tra N prodotti. IN ALTO dal 30/09 (richiesta del cliente):
   * "questo contro quello" e' la prima domanda, non un approfondimento in fondo alla pagina.
   * L'utente sceglie uno o piu' articoli fra quelli acquistati nel periodo scelto e vede le
   * loro serie di prezzo affiancate (una riga per tappa). Dal 03/10 l'elenco viene dalle righe
   * del periodo e non da alert_prezzi, e la scelta sopravvive al render: vedi CFR_SEL.
   * ================================================================ */
  const cfrId  = "al-cfr-" + (Math.random() * 1e9 | 0);
  h += sezApre("Confronto prezzi tra prodotti a scelta", "serie storiche", "al-cfr")
    + "<div class='sd'>Cerca per nome, fornitore o categoria fra <b>tutti gli articoli acquistati nel "
    + "periodo scelto in alto</b> e affianca le loro serie di prezzo. La <b>prima scelta</b> è il riferimento: "
    + "le differenze, in verde e rosso, si leggono contro di lei e solo nella stessa unità. La scelta resta quando cambi periodo; "
    + "un articolo senza acquisti nel periodo nuovo resta fra le scelte, venendo indicato con «nessun acquisto nel periodo».</div>"
    /* Barra di ricerca e scelte FISSE in alto mentre si scorre la tabella (03/10): con 40 date
       sotto, scorrendo non si vedeva piu' cosa si stava confrontando. */
    + "<div id='" + cfrId + "-top' data-fisso style='position:sticky;top:0;z-index:30;background:var(--panel);"
    + "padding:8px 0 2px;margin-top:-8px'>"
    + "<div id='" + cfrId + "-wrap' style='display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:flex-start'>"
    + "<div style='position:relative;flex:1;min-width:220px'>"
    + "<input id='" + cfrId + "-inp' type='text' autocomplete='off'"
    + " placeholder='Cerca articolo, fornitore o categoria\u2026'"
    + " style='width:100%;box-sizing:border-box;font:inherit;border:1px solid var(--brd,#e5e7eb);"
    + "border-radius:6px;padding:7px 32px 7px 10px;background:var(--panel,#0d1117);color:var(--tx)'>"
    + "<button id='" + cfrId + "-clr' title='Cancella' style='position:absolute;right:6px;top:50%;"
    + "transform:translateY(-50%);font:inherit;border:none;background:none;"
    + "color:var(--tx2);cursor:pointer;padding:2px 4px;font-size:15.5px'>✕</button>"
    + "<div id='" + cfrId + "-sug' style='display:none;position:absolute;top:100%;left:0;right:0;"
    /* sfondo PIENO (D-128): col tema a vetro --panel2 e' trasparente al 72%, e sotto le voci si leggeva
       il titolo della sezione dopo. Il colore di --panel2 sopra il fondo pieno della pagina. */
    + "margin-top:2px;background:" + SUG_PIENO + ";border:1px solid var(--brd,#e5e7eb);"
    + "border-radius:6px;z-index:9999;max-height:280px;overflow-y:auto;box-shadow:0 12px 28px -10px rgba(0,0,0,.6)'></div>"
    + "</div>"
    + "<button id='" + cfrId + "-reset' style='padding:6px 14px;font:inherit;font-size:14.5px;"
    + "border:1px solid var(--brd,#e5e7eb);border-radius:6px;background:none;color:var(--tx2);"
    + "cursor:pointer'>Svuota</button>"
    + "<select id='" + cfrId + "-cat' aria-label='Categoria o sottocategoria' title='Cerca solo in una categoria o sottocategoria'></select>"
    + "</div>"
    + "<div id='" + cfrId + "-tags' style='display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px'></div>"
    + "</div>"
    + "<div id='" + cfrId + "-res'></div>"
    + SEZ_CHIUDE;

  /* Benchmark a mano, cercati a meno di maiuscole e spazi: la scheda della referenza li salva col
     nome della referenza, la serie ha la descrizione della fattura. Vale su tutte e due. Ogni voce
     ricorda se ha trovato una serie: quelle che non la trovano si elencano, non spariscono. */
  const baseMan = new Map();
  for (const k of Object.keys(AL_BASE)) {
    const v = parseFloat((AL_BASE[k] || "").replace(",", "."));
    const pz = k.split("|");
    if (v > 0 && pz.length >= 3)
      baseMan.set(M2.chiaveSerie(pz.slice(0, -2).join("|"), pz[pz.length - 2], pz[pz.length - 1]), { v, k, usata: false });
  }
  const manDi = s => {
    let b = baseMan.get(s.k) || baseMan.get(M2.chiaveSerie(s.nome, s.fornitore, s.unita)), peso = 1;
    /* D-114: la serie e' passata in KG col peso della descrizione. Il benchmark scritto prima nell'unita'
       della fattura (€/PZ) vale ancora, diviso per il peso, e non finisce fra quelli senza serie. */
    const cu = !b && M2.convUnica ? M2.convUnica(s.righe) : null;
    if (cu) {
      b = baseMan.get(M2.chiaveSerie(s.prodotto, s.fornitore, cu.da)) || baseMan.get(M2.chiaveSerie(s.nome, s.fornitore, cu.da));
      peso = cu.kg;
    }
    if (!b) return null;
    b.usata = true;
    return b.v / peso;
  };
  const labFinestra = M2.getCustom()
    ? (M2.getCustom().from + " \u2192 " + M2.getCustom().to)
    : M2.PERIODI.find(p => p.k === M2.getPer()).lab;

  /* ===================================================================
   * SEZIONE B — BENCHMARK (D-113): una sezione sola per i benchmark scritti a mano e per quelli
   * presi dal valore piu' basso fra i fornitori (D-098), divisa per categoria e micro-categoria,
   * con la sua barra di ricerca. Fino al 10/10 erano due sezioni, una per i benchmark a mano e
   * «Prezzi confrontati con il loro valore più basso» per gli altri (D-101).
   * Calcolata dalle righe del periodo scelto, non da alert_prezzi: e' il caso che ha aperto la
   * questione (08/10, bicchieri Cartaria Leuci da 0,39 a 0,54, nessun alert). Il resto sta in
   * BN, fuori dalla vista.
   * ================================================================ */
  const bench = M2.serieBench(M2.range(0), manDi);
  const orfani = [...baseMan.values()].filter(b => !b.usata);
  h += bnSezione(bench, orfani, labFinestra);
  h += eaSezione();

  /* Il filtro e' stato spostato nell'header (sopra il <nav>), in #al-att-box.
   * Viene popolato nel after() cosi' sopravvive ai render successivi senza
   * doverlo rimettere dentro l'HTML della sezione. */


  /* ===================================================================
   * SEZIONE D — Tutte le variazioni di prezzo (D-100). Dal 30/09 non c'era piu' un elenco: un
   * prodotto compariva per nome solo con un benchmark a mano o oltre ±150% («Da verificare»), e il
   * resto stava nei riquadri come numero. Walter, 08/10: «l'utente deve poter vedere tutto». Una
   * riga per serie (fornitore + descrizione + unita'), col filtro Attivi / Non piu' attivi / Tutti.
   * SI CARICA ALL'APERTURA (11/10, richiesta del cliente: «si deve caricare in memoria solo dopo il
   * clic sulla sezione, non appena viene aperto Alert prezzi»). Prima, a ogni apertura di Alert e a
   * ogni cambio di periodo o di filtro: l'ordinamento di tutte le serie, l'indice delle categorie su
   * TUTTE le righe d'acquisto (catDiRiga) e l'HTML delle prime 150 righe, per una sezione che resta
   * quasi sempre chiusa. Ora il titolo dice quanti prodotti (un conteggio, gratis) e il resto lo fa
   * `corpoVar` al primo `toggle` aperto, come «Unità di misura mancante» (D-094). Si carica subito
   * solo se la sezione era gia' aperta (cambio di periodo: SEZ_STATO) o se la ricerca in cima ad Alert
   * ha una parola da cercare anche li'.
   * ================================================================ */
  /* D-128: il periodo scelto in alto, non quello delle serie (variazioniPeriodo) */
  const wVar = M2.range(0);
  const dalAlV = " dal " + esc(dIT(wVar.from)) + " al " + esc(dIT(wVar.to));
  let nVarP = null;
  const corpoVar = () => {
    const stV = LUNGA["al-var"];
    const lista = variazioniPeriodo(a, wVar);
    nVarP = lista.length;
    const varVis = ordinaLunga(lista, VAR_COL, stV);
    /* i campi della ricerca di ogni voce, una volta per disegno: la ricerca sceglie sui dati (D-116) */
    const meta = new Map(), cats = [];
    for (const x of lista) {
      const cs = catDiRiga(x.prodotto, x.fornitore);
      cats.push(cs);
      meta.set(x, { cs, fq: piegaCfr([x.prodotto, x.fornitore, cs.cat, cs.sub, [cs.grp, cs.zona].filter(Boolean).join(" ")]
          .filter(Boolean).join(" ")), fc: cs.cat || "", fs: cs.sub || "", fm: cs.macro || "", fg: cs.grp || "", fz: cs.zona || "",
        tot: x.euro_periodo || 0, ex: x.impatto_euro || 0 });
    }
    const rigaV = x => {
      const cs = meta.get(x).cs, v = x.scostamento_pct;
      return { rowAttr: attrFiltro(x.prodotto, x.fornitore, cs.cat, cs.sub, [cs.grp, cs.zona].filter(Boolean).join(" "))
        + attrVista(cs) + " data-tot='" + (x.euro_periodo || 0) + "' data-ex='" + (x.impatto_euro || 0) + "'", c: [
        "<b>" + esc(x.prodotto) + "</b>" + (x.um_mancante
          ? " <span class='pill m' title='unità di misura non indicata in fattura'>UM n.d.</span>"
          : " <span class='p'>" + esc(x.unita) + "</span>" + M2.pesoNota(x)) + ambPill(x)
          + (x.attivo === false ? "<div class='p sm'>non più acquistato da " + num(x.giorni_da_ultimo) + " giorni</div>" : ""),
        "<span class='p'>" + esc(x.fornitore) + "</span>",
        eur(x.prezzo_iniziale, 2) + "<div class='p sm'>" + esc(x.data_iniziale ? dIT(x.data_iniziale) : "") + "</div>",
        eur(x.prezzo_attuale, 2) + "<div class='p sm'>" + esc(x.data ? dIT(x.data) : "") + "</div>",
        "<b class='" + (v > 0 ? "dn" : v < 0 ? "up" : "") + "'>" + (v > 0 ? "+" : "") + num(v, 1) + "%</b>"
          + "<div class='p sm'>" + num((x.storia || []).length - 1) + (((x.storia || []).length - 1) === 1 ? " variazione" : " variazioni") + "</div>",
        catenaCell(x),
        num(x.forniture),
        eur(x.euro_periodo),
        impCell(x),
        sdiCell(x)] };
    };
    const headV = ["Prodotto", "Fornitore", "Primo prezzo", "Ultimo prezzo", "Var.", "Tappe", "Forniture", "Spesa", "Impatto", "idSdi"];
    /* i gruppi si calcolano UNA volta qui; il "Mostra tutti" li ridisegna dagli stessi dati */
    const gv = variazioniPerGruppo(wVar);
    return { lunga: { id: "al-var", lista: varVis, col: VAR_COL, riga: rigaV, head: headV, cls: "al-var-t", meta }, gv,
      html: "<details class='sd-i'><summary title='Cosa indica' aria-label='Cosa indica'>i</summary><div class='sd-i-t'>Ogni prodotto di ogni fornitore il cui prezzo è cambiato almeno una volta, <b>anche di un "
      + "centesimo</b>, <b>nel periodo scelto in alto</b>" + dalAlV + ": primo prezzo del periodo contro l'ultimo, con "
      + "le tappe in mezzo (passa sopra per date e fatture) e le fatture dei due estremi. Nessuna soglia e nessuna "
      + "esclusione; cambiando periodo l'elenco si rifà. "
      + "<b>Impatto</b> = variazione in % × quanto ci hai speso nel periodo, mai più della spesa. Ordinati per impatto: clic sul "
      + "nome di una colonna per ordinare, di nuovo per invertire. Conta il filtro Attivi / Non più attivi / Tutti in alto.</div></details>"
      + (lista.length ? "" : "<div class='sd'><b>Nessun prezzo cambiato nel periodo scelto.</b> Allarga il periodo in alto "
        + "per vedere le variazioni di prima.</div>")
      + "<div data-gv-corpo>" + gruppiVarHtml(gv, false) + "</div>"
      + barraVista("al-var", cats, "impatto")
      /* le righe le mette agganciaLunga: le prime che passano la ricerca, o tutte */
      + tbl(headV, [], "tal al-var-t") + "<div data-lunga-piu></div>" };
  };
  /* ANOMALIE DI PREZZO (D-175): righe del periodo a >= 20% dal prezzo tipico della loro serie, da escludere a mano */
  const ANOM_LIM = 100;
  const anomalie = M2.anomaliePrezzo(M2.range(0));
  const anomPuo = M2.puo("prezzi_base") && window.RIGA_ESCLUSE_OK !== false;
  const pcSegno = v => (v > 0 ? "+" : v < 0 ? "−" : "") + M2.nfmt(Math.abs(v) * 100, 0, 1) + "%";
  const anomRighe = tutti => (tutti ? anomalie : anomalie.slice(0, ANOM_LIM)).map(a => {
    const r = a.r, desc = r.descrizione || r.prodotto || "";
    return { c: [
      "<span class='p' style='white-space:nowrap'>" + esc(dIT(r.data)) + "</span>",
      "<b>" + esc(desc) + "</b>",
      "<span class='p'>" + esc(r.fornitore || "") + "</span>",
      "<b>" + M2.nfmt(a.p, 2, 2) + "</b> <span class='p sm'>€/" + esc(String(r.unita || "").toLowerCase()) + "</span>",
      M2.nfmt(a.med, 2, 2) + " <span class='p sm'>(" + num(a.n) + " acquisti)</span>",
      "<span class='pill " + (a.sc > 0 ? "r" : "g") + "'>" + pcSegno(a.sc) + "</span>"
        + (a.eMinimo ? " <span class='pill a' title='Questa riga è il valore più basso dei 12 mesi: è lei il benchmark'>è il benchmark</span>" : ""),
      a.bench != null ? M2.nfmt(a.bench, 2, 2) : "<span class='fl'>—</span>",
      (M2.linkFattura ? M2.linkFattura(r.sdi, desc) : "")
        + (anomPuo && r.sdi != null ? " <button type='button' class='sa-btn sa-esc' data-an-sdi='" + escA(String(r.sdi)) + "' data-an-desc='" + escA(desc)
          + "' data-an-cent='" + Math.round(Math.abs(r.totale) * 100) + "' title='Toglie dai prezzi solo questa riga: le altre righe della fattura restano'>Escludi riga</button>" : "")] };
  });
  const anomHead = ["Data", "Prodotto", "Fornitore", "Prezzo pagato", "Prezzo tipico", "Scostamento", "Benchmark €", ""];
  const anomTbl = tutti => tbl(anomHead, anomRighe(tutti), "tal al-anom-t");
  const anomPiu = tutti => anomalie.length > ANOM_LIM
    ? "<div class='sd sm' style='margin-top:8px'><button type='button' data-an-tutti style='font:inherit;font-size:13.5px;padding:4px 12px;"
      + "border:1px solid var(--acc);border-radius:5px;background:none;color:var(--acc);cursor:pointer'>"
      + (tutti ? "Mostra solo le prime " + num(ANOM_LIM) : "Mostra tutte le " + num(anomalie.length)) + "</button> "
      + (tutti ? "Si vedono tutte" : "Se ne vedono le prime " + num(ANOM_LIM) + " per scostamento, su " + num(anomalie.length)) + ".</div>" : "";
  h += sezApre("Anomalie di prezzo", num(anomalie.length) + (anomalie.length === 1 ? " riga" : " righe") + " ≥ " + M2.nfmt(M2.ANOM_SOGLIA * 100, 0, 0) + "% dal prezzo tipico", "al-anom")
    + "<div class='sd'>Righe del <b>periodo scelto</b> il cui prezzo si discosta di almeno <b>" + M2.nfmt(M2.ANOM_SOGLIA * 100, 0, 0)
    + "%</b> dal <b>prezzo tipico</b> dello stesso articolo dello stesso fornitore (la <b>mediana</b> degli ultimi 12 mesi, "
    + "con almeno " + num(M2.ANOM_MIN) + " acquisti; nella stessa unità). Serve a trovare i prezzi battuti male in fattura "
    + "(es. 0,15 € dove di solito costa 15 €): un prezzo troppo basso diventa il <b>benchmark</b> e falsa tutti i confronti. "
    + "<b>Non si toglie niente da sola</b>: un listino cambiato davvero è un’informazione. Se è un errore, «Escludi riga» "
    + "toglie dai prezzi solo quella riga (la spesa e le altre righe della fattura restano); si rimette dalla scheda dell’articolo. "
    + "Ordinate per scostamento.</div>"
    + (anomalie.length ? "<div data-an-corpo>" + anomTbl(false) + "<div data-an-piu>" + anomPiu(false) + "</div></div>"
      : "<div class='sd'><b>Nessuna anomalia nel periodo scelto.</b></div>")
    + "<div class='p sm' data-an-msg></div>"
    + SEZ_CHIUDE;
  const anomAggancia = () => {
    const sez = document.getElementById("al-anom");
    if (!sez) return;
    const corpo = sez.querySelector("[data-an-corpo]"), msg = sez.querySelector("[data-an-msg]");
    if (!corpo) return;
    let tutti = false;
    const dillo = t => { if (msg) msg.textContent = t; };
    const lega = () => {
      const b = sez.querySelector("[data-an-tutti]");
      if (b) b.onclick = () => { tutti = !tutti; corpo.innerHTML = anomTbl(tutti) + "<div data-an-piu>" + anomPiu(tutti) + "</div>"; lega(); };
      sez.querySelectorAll("[data-an-sdi]").forEach(b => { b.onclick = () => {
        sez.querySelectorAll("[data-an-sdi]").forEach(x => { x.disabled = true; });
        dillo("salvo…");
        fetch("/api/prezzi_base", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ riga_escluse: [{ sdi: b.dataset.anSdi, descrizione: b.dataset.anDesc, cent: Number(b.dataset.anCent), esclusa: true,
            motivo: "Anomalia di prezzo" }] }) })
          .then(r => {
            if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
            return r.json().then(j => ({ ok: r.ok && j && j.ok, j }));
          }).then(e => {
            if (!e.ok) throw new Error((e.j && e.j.errore) || "salvataggio non riuscito");
            M2.righeEscluseScritte(e.j.scritto);
            window.MEDUZA_RENDER();
          }).catch(err => {
            sez.querySelectorAll("[data-an-sdi]").forEach(x => { x.disabled = false; });
            dillo("⚠ non salvato: " + (err && err.message ? err.message : "errore"));
          });
      }; });
    };
    lega();
  };
  const nVar = () => num(nVarP) + " prodott" + (nVarP === 1 ? "o" : "i") + " nel periodo";
  h += sezApre("Alert", "ogni rialzo da +0,01 € nel periodo · si carica all'apertura", "al-aum")
    + "<div data-aum-corpo><div class='sd'>Si carica all'apertura…</div></div>" + SEZ_CHIUDE;
  /* «Prodotti che cambiano prezzo più spesso» (D-237, Walter 13/11): spostata qui da Fornitori, in attesa di una sistemazione definitiva.
     La tabella e il suo calcolo restano in views_fornitori.js (stesse serie dell'affidabilità), qui si monta soltanto la sezione. */
  const PI = window.MEDUZA_FORNITORI;
  if (PI && PI.prodottiInstabiliHtml) h += PI.prodottiInstabiliHtml(sezApre, SEZ_CHIUDE);
  if (a.length)
    h += sezApre("Tutte le variazioni di prezzo", "nel periodo scelto · si carica all'apertura", "al-var")
      + "<div data-var-corpo><div class='sd'>Si carica all'apertura…</div></div>" + SEZ_CHIUDE;

  return { html: h, after: function () {
    /* Popola il filtro nell'header: label + bottoni con conteggio opaco + nota. */
    const attBox = document.getElementById("al-att");
    const notaBox = document.getElementById("al-att-nota");
    if (attBox) {
      attBox.innerHTML = [["attivi", "Attivi", attivi.length],
                          ["dismessi", "Non pi\u00f9 attivi", dismessi.length],
                          ["tutti", "Tutti", tutte.length]]
        .map(x => "<button data-a='" + x[0] + "'" + (AL_ATT === x[0] ? " class='on'" : "") + ">"
          + x[1] + " <span style='opacity:.5;font-weight:400'>" + num(x[2]) + "</span></button>").join("");
      attBox.querySelectorAll("button").forEach(b => b.onclick = () => {
        AL_ATT = b.dataset.a; window.MEDUZA_RENDER();
      });
    }
    if (notaBox) {
      notaBox.innerHTML = (AL_ATT === "dismessi"
        ? "Ultimo acquisto <b>oltre " + num(GG) + " giorni</b> prima dell'ultima fattura ricevuta"
          + (M.attivo_riferimento ? " (<b>" + esc(M.attivo_riferimento) + "</b>)" : "")
          + ": su questi non c'\u00e8 niente da rinegoziare, servono a capire <b>a che prezzo eravamo "
          + "arrivati quando abbiamo smesso</b>."
        : AL_ATT === "tutti"
        ? "Attivi e dismessi insieme. I <b>" + num(dismessi.length) + "</b> non pi\u00f9 attivi gonfiano "
          + "il costo dei rialzi con merce che non si compra pi\u00f9: per decidere chi chiamare, usa <b>Attivi</b>."
        : "Comprati <b>almeno una volta</b> negli ultimi " + num(GG) + " giorni"
          + (M.attivo_riferimento ? " rispetto all'ultima fattura ricevuta (<b>"
              + esc(M.attivo_riferimento) + "</b>)" : "")
          + ". I <b>" + num(dismessi.length) + "</b> prodotti fermi da pi\u00f9 di un anno sono "
          + "nell'altra scheda: non sono stati buttati, sono un'altra domanda.")
        + " La soglia \u00e8 ancorata all'<b>ultima fattura</b>, non a oggi: cos\u00ec la stessa riga non "
        + "cambia scheda a mezzanotte senza che un dato sia cambiato.";
    }

    /* ---- ricerca in ogni sezione (04/10) e tabelle lunghe (D-098, D-100): ordinabili, il resto
       delle righe si disegna alla prima ricerca, ordinamento o «Mostra tutti» ---- */
    agganciaFiltri();
    for (const L of LUNGHE) agganciaLunga(L);
    bnAggancia();
    eaAggancia();
    anomAggancia();
    if (PI && PI.agganciaProdottiInstabili) PI.agganciaProdottiInstabili(document.getElementById("al-pi"));

    /* ---- «Alert»: si calcolano all'apertura, poi ordine e clic sui nomi lavorano sui dati in memoria. Aprire la sezione = aver visto l'alert del giorno ---- */
    const sezA = document.getElementById("al-aum");
    if (sezA) {
      const corpo = sezA.querySelector("[data-aum-corpo]");
      let ev = null;
      const visto = () => { const al = alertDelGiorno(); if (al) alSegna(al.d); alertAvviso(true); };
      const disegna = () => {
        corpo.innerHTML = aumentiHtml(ev);
        const nn = aumentiInPeriodo(ev).lista.length, m = sezA.querySelector(":scope > summary .sez-m");
        if (m) m.textContent = num(nn) + (nn === 1 ? " prodotto in aumento" : " prodotti in aumento");
      };
      sezA._carica = () => { if (!corpo || ev) return; ev = aumentiTutti(true); disegna(); visto(); };
      corpo.addEventListener("click", e => {
        const t = e.target.closest && e.target.closest("button");
        if (!t || !ev) return;
        if (t.dataset.aumOrd != null) {
          const i = Number(t.dataset.aumOrd);
          if (AUM.i === i) AUM.dir = -AUM.dir; else { AUM.i = i; AUM.dir = AUM_COL[i][1] === "txt" ? 1 : -1; }
          return disegna();
        }
        if (t.hasAttribute("data-aum-tutti")) { AUM.tutti = !AUM.tutti; return disegna(); }
        if (t.hasAttribute("data-aum-apri") && window.MEDUZA_APRI_ARTICOLO) {
          if (!window.MEDUZA_APRI_ARTICOLO({ prodotto: t.dataset.p, fornitore: t.dataset.f, unita: t.dataset.u })) { t.title = "Questo articolo non si trova fra gli articoli del periodo"; t.classList.add("sa-link-no"); }
        }
      });
      sezA.addEventListener("toggle", () => { if (sezA.open) sezA._carica(); });
      if (sezA.open) sezA._carica();
    }

    /* ---- «Tutte le variazioni di prezzo» al primo toggle aperto: calcolo, righe e barra, una volta per
       disegno della vista (dopo un cambio di periodo o di filtro la vista si rifa' da capo) ---- */
    const sezV = document.getElementById("al-var");
    if (sezV) {
      const corpo = sezV.querySelector("[data-var-corpo]");
      sezV._carica = () => {
        if (!corpo || corpo.dataset.fatto) return;
        corpo.dataset.fatto = "1";
        const cv = corpoVar();
        corpo.innerHTML = cv.html;
        agganciaFiltri(sezV);
        agganciaLunga(cv.lunga);
        /* il «Mostra tutti» dei gruppi: si rifa' solo il loro riquadro */
        const gvBox = sezV.querySelector("[data-gv-corpo]");
        if (gvBox) {
          let tuttiGv = false;
          gvBox.addEventListener("click", e => {
            const o = e.target.closest && e.target.closest("[data-gv-ord]");
            if (o) {
              const i = Number(o.dataset.gvOrd);
              if (GV_ORD.i === i) GV_ORD.dir = -GV_ORD.dir; else { GV_ORD.i = i; GV_ORD.dir = GV_COL[i][1] === "txt" ? 1 : -1; }
              gvBox.innerHTML = gruppiVarHtml(cv.gv, tuttiGv);
              return;
            }
            if (!e.target.closest || !e.target.closest("[data-gv-tutti]")) return;
            tuttiGv = !tuttiGv; gvBox.innerHTML = gruppiVarHtml(cv.gv, tuttiGv);
          });
        }
        const m = sezV.querySelector(":scope > summary .sez-m");
        if (m) m.textContent = nVar();
      };
      sezV.addEventListener("toggle", () => { if (sezV.open) sezV._carica(); });
      if (sezV.open) sezV._carica();
    }

    /* ---- ricerca unica (D-100): la stessa parola in ogni sezione; si aprono quelle che trovano ---- */
    const gq = document.getElementById("al-cerca"), gn = document.getElementById("al-cerca-n");
    if (gq) {
      const cerca = apri => {
        AL_CERCA = gq.value;
        const pieno = !!gq.value.trim();
        /* una parola da cercare carica anche le sezioni che si caricano all'apertura: senza, la ricerca
           salterebbe «Tutte le variazioni» senza dirlo */
        if (pieno) document.querySelectorAll("#s-alert .sez").forEach(s => { if (s._carica) s._carica(); });
        let n = 0, ns = 0;
        for (const box of document.querySelectorAll("#s-alert .al-filtro")) {
          const q = box.querySelector("[data-filtro-q]");
          if (!q) continue;
          if (q.value !== gq.value) { q.value = gq.value; if (q.oninput) q.oninput(); }
          const sz = box.closest(".sez");
          /* il benchmark disegna solo le categorie aperte: le righe trovate le conta lui */
          const vis = box._conta ? box._conta() : sz ? sz.querySelectorAll("[data-fq]:not([hidden])").length : 0;
          if (pieno && vis) { n += vis; ns++; if (apri) sz.open = true; }
        }
        if (gn) gn.textContent = !pieno ? "" : n ? num(n) + (n === 1 ? " riga" : " righe") + " in " + num(ns)
          + (ns === 1 ? " sezione" : " sezioni") : "nessun risultato";
      };
      gq.oninput = dopoLaDigitazione(() => cerca(true));      // D-116: quando si smette di scrivere
      if (AL_CERCA) cerca(false);
    }

    /* ---- logica confronto libero (03/10: vedi CFR_SEL in testa al modulo) ---- */
    (function () {
      const inp    = document.getElementById(cfrId + "-inp");
      const sug    = document.getElementById(cfrId + "-sug");
      const tags   = document.getElementById(cfrId + "-tags");
      const res    = document.getElementById(cfrId + "-res");
      const clr    = document.getElementById(cfrId + "-clr");
      const reset  = document.getElementById(cfrId + "-reset");
      if (!inp || !sug || !tags || !res) return;

      const idx = indiceConfronto(M2.range(0));
      const scelto = k => CFR_SEL.some(s => s.k === k);
      /* Il RIFERIMENTO e' la prima scelta: le differenze si leggono contro di lui, e solo
         nella sua stessa unita' (2 €/PZ contro 8 €/KG non e' una differenza di prezzo). */
      const rif = () => CFR_SEL[0] || null;
      const stessaUm = s => { const r = rif(); return !!r && s.unita === r.unita && r.unita !== M2.UM_ND; };
      const ROSSO = "rgba(220,53,53,0.16)", VERDE = "rgba(40,167,80,0.16)";
      /* un colore per articolo scelto, lo stesso nelle scelte, nella tabella e nel grafico */
      const COL_CFR = ["#58a6ff", "#f0883e", "#3fb950", "#d2a8ff", "#ff7b72", "#e3b341", "#39c5cf", "#f778ba"];
      const coloreCfr = i => COL_CFR[i % COL_CFR.length];
      const puntoCfr = i => "<span style='display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;"
        + "vertical-align:baseline;background:" + coloreCfr(i) + "'></span>";
      /* LA FATTURA DI UN PREZZO (D-103): il prezzo mostrato e' quello di una riga vera (rigaMediana), e
         la riga porta idSdi e numero. Clic = la fattura impaginata dall'XML, in una scheda nuova, con
         la riga evidenziata: la stessa di «📄 Apri» nella scheda di Articoli. Se quel giorno le fatture
         dello stesso articolo sono piu' d'una, le altre hanno un 📄 piccolo accanto, col loro prezzo. */
      const fatturaCfr = (q, s, testo) => {
        const r = q.r;
        if (!r || !r.sdi) return testo;
        return "<a href='" + escA(M2.urlFattura(r.sdi, r.descrizione || r.prodotto)) + "' target='_blank' rel='noopener noreferrer'"
          + " data-cfr-fatt title='" + escA("Apri la fattura del " + dIT(q.d) + (r.num ? " (n. " + r.num + ")" : "")
            + ": " + s.prodotto + ", " + s.fornitore) + "'"
          + " style='color:inherit;text-decoration:underline dotted;text-underline-offset:3px;white-space:nowrap'>" + testo + "</a>";
      };
      const altreFattureCfr = q => {
        const viste = new Set([q.r && q.r.sdi]);
        let h = "";
        for (const r of q.righe || []) {
          if (!r.sdi || viste.has(r.sdi)) continue;
          viste.add(r.sdi);
          h += " <a href='" + escA(M2.urlFattura(r.sdi, r.descrizione || r.prodotto)) + "' target='_blank' rel='noopener noreferrer'"
            + " data-cfr-fatt class='sm' title='" + escA("Altra fattura dello stesso giorno" + (r.num ? " (n. " + r.num + ")" : "")
              + ": " + eur(M2.prezzoUnit(r), 2)) + "' style='text-decoration:none'>📄</a>";
        }
        return h;
      };
      /* clic sul nome di un articolo (scelte, tabella, legenda): la sua scheda, la stessa di Articoli */
      const apriCfr = e => {
        const a = e.target.closest && e.target.closest("[data-cfr-apri]");
        if (!a) return;
        e.preventDefault();
        const s = CFR_SEL[+a.dataset.cfrApri];
        if (s && window.MEDUZA_APRI_ARTICOLO
            && !window.MEDUZA_APRI_ARTICOLO({ prodotto: s.prodotto, fornitore: s.fornitore, unita: s.unita }))
          a.title = "Nel periodo scelto questo articolo non ha acquisti: la scheda non si apre";
      };
      res.onclick = apriCfr;
      tags.onclick = apriCfr;

      function aggiornaTags() {
        tags.innerHTML = CFR_SEL.map((s, i) => {
          const x = idx.get(s.k), assente = !x || !x.righe.length, altraUm = i > 0 && !stessaUm(s);
          return "<span style='display:inline-flex;align-items:center;gap:4px;padding:3px 8px;"
            + "background:var(--panel2,#151b23);border:1px solid " + (altraUm ? "var(--bad)" : i === 0 ? "var(--acc)" : "var(--brd,#e5e7eb)") + ";"
            + "border-radius:14px;font-size:13.5px" + (assente ? ";opacity:.6" : "") + "'"
            + (assente ? " title='Nessun acquisto con prezzo nel periodo scelto: resta fra le scelte'" : "") + ">"
            + (i === 0 ? "<span class='pill' style='background:var(--acc);color:var(--su-acc,#06101d);font-size:11px'>riferimento</span>" : "")
            + puntoCfr(i) + "<b data-cfr-apri='" + i + "' title='Apri la scheda dell’articolo' style='cursor:pointer;"
            + "text-decoration:underline dotted;text-underline-offset:3px'>" + esc(s.prodotto) + "</b>"
            + "<span class='p' style='font-size:12.5px'>" + esc(s.fornitore) + " · </span>"
            + "<span style='font-size:12.5px" + (altraUm ? ";color:var(--bad);font-weight:700" : ";color:var(--tx3)") + "'>"
            + (altraUm ? "⚠ " : "") + "€/" + esc(s.unita) + "</span>"
            + (assente ? "<span class='pill m' style='font-size:11px'>nessun acquisto nel periodo</span>" : "")
            + "<button data-ri='" + i + "' title='Togli dal confronto' style='border:none;background:none;cursor:pointer;"
            + "color:var(--tx2);font-size:14.5px;padding:0 0 0 4px;line-height:1'>✕</button></span>";
        }).join("");
        tags.querySelectorAll("button[data-ri]").forEach(b => {
          b.onclick = () => { CFR_SEL.splice(+b.dataset.ri, 1); aggiornaTags(); aggiornaRis(); };
        });
      }

      /* Differenza contro il riferimento: rosso = costa di piu', verde = costa di meno. */
      function diffRif(p, pr) {
        const d = p - pr;
        if (Math.abs(d) < 0.0005) return { cls: "", bg: "", txt: "= riferimento" };
        const piu = d > 0;
        return { cls: piu ? "dn" : "up", bg: piu ? ROSSO : VERDE,
          txt: (piu ? "+" : "−") + eur(Math.abs(d), 2) + " (" + (piu ? "+" : "−") + num(Math.abs(d / pr * 100), 1) + "%) vs rif." };
      }

      /* ============ IL CONFRONTO, UNA RIGA PER OGNI DATA D'ACQUISTO (08/10, D-102) ============
         Com'era: una riga per ogni data in cui ALMENO UN articolo cambiava prezzo, e negli altri
         giorni il prezzo dell'articolo restava scritto (in grigio) accanto: con due articoli si
         leggeva una data sola con due prezzi, cioe' due fatture lo stesso giorno che non c'erano, e
         gli acquisti allo stesso prezzo sparivano dentro la tappa. Il cliente: «mostrare tutte le
         date del periodo, facendo risaltare a quale data appartiene quel prezzo».
         Ora: una riga per OGNI giorno in cui almeno uno degli articoli e' stato comprato; il
         prezzo sta solo nella colonna dell'articolo comprato quel giorno (col suo colore), le altre
         celle restano vuote. Il confronto col riferimento usa il suo prezzo di quel giorno o,
         se quel giorno non e' stato comprato, l'ultimo pagato prima, e lo dice con la data.
         Sotto, il grafico: le stesse date, in scala di tempo vera. */
      function aggiornaRis() {
        if (!CFR_SEL.length) { res.innerHTML = ""; return; }
        const r0 = rif();
        /* un punto per giorno d'acquisto, come il grafico di Articoli (prezziPerGiorno) */
        const punti = CFR_SEL.map(s => { const x = idx.get(s.k); return x && x.righe.length ? M2.prezziPerGiorno(x.righe) : []; });
        const date = [...new Set([].concat(...punti.map(pp => pp.map(q => q.d))))].sort();
        const perData = punti.map(pp => new Map(pp.map((q, j) => [q.d, { q, prima: j ? pp[j - 1] : null }])));
        /* il prezzo del riferimento a una data: quel giorno, o l'ultimo prima */
        const rifA = d => { let u = null; for (const q of punti[0]) { if (q.d > d) break; u = q; } return u; };
        const altre = CFR_SEL.filter((s, i) => i > 0 && !stessaUm(s));
        let h = "";
        if (altre.length || (r0.unita === M2.UM_ND && CFR_SEL.length > 1))
          h += "<div class='gapb' style='margin-bottom:10px'>⚠ <b>Unità diverse: queste differenze non si calcolano.</b> "
            + (r0.unita === M2.UM_ND
              ? "Il riferimento <b>" + esc(r0.prodotto) + "</b> non ha un'unità di misura in fattura."
              : "Il riferimento <b>" + esc(r0.prodotto) + "</b> è in <b>€/" + esc(r0.unita) + "</b>; "
                + altre.map(s => "<b>" + esc(s.prodotto) + "</b> in <b>€/" + esc(s.unita) + "</b>").join(", ") + ".")
            + " Un prezzo al pezzo e uno al chilo non sono confrontabili.</div>";
        if (CFR_SEL.length === 1)
          h += "<div class='sd'>Aggiungi un altro articolo: le differenze si leggono contro questo, il riferimento.</div>";
        if (!date.length)
          return void (res.innerHTML = h + "<div class='sd'>Nel periodo scelto gli articoli selezionati non hanno acquisti con un prezzo.</div>");

        h += "<div class='sd sm' style='margin-bottom:6px'><b>" + num(date.length) + (date.length === 1 ? " data" : " date")
          + " d'acquisto</b> dal " + esc(dIT(date[0])) + " al " + esc(dIT(date[date.length - 1]))
          + ". In ogni riga il prezzo c'è solo sotto l'articolo comprato quel giorno; le celle vuote sono giorni "
          + "in cui quell'articolo non è stato comprato. Clic sul nome di un articolo per aprirne la scheda.</div>";

        const th = "<th>Data</th>" + CFR_SEL.map((s, i) => {
          const altraUm = i > 0 && !stessaUm(s);
          return "<th" + (altraUm ? " style='color:var(--bad)'" : "") + ">" + puntoCfr(i)
            + "<a href='#' data-cfr-apri='" + i + "' title='Apri la scheda dell’articolo' style='color:inherit;"
            + "text-decoration:underline dotted;text-underline-offset:3px'>" + esc(s.prodotto) + "</a>"
            + "<div class='p sm'" + (altraUm ? " style='color:var(--bad);font-weight:700'" : "") + ">" + esc(s.fornitore)
            + " · " + (altraUm ? "⚠ " : "") + "€/" + esc(s.unita)
            + (i === 0 ? " · riferimento" : altraUm ? " · unità diversa dal riferimento" : "")
            + " · " + (punti[i].length ? num(punti[i].length) + (punti[i].length === 1 ? " acquisto" : " acquisti")
              : "nessun acquisto nel periodo") + "</div></th>";
        }).join("");
        const trs = date.map((d, ri) => "<tr" + (ri % 2 ? " style='background:var(--panel)'" : "") + ">"
          + "<td data-lab='Data' style='white-space:nowrap'><b>" + esc(dIT(d)) + "</b></td>"
          + perData.map((m, i) => {
            const lab = " data-lab='" + esc(CFR_SEL[i].prodotto) + "'";
            const c = m.get(d);
            if (!c) return "<td" + lab + " data-cfr-vuota><span class='p' style='opacity:.3'>·</span></td>";
            /* la freccia: rispetto all'acquisto precedente dello STESSO articolo */
            let freccia = "";
            if (c.prima && Math.abs(c.q.p - c.prima.p) >= 0.0005) {
              const su = c.q.p > c.prima.p;
              freccia = " <span class='" + (su ? "dn" : "up") + "' title='rispetto all’acquisto del " + esc(dIT(c.prima.d)) + ": "
                + (su ? "+" : "−") + num(Math.abs((c.q.p - c.prima.p) / c.prima.p * 100), 1) + "%'>" + (su ? "▲" : "▼") + "</span>";
            }
            let sotto = "", bg = "";
            const cr = i > 0 && stessaUm(CFR_SEL[i]) ? rifA(d) : null;
            if (cr) {
              const x = diffRif(c.q.p, cr.p);
              sotto = "<div class='sm" + (x.cls ? " " + x.cls : "") + "' style='font-weight:600'>" + x.txt
                + (cr.d !== d ? " <span class='p' style='font-weight:400'>del " + esc(dIT(cr.d)) + "</span>" : "") + "</div>";
              bg = x.bg;
            }
            return "<td" + lab + " style='border-left:3px solid " + coloreCfr(i) + (bg ? ";background:" + bg : "") + "'>"
              + fatturaCfr(c.q, CFR_SEL[i], "<b>" + eur(c.q.p, 2) + "</b> 📄") + altreFattureCfr(c.q) + freccia
              + sotto + "</td>";
          }).join("") + "</tr>").join("");
        /* in fondo: il prezzo medio del periodo (spesa / quantita'), anche lui contro il riferimento */
        const medio = s => { const x = idx.get(s.k); if (!x || !x.righe.length) return null;
          let t = 0, q = 0; for (const r of x.righe) { t += r.totale; q += r.qty; } return q ? t / q : null; };
        const m0 = medio(r0);
        const tf = "<tr><td data-lab=''><b>Prezzo medio nel periodo</b></td>" + CFR_SEL.map((s, i) => {
          const p = medio(s), lab = " data-lab='" + esc(s.prodotto) + "'";
          if (p == null) return "<td" + lab + "><span class='p'>—</span></td>";
          let sotto = "", bg = "";
          if (i > 0 && stessaUm(s) && m0 != null) {
            const x = diffRif(p, m0);
            sotto = "<div class='sm" + (x.cls ? " " + x.cls : "") + "' style='font-weight:600'>" + x.txt + "</div>";
            bg = x.bg;
          }
          return "<td" + lab + (bg ? " style='background:" + bg + "'" : "") + "><b>" + eur(p, 2) + "</b>" + sotto + "</td>";
        }).join("") + "</tr>";
        /* il grafico: solo gli articoli nell'unita' del riferimento (un €/PZ su una scala di €/KG mente) */
        const inGraf = CFR_SEL.map((s, i) => i === 0 || stessaUm(s));
        const fuori = CFR_SEL.filter((s, i) => !inGraf[i]);
        res.innerHTML = h + "<div class='tw'><table class='rsp cfr-t'><thead><tr>" + th + "</tr></thead><tbody>" + trs
          + "</tbody><tfoot>" + tf + "</tfoot></table></div>"
          + "<div class='sd sm' style='margin-top:6px'><span class='dn'>■ Rosso</span> = costa di più, "
          + "<span class='up'>■ verde</span> = costa di meno, rispetto al <b>riferimento</b> (la prima scelta) quel giorno "
          + "o, se quel giorno non è stato comprato, al suo ultimo prezzo prima (scritto fra parentesi); solo nella stessa "
          + "unità. Freccia <span class='dn'>▲</span><span class='up'>▼</span>: rispetto all'acquisto precedente dello "
          + "stesso articolo. Clic su un prezzo (📄): si apre la fattura di quel giorno, con la riga evidenziata.</div>"
          + "<div style='margin:16px 0 4px;font-size:13.5px;font-weight:600;color:var(--tx2);letter-spacing:.04em'>"
          + "ANDAMENTO DEI PREZZI · €/" + esc(r0.unita === M2.UM_ND ? "UM n.d." : r0.unita) + "</div>"
          /* la legenda SOPRA il grafico (D-131): si legge prima di guardare le linee */
          + "<div data-cfr-leg style='display:flex;gap:14px;flex-wrap:wrap;margin:0 0 6px;font-size:13.5px'>"
          + CFR_SEL.map((s, i) => inGraf[i] && punti[i].length ? "<span>" + puntoCfr(i)
            + "<a href='#' data-cfr-apri='" + i + "' style='color:inherit;text-decoration:underline dotted;text-underline-offset:3px'>"
            + esc(s.prodotto) + "</a> <span class='p'>" + esc(s.fornitore) + "</span></span>" : "").join("") + "</div>"
          + "<div style='position:relative'><canvas id='" + cfrId + "-graf' style='width:100%;display:block'></canvas>"
          + "<div id='" + cfrId + "-gtt' style='display:none;position:absolute;pointer-events:none;"
          + "background:var(--panel2,#151b23);border:1px solid var(--brd,#e5e7eb);border-radius:6px;padding:5px 10px;"
          + "font-size:13.5px;white-space:nowrap;z-index:10'></div></div>"
          + (fuori.length ? "<div class='sd sm' style='margin-top:4px'>Fuori dal grafico perché in un'altra unità: "
            + fuori.map(s => "<b>" + esc(s.prodotto) + "</b> (€/" + esc(s.unita) + ")").join(", ") + ".</div>" : "")
          + "<div class='sd sm' style='margin-top:4px'>Un punto per ogni giorno d'acquisto, alla sua data vera: la "
          + "distanza fra due punti è il tempo passato. Passa sopra un punto per data, prezzo e fornitore; "
          + "clic sul punto per aprire la fattura di quel giorno.</div>";
        graficoCfr(punti, inGraf);
      }

      /* Il grafico del confronto: tempo in ascissa (in scala vera), prezzo in ordinata; un colore per
         articolo, lo stesso della tabella. Si ridisegna da solo al cambio di tema (__ridisegna). */
      function graficoCfr(punti, inGraf) {
        const cv = document.getElementById(cfrId + "-graf"), tt = document.getElementById(cfrId + "-gtt");
        if (!cv) return;
        const serie = punti.map((pp, i) => ({ i, pp })).filter(o => inGraf[o.i] && o.pp.length);
        if (!serie.length) return;
        const tm = d => new Date(d + "T12:00:00").getTime();
        let t0 = Infinity, t1 = -Infinity, vmin = Infinity, vmax = -Infinity;
        for (const o of serie) for (const q of o.pp) {
          const x = tm(q.d);
          if (x < t0) t0 = x; if (x > t1) t1 = x;
          if (q.p < vmin) vmin = q.p; if (q.p > vmax) vmax = q.p;
        }
        if (t1 - t0 < 864e5) { t0 -= 3 * 864e5; t1 += 3 * 864e5; }
        if (vmax - vmin < 1e-9) { const d = Math.max(vmax * 0.05, 0.01); vmin -= d; vmax += d; }
        /* passo "tondo" (1, 2, 2,5, 5 per una potenza di 10) e quattro o cinque tacche, come Articoli */
        const pad = (vmax - vmin) * 0.08, lo0 = Math.max(0, vmin - pad), hi0 = vmax + pad;
        let passo = 0, tacche = 4, dec = 2, lo = lo0;
        for (let e = Math.floor(Math.log10((hi0 - lo0) / 5)), k = 0; !passo && k < 12; e++, k++)
          for (const m of [1, 2, 2.5, 5]) {
            const st = m * Math.pow(10, e), a = Math.floor(lo0 / st + 1e-9) * st;
            const q = a + 4 * st >= hi0 - 1e-12 ? 4 : a + 5 * st >= hi0 - 1e-12 ? 5 : 0;
            if (q) { passo = st; tacche = q; lo = a; dec = 2; break; }
          }
        if (!passo) { passo = (hi0 - lo0) / 4; lo = lo0; }
        const hi = lo + tacche * passo;
        const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = 240;
        const pl = 58, pr = 14, pt = 12, pb = 30, iw = W - pl - pr, ih = H - pt - pb;
        const X = d => pl + (tm(d) - t0) / (t1 - t0) * iw, Y = v => pt + ih - (v - lo) / (hi - lo) * ih;
        const c = cv.getContext("2d");
        const dipingi = function () {
          cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + "px"; c.scale(dpr, dpr);
          c.strokeStyle = M2.colTema("--cv-griglia", "#232c37"); c.fillStyle = M2.colTema("--cv-testo", "#6b7885");
          c.font = "11px -apple-system,Segoe UI,sans-serif"; c.lineWidth = 1;
          for (let g = 0; g <= tacche; g++) {
            const v = lo + passo * g, y = Math.round(Y(v)) + .5;
            c.beginPath(); c.moveTo(pl, y); c.lineTo(W - pr, y); c.stroke();
            c.textAlign = "right"; c.textBaseline = "middle";
            c.fillText(v.toLocaleString("it-IT", { minimumFractionDigits: dec, maximumFractionDigits: dec }), pl - 6, y);
          }
          /* sei date in ascissa, in scala di tempo */
          c.textAlign = "center"; c.textBaseline = "top";
          for (let k = 0; k <= 5; k++) {
            const x = pl + iw * k / 5, d = new Date(t0 + (t1 - t0) * k / 5);
            const z = n => String(n).padStart(2, "0");
            c.fillText(z(d.getDate()) + "/" + z(d.getMonth() + 1) + "/" + String(d.getFullYear()).slice(2), x, pt + ih + 8);
          }
          for (const o of serie) {
            c.strokeStyle = coloreCfr(o.i); c.fillStyle = coloreCfr(o.i); c.lineWidth = o.i === 0 ? 2.5 : 2;
            c.beginPath();
            o.pp.forEach((q, j) => j ? c.lineTo(X(q.d), Y(q.p)) : c.moveTo(X(q.d), Y(q.p)));
            c.stroke();
            for (const q of o.pp) { c.beginPath(); c.arc(X(q.d), Y(q.p), 3.5, 0, Math.PI * 2); c.fill(); }
          }
        };
        dipingi();
        cv.__ridisegna = dipingi;
        /* il punto piu' vicino al puntatore (entro 14 px): data, articolo, prezzo, fornitore */
        const vicino = e => {
          const b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top;
          let best = null, bd = 14 * 14;
          for (const o of serie) for (const q of o.pp) {
            const dx = X(q.d) - mx, dy = Y(q.p) - my, dd = dx * dx + dy * dy;
            if (dd < bd) { bd = dd; best = { o, q }; }
          }
          return best;
        };
        /* clic su un punto: la fattura di quel giorno, in una scheda nuova (D-103) */
        cv.onclick = e => {
          const best = vicino(e), sdi = best && best.q.r && best.q.r.sdi;
          if (sdi) window.open(M2.urlFattura(sdi, best.q.r.descrizione || best.q.r.prodotto), "_blank", "noopener");
        };
        cv.onmousemove = e => {
          const best = vicino(e);
          cv.style.cursor = best && best.q.r && best.q.r.sdi ? "pointer" : "";
          if (!tt) return;
          if (!best) { tt.style.display = "none"; return; }
          const s = CFR_SEL[best.o.i];
          /* 08/10: solo colore, data e prezzo; il nome lo dice il colore, con la legenda sotto */
          tt.innerHTML = puntoCfr(best.o.i) + "<b>" + esc(dIT(best.q.d)) + " · " + eur(best.q.p, 2) + "/" + esc(s.unita) + "</b>"
            + (best.q.r && best.q.r.sdi ? "<div class='p sm'>📄 Fattura - clic per aprire</div>" : "");
          tt.style.display = "block";
          tt.style.left = Math.min(Math.max(0, X(best.q.d) - 60), Math.max(0, W - 260)) + "px";
          tt.style.top = Math.max(0, Y(best.q.p) - 34) + "px";
        };
        cv.onmouseleave = () => { if (tt) tt.style.display = "none"; };
      }

      /* La lista sotto la barra: TUTTI gli articoli che corrispondono, a blocchi di CFR_PAGINA
         che si aggiungono scorrendo (nessuno si perde, il telefono non disegna 3.000 righe).
         Le scelte gia' fatte stanno in cima, segnate. */
      let hits = [], mostrati = 0;
      function riga(x, i) {
        const gia = scelto(x.k);
        return "<div data-i='" + i + "' style='padding:7px 12px;cursor:pointer;"
          + "border-bottom:1px solid var(--brd,#e5e7eb)" + (gia ? ";background:var(--panel);color:var(--tx2)" : "") + "'>"
          + "<div style='font-weight:600;font-size:14.5px'>" + (gia ? "✓ " : "") + esc(x.prodotto) + "</div>"
          + "<div class='p sm'>" + (gia ? "già nel confronto · " : "") + esc(x.fornitore) + " · €/" + esc(x.unita)
          + (x.categoria ? " · " + esc(x.categoria) + (x.sottocategoria ? " › " + esc(x.sottocategoria) : "") : "")
          + " · " + num(x.n) + (x.n === 1 ? " acquisto" : " acquisti") + ", " + eur(x.tot) + "</div></div>";
      }
      function altri() {
        const fine = Math.min(hits.length, mostrati + CFR_PAGINA);
        sug.insertAdjacentHTML("beforeend", hits.slice(mostrati, fine).map((x, j) => riga(x, mostrati + j)).join(""));
        mostrati = fine;
      }
      const selCat = document.getElementById(cfrId + "-cat");
      if (selCat) {
        selCat.innerHTML = opzioniCategorie([...idx.values()].map(x => ({ cat: x.categoria || "Non classificato", sub: x.sottocategoria })),
          CFR_CAT, "Tutte le categorie");
        if (selCat.value !== CFR_CAT) CFR_CAT = "";
        selCat.onchange = () => { CFR_CAT = selCat.value; aggiornaSug(inp.value); if (CFR_CAT) inp.focus(); };
      }
      function aggiornaSug(q) {
        const tutti = cercaConfronto(idx, q, CFR_CAT);
        const gia = tutti.filter(x => scelto(x.k));
        hits = gia.concat(tutti.filter(x => !scelto(x.k)));
        if (!String(q || "").trim() && !CFR_CAT) { sug.style.display = "none"; return; }
        /* Conteggio e scelte gia' fatte FERMI in cima alla lista (06/10): scorrendo gli altri
           articoli resta sotto gli occhi cosa si sta gia' confrontando. Bordo viola per
           staccarle dai risultati; un tetto d'altezza, altrimenti con molte scelte il blocco
           fermo riempirebbe la tendina e non si scorrerebbe piu' niente. Sono il prefisso di
           `hits`, quindi i data-i restano quelli giusti e la paginazione riparte dopo di loro. */
        sug.innerHTML = "<div style='position:sticky;top:0;z-index:1;background:" + SUG_PIENO + "'>"
          + "<div class='p sm' style='padding:6px 12px;border-bottom:1px solid var(--brd,#e5e7eb)'>"
          + (hits.length ? num(hits.length) + (hits.length === 1 ? " articolo" : " articoli") + " nel periodo scelto"
            : "Nessun articolo acquistato nel periodo scelto corrisponde") + "</div>"
          + (gia.length ? "<div style='margin:6px 8px;border:2px solid var(--acc2,#bc8cff);border-radius:6px;"
            + "max-height:120px;overflow-y:auto'>" + gia.map((x, i) => riga(x, i)).join("") + "</div>" : "")
          + "</div>";
        mostrati = gia.length;
        altri();
        sug.scrollTop = 0;
        sug.style.display = "block";
      }
      sug.onscroll = () => { if (mostrati < hits.length && sug.scrollTop + sug.clientHeight >= sug.scrollHeight - 40) altri(); };
      sug.onmousedown = e => {
        const el = e.target.closest ? e.target.closest("[data-i]") : null;
        if (!el) return;
        e.preventDefault();
        const x = hits[+el.dataset.i];
        if (x && !scelto(x.k)) CFR_SEL.push({ k: x.k, prodotto: x.prodotto, fornitore: x.fornitore, unita: x.unita });
        inp.value = CFR_Q = "";
        sug.style.display = "none";
        aggiornaTags();
        aggiornaRis();
      };

      inp.oninput = () => { CFR_Q = inp.value; aggiornaSug(inp.value); };
      inp.onblur  = () => setTimeout(() => { sug.style.display = "none"; }, 150);
      inp.onfocus = () => { if (inp.value || CFR_CAT) aggiornaSug(inp.value); };
      if (clr) clr.onclick = () => { inp.value = CFR_Q = ""; sug.style.display = "none"; };
      if (reset) reset.onclick = () => {
        CFR_SEL.length = 0; aggiornaTags(); aggiornaRis(); inp.value = CFR_Q = "";
      };
      inp.value = CFR_Q;
      /* la scelta di prima, ridisegnata sul periodo nuovo */
      aggiornaTags();
      aggiornaRis();
    }());

  }};
};
})();
