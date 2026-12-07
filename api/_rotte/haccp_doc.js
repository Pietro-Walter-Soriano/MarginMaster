/* MEDUZA · /api/haccp_doc — la DOCUMENTAZIONE HACCP (D-280, Walter 23/11): schede di ricevimento materie prime (una per prodotto che arriva) e fogli
 * compilati (oggi: controllo infestanti).
 *
 *   GET ?cosa=ricevimenti [&nome=…&nome=…] [&stato=da_confermare|compilata|annullata] [&dal=AAAA-MM-GG&al=AAAA-MM-GG] [&id=N]
 *        → { schema_ok, puo_scrivere, locale, da_confermare, ricevimenti: [ {id, prodotto, fornitore, data_ricevimento, tipo_merce, trasporto, controlli,
 *            doc_regolari, lotto, rif_documento, provvedimenti, addetto, stato, automatica, ordine_id, id_sdi, n_riga, …} ] }
 *   GET ?cosa=documenti&tipo=infestanti → { schema_ok, puo_scrivere, locale, documenti: [ {id, tipo, data, dati, chi, modificato, modificato_da} ] }
 *   POST { azione: "ricevimento-salva", id?, prodotto, fornitore, data_ricevimento, tipo_merce, trasporto, controlli, doc_regolari, lotto, rif_documento, provvedimenti, addetto }
 *   POST { azione: "ricevimento-elimina", id }    una scheda nata dalla fattura si ANNULLA (resta, cosi' non la ricrea); una scritta a mano si cancella
 *   POST { azione: "ricevimento-ripristina", id } una annullata torna da confermare
 *   POST { azione: "documento-salva", id?, tipo, data, dati }      |   POST { azione: "documento-elimina", id }
 *
 * D-320: la scheda nasce alla registrazione di una consegna. Se manca una consegna, resta il ripiego dalla fattura di un ordine inviato (D-280).
 * I «Sì» iniziali sono proposte in una bozza `da_confermare`, non controlli verificati. Non si inventano trasporto, lotto o addetto.
 *
 * Permessi: leggere = «tracciabilita», scrivere = «tracciabilita_modifica» (gli stessi del registro HACCP). Ogni scrittura ha la sua riga di registro nella STESSA
 * transazione e la copia per il ripristino dal trigger. Il tenant e' quello della sessione. Senza le tabelle GET risponde 200 `schema_ok:false`.
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const { chiaveForn } = require("../_lib/fornitore_chiave.js");
const FB = require("../_lib/famiglie_fb.js");
const { CONTROLLI, CONTROLLI_BOZZA } = require("../_lib/ricevimento.js");

const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RIC = 2000, MAX_DOC = 300, MAX_DATI = 60000, GIORNI_ORDINE = 120;
const TIPI_DOC = new Set(["infestanti"]);

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "";
    req.on("data", c => { d += c; if (d.length > 131072) { req.destroy(); ko(new Error("troppo grande")); } });
    req.on("end", () => ok(d));
    req.on("error", ko);
  });
}
function testo(v, nome, max, obbligatorio) {
  if (v == null || String(v).trim() === "") { if (obbligatorio) throw new DB.Rifiuto(400, nome + ": scrivi qualcosa"); return null; }
  if (typeof v !== "string") throw new DB.Rifiuto(400, nome + " non valido");
  const t = v.replace(/\r\n?/g, "\n").trim();
  if (t.length > max) throw new DB.Rifiuto(400, nome + ": al massimo " + max + " caratteri");
  if (CTRL.test(t)) throw new DB.Rifiuto(400, nome + ": contiene caratteri non ammessi");
  return t;
}
function dataIso(v, nome) {
  if (typeof v !== "string" || !ISO.test(v)) throw new DB.Rifiuto(400, nome + ": data non valida");
  const d = new Date(v + "T00:00:00Z");
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new DB.Rifiuto(400, nome + ": data non valida");
  return v;
}
const idDi = v => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new DB.Rifiuto(400, "id non valido"); return n; };

/* I cinque controlli: { chiave: { v: "si" | "no" | null, nota: testo | null } }. Chiavi sconosciute: rifiutate, non ignorate in silenzio. */
function controlli(c) {
  const out = {};
  if (c == null) c = {};
  if (typeof c !== "object" || Array.isArray(c)) throw new DB.Rifiuto(400, "controlli non validi");
  for (const k of Object.keys(c)) if (!CONTROLLI.includes(k)) throw new DB.Rifiuto(400, "controllo sconosciuto: " + k);
  for (const k of CONTROLLI) {
    const x = c[k] || {};
    if (typeof x !== "object" || Array.isArray(x)) throw new DB.Rifiuto(400, "controllo non valido: " + k);
    if (x.v != null && x.v !== "si" && x.v !== "no") throw new DB.Rifiuto(400, "controllo non valido: " + k);
    out[k] = { v: x.v || null, nota: testo(x.nota, "note", 500, false) };
  }
  return out;
}
const completa = (ctl, trasporto) => !!trasporto && CONTROLLI.every(k => ctl[k] && ctl[k].v);

const COL = `id, prodotto, fornitore, to_char(data_ricevimento,'YYYY-MM-DD') AS data_ricevimento, tipo_merce, trasporto, controlli, doc_regolari, lotto, rif_documento,
  provvedimenti, addetto, stato, automatica, ordine_id, ordine_riga_id, consegna_id, id_sdi, n_riga, chi, creato, modificato, modificato_da`;
const rigaRic = x => Object.assign({}, x, { id: Number(x.id), ordine_id: x.ordine_id == null ? null : Number(x.ordine_id),
  ordine_riga_id: x.ordine_riga_id == null ? null : Number(x.ordine_riga_id), consegna_id: x.consegna_id == null ? null : Number(x.consegna_id) });

/* ---------------------------------------------------------------- la scheda che nasce dalla fattura */
const ultimaGen = new Map();
async function generaDaFatture(p, tenant) {
  const t = ultimaGen.get(tenant) || 0;
  if (Date.now() - t < 20000) return 0;
  ultimaGen.set(tenant, Date.now());
  let n = 0;
  await DB.transazione(p, async cli => {
    const ord = (await cli.query(
      `SELECT o.id AS oid, o.fornitore AS ofor, to_char(o.inviato_il AT TIME ZONE 'Europe/Rome','YYYY-MM-DD') AS inviato, rg.id AS rid, rg.descrizione, rg.fornitore AS rfor
         FROM ordine o JOIN ordine_riga rg ON rg.tenant_id = o.tenant_id AND rg.ordine_id = o.id
        WHERE o.tenant_id = $1 AND o.inviato_il IS NOT NULL AND o.inviato_il > now() - interval '${GIORNI_ORDINE} days'
          AND NOT EXISTS (SELECT 1 FROM ricevimento x WHERE x.tenant_id=o.tenant_id AND x.automatica AND x.ordine_id=o.id AND x.prodotto=rg.descrizione)
        ORDER BY o.inviato_il, rg.id LIMIT 2000`, [tenant])).rows;
    if (!ord.length) return;
    const da = ord.reduce((m, r) => (r.inviato < m ? r.inviato : m), ord[0].inviato);
    const fat = (await cli.query(
      `SELECT f.id_sdi, f.numero, to_char(f.data,'YYYY-MM-DD') AS data, f.fornitore, r.n, r.descrizione, r.lotto, r.categoria
         FROM riga r JOIN fattura f ON f.tenant_id = r.tenant_id AND f.id_sdi = r.id_sdi
        WHERE r.tenant_id = $1 AND f.e_nota_credito = false AND f.data >= $2::date AND r.qty > 0 AND r.descrizione = ANY($3::text[])
          AND NOT EXISTS (SELECT 1 FROM ricevimento x WHERE x.tenant_id = r.tenant_id AND x.id_sdi = r.id_sdi AND x.n_riga = r.n)
        ORDER BY f.data, r.id_sdi, r.n LIMIT 5000`, [tenant, da, [...new Set(ord.map(r => r.descrizione))]])).rows;
    if (!fat.length) return;
    const mappa = FB.mappaConfig(), scelte = await FB.sceltePerFamiglia(cli, tenant, mappa);
    const alimenti = fat.filter(f => FB.rigaBuona(f, f.fornitore, mappa, scelte));
    const prodotti = new Set();
    const usate = new Set(), nuove = [];
    for (const o of ord) {
      const kf = chiaveForn(o.rfor || o.ofor);
      const k = JSON.stringify([o.oid, o.descrizione]);
      if (prodotti.has(k)) continue;
      const f = alimenti.find(x => !usate.has(x.id_sdi + "|" + x.n) && x.descrizione === o.descrizione && x.data >= o.inviato && chiaveForn(x.fornitore) === kf);
      if (!f) continue;
      usate.add(f.id_sdi + "|" + f.n);
      prodotti.add(k);
      nuove.push({ o, f });
    }
    if (!nuove.length) return;
    const cons = (await cli.query(
      `SELECT cr.ordine_riga_id AS rid, to_char(min(c.data),'YYYY-MM-DD') AS data FROM consegna_riga cr
         JOIN consegna c ON c.tenant_id = cr.tenant_id AND c.id = cr.consegna_id
        WHERE cr.tenant_id = $1 AND cr.ordine_riga_id = ANY($2::bigint[]) GROUP BY cr.ordine_riga_id`, [tenant, nuove.map(x => x.o.rid)])).rows;
    const dataCons = new Map(cons.map(c => [String(c.rid), c.data]));
    const sess = { utente: "automatico", fonte: "db", livello: null };
    const voci = [];
    for (const { o, f } of nuove) {
      // Stesso lock della registrazione della consegna: dopo l'attesa si ricontrolla la presenza della scheda.
      if (!(await cli.query("SELECT id FROM ordine WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenant, o.oid])).rows.length) continue;
      const dd = dataCons.get(String(o.rid)) || f.data;
      const rif = "Fattura" + (f.numero ? " n. " + f.numero : "") + " del " + f.data.split("-").reverse().join("/");
      const r = await cli.query(
        `INSERT INTO ricevimento (tenant_id, prodotto, fornitore, data_ricevimento, tipo_merce, lotto, rif_documento, automatica, ordine_id, ordine_riga_id, id_sdi, n_riga, chi, controlli, doc_regolari, stato)
         SELECT $1,$2,$3,$4,$5,$6,$7,true,$8,$9,$10,$11,'automatico',$12::jsonb,true,'da_confermare'
         WHERE NOT EXISTS (SELECT 1 FROM ricevimento WHERE tenant_id=$1 AND ordine_id=$8 AND prodotto=$2 AND automatica)
         ON CONFLICT (tenant_id, id_sdi, n_riga) WHERE id_sdi IS NOT NULL DO NOTHING RETURNING id`,
        [tenant, o.descrizione, f.fornitore || o.rfor || o.ofor || "", dd, o.descrizione, f.lotto || null, rif, o.oid, o.rid, f.id_sdi, f.n, CONTROLLI_BOZZA]);
      if (r.rows.length) {
        n++;
        voci.push({ azione: "crea", entita: "ricevimento", chiave: String(r.rows[0].id), etichetta: o.descrizione,
          campi: { scheda: { da: null, a: "da fattura " + f.id_sdi + " (ordine " + o.oid + ")" } } });
      }
    }
    await AUD.scriviMolte(cli, tenant, sess, voci);
  });
  return n;
}

/* ---------------------------------------------------------------- letture */
async function leggiRicevimenti(db, tenant, q) {
  const cond = ["tenant_id = $1"], par = [tenant];
  if (q.id) { par.push(q.id); cond.push("id = $" + par.length); }
  if (q.nomi && q.nomi.length) { par.push(q.nomi); cond.push("prodotto = ANY($" + par.length + "::text[])"); }
  if (q.stato) { par.push(q.stato); cond.push("stato = $" + par.length); }
  else if (!q.id) cond.push("stato <> 'annullata'");
  if (q.dal) { par.push(q.dal); cond.push("data_ricevimento >= $" + par.length + "::date"); }
  if (q.al) { par.push(q.al); cond.push("data_ricevimento <= $" + par.length + "::date"); }
  const r = await db.query(`SELECT ${COL} FROM ricevimento WHERE ${cond.join(" AND ")} ORDER BY data_ricevimento DESC, id DESC LIMIT ${MAX_RIC}`, par);
  const n = await db.query(`SELECT count(*)::int AS n FROM ricevimento WHERE tenant_id = $1 AND stato = 'da_confermare'`, [tenant]);
  return { schema_ok: true, da_confermare: n.rows[0].n, ricevimenti: r.rows.map(rigaRic) };
}
async function leggiDocumenti(db, tenant, tipo) {
  const r = await db.query(
    `SELECT id, tipo, to_char(data,'YYYY-MM-DD') AS data, dati, chi, modificato, modificato_da FROM haccp_documento WHERE tenant_id = $1 AND tipo = $2
      ORDER BY data DESC, id DESC LIMIT ${MAX_DOC}`, [tenant, tipo]);
  return { schema_ok: true, documenti: r.rows.map(x => Object.assign({}, x, { id: Number(x.id) })) };
}

/* ---------------------------------------------------------------- scritture */
async function ricevimentoSalva(cli, tenant, sess, c) {
  const v = {
    prodotto: testo(c.prodotto, "prodotto", 300, true).replace(/\s+/g, " "),
    fornitore: testo(c.fornitore, "fornitore", 300, false) || "",
    data_ricevimento: dataIso(c.data_ricevimento, "data ricevimento"),
    tipo_merce: testo(c.tipo_merce, "tipo di merce", 1000, false) || "",
    trasporto: c.trasporto == null || c.trasporto === "" ? null : c.trasporto,
    controlli: controlli(c.controlli),
    doc_regolari: c.doc_regolari == null || c.doc_regolari === "" ? null : c.doc_regolari === true || c.doc_regolari === "si",
    lotto: testo(c.lotto, "lotto", 200, false),
    rif_documento: testo(c.rif_documento, "riferimento fattura o DDT", 300, false),
    provvedimenti: testo(c.provvedimenti, "provvedimenti", 2000, false),
    addetto: testo(c.addetto, "addetto", 200, false),
  };
  if (v.trasporto != null && v.trasporto !== "refrigerato" && v.trasporto !== "non_refrigerato") throw new DB.Rifiuto(400, "condizioni di trasporto non valide");
  let stato = completa(v.controlli, v.trasporto) ? "compilata" : "da_confermare";
  const chi = sess.utente || "?";
  if (c.id == null) {
    const n = Number((await cli.query("SELECT count(*)::int AS n FROM ricevimento WHERE tenant_id=$1", [tenant])).rows[0].n);
    if (n >= 50000) throw new DB.Rifiuto(400, "troppe schede");
    const r = await cli.query(
      `INSERT INTO ricevimento (tenant_id, prodotto, fornitore, data_ricevimento, tipo_merce, trasporto, controlli, doc_regolari, lotto, rif_documento, provvedimenti, addetto, stato, chi, modificato_da)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$14) RETURNING id`,
      [tenant, v.prodotto, v.fornitore, v.data_ricevimento, v.tipo_merce, v.trasporto, JSON.stringify(v.controlli), v.doc_regolari, v.lotto, v.rif_documento, v.provvedimenti, v.addetto, stato, chi]);
    await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "ricevimento", chiave: String(r.rows[0].id), etichetta: v.prodotto,
      campi: { scheda: { da: null, a: v.fornitore + " · " + v.data_ricevimento } } });
    return Number(r.rows[0].id);
  }
  const id = idDi(c.id);
  const prima = (await cli.query(`SELECT ${COL} FROM ricevimento WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenant, id])).rows[0];
  if (!prima) throw new DB.Rifiuto(404, "scheda non trovata");
  if (prima.stato === "annullata") throw new DB.Rifiuto(409, "la scheda è annullata: ripristinala prima di modificarla");
  if (prima.automatica) {
    if (c.conferma === true && (stato !== "compilata" || !v.addetto || v.doc_regolari == null))
      throw new DB.Rifiuto(400, "Per confermare, indica addetto, trasporto e l’esito di tutti i controlli.");
    if (c.conferma !== true) stato = "da_confermare";
  }
  await cli.query(
    `UPDATE ricevimento SET prodotto=$3, fornitore=$4, data_ricevimento=$5, tipo_merce=$6, trasporto=$7, controlli=$8::jsonb, doc_regolari=$9, lotto=$10, rif_documento=$11,
            provvedimenti=$12, addetto=$13, stato=$14, modificato=now(), modificato_da=$15 WHERE tenant_id=$1 AND id=$2`,
    [tenant, id, v.prodotto, v.fornitore, v.data_ricevimento, v.tipo_merce, v.trasporto, JSON.stringify(v.controlli), v.doc_regolari, v.lotto, v.rif_documento, v.provvedimenti, v.addetto, stato, chi]);
  const d = AUD.delta(prima, Object.assign({}, v, { stato }));
  if (d) await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ricevimento", chiave: String(id), etichetta: v.prodotto, campi: d });
  return id;
}
async function ricevimentoElimina(cli, tenant, sess, c) {
  const id = idDi(c.id);
  const r = (await cli.query("SELECT id, prodotto, automatica, stato FROM ricevimento WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenant, id])).rows[0];
  if (!r) throw new DB.Rifiuto(404, "scheda non trovata");
  if (r.automatica) {
    await cli.query("UPDATE ricevimento SET stato='annullata', modificato=now(), modificato_da=$3 WHERE tenant_id=$1 AND id=$2", [tenant, id, sess.utente || "?"]);
    await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ricevimento", chiave: String(id), etichetta: r.prodotto, campi: { stato: { da: r.stato, a: "annullata" } } });
  } else {
    await cli.query("DELETE FROM ricevimento WHERE tenant_id=$1 AND id=$2", [tenant, id]);
    await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "ricevimento", chiave: String(id), etichetta: r.prodotto, campi: { scheda: { da: r.prodotto, a: null } } });
  }
}
async function ricevimentoRipristina(cli, tenant, sess, c) {
  const id = idDi(c.id);
  const r = (await cli.query("SELECT prodotto, stato, consegna_id FROM ricevimento WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenant, id])).rows[0];
  if (!r) throw new DB.Rifiuto(404, "scheda non trovata");
  if (r.stato !== "annullata") return;
  if (r.consegna_id != null && !(await cli.query("SELECT id FROM consegna WHERE tenant_id=$1 AND id=$2", [tenant, r.consegna_id])).rows.length)
    throw new DB.Rifiuto(409, "La consegna è stata eliminata: registra un nuovo arrivo per creare la scheda.");
  await cli.query("UPDATE ricevimento SET stato='da_confermare', modificato=now(), modificato_da=$3 WHERE tenant_id=$1 AND id=$2", [tenant, id, sess.utente || "?"]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "ricevimento", chiave: String(id), etichetta: r.prodotto, campi: { stato: { da: "annullata", a: "da_confermare" } } });
}

/* il contenuto di un foglio e' libero (le postazioni cambiano da locale a locale) ma ha un tetto e niente caratteri di controllo */
function pulisciDati(d) {
  if (d == null || typeof d !== "object" || Array.isArray(d)) throw new DB.Rifiuto(400, "dati del foglio non validi");
  const s = JSON.stringify(d);
  if (s.length > MAX_DATI) throw new DB.Rifiuto(400, "foglio troppo grande");
  if (CTRL.test(s.replace(/\\n/g, " "))) throw new DB.Rifiuto(400, "il foglio contiene caratteri non ammessi");
  return d;
}
async function documentoSalva(cli, tenant, sess, c) {
  if (!TIPI_DOC.has(c.tipo)) throw new DB.Rifiuto(400, "tipo di documento sconosciuto");
  const data = dataIso(c.data, "data"), dati = pulisciDati(c.dati), chi = sess.utente || "?";
  if (c.id == null) {
    const n = Number((await cli.query("SELECT count(*)::int AS n FROM haccp_documento WHERE tenant_id=$1 AND tipo=$2", [tenant, c.tipo])).rows[0].n);
    if (n >= MAX_DOC) throw new DB.Rifiuto(400, "troppi fogli (al massimo " + MAX_DOC + ")");
    const r = await cli.query(`INSERT INTO haccp_documento (tenant_id, tipo, data, dati, chi, modificato_da) VALUES ($1,$2,$3,$4::jsonb,$5,$5) RETURNING id`,
      [tenant, c.tipo, data, JSON.stringify(dati), chi]);
    await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "haccp_documento", chiave: String(r.rows[0].id), etichetta: c.tipo + " " + data, campi: null });
    return Number(r.rows[0].id);
  }
  const id = idDi(c.id);
  const prima = (await cli.query("SELECT data::text AS data, dati FROM haccp_documento WHERE tenant_id=$1 AND id=$2 AND tipo=$3 FOR UPDATE", [tenant, id, c.tipo])).rows[0];
  if (!prima) throw new DB.Rifiuto(404, "foglio non trovato");
  await cli.query("UPDATE haccp_documento SET data=$4, dati=$5::jsonb, modificato=now(), modificato_da=$6 WHERE tenant_id=$1 AND id=$2 AND tipo=$3",
    [tenant, id, c.tipo, data, JSON.stringify(dati), chi]);
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "haccp_documento", chiave: String(id), etichetta: c.tipo + " " + data,
    campi: { foglio: { da: prima.data, a: data + (JSON.stringify(prima.dati) === JSON.stringify(dati) ? "" : " · contenuto modificato") } } });
  return id;
}
async function documentoElimina(cli, tenant, sess, c) {
  const id = idDi(c.id);
  const r = (await cli.query("DELETE FROM haccp_documento WHERE tenant_id=$1 AND id=$2 RETURNING tipo, data::text AS data", [tenant, id])).rows[0];
  if (!r) throw new DB.Rifiuto(404, "foglio non trovato");
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "haccp_documento", chiave: String(id), etichetta: r.tipo + " " + r.data, campi: null });
}

module.exports = async function haccpDoc(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, req.method === "POST" ? "tracciabilita_modifica" : "tracciabilita");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;

  if (req.method === "GET" || req.method === "HEAD") {
    const u = new URL(req.url, "http://x");
    const cosa = u.searchParams.get("cosa") || "ricevimenti";
    let out;
    try {
      if (cosa === "documenti") {
        const tipo = u.searchParams.get("tipo") || "infestanti";
        if (!TIPI_DOC.has(tipo)) return male(400, "tipo di documento sconosciuto");
        out = await leggiDocumenti(p, tenant, tipo);
      } else if (cosa === "ricevimenti") {
        if (req.method === "GET") try { await generaDaFatture(p, tenant); } catch (e) { if (!manca(e)) console.error("haccp_doc genera:", e && e.message); }
        const nomi = u.searchParams.getAll("nome").map(s => s.slice(0, 300)).slice(0, 60);
        const stato = u.searchParams.get("stato");
        if (stato && !["da_confermare", "compilata", "annullata"].includes(stato)) return male(400, "stato non valido");
        const dal = u.searchParams.get("dal"), al = u.searchParams.get("al"), id = u.searchParams.get("id");
        if ((dal && !ISO.test(dal)) || (al && !ISO.test(al))) return male(400, "data non valida");
        out = await leggiRicevimenti(p, tenant, { nomi, stato, dal, al, id: id ? idDi(id) : null });
      } else return male(400, "cosa sconosciuta");
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      if (!manca(e)) { console.error("haccp_doc GET:", e && e.message); return male(502, "database non raggiungibile"); }
      out = { schema_ok: false, ricevimenti: [], documenti: [], da_confermare: 0 };
    }
    res.statusCode = 200;
    const corpo = JSON.stringify(Object.assign({ puo_scrivere: require("../_lib/permessi.js").puo(acc.sess, "tracciabilita_modifica"), locale: tenant }, out));
    return req.method === "HEAD" ? res.end() : res.end(corpo);
  }

  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!c || typeof c !== "object" || Array.isArray(c)) return male(400, "body non valido");
  const AZ = { "ricevimento-salva": ricevimentoSalva, "ricevimento-elimina": ricevimentoElimina, "ricevimento-ripristina": ricevimentoRipristina,
    "documento-salva": documentoSalva, "documento-elimina": documentoElimina };
  const fn = Object.prototype.hasOwnProperty.call(AZ, c.azione) ? AZ[c.azione] : null;
  if (!fn) return male(400, "azione non riconosciuta");
  let id;
  try { id = await DB.transazione(p, cli => fn(cli, tenant, acc.sess, c)); }
  catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (manca(e)) return male(503, "la documentazione non è ancora disponibile: manca lo schema sul database (lo applica il Pi)");
    console.error("haccp_doc POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non è stato cambiato nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, id: id == null ? null : id }));
};
