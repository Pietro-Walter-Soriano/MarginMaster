/* MEDUZA · /api/fornitori — la scheda del fornitore (D-193). SOLO LIVELLO 1 (permesso «accessi»): ci sono IBAN e contratti.
 *
 *   GET                    → { schema_ok, schede: [ {chiave, fornitore, piva, cf, indirizzo, telefono, email, pec, sito, referente,
 *                              referente_tel, note, iban, banca, intestatario, bic, pag_giorni, pag_fine_mese, pag_sempre, pag_nota} ],
 *                              documenti: [ {id, chiave, nome, tipo, mime, dimensione, scade, chi, quando} ],     (senza il file)
 *                              obiettivi: [ {id, chiave, descrizione, grandezza, unita, gruppo, valore, da, a} ],
 *                              resi: [ {id, chiave, prodotto, quantita, unita, data, motivo, importo, stato, credito, nota, chi, quando} ] }
 *   GET ?documento=<id>    → il file, in download
 *   POST {azione, …}       → { ok, …lo stato di GET }
 *        scheda            { fornitore, …campi }          crea o aggiorna la scheda (campo vuoto = toglie)
 *        documento         { fornitore, nome, tipo, mime, base64, scade? }    carica un PDF o un'immagine (al massimo 3 MB)
 *        documento-elimina { id }
 *        obiettivo         { id?, fornitore, descrizione, grandezza, unita?, gruppo?, valore, da, a }
 *        obiettivo-elimina { id }
 *        reso              { id?, fornitore, prodotto, quantita?, unita?, data, motivo?, importo?, stato?, credito?, nota? }   un RESO al fornitore (D-278): da_ritirare -> reso -> accreditato
 *        reso-elimina      { id }
 *        applica-scadenze  { fornitore, rifai? }          mette sulle fatture del fornitore la scadenza concordata (vedi sotto)
 *
 * LA SCADENZA CONCORDATA. Il fornitore ha «paga a N giorni» (data fattura + N, oppure fine mese + N). `applica-scadenze` la scrive
 * sulle fatture di quel fornitore che NON hanno una scadenza (quelle che l'XML non dice); con `rifai` anche su quelle che ce
 * l'hanno, ma solo se la scheda ha «vale sempre». Le note di credito non si toccano. Il numero di fatture cambiate torna nella risposta.
 *
 * I dati bancari e i contratti restano in questa rotta: non viaggiano in /api/dati ne' in /api/fatture. Ogni scrittura ha la sua
 * riga di audit nella STESSA transazione (D-074); dell'IBAN nel registro resta solo l'ultima parte.
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const { chiaveForn } = require("../_lib/fornitore_chiave.js");

const MAX_DOC = 3 * 1024 * 1024;
const MAX_DOCUMENTI = 40, MAX_OBIETTIVI = 60, MAX_RESI = 500;
const STATI_RESO = ["da_ritirare", "reso", "accreditato"];
const CTRL = /[\u0000-\u001f\u007f]/;
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIPI = new Set(["contratto", "listino", "altro"]);
const MIME = new Set(["application/pdf", "image/png", "image/jpeg"]);
const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const rifiuta = (cod, msg) => { throw new DB.Rifiuto(cod, msg); };

const CAMPI = [
  ["piva", "partita IVA", 20], ["cf", "codice fiscale", 20], ["indirizzo", "indirizzo", 200], ["telefono", "telefono", 40],
  ["email", "e-mail", 120], ["pec", "PEC", 120], ["sito", "sito", 160], ["referente", "referente", 120],
  ["referente_tel", "telefono del referente", 40], ["note", "note", 600], ["banca", "banca", 120], ["intestatario", "intestatario", 120],
  ["bic", "BIC", 11], ["pag_nota", "nota sul pagamento", 300],
];
function testo(v, max, nome) {
  if (v == null || v === "") return null;
  if (typeof v !== "string") rifiuta(400, nome + ": deve essere un testo");
  const t = v.trim().replace(/[ \t]+/g, " ");
  if (!t) return null;
  if (t.length > max || CTRL.test(t.replace(/\n/g, " "))) rifiuta(400, nome + ": al massimo " + max + " caratteri, senza caratteri strani");
  return t;
}
/* IBAN: lettere e cifre, 15-34 caratteri, controllo mod-97. Gli spazi si tolgono. */
function ibanOk(s) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const r = s.slice(4) + s.slice(0, 4);
  let resto = 0;
  for (const ch of r) { const v = ch >= "A" ? String(ch.charCodeAt(0) - 55) : ch; for (const d of v) resto = (resto * 10 + +d) % 97; }
  return resto === 1;
}
const mascheraIban = s => (s ? "…" + String(s).slice(-4) : null);
function dataOk(s, nome, obbl) {
  if (s == null || s === "") { if (obbl) rifiuta(400, nome + ": serve una data"); return null; }
  const m = ISO.exec(String(s));
  if (!m) return rifiuta(400, nome + ": data nel formato AAAA-MM-GG");
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCMonth() !== +m[2] - 1 || s < "2000-01-01" || s > "2100-12-31") rifiuta(400, nome + ": data non valida");
  return s;
}
const nomeOk = v => { const t = testo(v, 300, "fornitore"); if (!t) rifiuta(400, "fornitore: serve il nome"); return t; };

async function leggiStato(db, tenant) {
  const s = await db.query(`SELECT chiave, fornitore, piva, cf, indirizzo, telefono, email, pec, sito, referente, referente_tel, note, iban, banca,
    intestatario, bic, pag_giorni, pag_fine_mese, pag_sempre, pag_nota FROM fornitore_scheda WHERE tenant_id=$1 ORDER BY fornitore`, [tenant]);
  const d = await db.query(`SELECT id, chiave, nome, tipo, mime, dimensione, to_char(scade,'YYYY-MM-DD') AS scade, chi, quando
    FROM fornitore_documento WHERE tenant_id=$1 ORDER BY id DESC`, [tenant]);
  const o = await db.query(`SELECT id, chiave, descrizione, grandezza, unita, gruppo, valore, to_char(da,'YYYY-MM-DD') AS da, to_char(a,'YYYY-MM-DD') AS a
    FROM fornitore_obiettivo WHERE tenant_id=$1 ORDER BY a DESC, id DESC`, [tenant]);
  let resi = [], resi_ok = true;
  try {
    const r = await db.query(`SELECT id, chiave, prodotto, quantita, unita, to_char(data,'YYYY-MM-DD') AS data, motivo, importo, stato, credito, nota, chi, quando
      FROM fornitore_reso WHERE tenant_id=$1 ORDER BY data DESC, id DESC`, [tenant]);
    resi = r.rows.map(x => Object.assign({}, x, { id: Number(x.id), quantita: x.quantita == null ? null : Number(x.quantita), importo: x.importo == null ? null : Number(x.importo), credito: x.credito == null ? null : Number(x.credito) }));
  } catch (e) { if (!manca(e)) throw e; resi_ok = false; }
  return {
    schema_ok: true, resi_ok, resi,
    schede: s.rows.map(x => Object.assign({}, x, { pag_giorni: x.pag_giorni == null ? null : Number(x.pag_giorni) })),
    documenti: d.rows.map(x => Object.assign({}, x, { id: Number(x.id), dimensione: Number(x.dimensione) })),
    obiettivi: o.rows.map(x => Object.assign({}, x, { id: Number(x.id), valore: Number(x.valore) })),
  };
}

module.exports = async function fornitori(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  const metodi = ["GET", "HEAD", "POST"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "accessi");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;

  if (req.method === "GET" || req.method === "HEAD") {
    const u = new URL(req.url, "http://x");
    if (u.searchParams.has("documento")) {
      const id = Number(u.searchParams.get("documento"));
      if (!Number.isInteger(id) || id < 1) return male(400, "documento non valido");
      let r;
      try { r = await p.query("SELECT nome, mime, contenuto FROM fornitore_documento WHERE tenant_id=$1 AND id=$2", [tenant, id]); }
      catch (e) { console.error("fornitori GET documento:", e && e.message); return male(502, "database non raggiungibile"); }
      if (!r.rows.length) return male(404, "documento non trovato");
      const f = r.rows[0];
      res.statusCode = 200;
      res.setHeader("Content-Type", f.mime);
      /* inline: il PDF o l'immagine si apre nella scheda nuova e si legge dal browser, non si scarica al clic.
         Sono solo PDF/PNG/JPG, controllati sui primi byte in caricamento; nosniff impedisce di reinterpretarli. */
      res.setHeader("Content-Disposition", "inline; filename*=UTF-8''" + encodeURIComponent(f.nome));
      res.setHeader("X-Content-Type-Options", "nosniff");
      return req.method === "HEAD" ? res.end() : res.end(f.contenuto);
    }
    let stato;
    try { stato = await leggiStato(p, tenant); }
    catch (e) {
      if (!manca(e)) { console.error("fornitori GET:", e && e.message); return male(502, "database non raggiungibile"); }
      stato = { schema_ok: false, schede: [], documenti: [], obiettivi: [] };
    }
    res.statusCode = 200;
    return req.method === "HEAD" ? res.end() : res.end(JSON.stringify(stato));
  }

  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!c || typeof c !== "object" || Array.isArray(c)) return male(400, "body non valido");
  const AZ = { scheda, documento, "documento-elimina": documentoElimina, obiettivo, "obiettivo-elimina": obiettivoElimina, reso, "reso-elimina": resoElimina, "applica-scadenze": applicaScadenze };
  const fn = Object.prototype.hasOwnProperty.call(AZ, c.azione) ? AZ[c.azione] : null;
  if (!fn) return male(400, "azione non riconosciuta");
  let stato, extra = {};
  try {
    stato = await DB.transazione(p, async (cli) => { extra = (await fn(cli, tenant, acc.sess, c)) || {}; return leggiStato(cli, tenant); });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (manca(e)) return male(503, "le schede fornitore non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
    console.error("fornitori POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non è stato cambiato nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(Object.assign({ ok: true }, stato, extra)));
};

/* ------------------------------------------------------------------ azioni */
async function scheda(cli, tenant, sess, c) {
  const nome = nomeOk(c.fornitore), chiave = chiaveForn(nome);
  if (!chiave) rifiuta(400, "fornitore: il nome non ha lettere o cifre");
  const nuovo = {};
  for (const [k, lab, max] of CAMPI) nuovo[k] = testo(c[k], max, lab);
  if (nuovo.bic) nuovo.bic = nuovo.bic.toUpperCase();
  let iban = c.iban == null ? "" : String(c.iban).replace(/\s+/g, "").toUpperCase();
  if (iban && !ibanOk(iban)) rifiuta(400, "IBAN non valido: controlla le cifre (ad esempio IT60X0542811101000000123456)");
  nuovo.iban = iban || null;
  const gg = c.pag_giorni == null || c.pag_giorni === "" ? null : Number(c.pag_giorni);
  if (gg != null && !(Number.isInteger(gg) && gg >= 0 && gg <= 365)) rifiuta(400, "pagamento: i giorni sono un numero intero da 0 a 365");
  nuovo.pag_giorni = gg;
  nuovo.pag_fine_mese = c.pag_fine_mese === true;
  nuovo.pag_sempre = c.pag_sempre === true;
  const prima = (await cli.query("SELECT * FROM fornitore_scheda WHERE tenant_id=$1 AND chiave=$2 FOR UPDATE", [tenant, chiave])).rows[0] || null;
  const cols = Object.keys(nuovo);
  await cli.query(
    `INSERT INTO fornitore_scheda (tenant_id, chiave, fornitore, ${cols.join(", ")}, chi, quando)
     VALUES ($1, $2, $3, ${cols.map((_, i) => "$" + (i + 4)).join(", ")}, $${cols.length + 4}, now())
     ON CONFLICT (tenant_id, chiave) DO UPDATE SET fornitore = EXCLUDED.fornitore, ${cols.map(k => k + " = EXCLUDED." + k).join(", ")}, chi = EXCLUDED.chi, quando = now()`,
    [tenant, chiave, nome, ...cols.map(k => nuovo[k]), sess.utente || "?"]);
  /* nell'audit l'IBAN c'e' solo con l'ultima parte */
  const vecchio = prima ? Object.assign({}, prima, { iban: mascheraIban(prima.iban) }) : null;
  const diff = AUD.delta(vecchio ? Object.fromEntries(cols.map(k => [k, vecchio[k]])) : null, Object.assign({}, nuovo, { iban: mascheraIban(nuovo.iban) }));
  if (diff || !prima) await AUD.scrivi(cli, tenant, sess, { azione: prima ? "modifica" : "crea", entita: "fornitore_scheda", chiave, etichetta: nome, campi: diff });
}

async function documento(cli, tenant, sess, c) {
  const nome = nomeOk(c.fornitore), chiave = chiaveForn(nome);
  const file = testo(c.nome, 200, "nome del file");
  if (!file) rifiuta(400, "nome del file: serve");
  const tipo = c.tipo == null ? "altro" : c.tipo;
  if (!TIPI.has(tipo)) rifiuta(400, "tipo: contratto, listino o altro");
  if (!MIME.has(c.mime)) rifiuta(400, "il file deve essere un PDF o un'immagine (PNG, JPG)");
  if (typeof c.base64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(c.base64)) rifiuta(400, "file non leggibile");
  const buf = Buffer.from(c.base64, "base64");
  if (!buf.length) rifiuta(400, "il file è vuoto");
  if (buf.length > MAX_DOC) rifiuta(413, "il file supera i 3 MB: riducilo o dividilo");
  /* il tipo dichiarato deve combaciare con l'inizio del file */
  const inizio = buf.subarray(0, 4).toString("latin1");
  const coerente = c.mime === "application/pdf" ? inizio === "%PDF" : c.mime === "image/png" ? buf[0] === 0x89 && inizio.slice(1, 4) === "PNG" : buf[0] === 0xff && buf[1] === 0xd8;
  if (!coerente) rifiuta(400, "il contenuto non corrisponde al tipo di file dichiarato");
  const scade = dataOk(c.scade, "scadenza del documento", false);
  const n = (await cli.query("SELECT count(*)::int AS n FROM fornitore_documento WHERE tenant_id=$1 AND chiave=$2", [tenant, chiave])).rows[0].n;
  if (n >= MAX_DOCUMENTI) rifiuta(409, "troppi documenti per questo fornitore (" + MAX_DOCUMENTI + ")");
  const r = await cli.query(
    `INSERT INTO fornitore_documento (tenant_id, chiave, nome, tipo, mime, dimensione, scade, contenuto, chi) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [tenant, chiave, file, tipo, c.mime, buf.length, scade, buf, sess.utente || "?"]);
  await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "fornitore_documento", chiave: String(r.rows[0].id), etichetta: nome + " · " + file,
    campi: { tipo: { da: null, a: tipo }, dimensione: { da: null, a: buf.length } } });
}
async function documentoElimina(cli, tenant, sess, c) {
  const id = Number(c.id);
  if (!Number.isInteger(id) || id < 1) rifiuta(400, "documento non valido");
  const r = await cli.query("DELETE FROM fornitore_documento WHERE tenant_id=$1 AND id=$2 RETURNING chiave, nome", [tenant, id]);
  if (!r.rowCount) rifiuta(404, "documento non trovato: forse è già stato tolto");
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "fornitore_documento", chiave: String(id), etichetta: r.rows[0].nome, campi: null });
}

async function obiettivo(cli, tenant, sess, c) {
  const nome = nomeOk(c.fornitore), chiave = chiaveForn(nome);
  const descr = testo(c.descrizione, 200, "descrizione");
  if (!descr) rifiuta(400, "descrizione: serve (ad esempio «500 bottiglie di rosso»)");
  if (c.grandezza !== "quantita" && c.grandezza !== "spesa") rifiuta(400, "obiettivo: in quantità o in spesa");
  const unita = c.grandezza === "quantita" ? testo(c.unita, 20, "unità") : null;
  if (c.grandezza === "quantita" && !unita) rifiuta(400, "unità: serve per un obiettivo di quantità (KG, PZ, LT…)");
  const gruppo = testo(c.gruppo, 120, "gruppo");
  const valore = Number(c.valore);
  if (!(Number.isFinite(valore) && valore > 0 && valore <= 1e9)) rifiuta(400, "valore: un numero maggiore di zero");
  const da = dataOk(c.da, "dal", true), a = dataOk(c.a, "al", true);
  if (a < da) rifiuta(400, "il periodo finisce prima di cominciare");
  const dati = [descr, c.grandezza, unita, gruppo, Math.round(valore * 100) / 100, da, a];
  if (c.id != null) {
    const id = Number(c.id);
    if (!Number.isInteger(id) || id < 1) rifiuta(400, "obiettivo non valido");
    const r = await cli.query(`UPDATE fornitore_obiettivo SET chiave=$3, descrizione=$4, grandezza=$5, unita=$6, gruppo=$7, valore=$8, da=$9, a=$10, chi=$11, quando=now()
      WHERE tenant_id=$1 AND id=$2 RETURNING id`, [tenant, id, chiave, ...dati, sess.utente || "?"]);
    if (!r.rowCount) rifiuta(404, "obiettivo non trovato");
    await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "fornitore_obiettivo", chiave: String(id), etichetta: nome + " · " + descr, campi: null });
    return;
  }
  const n = (await cli.query("SELECT count(*)::int AS n FROM fornitore_obiettivo WHERE tenant_id=$1 AND chiave=$2", [tenant, chiave])).rows[0].n;
  if (n >= MAX_OBIETTIVI) rifiuta(409, "troppi obiettivi per questo fornitore (" + MAX_OBIETTIVI + ")");
  const r = await cli.query(`INSERT INTO fornitore_obiettivo (tenant_id, chiave, descrizione, grandezza, unita, gruppo, valore, da, a, chi) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [tenant, chiave, ...dati, sess.utente || "?"]);
  await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "fornitore_obiettivo", chiave: String(r.rows[0].id), etichetta: nome + " · " + descr, campi: null });
}
/* I RESI AL FORNITORE (D-278). Si crea con lo stato «da ritirare»; ogni cambio di stato resta nel registro. «Accreditato» chiede l'importo accreditato (o, se vuoto, usa quello atteso). */
const numOpz = (v, nome, max) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) rifiuta(400, nome + ": un numero da 0 a " + max);
  return n;
};
async function reso(cli, tenant, sess, c) {
  const nome = nomeOk(c.fornitore), chiave = chiaveForn(nome);
  const prodotto = testo(c.prodotto, 200, "prodotto");
  if (!prodotto) rifiuta(400, "prodotto: serve (ad esempio «Mozzarella fior di latte»)");
  const quantita = numOpz(c.quantita, "quantità", 1e7);
  if (quantita === 0) rifiuta(400, "quantità: maggiore di zero (o vuota)");
  const unita = testo(c.unita, 20, "unità");
  const data = dataOk(c.data, "data", true);
  const motivo = testo(c.motivo, 300, "motivo"), nota = testo(c.nota, 400, "nota");
  const importo = numOpz(c.importo, "importo atteso", 1e7);
  const stato = c.stato == null || c.stato === "" ? "da_ritirare" : c.stato;
  if (STATI_RESO.indexOf(stato) < 0) rifiuta(400, "stato: " + STATI_RESO.join(", "));
  let credito = numOpz(c.credito, "importo accreditato", 1e7);
  if (stato === "accreditato" && credito == null) credito = importo;
  if (stato !== "accreditato") credito = null;
  const dati = [prodotto, quantita, unita, data, motivo, importo, stato, credito, nota];
  const desc = nome + " · " + prodotto;
  if (c.id != null) {
    const id = Number(c.id);
    if (!Number.isInteger(id) || id < 1) rifiuta(400, "reso non valido");
    const prima = (await cli.query("SELECT stato, credito FROM fornitore_reso WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenant, id])).rows[0];
    if (!prima) rifiuta(404, "reso non trovato");
    await cli.query(`UPDATE fornitore_reso SET chiave=$3, prodotto=$4, quantita=$5, unita=$6, data=$7, motivo=$8, importo=$9, stato=$10, credito=$11, nota=$12, chi=$13, quando=now()
      WHERE tenant_id=$1 AND id=$2`, [tenant, id, chiave, ...dati, sess.utente || "?"]);
    await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "fornitore_reso", chiave: String(id), etichetta: desc,
      campi: prima.stato !== stato ? { stato: { da: prima.stato, a: stato } } : null });
    return;
  }
  const n = Number((await cli.query("SELECT count(*)::int AS n FROM fornitore_reso WHERE tenant_id=$1", [tenant])).rows[0].n);
  if (n >= MAX_RESI) rifiuta(409, "troppi resi registrati (" + MAX_RESI + "): elimina i più vecchi già accreditati");
  const r = await cli.query(`INSERT INTO fornitore_reso (tenant_id, chiave, prodotto, quantita, unita, data, motivo, importo, stato, credito, nota, chi)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [tenant, chiave, ...dati, sess.utente || "?"]);
  await AUD.scrivi(cli, tenant, sess, { azione: "crea", entita: "fornitore_reso", chiave: String(r.rows[0].id), etichetta: desc, campi: { stato: { da: null, a: stato } } });
}
async function resoElimina(cli, tenant, sess, c) {
  const id = Number(c.id);
  if (!Number.isInteger(id) || id < 1) rifiuta(400, "reso non valido");
  const r = await cli.query("DELETE FROM fornitore_reso WHERE tenant_id=$1 AND id=$2 RETURNING prodotto", [tenant, id]);
  if (!r.rowCount) rifiuta(404, "reso non trovato: forse è già stato tolto");
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "fornitore_reso", chiave: String(id), etichetta: r.rows[0].prodotto, campi: null });
}
async function obiettivoElimina(cli, tenant, sess, c) {
  const id = Number(c.id);
  if (!Number.isInteger(id) || id < 1) rifiuta(400, "obiettivo non valido");
  const r = await cli.query("DELETE FROM fornitore_obiettivo WHERE tenant_id=$1 AND id=$2 RETURNING descrizione", [tenant, id]);
  if (!r.rowCount) rifiuta(404, "obiettivo non trovato: forse è già stato tolto");
  await AUD.scrivi(cli, tenant, sess, { azione: "cancella", entita: "fornitore_obiettivo", chiave: String(id), etichetta: r.rows[0].descrizione, campi: null });
}

/* data + N giorni, oppure fine del mese della data + N giorni (il «60 giorni fine mese» delle condizioni commerciali) */
function scadenzaDa(dataIso, giorni, fineMese) {
  const m = ISO.exec(dataIso);
  if (!m) return null;
  const d = fineMese ? new Date(Date.UTC(+m[1], +m[2], 0)) : new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  d.setUTCDate(d.getUTCDate() + giorni);
  return d.toISOString().slice(0, 10);
}
async function applicaScadenze(cli, tenant, sess, c) {
  const nome = nomeOk(c.fornitore), chiave = chiaveForn(nome);
  const s = (await cli.query("SELECT pag_giorni, pag_fine_mese, pag_sempre FROM fornitore_scheda WHERE tenant_id=$1 AND chiave=$2", [tenant, chiave])).rows[0];
  if (!s || s.pag_giorni == null) rifiuta(409, "scrivi prima nella scheda i giorni di pagamento concordati e salvala");
  const rifai = c.rifai === true && s.pag_sempre === true;
  const ff = (await cli.query(
    `SELECT id_sdi, to_char(data,'YYYY-MM-DD') AS data, fornitore, to_char(scadenza,'YYYY-MM-DD') AS scadenza, e_nota_credito
       FROM fattura WHERE tenant_id=$1 FOR UPDATE`, [tenant])).rows;
  const da = ff.filter(f => chiaveForn(f.fornitore) === chiave && !f.e_nota_credito && f.data && (rifai || !f.scadenza));
  let cambiate = 0;
  for (const f of da) {
    const nuova = scadenzaDa(f.data, Number(s.pag_giorni), s.pag_fine_mese === true);
    if (!nuova || nuova === f.scadenza) continue;
    await cli.query("UPDATE fattura SET scadenza=$3, scadenza_concordata=true WHERE tenant_id=$1 AND id_sdi=$2", [tenant, f.id_sdi, nuova]);
    cambiate++;
  }
  await AUD.scrivi(cli, tenant, sess, { azione: "modifica", entita: "fornitore_scheda", chiave, etichetta: nome,
    campi: { scadenze_applicate: { da: null, a: cambiate + " fatture a " + s.pag_giorni + " gg" + (s.pag_fine_mese ? " fine mese" : "") } } });
  return { scadenze_cambiate: cambiate };
}

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", x => { d += x; if (d.length > 5 * 1024 * 1024) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}
module.exports.scadenzaDa = scadenzaDa;
module.exports.ibanOk = ibanOk;
