/* MEDUZA · /api/vendite — gli scontrini della cassa, ricomposti dai dati grezzi di ZMenu (D-219).
 *
 *   GET ?da=AAAA-MM-GG&a=AAAA-MM-GG   → { ok, schema_ok, locale, oggi, nomi, da, a, primo, ultimo, troncato, dashboard,
 *                                          scontrini: [ {id, lotto, num, parte, parti, d, g, tot, cop, cassa, op, cam, fascia, servizio, causale, nr, sc, pz,
 *                                                        tav: {sala, tavolo}} ] }
 *        l'ELENCO dell'intervallo, leggero (niente righe): `nr` righe, `sc` sconti, `pz` i piatti (per la ricerca). `primo` e `ultimo` sono la prima e
 *        l'ultima giornata di cassa che hanno scontrini, comunque sia l'intervallo; `troncato` dice che ce n'erano piu' di MAX_LISTA.
 *   GET ?limiti=1                     → { ok, schema_ok, primo, ultimo }   solo le giornate estreme, per ancorare la barra del periodo
 *   GET ?id=N&lotto=AAAA-MM-GG        → { ok, scontrino: {…come sopra, piu' tav.aperto e righe: [ {h, o, a, n, q, p, s, iva, ord, ch} ]} }
 *        UNO scontrino per intero, quando lo si apre.
 *
 * SOLA LETTURA, e non interpreta niente di nuovo: legge `zmenu_dato` (D-218, i dati che il plugin del locale manda da ZMenu) e rimette insieme
 * lo scontrino: la testata (transactions), le righe (trans_articles), il tavolo (trans_tables) e il nome di ogni articolo (articles).
 * Cosa significano i campi, VERIFICATO sui dati veri del locale (4/11): `price` e' il TOTALE della riga (non il prezzo unitario: 2 coperti
 * da 2,50 sono `qty_weight` 2 e `price` 5), `discount` e' negativo e si somma, e somma dei prezzi + sconti = `total_amount` dello scontrino
 * (1.257 scontrini su 1.279). `owner_hash_code` lega una variante («+CHIPS DI ZUCCHINE») al suo piatto. Una quantita' come 0,334 e' una QUOTA
 * di un conto diviso fra tre; `split_num` e `trans_num` dicono quale parte del conto.
 * LA GIORNATA DI CASSA a Meduza segue l'orario 19:30–03:00, negli altri locali la data contabile (`bookkeeping_date`): lo scontrino delle 00:10 di domenica e' ancora la serata
 * di sabato. Uno scontrino della giornata X puo' stare nel lotto X o nel lotto X+1 (il plugin scarica per giorno di calendario): per questo si leggono due lotti.
 * I nomi (fascia, servizio, causale, operatore, sala) arrivano dalle anagrafiche; se l'anagrafica intera non e' ancora arrivata si usano le righe di
 * esempio della struttura, che per le tabelle piccole (fasce, servizi, causali) sono gia' tutte. Quello che non si sa resta un numero.
 *
 * Permesso «cassa»: i dati di vendita non passano dal payload contabile (fatture) e mostrano operatore, coperti e tavolo di ogni scontrino.
 * Il locale e' quello della sessione (D-165), mai la query. Nessuna scrittura, nessuna tabella nuova.
 */
"use strict";
const zlib = require("zlib");
const A = require("../_lib/auth.js");
const DB = require("../_lib/db.js");
const { haMenu, leggiMenu } = require("../_lib/vendite_menu.js");
const { haCentri, aggregaCentri } = require("../_lib/vendite_centri.js");

const MAX_LISTA = 40000;   // D-271: era 6000 e tagliava in silenzio il periodo (incasso identico a 6 e 12 mesi)
const GIORNO = /^(\d{4})-(\d{2})-(\d{2})$/;
const manca = e => !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = v => Math.round(num(v) * 100) / 100;
const giornoOk = s => {
  const m = GIORNO.exec(String(s || ""));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const piuGiorni = (s, n) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10) + n)).toISOString().slice(0, 10);
const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

/* La giornata di cassa di uno scontrino: la sua data contabile; se manca, il giorno del lotto in cui e' arrivato. */
const giornata = (t, lotto) => (/^\d{4}-\d{2}-\d{2}/.test(String(t.bookkeeping_date || "")) ? String(t.bookkeeping_date).slice(0, 10) : lotto);
/* la stessa regola, in SQL */
const SQL_GIORNATA = `CASE WHEN dati->>'bookkeeping_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(dati->>'bookkeeping_date', 10) ELSE lotto END`;
const SQL_LOTTO = `lotto ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`;
// ZMenu esporta trans_date in ora locale e lotti per data di calendario di trans_date.
// A Meduza il giorno è quello di apertura della serata. Fuori fascia (o senza ora) non si indovina la giornata.
const SQL_ORA = `substring(dati->>'trans_date' from 12 for 5)`;
const SQL_SERATA = `CASE WHEN dati->>'trans_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ]([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9]([.][0-9]+)?)?$' THEN
  CASE WHEN ${SQL_ORA} >= '19:30' THEN lotto
       WHEN ${SQL_ORA} < '03:00' OR substring(dati->>'trans_date' from 12) ~ '^03:00(:00([.]0+)?)?$' THEN to_char(lotto::date - 1, 'YYYY-MM-DD') END END`;

/* Le tabelle di decodifica: [tabella, campo dell'id, campo del nome]. La sala si lega per `code`, non per `id` (trans_tables.hall_num). */
const NOMI = {
  fascia: ["foxmenu_time_slots", "id", "description"],
  servizio: ["foxmenu_service_types", "id", "description"],
  causale: ["transaction_causals", "id", "description"],
  operatore: ["operators", "id", "description"],
  sala: ["restaurant_halls", "code", "description"],
};

async function nomiDi(pz, tenant, [tabella, id, nome]) {
  let righe = (await pz.query("SELECT dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = $2 AND lotto = 'anagrafica'", [tenant, tabella])).rows.map(x => x.dati);
  if (!righe.length) {
    const s = await pz.query("SELECT campione FROM zmenu_struttura WHERE tenant_id = $1 AND tabella = $2", [tenant, tabella]);
    righe = (s.rows[0] && Array.isArray(s.rows[0].campione)) ? s.rows[0].campione : [];
  }
  const m = {};
  for (const d of righe) if (d && d[id] != null && d[nome]) m[d[id]] = String(d[nome]).trim();
  return m;
}
async function tuttiNomi(pz, tenant) {
  const out = {};
  for (const k of Object.keys(NOMI)) out[k] = await nomiDi(pz, tenant, NOMI[k]);
  return out;
}

/* «Tipo Doc» del report ZMenu Incassi e Pagamenti (D-277): ZMenu non lo salva in una colonna, si legge dai campi fiscali della testata.
   Battuto fiscalmente = Scontrino (fiscal_bill/fiscal_receipt), fattura e nota di credito hanno il loro campo; senza nessuno dei quattro
   e' un Conto (non battuto fiscalmente: ipotesi verificata sui conti del 19/11, non su tutta la storia). */
function tipoDoc(t) {
  const v = k => t[k] != null && t[k] !== "";
  if (v("fiscal_credit_note")) return "Nota di credito";
  if (v("fiscal_invoice")) return "Fattura";
  if (v("fiscal_bill") || v("fiscal_receipt")) return "Scontrino";
  return "Conto";
}
/* La testata di uno scontrino, nella forma che il browser usa sia per l'elenco sia per lo scontrino aperto. */
function testata(t, lotto, g = giornata(t, lotto)) {
  return {
    id: t.id, lotto, num: t.trans_num != null ? t.trans_num : null, parte: null, parti: 1,
    d: t.trans_date || "", g,
    tot: r2(t.total_amount), cop: num(t.guests_num), cassa: t.till_id != null ? t.till_id : null, op: t.operator_id != null ? t.operator_id : null, cam: t.table_operator_id != null ? t.table_operator_id : null,
    fascia: t.foxmenu_time_slot_id != null ? t.foxmenu_time_slot_id : null, servizio: t.foxmenu_service_type_id != null ? t.foxmenu_service_type_id : null,
    causale: t.transaction_causal_id != null ? t.transaction_causal_id : null, split: t.split_num != null ? num(t.split_num) : null,
    doc: tipoDoc(t),
  };
}
const tavoloDi = tv => (tv ? { sala: tv.hall_num != null ? tv.hall_num : null, tavolo: tv.table_num != null ? String(tv.table_num) : "", aperto: tv.opening_time || null } : null);
/* Il conto diviso: piu' scontrini con lo stesso numero di conto nella stessa giornata di cassa sono le parti di UN conto. */
const chiaveConto = s => s.g + "|" + (s.num != null ? "num:" + s.num : "id:" + s.lotto + "|" + s.id);
function segnaParti(lista) {
  const conta = new Map();
  for (const s of lista) { const k = chiaveConto(s); conta.set(k, (conta.get(k) || 0) + 1); }
  for (const s of lista) {
    const n = conta.get(chiaveConto(s)) || 1;
    s.parti = n;
    s.parte = n > 1 && s.split != null ? s.split : null;
    delete s.split;
  }
}

/* Rimette insieme gli scontrini con le loro righe. Pura (nessun database): e' la parte che si prova con i dati veri. */
function costruisciGiorno({ tr, ta, tt, art, lotti, giorno }) {
  const per = (lista, chiave) => { const m = new Map(); for (const x of lista) { const k = x[chiave]; if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
  const righe = per(ta, "transaction_id"), tavoli = per(tt, "transaction_id");
  const scontrini = tr.map(t => {
    const s = testata(t, lotti && lotti.get(t.id) || (t.trans_date ? String(t.trans_date).slice(0, 10) : ""), giorno);
    s.tav = tavoloDi((tavoli.get(t.id) || [])[0]);
    s.righe = (righe.get(t.id) || []).map(x => ({
      h: x.hash_code, o: x.owner_hash_code || null, a: x.article_id,
      n: (art[x.article_id] && art[x.article_id].description) ? String(art[x.article_id].description).trim() : "Articolo n. " + x.article_id,
      q: num(x.qty_weight), p: r2(x.price), s: r2(x.discount), iva: x.vat_percent != null ? num(x.vat_percent) : null,
      ord: x.foxmenu_order_time || x.input_timestamp || null, ch: x.foxmenu_call_time || null,
    }));
    return s;
  }).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.id - b.id));
  segnaParti(scontrini);
  return scontrini;
}

/* ---------------------------------------------------------------- STATISTICHE (finestra «Stats»)
 * Pura (nessun database). `scont` = le testate dell'elenco (con tav), `righe` = [{tid, n, q, p, s, v}] (v = e' una variante di un piatto).
 * Il CONTO e' l'unita': le parti di un conto diviso (stessa giornata e stesso numero) si ricompongono in uno e i loro piatti si sommano (le quote 1/3 tornano intere).
 * A Meduza il Registro somma i COPERTI registrati nelle singole testate, anche nei conti divisi. Il numero di conti resta deduplicato.
 * Negli altri locali e in Performance camerieri resta il criterio D-219 (coperti dei conti divisi esclusi). */
const wd = g => new Date(g + "T12:00:00Z").getUTCDay();
const NO_PIATTO = /^\s*coperto/i;
/* «Escludi acqua»: ogni voce che comincia per «Acqua» (naturale, frizzante, minerale…), non l'acqua tonica che e' un mixer */
const ACQUA = /^\s*acqua\b(?!\s+tonica)/i;
const minutiTra = (a, b) => { const m = Math.round((new Date(b) - new Date(a)) / 60000); return Number.isFinite(m) && m > 0 && m < 600 ? m : null; };
const media = v => (v.length ? r2(v.reduce((t, x) => t + x, 0) / v.length) : null);
function raggruppaConti(scont, dettagli = false, sommaCoperti = false) {
  const conti = new Map();
  for (const s of scont) {
    const k = chiaveConto(s);
    let c = conti.get(k);
    if (!c) conti.set(k, c = { g: s.g, d: s.d || "", tot: 0, cop: 0, parti: s.parti || 1, fascia: s.fascia, servizio: s.servizio, op: s.op, cam: s.cam, sala: s.tav ? s.tav.sala : null, min: null, n: 0,
      ...(dettagli ? { ids: [], piatti: new Map() } : {}) });
    const cop = s.cop > 0 ? s.cop : 0;
    c.tot += s.tot; c.cop = sommaCoperti ? c.cop + cop : Math.max(c.cop, cop); c.n++;
    if (dettagli) c.ids.push(s.id);
    c.parti = Math.max(c.parti, s.parti || 1, c.n);
    if (s.d && s.d > c.d) c.d = s.d;
    if (s.min != null && c.min == null) c.min = s.min;
  }
  for (const c of conti.values()) c.tot = r2(c.tot);
  return conti;
}
/* Le metriche iniziali leggono solo le testate dell'elenco. Le analisi sulle portate
   possono riusare il riepilogo dopo aver applicato il proprio filtro acqua. */
const haCoperti = (c, perPersona) => c.cop > 0 && (perPersona || c.parti === 1);
function riepilogoCassa(lista, perPersona = false) {
  const oreV = Array.from({ length: 24 }, (_, h) => ({ h, conti: 0, inc: 0 }));
  const edges = [0, 10, 15, 20, 25, 30, 40, 60], spesa = Array(edges.length).fill(0);
  const gg = Array.from({ length: 7 }, () => ({ giornate: new Set(), conti: 0, inc: 0 }));
  const fasce = new Map();
  let n = 0, inc = 0, coperti = 0, divisi = 0, scontrini = 0, contiCoperti = 0, incCoperti = 0;
  for (const c of lista) {
    n++; inc += c.tot; scontrini += c.n;
    const w = gg[wd(c.g)];
    if (w) { w.giornate.add(c.g); w.conti++; w.inc += c.tot; }
    if (c.fascia != null) fasce.set(c.fascia, (fasce.get(c.fascia) || 0) + 1);
    const h = /^\d{4}-\d{2}-\d{2}[T ](\d{2}):/.exec(c.d);
    const o = h && oreV[Number(h[1])];
    if (o) { o.conti++; o.inc += c.tot; }
    if (c.parti > 1) divisi++;
    if (haCoperti(c, perPersona)) {
      coperti += c.cop; contiCoperti++; incCoperti += c.tot;
      const v = c.tot / c.cop;
      let i = edges.length - 1; while (i > 0 && v < edges[i]) i--;
      spesa[i]++;
    }
  }
  const giorni = gg.map((w, i) => ({ wd: i, giornate: w.giornate.size, conti: w.conti, inc: r2(w.inc), contiGg: w.giornate.size ? r2(w.conti / w.giornate.size) : 0, incGg: w.giornate.size ? r2(w.inc / w.giornate.size) : 0 }));
  const giornate = giorni.reduce((tot, g) => tot + g.giornate, 0);
  return { conti: n, scontrini, divisi, incasso: r2(inc), fasce: [...fasce].map(([k, conti]) => ({ k, conti })), giorni,
    kpi: { coperti: contiCoperti ? coperti : null, medio: perPersona ? (coperti ? r2(inc / coperti) : null) : n ? r2(inc / n) : 0, perCop: contiCoperti ? r2(incCoperti / coperti) : null,
      copMedi: contiCoperti ? r2(coperti / contiCoperti) : null, giornate, incGg: giornate ? r2(inc / giornate) : 0,
      contiGg: giornate ? r2(n / giornate) : 0, senzaCoperti: contiCoperti },
    ore: oreV.filter(o => o.conti).map(o => ({ ...o, inc: r2(o.inc), medio: r2(o.inc / o.conti) })), spesa: { edges, n: spesa } };
}
/* Serie cronologica dalle testate già lette. Le date senza documenti restano lacune,
   e la media è ricalcolata dal fatturato sul denominatore del punto, non sulle medie giornaliere. */
function andamentoCassa(conti, perPersona) {
  const giorni = [...new Set([...conti.values()].map(c => c.g).filter(g => /^\d{4}-\d{2}-\d{2}$/.test(g)))].sort();
  if (!giorni.length) return { passo: "giorno", punti: [] };
  const da = new Date(giorni[0] + "T00:00:00Z"), a = new Date(giorni.at(-1) + "T00:00:00Z");
  if (!Number.isFinite(+da) || !Number.isFinite(+a)) return { passo: "giorno", punti: [] };
  const mesi = (a.getUTCFullYear() - da.getUTCFullYear()) * 12 + a.getUTCMonth() - da.getUTCMonth();
  const durata = (a - da) / 86400000;
  const passo = durata <= 20 ? "giorno" : durata <= 111 ? "settimana" : mesi < 24 ? "mese" : mesi < 72 ? "trimestre" : "anno";
  const inizio = d => {
    const x = new Date(d);
    if (passo === "settimana") x.setUTCDate(x.getUTCDate() - (x.getUTCDay() + 6) % 7);
    if (["mese", "trimestre", "anno"].includes(passo)) x.setUTCDate(1);
    if (passo === "trimestre") x.setUTCMonth(Math.floor(x.getUTCMonth() / 3) * 3);
    if (passo === "anno") x.setUTCMonth(0);
    return x;
  };
  const dopo = d => {
    const x = new Date(d);
    if (passo === "giorno" || passo === "settimana") x.setUTCDate(x.getUTCDate() + (passo === "giorno" ? 1 : 7));
    else x.setUTCMonth(x.getUTCMonth() + (passo === "mese" ? 1 : passo === "trimestre" ? 3 : 12));
    return x;
  };
  const iso = d => d.toISOString().slice(0, 10);
  const punti = new Map();
  for (let d = inizio(da); d <= a; d = dopo(d)) {
    const fine = new Date(+dopo(d) - 86400000);
    const p = { da: iso(d < da ? da : d), a: iso(fine > a ? a : fine), conti: 0, coperti: null, inc: 0 };
    punti.set(iso(d), p);
  }
  for (const c of conti.values()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.g)) continue;
    const giorno = inizio(c.g + "T00:00:00Z");
    const p = Number.isFinite(+giorno) && punti.get(iso(giorno));
    if (!p) continue;
    p.conti++; p.inc += c.tot;
    if (haCoperti(c, perPersona)) p.coperti = (p.coperti || 0) + c.cop;
  }
  return { passo, punti: [...punti.values()].map(p => {
    const base = perPersona ? p.coperti : p.conti;
    return { ...p, inc: p.conti ? r2(p.inc) : null, medio: base ? r2(p.inc / base) : null };
  }) };
}
function calcolaDashboard(scont, perPersona = false) {
  const conti = raggruppaConti(scont, false, perPersona);
  return { ...riepilogoCassa(conti.values(), perPersona), andamento: andamentoCassa(conti, perPersona) };
}
function calcolaCamerieri(scont) {
  const assegnati = new Map();
  for (const s of scont) {
    const k = chiaveConto(s), cam = s.cam == null || String(s.cam).trim() === "" ? null : String(s.cam);
    if (!assegnati.has(k)) assegnati.set(k, cam);
    else if (assegnati.get(k) !== cam) assegnati.set(k, null);
  }
  const gruppi = new Map();
  for (const [k, c] of raggruppaConti(scont)) {
    const id = assegnati.get(k);
    if (!gruppi.has(id)) gruppi.set(id, { id, inc: 0, conti: 0, documenti: 0, cop: 0, incCop: 0, min: 0, nMin: 0, giorni: new Set() });
    const g = gruppi.get(id);
    g.inc += c.tot; g.conti++; g.documenti += c.n;
    if (c.g) g.giorni.add(c.g);
    if (c.parti === 1 && c.cop > 0) { g.cop += c.cop; g.incCop += c.tot; }
    if (c.parti === 1 && c.min != null) { g.min += c.min; g.nMin++; }
  }
  return [...gruppi.values()].map(g => ({ id: g.id, conti: g.conti, documenti: g.documenti, giornate: g.giorni.size,
    inc: r2(g.inc), coperti: g.cop || null, medio: r2(g.inc / g.conti), perCop: g.cop ? r2(g.incCop / g.cop) : null,
    durata: g.nMin >= 3 ? Math.round(g.min / g.nMin) : null, campioniDurata: g.nMin }));
}
function calcolaStats(scont, righe, opz) {
  const senza = !!opz?.senzaAcqua, perPersona = !!opz?.perPersona, conti = raggruppaConti(scont, true, perPersona);
  const di = new Map();
  for (const c of conti.values()) for (const id of c.ids) di.set(String(id), c);
  const piatti = new Map(), varianti = new Map(), esclusi = new Map();
  let valoreAcqua = 0;
  for (const r of righe) {
    const c = di.get(String(r.tid));
    if (!c) continue;
    if (r.v) { const x = varianti.get(r.n) || { n: r.n, q: 0 }; x.q += r.q; varianti.set(r.n, x); continue; }
    if (NO_PIATTO.test(r.n) || r.q <= 0) continue;
    /* acqua esclusa: sparisce dalle portate E dal conto (il suo valore si toglie dal totale del conto, cosi' incasso, scontrino medio e A persona sono «senza acqua») */
    if (senza && ACQUA.test(r.n)) { esclusi.set(r.n, (esclusi.get(r.n) || 0) + r.q); const v = r.p + r.s; c.tot -= v; c.acqua = true; valoreAcqua += v; continue; }
    const x = c.piatti.get(r.n) || { q: 0, p: 0 }; x.q += r.q; x.p += r.p + r.s; c.piatti.set(r.n, x);
    const t = piatti.get(r.n) || { n: r.n, q: 0, inc: 0, conti: 0 }; t.q += r.q; t.inc += r.p + r.s; piatti.set(r.n, t);
  }
  /* un conto fatto solo di acqua (e coperti) senza l'acqua non c'e' piu': esce dal conteggio, non resta un conto da 0 euro */
  if (senza) for (const [k, c] of conti) if (c.acqua && !c.piatti.size) conti.delete(k);
  for (const c of conti.values()) { c.tot = Math.round(c.tot * 100) / 100; for (const n of c.piatti.keys()) piatti.get(n).conti++; }
  const N = conti.size, lista = [...conti.values()], { fasce, giorni, kpi, ...dash } = riepilogoCassa(lista, perPersona);
  const top = (arr, k) => arr.slice().sort((a, b) => b.q - a.q).slice(0, k);
  const classifica = top([...piatti.values()], 80).map(x => ({ n: x.n, q: r2(x.q), inc: r2(x.inc), medio: x.q ? r2(x.inc / x.q) : 0, conti: x.conti, pct: N ? Math.round(x.conti / N * 1000) / 10 : 0 }));

  /* chi prende cosa: per ogni gruppo, le portate presenti nel maggior numero dei suoi conti, a confronto con la quota su tutti i conti */
  const gruppo = f => {
    const m = new Map();
    for (const c of lista) {
      const k = f(c);
      if (k == null) continue;
      let g = m.get(k);
      if (!g) m.set(k, g = { k, conti: 0, inc: 0, cop: 0, incCop: 0, per: new Map() });
      g.conti++; g.inc += c.tot;
      if (haCoperti(c, perPersona)) { g.cop += c.cop; g.incCop += c.tot; }
      for (const [n, p] of c.piatti) {
        const x = g.per.get(n) || { conti: 0, inc: 0 };
        x.conti++; x.inc += p.p; g.per.set(n, x);
      }
    }
    return [...m.values()].map(g => ({ k: g.k, conti: g.conti, medio: r2(g.inc / g.conti), perCop: g.cop ? r2(g.incCop / g.cop) : null,
      top: [...g.per.entries()].map(([n, x]) => ({ n, pct: Math.round(x.conti / g.conti * 1000) / 10, base: Math.round((piatti.get(n).conti / N) * 1000) / 10, conti: x.conti, inc: r2(x.inc) }))
        .filter(x => x.conti >= 2).sort((a, b) => b.conti - a.conti).slice(0, 8) })).sort((a, b) => (a.k < b.k ? -1 : 1));
  };
  const copTav = c => (haCoperti(c, perPersona) ? Math.min(c.cop, 7) : null);
  const gruppi = { tav: gruppo(copTav), fascia: gruppo(c => c.fascia), servizio: gruppo(c => c.servizio), sala: gruppo(c => c.sala) };

  /* giorno della settimana: per ogni portata la QUOTA sulle portate vendute quel giorno contro la quota su tutto il periodo (indice 1 = nella media) */
  const gg = Array.from({ length: 7 }, () => ({ piatti: 0 }));
  for (const c of lista) { const w = gg[wd(c.g)]; if (w) for (const x of c.piatti.values()) w.piatti += x.q; }
  const totPiatti = gg.reduce((t, w) => t + w.piatti, 0);
  const perWd = new Map();
  for (const c of lista) { const w = wd(c.g); for (const [n, x] of c.piatti) { let a = perWd.get(n); if (!a) perWd.set(n, a = Array(7).fill(0)); a[w] += x.q; } }
  const settimanaPiatti = top([...piatti.values()], 20).map(t => {
    const a = perWd.get(t.n), tot = a.reduce((x, y) => x + y, 0);
    const idx = a.map((q, i) => (gg[i].piatti > 0 && tot > 0 ? (q / gg[i].piatti) / (tot / totPiatti) : null));
    let best = -1; idx.forEach((v, i) => { if (v != null && (best < 0 || v > idx[best])) best = i; });
    return { n: t.n, tot: r2(tot), q: a.map(r2), idx: idx.map(v => (v == null ? null : Math.round(v * 100) / 100)), picco: best };
  });

  /* portate che stanno insieme nello stesso conto: quante volte e quanto piu' spesso del caso (lift = P(A e B) / (P(A) P(B))) */
  const fs = new Set(top([...piatti.values()].map(x => ({ n: x.n, q: x.conti })), 40).map(x => x.n)), coppie = new Map();
  for (const c of lista) {
    const v = [...c.piatti.keys()].filter(n => fs.has(n)).sort();
    for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) { const k = v[i] + "\u0001" + v[j]; coppie.set(k, (coppie.get(k) || 0) + 1); }
  }
  const insieme = [...coppie.entries()].filter(([, n]) => n >= 3).map(([k, n]) => {
    const [a, b] = k.split("\u0001");
    return { a, b, n, ca: piatti.get(a).conti, cb: piatti.get(b).conti, lift: Math.round(n * N / (piatti.get(a).conti * piatti.get(b).conti) * 100) / 100 };
  }).sort((x, y) => y.n - x.n).slice(0, 400);

  const nPortate = lista.reduce((t, c) => t + [...c.piatti.values()].reduce((u, x) => u + x.q, 0), 0);
  const validiMinuti = lista.filter(c => c.parti === 1 && c.min != null).map(c => c.min);
  kpi.portateConto = N ? r2(nPortate / N) : 0;
  kpi.durata = validiMinuti.length >= 3 ? Math.round(media(validiMinuti)) : null;
  return { ...dash, scontriniTotali: scont.length, senzaAcqua: senza, valoreAcqua: r2(valoreAcqua), esclusi: [...esclusi.entries()].map(([n, q]) => ({ n, q: r2(q) })).sort((a, b) => b.q - a.q),
    kpi, classifica, varianti: top([...varianti.values()], 12).map(x => ({ n: x.n, q: r2(x.q) })), gruppi, settimana: { giorni, piatti: settimanaPiatti }, insieme };
}

module.exports = async function vendite(req, res) {
  A.headerBase(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Vary", "Cookie, Accept-Encoding");
  const male = (codice, msg) => { res.statusCode = codice; return res.end(JSON.stringify({ errore: msg })); };
  if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET, HEAD"); return male(405, "metodo non consentito"); }
  const cfg = A.config(process.env);
  if (cfg.errore) return male(503, cfg.errore);
  const acc = await A.accesso(req, cfg, "cassa");
  if (!acc.sess) return male(acc.codice, acc.errore);
  const p = DB.pool();           // il gestionale (tenant)
  const pz = DB.poolZmenu();     // la cassa (D-269): stesso database se ZMENU_DATABASE_URL non c'e'
  if (!p || !pz) return male(503, "database non configurato: manca DATABASE_URL");
  const tenant = acc.sess.locale;
  const serata = tenant === "meduza", sqlGiorno = serata ? SQL_SERATA : SQL_GIORNATA;
  const limiti = () => pz.query(`SELECT min(g) AS primo, max(g) AS ultimo FROM (SELECT ${sqlGiorno} AS g FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'transactions' AND ${SQL_LOTTO}) x`, [tenant]);
  const sp = new URL(req.url || "/", "http://x").searchParams;
  const centriRicavo = sp.has("centri_ricavo");
  const id = sp.get("id"), lotto = sp.get("lotto");
  let da = sp.get("da"), a = sp.get("a");
  /* ?limiti=1: solo la prima e l'ultima giornata di cassa che hanno scontrini. Serve alla pagina PRIMA di disegnare la barra del periodo (che in questa
     sezione finisce sull'ultimo giorno di cassa, non sull'ultima fattura), senza scaricare l'elenco. */
  if (sp.get("limiti") !== null) {
    try {
      const lim = await limiti();
      res.statusCode = 200;
      return res.end(JSON.stringify({ ok: true, schema_ok: true, primo: lim.rows[0].primo || null, ultimo: lim.rows[0].ultimo || null }));
    } catch (e) {
      if (manca(e)) { res.statusCode = 200; return res.end(JSON.stringify({ ok: true, schema_ok: false, primo: null, ultimo: null })); }
      console.error("vendite limiti:", e && e.message);
      return male(502, "database non raggiungibile");
    }
  }
  if (id !== null) {
    if (!/^\d{1,12}$/.test(id) || !giornoOk(lotto)) return male(400, "serve ?id=numero&lotto=AAAA-MM-GG");
  } else {
    if (da === null && a === null) { da = "0001-01-01"; a = "9999-12-31"; }
    if (!giornoOk(da) && da !== "0001-01-01" || !giornoOk(a) && a !== "9999-12-31") return male(400, "serve ?da=AAAA-MM-GG&a=AAAA-MM-GG");
    if (da > a) { const t = da; da = a; a = t; }          // invertite: si raddrizzano, non si rifiutano
  }
  if (centriRicavo && (id !== null || sp.has("stats") || sp.has("camerieri"))) return male(400, "richiesta centri di ricavo non valida");
  if (centriRicavo && (!haCentri(tenant) || !haMenu(tenant))) return male(404, "Centri di ricavo non configurati per questo locale");

  let fuori;
  try {
    const loc = await p.query("SELECT nome FROM tenant WHERE tenant_id = $1", [tenant]);
    const locale = (loc.rows[0] && loc.rows[0].nome) || tenant;
    if (id !== null) {
      /* UNO scontrino, per intero */
      const t = (await pz.query(`SELECT dati, ${sqlGiorno} AS g FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'transactions' AND lotto = $2 AND chiave = $3`, [tenant, lotto, id])).rows[0];
      if (!t) return male(404, "scontrino non trovato");
      if (serata && t.g == null) return male(404, "scontrino fuori dalla fascia di cassa");
      const ta = (await pz.query("SELECT dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'trans_articles' AND lotto = $2 AND dati->>'transaction_id' = $3 ORDER BY chiave", [tenant, lotto, id])).rows.map(x => x.dati);
      const tt = (await pz.query("SELECT dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'trans_tables' AND lotto = $2 AND dati->>'transaction_id' = $3", [tenant, lotto, id])).rows.map(x => x.dati);
      const aid = [...new Set(ta.map(x => String(x.article_id)))];
      const art = {};
      if (aid.length) for (const x of (await pz.query("SELECT dati FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'articles' AND lotto = 'anagrafica' AND chiave = ANY($2::text[])", [tenant, aid])).rows) art[x.dati.id] = x.dati;
      const s = costruisciGiorno({ tr: [t.dati], ta, tt, art, lotti: new Map([[t.dati.id, lotto]]), giorno: t.g })[0];
      delete s.parte; delete s.parti;               // il conto diviso lo conosce l'elenco, che vede le altre parti
      fuori = { ok: true, schema_ok: true, scontrino: s };
    } else {
      const camerieri = sp.has("camerieri");
      const nomi = centriRicavo ? {} : camerieri ? { operatore: await nomiDi(pz, tenant, NOMI.operatore) } : await tuttiNomi(pz, tenant);
      /* la giornata di cassa X sta nel lotto X o nel lotto X+1: si leggono i lotti da `da` a `a`+1 e si tengono le giornate dell'intervallo */
      const l1 = da === "0001-01-01" ? "0001-01-01" : da, l2 = a === "9999-12-31" ? a : piuGiorni(a, 1);
      const r = await pz.query(
        `WITH t AS (SELECT lotto, chiave, dati, ${sqlGiorno} AS g FROM zmenu_dato
                     WHERE tenant_id = $1 AND tabella = 'transactions' AND ${SQL_LOTTO} AND lotto >= $2 AND lotto <= $3)
         SELECT lotto, dati, g FROM t WHERE g >= $4 AND g <= $5 ORDER BY dati->>'trans_date' DESC, chiave DESC LIMIT ${MAX_LISTA + 1}`, [tenant, l1, l2, da, a]);
      const troncato = r.rows.length > MAX_LISTA;
      const righe = r.rows.slice(0, MAX_LISTA);
      const lista = righe.map(x => testata(x.dati, x.lotto, x.g));
      segnaParti(lista);
      const ids = lista.map(s => String(s.id));
      const lotti = [...new Set(lista.map(s => s.lotto))];
      const agg = new Map(), tav = new Map();
      const nomeArt = new Map();
      const menu = !camerieri && !sp.has("stats") && haMenu(tenant);
      const articoli = new Map();
      if (!camerieri && ids.length) for (const x of (await pz.query("SELECT chiave, dati->>'description' AS d" + (menu ? ", dati->>'short_description' AS breve" : "") + " FROM zmenu_dato WHERE tenant_id = $1 AND tabella = 'articles' AND lotto = 'anagrafica'", [tenant])).rows) {
        if (!centriRicavo && x.d != null) nomeArt.set(String(x.chiave), x.d);
        if (menu) articoli.set(String(x.chiave), x);
      }
      if (!centriRicavo && !camerieri && ids.length) {
        /* SENZA JOIN con le anagrafiche (D-271): con la somma degli sconti Postgres sceglieva un piano da 12 s su 15.000 scontrini (misurato 19/11);
           senza join la stessa query fa meno di 1 s. I nomi degli articoli sono 753: si abbinano qui. */
        for (const x of (await pz.query(
          `SELECT ta.dati->>'transaction_id' AS tid, count(*)::int AS nr,
                  coalesce(sum(CASE WHEN ta.dati->>'discount' ~ '^-?[0-9.]+$' THEN (ta.dati->>'discount')::numeric END), 0)::float8 AS sc,
                  array_agg(DISTINCT ta.dati->>'article_id') AS aids
             FROM zmenu_dato ta
            WHERE ta.tenant_id = $1 AND ta.tabella = 'trans_articles' AND ta.lotto = ANY($2::text[]) AND ta.dati->>'transaction_id' = ANY($3::text[])
            GROUP BY 1`, [tenant, lotti, ids])).rows) {
          x.pz = [...new Set((x.aids || []).map(a => nomeArt.get(String(a))).filter(Boolean))].sort().join("|");
          agg.set(x.tid, x);
        }
      }
      if (!centriRicavo && ids.length) {
        for (const x of (await pz.query(
          `SELECT DISTINCT ON (dati->>'transaction_id') dati->>'transaction_id' AS tid, dati FROM zmenu_dato
            WHERE tenant_id = $1 AND tabella = 'trans_tables' AND lotto = ANY($2::text[]) AND dati->>'transaction_id' = ANY($3::text[])
            ORDER BY dati->>'transaction_id', chiave`, [tenant, lotti, ids])).rows) tav.set(x.tid, x.dati);
      }
      for (const s of lista) {
        const g = agg.get(String(s.id));
        s.nr = g ? g.nr : 0; s.sc = g ? r2(g.sc) : 0; s.pz = g && g.pz ? String(g.pz).slice(0, 400) : "";
        const tv = tavoloDi(tav.get(String(s.id)));
        s.tav = tv ? { sala: tv.sala, tavolo: tv.tavolo } : null;
        if (tv && tv.aperto) { const m = minutiTra(tv.aperto, s.d); if (m != null) s.min = m; }
      }
      if (centriRicavo) {
        const incasso = r2(lista.reduce((t, s) => t + s.tot, 0));
        const catalogo = await leggiMenu(pz, tenant, lista, articoli, incasso, await classiCassa(p, tenant), false);
        fuori = { ok: true, schema_ok: true, da, a, troncato, documenti: lista.length, ricavi: aggregaCentri(tenant, catalogo, incasso) };
      } else if (camerieri) {
        fuori = { ok: true, schema_ok: true, da, a, troncato, nomi, camerieri: calcolaCamerieri(lista) };
      } else if (sp.get("stats") !== null) {
        /* le statistiche: stesso periodo dell'elenco, con le righe di tutti gli scontrini (le varianti si riconoscono da owner_hash_code) */
        const rr = ids.length ? (await pz.query(
          `SELECT ta.dati->>'transaction_id' AS tid, ta.dati->>'article_id' AS aid, ta.dati->>'qty_weight' AS q, ta.dati->>'price' AS p,
                  ta.dati->>'discount' AS s, (coalesce(ta.dati->>'owner_hash_code', '') <> '') AS v
             FROM zmenu_dato ta
            WHERE ta.tenant_id = $1 AND ta.tabella = 'trans_articles' AND ta.lotto = ANY($2::text[]) AND ta.dati->>'transaction_id' = ANY($3::text[])`, [tenant, lotti, ids])).rows : [];
        const righeS = rr.map(x => ({ tid: x.tid, n: nomeArt.get(String(x.aid)) ? String(nomeArt.get(String(x.aid))).trim() : "Articolo n. " + x.aid, q: num(x.q), p: num(x.p), s: num(x.s), v: !!x.v }));
        res.statusCode = 200;
        return res.end(JSON.stringify({ ok: true, schema_ok: true, locale, serata, da, a, troncato, nomi, stats: calcolaStats(lista, righeS, { senzaAcqua: sp.get("senza") === "acqua", perPersona: serata }) }));
      } else {
        const lim = await limiti();
        const dashboard = calcolaDashboard(lista, serata);
        if (menu && lista.length) {
          dashboard.menu = await leggiMenu(pz, tenant, lista, articoli, dashboard.incasso, await classiCassa(p, tenant), acc.sess.livello === 1 && acc.sess.fonte !== "chat");
        }
        fuori = { ok: true, schema_ok: true, locale, serata, oggi: oggi(), nomi, da, a, primo: lim.rows[0].primo || null, ultimo: lim.rows[0].ultimo || null, troncato, scontrini: lista, dashboard };
      }
    }
  } catch (e) {
    if (manca(e)) { res.statusCode = 200; return res.end(JSON.stringify({ ok: true, schema_ok: false, scontrini: [], nomi: {} })); }
    console.error("vendite GET:", e && e.message);
    return male(502, "database non raggiungibile");
  }
  res.statusCode = 200;
  if (req.method === "HEAD") return res.end();
  const corpo = Buffer.from(JSON.stringify(fuori));
  if (/\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""))) {
    res.setHeader("Content-Encoding", "gzip");
    return res.end(zlib.gzipSync(corpo));
  }
  return res.end(corpo);
};

async function classiCassa(p, tenant) {
  try {
    const r = await p.query("SELECT chiave, gruppo FROM cassa_voce_gruppo WHERE tenant_id = $1", [tenant]);
    return new Map(r.rows.map(x => [x.chiave, x.gruppo]));
  } catch (e) {
    if (!manca(e)) throw e;
    return new Map(); // tabella non ancora creata: nessuna scelta manuale
  }
}

module.exports.tipoDoc = tipoDoc;
module.exports.costruisciGiorno = costruisciGiorno;
module.exports.giornata = giornata;
module.exports.calcolaStats = calcolaStats;
module.exports.calcolaDashboard = calcolaDashboard;
module.exports.calcolaCamerieri = calcolaCamerieri;
