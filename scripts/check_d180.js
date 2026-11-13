#!/usr/bin/env node
/* MEDUZA · check_d180.js — unita' nella scheda, «Modificati a mano», benchmark sempre cliccabile, «Scegli benchmark» (D-180, 26/10).
 *
 *   python scripts/seed.py && node scripts/check_d180.js     (dati sintetici, nessun DB)
 *
 * Sull'app vera in JSDOM, Articoli:
 *  1. l'unita' di misura si cambia dalla scheda dell'articolo (stessa richiesta e stessa memoria di Non classificato);
 *  2. in «Unita' di misura mancante» le voci gia' scelte escono dall'elenco e stanno in «Modificati a mano», chiusa, che si apre al clic;
 *  3. il benchmark si apre sempre: anche se il prodotto che lo fa non e' stato comprato nel periodo (la scheda si apre sui 12 mesi);
 *  4. «Scegli benchmark»: sopra il gruppo/zona e nella scheda, un prodotto del confronto fa da benchmark (suo minimo 12 mesi), si cambia e si toglie;
 *  5. l'API: permesso, forma della chiave, transazione con registro, cancellazione con null; lo schema.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.join(__dirname, "..");
const file = path.join(ROOT, "dist", "meduza-cruscotto.html");
if (!fs.existsSync(file)) { console.error("manca dist/meduza-cruscotto.html: python scripts/seed.py"); process.exit(1); }
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

const ZND = "Categoria non riconosciuta";
let html = fs.readFileSync(file, "utf8");
html = html.replace(/var DATA = (\{.*\});\s*$/m, (_, j) => {
  const DATA = JSON.parse(j);
  const MC = require(path.join(ROOT, "config", "merceologia.json")).macro;
  const fine = DATA.meta.periodo.a;
  const giorno = g => { const d = new Date(fine + "T12:00:00"); d.setDate(d.getDate() - g); return d.toISOString().slice(0, 10); };
  /* via ogni riga del seed senza unita': gli elenchi devono contenere solo le nostre */
  for (const f of DATA.acquisti) f.righe = f.righe.filter(r => !/^(|N\/?D)$/i.test(String(r.unita == null ? "" : r.unita).trim()));
  let nf = 0;
  const compra = (g, forn, desc, cat, sub, unita, p, qty, extra) => DATA.acquisti.push({ numero: "X" + (++nf), data: giorno(g),
    idSdi: "SDI-X-" + nf, fornitore: forn, totale: p * qty,
    righe: [Object.assign({ prodotto: desc, descrizione: desc, categoria: cat, sottocategoria: sub, unita, qty,
      prezzo_unitario: p, totale: p * qty }, extra || {})] });
  const PES = ["Pesce", "Molluschi cefalopodi"], FRI = ["Surgelati", "Fritti e panificati surgelati"];
  /* polpo del Senegal: due fornitori. Il piu' basso (9) e' di MARE NOSTRO */
  compra(30, "MARE NOSTRO SRL", "POLPO SENEGAL T6 IQF", ...PES, "KG", 9, 20, { gruppo: "Polpo", zona: "Senegal" });
  compra(10, "PESCA BLU SPA", "POLPO VERACE SENEGAL T5", ...PES, "KG", 11, 20, { gruppo: "Polpo", zona: "Senegal" });
  compra(2, "PESCA BLU SPA", "POLPO VERACE SENEGAL T5", ...PES, "KG", 11.5, 20, { gruppo: "Polpo", zona: "Senegal" });
  /* il minimo e' di 100 giorni fa (fuori dal trimestre, dentro i 6 mesi con cui si misura un prodotto di piu' fornitori, 28/10): il
     prodotto che fa da benchmark non si e' comprato nel periodo */
  compra(100, "SURGELATI ALFA", "PATATE FRITTE 9X9", ...FRI, "KG", 1.5, 50, { gruppo: "Patate fritte" });
  compra(5, "SURGELATI BETA", "PATATE STEAKHOUSE", ...FRI, "KG", 2, 50, { gruppo: "Patate fritte" });
  /* unita' mancante: una nella scheda (mele), una per l'elenco (pere) */
  compra(10, "PROVA UNITA SRL", "MELE GOLDEN", "Ortofrutta", "Frutta", "N/D", 2, 20);
  compra(8, "PROVA UNITA SRL", "PERE ABATE", "Ortofrutta", "Frutta", "ND", 3, 6);
  compra(7, "PROVA UNITA SRL", "KIWI ZESPRI", "Ortofrutta", "Frutta", "", 4, 5);
  /* D-181: NON cibo. Acqua a PZ col litraggio in descrizione, e un materiale senza unita' */
  compra(6, "BEVANDE SPA", "ACQUA NATURALE 1,5L", "Bevande", "Acqua", "PZ", 0.4, 120);
  compra(9, "CARTA SRL", "TOVAGLIOLI 33X33", "Materiali", "Monouso e packaging", "N/D", 0.02, 500);
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, {
    macro: { mappa: Object.assign({}, MC.mappa, { Surgelati: "FOOD" }), ordine: MC.ordine, non_classificato: MC.non_classificato },
    zona_fallback: ZND, zone: { Polpo: ["Senegal", "Mauritania"] } });
  DATA.acquisti.sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  return "var DATA = " + JSON.stringify(DATA) + ";\n";
});

const errori = [], inviati = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errori.push(e.message));
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const noop = () => {};
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
      k === "measureText" ? () => ({ width: 10 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop: noop }) : noop });
    w.Element.prototype.scrollIntoView = noop;
    w.fetch = (url, o) => {
      if (o && o.method === "POST") {
        const b = JSON.parse(o.body); inviati.push(b);
        const j = b.unita_man ? { ok: true, scritto: b.unita_man.map(u => [u.descrizione, u.fornitore, u.unita]) }
          : b.bench_scelti ? { ok: true, scritto: b.bench_scelti.map(x => [x.chiave, x.descrizione, x.fornitore]) } : { ok: false, errore: "non in prova" };
        return Promise.resolve({ status: 200, ok: !!j.ok, json: () => Promise.resolve(j) });
      }
      return Promise.resolve({ status: 404, ok: false, json: () => Promise.resolve({ errore: "non in prova" }) });
    };
  } });
const w = dom.window;
const dopo = ms => new Promise(r => setTimeout(r, ms));

w.addEventListener("load", async () => {
  const D = w.document;
  const txt = el => el ? el.textContent.replace(/\s+/g, " ").trim() : "";
  D.querySelector("#per button[data-k='90']").click();
  D.querySelector("#nav button[data-t='referenze']").click();
  const apriCatena = el => { for (let p = el; p; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true; };
  /* la scheda e' nella finestra di Articoli (merc-srch-N-res) se aperta da li', in quella del body se aperta da fuori */
  const aperte = () => [...D.querySelectorAll(".sa-ov")].filter(o => o.style.display === "block");
  const scheda = () => { const o = aperte()[0]; return o ? o.querySelector(".sa-pan, [id$='-inner']") || o : null; };
  const chiudiScheda = () => { aperte().forEach(o => { const x = o.querySelector(".sa-x"); if (x) x.click(); }); };

  /* ---------------------------------------------------------------- 4. Scegli benchmark sopra la zona */
  const zona = () => [...D.querySelectorAll("details[data-zona]")].find(d => d.dataset.zona === "Senegal" && d.closest("details[data-grp='Polpo']"));
  let z = zona();
  ok(!!z, "Polpo › Senegal c'e' in Articoli");
  if (!z) return fine();
  apriCatena(z);
  let barra = z.querySelector(".rb-bg");
  ok(barra && /Benchmark/.test(txt(barra)) && /9,00 €\/KG/.test(txt(barra)) && /POLPO SENEGAL T6 IQF/.test(txt(barra)) && /MARE NOSTRO/.test(txt(barra))
    && /il più basso/.test(txt(barra)), "sopra la zona: il benchmark è 9,00 €/KG, di MARE NOSTRO, «il più basso» (" + txt(barra) + ")");
  ok(barra && barra.querySelector("button[data-rb-min]") && barra.querySelector("button[data-bn-sc]:not([disabled])"),
    "…con il prodotto cliccabile e il tasto «Scegli benchmark»");
  barra.querySelector("button[data-bn-sc]").click();
  let host = barra.querySelector("[data-bsc-host]");
  const cand = () => [...host.querySelectorAll("button[data-bsc]")];
  ok(host && !host.hidden && cand().length === 2 && /POLPO SENEGAL T6 IQF/.test(txt(cand()[0])) && /POLPO VERACE SENEGAL T5/.test(txt(cand()[1]))
    && cand()[0].classList.contains("on"), "il pannello elenca i 2 prodotti del confronto, dal più economico, e segna quello attuale");
  ok(/9,00/.test(txt(cand()[0])) && /11,00/.test(txt(cand()[1])), "…con il minimo dei 12 mesi di ciascuno (9,00 e 11,00, non l'ultimo 11,50)");
  inviati.length = 0;
  cand()[1].click();
  await dopo(80);
  ok(inviati.length === 1 && inviati[0].bench_scelti && inviati[0].bench_scelti.length === 1
    && /^G¦Pesce|^G¦Molluschi/.test(inviati[0].bench_scelti[0].chiave) && inviati[0].bench_scelti[0].descrizione === "POLPO VERACE SENEGAL T5"
    && inviati[0].bench_scelti[0].fornitore === "PESCA BLU SPA", "un clic salva UNA richiesta {bench_scelti:[{chiave, descrizione, fornitore}]} (" + JSON.stringify(inviati[0]) + ")");
  z = zona();
  ok(z && z.open, "dopo il salvataggio la zona si riapre dov'era");
  barra = z && z.querySelector(".rb-bg");
  ok(barra && /11,00 €\/KG/.test(txt(barra)) && /POLPO VERACE SENEGAL T5/.test(txt(barra)) && /scelto/.test(txt(barra)) && !/il più basso/.test(txt(barra)),
    "il benchmark ora è 11,00 (il minimo 12 mesi del prodotto scelto, non 11,5), «scelto» (" + txt(barra) + ")");
  /* la stessa scelta si legge nella scheda del prodotto */
  const bPolpo = [...z.querySelectorAll("[data-ref-k]")].find(s => /POLPO VERACE SENEGAL T5/.test(txt(s)));
  ok(!!bPolpo, "il polpo verace è in tabella");
  bPolpo.click();
  await dopo(30);
  let sch = scheda();
  ok(sch && /Benchmark scelto a mano/.test(txt(sch.querySelector(".sa-bn"))) && /scelto/.test(txt(sch.querySelector(".sa-bn .sa-tag"))),
    "nella scheda: «Benchmark scelto a mano», tag «scelto» (" + txt(sch && sch.querySelector(".sa-bn")).slice(0, 160) + ")");
  const bScheda = sch && sch.querySelector("button[data-bn-sc]:not([disabled])");
  ok(!!bScheda, "la scheda ha il suo «Scegli benchmark»");
  /* dalla scheda si torna all'automatico */
  bScheda.click();
  host = sch.querySelector("[data-bsc-host]");
  ok(host && !host.hidden && host.querySelector("button[data-bsc-auto]") && host.querySelector("button[data-bsc].on") && /POLPO VERACE/.test(txt(host.querySelector("button[data-bsc].on"))),
    "dalla scheda: il pannello segna il prodotto scelto e offre «Torna al più basso»");
  inviati.length = 0;
  host.querySelector("button[data-bsc-auto]").click();
  await dopo(80);
  ok(inviati.length === 1 && inviati[0].bench_scelti[0].descrizione === null && inviati[0].bench_scelti[0].fornitore === null,
    "«Torna al più basso» manda descrizione e fornitore null");
  sch = scheda();
  const inp9 = sch && sch.querySelector(".sa-bn input");
  ok(sch && /Minimo 12 mesi/.test(txt(sch.querySelector(".sa-bn"))) && /auto/.test(txt(sch.querySelector(".sa-bn .sa-tag"))) && /POLPO SENEGAL T6 IQF/.test(txt(sch.querySelector(".sa-bn-src"))) && inp9 && inp9.placeholder === "9,00",
    "la scheda resta aperta e torna «Minimo 12 mesi», «auto», 9,00 (" + txt(sch && sch.querySelector(".sa-bn")).slice(0, 160) + ")");
  /* dalla scheda si sceglie: e il gruppo lo vede */
  sch.querySelector("button[data-bn-sc]").click();
  inviati.length = 0;
  [...sch.querySelectorAll("button[data-bsc]")][1].click();
  await dopo(80);
  chiudiScheda();
  z = zona(); apriCatena(z);
  ok(z && /11,00 €\/KG/.test(txt(z.querySelector(".rb-bg"))) && /scelto/.test(txt(z.querySelector(".rb-bg"))),
    "scelto dalla scheda: lo vede anche la barra del gruppo (stessa chiave di confronto)");

  /* ---------------------------------------------------------------- 3. il benchmark si apre sempre */
  const patate = () => [...D.querySelectorAll("details[data-grp='Patate fritte']")][0];
  const gp = patate();
  ok(!!gp, "Patate fritte c'è");
  apriCatena(gp);
  const bb = gp.querySelector(".rb-bg [data-rb-min]");
  ok(bb && /PATATE FRITTE 9X9/.test(txt(bb)) && /1,50/.test(txt(gp.querySelector(".rb-bg"))),
    "il benchmark del gruppo è delle patate 9x9, 100 giorni fa: fuori dal trimestre, dentro i 6 mesi");
  bb.click();
  await dopo(30);
  sch = scheda();
  ok(sch && /PATATE FRITTE 9X9/.test(txt(sch.querySelector(".sa-nome"))) && /gli ultimi 12 mesi|ultimi 12 mesi/.test(txt(sch)),
    "…e si apre lo stesso, sui 12 mesi del benchmark, con la nota che lo dice (" + txt(sch && sch.querySelector(".sa-nome")) + ")");
  chiudiScheda();
  /* la riga «min …» nella tabella e quella dentro la scheda */
  const rowSteak = [...gp.querySelectorAll("[data-ref-k]")].find(s => /PATATE STEAKHOUSE/.test(txt(s)));
  ok(!!rowSteak, "le patate steakhouse sono in tabella");
  rowSteak.click();
  await dopo(30);
  sch = scheda();
  const bMin = sch && sch.querySelector("[data-sa-min]");
  ok(bMin && !bMin.disabled, "nella scheda delle steakhouse il benchmark (patate 9x9) è un tasto attivo");
  if (bMin) bMin.click();
  await dopo(30);
  sch = scheda();
  ok(sch && /PATATE FRITTE 9X9/.test(txt(sch.querySelector(".sa-nome"))), "…e apre la scheda del prodotto che lo fa, anche se non comprato nel periodo");
  chiudiScheda();
  const chi = D.querySelector("button.rb-chi[data-rb-min]");
  ok(!!chi, "il «min …» accanto al campo Benchmark delle tabelle è un tasto (data-rb-min), non più un testo");

  /* ---------------------------------------------------------------- 1. l'unita' nella scheda */
  const mele = () => [...D.querySelectorAll("[data-ref-k]")].find(s => /^MELE GOLDEN/.test(txt(s)));
  const m0 = mele();
  ok(!!m0, "le mele golden sono in Articoli (ortofrutta)");
  apriCatena(m0);
  m0.click();
  await dopo(30);
  sch = scheda();
  const box = sch && sch.querySelector("[data-um-box]");
  ok(box && /MELE GOLDEN/.test(txt(box)) && box.querySelector("select[data-umx]") && !/PERE ABATE|KIWI/.test(txt(box)),
    "la scheda delle mele ha «Unità di misura mancante», con solo le sue voci");
  const sel = box && box.querySelector("select[data-umx]");
  inviati.length = 0;
  sel.value = "KG";
  sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  await dopo(80);
  ok(inviati.length === 1 && inviati[0].unita_man && inviati[0].unita_man[0].descrizione === "MELE GOLDEN" && inviati[0].unita_man[0].unita === "KG"
    && inviati[0].unita_man[0].fornitore === "PROVA UNITA SRL", "scegliere KG dalla scheda manda la STESSA richiesta {unita_man:[…]} dell'elenco");
  sch = scheda();
  const box2 = sch && sch.querySelector("[data-um-box] select[data-umx]");
  ok(sch && /mele golden/i.test(txt(sch.querySelector(".sa-nome"))) && box2 && box2.value === "KG" && /Scelta a mano/.test(txt(sch.querySelector("[data-um-box]"))),
    "la scheda resta aperta, la tendina mostra KG e dice «Scelta a mano»");
  ok(/€\/KG|\/KG/.test(txt(sch.querySelector(".sa-px"))), "i prezzi della scheda sono ora in €/KG (" + txt(sch.querySelector(".sa-px")).slice(0, 80) + ")");
  chiudiScheda();

  /* ---------------------------------------------------------------- 2. «Modificati a mano», chiusa */
  const sub = () => D.querySelector("details[data-sub-um]");
  const s0 = sub();
  ok(!!s0, "«Unità di misura mancante» c'è in Non classificato");
  apriCatena(s0);
  s0.dispatchEvent(new w.Event("toggle"));
  await dopo(30);
  const daFare = () => [...s0.querySelectorAll("tr")].filter(tr => tr.querySelector("select[data-ui]"));
  const mod = () => s0.querySelector("details[data-mod='um']");
  ok(!daFare().some(tr => /MELE GOLDEN/.test(txt(tr)) && tr.closest("details[data-mod]") === null), "le mele (già scelte) non sono più nell'elenco da fare");
  ok(daFare().some(tr => /PERE ABATE/.test(txt(tr))) && daFare().some(tr => /KIWI ZESPRI/.test(txt(tr))), "restano da scegliere pere e kiwi");
  ok(mod() && !mod().open && /Modificati a mano · 1/.test(txt(mod().querySelector("summary"))), "«✋ Modificati a mano · 1» è una sezione CHIUSA (" + txt(mod() && mod().querySelector("summary")) + ")");
  ok(mod() && /MELE GOLDEN/.test(txt(mod())) && mod().querySelector("select[data-ui]"), "…con le mele dentro, ancora modificabili");
  ok(!/Assegnate a mano: si possono/.test(txt(s0.querySelector("[data-um-corpo]")).replace(txt(mod()), "")), "non c'è più l'elenco aperto delle assegnate");
  ok(/2 da scegliere, 1 assegnate a mano/.test(txt(s0.querySelector("summary"))), "il titolo dice 2 da scegliere, 1 assegnate a mano");
  /* salvarne un'altra da qui: sparisce dall'elenco e compare nei modificati, che resta chiusa */
  const sp = daFare().find(tr => /PERE ABATE/.test(txt(tr))).querySelector("select[data-ui]");
  inviati.length = 0;
  sp.value = "KG";
  sp.dispatchEvent(new w.Event("change", { bubbles: true }));
  await dopo(100);
  const s1 = sub();
  apriCatena(s1);
  ok(!!s1 && [...s1.querySelectorAll("tr")].filter(tr => tr.querySelector("select[data-ui]") && !tr.closest("details[data-mod]")).every(tr => !/PERE ABATE/.test(txt(tr))),
    "salvata dall'elenco, la voce (pere) sparisce dall'elenco da fare");
  ok(s1.querySelector("details[data-mod='um']") && /Modificati a mano · 2/.test(txt(s1.querySelector("details[data-mod='um'] summary"))) && !s1.querySelector("details[data-mod='um']").open,
    "…e passa in «Modificati a mano · 2», sempre chiusa");
  s1.querySelector("details[data-mod='um']").open = true;
  s1.querySelector("details[data-mod='um']").dispatchEvent(new w.Event("toggle"));
  ok(/PERE ABATE/.test(txt(s1.querySelector("details[data-mod='um']"))), "al clic si apre e mostra anche le pere");

  /* ---------------------------------------------------------------- D-181: «Scegli unità e quantità» su OGNI prodotto */
  const trova = re => [...D.querySelectorAll("[data-ref-k]")].find(e => re.test(txt(e)));
  const apriProd = async re => { const e = trova(re); if (!e) return null; apriCatena(e); e.click(); await dopo(30); return scheda(); };
  const barraAz = sc => sc && sc.querySelector(".sa-az");
  sch = await apriProd(/^POLPO VERACE SENEGAL T5/);
  const uqBtn = () => scheda() && scheda().querySelector("button[data-uq-apri]");
  ok(sch && uqBtn() && /Scegli unità e quantità/.test(txt(uqBtn())) && /⚖️/.test(txt(uqBtn())),
    "il pulsante «⚖️ Scegli unità e quantità» c'è nella scheda di ogni prodotto");
  ok(!barraAz(sch).contains(uqBtn()) && sch.querySelector("[data-sp]").contains(uqBtn()),
    "D-237: sta dentro il pannello «Sposta», non fra i tasti in vista (" + txt(barraAz(sch)) + ")");
  ok(sch.querySelector("[data-sp]").hidden, "…e il pannello «Sposta» è chiuso finché non lo si apre");
  sch.querySelector("[data-sp-apri]").click();
  ok(!sch.querySelector("[data-sp]").hidden, "…si apre dal tasto «Sposta»");
  ok(sch.querySelector("[data-uq]").hidden, "il pannello è chiuso finché non lo si apre");
  uqBtn().click();
  ok(!sch.querySelector("[data-uq]").hidden, "al clic si apre");
  /* D-182: il polpo e' GIA' in KG, e si puo' lo stesso scegliere un'altra unita' e quantita' */
  const pkK = sch.querySelector("[data-uq] [data-pk-box]");
  ok(pkK && !/non c’è nessuna unità o quantità da scegliere/.test(txt(sch.querySelector("[data-uq]"))) && pkK.querySelector("input[data-pk-n]") && pkK.querySelectorAll("button[data-pk]").length >= 1,
    "D-182: un prodotto già in KG ha lo stesso il riquadro con il campo «a mano» (" + txt(pkK).slice(0, 120) + ")");
  const selA = pkK && pkK.querySelector("select[data-pk-a]");
  ok(selA && ![...selA.options].some(o => o.value === "KG") && [...selA.options].some(o => o.value === "PZ") && [...selA.options].some(o => o.value === "LT"),
    "…l'unità di destinazione non offre KG (è già KG) ma unità (pezzi) e litri");
  inviati.length = 0;
  pkK.querySelector("input[data-pk-n]").value = "4";
  selA.value = "PZ";
  pkK.querySelector("button[data-pk-man]").click();
  await dopo(100);
  ok(inviati.length === 1 && inviati[0].peso_man && inviati[0].peso_man[0].unita === "KG" && inviati[0].peso_man[0].kg === 4 && inviati[0].peso_man[0].a === "PZ",
    "…e salva {peso_man} con unità KG, 4, a PZ (" + JSON.stringify(inviati[0]) + ")");
  chiudiScheda();
  /* acqua a PZ: NON cibo, ma si puo' scegliere quantita' e unita' */
  sch = await apriProd(/^ACQUA NATURALE 1,5L/);
  ok(!!sch, "l'acqua (bevanda) si apre dalla sua scheda");
  uqBtn().click();
  let pk = sch.querySelector("[data-uq] [data-pk-box]");
  ok(pk && /resta come in fattura finché non scegli tu/.test(txt(pk)) && pk.querySelectorAll("button[data-pk]").length >= 2 && pk.querySelector("input[data-pk-n]"),
    "bevanda: il riquadro propone i tasti e il campo «a mano»; senza scelta resta come in fattura (non converte da sola)");
  ok(/misurato in PZ/.test(txt(pk)) && /Resta in PZ, come in fattura/.test(txt(pk)), "…e dice che oggi è misurata in PZ");
  inviati.length = 0;
  const btnLT = [...pk.querySelectorAll("button[data-pk]")].find(b => /LT/.test(txt(b)));
  ok(!!btnLT, "…con il tasto del litraggio letto nella descrizione (1,5 LT per PZ)");
  if (btnLT) { btnLT.click(); await dopo(30); }
  chiudiScheda();
  /* materiale senza unita': la tendina c'e' */
  sch = await apriProd(/^TOVAGLIOLI 33X33/);
  uqBtn().click();
  ok(sch.querySelector("[data-uq] [data-um-box] select[data-umx]") && /UNITÀ DI MISURA MANCANTE/.test(txt(sch.querySelector("[data-uq]"))),
    "materiale senza unità: nel pannello c'è «Unità di misura mancante» con la tendina (anche fuori da food e beverage)");
  const sm = sch.querySelector("[data-uq] select[data-umx]");
  inviati.length = 0;
  sm.value = "PZ";
  sm.dispatchEvent(new w.Event("change", { bubbles: true }));
  await dopo(100);
  sch = scheda();
  ok(inviati.length === 1 && inviati[0].unita_man && inviati[0].unita_man[0].descrizione === "TOVAGLIOLI 33X33" && inviati[0].unita_man[0].unita === "PZ",
    "scegliere PZ salva la stessa richiesta {unita_man} anche per un materiale");
  ok(sch && !sch.querySelector("[data-uq]").hidden, "dopo il salvataggio la scheda si ridisegna e il pannello resta aperto");
  chiudiScheda();

  fine();

  function fine() {
    ok(errori.length === 0, "nessun errore JS" + (errori.length ? ": " + errori[0] : ""));
    sezioneApi().then(() => {
      console.log("\n" + (ko ? "✗ " + ko + " su " + n + " falliti" : "✓ " + n + " controlli verdi"));
      process.exit(ko ? 1 : 0);
    }).catch(e => { console.error(e); process.exit(1); });
  }
});

/* ---------------------------------------------------------------- 5. API + schema */
async function sezioneApi() {
  const lib = p => path.join(ROOT, "api", "_lib", p);
  const finto = (f, exp) => { require.cache[f] = { id: f, filename: f, loaded: true, exports: exp }; };
  const query = [], audit = [];
  let sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  let attuale = null;
  const cli = { query: async (sql, v) => {
    query.push([sql.replace(/\s+/g, " ").trim(), v]);
    if (/^SELECT descrizione, fornitore FROM benchmark_scelto/.test(sql.trim())) return { rows: attuale ? [attuale] : [] };
    if (/^SELECT chiave, descrizione, fornitore FROM benchmark_scelto/.test(sql.trim())) return { rows: [{ chiave: "G¦A¦B", descrizione: "D", fornitore: "F" }] };
    return { rows: [] };
  } };
  finto(lib("auth.js"), Object.assign({}, require(lib("auth.js")), {
    config: () => ({ errore: null }), accesso: async () => ({ sess }) }));
  finto(lib("db.js"), Object.assign({}, require(lib("db.js")), { pool: () => cli, transazione: async (p, fn) => fn(cli) }));
  finto(lib("audit.js"), Object.assign({}, require(lib("audit.js")), { scrivi: async (c, t, s, a) => audit.push(a) }));
  delete require.cache[path.join(ROOT, "api", "_rotte", "prezzi_base.js")];
  const H = require(path.join(ROOT, "api", "_rotte", "prezzi_base.js"));
  const chiama = async (method, body) => {
    const res = { statusCode: 0, h: {}, setHeader(k, v) { this.h[k] = v; }, end(b) { this.body = b; } };
    await H({ method, url: "/api/prezzi_base", headers: {}, body: body == null ? undefined : JSON.stringify(body) }, res);
    return { code: res.statusCode, j: res.body ? JSON.parse(res.body) : null };
  };
  const K = "G¦Molluschi cefalopodi¦Polpo¦Senegal¦KG";
  const sc = (d, f, k) => ({ bench_scelti: [{ chiave: k || K, descrizione: d, fornitore: f }] });
  let r = await chiama("GET");
  ok(r.code === 200 && JSON.stringify(r.j.bench_scelti) === JSON.stringify([["G¦A¦B", "D", "F"]]) && r.j.bench_scelti_ok === true,
    "API GET: i benchmark scelti arrivano come [chiave, descrizione, fornitore]");
  sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: false } };
  query.length = 0;
  r = await chiama("POST", sc("POLPO X", "F"));
  ok(r.code === 403 && !query.length, "API: senza il permesso dei benchmark è 403 e non scrive");
  sess = { utente: "prova", locale: "meduza", livello: 2, permessi: { contabili: true, prezzi_base: true } };
  r = await chiama("POST", sc("POLPO X", "F", "senza tipo"));
  ok(r.code === 400, "API: una chiave che non è di un confronto è 400");
  r = await chiama("POST", sc("POLPO X", null));
  ok(r.code === 400, "API: descrizione senza fornitore è 400");
  r = await chiama("POST", { bench_scelti: [{ chiave: K, descrizione: "A", fornitore: "F" }, { chiave: K, descrizione: "B", fornitore: "F" }] });
  ok(r.code === 400, "API: lo stesso confronto due volte è 400");
  query.length = 0; audit.length = 0;
  r = await chiama("POST", sc("POLPO X", "F"));
  const ins = query.find(q => /^INSERT INTO benchmark_scelto/.test(q[0]));
  ok(r.code === 200 && ins && ins[1].join("|") === ["meduza", K, "POLPO X", "F", "prova"].join("|"), "API: si scrive con tenant, chiave, descrizione, fornitore e chi");
  ok(audit.length === 1 && audit[0].entita === "benchmark_scelto" && audit[0].azione === "crea" && audit[0].campi.benchmark.a === "POLPO X (F)",
    "API: una riga di registro, creata");
  attuale = { descrizione: "POLPO X", fornitore: "F" };
  query.length = 0; audit.length = 0;
  r = await chiama("POST", sc("POLPO X", "F"));
  ok(r.code === 200 && audit.length === 0, "API: riscrivere la stessa scelta non sporca il registro");
  r = await chiama("POST", sc(null, null));
  ok(r.code === 200 && query.some(q => /^DELETE FROM benchmark_scelto/.test(q[0])) && audit.length === 1 && audit[0].azione === "cancella"
    && audit[0].campi.benchmark.a === "automatico", "API: null/null cancella e torna «automatico»");
  const sql = fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8");
  ok(/CREATE TABLE IF NOT EXISTS benchmark_scelto \(\s*tenant_id\s+text\s+NOT NULL REFERENCES tenant[^;]*PRIMARY KEY \(tenant_id, chiave\)/s.test(sql),
    "schema.sql: benchmark_scelto con tenant_id e chiave (tenant_id, chiave)");
}
