#!/usr/bin/env node
/* D-284 · ALLINEAMENTO nei due sensi fra Neon (Vercel) e il server (VPS) delle tabelle di input umano.
 *   node scripts/allinea/allinea.js            ANTEPRIMA: legge tutto, scrive solo data/allinea/anteprima.json e stampa il piano. Non tocca nessun database.
 *   node scripts/allinea/allinea.js --applica  applica il piano (una transazione per lato) e aggiorna data/allinea/ultimo.txt
 * Regole:
 *  - riga solo da una parte: se l'altra parte l'ha CANCELLATA dopo l'ultimo allineamento (audit_istantanea) la si cancella anche qui,
 *    altrimenti e' nuova e si copia;
 *  - riga su tutte e due ma diversa: vince la piu' recente (modificato/aggiornato/quando); senza data o a parita' non si tocca e si segnala;
 *  - FUORI: utenti, permessi personali, accessi (password con chiavi di cifratura diverse), audit, fatture, righe, scontrini.
 *  - gli id sono separati (Neon dispari, server pari): scripts/allinea/sequenze.sh. */
const fs = require("fs"), path = require("path"), cp = require("child_process");
const { Client } = require("pg");
const ROOT = path.resolve(__dirname, "../..");
const SUL_SERVER = !!process.env.ALLINEA_NEON_URL;       // girando sul server: Neon da ALLINEA_NEON_URL, database locale da DATABASE_URL, niente ssh
const DIR = process.env.ALLINEA_DIR || path.join(ROOT, "data/allinea");
const AUTO = process.argv.includes("--auto");              // da cron: applica da solo, ma si ferma se il piano ha qualcosa di insolito
const APPLICA = process.argv.includes("--applica") || AUTO;
const STATO = path.join(DIR, "ultimo.txt");
const INIZIO = "2026-11-19T02:00:00Z";                 // la copia di Neon sul server e' del 19/11 03:00
const DA = fs.existsSync(STATO) ? fs.readFileSync(STATO, "utf8").trim() : INIZIO;
const FUORI = new Set(["utente", "permesso_utente", "accesso_locale"]);
const IGN = new Set(["aggiornato", "aggiornato_da", "modificato_da", "chi", "creato", "creato_da", "quando", "modificato"]);
const TS = ["modificato", "aggiornato", "quando", "creato"];
/* padri prima dei figli */
const RANGO = ["reparto", "ordine_servizio", "servizio_spesa", "ordine", "ordine_riga", "consegna", "consegna_riga", "preparazione", "preparazione_ingrediente",
  "abbattimento_riga", "lista_riga", "nota_articolo", "nota_articolo_commento", "costo_extra", "costo_extra_documento", "preventivo_richiesta", "preventivo_invio"];
const rango = t => { const i = RANGO.indexOf(t); return i < 0 ? -1 : i; };

function env() {
  if (SUL_SERVER) return { DATABASE_URL_UNPOOLED: process.env.ALLINEA_NEON_URL };
  const e = {};
  for (const l of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split("\n")) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) e[m[1]] = m[2].replace(/^["']|["']$/g, ""); }
  return e;
}
async function leggiNeon(e) {
  const c = new Client({ connectionString: e.DATABASE_URL_UNPOOLED, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try { return await leggiDa(c); } finally { await c.end(); }
}
async function leggiDa(c) {
  await c.query("SET default_transaction_read_only = on");
  const tabs = (await c.query("select event_object_table t from information_schema.triggers where trigger_name='zz_mdz_istantanea' group by 1 order by 1")).rows.map(r => r.t);
  const out = { tabelle: {}, cancellate: [] };
  for (const n of tabs) {
    const pk = (await c.query("select a.attname from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=('public.'||$1)::regclass and i.indisprimary order by array_position(i.indkey,a.attnum)", [n])).rows.map(r => r.attname);
    out.tabelle[n] = { pk, righe: (await c.query(`select to_jsonb(t) j from "${n}" t`)).rows.map(r => r.j) };
  }
  out.cancellate = (await c.query("select tabella, quando, prima from audit_istantanea where op='D' and quando >= $1", [DA])).rows;
  return out;
}
async function leggiServer() {
  if (SUL_SERVER) { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); try { return await leggiDa(c); } finally { await c.end(); } }
  cp.execSync(`scp -q ${__dirname}/leggi.js meduza-server-cf:/var/tmp/leggi.js`);
  const r = cp.execSync(`ssh -o BatchMode=yes meduza-server-cf 'chmod 644 /var/tmp/leggi.js; sudo -u marginmaster bash -c "set -a; . /etc/marginmaster/env; set +a; export DATABASE_URL_UNPOOLED=\\"\\$DATABASE_URL\\"; node /var/tmp/leggi.js /opt/marginmaster/current ${DA}"; rm -f /var/tmp/leggi.js'`, { maxBuffer: 1 << 29, encoding: "utf8" });
  return JSON.parse(r);
}
const chiave = (r, pk) => pk.map(k => String(r[k])).join("␟");
const norm = r => { const o = {}; for (const k of Object.keys(r).sort()) if (!IGN.has(k)) o[k] = r[k]; return JSON.stringify(o); };
const ts = r => { let m = null; for (const k of TS) if (r[k]) { const t = Date.parse(r[k]); if (!isNaN(t) && (m == null || t > m)) m = t; } return m; };
const chi = r => r.modificato_da || r.aggiornato_da || r.chi || r.creato_da || "";

function piano(N, V) {
  const ADESSO = Date.now(), RECENTE = r => { const t = ts(r); return t != null && ADESSO - t < 60000; };   // qualcuno sta ancora scrivendo: al giro dopo
  const p = { copia: { neon: [], server: [] }, cancella: { neon: [], server: [] }, aggiorna: { neon: [], server: [] }, conflitti: [] };
  const canc = (D, t, k, pk) => (D.cancellate || []).filter(x => x.tabella === t && chiave(x.prima || {}, pk) === k).map(x => Date.parse(x.quando)).sort((a, b) => b - a)[0];
  for (const t of Object.keys(N.tabelle)) {
    if (FUORI.has(t) || !V.tabelle[t]) continue;
    const pk = N.tabelle[t].pk, mn = new Map(N.tabelle[t].righe.map(r => [chiave(r, pk), r])), mv = new Map(V.tabelle[t].righe.map(r => [chiave(r, pk), r]));
    for (const [k, r] of mn) {
      if (RECENTE(r) || (mv.has(k) && RECENTE(mv.get(k)))) continue;
      if (!mv.has(k)) {
        const dc = canc(V, t, k, pk);                        // cancellata sul server?
        if (dc) { const tr = ts(r); if (tr && tr > dc) p.copia.server.push({ t, pk, r, nota: "ricreata dopo la cancellazione" }); else p.cancella.neon.push({ t, pk, r }); }
        else p.copia.server.push({ t, pk, r });
      } else if (norm(r) !== norm(mv.get(k))) {
        const rv = mv.get(k), a = ts(r), b = ts(rv);
        if (a && b && a !== b) (a > b ? p.aggiorna.server : p.aggiorna.neon).push({ t, pk, r: a > b ? r : rv, da: a > b ? "Neon" : "server", ts: Math.max(a, b), vecchia: a > b ? rv : r });
        else p.conflitti.push({ t, k, motivo: "senza data o stessa data" });
      }
    }
    for (const [k, r] of mv) if (!mn.has(k)) {
      if (RECENTE(r)) continue;
      const dc = canc(N, t, k, pk);                          // cancellata su Neon?
      if (dc) { const tr = ts(r); if (tr && tr > dc) p.copia.neon.push({ t, pk, r, nota: "ricreata dopo la cancellazione" }); else p.cancella.server.push({ t, pk, r }); }
      else p.copia.neon.push({ t, pk, r });
    }
  }
  return p;
}
const lab = x => x.t + " " + x.pk.map(k => x.r[k]).join("/") + (x.r.nome ? " «" + String(x.r.nome).slice(0, 30) + "»" : x.r.descrizione ? " «" + String(x.r.descrizione).slice(0, 30) + "»" : "");
function stampa(p) {
  const riga = (tit, a) => { if (a.length) console.log(tit + " (" + a.length + "):\n" + a.map(x => "   " + lab(x) + (x.nota ? " [" + x.nota + "]" : "") + (x.da ? " ← più recente su " + x.da : "") + (chi(x.r) ? " · " + chi(x.r) : "")).join("\n")); };
  riga("COPIA su server (nuove su Neon)", p.copia.server); riga("COPIA su Neon (nuove sul server)", p.copia.neon);
  riga("AGGIORNA server (su Neon è più recente)", p.aggiorna.server); riga("AGGIORNA Neon (sul server è più recente)", p.aggiorna.neon);
  riga("CANCELLA su server (cancellate su Neon)", p.cancella.server); riga("CANCELLA su Neon (cancellate sul server)", p.cancella.neon);
  if (p.conflitti.length) console.log("DA GUARDARE A MANO (" + p.conflitti.length + "):\n" + p.conflitti.map(x => "   " + x.t + " " + x.k + " — " + x.motivo).join("\n"));
  const n = Object.values(p.copia).reduce((s, a) => s + a.length, 0) + Object.values(p.aggiorna).reduce((s, a) => s + a.length, 0) + Object.values(p.cancella).reduce((s, a) => s + a.length, 0);
  console.log("TOTALE operazioni: " + n + ", da guardare a mano: " + p.conflitti.length);
}
const q = s => "'" + String(s).replace(/'/g, "''") + "'";
function sql(p, lato, N, V) {
  const T = lato === "neon" ? N : V, righe = [];
  const upsert = x => {
    const cols = Object.keys(x.r), pk = x.pk, set = cols.filter(c => !pk.includes(c)).map(c => `"${c}" = EXCLUDED."${c}"`).join(", ");
    return `INSERT INTO public."${x.t}" SELECT * FROM jsonb_populate_record(NULL::public."${x.t}", $mdzj$${JSON.stringify(x.r)}$mdzj$::jsonb) ON CONFLICT (${pk.map(k => `"${k}"`).join(",")}) DO ` + (set ? `UPDATE SET ${set}` : "NOTHING") + ";";
  };
  const ins = [...p.copia[lato], ...p.aggiorna[lato]].sort((a, b) => rango(a.t) - rango(b.t));
  const del = [...p.cancella[lato]].sort((a, b) => rango(b.t) - rango(a.t));
  for (const x of ins) righe.push(upsert(x));
  for (const x of del) righe.push(`DELETE FROM public."${x.t}" WHERE ${x.pk.map(k => `"${k}"::text = ${q(x.r[k])}`).join(" AND ")};`);
  const tenant = [...new Set([...ins, ...del].map(x => x.r.tenant_id).filter(Boolean))];
  for (const tn of tenant) righe.push(`INSERT INTO public.audit (tenant_id, chi, fonte, azione, entita, chiave, etichetta) VALUES (${q(tn)}, 'allineamento', 'db', 'modifica', 'allineamento', 'neon-server', 'Allineamento Neon/server');`);
  return righe;
}
(async () => {
  const e = env(), inizio = new Date(Date.now() - 5000).toISOString();   // preso PRIMA di leggere: le cancellazioni fatte mentre si legge si vedono al giro dopo
  const N = await leggiNeon(e), V = await leggiServer();
  const p = piano(N, V);
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, "anteprima.json"), JSON.stringify({ quando: new Date().toISOString(), da: DA, p }, null, 1));
  console.log("Dati letti: Neon " + Object.values(N.tabelle).reduce((s, t) => s + t.righe.length, 0) + " righe, server " + Object.values(V.tabelle).reduce((s, t) => s + t.righe.length, 0) + ". Cancellazioni considerate dal " + DA + ".");
  stampa(p);
  if (!APPLICA) { console.log("\nANTEPRIMA: non ho scritto niente."); return; }
  const nCanc = p.cancella.neon.length + p.cancella.server.length, nTot = ["copia", "aggiorna", "cancella"].reduce((s, k) => s + p[k].neon.length + p[k].server.length, 0);
  if (AUTO && (p.conflitti.length || nCanc > 5 || nTot > 60)) { console.log("SOSPESO (modalita' automatica): conflitti " + p.conflitti.length + ", cancellazioni " + nCanc + ", operazioni " + nTot + ". Non ho scritto niente: lo guarda una persona con l'anteprima."); process.exit(3); }
  if (!nTot) { fs.writeFileSync(STATO, inizio + "\n"); console.log("Gia' allineati."); return; }
  const sn = sql(p, "neon", N, V), ss = sql(p, "server", N, V);
  if (sn.length) { const c = new Client({ connectionString: e.DATABASE_URL_UNPOOLED, ssl: { rejectUnauthorized: false } }); await c.connect(); try { await c.query("BEGIN"); for (const s of sn) await c.query(s); await c.query("COMMIT"); } catch (x) { await c.query("ROLLBACK"); throw x; } await c.end(); }
  if (ss.length && SUL_SERVER) {
    const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
    try { await c.query("BEGIN"); for (const x of ss) await c.query(x); await c.query("COMMIT"); } catch (x) { await c.query("ROLLBACK"); throw x; } await c.end();
  } else if (ss.length) {
    const f = "/tmp/allinea_server.sql"; fs.writeFileSync(f, ss.join("\n") + "\n");
    cp.execSync(`scp -q ${f} meduza-server-cf:/var/tmp/allinea_server.sql && ssh -o BatchMode=yes meduza-server-cf 'chmod 644 /var/tmp/allinea_server.sql; sudo -n -u postgres psql -v ON_ERROR_STOP=1 -1 -q -d meduza -f /var/tmp/allinea_server.sql; rm -f /var/tmp/allinea_server.sql'`, { stdio: "inherit" });
    fs.unlinkSync(f);
  }
  fs.writeFileSync(STATO, inizio + "\n");
  console.log("APPLICATO: Neon " + sn.length + " istruzioni, server " + ss.length + ". Stato salvato in data/allinea/ultimo.txt.");
})().catch(x => { console.error("ERRORE:", x.message); process.exit(1); });
