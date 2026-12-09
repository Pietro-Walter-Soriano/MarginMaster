/* python scripts/seed.py && node scripts/check_foodcost_servizio_persone.js */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");
const SV = require("../src/ordini_servizio.js");
const { distintaDa } = require("../api/_rotte/foodcost.js");
const servizio = require("../api/_rotte/ordini_servizio.js");
const A = require("../api/_lib/auth.js"), DB = require("../api/_lib/db.js"), AUD = require("../api/_lib/audit.js");

const distinta = { id: 7, nome: "Ricetta di prova", sezione: "Menù prova", versione: 1, resa: 10, resa_um: "PORZ", prezzo: 11, iva: 10,
  righe: [{ t: "acq", nome: "Ingrediente prova", desc: "Ingrediente prova", forn: "Fornitore prova", q: 1000, u: "g", um: "KG", p: 10, scarto: 10 }] };
const pasta = { id: 9, nome: "Pasta al sugo da condividere", sezione: "Menù prova", versione: 1, resa: 1, resa_um: "PORZ", prezzo: 33, iva: 10,
  righe: [{ t: "dis", id: 7, nome: "Sugo", q: 1, u: "porz" }, { t: "man", nome: "Pasta", q: 1, u: "pz", um: "PZ", p: 1.9 }] };
const distinte = [distinta, pasta];
const perUnita = [
  { id: 11, nome: "Preparato al kg", sezione: "Menù prova", versione: 1, resa: 2, resa_um: "KG",
    righe: [{ t: "man", nome: "Base a peso", q: 2, u: "kg", um: "KG", p: 8 }] },
  { id: 12, nome: "Preparato al litro", sezione: "Menù prova", versione: 1, resa: 2, resa_um: "LT",
    righe: [{ t: "man", nome: "Base liquida", q: 2, u: "l", um: "LT", p: 6 }] },
  { id: 13, nome: "Piatto con preparati fisici", sezione: "Menù prova", versione: 1, resa: 1, resa_um: "PORZ",
    righe: [{ t: "dis", id: 11, nome: "Preparato al kg", q: 1, u: "kg" }, { t: "dis", id: 12, nome: "Preparato al litro", q: 1, u: "l" }] },
];
let salvataggiFc = 0;
let scrittureFc = [];
let rifiutaSalvataggioFc = false;
const o = { id: 8, titolo: "Festa prova", cliente: "Cliente prova", data: "2026-11-28", stato: "confermata", ospiti: 25, ospiti_contratto: 30, prezzo_persona: 123.45,
  menu: [{ sez: "Primi", distinta: 7, nome: distinta.nome, q: 1, um: "PORZ" }] };
const errori = [];
let generata, lista = [], inviate = [], festa = { ...o }, lettureCentri = 0, salvataggiFesta = 0;
let rifiutaSalvataggioFesta = false;
let provaConsegnaLive = false;
/* Si esegue il vero handler, sostituendo solo sessione e database. I valori salvati nella
   lista Ordini vengono poi letti dalle viste: il mock non inventa la quota a persona. */
async function passaAgliOrdini(corpo, spesaOspiti, economia = true, url = "/api/ordini_servizio") {
  const [config, accesso, pool, transazione, scrivi] = [A.config, A.accesso, DB.pool, DB.transazione, AUD.scrivi];
  const cli = { async query(sql, p) {
    let rows = [];
    if (sql.startsWith("WITH RECURSIVE ricette")) {
      assert.equal(p[0], "meduza");
      const ids = new Set(p[1]);
      for (const id of ids) for (const r of [...distinte, ...perUnita].find(d => d.id === id)?.righe || []) if (r.t === "dis") ids.add(r.id);
      rows = [...distinte, ...perUnita].filter(d => ids.has(d.id));
    }
    else if (sql.startsWith("SELECT count(*)::int AS n FROM ordine_servizio")) rows = [{ n: 0 }];
    else if (sql.includes("FROM ordine_servizio")) rows = [{ ...festa, spesa_ospiti: spesaOspiti }];
    else if (sql.startsWith("INSERT INTO ordine_servizio")) {
      const [, data, titolo, cliente, stato, ospiti_contratto, ospiti, prezzo_persona, menu, nota, , cliente_email, cliente_telefono, cliente_indirizzo, acconto, sala] = p;
      festa = { id: 9, data, titolo, cliente, stato, ospiti_contratto, ospiti, prezzo_persona, menu: JSON.parse(menu), nota,
        cliente_email, cliente_telefono, cliente_indirizzo, acconto, sala: JSON.parse(sala) };
      rows = [{ id: festa.id }];
    }
    else if (sql.startsWith("UPDATE ordine_servizio SET data=")) {
      const [, , data, titolo, cliente, stato, ospiti_contratto, ospiti, prezzo_persona, menu, nota, , cliente_email, cliente_telefono, cliente_indirizzo, acconto, sala, cambiaSpesa] = p;
      festa = { ...festa, data, titolo, cliente, stato, ospiti_contratto, ospiti, prezzo_persona, menu: JSON.parse(menu), nota,
        cliente_email, cliente_telefono, cliente_indirizzo, acconto, sala: JSON.parse(sala), spesa_ospiti: cambiaSpesa ? null : spesaOspiti };
      spesaOspiti = festa.spesa_ospiti;
    }
    else if (sql.startsWith("SELECT id, descrizione, fornitore, unita, quantita, costo,")) rows = lista;
    else if (sql.startsWith("SELECT id, descrizione, unita, quantita, costo,")) rows = lista.filter(r => r.id === p[2]);
    else if (sql.startsWith("UPDATE servizio_spesa SET quantita=")) Object.assign(lista.find(r => r.id === p[2]), { quantita: p[3], costo: p[4], manuale: true });
    else if (sql.startsWith("SELECT pg_advisory_xact_lock")) assert.deepEqual(p, ["meduza"]);
    else if (sql.includes("FROM reparto WHERE")) rows = [{ id: 3, nome: "Feste private", attivo: true, colore: 0 }];
    else if (sql.includes("count(*)::int AS n FROM lista_riga")) rows = [{ n: inviate.length }];
    else if (sql.startsWith("SELECT id, quantita, unita, nota FROM lista_riga")) rows = [];
    else if (sql.startsWith("INSERT INTO lista_riga")) {
      const [, reparto, descrizione, fornitore, unita, quantita, nota] = p;
      inviate.push({ id: inviate.length + 1, reparto, descrizione, fornitore, unita, quantita, nota });
    } else if (sql.startsWith("UPDATE servizio_spesa SET in_ordini_il")) {
      lista.forEach(r => { if (p[1].includes(r.id)) r.in_ordini_il = o.data; });
    } else if (sql.includes("FROM servizio_spesa WHERE tenant_id")) rows = lista;
    else assert.fail("Query inattesa: " + sql);
    return { rows };
  } };
  try {
    A.config = () => ({});
    A.accesso = async () => ({ sess: { locale: "meduza", utente: "test", livello: economia ? 1 : 2, permessi: { servizio: true, servizio_modifica: true, servizio_spesa: true, accessi: economia } } });
    DB.pool = () => cli;
    DB.transazione = async (p, fn) => fn(p);
    AUD.scrivi = async () => {};
    const res = { setHeader() {}, end(data) { this.data = JSON.parse(data); } };
    await servizio({ method: corpo ? "POST" : "GET", url, headers: { "content-type": "application/json" }, body: corpo }, res);
    return { status: res.statusCode, j: res.data };
  } finally {
    [A.config, A.accesso, DB.pool, DB.transazione, AUD.scrivi] = [config, accesso, pool, transazione, scrivi];
  }
}
const vc = new VirtualConsole(); vc.on("jsdomError", e => errori.push(e.message));
const bevanda = "Bevanda prova PAX", fornitoreBevanda = "Fornitore prova bevande";
const html = fs.readFileSync(path.join(__dirname, "../dist/meduza-cruscotto.html"), "utf8")
  .replace(/var DATA = (\{.*\});\s*$/m, (_, json) => {
    const dati = JSON.parse(json);
    dati.acquisti.push({ idSdi: "BEV-PAX", data: dati.meta.periodo.a, fornitore: fornitoreBevanda, totale: 8,
      righe: [{ descrizione: bevanda, prodotto: bevanda, categoria: "Bevande prova", qty: 2, unita: "LT", totale: 8 }] });
    return "var DATA = " + JSON.stringify(dati) + ";\n";
  });
const dom = new JSDOM(html, { url: "https://meduza.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    w.CREATE_DB = [["categoria", "", "Bevande prova", "BEVERAGE"]];
    const noop = () => {};
    w.scrollTo = w.scrollBy = w.Element.prototype.scrollIntoView = noop;
    w.requestAnimationFrame = cb => w.setTimeout(() => cb(w.performance.now()), 16);
    w.cancelAnimationFrame = id => w.clearTimeout(id);
    w.HTMLCanvasElement.prototype.getContext = function () {
      return new Proxy({ canvas: this, measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }) },
        { get: (t, k) => k in t ? t[k] : noop });
    };
    w.fetch = async (url, opt) => {
      const rotta = String(url).split("?")[0], corpo = opt?.body && JSON.parse(opt.body);
      let j = {}, status = 200;
      if (rotta === "/api/foodcost") {
        if (corpo) scrittureFc.push(corpo);
        j = { pronto: true, distinte: distinte.concat(perUnita) };
        if (corpo?.azione === "salva") {
          salvataggiFc++;
          const v = distintaDa(corpo);
          if (rifiutaSalvataggioFc) { status = 409; j = { errore: "Nel frattempo l’ha salvata un’altra persona" }; }
          else if (v.errore) { status = 400; j = v; }
          else {
            const bersaglio = corpo.id ? j.distinte.find(x => x.id === corpo.id) : { id: distinte.some(x => x.id === 10) ? 14 : 10, versione: 0 };
            assert.ok(bersaglio);
            Object.assign(bersaglio, v, { versione: bersaglio.versione + 1 });
            if (!corpo.id) distinte.push(bersaglio);
            j = { ok: true, distinta: bersaglio, scarti_scritti: corpo.scarti || [] };
          }
        }
      }
      else if (rotta === "/api/ordini_servizio") {
        if (corpo?.azione === "spesa-genera" && !provaConsegnaLive) {
          generata = corpo;
          festa.spesa_il = o.data;
          festa.spesa_ospiti = corpo.ospiti;
          lista = SV.validaSpesa(corpo.righe).righe.map((r, i) => ({ ...r, id: i + 1 }));
        }
        if (corpo?.azione === "ordine-stato") festa = { ...festa, stato: corpo.stato };
        j = { puo: { spesa: true, modifica: true, economia: true }, ordini: [festa],
          spesa: { id: festa.id, righe: lista }, esito: { nuove: lista.length, inviate: lista.length } };
        if (String(url).includes("ricette=1")) ({ status, j } = await passaAgliOrdini(null, festa.spesa_ospiti, true, String(url)));
        else if (provaConsegnaLive) j.spesa = (await servizio.leggiStato({ query: async sql => ({ rows: sql.includes("FROM ordine_servizio") ? [festa] : lista }) }, "meduza",
          { livello: 1, permessi: { servizio_spesa: true } }, festa.id)).spesa;
        if (corpo?.azione === "spesa-ordini") ({ status, j } = await passaAgliOrdini(corpo, generata.ospiti));
        if (corpo?.azione === "spesa-quantita") ({ status, j } = await passaAgliOrdini(corpo, generata.ospiti));
        if (corpo?.azione === "ordine") {
          salvataggiFesta++;
          if (rifiutaSalvataggioFesta) { status = 409; j = { errore: "Salvataggio rifiutato nella prova" }; }
          else ({ status, j } = await passaAgliOrdini(corpo, festa.spesa_ospiti));
        }
      } else if (rotta === "/api/ordini") {
        j = { oggi: o.data, lista: inviate, ordini: inviate.length ? [{ id: 12, stato: "aperto", creato: o.data, inviato_il: o.data + "T11:00:00Z",
          fornitore: distinta.righe[0].forn, righe: inviate, consegne: [] }] : [] };
      } else if (rotta === "/api/reparti") {
        lettureCentri++;
        j = { reparti: [{ id: 2, nome: "Sala", attivo: true, colore: 0 },
          ...(inviate.length ? [{ id: 3, nome: "Feste private", attivo: true, colore: 1 }] : [])] };
      } else status = 404;
      return { status, ok: status === 200, json: async () => j, text: async () => "" };
    };
  } });
const w = dom.window, d = w.document;
const el = id => d.getElementById(id);
const pausa = ms => new Promise(r => setTimeout(r, ms));
const scriviFc = (id, valore, evento = "input") => {
  el(id).value = valore;
  el(id).dispatchEvent(new w.Event(evento, { bubbles: true }));
};
async function attendi(fn, messaggio) {
  for (let i = 0; i < 70; i++) { const v = fn(); if (v) return v; await pausa(20); }
  assert.fail(messaggio);
}
const clic = async (s, messaggio = s) => (await attendi(() => d.querySelector(s), messaggio)).click();
const salvaFc = () => clic("#fc-salva-distinta:enabled");
const annullaFc = blocco => d.querySelector("[data-fc='annulla-blocco'][data-blocco='" + blocco + "']");

(async () => {
  if (d.readyState !== "complete") await new Promise(r => w.addEventListener("load", r, { once: true }));
  w.MEDUZA_NAV("foodcost");
  await clic("#fc-root [data-fc='gruppo-apri']"); await clic("#fc-root tr[data-id='7']");
  const matita = d.querySelector("[data-fc='modifica-nome']");
  assert.deepEqual([...el("fc-root").querySelectorAll("button.fc-salva")], [el("fc-salva-distinta")]);
  assert.ok(el("fc-salva-distinta").closest(".fc-nav"));
  assert.equal(el("fc-salva-distinta").disabled, true);
  assert.equal(d.querySelectorAll("[data-fc='annulla-blocco']:disabled").length, 3);
  assert.equal(matita.getAttribute("aria-controls"), "fc-nome");
  el("fc-nome").click();
  assert.equal(el("fc-nome").readOnly, true);
  matita.click();
  assert.equal(el("fc-nome").readOnly, false);
  assert.equal(d.activeElement, el("fc-nome"));
  assert.equal(el("fc-nome").selectionStart, 0);
  assert.equal(el("fc-nome").selectionEnd, distinta.nome.length);
  const nomePrima = distinta.nome;
  scriviFc("fc-nome", "Ricetta rinominata", "change");
  scriviFc("fc-prezzo", "22");
  scriviFc("fc-sez", distinta.sezione, "change");
  let scarto = d.querySelector("[data-fc-in='scarto']");
  scarto.value = "20"; scarto.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.match(el("fc-k-costo").textContent, /1,20/);
  assert.match(el("fc-k-costo-base").textContent, /Salvato: 1,10/);
  assert.match(el("fc-k-netto").textContent, /20,00/);
  assert.match(el("fc-k-netto-base").textContent, /Salvato: 10,00/);
  scriviFc("fc-iva", "22", "change");
  annullaFc("prezzi").click();
  assert.equal(el("fc-prezzo").value, "11");
  assert.equal(el("fc-iva").value, "10");
  assert.match(el("fc-k-netto").textContent, /10,00/);
  assert.equal(el("fc-nome").value, "Ricetta rinominata");
  assert.equal(scarto.value, "20");
  assert.equal(annullaFc("prezzi").disabled, true);
  scriviFc("fc-prezzo", "22");
  scriviFc("fc-resa-um", "KG", "change");
  scriviFc("fc-resa-fisica", "2");
  annullaFc("testata").click();
  assert.equal(el("fc-nome").value, nomePrima);
  assert.equal(el("fc-nome").readOnly, true);
  assert.equal(d.activeElement, matita);
  assert.equal(el("fc-resa-um").value, "PORZ");
  assert.equal(el("fc-resa").value, "10");
  assert.equal(el("fc-campo-resa").hidden, true);
  assert.equal(el("fc-prezzo").value, "22");
  matita.click();
  scriviFc("fc-nome", "Ricetta rinominata", "change");
  await clic("[data-fc='togli'][data-r='0']");
  scriviFc("fc-cerca", "Ingrediente da annullare");
  await clic("[data-fc='a-mano']");
  annullaFc("ingredienti").click();
  scarto = d.querySelector("[data-fc-in='scarto']");
  assert.equal(scarto.value, "10");
  assert.equal(el("fc-righe").querySelectorAll(".fc-riga[data-r]").length, 1);
  assert.equal(d.querySelector("[data-fc-in='nome']").value, distinta.righe[0].nome);
  assert.match(el("fc-k-costo").textContent, /1,10/);
  assert.equal(el("fc-prezzo").value, "22");
  assert.equal(el("fc-nome").value, "Ricetta rinominata");
  scarto.value = "20"; scarto.dispatchEvent(new w.Event("input", { bubbles: true }));
  await pausa(1000);
  assert.equal(scrittureFc.length, 0, "apertura, digitazione e blur non scrivono sul server");
  rifiutaSalvataggioFc = true;
  await salvaFc();
  await attendi(() => el("fc-stato").textContent.includes("Salvataggio non riuscito"), "il rifiuto mantiene la bozza");
  assert.equal(distinta.nome, nomePrima);
  assert.equal(distinta.prezzo, 11);
  assert.equal(distinta.righe[0].scarto, 10);
  assert.equal(el("fc-nome").value, "Ricetta rinominata");
  assert.equal(el("fc-prezzo").value, "22");
  assert.equal(scarto.value, "20");
  rifiutaSalvataggioFc = false;
  const primaDelSalva = scrittureFc.length, versionePrima = distinta.versione;
  await salvaFc();
  await attendi(() => el("fc-stato").textContent === "✓ Salvata", "un solo salvataggio conferma tutta la distinta");
  assert.equal(scrittureFc.length, primaDelSalva + 1);
  assert.equal(scrittureFc.at(-1).versione, versionePrima);
  assert.deepEqual([distinta.nome, distinta.prezzo, distinta.righe[0].scarto], ["Ricetta rinominata", 22, 20]);
  assert.deepEqual(scrittureFc.at(-1).scarti, [["Ingrediente prova", "Fornitore prova", 20]]);
  assert.equal(el("fc-nome").readOnly, true);
  assert.equal(el("fc-salva-distinta").disabled, true);
  scarto.value = "10"; scarto.dispatchEvent(new w.Event("input", { bubbles: true }));
  await salvaFc();
  await attendi(() => distinta.righe[0].scarto === 10 && el("fc-stato").textContent === "✓ Salvata", "ripristino scarto della fixture");
  const scritturePrimaAnnulla = scrittureFc.length;
  scriviFc("fc-prezzo", "33");
  annullaFc("prezzi").click();
  assert.equal(el("fc-prezzo").value, "22", "Annulla ripristina l'ultimo salvataggio, non il prezzo all'apertura");
  assert.equal(el("fc-k-netto-base").textContent, "");
  assert.equal(w.localStorage.getItem("meduza.foodcost.bozza"), null);
  assert.equal(scrittureFc.length, scritturePrimaAnnulla);
  w.confirm = () => false;
  scriviFc("fc-prezzo", "11");
  w.MEDUZA_NAV("servizio");
  assert.ok(el("fc-nome"), "annullare l'uscita conserva la distinta aperta");
  assert.equal(distinta.prezzo, 22);
  await salvaFc();
  await attendi(() => distinta.prezzo === 11 && el("fc-stato").textContent === "✓ Salvata" && !el("fc-k-netto-base").textContent, "ripristino prezzo della fixture e fine anteprima");
  assert.equal(el("fc-k-netto-base").textContent, "");
  matita.click();
  scriviFc("fc-nome", nomePrima, "change");
  await salvaFc();
  await attendi(() => distinta.nome === nomePrima && el("fc-stato").textContent === "✓ Salvata", "ripristino del nome della fixture");
  assert.equal(el("fc-resa-um").value, "PORZ", "si mantiene la scelta delle distinte già salvate");
  assert.equal(el("fc-campo-persone").firstElementChild.textContent, "Quantità");
  assert.equal(el("fc-persone").value, "1");
  assert.equal(d.querySelector(".fc-resa-tecnica").open, false);
  assert.equal(el("fc-th-q").textContent, "Netto per persona");
  assert.doesNotMatch(el("fc-righe").textContent, /Lordo ricetta/i);
  assert.equal(el("fc-q-unit-0").textContent, "100 g");
  assert.match(el("fc-k-costo").textContent, /1,10/);
  assert.match(el("fc-k-netto").textContent, /10,00/);
  el("fc-righe").querySelector(".fc-riga[data-r='0']").click();
  assert.ok(el("fc-righe").querySelector(".fc-riga-attiva"));
  scriviFc("fc-persone", "2");
  assert.equal(el("fc-q-unit-0").textContent, "50 g", "il netto si divide in diretta senza cambiare la ricetta");
  assert.match(el("fc-tot").firstElementChild.textContent, /0,55/);
  assert.match(el("fc-k-fc").textContent, /^5,50\s*%$/);
  assert.equal(el("fc-resa").value, "10", "la resa del sugo non segue il numero di commensali");
  scriviFc("fc-persone", "1");
  assert.equal(d.querySelector("[data-fc-in='q']").value, "1000");
  await clic("[data-fc='indietro']");
  assert.ok(d.querySelector("tr.fc-distinta-attiva[data-id='7']"));

  await clic("#fc-root tr[data-id='9']");
  assert.match(el("fc-k-costo").textContent, /3,00/, "la pasta usa soltanto 1/10 del sugo, non tutta la preparazione");
  assert.match(d.querySelector(".fc-riga[data-r='0'] [data-lab='Costo unitario'] b").textContent, /^1,10\s*€$/);
  assert.match(el("fc-k-fc").textContent, /^10,00\s*%$/);
  const prezzo = el("fc-prezzo").value, netto = el("fc-k-netto").textContent;
  scriviFc("fc-persone", "2");
  assert.match(el("fc-k-costo").textContent, /1,50/);
  assert.match(el("fc-k-fc").textContent, /^5,00\s*%$/);
  scriviFc("fc-persone", "3", "change");
  assert.match(el("fc-k-costo").textContent, /1,00/, "una porzione da 3 € condivisa tra tre persone costa 1 € a testa");
  assert.match(el("fc-k-fc").textContent, /^3,33\s*%$/);
  assert.equal(el("fc-prezzo").value, prezzo);
  assert.equal(el("fc-k-netto").textContent, netto, "il prezzo netto a persona non cambia con i coperti");
  assert.match(el("fc-c-0").querySelector("b").textContent, /0,37/, "anche il costo della singola riga si divide");
  assert.equal(el("fc-tot-lab").textContent, "Costo totale per persona");
  assert.match(el("fc-tot").textContent, /1,00.*Ricetta intera: 3,00/, "il totale della ricetta resta distinto dalla quota");
  assert.equal(el("fc-q-unit-0").textContent, "0,33 porz.");
  assert.equal(d.querySelector("[data-fc-in='q']").value, "1", "la quantità tecnica resta una porzione di sugo");
  await salvaFc();
  await attendi(() => pasta.persone_per_porzione === 3 && el("fc-stato").textContent === "✓ Salvata", "salvataggio persone per porzione");
  const FC = w.MEDUZA_FOODCOST;
  const qtaSugo = righe => righe.find(r => r.fornitore === "Fornitore prova").quantita;
  assert.ok(Math.abs(qtaSugo(FC.fabbisogno(9, 1).righe) - 0.11) < 1e-9, "1 porzione tecnica usa 0,11 kg lordi di sugo");
  assert.ok(Math.abs(qtaSugo(FC.fabbisogno(9, 6, null, null, { perPersone: true }).righe) - 0.22) < 1e-9, "6 coperti richiedono 2 porzioni condivise");
  assert.match(distintaDa({ ...pasta, persone_per_porzione: 2.5 }).errore, /intero/);
  assert.match(distintaDa({ ...pasta, persone_per_porzione: 0 }).errore, /intero/);
  assert.equal(distintaDa({ ...pasta, resa_um: "KG" }).persone_per_porzione, 1);
  await clic("[data-fc='indietro']"); await clic("#fc-root tr[data-id='9']");
  assert.equal(el("fc-persone").value, "3");
  assert.match(el("fc-k-fc").textContent, /^3,33\s*%$/);

  // La tendina è nella riga del sugo. Non è la scelta di resa in testa alla pasta.
  scriviFc("fc-persone", "1", "change");
  await salvaFc();
  await attendi(() => pasta.persone_per_porzione === 1 && el("fc-stato").textContent === "✓ Salvata", "salvataggio quantità della testata");
  const qSugo = d.querySelector("[data-fc-in='q'][data-r='0']");
  const uSugo = d.querySelector("[data-fc-in='u'][data-r='0']");
  assert.deepEqual(Array.from(uSugo.options, opt => opt.textContent), ["PAX", "Porzioni", "kg", "l"]);
  assert.equal(uSugo.querySelector("[value='kg']").disabled, true, "una porzione non si converte in kg senza una resa in peso");
  const cambiaSugo = (campo, valore, evento) => {
    campo.value = valore;
    campo.dispatchEvent(new w.Event(evento, { bubbles: true }));
  };
  cambiaSugo(qSugo, "2", "input");
  assert.match(el("fc-c-0").querySelector("b").textContent, /2,20/, "2 porzioni: 1,10 € × 2");
  assert.match(el("fc-k-fc").textContent, /^13,67\s*%$/);
  cambiaSugo(uSugo, "pax", "change");
  assert.equal(qSugo.value, "2");
  assert.equal(qSugo.inputMode, "numeric");
  assert.equal(el("fc-q-lab-0").textContent, "Persone che condividono");
  assert.equal(el("fc-q-unit-0").textContent, "0,5 porz.");
  assert.match(el("fc-c-0").querySelector("b").textContent, /0,55/, "2 PAX: 1,10 € ÷ 2");
  assert.match(el("fc-k-fc").textContent, /^8,17\s*%$/);
  await salvaFc();
  await attendi(() => pasta.righe[0].u === "pax" && pasta.righe[0].q === 2 && el("fc-stato").textContent === "✓ Salvata", "salvataggio PAX della riga");
  assert.ok(Math.abs(qtaSugo(FC.fabbisogno(9, 1).righe) - 0.055) < 1e-9, "gli acquisti usano metà porzione, non due porzioni");
  await clic("[data-fc='indietro']"); await clic("#fc-root tr[data-id='9']");
  const rigaSalvata = c => d.querySelector("[data-fc-in='" + c + "'][data-r='0']");
  assert.equal(rigaSalvata("u").value, "pax");
  assert.equal(rigaSalvata("q").value, "2");
  assert.match(el("fc-c-0").querySelector("b").textContent, /0,55/);
  cambiaSugo(rigaSalvata("q"), "1,5", "input");
  assert.match(el("fc-c-0").textContent, /numero intero/);
  assert.match(distintaDa({ ...pasta, righe: [{ ...pasta.righe[0], q: 1.5 }] }).errore, /numero intero/);
  cambiaSugo(rigaSalvata("q"), "1", "input");
  cambiaSugo(rigaSalvata("u"), "porz", "change");
  scriviFc("fc-persone", "3", "change");
  await salvaFc();
  await attendi(() => pasta.persone_per_porzione === 3 && pasta.righe[0].u === "porz" && el("fc-stato").textContent === "✓ Salvata", "ripristino fixture per Ordini di servizio");

  await clic("[data-fc='indietro']"); await clic("#fc-root tr[data-id='13']");
  for (const [i, um, incompatibile, costo] of [[0, "kg", "l", "16,00"], [1, "l", "kg", "12,00"]]) {
    const campo = c => d.querySelector("[data-fc-in='" + c + "'][data-r='" + i + "']");
    assert.equal(campo("u").value, um);
    assert.equal(campo("u").querySelector("[value='" + incompatibile + "']").disabled, true);
    cambiaSugo(campo("q"), "2", "input");
    assert.ok(el("fc-c-" + i).querySelector("b").textContent.includes(costo), "2 " + um + " moltiplicano il costo unitario");
  }
  await salvaFc();
  await attendi(() => perUnita[2].righe.every(r => r.q === 2) && el("fc-stato").textContent === "✓ Salvata", "salvataggio kg e litri nella riga");
  assert.deepEqual(Array.from(FC.fabbisogno(13, 1).righe, r => [r.unita, r.quantita]), [["kg", 2], ["lt", 2]]);

  await clic("[data-fc='indietro']");
  await clic("#fc-crea summary"); await clic("#fc-crea [data-fc='nuova']");
  assert.deepEqual(Array.from(el("fc-resa-um").options, opt => opt.value), ["", "PORZ", "G", "KG", "LT", "PZ"]);
  assert.equal(el("fc-resa-um").options[1].textContent, "PAX");
  assert.equal(el("fc-resa-um").value, "PORZ", "PAX preselezionato solo in creazione");
  assert.equal(el("fc-campo-persone").hidden, false);
  assert.equal(el("fc-persone").value, "1");
  assert.equal(el("fc-campo-resa").hidden, true);
  assert.equal(el("fc-nome").readOnly, false);
  assert.equal(el("fc-nome-matita").hidden, true);
  assert.equal(d.activeElement, el("fc-nome"));
  assert.match(el("fc-stato").textContent, /Scrivi il nome/);
  const primaFc = salvataggiFc;
  scriviFc("fc-nome", "Nome provvisorio", "change");
  scriviFc("fc-persone", "4");
  annullaFc("testata").click();
  assert.equal(el("fc-nome").value, "", "una nuova distinta torna ai valori iniziali");
  assert.equal(el("fc-nome").readOnly, false);
  assert.equal(d.activeElement, el("fc-nome"));
  assert.equal(el("fc-resa-um").value, "PORZ");
  assert.equal(el("fc-persone").value, "1");
  assert.equal(salvataggiFc, primaFc);
  scriviFc("fc-nome", "Semilavorato di prova", "change");
  scriviFc("fc-resa-um", "G", "change");
  assert.equal(el("fc-campo-resa").hidden, false);
  assert.equal(el("fc-campo-persone").hidden, true);
  scriviFc("fc-resa-fisica", "125", "change");
  scriviFc("fc-resa", "125", "change");
  scriviFc("fc-cerca", "Ingrediente semilavorato");
  await clic("#fc-root [data-fc='a-mano']");
  const scriviRiga = (campo, valore) => {
    const input = d.querySelector("[data-fc-in='" + campo + "']");
    input.value = valore;
    input.dispatchEvent(new w.Event("input", { bubbles: true }));
  };
  scriviRiga("p", "8"); scriviRiga("q", "0,125");
  scriviFc("fc-prezzo", "11");
  assert.match(el("fc-k-costo").textContent, /1,00/, "125 g a 8 €/kg costano 1 €");
  assert.equal(el("fc-th-q").textContent, "Netto per 125 g");
  assert.match(el("fc-k-fc").textContent, /^10,00\s*%$/);
  scriviFc("fc-resa-fisica", "250");
  assert.match(el("fc-tot").firstElementChild.textContent, /2,00/);
  assert.match(el("fc-c-0").querySelector("b").textContent, /2,00/);
  assert.match(el("fc-k-fc").textContent, /^20,00\s*%$/);
  assert.equal(el("fc-resa").value, "125", "la quantità da calcolare non cambia la resa tecnica");
  scriviFc("fc-resa-fisica", "125");
  scriviFc("fc-resa-um", "KG", "change");
  assert.equal(el("fc-resa-fisica").value, "0,125");
  assert.match(el("fc-k-costo").textContent, /1,00/, "passare da g a kg non cambia il costo");
  scriviFc("fc-resa-fisica", "1,001");
  scriviFc("fc-resa-um", "G", "change");
  assert.equal(el("fc-resa-fisica").value, "1001", "la conversione non espone artefatti in virgola mobile");
  scriviFc("fc-resa-fisica", "125");
  scriviFc("fc-resa-um", "KG", "change");
  scriviFc("fc-resa-um", "G", "change");
  assert.equal(el("fc-resa-fisica").value, "125");
  assert.equal(salvataggiFc, primaFc, "la nuova distinta resta in bozza fino a Salva");
  await salvaFc();
  await attendi(() => distinte[2]?.resa === 0.125 && distinte[2].quantita_calcolo === 0.125 && distinte[2].righe[0]?.q === 0.125 && el("fc-stato").textContent === "✓ Salvata", "salvataggio dei grammi come kg");
  assert.equal(distinte[2].resa_um, "KG");
  assert.equal(distinte[2].prezzo, 11);
  assert.equal(salvataggiFc, primaFc + 1, "una sola richiesta crea la distinta completa");
  await clic("[data-fc='indietro']");
  const apriNuova = async () => {
    if (!d.querySelector("#fc-root tr[data-id='10']")) {
      const gruppo = Array.from(d.querySelectorAll("#fc-root [data-fc='gruppo-apri']")).find(e => e.closest("tr").textContent.includes("Senza gruppo"));
      assert.ok(gruppo); gruppo.click();
    }
    await clic("#fc-root tr[data-id='10']");
  };
  await apriNuova();
  assert.equal(el("fc-resa-um").value, "G");
  assert.equal(el("fc-resa-fisica").value, "125");
  assert.equal(d.querySelector("[data-fc-in='q']").value, "0,125", "la quantità non si arrotonda riaprendo la distinta");
  assert.match(el("fc-k-costo").textContent, /1,00/);
  assert.equal(FC.fabbisogno(10, 0.25).righe[0].quantita, 0.25, "250 g richiesti usano due preparazioni da 125 g");
  scriviFc("fc-resa-um", "LT", "change");
  assert.equal(el("fc-resa-fisica").value, "", "un peso non diventa automaticamente un volume");
  assert.equal(el("fc-k-costo").textContent, "—");
  scriviFc("fc-resa-fisica", "0,5", "change");
  assert.match(el("fc-k-costo").textContent, /0,50/);
  assert.equal(el("fc-th-q").textContent, "Netto per 0,5 l");
  scriviFc("fc-resa-fisica", "2", "change");
  assert.match(el("fc-k-costo").textContent, /2,00/);
  await salvaFc();
  await attendi(() => distinte[2]?.resa_um === "LT" && distinte[2].resa === 1 && distinte[2].quantita_calcolo === 2 && el("fc-stato").textContent === "✓ Salvata", "salvataggio in litri");
  await clic("[data-fc='indietro']"); await apriNuova();
  assert.equal(el("fc-resa-um").value, "LT");
  assert.equal(el("fc-resa-fisica").value, "2");
  scriviFc("fc-resa-um", "PZ", "change");
  scriviFc("fc-resa-fisica", "3", "change");
  assert.match(el("fc-k-costo").textContent, /3,00/);
  assert.equal(el("fc-th-q").textContent, "Netto per 3 pz");
  await salvaFc();
  await attendi(() => distinte[2]?.resa_um === "PZ" && distinte[2].quantita_calcolo === 3 && el("fc-stato").textContent === "✓ Salvata", "salvataggio in pezzi");
  assert.equal(FC.fabbisogno(10, 4).righe[0].quantita, 0.5, "il fabbisogno usa i pezzi richiesti, non il lotto di calcolo");
  { const zero = distinte.find(x => x.id === 7), qVecchia = zero.righe[0].q; zero.righe[0].q = 0; FC.rifaiIndice();
    const r0 = FC.fabbisogno(7, 5); zero.righe[0].q = qVecchia; FC.rifaiIndice();
    assert.equal(r0.righe.length, 1, "una quantità zero resta in lista, segnata"); assert.equal(r0.righe[0].mancante, true); assert.match(r0.problemi.join(" "), /quantità mancante/); }
  assert.match(distintaDa({ ...distinte[2], quantita_calcolo: 1.5 }).errore, /intero/);

  w.MEDUZA_NAV("servizio"); await clic("#sv-root button[data-sv='apri']");
  assert.equal(generata, undefined, "aprire la festa non riscrive la lista");
  assert.equal(el("sv-spesa").hidden, true);
  assert.ok(d.querySelector(".sv-azioni-festa .sv-stato-ok") && d.querySelector(".sv-azioni-festa .sv-stato-no"));
  assert.equal(el("sv-apri-spesa").textContent, "🛒 Spesa materie prime");
  assert.equal(el("sv-apri-spesa").querySelector("[aria-hidden='true']").textContent, "🛒");
  await clic("#sv-root [data-sv='apri-spesa']");
  const g = await attendi(() => generata, "generazione lista");
  assert.equal(el("sv-spesa-titolo").textContent, "🛒 Spesa materie prime");
  assert.equal(g.ospiti, 25, "si usano i presenti, non le persone da contratto");
  assert.equal(g.righe[0].unita, "kg");
  assert.equal(g.righe[0].quantita, 2.75, "1 kg netto per 10 × 1,10 scarto × 25/10 = 2,75 kg");
  assert.equal(g.righe[0].costo, 27.5);
  await clic("#sv-root [data-sv='stampa']");
  assert.equal(el("sv-scelta-stampa").hidden, false);
  await clic("[data-sv='stampa-cucina']");
  const fd = (await attendi(() => el("sv-foglio-fr"))).contentDocument;
  const mare = fd.getElementById("fg-mare"), terra = fd.getElementById("fg-terra");
  const scrivi = (campo, valore) => { campo.value = valore; campo.dispatchEvent(new fd.defaultView.Event("input")); };
  scrivi(mare, "15"); assert.equal(terra.value, "10");
  assert.equal(fd.getElementById("fg-terra-carta").textContent, "10");
  scrivi(terra, "26"); assert.equal(fd.getElementById("fg-stampa").disabled, true);
  scrivi(terra, "0"); assert.equal(mare.value, "25");
  assert.equal(fd.getElementById("fg-stampa").disabled, false);
  assert.doesNotMatch(fd.body.textContent, /123[,.]45|€/);
  assert.match(fd.querySelector(".fg-menu").textContent, /Menù unico.*Menù prova.*Ricetta di prova.*Ingrediente prova/);
  w.dispatchEvent(new w.MessageEvent("message", { data: "chiudi-foglio", source: fd.defaultView }));

  const obsoleta = await passaAgliOrdini({ azione: "spesa-ordini", id: o.id, tutte: true }, 24);
  assert.equal(obsoleta.status, 409, "non invia una lista calcolata per un numero diverso di presenti");
  assert.equal(inviate.length, 0);
  // Reparti era già stato aperto prima che il centro Feste private comparisse.
  await w.MEDUZA_REPARTI.carica(true);
  assert.ok(!w.MEDUZA_REPARTI.centri().some(r => r.id === 3));
  const letturePrima = lettureCentri;
  const tabSpesa = d.querySelector(".sv-spesa-scroll table");
  assert.deepEqual(Array.from(tabSpesa.querySelectorAll("th"), th => th.textContent.trim()), ["Seleziona tutti", "Prodotto", "Quantità", "Costo", "Per", "Comprato"]);
  assert.ok(Array.from(tabSpesa.querySelectorAll("th")).every(th => th.scope === "col"));
  assert.ok(tabSpesa.compareDocumentPosition(d.querySelector(".sv-fc")) & w.Node.DOCUMENT_POSITION_FOLLOWING, "la lista precede il riepilogo Food cost e gli extra");
  const invio = d.querySelector(".sv-spesa-azioni [data-sv='ordini-selezionati'].pri");
  const invioFornitore = tabSpesa.querySelector(".sv-forn-barra [data-sv='ordini-fornitore']");
  assert.ok(invio.disabled && invioFornitore.disabled && invioFornitore.hidden);
  await clic("#sv-seleziona-tutti");
  assert.equal(d.querySelector("[data-sv-chk]").checked, false, "selezionare non segna il prodotto come comprato");
  assert.match(invio.textContent, /\(1\)$/);
  assert.ok(!invioFornitore.hidden && !invioFornitore.disabled);
  await clic("#sv-seleziona-tutti");
  assert.ok(invio.disabled && invioFornitore.hidden, "annullando la selezione sparisce l'azione per fornitore");
  await clic("#sv-seleziona-tutti");
  await clic("#sv-root [data-sv='ordini-selezionati']:enabled");
  await attendi(() => inviate.length && el("sv-msg")?.textContent.includes("mandato"), "passaggio agli Ordini");
  assert.equal(inviate[0].quantita, 2.75);
  assert.match(inviate[0].nota, /lista per 25 persone.*0,11 kg\/persona/);
  assert.equal(d.querySelector("[data-sv-chk]").checked, false, "mandare agli Ordini non è una consegna");
  provaConsegnaLive = true;
  const acquistata = lista.find(r => r.in_ordini_il);
  acquistata.ricevuta_il = "2026-11-28";
  await w.MEDUZA_SERVIZIO_UI.sincronizza();
  const spuntaConsegna = d.querySelector("[data-sv-chk='" + acquistata.id + "']");
  assert.ok(spuntaConsegna.checked && spuntaConsegna.disabled);
  assert.match(spuntaConsegna.closest("tr").textContent, /Ricevuto in Ordini/);
  acquistata.ricevuta_il = null;
  await w.MEDUZA_SERVIZIO_UI.sincronizza();
  assert.equal(d.querySelector("[data-sv-chk='" + acquistata.id + "']").checked, false);
  provaConsegnaLive = false;
  w.localStorage.setItem("meduza.ordini.vista", "consegna");
  const apriLista = await attendi(() => d.querySelector(".sv-spesa-azioni button[data-sv='vai-ordini'].out"), "azione secondaria visibile nella barra per aprire gli Ordini");
  apriLista.click();
  const quadrante = await attendi(() => d.activeElement?.matches("[data-or-feste]") && d.activeElement, "focus al quadrante Feste private");
  assert.equal(d.querySelector("[data-or-a='vista'][aria-selected='true']")?.dataset.v, "da-fare");
  assert.ok(lettureCentri > letturePrima, "il collegamento rilegge i centri senza aspettare la scadenza della cache");
  assert.match(quadrante.textContent, /lista per 25 persone/i);
  assert.equal(inviate.length, 1, "aprire la lista non reinvia i prodotti");
  await clic("[data-or-a='vista'][data-v='consegna']");
  assert.match(el("or-body").querySelector(".or-nota-riga").textContent, /0,11 kg\/persona/);
  assert.match(el("or-body").textContent, /2,75 kg/);

  await clic("[data-or-a='vai-sala']");
  await clic("#sv-root button[data-sv='apri']"); await clic("[data-sv='modifica']");
  const imposta = (id, valore) => { el("sv-" + id).value = valore; };
  for (const [k, v] of Object.entries({ tavoli: "4", "cop-terra": "10", "cop-mare": "12", "cop-baby": "3",
    acconto: "150,50", acconto_data: "2026-11-20", acconto_modalita: "Bonifico", festeggiato: "Festeggiata prova",
    festeggiato_email: "festeggiata@example.test", "all-fiori": "Centrotavola blu", "priv-dj-costo": "220", "priv-dj-modalita": "Carta/POS", "priv-cocktail-costo": "70" })) imposta(k, v);
  scriviFc("sv-m-0-tipo", "mare", "change");
  assert.ok(d.querySelector("[data-sv-menu-form='mare'][open] #sv-m-0-tipo"), "si può spostare una portata preesistente senza ricrearla");
  assert.ok(el("sv-serv-dj-nota").disabled);
  el("sv-serv-dj-attivo").click();
  assert.equal(el("sv-serv-dj-nota").disabled, false);
  imposta("serv-dj-nota", "Dettaglio musicale");
  el("sv-serv-dj-attivo").click();
  assert.ok(el("sv-serv-dj-nota").disabled);
  el("sv-serv-dj-attivo").click();
  el("sv-serv-video-attivo").checked = true;
  el("sv-serv-siae-attivo").click(); el("sv-serv-open_bar-attivo").click();
  await clic("[data-sv='campo-aggiungi']"); imposta("campo-0-titolo", "Ingresso"); imposta("campo-0-nota", "Dal giardino");
  await clic("[data-sv='ref-aggiungi']"); imposta("ref-0-nome", "Genitore prova"); imposta("ref-0-ruolo", "Madre"); imposta("ref-0-email", "genitore@example.test");
  await clic("[data-sv='salva']");
  await attendi(() => el("sv-msg")?.textContent.includes("Festa salvata"), "salvataggio scheda sala");
  assert.equal(festa.sala.tavoli, 4);
  assert.deepEqual(festa.sala.coperti, { terra: 10, mare: 12, baby: 3 });
  assert.equal(festa.sala.riservati.acconto_data, "2026-11-20");
  assert.equal(festa.sala.riservati.acconto_modalita, "Bonifico");
  assert.equal(festa.acconto, 150.5);
  assert.equal(festa.spesa_ospiti, null, "cambiare il menù a parità di presenti invalida la lista");
  const vecchia = await passaAgliOrdini({ azione: "spesa-genera", id: o.id, ospiti: 25, menu_firma: g.menu_firma, righe: g.righe }, null);
  assert.equal(vecchia.status, 409, "un calcolo partito con la vecchia ripartizione non si salva");
  const invalida = SV.valida({ ...festa, sala: { coperti: { mare: 12 } } }, { prezzo: true });
  assert.match(invalida.errore, /devono essere 25 in tutto/);
  const staff = await passaAgliOrdini({ ...festa, azione: "ordine", sala: { ...festa.sala, tavoli: 5, allestimento: { fiori: "alterato" }, servizi: {}, campi: [], riservati: { festeggiato: "alterato" } } }, null, false);
  assert.equal(staff.status, 200);
  assert.equal(staff.j.ordini[0].sala.riservati, undefined);
  for (const k of ["allestimento", "servizi", "campi"]) assert.equal(Object.hasOwn(staff.j.ordini[0].sala, k), false);
  assert.equal(festa.sala.allestimento.fiori, "Centrotavola blu", "la modifica autorizzata non sovrascrive l'allestimento nascosto");
  assert.equal(festa.sala.servizi.dj.attivo, true);
  assert.equal(festa.sala.campi[0].nota, "Dal giardino");
  assert.equal(staff.j.ordini[0].acconto, undefined);
  assert.equal(festa.sala.riservati.referenti[0].email, "genitore@example.test", "il personale non sovrascrive i dati riservati");
  assert.equal(festa.sala.riservati.festeggiato, "Festeggiata prova");
  await clic("#sv-root [data-sv='apri-spesa']");
  await attendi(() => generata !== g, "nuovo calcolo per menù Mare");
  assert.ok(Math.abs(generata.righe[0].quantita - 1.32) < 1e-9, "si ordina per 12 coperti Mare, non per 25");
  await clic("#sv-root [data-sv='stampa']");
  await clic("[data-sv='stampa-cucina']");
  const foglio = await attendi(() => el("sv-foglio-fr"));
  const carta = foglio.contentDocument.body.textContent;
  assert.match(carta, /Terra: 10.*Mare: 12.*Baby: 3/);
  assert.match(carta, /Centrotavola blu/);
  assert.match(carta, /Dal giardino/);
  assert.doesNotMatch(carta, /Bonifico|Genitore prova|example\.test|220|€/);
  assert.doesNotMatch(carta, /SIAE|Open bar|Videoproiezione|Prestazione musicale DJ|Dettaglio musicale/i);
  w.dispatchEvent(new w.MessageEvent("message", { data: "chiudi-foglio", source: foglio.contentWindow }));
  const prima = festa;
  const nuova = await passaAgliOrdini({ ...prima, id: undefined, azione: "ordine", titolo: "Nuova festa prova" }, null);
  assert.equal(nuova.status, 200);
  assert.equal(nuova.j.id, 9);
  assert.equal(nuova.j.ordini[0].sala.riservati.acconto_data, "2026-11-20");
  assert.equal(nuova.j.ordini[0].sala.tavoli, 5);
  festa = prima; // la verifica della creazione non sostituisce la festa che il browser sta mostrando

  // La portata Mare per 12 coperti è ora una pasta condivisa tra 3:
  // 4 piatti × 1 porzione di sugo × 0,11 kg. La resa del sugo non cambia.
  const condivisa = await passaAgliOrdini({ ...festa, azione: "ordine", menu: [{ ...festa.menu[0], distinta: pasta.id, nome: pasta.nome }] }, null);
  assert.equal(condivisa.status, 200);
  const calcoloPrima = generata;
  await w.MEDUZA_SERVIZIO_UI.sincronizza();
  await attendi(() => generata !== calcoloPrima, "generazione menù Mare condiviso");
  assert.ok(Math.abs(qtaSugo(generata.righe) - 0.44) < 1e-9, "12 coperti Mare richiedono 4 porzioni di pasta, ognuna con 1/10 del sugo");
  const aPezzi = await passaAgliOrdini({ ...festa, azione: "ordine", menu: [{ ...festa.menu[0], distinta: 10, nome: distinte[2].nome, q: 2, um: "PZ" }] }, null);
  assert.equal(aPezzi.status, 200);
  assert.equal(aPezzi.j.ordini[0].menu[0].um, "PZ");
  const calcoloPzPrima = generata;
  await w.MEDUZA_SERVIZIO_UI.sincronizza();
  await attendi(() => generata !== calcoloPzPrima, "generazione menù in pezzi");
  assert.equal(generata.righe[0].quantita, 3, "12 coperti × 2 pezzi × 0,125 kg: il lotto di prezzo non moltiplica nuovamente gli acquisti");

  /* D-311: PAX per piatto e ingredienti visibili. 12 coperti Mare, pasta (id 9: sugo 1 porzione) con PAX 3 → 4 porzioni; 1 porzione di pasta = 1/10 di sugo da 0,11 kg */
  const conPax = await passaAgliOrdini({ ...festa, azione: "ordine", menu: [{ ...festa.menu[0], distinta: pasta.id, nome: pasta.nome, um: "PORZ", q: 1, pax: 3 }] }, null);
  assert.equal(conPax.status, 200, JSON.stringify(conPax.j));
  assert.equal(conPax.j.ordini[0].menu[0].pax, 3);
  assert.ok(Math.abs(conPax.j.ordini[0].menu[0].q - 1 / 3) < 0.001, "q segue il PAX");
  const senzaPax = SV.valida({ ...festa, menu: [{ ...festa.menu[0], distinta: 10, um: "PZ", pax: 2 }] }, { prezzo: true });
  assert.match(senzaPax.errore, /PAX: solo per i piatti a porzioni/);
  assert.match(SV.valida({ ...festa, menu: [{ ...festa.menu[0], um: "PORZ", distinta: 7, pax: 0 }] }, { prezzo: true }).errore, /PAX: un numero intero/);
  const prePax = generata;
  await w.MEDUZA_SERVIZIO_UI.sincronizza();
  await attendi(() => d.querySelector("#sv-root details.sv-ing"), "ingredienti del piatto nella scheda festa");
  const ing = d.querySelector("#sv-root details.sv-ing");
  assert.match(ing.textContent, /Ingredienti · \d+ prodott. per 12 persone/);
  assert.match(ing.closest(".sv-portate-collegate > li").querySelector("strong").textContent, /Sugo/i);
  assert.match(ing.textContent, /Ingrediente prova/, "e scende fino all'ingrediente");
  await attendi(() => generata !== prePax, "generazione con PAX");
  assert.ok(Math.abs(qtaSugo(generata.righe) - 0.44) < 1e-9, "PAX 3 su 12 coperti = 4 porzioni, come prima");
  await clic("#sv-root [data-sv='stampa']");
  await clic("[data-sv='stampa-cucina']");
  const foglioPax = await attendi(() => el("sv-foglio-fr"));
  const docPax = foglioPax.contentDocument;
  assert.match(docPax.querySelector(".fg-menu h2").textContent, /Menù Mare.*12 coperti/);
  assert.match(docPax.querySelector(".fg-resa").textContent, /4 porzioni · PAX 3/);
  assert.deepEqual([...docPax.querySelectorAll("table.fg-ingredienti")].map(t => t.querySelector(".fg-distinta-riga strong").textContent), [pasta.nome, distinta.nome]);
  const sotto = docPax.querySelector(".fg-sotto table");
  assert.match(sotto.querySelector(".fg-distinta-contesto").textContent, /Preparato per Pasta al sugo/);
  assert.deepEqual([...sotto.querySelectorAll("th[scope='col']")].map(t => t.textContent), ["Ingrediente"]);
  assert.deepEqual([...sotto.querySelectorAll("tbody td")].map(t => t.textContent), ["Ingrediente prova 400 g"]);
  assert.equal(docPax.querySelector(".fg-menu table tbody tr:nth-child(2) td").textContent, "Pasta");
  assert.doesNotMatch(docPax.body.textContent, /Ingredienti dosati|Preparazione completata/);
  assert.match(docPax.querySelector("#fg-stampa").textContent, /Salva PDF/);
  const cucina = await passaAgliOrdini(null, festa.spesa_ospiti, false, "/api/ordini_servizio?id=8&ricette=1");
  assert.equal(cucina.status, 200);
  assert.deepEqual(cucina.j.ricette.map(x => x.id), [7, 9]);
  assert.doesNotMatch(JSON.stringify(cucina.j), /"prezzo"|"p":|Fornitore prova|cliente|acconto/);
  w.dispatchEvent(new w.MessageEvent("message", { data: "chiudi-foglio", source: foglioPax.contentWindow }));
  await clic("#sv-root [data-sv='modifica']");
  assert.ok(el("sv-m-0-pax"), "il campo PAX sta nella riga del piatto");
  assert.equal(el("sv-m-0-pax").value, "3");
  assert.match(d.querySelector("#sv-m-0-misura").textContent, /PAX impostati: 3.*4× ricetta/);
  await clic("[data-sv='annulla']");

  const mixed = await passaAgliOrdini({ ...festa, azione: "ordine", ospiti: 11, sala: { ...festa.sala, coperti: { terra: 10, mare: 0, baby: 1 } }, menu: [
    { distinta: pasta.id, nome: pasta.nome, tipo: "terra", um: "PORZ", pax: 2, q: 1 },
    { distinta: perUnita[0].id, nome: perUnita[0].nome, tipo: "baby", um: "KG", q: 0.2 },
  ] }, null);
  assert.equal(mixed.status, 200);
  await w.MEDUZA_SERVIZIO_UI.sincronizza();
  assert.ok(Math.abs(qtaSugo(generata.righe) - 0.55) < 1e-9, "10 Terra / PAX 2 = 5 porzioni");
  assert.equal(generata.righe.find(r => r.descrizione === "Base a peso").quantita, 0.2, "un solo Baby richiede la sua quota");
  const primaLive = generata;
  await w.MEDUZA_SERVIZIO_UI.sincronizza();
  assert.equal(generata, primaLive, "un aggiornamento senza modifiche non riscrive la lista");
  perUnita[0].righe[0].q = 4;
  await w.MEDUZA_SERVIZIO_UI.sincronizza();
  assert.equal(generata.righe.find(r => r.descrizione === "Base a peso").quantita, 0.4, "la lista aperta segue una modifica della distinta");
  perUnita[0].righe[0].q = 2;
  await w.MEDUZA_SERVIZIO_UI.sincronizza();
  const manc = { descrizione: "Lievito prova", fornitore: distinta.righe[0].forn, unita: "kg", quantita: 0.001, costo: null,
    per: "Pasta · ⚠ quantità mancante nella distinta" };
  lista.push({ ...manc, id: 87, in_ordini_il: o.data }, { ...manc, id: 88, per: "⚠ quantità mancante nella distinta · Pasta" });
  // Un rendering della festa con la risposta reale del backend sul salvataggio non deve duplicare il vecchio segnaposto.
  const sServ = w.MEDUZA_SERVIZIO_UI._stato;
  sServ.ui.spesa = { id: festa.id, righe: lista };
  await clic("[data-sv='stampa']");
  const lievito = () => [...d.querySelectorAll(".sv-spesa-tab td[data-lab='Prodotto']")].filter(td => td.textContent.includes(manc.descrizione));
  assert.equal(lievito().length, 1);
  const giallo = lievito()[0].closest("tr.sv-manca");
  assert.match(giallo.textContent, /Invio precedente/);
  assert.doesNotMatch(giallo.textContent, /quantità mancante nella distinta/);
  const qLievito = giallo.querySelector("[data-sv-q]");
  assert.equal(qLievito.dataset.svQ, "88");
  assert.equal(qLievito.value, "");
  assert.ok(giallo.querySelector("[data-sv-sel]").disabled);
  qLievito.value = "0,25";
  qLievito.dispatchEvent(new w.Event("change", { bubbles: true }));
  await attendi(() => lievito().length === 1 && !lievito()[0].closest("tr").classList.contains("sv-manca"), "quantità salvata nella stessa riga");
  assert.equal(lista.find(r => r.id === 88).quantita, 0.25);
  assert.equal(lista.find(r => r.id === 87).quantita, 0.001, "storico non modificato");
  assert.ok(!lievito()[0].closest("tr").querySelector("[data-sv-sel]").disabled, "dopo la correzione è selezionabile solo la riga corrente");
  if (el("sv-scelta-stampa").hidden) await clic("#sv-stampa");
  await clic("[data-sv='stampa-cucina']");
  const foglioMisto = await attendi(() => el("sv-foglio-fr"));
  const gruppiStampa = [...foglioMisto.contentDocument.querySelectorAll(".fg-menu")];
  assert.deepEqual(gruppiStampa.map(g => [g.querySelector("h2").textContent, g.querySelector(".fg-resa").textContent]),
    [["Menù Terra 10 coperti", "Da preparare: 5 porzioni · PAX 2"], ["Menù Baby 1 coperto", "Da preparare: 0,2 kg"]]);
  w.dispatchEvent(new w.MessageEvent("message", { data: "chiudi-foglio", source: foglioMisto.contentWindow }));
  if (el("sv-scelta-stampa").hidden) await clic("#sv-stampa");
  await clic("[data-sv='stampa-cliente']");
  const foglioCliente = await attendi(() => el("sv-foglio-fr"));
  assert.match(foglioCliente.contentDocument.body.textContent, /Conferma di prenotazione/);
  assert.equal(foglioCliente.contentDocument.querySelector(".fg-ingredienti"), null);
  w.dispatchEvent(new w.MessageEvent("message", { data: "chiudi-foglio", source: foglioCliente.contentWindow }));
  await clic("[data-sv='stato'][data-s='svolta']");
  await attendi(() => festa.stato === "svolta" && d.querySelector("[data-sv='stato'][data-s='confermata']:enabled"));
  await clic("[data-sv='stato'][data-s='confermata']");
  await attendi(() => festa.stato === "confermata" && d.querySelector("[data-sv='stato'][data-s='annullata']:enabled"));
  w.confirm = () => false;
  await clic("[data-sv='stato'][data-s='annullata']");
  assert.equal(festa.stato, "confermata");
  w.confirm = () => true;
  await clic("[data-sv='stato'][data-s='annullata']");
  await attendi(() => festa.stato === "annullata" && el("sv-msg")?.textContent.includes("annullata"));
  assert.equal(d.querySelector("[data-sv='ordini-selezionati']"), null);

  w.MEDUZA_NAV("foodcost");
  await clic("[data-fc='indietro']");
  await clic("#fc-crea summary"); await clic("#fc-crea [data-fc='nuova']");
  scriviFc("fc-nome", "Distinta PAX 1");
  await salvaFc();
  const pax = await attendi(() => distinte.find(x => x.id === 14), "creazione con PAX 1 invariato");
  await attendi(() => el("fc-stato").textContent === "✓ Salvata", "conferma del salvataggio PAX");
  assert.deepEqual([pax.nome, pax.resa_um, pax.resa, pax.persone_per_porzione], ["Distinta PAX 1", "PORZ", 1, 1]);
  assert.equal(el("fc-nome-matita").hidden, false);
  el("fc-nome").click();
  assert.equal(el("fc-nome").readOnly, true, "dopo il primo Salva serve la matitina");
  scriviFc("fc-cerca", bevanda);
  await (await attendi(() => [...d.querySelectorAll("#fc-root [data-opt]")].find(x => x.textContent.includes(fornitoreBevanda)), "bevanda dalle fatture")).click();
  const uBevanda = d.querySelector("[data-fc-in='u'][data-r='0']"), qBevanda = d.querySelector("[data-fc-in='q'][data-r='0']");
  assert.equal(uBevanda.value, "pax");
  assert.equal(qBevanda.value, "1");
  assert.match(el("fc-c-0").textContent, /4,00/);
  cambiaSugo(qBevanda, "4", "input");
  assert.match(el("fc-c-0").textContent, /1,00/, "un litro a 4 € condiviso fra 4 persone");
  cambiaSugo(uBevanda, "l", "change");
  cambiaSugo(qBevanda, "0,5", "input");
  assert.match(el("fc-c-0").textContent, /2,00/, "resta possibile indicare la quantità fisica");
  cambiaSugo(uBevanda, "pax", "change");
  cambiaSugo(qBevanda, "4", "input");
  await salvaFc();
  await attendi(() => pax.righe[0]?.u === "pax" && el("fc-stato").textContent === "✓ Salvata", "salvataggio PAX della bevanda");
  assert.equal(FC.fabbisogno(14, 4).righe[0].quantita, 1, "nei fabbisogni 4 porzioni richiedono 1 litro, non 4");

  // D-328: la stessa distinta può servire gruppi diversi; gli ingredienti restano proporzionati al menù di ciascuno.
  const lotto = { id: 20, nome: "Preparato 20 PAX", sezione: "Festa 14/12", versione: 1, resa: 1, resa_um: "PORZ", persone_per_porzione: 20,
    righe: [{ t: "dis", id: distinta.id, nome: "Sugo", q: 10, u: "porz" }] };
  distinte.push(lotto);
  await FC.assicuraDistinte(true);
  assert.equal(FC.misuraServizio(lotto.id, 20, { q: 1 }).fattore, 1);
  assert.equal(FC.misuraServizio(lotto.id, 40, { q: 1 }).fattore, 2);
  assert.equal(FC.misuraServizio(lotto.id, 1, { q: 1 }).fattore, 0.05);
  assert.equal(FC.misuraServizio(distinta.id, 10, { q: 1 }).fattore, 1, "non si perde la resa tecnica delle ricette esistenti");
  w.MEDUZA_NAV("servizio"); await clic("#sv-root [data-sv='nuovo']");
  const pannello = k => d.querySelector("[data-sv-menu-form='" + k + "']");
  assert.deepEqual([...d.querySelectorAll("[data-sv-menu-form] summary > b")].map(x => x.textContent), ["Menù Terra", "Menù Mare", "Menù Baby", "Menù unico"]);
  assert.equal(pannello("alpha"), null, "Alpha non è un pannello preimpostato");
  for (const k of ["terra", "mare", "baby"]) {
    assert.equal(pannello(k).open, false);
    assert.match(pannello(k).querySelector("summary").textContent, /Vuoto/);
  }
  for (const k of ["terra", "mare", "baby", "comune"]) {
    const croce = el("sv-rimuovi-menu-" + k);
    assert.equal(croce.textContent, "×");
    assert.equal(croce.parentElement, pannello(k).parentElement, "la × resta accessibile a pannello chiuso");
    assert.ok(!pannello(k).contains(croce), "la × è separata dall’espansione del pannello");
  }
  assert.equal(el("sv-tipo-scelta"), null);
  imposta("data", "2026-12-14"); imposta("titolo", "Festa pannelli");
  scriviFc("sv-oc", "22"); scriviFc("sv-op", "22");
  pannello("terra").open = true;
  scriviFc("sv-nome-menu-terra", "Menu del 14 dicembre"); scriviFc("sv-cop-terra", "20");
  imposta("pick-terra", "Festa 14/12 · Preparato 20 PAX");
  await clic("[data-sv='aggiungi-menu'][data-k='terra']");
  assert.equal(pannello("terra").open, true);
  assert.match(pannello("terra").querySelector("summary").textContent, /Menu del 14 dicembre.*20 PAX.*1 portata/);
  assert.match(pannello("terra").querySelector(".sv-misura").textContent, /20 · 1× ricetta per 20 PAX/);
  scriviFc("sv-cop-terra", "40");
  assert.match(pannello("terra").querySelector(".sv-misura").textContent, /2× ricetta per 40 PAX/);
  scriviFc("sv-cop-terra", "20");
  await clic("#sv-aggiungi-menu"); scriviFc("sv-nuovo-menu-nome", "Alpha");
  await clic("[data-sv='conferma-nuovo-menu']");
  const alpha = d.querySelector("[data-sv-menu-form^='extra-']").dataset.svMenuForm;
  assert.ok(pannello(alpha).open);
  scriviFc("sv-cop-" + alpha, "1");
  const gruppo = [...el("sv-pick-l").options].find(x => x.value.includes("MENÙ · Festa 14/12"));
  assert.ok(gruppo);
  imposta("pick-" + alpha, gruppo.value);
  el("sv-pick-" + alpha).dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.match(pannello(alpha).querySelector(".sv-misura").textContent, /0,05× ricetta per 1 PAX/);
  assert.equal(pannello("terra").querySelectorAll(".sv-riga").length, 1);
  assert.match(el("sv-mp-stato").textContent, /mancano 1/);
  scriviFc("sv-cop-baby", "1");
  assert.match(el("sv-mp-stato").textContent, /22 di 22/);
  await clic("#sv-form [data-sv='salva']");
  await attendi(() => festa.titolo === "Festa pannelli" && el("sv-msg")?.textContent.includes("Festa salvata"), "salvataggio menù con Alpha");
  assert.deepEqual(festa.sala.coperti, { terra: 20, mare: 0, baby: 1, [alpha]: 1 });
  assert.deepEqual(festa.menu.map(r => [r.tipo, r.distinta, r.pax]), [["terra", 20, undefined], [alpha, 20, undefined]]);
  const vecchioClient = await passaAgliOrdini({ ...festa, azione: "ordine", sala: { coperti: { terra: 21, mare: 0, baby: 1 } } }, null);
  assert.equal(vecchioClient.status, 409, "un client vecchio non sovrascrive i coperti Alpha");
  await clic("[data-sv='apri-spesa']");
  await attendi(() => generata.id === festa.id && el("sv-seleziona-tutti"), "lista della nuova festa");
  const sugoTerra = generata.righe.find(r => r.per.includes("Menu del 14 dicembre")), sugoAlpha = generata.righe.find(r => r.per.includes("Alpha"));
  assert.ok(Math.abs(sugoTerra.quantita - 1.1) < 1e-9, "20 coperti per 20 PAX: le quantità della distinta restano quelle del lotto");
  assert.ok(Math.abs(sugoAlpha.quantita - 0.055) < 1e-9, "Alpha a un coperto usa solo un ventesimo del lotto");
  await clic("#sv-stampa"); await clic("[data-sv='stampa-cucina']");
  const foglioPannelli = await attendi(() => el("sv-foglio-fr"));
  const tabellaPannelli = [...foglioPannelli.contentDocument.querySelectorAll(".fg-menu")];
  assert.deepEqual(tabellaPannelli.map(g => g.querySelector("h2").textContent), ["Menù Terra · Menu del 14 dicembre 20 coperti", "Menù Alpha 1 coperto"]);
  assert.deepEqual(tabellaPannelli.map(g => g.querySelector(".fg-sotto tbody .fg-grammi").textContent), ["1000 g", "50 g"]);
  w.dispatchEvent(new w.MessageEvent("message", { data: "chiudi-foglio", source: foglioPannelli.contentWindow }));

  await clic("[data-sv='modifica']");
  await clic("#sv-aggiungi-menu");
  assert.equal(d.activeElement, el("sv-nuovo-menu-nome"));
  await clic("[data-sv='conferma-nuovo-menu']");
  assert.match(el("sv-nuovo-menu-errore").textContent, /Scrivi un nome/);
  scriviFc("sv-nuovo-menu-nome", " tErRa ");
  await clic("[data-sv='conferma-nuovo-menu']");
  assert.match(el("sv-nuovo-menu-errore").textContent, /già in uso/);
  scriviFc("sv-nuovo-menu-nome", " Vegetariano ");
  el("sv-nuovo-menu-nome").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  const extraDiversiDaAlpha = () => [...d.querySelectorAll("[data-sv-menu-form^='extra-']")].map(p => p.dataset.svMenuForm).filter(k => k !== alpha);
  const [personalizzato] = extraDiversiDaAlpha();
  assert.equal(pannello(personalizzato).open, true);
  assert.equal(d.activeElement, el("sv-cop-" + personalizzato));
  assert.equal(pannello(personalizzato).querySelector("summary b").textContent, "Vegetariano");
  scriviFc("sv-cop-baby", "0"); scriviFc("sv-cop-" + personalizzato, "1");
  scriviFc("sv-mp-terra", "40"); scriviFc("sv-mp-" + alpha, "25"); scriviFc("sv-mp-" + personalizzato, "27");
  imposta("pick-" + personalizzato, "Festa 14/12 · Preparato 20 PAX");
  await clic("[data-sv='aggiungi-menu'][data-k='" + personalizzato + "']");
  assert.match(pannello(personalizzato).querySelector(".sv-misura").textContent, /0,05× ricetta per 1 PAX/);
  assert.match(el("sv-mp-stato").textContent, /22 di 22/);
  let confermaMenu;
  w.confirm = testo => { confermaMenu = testo; return false; };
  await clic("#sv-rimuovi-menu-" + personalizzato);
  assert.match(confermaMenu, /Vegetariano[\s\S]*1 portata, 1 coperto assegnato[\s\S]*ordini già inviati restano invariati/);
  assert.ok(pannello(personalizzato), "annullare la conferma mantiene il menù");
  await clic("#sv-aggiungi-menu"); scriviFc("sv-nuovo-menu-nome", "Bozza da rimuovere");
  await clic("[data-sv='conferma-nuovo-menu']");
  const bozzaMenu = extraDiversiDaAlpha().find(k => k !== personalizzato);
  await clic("#sv-rimuovi-menu-" + bozzaMenu);
  assert.equal(pannello(bozzaMenu), null);
  scriviFc("sv-nome-menu-" + personalizzato, "Vegetariano speciale");
  assert.match(el("sv-m-0-tipo").querySelector("option[value='" + personalizzato + "']").textContent, /Vegetariano speciale/);
  const primaSpesaPersonalizzata = generata;
  await clic("[data-sv='salva']");
  await attendi(() => el("sv-msg")?.textContent.includes("Festa salvata") && generata !== primaSpesaPersonalizzata, "salvataggio menù personalizzato e spesa live");
  assert.equal(festa.sala.nomi_menu[personalizzato], "Vegetariano speciale");
  assert.ok(!Object.hasOwn(festa.sala.nomi_menu, bozzaMenu));
  assert.equal(festa.sala.prezzi[personalizzato], 27);
  assert.equal(SV.economia(festa).totale, 852);
  assert.ok(Math.abs(generata.righe.find(r => r.per.includes("Vegetariano speciale")).quantita - 0.055) < 1e-9);
  const moduloVecchio = await passaAgliOrdini({ ...festa, azione: "ordine" }, festa.spesa_ospiti);
  assert.equal(moduloVecchio.status, 409);
  const solaSala = await passaAgliOrdini({ ...festa, azione: "ordine", menu_personalizzati: true, sala: { ...festa.sala, prezzi: { [personalizzato]: 1 } } }, festa.spesa_ospiti, false);
  assert.equal(solaSala.status, 200);
  assert.equal(solaSala.j.ordini[0].sala.prezzi, undefined);
  assert.equal(festa.sala.prezzi[personalizzato], 27);
  if (el("sv-scelta-stampa").hidden) await clic("#sv-stampa");
  await clic("[data-sv='stampa-cucina']");
  const foglioExtra = await attendi(() => el("sv-foglio-fr"));
  const extraStampato = [...foglioExtra.contentDocument.querySelectorAll(".fg-menu")].find(g => g.querySelector("h2").textContent === "Menù Vegetariano speciale 1 coperto");
  assert.ok(extraStampato);
  assert.equal(extraStampato.querySelector(".fg-sotto tbody .fg-grammi").textContent, "50 g");
  w.dispatchEvent(new w.MessageEvent("message", { data: "chiudi-foglio", source: foglioExtra.contentWindow }));
  await clic("[data-sv='modifica']");
  assert.equal(el("sv-nome-menu-" + personalizzato).value, "Vegetariano speciale");
  assert.equal(el("sv-cop-" + personalizzato).value, "1");

  const acquistiInviati = JSON.stringify(inviate), listaPrimaRimozione = generata;
  w.confirm = testo => { confermaMenu = testo; return true; };
  await clic("#sv-rimuovi-menu-" + personalizzato);
  assert.equal(pannello(personalizzato), null);
  assert.equal(festa.sala.nomi_menu[personalizzato], "Vegetariano speciale", "la × modifica solo la bozza");
  assert.match(el("sv-mp-stato").textContent, /mancano 1/);
  await clic("[data-sv='salva']");
  assert.match(el("sv-esito").textContent, /devono essere 22/);
  scriviFc("sv-cop-terra", "21");
  await clic("#sv-rimuovi-menu-mare");
  await clic("#sv-rimuovi-menu-comune");
  assert.equal(pannello("mare"), null);
  assert.equal(pannello("comune"), null);
  assert.equal(el("sv-m-0-tipo").querySelector("option[value='mare'], option[value='']"), null);
  await clic("[data-sv='salva']");
  await attendi(() => el("sv-msg")?.textContent.includes("Festa salvata") && generata !== listaPrimaRimozione, "salvataggio rimozioni e ricalcolo della spesa");
  assert.deepEqual(festa.sala.menu_rimossi, ["mare", "comune"]);
  assert.ok(!Object.hasOwn(festa.sala.nomi_menu, personalizzato));
  assert.ok(!Object.hasOwn(festa.sala.prezzi, personalizzato));
  assert.ok(!generata.righe.some(r => r.per.includes("Vegetariano speciale")));
  assert.equal(JSON.stringify(inviate), acquistiInviati, "la rimozione non ritira gli ordini già inviati");
  const { menu_rimossi, ...salaVecchia } = festa.sala;
  const vecchioSalvataggio = await passaAgliOrdini({ ...festa, azione: "ordine", menu_personalizzati: true, sala: salaVecchia }, festa.spesa_ospiti);
  assert.equal(vecchioSalvataggio.status, 409, "un modulo precedente non fa ricomparire i pannelli rimossi");
  await clic("[data-sv='modifica']");
  assert.equal(pannello("mare"), null);
  assert.equal(pannello("comune"), null);
  el("sv-menu-ripristina").open = true;
  await clic("#sv-ripristina-menu-mare");
  assert.ok(pannello("mare").open);
  assert.equal(el("sv-cop-mare").value, "");
  assert.match(pannello("mare").querySelector("summary").textContent, /Vuoto/);
  await clic("#sv-rimuovi-menu-" + alpha);
  assert.match(confermaMenu, /Alpha[\s\S]*1 portata, 1 coperto assegnato/);
  assert.equal(pannello(alpha), null);
  scriviFc("sv-cop-terra", "22");
  const primaRimozioneAlpha = generata;
  await clic("[data-sv='salva']");
  await attendi(() => el("sv-msg")?.textContent.includes("Festa salvata") && generata !== primaRimozioneAlpha, "rimozione del pannello con portate");
  assert.deepEqual(festa.sala.menu_rimossi, ["comune"]);
  assert.deepEqual(festa.menu.map(r => r.tipo), ["terra"]);
  if (el("sv-scelta-stampa").hidden) await clic("#sv-stampa");
  await clic("[data-sv='stampa-cucina']");
  const foglioRidotto = await attendi(() => el("sv-foglio-fr"));
  assert.deepEqual([...foglioRidotto.contentDocument.querySelectorAll(".fg-menu h2")].map(h => h.textContent), ["Menù Terra · Menu del 14 dicembre 22 coperti"]);
  w.dispatchEvent(new w.MessageEvent("message", { data: "chiudi-foglio", source: foglioRidotto.contentWindow }));

  // La scorciatoia nel menù apre la stessa spesa, senza salvare un modulo invariato.
  await clic("#sv-apri-spesa");
  const spesaInTesta = el("sv-apri-spesa").innerHTML;
  await clic("[data-sv='modifica']");
  assert.equal(el("sv-menu-spesa").innerHTML, spesaInTesta);
  assert.ok(el("sv-menu-spesa").closest(".sv-menu-editor"));
  const primaScorciatoia = salvataggiFesta;
  w.confirm = () => { assert.fail("Un modulo invariato non chiede conferma"); };
  await clic("#sv-menu-spesa");
  await attendi(() => d.activeElement?.id === "sv-spesa-titolo" && el("sv-lista-titolo"), "la scorciatoia apre la lista esistente");
  assert.equal(salvataggiFesta, primaScorciatoia);
  assert.equal(el("sv-apri-spesa").getAttribute("aria-expanded"), "true");

  await clic("[data-sv='modifica']");
  scriviFc("sv-op", "24");
  await clic("#sv-menu-spesa");
  assert.match(el("sv-esito").textContent, /devono essere 24/);
  assert.equal(d.activeElement.id, "sv-esito");
  scriviFc("sv-cop-terra", "24");
  const spesaPrimaDelSalvataggio = generata;
  let confermaSpesa;
  w.confirm = testo => { confermaSpesa = testo; return false; };
  await clic("#sv-menu-spesa");
  assert.match(confermaSpesa, /Salvare la festa e aprire la lista/);
  assert.equal(el("sv-cop-terra").value, "24", "annullando restano i dati non salvati");
  assert.equal(salvataggiFesta, primaScorciatoia);
  assert.equal(generata, spesaPrimaDelSalvataggio);
  w.confirm = () => true;
  rifiutaSalvataggioFesta = true;
  await clic("#sv-menu-spesa");
  await attendi(() => el("sv-esito")?.textContent.includes("Salvataggio rifiutato"), "errore di salvataggio in modifica");
  assert.equal(el("sv-cop-terra").value, "24");
  assert.equal(generata, spesaPrimaDelSalvataggio);
  rifiutaSalvataggioFesta = false;
  await clic("#sv-menu-spesa");
  await attendi(() => d.activeElement?.id === "sv-spesa-titolo" && generata.ospiti === 24, "la scorciatoia apre la lista aggiornata dopo il salvataggio");
  assert.equal(festa.sala.coperti.terra, 24);
  assert.ok(Math.abs(qtaSugo(generata.righe) - 1.32) < 1e-9);
  assert.equal(salvataggiFesta, primaScorciatoia + 2);

  // Un Alpha compilato prima della correzione conserva tutte le informazioni e resta modificabile.
  festa.sala.coperti = { ...festa.sala.coperti, terra: 23, alpha: 1 };
  festa.sala.nomi_menu = { ...festa.sala.nomi_menu, alpha: "Storico" };
  festa.sala.prezzi = { ...festa.sala.prezzi, alpha: 30 };
  festa.menu.push({ nome: lotto.nome, distinta: lotto.id, tipo: "alpha", um: "PORZ", q: 1 });
  await clic("[data-sv='modifica']");
  assert.equal(el("sv-cop-alpha").value, "1");
  assert.equal(el("sv-mp-alpha").value, "30");
  assert.equal(el("sv-nome-menu-alpha").value, "Storico");
  assert.match(pannello("alpha").querySelector(".sv-misura").textContent, /0,05× ricetta per 1 PAX/);
  const leggibileDalloStaff = await passaAgliOrdini(null, festa.spesa_ospiti, false);
  assert.equal(leggibileDalloStaff.j.ordini[0].alpha_storico, true);
  assert.equal(leggibileDalloStaff.j.ordini[0].sala.prezzi, undefined);
  const firmaStorica = SV.firmaMenu(festa), salvaStorico = salvataggiFesta;
  await clic("[data-sv='salva']");
  await attendi(() => salvataggiFesta > salvaStorico && el("sv-msg")?.textContent.includes("Festa salvata") && !w.MEDUZA_SERVIZIO_UI._stato.ui.generando, "salvataggio festa con Alpha storico");
  assert.equal(SV.firmaMenu(festa), firmaStorica);
  assert.equal(festa.sala.prezzi.alpha, 30);
  assert.ok(Math.abs(generata.righe.find(r => r.per.includes("Alpha · Storico")).quantita - 0.055) < 1e-9);
  await clic("[data-sv='modifica']");
  await clic("#sv-rimuovi-menu-alpha");
  assert.equal(pannello("alpha"), null);
  assert.equal(el("sv-ripristina-menu-alpha"), null, "Alpha storico non torna tra i pannelli da ripristinare");

  // Anche se resta solo il prezzo privato, una modifica dello staff non lo azzera.
  festa.menu = festa.menu.filter(r => r.tipo !== "alpha");
  delete festa.sala.nomi_menu.alpha;
  festa.sala.coperti = { ...festa.sala.coperti, terra: 24, alpha: 0 };
  const soloPrezzo = await passaAgliOrdini(null, festa.spesa_ospiti, false);
  const salaStaff = soloPrezzo.j.ordini[0].sala;
  assert.equal(soloPrezzo.j.ordini[0].alpha_storico, true);
  assert.equal(salaStaff.prezzi, undefined);
  const staffSalva = await passaAgliOrdini({ ...festa, azione: "ordine", sala: salaStaff, menu_personalizzati: true }, festa.spesa_ospiti, false);
  assert.equal(staffSalva.status, 200);
  assert.equal(festa.sala.prezzi.alpha, 30);

  // D-341: una distinta composta rimane un solo elemento nella festa, ma espone
  // le sue portate, ciascuna con il proprio PAX e le quantità già scalate.
  const antipasto = { id: 80, nome: "Antipasto prova", sezione: "Portate prova", resa: 1, resa_um: "PORZ", persone_per_porzione: 4,
    righe: [{ t: "man", nome: "Pomodori G 250\nRid DDT n. 14", q: 40, u: "g", um: "KG" }] };
  const primo = { id: 81, nome: "Primo prova", sezione: "Portate prova", resa: 2, resa_um: "PORZ", persone_per_porzione: 3,
    righe: [{ t: "man", nome: "Riso Scadenza 01/01/2027", q: 0.1, u: "kg", um: "KG" }] };
  const composto = { id: 82, nome: "Menù aziendale prova", sezione: "Menù composti prova", resa: 1, resa_um: "PORZ", persone_per_porzione: 1,
    righe: [{ t: "dis", id: antipasto.id, nome: antipasto.nome, q: 4, u: "pax" }, { t: "dis", id: primo.id, nome: primo.nome, q: 0.25, u: "porz" },
      { t: "man", nome: "Sale di prova", q: 1, u: "g", um: "KG" }] };
  distinte.push(antipasto, primo, composto);
  await FC.assicuraDistinte(true);
  const scala = FC.misuraServizio(composto.id, 12, { q: 1 });
  const portate = FC.portateServizio(composto.id, scala.fattore);
  assert.deepEqual(Array.from(portate, p => [p.paxRicetta, p.paxRiga, p.q]), [[4, 4, 3], [6, null, 3]]);
  assert.deepEqual(Array.from(portate, p => p.q), Array.from(FC.ingredienti(composto.id, scala.q).filter(p => p.preparato), p => p.q));
  await clic("[data-sv='annulla']");
  await clic("[data-sv='elenco']");
  await clic("[data-sv='nuovo']");
  imposta("data", "2026-12-14"); imposta("titolo", "Festa con menù composto");
  scriviFc("sv-oc", "12"); scriviFc("sv-op", "12");
  pannello("terra").open = true;
  scriviFc("sv-cop-terra", "12");
  imposta("pick-terra", "Menù composti prova · Menù aziendale prova");
  await clic("[data-sv='aggiungi-menu'][data-k='terra']");
  const portateVisibili = () => [...d.querySelectorAll(".sv-portate-collegate > li")];
  assert.equal(pannello("terra").querySelectorAll(".sv-riga").length, 1);
  assert.ok(!pannello("terra").querySelector(".sv-portata-opzioni").open);
  assert.equal(portateVisibili().length, 2);
  assert.match(portateVisibili()[0].textContent, /Antipasto prova.*Ricetta per 4 PAX.*PAX per unità nel menù Food cost: 4.*3 porzioni/);
  assert.match(portateVisibili()[1].textContent, /Primo prova.*Ricetta per 6 PAX.*3 porzioni/);
  scriviFc("sv-cop-terra", "8");
  assert.ok(portateVisibili().every(li => /Da preparare: 2 porzioni per 8 PAX del menù/.test(li.textContent)));
  scriviFc("sv-cop-terra", "12");
  await clic("[data-sv='salva']");
  await attendi(() => festa.titolo === "Festa con menù composto" && !el("sv-form"), "salvataggio della festa con menù composto");
  assert.deepEqual(festa.menu.map(r => r.distinta), [composto.id]);
  assert.equal(portateVisibili().length, 2);
  assert.ok(portateVisibili().every(li => /Da preparare: 3 porzioni per 12 PAX del menù/.test(li.textContent)));
  const attiva = await attendi(() => d.activeElement === el("sv-menu-titolo") && d.activeElement, "focus sul menù salvato");
  assert.equal(attiva.textContent, "Menù");
  const ingPortate = portateVisibili().map(li => li.querySelector("details.sv-ing"));
  assert.ok(ingPortate.every(e => e && !e.open));
  ingPortate[0].querySelector("summary").click();
  assert.ok(ingPortate[0].open && !ingPortate[1].open);
  assert.match(ingPortate[0].querySelector("ul").textContent, /Pomodori/);
  assert.doesNotMatch(ingPortate[0].querySelector("ul").textContent, /Riso/);
  ingPortate[1].querySelector("summary").click();
  assert.match(ingPortate[1].querySelector("ul").textContent, /Riso/);
  await clic("#sv-stampa"); await clic("[data-sv='stampa-cucina']");
  const docMenu = (await attendi(() => el("sv-foglio-fr"))).contentDocument;
  assert.doesNotMatch(docMenu.body.textContent, /Rid DDT|Scadenza|Quantità|Unità/i);
  assert.match(docMenu.body.textContent, /Pomodori G 250 120 g/);
  assert.match(docMenu.body.textContent, /Riso 150 g/);
  assert.deepEqual(errori, []);
  console.log("FOOD COST/SALA OK — creazione, modifica, coperti e fabbisogno per menù, Ordini/Consegne, riservatezza e stampa");
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(async () => { await pausa(100); w.close(); });