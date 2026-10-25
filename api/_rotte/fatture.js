/* MEDUZA · /api/fatture — l'archivio delle fatture e il segno «pagata» (D-141).
 *
 *   GET  → { fatture: [ {s, n, d, r, t, f, p, nc, ne, to, ri, c, sc, im, iv, nr, doc, al}, … ],
 *            pagate: [ {s, il, nota, chi, quando}, … ], pag_ok, puo_segnare, oggi }
 *   POST { pagate: [ { sdi, il: "AAAA-MM-GG" | null, nota? }, … ] }   il = null → di nuovo da pagare
 *        → { ok, scritte: [ {s, il, nota, chi, quando} | {s, il: null} ] }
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
const pagOut = x => ({ s: x.id_sdi, il: x.il, nota: x.nota || null, metodo: x.metodo || null, chi: x.chi || null, quando: x.quando || null, fonte: x.fonte || "manuale" });

module.exports = async function fatture(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Vary", "Cookie, Accept-Encoding");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };

  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "contabili");
  if (!acc.sess) return male(acc.codice, acc.errore);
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
    /* I segni «pagata» a parte e tolleranti: finche' il Pi non applica lo schema la tabella non
       c'e', e l'archivio si deve vedere lo stesso (senza segni, e lo dice). */
    let pagate = [], pag_ok = true;
    try {
      const r = await p.query(
        `SELECT id_sdi, to_char(pagata_il, 'YYYY-MM-DD') AS il, nota, metodo, fonte, chi, quando
           FROM fattura_pagamento WHERE tenant_id = $1`, [tenant]);
      pagate = r.rows.map(pagOut);
    } catch (e) {
      console.error("fatture GET fattura_pagamento:", e && e.message);
      pag_ok = false;
    }
    const fuori = {
      fatture: righe.map(x => ({
        s: x.id_sdi, n: x.numero || null, d: x.data, r: x.ricevuta || null, t: x.tipo_documento || null,
        f: x.fornitore || null, p: x.piva || null, nc: !!x.e_nota_credito,
        ne: n2(x.netto_a_pagare), to: n2(x.importo_totale), ri: n2(x.ritenuta) || 0,
        c: x.causale || null, sc: x.scadenza || null,
        im: n2(x.imp), iv: n2(x.iva), nr: x.n || 0, doc: !!x.doc, al: Number(x.al) || 0,
      })),
      pagate, pag_ok, puo_segnare: P.puo(acc.sess, "pagamenti"), oggi: oggi(),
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

  /* ---- POST: segnare pagate o di nuovo da pagare ---- */
  if (!P.puo(acc.sess, "pagamenti"))
    return male(403, "non autorizzato: il tuo livello non puo' segnare le fatture pagate");
  /* JSON obbligatorio, come le altre scritture: un form di un altro sito non lo manda senza un
     preflight che il server non concede. */
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || "")))
    return male(415, "serve Content-Type: application/json");
  let corpo;
  try { corpo = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return male(400, "body non valido");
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
  let scritte;
  try {
    scritte = await DB.transazione(p, async (cli) => {
      const t = await cli.query(
        `SELECT id_sdi, numero, to_char(data, 'YYYY-MM-DD') AS data, fornitore
           FROM fattura WHERE tenant_id = $1 AND id_sdi = ANY($2::text[])`, [tenant, ids]);
      const testata = new Map(t.rows.map(x => [x.id_sdi, x]));
      const mancano = ids.filter(s => !testata.has(s));
      if (mancano.length) throw new DB.Rifiuto(404, "fattura non trovata: " + mancano.slice(0, 5).join(", ")
        + (mancano.length > 5 ? " e altre " + (mancano.length - 5) : ""));
      const c = await cli.query(
        `SELECT id_sdi, to_char(pagata_il, 'YYYY-MM-DD') AS il, nota, metodo FROM fattura_pagamento
          WHERE tenant_id = $1 AND id_sdi = ANY($2::text[]) FOR UPDATE`, [tenant, ids]);
      const prima = new Map(c.rows.map(x => [x.id_sdi, x]));
      const togli = [], metti = [], tracce = [];
      for (const [s, o] of op) {
        const v = prima.get(s) || null;
        const f = testata.get(s);
        const etichetta = "Fattura " + (f.numero || s) + " del " + dIT(f.data) + " · " + (f.fornitore || "fornitore n/d");
        if (o.il === null) {
          if (!v) continue;
          togli.push(s);
          tracce.push({ azione: "cancella", entita: "pagamento", chiave: s, etichetta,
            campi: { pagata: { da: "sì, il " + dIT(v.il), a: "no" } } });
          continue;
        }
        if (v && v.il === o.il && (v.nota || null) === o.nota && (v.metodo || null) === o.metodo) continue;
        metti.push([s, o.il, o.nota, o.metodo]);
        const campi = AUD.delta(v ? { pagata: "sì, il " + dIT(v.il), nota: v.nota || null, metodo: v.metodo ? METODO_TXT[v.metodo] : null } : { pagata: "no", nota: null, metodo: null },
          { pagata: "sì, il " + dIT(o.il), nota: o.nota, metodo: o.metodo ? METODO_TXT[o.metodo] : null });
        tracce.push({ azione: v ? "modifica" : "crea", entita: "pagamento", chiave: s, etichetta, campi });
      }
      if (togli.length)
        await cli.query("DELETE FROM fattura_pagamento WHERE tenant_id = $1 AND id_sdi = ANY($2::text[])", [tenant, togli]);
      if (metti.length)
        await cli.query(
          `INSERT INTO fattura_pagamento (tenant_id, id_sdi, pagata_il, nota, metodo, fonte, chi, quando)
           SELECT $1, x.s, x.il::date, x.nota, x.metodo, 'manuale', $6, now()
             FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) AS x(s, il, nota, metodo)
           ON CONFLICT (tenant_id, id_sdi) DO UPDATE
             SET pagata_il = EXCLUDED.pagata_il, nota = EXCLUDED.nota, metodo = EXCLUDED.metodo, fonte = 'manuale', chi = EXCLUDED.chi, quando = now()`,
          [tenant, metti.map(m => m[0]), metti.map(m => m[1]), metti.map(m => m[2]), metti.map(m => m[3]), acc.sess.utente]);
      await AUD.scriviMolte(cli, tenant, acc.sess, tracce);
      const d = await cli.query(
        `SELECT id_sdi, to_char(pagata_il, 'YYYY-MM-DD') AS il, nota, metodo, fonte, chi, quando FROM fattura_pagamento
          WHERE tenant_id = $1 AND id_sdi = ANY($2::text[])`, [tenant, ids]);
      const dopo = new Map(d.rows.map(x => [x.id_sdi, x]));
      return ids.map(s => dopo.has(s) ? pagOut(dopo.get(s)) : { s, il: null });
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    console.error("fatture POST:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna fattura è stata cambiata");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritte }));
};

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", c => { d += c; if (d.length > 262144) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}
