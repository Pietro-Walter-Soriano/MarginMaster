#!/usr/bin/env node
/* MEDUZA · analisi_affidabilita.js — quanto contano davvero i pezzi del punteggio di affidabilità (D-195, D-211).
 *
 *   cd /home/pi/.openclaw/workspace-meduza
 *   set -a && . ./.env.local && set +a
 *   node scripts/analisi_affidabilita.js --tenant=meduza --url="$DATABASE_URL_UNPOOLED"      (sola lettura: solo SELECT)
 *   node scripts/analisi_affidabilita.js --tenant=tuka   --url="$DATABASE_URL_UNPOOLED" --mesi=12
 *
 * Walter, 31/10: «punteggio da migliorare (vedi statisticamente quanto conta)». Questo script NON cambia il punteggio: misura, sui dati
 * veri, cosa succede se si cambiano soglie e pesi, e lo scrive in numeri. Le conclusioni le trae chi legge, con Walter.
 *
 * COSA MISURA
 *  1. Quanti fornitori hanno un punteggio oggi (servono 3 serie con 3 acquisti e 6 passaggi) e come sono distribuiti.
 *  2. Quanto pesano i due pezzi: frequenza dei rincari e entita' dei rincari. Se i due si muovono insieme (correlazione alta) uno e'
 *     ridondante; se uno non distingue i fornitori (varianza bassa) il suo peso e' sprecato.
 *  3. La TOLLERANZA (1%): quante variazioni sparirebbero o comparirebbero con 0,5%, 1%, 2%, 3%. Troppo bassa = arrotondamenti di fattura
 *     letti come rincari; troppo alta = rincari veri persi.
 *  4. Le SOGLIE di copertura (3 serie, 3 acquisti, 6 passaggi): quanti fornitori entrano o escono con soglie piu' larghe o piu' strette.
 *  5. Le BANDE (80 / 55): quanti fornitori per banda, e se con le bande a percentili il quadro cambia.
 *  6. La STABILITA': lo stesso fornitore, punteggio sul primo e sul secondo semestre. Se il punteggio non si ripete (correlazione
 *     bassa) misura rumore, non comportamento. E' il test che dice piu' di tutti se il punteggio serve.
 *  7. Il PESO DELLA SPESA: lo score pesato per spesa contro quello non pesato (un prodotto da 3 € pesa come uno da 3.000 €?).
 *
 * SI FERMA se i dati non bastano: niente cifre inventate.
 */
"use strict";
const path = require("path");
const { Client } = require("pg");
const AF = require(path.join(__dirname, "..", "src", "affidabilita.js"));
const MT = require(path.join(__dirname, "..", "src", "match.js"));

const arg = n => { const p = process.argv.find(a => a.startsWith("--" + n + "=")); return p ? p.slice(n.length + 3) : null; };
const URL_DB = arg("url") || process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
const TENANT = arg("tenant") || "meduza";
const MESI = Number(arg("mesi")) || 12;
if (!URL_DB) { console.error("manca --url (o DATABASE_URL_UNPOOLED)"); process.exit(1); }

const r1 = v => (v == null ? "n/d" : (Math.round(v * 10) / 10).toLocaleString("it-IT"));
const media = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const mediana = a => { if (!a.length) return null; const b = a.slice().sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const percentile = (a, p) => { if (!a.length) return null; const b = a.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p / 100 * b.length))]; };
function correlazione(x, y) {
  const n = x.length; if (n < 5) return null;
  const mx = media(x), my = media(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}
const isto = (a, lim) => lim.map((l, i) => ({ da: i ? lim[i - 1] : -Infinity, a: l, n: a.filter(v => v >= (i ? lim[i - 1] : -Infinity) && v < l).length }));

(async () => {
  const cli = new Client({ connectionString: URL_DB, ssl: /localhost|127\.0\.0\.1/.test(URL_DB) ? false : { rejectUnauthorized: false } });
  await cli.connect();
  await cli.query("SET default_transaction_read_only = on");
  const fine = (await cli.query("SELECT max(data)::text d FROM fattura WHERE tenant_id=$1", [TENANT])).rows[0].d;
  if (!fine) { console.error("nessuna fattura per " + TENANT); process.exit(1); }
  const d0 = new Date(fine + "T12:00:00"); d0.setMonth(d0.getMonth() - MESI);
  const da = d0.toISOString().slice(0, 10);
  const q = await cli.query(
    `SELECT f.fornitore, f.data::text AS data, r.descrizione, r.unita, r.qty, r.totale, r.prezzo_unitario
       FROM riga r JOIN fattura f ON f.tenant_id=r.tenant_id AND f.id_sdi=r.id_sdi
      WHERE r.tenant_id=$1 AND f.data BETWEEN $2 AND $3 AND NOT f.e_nota_credito AND f.fornitore IS NOT NULL
        AND r.totale > 0 AND r.qty > 0`, [TENANT, da, fine]);
  await cli.end();
  const righe = q.rows.map(r => ({ fornitore: r.fornitore, prodotto: MT.nomeProdotto ? MT.nomeProdotto(r.descrizione) : r.descrizione,
    unita: String(r.unita || "").toUpperCase(), data: r.data, p: Number(r.prezzo_unitario) > 0 ? Number(r.prezzo_unitario) : Number(r.totale) / Number(r.qty), t: Number(r.totale) }))
    .filter(r => r.p > 0);
  console.log("\n=== " + TENANT + " · " + da + " → " + fine + " (" + MESI + " mesi) · " + righe.length + " righe ===");
  if (righe.length < 500) { console.log("Troppo poche righe per una statistica: mi fermo."); return; }

  /* 1. copertura e distribuzione oggi */
  const forn = AF.perFornitore(righe);
  const conScore = forn.filter(f => f.score != null);
  console.log("\n1) COPERTURA OGGI: " + forn.length + " fornitori, " + conScore.length + " con punteggio (" + r1(conScore.length / forn.length * 100) + "%). "
    + "Spesa coperta: " + r1(conScore.reduce((s, f) => s + f.spesa, 0) / forn.reduce((s, f) => s + f.spesa, 0) * 100) + "% del totale.");
  const sc = conScore.map(f => f.score);
  if (sc.length) console.log("   punteggio: min " + Math.min(...sc) + " · p25 " + percentile(sc, 25) + " · mediana " + mediana(sc) + " · p75 " + percentile(sc, 75) + " · max " + Math.max(...sc));
  console.log("   istogramma: " + isto(sc, [20, 40, 55, 70, 80, 90, 101]).map(b => (b.da === -Infinity ? "<" + b.a : b.da + "-" + (b.a - 1)) + ": " + b.n).join(" | "));

  /* 2. i due pezzi */
  const fr = conScore.map(f => f.frequenza), en = conScore.map(f => f.rincaroMedio);
  console.log("\n2) I DUE PEZZI. Frequenza dei rincari (% dei passaggi): mediana " + r1(mediana(fr)) + ", dev. standard " + r1(Math.sqrt(media(fr.map(v => (v - media(fr)) ** 2)))) +
    ". Entita' media del rincaro (%): mediana " + r1(mediana(en)) + ", dev. standard " + r1(Math.sqrt(media(en.map(v => (v - media(en)) ** 2)))) + ".");
  const cr = correlazione(fr, en);
  console.log("   correlazione frequenza↔entita': " + (cr == null ? "n/d" : Math.round(cr * 100) / 100) + (cr != null && Math.abs(cr) > 0.7 ? "  → i due pezzi dicono quasi la stessa cosa: uno e' ridondante" : cr != null && Math.abs(cr) < 0.3 ? "  → misurano cose diverse: servono tutti e due" : ""));
  const pesoFreq = conScore.map(f => AF.PESO_FREQ * f.frequenza / 100), pesoEnt = conScore.map(f => AF.PESO_ENTITA * Math.min(1, f.rincaroMedio / AF.RINCARO_PIENO));
  console.log("   quanto toglie ciascuno al punteggio, in media: frequenza −" + r1(media(pesoFreq)) + " punti, entita' −" + r1(media(pesoEnt)) + " punti (su 100). "
    + "Quanti fornitori toccano il tetto dell'entita' (≥" + AF.RINCARO_PIENO + "%): " + conScore.filter(f => f.rincaroMedio >= AF.RINCARO_PIENO).length + ".");

  /* 3. tolleranza: si ricalcolano le variazioni con altre soglie, sulle stesse serie */
  console.log("\n3) TOLLERANZA (oggi " + AF.TOL_PCT + "%). Variazioni di prezzo contate come rincari con tolleranze diverse:");
  const serieOgg = AF.serie(righe).filter(s => s.valutabile);
  const conTol = tol => {
    let su = 0, giu = 0, fermi = 0;
    for (const s of serieOgg) {
      const pg = AF.prezziGiorno(righe.filter(r => r.fornitore === s.fornitore && r.prodotto === s.prodotto && (r.unita || "") === s.unita).map(r => ({ d: r.data, p: r.p, t: r.t })));
      for (let i = 1; i < pg.length; i++) { const pc = (pg[i].p - pg[i - 1].p) / pg[i - 1].p * 100; if (pc > tol) su++; else if (pc < -tol) giu++; else fermi++; }
    }
    return { su, giu, fermi, tot: su + giu + fermi };
  };
  for (const t of [0.5, 1, 2, 3, 5]) { const x = conTol(t); console.log("   tolleranza " + t + "%: rincari " + x.su + " (" + r1(x.su / x.tot * 100) + "%) · ribassi " + x.giu + " · fermi " + x.fermi); }

  /* 4. soglie di copertura: quanti fornitori avrebbero un punteggio con soglie diverse */
  console.log("\n4) SOGLIE DI COPERTURA (oggi: 3 serie, 6 passaggi). Fornitori con punteggio:");
  const copre = (minSerie, minPas) => forn.filter(f => { const v = f.prodotti.filter(s => s.valutabile && s.passaggi > 0); return v.length >= minSerie && v.reduce((a, s) => a + s.passaggi, 0) >= minPas; }).length;
  for (const [a, b] of [[2, 4], [3, 6], [4, 8], [5, 10]]) console.log("   ≥" + a + " serie e ≥" + b + " passaggi: " + copre(a, b) + " fornitori");

  /* 5. bande */
  console.log("\n5) BANDE. Oggi (≥80 stabile, 55-79 da tenere d'occhio, <55 sale spesso): " + AF.BANDE.map(b => b[1] + " " + conScore.filter(f => f.banda === b[1]).length).join(" | "));
  if (sc.length >= 8) console.log("   a percentili (top 50% / 30% / ultimo 20%): soglie " + percentile(sc, 50) + " e " + percentile(sc, 20) + " → serve decidere se le bande devono essere assolute o relative.");

  /* 6. stabilita' nel tempo: primo contro secondo semestre */
  const meta = new Date(da + "T12:00:00"); meta.setMonth(meta.getMonth() + Math.floor(MESI / 2));
  const m = meta.toISOString().slice(0, 10);
  const A = AF.perFornitore(righe.filter(r => r.data < m)).filter(f => f.score != null), B = AF.perFornitore(righe.filter(r => r.data >= m)).filter(f => f.score != null);
  const bm = new Map(B.map(f => [f.fornitore, f.score]));
  const coppie = A.filter(f => bm.has(f.fornitore)).map(f => [f.score, bm.get(f.fornitore)]);
  console.log("\n6) STABILITA' NEL TEMPO (primo contro secondo semestre): " + coppie.length + " fornitori con punteggio in entrambi.");
  if (coppie.length >= 8) {
    const c = correlazione(coppie.map(x => x[0]), coppie.map(x => x[1])), diff = coppie.map(x => Math.abs(x[0] - x[1]));
    console.log("   correlazione: " + (c == null ? "n/d" : Math.round(c * 100) / 100) + " · differenza media " + r1(media(diff)) + " punti, mediana " + r1(mediana(diff)) + ".");
    console.log("   " + (c == null ? "" : c >= 0.6 ? "→ il punteggio si ripete: misura un comportamento del fornitore." : c >= 0.3 ? "→ si ripete a meta': utile come indizio, non come giudizio." : "→ NON si ripete: oggi misura piu' rumore che comportamento."));
  } else console.log("   troppo pochi fornitori per dirlo: servono piu' mesi di dati.");

  /* 7. pesare per spesa o no */
  const senzaPeso = conScore.map(f => {
    const v = f.prodotti.filter(s => s.valutabile && s.passaggi > 0);
    const fq = media(v.map(s => s.rincari / s.passaggi)), en2 = media(v.map(s => s.rincaroMedio));
    return Math.round(Math.max(0, Math.min(100, 100 - AF.PESO_FREQ * fq - AF.PESO_ENTITA * Math.min(1, en2 / AF.RINCARO_PIENO))));
  });
  const dif = conScore.map((f, i) => Math.abs(f.score - senzaPeso[i]));
  console.log("\n7) PESARE PER SPESA. Punteggio pesato (oggi) contro non pesato: differenza media " + r1(media(dif)) + " punti, massima " + Math.max(...dif) + "; "
    + conScore.filter((f, i) => Math.abs(f.score - senzaPeso[i]) >= 10).length + " fornitori cambiano di 10 punti o piu'. "
    + "Correlazione fra i due: " + (correlazione(conScore.map(f => f.score), senzaPeso) == null ? "n/d" : Math.round(correlazione(conScore.map(f => f.score), senzaPeso) * 100) / 100) + ".");
  /* 8. i rincari piu' grandi: sono veri o sono errori di dato (descrizione che cambia prodotto, unita' diversa, quantita' sbagliata)? */
  const passi = [];
  for (const s of serieOgg) {
    const pg = AF.prezziGiorno(righe.filter(r => r.fornitore === s.fornitore && r.prodotto === s.prodotto && (r.unita || "") === s.unita).map(r => ({ d: r.data, p: r.p, t: r.t })));
    for (let i = 1; i < pg.length; i++) { const pc = (pg[i].p - pg[i - 1].p) / pg[i - 1].p * 100; if (pc > AF.TOL_PCT) passi.push({ f: s.fornitore, pr: s.prodotto, u: s.unita, pc, d0: pg[i - 1].d, d1: pg[i].d, p0: pg[i - 1].p, p1: pg[i].p }); }
  }
  passi.sort((a, b) => b.pc - a.pc);
  console.log("\n8) I 15 RINCARI PIU' GRANDI (su " + passi.length + "). Mediana dei rincari: " + r1(mediana(passi.map(x => x.pc))) + "%, p90 " + r1(percentile(passi.map(x => x.pc), 90)) + "%, oltre 50%: " + passi.filter(x => x.pc > 50).length + ", oltre 100%: " + passi.filter(x => x.pc > 100).length + ".");
  for (const x of passi.slice(0, 15)) console.log("   +" + r1(x.pc) + "%  " + x.f.slice(0, 26) + " · " + String(x.pr).slice(0, 38) + " [" + x.u + "]  " + x.d0 + " " + r1(x.p0) + " → " + x.d1 + " " + r1(x.p1));
  const grandi = new Set(passi.filter(x => x.pc > 50).map(x => x.f + "\u0000" + x.pr + "\u0000" + (x.u || "")));
  const senzaGrandi = AF.perFornitore(righe.filter(r => !grandi.has(r.fornitore + "\u0000" + r.prodotto + "\u0000" + (r.unita || "")))).filter(f => f.score != null);
  console.log("   (le voci che non sono merce — cauzioni, diritti, manodopera, servizi, trasporti — sono GIA' escluse da D-212: quello che resta qui e' merce)");
  console.log("   escludendo le serie con un rincaro oltre il 50%: " + senzaGrandi.length + " fornitori con punteggio (contro " + conScore.length + "); punteggio mediano " + mediana(senzaGrandi.map(f => f.score)) + " (contro " + mediana(sc) + ")");
  /* 9. cosa esclude la regola D-212: va letto, perche' una merce vera esclusa per sbaglio sparirebbe dal punteggio */
  const esclusi = new Map();
  for (const r of righe) if (!AF.eMerce(r.prodotto)) { const k = r.fornitore + " · " + r.prodotto; const e = esclusi.get(k) || { n: 0, t: 0 }; e.n++; e.t += r.t; esclusi.set(k, e); }
  const elEsc = [...esclusi.entries()].sort((a, b) => b[1].t - a[1].t);
  console.log("\n9) VOCI ESCLUSE perche' non sono merce (D-212): " + elEsc.length + " (" + r1(elEsc.reduce((s, x) => s + x[1].t, 0) / righe.reduce((s, r) => s + r.t, 0) * 100) + "% della spesa). Le prime 25 per spesa:");
  for (const [k, v] of elEsc.slice(0, 25)) console.log("   " + k.slice(0, 80) + "  (" + v.n + " righe, " + r1(v.t) + " €)");
  console.log("\nFatto. Nessuna cifra e' stata scritta sul database.");
})().catch(e => { console.error("ERRORE", e && e.message || e); process.exit(1); });
