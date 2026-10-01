#!/usr/bin/env node
/* Conta LIVE su Aruba quante fatture ricevute ci sono, per anno fiscale, e
 * enumera il 2024 per intero per poterlo diffare contro i nostri XML.
 * SOLA LETTURA: usa solo `advancedSearch` (nessun download, nessuna scrittura). */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const P = require(path.join(ROOT, "src", "aruba_panel.js"));

function cred() {
  let u = process.env.ARUBA_USER, p = process.env.ARUBA_PASS;
  if (!u || !p) {
    const f = path.join(ROOT, "data", "aruba", "credenziali.json");
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    u = u || j.username; p = p || j.password;
  }
  return { u, p };
}
const log = m => console.log("[" + new Date().toISOString() + "] " + m);
const giorno = s => { const m = /^(\d{4})\/(\d{2})\/(\d{2})/.exec(String(s || "")); return m ? m[1] + "-" + m[2] + "-" + m[3] : null; };

(async () => {
  const { u, p } = cred();
  const ses = await P.apriSessione(u, p, log);

  const anni = [2020, 2021, 2022, 2023, 2024, 2025, 2026];
  const conteggi = {};
  for (const anno of anni) {
    const r = await ses.post("/services/FatturaRicevutaFrontEnd/advancedSearch",
      { PageNumber: 1, PageSize: 1, AnnoFiscale: anno });
    if (r.stato !== 200 || !r.json) { console.log("anno " + anno + " → HTTP " + r.stato + " " + (r.testo || "").slice(0, 200)); continue; }
    conteggi[anno] = r.json.Count;
    log("ANNO FISCALE " + anno + " → Count = " + r.json.Count);
    await new Promise(r2 => setTimeout(r2, 300));
  }

  // enumerazione completa 2024
  const voci = [];
  let pagina = 1, tot = null;
  for (;;) {
    const r = await ses.post("/services/FatturaRicevutaFrontEnd/advancedSearch",
      { PageNumber: pagina, PageSize: 100, AnnoFiscale: 2024 });
    if (r.stato !== 200 || !r.json) throw new Error("advancedSearch 2024 p" + pagina + " HTTP " + r.stato);
    if (tot === null) tot = r.json.Count;
    const items = r.json.Items || [];
    if (!items.length) break;
    for (const it of items) {
      voci.push({
        idSdi: it.IdSdi != null ? String(it.IdSdi) : null,
        id: it.Id,
        numero: it.Numero != null ? String(it.Numero) : null,
        tipo: it.Tipo || null,
        mittente: it.Mittente || null,
        data_documento: giorno(it.DataDocumento || it.DataDocumentoRead),
        data_ricezione: giorno(it.DataRicezione || it.DataRicezioneRead),
        totale: it.TotaleDocumento != null ? it.TotaleDocumento : null,
      });
    }
    if (voci.length >= tot) break;
    pagina++;
    await new Promise(r2 => setTimeout(r2, 250));
  }
  log("2024 enumerate: " + voci.length + " / Count dichiarato " + tot);

  const out = path.join(ROOT, "data", "aruba", "conta_2024.json");
  fs.writeFileSync(out, JSON.stringify({ quando: new Date().toISOString(), conteggi, tot2024: tot, voci }, null, 2), { mode: 0o600 });

  // ripartizione per anno documento e ricezione dentro il set "anno fiscale 2024"
  const perDoc = {}, perRic = {}, perTipo = {};
  for (const v of voci) {
    const ad = (v.data_documento || "?").slice(0, 4), ar = (v.data_ricezione || "?").slice(0, 4);
    perDoc[ad] = (perDoc[ad] || 0) + 1; perRic[ar] = (perRic[ar] || 0) + 1;
    perTipo[v.tipo || "?"] = (perTipo[v.tipo || "?"] || 0) + 1;
  }
  console.log("\nanno-fiscale 2024, per anno DATA DOCUMENTO:", JSON.stringify(perDoc));
  console.log("anno-fiscale 2024, per anno DATA RICEZIONE:", JSON.stringify(perRic));
  console.log("per TIPO:", JSON.stringify(perTipo));
  const dup = voci.length - new Set(voci.map(v => v.idSdi)).size;
  console.log("idSdi duplicati nell'elenco Aruba:", dup);
  console.log("\n✓ " + path.relative(ROOT, out));
})().catch(e => { console.error("✗ " + (e && e.message || e)); process.exit(1); });
