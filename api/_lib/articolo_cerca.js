/* MEDUZA · articolo_cerca.js — ricerca APPROSSIMATA di un articolo di fattura per nome (e fornitore), lato server.
 *
 * Perche' esiste: chi parla (la voce, il bot) storpia i nomi («pomodori tedone», «mozzarella bufala volpe rosa»). Il cruscotto cerca nel browser;
 * qui la stessa idea sta in UN posto, cosi' la voce non ha un catalogo suo. Nessun modello, nessun SQL libero: parole normalizzate (senza accenti),
 * somiglianza per parola (uguale, prefisso, 1-2 errori di battitura), punteggio medio sulle parole cercate. Un falso positivo e' peggio di nessun
 * match: sotto SOGLIA non risponde, e se due articoli di fornitori o nomi diversi stanno a testa a testa lo DICE (`ambiguo`) invece di scegliere. */
"use strict";

const NORM = x => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const TOK = x => NORM(x).split(/[^a-z0-9]+/).filter(t => t.length >= 2);

function osa(a, b) {                       // distanza di Damerau-Levenshtein (due lettere scambiate = 1)
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  const d = Array.from({ length: m + 1 }, (_, i) => { const r = new Array(n + 1).fill(0); r[0] = i; return r; });
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[m][n];
}
function simTok(q, t) {
  if (q === t) return 1;
  if (q.length >= 4 && (t.startsWith(q) || (q.startsWith(t) && t.length >= 4))) return 0.85;
  if (q.length >= 5) { const e = osa(q, t); if (e <= 1) return 0.8; if (e <= 2 && q.length >= 8) return 0.65; }
  if (q.length >= 4 && t.length >= 4 && t.includes(q)) return 0.6;
  return 0;
}
const simTesto = (qt, tt) => (qt.length ? qt.reduce((a, q) => a + tt.reduce((m, t) => Math.max(m, simTok(q, t)), 0), 0) / qt.length : 0);

const SOGLIA = 0.34;          // sotto questa somiglianza sul nome l'articolo non e' un candidato
const TESTA_A_TESTA = 0.06;   // due articoli diversi a meno di cosi' di punteggio: non si sceglie, si dice

/* «stesso articolo»: stesso fornitore e nome uguale a meno di sconto, numeri di lotto, punteggiatura e una parola in piu' */
/* le sigle di una lettera (POMODORI V. / POMODORI C.) sono varieta' diverse: qui NON si scartano, a differenza della ricerca */
function chiaveNome(d) { return new Set(NORM(String(d).replace(/sconto.*$/i, "")).split(/[^a-z0-9]+/).filter(t => t && !/\d/.test(t) && t !== "l")); }
function stessoArticolo(x, y) {
  if (x.fornitore !== y.fornitore) return false;
  const A = chiaveNome(x.descrizione), B = chiaveNome(y.descrizione);
  let i = 0;
  for (const t of A) if (B.has(t)) i++;
  return i / (Math.min(A.size, B.size) || 1) >= 0.99 || i / (new Set([...A, ...B]).size || 1) >= 0.8;
}

/** catalogo: [{fornitore, descrizione, righe, ultima}] — prodotto e fornitore cercati (testo libero).
 *  → { candidati: [{fornitore, descrizione, righe, ultima, punteggio}], migliore, ambiguo, alternative } */
function cerca(catalogo, prodotto, fornitore, limite) {
  const qp = TOK(prodotto), qf = TOK(fornitore);
  if (!qp.length) return { candidati: [], migliore: null, ambiguo: false, alternative: [] };
  const pes = [];
  for (const r of catalogo) {
    const sp = simTesto(qp, r.td || (r.td = TOK(r.descrizione)));
    if (sp < SOGLIA) continue;
    const sf = qf.length ? simTesto(qf, r.tf || (r.tf = TOK(r.fornitore))) : 0;
    pes.push({ r, p: Math.round((qf.length ? sp * 0.75 + sf * 0.25 : sp) * 1000) / 1000 });
  }
  pes.sort((x, y) => y.p - x.p || (y.r.ultima > x.r.ultima ? 1 : -1));
  const top = pes.slice(0, Math.min(Math.max(limite || 8, 1), 25));
  const candidati = top.map(x => ({ fornitore: x.r.fornitore, descrizione: x.r.descrizione, righe: x.r.righe, ultima: x.r.ultima, punteggio: x.p }));
  const migliore = candidati[0] || null;
  const rivali = migliore ? candidati.slice(1).filter(c => !stessoArticolo(c, migliore) && c.punteggio >= migliore.punteggio - TESTA_A_TESTA) : [];
  /* senza un fornitore detto, due fornitori che vendono la stessa cosa non sono «a testa a testa»: la domanda e' ambigua solo se il nome stesso differisce */
  const ambiguo = !!migliore && rivali.length > 0;
  return { candidati, migliore, ambiguo, alternative: ambiguo ? [migliore, ...rivali].slice(0, 5) : [] };
}

module.exports = { cerca, TOK, simTesto, stessoArticolo, SOGLIA, TESTA_A_TESTA };
