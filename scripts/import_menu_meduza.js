/* Snapshot verificabile, senza richieste a runtime:
 * node scripts/import_menu_meduza.js tmp/menu-meduza-source.html (scrive direttamente in config/).
 * L'input è l'HTML pubblico di https://meduzabisceglie.it/menu-meduza/ salvato in UTF-8. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");

const destinazione = path.join(__dirname, "../config/menu_meduza.json");
const gruppi = {
  Carni: ["c05", "c06", "c07", "c09"],
  Pizze: ["c11", "c12", "c13", "c14", "c15", "c16"],
  Vini: ["c17", "c18", "c19", "c20", "c21", "c22"],
  Birre: ["c8efjthup", "coucgdqpj"],
};
const raggruppa = new Map(Object.entries(gruppi).flatMap(([nome, ids]) => ids.map(id => [id, nome])));
const testo = (e, sel) => e.querySelector(sel)?.textContent.trim().replace(/\s+/g, " ") || "";
function prezzo(t) {
  const m = /^(\d+)(?:[,.](\d{1,2}))?(?:\s*\/etto)?$/.exec(t);
  assert.ok(m, "Prezzo non riconosciuto: " + t);
  return Number(m[1]) * 100 + Number((m[2] || "").padEnd(2, "0"));
}
function estrai(html) {
  const dom = new JSDOM(html);
  try {
    const d = dom.window.document, sezioni = [], idVoci = new Set(), idSezioni = new Set(), omonime = new Map();
    for (const s of d.querySelectorAll("section.dfm-cat")) {
      const id = s.id.replace(/^dfm-/, ""), nome = testo(s, ".dfm-cat-name");
      const prefisso = /^(\d+) voc[ei]\b/.exec(testo(s, ".dfm-cat-info"));
      assert.ok(id && nome && !idSezioni.has(id) && prefisso, "Sezione non riconosciuta: " + s.id);
      idSezioni.add(id);
      const voci = [...s.querySelectorAll("article.dfm-dish")].map(e => {
        const id = e.querySelector(".dfm-fav")?.dataset.id, nome = testo(e, ".dfm-name");
        assert.ok(id && nome && !idVoci.has(id), "Voce non riconosciuta o duplicata: " + e.id);
        idVoci.add(id);
        const formati = [...e.querySelectorAll(".dfm-size")].map(f => {
          const etichetta = testo(f, ".dfm-size-l");
          assert.ok(etichetta, "Formato senza nome: " + nome);
          return [prezzo(testo(f, ".dfm-size-p")), etichetta];
        });
        const p = testo(e, ".dfm-price");
        const voce = [id, nome, formati.length ? formati : [[prezzo(p), ...(/\/etto$/.test(p) ? ["/etto"] : [])]]];
        if (!omonime.has(nome)) omonime.set(nome, []);
        omonime.get(nome).push({ voce, dettaglio: testo(e, ".dfm-desc") });
        return voce;
      });
      assert.equal(voci.length, Number(prefisso[1]), "Numero di voci diverso dal sito: " + nome);
      sezioni.push({ id, nome, gruppo: raggruppa.get(id) || nome, voci });
    }
    assert.ok(sezioni.length > 0);
    assert.equal(idVoci.size, d.querySelectorAll("article.dfm-dish").length, "Voci fuori dalle sezioni");
    const nav = [...d.querySelectorAll("a[href^='#dfm-c']")].map(e => e.hash.slice(5));
    assert.deepEqual(new Set(nav), idSezioni, "Sezioni diverse dall'indice del menù");
    for (const id of raggruppa.keys()) assert.ok(idSezioni.has(id), "Controllare il raggruppamento per " + id);
    for (const voci of omonime.values()) if (voci.length > 1) {
      for (const { voce, dettaglio } of voci) if (dettaglio) voce.push(dettaglio);
    }

    const note = [...d.querySelectorAll(".dfm-cat-desc")].map(e => e.textContent.replace(/\s+/g, " "));
    const supplemento = (re, nome) => {
      const m = note.flatMap(t => [...t.matchAll(re)]);
      assert.equal(m.length, 1, "Controllare la nota di listino: " + nome);
      return [nome, prezzo(m[0][1])];
    };
    const supplementi = [
      supplemento(/\bCoperto\s+(\d+[,.]\d{2})\s*€/gi, "Coperto"),
      supplemento(/\bPer aggiunte\s+(\d+[,.]\d{2})\s*€/gi, "Aggiunte"),
      supplemento(/\bImpasto senza glutine\s*\+(\d+[,.]\d{2})\s*€/gi, "Impasto senza glutine"),
    ];
    return { fonte: "https://meduzabisceglie.it/menu-meduza/", sezioni, supplementi };
  } finally { dom.window.close(); }
}
function serializza(menu) {
  // Una riga per voce per poter revisionare le variazioni di listino con git diff.
  return "{\n  \"fonte\": " + JSON.stringify(menu.fonte) + ",\n  \"sezioni\": [\n"
    + menu.sezioni.map(({ id, nome, gruppo, voci }) => "    {\"id\": " + JSON.stringify(id) + ", \"nome\": " + JSON.stringify(nome)
      + ", \"gruppo\": " + JSON.stringify(gruppo) + ", \"voci\": [\n" + voci.map(v => "      " + JSON.stringify(v)).join(",\n") + "\n    ]}").join(",\n")
    + "\n  ],\n  \"supplementi\": " + JSON.stringify(menu.supplementi) + "\n}\n";
}
if (require.main === module) {
  const input = process.argv[2];
  assert.ok(input, "Uso: node scripts/import_menu_meduza.js <html-salvato> [--check]");
  const menu = estrai(fs.readFileSync(input, "utf8")), json = serializza(menu);
  if (process.argv.includes("--check")) assert.equal(json, fs.readFileSync(destinazione, "utf8"));
  else fs.writeFileSync(destinazione, json);
  console.log(menu.sezioni.length + " sezioni, " + menu.sezioni.reduce((t, s) => t + s.voci.length, 0) + " voci e " + menu.supplementi.length + " tariffe nelle note.");
}