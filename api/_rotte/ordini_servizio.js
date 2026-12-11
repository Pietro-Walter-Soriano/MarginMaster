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
 *   POST { azione: "spesa-quantita", id, riga, quantita }      D-260: corregge a mano la quantita' di una riga; il costo la segue (stesso prezzo unitario)
 *   POST { azione: "spesa-extra", id, extra: [{descrizione, importo}] }   D-260: gli EXTRA della festa (spese fuori dal menu, es. «50 cocktail in piu'»), sostituiscono i precedenti
 *   POST { azione: "spesa-ordini", id, righe: [ids] | tutte: true }       D-260: manda la lista al centro di costo «Feste private» (Ordini): le righe diventano la sua lista della spesa
 *        → { ok, …lo stato di GET, spesa?, esito? }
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
const { bloccaPassaggio } = require("../_lib/spesa_ordini.js");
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
const chi = sess => ({ modifica: P.puo(sess, "servizio_modifica"), spesa: P.puo(sess, "servizio_spesa"), economia: P.puo(sess, "accessi"), cliente: P.puo(sess, "servizio_cliente") || P.puo(sess, "accessi"),
  allestimento: P.eLivello1(sess) || P.puo(sess, "servizio_allestimento") });

const puoEconomiaFeste = sess => sess.locale === "meduza" && sess.fonte !== "chat" && P.eLivello1(sess) && P.puo(sess, "cassa") && P.puo(sess, "accessi");
const accessoVista = (sess, economica) => {
  const w = chi(sess);
  return { ...w, economia: sess.locale === "meduza" ? economica && puoEconomiaFeste(sess) : w.economia };
};
async function leggiStato(db, tenant, sess, idDettaglio, economica = false) {
  const w = accessoVista(sess, economica), vedeCosti = tenant !== "meduza" || w.economia;
  const r = await db.query(
    `SELECT o.id, to_char(o.data,'YYYY-MM-DD') AS data, o.titolo, o.cliente, o.stato, o.ospiti_contratto, o.ospiti, o.prezzo_persona, o.menu, o.nota,
            o.cliente_email, o.cliente_telefono, o.cliente_indirizzo, o.acconto,
            o.spesa_ospiti, o.spesa_il, o.modificato, o.modificato_da, o.creato_da,
            (SELECT count(*) FROM servizio_spesa s WHERE s.tenant_id = o.tenant_id AND s.servizio_id = o.id) AS n_righe,
            (SELECT count(*) FROM servizio_spesa s WHERE s.tenant_id = o.tenant_id AND s.servizio_id = o.id AND (s.confermata OR s.ricevuta_il IS NOT NULL)) AS n_confermate,
            (SELECT count(*) FROM servizio_spesa s WHERE s.tenant_id = o.tenant_id AND s.servizio_id = o.id AND (s.confermata OR s.ricevuta_il IS NOT NULL) AND s.costo IS NULL) AS n_senza_costo,
            (SELECT COALESCE(sum(s.costo), 0) FROM servizio_spesa s WHERE s.tenant_id = o.tenant_id AND s.servizio_id = o.id AND (s.confermata OR s.ricevuta_il IS NOT NULL)) AS speso,
            (SELECT COALESCE(sum(s.costo), 0) FROM servizio_spesa s WHERE s.tenant_id = o.tenant_id AND s.servizio_id = o.id) AS lista_tot,
            (SELECT count(*) FROM servizio_spesa s WHERE s.tenant_id = o.tenant_id AND s.servizio_id = o.id AND s.costo IS NULL) AS n_senza_prezzo,
            (SELECT count(*) FROM servizio_spesa s WHERE s.tenant_id = o.tenant_id AND s.servizio_id = o.id AND s.in_ordini_il IS NOT NULL) AS n_in_ordini,
            o.extra, o.sala
       FROM ordine_servizio o WHERE o.tenant_id = $1 ORDER BY o.data DESC, o.id DESC LIMIT ${MAX_ORDINI}`, [tenant]);
  const ordini = r.rows.map(x => {
    const o = { id: Number(x.id), data: x.data, titolo: x.titolo, cliente: x.cliente, stato: x.stato, ospiti_contratto: Number(x.ospiti_contratto), ospiti: Number(x.ospiti),
      menu: Array.isArray(x.menu) ? x.menu : [], nota: x.nota, modificato: x.modificato, modificato_da: x.modificato_da,
      sala: SV.datiSala(x.sala, w.economia, w.cliente, w.allestimento) };
    if (SV.alphaInUso(x.sala, o.menu)) o.alpha_storico = true;
    if (w.economia) {
      o.prezzo_persona = x.prezzo_persona == null ? null : Number(x.prezzo_persona);
      /* l'acconto e' del solo livello 1, come il prezzo */
      o.acconto = x.acconto == null ? null : Number(x.acconto);
    }
    /* i contatti del cliente (D-309): con «Ordini di servizio — contatti del cliente» (di partenza anche il livello 2) */
    if (w.cliente) { o.cliente_email = x.cliente_email || ""; o.cliente_telefono = x.cliente_telefono || ""; o.cliente_indirizzo = x.cliente_indirizzo || ""; }
    if (w.spesa || w.economia) {
      o.spesa_ospiti = x.spesa_ospiti == null ? null : Number(x.spesa_ospiti); o.spesa_il = x.spesa_il;
      o.spesa_da_rigenerare = spesaObsoleta(o);
      o.n_righe = Number(x.n_righe); o.n_confermate = Number(x.n_confermate); o.n_in_ordini = Number(x.n_in_ordini);
      if (vedeCosti) {
        o.n_senza_costo = Number(x.n_senza_costo); o.speso = SV.r2(Number(x.speso));
        o.lista_tot = SV.r2(Number(x.lista_tot)); o.n_senza_prezzo = Number(x.n_senza_prezzo);
        o.extra = Array.isArray(x.extra) ? x.extra : []; o.extra_tot = SV.sommaExtra(o.extra);
      }
    }
    return o;
  });
  const out = { schema_ok: true, economia_separata: tenant === "meduza", puo: w, ordini };
  if (w.spesa && idDettaglio != null) {
    const s = await db.query(
      `SELECT id, descrizione, fornitore, unita, quantita, costo, per, confermata, confermata_il, confermata_da, manuale, in_ordini_il, in_ordini_da,
              to_char(ricevuta_il,'YYYY-MM-DD') AS ricevuta_il
         FROM servizio_spesa WHERE tenant_id = $1 AND servizio_id = $2 ORDER BY fornitore, descrizione, id`, [tenant, idDettaglio]);
    out.spesa = { id: Number(idDettaglio), righe: s.rows.map(x => ({ id: Number(x.id), descrizione: x.descrizione, fornitore: x.fornitore, unita: x.unita, quantita: Number(x.quantita),
      ...(vedeCosti ? { costo: x.costo == null ? null : Number(x.costo) } : {}), per: x.per, confermata: x.confermata === true || !!x.ricevuta_il, confermata_il: x.confermata_il, confermata_da: x.confermata_da, ricevuta_il: x.ricevuta_il || null,
      manuale: x.manuale === true, in_ordini_il: x.in_ordini_il || null, in_ordini_da: x.in_ordini_da || null })) };
  }
  return out;
}

const etichettaDi = o => o.titolo + " · " + dIT(o.data);
const spesaObsoleta = o => (o.spesa_il != null || o.spesa_ospiti != null) && o.spesa_ospiti !== o.ospiti;
/* La cucina legge soltanto le distinte usate dalla festa e i loro preparati, mai prezzi o fornitori. */
async function ricetteCucina(db, tenant, id, w, soloMenu = false) {
  const o = await carica(db, tenant, id, false);
  const { allestimento, campi } = SV.datiSala(o.sala, false, false, w.allestimento);
  const { rows } = await db.query(`WITH RECURSIVE ricette(id) AS (
    SELECT unnest($2::bigint[])
    UNION
    SELECT (r->>'id')::bigint FROM ricette x JOIN distinta d ON d.tenant_id=$1 AND d.id=x.id
      CROSS JOIN LATERAL jsonb_array_elements(d.righe) r WHERE r->>'t'='dis' AND r->>'id' ~ '^[0-9]{1,16}$'
  ) SELECT d.id,d.nome,d.sezione,d.resa,d.resa_um,d.persone_per_porzione,d.righe FROM ricette x JOIN distinta d ON d.tenant_id=$1 AND d.id=x.id ORDER BY d.id`,
  [tenant, o.menu.map(r => r.distinta).filter(Number.isSafeInteger)]);
  const base = {
    ospiti: o.ospiti, coperti: o.sala?.coperti || null,
    nomi_menu: o.sala?.nomi_menu || null, menu_rimossi: o.sala?.menu_rimossi || [],
    ...(w.allestimento ? { dati_allestimento: { allestimento, campi: campi.filter(c => c.tipo === "nota") } } : {}),
  };
  if (soloMenu) {
    const distinte = new Map(rows.map(d => [Number(d.id), d]));
    return { ...base, menu: o.menu.map(({ sez, nome, distinta, tipo }) => {
      const d = distinte.get(distinta);
      // Non basta un riferimento a una distinta: anche un piatto può avere un sugo come preparato.
      const composto = d && (/^men[uù](?:\s|[·:–-]|$)/i.test(d.nome.trim()) || /^men[uù]\s+compost[oi]\b/i.test(String(d.sezione || "").trim()));
      const portate = composto ? (d.righe || []).filter(r => r.t === "dis" && Number(r.id) !== distinta)
        .map(r => r.nome || distinte.get(Number(r.id))?.nome).filter(Boolean) : [];
      return { sez, nome, tipo, gruppo: d?.sezione || "", portate };
    }) };
  }
  return { ...base,
    menu: o.menu.map(({ sez, nome, distinta, q, um, tipo, pax }) => ({ sez, nome, distinta, q, um, tipo, pax })),
    ricette: rows.map(d => ({ id: Number(d.id), nome: d.nome, sezione: d.sezione, resa: Number(d.resa), resa_um: d.resa_um, persone_per_porzione: d.persone_per_porzione,
      righe: (d.righe || []).map(({ t, id, nome, desc, taglio, um, q, u, scarto }) => ({ t, id, nome, desc, taglio, um, q, u, scarto })) })),
  };
}
/* l'ordine com'e' scritto, per il registro: i soli campi che si leggono */
const comeScritto = (o, economia, cliente, allestimento) => {
  const x = { data: dIT(o.data), titolo: o.titolo, cliente: o.cliente, stato: SV.NOME_STATO[o.stato] || o.stato, contratto: o.ospiti_contratto, partecipanti: o.ospiti,
    menu: SV.menuTesto(o.menu, o.sala), note: o.nota, sala: JSON.stringify(SV.datiSala(o.sala, false, false, allestimento)) };
  if (cliente) { x.email = o.cliente_email || null; x.telefono = o.cliente_telefono || null; x.indirizzo = o.cliente_indirizzo || null; }
  if (economia) {
    x.prezzo = o.prezzo_persona == null ? null : eur(o.prezzo_persona);
    x.acconto = o.acconto == null ? null : eur(o.acconto);
    if (o.sala && o.sala.prezzi) x.prezzi_menu = SV.tipiMenu(o.sala, o.menu).filter(([k]) => o.sala.prezzi[k] != null).map(([k, l]) => (SV.nomeSceltoMenu(o, k) || l) + " " + eur(o.sala.prezzi[k])).join(" · ") || null;
    // Non duplicare contatti, importi o metodi nella cronologia descrittiva.
    x.sala_riservata = o.sala_riservata_modificata ? "Dati riservati aggiornati" : null;
  }
  return x;
};
async function carica(cli, tenant, id, blocca) {
  const r = (await cli.query(
    `SELECT id, to_char(data,'YYYY-MM-DD') AS data, titolo, cliente, stato, ospiti_contratto, ospiti, prezzo_persona, menu, nota, spesa_ospiti, extra,
            cliente_email, cliente_telefono, cliente_indirizzo, acconto, sala, spesa_il
       FROM ordine_servizio WHERE tenant_id = $1 AND id = $2${blocca ? " FOR UPDATE" : ""}`, [tenant, id])).rows[0];
  if (!r) throw new DB.Rifiuto(404, "ordine di servizio non trovato");
  return Object.assign({}, r, { id: Number(r.id), ospiti_contratto: Number(r.ospiti_contratto), ospiti: Number(r.ospiti), spesa_ospiti: r.spesa_ospiti == null ? null : Number(r.spesa_ospiti),
    prezzo_persona: r.prezzo_persona == null ? null : Number(r.prezzo_persona), acconto: r.acconto == null ? null : Number(r.acconto), menu: Array.isArray(r.menu) ? r.menu : [], extra: Array.isArray(r.extra) ? r.extra : [] });
}
const idValido = v => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new DB.Rifiuto(400, "ordine non valido"); return n; };

async function ordine(cli, tenant, sess, c, w) {
  if (!w.modifica) throw new DB.Rifiuto(403, "non autorizzato: serve il permesso «Ordini di servizio — compilare»");
  const prima = c.id == null ? null : await carica(cli, tenant, idValido(c.id), true);
  if (SV.tipiMenu(prima?.sala).some(([k]) => SV.menuPersonalizzato(k)) && c.menu_personalizzati !== true)
    throw new DB.Rifiuto(409, "Ricarica la pagina prima di modificare una festa con menù personalizzati.");
  if (prima?.sala?.menu_rimossi?.length && !Object.hasOwn(c.sala || {}, "menu_rimossi"))
    throw new DB.Rifiuto(409, "Ricarica la pagina prima di modificare una festa con menù rimossi.");
  // Una scheda rimasta aperta con il vecchio bundle non conosce i tipi delle portate.
  if (c.sala === undefined && prima?.menu.some(r => r.tipo)) throw new DB.Rifiuto(409, "Ricarica la pagina prima di modificare una festa con menù dedicati.");
  const salaDaValidare = c.sala === undefined ? SV.datiSala(prima?.sala, w.economia, w.cliente, w.allestimento) : c.sala;
  if (prima?.sala?.coperti?.alpha > 0 && !Object.hasOwn(salaDaValidare?.coperti || {}, "alpha") && !Object.hasOwn(salaDaValidare || {}, "nomi_menu"))
    throw new DB.Rifiuto(409, "Ricarica la pagina prima di modificare una festa con il menù Alpha.");
  const alphaConPrezzo = !w.economia && prima?.sala?.prezzi?.alpha > 0;
  const v = SV.valida({ ...c, sala: salaDaValidare }, { prezzo: w.economia, cliente: w.cliente, allestimento: w.allestimento, alphaConPrezzo });
  if (v.errore) throw new DB.Rifiuto(400, v.errore);
  const x = v.ordine;
  if (c.id == null) {
    const n = Number((await cli.query("SELECT count(*)::int AS n FROM ordine_servizio WHERE tenant_id=$1", [tenant])).rows[0].n);
    if (n >= MAX_ORDINI) throw new DB.Rifiuto(400, "troppi ordini di servizio (al massimo " + MAX_ORDINI + "): elimina i più vecchi");
    const r = await cli.query(
      `INSERT INTO ordine_servizio (tenant_id, data, titolo, cliente, stato, ospiti_contratto, ospiti, prezzo_persona, menu, nota, creato_da, modificato_da,
                                    cliente_email, cliente_telefono, cliente_indirizzo, acconto, sala)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$11,$12,$13,$14,$15,$16::jsonb) RETURNING id`,
      [tenant, x.data, x.titolo, x.cliente, x.stato, x.ospiti_contratto, x.ospiti, x.prezzo_persona, JSON.stringify(x.menu), x.nota, sess.utente || "?",
        x.cliente_email || null, x.cliente_telefono || null, x.cliente_indirizzo || null, x.acconto == null ? null : x.acconto, JSON.stringify(x.sala)]);
    const id = Number(r.rows[0].id), nuovo = comeScritto(x, w.economia, w.cliente, w.allestimento), campi = {};
    for (const k of Object.keys(nuovo)) if (nuovo[k] != null && nuovo[k] !== "") campi[k] = { da: null, a: nuovo[k] };
    await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "ordine_servizio", chiave: String(id), etichetta: etichettaDi(x), campi });
    return id;
  }
  const id = prima.id;
  /* il prezzo e' del livello 1: chi non lo e' non lo cambia (resta quello che c'era) */
  const prezzo = w.economia ? x.prezzo_persona : prima.prezzo_persona;
  /* l'anagrafica del cliente e l'acconto: del livello 1; chi non lo e' lascia com'erano */
  const an = w.cliente ? { cliente_email: x.cliente_email || null, cliente_telefono: x.cliente_telefono || null, cliente_indirizzo: x.cliente_indirizzo || null, acconto: w.economia ? (x.acconto == null ? null : x.acconto) : prima.acconto }
    : { cliente_email: prima.cliente_email || null, cliente_telefono: prima.cliente_telefono || null, cliente_indirizzo: prima.cliente_indirizzo || null, acconto: prima.acconto };
  const prec = SV.datiSala(prima.sala, true, true);
  const sala = { ...x.sala, riservati: { ...prec.riservati, ...x.sala.riservati } };
  for (const k of ["allestimento", "servizi", "campi"]) {
    if (!w.allestimento || !Object.hasOwn(salaDaValidare || {}, k)) {
      if (Object.hasOwn(prima.sala || {}, k)) sala[k] = prima.sala[k];
      else delete sala[k];
    }
  }
  if (!Object.hasOwn(sala, "nomi_menu") && prec.nomi_menu) sala.nomi_menu = prec.nomi_menu;
  if (w.economia) sala.prezzi = x.sala.prezzi ?? null;
  else if (prec.prezzi) sala.prezzi = tenant === "meduza" ? prec.prezzi
    : Object.fromEntries(SV.tipiMenu(sala, x.menu, alphaConPrezzo).filter(([k]) => Object.hasOwn(prec.prezzi, k)).map(([k]) => [k, prec.prezzi[k]]));
  const cambiaSpesa = prima.ospiti !== x.ospiti || SV.firmaMenu(prima) !== SV.firmaMenu({ ...x, sala });
  await cli.query(
    `UPDATE ordine_servizio SET data=$3, titolo=$4, cliente=$5, stato=$6, ospiti_contratto=$7, ospiti=$8, prezzo_persona=$9, menu=$10::jsonb, nota=$11,
            cliente_email=$13, cliente_telefono=$14, cliente_indirizzo=$15, acconto=$16, sala=$17::jsonb,
            spesa_ospiti=CASE WHEN $18 THEN NULL ELSE spesa_ospiti END, modificato=now(), modificato_da=$12 WHERE tenant_id=$1 AND id=$2`,
    [tenant, id, x.data, x.titolo, x.cliente, x.stato, x.ospiti_contratto, x.ospiti, prezzo, JSON.stringify(x.menu), x.nota, sess.utente || "?", an.cliente_email, an.cliente_telefono, an.cliente_indirizzo, an.acconto, JSON.stringify(sala), cambiaSpesa]);
  const dopo = Object.assign({}, x, { prezzo_persona: prezzo, sala, sala_riservata_modificata: JSON.stringify(sala.riservati) !== JSON.stringify(SV.datiSala(prima.sala, true).riservati) }, an);
  const campi = AUD.delta(comeScritto(prima, w.economia, w.cliente, w.allestimento), comeScritto(dopo, w.economia, w.cliente, w.allestimento));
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
  const conf = Number((await cli.query("SELECT count(*)::int AS n FROM servizio_spesa WHERE tenant_id=$1 AND servizio_id=$2 AND (confermata OR in_ordini_il IS NOT NULL)", [tenant, id])).rows[0].n);
  if (conf > 0) throw new DB.Rifiuto(409, "Questo ordine ha " + conf + (conf === 1 ? " acquisto confermato o già mandato agli Ordini" : " acquisti confermati o già mandati agli Ordini") + ": la spesa fatta non si cancella. Segnalo come annullato.");
  const ext = SV.sommaExtra(o.extra);
  if (ext > 0) throw new DB.Rifiuto(409, "Questo ordine ha extra di materia prima scritti (" + eur(ext) + "): la spesa fatta non si cancella. Segnalo come annullato.");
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
  if (!Number.isInteger(c.ospiti) || c.ospiti !== o.ospiti || ((c.menu_firma != null || o.menu.some(r => r.tipo)) && c.menu_firma !== SV.firmaMenu(o)))
    throw new DB.Rifiuto(409, "Coperti o menù cambiati. La lista verrà aggiornata automaticamente.");
  const v = SV.validaSpesa(c.righe, { vuota: true });
  if (v.errore) throw new DB.Rifiuto(400, v.errore);
  const prima = (await cli.query(
    `SELECT id, descrizione, fornitore, unita, quantita, costo, per, confermata, ricevuta_il, manuale, in_ordini_il FROM servizio_spesa WHERE tenant_id=$1 AND servizio_id=$2 ORDER BY id FOR UPDATE`, [tenant, id])).rows;
  /* restano com'erano le righe CONFERMATE, quelle con la quantita' scritta a mano e quelle gia' mandate agli Ordini (D-260): sono scelte di una persona o ordini gia' partiti */
  const tieni = r => r.confermata || r.ricevuta_il || r.manuale || r.in_ordini_il != null;
  const conf = prima.filter(tieni);
  const manuali = new Set(prima.filter(r => r.manuale && !r.confermata && !r.in_ordini_il).map(SV.chiaveRiga));
  const daInserire = SV.integra(v.righe.filter(r => !manuali.has(SV.chiaveRiga(r))), conf);
  const integrazioni = daInserire.filter(r => r.integrazione).length;
  const eccedenti = v.righe.length - daInserire.length;
  const vecchie = prima.filter(r => !tieni(r)), perChiave = new Map();
  for (const r of vecchie) if (!perChiave.has(SV.chiaveRiga(r))) perChiave.set(SV.chiaveRiga(r), r);
  const resta = new Set();
  let cambiato = false;
  for (const r of daInserire) {
    const per = r.integrazione && !SV.quantitaMancante(r) ? ("aggiunta (" + (r.per ? r.per + "; " : "") + "il resto è già confermato)").slice(0, 300) : r.per;
    const cur = perChiave.get(SV.chiaveRiga(r));
    if (cur) {
      resta.add(cur.id);
      if (Number(cur.quantita) === r.quantita && (cur.costo == null ? null : Number(cur.costo)) === r.costo && cur.per === per) continue;
      await cli.query("UPDATE servizio_spesa SET quantita=$4, costo=$5, per=$6 WHERE tenant_id=$1 AND servizio_id=$2 AND id=$3", [tenant, id, cur.id, r.quantita, r.costo, per]);
      cambiato = true;
      continue;
    }
    cambiato = true;
    await cli.query(
      `INSERT INTO servizio_spesa (tenant_id, servizio_id, descrizione, fornitore, unita, quantita, costo, per) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [tenant, id, r.descrizione, r.fornitore, r.unita, r.quantita, r.costo, per]);
  }
  const tolte = vecchie.filter(r => !resta.has(r.id)).map(r => r.id);
  if (tolte.length) {
    await cli.query("DELETE FROM servizio_spesa WHERE tenant_id=$1 AND servizio_id=$2 AND id=ANY($3::bigint[])", [tenant, id, tolte]);
    cambiato = true;
  }
  if (cambiato || o.spesa_ospiti !== o.ospiti || !o.spesa_il) await cli.query("UPDATE ordine_servizio SET spesa_ospiti=$3, spesa_il=now() WHERE tenant_id=$1 AND id=$2", [tenant, id, o.ospiti]);
  const daPrima = prima.length - conf.length;
  if (cambiato) await AUD.scrivi(cli, tenant, sess, { azione: prima.length ? "modifica" : "crea", entita: "servizio_spesa", chiave: String(id), etichetta: etichettaDi(o),
    campi: { lista: { da: prima.length ? daPrima + " da comprare, " + conf.length + " confermate" : null, a: daInserire.length + " da comprare per " + o.ospiti + " persone, " + conf.length + " già confermate" } } });
  return { id, esito: { nuove: daInserire.length - integrazioni, integrazioni, eccedenti, confermate: prima.filter(r => r.confermata || r.ricevuta_il).length, mantenute: conf.length } };
}

async function spesaFlag(cli, tenant, sess, c, w) {
  if (!w.spesa) throw new DB.Rifiuto(403, "non autorizzato: serve il permesso «Ordini di servizio — lista della spesa»");
  const id = idValido(c.id), o = await carica(cli, tenant, id, true);
  if (o.stato === "annullata") throw new DB.Rifiuto(409, "La festa è annullata: non si confermano acquisti.");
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
      WHERE tenant_id=$1 AND servizio_id=$2 AND confermata <> $3 AND ricevuta_il IS NULL ${ids ? "AND id = ANY($5::bigint[])" : ""}`,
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


/* D-260. La QUANTITA' di una riga della lista, scritta a mano: il costo la segue (stesso prezzo unitario). Una riga corretta a mano non si tocca piu' rigenerando.
   Una riga gia' mandata agli Ordini non si cambia qui: e' gia' nella lista del centro. */
async function spesaQuantita(cli, tenant, sess, c, w) {
  if (!w.spesa) throw new DB.Rifiuto(403, "non autorizzato: serve il permesso «Ordini di servizio — lista della spesa»");
  const id = idValido(c.id), o = await carica(cli, tenant, id, true), rid = Number(c.riga);
  if (!Number.isInteger(rid) || rid < 1) throw new DB.Rifiuto(400, "riga non valida");
  if (o.stato === "annullata") throw new DB.Rifiuto(409, "La festa è annullata: la quantità non si modifica.");
  const r = (await cli.query("SELECT id, descrizione, unita, quantita, costo, in_ordini_il, confermata, manuale, per FROM servizio_spesa WHERE tenant_id=$1 AND servizio_id=$2 AND id=$3 FOR UPDATE", [tenant, id, rid])).rows[0];
  if (!r) throw new DB.Rifiuto(404, "riga non trovata: ricarica la pagina");
  if (r.in_ordini_il) throw new DB.Rifiuto(409, "Questa riga è già negli Ordini di «Feste private»: la quantità si cambia lì.");
  const n = SV.quantitaNuova({ quantita: Number(r.quantita), costo: r.costo == null ? null : Number(r.costo) }, c.quantita);
  if (n.errore) throw new DB.Rifiuto(400, n.errore);
  if (r.confermata) throw new DB.Rifiuto(409, "Questa riga è già comprata: togli la conferma prima di cambiare la quantità.");
  if (n.quantita === Number(r.quantita) && !SV.quantitaMancante(r)) return { id };
  await cli.query("UPDATE servizio_spesa SET quantita=$4, costo=$5, manuale=true WHERE tenant_id=$1 AND servizio_id=$2 AND id=$3", [tenant, id, rid, n.quantita, n.costo]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "servizio_spesa", chiave: String(rid), etichetta: etichettaDi(o) + " · " + r.descrizione,
    campi: { quantita: { da: String(Number(r.quantita)).replace(".", ",") + " " + r.unita, a: String(n.quantita).replace(".", ",") + " " + r.unita },
      costo: { da: r.costo == null ? null : eur(r.costo), a: n.costo == null ? null : eur(n.costo) } } });
  return { id };
}

/* D-260. Gli EXTRA di materia prima della festa («50 cocktail in piu' rispetto al preventivo»): una cifra e un'etichetta ciascuno. Sostituiscono la lista precedente;
   si sommano al food cost e alla materia prima spesa. */
async function spesaExtra(cli, tenant, sess, c, w) {
  if (!w.spesa) throw new DB.Rifiuto(403, "non autorizzato: serve il permesso «Ordini di servizio — lista della spesa»");
  const id = idValido(c.id), o = await carica(cli, tenant, id, true);
  const v = SV.validaExtra(c.extra);
  if (v.errore) throw new DB.Rifiuto(400, v.errore);
  const txt = l => l.length ? l.map(x => x.descrizione + " " + eur(x.importo)).join(" · ") : null;
  const da = txt(o.extra), a = txt(v.extra);
  if (da === a) return { id };
  await cli.query("UPDATE ordine_servizio SET extra=$3::jsonb, modificato=now(), modificato_da=$4 WHERE tenant_id=$1 AND id=$2", [tenant, id, JSON.stringify(v.extra), sess.utente || "?"]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ordine_servizio", chiave: String(id), etichetta: etichettaDi(o),
    campi: { extra: { da, a }, extra_totale: { da: SV.sommaExtra(o.extra) ? eur(SV.sommaExtra(o.extra)) : null, a: SV.sommaExtra(v.extra) ? eur(SV.sommaExtra(v.extra)) : null } } });
  return { id };
}

// Il contratto economico può cambiare senza rieseguire il salvataggio operativo.
async function salvaEconomia(cli, tenant, sess, c) {
  const id = idValido(c.id), o = await carica(cli, tenant, id, true);
  const p = c.prezzi;
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new DB.Rifiuto(400, "Prezzi dei menù non validi.");
  const tipi = new Set(SV.tipiMenu(o.sala, o.menu).map(([k]) => k));
  if (Object.keys(p).some(k => !tipi.has(k))) throw new DB.Rifiuto(409, "I menù sono cambiati. Riapri la festa.");
  const riservati = { ...(o.sala?.riservati || {}) };
  for (const k of ["acconto_data", "acconto_modalita", ...SV.RISERVATI.map(([k]) => k)]) riservati[k] = c.riservati?.[k];
  const salaInput = { ...o.sala, prezzi: p, riservati };
  const v = SV.valida({ ...o, prezzo_persona: c.prezzo_persona, acconto: c.acconto, sala: salaInput }, { prezzo: true, cliente: true, allestimento: false });
  if (v.errore) throw new DB.Rifiuto(400, v.errore);
  const { prezzo_persona, acconto, sala: validata } = v.ordine;
  const sala = { ...o.sala, prezzi: validata.prezzi ?? null, riservati: { ...o.sala?.riservati } };
  for (const k of ["acconto_data", "acconto_modalita", ...SV.RISERVATI.map(([k]) => k)]) sala.riservati[k] = validata.riservati[k];
  const ex = SV.validaExtra(c.extra);
  if (ex.errore) throw new DB.Rifiuto(400, ex.errore);
  await cli.query(
    `UPDATE ordine_servizio SET prezzo_persona=$3, acconto=$4, sala=$5::jsonb, extra=$6::jsonb,
       modificato=now(), modificato_da=$7 WHERE tenant_id=$1 AND id=$2`,
    [tenant, id, prezzo_persona, acconto, JSON.stringify(sala), JSON.stringify(ex.extra), sess.utente || "?"]);
  const txt = x => ({ ...comeScritto(x, true, false, false), extra: JSON.stringify(x.extra),
    pagamenti: JSON.stringify(Object.fromEntries(["acconto_data", "acconto_modalita", ...SV.RISERVATI.map(([k]) => k)].map(k => [k, x.sala?.riservati?.[k]]))) });
  const campi = AUD.delta(txt(o), txt({ ...o, prezzo_persona, acconto, sala, extra: ex.extra }));
  if (campi) await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ordine_servizio", chiave: String(id), etichetta: etichettaDi(o), campi });
  return id;
}

/* D-260. La lista della festa va al centro di costo «Feste private»: ogni riga con un fornitore diventa una riga della sua lista della spesa (Ordini), dove si compone
   l'ordine al fornitore e i prezzi sono quelli dell'ultima fattura (la descrizione e il fornitore sono quelli della fattura). Una riga gia' mandata non si rimanda
   (raddoppierebbe l'ordine); una senza fornitore (ingrediente scritto a mano) o con un'unita' diversa da quella gia' in lista si salta e si dichiara. Il centro
   si crea se non c'e'; se e' archiviato si ferma. Chi usa solo alcuni centri deve avere questo fra i suoi. */
const CENTRO_FESTE = "Feste private", MAX_LISTA = 400, MAX_CENTRI = 8;
async function spesaOrdini(cli, tenant, sess, c, w) {
  if (!w.spesa) throw new DB.Rifiuto(403, "non autorizzato: serve il permesso «Ordini di servizio — lista della spesa»");
  await bloccaPassaggio(cli, tenant);
  const id = idValido(c.id), o = await carica(cli, tenant, id, true);
  if (o.stato === "annullata") throw new DB.Rifiuto(409, "L'ordine è annullato: non si manda niente agli Ordini.");
  if (spesaObsoleta(o))
    throw new DB.Rifiuto(409, "Coperti o menù cambiati. Attendi l’aggiornamento della spesa prima dell’invio.");
  if (c.menu_firma != null && c.menu_firma !== SV.firmaMenu(o)) throw new DB.Rifiuto(409, "Il menù è cambiato. Ricontrolla la lista prima dell’invio.");
  let ids = null;
  if (c.tutte !== true) {
    if (!Array.isArray(c.righe) || !c.righe.length || c.righe.length > 400 || c.righe.some(n => !Number.isInteger(n) || n < 1)) throw new DB.Rifiuto(400, "righe non valide");
    ids = c.righe;
  }
  const rr = (await cli.query(
    `SELECT id, descrizione, fornitore, unita, quantita, costo, in_ordini_il, confermata, manuale, per FROM servizio_spesa WHERE tenant_id=$1 AND servizio_id=$2 ${ids ? "AND id = ANY($3::bigint[])" : ""} ORDER BY id FOR UPDATE`,
    ids ? [tenant, id, ids] : [tenant, id])).rows;
  if (ids && rr.length !== new Set(ids).size) throw new DB.Rifiuto(404, "qualche riga non c'è più: ricarica la pagina");
  if (c.attese != null && (!Array.isArray(c.attese) || c.attese.length !== rr.length || rr.some(r => !c.attese.some(a =>
    a?.id === Number(r.id) && a.quantita === Number(r.quantita) && a.unita === (r.unita || "") && !r.in_ordini_il))))
    throw new DB.Rifiuto(409, "La lista è cambiata. Ricontrolla le quantità prima dell’invio.");
  const da = rr.filter(r => !r.in_ordini_il), gia = rr.length - da.length;
  if (da.some(SV.quantitaMancante)) throw new DB.Rifiuto(409, "Compila le quantità mancanti prima di inviare le righe selezionate.");
  if (da.some(r => r.confermata)) throw new DB.Rifiuto(409, "Alcuni prodotti sono già segnati come comprati: non vengono ordinati di nuovo.");
  const senzaForn = da.filter(r => !String(r.fornitore || "").trim()), buone = da.filter(r => String(r.fornitore || "").trim());
  if (!buone.length) throw new DB.Rifiuto(409, gia && !senzaForn.length ? "Queste righe sono già negli Ordini." : senzaForn.length ? "Le righe senza fornitore (ingredienti scritti a mano) non si possono ordinare: scegli un prodotto da fattura nella distinta." : "Non c'è niente da mandare agli Ordini.");
  /* il centro «Feste private» */
  let rep = (await cli.query("SELECT id, nome, attivo, colore FROM reparto WHERE tenant_id=$1 AND lower(btrim(nome))=lower($2) FOR UPDATE", [tenant, CENTRO_FESTE])).rows[0];
  let creato = false;
  if (rep && !rep.attivo) throw new DB.Rifiuto(409, "Il centro «" + rep.nome + "» è archiviato: riattivalo da Centri di costo e riprova.");
  if (!rep) {
    const usati = new Set((await cli.query("SELECT colore FROM reparto WHERE tenant_id=$1 AND attivo", [tenant])).rows.map(x => Number(x.colore)));
    let slot = -1; for (let k = 0; k < MAX_CENTRI; k++) if (!usati.has(k)) { slot = k; break; }
    if (slot < 0) throw new DB.Rifiuto(400, "Il centro «" + CENTRO_FESTE + "» non c'è e i centri attivi sono già " + MAX_CENTRI + ": archiviane uno e riprova.");
    const n = await cli.query("INSERT INTO reparto (tenant_id, nome, emoji, colore, attivo, chi) VALUES ($1,$2,$3,$4,true,$5) RETURNING id, nome", [tenant, CENTRO_FESTE, "🎉", slot, sess.utente || "?"]);
    rep = { id: Number(n.rows[0].id), nome: n.rows[0].nome };
    creato = true;
    await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "reparto", chiave: rep.id, etichetta: CENTRO_FESTE, campi: { nome: { da: null, a: CENTRO_FESTE }, emoji: { da: null, a: "🎉" } } });
  }
  rep.id = Number(rep.id);
  /* chi usa solo alcuni centri: questo deve essere uno dei suoi (come in /api/ordini) */
  if (sess.livello !== 1 && sess.fonte !== "env") {
    const acc = (await cli.query("SELECT reparto_id FROM reparto_accesso WHERE tenant_id=$1 AND username=$2", [tenant, sess.utente])).rows;
    if (acc.length && !acc.some(x => Number(x.reparto_id) === rep.id)) throw new DB.Rifiuto(403, "non autorizzato: il tuo accesso è limitato ad alcuni centri e «" + CENTRO_FESTE + "» non è fra i tuoi");
  }
  const nLista = Number((await cli.query("SELECT count(*)::int AS n FROM lista_riga WHERE tenant_id=$1", [tenant])).rows[0].n);
  const nPers = o.spesa_ospiti;
  const contesto = "Festa «" + o.titolo + "» " + dIT(o.data)
    + (nPers != null ? " (lista per " + nPers + (nPers === 1 ? " persona)" : " persone)") : "");
  let inviate = 0, perUnita = 0, nuoveRighe = 0;
  const fatte = [];
  for (const r of buone) {
    const cur = (await cli.query("SELECT id, quantita, unita, nota FROM lista_riga WHERE tenant_id=$1 AND reparto_id=$2 AND descrizione=$3 AND fornitore=$4 FOR UPDATE", [tenant, rep.id, r.descrizione, r.fornitore])).rows[0];
    const um = String(r.unita || "").trim();
    const quota = nPers > 0 ? Number(r.quantita) / nPers : null;
    const nota = contesto + (quota == null ? "" : " · quota inviata: "
      + (quota > 0 && quota < 0.001 ? "<0,001" : String(SV.r3(quota)).replace(".", ",")) + (um ? " " + um : "") + "/persona");
    if (cur) {
      const umCur = String(cur.unita || "").trim();
      if (umCur && um && umCur.toLowerCase() !== um.toLowerCase()) { perUnita++; continue; }                // «kg» in lista e «pz» qui: non si sommano
      const nuovaQ = SV.r3(Number(cur.quantita) + Number(r.quantita));
      // Il limite dell'input manuale non si applica ai riferimenti automatici: non perdere le note delle feste già in lista.
      const nt = cur.nota?.includes(nota) ? cur.nota : [cur.nota, nota].filter(Boolean).join(" · ");
      await cli.query("UPDATE lista_riga SET quantita=$3, unita=coalesce(nullif($4,''), unita), nota=$5, chi=$6, quando=now(), servizio_spesa_ids=array_append(servizio_spesa_ids,$7::bigint) WHERE tenant_id=$1 AND id=$2", [tenant, cur.id, nuovaQ, um, nt, sess.utente || "?", r.id]);
    } else {
      if (nLista + nuoveRighe >= MAX_LISTA) throw new DB.Rifiuto(400, "la lista della spesa dei centri ha troppe righe (al massimo " + MAX_LISTA + "): crea gli ordini in Ordini e riprova");
      await cli.query("INSERT INTO lista_riga (tenant_id, reparto_id, descrizione, fornitore, unita, quantita, nota, chi, servizio_spesa_ids) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,ARRAY[$9::bigint])",
        [tenant, rep.id, r.descrizione, r.fornitore, um || null, SV.r3(Number(r.quantita)), nota, sess.utente || "?", r.id]);
      nuoveRighe++;
    }
    fatte.push(Number(r.id)); inviate++;
  }
  if (!fatte.length) throw new DB.Rifiuto(409, "Nessuna riga mandata: l'unità è diversa da quella già nella lista di «" + rep.nome + "». Cambiala da Ordini.");
  await cli.query("UPDATE servizio_spesa SET in_ordini_il=now(), in_ordini_da=$3 WHERE tenant_id=$1 AND id = ANY($2::bigint[])", [tenant, fatte, sess.utente || "?"]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "servizio_spesa", chiave: String(id), etichetta: etichettaDi(o),
    campi: { ordini: { da: null, a: inviate + (inviate === 1 ? " prodotto" : " prodotti") + " nella lista di «" + rep.nome + "»" + (creato ? " (centro creato ora)" : "") } } });
  return { id, esito: { inviate, gia, senza_fornitore: senzaForn.length, per_unita: perUnita, centro: rep.nome, centro_creato: creato } };
}

module.exports = async function ordiniServizio(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const params = new URL(req.url || "/", "http://x").searchParams, economica = params.get("economia") === "1";
  const acc = await A.accesso(req, cfg, economica ? "cassa" : "servizio");
  if (!acc.sess) return male(acc.codice, acc.errore);
  if (economica && !puoEconomiaFeste(acc.sess)) return male(403, "Non autorizzato alla gestione economica delle feste.");
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale, w = accessoVista(acc.sess, economica);

  if (req.method === "GET" || req.method === "HEAD") {
    let id = null;
    const q = params.get("id");
    if (q != null) { id = Number(q); if (!Number.isInteger(id) || id < 1) return male(400, "ordine non valido"); }
    let stato;
    try {
      if (params.get("ricette") === "1") {
        if (economica) return male(400, "Richiesta non valida per la vista economica.");
        if (!id) return male(400, "ordine non valido");
        stato = await ricetteCucina(p, tenant, id, w, params.get("stampa") === "1");
      } else stato = await leggiStato(p, tenant, acc.sess, id, economica);
    }
    catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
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
  if ((economica && c.azione !== "salva-economia") || (!economica && c.azione === "salva-economia") || (tenant === "meduza" && c.azione === "spesa-extra"))
    return male(403, "Azione non disponibile in questa vista.");
  const AZ = { ordine, "ordine-stato": ordineStato, "ordine-elimina": ordineElimina, "spesa-genera": spesaGenera, "spesa-flag": spesaFlag, "spesa-quantita": spesaQuantita, "spesa-extra": spesaExtra, "spesa-ordini": spesaOrdini };
  const fn = economica ? salvaEconomia : Object.prototype.hasOwnProperty.call(AZ, c.azione) ? AZ[c.azione] : null;
  if (!fn) return male(400, "azione non riconosciuta");
  let stato, extra = {};
  try {
    stato = await DB.transazione(p, async (cli) => {
      const r = await fn(cli, tenant, acc.sess, c, w);
      const id = r && typeof r === "object" ? r.id : r;
      if (r && typeof r === "object" && r.esito) extra.esito = r.esito;
      if (Number.isInteger(id) && c.azione !== "ordine-elimina") extra.id = id;       // l'ordine appena creato o toccato: la pagina lo apre
      /* dopo una scrittura la risposta porta anche la lista della spesa dell'ordine toccato, cosi' la pagina non deve richiederla */
      return leggiStato(cli, tenant, acc.sess, economica || c.azione === "ordine-elimina" ? null : id, economica);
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
