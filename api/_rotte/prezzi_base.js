/* MEDUZA · /api/prezzi_base — lettura e aggiornamento dei prezzi di riferimento utente.
 *
 * GET  → restituisce { prezzi: { "<prodotto>|<fornitore>": <numero>, … }, unita, note, massimi,
 *         unita_rif: [[descrizione, fornitore, unita], …] }  (eccezioni D-064)
 * POST → body JSON { prezzi?: {chiave: n|null}, note?: {chiave: testo|null},
 *         massimi?: {chiave: n|null}, unita?: {…} }
 *         Prezzi, note e massimi si scrivono SOLO se presenti (indipendenti). Valore null/0 =
 *         tolto; la riga sparisce quando non restano ne' prezzo ne' nota ne' massimo. Tutto in
 *         una transazione: o passa tutta la richiesta o niente (D-067).
 *         → { ok, aggiornati, scritto: { chiave: {prezzo, unita, nota, massimo} } }
 *         Il MASSIMO (D-083) e' il prezzo che un acquisto non deve superare: lo fissa chi ha
 *         il permesso dei benchmark, perche' come loro accende gli avvisi di tutti.
 * GET porta anche `zone_man: [[gruppo, descrizione, fornitore, zona], …]`, e POST con
 *         { zone: [...] } le scrive (D-090): vedi `salvaZone` in fondo al file.
 * GET porta anche `zone_voci: [[gruppo, zona], …]` e `zone_voci_ok` (i sottogruppi creati dal cliente, D-200), e
 *         POST con { zone_voci: [{ gruppo, zona, azione: "crea"|"rinomina"|"togli", nuovo? }] }: vedi `salvaZoneVoci`.
 * GET porta anche `unita_man: [[descrizione, fornitore, unita], …]`, e POST con
 *         { unita_man: [...] } le scrive (D-093): vedi `salvaUnitaMan` in fondo al file.
 * GET porta anche `peso_man: [[descrizione, fornitore, unita, kg | "fattura", a_unita?], …]` e `peso_man_ok`, e
 *         POST con { peso_man: [...] } le scrive (D-114): vedi `salvaPesoMan` in fondo al file.
 * GET porta anche `classi_man: [[descrizione, fornitore, categoria, sottocategoria, gruppo|null, macro|null], …]`
 *         e `classi_man_ok`, e POST con { classi_man: [...] } le scrive (D-144): vedi `salvaClassi`.
 * GET porta anche `fatt_escluse: [[id SdI, motivo|null], …]` e `fatt_escluse_ok`, e POST con
 *         { fatt_escluse: [{ sdi, esclusa, motivo? }] } le scrive (D-154): vedi `salvaEscluse`.
 * GET porta anche `riga_escluse: [[id SdI, descrizione, centesimi, motivo|null], …]` e `riga_escluse_ok`, e POST con
 *         { riga_escluse: [{ sdi, descrizione, cent, esclusa, motivo? }] } le scrive (D-175): vedi `salvaRigheEscluse`.
 * GET porta anche `emoji`, `eliminate`, `cestino` (e i loro `*_ok`) e POST con { emoji } / { voci_elim } / { cestino } le scrive (D-209):
 *         vedi `salvaEmoji`, `salvaEliminate`, `salvaCestino`.
 * GET porta anche `bench_scelti: [[chiave del confronto, descrizione, fornitore], …]` e `bench_scelti_ok`, e POST con
 *         { bench_scelti: [{ chiave, descrizione|null, fornitore|null }] } le scrive (D-180): vedi `salvaBenchScelti`.
 *
 * La tabella viene creata alla prima scrittura se non esiste: nessun DDL separato da
 * eseguire a mano, il deploy e' autosufficiente.
 *
 * Autenticazione: STESSO cookie HMAC di /api/dati — qualunque allentamento qui sarebbe
 * un buco perche' la chiave identifica un prodotto+fornitore del cliente.
 */
const A = require("../_lib/auth.js");
const P = require("../_lib/permessi.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");


/* Nessun DDL qui: prezzi_base e' definita in scripts/schema.sql (D-051 §2c:
 * il DB non si scrive dal web, la struttura resta al Pi). */

module.exports = async function prezzi_base(req, res) {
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
  const acc = await A.accesso(req, cfg, "contabili");
  if (!acc.sess) return male(acc.codice, acc.errore);

  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");

  const tenant = acc.sess.locale;

  /* ---- GET ---- */
  if (req.method === "GET" || req.method === "HEAD") {
    let rows;
    try {
      const r = await p.query(
        "SELECT chiave, prezzo, unita, note, massimo, chi, aggiornato FROM prezzi_base WHERE tenant_id=$1 ORDER BY chiave",
        [tenant]);
      rows = r.rows;
    } catch (e) {
      console.error("prezzi_base GET:", e && e.message);
      return male(502, "database non raggiungibile");
    }
    const prezzi = {};
    const unita  = {};
    const note   = {};
    const massimi = {};
    /* Chi ha toccato per ultimo questa chiave e quando (D-074): sta accanto al valore,
       cosi' il pannello lo mostra senza una seconda richiesta per riga. */
    const firma  = {};
    rows.forEach(r => {
      prezzi[r.chiave] = Number(r.prezzo);
      if (r.unita) unita[r.chiave] = r.unita;
      if (r.note) note[r.chiave]   = r.note;
      if (Number(r.massimo) > 0) massimi[r.chiave] = Number(r.massimo);
      if (r.chi || r.aggiornato) firma[r.chiave] = { chi: r.chi || null, quando: r.aggiornato || null };
    });
    /* Eccezioni dell'unita' di riferimento (D-064), righe [descrizione, fornitore, unita].
     * Viaggiano qui perche' il boot chiama gia' questa API: zero richieste in piu'.
     * Query a parte e tollerante: finche' il Pi non applica lo schema la tabella non
     * esiste, e un'aggiunta non deve spegnere i prezzi di riferimento. */
    let unita_rif = [];
    try {
      const r = await p.query(
        "SELECT descrizione, fornitore, unita FROM unita_riferimento WHERE tenant_id=$1",
        [tenant]);
      unita_rif = r.rows.map(x => [x.descrizione, x.fornitore, x.unita]);
    } catch (e) {
      console.error("prezzi_base GET unita_riferimento:", e && e.message);
    }
    /* Zone assegnate a mano (D-090), righe [gruppo, descrizione, fornitore, zona]. Stessa
     * tolleranza: prima che il Pi applichi lo schema la tabella non c'e'. */
    let zone_man = [];
    try {
      const r = await p.query(
        "SELECT gruppo, descrizione, fornitore, zona FROM zona_manuale WHERE tenant_id=$1",
        [tenant]);
      zone_man = r.rows.map(x => [x.gruppo, x.descrizione, x.fornitore, x.zona]);
    } catch (e) {
      console.error("prezzi_base GET zona_manuale:", e && e.message);
    }
    /* I sottogruppi creati dal cliente (D-200), righe [gruppo, zona]; `zone_voci_ok` false = la tabella non c'e'
     * ancora (schema non applicato dal Pi) e il tasto «Sottogruppi» resta spento. */
    let zone_voci = [], zone_voci_ok = true;
    try {
      const r = await p.query("SELECT gruppo, zona FROM zona_voce WHERE tenant_id=$1 ORDER BY quando, zona", [tenant]);
      zone_voci = r.rows.map(x => [x.gruppo, x.zona]);
    } catch (e) {
      zone_voci_ok = false;
      console.error("prezzi_base GET zona_voce:", e && e.message);
    }
    /* I nomi scelti dal cliente (D-207), righe [livello, padre, voce, nome]; `nomi_ok` false = la tabella non c'e' ancora
     * (schema non applicato dal Pi) e il tasto «Rinomina» resta spento. */
    let nomi = [], nomi_ok = true;
    try {
      const r = await p.query("SELECT livello, padre, voce, nome FROM nome_voce WHERE tenant_id=$1 ORDER BY livello, padre, voce", [tenant]);
      nomi = r.rows.map(x => [x.livello, x.padre, x.voce, x.nome]);
    } catch (e) {
      nomi_ok = false;
      console.error("prezzi_base GET nome_voce:", e && e.message);
    }
    /* Emoji scelte dal cliente (D-209), righe [livello, voce, emoji]; `emoji_ok` false = la tabella non c'e' ancora. */
    let emoji = [], emoji_ok = true;
    try {
      const r = await p.query("SELECT livello, voce, emoji FROM voce_emoji WHERE tenant_id=$1 ORDER BY livello, voce", [tenant]);
      emoji = r.rows.map(x => [x.livello, x.voce, x.emoji]);
    } catch (e) {
      emoji_ok = false;
      console.error("prezzi_base GET voce_emoji:", e && e.message);
    }
    /* Le voci create dal cliente (D-214), righe [livello, padre, voce, macro|null]; create_ok false = la tabella non c'e' ancora. */
    let create = [], create_ok = true;
    try {
      const r = await p.query("SELECT livello, padre, voce, macro, comporta FROM voce_creata WHERE tenant_id=$1 ORDER BY quando, voce", [tenant]);
      create = r.rows.map(x => [x.livello, x.padre, x.voce, x.macro || null, x.comporta || null]);
    } catch (e) {
      create_ok = false;
      console.error("prezzi_base GET voce_creata:", e && e.message);
    }
    /* Categorie, sottocategorie e gruppi eliminati (D-209), righe [livello, padre, voce, categoria, sottocategoria, gruppo|null, macro|null]:
     * la regola di rinvio verso la destinazione scelta. `eliminate_ok` false = la tabella non c'e' ancora. */
    let eliminate = [], eliminate_ok = true;
    try {
      const r = await p.query("SELECT livello, padre, voce, dest_cat, dest_sub, dest_grp, dest_macro FROM voce_eliminata WHERE tenant_id=$1 ORDER BY livello, padre, voce", [tenant]);
      eliminate = r.rows.map(x => [x.livello, x.padre, x.voce, x.dest_cat, x.dest_sub, x.dest_grp || null, x.dest_macro || null]);
    } catch (e) {
      eliminate_ok = false;
      console.error("prezzi_base GET voce_eliminata:", e && e.message);
    }
    /* Il cestino dei prodotti (D-209), righe [descrizione, fornitore, prodotto, categoria, quando ISO]. Dopo 30 giorni la voce resta (e'
     * l'esclusione stessa) ma non si ripristina piu': lo dice il client dalla data. */
    let cestino = [], cestino_ok = true;
    try {
      const r = await p.query("SELECT descrizione, fornitore, prodotto, categoria, quando FROM prodotto_cestinato WHERE tenant_id=$1 ORDER BY quando DESC", [tenant]);
      cestino = r.rows.map(x => [x.descrizione, x.fornitore, x.prodotto || null, x.categoria || null, new Date(x.quando).toISOString()]);
    } catch (e) {
      cestino_ok = false;
      console.error("prezzi_base GET prodotto_cestinato:", e && e.message);
    }
    /* Unita' di misura assegnate a mano (D-093), righe [descrizione, fornitore, unita].
     * Stessa tolleranza delle due query sopra. */
    let unita_man = [];
    try {
      const r = await p.query(
        "SELECT descrizione, fornitore, unita FROM unita_manuale WHERE tenant_id=$1",
        [tenant]);
      unita_man = r.rows.map(x => [x.descrizione, x.fornitore, x.unita]);
    } catch (e) {
      console.error("prezzi_base GET unita_manuale:", e && e.message);
    }
    /* Il peso di un cibo scelto a mano (D-114), righe [descrizione, fornitore, unita, kg | "fattura"].
     * Stessa tolleranza; `peso_man_ok` dice al client se la tabella c'e' (prima che il Pi applichi lo
     * schema non c'e', e i tasti della scelta restano spenti invece di fallire al clic). */
    let peso_man = [], peso_man_ok = true;
    try {
      const r = await p.query(
        "SELECT descrizione, fornitore, unita, kg, a_unita FROM peso_manuale WHERE tenant_id=$1",
        [tenant]);
      /* il quinto campo solo se si conta in un'altra unita' (D-136): in KG la riga resta com'era */
      peso_man = r.rows.map(x => [x.descrizione, x.fornitore, x.unita, x.kg == null ? "fattura" : Number(x.kg)]
        .concat(x.kg != null && x.a_unita ? [x.a_unita] : []));
    } catch (e) {
      peso_man_ok = false;
      console.error("prezzi_base GET peso_manuale:", e && e.message);
    }
    /* Lo scarto % di un prodotto, ricordato dal Food cost (09/11), righe [descrizione, fornitore, scarto]: dal piu' vecchio al piu' recente, cosi' se due
     * scritture diverse finiscono sulla stessa chiave normalizzata vale l'ultima. `scarti_ok` false = la tabella non c'e' ancora (schema non applicato). */
    let scarti = [], scarti_ok = true;
    try {
      const r = await p.query("SELECT descrizione, fornitore, scarto FROM scarto_prodotto WHERE tenant_id=$1 ORDER BY quando, descrizione", [tenant]);
      scarti = r.rows.map(x => [x.descrizione, x.fornitore, Number(x.scarto)]);
    } catch (e) {
      scarti_ok = false;
      console.error("prezzi_base GET scarto_prodotto:", e && e.message);
    }
    /* I sottoprodotti di un prodotto (D-232), righe [descrizione, fornitore, nome, resa %, valore, ordine]. Stessa tolleranza: `sottoprodotti_ok`
     * false = la tabella non c'e' ancora (schema non applicato dal Pi) e il blocco «Dividi in sottoprodotti» resta spento. */
    let sottoprodotti = [], sottoprodotti_ok = true;
    try {
      const r = await p.query("SELECT descrizione, fornitore, nome, resa, valore, ordine FROM sottoprodotto WHERE tenant_id=$1 ORDER BY descrizione, fornitore, ordine, nome", [tenant]);
      sottoprodotti = r.rows.map(x => [x.descrizione, x.fornitore, x.nome, Number(x.resa), Number(x.valore), Number(x.ordine)]);
    } catch (e) {
      sottoprodotti_ok = false;
      console.error("prezzi_base GET sottoprodotto:", e && e.message);
    }
    /* La classificazione scelta a mano (D-144), stessa tolleranza: `classi_man_ok` false = la tabella
     * non c'e' ancora (schema non applicato dal Pi) e lo «Sposta» della scheda resta spento. */
    let classi_man = [], classi_man_ok = true;
    try {
      const r = await p.query(
        "SELECT descrizione, fornitore, categoria, sottocategoria, gruppo, macro FROM classe_manuale WHERE tenant_id=$1",
        [tenant]);
      classi_man = r.rows.map(x => [x.descrizione, x.fornitore, x.categoria, x.sottocategoria, x.gruppo || null, x.macro || null]);
    } catch (e) {
      classi_man_ok = false;
      console.error("prezzi_base GET classe_manuale:", e && e.message);
    }
    /* Le fatture escluse dai prezzi (D-154), righe [id SdI, motivo|null]. Stessa tolleranza: `fatt_escluse_ok`
     * false = la tabella non c'e' ancora (schema non applicato dal Pi) e i tasti «Escludi» restano spenti. */
    let fatt_escluse = [], fatt_escluse_ok = true;
    try {
      const r = await p.query("SELECT id_sdi, motivo FROM fattura_esclusa WHERE tenant_id=$1", [tenant]);
      fatt_escluse = r.rows.map(x => [x.id_sdi, x.motivo || null]);
    } catch (e) {
      fatt_escluse_ok = false;
      console.error("prezzi_base GET fattura_esclusa:", e && e.message);
    }
    /* Le singole righe escluse (D-175), [id SdI, descrizione, centesimi, motivo|null]. Stessa tolleranza. */
    let riga_escluse = [], riga_escluse_ok = true;
    try {
      const r = await p.query("SELECT id_sdi, descrizione, totale_cent, motivo FROM riga_esclusa WHERE tenant_id=$1", [tenant]);
      riga_escluse = r.rows.map(x => [x.id_sdi, x.descrizione, Number(x.totale_cent), x.motivo || null]);
    } catch (e) {
      riga_escluse_ok = false;
      console.error("prezzi_base GET riga_esclusa:", e && e.message);
    }
    /* I benchmark scelti a mano (D-180), [chiave del confronto, descrizione, fornitore]. Stessa tolleranza: `bench_scelti_ok`
     * false = la tabella non c'e' ancora (schema non applicato dal Pi) e il tasto «Scegli benchmark» resta spento. */
    let bench_scelti = [], bench_scelti_ok = true;
    try {
      const r = await p.query("SELECT chiave, descrizione, fornitore FROM benchmark_scelto WHERE tenant_id=$1", [tenant]);
      bench_scelti = r.rows.map(x => [x.chiave, x.descrizione, x.fornitore]);
    } catch (e) {
      bench_scelti_ok = false;
      console.error("prezzi_base GET benchmark_scelto:", e && e.message);
    }
    /* I costi fuori fattura (D-242): entrano nel Conto economico di chiunque lo veda, quindi viaggiano col resto delle scelte condivise e la sincronia fra computer
     * li rilegge da sola. `costi_extra_ok` false = la tabella non c'e' ancora (schema non applicato dal Pi) e la pagina si apre in sola lettura. */
    let costi_extra = [], costi_extra_ok = true;
    try {
      const r = await p.query(
        `SELECT id, descrizione, importo, frequenza, to_char(inizio,'YYYY-MM-DD') AS inizio, to_char(fine,'YYYY-MM-DD') AS fine, giorno, tipo, sottocategoria, voce, natura, fornitore, nota,
                (SELECT array_agg(to_char(d,'YYYY-MM-DD') ORDER BY d) FROM unnest(date_rate) AS d) AS date
           FROM costo_extra WHERE tenant_id=$1 ORDER BY inizio DESC, id DESC`, [tenant]);
      costi_extra = r.rows.map(x => Object.assign({}, x, { id: Number(x.id), importo: Number(x.importo), giorno: x.giorno == null ? null : Number(x.giorno) }));
    } catch (e) {
      costi_extra_ok = false;
      console.error("prezzi_base GET costo_extra:", e && e.message);
    }
    /* I budget di spesa (D-263): righe {livello, voce, importo}. Stessa tolleranza: `budget_spesa_ok` false = la tabella non c'e' ancora (schema non applicato dal Pi). */
    let budget_spesa = [], budget_spesa_ok = true;
    try {
      const r = await p.query("SELECT livello, voce, importo FROM budget_spesa WHERE tenant_id=$1 ORDER BY livello, voce", [tenant]);
      budget_spesa = r.rows.map(x => ({ livello: x.livello, voce: x.voce, importo: Number(x.importo) }));
    } catch (e) {
      budget_spesa_ok = false;
      console.error("prezzi_base GET budget_spesa:", e && e.message);
    }
    res.statusCode = 200;
    if (req.method === "HEAD") return res.end();
    return res.end(JSON.stringify({ prezzi, unita, note, massimi, firma, unita_rif, zone_man, zone_voci, zone_voci_ok, nomi, nomi_ok, emoji, emoji_ok, create, create_ok, eliminate, eliminate_ok, cestino, cestino_ok, unita_man,
      peso_man, peso_man_ok, scarti, scarti_ok, classi_man, classi_man_ok, fatt_escluse, fatt_escluse_ok, riga_escluse, riga_escluse_ok,
      bench_scelti, bench_scelti_ok, sottoprodotti, sottoprodotti_ok, costi_extra, costi_extra_ok, budget_spesa, budget_spesa_ok }));
  }

  /* ---- POST ---- */
  let body;
  try {
    body = await leggiBody(req);
  } catch {
    return male(400, "body illeggibile");
  }

  let data;
  try { data = JSON.parse(body); } catch { return male(400, "JSON non valido"); }

  /* ---- POST: ACID (D-067) ----
   * Prima: una query per chiave FUORI da qualunque transazione (a meta' errore = meta'
   * scritto), e il salvataggio di un promemoria rispediva anche il prezzo che il browser
   * aveva in memoria, riscrivendo il benchmark cambiato da un altro dispositivo.
   * Ora: `prezzi` e `note` sono INDIPENDENTI (si scrive solo cio' che arriva), tutto sta
   * in UNA transazione su client dedicato, e la risposta riporta lo stato SCRITTO di ogni
   * chiave, cosi' il browser si allinea al database e non a cio' che sperava di scrivere. */
  if (!data || typeof data !== "object" || Array.isArray(data)) return male(400, "body non valido");
  /* ZONE (D-090): richiesta a parte, mai mescolata ai prezzi (il client le manda da sole). */
  if (data.zone != null) return salvaZone(data.zone, acc, tenant, p, male, res);
  /* SOTTOGRUPPI (D-200): idem, richiesta a parte. */
  if (data.zone_voci != null) return salvaZoneVoci(data.zone_voci, acc, tenant, p, male, res);
  /* NOMI DELLE VOCI (D-207): idem, richiesta a parte. */
  if (data.nomi != null) return salvaNomi(data.nomi, acc, tenant, p, male, res);
  /* EMOJI DELLE VOCI, VOCI ELIMINATE e CESTINO DEI PRODOTTI (D-209): idem, richieste a parte. */
  if (data.voci_nuove != null) return salvaNuove(data.voci_nuove, acc, tenant, p, male, res);
  if (data.emoji != null) return salvaEmoji(data.emoji, acc, tenant, p, male, res);
  if (data.voci_elim != null) return salvaEliminate(data.voci_elim, acc, tenant, p, male, res);
  if (data.cestino != null) return salvaCestino(data.cestino, acc, tenant, p, male, res);
  /* UNITA' A MANO (D-093): idem, richiesta a parte. */
  if (data.unita_man != null) return salvaUnitaMan(data.unita_man, acc, tenant, p, male, res);
  /* PESO DI UN CIBO (D-114): idem. */
  if (data.peso_man != null) return salvaPesoMan(data.peso_man, acc, tenant, p, male, res);
  /* SOTTOPRODOTTI DI UN PRODOTTO (D-232): idem. */
  if (data.sottoprodotti != null) return salvaSottoprodotti(data.sottoprodotti, acc, tenant, p, male, res);
  /* CLASSIFICAZIONE A MANO (D-144): idem. */
  if (data.classi_man != null) return salvaClassi(data.classi_man, acc, tenant, p, male, res);
  /* FATTURE ESCLUSE DAI PREZZI (D-154): idem. */
  if (data.fatt_escluse != null) return salvaEscluse(data.fatt_escluse, acc, tenant, p, male, res);
  /* SINGOLE RIGHE ESCLUSE DAI PREZZI (D-175): idem. */
  if (data.riga_escluse != null) return salvaRigheEscluse(data.riga_escluse, acc, tenant, p, male, res);
  /* BENCHMARK SCELTO A MANO (D-180): idem. */
  if (data.bench_scelti != null) return salvaBenchScelti(data.bench_scelti, acc, tenant, p, male, res);
  const oggetto = v => v && typeof v === "object" && !Array.isArray(v);
  if (data.prezzi != null && !oggetto(data.prezzi)) return male(400, "campo 'prezzi' non valido");
  if (data.note   != null && !oggetto(data.note))   return male(400, "campo 'note' non valido");
  if (data.unita  != null && !oggetto(data.unita))  return male(400, "campo 'unita' non valido");
  if (data.massimi != null && !oggetto(data.massimi)) return male(400, "campo 'massimi' non valido");
  const prezzi = data.prezzi || {}, noteIn = data.note || {}, unitaIn = data.unita || {};
  const massimiIn = data.massimi || {};

  /* Due diritti diversi sullo stesso endpoint (D-072): il benchmark cambia gli alert di
     tutti, il promemoria e' un appunto. Si controlla cio' che la richiesta CONTIENE, non
     cio' che dice di voler fare: il client salva gia' prezzi e note con richieste separate. */
  if ((Object.keys(prezzi).length || Object.keys(unitaIn).length || Object.keys(massimiIn).length)
      && !P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' modificare i benchmark");
  if (Object.keys(noteIn).length && !P.puo(acc.sess, "promemoria"))
    return male(403, "non autorizzato: il tuo livello non puo' scrivere promemoria");

  /* Validazione completa PRIMA del BEGIN: un valore storto rifiuta tutta la richiesta,
     non la scrive a meta'. */
  const chiavi = [...new Set([...Object.keys(prezzi), ...Object.keys(noteIn), ...Object.keys(massimiIn)])];
  if (!chiavi.length) return male(400, "niente da salvare: servono 'prezzi', 'note' o 'massimi'");
  if (chiavi.length > 2000) return male(400, "troppi valori in una sola richiesta");
  const op = [];
  for (const chiave of chiavi) {
    if (!chiave || chiave.length > 500) return male(400, "chiave non valida");
    const o = { chiave, prezzo: undefined, nota: undefined, massimo: undefined, unita: unitaIn[chiave] || null };
    /* null, 0 o vuoto = tolto; altrimenti un numero positivo (virgola ammessa) */
    const leggiPrezzo = v => {
      if (v === null || v === 0 || v === "" || v === "0") return null;
      const n = Number(typeof v === "string" ? v.replace(",", ".") : v);
      return isFinite(n) && n > 0 && n < 1e8 ? n : NaN;
    };
    if (Object.prototype.hasOwnProperty.call(prezzi, chiave)) {
      o.prezzo = leggiPrezzo(prezzi[chiave]);
      if (Number.isNaN(o.prezzo)) return male(400, `prezzo non valido per "${chiave}"`);
    }
    if (Object.prototype.hasOwnProperty.call(massimiIn, chiave)) {
      o.massimo = leggiPrezzo(massimiIn[chiave]);
      if (Number.isNaN(o.massimo)) return male(400, `prezzo massimo non valido per "${chiave}"`);
    }
    if (Object.prototype.hasOwnProperty.call(noteIn, chiave)) {
      const t = noteIn[chiave];
      if (t != null && typeof t !== "string") return male(400, `nota non valida per "${chiave}"`);
      if (t && t.length > 20000) return male(400, `nota troppo lunga per "${chiave}"`);
      o.nota = t || null;
    }
    if (o.unita != null && (typeof o.unita !== "string" || o.unita.length > 20))
      return male(400, `unità non valida per "${chiave}"`);
    op.push(o);
  }

  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = {};
      for (const o of op) {
        /* FOR UPDATE: fra lettura e scrittura nessun altro tocca la riga, e prezzo e nota
           non si pestano i piedi fra due richieste concorrenti sulla stessa chiave. */
        const cur = await cli.query(
          "SELECT prezzo, unita, note, massimo FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2 FOR UPDATE",
          [tenant, o.chiave]);
        const vecchio = cur.rows[0] || null;
        const prezzo = o.prezzo !== undefined ? o.prezzo : (vecchio && Number(vecchio.prezzo) > 0 ? Number(vecchio.prezzo) : null);
        const nota   = o.nota   !== undefined ? o.nota   : (vecchio ? vecchio.note : null);
        const massimo = o.massimo !== undefined ? o.massimo
          : (vecchio && Number(vecchio.massimo) > 0 ? Number(vecchio.massimo) : null);
        const unita  = (o.prezzo !== undefined || o.massimo !== undefined) && o.unita ? o.unita : (vecchio ? vecchio.unita : o.unita);
        /* Stato di prima per il delta dell'audit (D-074). `prezzo` e' numeric: arriva come
           stringa da pg, quindi si normalizza a numero da entrambi i lati o ogni salvataggio
           sembrerebbe un cambio di prezzo. */
        const pPrima = vecchio && Number(vecchio.prezzo) > 0 ? Number(vecchio.prezzo) : null;
        const mPrima = vecchio && Number(vecchio.massimo) > 0 ? Number(vecchio.massimo) : null;
        if (prezzo == null && !nota && massimo == null) {
          /* niente prezzo, niente nota, niente massimo: la riga non ha piu' ragione di esistere */
          await cli.query("DELETE FROM prezzi_base WHERE tenant_id=$1 AND chiave=$2", [tenant, o.chiave]);
          out[o.chiave] = { prezzo: null, unita: null, nota: null, massimo: null };
          if (vecchio)
            await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "prezzi_base",
              chiave: o.chiave, etichetta: o.chiave,
              campi: Object.assign({ prezzo: { da: pPrima, a: null }, nota: { da: vecchio.note || null, a: null } },
                mPrima != null ? { massimo: { da: mPrima, a: null } } : {}) });
        } else {
          const r = await cli.query(
            `INSERT INTO prezzi_base (tenant_id, chiave, prezzo, unita, note, massimo, aggiornato, chi)
               VALUES ($1, $2, $3, $4, $5, $6, now(), $7)
             ON CONFLICT (tenant_id, chiave) DO UPDATE
               SET prezzo=EXCLUDED.prezzo, unita=EXCLUDED.unita, note=EXCLUDED.note,
                   massimo=EXCLUDED.massimo, aggiornato=now(), chi=EXCLUDED.chi
             RETURNING prezzo, unita, note, massimo`,
            [tenant, o.chiave, prezzo || 0, unita || null, nota || null, massimo, acc.sess.utente]);
          const w = r.rows[0];
          out[o.chiave] = { prezzo: Number(w.prezzo) > 0 ? Number(w.prezzo) : null, unita: w.unita, nota: w.note,
            massimo: Number(w.massimo) > 0 ? Number(w.massimo) : null };
          const diff = AUD.delta(
            { prezzo: pPrima, unita: vecchio ? vecchio.unita : null, nota: vecchio ? vecchio.note : null, massimo: mPrima },
            { prezzo: out[o.chiave].prezzo, unita: w.unita, nota: w.note, massimo: out[o.chiave].massimo });
          if (diff)
            await AUD.scrivi(cli, tenant, acc.sess,
              { azione: vecchio ? "modifica" : "crea", entita: "prezzi_base",
                chiave: o.chiave, etichetta: o.chiave, campi: diff });
        }
      }
      return out;
    });
  } catch (e) {
    console.error("prezzi_base POST:", e && e.message);
    return male(502, "salvataggio non riuscito: nessun valore è stato scritto");
  }

  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, aggiornati: op.length, scritto }));
};

/* ---- POST zone: la zona di un prodotto che la fattura non dice (D-090) ----
 * body { zone: [{ gruppo, descrizione, fornitore, zona | null }] }. `null` = tolta: la riga
 * torna in «Categoria non riconosciuta». La zona deve essere una di quelle che il gruppo
 * dichiara in config/merceologia.json: una zona inventata qui sarebbe una voce che nessuna
 * regola conosce e che la vista non saprebbe dove mettere. Stesso permesso dei benchmark:
 * come loro, cambia cio' che vedono tutti. Tutto in una transazione, audit compreso.
 * → { ok, scritto: [[gruppo, descrizione, fornitore, zona | null], …] } */
let ZONE_CFG, ZONE_ALTRO_CFG, ZONA_FB_CFG;
function zoneDelGruppo(gruppo) {
  if (ZONE_CFG === undefined) {
    ZONE_CFG = null;
    try {
      const M = require("../../config/merceologia.json");
      ZONE_CFG = new Map(); ZONE_ALTRO_CFG = new Map();
      ZONA_FB_CFG = (M.gruppi && M.gruppi.zona_fallback) || null;
      for (const R of (M.gruppi && M.gruppi.regole) || []) {
        if (Array.isArray(R.zone)) ZONE_CFG.set(R.gruppo, new Set(R.zone.map(z => z.zona)));
        if (R.zona_altro) ZONE_ALTRO_CFG.set(R.gruppo, R.zona_altro);
      }
    } catch (e) { console.error("prezzi_base zone: config illeggibile:", e && e.message); }
  }
  return ZONE_CFG ? ZONE_CFG.get(gruppo) || null : undefined;
}
/* I sottogruppi creati dal cliente (D-200): Map gruppo → Set. Senza tabella (schema non applicato) e' vuota. */
async function vociDelTenant(p, tenant) {
  const m = new Map();
  try {
    const r = await p.query("SELECT gruppo, zona FROM zona_voce WHERE tenant_id=$1", [tenant]);
    for (const x of r.rows) { if (!m.has(x.gruppo)) m.set(x.gruppo, new Set()); m.get(x.gruppo).add(x.zona); }
  } catch (e) { console.error("prezzi_base zona_voce:", e && e.message); }
  return m;
}

async function salvaZone(zone, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' assegnare le zone");
  if (!Array.isArray(zone) || !zone.length) return male(400, "campo 'zone' non valido");
  if (zone.length > 500) return male(400, "troppe zone in una sola richiesta");
  const voci = await vociDelTenant(p, tenant);
  const op = [];
  for (const z of zone) {
    if (!z || typeof z !== "object") return male(400, "zona non valida");
    const testo = (v, max) => typeof v === "string" && v.trim() && v.length <= max;
    if (!testo(z.gruppo, 80) || !testo(z.descrizione, 500) || !testo(z.fornitore, 300))
      return male(400, "zona senza gruppo, descrizione o fornitore");
    const dalConfig = zoneDelGruppo(z.gruppo), dalCliente = voci.get(z.gruppo);
    if (dalConfig === undefined && !dalCliente) return male(503, "configurazione delle zone non disponibile");
    if (!dalConfig && !dalCliente) return male(400, `il gruppo "${z.gruppo}" non ha zone`);
    const ammesse = new Set([...(dalConfig || []), ...(dalCliente || [])]);
    if (z.zona != null && !ammesse.has(z.zona)) return male(400, `zona "${z.zona}" non prevista per ${z.gruppo}`);
    op.push({ gruppo: z.gruppo, descrizione: z.descrizione, fornitore: z.fornitore, zona: z.zona == null ? null : z.zona });
  }
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const o of op) {
        const k = [tenant, o.gruppo, o.descrizione, o.fornitore];
        const cur = await cli.query(
          "SELECT zona FROM zona_manuale WHERE tenant_id=$1 AND gruppo=$2 AND descrizione=$3 AND fornitore=$4 FOR UPDATE", k);
        const prima = cur.rows[0] ? cur.rows[0].zona : null;
        if (o.zona == null)
          await cli.query("DELETE FROM zona_manuale WHERE tenant_id=$1 AND gruppo=$2 AND descrizione=$3 AND fornitore=$4", k);
        else
          await cli.query(
            `INSERT INTO zona_manuale (tenant_id, gruppo, descrizione, fornitore, zona, chi, quando)
               VALUES ($1, $2, $3, $4, $5, $6, now())
             ON CONFLICT (tenant_id, gruppo, descrizione, fornitore) DO UPDATE
               SET zona=EXCLUDED.zona, chi=EXCLUDED.chi, quando=now()`, k.concat([o.zona, acc.sess.utente]));
        if (prima !== o.zona)
          await AUD.scrivi(cli, tenant, acc.sess, {
            azione: prima == null ? "crea" : (o.zona == null ? "cancella" : "modifica"), entita: "zona_manuale",
            chiave: o.gruppo + "|" + o.descrizione + "|" + o.fornitore,
            etichetta: o.gruppo + " · " + o.descrizione + " (" + o.fornitore + ")",
            campi: { zona: { da: prima, a: o.zona } } });
        out.push([o.gruppo, o.descrizione, o.fornitore, o.zona]);
      }
      return out;
    });
  } catch (e) {
    console.error("prezzi_base POST zone:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna zona è stata scritta");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST zone_voci: i sottogruppi che il cliente crea da Articoli (D-200) ----
 * body { zone_voci: [{ gruppo, zona, azione: "crea" | "rinomina" | "togli", nuovo? }] }.
 * Un sottogruppo e' una zona del gruppo che non sta in config/merceologia.json: l'albero e' lo stesso del
 * Polpo (gruppo › zona) e il prodotto ci entra a mano (POST `zone`). «rinomina» e «togli» portano con se'
 * le assegnazioni gia' fatte (`zona_manuale`), nella stessa transazione: un nome cambiato non lascia
 * prodotti appesi a una voce che non c'e' piu'. Non si puo' dare a una voce il nome di una zona del config
 * (ne' del fallback o di «Altro»): la vista non saprebbe quale delle due e'. Stesso permesso dei benchmark.
 * → { ok, scritto: [{ gruppo, zona, azione, nuovo }] } */
const nomeVoceValido = v => typeof v === "string" && v === v.trim() && v.length >= 1 && v.length <= 80
  && !/[\u0000-\u001f\u007f]/.test(v);
async function salvaZoneVoci(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' creare sottogruppi");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'zone_voci' non valido");
  if (lista.length > 50) return male(400, "troppe voci in una sola richiesta");
  const op = [];
  for (const v of lista) {
    if (!v || typeof v !== "object") return male(400, "voce non valida");
    if (typeof v.gruppo !== "string" || !v.gruppo.trim() || v.gruppo.length > 80) return male(400, "voce senza gruppo");
    if (!["crea", "rinomina", "togli"].includes(v.azione)) return male(400, "azione non prevista");
    if (!nomeVoceValido(v.zona)) return male(400, "nome del sottogruppo non valido (1-80 caratteri, senza spazi ai bordi)");
    if (v.azione === "rinomina" && !nomeVoceValido(v.nuovo)) return male(400, "nuovo nome non valido (1-80 caratteri, senza spazi ai bordi)");
    if (v.azione !== "togli") {
      const nome = v.azione === "crea" ? v.zona : v.nuovo;
      const dalConfig = zoneDelGruppo(v.gruppo);       // carica anche fallback e «Altro»
      if (dalConfig === undefined) return male(503, "configurazione delle zone non disponibile");
      if ((dalConfig && dalConfig.has(nome)) || nome === ZONA_FB_CFG || nome === ZONE_ALTRO_CFG.get(v.gruppo))
        return male(400, `«${nome}» e' gia' una voce del gruppo ${v.gruppo}`);
    }
    op.push({ gruppo: v.gruppo, zona: v.zona, azione: v.azione, nuovo: v.azione === "rinomina" ? v.nuovo : null });
  }
  const errore = (http, msg) => Object.assign(new Error(msg), { http });
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const o of op) {
        const k = [tenant, o.gruppo, o.zona];
        const ex = await cli.query("SELECT zona FROM zona_voce WHERE tenant_id=$1 AND gruppo=$2 AND zona=$3 FOR UPDATE", k);
        const chiave = o.gruppo + "|" + o.zona, etichetta = o.gruppo + " › " + o.zona;
        if (o.azione === "crea") {
          if (ex.rows.length) throw errore(409, `«${o.zona}» esiste gia' in ${o.gruppo}`);
          await cli.query("INSERT INTO zona_voce (tenant_id, gruppo, zona, chi, quando) VALUES ($1,$2,$3,$4, now())", k.concat([acc.sess.utente]));
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "crea", entita: "zona_voce", chiave, etichetta,
            campi: { zona: { da: null, a: o.zona } } });
        } else if (!ex.rows.length) {
          throw errore(404, `«${o.zona}» non esiste in ${o.gruppo}`);
        } else if (o.azione === "rinomina") {
          if (o.nuovo === o.zona) { out.push(o); continue; }
          const g2 = await cli.query("SELECT zona FROM zona_voce WHERE tenant_id=$1 AND gruppo=$2 AND zona=$3", [tenant, o.gruppo, o.nuovo]);
          if (g2.rows.length) throw errore(409, `«${o.nuovo}» esiste gia' in ${o.gruppo}`);
          await cli.query("INSERT INTO zona_voce (tenant_id, gruppo, zona, chi, quando) VALUES ($1,$2,$3,$4, now())", [tenant, o.gruppo, o.nuovo, acc.sess.utente]);
          await cli.query("UPDATE zona_manuale SET zona=$4, chi=$5, quando=now() WHERE tenant_id=$1 AND gruppo=$2 AND zona=$3",
            [tenant, o.gruppo, o.zona, o.nuovo, acc.sess.utente]);
          await cli.query("DELETE FROM zona_voce WHERE tenant_id=$1 AND gruppo=$2 AND zona=$3", k);
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "modifica", entita: "zona_voce", chiave, etichetta,
            campi: { zona: { da: o.zona, a: o.nuovo } } });
        } else {
          await cli.query("DELETE FROM zona_manuale WHERE tenant_id=$1 AND gruppo=$2 AND zona=$3", k);
          await cli.query("DELETE FROM zona_voce WHERE tenant_id=$1 AND gruppo=$2 AND zona=$3", k);
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "zona_voce", chiave, etichetta,
            campi: { zona: { da: o.zona, a: null } } });
        }
        out.push(o);
      }
      return out;
    });
  } catch (e) {
    if (e && e.http) return male(e.http, e.message);
    console.error("prezzi_base POST zone_voci:", e && e.message);
    return male(502, "salvataggio non riuscito: nessun sottogruppo è stato scritto");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST nomi: il nome mostrato di una macro, categoria, sottocategoria o gruppo (D-207) ----
 * body { nomi: [{ livello: "macro"|"categoria"|"sottocategoria"|"gruppo", padre?, voce, nome | null }] }. `voce` e' il nome di SISTEMA
 * (non si cambia mai: e' la chiave di benchmark, sottogruppi, centri, permessi), `nome` quello che si vede; null o uguale alla voce =
 * torna il nome di sistema. `padre` e' la categoria della sottocategoria, e basta. Due voci dello stesso livello (e stesso padre) non
 * possono avere lo stesso nome mostrato. Stesso permesso dei benchmark: cambia cio' che vedono tutti.
 * → { ok, scritto: [{ livello, padre, voce, nome | null }] } */
const LIV_NOMI = ["macro", "categoria", "sottocategoria", "gruppo"];
async function salvaNomi(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' rinominare le categorie");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'nomi' non valido");
  if (lista.length > 100) return male(400, "troppi nomi in una sola richiesta");
  const op = [], viste = new Set();
  for (const v of lista) {
    if (!v || typeof v !== "object") return male(400, "voce non valida");
    if (!LIV_NOMI.includes(v.livello)) return male(400, "livello: macro, categoria, sottocategoria o gruppo");
    if (typeof v.voce !== "string" || !v.voce.trim() || v.voce.length > 120) return male(400, "voce senza nome di sistema");
    if (/^non classificat/i.test(v.voce)) return male(400, "«Non classificato» non si rinomina");
    const padre = v.livello === "sottocategoria" ? v.padre : "";
    if (v.livello === "sottocategoria" && (typeof padre !== "string" || !padre.trim() || padre.length > 120))
      return male(400, "una sottocategoria si rinomina con la sua categoria");
    let nome = v.nome == null ? null : v.nome;
    if (nome !== null && !nomeVoceValido(nome)) return male(400, "nome non valido (1-80 caratteri, senza spazi ai bordi)");
    if (nome === v.voce) nome = null;
    const k = v.livello + "\u0000" + padre + "\u0000" + v.voce;
    if (viste.has(k)) return male(400, "voce ripetuta nella stessa richiesta");
    viste.add(k);
    op.push({ livello: v.livello, padre, voce: v.voce, nome });
  }
  const errore = (http, msg) => Object.assign(new Error(msg), { http });
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const o of op) {
        const k = [tenant, o.livello, o.padre, o.voce];
        const cur = await cli.query("SELECT nome FROM nome_voce WHERE tenant_id=$1 AND livello=$2 AND padre=$3 AND voce=$4 FOR UPDATE", k);
        const prima = cur.rows[0] ? cur.rows[0].nome : null;
        if (o.nome != null) {
          const dop = await cli.query("SELECT voce FROM nome_voce WHERE tenant_id=$1 AND livello=$2 AND padre=$3 AND nome=$4 AND voce<>$5",
            [tenant, o.livello, o.padre, o.nome, o.voce]);
          if (dop.rows.length) throw errore(409, `«${o.nome}» e' gia' il nome di un'altra voce`);
          await cli.query(
            `INSERT INTO nome_voce (tenant_id, livello, padre, voce, nome, chi, quando) VALUES ($1,$2,$3,$4,$5,$6, now())
             ON CONFLICT (tenant_id, livello, padre, voce) DO UPDATE SET nome=EXCLUDED.nome, chi=EXCLUDED.chi, quando=now()`,
            k.concat([o.nome, acc.sess.utente]));
        } else if (cur.rows.length) {
          await cli.query("DELETE FROM nome_voce WHERE tenant_id=$1 AND livello=$2 AND padre=$3 AND voce=$4", k);
        }
        if ((prima || null) !== (o.nome || null))
          await AUD.scrivi(cli, tenant, acc.sess, {
            azione: prima == null ? "crea" : (o.nome == null ? "cancella" : "modifica"), entita: "nome_voce",
            chiave: o.livello + "|" + o.padre + "|" + o.voce,
            etichetta: o.livello + " · " + (o.padre ? o.padre + " › " : "") + o.voce,
            campi: { nome: { da: prima, a: o.nome } } });
        out.push(o);
      }
      return out;
    });
  } catch (e) {
    if (e && e.http) return male(e.http, e.message);
    console.error("prezzi_base POST nomi:", e && e.message);
    return male(502, "salvataggio non riuscito: nessun nome è stato scritto");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST emoji: l'icona di una macro, categoria, sottocategoria o gruppo (D-209) ----
 * body { emoji: [{ livello, voce, emoji | null }] }. `voce` e' il nome di SISTEMA (la chiave); null = torna l'icona del config.
 * L'emoji e' un segno solo o poco piu' (fino a 16 unita' di testo): niente lettere, cifre o spazi, che sarebbero un nome travestito.
 * Stesso permesso dei nomi: cambia cio' che vedono tutti. → { ok, scritto: [{ livello, voce, emoji | null }] } */
const emojiValida = e => typeof e === "string" && e.length >= 1 && e.length <= 16 && !/[\s\u0000-\u001f]/.test(e) && !/[A-Za-z0-9]/.test(e);
async function salvaEmoji(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' cambiare le icone delle categorie");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'emoji' non valido");
  if (lista.length > 100) return male(400, "troppe icone in una sola richiesta");
  const op = [], viste = new Set();
  for (const v of lista) {
    if (!v || typeof v !== "object") return male(400, "voce non valida");
    if (!LIV_NOMI.includes(v.livello)) return male(400, "livello: macro, categoria, sottocategoria o gruppo");
    if (typeof v.voce !== "string" || !v.voce.trim() || v.voce.length > 120) return male(400, "voce senza nome di sistema");
    if (/^non classificat/i.test(v.voce)) return male(400, "«Non classificato» non ha un'icona da scegliere");
    const emoji = v.emoji == null ? null : v.emoji;
    if (emoji !== null && !emojiValida(emoji)) return male(400, "icona non valida: un'emoji, senza lettere o numeri");
    const k = v.livello + "\u0000" + v.voce;
    if (viste.has(k)) return male(400, "voce ripetuta nella stessa richiesta");
    viste.add(k);
    op.push({ livello: v.livello, voce: v.voce, emoji });
  }
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const o of op) {
        const k = [tenant, o.livello, "", o.voce];
        const cur = await cli.query("SELECT emoji FROM voce_emoji WHERE tenant_id=$1 AND livello=$2 AND padre=$3 AND voce=$4 FOR UPDATE", k);
        const prima = cur.rows[0] ? cur.rows[0].emoji : null;
        if (o.emoji != null)
          await cli.query(
            `INSERT INTO voce_emoji (tenant_id, livello, padre, voce, emoji, chi, quando) VALUES ($1,$2,$3,$4,$5,$6, now())
             ON CONFLICT (tenant_id, livello, padre, voce) DO UPDATE SET emoji=EXCLUDED.emoji, chi=EXCLUDED.chi, quando=now()`,
            k.concat([o.emoji, acc.sess.utente]));
        else if (cur.rows.length)
          await cli.query("DELETE FROM voce_emoji WHERE tenant_id=$1 AND livello=$2 AND padre=$3 AND voce=$4", k);
        if ((prima || null) !== (o.emoji || null))
          await AUD.scrivi(cli, tenant, acc.sess, {
            azione: prima == null ? "crea" : (o.emoji == null ? "cancella" : "modifica"), entita: "voce_emoji",
            chiave: o.livello + "|" + o.voce, etichetta: o.livello + " · " + o.voce,
            campi: { emoji: { da: prima, a: o.emoji } } });
        out.push(o);
      }
      return out;
    });
  } catch (e) {
    if (e && e.http) return male(e.http, e.message);
    console.error("prezzi_base POST emoji:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna icona è stata scritta");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST voci_elim: eliminare una categoria, sottocategoria o gruppo, o rimetterli (D-209) ----
 * body { voci_elim: [{ azione: "elimina" | "ripristina", livello: "categoria"|"sottocategoria"|"gruppo", padre?, voce,
 *                      dest?: { categoria, sottocategoria, gruppo?, macro? } }] }.
 * Non si cancella nessuna fattura: la voce eliminata diventa una REGOLA di rinvio. Ogni prodotto che la classificazione mette li'
 * (anche quelli delle fatture che arriveranno) va nella destinazione scelta da chi elimina. `padre` e' la categoria di una
 * sottocategoria e la sottocategoria di un gruppo. La destinazione non puo' essere la voce stessa ne' una categoria gia' eliminata
 * (sarebbe un giro a vuoto). Ripristinare toglie la regola: i prodotti tornano dove li metteva la classificazione. Stesso permesso
 * di spostare i prodotti. → { ok, scritto: [{ azione, livello, padre, voce, dest | null }] } */
const LIV_ELIM = ["categoria", "sottocategoria", "gruppo"];
const NC_DEST = "Non classificato";
/* la voce e' vuota? Nessuna riga di fattura la usa (categoria e sottocategoria stanno su `riga`; il gruppo no: si calcola, e qui si guarda
   solo cio' che e' stato scelto a mano), nessun prodotto spostato a mano ci sta, e nessun'altra voce eliminata rinvia a lei. */
async function voceVuota(cli, tenant, o) {
  const uno = async (sql, par) => (await cli.query(sql + " LIMIT 1", par)).rows.length > 0;
  /* D-259: le righe che a schermo NON sono piu' li' non contano. Un prodotto nel CESTINO (D-209) non e' in nessuna lista; uno SPOSTATO A MANO (classe_manuale) sta
     altrove: la sua riga di fattura conserva la vecchia categoria, ma il client lo vede gia' nella nuova. Senza questo, una voce a schermo vuota veniva
     rifiutata per righe che nessuno vede piu'. Se il prodotto e' stato spostato DENTRO la voce, lo trovano i controlli su classe_manuale qui sotto. */
  const NON_ALTROVE = " AND NOT EXISTS (SELECT 1 FROM fattura f JOIN prodotto_cestinato c ON c.tenant_id=f.tenant_id AND c.fornitore=f.fornitore AND c.descrizione=riga.descrizione"
    + " WHERE f.tenant_id=riga.tenant_id AND f.id_sdi=riga.id_sdi)"
    + " AND NOT EXISTS (SELECT 1 FROM fattura f JOIN classe_manuale m ON m.tenant_id=f.tenant_id AND m.fornitore=f.fornitore AND m.descrizione=riga.descrizione"
    + " WHERE f.tenant_id=riga.tenant_id AND f.id_sdi=riga.id_sdi)";
  if (o.livello === "categoria") {
    if (await uno("SELECT 1 FROM riga WHERE tenant_id=$1 AND categoria=$2" + NON_ALTROVE, [tenant, o.voce])) return false;
    if (await uno("SELECT 1 FROM classe_manuale WHERE tenant_id=$1 AND categoria=$2", [tenant, o.voce])) return false;
    return !(await uno("SELECT 1 FROM voce_eliminata WHERE tenant_id=$1 AND dest_cat=$2", [tenant, o.voce]));
  }
  if (o.livello === "sottocategoria") {
    if (await uno("SELECT 1 FROM riga WHERE tenant_id=$1 AND categoria=$2 AND sottocategoria=$3" + NON_ALTROVE, [tenant, o.padre, o.voce])) return false;
    if (await uno("SELECT 1 FROM classe_manuale WHERE tenant_id=$1 AND categoria=$2 AND sottocategoria=$3", [tenant, o.padre, o.voce])) return false;
    return !(await uno("SELECT 1 FROM voce_eliminata WHERE tenant_id=$1 AND dest_cat=$2 AND dest_sub=$3", [tenant, o.padre, o.voce]));
  }
  if (await uno("SELECT 1 FROM classe_manuale WHERE tenant_id=$1 AND sottocategoria=$2 AND gruppo=$3", [tenant, o.padre, o.voce])) return false;
  return !(await uno("SELECT 1 FROM voce_eliminata WHERE tenant_id=$1 AND dest_sub=$2 AND dest_grp=$3", [tenant, o.padre, o.voce]));
}
async function salvaEliminate(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' eliminare le categorie");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'voci_elim' non valido");
  if (lista.length > 50) return male(400, "troppe voci in una sola richiesta");
  const C0 = classiCfg();
  if (!C0) return male(503, "configurazione delle categorie non disponibile");
  const C = await classiConCreate(C0, p, tenant);
  const op = [], viste = new Set();
  for (const v of lista) {
    if (!v || typeof v !== "object") return male(400, "voce non valida");
    if (v.azione !== "elimina" && v.azione !== "ripristina") return male(400, "azione: elimina o ripristina");
    if (!LIV_ELIM.includes(v.livello)) return male(400, "livello: categoria, sottocategoria o gruppo");
    if (!nomeClasse(v.voce)) return male(400, "voce: testo di 1-120 caratteri, senza spazi ai bordi");
    if (/^non classificat/i.test(v.voce)) return male(400, "«Non classificato» non si elimina");
    const padre = v.livello === "categoria" ? "" : v.padre;
    if (v.livello !== "categoria" && !nomeClasse(padre)) return male(400, "serve il padre della voce (categoria o sottocategoria)");
    const k = v.livello + "\u0000" + padre + "\u0000" + v.voce;
    if (viste.has(k)) return male(400, "voce ripetuta nella stessa richiesta");
    viste.add(k);
    if (v.azione === "ripristina") { op.push({ azione: "ripristina", livello: v.livello, padre, voce: v.voce }); continue; }
    /* D-239 (Walter, 13/11: «nel Setup non e' possibile eliminare le categorie vuote»): una voce VUOTA non ha prodotti da spostare, quindi non chiede
       dove vanno. Il server controlla che sia vuota davvero (sotto). La regola di rinvio punta a «Non classificato»: se in futuro una fattura
       porta li' un prodotto, resta da classificare invece di sparire o di finire in una categoria scelta a caso. */
    if (v.vuota === true) {
      op.push({ azione: "elimina", livello: v.livello, padre, voce: v.voce, vuota: true,
        dest: { categoria: NC_DEST, sottocategoria: NC_DEST, gruppo: null, macro: null } });
      continue;
    }
    const d = v.dest;
    if (!d || typeof d !== "object" || !nomeClasse(d.categoria) || !nomeClasse(d.sottocategoria))
      return male(400, "scegli dove vanno i prodotti: categoria e sottocategoria");
    if (d.gruppo != null && !nomeClasse(d.gruppo)) return male(400, "gruppo di destinazione non valido");
    if (/^non classificat/i.test(d.categoria)) return male(400, "«Non classificato» non è una destinazione");
    const stessa = v.livello === "categoria" ? d.categoria === v.voce
      : v.livello === "sottocategoria" ? d.categoria === padre && d.sottocategoria === v.voce
        : d.sottocategoria === padre && d.gruppo === v.voce;
    if (stessa) return male(400, "la destinazione è la voce che stai eliminando");
    let macro = null;
    if (!C.mappa[d.categoria]) {
      if (!C.macro.has(d.macro)) return male(400, `categoria di destinazione «${d.categoria}»: serve la macro`);
      macro = d.macro;
    }
    op.push({ azione: "elimina", livello: v.livello, padre, voce: v.voce,
      dest: { categoria: d.categoria, sottocategoria: d.sottocategoria, gruppo: d.gruppo == null ? null : d.gruppo, macro } });
  }
  const errore = (http, msg) => Object.assign(new Error(msg), { http });
  const leggibile = o => !o ? "—" : o.dest_cat === NC_DEST && o.dest_sub === NC_DEST ? "voce vuota (nessun prodotto)"
    : o.dest_cat + " › " + o.dest_sub + (o.dest_grp ? " › " + o.dest_grp : "");
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const o of op) {
        const k = [tenant, o.livello, o.padre, o.voce];
        const cur = await cli.query(
          "SELECT dest_cat, dest_sub, dest_grp FROM voce_eliminata WHERE tenant_id=$1 AND livello=$2 AND padre=$3 AND voce=$4 FOR UPDATE", k);
        const prima = cur.rows[0] || null;
        if (o.azione === "ripristina") {
          if (prima) {
            await cli.query("DELETE FROM voce_eliminata WHERE tenant_id=$1 AND livello=$2 AND padre=$3 AND voce=$4", k);
            await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "voce_eliminata", chiave: o.livello + "|" + o.padre + "|" + o.voce,
              etichetta: o.livello + " · " + (o.padre ? o.padre + " › " : "") + o.voce, campi: { destinazione: { da: leggibile(prima), a: null } } });
          }
          out.push({ azione: "ripristina", livello: o.livello, padre: o.padre, voce: o.voce, dest: null });
          continue;
        }
        if (o.vuota) {
          if (!(await voceVuota(cli, tenant, o))) throw errore(409, "«" + o.voce + "» non è vuota: ha prodotti dentro, scegli dove vanno");
        } else {
          const dc = await cli.query("SELECT 1 FROM voce_eliminata WHERE tenant_id=$1 AND livello='categoria' AND voce=$2", [tenant, o.dest.categoria]);
          if (dc.rows.length) throw errore(409, `«${o.dest.categoria}» è una categoria eliminata: scegli un'altra destinazione`);
        }
        await cli.query(
          `INSERT INTO voce_eliminata (tenant_id, livello, padre, voce, dest_cat, dest_sub, dest_grp, dest_macro, chi, quando)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
           ON CONFLICT (tenant_id, livello, padre, voce) DO UPDATE
             SET dest_cat=EXCLUDED.dest_cat, dest_sub=EXCLUDED.dest_sub, dest_grp=EXCLUDED.dest_grp, dest_macro=EXCLUDED.dest_macro,
                 chi=EXCLUDED.chi, quando=now()`,
          k.concat([o.dest.categoria, o.dest.sottocategoria, o.dest.gruppo, o.dest.macro, acc.sess.utente]));
        const a = leggibile({ dest_cat: o.dest.categoria, dest_sub: o.dest.sottocategoria, dest_grp: o.dest.gruppo });
        if (leggibile(prima) !== a)
          await AUD.scrivi(cli, tenant, acc.sess, { azione: prima ? "modifica" : "crea", entita: "voce_eliminata",
            chiave: o.livello + "|" + o.padre + "|" + o.voce, etichetta: o.livello + " · " + (o.padre ? o.padre + " › " : "") + o.voce,
            campi: { destinazione: { da: prima ? leggibile(prima) : null, a } } });
        out.push(o);
      }
      return out;
    });
  } catch (e) {
    if (e && e.http) return male(e.http, e.message);
    console.error("prezzi_base POST voci_elim:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna voce è stata toccata");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST cestino: un prodotto nel cestino, o rimesso fuori (D-209) ----
 * body { cestino: [{ azione: "cestina" | "ripristina", descrizione, fornitore, prodotto?, categoria? }] }, per descrizione + fornitore
 * (la chiave di zone e unita'). Il prodotto cestinato esce da Articoli, prezzi, alert e totali, anche per le fatture che arriveranno con
 * la stessa descrizione. Si ripristina entro GIORNI_CESTINO giorni; dopo, la voce resta come esclusione definitiva (le righe delle fatture
 * non si cancellano: sono il documento fiscale e il Pi le riscrive ogni notte). Stesso permesso di spostare i prodotti.
 * → { ok, scritto: [[azione, descrizione, fornitore, prodotto|null, categoria|null, quando ISO|null]] } */
const GIORNI_CESTINO = 30;
async function salvaCestino(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' cestinare i prodotti");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'cestino' non valido");
  if (lista.length > 500) return male(400, "troppi prodotti in una sola richiesta");
  const op = [];
  for (const x of lista) {
    if (!x || typeof x !== "object") return male(400, "prodotto non valido");
    const testo = (v, max) => typeof v === "string" && v.trim() && v.length <= max;
    if (x.azione !== "cestina" && x.azione !== "ripristina") return male(400, "azione: cestina o ripristina");
    if (!testo(x.descrizione, 500) || !testo(x.fornitore, 300)) return male(400, "prodotto senza descrizione o fornitore");
    const opz = (v, max) => (typeof v === "string" && v.trim() && v.length <= max ? v : null);
    op.push({ azione: x.azione, descrizione: x.descrizione, fornitore: x.fornitore, prodotto: opz(x.prodotto, 500), categoria: opz(x.categoria, 120) });
  }
  const errore = (http, msg) => Object.assign(new Error(msg), { http });
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const o of op) {
        const k = [tenant, o.descrizione, o.fornitore];
        const cur = await cli.query(
          "SELECT quando, (quando > now() - ($4 || ' days')::interval) AS fresca FROM prodotto_cestinato WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3 FOR UPDATE",
          k.concat([String(GIORNI_CESTINO)]));
        const prima = cur.rows[0] || null;
        if (o.azione === "cestina") {
          if (!prima) {
            await cli.query(
              `INSERT INTO prodotto_cestinato (tenant_id, descrizione, fornitore, prodotto, categoria, chi, quando) VALUES ($1,$2,$3,$4,$5,$6, now())`,
              k.concat([o.prodotto, o.categoria, acc.sess.utente]));
            await AUD.scrivi(cli, tenant, acc.sess, { azione: "crea", entita: "prodotto_cestinato", chiave: o.descrizione + "|" + o.fornitore,
              etichetta: o.descrizione + " (" + o.fornitore + ")", campi: { cestino: { da: null, a: "nel cestino" } } });
          }
          out.push([o.azione, o.descrizione, o.fornitore, o.prodotto, o.categoria, new Date().toISOString()]);
          continue;
        }
        if (prima && !prima.fresca)
          throw errore(409, `«${o.descrizione}» è nel cestino da più di ${GIORNI_CESTINO} giorni: non si ripristina più`);
        if (prima) {
          await cli.query("DELETE FROM prodotto_cestinato WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3", k);
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "prodotto_cestinato", chiave: o.descrizione + "|" + o.fornitore,
            etichetta: o.descrizione + " (" + o.fornitore + ")", campi: { cestino: { da: "nel cestino", a: null } } });
        }
        out.push([o.azione, o.descrizione, o.fornitore, null, null, null]);
      }
      return out;
    });
  } catch (e) {
    if (e && e.http) return male(e.http, e.message);
    console.error("prezzi_base POST cestino:", e && e.message);
    return male(502, "salvataggio non riuscito: nessun prodotto è stato toccato");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST unita_man: l'unita' di misura di un prodotto che la fattura non dice (D-093) ----
 * body { unita_man: [{ descrizione, fornitore, unita | null }] }. `null` = tolta: le righe
 * tornano «senza unità». La tendina offre le unita' che le fatture usano gia' (KG, LT, PZ, NR,
 * CT e le altre che compaiono nei dati), cosi' la riga completata si confronta con le altre;
 * qui si pretende solo la forma di un'unita' scritta come la scrive il payload: maiuscole,
 * niente punti, niente «N/D». Un testo libero produrrebbe «Kg», «kg.» e «KILI» come tre unita'
 * che nessun prezzo confronta. Stesso permesso dei benchmark: cambia i prezzi che vedono tutti.
 * Tutto in una transazione, audit compreso.
 * → { ok, scritto: [[descrizione, fornitore, unita | null], …] } */
const unitaAmmessa = u => typeof u === "string" && /^[A-Z]{1,6}$/.test(u) && u !== "ND";
async function salvaUnitaMan(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' assegnare le unità di misura");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'unita_man' non valido");
  if (lista.length > 500) return male(400, "troppe unità in una sola richiesta");
  const op = [];
  for (const u of lista) {
    if (!u || typeof u !== "object") return male(400, "unità non valida");
    const testo = (v, max) => typeof v === "string" && v.trim() && v.length <= max;
    if (!testo(u.descrizione, 500) || !testo(u.fornitore, 300))
      return male(400, "unità senza descrizione o fornitore");
    if (u.unita != null && !unitaAmmessa(u.unita)) return male(400, `unità "${u.unita}" non prevista`);
    op.push({ descrizione: u.descrizione, fornitore: u.fornitore, unita: u.unita == null ? null : u.unita });
  }
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const o of op) {
        const k = [tenant, o.descrizione, o.fornitore];
        const cur = await cli.query(
          "SELECT unita FROM unita_manuale WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3 FOR UPDATE", k);
        const prima = cur.rows[0] ? cur.rows[0].unita : null;
        if (o.unita == null)
          await cli.query("DELETE FROM unita_manuale WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3", k);
        else
          await cli.query(
            `INSERT INTO unita_manuale (tenant_id, descrizione, fornitore, unita, chi, quando)
               VALUES ($1, $2, $3, $4, $5, now())
             ON CONFLICT (tenant_id, descrizione, fornitore) DO UPDATE
               SET unita=EXCLUDED.unita, chi=EXCLUDED.chi, quando=now()`, k.concat([o.unita, acc.sess.utente]));
        if (prima !== o.unita)
          await AUD.scrivi(cli, tenant, acc.sess, {
            azione: prima == null ? "crea" : (o.unita == null ? "cancella" : "modifica"), entita: "unita_manuale",
            chiave: o.descrizione + "|" + o.fornitore,
            etichetta: o.descrizione + " (" + o.fornitore + ")",
            campi: { unita: { da: prima, a: o.unita } } });
        out.push([o.descrizione, o.fornitore, o.unita]);
      }
      return out;
    });
  } catch (e) {
    console.error("prezzi_base POST unita_man:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna unità è stata scritta");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST peso_man: come si conta un cibo comprato a pezzi (D-114) ----
 * body { peso_man: [{ descrizione, fornitore, unita, kg, a? }] }, per descrizione + fornitore + unita' della
 * fattura. `kg` = un numero (kg per unita' della fattura, letti nella descrizione o scritti a mano, D-136),
 * "fattura" (contare come in fattura), null (togliere la scelta: torna l'automatico). Con `a` (D-136) si
 * conta in un'altra unita' («PZ», «LT»): `kg` e' allora quante `a` per unita' della fattura. Qui si
 * pretende un numero sensato, oltre 0 e al piu' 1.000 kg (o 100.000 pezzi) per unita', e un'unita' com'e'
 * scritta nel payload (maiuscole, niente «N/D»). D-182: anche una riga in KG o in LT si puo' contare in un'altra unita'; non nella stessa. Stesso
 * permesso dei benchmark: cambia i prezzi che vedono tutti. Tutto in una transazione, audit compreso.
 * → { ok, scritto: [[descrizione, fornitore, unita, kg | "fattura" | null, a?], …] } */
const unitaFattura = u => typeof u === "string" && u.length <= 12 && /^[A-Z0-9][A-Z0-9.\/]*$/.test(u)
  && u !== "ND" && u !== "N/D";
async function salvaPesoMan(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' cambiare l'unità di misura dei prodotti");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'peso_man' non valido");
  if (lista.length > 500) return male(400, "troppe scelte in una sola richiesta");
  const op = [];
  for (const x of lista) {
    if (!x || typeof x !== "object") return male(400, "scelta non valida");
    const testo = (v, max) => typeof v === "string" && v.trim() && v.length <= max;
    if (!testo(x.descrizione, 500) || !testo(x.fornitore, 300))
      return male(400, "scelta senza descrizione o fornitore");
    if (!unitaFattura(x.unita)) return male(400, `unità "${x.unita}" non prevista`);
    /* l'unita' in cui contare: assente o «KG» = KG (NULL nella tabella) */
    const a = x.a == null || x.a === "KG" ? null : x.a;
    /* «UNITÀ» (D-139) e' il pezzo singolo: l'accento c'e' */
    if (a !== null && !(typeof a === "string" && /^[A-ZÀ]{1,8}$/.test(a))) return male(400, `unità "${x.a}" non prevista`);
    let kg;                                   // undefined = togli, null = come in fattura, numero = kg
    if (x.kg === null) kg = undefined;
    else if (x.kg === "fattura") kg = null;
    else if (typeof x.kg === "number" && isFinite(x.kg) && x.kg > 0 && x.kg <= (a ? 100000 : 1000)) kg = Math.round(x.kg * 1e6) / 1e6;
    else return male(400, `peso non valido per "${x.descrizione}"`);
    /* D-182: anche una riga in KG o in LT si conta in un'altra unita'; ma contarla nella STESSA unita' (kg per KG) non ha senso */
    if (typeof kg === "number" && (x.unita === "KG" || x.unita === "LT") && (a || "KG") === x.unita) return male(400, `"${x.unita}" per "${x.unita}" non è una conversione`);
    op.push({ descrizione: x.descrizione, fornitore: x.fornitore, unita: x.unita, kg, a: typeof kg === "number" ? a : null });
  }
  /* nel registro si legge com'e' contato, non un numero nudo */
  const leggibile = (v, u, a) => v === undefined ? "automatico" : v === null ? "come in fattura (" + u + ")"
    : v + " " + (a || "kg") + " per " + u;
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const o of op) {
        const k = [tenant, o.descrizione, o.fornitore, o.unita];
        const cur = await cli.query(
          "SELECT kg, a_unita FROM peso_manuale WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3 AND unita=$4 FOR UPDATE", k);
        /* undefined = nessuna scelta, null = come in fattura, numero = kg: lo stesso codice di `kg` */
        const prima = !cur.rows[0] ? undefined : cur.rows[0].kg == null ? null : Number(cur.rows[0].kg);
        const primaA = prima == null ? null : cur.rows[0].a_unita || null;
        if (o.kg === undefined)
          await cli.query("DELETE FROM peso_manuale WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3 AND unita=$4", k);
        else
          await cli.query(
            `INSERT INTO peso_manuale (tenant_id, descrizione, fornitore, unita, kg, chi, quando, a_unita)
               VALUES ($1, $2, $3, $4, $5, $6, now(), $7)
             ON CONFLICT (tenant_id, descrizione, fornitore, unita) DO UPDATE
               SET kg=EXCLUDED.kg, chi=EXCLUDED.chi, quando=now(), a_unita=EXCLUDED.a_unita`, k.concat([o.kg, acc.sess.utente, o.a]));
        if (prima !== o.kg || primaA !== o.a)
          await AUD.scrivi(cli, tenant, acc.sess, {
            azione: prima === undefined ? "crea" : (o.kg === undefined ? "cancella" : "modifica"), entita: "peso_manuale",
            chiave: o.descrizione + "|" + o.fornitore + "|" + o.unita,
            etichetta: o.descrizione + " (" + o.fornitore + ") · " + o.unita,
            campi: { kg: { da: leggibile(prima, o.unita, primaA), a: leggibile(o.kg, o.unita, o.a) } } });
        out.push([o.descrizione, o.fornitore, o.unita, o.kg === undefined ? null : o.kg === null ? "fattura" : o.kg]
          .concat(o.a ? [o.a] : []));
      }
      return out;
    });
  } catch (e) {
    console.error("prezzi_base POST peso_man:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna scelta è stata scritta");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST sottoprodotti: un prodotto comprato intero, diviso in tagli (D-232) ----
 * body { sottoprodotti: [{ descrizione, fornitore, tagli: [{ nome, resa, valore? }] }] }, per descrizione + fornitore COME IN FATTURA.
 * `tagli` SOSTITUISCE l'elenco del prodotto (vuoto = tolta la divisione). Nomi liberi (1-60 caratteri, niente caratteri di controllo,
 * senza doppioni a meno di maiuscole), `resa` = percentuale del peso dell'intero (0 < resa <= 100, due decimali), `valore` = coefficiente del costo
 * (0,1-10; 1 = a peso). La somma delle rese non supera 100: il resto e' calo. Al massimo 12 tagli. Solo per prodotti che contengono «pistola» o «mezzena»:
 * la regola sta in `PRODOTTI_DIVISIBILI`. Stesso permesso dei benchmark: cambia i costi che vedono tutti. Tutto in una transazione, audit compreso.
 * → { ok, scritto: [[descrizione, fornitore, [[nome, resa, valore, ordine], …]], …] } */
const PRODOTTI_DIVISIBILI = /\b(PISTOLA|PISTOLE|MEZZENA|MEZZENE|MEZZANA|MEZZANE)\b/i;
async function salvaSottoprodotti(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' dividere i prodotti in sottoprodotti");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'sottoprodotti' non valido");
  if (lista.length > 20) return male(400, "troppe scelte in una sola richiesta");
  const ctrl = /[\u0000-\u001f\u007f]/;
  const op = [];
  for (const x of lista) {
    if (!x || typeof x !== "object") return male(400, "scelta non valida");
    const testo = (v, max) => typeof v === "string" && v.trim() && v.length <= max;
    if (!testo(x.descrizione, 500) || !testo(x.fornitore, 300)) return male(400, "scelta senza descrizione o fornitore");
    if (ctrl.test(x.descrizione) || ctrl.test(x.fornitore)) return male(400, "descrizione o fornitore con caratteri non ammessi");
    if (!PRODOTTI_DIVISIBILI.test(x.descrizione)) return male(400, "solo pistola e mezzena si dividono in sottoprodotti: \"" + x.descrizione + "\" no");
    if (!Array.isArray(x.tagli)) return male(400, "'tagli' deve essere un elenco");
    if (x.tagli.length > 12) return male(400, "al massimo 12 sottoprodotti per prodotto");
    const visti = new Set(), tagli = [];
    let somma = 0;
    for (let i = 0; i < x.tagli.length; i++) {
      const t = x.tagli[i], n = "sottoprodotto " + (i + 1) + ": ";
      if (!t || typeof t !== "object") return male(400, n + "non valido");
      const nome = typeof t.nome === "string" ? t.nome.replace(/\s+/g, " ").trim() : "";
      if (!nome) return male(400, n + "scrivi il nome");
      if (nome.length > 60) return male(400, n + "nome: massimo 60 caratteri");
      if (ctrl.test(nome)) return male(400, n + "nome: caratteri non ammessi");
      if (visti.has(nome.toLowerCase())) return male(400, n + "«" + nome + "» c'è già");
      visti.add(nome.toLowerCase());
      if (typeof t.resa !== "number" || !isFinite(t.resa) || t.resa <= 0 || t.resa > 100) return male(400, n + "«" + nome + "»: la resa è una percentuale sopra 0 e fino a 100");
      const resa = Math.round(t.resa * 100) / 100;
      let valore = 1;
      if (t.valore != null) {
        if (typeof t.valore !== "number" || !isFinite(t.valore) || t.valore < 0.1 || t.valore > 10) return male(400, n + "«" + nome + "»: il coefficiente di valore va da 0,1 a 10");
        valore = Math.round(t.valore * 100) / 100;
      }
      somma += resa;
      tagli.push({ nome, resa, valore, ordine: i });
    }
    if (somma > 100.0001) return male(400, "le rese sommano " + (Math.round(somma * 100) / 100) + "%: non possono superare 100% (il resto è calo)");
    op.push({ descrizione: x.descrizione, fornitore: x.fornitore, tagli });
  }
  const leggibile = tt => tt.length ? tt.map(t => t.nome + " " + t.resa + "%" + (t.valore !== 1 ? " (×" + t.valore + ")" : "")).join(", ") : "nessuno";
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const o of op) {
        const k = [tenant, o.descrizione, o.fornitore];
        const cur = await cli.query(
          "SELECT nome, resa, valore, ordine FROM sottoprodotto WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3 ORDER BY ordine, nome FOR UPDATE", k);
        const prima = cur.rows.map(x => ({ nome: x.nome, resa: Number(x.resa), valore: Number(x.valore), ordine: Number(x.ordine) }));
        const uguale = JSON.stringify(prima) === JSON.stringify(o.tagli);
        if (!uguale) {
          await cli.query("DELETE FROM sottoprodotto WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3", k);
          for (const t of o.tagli)
            await cli.query(
              `INSERT INTO sottoprodotto (tenant_id, descrizione, fornitore, nome, resa, valore, ordine, chi, quando) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())`,
              k.concat([t.nome, t.resa, t.valore, t.ordine, acc.sess.utente]));
          await AUD.scrivi(cli, tenant, acc.sess, {
            azione: !prima.length ? "crea" : (!o.tagli.length ? "cancella" : "modifica"), entita: "sottoprodotto",
            chiave: o.descrizione + "|" + o.fornitore, etichetta: o.descrizione + " (" + o.fornitore + ")",
            campi: { sottoprodotti: { da: leggibile(prima), a: leggibile(o.tagli) } } });
        }
        out.push([o.descrizione, o.fornitore, o.tagli.map(t => [t.nome, t.resa, t.valore, t.ordine])]);
      }
      return out;
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    if (e && e.code === "42P01") return male(503, "la tabella dei sottoprodotti non c'è ancora: va creata dal Pi con sync.js --schema");
    console.error("prezzi_base POST sottoprodotti:", e && e.message);
    return male(502, "salvataggio non riuscito: i sottoprodotti sono com'erano");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST classi_man: un prodotto spostato a mano in un'altra categoria (D-144) ----
 * body { classi_man: [{ descrizione, fornitore, categoria | null, sottocategoria, gruppo?, macro? }] }.
 * `categoria` null = tolta: il prodotto torna dove lo mette la classificazione automatica. Nomi liberi
 * (si possono creare categoria, sottocategoria e gruppo nuovi), ma puliti: testo di 1-120 caratteri,
 * niente a capo. Una categoria che il config non conosce vuole la sua `macro`, una di quelle del config:
 * senza, finirebbe in «FORNITURE GENERALI» in silenzio e uscirebbe dal food cost. «Non classificato» non
 * e' una destinazione: e' lavoro da fare. Stesso permesso di zone e unita': cambia cio' che vedono tutti.
 * Tutto in una transazione, audit compreso.
 * → { ok, scritto: [[descrizione, fornitore, categoria|null, sottocategoria|null, gruppo|null, macro|null], …] } */
let CLASSI_CFG;
function classiCfg() {
  if (CLASSI_CFG === undefined) {
    CLASSI_CFG = null;
    try {
      const M = require("../../config/merceologia.json");
      const mac = (M.macro && M.macro.ordine) || [];
      CLASSI_CFG = { mappa: (M.macro && M.macro.mappa) || {},
        macro: new Set(mac.filter(m => m !== ((M.macro && M.macro.non_classificato) || "NON CLASSIFICATO"))) };
    } catch (e) { console.error("prezzi_base classi: config illeggibile:", e && e.message); }
  }
  return CLASSI_CFG;
}
/* LE VOCI CREATE DAL CLIENTE (D-214). Il config conosce 7 macro e le sue categorie; il cliente ne crea altre da Setup. Per la validazione
   delle destinazioni (salvaClassi, salvaEliminate) le macro valide sono quelle del config PIU' le macro create; una categoria creata conta
   come nota (ha la sua macro). Senza la tabella (schema non ancora applicato) vale solo il config. */
async function classiConCreate(C0, p, tenant) {
  const macro = new Set(C0.macro), mappa = Object.assign({}, C0.mappa);
  try {
    const r = await p.query("SELECT livello, voce, macro FROM voce_creata WHERE tenant_id=$1 AND livello IN ('macro','categoria')", [tenant]);
    for (const x of r.rows) { if (x.livello === "macro") macro.add(x.voce); else if (x.macro) mappa[x.voce] = x.macro; }
  } catch (e) { /* tabella non ancora creata: solo il config */ }
  return { mappa, macro };
}

/* ---- POST voci_nuove: creare (o togliere) una macro, categoria, sottocategoria o gruppo (D-214) ----
 * body { voci_nuove: [{ azione: "crea" | "togli", livello: "macro"|"categoria"|"sottocategoria"|"gruppo", padre?, voce, macro? }] }.
 * crea: macro = solo il nome; categoria = nome + macro (una del config o creata); sottocategoria = nome + padre (la categoria);
 * gruppo = nome + padre (la sottocategoria). Il nome non puo' essere gia' di un'altra voce dello stesso livello (maiuscole e spazi non
 * contano) ne' di una del config. togli: solo per voci create da Setup e solo se non hanno niente sotto. Niente si cancella dalle fatture.
 * Stesso permesso dei nomi. → { ok, scritto: [{ azione, livello, padre, voce, macro|null }] } */
const FAMIGLIE = new Set(["FOOD", "BEVERAGE", "ATTREZZATURE E MATERIALI"]);
const LIV_NUOVE = ["macro", "categoria", "sottocategoria", "gruppo"];
const chiaveNome = s => String(s == null ? "" : s).toLowerCase().replace(/\s+/g, " ").trim();
async function salvaNuove(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' creare macro, categorie o gruppi");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'voci_nuove' non valido");
  if (lista.length > 50) return male(400, "troppe voci in una sola richiesta");
  const C0 = classiCfg();
  if (!C0) return male(503, "configurazione delle categorie non disponibile");
  const op = [], viste = new Set();
  for (const v of lista) {
    if (!v || typeof v !== "object") return male(400, "voce non valida");
    if (v.azione !== "crea" && v.azione !== "togli") return male(400, "azione: crea o togli");
    if (!LIV_NUOVE.includes(v.livello)) return male(400, "livello: macro, categoria, sottocategoria o gruppo");
    if (!nomeClasse(v.voce)) return male(400, "nome: testo di 1-120 caratteri, senza spazi ai bordi");
    if (/^non classificat/i.test(v.voce)) return male(400, "«Non classificato» non si crea");
    const padre = v.livello === "macro" || v.livello === "categoria" ? "" : v.padre;
    if (v.livello !== "macro" && v.livello !== "categoria" && !nomeClasse(padre))
      return male(400, v.livello === "sottocategoria" ? "una sottocategoria si crea dentro una categoria" : "un gruppo si crea dentro una sottocategoria");
    const k = v.livello + "\u0000" + padre + "\u0000" + v.voce;
    if (viste.has(k)) return male(400, "voce ripetuta nella stessa richiesta");
    viste.add(k);
    if (v.livello === "categoria" && v.azione === "crea" && !nomeClasse(v.macro)) return male(400, "una categoria nuova vuole la sua macro");
    /* una macro nuova si comporta come una del config (D-215): FOOD, BEVERAGE, ATTREZZATURE E MATERIALI, o nessuna = solo spesa */
    let comporta = null;
    if (v.livello === "macro" && v.azione === "crea" && v.comporta != null && v.comporta !== "") {
      if (!FAMIGLIE.has(v.comporta)) return male(400, "«si comporta come» può essere solo FOOD, BEVERAGE o ATTREZZATURE E MATERIALI (oppure niente: solo spesa)");
      comporta = v.comporta;
    }
    op.push({ azione: v.azione, livello: v.livello, padre, voce: v.voce, comporta, macro: v.livello === "categoria" ? v.macro : v.livello === "macro" ? v.voce : null });
  }
  const errore = (http, msg) => Object.assign(new Error(msg), { http });
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const o of op) {
        const k = [tenant, o.livello, o.padre, o.voce];
        const cur = await cli.query("SELECT macro FROM voce_creata WHERE tenant_id=$1 AND livello=$2 AND padre=$3 AND voce=$4 FOR UPDATE", k);
        const etichetta = o.livello + " · " + (o.padre ? o.padre + " › " : "") + o.voce;
        const chiave = o.livello + "|" + o.padre + "|" + o.voce;
        if (o.azione === "togli") {
          if (!cur.rows.length) throw errore(404, "«" + o.voce + "» non è stata creata da Setup: non si toglie");
          /* D-239: una voce creata e vuota si toglie anche se dentro ha altre voci create (vuote anch'esse): la richiesta le porta prima, dal
             fondo (gruppi, sottocategorie, categorie), quindi qui non deve restare niente sotto. Il controllo sui PRODOTTI resta. */
          if (o.livello === "macro") {
            const sotto = await cli.query("SELECT 1 FROM voce_creata WHERE tenant_id=$1 AND livello='categoria' AND macro=$2 LIMIT 1", [tenant, o.voce]);
            const usata = await cli.query("SELECT 1 FROM classe_manuale WHERE tenant_id=$1 AND macro=$2 LIMIT 1", [tenant, o.voce]);
            if (sotto.rows.length || usata.rows.length) throw errore(409, "«" + o.voce + "» ha ancora categorie dentro: toglile o spostale prima");
          }
          if (o.livello === "categoria") {
            const sotto = await cli.query("SELECT 1 FROM voce_creata WHERE tenant_id=$1 AND livello='sottocategoria' AND padre=$2 LIMIT 1", [tenant, o.voce]);
            const usata = await cli.query("SELECT 1 FROM classe_manuale WHERE tenant_id=$1 AND categoria=$2 LIMIT 1", [tenant, o.voce]);
            if (sotto.rows.length || usata.rows.length) throw errore(409, "«" + o.voce + "» ha ancora sottocategorie o prodotti dentro: spostali prima");
          }
          if (o.livello === "sottocategoria") {
            const sotto = await cli.query("SELECT 1 FROM voce_creata WHERE tenant_id=$1 AND livello='gruppo' AND padre=$2 LIMIT 1", [tenant, o.voce]);
            if (sotto.rows.length) throw errore(409, "«" + o.voce + "» ha ancora gruppi dentro: toglili prima");
          }
          await cli.query("DELETE FROM voce_creata WHERE tenant_id=$1 AND livello=$2 AND padre=$3 AND voce=$4", k);
          await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "voce_creata", chiave, etichetta, campi: { voce: { da: o.voce, a: null } } });
          out.push({ azione: "togli", livello: o.livello, padre: o.padre, voce: o.voce, macro: null });
          continue;
        }
        if (cur.rows.length) throw errore(409, "«" + o.voce + "» esiste già");
        const nome = chiaveNome(o.voce);
        if (o.livello === "macro" && [...C0.macro].some(m => chiaveNome(m) === nome)) throw errore(409, "«" + o.voce + "» è già una macro");
        if (o.livello === "categoria" && Object.keys(C0.mappa).some(c => chiaveNome(c) === nome)) throw errore(409, "«" + o.voce + "» è già una categoria");
        const doppia = await cli.query(
          "SELECT voce FROM voce_creata WHERE tenant_id=$1 AND livello=$2 AND padre=$3 AND lower(btrim(voce))=$4", [tenant, o.livello, o.padre, nome]);
        if (doppia.rows.length) throw errore(409, "«" + o.voce + "» esiste già");
        if (o.livello === "categoria") {
          const ok = C0.macro.has(o.macro) || (await cli.query("SELECT 1 FROM voce_creata WHERE tenant_id=$1 AND livello='macro' AND voce=$2", [tenant, o.macro])).rows.length > 0;
          if (!ok) throw errore(400, "la macro «" + o.macro + "» non esiste");
        }
        await cli.query("INSERT INTO voce_creata (tenant_id, livello, padre, voce, macro, comporta, chi, quando) VALUES ($1,$2,$3,$4,$5,$6,$7, now())",
          k.concat([o.macro, o.comporta, acc.sess.utente]));
        await AUD.scrivi(cli, tenant, acc.sess, { azione: "crea", entita: "voce_creata", chiave, etichetta, campi: { voce: { da: null, a: o.voce } } });
        out.push({ azione: "crea", livello: o.livello, padre: o.padre, voce: o.voce, macro: o.macro, comporta: o.comporta });
      }
      return out;
    });
  } catch (e) {
    if (e && e.http) return male(e.http, e.message);
    console.error("prezzi_base POST voci_nuove:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna voce è stata toccata");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

const nomeClasse = v => typeof v === "string" && v.trim() === v && v.length >= 1 && v.length <= 120 && !/[\r\n\t]/.test(v);
async function salvaClassi(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' spostare i prodotti");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'classi_man' non valido");
  if (lista.length > 500) return male(400, "troppi prodotti in una sola richiesta");
  const C0 = classiCfg();
  if (!C0) return male(503, "configurazione delle categorie non disponibile");
  const C = await classiConCreate(C0, p, tenant);
  const op = [];
  for (const x of lista) {
    if (!x || typeof x !== "object") return male(400, "spostamento non valido");
    const testo = (v, max) => typeof v === "string" && v.trim() && v.length <= max;
    if (!testo(x.descrizione, 500) || !testo(x.fornitore, 300))
      return male(400, "spostamento senza descrizione o fornitore");
    if (x.categoria == null) { op.push({ descrizione: x.descrizione, fornitore: x.fornitore, categoria: null }); continue; }
    if (!nomeClasse(x.categoria) || !nomeClasse(x.sottocategoria))
      return male(400, "categoria e sottocategoria: testo di 1-120 caratteri, senza spazi ai bordi");
    if (x.gruppo != null && !nomeClasse(x.gruppo)) return male(400, "gruppo: testo di 1-120 caratteri, senza spazi ai bordi");
    if (/^non classificat/i.test(x.categoria)) return male(400, "«Non classificato» non e' una destinazione");
    const nota = !!C.mappa[x.categoria];
    let macro = null;
    if (!nota) {
      if (!C.macro.has(x.macro)) return male(400, `categoria nuova «${x.categoria}»: serve la macro (FOOD, BEVERAGE...)`);
      macro = x.macro;
    }
    op.push({ descrizione: x.descrizione, fornitore: x.fornitore, categoria: x.categoria,
      sottocategoria: x.sottocategoria, gruppo: x.gruppo == null ? null : x.gruppo, macro });
  }
  const leggibile = o => !o ? "automatica" : o.categoria + " › " + o.sottocategoria + (o.gruppo ? " › " + o.gruppo : "")
    + (o.macro ? " (" + o.macro + ")" : "");
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const o of op) {
        const k = [tenant, o.descrizione, o.fornitore];
        const cur = await cli.query(
          "SELECT categoria, sottocategoria, gruppo, macro FROM classe_manuale WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3 FOR UPDATE", k);
        const prima = cur.rows[0] || null;
        if (o.categoria == null)
          await cli.query("DELETE FROM classe_manuale WHERE tenant_id=$1 AND descrizione=$2 AND fornitore=$3", k);
        else
          await cli.query(
            `INSERT INTO classe_manuale (tenant_id, descrizione, fornitore, categoria, sottocategoria, gruppo, macro, chi, quando)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
             ON CONFLICT (tenant_id, descrizione, fornitore) DO UPDATE
               SET categoria=EXCLUDED.categoria, sottocategoria=EXCLUDED.sottocategoria, gruppo=EXCLUDED.gruppo,
                   macro=EXCLUDED.macro, chi=EXCLUDED.chi, quando=now()`,
            k.concat([o.categoria, o.sottocategoria, o.gruppo, o.macro, acc.sess.utente]));
        const da = leggibile(prima), a = leggibile(o.categoria == null ? null : o);
        if (da !== a)
          await AUD.scrivi(cli, tenant, acc.sess, {
            azione: !prima ? "crea" : (o.categoria == null ? "cancella" : "modifica"), entita: "classe_manuale",
            chiave: o.descrizione + "|" + o.fornitore,
            etichetta: o.descrizione + " (" + o.fornitore + ")",
            campi: { classe: { da, a } } });
        out.push(o.categoria == null ? [o.descrizione, o.fornitore, null, null, null, null]
          : [o.descrizione, o.fornitore, o.categoria, o.sottocategoria, o.gruppo, o.macro]);
      }
      return out;
    });
  } catch (e) {
    console.error("prezzi_base POST classi_man:", e && e.message);
    return male(502, "salvataggio non riuscito: nessun prodotto è stato spostato");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST fatt_escluse: una fattura tolta (o rimessa) nel calcolo dei prezzi (D-154) ----
 * body { fatt_escluse: [{ sdi, esclusa: true|false, motivo? }] }. `esclusa` false = rimessa. La fattura deve
 * esistere (sui prezzi si decide su documenti veri, non su id inventati). Il motivo e' facoltativo, su una riga,
 * fino a 300 caratteri. Stesso permesso di zone, unita' e classi: cambia i prezzi che vedono tutti. Una
 * transazione, registro compreso; riscrivere lo stesso stato non sporca il registro.
 * → { ok, scritto: [[id SdI, esclusa, motivo|null], …] } */
const SDI_ESC = /^[A-Za-z0-9_.-]{1,64}$/;
async function salvaEscluse(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' escludere le fatture dai prezzi");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'fatt_escluse' non valido");
  if (lista.length > 200) return male(400, "troppe fatture in una sola richiesta");
  const op = new Map();
  for (const x of lista) {
    if (!x || typeof x !== "object") return male(400, "voce non valida");
    if (typeof x.sdi !== "string" || !SDI_ESC.test(x.sdi)) return male(400, "fattura non indicata o non valida");
    if (typeof x.esclusa !== "boolean") return male(400, "'esclusa' deve essere vero o falso");
    if (op.has(x.sdi)) return male(400, "la fattura " + x.sdi + " compare due volte");
    let motivo = null;
    if (x.esclusa && x.motivo != null) {
      if (typeof x.motivo !== "string" || x.motivo.length > 300 || /[\u0000-\u001f\u007f]/.test(x.motivo))
        return male(400, "motivo non valido (al massimo 300 caratteri, su una riga)");
      motivo = x.motivo.trim().replace(/\s+/g, " ") || null;
    }
    op.set(x.sdi, { esclusa: x.esclusa, motivo });
  }
  const ids = [...op.keys()];
  const dIT = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "";
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const t = await cli.query(
        `SELECT id_sdi, numero, to_char(data, 'YYYY-MM-DD') AS data, fornitore
           FROM fattura WHERE tenant_id = $1 AND id_sdi = ANY($2::text[])`, [tenant, ids]);
      const testata = new Map(t.rows.map(x => [x.id_sdi, x]));
      const mancano = ids.filter(s => !testata.has(s));
      if (mancano.length) throw new DB.Rifiuto(404, "fattura non trovata: " + mancano.slice(0, 5).join(", ")
        + (mancano.length > 5 ? " e altre " + (mancano.length - 5) : ""));
      const c = await cli.query(
        "SELECT id_sdi, motivo FROM fattura_esclusa WHERE tenant_id = $1 AND id_sdi = ANY($2::text[]) FOR UPDATE", [tenant, ids]);
      const prima = new Map(c.rows.map(x => [x.id_sdi, x]));
      const out = [];
      for (const [s, o] of op) {
        const v = prima.get(s) || null, f = testata.get(s);
        const etichetta = "Fattura " + (f.numero || s) + " del " + dIT(f.data) + " · " + (f.fornitore || "fornitore n/d");
        if (!o.esclusa) {
          if (v) {
            await cli.query("DELETE FROM fattura_esclusa WHERE tenant_id = $1 AND id_sdi = $2", [tenant, s]);
            await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "fattura_esclusa", chiave: s, etichetta,
              campi: { esclusa: { da: "sì", a: "no" } } });
          }
          out.push([s, false, null]);
          continue;
        }
        if (!v || (v.motivo || null) !== o.motivo) {
          await cli.query(
            `INSERT INTO fattura_esclusa (tenant_id, id_sdi, motivo, chi, quando) VALUES ($1, $2, $3, $4, now())
             ON CONFLICT (tenant_id, id_sdi) DO UPDATE SET motivo = EXCLUDED.motivo, chi = EXCLUDED.chi, quando = now()`,
            [tenant, s, o.motivo, acc.sess.utente]);
          const campi = AUD.delta(v ? { esclusa: "sì", motivo: v.motivo || null } : { esclusa: "no", motivo: null },
            { esclusa: "sì", motivo: o.motivo });
          if (campi) await AUD.scrivi(cli, tenant, acc.sess, { azione: v ? "modifica" : "crea", entita: "fattura_esclusa",
            chiave: s, etichetta, campi });
        }
        out.push([s, true, o.motivo]);
      }
      return out;
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    console.error("prezzi_base POST fatt_escluse:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna fattura è stata cambiata");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST riga_escluse: UNA riga di fattura tolta (o rimessa) nel calcolo dei prezzi (D-175) ----
 * body { riga_escluse: [{ sdi, descrizione, cent, esclusa: true|false, motivo? }] }. La riga si riconosce per
 * fattura, descrizione (maiuscola, spazi singoli) e totale in centesimi: non per posizione, che dipende da come il
 * Pi riscrive `riga`. Per escludere deve esistere in `riga`. Stesso permesso, limiti del motivo e transazione di
 * `salvaEscluse`; riscrivere lo stesso stato non sporca il registro.
 * → { ok, scritto: [[id SdI, descrizione normalizzata, cent, esclusa, motivo|null], …] } */
const normDesc = s => String(s == null ? "" : s).toUpperCase().replace(/\s+/g, " ").trim();
async function salvaRigheEscluse(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' escludere le righe dai prezzi");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'riga_escluse' non valido");
  if (lista.length > 200) return male(400, "troppe righe in una sola richiesta");
  const op = new Map();
  for (const x of lista) {
    if (!x || typeof x !== "object") return male(400, "voce non valida");
    if (typeof x.sdi !== "string" || !SDI_ESC.test(x.sdi)) return male(400, "fattura non indicata o non valida");
    if (typeof x.descrizione !== "string" || !x.descrizione.trim() || x.descrizione.length > 500) return male(400, "descrizione della riga non valida");
    if (!Number.isSafeInteger(x.cent) || x.cent <= 0) return male(400, "totale della riga non valido");
    if (typeof x.esclusa !== "boolean") return male(400, "'esclusa' deve essere vero o falso");
    const d = normDesc(x.descrizione), k = x.sdi + "\u0001" + d + "\u0001" + x.cent;
    if (op.has(k)) return male(400, "la stessa riga compare due volte");
    let motivo = null;
    if (x.esclusa && x.motivo != null) {
      if (typeof x.motivo !== "string" || x.motivo.length > 300 || /[\u0000-\u001f\u007f]/.test(x.motivo))
        return male(400, "motivo non valido (al massimo 300 caratteri, su una riga)");
      motivo = x.motivo.trim().replace(/\s+/g, " ") || null;
    }
    op.set(k, { sdi: x.sdi, desc: d, cent: x.cent, esclusa: x.esclusa, motivo });
  }
  const ids = [...new Set([...op.values()].map(o => o.sdi))];
  const dIT = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "";
  const eur = c => (c / 100).toFixed(2).replace(".", ",") + " €";
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const t = await cli.query(
        `SELECT id_sdi, numero, to_char(data, 'YYYY-MM-DD') AS data, fornitore
           FROM fattura WHERE tenant_id = $1 AND id_sdi = ANY($2::text[])`, [tenant, ids]);
      const testata = new Map(t.rows.map(x => [x.id_sdi, x]));
      const mancano = ids.filter(s => !testata.has(s));
      if (mancano.length) throw new DB.Rifiuto(404, "fattura non trovata: " + mancano.slice(0, 5).join(", "));
      /* la riga esiste davvero: confronto in JS, con la stessa normalizzazione del resto dell'app */
      const rg = await cli.query("SELECT id_sdi, descrizione, totale FROM riga WHERE tenant_id = $1 AND id_sdi = ANY($2::text[])", [tenant, ids]);
      const vere = new Set(rg.rows.map(x => x.id_sdi + "\u0001" + normDesc(x.descrizione) + "\u0001" + Math.round(Math.abs(Number(x.totale)) * 100)));
      for (const [k, o] of op) if (o.esclusa && !vere.has(k)) throw new DB.Rifiuto(404, "riga non trovata nella fattura " + o.sdi);
      const c = await cli.query(
        "SELECT id_sdi, descrizione, totale_cent, motivo FROM riga_esclusa WHERE tenant_id = $1 AND id_sdi = ANY($2::text[]) FOR UPDATE", [tenant, ids]);
      const prima = new Map(c.rows.map(x => [x.id_sdi + "\u0001" + x.descrizione + "\u0001" + Number(x.totale_cent), x]));
      const out = [];
      for (const [k, o] of op) {
        const v = prima.get(k) || null, f = testata.get(o.sdi);
        const chiave = o.sdi + "|" + o.desc.slice(0, 80) + "|" + o.cent;
        const etichetta = "Riga «" + o.desc.slice(0, 80) + "» (" + eur(o.cent) + ") · fattura " + (f.numero || o.sdi)
          + " del " + dIT(f.data) + " · " + (f.fornitore || "fornitore n/d");
        if (!o.esclusa) {
          if (v) {
            await cli.query("DELETE FROM riga_esclusa WHERE tenant_id = $1 AND id_sdi = $2 AND descrizione = $3 AND totale_cent = $4",
              [tenant, o.sdi, o.desc, o.cent]);
            await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "riga_esclusa", chiave, etichetta,
              campi: { esclusa: { da: "sì", a: "no" } } });
          }
          out.push([o.sdi, o.desc, o.cent, false, null]);
          continue;
        }
        if (!v || (v.motivo || null) !== o.motivo) {
          await cli.query(
            `INSERT INTO riga_esclusa (tenant_id, id_sdi, descrizione, totale_cent, motivo, chi, quando) VALUES ($1, $2, $3, $4, $5, $6, now())
             ON CONFLICT (tenant_id, id_sdi, descrizione, totale_cent) DO UPDATE SET motivo = EXCLUDED.motivo, chi = EXCLUDED.chi, quando = now()`,
            [tenant, o.sdi, o.desc, o.cent, o.motivo, acc.sess.utente]);
          const campi = AUD.delta(v ? { esclusa: "sì", motivo: v.motivo || null } : { esclusa: "no", motivo: null },
            { esclusa: "sì", motivo: o.motivo });
          if (campi) await AUD.scrivi(cli, tenant, acc.sess, { azione: v ? "modifica" : "crea", entita: "riga_esclusa", chiave, etichetta, campi });
        }
        out.push([o.sdi, o.desc, o.cent, true, o.motivo]);
      }
      return out;
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    console.error("prezzi_base POST riga_escluse:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna riga è stata cambiata");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
}

/* ---- POST bench_scelti: il prodotto che fa da benchmark di un confronto (D-180) ----
 * body { bench_scelti: [{ chiave, descrizione | null, fornitore | null }] }. `chiave` e' quella del confronto come la costruisce
 * l'app (tipo «G» gruppo o «A» stesso articolo, poi i pezzi, separati da «¦»); `descrizione` + `fornitore` sono il prodotto scelto,
 * come scritti in fattura. Tutti e due null = tolta: torna il benchmark automatico (il piu' basso). Un nome che nelle fatture non c'e'
 * (prodotto sparito dai 12 mesi) non rompe niente: il confronto torna al piu' basso e la vista lo dice. Stesso permesso dei benchmark: come loro,
 * cambia gli avvisi di tutti. Una transazione, registro compreso; riscrivere la stessa scelta non sporca il registro.
 * → { ok, scritto: [[chiave, descrizione | null, fornitore | null], …] } */
const CHIAVE_BENCH = /^[GA]¦[^\u0000-\u001f\u007f]{1,480}$/;
async function salvaBenchScelti(lista, acc, tenant, p, male, res) {
  if (!P.puo(acc.sess, "prezzi_base"))
    return male(403, "non autorizzato: il tuo livello non puo' scegliere il benchmark");
  if (!Array.isArray(lista) || !lista.length) return male(400, "campo 'bench_scelti' non valido");
  if (lista.length > 50) return male(400, "troppe scelte in una sola richiesta");
  const op = new Map();
  for (const x of lista) {
    if (!x || typeof x !== "object") return male(400, "scelta non valida");
    if (typeof x.chiave !== "string" || !CHIAVE_BENCH.test(x.chiave)) return male(400, "confronto non valido");
    if (op.has(x.chiave)) return male(400, "lo stesso confronto compare due volte");
    const togli = x.descrizione == null && x.fornitore == null;
    const testo = (v, max) => typeof v === "string" && v.trim() && v.length <= max;
    if (!togli && (!testo(x.descrizione, 500) || !testo(x.fornitore, 300)))
      return male(400, "scelta senza descrizione o fornitore");
    op.set(x.chiave, togli ? null : { descrizione: x.descrizione, fornitore: x.fornitore });
  }
  const leggibile = v => v ? v.descrizione + " (" + v.fornitore + ")" : "automatico";
  let scritto;
  try {
    scritto = await DB.transazione(p, async (cli) => {
      const out = [];
      for (const [chiave, v] of op) {
        const cur = await cli.query("SELECT descrizione, fornitore FROM benchmark_scelto WHERE tenant_id=$1 AND chiave=$2 FOR UPDATE", [tenant, chiave]);
        const prima = cur.rows[0] ? { descrizione: cur.rows[0].descrizione, fornitore: cur.rows[0].fornitore } : null;
        if (!v) await cli.query("DELETE FROM benchmark_scelto WHERE tenant_id=$1 AND chiave=$2", [tenant, chiave]);
        else
          await cli.query(
            `INSERT INTO benchmark_scelto (tenant_id, chiave, descrizione, fornitore, chi, quando) VALUES ($1, $2, $3, $4, $5, now())
             ON CONFLICT (tenant_id, chiave) DO UPDATE SET descrizione=EXCLUDED.descrizione, fornitore=EXCLUDED.fornitore, chi=EXCLUDED.chi, quando=now()`,
            [tenant, chiave, v.descrizione, v.fornitore, acc.sess.utente]);
        const da = leggibile(prima), a = leggibile(v);
        if (da !== a)
          await AUD.scrivi(cli, tenant, acc.sess, {
            azione: !prima ? "crea" : (!v ? "cancella" : "modifica"), entita: "benchmark_scelto",
            chiave: chiave.slice(0, 200), etichetta: chiave.split("¦").slice(1).filter(Boolean).join(" › ").slice(0, 200),
            campi: { benchmark: { da, a } } });
        out.push([chiave, v ? v.descrizione : null, v ? v.fornitore : null]);
      }
      return out;
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    console.error("prezzi_base POST bench_scelti:", e && e.message);
    return male(502, "salvataggio non riuscito: nessuna scelta è stata scritta");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, scritto }));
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
