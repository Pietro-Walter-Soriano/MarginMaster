/* MEDUZA · /api/fattura — il documento originale di una fattura (D-075).
 *
 *   GET ?sdi=<idSdi>[&evid=<descrizione>…][&cerca=<parole>]   pagina stampabile, impaginata dall'XML originale;
 *        `evid` (anche ripetuto) evidenzia le righe con quella descrizione, `cerca` quelle che contengono le parole (D-150)
 *        `locale` è ammesso solo per il confronto Tuka/Meduza, con livello 1, contabili e accesso a entrambi.
 *   GET ?sdi=<idSdi>&formato=xml             l'XML da scaricare (senza il contenuto degli allegati)
 *
 * PERCHE' NON SI CHIAMA ARUBA DA QUI. L'API ufficiale col PDF non e' attiva su questo
 * account (serve il Premium, escluso in D-019); quella in uso e' il backend del pannello,
 * non documentato. Un login dai server di Vercel a ogni clic rischierebbe il blocco dello
 * scarico notturno, cioe' della fonte di tutti i dati, e porterebbe qui credenziali che oggi
 * stanno solo sul Pi. E il PDF di Aruba e' anch'esso un'impaginazione dello stesso XML: la
 * fattura e' l'XML, e l'XML lo carica il Pi in `fattura_documento`.
 *
 * Si apre in una scheda nuova, quindi ogni risposta e' una PAGINA (anche 401, 403, 404).
 * Permessi Fatture: archivio completo o solo cibo e bevande. Di norma si usa il locale della sessione.
 */
const zlib = require("zlib");
const crypto = require("crypto");
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const P = require("../_lib/permessi.js");
const FB = require("../_lib/famiglie_fb.js");
const FPA = require("../../src/fatturapa.js");
const H = require("../_lib/fattura_html.js");

/* Il nome del file sul Pi: idSdi numerico, o "id…" quando lo SdI non l'ha dato (scarica_xml). */
const SDI = /^[A-Za-z0-9_.-]{1,64}$/;

const MSG = {
  401: ["Sessione scaduta", "Rientra dal gestionale e riapri la fattura."],
  403: ["Non autorizzato", "Il tuo livello non vede le fatture dei fornitori (o questa non è di cibo o bevande)."],
};

module.exports = async function fattura(req, res) {
  A.headerBase(res);
  /* Seconda cintura dopo l'escape: nessuno script tranne il nostro (nonce), nessuna
     risorsa esterna, nessun form, nessun iframe. */
  const nonce = crypto.randomBytes(16).toString("base64");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; "
    + "script-src 'nonce-" + nonce + "'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");

  const pagina = (codice, titolo, testo) => {
    res.statusCode = codice;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.end(H.avviso(titolo, testo));
  };

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return pagina(405, "Metodo non consentito", "Questa pagina si apre soltanto.");
  }
  const cfg = A.config(process.env);
  if (cfg.errore) return pagina(503, "Servizio non configurato", cfg.errore);
  const acc = await A.accesso(req, cfg, null);
  if (!acc.sess) {
    const m = MSG[acc.codice] || ["Errore", acc.errore];
    return pagina(acc.codice, m[0], m[1]);
  }
  /* D-312: «archivio completo» le apre tutte; «solo cibo e bevande» solo quelle con una riga di FOOD/BEVERAGE */
  const tutte = P.puo(acc.sess, "fatture_tutte"), soloFb = !tutte && P.puo(acc.sess, "fatture_fb");
  if (!tutte && !soloFb) return pagina(403, MSG[403][0], MSG[403][1]);

  const u = new URL(req.url, "http://x");
  const locale = u.searchParams.get("locale"), localiConfronto = ["tuka", "meduza"];
  if (locale !== null && (!localiConfronto.includes(locale) || acc.sess.livello !== 1 || acc.sess.fonte === "chat"
    || !P.puo(acc.sess, "contabili") || !localiConfronto.every(id => acc.sess.locali?.some(l => l.id === id)))) {
    return pagina(403, "Non autorizzato", "Il confronto richiede il livello 1 e l’accesso a entrambi i locali.");
  }
  const tenant = locale ?? acc.sess.locale;
  const sdi = u.searchParams.get("sdi") || "";
  if (!SDI.test(sdi)) return pagina(400, "Fattura non indicata", "Manca l'identificativo SdI della fattura, o non è valido.");
  const p = DB.pool();
  if (!p) return pagina(503, "Database non configurato", "Manca DATABASE_URL.");

  if (soloFb) {
    const dbp = DB.pool();
    const ammesse = dbp ? await FB.insiemeFatture(dbp, tenant) : null;
    if (!ammesse || !ammesse.has(sdi)) return pagina(403, MSG[403][0], MSG[403][1]);
  }
  let row;
  try {
    /* to_char e non la data nuda: `pg` trasforma un `date` in un Date a mezzanotte locale,
       e a valle diventa il giorno prima (lo stesso errore di fuso di D-044). */
    const r = await p.query(
      `SELECT d.xml_gz, d.allegati, f.fornitore, f.numero,
              to_char(f.data, 'YYYY-MM-DD') AS data, to_char(f.data_ricezione, 'YYYY-MM-DD') AS data_ricezione
         FROM fattura_documento d
         LEFT JOIN fattura f ON f.tenant_id = d.tenant_id AND f.id_sdi = d.id_sdi
        WHERE d.tenant_id = $1 AND d.id_sdi = $2`, [tenant, sdi]);
    row = r.rows[0];
  } catch (e) {
    console.error("fattura:", e && e.message);
    return pagina(502, "Database non raggiungibile", "Riprova tra qualche istante.");
  }
  if (!row) return pagina(404, "Documento non ancora disponibile",
    "La fattura " + sdi + " non è ancora stata caricata dal server del gestionale: succede di notte, "
    + "dopo lo scarico da Aruba. Se è una fattura vecchia, avvisa chi gestisce il server.");

  let xml;
  try { xml = zlib.gunzipSync(row.xml_gz); }
  catch (e) { return pagina(500, "Documento illeggibile", "Il documento salvato è danneggiato: va ricaricato dal server."); }

  if (u.searchParams.get("formato") === "xml") {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/xml");
    res.setHeader("Content-Disposition", H.disposizione(row, sdi));
    res.setHeader("Content-Length", String(xml.length));
    return res.end(req.method === "HEAD" ? undefined : xml);
  }

  /* La codifica la dichiara il file: quasi sempre UTF-8, qualche gestionale scrive ancora
     ISO-8859-1, e letto come UTF-8 ogni lettera accentata diventerebbe un rombo. */
  const dich = /encoding\s*=\s*["']([\w.-]+)["']/i.exec(xml.toString("latin1", 0, 200));
  /* ...ma la dichiarazione puo' mentire (14/11: «SV §» letto «SV Â§»): un file che dice ISO-8859-1 e contiene byte UTF-8 validi e' UTF-8, e letto
     come latin1 ogni «§», «à», «€» diventa due caratteri e l'evidenziazione della riga (confronto esatto con la descrizione) non la trova piu'.
     Un vero latin1 con accentate non e' mai UTF-8 valido (0xC8 seguito da una lettera), quindi la prova e' sicura. */
  const utf8Valido = (() => { try { new TextDecoder("utf-8", { fatal: true }).decode(xml); return true; } catch (e) { return false; } })();
  const latin = dich && /8859-1|latin-?1|1252/i.test(dich[1]) && !utf8Valido;
  let doc;
  try { doc = FPA.parse(xml.toString(latin ? "latin1" : "utf8")); }
  catch (e) { return pagina(500, "Documento non leggibile", "L'XML della fattura non si lascia leggere: scaricalo e aprilo con un visualizzatore."); }

  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.end(req.method === "HEAD" ? undefined : H.pagina({
    doc, sdi, nonce, locale,
    /* evid ripetibile (le righe esatte), cerca = le parole di una ricerca (D-150) */
    evid: u.searchParams.getAll("evid").slice(0, 20).map(e => e.slice(0, 300)),
    cerca: (u.searchParams.get("cerca") || "").slice(0, 200),
    allegati: row.allegati, data_ricezione: row.data_ricezione,
  }));
};
