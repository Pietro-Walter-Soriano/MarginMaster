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

module.exports = { bloccaPassaggio, liberaSpesa };