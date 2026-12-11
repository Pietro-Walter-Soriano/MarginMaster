/* MEDUZA · il ripristino di una modifica dal Registro (D-202).
 *
 * COME FUNZIONA. Ogni scrittura su una tabella di input umano lascia, per mano di un trigger (scripts/schema.sql,
 * `mdz_istantanea`), una copia della riga PRIMA e DOPO in `audit_istantanea`, col numero della transazione. La riga del
 * registro (`audit.tx`) porta lo stesso numero: da lì si ritrovano le righe di dati che quell'operazione ha toccato.
 * Ripristinare = rifare al contrario, dall'ultima copia alla prima: una riga inserita si cancella, una modificata torna
 * com'era, una cancellata si rimette. Il tutto in UNA transazione, con la sua riga nel registro: o torna tutto o niente.
 *
 * LA REGOLA CHE PROTEGGE IL LAVORO DEGLI ALTRI. Si ripristina solo se la riga e' ancora come la modifica l'aveva lasciata.
 * Se dopo e' stata cambiata di nuovo (da chiunque), il ripristino si rifiuta e dice di ripristinare prima la modifica piu'
 * recente: sovrascrivere in silenzio un cambio successivo e' peggio di non poter tornare indietro.
 *
 * COSA NON SI RIPRISTINA. Le password (il registro non le tiene, e un hash non si rimette), la creazione di un utente
 * (gli utenti non si cancellano, si disattivano), il cambio di username (e' una chiave: rimetterla toccherebbe tutte le tabelle
 * che la citano), le modifiche a se' stessi (ci si chiuderebbe fuori) e i file dei fornitori (PDF troppo grandi per le copie).
 */
"use strict";
const AUD = require("./audit.js");
const DB = require("./db.js");

/* Le sole tabelle su cui il ripristino scrive: la stessa lista dei trigger in schema.sql. Una lista chiusa: il nome della
   tabella finisce in una frase SQL, e arriva dal database, ma qui non si fida di niente che non sia scritto. */
const TABELLE = new Set(["prezzi_base", "unita_riferimento", "zona_manuale", "zona_voce", "nome_voce", "voce_emoji", "voce_creata", "voce_eliminata", "prodotto_cestinato", "classe_manuale", "unita_manuale",
  "peso_manuale", "scarto_prodotto", "sottoprodotto", "fattura_esclusa", "riga_esclusa", "benchmark_scelto", "foodcost_benchmark", "distinta", "fattura_pagamento", "fattura_versamento",
  "permesso_livello", "permesso_utente", "accesso_locale", "utente", "fornitore_scheda", "fornitore_contatto",
  "fornitore_obiettivo", "fornitore_reso", "reparto", "reparto_regola", "reparto_articolo", "reparto_articolo_escluso", "reparto_budget", "reparto_accesso", "permesso_scarico", "preparazione",
  "preparazione_ingrediente", "abbattimento_riga", "preventivo_fornitore", "preventivo_richiesta", "preventivo_invio",
  "lista_riga", "ordine", "ordine_riga", "consegna", "consegna_riga", "zmenu_scelta", "foodcost_gruppo", "costo_extra", "budget_spesa", "ordine_servizio", "servizio_spesa", "ordini_impostazione", "nota_articolo", "nota_articolo_commento", "ricevimento", "haccp_documento", "omaggio_articolo", "cassa_voce_gruppo"]);
const IDENT = /^[a-z_][a-z0-9_]*$/;

const stabile = v => JSON.stringify(v === undefined ? null : v);
const uguale = (rec, attesa) => Object.keys(attesa).every(k => stabile(rec[k]) === stabile(attesa[k]));
const rifiuto = (c, m) => new DB.Rifiuto(c, m);

/** Chiave primaria e colonne di una tabella, dal catalogo. */
async function struttura(cli, tab) {
  const pk = await cli.query(
    `SELECT a.attname AS n FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
      WHERE i.indrelid = to_regclass($1) AND i.indisprimary`, [tab]);
  const col = await cli.query(
    `SELECT attname AS n FROM pg_attribute WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped`, [tab]);
  const P = pk.rows.map(r => r.n), C = col.rows.map(r => r.n);
  if (!P.length || !C.length || ![...P, ...C].every(n => IDENT.test(n))) throw rifiuto(500, "struttura della tabella " + tab + " non leggibile");
  return { pk: P, col: C };
}
const doveChiave = pk => pk.map(c => `t."${c}"::text = ($1::jsonb ->> '${c}')`).join(" AND ");
const soloChiave = (pk, rec) => JSON.stringify(Object.fromEntries(pk.map(c => [c, rec[c]])));

/**
 * Ripristina l'operazione `tx`. `cli` e' il client di una transazione aperta (DB.transazione).
 * `tenanti` = i tenant che chi chiede puo' vedere (il locale attivo e quello degli account).
 * Ritorna { righe, etichetta } o lancia DB.Rifiuto col messaggio da mostrare.
 */
async function ripristina(cli, { tx, tenanti, sess }) {
  const reg = (await cli.query(
    `SELECT id, tenant_id, chi, quando, entita, etichetta, campi FROM audit WHERE tx = $1::bigint AND tenant_id = ANY($2::text[]) ORDER BY id`,
    [tx, tenanti])).rows;
  if (!reg.length) throw rifiuto(404, "modifica non trovata nel registro");
  if (reg.some(r => r.campi && typeof r.campi === "object" && Object.prototype.hasOwnProperty.call(r.campi, "password")))
    throw rifiuto(400, "Una password non si ripristina: il registro non la conserva. Si reimposta dal pannello degli utenti.");

  const snap = (await cli.query(
    `SELECT id, tenant_id, tabella, op, prima, dopo, quando FROM audit_istantanea WHERE tx = $1::bigint ORDER BY id DESC`, [tx])).rows;
  if (!snap.length)
    throw rifiuto(410, "Per questa modifica non ci sono le copie per tornare indietro: o sono passati più di " + AUD.GIORNI_RIPRISTINO
      + " giorni, o è una modifica che non si può ripristinare (per esempio un file allegato).");
  const limite = Date.now() - AUD.GIORNI_RIPRISTINO * 864e5;
  if (snap.some(s => new Date(s.quando).getTime() < limite))
    throw rifiuto(410, "Sono passati più di " + AUD.GIORNI_RIPRISTINO + " giorni: la modifica non si può più ripristinare.");
  if (snap.some(s => !tenanti.includes(s.tenant_id))) throw rifiuto(403, "modifica di un altro locale");

  const nome = reg[0].etichetta || reg[0].entita;
  const cambiata = () => rifiuto(409, "Dopo questa modifica «" + nome + "» è stata cambiata ancora: ripristina prima la modifica più recente, "
    + "oppure correggi il valore a mano.");
  const strutture = new Map();
  let n = 0;

  for (const s of snap) {                       // dall'ultima copia alla prima: l'ordine inverso di come e' stato scritto
    if (!TABELLE.has(s.tabella) || !IDENT.test(s.tabella)) throw rifiuto(400, "tabella non ripristinabile: " + s.tabella);
    let st = strutture.get(s.tabella);
    if (!st) strutture.set(s.tabella, st = await struttura(cli, s.tabella));
    const tab = '"' + s.tabella + '"';
    const rec = s.dopo || s.prima;
    const corrente = async chiave => (await cli.query(
      `SELECT to_jsonb(t) AS r FROM ${tab} t WHERE ${doveChiave(st.pk)} FOR UPDATE`, [soloChiave(st.pk, chiave)])).rows[0];

    if (s.tabella === "utente") {
      if (s.op === "I" || s.op === "D") throw rifiuto(400, "La creazione o l'eliminazione di un utente non si ripristina: va rifatta dal pannello degli utenti.");
      if (s.dopo.username !== s.prima.username) throw rifiuto(400, "Il cambio di username non si ripristina: va rifatto dal pannello degli utenti.");
      if (rec.username === sess.utente) throw rifiuto(400, "Non puoi ripristinare una modifica fatta a te stesso: chiedilo a un altro livello 1.");
    }

    if (s.op === "I") {                         // inserita -> si cancella
      const c = await corrente(s.dopo);
      if (!c || !uguale(c.r, s.dopo)) throw cambiata();
      await cli.query(`DELETE FROM ${tab} t WHERE ${doveChiave(st.pk)}`, [soloChiave(st.pk, s.dopo)]);
    } else if (s.op === "U") {                  // modificata -> torna com'era
      if (st.pk.some(c => stabile(s.prima[c]) !== stabile(s.dopo[c]))) throw rifiuto(400, "Questa modifica ha cambiato la chiave della riga: non si ripristina.");
      const c = await corrente(s.dopo);
      if (!c || !uguale(c.r, s.dopo)) throw cambiata();
      const cols = Object.keys(s.prima).filter(k => st.col.includes(k) && !st.pk.includes(k) && IDENT.test(k));
      if (!cols.length) continue;
      const extra = s.tabella === "utente" && s.prima.attivo === false && s.dopo.attivo === true ? ', "sessione" = t."sessione" + 1' : "";
      await cli.query(
        `UPDATE ${tab} t SET ${cols.map(k => `"${k}" = r."${k}"`).join(", ")}${extra}
           FROM jsonb_populate_record(NULL::${tab}, $2::jsonb) r WHERE ${doveChiave(st.pk)}`,
        [soloChiave(st.pk, s.dopo), JSON.stringify(s.prima)]);
    } else {                                    // cancellata -> si rimette
      const c = await corrente(s.prima);
      if (c) throw cambiata();
      // Le vecchie istantanee non contengono queste nuove colonne NOT NULL: si applica il default.
      const nuova = s.tabella === "ordine_servizio" ? "sala" : s.tabella === "distinta" ? "persone_per_porzione"
        : s.tabella === "lista_riga" || s.tabella === "ordine_riga" ? "servizio_spesa_ids" : null;
      const colonne = nuova && st.col.includes(nuova) && !Object.prototype.hasOwnProperty.call(s.prima, nuova)
        ? st.col.filter(k => k !== nuova).map(k => `"${k}"`).join(", ") : null;
      await cli.query(`INSERT INTO ${tab}${colonne ? ` (${colonne})` : ""} SELECT ${colonne || "*"} FROM jsonb_populate_record(NULL::${tab}, $1::jsonb)`, [JSON.stringify(s.prima)]);
    }
    n++;
  }

  const quando = new Date(reg[0].quando).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" });
  const etichetta = "Ripristinata la modifica di " + reg[0].chi + " del " + quando + (reg[0].etichetta ? " · " + reg[0].etichetta : "");
  await AUD.scrivi(cli, reg[0].tenant_id, sess, { azione: "modifica", entita: "ripristino", chiave: "tx:" + tx, etichetta,
    campi: { ripristinata: { da: null, a: nome + " (" + n + (n === 1 ? " riga" : " righe") + ")" } } });
  return { righe: n, etichetta: nome };
}

module.exports = { TABELLE, ripristina };
