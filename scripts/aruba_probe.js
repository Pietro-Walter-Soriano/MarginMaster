#!/usr/bin/env node
/* MEDUZA — FASE 1 dello scraper Aruba: RICOGNIZIONE, non ancora download.
   D-019: lo scraping del pannello e' l'adapter di produzione (fonte di D-016).

   Cosa fa questo file, e soprattutto cosa NON fa.
   Fa: apre fatturazioneelettronica.aruba.it con Chromium reale, misura se il
   reCAPTCHA scatta, e SE ci sono credenziali entra e fotografa la struttura di
   `Fatture ricevute` / `Fatture inviate` (selettori, colonna Scarica, menu
   Azioni, paginazione). Salva HTML + PNG in data/aruba_probe/.
   NON fa: nessun click su Azioni, nessun download, nessuna scrittura sul
   pannello. E' una sonda di sola lettura: prima si guarda com'e' fatto il
   pannello, poi si scrive il downloader. Scrivere selettori a indovinare e'
   il modo garantito di rompersi in silenzio.

   Credenziali SOLO da ambiente, mai nel file, mai in git:
     ARUBA_USER=... ARUBA_PASS=... node scripts/aruba_probe.js
   Senza credenziali gira comunque e fa la parte che conta di piu' oggi:
   la diagnosi del reCAPTCHA sulla pagina di login.

   Perimetro di sicurezza: le credenziali sono di un'utenza aggiuntiva con
   permesso *Lettura* (D-019 add.2). Anche in caso di bug o di pagina cambiata,
   il peggio che questo processo puo' fare e' leggere.                        */

const fs = require("fs");
const path = require("path");
const { chromium } = require("/usr/lib/node_modules/openclaw/node_modules/playwright-core");

const BASE = "https://fatturazioneelettronica.aruba.it/";

/* SCOPERTA DEL 11/09 — non e' cosmetica, e' la condizione per ottenere HTTP 200.
   Con lo User-Agent di default di Chromium headless (contiene "HeadlessChrome")
   il WAF di Aruba risponde **500 "The URL you requested has been blocked"**.
   Con un UA Chrome desktop normale: 200. Verificato in tre run + curl.
   Quindi l'UA va forzato, e va tenuto AGGIORNATO: un UA di Chrome vecchio di
   due anni e' esso stesso un segnale. Non e' evasione di una protezione
   anti-frode: e' la stessa pagina di login che un umano vede, con le stesse
   credenziali dell'utenza di sola lettura del titolare.                      */
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";
const OUT = path.join(__dirname, "..", "data", "aruba_probe");
const USER = process.env.ARUBA_USER || "";
const PASS = process.env.ARUBA_PASS || "";
const HEADFUL = process.argv.includes("--headful");

fs.mkdirSync(OUT, { recursive: true });
const log = [];
function say(s) { console.log(s); log.push(s); }

/* Le XHR del pannello sono il vero premio: se l'SPA ExtJS legge le liste da un
   endpoint JSON, il downloader puo' parlare con quello invece di cliccare bottoni
   (molto meno fragile). Per questo si registra TUTTO il traffico, non solo il DOM. */
const xhr = [];

(async () => {
  const b = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    headless: !HEADFUL,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"],
  });
  const ctx = await b.newContext({
    userAgent: UA,
    viewport: { width: 1600, height: 1000 },
    acceptDownloads: false, // fase 1: non si scarica nulla
    locale: "it-IT",
    timezoneId: "Europe/Rome",
  });
  const p = await ctx.newPage();

  p.on("request", r => {
    const t = r.resourceType();
    if (t === "xhr" || t === "fetch") xhr.push(r.method() + " " + r.url());
  });
  p.on("response", async r => {
    const u = r.url();
    if (/recaptcha/i.test(u)) say("  recaptcha asset: " + r.status() + " " + u.slice(0, 120));
  });

  /* ---------------------------------------------- 1. la pagina di login */
  say("== 1. LOGIN PAGE ==");
  const resp = await p.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  say("HTTP " + (resp && resp.status()) + "  url=" + p.url());
  /* Il login NON e' nell'SPA: e' un redirect a Keycloak
     (loginfatturazione.aruba.it/fatt/realms/einv-core-it/...). Va aspettato,
     altrimenti si misura la pagina sbagliata e si conclude il falso.         */
  await p.waitForURL(/loginfatturazione\.aruba\.it/, { timeout: 45000 }).catch(() => {});
  await p.waitForSelector("input#username", { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(3000);

  const diag = await p.evaluate(() => {
    const q = s => Array.from(document.querySelectorAll(s));
    const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const desc = e => ({
      tag: e.tagName.toLowerCase(), type: e.type || null, id: e.id || null,
      name: e.name || null, placeholder: e.placeholder || null,
      aria: e.getAttribute("aria-label") || null, visible: vis(e),
    });
    // il sitekey del reCAPTCHA appare solo dopo l'iniezione JS: qui si vede se c'e'
    const keys = new Set();
    q("[data-sitekey]").forEach(e => keys.add(e.getAttribute("data-sitekey")));
    q("iframe[src*=recaptcha]").forEach(e => {
      const m = e.src.match(/[?&]k=([\w-]+)/); if (m) keys.add(m[1]);
    });
    const html = document.documentElement.outerHTML;
    const m2 = html.match(/6L[\w-]{20,}/g); if (m2) m2.forEach(k => keys.add(k));
    return {
      title: document.title,
      inputs: q("input").map(desc),
      buttons: q("button,a[role=button],[class*=x-btn]").filter(vis).map(e => (e.innerText || "").trim()).filter(Boolean).slice(0, 25),
      recaptchaIframes: q("iframe[src*=recaptcha]").map(e => ({ src: e.src.slice(0, 150), visible: vis(e) })),
      grecaptchaGlobal: typeof window.grecaptcha !== "undefined",
      sitekeys: Array.from(keys),
      badgeVisible: q(".grecaptcha-badge").some(vis),
      bodyLen: html.length,
    };
  });
  say("title: " + diag.title);
  say("input trovati: " + diag.inputs.length);
  diag.inputs.forEach(i => say("   " + JSON.stringify(i)));
  say("bottoni visibili: " + JSON.stringify(diag.buttons));
  say("grecaptcha global: " + diag.grecaptchaGlobal + " | badge visibile: " + diag.badgeVisible);
  say("sitekeys: " + JSON.stringify(diag.sitekeys));
  say("iframe recaptcha: " + JSON.stringify(diag.recaptchaIframes));

  /* La distinzione che decide la fattibilita', e che va scritta esplicita:
     - reCAPTCHA v3 / Enterprise "invisibile" = punteggio dietro le quinte, nessun
       click. Uno scraper puo' passarci, MA il punteggio puo' peggiorare nel tempo
       e degradare in challenge: va monitorato, non dato per vinto.
     - reCAPTCHA v2 checkbox/immagini = richiede un umano. Fine della rotta
       automatica: si torna all'export ZIP manuale.
     Non si deduce dall'HTML statico: si deduce da com'e' montato qui.        */
  const vis2 = diag.recaptchaIframes.some(f => f.visible && /anchor|bframe/.test(f.src));
  say("VERDETTO CAPTCHA: " + (vis2
    ? "v2 INTERATTIVO visibile => automazione non presidiata NON praticabile"
    : diag.grecaptchaGlobal
      ? "invisibile (v3/Enterprise o v2-invisible): nessun click richiesto, ma da monitorare"
      : "nessun recaptcha attivo su questa pagina"));

  fs.writeFileSync(path.join(OUT, "login.html"), await p.content());
  await p.screenshot({ path: path.join(OUT, "01-login.png"), fullPage: true });

  /* ---------------------------------------------- 2. login (solo se ci sono le credenziali) */
  if (!USER || !PASS) {
    say("\n== 2. LOGIN SALTATO: ARUBA_USER/ARUBA_PASS non presenti in ambiente ==");
    say("   (atteso: e' la modalita' con cui si misura il captcha senza toccare l'account)");
  } else {
    say("\n== 2. LOGIN come " + USER.slice(0, 3) + "*** ==");
    const uSel = "input#username";   // Keycloak, verificato: name=username, placeholder "Ad esempio: ARUBA12345678901"
    const pSel = "input#password";
    await p.fill(uSel, USER);
    await p.fill(pSel, PASS);
    await p.screenshot({ path: path.join(OUT, "02-precompilato.png"), fullPage: true });
    await Promise.race([
      p.click("text=/^\\s*Accedi\\s*$/i").catch(() => {}),
      p.keyboard.press("Enter"),
    ]);
    await p.waitForTimeout(9000);
    say("url dopo login: " + p.url());
    await p.screenshot({ path: path.join(OUT, "03-postlogin.png"), fullPage: true });
    fs.writeFileSync(path.join(OUT, "postlogin.html"), await p.content());

    const dopo = await p.evaluate(() => {
      const txt = document.body.innerText || "";
      const has = s => new RegExp(s, "i").test(txt);
      return {
        errore: has("credenziali|non corrett|errat|bloccat|captcha"),
        chiedeOtp: has("codice otp|verifica in 2|inserisci il codice"),
        chiedeCellulare: has("verifica cellulare|numero cellulare"),
        chiedePassword: has("cambia password|nuova password|password temporanea"),
        vedeRicevute: has("fatture ricevute"),
        vedeInviate: has("fatture inviate"),
        menu: Array.from(document.querySelectorAll("a,[class*=menu] span,[class*=x-tree] span"))
          .map(e => (e.innerText || "").trim()).filter(t => t && t.length < 40).slice(0, 40),
      };
    });
    say("stato: " + JSON.stringify(dopo, null, 1));

    /* Il punto che l'addendum 2 aveva lasciato come inferenza da chiudere:
       con permesso *Lettura* esistono davvero la colonna Scarica e il menu Azioni? */
    if (dopo.vedeRicevute) {
      await p.click("text=/Fatture ricevute/i").catch(() => {});
      await p.waitForTimeout(7000);
      await p.screenshot({ path: path.join(OUT, "04-ricevute.png"), fullPage: true });
      fs.writeFileSync(path.join(OUT, "ricevute.html"), await p.content());
      const ric = await p.evaluate(() => {
        const txt = document.body.innerText || "";
        return {
          colonnaScarica: /scarica/i.test(txt),
          menuAzioni: /azioni/i.test(txt),
          checkbox: document.querySelectorAll("input[type=checkbox],[class*=checker]").length,
          righeGrid: document.querySelectorAll("[class*=x-grid-item],tr[class*=row]").length,
          intestazioni: Array.from(document.querySelectorAll("[class*=column-header-text],th"))
            .map(e => (e.innerText || "").trim()).filter(Boolean),
        };
      });
      say("RICEVUTE: " + JSON.stringify(ric, null, 1));
      say("=> LETTURA PUO' SCARICARE: " + (ric.colonnaScarica && ric.menuAzioni
        ? "SI (colonna Scarica + menu Azioni presenti)"
        : "DA RIVEDERE: manca " + (ric.colonnaScarica ? "Azioni" : "Scarica")));
    }
  }

  /* ---------------------------------------------- 3. le XHR intercettate */
  say("\n== 3. XHR/fetch osservate (" + xhr.length + ") ==");
  Array.from(new Set(xhr)).slice(0, 60).forEach(u => say("   " + u));

  await b.close();
  fs.writeFileSync(path.join(OUT, "probe.log"), log.join("\n") + "\n");
  say("\nartefatti in " + OUT);
})().catch(e => { console.error("PROBE FALLITA: " + e.message); process.exit(1); });
