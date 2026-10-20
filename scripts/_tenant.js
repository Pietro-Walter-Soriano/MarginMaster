/* MEDUZA · percorsi dati per tenant (D-165). Un solo posto che decide DOVE stanno i dati di un tenant.
 *
 *   senza --tenant   →  data/reale + data/aruba  (layout storico: e' quello che il notturno usa ancora)
 *   --tenant=<id>    →  data/<id>/reale + data/<id>/aruba
 *
 * Il default NON e' un nome di tenant di proposito: dopo la rinomina meduza→tuka un default "meduza"
 * punterebbe in silenzio al soggetto sbagliato. Chi lavora su un tenant lo dice, e qui si valida. */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..");
const ID = /^[a-z][a-z0-9_-]{1,31}$/;

function daArgv(argv) {
  const a = (argv || process.argv.slice(2)).find(x => x.startsWith("--tenant="));
  return a ? a.slice("--tenant=".length) : null;
}

function percorsi(tenant) {
  if (tenant == null || tenant === "")
    return { tenant: null, base: path.join(ROOT, "data"), reale: path.join(ROOT, "data", "reale"),
             aruba: path.join(ROOT, "data", "aruba") };
  if (!ID.test(tenant)) { console.error("\n✗ --tenant non valido: " + JSON.stringify(tenant) + " (a-z, 0-9, - _)\n"); process.exit(64); }
  const base = path.join(ROOT, "data", tenant);
  return { tenant, base, reale: path.join(base, "reale"), aruba: path.join(base, "aruba") };
}

module.exports = { ROOT, ID, daArgv, percorsi };
