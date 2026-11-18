-- DATI GREZZI DELLA CASSA ZMENU sul SECONDO progetto Neon (D-269). Stesse tabelle di schema.sql (D-218), ma SENZA la chiave esterna verso `tenant`:
-- su questo database `tenant` non esiste. Il locale lo decide la chiave ZMENU_<LOCALE>_KEY (api/_rotte/zmenu.js), mai il corpo della richiesta.
-- Si applica con: node scripts/sync_zmenu.js --schema      (idempotente)
CREATE TABLE IF NOT EXISTS zmenu_dato (
  tenant_id text        NOT NULL,
  tabella   text        NOT NULL,
  lotto     text        NOT NULL,
  chiave    text        NOT NULL,
  dati      jsonb       NOT NULL,
  ricevuto  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, tabella, lotto, chiave)
);
CREATE INDEX IF NOT EXISTS zmenu_dato_ricevuto_idx ON zmenu_dato (tenant_id, ricevuto);
CREATE TABLE IF NOT EXISTS zmenu_struttura (
  tenant_id text        NOT NULL,
  tabella   text        NOT NULL,
  colonne   jsonb       NOT NULL DEFAULT '[]'::jsonb,
  righe_n   bigint,
  campione  jsonb       NOT NULL DEFAULT '[]'::jsonb,
  agg       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, tabella)
);
