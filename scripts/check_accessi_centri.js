#!/usr/bin/env node
/* MEDUZA · check_accessi_centri.js — la cella «Locali e centri di costo» di Accessi (ridisegnata il 14/11).
 *
 *   python scripts/seed.py && node scripts/check_accessi_centri.js
 *
 * Un riquadro per locale: la casella «può entrare», sotto i centri di QUEL locale come pulsanti. Si prova il caso di Walter («A usa la cucina del Tuka e la sala del
 * Meduza») e le regole: nessuna scelta = tutti i centri di quel locale; locale spento = i suoi centri fermi; il livello 1 vede «tutti i centri»; un locale solo = niente casella
 * del locale; e che un clic sui centri mandi a /api/accessi gli id giusti, di tutti i locali insieme.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };
const attendi = ms => new Promise(f => setTimeout(f, ms));
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }

const CENTRI = [
  { id: 1, nome: "Pizzeria", emoji: "🍕", locale: "tuka", locale_nome: "Tuka — Bisceglie" }, { id: 2, nome: "Cucina", emoji: "🍳", locale: "tuka", locale_nome: "Tuka — Bisceglie" },
  { id: 3, nome: "Bar", emoji: "🍹", locale: "tuka", locale_nome: "Tuka — Bisceglie" },
  { id: 11, nome: "Sala", emoji: "", locale: "meduza", locale_nome: "Meduza" }, { id: 12, nome: "Braceria", emoji: "🔥", locale: "meduza", locale_nome: "Meduza" },
];
const LOCALI = [{ id: "tuka", nome: "Tuka — Bisceglie" }, { id: "meduza", nome: "Meduza" }];
const utenti = () => [
  { username: "walter", nome: "Walter", livello: 1, attivo: true, personali: {}, locali: ["tuka", "meduza"], centri: [] },
  { username: "anna", nome: "Anna", livello: 2, attivo: true, personali: {}, locali: ["tuka", "meduza"], centri: [2, 11] },
  { username: "bruno", nome: "Bruno", livello: 3, attivo: true, personali: {}, locali: ["tuka", "meduza"], centri: [] },
  { username: "carla", nome: "Carla", livello: 3, attivo: true, personali: {}, locali: ["meduza"], centri: [12] },
];

async function apri(locali, centri) {
  const errori = [], posts = [], avvisi = [];
  const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(String(e.message).slice(0, 160)));
  const dom = new JSDOM(fs.readFileSync(file, "utf8"), { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
      w.Element.prototype.scrollIntoView = noop; w.confirm = () => true; w.alert = msg => avvisi.push(msg); w.scrollTo = noop;
      w.MEDUZA_SESSIONE = { utente: "walter", livello: 1, locale: "meduza", locali: locali.map(l => l.id), nascoste: [], permessi: { contabili: true, accessi: true } };
      const stato = { utenti: utenti(), centri };
      const risp = (j) => Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(JSON.parse(JSON.stringify(j))), text: () => Promise.resolve("") });
      const vista = () => ({ centri: stato.centri, io: { utente: "walter", nome: "Walter", livello: 1, fonte: "db" }, locali, utenti: stato.utenti, catalogo: [{ id: "promemoria", nome: "Promemoria" }], default: {}, livelli: { 2: { salvati: {} }, 3: { salvati: {} } }, min_password: 10 });
      w.fetch = (url, o) => {
        const u = String(url).split("?")[0];
        if (u === "/api/accessi") {
          if (o && o.method === "POST") {
            const b = JSON.parse(o.body); posts.push(b);
            const x = stato.utenti.find(y => y.username === b.username);
            if (b.azione === "centri_utente") x.centri = b.reparti.slice();
            if (b.azione === "locali_utente") x.locali = b.locali.slice();
            if (b.azione === "modifica" && typeof b.attivo === "boolean") x.attivo = b.attivo;
            if (b.azione === "permessi_utente") {
              x.personali = { ...x.personali, ...b.permessi };
              x.effettivi = { ...x.effettivi, ...b.permessi };
            }
            if (b.azione === "scarico_utente") {
              if (b.scade === "12h") return Promise.resolve({ status: 502, ok: false, json: () => Promise.resolve({ errore: "prova fallita" }) });
              x.scarico = b.attivo ? { valido: true, scade: b.scade === "mai" ? null : new Date(Date.now() + 864e5).toISOString() } : null;
              if (b.scade === "domani") return risp({ ok: true, rilettura_fallita: true });
            }
            return risp(Object.assign({ ok: true }, vista()));
          }
          return risp(vista());
        }
        return risp({});
      };
    } });
  const w = dom.window;
  await new Promise(f => w.addEventListener("load", f)); await attendi(150);
  w.MEDUZA_NAV("accessi"); await attendi(500);
  return { w, D: w.document, errori, posts, avvisi, txt: el => el ? el.textContent.replace(/\s+/g, " ").trim() : "" };
}

(async () => {
  let P = await apri(LOCALI, CENTRI);
  const D = P.D, riga = nome => [...D.querySelectorAll("table.acc-ut tbody tr")].find(r => r.querySelector("td .mono") && r.querySelector("td .mono").textContent === nome);
  const th = [...D.querySelectorAll("table.acc-ut thead th")].map(x => x.textContent.trim());
  ok(!!D.querySelector(".acc-ut-pannello > table.acc-ut[aria-label='Utenti'] th.acc-ut-azioni") && th.includes("Azioni"), "la tabella ha un pannello responsive e una colonna Azioni nominata");
  ok(th.includes("Locali e centri di costo") && !th.includes("Locali") && !th.includes("Centri di costo"), "una colonna sola «Locali e centri di costo» (visto: " + th.join(" | ") + ")");

  /* LA TABELLA: un riassunto leggibile e il pulsante per cambiare */
  const a = riga("anna"), ra = P.txt(a.querySelector(".acc-acc"));
  ok(/Tuka — Bisceglie 🍳 Cucina/.test(ra) && /Meduza Sala/.test(ra), "nella tabella Anna e' riassunta: «Tuka: Cucina», «Meduza: Sala» (il caso di Walter) — " + ra);
  ok(!a.querySelector("[data-acc-centri]") && !!a.querySelector("[data-acc-mod]"), "…senza il pulsante «Clicca per cambiare» (c'e' gia' «Modifica»)");
  const az = a.querySelectorAll(".acc-az button");
  ok(az.length === 2 && az[0].hasAttribute("data-acc-scarico") && az[1].hasAttribute("data-acc-mod")
    && !D.querySelector(".acc-ut [data-acc-pp],.acc-ut [data-acc-att]"), "in riga solo Scarico e matitina, senza Permessi e Disattiva");
  ok(az[1].getAttribute("aria-label") === "Modifica Anna" && az[1].closest("td").classList.contains("acc-ut-azioni"), "la matitina identifica la persona per chi usa un lettore di schermo");
  ok(riga("walter").querySelectorAll(".acc-az button").length === 1 && !riga("walter").querySelector("[data-acc-scarico]"), "livello 1: in riga solo la matitina");
  const icona = az[0].querySelector("svg.acc-scarico-icona[aria-hidden='true']");
  ok(!!icona && !P.txt(az[0]) && az[0].getAttribute("aria-label") === "Scarico per Anna: spento" && /spento/.test(az[0].title),
    "Scarico usa solo l'icona; persona e stato sono nell'etichetta accessibile e nel tooltip");
  az[0].click();
  const durate = () => [...D.querySelectorAll(".acc-scarico-menu [role='menuitem']")].map(el => el.dataset.d).join(",");
  ok(durate() === "12h,domani,mai" && !D.getElementById("acc-modale"), "Scarico apre il menu con le tre durate, non la finestra Modifica");
  az[0].click();
  const scarico = az[0], tabella = a.closest("table"), avvisoInPagina = () => D.querySelector("#s-accessi [role='status']");
  const scegliScarico = durata => { scarico.click(); D.querySelector(".acc-scarico-menu [data-d='" + durata + "']").click(); };
  scegliScarico("mai");
  ok(scarico.classList.contains("off") && scarico.getAttribute("aria-disabled") === "true" && D.activeElement === scarico,
    "in attesa della conferma il pulsante resta spento e riprende il focus senza ridisegno");
  await attendi(80);
  ok(scarico.classList.contains("on") && /attivo, non scade/.test(scarico.getAttribute("aria-label")) && /non scade/.test(scarico.title) && !scarico.hasAttribute("aria-disabled"),
    "Scarico aggiorna colore, tooltip e nome accessibile dopo la conferma");
  scarico.click();
  ok(durate() === "12h,domani,mai,spegni", "con Scarico attivo il menu mantiene anche Spegni");
  scarico.click();
  scegliScarico("domani"); await attendi(80);
  ok(/fino a domani/.test(scarico.getAttribute("aria-label")) && /fino a domani/.test(scarico.title) && P.posts.at(-1)?.scade === "domani", "se il POST non rilegge lo stato, un GET aggiorna la scadenza");
  scegliScarico("spegni"); await attendi(80);
  ok(scarico.classList.contains("off") && /spento/.test(scarico.getAttribute("aria-label")) && P.posts.at(-1)?.attivo === false, "Spegni aggiorna lo stesso pulsante");
  scegliScarico("12h"); await attendi(80);
  ok(scarico.classList.contains("off") && !scarico.hasAttribute("aria-disabled") && /non salvato/.test(P.avvisi.at(-1) || ""), "un errore non cambia lo stato e consente di riprovare");
  ok(riga("anna") === a && scarico === a.querySelector("[data-acc-scarico]") && D.querySelector("table.acc-ut") === tabella
    && scarico.querySelector("svg") === icona && !P.txt(scarico) && !avvisoInPagina(), "accensione, cambio durata e spegnimento lasciano in sede icona e tabella, senza banner");
  ok(!/Da sapere|Chi entra nel gestionale/.test(P.txt(D.getElementById("s-accessi"))), "niente «Da sapere» ne' il sottotitolo");
  ok(!!D.getElementById("acc-n-apri") && D.getElementById("acc-n-apri").classList.contains("ok") && /\+ Utente/.test(P.txt(D.getElementById("acc-n-apri"))) && !D.getElementById("acc-n-nome"), "«+ Utente» verde, e il modulo non e' in pagina");
  D.getElementById("acc-n-apri").click(); await attendi(100);
  ok(!!D.getElementById("acc-nuovo") && !!D.getElementById("acc-n-nome") && !!D.getElementById("acc-n-crea"), "…al clic si apre il modulo sopra la pagina");
  D.getElementById("acc-n-chiudi").click(); await attendi(60);
  ok(!D.getElementById("acc-nuovo"), "…e la X lo chiude");
  const dets = [...D.querySelectorAll("details[data-acc-det]")];
  ok(dets.length === 2 && dets.every(x => !x.open) && /Cosa vede ogni livello/.test(P.txt(dets[0])) && /Categorie visibili per livello/.test(P.txt(dets[1])), "«Cosa vede ogni livello» e «Categorie visibili per livello» sono tendine chiuse");
  ok(!a.querySelector("input[type=checkbox]") && !D.getElementById("acc-modale"), "…senza caselle nella tabella e senza finestra aperta");
  ok(/Tuka — Bisceglie tutti i centri/.test(P.txt(riga("bruno"))) && /non entra/.test(P.txt(riga("carla"))), "Bruno senza scelte: «tutti i centri»; Carla fuori dal Tuka: «non entra»");
  ok(/tutti i centri/.test(P.txt(riga("walter"))), "il livello 1: «tutti i centri»");

  /* LA FINESTRA: il pulsante la apre sopra la pagina, con accesso, centri e permessi insieme */
  const yPrima = P.w.scrollY;
  riga("anna").querySelector("[data-acc-mod]").click(); await attendi(150);
  const M = D.getElementById("acc-modale");
  ok(!!M && M.classList.contains("sa-ov") && /Anna/.test(P.txt(M.querySelector(".acc-pan-t"))), "«Modifica» apre una finestra sopra la pagina, intestata «Anna»");
  ok(!!M.querySelector("#acc-e-pw") && !!M.querySelector("#acc-centri-box") && !!M.querySelector("#acc-pp-card"), "…con nome/utente/password, locali e centri e permessi: tutto nello stesso punto");
  ok(P.w.scrollY === yPrima, "…e la pagina sotto non si e' mossa (niente salto in fondo)");
  ok(!D.querySelector("#s-accessi > #acc-e-card") && !D.querySelector("#s-accessi > #acc-pp-card"), "…le vecchie schede in fondo alla pagina non ci sono piu'");
  const blocchi = [...M.querySelectorAll(".acc-sc")];
  ok(blocchi.length === 2 && /Tuka/.test(P.txt(blocchi[0])) && /Meduza/.test(P.txt(blocchi[1])), "nella finestra due riquadri, uno per locale");
  const sel = b => [...b.querySelectorAll(".acc-chip input")].filter(i => i.checked).map(i => P.txt(i.parentNode));
  ok(JSON.stringify(sel(blocchi[0])) === JSON.stringify(["🍳 Cucina"]) && JSON.stringify(sel(blocchi[1])) === JSON.stringify(["Sala"]), "Anna: «Cucina» accesa nel Tuka e «Sala» nel Meduza");
  ok(blocchi[0].querySelectorAll(".acc-chip").length === 3 && blocchi[1].querySelectorAll(".acc-chip").length === 2, "…ogni riquadro ha SOLO i centri del suo locale (3 del Tuka, 2 del Meduza)");

  /* un clic sui centri: parte l'elenco di TUTTI i locali insieme, e la finestra RESTA aperta */
  [...blocchi[0].querySelectorAll(".acc-chip input")].find(i => /Pizzeria/.test(P.txt(i.parentNode))).click(); await attendi(250);
  const p1 = P.posts.find(x => x.azione === "centri_utente");
  ok(p1 && p1.username === "anna" && JSON.stringify(p1.reparti.slice().sort((x, y) => x - y)) === "[1,2,11]", "un clic su «Pizzeria» manda gli id di tutti i locali: 1, 2 (Tuka) e 11 (Meduza) (" + JSON.stringify(p1 && p1.reparti) + ")");
  ok(!!D.getElementById("acc-modale") && /2 di 3 centri/.test(P.txt(D.getElementById("acc-centri-box"))), "la finestra resta aperta e mostra «2 di 3 centri»");
  [...D.getElementById("acc-modale").querySelectorAll(".acc-sc")][1].querySelector(".acc-chip input").click(); await attendi(250);
  const p2 = P.posts.filter(x => x.azione === "centri_utente").pop();
  ok(JSON.stringify(p2.reparti.slice().sort((x, y) => x - y)) === "[1,2]" && /nessuna scelta/.test(P.txt([...D.getElementById("acc-modale").querySelectorAll(".acc-sc")][1])), "tolta «Sala», nel Meduza non resta nessuna scelta: «usa tutti i centri»");
  /* togliere un locale, dalla finestra */
  [...D.getElementById("acc-modale").querySelectorAll("[data-acc-loc]")].find(i => i.dataset.l === "tuka").click(); await attendi(250);
  const p3 = P.posts.find(x => x.azione === "locali_utente");
  ok(p3 && p3.username === "anna" && JSON.stringify(p3.locali) === '["meduza"]', "togliere il Tuka dalla finestra manda i locali rimasti: [meduza]");
  ok([...D.getElementById("acc-modale").querySelectorAll(".acc-sc")][0].classList.contains("off") && [...D.getElementById("acc-modale").querySelectorAll(".acc-sc")][0].querySelectorAll(".acc-chip input:not(:disabled)").length === 0,
    "…il riquadro del Tuka diventa grigio e i suoi centri sono fermi");
  /* chiudere */
  D.getElementById("acc-m-chiudi").click(); await attendi(100);
  ok(!D.getElementById("acc-modale"), "la X chiude la finestra");
  riga("anna").querySelector("[data-acc-mod]").click(); await attendi(100);
  ok(!!D.getElementById("acc-modale") && !!D.getElementById("acc-e-pw") && !!D.getElementById("acc-pp-card"), "«Modifica» apre la STESSA finestra, con password, centri e permessi");
  D.dispatchEvent(new P.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await attendi(100);
  ok(!D.getElementById("acc-modale"), "Esc la chiude");
  riga("anna").querySelector("[data-acc-mod]").click(); await attendi(100);
  const permBtn = () => D.querySelector("#acc-modale #acc-pp-card [data-acc-pu='promemoria']");
  permBtn().click(); await attendi(100);
  ok(P.posts.at(-1)?.azione === "permessi_utente" && P.posts.at(-1)?.username === "anna"
    && P.posts.at(-1)?.permessi.promemoria === true && permBtn().checked, "un permesso si salva dalla matitina e resta spuntato");
  const statoBtn = () => D.querySelector("#acc-modale #acc-stato-box [data-acc-att='anna']");
  ok(P.txt(statoBtn()) === "Disattiva", "Disattiva sta nella finestra Modifica");
  const primaStato = P.posts.length;
  P.w.confirm = () => false;
  statoBtn().click();
  ok(P.posts.length === primaStato && P.txt(statoBtn()) === "Disattiva", "annullare la conferma non disattiva");
  P.w.confirm = () => true;
  statoBtn().click(); await attendi(100);
  ok(P.posts.at(-1)?.azione === "modifica" && P.posts.at(-1)?.username === "anna" && P.posts.at(-1)?.attivo === false
    && P.txt(statoBtn()) === "Riattiva" && P.txt(riga("anna").querySelector("[data-lab='Stato']")) === "disattivo", "Disattiva salva, mostra disattivo e lascia aperta la finestra con Riattiva");
  statoBtn().click(); await attendi(100);
  ok(P.posts.at(-1)?.attivo === true && P.txt(statoBtn()) === "Disattiva" && P.txt(riga("anna").querySelector("[data-lab='Stato']")) === "attivo", "Riattiva ripristina lo stato attivo");
  D.getElementById("acc-modale").dispatchEvent(new P.w.MouseEvent("mousedown", { bubbles: true })); await attendi(100);
  ok(!D.getElementById("acc-modale"), "un clic fuori dal pannello la chiude");
  riga("walter").querySelector("[data-acc-mod]").click(); await attendi(100);
  ok(!!D.getElementById("acc-e-pw") && !D.getElementById("acc-pp-card") && /tutti i centri/.test(P.txt(D.getElementById("acc-centri-box"))), "il livello 1: finestra con la password, senza permessi, centri «tutti»");
  ok(!D.querySelector("#acc-modale [data-acc-att]"), "non puoi disattivare il tuo account dalla matitina");
  ok(!P.errori.length, "nessun errore JS" + (P.errori.length ? ": " + P.errori.slice(0, 2).join(" | ") : ""));

  /* un locale solo: niente casella del locale, restano i centri */
  P = await apri([LOCALI[1]], CENTRI.filter(x => x.locale === "meduza"));
  const r1 = [...P.D.querySelectorAll("table.acc-ut tbody tr")].find(r => r.querySelector("td .mono").textContent === "carla");
  ok([...P.D.querySelectorAll("table.acc-ut thead th")].some(x => x.textContent.trim() === "Centri di costo") && /Braceria/.test(P.txt(r1.querySelector(".acc-acc"))), "con un locale solo: colonna «Centri di costo» col riassunto");
  r1.querySelector("[data-acc-mod]").click(); await attendi(100);
  ok(!P.D.querySelector("#acc-modale [data-acc-loc]") && P.D.querySelectorAll("#acc-modale .acc-chip").length === 2, "…e nella finestra nessuna casella del locale, i centri come pulsanti");
  ok(!P.errori.length, "nessun errore JS (un locale)");

  console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
