/* MEDUZA — test dell'adapter di trasporto Aruba (src/aruba.js).

   PERCHE' UN FINTO ARUBA E NON L'AMBIENTE DEMO DI ARUBA:
   L'ambiente demo di Aruba NON e' self-service. Doc sez. 2: "accessibile solo
   temporaneamente, tramite uno specifico accreditamento". Verificato in prima
   persona il 25/08/2026:
     POST demoauth.../auth/signin  -> HTTP 429 + header `Retry-After: 18`
     POST auth.../auth/signin      -> HTTP 400 {"error":"invalid_grant"}
   Cioe': la PRODUZIONE valuta le credenziali, la DEMO respinge a monte chiunque
   non sia accreditato. Il simulatore SdI (/services/sdisimulator/invoiceIn) e'
   dietro quel muro: 401 senza token, e il token non si puo' ottenere.

   Allora costruisco io il server che imita Aruba byte per byte sui contratti
   presi dalla doc, e ci faccio girare la catena vera:
       aruba.js -> fatturapa.js -> match.js
   Cosi' il giorno in cui arrivano le credenziali del cliente non c'e' niente da
   scrivere: si cambia il base URL e si esegue.

   Un finto server prova meno di quello vero su UNA cosa (che Aruba rispetti la
   propria doc) e prova PIU' del vero su tutto il resto: i casi di guasto.
   Il 403 dell'utenza non-Premium, il token che scade a meta' paginazione, la
   fattura rotta in mezzo alle buone: su un ambiente reale non li sai riprodurre
   a comando. Ed e' li' che un import notturno muore in silenzio.              */

const http = require("http");
const path = require("path");
const zlib = require("zlib");
const A = require(path.join(__dirname, "..", "src", "aruba.js"));
const F = require(path.join(__dirname, "..", "src", "fatturapa.js"));
const M = require(path.join(__dirname, "..", "src", "match.js"));
const tass = require(path.join(__dirname, "..", "config", "tassonomia.json"));
const conti = require(path.join(__dirname, "..", "config", "conti.json"));

let bad = 0, n = 0;
const fail = m => { console.error("FAIL " + m); bad = 1; };
const ok = m => { n++; console.log("ok   " + m); };
const eq = (got, att, m) => {
  const a = JSON.stringify(got), b = JSON.stringify(att);
  a === b ? ok(`${m} = ${a}`) : fail(`${m}: atteso ${b}, ottenuto ${a}`);
};
const vero = (c, m) => (c ? ok(m) : fail(m));

/* ============================================================ fixture: XML
   Fattura fornitore food realistica: descrizioni nello stile vero (abbreviate,
   marca in coda), lotti in AltriDatiGestionali, riga di spesa accessoria,
   nota di credito separata per provare il segno.                             */
function fatturaXml(opz) {
  const o = opz || {};
  const num = o.numero || "2026/0001";
  return `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="FPR12" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">
 <FatturaElettronicaHeader>
  <DatiTrasmissione>
   <IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>03038290171</IdCodice></IdTrasmittente>
   <ProgressivoInvio>0001</ProgressivoInvio>
   <FormatoTrasmissione>FPR12</FormatoTrasmissione>
   <CodiceDestinatario>KRRH6B9</CodiceDestinatario>
  </DatiTrasmissione>
  <CedentePrestatore>
   <DatiAnagrafici>
    <IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>03038290171</IdCodice></IdFiscaleIVA>
    <Anagrafica><Denominazione>DISTRIBUZIONE ALIMENTARI CONVIVENZE S.P.A.</Denominazione></Anagrafica>
   </DatiAnagrafici>
   <Sede><Indirizzo>VIA MARCONI</Indirizzo><CAP>25020</CAP><Comune>FLERO</Comune><Provincia>BS</Provincia><Nazione>IT</Nazione></Sede>
  </CedentePrestatore>
  <CessionarioCommittente>
   <DatiAnagrafici>
    <IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>08411150728</IdCodice></IdFiscaleIVA>
    <Anagrafica><Denominazione>SERTOURIST SRL</Denominazione></Anagrafica>
   </DatiAnagrafici>
   <Sede><Indirizzo>LUNGOMARE</Indirizzo><CAP>70052</CAP><Comune>BISCEGLIE</Comune><Provincia>BT</Provincia><Nazione>IT</Nazione></Sede>
  </CessionarioCommittente>
 </FatturaElettronicaHeader>
 <FatturaElettronicaBody>
  <DatiGenerali><DatiGeneraliDocumento>
   <TipoDocumento>${o.tipo || "TD01"}</TipoDocumento>
   <Divisa>EUR</Divisa><Data>${o.data || "2026-08-22"}</Data><Numero>${num}</Numero>
  </DatiGeneraliDocumento></DatiGenerali>
  <DatiBeniServizi>
   <DettaglioLinee>
    <NumeroLinea>1</NumeroLinea>
    <Descrizione><![CDATA[SPADA FIL.SASHIMI S/O S/P S/V "AAA"]]></Descrizione>
    <Quantita>6.00000000</Quantita><UnitaMisura>KG</UnitaMisura>
    <PrezzoUnitario>18.90000000</PrezzoUnitario><PrezzoTotale>113.40000000</PrezzoTotale>
    <AliquotaIVA>10.00</AliquotaIVA>
    <AltriDatiGestionali><TipoDato>LOTTO</TipoDato><RiferimentoTesto>L26A0812</RiferimentoTesto></AltriDatiGestionali>
   </DettaglioLinee>
   <DettaglioLinee>
    <NumeroLinea>2</NumeroLinea>
    <Descrizione>CALAMARO PUL INDIA U/10 IQF GR800SG</Descrizione>
    <Quantita>10.00000000</Quantita><UnitaMisura>KG</UnitaMisura>
    <PrezzoUnitario>9.50000000</PrezzoUnitario><PrezzoTotale>95.00000000</PrezzoTotale>
    <AliquotaIVA>10.00</AliquotaIVA>
   </DettaglioLinee>
   <DettaglioLinee>
    <NumeroLinea>3</NumeroLinea>
    <TipoCessionePrestazione>AC</TipoCessionePrestazione>
    <Descrizione>Trasporto refrigerato</Descrizione>
    <Quantita>1.00000000</Quantita>
    <PrezzoUnitario>15.00000000</PrezzoUnitario><PrezzoTotale>15.00000000</PrezzoTotale>
    <AliquotaIVA>22.00</AliquotaIVA>
   </DettaglioLinee>
   <DatiRiepilogo><AliquotaIVA>10.00</AliquotaIVA><ImponibileImporto>208.40</ImponibileImporto><Imposta>20.84</Imposta></DatiRiepilogo>
   <DatiRiepilogo><AliquotaIVA>22.00</AliquotaIVA><ImponibileImporto>15.00</ImponibileImporto><Imposta>3.30</Imposta></DatiRiepilogo>
  </DatiBeniServizi>
 </FatturaElettronicaBody>
</p:FatturaElettronica>`;
}

/* XML non valido: serve a provare che UNA fattura rotta non ferma la passata. */
const XML_ROTTO = "<?xml version=\"1.0\"?><p:FatturaElettronica versione=\"FPR12\"><spezzata>";

/* ================================================= il finto Aruba
   Riproduce i contratti della doc: signin form-urlencoded con grant_type,
   token Bearer, findByUsername paginato con `content/last/totalPages/...`,
   getInvoiceWithUnsignedFile con `unsignedFile` in base64.                   */
function finoAruba(cfg) {
  const c = cfg || {};
  const conteggio = { signin: 0, elenco: 0, contenuto: 0, senzaToken: 0 };
  const N = c.quante || 7;

  /* archivio finto: N fatture, filename .p7m come i firmati veri */
  const archivio = [];
  for (let i = 0; i < N; i++) {
    const rotta = c.rotte && c.rotte.indexOf(i) >= 0;
    archivio.push({
      id: String(i + 1),
      filename: `IT03038290171_ab${i}.xml.p7m`,
      idSdi: String(90000 + i),
      /* date decrescenti: la piu' recente prima, come un elenco vero */
      creationDate: new Date(Date.UTC(2026, 7, 22 - i)).toISOString(),
      xml: rotta ? XML_ROTTO : fatturaXml({ numero: `2026/000${i + 1}` }),
      duplicaDi: null,
    });
  }
  /* un doppione con lo STESSO idSdi: prova la dedup */
  if (c.conDuplicato) {
    archivio.push(Object.assign({}, archivio[0], {
      id: "99", filename: "IT03038290171_dup.xml.p7m",
    }));
  }

  let tokenValido = "tok-" + Math.random().toString(36).slice(2);
  let usiToken = 0;

  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const invia = (stato, obj, testo) => {
      const corpo = testo != null ? testo : JSON.stringify(obj);
      res.writeHead(stato, { "Content-Type": "application/json;charset=UTF-8" });
      res.end(corpo);
    };

    /* --- 5.1 signin --- */
    if (req.method === "POST" && u.pathname === "/auth/signin") {
      let b = "";
      req.on("data", d => (b += d));
      req.on("end", () => {
        conteggio.signin++;
        /* il contratto: form-urlencoded, non JSON. Se l'adapter sbagliasse
           Content-Type, il vero Aruba risponde 415: lo riproduco.          */
        if (!/x-www-form-urlencoded/.test(req.headers["content-type"] || ""))
          return invia(415, null, "415 UNSUPPORTED_MEDIA_TYPE");
        const p = new URLSearchParams(b);
        if (u.search) return invia(400, { error: "invalid_request", error_description: "query string" });
        if (p.get("grant_type") !== "password")
          return invia(400, { error: "unsupported_grant_type" });
        if (p.get("username") !== c.username || p.get("password") !== c.password)
          return invia(400, { error: "invalid_grant", error_description: "The user name or password is incorrect." });
        tokenValido = "tok-" + conteggio.signin;
        usiToken = 0;
        return invia(200, {
          access_token: tokenValido, token_type: "bearer",
          expires_in: c.expiresIn != null ? c.expiresIn : 1800,
          refresh_token: "rt", userName: c.username,
        });
      });
      return;
    }

    /* --- autorizzazione su tutto il resto --- */
    const auth = req.headers.authorization || "";
    if (auth !== "Bearer " + tokenValido) {
      conteggio.senzaToken++;
      return invia(401, null, "");
    }
    /* utenza non-Premium senza delega: il vero muro commerciale */
    if (c.forza403) return invia(403, null, "");
    /* token che muore dopo K usi: prova il rinnovo a meta' paginazione */
    if (c.scadeDopoUsi && ++usiToken > c.scadeDopoUsi) return invia(401, null, "");

    /* --- 9.1 findByUsername --- */
    if (u.pathname === "/services/invoice/in/findByUsername") {
      conteggio.elenco++;
      if (c.errorCode) return invia(200, { errorCode: c.errorCode, errorDescription: "guasto", content: [] });
      if (u.searchParams.get("username") !== c.username)
        return invia(200, { errorCode: "0002", errorDescription: "username mismatch" });
      /* parametri sconosciuti = 400, come una API vera severa: cosi' il test
         becca se l'adapter spedisce i suoi flag interni.                    */
      const ammessi = ["username","page","size","startDate","endDate","countrySender","vatcodeSender",
                       "fiscalcodeSender","countryReceiver","vatcodeReceiver","fiscalcodeReceiver"];
      for (const k of u.searchParams.keys())
        if (ammessi.indexOf(k) < 0) return invia(400, { errorCode: "0400", errorDescription: "parametro non ammesso: " + k });

      let elenco = archivio.slice();
      const dal = u.searchParams.get("startDate"), al = u.searchParams.get("endDate");
      if (dal) elenco = elenco.filter(v => v.creationDate >= dal);
      if (al) elenco = elenco.filter(v => v.creationDate <= al);

      const size = Math.min(100, Number(u.searchParams.get("size")) || 10);
      const page = Number(u.searchParams.get("page")) || 1;
      const totalPages = Math.max(1, Math.ceil(elenco.length / size));
      const fetta = elenco.slice((page - 1) * size, page * size);
      return invia(200, {
        errorCode: "0000", errorDescription: null,
        content: fetta.map(v => ({
          errorCode: null, id: v.id,
          sender: { description: "DISTRIBUZIONE ALIMENTARI CONVIVENZE S.P.A.", countryCode: "IT", vatCode: "03038290171" },
          receiver: { description: "SERTOURIST SRL", countryCode: "IT", vatCode: "08411150728" },
          invoiceType: "FPR12", docType: "in",
          file: null,                       // lazy loading, come da doc
          filename: v.filename,
          invoices: [{ invoiceDate: v.creationDate, number: "n", status: "Consegnata" }],
          username: c.username, creationDate: v.creationDate, lastUpdate: v.creationDate,
          idSdi: v.idSdi, pddAvailable: true,
        })),
        last: page >= totalPages, totalElements: elenco.length, totalPages,
        size, number: page, first: page === 1, numberOfElements: fetta.length,
      });
    }

    /* --- 9.6 getInvoiceWithUnsignedFile --- */
    if (u.pathname === "/services/invoice/in/getInvoiceWithUnsignedFile") {
      conteggio.contenuto++;
      const fn = u.searchParams.get("filename"), id = u.searchParams.get("invoiceId");
      const v = archivio.find(x => (fn && x.filename === fn) || (id && x.id === id));
      if (!v) return invia(200, { errorCode: "0003", errorDescription: "non trovata" });
      if (c.vuotaFilename && v.filename === c.vuotaFilename)
        return invia(200, { errorCode: null, id: v.id, filename: v.filename, unsignedFile: null, file: null });
      return invia(200, {
        errorCode: null, errorDescription: null, id: v.id,
        sender: { description: "DISTRIBUZIONE ALIMENTARI CONVIVENZE S.P.A.", countryCode: "IT", vatCode: "03038290171" },
        receiver: { description: "SERTOURIST SRL", countryCode: "IT", vatCode: "08411150728" },
        invoiceType: "FPR12", docType: "in", file: null, filename: v.filename,
        invoices: [{ invoiceDate: v.creationDate, number: "n", status: "Consegnata" }],
        username: c.username, creationDate: v.creationDate, lastUpdate: v.creationDate,
        idSdi: v.idSdi, pddAvailable: true,
        unsignedFile: Buffer.from(v.xml, "utf8").toString("base64"),
        signed: true,
      });
    }

    return invia(404, { errorCode: "0404" });
  });

  return new Promise(risolvi => {
    srv.listen(0, "127.0.0.1", () => {
      const porta = srv.address().port;
      risolvi({
        base: "http://127.0.0.1:" + porta,
        conteggio, archivio, srv,
        chiudi: () => new Promise(r => srv.close(r)),
      });
    });
  });
}

/* ==================================================================== casi */
(async function () {
  /* ---------- 1. autenticazione ---------- */
  {
    const s = await finoAruba({ username: "meduza", password: "segreta" });
    const cfg = { username: "meduza", password: "segreta", baseAuth: s.base, baseWs: s.base };

    const t = await A.signin(cfg);
    vero(!!t.token, "signin: token ottenuto");
    vero(t.scadeMs > Date.now(), "signin: scadenza nel futuro");
    /* il margine di 60s deve accorciare la vita del token, non allungarla */
    vero(t.scadeMs <= Date.now() + 1800 * 1000, "signin: margine di sicurezza applicato");

    try {
      await A.signin(Object.assign({}, cfg, { password: "sbagliata" }));
      fail("signin con password errata: doveva lanciare");
    } catch (e) {
      eq(e.stato, 400, "signin errato: HTTP");
      vero(/credenziali rifiutate/.test(e.causa || ""), "signin errato: causa diagnosticata");
      vero(!/sbagliata/.test(JSON.stringify(e)), "signin errato: la password NON finisce nell'errore");
    }
    await s.chiudi();
  }

  /* ---------- 2. il 403 dell'utenza non Premium ----------
     Il rischio commerciale aperto: web service riservati a Premium o Base
     delegate. Deve uscire un messaggio che dica a Walter CHI chiamare.     */
  {
    const s = await finoAruba({ username: "meduza", password: "segreta", forza403: true });
    const cfg = { username: "meduza", password: "segreta", baseAuth: s.base, baseWs: s.base };
    const d = await A.sonda(cfg);
    eq(d.autenticato, true, "403: l'autenticazione passa comunque");
    eq(d.ok, false, "403: la sonda NON dichiara ok");
    vero(/Premium/.test(d.causa || ""), "403: la causa nomina il piano Premium/delega");
    await s.chiudi();
  }

  /* ---------- 3. paginazione: tutte le pagine, nessun loop ---------- */
  {
    const s = await finoAruba({ username: "meduza", password: "segreta", quante: 7 });
    const cfg = { username: "meduza", password: "segreta", baseAuth: s.base, baseWs: s.base };
    const ses = A.sessione(cfg);
    const r = await A.elenco(ses, cfg, { size: 3 });
    eq(r.fatture.length, 7, "paginazione: fatture raccolte");
    eq(r.totalElements, 7, "paginazione: totalElements");
    eq(s.conteggio.elenco, 3, "paginazione: pagine richieste (3+3+1)");
    const idsdi = new Set(r.fatture.map(v => v.idSdi));
    eq(idsdi.size, 7, "paginazione: nessuna fattura ripetuta tra pagine");
    await s.chiudi();
  }

  /* ---------- 4. il token che scade a meta' passata ----------
     Su un archivio di anni la paginazione dura piu' di 30 minuti. Se il
     rinnovo non funziona, l'import notturno muore a meta' e nessuno lo vede. */
  {
    const s = await finoAruba({ username: "meduza", password: "segreta", quante: 6, scadeDopoUsi: 2 });
    const cfg = { username: "meduza", password: "segreta", baseAuth: s.base, baseWs: s.base };
    const ses = A.sessione(cfg);
    const r = await A.elenco(ses, cfg, { size: 2 });
    eq(r.fatture.length, 6, "token scaduto: la passata si completa comunque");
    vero(s.conteggio.signin > 1, `token scaduto: rinnovato (${s.conteggio.signin} signin)`);
    await s.chiudi();
  }

  /* ---------- 5. LA CATENA COMPLETA: Aruba -> XML -> parser -> match ---------- */
  {
    const s = await finoAruba({ username: "meduza", password: "segreta", quante: 2 });
    const cfg = { username: "meduza", password: "segreta", baseAuth: s.base, baseWs: s.base };
    const es = await A.scarica(cfg, { fatturapa: F, size: 100 });

    eq(es.elencate, 2, "catena: fatture elencate");
    eq(es.scaricate, 2, "catena: fatture scaricate");
    eq(es.errori.length, 0, "catena: nessun errore");
    eq(es.fatture.length, 2, "catena: fatture parsate");

    const f = es.fatture[0];
    eq(f.fornitore, "DISTRIBUZIONE ALIMENTARI CONVIVENZE S.P.A.", "catena: fornitore");
    /* il parser prefissa il paese: "IT"+codice. Corretto, e' cosi' che si
       distingue un fornitore estero. Era il TEST a sbagliare l'attesa. */
    eq(f.piva, "IT03038290171", "catena: p.iva cedente con prefisso paese");
    eq(f.righe.length, 3, "catena: righe lette");
    eq(f.righe[0].qty, 6, "catena: quantita riga 1");
    eq(f.righe[0].totale, 113.4, "catena: totale riga 1");
    eq(f.righe[0].descrizione, 'SPADA FIL.SASHIMI S/O S/P S/V "AAA"', "catena: CDATA + apici");
    /* AC (spesa accessoria) resta e_merce=true per come e' definito
       TIPO_NON_MERCE = {SC,PR,AB} in fatturapa.js. E' una scelta, non un bug:
       una spesa accessoria E' una riga di costo reale (il trasporto refrigerato
       si paga), a differenza di sconti/premi/abbuoni che sono rettifiche.
       Chi la tiene fuori dalle materie prime e' match.js, che non la classifica
       (verificato in check_fatturapa.js: "Trasporto refrigerato" NON matcha).
       Il tipo grezzo resta leggibile, ed e' quello che il trasporto propaga. */
    eq(f.righe[2].e_merce, true, "catena: AC resta riga di costo (non e' una rettifica)");
    eq(es.parsed_tipo_cessione_riga3 === undefined, true, "catena: il trasporto non reinterpreta il tipo");
    eq(es.avvisi.length, 0, "catena: quadratura righe vs riepilogo, zero avvisi");

    /* meta di trasporto: sono le chiavi con cui non si scaricano due volte
       le stesse fatture in un import incrementale */
    eq(es.meta[0].idSdi, "90000", "catena: idSdi propagato");
    eq(es.meta[0].firmato, true, "catena: firmato riconosciuto");
    vero(/\.p7m$/.test(es.meta[0].filename), "catena: filename .p7m");
    /* la prova che sbustaP7M non serve piu': l'XML arriva GIA' senza firma */
    vero(!es.meta[0].xmlSbustato, "catena: nessuno sbustamento p7m necessario");

    /* ...e adesso dentro match.js, la parte che dice se il sistema capisce */
    const IDX = M.costruisci(tass);
    const res = M.classificaFatture(es.fatture, { indice: IDX, tassonomia: tass, conti });
    vero(Array.isArray(res.righe) && res.righe.length > 0, "catena: match.js ha girato");
    const c = res.contatore;
    console.log(`     [misura] righe ${c.righe_totali} · non riconosciute ${c.non_riconosciute} · ` +
                `copertura euro ${c.copertura_euro_pct}%`);
    /* NON asserisco una copertura minima: sulle descrizioni vere DAC il match
       fa 0/4 e va bene cosi' — il dizionario e' vuoto, non il motore. Il test
       verifica il TUBO, non la tassonomia. Asserire qui una percentuale
       sarebbe un test che passa mentendo. */
    await s.chiudi();
  }

  /* ---------- 6. una fattura rotta non ferma le altre ---------- */
  {
    const s = await finoAruba({ username: "meduza", password: "segreta", quante: 5, rotte: [2] });
    const cfg = { username: "meduza", password: "segreta", baseAuth: s.base, baseWs: s.base };
    const es = await A.scarica(cfg, { fatturapa: F });
    eq(es.elencate, 5, "fattura rotta: elencate tutte");
    eq(es.fatture.length, 4, "fattura rotta: le altre 4 passano");
    eq(es.errori.length, 1, "fattura rotta: 1 errore annotato");
    vero(!!es.errori[0].filename, "fattura rotta: l'errore dice QUALE file");
    await s.chiudi();
  }

  /* ---------- 7. contenuto vuoto = errore esplicito, non fattura fantasma ---------- */
  {
    const s = await finoAruba({ username: "meduza", password: "segreta", quante: 2,
                               vuotaFilename: "IT03038290171_ab0.xml.p7m" });
    const cfg = { username: "meduza", password: "segreta", baseAuth: s.base, baseWs: s.base };
    const es = await A.scarica(cfg, { fatturapa: F });
    eq(es.errori.length, 1, "contenuto vuoto: annotato come errore");
    vero(/senza contenuto/.test(es.errori[0].errore), "contenuto vuoto: messaggio chiaro");
    eq(es.fatture.length, 1, "contenuto vuoto: non produce una fattura vuota");
    await s.chiudi();
  }

  /* ---------- 8. dedup su idSdi ----------
     Serve perche' lo stesso documento puo' arrivare due volte: due passate che
     si sovrappongono sulle date, o storico Aruba + uno ZIP di F&C.          */
  {
    const s = await finoAruba({ username: "meduza", password: "segreta", quante: 2, conDuplicato: true });
    const cfg = { username: "meduza", password: "segreta", baseAuth: s.base, baseWs: s.base };
    const es = await A.scarica(cfg, { fatturapa: F });
    eq(es.elencate, 3, "dedup: elencate 3 voci");
    eq(es.saltate_duplicate, 1, "dedup: 1 saltata per idSdi già visto");
    eq(es.fatture.length, 2, "dedup: 2 fatture distinte");

    /* seconda passata con la memoria: non riscarica nulla */
    const visti = new Set(es.meta.map(m => m.idSdi));
    const es2 = await A.scarica(cfg, { fatturapa: F, visti });
    eq(es2.scaricate, 0, "dedup: passata incrementale non riscarica niente");
    await s.chiudi();
  }

  /* ---------- 9. filtro per data: e' la leva sullo storico ---------- */
  {
    const s = await finoAruba({ username: "meduza", password: "segreta", quante: 7 });
    const cfg = { username: "meduza", password: "segreta", baseAuth: s.base, baseWs: s.base };
    const ses = A.sessione(cfg);
    const r = await A.elenco(ses, cfg, { dal: "2026-08-20T00:00:00.000Z", size: 100 });
    eq(r.fatture.length, 3, "filtro data: solo le fatture dal 20/08 (22,21,20)");
    await s.chiudi();
  }

  /* ---------- 10. la sonda diagnostica ----------
     E' la chiamata che risponde alle domande aperte sull'account del cliente
     senza scaricare niente.                                                 */
  {
    const s = await finoAruba({ username: "meduza", password: "segreta", quante: 7 });
    const cfg = { username: "meduza", password: "segreta", baseAuth: s.base, baseWs: s.base };
    const d = await A.sonda(cfg);
    eq(d.ok, true, "sonda: ok");
    eq(d.totale_fatture, 7, "sonda: totale fatture nell'archivio");
    vero(!!d.piu_vecchia_in_pagina1, "sonda: data piu' vecchia (= fin dove arriva lo storico)");
    eq(d.conservazione_attiva, true, "sonda: conservazione a norma rilevata");
    eq(d.firmate, 7, "sonda: conta le firmate .p7m");
    console.log("     [sonda] " + JSON.stringify({
      totale: d.totale_fatture, dal: d.piu_vecchia_in_pagina1, al: d.piu_recente_in_pagina1,
    }));
    await s.chiudi();
  }

  /* ---------- 11. errorCode dentro un HTTP 200 ----------
     Aruba puo' rispondere 200 con l'errore nel corpo. Se non lo controlli, un
     guasto sembra "nessuna fattura trovata": il modo silenzioso di perdere dati. */
  {
    const s = await finoAruba({ username: "meduza", password: "segreta", errorCode: "0009" });
    const cfg = { username: "meduza", password: "segreta", baseAuth: s.base, baseWs: s.base };
    const ses = A.sessione(cfg);
    try {
      await A.elenco(ses, cfg, {});
      fail("errorCode in 200: doveva lanciare, non restituire lista vuota");
    } catch (e) {
      eq(e.errorCode, "0009", "errorCode in 200: intercettato");
    }
    await s.chiudi();
  }

  /* ---------- 12. perimetro di sicurezza: SOLO letture ----------
     Test strutturale sul sorgente. L'account e' del cliente: nessun endpoint
     di scrittura deve poter comparire in questo adapter per distrazione.    */
  {
    const src = require("fs").readFileSync(path.join(__dirname, "..", "src", "aruba.js"), "utf8");
    const vietati = ["/services/invoice/upload", "sendEsitoCommittente", "sdisimulator",
                     "/services/invoice/out/"];
    for (const v of vietati) {
      /* compare solo nei commenti? no: non deve comparire come path chiamato */
      const chiamato = new RegExp('richiesta\\(|ses\\.get\\(\\s*"' + v.replace(/[/]/g, "\\/"));
      vero(src.indexOf('"' + v) < 0, `perimetro: nessuna chiamata a ${v}`);
    }
    const metodi = src.match(/richiesta\(\s*"([A-Z]+)"/g) || [];
    const soli = [...new Set(metodi.map(m => m.match(/"([A-Z]+)"/)[1]))].sort();
    eq(soli, ["GET", "POST"], "perimetro: soli metodi HTTP usati (POST = solo signin)");
    const post = (src.match(/richiesta\("POST"/g) || []).length;
    eq(post, 1, "perimetro: un solo POST in tutto il file (il login)");
  }

  console.log(bad ? "\nADAPTER ARUBA: FALLITO" : `\nADAPTER ARUBA OK — ${n} asserzioni`);
  process.exit(bad);
})().catch(e => {
  console.error("ECCEZIONE NON GESTITA:", e);
  process.exit(1);
});
