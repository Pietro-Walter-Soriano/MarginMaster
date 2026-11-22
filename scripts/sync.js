#!/usr/bin/env node
/* MEDUZA · sincronizza il Pi verso il database che serve il sito.
 *
 *   node scripts/sync.js                     # su DATABASE_URL_LOCAL (Pi)
 *   node scripts/sync.js --url=postgres://…  # su un altro database
 *   node scripts/sync.js --finestre=24m,9m   # quali payload rigenerare
 *   node scripts/sync.js --schema            # applica scripts/schema.sql e esce
 *
 * ============================== IL MESTIERE DI QUESTO FILE ==============================
 * Quarto mestiere separato, per la stessa ragione di D-025 e D-027: scarico (rete),
 * classificazione (zero rete), costruzione payload, PUBBLICAZIONE DEI DATI. Prima la
 * pubblicazione era un deploy — cioe' un atto che sostituisce il sito. Ora e' una
 * scrittura su database: il sito non cambia, cambiano i dati che chiede.
 *
 * ZERO RETE VERSO ARUBA. Legge `data/reale/*.json` che sono gia' sul disco.
 *
 * PERCHE' L'UPSERT E' SU (tenant_id, id_sdi) E NON SU UN ID NOSTRO.
 * L'idSdi e' assegnato dal Sistema di Interscambio, e' unico e non si ripete (D-031).
 * Rieseguire questo script dieci volte di fila deve lasciare il database identico: se
 * l'idempotenza dipendesse da un progressivo nostro, il secondo `sync` duplicherebbe
 * 8.000 fatture e la spesa totale raddoppierebbe. Non e' un'ipotesi: e' il modo
 * ordinario in cui un cron viene rilanciato.
 *
 * PERCHE' LE RIGHE SI CANCELLANO E RISCRIVONO PER FATTURA.
 * Una riga non ha un identificatore proprio nel tracciato XML: la sua identita' e' la
 * POSIZIONE nel documento. Se una riclassificazione cambia il numero di righe (una
 * regola L0 nuova che spacchetta diversamente), un upsert per posizione lascerebbe in
 * fondo le righe vecchie — orfane, invisibili, e sommate negli aggregati. `DELETE` +
 * `INSERT` dentro la stessa transazione e' l'unica forma che non puo' lasciare residui.
 * Le correzioni umane NON sono toccate: stanno in `correzione`, tabella separata, che e'
 * esattamente la ragione per cui e' separata.
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { execFile } = require("child_process");
const os = require("os");
const { Client } = require("pg");

const ROOT = path.join(__dirname, "..");
const REALE = require("./_tenant.js").percorsi(require("./_tenant.js").daArgv()).reale;
const argv = process.argv.slice(2);
const opz = k => { const a = argv.find(x => x.startsWith("--" + k + "=")); return a ? a.split("=")[1] : null; };
const flag = k => argv.includes("--" + k);
const morte = m => { console.error("\n✗ " + m + "\n"); process.exit(1); };

/* ------------------------------------------------------------------ config */
/* Nessun default su localhost: un default silenzioso e' il modo in cui si scrive
 * per mezz'ora sul database sbagliato credendo di aver aggiornato il sito. */
/* Le virgolette vanno via QUI e non a valle. `vercel env pull` scrive i valori
 * quotati (`DATABASE_URL="postgres://…"`), e un URL con le virgolette dentro non
 * fallisce in modo leggibile: `pg-connection-string` lo interpreta come host `base`
 * e il driver muore con `getaddrinfo ENOTFOUND base`. Un messaggio che non nomina
 * ne' il file ne' la virgoletta, per un errore di un carattere. */
const env = (chiave) => {
  const f = path.join(ROOT, ".env.local");
  if (!fs.existsSync(f)) return null;
  const m = fs.readFileSync(f, "utf8").match(new RegExp("^" + chiave + "=(.+)$", "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : null;
};

function url() {
  /* `--url=` VUOTO (07/10): `--url="$DATABASE_URL_UNPOOLED"` lanciato senza aver caricato
   * .env.local nella shell arriva qui come stringa vuota, e il ripiego qui sotto scriveva sul
   * database del Pi in silenzio: sync «riuscito», Neon fermo, build fermo al 5/5. Chi passa
   * --url vuole un database preciso: se e' vuoto si muore, non si indovina. */
  if (argv.some(x => x.startsWith("--url=")) && !opz("url"))
    morte("--url= e' vuoto: la variabile non e' nella shell. Prima: set -a && . ./.env.local && set +a");
  const esplicito = opz("url");
  if (esplicito) return esplicito.replace(/^["']|["']$/g, "");
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL.replace(/^["']|["']$/g, "");
  /* Ordine deliberato: prima il locale. Con Neon collegato, `.env.local` contiene
   * ANCHE `DATABASE_URL` (l'ha scritto Vercel): se questo script lo preferisse,
   * `node scripts/sync.js` senza argomenti scriverebbe in produzione credendo di
   * lavorare in locale. Verso il database gestito si va solo con `--url=` esplicito
   * o con DATABASE_URL nell'ambiente, cioe' con un gesto voluto. */
  return env("DATABASE_URL_LOCAL") || env("DATABASE_URL") ||
    morte("nessuna connessione: passa --url=…, oppure DATABASE_URL, oppure DATABASE_URL_LOCAL in .env.local");
}
const URL = url();
const TENANT = opz("tenant") || "tuka";   // senza --tenant: layout storico (data/reale)
/* Nome del tenant: --tenant-nome, poi data/<tenant>/tenant.json {"nome"}, poi (layout storico) quello di sempre.
 * Mai un nome inventato per un tenant nuovo: senza file si usa l'id, e si vede subito a schermo. */
const TENANT_NOME = opz("tenant-nome") || (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, "data", TENANT, "tenant.json"), "utf8")).nome; } catch (e) { return null; }
})() || (TENANT === "tuka" && !opz("tenant") ? "Tuka" : TENANT);

/* ------------------------------------------------------- finestre e contratto (D-049) */
/* IL DEFAULT ERA `24m,9m` ED E' STATO UN DIFETTO DUE VOLTE. Rigenerava due finestre su
 * quattro e lasciava indietro proprio `tutto`, che e' il default del cruscotto (D-039):
 * il sito serviva codice nuovo su payload vecchio, senza un errore da nessuna parte.
 * Ora il default e' L'ELENCO PUBBLICATO: chi non dice niente aggiorna TUTTO cio' che il
 * sito puo' servire. Costa ~70 s invece di ~40 s, e non lascia dietro una finestra morta.
 * Un `--finestre=9m` esplicito resta ammesso per una sonda, ma allora e' un gesto voluto.
 *
 * L'elenco e le traduzioni in mesi NON stanno piu' qui: stanno in config/contratto.js,
 * insieme a cio' che leggono api/_rotte/dati.js, notturno.sh e pubblica.sh. Quattro copie dello
 * stesso fatto divergono sempre. */
const CONTRATTO = require(path.join(ROOT, "config", "contratto.js"));
const FINESTRE = (opz("finestre") || CONTRATTO.FINESTRE.join(","))
  .split(",").map(s => s.trim()).filter(Boolean);
const MESI_DI = CONTRATTO.MESI_DI;
const VERSIONE = CONTRATTO.versione();

/* Rigenerare meno delle finestre pubblicate e' legittimo (una sonda) ma va DETTO, perche'
 * il risultato e' un database in cui alcune finestre sono piu' vecchie del codice. */
const PARZIALE = CONTRATTO.FINESTRE.filter(f => !FINESTRE.includes(f));

const nz = v => (v === undefined || v === "" || Number.isNaN(v) ? null : v);
const d = s => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

/* Lancia build_reale.js per ogni finestra, al piu' N alla volta. Un errore ferma tutto come
 * prima (execFileSync lanciava): nessun payload a meta' finisce nel database. */
function calcolaPayload(finestre, comando) {
  const forzato = Number(process.env.SYNC_PARALLELO);
  const perMemoria = Math.floor(os.freemem() / (400 * 1048576));
  const n = Math.max(1, Math.min(finestre.length, forzato > 0 ? forzato : Math.min(4, perMemoria, os.cpus().length)));
  const fatti = {};
  let i = 0;
  const lavoratore = async () => {
    while (i < finestre.length) {
      const fin = finestre[i++];
      const { out, args } = comando(fin);
      await new Promise((ok, ko) => {
        const c = execFile(process.execPath, args, { cwd: ROOT, maxBuffer: 64 * 1048576 }, e =>
          e ? ko(new Error(`build_reale.js per la finestra ${fin} fallito: ${e.message.split("\n")[0]}`)) : ok());
        c.stderr.pipe(process.stderr);
      });
      fatti[fin] = out;
    }
  };
  return Promise.all(Array.from({ length: n }, lavoratore)).then(() => fatti);
}

/* ------------------------------------------------------------------- main */
(async function main() {
  const t0 = Date.now();
  /* TLS deciso qui e non lasciato al `sslmode=require` dentro l'URL: il driver `pg` non
   * traduce quel parametro in una vera configurazione TLS, e Neon chiude la connessione
   * con "connection is insecure". Il fallimento rumoroso va bene; il caso pericoloso e'
   * l'opposto — un driver che ignora sslmode e apre in chiaro senza dirlo. Quindi lo si
   * stabilisce nel codice, come in api/_lib/db.js: fuori da questa macchina, TLS con
   * certificato verificato. */
  const locale = /localhost|127\.0\.0\.1/.test(URL);
  const cli = new Client({
    connectionString: URL,
    application_name: "meduza-sync",
    ssl: locale ? false : { rejectUnauthorized: true },
  });
  await cli.connect();
  const dove = URL.replace(/\/\/[^@]*@/, "//<credenziali>@");
  console.log("→ " + dove);

  if (flag("schema")) {
    await cli.query(fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8"));
    console.log("✓ schema applicato");
    await cli.end();
    return;
  }
  /* Lo schema si applica sempre: e' idempotente (IF NOT EXISTS) e cosi' un database
     nuovo non richiede un passo manuale che qualcuno dimentichera'. */
  await cli.query(fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8"));

  for (const f of ["fatture.json", "classificate.json"])
    if (!fs.existsSync(path.join(REALE, f)))
      morte(`manca data/reale/${f} — esegui prima ingest.js e riclassifica.js`);

  const ING = JSON.parse(fs.readFileSync(path.join(REALE, "fatture.json"), "utf8"));
  const CLS = JSON.parse(fs.readFileSync(path.join(REALE, "classificate.json"), "utf8"));
  const fatture = ING.fatture || [];
  if (!fatture.length) morte("fatture.json non contiene fatture");
  /* Un fornitore, un nome (D-087): nel database lo stesso nome del payload, cosi' le API che
     cercano per fornitore (impatto dei prezzi base, materie prime) trovano tutte le fatture. */
  require(path.join(ROOT, "src", "fornitore.js")).accorpa(fatture);

  /* Le righe classificate si indicizzano per idSdi mantenendo l'ORDINE del file: e'
     quell'ordine a definire `n`, cioe' la posizione nel documento. Un Map preserva
     l'ordine di inserimento, un raggruppamento per chiave con sort no. */
  const perSdi = new Map();
  for (const r of (CLS.righe || [])) {
    if (!perSdi.has(r.idSdi)) perSdi.set(r.idSdi, []);
    perSdi.get(r.idSdi).push(r);
  }

  /* PERIMETRO (D-038) — la P.IVA del tenant si RICAVA dai documenti, non si configura.
   * Prima si leggeva `fatture[0].cessionario_piva`, un campo che nessuno produceva:
   * `tenant.piva` restava NULL mentre D-038 fonda su quella colonna l'intero perimetro.
   * Ora la si prende dall'insieme delle fatture, e se ce n'e' piu' di una si FERMA:
   * due P.IVA cessionarie significano due soggetti fiscali, e sommarli in un unico
   * cruscotto e' l'errore che D-038 esiste per impedire. Scegliere "la piu' frequente"
   * sarebbe peggio del NULL: nasconderebbe lo splitting societario dietro un numero
   * plausibile. `leggi_xml.js` lo urla a schermo; qui, che e' la rotta verso il
   * database, deve bloccare.
   *
   * ⚠️ SI CONFRONTANO NUMERI NORMALIZZATI, NON STRINGHE. `IdPaese` e' opzionale nel
   * blocco 1.2: gli stessi 8006 documenti portano `IT08411150728` su 7897 fatture e
   * `08411150728` su 109. Sono LO STESSO soggetto scritto in due modi, e confrontarli
   * nudi faceva scattare l'allarme di splitting societario su un dettaglio di
   * compilazione — cioe' un falso positivo su una guardia che deve bloccare la
   * pubblicazione. Si tiene la forma con prefisso, che e' quella completa. */
  const normPiva = s => String(s || "").replace(/[\s.]/g, "").toUpperCase().replace(/^IT/, "");
  const piveCes = new Map();
  for (const f of fatture) {
    const p = normPiva(f.cessionario_piva);
    if (p) piveCes.set(p, (piveCes.get(p) || 0) + 1);
  }
  if (piveCes.size > 1)
    morte("PIU' DI UNA P.IVA CESSIONARIA nelle fatture: " +
      [...piveCes.entries()].map(([p, n]) => `${p} (${n})`).join(", ") +
      "\n  D-038 (perimetro = partita IVA) decade: non scrivo un tenant unico su soggetti diversi.");
  const PIVA_TENANT = piveCes.size === 1 ? "IT" + [...piveCes.keys()][0] : null;
  if (!PIVA_TENANT)
    console.log("  \u26a0 nessuna P.IVA cessionaria nelle fatture: tenant.piva resta NULL " +
      "(rileggi gli XML con leggi_xml.js aggiornato)");
  else
    console.log(`  perimetro (D-038): tenant.piva = ${PIVA_TENANT} su ${fatture.length} fatture`);

  await cli.query("BEGIN");
  await cli.query(
    `INSERT INTO tenant (tenant_id, nome, piva) VALUES ($1,$2,$3)
     ON CONFLICT (tenant_id) DO UPDATE SET nome = EXCLUDED.nome,
       /* COALESCE e non EXCLUDED nudo: un sync fatto su una finestra ristretta senza
          P.IVA leggibile non deve CANCELLARE il perimetro gia' accertato. */
       piva = COALESCE(EXCLUDED.piva, tenant.piva)`,
    [TENANT, TENANT_NOME, PIVA_TENANT]);

  const prima = Number((await cli.query(
    "SELECT count(*)::int n FROM fattura WHERE tenant_id=$1", [TENANT])).rows[0].n);

  /* ===================== PERCHE' SI SCRIVE A BLOCCHI E NON RIGA PER RIGA =====================
   * La prima versione faceva una `query` per fattura e una per riga: 8.000 + 59.314 =
   * oltre 75.000 round-trip. Sul Postgres locale sono 200 s perche' un round-trip su
   * loopback costa microsecondi. Verso un database gestito costa **136 ms misurati**
   * (Neon, us-east-1, dal Pi): 75.000 x 136 ms = **171 minuti**. Lo stesso codice,
   * corretto in locale, inutilizzabile in produzione — e il difetto non si vede in
   * nessun test che gira sul Pi.
   *
   * La forma giusta e' un INSERT multi-riga: i valori viaggiano in un pacchetto solo.
   * Il blocco NON e' infinito perche' Postgres ammette 65.535 parametri per statement:
   * 21 colonne per riga ⇒ massimo 3.120 righe. Sto a 1.000, che lascia margine se
   * domani si aggiunge una colonna. Un limite calcolato sul massimo teorico e' un
   * limite che si rompe alla prima colonna nuova.
   */
  const LOTTO_F = 500;    // 16 colonne
  const LOTTO_R = 1000;   // 21 colonne

  /* Costruisce ($1,$2,…),($17,$18,…) per un INSERT multi-riga. */
  const segnaposti = (nRighe_, nCol, base = 0) => {
    const out = [];
    for (let i = 0; i < nRighe_; i++) {
      const p = [];
      for (let j = 0; j < nCol; j++) p.push("$" + (base + i * nCol + j + 1));
      out.push("(" + p.join(",") + ")");
    }
    return out.join(",");
  };

  let nRighe = 0, nSenzaRighe = 0;
  const valide = [];
  for (const f of fatture) {
    if (!f.idSdi || !f.data) { nSenzaRighe++; continue; }
    valide.push(f);
  }

  /* ---- 1. fatture, a blocchi di LOTTO_F. Upsert su (tenant_id,id_sdi): D-031. */
  for (let i = 0; i < valide.length; i += LOTTO_F) {
    const lotto = valide.slice(i, i + LOTTO_F);
    const par = [];
    for (const f of lotto) {
      par.push(TENANT, f.idSdi, d(f.data), d(f.data_ricezione), nz(f.numero), nz(f.tipo_documento),
        nz(f.fornitore), nz(f.piva), !!f.e_nota_credito,
        Number(f.netto_a_pagare) || 0, nz(Number(f.importo_totale)), Number(f.ritenuta) || 0,
        nz(f.cessionario_nome), nz(f.causale), d(f.scadenza));
    }
    await cli.query(
      `INSERT INTO fattura (tenant_id,id_sdi,data,data_ricezione,numero,tipo_documento,
         fornitore,piva,e_nota_credito,netto_a_pagare,importo_totale,ritenuta,
         cessionario_nome,causale,scadenza)
       VALUES ${segnaposti(lotto.length, 15)}
       ON CONFLICT (tenant_id,id_sdi) DO UPDATE SET
         data=EXCLUDED.data, data_ricezione=EXCLUDED.data_ricezione, numero=EXCLUDED.numero,
         tipo_documento=EXCLUDED.tipo_documento, fornitore=EXCLUDED.fornitore, piva=EXCLUDED.piva,
         e_nota_credito=EXCLUDED.e_nota_credito, netto_a_pagare=EXCLUDED.netto_a_pagare,
         importo_totale=EXCLUDED.importo_totale, ritenuta=EXCLUDED.ritenuta,
         cessionario_nome=EXCLUDED.cessionario_nome, causale=EXCLUDED.causale,
         scadenza=CASE WHEN fattura.scadenza_concordata THEN fattura.scadenza ELSE EXCLUDED.scadenza END, agg=now()`, par);
    if (valide.length > LOTTO_F)
      process.stdout.write(`\r  fatture ${Math.min(i + LOTTO_F, valide.length)}/${valide.length}`);
  }
  if (valide.length > LOTTO_F) process.stdout.write("\n");

  /* ---- 2. righe: DELETE di tutte quelle delle fatture toccate, poi INSERT a blocchi.
   * Il DELETE resta per fattura come concetto (l'identita' della riga e' la posizione,
   * vedi intestazione) ma si esegue con `id_sdi = ANY($2)`: una query invece di 8.000.
   * Sta nella stessa transazione dell'INSERT, quindi non esiste un istante in cui il
   * database e' senza righe. */
  const sdiValidi = valide.map(f => f.idSdi);
  for (let i = 0; i < sdiValidi.length; i += 2000)
    await cli.query("DELETE FROM riga WHERE tenant_id=$1 AND id_sdi = ANY($2)",
      [TENANT, sdiValidi.slice(i, i + 2000)]);

  /* ---- Estrae il lotto fornitore da una riga, con fallback multi-pattern.
   *
   * Pattern supportati (rilevati empiricamente sugli XML dei fornitori):
   *  ADG TipoDato="LOTTO"      → RiferimentoTesto diretto (DULCIDEMA, ITOLIVA, VALERIO, …)
   *  ADG TipoDato="LOTTO/SN"   → RiferimentoTesto diretto (DELYGEL)
   *  ADG TipoDato="LottoScad"  → "Lotto: 26-173 Scadenza: …" → prende solo dopo "Lotto: " (KELBA)
   *  ADG TipoDato="DATI LOTTO" → "Id: 51105 - Qt…"           → prende solo dopo "Id: " (MFC)
   *  Riga successiva descrizione inizia con "Lotto " e qty=0   → GOLOSIA (riga-commento)
   *
   * `righeSDI` = array delle righe di QUESTA fattura in ordine, `nRiga` = posizione corrente.
   */
  function estraiLotto(r, righeSDI, nRiga) {
    const desc = r.descrizione || "";
    // Se la riga stessa è una nota/commento "Lotto ...", non deve avere un lotto associato
    if ((!r.qty || r.qty === 0) && /^Lotto\s+/i.test(desc)) {
      return null;
    }

    const adg = r.altri_dati_gestionali || [];

    // 1. TipoDato esatto "LOTTO" o "LOTTO/SN" → testo diretto
    const adgLotto = adg.find(a =>
      a.tipo_dato === "LOTTO" || a.tipo_dato === "LOTTO/SN"
    );
    if (adgLotto?.riferimento_testo) return adgLotto.riferimento_testo.trim();

    // 2. TipoDato "LottoScad" → "Lotto: XXXX Scadenza: …" (KELBA)
    const adgKelba = adg.find(a => a.tipo_dato === "LottoScad");
    if (adgKelba?.riferimento_testo) {
      const m = adgKelba.riferimento_testo.match(/Lotto:\s*([^\s].*?)(?:\s+Scadenza|$)/i);
      if (m) return m[1].trim();
      return adgKelba.riferimento_testo.trim();
    }

    // 3. TipoDato "DATI LOTTO" → "Id: XXXX - Qt…" (MFC)
    const adgMfc = adg.find(a => a.tipo_dato === "DATI LOTTO");
    if (adgMfc?.riferimento_testo) {
      const m = adgMfc.riferimento_testo.match(/Id:\s*(\S+)/i);
      if (m) return m[1].trim();
      return adgMfc.riferimento_testo.trim();
    }

    // 4. Riga successiva con qty=0 e descrizione "Lotto XXXX  Scad. …" (GOLOSIA)
    if (righeSDI && nRiga + 1 < righeSDI.length) {
      const next = righeSDI[nRiga + 1];
      if ((!next.qty || next.qty === 0) && /^Lotto\s+\S/i.test(next.descrizione || "")) {
        const m = (next.descrizione || "").match(/^Lotto\s+(.*?)(?:\s+Scad\.|\s+Qta\s+|$)/i);
        if (m) return m[1].trim();
      }
    }

    return null;
  }

  /* Si appiattisce mantenendo per ogni fattura la posizione `n` che quella riga ha nel
     documento: e' l'unica identita' che la riga possiede.
     Teniamo anche un indice per-SDI per il lookup GOLOSIA (riga successiva). */
  const tutteRighe = [];
  const righePerSdi = new Map(); // idSdi → array ordinato di righe
  for (const f of valide) {
    const rs = perSdi.get(f.idSdi) || [];
    righePerSdi.set(f.idSdi, rs);
    let n = 0;
    for (const r of rs) tutteRighe.push([f.idSdi, n++, r]);
  }

  for (let i = 0; i < tutteRighe.length; i += LOTTO_R) {
    const lotto = tutteRighe.slice(i, i + LOTTO_R);
    const par = [];
    for (const [idSdi, n, r] of lotto) {
      const lottoFornitore = nz(estraiLotto(r, righePerSdi.get(idSdi), n));
      par.push(TENANT, idSdi, n, String(r.descrizione || ""), nz(r.unita),
        nz(Number(r.qty)), Number(r.totale) || 0, nz(Number(r.prezzo_unitario)),
        nz(r.codice_articolo), nz(Number(r.aliquota_iva)),
        nz(r.categoria), nz(r.sottocategoria), nz(r.classe), nz(r.l0_fonte),
        nz(r.conto), nz(r.conto_fonte), nz(r.codice), nz(r.nome), nz(r.metodo),
        nz(Number(r.prezzo_kg)), nz(r.centro), lottoFornitore);
    }
    await cli.query(
      `INSERT INTO riga (tenant_id,id_sdi,n,descrizione,unita,qty,totale,prezzo_unitario,
         codice_articolo,aliquota_iva,categoria,sottocategoria,classe,l0_fonte,
         conto,conto_fonte,ref_codice,ref_nome,ref_metodo,prezzo_kg,centro,lotto)
       VALUES ${segnaposti(lotto.length, 22)}`, par);
    nRighe += lotto.length;  // LOTTO_R ≤ 1000, 22 col ⇒ max 2979 par (< 65535 ok)
    process.stdout.write(`\r  righe ${nRighe}/${tutteRighe.length}`);
  }
  if (tutteRighe.length) process.stdout.write("\n");

  /* ---------------------------------------------------------- payload cache */
  /* Il payload lo costruisce build_reale.js --payload=, che e' l'UNICA
     implementazione delle metriche (D-033). Qui non si ricalcola nulla: si
     comprime e si scrive. Il giorno in cui una vista cambia definizione, cambia
     in un posto solo. */
  const tmp = path.join(ROOT, "tmp", "sync");
  fs.mkdirSync(tmp, { recursive: true });
  const fatte = [];
  /* D-155: le fatture che il cliente ha escluso dai prezzi (tabella `fattura_esclusa`, input umano), in un file che
     build_reale.js legge con --escluse=. Letta qui perche' qui c'e' gia' la connessione; se la tabella non c'e' ancora
     (schema non applicato) si va avanti senza, e lo si dice. */
  const fileEscluse = path.join(tmp, "fatture-escluse.txt");
  let nEscluse = 0;
  /* SAVEPOINT: siamo dentro la transazione del sync (BEGIN piu' su). Senza, una tabella assente la abortirebbe tutta. */
  await cli.query("SAVEPOINT escluse");
  try {
    const re = await cli.query("SELECT id_sdi FROM fattura_esclusa WHERE tenant_id=$1 ORDER BY id_sdi", [TENANT]);
    await cli.query("RELEASE SAVEPOINT escluse");
    fs.writeFileSync(fileEscluse, re.rows.map(x => x.id_sdi).join("\n") + "\n");
    nEscluse = re.rows.length;
  } catch (e) {
    await cli.query("ROLLBACK TO SAVEPOINT escluse");
    fs.writeFileSync(fileEscluse, "");
    console.log("  ⚠ fattura_esclusa non letta (" + String(e.message).split("\n")[0] + "): nessuna fattura esclusa dai prezzi");
  }
  console.log(`  fatture escluse dai prezzi: ${nEscluse}`);
  /* D-175: idem per le singole righe (`riga_esclusa`): «id SdI <tab> descrizione <tab> centesimi», letto da --righe-escluse= */
  const fileRighe = path.join(tmp, "righe-escluse.txt");
  let nRigheEsc = 0;
  await cli.query("SAVEPOINT righe_escluse");
  try {
    const rr = await cli.query("SELECT id_sdi, descrizione, totale_cent FROM riga_esclusa WHERE tenant_id=$1 ORDER BY id_sdi, descrizione, totale_cent", [TENANT]);
    await cli.query("RELEASE SAVEPOINT righe_escluse");
    fs.writeFileSync(fileRighe, rr.rows.map(x => [x.id_sdi, x.descrizione, x.totale_cent].join("\t")).join("\n") + (rr.rows.length ? "\n" : ""));
    nRigheEsc = rr.rows.length;
  } catch (e) {
    await cli.query("ROLLBACK TO SAVEPOINT righe_escluse");
    fs.writeFileSync(fileRighe, "");
    console.log("  ⚠ riga_esclusa non letta (" + String(e.message).split("\n")[0] + "): nessuna riga esclusa dai prezzi");
  }
  console.log(`  righe escluse dai prezzi: ${nRigheEsc}`);
  for (const fin of FINESTRE)
    if (!(fin in MESI_DI)) morte(`finestra sconosciuta: ${fin} (ammesse: ${Object.keys(MESI_DI).join(", ")})`);
  /* I PAYLOAD SI CALCOLANO IN PARALLELO (22/11). Le finestre sono indipendenti: stessi file di
   * ingresso, uscite diverse. In fila costavano ~2,2 s l'una (8-9 s per quattro, sul Pi); in
   * parallelo ~5 s in tutto. Ogni build_reale.js occupa ~280 MB: quanti insieme lo decide la
   * memoria libera (SYNC_PARALLELO forza il numero, 1 = come prima). La scrittura nel database
   * resta in fila e nell'ordine delle finestre, dentro la stessa transazione. */
  const pronti = await calcolaPayload(FINESTRE, fin => {
    const out = path.join(tmp, `payload-${fin}.json`);
    const args = ["scripts/build_reale.js", `--payload=${path.relative(ROOT, out)}`, `--escluse=${path.relative(ROOT, fileEscluse)}`,
      `--righe-escluse=${path.relative(ROOT, fileRighe)}`];
    if (MESI_DI[fin]) args.push(`--mesi=${MESI_DI[fin]}`);
    if (opz("tenant")) args.push(`--tenant=${opz("tenant")}`);   // D-165: i dati di QUEL locale, non data/reale
    return { out, args };
  });
  for (const fin of FINESTRE) {
    const out = pronti[fin];
    const json = fs.readFileSync(out);
    const p = JSON.parse(json);
    /* GUARDIA DEL CONTRATTO (D-049): il payload deve dichiarare la versione che questo
       processo ha calcolato. Se non coincide, build_reale.js e' cambiato sotto i piedi
       (o e' un vecchio file rimasto in tmp/): scrivere comunque significherebbe mettere
       in cache un payload che dichiara una versione che non e' la sua, cioe' disarmare
       proprio il controllo che api/_rotte/dati.js fara' a valle. */
    if (p.meta.contratto !== VERSIONE)
      morte(`il payload ${fin} dichiara contratto="${p.meta.contratto}" ma questo processo ` +
        `calcola "${VERSIONE}": non lo scrivo (build_reale.js cambiato durante il sync?)`);
    /* GUARDIA: la stessa di pubblica.sh, qui perche' la rotta di pubblicazione e'
       cambiata e una guardia che resta nella rotta vecchia non protegge niente.
       Un payload sintetico dietro il login reale e' il guasto peggiore possibile. */
    if (p.meta.fonte !== "aruba")
      morte(`il payload ${fin} dichiara fonte="${p.meta.fonte}": non sono le fatture vere, non lo scrivo`);
    const gz = zlib.gzipSync(json, { level: 9 });

    /* `verificato` si scrive QUI insieme a `generato`, con lo stesso `now()`: un sync
     * riuscito e' per definizione anche una verifica riuscita. Le due colonne divergono
     * solo nel ramo del SALTO, dove il notturno tocca `verificato` e lascia `generato`
     * fermo (scripts/tocca_verifica.js). Vedi la nota in schema.sql. */
    await cli.query(
      `INSERT INTO payload_cache (tenant_id,finestra,generato,verificato,dal,al,fonte,fatture,righe,byte_json,contratto,gz)
       VALUES ($1,$2,now(),now(),$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (tenant_id,finestra) DO UPDATE SET
         generato=now(), verificato=now(), dal=EXCLUDED.dal, al=EXCLUDED.al, fonte=EXCLUDED.fonte,
         fatture=EXCLUDED.fatture, righe=EXCLUDED.righe,
         byte_json=EXCLUDED.byte_json, contratto=EXCLUDED.contratto, gz=EXCLUDED.gz`,
      [TENANT, fin, p.meta.periodo.da, p.meta.periodo.a, p.meta.fonte,
       (p.acquisti || []).length, p.meta.copertura.righe, json.length, VERSIONE, gz]);
    fatte.push({ fin, json: json.length, gz: gz.length,
      fatture: (p.acquisti || []).length, dal: p.meta.periodo.da, al: p.meta.periodo.a });
    fs.unlinkSync(out);
  }

  const dopo = Number((await cli.query(
    "SELECT count(*)::int n FROM fattura WHERE tenant_id=$1", [TENANT])).rows[0].n);
  const ms = Date.now() - t0;
  await cli.query(
    `INSERT INTO sync_log (tenant_id,fatture_in,fatture_nuove,righe_in,finestre,ms,esito)
     VALUES ($1,$2,$3,$4,$5,$6,'ok')`,
    [TENANT, fatture.length, dopo - prima, nRighe, FINESTRE.join(","), ms]);
  await cli.query("COMMIT");

  /* Controllo incrociato DOPO il commit: la somma nel database deve coincidere con
     quella del file. Se non coincide, il sito mostrerebbe una spesa diversa da quella
     confermata da Walter al centesimo, e nessuno lo noterebbe. */
  const q = await cli.query(
    `SELECT count(*)::int f, coalesce(sum(netto_a_pagare),0)::numeric s
       FROM fattura WHERE tenant_id=$1`, [TENANT]);
  const attesoEuro = fatture.reduce((t, f) => t + (Number(f.netto_a_pagare) || 0), 0);
  const scarto = Math.abs(Number(q.rows[0].s) - attesoEuro);

  console.log(`\n✓ sync in ${(ms / 1000).toFixed(1)}s`);
  console.log(`  fatture: ${dopo} nel DB (${dopo - prima >= 0 ? "+" : ""}${dopo - prima} rispetto a prima) · righe: ${nRighe}`);
  if (nSenzaRighe) console.log(`  ⚠ ${nSenzaRighe} fatture senza idSdi o senza data: NON caricate`);
  console.log(`  somma netto a pagare: ${Number(q.rows[0].s).toLocaleString("it-IT")} € · scarto dal file: ${scarto.toFixed(2)} €`);
  for (const x of fatte)
    console.log(`  payload ${x.fin.padEnd(6)} ${x.dal} → ${x.al} · ${x.fatture} fatture · ` +
      `${(x.json / 1048576).toFixed(2)} MB json → ${(x.gz / 1048576).toFixed(2)} MB gzip`);
  console.log(`  contratto: ${VERSIONE}`);

  /* CIO' CHE RESTA INDIETRO SI DICE AD ALTA VOCE, e si dice DOPO la lista dei successi:
     un avviso in cima a 60 righe di output non lo legge nessuno. Non e' un errore — un
     sync parziale puo' essere voluto — ma e' l'esatta condizione che il 16/09 ha messo
     in vetrina KPI vecchi. `pubblica.sh` la trasforma in STOP prima di un deploy. */
  if (PARZIALE.length) {
    const q2 = await cli.query(
      `SELECT finestra, coalesce(contratto,'?') c, generato FROM payload_cache
         WHERE tenant_id=$1 AND finestra = ANY($2)`, [TENANT, PARZIALE]);
    const vecchie = q2.rows.filter(r => r.c !== VERSIONE);
    console.log(`\n⚠ NON rigenerate: ${PARZIALE.join(", ")} (hai passato --finestre)`);
    if (vecchie.length)
      console.log(`⚠ di queste, ${vecchie.length} hanno un contratto DIVERSO da ${VERSIONE}: ` +
        vecchie.map(r => `${r.finestra}=${r.c}`).join(", ") +
        `\n  il sito risponderebbe 409 su quelle finestre. Rimedio: node scripts/sync.js --url=… ` +
        `--finestre=${CONTRATTO.FINESTRE.join(",")}`);
  }
  await cli.end();

  if (scarto > 0.05) {
    console.error(`\n✗ scarto di ${scarto.toFixed(2)} € fra database e file: il sito mostrerebbe un totale diverso da quello validato`);
    process.exit(1);
  }
})().catch(async e => { console.error("\n✗ " + (e && e.message ? e.message : e)); process.exit(1); });
