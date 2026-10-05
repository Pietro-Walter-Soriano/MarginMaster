/* MEDUZA — un fornitore, un nome (D-087).
   =============================================================================
   Richiesta del cliente, 04/10: «UNIVERSALAB SRLS e UNIVERSALAB S.R.L.S. sono la stessa
   cosa: se cambiano solo i punti, o solo maiuscole e minuscole, sono lo stesso fornitore,
   sempre, e i risultati vanno accorpati».

   Il nome del fornitore arriva dalla fattura elettronica cosi' come l'ha scritto lui, e
   lo stesso fornitore lo scrive in modi diversi da una fattura all'altra. Prima di questo
   file ogni modo era un fornitore a se': due righe in Articoli, due serie di prezzo negli
   alert, due voci nel filtro fornitore, un prezzo di riferimento salvato su una e non
   sull'altra.

   LA CHIAVE: il nome in maiuscolo, senza accenti e senza nulla che non sia una lettera o
   una cifra (punti, virgole, apostrofi, spazi). Due nomi con la stessa chiave sono lo stesso
   fornitore. Non si va oltre: «S.A.S.» e «S.R.L.» restano diversi, perche' una forma
   societaria diversa puo' essere davvero un'altra societa', e il cliente ha chiesto i punti
   e le maiuscole, non le ragioni sociali.

   IL NOME DA MOSTRARE: fra i modi in cui il fornitore si e' scritto, quello usato su PIU'
   fatture; a parita' il piu' recente, poi l'ordine alfabetico. Una regola fissa, non una
   scelta a mano: riclassifica.js, build_reale.js e sync.js leggono lo stesso fatture.json e
   arrivano allo stesso nome, quindi le righe classificate, il payload e il database si
   parlano senza tabelle di corrispondenza.                                   */

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MEDUZA_FORNITORE = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /** La chiave di un nome: «Universalab S.r.l.s.» e «UNIVERSALAB SRLS» -> «UNIVERSALABSRLS». */
  function chiave(nome) {
    return String(nome == null ? "" : nome).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  /** Dalle fatture ({fornitore, data}) il nome da usare per ogni modo di scrivere un fornitore.
   *  Ritorna { nome(grezzo) -> nome da mostrare, gruppi: [{canonico, varianti:[{nome, n, ultima}]}] }:
   *  `gruppi` sono solo i fornitori scritti in piu' modi, per il resoconto. */
  function canonizzatore(fatture) {
    const g = new Map();
    for (const f of fatture || []) {
      const nome = f && f.fornitore;
      if (!nome) continue;
      const k = chiave(nome);
      if (!k) continue;
      let m = g.get(k);
      if (!m) g.set(k, m = new Map());
      const v = m.get(nome) || { nome, n: 0, ultima: "" };
      v.n++;
      if ((f.data || "") > v.ultima) v.ultima = f.data || "";
      m.set(nome, v);
    }
    const canon = new Map(), gruppi = [];
    for (const [k, m] of g) {
      const vs = [...m.values()].sort((a, b) => b.n - a.n
        || (b.ultima > a.ultima ? 1 : b.ultima < a.ultima ? -1 : 0)
        || (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : 0));
      canon.set(k, vs[0].nome);
      if (vs.length > 1) gruppi.push({ canonico: vs[0].nome, varianti: vs });
    }
    gruppi.sort((a, b) => b.varianti.reduce((t, v) => t + v.n, 0) - a.varianti.reduce((t, v) => t + v.n, 0));
    return { nome: n => (n == null ? n : canon.get(chiave(n)) || n), gruppi };
  }

  /** Comodita' per i tre script: riscrive `fornitore` su ogni fattura e ritorna i gruppi. */
  function accorpa(fatture) {
    const C = canonizzatore(fatture);
    for (const f of fatture || []) if (f && f.fornitore) f.fornitore = C.nome(f.fornitore);
    return C.gruppi;
  }

  return { chiave, canonizzatore, accorpa };
});
