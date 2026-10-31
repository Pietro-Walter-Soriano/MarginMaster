#!/usr/bin/env node
/* MEDUZA · riclassifica gli XML GIA' SU DISCO. Nessuna rete, nessuna credenziale.
 *
 *   node scripts/riclassifica.js
 *
 * Perche' esiste: la classificazione viveva dentro `ingest.js`, cioe' dentro lo
 * scarico. Conseguenza pratica: per cambiare una regola di categoria servivano
 * le credenziali Aruba e 263 chiamate di rete. E' lo stesso errore che D-025 ha
 * corretto per gli XML — lo scarico e' un mestiere, il calcolo e' un altro.
 * Qui il calcolo gira da solo su `data/reale/fatture.json`, in un secondo.
 *
 * Applica i TRE livelli, nell'ordine in cui aggiungono informazione:
 *   L0  descrizione -> categoria > sottocategoria + CLASSE   (config/merceologia.json)
 *   L1  fornitore   -> conto di conto economico              (config/conti.json)
 *   L2  descrizione -> referenza canonica, kg, prezzo/kg     (config/tassonomia.json)
 *
 * La CLASSE di L0 sostituisce `e_merce` del parser come discriminante del food
 * cost. Non e' un dettaglio: `e_merce` sbagliava sul 18,6% degli euro (autofatture
 * TD17, media buying, bollette, noleggi, una frigovetrina che e' un cespite) e
 * quegli euro finivano nel denominatore del food cost.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.join(__dirname, "..");
const M = require(path.join(ROOT, "src", "match.js"));
const MER = require(path.join(ROOT, "src", "merceologia.js"));
const CEN = require(path.join(ROOT, "src", "centro.js"));

const REALE = require("./_tenant.js").percorsi(require("./_tenant.js").daArgv()).reale;
const morte = m => { console.error("✗ " + m); process.exit(1); };
const r2 = n => Math.round(n * 100) / 100;

const fFat = path.join(REALE, "fatture.json");
if (!fs.existsSync(fFat))
  morte("manca data/reale/fatture.json — serve prima uno scarico:\n" +
        "    ARUBA_USER=… ARUBA_PASS=… node scripts/ingest.js --giorni=730\n" +
        "  oppure la rotta D:  ./scripts/vai.sh /percorso/scarico.zip");

const ING = JSON.parse(fs.readFileSync(fFat, "utf8"));
if (!ING.fatture || !ING.fatture.length) morte("data/reale/fatture.json non contiene fatture");

/* UN FORNITORE, UN NOME (D-087): i modi di scrivere lo stesso fornitore che differiscono solo
 * per punti, spazi o maiuscole diventano uno, PRIMA di tutto il resto. build_reale.js e sync.js
 * fanno lo stesso sullo stesso file, quindi arrivano allo stesso nome (src/fornitore.js). */
const FORNITORI_ACCORPATI = require(path.join(ROOT, "src", "fornitore.js")).accorpa(ING.fatture);

const tass = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "tassonomia.json"), "utf8"));
const conti = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "conti.json"), "utf8"));
const merceo = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "merceologia.json"), "utf8"));
const centri = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "centri.json"), "utf8"));

/* LESSICO AI — prodotto da scripts/ai_categorizza.js sulla coda del non classificato.
 * Si applica SOLO DOPO che le regole a token hanno detto la loro: il lavoro umano ha la
 * precedenza, il modello riempie i buchi. Corrispondenza ESATTA sulla descrizione
 * normalizzata (nessun token, nessun prefisso): un token generalizzerebbe anche a cio' che
 * il modello non ha mai visto, e un falso positivo e' peggio di nessun match (D-015).
 * Il file puo' non esistere: la pipeline deve girare comunque, senza AI. */
const fLess = path.join(ROOT, "config", "lessico_ai.json");
const LESSICO = fs.existsSync(fLess)
  ? (JSON.parse(fs.readFileSync(fLess, "utf8")).voci || {}) : {};
const LESS_N = Object.keys(LESSICO).length;
let aiRighe = 0, aiEuro = 0;

/* CENTRO: prima di ogni aggregato. Meduza e Tuka hanno la stessa P.IVA, quindi
 * un totale che li somma non e' il costo di nessuno dei due. */
let CENTRO;
try { CENTRO = CEN.attributore(centri); }
catch (e) { morte(e.message); }

/* MACRO: FOOD / BEVERAGE / ATTREZZATURE E MATERIALI / MARKETING E COMUNICAZIONE / MANUTENZIONI / UTENZE / FORNITURE GENERALI
 * (D-079, D-092). Raggruppa le categorie di L0, non
 * le sostituisce. La mappa sta in config perche' e' una scelta di lettura, non
 * una regola di parsing. Una categoria non mappata NON diventa FORNITURE GENERALI in
 * silenzio: si dichiara, altrimenti una categoria nuova sparirebbe dentro un
 * aggregato senza che nessuno se ne accorga. */
const MACRO = (merceo.macro && merceo.macro.mappa) || {};
const MACRO_NC = (merceo.macro && merceo.macro.non_classificato) || "NON CLASSIFICATO";
const macroIgnote = new Map();
function macroDi(categoria) {
  if (!categoria) return MACRO_NC;
  const m = MACRO[categoria];
  if (m) return m;
  macroIgnote.set(categoria, (macroIgnote.get(categoria) || 0) + 1);
  return "FORNITURE GENERALI";
}

const ctx = { indice: M.costruisci(tass), tassonomia: tass, conti };
let L0;
try { L0 = MER.classificatore(merceo); }
catch (e) { morte(e.message); }
const FB0 = merceo.fallback_zero || null;

/* GRUPPO = quarto livello di lettura, dentro la sottocategoria di L0 (Pesce >
 * Molluschi cefalopodi > Polpo). Vive qui e non in una passata a parte per la
 * ragione di D-033: la sottocategoria che fa da indice e' quella decisa poche
 * righe sopra: ricalcolarla altrove significherebbe due verita' possibili sulla
 * stessa riga. NON e' L2: quello resta la referenza canonica con kg e prezzo/kg,
 * e continua a richiedere l'anagrafica del cliente. */
let GRP;
try { GRP = MER.classificatoreGruppi(merceo); }
catch (e) { morte(e.message); }

/* ======================== COERENZA COL FORNITORE (D-079, 03/10) ========================
 * Dopo le regole e il lessico, il FORNITORE: una riga del caseificio finita fra le
 * attrezzature si rilegge con le sole regole del cibo (il motore e le sue ragioni stanno in
 * `src/merceologia.js`, coerenzaFornitori). E' una passata su TUTTE le righe, non riga per
 * riga, perche' il profilo di un fornitore si conosce solo guardandole tutte.
 *
 * La CACHE non deve poter cambiare l'esito. Il profilo dipende anche dalle fatture arrivate
 * stanotte, quindi una riga spostata ieri non e' detto che lo sia oggi: chi la sposta salva
 * su `l0_base` com'era, e a ogni passata la riga riusata torna com'era PRIMA della coerenza.
 * Cosi' la coerenza si rifa' sempre da capo, sulle stesse righe di base, con o senza cache. */
const L0_CAMPI = ["macro", "categoria", "sottocategoria", "gruppo", "gruppo_ok", "gruppo_regola", "gruppo_motivo",
  "zona", "zona_ok", "zona_motivo", "classe", "l0_regola", "l0_fallback", "l0_fonte", "l0_ai_confidenza", "l0_ai_perche", "l0_motivo",
  "attesa_referenza", "completo", "categorizzato"];
function ripristinaBase(r) {
  if (!r.l0_base) return;
  Object.assign(r, r.l0_base);
  delete r.l0_base; delete r.l0_fornitore;
}
function applicaFornitore(r, e) {
  const base = {};
  for (const k of L0_CAMPI) base[k] = r[k] === undefined ? null : r[k];
  r.l0_base = base;
  const eg = GRP.classifica(r.descrizione, e.sottocategoria);
  r.macro = macroDi(e.categoria);
  r.categoria = e.categoria; r.sottocategoria = e.sottocategoria;
  r.gruppo = eg.gruppo; r.gruppo_ok = !!eg.ok; r.gruppo_regola = eg.regola || null;
  r.gruppo_motivo = eg.ok ? null : eg.motivo;
  r.zona = eg.zona; r.zona_ok = eg.zona_ok; r.zona_motivo = eg.zona_motivo;
  r.classe = e.classe; r.l0_regola = e.regola || null; r.l0_fallback = false;
  r.l0_fonte = "fornitore"; r.l0_ai_confidenza = null; r.l0_ai_perche = null; r.l0_motivo = null;
  r.l0_fornitore = { tipo: e.tipo, da: e.da ? e.da.categoria + " › " + e.da.sottocategoria : null, perche: e.motivo };
  /* le stesse due regole di FASE A: la referenza e' dovuta solo sulla merce */
  r.attesa_referenza = e.classe === "merce";
  r.completo = !!(r.conto && (r.ref_ok || !r.attesa_referenza));
  r.categorizzato = true;
}

/* ============================ CACHE INCREMENTALE (per il notturno) ============================
 * Il problema misurato, non supposto: classificare 59.314 righe costa **207 s** sul Pi
 * (`classificaRiga` 184 s + L0 22 s). Rifarlo ogni notte per aggiungere le ~15 fatture
 * arrivate nella giornata significa spendere 207 s per lo 0,2% di lavoro nuovo, su una
 * macchina che regge anche altri cron.
 *
 * La cache NON e' un file nuovo: e' il `classificate.json` della notte prima. Un secondo
 * file da 60 MB raddoppierebbe la scrittura notturna, e su una SD card la scrittura e'
 * la risorsa che si consuma (140 MB a notte = 51 GB l'anno).
 *
 * Si riusa una riga solo se DUE condizioni valgono insieme:
 *  1. `hash_config` identico — l'impronta di TUTTI gli ingressi che decidono l'esito:
 *     i quattro config + il lessico AI + i tre moduli di classificazione. Se cambia una
 *     regola di merceologia, la cache decade INTERA e si riclassifica tutto. Una cache
 *     che sopravvive a un cambio di regole e' peggio di nessuna cache: mostrerebbe
 *     categorie vecchie con un config nuovo, e nessuno saprebbe da quale delle due
 *     versioni arriva un numero.
 *  2. `fp` della fattura identico — impronta del documento cosi' come lo ha letto
 *     `leggi_xml.js`. Se il pannello ri-consegna una fattura corretta, il documento
 *     cambia e la riclassificazione si rifa'.
 * Fuori da queste due, si calcola. `--tutto` forza il calcolo completo. */
const FORZA = process.argv.includes("--tutto");
const hConf = crypto.createHash("sha256");
/* L'elenco NON sta piu' qui (17/09): e' `config/contratto.js::CLASSIFICAZIONE`, perche' gli
 * stessi file devono far decadere questa cache E muovere il contratto codice/dati. Erano due
 * elenchi identici in due file: aggiornarne uno solo produce o categorie vecchie con regole
 * nuove, o un deploy promosso su numeri vecchi. Vedi l'header di contratto.js. */
for (const rel of require(path.join(ROOT, "config", "contratto.js")).CLASSIFICAZIONE) {
  const p = path.join(ROOT, rel);
  hConf.update(rel + "\0" + (fs.existsSync(p) ? fs.readFileSync(p) : "(assente)") + "\0");
}
const HASH_CONFIG = hConf.digest("hex").slice(0, 32);

const fCls = path.join(REALE, "classificate.json");
let cache = null;               // Map chiave -> { fp, righe }
if (!FORZA && fs.existsSync(fCls)) {
  try {
    const prec = JSON.parse(fs.readFileSync(fCls, "utf8"));
    if (prec.cache && prec.cache.hash_config === HASH_CONFIG && Array.isArray(prec.righe)) {
      const perChiave = new Map();
      for (const r of prec.righe) {
        const k = (r.idSdi || "?") + "|" + (r.numero != null ? r.numero : "");
        if (!perChiave.has(k)) perChiave.set(k, []);
        perChiave.get(k).push(r);
      }
      cache = new Map();
      for (const [k, fp] of Object.entries(prec.cache.fp || {}))
        if (perChiave.has(k)) cache.set(k, { fp, righe: perChiave.get(k) });
      console.log("cache: config invariato · " + cache.size + " fatture riusabili dalla passata del " +
        (prec.quando || "?").slice(0, 19));
    } else {
      console.log("cache: " + (prec.cache ? "config CAMBIATO ⇒ riclassifico tutto" : "assente nel file precedente"));
    }
  } catch (_) { cache = null; console.log("cache: classificate.json precedente illeggibile ⇒ riclassifico tutto"); }
} else if (FORZA) console.log("cache: ignorata (--tutto)");

/* Impronta del documento: e' la fattura come l'ha prodotta leggi_xml.js, righe comprese. */
const impronta = f => crypto.createHash("sha1").update(JSON.stringify(f)).digest("base64").slice(0, 22);
const chiaveDi = f => (f.idSdi || "?") + "|" + (f.numero != null ? f.numero : "");

/* --------------------------------------------------- FASE A: classificazione */
/* Le tre classificazioni sono indipendenti: nessuna usa l'esito dell'altra come
 * input, cosi' un difetto di L0 non puo' propagarsi in silenzio su L2. L'unico
 * incrocio e' dichiarato sotto (`attesa_referenza`).
 *
 * QUI SI CLASSIFICA E BASTA. Gli aggregati (contatori, code, centri, macro) stanno
 * nella FASE B, in una passata separata su TUTTE le righe. Non e' un vezzo: con la
 * cache, le righe riusate non passano da questo ciclo, e sommare qui vorrebbe dire
 * contatori che dipendono da quante fatture erano in cache. Il cruscotto mostrerebbe
 * una copertura L0 diversa a seconda di quando e' girato il notturno. Separando,
 * l'aggregato si calcola sempre su tutte le righe e la cache non puo' cambiare
 * nessun numero: la si puo' cancellare in qualsiasi momento e l'esito e' identico. */
const righe = [];
const fpOut = {};
let riusate = 0, calcolate = 0, fattRiusate = 0, fattCalcolate = 0;
const perCentro = new Map();     // centro -> { fatture, righe, euro, macro }
const perSegnale = new Map();    // quale prova ha deciso: la misura dell'inferenza

for (const f of ING.fatture) {
  const k = chiaveDi(f);
  const fp = impronta(f);
  fpOut[k] = fp;

  /* Il centro e' un attributo della FATTURA (il luogo di consegna e' uno per
     documento), non della riga: si decide una volta e scende sulle righe.
     Si ricalcola SEMPRE, anche sulle righe in cache: costa una cascata di
     stringhe per fattura (8.000 chiamate, millisecondi). Il costo vero era
     L1+L2, non questo. */
  const cen = CENTRO.attribuisci(f);
  const kc = perCentro.get(cen.centro) || { centro: cen.centro, nome: cen.nome,
    fatture: 0, righe: 0, euro: 0, macro: {} };
  kc.fatture++;
  perCentro.set(cen.centro, kc);
  const ks = cen.segnale || "(nessuno)";
  const ps = perSegnale.get(ks) || { segnale: ks, centri: {}, fatture: 0, euro: 0 };
  ps.fatture++; ps.centri[cen.centro] = (ps.centri[cen.centro] || 0) + 1;
  perSegnale.set(ks, ps);

  const c0 = cache && cache.get(k);
  if (c0 && c0.fp === fp) {
    for (const r of c0.righe) {
      ripristinaBase(r);          // la coerenza col fornitore si rifa' da capo (D-079)
      r.centro = cen.centro; r.centro_nome = cen.nome;
      r.centro_segnale = cen.segnale; r.centro_prova = cen.prova;
      righe.push(r);
    }
    riusate += c0.righe.length; fattRiusate++;
    continue;
  }
  fattCalcolate++;

  for (const rg of f.righe || []) {
    calcolate++;
    const eur = Number(rg.totale) || 0;
    const desc = rg.descrizione != null ? rg.descrizione : rg.prodotto;

    /* ---- L0 merceologia ---- */
    let e0 = L0.classifica(desc, { totale: rg.totale, fornitore: f.fornitore });
    let fallback0 = false;
    /* Le righe a ZERO euro che nessuna regola aggancia sono note di cortesia,
     * codici voucher, separatori ASCII: forma libera pura. Le mando a "Riga
     * tecnica" per convenzione dichiarata in config, non per indovinare — una
     * riga da 0,00 € non muove nessun aggregato. Con un importo, invece, resta
     * NON classificata e si vede: e' la sola cosa che tenga onesto il config. */
    /* Il lessico AI entra QUI: dopo le regole, prima del fallback a zero euro. Marcato
       con `l0_fonte: "ai"` su ogni riga, cosi' a valle si puo' sempre isolare cio' che ha
       deciso un modello da cio' che ha deciso una regola scritta a mano. Una
       classificazione che non si puo' distinguere dalle altre non e' verificabile. */
    let daAI = null;
    if (!e0.ok && LESS_N) {
      const v = LESSICO[e0.norm];
      if (v) {
        e0 = { ok: true, categoria: v.categoria, sottocategoria: v.sottocategoria,
               classe: v.classe, regola: null, norm: e0.norm, motivo: null };
        daAI = v;
      }
    }

    if (!e0.ok && FB0 && Math.abs(eur) < 0.005) {
      e0 = { ok: true, categoria: FB0.categoria, sottocategoria: FB0.sottocategoria,
             classe: FB0.classe, regola: null, norm: e0.norm, motivo: null };
      fallback0 = true;
    }
    const classe = e0.ok ? e0.classe : null;

    /* ---- L1 + L2 (motore esistente) ---- */
    const riga = {
      data: f.data, fornitore_nome: f.fornitore,
      fornitore: { nome: f.fornitore, piva: f.piva },
      descrizione: desc, unita: rg.unita, qty: rg.qty, totale: rg.totale,
    };
    const c = M.classificaRiga(riga, ctx);

    /* Unico incrocio fra i livelli, e va dichiarato: una referenza di prodotto
     * e' DOVUTA solo dove L0 dice `merce`. Su una bolletta o su un noleggio non
     * esiste referenza da trovare, e pretenderla creerebbe una coda di lavoro
     * che nessuno puo' finire (era il difetto di `attesa_referenza` basato su
     * `e_merce`). Se L0 non ha classificato, resta dovuta: il dubbio si vede. */
    const attesa_referenza = classe === null ? true : classe === "merce";

    const macro = macroDi(e0.ok ? e0.categoria : null);

    /* ---- quarto livello: il GRUPPO dentro la sottocategoria ---- */
    /* Le sottocategorie dichiarate `senza_dettaglio` non hanno un quarto livello:
     * `gruppo` resta null e `gruppo_ok` true, cosi' la copertura non le conta
     * come lavoro da fare. Chi invece non aggancia prende il gruppo di fallback
     * dichiarato in config con `gruppo_ok:false`: si vede e si misura, non si
     * indovina. */
    const eg = e0.ok ? GRP.classifica(desc, e0.sottocategoria)
      : { ok: false, gruppo: null, motivo: "L0 non ha classificato la riga" };

    righe.push({
      /* idSdi = identificativo del documento nello SdI: e' l'UNICA chiave stabile
       * fra canali (pannello, WS, XML su disco). Senza di essa un alert prezzi non
       * e' risalibile alla fattura che lo ha generato, e un alert non risalibile non
       * e' difendibile davanti a un fornitore: e' un'opinione. (D-031) */
      idSdi: f.idSdi || null,
      data: f.data, numero: f.numero, fornitore: f.fornitore, piva: f.piva || null,
      descrizione: desc, unita: rg.unita, qty: rg.qty, totale: rg.totale,
      prezzo_unitario: rg.prezzo_unitario == null
        ? (rg.qty ? r2(eur / rg.qty) : null) : rg.prezzo_unitario,
      /* il PrezzoUnitario letto dall'XML, senza il ripiego sopra: build_reale.js lo usa per il prezzo unitario (D-176) */
      pu_dich: rg.prezzo_unitario == null ? undefined : rg.prezzo_unitario,
      codice_articolo: rg.codice_articolo || null,
      /* l'aliquota IVA della riga (D-162): `sync.js` la scrive in riga.aliquota_iva e «Fatture» somma l'IVA da li';
         senza questo campo arrivava NULL e l'IVA di ogni fattura risultava 0 */
      aliquota_iva: rg.aliquota_iva == null ? null : rg.aliquota_iva,
      altri_dati_gestionali: rg.altri_dati_gestionali || undefined,
      /* CENTRO — separa Meduza da Tuka, con la prova dell'attribuzione */
      centro: cen.centro, centro_nome: cen.nome,
      centro_segnale: cen.segnale, centro_prova: cen.prova,
      /* MACRO — FOOD / BEVERAGE / ATTREZZATURE E MATERIALI / MARKETING E COMUNICAZIONE / MANUTENZIONI / UTENZE / FORNITURE GENERALI */
      macro,
      /* L0 — la categoria che si vede a colpo d'occhio nel cruscotto */
      categoria: e0.ok ? e0.categoria : null,
      sottocategoria: e0.ok ? e0.sottocategoria : null,
      /* GRUPPO — quarto livello: `null` significa "questa sottocategoria non ha un
         dettaglio" (dichiarato in config), NON "non l'ho trovato": quel caso e'
         `gruppo_ok:false` con il gruppo di fallback. Due stati diversi, due
         letture diverse della copertura. */
      gruppo: eg.gruppo, gruppo_ok: !!eg.ok, gruppo_regola: eg.regola || null,
      gruppo_motivo: eg.ok ? null : eg.motivo,
      /* ZONA — quinto livello, dentro il gruppo (D-089, Polpo > Senegal). `null` = il gruppo
         non ha zone. Il fallback ("Zona non indicata") porta `zona_ok:false` e il motivo:
         nessuna zona o piu' d'una nella descrizione. */
      zona: eg.zona == null ? null : eg.zona, zona_ok: eg.zona_ok !== false,
      zona_motivo: eg.zona_motivo || null,
      classe, l0_regola: e0.regola || null, l0_fallback: fallback0,
      /* provenienza della classificazione: "regola" (config a mano), "cliente" (descrizione
         esatta indicata dal cliente, D-085), "ai" (lessico), "fallback" (riga a zero euro),
         "fornitore" (coerenza col fornitore, D-079), null (non classificata) */
      l0_fonte: daAI ? "ai" : (fallback0 ? "fallback" : (e0.esatta ? "cliente" : (e0.ok ? "regola" : null))),
      l0_ai_confidenza: daAI ? daAI.confidenza : null,
      l0_ai_perche: daAI ? daAI.perche : null,
      l0_motivo: e0.ok ? null : e0.motivo,
      /* L1 — conto di conto economico */
      conto: c.conto, conto_fonte: c.conto_fonte,
      /* L2 — referenza canonica (SKU): serve a food cost e alert prezzi */
      ref_ok: !!c.L2.ok,
      codice: c.L2.ok ? c.L2.codice : null,
      nome: c.L2.ok ? c.L2.nome : null,
      metodo: c.L2.ok ? c.L2.metodo : null,
      score: c.L2.ok ? c.L2.score : null,
      qta_canonica: c.L2.ok ? c.L2.qta_canonica : null,
      prezzo_um: c.L2.ok ? c.L2.prezzo_um : null,
      prezzo_kg: c.L2.ok ? c.L2.prezzo_kg : null,
      um_canonica: c.L2.ok ? c.L2.um_canonica : null,
      attesa_referenza,
      /* `ok` = ha la referenza SKU. `completo` = e' contabilmente a posto.
       * `categorizzato` = ha categoria merceologica. Tre domande diverse: chi le
       * confonde legge un cruscotto rotto dove non lo e', o viceversa. */
      ok: !!(c.conto && c.L2.ok),
      completo: !!(c.conto && (c.L2.ok || !attesa_referenza)),
      categorizzato: !!e0.ok,
      motivo: c.L2.ok ? (c.conto ? null : c.L1.motivo) : c.L2.motivo,
      avvisi: (c.L2 && c.L2.avvisi) || [],
      /* Le due chiavi di RAGGRUPPAMENTO delle code, salvate sulla riga.
         Sono le descrizioni normalizzate da L0 e da L2, che usano normalizzatori
         DIVERSI (`merceologia.norm` e quello interno a match.js): ricalcolarle in
         FASE B da `descrizione` significherebbe raggruppare con una chiave e
         classificare con un'altra, e le code non corrisponderebbero piu' alle
         righe che le hanno generate. Portarle sulla riga costa ~3 MB su 60 ed e'
         l'unico modo perche' una riga in cache finisca nella stessa coda di prima. */
      _n0: e0.norm || MER.norm(desc),
      _n2: c.L2.norm || MER.norm(desc),
    });
  }
}

/* ------------------------------------------ FASE A2: coerenza col fornitore (D-079) */
const COER = MER.coerenzaFornitori(righe.map(r => ({ descrizione: r.descrizione, totale: r.totale,
  fornitore: r.fornitore, piva: r.piva, categoria: r.categoria, sottocategoria: r.sottocategoria,
  classe: r.classe, regola: r.l0_regola, fonte: r.l0_fonte })), L0.idx, merceo);
for (const e of COER.esiti) applicaFornitore(righe[e.i], e);
const coerOut = (() => {
  const fam = {};
  for (const p of COER.profili.values()) if (p.famiglia) fam[p.famiglia] = (fam[p.famiglia] || 0) + 1;
  const somma = tipo => {
    const es = COER.esiti.filter(e => e.tipo === tipo);
    return { righe: es.length, euro: r2(es.reduce((t, e) => t + (Number(righe[e.i].totale) || 0), 0)) };
  };
  const g = new Map();
  for (const e of COER.esiti) {
    const r = righe[e.i], k = e.tipo + "|" + r.fornitore + "|" + r.descrizione + "|" + r.categoria + "|" + r.sottocategoria;
    const a = g.get(k) || { tipo: e.tipo, descrizione: r.descrizione, fornitore: r.fornitore,
      da: r.l0_fornitore.da, a: r.categoria + " › " + r.sottocategoria, classe: r.classe,
      perche: e.motivo, n: 0, euro: 0 };
    a.n++; a.euro = r2(a.euro + (Number(r.totale) || 0));
    g.set(k, a);
  }
  return { fornitori_con_profilo: fam, fornitori_visti: COER.profili.size,
    spostate: somma("famiglia"), dedotte: somma("dedotta"),
    esempi: [...g.values()].sort((a, b) => Math.abs(b.euro) - Math.abs(a.euro)).slice(0, 300) };
})();

/* ------------------------------------------------- FASE B: aggregati su TUTTE le righe */
/* Questa passata e' il completamento del refactor annunciato sopra: FASE A classifica,
 * FASE B somma. Va su `righe`, cioe' su calcolate + riusate dalla cache, e non sul solo
 * ciclo di FASE A: era il difetto che rendeva il notturno inutile. Con la cache attiva le
 * righe riusate non attraversano FASE A, quindi sommare la' significava contatori che
 * dipendono da quante fatture erano in cache — il cruscotto avrebbe mostrato una copertura
 * L0 diversa a seconda di quando e' girato il cron, e nessuno l'avrebbe collegata alla
 * cache. Qui la cache non puo' cambiare NESSUN numero: si puo' cancellare in qualsiasi
 * momento e l'esito e' identico.
 *
 * Le chiavi di raggruppamento delle code sono `_n0` e `_n2` PORTATE SULLA RIGA, non
 * ricalcolate da `descrizione`: L0 e L2 normalizzano con due normalizzatori diversi, e
 * ricalcolare qui vorrebbe dire raggruppare con una chiave e classificare con un'altra. */
const coda0 = new Map();              // non classificate da L0, per euro
const codaGrp = new Map();            // classificate da L0 ma senza GRUPPO, per euro
const codaRef = new Map();            // merce senza referenza L2, per euro
/* QUINTO LIVELLO (D-089): per ogni gruppo con zone, righe, euro e QUANTITA' per zona, e le
   descrizioni finite in "Zona non indicata". La quantita' si tiene per unita' di misura e non
   si somma mai fra unita' diverse: 10 KG e 2 CT non fanno 12 di niente. */
const perZona = new Map();            // gruppo -> Map(zona -> { righe, euro, qty: { UM: n } })
const codaZone = new Map();           // righe di un gruppo con zone, senza zona, per euro
const acc = {
  righe: 0, euro: 0,
  l0_ko_righe: 0, l0_ko_euro: 0,
  merce_righe: 0, merce_euro: 0,
  merce_senza_ref_righe: 0, merce_senza_ref_euro: 0,
  /* quarto livello: righe/euro che una regola di gruppo ha davvero agganciato.
     `gruppo_na_*` = sottocategorie dichiarate senza dettaglio: non sono lavoro
     da fare e vanno fuori dal denominatore, altrimenti la copertura del quarto
     livello sembrerebbe piu' bassa di quanto e'. */
  gruppo_righe: 0, gruppo_euro: 0,
  gruppo_ko_righe: 0, gruppo_ko_euro: 0,
  gruppo_na_righe: 0, gruppo_na_euro: 0,
  conto_righe: 0, conto_euro: 0,
  per_classe: {},
};

for (const r of righe) {
  const eur = Number(r.totale) || 0;
  acc.righe++; acc.euro += eur;

  const ck = r.classe || "NON CLASSIFICATO";
  const pc = acc.per_classe[ck] || (acc.per_classe[ck] = { classe: ck, righe: 0, euro: 0 });
  pc.righe++; pc.euro += eur;

  if (r.conto) { acc.conto_righe++; acc.conto_euro += eur; }

  /* CENTRO e SEGNALE: `fatture` si conta in FASE A (e' un attributo del documento),
     righe ed euro si contano qui. Un centro presente solo in cache esisterebbe come
     voce con zero euro: si crea al bisogno. */
  const kc = perCentro.get(r.centro) || { centro: r.centro, nome: r.centro_nome,
    fatture: 0, righe: 0, euro: 0, macro: {} };
  kc.righe++; kc.euro += eur;
  const mr = r.macro || MACRO_NC;
  kc.macro[mr] = r2((kc.macro[mr] || 0) + eur);
  perCentro.set(r.centro, kc);

  const ks = r.centro_segnale || "(nessuno)";
  const ps = perSegnale.get(ks) || { segnale: ks, centri: {}, fatture: 0, euro: 0 };
  ps.euro = r2(ps.euro + eur);
  perSegnale.set(ks, ps);

  /* Quanto ha deciso un modello e non una regola scritta a mano: va misurato sulle righe
     in cache come su quelle nuove, altrimenti la quota AI cala da sola ogni notte. */
  if (r.l0_fonte === "ai") { aiRighe++; aiEuro += eur; }

  /* Categorie senza macro in config: si rilevano anche sulle righe riusate. */
  if (r.categoria) macroDi(r.categoria);

  if (!r.categorizzato) {
    acc.l0_ko_righe++; acc.l0_ko_euro += eur;
    const k0 = r._n0 || MER.norm(r.descrizione || "");
    const g = coda0.get(k0) || { descrizione: r.descrizione, n: 0, euro: 0, fornitori: new Set() };
    g.n++; g.euro += eur; g.fornitori.add(r.fornitore);
    coda0.set(k0, g);
  }

  /* QUARTO LIVELLO. Si misura solo dove L0 ha classificato: senza sottocategoria
     non esiste un gruppo da trovare, e contarlo come mancante confonderebbe il
     buco di L0 con quello del gruppo — due lavori diversi, due code diverse. */
  if (r.categorizzato) {
    if (r.gruppo === null && r.gruppo_ok) { acc.gruppo_na_righe++; acc.gruppo_na_euro += eur; }
    else {
      acc.gruppo_righe++; acc.gruppo_euro += eur;
      if (!r.gruppo_ok) {
        acc.gruppo_ko_righe++; acc.gruppo_ko_euro += eur;
        const kg = (r.sottocategoria || "?") + "\u0000" + (r._n0 || MER.norm(r.descrizione || ""));
        const g = codaGrp.get(kg) || { descrizione: r.descrizione, categoria: r.categoria,
          sottocategoria: r.sottocategoria, n: 0, euro: 0, fornitori: new Set() };
        g.n++; g.euro += eur; g.fornitori.add(r.fornitore);
        codaGrp.set(kg, g);
      }
    }
  }

  if (r.zona != null) {
    const zg = perZona.get(r.gruppo) || new Map();
    const z = zg.get(r.zona) || { zona: r.zona, zona_ok: r.zona_ok !== false, righe: 0, euro: 0, qty: {} };
    const um = String(r.unita || "").trim().toUpperCase() || "(non indicata)";
    z.righe++; z.euro += eur; z.qty[um] = r2((z.qty[um] || 0) + (Number(r.qty) || 0));
    zg.set(r.zona, z); perZona.set(r.gruppo, zg);
    if (r.zona_ok === false) {
      const kz = r.gruppo + "\u0000" + (r._n0 || MER.norm(r.descrizione || ""));
      const g = codaZone.get(kz) || { descrizione: r.descrizione, gruppo: r.gruppo,
        motivo: r.zona_motivo, n: 0, euro: 0, fornitori: new Set() };
      g.n++; g.euro += eur; g.fornitori.add(r.fornitore);
      codaZone.set(kz, g);
    }
  }

  if (r.attesa_referenza) {
    acc.merce_righe++; acc.merce_euro += eur;
    if (!r.ref_ok) {
      acc.merce_senza_ref_righe++; acc.merce_senza_ref_euro += eur;
      const k2 = r._n2 || MER.norm(r.descrizione || "");
      const g = codaRef.get(k2) || { descrizione: r.descrizione, n: 0, euro: 0,
        motivo: r.motivo || null, categoria: r.categoria || null,
        sottocategoria: r.sottocategoria || null, fornitori: new Set(),
        prima: null, ultima: null };
      g.n++; g.euro += eur; g.fornitori.add(r.fornitore);
      if (r.data) { if (!g.prima || r.data < g.prima) g.prima = r.data;
                    if (!g.ultima || r.data > g.ultima) g.ultima = r.data; }
      codaRef.set(k2, g);
    }
  }
}

const p = (parte, tot) => tot ? +(100 * (1 - parte / tot)).toFixed(1) : null;
const contatore = {
  righe_totali: acc.righe, euro_totali: r2(acc.euro),
  // L0
  righe_categorizzate: acc.righe - acc.l0_ko_righe,
  euro_categorizzati: r2(acc.euro - acc.l0_ko_euro),
  copertura_merceologica_pct: p(acc.l0_ko_euro, acc.euro),
  copertura_merceologica_righe_pct: p(acc.l0_ko_righe, acc.righe),
  /* QUARTO LIVELLO — la quarta copertura, e va letta per quello che e': quanti
     euro GIA' classificati da L0 hanno anche un gruppo di prodotto. Non sostituisce
     `copertura_referenze_pct` (L2, lo SKU con i kg): un gruppo dice "e' polpo",
     una referenza dice "e' polpo T6 Marocco a 9,80 €/kg". Denominatore = righe
     classificate MENO quelle senza dettaglio dichiarato. */
  righe_con_gruppo: acc.gruppo_righe - acc.gruppo_ko_righe,
  euro_con_gruppo: r2(acc.gruppo_euro - acc.gruppo_ko_euro),
  righe_senza_gruppo: acc.gruppo_ko_righe, euro_senza_gruppo: r2(acc.gruppo_ko_euro),
  righe_senza_dettaglio: acc.gruppo_na_righe, euro_senza_dettaglio: r2(acc.gruppo_na_euro),
  copertura_gruppi_pct: p(acc.gruppo_ko_euro, acc.gruppo_euro),
  copertura_gruppi_righe_pct: p(acc.gruppo_ko_righe, acc.gruppo_righe),
  // L1
  righe_con_conto: acc.conto_righe, euro_con_conto: r2(acc.conto_euro),
  copertura_contabile_pct: acc.euro ? +Math.min(100, 100 * acc.conto_euro / acc.euro).toFixed(1) : null,
  righe_senza_conto: acc.righe - acc.conto_righe,
  // L2 — misurata SOLO sulla merce secondo L0, non secondo `e_merce`
  righe_merce: acc.merce_righe, euro_merce: r2(acc.merce_euro),
  righe_merce_in_coda: acc.merce_senza_ref_righe,
  euro_merce_in_coda: r2(acc.merce_senza_ref_euro),
  copertura_referenze_pct: p(acc.merce_senza_ref_euro, acc.merce_euro),
  per_classe: Object.values(acc.per_classe)
    .map(x => ({ classe: x.classe, righe: x.righe, euro: r2(x.euro) }))
    .sort((a, b) => b.euro - a.euro),
};

const smaltisci = m => [...m.values()]
  .map(g => Object.assign({}, g, { euro: r2(g.euro), fornitori: [...g.fornitori] }))
  .sort((a, b) => b.euro - a.euro);

/* ---------------------------------------------------------------- gerarchia */
/* L'albero categoria > sottocategoria > GRUPPO > prodotto, precalcolato una volta
 * qui e non nel browser: la vista deve disegnare, non aggregare 59.000 righe a ogni
 * cambio di tab. Il "prodotto" e' il nome di TASSONOMIA se L2 ha agganciato,
 * altrimenti la descrizione del fornitore: non riscrivo cio' che non ho capito.
 * Il GRUPPO sta in mezzo perche' e' esattamente dove lo si legge: dentro
 * `Molluschi cefalopodi` voglio vedere quanto pesa il polpo, e sotto il polpo le
 * sue forme testuali. Dove la sottocategoria non ha dettaglio, il gruppo e' `null`
 * e la vista salta un livello: uno strato con una sola voce chiamata "—" sarebbe
 * rumore che assomiglia a un dato mancante. */
function gerarchia(rs) {
  const cats = new Map();
  for (const r of rs) {
    const ck = r.categoria || "Non classificato";
    void r.macro;
    const c = cats.get(ck) || { categoria: ck, classe: r.classe, euro: 0, righe: 0, subs: new Map() };
    c.euro += Number(r.totale) || 0; c.righe++;
    const sk = r.sottocategoria || "—";
    const s = c.subs.get(sk) || { sottocategoria: sk, euro: 0, righe: 0, grp: new Map() };
    s.euro += Number(r.totale) || 0; s.righe++;
    /* Chiave del gruppo: `null` = sottocategoria senza dettaglio (dichiarata in
       config), non "gruppo non trovato" — quello porta il nome del fallback e
       `gruppo_ok:false`, cosi' a schermo si distingue "non si applica" da
       "da smaltire". */
    const gk = r.gruppo == null ? "\u0000" : r.gruppo;
    const g = s.grp.get(gk) || { gruppo: r.gruppo == null ? null : r.gruppo,
      gruppo_ok: !!r.gruppo_ok, euro: 0, righe: 0, prod: new Map() };
    g.euro += Number(r.totale) || 0; g.righe++;
    const pk = r.ref_ok ? r.nome : M.nomeProdotto(r.descrizione);   // D-208
    const pr = g.prod.get(pk) || { prodotto: pk, codice: r.codice || null,
      ref_ok: !!r.ref_ok, unita: r.unita || null, euro: 0, qty: 0, righe: 0,
      fornitori: new Set(), prima: null, ultima: null };
    pr.euro += Number(r.totale) || 0; pr.qty += Number(r.qty) || 0; pr.righe++;
    pr.fornitori.add(r.fornitore);
    if (r.data) { if (!pr.prima || r.data < pr.prima) pr.prima = r.data;
                  if (!pr.ultima || r.data > pr.ultima) pr.ultima = r.data; }
    g.prod.set(pk, pr); s.grp.set(gk, g); c.subs.set(sk, s); cats.set(ck, c);
  }
  const prodOut = m => [...m.values()].map(x => ({
    prodotto: x.prodotto, codice: x.codice, ref_ok: x.ref_ok, unita: x.unita,
    euro: r2(x.euro), qty: r2(x.qty), righe: x.righe,
    prezzo_medio: x.qty ? +(x.euro / x.qty).toFixed(4) : null,
    fornitori: [...x.fornitori], prima: x.prima, ultima: x.ultima,
  })).sort((a, b) => b.euro - a.euro);
  return [...cats.values()].map(c => ({
    categoria: c.categoria, macro: macroDi(c.categoria === "Non classificato" ? null : c.categoria),
    classe: c.classe, euro: r2(c.euro), righe: c.righe,
    subs: [...c.subs.values()].map(s => ({
      sottocategoria: s.sottocategoria, euro: r2(s.euro), righe: s.righe,
      gruppi: [...s.grp.values()].map(g => ({
        gruppo: g.gruppo, gruppo_ok: g.gruppo_ok, euro: r2(g.euro), righe: g.righe,
        prodotti: prodOut(g.prod),
      })).sort((a, b) => b.euro - a.euro),
      /* `prodotti` resta anche al livello della sottocategoria: le viste che non
         aprono il gruppo continuano a funzionare invariate, e una modifica di
         lettura non deve poter cambiare un numero. */
      prodotti: prodOut(new Map([...s.grp.values()].flatMap(g => [...g.prod]))),
    })).sort((a, b) => b.euro - a.euro),
  })).sort((a, b) => b.euro - a.euro);
}

const albero = gerarchia(righe);

/* Macro sul totale e per centro. Costruita dalle stesse righe dell'albero, cosi'
 * non puo' divergere: se un giorno le due somme non tornano, e' un bug, non una
 * questione di definizioni. */
const perMacro = {};
for (const r of righe) {
  const m = r.macro || MACRO_NC;
  const a = perMacro[m] || (perMacro[m] = { macro: m, righe: 0, euro: 0 });
  a.righe++; a.euro += Number(r.totale) || 0;
}
const macroTot = Object.values(perMacro).map(x => ({ macro: x.macro, righe: x.righe, euro: r2(x.euro) }))
  .sort((a, b) => b.euro - a.euro);

const centriOut = [...perCentro.values()].map(x => ({
  centro: x.centro, nome: x.nome, fatture: x.fatture, righe: x.righe, euro: r2(x.euro),
  quota_euro_pct: acc.euro ? +(100 * x.euro / acc.euro).toFixed(1) : null,
  macro: x.macro,
})).sort((a, b) => b.euro - a.euro);

const segnaliOut = [...perSegnale.values()].map(x => ({
  segnale: x.segnale, fatture: x.fatture, euro: r2(x.euro), centri: x.centri,
})).sort((a, b) => b.fatture - a.fatture);

/* --------------------------------------------------------------- in uscita */
const out = {
  quando: new Date().toISOString(),
  fonte: { file: "data/reale/fatture.json", quando: ING.quando || null,
    rotta: ING.rotta || null, finestra: ING.finestra || null,
    fatture: ING.fatture.length },
  livelli: {
    L0: "config/merceologia.json — categoria > sottocategoria + classe",
    L1: "config/conti.json — fornitore -> conto",
    L2: "config/tassonomia.json — referenza canonica (SKU)",
  },
  contatore,
  /* CENTRO prima di tutto: un totale che somma Meduza e Tuka non e' il costo di
     nessuno dei due. `attribuzione` espone SU QUALE PROVA si e' deciso, perche'
     questa e' un'inferenza e va poter essere contestata. */
  centri: centriOut,
  attribuzione_centro: {
    /* D-038 — DECISIONE DEL CLIENTE, non un limite tecnico: il perimetro del controllo
       di gestione e' la PARTITA IVA. Finche' Meduza e Lido Tuka fatturano sotto
       IT08411150728 (SERTOURIST SRL) sono un solo gruppo, e il cruscotto non li separa.
       Questo blocco resta perche' e' DIAGNOSTICA: i segnali di luogo sono gia' calcolati
       riga per riga e costano zero, e il giorno in cui una delle due attivita' prende una
       P.IVA propria l'attribuzione e' gia' pronta e storicizzata. Cancellarla oggi
       significherebbe ricostruirla su 8.000 fatture passate.
       Non e' un dato di cruscotto: `build_reale.js` dichiara un solo centro
       ("Non ripartito") perche' i centri si distinguono sui RICAVI, che non abbiamo
       (manca il POS). Una fattura di pomodori non dice a quale centro va. */
    in_uso: false,
    perche: "perimetro = partita IVA (D-038). Stessa P.IVA ⇒ stesso gruppo: non si separa.",
    fonte: "config/centri.json — cascata: denominazione, indirizzo di resa, causale, descrizione",
    nota: "Diagnostica conservata per il caso in cui un'attivita' prenda una P.IVA propria. " +
      "Chi non porta segnali di luogo resta 'non attribuito' e NON viene spalmato: " +
      "un'attribuzione senza prova non e' un'attribuzione.",
    per_segnale: segnaliOut,
  },
  ai: {
    fonte: "config/lessico_ai.json — prodotto da scripts/ai_categorizza.js",
    nota: "Corrispondenza esatta sulla descrizione normalizzata, applicata solo dove le " +
      "regole a token non hanno deciso. Ogni riga classificata cosi' porta l0_fonte='ai' " +
      "con confidenza e motivazione: si puo' sempre separare cio' che ha deciso un modello.",
    voci_lessico: LESS_N,
    righe_classificate: aiRighe,
    euro_classificati: r2(aiEuro),
    quota_euro_pct: acc.euro ? +(100 * aiEuro / acc.euro).toFixed(1) : null,
  },
  macro: {
    fonte: "config/merceologia.json · macro.mappa",
    nota: "FOOD / BEVERAGE / ATTREZZATURE E MATERIALI / MARKETING E COMUNICAZIONE / MANUTENZIONI / UTENZE / FORNITURE GENERALI. Ogni categoria appartiene a UNA macro, " +
      "quindi la somma delle macro e' la spesa totale. Il food cost si calcola su " +
      "FOOD + BEVERAGE, mai sulle altre macro (manutenzioni, utenze, servizi, cespiti, partite finanziarie).",
    totale: macroTot,
    categorie_non_mappate: [...macroIgnote.keys()],
  },
  albero,
  /* La cache della PROSSIMA passata. Scriverla e' obbligatorio, non un'ottimizzazione:
     senza questo blocco `classificate.json` non si riconosce come cache, il notturno
     riclassifica 59.000 righe ogni notte da zero e la frase nel log e' "cache: assente
     nel file precedente" — che sembra un dettaglio e sono minuti di CPU del Pi. */
  cache: {
    hash_config: HASH_CONFIG,
    nota: "hash_config = impronta dei config e dei moduli di classificazione. Se cambia, " +
      "la cache decade INTERA: una cache che sopravvive a un cambio di regole mostrerebbe " +
      "categorie vecchie con un config nuovo.",
    fp: fpOut,
    righe_riusate: riusate, righe_calcolate: calcolate,
    fatture_riusate: fattRiusate, fatture_calcolate: fattCalcolate,
  },
  /* D-079: cosa ha deciso il FORNITORE e non una regola. Ogni riga porta anche lei
     `l0_fonte:"fornitore"` e `l0_fornitore` (da dove veniva e perche'). */
  /* D-087: i fornitori scritti in piu' modi, e il nome scelto per ciascuno */
  fornitori_accorpati: FORNITORI_ACCORPATI,
  coerenza_fornitori: Object.assign({
    fonte: "config/merceologia.json · fornitori — src/merceologia.js, coerenzaFornitori",
    nota: "Riga di un fornitore di una sola famiglia finita nell'altra: riletta con le sole regole " +
      "della sua famiglia (spostate). Riga senza regola di un fornitore di una sola sottocategoria: " +
      "presa quella (dedotte). Servizi, utenze, partite finanziarie e richieste del cliente non si toccano.",
  }, coerOut),
  coda_merceologica: smaltisci(coda0),
  /* Coda del QUARTO LIVELLO: righe che L0 ha classificato ma nessuna regola di
     gruppo aggancia. Sta accanto alle altre code e non dentro `coda_merceologica`
     perche' e' un lavoro diverso: qui la categoria e' giusta, manca il dettaglio.
     Confonderle vorrebbe dire far sembrare non classificato cio' che invece lo e'. */
  coda_gruppi: smaltisci(codaGrp),
  /* QUINTO LIVELLO (D-089): la zona dentro i gruppi che ne hanno (Polpo). `zone` risponde a
     "quanti polpi ho comprato e da dove" su tutto il corpus; `coda_zone` e' cio' che nessuna
     zona legge, ed e' la lista da guardare prima di aggiungere un token. */
  zone: [...perZona].map(([gruppo, zg]) => ({ gruppo,
    zone: [...zg.values()].map(z => Object.assign({}, z, { euro: r2(z.euro) }))
      .sort((a, b) => (a.zona_ok === false) - (b.zona_ok === false) || b.euro - a.euro) })),
  coda_zone: smaltisci(codaZone),
  coda: smaltisci(codaRef),
  righe,
};
fs.writeFileSync(path.join(REALE, "classificate.json"), JSON.stringify(out, null, 2), { mode: 0o600 });

/* ------------------------------------------------------------- resoconto */
const E = n => (n == null ? "n/d" : n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €");
const c = contatore;
console.log("\n✓ data/reale/classificate.json riscritto — nessuna rete usata\n");
console.log("  FONTE  " + (out.fonte.finestra ? out.fonte.finestra.dal + " → " + out.fonte.finestra.al : "finestra n/d")
  + "  ·  " + out.fonte.fatture + " fatture  ·  " + c.righe_totali + " righe  ·  " + E(c.euro_totali));
console.log("\n  L0 MERCEOLOGIA   " + c.copertura_merceologica_pct + "% degli euro, "
  + c.copertura_merceologica_righe_pct + "% delle righe  ·  " + albero.length + " categorie");
for (const cl of c.per_classe) {
  const q = c.euro_totali ? (100 * cl.euro / c.euro_totali).toFixed(1) + "%" : "n/d";
  console.log("     " + String(cl.classe).padEnd(20) + String(cl.righe).padStart(5) + " righe  "
    + E(cl.euro).padStart(14) + "  " + q.padStart(6));
}
console.log("  L0b GRUPPI       " + c.copertura_gruppi_pct + "% degli euro classificati, "
  + c.copertura_gruppi_righe_pct + "% delle righe  ·  " + GRP.idx.n + " regole");
console.log("     " + c.righe_senza_gruppo + " righe senza gruppo (" + E(c.euro_senza_gruppo)
  + ")  ·  " + c.righe_senza_dettaglio + " righe in sottocategorie senza dettaglio");
for (const g of out.zone) {
  const qta = q => Object.entries(q).map(([u, n]) => n.toLocaleString("it-IT") + " " + u).join(" + ");
  console.log("  L0c ZONE         " + g.gruppo + " (D-089)");
  for (const z of g.zone)
    console.log("     " + String(z.zona).padEnd(28) + String(z.righe).padStart(5) + " righe  "
      + E(z.euro).padStart(14) + "  " + qta(z.qty));
}
if (out.coda_zone.length) {
  console.log("     senza zona, per euro (prime 10 di " + out.coda_zone.length + " descrizioni):");
  for (const g of out.coda_zone.slice(0, 10))
    console.log("     " + E(g.euro).padStart(12) + " x" + String(g.n).padStart(3) + "  "
      + String(g.descrizione).slice(0, 62));
}
console.log("\n  L1 CONTABILE     " + c.copertura_contabile_pct + "%  (" + c.righe_senza_conto + " righe senza conto)");
console.log("  L2 REFERENZE     " + c.copertura_referenze_pct + "% della MERCE  ("
  + c.righe_merce_in_coda + " righe, " + E(c.euro_merce_in_coda) + " da smaltire)");
console.log("     denominatore = " + E(c.euro_merce) + " di merce secondo L0, non secondo `e_merce` del parser");

if (out.coda_merceologica.length) {
  const conEuro = out.coda_merceologica.filter(g => Math.abs(g.euro) >= 0.005);
  console.log("\n  ⚠ righe SENZA categoria con un importo: " + conEuro.length
    + " forme, " + E(r2(conEuro.reduce((t, g) => t + g.euro, 0))));
  for (const g of conEuro.slice(0, 10))
    console.log("     " + E(g.euro).padStart(12) + " x" + String(g.n).padStart(3) + "  "
      + String(g.descrizione).slice(0, 62));
  console.log("     → si correggono aggiungendo un token in config/merceologia.json, non nel codice");
}

if (FORNITORI_ACCORPATI.length) {
  const n = FORNITORI_ACCORPATI.reduce((t, g) => t + g.varianti.length, 0);
  console.log("\n  FORNITORI (D-087) " + n + " modi di scrivere accorpati in " + FORNITORI_ACCORPATI.length
    + " fornitori (cambiavano solo punti, spazi o maiuscole)");
  for (const g of FORNITORI_ACCORPATI.slice(0, 10))
    console.log("     " + String(g.canonico).slice(0, 40).padEnd(40) + " ← "
      + g.varianti.slice(1).map(v => v.nome + " (" + v.n + ")").join(", ").slice(0, 80));
}
{
  const cf = coerOut;
  console.log("\n  FORNITORE (D-079) " + (Object.entries(cf.fornitori_con_profilo).map(([k, v]) => v + " " + k).join(" · ") || "nessun profilo")
    + " su " + cf.fornitori_visti + " fornitori  ·  spostate " + cf.spostate.righe + " righe (" + E(cf.spostate.euro)
    + ")  ·  dedotte " + cf.dedotte.righe + " righe (" + E(cf.dedotte.euro) + ")");
  for (const x of cf.esempi.slice(0, 12))
    console.log("     " + E(x.euro).padStart(12) + " x" + String(x.n).padStart(3) + "  " + String(x.descrizione).slice(0, 40).padEnd(40)
      + "  " + (x.da ? x.da + " → " : "→ ") + x.a + "  (" + String(x.fornitore || "").slice(0, 22) + ")");
  if (cf.esempi.length) console.log("     → elenco completo in classificate.json · coerenza_fornitori.esempi");
}

if (LESS_N)
  console.log("\n  AI LESSICO       " + LESS_N + " voci  ·  " + aiRighe + " righe, "
    + E(r2(aiEuro)) + " classificati da modello (l0_fonte='ai')");
else
  console.log("\n  AI LESSICO       assente — gira solo con le regole a mano"
    + "  (node scripts/ai_categorizza.js)");

/* CENTRO: una riga sola, e dichiarata come DIAGNOSTICA. Per decisione del cliente
   (D-038) il perimetro e' la partita IVA: finche' l'IVA e' la stessa, Meduza e Tuka
   sono lo stesso gruppo e il cruscotto non separa nulla. Stampare ogni notte "70,8%
   non attribuito" in evidenza faceva sembrare un guasto cio' che e' una scelta, e un
   log che grida al lupo ogni notte e' un log che nessuno legge piu'. */
{
  const na = centriOut.find(x => x.centro === "non_attribuito");
  const con = centriOut.filter(x => x.centro !== "non_attribuito");
  console.log("\n  CENTRO (diagnostica, NON nel cruscotto — perimetro = P.IVA, D-038): "
    + con.map(x => x.nome.split(" ")[0] + " " + x.quota_euro_pct + "%").join(" · ")
    + (na ? " · senza segnale di luogo " + na.quota_euro_pct + "%" : ""));
}

console.log("\n  MACRO:");
for (const m of macroTot) {
  const q = c.euro_totali ? (100 * m.euro / c.euro_totali).toFixed(1) + "%" : "n/d";
  console.log("     " + String(m.macro).padEnd(26) + String(m.righe).padStart(6) + " righe  "
    + E(m.euro).padStart(14) + "  " + q.padStart(6));
}
if (macroIgnote.size)
  console.log("     ⚠ categorie senza macro in config: " + [...macroIgnote.keys()].join(", "));

console.log("\n  Prime categorie per spesa:");
for (const a of albero.slice(0, 8))
  console.log("     " + a.categoria.padEnd(28) + E(a.euro).padStart(14) + "   "
    + a.subs.length + " sottocat., " + a.subs.reduce((t, s) => t + s.prodotti.length, 0) + " prodotti");
console.log("\n  Prossimo passo:  node scripts/build_reale.js");
