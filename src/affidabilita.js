/* MEDUZA — Affidabilità del fornitore rispetto agli aumenti (D-195). Nessuna dipendenza, nessun DOM: gira nel browser
   (window.MEDUZA_AFFID) e in Node (scripts/check_affidabilita.js).

   Walter, 28/10: «score di affidabilità fornitore in relazione agli aumenti che effettua durante l'anno; statistiche su quali
   prodotti subiscono più spesso variazioni e in che percentuale».

   COME SI CALCOLA, E COSA NON SI DICE. Non è intelligenza artificiale: è una regola scritta qui, spiegabile a voce.
   · Una SERIE è un prodotto di un fornitore nella stessa unità (come nel resto del programma). I suoi acquisti, in ordine di
     data, danno i PREZZI DEL GIORNO. Fra un acquisto e il successivo il prezzo cambia o resta uguale.
   · Una VARIAZIONE è un cambio di prezzo oltre la tolleranza (TOL_PCT, 1%: sotto è arrotondamento di fattura). Può essere
     un RINCARO o un RIBASSO. Una serie con meno di MIN_ACQUISTI acquisti non ha un andamento e non entra nello score.
   · Per un FORNITORE: tra le sue serie si guardano i rincari. Lo SCORE va da 0 a 100 e parte da 100:
        − quanto spesso rincara: la quota di passaggi (acquisto → acquisto) che sono rincari, pesata sulla spesa della serie;
        − di quanto: il rincaro medio (in %) di quei rincari, pesato allo stesso modo.
     score = 100 − 60 × frequenza − 40 × min(1, rincaroMedio / 20%)
     (rincarare in ogni passaggio vale −60; un rincaro medio del 20% o più vale −40). I ribassi non rialzano lo score: un
     fornitore che tiene fermo il prezzo e un fornitore che lo cala sono entrambi «affidabili»; il ribasso si legge a parte.
   · Sotto MIN_SERIE serie valutabili, o MIN_PASSAGGI passaggi in tutto, lo score è null («dati insufficienti»): niente cifra
     inventata. Le bande (≥80 stabile, 55-79 monitorare, <55 sale spesso) sono un'IPOTESI da tarare con Walter.
   · Per i PRODOTTI: quante volte hanno cambiato prezzo, quante volte in su, di quanto in media, e quanto è salito in tutto
     fra il primo e l'ultimo prezzo del periodo.
   Le note di credito, gli omaggi e le righe escluse non entrano (lo decide chi chiama passando solo righe con un prezzo). */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MEDUZA_AFFID = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const TOL_PCT = 1;          // sotto l'1% il prezzo «non è cambiato»: arrotondamenti di fattura
  const MIN_ACQUISTI = 3;     // una serie con meno acquisti non ha un andamento
  const MIN_SERIE = 3;        // serie valutabili per dare uno score a un fornitore
  const MIN_PASSAGGI = 6;     // passaggi acquisto→acquisto in tutto
  const PESO_FREQ = 60, PESO_ENTITA = 40, RINCARO_PIENO = 20;
  const BANDE = [[80, "stabile"], [55, "monitorare"], [-1, "sale spesso"]];

  /* VOCI CHE NON SONO UN PREZZO DI MERCE (D-212). Cauzioni, vuoti a rendere, diritti SIAE, manodopera, servizi e trasporti sono importi che
     cambiano a ogni fattura senza che il fornitore abbia «rincarato» niente: letti come serie di prezzi davano rincari del 400-2.400% (cauzioni
     da 2,50 a 62,50 €) e punteggi bassi ingiusti. Misurato sui dati veri il 31/10: tolte, la mediana di Meduza passa da 83 a 95. Si riconoscono
     dalla descrizione, qui, cosi' la pagina Fornitori e l'analisi usano la stessa regola. */
  const NON_MERCE = /cauzion|vuot[oi] a rendere|addebito vuoti|diritti|\bs[. ]?i[. ]?a[. ]?e\b|manodopera|\bservizi?o?\b|\btrasport|spese (di )?(spedizione|incasso|bollo)|\bcommission|\bcanone\b|abbonament|\binteressi\b|\barrotondament/i;
  const eMerce = desc => !NON_MERCE.test(String(desc == null ? "" : desc));
  const r1 = v => Math.round(v * 10) / 10;
  const banda = s => (s == null ? "dati insufficienti" : BANDE.find(b => s >= b[0])[1]);

  /* i prezzi del giorno di una serie: un solo prezzo per data (la mediana fra gli acquisti dello stesso giorno), in ordine.
     `punti` = [{ d, p, t }] con t = la spesa di quel giorno. */
  function prezziGiorno(punti) {
    const g = new Map();
    for (const x of punti) { const a = g.get(x.d); if (a) a.push(x); else g.set(x.d, [x]); }
    return [...g.keys()].sort().map(d => {
      const a = g.get(d).slice().sort((x, y) => x.p - y.p);
      const m = a[Math.floor((a.length - 1) / 2)];
      return { d, p: m.p, t: a.reduce((s, x) => s + x.t, 0), ...(m.sdi ? { sdi: m.sdi, desc: m.desc } : {}) };
    });
  }
  /* i passaggi di una serie: [{ da, a, pc }] con pc = variazione in % fra due prezzi del giorno consecutivi */
  function passaggi(serie, dettaglio = false) {
    const out = [];
    for (let i = 1; i < serie.length; i++) {
      const pc = (serie[i].p - serie[i - 1].p) / serie[i - 1].p * 100;
      const prima = serie[i - 1], dopo = serie[i];
      out.push({ da: prima.d, a: dopo.d, pc: Math.abs(pc) < TOL_PCT ? 0 : pc,
        ...(dettaglio ? { prima: prima.p, dopo: dopo.p, sdiPrima: prima.sdi, sdiDopo: dopo.sdi, descPrima: prima.desc, descDopo: dopo.desc } : {}) });
    }
    return out;
  }
  /* righe: [{ fornitore, prodotto, unita, data, p, t }] (p = prezzo unitario, t = totale della riga). Raggruppa per serie. */
  function serie(righe, dettaglio = false) {
    const S = new Map();
    for (const r of righe) {
      if (!(r.p > 0) || !r.fornitore || !r.data || !eMerce(r.prodotto)) continue;
      const k = r.fornitore + "\u0000" + r.prodotto + "\u0000" + (r.unita || "");
      let s = S.get(k);
      if (!s) S.set(k, s = { fornitore: r.fornitore, prodotto: r.prodotto, unita: r.unita || "", punti: [], tot: 0 });
      s.punti.push({ d: r.data, p: r.p, t: Number(r.t) || 0, ...(dettaglio && r.sdi ? { sdi: r.sdi, desc: r.desc } : {}) });
      s.tot += Number(r.t) || 0;
    }
    return [...S.values()].map(s => {
      const pg = prezziGiorno(s.punti), pas = passaggi(pg, dettaglio);
      const su = pas.filter(x => x.pc > 0), giu = pas.filter(x => x.pc < 0);
      /* I SOLDI (D-241, Walter 13/11: «la situazione in % ed in soldi degli aumenti»). Non una stima: quanto e' stato PAGATO in piu' rispetto al primo prezzo
         del periodo, acquisto per acquisto. Una riga da `t` euro a prezzo `p` ha quantita' t/p; al primo prezzo `p0` quella quantita' sarebbe costata t·p0/p.
         extra = Σ (t − t·p0/p) sulle righe piu' care del primo prezzo di oltre la tolleranza; ribasso = lo stesso al contrario; base = Σ t·p0/p (la
         spesa a prezzo fermo). Per riga extra < t: non puo' mai superare i soldi usciti (D-047). Le righe del primo giorno sono il prezzo di partenza. */
      const p0 = pg[0] ? pg[0].p : null, d0 = pg[0] ? pg[0].d : null;
      let extra = 0, ribasso = 0, base = 0;
      if (p0 > 0) for (const x of s.punti) {
        if (!(x.t > 0) || !(x.p > 0)) continue;
        const fermo = x.t * p0 / x.p;
        base += fermo;
        if (x.d === d0) continue;
        const pc = (x.p - p0) / p0 * 100;
        if (pc >= TOL_PCT) extra += x.t - fermo; else if (pc <= -TOL_PCT) ribasso += fermo - x.t;
      }
      return {
        extra, ribasso, base, ultimoRincaro: su.length ? su[su.length - 1].a : null,
        fornitore: s.fornitore, prodotto: s.prodotto, unita: s.unita, tot: s.tot, acquisti: pg.length,
        passaggi: pas.length, rincari: su.length, ribassi: giu.length, fermi: pas.length - su.length - giu.length,
        rincaroMedio: su.length ? su.reduce((a, x) => a + x.pc, 0) / su.length : 0,
        ribassoMedio: giu.length ? giu.reduce((a, x) => a + x.pc, 0) / giu.length : 0,
        primo: pg[0] ? pg[0].p : null, ultimo: pg.length ? pg[pg.length - 1].p : null,
        totale: pg.length > 1 ? (pg[pg.length - 1].p - pg[0].p) / pg[0].p * 100 : 0,
        da: pg[0] ? pg[0].d : null, a: pg.length ? pg[pg.length - 1].d : null,
        valutabile: pg.length >= MIN_ACQUISTI,
        ...(dettaglio ? { variazioni: pas.filter(x => x.pc !== 0) } : {}),
      };
    });
  }
  /* lo score di un fornitore dalle sue serie (già calcolate da `serie`) */
  function score(serieFornitore, opz) {
    const v = serieFornitore.filter(s => s.valutabile && s.passaggi > 0);
    const pas = v.reduce((a, s) => a + s.passaggi, 0);
    /* `opz` abbassa le soglie per chi aggrega pochi prodotti (un gruppo di acquisto: Variazioni di prezzo per gruppo); senza, valgono quelle del fornitore */
    const minSerie = opz && opz.minSerie != null ? opz.minSerie : MIN_SERIE, minPas = opz && opz.minPassaggi != null ? opz.minPassaggi : MIN_PASSAGGI;
    if (v.length < minSerie || pas < minPas) return { score: null, banda: banda(null), serie: v.length, passaggi: pas };
    let pesoTot = 0, freq = 0, ent = 0, nRinc = 0, nSaliti = 0;
    for (const s of v) {
      const w = Math.max(s.tot, 0.01);
      pesoTot += w;
      freq += w * (s.rincari / s.passaggi);
      ent += w * s.rincaroMedio;
      nRinc += s.rincari;
      if (s.rincari > 0) nSaliti++;
    }
    const f = freq / pesoTot, e = ent / pesoTot;
    const sc = Math.max(0, Math.min(100, 100 - PESO_FREQ * f - PESO_ENTITA * Math.min(1, e / RINCARO_PIENO)));
    /* `saliti` = su quanti dei prodotti valutati il prezzo e' salito almeno una volta: dice se il fornitore rincara in generale (tanti
       prodotti) o su un solo prodotto, cosa che il punteggio da solo non distingue. Non entra nel punteggio. */
    return { score: Math.round(sc), banda: banda(sc), serie: v.length, saliti: nSaliti, passaggi: pas, rincari: nRinc,
      frequenza: r1(f * 100), rincaroMedio: r1(e) };
  }
  /* GLI AUMENTI DI UN FORNITORE nel periodo, in % e in soldi (D-241): la somma sulle sue serie con almeno 2 acquisti (le altre non hanno un «prima»). Si legge anche dove lo
     score e' null: un fornitore con pochi prodotti ha comunque pagato di piu' (o no). `pct` = soldi in piu' / spesa a prezzo fermo. */
  function aumenti(ss) {
    let extra = 0, ribasso = 0, base = 0, saliti = 0, serie = 0, ultimo = null;
    for (const s of ss) {
      if (!(s.passaggi > 0)) continue;
      serie++; extra += s.extra; ribasso += s.ribasso; base += s.base;
      if (s.rincari > 0) saliti++;
      if (s.ultimoRincaro && (!ultimo || s.ultimoRincaro > ultimo)) ultimo = s.ultimoRincaro;
    }
    return { extra, ribasso, base, netto: extra - ribasso, pct: base > 0 ? extra / base * 100 : 0, pctRibasso: base > 0 ? ribasso / base * 100 : 0, saliti, serie, ultimo };
  }
  /* tutti i fornitori: [{ fornitore, ...score, spesa, serie: [...] }], dal più basso (i più preoccupanti prima); i senza score in coda */
  function perFornitore(righe) {
    const S = serie(righe), per = new Map();
    for (const s of S) { const a = per.get(s.fornitore); if (a) a.push(s); else per.set(s.fornitore, [s]); }
    const out = [...per.entries()].map(([fornitore, ss]) => Object.assign({ fornitore, spesa: ss.reduce((a, s) => a + s.tot, 0), prodotti: ss, aum: aumenti(ss) }, score(ss)));
    return out.sort((a, b) => (a.score == null) - (b.score == null) || (a.score || 0) - (b.score || 0) || b.spesa - a.spesa);
  }
  /* i prodotti che cambiano più spesso prezzo: dalle serie valutabili, per numero di cambi e poi per rincaro medio */
  function prodottiInstabili(righe, soloRincari) {
    return serie(righe).filter(s => s.valutabile && s.passaggi > 0).map(s => Object.assign({}, s, {
      cambi: s.rincari + s.ribassi, quotaCambi: r1((s.rincari + s.ribassi) / s.passaggi * 100),
    })).filter(s => s.cambi > 0 && (!soloRincari || s.rincari > 0))
      .sort((a, b) => b.cambi - a.cambi || b.rincaroMedio - a.rincaroMedio || b.tot - a.tot);
  }
  return { NON_MERCE, eMerce, TOL_PCT, MIN_ACQUISTI, MIN_SERIE, MIN_PASSAGGI, PESO_FREQ, PESO_ENTITA, RINCARO_PIENO, BANDE, banda,
    prezziGiorno, passaggi, serie, score, aumenti, perFornitore, prodottiInstabili };
});
