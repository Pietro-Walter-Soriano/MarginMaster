/* MEDUZA · /api/preparazione — dettaglio, aggiornamento e cancellazione di una scheda.
 *
 * GET    ?id=<n>  → { scheda: { ...campi, ingredienti: [...] } }
 * PUT    ?id=<n>  body { nome?, data_prep?, lotto_interno?, note?, ingredienti?, versione? }
 *                 → { ok: true, versione }
 *                 `versione` = quella letta dal GET: se nel frattempo e' cambiata, 409.
 *                 Gli ingredienti vengono sostituiti integralmente se passati.
 *                 409 se il nuovo lotto_interno e' gia' di un'altra scheda.
 * DELETE ?id=<n>  → { ok: true }
 *                 Cancella anche gli ingredienti (CASCADE in DB).
 *
 * Autenticazione: STESSO cookie HMAC di /api/dati.
 */
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const { VERSIONE_SQL, ABBATTIMENTO_SQL, isoLocale, dataValida, normalizzaIngredienti, inserisciIngredienti,
  normConservazione } = require("../_lib/prep.js");

const TENANT_DEFAULT = process.env.MEDUZA_TENANT || "meduza";

module.exports = async function preparazione(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  const male = (codice, msg) => {
    res.statusCode = codice;
    return res.end(JSON.stringify({ errore: msg }));
  };

  const metodi = ["GET", "HEAD", "PUT", "DELETE"];
  if (!metodi.includes(req.method)) {
    res.setHeader("Allow", metodi.join(", "));
    return male(405, "metodo non consentito");
  }

  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  /* leggere e scrivere sono due permessi (D-072): la cucina puo' consultare le schede
     senza poterle cambiare, se il dirigente lo decide */
  const acc = await A.accesso(req, cfg, req.method === "PUT" || req.method === "DELETE" ? "tracciabilita_modifica" : "tracciabilita");
  if (!acc.sess) return male(acc.codice, acc.errore);

  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");

  const u = new URL(req.url, "http://x");
  const tenant = u.searchParams.get("tenant") || TENANT_DEFAULT;
  const id = Number(u.searchParams.get("id"));
  if (!id || !Number.isInteger(id) || id <= 0) return male(400, "parametro 'id' obbligatorio");

  /* ---- GET — dettaglio completo ---- */
  if (req.method === "GET" || req.method === "HEAD") {
    let scheda;
    try {
      const rScheda = await p.query(
        `SELECT id, lotto_interno, nome, data_prep, note, chi, creato, modificato, modificato_da, allergeni, conservazione,
                ${ABBATTIMENTO_SQL} AS abbattimento, ${VERSIONE_SQL} AS versione
         FROM preparazione
         WHERE tenant_id=$1 AND id=$2`,
        [tenant, id]
      );
      if (!rScheda.rowCount) return male(404, "scheda non trovata");
      scheda = rScheda.rows[0];

      const rIng = await p.query(
        `SELECT n, descrizione, qty, unita, id_sdi, n_riga, lotto_fornitore, note
         FROM preparazione_ingrediente
         WHERE tenant_id=$1 AND preparazione_id=$2
         ORDER BY n`,
        [tenant, id]
      );
      scheda.ingredienti = rIng.rows;
      /* Postgres restituisce data_prep come oggetto Date: lo normalizziamo a YYYY-MM-DD
         perché l'input type=date del form richiede esattamente quel formato. `isoLocale` e
         non toISOString(): vedi la nota in _lib/prep.js — toISOString() restituiva il
         giorno PRECEDENTE, e il salvataggio successivo lo scriveva davvero. */
      scheda.data_prep = isoLocale(scheda.data_prep);
    } catch (e) {
      console.error("preparazione GET:", e && e.message);
      return male(502, "database non raggiungibile");
    }

    res.statusCode = 200;
    if (req.method === "HEAD") return res.end();
    return res.end(JSON.stringify({ scheda }));
  }

  /* ---- DELETE ---- */
  if (req.method === "DELETE") {
    /* In transazione (D-074): la cancellazione e la sua traccia stanno insieme. Una scheda
       HACCP che sparisce senza lasciare scritto chi l'ha cancellata e' il caso peggiore. */
    try {
      await DB.transazione(p, async (cli) => {
        const r = await cli.query(
          "DELETE FROM preparazione WHERE tenant_id=$1 AND id=$2 RETURNING id, nome, lotto_interno",
          [tenant, id]);
        if (!r.rowCount) throw new DB.Rifiuto(404, "scheda non trovata");
        const v = r.rows[0];
        await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "preparazione",
          chiave: id, etichetta: v.nome,
          campi: { lotto_interno: { da: v.lotto_interno, a: null } } });
      });
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      console.error("preparazione DELETE:", e && e.message);
      return male(502, "cancellazione non riuscita: niente e' stato cancellato");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true }));
  }

  /* ---- PUT — aggiorna scheda ----
   * ACID (D-067). Prima: due `return 400` stavano DOPO il BEGIN e lasciavano la connessione
   * con una transazione aperta; il salvataggio successivo finiva dentro quella transazione,
   * mai confermata, e lo schermo diceva "salvato". Ora:
   *   1. si valida TUTTO prima di aprire la transazione (nessuna uscita a meta');
   *   2. la transazione gira su un client dedicato (DB.transazione), COMMIT solo alla fine;
   *   3. la riga si blocca con FOR UPDATE e si confronta la VERSIONE letta dal form: se un
   *      altro dispositivo ha salvato nel frattempo si risponde 409 invece di sovrascrivere
   *      in silenzio il suo lavoro (last-write-wins era l'altro modo di perdere dati). */
  let body;
  try { body = await leggiBody(req); } catch { return male(400, "body illeggibile"); }

  let data;
  try { data = JSON.parse(body); } catch { return male(400, "JSON non valido"); }
  if (!data || typeof data !== "object" || Array.isArray(data)) return male(400, "body non valido");

  const campi = [];
  const vals = [];
  if (data.nome !== undefined) {
    const nm = (data.nome || "").trim();
    if (!nm) return male(400, "il nome non può essere vuoto");
    vals.push(nm); campi.push(`nome=$${vals.length}`);
  }
  if (data.data_prep !== undefined) {
    if (!dataValida(data.data_prep)) return male(400, "data_prep deve essere una data YYYY-MM-DD");
    vals.push(data.data_prep); campi.push(`data_prep=$${vals.length}`);
  }
  let lottoNuovo = null, allergeniNuovi, consNuova, abbNuovo;
  if (data.lotto_interno !== undefined) {
    lottoNuovo = (data.lotto_interno || "").trim();
    if (!lottoNuovo) return male(400, "lotto_interno non può essere vuoto");
    vals.push(lottoNuovo); campi.push(`lotto_interno=$${vals.length}`);
  }
  if (data.note !== undefined) {
    vals.push(data.note || null); campi.push(`note=$${vals.length}`);
  }
  if (data.allergeni !== undefined) {
    const AMM = new Set(["glutine","crostacei","uova","pesce","arachidi","soia","latte",
      "frutta_guscio","sedano","senape","sesamo","so2","molluschi","lupini"]);
    const arr = Array.isArray(data.allergeni)
      ? data.allergeni.filter(x => typeof x === "string" && AMM.has(x))
      : null;
    allergeniNuovi = arr;
    vals.push(arr); campi.push(`allergeni=$${vals.length}`);
  }
  /* Conservazione e abbattimento viaggiano INSIEME: l'abbattimento dipende dalla modalita'
     (normConservazione). Un body con il solo abbattimento non si applica: senza la modalita'
     non si sa se e' ammesso. */
  if (data.conservazione !== undefined) {
    const nc = normConservazione(data.conservazione, data.abbattimento);
    consNuova = nc.conservazione; abbNuovo = nc.abbattimento;
    vals.push(consNuova); campi.push(`conservazione=$${vals.length}`);
    vals.push(abbNuovo); campi.push(`abbattimento=$${vals.length}`);
  }
  let ingredienti = null;
  if (data.ingredienti !== undefined) {
    const r = normalizzaIngredienti(data.ingredienti);
    if (r.errore) return male(400, r.errore);
    ingredienti = r.lista;
  }
  const versione = data.versione != null ? String(data.versione) : null;
  if (versione !== null && !/^\d{1,20}$/.test(versione)) return male(400, "versione non valida");

  let nuovaVersione;
  try {
    nuovaVersione = await DB.transazione(p, async (cli) => {
      /* Si rilegge SOTTO LOCK anche il valore di ogni campo, non solo lotto e versione:
         il delta "da -> a" dell'audit (D-074) deve essere quello vero al momento della
         scrittura, non quello che il browser credeva di avere davanti. */
      const cur = await cli.query(
        `SELECT lotto_interno, nome, data_prep, note, allergeni, conservazione,
                ${ABBATTIMENTO_SQL} AS abbattimento, ${VERSIONE_SQL} AS versione
           FROM preparazione WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenant, id]);
      if (!cur.rowCount) throw new DB.Rifiuto(404, "scheda non trovata");
      if (versione !== null && cur.rows[0].versione !== versione)
        throw new DB.Rifiuto(409, "la scheda è stata modificata da un altro dispositivo dopo che l'hai aperta: ricaricala prima di salvare", { conflitto: "versione" });

      /* Lotto cambiato a mano su quello di un'altra scheda: si rifiuta dicendo quale. Un lotto
         rimasto uguale non si controlla: le schede doppie nate prima dell'indice devono
         restare modificabili. L'indice unico resta l'ultima parola (23505 sotto). */
      if (lottoNuovo && lottoNuovo !== cur.rows[0].lotto_interno) {
        const occ = await cli.query(
          "SELECT 1 FROM preparazione WHERE tenant_id=$1 AND lotto_interno=$2 AND id<>$3 LIMIT 1",
          [tenant, lottoNuovo, id]);
        if (occ.rowCount) throw new DB.Rifiuto(409, `il lotto "${lottoNuovo}" è già usato da un'altra scheda`);
      }

      /* `modificato` si aggiorna SEMPRE, anche se cambiano solo gli ingredienti: e' la
         versione della scheda, e una modifica che non la muove e' invisibile al controllo
         di concorrenza. clock_timestamp() e non now(): due salvataggi nello stesso istante
         di transazione non devono produrre la stessa versione. */
      const v2 = vals.slice();
      v2.push(acc.sess.utente);
      const c2 = campi.concat(["modificato=clock_timestamp()", `modificato_da=$${v2.length}`]);
      v2.push(tenant, id);
      const up = await cli.query(
        `UPDATE preparazione SET ${c2.join(", ")}
          WHERE tenant_id=$${v2.length - 1} AND id=$${v2.length}
          RETURNING ${VERSIONE_SQL} AS versione`,
        v2);

      let ingPrima = null;
      if (ingredienti) {
        const vecchi = await cli.query(
          "SELECT count(*)::int n FROM preparazione_ingrediente WHERE tenant_id=$1 AND preparazione_id=$2",
          [tenant, id]);
        ingPrima = vecchi.rows[0].n;
        await cli.query(
          "DELETE FROM preparazione_ingrediente WHERE tenant_id=$1 AND preparazione_id=$2",
          [tenant, id]);
        await inserisciIngredienti(cli, tenant, id, ingredienti);
      }

      /* Delta dei soli campi cambiati. Gli ingredienti si riscrivono interi: il numero di
         righe prima/dopo e' l'unica sintesi onesta senza riversare l'elenco nell'audit. */
      const dopo = {};
      if (data.nome !== undefined) dopo.nome = (data.nome || "").trim();
      if (data.data_prep !== undefined) dopo.data_prep = data.data_prep;
      if (lottoNuovo) dopo.lotto_interno = lottoNuovo;
      if (data.note !== undefined) dopo.note = data.note || null;
      if (data.allergeni !== undefined) dopo.allergeni = allergeniNuovi;
      if (data.conservazione !== undefined) { dopo.conservazione = consNuova; dopo.abbattimento = abbNuovo; }
      /* `data_prep` e' una colonna `date`: si confronta come "aaaa-mm-gg" da entrambi i
         lati (isoLocale), altrimenti il fuso farebbe comparire una modifica che non c'e'. */
      const prima = Object.assign({}, cur.rows[0], { data_prep: isoLocale(cur.rows[0].data_prep) });
      const diff = AUD.delta(prima, dopo) || {};
      if (ingredienti && ingPrima !== ingredienti.length)
        diff.ingredienti = { da: ingPrima, a: ingredienti.length };
      /* Nessun campo cambiato: si scrive comunque "modifica senza cambiamenti"? No — una
         traccia per ogni clic di Salva riempirebbe il registro di righe vuote e nasconderebbe
         quelle vere. Si traccia solo cio' che ha davvero cambiato qualcosa. */
      if (Object.keys(diff).length)
        await AUD.scrivi(cli, tenant, acc.sess, { azione: "modifica", entita: "preparazione",
          chiave: id, etichetta: dopo.nome || cur.rows[0].nome, campi: diff });
      return up.rows[0].versione;
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) {
      res.statusCode = e.codice;
      return res.end(JSON.stringify(Object.assign({ errore: e.message }, e.extra || {})));
    }
    console.error("preparazione PUT:", e && e.message);
    if (e && e.code === "23505" && e.constraint === "preparazione_lotto_uq")
      return male(409, "il lotto interno è già usato da un'altra scheda");
    return male(502, "salvataggio non riuscito: nessuna modifica è stata scritta");
  }

  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, versione: nuovaVersione }));
};

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", c => { d += c; if (d.length > 65536) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}
