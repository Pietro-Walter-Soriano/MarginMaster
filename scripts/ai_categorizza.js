#!/usr/bin/env node
/* MEDUZA · scripts/ai_categorizza.js — l'agente AI che smaltisce il NON CLASSIFICATO.
 *
 *   node scripts/ai_categorizza.js                    # tutta la coda, per euro decrescenti
 *   node scripts/ai_categorizza.js --top=200          # solo le 200 forme che pesano piu'
 *   node scripts/ai_categorizza.js --min-euro=50      # ignora il pulviscolo
 *   node scripts/ai_categorizza.js --lotto=50         # forme per chiamata
 *   node scripts/ai_categorizza.js --secco            # non scrive nulla, mostra cosa farebbe
 *
 * PERCHE' ESISTE
 * Le regole a token di `config/merceologia.json` sono scritte a mano e coprono l'82,8% degli
 * euro. Il residuo (4892 forme, 536.000 €) e' una coda lunga: nomi commerciali senza una
 * parola-chiave utile ("CUVEE BLANCHE REGUTA cl. 75", "Subline 118SA White"). Scrivere un
 * token per ognuna e' lavoro umano che non finisce. Un modello di linguaggio invece SA che
 * una cuvee e' uno spumante e che "Subline 118SA" e' un lavabo.
 *
 * DUE COSE CHE QUESTO SCRIPT NON FA, E SONO LE PIU' IMPORTANTI
 *
 * 1. NON scrive token nelle regole. Produce un LESSICO a corrispondenza ESATTA
 *    (`config/lessico_ai.json`): descrizione normalizzata -> categoria. Un token come
 *    "BLANCHE*" agganciherebbe anche cio' che non ho mai visto e produrrebbe falsi positivi
 *    silenziosi; D-015 dice che un falso positivo e' peggio di nessun match. Il lessico e'
 *    deterministico: o la stringa e' identica, o non decide niente. Ripetibile, verificabile,
 *    e una riga sbagliata si corregge cancellando una chiave.
 *
 * 2. NON inventa CLASSI. Le 7 classi (merce, nonfood, utenza, servizio, cespite, finanziario,
 *    tecnica) sono struttura contabile: `merce` finisce nel denominatore del food cost,
 *    `cespite` no. Il modello scegli fra quelle. Le CATEGORIE invece puo' crearle — quello e'
 *    vocabolario descrittivo, e il cliente compra cose che non avevo previsto.
 *
 * Ogni voce del lessico porta con se' `perche`, `confidenza`, `modello`, `quando`: una
 * classificazione che non sa dire perche' non e' verificabile, e su 536.000 € voglio poter
 * chiedere conto di ogni euro. Sotto la soglia di confidenza si resta NON CLASSIFICATO: il
 * dubbio dichiarato vale piu' di una categoria inventata.
 *
 * La cache (`data/reale/ai_cache.json`) e' per forma normalizzata: rilanciare non ricompra
 * nulla, e un'interruzione a metà non perde il lavoro fatto (checkpoint a ogni lotto).
 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const MER = require(path.join(ROOT, "src", "merceologia.js"));

const REALE = require("./_tenant.js").percorsi(require("./_tenant.js").daArgv()).reale;
const morte = (m, c) => { console.error("\n✗ " + m + "\n"); process.exit(c == null ? 1 : c); };
const r2 = n => Math.round(n * 100) / 100;
const E = n => (n == null ? "n/d" : n.toLocaleString("it-IT",
  { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €");

/* ------------------------------------------------------------------- argomenti */
const arg = (k, d) => {
  const a = process.argv.find(x => x.startsWith("--" + k + "="));
  return a ? a.split("=").slice(1).join("=") : d;
};
const TOP = Number(arg("top", 0)) || 0;
const MIN_EURO = Number(arg("min-euro", 0.005));
const LOTTO = Math.max(1, Number(arg("lotto", 45)));
const SECCO = process.argv.includes("--secco");
const CONF_MIN = Number(arg("confidenza", 0.6));

/* -------------------------------------------------------------------- il modello */
/* Stessa API con cui gira l'agente di questa commessa. La chiave sta nel portachiavi
 * del gateway, non qui dentro e non in un file di questo workspace. */
const KEY_FILE = process.env.MEDUZA_AI_KEY_FILE ||
  path.join(process.env.HOME || "/home/pi", ".openclaw", "secrets.json");
const BASE = process.env.MEDUZA_AI_BASE || "https://api.servicesessentials.ibm.com/v1/messages";
const MODELLO = process.env.MEDUZA_AI_MODEL || "claude-opus-5";

function chiave() {
  if (process.env.MEDUZA_AI_KEY) return process.env.MEDUZA_AI_KEY;
  if (!fs.existsSync(KEY_FILE)) morte("manca il portachiavi " + KEY_FILE +
    "\n  oppure passa la chiave in MEDUZA_AI_KEY");
  const s = JSON.parse(fs.readFileSync(KEY_FILE, "utf8"));
  const k = s && s.providers && s.providers.ibm && (s.providers.ibm.key1 || s.providers.ibm.key2);
  if (!k) morte("nel portachiavi non trovo providers.ibm.key1");
  return k;
}
const API_KEY = chiave();

/** Una chiamata, con ritentativi. Un 429 o un 5xx non e' un errore di classificazione:
 *  e' rete. Ritento con attesa crescente; se non passa, il lotto resta non deciso e si
 *  vede nel resoconto — non lo dichiaro classificato per non avere buchi nel log. */
async function interroga(sistema, utente, tentativi) {
  const max = tentativi == null ? 4 : tentativi;
  let ultimo = null;
  for (let i = 0; i < max; i++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 180000);
      const res = await fetch(BASE, {
        method: "POST", signal: ctrl.signal,
        headers: { "x-api-key": API_KEY, "anthropic-version": "2023-06-01",
          "content-type": "application/json" },
        body: JSON.stringify({ model: MODELLO, max_tokens: 16000,
          system: sistema, messages: [{ role: "user", content: utente }] }),
      });
      clearTimeout(t);
      const body = await res.text();
      if (!res.ok) { ultimo = "HTTP " + res.status + " " + body.slice(0, 200); }
      else {
        const j = JSON.parse(body);
        /* La risposta puo' contenere blocchi `thinking`: il testo utile e' la
           concatenazione dei soli blocchi di tipo `text`. */
        const testo = (j.content || []).filter(b => b.type === "text")
          .map(b => b.text).join("\n").trim();
        if (testo) return testo;
        ultimo = "risposta senza blocchi di testo";
      }
    } catch (e) { ultimo = e.name === "AbortError" ? "timeout 180s" : String(e.message || e); }
    if (i < max - 1) await new Promise(r => setTimeout(r, 2000 * Math.pow(2, i)));
  }
  throw new Error(ultimo || "chiamata fallita");
}

/** Il modello a volte incornicia il JSON in prosa o in un blocco markdown.
 *  Estraggo dal primo `[` al `]` bilanciato: piu' robusto di una regex, e se non
 *  c'e' JSON valido preferisco fallire il lotto che indovinare. */
function estraiJson(t) {
  const i = t.indexOf("[");
  if (i < 0) throw new Error("nessun array JSON nella risposta");
  let liv = 0, dentro = false, esc = false;
  for (let j = i; j < t.length; j++) {
    const c = t[j];
    if (dentro) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') dentro = false; continue; }
    if (c === '"') dentro = true;
    else if (c === "[" || c === "{") liv++;
    else if (c === "]" || c === "}") { liv--; if (liv === 0) return JSON.parse(t.slice(i, j + 1)); }
  }
  throw new Error("array JSON non chiuso");
}

/* ---------------------------------------------------------------- inventario L0 */
const merceo = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "merceologia.json"), "utf8"));
const CLASSI = Object.keys(merceo.classi);
/* Le macro ammesse sono quelle del config (D-079: ATTREZZATURE E MATERIALI, MARKETING E
 * COMUNICAZIONE), non un elenco scritto qui: un elenco a parte resterebbe indietro al primo
 * cambio, e il modello proporrebbe una macro che il cruscotto non conosce. */
const MACRO_NC = (merceo.macro && merceo.macro.non_classificato) || "NON CLASSIFICATO";
const MACRO_VAL = ((merceo.macro && merceo.macro.ordine) || ["FOOD", "BEVERAGE", "FORNITURE GENERALI"]).filter(m => m !== MACRO_NC);
const MAC_AM = "ATTREZZATURE E MATERIALI", MAC_MK = "MARKETING E COMUNICAZIONE";

/* Inventario di cio' che ESISTE GIA'. Va passato al modello per intero: senza questo
 * creerebbe "Prodotti ittici" accanto a "Pesce" e spaccherebbe l'aggregato in due
 * fette che il cruscotto mostra separate. Il vincolo forte e': RIUSA se puoi. */
const inventario = (() => {
  const m = new Map();
  for (const r of merceo.regole) {
    const k = r.categoria;
    const c = m.get(k) || { categoria: k, classe: r.classe, subs: new Set() };
    if (r.sottocategoria) c.subs.add(r.sottocategoria);
    m.set(k, c);
  }
  return [...m.values()];
})();
const CAT_NOTE = new Set(inventario.map(c => c.categoria));
const MACRO_MAPPA = (merceo.macro && merceo.macro.mappa) || {};

const SISTEMA = [
  "Sei il classificatore merceologico del controllo di gestione di un ristorante-lido italiano",
  "(6 centri: ristorante, pizzeria, lido, feste, DJ set, bar). Ricevi descrizioni di righe di",
  "fatture d'acquisto reali che le regole a parola-chiave non hanno saputo classificare.",
  "",
  "Per OGNI riga decidi: categoria, sottocategoria, classe, macro.",
  "",
  "REGOLE NON NEGOZIABILI",
  "1. RIUSA una categoria esistente ogni volta che e' ragionevole. Creane una nuova SOLO se",
  "   nessuna esistente la contiene senza forzatura. Una categoria doppione (es. 'Prodotti",
  "   ittici' accanto a 'Pesce') spacca l'aggregato e rende il cruscotto inutile.",
  "2. La CLASSE va scelta obbligatoriamente fra: " + CLASSI.join(", ") + ".",
  "   Non inventare classi. La classe decide la contabilita':",
  "   - merce      = alimento/bevanda che entra nel food cost e nel magazzino",
  "   - nonfood    = consumo operativo non alimentare (monouso, detergenza, ferramenta)",
  "   - utenza     = energia, gas, acqua, telefonia, rifiuti",
  "   - servizio   = prestazioni: consulenze, marketing, noleggi, assistenza, manutenzioni",
  "   - cespite    = bene durevole ammortizzabile (arredo, impianti, attrezzature, strutture)",
  "   - finanziario= acconti, sconti, bonus, interessi, contributi, note di credito, bolli",
  "   - tecnica    = riga senza valore economico proprio (lotti, DDT, note, totali)",
  "3. La MACRO va scelta fra: " + MACRO_VAL.join(", ") + ".",
  "   FOOD e BEVERAGE solo per classe merce. " + MAC_AM + " per nonfood e cespite.",
  "   " + MAC_MK + " per pubblicita', grafica, social, sponsorizzazioni (classe servizio).",
  "   MANUTENZIONI per manutenzioni, riparazioni e opere sull'immobile; UTENZE per classe utenza;",
  "   FORNITURE GENERALI per gli altri servizi, finanziario, tecnica.",
  "4. Se NON sei sicuro di cosa sia il prodotto, dichiaralo: confidenza bassa e categoria",
  "   'Non classificato'. Meglio un dubbio dichiarato che una categoria sbagliata: a valle",
  "   questi numeri diventano food cost e decisioni di prezzo.",
  "5. Attenzione ai nomi commerciali: 'CUVEE BLANCHE cl.75' e' uno spumante (Bevande),",
  "   'Subline 118SA White' e' un lavabo (cespite/impianti), 'L-Mediterraneo' verniciato e'",
  "   pittura (nonfood/materiali edili). Usa fornitore, unita di misura e prezzo come indizi.",
  "",
  "CATEGORIE E SOTTOCATEGORIE GIA' ESISTENTI (riusa queste per prime):",
  ...inventario.map(c => "  - " + c.categoria + " [" + c.classe + "]" +
    (c.subs.size ? " → " + [...c.subs].join(" | ") : "")),
  "",
  "FORMATO DELLA RISPOSTA: solo un array JSON, nessuna prosa, nessun markdown.",
  'Un oggetto per riga ricevuta, nello stesso ordine, con esattamente queste chiavi:',
  '[{"i":1,"categoria":"Bevande","sottocategoria":"Vini e spumanti","classe":"merce",',
  ' "macro":"BEVERAGE","nuova":false,"confidenza":0.95,"perche":"cuvee cl.75 = spumante"}]',
  '"nuova" = true solo se la categoria non e\' nell\'elenco sopra.',
  '"confidenza" = da 0 a 1. "perche" = massimo 90 caratteri, in italiano.',
].join("\n");

/* ------------------------------------------------------------------- la coda */
const fCla = path.join(REALE, "classificate.json");
if (!fs.existsSync(fCla)) morte("manca data/reale/classificate.json — prima:\n" +
  "    node scripts/leggi_xml.js && node scripts/riclassifica.js", 64);

console.log("\n  Leggo la coda da data/reale/classificate.json …");
const CLA = JSON.parse(fs.readFileSync(fCla, "utf8"));
if (!CLA.coda_merceologica) morte("classificate.json non ha `coda_merceologica`");

let coda = CLA.coda_merceologica
  .filter(g => Math.abs(g.euro) >= MIN_EURO)
  .sort((a, b) => Math.abs(b.euro) - Math.abs(a.euro));
const euroCoda = r2(coda.reduce((t, g) => t + g.euro, 0));
if (TOP) coda = coda.slice(0, TOP);

/* -------------------------------------------------------------------- cache */
const fCache = path.join(REALE, "ai_cache.json");
const cache = fs.existsSync(fCache) ? JSON.parse(fs.readFileSync(fCache, "utf8")) : {};
const salvaCache = () => fs.writeFileSync(fCache, JSON.stringify(cache, null, 1), { mode: 0o600 });

const daFare = coda.filter(g => !cache[MER.norm(g.descrizione)]);
const giaFatte = coda.length - daFare.length;

console.log("  coda: " + CLA.coda_merceologica.length + " forme, " + E(euroCoda)
  + (TOP ? "  ·  lavoro sulle prime " + TOP : "")
  + (giaFatte ? "  ·  " + giaFatte + " gia' in cache" : ""));
console.log("  da classificare: " + daFare.length + " forme, "
  + E(r2(daFare.reduce((t, g) => t + g.euro, 0))));
console.log("  modello: " + MODELLO + "  ·  lotti da " + LOTTO
  + "  ·  " + Math.ceil(daFare.length / LOTTO) + " chiamate"
  + (SECCO ? "  ·  A SECCO (non scrivo niente)" : ""));

if (SECCO) {
  console.log("\n  Prime 15 che manderei:");
  for (const g of daFare.slice(0, 15))
    console.log("     " + E(g.euro).padStart(12) + " x" + String(g.n).padStart(3) + "  "
      + String(g.descrizione).slice(0, 58) + "   [" + (g.fornitori || [])[0] + "]");
  process.exit(0);
}
if (!daFare.length) { console.log("\n✓ niente da fare: la cache copre tutta la coda\n"); }

/* --------------------------------------------------------------------- giro */
(async function () {
  let lottiOk = 0, lottiKo = 0, decise = 0, dubbie = 0, nuoveCat = new Map();
  const t0 = Date.now();

  for (let i = 0; i < daFare.length; i += LOTTO) {
    const lotto = daFare.slice(i, i + LOTTO);
    const n = Math.floor(i / LOTTO) + 1, tot = Math.ceil(daFare.length / LOTTO);

    /* Il fornitore e il prezzo medio sono indizi veri: "L-Mediterraneo" da un colorificio
       e' pittura, da un vivaio e' una pianta. Mandarli costa poche decine di token. */
    const utente = "Classifica queste " + lotto.length + " righe di fattura:\n\n" +
      lotto.map((g, k) => {
        const pz = g.n ? r2(g.euro / g.n) : null;
        return (k + 1) + ". \"" + String(g.descrizione).slice(0, 160) + "\"" +
          "\n   fornitore: " + ((g.fornitori || []).slice(0, 2).join(", ") || "n/d") +
          " · ricorrenze: " + g.n + " · totale: " + E(g.euro) +
          (pz != null ? " · medio/riga: " + E(pz) : "");
      }).join("\n");

    let esiti = null;
    try {
      const t = await interroga(SISTEMA, utente);
      esiti = estraiJson(t);
      if (!Array.isArray(esiti)) throw new Error("la risposta non e' un array");
    } catch (e) {
      lottiKo++;
      console.log("  ⚠ lotto " + n + "/" + tot + " NON deciso: " + e.message);
      continue;
    }

    /* Validazione di cio' che torna. Il modello e' un collaboratore, non un oracolo:
       una classe fuori dalle 7 o una macro incoerente col resto romperebbe la
       contabilita' a valle in silenzio. Scarto la voce e la conto. */
    let scartate = 0;
    for (const e of esiti) {
      const idx = Number(e.i) - 1;
      const g = lotto[idx];
      if (!g) { scartate++; continue; }
      const classe = String(e.classe || "").trim();
      if (!CLASSI.includes(classe)) { scartate++; continue; }
      let macro = String(e.macro || "").toUpperCase().trim();
      if (!MACRO_VAL.includes(macro)) macro = null;
      const cat = String(e.categoria || "").trim();
      const conf = Number(e.confidenza);
      if (!cat || cat === "Non classificato" || !(conf >= CONF_MIN)) {
        dubbie++;
        cache[MER.norm(g.descrizione)] = { esito: "dubbio", descrizione: g.descrizione,
          confidenza: isFinite(conf) ? conf : null, perche: String(e.perche || "").slice(0, 120),
          modello: MODELLO, quando: new Date().toISOString() };
        continue;
      }
      /* Coerenza classe↔macro: il food cost si calcola su FOOD+BEVERAGE, quindi una
         bolletta etichettata FOOD non e' un dettaglio estetico. La correggo. */
      /* Una categoria che esiste gia' ha la SUA macro, quella del config: vince su cio' che
         dice il modello. Per una categoria nuova la macro segue la classe. */
      const attesa = MACRO_MAPPA[cat] ? MACRO_MAPPA[cat]
        : (classe === "merce") ? (macro === "BEVERAGE" ? "BEVERAGE" : "FOOD")
        : (classe === "nonfood" || classe === "cespite") ? MAC_AM
        : (classe === "servizio" && macro === MAC_MK) ? MAC_MK
        : (classe === "utenza") ? "UTENZE"
        : (classe === "servizio" && macro === "MANUTENZIONI") ? "MANUTENZIONI"
        : "FORNITURE GENERALI";
      if (macro !== attesa) macro = attesa;

      const nuova = !CAT_NOTE.has(cat);
      if (nuova) {
        const nc = nuoveCat.get(cat) || { categoria: cat, classe, macro, n: 0, euro: 0, esempi: [] };
        nc.n++; nc.euro = r2(nc.euro + g.euro);
        if (nc.esempi.length < 3) nc.esempi.push(String(g.descrizione).slice(0, 50));
        nuoveCat.set(cat, nc);
      }
      decise++;
      cache[MER.norm(g.descrizione)] = {
        esito: "ok", descrizione: g.descrizione,
        categoria: cat, sottocategoria: String(e.sottocategoria || "").trim() || null,
        classe, macro, nuova, confidenza: conf,
        perche: String(e.perche || "").slice(0, 120),
        modello: MODELLO, quando: new Date().toISOString(),
      };
    }
    lottiOk++;
    salvaCache();                       /* checkpoint: un'interruzione non perde nulla */
    const el = Math.round((Date.now() - t0) / 1000);
    console.log("  ✓ lotto " + String(n).padStart(3) + "/" + tot + "  deciso " + decise
      + " · dubbi " + dubbie + (scartate ? " · scartate " + scartate : "")
      + "  [" + el + "s]");
  }

  /* ------------------------------------------------------------- il lessico */
  /* Ricostruito INTERO dalla cache a ogni giro, non appeso: cosi' il file su disco e'
     sempre esattamente cio' che la cache dice, e una voce corretta a mano nella cache
     si propaga. Chiave = descrizione normalizzata con la stessa `norm` di L0, altrimenti
     il lessico non aggancerebbe mai. */
  const voci = {};
  let vociOk = 0, vociDubbio = 0;
  for (const [k, v] of Object.entries(cache)) {
    if (v.esito !== "ok") { vociDubbio++; continue; }
    voci[k] = { categoria: v.categoria, sottocategoria: v.sottocategoria, classe: v.classe,
      macro: v.macro, confidenza: v.confidenza, perche: v.perche, modello: v.modello,
      quando: v.quando, descrizione_vista: v.descrizione };
    vociOk++;
  }
  const lessico = {
    versione: 1, aggiornato: new Date().toISOString().slice(0, 10),
    nota: "LESSICO A CORRISPONDENZA ESATTA prodotto da scripts/ai_categorizza.js. " +
      "Non sono regole a token: la chiave e' la descrizione NORMALIZZATA (src/merceologia.js norm) " +
      "e aggancia solo se identica. Scelta voluta: un token generalizza anche a cio' che non ho " +
      "mai visto e produce falsi positivi silenziosi (D-015). Qui un errore si corregge " +
      "cancellando una chiave, e nulla si propaga. Ogni voce porta `perche`, `confidenza` e " +
      "`modello`: su 536.000 € voglio poter chiedere conto di ogni euro. " +
      "Le CLASSI restano le 7 di merceologia.json (struttura contabile); le CATEGORIE possono " +
      "essere nuove (vocabolario descrittivo). Si applica DOPO le regole a token, mai prima: " +
      "il lavoro umano ha la precedenza.",
    modello: MODELLO, confidenza_minima: CONF_MIN,
    conteggio: { voci: vociOk, dubbi_non_applicati: vociDubbio },
    voci,
  };
  fs.writeFileSync(path.join(ROOT, "config", "lessico_ai.json"),
    JSON.stringify(lessico, null, 1), { mode: 0o644 });

  /* Le categorie nuove vanno dichiarate anche nella mappa macro, o l'aggregato le
     manderebbe in FORNITURE GENERALI senza dirlo. */
  const nuoveDaMappare = [...nuoveCat.values()].filter(c => !MACRO_MAPPA[c.categoria]);
  if (nuoveDaMappare.length) {
    for (const c of nuoveDaMappare) MACRO_MAPPA[c.categoria] = c.macro;
    merceo.macro.mappa = MACRO_MAPPA;
    fs.writeFileSync(path.join(ROOT, "config", "merceologia.json"),
      JSON.stringify(merceo, null, 2));
  }

  /* ------------------------------------------------------------- resoconto */
  const euroDeciso = r2(Object.entries(cache)
    .filter(([, v]) => v.esito === "ok")
    .reduce((t, [k]) => {
      const g = CLA.coda_merceologica.find(x => MER.norm(x.descrizione) === k);
      return t + (g ? g.euro : 0);
    }, 0));

  console.log("\n✓ config/lessico_ai.json scritto — " + vociOk + " voci, "
    + vociDubbio + " dubbi lasciati NON classificati");
  console.log("  lotti: " + lottiOk + " ok" + (lottiKo ? ", " + lottiKo + " falliti" : ""));
  console.log("  euro agganciati dal lessico: " + E(euroDeciso) + " su " + E(euroCoda)
    + " di coda  (" + (euroCoda ? (100 * euroDeciso / euroCoda).toFixed(1) : "0") + "%)");

  if (nuoveCat.size) {
    console.log("\n  CATEGORIE NUOVE create dall'agente (" + nuoveCat.size + "):");
    for (const c of [...nuoveCat.values()].sort((a, b) => b.euro - a.euro))
      console.log("     " + c.categoria.padEnd(30) + "[" + c.classe + "/" + c.macro + "] "
        + E(c.euro).padStart(13) + "  es: " + c.esempi[0]);
    if (nuoveDaMappare.length)
      console.log("     → " + nuoveDaMappare.length + " aggiunte a merceologia.json · macro.mappa");
  } else console.log("\n  Nessuna categoria nuova: l'agente ha riusato quelle esistenti.");

  console.log("\n  Prossimo passo:  node scripts/riclassifica.js && node scripts/build_reale.js\n");
})().catch(e => morte(e.stack || e.message));
