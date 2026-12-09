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

function riepilogoDettaglio(lato) {
  if (!lato) return { minimo: null, massimo: null, mediana: null, ultimo: null, spesa: 0, serie: [], fatture: [] };
  const prezzi = lato.prezzi.sort((a, b) => a - b), n = prezzi.length;
  const aggrega = ({ cent, ...v }) => ({ ...v, spesa: cent / 100, medio: a4(cent / 100 / v.qty) });
  const serie = [...lato.giorni.values()].sort((a, b) => a.data.localeCompare(b.data)).map(aggrega);
  const fatture = [...lato.fatture.values()].sort((a, b) => b.data.localeCompare(a.data) || a.sdi.localeCompare(b.sdi)).map(aggrega);
  return { minimo: a4(prezzi[0]), massimo: a4(prezzi[n - 1]), mediana: a4((prezzi[Math.floor((n - 1) / 2)] + prezzi[Math.floor(n / 2)]) / 2),
    ultimo: serie.at(-1)?.medio ?? null, spesa: lato.cent / 100, serie, fatture };
}

function registraDettaglio(lato, r, qty, cent, fornitore) {
  lato.prezzi.push(cent / 100 / qty);
  const data = r.data, sdi = String(r.id_sdi);
  if (!lato.giorni.has(data)) lato.giorni.set(data, { data, qty: 0, cent: 0 });
  if (!lato.fatture.has(sdi)) lato.fatture.set(sdi, { sdi, data, numero: r.numero, fornitore, qty: 0, cent: 0 });
  for (const v of [lato.giorni.get(data), lato.fatture.get(sdi)]) { v.qty += qty; v.cent += cent; }
}

function confronta(righe, dettaglio = null) {
  const gruppi = new Map(), cacheClassi = new Map();
  const nomeScelto = dettaglio && norm(dettaglio.nome), unitaScelta = dettaglio && norm(dettaglio.unita);
  for (const r of righe) {
    if (!LOCALI.includes(r.tenant_id)) continue;
    const nome = norm(r.descrizione), u = norm(r.unita), totale = Number(r.totale);
    if (dettaglio && nome !== nomeScelto) continue;
    if (nome.length < 3 || !u || ignota.test(u)) continue;
    const [unita, fattore] = UNITA.get(u) || [u, 1], qty = Number(r.qty) * fattore;
    if (!(qty > 0 && totale > 0.05 && Number.isFinite(totale / qty))) continue;
    if (dettaglio && unita !== unitaScelta) continue;
    const chiave = JSON.stringify([nome, unita]);
    if (!gruppi.has(chiave)) gruppi.set(chiave, { nome, unita, locali: new Map(), codici: new Map() });
    const g = gruppi.get(chiave);
    if (!g.locali.has(r.tenant_id)) g.locali.set(r.tenant_id, { qty: 0, cent: 0, righe: 0, fornitori: new Map(), classi: new Map(),
      ...(dettaglio ? { prezzi: [], giorni: new Map(), fatture: new Map() } : {}) });
    const lato = g.locali.get(r.tenant_id);
    const centRiga = Math.round(totale * 100);
    lato.qty += qty; lato.cent += centRiga; lato.righe++;
    aggiungiClasse(lato, r, cacheClassi);
    const fornitore = String(r.fornitore || "").trim(), idForn = norm(r.piva) ? `iva:${norm(r.piva)}` : fornitore ? `nome:${norm(fornitore)}` : "";
    if (dettaglio) registraDettaglio(lato, r, qty, centRiga, fornitore);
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
    if (!dettaglio && g.locali.size !== 2) continue;
    if ([...g.codici.values()].some(c => c.size > 1)) { ambigui++; continue; }
    const [tuka, meduza] = LOCALI.map(id => {
      const lato = g.locali.get(id);
      if (!lato) return { qty: 0, medio: null, righe: 0, fornitori: [], classe: null, ...riepilogoDettaglio(null) };
      const { qty, cent, righe, fornitori, classi } = lato;
      return { qty, medio: a4(cent / 100 / qty), righe, fornitori: [...fornitori.values()].sort((a, b) => a.localeCompare(b, "it")), classe: classePrevalente(classi),
        ...(dettaglio ? riepilogoDettaglio(lato) : {}) };
    });
    const entrambi = tuka.medio != null && meduza.medio != null;
    const delta = entrambi ? a4(Math.abs(tuka.medio - meduza.medio)) : null;
    if (delta === 0) { uguali++; if (!dettaglio) continue; }
    const minimo = entrambi ? Math.min(tuka.medio, meduza.medio) : null;
    articoli.push({ nome: g.nome, unita: g.unita, tuka, meduza, delta, percentuale: minimo > 0 ? delta / minimo * 100 : null,
      conviene: delta ? tuka.medio < meduza.medio ? "tuka" : "meduza" : null });
  }
  return { articoli, uguali, ambigui };
}

module.exports = { LOCALI, confronta };