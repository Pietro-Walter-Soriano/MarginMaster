#!/usr/bin/env node
/* MEDUZA · docs/mock/genera.js — costruisce il PDF dei mock «Ordini» e «Consegne» (14/11/2026).
 *
 *   node docs/mock/genera.js        →  docs/mock/mock-ordini-consegne.html  e  docs/mock/Mock_Ordini_e_Consegne.pdf (Chrome headless)
 *
 * Le due immagini «oggi-*.png» sono la pagina vera con dati verosimili (non sono nel PDF per bellezza: servono a dire cosa non va).
 * Tutto il resto sono mock in HTML/CSS con i colori del prodotto e i contrasti corretti. Nessun dato reale del cliente. */
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const DIR = __dirname;
const img = n => "file:///" + path.join(DIR, "img", n).replace(/\\/g, "/");

const CSS = `
@page{size:1600px 1000px;margin:0}
:root{--bg:#0d1117;--panel:#151b23;--panel2:#1b232d;--line:#2a3441;--tx:#e6edf3;--tx2:#a9b6c3;--tx3:#8d9aa8;
 --ok:#3fb950;--warn:#d29922;--bad:#f85149;--acc:#58a6ff;--acc2:#bc8cff;
 --rp0:#3987e5;--rp1:#d95926;--rp2:#199e70;--rp3:#c98500}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:#090d13;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:15px/1.45 "Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif;color:var(--tx)}
.pag{width:1600px;height:1000px;position:relative;overflow:hidden;background:#090d13;padding:40px 56px 0;page-break-after:always;break-after:page}
.top{display:flex;justify-content:space-between;color:var(--tx3);font-size:12px;letter-spacing:.8px;text-transform:uppercase;margin-bottom:14px}
.kick{color:var(--acc);font-size:12.5px;letter-spacing:1.4px;text-transform:uppercase;font-weight:700}
h2{font-size:30px;line-height:1.15;letter-spacing:-.4px;margin:4px 0 4px}
.sub{color:var(--tx2);font-size:15.5px;max-width:1100px}
.ph{height:104px}
.win{border:1px solid var(--line);border-radius:14px;background:var(--bg);overflow:hidden;box-shadow:0 30px 60px -30px #000}
.winbar{height:30px;background:#10151c;display:flex;align-items:center;gap:7px;padding:0 14px;color:var(--tx3);font-size:11.5px}
.winbar i{width:10px;height:10px;border-radius:50%;background:#2a3441}
.app{padding:18px 26px;position:relative}
.apph{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:14px}
.crumb{font-size:11px;letter-spacing:1px;text-transform:uppercase;color:var(--acc);font-weight:700}
h1{font-size:26px;letter-spacing:-.4px;line-height:1.1}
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
.btn.sm{height:32px;padding:0 12px;font-size:13px}
.btn.lg{height:52px;font-size:16px;border-radius:12px}
.btn.dis{opacity:.45}
.btn.out{background:transparent}
.chip{display:inline-flex;align-items:center;gap:6px;padding:2px 10px;border-radius:99px;font-size:12.5px;font-weight:600;border:1px solid var(--line);color:var(--tx2);white-space:nowrap}
.chip.g{color:#56d364;border-color:#2c6b3a;background:rgba(63,185,80,.1)}
.chip.y{color:#e3b341;border-color:#6b5316;background:rgba(210,153,34,.1)}
.chip.r{color:#ff7b72;border-color:#7a2b27;background:rgba(248,81,73,.1)}
.chip.b{color:#79b8ff;border-color:#27507f;background:rgba(88,166,255,.1)}
.dot{width:10px;height:10px;border-radius:50%;display:inline-block;flex:none}
.d0{background:var(--rp0)}.d1{background:var(--rp1)}.d2{background:var(--rp2)}.d3{background:var(--rp3)}
.mut{color:var(--tx3)}.t2{color:var(--tx2)}.num{font-variant-numeric:tabular-nums}
.bar{height:8px;border-radius:99px;background:#222c38;overflow:hidden}.bar i{display:block;height:100%;border-radius:99px}
.step{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:10px;background:var(--panel2);height:38px}
.step b{width:36px;text-align:center;font-size:18px;color:var(--tx2);font-weight:500}
.step span{min-width:44px;text-align:center;font-weight:700;font-size:15px}
.notes{position:absolute;left:56px;right:56px;bottom:26px;display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.note{border-top:2px solid var(--acc);padding-top:8px;color:var(--tx2);font-size:13.5px;line-height:1.4}
.note b{display:block;color:var(--tx);font-size:14px;margin-bottom:2px}
.tag{display:inline-block;background:var(--acc);color:#06101d;font-weight:800;border-radius:6px;padding:0 8px;font-size:12px;margin-right:6px}
table{border-collapse:collapse;width:100%}
.row{display:flex;align-items:center}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.phone{width:330px;height:704px;border-radius:36px;border:7px solid #202b38;background:var(--bg);overflow:hidden;position:relative;flex:none}
.phone .sb{height:26px;display:flex;justify-content:space-between;padding:6px 22px 0;font-size:11px;color:var(--tx2)}
.phone .bn{position:absolute;left:0;right:0;bottom:0;height:62px;background:#10151c;border-top:1px solid var(--line);display:grid;grid-template-columns:repeat(3,1fr);font-size:11.5px;color:var(--tx3);text-align:center;padding-top:9px}
.phone .bn .on{color:var(--acc);font-weight:700}
.phone .hd{padding:8px 16px 10px}
.phone h3{font-size:21px;letter-spacing:-.3px}
.cap{text-align:center;color:var(--tx3);font-size:12.5px;margin-top:8px}
.phones{display:flex;gap:26px;justify-content:center}
.sheet{position:absolute;left:0;right:0;bottom:0;background:#18202a;border-top:1px solid var(--line);border-radius:22px 22px 0 0;padding:14px 16px 18px;box-shadow:0 -20px 40px rgba(0,0,0,.5)}
.grab{width:40px;height:4px;border-radius:9px;background:#3a4656;margin:0 auto 12px}
.badge{position:absolute;width:24px;height:24px;border-radius:50%;background:#f85149;color:#fff;font-weight:800;font-size:13px;display:grid;place-items:center;box-shadow:0 0 0 3px rgba(248,81,73,.28)}
.crop{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:10px;background:#000}
.crop img{position:absolute;transform-origin:0 0}
.prob{display:grid;grid-template-columns:28px 1fr;gap:10px;margin:0 0 11px;font-size:14px;color:var(--tx2)}
.prob b{color:var(--tx)}
.prob i{width:24px;height:24px;border-radius:50%;background:#f85149;color:#fff;font-style:normal;font-weight:800;font-size:12.5px;display:grid;place-items:center;margin-top:1px}
.cmp{width:100%;font-size:14px}
.cmp th{text-align:left;color:var(--tx3);font-weight:600;font-size:12.5px;letter-spacing:.6px;text-transform:uppercase;padding:8px 12px;border-bottom:2px solid var(--line)}
.cmp td{padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:top;color:var(--tx2)}
.cmp td:first-child{color:var(--tx);font-weight:700;white-space:nowrap}
.sw{display:flex;gap:10px;align-items:center;font-size:13px;color:var(--tx2)}
.sw i{width:26px;height:26px;border-radius:7px;display:inline-block;border:1px solid rgba(255,255,255,.14)}
.sg{display:inline-grid;grid-auto-flow:column;gap:0;border:1px solid var(--line);border-radius:12px;overflow:hidden}
.sg span{padding:0 18px;height:46px;display:flex;align-items:center;gap:8px;font-size:15px;font-weight:600;color:var(--tx2);background:var(--panel);border-right:1px solid var(--line)}
.sg span:last-child{border-right:0}
.sg .g.on{background:rgba(63,185,80,.2);color:#56d364;box-shadow:inset 0 0 0 2px #3fb950}
.sg .y.on{background:rgba(210,153,34,.2);color:#e3b341;box-shadow:inset 0 0 0 2px #d29922}
.sg .r.on{background:rgba(248,81,73,.2);color:#ff7b72;box-shadow:inset 0 0 0 2px #f85149}
`;

/* ---------------------------------------------------------------- piccoli pezzi */
const C = [["🍕", "Pizzeria", 0], ["🔥", "Braceria", 1], ["🍳", "Cucina", 2], ["🍹", "Bar", 3]];
const cdot = i => `<i class="dot d${i}"></i>`;
const cname = i => `${cdot(i)}<span>${C[i][1]}</span>`;
const eur = v => v.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
const stepper = (q, u) => `<span class="step"><b>−</b><span class="num">${q} <span class="mut" style="font-weight:500;font-size:13px">${u}</span></span><b>+</b></span>`;
const win = (url, body, h) => `<div class="win"><div class="winbar"><i></i><i></i><i></i><span style="margin-left:10px">${url}</span></div><div class="app" style="${h ? "height:" + h + "px;" : ""}">${body}</div></div>`;
const head = (tabs, extra) => `<div class="apph"><div><div class="crumb">Acquisti e prezzi</div><h1>Ordini</h1></div><div class="row" style="gap:14px">${extra || ""}<div class="tabs">${tabs}</div></div></div>`;
const tabsOrd = on => ["Da ordinare|9", "In consegna|2", "Archivio|"].map((t, i) => { const [n, c] = t.split("|"); return `<div class="tab ${i === on ? "on" : ""}">${n}${c ? `<b>${c}</b>` : ""}</div>`; }).join("");
const nota = (t, d) => `<div class="note"><b>${t}</b>${d}</div>`;
const notes = a => `<div class="notes">${a.map(x => nota(x[0], x[1])).join("")}</div>`;
let nPag = 0;
const TOT = 14;
const pag = (kick, titolo, sub, body, note) => { nPag++; return `<section class="pag"><div class="top"><span>MarginMaster · Mock UI Ordini e Consegne</span><span>${nPag} / ${TOT}</span></div><div class="ph"><div class="kick">${kick}</div><h2>${titolo}</h2><div class="sub">${sub}</div></div>${body}${note ? notes(note) : ""}</section>`; };
const crop = (file, x, y, w, h, s, badges) => `<div class="crop" style="width:${Math.round(w * s)}px;height:${Math.round(h * s)}px"><img src="${img(file)}" style="width:${1440 * s}px;left:${-x * s}px;top:${-y * s}px">${(badges || []).map(([n, by, bx]) => `<div class="badge" style="top:${Math.round((by - y) * s) - 12}px;left:${bx == null ? 6 : bx}px">${n}</div>`).join("")}</div>`;

/* ---------------------------------------------------------------- dati */
const FORN = [
  { n: "Molino Rossi", righe: 3, centri: [0, 2], tot: 219.2, wa: false },
  { n: "Macello srl", righe: 1, centri: [1], tot: 336.0, wa: true },
  { n: "Bevande Distr", righe: 1, centri: [3], tot: 280.0, wa: false },
  { n: "Latticini Bari", righe: 1, centri: [0], tot: 142.2, wa: false },
  { n: "Ittica Adriatica", righe: 1, centri: [2], tot: 145.0, wa: false },
  { n: "Frantoio Puglia", righe: 1, centri: [2], tot: 114.0, wa: false },
];
const LISTA = [
  ["Farina 00 Pizza kg 25", "Molino Rossi", 0, 6, "sc"], ["Mozzarella fior di latte kg 3", "Latticini Bari", 0, 18, "kg"], ["Pomodoro pelato 2,5 kg", "Molino Rossi", 0, 4, "ct"],
  ["Entrecote Angus", "Macello srl", 1, 12, "kg"], ["Pancetta stufata ½ SV", "Buonomo srl", 1, 8, "kg"], ["Polpo verace T4", "Ittica Adriatica", 2, 10, "kg"],
  ["Farina 00 Pizza kg 25", "Molino Rossi", 2, 2, "sc"], ["Olio EVO 5 lt", "Frantoio Puglia", 2, 3, "ct"], ["Limoni sfusi", "Ortofrutta Sud", 3, 15, "kg"],
];

/* ================================================================ PAGINE */
const P = [];

/* 1 · copertina */
nPag++;
P.push(`<section class="pag" style="display:flex;flex-direction:column;justify-content:center;padding-left:120px">
 <div class="kick">MarginMaster · proposta di progetto grafico</div>
 <h2 style="font-size:64px;line-height:1.05;margin:14px 0 18px;max-width:1100px">Ordini e Consegne<br><span style="color:var(--acc)">da ridisegnare.</span></h2>
 <div class="sub" style="font-size:20px;max-width:900px">Tre alternative per ognuna delle due sezioni, sul computer e sul telefono, partendo da ciò che oggi non funziona nella pagina vera. Mock con dati di fantasia: nessun dato del cliente.</div>
 <div style="display:flex;gap:46px;margin-top:54px;color:var(--tx2);font-size:15px">
  <div><b style="color:var(--tx);display:block;font-size:34px">3 + 3</b>alternative (Ordini · Consegne)</div>
  <div><b style="color:var(--tx);display:block;font-size:34px">PC + telefono</b>chi ordina e chi riceve la merce</div>
  <div><b style="color:var(--tx);display:block;font-size:34px">1 scelta</b>a pag. 14: raccomandazione e passi</div>
 </div>
 <div style="position:absolute;right:90px;bottom:70px;color:var(--tx3);font-size:13px">14 novembre 2026 · per Walter</div></section>`);

/* 2 · com'e' oggi */
P.push(pag("Com'è oggi", "La pagina vera: tutto è sulla stessa pagina, e niente dice cosa fare",
  "Screenshot della sezione con dati verosimili. I numeri rossi sono i problemi che ho osservato, non ipotesi.",
  `<div style="display:grid;grid-template-columns:372px 1fr 436px 1fr;gap:26px;align-items:start">
   <div>${crop("oggi-ordini.png", 296, 400, 1144, 2150, 0.325, [[1, 530], [2, 650], [3, 1000], [4, 1560], [5, 2150]])}<div class="cap">Ordini › Da ordinare</div></div>
   <div style="padding-top:2px"><div style="font-weight:700;margin-bottom:12px">Ordini</div>
    <div class="prob"><i>1</i><div><b>Una pagina sola, oltre 2.000 px di scroll.</b> Aggiunta prodotti, liste dei 4 centri, 8 fornitori, ordine aperto, budget e contatti: l'azione che conta sta lontana da ciò che guardi.</div></div>
    <div class="prob"><i>2</i><div><b>Il modulo «Aggiungi» occupa 220 px fissi</b> anche quando non lo usi, e sono quattro passaggi (centro, ricerca, quantità, unità).</div></div>
    <div class="prob"><i>3</i><div><b>Quattro colonne strette:</b> i nomi vanno a capo, quantità e unità sono controlli minuscoli.</div></div>
    <div class="prob"><i>4</i><div><b>Otto righe quasi uguali</b> con «manca il numero WhatsApp» ripetuto in rosso: l'allarme perde significato e «Prepara l'ordine» è grigio come tutto il resto.</div></div>
    <div class="prob"><i>5</i><div><b>L'ordine aperto</b> mette tabella, 8 righe di messaggio e 5 bottoni in fila: l'invio si perde tra «Copia testo» ed «Elimina».</div></div></div>
   <div>${crop("oggi-consegne.png", 296, 400, 1144, 1080, 0.38, [[1, 440], [2, 700], [3, 625], [4, 880], [5, 1317]])}<div class="cap">Ordini › In consegna</div></div>
   <div style="padding-top:2px"><div style="font-weight:700;margin-bottom:12px">Consegne</div>
    <div class="prob"><i>1</i><div><b>Tutto attenuato:</b> il testo secondario è a 3,8:1 di contrasto (il minimo è 4,5:1) e i bottoni sono tutti uguali.</div></div>
    <div class="prob"><i>2</i><div><b>Tre bottoni identici su ogni riga</b>, alti 34 px: con le mani occupate si sbaglia riga o esito.</div></div>
    <div class="prob"><i>3</i><div><b>«0 su 3 arrivati» in grigio chiaro:</b> l'avanzamento non si vede.</div></div>
    <div class="prob"><i>4</i><div><b>«Conferma verifica» spento e piccolo</b> sembra un campo, non l'azione finale.</div></div>
    <div class="prob"><i>5</i><div><b>L'anomalia</b> compare in coda, senza colore finché non scegli: chi riceve non sa dove guardare.</div></div></div>
  </div>`));

/* 3 · principi */
P.push(pag("Principi", "Sei regole che valgono per tutte le alternative",
  "Nascono dai problemi della pagina precedente. Dove un'alternativa le rispetta in modo diverso, lo dico.",
  `<div style="display:grid;grid-template-columns:1.2fr 1fr;gap:34px">
   <div>
    ${[["1 · Un compito per schermata", "Chi ordina compone una lista e la manda; chi riceve controlla e conferma. Sono due mestieri: due modi di guardare la stessa pagina."],
      ["2 · L'azione principale è unica e sempre visibile", "Un solo bottone pieno per schermata («Prepara l'ordine», «Conferma verifica»). Gli altri sono secondari: contorno o testo."],
      ["3 · Lo stato si legge senza leggere", "Colore + icona + parola, mai solo il colore. Verde arrivato, giallo parziale, rosso mancante, blu da fare."],
      ["4 · Mai più di un allarme uguale ripetuto", "Se 8 fornitori non hanno il numero WhatsApp, lo si dice una volta, in alto, con un solo rimedio."],
      ["5 · Si usa anche con le mani sporche", "Bersagli da 44 px o più, quantità con − e +, nessun menu a tendina minuscolo. Il telefono non è un ripiego."],
      ["6 · Contrasto leggibile", "Testo secondario da 3,8:1 a 6,0:1; stati su fondo scuro oltre 6:1."]].map(r => `<div style="margin-bottom:22px"><div style="font-weight:700;font-size:18px">${r[0]}</div><div class="t2" style="font-size:16px">${r[1]}</div></div>`).join("")}
   </div>
   <div class="card" style="padding:20px 22px">
    <div style="font-weight:700;margin-bottom:12px">Contrasti misurati (su fondo pannello #151B23)</div>
    ${[["#6b7885", "grigio secondario oggi", "3,83 : 1", "r"], ["#8d9aa8", "grigio secondario proposto", "6,04 : 1", "g"], ["#3fb950", "verde · arrivato", "6,82 : 1", "g"], ["#d29922", "giallo · parziale", "6,86 : 1", "g"], ["#f85149", "rosso · mancante", "5,16 : 1", "g"], ["#58a6ff", "blu · da fare", "6,85 : 1", "g"]].map(r => `<div class="sw" style="margin:9px 0"><i style="background:${r[0]}"></i><span style="width:230px">${r[1]}</span><span class="num" style="font-weight:700;color:var(--tx)">${r[2]}</span><span class="chip ${r[3]}">${r[3] === "g" ? "ok" : "sotto soglia"}</span></div>`).join("")}
    <div style="font-weight:700;margin:22px 0 10px">Il bersaglio da toccare</div>
    <div class="row" style="gap:18px"><div style="width:44px;height:44px;border:2px solid var(--acc);border-radius:10px;display:grid;place-items:center;font-size:12px;color:var(--acc)">44</div><div class="t2" style="font-size:14px">44 px di lato, contro i 34 px attuali.<br>Tra due bersagli almeno 8 px.</div></div>
   </div></div>`));

/* 4 · ORDINI A */
const rowsA = LISTA.map((r, i) => `<tr style="border-top:1px solid var(--line)"><td style="padding:9px 14px"><div style="font-weight:600">${r[0]}</div><div class="mut" style="font-size:12.5px">${r[1]}</div></td>
  <td><span class="chip" style="gap:7px">${cdot(r[2])}${C[r[2]][1]}</span></td><td style="text-align:right">${stepper(r[3], r[4])}</td><td style="width:44px;text-align:center" class="mut">✕</td></tr>`).join("");
const fornA = FORN.slice(0, 4).map((f, i) => `<div style="padding:12px 14px;border-top:1px solid var(--line)${i === 0 ? ";background:rgba(88,166,255,.06)" : ""}">
  <div class="row" style="justify-content:space-between"><div><b style="font-size:15px">${f.n}</b> <span class="mut" style="font-size:13px">· ${f.righe} ${f.righe === 1 ? "prodotto" : "prodotti"}</span></div><b class="num">${eur(f.tot)}</b></div>
  <div class="row" style="justify-content:space-between;margin-top:8px"><div class="row" style="gap:6px">${f.centri.map(c => `<i class="dot d${c}"></i>`).join("")}${f.wa ? `<span class="chip g">WhatsApp ✓</span>` : `<span class="chip y">senza numero</span>`}</div>
  ${f.wa ? `<span class="btn pri sm">Prepara ordine →</span>` : `<span class="btn out sm">Prepara ordine →</span>`}</div></div>`).join("");
P.push(pag("Ordini · alternativa A", "«Cabina»: la lista a sinistra, cosa parte a destra",
  "Sul computer. La lista della spesa e il riepilogo per fornitore stanno nella stessa schermata: aggiungi a sinistra, vedi a destra l'effetto e manda.",
  win("gestionale-meduza.vercel.app · Ordini · Da ordinare",
    head(tabsOrd(0), `<span class="chip y" style="height:34px;padding:0 14px">⚠ 4 fornitori senza numero WhatsApp · <u>aggiungili</u></span>`)
    + `<div style="display:grid;grid-template-columns:1fr 520px;gap:18px;align-items:start">
    <div class="card"><div style="padding:14px 14px 10px"><div class="row" style="gap:10px"><div class="row card" style="flex:1;height:48px;padding:0 16px;background:var(--panel2);color:var(--tx3);gap:10px">🔎 Aggiungi un prodotto… <span style="margin-left:auto" class="chip">Ctrl K</span></div><span class="btn pri" style="height:48px">+ Aggiungi</span></div>
      <div class="row" style="gap:8px;margin-top:12px"><span class="chip b" style="height:32px;padding:0 14px">Tutti · 9</span>${C.map((c, i) => `<span class="chip" style="height:32px;padding:0 14px;gap:8px">${cdot(i)}${c[1]} · ${[3, 2, 2, 1][i]}</span>`).join("")}<span class="mut" style="margin-left:auto;font-size:13px">9 prodotti · 8 fornitori</span></div></div>
      <table><thead><tr style="color:var(--tx3);font-size:12px;text-transform:uppercase;letter-spacing:.6px"><th style="text-align:left;padding:6px 14px">Prodotto</th><th style="text-align:left">Centro</th><th style="text-align:right">Quantità</th><th></th></tr></thead><tbody>${rowsA}</tbody></table></div>
    <div style="display:flex;flex-direction:column;gap:14px"><div class="card"><div class="row" style="justify-content:space-between;padding:13px 14px"><b style="font-size:16px">Da mandare ai fornitori</b><span class="chip b">8 pronti</span></div>${fornA}<div style="padding:11px 14px;border-top:1px solid var(--line)" class="mut">+ altri 4 fornitori ▾</div></div>
      <div class="card" style="padding:13px 14px"><div class="row" style="justify-content:space-between;margin-bottom:10px"><b>Budget di agosto</b><span class="mut" style="font-size:13px">ordinato + in lista</span></div>
       ${[[0, 410, 180, 900], [2, 1130, 259, 1200]].map(b => { const tot = b[1] + b[2], over = tot > b[3]; return `<div style="margin:9px 0"><div class="row" style="justify-content:space-between;font-size:13.5px"><span class="row" style="gap:8px">${cdot(b[0])}${C[b[0]][1]}</span><span class="num" style="${over ? "color:#ff7b72;font-weight:700" : "color:var(--tx2)"}">${eur(tot)} su ${eur(b[3]).replace(",00", "")}${over ? " · oltre di " + eur(tot - b[3]).replace(",00", "") : ""}</span></div><div class="bar" style="margin-top:5px"><i style="width:${Math.min(100, b[1] / b[3] * 100)}%;background:var(--rp${b[0]})"></i></div></div>`; }).join("")}</div></div></div>`, 690),
  [["Aggiungere e controllare nello stesso colpo d'occhio", "A destra l'effetto di ogni riga aggiunta: valore, fornitore, budget. Non si scorre più per capire cosa si sta ordinando."], ["Una sola riga di allarme", "«4 fornitori senza numero» sta in alto, una volta, con il rimedio. Nei riquadri resta un piccolo segno giallo."], ["Il bottone principale cambia da solo", "Pieno e blu dove l'ordine si può mandare subito; contorno dove manca il numero."]]));

/* 5 · ORDINI A – prepara ordine */
P.push(pag("Ordini · alternativa A (continua)", "«Prepara l'ordine»: un passaggio solo, con l'anteprima di ciò che parte",
  "Al clic su «Prepara ordine →» si apre un pannello laterale sopra la pagina. Sostituisce il riquadro enorme con messaggio e cinque bottoni.",
  win("gestionale-meduza.vercel.app · Ordini · Da ordinare",
    head(tabsOrd(0)) + `<div style="opacity:.28;filter:blur(1px)"><div class="card" style="height:520px"></div></div>
    <div style="position:absolute;right:0;top:30px;bottom:0;width:760px;background:#131a22;border-left:1px solid var(--line);box-shadow:-30px 0 50px rgba(0,0,0,.55);padding:20px 24px;display:flex;flex-direction:column">
     <div class="row" style="justify-content:space-between"><div><div class="crumb">Ordine n. 10/2026</div><div style="font-size:23px;font-weight:700">Molino Rossi</div></div><span class="btn out sm">✕ Chiudi</span></div>
     <div class="row" style="gap:8px;margin:12px 0"><span class="chip b">3 prodotti</span><span class="chip">${cdot(0)}Pizzeria</span><span class="chip">${cdot(2)}Cucina</span><span class="chip g">WhatsApp 333 123 4567</span></div>
     <div class="card" style="padding:0 14px"><table style="font-size:14px">${[["Farina 00 Pizza kg 25", "8 sc", "158,40 €", "Pizzeria 6 · Cucina 2"], ["Pomodoro pelato 2,5 kg", "4 ct", "60,80 €", "Pizzeria 4"]].map(r => `<tr style="border-bottom:1px solid var(--line)"><td style="padding:11px 0;font-weight:600">${r[0]}<div class="mut" style="font-weight:400;font-size:12.5px">${r[3]}</div></td><td class="num" style="text-align:right">${r[1]}</td><td class="num" style="text-align:right;width:110px">${r[2]}</td></tr>`).join("")}<tr><td style="padding:11px 0" class="mut">Totale (ultimi prezzi di fattura)</td><td></td><td class="num" style="text-align:right;font-weight:800;font-size:16px">219,20 €</td></tr></table></div>
     <div style="font-weight:700;margin:16px 0 8px">Messaggio</div>
     <div style="background:#0b2a22;border:1px solid #1f5a47;border-radius:14px 14px 4px 14px;padding:14px 16px;font-size:14px;line-height:1.55;color:#d8f3e8;max-width:560px;align-self:flex-end;width:100%">Buongiorno Molino Rossi,<br>vorremmo ordinare:<br>1. Farina 00 Pizza kg 25 — 8 sc<br>2. Pomodoro pelato 2,5 kg — 4 ct<br><br>Grazie, Meduza<div style="text-align:right;font-size:11px;color:#7fb9a4;margin-top:6px">anteprima · 10:32</div></div>
     <div class="mut" style="font-size:12.5px;margin-top:6px">Il testo si può modificare. Il gestionale non spedisce: apre WhatsApp e lo manda chi preme «invia».</div>
     <div style="margin-top:auto;display:flex;gap:10px;align-items:center;padding-top:14px;border-top:1px solid var(--line)"><span class="btn out lg">Copia testo</span><span class="btn wa lg" style="flex:1">Apri WhatsApp e invia</span></div>
     <div class="row" style="gap:10px;margin-top:12px;font-size:14px"><span style="width:22px;height:22px;border:2px solid var(--tx3);border-radius:6px;display:inline-block"></span> Ho inviato l'ordine <span class="mut">(sposta in «In consegna»)</span></div></div>`, 690),
  [["Un solo percorso", "Messaggio → Apri WhatsApp → «Ho inviato». Il verde WhatsApp è l'unico verde pieno della schermata."], ["Elimina non è accanto a Invia", "«Elimina l'ordine» sparisce dal percorso principale: vive in un menu «⋯» del pannello."], ["Valore e centri a vista", "Totale ai prezzi di fattura e centro di ogni quantità: si controlla senza aprire altro."]]));

/* 6 · ORDINI B */
const accRow = (f, aperto) => aperto ? `<div class="card" style="margin-bottom:10px;border-color:#27507f"><div class="row" style="justify-content:space-between;padding:13px 16px"><div class="row" style="gap:12px"><b style="font-size:17px">▾ ${f.n}</b><span class="chip">${f.centri.map(c => cdot(c)).join("")}${f.centri.map(c => C[c][1]).join(" + ")}</span><span class="chip y">senza numero</span></div><div class="row" style="gap:14px"><b class="num" style="font-size:17px">${eur(f.tot)}</b><span class="btn pri">Prepara ordine →</span></div></div>
   <table style="font-size:14px"><tbody>${[["Farina 00 Pizza kg 25", "Pizzeria", 0, 6, "sc", "118,80"], ["Farina 00 Pizza kg 25", "Cucina", 2, 2, "sc", "39,60"], ["Pomodoro pelato 2,5 kg", "Pizzeria", 0, 4, "ct", "60,80"]].map(r => `<tr style="border-top:1px solid var(--line)"><td style="padding:9px 16px;font-weight:600">${r[0]}</td><td><span class="chip">${cdot(r[2])}${r[1]}</span></td><td style="text-align:right">${stepper(r[3], r[4])}</td><td class="num t2" style="text-align:right;padding-right:16px;width:100px">${r[5]} €</td></tr>`).join("")}</tbody></table></div>`
  : `<div class="card row" style="justify-content:space-between;padding:12px 16px;margin-bottom:8px"><div class="row" style="gap:12px"><b>▸ ${f.n}</b><span class="mut" style="font-size:13px">${f.righe} ${f.righe === 1 ? "prodotto" : "prodotti"}</span>${f.centri.map(c => cdot(c)).join("")}</div><div class="row" style="gap:14px"><span class="num t2">${eur(f.tot)}</span>${f.wa ? `<span class="chip g">numero ✓</span>` : `<span class="chip y">senza numero</span>`}</div></div>`;
P.push(pag("Ordini · alternativa B", "«Per fornitore»: tre passaggi, dall'idea all'invio",
  "Chi ordina ragiona per fornitore, non per centro. La pagina è una lista di fornitori da aprire, con i passaggi sempre in vista in alto.",
  win("gestionale-meduza.vercel.app · Ordini · Da ordinare",
    head(tabsOrd(0)) + `<div class="card row" style="padding:14px 20px;margin-bottom:14px;gap:0">${[["1", "Raccogli", "9 prodotti dai 4 centri", "g", "✓"], ["2", "Controlla", "6 fornitori · 1 senza numero", "b", "2"], ["3", "Invia", "1 ordine pronto, 0 mandati", "", "3"]].map((s, i) => `<div class="row" style="gap:12px;flex:1"><span style="width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font-weight:800;${s[3] === "g" ? "background:#1f5a2c;color:#56d364" : s[3] === "b" ? "background:var(--acc);color:#06101d" : "border:2px solid var(--line);color:var(--tx3)"}">${s[4]}</span><div><div style="font-weight:700">${s[1]}</div><div class="mut" style="font-size:13px">${s[2]}</div></div>${i < 2 ? `<span style="flex:1;height:2px;background:var(--line);margin:0 18px"></span>` : ""}</div>`).join("")}</div>
    <div style="display:grid;grid-template-columns:1fr 330px;gap:18px;align-items:start"><div>${accRow(FORN[0], true)}${accRow(FORN[1])}${accRow(FORN[2])}${accRow(FORN[3])}${accRow(FORN[4])}</div>
     <div style="display:flex;flex-direction:column;gap:14px"><div class="card" style="padding:14px"><b>Aggiungi un prodotto</b><div class="row card" style="height:44px;padding:0 14px;margin-top:10px;background:var(--panel2);color:var(--tx3)">🔎 Cerca tra gli acquisti…</div><div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap">${C.map((c, i) => `<span class="chip" style="height:30px;gap:7px">${cdot(i)}${c[1]}</span>`).join("")}</div><div class="mut" style="font-size:12.5px;margin-top:10px">Abituali in questi giorni: Limoni · Birra 33 cl · Mozzarella</div></div>
      <div class="card" style="padding:14px"><b>Budget</b>${[[0, 590, 900], [2, 1389, 1200]].map(b => `<div style="margin:11px 0 0"><div class="row" style="justify-content:space-between;font-size:13px"><span class="row" style="gap:7px">${cdot(b[0])}${C[b[0]][1]}</span><span class="num" style="${b[1] > b[2] ? "color:#ff7b72;font-weight:700" : ""}">${b[1]} / ${b[2]}</span></div><div class="bar" style="margin-top:4px"><i style="width:${Math.min(100, b[1] / b[2] * 100)}%;background:${b[1] > b[2] ? "var(--bad)" : "var(--rp" + b[0] + ")"}"></i></div></div>`).join("")}</div>
      <div class="card" style="padding:14px;border-color:#6b5316;background:rgba(210,153,34,.07)"><b style="color:#e3b341">1 passaggio bloccato</b><div class="t2" style="font-size:13.5px;margin-top:4px">Per 6 fornitori manca il numero WhatsApp. Aggiungilo una volta e resta salvato.</div><span class="btn out sm" style="margin-top:10px">Aggiungi i numeri</span></div></div></div>`, 690),
  [["Si capisce a che punto si è", "I tre passaggi dicono cosa è fatto, cosa si sta facendo e cosa resta. Niente più «cosa devo premere adesso?»."], ["Ogni fornitore è una riga che si apre", "Aperto mostra i prodotti e da quale centro vengono; chiuso resta una riga sola. Sparisce la lunga lista di bottoni uguali."], ["Aggiungere resta a portata di mano", "Colonna destra: ricerca, centri, abituali e budget. Più compatta del modulo attuale."]]));

/* 7 · ORDINI C - telefono */
const ph = (inner, bn, cap) => `<div><div class="phone"><div class="sb"><span>10:32</span><span>▂▄▆ 82%</span></div>${inner}${bn ? `<div class="bn"><div class="${bn === 1 ? "on" : ""}">🛒<br>Da ordinare</div><div class="${bn === 2 ? "on" : ""}">🚚<br>In consegna</div><div>🗂<br>Archivio</div></div>` : ""}</div><div class="cap">${cap}</div></div>`;
P.push(pag("Ordini · alternativa C", "«Telefono»: il carrello della cucina, in tasca",
  "Chi si accorge che manca la farina è in cucina, non in ufficio. La lista deve potersi riempire in dieci secondi con una mano sola.",
  `<div class="phones" style="margin-top:-6px">
   ${ph(`<div class="hd"><div class="row" style="justify-content:space-between"><h3>Da ordinare</h3><span class="chip b">9</span></div>
     <div class="row card" style="height:46px;padding:0 14px;margin:12px 0 10px;background:var(--panel2);color:var(--tx3)">🔎 Cerca o aggiungi…</div>
     <div class="row" style="gap:7px;overflow:hidden">${C.map((c, i) => `<span class="chip ${i === 0 ? "b" : ""}" style="height:34px;padding:0 13px;gap:7px">${cdot(i)}${c[1]}</span>`).join("")}</div></div>
     <div style="padding:2px 14px">${LISTA.slice(0, 3).map(r => `<div class="card" style="padding:12px 14px;margin-bottom:9px"><div style="font-weight:700;font-size:15px">${r[0]}</div><div class="mut" style="font-size:12.5px">${r[1]}</div><div class="row" style="justify-content:space-between;margin-top:9px"><span class="step" style="height:44px"><b style="width:44px">−</b><span class="num" style="min-width:58px">${r[3]} ${r[4]}</span><b style="width:44px">+</b></span><span class="mut" style="font-size:22px">🗑</span></div></div>`).join("")}</div>
     <div style="position:absolute;right:16px;bottom:78px;width:58px;height:58px;border-radius:50%;background:var(--acc);color:#06101d;display:grid;place-items:center;font-size:30px;font-weight:600;box-shadow:0 10px 24px rgba(88,166,255,.4)">+</div>
     <div style="position:absolute;left:14px;right:84px;bottom:84px;height:48px;border-radius:12px;background:#1d2c3f;border:1px solid #27507f;display:flex;align-items:center;justify-content:space-between;padding:0 14px;font-weight:700">8 fornitori pronti <span class="mut">→</span></div>`, 1, "1 · La lista del mio centro")}
   ${ph(`<div class="hd"><h3>Da ordinare</h3></div><div style="padding:0 14px;opacity:.35">${LISTA.slice(0, 2).map(r => `<div class="card" style="padding:12px 14px;margin-bottom:9px;height:84px"></div>`).join("")}</div>
     <div class="sheet" style="height:520px"><div class="grab"></div><div style="font-weight:700;font-size:17px;margin-bottom:10px">Aggiungi a ${cdot(2)} Cucina</div>
      <div class="row card" style="height:48px;padding:0 14px;background:var(--panel2)">🔎 <span style="margin-left:8px">farin</span><span class="mut" style="margin-left:auto">✕</span></div>
      <div style="margin-top:10px">${[["Farina 00 Pizza kg 25", "Molino Rossi · ultimo 19,80 €/sc"], ["Farina di semola 25 kg", "Molino Rossi · ultimo 22,00 €/sc"], ["Farina integrale 5 kg", "Molino Rossi · ultimo 6,40 €/kg"]].map((r, i) => `<div style="padding:11px 4px;border-bottom:1px solid var(--line);${i === 0 ? "background:rgba(88,166,255,.08);border-radius:8px;padding-left:10px" : ""}"><b style="font-size:14.5px">${r[0]}</b><div class="mut" style="font-size:12.5px">${r[1]}</div></div>`).join("")}</div>
      <div class="row" style="justify-content:space-between;margin:14px 0 12px"><span class="step" style="height:52px"><b style="width:52px">−</b><span class="num" style="min-width:60px;font-size:19px">2</span><b style="width:52px">+</b></span><span class="sg" style="grid-auto-flow:column"><span class="b" style="height:42px;padding:0 12px;background:rgba(88,166,255,.18);color:#79b8ff">sc</span><span style="height:42px;padding:0 12px">kg</span><span style="height:42px;padding:0 12px">ct</span></span></div>
      <span class="btn pri lg" style="width:100%">Aggiungi a Cucina</span></div>`, 1, "2 · Aggiungere: ricerca, quantità, unità")}
   ${ph(`<div class="hd"><h3>Pronti da inviare</h3><div class="mut" style="font-size:13px">8 fornitori · 1.288 €</div></div>
     <div style="padding:0 14px">${[[FORN[1], 1], [FORN[0], 0]].map(([f, ok]) => `<div class="card" style="padding:13px 14px;margin-bottom:10px"><div class="row" style="justify-content:space-between"><b style="font-size:15.5px">${f.n}</b><b class="num">${eur(f.tot)}</b></div><div class="mut" style="font-size:12.5px;margin:2px 0 10px">${f.righe} ${f.righe === 1 ? "prodotto" : "prodotti"} · ${f.centri.map(c => C[c][1]).join(" + ")}</div>${ok ? `<span class="btn wa" style="width:100%;height:46px">Invia su WhatsApp</span>` : `<span class="btn out" style="width:100%;height:46px">Aggiungi il numero</span>`}</div>`).join("")}
      <div style="background:#0b2a22;border:1px solid #1f5a47;border-radius:14px 14px 4px 14px;padding:12px 14px;font-size:13px;color:#d8f3e8;line-height:1.5"><b>Anteprima</b><br>Buongiorno Macello srl, vorremmo ordinare: 1. Entrecote Angus — 12 kg. Grazie, Meduza</div>
      <div class="mut" style="font-size:12px;text-align:center;margin-top:10px">Dopo l'invio: «Ho inviato» sposta l'ordine in «In consegna»</div></div>`, 1, "3 · Mandare: un fornitore, un tocco")}
  </div>`,
  [["Una mano, dieci secondi", "Quantità con − e + da 44 px; l'unità si cambia con un tocco; il pulsante «+» è sempre raggiungibile col pollice."], ["La lista è del tuo centro", "Chi lavora in pizzeria vede la pizzeria. Gli altri centri sono a un tocco, non nello scorrimento."], ["Mandare è l'ultimo passo", "La riga «8 fornitori pronti →» porta al riepilogo; ogni fornitore ha un solo bottone."]]));

/* 8 · confronto ordini */
P.push(pag("Ordini · confronto", "Quale scegliere per Ordini",
  "Le tre alternative non sono esclusive: B è la struttura di fondo, A è la sua versione più densa per il computer, C è la stessa lista in versione telefono.",
  `<table class="cmp"><thead><tr><th></th><th>A · Cabina</th><th>B · Per fornitore</th><th>C · Telefono</th></tr></thead><tbody>
    <tr><td>Per chi</td><td>Ufficio, chi gestisce molte righe</td><td>Chi manda gli ordini ai fornitori</td><td>Chi è in cucina e vede cosa manca</td></tr>
    <tr><td>Punto di forza</td><td>Aggiungi e vedi l'effetto nella stessa schermata</td><td>Il flusso «raccogli → controlla → invia» è esplicito</td><td>Si usa con una mano, in dieci secondi</td></tr>
    <tr><td>Punto debole</td><td>Richiede schermo largo; due colonne dense</td><td>Più passaggi; meno adatto a molte righe da modificare</td><td>Poco spazio per budget e confronti</td></tr>
    <tr><td>Cosa cambia nel codice</td><td>Riorganizza <code>views_ordini.js</code> in due colonne e un pannello laterale; nessun dato nuovo</td><td>Raggruppa per fornitore (il dato c'è già); la barra dei passaggi è nuova</td><td>Stesse funzioni, layout a una colonna; aggiunta rapida come pannello dal basso</td></tr>
    <tr><td>Rischio</td><td>Basso</td><td>Basso</td><td>Medio: va provato sui telefoni veri</td></tr>
    <tr><td>Mia scelta</td><td><span class="chip g">sì, sul computer</span></td><td><span class="chip g">sì, come impianto</span></td><td><span class="chip g">sì, stessa pagina responsiva</span></td></tr></tbody></table>
   <div class="card" style="margin-top:22px;padding:18px 22px;border-color:#27507f"><b style="font-size:16px">Raccomandazione per Ordini</b><div class="t2" style="margin-top:6px;font-size:15px">Partire da <b style="color:var(--tx)">B</b> (fornitore → passaggi) con la <b style="color:var(--tx)">colonna destra di A</b> (aggiunta, budget, avvisi) e il <b style="color:var(--tx)">pannello «Prepara ordine»</b> di A. Sul telefono la stessa pagina diventa <b style="color:var(--tx)">C</b>. È un lavoro di sola vista: non toglie né cambia nessun dato.</div></div>`));

/* 9 · CONSEGNE A */
const prodC = (nome, det, sel, q) => `<div class="row" style="justify-content:space-between;padding:14px 18px;border-top:1px solid var(--line);${sel === "g" ? "background:rgba(63,185,80,.06)" : sel === "y" ? "background:rgba(210,153,34,.07)" : sel === "r" ? "background:rgba(248,81,73,.07)" : ""}">
  <div class="row" style="gap:14px"><span style="width:6px;height:46px;border-radius:4px;background:${sel === "g" ? "var(--ok)" : sel === "y" ? "var(--warn)" : sel === "r" ? "var(--bad)" : "var(--line)"}"></span><div><div style="font-weight:700;font-size:16.5px">${nome}</div><div class="mut" style="font-size:13.5px">${det}</div></div></div>
  <div class="row" style="gap:16px">${sel === "y" ? `<div class="row" style="gap:8px"><span class="mut" style="font-size:13px">arrivati</span>${stepper(q, "sc")}</div>` : ""}<span class="sg"><span class="g ${sel === "g" ? "on" : ""}">✓ Arrivato</span><span class="y ${sel === "y" ? "on" : ""}">◐ Parziale</span><span class="r ${sel === "r" ? "on" : ""}">✕ Non arrivato</span></span></div></div>`;
P.push(pag("Consegne · alternativa A", "«Lista di controllo»: ogni riga ha tre risposte grandi e colorate",
  "Sul computer o sul tablet alla porta di carico. Tutto ciò che serve per verificare una consegna sta in una colonna, con l'esito sempre visibile.",
  win("gestionale-meduza.vercel.app · Ordini · In consegna",
    head(tabsOrd(1)) + `<div class="row" style="justify-content:space-between;margin-bottom:12px"><div style="font-size:15px"><b>2 ordini in attesa di merce</b> <span class="mut">· 6 prodotti da controllare</span></div><span class="chip" style="gap:8px">ⓘ Come funziona</span></div>
   <div class="card" style="margin-bottom:14px"><div class="row" style="justify-content:space-between;padding:14px 18px"><div class="row" style="gap:12px"><b style="font-size:18px">n. 9/2026 · Molino Rossi</b><span class="chip g">Inviato il 18/08</span><span class="chip y">parziale</span></div><div class="row" style="gap:18px"><b class="num">285,20 €</b><div style="width:170px"><div class="mut" style="font-size:12.5px;margin-bottom:4px">3 di 4 controllati</div><div class="bar"><i style="width:75%;background:var(--ok)"></i></div></div></div></div>
    ${prodC("Farina 00 Pizza kg 25", "8 sc ordinati · consegna del 19/08: 7 arrivati", "y", 7)}${prodC("Pomodoro pelato 2,5 kg", "4 ct ordinati", "g")}${prodC("Semola rimacinata 25 kg", "3 sc ordinati", "r")}${prodC("Passata di pomodoro 700 g", "6 ct ordinati", null)}</div>
   <div class="card row" style="position:absolute;left:26px;right:26px;bottom:14px;padding:12px 18px;justify-content:space-between;background:#18202a;border-color:#27507f;box-shadow:0 -12px 30px rgba(0,0,0,.5)"><div class="row" style="gap:14px"><span class="chip g">1 arrivato</span><span class="chip y">1 parziale</span><span class="chip r">1 non arrivato</span><span class="chip">1 da controllare</span></div><div class="row" style="gap:10px"><span class="btn out">Tutto arrivato</span><span class="btn ok lg" style="height:46px">Conferma verifica (3 di 4)</span></div></div>`, 690),
  [["Lo stato si vede prima di leggere", "Ogni riga ha una barra colorata a sinistra e lo sfondo tenue dell'esito: in un'occhiata sai cosa manca da controllare."], ["Tre bottoni grandi, sempre accesi", "46 px di altezza, con icona e parola; quello scelto si riempie. Parziale apre subito la quantità arrivata."], ["L'azione finale non si perde", "Barra fissa in fondo con i conteggi per esito e un solo bottone verde. «Tutto arrivato» è secondario."]]));

/* 10 · CONSEGNE B */
const ordCard = (n, f, tot, stato, prog, on) => `<div class="card" style="padding:14px 16px;margin-bottom:10px;${on ? "border-color:#27507f;background:#17202c" : ""}"><div class="row" style="justify-content:space-between"><b>n. ${n}/2026</b>${stato}</div><div style="font-size:16.5px;font-weight:700;margin:2px 0">${f}</div><div class="row" style="justify-content:space-between;font-size:13px" ><span class="mut">inviato il 18/08</span><span class="num t2">${tot}</span></div><div class="bar" style="margin-top:9px"><i style="width:${prog}%;background:${prog === 100 ? "var(--ok)" : "var(--warn)"}"></i></div></div>`;
P.push(pag("Consegne · alternativa B", "«Elenco e dettaglio»: scegli l'ordine a sinistra, verifica a destra",
  "Quando gli ordini in arrivo sono molti. A sinistra tutti con il loro stato; a destra quello aperto, con riepilogo dei conteggi e anomalia in evidenza.",
  win("gestionale-meduza.vercel.app · Ordini · In consegna",
    head(tabsOrd(1)) + `<div style="display:grid;grid-template-columns:330px 1fr 290px;gap:18px;align-items:start">
    <div><div class="row" style="gap:8px;margin-bottom:10px"><span class="chip b">Da controllare · 2</span><span class="chip">Parziali · 1</span></div>${ordCard(8, "Macello srl", "682,50 €", `<span class="chip">da controllare</span>`, 0)}${ordCard(9, "Molino Rossi", "285,20 €", `<span class="chip y">parziale</span>`, 50, true)}${ordCard(7, "Ittica Adriatica", "211,00 €", `<span class="chip">non inviato</span>`, 0)}</div>
    <div class="card"><div style="padding:16px 20px;border-bottom:1px solid var(--line)"><div class="row" style="justify-content:space-between"><div><div class="mut" style="font-size:13px">n. 9/2026 · inviato il 18/08/2026</div><div style="font-size:23px;font-weight:700">Molino Rossi</div></div><div style="text-align:right"><div class="mut" style="font-size:12.5px">DDT</div><div style="font-weight:700">55/B</div></div></div>
      <div class="row" style="gap:6px;margin-top:12px"><span class="tab on" style="padding:7px 14px;font-size:13.5px">Prodotti</span><span class="tab" style="padding:7px 14px;font-size:13.5px">Messaggio</span><span class="tab" style="padding:7px 14px;font-size:13.5px">Consegne registrate · 1</span></div></div>
      <div style="margin:14px 20px;border-radius:10px;padding:12px 14px;background:rgba(210,153,34,.1);border:1px solid #6b5316;display:flex;justify-content:space-between;align-items:center"><div><b style="color:#e3b341">⚠ Consegna incompleta</b><div class="t2" style="font-size:13.5px">1 prodotto arrivato in parte · 1 non arrivato</div></div><span class="btn wa sm">Segnala al fornitore</span></div>
      <table style="font-size:14.5px">${[["Farina 00 Pizza kg 25", "8 sc", "7 sc", "1", "y"], ["Pomodoro pelato 2,5 kg", "4 ct", "4 ct", "—", "g"], ["Semola rimacinata 25 kg", "3 sc", "0", "3", "r"]].map(r => `<tr style="border-top:1px solid var(--line)"><td style="padding:13px 20px;font-weight:700"><span class="dot" style="background:var(--${r[4] === "g" ? "ok" : r[4] === "y" ? "warn" : "bad"});margin-right:10px"></span>${r[0]}</td><td class="num t2">${r[1]} ordinati</td><td class="num" style="font-weight:700">${r[2]} arrivati</td><td class="num mut">${r[3] === "—" ? "" : "mancano " + r[3]}</td><td style="text-align:right;padding-right:20px"><span class="btn out sm">Modifica</span></td></tr>`).join("")}</table></div>
    <div style="display:flex;flex-direction:column;gap:14px"><div class="card" style="padding:16px"><b>Riepilogo verifica</b><div class="row" style="gap:16px;margin-top:12px"><div style="width:92px;height:92px;border-radius:50%;background:conic-gradient(var(--ok) 0 33%,var(--warn) 0 66%,var(--bad) 0 100%);display:grid;place-items:center"><div style="width:60px;height:60px;border-radius:50%;background:var(--panel);display:grid;place-items:center;font-weight:800;font-size:17px">3/3</div></div><div style="font-size:13.5px;line-height:1.9"><span class="dot" style="background:var(--ok)"></span> 1 arrivato<br><span class="dot" style="background:var(--warn)"></span> 1 parziale<br><span class="dot" style="background:var(--bad)"></span> 1 non arrivato</div></div>
      <span class="btn ok lg" style="width:100%;margin-top:16px">Conferma verifica</span><div class="mut" style="font-size:12.5px;margin-top:8px">Registra 11 unità arrivate. Il resto resta da ricevere.</div></div>
      <div class="card" style="padding:14px"><b style="font-size:14px">Fatture e consegne che non combaciano</b><div class="mut" style="font-size:12.5px;margin-top:4px">1 prodotto · Farina Pizza Special · fatt. 16894</div></div></div></div>`, 690),
  [["Si lavora un ordine per volta", "L'elenco a sinistra è l'indice; non si scorre una pagina lunga con tutti gli ordini aperti insieme."], ["L'anomalia ha il suo posto", "Banner giallo in cima al dettaglio con «Segnala al fornitore» già pronto. Non compare in coda alla pagina."], ["Il riepilogo è un grafico, non una frase", "Il cerchio con i tre esiti e il numero di controllati sostituisce «0 su 3 prodotti arrivati» in grigio."]]));

/* 11 · CONSEGNE C - telefono */
P.push(pag("Consegne · alternativa C", "«Un prodotto alla volta»: la consegna al banco, col telefono in mano",
  "Chi riceve la merce non ha le mani libere. Una schermata, un prodotto, tre risposte grandi. Alla fine un riepilogo e, se serve, il messaggio al fornitore.",
  `<div class="phones" style="margin-top:-6px">
   ${ph(`<div class="hd"><h3>In consegna</h3><div class="mut" style="font-size:13px">2 ordini in attesa di merce</div></div><div style="padding:0 14px">
     ${[["Macello srl", "n. 8/2026", "3 prodotti", "da controllare", ""], ["Molino Rossi", "n. 9/2026", "4 prodotti · 1 controllato", "parziale", "y"]].map(r => `<div class="card" style="padding:15px 14px;margin-bottom:12px"><div class="row" style="justify-content:space-between"><b style="font-size:17px">${r[0]}</b><span class="chip ${r[4]}">${r[3]}</span></div><div class="mut" style="font-size:13px;margin:2px 0 12px">${r[1]} · ${r[2]}</div><span class="btn pri" style="width:100%;height:50px">Controlla la consegna</span></div>`).join("")}</div>`, 2, "1 · Gli ordini in arrivo")}
   ${ph(`<div class="hd"><div class="row" style="justify-content:space-between"><span class="mut">✕ Esci</span><span class="mut" style="font-size:13px">2 di 4</span></div><div class="row" style="gap:5px;margin-top:10px">${[1, 1, 0, 0].map((v, i) => `<i style="flex:1;height:5px;border-radius:9px;background:${v ? "var(--ok)" : i === 2 ? "var(--acc)" : "#2a3441"}"></i>`).join("")}</div></div>
     <div style="padding:10px 18px"><div class="mut" style="font-size:13px">Molino Rossi · n. 9/2026</div><div style="font-size:25px;font-weight:800;letter-spacing:-.4px;line-height:1.15;margin:6px 0 14px">Semola rimacinata 25 kg</div>
      <div class="card" style="padding:16px;text-align:center"><div class="mut" style="font-size:13px">Ordinati</div><div class="num" style="font-size:44px;font-weight:800">3 <span style="font-size:20px" class="mut">sc</span></div></div></div>
     <div style="position:absolute;left:14px;right:14px;bottom:20px;display:flex;flex-direction:column;gap:10px"><span class="btn lg" style="height:64px;background:rgba(63,185,80,.2);border:2px solid #3fb950;color:#56d364;font-size:19px">✓ Arrivato tutto</span><span class="btn lg" style="height:64px;background:rgba(210,153,34,.14);border:2px solid #6b5316;color:#e3b341;font-size:19px">◐ Arrivato in parte</span><span class="btn lg" style="height:64px;background:rgba(248,81,73,.14);border:2px solid #7a2b27;color:#ff7b72;font-size:19px">✕ Non è arrivato</span></div>`, 0, "2 · Il prodotto: tre risposte")}
   ${ph(`<div class="hd"><div class="row" style="justify-content:space-between"><span class="mut">‹ Indietro</span><span class="mut" style="font-size:13px">3 di 4</span></div></div>
     <div style="padding:6px 18px"><div class="mut" style="font-size:13px">Farina 00 Pizza kg 25</div><div style="font-size:21px;font-weight:800;margin:4px 0 16px">Quanti ne sono arrivati?</div>
      <div class="card" style="padding:14px;text-align:center"><div class="num" style="font-size:52px;font-weight:800;color:#e3b341">7 <span style="font-size:20px" class="mut">su 8 sc</span></div><div class="mut" style="font-size:13px">mancano 1</div></div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:16px">${["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "⌫"].map(k => `<div style="height:56px;border-radius:12px;background:var(--panel2);border:1px solid var(--line);display:grid;place-items:center;font-size:21px;font-weight:600">${k}</div>`).join("")}</div></div>
     <div style="position:absolute;left:14px;right:14px;bottom:20px"><span class="btn pri lg" style="width:100%">Conferma 7 sc</span></div>`, 0, "3 · Parziale: la quantità")}
   ${ph(`<div class="hd"><h3>Riepilogo</h3><div class="mut" style="font-size:13px">Molino Rossi · n. 9/2026</div></div><div style="padding:0 14px">
     ${[["Farina 00 Pizza kg 25", "7 su 8 sc", "y"], ["Pomodoro pelato 2,5 kg", "4 su 4 ct", "g"], ["Semola rimacinata", "0 su 3 sc", "r"], ["Passata 700 g", "6 su 6 ct", "g"]].map(r => `<div class="card row" style="justify-content:space-between;padding:11px 13px;margin-bottom:8px;border-left:4px solid var(--${r[2] === "g" ? "ok" : r[2] === "y" ? "warn" : "bad"})"><div style="font-weight:700;font-size:14.5px">${r[0]}</div><span class="chip ${r[2]}">${r[1]}</span></div>`).join("")}
     <div style="border-radius:12px;padding:12px 13px;background:rgba(210,153,34,.1);border:1px solid #6b5316;margin-top:12px"><b style="color:#e3b341">⚠ Consegna incompleta</b><div class="t2" style="font-size:13px">Mancano 1 sc di farina e 3 sc di semola.</div><span class="btn wa" style="width:100%;height:44px;margin-top:10px">Segnala al fornitore</span></div></div>
     <div style="position:absolute;left:14px;right:14px;bottom:20px"><span class="btn ok lg" style="width:100%">Conferma verifica</span></div>`, 0, "4 · Riepilogo e anomalia")}
  </div>`,
  [["La schermata fa una sola cosa", "Il prodotto è grande, i tre esiti sono tre blocchi da 64 px: non c'è modo di toccare la riga sbagliata."], ["Il progresso è una barra", "Quattro segmenti in alto: verde fatto, blu adesso, grigio da fare. Si capisce quanto manca."], ["La quantità non è un campo di testo", "Per «parziale» compare un tastierino numerico grande: niente tastiera del telefono, niente errori."]]));

/* 12 · foglio dei componenti */
P.push(pag("Consegne e Ordini · componenti", "I pezzi che le alternative condividono",
  "Se si sceglie una direzione, questi componenti sostituiscono quelli attuali in tutta la sezione e restano uguali nelle due pagine.",
  `<div style="display:grid;grid-template-columns:1fr 1fr;gap:26px">
   <div class="card" style="padding:20px 22px"><b>Esito di un prodotto</b><div style="margin:14px 0"><span class="sg"><span class="g on">✓ Arrivato</span><span class="y">◐ Parziale</span><span class="r">✕ Non arrivato</span></span></div>
    <div style="margin:14px 0"><span class="sg"><span class="g">✓ Arrivato</span><span class="y on">◐ Parziale</span><span class="r">✕ Non arrivato</span></span></div><div style="margin:14px 0"><span class="sg"><span class="g">✓ Arrivato</span><span class="y">◐ Parziale</span><span class="r on">✕ Non arrivato</span></span></div>
    <div class="t2" style="font-size:13.5px">46 px di altezza · icona + parola + colore · quello scelto si riempie e prende il bordo. Senza scelta restano tutti neutri: «da controllare».</div></div>
   <div class="card" style="padding:20px 22px"><b>Stati di un ordine</b><div class="row" style="gap:10px;flex-wrap:wrap;margin:14px 0"><span class="chip">non inviato</span><span class="chip b">da ricevere</span><span class="chip y">parziale</span><span class="chip g">consegnato</span><span class="chip r">chiuso con mancanze</span></div>
    <b>Bottoni</b><div class="row" style="gap:12px;margin:14px 0;flex-wrap:wrap"><span class="btn pri">Prepara ordine →</span><span class="btn ok">Conferma verifica</span><span class="btn wa">Apri WhatsApp</span><span class="btn out">Secondario</span><span class="btn dis">Disattivo</span></div>
    <div class="t2" style="font-size:13.5px">Un solo bottone pieno per schermata. Blu = avanti, verde = chiudo una verifica, verde WhatsApp = invio.</div></div>
   <div class="card" style="padding:20px 22px"><b>Quantità</b><div class="row" style="gap:26px;margin:14px 0"><div><div class="mut" style="font-size:12px;margin-bottom:6px">compatta · PC</div>${stepper(6, "sc")}</div><div><div class="mut" style="font-size:12px;margin-bottom:6px">grande · telefono</div><span class="step" style="height:52px"><b style="width:52px">−</b><span class="num" style="min-width:70px;font-size:19px">6 sc</span><b style="width:52px">+</b></span></div></div><div class="t2" style="font-size:13.5px">Sempre − e +, mai il campo di testo come unico modo.</div></div>
   <div class="card" style="padding:20px 22px"><b>Un solo avviso, non otto</b><div style="border-radius:12px;padding:12px 14px;background:rgba(210,153,34,.1);border:1px solid #6b5316;margin:14px 0;display:flex;justify-content:space-between;align-items:center"><div><b style="color:#e3b341">Per 4 fornitori manca il numero WhatsApp</b><div class="t2" style="font-size:13px">Aggiungilo una volta: resta salvato per gli ordini futuri.</div></div><span class="btn out sm">Aggiungi i numeri</span></div><div class="t2" style="font-size:13.5px">Oggi lo stesso testo compare in rosso su ognuno degli 8 fornitori.</div></div></div>`));

/* 13 · confronto consegne */
P.push(pag("Consegne · confronto", "Quale scegliere per Consegne",
  "Anche qui le alternative si combinano: la logica dei tre esiti (A) vale ovunque; l'elenco con dettaglio (B) serve quando gli ordini sono tanti; il percorso a schermate (C) è il telefono.",
  `<table class="cmp"><thead><tr><th></th><th>A · Lista di controllo</th><th>B · Elenco e dettaglio</th><th>C · Un prodotto alla volta</th></tr></thead><tbody>
    <tr><td>Per chi</td><td>Chi riceve con PC o tablet</td><td>Chi gestisce più consegne contemporaneamente</td><td>Chi riceve al banco con il telefono</td></tr>
    <tr><td>Punto di forza</td><td>Tutto in una colonna, esito sempre visibile</td><td>Un ordine per volta, anomalia e riepilogo in evidenza</td><td>Impossibile sbagliare riga; quantità con tastierino</td></tr>
    <tr><td>Punto debole</td><td>Con molti prodotti la lista è lunga</td><td>Tre colonne: serve schermo largo</td><td>Più tocchi per un ordine con molti prodotti</td></tr>
    <tr><td>Cosa cambia nel codice</td><td>Nuovo componente a tre esiti; barra fissa in fondo</td><td>Layout a due/tre colonne; tab Prodotti · Messaggio · Consegne</td><td>Percorso a schermate sul telefono; tastierino numerico</td></tr>
    <tr><td>Rischio</td><td>Basso</td><td>Medio: layout nuovo</td><td>Medio: va provato al banco</td></tr>
    <tr><td>Mia scelta</td><td><span class="chip g">sì, base di tutto</span></td><td><span class="chip">solo se gli ordini crescono</span></td><td><span class="chip g">sì, sul telefono</span></td></tr></tbody></table>
   <div class="card" style="margin-top:22px;padding:18px 22px;border-color:#27507f"><b style="font-size:16px">Raccomandazione per Consegne</b><div class="t2" style="margin-top:6px;font-size:15px">Realizzare <b style="color:var(--tx)">A</b> sul computer e sul tablet, con il riepilogo e il banner d'anomalia di <b style="color:var(--tx)">B</b>; sul telefono la versione <b style="color:var(--tx)">C</b>. I tre esiti (arrivato, parziale, non arrivato) non cambiano: cambia come si vedono e quanto sono grandi da toccare.</div></div>`));

/* 14 · raccomandazione e passi */
P.push(pag("Decisione", "Cosa farei, in che ordine, e cosa mi serve da te",
  "Il lavoro è solo grafico: nessuno schema nuovo, nessun cambio ai dati, nessun passaggio dal Pi. Si pubblica a pezzi e si può tornare indietro.",
  `<div style="display:grid;grid-template-columns:1.1fr 1fr;gap:34px"><div>
    <b style="font-size:17px">Ordine di lavoro proposto</b>
    ${[["1", "Consegne A + banner d'anomalia", "È la pagina con il problema più grave (illeggibile e con bersagli piccoli) e si può fare in un blocco solo."], ["2", "Ordini: struttura B con colonna di A", "Raggruppa per fornitore, aggiunge i tre passaggi e il pannello «Prepara ordine»."], ["3", "Telefono: Ordini C e Consegne C", "Dopo aver provato 1 e 2 su un telefono vero in cucina."], ["4", "Contrasti e dimensioni in tutta la sezione", "Il grigio secondario a 6,0:1 e i bersagli da 44 px: si può fare subito."]].map(r => `<div class="row" style="gap:14px;margin:22px 0;align-items:flex-start"><span style="width:32px;height:32px;border-radius:50%;background:var(--acc);color:#06101d;font-weight:800;display:grid;place-items:center;flex:none">${r[0]}</span><div><div style="font-weight:700;font-size:17px">${r[1]}</div><div class="t2" style="font-size:15px">${r[2]}</div></div></div>`).join("")}</div>
   <div><div class="card" style="padding:20px 22px"><b style="font-size:17px">Domande per te</b>
    ${[["Chi riceve la merce usa il telefono, il tablet o il PC?", "Decide se Consegne C è la priorità o un extra."], ["Gli ordini in consegna sono di solito 1-3 o 10-20?", "Con molti ordini serve B (elenco e dettaglio); con pochi basta A."], ["Chi compone la lista della spesa: la cucina o l'ufficio?", "Se è la cucina, Ordini C (telefono) va prima."], ["Va bene il tema scuro com'è, o vuoi anche un tema chiaro per la cucina?", "Il tema chiaro esiste già nel prodotto: i mock lo supportano."]].map(r => `<div style="margin:14px 0"><div style="font-weight:600;font-size:16px">${r[0]}</div><div class="mut" style="font-size:14px">${r[1]}</div></div>`).join("")}</div>
    <div class="t2" style="font-size:13.5px;margin-top:14px">Questi sono mock statici con dati di fantasia: non sono ancora nel gestionale. Dimmi quali alternative scegli e le porto nel codice con i test, come per il resto.</div></div></div>`));

/* ---------------------------------------------------------------- scrittura e PDF */
const html = `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Mock Ordini e Consegne · MarginMaster</title><style>${CSS}</style></head><body>${P.join("\n")}</body></html>`;
const fh = path.join(DIR, "mock-ordini-consegne.html"), fp = path.join(DIR, "Mock_Ordini_e_Consegne.pdf");
fs.writeFileSync(fh, html, "utf8");
const chrome = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(p => fs.existsSync(p));
if (!chrome) { console.error("nessun Chrome/Edge trovato: apri " + fh + " e stampa in PDF (formato 1600x1000 px, senza margini)"); process.exit(1); }
execFileSync(chrome, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", "--print-to-pdf=" + fp, "--virtual-time-budget=20000", "file:///" + fh.replace(/\\/g, "/")], { stdio: "ignore" });
console.log("pagine:", P.length, "· PDF:", fp, fs.statSync(fp).size, "byte");
if (P.length !== TOT) console.error("ATTENZIONE: TOT=" + TOT + " ma le pagine sono " + P.length);
