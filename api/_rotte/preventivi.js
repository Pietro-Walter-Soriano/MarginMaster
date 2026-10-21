/* MEDUZA · /api/preventivi — richieste di prezzo ad altri fornitori (D-108).
 *
 * GET    → { locale, fornitori: [ {id, nome, whatsapp, email, note, modificato, modificato_da} ],
 *            richieste: [ {id, creato, creato_da, righe, intro, chiusura,
 *                          invii: [ {id, fornitore_id, fornitore, canale, recapito, aperto, aperto_da,
 *                                    inviata, segnata, segnata_da} ]} ] }
 *        la rubrica intera e le ultime 50 richieste, piu' recenti prima.
 * POST   body { azione: "fornitore", id?, nome, whatsapp, email, note }   → { ok, fornitore }
 *        crea (senza id) o modifica una voce della rubrica.
 * POST   body { azione: "invio", fornitore, canale, richiesta? | righe + intro + chiusura }
 *        → { ok, richiesta, invio }
 *        registra che la lista e' stata aperta in WhatsApp o nella posta per quel fornitore, come
 *        «non inviata». Senza `richiesta` la richiesta nasce qui, con le sue righe; con `richiesta`
 *        l'invio si appende.
 * POST   body { azione: "segna", invio, inviata: true|false }   → { ok, invio }
 *        «inviata» la segna a mano chi ha mandato davvero il messaggio (D-109).
 * DELETE ?fornitore=<id>  → { ok }   toglie una voce della rubrica (gli invii fatti restano).
 * DELETE ?richiesta=<id>  → { ok }   toglie una richiesta dallo storico, coi suoi invii.
 *
 * IL GESTIONALE NON SPEDISCE NIENTE. Il messaggio lo apre il browser di chi invia (wa.me,
 * mailto:) e lo manda lui: nessuna credenziale di posta o di WhatsApp sta sul server, e nessun
 * messaggio parte a nome del locale senza che una persona prema «invia». Qui si tiene la rubrica e
 * si registra cosa e' stato aperto, per chi e quando.
 *
 * Permesso (D-072): "preventivi" per leggere e scrivere (dipende da "contabili": la lista nasce
 * dagli articoli comprati). Ogni scrittura lascia la sua riga di audit nella stessa transazione
 * (D-074). Il tenant e' quello del deploy, mai la query.
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");

const MAX_RIGHE = 300, MAX_STORICO = 50;
const CANALI = { whatsapp: "WhatsApp", email: "e-mail" };
const CTRL = /[\u0000-\u001f\u007f]/;
const CTRL_RIGHE = /[\u0000-\u0009\u000b-\u001f\u007f]/;   // l'a capo si', il resto no

/* Testo corto su una riga: obbligatorio o no, con il suo limite. Ritorna l'errore o null. */
function testo(v, nome, max, obbl) {
  if (v == null || v === "") return obbl ? nome + " obbligatorio" : null;
  if (typeof v !== "string") return nome + ": deve essere un testo";
  if (obbl && !v.trim()) return nome + " obbligatorio";
  if (v.length > max) return nome + ": massimo " + max + " caratteri";
  if (CTRL.test(v)) return nome + ": caratteri non ammessi";
  return null;
}
/* Il numero come lo scrive una persona (+39 333 123 4567, 0039-333…, 333/1234567): solo cifre,
   spazi e + ( ) . / -, e fra 6 e 15 cifre (E.164 arriva a 15). La forma per wa.me la fa il client. */
function numeroValido(v) {
  if (!/^[+\d\s().\/-]+$/.test(v)) return false;
  const c = v.replace(/\D/g, "").length;
  return c >= 6 && c <= 15;
}
const EMAIL = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/;

/** La voce di rubrica ripulita, o { errore }. */
function fornitoreDa(c) {
  const nome = typeof c.nome === "string" ? c.nome.trim().replace(/\s+/g, " ") : c.nome;
  const wa = typeof c.whatsapp === "string" ? c.whatsapp.trim() : c.whatsapp;
  const em = typeof c.email === "string" ? c.email.trim() : c.email;
  const note = typeof c.note === "string" ? c.note.trim() : c.note;
  const e = testo(nome, "nome", 120, true) || testo(wa, "WhatsApp", 30, false)
    || testo(em, "e-mail", 200, false) || testo(note, "note", 300, false);
  if (e) return { errore: e };
  if (wa && !numeroValido(wa)) return { errore: "numero WhatsApp non valido: servono da 6 a 15 cifre" };
  if (em && !EMAIL.test(em)) return { errore: "indirizzo e-mail non valido" };
  if (!wa && !em) return { errore: "serve almeno un recapito: un numero WhatsApp o un'e-mail" };
  return { nome, whatsapp: wa || null, email: em || null, note: note || null };
}

/** Le righe della lista ripulite, o { errore }. Lista chiusa di chiavi: quello che non e' qui
 *  non entra nel database. */
function righeDa(rr) {
  if (!Array.isArray(rr) || !rr.length) return { errore: "la lista dei prodotti e' vuota" };
  if (rr.length > MAX_RIGHE) return { errore: "troppi prodotti in una richiesta (massimo " + MAX_RIGHE + ")" };
  const out = [];
  for (let i = 0; i < rr.length; i++) {
    const r = rr[i], n = "riga " + (i + 1) + ": ";
    if (!r || typeof r !== "object" || Array.isArray(r)) return { errore: n + "non valida" };
    const prodotto = typeof r.prodotto === "string" ? r.prodotto.trim() : r.prodotto;
    const e = testo(prodotto, "prodotto", 200, true) || testo(r.k, "chiave", 300, false)
      || testo(r.qta, "quantità", 30, false) || testo(r.unita, "unità", 20, false)
      || testo(r.nota, "nota", 300, false);
    if (e) return { errore: n + e };
    const x = { prodotto };
    if (r.k) x.k = r.k;
    if (r.qta && r.qta.trim()) x.qta = r.qta.trim();
    if (r.unita && r.unita.trim()) x.unita = r.unita.trim();
    if (r.nota && r.nota.trim()) x.nota = r.nota.trim();
    if (r.rif != null) {
      const f = r.rif;
      if (typeof f !== "object" || Array.isArray(f) || !(typeof f.p === "number" && isFinite(f.p))
        || testo(f.u, "u", 20, false) || testo(f.f, "f", 200, false) || testo(f.d, "d", 10, false))
        return { errore: n + "prezzo di riferimento non valido" };
      x.rif = { p: f.p };
      if (f.u) x.rif.u = f.u;
      if (f.f) x.rif.f = f.f;
      if (f.d) x.rif.d = f.d;
    }
    out.push(x);
  }
  return { righe: out };
}
function testoLungo(v, nome) {
  if (v == null) return null;
  if (typeof v !== "string") return nome + ": deve essere un testo";
  if (v.length > 4000) return nome + ": massimo 4000 caratteri";
  if (CTRL_RIGHE.test(v)) return nome + ": caratteri non ammessi";
  return null;
}

const idDi = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const fornOut = x => ({ id: Number(x.id), nome: x.nome, whatsapp: x.whatsapp, email: x.email, note: x.note,
  modificato: x.modificato, modificato_da: x.modificato_da });
/* `aperto` e' la colonna `inviato` (nome del 09/10): quando si e' aperto WhatsApp o la posta. Se il
   messaggio e' partito lo dice `inviata`, che si segna a mano (D-109). */
const COL_INVIO = "id, richiesta_id, fornitore_id, fornitore, canale, recapito, inviato, inviato_da, inviata, segnata, segnata_da";
const invioOut = x => ({ id: Number(x.id), richiesta_id: Number(x.richiesta_id),
  fornitore_id: x.fornitore_id == null ? null : Number(x.fornitore_id), fornitore: x.fornitore,
  canale: x.canale, recapito: x.recapito, aperto: x.inviato, aperto_da: x.inviato_da,
  inviata: x.inviata === true, segnata: x.segnata || null, segnata_da: x.segnata_da || null });
const richOut = x => ({ id: Number(x.id), creato: x.creato, creato_da: x.creato_da, righe: x.righe,
  intro: x.intro, chiusura: x.chiusura, invii: [] });
/* L'elenco dei prodotti nell'audit: leggibile da una riga, tagliato da AUD se lungo. */
const elencoProdotti = rr => rr.map(r => r.prodotto + (r.qta ? " " + r.qta + (r.unita ? " " + r.unita : "") : "")).join(", ");

module.exports = async function preventivi(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };

  const metodi = ["GET", "HEAD", "POST", "DELETE"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "preventivi");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;   // locale attivo della sessione (D-165), mai la query
  const u = new URL(req.url, "http://x");

  /* ---- GET: rubrica e storico ---- */
  if (req.method === "GET" || req.method === "HEAD") {
    const fuori = { locale: null, fornitori: [], richieste: [] };
    try {
      const t = await p.query("SELECT nome FROM tenant WHERE tenant_id = $1", [tenant]);
      fuori.locale = t.rowCount ? t.rows[0].nome : null;
      const rf = await p.query(
        `SELECT id, nome, whatsapp, email, note, modificato, modificato_da
           FROM preventivo_fornitore WHERE tenant_id = $1 ORDER BY lower(nome), id`, [tenant]);
      fuori.fornitori = rf.rows.map(fornOut);
      const rr = await p.query(
        `SELECT id, creato, creato_da, righe, intro, chiusura
           FROM preventivo_richiesta WHERE tenant_id = $1 ORDER BY creato DESC, id DESC LIMIT $2`,
        [tenant, MAX_STORICO]);
      fuori.richieste = rr.rows.map(richOut);
      if (fuori.richieste.length) {
        const per = new Map(fuori.richieste.map(x => [x.id, x]));
        const ri = await p.query(
          `SELECT ${COL_INVIO}
             FROM preventivo_invio WHERE tenant_id = $1 AND richiesta_id = ANY($2::bigint[])
            ORDER BY inviato, id`, [tenant, [...per.keys()]]);
        for (const x of ri.rows) { const r = per.get(Number(x.richiesta_id)); if (r) r.invii.push(invioOut(x)); }
      }
    } catch (e) {
      console.error("preventivi GET:", e && e.message);
      return male(502, "database non raggiungibile");
    }
    res.statusCode = 200;
    if (req.method === "HEAD") return res.end();
    return res.end(JSON.stringify(fuori));
  }

  /* ---- DELETE: una voce della rubrica o una richiesta ---- */
  if (req.method === "DELETE") {
    const idF = idDi(u.searchParams.get("fornitore")), idR = idDi(u.searchParams.get("richiesta"));
    if (!idF === !idR) return male(400, "serve 'fornitore' o 'richiesta' (un id)");
    try {
      await DB.transazione(p, async (cli) => {
        if (idF) {
          const r = await cli.query("DELETE FROM preventivo_fornitore WHERE tenant_id=$1 AND id=$2 RETURNING nome",
            [tenant, idF]);
          if (!r.rowCount) throw new DB.Rifiuto(404, "fornitore non trovato: forse è stato tolto da un altro dispositivo");
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "fornitore_preventivo",
            chiave: "fornitore:" + idF, etichetta: r.rows[0].nome, campi: null });
        } else {
          const r = await cli.query("DELETE FROM preventivo_richiesta WHERE tenant_id=$1 AND id=$2 RETURNING righe",
            [tenant, idR]);
          if (!r.rowCount) throw new DB.Rifiuto(404, "richiesta non trovata: forse è stata tolta da un altro dispositivo");
          const n = Array.isArray(r.rows[0].righe) ? r.rows[0].righe.length : 0;
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "preventivo",
            chiave: "richiesta:" + idR, etichetta: "Richiesta di preventivo n. " + idR + " · " + n + (n === 1 ? " prodotto" : " prodotti"),
            campi: null });
        }
      });
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      console.error("preventivi DELETE:", e && e.message);
      return male(502, "cancellazione non riuscita: è ancora lì");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true }));
  }

  /* ---- POST ---- */
  /* JSON obbligatorio, come /api/accessi: un form di un altro sito non puo' mandarlo senza un
     preflight che il server non concede, quindi non puo' scrivere nella rubrica col cookie di chi
     e' entrato. */
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || "")))
    return male(415, "serve Content-Type: application/json");
  let corpo;
  try { corpo = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return male(400, "body non valido");

  if (corpo.azione === "fornitore") {
    const id = corpo.id == null ? null : idDi(corpo.id);
    if (corpo.id != null && !id) return male(400, "'id' non valido");
    const f = fornitoreDa(corpo);
    if (f.errore) return male(400, f.errore);
    let riga;
    try {
      riga = await DB.transazione(p, async (cli) => {
        const doppio = await cli.query(
          "SELECT id FROM preventivo_fornitore WHERE tenant_id=$1 AND lower(nome)=lower($2) AND ($3::bigint IS NULL OR id <> $3)",
          [tenant, f.nome, id]);
        if (doppio.rowCount) throw new DB.Rifiuto(409, "nella rubrica c'è già un fornitore con questo nome");
        let prima = null, x;
        if (id) {
          const cur = await cli.query(
            "SELECT nome, whatsapp, email, note FROM preventivo_fornitore WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenant, id]);
          if (!cur.rowCount) throw new DB.Rifiuto(404, "fornitore non trovato: forse è stato tolto da un altro dispositivo");
          prima = cur.rows[0];
          x = (await cli.query(
            `UPDATE preventivo_fornitore SET nome=$3, whatsapp=$4, email=$5, note=$6,
                    modificato=clock_timestamp(), modificato_da=$7
              WHERE tenant_id=$1 AND id=$2
              RETURNING id, nome, whatsapp, email, note, modificato, modificato_da`,
            [tenant, id, f.nome, f.whatsapp, f.email, f.note, acc.sess.utente])).rows[0];
        } else {
          x = (await cli.query(
            `INSERT INTO preventivo_fornitore (tenant_id, nome, whatsapp, email, note, modificato_da)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id, nome, whatsapp, email, note, modificato, modificato_da`,
            [tenant, f.nome, f.whatsapp, f.email, f.note, acc.sess.utente])).rows[0];
        }
        const diff = AUD.delta(prima, { nome: f.nome, whatsapp: f.whatsapp, email: f.email, note: f.note });
        if (diff || !id)
          await AUD.scrivi(cli, tenant, acc.sess, { azione: id ? "modifica" : "crea", entita: "fornitore_preventivo",
            chiave: "fornitore:" + x.id, etichetta: f.nome, campi: diff });
        return x;
      });
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      /* due salvataggi dello stesso nome nello stesso istante: il controllo sopra non li vede,
         l'indice unico si' */
      if (e && e.code === "23505") return male(409, "nella rubrica c'è già un fornitore con questo nome");
      console.error("preventivi POST fornitore:", e && e.message);
      return male(502, "salvataggio non riuscito: la rubrica non è cambiata");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, fornitore: fornOut(riga) }));
  }

  if (corpo.azione === "invio") {
    const idF = idDi(corpo.fornitore);
    if (!idF) return male(400, "'fornitore' obbligatorio (un id della rubrica)");
    if (!Object.prototype.hasOwnProperty.call(CANALI, corpo.canale)) return male(400, "canale: whatsapp o email");
    const idR = corpo.richiesta == null ? null : idDi(corpo.richiesta);
    if (corpo.richiesta != null && !idR) return male(400, "'richiesta' non valida");
    let nuova = null;
    if (!idR) {
      const rr = righeDa(corpo.righe);
      if (rr.errore) return male(400, rr.errore);
      const e = testoLungo(corpo.intro, "testo d'apertura") || testoLungo(corpo.chiusura, "testo di chiusura");
      if (e) return male(400, e);
      nuova = { righe: rr.righe, intro: corpo.intro || "", chiusura: corpo.chiusura || "" };
    }
    let esito;
    try {
      esito = await DB.transazione(p, async (cli) => {
        const fr = await cli.query("SELECT nome, whatsapp, email FROM preventivo_fornitore WHERE tenant_id=$1 AND id=$2",
          [tenant, idF]);
        if (!fr.rowCount) throw new DB.Rifiuto(404, "fornitore non trovato: forse è stato tolto da un altro dispositivo");
        const forn = fr.rows[0];
        const recapito = corpo.canale === "whatsapp" ? forn.whatsapp : forn.email;
        if (!recapito) throw new DB.Rifiuto(400, forn.nome + " non ha "
          + (corpo.canale === "whatsapp" ? "un numero WhatsApp" : "un'e-mail") + " in rubrica");
        let rich;
        if (idR) {
          const r = await cli.query(
            "SELECT id, creato, creato_da, righe, intro, chiusura FROM preventivo_richiesta WHERE tenant_id=$1 AND id=$2",
            [tenant, idR]);
          if (!r.rowCount) throw new DB.Rifiuto(404, "richiesta non trovata: forse è stata tolta da un altro dispositivo");
          rich = r.rows[0];
        } else {
          rich = (await cli.query(
            `INSERT INTO preventivo_richiesta (tenant_id, righe, intro, chiusura, creato_da)
             VALUES ($1, $2::jsonb, $3, $4, $5) RETURNING id, creato, creato_da, righe, intro, chiusura`,
            [tenant, JSON.stringify(nuova.righe), nuova.intro, nuova.chiusura, acc.sess.utente])).rows[0];
          const n = nuova.righe.length;
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "crea", entita: "preventivo",
            chiave: "richiesta:" + rich.id, etichetta: "Richiesta di preventivo n. " + rich.id + " · " + n + (n === 1 ? " prodotto" : " prodotti"),
            campi: AUD.delta(null, { prodotti: elencoProdotti(nuova.righe) }) });
        }
        const inv = (await cli.query(
          `INSERT INTO preventivo_invio (tenant_id, richiesta_id, fornitore_id, fornitore, canale, recapito, inviato_da)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING ${COL_INVIO}`,
          [tenant, rich.id, idF, forn.nome, corpo.canale, recapito, acc.sess.utente])).rows[0];
        await AUD.scrivi(cli, tenant, acc.sess, { azione: "crea", entita: "preventivo",
          chiave: "richiesta:" + rich.id,
          etichetta: "Richiesta di preventivo n. " + rich.id + " a " + forn.nome + " via " + CANALI[corpo.canale],
          campi: AUD.delta(null, { fornitore: forn.nome, canale: CANALI[corpo.canale], recapito }) });
        return { rich, inv };
      });
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      console.error("preventivi POST invio:", e && e.message);
      return male(502, "invio non registrato: il database non ha risposto");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, richiesta: richOut(esito.rich), invio: invioOut(esito.inv) }));
  }

  if (corpo.azione === "segna") {
    const idI = idDi(corpo.invio);
    if (!idI) return male(400, "'invio' obbligatorio (un id)");
    if (typeof corpo.inviata !== "boolean") return male(400, "'inviata' deve essere true o false");
    let x;
    try {
      x = await DB.transazione(p, async (cli) => {
        const cur = await cli.query(`SELECT ${COL_INVIO} FROM preventivo_invio WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenant, idI]);
        if (!cur.rowCount) throw new DB.Rifiuto(404, "invio non trovato: forse la richiesta è stata tolta da un altro dispositivo");
        const prima = cur.rows[0];
        /* uguale a com'e': niente da scrivere, ne' nella riga ne' nell'audit */
        if (prima.inviata === corpo.inviata) return prima;
        const dopo = (await cli.query(
          `UPDATE preventivo_invio SET inviata=$3, segnata=clock_timestamp(), segnata_da=$4
            WHERE tenant_id=$1 AND id=$2 RETURNING ${COL_INVIO}`, [tenant, idI, corpo.inviata, acc.sess.utente])).rows[0];
        await AUD.scrivi(cli, tenant, acc.sess, { azione: "modifica", entita: "preventivo",
          chiave: "richiesta:" + prima.richiesta_id,
          etichetta: "Richiesta di preventivo n. " + prima.richiesta_id + " a " + prima.fornitore + " via " + (CANALI[prima.canale] || prima.canale),
          campi: AUD.delta({ inviata: prima.inviata }, { inviata: corpo.inviata }) });
        return dopo;
      });
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      console.error("preventivi POST segna:", e && e.message);
      return male(502, "non salvato: il database non ha risposto");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, invio: invioOut(x) }));
  }

  return male(400, "azione sconosciuta: fornitore, invio o segna");
};

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "";
    /* 300 righe con nota e prezzo di riferimento stanno sotto i 200 KB. Oltre si risponde
       subito: dopo destroy() «end» non arriva, e la promessa resterebbe appesa. */
    req.on("data", c => { d += c; if (d.length > 262144) { req.destroy(); ko(new Error("body troppo grande")); } });
    req.on("end", () => ok(d));
    req.on("error", ko);
  });
}

module.exports.fornitoreDa = fornitoreDa;
module.exports.righeDa = righeDa;
module.exports.numeroValido = numeroValido;
