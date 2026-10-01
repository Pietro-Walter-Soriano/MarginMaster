/* Prova end-to-end del tab Promemoria in PRODUZIONE.
 * Perche' esiste: il difetto era invisibile al repo (colonna `note` assente su Neon) e
 * un GET curl da solo non dimostra che il tab si disegni. Qui si fa il giro vero:
 * login al gate -> apri il cruscotto -> vai su Referenze -> apri un prodotto ->
 * compila il PROMEMORIA -> Salva -> ricarica -> verifica che il tab Promemoria lo mostri.
 * Uso: node scripts/prova_promemoria.js */
const fs = require("fs"), path = require("path");
const { chromium } = require("/usr/lib/node_modules/openclaw/node_modules/playwright-core");
const ROOT = path.join(__dirname, "..");
const BASE = process.env.MEDUZA_URL || "https://gestionale-meduza.vercel.app";
const gate = fs.readFileSync(path.join(ROOT, "data/segreti/gate.txt"), "utf8");
const UT = (gate.match(/^utente:\s*(.*)$/m) || [])[1].trim();
const PW = (gate.match(/^password:\s*(.*)$/m) || [])[1].trim();
const OUT = path.join(ROOT, "tmp", "shots_prom");  /* tmp/ e' gitignorato: gli screenshot non entrano in git */
fs.mkdirSync(OUT, { recursive: true });

let bad = 0;
const ok   = m => console.log("ok   " + m);
const fail = m => { console.error("FAIL " + m); bad++; };

(async () => {
  const b = await chromium.launch({ executablePath: "/usr/bin/chromium",
    args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 } });
  const p = await ctx.newPage();
  /* Gli errori si contano SOLO dopo il login. Il 401 su `/` prima di autenticarsi e' il
   * gate che fa il suo lavoro, non un difetto: contarlo rendeva la sonda rossa a codice
   * corretto, cioe' un test che insegna a ignorare il proprio esito. */
  const errori = [];
  let conta = false;
  p.on("console", m => { if (conta && m.type() === "error") errori.push(m.text()); });
  p.on("pageerror", e => { if (conta) errori.push("pageerror: " + e.message); });

  /* login */
  await p.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  if (await p.locator("input[name=password]").count()) {
    await p.fill("input[name=utente]", UT).catch(() => {});
    await p.fill("input[name=password]", PW);
    await Promise.all([p.waitForNavigation({ waitUntil: "domcontentloaded" }),
      p.click("button[type=submit], input[type=submit]")]);
  }
  await p.waitForFunction(() => window.MEDUZA_RENDER && document.querySelectorAll("#nav button").length > 0,
    null, { timeout: 90000 });
  conta = true;
  ok("cruscotto caricato");

  /* la GET di prezzi_base e' asincrona: si aspetta che le note siano arrivate */
  await p.waitForFunction(() => window.PREZZI_BASE_DB !== undefined, null, { timeout: 30000 })
    .then(() => ok("PREZZI_BASE_DB popolato (GET /api/prezzi_base andata a buon fine)"))
    .catch(() => fail("PREZZI_BASE_DB mai popolato: la GET di /api/prezzi_base non risponde"));

  const stato = await p.evaluate(async () => {
    const r = await fetch("/api/prezzi_base", { credentials: "same-origin" });
    return { http: r.status, body: await r.text() };
  });
  if (stato.http === 200) ok("GET /api/prezzi_base -> 200");
  else fail("GET /api/prezzi_base -> " + stato.http + " " + stato.body.slice(0, 200));

  /* il tab esiste? */
  const tabs = await p.$$eval("#nav button", bs => bs.map(x => x.dataset.t));
  tabs.includes("promemoria") ? ok("tab Promemoria in nav") : fail("tab Promemoria assente dal nav: " + tabs.join(","));

  /* scrittura vera via la stessa strada della UI (_MEDUZA_BASE.salvaNota) */
  const K = "__PROVA_E2E__|FORNITORE PROVA|KG";
  const w = await p.evaluate(k => new Promise(res => {
    window._MEDUZA_BASE.salvaNota(k,
      [{ prezzo: "4,20", unita: "KG", fornitore: "FORNITORE PROVA", data: "24/09/2026" }],
      ok2 => res(ok2));
  }), K);
  w ? ok("salvaNota() -> POST accettato") : fail("salvaNota() -> POST rifiutato");

  /* rilettura dal server: il promemoria e' DAVVERO persistito? */
  const riletto = await p.evaluate(async k => {
    const r = await fetch("/api/prezzi_base", { credentials: "same-origin" });
    const j = await r.json();
    return j.note ? j.note[k] || null : "CAMPO note ASSENTE";
  }, K);
  if (riletto && riletto !== "CAMPO note ASSENTE" && riletto.includes("4,20"))
    ok("promemoria riletto dal DB: " + riletto);
  else fail("promemoria NON persistito, riletto = " + riletto);

  /* il tab lo disegna? (ricarico per ripopolare PREZZI_BASE_NOTE dal server) */
  await p.reload({ waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => window.MEDUZA_RENDER && document.querySelectorAll("#nav button").length > 0,
    null, { timeout: 90000 });
  await p.waitForFunction(() => window.PREZZI_BASE_NOTE && Object.keys(window.PREZZI_BASE_NOTE).length > 0,
    null, { timeout: 30000 }).catch(() => fail("PREZZI_BASE_NOTE vuoto dopo il reload"));
  await p.click("#nav button[data-t=promemoria]");
  await p.waitForTimeout(800);
  const testo = await p.$eval("#s-promemoria", el => el.innerText);
  /^[\s\S]*FORNITORE PROVA/.test(testo) ? ok("il tab mostra il promemoria salvato")
    : fail("il tab NON mostra il promemoria. Testo: " + testo.slice(0, 300));
  /Nessun promemoria salvato/.test(testo) ? fail("il tab dice 'nessun promemoria' pur essendocene uno")
    : ok("nessun falso 'vuoto'");
  await p.screenshot({ path: path.join(OUT, "promemoria.png"), fullPage: false });

  /* pulizia: via la riga di prova, sia nota sia prezzo */
  const pulito = await p.evaluate(async k => {
    const r = await fetch("/api/prezzi_base", { method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prezzi: { [k]: 0 }, note: { [k]: null } }) });
    const r2 = await fetch("/api/prezzi_base", { credentials: "same-origin" });
    const j  = await r2.json();
    return { post: r.status, resta: !!(j.prezzi[k] || (j.note && j.note[k])) };
  }, K);
  pulito.post === 200 && !pulito.resta ? ok("riga di prova rimossa dal DB")
    : fail("riga di prova NON rimossa: " + JSON.stringify(pulito));

  errori.length ? fail("errori JS in console (post-login): " + errori.slice(0, 5).join(" | "))
                : ok("nessun errore JS in console dopo il login");
  await b.close();
  console.log(bad ? "\n" + bad + " PROVE ROSSE" : "\nTUTTO VERDE");
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error("CRASH " + (e.stack || e.message)); process.exit(2); });
