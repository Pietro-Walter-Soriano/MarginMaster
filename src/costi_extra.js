/* MEDUZA — I costi che NON passano dal cassetto fiscale (D-242): assicurazioni, commissioni POS, fatture estere, carte di credito, fitto,
 * imposte e tasse, rimborsi km, ecc. Nessuna dipendenza, nessun DOM: gira nel browser (window.MEDUZA_COSTI), nel server (api/_rotte/costi_extra.js)
 * e nei test. Un posto solo per le regole, cosi' la pagina, l'API e i conti non divergono.
 *
 * COME SI CALCOLA IL COSTO DI UN PERIODO. Un costo ha un importo, una data di inizio e una FREQUENZA:
 *   - «una volta»  : l'importo cade nel giorno di inizio (una commissione, una multa, un rimborso);
 *   - «mensile»    : l'importo cade il giorno `giorno` di ogni mese, dal mese di inizio al mese di fine (o senza fine);
 *   - «trimestrale»/«semestrale»/«annuale»: lo stesso, ogni 3, 6 o 12 mesi dal mese di inizio.
 * Il costo di un periodo [da, a] e' la SOMMA degli importi che cadono dentro (estremi compresi): una scadenza reale, non una media. Un affitto di
 * 1.200 € al mese pesa 1.200 € nel mese in cui cade, anche se il periodo scelto e' di 5 giorni: e' il modo in cui si paga davvero. Chi vuole
 * una media guarda un periodo lungo. `giorno` oltre la fine del mese (31 in febbraio) cade nell'ultimo giorno del mese.
 *
 * COSA NON FA: non prevede, non inventa importi, non conosce gli aumenti futuri. Un importo che cambia (il fitto sale) si registra come due costi
 * (il primo con una data di fine, il secondo con un inizio nuovo): la storia resta leggibile.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MEDUZA_COSTI = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* «date» (19/11, Walter: «permettere scelta anche da calendario per rateizzare inserendo la data di scadenza»): l'importo cade in OGNUNA delle date scelte a mano
     (rate), tutte uguali. `inizio` e' la prima, `fine` l'ultima, `date` l'elenco. */
  const FREQUENZE = ["una_volta", "mensile", "trimestrale", "semestrale", "annuale", "date"];
  const NOME_FREQ = { una_volta: "una volta", mensile: "ogni mese", trimestrale: "ogni 3 mesi", semestrale: "ogni 6 mesi", annuale: "ogni anno", date: "a date scelte (rate)" };
  const MAX_DATE = 60;
  const OGNI = { mensile: 1, trimestrale: 3, semestrale: 6, annuale: 12 };
  /* Le voci tipiche, per la tendina: il resto si scrive. `natura` decide dove va nel Conto economico (come D.fissi_class: Struttura, Servizi,
     Personale, Tassazione su lavoro, Ammortamenti). */
  const TIPI = [
    { k: "assicurazione", nome: "Assicurazioni", natura: "Struttura" },
    { k: "pos", nome: "Commissioni POS e banca", natura: "Servizi" },
    { k: "estera", nome: "Fatture estere", natura: "Servizi" },
    { k: "carta", nome: "Carte di credito", natura: "Servizi" },
    { k: "fitto", nome: "Fitto", natura: "Struttura" },
    { k: "imposte", nome: "Imposte e tasse", natura: "Tassazione su lavoro" },
    { k: "rimborso", nome: "Rimborsi chilometrici", natura: "Personale" },
    { k: "altro", nome: "Altro", natura: "Servizi" },
  ];
  const NATURE = ["Struttura", "Servizi", "Personale", "Tassazione su lavoro", "Ammortamenti"];

  const T = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const ggMese = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();                 // m = 1..12
  const iso = (y, m, g) => y + "-" + String(m).padStart(2, "0") + "-" + String(g).padStart(2, "0");
  const ISO = /^\d{4}-\d{2}-\d{2}$/;

  /* Le date in cui un costo cade dentro [da, a] (estremi compresi), in ordine. Un costo senza `fine` non finisce; la `fine` e' l'ultimo giorno utile. */
  function scadenze(c, da, a) {
    if (!c || !ISO.test(c.inizio || "") || !ISO.test(da) || !ISO.test(a) || a < da) return [];
    const fine = c.fine && ISO.test(c.fine) ? c.fine : "9999-12-31";
    const lim = fine < a ? fine : a;
    if (c.inizio > lim && c.frequenza !== "date") return [];
    if (c.frequenza === "una_volta") return c.inizio >= da && c.inizio <= lim ? [c.inizio] : [];
    if (c.frequenza === "date") return (Array.isArray(c.date) ? c.date : []).filter(d => ISO.test(d || "") && d >= da && d <= a && d >= c.inizio).sort();
    const passo = OGNI[c.frequenza];
    if (!passo) return [];
    const g0 = c.giorno >= 1 && c.giorno <= 31 ? c.giorno : +c.inizio.slice(8, 10);
    const out = [];
    let y = +c.inizio.slice(0, 4), m = +c.inizio.slice(5, 7);
    for (let n = 0; n < 2400; n++) {                                      // tetto: 200 anni di mesi, mai un giro infinito
      const g = Math.min(g0, ggMese(y, m)), d = iso(y, m, g);
      if (d > lim) break;
      if (d >= da && d >= c.inizio) out.push(d);
      m += passo; while (m > 12) { m -= 12; y++; }
    }
    return out;
  }
  /* L'importo di un costo in un periodo: somma degli importi che cadono dentro. */
  const importoIn = (c, da, a) => scadenze(c, da, a).length * (Number(c.importo) || 0);

  /* LA MEDIA ANNUA, per chi proietta (Stress test, break-even): i costi che cadono in 12 mesi interi che finiscono a `fino` (estremi compresi). Un periodo
     corto (15 giorni) con una scadenza dentro direbbe «fitto 1.200 € in 15 giorni = 29.200 l'anno»; senza scadenza direbbe zero: sbaglia in tutti e due i modi.
     Dodici mesi interi contengono ogni scadenza esattamente il numero di volte che le spetta: un costo nato 10 mesi fa ne ha 10, non 12 (e' cio' che e'
     stato davvero pagato, non una promessa); uno che finisce prima di `fino` ne ha solo fino alla sua fine. */
  function annuoA(costi, fino) {
    if (!ISO.test(fino || "")) return 0;
    const y = +fino.slice(0, 4), m = +fino.slice(5, 7), g = +fino.slice(8, 10);
    const da = iso(y - 1, m, Math.min(g, ggMese(y - 1, m)));
    const dopo = new Date(T(da) + 864e5).toISOString().slice(0, 10);                    // il giorno dopo: 12 mesi esatti, senza contare due volte il confine
    return (costi || []).reduce((t, c) => t + importoIn(c, dopo, fino), 0);
  }
  /* I costi di un periodo, per voce di Conto economico: [{ voce, natura, importo, n }]. La voce e' il nome del tipo (o la voce scritta a mano). */
  function perVoce(costi, da, a) {
    const m = new Map();
    for (const c of costi || []) {
      const imp = importoIn(c, da, a);
      if (!imp) continue;
      const voce = voceDi(c);
      const x = m.get(voce) || { voce, natura: naturaDi(c), importo: 0, n: 0 };
      x.importo += imp; x.n += scadenze(c, da, a).length;
      m.set(voce, x);
    }
    return [...m.values()].sort((p, q) => q.importo - p.importo);
  }
  const tipoDi = c => TIPI.find(t => t.k === c.tipo) || TIPI[TIPI.length - 1];
  /* LA SOTTOCATEGORIA (D-260, Walter 16/11): le spese fuori fattura stanno in «Servizi» (macro FORNITURE GENERALI) e ognuna ha una sottocategoria, scelta fra
     quelle di sempre o CREATA scrivendola (Assicurazioni, POS, Carte di credito...). E' il nome con cui il costo compare in Articoli e, se non c'e' una voce
     scritta a mano, nel Conto economico. Senza, vale il nome del tipo (i costi scritti prima di D-260). */
  const CATEGORIA = "Servizi";
  const pulisci = s => String(s == null ? "" : s).trim().replace(/\s+/g, " ");
  const sottoDi = c => pulisci(c && c.sottocategoria) || tipoDi(c || {}).nome;
  const voceDi = c => pulisci(c.voce) || sottoDi(c);
  const naturaDi = c => (NATURE.indexOf(c.natura) >= 0 ? c.natura : tipoDi(c).natura);
  const piega = s => pulisci(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  /* il tipo che corrisponde a un nome di sottocategoria («assicurazioni» = Assicurazioni), altrimenti «altro»: serve a dare la natura giusta nel Conto economico */
  const tipoDaSotto = nome => { const q = piega(nome); const t = TIPI.find(x => piega(x.nome) === q); return t ? t.k : "altro"; };
  /* le sottocategorie che si possono scegliere: quelle di base e quelle gia' usate da un costo, in ordine alfabetico («Altro» in fondo) */
  function sottocategorie(costi) {
    const m = new Map();
    for (const t of TIPI) m.set(piega(t.nome), t.nome);
    for (const c of costi || []) { const n = pulisci(c && c.sottocategoria); if (n && !m.has(piega(n))) m.set(piega(n), n); }
    return [...m.values()].sort((a, b) => (a === "Altro") - (b === "Altro") || a.localeCompare(b, "it"));
  }

  /* Controlli di una riga (stessi nel browser e nel server). Ritorna { errore } o { costo } ripulito. */
  function valida(x) {
    const e = m => ({ errore: m });
    if (!x || typeof x !== "object") return e("costo non valido");
    const descr = typeof x.descrizione === "string" ? x.descrizione.trim().replace(/\s+/g, " ") : "";
    if (!descr || descr.length > 200) return e("descrizione: da 1 a 200 caratteri");
    if (/[\u0000-\u001f\u007f]/.test(descr)) return e("descrizione: caratteri non ammessi");
    if (typeof x.importo !== "number" || !isFinite(x.importo) || x.importo <= 0 || x.importo > 10000000) return e("importo: un numero maggiore di zero (fino a 10.000.000 €)");
    const importo = Math.round(x.importo * 100) / 100;
    if (FREQUENZE.indexOf(x.frequenza) < 0) return e("frequenza: una volta, mensile, trimestrale, semestrale, annuale o a date scelte");
    if (x.frequenza !== "date" && (!ISO.test(x.inizio || "") || isNaN(T(x.inizio)) || new Date(T(x.inizio)).toISOString().slice(0, 10) !== x.inizio || x.inizio < "2000-01-01" || x.inizio > "2100-12-31")) return e("data di inizio: AAAA-MM-GG");
    /* le rate a date scelte: da 2 a 60 date valide e diverse; la prima e' l'inizio, l'ultima la fine */
    let date = null;
    if (x.frequenza === "date") {
      const l = Array.isArray(x.date) ? x.date : [];
      if (l.length < 1 || l.length > MAX_DATE) return e("rate: da 1 a " + MAX_DATE + " date");
      for (const d of l) if (!ISO.test(d || "") || isNaN(T(d)) || new Date(T(d)).toISOString().slice(0, 10) !== d || d < "2000-01-01" || d > "2100-12-31") return e("rate: ogni data va scritta AAAA-MM-GG");
      date = [...new Set(l)].sort();
    } else if (x.date != null && !(Array.isArray(x.date) && !x.date.length)) return e("le date a scelta valgono solo per la frequenza «a date scelte»");
    let fine = null;
    if (date) { x = Object.assign({}, x, { inizio: date[0], fine: date[date.length - 1] }); }
    if (x.fine != null && x.fine !== "" && !date) {
      if (x.frequenza === "una_volta") return e("un costo «una volta» non ha una data di fine");
      if (!ISO.test(x.fine) || new Date(T(x.fine)).toISOString().slice(0, 10) !== x.fine || x.fine > "2100-12-31") return e("data di fine: AAAA-MM-GG");
      if (x.fine < x.inizio) return e("la data di fine è prima di quella di inizio");
      fine = x.fine;
    }
    let giorno = null;
    if (x.giorno != null && x.giorno !== "") {
      if (!Number.isInteger(x.giorno) || x.giorno < 1 || x.giorno > 31) return e("giorno del mese: da 1 a 31");
      if (x.frequenza === "una_volta") return e("un costo «una volta» non ha un giorno del mese");
      giorno = x.giorno;
    }
    let sotto = null;
    if (x.sottocategoria != null && String(x.sottocategoria).trim() !== "") {
      sotto = pulisci(x.sottocategoria);
      if (sotto.length > 80 || /[\u0000-\u001f\u007f]/.test(sotto) || sotto === "—") return e("sottocategoria: da 1 a 80 caratteri");
    }
    /* senza tipo (la pagina nuova manda solo la sottocategoria) il tipo si ricava dal nome */
    const tipo = x.tipo == null || x.tipo === "" ? (sotto ? tipoDaSotto(sotto) : null) : x.tipo;
    if (TIPI.every(t => t.k !== tipo)) return e("tipo: scegli una voce della lista");
    let voce = null;
    if (x.voce != null && String(x.voce).trim() !== "") {
      voce = String(x.voce).trim().replace(/\s+/g, " ");
      if (voce.length > 80 || /[\u0000-\u001f\u007f]/.test(voce)) return e("voce: al massimo 80 caratteri");
    }
    let natura = null;
    if (x.natura != null && x.natura !== "") { if (NATURE.indexOf(x.natura) < 0) return e("natura: " + NATURE.join(", ")); natura = x.natura; }
    let nota = null;
    if (x.nota != null && String(x.nota).trim() !== "") {
      nota = String(x.nota).trim();
      if (nota.length > 400 || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(nota)) return e("nota: al massimo 400 caratteri");
    }
    if (date) fine = date[date.length - 1];
    return { costo: { descrizione: descr, importo, frequenza: x.frequenza, inizio: x.inizio, fine, giorno, tipo, sottocategoria: sotto, voce, natura, nota, date } };
  }

  return { FREQUENZE, NOME_FREQ, TIPI, NATURE, CATEGORIA, scadenze, importoIn, annuoA, perVoce, tipoDi, voceDi, sottoDi, sottocategorie, tipoDaSotto, naturaDi, valida };
});
