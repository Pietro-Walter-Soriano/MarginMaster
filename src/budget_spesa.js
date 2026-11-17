/* MEDUZA — BUDGET DI SPESA di un prodotto o di una voce dell'albero (D-263, Walter 17/11).
 *
 * «In scheda prodotto dare possibilità di aggiungere budget di spesa, confronto live fra spesa effettuata e budget disponibile, con colori rosso/verde/giallo
 * man mano che ci avviciniamo al budget. Possibilità di mettere budget per ogni sotto-categoria (es. di carne spendere 10k€/mese).»
 *
 * Nessuna dipendenza, nessun DOM: gira nel browser (window.MEDUZA_BUDGET_SPESA), nel server (api/_rotte/budget_spesa.js) e nei test. Un posto solo per le regole.
 *
 * UN BUDGET e' un importo AL MESE (come i budget dei Centri di costo, D-190) legato a una VOCE:
 *   · «prodotto»       — un articolo (la chiave e' il nome del prodotto in maiuscolo, come la nota di un articolo);
 *   · «gruppo», «sottocategoria», «categoria», «macro» — il percorso dell'albero di Articoli, con « › » fra i livelli («Carne › Bovino»).
 * Il budget di una voce vale per TUTTA la voce: la spesa che gli si confronta e' la somma di tutti i prodotti che ci stanno sotto.
 *
 * IL CONFRONTO. Il periodo scelto in alto dura `gg` giorni: il budget disponibile e' `mensile × gg / 30` (la stessa proporzione dei costi fissi, app.js `fissiIn`).
 * `quota` = spesa ÷ disponibile. Il colore dice a che punto si e':
 *   verde  — sotto il 75% (c'e' margine);  giallo — dal 75% fino al 100% (ci si avvicina);  rosso — oltre il 100% (sforato).
 * Soglie fisse e dichiarate qui: se Walter vuole altre, si cambiano in `SOGLIA_GIALLO` e basta.
 *
 * COSA NON FA. Non prevede la spesa fino a fine mese e non blocca niente (non e' un tetto che ferma un ordine, e' un segnale). Un periodo di meno di 2 giorni
 * non ha un confronto che abbia senso: lo dice, non lo inventa.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MEDUZA_BUDGET_SPESA = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const LIVELLI = ["prodotto", "gruppo", "sottocategoria", "categoria", "macro"];
  const NOME_LIVELLO = { prodotto: "Prodotto", gruppo: "Gruppo", sottocategoria: "Sottocategoria", categoria: "Categoria", macro: "Macro" };
  const SOGLIA_GIALLO = 0.75;
  const MAX_IMPORTO = 100000000;
  const SEP = " › ";
  const CTRL = /[\u0000-\u001f\u007f]/;

  const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
  const pulisci = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim();

  /** La chiave di una voce: il prodotto in maiuscolo, il percorso dell'albero cosi' com'e' (maiuscole comprese: sono i nomi di sistema). */
  function chiaveVoce(livello, voce) {
    const v = pulisci(voce);
    return livello === "prodotto" ? v.toUpperCase() : v;
  }
  /** Il percorso di un prodotto sull'albero, per ogni livello: { macro, categoria, sottocategoria, gruppo }. */
  function percorsi(x) {
    const m = pulisci(x && x.macro), c = pulisci(x && x.cat), s = x && x.sub && x.sub !== "—" ? pulisci(x.sub) : "", g = x && x.grp != null ? pulisci(x.grp) : "";
    const out = {};
    if (m) out.macro = m;
    if (c) out.categoria = c;
    if (c && s) out.sottocategoria = c + SEP + s;
    if (c && s && g) out.gruppo = c + SEP + s + SEP + g;
    return out;
  }

  /** Un budget ripulito, o { errore }. `importo` = euro AL MESE (maggiore di zero); `importo` null/vuoto = si toglie il budget (lo decide chi chiama). */
  function valida(x) {
    const e = m => ({ errore: m });
    if (!x || typeof x !== "object") return e("budget non valido");
    if (LIVELLI.indexOf(x.livello) < 0) return e("livello: " + LIVELLI.join(", "));
    const voce = chiaveVoce(x.livello, x.voce);
    if (!voce || voce.length > 400 || CTRL.test(voce)) return e("voce: da 1 a 400 caratteri, senza caratteri strani");
    if (x.livello !== "prodotto" && x.livello !== "macro" && x.livello !== "categoria" && voce.split(SEP).length < (x.livello === "sottocategoria" ? 2 : 3))
      return e("per questo livello la voce e' un percorso (" + (x.livello === "sottocategoria" ? "Categoria › Sottocategoria" : "Categoria › Sottocategoria › Gruppo") + ")");
    if (x.importo == null || x.importo === "") return { togli: true, livello: x.livello, voce };
    if (typeof x.importo !== "number" || !isFinite(x.importo) || x.importo <= 0 || x.importo > MAX_IMPORTO) return e("importo: un numero maggiore di zero, in euro al mese");
    return { budget: { livello: x.livello, voce, importo: r2(x.importo) } };
  }

  /** Il budget disponibile nel periodo scelto, proporzionato ai giorni: 10.000 €/mese su 15 giorni = 5.000 €. */
  const disponibile = (mensile, gg) => (gg > 0 && mensile > 0 ? r2(mensile * gg / 30) : null);

  /** Il confronto fra spesa e budget. `stato`: «verde» | «giallo» | «rosso» | null (nessun budget o periodo troppo corto). */
  function confronto(spesa, mensile, gg) {
    const sp = Number(spesa) || 0;
    if (!(mensile > 0)) return { stato: null, motivo: "nessun budget" };
    if (!(gg >= 2)) return { stato: null, motivo: "periodo troppo corto per un confronto", mensile };
    const disp = disponibile(mensile, gg), quota = disp > 0 ? sp / disp : 0;
    const stato = quota > 1 ? "rosso" : quota >= SOGLIA_GIALLO ? "giallo" : "verde";
    return { stato, mensile, disp, spesa: r2(sp), quota, resta: r2(disp - sp), pct: Math.round(quota * 1000) / 10 };
  }
  const NOME_STATO = { verde: "dentro il budget", giallo: "ci si avvicina", rosso: "budget superato" };

  return { LIVELLI, NOME_LIVELLO, SEP, SOGLIA_GIALLO, NOME_STATO, chiaveVoce, percorsi, valida, disponibile, confronto, r2 };
});
