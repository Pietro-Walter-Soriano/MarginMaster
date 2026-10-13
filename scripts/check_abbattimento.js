#!/usr/bin/env node
/* MEDUZA · check_abbattimento.js — la «Scheda di controllo prodotti abbattuti e stoccati» (D-091, D-105, D-106).
 *
 *   node scripts/check_abbattimento.js     (nessun dato: schede inventate qui, server finto in memoria)
 *
 * Walter, 09/10: «mai nulla deve essere scritto a penna, al massimo modificabile prima della stampa
 * con un clic»; poi «ogni volta che modifico qualcosa si deve salvare automaticamente appena esco
 * dalla cella, con un segno V o X; quando l'utente chiude o preme X salvare tutto cio' che non e'
 * andato, avvisare in caso di errori»; «elimina il tasto Aggiorna, deve essere automatico».
 * Sulla vista vera di Tracciabilita', in JSDOM:
 *  - le righe: solo gli abbattuti, cio' che il gestionale sa, i vuoti segnati, nessun orario inventato;
 *  - quanto gia' salvato torna sul foglio (anche le righe aggiunte), sopra a cio' che il gestionale ricava;
 *  - uscire da una cella la salva (una richiesta, la cella sola) con ✓; un valore non cambiato non parte;
 *  - un errore da ✗ col motivo; clic sulla ✗ = nuovo tentativo; la riga aggiunta nasce alla prima cella
 *    e le celle dopo usano il suo numero;
 *  - Chiudi riprova tutto: se va, chiude; se no, dice cosa non si e' salvato e chiede;
 *  - la ✕ della finestra: riprova, chiede conferma al browser, e se fallisce lo dice il gestionale;
 *  - niente «Aggiorna»: cambiando le date il foglio si ricarica da solo;
 *  - la stampa resta bloccata finche' manca un dato; righe aggiunte vuote non si stampano, il ✕ le toglie.
 * D-128 (13/10): accanto al nome solo il lotto (niente materie prime, niente dettaglio delle schede);
 * righe dalla scadenza piu' recente; una spunta per riga sceglie cosa si stampa (e cosa blocca).
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

const schede = [
  { id: 1, nome: "Brodo di pesce", data_prep: "2026-10-05", lotto_interno: "026-05-10, BRODO", conservazione: "-18", abbattimento: true, creato: "a" },
  { id: 2, nome: "Ragù", data_prep: "2026-10-06", lotto_interno: "026-06-10, RAGU", conservazione: "+2", abbattimento: true, creato: "b" },
  { id: 3, nome: "Pane", data_prep: "2026-10-04", lotto_interno: "026-04-10, PANE", conservazione: "amb", abbattimento: false, creato: "c" },
];
/* Il server finto: cio' che e' salvato, le richieste viste, e un interruttore per farlo cadere */
const DBF = { prep: { 1: { pezzi: "8 vaschette" } }, righe: { 50: { tipo: "Crema pasticcera", ident: "Lotto interno 026-03-10, CREMA", pezzi: "3 kg",
  scad: "2026-10-06", abb: "2026-10-03", ini: "10:00", fine: "2026-10-03T11:30" } }, prossima: 51 };
const viste = [];
let giu = false, dettagli = 0;
const risposta = (status, j) => ({ ok: status < 400, status, json: async () => j, text: async () => JSON.stringify(j) });

const dom = new JSDOM("<!DOCTYPE html><body><section id='s-tracciabilita' class='on'></section></body>",
  { runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
const avvisi = [];
w.alert = m => avvisi.push(m);
w.fetch = async (url, o) => {
  o = o || {};
  const m = o.method || "GET";
  if (/\/api\/preparazioni\?/.test(url)) return risposta(200, { schede, totale: schede.length, per_pagina: 50 });
  if (/\/api\/preparazione\?/.test(url)) {
    dettagli++;
    const id = +(/id=(\d+)/.exec(url) || [])[1];
    return risposta(200, { scheda: Object.assign({ ingredienti: [{ descrizione: "Scorfano", lotto_fornitore: "L123" }] }, schede.find(s => s.id === id)) });
  }
  if (/\/api\/abbattimento/.test(url)) {
    viste.push({ m, url, corpo: o.body ? JSON.parse(o.body) : null, keepalive: !!o.keepalive });
    if (giu) return risposta(502, { errore: "salvataggio non riuscito: il dato non è stato scritto" });
    if (m === "GET") {
      const prep = {};
      for (const k in DBF.prep) prep[k] = { campi: DBF.prep[k] };
      return risposta(200, { prep, righe: Object.keys(DBF.righe).map(id => ({ id: +id, campi: DBF.righe[id] })) });
    }
    if (m === "DELETE") { delete DBF.righe[+(/riga=(\d+)/.exec(url) || [])[1]]; return risposta(200, { ok: true }); }
    const c = JSON.parse(o.body);
    let id;
    if (c.prep) { DBF.prep[c.prep] = Object.assign(DBF.prep[c.prep] || {}, { [c.campo]: c.valore }); id = 900 + c.prep; }
    else { id = c.riga || DBF.prossima++; DBF.righe[id] = Object.assign(DBF.righe[id] || {}, { [c.campo]: c.valore }); }
    return risposta(200, { ok: true, riga: id, campo: c.campo, valore: c.valore });
  }
  return risposta(404, { errore: "?" });
};
w.eval(fs.readFileSync(path.join(ROOT, "src", "views_tracciabilita.js"), "utf8"));
const V = w.VIEWS, D = w.document, sec = D.getElementById("s-tracciabilita");
const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
const attendi = ms => new Promise(f => setTimeout(f, ms));

(async () => {
  /* la finestra della scheda: un documento a parte, con stampe, chiusura, conferme e beforeunload */
  let fd, ascolta, finta, d, conferma = false;
  async function apri() {
    fd = new JSDOM("<!DOCTYPE html><body></body>").window;
    ascolta = {};
    finta = { document: fd.document, closed: false, stampe: 0, conferme: [], focus() {}, print() { this.stampe++; },
      close() { this.closed = true; }, alert(m) { avvisi.push("finestra: " + m); },
      confirm(m) { this.conferme.push(m); return conferma; },
      addEventListener(t, f) { (ascolta[t] = ascolta[t] || []).push(f); } };
    w.open = () => finta;
    V._trStato = { vistaForm: false, schede, totale: schede.length, caricando: false, errore: null, dal: "", al: "", _rngKey: "all" };
    const r = V.tracciabilita(); sec.innerHTML = r.html; if (r.after) r.after();
    D.getElementById("tr-abbatt").click();
    await attendi(200);
    d = fd.document;
  }
  await apri();
  const righe = () => [...d.querySelectorAll(".reg tbody tr")];
  /* la colonna 0 e' la spunta (solo a schermo): j conta le colonne del modulo */
  const cella = (i, j) => righe()[i] && righe()[i].children[j + 1];
  const spunta = i => righe()[i] && righe()[i].querySelector("input[data-sel]");
  const spuntaTutte = () => d.querySelector("input[data-sel='tutte']");
  const valore = (i, j) => { const c = cella(i, j) && cella(i, j).cloneNode(true); if (!c) return "";
    c.querySelectorAll(".mk,.del").forEach(x => x.remove()); return txt(c); };
  const segno = (i, j) => { const m = cella(i, j) && cella(i, j).querySelector(".mk"); return m ? m.textContent : ""; };
  const tasto = (el, key) => el.dispatchEvent(new fd.KeyboardEvent("keydown", { key, bubbles: true }));
  const clic = el => el.dispatchEvent(new fd.MouseEvent("click", { bubbles: true }));
  const scrivi = (i, j, val, come) => {
    clic(cella(i, j));
    const inp = cella(i, j).querySelector(".ed-inp");
    if (!inp) return null;
    const tipo = inp.type || inp.tagName.toLowerCase();
    inp.value = val;
    if (come === "esci") inp.dispatchEvent(new fd.FocusEvent("blur")); else tasto(inp, "Enter");
    return tipo;
  };
  const post = () => viste.filter(v => v.m === "POST");
  const stato = () => txt(d.getElementById("ab-stato"));

  /* --- il foglio --- */
  ok(!d.getElementById("ab-agg") && !/Aggiorna/.test(txt(d.querySelector(".barra"))), "niente tasto «Aggiorna»");
  ok(righe().length === 3 && valore(0, 0) === "Ragù" && valore(1, 0) === "Brodo di pesce" && valore(2, 0) === "Crema pasticcera",
    "solo i preparati abbattuti, dalla scadenza più recente (09/10, 08/10, 06/10), più la riga aggiunta già salvata; nessuna riga in bianco");
  ok(valore(1, 1) === "Lotto 026-05-10, BRODO" && valore(0, 1) === "Lotto 026-06-10, RAGU" && dettagli === 0,
    "identificazione: solo il lotto del preparato, niente materie prime (e nessun dettaglio chiesto al server)");
  ok(valore(0, 3) === "06/10/2026" && valore(0, 4) === "09/10/2026", "prima la data di abbattimento (= preparazione), alla sua destra la scadenza +3 (D-130)");
  const th = [...d.querySelectorAll(".reg thead th")].map(t => t.textContent);
  ok(th.indexOf("Data abbattimento") >= 0 && th.indexOf("Data abbattimento") + 1 === th.indexOf("Data scadenza del prodotto abbattuto"),
    "anche le intestazioni: «Data abbattimento», poi «Data scadenza del prodotto abbattuto»");
  ok(righe().every(tr => spunta(righe().indexOf(tr)).checked) && spuntaTutte() && spuntaTutte().checked,
    "ogni riga ha la sua spunta, accesa; in testa la spunta di tutte");
  ok(valore(0, 7) === "—" && cella(0, 7).classList.contains("na") && !cella(0, 7).classList.contains("ed"), "+2: FASE 2 barrata e ferma");
  ok(valore(1, 7) === "05/10/2026" && valore(1, 8) === "17/10/2026", "-18: surgelamento e scadenza del surgelato +12");
  ok([2, 5, 6].every(j => cella(0, j).classList.contains("manca") && !valore(0, j)), "Ragù: pezzi, ora di inizio, data e ora di fine vuoti e segnati, nessun orario inventato");
  ok(valore(1, 2) === "8 vaschette" && !segno(1, 2), "quanto già salvato torna sul foglio (Brodo: «8 vaschette»), senza segno");
  ok(valore(2, 3) === "03/10/2026" && valore(2, 5) === "10:00", "la riga aggiunta salvata torna con le sue celle");

  /* --- salvataggio di una cella --- */
  const n0 = post().length;
  ok(scrivi(0, 2, "12 porzioni", "esci") === "text", "clic sulla cella: campo testo");
  await attendi(30);
  const p1 = post()[n0];
  ok(post().length === n0 + 1 && p1.corpo.prep === 2 && p1.corpo.campo === "pezzi" && p1.corpo.valore === "12 porzioni",
    "uscendo dalla cella parte UNA richiesta: preparato 2, pezzi = «12 porzioni»");
  ok(segno(0, 2) === "✓" && valore(0, 2) === "12 porzioni" && DBF.prep[2].pezzi === "12 porzioni", "salvata: ✓ accanto al valore");
  scrivi(0, 2, "12 porzioni");
  await attendi(30);
  ok(post().length === n0 + 1, "lo stesso valore riscritto non parte di nuovo");
  ok(scrivi(0, 5, "14:30") === "time" && scrivi(0, 6, "2026-10-04T16:00") === "datetime-local", "ora: campo ora; fine: campo data e ora");
  await attendi(30);
  ok(segno(0, 5) === "✓" && segno(0, 6) === "✓" && valore(0, 6) === "04/10/2026 ore 16:00", "anche ora inizio e fine: ✓");

  /* --- errore, ✗, nuovo tentativo --- */
  giu = true;
  scrivi(1, 5, "15:00");
  await attendi(30);
  const x = cella(1, 5).querySelector(".mk.ko");
  ok(x && x.textContent === "✗" && /salvataggio non riuscito/.test(x.title) && valore(1, 5) === "15:00",
    "server giù: ✗ col motivo, e il valore scritto resta a schermo");
  ok(/1 ✗ non salvata/.test(stato()), "lo stato conta le non salvate: «" + stato() + "»");
  giu = false;
  clic(x);
  await attendi(30);
  ok(segno(1, 5) === "✓" && DBF.prep[1].ini === "15:00", "clic sulla ✗: riprova, ✓");

  /* --- righe aggiunte --- */
  d.getElementById("ab-riga").click();
  const ir = righe().length - 1;
  const nP = post().length;
  scrivi(ir, 0, "Panna cotta"); scrivi(ir, 2, "20 coppette");
  await attendi(50);
  const pr = post().slice(nP);
  ok(pr.length === 2 && pr[0].corpo.riga == null && pr[0].corpo.prep == null && pr[1].corpo.riga === 51,
    "riga aggiunta: nasce alla prima cella (senza numero), la seconda usa il suo numero (51)");
  ok(segno(ir, 0) === "✓" && segno(ir, 2) === "✓" && DBF.righe[51].pezzi === "20 coppette", "e tutte e due hanno la ✓");
  clic(righe()[ir].querySelector("[data-del]"));
  ok(finta.conferme.length === 1, "togliere una riga piena chiede conferma");
  conferma = true;
  clic(righe()[ir].querySelector("[data-del]"));
  await attendi(30);
  ok(!DBF.righe[51] && viste.some(v => v.m === "DELETE" && /riga=51/.test(v.url)) && righe().length === 3, "confermato: tolta anche dal database");

  /* --- periodo che si ricarica da solo --- */
  const nG = viste.filter(v => v.m === "GET").length;
  const inDal = d.getElementById("ab-dal");
  inDal.value = "2026-09-01"; inDal.dispatchEvent(new fd.Event("change"));
  await attendi(150);
  const g = viste.filter(v => v.m === "GET");
  ok(g.length === nG + 1 && /dal=2026-09-01/.test(g[g.length - 1].url), "cambiando «Dal» il foglio si ricarica da solo");
  ok(valore(0, 2) === "12 porzioni" && segno(0, 2) === "✓", "e quanto scritto resta, col suo segno");

  /* --- stampa --- */
  d.getElementById("ab-stampa").click();
  ok(finta.stampe === 0 && /Mancano/.test(stato()) && cella(1, 6).classList.contains("segna"), "con un dato mancante la stampa non parte");
  /* --- le spunte (D-128) --- */
  spunta(1).click();
  ok(righe()[1].classList.contains("fuori") && !cella(1, 6).classList.contains("segna") && !spuntaTutte().checked
    && /1 senza spunta, non si stampa/.test(stato()), "tolta la spunta al Brodo: riga spenta, il suo vuoto non si segna più: «" + stato() + "»");
  d.getElementById("ab-stampa").click();
  ok(finta.stampe === 1, "il dato che manca in una riga senza spunta non blocca la stampa");
  ok(spuntaTutte().indeterminate, "con alcune righe spuntate, la spunta in testa è a metà");
  spuntaTutte().click();
  ok(righe().every(tr => !tr.classList.contains("fuori")) && spuntaTutte().checked, "a metà, un clic le spunta tutte");
  spuntaTutte().click();
  ok(righe().every(tr => tr.classList.contains("fuori")) && /nessuna riga scelta/.test(stato()), "un altro clic le toglie tutte");
  d.getElementById("ab-stampa").click();
  ok(finta.stampe === 1 && /spunta almeno una riga/.test(stato()), "senza righe spuntate non si stampa, e lo dice");
  spuntaTutte().click();
  ok(righe().every(tr => !tr.classList.contains("fuori")) && spuntaTutte().checked, "e le rimette tutte");
  scrivi(1, 6, "2026-10-05T19:00");
  await attendi(30);
  d.getElementById("ab-riga").click();
  d.getElementById("ab-stampa").click();
  ok(finta.stampe === 2 && righe().length === 3, "completa: si stampa, e la riga aggiunta vuota non c'è");

  /* --- Chiudi con modifiche non salvate --- */
  giu = true;
  scrivi(0, 2, "13 porzioni");
  await attendi(30);
  conferma = false;
  d.getElementById("ab-chiudi").click();
  await attendi(50);
  ok(!finta.closed && /1 modifica non si è salvata/.test(finta.conferme[finta.conferme.length - 1])
    && /Ragù · N° pezzi o peso — salvataggio non riuscito/.test(finta.conferme[finta.conferme.length - 1]),
    "Chiudi col server giù: riprova, poi dice cosa non si è salvato e chiede; «no» = resta aperta");
  giu = false;
  const nC = post().length;
  d.getElementById("ab-chiudi").click();
  await attendi(50);
  ok(post().length === nC + 1 && DBF.prep[2].pezzi === "13 porzioni" && finta.closed, "Chiudi col server di nuovo su: salva la rimasta e chiude");

  /* --- la ✕ della finestra (una scheda aperta di nuovo) --- */
  await apri();
  ok(valore(0, 2) === "13 porzioni" && !segno(0, 2), "riaperta: quanto salvato c'è, senza segni della volta prima");
  giu = true;
  scrivi(1, 2, "9 vaschette");
  await attendi(30);
  const ev = { prevenuto: false, preventDefault() { this.prevenuto = true; }, returnValue: undefined };
  const nB = post().length;
  (ascolta.beforeunload || []).forEach(f => f(ev));
  await attendi(30);
  ok(ev.prevenuto && post().length === nB + 1 && post()[nB].keepalive, "✕ della finestra: riprova (keepalive) e il browser chiede conferma");
  ok(!avvisi.some(a => /NON salvata/.test(a)), "finché la finestra è aperta, l'errore resta sulla ✗ e il gestionale non avvisa");
  finta.closed = true;             // l'utente esce lo stesso: la finestra va via
  (ascolta.pagehide || []).forEach(f => f({}));
  await attendi(500);
  ok(avvisi.some(a => /chiusa con 1 modifica NON salvata/.test(a) && /Brodo di pesce · N° pezzi o peso/.test(a)),
    "fallito a finestra chiusa: lo dice il gestionale, con cosa non si è salvato");
  giu = false;

  const css = [...d.querySelectorAll("style")].map(s => s.textContent).join("");
  const pr2 = css.slice(css.lastIndexOf("@media print"));
  ok(/\.reg \.mk\{display:none\}/.test(pr2) && /\.reg td\.manca::after\{content:none\}/.test(pr2) && /\.del\{display:none\}/.test(pr2),
    "in stampa niente segni dello schermo: né ✓/✗, né «clic per scrivere», né ✕");
  ok(/\.reg \.sel\{display:none\}/.test(pr2) && /\.reg tr\.fuori\{display:none\}/.test(pr2),
    "in stampa né la colonna delle spunte né le righe senza spunta");

  console.log((ko ? "FALLITO" : "OK") + " — " + (n - ko) + "/" + n);
  process.exit(ko ? 1 : 0);
})();
