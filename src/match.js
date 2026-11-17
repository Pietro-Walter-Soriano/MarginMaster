/* MEDUZA — motore di classificazione. Nessuna dipendenza esterna.
   Gira identico in Node (scripts/check_match.js) e nel browser (window.MEDUZA_MATCH).

   Due livelli, indipendenti (D-013):
     L1  fornitore  -> conto            (P.IVA, poi token ragione sociale)
     L2  riga fattura -> referenza      (alias esatto, poi fuzzy GATED dai token)

   Principio non negoziabile: un falso positivo e' peggio di nessun match.
   Un match sbagliato inquina il food cost in silenzio; una riga in coda urla.
   Percio' ogni dubbio (score basso, testa a testa, token escluso, unita' ignota)
   NON diventa un match: diventa una riga in coda con il suo motivo.               */

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MEDUZA_MATCH = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* ============================================================ parametri */
  const P = {
    /* 0.54 non e' un numero scelto a gusto: la griglia del banco di prova
       (scripts/bench_aruba.js --griglia) mostra 0 errori gravi fino a 0.30, ed
       e' il GATE DEI TOKEN a discriminare, non la soglia. 0.54 prende il massimo
       richiamo (89,9%) restando 24 centesimi sopra il muro dei decoy: margine
       di sicurezza ampio anche per descrizioni che il corpus non ha previsto.
       Era 0.62, che pero' era un punto capitato, non tarato: costava 7 punti
       di richiamo senza comprare nessuna precisione in piu'.               */
    SOGLIA: 0.54,      // score minimo per accettare un fuzzy
    MARGINE: 0.08,     // distacco minimo dal secondo classificato
    PESO_TOKEN: 0.6,   // quanto conta la sovrapposizione di parole
    PESO_TRI: 0.4,     // quanto conta la similarita' di trigrammi
  };

  /* ======================================================== normalizzazione */

  // Abbreviazioni che i fornitori usano in fattura. Espanse SOLO per il fuzzy:
  // le esclusioni si valutano anche sulla forma non espansa, cosi' un'espansione
  // non puo' nascondere un token escluso.
  const ABBR = {
    "MOLL": "MOLLUSCHI", "BIV": "BIVALVI", "CEF": "CEFALOPODI",
    "FR": "FRESCO", "FRESC": "FRESCO", "ALLEV": "ALLEVAMENTO",
    "GAMB": "GAMBERO", "GAMBER": "GAMBERO", "BRANZ": "BRANZINO", "SPIG": "SPIGOLA",
    "SURG": "SURGELATO", "CONG": "CONGELATO",
    "MOZZ": "MOZZARELLA", "PARM": "PARMIGIANO", "REGG": "REGGIANO",
    "FIORDIL": "FIORDILATTE", "STRACC": "STRACCIATELLA",
    "FAR": "FARINA", "SEM": "SEMOLA", "RIMAC": "RIMACINATA", "SEMOL": "SEMOLA",
    "POM": "POMODORINO", "INSAL": "INSALATA", "MISTIC": "MISTICANZA",
    "OLIO": "OLIO", "EXTRAV": "EXTRAVERGINE", "EVO": "EXTRAVERGINE OLIVA",
    "E V O": "EXTRAVERGINE OLIVA",
    "DETERG": "DETERGENTE", "DET": "DETERGENTE", "PROF": "PROFESSIONALE",
    "ART": "ARTIGIANALE", "ARTIG": "ARTIGIANALE",
    "NAT": "NATURALE", "FRIZZ": "FRIZZANTE",
    "BOT": "BOTTIGLIA", "BOTT": "BOTTIGLIA",
    "SCOTT": "SCOTTONA", "F QUARTO": "QUARTO",
    "TOVAGL": "TOVAGLIATO", "MONOUS": "MONOUSO",
    "PZ": "PZ", "CT": "CT",
  };

  // Parole che non identificano il prodotto: unita', confezioni, riempitivi.
  // Restano nella stringa (servono al trigramma) ma non pesano sul token score.
  const RUMORE = new Set(["KG", "LT", "L", "CL", "ML", "GR", "G", "PZ", "NR", "N",
    "CT", "CASSA", "CASSE", "COLLO", "CARTONE", "CRT", "SACCO", "SACCHI", "BUSTA",
    "BUSTE", "TANICA", "LATTA", "BOT", "BOTT", "BOTTIGLIA", "CONF", "CONFEZIONE",
    "DA", "DI", "DEL", "DELLA", "IL", "LA", "LO", "E", "CON", "AL", "A", "IN",
    "PER", "SU", "TIPO", "QUALITA", "EXTRA", "PRIMA"]);

  /** Normalizzazione base: MAIUSCOLO, senza accenti, punteggiatura -> spazio.
   *  `MOLL.BIV.VIVI CT/10` -> `MOLL BIV VIVI CT 10`
   *  `OLIO E.V.O. CORATINA` -> `OLIO E V O CORATINA`                          */
  function norm(s) {
    if (s == null) return "";
    return String(s)
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // accenti
      .toUpperCase()
      .replace(/['`\u2018\u2019\u201c\u201d]/g, " ")
      .replace(/[^A-Z0-9]+/g, " ")                      // punteggiatura -> spazio
      .replace(/\s+/g, " ")
      .trim();
  }

  /** Via il codice articolo del fornitore messo in testa alla descrizione:
   *  `ART.6397 POLPO`, `COD 12345 BURRATA`, `12345 - ZUCCHINE`.
   *  Due motivi per toglierlo: (a) e' rumore che diluisce i token del prodotto
   *  e abbassa lo score; (b) `ART` verrebbe espanso in `ARTIGIANALE` da ABBR,
   *  che e' peggio del rumore — inventa una parola che nella riga non c'era.
   *  Vincolo stretto: solo in TESTA e solo con 3+ cifre, altrimenti mangerebbe
   *  `BIRRA ART.33 CL`, dove `ART.33` vuol dire davvero artigianale 33cl.    */
  function viaCodiceArticolo(n) {
    const t = n
      .replace(/^(?:ART|ARTICOLO|COD|CODICE|RIF)\s+0*\d{3,}\s+/, "")
      .replace(/^0*\d{4,}\s+/, "")
      .trim();
    return t || n;                 // mai svuotare la descrizione
  }

  /** Forma espansa: norm + abbreviazioni sciolte. Usata per alias esatto e fuzzy. */
  function expand(s) {
    let n = viaCodiceArticolo(norm(s));
    // multi-parola prima (E V O, F QUARTO), poi parola singola
    for (const k of Object.keys(ABBR)) {
      if (k.indexOf(" ") === -1) continue;
      n = n.split(k).join(ABBR[k]);
    }
    n = n.split(" ").map(w => ABBR[w] || w).join(" ");
    return n.replace(/\s+/g, " ").trim();
  }

  /** Un token e' presente se compare a INIZIO DI PAROLA.
   *  Serve per gli stemmi (`COZZ` in `COZZE`) senza i falsi positivi del
   *  substring nudo. Regge anche i token con spazio (`12 MESI`) e numerici.   */
  function hasToken(s, token) {
    const t = norm(token);
    if (!t) return false;
    let i = s.indexOf(t);
    while (i !== -1) {
      const prev = i === 0 ? " " : s[i - 1];
      if (!/[A-Z0-9]/.test(prev)) return true;
      i = s.indexOf(t, i + 1);
    }
    return false;
  }

  /** Il token obbligatorio c'e' anche se la parola ha UNA trasposizione?
   *  `MIITLI` deve superare il gate di `MITIL`, `BRANZION` quello di `BRANZIN`.
   *
   *  Come: si prova a DISFARE una singola inversione di lettere adiacenti nella
   *  parola e si richiede che il token torni prefisso esatto. Nessuna
   *  sostituzione di lettere, per la stessa ragione di `stessaParola`:
   *  `POLL`/`POLP` distano una lettera e sono pollo contro polpo.
   *
   *  Sicurezza: superare il gate NON e' un match. Restano da passare i token
   *  esclusi (valutati prima, e volutamente STRETTI: un'esclusione deve poter
   *  bloccare sempre) e la soglia di score. Il gate allarga i candidati, non
   *  le accettazioni.                                                        */
  function hasTokenFuzzy(s, token) {
    const t = norm(token);
    if (!t) return false;
    if (hasToken(s, t)) return true;
    if (t.length < 5 || t.indexOf(" ") !== -1) return false;   // corti e multi-parola: solo esatto
    for (const w of s.split(" ")) {
      // TRONCAMENTO: la parola e' un prefisso del token (`BRANZI` per `BRANZIN`).
      // Senza questo ramo il gate era piu' severo di `stessaParola`, che il
      // troncamento a prefisso lo ammette gia' da >=5 caratteri: la riga
      // `BRANZI.` non arrivava nemmeno a farsi dare un punteggio. Incoerenza
      // interna, non prudenza: il gate rifiutava cio' che lo score avrebbe
      // accettato a 0.89.
      if (w.length >= 5 && w.length < t.length && t.slice(0, w.length) === w) return true;
      if (w.length < t.length) continue;
      const lim = Math.min(w.length - 1, t.length);
      for (let i = 0; i < lim; i++) {
        if (w[i] === w[i + 1]) continue;                        // scambio inutile
        const raddrizzata = w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2);
        if (raddrizzata.slice(0, t.length) === t) return true;
      }
    }
    return false;
  }

  /** Il separatore scivolato di un carattere: `PARM.REGG` battuto `PAR.MREGG`,
   *  `POM.DATTERINO` battuto `POMD.ATTERINO`, `ART.33CL` battuto `AR.T33CL`.
   *
   *  E' UN solo errore di battitura, non una parola sbagliata: il punto (o lo
   *  spazio) e' finito una posizione a destra o a sinistra. Ma dopo `norm()`
   *  quel punto e' uno spazio, quindi il refuso ha SPEZZATO le parole nel posto
   *  sbagliato e nessun token le riconosce piu': `MREGG` non e' `REGG`.
   *  Trigrammi e Jaccard non lo recuperano — le due parole sono entrambe
   *  sporche insieme, ed e' per questo che lo score crollava a 0.41.
   *
   *  Genero le varianti spostando UN carattere attraverso UN confine di parola,
   *  in entrambi i versi. Sono O(parole), deterministiche, e non inventano
   *  lettere: riordinano solo quelle che ci sono gia'.                        */
  function variantiSeparatore(n) {
    const w = n.split(" ");
    if (w.length < 2) return [];
    const out = [];
    for (let i = 0; i + 1 < w.length; i++) {
      const A = w[i], B = w[i + 1];
      if (B.length >= 2) {                       // il primo char di B torna su A
        const v = w.slice(); v[i] = A + B[0]; v[i + 1] = B.slice(1);
        out.push(v.join(" "));
      }
      if (A.length >= 2) {                       // l'ultimo char di A passa a B
        const v = w.slice(); v[i] = A.slice(0, -1); v[i + 1] = A.slice(-1) + B;
        out.push(v.join(" "));
      }
    }
    return out;
  }

  const parole = s => s.split(" ").filter(w => w && !RUMORE.has(w) && !/^\d+$/.test(w));

  /** Esattamente UNA trasposizione di lettere adiacenti: `GAMBREO`/`GAMBERO`.
   *  Stessa lunghezza, due posizioni contigue scambiate, tutto il resto uguale. */
  function unaTrasposizione(a, b) {
    if (a.length !== b.length) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (i >= a.length - 1) return false;
    if (a[i] !== b[i + 1] || a[i + 1] !== b[i]) return false;
    return a.slice(i + 2) === b.slice(i + 2);
  }

  /** Due parole sono "la stessa parola scritta male"?
   *
   *  Ammetto SOLO due deformazioni, e non per gusto di minimalismo:
   *   - TRASPOSIZIONE di lettere adiacenti (>=6 caratteri): e' l'errore di
   *     battitura, non produce mai un altro prodotto vero.
   *   - TRONCAMENTO come PREFISSO (>=5 caratteri in comune): e' il campo
   *     descrizione tagliato a 40 caratteri dai gestionali dei fornitori.
   *
   *  NON ammetto la sostituzione di una lettera, che sarebbe il caso generale
   *  di Levenshtein<=1. Motivo concreto: `POLLO`/`POLPO` e `GRANA`/`GRANO`
   *  distano 1 e sono **prodotti diversi**. Accettarli fabbricherebbe l'errore
   *  peggiore — quello che entra nel food cost con un €/kg plausibile e non si
   *  vede. Il corpus non l'ha ancora colpito: e' fortuna, non progetto.        */
  function stessaParola(a, b) {
    if (a === b) return true;
    const L = Math.min(a.length, b.length);
    if (a.length !== b.length)
      return L >= 5 && a.slice(0, L) === b.slice(0, L);
    return L >= 6 && unaTrasposizione(a, b);
  }

  /** Jaccard tollerante ai refusi: le parole si accoppiano una sola volta
   *  (greedy), altrimenti una parola sporca potrebbe "pagare" per due.       */
  function jaccard(a, b) {
    const A = [...new Set(a)], B = [...new Set(b)];
    if (!A.length || !B.length) return 0;
    const usato = new Array(B.length).fill(false);
    let inter = 0;
    for (const x of A) {
      let j = B.findIndex((y, k) => !usato[k] && y === x);          // esatto prima
      if (j < 0) j = B.findIndex((y, k) => !usato[k] && stessaParola(x, y));
      if (j >= 0) { usato[j] = true; inter++; }
    }
    return inter / (A.length + B.length - inter);
  }

  function trigrammi(s) {
    const t = " " + s.replace(/\s+/g, " ") + " ";
    const out = new Set();
    for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
    return out;
  }

  function dice(a, b) {
    const A = trigrammi(a), B = trigrammi(b);
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const x of A) if (B.has(x)) inter++;
    return 2 * inter / (A.size + B.size);
  }

  function similarita(a, b) {
    return P.PESO_TOKEN * jaccard(parole(a), parole(b)) + P.PESO_TRI * dice(a, b);
  }

  /* ============================================================== unita' */

  const UM_ALIAS = {
    "N": "NR", "NUM": "NR", "NUMERO": "NR", "PEZZO": "PZ", "PEZZI": "PZ", "PCS": "PZ",
    "LITRO": "LT", "LITRI": "LT", "L": "LT", "KGM": "KG", "CHILI": "KG", "KILO": "KG",
    "CRT": "CT", "CARTONE": "CT", "COLLO": "CT", "COLLI": "CT", "CS": "CASSA",
    "SACCHI": "SACCO", "BUSTE": "BUSTA", "BOTT": "BOT", "BOTTIGLIA": "BOT",
  };
  const umNorm = u => {
    const n = norm(u).replace(/\s+/g, "");
    return n || null;
  };

  /** Il fornitore a volte dichiara il collo nella descrizione: `CT/10`, `CASSA 5KG`.
   *  E' l'unico posto dove quel dato esiste (domanda aperta n.3 al cliente).     */
  function sniffCollo(nDesc) {
    let m = nDesc.match(/\b(CT|CASSA|CARTONE|SACCO|COLLO|BUSTA|LATTA|TANICA)\s*(\d+(?:\s\d+)?)\s*(KG|LT|L|PZ|NR)?\b/);
    if (m) return { um: umNorm(m[1]), n: parseFloat(m[2].replace(" ", ".")) };
    m = nDesc.match(/\b(\d+)\s*(KG|LT)\b/);            // `... 5KG` senza confezione
    if (m) return { um: null, n: parseFloat(m[1]) };
    return null;
  }

  /* =========================================================== indice L2 */

  function costruisci(tassonomia) {
    const refs = tassonomia.referenze.map(r => {
      const aliasN = r.alias.map(norm);
      const aliasE = r.alias.map(expand);
      return {
        ref: r,
        aliasN, aliasE,
        obb: (r.token_obbligatori || []).map(norm),
        esc: (r.token_esclusi || []).map(norm),
      };
    });

    // indice alias -> referenza. Collisioni = ambiguita' di config, non match.
    const idx = new Map();
    const collisioni = [];
    for (const R of refs) {
      for (const a of [...R.aliasN, ...R.aliasE]) {
        if (!a) continue;
        const prev = idx.get(a);
        if (prev && prev.ref.codice !== R.ref.codice) {
          collisioni.push({ alias: a, a: prev.ref.codice, b: R.ref.codice });
          idx.set(a, null);            // alias bruciato: non decide piu' nulla
        } else if (!prev) idx.set(a, R);
      }
    }
    return { refs, idx, collisioni };
  }

  /** Coerenza della tassonomia. Un alias che contiene un token escluso della
   *  PROPRIA referenza e' una config che si contraddice: va vista, non subita. */
  function validaConfig(tassonomia) {
    const { refs, collisioni } = costruisci(tassonomia);
    const errori = collisioni.map(c =>
      `alias ambiguo "${c.alias}": ${c.a} vs ${c.b}`);
    for (const R of refs) {
      if (!R.obb.length) errori.push(`${R.ref.codice}: nessun token_obbligatorio, fuzzy non gated`);
      for (let i = 0; i < R.aliasN.length; i++) {
        const esc = R.esc.find(t => hasToken(R.aliasN[i], t) || hasToken(R.aliasE[i], t));
        if (esc) errori.push(`${R.ref.codice}: alias "${R.ref.alias[i]}" contiene il token escluso "${esc}"`);
        if (R.obb.length && !R.obb.some(t => hasToken(R.aliasN[i], t) || hasToken(R.aliasE[i], t)))
          errori.push(`${R.ref.codice}: alias "${R.ref.alias[i]}" non contiene alcun token_obbligatorio`);
      }
      const um = R.ref.um_canonica, conv = R.ref.conv || {};
      if (conv[um.toUpperCase()] !== 1 && !(um === "lt" && conv.LT === 1))
        errori.push(`${R.ref.codice}: conv non contiene l'identita' per l'um canonica "${um}"`);
    }
    return errori;
  }

  /* ============================================================ livello 2 */

  /** matchRiga(descrizione, opts) -> esito
   *  opts: { unita, qty, totale, tassonomia|indice }
   *  esito.ok=false porta SEMPRE un `motivo` leggibile da un umano.           */
  function matchRiga(descrizione, opts) {
    opts = opts || {};
    const IDX = opts.indice || costruisci(opts.tassonomia);
    const n = norm(descrizione);
    const e = expand(descrizione);
    const base = { descrizione, norm: n, expand: e };

    if (!n) return Object.assign({ ok: false, motivo: "descrizione vuota" }, base);

    /* -- 1. alias esatto ------------------------------------------------- */
    const hit = IDX.idx.has(n) ? IDX.idx.get(n) : (IDX.idx.has(e) ? IDX.idx.get(e) : undefined);
    if (hit === null)
      return Object.assign({ ok: false, motivo: "alias presente su due referenze (config ambigua)" }, base);
    if (hit) {
      const esc = hit.esc.find(t => hasToken(n, t) || hasToken(e, t));
      if (esc)  // alias e token si contraddicono: vince il rifiuto
        return Object.assign({ ok: false, motivo: `token escluso "${esc}" su alias esatto (config incoerente)` }, base);
      return esito(hit, 1, "alias", base, opts);
    }

    /* -- 1b. separatore scivolato di un carattere ------------------------
     *  Accetto SOLO se la variante raddrizzata cade su un alias ESATTO. Non la
     *  mando al fuzzy: una stringa che ho modificato io non deve poter vincere
     *  ai punti, deve solo poter combaciare. E se due varianti cadono su due
     *  referenze diverse, il rifiuto vince (D-015).                          */
    const trovate = new Map();
    for (const v of variantiSeparatore(n)) {
      /* eslint-disable-next-line no-unused-vars */
      for (const k of [v, expand(v)]) {
        const h = IDX.idx.get(k);
        if (h) trovate.set(h.ref.codice, { R: h, variante: v });
      }
    }
    if (trovate.size > 1)
      return Object.assign({ ok: false, motivo: "separatore scivolato: due referenze possibili (" +
        [...trovate.keys()].join(", ") + ")" }, base);
    if (trovate.size === 1) {
      const { R, variante } = [...trovate.values()][0];
      const esc = R.esc.find(t => hasToken(variante, t) || hasToken(expand(variante), t));
      if (esc)
        return Object.assign({ ok: false,
          motivo: `token escluso "${esc}" sulla variante "${variante}"` }, base);
      const out = esito(R, 1, "alias (separatore scivolato)", base, opts);
      out.avvisi.push(`descrizione raddrizzata: "${n}" -> "${variante}" (separatore spostato di un carattere)`);
      return out;
    }

    /* -- 2. fuzzy gated dai token ----------------------------------------
     *  I token ESCLUSI si valutano anche sulle varianti raddrizzate, non solo
     *  sulla descrizione originale. Motivo concreto trovato dal banco di prova:
     *  `BIRRA FUST.O30LT` e' un fusto, ma dopo `norm()` la parola e' `FUST` e il
     *  token escluso `FUSTO` non aggancia piu' — la riga veniva rifiutata per
     *  punteggio basso invece che per esclusione. Stesso esito, motivo sbagliato:
     *  chi smaltisce la coda leggeva "score 0.25" invece di "e' un fusto".
     *  Allargare le esclusioni e' sempre sicuro: produce piu' rifiuti, mai
     *  un'accettazione in piu' (D-015).                                       */
    const varEsc = [];
    for (const v of variantiSeparatore(n)) { varEsc.push(v); varEsc.push(expand(v)); }
    const escluso = (R) => R.esc.find(t =>
      hasToken(n, t) || hasToken(e, t) || varEsc.some(v => hasToken(v, t)));

    const cand = [];
    const scartati = [];
    for (const R of IDX.refs) {
      const esc = escluso(R);
      if (esc) { scartati.push({ codice: R.ref.codice, motivo: `token escluso "${esc}"` }); continue; }
      // gate: niente score. Tollerante ai refusi (hasTokenFuzzy), non alle
      // sostituzioni di lettera. Le esclusioni sopra restano strette.
      if (R.obb.length && !R.obb.some(t => hasTokenFuzzy(n, t) || hasTokenFuzzy(e, t))) continue;
      let best = 0;
      for (const a of R.aliasE) best = Math.max(best, similarita(e, a));
      best = Math.max(best, similarita(e, expand(R.ref.nome)));
      cand.push({ R, score: best });
    }
    cand.sort((a, b) => b.score - a.score);

    if (!cand.length) {
      const solo = scartati.length === 1 ? ` (unico candidato scartato: ${scartati[0].motivo})` : "";
      return Object.assign({ ok: false, motivo: "nessun candidato supera il gate dei token" + solo, scartati }, base);
    }
    const top = cand[0], second = cand[1];
    if (top.score < P.SOGLIA)
      return Object.assign({ ok: false, scartati,
        motivo: `score ${top.score.toFixed(2)} < soglia ${P.SOGLIA} (migliore: ${top.R.ref.nome})` }, base);
    if (second && top.score - second.score < P.MARGINE)
      return Object.assign({ ok: false, scartati,
        motivo: `testa a testa ${top.R.ref.nome} ${top.score.toFixed(2)} vs ${second.R.ref.nome} ${second.score.toFixed(2)}` }, base);

    return esito(top.R, top.score, "fuzzy", base, opts);
  }

  /* ------------------------------------------- conversione + esito positivo */
  function esito(R, score, metodo, base, opts) {
    const r = R.ref;
    const out = Object.assign({}, base, {
      ok: true, metodo, score: +score.toFixed(3),
      codice: r.codice, nome: r.nome,
      categoria: r.categoria, sottocategoria: r.sottocategoria,
      um_canonica: r.um_canonica,
      qta_canonica: null, prezzo_um: null, qta_kg: null, prezzo_kg: null,
      conv_fonte: null, avvisi: [],
    });

    const conv = r.conv || {};
    const dichiarata = opts.unita ? umNorm(opts.unita) : null;
    const um = dichiarata && (dichiarata in conv || UM_ALIAS[dichiarata] in conv)
      ? (dichiarata in conv ? dichiarata : UM_ALIAS[dichiarata]) : dichiarata;
    const collo = sniffCollo(base.norm);

    let fatt = null;
    if (um && um in conv) {
      fatt = conv[um];
      out.conv_fonte = "tassonomia";
      if (fatt === null) { fatt = null; out.avvisi.push(`conversione da "${um}" dichiarata illecita in tassonomia`); }
      // il collo scritto in fattura e' un dato del fornitore: se contraddice la
      // config, non lo si sovrascrive in silenzio.
      if (fatt !== null && collo && collo.um === um && Math.abs(collo.n - fatt) > 0.01) {
        out.avvisi.push(`collo dichiarato in descrizione ${collo.n} ${r.um_canonica}/${um} != tassonomia ${fatt}`);
      }
    } else if (um && collo && collo.um === um) {
      fatt = collo.n; out.conv_fonte = "descrizione";
      out.avvisi.push(`conversione "${um}"->${r.um_canonica} presa dalla descrizione, non da tassonomia`);
    } else if (um) {
      out.avvisi.push(`unita' "${um}" non in tabella conv: quantita' e prezzo/${r.um_canonica} = n/d`);
    } else {
      out.avvisi.push("unita' non dichiarata: quantita' canonica = n/d");
    }

    const qty = opts.qty == null ? null : Number(opts.qty);
    if (fatt != null && qty != null && !isNaN(qty)) {
      out.qta_canonica = +(qty * fatt).toFixed(4);
      if (opts.totale != null && out.qta_canonica > 0)
        out.prezzo_um = +(Number(opts.totale) / out.qta_canonica).toFixed(4);
    }

    // peso: lecito solo con densita' dichiarata. Senza: n/d, mai stimato (D-009).
    if (r.um_canonica === "kg") { out.qta_kg = out.qta_canonica; out.prezzo_kg = out.prezzo_um; }
    else if (r.um_canonica === "lt" && r.densita_kg_lt && out.qta_canonica != null) {
      out.qta_kg = +(out.qta_canonica * r.densita_kg_lt).toFixed(4);
      if (out.prezzo_um != null) out.prezzo_kg = +(out.prezzo_um / r.densita_kg_lt).toFixed(4);
    } else if (out.qta_canonica != null) {
      out.avvisi.push(`nessuna densita_kg_lt: prezzo/kg = n/d`);
    }
    return out;
  }

  /* ============================================================ livello 1 */

  const CAT_CONTO = {           // la categoria del PRODOTTO batte quella del fornitore
    "Bevande": "MAT-BEV", "Vini": "MAT-BEV",
    "Non food": "MAT-NONFOOD",
    "Pesce": "MAT-FOOD", "Carne": "MAT-FOOD", "Latticini": "MAT-FOOD",
    "Farine": "MAT-FOOD", "Ortofrutta": "MAT-FOOD", "Grassi e oli": "MAT-FOOD",
  };

  /** In fattura la P.IVA arriva sia come `01234567890` sia come `IT01234567890`
   *  (IdFiscaleIVA = IdPaese + IdCodice). Va confrontata senza prefisso paese,
   *  altrimenti la chiave non aggancia e si ricade sui token: e' il modo silenzioso
   *  di perdere l'unico identificativo affidabile del fornitore.                */
  function pivaNorm(v) {
    const s = String(v == null ? "" : v).replace(/[^0-9A-Za-z]/g, "").toUpperCase();
    const m = s.match(/^([A-Z]{2})(\d{6,})$/);
    return { piena: s, nuda: m ? m[2] : s };
  }

  /** L1: dal fornitore si ricava il CONTO. Mai il fisso/variabile (D-013). */
  function matchFornitore(fornitore, conti) {
    const rg = conti.regole_fornitore || {};
    const pv = pivaNorm(fornitore && fornitore.piva);
    if (pv.piena && rg.per_piva) {
      for (const k of [pv.piena, pv.nuda]) {
        if (!k) continue;
        // anche le chiavi di config possono essere scritte con il prefisso paese
        const hit = Object.keys(rg.per_piva).find(x => {
          const kx = pivaNorm(x);
          return kx.piena === k || kx.nuda === k;
        });
        if (hit) return { ok: true, conto: rg.per_piva[hit], metodo: "piva", chiave: hit };
      }
    }

    const n = norm(fornitore && (fornitore.ragione_sociale || fornitore.nome) || fornitore);
    if (!n) return { ok: false, motivo: "fornitore non identificabile" };

    const hits = [];
    for (const regola of rg.per_token || []) {
      const t = regola.token.map(norm).find(t => hasToken(n, t));
      if (t) hits.push({ conto: regola.conto, token: t });
    }
    const conti_unici = [...new Set(hits.map(h => h.conto))];
    if (!conti_unici.length)
      return { ok: false, motivo: `nessuna regola fornitore per "${n}"`, norm: n };
    if (conti_unici.length > 1)
      return { ok: false, norm: n,
        motivo: `fornitore ambiguo: ${hits.map(h => h.token + "->" + h.conto).join(", ")}` };
    return { ok: true, conto: conti_unici[0], metodo: "token", chiave: hits[0].token, norm: n };
  }

  /** Riga completa: L1 + L2. Il conto finale segue il PRODOTTO quando c'e'.
   *  E' la correzione dell'Olio EVO che arriva dal fornitore di ortofrutta:
   *  la categoria del fornitore non e' la categoria del prodotto.             */
  function classificaRiga(riga, ctx) {
    const L1 = matchFornitore(riga.fornitore || { nome: riga.fornitore_nome }, ctx.conti);
    const L2 = matchRiga(riga.descrizione, {
      indice: ctx.indice, tassonomia: ctx.tassonomia,
      unita: riga.unita, qty: riga.qty, totale: riga.totale,
    });

    let conto = L1.ok ? L1.conto : null, conto_fonte = L1.ok ? "fornitore" : null;
    if (L2.ok && CAT_CONTO[L2.categoria]) {
      const daProdotto = CAT_CONTO[L2.categoria];
      if (conto && daProdotto !== conto) conto_fonte = "prodotto (correzione fornitore " + conto + ")";
      else if (!conto) conto_fonte = "prodotto";
      conto = daProdotto;
    }
    /* Una riga di ENERGIA ELETTRICA o di ELABORAZIONE CEDOLINI non ha una
     * referenza da trovare: il conto del fornitore E' la sua classificazione
     * completa. Pretendere anche L2 la manderebbe in coda per sempre, e la coda
     * diventerebbe un elenco di lavoro che nessuno puo' finire.
     * `attesa_referenza` dice se L2 e' dovuta: solo per la MERCE (MAT-*) e per i
     * fornitori sconosciuti (dove non sappiamo ancora se sia merce o servizio). */
    const attesa_referenza = !conto || /^MAT-/.test(conto);

    return {
      conto, conto_fonte,
      categoria: L2.ok ? L2.categoria : null,
      sottocategoria: L2.ok ? L2.sottocategoria : null,
      L1, L2,
      attesa_referenza,
      /* `ok` = ho la referenza di prodotto. E' quello che serve a food cost,
       * magazzino e alert prezzi, quindi non ne cambio il significato. */
      ok: !!(conto && L2.ok),
      /* `completo` = la riga e' contabilmente a posto, cioe' finisce nel conto
       * giusto del conto economico. Su un servizio basta L1. Sono due domande
       * diverse e vanno misurate separatamente (vedi Coda.contatore). */
      completo: !!(conto && (L2.ok || !attesa_referenza)),
    };
  }

  /* ================================================================ coda */

  /** Coda delle righe non riconosciute, con contatore. Raggruppa per descrizione
   *  normalizzata e ordina per EURO, non per numero di occorrenze: chi smaltisce
   *  la coda deve vedere per prima la riga che costa piu' soldi.              */
  function Coda() {
    if (!(this instanceof Coda)) return new Coda();
    this.g = new Map();
    this.righe = 0; this.righeTot = 0; this.euro = 0; this.euroTot = 0;
    // contatori contabili, separati da quelli di referenza (vedi contatore())
    this.righeConto = 0; this.euroConto = 0;
    this.righeMerce = 0; this.euroMerce = 0;
    this.righeMerceKo = 0; this.euroMerceKo = 0;
  }
  /** `info` (opzionale) porta l'esito contabile della riga: `{conto,
   *  attesa_referenza, completo}`. Serve a non contare come "lavoro da fare" una
   *  bolletta della luce, che e' gia' classificata dal fornitore. */
  Coda.prototype.aggiungi = function (esito, riga, info) {
    const eur = Number(riga && riga.totale) || 0;
    const i = info || {};
    const attesa = i.attesa_referenza !== false;      // default: comportamento storico
    this.righeTot++; this.euroTot += eur;
    if (i.conto) { this.righeConto++; this.euroConto += eur; }
    if (attesa) { this.righeMerce++; this.euroMerce += eur; }
    if (esito.ok) return this;
    if (attesa) { this.righeMerceKo++; this.euroMerceKo += eur; }
    this.righe++; this.euro += eur;
    const k = esito.norm || norm(riga && riga.descrizione);
    let g = this.g.get(k);
    if (!g) {
      g = { chiave: k, descrizione: (riga && riga.descrizione) || esito.descrizione,
        n: 0, euro: 0, motivo: esito.motivo, fornitori: new Set(), prima: null, ultima: null };
      this.g.set(k, g);
    }
    g.n++; g.euro = +(g.euro + eur).toFixed(2);
    if (riga && riga.fornitore_nome) g.fornitori.add(riga.fornitore_nome);
    const d = riga && riga.data;
    if (d) { if (!g.prima || d < g.prima) g.prima = d; if (!g.ultima || d > g.ultima) g.ultima = d; }
    return this;
  };
  Coda.prototype.lista = function (limite) {
    const out = [...this.g.values()]
      .map(g => Object.assign({}, g, { fornitori: [...g.fornitori] }))
      .sort((a, b) => b.euro - a.euro || b.n - a.n);
    return limite ? out.slice(0, limite) : out;
  };
  /* DUE coperture, e confonderle e' un errore di lettura costoso.
   *
   * `copertura_euro_pct` misura le referenze di PRODOTTO su TUTTI gli euro. Su un
   * corpus reale, dove il 40% della spesa e' utenze e servizi (che non hanno una
   * referenza da trovare, ed e' giusto cosi'), quel numero crolla al 20% e sembra
   * un motore rotto. Non lo e': e' la metrica applicata a righe che non la
   * riguardano. Misurato sulle 120 fatture del banco: 21,4% "apparente" contro
   * 100% di euro con un conto e 9,2% di merce davvero da smaltire.
   *
   * Quindi si dichiarano entrambe, con nomi che dicono cosa misurano:
   *  - `copertura_contabile_pct`: euro che finiscono nel conto giusto del conto
   *    economico. E' la copertura che conta per costi/EBITDA/break-even.
   *  - `copertura_referenze_pct`: euro di MERCE con una referenza. E' la copertura
   *    che conta per food cost, magazzino e alert prezzi.
   * La coda di lavoro umano e' la seconda, non la prima.                       */
  Coda.prototype.contatore = function () {
    const p = (parte, tot) => tot ? +(100 * (1 - parte / tot)).toFixed(1) : null;
    return {
      non_riconosciute: this.righe, righe_totali: this.righeTot,
      distinte: this.g.size,
      euro_non_riconosciuti: +this.euro.toFixed(2), euro_totali: +this.euroTot.toFixed(2),
      copertura_righe_pct: p(this.righe, this.righeTot),
      // referenze di prodotto su TUTTI gli euro: vera ma facile da fraintendere
      copertura_euro_pct: p(this.euro, this.euroTot),

      // ── contabile: la riga ha un conto (bastano i servizi via fornitore) ──
      righe_con_conto: this.righeConto,
      euro_con_conto: +this.euroConto.toFixed(2),
      /* Le note di credito hanno totale NEGATIVO: se l'unica riga senza conto e'
       * un accredito, il rapporto con-conto/totale supera il 100% (visto sul
       * reale: 88.641 su 88.601). Un "100,05%" fa dubitare di tutto il
       * cruscotto, quindi si taglia a 100 — ma NON si taglia il conteggio delle
       * righe scoperte, che resta la verita' verificabile. */
      copertura_contabile_pct: this.euroTot
        ? +Math.min(100, 100 * this.euroConto / this.euroTot).toFixed(1) : null,
      righe_senza_conto: this.righeTot - this.righeConto,

      // ── referenze: solo sulla MERCE, dove una referenza e' davvero dovuta ──
      righe_merce: this.righeMerce,
      euro_merce: +this.euroMerce.toFixed(2),
      righe_merce_in_coda: this.righeMerceKo,
      euro_merce_in_coda: +this.euroMerceKo.toFixed(2),
      copertura_referenze_pct: p(this.euroMerceKo, this.euroMerce),
    };
  };

  /** Passata su un array di fatture in formato seed (`{data,fornitore,righe[]}`). */
  function classificaFatture(fatture, ctx) {
    const coda = new Coda(), righe = [];
    for (const f of fatture || []) {
      for (const rg of f.righe || []) {
        const riga = {
          data: f.data, fornitore_nome: f.fornitore,
          fornitore: { nome: f.fornitore, piva: f.piva },
          descrizione: rg.descrizione != null ? rg.descrizione : rg.prodotto,
          unita: rg.unita, qty: rg.qty, totale: rg.totale,
        };
        const c = classificaRiga(riga, ctx);
        righe.push(Object.assign({ riga }, c));
        coda.aggiungi(
          c.ok ? c.L2 : (c.L2.ok ? { ok: false, norm: c.L2.norm, descrizione: riga.descrizione, motivo: c.L1.motivo } : c.L2),
          riga,
          { conto: c.conto, attesa_referenza: c.attesa_referenza, completo: c.completo });
      }
    }
    return { righe, coda, contatore: coda.contatore() };
  }

  /* D-208 — IL NOME DEL PRODOTTO SENZA LOTTO NE' PROGRESSIVI. Il fornitore scrive nella descrizione un numero che cambia a
     ogni consegna ("... DI BUFALA LOTTO 96", "MOZZARELLA 46F1125 Scad.30/11/2025", "FUSILLONI - Rif. D.D.T. n. 742 del 07/12/2025",
     "NIP241258 CURVA D 50"): e' lo STESSO prodotto, ma con la descrizione grezza come chiave ogni consegna apriva una scheda nuova e
     le serie di prezzo restavano di un punto solo. Qui si toglie quel pezzo. Regole di prudenza: serve sempre del testo davanti
     (una riga che COMINCIA con «Lotto…» o con un riferimento di documento e' una riga tecnica, resta com'e'); «lotto» solo come
     parola intera (non CAVALLOTTI, RAVIOLOTTI). `descrizione` NON cambia: zone, classi, unita' e righe escluse scelte a mano
     restano agganciate al testo grezzo; questo serve solo a raggruppare. Se la pulizia non lascia nulla vale il testo intero. */
  const NP_LOTTO = /[\s(\[\-\u2013\/:,.]*\b(?:n\s*[.\u00b0]?\s*)?lott[oi]\b.*$/is;
  const NP_SCAD = /\s+(?:[0-9]{2}[A-Z][0-9]{4}\s+)?scad\.?\s*[0-9]{1,2}[\/.][0-9]{1,2}[\/.][0-9]{2,4}.*$/is;
  const NP_DDT = /[\s\-\u2013\/(]*\b(?:rif\.?\s*(?:ns\.?\s*)?)?d\.?\s?d\.?\s?t\.?\s*(?:n\s*[.\u00b0]?\s*|nr\.?\s*)?[0-9].*$/is;
  const NP_GLI_ALTRI = /^\s*(?:lotto|n\.?\s*lotto|assolve|rif|doc|da\s+d|d\.?d\.?t|\/d|ord)/i;
  /* IL PERIODO NEL NOME (Walter, 01/11): «ELABORAZIONI AGOSTO 2026», «ELABORAZIONI GIUGNO 2026», «Elaborazioni aprile 2026» sono la stessa
     voce che si ripete ogni mese (paghe, canoni, abbonamenti): una scheda sola, senza guardare maiuscole e minuscole. Si toglie in coda il
     MESE (per esteso o abbreviato, anche con «di»/«del») e/o l'ANNO, anche un intervallo «gennaio-febbraio 2026» o «01/2026». Solo in coda e solo
     se davanti resta del testo vero (stessa prudenza delle altre regole): «MARZO» da solo, o un nome che CONTIENE un mese in mezzo, restano. */
  const NP_MESE = "(?:gen(?:naio)?|feb(?:braio)?|mar(?:zo)?|apr(?:ile)?|mag(?:gio)?|giu(?:gno)?|lug(?:lio)?|ago(?:sto)?|set(?:tembre)?|ott(?:obre)?|nov(?:embre)?|dic(?:embre)?)";
  const NP_ANNO = "(?:19|20)[0-9]{2}";
  const NP_PERIODO = new RegExp("[\\s\\-\\u2013\\/:,.(]*(?:(?:(?:di|del|dal|nel|per)\\s+)?(?:mese\\s+(?:di\\s+)?|periodo\\s+)?)(?:" + NP_MESE + "\\b\\.?(?:\\s*[\\-\\u2013\\/&e]\\s*" + NP_MESE
    + "\\b\\.?)?(?:\\s+" + NP_ANNO + ")?|(?:0?[1-9]|1[0-2])\\s*[\\/\\-.]\\s*" + NP_ANNO + "|" + NP_ANNO + ")[\\s)]*$", "i");
  /* L'INTERVALLO DI DATE NEL NOME (Walter, 14/11): «TIM Full Fibra 2,5 GIGA 01/11/25 - 30/11/25», «... 01/12/25 - 31/12/25» sono il canone di un mese:
     lo stesso prodotto, che deve chiamarsi «TIM Full Fibra 2,5 GIGA». Si toglie in coda UN periodo scritto con le date (gg/mm/aa o gg/mm/aaaa, con / - o .),
     da solo («01/11/25 - 30/11/25», «dal 01/11/25 al 30/11/25») o una data sola in coda dopo «al/del/dal». Va PRIMA del periodo a mesi e a anni
     (che altrimenti mangia solo «30/11/2025» lasciando «01/11/2025 -»). Prudenza come le altre: serve del testo vero davanti, e una data sola senza
     «dal/del/al» davanti resta com'e' (puo' essere una scadenza o un lotto, gia' trattati altrove). */
  const NP_DATA = "(?:0?[1-9]|[12][0-9]|3[01])\\s*[\\/.\\-]\\s*(?:0?[1-9]|1[0-2])\\s*[\\/.\\-]\\s*(?:" + NP_ANNO + "|[0-9]{2})";
  const NP_INTERVALLO = new RegExp("[\\s\\-\\u2013\\/:,.(]*(?:(?:dal|del|periodo|per\\s+il\\s+periodo)\\s+)?" + NP_DATA + "\\s*(?:[\\-\\u2013]|\\ba\\b|\\bal\\b)\\s*" + NP_DATA + "[\\s)]*$", "i");
  const NP_AL_DATA = new RegExp("[\\s\\-\\u2013\\/:,.(]*\\b(?:al|del|dal)\\s+" + NP_DATA + "[\\s)]*$", "i");
  function nomeProdotto(d) {
    const t = String(d == null ? "" : d).replace(/\s+/g, " ").trim();
    if (!t || NP_GLI_ALTRI.test(t)) return t;
    let x = t;
    const prova = (re) => { const y = x.replace(re, "").trim(); if (y.length >= 3 && /[A-Za-z]{3}/.test(y)) x = y; };
    prova(NP_LOTTO);
    prova(NP_SCAD);
    prova(NP_DDT);
    prova(NP_INTERVALLO);
    prova(NP_AL_DATA);
    prova(NP_PERIODO);
    prova(/\s*\(::.*$/);                                   // Foodinho: "PRODUCTS (::P880258::2025-11-01:2025-11-15)"
    x = x.replace(/^NIP[0-9]{4,}\s+(?=\S)/i, "");          // Nuova Ceramica: "NIP241258 CURVA D 50 87"
    /* IL CODICE DI PARTENZA (Walter, 05/11): «M250 CICATELLI DI LATTE DI BUFALA», «B42 CICATELLI…», «B125 CICATELLI…» sono lo stesso prodotto
       con una sigla di confezione davanti. Si toglie UNA lettera + 2-4 cifre iniziali, ma solo se dopo restano almeno due parole vere e la
       lettera non e' T o W (farine «T55», «T65», «W260»: li' la sigla distingue il prodotto). */
    x = x.replace(/^(?![TW]\s*[0-9])[A-Z][0-9]{2,4}\s+(?=[A-Za-zÀ-ÿ]{2,}\s+[A-Za-zÀ-ÿ]{2,})/i, "");
    return x.replace(/[\s\-\u2013\/:,.]+$/, "") || t;
  }

  /* I PRODOTTI A FATTURA (Walter, 16/11: «su TIM Full Fibra 2,5 GIGA considerare l'importo della fattura: l'unita' di misura diventa la singola fattura»).
     Un canone mensile non si compra «a quantita'»: la riga della fattura e' l'unita', il suo importo il prezzo. Per questi prodotti il payload porta quantita' 1,
     unita' «FATTURA» e prezzo unitario = importo della riga, cosi' variazioni di prezzo, minimo, massimo, medio e alert si calcolano fattura contro fattura.
     L'elenco e' qui, in un posto solo: un altro canone si aggiunge con una riga (sul nome gia' ripulito da lotto e periodo, `nomeProdotto`). */
  const A_FATTURA = [/^TIM\s+FULL\s+FIBRA(?![A-Za-z])/i, /^TIM\s+GUARDIAN\s+SILVER\s+FISSO(?![A-Za-z])/i];     // 17/11: anche «TIM Guardian Silver Fisso»
  const UM_FATTURA = "FATTURA";
  function aFattura(descrizione) {
    const n = nomeProdotto(descrizione);
    return A_FATTURA.some(re => re.test(n));
  }

  return { P, norm, expand, hasToken, hasTokenFuzzy, variantiSeparatore, aFattura, UM_FATTURA,
    similarita, umNorm, sniffCollo, pivaNorm,
    stessaParola, unaTrasposizione, viaCodiceArticolo, hasTokenFuzzy,
    costruisci, validaConfig, matchRiga, matchFornitore, classificaRiga,
    classificaFatture, Coda, CAT_CONTO, ABBR, RUMORE, nomeProdotto };
});
