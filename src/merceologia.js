/* MEDUZA — LIVELLO 0: dalla descrizione in fattura a CATEGORIA > SOTTOCATEGORIA.
   =============================================================================
   Perche' esiste, dato che c'e' gia' src/match.js.

   `match.js` fa due cose: L1 fornitore->conto, L2 riga->REFERENZA (lo SKU, con
   alias, colli, conversioni a kg, prezzo/kg). L2 e' cio' che serve al food cost
   e agli alert prezzi, e per definizione richiede un'anagrafica che il cliente
   NON ha ancora: 22 referenze in tassonomia contro 800 forme testuali reali,
   copertura 0,8% degli euro di merce.

   La domanda di Walter e' un'altra e piu' semplice: "il polpo deve stare in
   Pesce > Molluschi cefalopodi". Per rispondere non serve sapere se e' polpo
   del Senegal T6 o polpo fresco nostrano: serve la MERCEOLOGIA, non lo SKU.
   Questo file classifica per merceologia con regole ordinate su token, e lascia
   a L2 il livello referenza quando l'anagrafica esistera'.

   I tre livelli, distinti e non intercambiabili:
     L0 (questo)   descrizione -> categoria > sottocategoria + CLASSE
     L1 (match.js) fornitore   -> conto di conto economico
     L2 (match.js) descrizione -> referenza canonica (kg, prezzo/kg, alert)

   La CLASSE e' il secondo prodotto di questo file, e vale quanto la categoria:
   dice se la riga e' merce, non food, utenza, servizio, cespite, partita
   finanziaria o riga tecnica. E' la correzione del difetto misurato sul reale:
   `e_merce` del parser sbagliava sul 18,6% degli euro (autofatture TD17,
   media buying, bollette, noleggi, una frigovetrina che e' un CESPITE),
   gonfiando il denominatore del food cost.

   Principio invariato da D-015: **un falso positivo e' peggio di nessun match**.
   Nessuna regola indovina. Quando nessuna aggancia, la riga resta
   `Non classificato` con categoria null: si vede, e si corregge aggiungendo un
   token al config, non toccando il codice.                                    */

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MEDUZA_MERCEO = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* ======================================================== normalizzazione */
  /* Le descrizioni reali arrivano cosi':
       "POLPO FR.CT/6", "FIL.SALMONE SUPER NO C/P KG1/1,4 S/V C",
       "TE' ALLA PESCA BIO PLOSE CL. 27.5", "MOLL.BIV.VIVI CT/10"
     Quindi: accenti via, ogni non-alfanumerico diventa spazio (il punto che
     incolla due parole e' la regola, non l'eccezione), cifre conservate perche'
     a volte SONO il prodotto (COCA COLA LT 1.5).                              */
  const ACC = { "À": "A", "Á": "A", "Â": "A", "Ä": "A", "È": "E", "É": "E", "Ê": "E", "Ë": "E",
    "Ì": "I", "Í": "I", "Î": "I", "Ï": "I", "Ò": "O", "Ó": "O", "Ô": "O", "Ö": "O",
    "Ù": "U", "Ú": "U", "Û": "U", "Ü": "U", "Ç": "C", "Ñ": "N" };

  function norm(s) {
    let t = String(s == null ? "" : s).toUpperCase();
    t = t.replace(/[ÀÁÂÄÈÉÊËÌÍÎÏÒÓÔÖÙÚÛÜÇÑ]/g, c => ACC[c] || c);
    t = t.replace(/[^A-Z0-9]+/g, " ");
    return t.trim().replace(/\s+/g, " ");
  }

  /** Un token aggancia? `ABC*` = prefisso di parola, `ABC DEF` = parole
   *  consecutive, `ABC` = parola intera. Mai substring cieca: "ORATA" dentro
   *  "DECORATA" non e' un'orata, ed e' esattamente il modo in cui una
   *  classificazione a substring si sbaglia in silenzio.
   *
   *  ⚠️ Il jolly va staccato PRIMA di normalizzare: `norm()` cancella ogni
   *  carattere non alfanumerico, quindi `norm("POLP*") === "POLP"` e il jolly
   *  sparirebbe in silenzio. E' il bug che ha fatto restare "POLPO CONGELATO"
   *  non classificato pur avendo la regola giusta in config: nessuna eccezione,
   *  solo un token che diventava parola intera. Ordine: taglia, poi normalizza. */
  function agganciaToken(n, parole, token) {
    const grezzo = String(token == null ? "" : token).trim();
    const jolly = grezzo.endsWith("*");
    const t = norm(jolly ? grezzo.slice(0, -1) : grezzo);
    if (!t) return false;
    /* Jolly su TOKEN MULTIPLI: `ARMADIO FRIG*` = le parole "ARMADIO FRIG…"
     * consecutive, con l'ultima aperta a destra.
     *
     * ⚠️ Secondo difetto della stessa famiglia del primo (il jolly tagliato dopo
     * `norm()`): qui il ramo `jolly` cercava il token fra le PAROLE SINGOLE, e
     * "ARMADIO FRIG" non e' una parola singola — quindi la regola non agganciava
     * mai e nessuno se ne accorgeva, perche' una regola che non aggancia non
     * produce un errore: produce un "Non classificato" identico a quello di una
     * regola che non c'e'. E' il modo in cui `check_merceo.js` guadagna il
     * proprio stipendio: la misura sul corpus ha bocciato il config, non il
     * ragionamento. Ordine: prima il caso frase, poi la parola. */
    if (jolly) {
      if (t.indexOf(" ") >= 0) return (" " + n).indexOf(" " + t) >= 0;
      return parole.some(w => w.startsWith(t));
    }
    if (t.indexOf(" ") >= 0) return (" " + n + " ").indexOf(" " + t + " ") >= 0;
    return parole.indexOf(t) >= 0;
  }

  /** Una regola aggancia se:
   *   - `any`    : almeno un token presente (se la lista c'e')
   *   - `gruppi` : OGNI gruppo ha almeno un token presente (AND di OR)
   *   - `non`    : nessun token presente
   *  `gruppi` serve dove un token solo non basta: "FILETTO" e' pesce lavorato
   *  solo se nella riga c'e' anche una specie ittica, altrimenti e' un filetto
   *  di pollo.                                                                */
  function agganciaRegola(n, parole, R, zero) {
    if (R.solo_se_zero && !zero) return false;
    if (R.non && R.non.some(t => agganciaToken(n, parole, t))) return false;
    let ok = false;
    if (R.any && R.any.length) {
      if (!R.any.some(t => agganciaToken(n, parole, t))) return false;
      ok = true;
    }
    if (R.gruppi && R.gruppi.length) {
      if (!R.gruppi.every(g => g.some(t => agganciaToken(n, parole, t)))) return false;
      ok = true;
    }
    return ok;
  }

  /** Priorita' di una regola. Default 0 = comportamento storico (vince la prima
   *  che aggancia). Vedi il blocco "FORMA CONTRO INGREDIENTE" in
   *  config/merceologia.json e D-062.                                         */
  function priorita(R) {
    const p = R && R.priorita;
    return typeof p === "number" && isFinite(p) ? p : 0;
  }

  /* ============================================================== validazione */
  /** Il config va rifiutato appena si legge, non appena si sbaglia un numero.
   *  Un token vuoto o una regola senza categoria producono classificazioni
   *  casuali che poi si spiegano come "il motore sbaglia".                    */
  function valida(cfg) {
    const err = [];
    if (!cfg || !Array.isArray(cfg.regole) || !cfg.regole.length)
      return ["config senza `regole`"];
    err.push(...validaGruppi(cfg));
    err.push(...validaFornitori(cfg));
    err.push(...validaEsatte(cfg));
    const classi = cfg.classi || {};
    cfg.regole.forEach((R, i) => {
      const dove = "regola #" + (i + 1) + " (" + (R.categoria || "?") + ")";
      if (!R.categoria) err.push(dove + ": manca `categoria`");
      if (!R.sottocategoria) err.push(dove + ": manca `sottocategoria`");
      if (!R.classe) err.push(dove + ": manca `classe`");
      else if (Object.keys(classi).length && !(R.classe in classi))
        err.push(dove + ': classe "' + R.classe + '" non dichiarata in `classi`');
      const liste = [].concat(R.any || [], R.non || [], ...(R.gruppi || []));
      /* PRIORITA': intero >= 0. Il vincolo non e' cosmetico — `classifica` esce al
       * primo match quando nessuna regola ha priorita', e una priorita' NEGATIVA
       * renderebbe quella scorciatoia sbagliata (una regola successiva dovrebbe
       * poter perdere contro una gia' scartata). Meglio rifiutare il config che
       * classificare in modo diverso a seconda di quante regole sono state lette. */
      if ("priorita" in R) {
        const p = R.priorita;
        if (typeof p !== "number" || !isFinite(p) || p < 0 || p !== Math.floor(p))
          err.push(dove + ": `priorita` deve essere un intero >= 0, non " + JSON.stringify(p));
      }
      /* `blocca_fornitore` (D-079): la coerenza col fornitore non sposta una riga decisa da
       * questa regola. Si usa per le richieste esplicite del cliente, e il perche' e' dovuto
       * come per la priorita': un blocco muto e' un'eccezione che nessuno sa se puo' togliere. */
      if ("blocca_fornitore" in R) {
        if (typeof R.blocca_fornitore !== "boolean")
          err.push(dove + ": `blocca_fornitore` deve essere true o false");
        else if (R.blocca_fornitore && !String(R.blocca_fornitore_perche || "").trim())
          err.push(dove + ": `blocca_fornitore` senza `blocca_fornitore_perche`");
      }
      if (!(R.any && R.any.length) && !(R.gruppi && R.gruppi.length))
        err.push(dove + ": nessun token (`any` o `gruppi`)");
      liste.forEach(t => {
        const g = String(t == null ? "" : t).trim();
        if (!norm(g.endsWith("*") ? g.slice(0, -1) : g))
          err.push(dove + ': token vuoto/illeggibile ' + JSON.stringify(t));
      });
    });
    return err;
  }

  /* =============================================== validazione QUARTO LIVELLO */
  /** I gruppi sono opzionali (un config pre-gruppi resta valido), ma se ci sono
   *  devono essere coerenti: una regola che vive in una sottocategoria che non
   *  esiste non aggancia mai NIENTE e non produce alcun errore — esattamente il
   *  difetto della famiglia "un test verde puo' non guardare niente". Qui si
   *  rifiuta a lettura, non a schermo. Le emoji si pretendono per macro,
   *  categoria, sottocategoria e gruppo: un'icona mancante non e' estetica, e'
   *  una voce nuova entrata senza che nessuno l'abbia mappata.               */
  function validaGruppi(cfg) {
    const err = [];
    const G = cfg.gruppi;
    const sub = new Set((cfg.regole || []).map(R => R.sottocategoria).filter(Boolean));
    if (cfg.fallback_zero && cfg.fallback_zero.sottocategoria)
      sub.add(cfg.fallback_zero.sottocategoria);
    const cats = new Set((cfg.regole || []).map(R => R.categoria).filter(Boolean));
    if (cfg.fallback_zero && cfg.fallback_zero.categoria) cats.add(cfg.fallback_zero.categoria);

    /* MACRO: una categoria non mappata diventerebbe "FORNITURE GENERALI" in silenzio, e un costo
     * di gestione finirebbe a somigliare a un acquisto di magazzino. */
    const mappa = (cfg.macro && cfg.macro.mappa) || {};
    if (Object.keys(mappa).length)
      for (const c of cats)
        if (c !== "Non classificato" && !mappa[c])
          err.push('macro: categoria "' + c + '" non mappata in `macro.mappa`');

    const E = cfg.emoji;
    if (E) {
      const mac = new Set(Object.values(mappa));
      if (cfg.macro && cfg.macro.non_classificato) mac.add(cfg.macro.non_classificato);
      for (const m of mac)
        if (!(E.macro || {})[m]) err.push('emoji: manca la macro "' + m + '"');
      for (const c of cats)
        if (!(E.categorie || {})[c]) err.push('emoji: manca la categoria "' + c + '"');
      for (const s of sub)
        if (!(E.sottocategorie || {})[s]) err.push('emoji: manca la sottocategoria "' + s + '"');
    }

    if (!G) return err;
    if (!Array.isArray(G.regole)) return err.concat(["`gruppi` senza `regole`"]);
    if (!G.fallback || !G.fallback.gruppo) err.push("`gruppi.fallback.gruppo` mancante");
    const senza = new Set(G.senza_dettaglio || []);
    for (const s of senza)
      if (!sub.has(s)) err.push('gruppi.senza_dettaglio: sottocategoria "' + s + '" inesistente');
    const viste = new Set();
    G.regole.forEach((R, i) => {
      const dove = "gruppo #" + (i + 1) + " (" + (R.gruppo || "?") + ")";
      if (!R.sotto) err.push(dove + ": manca `sotto`");
      else if (!sub.has(R.sotto))
        err.push(dove + ': `sotto` "' + R.sotto + '" non e\' una sottocategoria di L0');
      else viste.add(R.sotto);
      if (!R.gruppo) err.push(dove + ": manca `gruppo`");
      if (!R.emoji) err.push(dove + ": manca `emoji`");
      if ("gruppi" in R && !(Array.isArray(R.gruppi) && R.gruppi.length
        && R.gruppi.every(g => Array.isArray(g) && g.length)))
        err.push(dove + ": `gruppi` deve essere un elenco di elenchi di token non vuoti");
      const liste = [].concat(R.any || [], R.non || [], ...(Array.isArray(R.gruppi) ? R.gruppi : []));
      if (!(R.any && R.any.length)) err.push(dove + ": nessun token `any`");
      liste.forEach(t => {
        const g = String(t == null ? "" : t).trim();
        if (!norm(g.endsWith("*") ? g.slice(0, -1) : g))
          err.push(dove + ": token vuoto/illeggibile " + JSON.stringify(t));
      });
      if ("zone" in R) err.push(...validaZone(R, dove, G));
    });
    /* Ogni sottocategoria ha gruppi o e' dichiarata senza dettaglio: e' l'unico modo
     * di accorgersi di una sottocategoria NUOVA che nasce con un quarto livello vuoto. */
    for (const s of sub)
      if (!viste.has(s) && !senza.has(s))
        err.push('gruppi: sottocategoria "' + s + '" senza regole e non in `senza_dettaglio`');
    return err;
  }

  /** Le ZONE di un gruppo (D-089). Stessa severita' dei gruppi: una zona senza token non
   *  aggancia mai niente e non da' errore, e una zona che si chiama come il fallback
   *  confonderebbe "Senegal" con "non lo so". Il fallback si pretende appena una zona esiste. */
  function validaZone(R, dove, G) {
    const err = [];
    const Z = R.zone;
    if (!Array.isArray(Z) || !Z.length) return [dove + ": `zone` deve essere un elenco non vuoto"];
    const fb = String((G && G.zona_fallback) || "").trim();
    if (!fb) err.push(dove + ": ha `zone` ma manca `gruppi.zona_fallback`");
    if (!String(R.zone_perche || "").trim()) err.push(dove + ": `zone` senza `zone_perche`");
    const nomi = new Set();
    if ("zona_altro" in R) {
      const za = String(R.zona_altro || "").trim();
      if (!za) err.push(dove + ": `zona_altro` vuota");
      else if (fb && za === fb) err.push(dove + ": `zona_altro` si chiama come `zona_fallback`");
      else if (Z.some(z => z && z.zona === za)) err.push(dove + ": `zona_altro` si chiama come una delle sue zone");
    }
    Z.forEach((z, j) => {
      const dz = dove + " zona #" + (j + 1) + " (" + ((z && z.zona) || "?") + ")";
      if (!z || !String(z.zona || "").trim()) { err.push(dz + ": manca `zona`"); return; }
      if (nomi.has(z.zona)) err.push(dz + ": nome ripetuto nello stesso gruppo");
      nomi.add(z.zona);
      if (fb && z.zona === fb) err.push(dz + ": si chiama come `zona_fallback`");
      if (!(z.any && z.any.length)) err.push(dz + ": nessun token `any`");
      [].concat(z.any || [], z.non || []).forEach(t => {
        const g = String(t == null ? "" : t).trim();
        if (!norm(g.endsWith("*") ? g.slice(0, -1) : g))
          err.push(dz + ": token vuoto/illeggibile " + JSON.stringify(t));
      });
    });
    return err;
  }

  /* ============================================================ classificatore */
  /** Indice compilato una volta: le regole sono decine, le righe migliaia. */
  function costruisci(cfg) {
    const err = valida(cfg);
    if (err.length) throw new Error("config merceologia non valido:\n  - " + err.join("\n  - "));
    /* `haPriorita` e' una scorciatoia di costo: se nessuna regola dichiara una
     * priorita', `classifica` puo' uscire al primo match come faceva prima e non
     * paga nulla per un meccanismo che non sta usando. */
    /* Descrizioni ESATTE (D-085): poche righe che una parola non puo' leggere senza sbagliare
     * altrove. «PLOSE» da solo e' l'acqua, ma PLOSE e' anche la cedrata e il te di quel marchio;
     * «CIME» sono le cime di rapa, ma anche le cime (corde) del lido. La chiave e' la
     * descrizione normalizzata, come nel lessico: aggancia solo se identica. */
    const esatte = new Map(), esatteFornitore = new Set();
    const E = cfg.esatte && cfg.esatte.voci;
    if (E) for (const k of Object.keys(E)) {
      esatte.set(norm(k), E[k]);
      if (E[k] && E[k].fornitore) esatteFornitore.add(norm(k));
    }
    return { cfg, regole: cfg.regole, classi: cfg.classi || {}, esatte, esatteFornitore,
      haPriorita: cfg.regole.some(R => priorita(R) !== 0) };
  }

  const VUOTO = Object.freeze({
    ok: false, categoria: null, sottocategoria: null, classe: null,
    regola: null, motivo: "nessuna regola merceologica aggancia la descrizione",
  });

  /** Classifica UNA descrizione. `totale` serve solo alle regole `solo_se_zero`
   *  (righe tecniche: lotti, DDT, note di cortesia — valore zero per
   *  definizione, e non vanno confuse con merce a costo zero come gli omaggi).
   *
   *  ═══════════ PERCHE' NON BASTA "VINCE LA PRIMA CHE AGGANCIA" (23/09) ═══════════
   *  Caso reale segnalato da Walter: "VASETTO GELATO AL FIORDILATTE VAR. ALLA
   *  FRAGOLA…" finiva in Latticini > Paste filate. Nessuna regola era sbagliata:
   *  `FIORDILATTE` sta in Latticini (#36) e `GELATO`/`VASETTO` in Gelateria (#54),
   *  e 36 < 54. La categoria la decideva la POSIZIONE NEL FILE, non il prodotto.
   *
   *  Riordinare le regole non e' la soluzione: mettere Gelateria prima di Latticini
   *  sposta il problema ("MOZZARELLA" con una parola di dessert nella riga
   *  diventerebbe un dolce) e rende l'esito dipendente da un ordinamento che
   *  nessuno puo' tenere corretto a mano su 77 regole — cioe' ricrea lo stesso
   *  difetto in un altro punto, senza un test che lo veda.
   *
   *  Quindi: `priorita` esplicita nel config. Vince la regola con priorita' piu'
   *  alta fra quelle che agganciano; a parita' vince la prima, che e' esattamente
   *  il comportamento storico. Con tutte le priorita' a 0 questo codice e'
   *  indistinguibile dal precedente — verificato su tutte le 18.418 forme reali.
   *
   *  Il criterio con cui si assegnano le priorita' sta in `config/merceologia.json`
   *  (blocco `nota_priorita`) e in una riga sola e': **la FORMA del prodotto batte
   *  l'INGREDIENTE o il GUSTO**. Un vasetto di gelato al fiordilatte e' gelato; un
   *  panino al latte e' pane; un te al limone e' una bevanda. Il gusto non decide
   *  il reparto.                                                                */
  function classifica(descrizione, idx, opts) {
    const o = opts || {};
    const n = norm(descrizione);
    if (!n) return Object.assign({}, VUOTO, { norm: "", motivo: "descrizione vuota" });
    /* Una descrizione dichiarata ESATTA dal cliente vince su ogni regola: e' la cosa piu'
     * specifica che esista. Non vale nella rilettura per famiglia (`filtro`), che non la
     * riguarda: una riga esatta non si sposta col fornitore. */
    let ex = !o.filtro && idx.esatte ? idx.esatte.get(n) : null;
    /* Un'esatta col suo `fornitore` vale solo per lui (D-087): «DOC» di una pizzeria e' la pizza
       DOC, la stessa parola da un altro fornitore no. Il confronto e' sulla chiave del nome
       (lettere e cifre), quindi i punti e le maiuscole non contano. Dal 05/10 (D-088) puo'
       essere un elenco: le pizze valgono per tutte e tre le pizzerie. */
    if (ex && ex.fornitore) {
      const chi = chiaveNome(o.fornitore);
      if (!fornitoriEsatta(ex).some(f => chi.indexOf(chiaveNome(f)) >= 0)) ex = null;
    }
    if (ex) return { ok: true, norm: n, categoria: ex.categoria, sottocategoria: ex.sottocategoria,
      classe: ex.classe, regola: null, motivo: null, esatta: true };
    const parole = n.split(" ");
    const zero = o.totale == null ? false : Math.abs(Number(o.totale)) < 0.005;
    /* `filtro(R)` = la regola puo' essere presa in considerazione. Serve solo alla coerenza
     * col fornitore (D-079), che riclassifica una riga cercando SOLO fra le regole della
     * famiglia del fornitore. Senza filtro il comportamento e' quello di sempre. */
    const filtro = typeof o.filtro === "function" ? o.filtro : null;

    for (let i = 0; i < idx.regole.length; i++) {
      const R = idx.regole[i];
      if (filtro && !filtro(R)) continue;
      if (agganciaRegola(n, parole, R, zero)) {
        /* Priorita' 0 (il caso di gran lunga piu' comune): nessuna regola
         * successiva puo' battere questa, perche' le priorita' negative non
         * esistono per costruzione (respinte da `valida`). Si esce subito e il
         * costo resta quello di prima. */
        if (priorita(R) === 0 && !idx.haPriorita) {
          return { ok: true, norm: n,
            categoria: R.categoria, sottocategoria: R.sottocategoria, classe: R.classe,
            regola: i + 1, motivo: null };
        }
        /* Con priorita' in gioco si guarda il resto: serve la MASSIMA, non la
         * prima. `>` e non `>=` mantiene la vittoria alla prima a parita'. */
        let best = R, bestI = i, bestP = priorita(R);
        for (let k = i + 1; k < idx.regole.length; k++) {
          const S = idx.regole[k];
          if (priorita(S) <= bestP) continue;      // non puo' vincere: niente match da provare
          if (filtro && !filtro(S)) continue;
          if (agganciaRegola(n, parole, S, zero)) { best = S; bestI = k; bestP = priorita(S); }
        }
        return { ok: true, norm: n,
          categoria: best.categoria, sottocategoria: best.sottocategoria, classe: best.classe,
          regola: bestI + 1, motivo: null,
          /* Tracciato solo quando la priorita' ha effettivamente cambiato l'esito:
           * serve a `check_merceo.js` e a chi legge un caso strano, non alle viste. */
          scavalcata: bestI === i ? null : (i + 1) };
      }
    }
    return Object.assign({}, VUOTO, { norm: n });
  }

  /** Memoizzata: sul corpus reale 1870 righe si riducono a ~800 forme testuali,
   *  e su 2 anni il rapporto migliora ancora. */
  /** Lettere e cifre di un nome, maiuscole: la stessa chiave di src/fornitore.js. */
  function chiaveNome(s) { return norm(s).replace(/ /g, ""); }
  /** Il `fornitore` di un'esatta: un nome o un elenco di nomi. */
  function fornitoriEsatta(v) { return [].concat(v && v.fornitore != null ? v.fornitore : []); }

  function classificatore(cfg) {
    const idx = costruisci(cfg);
    const cache = new Map();
    return {
      idx,
      classifica(descrizione, opts) {
        const zero = opts && opts.totale != null && Math.abs(Number(opts.totale)) < 0.005;
        let k = (zero ? "0|" : "1|") + descrizione;
        /* una descrizione con un'esatta per fornitore si ricorda per fornitore */
        if (idx.esatteFornitore.size && idx.esatteFornitore.has(norm(descrizione)))
          k += "|" + chiaveNome(opts && opts.fornitore);
        let e = cache.get(k);
        if (e === undefined) { e = classifica(descrizione, idx, opts); cache.set(k, e); }
        return e;
      },
    };
  }

  /** Copertura su un insieme di righe `{descrizione, totale}`. Misura separata
   *  per classe: la copertura che conta e' quella sulla MERCE, come per L2. */
  function copertura(righe, cfg) {
    const C = classificatore(cfg);
    const perClasse = {};
    let euroTot = 0, righeTot = 0, euroKo = 0, righeKo = 0;
    const koGrp = new Map();
    for (const r of righe || []) {
      const eur = Number(r.totale) || 0;
      const e = C.classifica(r.descrizione, { totale: r.totale });
      righeTot++; euroTot += eur;
      const cl = e.ok ? e.classe : "NON CLASSIFICATO";
      const a = perClasse[cl] || (perClasse[cl] = { classe: cl, righe: 0, euro: 0 });
      a.righe++; a.euro += eur;
      if (!e.ok) {
        righeKo++; euroKo += eur;
        const k = e.norm;
        const g = koGrp.get(k) || { descrizione: r.descrizione, n: 0, euro: 0 };
        g.n++; g.euro += eur;
        koGrp.set(k, g);
      }
    }
    for (const k in perClasse) perClasse[k].euro = +perClasse[k].euro.toFixed(2);
    return {
      righe_totali: righeTot, euro_totali: +euroTot.toFixed(2),
      righe_non_classificate: righeKo, euro_non_classificati: +euroKo.toFixed(2),
      copertura_righe_pct: righeTot ? +(100 * (1 - righeKo / righeTot)).toFixed(1) : null,
      copertura_euro_pct: euroTot ? +(100 * (1 - euroKo / euroTot)).toFixed(1) : null,
      per_classe: Object.values(perClasse).sort((a, b) => b.euro - a.euro),
      coda: [...koGrp.values()].map(g => Object.assign(g, { euro: +g.euro.toFixed(2) }))
        .sort((a, b) => b.euro - a.euro),
    };
  }

  /* ======================================== COERENZA COL FORNITORE (D-079) */
  /** Richiesta del cliente, 03/10: «CARTARIA non puo' mai fornire cibo: se un fornitore ha
   *  solo prodotti FOOD & BEVERAGE, un suo prodotto non puo' finire altrove, nemmeno per
   *  sbaglio». Il caso che l'ha aperta: ricotta e pecora salata finite nei cespiti.
   *
   *  Le regole a token leggono UNA riga e non sanno chi la vende. Qui, dopo le regole, si
   *  guarda il fornitore, in tre passi:
   *
   *  1. PROFILO. Per ogni fornitore (P.IVA, o il nome se manca) si contano TUTTE le righe
   *     con un importo che regole o lessico hanno classificato, tranne le `classi_neutre`
   *     (partite finanziarie, righe tecniche: trasporto e sconti li fattura chiunque). Se
   *     almeno `soglia_famiglia` di quelle righe E dei loro euro sta in UNA famiglia di macro
   *     (FOOD & BEVERAGE = FOOD + BEVERAGE; ATTREZZATURE E MATERIALI), il fornitore e' di
   *     quella famiglia. Sotto `min_righe` righe non c'e' profilo: poche fatture non dicono
   *     che mestiere fa un fornitore.
   *     Utenze e servizi STANNO nel denominatore (D-080, primo giro sul reale): contando solo
   *     merce e materiali, l'Acquedotto Pugliese risultava «fornitore di materiali» per le
   *     poche righe di bolletta che una regola aveva letto male, e ogni sua riga ignota
   *     (solleciti, oneri di istruttoria) veniva dedotta come materiale edile.
   *  2. RIGA FUORI FAMIGLIA. Una riga di quel fornitore finita nell'altra famiglia si
   *     riclassifica cercando SOLO fra le regole della famiglia del fornitore. Se una aggancia,
   *     vince lei: la ricotta del caseificio torna nei Latticini. Se non ne aggancia nessuna,
   *     la riga resta dov'era: i bicchieri del grossista di bevande sono bicchieri davvero.
   *     Il profilo SCEGLIE fra due letture che la descrizione permette gia'; non ne inventa
   *     una che nessuna regola vede (D-015: un falso positivo e' peggio di nessun match).
   *  3. RIGA NON CLASSIFICATA. Se il fornitore e' anche di UNA sola sottocategoria
   *     (`soglia_sotto` di righe ed euro), la riga senza regola prende quella, dichiarata
   *     come dedotta: chi vende solo pane non manda un prodotto ignoto di ferramenta.
   *
   *  COSA NON TOCCA. Utenze, servizi, partite finanziarie, righe tecniche: trasporto,
   *  contributo pubblicitario o noleggio della vetrina li fattura anche il caseificio, e
   *  stanno bene dove sono. Le righe a zero euro. Le regole con `blocca_fornitore`, cioe' le
   *  richieste esplicite del cliente: il kit Campari soda resta monouso anche se lo vende il
   *  grossista di bevande, perche' l'ha deciso lui (D-078).
   *
   *  Ogni riga cambiata qui porta `l0_fonte: "fornitore"` e il motivo: si conta, si elenca
   *  nel resoconto di riclassifica.js e si separa sempre da cio' che ha deciso una regola. */
  const FORN_DEF = { classi: ["merce", "nonfood", "cespite"], classi_neutre: ["finanziario", "tecnica"],
    min_righe: 10, soglia_famiglia: 0.85, soglia_sotto: 0.85 };

  /** Il blocco `fornitori` e' opzionale (senza, la coerenza non gira), ma se c'e' va
   *  rifiutato a lettura quando e' incoerente. Le soglie stanno sopra 0,5 per costruzione:
   *  cosi' un fornitore non puo' essere "in maggioranza" in due famiglie a pari merito, e
   *  la famiglia dominante e' sempre una sola. */
  function validaFornitori(cfg) {
    const F = cfg && cfg.fornitori;
    if (!F) return [];
    const err = [];
    const mac = new Set(Object.values((cfg.macro && cfg.macro.mappa) || {}));
    const fam = F.famiglie && typeof F.famiglie === "object" ? F.famiglie : null;
    const nomi = fam ? Object.keys(fam).filter(k => k[0] !== "_") : [];
    if (!nomi.length) err.push("fornitori: manca `famiglie`");
    const viste = new Map();
    for (const k of nomi) {
      const lista = fam[k];
      if (!Array.isArray(lista) || !lista.length) { err.push('fornitori: famiglia "' + k + '" senza macro'); continue; }
      for (const m of lista) {
        if (!mac.has(m)) err.push('fornitori: la famiglia "' + k + '" cita la macro "' + m + '", assente da `macro.mappa`');
        if (viste.has(m)) err.push('fornitori: la macro "' + m + '" sta in due famiglie ("' + viste.get(m) + '", "' + k + '")');
        viste.set(m, k);
      }
    }
    const classi = Object.keys(cfg.classi || {});
    for (const c of [].concat(F.classi || [], F.classi_neutre || []))
      if (classi.length && classi.indexOf(c) < 0) err.push('fornitori: classe "' + c + '" non dichiarata in `classi`');
    for (const c of F.classi_neutre || [])
      if ((F.classi || FORN_DEF.classi).indexOf(c) >= 0)
        err.push("fornitori: la classe \"" + c + "\" non puo' essere sia spostabile sia neutra");
    for (const k of ["soglia_famiglia", "soglia_sotto"])
      if (k in F && !(typeof F[k] === "number" && F[k] > 0.5 && F[k] <= 1))
        err.push("fornitori: `" + k + "` deve stare fra 0,5 (escluso) e 1, non " + JSON.stringify(F[k]));
    if ("min_righe" in F && !(Number.isInteger(F.min_righe) && F.min_righe >= 1))
      err.push("fornitori: `min_righe` deve essere un intero >= 1, non " + JSON.stringify(F.min_righe));
    return err;
  }

  /** Le descrizioni esatte (D-085) devono cadere in una categoria e sottocategoria che le
   *  regole conoscono gia': altrimenti nascerebbe una voce senza emoji, senza macro e senza
   *  gruppi, cioe' proprio il buco che validaGruppi chiude per le regole. */
  function validaEsatte(cfg) {
    const E = cfg && cfg.esatte && cfg.esatte.voci;
    if (!E) return [];
    const err = [];
    const coppie = new Set((cfg.regole || []).map(R => R.categoria + "\u0000" + R.sottocategoria));
    const classi = Object.keys(cfg.classi || {});
    for (const k of Object.keys(E)) {
      const v = E[k] || {};
      const dove = 'esatte: "' + k + '"';
      if (!norm(k)) err.push(dove + ": descrizione vuota");
      if (!v.categoria || !v.sottocategoria || !v.classe) { err.push(dove + ": servono categoria, sottocategoria e classe"); continue; }
      if (!coppie.has(v.categoria + "\u0000" + v.sottocategoria))
        err.push(dove + ": " + v.categoria + " › " + v.sottocategoria + " non e' una sottocategoria delle regole");
      if (classi.length && classi.indexOf(v.classe) < 0) err.push(dove + ': classe "' + v.classe + '" non dichiarata');
      if (!String(v.perche || "").trim()) err.push(dove + ": manca `perche`");
      if ("fornitore" in v) {
        const fs = fornitoriEsatta(v);
        if (!fs.length || fs.some(f => typeof f !== "string" || !chiaveNome(f)))
          err.push(dove + ": `fornitore` vuoto (un nome o un elenco di nomi)");
      }
    }
    return err;
  }

  function cfgFornitori(cfg) {
    const F = cfg && cfg.fornitori;
    if (!F) return null;
    const famDi = new Map();
    for (const k of Object.keys(F.famiglie || {}))
      if (k[0] !== "_") for (const m of F.famiglie[k]) famDi.set(m, k);
    const mappa = (cfg.macro && cfg.macro.mappa) || {};
    return {
      famigliaDi: categoria => famDi.get(mappa[categoria]) || null,
      classi: new Set(F.classi || FORN_DEF.classi),
      neutre: new Set(F.classi_neutre || FORN_DEF.classi_neutre),
      min: F.min_righe || FORN_DEF.min_righe,
      sf: F.soglia_famiglia || FORN_DEF.soglia_famiglia,
      ss: F.soglia_sotto || FORN_DEF.soglia_sotto,
    };
  }

  /** Chi e' il fornitore: la P.IVA senza prefisso paese (IT0123… e 0123… sono lo stesso,
   *  come in `pivaNorm` di match.js); senza P.IVA, il nome normalizzato. */
  function chiaveFornitore(r) {
    const s = String((r && r.piva) || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
    if (s) { const m = s.match(/^[A-Z]{2}(\d{6,})$/); return "P:" + (m ? m[1] : s); }
    const n = norm(r && r.fornitore);
    return n ? "N:" + n : null;
  }

  const quota = x => Math.round(x * 100) + "%";

  /** Il profilo di ogni fornitore, dalle righe GIA' classificate da regole o lessico.
   *  Riga = { descrizione, totale, fornitore, piva, categoria, sottocategoria, classe,
   *  regola, fonte } con `fonte` = "regola" | "ai" | "cliente" | "fallback" | null.
   *  Le righe "cliente" (descrizioni esatte, D-085) contano nel profilo ma non si spostano.
   *  `righe`/`euro` = il denominatore (tutto tranne le classi neutre); famiglie e
   *  sottocategorie si contano solo sulle classi spostabili.
   *  Ritorna Map chiave -> { chiave, nome, righe, euro, famiglia, quota_famiglia, sotto }. */
  function profiliFornitori(righe, cfg) {
    const F = cfgFornitori(cfg);
    const out = new Map();
    if (!F) return out;
    for (const r of righe || []) {
      if (!r || !r.categoria || (r.fonte !== "regola" && r.fonte !== "ai" && r.fonte !== "cliente") || F.neutre.has(r.classe)) continue;
      const eur = Math.abs(Number(r.totale) || 0);
      if (eur < 0.005) continue;
      const k = chiaveFornitore(r);
      if (!k) continue;
      let p = out.get(k);
      if (!p) out.set(k, p = { chiave: k, nome: r.fornitore || null, righe: 0, euro: 0, _fam: new Map(), _sub: new Map() });
      p.righe++; p.euro += eur;
      if (!F.classi.has(r.classe)) continue;        // utenza, servizio: contano, ma non hanno famiglia
      const f = F.famigliaDi(r.categoria) || "";
      const a = p._fam.get(f) || { n: 0, euro: 0 };
      a.n++; a.euro += eur; p._fam.set(f, a);
      const ks = r.categoria + "\u0000" + r.sottocategoria + "\u0000" + r.classe;
      const b = p._sub.get(ks) || { n: 0, euro: 0, categoria: r.categoria, sottocategoria: r.sottocategoria, classe: r.classe };
      b.n++; b.euro += eur; p._sub.set(ks, b);
    }
    for (const p of out.values()) {
      p.famiglia = null; p.quota_famiglia = null; p.sotto = null;
      if (p.righe >= F.min) {
        for (const [f, a] of p._fam)
          if (f && a.n / p.righe >= F.sf && a.euro / p.euro >= F.sf) {
            p.famiglia = f; p.quota_famiglia = Math.min(a.n / p.righe, a.euro / p.euro);
          }
        if (p.famiglia)
          for (const b of p._sub.values())
            if (b.n / p.righe >= F.ss && b.euro / p.euro >= F.ss)
              p.sotto = { categoria: b.categoria, sottocategoria: b.sottocategoria, classe: b.classe,
                quota: Math.min(b.n / p.righe, b.euro / p.euro) };
      }
      p.euro = Math.round(p.euro * 100) / 100;
      delete p._fam; delete p._sub;
    }
    return out;
  }

  /** La coerenza col fornitore su un insieme di righe (stesso formato di `profiliFornitori`).
   *  NON scrive sulle righe: ritorna gli ESITI, uno per riga da cambiare, e chi chiama li
   *  applica (riclassifica.js ricalcola gruppo, macro e cio' che ne dipende). `idx` =
   *  `costruisci(cfg)`. Esito = { i, tipo: "famiglia" | "dedotta", categoria, sottocategoria,
   *  classe, regola, da, motivo }. */
  function coerenzaFornitori(righe, idx, cfg) {
    const F = cfgFornitori(cfg);
    const profili = profiliFornitori(righe, cfg);
    const esiti = [];
    if (!F) return { profili, esiti };
    const memo = new Map();
    const lista = righe || [];
    for (let i = 0; i < lista.length; i++) {
      const r = lista[i];
      if (!r) continue;
      const k = chiaveFornitore(r), P = k ? profili.get(k) : null;
      if (!P || !P.famiglia) continue;
      const tot = Number(r.totale) || 0;
      if (Math.abs(tot) < 0.005) continue;
      const chi = P.nome || k.slice(2);
      if (r.categoria) {
        if ((r.fonte !== "regola" && r.fonte !== "ai") || !F.classi.has(r.classe)) continue;
        const fam = F.famigliaDi(r.categoria);
        if (!fam || fam === P.famiglia) continue;
        const R0 = r.regola ? idx.regole[r.regola - 1] : null;
        if (R0 && R0.blocca_fornitore) continue;
        const mk = P.famiglia + "\u0000" + r.descrizione;
        let e = memo.get(mk);
        if (e === undefined) {
          e = classifica(r.descrizione, idx, { totale: tot,
            filtro: R => F.classi.has(R.classe) && F.famigliaDi(R.categoria) === P.famiglia });
          memo.set(mk, e);
        }
        if (!e.ok) continue;
        esiti.push({ i, tipo: "famiglia", categoria: e.categoria, sottocategoria: e.sottocategoria,
          classe: e.classe, regola: e.regola,
          da: { categoria: r.categoria, sottocategoria: r.sottocategoria, classe: r.classe },
          motivo: chi + " vende " + P.famiglia + " (" + quota(P.quota_famiglia) + " delle sue righe): "
            + r.categoria + " › " + r.sottocategoria + " non e' coerente" });
      } else if (r.fonte == null && P.sotto) {
        esiti.push({ i, tipo: "dedotta", categoria: P.sotto.categoria, sottocategoria: P.sotto.sottocategoria,
          classe: P.sotto.classe, regola: null, da: null,
          motivo: "nessuna regola aggancia; " + chi + " vende quasi solo " + P.sotto.categoria + " › "
            + P.sotto.sottocategoria + " (" + quota(P.sotto.quota) + ")" });
      }
    }
    return { profili, esiti };
  }

  /* ================================================ QUARTO LIVELLO: il GRUPPO */
  /** Dentro `Pesce > Molluschi cefalopodi`, la descrizione e' un `Polpo` o un
   *  `Calamaro`. Non e' un'altra classificazione della riga: e' un dettaglio
   *  DENTRO la sottocategoria che L0 ha gia' deciso, e per questo l'indice e'
   *  per sottocategoria — una regola del pesce non puo' agganciare una riga di
   *  ferramenta nemmeno sbagliando, perche' non viene mai interrogata.
   *
   *  Non e' L2 e non lo diventa: L2 e' la referenza canonica con kg, alias e
   *  prezzo/kg, e richiede l'anagrafica del cliente (D-011). Il gruppo si
   *  ricava dalle descrizioni che ci sono gia'.
   *
   *  Chi non aggancia va nel gruppo di fallback DICHIARATO in config, non
   *  indovinato: `ok:false` resta nel risultato, cosi' la copertura del quarto
   *  livello e' misurabile e non si confonde con una classificazione riuscita. */
  function costruisciGruppi(cfg) {
    const err = validaGruppi(cfg);
    if (err.length) throw new Error("config gruppi non valido:\n  - " + err.join("\n  - "));
    const G = (cfg && cfg.gruppi) || null;
    const per = new Map();
    if (G) for (const R of G.regole) {
      if (!per.has(R.sotto)) per.set(R.sotto, []);
      per.get(R.sotto).push(R);
    }
    return {
      per,
      fallback: (G && G.fallback) || { gruppo: "Altri articoli", emoji: "➕" },
      zonaFallback: (G && G.zona_fallback) || null,
      senza: new Set((G && G.senza_dettaglio) || []),
      emoji: (cfg && cfg.emoji) || {},
      n: G ? G.regole.length : 0,
    };
  }

  /* ================================================ QUINTO LIVELLO: la ZONA */
  /** Dentro `Polpo`, la descrizione dice Senegal, Mauritania o Marocco (D-089). Come il gruppo
   *  vive dentro la sottocategoria, la zona vive dentro la regola del gruppo che ha agganciato
   *  la riga: le zone del polpo non vengono mai interrogate su un calamaro.
   *
   *  Vale UNA zona sola. Una descrizione che ne nomina due ("MAROCCO/MAURITANIA") non dice da
   *  dove viene quel polpo, e la prima in elenco vincerebbe per posizione: e' il difetto che
   *  `priorita` ha tolto alle regole (D-062). Finisce nel fallback con il motivo, come quella
   *  che non ne nomina nessuna. `zona:null` = il gruppo non ha un quinto livello. */
  function zonaDi(n, parole, R, fb) {
    if (!R || !R.zone) return { zona: null, zona_ok: true, zona_motivo: null };
    const hit = R.zone.filter(z => !(z.non && z.non.some(t => agganciaToken(n, parole, t)))
      && z.any.some(t => agganciaToken(n, parole, t)));
    if (hit.length === 1) return { zona: hit[0].zona, zona_ok: true, zona_motivo: null };
    const motivo = hit.length ? "piu' zone nella descrizione: " + hit.map(z => z.zona).join(", ")
      : "nessuna zona nella descrizione";
    /* D-143: un gruppo con `zona_altro` (i gamberi) non manda la riga in «non riconosciuta»: senza
       zona, o con due, va nella sua zona «Altro», si conta col gruppo e si puo' ancora assegnare a mano. */
    if (R.zona_altro) return { zona: R.zona_altro, zona_ok: true, zona_motivo: motivo };
    return { zona: fb, zona_ok: false, zona_motivo: motivo };
  }

  /** `sottocategoria` e' quella decisa da L0 sulla STESSA riga: passarla e'
   *  obbligatorio, perche' e' l'indice. Senza, il gruppo non esiste. */
  function classificaGruppo(descrizione, sottocategoria, idx) {
    const F = idx.fallback;
    const nz = { zona: null, zona_ok: true, zona_motivo: null };
    if (!sottocategoria) return Object.assign({ ok: false, gruppo: null, emoji: null, regola: null,
      motivo: "nessuna sottocategoria: il gruppo vive dentro la sottocategoria" }, nz);
    if (idx.senza.has(sottocategoria))
      return Object.assign({ ok: true, gruppo: null, emoji: null, regola: null,
        motivo: null, senza_dettaglio: true }, nz);
    const lista = idx.per.get(sottocategoria);
    if (!lista) return Object.assign({ ok: false, gruppo: F.gruppo, emoji: F.emoji, regola: null,
      motivo: 'nessun gruppo definito per "' + sottocategoria + '"' }, nz);
    const n = norm(descrizione);
    const parole = n ? n.split(" ") : [];
    for (let i = 0; i < lista.length; i++) {
      const R = lista[i];
      if (R.non && R.non.some(t => agganciaToken(n, parole, t))) continue;
      /* `gruppi` come nelle regole L0 (D-143): ogni elenco deve agganciare, oltre ad `any`. Gambero
         rosso = una parola di gambero E una di rosso (ROSSO, ROSSI, RED…), in qualunque punto. */
      if (R.any.some(t => agganciaToken(n, parole, t))
        && !(R.gruppi && !R.gruppi.every(g => g.some(t => agganciaToken(n, parole, t)))))
        return Object.assign({ ok: true, gruppo: R.gruppo, emoji: R.emoji, regola: i + 1, motivo: null },
          zonaDi(n, parole, R, idx.zonaFallback));
    }
    return Object.assign({ ok: false, gruppo: F.gruppo, emoji: F.emoji, regola: null,
      motivo: "nessun gruppo aggancia la descrizione dentro " + sottocategoria }, nz);
  }

  /** Memoizzato su (sottocategoria, descrizione): 59.356 righe si riducono a
   *  18.383 descrizioni distinte. */
  function classificatoreGruppi(cfg) {
    const idx = costruisciGruppi(cfg);
    const cache = new Map();
    return {
      idx,
      /* L'emoji per nome, letta dal config: la vista non deve conoscere le icone. */
      emojiMacro: m => (idx.emoji.macro || {})[m] || "",
      emojiCategoria: c => (idx.emoji.categorie || {})[c] || "",
      emojiSottocategoria: s => (idx.emoji.sottocategorie || {})[s] || "",
      classifica(descrizione, sottocategoria) {
        const k = (sottocategoria || "") + "\u0000" + descrizione;
        let e = cache.get(k);
        if (e === undefined) { e = classificaGruppo(descrizione, sottocategoria, idx); cache.set(k, e); }
        return e;
      },
    };
  }

  return { norm, agganciaToken, agganciaRegola, priorita, valida, validaGruppi, validaZone, validaEsatte, costruisci,
    classifica, classificatore, copertura,
    validaFornitori, chiaveFornitore, profiliFornitori, coerenzaFornitori,
    costruisciGruppi, classificaGruppo, classificatoreGruppi };
});
