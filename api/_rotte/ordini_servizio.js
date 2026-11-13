/* MEDUZA · /api/ordini_servizio — gli ORDINI DI SERVIZIO (D-243): i menù delle feste contrattualizzate, letti dalla cucina.
 *
 *   GET [?id=N] → { schema_ok, puo: {modifica, spesa, economia}, ordini: [ {id, data, titolo, cliente, stato, ospiti_contratto, ospiti, menu, nota,
 *                   prezzo_persona*, spesa_ospiti**, spesa_il**, n_righe**, n_confermate**, speso**, modificato, modificato_da} ], spesa?: {id, righe: […]}** }
 *        *  solo il livello 1 (permesso «accessi»): il costo a persona. Agli altri il campo NON ESISTE nella risposta.
 *        ** solo con «servizio_spesa»: la lista della spesa e quanto e' stato speso.
 *   POST { azione: "ordine", id?, data, titolo, cliente?, stato?, ospiti_contratto, ospiti, prezzo_persona?, menu, nota? }   crea (senza id) o modifica
 *   POST { azione: "ordine-stato", id, stato }                 il passaggio rapido (confermata → svolta → annullata)
 *   POST { azione: "ordine-elimina", id }                      solo se nessun acquisto e' stato confermato (altrimenti si annulla)
 *   POST { azione: "spesa-genera", id, ospiti, righe }         la lista della spesa, calcolata dal browser dalle distinte del Food cost × i partecipanti
 *   POST { azione: "spesa-flag", id, righe: [ids] | tutte: true, confermata }   conferma (o ritira) l'acquisto di una riga, in tutto o in parte
 *        → { ok, …lo stato di GET, spesa? }
 *
 * PERMESSI (D-243). `servizio` legge (la cucina: menu, persone, note); `servizio_modifica` scrive gli ordini; `servizio_spesa` genera la lista, vede i costi e
 * conferma gli acquisti (dipende dal Food cost, che a sua volta dipende dai dati contabili: i costi nascono dai prezzi di fattura); il COSTO A PERSONA, i
 * totali e le statistiche sono del solo livello 1. Il server toglie `prezzo_persona` dalla risposta a chiunque altro e non lo scrive se non e' il livello 1:
 * il browser nasconde, il server decide.
 *
 * LA LISTA DELLA SPESA. Il browser calcola quantita' e costi dalle distinte (stessi conti del Food cost: scarto, unita', prezzi dell'ultima fattura) e le manda
 * qui; il server ricontrolla forma e limiti ma NON ricalcola i prezzi (non li ha: le unita' si leggono dal browser). Rigenerare non butta cio' che e' gia'
 * confermato: resta com'e' e si aggiunge solo la differenza (arrivano 10 persone in piu': si compra il 10% in piu'). Il costo di una riga confermata resta
 * quello del momento: e' la spesa vera di quella festa, anche se domani il prezzo cambia.
 *
 * Ogni scrittura lascia la sua riga di registro (audit) nella STESSA transazione e la copia per il ripristino dal trigger (D-202). Il tenant e' quello della
 * sessione (D-165). Senza le tabelle (schema non ancora applicato dal Pi) GET risponde 200 con `schema_ok: false` e la scrittura 503.
 */
"use strict";
const A = require("../_lib/auth.js");
const P = require("../_lib/permessi.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const SV = require("../../src/ordini_servizio.js");

const MAX_ORDINI = 3000;
const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const dIT = s => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "");
const eur = v => String(Number(v).toFixed(2)).replace(".", ",") + " €";

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "";
    req.on("data", c => { d += c; if (d.length > 262144) { req.destroy(); ko(new Error("troppo grande")); } });
    req.on("end", () => ok(d));
    req.on("error", ko);
  });
}

/* cosa puo' fare chi chiede: tutto si decide qui, dal permesso, mai da cio' che il browser dichiara */
const chi = sess => ({ modifica: P.puo(sess, "servizio_modifica"), spesa: P.puo(sess, "servizio_spesa"), economia: P.puo(sess, "accessi") });

async function leggiStato(db, tenant, sess, idDettaglio) {
  const w = chi(sess);
  const r = await db.query(
    `SELECT o.id, to_char(o.data,'YYYY-MM-DD') AS data, o.titolo, o.cliente, o.stato, o.ospiti_contratto, o.ospiti, o.prezzo_persona, o.menu, o.nota,
            o.spesa_ospiti, o.spesa_il, o.modificato, o.modificato_da, o.creato_da,
            (SELECT count(*) FROM servizio_spesa s WHERE s.tenant_id = o.tenant_id AND s.servizio_id = o.id) AS n_righe,
            (SELECT count(*) FROM servizio_spesa s WHERE s.tenant_id = o.tenant_id AND s.servizio_id = o.id AND s.confermata) AS n_confermate,
            (SELECT count(*) FROM servizio_spesa s WHERE s.tenant_id = o.tenant_id AND s.servizio_id = o.id AND s.confermata AND s.costo IS NULL) AS n_senza_costo,
            (SELECT COALESCE(sum(s.costo), 0) FROM servizio_spesa s WHERE s.tenant_id = o.tenant_id AND s.servizio_id = o.id AND s.confermata) AS speso
       FROM ordine_servizio o WHERE o.tenant_id = $1 ORDER BY o.data DESC, o.id DESC LIMIT ${MAX_ORDINI}`, [tenant]);
  const ordini = r.rows.map(x => {
    const o = { id: Number(x.id), data: x.data, titolo: x.titolo, cliente: x.cliente, stato: x.stato, ospiti_contratto: Number(x.ospiti_contratto), ospiti: Number(x.ospiti),
      menu: Array.isArray(x.menu) ? x.menu : [], nota: x.nota, modificato: x.modificato, modificato_da: x.modificato_da };
    if (w.economia) o.prezzo_persona = x.prezzo_persona == null ? null : Number(x.prezzo_persona);
    if (w.spesa) {
      o.spesa_ospiti = x.spesa_ospiti == null ? null : Number(x.spesa_ospiti); o.spesa_il = x.spesa_il;
      o.n_righe = Number(x.n_righe); o.n_confermate = Number(x.n_confermate); o.n_senza_costo = Number(x.n_senza_costo); o.speso = SV.r2(Number(x.speso));
    }
    return o;
  });
  const out = { schema_ok: true, puo: w, ordini };
  if (w.spesa && idDettaglio != null) {
    const s = await db.query(
      `SELECT id, descrizione, fornitore, unita, quantita, costo, per, confermata, confermata_il, confermata_da
         FROM servizio_spesa WHERE tenant_id = $1 AND servizio_id = $2 ORDER BY fornitore, descrizione, id`, [tenant, idDettaglio]);
    out.spesa = { id: Number(idDettaglio), righe: s.rows.map(x => ({ id: Number(x.id), descrizione: x.descrizione, fornitore: x.fornitore, unita: x.unita, quantita: Number(x.quantita),
      costo: x.costo == null ? null : Number(x.costo), per: x.per, confermata: x.confermata === true, confermata_il: x.confermata_il, confermata_da: x.confermata_da })) };
  }
  return out;
}

const etichettaDi = o => o.titolo + " · " + dIT(o.data);
/* l'ordine com'e' scritto, per il registro: i soli campi che si leggono */
const comeScritto = (o, economia) => {
  const x = { data: dIT(o.data), titolo: o.titolo, cliente: o.cliente, stato: SV.NOME_STATO[o.stato] || o.stato, contratto: o.ospiti_contratto, partecipanti: o.ospiti,
    menu: SV.menuTesto(o.menu), note: o.nota };
  if (economia) x.prezzo = o.prezzo_persona == null ? null : eur(o.prezzo_persona);
  return x;
};
async function carica(cli, tenant, id, blocca) {
  const r = (await cli.query(
    `SELECT id, to_char(data,'YYYY-MM-DD') AS data, titolo, cliente, stato, ospiti_contratto, ospiti, prezzo_persona, menu, nota, spesa_ospiti
       FROM ordine_servizio WHERE tenant_id = $1 AND id = $2${blocca ? " FOR UPDATE" : ""}`, [tenant, id])).rows[0];
  if (!r) throw new DB.Rifiuto(404, "ordine di servizio non trovato");
  return Object.assign({}, r, { id: Number(r.id), ospiti_contratto: Number(r.ospiti_contratto), ospiti: Number(r.ospiti), spesa_ospiti: r.spesa_ospiti == null ? null : Number(r.spesa_ospiti),
    prezzo_persona: r.prezzo_persona == null ? null : Number(r.prezzo_persona), menu: Array.isArray(r.menu) ? r.menu : [] });
}
const idValido = v => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new DB.Rifiuto(400, "ordine non valido"); return n; };

async function ordine(cli, tenant, sess, c, w) {
  if (!w.modifica) throw new DB.Rifiuto(403, "non autorizzato: serve il permesso «Ordini di servizio — compilare»");
  const v = SV.valida(c, { prezzo: w.economia });
  if (v.errore) throw new DB.Rifiuto(400, v.errore);
  const x = v.ordine;
  if (c.id == null) {
    const n = Number((await cli.query("SELECT count(*)::int AS n FROM ordine_servizio WHERE tenant_id=$1", [tenant])).rows[0].n);
    if (n >= MAX_ORDINI) throw new DB.Rifiuto(400, "troppi ordini di servizio (al massimo " + MAX_ORDINI + "): elimina i più vecchi");
    const r = await cli.query(
      `INSERT INTO ordine_servizio (tenant_id, data, titolo, cliente, stato, ospiti_contratto, ospiti, prezzo_persona, menu, nota, creato_da, modificato_da)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$11) RETURNING id`,
      [tenant, x.data, x.titolo, x.cliente, x.stato, x.ospiti_contratto, x.ospiti, x.prezzo_persona, JSON.stringify(x.menu), x.nota, sess.utente || "?"]);
    const id = Number(r.rows[0].id), nuovo = comeScritto(x, w.economia), campi = {};
    for (const k of Object.keys(nuovo)) if (nuovo[k] != null && nuovo[k] !== "") campi[k] = { da: null, a: nuovo[k] };
    await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "ordine_servizio", chiave: String(id), etichetta: etichettaDi(x), campi });
    return id;
  }
  const id = idValido(c.id), prima = await carica(cli, tenant, id, true);
  /* il prezzo e' del livello 1: chi non lo e' non lo cambia (resta quello che c'era) */
  const prezzo = w.economia ? x.prezzo_persona : prima.prezzo_persona;
  await cli.query(
    `UPDATE ordine_servizio SET data=$3, titolo=$4, cliente=$5, stato=$6, ospiti_contratto=$7, ospiti=$8, prezzo_persona=$9, menu=$10::jsonb, nota=$11,
            modificato=now(), modificato_da=$12 WHERE tenant_id=$1 AND id=$2`,
    [tenant, id, x.data, x.titolo, x.cliente, x.stato, x.ospiti_contratto, x.ospiti, prezzo, JSON.stringify(x.menu), x.nota, sess.utente || "?"]);
  const dopo = Object.assign({}, x, { prezzo_persona: prezzo });
  const campi = AUD.delta(comeScritto(prima, w.economia), comeScritto(dopo, w.economia));
  if (campi) await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ordine_servizio", chiave: String(id), etichetta: etichettaDi(dopo), campi });
  return id;
}

async function ordineStato(cli, tenant, sess, c, w) {
  if (!w.modifica) throw new DB.Rifiuto(403, "non autorizzato: serve il permesso «Ordini di servizio — compilare»");
  const id = idValido(c.id);
  if (SV.STATI.indexOf(c.stato) < 0) throw new DB.Rifiuto(400, "stato: " + SV.STATI.join(", "));
  const o = await carica(cli, tenant, id, true);
  if (o.stato === c.stato) return id;
  await cli.query("UPDATE ordine_servizio SET stato=$3, modificato=now(), modificato_da=$4 WHERE tenant_id=$1 AND id=$2", [tenant, id, c.stato, sess.utente || "?"]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ordine_servizio", chiave: String(id), etichetta: etichettaDi(o),
    campi: { stato: { da: SV.NOME_STATO[o.stato], a: SV.NOME_STATO[c.stato] } } });
  return id;
}

async function ordineElimina(cli, tenant, sess, c, w) {
  if (!w.modifica) throw new DB.Rifiuto(403, "non autorizzato: serve il permesso «Ordini di servizio — compilare»");
  const id = idValido(c.id), o = await carica(cli, tenant, id, true);
  const conf = Number((await cli.query("SELECT count(*)::int AS n FROM servizio_spesa WHERE tenant_id=$1 AND servizio_id=$2 AND confermata", [tenant, id])).rows[0].n);
  if (conf > 0) throw new DB.Rifiuto(409, "Questo ordine ha " + conf + (conf === 1 ? " acquisto confermato" : " acquisti confermati") + ": la spesa fatta non si cancella. Segnalo come annullato.");
  await cli.query("DELETE FROM ordine_servizio WHERE tenant_id=$1 AND id=$2", [tenant, id]);
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "ordine_servizio", chiave: String(id), etichetta: etichettaDi(o),
    campi: { ordine: { da: etichettaDi(o) + " · " + o.ospiti + " persone", a: null } } });
  return id;
}

async function spesaGenera(cli, tenant, sess, c, w) {
  if (!w.spesa) throw new DB.Rifiuto(403, "non autorizzato: serve il permesso «Ordini di servizio — lista della spesa»");
  const id = idValido(c.id), o = await carica(cli, tenant, id, true);
  if (o.stato === "annullata") throw new DB.Rifiuto(409, "L'ordine è annullato: la lista della spesa non si genera.");
  /* la lista e' stata calcolata per un certo numero di persone: se nel frattempo e' cambiato (un altro dispositivo) si ferma, invece di comprare per i numeri vecchi */
  if (!Number.isInteger(c.ospiti) || c.ospiti !== o.ospiti)
    throw new DB.Rifiuto(409, "I partecipanti sono cambiati (ora " + o.ospiti + "): ricarica la pagina e rigenera la lista.");
  const v = SV.validaSpesa(c.righe);
  if (v.errore) throw new DB.Rifiuto(400, v.errore);
  const prima = (await cli.query(
    `SELECT descrizione, fornitore, unita, quantita, costo, confermata FROM servizio_spesa WHERE tenant_id=$1 AND servizio_id=$2 FOR UPDATE`, [tenant, id])).rows;
  const conf = prima.filter(r => r.confermata).map(r => ({ descrizione: r.descrizione, fornitore: r.fornitore, unita: r.unita, quantita: Number(r.quantita) }));
  const daInserire = SV.integra(v.righe, conf);
  const integrazioni = daInserire.filter(r => r.integrazione).length;
  const eccedenti = v.righe.length - daInserire.length;
  await cli.query("DELETE FROM servizio_spesa WHERE tenant_id=$1 AND servizio_id=$2 AND NOT confermata", [tenant, id]);
  for (const r of daInserire) {
    const per = r.integrazione ? ("aggiunta (" + (r.per ? r.per + "; " : "") + "il resto è già confermato)").slice(0, 300) : r.per;
    await cli.query(
      `INSERT INTO servizio_spesa (tenant_id, servizio_id, descrizione, fornitore, unita, quantita, costo, per) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [tenant, id, r.descrizione, r.fornitore, r.unita, r.quantita, r.costo, per]);
  }
  await cli.query("UPDATE ordine_servizio SET spesa_ospiti=$3, spesa_il=now() WHERE tenant_id=$1 AND id=$2", [tenant, id, o.ospiti]);
  const daPrima = prima.length - conf.length;
  await AUD.scrivi(cli, tenant, sess, { azione: prima.length ? "modifica" : "crea", entita: "servizio_spesa", chiave: String(id), etichetta: etichettaDi(o),
    campi: { lista: { da: prima.length ? daPrima + " da comprare, " + conf.length + " confermate" : null, a: daInserire.length + " da comprare per " + o.ospiti + " persone, " + conf.length + " già confermate" } } });
  return { id, esito: { nuove: daInserire.length - integrazioni, integrazioni, eccedenti, confermate: conf.length } };
}

async function spesaFlag(cli, tenant, sess, c, w) {
  if (!w.spesa) throw new DB.Rifiuto(403, "non autorizzato: serve il permesso «Ordini di servizio — lista della spesa»");
  const id = idValido(c.id), o = await carica(cli, tenant, id, true);
  if (typeof c.confermata !== "boolean") throw new DB.Rifiuto(400, "confermata: sì o no");
  let ids = null;
  if (c.tutte === true) ids = null;
  else {
    if (!Array.isArray(c.righe) || !c.righe.length || c.righe.length > 400 || c.righe.some(n => !Number.isInteger(n) || n < 1)) throw new DB.Rifiuto(400, "righe non valide");
    ids = c.righe;
  }
  const somma = async () => { const r = (await cli.query(
    "SELECT count(*)::int AS n, COALESCE(sum(costo),0) AS t FROM servizio_spesa WHERE tenant_id=$1 AND servizio_id=$2 AND confermata", [tenant, id])).rows[0]; return { n: Number(r.n), t: SV.r2(Number(r.t)) }; };
  const prima = await somma();
  const r = await cli.query(
    `UPDATE servizio_spesa SET confermata=$3, confermata_il=CASE WHEN $3 THEN now() ELSE NULL END, confermata_da=CASE WHEN $3 THEN $4 ELSE NULL END
      WHERE tenant_id=$1 AND servizio_id=$2 AND confermata <> $3 ${ids ? "AND id = ANY($5::bigint[])" : ""}`,
    ids ? [tenant, id, c.confermata, sess.utente || "?", ids] : [tenant, id, c.confermata, sess.utente || "?"]);
  if (ids) {
    const esistono = Number((await cli.query("SELECT count(*)::int AS n FROM servizio_spesa WHERE tenant_id=$1 AND servizio_id=$2 AND id = ANY($3::bigint[])", [tenant, id, ids])).rows[0].n);
    if (esistono !== new Set(ids).size) throw new DB.Rifiuto(404, "qualche riga non c'è più: ricarica la pagina");
  }
  const dopo = await somma();
  if (dopo.n !== prima.n || dopo.t !== prima.t) await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "servizio_spesa", chiave: String(id), etichetta: etichettaDi(o),
    campi: { confermate: { da: prima.n, a: dopo.n }, speso: { da: eur(prima.t), a: eur(dopo.t) } } });
  return { id };
}

module.exports = async function ordiniServizio(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "servizio");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale, w = chi(acc.sess);

  if (req.method === "GET" || req.method === "HEAD") {
    let id = null;
    const q = new URL(req.url || "/", "http://x").searchParams.get("id");
    if (q != null) { id = Number(q); if (!Number.isInteger(id) || id < 1) return male(400, "ordine non valido"); }
    let stato;
    try { stato = await leggiStato(p, tenant, acc.sess, id); }
    catch (e) {
      if (!manca(e)) { console.error("ordini_servizio GET:", e && e.message); return male(502, "database non raggiungibile"); }
      stato = { schema_ok: false, puo: w, ordini: [] };
    }
    res.statusCode = 200;
    return req.method === "HEAD" ? res.end() : res.end(JSON.stringify(stato));
  }

  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!c || typeof c !== "object" || Array.isArray(c)) return male(400, "body non valido");
  const AZ = { ordine, "ordine-stato": ordineStato, "ordine-elimina": ordineElimina, "spesa-genera": spesaGenera, "spesa-flag": spesaFlag };
  const fn = Object.prototype.hasOwnProperty.call(AZ, c.azione) ? AZ[c.azione] : null;
  if (!fn) return male(400, "azione non riconosciuta");
  let stato, extra = {};
  try {
    stato = await DB.transazione(p, async (cli) => {
      const r = await fn(cli, tenant, acc.sess, c, w);
      const id = r && typeof r === "object" ? r.id : r;
      if (r && typeof r === "object" && r.esito) extra.esito = r.esito;
      if (Number.isInteger(id) && c.azione !== "ordine-elimina") extra.id = id;       // l'ordine appena creato o toccato: la pagina lo apre
      /* dopo una scrittura la risposta porta anche la lista della spesa dell'ordine toccato, cosi' la pagina non deve richiederla */
      return leggiStato(cli, tenant, acc.sess, c.azione === "ordine-elimina" ? null : id);
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (manca(e)) return male(503, "gli ordini di servizio non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
    console.error("ordini_servizio POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non è stato cambiato nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(Object.assign({ ok: true }, stato, extra)));
};

module.exports.leggiStato = leggiStato;
