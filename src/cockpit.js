/* MEDUZA — COCKPIT: quadranti analogici. Entrate contro uscite, a colpo d'occhio.
   Nessuna libreria: tutto su canvas.

   ============================ BUDGET RADIALE ============================
   Regola: dentro il vetro entrano SOLO scala, lancetta e un display.
   Titoli e cifre stanno in HTML, fuori dal quadrante. Frazioni del raggio r:

     etichette scala   0.855  (font 0.10r -> banda 0.805 .. 0.905)
     fascia colorata   0.700  ± 0.030   -> 0.670 .. 0.730
     tacche            0.655 -> 0.555 (maggiori) / 0.615 (minori)
     LANCETTA punta    0.500
     display (y)       0.720  (font 0.13r)

   Perche' non collide:
   - lancetta 0.500 vs tacca piu' interna 0.555 -> 0.055r di aria
   - tacca piu' esterna 0.655 vs etichetta 0.805 -> 0.150r di aria
   - la corsa e' 135°..405°: il basso (90°) e' zona morta, la punta scende al
     massimo a 0.500*sin(135°) = 0.354r, il display sta a 0.720r -> mai coperto
   `scripts/geometry.js` verifica questi invarianti a calcolo, non a occhio. */
(function () {
"use strict";
const M = window.MEDUZA, D = M.D;
const { eur, num, pct, esc, sum, delta, dLabel, dIT } = M;
const V = window.VIEWS;

const G = window.CK_GEOM = {
  R_LBL: 0.855, F_LBL: 0.100,
  R_BAND: 0.700, W_BAND: 0.060,
  R_TICK_OUT: 0.655, R_TICK_MAJ: 0.555, R_TICK_MIN: 0.615,
  R_NEEDLE: 0.500, Y_DISP: 0.720, F_DISP: 0.130,
  A0: 0.75 * Math.PI, SW: 1.5 * Math.PI,
};

/* ------------------------------------------------------------------ dati */
/* `M.isoD`, non `toISOString()`: quello converte in UTC e su Europe/Rome fa slittare il
 * giorno a quello prima (D-044). Qui il danno era doppio: i quadranti misuravano un
 * giorno sbagliato E "Giorno" scriveva a schermo la data e il nome del giorno della
 * settimana, quindi dichiarava con precisione un giorno che non stava misurando. */
const iso = M.isoD;
/* Ancorato a `M.ancora()`, non a `M.END`: se l'utente scrive un intervallo a calendario,
 * i quadranti guardano la fine di QUELL'intervallo. Prima erano inchiodati all'ultimo
 * giorno del database, e il Cruscotto sarebbe rimasto l'unica vista sorda al selettore. */
function win(gg, offset) {
  const to = new Date(M.ancora()); to.setDate(to.getDate() - gg * (offset || 0));
  const from = new Date(to); from.setDate(from.getDate() - gg + 1);
  return { from: iso(from), to: iso(to), gg };
}
/* NON piu' a livello di modulo: `w90`/`matRun` erano calcolati una volta al caricamento e
 * si sarebbero congelati sull'ancora iniziale, restituendo un costo medio del periodo
 * sbagliato appena si cambia intervallo — silenziosamente, perche' un numero plausibile
 * non sembra un errore. Ora si ricalcolano a ogni render. */
function runRate() {
  const w90 = win(90, 0);
  return { matRun: sum(M.acquistiIn(w90), f => f.totale) / 90, fissiDay: M.fissiTot / 30 };
}
/* `M.acquistiIn` (ricerca binaria, D-039) invece di `D.acquisti.filter`: qui il costo si
 * moltiplicava. `scaleFor()` chiama `metric()` fino a 24 volte PER QUADRANTE e i quadranti
 * sono 4, quindi il cockpit faceva fino a ~100 scansioni delle 8.006 fatture per un solo
 * render. Era la vista d'apertura del cruscotto: la prima cosa che il cliente aspettava. */
function metric(gg, offset, smooth) {
  const { matRun, fissiDay } = runRate();
  const w = win(gg, offset);
  const entrate = sum(D.ricavi.filter(x => x.data >= w.from && x.data <= w.to), x => x.imponibile);
  const mat = smooth ? matRun * gg : sum(M.acquistiIn(w), f => f.totale);
  const fissi = fissiDay * gg;
  const uscite = mat + fissi;
  return { w, gg, entrate, uscite, mat, fissi, saldo: entrate - uscite,
    ratio: uscite > 0 ? entrate / uscite : (entrate > 0 ? 2 : 1),
    margine: entrate > 0 ? (entrate - uscite) / entrate * 100 : 0 };
}

const STRUM = [
  { k: "giorno",    lab: "Giorno",    sub: "",                gg: 1,   smooth: true },
  { k: "settimana", lab: "Settimana", sub: "ultimi 7 giorni", gg: 7,   smooth: true },
  { k: "mese",      lab: "Mese",      sub: "ultimi 30 giorni",gg: 30,  smooth: false },
  { k: "anno",      lab: "Anno",      sub: "ultimi 12 mesi",  gg: 365, smooth: false },
];

/* ------------------------------------------------------- scala del saldo
   I quadranti misurano il SALDO (entrate - uscite) con lo ZERO AL CENTRO, non un
   rapporto. Motivo: lo zero e' un fatto verificabile - le entrate coprono le uscite -
   mentre "1,0" su una scala di rapporti va spiegato. Sotto zero le uscite superano
   le entrate, ed e' la domanda che il cliente fa al cruscotto. Vedi D-010.
   La scala e' simmetrica e auto-dimensionata sullo storico di QUEL periodo, cosi'
   la lancetta non va mai a fondo corsa (col rapporto 0..2 la settimana era piantata
   al massimo e non si muoveva piu'). */
function niceMax(v) {
  if (!(v > 0)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(v))), n = v / e;
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(x => x >= n - 1e-9) || 10) * e;
}
function scaleFor(s) {
  const isoStart = iso(M.START);
  let mx = 0;
  for (let o = 0; o < 24; o++) {
    const wv = win(s.gg, o);
    if (wv.from < isoStart) break;          // finestra fuori dai dati: saldo finto
    mx = Math.max(mx, Math.abs(metric(s.gg, o, s.smooth).saldo));
  }
  return niceMax(Math.max(mx * 1.15, 1));   // 15% di aria sopra il picco storico
}
/* etichette compatte: il vetro non regge "1.227.162" */
function fmtSigned(v) {
  if (Math.abs(v) < 1e-9) return "0";
  const sg = v < 0 ? "−" : "+", a = Math.abs(v);
  if (a >= 1e6) return sg + num(a / 1e6, a / 1e6 >= 10 ? 0 : 1) + "M";
  if (a >= 1000) return sg + num(a / 1000, 0) + "k";
  return sg + num(a, 0);
}
function cfgSaldo(S) {
  const dead = S * 0.02;                    // banda ambra a cavallo dello zero
  return {
    min: -S, max: S, minor: S / 8, major: S / 2, ref: 0, fmt: fmtSigned,
    bands: [[-S, -dead, COL.red], [-dead, dead, COL.amb], [dead, S, COL.grn]],
    needle: v => v < -dead ? COL.red : v <= dead ? COL.amb : COL.nd,
  };
}

/* --------------------------------------------------------------- canvas */
const TAU = Math.PI * 2;
const COL = { red: "#f04a45", amb: "#e0a020", grn: "#35c05a",
              nd: "#eef4f8", tx: "#93a3b1", dim: "#57636f" };

/* La misura della tela si legge e si fissa UNA volta per tela (D-116). Prima a ogni fotogramma
   dell'animazione, per ognuno dei sei quadranti: rileggere clientWidth subito dopo aver scritto
   l'altezza del quadrante precedente obbligava il browser a rifare l'impaginazione, e riassegnare
   width/height riallocava la tela. Misurato all'avvio in Chrome: 0,9 s di fotogrammi. La tela nasce
   a ogni disegno della vista, quindi la misura vale per la vista corrente. */
function setup(cv) {
  const dpr = window.devicePixelRatio || 1;
  if (!cv._W || cv._dpr !== dpr) {
    const W0 = cv.clientWidth || 240;
    cv.width = Math.round(W0 * dpr); cv.height = Math.round(W0 * dpr);
    cv.style.height = W0 + "px";
    cv._W = W0; cv._dpr = dpr; cv._fondo = null;
  }
  const W = cv._W, H = W;
  const c = cv.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
  return { c, W, H };
}

function bezel(c, cx, cy, R) {
  const g = c.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
  g.addColorStop(0, "#3a434e"); g.addColorStop(0.5, "#1c232b"); g.addColorStop(1, "#0c1115");
  c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fillStyle = g; c.fill();
  const r = R * 0.9;
  const g2 = c.createRadialGradient(cx, cy - r * 0.4, r * 0.08, cx, cy, r * 1.15);
  g2.addColorStop(0, "#151d25"); g2.addColorStop(1, "#06090c");
  c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.fillStyle = g2; c.fill();
  c.beginPath(); c.arc(cx, cy, r, 0, TAU);
  c.strokeStyle = "#000"; c.lineWidth = R * 0.022; c.stroke();
  return r;
}

function needle(c, cx, cy, r, a, col) {
  const len = r * G.R_NEEDLE, tail = r * 0.12, w = r * 0.038;
  c.save(); c.translate(cx, cy); c.rotate(a);
  c.beginPath();
  c.moveTo(len, 0); c.lineTo(0, -w); c.lineTo(-tail, -w * 0.5);
  c.lineTo(-tail, w * 0.5); c.lineTo(0, w); c.closePath();
  c.fillStyle = col; c.shadowColor = "rgba(0,0,0,.7)"; c.shadowBlur = r * 0.075;
  c.shadowOffsetY = r * 0.022; c.fill(); c.restore();
  const hg = c.createLinearGradient(cx - r * .07, cy - r * .07, cx + r * .07, cy + r * .07);
  hg.addColorStop(0, "#5c6874"); hg.addColorStop(1, "#1b222a");
  c.beginPath(); c.arc(cx, cy, r * 0.07, 0, TAU); c.fillStyle = hg; c.fill();
  c.beginPath(); c.arc(cx, cy, r * 0.024, 0, TAU); c.fillStyle = "#070a0d"; c.fill();
}

/* Quadrante a 270°. cfg: {min,max,minor,major,fmt,bands,ref,needle}
   Cio' che non si muove — cornice, fasce, tacche, numeri, display — si disegna una volta su una tela
   fuori schermo e a ogni fotogramma si ricopia: cambia solo la lancetta (D-116). Il fondo si rifa'
   se cambiano la scala, il display o la misura della tela. */
function drawDial(cv, cfg, val, shown, disp, dispCol) {
  const { c, W, H } = setup(cv);
  const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 1;
  const chiave = disp + "\u0000" + dispCol;
  if (!cv._fondo || cv._fondoCfg !== cfg || cv._fondoK !== chiave) {
    const f = document.createElement("canvas");
    f.width = cv.width; f.height = cv.height;
    const fc = f.getContext("2d");
    fc.setTransform(cv._dpr, 0, 0, cv._dpr, 0, 0);
    cv._r = fondoDial(fc, cfg, cx, cy, R, disp, dispCol);
    cv._fondo = f; cv._fondoCfg = cfg; cv._fondoK = chiave;
  }
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(cv._fondo, 0, 0);
  c.setTransform(cv._dpr, 0, 0, cv._dpr, 0, 0);
  const r = cv._r;
  const t = v => Math.max(0, Math.min(1, (v - cfg.min) / (cfg.max - cfg.min)));
  const ang = v => G.A0 + t(v) * G.SW;

  needle(c, cx, cy, r, ang(shown), cfg.needle ? cfg.needle(val) : COL.nd);

  const gl = c.createLinearGradient(cx - r, cy - r, cx + r * 0.35, cy + r);
  gl.addColorStop(0, "rgba(255,255,255,.065)"); gl.addColorStop(0.45, "rgba(255,255,255,0)");
  c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.fillStyle = gl; c.fill();
}
/* Il fondo del quadrante: tutto tranne lancetta e riflesso. Restituisce il raggio interno. */
function fondoDial(c, cfg, cx, cy, R, disp, dispCol) {
  const r = bezel(c, cx, cy, R);
  const t = v => Math.max(0, Math.min(1, (v - cfg.min) / (cfg.max - cfg.min)));
  const ang = v => G.A0 + t(v) * G.SW;

  for (const [a, b, col] of cfg.bands) {
    c.beginPath(); c.arc(cx, cy, r * G.R_BAND, ang(a), ang(b));
    c.strokeStyle = col; c.lineWidth = r * G.W_BAND; c.stroke();
  }

  c.textAlign = "center"; c.textBaseline = "middle";
  const n = Math.round((cfg.max - cfg.min) / cfg.minor);
  for (let i = 0; i <= n; i++) {
    const v = cfg.min + i * cfg.minor;
    const big = Math.abs((v - cfg.min) % cfg.major) < 1e-9;
    const a = ang(v);
    const r2 = r * (big ? G.R_TICK_MAJ : G.R_TICK_MIN);
    c.beginPath();
    c.moveTo(cx + Math.cos(a) * r * G.R_TICK_OUT, cy + Math.sin(a) * r * G.R_TICK_OUT);
    c.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    c.strokeStyle = big ? "#c9d5df" : COL.dim;
    c.lineWidth = big ? r * 0.020 : r * 0.010;
    c.stroke();
    if (big) {
      c.fillStyle = COL.tx;
      c.font = "600 " + (r * G.F_LBL).toFixed(1) + "px ui-monospace,Menlo,monospace";
      c.fillText(cfg.fmt(v), cx + Math.cos(a) * r * G.R_LBL, cy + Math.sin(a) * r * G.R_LBL);
    }
  }

  // indice di riferimento: dentro la fascia, non sopra le etichette
  if (cfg.ref != null) {
    const a = ang(cfg.ref);
    c.beginPath();
    c.moveTo(cx + Math.cos(a) * r * (G.R_BAND - G.W_BAND / 2), cy + Math.sin(a) * r * (G.R_BAND - G.W_BAND / 2));
    c.lineTo(cx + Math.cos(a) * r * (G.R_BAND + G.W_BAND / 2), cy + Math.sin(a) * r * (G.R_BAND + G.W_BAND / 2));
    c.strokeStyle = "#f2f7fb"; c.lineWidth = r * 0.024; c.stroke();
  }

  // display nella zona morta in basso
  if (disp) {
    c.fillStyle = dispCol;
    c.font = "700 " + (r * G.F_DISP).toFixed(1) + "px ui-monospace,Menlo,monospace";
    c.fillText(disp, cx, cy + r * G.Y_DISP);
  }
  return r;
}

/* =============================================================== VISTA */
V.cockpit = function () {
  const m = {};
  for (const s of STRUM) { m[s.k] = metric(s.gg, 0, s.smooth); Object.assign(m[s.k], s); }
  /* una scala per quadrante, dimensionata sul suo storico: un saldo mensile e uno
     giornaliero non possono condividere il fondo scala */
  const SC = {};
  for (const s of STRUM) SC[s.k] = cfgSaldo(scaleFor(s));
  /* Il quadrante Giorno diceva "media giornaliera" ma usava le entrate di UN giorno.
     Ora dichiara la data e il giorno della settimana, che e' cio' che sta misurando. */
  const WD = ["domenica", "lunedi", "martedi", "mercoledi", "giovedi", "venerdi", "sabato"];
  const dLast = m.giorno.w.to;
  m.giorno.sub = dLabel(dLast) + " · " + WD[new Date(dLast + "T00:00:00").getDay()];
  const mesePrev = metric(30, 1, false);
  const trend = delta(m.mese.entrate, mesePrev.entrate) || 0;
  const mlRatio = m.mese.entrate ? (m.mese.entrate - m.mese.mat) / m.mese.entrate : 0;
  const bep = mlRatio > 0 ? m.mese.fissi / mlRatio : null;
  const sicurezza = bep && m.mese.entrate > 0
    ? Math.max(0, Math.min(100, (m.mese.entrate - bep) / m.mese.entrate * 100)) : 0;

  const spie = [
    { on: STRUM.some(s => m[s.k].saldo < 0), lab: "SALDO NEGATIVO", col: "red" },
    { on: sicurezza < 15, lab: "MARGINE BASSO", col: "amb" },
    { on: D.alert_prezzi.some(a => a.severita === "alta"), lab: "PREZZI FORNITORI", col: "amb" },
    { on: trend < -10, lab: "RICAVI IN CALO", col: "amb" },
  ];

  /* `info` (HTML, opzionale): pannello richiudibile sotto l'intestazione. Il bottone sta
     nell'header HTML e MAI dentro il vetro del quadrante: dentro il cerchio vivono solo
     scala, lancetta e un display (D-008). Default chiuso: un cruscotto che si apre pieno
     di testo non e' piu' un colpo d'occhio. */
  const inst = (id, tit, sub, body, info) =>
    "<div class='inst'><div class='i-h'><span class='i-t'>" + esc(tit) + "</span>"
    + "<span class='i-s'>" + esc(sub) + "</span>"
    + (info ? "<button class='i-i' data-info='" + id + "' "
        + "title='Cosa misura questo strumento' aria-label='Informazioni su " + esc(tit)
        + "'>i</button>" : "")
    + "</div>"
    + (info ? "<div class='i-x' id='x-" + id + "'>" + info + "</div>" : "")
    + "<canvas id='" + id + "'></canvas>" + (body || "") + "</div>";

  let h = "<div class='ck-top'>"
    + "<div><div class='ck-t'>Cruscotto</div>"
    + "<div class='ck-s'>Entrate contro uscite · al " + dIT(m.mese.w.to) + "</div></div>"
    + "<div class='ck-lights'>" + spie.map(s =>
        "<div class='ck-lamp " + (s.on ? "on " + s.col : "") + "'>" + esc(s.lab) + "</div>").join("")
    + "</div></div>";

  h += "<div class='ck-row'>" + STRUM.map(s => {
    const x = m[s.k];
    /* `x.sub`, non `s.sub`: `s` e' la voce STATICA di STRUM, dove `sub` del Giorno e' "".
     * Poco sopra si calcola `m.giorno.sub` con data e giorno della settimana, ma finiva
     * in un oggetto che nessuno leggeva: il quadrante Giorno e' sempre stato SENZA
     * sottotitolo, dal primo commit. Bug preesistente, trovato da check_periodo.js
     * mentre verificava che quella data seguisse l'intervallo scelto (D-044). */
    return inst("g-" + s.k, s.lab, x.sub,
      "<div class='i-b'>"
      + "<div class='i-n'><span>Entrate</span><b class='up'>" + eur(x.entrate) + "</b></div>"
      + "<div class='i-n'><span>Uscite</span><b class='dn'>" + eur(x.uscite) + "</b></div>"
      + "<div class='i-n sm'><span>forniture</span><b>" + eur(x.mat) + "</b></div>"
      + "<div class='i-n sm'><span>costi fissi</span><b>" + eur(x.fissi) + "</b></div>"
      + "</div>");
  }).join("") + "</div>";

  /* Questi due strumenti NON sono stati chiesti dal cliente: li ho aggiunti io (D-007).
     I 4 quadranti saldo rispondono a una domanda esplicita del cliente; variometro e
     margine di sicurezza sono una proposta. Per questo la loro "i" dichiara sia cosa
     misurano sia da dove esce il numero e con che ipotesi: uno strumento non richiesto
     che mostra un numero non spiegato e' un numero che nessuno sa validare. */
  const infoVario =
    "<b>Cosa misura.</b> Di quanto sono cambiati i <b>ricavi</b> degli ultimi 30 giorni "
    + "rispetto ai 30 precedenti. Lancetta a <b>0</b> = stessi ricavi; a destra in crescita, "
    + "a sinistra in calo. Scala ±40%, il rosso scatta sotto −10%.<br>"
    + "<b>Da dove viene.</b> Solo ricavi, nessun costo: " + eur(m.mese.entrate)
    + " contro " + eur(mesePrev.entrate) + ".<br>"
    + "<b>Perché c'è.</b> I quadranti del saldo dicono <i>come sta andando</i>, non "
    + "<i>dove sta andando</i>: un mese ancora positivo ma in caduta ha lo stesso aspetto "
    + "di un mese positivo e stabile.<br>"
    + "<span class='w'>Attenzione:</span> confronta 30 giorni con i 30 precedenti, quindi in "
    + "un locale con lido <b>legge anche la stagione</b> (giugno batte maggio sempre). "
    + "Non è il confronto con lo stesso mese dell'anno scorso."
    + "<br><b>Non richiesto dal cliente</b>: aggiunta nostra, si toglie in un minuto.";

  const infoFuel =
    "<b>Cosa misura.</b> Quanto i ricavi del mese stanno <b>sopra il punto di pareggio</b>, "
    + "in percentuale. 30% = si potrebbe perdere il 30% del fatturato restando in pari. "
    + "Rosso sotto il 15%.<br>"
    + "<b>Da dove viene.</b> Pareggio = costi fissi ÷ margine di contribuzione. "
    + "Qui: " + eur(m.mese.fissi) + " ÷ " + pct(mlRatio * 100) + " = "
    + (bep ? "<b>" + eur(bep) + "</b>" : "n/d") + " al mese di ricavi per stare in pari.<br>"
    + "<b>Perché c'è.</b> È la distanza dal guaio. Il saldo dice se questo mese ha chiuso "
    + "bene; questo dice quanto margine di errore resta prima che chiuda male.<br>"
    + "<span class='w'>Attenzione:</span> dipende da quali costi consideriamo <b>fissi</b>. "
    + "Personale e contributi sono il <b>71,2%</b> dei fissi attuali: se un terzo del "
    + "personale è stagionale, il pareggio scende di circa <b>70.000 €</b> l'anno e questa "
    + "lancetta si sposta di 6 punti. La quota variabile per voce è <b>ipotesi nostra, "
    + "non confermata dal cliente</b> (domanda aperta n.4)."
    + "<br><b>Non richiesto dal cliente</b>: aggiunta nostra, si toglie in un minuto.";

  h += "<div class='ck-sec'>"
    + inst("g-vario", "Variometro", "ricavi vs mese precedente",
        "<div class='i-b'><div class='i-n'><span>Variazione</span><b class='"
        + (trend >= 0 ? "up" : "dn") + "'>" + (trend >= 0 ? "+" : "−") + num(Math.abs(trend), 1) + "%</b></div>"
        + "<div class='i-n sm'><span>mese precedente</span><b>" + eur(mesePrev.entrate) + "</b></div></div>",
        infoVario)
    + inst("g-fuel", "Margine di sicurezza", "quota ricavi sopra il pareggio",
        "<div class='i-b'><div class='i-n'><span>Autonomia</span><b class='"
        + (sicurezza < 15 ? "dn" : "up") + "'>" + num(sicurezza, 1) + "%</b></div>"
        + "<div class='i-n sm'><span>pareggio mensile</span><b>" + (bep ? eur(bep) : "—") + "</b></div></div>",
        infoFuel)
    + "</div>";

  h += "<div class='ck-foot'>"
    + "Lancetta su <b>0</b> = le entrate coprono esattamente le uscite. "
    + "<b>A destra dello zero</b> le entrate superano le uscite, <b>a sinistra sotto zero</b> "
    + "le uscite superano le entrate. Il display in basso è il saldo in euro del periodo."
    + "<div class='ck-note'>Uscite = forniture da fattura + costi fissi (affitto, utenze, personale, "
    + "contributi, ammortamenti, assicurazioni, servizi). Giorno e settimana usano le forniture a media "
    + "90 giorni: le consegne arrivano a lotti due o tre volte a settimana, il costo del singolo giorno "
    + "oscillerebbe senza significato. Ogni quadrante ha la <b>propria scala</b>, dimensionata sul massimo "
    + "storico di quel periodo: un saldo giornaliero e uno annuale non possono condividere il fondo scala. "
    + "Entrate dal cassetto fiscale AdE: <b>fonte da confermare</b> "
    + "(domanda aperta #6).</div></div>";

  const cfgVario = {
    min: -40, max: 40, minor: 5, major: 20, ref: 0,
    fmt: v => (v > 0 ? "+" : "") + v,
    bands: [[-40, 0, COL.red], [0, 40, COL.grn]],
    needle: v => v < -10 ? COL.red : COL.nd,
  };
  const cfgFuel = {
    min: 0, max: 100, minor: 5, major: 25, fmt: v => String(v),
    bands: [[0, 15, COL.red], [15, 30, COL.amb], [30, 100, COL.grn]],
    needle: v => v < 15 ? COL.red : v < 30 ? COL.amb : COL.nd,
  };
  window.CK_STATE = { m, trend, sicurezza, bep, SC, cfgVario, cfgFuel };

  return { html: h, after: function () {
    const T = 900, t0 = performance.now();
    const ease = x => 1 - Math.pow(1 - x, 3);
    const el = {};
    for (const s of STRUM) el[s.k] = document.getElementById("g-" + s.k);
    const vr = document.getElementById("g-vario"), fl = document.getElementById("g-fuel");

    /* Il pannello info si apre e chiude in loco, senza re-render: un render rifarebbe
       partire l'animazione delle lancette da zero a ogni click sulla "i". */
    document.querySelectorAll("#s-cockpit .i-i").forEach(b => b.onclick = function () {
      const box = document.getElementById("x-" + b.dataset.info);
      if (!box) return;
      const apri = !box.classList.contains("on");
      box.classList.toggle("on", apri);
      b.classList.toggle("on", apri);
      b.setAttribute("aria-expanded", apri ? "true" : "false");
    });
    function frame(now) {
      const e = ease(Math.min(1, (now - t0) / T));
      for (const s of STRUM) if (el[s.k]) {
        const x = m[s.k], pos = x.saldo >= 0;
        drawDial(el[s.k], SC[s.k], x.saldo, x.saldo * e,
          (pos ? "+" : "−") + eur(Math.abs(x.saldo)), pos ? COL.grn : COL.red);
      }
      if (vr) drawDial(vr, cfgVario, trend, trend * e,
        (trend >= 0 ? "+" : "−") + num(Math.abs(trend), 1) + "%", trend >= 0 ? COL.grn : COL.red);
      if (fl) drawDial(fl, cfgFuel, sicurezza, sicurezza * e,
        num(sicurezza, 1) + "%", sicurezza < 15 ? COL.red : COL.grn);
      if (e < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }};
};
})();
