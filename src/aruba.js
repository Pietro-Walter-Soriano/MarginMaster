/* MEDUZA — adapter di TRASPORTO Aruba Fatturazione Elettronica (fatture RICEVUTE).
   Adapter di D-016: `fonte -> normalizzatore -> match.js`. Questo file e' SOLO la
   fonte: non interpreta nulla, consegna XML a src/fatturapa.js (D-017).

   Fonte: fatturazioneelettronica.aruba.it/apidoc/docs.html (509 KB, pubblica,
   riletta in prima persona il 25/08/2026). Sezioni 5 (Autenticazione) e 9
   (Ricerca Fatture Ricevute).

   PERIMETRO DI SICUREZZA — leggere prima di modificare:
   Questo modulo fa SOLO GET sui path /services/invoice/in/*, piu' il POST
   /auth/signin che e' il login. NON esiste qui nessuna chiamata che invii,
   accetti, rifiuti o cancelli qualcosa: /services/invoice/upload,
   sendEsitoCommittente e il simulatore SdI sono deliberatamente assenti.
   L'account e' del cliente: un adapter di lettura non puo' sbagliare in modo
   costoso. Se serve scrivere, si apre un altro file e lo decide Walter.

   Zero dipendenze: http/https di Node. Gira sul Pi dietro NAT, in PULL, senza
   esporre nessun endpoint (a differenza di SDICoop-Ricezione, che e' push).   */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MEDUZA_ARUBA = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* Trasporto node-only: caricato pigramente cosi' il file resta importabile
     anche dentro l'HTML monofile (dove non c'e' require e non serve la rete). */
  let http = null, https = null, URLc = null;
  function nodeOnly() {
    if (URLc) return;
    if (typeof require !== "function")
      throw new Error("src/aruba.js e' il trasporto: gira solo in Node, non nel browser");
    http = require("http");
    https = require("https");
    URLc = require("url").URL;
  }

  /* ============================================================ 1. ambienti */

  /* Doc sez. 2. DEMO non e' self-service: "accessibile solo temporaneamente,
     tramite uno specifico accreditamento". Verificato il 25/08/2026: il signin
     demo risponde 429 con Retry-After anche a credenziali inesistenti, mentre
     produzione risponde 400 invalid_grant. Quindi la demo e' murata a monte.  */
  const AMBIENTI = {
    demo: {
      auth: "https://demoauth.fatturazioneelettronica.aruba.it",
      ws: "https://demows.fatturazioneelettronica.aruba.it",
    },
    produzione: {
      auth: "https://auth.fatturazioneelettronica.aruba.it",
      ws: "https://ws.fatturazioneelettronica.aruba.it",
    },
  };

  /* ====================================================== 2. HTTP di servizio */

  function richiesta(metodo, urlStr, opzioni) {
    nodeOnly();
    const o = opzioni || {};
    const u = new URLc(urlStr);
    const mod = u.protocol === "http:" ? http : https;
    return new Promise((risolvi, rifiuta) => {
      const req = mod.request(
        {
          method: metodo,
          hostname: u.hostname,
          port: u.port || (u.protocol === "http:" ? 80 : 443),
          path: u.pathname + u.search,
          headers: o.headers || {},
          timeout: o.timeoutMs || 30000,
        },
        (res) => {
          const pezzi = [];
          res.on("data", (c) => pezzi.push(c));
          res.on("end", () =>
            risolvi({
              stato: res.statusCode,
              headers: res.headers,
              corpo: Buffer.concat(pezzi).toString("utf8"),
            })
          );
        }
      );
      req.on("timeout", () => req.destroy(new Error("timeout " + (o.timeoutMs || 30000) + "ms")));
      req.on("error", rifiuta);
      if (o.corpo != null) req.write(o.corpo);
      req.end();
    });
  }

  function json(risposta) {
    try {
      return JSON.parse(risposta.corpo);
    } catch (e) {
      return null;
    }
  }

  /* Errore che porta con se' abbastanza contesto per capire il guasto senza
     rifare la chiamata. Il messaggio NON contiene mai la password.           */
  function ErroreAruba(messaggio, dett) {
    const e = new Error(messaggio);
    e.nome = "ErroreAruba";
    Object.assign(e, dett || {});
    return e;
  }

  /* Traduzione degli stati HTTP in cause reali, dalla doc sez. 4 + sez. 1.
     Serve a distinguere "credenziali sbagliate" da "utenza senza web service":
     sono due problemi con due interlocutori diversi (noi vs Aruba/commercialista). */
  function diagnosi(stato, corpo) {
    if (stato === 400 && /invalid_grant/.test(corpo || ""))
      return "credenziali rifiutate (username o password errati)";
    if (stato === 401)
      return "token assente, errato o scaduto (il token dura 30 minuti)";
    if (stato === 403)
      return "autenticato ma non autorizzato: probabile utenza NON Premium e senza " +
             "delega collegata — i web service Aruba sono riservati alle utenze Premium " +
             "o Base delegate (doc sez. 1). Non e' un problema tecnico: e' il piano.";
    if (stato === 415)
      return "Content-Type non accettato: il signin vuole application/x-www-form-urlencoded";
    if (stato === 429)
      return "rate limit / ambiente non accreditato (la DEMO risponde 429 senza accreditamento)";
    if (stato >= 500) return "errore lato Aruba";
    return null;
  }

  /* ========================================================= 3. autenticazione */

  /** Doc sez. 5.1. Le credenziali vanno nel BODY, non in query string: Aruba
   *  dichiara che blocca le chiamate con dati sensibili nella query string. */
  async function signin(cfg) {
    const amb = AMBIENTI[cfg.ambiente || "produzione"];
    if (!amb) throw ErroreAruba("ambiente sconosciuto: " + cfg.ambiente);
    const base = cfg.baseAuth || amb.auth;
    const corpo =
      "grant_type=password" +
      "&username=" + encodeURIComponent(cfg.username) +
      "&password=" + encodeURIComponent(cfg.password);

    const r = await richiesta("POST", base + "/auth/signin", {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        "Content-Length": Buffer.byteLength(corpo),
        Accept: "application/json",
      },
      corpo,
      timeoutMs: cfg.timeoutMs,
    });

    if (r.stato !== 200) {
      throw ErroreAruba("signin fallito (HTTP " + r.stato + ")", {
        stato: r.stato,
        causa: diagnosi(r.stato, r.corpo),
        corpo: (r.corpo || "").slice(0, 400),
      });
    }
    const j = json(r);
    if (!j || !j.access_token) throw ErroreAruba("signin: risposta senza access_token");

    return {
      token: j.access_token,
      refresh: j.refresh_token || null,
      username: j.userName || cfg.username,
      /* expires_in e' in secondi (1800 = 30 min). Margine di 60s per non
         restare a mani vuote a meta' di una paginazione lunga.              */
      scadeMs: Date.now() + Math.max(0, (Number(j.expires_in) || 1800) - 60) * 1000,
    };
  }

  /* ========================================================= 4. la sessione */

  /** Sessione con rinnovo automatico del token. Motivo: il token dura 30 minuti
   *  e una passata sullo storico di anni fa centinaia di richieste — scadrebbe
   *  a metà. Rinnovare a scadenza e' l'unico modo di rendere la paginazione
   *  affidabile senza intervento umano.                                      */
  function sessione(cfg) {
    const amb = AMBIENTI[cfg.ambiente || "produzione"];
    if (!amb) throw ErroreAruba("ambiente sconosciuto: " + cfg.ambiente);
    const baseWs = cfg.baseWs || amb.ws;
    let tok = null;
    let chiamate = 0;

    async function token() {
      if (!tok || Date.now() >= tok.scadeMs) tok = await signin(cfg);
      return tok;
    }

    async function get(path, parametri) {
      const t = await token();
      nodeOnly();
      const p = parametri || {};
      const u = new URLc(baseWs + path);
      for (const k in p) {
        /* i flag interni (__giaRitentato) NON devono finire in query string:
           spedire parametri sconosciuti a un'API altrui e' come si prende un
           400 che poi si passa mezz'ora a capire. */
        if (k.slice(0, 2) === "__") continue;
        if (p[k] === undefined || p[k] === null) continue;
        u.searchParams.set(k, String(p[k]));
      }
      chiamate++;
      const r = await richiesta("GET", u.toString(), {
        headers: { Accept: "application/json", Authorization: "Bearer " + t.token },
        timeoutMs: cfg.timeoutMs,
      });

      /* 401 a meta' passata = token scaduto prima del previsto: un solo
         ritentativo con token nuovo, poi si alza le mani. Nessun loop.      */
      if (r.stato === 401 && !p.__giaRitentato) {
        tok = null;
        return get(path, Object.assign({}, p, { __giaRitentato: 1 }));
      }
      if (r.stato !== 200) {
        throw ErroreAruba("GET " + path + " fallita (HTTP " + r.stato + ")", {
          stato: r.stato,
          causa: diagnosi(r.stato, r.corpo),
          corpo: (r.corpo || "").slice(0, 400),
        });
      }
      const j = json(r);
      if (!j) throw ErroreAruba("GET " + path + ": risposta non JSON");
      /* errorCode "0000" = ok. Aruba puo' rispondere 200 con errore dentro:
         controllarlo e' obbligatorio, altrimenti si scambia un guasto per
         "nessuna fattura trovata" — che è il modo silenzioso di perdere dati. */
      if (j.errorCode && j.errorCode !== "0000") {
        throw ErroreAruba("Aruba errorCode " + j.errorCode, {
          errorCode: j.errorCode,
          errorDescription: j.errorDescription || null,
        });
      }
      return j;
    }

    return { get, token, statistiche: () => ({ chiamate }) };
  }

  /* ================================================== 5. elenco fatture ricevute */

  /** Doc sez. 9.1 findByUsername. Ritorna la pagina cosi' com'e' (senza il
   *  contenuto: la doc dice esplicitamente "lazy loading", `file` = null). */
  function elencoPagina(ses, cfg, filtri) {
    const p = {
      username: cfg.username,
      page: filtri.page || 1,
      size: Math.min(100, filtri.size || 100), // vincolo doc: 1..100
    };
    if (filtri.dal) p.startDate = filtri.dal;
    if (filtri.al) p.endDate = filtri.al;
    if (filtri.pivaFornitore) p.vatcodeSender = filtri.pivaFornitore;
    /* Vincolo doc sez. 9.1: countryReceiver/vatcodeReceiver sono OBBLIGATORI
       se l'utenza e' Premium (un Premium vede piu' cedenti, quindi deve dire
       per quale azienda sta chiedendo). Su Base vanno omessi.               */
    if (cfg.pivaCliente) {
      p.countryReceiver = cfg.countryCliente || "IT";
      p.vatcodeReceiver = cfg.pivaCliente;
    }
    return ses.get("/services/invoice/in/findByUsername", p);
  }

  /** Scorre TUTTE le pagine. `onPagina` permette di lavorare in streaming e non
   *  tenere anni di fatture in RAM su un Raspberry.                          */
  async function elenco(ses, cfg, filtri) {
    const f = filtri || {};
    let page = f.page || 1;
    const tutte = [];
    let totalPages = null, totalElements = null;

    for (;;) {
      const pag = await elencoPagina(ses, cfg, Object.assign({}, f, { page }));
      const contenuto = Array.isArray(pag.content) ? pag.content : [];
      if (totalPages === null) {
        totalPages = pag.totalPages != null ? pag.totalPages : 1;
        totalElements = pag.totalElements != null ? pag.totalElements : contenuto.length;
      }
      if (f.onPagina) await f.onPagina(contenuto, page, totalPages);
      else tutte.push.apply(tutte, contenuto);

      /* Doppia condizione di uscita: `last` dichiarato da Aruba OPPURE pagina
         vuota OPPURE superato totalPages. Fidarsi di un solo flag su una
         paginazione altrui e' come si scrivono i loop infiniti.             */
      if (pag.last === true || contenuto.length === 0 || page >= totalPages) break;
      page++;
      if (f.maxPagine && page > f.maxPagine) break;
    }
    return { fatture: tutte, totalElements, totalPages };
  }

  /* ============================================ 6. il contenuto: XML integrale */

  /** Doc sez. 9.6 getInvoiceWithUnsignedFile. Il metodo giusto per noi:
   *  restituisce `unsignedFile` = XML SENZA busta di firma, in base64.
   *  → rende inutile sbustaP7M() di fatturapa.js, che era un ripiego dichiarato
   *    (leggeva la finestra XML per euristica, senza verificare la firma).
   *  `signed` dice se l'originale era firmato; se non lo era, `unsignedFile`
   *  contiene comunque il file originale. In entrambi i casi a noi arriva XML. */
  async function xmlFattura(ses, riferimento) {
    const p = {};
    if (riferimento.filename) p.filename = riferimento.filename;
    else if (riferimento.id) p.invoiceId = riferimento.id;
    else throw ErroreAruba("xmlFattura: serve filename oppure id");

    const j = await ses.get("/services/invoice/in/getInvoiceWithUnsignedFile", p);
    const b64 = j.unsignedFile || j.file;
    if (!b64)
      throw ErroreAruba("fattura senza contenuto (unsignedFile e file entrambi vuoti)", {
        filename: j.filename || null, id: j.id || null,
      });

    const xml = Buffer.from(b64, "base64").toString("utf8");
    return {
      xml,
      meta: {
        id: j.id || null,
        filename: j.filename || null,
        idSdi: j.idSdi || null,          // chiave di dedup lato SdI
        firmato: j.signed === true,
        tipo: j.invoiceType || null,     // FPR12 / FPA12
        creazione: j.creationDate || null,
        fornitore: j.sender ? j.sender.description : null,
        pivaFornitore: j.sender ? j.sender.vatCode : null,
        conservata: j.pddAvailable === true,
      },
    };
  }

  /* ================================================== 7. la catena completa */

  /** elenco -> XML -> fatturapa.parse. Il parser NON sta qui: questo modulo
   *  e' trasporto. `fatturapa` iniettato per poter testare i due pezzi
   *  separatamente.
   *  Dedup su idSdi: e' l'identificativo assegnato dal Sistema di Interscambio,
   *  quindi stabile anche se lo stesso file arriva da due canali diversi
   *  (es. storico da Aruba + uno ZIP di download massivi). */
  async function scarica(cfg, opzioni) {
    const o = opzioni || {};
    const fatturapa = o.fatturapa || require("./fatturapa.js");
    const ses = o.sessione || sessione(cfg);
    const visti = o.visti instanceof Set ? o.visti : new Set();

    const esito = {
      elencate: 0, scaricate: 0, saltate_duplicate: 0, errori: [],
      fatture: [], avvisi: [], meta: [],
    };

    const lista = await elenco(ses, cfg, {
      dal: o.dal, al: o.al, size: o.size, maxPagine: o.maxPagine,
      pivaFornitore: o.pivaFornitore,
    });
    esito.elencate = lista.fatture.length;

    for (const voce of lista.fatture) {
      if (voce.idSdi && visti.has(voce.idSdi)) { esito.saltate_duplicate++; continue; }
      try {
        const doc = await xmlFattura(ses, { filename: voce.filename, id: voce.id });
        const ing = fatturapa.ingerisci(doc.xml);

        /* ZERO FATTURE NON E' UN SUCCESSO.
           fatturapa.parse() e' volutamente tollerante: su XML troncato o non
           conforme non lancia, restituisce `fatture: []`. Giusto per un parser
           (un file rotto non deve far esplodere l'import), ma qui diventerebbe
           il guasto peggiore possibile: il contatore direbbe "scaricate 400" e
           il cruscotto sarebbe vuoto, senza un solo errore in log. Un dato che
           manca in silenzio e' peggio di un errore rumoroso: nessuno lo cerca.
           Quindi il trasporto e' severo dove il parser e' tollerante.        */
        if (!ing.fatture.length) {
          throw ErroreAruba("XML illeggibile: nessuna fattura estratta dal file", {
            filename: doc.meta.filename, bytes: doc.xml.length,
          });
        }

        /* Un file puo' contenere N fatture (lotto): FPR03/FPA03 degli esempi
           ufficiali AdE lo fanno. `ingerisci` le restituisce tutte.          */
        esito.fatture.push.apply(esito.fatture, ing.fatture);
        for (const a of ing.avvisi)
          esito.avvisi.push(Object.assign({ filename: doc.meta.filename }, a));
        esito.meta.push(doc.meta);
        esito.scaricate++;
        if (voce.idSdi) visti.add(voce.idSdi);
        if (o.onFattura) await o.onFattura(ing, doc.meta);
      } catch (e) {
        /* Una fattura illeggibile non deve fermare la passata: si annota e si
           va avanti. Perdere 400 fatture per un file rotto e' il classico
           errore che rende inutilizzabile un import notturno.
           MA: un errore di AUTORIZZAZIONE non e' un problema di quel file, e'
           un problema di tutta la passata. Insistere per 3.500 fatture contro
           un 401/403 significa 3.500 richieste inutili all'account del cliente
           e un log illeggibile. Si ferma subito.                            */
        if (e.stato === 401 || e.stato === 403) {
          e.parzialeElencate = esito.elencate;
          e.parzialeScaricate = esito.scaricate;
          throw e;
        }
        esito.errori.push({
          filename: voce.filename || null, id: voce.id || null,
          idSdi: voce.idSdi || null,
          errore: e.message, causa: e.causa || null,
        });
      }
    }
    esito.statistiche = ses.statistiche ? ses.statistiche() : null;
    return esito;
  }

  /** Sonda diagnostica: risponde alle domande aperte sull'account del cliente
   *  con UNA chiamata sola e senza scaricare niente.
   *    - le API sono accese su questa utenza?  (403 = Base senza delega)
   *    - il tubo e' vivo?                      (ci sono fatture recenti?)
   *    - FIN DOVE ARRIVA LO STORICO?           ← decide se il 31/12/2026 ci
   *      riguarda o se i download massivi da F&C si possono cancellare. */
  async function sonda(cfg, opzioni) {
    const o = opzioni || {};
    const ses = o.sessione || sessione(cfg);
    const out = { ok: false };
    try {
      await ses.token();
      out.autenticato = true;
    } catch (e) {
      out.autenticato = false;
      out.errore = e.message;
      out.causa = e.causa || null;
      return out;
    }
    try {
      const prima = await elencoPagina(ses, cfg, { page: 1, size: 100, dal: o.dal, al: o.al });
      out.ok = true;
      out.totale_fatture = prima.totalElements != null ? prima.totalElements : null;
      out.pagine = prima.totalPages != null ? prima.totalPages : null;
      const date = (prima.content || [])
        .map((v) => v.creationDate || (v.invoices && v.invoices[0] && v.invoices[0].invoiceDate))
        .filter(Boolean).sort();
      out.piu_vecchia_in_pagina1 = date[0] || null;
      out.piu_recente_in_pagina1 = date[date.length - 1] || null;
      out.conservazione_attiva = (prima.content || []).some((v) => v.pddAvailable === true);
      out.firmate = (prima.content || []).filter((v) => /\.p7m$/i.test(v.filename || "")).length;
    } catch (e) {
      out.errore = e.message;
      out.causa = e.causa || null;
    }
    return out;
  }

  return { AMBIENTI, signin, sessione, elenco, elencoPagina, xmlFattura, scarica, sonda, diagnosi };
});
