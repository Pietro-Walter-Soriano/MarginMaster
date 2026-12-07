/* D-320: ogni consegna registrata genera le bozze HACCP nella stessa transazione. */
"use strict";
const AUD = require("./audit.js");
const FB = require("./famiglie_fb.js");
const { chiaveForn } = require("./fornitore_chiave.js");

const CONTROLLI = ["temperatura", "condizioni", "integrita", "organolettici", "scadenza"];
const CONTROLLI_BOZZA = JSON.stringify(Object.fromEntries(CONTROLLI.map(k => [k, { v: "si", nota: null }])));

async function daConsegna(cli, tenant, sess, { id, ordine, fornitore, data, ddt, righe }) {
  // La stessa consegna può distribuire lo stesso prodotto su più centri.
  const prodotti = new Map();
  for (const r of righe) if (!prodotti.has(r.desc) || prodotti.get(r.desc) == null) prodotti.set(r.desc, r.rid);
  // Escludi la merce certamente non alimentare. Un articolo nuovo o non classificato resta da verificare nella bozza.
  const { rows: classificate } = await cli.query(
    `SELECT DISTINCT ON (r.descrizione, f.fornitore) r.descrizione, f.fornitore, r.categoria
       FROM riga r JOIN fattura f ON f.tenant_id=r.tenant_id AND f.id_sdi=r.id_sdi
      WHERE r.tenant_id=$1 AND r.descrizione=ANY($2::text[]) AND NOT f.e_nota_credito AND r.qty>0
      ORDER BY r.descrizione, f.fornitore, f.data DESC, f.id_sdi DESC, r.n DESC`, [tenant, [...prodotti.keys()]]);
  const mappa = FB.mappaConfig(), scelte = await FB.sceltePerFamiglia(cli, tenant, mappa), kf = chiaveForn(fornitore);
  const perProdotto = new Map();
  for (const r of classificate) {
    if (chiaveForn(r.fornitore) !== kf) continue;
    const voci = perProdotto.get(r.descrizione) || [];
    voci.push(r); perProdotto.set(r.descrizione, voci);
  }
  const voci = [];
  const rif = ddt ? "DDT " + ddt : null;
  for (const [prodotto, rid] of prodotti) {
    const classi = perProdotto.get(prodotto) || [];
    if (classi.length && classi.every(r => Object.hasOwn(mappa, r.categoria) && !FB.rigaBuona(r, r.fornitore, mappa, scelte))) continue;
    // Se la fattura è arrivata prima della merce, ricollega la scheda già presente senza riscrivere controlli o addetto.
    const esistente = (await cli.query(
      `UPDATE ricevimento SET consegna_id=$4,
          data_ricevimento=CASE WHEN modificato_da IS NULL AND stato='da_confermare' THEN $5::date ELSE data_ricevimento END,
          rif_documento=CASE WHEN modificato_da IS NULL AND stato='da_confermare' AND $6::text IS NOT NULL
            THEN concat_ws(' · ', $6, rif_documento) ELSE rif_documento END
        WHERE tenant_id=$1 AND id=(SELECT id FROM ricevimento WHERE tenant_id=$1 AND ordine_id=$2 AND prodotto=$3
          AND automatica AND consegna_id IS NULL AND id_sdi IS NOT NULL ORDER BY id LIMIT 1 FOR UPDATE)
          AND NOT EXISTS (SELECT 1 FROM ricevimento WHERE tenant_id=$1 AND consegna_id=$4 AND prodotto=$3)
        RETURNING id`, [tenant, ordine, prodotto, id, data, rif])).rows[0];
    if (esistente) {
      voci.push({ azione: "modifica", entita: "ricevimento", chiave: esistente.id, etichetta: prodotto, campi: { consegna: { da: null, a: id } } });
      continue;
    }
    const r = (await cli.query(
      `INSERT INTO ricevimento (tenant_id, prodotto, fornitore, data_ricevimento, tipo_merce, rif_documento, automatica,
                                ordine_id, ordine_riga_id, consegna_id, controlli, doc_regolari, stato, chi)
       VALUES ($1,$2,$3,$4,$2,$5,true,$6,$7,$8,$9::jsonb,true,'da_confermare','automatico')
       ON CONFLICT (tenant_id, consegna_id, prodotto) WHERE consegna_id IS NOT NULL DO NOTHING RETURNING id`,
      [tenant, prodotto, fornitore, data, rif, ordine, rid, id, CONTROLLI_BOZZA])).rows[0];
    if (r) voci.push({ azione: "crea", entita: "ricevimento", chiave: r.id, etichetta: prodotto, campi: { scheda: { da: null, a: "Bozza da consegna " + id } } });
  }
  await AUD.scriviMolte(cli, tenant, sess, voci);
}

async function annullaConsegna(cli, tenant, sess, id) {
  const r = await cli.query(
    `WITH prima AS (SELECT id, prodotto, stato FROM ricevimento WHERE tenant_id=$1 AND consegna_id=$2 AND stato<>'annullata' FOR UPDATE)
     UPDATE ricevimento x SET stato='annullata', modificato=now(), modificato_da=$3
       FROM prima p WHERE x.tenant_id=$1 AND x.id=p.id RETURNING p.id, p.prodotto, p.stato`,
    [tenant, id, sess.utente]);
  await AUD.scriviMolte(cli, tenant, sess, r.rows.map(x => ({ azione: "modifica", entita: "ricevimento", chiave: x.id, etichetta: x.prodotto,
    campi: { stato: { da: x.stato, a: "annullata" } } })));
}

module.exports = { CONTROLLI, CONTROLLI_BOZZA, daConsegna, annullaConsegna };