/* MEDUZA · GET /api/dati?finestra=24m — i dati del cruscotto, dietro lo stesso cookie.
 *
 * ============================== LE TRE REGOLE DI QUESTO FILE ==============================
 *
 * 1. STESSO CONTROLLO DEL GATE, NESSUNA ECCEZIONE. Questo endpoint restituisce le fatture
 *    reali del cliente: e' esattamente il contenuto che `api/gate.js` protegge. Un endpoint
 *    dati "tanto non lo conosce nessuno" e' una pagina senza password con un URL piu' lungo.
 *    Verifica lo stesso cookie HMAC, e senza cookie risponde 401 con un JSON, non con la
 *    pagina di login: chi chiama e' `fetch`, e una pagina HTML dentro `r.json()` diventa un
 *    errore di parsing che nasconde la causa vera.
 *
 * 2. IL PAYLOAD SI SERVE COMPRESSO SENZA RICOMPRIMERLO. In `payload_cache` sta gia' gzip
 *    (lo scrive `scripts/sync.js`). Qui si rimandano quei byte con `Content-Encoding: gzip`.
 *    Non e' micro-ottimizzazione: e' cio' che manda in pensione il muro dei 4,4 MB. 24 mesi
 *    sono 10,02 MB di JSON e 0,97 MB compressi — sotto il limite con un fattore 4,5, mentre
 *    inline nell'HTML non ci stavano. E il tempo di CPU della funzione resta quello di una
 *    lettura, non di una compressione da 10 MB a ogni visita.
 *
 * 4. CONTRATTO COMBACIANTE O 409 (D-049). Il payload in cache dichiara con quale versione
 *    delle metriche e' stato calcolato; l'artefatto deployato dichiara la propria in
 *    `_lib/contratto.json`. Se non coincidono, questa funzione sta per servire CODICE
 *    NUOVO SU PAYLOAD VECCHIO: i campi nuovi non ci sono, le viste li disegnano come "—"
 *    o 0, e il cruscotto mente con la faccia sicura di sempre. Il 16/09 e' andata esatta-
 *    mente cosi' per le finestre `tutto` e `12m`, senza un errore da nessuna parte. Un 409
 *    che dice cosa lanciare vale mille volte un 200 che inganna.
 *
 * 3. FONTE DICHIARATA O NIENTE. Se il record non dice `fonte='aruba'` non lo serve. La stessa
 *    guardia c'e' in `sync.js` (in scrittura) e c'era in `pubblica.sh`: un cruscotto sintetico
 *    dietro il login reale e' il guasto peggiore possibile su una demo cliente, e va fermato
 *    su entrambi i lati — chi scrive puo' essere una versione futura di un altro script.
 */
const zlib = require("zlib");
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");

/* Il manifest lo incide `scripts/web_guscio.js` al build (D-049). Se manca, l'artefatto
 * e' stato assemblato fuori dalla rotta ufficiale: il controllo non si puo' fare, e lo si
 * DICE nei log invece di far finta che vada bene. Non si muore per questo — un manifest
 * assente non e' un dato sbagliato — ma non si tace. */
let MANIFEST = null;
try {
  MANIFEST = require("../_lib/contratto.json");
} catch (e) {
  console.error("api/_lib/contratto.json assente: il controllo di versione del payload e' DISATTIVO");
}

/* Le finestre ammesse sono un ELENCO CHIUSO, non un numero libero preso dalla query.
 * Non per la SQL injection (il parametro e' comunque legato), ma perche' ogni finestra
 * deve esistere come riga in `payload_cache`: accettare `?finestra=7m` produrrebbe un
 * 404 che sembra un guasto del sito invece di un parametro inesistente.
 *
 * QUESTO ELENCO E' CIO' CHE IL NOTTURNO SCRIVE DAVVERO, non cio' che `sync.js` sa
 * calcolare. `MESI_DI` in sync.js conosce anche `3m` e `6m`, ma `notturno.sh` genera
 * `tutto,24m,12m,9m`: ammetterne sei significava rispondere 404 ("la sincronizzazione
 * non e' stata eseguita") a una richiesta che era invece un parametro sbagliato, cioe'
 * un errore del chiamante travestito da guasto del sito. Il 400 con l'elenco delle
 * finestre vere e' l'unica risposta onesta.
 * Chi aggiunge una finestra al notturno la aggiunge ANCHE qui: e' lo stesso fatto
 * scritto in due posti, e questo e' il posto che il cliente interroga. */
/* L'elenco arriva dal MANIFEST, cioe' dallo stesso file che `config/contratto.js` ha
 * generato al build: e' lo stesso elenco che `sync.js` rigenera e che `notturno.sh`
 * scrive. Prima era una `Set` scritta a mano qui, quarta copia dello stesso fatto.
 * Il fallback esiste per non trasformare un manifest assente in un sito che rifiuta
 * ogni finestra (un 400 su tutto e' peggio di un controllo in meno), ed e' identico
 * all'elenco pubblicato del 16/09. */
const FINESTRE = new Set((MANIFEST && MANIFEST.finestre) || ["tutto", "24m", "12m", "9m"]);
const TENANT_DEFAULT = process.env.MEDUZA_TENANT || "meduza";

module.exports = async function dati(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Vary", "Cookie, Accept-Encoding");

  const male = (codice, msg, extra) => {
    res.statusCode = codice;
    return res.end(JSON.stringify(Object.assign({ errore: msg }, extra || {})));
  };

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return male(405, "metodo non consentito");
  }

  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "contabili");
  if (!acc.sess) return male(acc.codice, acc.errore);

  const q = new URL(req.url, "http://x").searchParams;
  /* Default = tutto lo storico, allineato a `src/boot.js`. Due default diversi fra
   * client e API sono un bug che si vede solo il giorno in cui qualcuno chiama
   * /api/dati a mano e ottiene un periodo che il cruscotto non mostra. */
  const fin = q.get("finestra") || "tutto";
  if (!FINESTRE.has(fin))
    return male(400, `finestra non ammessa: ${fin}`, { ammesse: [...FINESTRE] });

  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");

  let r;
  try {
    r = await p.query(
      `SELECT gz, byte_json, generato, verificato, dal, al, fonte, fatture, righe, contratto
         FROM payload_cache WHERE tenant_id=$1 AND finestra=$2`,
      [q.get("tenant") || TENANT_DEFAULT, fin]);
  } catch (e) {
    /* Il messaggio del driver puo' contenere host e utente del database: va nei log,
     * non nella risposta. Chi guarda il cruscotto non ci fa nulla, chi sonda il sito si'. */
    console.error("query payload_cache:", e && e.message);
    return male(502, "database non raggiungibile");
  }

  if (!r.rows.length)
    return male(404, `nessun payload per la finestra ${fin}: la sincronizzazione non e' stata eseguita per quel periodo`);

  const row = r.rows[0];
  if (row.fonte !== "aruba") {
    console.error(`payload_cache fonte="${row.fonte}" per finestra ${fin}: rifiutato`);
    return male(409, "il payload nel database non dichiara dati reali: non lo servo");
  }

  /* ------------------------------------------------ contratto: codice vs dati (D-049) */
  /* Si confronta la versione INCISA nell'artefatto con quella scritta in cache. Diverse
   * = questo bundle e quei numeri non sono stati prodotti dallo stesso calcolo.
   * Il messaggio nomina il rimedio esatto: un 409 che dice "disallineato" e niente altro
   * costringerebbe a ricostruire da zero la ragione, di solito davanti al cliente.
   * `X-Meduza-Contratto` esce SEMPRE, anche quando va bene: e' la prima cosa da leggere
   * con un `curl -I` quando qualcuno dice "il sito non si e' aggiornato". */
  if (MANIFEST && MANIFEST.versione) res.setHeader("X-Meduza-Contratto", MANIFEST.versione);
  if (row.contratto) res.setHeader("X-Meduza-Contratto-Dati", row.contratto);

  if (MANIFEST && MANIFEST.versione && row.contratto !== MANIFEST.versione) {
    console.error(`contratto disallineato su ${fin}: codice=${MANIFEST.versione} ` +
      `dati=${row.contratto || "assente"} (payload generato ${new Date(row.generato).toISOString()})`);
    return male(409,
      "i dati in cache sono stati calcolati da un'altra versione delle metriche: non li servo, " +
      "mostrerebbero campi vuoti al posto di numeri veri",
      { contratto_codice: MANIFEST.versione, contratto_dati: row.contratto || null,
        finestra: fin, generato: new Date(row.generato).toISOString(),
        rimedio: "node scripts/sync.js --url=\"$DATABASE_URL_UNPOOLED\"" });
  }

  /* Freschezza dichiarata in intestazione, non solo dentro il JSON: cosi' si legge con un
   * `curl -I` senza scaricare un mega, ed e' la prima cosa da guardare quando qualcuno
   * dice "il sito non si e' aggiornato". */
  res.setHeader("X-Meduza-Generato", new Date(row.generato).toISOString());
  /* DUE FATTI, DUE INTESTAZIONI (23/09). `Generato` dice quando questi numeri sono stati
   * calcolati; `Verificato` quando la catena Aruba→classificazione→database ha girato per
   * intero l'ultima volta senza errori. Si separano perche' il caso NORMALE del notturno e'
   * il salto (zero fatture nuove in 30 giorni: niente da ricalcolare, `generato` fermo per
   * costruzione). Misurare "il cron e' vivo?" su `generato` accusava di guasto un cron
   * perfettamente funzionante: il 23/09, notturno ok alle 03:15, il cruscotto avrebbe
   * scritto al cliente "l'aggiornamento automatico notturno non e' andato a buon fine" alle
   * 20:57 dello stesso giorno.
   * Fallback su `generato` quando la colonna e' NULL: sono le righe scritte prima di questa
   * modifica, e il comportamento vecchio e' preferibile a un'intestazione assente che il
   * client dovrebbe indovinare. */
  res.setHeader("X-Meduza-Verificato",
    new Date(row.verificato || row.generato).toISOString());
  res.setHeader("X-Meduza-Periodo", `${row.dal.toISOString().slice(0, 10)}/${row.al.toISOString().slice(0, 10)}`);
  res.setHeader("X-Meduza-Fatture", String(row.fatture));

  /* `no-store` anche qui, come per l'HTML: sono dati fiscali di un cliente dietro
   * autenticazione, e una copia in cache su un proxy e' una copia senza password. */
  res.setHeader("Cache-Control", "no-store, private");

  const accettaGzip = /\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""));
  const corpo = accettaGzip ? row.gz : zlib.gunzipSync(row.gz);
  if (accettaGzip) res.setHeader("Content-Encoding", "gzip");
  res.setHeader("Content-Length", String(corpo.length));

  res.statusCode = 200;
  if (req.method === "HEAD") return res.end();
  return res.end(corpo);
};
