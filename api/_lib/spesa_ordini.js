"use strict";

// L'invio dalla festa blocca prima le origini, la rimozione da Ordini prima la destinazione.
// Serializziamo solo queste operazioni per locale e nella stessa transazione, prima dei lock sulle righe.
function bloccaPassaggio(cli, tenant) {
  return cli.query("SELECT pg_advisory_xact_lock(hashtext('marginmaster:spesa_ordini'), hashtext($1))", [tenant]);
}

async function liberaSpesa(cli, tenant, righe) {
  const ids = [...new Set(righe.flatMap(r => r.servizio_spesa_ids || []))];
  if (!ids.length) return 0;
  const r = await cli.query(
    `UPDATE servizio_spesa SET in_ordini_il=NULL, in_ordini_da=NULL
      WHERE tenant_id=$1 AND id = ANY($2::bigint[]) AND in_ordini_il IS NOT NULL`, [tenant, ids]);
  return r.rowCount;
}

// Eseguito sotto il lock dell'ordine, dopo ogni consegna o cancellazione. Una consegna
// parziale della riga aggregata non identifica quale festa abbia ricevuto la sua quota.
async function aggiornaRicevute(cli, tenant, ordineId) {
  await cli.query(`
    WITH esiti AS (
      SELECT s.id,
             CASE WHEN q.stessa_unita AND a.quantita >= GREATEST(r.quantita, q.necessaria)
                  THEN a.ultima_data ELSE NULL END AS data
        FROM ordine_riga r
        JOIN servizio_spesa s ON s.tenant_id=r.tenant_id AND s.id=ANY(r.servizio_spesa_ids) AND s.in_ordini_il IS NOT NULL
        CROSS JOIN LATERAL (
          SELECT sum(x.quantita) AS necessaria,
                 bool_and(lower(trim(x.unita)) = lower(trim(coalesce(r.unita,'')))) AS stessa_unita
            FROM servizio_spesa x WHERE x.tenant_id=r.tenant_id AND x.id=ANY(r.servizio_spesa_ids) AND x.in_ordini_il IS NOT NULL
        ) q
        CROSS JOIN LATERAL (
          SELECT sum(cr.quantita) AS quantita, max(c.data) AS ultima_data
            FROM consegna c JOIN consegna_riga cr ON cr.tenant_id=c.tenant_id AND cr.consegna_id=c.id
           WHERE c.tenant_id=r.tenant_id AND c.ordine_id=r.ordine_id AND cr.ordine_riga_id=r.id AND cr.reparto_id=r.reparto_id
        ) a
       WHERE r.tenant_id=$1 AND r.ordine_id=$2
    )
    UPDATE servizio_spesa s SET ricevuta_il=e.data FROM esiti e
     WHERE s.tenant_id=$1 AND s.id=e.id AND s.ricevuta_il IS DISTINCT FROM e.data`, [tenant, ordineId]);
}

module.exports = { bloccaPassaggio, liberaSpesa, aggiornaRicevute };