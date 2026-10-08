#!/usr/bin/env node
/* MEDUZA · genera le credenziali della demo online.
 *
 * Uso:
 *   node scripts/web_hash.js                 → chiede la password senza mostrarla
 *   node scripts/web_hash.js --genera        → inventa una password robusta
 *
 * La password NON si passa come argomento: finirebbe nella cronologia della shell
 * e in `ps`. Se serve automatizzare, si legge da stdin.
 *
 * Stampa le tre variabili per l'accesso reale in Production. L'anteprima di design
 * Preview/Development usa dati sintetici e non richiede queste credenziali.
 * L'hash e' scrypt con salt: nei log e negli screenshot la password non compare mai in chiaro.
 */
const crypto = require("crypto");
const path = require("path");
const A = require(path.join(__dirname, "..", "api", "_lib", "auth.js"));

const ALFABETO = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";  // niente l/I/1/O/0

function generaPassword(n = 20) {
  let s = "";
  while (s.length < n) s += ALFABETO[crypto.randomBytes(1)[0] % ALFABETO.length];
  return s;
}

function chiediPassword(prompt) {
  return new Promise((risolvi, rifiuta) => {
    if (!process.stdin.isTTY) {                     // pipe: leggo e basta
      let d = "";
      process.stdin.on("data", c => (d += c));
      process.stdin.on("end", () => risolvi(d.trim()));
      return;
    }
    process.stdout.write(prompt);
    const tty = process.stdin;
    tty.setRawMode(true); tty.resume(); tty.setEncoding("utf8");
    let buf = "";
    const onData = c => {
      if (c === "\r" || c === "\n") {
        tty.setRawMode(false); tty.pause(); tty.removeListener("data", onData);
        process.stdout.write("\n"); return risolvi(buf);
      }
      if (c === "\u0003") { tty.setRawMode(false); process.stdout.write("\n"); return rifiuta(new Error("annullato")); }
      if (c === "\u007f") { buf = buf.slice(0, -1); return; }
      if (c >= " ") buf += c;                        // nessun echo: la password non si vede
    };
    tty.on("data", onData);
  });
}

(async () => {
  const args = process.argv.slice(2);
  const utente = (args.find(a => a.startsWith("--utente=")) || "--utente=meduza").split("=")[1];
  let pass;

  if (args.includes("--genera")) {
    pass = generaPassword();
  } else {
    pass = await chiediPassword("Password per la demo (non viene mostrata): ");
    if (!pass || pass.length < 12) {
      console.error("\n✗ password troppo corta: minimo 12 caratteri.");
      console.error("  Questa protegge il conto economico di un cliente: usa --genera se non vuoi inventarla.");
      process.exit(1);
    }
    const conferma = process.stdin.isTTY ? await chiediPassword("Conferma: ") : pass;
    if (conferma !== pass) { console.error("\n✗ le due password non coincidono."); process.exit(1); }
  }

  const hash = A.hashPassword(pass);
  const secret = crypto.randomBytes(48).toString("base64url");

  // verifica immediata: se l'hash non ricontrolla, e' meglio saperlo adesso
  if (!A.verificaPassword(pass, hash)) { console.error("✗ autoverifica dell'hash fallita, non usare questo output."); process.exit(1); }
  if (A.verificaPassword(pass + "x", hash)) { console.error("✗ l'hash accetta una password sbagliata, non usare questo output."); process.exit(1); }

  console.log(`
──────────────────────────────────────────────────────────────────
 Variabili d'ambiente per Vercel Production
 (Settings → Environment Variables → Production)
──────────────────────────────────────────────────────────────────
MEDUZA_USER=${utente}
MEDUZA_PASS_HASH=${hash}
MEDUZA_COOKIE_SECRET=${secret}
──────────────────────────────────────────────────────────────────`);

  if (args.includes("--genera")) {
    console.log(`
 CREDENZIALI DA CONSEGNARE (l'unica volta che le vedi in chiaro):

    utente:   ${utente}
    password: ${pass}
`);
  }

  console.log(` Autoverifica hash: OK — l'hash accetta la password e rifiuta una variante.
 La password non e' ricavabile dalle variabili qui sopra.
 Cambiare MEDUZA_COOKIE_SECRET invalida subito tutte le sessioni attive.
`);
})().catch(e => { console.error("✗ " + e.message); process.exit(1); });
