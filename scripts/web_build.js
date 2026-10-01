#!/usr/bin/env node
/* MEDUZA · prepara il deploy della demo online.
 *
 *   node scripts/web_build.js                 → build SINTETICA (dati generati)
 *   node scripts/web_build.js --reale         → build REALE (fatture vere del cliente)
 *
 * Copia l'HTML del cruscotto in `private/cruscotto.html`, che e' l'unico file che
 * `api/gate.js` serve dopo aver verificato il cookie.
 *
 * `dist/` e' fuori da git (D-020: artefatti rigenerabili, un repo non e' un CDN),
 * e `private/` deve entrarci perche' Vercel deploya cio' che sta nel repo.
 *
 * ============================== IL PUNTO DELICATO ==============================
 * Fino a oggi questo script RIFIUTAVA qualunque HTML con dati reali (D-022): la
 * regola era "i numeri veri di Meduza non entrano in un repo git". Serviva, e la
 * ragione era buona: un repo si clona, si forka, si condivide per sbaglio, e la
 * cronologia git non si dimentica piu' nulla.
 *
 * Ora il cliente deve vedere i SUOI dati, e quel divieto assoluto va sostituito da
 * un divieto preciso, non aggirato in silenzio. Percio':
 *
 *   1. il modo reale va chiesto ESPLICITAMENTE con `--reale`. Nessun automatismo:
 *      chi pubblica dati veri lo sta scrivendo a mano in un comando.
 *   2. `private/cruscotto.html` NON entra in git nel modo reale. Lo tolgo
 *      dall'indice e lo scrivo in .gitignore: su Vercel arriva dal deploy via CLI
 *      (`vercel deploy`, che carica la cartella di lavoro), NON dal repository.
 *      Cosi' i numeri del cliente vivono sul server e non nella cronologia git.
 *   3. i controlli sulla P.IVA restano attivi nel modo sintetico, dove servono a
 *      intercettare una fuga accidentale.
 *   4. il file deve stare sotto il limite di risposta di una funzione serverless
 *      (~4,5 MB su Vercel): un HTML da 32 MB non e' "lento", e' un 500. Lo verifico
 *      qui invece di scoprirlo davanti al cliente.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const REALE = process.argv.includes("--reale");
const SRC = path.join(ROOT, "dist", REALE
  ? (process.argv.find(a => a.startsWith("--file="))
      ? process.argv.find(a => a.startsWith("--file=")).split("=")[1]
      : "meduza-demo.html")
  : "meduza-cruscotto.html");
const DIR = path.join(ROOT, "private");
const DST = path.join(DIR, "cruscotto.html");

const morte = m => { console.error("\n✗ " + m + "\n"); process.exit(1); };
const kb = n => (n / 1024).toFixed(0) + " KB";
const mb = n => (n / 1048576).toFixed(2) + " MB";

if (!fs.existsSync(SRC))
  morte(`manca ${path.relative(ROOT, SRC)} — esegui prima:\n` + (REALE
    ? "    node scripts/build_reale.js --mesi=12 --out=meduza-demo.html"
    : "    python3 scripts/seed.py"));

const html = fs.readFileSync(SRC, "utf8");

/* --- l'HTML deve essere il cruscotto Meduza, in entrambi i modi --- */
for (const m of ["Meduza", "<body>"])
  if (!html.includes(m)) morte(`l'HTML non contiene "${m}": non sembra il cruscotto Meduza`);

/* --- limite di risposta serverless: si verifica QUI, non in riunione --- */
/* Vercel chiude a ~4,5 MB il body di una funzione. Sopra quella soglia il cliente
 * vede un errore 500, non un cruscotto lento. La finestra di `build_reale.js`
 * (`--mesi=`) e' il rimedio: meno periodo, meno righe inline. */
const LIMITE = 4.4 * 1024 * 1024;
if (html.length > LIMITE)
  morte(`l'HTML pesa ${mb(html.length)}: oltre il limite di risposta di una funzione ` +
    `serverless (~4,5 MB).\n  Restringi la finestra e ricostruisci, per esempio:\n` +
    `    node scripts/build_reale.js --mesi=6 --out=meduza-demo.html\n` +
    `  Non alzo la soglia: sopra quel valore Vercel risponde 500, e lo scoprirebbe il cliente.`);

const vero = /"fonte"\s*:\s*"aruba"|fonte_dati\s*[:=]\s*["']reale/i.test(html);

if (!REALE) {
  /* ---- modo SINTETICO: nessun dato vero puo' passare ---- */
  const AMMESSE = new Set(["01234567890", "07654321098", "03351040732", "00000000000"]);
  const sospette = new Set();
  for (const m of html.matchAll(/(?:IT|P\.?\s?IVA[:\s]*)(\d{11})/gi))
    if (!AMMESSE.has(m[1])) sospette.add(m[1]);
  if (sospette.size)
    morte(`P.IVA non riconosciute nell'HTML: ${[...sospette].join(", ")}\n` +
      `  Se sono dati veri di Meduza NON vanno in git. Rigenera con: python3 scripts/seed.py\n` +
      `  Se vuoi davvero pubblicare i dati reali, usa: node scripts/web_build.js --reale`);
  if (vero)
    morte("l'HTML dichiara dati di provenienza reale (D-022).\n" +
      "  Per pubblicarli serve il modo esplicito:  node scripts/web_build.js --reale");
} else {
  /* ---- modo REALE: i dati veri escono dal Pi, ma NON entrano in git ---- */
  if (!vero)
    morte("hai chiesto --reale ma l'HTML non porta il marcatore dei dati reali.\n" +
      "  Costruiscilo con: node scripts/build_reale.js --mesi=12 --out=meduza-demo.html");

  /* .gitignore: `private/cruscotto.html` deve stare fuori dal repo. Aggiungo la riga
     se manca, senza riscrivere il file: si preserva, non si sostituisce. */
  const gi = path.join(ROOT, ".gitignore");
  const testo = fs.existsSync(gi) ? fs.readFileSync(gi, "utf8") : "";
  if (!/^private\/cruscotto\.html\s*$/m.test(testo)) {
    fs.appendFileSync(gi, (testo.endsWith("\n") ? "" : "\n") +
      "\n# ── Cruscotto con DATI REALI: va su Vercel via CLI, mai in git (D-022) ─────\n" +
      "private/cruscotto.html\n");
    console.log("  .gitignore: aggiunta private/cruscotto.html");
  }
  /* Se una build precedente l'aveva committato, va togliero dall'indice: lasciarlo
     tracciato significa che il prossimo commit pubblica i numeri del cliente. */
  try {
    const tracciato = execFileSync("git", ["ls-files", "private/cruscotto.html"],
      { cwd: ROOT, encoding: "utf8" }).trim();
    if (tracciato) {
      execFileSync("git", ["rm", "--cached", "-q", "private/cruscotto.html"], { cwd: ROOT });
      console.log("  git: private/cruscotto.html rimosso dall'indice (resta sul disco)");
    }
  } catch (e) { console.log("  ⚠ git non interrogabile: verifica a mano che private/cruscotto.html non sia tracciato"); }
}

fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(DST, html, { mode: 0o600 });

console.log(`\n✓ ${path.relative(ROOT, DST)} — ${kb(html.length)} (${mb(html.length)})`);
console.log(`  modo: ${REALE ? "REALE — dati veri del cliente" : "sintetico — dati generati"}`);
console.log(`  sorgente: ${path.relative(ROOT, SRC)}`);
console.log(`  sotto il limite serverless di 4,4 MB: sì`);
if (REALE) {
  console.log(`\n  ⚠  Questo file NON e' in git ed e' giusto cosi'. Va pubblicato con:`);
  console.log(`       npx vercel deploy --prod`);
  console.log(`     (la CLI carica la cartella di lavoro, quindi include private/ anche se ignorata da git)`);
}
console.log(`  l'HTML va servito SOLO da api/gate.js, mai da public/\n`);
