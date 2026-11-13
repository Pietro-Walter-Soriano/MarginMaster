#!/usr/bin/env node
/* MEDUZA · check_etichetta.js — l'etichetta del preparato: niente da scrivere a penna (09/10), salvo il
 * decongelamento (D-128, 13/10).
 *
 *   node scripts/check_etichetta.js     (nessun dato: schede inventate qui, API finte)
 *
 * Walter, 09/10: «mai nulla deve essere scritto a penna, al massimo modificabile prima della stampa
 * con un clic sull'etichetta incriminata». Sulla vista vera di Tracciabilita', in JSDOM:
 *  - -18: «Decongelato il ____» (dal 16/10, etichetta 50x30; prima «Data decongelamento») esce sempre, con la riga vuota da scrivere a penna (Walter, 13/10:
 *    «deve essere scritta manualmente a penna»); nella barra nessun campo e nessun «Adesso»;
 *  - un clic su una data dell'etichetta la apre in un campo sul posto: Invio salva (e la barra la
 *    segue), Esc annulla;
 *  - senza scadenza la stampa non parte e dice cosa manca; scritta, parte;
 *  - +2: nessun decongelamento.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

const schede = [
  { id: 1, nome: "Brodo di pesce", data_prep: "2026-10-05", lotto_interno: "026-05-10, BRODO", conservazione: "-18", abbattimento: true },
  { id: 2, nome: "Insalata di mare", data_prep: "2026-10-05", lotto_interno: "026-05-10, INS", conservazione: "+2", abbattimento: false },
];
const dom = new JSDOM("<!DOCTYPE html><body><section id='s-tracciabilita' class='on'></section></body>",
  { runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
w.fetch = async url => {
  if (/\/api\/preparazioni\?/.test(url)) return { ok: true, status: 200, json: async () => ({ schede, totale: schede.length, per_pagina: 50 }) };
  const id = +(/id=(\d+)/.exec(url) || [])[1];
  return { ok: true, status: 200, json: async () => ({ scheda: Object.assign({ ingredienti: [], allergeni: [] }, schede.find(s => s.id === id)) }) };
};
w.eval(fs.readFileSync(path.join(ROOT, "src", "views_tracciabilita.js"), "utf8"));
const V = w.VIEWS, D = w.document, sec = D.getElementById("s-tracciabilita");

/* l'etichetta si scrive in una finestra nuova: qui un documento a parte, con le stampe contate */
function apri(id) {
  const fd = new JSDOM("<!DOCTYPE html><body></body>").window;
  const finta = { document: fd.document, closed: false, stampe: 0, focus() {}, print() { this.stampe++; }, close() {} };
  w.open = () => finta;
  V._trStato = { vistaForm: false, schede, totale: schede.length, caricando: false, errore: null, dal: "", al: "", _rngKey: "all" };
  const r = V.tracciabilita(); sec.innerHTML = r.html; if (r.after) r.after();
  sec.querySelector("[data-tr-etichetta='" + id + "']").click();
  return new Promise(f => setTimeout(() => f({ fd, finta }), 200));
}
const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
const tasto = (fd, el, key) => el.dispatchEvent(new fd.KeyboardEvent("keydown", { key, bubbles: true }));

(async () => {
  const { fd, finta } = await apri(1), d = fd.document;
  const dec = d.getElementById("dec");
  const css = [...d.querySelectorAll("style")].map(s => s.textContent).join("");
  const stampa = css.slice(css.lastIndexOf("@media print"));
  ok(dec && txt(dec) === "Decongelato il" && dec.querySelector("i") && /\.dec i\{[^}]*border-bottom/.test(css),
    "-18: sull'etichetta «Decongelato il» con la riga vuota da scrivere a penna");
  ok(!/\.dec/.test(stampa) && !dec.classList.contains("vuota") && !dec.querySelector(".ed"),
    "la riga si stampa sempre, e non è un campo da cliccare");
  ok(!d.getElementById("in-dec") && !d.getElementById("b-dec-ora") && ![...d.querySelectorAll(".barra label, .barra button")].some(l => /decongel|adesso/i.test(txt(l))),
    "nella barra niente campo né «Adesso» per il decongelamento");
  ok(/«Decongelato il» esce con la riga vuota: si scrive a penna/.test(txt(d.querySelector(".nota"))), "la nota lo dice");

  /* clic sull'etichetta */
  const vs = d.getElementById("v-scad"), scad0 = txt(vs);
  vs.dispatchEvent(new fd.MouseEvent("click", { bubbles: true }));
  const es = vs.querySelector("input.ed-inp");
  ok(es && es.type === "date", "clic sulla scadenza: campo data");
  es.value = "2026-12-31"; tasto(fd, es, "Escape");
  ok(txt(vs) === scad0 && d.getElementById("in-scad").value !== "2026-12-31", "Esc annulla (" + scad0 + ")");

  /* senza scadenza non si stampa */
  vs.dispatchEvent(new fd.MouseEvent("click", { bubbles: true }));
  const es2 = vs.querySelector("input.ed-inp"); es2.value = ""; tasto(fd, es2, "Enter");
  ok(/manca: clic per scriverla/.test(txt(vs)), "scadenza tolta: a schermo dice che manca");
  d.getElementById("b-stampa").click();
  ok(finta.stampe === 0 && !d.getElementById("manca").hidden && /Manca la data di scadenza/.test(txt(d.getElementById("manca"))),
    "Stampa non parte e dice cosa manca: «" + txt(d.getElementById("manca")) + "»");
  vs.dispatchEvent(new fd.MouseEvent("click", { bubbles: true }));
  const es3 = vs.querySelector("input.ed-inp"); es3.value = "2026-10-17"; tasto(fd, es3, "Enter");
  ok(d.getElementById("manca").hidden && txt(vs) === "17/10/2026", "scritta la scadenza, l'avviso sparisce");
  d.getElementById("b-stampa").click();
  ok(finta.stampe === 1, "e la stampa parte");

  const { fd: fd2 } = await apri(2), d2 = fd2.document;
  ok(!d2.getElementById("in-dec") && !d2.getElementById("dec") && !/decongel/i.test(txt(d2.getElementById("et"))),
    "+2: nessun campo e nessuna riga di decongelamento");

  /* D-226: stampa diretta sulla NIIMBOT. Qui il modulo e' finto (JSDOM non ha canvas ne' Bluetooth):
     si prova che il pulsante compare solo dove il browser sa fare Bluetooth/USB, che i dati arrivano
     al modulo gia' formattati, e che senza date la stampante non viene toccata. */
  const chiamate = [];
  w.EtichettaNiimbot = {
    supportato: () => true,
    stampa: (win, dati, opz) => { chiamate.push({ dati, opz }); return Promise.resolve({ modello: "B1_PRO", copie: +opz.copie }); },
  };
  const { fd: fd3, finta: finta3 } = await apri(1), d3 = fd3.document;
  ok(d3.getElementById("b-niimbot") && txt(d3.getElementById("b-niimbot")) === "Stampa" && !d3.getElementById("b-stampa")
    && d3.getElementById("in-via").value === "ble",
    "con Bluetooth/USB: un solo pulsante «Stampa», e il collegamento di partenza è il Bluetooth");
  /* 09/11 · PAGINA PER IL TELEFONO (Walter: «da Android e' troppo piccola, il pulsante Stampa si vede solo con lo zoom»). Si pretende che: */
  const h3 = d3.documentElement.outerHTML;
  ok(/<meta name="viewport" content="width=device-width,initial-scale=1/.test(h3),
    "09/11 · la pagina dichiara il viewport: senza, Android la apre larga come un desktop e la rimpicciolisce (era la causa di tutto)");
  const bodyCss = (/body\{(font-family[^}]*)\}/.exec(h3) || [])[1] || "";
  ok(d3.getElementById("azioni").contains(d3.getElementById("b-niimbot")) && /display:flex/.test(bodyCss) && /flex-direction:column/.test(bodyCss)
    && /height:100dvh/.test(bodyCss) && /overflow:hidden/.test(bodyCss) && /\.anteprima\{[^}]*flex:1 1 0/.test(h3),
    "09/11 · UNA SOLA VIDEATA: la pagina e' alta quanto lo schermo e non scorre, l'anteprima prende lo spazio che avanza, il pulsante e' l'ultimo pezzo (mai sotto la piega)");
  ok(/\.primario\{[^}]*width:100%[^}]*min-height:(6\d|[7-9]\d)px[^}]*font-size:(2\d)px/.test(h3),
    "09/11 · il pulsante e' largo quanto lo schermo, alto almeno 60 px e col testo grande (22 px)");
  const campiCss = (/\.barra input,\.barra select\{([^}]*)\}/.exec(h3) || [])[1] || "";
  ok(/min-height:4[6-9]px|min-height:5\dpx/.test(campiCss) && /font-size:1[78]px/.test(campiCss) && !/font-size:11px/.test(h3) && /\.campi\{[^}]*grid-template-columns:1fr 1fr/.test(h3),
    "09/11 · campi alti almeno 46 px e a 17 px (il browser non zooma da solo sui campi), su DUE colonne per stare nella videata; niente piu' etichette da 11 px");
  ok(/@media screen\{\.et\{zoom:1\.7\}\}/.test(h3), "09/11 · l'anteprima parte da uno zoom moderato (1,7), non dal massimo");
  /* lo zoom finale lo sceglie adatta() nel browser: il piu' grande che ci sta in larghezza E in altezza, tra 1 e 2,4. jsdom non fa il layout, quindi si prova il
     codice sorgente (le due misure e i due limiti) e il risultato su schermi veri e' in DECISIONS D-229. */
  const sorg = fs.readFileSync(path.join(ROOT, "src", "views_tracciabilita.js"), "utf8").split("\r\n").join("\n");
  const adatta = (/function adatta\(\) \{([\s\S]*?)\n  \}\n/.exec(sorg) || [])[1] || "";
  ok(/libL \/ l0/.test(adatta) && /libA \/ h0/.test(adatta) && /Math\.max\(1, Math\.min\(2\.4,/.test(adatta) && /innerHeight/.test(adatta) && /visualViewport/.test(adatta),
    "09/11 · adatta(): lo zoom e' il minimo tra larghezza e altezza libere (tra 1 e 2,4) e l'altezza e' quella dello schermo VISIBILE, non 100vh");
  ok(d3.getElementById("in-meno") && d3.getElementById("in-piu") && d3.getElementById("in-copie").getAttribute("inputmode") === "numeric",
    "09/11 · le copie hanno − e + da toccare e la tastiera numerica");
  d3.getElementById("in-piu").click(); d3.getElementById("in-piu").click(); d3.getElementById("in-meno").click();
  ok(d3.getElementById("in-copie").value === "2", "09/11 · − e + cambiano le copie (1 → 3 → 2, mai sotto 1)");
  for (let i = 0; i < 5; i++) d3.getElementById("in-meno").click();
  ok(d3.getElementById("in-copie").value === "1", "09/11 · …e non scendono sotto 1");
  d3.getElementById("in-copie").value = "1";
  ok(!!d3.querySelector(".top #b-chiudi") && !d3.getElementById("b-chiudi2") && d3.querySelector(".top .tit span").textContent === "Brodo di pesce",
    "09/11 · in alto il nome del preparato e «Chiudi» (un solo «Chiudi»: la barra in fondo e' piu' bassa, per far stare tutto in una videata)");
  const ordine = [".top", ".anteprima", ".barra", ".azioni"].map(q => d3.documentElement.outerHTML.indexOf(q.slice(1) === "top" ? "class=\"top\"" : "class=\"" + q.slice(1)));
  ok(ordine.every((x, i) => x > 0 && (i === 0 || x > ordine[i - 1])), "09/11 · l'ordine dall'alto: titolo, anteprima, campi, azioni");
  const stampaCss = h3.slice(h3.lastIndexOf("@media print"));
  ok(/\.top,\.barra,\.azioni[^{]*\{display:none!important\}/.test(stampaCss), "09/11 · in stampa di sistema spariscono titolo, campi e barra: resta la sola etichetta");
  const vs3 = d3.getElementById("v-scad");
  vs3.dispatchEvent(new fd3.MouseEvent("click", { bubbles: true }));
  const e3 = vs3.querySelector("input.ed-inp"); e3.value = ""; tasto(fd3, e3, "Enter");
  d3.getElementById("b-niimbot").click();
  ok(chiamate.length === 0 && /Manca la data di scadenza/.test(txt(d3.getElementById("manca"))), "senza scadenza la NIIMBOT non parte");
  vs3.dispatchEvent(new fd3.MouseEvent("click", { bubbles: true }));
  const e3b = vs3.querySelector("input.ed-inp"); e3b.value = "2026-10-17"; tasto(fd3, e3b, "Enter");
  d3.getElementById("in-copie").value = "3"; d3.getElementById("in-via").value = "ble";
  d3.getElementById("b-niimbot").click();
  await new Promise(f => setTimeout(f, 50));
  const c0 = chiamate[0];
  ok(c0 && c0.dati.nome === "Brodo di pesce" && c0.dati.scad === "17/10/2026" && c0.dati.abb === "05/10/2026" && c0.dati.dec === true
    && /-18/.test(c0.dati.cons) && c0.opz.via === "ble" && +c0.opz.copie === 3,
    "i dati arrivano al modulo già formattati (date gg/mm/aaaa, -18 con decongelamento, 3 copie, Bluetooth)");
  ok(/Stampata su B1_PRO \(3 copie\)/.test(txt(d3.getElementById("st-niimbot"))) && !d3.getElementById("b-niimbot").disabled,
    "esito mostrato e pulsante di nuovo attivo: «" + txt(d3.getElementById("st-niimbot")) + "»");
  w.EtichettaNiimbot.stampa = () => Promise.reject(new Error("Network Error"));
  d3.getElementById("b-niimbot").click();
  await new Promise(f => setTimeout(f, 50));
  ok(/Stampa non riuscita: Network Error/.test(txt(d3.getElementById("st-niimbot"))), "errore detto in chiaro");
  w.EtichettaNiimbot.stampa = () => Promise.reject(new Error("Bluetooth Device is no longer in range."));
  d3.getElementById("b-niimbot").click();
  await new Promise(f => setTimeout(f, 50));
  ok(/La stampante non si vede.*altro dispositivo/.test(txt(d3.getElementById("st-niimbot"))) && !d3.getElementById("b-niimbot").disabled,
    "«no longer in range»: messaggio in italiano che dice di scollegare l'altro dispositivo");
  w.EtichettaNiimbot.stampa = () => Promise.reject(Object.assign(new Error("Stampante non raggiunta: tocca ancora Stampa per sceglierla"), { serveTocco: true }));
  d3.getElementById("b-niimbot").click();
  await new Promise(f => setTimeout(f, 50));
  ok(/Tocca ancora «Stampa»/.test(txt(d3.getElementById("st-niimbot"))) && !/non riuscita/.test(txt(d3.getElementById("st-niimbot"))),
    "tocco scaduto: non è un errore, dice di toccare ancora Stampa");
  /* Bluetooth spento: avviso «Attivare Bluetooth», nessun «Stampa non riuscita» */
  const avvisi = []; finta3.alert = m => avvisi.push(m);
  w.EtichettaNiimbot.stampa = () => Promise.reject(Object.assign(new Error("Attivare Bluetooth"), { bluetoothSpento: true }));
  d3.getElementById("b-niimbot").click();
  await new Promise(f => setTimeout(f, 50));
  ok(avvisi.length === 1 && avvisi[0] === "Attivare Bluetooth" && txt(d3.getElementById("st-niimbot")) === "Attivare Bluetooth" && !d3.getElementById("b-niimbot").disabled,
    "Bluetooth spento: avviso «Attivare Bluetooth» e pulsante di nuovo attivo");
  w.EtichettaNiimbot.supportato = () => false;
  const allarmi = []; w.alert = m => allarmi.push(m);
  const { fd: fd4 } = await apri(2);
  ok(!fd4.document.getElementById("b-niimbot") && !fd4.document.getElementById("b-stampa")
    && /non può stampare sull'etichettatrice.*Chrome o Edge/.test(txt(fd4.document.getElementById("senza-bt"))),
    "browser senza Bluetooth/USB (Safari, iPhone, iPad): nessun pulsante, un messaggio che dice di usare Chrome o Edge");
  ok(allarmi.length === 0 && !/Errore con l'etichetta|Carico/.test(txt(fd4.document.body)),
    "e la pagina si scrive fino in fondo, senza errori (era un .focus() su un pulsante che non c'è): «" + txt(fd4.document.body).slice(0, 60) + "»");

  /* iPhone (Safari, Bluefy): window.open non da' una finestra utilizzabile -> riquadro dentro la pagina */
  Object.defineProperty(w.navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", configurable: true });
  let aperture = 0; w.open = () => { aperture++; return null; };
  V._trStato = { vistaForm: false, schede, totale: schede.length, caricando: false, errore: null, dal: "", al: "", _rngKey: "all" };
  const rA = V.tracciabilita(); sec.innerHTML = rA.html; if (rA.after) rA.after();
  sec.querySelector("[data-tr-etichetta='1']").click();
  await new Promise(f => setTimeout(f, 300));
  const vel = D.getElementById("tr-vel-etichetta"), fr = vel && vel.querySelector("iframe");
  const dI = fr && fr.contentDocument;
  ok(aperture === 0 && vel && dI && /Brodo di pesce/i.test(txt(dI.getElementById("et"))),
    "iPhone: nessun window.open, l'etichetta si apre in un riquadro nella stessa pagina");
  ok(dI && !/Carico|Errore con l'etichetta/.test(txt(dI.body)) && dI.getElementById("senza-bt"), "iPhone: la pagina si scrive fino in fondo (messaggio «Chrome o Edge» se non c'è il Bluetooth)");
  dI.getElementById("b-chiudi").click();
  ok(!D.getElementById("tr-vel-etichetta"), "Chiudi toglie il riquadro e si torna alla pagina");

  /* D-226: il MODULO VERO (non finto) con una stampante e un Bluetooth finti. Ha già preso un guasto che nessun
     test vedeva: sul percorso iPhone collega() restituiva il risultato della connessione e non il client, e la
     stampa moriva con «modello non riconosciuto (id undefined)». Qui si prova che ogni percorso arrivi a stampare. */
  async function provaModulo(titolo, { ua, secondoTocco, ricordate, funzionano, atteso, modello, larghezzaMax }) {
    const w2 = new JSDOM("<!DOCTYPE html><body></body>", { runScripts: "outside-only", pretendToBeVisual: true }).window;
    w2.eval(fs.readFileSync(path.join(ROOT, "src", "etichetta_niimbot.js"), "utf8"));
    if (ua) Object.defineProperty(w2.navigator, "userAgent", { value: ua, configurable: true });
    const registro = [], misure = [];
    const compito = { calls: [], printInit() { this.calls.push("init"); return Promise.resolve(); },
      printPage(img, q) { this.calls.push("page " + q); return Promise.resolve(); },
      waitForPageFinished() { this.calls.push("pgfin"); return Promise.resolve(); },
      waitForFinished() { this.calls.push("fin"); return Promise.resolve(); },
      printEnd() { this.calls.push("end"); return Promise.resolve(); } };
    w2.niimbluelib = {
      PageColorType: { SingleColor: 0 },
      ImageEncoder: { encodeCanvas: cv => { misure.push(cv.width + "x" + cv.height); return { cols: cv.width, rows: cv.height }; } },
      instantiateClient: () => {
        const cl = { on() {}, getServiceUuidFilter: () => [], ok: false,
          connect: async (o) => {
            const nome = o && o.authorizedDevice && o.authorizedDevice.name;
            registro.push("connect " + nome);
            if (funzionano && nome && !funzionano.includes(nome)) throw new Error("fuori portata");
            cl.ok = true; return { deviceName: nome || "B1", result: 3 };
          },
          disconnect: async () => { cl.ok = false; registro.push("disconnect"); },
          isConnected: () => cl.ok,
          getModelMetadata: () => cl.ok ? Object.assign({ model: "B1_PRO", dpi: 300, printheadPixels: 567, densityMin: 1, densityMax: 5, densityDefault: 3, printDirection: "top" }, modello) : undefined,
          getPrintTaskType: () => cl.ok ? "D110M_V4" : undefined,
          getPrinterInfo: () => ({}), protocol: { newPrintTask: () => compito } };
        return cl;
      },
    };
    /* Bluefy: getDevices() non risponde mai */
    Object.defineProperty(w2.navigator, "bluetooth", { configurable: true, value: {
      getAvailability: async () => true,
      getDevices: ricordate ? async () => ricordate.map(n => ({ name: n, watchAdvertisements: async () => {}, addEventListener() {}, removeEventListener() {} })) : () => new Promise(() => {}),
      requestDevice: async () => ({ name: "B1 Pro-I312030341" }) } });
    const ctx = { font: "10px Arial", measureText(t) { const px = +(/(\d+)px/.exec(this.font) || [0, 10])[1]; return { width: String(t).length * px * 0.5 }; },
      fillText() {}, fillRect() {}, putImageData() {}, scale() {}, getImageData: (x, y, W, H) => ({ data: new Uint8ClampedArray(W * H * 4).fill(255) }) };
    const creaOrig = w2.document.createElement.bind(w2.document);
    w2.document.createElement = tag => tag === "canvas" ? { width: 0, height: 0, getContext: () => ctx } : creaOrig(tag);
    if (secondoTocco) w2._nbScegli = true;
    const dati = { nome: "Brodo di pesce", lotto: "026-05-10, BRODO", prep: "05/10/2026", abb: "05/10/2026", scad: "17/10/2026",
      allergeni: ["Pesce", "Sedano"], cons: "Conservare a -18°C. Decongelato: +2°C, max 24 ore", dec: true };
    let esito;
    try { esito = await w2.EtichettaNiimbot.stampa(w2, dati, { via: "ble", copie: 1, base: "http://x", stato() {} }); }
    catch (e) { esito = { errore: e.message }; }
    if (larghezzaMax) { const [cw, ch] = (misure[0] || "0x0").split("x").map(Number); ok(cw > 0 && cw <= larghezzaMax && cw % 8 === 0 && ch > 0, titolo + " → il disegno sta nella testina (" + misure[0] + ", testina " + larghezzaMax + ")"); }
    ok(esito && esito.modello === (modello && modello.model || "B1_PRO") && compito.calls.join(",") === "init,page 1,pgfin,fin,end" && registro[registro.length - 1] === "disconnect"
      && (!atteso || esito.nome === atteso),
      titolo + " → stampa e poi molla la stampante: " + JSON.stringify(esito) + " " + compito.calls.join(",") + (atteso ? " [" + registro.filter(r => /^connect/.test(r)).join(" > ") + "]" : ""));
  }
  await provaModulo("modulo vero, iPhone (scelta subito)", { ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" });
  await provaModulo("modulo vero, iPhone, secondo tocco", { ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", secondoTocco: true });
  await provaModulo("modulo vero, PC/Android (getDevices muto, poi scelta)", {});

  /* D-227: più stampanti. Ricordate dal browser: la A (la storica) e la B; la A non è raggiungibile -> si passa alla B. */
  await provaModulo("due stampanti, la prima fuori portata → usa la seconda", { ricordate: ["B1 Pro-I312030341", "B21-X999"], funzionano: ["B21-X999"], atteso: "B21-X999" });
  await provaModulo("due stampanti, funziona la prima → usa quella", { ricordate: ["B1 Pro-I312030341", "B21-X999"], funzionano: ["B1 Pro-I312030341", "B21-X999"], atteso: "B1 Pro-I312030341" });
  await provaModulo("una sola stampante ricordata e raggiungibile", { ricordate: ["B1 Pro-I312030341"], funzionano: ["B1 Pro-I312030341"], atteso: "B1 Pro-I312030341" });
  await provaModulo("altri dispositivi Bluetooth ricordati (cuffie) vengono ignorati", { ricordate: ["WH-CH520", "HUAWEI FreeBuds SE 3", "B21-X999"], funzionano: ["B21-X999"], atteso: "B21-X999" });

  /* D-227: una stampante a 203 dpi con testina da 384 px (B1/B21): il disegno non deve uscire dalla testina */
  await provaModulo("stampante 203 dpi, testina 384 px", { ricordate: ["B21-X999"], funzionano: ["B21-X999"], atteso: "B21-X999", modello: { model: "B21", dpi: 203, printheadPixels: 384 }, larghezzaMax: 384 });
  await provaModulo("B1 Pro 300 dpi, testina 567 px", { ricordate: ["B1 Pro-I312030341"], funzionano: ["B1 Pro-I312030341"], atteso: "B1 Pro-I312030341", larghezzaMax: 567 });

  console.log((ko ? "FALLITO" : "OK") + " — " + (n - ko) + "/" + n);
  process.exit(ko ? 1 : 0);
})();
