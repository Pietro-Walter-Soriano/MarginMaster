/* Genera un PDF da un HTML locale via playwright-core + chromium di sistema.
   Uso: node scripts/pdf.js docs/questioni-aperte.html dist/Meduza-questioni-aperte.pdf
   Il footer con numero di pagina lo mette Chromium: e' l'unico modo di avere "pag. X di Y"
   senza contare le pagine a mano. */
const path = require("path"), fs = require("fs");
const { chromium } = require("/usr/lib/node_modules/openclaw/node_modules/playwright-core");
const ROOT = path.join(__dirname, "..");
const src = path.join(ROOT, process.argv[2]);
const out = path.join(ROOT, process.argv[3]);
if (!fs.existsSync(src)) { console.error("sorgente inesistente: " + src); process.exit(1); }
/* La revisione nel piede si LEGGE dal sorgente: scritta a mano si dimentica di aggiornarla e il
   documento esce con intestazione e piede che si contraddicono (succede alla prima revisione). */
const rev = (fs.readFileSync(src, "utf8").match(/Revisione\s+(\d+)/i) || [, "1"])[1];
fs.mkdirSync(path.dirname(out), { recursive: true });

(async () => {
  const b = await chromium.launch({ executablePath: "/usr/bin/chromium",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--allow-file-access-from-files"] });
  const p = await b.newPage();
  const errs = [];
  p.on("pageerror", e => errs.push(String(e)));
  await p.goto("file://" + src, { waitUntil: "load" });
  await p.emulateMedia({ media: "print" });
  await p.waitForTimeout(400);
  await p.pdf({
    path: out, format: "A4", printBackground: true,
    margin: { top: "20mm", bottom: "17mm", left: "18mm", right: "18mm" },
    displayHeaderFooter: true,
    headerTemplate: "<div></div>",
    footerTemplate:
      "<div style=\"width:100%;font:7.5pt 'DejaVu Sans',Arial,sans-serif;color:#6a7681;"
      + "padding:0 18mm;display:flex;justify-content:space-between\">"
      + "<span>Meduza · Questioni aperte · rev. " + rev + "</span>"
      + "<span>pag. <span class='pageNumber'></span> di <span class='totalPages'></span></span></div>",
  });
  await b.close();
  const kb = (fs.statSync(out).size / 1024).toFixed(0);
  if (errs.length) { console.error("ERRORI:\n" + errs.join("\n")); process.exitCode = 1; }
  console.log("PDF -> " + path.relative(ROOT, out) + " (" + kb + " KB)");
})();
