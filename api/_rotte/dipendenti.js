"use strict";
const A = require("../_lib/auth.js"), DB = require("../_lib/db.js"), AUD = require("../_lib/audit.js");
const { Readable } = require("node:stream"), { pipeline } = require("node:stream/promises");
const BLOCCO = 1048576, MAX_DOC = 3 * BLOCCO, MAX_VIDEO = 32 * BLOCCO, MAX_BODY = 1400000;
const PDF = "application/pdf", MP4 = "video/mp4", WEBM = "video/webm";
const TIPI = new Set(["busta_paga", "contratto", "mansionario", "video"]);
const fail = (status, msg) => { throw new DB.Rifiuto(status, msg); };
const idDi = v => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1) fail(400, "Identificativo non valido."); return n; };
const testo = (v, max, label, obbl = false, multilinea = false) => {
  if (v == null) v = "";
  if (typeof v !== "string") fail(400, label + ": testo non valido.");
  v = v.trim();
  if ((obbl && !v) || v.length > max || /[\x00-\x1f\x7f]/.test(multilinea ? v.replace(/\r?\n/g, " ") : v)) fail(400, label + ": controlla il campo (max " + max + " caratteri).");
  return v;
};
const giorno = v => {
  if (typeof v !== "string" || !/^20\d\d-\d\d-\d\d$/.test(v)) fail(400, "Data non valida (anni 2000–2099).");
  const d = new Date(v + "T00:00:00Z");
  if (!Number.isFinite(+d) || d.toISOString().slice(0, 10) !== v) fail(400, "Data non valida.");
  return v;
};
const minuti = v => { if (typeof v !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)) fail(400, "Orario non valido."); return Number(v.slice(0, 2)) * 60 + Number(v.slice(3)); };
// La tariffa è un intero in centesimi; accetta la virgola italiana senza arrotondare l'input.
function paga(v) {
  if (v == null || v === "") return null;
  const m = typeof v === "string" && /^(\d{1,5})(?:[,.](\d{1,2}))?$/.exec(v.trim());
  const n = m ? Number(m[1]) * 100 + Number((m[2] || "").padEnd(2, "0")) : 0;
  if (n < 1 || n > 1000000) fail(400, "Paga oraria: inserisci un importo tra 0,01 e 10.000,00 € con al massimo due decimali.");
  return n;
}
function lavorati(v) {
  if (v == null || v === "") return null;
  const m = typeof v === "string" && /^(\d{1,2}):([0-5]\d)$/.exec(v.trim());
  if (!m || Number(m[1]) > 23) fail(400, "Ore lavorate: usa ore e minuti, ad esempio 7:30 (0:00 se non lavorato).");
  return Number(m[1]) * 60 + Number(m[2]);
}
const traccia = (db, t, sess, azione, entita, id) => AUD.scrivi(db, t, sess, { azione, entita, chiave: String(id), etichetta: "Gestione dipendenti", campi: null });
const colPersona = "id,nome,cognome,email,telefono,reparto,qualifica,mansioni,assunto_il::text AS assunto_il,attivo,versione,paga_centesimi";
const colFile = "id,tipo,nome,mime,periodo,dimensione,caricato_il";

async function body(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers["content-type"] || ""))) fail(415, "Formato richiesto: JSON.");
  let raw = req.body;
  if (raw == null) {
    const parti = []; let n = 0;
    for await (const valore of req) { const b = Buffer.from(valore); n += b.length; if (n > MAX_BODY) fail(413, "Richiesta troppo grande."); parti.push(b); }
    raw = Buffer.concat(parti, n);
  }
  if (typeof raw !== "string" && !Buffer.isBuffer(raw)) raw = JSON.stringify(raw) || "";
  if (Buffer.byteLength(raw) > MAX_BODY) fail(413, "Richiesta troppo grande.");
  let c; try { c = JSON.parse(raw); } catch { fail(400, "Richiesta non valida."); }
  if (!c || typeof c !== "object" || Array.isArray(c)) fail(400, "Richiesta non valida.");
  return c;
}
async function bloccaPersona(db, t, id) {
  const r = (await db.query("SELECT attivo,versione,paga_centesimi FROM dipendente WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [t, id])).rows[0];
  if (!r) fail(404, "Dipendente non trovato.");
  return r;
}
async function persona(db, t, s, c) {
  const x = [testo(c.nome, 100, "Nome", true), testo(c.cognome, 100, "Cognome", true), testo(c.email, 160, "E-mail"), testo(c.telefono, 40, "Telefono"),
    testo(c.reparto, 100, "Reparto"), testo(c.qualifica, 100, "Qualifica"), testo(c.mansioni, 3000, "Mansioni", false, true), c.assunto_il ? giorno(c.assunto_il) : null];
  if (x[2] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x[2])) fail(400, "E-mail non valida.");
  if (typeof c.attivo !== "boolean") fail(400, "Indica lo stato del dipendente.");
  const id = c.id == null ? null : idDi(c.id);
  const tariffa = paga(c.paga_oraria);
  let r;
  if (id == null) r = (await db.query(`INSERT INTO dipendente (tenant_id,nome,cognome,email,telefono,reparto,qualifica,mansioni,assunto_il,attivo,paga_centesimi)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${colPersona}`, [t, ...x, c.attivo, tariffa])).rows[0];
  else {
    r = (await db.query(`UPDATE dipendente SET nome=$2,cognome=$3,email=$4,telefono=$5,reparto=$6,qualifica=$7,mansioni=$8,assunto_il=$9,attivo=$10,
      paga_centesimi=CASE WHEN $14 THEN $13 ELSE paga_centesimi END,versione=versione+1
      WHERE tenant_id=$1 AND id=$11 AND versione=$12 RETURNING ${colPersona}`, [t, ...x, c.attivo, id, idDi(c.versione), tariffa, Object.hasOwn(c, "paga_oraria")])).rows[0];
    if (!r) fail(409, "Scheda cambiata o non disponibile. Riaprila prima di salvare.");
  }
  await traccia(db, t, s, id == null ? "crea" : "modifica", "dipendente", r.id);
  return { persona: r };
}
async function eliminaPersona(db, t, s, c) {
  const id = idDi(c.id), p = await bloccaPersona(db, t, id);
  if (p.versione !== idDi(c.versione)) fail(409, "Scheda cambiata. Riaprila prima di eliminare.");
  const { rows: [r] } = await db.query(`SELECT EXISTS (SELECT 1 FROM dipendente_file WHERE tenant_id=$1 AND dipendente_id=$2)
    OR EXISTS (SELECT 1 FROM dipendente_turno WHERE tenant_id=$1 AND dipendente_id=$2) AS ha_storico`, [t, id]);
  if (r.ha_storico) fail(409, "Non puoi eliminare un dipendente con documenti o turni. Imposta lo stato su Archiviato per rimuoverlo dall’elenco attivo senza perdere lo storico.");
  await db.query("DELETE FROM dipendente WHERE tenant_id=$1 AND id=$2", [t, id]);
  await traccia(db, t, s, "cancella", "dipendente", id);
  return { id };
}
async function turno(db, t, s, c) {
  const dip = idDi(c.dipendente), data = giorno(c.giorno), id = c.id == null ? null : idDi(c.id);
  const p = await bloccaPersona(db, t, dip);
  if (c.azione === "turno-elimina") {
    const r = await db.query("DELETE FROM dipendente_turno WHERE tenant_id=$1 AND dipendente_id=$2 AND giorno=$3 AND id=$4 AND versione=$5 RETURNING id", [t, dip, data, idDi(id), idDi(c.versione)]);
    if (!r.rows.length) fail(409, "Turno cambiato o non disponibile.");
    await traccia(db, t, s, "cancella", "dipendente_turno", id);
    return { id };
  }
  if (!p.attivo && id == null) fail(409, "Riattiva il dipendente prima di aggiungere un turno.");
  const da = minuti(c.inizio), a = minuti(c.fine), reparto = testo(c.reparto, 100, "Reparto del turno");
  if (a === da) fail(400, "Inizio e fine non possono coincidere.");
  const fine = a < da ? a + 1440 : a;
  const lavoro = lavorati(c.ore_lavorate), aggiornaOre = Object.hasOwn(c, "ore_lavorate");
  const incrocio = await db.query(`SELECT 1 FROM dipendente_turno WHERE tenant_id=$1 AND dipendente_id=$2 AND giorno BETWEEN $3::date-1 AND $3::date+1
    AND ($6::bigint IS NULL OR id<>$6) AND ((giorno-$3::date)*1440+inizio)<$5 AND ((giorno-$3::date)*1440+fine)>$4 LIMIT 1`, [t, dip, data, da, fine, id]);
  if (incrocio.rows.length) fail(409, "Il turno si sovrappone a un altro turno della stessa persona.");
  const tariffa = lavoro > 0 ? p.paga_centesimi : null;
  const r = id == null ? await db.query("INSERT INTO dipendente_turno (tenant_id,dipendente_id,giorno,inizio,fine,reparto,lavorati_min,paga_centesimi) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id", [t, dip, data, da, fine, reparto, lavoro, tariffa])
    : await db.query(`UPDATE dipendente_turno SET inizio=$4,fine=$5,reparto=$6,versione=versione+1,
       lavorati_min=CASE WHEN $11 THEN $9 ELSE lavorati_min END,
       paga_centesimi=CASE WHEN $11 AND $9>0 THEN coalesce(paga_centesimi,$10) ELSE paga_centesimi END
       WHERE tenant_id=$1 AND dipendente_id=$2 AND giorno=$3 AND id=$7 AND versione=$8 RETURNING id`, [t, dip, data, da, fine, reparto, id, idDi(c.versione), lavoro, tariffa, aggiornaOre]);
  if (!r.rows.length) fail(409, "Turno cambiato o non disponibile.");
  await traccia(db, t, s, id == null ? "crea" : "modifica", "dipendente_turno", r.rows[0].id);
  return { id: r.rows[0].id };
}

async function apriFile(db, t, c) {
  const dip = idDi(c.dipendente), nome = testo(c.nome, 180, "Nome file", true).replace(/[\\/]/g, "_");
  const { tipo, mime, dimensione } = c;
  if (!TIPI.has(tipo) || (tipo === "video" ? ![MP4, WEBM].includes(mime) : mime !== PDF)) fail(415, "Carica un PDF per i documenti o un MP4/WebM per i video.");
  const max = tipo === "video" ? MAX_VIDEO : MAX_DOC;
  if (!Number.isInteger(dimensione) || dimensione < 1 || dimensione > max) fail(413, "Dimensione non valida. Limite: " + max / BLOCCO + " MiB.");
  const periodo = tipo === "busta_paga" ? c.periodo : null;
  if (tipo === "busta_paga" && (typeof periodo !== "string" || !/^20\d\d-(0[1-9]|1[0-2])$/.test(periodo))) fail(400, "Indica mese e anno della busta paga.");
  await bloccaPersona(db, t, dip);
  await db.query("DELETE FROM dipendente_file WHERE tenant_id=$1 AND dipendente_id=$2 AND ricevuti<dimensione AND caricato_il<now()-interval '1 day'", [t, dip]);
  const { rows: [limite] } = await db.query("SELECT count(*)::int AS n,coalesce(sum(dimensione),0) AS byte FROM dipendente_file WHERE tenant_id=$1 AND dipendente_id=$2", [t, dip]);
  if (limite.n >= 250 || Number(limite.byte) + dimensione > 512 * BLOCCO) fail(409, "Archivio pieno per questa persona (250 file o 512 MiB).");
  const { rows: [r] } = await db.query("INSERT INTO dipendente_file (tenant_id,dipendente_id,tipo,nome,mime,periodo,dimensione) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [t, dip, tipo, nome, mime, periodo, dimensione]);
  return { id: r.id };
}
const firmaValida = (b, mime) => mime === PDF ? b.subarray(0, 5).toString("ascii") === "%PDF-"
  : mime === MP4 ? b.length >= 12 && b.subarray(4, 8).toString("ascii") === "ftyp"
  : mime === WEBM && b.subarray(0, 4).toString("hex") === "1a45dfa3";
async function scriviFile(db, t, s, c) {
  const id = idDi(c.id), dip = idDi(c.dipendente);
  const { rows: [f] } = await db.query("SELECT dimensione,ricevuti,mime FROM dipendente_file WHERE tenant_id=$1 AND dipendente_id=$2 AND id=$3 FOR UPDATE", [t, dip, id]);
  if (!f) fail(404, "File non trovato.");
  if (c.azione === "file-elimina") {
    if (c.soloBozza === true && f.ricevuti === f.dimensione) return { completo: true };
    await db.query("DELETE FROM dipendente_file WHERE tenant_id=$1 AND dipendente_id=$2 AND id=$3", [t, dip, id]);
    if (f.ricevuti === f.dimensione) await traccia(db, t, s, "cancella", "dipendente_file", id);
    return { id };
  }
  if (f.ricevuti === f.dimensione || c.posizione !== f.ricevuti) fail(409, "Trasferimento non allineato. Ricarica il file.");
  const attesi = Math.min(BLOCCO, f.dimensione - f.ricevuti);
  if (typeof c.base64 !== "string" || c.base64.length !== 4 * Math.ceil(attesi / 3) || !/^[A-Za-z0-9+/]+={0,2}$/.test(c.base64)) fail(400, "Blocco file non valido.");
  const b = Buffer.from(c.base64, "base64");
  if (b.length !== attesi) fail(400, "Dimensione del blocco non valida.");
  if (f.ricevuti === 0 && !firmaValida(b, f.mime)) fail(415, "Il contenuto non corrisponde al formato dichiarato.");
  await db.query("INSERT INTO dipendente_file_blocco (tenant_id,file_id,posizione,contenuto) VALUES ($1,$2,$3,$4)", [t, id, f.ricevuti, b]);
  const ricevuti = f.ricevuti + b.length, completo = ricevuti === f.dimensione;
  await db.query("UPDATE dipendente_file SET ricevuti=$3 WHERE tenant_id=$1 AND id=$2", [t, id, ricevuti]);
  if (completo) await traccia(db, t, s, "crea", "dipendente_file", id);
  return { id, completo };
}

function intervallo(header, n) {
  if (!header) return [0, n - 1];
  const m = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!m || (!m[1] && !m[2])) return null;
  const da = m[1] ? Number(m[1]) : Math.max(0, n - Number(m[2]));
  const a = m[1] && m[2] ? Math.min(n - 1, Number(m[2])) : n - 1;
  return Number.isSafeInteger(da) && Number.isSafeInteger(a) && da <= a && da < n ? [da, a] : null;
}
async function scarica(p, t, req, res, id) {
  const { rows: [f] } = await p.query("SELECT nome,mime,dimensione FROM dipendente_file WHERE tenant_id=$1 AND id=$2 AND ricevuti=dimensione", [t, id]);
  if (!f) fail(404, "File non trovato.");
  const range = intervallo(req.headers.range, f.dimensione);
  if (!range) { res.setHeader("Content-Range", "bytes */" + f.dimensione); fail(416, "Intervallo del file non valido."); }
  const [da, a] = range;
  res.statusCode = req.headers.range ? 206 : 200;
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Length", a - da + 1);
  if (req.headers.range) res.setHeader("Content-Range", `bytes ${da}-${a}/${f.dimensione}`);
  res.setHeader("Content-Type", f.mime);
  res.setHeader("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(f.nome).replace(/['()*]/g, ch => "%" + ch.charCodeAt(0).toString(16)));
  if (req.method === "HEAD") return res.end();
  async function* blocchi() {
    for (let off = da - da % BLOCCO; off <= a; off += BLOCCO) {
      const { rows: [r] } = await p.query("SELECT contenuto FROM dipendente_file_blocco WHERE tenant_id=$1 AND file_id=$2 AND posizione=$3", [t, id, off]);
      if (!r) throw new Error("Blocco non disponibile");
      yield r.contenuto.subarray(Math.max(0, da - off), a - off + 1);
    }
  }
  return pipeline(Readable.from(blocchi()), res);
}

module.exports = async function dipendenti(req, res) {
  A.headerBase(res);
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  const json = (code, out) => { res.statusCode = code; res.setHeader("Content-Type", "application/json; charset=utf-8"); return res.end(req.method === "HEAD" ? undefined : JSON.stringify(out)); };
  if (!["GET", "HEAD", "POST"].includes(req.method)) { res.setHeader("Allow", "GET, HEAD, POST"); return json(405, { errore: "Metodo non consentito." }); }
  const a = await A.accesso(req, A.config(process.env));
  if (!a.sess) return json(a.codice, { errore: a.errore });
  const s = a.sess, t = s.locale;
  if (s.livello !== 1 || s.fonte === "chat" || !t || req.headers["sec-fetch-site"] === "cross-site") return json(403, { errore: "Area riservata agli amministratori." });
  const p = DB.pool();
  if (!p) return json(503, { errore: "Database non configurato." });
  try {
    if (req.method !== "POST") {
      const q = new URL(req.url, "http://locale").searchParams;
      if (q.has("scarica")) return await scarica(p, t, req, res, idDi(q.get("scarica")));
      if (q.has("file")) return json(200, { file: (await p.query(`SELECT ${colFile} FROM dipendente_file WHERE tenant_id=$1 AND dipendente_id=$2 AND ricevuti=dimensione ORDER BY caricato_il DESC,id DESC`, [t, idDi(q.get("file"))])).rows });
      if (q.has("settimana")) {
        const da = giorno(q.get("settimana"));
        if (new Date(da + "T00:00:00Z").getUTCDay() !== 1) fail(400, "Scegli il lunedì della settimana.");
        return json(200, { turni: (await p.query("SELECT id,dipendente_id,giorno::text AS giorno,inizio,fine,reparto,versione,lavorati_min,paga_centesimi FROM dipendente_turno WHERE tenant_id=$1 AND giorno>=$2::date AND giorno<$2::date+7 ORDER BY giorno,inizio,id", [t, da])).rows });
      }
      return json(200, { persone: (await p.query(`SELECT ${colPersona} FROM dipendente WHERE tenant_id=$1 ORDER BY cognome,nome,id`, [t])).rows });
    }
    const c = await body(req);
    const out = await DB.transazione(p, db => {
      switch (c.azione) {
        case "persona": return persona(db, t, s, c);
        case "persona-elimina": return eliminaPersona(db, t, s, c);
        case "turno": case "turno-elimina": return turno(db, t, s, c);
        case "file-inizia": return apriFile(db, t, c);
        case "file-blocco": case "file-elimina": return scriviFile(db, t, s, c);
        default: return fail(400, "Azione non valida.");
      }
    });
    return json(200, out);
  } catch (e) {
    if (res.destroyed || res.headersSent) return;
    res.removeHeader("Content-Length"); res.removeHeader("Content-Disposition");
    if (!(e instanceof DB.Rifiuto && e.codice === 416)) res.removeHeader("Content-Range");
    if (e instanceof DB.Rifiuto) return json(e.codice, { errore: e.message });
    if (["42P01", "42703"].includes(e.code)) return json(503, { errore: "Gestione dipendenti richiede l’aggiornamento del database." });
    console.error("dipendenti:", e.code || e.name);
    return json(500, { errore: "Non è stato possibile completare l’operazione." });
  }
};