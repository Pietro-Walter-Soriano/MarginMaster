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

    /* MACRO: una categoria non mappata diventerebbe "ALTRO" in silenzio, e un costo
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
      const liste = [].concat(R.any || [], R.non || []);
      if (!(R.any && R.any.length)) err.push(dove + ": nessun token `any`");
      liste.forEach(t => {
        const g = String(t == null ? "" : t).trim();
        if (!norm(g.endsWith("*") ? g.slice(0, -1) : g))
          err.push(dove + ": token vuoto/illeggibile " + JSON.stringify(t));
      });
    });
    /* Ogni sottocategoria ha gruppi o e' dichiarata senza dettaglio: e' l'unico modo
     * di accorgersi di una sottocategoria NUOVA che nasce con un quarto livello vuoto. */
    for (const s of sub)
      if (!viste.has(s) && !senza.has(s))
        err.push('gruppi: sottocategoria "' + s + '" senza regole e non in `senza_dettaglio`');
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
    return { cfg, regole: cfg.regole, classi: cfg.classi || {},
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
    const parole = n.split(" ");
    const zero = o.totale == null ? false : Math.abs(Number(o.totale)) < 0.005;

    for (let i = 0; i < idx.regole.length; i++) {
      const R = idx.regole[i];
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
  function classificatore(cfg) {
    const idx = costruisci(cfg);
    const cache = new Map();
    return {
      idx,
      classifica(descrizione, opts) {
        const zero = opts && opts.totale != null && Math.abs(Number(opts.totale)) < 0.005;
        const k = (zero ? "0|" : "1|") + descrizione;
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
      senza: new Set((G && G.senza_dettaglio) || []),
      emoji: (cfg && cfg.emoji) || {},
      n: G ? G.regole.length : 0,
    };
  }

  /** `sottocategoria` e' quella decisa da L0 sulla STESSA riga: passarla e'
   *  obbligatorio, perche' e' l'indice. Senza, il gruppo non esiste. */
  function classificaGruppo(descrizione, sottocategoria, idx) {
    const F = idx.fallback;
    if (!sottocategoria) return { ok: false, gruppo: null, emoji: null, regola: null,
      motivo: "nessuna sottocategoria: il gruppo vive dentro la sottocategoria" };
    if (idx.senza.has(sottocategoria))
      return { ok: true, gruppo: null, emoji: null, regola: null,
        motivo: null, senza_dettaglio: true };
    const lista = idx.per.get(sottocategoria);
    if (!lista) return { ok: false, gruppo: F.gruppo, emoji: F.emoji, regola: null,
      motivo: 'nessun gruppo definito per "' + sottocategoria + '"' };
    const n = norm(descrizione);
    const parole = n ? n.split(" ") : [];
    for (let i = 0; i < lista.length; i++) {
      const R = lista[i];
      if (R.non && R.non.some(t => agganciaToken(n, parole, t))) continue;
      if (R.any.some(t => agganciaToken(n, parole, t)))
        return { ok: true, gruppo: R.gruppo, emoji: R.emoji, regola: i + 1, motivo: null };
    }
    return { ok: false, gruppo: F.gruppo, emoji: F.emoji, regola: null,
      motivo: "nessun gruppo aggancia la descrizione dentro " + sottocategoria };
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

  return { norm, agganciaToken, agganciaRegola, priorita, valida, validaGruppi, costruisci,
    classifica, classificatore, copertura,
    costruisciGruppi, classificaGruppo, classificatoreGruppi };
});
