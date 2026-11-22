#!/usr/bin/env node
/* Collaudo della catena di ingestione reale, SENZA credenziali.
 *
 *   node scripts/check_ingest.js
 *
 * Come check_web.js, la maggior parte delle asserzioni verifica cose che NON
 * devono succedere. Qui il guasto temuto non e' un crash: e' un cruscotto che
 * mostra numeri con l'aria di essere veri quando la fonte non c'e'.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (!c) { ko++; console.error("FAIL " + m); } };
const eq = (a, b, m) => ok(a === b, m + " — atteso " + JSON.stringify(b) + ", ottenuto " + JSON.stringify(a));

/* ============================ 1 · la finestra non puo' scendere sotto 30 gg */
/* Il bug delle fatture differite: una fattura di merce consegnata il 3 puo'
   arrivare il 15 del mese dopo. Con finestra 7 giorni sparisce. */
{
  const src = fs.readFileSync(path.join(ROOT, "scripts", "ingest.js"), "utf8");
  ok(/Math\.max\(30,/.test(src), "ingest.js deve forzare giorni >= 30 a codice, non per convenzione");
  ok(!/process\.argv.*(pass|password)/i.test(src), "la password non deve mai arrivare da argv");
  ok(/ARUBA_PASS/.test(src) && /credenziali\.json/.test(src), "credenziali da env o da file 600");
  ok(/mode: 0o600/.test(src), "i file di stato con dati del cliente devono nascere a 600");
  /* Sola lettura verso Aruba. Il controllo va fatto sui PERCORSI chiamati, non sulle
     parole: cercare "accept" a testo libero inciampa sull'header `Accept:` e produce
     un falso allarme — un test che grida al lupo viene disattivato, e poi non protegge
     piu' nulla. Quindi: si estraggono le stringhe di path e si guarda solo dentro. */
  const codice = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const percorsi = (codice.match(/["'`]\/[A-Za-z0-9/_.{}$-]*["'`]/g) || []).map(s => s.slice(1, -1));
  for (const v of ["send", "accept", "reject", "delete", "upload", "cancel"]) {
    const colpevoli = percorsi.filter(p => new RegExp(v, "i").test(p));
    ok(!colpevoli.length, "ingest.js non deve chiamare endpoint di scrittura (" + v + "): " + colpevoli.join(", "));
  }
  // e i soli metodi HTTP ammessi sono GET e il POST del login
  const metodi = [...new Set((codice.match(/richiesta\("(\w+)"/g) || []).map(s => s.slice(11, -1)))];
  ok(metodi.every(m => m === "GET" || m === "POST"), "solo GET e il POST del token: trovati " + metodi.join(", "));
}

/* ============================ 2 · zero fatture NON e' un successo */
{
  const fixt = path.join(ROOT, "tmp", "ingest-vuoto");
  fs.mkdirSync(fixt, { recursive: true });
  const vuoto = { quando: "x", rotta: "test", finestra: { dal: "2026-01-01", al: "2026-02-01" },
    conteggi: {}, errori: [], avvisi: [], meta: [], fatture: [] };
  const reale = path.join(ROOT, "data", "reale");
  const bak = {};
  for (const f of ["fatture.json", "classificate.json"]) {
    const p = path.join(reale, f);
    if (fs.existsSync(p)) { bak[f] = fs.readFileSync(p); }
  }
  fs.mkdirSync(reale, { recursive: true });
  fs.writeFileSync(path.join(reale, "fatture.json"), JSON.stringify(vuoto));
  let uscita = 0, testo = "";
  try {
    execFileSync(process.execPath, [path.join(ROOT, "scripts", "build_reale.js")],
      { cwd: ROOT, stdio: "pipe" });
  } catch (e) { uscita = e.status; testo = String(e.stderr || "") + String(e.stdout || ""); }
  ok(uscita !== 0, "build_reale con 0 fatture deve uscire con errore, non produrre un cruscotto vuoto");
  ok(/non contiene fatture|non costruisco/.test(testo), "il messaggio deve dire perche' si e' fermato");
  for (const f of Object.keys(bak)) fs.writeFileSync(path.join(reale, f), bak[f]);
}

/* ============================ 3 · il payload reale non inventa la meta' mancante */
{
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "build_reale.js")], { cwd: ROOT, stdio: "pipe" });
  const html = fs.readFileSync(path.join(ROOT, "dist", "meduza-reale.html"), "utf8");
  /* `var` e non `const`: nel modo servito da database boot.js riassegna DATA dopo la
     fetch, e con `const` sarebbe un TypeError (D-035). Il test accetta entrambi perche'
     sta verificando il PAYLOAD, non la parola chiave; ma la parola chiave qui la si
     legge, cosi' se qualcuno tornasse a `const` questo test non fallirebbe di riflesso
     nascondendo la causa vera. */
  const m = html.match(/(?:var|const) DATA = (\{[\s\S]*?\});\n<\/script>/);
  ok(!!m, "il payload deve essere iniettato in dist/meduza-reale.html");
  const D = JSON.parse(m[1]);

  eq(D.meta.fonte, "aruba", "meta.fonte deve marcare l'origine reale");
  ok(D.acquisti.length > 0, "gli acquisti devono esserci: sono l'unica cosa che le fatture danno");

  // le sezioni senza fonte restano VUOTE, non riempite di zeri o di stime
  for (const k of ["ricavi", "foodcost", "referenze", "camerieri"])
    eq(D[k].length, 0, "senza fonte, D." + k + " deve restare vuoto (mai stimato)");
  for (const k of ["ricavi", "coperti", "foodcost", "referenze", "magazzino_scarichi", "affitto_personale"])
    ok(typeof D.meta.assenti[k] === "string" && D.meta.assenti[k].length > 10,
      "meta.assenti." + k + " deve spiegare quale fonte manca");

  // magazzino: i carichi sono reali, la giacenza NON esiste
  for (const g of D.magazzino) {
    ok(g.giacenza === null, "magazzino: la giacenza deve essere null senza gli scarichi (prodotto " + g.prodotto + ")");
    ok(g.copertura_gg === null, "magazzino: la copertura in giorni non e' calcolabile senza il consumo");
    ok(g.ultimo_lotto === null, "il lotto non esiste in FatturaPA: non va inventato");
    ok(g.carico_45gg >= 0, "il carico a 45 giorni e' un dato vero e deve esserci");
  }

  // nessuna riga persa: la coda entra negli acquisti come Non classificato
  const righeTot = D.acquisti.reduce((t, f) => t + f.righe.length, 0);
  eq(righeTot, D.meta.copertura.righe, "ogni riga fatturata deve comparire negli acquisti, anche se non classificata");
  const spesa = D.acquisti.reduce((t, f) => t + f.totale, 0);
  ok(Math.abs(spesa - D.meta.copertura.spesa_totale) < 0.05,
    "la spesa totale del payload deve quadrare con la somma delle fatture");
  /* Qui c'era un'asserzione sbagliata, e vale la pena dire perche': pretendeva
     `categoria === "Non classificato"` per ogni riga senza REFERENZA. Confondeva
     due livelli. Una riga puo' essere pesce senza che io sappia quale pesce: la
     categoria (L0, dalla descrizione) non ha bisogno dello SKU (L2, dall'anagrafica
     che il cliente non ha ancora). Con quella regola in piedi, 1107 righe di
     ovvio pesce e ovvie bevande dovevano dichiararsi ignote — e il cruscotto
     mostrava una torta "Non classificato 99%" su dati perfettamente leggibili.

     Poi le asserzioni sono rimaste rosse per un secondo motivo, indipendente e
     peggiore: leggevano `r.categorizzata`, `r.riconosciuta`, `r.descrizione` e
     `r.lotto` sulle righe del PAYLOAD, dove quei campi NON esistono.
       · `categorizzata`/`riconosciuta` vivono solo nel dato interno, e li' si chiamano
         `categorizzato` e `ref_ok` (nomi diversi: la 'a' finale non e' mai esistita);
       · D-039 ha ridotto il payload a CAMPI_CLIENT e li ha esclusi di proposito;
       · `descrizione` viaggia solo quando differisce da `prodotto` (2,9 MB risparmiati);
       · `lotto` non esiste nel PAYLOAD (D-009/D-059): e' nel DB (`riga.lotto`) ma non
         va spedito al cruscotto. L'asserzione riga 166 protegge ancora questo invariante.
     Leggere un campo assente da' `undefined`, e `!undefined` e' `true`: le liste
     "senza categoria"/"senza referenza" diventavano TUTTE le 59.329 righe. Da qui i 5
     rossi, che non segnalavano nessun difetto dei dati.

     🔴 E una di quelle asserzioni era VERDE per lo stesso motivo: `filter(r =>
     r.riconosciuta)` su un campo assente da' lista vuota, e `[].every(...)` e' `true`.
     Passava senza guardare niente. Un test che non protegge nulla ma si dichiara verde
     e' peggio di un test rosso, perche' nessuno va a controllarlo.

     Rifatte cosi': si asserisce su cio' che il payload SPEDISCE DAVVERO, usando le
     definizioni derivabili (`categoria === "Non classificato"` per L0, `codice != null`
     per L2), e ogni campo su cui si asserisce passa da `campoVivo()`. */
  const righeTutte = D.acquisti.flatMap(f => f.righe);
  const NC = "Non classificato";

  /* Guardia anti-verde-falso: un campo che non compare in NESSUNA riga rende vacua
     qualunque asserzione costruita su di esso. Va detto forte, non scoperto tra un anno. */
  const campoVivo = (k, atteso) => {
    const n = righeTutte.filter(r => k in r).length;
    ok(n === (atteso === undefined ? righeTutte.length : atteso),
      "il payload deve portare `" + k + "` su " + (atteso === undefined ? "tutte le" : atteso)
      + " righe (trovato " + n + "): un campo assente rende vacue le asserzioni che lo usano");
  };
  for (const k of ["prodotto", "categoria", "sottocategoria", "codice", "unita", "qty", "totale"])
    campoVivo(k);

  const senzaRef = righeTutte.filter(r => r.codice == null);      // L2 assente
  const senzaCat = righeTutte.filter(r => r.categoria === NC);    // L0 assente
  ok(senzaCat.length > 0 && senzaCat.length < righeTutte.length,
    "le righe senza categoria devono essere alcune, non zero e non tutte (trovate " + senzaCat.length + ")");
  ok(senzaRef.length > 0 && senzaRef.length < righeTutte.length,
    "le righe senza referenza devono essere alcune, non zero e non tutte (trovate " + senzaRef.length + ")");
  eq(righeTutte.length - senzaCat.length, D.meta.copertura.righe_categorizzate,
    "le righe con categoria vera devono essere tante quante `righe_categorizzate` dichiarate in meta");
  eq(righeTutte.length - senzaRef.length, D.meta.copertura.righe_riconosciute,
    "le righe con un codice referenza devono essere tante quante `righe_riconosciute` dichiarate in meta");
  ok(senzaCat.every(r => r.sottocategoria == null),
    "una riga senza CATEGORIA non puo' avere una sottocategoria: sarebbe ignota e precisa insieme");
  ok(righeTutte.filter(r => r.categoria !== NC).every(r => r.sottocategoria != null),
    "una riga categorizzata deve avere anche la sottocategoria: e' il livello che il cliente sfoglia");
  ok(righeTutte.filter(r => r.codice != null).every(r => r.categoria !== NC),
    "una riga con referenza ha per forza una categoria: L2 senza L0 sarebbe incoerente");
  ok(!righeTutte.some(r => "descrizione" in r && r.descrizione === r.prodotto),
    "`descrizione` non va spedita quando ripete `prodotto`: era il doppione da 2,9 MB di D-039");
  /* Cambiato: il nome «prodotto» ora e' ripulito anche senza referenza (nomeProdotto, lotti e numeri di consegna tolti, D-134/D-156): la descrizione grezza del fornitore
     viaggia quando DIFFERISCE dal nome (serve alla scheda e alla ricerca), mai quando lo ripete. */
  ok(senzaRef.every(r => !("descrizione" in r) || r.descrizione !== r.prodotto),
    "senza referenza la descrizione grezza del fornitore viaggia solo se diversa dal nome ripulito: mai un doppione");
  ok(righeTutte.every(r => !("lotto" in r)),
    "il lotto e' nel DB (riga.lotto, D-059) ma non nel payload: non va spedito al cruscotto (D-039)");
  ok(righeTutte.every(r => r.prodotto && typeof r.prodotto === "string"),
    "ogni riga deve avere un nome da mostrare: una riga senza nome e' una riga che il cliente non puo' contestare");
  ok(D.meta.copertura.copertura_merceologica_pct >= 90,
    "la copertura MERCEOLOGICA sul reale deve stare sopra il 90% degli euro, altrimenti la vista per categoria non serve a decidere nulla");
  ok(Array.isArray(D.albero) && D.albero.length >= 8,
    "il payload deve portare l'albero categoria > sottocategoria > prodotto, con almeno 8 categorie reali");
  {
    /* La richiesta esplicita del committente, verificata sul dato vero e non sul
       config: il polpo deve stare in Pesce > Molluschi cefalopodi. */
    const pesce = D.albero.find(a => a.categoria === "Pesce");
    ok(!!pesce, "il Pesce deve esistere come categoria nei dati reali");
    const cef = pesce && pesce.subs.find(s => s.sottocategoria === "Molluschi cefalopodi");
    ok(!!cef, "Pesce deve avere la sottocategoria 'Molluschi cefalopodi'");
    ok(cef && cef.prodotti.some(p => /POLPO/i.test(p.prodotto)),
      "il polpo delle fatture vere deve finire in Pesce > Molluschi cefalopodi (richiesta del committente)");
    ok(cef && cef.euro > 0, "la sottocategoria dei cefalopodi deve portare euro veri");
    const somma = D.albero.reduce((t, a) => t + a.euro, 0);
    ok(Math.abs(somma - D.meta.copertura.spesa_totale) < 1,
      "l'albero per categoria deve quadrare con la spesa totale: un albero che non somma e' un albero che perde righe");
  }

  /* alert prezzi — il contratto e' quello di D-029: prima fornitura contro ultima.
     L'asserzione chiedeva `prezzo_riferimento`, che era il nome del campo quando il
     confronto era "ultimo prezzo vs media delle precedenti": una definizione diversa
     della stessa metrica, sopravvissuta al cambio di regola. Ora si verifica cio' che
     la vista mostra davvero, inclusa la risalibilita' al documento (D-031): un alert
     senza i due estremi non e' verificabile, e un alert non verificabile e' un'opinione. */
  /* Cambiato: D.alert_prezzi porta TUTTE le variazioni di prezzo (le «serie» del Monitoraggio statistico, D-237); la soglia dell'8% la applica la vista, non il payload. */
  ok(D.alert_prezzi.every(a => a.prezzo_iniziale > 0 && a.prezzo_attuale > 0 && typeof a.scostamento_pct === "number"),
    "una variazione di prezzo deve avere i due estremi del confronto e lo scostamento calcolato (la soglia la applica la vista)");
  ok(D.alert_prezzi.every(a => a.data_iniziale && a.data && a.data_iniziale <= a.data),
    "il confronto va dalla PRIMA fornitura alla piu' recente, non al contrario (D-029)");
  ok(D.alert_prezzi.every(a => a.sdi_iniziale && a.sdi_attuale),
    "ogni alert deve risalire a entrambe le fatture via idSdi (D-031)");

  /* COLONNA DICHIARATO — il confronto sta sui DUE ESTREMI MOSTRATI (D-047).
     Prima la cella si accendeva su `righe_scontate`, un contatore di tutta la serie:
     poteva scrivere "sconto" con i due estremi identici al dichiarato e "= al pagato"
     con i due estremi divergenti. Qui si ricalcola la divergenza dai numeri che la
     riga porta con se': se il flag non e' d'accordo con i suoi propri valori, la
     colonna sta affermando il contrario di cio' che mostra. */
  {
    const conDich = D.alert_prezzi.filter(a => a.dich_iniziale != null || a.dich_attuale != null);
    ok(conDich.length > 0,
      "gli alert devono portare il prezzo dichiarato dei due estremi (trovati " + conDich.length + "): "
      + "senza, la colonna Dichiarato e' vacua");
    for (const k of ["dich_diverge_iniziale", "dich_diverge_attuale"])
      ok(D.alert_prezzi.filter(a => k in a).length === D.alert_prezzi.length,
        "ogni alert deve portare `" + k + "`: un campo assente rende vacua l'asserzione che lo usa");
    const TOL = D.alert_meta.tolleranza_dichiarato_eur;
    eq(TOL, 0.01, "la tolleranza dichiarato/pagato deve essere UN centesimo assoluto, dichiarata nel payload");
    const incoerenti = D.alert_prezzi.filter(a =>
      (a.dich_iniziale != null
        && a.dich_diverge_iniziale !== (Math.abs(a.dich_iniziale - a.prezzo_iniziale) >= TOL - 1e-9))
      || (a.dich_attuale != null
        && a.dich_diverge_attuale !== (Math.abs(a.dich_attuale - a.prezzo_attuale) >= TOL - 1e-9)));
    ok(incoerenti.length === 0,
      "il flag di divergenza deve seguire i due valori mostrati nella riga (incoerenti " + incoerenti.length
      + (incoerenti.length ? ": " + incoerenti[0].prodotto : "") + ")");
    // e il caso che ha aperto la questione deve risultare divergente, non "= al pagato"
    const cent = D.alert_prezzi.filter(a => a.dich_iniziale != null
      && Math.abs(a.dich_iniziale - a.prezzo_iniziale) < 0.02
      && Math.abs(a.dich_iniziale - a.prezzo_iniziale) >= 0.01 - 1e-9);
    ok(cent.every(a => a.dich_diverge_iniziale === true),
      "un centesimo esatto di scarto E' una divergenza, non arrotondamento: " + cent.length + " casi");
    /* la soglia non deve tornare percentuale: si legge dal file, non si riscrive nel test */
    const br = fs.readFileSync(path.join(ROOT, "scripts", "build_reale.js"), "utf8");
    ok(!/Math\.max\(0\.0[12],[^)]*0\.005\)/.test(br),
      "nessuna tolleranza relativa (max(cent, 0,5%)) fra dichiarato e pagato: su una riga da 900 EUR "
      + "lascerebbe passare 4,50 EUR");
    const fp = fs.readFileSync(path.join(ROOT, "src", "fatturapa.js"), "utf8");
    ok(!/prezzo_totale\) \* 0\.005/.test(fp),
      "nemmeno LINEA_NON_QUADRA deve usare una soglia in percentuale del totale riga");
  }

  /* TETTO ARITMETICO SULL'IMPATTO (D-047).
     L'impatto e' `variazione% x speso`: senza limite restituisce piu' euro di quanti ne
     sono usciti (misurato: 403.414 EUR su una serie da 670,68 EUR di spesa). Un numero
     impossibile in cima a un elenco ordinato per impatto sposta il KPI di testa e copre
     i rincari veri. Qui si verifica il limite sui dati SPEDITI, non nel codice. */
  {
    const A = D.alert_prezzi;
    for (const k of ["euro_periodo", "impatto_euro", "impatto_limitato"])
      eq(A.filter(x => k in x).length, A.length,
        "ogni alert deve portare `" + k + "`: senza, l'asserzione sul tetto e' vacua");
    const sfonda = A.filter(x => Math.abs(x.impatto_euro) > Math.abs(x.euro_periodo) + 0.02);
    ok(sfonda.length === 0,
      "nessun impatto puo' superare il totale speso sulla serie (" + sfonda.length + " violazioni"
      + (sfonda.length ? ": " + sfonda[0].prodotto + " " + sfonda[0].impatto_euro + " su "
          + sfonda[0].euro_periodo : "") + ")");
    // e dove il tetto morde, va DICHIARATO: un massimo letto come misura finisce in una telefonata
    const lim = A.filter(x => x.impatto_limitato);
    ok(lim.every(x => x.impatto_grezzo != null && Math.abs(x.impatto_grezzo) > Math.abs(x.impatto_euro)),
      "ogni impatto limitato deve portare la stima grezza, maggiore del valore mostrato (" + lim.length + " righe)");
    ok(A.filter(x => !x.impatto_limitato).every(x => x.impatto_grezzo == null),
      "chi non e' limitato non deve portare un `impatto_grezzo`: sarebbe un secondo numero senza significato");
    eq(D.alert_meta.impatto_limitato_n, lim.length,
      "alert_meta deve dichiarare quante righe hanno l'impatto limitato FRA QUELLE SPEDITE: "
      + "la vista lo scrive accanto al numero di alert mostrati, non a quello dell'elenco intero");
  }

  /* STORIA DELLE VARIAZIONI + ATTIVITA' (D-048).
     Il confronto primo-vs-ultimo guarda 2 punti su 9.332: da solo mente per omissione.
     Qui si verifica che la catena spedita sia COERENTE con gli estremi mostrati e che i
     due contatori dichiarati a schermo siano calcolati sulle righe SPEDITE (lezione di
     D-047: un numeratore su 789 accanto a un denominatore da 400 e' una frase falsa
     costruita con due numeri veri). */
  {
    const A = D.alert_prezzi, M = D.alert_meta;
    for (const k of ["storia", "cambi", "attivo", "giorni_da_ultimo"])
      eq(A.filter(x => k in x).length, A.length,
        "ogni alert deve portare `" + k + "`: senza, l'asserzione che lo usa e' vacua");
    ok(A.every(x => Array.isArray(x.storia) && x.storia.length >= 1),
      "ogni alert deve portare almeno una tappa: una catena vuota accanto a due prezzi "
      + "mostrati e' una colonna che contraddice la riga");
    /* la catena deve COMINCIARE dove comincia il confronto e FINIRE dove finisce.
       `fino` e non `d` sull'ultima tappa: le tappe sono i CAMBI, e l'ultimo prezzo puo'
       essere stato tenuto per piu' forniture. */
    const scollate = A.filter(x => x.storia[0].d !== x.data_iniziale
      || x.storia[x.storia.length - 1].fino !== x.data);
    ok(scollate.length === 0,
      "la catena deve partire dalla prima fornitura e arrivare all'ultima (" + scollate.length
      + " scollate" + (scollate.length ? ": " + scollate[0].prodotto : "") + ")");
    /* i due prezzi mostrati nel titolo della riga devono essere i due capi della catena,
       arrotondati come a schermo: se divergono, la freccia racconta un'altra storia. */
    const incoerenti = A.filter(x => {
      const p0 = Math.round(x.storia[0].p * 100) / 100;
      const pN = Math.round(x.storia[x.storia.length - 1].p * 100) / 100;
      return Math.abs(p0 - x.prezzo_iniziale) > 0.011 || Math.abs(pN - x.prezzo_attuale) > 0.011;
    });
    ok(incoerenti.length === 0,
      "i capi della catena devono coincidere con i prezzi mostrati (" + incoerenti.length
      + " incoerenti" + (incoerenti.length ? ": " + incoerenti[0].prodotto + " "
          + incoerenti[0].storia[0].p + " vs " + incoerenti[0].prezzo_iniziale : "") + ")");
    // tappe consecutive allo stesso prezzo = compattazione non avvenuta: sarebbe rumore spedito
    const gemelle = A.filter(x => x.storia.some((t, i) =>
      i && Math.abs(t.p - x.storia[i - 1].p) < M.storia_soglia_eur));
    ok(gemelle.length === 0,
      "due tappe consecutive non possono avere lo stesso prezzo (" + gemelle.length + " serie): "
      + "la catena spedisce i CAMBI, non le forniture");
    /* le forniture non si perdono nella compattazione: `n` per tappa le riconta tutte.
       E' l'asserzione che impedisce di "snellire" il payload perdendo il conteggio. */
    const perse = A.filter(x => x.storia.reduce((t, s) => t + s.n, 0) !== x.forniture);
    ok(perse.length === 0,
      "la somma delle forniture per tappa deve tornare con `forniture` (" + perse.length
      + " serie): comprimere sui cambi non deve perdere nemmeno un acquisto");
    ok(A.every(x => x.cambi === x.storia.length),
      "`cambi` deve contare le tappe spedite, non essere un secondo numero indipendente");
    // ogni tappa e' risalibile: senza numero di fattura la catena non e' contestabile (D-031)
    const cieche = A.filter(x => x.storia.some(t => !t.sdi));
    ok(cieche.length === 0,
      "ogni tappa deve portare l'idSdi della fattura (" + cieche.length + " serie con tappe cieche): "
      + "una catena non risalibile e' un racconto, non un documento");

    // ATTIVITA': soglia dichiarata, ancorata all'ultima fattura e NON a oggi
    eq(M.attivo_giorni, 365, "la soglia 'ancora attivo' deve essere dichiarata nel payload");
    eq(M.attivo_riferimento, D.meta.periodo.a,
      "la soglia va ancorata all'ultima fattura del corpus, non a Date.now(): con 'oggi' la "
      + "stessa riga cambierebbe scheda a mezzanotte senza che un dato sia cambiato");
    eq(M.attivi_n, A.filter(x => x.attivo).length,
      "alert_meta deve contare gli attivi FRA LE RIGHE SPEDITE");
    eq(M.dismessi_n, A.filter(x => !x.attivo).length,
      "alert_meta deve contare i dismessi FRA LE RIGHE SPEDITE");
    eq(M.attivi_n + M.dismessi_n, A.length,
      "attivi + dismessi deve fare il totale spedito: una terza classe implicita nasconderebbe righe");
    const male = A.filter(x => x.attivo !== (x.giorni_da_ultimo <= M.attivo_giorni));
    ok(male.length === 0,
      "il flag `attivo` deve derivare da `giorni_da_ultimo` e dalla soglia dichiarata ("
      + male.length + " incoerenti)");
    ok(M.attivi_n > 0 && M.dismessi_n > 0,
      "entrambe le schede devono avere righe (attivi " + M.attivi_n + ", dismessi " + M.dismessi_n
      + "): una scheda vuota rende vacuo il filtro e muta la dichiarazione a schermo");
    /* i dismessi NON sono stati buttati: restano nel payload. E' l'asserzione che impedisce
       di "pulire" la vista filtrando alla fonte, che e' esattamente cio' che D-009 vieta. */
    ok(A.filter(x => !x.attivo).length > 0,
      "i prodotti non piu' attivi devono restare nel payload: si filtrano a schermo, non alla fonte");
    eq(M.storia_forniture, A.reduce((t, x) => t + x.forniture, 0),
      "le forniture dichiarate devono essere quelle delle righe spedite");
    eq(M.storia_tappe, A.reduce((t, x) => t + x.cambi, 0),
      "le tappe dichiarate devono essere quelle delle righe spedite");
  }

  /* OMAGGI SIMBOLICI: fuori dalle SERIE DI PREZZO, dentro gli ACQUISTI (D-047).
     Una riga da 1-2 centesimi usata come base di partenza produce +60.150%. Ma se
     sparisse anche dagli acquisti, la spesa totale non quadrerebbe piu' con le fatture:
     e' esclusa da un confronto, non dai dati. Le due cose si verificano insieme. */
  {
    const M = D.alert_meta;
    eq(M.omaggio_soglia_eur, 0.05, "la soglia dell'omaggio simbolico deve essere dichiarata nel payload");
    ok(M.omaggi_righe > 0,
      "gli omaggi simbolici esclusi devono essere CONTATI (trovati " + M.omaggi_righe + "): "
      + "un'esclusione a zero rende vacua l'asserzione e muta la dichiarazione a schermo");
    eq(M.omaggi_righe, M.righe_scartate.omaggio_simbolico,
      "il conteggio degli omaggi deve venire dallo stesso contatore degli scarti, non da una seconda somma");
    ok(M.omaggi_euro >= 0 && M.omaggi_euro < 50,
      "gli omaggi simbolici valgono pochi euro in tutto (" + M.omaggi_euro + " EUR): se salissero, "
      + "la soglia sta mangiando prezzi veri");
    // nessuna serie di prezzo puo' nascere da una riga simbolica: l'artefatto si riconosce
    // dalla variazione a quattro cifre (RAVIOLI 0,02 -> 12,05 = +60.150%), non dal prezzo basso.
    const assurde = D.alert_prezzi.filter(x => Math.abs(x.scostamento_pct) >= 10000);
    ok(assurde.length === 0,
      "nessuna variazione a quattro cifre puo' restare in elenco (" + assurde.length + " trovate"
      + (assurde.length ? ": " + assurde[0].prodotto + " " + assurde[0].scostamento_pct + "%" : "")
      + "): e' il segno che una riga da pochi centesimi e' finita a fare da base di partenza");
    /* NON si asserisce "nessun estremo <= 5 cent": e' l'asserzione sbagliata, e l'ha detto
       il test stesso bocciando tre righe sane. VITE TX a 0,03 EUR/PZ su 15.000 pezzi e
       BICCHIERE a 0,04 EUR/CF sono prezzi unitari veri, non omaggi: quello che non e' un
       prezzo e' il TOTALE DI RIGA da pochi centesimi. Confondere prezzo unitario basso con
       riga simbolica avrebbe cancellato 1.901 EUR di viti dal confronto. */
    /* e la spesa totale NON deve essere cambiata: gli omaggi restano negli acquisti.
       Questa e' l'asserzione che impedisce di "risolvere" un artefatto buttando righe. */
    const spesaAcq = D.acquisti.reduce((t, f) => t + f.totale, 0);
    ok(Math.abs(spesaAcq - D.meta.copertura.spesa_totale) < 0.05,
      "escludere gli omaggi dalle serie non deve toccare la spesa totale degli acquisti");
  }

  // i centri di lavoro non si spalmano a percentuale
  eq(D.centri.length, 1, "senza ricavi non si puo' attribuire un acquisto a un centro: uno solo, dichiarato");
  eq(D.centri[0], "Non ripartito", "il centro unico deve dire di essere non ripartito");
}

/* ============================ 4 · le viste spengono cio' che non ha fonte */
{
  const app = fs.readFileSync(path.join(ROOT, "src", "app.js"), "utf8");
  ok(/haRicavi/.test(app), "app.js deve sapere se i ricavi esistono");
  ok(/fatt = haRicavi \? sum/.test(app), "il fatturato deve essere null, non 0, quando la fonte manca");
  ok(/ebitda: fatt == null \? null/.test(app), "EBITDA senza ricavi = null: uno zero sarebbe un numero falso credibile");
  ok(/for \(const f of D\.acquisti \|\| \[\]\) set\.add/.test(app),
    "i mesi devono venire da ricavi UNION acquisti, altrimenti senza POS le viste a mesi crashano");
  const v2 = fs.readFileSync(path.join(ROOT, "src", "views2.js"), "utf8");
  ok(/D\.meta\.fonte !== "aruba"/.test(v2), "la banda «AMBIENTE DIMOSTRATIVO» compare solo se i dati NON sono reali (fonte diversa da aruba)");
  /* Cambiato: la banda gialla della «meta' mancante» sui dati reali non c'e' piu'; l'invariante che conta e' che con fonte reale non si dica «dimostrativo». */
  ok((v2.match(/AMBIENTE DIMOSTRATIVO<\/b>/g) || []).length === 1, "il testo «AMBIENTE DIMOSTRATIVO» sta in un solo punto: il ramo della banda demo");
}

/* ============================ 5 · l'HTML reale non e' committabile ne' deployabile */
{
  const wb = fs.readFileSync(path.join(ROOT, "scripts", "web_build.js"), "utf8");
  ok(/fonte.{0,12}aruba/i.test(wb), "web_build.js deve rifiutare un HTML con dati reali (D-022)");
  const gi = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
  ok(/^dist\/?$/m.test(gi) || /dist/.test(gi), "dist/ resta fuori da git");
  let ignorato = true;
  try { execFileSync("git", ["check-ignore", "-q", "data/meduza/reale/fatture.json"], { cwd: ROOT }); }
  catch (_) { ignorato = false; }
  ok(ignorato, "data/<locale>/reale/ (fatture vere del cliente) DEVE essere ignorato da git");
}

/* ============================ 6 · rotta D (ZIP dal pannello): l'unica senza prerequisiti */
/* Le rotte A/B dipendono da permessi Aruba che non controlliamo: il direct grant puo'
   rispondere `unauthorized_client` e in quel caso le credenziali non bastano. La rotta
   ZIP non ha prerequisiti, quindi e' quella che DEVE essere collaudata piu' a fondo:
   e' il piano che regge il giorno in cui gli altri due cadono. */
{
  const G = require(path.join(ROOT, "scripts", "gen_fatture_aruba.js"));
  const zsrc = fs.readFileSync(path.join(ROOT, "scripts", "ingest_zip.js"), "utf8");
  const tmp = path.join(ROOT, "tmp", "chk-zip");
  const reale = path.join(ROOT, "data", "reale");

  /* nessuna rete e nessuna credenziale in questa rotta: e' il suo valore */
  ok(!/https?:\/\//.test(zsrc.replace(/\/\*[\s\S]*?\*\//g, "")),
    "ingest_zip.js non deve fare rete: legge file, non parla con Aruba");
  ok(!/ARUBA_PASS|password/i.test(zsrc.replace(/\/\*[\s\S]*?\*\//g, "")),
    "la rotta ZIP non deve toccare credenziali");
  ok(/lo ZIP non porta la data di ricezione/.test(zsrc),
    "la finestra dichiarata deve dire che si basa sulla data documento, non sulla ricezione");

  /* backup dello stato reale: questo test lo sovrascrive */
  const bak = {};
  for (const f of ["fatture.json", "classificate.json", "visti.json"]) {
    const p = path.join(reale, f);
    if (fs.existsSync(p)) bak[f] = fs.readFileSync(p);
  }
  const ripristina = () => {
    for (const f of ["fatture.json", "classificate.json", "visti.json"]) {
      const p = path.join(reale, f);
      if (bak[f]) fs.writeFileSync(p, bak[f], { mode: 0o600 });
      else if (fs.existsSync(p)) fs.unlinkSync(p);
    }
  };

  const corri = args => {
    try {
      return { stato: 0, testo: String(execFileSync(process.execPath,
        [path.join(ROOT, "scripts", "ingest_zip.js")].concat(args), { cwd: ROOT, stdio: "pipe" })) };
    } catch (e) { return { stato: e.status, testo: String(e.stdout || "") + String(e.stderr || "") }; }
  };

  try {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(path.join(tmp, "xml"), { recursive: true });
    const corpus = G.generaCorpus();
    corpus.fatture.forEach((f, i) => fs.writeFileSync(
      path.join(tmp, "xml", "IT" + (f.piva || "0") + "_" + String(i + 1).padStart(5, "0") + ".xml"),
      G.fatturaXml(f)));
    const righeAttese = corpus.fatture.reduce((s, f) => s + f.righe.length, 0);

    /* --- 6a · una cartella di XML e' una fonte valida quanto uno zip --- */
    fs.rmSync(path.join(reale, "visti.json"), { force: true });
    let r = corri([path.join(tmp, "xml"), "--secco"]);
    eq(r.stato, 0, "la rotta ZIP deve leggere anche una cartella di XML");
    let ING = JSON.parse(fs.readFileSync(path.join(reale, "fatture.json"), "utf8"));
    eq(ING.fatture.length, corpus.fatture.length, "tutte le fatture della cartella devono essere lette");
    eq(ING.fatture.reduce((s, f) => s + f.righe.length, 0), righeAttese,
      "nessuna riga persa nel passaggio XML -> record canonico");
    ok(/ZIP/.test(ING.rotta), "la rotta va dichiarata nel dato: chi guarda deve sapere da dove vengono i numeri");
    ok(ING.finestra.base && /documento/.test(ING.finestra.base),
      "la finestra deve dichiarare che si basa sulla data documento");

    /* --- 6b · dedup: la seconda passata non duplica un solo euro --- */
    const euro1 = JSON.parse(fs.readFileSync(path.join(reale, "classificate.json"), "utf8")).contatore.euro_totali;
    r = corri([path.join(tmp, "xml"), "--secco"]);
    ok(r.stato !== 0, "ri-ingerire gli stessi file non deve essere un successo silenzioso");
    ok(/ZERO fatture nuove/.test(r.testo), "il messaggio deve dire che erano tutte gia' viste");
    const dopo = JSON.parse(fs.readFileSync(path.join(reale, "classificate.json"), "utf8")).contatore.euro_totali;
    eq(dopo, euro1, "il dedup deve impedire il raddoppio della spesa (la classe di bug piu' costosa, D-014)");

    /* --- 6c · zip, anche annidato: Aruba impacchetta uno zip per mese --- */
    const { execFileSync: ex } = require("child_process");
    let zipOk = true;
    try {
      ex("zip", ["-q", "-r", path.join(tmp, "tutto.zip"), "xml"], { cwd: tmp, stdio: "pipe" });
      fs.mkdirSync(path.join(tmp, "nido"), { recursive: true });
      fs.copyFileSync(path.join(tmp, "tutto.zip"), path.join(tmp, "nido", "mese.zip"));
      ex("zip", ["-q", "-r", path.join(tmp, "annidato.zip"), "nido"], { cwd: tmp, stdio: "pipe" });
    } catch (_) { zipOk = false; }
    if (zipOk) {
      fs.rmSync(path.join(reale, "visti.json"), { force: true });
      r = corri([path.join(tmp, "tutto.zip"), "--secco"]);
      eq(r.stato, 0, "uno zip di XML deve essere letto senza dipendenze esterne (zlib nativo)");
      eq(JSON.parse(fs.readFileSync(path.join(reale, "fatture.json"), "utf8")).fatture.length,
        corpus.fatture.length, "lo zip deve dare le stesse fatture della cartella");

      fs.rmSync(path.join(reale, "visti.json"), { force: true });
      r = corri([path.join(tmp, "annidato.zip"), "--secco"]);
      eq(r.stato, 0, "uno zip DENTRO uno zip deve essere aperto: Aruba impacchetta per mese");
      eq(JSON.parse(fs.readFileSync(path.join(reale, "fatture.json"), "utf8")).fatture.length,
        corpus.fatture.length, "lo zip annidato non deve perdere fatture");
    } else {
      ok(false, "`zip` non disponibile: il collaudo della rotta ZIP e' incompleto");
    }

    /* --- 6d · uno zip vuoto o sbagliato NON e' 'zero fatture' --- */
    if (zipOk) {
      fs.mkdirSync(path.join(tmp, "vuoto"), { recursive: true });
      fs.writeFileSync(path.join(tmp, "vuoto", "lettera.txt"), "niente fatture qui");
      try { ex("zip", ["-q", "-r", path.join(tmp, "vuoto.zip"), "vuoto"], { cwd: tmp, stdio: "pipe" }); } catch (_) {}
      fs.rmSync(path.join(reale, "visti.json"), { force: true });
      r = corri([path.join(tmp, "vuoto.zip"), "--secco"]);
      ok(r.stato !== 0, "uno zip senza fatture deve fallire, non produrre un cruscotto vuoto");
      ok(/nessun file/.test(r.testo), "e deve dire che lo ZIP e' sbagliato o vuoto");
    }

    /* --- 6e · un percorso inesistente si ferma subito, non a valle --- */
    r = corri([path.join(tmp, "non-esiste.zip")]);
    eq(r.stato, 64, "percorso inesistente: errore d'uso (64), non un crash");
    r = corri([]);
    eq(r.stato, 64, "senza argomenti deve spiegare come si ottiene lo ZIP dal pannello");
    ok(/Seleziona tutti/.test(r.testo), "le istruzioni per il pannello vanno nel messaggio d'errore");

    /* --- 6f · vai.sh instrada da solo: numero = credenziali, percorso = zip --- */
    const vai = fs.readFileSync(path.join(ROOT, "scripts", "vai.sh"), "utf8");
    ok(/if \[ -e "\$ARG" \]/.test(vai), "vai.sh deve riconoscere un percorso e usare la rotta ZIP");
    ok(/ingest_zip\.js/.test(vai), "vai.sh deve poter invocare la rotta ZIP");
    ok(/Seleziona tutti/.test(vai),
      "se le rotte automatiche cadono, vai.sh deve dire come avere i dati veri comunque");
  } finally {
    ripristina();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (ko) { console.error("\nINGEST KO — " + ko + " asserzioni fallite su " + n); process.exit(1); }
console.log("INGEST OK — " + n + " asserzioni (finestra, sola lettura, zero-non-e-successo, niente stime, rotta ZIP, git)");
