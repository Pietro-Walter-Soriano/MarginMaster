#!/usr/bin/env node
/* MEDUZA · INGESTIONE REALE — un comando, dalle credenziali al cruscotto.
 *
 *   node scripts/ingest.js --giorni=45          # scarica, classifica, ricostruisce
 *   node scripts/ingest.js --giorni=45 --secco  # scarica e classifica, non ricostruisce
 *
 * Credenziali: env `ARUBA_USER` / `ARUBA_PASS`, oppure `data/aruba/credenziali.json`
 * (chmod 600). Mai in argv: finirebbero nella cronologia della shell e in `ps`.
 *
 * Tre rotte, provate in ordine. Non decido io quale funziona: lo decide la
 * risposta del server, e lo dico a schermo.
 *   A) API Aruba documentata  — src/aruba.js. Sull'utenza Meduza risponde
 *      `errorCode 0093`: servizio Web Service non attivo. Nessuna credenziale
 *      lo sblocca (serve acquisto/delega, vedi STATE.md).
 *   C) backend VERO del pannello — src/aruba_panel.js. Path, parametri e header
 *      LETTI dal bundle Sencha dell'SPA, non indovinati. E' quella che funziona.
 *   B) /services/invoice/in/* — ipotesi precedente, SMENTITA: quei path non
 *      esistono in questa installazione. Tenuta per ultima come rete, perche'
 *      altre utenze/installazioni potrebbero esporli.
 *
 * REGOLE NON NEGOZIABILI (D-019):
 *  - sola lettura: nessun invio, nessuna accettazione, nessuna cancellazione;
 *  - finestra sulla data di RICEZIONE, mai data documento, minimo 30 giorni;
 *  - zero fallimenti silenziosi: "0 fatture" non e' un successo, e' un errore;
 *  - dedup su idSdi, che e' l'unico identificativo stabile fra canali diversi;
 *  - incrementale: `data/reale/visti.json` evita di riscaricare lo storico.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const DIR = path.join(ROOT, "data", "aruba");
const OUT = path.join(ROOT, "data", "reale");
const LOG = path.join(DIR, "ingest.log");

const FPA = require(path.join(ROOT, "src", "fatturapa.js"));
const M = require(path.join(ROOT, "src", "match.js"));
const ARUBA = require(path.join(ROOT, "src", "aruba.js"));
const PANNELLO = require(path.join(ROOT, "src", "aruba_panel.js"));

const IDP = "https://loginfatturazione.aruba.it";
const REALM = "einv-core-it";
const CLIENT_ID = "einvoicing-fe-ita-client";
const PANEL = "https://fatturazioneelettronica.aruba.it";
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

const ora = () => new Date().toISOString();
function log(m) {
  const r = "[" + ora() + "] " + m;
  console.log(r);
  try { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(LOG, r + "\n"); } catch (_) {}
}
const dorme = ms => new Promise(r => setTimeout(r, ms));
/** Per i log: mai la password, mai un token intero. */
const segreto = s => !s ? "(vuoto)" : String(s).slice(0, 6) + "…" + String(s).slice(-4) + " (" + String(s).length + " char)";

/* ------------------------------------------------------------ credenziali */
function credenziali() {
  let u = process.env.ARUBA_USER, p = process.env.ARUBA_PASS;
  if (!u || !p) {
    const f = path.join(DIR, "credenziali.json");
    if (fs.existsSync(f)) {
      const j = JSON.parse(fs.readFileSync(f, "utf8"));
      u = u || j.username; p = p || j.password;
    }
  }
  if (!u || !p) {
    console.error(`✗ credenziali assenti.

  Passale in uno dei due modi, MAI come argomento del comando:

    export ARUBA_USER='utente'
    read -s -p 'password: ' ARUBA_PASS && export ARUBA_PASS

  oppure crea data/aruba/credenziali.json (poi: chmod 600)
    { "username": "...", "password": "..." }
`);
    process.exit(64);
  }
  return { u, p };
}

/* --------------------------------------------------------------- HTTP base */
function richiesta(metodo, urlStr, { headers = {}, body = null, timeout = 45000 } = {}) {
  const { URL } = require("url");
  const u = new URL(urlStr);
  const mod = u.protocol === "http:" ? require("http") : require("https");
  return new Promise((risolvi, rifiuta) => {
    const req = mod.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port,
      path: u.pathname + u.search, method: metodo,
      headers: Object.assign({ "User-Agent": UA, Accept: "application/json, text/plain, */*" }, headers),
    }, res => {
      const pezzi = [];
      res.on("data", c => pezzi.push(c));
      res.on("end", () => risolvi({ stato: res.statusCode, headers: res.headers, corpo: Buffer.concat(pezzi) }));
    });
    req.on("error", rifiuta);
    req.setTimeout(timeout, () => { req.destroy(new Error("timeout dopo " + timeout + " ms")); });
    if (body) req.write(body);
    req.end();
  });
}

/* ============================================================== ROTTA A */
/* L'API documentata. Se il cliente ha il servizio API attivo, e' la via pulita:
 * paginazione dichiarata, getInvoiceWithUnsignedFile, niente scraping. */
async function rottaA(cred, giorni) {
  const cfg = { ambiente: "produzione", username: cred.u, password: cred.p };
  const dal = new Date(Date.now() - giorni * 86400000).toISOString().slice(0, 10);
  const al = new Date().toISOString().slice(0, 10);
  const ses = ARUBA.sessione(cfg);
  await ses.token();                                     // se il signin fallisce, lancia qui
  log("ROTTA A · signin OK sull'API documentata");
  const esito = await ARUBA.scarica(cfg, { sessione: ses, dal, al, fatturapa: FPA, visti: caricaVisti() });
  return { rotta: "A (API documentata)", esito, finestra: { dal, al } };
}

/* ============================================================== ROTTA C */
/* Il backend VERO del pannello, quello che gira quando Walter clicca "Fatture
 * ricevute". Non e' indovinato: e' stato letto dal bundle Sencha dell'SPA
 * (/app.js, 11,3 MB). Vedi src/aruba_panel.js per la mappa completa.
 *
 * Differenza sostanziale dalla rotta B: la finestra sulla data di RICEZIONE
 * non si passa al server (`DataRicezioneDa` risponde 400) — si filtra in
 * memoria sul campo `DataRicezione` che ogni record porta. Il requisito di
 * D-019 e' rispettato: il filtro resta sulla ricezione, non sulla data
 * documento. Cambia solo DOVE viene applicato, e questo va detto perche' e'
 * l'unico punto in cui la rotta C e' piu' debole di un filtro server-side:
 * si paginano piu' record del necessario. */
async function rottaC(cred, giorni) {
  const ses = await PANNELLO.apriSessione(cred.u, cred.p, log);
  const al = new Date();
  const dal = new Date(Date.now() - giorni * 86400000);
  const dalS = dal.toISOString().slice(0, 10), alS = al.toISOString().slice(0, 10);
  log("finestra su data di RICEZIONE: " + dalS + " → " + alS + " (" + giorni + " giorni)");

  const lista = await PANNELLO.elencoRicevute(ses, dal, al, log);
  log("in finestra: " + lista.length + " fatture ricevute");

  const visti = caricaVisti();
  const esito = { elencate: lista.length, scaricate: 0, saltate_duplicate: 0,
    errori: [], fatture: [], avvisi: [], meta: [] };

  for (const rec of lista) {
    const idSdi = rec.IdSdi != null ? String(rec.IdSdi) : null;
    if (idSdi && visti.has(idSdi)) { esito.saltate_duplicate++; continue; }
    try {
      const buf = await PANNELLO.scaricaXml(ses, rec);
      /* `sbustaP7M` sta dentro fatturapa.ingerisci: il pannello serve l'XML
         nudo su questo endpoint, ma se un giorno servisse firmato non si
         rompe. */
      const ing = FPA.ingerisci(buf.toString("utf8"));
      if (!ing.fatture.length) throw new Error("XML illeggibile: nessuna fattura estratta");
      esito.fatture.push.apply(esito.fatture, ing.fatture);
      esito.avvisi.push.apply(esito.avvisi, ing.avvisi);
      esito.meta.push({ idSdi, filename: rec.SdiFileName || null,
        mittente: rec.Mittente || null, data_ricezione: rec._dataRicezione,
        totale_documento: rec.TotaleDocumento != null ? rec.TotaleDocumento : null,
        /* `NettoAPagare` e' la colonna che Walter LEGGE in griglia, ed e' l'unico
           numero confrontabile con quello che il fornitore incassa: al netto di
           ritenuta d'acconto e arrotondamenti di rata. `TotaleDocumento` e' il
           lordo (INGALDO: 964,29 lordo, 812,29 netto). Servono entrambi, ma il
           confronto si fa su questo. */
        netto_a_pagare: rec.NettoAPagare != null ? rec.NettoAPagare : null,
        tipo: rec.Tipo || null });
      esito.scaricate++;
      if (idSdi) visti.add(idSdi);
    } catch (e) {
      esito.errori.push({ filename: rec.SdiFileName || null, id: rec.Id, errore: e.message });
    }
    await dorme(250);            // cortesia verso il backend del cliente
  }
  salvaVisti(visti);

  /* Il controllo che rende verificabile il risultato senza aprire il pannello:
     il `TotaleDocumento` che il pannello dichiara (IVA INCLUSA) contro la somma
     delle righe che ho letto dagli XML (IMPONIBILE). Non devono coincidere: il
     rapporto deve stare tra 1,00 e 1,30, perche' l'IVA di un ristorante e' un
     misto di 10% e 22%. Fuori da quella banda non e' un dettaglio contabile, e'
     un difetto di lettura mio (righe perse, sconti ignorati, segni sbagliati) e
     va visto ADESSO, non scoprirlo a valle su un cruscotto che sembra giusto. */
  /* Secondo controllo, piu' severo del rapporto lordo/imponibile: il NETTO che
     il pannello dichiara contro il netto che ho letto negli XML. Qui non c'e'
     banda di tolleranza da giustificare con l'IVA mista — devono coincidere al
     centesimo, documento per documento. Se un solo netto non torna, e' un
     difetto di lettura mio e va visto adesso. */
  const nettoKo = [];
  for (let i = 0; i < esito.meta.length; i++) {
    const m = esito.meta[i], f = esito.fatture[i];
    if (!m || !f || m.netto_a_pagare == null || f.netto_a_pagare == null) continue;
    if (Math.abs(f.netto_a_pagare - m.netto_a_pagare) > 0.01) {
      nettoKo.push({ fornitore: f.fornitore, numero: f.numero, data: f.data,
        xml: f.netto_a_pagare, pannello: m.netto_a_pagare });
    }
  }
  esito.controllo_netto = { confrontati: esito.meta.filter(m => m && m.netto_a_pagare != null).length,
    scostamenti: nettoKo.length, dettaglio: nettoKo.slice(0, 20) };
  log("CONTROLLO NETTO — " + esito.controllo_netto.confrontati + " confronti XML vs pannello · scostamenti " + nettoKo.length);
  if (nettoKo.length) {
    esito.avvisi.push({ tipo: "controllo_netto", messaggio: nettoKo.length +
      " fatture con netto a pagare diverso da quello dichiarato dal pannello" });
    log("⚠️  netto non coincidente su " + nettoKo.length + " fatture: NON usare questi importi finche' non e' spiegato");
  }

  const lordoPannello = esito.meta.reduce((s, m) => s + (Number(m.totale_documento) || 0), 0);
  const nettoRighe = esito.fatture.reduce((s, f) =>
    s + (f.righe || []).reduce((x, r) => x + (Number(r.totale) || 0), 0), 0);
  const rapporto = nettoRighe ? lordoPannello / nettoRighe : null;
  esito.controllo_totali = {
    pannello_lordo: +lordoPannello.toFixed(2),
    righe_xml_imponibile: +nettoRighe.toFixed(2),
    rapporto: rapporto != null ? +rapporto.toFixed(4) : null,
    atteso: "1,00-1,30 (IVA 10% e 22% miste)",
  };
  log("CONTROLLO — pannello " + lordoPannello.toFixed(2) + " € lordi vs righe XML " +
      nettoRighe.toFixed(2) + " € imponibili · rapporto " +
      (rapporto != null ? rapporto.toFixed(3) : "n/d"));
  if (rapporto != null && (rapporto < 1 || rapporto > 1.3)) {
    esito.avvisi.push({ tipo: "controllo_totali", messaggio:
      "rapporto lordo/imponibile " + rapporto.toFixed(3) + " fuori dalla banda 1,00-1,30: " +
      "sospetto di righe perse o segni sbagliati nella lettura degli XML" });
    log("⚠️  rapporto fuori banda: NON considerare affidabile la spesa totale finche' non e' spiegato");
  }

  return { rotta: "C (backend del pannello, letto dall'SPA)", esito, finestra: { dal: dalS, al: alS } };
}

/* ============================================================== ROTTA B */
/* Il backend del pannello web. Direct grant OIDC, poi /services/invoice/in/*.
 * I nomi dei parametri sono ignoti: si provano le forme e si registra quella
 * che risponde 200. Non si inventa un formato e non si finge di sapere. */
async function loginPannello(cred) {
  const body = new URLSearchParams({
    grant_type: "password", client_id: CLIENT_ID, scope: "openid",
    username: cred.u, password: cred.p,
  }).toString();
  const r = await richiesta("POST", IDP + "/fatt/realms/" + REALM + "/protocol/openid-connect/token",
    { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const testo = r.corpo.toString("utf8");
  let j = null; try { j = JSON.parse(testo); } catch (_) {}
  if (r.stato === 200 && j && j.access_token) {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(path.join(DIR, "token.json"), JSON.stringify({
      access_token: j.access_token, refresh_token: j.refresh_token || null,
      scade: Date.now() + (j.expires_in || 300) * 1000, ottenuto: ora(),
    }, null, 2), { mode: 0o600 });
    log("ROTTA B · LOGIN OK — token " + segreto(j.access_token) + " · scade in " + (j.expires_in || "?") + " s");
    return j.access_token;
  }
  const e = (j && j.error) || "?";
  let verdetto;
  if (e === "invalid_grant") verdetto = "credenziali errate, OPPURE password ancora da cambiare al primo accesso: fallo a mano dal pannello e riprova";
  else if (e === "unauthorized_client") verdetto = "🛑 direct grant NEGATO ⇒ rotta 1 morta: si passa alla rotta 2 (login con browser una volta + token intercettato)";
  else if (/account is not fully set up/i.test(testo)) verdetto = "🛑 manca il primo accesso umano: cambio password + numero di cellulare dal pannello";
  else verdetto = "risposta inattesa dall'IdP";
  const err = new Error("login pannello fallito (HTTP " + r.stato + " · " + e + ") ⇒ " + verdetto);
  err.fatale = /unauthorized_client|not fully set up/i.test(e + testo);
  throw err;
}

async function getPanel(rel, token) {
  const r = await richiesta("GET", PANEL + rel, { headers: { Authorization: "Bearer " + token } });
  const testo = r.corpo.toString("utf8");
  let j = null; try { j = JSON.parse(testo); } catch (_) {}
  return { stato: r.stato, json: j, testo };
}

/** La lista: si prova ogni forma di parametri finche' una risponde 200. */
async function listaPannello(token, dal, al) {
  const forme = [
    p => `/services/invoice/in/list?startDate=${dal}&endDate=${al}&page=${p}&size=100`,
    p => `/services/invoice/in/list?dateFrom=${dal}&dateTo=${al}&page=${p - 1}&size=100`,
    p => `/services/invoice/in/search?receptionDateFrom=${dal}&receptionDateTo=${al}&page=${p - 1}&size=100`,
    p => `/services/invoice/in/list?fromDate=${dal}&toDate=${al}&page=${p}&size=100`,
  ];
  for (const f of forme) {
    const r = await getPanel(f(1), token);
    if (r.stato !== 200 || !r.json) { await dorme(400); continue; }
    log("forma di parametri accettata: " + f(1).replace(/&size.*/, ""));
    const voci = [];
    let pagina = 1, totPag = null;
    for (;;) {
      const rr = pagina === 1 ? r : await getPanel(f(pagina), token);
      if (rr.stato !== 200 || !rr.json) break;
      const c = Array.isArray(rr.json) ? rr.json
        : rr.json.content || rr.json.result || rr.json.invoices || [];
      if (totPag === null) totPag = rr.json.totalPages != null ? rr.json.totalPages : 1;
      voci.push.apply(voci, c);
      if (rr.json.last === true || !c.length || pagina >= totPag) break;
      pagina++;
      await dorme(300);
    }
    return { voci, forma: f(1) };
  }
  return null;
}

async function rottaB(cred, giorni) {
  const token = await loginPannello(cred);
  const dal = new Date(Date.now() - giorni * 86400000).toISOString().slice(0, 10);
  const al = new Date().toISOString().slice(0, 10);
  log("finestra su data di RICEZIONE: " + dal + " → " + al + " (" + giorni + " giorni)");

  const lista = await listaPannello(token, dal, al);
  if (!lista)
    throw new Error("nessuna forma di parametri accettata su /services/invoice/in/*.\n" +
      "  ⇒ NON invento il formato: serve la rotta 2 (browser una volta) per leggere la chiamata vera dell'SPA.");

  const visti = caricaVisti();
  const esito = { elencate: lista.voci.length, scaricate: 0, saltate_duplicate: 0,
    errori: [], fatture: [], avvisi: [], meta: [] };

  for (const v of lista.voci) {
    const idSdi = v.idSdi || v.sdiId || null;
    if (idSdi && visti.has(idSdi)) { esito.saltate_duplicate++; continue; }
    const p = v.filename ? "filename=" + encodeURIComponent(v.filename)
      : "invoiceId=" + encodeURIComponent(v.id != null ? v.id : v.invoiceId);
    try {
      const r = await getPanel("/services/invoice/in/getInvoiceWithUnsignedFile?" + p, token);
      if (r.stato !== 200 || !r.json) throw new Error("HTTP " + r.stato + " sul contenuto");
      const b64 = r.json.unsignedFile || r.json.file;
      if (!b64) throw new Error("risposta senza unsignedFile e senza file");
      const xml = Buffer.from(b64, "base64").toString("utf8");
      const ing = FPA.ingerisci(xml);
      // Il parser e' tollerante per scelta: qui il trasporto deve essere severo,
      // altrimenti "scaricate 120" con cruscotto vuoto e zero errori in log.
      if (!ing.fatture.length) throw new Error("XML illeggibile: nessuna fattura estratta");
      esito.fatture.push.apply(esito.fatture, ing.fatture);
      esito.avvisi.push.apply(esito.avvisi, ing.avvisi);
      esito.meta.push({ idSdi, filename: r.json.filename || v.filename || null,
        firmato: r.json.signed === true, tipo: r.json.invoiceType || null });
      esito.scaricate++;
      if (idSdi) visti.add(idSdi);
    } catch (e) {
      esito.errori.push({ filename: v.filename || null, id: v.id || null, errore: e.message });
    }
    await dorme(250);            // cortesia verso il backend del cliente
  }
  salvaVisti(visti);
  return { rotta: "B (backend del pannello)", esito, finestra: { dal, al } };
}

/* ------------------------------------------------------- stato incrementale */
function caricaVisti() {
  try { return new Set(JSON.parse(fs.readFileSync(path.join(OUT, "visti.json"), "utf8")).idSdi || []); }
  catch (_) { return new Set(); }
}
function salvaVisti(s) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "visti.json"),
    JSON.stringify({ aggiornato: ora(), idSdi: [...s] }, null, 2), { mode: 0o600 });
}

/* ================================================================= main */
(async function () {
  const argv = process.argv.slice(2);
  const gArg = (argv.find(a => a.startsWith("--giorni=")) || "").split("=")[1];
  const giorni = Math.max(30, parseInt(gArg || "45", 10));   // D-019: mai sotto 30
  const secco = argv.includes("--secco");
  const cred = credenziali();

  log("INGESTIONE — utente " + cred.u + " · finestra " + giorni + " giorni · sola lettura");

  let ris = null;
  const fallimenti = [];
  for (const [nome, fn] of [["A", rottaA], ["C", rottaC], ["B", rottaB]]) {
    try {
      ris = await fn(cred, giorni);
      break;
    } catch (e) {
      fallimenti.push("rotta " + nome + ": " + e.message);
      log("rotta " + nome + " non praticabile — " + e.message);
      if (e.fatale) break;
    }
  }

  if (!ris) {
    console.error("\n✗ INGESTIONE FALLITA — nessuna rotta automatica ha funzionato.\n");
    fallimenti.forEach(f => console.error("  · " + f));
    console.error(`
  Cosa NON faccio: inventare un formato, o scrivere "0 fatture" come se fosse un esito.

  Prossimo passo, in ordine:
   2) rotta ibrida: login dal browser una volta, token intercettato, poi JSON.
   3) scraping del pannello (scripts/aruba_probe.js).
   4) export ZIP manuale dal pannello (5 minuti al mese) + node scripts/ingest_zip.js.
`);
    process.exit(1);
  }

  const e = ris.esito;
  log("ROTTA " + ris.rotta + " — elencate " + e.elencate + " · scaricate " + e.scaricate +
      " · duplicate saltate " + e.saltate_duplicate + " · errori " + e.errori.length);

  /* "zero fatture" NON e' un successo: o la finestra e' vuota davvero (e va detto
     come tale, confrontandolo col pannello), o qualcosa e' rotto a monte. */
  if (!e.fatture.length) {
    console.error("\n⚠️  ZERO FATTURE estratte nella finestra " + ris.finestra.dal + " → " + ris.finestra.al + ".");
    console.error("   Non lo tratto come successo. Verifica nel pannello quante fatture ricevute risultano");
    console.error("   in quel periodo: se sono >0, il difetto e' qui e va corretto prima di mostrare numeri.");
    if (e.errori.length) e.errori.slice(0, 10).forEach(x => console.error("   · " + (x.filename || x.id) + ": " + x.errore));
    process.exit(2);
  }

  /* -------------------------------------------------- classificazione L1+L2 */
  const tass = require(path.join(ROOT, "config", "tassonomia.json"));
  const conti = require(path.join(ROOT, "config", "conti.json"));
  const ctx = { indice: M.costruisci(tass), tassonomia: tass, conti };

  // `perMatch` -> forma attesa da classificaFatture
  const perSeed = e.fatture.map(f => ({
    data: f.data, numero: f.numero, fornitore: f.fornitore, piva: f.piva,
    e_nota_credito: f.e_nota_credito, e_acquisto: f.e_acquisto,
    /* Il netto viaggia con la fattura: e' il totale da mostrare a Walter e da
       usare per lo scadenzario. Non sostituisce la somma delle righe, che resta
       la base imponibile su cui si fanno food cost e categorie (D-014). */
    netto_a_pagare: f.netto_a_pagare, netto_da_totale: f.netto_da_totale,
    importo_totale: f.importo_totale,
    scadenza: (f.dati_pagamento && f.dati_pagamento.length && f.dati_pagamento[0].scadenza) || null,
    righe: (f.righe || []).map(r => ({
      descrizione: r.descrizione, unita: r.unita, qty: r.qty, totale: r.totale,
      prezzo_unitario: r.prezzo_unitario, codice_articolo: r.codice_articolo, e_merce: r.e_merce,
    })),
  }));
  const cls = M.classificaFatture(perSeed, ctx);

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "fatture.json"), JSON.stringify({
    quando: ora(), rotta: ris.rotta, finestra: ris.finestra,
    conteggi: { elencate: e.elencate, scaricate: e.scaricate,
      duplicate: e.saltate_duplicate, errori: e.errori.length,
      fatture: e.fatture.length, righe: cls.righe.length },
    errori: e.errori, avvisi: e.avvisi, meta: e.meta, fatture: perSeed,
  }, null, 2), { mode: 0o600 });

  const coda = cls.coda.lista ? cls.coda.lista() : [];
  fs.writeFileSync(path.join(OUT, "classificate.json"), JSON.stringify({
    quando: ora(), contatore: cls.contatore,
    coda: coda.map(v => ({ descrizione: v.descrizione, n: v.n, euro: v.euro,
      motivo: v.motivo, prima: v.prima, ultima: v.ultima,
      fornitori: v.fornitori ? [...v.fornitori] : [] })),
    righe: cls.righe.map(r => ({
      data: r.riga.data, fornitore: r.riga.fornitore_nome, descrizione: r.riga.descrizione,
      unita: r.riga.unita, qty: r.riga.qty, totale: r.riga.totale,
      ok: r.ok, conto: r.conto, conto_fonte: r.conto_fonte,
      categoria: r.categoria, sottocategoria: r.sottocategoria,
      codice: r.L2 && r.L2.ok ? r.L2.codice : null,
      nome: r.L2 && r.L2.ok ? r.L2.nome : null,
      metodo: r.L2 && r.L2.ok ? r.L2.metodo : null,
      score: r.L2 && r.L2.ok ? r.L2.score : null,
      motivo: r.ok ? null : (r.L2.ok ? r.L1.motivo : r.L2.motivo),
      avvisi: (r.L2 && r.L2.avvisi) || [],
    })),
  }, null, 2), { mode: 0o600 });

  const c = cls.contatore;
  /* Due coperture, non una: la contabile dice quanti euro finiscono nel conto giusto
     (per una bolletta basta il fornitore), quella sulle referenze dice quanti euro di
     MERCE hanno un prodotto identificato. La coda di lavoro umano e' la seconda. */
  log("CLASSIFICAZIONE — righe " + c.righe_totali + " · contabile " + c.copertura_contabile_pct +
      "% · referenze sulla merce " + c.copertura_referenze_pct + "% · in coda " +
      c.righe_merce_in_coda + " righe di merce (" + c.euro_merce_in_coda + " €)");
  if (e.avvisi.length) log("avvisi FatturaPA: " + e.avvisi.length + " (dettaglio in data/reale/fatture.json)");

  console.log(`
✓ data/reale/fatture.json      ${e.fatture.length} fatture, ${cls.righe.length} righe
✓ data/reale/classificate.json contabile ${c.copertura_contabile_pct}% · referenze ${c.copertura_referenze_pct}% · coda ${c.righe_merce_in_coda} righe di merce
✓ data/reale/visti.json        ${caricaVisti().size} idSdi noti (le prossime passate sono incrementali)`);

  if (secco) { console.log("\n(--secco: non ricostruisco il cruscotto)"); return; }

  /* ------------------------------------------------ ricostruzione cruscotto */
  console.log("");
  const { spawnSync } = require("child_process");
  const r = spawnSync(process.execPath, [path.join(__dirname, "build_reale.js")],
    { stdio: "inherit", cwd: ROOT });
  process.exitCode = r.status === 0 ? 0 : (r.status || 1);
})().catch(e => { log("ERRORE FATALE: " + e.message); console.error(e.stack); process.exit(1); });
