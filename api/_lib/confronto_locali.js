"use strict";
const { costruisciGruppi, classificaGruppo } = require("../../src/merceologia.js");
const indiceGruppi = costruisciGruppi(require("../../config/merceologia.json"));

const LOCALI = ["tuka", "meduza"];
const norm = v => String(v ?? "").normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();
const UNITA = new Map([
  ...["KG", "KGM", "KILO", "CHILI", "CHILOGRAMMO", "CHILOGRAMMI"].map(k => [k, ["KG", 1]]),
  ...["G", "GR", "GRM", "GRAMMO", "GRAMMI"].map(k => [k, ["KG", 0.001]]),
  ...["L", "LT", "LTR", "LITRO", "LITRI"].map(k => [k, ["LT", 1]]),
  ...["ML", "MLT"].map(k => [k, ["LT", 0.001]]),
  ["CL", ["LT", 0.01]], ...["PZ", "PEZZO", "PEZZI", "PCS"].map(k => [k, ["PZ", 1]]),
]);
const ignota = /^(?:N\/?D|N\/?A|NON INDICATA|\(NON INDICATA\)|FATTURA|[-.]+)$/;
const a4 = n => Math.round(n * 10000) / 10000;

function aggiungiClasse(lato, r, cache) {
  const categoria = String(r.categoria ?? "").trim();
  if (!categoria) return;
  const sotto = String(r.sottocategoria ?? "").trim();
  let gruppo = r.gruppo;
  // Il gruppo automatico non è una colonna di riga: si ricava con le stesse regole del notturno.
  if (sotto && !r.classe_manuale) {
    const k = JSON.stringify([sotto, r.descrizione]);
    if (!cache.has(k)) cache.set(k, classificaGruppo(r.descrizione, sotto, indiceGruppi).gruppo);
    gruppo = cache.get(k);
  }
  const percorso = [categoria, sotto, sotto ? String(gruppo ?? "").trim() : ""];
  const k = JSON.stringify(percorso);
  lato.classi.set(k, (lato.classi.get(k) || 0) + 1);
}

function classePrevalente(classi) {
  let chiave = null, massimo = 0;
  for (const [k, n] of classi) if (n > massimo || (n === massimo && k < chiave)) { chiave = k; massimo = n; }
  return chiave ? JSON.parse(chiave) : null;
}

function confronta(righe) {
  const gruppi = new Map(), cacheClassi = new Map();
  for (const r of righe) {
    if (!LOCALI.includes(r.tenant_id)) continue;
    const nome = norm(r.descrizione), u = norm(r.unita), totale = Number(r.totale);
    if (nome.length < 3 || !u || ignota.test(u)) continue;
    const [unita, fattore] = UNITA.get(u) || [u, 1], qty = Number(r.qty) * fattore;
    if (!(qty > 0 && totale > 0.05 && Number.isFinite(totale / qty))) continue;
    const chiave = JSON.stringify([nome, unita]);
    if (!gruppi.has(chiave)) gruppi.set(chiave, { nome, unita, locali: new Map(), codici: new Map() });
    const g = gruppi.get(chiave);
    if (!g.locali.has(r.tenant_id)) g.locali.set(r.tenant_id, { qty: 0, cent: 0, righe: 0, fornitori: new Map(), classi: new Map() });
    const lato = g.locali.get(r.tenant_id);
    lato.qty += qty; lato.cent += Math.round(totale * 100); lato.righe++;
    aggiungiClasse(lato, r, cacheClassi);
    const fornitore = String(r.fornitore || "").trim(), idForn = norm(r.piva) ? `iva:${norm(r.piva)}` : fornitore ? `nome:${norm(fornitore)}` : "";
    if (idForn && fornitore && !lato.fornitori.has(idForn)) lato.fornitori.set(idForn, fornitore);
    // I codici di fornitori diversi non sono confrontabili. Se lo stesso fornitore
    // usa più codici per questa descrizione e unità, scartiamo l'intero abbinamento.
    if (idForn && norm(r.codice_articolo)) {
      if (!g.codici.has(idForn)) g.codici.set(idForn, new Set());
      g.codici.get(idForn).add(norm(r.codice_articolo));
    }
  }
  const articoli = [];
  let uguali = 0, ambigui = 0;
  for (const g of gruppi.values()) {
    if (g.locali.size !== 2) continue;
    if ([...g.codici.values()].some(c => c.size > 1)) { ambigui++; continue; }
    const [tuka, meduza] = LOCALI.map(id => {
      const { qty, cent, righe, fornitori, classi } = g.locali.get(id);
      return { qty, medio: a4(cent / 100 / qty), righe, fornitori: [...fornitori.values()].sort((a, b) => a.localeCompare(b, "it")), classe: classePrevalente(classi) };
    });
    const delta = a4(Math.abs(tuka.medio - meduza.medio));
    if (!delta) { uguali++; continue; }
    const minimo = Math.min(tuka.medio, meduza.medio);
    articoli.push({ nome: g.nome, unita: g.unita, tuka, meduza, delta, percentuale: minimo > 0 ? delta / minimo * 100 : null,
      conviene: tuka.medio < meduza.medio ? "tuka" : "meduza" });
  }
  return { articoli, uguali, ambigui };
}

module.exports = { LOCALI, confronta };