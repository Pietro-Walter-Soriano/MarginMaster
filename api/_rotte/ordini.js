/* MEDUZA · /api/ordini — i numeri dei fornitori, la lista della spesa di ogni centro, gli ordini e le consegne (D-191).
 *
 *   GET  → { schema_ok, oggi, locale, contatti: [ [fornitore, whatsapp, note], … ],
 *            lista:    [ {id, reparto, descrizione, fornitore, unita, quantita, nota} ],
 *            ordini:   [ {id, fornitore, stato, testo, creato, inviato_il, inviato_da, chiuso_il, motivo_chiusura,
 *                         righe: [ {id, reparto, descrizione, unita, quantita, nota} ],      (una per centro e prodotto)
 *                         consegne: [ {id, data, ddt, nota, chi, righe: [ {id, ordine_riga, reparto, descrizione, unita, quantita} ]} ] } ] }
 *        (gli ordini: tutti gli aperti/parziali e gli ultimi 60 chiusi)
 *   POST body { azione, … }  → { ok, …lo stato di GET }
 *        contatto          { fornitore, whatsapp, note? }     il numero WhatsApp di un fornitore (vuoto = toglie)
 *        riga-aggiungi     { reparto, descrizione, fornitore, unita?, quantita, nota? }   un prodotto nella lista di un centro (somma se c'e' gia')
 *        riga-modifica     { id, quantita?, nota?, fornitore? }                           (quantita 0 = toglie)
 *        riga-togli        { id }
 *        ordine-crea       { fornitore }                      raccoglie le righe di quel fornitore di TUTTI i centri in un ordine
 *        ordine-testo      { id, testo }                      il messaggio, come lo ha scritto chi lo manda
 *        ordine-inviato    { id, inviato: bool }              «inviato» lo segna a mano chi ha mandato davvero il messaggio (D-109)
 *        ordine-chiudi     { id, motivo? }                    chiude con le mancanze: non arriveranno
 *        ordine-riapri     { id }
 *        ordine-elimina    { id }                             solo se non ha consegne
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

/* QUALE PERSONA USA QUALE CENTRO (D-196): lo stesso elenco di /api/reparti. Null = tutti i centri. Tollerante: senza tabella, tutti. */
async function centriDi(db, tenant, sess) {
  if (!sess || sess.livello === 1 || sess.fonte === "env") return null;
  try {
    const r = await db.query("SELECT reparto_id FROM reparto_accesso WHERE tenant_id=$1 AND username=$2", [tenant, sess.utente]);
    return r.rows.length ? new Set(r.rows.map(x => Number(x.reparto_id))) : null;
  } catch (e) { if (!manca(e)) console.error("ordini accesso:", e && e.message); return null; }
}

const MAX_RIGHE = 400, MAX_CONSEGNA = 300, MAX_CHIUSI = 60;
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

async function leggiStato(db, tenant) {
  const t = await db.query("SELECT nome FROM tenant WHERE tenant_id=$1", [tenant]);
  const c = await db.query("SELECT fornitore, whatsapp, note FROM fornitore_contatto WHERE tenant_id=$1 ORDER BY fornitore", [tenant]);
  const l = await db.query("SELECT id, reparto_id, descrizione, fornitore, unita, quantita, nota FROM lista_riga WHERE tenant_id=$1 ORDER BY id", [tenant]);
  const o = await db.query(
    `SELECT id, anno, numero, fornitore, stato, testo, creato, creato_da, inviato_il, inviato_da, chiuso_il, motivo_chiusura FROM ordine
      WHERE tenant_id=$1 AND (stato IN ('aperto','parziale') OR id IN (SELECT id FROM ordine WHERE tenant_id=$1 AND stato IN ('consegnato','chiuso') ORDER BY id DESC LIMIT ${MAX_CHIUSI}))
      ORDER BY id DESC`, [tenant]);
  const ids = o.rows.map(x => Number(x.id));
  const rg = ids.length ? await db.query("SELECT id, ordine_id, reparto_id, descrizione, unita, quantita, nota FROM ordine_riga WHERE tenant_id=$1 AND ordine_id = ANY($2::bigint[]) ORDER BY id", [tenant, ids]) : { rows: [] };
  const cs = ids.length ? await db.query("SELECT id, ordine_id, to_char(data,'YYYY-MM-DD') AS data, ddt, nota, chi, quando FROM consegna WHERE tenant_id=$1 AND ordine_id = ANY($2::bigint[]) ORDER BY id", [tenant, ids]) : { rows: [] };
  const cids = cs.rows.map(x => Number(x.id));
  const cr = cids.length ? await db.query("SELECT id, consegna_id, ordine_riga_id, reparto_id, descrizione, unita, quantita FROM consegna_riga WHERE tenant_id=$1 AND consegna_id = ANY($2::bigint[]) ORDER BY id", [tenant, cids]) : { rows: [] };
  const crPer = new Map();
  for (const x of cr.rows) { const k = Number(x.consegna_id); if (!crPer.has(k)) crPer.set(k, []); crPer.get(k).push({ id: Number(x.id), ordine_riga: x.ordine_riga_id == null ? null : Number(x.ordine_riga_id),
    reparto: Number(x.reparto_id), descrizione: x.descrizione, unita: x.unita || "", quantita: Number(x.quantita) }); }
  const csPer = new Map();
  for (const x of cs.rows) { const k = Number(x.ordine_id); if (!csPer.has(k)) csPer.set(k, []); csPer.get(k).push({ id: Number(x.id), data: x.data, ddt: x.ddt || "", nota: x.nota || "", chi: x.chi || "", righe: crPer.get(Number(x.id)) || [] }); }
  const rgPer = new Map();
  for (const x of rg.rows) { const k = Number(x.ordine_id); if (!rgPer.has(k)) rgPer.set(k, []); rgPer.get(k).push({ id: Number(x.id), reparto: Number(x.reparto_id), descrizione: x.descrizione, unita: x.unita || "", quantita: Number(x.quantita), nota: x.nota || "" }); }
  return {
    schema_ok: true, oggi: oggi(), locale: t.rows.length ? t.rows[0].nome : "",
    contatti: c.rows.map(x => [x.fornitore, x.whatsapp || "", x.note || ""]),
    lista: l.rows.map(x => ({ id: Number(x.id), reparto: Number(x.reparto_id), descrizione: x.descrizione, fornitore: x.fornitore, unita: x.unita || "", quantita: Number(x.quantita), nota: x.nota || "" })),
    ordini: o.rows.map(x => ({ id: Number(x.id), anno: x.anno == null ? null : Number(x.anno), numero: x.numero == null ? null : Number(x.numero), fornitore: x.fornitore, stato: x.stato, testo: x.testo, creato: x.creato, creato_da: x.creato_da || "",
      inviato_il: x.inviato_il, inviato_da: x.inviato_da || "", chiuso_il: x.chiuso_il, motivo_chiusura: x.motivo_chiusura || "",
      righe: rgPer.get(Number(x.id)) || [], consegne: csPer.get(Number(x.id)) || [] })),
  };
}

/* chi usa solo alcuni centri vede le righe di quei centri (lista, righe d'ordine, merce arrivata) e gli ordini che li riguardano */
function perCentri(stato, ok) {
  if (!ok || !stato.lista) return stato;
  const mio = x => ok.has(x.reparto);
  const ordini = (stato.ordini || []).map(o => Object.assign({}, o, {
    righe: o.righe.filter(mio),
    consegne: o.consegne.map(c => Object.assign({}, c, { righe: c.righe.filter(mio) })).filter(c => c.righe.length),
  })).filter(o => o.righe.length);
  return Object.assign({}, stato, { lista: stato.lista.filter(mio), ordini });
}

module.exports = async function ordini(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "reparti");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;

  if (req.method === "GET" || req.method === "HEAD") {
    let stato;
    try { stato = await leggiStato(p, tenant); }
    catch (e) {
      if (!manca(e)) { console.error("ordini GET:", e && e.message); return male(502, "database non raggiungibile"); }
      stato = { schema_ok: false, oggi: oggi(), locale: "", contatti: [], lista: [], ordini: [] };
    }
    res.statusCode = 200;
    if (req.method === "HEAD") return res.end();
    return res.end(JSON.stringify(perCentri(stato, await centriDi(p, tenant, acc.sess))));
  }

  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!c || typeof c !== "object" || Array.isArray(c)) return male(400, "body non valido");
  const AZ = { contatto, "riga-aggiungi": rigaAggiungi, "riga-modifica": rigaModifica, "riga-togli": rigaTogli, "ordine-crea": ordineCrea,
    "ordine-testo": ordineTesto, "ordine-inviato": ordineInviato, "ordine-chiudi": ordineChiudi, "ordine-riapri": ordineRiapri,
    "ordine-elimina": ordineElimina, consegna: consegnaAzione, "consegna-elimina": consegnaElimina };
  const fn = Object.prototype.hasOwnProperty.call(AZ, c.azione) ? AZ[c.azione] : null;
  if (!fn) return male(400, "azione non riconosciuta");
  const mioElenco = await centriDi(p, tenant, acc.sess);
  let stato;
  try {
    stato = await DB.transazione(p, async (cli) => {
      if (mioElenco) await controllaCentri(cli, tenant, mioElenco, c);
      await fn(cli, tenant, acc.sess, c);
      return perCentri(await leggiStato(cli, tenant), mioElenco);
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (manca(e)) return male(503, "gli ordini non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
    console.error("ordini POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non è stato cambiato nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(Object.assign({ ok: true }, stato)));
};

/* ------------------------------------------------------------------ utilita' */
/* Chi usa solo alcuni centri: ogni centro nominato nella richiesta (o proprietario della riga toccata) deve essere uno dei suoi. Gli ordini
   si preparano e si chiudono per fornitore (raccolgono le liste di TUTTI i centri): non sono suoi. I numeri dei fornitori sono di tutti. */
async function controllaCentri(cli, tenant, ok, c) {
  const no = () => { throw new DB.Rifiuto(403, "non autorizzato: il tuo accesso è limitato ad alcuni centri e questo non è fra i tuoi"); };
  const az = c.azione;
  if (az === "contatto") return;
  if (az === "riga-aggiungi") { if (!ok.has(Number(c.reparto))) no(); return; }
  if (az === "riga-modifica" || az === "riga-togli") {
    const r = (await cli.query("SELECT reparto_id FROM lista_riga WHERE tenant_id=$1 AND id=$2", [tenant, Number(c.id)])).rows[0];
    if (r && !ok.has(Number(r.reparto_id))) no();
    return;
  }
  if (az === "consegna") {
    for (const x of Array.isArray(c.righe) ? c.righe : []) if (!ok.has(Number(x.reparto))) no();
    return;
  }
  throw new DB.Rifiuto(403, "non autorizzato: il tuo accesso è limitato ad alcuni centri e gli ordini ai fornitori li prepara chi li usa tutti");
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
  /* il fornitore e' quello delle fatture, ma due scritture con nomi che dopo la normalizzazione coincidono sono lo stesso */
  const tutti = (await cli.query("SELECT fornitore, whatsapp, note FROM fornitore_contatto WHERE tenant_id=$1 FOR UPDATE", [tenant])).rows;
  const k = normForn(forn);
  const stesso = tutti.filter(x => normForn(x.fornitore) === k);
  const prima = stesso[0] || null;
  if (!wa && !note) {
    for (const x of stesso) await cli.query("DELETE FROM fornitore_contatto WHERE tenant_id=$1 AND fornitore=$2", [tenant, x.fornitore]);
    if (prima && prima.whatsapp) await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "fornitore_contatto", chiave: forn, etichetta: forn, campi: { whatsapp: { da: prima.whatsapp, a: null } } });
    return;
  }
  const nome = prima ? prima.fornitore : forn;
  await cli.query(
    `INSERT INTO fornitore_contatto (tenant_id, fornitore, whatsapp, note, chi) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (tenant_id, fornitore) DO UPDATE SET whatsapp=EXCLUDED.whatsapp, note=EXCLUDED.note, chi=EXCLUDED.chi, quando=now()`,
    [tenant, nome, wa || null, note || null, sess.utente]);
  for (const x of stesso) if (x.fornitore !== nome) await cli.query("DELETE FROM fornitore_contatto WHERE tenant_id=$1 AND fornitore=$2", [tenant, x.fornitore]);
  const diff = AUD.delta(prima ? { whatsapp: prima.whatsapp || null, note: prima.note || null } : { whatsapp: null, note: null }, { whatsapp: wa || null, note: note || null });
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
  const id = idPositivo(c.id, "riga");
  const cur = (await cli.query("SELECT l.reparto_id, l.descrizione, l.fornitore, l.unita, l.quantita, l.nota, r.nome FROM lista_riga l JOIN reparto r ON r.tenant_id=l.tenant_id AND r.id=l.reparto_id WHERE l.tenant_id=$1 AND l.id=$2 FOR UPDATE", [tenant, id])).rows[0];
  if (!cur) rifiuta(404, "riga non trovata");
  const etichetta = cur.nome + " · " + cur.descrizione;
  if (c.quantita !== undefined && c.quantita === 0) {
    await cli.query("DELETE FROM lista_riga WHERE tenant_id=$1 AND id=$2", [tenant, id]);
    await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "lista_riga", chiave: id, etichetta, campi: { quantita: { da: Number(cur.quantita), a: null } } });
    return;
  }
  let quantita = Number(cur.quantita), nota = cur.nota || null, forn = cur.fornitore;
  if (c.quantita !== undefined) { if (!quantitaOk(c.quantita)) rifiuta(400, "quantità: un numero maggiore di zero (0 la toglie)"); quantita = q3(c.quantita); }
  if (c.nota !== undefined) { const n = riga(c.nota, 300, false); if (n === null) rifiuta(400, "nota: al massimo 300 caratteri, su una riga"); nota = n || null; }
  if (c.fornitore !== undefined) { const f = riga(c.fornitore, 300, true); if (!f) rifiuta(400, "fornitore: da 1 a 300 caratteri, su una riga"); forn = f; }
  if (forn !== cur.fornitore) {
    const dup = (await cli.query("SELECT 1 FROM lista_riga WHERE tenant_id=$1 AND reparto_id=$2 AND descrizione=$3 AND fornitore=$4 AND id <> $5", [tenant, cur.reparto_id, cur.descrizione, forn, id])).rows.length;
    if (dup) rifiuta(409, "questo prodotto c'è già nella lista di questo centro con quel fornitore");
  }
  const diff = AUD.delta({ quantita: Number(cur.quantita), nota: cur.nota || null, fornitore: cur.fornitore }, { quantita, nota, fornitore: forn });
  if (!diff) return;
  await cli.query("UPDATE lista_riga SET quantita=$3, nota=$4, fornitore=$5, chi=$6, quando=now() WHERE tenant_id=$1 AND id=$2", [tenant, id, quantita, nota, forn, sess.utente]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "lista_riga", chiave: id, etichetta, campi: diff });
}

async function rigaTogli(cli, tenant, sess, c) {
  const id = idPositivo(c.id, "riga");
  const cur = (await cli.query("SELECT l.descrizione, l.quantita, r.nome FROM lista_riga l JOIN reparto r ON r.tenant_id=l.tenant_id AND r.id=l.reparto_id WHERE l.tenant_id=$1 AND l.id=$2 FOR UPDATE", [tenant, id])).rows[0];
  if (!cur) rifiuta(404, "riga non trovata");
  await cli.query("DELETE FROM lista_riga WHERE tenant_id=$1 AND id=$2", [tenant, id]);
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "lista_riga", chiave: id, etichetta: cur.nome + " · " + cur.descrizione, campi: { quantita: { da: Number(cur.quantita), a: null } } });
}

/* Un ordine per fornitore: raccoglie le righe di TUTTI i centri. Il testo lo fa il client (ha i nomi dei centri e il locale);
   qui nasce vuoto e il client lo scrive con `ordine-testo`, cosi' resta modificabile e il server non conosce il formato. */
async function ordineCrea(cli, tenant, sess, c) {
  const forn = riga(c.fornitore, 300, true);
  if (!forn) rifiuta(400, "fornitore non indicato");
  /* il fornitore e' uno solo anche se nelle fatture e' scritto in modi diversi («ACME SRL», «Acme S.R.L.»): il client li raggruppa
     cosi' e il messaggio contiene i prodotti di tutte le grafie. Anche qui, altrimenti l'ordine registrato non coincide col testo
     inviato e le righe dell'altra grafia restano in lista e si riordinano due volte. */
  const k = normForn(forn);
  const tutte = (await cli.query("SELECT id, reparto_id, descrizione, fornitore, unita, quantita, nota FROM lista_riga WHERE tenant_id=$1 ORDER BY id FOR UPDATE", [tenant])).rows;
  const righe = tutte.filter(x => normForn(x.fornitore) === k);
  if (!righe.length) rifiuta(400, "nella lista non c'è niente da ordinare a questo fornitore");
  const testo = c.testo == null ? "" : String(c.testo);
  if (testo.length > 4000 || CTRL_RIGHE.test(testo)) rifiuta(400, "testo del messaggio non valido (al massimo 4000 caratteri)");
  /* IL NUMERO (Walter, 28/10: «generare automaticamente un numero e la relativa data»): progressivo per locale e per anno, assegnato qui,
     nella stessa transazione, con le righe dell'anno bloccate: due ordini creati insieme non prendono lo stesso numero. La data e' `creato`. */
  const anno = Number((await cli.query("SELECT extract(year FROM now() AT TIME ZONE 'Europe/Rome')::int AS a")).rows[0].a);
  await cli.query("SELECT id FROM ordine WHERE tenant_id=$1 AND anno=$2 FOR UPDATE", [tenant, anno]);
  const numero = Number((await cli.query("SELECT coalesce(max(numero), 0) + 1 AS n FROM ordine WHERE tenant_id=$1 AND anno=$2", [tenant, anno])).rows[0].n);
  const o = await cli.query("INSERT INTO ordine (tenant_id, anno, numero, fornitore, stato, testo, creato_da) VALUES ($1,$2,$3,$4,'aperto',$5,$6) RETURNING id", [tenant, anno, numero, forn, testo, sess.utente]);
  const oid = Number(o.rows[0].id);
  const ids = righe.map(x => Number(x.id));
  await cli.query(
    `INSERT INTO ordine_riga (tenant_id, ordine_id, reparto_id, descrizione, fornitore, unita, quantita, nota)
     SELECT $1, $2, l.reparto_id, l.descrizione, l.fornitore, l.unita, l.quantita, l.nota FROM lista_riga l WHERE l.tenant_id=$1 AND l.id = ANY($3::bigint[]) ORDER BY l.id`, [tenant, oid, ids]);
  await cli.query("DELETE FROM lista_riga WHERE tenant_id=$1 AND id = ANY($2::bigint[])", [tenant, ids]);
  const tot = righe.length;
  await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "ordine", chiave: oid, etichetta: "Ordine n. " + numero + "/" + anno + " a " + forn, campi: { numero: { da: null, a: numero + "/" + anno }, righe: { da: null, a: tot } } });
}

async function ordineTesto(cli, tenant, sess, c) {
  const id = idPositivo(c.id, "ordine");
  const testo = c.testo == null ? "" : String(c.testo);
  if (testo.length > 4000 || CTRL_RIGHE.test(testo)) rifiuta(400, "testo del messaggio non valido (al massimo 4000 caratteri)");
  const o = await ordineBloccato(cli, tenant, id);
  if (o.testo === testo) return;
  await cli.query("UPDATE ordine SET testo=$3 WHERE tenant_id=$1 AND id=$2", [tenant, id, testo]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ordine", chiave: id, etichetta: "Ordine a " + o.fornitore, campi: { testo: { da: o.testo, a: testo } } });
}

async function ordineInviato(cli, tenant, sess, c) {
  const id = idPositivo(c.id, "ordine");
  if (typeof c.inviato !== "boolean") rifiuta(400, "inviato: vero o falso");
  const o = await ordineBloccato(cli, tenant, id);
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
  const o = await ordineBloccato(cli, tenant, id);
  const n = (await cli.query("SELECT count(*)::int AS n FROM consegna WHERE tenant_id=$1 AND ordine_id=$2", [tenant, id])).rows[0].n;
  if (n) rifiuta(409, "l'ordine ha delle consegne registrate: non si elimina (si può chiudere)");
  await cli.query("DELETE FROM ordine WHERE tenant_id=$1 AND id=$2", [tenant, id]);
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "ordine", chiave: id, etichetta: "Ordine a " + o.fornitore, campi: null });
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
  await ricalcolaStato(cli, tenant, oid);
  const sommario = out.map(x => it(x.q) + " " + x.desc + " → " + nomi.get(x.rep)).slice(0, 8).join("; ") + (out.length > 8 ? "; …" : "");
  await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "consegna", chiave: cid, etichetta: "Consegna di " + o.fornitore + " del " + data.split("-").reverse().join("/"),
    campi: { righe: { da: null, a: out.length }, merce: { da: null, a: sommario } } });
}

async function consegnaElimina(cli, tenant, sess, c) {
  const id = idPositivo(c.id, "consegna");
  const cs = (await cli.query("SELECT c.ordine_id, to_char(c.data,'YYYY-MM-DD') AS data, o.fornitore FROM consegna c JOIN ordine o ON o.tenant_id=c.tenant_id AND o.id=c.ordine_id WHERE c.tenant_id=$1 AND c.id=$2 FOR UPDATE OF c", [tenant, id])).rows[0];
  if (!cs) rifiuta(404, "consegna non trovata");
  await cli.query("DELETE FROM consegna WHERE tenant_id=$1 AND id=$2", [tenant, id]);
  await ricalcolaStato(cli, tenant, Number(cs.ordine_id));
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
