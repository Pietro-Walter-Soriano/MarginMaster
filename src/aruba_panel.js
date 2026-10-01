/* src/aruba_panel.js — ROTTA C: il backend vero del pannello Aruba.
 * =============================================================================
 * Perche' esiste, dato che c'erano gia' A e B.
 *   A = API WS documentata (`src/aruba.js`). Risponde `errorCode 0093`
 *       sull'utenza di Meduza: il servizio Web Service non e' attivo. Nessuna
 *       credenziale lo sblocca, serve un acquisto/una delega (vedi STATE.md).
 *   B = direct grant OIDC + `/services/invoice/in/*`. Il token si ottiene, ma
 *       NESSUNA forma di parametri e' accettata: quei path non esistono in
 *       questa installazione. Erano un'ipotesi, e l'ipotesi era sbagliata.
 *   C = questa. Non e' indovinata: e' LETTA dal bundle dell'SPA
 *       (`/app.js`, 11,3 MB, Sencha ExtJS) scaricato e analizzato. I path, i
 *       nomi dei parametri e gli header sono quelli che usa il pannello quando
 *       Walter clicca "Fatture ricevute". Zero formati inventati (D-023).
 *
 * Come si autentica, esattamente come il browser:
 *   1. `POST /api/frontend/login  {username,password}` → cookie `SID` +
 *      `access_token` (bearer, **599 s**).
 *   2. Header `aru-sub: <username>` su ogni chiamata successiva (nel bundle:
 *      `sessionInfo.jsNuovaLogin` vero ⇒ `aru-sub`, non piu' `auth-token`).
 *   3. Il cookie SID basta; il token scade in 10 minuti, quindi al primo 401
 *      si rifa' il login da solo (`riautentica`). Su ~200 fatture da scaricare
 *      la scadenza durante il lavoro non e' un caso raro: e' la norma.
 *
 * Endpoint usati — TUTTI di sola lettura:
 *   `POST /services/FatturaRicevutaFrontEnd/advancedSearch`        elenco
 *   `POST /services/FatturaRicevutaFrontEnd/ExtractXmlInvoiceReceived`  XML
 * Sono POST perche' il pannello passa i filtri nel body, non perche' scrivano
 * qualcosa. Qui dentro non esiste una sola chiamata che accetti, rifiuti,
 * paghi, cancelli o carichi: se un giorno servisse, va discussa prima.
 *
 * ⚠️ Il filtro `AnnoFiscale` e' OBBLIGATORIO: senza, l'endpoint risponde 400.
 * `DataRicezioneDa`/`DataRicezioneA` sono invece rifiutati (400) nella forma
 * stringa: la finestra si applica quindi in memoria sul campo `DataRicezione`
 * che ogni record porta con se'. La lista arriva gia' ordinata per ricezione
 * DESC, quindi si pagina finche' si esce dalla finestra e poi si smette.
 */
'use strict';
const https = require('https');
const HOST = 'fatturazioneelettronica.aruba.it';

/* ------------------------------------------------------------------ cookie jar
   Minimo indispensabile: il pannello usa `cookiesession1` (WAF) e `SID`. Senza
   jar, la seconda chiamata perde la sessione e si prende un 401 che sembra un
   problema di credenziali mentre e' un problema di cookie. */
function Jar() {
  const c = new Map();
  return {
    header: () => [...c].map(([k, v]) => k + '=' + v).join('; '),
    mangia(h) {
      for (const s of (h['set-cookie'] || [])) {
        const m = /^([^=]+)=([^;]*)/.exec(s);
        if (m) c.set(m[1], m[2]);
      }
    },
    ha: k => c.has(k),
  };
}

function ErroreAruba(msg, extra) {
  const e = new Error(msg);
  e.aruba = true;
  Object.assign(e, extra || {});
  return e;
}

/** Una richiesta HTTPS. `raw` per non provare a decodificare JSON. */
function chiama(jar, metodo, percorso, corpo, extra) {
  return new Promise((res, rej) => {
    const d = corpo != null ? Buffer.from(JSON.stringify(corpo)) : null;
    const h = Object.assign({
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'it-IT,it;q=0.9',
      /* User-Agent da browser: davanti c'e' un WAF che scarta i client
         anonimi. Non e' un travestimento per fare cose diverse da quelle che
         fa il pannello — le chiamate sono le stesse, in sola lettura. */
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Origin': 'https://' + HOST,
      'Referer': 'https://' + HOST + '/',
    }, d ? { 'Content-Type': 'application/json', 'Content-Length': d.length } : {}, extra || {});
    const ck = jar.header();
    if (ck) h.Cookie = ck;

    const req = https.request({ hostname: HOST, path: percorso, method: metodo, headers: h, timeout: 60000 }, r => {
      const parti = [];
      r.on('data', c => parti.push(c));
      r.on('end', () => {
        jar.mangia(r.headers);
        const testo = Buffer.concat(parti).toString('utf8');
        let json = null;
        try { json = JSON.parse(testo); } catch (_) { /* non JSON: lo dice `testo` */ }
        res({ stato: r.statusCode, testo, json });
      });
    });
    req.on('timeout', () => req.destroy(ErroreAruba('timeout su ' + percorso)));
    req.on('error', rej);
    if (d) req.write(d);
    req.end();
  });
}

/** Sessione sul pannello. Si ri-autentica da sola: il token vive 10 minuti. */
async function apriSessione(utente, password, log) {
  if (!utente || !password) throw ErroreAruba('utente e password sono obbligatori');
  const jar = Jar();
  let ultimoLogin = 0;

  async function login() {
    /* La GET iniziale serve al cookie del WAF: senza, il POST di login puo'
       essere scartato prima di arrivare all'applicazione. */
    await chiama(jar, 'GET', '/', null);
    const r = await chiama(jar, 'POST', '/api/frontend/login', { username: utente, password });
    if (r.stato === 400 || r.stato === 401) {
      throw ErroreAruba('credenziali rifiutate dal pannello (HTTP ' + r.stato + ')', { stato: r.stato });
    }
    if (r.stato === 405 || r.stato === 429) {
      /* Il bundle tratta 405/429 come throttling con `retry-after`: non
         insisto in loop, sarebbe il modo migliore di farsi bloccare. */
      throw ErroreAruba('login limitato dal server (HTTP ' + r.stato + '): riprovare piu\' tardi', { stato: r.stato });
    }
    if (r.stato !== 200 || !r.json || !r.json.access_token) {
      throw ErroreAruba('login inatteso (HTTP ' + r.stato + ')', { stato: r.stato, corpo: (r.testo || '').slice(0, 300) });
    }
    if (!jar.ha('SID')) throw ErroreAruba('login OK ma nessun cookie SID: sessione non utilizzabile');
    ultimoLogin = Date.now();
    return r.json;
  }

  const tok = await login();
  if (log) log('ROTTA C · LOGIN OK sul pannello — token valido ' + tok.expires_in + ' s, utente ' + tok.userName);

  /* Ogni chiamata porta `aru-sub`. Al 401 si rifa' il login UNA volta: se
     falliva per davvero, il secondo tentativo fallisce e l'errore esce. */
  async function post(percorso, corpo, giaRitentato) {
    const r = await chiama(jar, 'POST', percorso, corpo, { 'aru-sub': utente });
    if (r.stato === 401 && !giaRitentato) {
      if (log) log('token scaduto dopo ' + Math.round((Date.now() - ultimoLogin) / 1000) + ' s · ri-autentico');
      await login();
      return post(percorso, corpo, true);
    }
    return r;
  }

  return { post, login, get info() { return tok; } };
}

/* ------------------------------------------------------------------- elenco */
const gg = n => String(n).padStart(2, '0');
/** Formato data del pannello: `Y/m/d H:i:s.uP`. */
function dataAruba(d, fine) {
  return d.getFullYear() + '/' + gg(d.getMonth() + 1) + '/' + gg(d.getDate())
    + (fine ? ' 23:59:59' : ' 00:00:00') + '.0000+02:00';
}
/** Le date del pannello (`2026/09/12 09:34:23.0000+02:00`) → `YYYY-MM-DD`. */
function soloGiorno(s) {
  const m = /^(\d{4})\/(\d{2})\/(\d{2})/.exec(String(s || ''));
  return m ? m[1] + '-' + m[2] + '-' + m[3] : null;
}

/** Elenco fatture RICEVUTE con data di ricezione in [dal, al].
 *  `dal`/`al` sono `Date`. Ritorna i record grezzi del pannello, piu' i due
 *  campi normalizzati `_dataRicezione` e `_dataDocumento` (YYYY-MM-DD). */
async function elencoRicevute(ses, dal, al, log) {
  const dalG = dataAruba(dal).slice(0, 10).replace(/\//g, '-');
  const alG = dataAruba(al).slice(0, 10).replace(/\//g, '-');

  /* `AnnoFiscale` e' obbligatorio (senza: HTTP 400) e non coincide
     necessariamente con l'anno di ricezione: una fattura di dicembre puo'
     arrivare a gennaio. Quindi si interrogano tutti gli anni toccati dalla
     finestra, piu' quello precedente al primo, e si filtra sulla ricezione.

     ⚠️ Qui c'era un difetto che su finestre corte non si vedeva: l'insieme era
     costruito come {dal-1, dal, al}. Con una finestra di 45 giorni i tre valori
     coprono tutto; con una finestra di 5 anni (2021 → 2026) diventava
     {2020, 2021, 2026} e **gli anni intermedi 2022-2025 spariva­no in silenzio**
     — nessun errore, solo meno fatture. Lo storico va enumerato per intero. */
  const anni = new Set();
  for (let y = dal.getFullYear() - 1; y <= al.getFullYear(); y++) anni.add(y);
  const out = [];
  const visti = new Set();

  const buchi = [];
  for (const anno of [...anni].sort((a, b) => b - a)) {
    let pagina = 1, totale = null, fuori = 0, ricevuti = 0;
    for (;;) {
      const r = await ses.post('/services/FatturaRicevutaFrontEnd/advancedSearch',
        { PageNumber: pagina, PageSize: 100, AnnoFiscale: anno });
      if (r.stato !== 200 || !r.json) {
        throw ErroreAruba('advancedSearch HTTP ' + r.stato + ' (anno ' + anno + ', pagina ' + pagina + ')',
          { stato: r.stato, corpo: (r.testo || '').slice(0, 300) });
      }
      const items = r.json.Items || [];
      if (totale === null) {
        totale = r.json.Count;
        if (log) log('anno fiscale ' + anno + ': ' + totale + ' fatture ricevute in archivio');
      }
      if (!items.length) break;
      ricevuti += items.length;

      for (const it of items) {
        const ric = soloGiorno(it.DataRicezione || it.DataRicezioneRead);
        const doc = soloGiorno(it.Data);
        if (!ric || ric < dalG || ric > alG) { fuori++; continue; }
        /* `IdSdi` e' l'identificatore di trasporto: unico per davvero. La
           chiave fiscale (piva|numero|data) e' il ripiego della rotta ZIP,
           qui non serve. */
        const k = it.Id + '|' + it.Posizione;
        if (visti.has(k)) continue;
        visti.add(k);
        out.push(Object.assign({}, it, { _dataRicezione: ric, _dataDocumento: doc, _anno: anno }));
      }

      /* La lista arriva ordinata per DataRicezione DESC (sorter di default
         dello store nel bundle). Quando una pagina INTERA e' piu' vecchia
         dell'inizio della finestra, le successive lo sono ancora di piu':
         si smette. Non e' un'ottimizzazione, e' cio' che rende praticabile
         un archivio da 1000+ fatture su una connessione di casa. */
      /* Il piu' RECENTE della pagina: se anche lui e' piu' vecchio dell'inizio
         della finestra, le pagine successive lo sono ancora di piu'. */
      const piuRecente = items.map(x => soloGiorno(x.DataRicezione)).filter(Boolean).sort().pop();
      if (piuRecente && piuRecente < dalG) break;

      /* ⚠️ QUI c'era il difetto che ha fatto sparire UN ANNO INTERO.
         La condizione di fine era `items.length < 100`, cioe' "pagina non piena
         ⇒ archivio finito". Non e' vero: il backend Aruba serve pagine CORTE
         anche a meta' elenco (documenti filtrati a valle, lotti, posizioni
         multiple). Sul 2022 la 4a pagina e' tornata con 99 elementi su 100 e la
         scansione si e' chiusa a 399 fatture su 1522 dichiarate: **1123 fatture
         perse in silenzio**, nessun errore, nessun exit code. Un anno di storico
         mancante e un grafico che sembrava solo "un anno debole".

         La fine dell'elenco la dichiara il server con `Count`, non la lunghezza
         di una pagina. Si va avanti finche' non si sono ricevuti `Count`
         elementi o finche' una pagina non torna vuota, e se i conti non tornano
         si DICE, invece di restituire meno righe come se fossero tutte. */
      if (totale != null && ricevuti >= totale) break;
      pagina++;
      if (pagina > 200) throw ErroreAruba('troppe pagine (>200): mi fermo invece di ciclare');
    }
    if (log && fuori) log('anno ' + anno + ': ' + fuori + ' fatture fuori finestra, scartate');
    /* Un ammanco fra dichiarato e ricevuto non e' un dettaglio di rete: sono
       fatture che non finiranno nel cruscotto. Va portato a galla dal chiamante. */
    if (totale != null && ricevuti < totale && fuori === 0) {
      buchi.push({ anno, dichiarate: totale, ricevute: ricevuti });
      if (log) log('⚠ anno ' + anno + ': ricevute ' + ricevuti + ' di ' + totale + ' dichiarate — ammanco ' + (totale - ricevuti));
    }
  }

  out.sort((a, b) => (a._dataRicezione < b._dataRicezione ? -1 : a._dataRicezione > b._dataRicezione ? 1 : 0));
  /* Proprieta' non enumerabile: chi vuole controllare l'ammanco la legge, e il
     codice che tratta il risultato come un semplice array non cambia. */
  Object.defineProperty(out, '_buchi', { value: buchi, enumerable: false });
  return out;
}

/* ---------------------------------------------------------------- XML singolo */
/** XML FatturaPA di una fattura ricevuta. Il pannello risponde
 *  `{Content: "<base64>"}` (modello `StringContentResponse`). */
async function scaricaXml(ses, rec) {
  const r = await ses.post('/services/FatturaRicevutaFrontEnd/ExtractXmlInvoiceReceived',
    { Id: rec.Id, AnnoFiscale: rec._anno });
  if (r.stato !== 200 || !r.json) {
    throw ErroreAruba('ExtractXml HTTP ' + r.stato + ' su ' + (rec.SdiFileName || rec.Id),
      { stato: r.stato, corpo: (r.testo || '').slice(0, 200) });
  }
  const b64 = r.json.Content || r.json.content;
  if (!b64) throw ErroreAruba('ExtractXml: risposta senza Content su ' + (rec.SdiFileName || rec.Id));
  const buf = Buffer.from(b64, 'base64');
  /* Un XML valido inizia con `<`. Se qui arriva altro (una pagina di errore
     ri-codificata, per esempio) e' meglio fermarsi che passare spazzatura al
     parser e vedere "0 righe" senza capire perche'. */
  const testa = buf.slice(0, 400).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (!testa.startsWith('<')) {
    throw ErroreAruba('ExtractXml: contenuto non XML su ' + (rec.SdiFileName || rec.Id) +
      ' (inizia con ' + JSON.stringify(testa.slice(0, 40)) + ')');
  }
  return buf;
}

module.exports = { apriSessione, elencoRicevute, scaricaXml, dataAruba, soloGiorno, HOST };
