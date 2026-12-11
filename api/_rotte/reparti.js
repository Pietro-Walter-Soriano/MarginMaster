/* MEDUZA · /api/reparti — i centri di costo: i reparti di un locale, come si divide la spesa e i loro budget (D-190).
 *
 *   GET  → { schema_ok, puo_modificare,
 *            reparti:  [ {id, nome, emoji, colore, attivo}, … ],
 *            regole:   [ [livello, voce, reparto, quota], … ],            livello = categoria | sottocategoria | gruppo
 *            articoli: [ [descrizione, fornitore, reparto, quota], … ],
 *            articoli_esclusi: [ [descrizione, fornitore], … ],
 *            budget:   [ [reparto, livello, voce, modo, valore], … ] }    modo = euro (al mese) | var_pct
 *   POST body { azione: "reparto", id?, nome?, emoji?, attivo? }                       crea (senza id) o modifica un centro
 *        body { azione: "regola", livello, voce, quote: [{reparto, quota}] }           la divisione di una voce; quote [] = toglie la regola
 *        body { azione: "articolo", articoli: [{descrizione, fornitore}], quote: […], senza_centri?: boolean }
 *          quote [] + senza_centri true = nessun centro; quote [] senza flag = torna all'automatica
 *        body { azione: "budget", reparto, livello, voce, modo|null, valore }          un budget scritto a mano; modo null = torna all'automatico
 *        → { ok, …lo stato di GET } (il client si riallinea su quello, come in Accessi)
 *
 * «CENTRO DI COSTO» NEL LINGUAGGIO DEL CLIENTE, `reparto` NEL CODICE: `config/centri.json` e `src/centro.js` chiamano gia'
 * «centro» il LOCALE fisico (Tuka / Meduza = tenant). Qui si parla di cio' che sta DENTRO un locale.
 *
 * LA DIVISIONE E' SEMPRE IN PERCENTO E SOMMA 100. Una voce (o un prodotto) o non ha nessuna divisione (e la sua spesa
 * resta «non ripartita», dichiarata a schermo), o ne ha una completa: mai 60% su un totale che non torna. Il server lo
 * impone (in centesimi di punto, niente errori da virgola mobile) perche' un client sbagliato non scriva una divisione
 * che perde spesa. Si divide solo fra centri ATTIVI: uno archiviato non riceve piu' scelte nuove (le vecchie restano).
 *
 * IL BUDGET NON SI MATERIALIZZA. Di base e' la spesa dello stesso centro nel periodo precedente, calcolata dal client dalle
 * fatture: qui stanno solo le ECCEZIONI scritte a mano (importo al mese, o variazione % sul periodo precedente).
 *
 * Permesso (D-190/D-191): UNO solo, «reparti», per leggere e scrivere (dipende dai totali per categoria: la spesa e'
 * sommata per categoria). Walter, 27/10: «chi accede li' puo' fare tutto, per ora». Ogni scrittura lascia la sua riga di audit nella STESSA transazione (D-074). Il tenant
 * e' quello della sessione (D-165), mai la query. Finche' il Pi non applica lo schema le tabelle non ci sono: GET risponde
 * 200 con `schema_ok: false` e la vista lo dice, invece di un 502 che manda a cercare un guasto di rete.
 */
"use strict";
const A = require("../_lib/auth.js");
const P = require("../_lib/permessi.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");

const MAX_REPARTI = 8;                 // le tinte categoriche validate (dataviz): la nona non si inventa
const MAX_ARTICOLI = 500;
const SEP = " › ";
const PARTI = { categoria: 1, sottocategoria: 2, gruppo: 3 };
const CTRL = /[\u0000-\u001f\u007f]/;

const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const it = v => String(Number(v)).replace(".", ",");

/* Testo corto su una riga, tagliato ai bordi. Ritorna la stringa o null se non valido. */
function riga(v, max) {
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/\s+/g, " ");
  return t && t.length <= max && !CTRL.test(t) ? t : null;
}
/* Una voce di regola/budget: i nomi dell'albero di Articoli uniti da « › », tanti pezzi quanti ne dice il livello. */
function voceValida(livello, voce) {
  if (livello === "totale") return voce === "" ? "" : null;
  const n = PARTI[livello];
  if (!n || typeof voce !== "string" || voce.length > 400) return null;
  const pezzi = voce.split(SEP);
  if (pezzi.length !== n) return null;
  for (const p of pezzi) if (!p || p.trim() !== p || p.length > 120 || CTRL.test(p)) return null;
  return voce;
}
/* Le quote: { quote: [{reparto, cent}] } o { errore }. Vuote = nessuna divisione. */
function quoteValide(q) {
  if (!Array.isArray(q)) return { errore: "campo 'quote' non valido" };
  if (q.length > MAX_REPARTI) return { errore: "troppi centri in una sola divisione" };
  const out = [], visti = new Set();
  let somma = 0;
  for (const x of q) {
    if (!x || typeof x !== "object") return { errore: "quota non valida" };
    const id = Number(x.reparto);
    if (!Number.isInteger(id) || id < 1) return { errore: "centro non valido" };
    if (visti.has(id)) return { errore: "lo stesso centro compare due volte nella divisione" };
    visti.add(id);
    if (typeof x.quota !== "number" || !Number.isFinite(x.quota) || x.quota <= 0 || x.quota > 100)
      return { errore: "la quota di un centro deve essere fra 0 (escluso) e 100" };
    const cent = Math.round(x.quota * 100);
    if (cent < 1) return { errore: "quota troppo piccola" };
    out.push({ reparto: id, cent });
    somma += cent;
  }
  if (out.length && somma !== 10000) return { errore: "le quote devono sommare 100% (sommano " + it(somma / 100) + "%)" };
  return { quote: out };
}

/* Lo stato intero del locale, con il client `db` (pool o transazione: le query vanno in fila). */
async function leggiStato(db, tenant) {
  const r = await db.query("SELECT id, nome, emoji, colore, attivo FROM reparto WHERE tenant_id=$1 ORDER BY id", [tenant]);
  const g = await db.query("SELECT livello, valore, reparto_id, quota FROM reparto_regola WHERE tenant_id=$1 ORDER BY livello, valore, reparto_id", [tenant]);
  const a = await db.query("SELECT descrizione, fornitore, reparto_id, quota FROM reparto_articolo WHERE tenant_id=$1 ORDER BY descrizione, fornitore, reparto_id", [tenant]);
  const e = await db.query("SELECT descrizione, fornitore FROM reparto_articolo_escluso WHERE tenant_id=$1 ORDER BY descrizione, fornitore", [tenant]);
  const b = await db.query("SELECT reparto_id, livello, voce, modo, valore FROM reparto_budget WHERE tenant_id=$1 ORDER BY reparto_id, livello, voce", [tenant]);
  return {
    schema_ok: true,
    reparti: r.rows.map(x => ({ id: Number(x.id), nome: x.nome, emoji: x.emoji || "", colore: Number(x.colore) || 0, attivo: !!x.attivo })),
    regole: g.rows.map(x => [x.livello, x.valore, Number(x.reparto_id), Number(x.quota)]),
    articoli: a.rows.map(x => [x.descrizione, x.fornitore, Number(x.reparto_id), Number(x.quota)]),
    articoli_esclusi: e.rows.map(x => [x.descrizione, x.fornitore]),
    budget: b.rows.map(x => [Number(x.reparto_id), x.livello, x.voce, x.modo, Number(x.valore)]),
  };
}
const nomiDi = async (cli, tenant) => new Map((await cli.query("SELECT id, nome FROM reparto WHERE tenant_id=$1", [tenant]))
  .rows.map(x => [Number(x.id), x.nome]));
const testoQuote = (righe, nomi) => righe.length
  ? righe.map(x => (nomi.get(Number(x.reparto_id)) || "centro " + x.reparto_id) + " " + it(x.quota) + "%").join(", ") : "automatica";
const testoQuoteNuove = (quote, nomi) => quote.length
  ? quote.map(x => (nomi.get(x.reparto) || "centro " + x.reparto) + " " + it(x.cent / 100) + "%").join(", ") : "automatica";

/* I centri scelti devono esistere nel locale ed essere attivi. */
async function controllaAttivi(cli, tenant, quote) {
  if (!quote.length) return;
  const ids = quote.map(x => x.reparto);
  const r = await cli.query("SELECT id FROM reparto WHERE tenant_id=$1 AND attivo AND id = ANY($2::bigint[])", [tenant, ids]);
  if (r.rows.length !== ids.length) throw new DB.Rifiuto(400, "un centro della divisione non esiste o è archiviato");
}

/* QUALE PERSONA USA QUALE CENTRO (D-196). `reparto_accesso`: una riga = quella persona usa quel centro. Chi non ha righe usa tutti i centri;
   il livello 1 (e l'account di emergenza) li usa sempre tutti. Il server fa rispettare la regola in lettura (i centri che non puoi usare
   non ti arrivano) e in scrittura (non puoi mettere merce nel carrello di un centro che non usi). Tollerante: senza tabella, tutti i centri. */
async function centriConsentiti(db, tenant, sess) {
  if (!sess || sess.livello === 1 || sess.fonte === "env") return null;          // null = tutti
  try {
    const r = await db.query("SELECT reparto_id FROM reparto_accesso WHERE tenant_id=$1 AND username=$2", [tenant, sess.utente]);
    return r.rows.length ? r.rows.map(x => Number(x.reparto_id)) : null;
  } catch (e) { if (!manca(e)) console.error("reparti accesso:", e && e.message); return null; }
}
/* lo stato filtrato per chi ha un elenco di centri: i centri, le divisioni che li nominano, i flussi. Il resto non lo vede. */
function perChi(stato, consentiti) {
  if (!consentiti) return stato;
  const ok = new Set(consentiti);
  return Object.assign({}, stato, {
    reparti: stato.reparti.filter(x => ok.has(x.id)),
    regole: stato.regole.filter(x => ok.has(x[2])), articoli: stato.articoli.filter(x => ok.has(x[2])), articoli_esclusi: [], budget: stato.budget.filter(x => ok.has(x[0])),
    consegne: (stato.consegne || []).filter(x => ok.has(x[3])), ordini: (stato.ordini || []).filter(x => ok.has(x[3])), lista: (stato.lista || []).filter(x => ok.has(x[2])),
  });
}

module.exports = async function reparti(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };

  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  /* D-217: chi ha solo «Ordini — creare» o «Consegne — registrare» legge i centri (gli servono per la sua pagina) ma non scrive niente qui:
     divisioni, regole e budget dei Centri restano di chi ha «reparti». */
  const acc = await A.accesso(req, cfg, null);
  if (!acc.sess) return male(acc.codice, acc.errore);
  const pieno = P.puo(acc.sess, "reparti"), soloLettura = !pieno && (P.puo(acc.sess, "ordini_crea") || P.puo(acc.sess, "ordini_consegna"));
  if (!pieno && !(soloLettura && (req.method === "GET" || req.method === "HEAD"))) return male(403, "non autorizzato: il tuo livello non ha questo permesso");
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;
  const puoMod = pieno;                  // un solo permesso per tutta la sezione (D-191): chi entra puo' anche scrivere

  if (req.method === "GET" || req.method === "HEAD") {
    let stato;
    try { stato = await leggiStato(p, tenant); }
    catch (e) {
      if (!manca(e)) { console.error("reparti GET:", e && e.message); return male(502, "database non raggiungibile"); }
      stato = { schema_ok: false, reparti: [], regole: [], articoli: [], budget: [] };
    }
    /* I flussi che alimentano la divisione (D-191): cio' che e' ARRIVATO e cio' che e' stato ORDINATO, righe piatte
       [data, fornitore, descrizione, centro, quantita, id ordine]. Query a parte e tollerante: finche' il Pi non applica lo
       schema nuovo le tabelle non ci sono, e i centri devono funzionare lo stesso. */
    let consegne = [], ordini = [], lista = [];
    if (stato.schema_ok) {
      try {
        /* la lista della spesa di adesso: [fornitore, descrizione, centro, quantita]. Dice LIVE come si divide il prodotto fra i centri */
        const l = await p.query("SELECT fornitore, descrizione, reparto_id, quantita FROM lista_riga WHERE tenant_id=$1", [tenant]);
        lista = l.rows.map(x => [x.fornitore, x.descrizione, Number(x.reparto_id), Number(x.quantita)]);

        const c = await p.query(
          `SELECT to_char(c.data, 'YYYY-MM-DD') AS d, r.fornitore, r.descrizione, r.reparto_id, r.quantita, c.ordine_id, r.unita, o.anno, o.numero
             FROM consegna_riga r JOIN consegna c ON c.tenant_id = r.tenant_id AND c.id = r.consegna_id
             JOIN ordine o ON o.tenant_id = c.tenant_id AND o.id = c.ordine_id
            WHERE r.tenant_id = $1 AND c.data >= current_date - 800 ORDER BY c.data`, [tenant]);
        consegne = c.rows.map(x => [x.d, x.fornitore, x.descrizione, Number(x.reparto_id), Number(x.quantita), Number(x.ordine_id), x.unita || "", x.numero == null ? null : Number(x.numero), x.anno == null ? null : Number(x.anno)]);
        const o = await p.query(
          `SELECT to_char(o.creato AT TIME ZONE 'Europe/Rome', 'YYYY-MM-DD') AS d, o.fornitore, r.descrizione, r.reparto_id, r.quantita, o.id, r.unita
             FROM ordine_riga r JOIN ordine o ON o.tenant_id = r.tenant_id AND o.id = r.ordine_id
            WHERE r.tenant_id = $1 AND o.creato > now() - interval '800 days' ORDER BY o.creato`, [tenant]);
        ordini = o.rows.map(x => [x.d, x.fornitore, x.descrizione, Number(x.reparto_id), Number(x.quantita), Number(x.id), x.unita || ""]);
      } catch (e) { if (!manca(e)) console.error("reparti GET flussi:", e && e.message); }
    }
    res.statusCode = 200;
    if (req.method === "HEAD") return res.end();
    const consentiti = await centriConsentiti(p, tenant, acc.sess);
    const fuori = Object.assign({ puo_modificare: puoMod && !consentiti, consegne, ordini, lista }, stato);
    if (!pieno) fuori.articoli_esclusi = [];
    return res.end(JSON.stringify(consentiti ? perChi(fuori, consentiti) : fuori));
  }

  /* ---- POST ---- */
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || "")))
    return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!c || typeof c !== "object" || Array.isArray(c)) return male(400, "body non valido");

  /* chi ha un elenco di centri non cambia la struttura (centri, divisioni, budget): lo fa chi li gestisce. Il resto lo fanno gli Ordini. */
  if (await centriConsentiti(p, tenant, acc.sess)) return male(403, "non autorizzato: il tuo accesso è limitato ad alcuni centri e non può cambiarne la struttura");
  if (c.azione === "accesso") return male(400, "i centri delle persone si assegnano dalla schermata Accessi");
  let stato;
  try {
    stato = await DB.transazione(p, async (cli) => {
      if (c.azione === "reparto") await azioneReparto(cli, tenant, acc.sess, c);
      else if (c.azione === "regola") await azioneRegola(cli, tenant, acc.sess, c);
      else if (c.azione === "articolo") await azioneArticolo(cli, tenant, acc.sess, c);
      else if (c.azione === "budget") await azioneBudget(cli, tenant, acc.sess, c);
      else throw new DB.Rifiuto(400, "azione non riconosciuta");
      const st = await leggiStato(cli, tenant);
      return st;
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (manca(e)) return male(503, "i centri di costo non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
    console.error("reparti POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non è stato cambiato nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(Object.assign({ ok: true, puo_modificare: true }, stato)));
};

/* ------------------------------------------------------------------ azioni */
async function azioneReparto(cli, tenant, sess, c) {
  const creare = c.id == null;
  const id = creare ? null : Number(c.id);
  if (!creare && !(Number.isInteger(id) && id > 0)) throw new DB.Rifiuto(400, "centro non valido");
  const nome = c.nome === undefined ? undefined : riga(c.nome, 60);
  if (c.nome !== undefined && nome === null) throw new DB.Rifiuto(400, "nome: da 1 a 60 caratteri, su una riga");
  let emoji;
  if (c.emoji !== undefined) {
    emoji = c.emoji === null || c.emoji === "" ? null : riga(c.emoji, 8);
    if (c.emoji !== null && c.emoji !== "" && emoji === null) throw new DB.Rifiuto(400, "emoji: al massimo 8 caratteri");
  }
  if (c.attivo !== undefined && typeof c.attivo !== "boolean") throw new DB.Rifiuto(400, "attivo: vero o falso");
  if (creare && !nome) throw new DB.Rifiuto(400, "serve il nome del centro");

  const attivi = (await cli.query("SELECT id, colore FROM reparto WHERE tenant_id=$1 AND attivo", [tenant])).rows;
  const slotLibero = (esclusoId) => {
    const presi = new Set(attivi.filter(x => Number(x.id) !== esclusoId).map(x => Number(x.colore)));
    for (let s = 0; s < MAX_REPARTI; s++) if (!presi.has(s)) return s;
    return -1;
  };
  const doppio = async (n, escluso) => {
    if (!n) return;
    const r = await cli.query("SELECT 1 FROM reparto WHERE tenant_id=$1 AND lower(nome)=lower($2) AND id <> $3", [tenant, n, escluso || 0]);
    if (r.rows.length) throw new DB.Rifiuto(409, "esiste già un centro con questo nome (anche archiviato: si può riattivare)");
  };

  if (creare) {
    await doppio(nome, 0);
    const slot = slotLibero(0);
    if (slot < 0) throw new DB.Rifiuto(400, "al massimo " + MAX_REPARTI + " centri attivi: archiviane uno prima");
    const r = await cli.query(
      "INSERT INTO reparto (tenant_id, nome, emoji, colore, attivo, chi) VALUES ($1,$2,$3,$4,true,$5) RETURNING id",
      [tenant, nome, emoji || null, slot, sess.utente]);
    await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "reparto", chiave: Number(r.rows[0].id), etichetta: nome,
      campi: { nome: { da: null, a: nome }, emoji: { da: null, a: emoji || null } } });
    return;
  }

  const cur = (await cli.query("SELECT nome, emoji, colore, attivo FROM reparto WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenant, id])).rows[0];
  if (!cur) throw new DB.Rifiuto(404, "centro non trovato");
  const dopo = { nome: nome !== undefined ? nome : cur.nome, emoji: emoji !== undefined ? emoji : (cur.emoji || null),
    attivo: c.attivo !== undefined ? c.attivo : !!cur.attivo };
  let colore = Number(cur.colore);
  if (dopo.attivo && !cur.attivo) {
    /* riattivare: il suo slot puo' essere stato preso da un altro nel frattempo */
    if (attivi.some(x => Number(x.colore) === colore) || !(colore >= 0 && colore < MAX_REPARTI)) {
      colore = slotLibero(id);
      if (colore < 0) throw new DB.Rifiuto(400, "al massimo " + MAX_REPARTI + " centri attivi: archiviane uno prima");
    }
  }
  if (nome !== undefined && nome.toLowerCase() !== String(cur.nome).toLowerCase()) await doppio(nome, id);
  const diff = AUD.delta({ nome: cur.nome, emoji: cur.emoji || null, attivo: !!cur.attivo }, dopo);
  if (!diff && colore === Number(cur.colore)) return;
  await cli.query("UPDATE reparto SET nome=$3, emoji=$4, attivo=$5, colore=$6, chi=$7, quando=now() WHERE tenant_id=$1 AND id=$2",
    [tenant, id, dopo.nome, dopo.emoji, dopo.attivo, colore, sess.utente]);
  if (diff) await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "reparto", chiave: id, etichetta: dopo.nome, campi: diff });
}

async function azioneRegola(cli, tenant, sess, c) {
  if (!Object.prototype.hasOwnProperty.call(PARTI, c.livello)) throw new DB.Rifiuto(400, "livello: categoria, sottocategoria o gruppo");
  const voce = voceValida(c.livello, c.voce);
  if (voce === null) throw new DB.Rifiuto(400, "voce non valida: servono " + PARTI[c.livello] + " nome/i uniti da «" + SEP.trim() + "»");
  const q = quoteValide(c.quote);
  if (q.errore) throw new DB.Rifiuto(400, q.errore);
  await controllaAttivi(cli, tenant, q.quote);
  const nomi = await nomiDi(cli, tenant);
  const prima = (await cli.query(
    "SELECT reparto_id, quota FROM reparto_regola WHERE tenant_id=$1 AND livello=$2 AND valore=$3 ORDER BY reparto_id FOR UPDATE",
    [tenant, c.livello, voce])).rows;
  const da = testoQuote(prima, nomi);
  const a = testoQuoteNuove(q.quote.slice().sort((x, y) => x.reparto - y.reparto), nomi);
  await cli.query("DELETE FROM reparto_regola WHERE tenant_id=$1 AND livello=$2 AND valore=$3", [tenant, c.livello, voce]);
  for (const x of q.quote)
    await cli.query("INSERT INTO reparto_regola (tenant_id, livello, valore, reparto_id, quota, chi) VALUES ($1,$2,$3,$4,$5,$6)",
      [tenant, c.livello, voce, x.reparto, x.cent / 100, sess.utente]);
  if (da !== a)
    await AUD.scrivi(cli, tenant, sess, { azione: !prima.length ? "crea" : (!q.quote.length ? "cancella" : "modifica"),
      entita: "reparto_regola", chiave: c.livello + "|" + voce, etichetta: voce, campi: { divisione: { da, a } } });
}

async function azioneArticolo(cli, tenant, sess, c) {
  if (!Array.isArray(c.articoli) || !c.articoli.length) throw new DB.Rifiuto(400, "campo 'articoli' non valido");
  if (c.articoli.length > MAX_ARTICOLI) throw new DB.Rifiuto(400, "troppi prodotti in una sola richiesta (al massimo " + MAX_ARTICOLI + ")");
  const chiavi = new Map();
  for (const x of c.articoli) {
    const ok = v => typeof v === "string" && v.trim() !== "" && !CTRL.test(v);
    if (!x || typeof x !== "object" || !ok(x.descrizione) || x.descrizione.length > 500 || !ok(x.fornitore) || x.fornitore.length > 300)
      throw new DB.Rifiuto(400, "prodotto senza descrizione o fornitore");
    chiavi.set(x.descrizione + "\u0000" + x.fornitore, { d: x.descrizione, f: x.fornitore });
  }
  const q = quoteValide(c.quote);
  if (q.errore) throw new DB.Rifiuto(400, q.errore);
  if ((c.senza_centri !== undefined && typeof c.senza_centri !== "boolean") || (c.senza_centri && q.quote.length))
    throw new DB.Rifiuto(400, "scegli i centri oppure Nessun centro, non entrambi");
  // Due assegnazioni concorrenti non possono lasciare insieme un'esclusione e delle quote.
  await cli.query("SELECT pg_advisory_xact_lock(hashtext('marginmaster:reparto_articolo'), hashtext($1))", [tenant]);
  await controllaAttivi(cli, tenant, q.quote);
  const lista = [...chiavi.values()], ds = lista.map(x => x.d), fs = lista.map(x => x.f);
  const nomi = await nomiDi(cli, tenant);
  const pr = (await cli.query(
    `SELECT descrizione, fornitore, reparto_id, quota FROM reparto_articolo
      WHERE tenant_id=$1 AND (descrizione, fornitore) IN (SELECT * FROM unnest($2::text[], $3::text[]))
      ORDER BY reparto_id FOR UPDATE`, [tenant, ds, fs])).rows;
  const prima = new Map();
  for (const x of pr) { const k = x.descrizione + "\u0000" + x.fornitore; if (!prima.has(k)) prima.set(k, []); prima.get(k).push(x); }
  const filtro = "tenant_id=$1 AND (descrizione, fornitore) IN (SELECT * FROM unnest($2::text[], $3::text[]))";
  const esclusi = new Set((await cli.query("SELECT descrizione, fornitore FROM reparto_articolo_escluso WHERE " + filtro, [tenant, ds, fs]))
    .rows.map(x => x.descrizione + "\u0000" + x.fornitore));
  const a = c.senza_centri ? "nessun centro" : testoQuoteNuove(q.quote.slice().sort((x, y) => x.reparto - y.reparto), nomi);
  await cli.query(
    "DELETE FROM reparto_articolo WHERE tenant_id=$1 AND (descrizione, fornitore) IN (SELECT * FROM unnest($2::text[], $3::text[]))",
    [tenant, ds, fs]);
  if (c.senza_centri) await cli.query(
    `INSERT INTO reparto_articolo_escluso (tenant_id, descrizione, fornitore)
     SELECT $1::text, d, f FROM unnest($2::text[], $3::text[]) AS u(d,f) ON CONFLICT DO NOTHING`, [tenant, ds, fs]);
  else await cli.query("DELETE FROM reparto_articolo_escluso WHERE " + filtro, [tenant, ds, fs]);
  for (const x of q.quote)
    await cli.query(
      `INSERT INTO reparto_articolo (tenant_id, descrizione, fornitore, reparto_id, quota, chi)
       SELECT $1::text, d, f, $4::bigint, $5::numeric, $6::text FROM unnest($2::text[], $3::text[]) AS u(d, f)`,
      [tenant, ds, fs, x.reparto, x.cent / 100, sess.utente]);
  const tracce = [];
  for (const [k, v] of chiavi) {
    const pre = prima.get(k) || [];
    const da = esclusi.has(k) ? "nessun centro" : testoQuote(pre, nomi);
    if (da === a) continue;
    tracce.push({ azione: da === "automatica" ? "crea" : (a === "automatica" ? "cancella" : "modifica"), entita: "reparto_articolo",
      chiave: v.d + "|" + v.f, etichetta: v.d + " (" + v.f + ")", campi: { divisione: { da, a } } });
  }
  await AUD.scriviMolte(cli, tenant, sess, tracce);
}

async function azioneBudget(cli, tenant, sess, c) {
  const rep = Number(c.reparto);
  if (!(Number.isInteger(rep) && rep > 0)) throw new DB.Rifiuto(400, "centro non valido");
  if (c.livello !== "totale" && !Object.prototype.hasOwnProperty.call(PARTI, c.livello))
    throw new DB.Rifiuto(400, "livello: totale, categoria, sottocategoria o gruppo");
  const voce = voceValida(c.livello, c.voce == null ? "" : c.voce);
  if (voce === null) throw new DB.Rifiuto(400, "voce non valida");
  const modo = c.modo == null ? null : c.modo;
  if (modo !== null && modo !== "euro" && modo !== "var_pct" && modo !== "quota_pct") throw new DB.Rifiuto(400, "modo: euro, var_pct oppure quota_pct");
  if (modo === "quota_pct" && c.livello === "totale") throw new DB.Rifiuto(400, "la quota è una parte del budget di tutto il centro: non si dà al centro intero");
  let valore = null;
  if (modo !== null) {
    if (typeof c.valore !== "number" || !Number.isFinite(c.valore)) throw new DB.Rifiuto(400, "valore del budget non valido");
    valore = Math.round(c.valore * 100) / 100;
    if (modo === "euro" && (valore < 0 || valore > 10000000)) throw new DB.Rifiuto(400, "il budget in euro va da 0 a 10.000.000");
    if (modo === "var_pct" && (valore < -100 || valore > 1000)) throw new DB.Rifiuto(400, "la variazione va da −100% a +1000%");
    if (modo === "quota_pct" && (valore < 0 || valore > 100)) throw new DB.Rifiuto(400, "la quota va da 0% a 100%");
  }
  const r = (await cli.query("SELECT nome FROM reparto WHERE tenant_id=$1 AND id=$2", [tenant, rep])).rows[0];
  if (!r) throw new DB.Rifiuto(404, "centro non trovato");
  const cur = (await cli.query(
    "SELECT modo, valore FROM reparto_budget WHERE tenant_id=$1 AND reparto_id=$2 AND livello=$3 AND voce=$4 FOR UPDATE",
    [tenant, rep, c.livello, voce])).rows[0] || null;
  const txt = (m, v) => !m ? "automatico" : m === "euro" ? it(v) + " € al mese" : m === "quota_pct" ? it(v) + "% del budget del centro"
    : (Number(v) > 0 ? "+" : "") + it(v) + "% sul periodo di confronto";
  const da = cur ? txt(cur.modo, cur.valore) : "automatico", a = txt(modo, valore);
  if (modo === null) await cli.query("DELETE FROM reparto_budget WHERE tenant_id=$1 AND reparto_id=$2 AND livello=$3 AND voce=$4", [tenant, rep, c.livello, voce]);
  else await cli.query(
    `INSERT INTO reparto_budget (tenant_id, reparto_id, livello, voce, modo, valore, chi) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (tenant_id, reparto_id, livello, voce) DO UPDATE SET modo=EXCLUDED.modo, valore=EXCLUDED.valore, chi=EXCLUDED.chi, quando=now()`,
    [tenant, rep, c.livello, voce, modo, valore, sess.utente]);
  if (da !== a)
    await AUD.scrivi(cli, tenant, sess, { azione: !cur ? "crea" : (modo === null ? "cancella" : "modifica"), entita: "reparto_budget",
      chiave: rep + "|" + c.livello + "|" + voce, etichetta: r.nome + (voce ? SEP + voce : " · totale"), campi: { budget: { da, a } } });
}

module.exports.centriConsentiti = centriConsentiti;
function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", x => { d += x; if (d.length > 262144) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}
