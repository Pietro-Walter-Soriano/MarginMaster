/* MEDUZA · /api/abbattimento — cio' che si scrive sulla Scheda di controllo prodotti abbattuti e
 * stoccati (D-105, D-106).
 *
 * GET    ?dal=YYYY-MM-DD&al=YYYY-MM-DD
 *        → { prep: { "<id preparazione>": { campi, modificato, modificato_da } },
 *            righe: [ { id, campi, modificato, modificato_da } ] }
 *        `prep`: i preparati del periodo (data di preparazione) con qualcosa di scritto;
 *        `righe`: le righe aggiunte a mano, nel periodo della loro data di abbattimento (o, se
 *        non l'hanno ancora, del giorno in cui sono nate).
 * POST   body { prep?: <id preparazione>, riga?: <id riga aggiunta>, campo, valore }
 *        → { ok, riga, campo, valore, modificato }
 *        UNA cella: il foglio salva appena si esce dalla cella. Con `prep` la riga del preparato
 *        nasce alla prima cella scritta; senza `prep` ne' `riga` nasce una riga aggiunta.
 * DELETE ?riga=<id>  → { ok }   solo le righe aggiunte: quella di un preparato segue la scheda.
 *
 * Permessi (D-072): leggere = "tracciabilita", scrivere = "tracciabilita_modifica", come le schede.
 * Ogni scrittura lascia la sua riga di audit nella stessa transazione (D-074). Il tenant e' quello
 * del deploy, mai la query.
 */
"use strict";
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");
const { dataValida } = require("../_lib/prep.js");

/* Le colonne del foglio (ABB_COL in src/views_tracciabilita.js) e cosa ammettono. Lista chiusa:
   una chiave che non e' qui non entra nel database. "" e' sempre ammesso (svuotata a mano). */
const ORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const CAMPI = {
  tipo:  { t: "testo", max: 200 },
  ident: { t: "righe", max: 2000 },
  pezzi: { t: "testo", max: 100 },
  scad:  { t: "data" }, abb: { t: "data" },
  ini:   { t: "ora" },
  fine:  { t: "dataora" },
  surg:  { t: "data" }, scad2: { t: "data" },
};
function valoreValido(campo, v) {
  const c = CAMPI[campo];
  if (!c) return "campo sconosciuto";
  if (typeof v !== "string") return "il valore deve essere un testo";
  if (v === "") return null;
  if (c.t === "data") return dataValida(v) ? null : "data non valida (AAAA-MM-GG)";
  if (c.t === "ora") return ORA.test(v) ? null : "ora non valida (HH:MM)";
  if (c.t === "dataora") return v.length === 16 && v[10] === "T" && dataValida(v.slice(0, 10)) && ORA.test(v.slice(11))
    ? null : "data e ora non valide (AAAA-MM-GGTHH:MM)";
  if (v.length > c.max) return "testo troppo lungo (massimo " + c.max + " caratteri)";
  /* a capo solo dove il foglio va su piu' righe; nessun carattere di controllo */
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(v) || (c.t === "testo" && /\n/.test(v))) return "caratteri non ammessi";
  return null;
}

module.exports = async function abbattimento(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };

  const metodi = ["GET", "HEAD", "POST", "DELETE"];
  if (!metodi.includes(req.method)) { res.setHeader("Allow", metodi.join(", ")); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const scrive = req.method === "POST" || req.method === "DELETE";
  const acc = await A.accesso(req, cfg, scrive ? "tracciabilita_modifica" : "tracciabilita");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;   // locale attivo della sessione (D-165), mai la query
  const u = new URL(req.url, "http://x");

  /* ---- GET ---- */
  if (req.method === "GET" || req.method === "HEAD") {
    const dal = u.searchParams.get("dal") || "", al = u.searchParams.get("al") || "";
    if ((dal && !dataValida(dal)) || (al && !dataValida(al))) return male(400, "dal/al devono essere date AAAA-MM-GG");
    const d1 = dal || "0001-01-01", d2 = al || "9999-12-31";
    const fuori = { prep: {}, righe: [] };
    try {
      const rp = await p.query(
        `SELECT r.preparazione_id, r.campi, r.modificato, r.modificato_da
           FROM abbattimento_riga r
           JOIN preparazione pr ON pr.tenant_id = r.tenant_id AND pr.id = r.preparazione_id
          WHERE r.tenant_id = $1 AND pr.data_prep BETWEEN $2::date AND $3::date`, [tenant, d1, d2]);
      for (const x of rp.rows) fuori.prep[x.preparazione_id] = { campi: x.campi, modificato: x.modificato, modificato_da: x.modificato_da };
      /* la data di una riga aggiunta: quella di abbattimento scritta, altrimenti il giorno in cui
         e' nata, all'ora italiana (un creato alle 00:30 e' gia' oggi, non ieri in UTC) */
      const rr = await p.query(
        `SELECT id, campi, modificato, modificato_da
           FROM abbattimento_riga
          WHERE tenant_id = $1 AND preparazione_id IS NULL
            AND COALESCE(NULLIF(campi->>'abb', '')::date, (creato AT TIME ZONE 'Europe/Rome')::date)
                BETWEEN $2::date AND $3::date
          ORDER BY COALESCE(NULLIF(campi->>'abb', '')::date, (creato AT TIME ZONE 'Europe/Rome')::date), id`, [tenant, d1, d2]);
      fuori.righe = rr.rows.map(x => ({ id: Number(x.id), campi: x.campi, modificato: x.modificato, modificato_da: x.modificato_da }));
    } catch (e) {
      console.error("abbattimento GET:", e && e.message);
      return male(502, "database non raggiungibile");
    }
    res.statusCode = 200;
    if (req.method === "HEAD") return res.end();
    return res.end(JSON.stringify(Object.assign({ locale: tenant }, fuori)));
  }

  /* ---- DELETE: una riga aggiunta ---- */
  if (req.method === "DELETE") {
    const id = Number(u.searchParams.get("riga"));
    if (!Number.isInteger(id) || id <= 0) return male(400, "parametro 'riga' obbligatorio");
    try {
      await DB.transazione(p, async (cli) => {
        const r = await cli.query(
          "DELETE FROM abbattimento_riga WHERE tenant_id=$1 AND id=$2 AND preparazione_id IS NULL RETURNING campi",
          [tenant, id]);
        if (!r.rowCount) throw new DB.Rifiuto(404, "riga non trovata");
        const c = r.rows[0].campi || {};
        await AUD.scrivi(cli, tenant, acc.sess, { azione: "cancella", entita: "abbattimento",
          chiave: "riga:" + id, etichetta: c.tipo || "Riga aggiunta alla scheda di abbattimento", campi: null });
      });
    } catch (e) {
      if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
      console.error("abbattimento DELETE:", e && e.message);
      return male(502, "cancellazione non riuscita: la riga e' ancora li'");
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true }));
  }

  /* ---- POST: una cella ---- */
  let corpo;
  try { corpo = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido"); }
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return male(400, "body non valido");
  const campo = corpo.campo, valore = corpo.valore;
  const errV = valoreValido(campo, valore);
  if (errV) return male(400, errV);
  const prep = corpo.prep != null ? Number(corpo.prep) : null;
  const riga = corpo.riga != null ? Number(corpo.riga) : null;
  if (prep != null && (!Number.isInteger(prep) || prep <= 0)) return male(400, "'prep' non valido");
  if (riga != null && (!Number.isInteger(riga) || riga <= 0)) return male(400, "'riga' non valido");
  if (prep != null && riga != null) return male(400, "o 'prep' o 'riga', non tutti e due");

  let esito;
  try {
    esito = await DB.transazione(p, async (cli) => {
      let cur = null, etichetta = null;
      if (prep != null) {
        const sc = await cli.query("SELECT nome FROM preparazione WHERE tenant_id=$1 AND id=$2", [tenant, prep]);
        if (!sc.rowCount) throw new DB.Rifiuto(404, "scheda del preparato non trovata");
        etichetta = sc.rows[0].nome;
        /* la riga del preparato nasce alla prima cella; sotto lock per il delta dell'audit */
        await cli.query(
          `INSERT INTO abbattimento_riga (tenant_id, preparazione_id, modificato_da) VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id, preparazione_id) WHERE preparazione_id IS NOT NULL DO NOTHING`,
          [tenant, prep, acc.sess.utente]);
        cur = (await cli.query(
          "SELECT id, campi FROM abbattimento_riga WHERE tenant_id=$1 AND preparazione_id=$2 FOR UPDATE",
          [tenant, prep])).rows[0];
      } else if (riga != null) {
        const r = await cli.query(
          "SELECT id, campi FROM abbattimento_riga WHERE tenant_id=$1 AND id=$2 AND preparazione_id IS NULL FOR UPDATE",
          [tenant, riga]);
        if (!r.rowCount) throw new DB.Rifiuto(404, "riga non trovata: forse è stata tolta da un altro dispositivo");
        cur = r.rows[0];
      } else {
        cur = (await cli.query(
          "INSERT INTO abbattimento_riga (tenant_id, modificato_da) VALUES ($1, $2) RETURNING id, campi",
          [tenant, acc.sess.utente])).rows[0];
      }
      const prima = cur.campi || {};
      const up = await cli.query(
        `UPDATE abbattimento_riga SET campi = campi || jsonb_build_object($3::text, $4::text),
                modificato = clock_timestamp(), modificato_da = $5
          WHERE tenant_id=$1 AND id=$2 RETURNING modificato, campi`,
        [tenant, cur.id, campo, valore, acc.sess.utente]);
      /* traccia solo cio' che cambia; la nascita di una riga aggiunta e' un «crea» */
      const nuova = prep == null && riga == null;
      const diff = AUD.delta({ ["ab_" + campo]: prima[campo] === undefined ? null : prima[campo] }, { ["ab_" + campo]: valore });
      if (diff || nuova)
        await AUD.scrivi(cli, tenant, acc.sess, { azione: nuova ? "crea" : "modifica", entita: "abbattimento",
          chiave: prep != null ? "prep:" + prep : "riga:" + cur.id,
          etichetta: etichetta || up.rows[0].campi.tipo || "Riga aggiunta alla scheda di abbattimento", campi: diff });
      return { riga: Number(cur.id), modificato: up.rows[0].modificato };
    });
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    console.error("abbattimento POST:", e && e.message);
    return male(502, "salvataggio non riuscito: il dato non è stato scritto");
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, riga: esito.riga, campo, valore, modificato: esito.modificato }));
};

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", c => { d += c; if (d.length > 16384) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}

module.exports.CAMPI = CAMPI;
module.exports.valoreValido = valoreValido;
