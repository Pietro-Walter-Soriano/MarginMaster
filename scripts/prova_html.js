/* Ricostruisce un HTML single-file di PROVA dal guscio+app ATTUALI e dal payload REALE
 * gia' presente in dist/meduza-reale.html. Serve per guardare a video una modifica di CSS
 * senza rifare l'ingest (17 MB, minuti) e senza toccare la produzione.
 * Uscita: tmp/prova.html + tmp/payload_test.json (cache usata anche da check_tabelle.js).
 */
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const { appJs } = require(path.join(ROOT, "scripts", "bundle.js"));

const cache = path.join(ROOT, "tmp", "payload_test.json");
let dati;
if (fs.existsSync(cache) && !process.argv.includes("--rileggi")) {
  dati = fs.readFileSync(cache, "utf8");
} else {
  const src = fs.readFileSync(path.join(ROOT, "dist", "meduza-reale.html"), "utf8");
  const m = src.match(/var DATA = (\{[\s\S]*?\});\s*\n/);
  if (!m) { console.error("payload non trovato in dist/meduza-reale.html"); process.exit(1); }
  dati = m[1];
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache, dati);
}

const tpl = fs.readFileSync(path.join(ROOT, "src", "cruscotto.html"), "utf8");
const out = tpl.replace("/*__DATA__*/null", dati).replace("/*__APP__*/", appJs(ROOT));
const dest = path.join(ROOT, "tmp", "prova.html");
fs.writeFileSync(dest, out);
console.log("scritto " + dest + " — " + (out.length / 1048576).toFixed(1) + " MB");
