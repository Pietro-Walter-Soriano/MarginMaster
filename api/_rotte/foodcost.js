/* MEDUZA · /api/foodcost — le distinte base del Food cost (D-118).
 *
 * GET    → { pronto, distinte: [ {id, nome, sezione, prezzo, iva, resa, resa_um, righe, versione,
 *                                 modificato, modificato_da} ] }
 *        tutte le distinte del tenant, A→Z. `pronto: false` = la tabella non c'e' ancora (il Pi non
 *        ha applicato lo schema): il client calcola lo stesso, ma non salva.
 * POST   body { azione: "salva", id?, versione?, nome, sezione, prezzo, iva, resa, resa_um, righe }
 *        → { ok, distinta }   crea (senza id) o riscrive una distinta. Con `versione` la riscrittura
 *        vale solo se nessun altro l'ha salvata nel frattempo (409 altrimenti).
 * POST   body { azione: "gruppo", da, a }  → { ok, distinte }   rinomina un gruppo, emoji compresa
 *        («PIZZE» → «🍕 Pizze»): tutte le distinte il cui gruppo ha la chiave di `da` passano ad `a` (D-120).
 *        `da` vuoto = le distinte senza gruppo, che cosi' ne ricevono uno.
 * POST   body { azione: "benchmark", fc }  → { ok, benchmark }   il benchmark del food cost, scelto a mano
 *        (D-123): un numero fra 0 e 100 con due decimali, o null per toglierlo. Il GET lo porta in
 *        `benchmark` ({ fc, modificato, modificato_da } o null) e dice in `benchmark_pronto` se la sua
 *        tabella c'e'.
 * POST   body { azione: "benchmark", fc, gruppo? }  col campo `gruppo` (la CHIAVE del gruppo, 12/11) il benchmark vale per quel gruppo soltanto; senza, per tutto il menu.
 *        Il GET porta `benchmark_gruppi`: { chiave: { fc, modificato, modificato_da } } per i gruppi che ne hanno uno.
 * POST   body { azione: "gruppo-nuovo", nome }  → { ok, gruppi }   crea un gruppo VUOTO (12/11): tabella `foodcost_gruppo`. Il GET porta `gruppi_vuoti`
 *        ([{chiave, nome}]) e `gruppi_pronto` (la tabella c'e'). Una distinta che nomina il gruppo lo riempie e il gruppo smette di essere "vuoto".
 * POST   body { azione: "archivia", id, archivia: true|false }  → { ok, distinta }   disattiva una distinta
 *        (la mette in archivio: resta, non conta nei confronti) o la riattiva (D-125). Il GET porta
 *        `archiviata`/`archiviata_da` su ogni distinta e `archivio_pronto` (la colonna c'e').
 * POST   body { azione: "scarto", forn, desc, scarto }  → { ok, scritto: [desc, forn, scarto|null] }   lo SCARTO % di un prodotto (09/11): quello
 *        scritto in una distinta si ricorda per descrizione + fornitore e si ripropone alla prossima volta che il prodotto entra in una distinta.
 *        `scarto` da 0 (escluso) a 99,99, due decimali; null o 0 lo toglie. Tabella `scarto_prodotto`; senza (schema non applicato) risponde 503.
 * POST   body { azione: "scarti-da-distinte" }  → { ok, scritti: [[desc, forn, scarto]…], conflitti: [{desc, forn, scelto, altri:[…]}] }   RECUPERO: gli scarti gia'
 *        scritti nelle righe delle distinte (prima che il Food cost li ricordasse per prodotto) diventano lo scarto ricordato del prodotto. Mai sopra uno scarto
 *        gia' ricordato (INSERT … DO NOTHING). Se lo stesso prodotto ha scarti diversi in distinte diverse vale quello della distinta attiva modificata per ultima,
 *        e gli altri valori sono elencati in `conflitti`. Idempotente: la seconda volta non trova niente da scrivere.
 * DELETE ?id=<id>  → { ok }   toglie una distinta, se nessun'altra la usa come ingrediente.
 * DELETE ?gruppo=<nome> → { ok, cancellate }   toglie tutte le distinte del gruppo (vuoto = quelle senza
 *        gruppo), se nessuna distinta FUORI dal gruppo ne usa una come ingrediente (D-120).
 *
 * IL GRUPPO e' il campo `sezione`: il titolo del foglio Excel, con davanti l'emoji se scelta. La chiave
 * del gruppo e' il nome senza emoji, a meno di maiuscole e spazi — la stessa regola del client
 * (src/views_foodcost.js), qui in `chiaveGruppo`.
 *
 * QUI NON SI SALVANO PREZZI DI FATTURA. Una riga «acq» dice QUALE prodotto (fornitore + descrizione
 * come in fattura) e QUANTO; il prezzo lo legge il client dalle fatture a ogni apertura, cosi' il
 * food cost segue l'ultimo prezzo pagato senza che nessuno lo riscriva. Il prezzo si salva solo se
 * l'ha scritto una persona: nelle righe «man» (ingrediente non comprato con fattura, o importato dal
 * foglio Excel com'era) e, come eccezione, in una riga «acq» (D-149): `p` presente = la persona ha
 * corretto il prezzo a mano e quello vince sull'ultima fattura; assente = si segue la fattura.
 *
 * Righe ammesse (lista chiusa di chiavi, il resto non entra):
 *   { t: "acq", forn, desc, um, nome?, p?, q, u, scarto? }   prodotto comprato: prezzo dalle fatture, o `p` a mano
 *   { t: "man", nome, um, p?, q, u, scarto? }             prezzo scritto a mano, per KG/LT/PZ
 *   { t: "dis", id, nome, q, u, scarto? }                 un'altra distinta (impasto, sugo…)
 * `q` e' la quantita' nell'unita' `u` (g, kg, ml, cl, l, pz, cf…), `um` l'unita' del prezzo. D-187: `u` segue `um` (g/kg al kg,
 * ml/cl/l al litro, il conteggio della fattura a pezzi, cartoni, confezioni); il server non la vincola, la vista si'.
 *
 * Permesso (D-072): "foodcost" per leggere e scrivere (dipende da "contabili": il costo nasce dai
 * prezzi pagati). Ogni scrittura lascia la sua riga di audit nella stessa transazione (D-074).
 * Il tenant e' quello del deploy, mai la query.
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");

const MAX_RIGHE = 80;
/* il nome del gruppo e' il titolo del file Excel, intero (D-123): fino a 120 caratteri */
const MAX_GRUPPO = 120;
const CTRL = /[\u0000-\u001f\u007f]/;
const CTRL_TUTTI = /[\u0000-\u001f\u007f]/g;
const TIPI = new Set(["acq", "man", "dis", "sot"]);
const RESA_UM = new Set(["PORZ", "KG", "LT", "PZ"]);
/* Le colonne che escono: una sola lista, per GET e per le risposte di POST. */
const COL = "id, nome, sezione, prezzo, iva, resa, resa_um, righe, versione, creato, modificato, modificato_da, persone_per_porzione, quantita_calcolo";
/* L'ARCHIVIO (D-125) e' una colonna nuova: finche' il Pi non applica lo schema non c'e', e tutto il resto
   deve funzionare lo stesso. Si guarda una volta per istanza se c'e'; finche' non c'e' si riguarda a ogni
   richiesta (il Pi puo' aggiungerla in qualunque momento). */
let ARCH = false;
async function haArchivio(db) {
  if (ARCH) return true;
  try {
    const r = await db.query("SELECT 1 FROM information_schema.columns WHERE table_name='distinta' AND column_name='archiviata'");
    ARCH = r.rows.length > 0;
  } catch (e) { ARCH = false; }
  return ARCH;
}
const colonne = arch => COL + (arch ? ", archiviata, archiviata_da" : "");
/* 42P01 = tabella inesistente: lo schema nuovo non e' ancora stato applicato dal Pi (D-063). */
const SENZA_TABELLA = e => e && e.code === "42P01";
async function scriviScarto(cli, tenant, sess, [desc, forn, sc]) {
  const k = [tenant, desc, forn];
  const cur = await cli.query("SELECT scarto FROM scarto_prodotto WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3 FOR UPDATE", k);
  const prima = cur.rowCount ? Number(cur.rows[0].scarto) : null;
  if (prima === sc) return;
  if (sc === null) await cli.query("DELETE FROM scarto_prodotto WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3", k);
  else await cli.query(
    `INSERT INTO scarto_prodotto (tenant_id, descrizione, fornitore, scarto, chi, quando) VALUES ($1,$2,$3,$4,$5,now())
     ON CONFLICT (tenant_id, descrizione, fornitore) DO UPDATE SET scarto=EXCLUDED.scarto, chi=EXCLUDED.chi, quando=now()`, k.concat([sc, sess.utente]));
  await AUD.scrivi(cli, tenant, sess, { azione: prima === null ? "crea" : sc === null ? "cancella" : "modifica", entita: "scarto_prodotto",
    chiave: desc + "|" + forn, etichetta: desc + " (" + forn + ")", campi: AUD.delta({ scarto: prima }, { scarto: sc }) });
}
/* La tabella dei gruppi vuoti c'e'? In Postgres una SELECT su una tabella inesistente ABORTA la transazione (un catch dopo non basta): si chiede prima. */
const haTabella = async (db, nome) => !!(await db.query("SELECT to_regclass($1) IS NOT NULL AS ok", [nome])).rows[0].ok;
const MSG_SCHEMA = "le distinte non si salvano ancora: manca la tabella nel database "
  + "(va creata dal Pi con sync.js --schema). Il calcolo funziona lo stesso.";
/* La chiave del gruppo: senza l'emoji davanti, spazi ripuliti, minuscolo. Identica a quella del client. */
const RE_EMO = /^(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200d\ufe0f\u20e3]+\s*)+/u;
const pulisciGruppo = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
const chiaveGruppo = s => pulisciGruppo(s).replace(RE_EMO, "").trim().toLowerCase();
/* Le distinte di un gruppo, per chiave: poche centinaia per tenant, si filtrano qui e non in SQL, dove
   togliere un'emoji sarebbe una seconda regola da tenere uguale alla prima. */
async function delGruppo(cli, tenant, nome, perAggiornare, arch) {
  const k = chiaveGruppo(nome);
  const r = await cli.query(`SELECT id, nome, sezione, righe${arch ? ", archiviata" : ""} FROM distinta WHERE tenant_id=$1${perAggiornare ? " FOR UPDATE" : ""}`, [tenant]);
  const tutte = r.rows.map(x => ({ id: Number(x.id), nome: x.nome, sezione: x.sezione, righe: Array.isArray(x.righe) ? x.righe : [],
    archiviata: !!x.archiviata }));
  return { k, tutte, dentro: tutte.filter(x => chiaveGruppo(x.sezione) === k) };
}

/* Testo corto su una riga: obbligatorio o no, con il suo limite. Ritorna l'errore o null. */
function testo(v, nome, max, obbl) {
  if (v == null || v === "") return obbl ? nome + " obbligatorio" : null;
  if (typeof v !== "string") return nome + ": deve essere un testo";
  if (obbl && !v.trim()) return nome + " obbligatorio";
  if (v.length > max) return nome + ": massimo " + max + " caratteri";
  if (CTRL.test(v)) return nome + ": caratteri non ammessi";
  return null;
}
/* D-231: i testi che vengono dalle FATTURE (fornitore, descrizione, unita') possono portare tab, a capo o altri caratteri di controllo:
   non sono un errore di chi compila la distinta, e rifiutarli bloccava il salvataggio di tutta la distinta («ingrediente 9: descrizione:
   caratteri non ammessi»). Si sostituiscono con uno spazio e gli spazi si riducono a uno, come fa l'app quando confronta le descrizioni. */
const pulito = v => (typeof v === "string" ? v.replace(CTRL_TUTTI, " ").replace(/\s+/g, " ").trim() : v);
/* Numero finito dentro [min, max], o null se vuoto. Ritorna { v } o { errore }. */
function numero(v, nome, min, max, obbl) {
  if (v == null || v === "") return obbl ? { errore: nome + " obbligatorio" } : { v: null };
  if (typeof v !== "number" || !isFinite(v)) return { errore: nome + ": deve essere un numero" };
  if (v < min || v > max) return { errore: nome + ": fuori dai limiti (" + min + "–" + max + ")" };
  return { v };
}

/** Le righe ripulite, o { errore }. */
function righeDa(rr) {
  if (rr == null) return { righe: [] };
  if (!Array.isArray(rr)) return { errore: "righe: deve essere un elenco" };
  if (rr.length > MAX_RIGHE) return { errore: "troppi ingredienti in una distinta (massimo " + MAX_RIGHE + ")" };
  const out = [];
  for (let i = 0; i < rr.length; i++) {
    const r = rr[i], n = "ingrediente " + (i + 1) + ": ";
    if (!r || typeof r !== "object" || Array.isArray(r)) return { errore: n + "non valido" };
    if (!TIPI.has(r.t)) return { errore: n + "tipo sconosciuto" };
    const q = numero(r.q, "quantità", 0, 1e6, false);
    const sc = numero(r.scarto, "scarto %", 0, 99, false);
    const e = q.errore || sc.errore || testo(r.u, "unità della quantità", 10, false)
      || testo(r.nome, "nome", 200, r.t !== "acq" && r.t !== "sot");
    if (e) return { errore: n + e };
    if (r.u === "pax" && (!(r.t === "dis" || r.t === "acq") || !Number.isInteger(q.v) || q.v < 1 || q.v > 5000))
      return { errore: n + "PAX: indica un numero intero da 1 a 5000 per una distinta o un prodotto di fattura" };
    const x = { t: r.t };
    if (r.nome && r.nome.trim()) x.nome = r.nome.trim();
    if (r.t === "acq") {
      r.forn = pulito(r.forn); r.desc = pulito(r.desc); r.um = pulito(r.um);
      const e2 = testo(r.forn, "fornitore", 200, true) || testo(r.desc, "descrizione", 300, true)
        || testo(r.um, "unità del prezzo", 20, true);
      if (e2) return { errore: n + e2 };
      const pa = numero(r.p, "prezzo", 0, 1e6, false);
      if (pa.errore) return { errore: n + pa.errore };
      x.forn = r.forn; x.desc = r.desc; x.um = r.um;
      if (pa.v != null) x.p = pa.v;
    } else if (r.t === "sot") {
      /* D-232: un SOTTOPRODOTTO (taglio) di un prodotto comprato: il prodotto per descrizione + fornitore come in fattura, e il nome del taglio.
         Il costo non si salva: si calcola dal prezzo dell'intero e dalla resa scelta nella scheda dell'articolo. */
      r.forn = pulito(r.forn); r.desc = pulito(r.desc); r.taglio = pulito(r.taglio);
      const e2 = testo(r.forn, "fornitore", 200, true) || testo(r.desc, "descrizione", 300, true) || testo(r.taglio, "sottoprodotto", 60, true);
      if (e2) return { errore: n + e2 };
      x.forn = r.forn; x.desc = r.desc; x.taglio = r.taglio; x.um = "KG";
    } else if (r.t === "man") {
      const p = numero(r.p, "prezzo", 0, 1e6, false);
      const e2 = p.errore || testo(r.um, "unità del prezzo", 20, true);
      if (e2) return { errore: n + e2 };
      x.um = r.um;
      if (p.v != null) x.p = p.v;
    } else {
      const id = idDi(r.id);
      if (!id) return { errore: n + "distinta non valida" };
      x.id = id;
    }
    if (q.v != null) x.q = q.v;
    if (r.u) x.u = r.u;
    if (sc.v) x.scarto = sc.v;
    out.push(x);
  }
  return { righe: out };
}

/** La distinta ripulita, o { errore }. */
function distintaDa(c) {
  const nome = typeof c.nome === "string" ? c.nome.trim().replace(/\s+/g, " ") : c.nome;
  const sezione = typeof c.sezione === "string" ? c.sezione.trim().replace(/\s+/g, " ") : c.sezione;
  const e = testo(nome, "nome", 120, true) || testo(sezione, "gruppo", MAX_GRUPPO, false);
  if (e) return { errore: e };
  const prezzo = numero(c.prezzo, "prezzo di vendita", 0, 100000, false);
  const iva = numero(c.iva == null ? 10 : c.iva, "IVA %", 0, 50, true);
  const resa = numero(c.resa == null ? 1 : c.resa, "ricetta per", 0.001, 1e6, true);
  const e2 = prezzo.errore || iva.errore || resa.errore;
  if (e2) return { errore: e2 };
  const resa_um = c.resa_um == null ? "PORZ" : c.resa_um;
  if (!RESA_UM.has(resa_um)) return { errore: "ricetta per: porzioni, kg, litri o pezzi" };
  const q = numero(c.quantita_calcolo, "quantità da calcolare", 0.001, 1e6, false);
  if (q.errore) return { errore: q.errore };
  if (resa_um === "PZ" && (!Number.isInteger(resa.v) || (q.v != null && !Number.isInteger(q.v))))
    return { errore: "Inserisci un numero intero di pezzi" };
  if (q.v != null && Math.abs(q.v - Math.round(q.v * 1000) / 1000) > 1e-10)
    return { errore: "Quantità da calcolare: usa al massimo tre decimali" };
  const persone = c.persone_per_porzione;
  if (persone != null && (!Number.isInteger(persone) || persone < 1 || persone > 5000))
    return { errore: "Persone per porzione: scrivi un intero da 1 a 5000" };
  const rr = righeDa(c.righe);
  if (rr.errore) return { errore: rr.errore };
  return { nome, sezione: sezione || null, prezzo: prezzo.v, iva: iva.v, resa: resa.v, resa_um,
    persone_per_porzione: resa_um === "PORZ" ? persone ?? null : 1, quantita_calcolo: resa_um === "PORZ" ? null : q.v, righe: rr.righe };
}

const idDi = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const numOut = v => (v == null ? null : Number(v));
const distOut = x => ({ id: Number(x.id), nome: x.nome, sezione: x.sezione, prezzo: numOut(x.prezzo),
  iva: numOut(x.iva), resa: numOut(x.resa), resa_um: x.resa_um, righe: Array.isArray(x.righe) ? x.righe : [],
  persone_per_porzione: Number(x.persone_per_porzione) || 1,
  quantita_calcolo: numOut(x.quantita_calcolo),
  versione: Number(x.versione), creato: x.creato || null, modificato: x.modificato, modificato_da: x.modificato_da,
  archiviata: x.archiviata || null, archiviata_da: x.archiviata_da || null });
/* La composizione nell'audit: leggibile da una riga («MOZZARELLA 100 g, OLIO 5 ml»), tagliata da AUD
   se lunga. Il prezzo di fattura non c'e' perche' non si salva. */
const composizione = rr => rr.map(r => (r.nome || (r.t === "sot" ? r.taglio + " di " + r.desc : r.desc) || "?") + (r.q != null ? " " + r.q + (r.u ? " " + r.u : "") : "")
  + (r.scarto ? " (scarto " + r.scarto + "%)" : "") + (r.p != null && r.t !== "dis" ? " a " + r.p + " €/" + r.um : "")).join(", ");
const perAudit = d => ({ nome: d.nome, sezione: d.sezione, prezzo: d.prezzo, iva: d.iva,
  resa: d.resa + " " + d.resa_um, persone_per_porzione: d.persone_per_porzione, quantita_calcolo: d.quantita_calcolo, composizione: composizione(d.righe) });

module.exports = async function foodcost(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };

  const metodi = ["GET", "HEAD", "POST", "DELETE"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "foodcost");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;   // locale attivo della sessione (D-165), mai la query
  const u = new URL(req.url, "http://x");
  const arch = await haArchivio(p);
  const COLX = colonne(arch);

  /* ---- GET: tutte le distinte ---- */
  if (req.method === "GET" || req.method === "HEAD") {
    const fuori = { pronto: true, distinte: [], archivio_pronto: arch };
    try {
      const r = await p.query(`SELECT ${COLX} FROM distinta WHERE tenant_id = $1 ORDER BY lower(nome), id`, [tenant]);
      fuori.distinte = r.rows.map(distOut);
    } catch (e) {
      if (!SENZA_TABELLA(e)) {
        console.error("foodcost GET:", e && e.message);
        return male(502, "database non raggiungibile");
      }
      fuori.pronto = false;
    }
    /* il benchmark (D-123) ha la sua tabella: prima che il Pi applichi lo schema non c'e', e la
       sezione funziona lo stesso dicendo che non si puo' ancora scegliere */
    fuori.benchmark = null; fuori.benchmark_pronto = true;
    try {
      const b = await p.query("SELECT fc, modificato, modificato_da FROM foodcost_benchmark WHERE tenant_id=$1 AND gruppo=''", [tenant]);
      if (b.rowCount) fuori.benchmark = { fc: Number(b.rows[0].fc), modificato: b.rows[0].modificato, modificato_da: b.rows[0].modificato_da };
    } catch (e) {
      if (!SENZA_TABELLA(e)) console.error("foodcost GET benchmark:", e && e.message);
      fuori.benchmark_pronto = false;
    }
    /* i benchmark dei singoli gruppi (12/11): stessa tabella, `gruppo` = la chiave del gruppo */
    fuori.benchmark_gruppi = {};
    try {
      const bg = await p.query("SELECT gruppo, fc, modificato, modificato_da FROM foodcost_benchmark WHERE tenant_id=$1 AND gruppo <> ''", [tenant]);
      for (const x of bg.rows) fuori.benchmark_gruppi[x.gruppo] = { fc: Number(x.fc), modificato: x.modificato, modificato_da: x.modificato_da };
    } catch (e) { if (!SENZA_TABELLA(e)) console.error("foodcost GET benchmark gruppi:", e && e.message); }
    /* i gruppi creati senza distinte (12/11) */
    fuori.gruppi_vuoti = []; fuori.gruppi_pronto = true;
    try {
      const gv = await p.query("SELECT chiave, nome FROM foodcost_gruppo WHERE tenant_id=$1 ORDER BY chiave", [tenant]);
      fuori.gruppi_vuoti = gv.rows.map(x => ({ chiave: x.chiave, nome: x.nome }));
    } catch (e) {
      if (!SENZA_TABELLA(e)) console.error("foodcost GET gruppi:", e && e.message);
      fuori.gruppi_pronto = false;
    }
    res.statusCode = 200;
    if (req.method === "HEAD") return res.end();
    return res.end(JSON.stringify(fuori));
  }

  /* ---- DELETE: un gruppo intero (il cestino del gruppo, D-120) ---- */
  if (req.method === "DELETE" && u.searchParams.has("gruppo")) {
    const g = u.searchParams.get("gruppo") || "";
    if (g.length > MAX_GRUPPO || CTRL.test(g)) return male(400, "gruppo non valido");
    let n = 0;
    try {
      await DB.transazione(p, async (cli) => {
        const G = await delGruppo(cli, tenant, g, true, arch);
        /* le distinte in archivio del gruppo restano (D-125): sono state messe da parte per tenerle */
        G.dentro = G.dentro.filter(x => !x.archiviata);
        /* un gruppo vuoto (12/11) si elimina da solo, col suo benchmark */
        const tabG = await haTabella(cli, "foodcost_gruppo");
        const vuoto = tabG && (await cli.query("SELECT 1 FROM foodcost_gruppo WHERE tenant_id=$1 AND chiave=$2 FOR UPDATE", [tenant, G.k])).rowCount > 0;
        if (!G.dentro.length && vuoto) {
          await cli.query("DELETE FROM foodcost_gruppo WHERE tenant_id=$1 AND chiave=$2", [tenant, G.k]);
          await cli.query("DELETE FROM foodcost_benchmark WHERE tenant_id=$1 AND gruppo=$2", [tenant, G.k]);
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "foodcost_gruppo", chiave: "gruppo:" + G.k, etichetta: "Gruppo " + (g || "senza nome") + " (vuoto)", campi: null });
          return;
        }
        if (!G.dentro.length) throw new DB.Rifiuto(404, "nel gruppo non c'è nessuna distinta attiva: forse è già stato tolto");
        /* una distinta del gruppo usata come ingrediente da una FUORI dal gruppo: cancellarla lascerebbe
           quella con un buco nel costo. Dentro il gruppo no: se ne vanno insieme. */
        const ids = new Set(G.dentro.map(x => x.id));
        const fuori = G.tutte.filter(x => !ids.has(x.id) && x.righe.some(r => r && r.t === "dis" && ids.has(Number(r.id))));
        if (fuori.length) throw new DB.Rifiuto(409, "alcune distinte del gruppo sono ingredienti di: "
          + fuori.map(x => x.nome).sort((a, b) => a.localeCompare(b, "it")).join(", ") + ". Toglile prima da lì.");
        await cli.query("DELETE FROM distinta WHERE tenant_id=$1 AND id = ANY($2::bigint[])", [tenant, [...ids]]);
        for (const x of G.dentro)
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "distinta", chiave: "distinta:" + x.id,
            etichetta: x.nome + " (gruppo " + (pulisciGruppo(x.sezione) || "senza gruppo") + ")", campi: null });
        /* il gruppo non c'e' piu': via anche il suo benchmark e l'eventuale riga di gruppo vuoto */
        if (tabG) await cli.query("DELETE FROM foodcost_gruppo WHERE tenant_id=$1 AND chiave=$2", [tenant, G.k]);
        if (G.k) await cli.query("DELETE FROM foodcost_benchmark WHERE tenant_id=$1 AND gruppo=$2", [tenant, G.k]);
        n = G.dentro.length;
      });
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      if (SENZA_TABELLA(e)) return male(503, MSG_SCHEMA);
      console.error("foodcost DELETE gruppo:", e && e.message);
      return male(502, "cancellazione non riuscita: il gruppo è ancora lì");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, cancellate: n }));
  }

  /* ---- DELETE: una distinta ---- */
  if (req.method === "DELETE") {
    const id = idDi(u.searchParams.get("id"));
    if (!id) return male(400, "serve 'id' (un numero)");
    try {
      await DB.transazione(p, async (cli) => {
        /* Usata come ingrediente da un'altra: cancellarla lascerebbe quella con un buco nel costo che
           nessuno ha visto nascere. Si dice dove sta, e la si toglie prima da li'. */
        const usa = await cli.query(
          `SELECT nome FROM distinta WHERE tenant_id=$1 AND id <> $2 AND righe @> $3::jsonb ORDER BY lower(nome)`,
          [tenant, id, JSON.stringify([{ t: "dis", id }])]);
        if (usa.rowCount) throw new DB.Rifiuto(409, "è un ingrediente di: " + usa.rows.map(x => x.nome).join(", ")
          + ". Toglila prima da lì.");
        const r = await cli.query("DELETE FROM distinta WHERE tenant_id=$1 AND id=$2 RETURNING nome", [tenant, id]);
        if (!r.rowCount) throw new DB.Rifiuto(404, "distinta non trovata: forse è stata tolta da un altro dispositivo");
        await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "distinta",
          chiave: "distinta:" + id, etichetta: r.rows[0].nome, campi: null });
      });
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      if (SENZA_TABELLA(e)) return male(503, MSG_SCHEMA);
      console.error("foodcost DELETE:", e && e.message);
      return male(502, "cancellazione non riuscita: è ancora lì");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true }));
  }

  /* ---- POST ---- */
  /* JSON obbligatorio, come /api/preventivi: un form di un altro sito non puo' mandarlo senza un
     preflight che il server non concede. */
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || "")))
    return male(415, "serve Content-Type: application/json");
  let corpo;
  try { corpo = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return male(400, "body non valido");

  /* ---- POST gruppo: nome ed emoji del gruppo, su tutte le sue distinte (D-120) ---- */
  if (corpo.azione === "gruppo") {
    const da = typeof corpo.da === "string" ? corpo.da : corpo.da == null ? "" : null;
    const a = typeof corpo.a === "string" ? pulisciGruppo(corpo.a) : null;
    if (da == null || da.length > MAX_GRUPPO || CTRL.test(da)) return male(400, "'da': il gruppo di partenza non è valido");
    const e = testo(a, "nome del gruppo", MAX_GRUPPO, true);
    if (e) return male(400, e);
    if (!chiaveGruppo(a)) return male(400, "il gruppo ha bisogno di un nome, non solo dell'emoji");
    let righe;
    try {
      righe = await DB.transazione(p, async (cli) => {
        const G = await delGruppo(cli, tenant, da, true, arch);
        /* un gruppo vuoto (12/11) si rinomina nella sua tabella; i benchmark per gruppo seguono il nome nuovo */
        const tabG = await haTabella(cli, "foodcost_gruppo");
        const vuoto = tabG ? (await cli.query("SELECT chiave FROM foodcost_gruppo WHERE tenant_id=$1 AND chiave=$2 FOR UPDATE", [tenant, G.k])).rows[0] || null : null;
        if (!G.dentro.length && vuoto) {
          const k1 = chiaveGruppo(a);
          if (k1 !== G.k) {
            if ((await cli.query("SELECT 1 FROM foodcost_gruppo WHERE tenant_id=$1 AND chiave=$2", [tenant, k1])).rowCount) throw new DB.Rifiuto(409, "c'e' gia' un gruppo con quel nome");
            if ((await delGruppo(cli, tenant, a, false, arch)).dentro.length) throw new DB.Rifiuto(409, "c'e' gia' un gruppo con quel nome");
          }
          await cli.query("UPDATE foodcost_gruppo SET chiave=$3, nome=$4 WHERE tenant_id=$1 AND chiave=$2", [tenant, G.k, k1, a]);
          await cli.query("UPDATE foodcost_benchmark SET gruppo=$3 WHERE tenant_id=$1 AND gruppo=$2 AND NOT EXISTS (SELECT 1 FROM foodcost_benchmark z WHERE z.tenant_id=$1 AND z.gruppo=$3)", [tenant, G.k, k1]);
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "modifica", entita: "foodcost_gruppo", chiave: "gruppo:" + k1, etichetta: "Gruppo " + a, campi: AUD.delta({ nome: da }, { nome: a }) });
          return [];
        }
        if (!G.dentro.length) throw new DB.Rifiuto(404, "nel gruppo non c'è nessuna distinta: forse è stato cambiato da un altro dispositivo");
        const k1 = chiaveGruppo(a);
        if (k1 !== G.k) {
          /* il benchmark del gruppo segue il nome nuovo (se il gruppo nuovo non ne ha gia' uno) */
          await cli.query("UPDATE foodcost_benchmark SET gruppo=$3 WHERE tenant_id=$1 AND gruppo=$2 AND NOT EXISTS (SELECT 1 FROM foodcost_benchmark z WHERE z.tenant_id=$1 AND z.gruppo=$3)", [tenant, G.k, k1]);
        }
        const cambia = G.dentro.filter(x => pulisciGruppo(x.sezione) !== a);
        if (!cambia.length) return [];
        const r = await cli.query(
          `UPDATE distinta SET sezione=$3, versione=versione+1, modificato=clock_timestamp(), modificato_da=$4
            WHERE tenant_id=$1 AND id = ANY($2::bigint[]) RETURNING ${COLX}`,
          [tenant, cambia.map(x => x.id), a, acc.sess.utente]);
        /* una riga sola nel registro: e' un gesto solo, su tutto il gruppo */
        const prima = [...new Set(cambia.map(x => pulisciGruppo(x.sezione) || "(senza gruppo)"))].join(", ");
        await AUD.scrivi(cli, tenant, acc.sess, { azione: "modifica", entita: "distinta", chiave: "gruppo:" + chiaveGruppo(a),
          etichetta: "Gruppo " + a + " · " + cambia.length + (cambia.length === 1 ? " distinta" : " distinte"),
          campi: AUD.delta({ sezione: prima }, { sezione: a }) });
        return r.rows;
      });
    } catch (err) {
      if (err instanceof DB.Rifiuto) return male(err.codice, err.message);
      if (SENZA_TABELLA(err)) return male(503, MSG_SCHEMA);
      console.error("foodcost POST gruppo:", err && err.message);
      return male(502, "non salvato: il gruppo è com'era");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, distinte: righe.map(distOut) }));
  }

  /* ---- POST gruppo-nuovo: un gruppo vuoto, da riempire (12/11) ---- */
  if (corpo.azione === "gruppo-nuovo") {
    const nome = typeof corpo.nome === "string" ? pulisciGruppo(corpo.nome) : null;
    const e = testo(nome, "nome del gruppo", MAX_GRUPPO, true);
    if (e) return male(400, e);
    const chiave = chiaveGruppo(nome);
    if (!chiave) return male(400, "il gruppo ha bisogno di un nome, non solo dell'emoji");
    let gruppi;
    try {
      gruppi = await DB.transazione(p, async (cli) => {
        /* esiste gia' (come gruppo vuoto o perche' una distinta lo nomina): non se ne apre un gemello */
        const gia = await cli.query("SELECT 1 FROM foodcost_gruppo WHERE tenant_id=$1 AND chiave=$2", [tenant, chiave]);
        if (gia.rowCount) throw new DB.Rifiuto(409, "il gruppo «" + nome + "» c'e' gia'");
        const dd = await delGruppo(cli, tenant, nome, false, arch);
        if (dd.dentro.length) throw new DB.Rifiuto(409, "il gruppo «" + nome + "» c'e' gia', con " + dd.dentro.length + (dd.dentro.length === 1 ? " distinta" : " distinte"));
        await cli.query("INSERT INTO foodcost_gruppo (tenant_id, chiave, nome, creato_da) VALUES ($1,$2,$3,$4)", [tenant, chiave, nome, acc.sess.utente]);
        await AUD.scrivi(cli, tenant, acc.sess, { azione: "crea", entita: "foodcost_gruppo", chiave: "gruppo:" + chiave, etichetta: "Gruppo " + nome, campi: null });
        return (await cli.query("SELECT chiave, nome FROM foodcost_gruppo WHERE tenant_id=$1 ORDER BY chiave", [tenant])).rows;
      });
    } catch (err) {
      if (err instanceof DB.Rifiuto) return male(err.codice, err.message);
      if (SENZA_TABELLA(err)) return male(503, "i gruppi vuoti non si salvano ancora: manca la tabella nel database (va creata dal Pi con sync.js --schema)");
      console.error("foodcost POST gruppo-nuovo:", err && err.message);
      return male(502, "non salvato: il gruppo non è stato creato");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, gruppi_vuoti: gruppi.map(x => ({ chiave: x.chiave, nome: x.nome })) }));
  }

  /* ---- POST scarti-da-distinte: il recupero degli scarti gia' scritti (09/11) ---- */
  if (corpo.azione === "scarti-da-distinte") {
    let esito;
    try {
      esito = await DB.transazione(p, async (cli) => {
        const r = await cli.query(`SELECT nome, righe, modificato${arch ? ", archiviata" : ""} FROM distinta WHERE tenant_id=$1`, [tenant]);
        /* distinte attive prima, poi le piu' recenti: la prima che nomina un prodotto con uno scarto decide */
        const dd = r.rows.slice().sort((a, b) => (!!a.archiviata - !!b.archiviata) || (new Date(b.modificato) - new Date(a.modificato)));
        const per = new Map();
        for (const d of dd) for (const rg of Array.isArray(d.righe) ? d.righe : []) {
          const v = Number(rg && rg.scarto);
          if (!rg || rg.t !== "acq" || !rg.forn || !rg.desc || !(v > 0 && v < 100)) continue;
          const sc = Math.round(v * 100) / 100, k = rg.desc + " " + rg.forn;
          const e = per.get(k) || { desc: rg.desc, forn: rg.forn, scelto: sc, altri: [] };
          if (!per.has(k)) per.set(k, e); else if (e.scelto !== sc && e.altri.indexOf(sc) < 0) e.altri.push(sc);
        }
        const gia = new Set((await cli.query("SELECT descrizione, fornitore FROM scarto_prodotto WHERE tenant_id=$1", [tenant])).rows.map(x => x.descrizione + " " + x.fornitore));
        const scritti = [], conflitti = [], audit = [];
        for (const [k, e] of per) {
          if (gia.has(k)) continue;
          const ins = await cli.query(
            `INSERT INTO scarto_prodotto (tenant_id, descrizione, fornitore, scarto, chi, quando) VALUES ($1,$2,$3,$4,$5,now())
             ON CONFLICT (tenant_id, descrizione, fornitore) DO NOTHING`, [tenant, e.desc, e.forn, e.scelto, acc.sess.utente]);
          if (!ins.rowCount) continue;
          scritti.push([e.desc, e.forn, e.scelto]);
          if (e.altri.length) conflitti.push({ desc: e.desc, forn: e.forn, scelto: e.scelto, altri: e.altri });
          audit.push({ azione: "crea", entita: "scarto_prodotto", chiave: e.desc + "|" + e.forn, etichetta: e.desc + " (" + e.forn + ")",
            campi: AUD.delta({ scarto: null }, { scarto: e.scelto }) });
        }
        await AUD.scriviMolte(cli, tenant, acc.sess, audit);
        return { scritti, conflitti };
      });
    } catch (err) {
      if (SENZA_TABELLA(err)) return male(503, "lo scarto non si ricorda ancora: manca la tabella nel database (va creata dal Pi con sync.js --schema)");
      console.error("foodcost POST scarti-da-distinte:", err && err.message);
      return male(502, "recupero non riuscito: gli scarti ricordati sono com'erano");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, scritti: esito.scritti, conflitti: esito.conflitti }));
  }

  /* ---- POST scarto: la % di scarto di un prodotto, ricordata (09/11) ---- */
  if (corpo.azione === "scarto") {
    corpo.forn = pulito(corpo.forn); corpo.desc = pulito(corpo.desc);
    const e = testo(corpo.forn, "fornitore", 300, true) || testo(corpo.desc, "prodotto", 500, true);
    if (e) return male(400, e);
    const v = corpo.scarto;
    if (v !== null && v !== undefined && !(typeof v === "number" && isFinite(v) && v >= 0 && v < 100))
      return male(400, "lo scarto è una percentuale da 0 a 99,99, o vuoto per toglierlo");
    const sc = v == null || v === 0 ? null : Math.round(v * 100) / 100;
    try {
      await DB.transazione(p, cli => scriviScarto(cli, tenant, acc.sess, [corpo.desc, corpo.forn, sc]));
    } catch (err) {
      if (SENZA_TABELLA(err)) return male(503, "lo scarto non si ricorda ancora: manca la tabella nel database (va creata dal Pi con sync.js --schema)");
      console.error("foodcost POST scarto:", err && err.message);
      return male(502, "non salvato: lo scarto del prodotto è com'era");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, scritto: [corpo.desc, corpo.forn, sc] }));
  }

  /* ---- POST benchmark: il food cost di riferimento, scelto a mano (D-123) ---- */
  if (corpo.azione === "benchmark") {
    /* `gruppo` = la chiave di un gruppo (nome senza emoji, minuscolo): senza, il benchmark e' quello di tutto il menu ('') */
    const gk = corpo.gruppo == null || corpo.gruppo === "" ? "" : typeof corpo.gruppo === "string" ? chiaveGruppo(corpo.gruppo) : null;
    if (gk === null || gk.length > MAX_GRUPPO || CTRL.test(gk)) return male(400, "gruppo non valido");
    const v = corpo.fc;
    if (v !== null && !(typeof v === "number" && isFinite(v) && v > 0 && v <= 100))
      return male(400, "il benchmark è un food cost fra 0 e 100%, o vuoto per toglierlo");
    const fc = v === null ? null : Math.round(v * 100) / 100;
    let b = null;
    try {
      b = await DB.transazione(p, async (cli) => {
        const cur = await cli.query("SELECT fc FROM foodcost_benchmark WHERE tenant_id=$1 AND gruppo=$2 FOR UPDATE", [tenant, gk]);
        const prima = cur.rowCount ? Number(cur.rows[0].fc) : null;
        if (prima === fc) {
          if (fc === null) return null;
          return (await cli.query("SELECT fc, modificato, modificato_da FROM foodcost_benchmark WHERE tenant_id=$1 AND gruppo=$2", [tenant, gk])).rows[0];
        }
        let x = null;
        if (fc === null) await cli.query("DELETE FROM foodcost_benchmark WHERE tenant_id=$1 AND gruppo=$2", [tenant, gk]);
        else x = (await cli.query(
          `INSERT INTO foodcost_benchmark (tenant_id, gruppo, fc, modificato_da) VALUES ($1, $4, $2, $3)
           ON CONFLICT (tenant_id, gruppo) DO UPDATE SET fc=EXCLUDED.fc, modificato=clock_timestamp(), modificato_da=EXCLUDED.modificato_da
           RETURNING fc, modificato, modificato_da`, [tenant, fc, acc.sess.utente, gk])).rows[0];
        await AUD.scrivi(cli, tenant, acc.sess, { azione: prima === null ? "crea" : fc === null ? "cancella" : "modifica",
          entita: "foodcost_benchmark", chiave: gk ? "benchmark:" + gk : "benchmark:menu", etichetta: gk ? "Benchmark del food cost · gruppo " + gk : "Benchmark del food cost",
          campi: AUD.delta({ benchmark: prima }, { benchmark: fc }) });
        return x;
      });
    } catch (e) {
      if (SENZA_TABELLA(e)) return male(503, "il benchmark non si salva ancora: manca la tabella nel database (va creata dal Pi con sync.js --schema)");
      console.error("foodcost POST benchmark:", e && e.message);
      return male(502, "non salvato: il benchmark è quello di prima");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, benchmark: b ? { fc: Number(b.fc), modificato: b.modificato, modificato_da: b.modificato_da } : null }));
  }

  /* ---- POST archivia: disattivare senza eliminare (D-125) ---- */
  if (corpo.azione === "archivia") {
    const id = idDi(corpo.id);
    if (!id) return male(400, "'id' obbligatorio (un numero)");
    if (typeof corpo.archivia !== "boolean") return male(400, "'archivia' deve essere true o false");
    if (!arch) return male(503, "l'archivio non c'è ancora: il database va aggiornato (dal Pi con sync.js --schema)");
    let x;
    try {
      x = await DB.transazione(p, async (cli) => {
        const cur = await cli.query(`SELECT ${COLX} FROM distinta WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenant, id]);
        if (!cur.rowCount) throw new DB.Rifiuto(404, "distinta non trovata: forse è stata tolta da un altro dispositivo");
        const prima = cur.rows[0];
        if (!!prima.archiviata === corpo.archivia) return prima;
        const dopo = (await cli.query(
          `UPDATE distinta SET archiviata = CASE WHEN $3 THEN clock_timestamp() ELSE NULL END,
                  archiviata_da = CASE WHEN $3 THEN $4 ELSE NULL END
            WHERE tenant_id=$1 AND id=$2 RETURNING ${COLX}`, [tenant, id, corpo.archivia, acc.sess.utente])).rows[0];
        await AUD.scrivi(cli, tenant, acc.sess, { azione: "modifica", entita: "distinta", chiave: "distinta:" + id,
          etichetta: prima.nome, campi: AUD.delta({ attiva: !prima.archiviata }, { attiva: !corpo.archivia }) });
        return dopo;
      });
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      console.error("foodcost POST archivia:", e && e.message);
      return male(502, "non salvato: la distinta è com'era");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, distinta: distOut(x) }));
  }

  if (corpo.azione !== "salva") return male(400, "azione sconosciuta: salva, gruppo, scarto, scarti-da-distinte, benchmark o archivia");

  const id = corpo.id == null ? null : idDi(corpo.id);
  if (corpo.id != null && !id) return male(400, "'id' non valido");
  const versione = corpo.versione == null ? null : idDi(corpo.versione);
  if (corpo.versione != null && !versione) return male(400, "'versione' non valida");
  const d = distintaDa(corpo);
  if (d.errore) return male(400, d.errore);
  if (id && d.righe.some(r => r.t === "dis" && r.id === id)) return male(400, "una distinta non può essere ingrediente di sé stessa");
  const scarti = new Map();
  if (corpo.scarti !== undefined) {
    if (!Array.isArray(corpo.scarti) || corpo.scarti.length > MAX_RIGHE) return male(400, "Scarti non validi");
    for (const s of corpo.scarti) {
      if (!Array.isArray(s) || s.length !== 3) return male(400, "Scarto non valido");
      const [desc, forn, valore] = s;
      if (!d.righe.some(r => r.t === "acq" && r.desc === desc && r.forn === forn && (r.scarto || 0) === valore))
        return male(400, "Lo scarto deve corrispondere a un ingrediente della distinta");
      const k = JSON.stringify([desc, forn]);
      const sc = Math.round(valore * 100) / 100 || null;
      if (scarti.has(k) && scarti.get(k)[2] !== sc) return male(400, "Lo stesso prodotto ha due scarti diversi");
      scarti.set(k, [desc, forn, sc]);
    }
  }

  let riga;
  try {
    riga = await DB.transazione(p, async (cli) => {
      const doppio = await cli.query(
        `SELECT id${arch ? ", archiviata" : ""} FROM distinta WHERE tenant_id=$1 AND lower(nome)=lower($2) AND ($3::bigint IS NULL OR id <> $3)`,
        [tenant, d.nome, id]);
      if (doppio.rowCount) throw new DB.Rifiuto(409, "c'è già una distinta che si chiama così"
        + (doppio.rows[0].archiviata ? " (è in archivio: riattivala o cambia nome)" : ""));
      const vals = [d.nome, d.sezione, d.prezzo, d.iva, d.resa, d.resa_um, JSON.stringify(d.righe), acc.sess.utente, d.persone_per_porzione, d.quantita_calcolo];
      let prima = null, x;
      if (id) {
        const cur = await cli.query(`SELECT ${COLX} FROM distinta WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenant, id]);
        if (!cur.rowCount) throw new DB.Rifiuto(404, "distinta non trovata: forse è stata tolta da un altro dispositivo");
        prima = distOut(cur.rows[0]);
        if (versione && versione !== prima.versione)
          throw new DB.Rifiuto(409, "nel frattempo l'ha salvata " + (prima.modificato_da || "un altro dispositivo")
            + ": ricarica la distinta per vedere la versione salvata");
        x = (await cli.query(
          `UPDATE distinta SET nome=$3, sezione=$4, prezzo=$5, iva=$6, resa=$7, resa_um=$8, righe=$9::jsonb,
                   versione=versione+1, modificato=clock_timestamp(), modificato_da=$10, persone_per_porzione=COALESCE($11, persone_per_porzione),
                   quantita_calcolo=CASE WHEN resa_um=$8 THEN COALESCE($12, quantita_calcolo) ELSE $12 END
            WHERE tenant_id=$1 AND id=$2 RETURNING ${COLX}`, [tenant, id].concat(vals))).rows[0];
      } else {
        x = (await cli.query(
          `INSERT INTO distinta (tenant_id, nome, sezione, prezzo, iva, resa, resa_um, righe, creato_da, modificato_da, persone_per_porzione, quantita_calcolo)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $9, COALESCE($10, 1), $11) RETURNING ${COLX}`, [tenant].concat(vals))).rows[0];
      }
      const diff = AUD.delta(prima ? perAudit(prima) : null, perAudit(distOut(x)));
      if (diff || !id)
        await AUD.scrivi(cli, tenant, acc.sess, { azione: id ? "modifica" : "crea", entita: "distinta",
          chiave: "distinta:" + x.id, etichetta: d.nome, campi: diff });
      for (const k of [...scarti.keys()].sort()) await scriviScarto(cli, tenant, acc.sess, scarti.get(k));
      return x;
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (SENZA_TABELLA(e)) return male(503, MSG_SCHEMA);
    /* due salvataggi dello stesso nome nello stesso istante: il controllo sopra non li vede,
       l'indice unico si' */
    if (e && e.code === "23505") return male(409, "c'è già una distinta che si chiama così");
    console.error("foodcost POST:", e && e.message);
    return male(502, "salvataggio non riuscito: la distinta salvata è quella di prima");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, distinta: distOut(riga), scarti_scritti: [...scarti.values()] }));
};

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "";
    /* 80 righe con nomi lunghi stanno sotto i 60 KB. Oltre si risponde subito: dopo destroy()
       «end» non arriva, e la promessa resterebbe appesa. */
    req.on("data", c => { d += c; if (d.length > 262144) { req.destroy(); ko(new Error("body troppo grande")); } });
    req.on("end", () => ok(d));
    req.on("error", ko);
  });
}

module.exports.distintaDa = distintaDa;
module.exports.righeDa = righeDa;
module.exports.chiaveGruppo = chiaveGruppo;
/* per le prove: si torna a «colonna dell'archivio non vista», come un'istanza appena partita */
module.exports._azzeraArchivio = () => { ARCH = false; };
