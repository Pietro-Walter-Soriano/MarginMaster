/* MEDUZA · /api/preparazioni — lista e creazione schede di tracciabilità preparati.
 *
 * GET  ?dal=<YYYY-MM-DD>&al=<YYYY-MM-DD>&q=<testo>&pagina=<n>
 *      → { schede: [...], totale: n }
 *
 * POST body { nome, data_prep, lotto_interno?, note?, ingredienti: [...] }
 *      → { id, lotto_interno }
 *
 * Autenticazione: STESSO cookie HMAC di /api/dati.
 *
 * Generazione lotto interno (D-059):
 *   Schema: "AAA-GG-MM, NOME" dove AAA = ultime 3 cifre anno, GG-MM = giorno-mese.
 *   Esempio: "026-20-09, BRODO DI PESCE"
 *   Se collisione stessa giornata+nome: aggiunge " (2)", " (3)", ecc.
 *   Se lotto_interno e' passato esplicitamente nel body (anteprima del form o lotto scritto
 *   a mano) si usa quello, se e' libero; se e' gia' preso si passa al primo libero.
 *   L'unicita' la garantisce l'indice unico preparazione_lotto_uq (schema.sql): il lotto
 *   definitivo lo decide l'INSERT, non il SELECT che lo precede.
 */
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const { VERSIONE_SQL, isoLocale, dataValida, normalizzaIngredienti, inserisciIngredienti,
  normConservazione } = require("../_lib/prep.js");

const TENANT_DEFAULT = process.env.MEDUZA_TENANT || "meduza";

module.exports = async function preparazioni(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  const male = (codice, msg) => {
    res.statusCode = codice;
    return res.end(JSON.stringify({ errore: msg }));
  };

  if (req.method !== "GET" && req.method !== "POST" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD, POST");
    return male(405, "metodo non consentito");
  }

  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  /* leggere e scrivere sono due permessi (D-072): la cucina puo' consultare le schede
     senza poterle cambiare, se il dirigente lo decide */
  const acc = await A.accesso(req, cfg, req.method === "POST" ? "tracciabilita_modifica" : "tracciabilita");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const utente = acc.sess.utente;

  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");

  const u = new URL(req.url, "http://x");
  const tenant = u.searchParams.get("tenant") || TENANT_DEFAULT;

  /* ---- GET — lista schede ---- */
  if (req.method === "GET" || req.method === "HEAD") {
    const dal = u.searchParams.get("dal") || null;
    const al = u.searchParams.get("al") || null;
    const q = (u.searchParams.get("q") || "").trim();
    const pagina = Math.max(1, Number(u.searchParams.get("pagina")) || 1);
    const perPagina = 50;
    const offset = (pagina - 1) * perPagina;

    const params = [tenant];
    let where = "";
    if (dal) { params.push(dal); where += ` AND p.data_prep >= $${params.length}`; }
    if (al)  { params.push(al);  where += ` AND p.data_prep <= $${params.length}`; }
    if (q) {
      params.push("%" + q.replace(/[%_\\]/g, "\\$&") + "%");
      where += ` AND (p.nome ILIKE $${params.length} OR p.lotto_interno ILIKE $${params.length})`;
    }

    let schede, totale;
    try {
      const cntRes = await p.query(
        `SELECT count(*)::int n FROM preparazione p WHERE p.tenant_id=$1${where}`,
        params
      );
      totale = cntRes.rows[0].n;

      params.push(perPagina, offset);
      const res2 = await p.query(
        `SELECT p.id, p.lotto_interno, p.nome, p.data_prep, p.note, p.chi, p.creato,
                p.modificato, p.modificato_da, p.allergeni, p.conservazione,
                COALESCE(p.abbattimento, p.conservazione = '-18') AS abbattimento,   -- vedi ABBATTIMENTO_SQL
                count(i.n)::int AS num_ingredienti
         FROM preparazione p
         LEFT JOIN preparazione_ingrediente i
           ON (i.tenant_id = p.tenant_id AND i.preparazione_id = p.id)
         WHERE p.tenant_id=$1${where}
         GROUP BY p.id, p.lotto_interno, p.nome, p.data_prep, p.note, p.chi, p.creato,
                  p.modificato, p.modificato_da, p.allergeni, p.conservazione, p.abbattimento
         ORDER BY p.data_prep DESC, p.creato DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      /* isoLocale e non toISOString(): con toISOString() l'elenco mostrava il giorno prima
         di quello salvato (nota in _lib/prep.js). */
      schede = res2.rows.map(r => ({ ...r, data_prep: isoLocale(r.data_prep) }));
    } catch (e) {
      console.error("preparazioni GET:", e && e.message);
      return male(502, "database non raggiungibile");
    }

    res.statusCode = 200;
    if (req.method === "HEAD") return res.end();
    return res.end(JSON.stringify({ schede, totale, pagina, per_pagina: perPagina }));
  }

  /* ---- POST — crea nuova scheda ---- */
  let body;
  try { body = await leggiBody(req); } catch { return male(400, "body illeggibile"); }

  let data;
  try { data = JSON.parse(body); } catch { return male(400, "JSON non valido"); }

  if (!data || typeof data !== "object" || Array.isArray(data)) return male(400, "body non valido");
  const nome = (data.nome || "").trim();
  const data_prep = (data.data_prep || "").trim();
  const note = (data.note || null);
  const AMM_ALL = new Set(["glutine","crostacei","uova","pesce","arachidi","soia","latte",
    "frutta_guscio","sedano","senape","sesamo","so2","molluschi","lupini"]);
  const allergeni = Array.isArray(data.allergeni)
    ? data.allergeni.filter(x => typeof x === "string" && AMM_ALL.has(x))
    : null;
  const { conservazione, abbattimento } = normConservazione(data.conservazione, data.abbattimento);

  /* Tutta la validazione PRIMA della transazione (D-067): dentro la transazione si
     esce solo con COMMIT o con ROLLBACK, mai con un return a meta'. */
  if (!nome) return male(400, "campo 'nome' obbligatorio");
  if (!dataValida(data_prep))
    return male(400, "campo 'data_prep' obbligatorio (data valida YYYY-MM-DD)");
  const ri = normalizzaIngredienti(Array.isArray(data.ingredienti) ? data.ingredienti : []);
  if (ri.errore) return male(400, ri.errore);

  /* Genera lotto interno se non passato esplicitamente */
  let lotto_interno = (data.lotto_interno || "").trim();
  if (!lotto_interno) {
    lotto_interno = generaLotto(nome, data_prep);
  }

  /* Scheda e ingredienti in UNA transazione su client dedicato (DB.transazione): o c'e'
     la scheda con tutti i suoi ingredienti, o non c'e' niente. Prima BEGIN/COMMIT
     passavano da pool.query(), che e' una transazione solo finche' il pool ha max=1. */
  let esito;
  try {
    esito = await DB.transazione(p, async (cli) => {
      /* Fra il SELECT di lottoUnico e l'INSERT un'altra scheda puo' prendersi lo stesso
         lotto. Con l'indice unico il secondo INSERT torna 0 righe — DO NOTHING e non un
         errore, perche' un errore qui abortirebbe la transazione — e si riprova. */
      let idNuovo = null, lotto = lotto_interno, versione = null;
      for (let tentativo = 1; idNuovo == null; tentativo++) {
        const libero = await lottoUnico(cli, tenant, lotto);
        if (tentativo > 1 && libero === lotto) throw new Error("INSERT rifiutato ma il lotto " + lotto + " risulta libero");
        if (tentativo > 5) throw new DB.Rifiuto(409, "lotto interno conteso da altri salvataggi: riprova");
        lotto = libero;
        const insRes = await cli.query(
          `INSERT INTO preparazione (tenant_id, lotto_interno, nome, data_prep, note, chi, allergeni, conservazione,
                                     abbattimento, modificato, modificato_da)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, clock_timestamp(), $10)
           ON CONFLICT DO NOTHING
           RETURNING id, ${VERSIONE_SQL} AS versione`,
          [tenant, lotto, nome, data_prep, note || null, utente, allergeni, conservazione, abbattimento, utente]);
        if (insRes.rows.length) { idNuovo = insRes.rows[0].id; versione = insRes.rows[0].versione; }
      }
      await inserisciIngredienti(cli, tenant, idNuovo, ri.lista);
      /* Traccia nella STESSA transazione (D-074): se non si scrive, la scheda non nasce. */
      await AUD.scrivi(cli, tenant, acc.sess, { azione: "crea", entita: "preparazione",
        chiave: idNuovo, etichetta: nome,
        campi: { lotto_interno: { da: null, a: lotto }, data_prep: { da: null, a: data_prep },
          ingredienti: { da: null, a: ri.lista.length } } });
      return { id: Number(idNuovo), lotto_interno: lotto, versione };
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    console.error("preparazioni POST:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna scheda è stata creata");
  }

  res.statusCode = 201;
  return res.end(JSON.stringify(esito));
};

/* ------------------------------------------------------------------ helpers */

/* Genera il lotto interno dal nome e dalla data di preparazione.
 * Schema: "AAA-GG-MM, NOME MAIUSCOLO"
 * Esempio: nome="Brodo di pesce", data="2026-09-20" → "026-20-09, BRODO DI PESCE" */
function generaLotto(nome, data_prep) {
  const aaa = data_prep.slice(1, 4); // "2026" → "026"
  const gg  = data_prep.slice(8, 10);
  const mm  = data_prep.slice(5, 7);
  const nomeUp = nome.toUpperCase().replace(/[^A-Z0-9\s]/g, "").replace(/\s+/g, " ").trim();
  return `${aaa}-${gg}-${mm}, ${nomeUp}`;
}

/* Il lotto chiesto, se e' libero; altrimenti il primo libero fra base, base (2) ... base (99).
 * La base e' il lotto senza il progressivo (2)..(99) che mettiamo noi: un'anteprima vecchia
 * "(2)" gia' presa diventa "(3)", non "(2) (2)". Un "(2024)" scritto a mano non e' un
 * progressivo e resta com'e'. Stesso ordine di /api/lotto-check, che fa l'anteprima. */
async function lottoUnico(p, tenant, lotto) {
  const esiste = async (l) => {
    const r = await p.query(
      "SELECT 1 FROM preparazione WHERE tenant_id=$1 AND lotto_interno=$2 LIMIT 1",
      [tenant, l]
    );
    return r.rowCount > 0;
  };

  if (!(await esiste(lotto))) return lotto;

  const base = lotto.replace(/ \((?:[2-9]|[1-9]\d)\)$/, "");
  if (base !== lotto && !(await esiste(base))) return base;
  for (let i = 2; i <= 99; i++) {
    const candidato = `${base} (${i})`;
    if (!(await esiste(candidato))) return candidato;
  }
  /* Fallback estremo: aggiunge timestamp */
  return `${base} (${Date.now()})`;
}

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", c => { d += c; if (d.length > 65536) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}
