/* MEDUZA — i calcoli dei centri di ricavo, ordini e previsioni (D-191). Nessuna dipendenza, nessun DOM.
   Gira identico nel browser (window.MEDUZA_REPCALC) e in Node (api/_rotte/ordini.js, scripts/check_ordini.js).

   COSA FA, E COSA NON FA. Sono tutti calcoli SPIEGABILI: ogni risultato porta con se' il metodo e su quanti dati si basa, e
   dove i dati non bastano restituisce null invece di inventare un numero. Non e' intelligenza artificiale: e' un algoritmo
   dichiarato (stagionalita' dell'anno prima corretta dall'andamento recente, oppure media pesata dei mesi vicini), perche' un
   numero previsto che non si sa da dove viene non si puo' discutere con chi lo deve usare.

   Walter, 27/10: «deve imparare e prevedere sulla base passata i futuri consumi e spese, con un algo predittivo».
   Quello che si prevede sono ACQUISTI (la fonte sono le fatture). I consumi veri e la giacenza richiedono la cassa (POS):
   finche' non c'e', nessuna funzione qui dice «sottoscorta». */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MEDUZA_REPCALC = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const GG = 864e5;
  const T = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const diffGg = (a, b) => Math.round((T(b) - T(a)) / GG);
  const sommaGg = (s, n) => iso(T(s) + n * GG);
  const ggMese = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
  const ymPiu = (ym, n) => { const t = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)); return t.toISOString().slice(0, 7); };
  const mediana = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const r3 = v => Math.round(v * 1000) / 1000;

  /* ------------------------------------------------------------------ divisione proporzionale */
  /* Divide `totale` fra tante parti quanti sono i `pesi`, in proporzione, a 3 decimali, in modo che la SOMMA sia esattamente
     `totale` (il resto va alle parti che hanno perso di piu' nell'arrotondamento; `decimali` = 3 se non detto). Pesi tutti a zero = parti uguali. */
  function dividiProporzionale(totale, pesi, decimali) {
    const n = pesi.length;
    if (!n) return [];
    const F = Math.pow(10, decimali == null ? 3 : decimali);
    const T3 = Math.round(totale * F);
    let s = 0;
    for (const p of pesi) s += Math.max(0, +p || 0);
    const grezzo = pesi.map(p => s > 0 ? T3 * Math.max(0, +p || 0) / s : T3 / n);
    const base = grezzo.map(Math.floor);
    let resto = T3 - base.reduce((a, b) => a + b, 0);
    const ordine = grezzo.map((g, i) => [g - base[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let k = 0; resto > 0 && k < ordine.length; k++, resto--) base[ordine[k][1]]++;
    return base.map(v => v / F);
  }

  /* ------------------------------------------------------------------ quote in percento */
  /* Porta delle quantita' {rep: q} a percentuali a 2 decimali che sommano 100 (resto alle parti piu' grandi), togliendo
     le parti sotto `minimo` % (rumore). Null se non c'e' niente da dividere. */
  function quoteDaQuantita(quant, minimo) {
    const voci = Object.entries(quant).map(([k, v]) => [+k, +v]).filter(([, v]) => v > 0);
    const tot = voci.reduce((a, [, v]) => a + v, 0);
    if (!(tot > 0)) return null;
    let tieni = voci.filter(([, v]) => v / tot * 100 >= (minimo == null ? 1 : minimo));
    if (!tieni.length) tieni = voci;
    const tot2 = tieni.reduce((a, [, v]) => a + v, 0);
    const cent = dividiProporzionale(100, tieni.map(([, v]) => v / tot2), 2);     // percentuali a 2 decimali: cosi' le vuole il server
    return tieni.map(([k], i) => [k, cent[i]]).filter(([, p]) => p > 0);
  }

  /* ------------------------------------------------------------------ divisione appresa dalle consegne */
  /* `consegne`: [{data, q: {reparto: quantita}}], una per consegna confermata di QUEL prodotto. Serve almeno `min` consegne
     (3 di default): sotto, un'abitudine non c'e' ancora. Conta le ultime `max` (8), pesate per quantita'. */
  function apprendiQuote(consegne, min, max) {
    const buone = (consegne || []).filter(c => c && c.q && Object.values(c.q).some(v => v > 0)).sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
    if (buone.length < (min == null ? 3 : min)) return null;
    const ultime = buone.slice(-(max == null ? 8 : max));
    const somma = {};
    for (const c of ultime) for (const [k, v] of Object.entries(c.q)) if (v > 0) somma[k] = (somma[k] || 0) + v;
    const q = quoteDaQuantita(somma, 1);
    return q ? { quote: q, n: ultime.length } : null;
  }

  /* ------------------------------------------------------------------ previsione della spesa */
  /* `serie`: { "AAAA-MM": totale } di UN nodo (un centro, una categoria…). `da`/`a`: il periodo da prevedere. `inizioDati`/
     `fineDati`: primo e ultimo giorno per cui i dati sono completi (un mese che comincia prima o finisce dopo e' parziale e non conta). Si usa SOLO la storia
     di mesi interi PRIMA di `da`: cosi' la stessa funzione vale per il futuro e per «cosa avrei previsto» su un periodo passato.
       · se il mese esisteva anche un anno prima: spesa giornaliera di allora × andamento recente
         (mediana dei rapporti degli ultimi 3 mesi contro gli stessi dell'anno prima, tenuta fra 0,5 e 2);
       · altrimenti: media pesata (3,2,1) dei tre mesi interi piu' vicini.
     → { v, metodo: "stagionale"|"media"|"misto", mesi, trend } oppure null (nessun mese intero prima di `da`). */
  function previsioneSpesa(serie, da, a, inizioDati, fineDati) {
    const primoMese = da.slice(0, 7);
    const chiavi = Object.keys(serie || {}).sort();
    if (!chiavi.length) return null;
    /* La storia e' l'elenco CONTINUO dei mesi INTERI, dal primo all'ultimo che i dati coprono per intero: un mese senza acquisti
       non ha una chiave in `serie`, ma vale 0 e DEVE contare (altrimenti sparisce e la media si gonfia: 1.000 a gennaio e a marzo,
       0 a febbraio, non e' "1.000 al mese"). Il mese in corso e' parziale e abbasserebbe la media: fuori. */
    let primo = chiavi[0];
    if (inizioDati) { const p = inizioDati.slice(0, 7); primo = inizioDati.slice(8, 10) === "01" ? p : ymPiu(p, 1); }
    let ultimoOk = ymPiu(primoMese, -1);
    if (fineDati) {
      const f = fineDati.slice(0, 7), fineMese = f + "-" + String(ggMese(f)).padStart(2, "0");
      const u = fineDati >= fineMese ? f : ymPiu(f, -1);
      if (u < ultimoOk) ultimoOk = u;
    }
    /* ...ma si parte dal primo mese in cui QUESTA voce ha davvero comprato: prima non sappiamo se era zero o se la voce non
       esisteva ancora (un centro nato a giugno non aveva «0 € a gennaio»). Senza nessun acquisto in storia non c'e' base. */
    const conAcquisti = chiavi.filter(ym => (serie[ym] || 0) !== 0 && ym >= primo && ym <= ultimoOk);
    if (!conAcquisti.length) return null;
    if (conAcquisti[0] > primo) primo = conAcquisti[0];
    const storia = [];
    for (let ym = primo; ym <= ultimoOk; ym = ymPiu(ym, 1)) storia.push(ym);
    if (!storia.length) return null;
    const tasso = ym => (serie[ym] || 0) / ggMese(ym);
    const ha = new Set(storia);
    /* "la storia recente" = gli ultimi tre mesi interi che esistono, a partire dall'ultimo disponibile */
    const ultimo = storia[storia.length - 1];
    const recenti = [0, 1, 2].map(i => ymPiu(ultimo, -i)).filter(ym => ha.has(ym));
    let trend = null;
    /* il trend e' la MEDIANA dei rapporti mese per mese (non il rapporto fra somme): un mese anomalo di un anno fa (un
       evento, un errore di fattura) non deve trascinare la previsione di tutti i mesi dopo. Servono almeno 2 mesi confrontabili. */
    const rapporti = recenti.filter(ym => ha.has(ymPiu(ym, -12)) && tasso(ymPiu(ym, -12)) > 0).map(ym => tasso(ym) / tasso(ymPiu(ym, -12)));
    if (rapporti.length >= 2) trend = Math.min(2, Math.max(0.5, mediana(rapporti)));
    const pesi = [3, 2, 1];
    let mediaPesata = 0, pesoTot = 0;
    recenti.forEach((ym, i) => { mediaPesata += tasso(ym) * pesi[i]; pesoTot += pesi[i]; });
    const base = pesoTot > 0 ? mediaPesata / pesoTot : 0;
    let v = 0, stag = 0, med = 0;
    for (let ym = primoMese; ym <= a.slice(0, 7); ym = ymPiu(ym, 1)) {
      const inizio = ym + "-01" > da ? ym + "-01" : da;
      const fineMese = ym + "-" + String(ggMese(ym)).padStart(2, "0");
      const fine = fineMese < a ? fineMese : a;
      const giorni = diffGg(inizio, fine) + 1;
      if (giorni <= 0) continue;
      const ieri = ymPiu(ym, -12);
      if (ha.has(ieri)) { v += tasso(ieri) * (trend == null ? 1 : trend) * giorni; stag++; }
      else { v += base * giorni; med++; }
    }
    return { v: Math.round(v * 100) / 100, metodo: stag && med ? "misto" : stag ? "stagionale" : "media", mesi: storia.length, trend };
  }

  /* ------------------------------------------------------------------ il ritmo d'acquisto di un prodotto */
  /* `acquisti`: [{d: "AAAA-MM-GG", q: quantita}] degli ultimi ~13 mesi. Serve a dire «di solito lo compri ogni N giorni, in
     genere X: il prossimo e' atteso il …». NON e' la giacenza: non sa quanto ne hai in magazzino (serve la cassa). Null se
     ci sono meno di 3 acquisti in giorni diversi o se il ritmo e' piu' lento di `maxGiorni` (120). */
  function ritmoProdotto(acquisti, oggi, maxGiorni) {
    const perGiorno = new Map();
    for (const x of acquisti || []) if (x && x.q > 0 && x.d <= oggi && diffGg(x.d, oggi) <= 400) perGiorno.set(x.d, (perGiorno.get(x.d) || 0) + x.q);
    const giorni = [...perGiorno.keys()].sort();
    if (giorni.length < 3) return null;
    const interv = [];
    for (let i = 1; i < giorni.length; i++) interv.push(diffGg(giorni[i - 1], giorni[i]));
    const intervallo = mediana(interv);
    if (!(intervallo >= 1) || intervallo > (maxGiorni || 120)) return null;
    const tipica = mediana(giorni.map(g => perGiorno.get(g)));
    const ultimo = giorni[giorni.length - 1];
    const atteso = sommaGg(ultimo, Math.round(intervallo));
    const scarti = interv.map(i => Math.abs(i - intervallo));
    const mad = mediana(scarti);
    return { n: giorni.length, intervallo: Math.round(intervallo * 10) / 10, tipica: r3(tipica), ultimo, atteso,
      fra: diffGg(oggi, atteso), regolare: giorni.length >= 4 && mad <= Math.max(1, intervallo * 0.35),
      /* quanto se ne compra, in media, in `h` giorni */
      inGiorni: h => r3(tipica * h / intervallo) };
  }

  /* ------------------------------------------------------------------ il messaggio al fornitore */
  const nq = v => String(r3(v)).replace(".", ",");
  /* `righe`: [{descrizione, unita, quantita}] GIA' sommate fra i centri: al fornitore non interessa chi ha chiesto cosa. */
  function messaggioOrdine(o) {
    const righe = (o.righe || []).map((r, i) => (i + 1) + ". " + String(r.descrizione).trim() + " — " + nq(r.quantita) + (r.unita ? " " + String(r.unita).trim() : ""));
    /* con il numero e la data dell'ordine (28/10): il fornitore li ritrova nella conferma e nella bolla */
    return "Buongiorno" + (o.fornitore ? " " + o.fornitore : "") + ",\nvorremmo ordinare" + (o.numero ? " (ordine " + o.numero + (o.data ? " del " + o.data : "") + ")" : "") + ":\n\n" + righe.join("\n")
      + "\n\nGrazie" + (o.locale ? ", " + o.locale : "");
  }
  /* Le righe d'ordine di piu' centri sommate per prodotto e unita': [{descrizione, unita, quantita}] */
  function sommaPerProdotto(righe) {
    const m = new Map();
    for (const r of righe || []) {
      const k = String(r.descrizione).toUpperCase().trim() + "\u0000" + String(r.unita || "").toUpperCase().trim();
      const x = m.get(k) || { descrizione: r.descrizione, unita: r.unita || "", quantita: 0 };
      x.quantita = r3(x.quantita + Number(r.quantita));
      m.set(k, x);
    }
    return [...m.values()];
  }

  /* ------------------------------------------------------------------ il numero per wa.me */
  /* Solo cifre, col prefisso internazionale. Un numero scritto all'italiana (333 123 4567, 080 123456) prende il 39; uno con +
     o 00 resta com'e'. Null = non usabile. La stessa regola di views_preventivi.js (li' non e' esportata) e di /api/ordini, che
     accetta da 6 a 15 cifre: un numero di 6 o 7 cifre il server lo salva ma wa.me non lo puo' usare (servono prefisso e numero),
     e la pagina in quel caso lo dice invece di mostrare «inserisci il numero» davanti a un numero gia' scritto. */
  function numeroWa(v) {
    const s = String(v || "").trim();
    let d = s.replace(/\D/g, "");
    const intl = /^\s*(\+|00)/.test(s);
    if (/^\s*00/.test(s)) d = d.replace(/^00/, "");
    if (!intl && (d[0] === "3" || d[0] === "0") && d.length >= 6 && d.length <= 11) d = "39" + d;
    return d.length >= 8 && d.length <= 15 ? d : null;
  }
  /* Il server accetta il numero se ha 6-15 cifre; wa.me ne vuole almeno 8 col prefisso. Questa dice quale dei due casi e'. */
  function statoNumero(v) {
    const s = String(v || "").trim();
    if (!s) return "assente";
    return numeroWa(s) ? "ok" : "non-usabile";
  }
  const linkWa = (numero, testo) => { const n = numeroWa(numero); return n ? "https://wa.me/" + n + "?text=" + encodeURIComponent(testo) : null; };

  return { dividiProporzionale, quoteDaQuantita, apprendiQuote, previsioneSpesa, ritmoProdotto, messaggioOrdine, sommaPerProdotto,
    numeroWa, statoNumero, linkWa, mediana, diffGg, sommaGg, ymPiu, ggMese };
});
