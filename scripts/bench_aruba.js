/* MEDUZA — banco di misura: finto Aruba -> aruba.js -> fatturapa.js -> match.js.

   Differenza da check_aruba.js: quello prova i CONTRATTI (paginazione, token,
   403, file rotto). Questo MISURA la QUALITA' del match su un corpus realistico
   con verita' a terra, e ricalibra soglia/margine.

   Le 4 metriche, in ordine di importanza:
     1. SBAGLIATI  righe matchate su una referenza DIVERSA da quella attesa.
                   Il costo peggiore: entra nel food cost e non si vede.
     2. FALSI SI'  righe che dovevano essere RIFIUTATE e sono state accettate
                   (decoy: gamberi cotti, bufala, parmigiano 36 mesi).
     3. PERSI      righe con referenza attesa finite in coda. Costa lavoro
                   manuale, ma e' VISIBILE: la coda si smaltisce.
     4. COPERTURA  la metrica che inganna: sale abbassando la soglia, comprando
                   errori di tipo 1 e 2. Va letta solo insieme alle altre.

   Regola di calibrazione: si massimizza il richiamo SOTTO IL VINCOLO di zero
   errori di tipo 1 e 2. Non si fa una media pesata: gli errori non sono
   commensurabili, e una F1 li mescolerebbe come se lo fossero.                */

const http = require("http");
const path = require("path");
const A = require(path.join(__dirname, "..", "src", "aruba.js"));
const F = require(path.join(__dirname, "..", "src", "fatturapa.js"));
const M = require(path.join(__dirname, "..", "src", "match.js"));
const tass = require(path.join(__dirname, "..", "config", "tassonomia.json"));
const conti = require(path.join(__dirname, "..", "config", "conti.json"));
const G = require(path.join(__dirname, "gen_fatture_aruba.js"));

const ARG = process.argv.slice(2);
const has = f => ARG.indexOf(f) >= 0;

/* ============================================ finto Aruba sul corpus vero
   Stessi contratti della doc usati da check_aruba.js (sez. 5.1, 9.1, 9.6), ma
   l'archivio e' il corpus generato: 120 fatture su 12 mesi, paginate a 100
   come il vero Aruba, cosi' si esercita anche la paginazione reale.          */
function finoAruba(cfg) {
  const c = cfg;
  const archivio = c.corpus.fatture.map((f, i) => ({
    id: String(i + 1),
    filename: `IT${f.piva}_${f.prog}.xml.p7m`,
    idSdi: String(500000 + i),
    creationDate: f.data + "T09:00:00.000Z",
    xml: G.fatturaXml(f),
    fattura: f,
  }));
  let token = "tok-0";
  const conteggio = { signin: 0, elenco: 0, contenuto: 0 };

  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const invia = (s, o, t) => {
      res.writeHead(s, { "Content-Type": "application/json;charset=UTF-8" });
      res.end(t != null ? t : JSON.stringify(o));
    };
    if (req.method === "POST" && u.pathname === "/auth/signin") {
      let b = ""; req.on("data", d => (b += d));
      req.on("end", () => {
        conteggio.signin++;
        const p = new URLSearchParams(b);
        if (p.get("username") !== c.username || p.get("password") !== c.password)
          return invia(400, { error: "invalid_grant" });
        token = "tok-" + conteggio.signin;
        return invia(200, { access_token: token, token_type: "bearer", expires_in: 1800 });
      });
      return;
    }
    if ((req.headers.authorization || "") !== "Bearer " + token) return invia(401, null, "");

    if (u.pathname === "/services/invoice/in/findByUsername") {
      conteggio.elenco++;
      let el = archivio.slice();
      const dal = u.searchParams.get("startDate"), al = u.searchParams.get("endDate");
      if (dal) el = el.filter(v => v.creationDate.slice(0, 10) >= dal);
      if (al) el = el.filter(v => v.creationDate.slice(0, 10) <= al);
      const size = Math.min(100, Number(u.searchParams.get("size")) || 100);
      const page = Number(u.searchParams.get("page")) || 1;
      const totalPages = Math.max(1, Math.ceil(el.length / size));
      const fetta = el.slice((page - 1) * size, page * size);
      return invia(200, {
        errorCode: "0000",
        content: fetta.map(v => ({
          id: v.id, filename: v.filename, idSdi: v.idSdi, file: null,
          invoiceType: "FPR12", docType: "in",
          sender: { description: v.fattura.fornitore, countryCode: "IT", vatCode: v.fattura.piva },
          receiver: { description: "MEDUZA S.R.L.", countryCode: "IT", vatCode: "08411150728" },
          invoices: [{ invoiceDate: v.creationDate, number: v.fattura.numero, status: "Consegnata" }],
          creationDate: v.creationDate, lastUpdate: v.creationDate, pddAvailable: true,
        })),
        last: page >= totalPages, totalElements: el.length, totalPages,
        size, number: page, first: page === 1, numberOfElements: fetta.length,
      });
    }
    if (u.pathname === "/services/invoice/in/getInvoiceWithUnsignedFile") {
      conteggio.contenuto++;
      const fn = u.searchParams.get("filename"), id = u.searchParams.get("invoiceId");
      const v = archivio.find(x => (fn && x.filename === fn) || (id && x.id === id));
      if (!v) return invia(200, { errorCode: "0003", errorDescription: "non trovata" });
      return invia(200, {
        errorCode: null, id: v.id, filename: v.filename, idSdi: v.idSdi,
        invoiceType: "FPR12", docType: "in", signed: true, pddAvailable: true,
        sender: { description: v.fattura.fornitore, countryCode: "IT", vatCode: v.fattura.piva },
        creationDate: v.creationDate,
        unsignedFile: Buffer.from(v.xml, "utf8").toString("base64"),
      });
    }
    return invia(404, { errorCode: "0404" });
  });
  return new Promise(r => srv.listen(0, "127.0.0.1", () =>
    r({ base: "http://127.0.0.1:" + srv.address().port, conteggio, archivio,
        chiudi: () => new Promise(x => srv.close(x)) })));
}

/* ==================================================================== misura */
function misura(righeClass, vt, P) {
  const m = { tot: 0, merce: 0, attesi: 0, corretti: 0, sbagliati: [], falsi_si: [],
              persi: [], euro_tot: 0, euro_corretti: 0, euro_persi: 0, per_deformazione: {} };
  for (const rc of righeClass) {
    const riga = rc.riga;
    const gt = vt.get(riga.descrizione);
    if (!gt) continue;
    m.tot++;
    const eur = Math.abs(Number(riga.totale) || 0);
    m.euro_tot += eur;
    const d = gt.deformazione;
    const pd = m.per_deformazione[d] || (m.per_deformazione[d] = { n: 0, ok: 0, ko: 0, persi: 0 });
    pd.n++;

    if (gt.atteso) {
      m.attesi++; m.merce++;
      if (!rc.L2.ok) { m.persi.push({ d: riga.descrizione, atteso: gt.atteso, motivo: rc.L2.motivo, def: d, eur });
                       m.euro_persi += eur; pd.persi++; }
      else if (rc.L2.codice === gt.atteso) { m.corretti++; m.euro_corretti += eur; pd.ok++; }
      else { m.sbagliati.push({ d: riga.descrizione, atteso: gt.atteso, ottenuto: rc.L2.codice,
                                score: rc.L2.score, metodo: rc.L2.metodo, def: d, eur }); pd.ko++; }
    } else if (!gt.servizio && !gt.accessoria) {
      /* doveva essere rifiutata */
      if (rc.L2.ok) { m.falsi_si.push({ d: riga.descrizione, ottenuto: rc.L2.codice, score: rc.L2.score,
                                        perche: gt.perche, eur }); pd.ko++; }
      else pd.ok++;
    } else {
      /* servizi/utenze/accessorie: NON devono matchare una referenza food, ma il
         conto deve arrivare dal fornitore (L1). Il vero errore qui e' un match. */
      if (rc.L2.ok) m.falsi_si.push({ d: riga.descrizione, ottenuto: rc.L2.codice, score: rc.L2.score,
                                      perche: gt.servizio ? "riga di servizio/utenza" : "spesa accessoria", eur });
      else pd.ok++;
    }
  }
  m.richiamo = m.attesi ? +(100 * m.corretti / m.attesi).toFixed(1) : null;
  m.precisione = (m.corretti + m.sbagliati.length + m.falsi_si.length)
    ? +(100 * m.corretti / (m.corretti + m.sbagliati.length + m.falsi_si.length)).toFixed(1) : null;
  return m;
}

/* griglia soglia x margine: si muovono i parametri di match.js e si rimisura.
   Serve a sapere se 0.62/0.08 sono un punto scelto o un punto capitato. */
function griglia(fatture, ctx, vt) {
  const orig = { S: M.P.SOGLIA, MG: M.P.MARGINE };
  const out = [];
  for (const S of [0.50, 0.54, 0.58, 0.62, 0.66, 0.70, 0.74]) {
    for (const MG of [0.00, 0.04, 0.08, 0.12]) {
      M.P.SOGLIA = S; M.P.MARGINE = MG;
      const r = M.classificaFatture(fatture, ctx);
      const m = misura(r.righe, vt, M.P);
      out.push({ S, MG, corretti: m.corretti, attesi: m.attesi, sbagliati: m.sbagliati.length,
                 falsi_si: m.falsi_si.length, persi: m.persi.length, richiamo: m.richiamo,
                 precisione: m.precisione, cop_euro: r.contatore.copertura_euro_pct });
    }
  }
  M.P.SOGLIA = orig.S; M.P.MARGINE = orig.MG;
  return out;
}

/* ====================================================================== main */
(async function () {
  const corpus = G.generaCorpus({ seed: 20260911 });
  const vt = G.veritaATerra(corpus);
  const srv = await finoAruba({ username: "meduza@test.it", password: "pw", corpus });

  const cfg = { username: "meduza@test.it", password: "pw",
                baseAuth: srv.base, baseWs: srv.base };

  /* la catena vera: elenco paginato -> XML base64 -> parse -> match */
  const es = await A.scarica(cfg, { fatturapa: F, dal: "2025-09-01", al: "2026-12-31" });
  await srv.chiudi();

  console.log("=== TRASPORTO (finto Aruba, contratti della doc)");
  console.log(`  elencate ${es.elencate} · scaricate ${es.scaricate} · errori ${es.errori.length} · duplicate ${es.saltate_duplicate}`);
  console.log(`  chiamate: signin ${srv.conteggio.signin} · elenco ${srv.conteggio.elenco} · contenuto ${srv.conteggio.contenuto}`);
  console.log(`  fatture parsate ${es.fatture.length} · avvisi parser ${es.avvisi.length}`);

  if (es.errori.length) {
    console.log("  ERRORI:");
    for (const e of es.errori.slice(0, 5)) console.log(`    ${e.filename}: ${e.errore}`);
  }

  /* nota di credito: il segno deve essere negativo */
  const nc = es.fatture.filter(f => f.e_nota_credito);
  const negative = nc.filter(f => f.righe.every(r => r.totale == null || r.totale <= 0));
  console.log(`  note di credito ${nc.length}, con righe negative ${negative.length}`);

  /* le fatture arrivano in forma perMatch: le riporto in forma seed per classificaFatture */
  const perSeed = es.fatture.map(f => ({
    data: f.data, fornitore: f.fornitore, piva: f.piva,
    righe: f.righe.map(r => ({ descrizione: r.descrizione, unita: r.unita, qty: r.qty, totale: r.totale })),
  }));

  const IDX = M.costruisci(tass);
  const ctx = { indice: IDX, tassonomia: tass, conti };
  const res = M.classificaFatture(perSeed, ctx);
  const m = misura(res.righe, vt, M.P);

  console.log(`\n=== MATCH con soglia ${M.P.SOGLIA} margine ${M.P.MARGINE}`);
  console.log(`  righe valutate ${m.tot} · con referenza attesa ${m.attesi}`);
  console.log(`  1. SBAGLIATI (referenza errata) : ${m.sbagliati.length}`);
  console.log(`  2. FALSI SI' (dovevano rifiutare): ${m.falsi_si.length}`);
  console.log(`  3. PERSI     (in coda)          : ${m.persi.length}`);
  console.log(`  richiamo ${m.richiamo}% · precisione ${m.precisione}%`);
  console.log(`  copertura euro complessiva ${res.contatore.copertura_euro_pct}% (include servizi e utenze)`);

  console.log("\n  per deformazione (n / ok / errati / persi):");
  for (const [k, v] of Object.entries(m.per_deformazione).sort((a, b) => b[1].n - a[1].n))
    console.log(`    ${k.padEnd(16)} ${String(v.n).padStart(3)} / ${String(v.ok).padStart(3)} / ${String(v.ko).padStart(3)} / ${String(v.persi).padStart(3)}`);

  if (m.sbagliati.length) {
    console.log("\n  ⚠️ SBAGLIATI — l'errore che non si vede nel cruscotto:");
    for (const s of m.sbagliati.slice(0, 12))
      console.log(`    "${s.d}"\n        atteso ${s.atteso} → ottenuto ${s.ottenuto} (${s.metodo} ${s.score}) [${s.def}]`);
  }
  if (m.falsi_si.length) {
    console.log("\n  ⚠️ FALSI SI' — accettate e non dovevano:");
    for (const s of m.falsi_si.slice(0, 12))
      console.log(`    "${s.d}"\n        → ${s.ottenuto} (score ${s.score}) — ${s.perche}`);
  }
  if (m.persi.length && has("--persi")) {
    console.log("\n  PERSI (in coda, costo visibile):");
    for (const s of m.persi.slice(0, 40))
      console.log(`    "${s.d}" [${s.def}]\n        atteso ${s.atteso} · ${s.motivo}`);
  }

  console.log("\n=== CODA (cosa vedrebbe chi la smaltisce, ordinata per euro)");
  for (const g of res.coda.lista(10))
    console.log(`  ${String(g.euro).padStart(9)} €  x${String(g.n).padStart(2)}  ${g.descrizione}\n              ${g.motivo}`);

  if (has("--griglia")) {
    console.log("\n=== GRIGLIA soglia x margine (corretti/attesi · sbagliati · falsiSi · persi)");
    console.log("  soglia marg  corretti  sbag  falsi  persi  richiamo  precis");
    for (const g of griglia(perSeed, ctx, vt)) {
      const flag = (g.sbagliati || g.falsi_si) ? " ✗" : "  ";
      const cur = (g.S === 0.62 && g.MG === 0.08) ? " ←attuale" : "";
      console.log(`  ${g.S.toFixed(2)}  ${g.MG.toFixed(2)}  ${String(g.corretti).padStart(4)}/${g.attesi}  ${String(g.sbagliati).padStart(4)}  ${String(g.falsi_si).padStart(5)}  ${String(g.persi).padStart(5)}  ${String(g.richiamo).padStart(7)}%  ${String(g.precisione).padStart(6)}%${flag}${cur}`);
    }
  }

  const grave = m.sbagliati.length + m.falsi_si.length;
  console.log(`\n${grave ? "BENCH: " + grave + " ERRORI GRAVI (tipo 1+2)" : "BENCH OK — 0 errori gravi"} · persi ${m.persi.length}/${m.attesi} · richiamo ${m.richiamo}%`);
  process.exit(0);
})().catch(e => { console.error("BENCH FALLITO:", e && e.message, e && e.causa || ""); process.exit(1); });
