/* MEDUZA · /api/accessi — il pannello Accessi (D-072). Solo livello 1.
 *
 *   GET                                   utenti, catalogo dei permessi, matrice per livello
 *   POST {azione:"crea", username, nome, livello, password}
 *   POST {azione:"centri_utente", username, reparti:[id…]}   i centri di costo che la persona usa, di tutte le societa' (D-196, D-237); nessun centro di una societa' = tutti i suoi
 *   POST {azione:"modifica", username, nome?, livello?, attivo?, nuovo_username?, password?, telegram_id?}
 *        telegram_id: il codice numerico Telegram per il bot (D-147); "" lo toglie.
 *   POST {azione:"password", username, password}
 *   POST {azione:"elimina", username}   elimina l'utente per sempre (permessi personali, locali, scarico e centri compresi)
 *   POST {azione:"permessi", livello, permessi:{id: bool}}
 *        `id` = un permesso del catalogo, oppure «cat:<categoria>» (D-167): true = la categoria si vede, false = nascosta.
 *   POST {azione:"scarico_utente", username, attivo, scade}   il PERMESSO SCARICO (D-290): vede tutti i centri in Ordini/Consegne. scade = "12h" | "domani" | "mai"
 *   POST {azione:"permessi_utente", username, permessi:{id: bool|null}}
 *        eccezioni di una persona sopra il suo livello (D-148); null = torna a seguire il livello.
 * Ogni POST risponde con lo stato riletto dal database, non con cio' che il browser ha
 * mandato: il pannello si ridisegna da quello che c'e' davvero.
 *
 * REGOLE CHE STANNO QUI E NON NELL'INTERFACCIA:
 * - nessuno cambia il PROPRIO livello e nessuno disattiva se stesso: e' l'unico modo di
 *   chiudersi fuori con un clic (l'account di emergenza riapre, ma serve Walter);
 * - lo username dell'account di emergenza non si puo' registrare nella tabella: il login
 *   lo prova per primo, e un omonimo nel database sarebbe un utente che non entra mai;
 * - password di almeno 10 caratteri: il login non ha piu' il blocco dei tentativi (D-306),
 *   quindi la difesa resta una password non indovinabile.
 * - nessuno cambia il PROPRIO username: e' una sessione che si chiude sotto le mani, e il
 *   cookie da riemettere col nome nuovo non vale la complicazione (lo fa un altro LV1);
 * - le password in chiaro (D-073) le riceve OGNI livello 1 (D-306: prima solo l'account di
 *   emergenza); si vedono dalla matita (Modifica), la colonna Password resta all'emergenza.
 * - l'eliminazione (D-306) e' definitiva e solo per un altro utente: non te stesso. Il nome
 *   resta scritto nelle schede di tracciabilita' gia' compilate (`preparazione.chi` e' testo,
 *   non una chiave esterna): le schede non cambiano. Nell'audit resta la riga «cancella».
 *
 * Content-Type JSON obbligatorio sui POST: un form di un altro sito non puo' mandarlo
 * senza un preflight CORS che qui non passa. Col cookie SameSite=Lax e' una seconda
 * cintura, non la prima.
 */
"use strict";
const A = require("../_lib/auth.js");
const P = require("../_lib/permessi.js");
const U = require("../_lib/utenti.js");
const DB = require("../_lib/db.js");
const AUD = require("../_lib/audit.js");

const MIN_PASS = 10, MAX_PASS = 200, MAX_NOME = 60;

async function stato(p, tenant, io, cfg) {
  const utenti = await U.lista(p, tenant);
  /* D-306: le password rileggibili le vede ogni livello 1 (account di emergenza e LV1 del database), non il bot Telegram. */
  if (io.fonte === "env" || io.fonte === "db") {
    const seg = new Map((await U.segreti(p, tenant)).map(r => [r.username, r.segreto]));
    for (const u of utenti) u.password = A.leggiPassword(seg.get(u.username), cfg.secret);
  }
  const righe = await U.righePermessi(p, tenant);
  const livelli = {};
  for (const l of P.LIVELLI_STAFF) livelli[l] = { salvati: {}, dettagli: {} };
  for (const r of righe) {
    const l = livelli[r.livello];
    if (!l || !P.validoId(r.permesso)) continue;
    l.salvati[r.permesso] = r.concesso;
    l.dettagli[r.permesso] = { aggiornato: r.aggiornato, da: r.aggiornato_da };
  }
  for (const l of P.LIVELLI_STAFF) {
    livelli[l].effettivi = P.effettivi(l, livelli[l].salvati);
    livelli[l].nascoste = P.nascoste(l, livelli[l].salvati);     // categorie che il livello non vede (D-167)
  }
  /* Le eccezioni personali (D-148) e i permessi che ne risultano, persona per persona: il
     pannello mostra cosa vale DAVVERO per ciascuno, non solo cosa e' stato spuntato. */
  const pers = new Map();
  for (const r of await U.righePermessiUtente(p, tenant)) {
    if (!P.validoId(r.permesso)) continue;
    if (!pers.has(r.username)) pers.set(r.username, { salvati: {}, dettagli: {} });
    const x = pers.get(r.username);
    x.salvati[r.permesso] = r.concesso;
    x.dettagli[r.permesso] = { aggiornato: r.aggiornato, da: r.aggiornato_da };
  }
  for (const u of utenti) {
    const x = pers.get(u.username) || { salvati: {}, dettagli: {} };
    u.personali = x.salvati;
    u.personali_dettagli = x.dettagli;
    u.effettivi = P.effettivi(u.livello, livelli[u.livello] ? livelli[u.livello].salvati : {}, x.salvati);
    u.nascoste = P.nascoste(u.livello, livelli[u.livello] ? livelli[u.livello].salvati : {}, x.salvati);
  }
  /* Accesso per locale (D-165): i locali che esistono e, per ogni persona, quelli consentiti (default: tutti;
     si salva solo l'eccezione «no»). */
  const locali = (await U.locali(p, true)).map(l => ({ id: l.id, nome: l.nome }));
  const no = new Map();
  for (const r of await U.righeAccessoLocale(p, tenant))
    if (r.consentito === false) { if (!no.has(r.username)) no.set(r.username, new Set()); no.get(r.username).add(r.locale); }
  for (const u of utenti) u.locali = locali.filter(l => !(no.get(u.username) && no.get(u.username).has(l.id))).map(l => l.id);
  /* Centri di costo (D-196): quelli del LOCALE ATTIVO di chi guarda, e per ogni persona quelli che usa (nessuno = tutti). Tollerante: senza
     le tabelle (schema non ancora applicato) l'elenco e' vuoto e la colonna non compare. */
  let centri = [];
  try {
    /* D-237 (Walter, 13/11: «nel setup assegnare nei centri di costo anche la societa'»: all'operatore del Tuka la cucina, a quello del Meduza solo la
       pizzeria): i centri di TUTTE le societa' (i locali), ognuno con la sua. Un centro appartiene a un locale, quindi l'assegnazione resta per locale
       (`reparto_accesso.tenant_id`): nessuno schema nuovo. */
    const rc = await p.query("SELECT tenant_id, id, nome, emoji, attivo FROM reparto ORDER BY tenant_id, id");
    const nomiLoc = new Map(locali.map(l => [l.id, l.nome]));
    const ordLoc = new Map(locali.map((l, i) => [l.id, i]));
    centri = rc.rows.filter(x => x.attivo && nomiLoc.has(x.tenant_id))
      .map(x => ({ id: Number(x.id), nome: x.nome, emoji: x.emoji || "", locale: x.tenant_id, locale_nome: nomiLoc.get(x.tenant_id) }))
      .sort((a, b) => ordLoc.get(a.locale) - ordLoc.get(b.locale) || a.id - b.id);
    const ra = await p.query("SELECT username, reparto_id, tenant_id FROM reparto_accesso");
    const mio = new Map();
    for (const r of ra.rows) {
      if (!nomiLoc.has(r.tenant_id)) continue;
      if (!mio.has(r.username)) mio.set(r.username, []);
      mio.get(r.username).push(Number(r.reparto_id));
    }
    for (const u of utenti) u.centri = mio.get(u.username) || [];
  } catch (e) {
    if (!(e && (e.code === "42P01" || /does not exist/i.test(String(e.message))))) console.error("accessi centri:", e && e.message);
    centri = []; for (const u of utenti) u.centri = [];
  }
  /* D-290: il permesso scarico di ogni persona. `scarico` = null (spento) | { scade: ISO|null, valido: bool }; la scadenza passata non lo toglie dalla tabella,
     lo rende solo non valido: il pannello lo mostra «scaduto» e si riaccende con un clic. */
  try {
    const rs = await p.query("SELECT username, scade, (scade IS NULL OR scade > now()) AS valido FROM permesso_scarico WHERE tenant_id=$1", [tenant]);
    const mS = new Map(rs.rows.map(r => [r.username, { scade: r.scade ? new Date(r.scade).toISOString() : null, valido: !!r.valido }]));
    for (const u of utenti) u.scarico = mS.get(u.username) || null;
  } catch (e) {
    if (!(e && (e.code === "42P01" || /does not exist/i.test(String(e.message))))) console.error("accessi scarico:", e && e.message);
    for (const u of utenti) u.scarico = null;
  }
  return {
    centri,
    io: { utente: io.utente, nome: io.nome, livello: io.livello, fonte: io.fonte },
    locali,
    utenti,
    catalogo: P.CATALOGO,
    default: P.DEFAULT,
    livelli,
    min_password: MIN_PASS,
  };
}

function leggiBody(req) {
  return new Promise((ok, ko) => {
    if (req.body != null) return ok(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    let d = "", troppo = false;
    req.on("data", c => { d += c; if (d.length > 16384) { troppo = true; req.destroy(); } });
    req.on("end", () => troppo ? ko(new Error("body troppo grande")) : ok(d));
    req.on("error", ko);
  });
}

module.exports = async function accessi(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const male = (codice, msg) => {
    res.statusCode = codice;
    return res.end(JSON.stringify({ errore: msg }));
  };

  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return male(405, "metodo non consentito");
  }

  const cfg = A.config(process.env);
  const acc = await A.accesso(req, cfg, "accessi");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const io = acc.sess;

  const p = DB.pool();
  if (!p) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = A.tenant();
  const chi = io.fonte === "env" ? io.utente + " (emergenza)" : io.fonte === "chat" ? io.utente + " (chat)" : io.utente;

  if (req.method === "GET") {
    try {
      const s = await stato(p, tenant, io, cfg);
      res.statusCode = 200;
      return res.end(JSON.stringify(s));
    } catch (e) {
      console.error("accessi GET:", e && e.message);
      return male(502, "database non raggiungibile");
    }
  }

  /* ---------------------------------------------------------------- POST */
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || "")))
    return male(415, "serve Content-Type: application/json");
  let d;
  try { d = JSON.parse(await leggiBody(req)); } catch { return male(400, "JSON non valido"); }
  if (!d || typeof d !== "object" || Array.isArray(d)) return male(400, "body non valido");

  const username = typeof d.username === "string" ? d.username.trim().toLowerCase() : "";
  const nome = typeof d.nome === "string" ? d.nome.trim() : null;
  const controllaNome = () => nome && nome.length <= MAX_NOME ? null
    : `nome obbligatorio, al massimo ${MAX_NOME} caratteri`;
  const controllaPass = pw => typeof pw === "string" && pw.length >= MIN_PASS && pw.length <= MAX_PASS ? null
    : `password di almeno ${MIN_PASS} caratteri`;
  const livelloOk = l => l === 1 || l === 2 || l === 3;
  const controllaUsername = u => !A.USERNAME.test(u)
    ? "username: 3-32 caratteri fra lettere minuscole, cifre, punto, trattino, trattino basso"
    : u === String(cfg.utente).toLowerCase() ? "questo username e' riservato all'account di emergenza" : null;
  const segreto = pw => A.cifraPassword(pw, cfg.secret);
  const stessoUtente = io.fonte !== "env" && username === io.utente;

  let nuovaSessione = null;
  try {
    if (d.azione === "crea") {
      const e = controllaUsername(username) || controllaNome() || controllaPass(d.password);
      if (e) return male(400, e);
      if (!livelloOk(d.livello)) return male(400, "livello: 1, 2 o 3");
      /* In transazione con la sua traccia (D-074): un utente che appare senza che si sappia
         chi l'ha creato e' il buco piu' grosso possibile in un registro accessi. */
      const r = await DB.transazione(p, async cli => {
        const x = await U.crea(cli, tenant, { username, nome, hash: A.hashPassword(d.password),
          segreto: segreto(d.password), livello: d.livello }, chi);
        if (!x) throw new DB.Rifiuto(409, `l'utente "${username}" esiste gia'`);
        await AUD.scrivi(cli, tenant, io, { azione: "crea", entita: "utente",
          chiave: username, etichetta: nome,
          campi: { nome: { da: null, a: nome }, livello: { da: null, a: d.livello },
            password: { da: "***", a: "***" } } });
        return x;
      });
      if (!r) return male(409, `l'utente "${username}" esiste gia'`);

    } else if (d.azione === "modifica") {
      const c = {};
      if (d.nome !== undefined) { const e = controllaNome(); if (e) return male(400, e); c.nome = nome; }
      if (d.livello !== undefined) { if (!livelloOk(d.livello)) return male(400, "livello: 1, 2 o 3"); c.livello = d.livello; }
      if (d.attivo !== undefined) { if (typeof d.attivo !== "boolean") return male(400, "attivo: true o false"); c.attivo = d.attivo; }
      if (d.telegram_id !== undefined) {
        const t = d.telegram_id == null ? "" : String(d.telegram_id).trim();
        if (t && !/^[0-9]{3,20}$/.test(t)) return male(400, "Telegram: solo il codice numerico (3-20 cifre), vuoto per toglierlo");
        c.telegram_id = t;
      }
      let nuovo = null;
      if (d.nuovo_username !== undefined) {
        nuovo = typeof d.nuovo_username === "string" ? d.nuovo_username.trim().toLowerCase() : "";
        const e = nuovo === username ? null : controllaUsername(nuovo);
        if (e) return male(400, e);
        if (nuovo === username) nuovo = null;
      }
      if (d.password !== undefined) { const e = controllaPass(d.password); if (e) return male(400, e); }
      if (!Object.keys(c).length && !nuovo && d.password === undefined) return male(400, "niente da modificare");
      if (stessoUtente && ((c.livello !== undefined && c.livello !== io.livello) || c.attivo === false))
        return male(400, "non puoi cambiare il tuo livello ne' disattivarti: chiedilo a un altro livello 1");
      if (stessoUtente && nuovo)
        return male(400, "non puoi cambiare il tuo username: chiedilo a un altro livello 1");
      /* Tutto o niente: nome, password e username nuovi insieme, o nessuno. Lo username per
         ultimo, perche' le frasi prima cercano l'utente col nome di adesso. */
      nuovaSessione = await DB.transazione(p, async cli => {
        let v = null;
        /* Stato di prima, letto DENTRO la transazione: il delta e' fra cio' che c'era e cio'
           che resta, non fra cio' che il browser ha inviato e cio' che credeva ci fosse. */
        const prima = await U.uno(cli, tenant, username);
        if (!prima) throw new DB.Rifiuto(404, `utente "${username}" non trovato`);
        let mod;
        try { mod = Object.keys(c).length ? await U.modifica(cli, tenant, username, c, chi) : true; }
        catch (e) { if (e && e.code === "23505") throw new DB.Rifiuto(409, "questo codice Telegram e' gia' di un altro utente"); throw e; }
        if (!mod) throw new DB.Rifiuto(404, `utente "${username}" non trovato`);
        if (d.password !== undefined) {
          v = await U.impostaPassword(cli, tenant, username, A.hashPassword(d.password), segreto(d.password), chi);
          if (v == null) throw new DB.Rifiuto(404, `utente "${username}" non trovato`);
        }
        if (nuovo) {
          const r = await U.rinomina(cli, tenant, username, nuovo, chi);
          if (r === false) throw new DB.Rifiuto(409, `l'utente "${nuovo}" esiste gia'`);
          if (!r) throw new DB.Rifiuto(404, `utente "${username}" non trovato`);
        }
        const dopo = Object.assign({}, c);
        if (d.password !== undefined) dopo.password = "***";
        if (nuovo) dopo.username = nuovo;
        const diff = AUD.delta(prima, dopo);
        if (diff)
          await AUD.scrivi(cli, tenant, io, { azione: "modifica", entita: "utente",
            chiave: username, etichetta: c.nome || prima.nome, campi: diff });
        return stessoUtente ? v : null;
      });

    } else if (d.azione === "password") {
      const e = controllaPass(d.password);
      if (e) return male(400, e);
      const v = await DB.transazione(p, async cli => {
        const x = await U.impostaPassword(cli, tenant, username, A.hashPassword(d.password), segreto(d.password), chi);
        if (x == null) throw new DB.Rifiuto(404, `utente "${username}" non trovato`);
        /* Nell'audit finisce CHE la password e' cambiata, mai il valore ne' l'hash. */
        await AUD.scrivi(cli, tenant, io, { azione: "modifica", entita: "utente",
          chiave: username, etichetta: username, campi: { password: { da: "***", a: "***" } } });
        return x;
      });
      if (v == null) return male(404, `utente "${username}" non trovato`);
      if (stessoUtente) nuovaSessione = v;

    } else if (d.azione === "elimina") {
      if (!username) return male(400, "username mancante");
      if (stessoUtente) return male(400, "non puoi eliminare te stesso: chiedilo a un altro livello 1");
      await DB.transazione(p, async cli => {
        const prima = await U.uno(cli, tenant, username);
        if (!prima) throw new DB.Rifiuto(404, `utente "${username}" non trovato`);
        if (!(await U.elimina(cli, tenant, username))) throw new DB.Rifiuto(404, `utente "${username}" non trovato`);
        await AUD.scrivi(cli, tenant, io, { azione: "cancella", entita: "utente", chiave: username, etichetta: prima.nome,
          campi: { nome: { da: prima.nome, a: null }, livello: { da: prima.livello, a: null } } });
      });

    } else if (d.azione === "permessi") {
      if (!P.LIVELLI_STAFF.includes(d.livello))
        return male(400, "i permessi si assegnano ai livelli 2 e 3: il livello 1 ha sempre tutto");
      const m = d.permessi;
      if (!m || typeof m !== "object" || Array.isArray(m) || !Object.keys(m).length)
        return male(400, "permessi: oggetto {permesso: true|false}");
      for (const [k, v] of Object.entries(m)) {
        if (!P.validoId(k)) return male(400, `permesso sconosciuto: ${k}`);
        if (typeof v !== "boolean") return male(400, `valore non valido per ${k}`);
        if (P.CATALOGO.some(p => p.id === k && p.soloPersonale)) return male(400, "Questo permesso si assegna dalla scheda Permessi della singola persona.");
      }
      await DB.transazione(p, async cli => {
        /* Lo stato di prima dei soli permessi toccati: `impostaPermesso` non scrive se il
           valore non cambia, e l'audit deve dire la stessa cosa (nessuna riga per un clic
           che non ha cambiato niente). */
        const righe = await U.righePermessi(cli, tenant);
        const era = {};
        for (const r of righe) if (r.livello === d.livello) era[r.permesso] = r.concesso;
        const diff = {};
        for (const [k, v] of Object.entries(m)) {
          await U.impostaPermesso(cli, tenant, d.livello, k, v, chi);
          const prima = Object.prototype.hasOwnProperty.call(era, k) ? era[k]
            : P.predefinito(d.livello, k);
          if (prima !== v) diff[k] = { da: prima, a: v };
        }
        if (Object.keys(diff).length)
          await AUD.scrivi(cli, tenant, io, { azione: "modifica", entita: "permesso",
            chiave: "livello:" + d.livello, etichetta: "Livello " + d.livello, campi: diff });
      });

    } else if (d.azione === "permessi_utente") {
      /* D-148: la flag-list della singola persona. true/false = eccezione, null = segue il livello. */
      const m = d.permessi;
      if (!m || typeof m !== "object" || Array.isArray(m) || !Object.keys(m).length)
        return male(400, "permessi: oggetto {permesso: true|false|null}");
      for (const [k, v] of Object.entries(m)) {
        if (!P.validoId(k)) return male(400, `permesso sconosciuto: ${k}`);
        if (v !== null && typeof v !== "boolean") return male(400, `valore non valido per ${k}`);
      }
      await DB.transazione(p, async cli => {
        const u = await U.uno(cli, tenant, username);
        if (!u) throw new DB.Rifiuto(404, `utente "${username}" non trovato`);
        if (!P.LIVELLI_STAFF.includes(u.livello))
          throw new DB.Rifiuto(400, "il livello 1 ha sempre tutto: i permessi personali valgono per i livelli 2 e 3");
        const era = {};
        for (const r of await U.righePermessiUtente(cli, tenant)) if (r.username === username) era[r.permesso] = r.concesso;
        const diff = {};
        for (const [k, v] of Object.entries(m)) {
          await U.impostaPermessoUtente(cli, tenant, username, k, v, chi);
          const prima = Object.prototype.hasOwnProperty.call(era, k) ? era[k] : null;
          if (prima !== v) diff[k] = { da: prima == null ? "come il livello" : prima, a: v == null ? "come il livello" : v };
        }
        if (Object.keys(diff).length)
          await AUD.scrivi(cli, tenant, io, { azione: "modifica", entita: "permesso_utente",
            chiave: "utente:" + username, etichetta: u.nome + " (livello " + u.livello + ")", campi: diff });
      });

    } else if (d.azione === "scarico_utente") {
      /* D-290 (Walter, 28/11): flag temporaneo per le persone limitate ad alcuni centri. «12h» = 12 ore da adesso (predefinita: attivandolo il 24 scade
         il 24 a fine giornata o dopo 12 ore, vale quanto si sceglie); «domani» = fino a fine del giorno dopo (ora di Roma); «mai» = finche' non lo si toglie.
         La scadenza si decide qui, in SQL, con l'ora del database: il browser non manda mai un istante. */
      if (typeof d.attivo !== "boolean") return male(400, "attivo: vero o falso");
      const SCADE = { "12h": "now() + interval '12 hours'", domani: "((date_trunc('day', now() AT TIME ZONE 'Europe/Rome') + interval '2 days') AT TIME ZONE 'Europe/Rome')", mai: "NULL" };
      if (d.attivo && !Object.prototype.hasOwnProperty.call(SCADE, d.scade)) return male(400, "scade: 12h, domani o mai");
      await DB.transazione(p, async cli => {
        const u = await U.uno(cli, tenant, username);
        if (!u) throw new DB.Rifiuto(404, `utente "${username}" non trovato`);
        if (u.livello === 1) throw new DB.Rifiuto(400, "il livello 1 vede già tutti i centri");
        const prima = (await cli.query("SELECT scade FROM permesso_scarico WHERE tenant_id=$1 AND username=$2 FOR UPDATE", [tenant, username])).rows[0];
        const txt = v => v === undefined ? "spento" : v === null ? "attivo, non scade" : "attivo fino al " + new Date(v).toLocaleString("it-IT", { timeZone: "Europe/Rome" });
        if (!d.attivo) {
          await cli.query("DELETE FROM permesso_scarico WHERE tenant_id=$1 AND username=$2", [tenant, username]);
          if (prima) await AUD.scrivi(cli, tenant, io, { azione: "modifica", entita: "permesso_scarico", chiave: username, etichetta: u.nome, campi: { permesso_scarico: { da: txt(prima.scade), a: "spento" } } });
          return;
        }
        const r = (await cli.query(
          `INSERT INTO permesso_scarico (tenant_id, username, scade, chi) VALUES ($1,$2,${SCADE[d.scade]},$3)
             ON CONFLICT (tenant_id, username) DO UPDATE SET scade = EXCLUDED.scade, chi = EXCLUDED.chi, quando = now() RETURNING scade`, [tenant, username, chi])).rows[0];
        await AUD.scrivi(cli, tenant, io, { azione: prima ? "modifica" : "crea", entita: "permesso_scarico", chiave: username, etichetta: u.nome,
          campi: { permesso_scarico: { da: prima ? txt(prima.scade) : "spento", a: txt(r.scade) } } });
      });

    } else if (d.azione === "centri_utente") {
      /* D-196, D-237: i centri di costo che la persona usa, in TUTTE le societa' (locali). `reparti` = tutti gli id spuntati, di qualunque
         societa'; gli id dei centri sono unici fra le societa' (una sola sequenza). Per ogni societa' vale la regola di prima: nessun centro
         spuntato in quella societa' = li usa tutti. Il livello 1 non ne ha bisogno. */
      if (!Array.isArray(d.reparti) || d.reparti.length > 60 || !d.reparti.every(x => Number.isInteger(x) && x > 0))
        return male(400, "reparti: elenco di numeri");
      await DB.transazione(p, async cli => {
        const u = await U.uno(cli, tenant, username);
        if (!u) throw new DB.Rifiuto(404, `utente "${username}" non trovato`);
        if (u.livello === 1) throw new DB.Rifiuto(400, "il livello 1 usa sempre tutti i centri");
        const ids = [...new Set(d.reparti)].sort((a, b) => a - b);
        const locEsist = new Set((await U.locali(cli, true)).map(l => l.id));
        const noti = new Map((await cli.query("SELECT tenant_id, id, nome, attivo FROM reparto")).rows
          .filter(x => locEsist.has(x.tenant_id)).map(x => [Number(x.id), x]));
        if (ids.some(i => !noti.get(i) || !noti.get(i).attivo)) throw new DB.Rifiuto(400, "un centro non esiste o è archiviato");
        const perLoc = new Map();
        for (const i of ids) { const l = noti.get(i).tenant_id; if (!perLoc.has(l)) perLoc.set(l, []); perLoc.get(l).push(i); }
        for (const loc of locEsist) {
          const nuovi = perLoc.get(loc) || [];
          const prima = (await cli.query("SELECT reparto_id FROM reparto_accesso WHERE tenant_id=$1 AND username=$2 ORDER BY reparto_id FOR UPDATE", [loc, username])).rows.map(x => Number(x.reparto_id));
          if (JSON.stringify(prima) === JSON.stringify(nuovi)) continue;
          await cli.query("DELETE FROM reparto_accesso WHERE tenant_id=$1 AND username=$2", [loc, username]);
          for (const id of nuovi) await cli.query("INSERT INTO reparto_accesso (tenant_id, username, reparto_id, chi) VALUES ($1,$2,$3,$4)", [loc, username, id, chi]);
          const txt = l => l.length ? l.map(i => (noti.get(i) && noti.get(i).nome) || "centro " + i).join(", ") : "tutti i centri";
          await AUD.scrivi(cli, loc, io, { azione: prima.length ? "modifica" : "crea", entita: "reparto_accesso", chiave: username, etichetta: u.nome, campi: { centri: { da: txt(prima), a: txt(nuovi) } } });
        }
      });

    } else if (d.azione === "locali_utente") {
      /* D-165: a quali locali puo' entrare la persona. `locali` = elenco dei consentiti; gli altri diventano
         eccezione «no». Almeno uno: senza nessun locale la persona non vedrebbe niente (e accesso() la respinge). */
      if (!Array.isArray(d.locali) || d.locali.some(x => typeof x !== "string"))
        return male(400, "locali: elenco di id");
      await DB.transazione(p, async cli => {
        const u = await U.uno(cli, tenant, username);
        if (!u) throw new DB.Rifiuto(404, `utente "${username}" non trovato`);
        const esistenti = (await U.locali(cli, true)).map(l => l.id);
        if (d.locali.some(x => !esistenti.includes(x))) throw new DB.Rifiuto(400, "locale sconosciuto");
        if (!d.locali.length) throw new DB.Rifiuto(400, "serve almeno un locale");
        if (stessoUtente && !d.locali.includes(io.locale))
          throw new DB.Rifiuto(400, "non puoi togliere a te stesso il locale in cui stai lavorando");
        const prima = new Set((await U.localiConsentiti(cli, tenant, username)).map(l => l.id));
        const diff = {};
        for (const id of esistenti) {
          const ora = d.locali.includes(id);
          await U.impostaAccessoLocale(cli, tenant, username, id, ora, chi);
          if (prima.has(id) !== ora) diff[id] = { da: prima.has(id), a: ora };
        }
        if (Object.keys(diff).length)
          await AUD.scrivi(cli, tenant, io, { azione: "modifica", entita: "accesso_locale",
            chiave: "utente:" + username, etichetta: u.nome, campi: diff });
      });

    } else {
      return male(400, "azione sconosciuta");
    }
  } catch (e) {
    if (e instanceof DB.Rifiuto) return male(e.codice, e.message);
    console.error("accessi POST:", e && e.message);
    return male(502, "salvataggio non riuscito: il database non ha confermato");
  }

  /* Chi ha cambiato la PROPRIA password ha appena invalidato il proprio cookie: se ne
     emette uno nuovo, altrimenti il clic dopo lo manderebbe al login. */
  if (nuovaSessione != null && io.fonte === "db") {
    const https = (req.headers["x-forwarded-proto"] || "http") === "https";
    A.setCookie(res, A.creaCookie(io.utente, cfg.secret, { s: "db", v: nuovaSessione }), https);
  }

  try {
    const s = await stato(p, tenant, io, cfg);
    res.statusCode = 200;
    return res.end(JSON.stringify(Object.assign({ ok: true }, s)));
  } catch (e) {
    console.error("accessi POST (rilettura):", e && e.message);
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, rilettura_fallita: true }));
  }
};
