#!/usr/bin/env node
/* MEDUZA · costruisce il cruscotto dai DATI REALI di data/reale/.
 *
 *   node scripts/build_reale.js
 *
 * Prende le fatture ingerite e classificate e produce `dist/meduza-cruscotto.html`
 * con lo stesso template e le stesse 13 viste della demo. Nessuna vista nuova:
 * cambia la FONTE dei dati, non il prodotto.
 *
 * ============================ LA REGOLA CHE GOVERNA QUESTO FILE ============================
 * Le fatture passive danno UNA cosa sola: i COSTI DI ACQUISTO. Non danno i ricavi,
 * non danno i coperti, non danno il mix di menu, non danno gli scarichi di magazzino.
 * Quindi qui NON invento la meta' del conto economico. Ogni blocco privo di fonte
 * reale resta VUOTO e dichiarato tale, e le viste che ne dipendono si spengono da sole.
 *
 * Il modo peggiore di sbagliare, oggi, sarebbe consegnare un cruscotto in cui i
 * costi sono veri e i ricavi sono inventati: nessuno se ne accorgerebbe guardandolo,
 * l'EBITDA sarebbe una bugia credibile, e il cliente prenderebbe decisioni su
 * quella bugia. Meglio dieci caselle "n/d" che un margine finto. (D-009, D-023)
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
/* D-165: senza --tenant resta data/reale (Tuka, layout storico); con --tenant=<id> i dati di quel locale.
   Prima leggeva sempre data/reale: i payload di un secondo locale uscivano coi dati del primo. */
const REALE = require("./_tenant.js").percorsi(require("./_tenant.js").daArgv()).reale;
/* Nome del locale nel payload: da data/<id>/tenant.json (D-165), non piu' «Meduza» fisso. Il percorso si risolve
   col realpath perche' data/reale e' un collegamento a data/tuka/reale. */
const NOME_LOCALE = (() => {
  try { return String(JSON.parse(fs.readFileSync(path.join(fs.realpathSync(REALE), "..", "tenant.json"), "utf8")).nome).split(" — ")[0]; }
  catch (e) { return "Locale"; }
})();
/* Il contratto fra dati e codice (D-049): questo file e' cio' che la versione DESCRIVE,
 * e la scrive nel payload che produce. Vedi config/contratto.js per il perche'. */
const CONTRATTO = require(path.join(ROOT, "config", "contratto.js"));
const { nomeProdotto, aFattura, UM_FATTURA } = require(path.join(ROOT, "src", "match.js"));   // D-208: nome prodotto senza lotto ne' progressivo

const morte = m => { console.error("✗ " + m); process.exit(1); };

for (const f of ["fatture.json", "classificate.json"])
  if (!fs.existsSync(path.join(REALE, f)))
    morte(`manca data/reale/${f} — esegui prima: node scripts/ingest.js --giorni=45`);

/* FINESTRA DI BUILD. Serve per una ragione pratica e una di sostanza.
 * Pratica: il corpus intero (8000 fatture, 59.314 righe) produce un HTML da 32 MB, che
 *   nessuna funzione serverless puo' restituire (limite di risposta ~4,5 MB) e che su un
 *   portatile in riunione ci mette dieci secondi a disegnare.
 * Di sostanza: una demo si guarda su un periodo leggibile, non su cinque anni.
 * `--mesi=N` tiene gli ultimi N mesi; `--dal=`/`--al=` una finestra esatta.
 * Il default resta TUTTO: chi vuole l'archivio completo lo ottiene senza sorprese, e la
 * finestra applicata e' sempre dichiarata nel payload e a schermo. */
const argv = process.argv.slice(2);
const opz = k => { const a = argv.find(x => x.startsWith("--" + k + "=")); return a ? a.split("=")[1] : null; };
const MESI_IND = opz("mesi") ? Number(opz("mesi")) : null;
let W_DAL = opz("dal"), W_AL = opz("al");
const USCITA = opz("out") || "meduza-reale.html";

const ING = JSON.parse(fs.readFileSync(path.join(REALE, "fatture.json"), "utf8"));
const CLS = JSON.parse(fs.readFileSync(path.join(REALE, "classificate.json"), "utf8"));
/* Un fornitore, un nome (D-087), sull'archivio INTERO e prima della finestra: riclassifica.js
 * ha scelto i nomi sullo stesso file, e le righe classificate si agganciano per fornitore. */
require(path.join(ROOT, "src", "fornitore.js")).accorpa(ING.fatture);

if (MESI_IND) {
  /* Ancorata all'ULTIMA fattura presente, non a `oggi`: se l'archivio finisce a settembre
     e oggi e' dicembre, "ultimi 12 mesi" da oggi mostrerebbe tre mesi vuoti e sembrerebbe
     che il locale abbia chiuso. */
  const date = ING.fatture.map(f => f.data).filter(Boolean).sort();
  const ultima = date[date.length - 1];
  const d = new Date(ultima);
  d.setMonth(d.getMonth() - MESI_IND);
  W_DAL = d.toISOString().slice(0, 10);
  W_AL = ultima;
}
if (W_DAL || W_AL) {
  const dentro = f => (!W_DAL || f.data >= W_DAL) && (!W_AL || f.data <= W_AL);
  const primaF = ING.fatture.length, primaR = (CLS.righe || []).length;
  ING.fatture = ING.fatture.filter(dentro);
  CLS.righe = (CLS.righe || []).filter(dentro);
  if (!ING.fatture.length)
    morte("la finestra " + (W_DAL || "…") + " → " + (W_AL || "…") + " non contiene fatture");
  console.log("  finestra applicata: " + (W_DAL || "inizio") + " → " + (W_AL || "fine")
    + "  ·  " + ING.fatture.length + "/" + primaF + " fatture, "
    + CLS.righe.length + "/" + primaR + " righe");
  /* L'albero precalcolato copre TUTTO il corpus: dentro una finestra sarebbe una somma
     che non torna con le fatture mostrate. Meglio ricostruirlo dalle righe filtrate. */
  const cat = new Map();
  for (const r of CLS.righe) {
    const ck = r.categoria || "Non classificato";
    const c = cat.get(ck) || { categoria: ck, macro: r.macro || null, classe: r.classe,
      euro: 0, righe: 0, subs: new Map() };
    c.euro += Number(r.totale) || 0; c.righe++;
    const sk = r.sottocategoria || "—";
    const s = c.subs.get(sk) || { sottocategoria: sk, euro: 0, righe: 0, grp: new Map() };
    s.euro += Number(r.totale) || 0; s.righe++;
    /* Stessa struttura di `gerarchia()` in riclassifica.js, GRUPPO compreso: se qui
       l'albero avesse tre livelli e la' quattro, la vista mostrerebbe un dettaglio
       che compare o sparisce a seconda che ci sia una finestra temporale attiva. */
    const gk = r.gruppo == null ? "\u0000" : r.gruppo;
    const g = s.grp.get(gk) || { gruppo: r.gruppo == null ? null : r.gruppo,
      gruppo_ok: !!r.gruppo_ok, euro: 0, righe: 0, prod: new Map() };
    g.euro += Number(r.totale) || 0; g.righe++;
    const pk = r.ref_ok ? r.nome : nomeProdotto(r.descrizione);
    const p = g.prod.get(pk) || { prodotto: pk, codice: r.codice || null, ref_ok: !!r.ref_ok,
      unita: r.unita || null, euro: 0, qty: 0, righe: 0, fornitori: new Set(),
      prima: null, ultima: null };
    p.euro += Number(r.totale) || 0; p.qty += Number(r.qty) || 0; p.righe++;
    p.fornitori.add(r.fornitore);
    if (r.data) { if (!p.prima || r.data < p.prima) p.prima = r.data;
                  if (!p.ultima || r.data > p.ultima) p.ultima = r.data; }
    g.prod.set(pk, p); s.grp.set(gk, g); c.subs.set(sk, s); cat.set(ck, c);
  }
  const q2 = n => Math.round(n * 100) / 100;
  const prodOut = m => [...m.values()].map(x => ({
    prodotto: x.prodotto, codice: x.codice, ref_ok: x.ref_ok, unita: x.unita,
    euro: q2(x.euro), qty: q2(x.qty), righe: x.righe,
    prezzo_medio: x.qty ? +(x.euro / x.qty).toFixed(4) : null,
    fornitori: [...x.fornitori], prima: x.prima, ultima: x.ultima,
  })).sort((a, b) => b.euro - a.euro);
  CLS.albero = [...cat.values()].map(c => ({
    categoria: c.categoria, macro: c.macro, classe: c.classe, euro: q2(c.euro), righe: c.righe,
    subs: [...c.subs.values()].map(s => ({
      sottocategoria: s.sottocategoria, euro: q2(s.euro), righe: s.righe,
      gruppi: [...s.grp.values()].map(g => ({
        gruppo: g.gruppo, gruppo_ok: g.gruppo_ok, euro: q2(g.euro), righe: g.righe,
        prodotti: prodOut(g.prod),
      })).sort((a, b) => b.euro - a.euro),
      prodotti: prodOut(new Map([...s.grp.values()].flatMap(g => [...g.prod]))),
    })).sort((a, b) => b.euro - a.euro),
  })).sort((a, b) => b.euro - a.euro);
}

/* `classificate.json` deve venire da `scripts/riclassifica.js` (tre livelli: L0
 * merceologia, L1 conto, L2 referenza). La versione vecchia, scritta dentro
 * `ingest.js`, non ha il livello L0 e quindi non ha le categorie di prodotto:
 * costruire il cruscotto con quella significa mostrare "Non classificato" al 99%
 * e non capire perche'. Meglio fermarsi e dirlo. */
if (!CLS.albero || !CLS.livelli)
  morte("data/reale/classificate.json e' in formato vecchio (senza livello L0 merceologico).\n" +
        "  Rigenera senza rete:  node scripts/riclassifica.js");

if (!ING.fatture || !ING.fatture.length)
  morte("data/reale/fatture.json non contiene fatture: non costruisco un cruscotto vuoto");

const r2 = n => Math.round(n * 100) / 100;
const r3 = n => Math.round(n * 1000) / 1000;
const sum = (a, f) => a.reduce((t, x) => t + (f ? f(x) : x), 0);

/* UNICA tolleranza fra importo dichiarato e importo pagato: un centesimo, assoluto.
 * Non esiste una tolleranza "percentuale" su un documento fiscale: e' scritto in
 * centesimi. Una soglia relativa cresce con la fattura e nasconde le differenze
 * grandi, che sono le sole che contano.
 * SI TOLLERA SOLO IL SOTTO-CENTESIMO: l'arrotondamento di un fornitore non puo'
 * superare mezzo centesimo, quindi da un centesimo in su la differenza e' reale.
 * E' il caso che ha aperto la questione: RAVIOLI dichiarati 0,010 e pagati 0,020
 * EUR/kg distano esattamente un centesimo, e con la tolleranza "<= 1 cent" quella
 * riga avrebbe continuato a dichiarare "= al pagato" mentre non lo era. */
const TOL_CENT = 0.01;
const diverge = (a, b) => Math.abs(a - b) >= TOL_CENT - 1e-9;

/* SOGLIA OMAGGIO SIMBOLICO — righe fuori dalle SERIE DI PREZZO, non dai dati.
 * Una riga fatturata a 1-5 centesimi non e' un prezzo: e' un omaggio che il fornitore
 * deve comunque far transitare in fattura, o un residuo di arrotondamento. Dentro una
 * serie di prezzo fa da denominatore vicino a zero, e da li' escono percentuali e impatti
 * che non esistono: RAVIOLI CACIO E PEPE 3SANTI "0,02 -> 12,05 EUR/kg, +60.150%, impatto
 * 403.414 EUR" su 670,68 EUR spesi in cinque anni. Un solo artefatto cosi' prende la testa
 * dell'elenco (ordinato per impatto) e sposta il KPI, quindi nasconde i rincari veri.
 * NON si toglie in silenzio: si conta, si somma e si dichiara a schermo (D-047).
 * Resta invece negli acquisti, nella spesa e nella merceologia: qui esce solo dal
 * confronto di listino. */
const OMAGGIO_EUR = 0.05;

/* SOGLIA "ANCORA ATTIVO" — 365 giorni dall'ultima fornitura (D-048).
 * Voluta dal committente: "Attivi = comprati almeno una volta nell'ultimo anno,
 * Non piu' attivi = ultima data oltre un anno". Un anno e non 90 giorni perche' questo
 * locale e' STAGIONALE (lido, feste): a settembre il pesce dell'estate scorsa e' merce
 * viva, con 90 giorni sarebbe classificata dismessa e uscirebbe dalla lista d'azione
 * proprio nel momento in cui si rinegozia la stagione nuova.
 * La soglia si misura da `AL` (ultima fattura del corpus), non da oggi: vedi il commento
 * al punto d'uso. */
const GG_ATTIVO = 365;

/* SOGLIA DI AMBIGUITA' NELLO STESSO GIORNO.
 * Due righe con la stessa descrizione, lo stesso fornitore, la stessa UM e lo stesso
 * giorno che portano prezzi unitari in rapporto >= 1,25 non sono "lo stesso acquisto
 * spezzato": sono due cose diverse chiamate con lo stesso nome. Caso reale, LEVANTE
 * 2.0: "Tovaglia Rotonda Diam. 300" il 30/06/2024 e' 22 PZ a 59,00 EUR (il tessuto
 * comprato) e 38 PZ a 3,10 EUR (il lavaggio a pezzo). Un quarto di scostamento e'
 * oltre qualunque sconto quantita' reale: sotto si accetta come stesso listino,
 * sopra si conta e si dichiara, perche' il prezzo scelto per quel giorno e' una
 * scelta fra due, non una misura. */
const AMB_RATIO = 1.25;

/* ------------------------------------------------------ acquisti (fonte VERA) */
/* Una riga classificata porta la referenza; una in coda porta comunque il costo.
 * La coda NON si perde: entra negli acquisti come "Non classificato", perche' un
 * euro speso e' un euro speso anche se non so su quale prodotto. Sparire dalla
 * spesa totale sarebbe un errore di cassa, non di classificazione. */
const perFattura = new Map();
for (const f of ING.fatture) {
  const k = f.numero + "|" + f.data + "|" + (f.piva || f.fornitore);
  perFattura.set(k, { idSdi: f.idSdi || null, numero: f.numero, data: f.data,
    fornitore: f.fornitore, piva: f.piva || null,
    e_nota_credito: !!f.e_nota_credito, righe: [] });
}
/* indice delle righe classificate: (data, fornitore, descrizione) -> esito */
const idxCls = new Map();
for (const r of CLS.righe) idxCls.set(r.data + "|" + r.fornitore + "|" + r.descrizione + "|" + r.totale, r);

let righeTot = 0, righeOk = 0, righeCat = 0;
for (const f of ING.fatture) {
  const k = f.numero + "|" + f.data + "|" + (f.piva || f.fornitore);
  const fat = perFattura.get(k);
  for (const rg of f.righe || []) {
    righeTot++;
    const c = idxCls.get(f.data + "|" + f.fornitore + "|" + rg.descrizione + "|" + rg.totale) || null;
    /* Tre "ok" diversi, e tenerli separati e' il punto di tutta la riscrittura:
     *   `cat`  = ha una categoria merceologica (L0). E' cio' che il cliente vede.
     *   `ok`   = ha la REFERENZA canonica (L2). Serve a food cost e alert prezzi.
     * Prima esisteva solo il secondo, e la categoria veniva dalla referenza:
     * risultato, 99% delle righe reali finiva in "Non classificato" pur essendo
     * ovviamente pesce o bevande. La categoria non ha bisogno dello SKU. */
    const ok = !!(c && c.ref_ok);
    const cat = !!(c && c.categoria);
    /* D-259: un canone «a fattura» (TIM Full Fibra...) ha quantita' 1 e unita' FATTURA: il suo prezzo e' l'importo della riga */
    const aFat = aFattura(rg.descrizione);
    if (ok) righeOk++;
    if (cat) righeCat++;
    /* La riga COMPLETA, per il calcolo interno di questo script. NON e' cio' che viaggia
     * al client: la proiezione snella la fa `snellisci()` al momento del payload (D-039).
     * Tenerle separate e' obbligatorio, non elegante: gli alert prezzi leggono `classe` e
     * `prezzo_unitario`, il magazzino legge `riconosciuta`, i costi fissi leggono `classe`.
     * Togliendo i campi qui sarebbero diventate tre viste vuote senza un solo errore. */
    fat.righe.push({
      // il nome del prodotto e' quello della TASSONOMIA se riconosciuto, altrimenti
      // la descrizione grezza del fornitore: non riscrivo cio' che non ho capito.
      prodotto: ok ? c.nome : nomeProdotto(rg.descrizione),   // D-208: senza lotto ne' progressivo
      descrizione: rg.descrizione,
      categoria: cat ? c.categoria : "Non classificato",
      sottocategoria: cat ? c.sottocategoria : null,
      /* GRUPPO e ZONA (D-050, D-089): quarto e quinto livello, decisi da riclassifica.js.
       * Il gruppo stava in CAMPI_CLIENT dal 17/09 ma non su questa riga: arrivava `undefined`
       * al client, e l'albero di Articoli saltava il livello su TUTTE le sottocategorie —
       * il polpo restava una lista di articoli dentro Molluschi cefalopodi (scoperto il 05/10). */
      gruppo: cat && c.gruppo != null ? c.gruppo : null,
      zona: cat && c.zona != null ? c.zona : null,
      classe: c ? c.classe : null,
      codice: ok ? c.codice : null,
      conto: c ? c.conto : null,
      conto_fonte: c ? c.conto_fonte : null,
      unita: aFat ? UM_FATTURA : (rg.unita || "n/d"),
      qty: aFat ? 1 : (rg.qty == null ? 0 : rg.qty),
      prezzo_unitario: aFat ? (rg.totale == null ? null : rg.totale) : rg.prezzo_unitario == null
        ? (rg.qty ? r2(rg.totale / rg.qty) : null) : rg.prezzo_unitario,
      /* il PrezzoUnitario SCRITTO in fattura, senza il ripiego sopra (D-176): `riclassifica.js` lo porta come `pu_dich`,
         assente se la fattura non lo compila (o se la riga viene da una cache fatta prima di D-176: `riclassifica.js --tutto`) */
      pu_dich: aFat ? (rg.totale > 0 ? rg.totale : null) : rg.pu_dich == null ? null : rg.pu_dich,
      totale: rg.totale == null ? 0 : rg.totale,
      // il lotto NON va nel payload (D-009/D-059): e' nel DB (riga.lotto) ma non
      // spedito al cruscotto — check_ingest.js lo verifica esplicitamente.
      lotto: null,
      riconosciuta: ok,
      categorizzata: cat,
      motivo: ok ? null : (c ? c.motivo : "riga non presente in classificate.json"),
    });
  }
}
const acquisti = [...perFattura.values()]
  .map(f => Object.assign(f, { totale: r2(sum(f.righe, r => r.totale)) }))
  .sort((a, b) => a.data < b.data ? -1 : 1);

const dateFatt = acquisti.map(f => f.data).sort();
const DA = dateFatt[0], AL = dateFatt[dateFatt.length - 1];

/* ------------------------------------------------- alert prezzi (fonte VERA) */
/* D-028 — UN PREZZO SI CONFRONTA SOLO CON SE STESSO.
 *
 * Definizione voluta dal committente: "la sezione deve indicare SE il prezzo di una
 * fornitura e' cambiato, ora rispetto al periodo selezionato. Il fornitore A a
 * gennaio faceva pagare le zucchine 4, adesso 5 → ALERT."
 * Quindi: **inizio periodo vs fine periodo, stesso fornitore, stesso prodotto**.
 * Non una media mobile delle ultime 6 forniture (che rispondeva a una domanda che
 * nessuno aveva fatto e non diceva mai "rispetto a quando").
 *
 * CHIAVE DI SERIE = fornitore (P.IVA) + descrizione esatta in fattura + unita.
 * Due difetti trovati in produzione hanno imposto questa chiave, non la referenza:
 *  1. la serie per referenza mescolava PZ e CT: "Insalata mista" usciva a +87,5%,
 *     che era cassetta-contro-pezzo, non un rincaro;
 *  2. peggio: la referenza `BEV-BIB-COCACOLA20` agganciava per fuzzy TRE prodotti
 *     diversi (`COCA COLA VAP cl. 33` a 16,80 e `COCA COLA Lt 1.5` a 10,10). Il
 *     +24,9% era la media fra 33cl e 1,5 litri, mentre i due listini erano fermi da
 *     cinque mesi. Il token escluso `33CL` non agganciava perche' il fornitore
 *     scrive `cl. 33` → `CL 33`: il formato in fattura era scritto al contrario.
 * La descrizione del fornitore, invariata, e' l'identita' piu' affidabile che
 * abbiamo: se cambia la stringa, cambia il prodotto, e la serie si separa da sola.
 * Effetto collaterale buono: non serve piu' la referenza L2, quindi la sezione
 * smette di vivere su 4 referenze e copre TUTTA la merce acquistata.
 *
 * Il prodotto deve essere comprato in almeno DUE date distinte: con un solo
 * acquisto non esiste variazione, e un prodotto nuovo non e' un rincaro.
 * Piu' righe nello stesso giorno si mediano: sono lo stesso acquisto spezzato. */
/* D-030 — TRE CONTROLLI DI CONFRONTABILITA' PRIMA DI CALCOLARE UNA PERCENTUALE.
 * Richiesta di Walter: "verificare che prezzo, quantita' e unita' di misura siano
 * confrontabili". Misurato sui dati veri (4.574 righe merce/nonfood del periodo):
 *   - UM VUOTA su 442 righe (9,7%): Lepore Mare non compila mai `UnitaMisura`;
 *   - qty x PrezzoUnitario != PrezzoTotale su 853 righe (18,6%): sono SCONTI DI RIGA
 *     (es. PANPIZZA 30 x 1,30 = 39,00 ma totale 33,35) e in due casi totale = 0.
 * Conseguenza: il PrezzoUnitario dichiarato NON e' il prezzo pagato. Confrontare i
 * dichiarati significa non vedere uno sconto che scade, cioe' il rincaro piu' comune
 * che esista. Quindi:
 *  1. PREZZO EFFETTIVO = totale / qty, e il dichiarato resta accanto come controllo;
 *  2. QUANTITA': serve solo a ricavare l'effettivo, mai a confrontare (comprare 8 o
 *     32 kg non e' una variazione di prezzo);
 *  3. UNITA': resta nella chiave. UM vuota NON si assume uguale a un'altra: forma un
 *     gruppo suo e viene dichiarata, perche' "vuota" non e' un'unita', e' un buco.
 * Le righe che non superano i controlli non sparoscono: vanno in `alert_scartate`
 * con il motivo. Un dato scartato in silenzio e' un dato perso. */
const NORM_D = s => (s || "").toString().toUpperCase().replace(/\s+/g, " ").trim();
/* D-208: l'IDENTITA' di una riga (chiaveRigaEsc, righe escluse) resta sulla descrizione grezza (NORM_D); il RAGGRUPPAMENTO in serie
 * di prezzo usa il nome senza lotto ne' progressivo (NORM_P), cosi' le consegne dello stesso prodotto stanno in una serie sola. */
const NORM_P = s => NORM_D(nomeProdotto(s));
/* D-176: IL PREZZO UNITARIO E' QUELLO DELLA FATTURA, NON UN QUOZIENTE. Il totale di riga e' arrotondato al centesimo:
 * dividerlo per la quantita' sporca la terza cifra (PrezzoUnitario 3,456 ma 34,56 / 10 = 3,456 va bene, 34,56 / 7 =
 * 4,937 mentre in fattura c'e' 4,9371...: a confronto con una riga a 3 cifre il rincaro nasce dal calcolo, non dal
 * fornitore). Quando la riga dichiara un PrezzoUnitario coerente col totale (quantita' x prezzo = totale entro un
 * centesimo) vale quello. Se NON e' coerente e' uno sconto o una maggiorazione di riga (D-030): il dichiarato non e' il
 * pagato e vale totale / quantita'. Senza PrezzoUnitario in fattura, idem. */
const puRiga = r => (r.pu_dich > 0 && r.qty > 0 && !diverge(r.qty * r.pu_dich, r.totale)) ? r.pu_dich : null;
const serie = new Map();
const scarti = { no_qty: 0, no_totale: 0, no_desc: 0, prezzo_nullo: 0, nota_credito: 0,
                 omaggio_simbolico: 0, fattura_esclusa: 0, riga_esclusa: 0 };
/* FATTURE ESCLUSE DAI PREZZI (D-155, il lato Pi di D-154). Il cliente toglie una fattura dal calcolo dei prezzi
 * («errore di prezzo»): qui la sua riga non e' un prezzo pagato, come un omaggio o una resa. Resta nei totali
 * (spesa e quantita' tornano con l'XML) ma non entra in nessuna serie, quindi non muove primo/ultimo prezzo,
 * tappe, impatto, severita'. build_reale.js NON ha il database: le esclusioni gliele passa sync.js, che ha gia'
 * la connessione a Neon, in un file (`--escluse=`, un id SdI per riga). Senza il file (esecuzione a mano, test)
 * non si esclude niente e lo si dice: un'esclusione che non arriva non deve fermare il payload. */
const ESCLUSE = (() => {
  const f = opz("escluse");
  if (!f) return new Set();
  try {
    return new Set(fs.readFileSync(path.isAbsolute(f) ? f : path.join(ROOT, f), "utf8").split(/\r?\n/).map(x => x.trim()).filter(Boolean));
  } catch (e) { console.error("  ⚠ --escluse illeggibile (" + f + "): " + e.message + " — nessuna fattura esclusa dai prezzi"); return new Set(); }
})();
/* SINGOLE RIGHE ESCLUSE (D-175). Come sopra ma per UNA riga di fattura: `--righe-escluse=`, una riga per voce,
 * «id SdI \t descrizione normalizzata \t totale in centesimi» (la stessa identita' che salva il server e usa il
 * browser, non la posizione, che cambia a ogni riscrittura di `riga`). La fattura resta nei totali e nelle altre righe. */
const RIGHE_ESCLUSE = (() => {
  const f = opz("righe-escluse");
  if (!f) return new Set();
  try {
    return new Set(fs.readFileSync(path.isAbsolute(f) ? f : path.join(ROOT, f), "utf8").split(/\r?\n/).filter(x => x.trim()));
  } catch (e) { console.error("  ⚠ --righe-escluse illeggibile (" + f + "): " + e.message + " — nessuna riga esclusa dai prezzi"); return new Set(); }
})();
const chiaveRigaEsc = (sdi, r) => String(sdi) + "\t" + NORM_D(r.descrizione) + "\t" + Math.round(Math.abs(r.totale || 0) * 100);
let euro_omaggi = 0;
for (const f of acquisti) {
  if (f.e_nota_credito) { scarti.nota_credito++; continue; }   // una resa non e' un listino
  if (f.idSdi != null && ESCLUSE.has(String(f.idSdi))) { scarti.fattura_esclusa += f.righe.length; continue; }   // D-155
  for (const r of f.righe) {
    if (r.classe !== "merce" && r.classe !== "nonfood") continue;
    if (RIGHE_ESCLUSE.size && f.idSdi != null && RIGHE_ESCLUSE.has(chiaveRigaEsc(f.idSdi, r))) { scarti.riga_esclusa++; continue; }   // D-175
    const d = NORM_P(r.descrizione);
    if (d.length < 3) { scarti.no_desc++; continue; }
    if (!r.qty || r.qty <= 0) { scarti.no_qty++; continue; }    // senza qty non c'e' unitario
    if (r.totale == null || r.totale <= 0) { scarti.no_totale++; continue; }  // omaggi, resi
    // omaggio simbolico (<= 5 cent di riga): non e' un prezzo, vedi OMAGGIO_EUR
    if (r.totale <= OMAGGIO_EUR) { scarti.omaggio_simbolico++; euro_omaggi += r.totale; continue; }
    const eff = puRiga(r) || r.totale / r.qty;                 // PREZZO UNITARIO DI FATTURA (D-176), o il pagato se c'e' uno sconto di riga
    if (!isFinite(eff) || eff <= 0) { scarti.prezzo_nullo++; continue; }
    /* "N/D" arriva gia' normalizzato da monte quando il fornitore lascia vuoto
     * <UnitaMisura> (Lepore Mare non lo compila mai): va trattato come BUCO, non
     * come unita' valida, altrimenti la vista dichiara zero UM mancanti. */
    const um0 = (r.unita || "").toString().trim().toUpperCase();
    const um = (!um0 || um0 === "N/D" || um0 === "ND") ? "(non indicata)" : um0;
    const k = (f.piva || f.fornitore) + "\u0000" + d + "\u0000" + um;
    if (!serie.has(k)) serie.set(k, { forn: f.fornitore, piva: f.piva || null,
      desc: r.descrizione, um, categoria: r.categoria, punti: new Map(),
      euro: 0, righe: 0, qty_viste: new Set(), scontate: 0 });
    const S = serie.get(k);
    if (!S.punti.has(f.data)) S.punti.set(f.data, []);
    /* ogni punto porta con se' la PROVA: numero di fattura, idSdi e dichiarato.
     * L'idSdi e' quello che rende l'alert cliccabile fino al documento (D-031). */
    S.punti.get(f.data).push({ eff, dich: r.prezzo_unitario || null, qty: r.qty,
                               num: f.numero || null, sdi: f.idSdi || null });
    /* TOLLERANZA = UN CENTESIMO, SECCO (nessuna componente relativa).
     * Prima era `max(0,02 EUR, 0,5% del totale)`: su una riga da 900 EUR ammetteva
     * 4,50 EUR di scarto fra dichiarato e pagato senza dire niente, cioe' tollerava
     * proprio gli sconti grossi che questa colonna esiste per mostrare. La fattura
     * elettronica e' in centesimi: sotto il centesimo c'e' l'arrotondamento del
     * fornitore, sopra c'e' una differenza economica reale. Misurato sul corpus:
     * 5.576 righe segnalate con la vecchia soglia, 6.242 con questa (+666 nascoste
     * dalla percentuale, tutte su righe di importo alto). */
    if (r.prezzo_unitario && diverge(r.qty * r.prezzo_unitario, r.totale))
      S.scontate++;                    // sconto di riga: il dichiarato non e' il pagato
    S.euro += r.totale;
    S.righe++;
    S.qty_viste.add(r.qty);
  }
}

const alert_prezzi = [];
const alert_scartate = [];
let serie_monodata = 0;
for (const S of serie.values()) {
  const date = [...S.punti.keys()].sort();
  if (date.length < 2) { serie_monodata++; continue; }
  /* ============ IL PREZZO DEL GIORNO E' UN PREZZO FATTURATO, NON UNA MEDIA ============
   * Piu' righe nello stesso giorno per lo stesso prodotto: serve UN prezzo unitario per
   * quel giorno. Prima era la MEDIA PONDERATA sui pezzi. Sbagliato, e non di poco: la
   * media ponderata fa DIPENDERE DALLA QUANTITA' un numero che per definizione e' gia'
   * normalizzato per unita' (EUR/kg, EUR/pz). Il cruscotto confronta listini, non spese:
   * quanto ne ho comprato non deve spostare di un centesimo il prezzo al kg mostrato.
   *
   * Effetto misurato sul corpus: 814 giorni-prezzo su 29.625 hanno piu' righe con prezzi
   * unitari diversi, 369 sono ambigui oltre AMB_RATIO. La media produceva numeri che NON
   * COMPAIONO IN NESSUNA FATTURA. Caso peggiore, quello che ha aperto la questione:
   * "Tovaglia Rotonda Diam. 300" LEVANTE 2.0, 30/06/2024 = 22 PZ a 59,00 + 38 PZ a 3,10;
   * media ponderata 23,597 EUR/pz, che il fornitore non ha mai scritto. Da li' usciva un
   * "-86,7%, impatto -2.782 EUR" mentre il prezzo vero e' 3,10 -> 3,15 (+1,6%): il
   * secondo alert per impatto di tutto l'elenco era interamente un artefatto aritmetico.
   *
   * Ora si prende LA RIGA MEDIANA PONDERATA sui pezzi: il prezzo unitario che copre la
   * meta' della merce di quel giorno. Tre proprieta' che la media non ha:
   *   1. e' un prezzo REALMENTE FATTURATO, risalibile a una riga e a un idSdi (D-031);
   *   2. non si sposta se cambiano le quantita' a prezzi invariati;
   *   3. e' robusta all'outlier, che qui e' la norma (voci diverse, stesso nome).
   * La ponderazione resta solo nella SCELTA di quale riga rappresenta il giorno, non nel
   * calcolo del prezzo: se un pezzo e' a 59 e trentotto sono a 3,10, il prezzo di quel
   * giorno e' 3,10, non una via di mezzo che nessuno ha pagato.
   * Alternativa scartata: il minimo. Piu' robusto ma sistematicamente ottimista, e su un
   * omaggio sfuggito a OMAGGIO_EUR avrebbe fatto da denominatore vicino a zero. */
  const rappr = dd => {
    const v = S.punti.get(dd);
    const q = sum(v, x => x.qty);
    if (!q) return null;
    const ord = [...v].sort((a, b) => a.eff - b.eff);
    let cum = 0, scelta = ord[0];
    for (const x of ord) { scelta = x; cum += x.qty; if (cum >= q / 2) break; }
    return scelta;
  };
  /* AMBIGUITA' DICHIARATA. Quando il fornitore mette due prezzi molto diversi sotto la
   * stessa descrizione, scegliere la riga mediana e' la risposta migliore ma resta una
   * SCELTA. Si conta e si spedisce, cosi' la vista lo scrive accanto alla riga: e' il
   * segnale che quella descrizione va spaccata in due referenze, non un dettaglio. */
  let gg_ambigui = 0;
  for (const [, v] of S.punti) {
    if (v.length < 2) continue;
    const mn = Math.min(...v.map(x => x.eff)), mx = Math.max(...v.map(x => x.eff));
    if (mx - mn >= TOL_CENT && mx >= mn * AMB_RATIO) gg_ambigui++;
  }
  const dIni = date[0], dFin = date[date.length - 1];
  /* Pagato e DICHIARATO vengono dalla STESSA riga: e' l'unico modo perche' la colonna
   * "dichiarato vs pagato" confronti due numeri dello stesso documento. Prima erano due
   * medie ponderate calcolate su insiemi diversi (il dichiarato solo sulle righe che lo
   * portavano), quindi divergevano per costruzione su ogni acquisto spezzato. */
  const rIni = rappr(dIni), rFin = rappr(dFin);
  if (!rIni || !rFin) continue;
  const pIni = rIni.eff, pFin = rFin.eff;
  if (!pIni || !pFin) continue;
  const d = (pFin - pIni) / pIni * 100;
  /* D-100 (08/10): NESSUNA SOGLIA. Fino al 07/10 una serie usciva solo con almeno l'8% fra
   * prima e ultima fornitura, e oltre il 150% diventava «da verificare» invece di un rincaro.
   * Walter: «eliminare il limite dell'8% e del 150%, l'alert e' su ogni centesimo, l'utente deve
   * poter vedere tutto». Ora esce ogni serie il cui prezzo e' cambiato almeno una volta di un
   * centesimo (la storia qui sotto ha due tappe o piu'), anche se l'ultimo prezzo e' tornato
   * uguale al primo (4 -> 6 -> 4). Sotto il centesimo e' l'arrotondamento della fattura. */

  /* ============ D-048/1 · LA STORIA COMPLETA, NON SOLO I DUE ESTREMI ============
   * Richiesta del committente: "tutte le variazioni che ci sono state, separate da
   * freccia (4 -> 6 -> 4), con data e fattura".
   * Il confronto primo-vs-ultimo resta il titolo della riga, ma da solo MENTE per
   * omissione: misurato sul corpus, le 400 serie spedite contengono 9.332 forniture e
   * il confronto ne guarda 800. Un prezzo salito e rientrato (4 -> 6 -> 4) esce come
   * "nessuna variazione" e non compare nemmeno; un picco isolato che capita di essere
   * l'ultimo acquisto diventa "il prezzo di oggi".
   *
   * SI SPEDISCONO I CAMBI, NON I PUNTI. Ogni data d'acquisto ripetuta allo STESSO
   * prezzo non e' informazione: e' la stessa notizia n volte. Misurato sull'intero
   * corpus: 25.866 punti-data contengono 6.353 cambi veri (24,6%), mediana 2 per
   * serie, massimo 41. Comprimere sui cambi porta la storia da ~1,6 MB a ~385 KB e
   * NON perde niente: `fino` e `n` dicono fin quando quel prezzo e' stato tenuto e su
   * quante forniture, quindi il numero di acquisti resta ricostruibile.
   * Soglia di cambio = TOL_CENT (un centesimo), la stessa del confronto
   * dichiarato/pagato: sotto il centesimo c'e' l'arrotondamento del fornitore.
   * Ogni tappa porta la PROVA (numero fattura + idSdi), altrimenti la catena e' un
   * racconto e non un documento (D-031). */
  const storia = [];
  for (const dd of date) {
    /* stesso criterio degli estremi: la riga mediana ponderata, non la media. Se la
       catena usasse un criterio diverso dal titolo, le tappe non tornerebbero con i
       due prezzi mostrati in testa alla riga. */
    const rp = rappr(dd);
    if (!rp) continue;
    const p = r3(rp.eff);
    const ult = storia[storia.length - 1];
    if (ult && Math.abs(p - ult.p) < TOL_CENT) { ult.fino = dd; ult.n++; continue; }
    storia.push({ d: dd, p, fino: dd, n: 1,
                  num: rp.num || null, sdi: rp.sdi || null });
  }
  if (storia.length < 2) continue;                     // mai cambiato, nemmeno di un centesimo

  /* ============ D-048/2 · ATTIVO vs NON PIU' ATTIVO ============
   * Misurato: 272 righe su 400 sono prodotti fermi da oltre un anno. La lista d'azione
   * mandava a telefonare su merce che non si compra piu', e il fornitore non ha nulla
   * da rinegoziare su un articolo dismesso.
   * SOGLIA ANCORATA AD `AL` (ultima fattura del corpus), NON A `Date.now()`: il payload
   * lo genera il notturno e viene riletto per giorni. Con "oggi" la stessa riga
   * cambierebbe classe a mezzanotte senza che nessun dato sia cambiato, e i test
   * diventerebbero instabili per costruzione. La data di riferimento va nel meta,
   * cosi' la vista puo' scriverla invece di farla indovinare. */
  const gg_da_ultimo = Math.round((new Date(AL) - new Date(dFin)) / 86400000);
  const attivo = gg_da_ultimo <= GG_ATTIVO;
  /* Il confronto dichiarato/pagato si fa sui VALORI CHE VANNO A SCHERMO, cioe' dopo
   * l'arrotondamento, non sui float interni. Misurato: pagato 3,3149 e dichiarato 3,30
   * distano 0,0149 internamente ma a schermo diventano "3,310 -> 3,300", cioe' un
   * centesimo esatto: con il flag calcolato sui float la riga mostrava due numeri
   * diversi e l'etichetta "= al pagato". Una colonna che contraddice le proprie celle
   * e' peggio di una colonna assente, quindi comanda il numero stampato. */
  const pIniS = r2(pIni), pFinS = r2(pFin);
  const dIniS = rIni.dich == null ? null : r3(rIni.dich);
  const dFinS = rFin.dich == null ? null : r3(rFin.dich);
  /* TETTO ARITMETICO SULL'IMPATTO: |impatto| <= speso sulla serie nel periodo.
   * L'impatto e' `variazione% x euro spesi`, cioe' "quanto sarebbe costato il periodo
   * intero al prezzo nuovo": e' una stima utile ma NON limitata, e su una variazione
   * del 60.000% restituisce 403.414 EUR su una serie da 670 EUR di spesa. Un numero
   * che supera il totale pagato non e' una stima aggressiva, e' aritmeticamente
   * impossibile: nessuna rinegoziazione puo' restituire piu' di quanto e' uscito.
   * Quindi si limita al TOTALE SPESO e si dichiara `impatto_limitato`, cosi' la vista
   * puo' dirlo invece di far leggere un massimo come se fosse una misura.
   * Effetto misurato sul corpus: somma degli |impatti| da 596.612 a 176.595 EUR, e in
   * testa all'elenco tornano i rincari veri (polpo, salmone) al posto dell'artefatto. */
  const impGrezzo = (pFin - pIni) / pIni * S.euro;
  const tetto = Math.abs(S.euro);
  const limitato = Math.abs(impGrezzo) > tetto + 0.005;
  const impatto = limitato ? Math.sign(impGrezzo) * tetto : impGrezzo;
  alert_prezzi.push({
    prodotto: S.desc, fornitore: S.forn, unita: S.um, categoria: S.categoria || null,
    prezzo_iniziale: pIniS, prezzo_attuale: pFinS,
    data_iniziale: dIni, data: dFin,
    forniture: date.length, euro_periodo: r2(S.euro),
    impatto_euro: r2(impatto),
    /* D-048: catena completa dei cambi + stato di attivita', entrambi dichiarati */
    storia,
    cambi: storia.length,
    /* giorni in cui la stessa descrizione portava prezzi unitari incompatibili: la vista
       lo dichiara, perche' il prezzo di quel giorno e' stato scelto fra piu' candidati */
    giorni_ambigui: gg_ambigui,
    attivo,
    giorni_da_ultimo: gg_da_ultimo,
    // dichiarati perche' la vista deve poter dire "e' un tetto, non una misura"
    impatto_limitato: limitato,
    impatto_grezzo: limitato ? r2(impGrezzo) : null,
    scostamento_pct: Math.round(d * 10) / 10,
    /* D-100: niente piu' «da verificare» oltre il 150% (era D-029): un +442% e' un rincaro come
       gli altri, e la prova (fatture e idSdi dei due estremi) e' sulla riga. Resta «alta» dal 18%. */
    severita: Math.abs(d) >= 18 ? "alta" : "media",
    righe: S.righe,
    // prova documentale: quantita' e numero fattura dei due estremi del confronto
    /* La quantita' NON entra nel prezzo (vedi `rappr`): viaggia solo come prova
       documentale della riga da cui il prezzo e' stato letto, per ritrovarla in fattura. */
    qty_iniziale: rIni.qty, qty_attuale: rFin.qty,
    fattura_iniziale: rIni.num, fattura_attuale: rFin.num,
    // D-031: l'idSdi rende l'alert risalibile al documento nello SdI
    sdi_iniziale: rIni.sdi, sdi_attuale: rFin.sdi,
    /* IL CONFRONTO DICHIARATO/PAGATO STA SUI DUE ESTREMI MOSTRATI, non sulla serie.
     * Com'era: la colonna si accendeva su `righe_scontate`, un contatore di TUTTA la
     * serie. Una riga scontata a gennaio faceva scrivere "sconto" accanto a due
     * estremi che coincidevano col dichiarato, e viceversa due estremi divergenti
     * uscivano marcati "= al pagato" se il resto della serie quadrava. La colonna
     * deve dire una cosa sola: i DUE numeri che hai davanti tornano con la fattura?
     * Tolleranza un centesimo per estremo, sul prezzo unitario. */
    dich_iniziale: dIniS,
    dich_attuale: dFinS,
    dich_diverge_iniziale: dIniS == null ? null : diverge(dIniS, pIniS),
    dich_diverge_attuale: dFinS == null ? null : diverge(dFinS, pFinS),
    righe_scontate: S.scontate,
    um_mancante: S.um === "(non indicata)",
  });
}
/* ordinamento per IMPATTO in euro, non per percentuale */
alert_prezzi.sort((a, b) => Math.abs(b.impatto_euro) - Math.abs(a.impatto_euro));

/* stesso prodotto/fornitore comprato con UNITA' DIVERSE: le serie restano separate
 * (giusto), ma il fatto va dichiarato, altrimenti il cliente vede due righe uguali. */
const perProdotto = new Map();
for (const S of serie.values()) {
  const k = (S.piva || S.forn) + "\u0000" + NORM_P(S.desc);
  if (!perProdotto.has(k)) perProdotto.set(k, { forn: S.forn, desc: S.desc, um: new Set() });
  perProdotto.get(k).um.add(S.um);
}
const alert_um_multiple = [...perProdotto.values()].filter(x => x.um.size > 1)
  .map(x => ({ prodotto: x.desc, fornitore: x.forn, unita: [...x.um].sort() }));

const serieOK = [...serie.values()].filter(s => s.punti.size >= 2);
/* Nessun tetto: tutte le serie confrontabili sono visibili. Il payload resta sotto
 * il limite serverless (verificato: tutto=2,58 MB gzip su 4,4 MB di limite). */
const alert_mostrati = alert_prezzi;
const alert_meta = {
  metodo: "prezzo effettivo (totale/quantita) della prima fornitura vs ultima, stesso fornitore e stessa descrizione in fattura",
  base_prezzo: "totale riga / quantita — sconti di riga inclusi",
  /* dichiarato a schermo: come si sceglie IL prezzo del giorno quando le righe sono piu'
     d'una. La quantita' non entra nel valore, solo nella scelta della riga. */
  prezzo_giorno: "riga mediana ponderata sui pezzi: un prezzo unitario realmente fatturato, non una media",
  ambiguita_rapporto: AMB_RATIO,
  alert_ambigui: alert_mostrati.filter(x => x.giorni_ambigui > 0).length,
  serie_confrontabili: serieOK.length,
  serie_totali: serie.size,
  serie_monodata,
  serie_con_sconti: serieOK.filter(s => s.scontate > 0).length,
  serie_um_mancante: serieOK.filter(s => s.um === "(non indicata)").length,
  um_multiple: alert_um_multiple.length,
  righe_scartate: scarti,
  /* D-100: nessuna soglia di variazione; un cambio conta da un centesimo (TOL_CENT) */
  soglia_cambio_eur: TOL_CENT, soglia_alta_pct: 18,
  /* dichiarata perche' la vista la scrive a schermo: una soglia che il cliente non
   * puo' leggere e' una soglia di cui deve fidarsi sulla parola. */
  tolleranza_dichiarato_eur: TOL_CENT,
  alert_dich_diverso: alert_mostrati.filter(x => x.dich_diverge_iniziale || x.dich_diverge_attuale).length,
  alert_dich_assente: alert_mostrati.filter(x => x.dich_iniziale == null && x.dich_attuale == null).length,
  /* omaggi simbolici: esclusi dal CONFRONTO, non dai dati. Dichiarati perche' un'esclusione
     che il cliente non puo' leggere e' un'esclusione di cui deve fidarsi sulla parola. */
  omaggio_soglia_eur: OMAGGIO_EUR,
  omaggi_righe: scarti.omaggio_simbolico,
  omaggi_euro: r2(euro_omaggi),
  /* quante righe dell'elenco mostrano un impatto LIMITATO al totale speso */
  impatto_limitato_n: alert_mostrati.filter(x => x.impatto_limitato).length,
  /* D-048 · ATTIVITA'. Il riferimento e' `AL`, non "oggi": il payload lo genera il
     notturno e viene riletto per giorni, quindi con Date.now() la stessa riga cambierebbe
     classe a mezzanotte senza che un solo dato sia cambiato. La vista deve poter scrivere
     la data di riferimento, non farla indovinare. */
  attivo_giorni: GG_ATTIVO,
  attivo_riferimento: AL,
  attivi_n: alert_mostrati.filter(x => x.attivo).length,
  dismessi_n: alert_mostrati.filter(x => !x.attivo).length,
  /* D-048 · STORIA. Dichiarati perche' la vista scrive "n tappe su m forniture": se il
     cliente non puo' leggere che i punti allo stesso prezzo sono compattati, legge la
     catena come se fosse l'elenco degli acquisti. */
  storia_soglia_eur: TOL_CENT,
  storia_tappe: alert_mostrati.reduce((t, x) => t + x.cambi, 0),
  storia_forniture: alert_mostrati.reduce((t, x) => t + x.forniture, 0),
  periodo: { da: DA, a: AL },
  /* tracciabilita' dichiarata: se non e' 100% va detto, non nascosto */
  tracciabilita_sdi_pct: alert_prezzi.length
    ? Math.round(1000 * alert_prezzi.filter(x => x.sdi_iniziale && x.sdi_attuale).length
        / alert_prezzi.length) / 10
    : null,
};
const alert_troncati = { mostrati: alert_mostrati.length, totali: alert_prezzi.length };

/* ------------------------------------------- magazzino: SOLO i carichi veri */
/* I carichi vengono dalle fatture (fonte solida). Gli scarichi NO: servirebbero
 * POS + ricette (D3+D1). Nella demo il consumo era simulato; qui non lo simulo.
 * Quindi: "acquistato negli ultimi 45 giorni", non "giacenza". Chiamarlo giacenza
 * sarebbe una parola falsa su un numero vero. */
const limite = new Date(new Date(AL).getTime() - 45 * 86400000).toISOString().slice(0, 10);
const carichi = new Map();
for (const f of acquisti) {
  if (f.data < limite) continue;
  for (const r of f.righe) {
    if (!r.riconosciuta) continue;
    const g = carichi.get(r.codice) || { prodotto: r.prodotto, categoria: r.categoria,
      unita: r.unita, carico: 0, valore: 0, ultimo_carico: "" };
    g.carico += r.qty; g.valore += r.totale;
    if (f.data > g.ultimo_carico) g.ultimo_carico = f.data;
    carichi.set(r.codice, g);
  }
}
const magazzino = [...carichi.values()].map(g => ({
  prodotto: g.prodotto, categoria: g.categoria, unita: g.unita,
  giacenza: null,                    // n/d per costruzione: manca lo scarico
  carico_45gg: r2(g.carico),
  valore: r2(g.valore),
  ultimo_lotto: null,                // non presente in FatturaPA
  ultimo_carico: g.ultimo_carico,
  copertura_gg: null,                // dipende dal consumo, che non conosco
})).sort((a, b) => b.valore - a.valore);

/* ------------------------- ricavi / coperti / food cost / referenze: ASSENTI */
/* Nessuna fonte. Il POS non c'e' (dipendenza D3), l'anagrafica ricette non c'e'
 * (D1). Restano array vuoti: le viste che li usano mostrano il blocco "fonte
 * assente" invece di numeri. E' l'unica scelta onesta con costi veri in casa. */
const ricavi = [], foodcost = [], referenze = [], camerieri = [];

/* ---------------------------- costi fissi: dalle fatture di SERVIZIO, non a mano */
/* Le utenze e i servizi ricorrenti arrivano come fatture: li aggrego per conto L1
 * e li presento come costi PERIODICI OSSERVATI, non come un canone dichiarato.
 * Affitto e personale NON sono in fattura elettronica (contratto e cedolini):
 * restano fuori, dichiarati come mancanti. */
const CONTI = require(path.join(ROOT, "config", "conti.json"));
const ETICHETTA = {
  "UTE-ENERGIA": "Energia elettrica", "UTE-GAS": "Gas", "UTE-ACQUA": "Acqua e fognatura",
  "SER-MANUT": "Manutenzioni", "SER-COMMERC": "Commercialista",
  "SER-SOFTWARE": "Software e POS", "SER-COLLAB": "Collaborazioni",
  "STR-AFFITTO": "Affitto", "STR-ASSIC": "Assicurazioni", "PER-DIPEND": "Personale",
};
const mesiCoperti = Math.max(1, Math.round((new Date(AL) - new Date(DA)) / 86400000 / 30.44));
const perConto = new Map();
for (const f of acquisti) {
  for (const r of f.righe) {
    if (!r.conto || /^MAT-/.test(r.conto)) continue;     // MAT-* = materie prime, non fissi
    /* La CLASSE di L0 e' l'ultima parola: una frigovetrina classificata `cespite`
     * non e' un costo periodico e non va divisa per i mesi, altrimenti compare un
     * "canone" mensile che non esiste. Stesso ragionamento per le partite
     * finanziarie (autofatture, sconti) e per la merce mal agganciata a un conto. */
    if (r.classe === "cespite" || r.classe === "finanziario" || r.classe === "merce") continue;
    perConto.set(r.conto, (perConto.get(r.conto) || 0) + r.totale);
  }
}
const costi_fissi = {}, fissi_class = {}, budget = {};
for (const [conto, tot] of [...perConto.entries()].sort((a, b) => b[1] - a[1])) {
  const voce = ETICHETTA[conto] || conto;
  costi_fissi[voce] = r2(tot / mesiCoperti);             // media mensile OSSERVATA
  fissi_class[voce] = (CONTI.conti && CONTI.conti[conto] && CONTI.conti[conto].classe) ||
    (/^UTE-/.test(conto) ? "Struttura" : /^PER-/.test(conto) ? "Personale" : "Servizi");
  budget[voce] = costi_fissi[voce];                      // nessun budget concordato: pari all'osservato
}

/* ----------------------------------------------------------------- centri */
/* I centri di lavoro (ristorante/pizzeria/lido/feste/DJ/bar) si distinguono sui
 * RICAVI, che non abbiamo. Sui costi di acquisto una fattura di pomodori non dice
 * a quale centro va. Quindi un solo centro dichiarato: non spalmo a percentuale. */
const centri = ["Non ripartito"];
const centro_cfg = { "Non ripartito": { margine: null, ticket: null } };

/* -------------------------------------------------------------------- mesi */
const mesi = [];
{
  let m = new Date(DA.slice(0, 7) + "-01");
  const fine = new Date(AL.slice(0, 7) + "-01");
  while (m <= fine) { mesi.push(m.toISOString().slice(0, 7)); m = new Date(m.getFullYear(), m.getMonth() + 1, 1); }
}

/* ------------------------------------------------------------------ payload */
const tassonomia = require(path.join(ROOT, "config", "tassonomia.json"));
const spesaTot = r2(sum(acquisti, f => f.totale));

/* ============ D-039 · COSA VIAGGIA AL CLIENTE, E PERCHE' NIENTE DI PIU' ============
 * Ogni campo di riga viene moltiplicato per 59.329 righe e attraversa rete, gunzip e
 * JSON.parse sul telefono del cliente. Un campo che nessuna vista legge non e'
 * documentazione: e' latenza. Misurato sul payload di produzione, i campi omessi qui
 * sotto pesavano 13,0 MB su 29,15 MB — il 45% di un payload che nessuno guardava.
 *
 * LA PROIEZIONE E' IN USCITA, NON ALLA NASCITA. Le righe restano complete dentro
 * questo script perche' i suoi stessi calcoli le usano: gli alert prezzi leggono
 * `classe` e `prezzo_unitario`, il magazzino legge `riconosciuta`, i costi fissi
 * leggono `classe`. Snellire alla fonte avrebbe svuotato tre viste SENZA UN ERRORE:
 * `if (r.classe === "cespite") continue` su `undefined` non lancia, salta.
 *
 * REGOLA PER CHI AGGIUNGE UN CAMPO: deve esistere una vista che lo legge. Verifica:
 *   grep -nE '\b(r|rg|x|v)\.<campo>\b' src/app.js src/views*.js src/cockpit.js
 * Se non torna nulla, il campo appartiene a `classificate.json` — il file di lavoro,
 * che non ha vincoli di peso — non al payload.
 *
 * OMESSI, con la prova (zero occorrenze nei sorgenti del client):
 *   conto_fonte, prezzo_unitario, categorizzata, riconosciuta, lotto, classe, motivo
 *   · `prezzo_unitario`: le viste lo ricalcolano come tot/qty sugli AGGREGATI di
 *     periodo (1,22 MB). Il valore PER RIGA, quando serve (D-176), viaggia come `pu`,
 *     solo sulle righe dove il PrezzoUnitario di fattura differisce da tot/qty.
 *   · `lotto`: `null` su tutte le 59.329 righe (D-009: non e' nella fattura
 *     elettronica, non lo invento). 0,68 MB di `null` spediti ogni volta.
 *   · `motivo`: il campo piu' pesante di tutti, 3,23 MB in 424 forme distinte. La coda
 *     in `views3` mostra il motivo calcolato a runtime da `match.js`, non questo. */
/* `gruppo` viaggia riga per riga perche' la vista di periodo riaggrega dalle righe
   (le finestre temporali sono sue): senza il campo, il quarto livello esisterebbe
   solo nell'albero "tutto" e sparirebbe scegliendo 12m. Costa ~25 byte/riga.
   L'EMOJI invece NON e' qui: ripetuta su 59.000 righe sarebbe ~1 MB di icone
   identiche. Viaggia una volta sola come dizionario (`emoji` nel payload) e la
   vista la aggancia per nome. Gruppo e zona (D-089) stanno in CAMPI_CLIENT_SE_PRESENTI. */
const CAMPI_CLIENT = ["prodotto", "categoria", "sottocategoria", "codice", "conto",
  "unita", "qty", "totale"];
/* Campi che viaggiano SOLO quando hanno un valore: `null` e assenza il client li legge allo
 * stesso modo (`r.gruppo == null` = sottocategoria senza dettaglio), e su 59.000 righe un
 * `"zona":null` ripetuto e' quasi un megabyte di niente. */
const CAMPI_CLIENT_SE_PRESENTI = ["gruppo", "zona"];
/* `pu` (D-176): il PrezzoUnitario di fattura, spedito solo dove serve, cioe' dove e' coerente col totale (`puRiga`) e
 * differisce dal quoziente totale / quantita' che il client calcolerebbe da solo: il resto del corpus non paga un byte. */
const puClient = r => {
  const pu = puRiga(r);
  return pu != null && Math.abs(pu - r.totale / r.qty) > 1e-9 ? pu : null;
};

function snellisci(fatture) {
  let omesse = 0;
  const out = fatture.map(f => {
    const righe = f.righe.map(r => {
      const o = {};
      for (const k of CAMPI_CLIENT) o[k] = r[k];
      /* `descrizione` coincide con `prodotto` in 58.038 righe su 59.329 (97,8%): sono
       * la stessa stringa ogni volta che la riga NON aggancia una referenza, cioe'
       * quasi sempre. Il client la legge gia' come `r.descrizione || r.prodotto`,
       * quindi ometterla quando e' uguale e' trasparente alle viste e vale 2,9 MB.
       * Non e' compressione furba: e' smettere di spedire due volte la stessa cosa. */
      if (r.descrizione !== r.prodotto) o.descrizione = r.descrizione;
      else omesse++;
      /* GRUPPO e ZONA (D-050, D-089): la zona sta solo sulle righe di un gruppo che ha zone,
       * poche centinaia su 59.000; il gruppo manca dove la sottocategoria non ha dettaglio. */
      for (const k of CAMPI_CLIENT_SE_PRESENTI) if (r[k] != null) o[k] = r[k];
      const pu = puClient(r);
      if (pu != null) o.pu = pu;
      return o;
    });
    return { idSdi: f.idSdi, numero: f.numero, data: f.data, fornitore: f.fornitore,
      piva: f.piva, e_nota_credito: f.e_nota_credito, righe, totale: f.totale };
  });
  out.descrizioni_omesse = omesse;
  return out;
}
const acquistiClient = snellisci(acquisti);

const payload = {
  meta: {
    locale: NOME_LOCALE, citta: "Bisceglie",
    generato: new Date().toISOString().slice(0, 19),
    periodo: { da: DA, a: AL },
    fonte: "aruba",                 // ← marcatore: web_build.js si RIFIUTA di committarlo
    /* VERSIONE DEL CONTRATTO (D-049). Dice CHI ha calcolato questi numeri, non quando.
     * E' l'unico campo che permette agli strati a valle di accorgersi che il codice
     * servito e' piu' nuovo del payload servito: senza, i campi nuovi arrivano
     * `undefined`, le viste li disegnano "—" e nessuno vede niente di rotto. */
    contratto: CONTRATTO.versione(),
    avviso: "DATI REALI dalle fatture elettroniche ricevute. Ricavi, coperti, food cost e "
      + "magazzino NON sono disponibili: mancano POS (D3) e anagrafica ricette (D1). "
      + "Le viste che li usano restano spente: nessun numero è stimato.",
    conteggi: ING.conteggi,
    finestra_ingestione: ING.finestra,
    rotta: ING.rotta,
    /* DUE coperture, perche' misurano due cose e confonderle fa sembrare rotto un
       motore che funziona. La contabile dice quanti euro finiscono nel conto giusto
       (per una bolletta basta il fornitore); quella sulle referenze dice quanti euro
       di MERCE hanno un prodotto identificato, ed e' l'unica che genera lavoro
       umano. Sul banco: 100% contabile contro 21,4% "euro" letto su tutto. */
    copertura: {
      righe: righeTot, righe_riconosciute: righeOk,
      righe_categorizzate: righeCat,
      righe_in_coda: righeTot - righeOk,
      /* TRE coperture, una per livello. Leggerne una al posto dell'altra e' il
         modo piu' rapido di credere rotto cio' che funziona:
           merceologica = il cliente vede "Pesce > Molluschi cefalopodi"  (L0)
           contabile    = l'euro finisce nel conto giusto del CE           (L1)
           referenze    = esiste lo SKU per food cost e alert prezzi       (L2)
         Solo la terza genera lavoro umano, e oggi e' quella che manca. */
      copertura_merceologica_pct: CLS.contatore ? CLS.contatore.copertura_merceologica_pct : null,
      copertura_euro_pct: CLS.contatore ? CLS.contatore.copertura_euro_pct : null,
      copertura_contabile_pct: CLS.contatore ? CLS.contatore.copertura_contabile_pct : null,
      copertura_referenze_pct: CLS.contatore ? CLS.contatore.copertura_referenze_pct : null,
      euro_merce: CLS.contatore ? CLS.contatore.euro_merce : null,
      euro_merce_in_coda: CLS.contatore ? CLS.contatore.euro_merce_in_coda : null,
      per_classe: CLS.contatore ? CLS.contatore.per_classe || [] : [],
      spesa_totale: spesaTot,
    },
    /* VISTE SPENTE — l'elenco lo decide chi COSTRUISCE i dati, non chi li disegna.
     * Regola: una vista si spegne quando la sua fonte non esiste, non quando e' brutta.
     * Non le lascio vuote e non le cancello: le mostro barrate col motivo in tooltip.
     * Vuote sarebbero ingannevoli (un margine a -100% sembra un dato); cancellate
     * farebbero credere al cliente che il prodotto non le abbia. Barrate dicono la
     * verita': il modulo esiste, la fonte no, e si sa cosa serve per accenderlo. */
    viste_spente: {
      cockpit: "Serve il POS: i quadranti confrontano ricavi e margine, che le fatture d'acquisto non contengono (D3)",
      overview: "Serve il POS: fatturato, margine lordo ed EBITDA non sono nelle fatture d'acquisto (D3)",
      ce: "Serve il POS: un conto economico con i soli costi darebbe un margine di -100%, che sembra un dato ed e' un artefatto (D3)",
      ricavi: "Serve il POS / corrispettivi telematici: nessuna fonte di ricavi e coperti (D3)",
      foodcost: "Serve l'anagrafica ricette (D1) e i ricavi per piatto (D3)",
      magazzino: "I carichi sono reali, gli scarichi no: servono POS + ricette oppure inventario manuale (D1+D3)",
      confronto: "Confronta periodi su ricavi e margine: senza POS confronterebbe due meta' di conto economico (D3)",
      budget: "Nessun budget concordato col cliente: sarebbe un confronto contro se stesso",
      stress: "Simula scenari su margine e prezzo di vendita: senza ricavi non c'e' nulla da stressare (D3)",
    },
    // Ciò che manca, scritto nel dato e non solo in un commento: le viste lo leggono.
    assenti: {
      ricavi: "nessuna fonte: serve il POS o i corrispettivi telematici (D3)",
      coperti: "nessuna fonte: serve il POS (D3)",
      foodcost: "serve l'anagrafica ricette (D1) + i ricavi per piatto (D3)",
      referenze: "serve lo scontrino elettronico per riga (D3)",
      magazzino_scarichi: "i carichi sono reali, gli scarichi richiedono POS+ricette o inventario manuale",
      affitto_personale: "non transitano da fattura elettronica: contratto e cedolini",
    },
  },
  centri, centro_cfg,
  /* `acquistiClient`, non `acquisti`: la proiezione snella di D-039. Il totale per
     fattura e ogni importo di riga sono identici — cambia solo cio' che nessuno legge. */
  ricavi, acquisti: acquistiClient, costi_fissi, fissi_class, budget,
  foodcost, alert_prezzi: alert_mostrati, alert_meta, alert_troncati,
  alert_um_multiple: alert_um_multiple.slice(0, 60),
  magazzino, camerieri, referenze, mesi,
  /* Le due code si TRONCANO nel payload, e va detto perche'. Sono liste di lavoro
     interno (righe da smaltire a mano): servono a mostrare che il lavoro e' tracciato,
     non a essere lette tutte dal browser. Intere pesano 2,9 MB su un file che deve
     stare sotto i 4,4 MB di risposta serverless. Il conteggio COMPLETO resta nei
     contatori, quindi nessun numero cambia: cambia quante righe di dettaglio si
     possono aprire. Ordinate per euro: le prime 400 sono quelle che contano. */
  coda: (CLS.coda || []).slice(0, 400),
  coda_troncata: { mostrate: Math.min(400, (CLS.coda || []).length), totali: (CLS.coda || []).length },
  /* Albero categoria > sottocategoria > prodotto giE0 aggregato da riclassifica.js
     sull'INTERO corpus. La vista di periodo continua a riaggregare dalle righe
     (le finestre temporali sono sue), ma questo serve al colpo d'occhio iniziale
     e a dichiarare quante categorie esistono davvero nei dati. */
  albero: CLS.albero || [],
  coda_merceologica: (CLS.coda_merceologica || [])
    .filter(g => Math.abs(g.euro) >= 0.005)
    .sort((a, b) => Math.abs(b.euro) - Math.abs(a.euro)).slice(0, 400),
  merceologia: (() => {
    const M = require(path.join(ROOT, "config", "merceologia.json"));
    return {
      classi: M.classi || {},
      /* MACRO: mappa categoria -> macro e ORDINE esplicito. L'ordine sta in config e
         non nel codice della vista perche' e' una scelta di lettura (FOOD prima di
         FORNITURE GENERALI, non alfabetico): in `views3.js` sarebbe invisibile a chi apre il config. */
      macro: M.macro ? { mappa: M.macro.mappa || {}, ordine: M.macro.ordine || [],
        non_classificato: M.macro.non_classificato || "NON CLASSIFICATO" } : null,
      /* Dizionario delle EMOJI (D-033): l'icona vive nel config accanto alla voce che
         descrive, non in un `switch` nella vista. Una categoria nuova senza icona e'
         un errore di config che `check_merceo.js` fa fallire, non un buco silenzioso
         a schermo. Il gruppo porta la sua emoji nella regola: qui si appiattisce in
         un dizionario nome -> emoji, che e' cio' che serve alla vista. */
      emoji: (() => {
        const E = M.emoji || {};
        const gruppi = {};
        for (const R of ((M.gruppi && M.gruppi.regole) || [])) gruppi[R.gruppo] = R.emoji;
        if (M.gruppi && M.gruppi.fallback) gruppi[M.gruppi.fallback.gruppo] = M.gruppi.fallback.emoji;
        return { macro: E.macro || {}, categorie: E.categorie || {},
          sottocategorie: E.sottocategorie || {}, gruppi };
      })(),
      /* Il nome della zona "non lo so" (D-089): la vista la mette in fondo e la segna come
         lavoro da fare, invece di leggerla come una provenienza. */
      zona_fallback: (M.gruppi && M.gruppi.zona_fallback) || null,
      /* Le zone di ogni gruppo che ne ha (D-090): la tendina dell'assegnazione a mano offre
         solo queste, nello stesso ordine del config. */
      zone: Object.fromEntries(((M.gruppi && M.gruppi.regole) || []).filter(R => Array.isArray(R.zone))
        .map(R => [R.gruppo, R.zone.map(z => z.zona)])),
      /* D-143: la zona «Altro» dei gruppi che ne hanno una (i gamberi): non e' «non lo so», ma la
         vista vi offre lo stesso la tendina dell'assegnazione a mano */
      zona_altro: Object.fromEntries(((M.gruppi && M.gruppi.regole) || []).filter(R => R.zona_altro)
        .map(R => [R.gruppo, R.zona_altro])),
      /* D-144: l'albero del config, {categoria: {sottocategoria: [gruppi]}}, per la tendina dello «Sposta»
         della scheda: si offrono anche le voci senza acquisti. Le sottocategorie hanno nomi unici. */
      albero: (() => {
        const A = {}, dove = {};
        for (const R of M.regole || []) {
          if (!R.categoria || !R.sottocategoria || R.categoria === "Non classificato") continue;
          (A[R.categoria] || (A[R.categoria] = {}))[R.sottocategoria] = A[R.categoria][R.sottocategoria] || [];
          dove[R.sottocategoria] = R.categoria;
        }
        for (const R of ((M.gruppi && M.gruppi.regole) || [])) {
          const c = dove[R.sotto];
          if (c && A[c][R.sotto].indexOf(R.gruppo) < 0) A[c][R.sotto].push(R.gruppo);
        }
        return A;
      })(),
    };
  })(),
  tassonomia, conti: CONTI,
};

/* ------------------------------------------------------------------- build */
const tpl = fs.readFileSync(path.join(ROOT, "src", "cruscotto.html"), "utf8");
/* USCITA SOLO-DATI (D-035). `--payload=file.json` scrive il payload e basta:
   niente HTML, niente app inline. Serve alla rotta nuova, in cui i dati vanno
   in uno store e la pagina li chiede a runtime. Sta qui e non in uno script a
   parte per la ragione di D-033: una metrica, una implementazione. Un secondo
   costruttore di payload divergerebbe dal primo in silenzio. */
const SOLO_JSON = opz("payload");
if (SOLO_JSON) {
  const dj = path.isAbsolute(SOLO_JSON) ? SOLO_JSON : path.join(ROOT, SOLO_JSON);
  fs.mkdirSync(path.dirname(dj), { recursive: true });
  fs.writeFileSync(dj, JSON.stringify(payload));
  const b = fs.statSync(dj).size;
  console.log(`✓ ${path.relative(ROOT, dj)} — ${(b / 1048576).toFixed(2)} MB · ` +
    `fonte ${payload.meta.fonte} · ${DA} → ${AL} (${mesiCoperti} mesi) · ` +
    `${acquisti.length} fatture, ${righeTot} righe`);
  process.exit(0);
}

const appJs = ["match.js", "app.js", "views1.js", "views3.js", "cockpit.js", "views_tracciabilita.js", "views2.js"]
  .map(f => fs.readFileSync(path.join(ROOT, "src", f), "utf8")).join("\n");
if (!tpl.includes("/*__APP__*/")) morte("placeholder /*__APP__*/ assente in src/cruscotto.html");
if (!tpl.includes("/*__DATA__*/null")) morte("placeholder /*__DATA__*/null assente in src/cruscotto.html");

const html = tpl
  .replace("/*__DATA__*/null", JSON.stringify(payload))
  .replace("/*__APP__*/", appJs);

fs.mkdirSync(path.join(ROOT, "dist"), { recursive: true });
const dest = path.join(ROOT, "dist", USCITA);
fs.writeFileSync(dest, html);

/* --------------------------------------------------------------- resoconto */
const kb = n => (n / 1024).toFixed(0) + " KB";
const fissiTot = r2(sum(Object.values(costi_fissi)));
console.log(`✓ dist/meduza-reale.html — ${kb(html.length)}

  FONTE REALE (fatture ricevute ${DA} → ${AL}, ${mesiCoperti} mesi)
    fatture ................ ${acquisti.length}
    righe .................. ${righeTot}  (categorizzate ${righeCat}, con referenza ${righeOk})
    spesa acquisti ......... ${spesaTot.toLocaleString("it-IT")} €
    categorie merceologiche . ${(CLS.albero || []).length} categorie · ${CLS.contatore ? CLS.contatore.copertura_merceologica_pct : "n/d"}% degli euro  (L0)
    classificato in contab .. ${CLS.contatore ? CLS.contatore.copertura_contabile_pct : "n/d"}%  (ogni euro nel suo conto)
    referenze sulla merce ... ${CLS.contatore ? CLS.contatore.copertura_referenze_pct : "n/d"}%  (food cost e alert prezzi)
    da smaltire a mano ...... ${CLS.contatore ? CLS.contatore.righe_merce_in_coda : "n/d"} righe di merce, ${CLS.contatore ? (CLS.contatore.euro_merce_in_coda || 0).toLocaleString("it-IT") : "n/d"} €
    referenze a scaffale ... ${carichi.size}
    alert prezzo ........... ${alert_prezzi.length}
    costi periodici/mese ... ${fissiTot.toLocaleString("it-IT")} € su ${Object.keys(costi_fissi).length} voci

  ASSENTI PER MANCANZA DI FONTE (n/d, non stimati)
    ricavi, coperti, scontrino medio ....... POS / corrispettivi telematici (D3)
    food cost, margine per piatto .......... anagrafica ricette (D1) + D3
    incassi per referenza .................. scontrino per riga (D3)
    giacenza di magazzino .................. carichi sì, scarichi no
    affitto e personale .................... fuori dalla fattura elettronica

  ⚠️  EBITDA e margine NON sono calcolabili senza i ricavi: le viste che li
      mostrano restano spente. È voluto: un margine inventato è peggio di un
      margine assente, perché sembra vero.

  Il file NON è committabile: porta meta.fonte="aruba" e scripts/web_build.js
  lo rifiuta di proposito (D-022). Per la demo online resta meduza-cruscotto.html.`);
