const { Client } = require('pg');
require('dotenv').config({ path: '.env.local' });
const c = new Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL });
c.connect()
  .then(() => c.query("SELECT finestra, byte_json, octet_length(gz) as byte_gz FROM payload_cache WHERE tenant_id='meduza' ORDER BY finestra"))
  .then(r => { console.table(r.rows); c.end(); })
  .catch(e => { console.error(e.message); c.end(); });
