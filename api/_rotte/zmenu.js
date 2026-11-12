/* MEDUZA · /api/zmenu — i dati grezzi della cassa ZMenu, mandati dal plugin installato sul PC del locale (D-218).
 *
 *   GET                              → { ok, locale }                       prova della chiave
 *   GET ?vedi=riepilogo              → { tabelle: [ {tabella, righe, lotti, primo, ultimo, ultimo_arrivo} ] }
 *   GET ?vedi=struttura[&tabella=X]  → { tabelle: [ {tabella, colonne, righe_n, campione, agg} ] }   com'e' fatto il database di ZMenu
 *   GET ?vedi=dati&tabella=X[&lotto=Y][&chiavi=a,b,c][&limit=N]   → { righe: [ {lotto, chiave, dati, ricevuto} ] }    (N al massimo 2000)
 *   POST { tipo: "struttura", tabelle: [ {tabella, colonne, righe_n, campione} ] }
 *   POST { tipo: "dati", tabella, lotto, azzera?, righe: [ {chiave, dati} ] }   (al massimo 1000 righe) → { scritte, scartate }
 *   POST { tipo: "compatta", tabella, lotti: [ "2026-10-05", … ] }   rifa' col filtro di oggi cio' che e' gia' conservato → { prima, scritte, scartate }
 *   GET ?vedi=spazio                 → { database_mb, tetto_zmenu_mb, zmenu_dato_mb, per_tabella }
 *
 * NON SAPPIAMO ANCORA QUALI DATI ARRIVANO, quindi qui non si interpreta niente: ogni riga di una tabella di ZMenu si conserva com'e'
 * (jsonb), con la sua tabella e il suo `lotto` (il giorno, o «anagrafica»). Quando si e' visto cosa c'e', si decide come organizzarlo.
 * UNICA ECCEZIONE, per alleggerire il database (Neon Free = 512 MB): le tre tabelle grosse (transactions, trans_articles, articles) perdono le
 * colonne tecniche (elenco COLONNE) e i valori vuoti, e gli scontrini/righe ANNULLATI non si conservano (come faceva iammi). Il filtro e' qui e non
 * nel plugin: vale subito, anche da un plugin vecchio. Le altre tabelle restano grezze. Se ZMENU_MAX_MB e' impostata, sopra quella soglia
 * i dati nuovi si rifiutano con 507.
 * `azzera: true` sulla prima richiesta di un (tabella, lotto) cancella cio' che c'era: rimandare un giorno lo rifa' da zero, e una riga
 * tolta in cassa sparisce anche da qui. La stessa riga rimandata (stessa `chiave`) si aggiorna, non si raddoppia.
 *
 * NIENTE COOKIE, UNA CHIAVE PER LOCALE. Chi chiama e' un servizio sul PC del locale, non una persona: `Authorization: Bearer <chiave>`,
 * e la chiave sta nell'ambiente di Vercel come ZMENU_<LOCALE>_KEY (almeno 32 caratteri). Il LOCALE lo decide la chiave, mai il corpo.
 * Con la stessa chiave si puo' anche RILEGGERE cio' che e' arrivato (GET ?vedi=…), ma solo i dati di quel locale: chi ha la chiave li ha gia'.
 * Finche' il Pi non applica lo schema le tabelle non ci sono: 503, e il plugin riprova al giro dopo senza avanzare lo stato.
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");

const MAX_RIGHE = 1000;
const MAX_TABELLE = 2000;
const MAX_BYTE = 4 * 1024 * 1024;
const NOME = /^[A-Za-z0-9_.]{1,80}$/;
const LOTTO = /^[A-Za-z0-9_.-]{1,40}$/;

const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));

/* Il locale che questa chiave rappresenta, o null. Tutte le chiavi si confrontano sempre: fermarsi alla prima che combacia
   direbbe, dal tempo di risposta, quante ce ne sono prima. ZMENU_MEDUZA_KEY → «meduza». */
function localeDaChiave(env, k) {
  if (!k) return null;
  let trovato = null;
  for (const nome of Object.keys(env)) {
    const m = /^ZMENU_([A-Z0-9]+(?:_[A-Z0-9]+)*)_KEY$/.exec(nome);
    const v = env[nome];
    if (!m || !v || String(v).length < 32) continue;
    if (A.eqSicuro(k, v) && !trovato) trovato = m[1].toLowerCase();
  }
  return trovato;
}

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", x => { d += x; if (d.length > MAX_BYTE) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}

const testo = (v, max) => String(v == null ? "" : v).slice(0, max);
const eOggetto = v => !!v && typeof v === "object" && !Array.isArray(v);
/* jsonb non ammette il carattere NUL: se mai ne arrivasse uno, si toglie invece di rifiutare tutta la giornata */
const json = v => JSON.stringify(v).replace(/\\u0000/g, "");

/* ALLEGGERIRE (Walter, 04/11: «le righe tecniche ok togliamole, anche gli scontrini annullati, alleggeriamo il DB»). Il database di Neon
   Free e' 512 MB e le tre tabelle grosse di ZMenu hanno 113, 54 e 102 colonne, quasi tutte vuote o tecniche (stampante fiscale, integrazioni,
   contatori di stampa): metà del peso e' fatto di colonne che non servono a nessuna vista. Il filtro sta QUI e non nel plugin perche' vale
   subito per ogni invio, anche da un plugin vecchio, e si cambia con un deploy invece che con una visita al PC del locale.
   Solo le tabelle elencate: le altre restano GREZZE, come sono arrivate.
   Una colonna fuori da questo elenco non e' perduta per sempre: sta nel PC del locale e si puo' rimandare. Per questo l'elenco e' LARGO:
   aggiungere una colonna dopo costa un redeploy e il rinvio dei giorni, non un'idea nuova. */
const COLONNE = {
  /* lo scontrino: chi, quando, dove, quanto, per quanti, in che fascia e con che servizio */
  transactions: new Set(["id", "till_id", "shop_id", "operator_id", "table_operator_id", "trans_num", "split_num", "trans_date", "bookkeeping_date",
    "beginning_timestamp", "total_amount", "notprinted_amount", "tax_amount", "total_expenses", "pricelevel_id", "guests_num", "lines_number",
    "transaction_causal_id", "foxmenu_time_slot_id", "foxmenu_service_type_id", "foxmenu_booking_id", "foxmenu_cash_operator_id", "foxmenu_till_id",
    "foxmenu_tad_typeorder", "foxmenu_tad_channel", "fiscal_receipt", "fiscal_invoice", "fiscal_credit_note", "fiscal_bill"]),
  /* la riga: cosa, quanto, a che prezzo e con che sconto, chi l'ha battuta, quando l'ha ordinata e chiamata in sala */
  trans_articles: new Set(["transaction_id", "hash_code", "article_id", "qty_weight", "price", "vat_percent", "vat_id", "taxable_amount", "discount",
    "promotion_discount", "service_percent", "service", "reference_price", "pricelevel_unit_price", "price_overridden", "price_modification_causal_id",
    "input_timestamp", "operator_id", "till_id", "foxmenu_till_id", "menu_id", "menu_order_num", "causal_id", "causal_operator_id", "article_category",
    "foxmenu_cost_center_id", "foxmenu_time_slot_id", "foxmenu_order_time", "foxmenu_call_time", "foxmenu_course_order", "foxmenu_combo_id",
    "uom_id", "owner_hash_code", "addition_article_hash_code", "supplement_article_hash_code", "subsidized_amount"]),
  /* l'articolo: nome, gruppi, reparto, IVA, unita' */
  articles: new Set(["id", "code", "description", "short_description", "is_valid", "valid_from", "valid_to", "group_a_id", "group_b_id", "group_c_id",
    "group_d_id", "group_e_id", "group_f_id", "abc_group_id", "article_type", "vat1_id", "vat2_id", "vat3_id", "vat4_id", "production_center_id",
    "reference_price", "measure_unit", "measure_unit_id", "uom_group_id", "non_food", "is_addition", "is_container", "addition_article_id",
    "course_id", "is_supplement", "no_discount", "conservation_days", "traceable"]),
};
/* Scontrini e righe ANNULLATI: stesso filtro che iammi usava in produzione (`delete_operator_id IS NULL`), sullo scontrino e sulla riga. */
const ANNULLO = { transactions: "delete_operator_id", trans_articles: "delete_operator_id" };
/* Le righe e i tavoli di uno scontrino annullato arrivano lo stesso (la query del plugin non filtra): si tengono solo quelle di scontrini rimasti. */
const ORFANE = new Set(["trans_articles", "trans_tables"]);
const DATA = /^\d{4}-\d{2}-\d{2}$/;

/* Una riga di ZMenu -> la riga da conservare, o null se va scartata (annullata). Le tabelle fuori elenco passano intatte. */
function snella(tabella, dati) {
  const annullo = ANNULLO[tabella];
  if (annullo && dati[annullo] !== null && dati[annullo] !== undefined && dati[annullo] !== "") return null;
  const tieni = COLONNE[tabella];
  if (!tieni) return dati;
  const out = {};
  for (const k of Object.keys(dati)) {
    const v = dati[k];
    if (v === null || v === "" || !tieni.has(k)) continue;
    out[k] = v;
  }
  return out;
}

async function scriviDati(cli, tenant, c) {
  /* una chiave ripetuta nella stessa richiesta farebbe fallire l'INSERT («colpisce due volte la stessa riga»): vale l'ultima */
  const per = new Map();
  let scartate = 0;
  for (const r of c.righe) {
    const d = snella(c.tabella, r.dati);
    if (d === null) { scartate++; continue; }
    per.set(r.chiave, d);
  }
  if (ORFANE.has(c.tabella) && DATA.test(c.lotto)) {
    /* gli scontrini di quel giorno: se ci sono, restano solo le righe che appartengono a uno di loro. Se non sono ancora arrivati (o il
       giorno non ne ha) non si filtra: meglio una riga in piu' che una vendita persa. */
    const t = await cli.query("SELECT dati->>'id' AS id FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'transactions' AND lotto = $2", [tenant, c.lotto]);
    if (t.rows.length) {
      const buoni = new Set(t.rows.map(x => String(x.id)));
      for (const [k, d] of per) if (!buoni.has(String(d.transaction_id))) { per.delete(k); scartate++; }
    }
  }
  if (c.azzera)
    await cli.query("DELETE FROM zmenu_dato WHERE tenant_id = $1 AND tabella = $2 AND lotto = $3", [tenant, c.tabella, c.lotto]);
  if (!per.size) return { scritte: 0, scartate };
  await cli.query(
    `INSERT INTO zmenu_dato (tenant_id, tabella, lotto, chiave, dati, ricevuto)
     SELECT $1, $2, $3, t.k, t.d::jsonb, now() FROM unnest($4::text[], $5::text[]) AS t(k, d)
     ON CONFLICT (tenant_id, tabella, lotto, chiave) DO UPDATE SET dati = EXCLUDED.dati, ricevuto = now()`,
    [tenant, c.tabella, c.lotto, [...per.keys()], [...per.values()].map(json)]);
  return { scritte: per.size, scartate };
}

/* Rifa' con il filtro di oggi le righe GIA' conservate di un (tabella, lotto): serve una volta, per alleggerire cio' che e' arrivato prima. */
async function compatta(cli, tenant, tabella, lotto) {
  if (!COLONNE[tabella] && !ANNULLO[tabella] && !ORFANE.has(tabella)) return { prima: 0, scritte: 0, scartate: 0, saltata: true };
  const r = await cli.query("SELECT chiave, dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = $2 AND lotto = $3", [tenant, tabella, lotto]);
  const esito = await scriviDati(cli, tenant, { tabella, lotto, azzera: true, righe: r.rows.map(x => ({ chiave: x.chiave, dati: x.dati })) });
  return Object.assign({ prima: r.rows.length }, esito);
}

/* Il database e' troppo pieno per altri dati ZMenu? Solo se ZMENU_MAX_MB e' impostata: il tetto che impedisce alla cassa di riempire Neon
   (che serve anche fatture e ordini). Se non riesce a misurare non blocca: un controllo guasto non deve fermare la cassa. */
const maxMb = () => { const n = Number(process.env.ZMENU_MAX_MB); return Number.isFinite(n) && n > 0 ? n : 0; };
async function pieno(p) {
  const tetto = maxMb();
  if (!tetto) return false;
  try { return (await p.query("SELECT pg_database_size(current_database())::float8 AS b")).rows[0].b / 1048576 > tetto; }
  catch (e) { return false; }
}

async function scriviStruttura(cli, tenant, tabelle) {
  await cli.query(
    `INSERT INTO zmenu_struttura (tenant_id, tabella, colonne, righe_n, campione, agg)
     SELECT $1, t.nome, t.colonne::jsonb, t.righe_n, t.campione::jsonb, now()
       FROM unnest($2::text[], $3::text[], $4::bigint[], $5::text[]) AS t(nome, colonne, righe_n, campione)
     ON CONFLICT (tenant_id, tabella) DO UPDATE
       SET colonne = EXCLUDED.colonne, righe_n = EXCLUDED.righe_n, campione = EXCLUDED.campione, agg = now()`,
    [tenant, tabelle.map(t => t.tabella), tabelle.map(t => json(t.colonne)), tabelle.map(t => t.righe_n), tabelle.map(t => json(t.campione))]);
  return { scritte: tabelle.length };
}

/* Cio' che e' arrivato, per chi vuole vedere (e per decidere come organizzarlo). */
async function vedi(p, tenant, sp) {
  const cosa = sp.get("vedi");
  if (cosa === "riepilogo") {
    const r = await p.query(
      `SELECT tabella, count(*)::int AS righe, count(DISTINCT lotto)::int AS lotti, min(lotto) AS primo, max(lotto) AS ultimo, max(ricevuto) AS ultimo_arrivo
         FROM zmenu_dato WHERE tenant_id = $1 GROUP BY tabella ORDER BY tabella`, [tenant]);
    return { tabelle: r.rows };
  }
  if (cosa === "struttura") {
    const t = sp.get("tabella");
    if (t && !NOME.test(t)) throw new DB.Rifiuto(400, "nome tabella non valido");
    const r = await p.query(
      `SELECT tabella, colonne, righe_n::float8 AS righe_n, campione, agg FROM zmenu_struttura
        WHERE tenant_id = $1 AND ($2::text IS NULL OR tabella = $2) ORDER BY tabella`, [tenant, t || null]);
    return { tabelle: r.rows };
  }
  if (cosa === "dati") {
    const t = sp.get("tabella"), l = sp.get("lotto");
    if (!t || !NOME.test(t)) throw new DB.Rifiuto(400, "serve ?tabella=… (nome valido)");
    if (l && !LOTTO.test(l)) throw new DB.Rifiuto(400, "lotto non valido");
    const lim = Math.max(1, Math.min(2000, parseInt(sp.get("limit") || "20", 10) || 20));
    /* chiavi=1,2,3: solo quelle righe (al massimo 200). Serve per seguire uno scontrino fino all'anagrafica senza leggerla tutta. */
    const ch = sp.get("chiavi");
    const chiavi = ch ? ch.split(",").map(s => s.trim()).filter(s => s && s.length <= 200).slice(0, 200) : null;
    const r = await p.query(
      `SELECT lotto, chiave, dati, ricevuto FROM zmenu_dato
        WHERE tenant_id = $1 AND tabella = $2 AND ($3::text IS NULL OR lotto = $3) AND ($5::text[] IS NULL OR chiave = ANY($5::text[]))
        ORDER BY lotto DESC, chiave LIMIT $4`, [tenant, t, l || null, lim, chiavi && chiavi.length ? chiavi : null]);
    return { righe: r.rows };
  }
  if (cosa === "spazio") {
    const tot = await p.query("SELECT pg_database_size(current_database())::float8 AS b");
    const mio = await p.query(
      `SELECT tabella, count(*)::int AS righe, coalesce(sum(pg_column_size(dati)), 0)::float8 AS b
         FROM zmenu_dato WHERE tenant_id = $1 GROUP BY tabella ORDER BY 3 DESC LIMIT 12`, [tenant]);
    const fisico = await p.query("SELECT pg_total_relation_size('zmenu_dato')::float8 AS b, pg_total_relation_size('zmenu_struttura')::float8 AS s");
    const mb = x => Math.round(x / 1048576 * 10) / 10;
    return { database_mb: mb(tot.rows[0].b), tetto_zmenu_mb: maxMb() || null, zmenu_dato_mb: mb(fisico.rows[0].b), zmenu_struttura_mb: mb(fisico.rows[0].s),
      per_tabella: mio.rows.map(r => ({ tabella: r.tabella, righe: r.righe, dati_mb: mb(r.b) })) };
  }
  throw new DB.Rifiuto(400, "vedi= puo' essere riepilogo, struttura, dati o spazio");
}

module.exports = async function zmenu(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  if (req.method !== "GET" && req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return male(405, "metodo non consentito"); }

  const h = String(req.headers.authorization || "");
  const tenant = localeDaChiave(process.env, /^Bearer\s+\S+$/i.test(h) ? h.replace(/^Bearer\s+/i, "") : "");
  if (!tenant) {
    /* come il login: un tentativo sbagliato costa tempo, cosi' indovinare la chiave non e' un lavoro da ciclo veloce */
    await new Promise(r => setTimeout(r, 300 + Math.floor(Math.random() * 200)));
    return male(401, "chiave non valida");
  }

  if (req.method === "GET") {
    const sp = new URL(req.url || "/", "http://x").searchParams;
    if (!sp.get("vedi")) { res.statusCode = 200; return res.end(JSON.stringify({ ok: true, locale: tenant })); }
    const p = DB.pool();
    if (!p) return male(503, "database non configurato: manca DATABASE_URL");
    let out;
    try { out = await vedi(p, tenant, sp); }
    catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      if (manca(e)) return male(503, "i dati ZMenu non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
      console.error("zmenu GET:", e && e.message); return male(502, "database non raggiungibile");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify(Object.assign({ ok: true, locale: tenant }, out)));
  }

  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return male(415, "serve Content-Type: application/json");
  let c;
  try { c = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido o troppo grande"); }
  if (!eOggetto(c)) return male(400, "body non valido");

  let lavoro;                                     // cosa scrivere, deciso PRIMA di aprire la transazione: un lotto sbagliato non scrive niente
  if (c.tipo === "struttura") {
    if (!Array.isArray(c.tabelle) || !c.tabelle.length || c.tabelle.length > MAX_TABELLE) return male(400, "tabelle: serve un elenco da 1 a " + MAX_TABELLE);
    const tabelle = [];
    for (const t of c.tabelle) {
      if (!eOggetto(t) || !NOME.test(String(t.tabella || ""))) return male(400, "tabella senza nome valido: " + testo(t && t.tabella, 40));
      const n = Number(t.righe_n);
      tabelle.push({ tabella: t.tabella, colonne: Array.isArray(t.colonne) ? t.colonne : [],
        righe_n: Number.isFinite(n) && n >= 0 ? Math.floor(n) : null, campione: Array.isArray(t.campione) ? t.campione : [] });
    }
    lavoro = cli => scriviStruttura(cli, tenant, tabelle);
  } else if (c.tipo === "dati") {
    if (!NOME.test(String(c.tabella || ""))) return male(400, "tabella non valida");
    if (!LOTTO.test(String(c.lotto || ""))) return male(400, "lotto non valido");
    if (!Array.isArray(c.righe) || c.righe.length > MAX_RIGHE) return male(400, "righe: serve un elenco da 0 a " + MAX_RIGHE);
    for (const r of c.righe)
      if (!eOggetto(r) || !String(r.chiave || "") || String(r.chiave).length > 200 || !eOggetto(r.dati)) return male(400, "ogni riga vuole una chiave (testo) e i suoi dati (oggetto)");
    const righe = c.righe.map(r => ({ chiave: String(r.chiave), dati: r.dati }));
    lavoro = cli => scriviDati(cli, tenant, { tabella: c.tabella, lotto: c.lotto, azzera: c.azzera === true, righe });
  } else if (c.tipo === "compatta") {
    /* rifa' con il filtro di oggi cio' che e' gia' conservato: { tipo: "compatta", tabella, lotti: ["2026-10-05", …] } (al massimo 40 lotti) */
    if (!NOME.test(String(c.tabella || ""))) return male(400, "tabella non valida");
    if (!Array.isArray(c.lotti) || !c.lotti.length || c.lotti.length > 40 || !c.lotti.every(l => LOTTO.test(String(l)))) return male(400, "lotti: serve un elenco da 1 a 40 giorni validi");
    lavoro = async cli => {
      const tot = { prima: 0, scritte: 0, scartate: 0 };
      for (const l of c.lotti) {
        const e = await compatta(cli, tenant, c.tabella, String(l));
        if (e.saltata) return Object.assign(tot, { saltata: true });     // tabella che non si alleggerisce: non si tocca nessun lotto
        tot.prima += e.prima; tot.scritte += e.scritte; tot.scartate += e.scartate;
      }
      return tot;
    };
  } else return male(400, "tipo puo' essere struttura, dati o compatta");

  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  /* il tetto vale solo per i dati nuovi: compattare libera spazio e deve poter girare anche a database pieno */
  if (c.tipo === "dati" && await pieno(p)) return male(507, "spazio esaurito: il database ha superato il tetto ZMENU_MAX_MB, i dati ZMenu non vengono accettati");
  let esito;
  try { esito = await DB.transazione(p, lavoro); }
  catch (e) {
    if (manca(e)) return male(503, "i dati ZMenu non sono ancora disponibili: manca lo schema sul database (lo applica il Pi)");
    if (e && e.code === "23503") return male(400, "locale sconosciuto: " + tenant);
    console.error("zmenu POST:", e && e.message);
    return male(502, "salvataggio non riuscito: non e' stato scritto nulla");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify(Object.assign({ ok: true, locale: tenant }, esito)));
};

module.exports.snella = snella;
module.exports.COLONNE = COLONNE;

module.exports.localeDaChiave = localeDaChiave;
