#!/usr/bin/env node
/* MEDUZA · check_registro.js — il Registro modifiche del pannello Accessi (D-074, D-079).
 *
 *   node scripts/check_registro.js        (nessun database, nessuna rete)
 *
 * Carica `src/views_accessi.js` VERO in un DOM (JSDOM) con /api/accessi e /api/audit finti,
 * apre il registro e prova le tre cose chieste dal cliente il 03/10: si legge (azione, valore
 * di prima e di dopo, password mai in chiaro), si ordina (intestazioni e tendina), si cerca
 * (il campo filtra senza perdere il cursore). Il server non c'entra: l'API e' quella di D-074,
 * provata da check_audit.js sul database.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

/* Quattro righe come le scrive _lib/audit.js: in ordine dal piu' recente, `quando` in UTC. */
const ora = Date.now();
const iso = ms => new Date(ms).toISOString();
const RIGHE = [
  { quando: iso(ora - 60e3), chi: "tony", fonte: "db", livello: 1, azione: "modifica", entita: "prezzi_base", tx: "9001", ripristinabile: true,
    chiave: "MOZZARELLA|CASEIFICIO|KG", etichetta: "MOZZARELLA FIORDILATTE · Caseificio Rossi",
    campi: { prezzo: { da: 7.5, a: 8.2 } } },
  { quando: iso(ora - 3600e3), chi: "meduza", fonte: "env", livello: 1, azione: "modifica", entita: "utente",
    chiave: "anna.rossi", etichetta: "Anna Rossi", campi: { password: { da: "***", a: "***" } } },
  { quando: iso(ora - 86400e3 * 3), chi: "anna.rossi", fonte: "db", livello: 3, azione: "crea", entita: "preparazione", tx: "9003", ripristinabile: true,
    chiave: "42", etichetta: "Ragù di polpo", campi: null },
  { quando: iso(ora - 86400e3 * 9), chi: "anna.rossi", fonte: "db", livello: 3, azione: "modifica", entita: "preparazione",
    chiave: "41", etichetta: "Crema pasticcera", campi: { note: { da: "", a: "senza lattosio" }, allergeni: { da: ["uova"], a: ["uova", "latte"] } } },
];
RIGHE.push({ quando: iso(ora - 86400e3 * 9.5), chi: "meduza", fonte: "db", livello: 1, azione: "modifica", entita: "distinta",
  chiave: "distinta:7", etichetta: "Pizza porchetta e patate", campi: { composizione: {
    da: "IMPASTO 30 g (scarto 30%) a 8 €/KG, PORCHETTA 90 g a 6 €/KG, MOZZARELLA 20 g (scarto 10%) a 7.1 €/KG, MANDORLE 10 g a 6 €/KG, CIP. CARAMELL 40 g a 6.5 €/KG, PATATA 50 g a 1 €/KG, maio",
    a: "IMPASTO 30 g (scarto 30%) a 8 €/KG, PORCHETTA 90 g a 6 €/KG, MOZZARELLA 20 g (scarto 10%) a 7.1 €/KG, MANDORLE 10 g a 6 €/KG, PATATA 50 g a 1 €/KG" } } });
/* 120 righe in piu' per la paginazione: stessa persona, stesso tipo. */
for (let i = 0; i < 120; i++) RIGHE.push({ quando: iso(ora - 86400e3 * (10 + i)), chi: "zeno", fonte: "db", livello: 2,
  azione: "modifica", entita: "prezzi_base", chiave: "P" + i, etichetta: "Prodotto " + i, campi: { prezzo: { da: i, a: i + 1 } } });

const dom = new JSDOM("<!doctype html><body><section id='s-accessi' class='on'></section></body>",
  { runScripts: "outside-only", url: "http://127.0.0.1/" });
const w = dom.window;
const chiamate = [];
const risposta = corpo => Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(JSON.parse(JSON.stringify(corpo))) });
const posts = []; let rip409 = false, chiesto = null, rispostaConferma = true;
w.fetch = (url, o) => {
  chiamate.push(String(url));
  if (String(url).startsWith("/api/audit") && o && o.method === "POST") { posts.push(JSON.parse(o.body)); return rip409 ? Promise.resolve({ status: 409, ok: false, json: () => Promise.resolve({ errore: "Dopo questa modifica e' stata cambiata ancora" }) }) : risposta({ ok: true, righe: 1 }); }
  if (String(url).startsWith("/api/audit")) return risposta({ righe: RIGHE });
  return risposta({ io: { fonte: "db", utente: "tony", livello: 1 }, utenti: [], catalogo: [], matrice: {}, min_password: 10 });
};
w.confirm = m => { chiesto = m; return rispostaConferma; };
/* dtIT come in app.js: ora italiana, "gg/mm/aaaa hh:mm" */
const FMT = new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", day: "2-digit", month: "2-digit",
  year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
w.MEDUZA = { dtIT: s => FMT.format(new Date(s)).replace(",", "") };
w.eval(fs.readFileSync(path.join(ROOT, "src", "views_accessi.js"), "utf8"));

const D = w.document, sez = D.getElementById("s-accessi");
const attendi = async cond => { for (let i = 0; i < 100 && !cond(); i++) await new Promise(r => setTimeout(r, 10)); return !!cond(); };
const righe = () => [...sez.querySelectorAll("#acc-reg-corpo tbody tr")];
const testo = tr => tr.textContent.replace(/\s+/g, " ");
const scrivi = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input")); };
const scegli = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("change")); };

(async () => {
  const v = w.VIEWS.accessi();
  sez.innerHTML = v.html; v.after();
  await attendi(() => D.getElementById("acc-reg-t"));
  ok(!chiamate.some(c => c.startsWith("/api/audit")), "il registro non si scarica finche' non lo si apre");
  D.getElementById("acc-reg-t").click();
  await attendi(() => righe().length);
  ok(chiamate.some(c => c === "/api/audit?limite=500"), "aperto, chiede le ultime 500 modifiche (" + chiamate.filter(c => c.startsWith("/api/audit")).join(",") + ")");
  ok(righe().length === 50, "una pagina da 50 righe, non 125 tutte insieme (" + righe().length + ")");

  /* ---- leggibile ---- */
  const r0 = testo(righe()[0]);
  ok(/oggi/.test(r0) && /tony/.test(r0) && /modificato/.test(r0) && /MOZZARELLA FIORDILATTE/.test(r0),
    "la prima riga dice quando (oggi), chi, cosa e su quale voce: " + r0.slice(0, 120));
  /* D-152 · «dove → cosa c'e' adesso» e basta: il valore di prima non si mostra (Walter, 19/10: «solo la nuova modifica») */
  ok(!righe()[0].querySelector("[style*='line-through']") && !/7,50/.test(testo(righe()[0])),
    "il valore di prima non c'e' piu': niente barrato, niente 7,50 €");
  ok(/Prezzo → 8,20 €/.test(testo(righe()[0])) && righe()[0].querySelector("td:last-child b").textContent === "8,20 €",
    "resta dove (Prezzo) + freccia + il valore nuovo in grassetto, all'italiana: Prezzo → 8,20 €");
  ok(/Prima: 7.5/.test(righe()[0].querySelector(".acc-camp").getAttribute("title")),
    "...e il valore di prima sta nel suggerimento al passaggio del mouse, non a vista");
  const r1 = testo(righe()[1]);
  ok(/Password → cambiata/.test(r1) && !/\*\*\*/.test(r1) && /assistenza/.test(r1),
    "la password dice solo '→ cambiata', mai il valore; l'account di emergenza e' segnato come assistenza");
  const r3 = testo(righe()[3]);
  ok(/Note → senza lattosio/.test(r3) && !/\(vuoto\)/.test(r3), "un campo che prima era vuoto mostra solo il valore nuovo");
  ok(!righe()[3].querySelector(".acc-camp[title]") || !/Prima: ,/.test(righe()[3].querySelector(".acc-camp[title]").getAttribute("title")),
    "...e senza «Prima:» se prima non c'era niente");
  /* la distinta con la lista lunga: solo la lista nuova, a capo dentro la cella */
  ok(righe()[3].querySelector("td:last-child").classList.contains("acc-cambio"), "la cella 'Che cosa è cambiato' va a capo (classe acc-cambio), non allarga la tabella");
  ok(/creato/.test(testo(righe()[2])) && /voce nuova/.test(testo(righe()[2])), "una creazione senza campi dice 'voce nuova'");

  /* ---- ricerca ---- */
  const q = D.getElementById("acc-reg-q");
  q.focus();
  scrivi(q, "ragu");
  ok(righe().length === 1 && /Ragù di polpo/.test(testo(righe()[0])), "cercare 'ragu' (senza accento) trova 'Ragù di polpo'");
  ok(D.activeElement === D.getElementById("acc-reg-q"), "mentre si scrive il cursore resta nel campo di ricerca");
  ok(/1 di 125 modifiche/.test(sez.textContent), "il conteggio dice quante righe su quante");
  scrivi(q, "anna lattosio");
  ok(righe().length === 1 && /Crema pasticcera/.test(testo(righe()[0])), "piu' parole = tutte presenti: 'anna lattosio' → Crema pasticcera");
  scrivi(q, "senza lattosio uova");
  ok(righe().length === 1, "si cerca anche nei valori di prima e di dopo");
  scrivi(q, "cip caramell");
  ok(righe().length === 1 && /Pizza porchetta/.test(testo(righe()[0])) && !/CIP\. CARAMELL/.test(testo(righe()[0])),
    "la ricerca trova ancora il valore di PRIMA (CIP. CARAMELL), anche se la riga non lo mostra piu'");
  const rl = righe()[0].querySelector(".acc-camp");
  ok(/^Ingredienti e dosi → IMPASTO 30 g/.test(rl.textContent) && !/maio/.test(rl.textContent) && /Prima: IMPASTO/.test(rl.getAttribute("title")),
    "distinta: «Ingredienti e dosi → IMPASTO 30 g, …» solo la lista nuova; quella vecchia (con «maio») non compare, e' nel suggerimento");
  scrivi(q, "nessunacorrispondenza");
  ok(!righe().length && /Nessuna modifica corrisponde/.test(sez.textContent), "nessun risultato: lo dice");
  D.getElementById("acc-reg-azzera").click();
  ok(righe().length === 50 && D.getElementById("acc-reg-q").value === "", "'Togli i filtri' torna all'elenco intero");

  /* ---- filtri ---- */
  scegli(D.getElementById("acc-reg-tipo"), "preparazione");
  ok(righe().length === 2 && righe().every(tr => /Scheda di tracciabilità/.test(testo(tr))), "filtro per tipo: solo le schede di tracciabilita'");
  scegli(D.getElementById("acc-reg-chi"), "tony");
  ok(!righe().length, "i filtri si sommano: schede fatte da tony = nessuna");
  scegli(D.getElementById("acc-reg-tipo"), "");
  ok(righe().length === 1 && /tony/.test(testo(righe()[0])), "solo persona: tony ha 1 modifica");
  scegli(D.getElementById("acc-reg-chi"), "");

  /* ---- ordine ---- */
  const prima = () => testo(righe()[0]);
  sez.querySelector("[data-acc-reg-ord='quando']").click();
  ok(/Prodotto 119/.test(prima()), "clic su Quando: si inverte, dal meno recente (" + prima().slice(0, 60) + ")");
  ok(D.getElementById("acc-reg-ord").value === "quando:1", "la tendina segue l'intestazione");
  sez.querySelector("[data-acc-reg-ord='chi']").click();
  ok(/anna\.rossi/.test(prima()), "clic su Chi: persona A→Z, anna.rossi per prima");
  sez.querySelector("[data-acc-reg-ord='chi']").click();
  ok(/zeno/.test(prima()), "secondo clic su Chi: Z→A, zeno per primo");
  scegli(D.getElementById("acc-reg-ord"), "cosa:1");
  /* «Benchmark» (D-113: era «Prezzo di riferimento») viene prima di «Permessi» */
  ok(/Benchmark/.test(prima()) && /▲/.test(sez.querySelector("[data-acc-reg-ord='cosa']").textContent),
    "dalla tendina: Cosa A→Z, «Benchmark» per primo, e l'intestazione lo segna");
  scegli(D.getElementById("acc-reg-ord"), "quando:-1");
  ok(/MOZZARELLA/.test(prima()), "di nuovo dal piu' recente");

  /* ---- D-153/D-157 · filtri e intestazione fermi in alto, scorre la pagina ---- */
  const lista = () => sez.querySelector("#acc-reg-corpo .acc-lista");
  ok(!!lista() && lista().hasAttribute("data-scroll-proprio") && lista().querySelector("thead th.acc-th"),
    "la lista ha l'intestazione dentro, e views1.js la riconosce e non la sposta (la ferma il CSS)");
  ok(!!sez.querySelector(".acc-reg-fisso #acc-reg-q") && !!sez.querySelector(".acc-reg-fisso #acc-reg-tipo") && !lista().contains(D.getElementById("acc-reg-q")),
    "ricerca, tipo, persona, ordine e Aggiorna stanno in una fascia ferma (acc-reg-fisso) FUORI dalla tabella");
  const css = fs.readFileSync(path.join(ROOT, "src", "cruscotto.html"), "utf8");
  ok(/\.acc-reg-fisso\{position:sticky;top:var\(--mdz-barra/.test(css), "i filtri sono sticky sotto la barra del periodo");
  ok(/acc-lista table\.rsp thead th\{position:sticky;top:calc\(var\(--mdz-barra,0px\) \+ var\(--acc-fh/.test(css),
    "l'intestazione e' sticky subito sotto i filtri (barra + altezza dei filtri)");
  ok(/acc-lista\{overflow:visible/.test(css) && !/acc-lista\{[^}]*max-height/.test(css), "la lista non ha un suo scorrimento interno (lo sticky si agganciava a lei)");
  /* D-183: la misura della barra e' UNA SOLA, per tutte le tabelle (table.rsp thead th); Accessi aggiunge solo dove si aggancia */
  ok(/table\.rsp thead th\{[^}]*font-size:16px[^}]*padding:16px 14px[^}]*font-weight:700/.test(css), "intestazione piu' alta e leggibile (16px, 16px di riempimento), la stessa di tutte le tabelle");
  ok(!/#s-accessi \.acc-lista table\.rsp thead th\{[^}]*font-size/.test(css), "Accessi non ridefinisce la misura: usa quella standard");
  /* nessuna vista riscrive la misura delle colonne con stili propri: e' cosi' che le barre erano diventate diverse fra sezioni */
  const viste = fs.readdirSync(path.join(ROOT, "src")).filter(f => /^views.*\.js$/.test(f));
  const locali = viste.filter(f => /<th[^>]*style=['"][^'"]*font-size/.test(fs.readFileSync(path.join(ROOT, "src", f), "latin1")));
  ok(!locali.length, "nessuna intestazione <th> con font-size proprio nelle viste" + (locali.length ? " — presente in: " + locali.join(", ") : ""));
  ok(/^\d+px$/.test(sez.style.getPropertyValue("--acc-fh")), "l'altezza dei filtri e' misurata per l'intestazione (" + sez.style.getPropertyValue("--acc-fh") + ")");
  const prima50 = righe().length;
  const altra = () => D.getElementById("acc-reg-altre");
  let fondo = 5000;
  altra().getBoundingClientRect = () => ({ top: fondo, bottom: fondo + 30, left: 0, right: 0, width: 0, height: 30 });
  w.dispatchEvent(new w.Event("scroll"));
  ok(righe().length === prima50, "a meta' pagina non si carica niente");
  fondo = 100;
  w.dispatchEvent(new w.Event("scroll"));
  ok(righe().length === prima50 + 50, "arrivati in fondo alla lista le altre 50 righe si caricano da sole (" + righe().length + ")");
  scrivi(D.getElementById("acc-reg-q"), "zeno");
  ok(lista() && !!D.getElementById("acc-reg-q") && D.getElementById("acc-reg-q").value === "zeno", "cercando, i filtri restano e la lista si ridisegna");
  scrivi(D.getElementById("acc-reg-q"), "");

  /* ---- paginazione ---- */
  D.getElementById("acc-reg-altre").click();
  ok(righe().length === 100, "'Mostra altre' aggiunge 50 righe (" + righe().length + ")");
  D.getElementById("acc-reg-altre").click();
  ok(righe().length === 125 && !D.getElementById("acc-reg-altre"), "all'ultima pagina il bottone sparisce");

  /* ---- D-202: ripristinare dal registro ---- */
  const rr = righe();
  ok(rr[0].querySelector("button.acc-rip[data-acc-rip='9001']"), "la riga ripristinabile ha l'icona ↩ accanto al «Quando»");
  ok(!rr[1].querySelector(".acc-rip") && !rr[3].querySelector(".acc-rip"), "le righe senza copie (password, troppo vecchie) non hanno l'icona");
  ok(rr[2].querySelector(".acc-rip") && righe().filter(t => t.querySelector(".acc-rip")).length === 2, "solo le due righe ripristinabili ce l'hanno");
  rispostaConferma = false;
  rr[0].querySelector(".acc-rip").click();
  ok(/Ripristinare questa modifica/.test(chiesto) && /MOZZARELLA FIORDILATTE/.test(chiesto) && /Prezzo: 8,2 → 7,5|Prezzo: 8.2 → 7.5/.test(chiesto),
    "chiede conferma dicendo cosa e' stato modificato e a cosa tornera'");
  ok(posts.length === 0, "se si annulla non parte nessuna richiesta");
  rispostaConferma = true; rip409 = true;
  righe()[0].querySelector(".acc-rip").click();
  await attendi(() => posts.length && /Non ripristinata/.test(sez.textContent));
  ok(posts.length === 1 && posts[0].azione === "ripristina" && posts[0].tx === "9001" && Object.keys(posts[0]).join() === "azione,tx",
    "confermando parte UNA richiesta { azione: ripristina, tx }");
  ok(/Non ripristinata/.test(sez.textContent) && /cambiata ancora/.test(sez.textContent), "se il server rifiuta (409) lo dice a chiare lettere");
  rip409 = false;
  righe()[0].querySelector(".acc-rip").click();
  await attendi(() => posts.length === 2 && /✓ Ripristinata/.test(sez.textContent));
  ok(posts.length === 2 && /✓ Ripristinata/.test(sez.textContent), "se va bene lo dice, e il registro si ricarica");
  ok(chiamate.filter(c => c.startsWith("/api/audit")).length >= 3, "dopo un ripristino il registro viene riletto dal server");

  /* ---- escape ---- */
  RIGHE.unshift({ quando: iso(ora), chi: "x'><img src=x onerror=alert(1)>", fonte: "db", livello: 2, azione: "modifica",
    entita: "prezzi_base", chiave: "k", etichetta: "<b>evil</b>", campi: { nota: { da: "<script>", a: "'\"" } } });
  D.getElementById("acc-reg-agg").click();
  await attendi(() => righe().length && /evil/.test(testo(righe()[0])));
  ok(!sez.querySelector("#acc-reg-corpo img") && !sez.querySelector("#acc-reg-corpo script")
    && [...sez.querySelectorAll("#acc-reg-chi option")].some(o => o.value === "x'><img src=x onerror=alert(1)>"),
    "testo libero nel registro e nelle tendine: escape completo, apici compresi");

  console.log(ko ? "\nREGISTRO KO — " + ko + "/" + n : "\nREGISTRO OK — " + n + " asserzioni");
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
