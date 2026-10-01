/* MEDUZA · src/centro.js — attribuzione di una fattura a un CENTRO fisico.
 *
 * IL PROBLEMA, detto per intero
 * Meduza e Lido Tuka sono due esercizi con la STESSA partita IVA (SERTOURIST SRL,
 * IT08411150728). La fattura elettronica identifica il soggetto fiscale, non il
 * punto vendita: non esiste un campo "centro" da leggere. Quindi l'attribuzione
 * non e' una lettura, e' un'INFERENZA — e va trattata come tale.
 *
 * LA REGOLA
 * Cascata di segnali, dal piu' forte al piu' debole (config/centri.json), e la
 * fattura porta con se' QUALE segnale l'ha deciso. Un'attribuzione senza prova
 * non e' un'attribuzione: chi non aggancia resta `non_attribuito`, si conta e si
 * dichiara. Sommare Meduza e Tuka e' un errore di perimetro invisibile a valle;
 * riempire i buchi indovinando e' peggio, perche' produce un numero che sembra
 * vero. Il 66% degli euro non porta alcun segnale di luogo: quel 66% deve
 * RESTARE visibile come "non attribuito", non essere spalmato.
 *
 * PERCHE' LA SEDE LEGALE NON E' UN SEGNALE
 * Tutte le 8000 fatture hanno la stessa sede del cessionario (via Sac. Di Leo 89,
 * Bisceglie): e' la sede legale della societa'. Usarla vorrebbe dire attribuire a
 * Meduza anche gli ombrelloni consegnati al lido. Vale solo come indirizzo di
 * RESA, dove indica un luogo di consegna e non un dato di registrazione.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MEDUZA_CENTRO = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /** Normalizzazione minima: maiuscole, accenti via, punteggiatura a spazio.
   *  Deve combaciare con l'idea di "parola" usata dai token di config. */
  function norm(s) {
    if (s == null) return "";
    let t = String(s).toUpperCase();
    try { t = t.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); } catch (e) { /* runtime vecchio */ }
    return t.replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function contiene(testo, token) {
    if (!testo || !token) return false;
    const t = norm(token);
    if (!t) return false;
    /* Confine di parola su entrambi i lati: 'DI LEO' non deve agganciare
       'MODIFICA LEONE'. Si lavora su stringa spaziata, non su regex montate a
       runtime, per non dover fare escaping di input che viene da config. */
    return (" " + testo + " ").indexOf(" " + t + " ") >= 0;
  }

  function valida(cfg) {
    const err = [];
    if (!cfg || typeof cfg !== "object") return ["config centri assente"];
    if (!Array.isArray(cfg.centri) || !cfg.centri.length) err.push("manca `centri` non vuoto");
    const visti = {};
    for (const c of cfg.centri || []) {
      if (!c.id) err.push("centro senza `id`");
      else if (visti[c.id]) err.push("id duplicato: " + c.id);
      else visti[c.id] = 1;
      if (!c.nome) err.push("centro " + (c.id || "?") + " senza `nome`");
      const n = ["token_nome", "token_resa", "token_causale", "token_descrizione"]
        .reduce((a, k) => a + ((c[k] || []).length), 0);
      if (!n) err.push("centro " + (c.id || "?") + ": nessun token, non potra' mai agganciare");
    }
    return err;
  }

  /* L'ordine dei segnali E' la regola: chi decide prima vince. Dichiarato qui
     una volta, cosi' non puo' divergere fra codice e documentazione. */
  const SEGNALI = [
    { campo: "cessionario_nome", token: "token_nome", prova: "denominazione del cessionario" },
    { campo: "indirizzo_resa", token: "token_resa", prova: "indirizzo di resa (luogo di consegna)" },
    { campo: "causale", token: "token_causale", prova: "causale del documento" },
    { campo: "descrizione_righe", token: "token_descrizione", prova: "descrizione di riga" },
  ];

  function attributore(cfg) {
    const err = valida(cfg);
    if (err.length) throw new Error("config centri non valido:\n  - " + err.join("\n  - "));
    const NA = cfg.non_attribuito || { id: "non_attribuito", nome: "Non attribuito" };

    /** attribuisci(f) -> { centro, nome, prova, segnale }
     *  `f` e' una fattura in forma perMatch: cessionario_nome, indirizzo_resa,
     *  causale, righe[].descrizione. */
    function attribuisci(f) {
      const campi = {
        cessionario_nome: norm(f.cessionario_nome),
        indirizzo_resa: norm(f.indirizzo_resa),
        causale: norm(f.causale),
        descrizione_righe: norm((f.righe || []).map(r => r.descrizione).join(" ")),
      };
      for (const S of SEGNALI) {
        const testo = campi[S.campo];
        if (!testo) continue;
        for (const c of cfg.centri) {
          for (const tk of (c[S.token] || [])) {
            if (contiene(testo, tk)) {
              return { centro: c.id, nome: c.nome, segnale: S.campo,
                prova: S.prova + ' — "' + tk + '"' };
            }
          }
        }
      }
      return { centro: NA.id, nome: NA.nome, segnale: null,
        prova: "nessun segnale di luogo nel documento" };
    }

    return { attribuisci, centri: cfg.centri, non_attribuito: NA, segnali: SEGNALI };
  }

  return { norm, contiene, valida, attributore, SEGNALI };
});
