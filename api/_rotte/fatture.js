/* MEDUZA · /api/fatture — l'archivio delle fatture e il segno «pagata» (D-141).
 *
 *   GET  → { fatture: [ {s, n, d, r, t, f, p, nc, ne, to, ri, c, sc, im, iv, nr, doc, al}, … ],
 *            pagate: [ {s, il, nota, chi, quando}, … ], pag_ok, puo_segnare, oggi }
 *   POST { pagate: [ { sdi, il: "AAAA-MM-GG" | null, nota?, metodo? }, … ] }   il = null → di nuovo da pagare (toglie TUTTI i pagamenti); una data → salda il residuo a quella data
 *   POST { azione: "versamento", sdi, il, importo?, nota?, metodo? }          D-265: UN pagamento (anche parziale, in una data diversa dagli altri); importo vuoto = tutto il residuo
 *   POST { azione: "versamento-modifica", sdi, id, il, importo, nota?, metodo? }   corregge un pagamento
 *   POST { azione: "versamento-togli", sdi, id }                              toglie un pagamento
 *        → { ok, scritte: [ {s, il, nota, metodo, chi, quando, vers: [ {id, il, importo, nota, metodo, chi, quando} ]} | {s, il: null, vers} ] }
 *        `il` e' la data dell'ultimo pagamento SE la fattura e' pagata per intero, altrimenti null (come sempre: «pagata» = per intero); `vers` sono i pagamenti.
 *
 * Walter, 15/10: «visualizzare il database con tutte le fatture, ricerca per fornitore, flag pagate
 * vs non pagate (per ora solo manuale), filtri e ordinamento di ogni tipo e barra di ricerca. La
 * fattura visualizzata e' la ricostruzione dal file XML.»
 *
 * DA DOVE VENGONO I NUMERI. Dalla testata in `fattura` (netto a pagare, totale documento,
 * ritenuta, scadenza: quelli che il Pi legge dall'XML) e dalle righe in `riga` (imponibile = somma
 * delle righe, IVA = righe x aliquota). Non dal payload: il payload ha solo le righe della finestra
 * e non porta la testata. La fattura si apre da /api/fattura, impaginata dall'XML (D-075).
 *
 * PERCHE' TUTTE INSIEME E NON A PAGINE. ~8.000 testate stanno in ~2 MB di JSON, ~300 KB compressi:
 * ricerca, filtri e ordinamenti girano nel browser, istantanei, senza una richiesta per tasto.
 * Si spedisce gia' compresso (come /api/dati) cosi' il limite di risposta si misura sul gzip.
 *
 * Leggere: permesso «contabili», come la fattura stessa. Segnare: «pagamenti» (dipende dai
 * contabili), con una riga di audit per fattura nella stessa transazione. Il tenant e' quello del
 * deploy, mai la query.
 */
"use strict";
const zlib = require("zlib");
const A = require("../_lib/auth.js");
const P = require("../_lib/permessi.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const FB = require("../_lib/famiglie_fb.js");

const SDI = /^[A-Za-z0-9_.-]{1,64}$/;            // come /api/fattura
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_POST = 500;                            // fatture per richiesta: il client manda a blocchi
const n2 = v => (v == null ? null : Math.round(Number(v) * 100) / 100);

/* Il giorno di oggi a Bisceglie: un pagamento «di domani» e' un errore di battitura. */
const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
function dataValida(s) {
  const m = ISO.exec(String(s || ""));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]
    && s >= "2000-01-01" && s <= oggi();
}
const dIT = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "";
/* Metodo di pagamento (D-177): scelta fissa; NULL = non indicato */
const METODI = ["cash", "bonifico", "addebito_conto", "carta_credito", "assegno"];
const METODO_TXT = { cash: "cash", bonifico: "bonifico", addebito_conto: "addebito in conto", carta_credito: "carta di credito", assegno: "assegno" };

module.exports = async function fatture(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Vary", "Cookie, Accept-Encoding");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };

  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  /* D-312: l'archivio si apre con «Fatture — archivio completo» (tutte) o «Fatture — solo cibo e bevande» (solo quelle con una riga di FOOD/BEVERAGE) */
  const acc = await A.accesso(req, cfg, null);
  if (!acc.sess) return male(acc.codice, acc.errore);
  const tutte = P.puo(acc.sess, "fatture_tutte"), soloFb = !tutte && P.puo(acc.sess, "fatture_fb");
  if (!tutte && !soloFb) return male(403, "non autorizzato: il tuo livello non ha questo permesso");
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;   // locale attivo della sessione (D-165), mai la query

  /* ---- GET: tutte le testate, con righe, imponibile e IVA ---- */
  if (req.method === "GET" || req.method === "HEAD") {
    let righe;
    try {
      /* to_char e non la data nuda: `pg` farebbe di un `date` un Date a mezzanotte locale, e a
         valle il giorno prima (D-044). Dell'XML non si legge niente: solo se c'e' e quanti allegati. */
      const r = await p.query(
        `SELECT f.id_sdi, f.numero, to_char(f.data, 'YYYY-MM-DD') AS data,
                to_char(f.data_ricezione, 'YYYY-MM-DD') AS ricevuta, f.tipo_documento, f.fornitore, f.piva,
                f.e_nota_credito, f.netto_a_pagare, f.importo_totale, f.ritenuta, left(f.causale, 300) AS causale,
                to_char(f.scadenza, 'YYYY-MM-DD') AS scadenza,
                g.n, g.imp, g.iva, d.id_sdi IS NOT NULL AS doc,
                CASE WHEN jsonb_typeof(d.allegati) = 'array' THEN jsonb_array_length(d.allegati) ELSE 0 END AS al
           FROM fattura f
           LEFT JOIN (SELECT id_sdi, count(*)::int AS n, sum(totale) AS imp,
                             sum(round(totale * coalesce(aliquota_iva, 0) / 100, 2)) AS iva
                        FROM riga WHERE tenant_id = $1 GROUP BY id_sdi) g ON g.id_sdi = f.id_sdi
           LEFT JOIN fattura_documento d ON d.tenant_id = f.tenant_id AND d.id_sdi = f.id_sdi
          WHERE f.tenant_id = $1
          ORDER BY f.data DESC, f.id_sdi DESC`, [tenant]);
      righe = r.rows;
    } catch (e) {
      console.error("fatture GET:", e && e.message);
      return male(502, "database non raggiungibile");
    }
    /* solo cibo e bevande: le altre non partono dal server. Senza payload non si puo' decidere: niente, e lo dice (`fb_ok`). */
    let fbOk = true;
    if (soloFb) {
      const ammesse = await FB.insiemeFatture(p, tenant);
      fbOk = !!ammesse;
      righe = ammesse ? righe.filter(x => ammesse.has(String(x.id_sdi))) : [];
    }
    /* I segni «pagata» a parte e tolleranti: finche' il Pi non applica lo schema la tabella non
       c'e', e l'archivio si deve vedere lo stesso (senza segni, e lo dice). */
    let pagate = [], pag_ok = true;
    try {
      /* D-265: i pagamenti stanno in `fattura_versamento` (uno o piu' per fattura); i vecchi segni di `fattura_pagamento` non ancora portati lì valgono ancora
         («pagata per l'intero importo») finché la fattura non viene toccata. Se la tabella nuova non c'e' ancora (schema non applicato) vale solo la vecchia. */
      let versRows = [], nuova = true;
      try {
        versRows = (await p.query(
          `SELECT id, id_sdi, to_char(pagata_il, 'YYYY-MM-DD') AS il, importo, nota, metodo, fonte, chi, quando FROM fattura_versamento
            WHERE tenant_id = $1 ORDER BY pagata_il, id`, [tenant])).rows;
      } catch (e) { if (!(e && e.code === "42P01")) throw e; nuova = false; }
      const vecchi = (await p.query(
        `SELECT id_sdi, to_char(pagata_il, 'YYYY-MM-DD') AS il, nota, metodo, fonte, chi, quando
           FROM fattura_pagamento WHERE tenant_id = $1`, [tenant])).rows;
      const nettoPer = new Map(righe.map(x => [x.id_sdi, nettoDi(x)]));
      const perFatt = new Map();
      for (const x of versRows) { if (!perFatt.has(x.id_sdi)) perFatt.set(x.id_sdi, []); perFatt.get(x.id_sdi).push(vOut(x)); }
      for (const x of vecchi) if (!perFatt.has(x.id_sdi)) perFatt.set(x.id_sdi, [vOut({ id: null, id_sdi: x.id_sdi, il: x.il, importo: nettoPer.get(x.id_sdi) || 0, nota: x.nota, metodo: x.metodo, fonte: x.fonte, chi: x.chi, quando: x.quando })]);
      pagate = [...perFatt.entries()].map(([sdi, vers]) => Object.assign({ vers }, statoDi(sdi, vers, nettoPer.has(sdi) ? nettoPer.get(sdi) : null)));
      if (!nuova && !vecchi.length) pagate = [];
    } catch (e) {
      console.error("fatture GET fattura_pagamento:", e && e.message);
      pag_ok = false;
    }
    const visibili = new Set(righe.map(x => String(x.id_sdi)));
    const fuori = {
      fatture: righe.map(x => ({
        s: x.id_sdi, n: x.numero || null, d: x.data, r: x.ricevuta || null, t: x.tipo_documento || null,
        f: x.fornitore || null, p: x.piva || null, nc: !!x.e_nota_credito,
        ne: n2(x.netto_a_pagare), to: n2(x.importo_totale), ri: n2(x.ritenuta) || 0,
        c: x.causale || null, sc: x.scadenza || null,
        im: n2(x.imp), iv: n2(x.iva), nr: x.n || 0, doc: !!x.doc, al: Number(x.al) || 0,
      })),
      pagate: soloFb ? pagate.filter(x => visibili.has(String(x.s))) : pagate, pag_ok, puo_segnare: P.puo(acc.sess, "pagamenti"), oggi: oggi(),
      solo_fb: soloFb, fb_ok: fbOk, puo_riepilogo: P.puo(acc.sess, "fatture_riepilogo"),
    };
    res.statusCode = 200;
    if (req.method === "HEAD") return res.end();
    const corpo = Buffer.from(JSON.stringify(fuori));
    if (/\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""))) {
      res.setHeader("Content-Encoding", "gzip");
      return res.end(zlib.gzipSync(corpo));
    }
    return res.end(corpo);
  }

  /* ---- POST: segnare pagate o di nuovo da pagare; registrare, correggere o togliere un pagamento (anche PARZIALE) ---- */
  if (!P.puo(acc.sess, "pagamenti"))
    return male(403, "non autorizzato: il tuo livello non puo' segnare le fatture pagate");
  /* chi vede solo cibo e bevande non puo' toccare le altre fatture, nemmeno indovinandone l'id */
  let ammesseFb = null;
  if (soloFb) {
    ammesseFb = await FB.insiemeFatture(p, tenant);
    if (!ammesseFb) return male(409, "le fatture di cibo e bevande non sono ancora classificabili: riprova dopo la sincronizzazione");
  }
  const fuoriFb = ids => (ammesseFb ? ids.filter(s => !ammesseFb.has(String(s))) : []);
  /* JSON obbligatorio, come le altre scritture: un form di un altro sito non lo manda senza un
     preflight che il server non concede. */
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || "")))
    return male(415, "serve Content-Type: application/json");
  let corpo;
  try { corpo = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return male(400, "body non valido");

  /* D-265: tre azioni sul SINGOLO pagamento di una fattura. `pagate` (sotto) resta com'era: «saldo» in blocco, o «da pagare». */
  if (corpo.azione !== undefined) {
    if (!AZIONI_VERSAMENTO.has(corpo.azione)) return male(400, "azione non riconosciuta");
    if (typeof corpo.sdi !== "string" || !SDI.test(corpo.sdi)) return male(400, "fattura non indicata o non valida");
    if (fuoriFb([corpo.sdi]).length) return male(403, "non autorizzato: questa fattura non e' di cibo o bevande");
    let v;
    try { v = leggiVersamento(corpo); } catch (e) { return male(400, e.message); }
    let scritte;
    try {
      scritte = await DB.transazione(p, async (cli) => {
        const f = await caricaFattura(cli, tenant, corpo.sdi);
        await migraLegacy(cli, tenant, [f]);
        const vers = (await versamentiMolti(cli, tenant, [f.id_sdi])).get(f.id_sdi), netto = nettoDi(f), pagato = sommaVers(vers);
        const etichetta = etichettaFattura(f);
        if (corpo.azione === "versamento") {
          if (vers.length >= MAX_VERSAMENTI) throw new DB.Rifiuto(409, "troppi pagamenti su questa fattura (al massimo " + MAX_VERSAMENTI + ")");
          let importo = v.importo;
          if (importo == null) {                                              // saldo: tutto il residuo
            const residuo = netto == null ? null : r2(netto - pagato);
            if (!vers.length && !(netto > 0)) importo = 0;                    // fattura senza importo: il segno «pagata» si mette lo stesso
            else if (residuo == null || residuo <= TOL) throw new DB.Rifiuto(409, "La fattura è già pagata per intero.");
            else importo = residuo;
          } else if (netto != null && r2(pagato + importo) > netto + TOL)
            throw new DB.Rifiuto(409, "Il pagamento supera il residuo: restano " + eurIt(Math.max(0, r2(netto - pagato))) + " su " + eurIt(netto) + ".");
          const r = await cli.query(
            `INSERT INTO fattura_versamento (tenant_id, id_sdi, pagata_il, importo, nota, metodo, fonte, chi, quando)
             VALUES ($1,$2,$3,$4,$5,$6,'manuale',$7, now()) RETURNING id`, [tenant, f.id_sdi, v.il, importo, v.nota, v.metodo, acc.sess.utente]);
          const dopo = vers.concat([{ id: Number(r.rows[0].id), il: v.il, importo, nota: v.nota, metodo: v.metodo }]);
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "crea", entita: "pagamento", chiave: f.id_sdi, etichetta,
            campi: Object.assign({}, AUD.delta({ pagata: statoTxt(vers, netto) }, { pagata: statoTxt(dopo, netto) }),
              { pagamento: { da: null, a: dIT(v.il) + " · " + eurIt(importo) + (v.metodo ? " · " + METODO_TXT[v.metodo] : "") + (v.nota ? " · " + v.nota : "") } }) });
        } else {
          /* correggere o togliere: il pagamento si trova per id; un vecchio segno appena portato nella tabella nuova ha un id che il browser non conosce (null): vale l'unico che c'e' */
          let id = Number(corpo.id);
          if (!Number.isInteger(id) || id < 1) { if (vers.length === 1) id = vers[0].id; else throw new DB.Rifiuto(400, "pagamento non indicato"); }
          const cur = vers.find(x => x.id === id);
          if (!cur) throw new DB.Rifiuto(404, "pagamento non trovato: forse è già stato tolto");
          if (corpo.azione === "versamento-togli") {
            await cli.query("DELETE FROM fattura_versamento WHERE tenant_id=$1 AND id=$2", [tenant, id]);
            const dopo = vers.filter(x => x.id !== id);
            await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "pagamento", chiave: f.id_sdi, etichetta,
              campi: Object.assign({}, AUD.delta({ pagata: statoTxt(vers, netto) }, { pagata: statoTxt(dopo, netto) }),
                { pagamento: { da: dIT(cur.il) + " · " + eurIt(cur.importo), a: null } }) });
          } else {
            if (v.importo == null) throw new DB.Rifiuto(400, "importo: scrivi quanto è stato pagato");
            if (netto != null && r2(pagato - cur.importo + v.importo) > netto + TOL)
              throw new DB.Rifiuto(409, "Il pagamento supera il residuo: gli altri pagamenti sono " + eurIt(r2(pagato - cur.importo)) + " su " + eurIt(netto) + ".");
            const nuovo = { id, il: v.il, importo: v.importo, nota: v.nota, metodo: v.metodo };
            const cambia = AUD.delta({ data: dIT(cur.il), importo: eurIt(cur.importo), nota: cur.nota || null, metodo: cur.metodo ? METODO_TXT[cur.metodo] : null },
              { data: dIT(nuovo.il), importo: eurIt(nuovo.importo), nota: nuovo.nota, metodo: nuovo.metodo ? METODO_TXT[nuovo.metodo] : null });
            if (cambia) {
              await cli.query("UPDATE fattura_versamento SET pagata_il=$3, importo=$4, nota=$5, metodo=$6, fonte='manuale', chi=$7, quando=now() WHERE tenant_id=$1 AND id=$2",
                [tenant, id, nuovo.il, nuovo.importo, nuovo.nota, nuovo.metodo, acc.sess.utente]);
              const dopo = vers.map(x => (x.id === id ? nuovo : x));
              await AUD.scrivi(cli, tenant, acc.sess, { azione: "modifica", entita: "pagamento", chiave: f.id_sdi, etichetta,
                campi: Object.assign({}, AUD.delta({ pagata: statoTxt(vers, netto) }, { pagata: statoTxt(dopo, netto) }), cambia) });
            }
          }
        }
        const dopoV = (await versamentiMolti(cli, tenant, [f.id_sdi])).get(f.id_sdi);
        return [statoDi(f.id_sdi, dopoV, netto)];
      });
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      console.error("fatture POST versamento:", e && e.message);
      return male(502, "salvataggio non riuscito: nessuna fattura è stata cambiata");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, scritte }));
  }

  const lista = corpo.pagate;
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'pagate' non valido");
  if (lista.length > MAX_POST) return male(400, "troppe fatture in una sola richiesta (al massimo " + MAX_POST + ")");
  const op = new Map();
  for (const x of lista) {
    if (!x || typeof x !== "object") return male(400, "voce non valida");
    if (typeof x.sdi !== "string" || !SDI.test(x.sdi)) return male(400, "fattura non indicata o non valida");
    if (op.has(x.sdi)) return male(400, "la fattura " + x.sdi + " compare due volte");
    if (x.il !== null && !dataValida(x.il)) return male(400, "data di pagamento non valida (dal 2000 a oggi): " + String(x.il).slice(0, 20));
    let nota = null;
    if (x.nota != null) {
      if (typeof x.nota !== "string" || x.nota.length > 300 || /[\u0000-\u001f\u007f]/.test(x.nota))
        return male(400, "nota non valida (al massimo 300 caratteri, su una riga)");
      nota = x.nota.trim().replace(/\s+/g, " ") || null;
    }
    let metodo = null;
    if (x.metodo != null) {
      if (typeof x.metodo !== "string" || !METODI.includes(x.metodo)) return male(400, "metodo di pagamento non valido");
      metodo = x.metodo;
    }
    op.set(x.sdi, { il: x.il, nota: x.il === null ? null : nota, metodo: x.il === null ? null : metodo });
  }
  const ids = [...op.keys()];
  if (fuoriFb(ids).length) return male(403, "non autorizzato: " + fuoriFb(ids).slice(0, 3).join(", ") + " non e' di cibo o bevande");
  let scritte;
  try {
    scritte = await DB.transazione(p, async (cli) => {
      const t = await cli.query(
        `SELECT id_sdi, numero, to_char(data, 'YYYY-MM-DD') AS data, fornitore, netto_a_pagare, importo_totale
           FROM fattura WHERE tenant_id = $1 AND id_sdi = ANY($2::text[]) FOR UPDATE`, [tenant, ids]);
      const testata = new Map(t.rows.map(x => [x.id_sdi, x]));
      const mancano = ids.filter(s => !testata.has(s));
      if (mancano.length) throw new DB.Rifiuto(404, "fattura non trovata: " + mancano.slice(0, 5).join(", ")
        + (mancano.length > 5 ? " e altre " + (mancano.length - 5) : ""));
      /* a LOTTI: una richiesta puo' toccare 500 fatture e la funzione ha 20 secondi, quindi niente giri per fattura */
      await migraLegacy(cli, tenant, [...testata.values()]);
      const V = await versamentiMolti(cli, tenant, ids);
      const togli = [], muovi = [], aggiungi = [], tracce = [];
      for (const [s, o] of op) {
        const f = testata.get(s), etichetta = etichettaFattura(f), netto = nettoDi(f), vers = V.get(s), pagato = sommaVers(vers);
        /* «di nuovo da pagare»: si tolgono TUTTI i pagamenti della fattura */
        if (o.il === null) {
          if (!vers.length) continue;
          togli.push(s);
          tracce.push({ azione: "cancella", entita: "pagamento", chiave: s, etichetta, campi: { pagata: { da: statoTxt(vers, netto), a: "no" } } });
          continue;
        }
        const residuo = netto == null ? null : r2(netto - pagato);
        const pagataIntera = vers.length && (residuo == null || residuo <= TOL);
        /* gia' pagata per intero con UN solo pagamento: «pagate il» lo sposta a quella data (come prima di D-265) e ne tiene la nota */
        if (pagataIntera) {
          if (vers.length !== 1) continue;                                          // piu' pagamenti: si correggono uno per uno, non in blocco
          const cur = vers[0];
          if (cur.il === o.il && (cur.nota || null) === o.nota && (cur.metodo || null) === o.metodo) continue;
          muovi.push([cur.id, o.il, o.nota, o.metodo]);
          tracce.push({ azione: "modifica", entita: "pagamento", chiave: s, etichetta,
            campi: AUD.delta({ pagata: "sì, il " + dIT(cur.il), nota: cur.nota || null, metodo: cur.metodo ? METODO_TXT[cur.metodo] : null },
              { pagata: "sì, il " + dIT(o.il), nota: o.nota, metodo: o.metodo ? METODO_TXT[o.metodo] : null }) });
          continue;
        }
        /* altrimenti si salda il RESIDUO a quella data (una fattura pagata in parte si completa) */
        if (vers.length >= MAX_VERSAMENTI) throw new DB.Rifiuto(409, "troppi pagamenti sulla fattura " + (f.numero || s) + " (al massimo " + MAX_VERSAMENTI + ")");
        const importo = vers.length || netto > 0 ? residuo : 0;
        aggiungi.push([s, o.il, importo, o.nota, o.metodo]);
        const dopo = vers.concat([{ id: 0, il: o.il, importo, nota: o.nota, metodo: o.metodo }]);
        const campi = AUD.delta({ pagata: statoTxt(vers, netto), nota: null, metodo: null }, { pagata: statoTxt(dopo, netto), nota: o.nota, metodo: o.metodo ? METODO_TXT[o.metodo] : null }) || {};
        if (vers.length) campi.pagamento = { da: null, a: dIT(o.il) + " · " + eurIt(importo) };
        tracce.push({ azione: "crea", entita: "pagamento", chiave: s, etichetta, campi });
      }
      if (togli.length) await cli.query("DELETE FROM fattura_versamento WHERE tenant_id = $1 AND id_sdi = ANY($2::text[])", [tenant, togli]);
      if (muovi.length)
        await cli.query(
          `UPDATE fattura_versamento v SET pagata_il = x.il::date, nota = x.nota, metodo = x.metodo, fonte = 'manuale', chi = $6, quando = now()
             FROM unnest($2::bigint[], $3::text[], $4::text[], $5::text[]) AS x(id, il, nota, metodo) WHERE v.tenant_id = $1 AND v.id = x.id`,
          [tenant, muovi.map(m => m[0]), muovi.map(m => m[1]), muovi.map(m => m[2]), muovi.map(m => m[3]), acc.sess.utente]);
      if (aggiungi.length)
        await cli.query(
          `INSERT INTO fattura_versamento (tenant_id, id_sdi, pagata_il, importo, nota, metodo, fonte, chi, quando)
           SELECT $1, x.s, x.il::date, x.imp::numeric, x.nota, x.metodo, 'manuale', $7, now()
             FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[]) AS x(s, il, imp, nota, metodo)`,
          [tenant, aggiungi.map(m => m[0]), aggiungi.map(m => m[1]), aggiungi.map(m => String(m[2])), aggiungi.map(m => m[3]), aggiungi.map(m => m[4]), acc.sess.utente]);
      await AUD.scriviMolte(cli, tenant, acc.sess, tracce);
      const D = await versamentiMolti(cli, tenant, ids);
      return ids.map(s => statoDi(s, D.get(s), nettoDi(testata.get(s))));
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    console.error("fatture POST:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna fattura è stata cambiata");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritte }));
};

/* ------------------------------------------------------------------ D-265: i pagamenti di una fattura (anche parziali, in date diverse) */
const TOL = 0.005;                                          // mezzo centesimo: sotto, e' arrotondamento
const MAX_VERSAMENTI = 60;                                  // pagamenti per fattura
const AZIONI_VERSAMENTO = new Set(["versamento", "versamento-modifica", "versamento-togli"]);
const r2 = v => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const eurIt = v => r2(v).toFixed(2).replace(".", ",") + " €";
const etichettaFattura = f => "Fattura " + (f.numero || f.id_sdi) + " del " + dIT(f.data) + " · " + (f.fornitore || "fornitore n/d");
const vOut = x => ({ id: x.id == null ? null : Number(x.id), il: x.il, importo: Number(x.importo || 0), nota: x.nota || null, metodo: x.metodo || null,
  chi: x.chi || null, quando: x.quando || null, fonte: x.fonte || "manuale" });
/* L'importo da pagare, sempre positivo (una nota di credito si «compensa» dello stesso importo). Senza testata o senza importo: null. */
function nettoDi(f) {
  if (!f) return null;
  const v = f.netto_a_pagare != null ? Number(f.netto_a_pagare) : f.importo_totale != null ? Number(f.importo_totale) : null;
  return v == null || !isFinite(v) ? null : r2(Math.abs(v));
}
const sommaVers = vers => r2(vers.reduce((t, v) => t + Number(v.importo || 0), 0));
const ultimoVers = vers => vers.slice().sort((a, b) => (a.il < b.il ? -1 : a.il > b.il ? 1 : (a.id || 0) - (b.id || 0)))[vers.length - 1];
/* pagata PER INTERO: ha pagamenti e (senza importo noto) o il residuo e' zero */
const interaVers = (vers, netto) => vers.length > 0 && (netto == null || netto - sommaVers(vers) <= TOL);
/* «no» | «sì, il gg/mm/aaaa» (pagata per intero: vale l'ultimo pagamento) | «in parte: X di Y» */
function statoTxt(vers, netto) {
  if (!vers.length) return "no";
  if (interaVers(vers, netto)) return "sì, il " + dIT(ultimoVers(vers).il);
  return "in parte: " + eurIt(sommaVers(vers)) + " di " + eurIt(netto);
}
/* Un pagamento che arriva dal browser, ripulito (data, importo, nota, metodo). `importo` vuoto = saldo (tutto il residuo). Un errore dice cosa non va. */
function leggiVersamento(c) {
  if (c.azione === "versamento-togli") return {};
  if (!dataValida(c.il)) throw new Error("data di pagamento non valida (dal 2000 a oggi): " + String(c.il).slice(0, 20));
  let importo = null;
  if (c.importo != null && c.importo !== "") {
    if (typeof c.importo !== "number" || !isFinite(c.importo) || c.importo <= 0 || c.importo > 1e9) throw new Error("importo: un numero maggiore di zero");
    importo = r2(c.importo);
    if (importo <= 0) throw new Error("importo: un numero maggiore di zero");
  }
  let nota = null;
  if (c.nota != null) {
    if (typeof c.nota !== "string" || c.nota.length > 300 || /[\u0000-\u001f\u007f]/.test(c.nota)) throw new Error("nota non valida (al massimo 300 caratteri, su una riga)");
    nota = c.nota.trim().replace(/\s+/g, " ") || null;
  }
  let metodo = null;
  if (c.metodo != null && c.metodo !== "") {
    if (typeof c.metodo !== "string" || !METODI.includes(c.metodo)) throw new Error("metodo di pagamento non valido");
    metodo = c.metodo;
  }
  return { il: c.il, importo, nota, metodo };
}
/* La testata, bloccata: due pagamenti insieme sulla stessa fattura non si scavalcano nel calcolo del residuo. */
async function caricaFattura(cli, tenant, sdi) {
  const r = await cli.query(
    `SELECT id_sdi, numero, to_char(data, 'YYYY-MM-DD') AS data, fornitore, netto_a_pagare, importo_totale
       FROM fattura WHERE tenant_id = $1 AND id_sdi = $2 FOR UPDATE`, [tenant, sdi]);
  if (!r.rows.length) throw new DB.Rifiuto(404, "fattura non trovata: " + sdi);
  return r.rows[0];
}
/* I pagamenti di piu' fatture in UNA query: Map id_sdi → [pagamenti in ordine di data] (vuota se non ne ha). */
async function versamentiMolti(cli, tenant, ids) {
  const r = await cli.query(
    `SELECT id, id_sdi, to_char(pagata_il, 'YYYY-MM-DD') AS il, importo, nota, metodo, fonte, chi, quando FROM fattura_versamento
      WHERE tenant_id = $1 AND id_sdi = ANY($2::text[]) ORDER BY pagata_il, id`, [tenant, ids]);
  const m = new Map(ids.map(s => [s, []]));
  for (const x of r.rows) m.get(x.id_sdi).push(vOut(x));
  return m;
}
/* IL VECCHIO SEGNO «PAGATA» (una riga per fattura, D-141) diventa un pagamento per l'intero importo, alla prima scrittura che tocca quella fattura; poi la riga vecchia
   si toglie. Cosi' il codice di prima (che scrive ancora la tabella vecchia fino al redeploy) e quello nuovo convivono, e nessun segno si perde. A lotti. */
async function migraLegacy(cli, tenant, testate) {
  const ids = testate.map(f => f.id_sdi);
  if (!ids.length) return;
  let L;
  try {
    L = (await cli.query(
      `SELECT id_sdi, to_char(pagata_il, 'YYYY-MM-DD') AS il, nota, metodo, fonte, chi, quando FROM fattura_pagamento
        WHERE tenant_id = $1 AND id_sdi = ANY($2::text[]) FOR UPDATE`, [tenant, ids])).rows;
  } catch (e) { if (e && e.code === "42P01") return; throw e; }               // la tabella vecchia non c'e' (installazione nuova)
  if (!L.length) return;
  const gia = new Set((await cli.query("SELECT DISTINCT id_sdi FROM fattura_versamento WHERE tenant_id = $1 AND id_sdi = ANY($2::text[])", [tenant, L.map(x => x.id_sdi)])).rows.map(x => x.id_sdi));
  const da = L.filter(x => !gia.has(x.id_sdi)), per = new Map(testate.map(f => [f.id_sdi, f]));
  if (da.length)
    await cli.query(
      `INSERT INTO fattura_versamento (tenant_id, id_sdi, pagata_il, importo, nota, metodo, fonte, chi, quando)
       SELECT $1, x.s, x.il::date, x.imp::numeric, x.nota, x.metodo, x.fonte, x.chi, x.q::timestamptz
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[]) AS x(s, il, imp, nota, metodo, fonte, chi, q)`,
      [tenant, da.map(x => x.id_sdi), da.map(x => x.il), da.map(x => String(nettoDi(per.get(x.id_sdi)) || 0)), da.map(x => x.nota), da.map(x => x.metodo),
        da.map(x => x.fonte || "manuale"), da.map(x => x.chi), da.map(x => (x.quando ? new Date(x.quando).toISOString() : null))]);
  await cli.query("DELETE FROM fattura_pagamento WHERE tenant_id = $1 AND id_sdi = ANY($2::text[])", [tenant, L.map(x => x.id_sdi)]);
}
/* Cosa torna al browser per una fattura: i suoi pagamenti, e (per i browser rimasti alla versione di prima) il segno «pagata» com'era: la data dell'ultimo pagamento
   solo se la fattura e' pagata per intero. */
function statoDi(sdi, vers, netto) {
  if (!interaVers(vers, netto)) return { s: sdi, il: null, vers };
  const u = ultimoVers(vers);
  return { s: sdi, il: u.il, nota: u.nota, metodo: u.metodo, chi: u.chi, quando: u.quando, fonte: u.fonte, vers };
}

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", c => { d += c; if (d.length > 262144) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}
