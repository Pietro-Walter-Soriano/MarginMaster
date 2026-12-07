/* node scripts/check_ordini_budget_ui.js   (serve dist/meduza-cruscotto.html: python scripts/seed.py)
 * D-313/D-319: budget in evidenza e invio consentito anche a chi usa solo alcuni centri. jsdom, nessun database. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");

const errori = [];
const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(e.message));
const html = fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8");
const pausa = ms => new Promise(r => setTimeout(r, ms));

async function prova({ livello, limitato, esaurito, sforo }) {
  const budget = { mese: "2026-12", righe: [[1, "2026-12", 100]], voci: [], prodotti: [],
    centri: [{ reparto: 1, nome: "Cucina", budget: 100, ordinato: esaurito ? 100 : 60, senza_prezzo: 0, in_lista: sforo ? 5 : 0, lista_senza_prezzo: 0 }],
    anteprima: [{ fornitore: "Pescheria", ids: [11], valore: 30, senza_prezzo: 0,
      sforo: sforo ? [{ reparto: 1, nome: "Cucina", prodotto: null, um: "EUR", budget: 100, gia: 100, nuovo: 5, totale: 105, oltre: 5 }] : [],
      effetto: [{ reparto: 1, nome: "Cucina", budget: 100, dopo: sforo ? 105 : esaurito ? 100 : 90, resta: sforo ? -5 : esaurito ? 0 : 10, senza_prezzo: 0 }] }] };
  const stato = { schema_ok: true, oggi: "2026-12-07", locale: "Meduza", contatti: [["Pescheria", "393331234567", "", ""]], centri_ordine: limitato ? [1] : null, scarico: limitato,
    lista: [{ id: 11, reparto: 1, descrizione: "Orata", fornitore: "Pescheria", unita: "kg", quantita: 3, nota: "", preparata: true }], ordini: [], recenti: [], budget };
  const permessi = { ordini_crea: true, ordini_consegna: false, reparti: false, contabili: true, accessi: livello === 1 };
  const richieste = [];
  let aperto;
  if (limitato) stato.lista.push(
    { id: 12, reparto: 1, descrizione: "Pane", fornitore: "Forno", unita: "kg", quantita: 1, nota: "", preparata: true },
    { id: 13, reparto: 1, descrizione: "Latte", fornitore: "Caseificio", unita: "lt", quantita: 1, nota: "", preparata: true });
  const dom = new JSDOM(html.replace("<script>", "<script>window.MEDUZA_SESSIONE=" + JSON.stringify({ utente: "t", nome: "T", livello, locale: "meduza", permessi, nascoste: [], locali: [] }) + ";</script><script>"), {
    url: "https://m.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const noop = () => {};
      w.scrollTo = w.scrollBy = w.Element.prototype.scrollIntoView = noop;
      w.requestAnimationFrame = cb => w.setTimeout(() => cb(16), 16);
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({ measureText: () => ({ width: 10 }) }, { get: (t, k) => k in t ? t[k] : noop });
      w.open = (link) => { aperto = link; };
      w.fetch = async (url, opt) => {
        const u = String(url).split("?")[0];
        const resp = j => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => j, text: async () => "" });
        if (u === "/api/ordini") {
          let ordine_id;
          if (opt?.method === "POST") {
            const c = JSON.parse(opt.body); richieste.push(c);
            if (c.azione === "ordine-crea") {
              ordine_id = 101 + stato.ordini.length;
              const righe = stato.lista.filter(r => r.fornitore === c.fornitore);
              stato.lista = stato.lista.filter(r => r.fornitore !== c.fornitore);
              stato.ordini.push({ id: ordine_id, numero: ordine_id, anno: 2026, fornitore: c.fornitore, stato: "aperto", creato: stato.oggi, righe, consegne: [] });
            } else if (c.azione === "ordine-testo") stato.ordini.find(o => o.id === c.id).testo = c.testo;
            else if (c.azione === "ordine-inviato") stato.ordini.find(o => o.id === c.id).inviato_il = stato.oggi;
          }
          return resp({ ...stato, ordine_id });
        }
        if (u === "/api/reparti") return resp({ schema_ok: true, reparti: [{ id: 1, nome: "Cucina", attivo: true, colore: 0, emoji: "" }, { id: 2, nome: "Bar non ordinabile", attivo: true, colore: 0, emoji: "" }] });
        return resp({});
      };
    } });
  const w = dom.window, d = w.document;
  for (let i = 0; i < 100 && !w.MEDUZA_NAV; i++) await pausa(30);
  assert.ok(w.MEDUZA_NAV, "app non partita: " + errori.join(" | "));
  w.MEDUZA_NAV("ordini");
  for (let i = 0; i < 100 && !d.querySelector("#or-root .or-fb"); i++) await pausa(30);
  const radice = d.getElementById("or-root");
  assert.ok(radice, "pagina Ordini non disegnata");
  d.querySelector("details.or-prep")?.setAttribute("open", "");
  const testo = radice.textContent;
  const tuttiConferma = [...radice.querySelectorAll("[data-or-a='conferma']")];
  const risultato = { testo, fascia: radice.querySelector(".or-fb"), conferma: radice.querySelector("details.or-prep [data-or-a='conferma']"), chip: radice.querySelector(".or-chipb[data-or-a='conferma']"), nConferma: tuttiConferma.length, tutti: radice.querySelector("[data-or-a='invia-tutti-ordini']"), al: radice.querySelector(".or-fb-al"), eff: radice.querySelector(".or-eff") };
  const copia = { ...risultato, fasciaTesto: risultato.fascia ? risultato.fascia.textContent : "", effTesto: risultato.eff ? risultato.eff.textContent : "", alTesto: risultato.al ? risultato.al.textContent : "",
    chipDis: risultato.chip ? risultato.chip.disabled : null, chipTesto: risultato.chip ? risultato.chip.textContent : "",
    confermaDis: risultato.conferma ? risultato.conferma.disabled : null, confermaTesto: risultato.conferma ? risultato.conferma.textContent : "" };
  if (limitato && !sforo) {
    assert.doesNotMatch(testo, /Bar non ordinabile/);
    assert.equal(risultato.tutti?.disabled, false);
    risultato.chip.click();
    for (let i = 0; i < 30 && !aperto; i++) await pausa(20);
    assert.match(decodeURIComponent(aperto || ""), /Orata/);
    assert.deepEqual(richieste.map(c => c.azione), ["ordine-crea", "ordine-testo", "ordine-inviato"]);
    assert.deepEqual(richieste.slice(1).map(c => c.id), [101, 101]);
    assert.match(richieste[1].testo, /Orata/);
    assert.doesNotMatch(richieste[1].testo, /Pane/);
    radice.querySelector("[data-or-a='invia-tutti-ordini']").click();
    for (let i = 0; i < 30 && richieste.length < 9; i++) await pausa(20);
    assert.deepEqual(richieste.filter(c => c.azione === "ordine-crea").map(c => c.fornitore).sort(), ["Caseificio", "Forno", "Pescheria"]);
    assert.deepEqual(richieste.filter(c => c.azione === "ordine-inviato").map(c => c.id), [101, 102, 103]);
  }
  w.close();
  return copia;
}

(async () => {
  /* 1. budget con margine: «dopo l'ordine restano 10 €», nessun allarme */
  let r = await prova({ livello: 2, limitato: false, esaurito: false, sforo: false });
  assert.match(r.effTesto, /dopo l.ordine restano\s*10\s*€/, "dice quanto resta dopo l'ordine: " + r.effTesto);
  assert.ok(!r.al, "nessun avviso «esaurito» se c'e' margine");
  assert.equal(r.confermaDis, false, "il LV2 puo' inviare se non sfora"); assert.equal(r.chipDis, false);
  /* 2. il budget FINISCE con questo ordine */
  r = await prova({ livello: 2, limitato: false, esaurito: true, sforo: false });
  assert.match(r.effTesto, /finisce/, "dice che il budget finisce con questo ordine: " + r.effTesto);
  assert.match(r.alTesto, /Budget esaurito.*Cucina/, "avviso in cima: " + r.alTesto);
  assert.equal(r.confermaDis, false, "a zero l'ordine non sfora: parte");
  /* 3. sfora: il LV2 non puo' premere (non parte, lo forza il livello 1), e lo legge sul pulsante */
  r = await prova({ livello: 2, limitato: false, esaurito: true, sforo: true });
  assert.match(r.effTesto, /oltre di\s*5\s*€/);
  assert.equal(r.confermaDis, true, "il LV2 non puo' inviare un ordine che sfora");
  assert.equal(r.chipDis, true, "nemmeno dal «Conferma» sulla riga del centro"); assert.match(r.chipTesto, /Non consentito/);
  assert.match(r.confermaTesto, /non parte/);
  assert.match(r.alTesto, /lo forza il livello 1/, r.alTesto);
  /* 4. il livello 1 invece puo' forzare */
  r = await prova({ livello: 1, limitato: false, esaurito: true, sforo: true });
  assert.equal(r.confermaDis, false); assert.match(r.confermaTesto, /oltre il budget/);
  /* 5. accesso limitato ad alcuni centri: conferma e invio multiplo disponibili */
  r = await prova({ livello: 2, limitato: true, esaurito: false, sforo: false });
  assert.equal(r.confermaDis, false);
  assert.equal(r.chipDis, false);
  assert.match(r.confermaTesto, /Conferma/);
  assert.doesNotMatch(r.testo, /accesso è limitato ad alcuni centri/);
  assert.deepEqual(errori, []);
  console.log("ORDINI: BUDGET E PERMESSI IN EVIDENZA — OK");
  process.exit(0);
})().catch(e => { console.error(e.message || e); console.error(errori.slice(0, 3)); process.exit(1); });
