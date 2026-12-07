/* MEDUZA — Prezzi nel riquadro di macro e categoria: il confronto col periodo precedente (D-154).
 *
 * Richiesta del cliente (19/10): «nel riquadro delle macro aree far confronto speculare della variazione del
 * prezzo della categoria rispetto al range temporale precedente, con un grafico dell'andamento percentuale».
 * Il calcolo sta in app.js (`pvPrepara`, `pvDi`: un paniere fisso di articoli comprati in tutti e due i periodi,
 * perche' un prezzo medio di categoria non esiste: chili, pezzi e litri non si sommano). Qui si disegna:
 *   · un segnaposto nel riquadro della macro e di ogni categoria, riempito all'apertura (nessun costo finche'
 *     il riquadro e' chiuso);
 *   · il segno «prezzi ▲ +3,2%» nella riga della macro, dove stava la quantita' (D-154: non serviva);
 *   · il pannello: il numero grosso, da cosa e' fatto, il grafico, gli articoli che pesano di piu', la tabella.
 *
 * IL GRAFICO. Due linee sulla stessa scala, in % rispetto al prezzo medio che gli stessi articoli avevano nel
 * periodo precedente: quella attuale (arancio, piena) e quella del periodo precedente (blu, tratteggiata, che
 * oscilla attorno allo zero). Un intervallo ogni punto; mouse, tocco e frecce mostrano i due valori e le due
 * date. Sotto, «Variazioni prodotti» (D-170): i prodotti il cui prezzo e' salito nel periodo, ognuno apre la sua scheda.
 * Colori validati con il validatore della palette (scuro e chiaro, CVD e visione normale).
 */
(function () {
"use strict";
const M = window.MEDUZA;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA, num, eur, dIT } = M;

/* Solo le macro della merce: un canone o una bolletta non hanno «un prezzo piu' alto» nello stesso senso (D-098) */
const eleggibile = macro => M.MACRO_BENCH.has(M.famMacro(macro));
const prep = () => M.pvPrepara(M.range(0), M.range(1), true);

/* D-263 (Walter, 17/11): sotto lo 0,5% una variazione non si mostra: e' rumore, non un movimento di prezzo. Vale per il segno nella riga, il numero grosso, i punti del
   grafico (a 0%, con il valore vero nel suggerimento) e gli elenchi «Pesano di piu'» e «Variazioni prodotti». */
const SOGLIA = 0.5;
const MENO = "−";
const sg = (v, dec) => (v > SOGLIA ? "+" : v < -SOGLIA ? MENO : "") + num(Math.abs(v), dec == null ? 1 : dec) + "%";
const freccia = v => (v > SOGLIA ? "▲" : v < -SOGLIA ? "▼" : "·");
/* prezzi su = male (rosso), prezzi giu' = bene (verde): come i prezzi del resto dell'app */
const cls = v => (v > SOGLIA ? "dn" : v < -SOGLIA ? "up" : "fl");
const f1 = v => v.toFixed(1);

function segnaposto(tipo, k) {
  return "<div class='pz' data-pz='" + tipo + "' data-pz-k='" + escA(k) + "'></div>";
}

/* Il segno nella riga della macro: il numero, e nel suggerimento da cosa e' fatto */
function badge(tipo, k) {
  if (!M.VEDE_TOT) return "";
  const P = prep();
  if (!P) return "";
  const s = M.pvSintesi(P, tipo, k);
  if (s.delta == null) return "";
  const quota = s.spTot > 0 ? Math.round(s.spConf / s.spTot * 100) : 0;
  return "<span class='pz-b " + cls(s.delta) + "' title='" + escA("Prezzi degli stessi " + num(s.nConf)
    + (s.nConf === 1 ? " articolo" : " articoli") + " comprati in tutti e due i periodi (" + quota
    + "% della spesa), rispetto " + M.nomePrec()) + "'>prezzi " + freccia(s.delta) + " " + sg(s.delta)
    + " <span class='pz-bq'>rispetto " + esc(M.nomePrec()) + "</span></span>";
}

/* Un passo "tondo" (1, 2, 2,5, 5 per una potenza di 10) */
function passo(grezzo) {
  const p = Math.pow(10, Math.floor(Math.log10(grezzo))), m = grezzo / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

/* Con l'anno (gg/mm/aaaa): a 12 mesi o piu' «16/10» e «15/10» sembrerebbero due giorni consecutivi, e invece sono di anni diversi */
function periodo(da, a) { return da === a ? dIT(da) : dIT(da) + "–" + dIT(a); }

function grafico(box, R) {
  const B = R.bucket, nb = B.length;
  const W = Math.max(300, box.clientWidth || 640), H = 196, ML = 48, MR = 14, MT = 12, MB = 26;
  const iw = W - ML - MR, ih = H - MT - MB;
  let lo = 0, hi = 0;
  const vp = v => (Math.abs(v) < SOGLIA ? 0 : v);                       // D-263: sotto lo 0,5% il punto sta sullo zero (il suggerimento dice il valore vero)
  for (const b of B) for (const s of [b.att, b.prec]) if (s) { if (vp(s.v) < lo) lo = vp(s.v); if (vp(s.v) > hi) hi = vp(s.v); }
  if (hi - lo < 2) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.12;
  lo -= pad; hi += pad;
  const st = passo((hi - lo) / 4);
  const t0 = Math.floor(lo / st) * st, t1 = Math.ceil(hi / st) * st;
  const Y = v => MT + ih - (v - t0) / (t1 - t0) * ih;
  const X = k => ML + (k + 0.5) / nb * iw;
  const dec = st < 1 ? 1 : 0;
  let g = "";
  for (let t = t0; t <= t1 + st / 2; t += st) {
    const v = Math.abs(t) < st / 1000 ? 0 : t, y = Math.round(Y(v)) + 0.5;
    g += "<line class='g" + (v === 0 ? " z" : "") + "' x1='" + ML + "' x2='" + (W - MR) + "' y1='" + y + "' y2='" + y + "'/>"
      + "<text x='" + (ML - 7) + "' y='" + y + "' text-anchor='end' dominant-baseline='middle'>" + esc(v === 0 ? "0%" : sg(v, dec)) + "</text>";
  }
  const mid = Math.floor((nb - 1) / 2);
  g += "<text x='" + f1(ML) + "' y='" + (H - 7) + "' text-anchor='start'>" + esc(M.dLabel(B[0].da)) + "</text>"
    + (nb > 2 ? "<text x='" + f1(X(mid)) + "' y='" + (H - 7) + "' text-anchor='middle'>" + esc(M.dLabel(B[mid].da)) + "</text>" : "")
    + "<text x='" + f1(W - MR) + "' y='" + (H - 7) + "' text-anchor='end'>" + esc(M.dLabel(B[nb - 1].a)) + "</text>";
  const linea = key => {
    let d = "", giu = false;
    B.forEach((b, k) => {
      const s = b[key];
      if (!s) { giu = false; return; }
      d += (giu ? "L" : "M") + f1(X(k)) + "," + f1(Y(vp(s.v))); giu = true;
    });
    return d;
  };
  const punti = key => B.map((b, k) => b[key]
    ? "<circle class='dot " + key + "' data-k='" + k + "' cx='" + f1(X(k)) + "' cy='" + f1(Y(vp(b[key].v))) + "' r='4'/>" : "").join("");
  const nAtt = B.filter(b => b.att).length;
  box.innerHTML = "<svg class='pz-svg' viewBox='0 0 " + W + " " + H + "' width='100%' tabindex='0' role='img'"
    + " aria-label='" + escA("Prezzi nel periodo, in percentuale sul prezzo medio del periodo precedente: " + nAtt
      + " intervalli con acquisti. Frecce sinistra e destra per scorrerli.") + "'>"
    + g + "<path class='ln prec' d='" + linea("prec") + "'/><path class='ln att' d='" + linea("att") + "'/>"
    + "<line class='xh' hidden y1='" + MT + "' y2='" + (MT + ih) + "'/>"
    + punti("prec") + punti("att")
    + "<rect class='hit' x='" + ML + "' y='" + MT + "' width='" + iw + "' height='" + ih + "' fill='transparent'/></svg>"
    + "<div class='pz-tip' role='status' hidden></div>";
  const svg = box.querySelector("svg"), tip = box.querySelector(".pz-tip"), xh = svg.querySelector(".xh");
  let cur = -1;
  const riga = (chiave, lab, s, da, a) => {
    const r = document.createElement("div");
    r.className = "tr";
    const k = document.createElement("i"); k.className = "k " + chiave; r.appendChild(k);
    const v = document.createElement("b"); v.textContent = s ? sg(s.v) : "—"; r.appendChild(v);
    const t = document.createElement("span");
    t.textContent = lab + " · " + periodo(da, a) + (s ? " · " + num(s.n) + (s.n === 1 ? " articolo" : " articoli") : " · nessun acquisto");
    r.appendChild(t);
    return r;
  };
  const mostra = k => {
    cur = k;
    svg.querySelectorAll(".dot.on").forEach(c => c.classList.remove("on"));
    if (k < 0) { tip.hidden = true; xh.setAttribute("hidden", ""); return; }
    const b = B[k];
    svg.querySelectorAll(".dot[data-k='" + k + "']").forEach(c => c.classList.add("on"));
    tip.textContent = "";
    tip.appendChild(riga("att", "Attuale", b.att, b.da, b.a));
    tip.appendChild(riga("prec", "Precedente", b.prec, b.pda, b.pa));
    tip.hidden = false;
    const x = X(k);
    xh.setAttribute("x1", f1(x)); xh.setAttribute("x2", f1(x)); xh.removeAttribute("hidden");
    const bw = box.clientWidth || W, px = x * bw / W, w = tip.offsetWidth || 220;
    tip.style.left = Math.max(0, px + 14 + w > bw ? px - w - 14 : px + 14) + "px";
    tip.style.top = "4px";
  };
  const sotto = e => {
    const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) * (r.width ? W / r.width : 1);
    return Math.max(0, Math.min(nb - 1, Math.floor((x - ML) / iw * nb)));
  };
  svg.addEventListener("pointermove", e => { if (e.pointerType !== "touch") mostra(sotto(e)); });
  svg.addEventListener("pointerdown", e => mostra(sotto(e)));
  svg.addEventListener("pointerleave", e => { if (e.pointerType !== "touch") mostra(-1); });
  svg.addEventListener("blur", () => mostra(-1));
  const fuori = e => { if (!svg.isConnected) document.removeEventListener("pointerdown", fuori); else if (!svg.contains(e.target)) mostra(-1); };
  document.addEventListener("pointerdown", fuori);
  svg.addEventListener("keydown", e => {
    if (e.key === "Escape") { mostra(-1); return; }
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    mostra(e.key === "Home" ? 0 : e.key === "End" ? nb - 1
      : Math.max(0, Math.min(nb - 1, (cur < 0 ? (e.key === "ArrowRight" ? -1 : nb) : cur) + (e.key === "ArrowRight" ? 1 : -1))));
  });
}

/* Riempie il segnaposto di una macro o di una categoria, una volta sola per disegno */
function riempi(ph) {
  ph.dataset.fatto = "1";
  const tipo = ph.dataset.pz, k = ph.dataset.pzK;
  /* D-261: il confronto sta dentro `.pz-corpo`, sotto il pulsante che lo apre; `ph` d'ora in poi e' quel corpo */
  ph = ph.querySelector(".pz-corpo") || ph;
  const P = prep();
  const tit = "<div class='pz-h'><span class='pz-t'>Prezzi rispetto " + esc(M.nomePrec()) + "</span>";
  if (!P) {
    ph.innerHTML = tit + "</div><div class='pz-s'>Non c’è un periodo precedente da confrontare: succede con «Tutto», "
      + "o quando il periodo precedente cadrebbe prima dell’inizio dei dati.</div>";
    return;
  }
  const R = M.pvDi(P, tipo === "m" ? (a => a.macro === k) : (a => a.cat === k), true);
  if (R.delta == null) {
    ph.innerHTML = tit + "</div><div class='pz-s'>Nessun articolo di " + esc(k) + " è stato comprato in tutti e due i periodi "
      + "(" + esc(periodo(P.w.from, P.w.to)) + " e " + esc(periodo(P.wp.from, P.wp.to)) + "): niente da confrontare. "
      + (R.nArt ? num(R.nArt) + (R.nArt === 1 ? " articolo comprato" : " articoli comprati") + " solo nel periodo attuale." : "") + "</div>";
    return;
  }
  const quota = R.spTot > 0 ? Math.round(R.spConf / R.spTot * 100) : 0;
  const parziale = P.wp.gg < P.w.gg;
  const fuoriN = R.nArt - R.nConf;
  /* il maggior costo a parità di quantità: quanto si è speso in più (o in meno) di quanto si sarebbe speso ai prezzi di allora */
  const eur0 = R.extra == null || Math.abs(R.extra) < 0.5 ? ""
    : " · rispetto ai prezzi di allora hai speso " + M.totCat("<b>" + esc(eur(Math.abs(R.extra))) + "</b>") + (R.extra > 0 ? " in più" : " in meno");
  /* ogni prodotto e' un pulsante che apre la sua scheda (D-170): i dati per ritrovarlo stanno negli attributi */
  const nomeP = m => "<button type='button' class='pz-p' data-pz-prod='" + escA(m.nome) + "' data-pz-forn='" + escA(m.fornitore)
    + "' data-pz-um='" + escA(m.unita === M.UM_ND ? "" : m.unita) + "' data-pz-desc='" + escA(m.desc) + "' title='Apri la scheda del prodotto'>" + esc(m.nome) + "</button>";
  const piccola = m => Math.abs(m.pct) < SOGLIA;                       // D-263
  const mov = R.mov.filter(m => !piccola(m)).map(m => "<li>" + nomeP(m) + " <span class='pz-f'>" + esc([m.desc, m.fornitore, m.unita === M.UM_ND ? "" : "€/" + m.unita].filter(Boolean).join(" · ")) + "</span> "
    + "<span class='" + cls(m.pct) + "'>" + freccia(m.pct) + " " + sg(m.pct) + "</span> <span class='pz-f'>"
    + (m.extra > 0 ? "+" : MENO) + esc(eur(Math.abs(m.extra))) + "</span></li>").join("");
  /* VARIAZIONI PRODOTTI: chi ha fatto salire il prezzo nel periodo. Il costo in piu' e' una somma di categoria
     (mascherata senza «Totali per categoria», D-129); il prezzo prima → dopo e la % sono del singolo prodotto. */
  const SAL_MAX = 15, sal = (R.salite || []).filter(m => !piccola(m));
  const rigaSal = m => "<li>" + nomeP(m) + " <span class='pz-f'>" + esc([m.desc, m.fornitore].filter(Boolean).join(" · ")) + "</span> "
    + "<span class='dn'>▲ " + sg(m.pct) + "</span> <span class='pz-f'>" + esc(eur(m.p0, 2)) + " → " + esc(eur(m.p1, 2))
    + (m.unita === M.UM_ND ? "" : " €/" + esc(m.unita)).replace(/^ €\/(.*)$/, " /$1") + " · " + M.totCat("+" + esc(eur(m.extra))) + "</span></li>";
  /* Ordine della lista: si cambia cliccando il nome della colonna (prodotto, % variazione, costo in piu'). Di partenza le %
     salite di piu'. Senza «Totali per categoria» il costo e' mascherato (D-129): ordinarci sopra ne rivelerebbe i valori. */
  const COLONNE = [["prod", "Prodotto", 1], ["pct", "% variazione", -1], ["extra", "Costo in più", -1]];
  const ord = ph._pzOrd || (ph._pzOrd = { k: "pct", d: -1 });
  const CONFRONTO = {
    prod: (x, y) => String(x.nome).localeCompare(String(y.nome), "it", { sensitivity: "base" }),
    pct: (x, y) => x.pct - y.pct,
    extra: (x, y) => x.extra - y.extra };
  const ordinate = () => sal.slice().sort((x, y) => ord.d * CONFRONTO[ord.k](x, y) || y.extra - x.extra);
  const testaSal = () => "<div class='pz-vh' role='group' aria-label='Ordina i prodotti'>" + COLONNE.map(([k, t]) => {
    const attiva = ord.k === k, blocca = k === "extra" && !M.VEDE_TOT;
    return "<button type='button' class='pz-ord" + (attiva ? " on" : "") + "' data-pz-ord='" + k + "'" + (blocca ? " disabled" : "")
      + " aria-pressed='" + attiva + "' title='" + (blocca ? "Il costo in più non è visibile al tuo livello" : "Ordina per " + t.toLowerCase()) + "'>"
      + esc(t) + " <span aria-hidden='true'>" + (attiva ? (ord.d < 0 ? "↓" : "↑") : "⇅") + "</span></button>";
  }).join("") + "</div>";
  const listaSal = () => {
    const o = ordinate();
    return testaSal() + "<ul class='pz-vl'>" + o.slice(0, SAL_MAX).map(rigaSal).join("") + "</ul>"
      + (o.length > SAL_MAX ? "<details class='pz-piu'><summary>Mostra gli altri " + num(o.length - SAL_MAX) + "</summary><ul class='pz-vl'>"
        + o.slice(SAL_MAX).map(rigaSal).join("") + "</ul></details>" : "");
  };
  const varBlocco = "<details class='pz-var'" + (sal.length ? "" : " open") + "><summary><span class='pz-mt'>Variazioni prodotti</span> <span class='pz-f'>"
    + (sal.length ? num(sal.length) + (sal.length === 1 ? " prodotto salito di prezzo" : " prodotti saliti di prezzo") + " nel periodo" : "nessun prodotto è salito di prezzo nel periodo")
    + "</span></summary>"
    + (sal.length ? "<div class='pz-s fl'>Un prezzo è la media pagata nel periodo contro quella del periodo precedente, stessi articoli. "
      + "Clicca sul nome di una colonna per ordinare.</div><div class='pz-vc'>" + listaSal() + "</div>" : "")
    + "</details>";
  ph.innerHTML = tit + "<span class='pz-d " + cls(R.delta) + "'>" + freccia(R.delta) + " " + sg(R.delta) + "</span></div>"
    + "<div class='pz-s'>Gli stessi <b>" + num(R.nConf) + (R.nConf === 1 ? " articolo" : " articoli") + "</b> (stesso fornitore, descrizione e unità) "
    + "comprati in tutti e due i periodi" + (M.VEDE_TOT ? ", <b>" + quota + "%</b> della spesa" : "") + eur0 + ".</div>"
    + (fuoriN > 0 ? "<div class='pz-s fl'>Altri " + num(fuoriN) + (fuoriN === 1 ? " articolo" : " articoli")
      + " non sono stati comprati in tutti e due: non entrano nel confronto.</div>" : "")
    + (parziale ? "<div class='pz-s fl'>Il periodo precedente è più corto: i dati cominciano il " + esc(dIT(M.D.meta.periodo.da)) + ".</div>" : "")
    + "<div class='pz-w'></div>"
    + "<div class='pz-lg'><span><i class='k att'></i>Periodo attuale " + esc(periodo(P.w.from, P.w.to)) + "</span>"
    + "<span><i class='k prec'></i>Periodo precedente " + esc(periodo(P.wp.from, P.wp.to)) + "</span>"
    + "<span class='pz-f'>0% = il prezzo medio del periodo precedente</span></div>"
    + (mov ? "<div class='pz-m'><div class='pz-mt'>Pesano di più sulla differenza</div><ul>" + mov + "</ul></div>" : "")
    + varBlocco;
  /* un solo ascoltatore per tutto il riquadro; se la scheda non si apre per il nome della referenza si riprova con la descrizione in fattura */
  ph.addEventListener("click", function (e) {
    const o = e.target.closest && e.target.closest("button.pz-ord");
    if (o) {
      e.stopPropagation();
      if (o.disabled) return;
      const k = o.dataset.pzOrd, c = COLONNE.find(x => x[0] === k);
      /* stessa colonna = si inverte; colonna nuova = parte dal verso naturale (A→Z per il nome, dal piu' alto per i numeri) */
      if (ord.k === k) ord.d = -ord.d; else { ord.k = k; ord.d = c[2]; }
      const cont = ph.querySelector(".pz-vc"), piu = cont.querySelector(".pz-piu"), aperto = !!(piu && piu.open);
      cont.innerHTML = listaSal();
      if (aperto) cont.querySelector(".pz-piu").open = true;
      const nuovo = cont.querySelector("button[data-pz-ord='" + k + "']");
      if (nuovo) nuovo.focus();
      return;
    }
    const b = e.target.closest && e.target.closest("button.pz-p");
    if (!b || !window.MEDUZA_APRI_ARTICOLO) return;
    e.stopPropagation();
    const q = { prodotto: b.dataset.pzProd, fornitore: b.dataset.pzForn, unita: b.dataset.pzUm };
    if (!window.MEDUZA_APRI_ARTICOLO(q) && b.dataset.pzDesc) window.MEDUZA_APRI_ARTICOLO({ prodotto: b.dataset.pzDesc, fornitore: q.fornitore, unita: q.unita });
  });
  grafico(ph.querySelector(".pz-w"), R);
}

/* D-261 (Walter, 16/11): aprendo una macro o una categoria NON si vede piu' subito il grafico con le variazioni: compare solo un pulsante, e il confronto
   (grafico, articoli che pesano, variazioni prodotti) si disegna al clic. Il segno «prezzi ▲ +3,2%» nella riga resta com'era. Un secondo clic lo richiude. */
function preparaPulsante(ph) {
  ph.dataset.pronto = "1";
  ph.innerHTML = "<button type='button' class='pz-apri' aria-expanded='false' title='Mostra o nascondi il grafico dei prezzi e le variazioni dei prodotti'>"
    + "<span class='pz-t'>Confronto prezzi</span><span class='pz-f'>rispetto " + esc(M.nomePrec()) + " · grafico e variazioni dei prodotti</span></button>"
    + "<div class='pz-corpo' hidden></div>";
}
/* Il pannello si prepara quando si apre il riquadro che lo contiene; il contenuto, solo al clic sul pulsante */
function aggancia(card) {
  if (!card || card._pzHook) return;
  card._pzHook = true;
  card.addEventListener("toggle", function (e) {
    const d = e.target;
    if (!d || d.tagName !== "DETAILS" || !d.open) return;
    const ph = Array.prototype.find.call(d.children, c => c.classList && c.classList.contains("pz"));
    if (ph && !ph.dataset.pronto) preparaPulsante(ph);
  }, true);
  card.addEventListener("click", function (e) {
    const b = e.target.closest && e.target.closest("button.pz-apri");
    if (!b || !card.contains(b)) return;
    e.stopPropagation();
    const ph = b.closest(".pz"), corpo = ph && ph.querySelector(".pz-corpo");
    if (!ph || !corpo) return;
    const apri = corpo.hidden;
    corpo.hidden = !apri;                                    // prima si mostra, poi si disegna: il grafico misura la larghezza che ha
    b.setAttribute("aria-expanded", apri ? "true" : "false");
    if (apri && !ph.dataset.fatto) riempi(ph);
  });
}

V._pz = { eleggibile, segnaposto, badge, riempi, aggancia };
})();
