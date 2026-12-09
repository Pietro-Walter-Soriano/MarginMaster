/* Lessico a corrispondenza esatta: voce di cassa (nome normalizzato) -> categoria del menù.
 * Entrata: un JSON di esiti del modello [{nome, categoria, confidenza, perche, euro, n}] (default tmp/cassa-ai/esiti.json).
 * Uscita: config/lessico_cassa_meduza.json. Sotto la soglia di confidenza la voce resta «Non abbinata».
 *   node scripts/genera_lessico_cassa.js [esiti.json] [--soglia=0.75] [--modello=claude-haiku-5-5] */
"use strict";
const fs = require("fs"), path = require("path");
const { chiaveCassa } = require("../api/_lib/vendite_menu.js");
const menu = require("../config/menu_meduza.json");
const arg = (k, d) => (process.argv.find(a => a.startsWith("--" + k + "=")) || "").split("=")[1] || d;
const SOGLIA = Number(arg("soglia", 0.75)), MODELLO = arg("modello", "claude-haiku-5-5");
const file = process.argv.slice(2).find(a => !a.startsWith("--")) || path.join(__dirname, "..", "tmp", "cassa-ai", "esiti.json");
const AMMESSE = new Set([...menu.sezioni.map(s => s.gruppo), "Supplementi"]);
const voci = {}, conflitti = new Set();
for (const e of JSON.parse(fs.readFileSync(file, "utf8"))) {
  if (!e.categoria || !AMMESSE.has(e.categoria) || !(e.confidenza >= SOGLIA)) continue;
  const k = chiaveCassa(e.nome);
  if (!k) continue;
  if (voci[k] && voci[k].gruppo !== e.categoria) { conflitti.add(k); continue; }
  voci[k] = { gruppo: e.categoria, nome: e.nome, confidenza: e.confidenza, perche: String(e.perche || "").slice(0, 90) };
}
for (const k of conflitti) delete voci[k];
// Correzioni di Walter: vincono sul modello (config/lessico_cassa_correzioni_meduza.json: nome -> gruppo, null = lascia fuori).
const corr = require("../config/lessico_cassa_correzioni_meduza.json");
for (const [nome, gruppo] of Object.entries(corr)) {
  if (nome.startsWith("_")) continue;
  const k = chiaveCassa(nome);
  if (gruppo == null) { delete voci[k]; continue; }
  if (!AMMESSE.has(gruppo)) throw new Error("gruppo sconosciuto nelle correzioni: " + gruppo);
  voci[k] = { gruppo, nome, confidenza: 1, perche: "indicato da Walter" };
}
fs.writeFileSync(path.join(__dirname, "..", "config", "lessico_cassa_meduza.json"), JSON.stringify({
  nota: "Corrispondenza ESATTA sul nome normalizzato dell'articolo di cassa; si applica solo quando il listino non riconosce la voce. Per correggere un errore basta togliere la chiave.",
  modello: MODELLO, soglia: SOGLIA, aggiornato: new Date().toISOString().slice(0, 10), voci }, null, 1) + "\n");
console.log(Object.keys(voci).length + " voci nel lessico, " + conflitti.size + " conflitti scartati");
