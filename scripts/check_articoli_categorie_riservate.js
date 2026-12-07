/* python scripts/seed.py && node scripts/check_articoli_categorie_riservate.js */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");
const P = require("../api/_lib/permessi.js");

const macroAtt = "ATTREZZATURE E MATERIALI", macroForn = "FORNITURE GENERALI";
const impianti = "Grandi Attrezzature e Impianti", fornitore = "Fornitore categoria D318";
const riservati = ["Canone riservato D318", "Banco riservato D318", "Caldaia riservata D318", "Attrezzatura personalizzata D318"];
const materiali = "Materiale visibile D318", cibo = "Alimento visibile D318";
const storico = "Impianto storico D318";
let data, precedente;
const html = fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8")
  .replace(/var DATA = (\{.*\});\s*$/m, (_, raw) => {
    const dati = JSON.parse(raw);
    data = dati.meta.periodo.a;
    precedente = new Date(Date.parse(data) - 864e5).toISOString().slice(0, 10);
    const righe = [
      [riservati[0], "Servizi"], [riservati[1], "Attrezzature"], [riservati[2], impianti],
      [riservati[3], "Attrezzatura personalizzata"], [materiali, "Materiali"], [cibo, "Pesce"],
    ].map(([prodotto, categoria]) => ({ prodotto, descrizione: prodotto, categoria, qty: 1, totale: 10, unita: "PZ" }));
    // Stessa descrizione e unità su due categorie: il benchmark visibile non deve usare il prezzo riservato.
    righe.push({ ...righe[1], descrizione: materiali, totale: 1 });
    righe.push({ prodotto: "Nota riservata D318", descrizione: "Note: riservata D318", categoria: "Servizi", totale: 0, qty: 0 });
    dati.acquisti.push({ idSdi: "94000001", data, fornitore, righe, totale: 61 },
      { idSdi: "94000002", data: precedente, fornitore, righe: [{ ...righe[2], prodotto: storico, descrizione: storico }], totale: 10 });
    return "var DATA = " + JSON.stringify(dati) + ";\n";
  });

async function verifica(livello) {
  const errori = [], vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const { window: w } = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.MEDUZA_SESSIONE = { livello, locale: "meduza", permessi: P.effettivi(livello, { contabili: true, totali_categorie: true, prezzi_base: true }) };
      w.CREATE_DB = [["categoria", "", "Servizi", macroForn], ["categoria", "", "Attrezzature", macroAtt], ["categoria", "", impianti, macroAtt],
        ["categoria", "", "Attrezzatura personalizzata", macroAtt], ["categoria", "", "Materiali", macroAtt], ["categoria", "", "Pesce", "FOOD"],
        ["categoria", "", "Voce riservata vuota D318", macroForn]];
      w.NOMI_DB = [["categoria", "", "Attrezzature", impianti], ["categoria", "", "Attrezzatura personalizzata", "  GRANDI  ATTREZZATURE E IMPIANTI  "]];
      w.CESTINO_DB = [["Cestino riservato D318", fornitore, "Cestino riservato D318", impianti, new Date().toISOString()]];
      w.scrollTo = w.scrollBy = w.Element.prototype.scrollIntoView = () => {};
      w.requestAnimationFrame = cb => w.setTimeout(() => cb(w.performance.now()), 16);
      w.cancelAnimationFrame = id => w.clearTimeout(id);
      w.HTMLCanvasElement.prototype.getContext = function () {
        const noop = () => {};
        return new Proxy({ canvas: this, measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }) },
          { get: (t, k) => k in t ? t[k] : noop });
      };
      w.fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => "" });
    } });
  const d = w.document, M = w.MEDUZA, visibili = livello === 1, sec = d.getElementById("s-referenze");
  const cerca = nome => {
    const inp = sec.querySelector("input[id^='merc-srch-']");
    inp.value = nome;
    inp.dispatchEvent(new w.Event("input", { bubbles: true }));
    return d.getElementById(inp.id + "-sug").textContent;
  };
  const apri = prodotto => w.MEDUZA_APRI_ARTICOLO({ prodotto, fornitore, unita: "PZ" });
  const chiudi = () => d.querySelector(".sa-ov[style*='display: block'] .sa-x")?.click();
  try {
    if (d.readyState !== "complete") await new Promise(r => w.addEventListener("load", r, { once: true }));
    w.MEDUZA_NAV("referenze");
    assert.equal(!!sec.querySelector(`[data-macro='${macroForn}']`), visibili);
    assert.ok(sec.querySelector(`[data-macro='${macroAtt}']`), "i materiali non vengono nascosti insieme agli impianti");
    for (const c of ["Servizi", "Attrezzature", impianti, "Attrezzatura personalizzata", "Voce riservata vuota D318"]) {
      assert.equal(!!sec.querySelector(`[data-cat='${c}']`), visibili, c);
      assert.equal(!!sec.querySelector(`option[value='cat:${c}']`), visibili, "filtro " + c);
    }
    const indice = w._MEDUZA_INDICE;
    for (const nome of [...riservati, storico]) {
      assert.equal(indice.some(x => x.nome === nome), visibili, "indice " + nome);
      assert.equal(cerca(nome).includes(nome), visibili, "ricerca " + nome);
      assert.equal(apri(nome), visibili, "apertura diretta " + nome);
      chiudi();
      assert.ok(M.righeIn(M.range(0)).some(r => r.prodotto === nome), "nessuna modifica ai dati condivisi");
    }
    assert.equal(sec.textContent.includes("Note: riservata D318"), visibili);
    // La ricerca può montare il cestino in stato chiuso: conta quello prodotto, non il suo stato di apertura.
    assert.equal(sec.textContent.includes("Cestino riservato D318"), visibili);
    assert.ok(cerca(materiali).includes(materiali));
    assert.ok(apri(materiali)); chiudi();
    assert.ok(apri(cibo)); chiudi();
    const materiale = indice.find(x => x.nome === materiali);
    assert.equal(M.benchDi(materiale.prezzi[0].righe, M.range(0), true).p, visibili ? 1 : 10);
    assert.equal(M.benchDi(materiale.prezzi[0].righe, M.range(0)).p, 1, "il benchmark delle altre viste non cambia");
    assert.ok(!M.setCustom({ from: data, to: data }));
    w.MEDUZA_RENDER_TIENI();
    assert.equal(apri(storico), visibili, "il ripiego sugli ultimi 12 mesi rispetta il filtro");
    chiudi();
    const confronto = M.pvPrepara(M.range(0), M.range(1), true);
    const confrontoCompleto = M.pvPrepara(M.range(0), M.range(1));
    const presente = p => [...p.arts.values()].some(a => a.cat === impianti);
    assert.equal(presente(confronto), visibili, "il confronto di prezzo usa solo categorie visibili");
    assert.ok(presente(confrontoCompleto), "le altre viste mantengono il confronto originale");
    assert.deepEqual(errori, []);
  } finally {
    // Le risposte HTTP finte avviate dal bundle devono terminare prima di chiudere il DOM.
    await new Promise(resolve => setImmediate(resolve));
    w.close();
  }
}
(async () => {
  for (const livello of [1, 2, 3]) await verifica(livello);
  console.log("ARTICOLI CATEGORIE RISERVATE OK — livelli 1/2/3, albero, ricerca, schede, cestino e benchmark");
})().catch(e => { console.error(e); process.exitCode = 1; });