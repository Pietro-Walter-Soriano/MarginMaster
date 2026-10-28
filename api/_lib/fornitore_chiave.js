/* MEDUZA · la chiave con cui si riconosce un fornitore scritto in modi diversi (D-193).
 * Maiuscole, accenti, punti, virgole, spazi e forma societaria (SRL, SRLS, SAS, SNC, SPA, SAPA) non contano. Serve alla scheda
 * fornitore e alla scadenza concordata sulle fatture: stessa regola, un solo posto. */
"use strict";
const chiaveForn = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase()
  .replace(/\./g, "").replace(/\b(SRLS|SRL|SAS|SNC|SPA|SAPA)\b/g, " ").replace(/[^A-Z0-9]/g, "");
module.exports = { chiaveForn };
