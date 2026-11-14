/* MEDUZA — parser XML FatturaPA (blocco 1.2 cedente + 2.2.1 DettaglioLinee).
   Adapter `sdi_xml` di D-016: fonte -> normalizzatore -> match.js.

   PERCHE' UN PARSER SCRITTO A MANO E NON xml2js:
   1. Zero dipendenze. Questo gira su un Pi e dentro un HTML monofile: non voglio
      un node_modules nell'artefatto consegnato.
   2. Il formato e' chiuso e stabile (v1.2.1/1.2.2), non arbitrario. Non serve un
      parser generico, serve leggere 20 tag noti.
   3. Il rischio vero del formato non e' la sintassi XML, sono i SEGNI e le
      QUANTITA'. Un parser generico non me li sistema comunque.

   Gira identico in Node e nel browser (UMD), come src/match.js.                */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MEDUZA_FATTURAPA = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ============================================================ 1. XML -> albero */

  const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  function unent(s) {
    return String(s).replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, function (m, e) {
      if (e[0] === "#") {
        const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return isFinite(n) ? String.fromCodePoint(n) : m;
      }
      return ENT[e] !== undefined ? ENT[e] : m;
    });
  }

  /** Nome del tag senza prefisso di namespace: <p:FatturaElettronica> e
   *  <ns2:FatturaElettronica> e <FatturaElettronica> sono la stessa cosa.
   *  I fornitori usano prefissi diversi e nessuno di questi e' un errore.  */
  function localName(t) {
    const i = t.indexOf(":");
    return i < 0 ? t : t.slice(i + 1);
  }

  function Nodo(nome) { this.nome = nome; this.figli = []; this.testo = ""; }

  /** Parser a discesa singola. Ignora dichiarazione, commenti, PI; gestisce
   *  CDATA, tag autochiudenti, attributi (che in FatturaPA non ci servono). */
  function parseXml(xml) {
    let s = String(xml);
    // BOM: alcuni provider lo lasciano e rompe il confronto sul primo tag
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    const radice = new Nodo("#root");
    const stack = [radice];
    let i = 0;
    const n = s.length;

    while (i < n) {
      const lt = s.indexOf("<", i);
      if (lt < 0) break;
      if (lt > i) {
        const txt = s.slice(i, lt);
        if (txt.trim()) stack[stack.length - 1].testo += txt;
      }
      if (s.startsWith("<!--", lt)) { i = s.indexOf("-->", lt); i = i < 0 ? n : i + 3; continue; }
      if (s.startsWith("<![CDATA[", lt)) {
        const e = s.indexOf("]]>", lt);
        const fine = e < 0 ? n : e;
        stack[stack.length - 1].testo += s.slice(lt + 9, fine);
        i = e < 0 ? n : e + 3; continue;
      }
      if (s.startsWith("<?", lt) || s.startsWith("<!", lt)) {
        i = s.indexOf(">", lt); i = i < 0 ? n : i + 1; continue;
      }
      const gt = s.indexOf(">", lt);
      if (gt < 0) break;
      let tag = s.slice(lt + 1, gt).trim();
      const auto = tag.endsWith("/");
      if (auto) tag = tag.slice(0, -1).trim();

      if (tag[0] === "/") {
        const nome = localName(tag.slice(1).trim());
        // chiusura disallineata: risalgo fino al tag omonimo, non esplodo
        for (let k = stack.length - 1; k > 0; k--) {
          if (stack[k].nome === nome) { stack.length = k; break; }
        }
      } else {
        const nome = localName(tag.split(/[\s]/)[0]);
        const nodo = new Nodo(nome);
        stack[stack.length - 1].figli.push(nodo);
        if (!auto) stack.push(nodo);
      }
      i = gt + 1;
    }
    return radice;
  }

  /* ====================================================== 2. accesso all'albero */

  function figli(nodo, nome) {
    if (!nodo) return [];
    const out = [];
    for (const f of nodo.figli) if (f.nome === nome) out.push(f);
    return out;
  }
  function figlio(nodo, nome) {
    if (!nodo) return null;
    for (const f of nodo.figli) if (f.nome === nome) return f;
    return null;
  }
  /** Discesa per percorso: giu(n, "DatiGenerali", "DatiGeneraliDocumento") */
  function giu(nodo) {
    let cur = nodo;
    for (let k = 1; k < arguments.length && cur; k++) cur = figlio(cur, arguments[k]);
    return cur;
  }
  function txt(nodo) { return nodo ? unent(nodo.testo).trim() : ""; }
  function txtGiu() { return txt(giu.apply(null, arguments)); }

  /* =========================================================== 3. valori tipati */

  /** Decimali FatturaPA: punto come separatore, 2..8 cifre. Ma nel mondo reale
   *  arrivano anche virgole e separatori di migliaia, quindi normalizzo.
   *  Torna null (non 0) quando il dato manca: 0 e' un prezzo, null e' un buco.
   *  Confondere i due falsa ogni media.                                      */
  function num(v) {
    const s = String(v == null ? "" : v).trim();
    if (!s) return null;
    let t = s.replace(/\s|\u00a0/g, "");
    if (t.indexOf(",") >= 0 && t.indexOf(".") >= 0) {
      // l'ultimo separatore che appare e' quello decimale
      t = t.lastIndexOf(",") > t.lastIndexOf(".")
        ? t.replace(/\./g, "").replace(",", ".")
        : t.replace(/,/g, "");
    } else if (t.indexOf(",") >= 0) t = t.replace(",", ".");
    const x = parseFloat(t);
    return isFinite(x) ? x : null;
  }
  function data(v) {
    const s = String(v || "").trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[0] : (s || null);
  }
  const r2 = x => (x == null ? null : Math.round(x * 100) / 100);
  const r4 = x => (x == null ? null : Math.round(x * 10000) / 10000);

  /* ================================================== 4. segno del documento */

  /* IL PUNTO CHE ROMPE LE MEDIE DI PREZZO SE SBAGLIATO.
     Le note di credito arrivano sullo stesso canale delle fatture, con importi
     POSITIVI. Se le sommo come le fatture, i costi sono gonfiati; se le ignoro,
     i resi non esistono. Vanno prese col segno invertito.
     TD04 nota di credito, TD08 nota di credito semplificata.
     TD05 nota di debito resta positiva.                                      */
  const TIPI_CREDITO = { TD04: 1, TD08: 1 };
  /* Autofatture e documenti che NON sono un acquisto da fornitore: se entrano
     nel calcolo dei prezzi d'acquisto, inquinano. TD16..TD19 reverse charge
     interno, TD20 autofattura per regolarizzazione, TD21 splafonamento,
     TD26/TD27 cessione beni ammortizzabili / autoconsumo.                    */
  const TIPI_NON_ACQUISTO = { TD20: 1, TD21: 1, TD26: 1, TD27: 1, TD28: 1 };

  function segnoDocumento(tipo) { return TIPI_CREDITO[tipo] ? -1 : 1; }

  /* ============================================================= 5. anagrafica */

  function anagrafica(nodo) {
    const a = figlio(nodo, "Anagrafica");
    const den = txtGiu(a, "Denominazione");
    if (den) return den;
    const nome = txtGiu(a, "Nome"), cognome = txtGiu(a, "Cognome");
    return [nome, cognome].filter(Boolean).join(" ").trim();
  }

  /** Indirizzo: serve per attribuire la fattura a un CENTRO fisico (Meduza in
   *  via Sac. Di Leo, Tuka in via Vito Siciliani). Non e' un dato decorativo:
   *  e' l'unico appiglio strutturato quando la denominazione non distingue. */
  function indirizzo(nodo) {
    if (!nodo) return null;
    const via = txtGiu(nodo, "Indirizzo");
    const civ = txtGiu(nodo, "NumeroCivico");
    const com = txtGiu(nodo, "Comune");
    if (!via && !com) return null;
    return {
      via: via || null, civico: civ || null, comune: com || null,
      cap: txtGiu(nodo, "CAP") || null, provincia: txtGiu(nodo, "Provincia") || null,
      completo: [via, civ, com].filter(Boolean).join(" ").trim() || null,
    };
  }

  function soggetto(nodo) {
    const da = figlio(nodo, "DatiAnagrafici");
    const iva = figlio(da, "IdFiscaleIVA");
    const paese = txtGiu(iva, "IdPaese");
    const codice = txtGiu(iva, "IdCodice");
    return {
      nome: anagrafica(da),
      piva: codice ? (paese ? paese + codice : codice) : null,
      piva_paese: paese || null,
      cf: txtGiu(da, "CodiceFiscale") || null,
      regime: txtGiu(da, "RegimeFiscale") || null,
      sede: indirizzo(figlio(nodo, "Sede")),
    };
  }

  /* ================================================================ 6. righe */

  function dettaglioLinea(nodo) {
    const ca = figlio(nodo, "CodiceArticolo");
    const qta = num(txtGiu(nodo, "Quantita"));
    const pu = num(txtGiu(nodo, "PrezzoUnitario"));
    const pt = num(txtGiu(nodo, "PrezzoTotale"));

    const sconti = figli(nodo, "ScontoMaggiorazione").map(s => ({
      tipo: txtGiu(s, "Tipo") || null,          // SC sconto, MG maggiorazione
      percentuale: num(txtGiu(s, "Percentuale")),
      importo: num(txtGiu(s, "Importo")),
    }));

    const adg = figli(nodo, "AltriDatiGestionali").map(a => ({
      tipo_dato: txtGiu(a, "TipoDato") || null,
      riferimento_testo: txtGiu(a, "RiferimentoTesto") || null,
      riferimento_numero: num(txtGiu(a, "RiferimentoNumero")),
      riferimento_data: data(txtGiu(a, "RiferimentoData")),
    }));

    return {
      numero_linea: num(txtGiu(nodo, "NumeroLinea")),
      tipo_cessione: txtGiu(nodo, "TipoCessionePrestazione") || null, // SC sconto, PR premio, AB abbuono, AC spesa accessoria
      codice_articolo: ca ? {
        tipo: txtGiu(ca, "CodiceTipo") || null,
        valore: txtGiu(ca, "CodiceValore") || null,
      } : null,
      descrizione: txtGiu(nodo, "Descrizione"),
      quantita: qta,
      unita_misura: txtGiu(nodo, "UnitaMisura") || null,
      prezzo_unitario: pu,
      prezzo_totale: pt,
      sconti: sconti,
      aliquota_iva: num(txtGiu(nodo, "AliquotaIVA")),
      ritenuta: txtGiu(nodo, "Ritenuta") || null,
      natura: txtGiu(nodo, "Natura") || null,
      altri_dati_gestionali: adg,
      periodo: (function () {
        const di = data(txtGiu(nodo, "DataInizioPeriodo")), df = data(txtGiu(nodo, "DataFinePeriodo"));
        return di || df ? { inizio: di, fine: df } : null;
      })(),
    };
  }

  /* ============================================================ 7. fattura */

  function corpo(body, cedente, cessionario, meta) {
    const dgd = giu(body, "DatiGenerali", "DatiGeneraliDocumento");
    const tipo = txtGiu(dgd, "TipoDocumento") || null;
    const segno = segnoDocumento(tipo);

    const linee = figli(giu(body, "DatiBeniServizi"), "DettaglioLinee").map(dettaglioLinea);

    const riepilogo = figli(giu(body, "DatiBeniServizi"), "DatiRiepilogo").map(r => ({
      aliquota_iva: num(txtGiu(r, "AliquotaIVA")),
      natura: txtGiu(r, "Natura") || null,
      imponibile: num(txtGiu(r, "ImponibileImporto")),
      imposta: num(txtGiu(r, "Imposta")),
      esigibilita: txtGiu(r, "EsigibilitaIVA") || null,
    }));

    /* DatiPagamento: 0..N blocchi, ognuno con 1..N DettaglioPagamento.
       Va letto perche' e' l'UNICO posto dove il documento dichiara quanto si
       paga al netto di ritenuta, cassa e arrotondamenti di rata. */
    const pagamenti = [];
    for (const dp of figli(body, "DatiPagamento")) {
      const cond = txtGiu(dp, "CondizioniPagamento") || null;
      for (const d of figli(dp, "DettaglioPagamento")) {
        pagamenti.push({
          condizioni: cond,
          modalita: txtGiu(d, "ModalitaPagamento") || null,
          scadenza: data(txtGiu(d, "DataScadenzaPagamento")),
          importo: num(txtGiu(d, "ImportoPagamento")),
          iban: txtGiu(d, "IBAN") || null,
        });
      }
    }

    /* Ritenuta d'acconto (RT01 professionisti, RT02 altro). Serve due volte —
       come dato esposto e come correzione del ripiego sul totale — quindi si
       calcola una sola volta. Un documento puo' dichiarare piu' DatiRitenuta. */
    const ritenute = figli(dgd, "DatiRitenuta").map(r => ({
      tipo: txtGiu(r, "TipoRitenuta") || null,
      importo: num(txtGiu(r, "ImportoRitenuta")),
      aliquota: num(txtGiu(r, "AliquotaRitenuta")),
    }));
    const ritTot = r2(ritenute.reduce((a, x) => a + (x.importo || 0), 0));
    const rit = ritenute.length
      ? { tipo: ritenute[0].tipo, importo: ritTot, aliquota: ritenute[0].aliquota }
      : null;

    const sconti_doc = figli(dgd, "ScontoMaggiorazione").map(s => ({
      tipo: txtGiu(s, "Tipo") || null,
      percentuale: num(txtGiu(s, "Percentuale")),
      importo: num(txtGiu(s, "Importo")),
    }));

    return {
      tipo_documento: tipo,
      segno: segno,
      e_nota_credito: segno < 0,
      e_acquisto: !TIPI_NON_ACQUISTO[tipo],
      numero: txtGiu(dgd, "Numero") || null,
      data: data(txtGiu(dgd, "Data")),
      divisa: txtGiu(dgd, "Divisa") || null,
      importo_totale: num(txtGiu(dgd, "ImportoTotaleDocumento")),
      arrotondamento: num(txtGiu(dgd, "Arrotondamento")),
      causale: figli(dgd, "Causale").map(txt).filter(Boolean),
      sconti_documento: sconti_doc,
      bollo: num(txtGiu(giu(dgd, "DatiBollo"), "ImportoBollo")),
      cassa_previdenziale: figli(dgd, "DatiCassaPrevidenziale").map(c => ({
        tipo: txtGiu(c, "TipoCassa") || null,
        importo: num(txtGiu(c, "ImportoContributoCassa")),
        aliquota: num(txtGiu(c, "AlCassa")),
      })),
      ritenuta: rit,
      cedente: cedente,
      cessionario: cessionario,
      trasmissione: meta,
      /* Luogo di CONSEGNA. Un fornitore intesta la fattura alla societa' e
         consegna al lido: la sede legale dice chi paga, l'indirizzo di resa dice
         DOVE e' stato consumato, che e' cio' che serve al controllo di gestione. */
      indirizzo_resa: indirizzo(giu(body, "DatiGenerali", "DatiTrasporto", "IndirizzoResa")),
      righe: linee,
      riepilogo: riepilogo,
      dati_pagamento: pagamenti,
      /* NETTO A PAGARE — il numero che il fornitore chiede davvero e che il
       * pannello Aruba mostra in griglia. NON e' ImportoTotaleDocumento:
       * quello e' lordo di ritenuta d'acconto (INGALDO: 964,29 totale, 812,29
       * netto, -152,00 di RT01) e ignora gli arrotondamenti che il fornitore
       * applica alla rata (ARLIA: 65,25 vs 65,24).
       * Regola: se il documento dichiara DatiPagamento, il netto e' la SOMMA
       * degli ImportoPagamento, presa col segno che il fornitore ha scritto
       * (le note di credito che vanno a credito lo scrivono negativo da se').
       * Senza DatiPagamento il netto non esiste nel documento: si ripiega su
       * ImportoTotaleDocumento e lo si dichiara con `netto_da_totale`.
       *
       * ⚠️ DIFETTO CORRETTO (2026-09-13). Il ripiego prendeva
       * ImportoTotaleDocumento COSI' COM'E', cioe' LORDO di ritenuta: esattamente
       * l'errore che questa funzione esiste per evitare, reintrodotto nel ramo
       * secondario. 602 fatture su 8000 (7,5%) non dichiarano DatiPagamento; di
       * queste 2 hanno una ritenuta, e il costo risultava sovrastimato di 350,17 €
       * (FRANCESCA LORUSSO: letto 2.028,82 invece di 1.800,00).
       * Piccolo in valore, ma e' un errore SISTEMATICO e silenzioso: cresce da
       * solo appena arriva un professionista che non compila i DatiPagamento.
       * Il netto a pagare e' il totale MENO la ritenuta, sempre e su entrambi i
       * rami. Nessuna eccezione, nessun numero "quasi giusto". */
      netto_a_pagare: pagamenti.length
        ? r2(pagamenti.reduce((a, p) => a + (p.importo || 0), 0))
        : r2(num(txtGiu(dgd, "ImportoTotaleDocumento")) - (segno < 0 ? -ritTot : ritTot)),
      netto_da_totale: pagamenti.length === 0,
      netto_ritenuta_dedotta: pagamenti.length === 0 && ritTot !== 0 ? ritTot : 0,
    };
  }

  /** parse(xml) -> { formato, trasmissione, fatture: [...] }
   *  Un file puo' contenere PIU' FatturaElettronicaBody (fattura "batch": stesso
   *  cedente, piu' documenti). Ognuno diventa una fattura a se'.              */
  function parse(xml) {
    const radice = parseXml(xml);
    let fe = figlio(radice, "FatturaElettronica");
    if (!fe) {
      // qualche provider consegna il body annidato o senza radice attesa
      fe = figlio(radice, "FatturaElettronicaSemplificata") || radice;
    }
    const header = figlio(fe, "FatturaElettronicaHeader");
    const dt = figlio(header, "DatiTrasmissione");
    const meta = {
      id_trasmittente: (function () {
        const t = figlio(dt, "IdTrasmittente");
        return t ? (txtGiu(t, "IdPaese") + txtGiu(t, "IdCodice")) : null;
      })(),
      progressivo_invio: txtGiu(dt, "ProgressivoInvio") || null,
      formato_trasmissione: txtGiu(dt, "FormatoTrasmissione") || null,
      codice_destinatario: txtGiu(dt, "CodiceDestinatario") || null,
      pec_destinatario: txtGiu(dt, "PECDestinatario") || null,
    };
    const cedente = soggetto(figlio(header, "CedentePrestatore"));
    const cessionario = soggetto(figlio(header, "CessionarioCommittente"));
    const bodies = figli(fe, "FatturaElettronicaBody");

    return {
      formato: meta.formato_trasmissione,
      trasmissione: meta,
      cedente: cedente,
      cessionario: cessionario,
      fatture: bodies.map(b => corpo(b, cedente, cessionario, meta)),
    };
  }

  /* ================================================ 8. controlli di quadratura */

  /** Non mi fido dell'XML solo perche' e' ben formato: il SdI valida la sintassi,
   *  non la coerenza economica di cio' che ci interessa. Qui verifico che la
   *  somma delle righe regga il riepilogo. Uno scostamento non blocca
   *  l'ingestione, ma va SEGNALATO: e' il sintomo di righe mancanti, sconti a
   *  livello documento o spese accessorie fuori dalle linee.                  */
  function verifica(f, tolleranza) {
    const tol = tolleranza == null ? 0.02 : tolleranza;
    const avvisi = [];
    const sommaRighe = f.righe.reduce((a, r) => a + (r.prezzo_totale || 0), 0);
    const sommaImponibili = f.riepilogo.reduce((a, r) => a + (r.imponibile || 0), 0);

    if (f.riepilogo.length && Math.abs(sommaRighe - sommaImponibili) > Math.max(tol, Math.abs(sommaImponibili) * 0.001)) {
      avvisi.push({
        codice: "RIGHE_VS_RIEPILOGO",
        messaggio: `somma righe ${r2(sommaRighe)} != somma imponibili ${r2(sommaImponibili)}`,
        delta: r2(sommaRighe - sommaImponibili),
      });
    }
    for (const r of f.righe) {
      if (r.quantita != null && r.prezzo_unitario != null && r.prezzo_totale != null) {
        const atteso = r.quantita * r.prezzo_unitario;
        const scontoImporto = r.sconti.reduce((a, s) => {
          if (s.importo != null) return a + (s.tipo === "MG" ? -s.importo : s.importo);
          if (s.percentuale != null) return a + (s.tipo === "MG" ? -1 : 1) * atteso * s.percentuale / 100;
          return a;
        }, 0);
        const attesoNetto = atteso - scontoImporto;
        /* UN CENTESIMO, ASSOLUTO, E LA TOLLERANZA STA *SOTTO* IL CENTESIMO.
         * La soglia era `max(0,01, 0,5% del totale)`: la componente relativa cresce
         * con l'importo, quindi ammetteva 4,50 EUR di scostamento su una riga da
         * 900 EUR e ne segnalava 0,02 su una da 2 EUR. E' l'esatto contrario di cio'
         * che serve: la fattura e' scritta in centesimi, l'arrotondamento di un
         * fornitore su una riga non puo' passare il mezzo centesimo, e da un
         * centesimo in su la differenza e' economica, tanto piu' rilevante quanto
         * piu' grossa e' la riga. Sul corpus reale: 5.589 righe segnalate con la
         * soglia relativa, 6.261 con questa; le 672 in piu' erano tutte righe di
         * importo alto, cioe' quelle che valeva la pena guardare. */
        if (Math.abs(attesoNetto - r.prezzo_totale) >= 0.01 - 1e-9) {
          avvisi.push({
            codice: "LINEA_NON_QUADRA", linea: r.numero_linea,
            messaggio: `qta*prezzo(-sconto) ${r2(attesoNetto)} != prezzo_totale ${r2(r.prezzo_totale)}`,
          });
        }
      }
      if (!r.descrizione) avvisi.push({ codice: "DESCRIZIONE_VUOTA", linea: r.numero_linea, messaggio: "riga senza descrizione: non classificabile" });
    }
    if (!f.cedente.piva && !f.cedente.cf) {
      avvisi.push({ codice: "CEDENTE_SENZA_ID", messaggio: "cedente senza P.IVA ne' CF: L1 fara' solo match per nome" });
    }
    return avvisi;
  }

  /* ====================================== 9. normalizzazione verso match.js */

  /** Forma attesa da MEDUZA_MATCH.classificaFatture:
   *    [{ data, fornitore, piva, righe:[{descrizione, unita, qty, totale}] }]
   *  Qui si applica il SEGNO del documento: le note di credito entrano negative.
   *  Le righe di puro sconto/premio (TipoCessionePrestazione SC/PR/AB) NON sono
   *  acquisti di merce: le marco cosi' che non falsino il prezzo medio. */
  const TIPO_NON_MERCE = { SC: 1, PR: 1, AB: 1 };

  function perMatch(parsed) {
    const out = [];
    for (const f of parsed.fatture) {
      out.push({
        data: f.data,
        numero: f.numero,
        tipo_documento: f.tipo_documento,
        fornitore: f.cedente.nome,
        piva: f.cedente.piva,
        e_nota_credito: f.e_nota_credito,
        e_acquisto: f.e_acquisto,
        /* Il netto viaggia con la fattura fin qui: e' il totale da mostrare e da
           usare per lo scadenzario. NON sostituisce la somma delle righe, che
           resta la base imponibile su cui si calcolano categorie e food cost. */
        netto_a_pagare: f.netto_a_pagare,
        netto_da_totale: f.netto_da_totale,
        netto_ritenuta_dedotta: f.netto_ritenuta_dedotta || 0,
        importo_totale: f.importo_totale,
        /* La ritenuta viaggia fin qui per una ragione precisa: il pannello Aruba
           mostra in griglia il TOTALE DOCUMENTO, che e' lordo di ritenuta. Senza
           questo campo il controllo incrociato confronta due grandezze diverse e
           segnala come "scostamento" una differenza dovuta per legge. */
        ritenuta: f.ritenuta ? f.ritenuta.importo : 0,
        dati_pagamento: f.dati_pagamento,
        /* Segnali per attribuire il CENTRO (vedi src/centro.js). Vanno passati
           grezzi: la decisione sta in config/centri.json, non qui. */
        cessionario_nome: f.cessionario ? f.cessionario.nome : null,
        /* La P.IVA del cessionario e' il PERIMETRO (D-038), non anagrafica in piu':
           e' l'unica cosa che dice se queste fatture appartengono al soggetto che il
           cruscotto rappresenta. Mancava qui, e per questo `sync.js` scriveva
           `tenant.piva = NULL` leggendo un campo che nessuno produceva: una guardia
           che legge `undefined` non e' debole, e' assente. */
        cessionario_piva: f.cessionario ? (f.cessionario.piva || f.cessionario.cf || null) : null,
        cessionario_sede: f.cessionario && f.cessionario.sede ? f.cessionario.sede.completo : null,
        indirizzo_resa: f.indirizzo_resa ? f.indirizzo_resa.completo : null,
        causale: f.causale && f.causale.length ? f.causale.join(" · ") : null,
        righe: f.righe.map(r => ({
          descrizione: r.descrizione,
          unita: r.unita_misura,
          /* LA QUANTITA' NON SI ARROTONDA A 2 DECIMALI (D-249). Il fornitore la scrive a 3-4 decimali («1.744 KG» a 6,50 = 11,34) e il database la tiene a 4
             (`numeric(14,4)`): a 2 diventava 1,74, e «1,74 x 6,50 = 11,31 ≠ 11,34» faceva scartare il PrezzoUnitario scritto in fattura (D-176) a favore del
             quoziente 11,34 / 1,74 = 6,517. Il prezzo che si vede deve essere quello scritto, non uno ricavato da due numeri gia' arrotondati. */
          qty: r.quantita == null ? null : r4(r.quantita * f.segno),
          totale: r.prezzo_totale == null ? null : r2(r.prezzo_totale * f.segno),
          prezzo_unitario: r.prezzo_unitario,
          codice_articolo: r.codice_articolo ? r.codice_articolo.valore : null,
          aliquota_iva: r.aliquota_iva,
          numero_linea: r.numero_linea,
          e_merce: !TIPO_NON_MERCE[r.tipo_cessione],
          altri_dati_gestionali: (r.altri_dati_gestionali && r.altri_dati_gestionali.length)
            ? r.altri_dati_gestionali : undefined,
        })),
      });
    }
    return out;
  }

  /** Pipeline completa da stringa XML: parse + verifica + forma per match.js. */
  function ingerisci(xml) {
    const parsed = parse(xml);
    const avvisi = [];
    parsed.fatture.forEach((f, i) => {
      for (const a of verifica(f)) avvisi.push(Object.assign({ fattura: i, numero: f.numero }, a));
    });
    return { parsed: parsed, fatture: perMatch(parsed), avvisi: avvisi };
  }

  /* ============================================ 10. busta di firma .xml.p7m */

  /** Le passive arrivano spesso firmate CAdES (.xml.p7m): l'XML e' incapsulato
   *  in una struttura PKCS#7 DER. Non implemento ASN.1 qui: estraggo la finestra
   *  XML per euristica sui delimitatori. Funziona per leggere il contenuto, NON
   *  verifica la firma. Aruba offre getInvoiceWithUnsignedFile, che e' la via
   *  giusta e rende questo codice un ripiego.                                  */
  function sbustaP7M(buf) {
    const s = typeof buf === "string" ? buf : Buffer.from(buf).toString("latin1");
    const apre = s.search(/<[A-Za-z0-9_]*:?FatturaElettronica[ >]/);
    if (apre < 0) return null;
    const m = s.slice(apre).match(/<([A-Za-z0-9_]*:?)FatturaElettronica[ >]/);
    const pfx = m ? m[1] : "";
    const chiude = s.indexOf("</" + pfx + "FatturaElettronica>", apre);
    if (chiude < 0) return null;
    const xml = s.slice(apre, chiude + ("</" + pfx + "FatturaElettronica>").length);
    return Buffer.from(xml, "latin1").toString("utf8");
  }

  return {
    parse, parseXml, ingerisci, verifica, perMatch, sbustaP7M,
    num, data, segnoDocumento, localName, unent,
    figli, figlio, giu, txt,
    TIPI_CREDITO, TIPI_NON_ACQUISTO, TIPO_NON_MERCE,
  };
});
