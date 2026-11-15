#!/usr/bin/env node
/* MEDUZA · docs/mock/genera2.js — mock v2 di Ordini e Consegne (15/11/2026): quattro quadranti 2 per riga, un'unica visuale.
 *   node docs/mock/genera2.js   →  docs/mock/v2/*.png  e  docs/mock/v2/Mock_Ordini_Consegne_v2.pdf   (Chrome headless)
 * Dati di fantasia. Nessun dato del cliente. */
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const DIR = __dirname, OUT = path.join(DIR, "v2");
fs.mkdirSync(OUT, { recursive: true });
const W = 1600, H = 1320;

const CSS = `
@page{size:${W}px ${H}px;margin:0}
:root{--bg:#0d1117;--panel:#151b23;--panel2:#1b232d;--line:#2a3441;--tx:#e6edf3;--tx2:#a9b6c3;--tx3:#8d9aa8;
 --ok:#3fb950;--warn:#d29922;--bad:#f85149;--acc:#58a6ff;--rp0:#3987e5;--rp1:#d95926;--rp2:#199e70;--rp3:#c98500}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:#090d13;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:15px/1.4 "Segoe UI",system-ui,Roboto,Arial,sans-serif;color:var(--tx)}
.pag{width:${W}px;height:${H}px;position:relative;overflow:hidden;background:#090d13;padding:24px 50px 0;page-break-after:always;break-after:page}
.lab{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:12px}
.lab b{color:var(--acc);font-size:14px;letter-spacing:1.3px;text-transform:uppercase}
.lab span{color:var(--tx3);font-size:13px}
.win{border:1px solid var(--line);border-radius:14px;background:var(--bg);overflow:hidden;position:relative}
.winbar{height:28px;background:#10151c;display:flex;align-items:center;gap:7px;padding:0 14px;color:var(--tx3);font-size:11.5px}
.winbar i{width:10px;height:10px;border-radius:50%;background:#2a3441}
.app{padding:16px 24px;position:relative}
.apph{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:14px}
.crumb{font-size:11px;letter-spacing:1px;text-transform:uppercase;color:var(--acc);font-weight:700}
h1{font-size:26px;letter-spacing:-.4px;line-height:1.1}
.row{display:flex;align-items:center}
.tabs{display:inline-flex;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:4px;gap:2px}
.tab{padding:9px 16px;border-radius:9px;font-size:14px;color:var(--tx2);display:flex;gap:8px;align-items:center;white-space:nowrap}
.tab b{background:rgba(255,255,255,.1);border-radius:99px;padding:0 8px;font-size:12px;font-weight:700}
.tab.on{background:linear-gradient(135deg,#4cc9f0,#a78bfa);color:#06101d;font-weight:700}
.tab.on b{background:rgba(6,16,29,.22)}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:40px;padding:0 16px;border-radius:10px;background:var(--panel2);border:1px solid var(--line);color:var(--tx);font-size:14px;font-weight:600;white-space:nowrap}
.btn.pri{background:var(--acc);border-color:var(--acc);color:#06101d}
.btn.ok{background:var(--ok);border-color:var(--ok);color:#06101d}
.btn.wa{background:#25d366;border-color:#25d366;color:#06220f}
.btn.out{background:transparent}
.btn.sm{height:32px;padding:0 13px;font-size:13px;border-radius:9px}
.btn.lg{height:46px;font-size:15px}
.chip{display:inline-flex;align-items:center;gap:6px;padding:2px 10px;border-radius:99px;font-size:12.5px;font-weight:600;border:1px solid var(--line);color:var(--tx2);white-space:nowrap}
.chip.g{color:#56d364;border-color:#2c6b3a;background:rgba(63,185,80,.1)}
.chip.y{color:#e3b341;border-color:#6b5316;background:rgba(210,153,34,.1)}
.chip.r{color:#ff7b72;border-color:#7a2b27;background:rgba(248,81,73,.1)}
.chip.b{color:#79b8ff;border-color:#27507f;background:rgba(88,166,255,.1)}
.dot{width:10px;height:10px;border-radius:50%;display:inline-block;flex:none}
.dot.big{width:13px;height:13px}
.d0{background:var(--rp0)}.d1{background:var(--rp1)}.d2{background:var(--rp2)}.d3{background:var(--rp3)}
.mut{color:var(--tx3)}.t2{color:var(--tx2)}.num{font-variant-numeric:tabular-nums}.sm{font-size:12.5px}
.step{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:10px;background:var(--panel2);height:34px}
.step b{width:32px;text-align:center;font-size:17px;color:var(--tx2);font-weight:500}
.step span{min-width:50px;text-align:center;font-weight:700;font-size:14px}
.step span i{font-style:normal;color:var(--tx3);font-weight:500;font-size:12.5px}
.qg{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.quad{overflow:hidden}
.qh{display:flex;justify-content:space-between;align-items:center;padding:12px 16px}
.qr{display:grid;grid-template-columns:1fr 130px 150px;gap:10px;align-items:center;padding:7px 16px;border-top:1px solid var(--line)}
.qr .r{justify-self:end}
.qr.sent{background:rgba(63,185,80,.04)}
.qn b{font-size:14.5px;font-weight:650}
.qa{padding:9px 16px;border-top:1px solid var(--line);color:var(--acc);font-size:13.5px;font-weight:600}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--panel)}
.seg span{padding:0 13px;height:34px;display:flex;align-items:center;font-size:13px;font-weight:600;color:var(--tx2);border-right:1px solid var(--line);white-space:nowrap}
.seg span:last-child{border-right:0}
.seg span.on{background:rgba(88,166,255,.2);color:#79b8ff;box-shadow:inset 0 0 0 1.5px var(--acc)}
.seg span.off{opacity:.45;text-decoration:line-through}
.msg{display:flex;align-items:center;gap:8px;color:var(--tx2);font-size:13px;padding:8px 0 0;border-top:1px dashed var(--line);margin-top:8px}
.msg i{font-style:normal;color:var(--acc);font-weight:700}
.sup{padding:12px 16px}
.sup .sn{font-size:16px}
.sp{display:flex;justify-content:space-between;gap:10px;font-size:13.5px;padding:2px 0}
.sp .cd{display:inline-flex;gap:4px;align-items:center;width:30px;justify-content:flex-end}
.prepH{display:flex;justify-content:space-between;align-items:center;margin:16px 0 10px}
.prepH h3{font-size:19px}
.cr{display:grid;grid-template-columns:5px 1fr auto;gap:12px;align-items:center;padding:7px 16px 7px 12px;border-top:1px solid var(--line)}
.cb{align-self:stretch;border-radius:3px;background:var(--line)}
.cb.g{background:var(--ok)}.cb.y{background:var(--warn)}.cb.b{background:var(--acc)}.cb.r{background:var(--bad)}
.cr.g{background:rgba(63,185,80,.06)}.cr.y{background:rgba(210,153,34,.08)}.cr.b{background:rgba(88,166,255,.06)}.cr.r{background:rgba(248,81,73,.08)}
.leg{display:flex;gap:16px;align-items:center;font-size:13px;color:var(--tx2)}
.leg span{display:inline-flex;gap:7px;align-items:center}
.leg i{width:11px;height:11px;border-radius:3px;display:inline-block}
.tr{padding:12px 14px}
.tr .th{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
.trr{display:grid;grid-template-columns:5px 1fr auto;gap:10px;align-items:center;padding:5px 8px 5px 6px;border-radius:7px;margin:3px 0}
.trr.y{background:rgba(210,153,34,.1)}.trr.b{background:rgba(88,166,255,.07)}.trr.r{background:rgba(248,81,73,.1)}
.bar{height:6px;border-radius:99px;background:#222c38;overflow:hidden}.bar i{display:block;height:100%;border-radius:99px;background:var(--warn)}
.dim{opacity:.3;filter:blur(.6px)}
`;

/* ---------------------------------------------------------------- pezzi */
const C = [["🍕", "Pizzeria"], ["🔥", "Braceria"], ["🍳", "Cucina"], ["🍹", "Bar"]];
const dot = i => `<i class="dot d${i}"></i>`;
const eur = v => v.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
const stepper = (q, u) => `<span class="step"><b>−</b><span class="num">${q} <i>${u}</i></span><b>+</b></span>`;
const win = (body, h) => `<div class="win" style="height:${h}px"><div class="winbar"><i></i><i></i><i></i><span style="margin-left:10px">gestionale-meduza.vercel.app</span></div><div class="app" style="height:${h - 28}px">${body}</div></div>`;
const tabs = (arr, on) => `<div class="tabs">${arr.map((t, i) => `<div class="tab ${i === on ? "on" : ""}">${t[0]}${t[1] ? `<b>${t[1]}</b>` : ""}</div>`).join("")}</div>`;
const head = (titolo, tb, extra) => `<div class="apph"><div><div class="crumb">Acquisti e prezzi</div><h1>${titolo}</h1></div><div class="row" style="gap:14px">${extra || ""}${tb}</div></div>`;
const TO = [["Ordini", "9"], ["Consegne", "12"], ["Archivio", ""]];
const TC = [["Ordini", "9"], ["In transito", "9"], ["Consegnati", "6"], ["Archivio", ""]];
let nPag = 0;
const pag = (titolo, nota, body) => { nPag++; return `<section class="pag"><div class="lab"><b>${titolo}</b><span>${nota}</span></div>${body}</section>`; };

/* ---------------------------------------------------------------- ORDINI: dati */
const Q = [
  { c: 0, r: [["Farina 00 Pizza kg 25", "Molino Rossi", 6, "sc", 1], ["Mozzarella fior di latte kg 3", "Latticini Bari", 18, "kg", 0], ["Pomodoro pelato 2,5 kg", "Molino Rossi", 4, "ct", 1], ["Basilico fresco", "Ortofrutta Sud", 2, "kg", 0]] },
  { c: 1, r: [["Entrecote Angus", "Macello srl", 12, "kg", 1], ["Costata di scottona", "Macello srl", 9, "kg", 1], ["Pancetta stufata ½ SV", "Buonomo srl", 8, "kg", 0], ["Hamburger 180 g", "Macello srl", 60, "pz", 0]] },
  { c: 2, r: [["Polpo verace T4", "Ittica Adriatica", 10, "kg", 1], ["Seppie pulite", "Ittica Adriatica", 6, "kg", 0], ["Olio EVO 5 lt", "Frantoio Puglia", 3, "ct", 0], ["Farina 00 Pizza kg 25", "Molino Rossi", 2, "sc", 1]] },
  { c: 3, r: [["Birra 33 cl cassa", "Bevande Distr", 20, "ct", 1], ["Acqua frizzante", "Bevande Distr", 30, "ct", 0], ["Limoni sfusi", "Ortofrutta Sud", 15, "kg", 0], ["Ghiaccio in sacchi", "Ghiaccio Puglia", 12, "sc", 0]] },
];
const PREP = [
  { n: "Molino Rossi", tot: 219.2, mode: 1, nowa: true, r: [["Farina 00 Pizza kg 25", "8 sc", [0, 2]], ["Pomodoro pelato 2,5 kg", "4 ct", [0]]] },
  { n: "Macello srl", tot: 556.5, mode: 0, r: [["Entrecote Angus", "12 kg", [1]], ["Costata di scottona", "9 kg", [1]]] },
  { n: "Ittica Adriatica", tot: 145.0, mode: 0, r: [["Polpo verace T4", "10 kg", [2]]] },
  { n: "Bevande Distr", tot: 280.0, mode: 0, r: [["Birra 33 cl cassa", "20 ct", [3]]] },
];

const quad = q => {
  const da = q.r.filter(r => !r[4]).length;
  return `<div class="card quad"><div class="qh"><div class="row" style="gap:10px">${`<i class="dot big d${q.c}"></i>`}<b style="font-size:18px">${C[q.c][0]} ${C[q.c][1]}</b><span class="mut">${q.r.length} prodotti</span></div>
   ${da ? `<span class="btn pri sm">Invia tutto (${da}) →</span>` : `<span class="chip g">✓ Tutto inviato</span>`}</div>
   ${q.r.map(r => `<div class="qr ${r[4] ? "sent" : ""}"><div class="qn"><b>${r[0]}</b><div class="mut sm">${r[1]}</div></div>${stepper(r[2], r[3])}<span class="r">${r[4] ? `<span class="chip g">✓ In preparazione</span>` : `<span class="btn out sm">Invia →</span>`}</span></div>`).join("")}
   <div class="qa">+ Aggiungi prodotto</div></div>`;
};
const quads = () => `<div class="qg">${Q.map(quad).join("")}</div>`;
const modeSeg = (s) => `<span class="seg"><span class="${s.mode === 0 ? "on" : ""} ${s.nowa ? "off" : ""}">WhatsApp</span><span class="${s.mode === 1 ? "on" : ""}">E-mail</span><span class="${s.mode === 2 ? "on" : ""}">Copia testo</span></span>`;
const sendBtn = (s, cls) => s.mode === 0 ? `<span class="btn wa ${cls || ""}">Invia su WhatsApp →</span>` : s.mode === 1 ? `<span class="btn pri ${cls || ""}">Invia e-mail →</span>` : `<span class="btn out ${cls || ""}">Copia testo</span>`;
const msgRow = s => `<div class="msg"><i>▸</i> Messaggio al fornitore <span class="mut">· «Buongiorno ${s.n}, vorremmo ordinare…»</span><span class="mut" style="margin-left:auto">modifica</span></div>`;
const nProd = s => s.r.length + (s.r.length === 1 ? " prodotto" : " prodotti");

/* A · preparazione sotto i quadranti */
const supWide = s => `<div class="card sup"><div style="display:grid;grid-template-columns:230px 1fr 470px;gap:20px;align-items:center">
  <div><b class="sn">${s.n}</b><div class="mut sm">${nProd(s)} · <b class="t2 num">${eur(s.tot)}</b></div>${s.nowa ? `<div class="chip y" style="margin-top:6px">senza numero WhatsApp</div>` : ""}</div>
  <div>${s.r.map(r => `<div class="sp"><span>${r[0]}</span><span class="t2 num">${r[1]}</span><span class="cd">${r[2].map(dot).join("")}</span></div>`).join("")}</div>
  <div class="row" style="gap:10px;justify-content:flex-end">${modeSeg(s)}${sendBtn(s)}</div></div>${msgRow(s)}</div>`;
const A_ORD = pag("Ordini · A — preparazione sotto i quadranti", "Invia → il prodotto passa alla preparazione, che compare sotto",
  win(head("Ordini", tabs(TO, 0)) + quads()
    + `<div class="prepH"><div class="row" style="gap:12px"><h3>Preparazione ordini</h3><span class="chip b">4 fornitori · 7 prodotti</span></div><div class="row" style="gap:10px"><span class="mut sm">messaggi chiusi · si aprono dal ▸</span><span class="btn ok">Invia tutti gli ordini (4)</span></div></div>`
    + `<div style="display:flex;flex-direction:column;gap:10px">${PREP.map(supWide).join("")}</div>`, 1236));

/* B · cassetto laterale */
const supCompact = s => `<div class="card sup" style="margin-bottom:10px"><div class="row" style="justify-content:space-between"><div><b class="sn">${s.n}</b> <span class="mut sm">· ${nProd(s)}</span></div><b class="num">${eur(s.tot)}</b></div>
  <div style="margin:6px 0 2px">${s.r.map(r => `<div class="sp"><span>${r[0]}</span><span class="t2 num">${r[1]}</span><span class="cd">${r[2].map(dot).join("")}</span></div>`).join("")}</div>${msgRow(s)}
  <div class="row" style="gap:10px;margin-top:10px">${modeSeg(s)}${sendBtn(s, "sm")}</div></div>`;
const B_ORD = pag("Ordini · B — cassetto a destra", "Invia → si apre il cassetto «Preparazione ordini» sopra i quadranti",
  win(head("Ordini", tabs(TO, 0)) + `<div class="dim">${quads()}</div>`
    + `<div style="position:absolute;right:0;top:0;bottom:0;width:600px;background:#131a22;border-left:1px solid var(--line);box-shadow:-30px 0 50px rgba(0,0,0,.6);padding:20px 22px;display:flex;flex-direction:column">
      <div class="row" style="justify-content:space-between;margin-bottom:12px"><div><div class="crumb">Preparazione ordini</div><div style="font-size:21px;font-weight:700">4 fornitori · 7 prodotti</div></div><span class="btn out sm">✕ Chiudi</span></div>
      <div style="overflow:hidden">${PREP.map(supCompact).join("")}</div>
      <div style="margin-top:auto;padding-top:12px;border-top:1px solid var(--line)" class="row"><span class="btn ok lg" style="flex:1">Invia tutti gli ordini (4)</span></div></div>`, 1236));

/* C · vassoio in basso */
const supCol = s => `<div class="card sup" style="flex:1;min-width:0;display:flex;flex-direction:column"><div class="row" style="justify-content:space-between"><b class="sn">${s.n}</b><b class="num">${eur(s.tot)}</b></div><div class="mut sm">${nProd(s)}${s.nowa ? " · senza numero WhatsApp" : ""}</div>
  <div style="margin:8px 0 2px;flex:1">${s.r.map(r => `<div class="sp"><span>${r[0]}</span><span class="t2 num">${r[1]}</span><span class="cd">${r[2].map(dot).join("")}</span></div>`).join("")}</div>${msgRow(s)}
  <div style="margin:10px 0 8px">${modeSeg(s)}</div>${sendBtn(s, "sm")}</div>`;
const C_ORD = pag("Ordini · C — vassoio fisso in basso", "Invia → il vassoio sale dal fondo e resta in vista mentre si aggiunge ancora",
  win(head("Ordini", tabs(TO, 0)) + quads()
    + `<div style="position:absolute;left:0;right:0;bottom:0;background:#121922;border-top:2px solid var(--acc);box-shadow:0 -24px 50px rgba(0,0,0,.6);padding:14px 24px 18px">
      <div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="row" style="gap:12px"><b style="font-size:18px">Preparazione ordini</b><span class="chip b">4 fornitori · 7 prodotti</span></div><div class="row" style="gap:10px"><span class="mut sm">▾ riduci</span><span class="btn ok">Invia tutti gli ordini (4)</span></div></div>
      <div class="row" style="gap:12px;align-items:stretch">${PREP.map(supCol).join("")}</div></div>`, 1236));

/* ---------------------------------------------------------------- CONSEGNE: dati */
const CQ = [
  { c: 0, r: [["Farina 00 Pizza kg 25", "Molino Rossi · 6 sc", "y", "4 su 6 sc"], ["Mozzarella fior di latte kg 3", "Latticini Bari · 18 kg", "g"], ["Pomodoro pelato 2,5 kg", "Molino Rossi · 4 ct", "g"], ["Basilico fresco", "Ortofrutta Sud · 2 kg", "b"]] },
  { c: 1, r: [["Entrecote Angus", "Macello srl · 12 kg", "b"], ["Costata di scottona", "Macello srl · 9 kg", "b"], ["Pancetta stufata ½ SV", "Buonomo srl · 8 kg", "g"], ["Hamburger 180 g", "Macello srl · 60 pz", "g"]] },
  { c: 2, r: [["Polpo verace T4", "Ittica Adriatica · 10 kg", "y", "7 su 10 kg"], ["Seppie pulite", "Ittica Adriatica · 6 kg", "g"], ["Olio EVO 5 lt", "Frantoio Puglia · 3 ct", "b"], ["Farina 00 Pizza kg 25", "Molino Rossi · 2 sc", "g"]] },
  { c: 3, r: [["Birra 33 cl cassa", "Bevande Distr · 20 ct", "g"], ["Acqua frizzante", "Bevande Distr · 30 ct", "b"], ["Limoni sfusi", "Ortofrutta Sud · 15 kg", "r"], ["Ghiaccio in sacchi", "Ghiaccio Puglia · 12 sc", "g"]] },
];
const TR = [
  { n: "Molino Rossi", seg: true, r: [["Farina 00 Pizza kg 25", 0, "y", "4 su 6 sc · mancano 2"]] },
  { n: "Ittica Adriatica", seg: true, r: [["Polpo verace T4", 2, "y", "7 su 10 kg · mancano 3"]] },
  { n: "Ortofrutta Sud", seg: true, r: [["Basilico fresco", 0, "b", "atteso oggi"], ["Limoni sfusi", 3, "r", "in ritardo · atteso 19/08"]] },
  { n: "Macello srl", r: [["Entrecote Angus", 1, "b", "atteso oggi"], ["Costata di scottona", 1, "b", "atteso oggi"]] },
  { n: "Frantoio Puglia", r: [["Olio EVO 5 lt", 2, "b", "atteso domani"]] },
  { n: "Bevande Distr", r: [["Acqua frizzante", 3, "b", "atteso domani"]] },
];
const ST = { g: "✓ Arrivato", b: "🚚 In transito", r: "⚠ In ritardo" };
const cq = q => {
  const n = k => q.r.filter(r => r[2] === k).length;
  return `<div class="card quad"><div class="qh"><div class="row" style="gap:10px"><i class="dot big d${q.c}"></i><b style="font-size:18px">${C[q.c][0]} ${C[q.c][1]}</b></div>
   <div class="row" style="gap:6px">${n("g") ? `<span class="chip g">${n("g")} ✓</span>` : ""}${n("y") ? `<span class="chip y">${n("y")} ◐</span>` : ""}${n("b") ? `<span class="chip b">${n("b")} 🚚</span>` : ""}${n("r") ? `<span class="chip r">${n("r")} ⚠</span>` : ""}</div></div>
   ${q.r.map(r => `<div class="cr ${r[2]}"><i class="cb ${r[2]}"></i><div class="qn"><b>${r[0]}</b><div class="mut sm">${r[1]}</div></div><span class="chip ${r[2]}">${r[2] === "y" ? "◐ " + r[3] : ST[r[2]]}</span></div>`).join("")}</div>`;
};
const legend = `<div class="leg"><span><i style="background:var(--ok)"></i>Arrivato</span><span><i style="background:var(--warn)"></i>Parziale</span><span><i style="background:var(--acc)"></i>In transito</span><span><i style="background:var(--bad)"></i>In ritardo</span></div>`;
const trCard = (t, big) => `<div class="card tr"><div class="th"><b style="font-size:15.5px">${t.n}</b><span class="mut sm">inviato 18/08</span></div>
  ${t.r.map(r => `<div class="trr ${r[2]}"><i class="cb ${r[2]}"></i><div><b style="font-size:14px">${r[0]}</b> <span class="mut sm">${dot(r[1])} ${C[r[1]][1]}</span></div><span class="chip ${r[2]}" style="font-size:12px">${r[3]}</span></div>`).join("")}
  ${t.seg ? `<span class="btn wa sm" style="margin-top:8px;width:100%">Segnala al fornitore</span>` : ""}</div>`;

/* A · fascia centrale */
const A_CON = pag("Consegne · A — fascia «In transito» tra le due righe", "Stesso scheletro dei quadranti, prodotti colorati; in mezzo ciò che non è ancora arrivato",
  win(head("Consegne", tabs(TO, 1), legend)
    + `<div class="qg">${cq(CQ[0])}${cq(CQ[1])}</div>`
    + `<div class="card" style="margin:16px 0;padding:14px 16px;border-color:#27507f;background:#111a26"><div class="row" style="justify-content:space-between;margin-bottom:10px"><div class="row" style="gap:12px"><b style="font-size:18px">🚚 In transito</b><span class="chip b">9 prodotti</span><span class="chip y">2 parziali</span><span class="chip r">1 in ritardo</span></div><span class="mut sm">i parziali restano qui finché non arriva il resto</span></div>
       <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px">${TR.map(trCard).join("")}</div></div>`
    + `<div class="qg">${cq(CQ[2])}${cq(CQ[3])}</div>`, 1236));

/* B · dorsale centrale */
const B_CON = pag("Consegne · B — dorsale «In transito» al centro", "Due quadranti a sinistra, due a destra; in mezzo la colonna di ciò che manca",
  win(head("Consegne", tabs(TO, 1), legend)
    + `<div style="display:grid;grid-template-columns:1fr 440px 1fr;gap:16px;align-items:stretch">
      <div style="display:flex;flex-direction:column;gap:16px">${cq(CQ[0])}${cq(CQ[2])}</div>
      <div class="card" style="padding:14px;border-color:#27507f;background:#111a26"><div class="row" style="justify-content:space-between;margin-bottom:6px"><b style="font-size:18px">🚚 In transito</b><span class="chip b">9</span></div><div class="row" style="gap:6px;margin-bottom:10px"><span class="chip y">2 parziali</span><span class="chip r">1 in ritardo</span></div>
        ${TR.map(t => trCard(t)).join("<div style=\"height:8px\"></div>")}</div>
      <div style="display:flex;flex-direction:column;gap:16px">${cq(CQ[1])}${cq(CQ[3])}</div></div>`, 1236));

/* C · pagina «In transito» come sezione di mezzo */
const trBig = t => `<div class="card tr" style="padding:14px 16px"><div class="th"><div><b style="font-size:17px">${t.n}</b> <span class="mut sm">· ordine inviato 18/08</span></div>${t.seg ? `<span class="btn wa sm">Segnala al fornitore</span>` : `<span class="btn out sm">Registra arrivo</span>`}</div>
  ${t.r.map(r => `<div class="trr ${r[2]}" style="grid-template-columns:5px 1fr 170px auto;padding:8px 10px 8px 8px"><i class="cb ${r[2]}"></i><div><b style="font-size:14.5px">${r[0]}</b><div class="mut sm">${dot(r[1])} ${C[r[1]][1]}</div></div>
    <div>${r[2] === "y" ? `<div class="bar"><i style="width:${r[0].indexOf("Polpo") === 0 ? 70 : 66}%"></i></div>` : `<div class="mut sm" style="text-align:right">${r[3]}</div>`}</div><span class="chip ${r[2]}">${r[2] === "y" ? r[3] : r[2] === "r" ? "⚠ In ritardo" : "🚚 In transito"}</span></div>`).join("")}</div>`;
const C_CON = pag("Consegne · C — «In transito» come sezione di mezzo", "Ordini · In transito · Consegnati: i parziali e i ritardi vivono nella sezione di mezzo",
  win(head("In transito", tabs(TC, 1), legend)
    + `<div class="row" style="gap:10px;margin-bottom:14px;flex-wrap:wrap"><span class="chip b" style="height:34px;padding:0 14px">Tutti · 9</span>${C.map((c, i) => `<span class="chip" style="height:34px;padding:0 14px;gap:8px">${dot(i)}${c[1]} · ${[2, 2, 2, 3][i]}</span>`).join("")}<span style="flex:1"></span><span class="chip y" style="height:34px;padding:0 14px">Da segnalare · 3</span><span class="btn wa sm">Segnala tutti i parziali (2)</span></div>
     <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">${TR.map(trBig).join("")}</div>
     <div class="card" style="margin-top:16px;padding:14px 16px"><div class="row" style="justify-content:space-between"><b>Consegnati oggi</b><span class="mut sm">6 prodotti arrivati · escono da «In transito» e passano ai quadranti di «Consegnati»</span></div>
      <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">${["Mozzarella fior di latte", "Pomodoro pelato", "Pancetta stufata", "Hamburger 180 g", "Seppie pulite", "Birra 33 cl"].map(x => `<span class="chip g">✓ ${x}</span>`).join("")}</div></div>`, 1236));

/* ---------------------------------------------------------------- scrittura, PNG e PDF */
const pagine = [A_ORD, B_ORD, C_ORD, A_CON, B_CON, C_CON];
const nomi = ["ordini-A-sotto", "ordini-B-cassetto", "ordini-C-vassoio", "consegne-A-fascia", "consegne-B-dorsale", "consegne-C-in-transito"];
const html = `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Mock Ordini e Consegne v2</title><style>${CSS}</style></head><body>${pagine.join("\n")}</body></html>`;
const fh = path.join(OUT, "mock-v2.html");
fs.writeFileSync(fh, html, "utf8");
const chrome = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(p => fs.existsSync(p));
if (!chrome) { console.error("nessun Chrome/Edge"); process.exit(1); }
const url = f => "file:///" + f.replace(/\\/g, "/");
execFileSync(chrome, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", "--print-to-pdf=" + path.join(OUT, "Mock_Ordini_Consegne_v2.pdf"), "--virtual-time-budget=20000", url(fh)], { stdio: "ignore" });
pagine.forEach((_, i) => {
  const f = path.join(OUT, "_p" + (i + 1) + ".html");
  fs.writeFileSync(f, html.replace("</head>", `<style>.pag{display:none!important}.pag:nth-of-type(${i + 1}){display:block!important}body{margin:0}</style></head>`), "utf8");
  execFileSync(chrome, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--window-size=${W},${H}`, "--virtual-time-budget=8000", "--screenshot=" + path.join(OUT, nomi[i] + ".png"), url(f)], { stdio: "ignore" });
  fs.unlinkSync(f);
});
console.log("pagine:", pagine.length, "→", OUT);
