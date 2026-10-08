#!/usr/bin/env node
/* MEDUZA · check_prezzo_max.js — prezzo massimo d'acquisto (D-083; dall'08/10 su ogni prodotto, D-098).
 *
 *   python scripts/seed.py && node scripts/check_prezzo_max.js     (dati sintetici, nessun DB)
 *
 * Sull'app vera in JSDOM, sezione «Prezzi confrontati col benchmark» di Alert prezzi:
 *  - la colonna «Prezzo massimo» c'e', vuota propone il prezzo medio del periodo;
 *  - scrivere un massimo lo spedisce a /api/prezzi_base (solo `massimi`, con l'unita');
 *  - con un massimo, la riga conta le forniture sopra e quanto si e' pagato oltre, e si
 *    accende se l'ultimo prezzo lo supera; un avviso in cima riassume;
 *  - cancellarlo lo toglie, «usa» salva il suggerimento.
 * La parte SQL (colonna `massimo`) la prova check_acid.js sul Postgres del Pi.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

/* Tre forniture di MELE GOLDEN a chili, in salita: 1,50 · 1,80 · 2,20 €/KG, 10 kg l'una. */
const K = "MELE GOLDEN|ORTOFRUTTA DI PROVA|KG";
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  [[10, 1.5], [5, 1.8], [0, 2.2]].forEach(([g, p], i) => DATA.acquisti.push({ numero: "MELE" + i, data: giorno(g),
    idSdi: "SDI-MELE-" + i, fornitore: "ORTOFRUTTA DI PROVA", totale: p * 10,
    righe: [{ prodotto: "MELE GOLDEN", descrizione: "MELE GOLDEN", categoria: "Ortofrutta", sottocategoria: "Frutta",
      unita: "KG", qty: 10, prezzo_unitario: p, totale: p * 10 }] }));
  /* le macro arrivano col payload vero; senza, il benchmark (D-098) non sa che cosa e' merce */
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, { macro: { mappa: { Ortofrutta: "FOOD" },
    ordine: [], non_classificato: "NON CLASSIFICATO" } });
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const errori = [], posta = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    /* /api/prezzi_base finto: scrive in memoria e risponde come il vero (`scritto`) */
    w.fetch = (url, o) => {
      const risp = (status, corpo) => Promise.resolve({ status, ok: status < 300, json: () => Promise.resolve(corpo) });
      if (String(url).startsWith("/api/prezzi_base") && o && o.method === "POST") {
        const b = JSON.parse(o.body);
        posta.push(b);
        const scritto = {};
        for (const k of Object.keys(b.massimi || {})) {
          const v = b.massimi[k];
          scritto[k] = { prezzo: null, unita: (b.unita || {})[k] || null, nota: null, massimo: v ? Number(String(v).replace(",", ".")) : null };
        }
        return risp(200, { ok: true, aggiornati: 1, scritto });
      }
      return risp(404, { errore: "non previsto: " + url });
    };
  } });
const w = dom.window;
const pausa = ms => new Promise(r => setTimeout(r, ms));

w.addEventListener("load", async () => {
  const D = w.document;
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='alert']").click();
  const sez = () => D.getElementById("al-bench");
  const input = () => D.querySelector("input[data-max-k='" + K + "']");
  const riga = () => input() && input().closest("tr");
  ok(!!sez() && /Prezzo massimo/.test(sez().querySelector("thead").textContent), "Prezzi confrontati col benchmark: c'e' la colonna «Prezzo massimo»");
  ok(!!input(), "la riga delle MELE GOLDEN ha il suo campo");
  /* medio = (15 + 18 + 22) / 30 = 1,8333 -> suggerito 1,84 */
  ok(input().placeholder === "1,84" && /usa 1,84 \(media\)/.test(riga().textContent),
    "vuoto, suggerisce il prezzo medio del periodo arrotondato in su: 1,84 (" + input().placeholder + ")");
  ok(/€\/KG/.test(riga().children[3].textContent), "il massimo e' nella stessa unita' del prodotto (€/KG)");
  ok(!riga().classList.contains("rw") && !sez().querySelector(".gapb"), "senza massimo nessun avviso");

  /* 2,00: l'ultima fornitura (2,20) lo supera */
  input().value = "2"; input().dispatchEvent(new w.Event("blur"));
  await pausa(30);
  ok(posta.length === 1 && JSON.stringify(posta[0]) === JSON.stringify({ massimi: { [K]: 2 }, unita: { [K]: "KG" } }),
    "salvato: si spedisce SOLO il massimo, con l'unita' (" + JSON.stringify(posta[0]) + ")");
  ok(input().value === "2", "dopo il salvataggio il campo mostra il massimo");
  ok(riga().classList.contains("rw") && /sopra il massimo/.test(riga().textContent),
    "l'ultimo prezzo (2,20) supera il massimo: la riga si accende con «⚠ sopra il massimo»");
  ok(/1 su 3 sopra · \+2,00 €/.test(riga().children[3].textContent),
    "conta le forniture sopra e quanto si e' pagato oltre: 1 su 3, +2,00 € ((2,20−2,00)×10 kg)");
  const av = sez().querySelector(".gapb");
  ok(av && /1 prodotto ha l'ultimo prezzo sopra il massimo/.test(av.textContent) && /2,00 €/.test(av.textContent)
    && /MELE GOLDEN/.test(av.textContent), "in cima l'avviso: quanti prodotti, quanto pagato oltre, quali");

  /* 2,50: mai superato */
  input().value = "2,5"; input().dispatchEvent(new w.Event("blur"));
  await pausa(30);
  ok(/mai superato/.test(riga().children[3].textContent) && !riga().classList.contains("rw") && !sez().querySelector(".gapb"),
    "con 2,50 nessuna fornitura lo supera: «mai superato», nessun avviso");

  /* stesso valore: niente salvataggio inutile */
  const prima = posta.length;
  input().value = "2,5"; input().dispatchEvent(new w.Event("blur"));
  await pausa(30);
  ok(posta.length === prima, "lasciare il campo senza cambiarlo non salva niente");

  /* cancellato: torna il suggerimento */
  input().value = ""; input().dispatchEvent(new w.Event("blur"));
  await pausa(30);
  ok(posta[posta.length - 1].massimi[K] === null && input().value === "" && /usa 1,84/.test(riga().textContent),
    "svuotato: il massimo si toglie e torna il suggerimento");

  /* «usa» */
  riga().querySelector("button[data-max-usa]").click();
  await pausa(30);
  ok(posta[posta.length - 1].massimi[K] === 1.84 && input().value === "1,84"
    && /1 su 3 sopra · \+3,60 €/.test(riga().children[3].textContent),
    "«usa» salva il suggerimento 1,84: lo supera solo l'ultima fornitura, +3,60 € ((2,20−1,84)×10 kg)");

  ok(!errori.length, "nessun errore JS" + (errori.length ? ": " + errori.slice(0, 3).join(" | ") : ""));
  console.log(ko ? "\nPREZZO MASSIMO KO — " + ko + "/" + n : "\nPREZZO MASSIMO OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
});
