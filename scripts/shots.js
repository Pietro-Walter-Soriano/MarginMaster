/* Screenshot delle sezioni del cruscotto via playwright-core + chromium di sistema.
   Serve perché l'HTML da 1.2MB non è inviabile come allegato Telegram. */
const path = require("path");
const fs = require("fs");
const { chromium } = require("/usr/lib/node_modules/openclaw/node_modules/playwright-core");

const FILE = "file://" + path.join(__dirname, "..", "dist", "meduza-cruscotto.html");
const OUT = path.join(__dirname, "..", "dist", "shots");
fs.mkdirSync(OUT, { recursive: true });

const TABS = process.argv[2] ? process.argv[2].split(",")
  : ["overview", "ce", "magazzino", "foodcost", "stress"];

(async () => {
  const b = await chromium.launch({ executablePath: "/usr/bin/chromium",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--allow-file-access-from-files"] });
  const p = await b.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
  const errs = [];
  p.on("pageerror", e => errs.push(String(e)));
  p.on("console", m => { if (m.type() === "error") errs.push(m.text()); });

  await p.goto(FILE, { waitUntil: "load" });
  await p.waitForSelector("#nav button", { timeout: 20000 });
  await p.waitForTimeout(600);

  for (const t of TABS) {
    const btn = await p.$("#nav button[data-t='" + t + "']");
    if (!btn) { console.log("SKIP tab inesistente: " + t); continue; }
    await btn.click();
    await p.waitForTimeout(700);
    const f = path.join(OUT, t + ".png");
    await p.screenshot({ path: f, fullPage: true });
    console.log(t.padEnd(10) + " -> " + (fs.statSync(f).size / 1024).toFixed(0) + " KB");
  }

  await b.close();
  if (errs.length) { console.error("ERRORI JS IN BROWSER REALE:\n" + errs.join("\n")); process.exitCode = 1; }
  else console.log("nessun errore JS in chromium reale");
})();
