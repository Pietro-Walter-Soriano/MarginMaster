/* MEDUZA · /api/ordini — i numeri dei fornitori, la lista della spesa di ogni centro, gli ordini e le consegne (D-191).
 *
 *   GET  → { schema_ok, oggi, locale, contatti: [ [fornitore, whatsapp, note], … ],
 *            lista:    [ {id, reparto, descrizione, fornitore, unita, quantita, nota} ],
 *            ordini:   [ {id, fornitore, stato, testo, creato, inviato_il, inviato_da, chiuso_il, motivo_chiusura,
 *                         righe: [ {id, reparto, descrizione, unita, quantita, nota, prezzo?} ],      (una per centro e prodotto; `prezzo` = ultimo prezzo
 *                                 unitario di fattura, null se mai fatturato: c'e' SOLO per chi crea gli ordini, chi registra le consegne non vede i prezzi)
 *                         consegne: [ {id, data, ddt, nota, chi, righe: [ {id, ordine_riga, reparto, descrizione, unita, quantita} ]} ] } ] }
 *        (gli ordini: tutti gli aperti/parziali)
 *        recenti: [ …come gli ordini… ]   gli ordini consegnati o chiusi degli ultimi 30 giorni (D-250): servono alla scheda «Consegne», che mostra anche cio' che e' gia' arrivato
 *        lista[].preparata: bool   il prodotto e' stato «inviato» alla preparazione degli ordini (D-250)
 *        contatti: [ [fornitore, whatsapp, note, email], … ]   (l'e-mail e' il quarto campo, D-251)
 *        giorni_ritardo: n   i giorni dopo cui un prodotto non arrivato e' «in ritardo» (3 se non scelto; 0 = mai)
 *   POST body { azione, … }  → { ok, …lo stato di GET }
 *        contatto          { fornitore, whatsapp?, email?, note? }   il numero WhatsApp e/o l'indirizzo e-mail di un fornitore (vuoti = toglie; D-251)
 *        ritardo           { giorni }                         dopo quanti giorni dall'invio un prodotto non arrivato e' «in ritardo»; 0 = mai (D-251). Solo chi puo' modificare i benchmark (Setup)
 *        riga-aggiungi     { reparto, descrizione, fornitore, unita?, quantita, nota? }   un prodotto nella lista di un centro (somma se c'e' gia')
 *        riga-modifica     { id, quantita?, unita?, nota?, fornitore? }                   (quantita 0 = toglie; unita null = nessuna)
 *        riga-togli        { id }
 *        riga-prepara      { id[] | reparto, prepara: bool }  «Invia →» (D-250): mette in preparazione (o rimette in lista) i prodotti indicati, o tutti quelli di un centro
 *        ordine-crea       { fornitore, solo_preparati? }     raccoglie le righe del fornitore nei centri abilitati a ordinare
 *        ordine-testo      { id, testo }                      il messaggio, come lo ha scritto chi lo manda
 *        ordine-inviato    { id, inviato: bool }              «inviato» lo segna a mano chi ha mandato davvero il messaggio (D-109)
 *        ordine-chiudi     { id, motivo? }                    chiude con le mancanze: non arriveranno
 *        ordine-riapri     { id }
 *        ordine-elimina    { id }                             solo se non ha consegne
 *        ordine-riga       { id, quantita? , togli? }         cambia la quantita' (o toglie, con `togli` o quantita 0) di una riga di un ordine NON ancora inviato; se l'ordine resta senza righe, si elimina (19/11)
 *        consegna          { ordine, data?, ddt?, nota?, righe: [{ ordine_riga?, reparto, descrizione?, unita?, quantita }] }
 *                          la merce ARRIVATA, divisa per centro (D-191); una riga senza `ordine_riga` e' merce non ordinata
 *        consegna-elimina  { id }
 *
 * IL GESTIONALE NON SPEDISCE NIENTE (D-108, confermato il 27/10: «manuale»). Qui si tiene il numero del fornitore e si registra
 * che l'ordine e' stato inviato; il messaggio lo apre il browser di chi invia (wa.me) e lo manda lui.
 *
 * LA CONSEGNA E' IL FATTO, L'ORDINE E' UN'INTENZIONE. La divisione della spesa tra i centri si imputa su cio' che e' ARRIVATO
 * (D-190: la consegna e' il segnale piu' forte). Se arriva meno di quanto ordinato, il client propone la divisione IN PROPORZIONE
 * all'ordinato e chi riceve la corregge; il server controlla solo che le quantita' siano valide e che i centri esistano.
 * Lo stato dell'ordine si ricalcola dalle consegne: aperto (niente), parziale (qualcosa), consegnato (tutto o piu').
 *
 * Permesso (D-191): «reparti», lo stesso del resto della sezione (un permesso solo, tutto insieme). Ogni scrittura lascia la sua
 * riga di audit nella STESSA transazione (D-074). Il tenant e' quello della sessione (D-165). Finche' il Pi non applica lo schema
 * le tabelle non ci sono: GET risponde 200 con `schema_ok: false` invece di un 502.
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const { bloccaPassaggio, liberaSpesa, aggiornaRicevute } = require("../_lib/spesa_ordini.js");
const RIC = require("../_lib/ricevimento.js");
const PER = require("../_lib/permessi.js");

/* QUALE PERSONA USA QUALE CENTRO (D-196): lo stesso elenco di /api/reparti. Null = tutti i centri. Tollerante: senza tabella, tutti. */
async function centriDi(db, tenant, sess) {
  if (!sess || sess.livello === 1 || sess.fonte === "env") return null;
  try {
    const r = await db.query("SELECT reparto_id FROM reparto_accesso WHERE tenant_id=$1 AND username=$2", [tenant, sess.utente]);
    return r.rows.length ? new Set(r.rows.map(x => Number(x.reparto_id))) : null;
  } catch (e) { if (manca(e)) return null; throw e; }
}
/* IL PERMESSO SCARICO (D-290): vale finche' `scade` non e' passata (NULL = mai). Si controlla a ogni lettura contro l'ora del database: non c'e' niente
   da spegnere, scaduto e' scaduto. Tollerante: senza la tabella (schema non ancora applicato) non c'e' nessun permesso. */
async function scaricoValido(db, tenant, sess) {
  if (!sess || sess.livello === 1 || sess.fonte === "env") return false;
  try {
    const r = await db.query("SELECT 1 FROM permesso_scarico WHERE tenant_id=$1 AND username=$2 AND (scade IS NULL OR scade > now())", [tenant, sess.utente]);
    return r.rows.length > 0;
  } catch (e) { if (!manca(e)) console.error("ordini scarico:", e && e.message); return false; }
}

const MAX_RIGHE = 400, MAX_CONSEGNA = 300, ARCH_PAGINA = 25, ARCH_MAX = 100;
const CTRL = /[\u0000-\u001f\u007f]/;
const CTRL_RIGHE = /[\u0000-\u0009\u000b-\u001f\u007f]/;       // il testo del messaggio: l'a capo si', il resto no
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const q3 = v => Math.round(Number(v) * 1000) / 1000;
const it = v => String(q3(v)).replace(".", ",");
function dataValida(s) {
  const m = ISO.exec(String(s || ""));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && s >= "2000-01-01" && s <= oggi();
}
function riga(v, max, obbl) {
  if (v == null || v === "") return obbl ? null : "";
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/\s+/g, " ");
  return (t || !obbl) && t.length <= max && !CTRL.test(t) ? t : null;
}
const quantitaOk = v => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 1000000 && Math.round(v * 1000) >= 1;
/* Il numero come lo scrive una persona: solo cifre, spazi e + ( ) . / -. Qui serve a WhatsApp, quindi la regola e' quella di wa.me
   (src/reparti_calc.js `numeroWa`): un numero italiano senza prefisso prende il 39, e dopo servono da 8 a 15 cifre. Un numero
   che il server salvasse e il link poi scartasse farebbe dire alla pagina «inserisci il numero» davanti a un numero gia' scritto. */
function numeroValido(v) {
  if (!/^[+\d\s().\/-]+$/.test(v)) return false;
  const s = v.trim();
  let d = s.replace(/\D/g, "");
  const intl = /^\s*(\+|00)/.test(s);
  if (/^\s*00/.test(s)) d = d.replace(/^00/, "");
  if (!intl && (d[0] === "3" || d[0] === "0") && d.length >= 6 && d.length <= 11) d = "39" + d;
  return d.length >= 8 && d.length <= 15;
}
/* La chiave del fornitore confrontata fra scritture: stessa normalizzazione leggera del client (maiuscole, spazi, forme societarie). */
const normForn = s => String(s == null ? "" : s).toUpperCase().replace(/\./g, "").replace(/\b(SRLS|SRL|SAS|SNC|SPA|SAPA)\b/g, " ")
  .replace(/,/g, " ").replace(/\s+/g, " ").trim();

/* Le righe del DB degli ordini -> ordini completi di righe e consegne. Una sola implementazione per lo stato di lavoro e per l'archivio. */
async function caricaOrdini(db, tenant, rows, conPrezzi) {
  const ids = rows.map(x => Number(x.id));
  const rg = ids.length ? await db.query("SELECT id, ordine_id, reparto_id, descrizione, unita, quantita, nota FROM ordine_riga WHERE tenant_id=$1 AND ordine_id = ANY($2::bigint[]) ORDER BY id", [tenant, ids]) : { rows: [] };
  /* IL VALORE DELL'ORDINE (Walter, 12/11: «sommando l'ultimo prezzo di ogni prodotto ordinato»): ogni riga porta `prezzo`, l'ultimo prezzo unitario di fattura di quel
     prodotto (stesso fornitore, stessa unita', come nel budget), o null se non e' mai stato fatturato. Solo a chi crea gli ordini: chi valida la consegna non vede i prezzi. */
  let prezzi = null;
  if (conPrezzi && rg.rows.length) {
    const fo = new Map(rows.map(x => [Number(x.id), x.fornitore]));
    prezzi = await ultimiPrezzi(db, tenant, rg.rows.map(x => ({ descrizione: x.descrizione, fornitore: fo.get(Number(x.ordine_id)), unita: x.unita })));
  }
  const fornDi = new Map(rows.map(x => [Number(x.id), x.fornitore]));
  const cs = ids.length ? await db.query("SELECT id, ordine_id, to_char(data,'YYYY-MM-DD') AS data, ddt, nota, chi, quando FROM consegna WHERE tenant_id=$1 AND ordine_id = ANY($2::bigint[]) ORDER BY id", [tenant, ids]) : { rows: [] };
  const cids = cs.rows.map(x => Number(x.id));
  const cr = cids.length ? await db.query("SELECT id, consegna_id, ordine_riga_id, reparto_id, descrizione, unita, quantita FROM consegna_riga WHERE tenant_id=$1 AND consegna_id = ANY($2::bigint[]) ORDER BY id", [tenant, cids]) : { rows: [] };
  const crPer = new Map();
  for (const x of cr.rows) { const k = Number(x.consegna_id); if (!crPer.has(k)) crPer.set(k, []); crPer.get(k).push({ id: Number(x.id), ordine_riga: x.ordine_riga_id == null ? null : Number(x.ordine_riga_id),
    reparto: Number(x.reparto_id), descrizione: x.descrizione, unita: x.unita || "", quantita: Number(x.quantita) }); }
  const csPer = new Map();
  for (const x of cs.rows) { const k = Number(x.ordine_id); if (!csPer.has(k)) csPer.set(k, []); csPer.get(k).push({ id: Number(x.id), data: x.data, ddt: x.ddt || "", nota: x.nota || "", chi: x.chi || "", righe: crPer.get(Number(x.id)) || [] }); }
  const rgPer = new Map();
  for (const x of rg.rows) { const k = Number(x.ordine_id); if (!rgPer.has(k)) rgPer.set(k, []); rgPer.get(k).push(Object.assign({ id: Number(x.id), reparto: Number(x.reparto_id), descrizione: x.descrizione, unita: x.unita || "", quantita: Number(x.quantita), nota: x.nota || "" },
    prezzi ? { prezzo: (pz => pz == null ? null : Math.round(pz * 10000) / 10000)(prezzoDi(prezzi, { fornitore: fornDi.get(k), descrizione: x.descrizione, unita: x.unita })) } : {})); }
  return rows.map(x => ({ id: Number(x.id), anno: x.anno == null ? null : Number(x.anno), numero: x.numero == null ? null : Number(x.numero), fornitore: x.fornitore, stato: x.stato, testo: x.testo, creato: x.creato, creato_da: x.creato_da || "",
    inviato_il: x.inviato_il, inviato_da: x.inviato_da || "", chiuso_il: x.chiuso_il, motivo_chiusura: x.motivo_chiusura || "",
    righe: rgPer.get(Number(x.id)) || [], consegne: csPer.get(Number(x.id)) || [] }));
}

async function leggiStato(db, tenant, conPrezzi, centriOrdine) {
  const t = await db.query("SELECT nome FROM tenant WHERE tenant_id=$1", [tenant]);
  /* l'e-mail e il ritardo (D-251) sono colonne/tabelle piu' recenti: se lo schema non e' ancora aggiornato si legge come prima, senza rompere la pagina */
  let c, ritardo = 3;
  try { c = await db.query("SELECT fornitore, whatsapp, note, email FROM fornitore_contatto WHERE tenant_id=$1 ORDER BY fornitore", [tenant]); }
  catch (e) { if (!manca(e) && !/column .*email/i.test(String(e.message))) throw e; c = await db.query("SELECT fornitore, whatsapp, note FROM fornitore_contatto WHERE tenant_id=$1 ORDER BY fornitore", [tenant]); }
  try { const ri = await db.query("SELECT giorni_ritardo FROM ordini_impostazione WHERE tenant_id=$1", [tenant]); if (ri.rows.length) ritardo = Number(ri.rows[0].giorni_ritardo); }
  catch (e) { if (!manca(e)) throw e; }
  const l = await db.query("SELECT id, reparto_id, descrizione, fornitore, unita, quantita, nota, in_prep FROM lista_riga WHERE tenant_id=$1 ORDER BY id", [tenant]);
  const o = await db.query(
    `SELECT id, anno, numero, fornitore, stato, testo, creato, creato_da, inviato_il, inviato_da, chiuso_il, motivo_chiusura FROM ordine
      WHERE tenant_id=$1 AND stato IN ('aperto','parziale')
      ORDER BY id DESC`, [tenant]);
  const ordiniOut = await caricaOrdini(db, tenant, o.rows, conPrezzi);
  /* gli ordini finiti da poco (D-250): la scheda «Consegne» mostra anche cio' che e' gia' arrivato, per centro */
  const rc = await db.query(
    `SELECT id, anno, numero, fornitore, stato, testo, creato, creato_da, inviato_il, inviato_da, chiuso_il, motivo_chiusura FROM ordine
      WHERE tenant_id=$1 AND stato IN ('consegnato','chiuso') AND creato > now() - interval '30 days'
      ORDER BY id DESC LIMIT 80`, [tenant]);
  const recentiOut = await caricaOrdini(db, tenant, rc.rows, conPrezzi);
  const budget = (await haBudget(db)) ? await leggiBudget(db, tenant, centriOrdine) : null;
  return {
    schema_ok: true, oggi: oggi(), locale: t.rows.length ? t.rows[0].nome : "", budget,
    contatti: c.rows.map(x => [x.fornitore, x.whatsapp || "", x.note || "", x.email || ""]), giorni_ritardo: ritardo,
    lista: l.rows.map(x => ({ id: Number(x.id), reparto: Number(x.reparto_id), descrizione: x.descrizione, fornitore: x.fornitore, unita: x.unita || "", quantita: Number(x.quantita), nota: x.nota || "", preparata: x.in_prep === true })),
    ordini: ordiniOut, recenti: recentiOut,
  };
}

const haBudget = async db => !!(await db.query("SELECT to_regclass('budget_ordini') IS NOT NULL AS ok")).rows[0].ok;
/* Per la pagina: i limiti scritti (centro, mese, importo), per ogni centro attivo quanto ha gia' ordinato nel mese corrente e quanto vale la lista di adesso,
   e per ogni fornitore della lista l'ANTEPRIMA di «Prepara l'ordine» (valore e eventuale sforamento), cosi' l'avviso c'e' prima del clic. */
async function leggiBudget(db, tenant, centriOrdine) {
  const mese = meseDi(oggi());
  const lista = (await db.query("SELECT id, reparto_id, descrizione, fornitore, unita, quantita, in_prep FROM lista_riga WHERE tenant_id=$1", [tenant])).rows;
  const righe = (await db.query("SELECT reparto_id, mese, importo FROM budget_ordini WHERE tenant_id=$1 AND voce='' ORDER BY mese, reparto_id", [tenant])).rows;
  const voci = (await db.query("SELECT reparto_id, mese, voce, importo FROM budget_ordini WHERE tenant_id=$1 AND voce <> '' ORDER BY mese, reparto_id, voce", [tenant])).rows;
  const reparti = (await db.query("SELECT id, nome FROM reparto WHERE tenant_id=$1 AND attivo ORDER BY id", [tenant])).rows;
  const ctx = await contestoBudget(db, tenant, mese, lista);
  const corrente = statoBudgetCon(ctx, reparti, lista);
  return { mese, righe: righe.map(x => [Number(x.reparto_id), x.mese, Number(x.importo)]), centri: corrente.centri, prodotti: corrente.prodotti,
    voci: voci.map(x => [Number(x.reparto_id), x.mese, x.voce, Number(x.importo)]), anteprima: anteprimaOrdini(ctx, lista.filter(x => x.in_prep === true && (!centriOrdine || centriOrdine.has(Number(x.reparto_id))))) };
}

/* L'ARCHIVIO DI TUTTI GLI ORDINI (03/11): gli ordini conclusi (consegnati o chiusi) di sempre, a pagine di ARCH_PAGINA, dal piu' recente. Filtri: `q`
   (fornitore, numero o prodotto), `stato` (consegnato | chiuso), `dal`/`al` (data di creazione). Chi usa solo alcuni centri vede solo gli ordini che li riguardano
   e solo le loro righe, come nello stato di lavoro. Non si carica insieme alla pagina: lo chiede il browser quando si apre la sezione. */
async function leggiArchivio(db, tenant, sp, ok, conPrezzi, centriOrdine) {
  const q = String(sp.get("q") || "").trim().slice(0, 100), stato = sp.get("stato"), dal = sp.get("dal"), al = sp.get("al");
  if (stato && stato !== "attesa" && stato !== "consegnato" && stato !== "chiuso") throw new DB.Rifiuto(400, "stato: attesa, consegnato o chiuso");
  for (const d of [dal, al]) if (d && !ISO.test(d)) throw new DB.Rifiuto(400, "data non valida (AAAA-MM-GG)");
  const pagina = Math.max(1, Math.min(100000, parseInt(sp.get("pagina"), 10) || 1));
  /* L'ARCHIVIO (12/11): ogni ordine INVIATO (anche se la merce deve ancora arrivare) e ogni ordine concluso. `attesa` = inviati con merce da ricevere. */
  const cond = ["o.tenant_id = $1", "(o.inviato_il IS NOT NULL OR o.stato IN ('consegnato','chiuso'))"], par = [tenant];
  const add = (sql, v) => { par.push(v); cond.push(sql.replace("?", "$" + par.length)); };
  if (stato === "attesa") cond.push("o.stato IN ('aperto','parziale')");
  else if (stato) add("o.stato = ?", stato);
  if (dal) add("o.creato >= (?::date)::timestamptz", dal);
  if (al) add("o.creato < ((?::date) + 1)::timestamptz", al);
  if (q) {
    const like = "%" + q.replace(/[\%_]/g, m => "\\" + m) + "%";
    par.push(like); const nl_ = "$" + par.length;
    const num = /^\d{1,9}$/.test(q) ? Number(q) : null;
    let sql = `o.fornitore ILIKE ${nl_} OR (o.numero::text || '/' || o.anno::text) ILIKE ${nl_}`;
    if (num != null) { par.push(num); sql += ` OR o.numero = $${par.length}`; }
    sql += ` OR EXISTS (SELECT 1 FROM ordine_riga r WHERE r.tenant_id = o.tenant_id AND r.ordine_id = o.id AND r.descrizione ILIKE ${nl_})`;
    cond.push("(" + sql + ")");
  }
  if (ok) { par.push([...ok]); cond.push(`EXISTS (SELECT 1 FROM ordine_riga r WHERE r.tenant_id = o.tenant_id AND r.ordine_id = o.id AND r.reparto_id = ANY($${par.length}::bigint[]))`); }
  const dove = cond.join(" AND ");
  const tot = Number((await db.query(`SELECT count(*)::int AS n FROM ordine o WHERE ${dove}`, par)).rows[0].n);
  const pagine = Math.max(1, Math.ceil(tot / ARCH_PAGINA)), pg = Math.min(pagina, pagine);
  const righe = (await db.query(
    `SELECT o.id, o.anno, o.numero, o.fornitore, o.stato, o.testo, o.creato, o.creato_da, o.inviato_il, o.inviato_da, o.chiuso_il, o.motivo_chiusura FROM ordine o
      WHERE ${dove} ORDER BY o.id DESC LIMIT ${ARCH_PAGINA} OFFSET ${(pg - 1) * ARCH_PAGINA}`, par)).rows;
  const ordini = await caricaOrdini(db, tenant, righe, conPrezzi);
  const filtrati = perCentri({ lista: [], ordini }, ok, centriOrdine).ordini;
  return { schema_ok: true, ordini: filtrati, totale: tot, pagina: pg, pagine, per_pagina: ARCH_PAGINA };
}

/* chi usa solo alcuni centri vede le righe di quei centri (lista, righe d'ordine, merce arrivata) e gli ordini che li riguardano */
function perCentri(stato, ok, centriOrdine = ok) {
  if (!ok && !centriOrdine) return stato;
  const mio = x => !ok || ok.has(x.reparto);
  const ordinabile = x => !centriOrdine || centriOrdine.has(x.reparto);
  const soloMiei = lista => (lista || []).map(o => {
    const gestibile = o.righe.length > 0 && o.righe.every(ordinabile);
    return Object.assign({}, o, {
      testo: gestibile ? o.testo : "", gestibile,
      righe: o.righe.filter(mio),
      consegne: o.consegne.map(c => Object.assign({}, c, { righe: c.righe.filter(mio) })).filter(c => c.righe.length),
    });
  }).filter(o => o.righe.length);
  const ordini = soloMiei(stato.ordini), recenti = soloMiei(stato.recenti);
  const budget = stato.budget && centriOrdine ? Object.assign({}, stato.budget, {
    righe: stato.budget.righe.filter(x => centriOrdine.has(x[0])), centri: stato.budget.centri.filter(ordinabile),
    prodotti: stato.budget.prodotti.filter(ordinabile), voci: stato.budget.voci.filter(x => centriOrdine.has(x[0])),
  }) : stato.budget;
  return Object.assign({}, stato, { lista: stato.lista.filter(ordinabile), ordini, recenti, budget });
}

/* IL BUDGET RIMANENTE si vede solo ai livelli 1 e 2 (19/11, Walter): al livello 3 la fascia «restano X su Y» e i limiti non partono dal server. L'account di emergenza conta come livello 1. */
const vedeBudget = sess => !!sess && (sess.fonte === "env" || sess.livello === 1 || sess.livello === 2);
const senzaBudget = (stato, sess) => (vedeBudget(sess) || !stato || !stato.budget ? stato : Object.assign({}, stato, { budget: null }));

module.exports = async function ordini(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg, extra) => { res.statusCode = codice; return res.end(JSON.stringify(Object.assign({ errore: msg }, extra || {}))); };
  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  /* Il cancello e' per AZIONE (D-217): leggere basta uno qualunque dei tre permessi; scrivere dipende da cosa si fa. Chi ha «reparti» (tutto) fa tutto. */
  const acc = await A.accesso(req, cfg, null);
  if (!acc.sess) return male(acc.codice, acc.errore);
  const ordP = PER.puo(acc.sess, "reparti") || PER.puo(acc.sess, "ordini_crea"), conP = PER.puo(acc.sess, "reparti") || PER.puo(acc.sess, "ordini_consegna");
  /* chi ha il permesso di Setup (benchmark) puo' scrivere i giorni di ritardo anche senza poter ordinare: e' un'impostazione, non un ordine (D-251) */
  const setupP = PER.eLivello1(acc.sess);          // D-312: Setup e' solo del livello 1
  if (!ordP && !conP && !setupP) return male(403, "non autorizzato: il tuo livello non ha questo permesso");
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;

  if ((req.method === "GET" || req.method === "HEAD") && /[?&]archivio=1\b/.test(String(req.url || ""))) {
    let ar;
    try {
      const centriOrdine = await centriDi(p, tenant, acc.sess), scarico = await scaricoValido(p, tenant, acc.sess);
      ar = await leggiArchivio(p, tenant, new URL(req.url, "http://x").searchParams, scarico ? null : centriOrdine, ordP, centriOrdine);
    }
    catch (e) {
      if (manca(e)) { res.statusCode = 200; return res.end(JSON.stringify({ schema_ok: false, ordini: [], totale: 0, pagina: 1, pagine: 1 })); }
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      console.error("ordini archivio:", e && e.message); return male(502, "database non raggiungibile");
    }
    res.statusCode = 200;
    if (req.method === "HEAD") return res.end();
    return res.end(JSON.stringify(ar));
  }
  if (req.method === "GET" || req.method === "HEAD") {
    let stato, elenco, scarico, t1;
    /* I TEMPI, visibili in DevTools > Network > /api/ordini > Timing > «Server Timing» (14/11: «la sezione Ordini e' lenta»): stato = le query degli ordini,
       centri = l'elenco dei centri della persona. Nessun dato, solo millisecondi. */
    const t0 = Date.now();
    try {
      elenco = await centriDi(p, tenant, acc.sess);
      scarico = await scaricoValido(p, tenant, acc.sess);
      t1 = Date.now();
      stato = await leggiStato(p, tenant, ordP, elenco);
    }
    catch (e) {
      if (!manca(e)) { console.error("ordini GET:", e && e.message); return male(502, "database non raggiungibile"); }
      stato = { schema_ok: false, oggi: oggi(), locale: "", contatti: [], lista: [], ordini: [] };
    }
    t1 = t1 || Date.now();
    /* con il permesso scarico la persona vede tutti i centri e tutti gli ordini (Consegne); le scritture restano quelle del suo permesso e dei suoi centri */
    const centri = scarico ? null : elenco, t2 = Date.now();
    res.setHeader("Server-Timing", "stato;dur=" + (t2 - t1) + ", centri;dur=" + (t1 - t0) + ", totale;dur=" + (t2 - t0));
    if (t2 - t0 > 3000) console.warn("ordini GET lento: stato " + (t2 - t1) + " ms, centri " + (t1 - t0) + " ms, ordini " + (stato.ordini || []).length + ", lista " + (stato.lista || []).length);
    res.statusCode = 200;
    if (req.method === "HEAD") return res.end();
    return res.end(JSON.stringify(Object.assign(senzaBudget(perCentri(stato, centri, elenco), acc.sess), { scarico, centri_ordine: elenco ? [...elenco] : null })));
  }

  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!c || typeof c !== "object" || Array.isArray(c)) return male(400, "body non valido");
  const AZ = { contatto, "riga-aggiungi": rigaAggiungi, "riga-modifica": rigaModifica, "riga-togli": rigaTogli, "riga-prepara": rigaPrepara, ritardo, "ordine-crea": ordineCrea,
    "ordine-testo": ordineTesto, "ordine-inviato": ordineInviato, "ordine-chiudi": ordineChiudi, "ordine-riapri": ordineRiapri,
    "ordine-elimina": ordineElimina, "ordine-riga": ordineRiga, "budget-imposta": budgetImposta, consegna: consegnaAzione, "consegna-elimina": consegnaElimina };
  const fn = Object.prototype.hasOwnProperty.call(AZ, c.azione) ? AZ[c.azione] : null;
  if (!fn) return male(400, "azione non riconosciuta");
  /* chi puo' solo consegnare scrive soltanto consegne; chi puo' solo ordinare scrive tutto tranne le consegne. I budget restano del livello 1 (lo dice l'azione stessa). */
  const eConsegna = c.azione === "consegna" || c.azione === "consegna-elimina";
  if (c.azione === "ritardo") { if (!setupP) return male(403, "non autorizzato: il ritardo si imposta da Setup, che e' solo del livello 1"); }
  else if (!ordP && !conP) return male(403, "non autorizzato: il tuo livello non ha questo permesso");
  else if (eConsegna ? !conP : !ordP)
    return male(403, eConsegna ? "non autorizzato: serve il permesso «Consegne — registrare»" : "non autorizzato: serve il permesso «Ordini — creare»");
  let stato, mioElenco, esito, scarico;
  try {
    mioElenco = await centriDi(p, tenant, acc.sess);
    scarico = await scaricoValido(p, tenant, acc.sess);
    stato = await DB.transazione(p, async (cli) => {
      if (mioElenco) await controllaCentri(cli, tenant, mioElenco, c);
      esito = await fn(cli, tenant, acc.sess, c, mioElenco);
      return perCentri(await leggiStato(cli, tenant, ordP, mioElenco), scarico ? null : mioElenco, mioElenco);
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message, e.extra);
    if (manca(e)) return male(503, "gli ordini non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
    console.error("ordini POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non è stato cambiato nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(Object.assign({ ok: true, scarico, centri_ordine: mioElenco ? [...mioElenco] : null,
    ...(c.azione === "ordine-crea" ? { ordine_id: esito } : esito?.spesa_liberata ? esito : {}) }, senzaBudget(stato, acc.sess))));
};
module.exports.effettoBudget = effettoBudget;

/* ------------------------------------------------------------------ utilita' */
/* Le righe d'acquisto sono limitate ai centri della persona. Creazione e invio verificano il perimetro sotto lock. */
async function controllaCentri(cli, tenant, ok, c) {
  const no = () => { throw new DB.Rifiuto(403, "non autorizzato: il tuo accesso è limitato ad alcuni centri e questo non è fra i tuoi"); };
  const az = c.azione;
  if (az === "contatto" || az === "ordine-crea" || az === "ordine-testo" || az === "ordine-inviato") return;
  if (az === "budget-imposta" || az === "ritardo") no();
  if (az === "riga-aggiungi") { if (!ok.has(Number(c.reparto))) no(); return; }
  if (az === "riga-prepara") {
    if (c.reparto != null) { if (!ok.has(Number(c.reparto))) no(); return; }
    const ids = Array.isArray(c.id) ? c.id.map(Number).filter(Number.isInteger) : [];
    if (ids.length) {
      const rr = (await cli.query("SELECT DISTINCT reparto_id FROM lista_riga WHERE tenant_id=$1 AND id = ANY($2::bigint[])", [tenant, ids])).rows;
      if (rr.some(r => !ok.has(Number(r.reparto_id)))) no();
    }
    return;
  }
  if (az === "riga-modifica" || az === "riga-togli") {
    const r = (await cli.query("SELECT reparto_id FROM lista_riga WHERE tenant_id=$1 AND id=$2", [tenant, Number(c.id)])).rows[0];
    if (r && !ok.has(Number(r.reparto_id))) no();
    return;
  }
  if (az === "consegna") {
    for (const x of Array.isArray(c.righe) ? c.righe : []) if (!ok.has(Number(x.reparto))) no();
    return;
  }
  no();
}
const rifiuta = (cod, msg) => { throw new DB.Rifiuto(cod, msg); };
async function repAttivo(cli, tenant, id) {
  const n = Number(id);
  if (!(Number.isInteger(n) && n > 0)) rifiuta(400, "centro non valido");
  const r = (await cli.query("SELECT nome, attivo FROM reparto WHERE tenant_id=$1 AND id=$2", [tenant, n])).rows[0];
  if (!r) rifiuta(404, "centro non trovato");
  return { id: n, nome: r.nome, attivo: !!r.attivo };
}
const nomiReparti = async (cli, tenant) => new Map((await cli.query("SELECT id, nome FROM reparto WHERE tenant_id=$1", [tenant])).rows.map(x => [Number(x.id), x.nome]));
const idPositivo = (v, nome) => { const n = Number(v); if (!(Number.isInteger(n) && n > 0)) rifiuta(400, nome + " non valido"); return n; };
async function ordineBloccato(cli, tenant, id) {
  const o = (await cli.query("SELECT id, fornitore, stato, testo, inviato_il FROM ordine WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenant, id])).rows[0];
  if (!o) rifiuta(404, "ordine non trovato");
  return o;
}
async function verificaInvioCentri(cli, tenant, id, centri) {
  if (!centri) return;
  const { rows } = await cli.query("SELECT DISTINCT reparto_id FROM ordine_riga WHERE tenant_id=$1 AND ordine_id=$2", [tenant, id]);
  if (!rows.length || rows.some(r => !centri.has(Number(r.reparto_id)))) rifiuta(403, "Puoi inviare solo ordini composti interamente dai tuoi centri di costo.");
}
/* Lo stato dell'ordine dalle consegne, PER PRODOTTO e non per riga di centro: chi riceve la merce puo' dare ai centri quantita'
   diverse da quelle ordinate (ne ordinano 10+10, ne arrivano 12+3), e cio' che conta e' che del prodotto sia arrivato tutto. */
async function ricalcolaStato(cli, tenant, ordineId) {
  const o = (await cli.query("SELECT stato FROM ordine WHERE tenant_id=$1 AND id=$2", [tenant, ordineId])).rows[0];
  if (!o || o.stato === "chiuso") return;
  const r = await cli.query(
    `SELECT upper(r.descrizione) AS d, upper(coalesce(r.unita, '')) AS u, sum(r.quantita) AS ordinata,
            coalesce(sum((SELECT sum(cr.quantita) FROM consegna_riga cr WHERE cr.tenant_id=r.tenant_id AND cr.ordine_riga_id=r.id)), 0) AS arrivata
       FROM ordine_riga r WHERE r.tenant_id=$1 AND r.ordine_id=$2 GROUP BY 1, 2`, [tenant, ordineId]);
  const arr = r.rows.map(x => [Number(x.ordinata), Number(x.arrivata)]);
  const tutto = arr.length > 0 && arr.every(([o2, a]) => a + 0.0005 >= o2);
  const qualcosa = arr.some(([, a]) => a > 0) || (await cli.query("SELECT 1 FROM consegna WHERE tenant_id=$1 AND ordine_id=$2 LIMIT 1", [tenant, ordineId])).rows.length > 0;
  const nuovo = tutto ? "consegnato" : qualcosa ? "parziale" : "aperto";
  if (nuovo !== o.stato) await cli.query("UPDATE ordine SET stato=$3 WHERE tenant_id=$1 AND id=$2", [tenant, ordineId, nuovo]);
}

/* ------------------------------------------------------------------ azioni */
async function contatto(cli, tenant, sess, c) {
  const forn = riga(c.fornitore, 300, true);
  if (!forn) rifiuta(400, "fornitore: da 1 a 300 caratteri, su una riga");
  const wa = c.whatsapp == null ? "" : String(c.whatsapp).trim();
  if (wa && !numeroValido(wa)) rifiuta(400, "numero WhatsApp non valido: un numero italiano o con il prefisso (+39…, 0039…), da 8 a 15 cifre; si può scrivere con spazi e trattini");
  const note = riga(c.note, 300, false);
  if (note === null) rifiuta(400, "nota: al massimo 300 caratteri, su una riga");
  /* l'indirizzo e-mail (D-251): uno solo, scritto come si scrive, senza spazi; si tiene in minuscolo */
  const email = c.email == null ? "" : String(c.email).trim().toLowerCase();
  if (email && !(email.length <= 200 && /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/.test(email))) rifiuta(400, "indirizzo e-mail non valido: ne serve uno solo, nella forma nome@dominio.it");
  /* il fornitore e' quello delle fatture, ma due scritture con nomi che dopo la normalizzazione coincidono sono lo stesso */
  const tutti = (await cli.query("SELECT fornitore, whatsapp, note, email FROM fornitore_contatto WHERE tenant_id=$1 FOR UPDATE", [tenant])).rows;
  const k = normForn(forn);
  const stesso = tutti.filter(x => normForn(x.fornitore) === k);
  const prima = stesso[0] || null;
  if (!wa && !note && !email) {
    for (const x of stesso) await cli.query("DELETE FROM fornitore_contatto WHERE tenant_id=$1 AND fornitore=$2", [tenant, x.fornitore]);
    if (prima && (prima.whatsapp || prima.email)) await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "fornitore_contatto", chiave: forn, etichetta: forn, campi: { whatsapp: { da: prima.whatsapp || null, a: null }, email: { da: prima.email || null, a: null } } });
    return;
  }
  const nome = prima ? prima.fornitore : forn;
  await cli.query(
    `INSERT INTO fornitore_contatto (tenant_id, fornitore, whatsapp, note, email, chi) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (tenant_id, fornitore) DO UPDATE SET whatsapp=EXCLUDED.whatsapp, note=EXCLUDED.note, email=EXCLUDED.email, chi=EXCLUDED.chi, quando=now()`,
    [tenant, nome, wa || null, note || null, email || null, sess.utente]);
  for (const x of stesso) if (x.fornitore !== nome) await cli.query("DELETE FROM fornitore_contatto WHERE tenant_id=$1 AND fornitore=$2", [tenant, x.fornitore]);
  const diff = AUD.delta(prima ? { whatsapp: prima.whatsapp || null, note: prima.note || null, email: prima.email || null } : { whatsapp: null, note: null, email: null }, { whatsapp: wa || null, note: note || null, email: email || null });
  if (diff) await AUD.scrivi(cli, tenant, sess, { azione: prima ? "modifica" : "crea", entita: "fornitore_contatto", chiave: nome, etichetta: nome, campi: diff });
}

async function rigaAggiungi(cli, tenant, sess, c) {
  const rep = await repAttivo(cli, tenant, c.reparto);
  if (!rep.attivo) rifiuta(400, "il centro «" + rep.nome + "» è archiviato");
  const desc = riga(c.descrizione, 500, true), forn = riga(c.fornitore, 300, true), unita = riga(c.unita, 20, false), nota = riga(c.nota, 300, false);
  if (!desc) rifiuta(400, "prodotto: da 1 a 500 caratteri, su una riga");
  if (!forn) rifiuta(400, "fornitore: da 1 a 300 caratteri, su una riga");
  if (unita === null) rifiuta(400, "unità: al massimo 20 caratteri");
  if (nota === null) rifiuta(400, "nota: al massimo 300 caratteri, su una riga");
  if (!quantitaOk(c.quantita)) rifiuta(400, "quantità: un numero maggiore di zero");
  const n = (await cli.query("SELECT count(*)::int AS n FROM lista_riga WHERE tenant_id=$1", [tenant])).rows[0].n;
  const cur = (await cli.query("SELECT id, quantita FROM lista_riga WHERE tenant_id=$1 AND reparto_id=$2 AND descrizione=$3 AND fornitore=$4 FOR UPDATE", [tenant, rep.id, desc, forn])).rows[0];
  if (cur) {
    const nuova = q3(Number(cur.quantita) + c.quantita);
    await cli.query("UPDATE lista_riga SET quantita=$3, unita=coalesce($4, unita), nota=coalesce($5, nota), chi=$6, quando=now() WHERE tenant_id=$1 AND id=$2",
      [tenant, cur.id, nuova, unita || null, nota || null, sess.utente]);
    await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "lista_riga", chiave: cur.id, etichetta: rep.nome + " · " + desc, campi: { quantita: { da: Number(cur.quantita), a: nuova } } });
    return;
  }
  if (n >= MAX_RIGHE) rifiuta(400, "la lista ha troppe righe (al massimo " + MAX_RIGHE + "): crea gli ordini");
  const r = await cli.query("INSERT INTO lista_riga (tenant_id, reparto_id, descrizione, fornitore, unita, quantita, nota, chi) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
    [tenant, rep.id, desc, forn, unita || null, q3(c.quantita), nota || null, sess.utente]);
  await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "lista_riga", chiave: Number(r.rows[0].id), etichetta: rep.nome + " · " + desc + " (" + forn + ")", campi: { quantita: { da: null, a: q3(c.quantita) } } });
}

async function rigaModifica(cli, tenant, sess, c) {
  if (c.quantita === 0) return rigaTogli(cli, tenant, sess, c);
  const id = idPositivo(c.id, "riga");
  const cur = (await cli.query("SELECT l.reparto_id, l.descrizione, l.fornitore, l.unita, l.quantita, l.nota, r.nome FROM lista_riga l JOIN reparto r ON r.tenant_id=l.tenant_id AND r.id=l.reparto_id WHERE l.tenant_id=$1 AND l.id=$2 FOR UPDATE", [tenant, id])).rows[0];
  if (!cur) rifiuta(404, "riga non trovata");
  const etichetta = cur.nome + " · " + cur.descrizione;
  let quantita = Number(cur.quantita), nota = cur.nota || null, forn = cur.fornitore, unita = cur.unita || null;
  if (c.unita !== undefined) { const u = riga(c.unita, 20, false); if (u === null) rifiuta(400, "unità: al massimo 20 caratteri"); unita = u || null; }
  if (c.quantita !== undefined) { if (!quantitaOk(c.quantita)) rifiuta(400, "quantità: un numero maggiore di zero (0 la toglie)"); quantita = q3(c.quantita); }
  if (c.nota !== undefined) { const n = riga(c.nota, 300, false); if (n === null) rifiuta(400, "nota: al massimo 300 caratteri, su una riga"); nota = n || null; }
  if (c.fornitore !== undefined) { const f = riga(c.fornitore, 300, true); if (!f) rifiuta(400, "fornitore: da 1 a 300 caratteri, su una riga"); forn = f; }
  if (forn !== cur.fornitore) {
    const dup = (await cli.query("SELECT 1 FROM lista_riga WHERE tenant_id=$1 AND reparto_id=$2 AND descrizione=$3 AND fornitore=$4 AND id <> $5", [tenant, cur.reparto_id, cur.descrizione, forn, id])).rows.length;
    if (dup) rifiuta(409, "questo prodotto c'è già nella lista di questo centro con quel fornitore");
  }
  const diff = AUD.delta({ quantita: Number(cur.quantita), unita: cur.unita || null, nota: cur.nota || null, fornitore: cur.fornitore }, { quantita, unita, nota, fornitore: forn });
  if (!diff) return;
  await cli.query("UPDATE lista_riga SET quantita=$3, nota=$4, fornitore=$5, unita=$7, chi=$6, quando=now() WHERE tenant_id=$1 AND id=$2", [tenant, id, quantita, nota, forn, sess.utente, unita]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "lista_riga", chiave: id, etichetta, campi: diff });
}

/* Una riga di un ordine gia' creato ma NON ancora inviato (19/11: «possibilita' di cambiare/cancellare un ordine prima dell'invio finale»). Dopo l'invio non si tocca:
   il fornitore ha gia' il messaggio. Se l'ultima riga viene tolta, l'ordine sparisce. */
async function ordineRiga(cli, tenant, sess, c) {
  const id = idPositivo(c.id, "riga");
  const togli = c.togli === true || c.quantita === 0;
  if (togli) await bloccaPassaggio(cli, tenant);
  const riferimento = (await cli.query("SELECT ordine_id FROM ordine_riga WHERE tenant_id=$1 AND id=$2", [tenant, id])).rows[0];
  if (!riferimento) rifiuta(404, "riga d'ordine non trovata");
  const o = await ordineBloccato(cli, tenant, Number(riferimento.ordine_id));
  const cur = (await cli.query("SELECT descrizione, quantita, servizio_spesa_ids FROM ordine_riga WHERE tenant_id=$1 AND id=$2 AND ordine_id=$3 FOR UPDATE", [tenant, id, o.id])).rows[0];
  if (!cur) rifiuta(404, "riga d'ordine non trovata");
  if (o.inviato_il) rifiuta(409, "l'ordine è già stato inviato: non si modifica più");
  const nCons = (await cli.query("SELECT count(*)::int AS n FROM consegna WHERE tenant_id=$1 AND ordine_id=$2", [tenant, o.id])).rows[0].n;
  if (nCons) rifiuta(409, "l'ordine ha delle consegne registrate: non si modifica");
  const etichetta = "Ordine a " + o.fornitore + " · " + cur.descrizione;
  if (togli) {
    await cli.query("DELETE FROM ordine_riga WHERE tenant_id=$1 AND id=$2", [tenant, id]);
    const spesa_liberata = await liberaSpesa(cli, tenant, [cur]);
    await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "ordine_riga", chiave: id, etichetta, campi: { quantita: { da: Number(cur.quantita), a: null } } });
    const resto = (await cli.query("SELECT count(*)::int AS n FROM ordine_riga WHERE tenant_id=$1 AND ordine_id=$2", [tenant, o.id])).rows[0].n;
    if (!resto) {
      await cli.query("DELETE FROM ordine WHERE tenant_id=$1 AND id=$2", [tenant, o.id]);
      await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "ordine", chiave: o.id, etichetta: "Ordine a " + o.fornitore + " (senza righe)", campi: null });
    }
    return { spesa_liberata };
  }
  if (!quantitaOk(c.quantita)) rifiuta(400, "quantità: un numero maggiore di zero (0 toglie la riga)");
  const q = q3(c.quantita);
  if (q === Number(cur.quantita)) return;
  await cli.query("UPDATE ordine_riga SET quantita=$3 WHERE tenant_id=$1 AND id=$2", [tenant, id, q]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ordine_riga", chiave: id, etichetta, campi: { quantita: { da: Number(cur.quantita), a: q } } });
}

async function rigaTogli(cli, tenant, sess, c) {
  const id = idPositivo(c.id, "riga");
  await bloccaPassaggio(cli, tenant);
  const cur = (await cli.query("SELECT l.descrizione, l.quantita, l.servizio_spesa_ids, r.nome FROM lista_riga l JOIN reparto r ON r.tenant_id=l.tenant_id AND r.id=l.reparto_id WHERE l.tenant_id=$1 AND l.id=$2 FOR UPDATE OF l", [tenant, id])).rows[0];
  if (!cur) rifiuta(404, "riga non trovata");
  await cli.query("DELETE FROM lista_riga WHERE tenant_id=$1 AND id=$2", [tenant, id]);
  const spesa_liberata = await liberaSpesa(cli, tenant, [cur]);
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "lista_riga", chiave: id, etichetta: cur.nome + " · " + cur.descrizione, campi: { quantita: { da: Number(cur.quantita), a: null } } });
  return { spesa_liberata };
}

/* ------------------------------------------------------------------ BUDGET DEGLI ORDINI (03/11/2026)
   Il budget di un centro per un mese (tabella `budget_ordini`) e' un LIMITE su cio' che quel centro ORDINA nel mese, non su cio' che gli
   viene fatturato (le fatture arrivano settimane dopo, il blocco sarebbe sempre in ritardo). Una riga d'ordine vale quantita' × ultimo prezzo
   di fattura di quel prodotto (stesso fornitore, stessa unita'). Un prodotto mai fatturato non ha un prezzo: vale 0 € e viene contato fra i
   «senza prezzo», senza inventare un importo. Il mese e' quello in cui l'ordine e' STATO CREATO. Nessuna riga di budget per il centro e il mese =
   nessun limite: il blocco scatta solo dove qualcuno ha scritto un importo. Chi supera il limite non puo' preparare l'ordine; solo il livello 1
   puo' forzarlo (`forza: true`), e la forzatura resta scritta sull'ordine e nel registro. */
const meseDi = d => String(d).slice(0, 7);
const MESE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const unitaChiave = u => String(u == null ? "" : u).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
/* l'ultimo prezzo unitario di fattura per (fornitore normalizzato, descrizione, unita'): Map(chiave → euro per unita') */
async function ultimiPrezzi(cli, tenant, righe) {
  const out = new Map();
  if (!righe.length) return out;
  const descr = [...new Set(righe.map(r => r.descrizione))];
  const q = await cli.query(
    `SELECT DISTINCT ON (f.fornitore, r.descrizione, r.unita) f.fornitore, r.descrizione, r.unita, r.qty, r.totale, r.prezzo_unitario
       FROM riga r JOIN fattura f ON f.tenant_id = r.tenant_id AND f.id_sdi = r.id_sdi
      WHERE r.tenant_id = $1 AND r.descrizione = ANY($2::text[]) AND f.e_nota_credito = false AND r.totale > 0.05 AND r.qty > 0
      ORDER BY f.fornitore, r.descrizione, r.unita, f.data DESC, r.n DESC`, [tenant, descr]);
  for (const x of q.rows) {
    const p = Number(x.prezzo_unitario) > 0 ? Number(x.prezzo_unitario) : Number(x.totale) / Number(x.qty);
    if (p > 0 && isFinite(p)) out.set(normForn(x.fornitore) + "\u0000" + x.descrizione + "\u0000" + unitaChiave(x.unita), p);
  }
  return out;
}
const prezzoDi = (mappa, r) => mappa.get(normForn(r.fornitore) + "\u0000" + r.descrizione + "\u0000" + unitaChiave(r.unita));
/* La voce di un limite PER PRODOTTO: «p|fornitore normalizzato|descrizione|EUR» oppure «…|KG»: l'ultimo pezzo e' la grandezza in cui e' scritto
   il limite (euro, oppure l'unita' del prodotto). Il limite del centro intero ha voce vuota. Nessuna colonna nuova: la chiave primaria
   (centro, mese, voce) tiene separati un limite in € e uno in kg dello stesso prodotto. */
const vocePr = (forn, desc, um) => "p|" + normForn(forn) + "|" + desc + "|" + um;
function leggiVoce(v) {
  if (typeof v !== "string" || v.slice(0, 2) !== "p|") return null;
  const a = v.split("|"), forn = a[1], um = a[a.length - 1], desc = a.slice(2, -1).join("|");
  return forn && desc && um ? { forn, desc, um } : null;
}
const stessoProdotto = (r, p) => normForn(r.fornitore) === p.forn && r.descrizione === p.desc;
/* Quanto valgono delle righe d'ordine: euro a ultimo prezzo di fattura (le righe senza prezzo si contano a parte), oppure quantita' in una unita'.
   `p` = null: tutto il centro, in euro. */
function valoreRighe(rr, prezzi, p, um) {
  let tot = 0, senza = 0;
  for (const r of rr) {
    if (p && !stessoProdotto(r, p)) continue;
    if (um && um !== "EUR") { if (unitaChiave(r.unita) === um) tot += Number(r.quantita); continue; }
    const pr = prezzoDi(prezzi, r);
    if (pr == null) senza++; else tot += Number(r.quantita) * pr;
  }
  return { tot: Math.round(tot * 100) / 100, senza };
}
/* TUTTO CIO' CHE SERVE AI CONTI DEL MESE, caricato una volta (3 query): i limiti, i nomi dei centri, le righe gia' ordinate nel mese da tutti i
   centri e i prezzi di cio' che e' stato ordinato o e' in lista. Il blocco di «Prepara l'ordine» e l'anteprima che la pagina mostra PRIMA del clic
   usano questo stesso contesto e la stessa funzione: non possono dire due cose diverse. `lista` = righe di lista_riga. */
async function contestoBudget(db, tenant, mese, lista) {
  const budget = (await db.query("SELECT reparto_id, voce, importo FROM budget_ordini WHERE tenant_id=$1 AND mese=$2", [tenant, mese])).rows;
  const nomi = await nomiReparti(db, tenant);
  const gia = (await db.query(
    `SELECT r.reparto_id, r.descrizione, r.fornitore, r.unita, r.quantita FROM ordine_riga r JOIN ordine o ON o.tenant_id = r.tenant_id AND o.id = r.ordine_id
      WHERE r.tenant_id = $1 AND to_char(o.creato AT TIME ZONE 'Europe/Rome', 'YYYY-MM') = $2`, [tenant, mese])).rows;
  const prezzi = await ultimiPrezzi(db, tenant, gia.concat(lista));
  return { mese, budget, nomi, gia, prezzi };
}
const dellaRep = (rr, rep) => rr.filter(x => Number(x.reparto_id) === rep);
/* Le righe che stanno per essere ordinate contro i limiti del mese: del centro e dei singoli prodotti. Vuoto = via libera. */
function sforamentiCon(ctx, righe) {
  const perCentro = new Map();
  for (const r of righe) { const k = Number(r.reparto_id); if (!perCentro.has(k)) perCentro.set(k, []); perCentro.get(k).push(r); }
  const out = [];
  for (const b of ctx.budget) {
    const rep = Number(b.reparto_id), nuove = perCentro.get(rep);
    if (!nuove) continue;
    const gia = dellaRep(ctx.gia, rep), nome = ctx.nomi.get(rep) || ("centro " + rep), limite = Number(b.importo);
    if (b.voce === "") {
      const og = valoreRighe(gia, ctx.prezzi), nu = valoreRighe(nuove, ctx.prezzi);
      const totale = Math.round((og.tot + nu.tot) * 100) / 100;
      if (totale > limite + 0.004)
        out.push({ reparto: rep, nome, prodotto: null, um: "EUR", budget: limite, gia: og.tot, nuovo: nu.tot, totale,
          oltre: Math.round((totale - limite) * 100) / 100, senza_prezzo: og.senza + nu.senza });
      continue;
    }
    const p = leggiVoce(b.voce);
    if (!p) continue;
    const nuovo = valoreRighe(nuove, ctx.prezzi, p, p.um);
    if (!(nuovo.tot > 0)) continue;                                   // il prodotto non e' in questo ordine
    const g = valoreRighe(gia, ctx.prezzi, p, p.um), totale = Math.round((g.tot + nuovo.tot) * 100) / 100;
    if (totale > limite + 0.004)
      out.push({ reparto: rep, nome, prodotto: p.desc, um: p.um, budget: limite, gia: g.tot, nuovo: nuovo.tot, totale,
        oltre: Math.round((totale - limite) * 100) / 100, senza_prezzo: g.senza + nuovo.senza });
  }
  return out;
}
async function sforamenti(cli, tenant, righe, mese) { return sforamentiCon(await contestoBudget(cli, tenant, mese, righe), righe); }
const euroIt = v => Number(v).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
const valIt = (v, um) => um === "EUR" ? euroIt(v) : Number(v).toLocaleString("it-IT", { maximumFractionDigits: 3 }) + " " + String(um).toLowerCase();
function testoSforo(s) {
  return s.map(x => "«" + x.nome + (x.prodotto ? " · " + x.prodotto : "") + "»: già ordinati " + valIt(x.gia, x.um) + " + questo ordine " + valIt(x.nuovo, x.um)
    + " = " + valIt(x.totale, x.um) + ", oltre il budget di " + valIt(x.budget, x.um) + " di " + valIt(x.oltre, x.um)).join("; ");
}

/* Lo stato dei budget del mese, per la pagina: per ogni centro il limite, quanto e' gia' ordinato e quanto vale la lista di adesso; i limiti dei prodotti. */
function statoBudgetCon(ctx, reparti, lista) {
  const out = { mese: ctx.mese, centri: [], prodotti: [] };
  for (const r of reparti) {
    const id = Number(r.id), gia = dellaRep(ctx.gia, id), inLista = dellaRep(lista, id);
    const mio = ctx.budget.find(x => Number(x.reparto_id) === id && x.voce === "");
    const og = valoreRighe(gia, ctx.prezzi), li = valoreRighe(inLista, ctx.prezzi);
    out.centri.push({ reparto: id, nome: r.nome, budget: mio ? Number(mio.importo) : null, ordinato: og.tot, senza_prezzo: og.senza, in_lista: li.tot, lista_senza_prezzo: li.senza });
    for (const b of ctx.budget) {
      if (Number(b.reparto_id) !== id) continue;
      const p = leggiVoce(b.voce);
      if (!p) continue;
      out.prodotti.push({ reparto: id, voce: b.voce, descrizione: p.desc, forn: p.forn, um: p.um, budget: Number(b.importo),
        ordinato: valoreRighe(gia, ctx.prezzi, p, p.um).tot, in_lista: valoreRighe(inLista, ctx.prezzi, p, p.um).tot });
    }
  }
  return out;
}
/* D-313 (Walter, 07/12: «dare evidenza di quando finisce il budget»): per ogni centro con un limite, cosa resta DOPO questo ordine. Stessi conti di
   `sforamentiCon` (gia' ordinato nel mese + righe dell'ordine), ma per TUTTI i centri toccati, non solo per chi sfora: la pagina dice «il budget finisce con
   questo ordine» prima del clic, non l'errore dopo. Solo il limite del centro (voce vuota), in euro. */
function effettoBudget(ctx, righe) {
  const perCentro = new Map();
  for (const r of righe) { const k = Number(r.reparto_id); if (!perCentro.has(k)) perCentro.set(k, []); perCentro.get(k).push(r); }
  const out = [];
  for (const b of ctx.budget) {
    if (b.voce !== "") continue;
    const rep = Number(b.reparto_id), nuove = perCentro.get(rep);
    if (!nuove) continue;
    const og = valoreRighe(dellaRep(ctx.gia, rep), ctx.prezzi), nu = valoreRighe(nuove, ctx.prezzi), limite = Number(b.importo);
    const dopo = Math.round((og.tot + nu.tot) * 100) / 100;
    out.push({ reparto: rep, nome: ctx.nomi.get(rep) || ("centro " + rep), budget: limite, dopo, resta: Math.round((limite - dopo) * 100) / 100, senza_prezzo: og.senza + nu.senza });
  }
  return out;
}
/* Per ogni fornitore della lista, cosa succederebbe se si preparasse l'ordine ADESSO: quanto vale e se sfora un limite. La pagina lo mostra
   prima del clic (il pulsante cambia, l'avviso c'e' gia'); `ids` sono le righe della lista, per agganciarlo al gruppo che la pagina disegna. */
function anteprimaOrdini(ctx, lista) {
  const gruppi = new Map();
  for (const l of lista) { const k = normForn(l.fornitore); let g = gruppi.get(k); if (!g) gruppi.set(k, g = { fornitore: l.fornitore, righe: [] }); g.righe.push(l); }
  return [...gruppi.values()].map(g => {
    const v = valoreRighe(g.righe, ctx.prezzi);
    return { fornitore: g.fornitore, ids: g.righe.map(l => Number(l.id)), valore: v.tot, senza_prezzo: v.senza, sforo: sforamentiCon(ctx, g.righe), effetto: effettoBudget(ctx, g.righe) };
  });
}

const MAX_VOCI_MESE = 300;
/* Scrive (o toglie, con importo null) UN limite. Non fa niente se il valore e' gia' quello. Una riga di registro per ogni cambiamento vero. */
async function scriviLimite(cli, tenant, sess, rep, mese, voce, nomeVoce, importo) {
  const cur = (await cli.query("SELECT importo FROM budget_ordini WHERE tenant_id=$1 AND reparto_id=$2 AND mese=$3 AND voce=$4 FOR UPDATE", [tenant, rep.id, mese, voce])).rows[0] || null;
  const etichetta = rep.nome + " · " + mese + (nomeVoce ? " · " + nomeVoce : "");
  const um = voce ? leggiVoce(voce).um : "EUR";
  if (importo === null) {
    if (!cur) return;
    await cli.query("DELETE FROM budget_ordini WHERE tenant_id=$1 AND reparto_id=$2 AND mese=$3 AND voce=$4", [tenant, rep.id, mese, voce]);
    await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "budget_ordini", chiave: rep.id + "|" + mese + "|" + voce, etichetta, campi: { limite: { da: valIt(cur.importo, um), a: null } } });
    return;
  }
  const imp = Math.round(importo * 100) / 100;
  if (cur && Number(cur.importo) === imp) return;
  if (!cur && voce) {
    const n = (await cli.query("SELECT count(*)::int AS n FROM budget_ordini WHERE tenant_id=$1 AND reparto_id=$2 AND mese=$3", [tenant, rep.id, mese])).rows[0].n;
    if (n >= MAX_VOCI_MESE) rifiuta(400, "troppi limiti per questo centro e questo mese (al massimo " + MAX_VOCI_MESE + ")");
  }
  await cli.query(
    `INSERT INTO budget_ordini (tenant_id, reparto_id, mese, voce, importo, chi) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (tenant_id, reparto_id, mese, voce) DO UPDATE SET importo=EXCLUDED.importo, chi=EXCLUDED.chi, quando=now()`, [tenant, rep.id, mese, voce, imp, sess.utente]);
  await AUD.scrivi(cli, tenant, sess, { azione: cur ? "modifica" : "crea", entita: "budget_ordini", chiave: rep.id + "|" + mese + "|" + voce, etichetta,
    campi: { limite: { da: cur ? valIt(cur.importo, um) : null, a: valIt(imp, um) } } });
}
const importoOk = v => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10000000);
/* budget-imposta { reparto, mese, importo }                              il limite del centro per un mese (importo null = lo toglie)
                   { reparto, mesi: [{mese, importo}] }                   lo stesso per piu' mesi in un colpo solo (fino a 12): «tutto l'anno»
                   { reparto, mese, prodotto: {descrizione, fornitore}, grandezza: "euro"|"unita", unita?, importo }   il limite di un prodotto */
async function budgetImposta(cli, tenant, sess, c) {
  if (sess.livello !== 1 && sess.fonte !== "env") rifiuta(403, "i budget li imposta solo il livello 1");
  const rep = await repAttivo(cli, tenant, c.reparto);
  if (Array.isArray(c.mesi)) {
    if (c.prodotto != null) rifiuta(400, "più mesi insieme valgono solo per il limite del centro");
    if (!c.mesi.length || c.mesi.length > 12) rifiuta(400, "mesi: da 1 a 12");
    const visti = new Set();
    for (const m of c.mesi) {
      if (!m || typeof m.mese !== "string" || !MESE.test(m.mese) || visti.has(m.mese)) rifiuta(400, "mese non valido o ripetuto");
      visti.add(m.mese);
      if (!importoOk(m.importo)) rifiuta(400, "importo: da 0 a 10.000.000 €");
    }
    for (const m of c.mesi) await scriviLimite(cli, tenant, sess, rep, m.mese, "", "", m.importo);
    return;
  }
  if (typeof c.mese !== "string" || !MESE.test(c.mese)) rifiuta(400, "mese: AAAA-MM");
  let voce = "", nomeVoce = "";
  if (c.prodotto != null) {
    const d = riga(c.prodotto && c.prodotto.descrizione, 500, true), f = riga(c.prodotto && c.prodotto.fornitore, 300, true);
    if (!d || !f || d.indexOf("|") >= 0) rifiuta(400, "prodotto o fornitore non validi");
    const g = c.grandezza === "unita" ? unitaChiave(c.unita) : "EUR";
    if (!g || (c.grandezza === "unita" && g === "EUR")) rifiuta(400, "unità del limite non valida");
    voce = vocePr(f, d, g); nomeVoce = d;
  } else if (c.voce != null && c.voce !== "") rifiuta(400, "voce non valida");
  if (!importoOk(c.importo)) rifiuta(400, "importo: da 0 a 10.000.000");
  await scriviLimite(cli, tenant, sess, rep, c.mese, voce, nomeVoce, c.importo);
}

/* Un ordine per fornitore: raccoglie le righe dei soli centri della persona. Il testo lo fa il client (ha i nomi dei centri e il locale);
   qui nasce vuoto e il client lo scrive con `ordine-testo`, cosi' resta modificabile e il server non conosce il formato. */
async function ordineCrea(cli, tenant, sess, c, centri) {
  const forn = riga(c.fornitore, 300, true);
  if (!forn) rifiuta(400, "fornitore non indicato");
  // Evita il ciclo di lock fra origini della festa, lista e ordine in consegna.
  await bloccaPassaggio(cli, tenant);
  /* il fornitore e' uno solo anche se nelle fatture e' scritto in modi diversi («ACME SRL», «Acme S.R.L.»): il client li raggruppa
     cosi' e il messaggio contiene i prodotti di tutte le grafie. Anche qui, altrimenti l'ordine registrato non coincide col testo
     inviato e le righe dell'altra grafia restano in lista e si riordinano due volte. */
  const k = normForn(forn);
  const tutte = (await cli.query("SELECT id, reparto_id, descrizione, fornitore, unita, quantita, nota, in_prep FROM lista_riga WHERE tenant_id=$1 ORDER BY id FOR UPDATE", [tenant])).rows;
  /* `solo_preparati` (D-250): l'ordine raccoglie SOLO i prodotti che sono stati «inviati» alla preparazione; gli altri restano nella lista del loro centro */
  const righe = tutte.filter(x => (!centri || centri.has(Number(x.reparto_id))) && normForn(x.fornitore) === k && (c.solo_preparati !== true || x.in_prep === true));
  if (!righe.length) rifiuta(400, c.solo_preparati === true ? "per questo fornitore non c'è niente in preparazione" : "nella lista non c'è niente da ordinare a questo fornitore");
  const testo = c.testo == null ? "" : String(c.testo);
  if (testo.length > 4000 || CTRL_RIGHE.test(testo)) rifiuta(400, "testo del messaggio non valido (al massimo 4000 caratteri)");
  /* IL BUDGET: oltre il limite del centro per il mese l'ordine non parte. Solo il livello 1 puo' forzarlo (`forza`), e resta scritto. */
  let sforo = [];
  if (await haBudget(cli)) {
    sforo = await sforamenti(cli, tenant, righe, meseDi(oggi()));
    if (sforo.length) {
      const puoForzare = sess.livello === 1 || sess.fonte === "env";
      if (!c.forza) throw new DB.Rifiuto(409, "Budget superato — " + testoSforo(sforo) + (puoForzare ? "" : ". Serve il livello 1 per forzare l'ordine o alzare il budget."), { sforo: sforo, puo_forzare: puoForzare });
      if (!puoForzare) throw new DB.Rifiuto(403, "Budget superato: solo il livello 1 può forzare l'ordine — " + testoSforo(sforo), { sforo: sforo, puo_forzare: false });
    }
  }
  /* IL NUMERO (Walter, 28/10: «generare automaticamente un numero e la relativa data»): progressivo per locale e per anno, assegnato qui,
     nella stessa transazione, con le righe dell'anno bloccate: due ordini creati insieme non prendono lo stesso numero. La data e' `creato`. */
  const anno = Number((await cli.query("SELECT extract(year FROM now() AT TIME ZONE 'Europe/Rome')::int AS a")).rows[0].a);
  await cli.query("SELECT id FROM ordine WHERE tenant_id=$1 AND anno=$2 FOR UPDATE", [tenant, anno]);
  const numero = Number((await cli.query("SELECT coalesce(max(numero), 0) + 1 AS n FROM ordine WHERE tenant_id=$1 AND anno=$2", [tenant, anno])).rows[0].n);
  const o = await cli.query("INSERT INTO ordine (tenant_id, anno, numero, fornitore, stato, testo, creato_da) VALUES ($1,$2,$3,$4,'aperto',$5,$6) RETURNING id", [tenant, anno, numero, forn, testo, sess.utente]);
  const oid = Number(o.rows[0].id);
  if (sforo.length) {
    await cli.query("UPDATE ordine SET sforato_da=$3, sforato_nota=$4 WHERE tenant_id=$1 AND id=$2", [tenant, oid, sess.utente, testoSforo(sforo).slice(0, 1000)]);
    await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ordine", chiave: oid, etichetta: "Budget forzato · ordine a " + forn, campi: { budget: { da: "entro il limite", a: testoSforo(sforo).slice(0, 900) } } });
  }
  const ids = righe.map(x => Number(x.id));
  await cli.query(
    `INSERT INTO ordine_riga (tenant_id, ordine_id, reparto_id, descrizione, fornitore, unita, quantita, nota, servizio_spesa_ids)
     SELECT $1, $2, l.reparto_id, l.descrizione, l.fornitore, l.unita, l.quantita, l.nota, l.servizio_spesa_ids FROM lista_riga l WHERE l.tenant_id=$1 AND l.id = ANY($3::bigint[]) ORDER BY l.id`, [tenant, oid, ids]);
  await cli.query("DELETE FROM lista_riga WHERE tenant_id=$1 AND id = ANY($2::bigint[])", [tenant, ids]);
  const tot = righe.length;
  await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "ordine", chiave: oid, etichetta: "Ordine n. " + numero + "/" + anno + " a " + forn, campi: { numero: { da: null, a: numero + "/" + anno }, righe: { da: null, a: tot } } });
  return oid;
}

/* DOPO QUANTI GIORNI UN PRODOTTO E' «IN RITARDO» (D-251, Walter 15/11): si imposta da Setup. 0 = nessun prodotto e' mai in ritardo. Uno per locale. */
async function ritardo(cli, tenant, sess, c) {
  if (!PER.eLivello1(sess)) rifiuta(403, "non autorizzato: il ritardo si imposta da Setup, che e' solo del livello 1");
  const g = c.giorni;
  if (!(Number.isInteger(g) && g >= 0 && g <= 60)) rifiuta(400, "giorni: un numero intero da 0 a 60 (0 = nessun ritardo)");
  const prima = (await cli.query("SELECT giorni_ritardo FROM ordini_impostazione WHERE tenant_id=$1 FOR UPDATE", [tenant])).rows[0];
  const era = prima ? Number(prima.giorni_ritardo) : 3;
  await cli.query(
    `INSERT INTO ordini_impostazione (tenant_id, giorni_ritardo, chi) VALUES ($1,$2,$3)
     ON CONFLICT (tenant_id) DO UPDATE SET giorni_ritardo=EXCLUDED.giorni_ritardo, chi=EXCLUDED.chi, quando=now()`, [tenant, g, sess.utente]);
  if (era !== g) await AUD.scrivi(cli, tenant, sess, { azione: prima ? "modifica" : "crea", entita: "ordini_impostazione", chiave: tenant, etichetta: "Ordini · giorni di ritardo",
    campi: { giorni_ritardo: { da: era, a: g } } });
}

/* «Invia →» (D-250): un prodotto, o tutti quelli di un centro, passano alla preparazione degli ordini (o tornano in lista). Un segno sulla riga, non un ordine. */
async function rigaPrepara(cli, tenant, sess, c) {
  if (typeof c.prepara !== "boolean") rifiuta(400, "prepara: vero o falso");
  let righe;
  if (c.reparto != null) {
    const rp = await repAttivo(cli, tenant, c.reparto);
    righe = (await cli.query("SELECT id, descrizione, in_prep FROM lista_riga WHERE tenant_id=$1 AND reparto_id=$2 ORDER BY id FOR UPDATE", [tenant, rp.id])).rows.map(x => Object.assign(x, { nome: rp.nome }));
  } else {
    const ids = Array.isArray(c.id) ? [...new Set(c.id.map(Number))] : [];
    if (!ids.length || ids.length > 300 || ids.some(n => !(Number.isInteger(n) && n > 0))) rifiuta(400, "righe non valide (da 1 a 300)");
    const nomi = await nomiReparti(cli, tenant);
    righe = (await cli.query("SELECT id, reparto_id, descrizione, in_prep FROM lista_riga WHERE tenant_id=$1 AND id = ANY($2::bigint[]) ORDER BY id FOR UPDATE", [tenant, ids])).rows
      .map(x => Object.assign(x, { nome: nomi.get(Number(x.reparto_id)) || "centro" }));
    if (righe.length !== ids.length) rifiuta(404, "qualche prodotto non è più nella lista: ricarica la pagina");
  }
  const da = righe.filter(x => (x.in_prep === true) !== c.prepara);
  if (!da.length) return;
  await cli.query("UPDATE lista_riga SET in_prep=$3 WHERE tenant_id=$1 AND id = ANY($2::bigint[])", [tenant, da.map(x => Number(x.id)), c.prepara]);
  await AUD.scriviMolte(cli, tenant, sess, da.map(x => ({ azione: "modifica", entita: "lista_riga", chiave: Number(x.id), etichetta: x.nome + " · " + x.descrizione,
    campi: { preparazione: { da: c.prepara ? "in lista" : "in preparazione", a: c.prepara ? "in preparazione" : "in lista" } } })));
}

async function ordineTesto(cli, tenant, sess, c, centri) {
  const id = idPositivo(c.id, "ordine");
  const testo = c.testo == null ? "" : String(c.testo);
  if (testo.length > 4000 || CTRL_RIGHE.test(testo)) rifiuta(400, "testo del messaggio non valido (al massimo 4000 caratteri)");
  const o = await ordineBloccato(cli, tenant, id);
  await verificaInvioCentri(cli, tenant, id, centri);
  if (o.testo === testo) return;
  await cli.query("UPDATE ordine SET testo=$3 WHERE tenant_id=$1 AND id=$2", [tenant, id, testo]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ordine", chiave: id, etichetta: "Ordine a " + o.fornitore, campi: { testo: { da: o.testo, a: testo } } });
}

async function ordineInviato(cli, tenant, sess, c, centri) {
  const id = idPositivo(c.id, "ordine");
  if (typeof c.inviato !== "boolean") rifiuta(400, "inviato: vero o falso");
  const o = await ordineBloccato(cli, tenant, id);
  await verificaInvioCentri(cli, tenant, id, centri);
  if (!!o.inviato_il === c.inviato) return;
  if (c.inviato) await cli.query("UPDATE ordine SET inviato_il=now(), inviato_da=$3 WHERE tenant_id=$1 AND id=$2", [tenant, id, sess.utente]);
  else await cli.query("UPDATE ordine SET inviato_il=NULL, inviato_da=NULL WHERE tenant_id=$1 AND id=$2", [tenant, id]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ordine", chiave: id, etichetta: "Ordine a " + o.fornitore, campi: { inviato: { da: !!o.inviato_il ? "sì" : "no", a: c.inviato ? "sì" : "no" } } });
}

async function ordineChiudi(cli, tenant, sess, c) {
  const id = idPositivo(c.id, "ordine");
  const motivo = riga(c.motivo, 300, false);
  if (motivo === null) rifiuta(400, "motivo: al massimo 300 caratteri, su una riga");
  const o = await ordineBloccato(cli, tenant, id);
  if (o.stato === "chiuso") return;
  await cli.query("UPDATE ordine SET stato='chiuso', chiuso_il=now(), chiuso_da=$3, motivo_chiusura=$4 WHERE tenant_id=$1 AND id=$2", [tenant, id, sess.utente, motivo || null]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ordine", chiave: id, etichetta: "Ordine a " + o.fornitore, campi: { stato: { da: o.stato, a: "chiuso" }, motivo: { da: null, a: motivo || null } } });
}

async function ordineRiapri(cli, tenant, sess, c) {
  const id = idPositivo(c.id, "ordine");
  const o = await ordineBloccato(cli, tenant, id);
  if (o.stato !== "chiuso") return;
  await cli.query("UPDATE ordine SET stato='aperto', chiuso_il=NULL, chiuso_da=NULL, motivo_chiusura=NULL WHERE tenant_id=$1 AND id=$2", [tenant, id]);
  await ricalcolaStato(cli, tenant, id);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ordine", chiave: id, etichetta: "Ordine a " + o.fornitore, campi: { stato: { da: "chiuso", a: "riaperto" } } });
}

async function ordineElimina(cli, tenant, sess, c) {
  const id = idPositivo(c.id, "ordine");
  await bloccaPassaggio(cli, tenant);
  const o = await ordineBloccato(cli, tenant, id);
  const n = (await cli.query("SELECT count(*)::int AS n FROM consegna WHERE tenant_id=$1 AND ordine_id=$2", [tenant, id])).rows[0].n;
  if (n) rifiuta(409, "l'ordine ha delle consegne registrate: non si elimina (si può chiudere)");
  const origini = o.inviato_il ? [] : (await cli.query("SELECT servizio_spesa_ids FROM ordine_riga WHERE tenant_id=$1 AND ordine_id=$2", [tenant, id])).rows;
  await cli.query("DELETE FROM ordine WHERE tenant_id=$1 AND id=$2", [tenant, id]);
  const spesa_liberata = await liberaSpesa(cli, tenant, origini);
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "ordine", chiave: id, etichetta: "Ordine a " + o.fornitore, campi: null });
  return { spesa_liberata };
}

/* La merce arrivata, divisa per centro. Ogni riga dice a quale riga d'ordine appartiene (o nessuna: non ordinata) e a quale centro. */
async function consegnaAzione(cli, tenant, sess, c) {
  const oid = idPositivo(c.ordine, "ordine");
  const o = await ordineBloccato(cli, tenant, oid);
  /* su un ordine chiuso la merce non si registra in silenzio: la consegna alimenta la divisione della spesa, ma lo stato non si
     ricalcolerebbe e la pagina non mostra il modulo. Si riapre l'ordine, poi si registra. */
  if (o.stato === "chiuso") rifiuta(409, "l'ordine è chiuso: riaprilo prima di registrare una consegna");
  const data = c.data == null || c.data === "" ? oggi() : c.data;
  if (!dataValida(data)) rifiuta(400, "data della consegna non valida (dal 2000 a oggi)");
  const ddt = riga(c.ddt, 60, false), nota = riga(c.nota, 300, false);
  if (ddt === null) rifiuta(400, "DDT: al massimo 60 caratteri, su una riga");
  if (nota === null) rifiuta(400, "nota: al massimo 300 caratteri, su una riga");
  if (!Array.isArray(c.righe) || !c.righe.length) rifiuta(400, "la consegna non ha righe");
  if (c.righe.length > MAX_CONSEGNA) rifiuta(400, "troppe righe in una consegna (al massimo " + MAX_CONSEGNA + ")");
  const rOrd = new Map((await cli.query("SELECT id, reparto_id, descrizione, unita FROM ordine_riga WHERE tenant_id=$1 AND ordine_id=$2", [tenant, oid])).rows.map(x => [Number(x.id), x]));
  const nomi = await nomiReparti(cli, tenant);
  const out = [];
  for (const x of c.righe) {
    if (!x || typeof x !== "object") rifiuta(400, "riga non valida");
    if (!quantitaOk(x.quantita)) rifiuta(400, "quantità arrivata: un numero maggiore di zero (le righe a zero non si mandano)");
    const rep = Number(x.reparto);
    if (!nomi.has(rep)) rifiuta(400, "centro non valido in una riga della consegna");
    let desc, unita, rid = null;
    if (x.ordine_riga != null) {
      rid = idPositivo(x.ordine_riga, "riga d'ordine");
      const r = rOrd.get(rid);
      if (!r) rifiuta(400, "una riga della consegna non appartiene a questo ordine");
      desc = r.descrizione; unita = r.unita || null;
    } else {
      desc = riga(x.descrizione, 500, true);
      if (!desc) rifiuta(400, "una riga non ordinata deve avere la descrizione del prodotto");
      unita = riga(x.unita, 20, false);
      if (unita === null) rifiuta(400, "unità: al massimo 20 caratteri");
    }
    out.push({ rid, rep, desc, unita: unita || null, q: q3(x.quantita) });
  }
  const cs = await cli.query("INSERT INTO consegna (tenant_id, ordine_id, data, ddt, nota, chi) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [tenant, oid, data, ddt || null, nota || null, sess.utente]);
  const cid = Number(cs.rows[0].id);
  for (const x of out)
    await cli.query("INSERT INTO consegna_riga (tenant_id, consegna_id, ordine_riga_id, reparto_id, descrizione, fornitore, unita, quantita) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [tenant, cid, x.rid, x.rep, x.desc, o.fornitore, x.unita, x.q]);
  await RIC.daConsegna(cli, tenant, sess, { id: cid, ordine: oid, fornitore: o.fornitore, data, ddt, righe: out });
  await ricalcolaStato(cli, tenant, oid);
  await aggiornaRicevute(cli, tenant, oid);
  const sommario = out.map(x => it(x.q) + " " + x.desc + " → " + nomi.get(x.rep)).slice(0, 8).join("; ") + (out.length > 8 ? "; …" : "");
  await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "consegna", chiave: cid, etichetta: "Consegna di " + o.fornitore + " del " + data.split("-").reverse().join("/"),
    campi: { righe: { da: null, a: out.length }, merce: { da: null, a: sommario } } });
}

async function consegnaElimina(cli, tenant, sess, c) {
  const id = idPositivo(c.id, "consegna");
  const riferimento = (await cli.query("SELECT ordine_id FROM consegna WHERE tenant_id=$1 AND id=$2", [tenant, id])).rows[0];
  if (!riferimento) rifiuta(404, "consegna non trovata");
  await ordineBloccato(cli, tenant, Number(riferimento.ordine_id));
  const cs = (await cli.query("SELECT c.ordine_id, to_char(c.data,'YYYY-MM-DD') AS data, o.fornitore FROM consegna c JOIN ordine o ON o.tenant_id=c.tenant_id AND o.id=c.ordine_id WHERE c.tenant_id=$1 AND c.id=$2 FOR UPDATE OF c", [tenant, id])).rows[0];
  if (!cs) rifiuta(404, "consegna non trovata");
  await RIC.annullaConsegna(cli, tenant, sess, id);
  await cli.query("DELETE FROM consegna WHERE tenant_id=$1 AND id=$2", [tenant, id]);
  await ricalcolaStato(cli, tenant, Number(cs.ordine_id));
  await aggiornaRicevute(cli, tenant, Number(cs.ordine_id));
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "consegna", chiave: id, etichetta: "Consegna di " + cs.fornitore + " del " + cs.data.split("-").reverse().join("/"), campi: null });
}

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", x => { d += x; if (d.length > 262144) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}
module.exports.normForn = normForn;
