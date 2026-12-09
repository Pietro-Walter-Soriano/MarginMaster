/* MEDUZA — Food cost (D-118): la distinta base di un piatto e il suo costo, dai prezzi che paghi.
 *
 * Walter, 12/10: «modulo del food-cost: una volta inserita la distinta con prodotti-quantita' puo'
 * definire il costo. La distinta si inserisce o manualmente, oppure si crea live: "pizza margherita",
 * inserisco il prodotto-fornitore, quantita' e poi il sistema calcola il food-cost. Comprensibile,
 * chiara, con meno entropia possibile e finalizzata al risultato.» E poi: «la struttura di ogni
 * prodotto nel file excel e' esattamente come in allegato»: INGREDIENTI · COSTO / KG O PEZZO ·
 * SCARTO % · GRAMMI PER PORZIONE · COSTO TOT. PER INGREDIENTE, in alto COSTO RICETTA, accanto
 * MOLTIPLICATORE · PREZZO VENDITA · PREZZO NETTO · FOOD COST %.
 *
 * GLI STESSI CONTI DEL FOGLIO, con gli stessi nomi (rifatti sulla Margherita del foglio):
 *   costo ingrediente = costo unitario × lordo (in kg, l o pezzi)               7,10 × 0,11 = 0,78
 *   lordo             = netto × (1 + scarto%)   (lo scarto e' sul netto, D-149)
 * L'UNITA' DELLA QUANTITA' SEGUE LA FATTURA (D-187): prodotto al kg → g o kg; al litro → ml, cl o l; a pezzi, cartoni,
 * confezioni (PZ, CT, CF…) → quel conteggio. Mai «100 g» d'olio.
 *   costo ricetta     = somma degli ingredienti                                 1,70
 *   prezzo netto      = prezzo vendita / (1 + IVA), IVA 10% di default          7 / 1,10 = 6,36
 *   moltiplicatore    = prezzo vendita / costo ricetta                          7 / 1,70 = 4,13
 *   food cost %       = costo ricetta / prezzo netto                            1,70 / 6,36 = 26,64%
 * Se la ricetta e' per piu' porzioni (o per 1 kg di impasto), il costo che conta e' quello di UNA
 * porzione (o di un kg): costo ricetta / resa. Una distinta si usa come ingrediente di un'altra
 * (l'impasto nella margherita) a quel costo.
 *
 * DUE STRADE, UNA DISTINTA. (1) «Importa dal foglio Excel»: il file (.xlsx o .ods) o le celle copiate;
 * ogni blocco con l'intestazione INGREDIENTI diventa una distinta, coi costi del foglio scritti «a
 * mano», e si controlla che il costo torni uguale a quello del foglio. (2) «Nuova distinta»: il nome,
 * poi ogni ingrediente cercato fra i prodotti comprati (prodotto + fornitore, col prezzo dell'ultima
 * fattura), la quantita', e il costo si muove mentre si scrive. Una riga «a mano» si collega a un
 * prodotto comprato con un clic, e da li' segue le fatture.
 *
 * IL PREZZO DI UN PRODOTTO COMPRATO NON SI SALVA: si legge a ogni apertura dall'ultima fattura di quel
 * fornitore per quella descrizione, su TUTTE le fatture (il periodo in alto qui non conta: il costo di
 * oggi e' l'ultimo prezzo pagato). Il food cost segue i rincari da solo, e accanto c'e' sempre la data
 * e la fattura da cui viene. Il prezzo si puo' correggere a mano riga per riga («modifica prezzo»): quello
 * scritto vince finche' non si torna all'ultima fattura (D-149).
 *
 * RINCARI E STORICO (D-149). Nell'elenco, «Rincari nel periodo»: per ogni distinta il costo col prezzo di
 * fattura in vigore al primo giorno del periodo in alto contro quello dell'ultimo giorno, in € e in %, con
 * il food cost % e gli ingredienti che hanno spinto. Nella distinta, «Andamento nel periodo»: il food cost
 * nel tempo e, sotto, gli incassi del locale (due grafici, mai due scale in uno). I prezzi scritti a mano
 * non hanno storia: restano fermi. Un prodotto non ancora comprato a quella data conta al suo primo prezzo. Il cibo e' gia' in KG col peso letto nella descrizione (D-114).
 *
 * SI SALVA DA SOLA, come la scheda di abbattimento (D-106): «✓ Salvata» o «✗» col motivo e «Riprova».
 * Finche' non e' salvata la distinta resta nel browser (bozza), anche ricaricando la pagina.
 */
(function () {
"use strict";
const M = window.MEDUZA, D = M.D;
const V = window.VIEWS = window.VIEWS || {};
/* Escape COMPLETO, apici compresi: nomi e numeri sono testo libero e finiscono negli attributi. */
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dIT = M.dIT, dtIT = M.dtIT || (s => String(s || ""));
const PUO = M.puo("foodcost");
const API = "/api/foodcost";
const K_BOZZA = "meduza.foodcost.bozza" + (window.MEDUZA_SESSIONE
  ? ":" + JSON.stringify([window.MEDUZA_SESSIONE.locale, window.MEDUZA_SESSIONE.utente]) : "");
/* NESSUNA SOGLIA SCRITTA QUI (D-120). Walter, 12/10: «non inventarti numeri di soglie: come soglia usa la
   media attuale». Il metro e' il food cost medio dei piatti che hanno il prezzo di vendita: sopra la media
   rosso, alla media o sotto verde, e il prezzo che servirebbe per tornarci. Con meno di due piatti col
   prezzo una media non c'e', e nessun colore giudica niente. */
const MAX_RIGHE = 80;
const MAX_GRUPPO = 120;      // il nome del gruppo: il titolo del file Excel intero (D-123)
const K_ORD = "meduza.foodcost.ordine";
const K_LISTA = "meduza.foodcost.lista";
/* Le colonne dell'elenco, ordinabili tutte (D-120): chiave, titolo, valore. */
const COLONNE = [["nome", "Categoria", x => x.d.nome], ["costo", "Costo ricetta", x => x.c.costoCalcolato],
  ["prezzo", "Prezzo vendita", x => x.c.prezzo], ["molt", "Moltiplicatore", x => x.c.molt], ["fc", "Food cost %", x => x.c.fc]];
const IVE = [10, 22, 5, 4, 0];
/* Un prezzo pagato piu' di sei mesi fa si segnala: il costo puo' non essere quello di oggi. */
const GG_VECCHIO = 180;

/* Minuscolo e senza accenti: «qualita» trova «qualità», «mozzarella» trova «MOZZARELLA». */
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const el = id => document.getElementById(id);

/* ------------------------------------------------------------------ numeri */
/* Un numero scritto da una persona o letto da un foglio: «7,10», «7.10», «8.00 €», «1.234,50»,
   «26.64%». null se non e' un numero. */
function numIt(v) {
  if (typeof v === "number") return isFinite(v) ? v : null;
  let s = String(v == null ? "" : v).replace(/[€\s ]/g, "").replace(/%$/, "");
  if (!s) return null;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(s)) s = s.replace(/,/g, "");
  else s = s.replace(",", ".");
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return isFinite(n) ? n : null;
}
/* Il numero rimesso in un campo: virgola, al piu' tre decimali, niente separatore delle migliaia. */
const inCampo = n => (n == null || !isFinite(n) ? "" : String(M.r2(n)).replace(".", ","));
const eur2 = v => (v == null ? "—" : M.eur(v, v > 0 && v < 0.01 ? 3 : 2));
/* grammi a schermo: interi se lo sono, se no un decimale («111,1 g») */
const umTxt = um => ({ KG: "kg", LT: "lt", PORZ: "porzione" }[canUm(um)] || String(um || "").replace(/[.\s]+$/, "").toLowerCase());
const eurU = (p, um) => (p == null ? "—" : M.eur(p, 2) + "/" + esc(umTxt(um)));

/* ------------------------------------------------------------------ unita' (D-119, D-187) */
/* L'UNITA' DELLA QUANTITA' SEGUE QUELLA DELLA FATTURA (D-187, Walter 26/10: «usare litri o kg in base a come e' presente in
   fattura, automatizzando il processo, senza rischiare OLIO 100 g»; «stesso discorso per quello che viene comprato a PZ, CF»).
   Prima (D-119) la quantita' era sempre in grammi: l'olio a litri si contava «1 l come 1 kg» e i prodotti a pezzi non si
   potevano usare. Ora ogni riga ha la sua famiglia, scelta dal prezzo (`um`):
    · KG → la quantita' si scrive in g (di base) o kg;
    · LT → in ml (di base), cl o l;
    · tutto il resto (PZ, CT, CF, NR…, e le porzioni di un'altra distinta) → in quel conteggio: pz, ct, cf…
   La base la sceglie il programma da solo scegliendo il prodotto; il menu accanto alla quantita' cambia solo il modo di
   scriverla. Una quantita' in un'unita' che col prezzo non c'entra (g su un prezzo a pezzi) non conta e lo dice, mai in silenzio.
   Le distinte salvate prima (tutto in grammi) valgono uguali: 1 ml = 1 g, come sempre, e si riaprono in ml se il prezzo e' al litro. */
const G_DI = { g: 1, kg: 1000, ml: 1, cl: 10, l: 1000 };          // grammi in un'unita' (1 ml = 1 g)
const aGrammi = (q, u) => (q == null ? null : !u ? q : G_DI[u] != null ? q * G_DI[u] : null);
/* L'unita' del prezzo come la scrive la fattura («LT.», «Litri», «KGM», «CARTONI») ricondotta a quella che il programma capisce:
   KG per i pesi, LT per i volumi (D-188: prima «LT.» non era riconosciuta come litri e la quantita' restava una scritta fissa). */
const _KG = /^(KG|KGM|KGS|KGR|KILO|KILI|CHILO|CHILI|KILOGRAMMI|KILOGRAMMO|CHILOGRAMMI)$/, _LT = /^(LT|L|LTR|LITRI|LITRO)$/;
const canUm = um => { const u = String(um == null ? "" : um).toUpperCase().replace(/[^A-Z0-9]/g, ""); return _KG.test(u) ? "KG" : _LT.test(u) ? "LT" : String(um == null ? "" : um); };
const A_PESO = um => { const c = canUm(um); return c === "KG" || c === "LT"; };      // prezzi al peso o al volume
const famUm = um => (A_PESO(um) ? canUm(um) : "N");                                  // KG | LT | N (a conteggio)
const contaTxt = um => (um === "PORZ" ? "porz" : String(um == null ? "" : um).replace(/[.\s]+$/, "").toLowerCase());   // pz, ct, cartoni…
/* L'unita' proposta da sola, la piu' logica per il prodotto (D-188): g per il cibo al kg, lt per l'olio e i liquidi, il conteggio
   della fattura per pezzi, cartoni, confezioni. */
const uDefault = um => (canUm(um) === "KG" ? "kg" : canUm(um) === "LT" ? "l" : contaTxt(um));
/* …ma il menu le offre SEMPRE tutte (D-188, Walter 26/10: «possibilita' di cambiare e selezionare sempre l'unita' che voglio»), e dal
   D-189 anche TUTTE quelle che compaiono davvero nelle fatture (kg, g, lt, ml, PZ, CF, CT, NR, BT…): prima quella logica per il
   prodotto, poi g/kg/ml/cl/lt, poi le altre delle fatture dalla piu' usata. Contare un peso in volume (o il contrario) vale
   1 ml = 1 g, e la riga lo dice; un conteggio in peso (e un conteggio in un altro conteggio) non si converte senza sapere quanto
   pesa o quanti ne contiene, e la riga lo dice con un tasto che apre l'articolo. */
const UNITA_PESO = ["g", "kg", "ml", "cl", "l"];
const _PESOVOL = /^(g|gr|grm|grammi|grammo|hg|etto|etti|ml|cl|dl|hl|l|lt|ltr|litri|litro|kg|kgm|kgs|kgr|kilo|kili|chilo|chili|kilogrammi|kilogrammo|chilogrammi|k)$/;
/* le unita' usate dalle righe delle fatture oltre a peso e volume, dalla piu' frequente: [{ u: «pz», um: «PZ» }] (si ricorda in `indice()`) */
function unitaFatture() {
  const m = indice().unita;
  return [...m.values()].sort((x, y) => y.n - x.n || x.u.localeCompare(y.u, "it"));
}
/* Il menu dell'unita' offre solo kg, lt e pz (richiesta del cliente, 28/10); a un prodotto contato in cartoni o confezioni resta la sua
   unita' di fattura, la sola con cui il costo si calcola. */
const unitaQ = um => {
  const out = [uDefault(um)];
  for (const u of ["kg", "l", "pz"]) if (out.indexOf(u) < 0) out.push(u);
  return out;
};
const uTxt = u => (u === "l" ? "lt" : u === "porz" ? "porz." : u);
const famU = u => (u === "g" || u === "kg" ? "KG" : u === "ml" || u === "cl" || u === "l" ? "LT" : "N");
const paxRiga = rg => rg.u === "pax";
const puoUsarePax = (rg, prodotto) => rg.t === "dis" || (rg.t === "acq" && M.famMacro(prodotto?.macro) === "BEVERAGE");
const paxValido = n => Number.isInteger(n) && n >= 1 && n <= 5000;
/* quanti grammi (peso/volume) o 1 (conteggio) vale un'unita' di quantita' per questo prezzo; null = non si converte */
const fattoreQ = (u, um) => (A_PESO(um) ? (G_DI[u] != null ? G_DI[u] : null) : (u === contaTxt(um) ? 1 : null));
/* una quantita' a schermo: «110 g», «0,5 kg», «2 pz» */
/* La resa tecnica si usa anche quando la distinta è un ingrediente. La condivisione è distinta. */
const RESE = [["PORZ", "porzione", "porzioni"], ["KG", "kg", "kg"], ["LT", "litro", "litri"], ["PZ", "pezzo", "pezzi"]];
const UNITA_RICETTA = [["PORZ", "PAX"], ["G", "Grammi (g)"], ["KG", "Chilogrammi (kg)"], ["LT", "Litri (l)"], ["PZ", "Pezzi (pz)"]];
// I grammi sono un'unità d'immissione. Il server e le sotto-distinte continuano a usare i kg.
const inUnitaBase = (v, um) => { const n = numIt(v); return n == null || um !== "G" ? n : n / 1000; };
const resaValore = d => inUnitaBase(d.resa, d.resa_um);
const resaDi = d => { const n = resaValore(d); return n > 0 ? n : 1; };
const quantitaNelCampo = n => n == null ? "" : Number(n).toLocaleString("it-IT", { useGrouping: false, maximumFractionDigits: 20 });
const resaTxt = (n, um) => {
  if (um === "KG" && n > 0 && n < 1) return M.nfmt(n * 1000, 0, 0) + " g";
  const r = RESE.find(x => x[0] === um) || RESE[0];
  return quantitaNelCampo(n) + " " + (n === 1 ? r[1] : r[2]);
};
function erroreQuantita(n, um, campo) {
  if (n == null || n < 0.001 || n > 1e6) return "Indica " + campo + " valida";
  if (um === "PZ" && !Number.isInteger(n)) return "Inserisci un numero intero di pezzi";
  if (Math.abs(n - Math.round(n * 1000) / 1000) > 1e-10)
    return um === "G" ? "Inserisci grammi interi" : "Usa al massimo tre decimali";
  return "";
}
function erroreResaTecnica(d) {
  if (!UNITA_RICETTA.some(([um]) => um === d.resa_um)) return "Scegli l’unità della ricetta";
  return erroreQuantita(resaValore(d), d.resa_um, "una resa");
}
function erroreResa(d) {
  return erroreResaTecnica(d) || (d.resa_um === "PORZ" ? "" :
    erroreQuantita(inUnitaBase(d.quantita_calcolo, d.resa_um), d.resa_um, "una quantità da calcolare"));
}

/* ------------------------------------------------------------------ prodotti comprati */
/* Ogni prodotto di ogni fornitore (descrizione come in fattura + fornitore), con il prezzo
   dell'ultima fattura per unita'. Le merci che si mettono in un piatto: cibo, bevande, materiali
   (il cartone della pizza da asporto) e cio' che non e' ancora classificato. Si rifa' entrando nella
   sezione: un'unita' o un peso scelti a mano in Articoli (D-093, D-114) cambiano le righe. */
const MACRO_OK = { has: m => ["FOOD", "BEVERAGE"].indexOf(M.famMacro(m)) >= 0 };
/* senza la mappa delle macro nel payload (la demo sintetica) ogni categoria cadrebbe in «forniture
   generali»: li' non si filtra */
const HA_MACRO = !!(D.merceologia && D.merceologia.macro && D.merceologia.macro.mappa
  && Object.keys(D.merceologia.macro.mappa).length);
const ORD_MACRO = m => { const f = M.famMacro(m); return f === "FOOD" ? 0 : f === "BEVERAGE" ? 1 : f === "ATTREZZATURE E MATERIALI" ? 2 : 3; };
/* la chiave normalizzata costa sei espressioni regolari: una volta per descrizione + fornitore */
const _chiavi = new Map();
function chiaveProd(forn, desc) {
  const kc = desc + " " + forn;
  let k = _chiavi.get(kc);
  if (k === undefined) _chiavi.set(kc, k = M.urChiave(desc, forn));
  return k;
}
let IDX = null;
function indice() {
  if (IDX) return IDX;
  const per = new Map(), unita = new Map();
  for (const r of M.righeIn({ from: "0000-01-01", to: "9999-12-31" })) {
    /* TUTTE le unita' delle fatture, qualunque sia il prodotto (D-189): peso e volume sono gia' nel menu, restano le altre (pz, cf, ct…) */
    const um0 = M.umNorm(r.umConv !== undefined ? r.umConv : r.unita);
    if (um0 !== M.UM_ND && um0) {
      const u0 = contaTxt(um0), c0 = canUm(um0);
      if (c0 !== "KG" && c0 !== "LT" && !_PESOVOL.test(u0) && u0) {
        const e = unita.get(u0);
        if (e) e.n++; else unita.set(u0, { u: u0, um: um0, n: 1 });
      }
    }
    const desc = r.descrizione || r.prodotto;
    if (!desc || !r.fornitore) continue;
    const macro = M.macroDiCat(r.categoria);
    if (HA_MACRO && !MACRO_OK.has(macro)) continue;
    const k = chiaveProd(r.fornitore, desc);
    let s = per.get(k);
    if (!s) per.set(k, s = { k, desc, forn: r.fornitore, macro, cat: r.categoria, sub: r.sottocategoria, grp: r.gruppo,
      prodotto: r.prodotto || desc, px: {}, ultD: "", umUlt: null, tot: 0 });
    s.tot += r.totale || 0;
    /* resi, omaggi e righe senza quantita' non sono un prezzo pagato (D-065) */
    if (M.prezzoRiga(r) == null) continue;
    const um = M.umNorm(r.unita);
    if (um === M.UM_ND) continue;
    const b = s.px[um] || (s.px[um] = { um, d: "", righe: [], st: [] });
    /* le righe arrivano in ordine di data: l'ultimo giorno si azzera solo in avanti. `st` tiene il prezzo
       di ogni giorno di acquisto (D-149): serve a sapere quanto costava a una certa data. */
    if (r.data !== b.d) { if (b.righe.length) b.st.push([b.d, prezzoGiorno(b.righe)]); b.d = r.data; b.righe = []; }
    b.righe.push(r);
    if (r.data >= s.ultD) {
      s.ultD = r.data; s.umUlt = um; s.desc = desc;
      s.macro = macro; s.cat = r.categoria; s.sub = r.sottocategoria; s.grp = r.gruppo; s.prodotto = r.prodotto || desc;
    }
  }
  const voci = [];
  for (const s of per.values()) if (s.umUlt) {
    for (const b of Object.values(s.px)) if (b.righe.length) b.st.push([b.d, prezzoGiorno(b.righe)]);
    /* RICERCA LETTERALE (D-149): si cerca nel nome del prodotto e nel fornitore, non nelle categorie, e una
       parola cercata deve cominciare una parola del testo: «olio» non trova «polio», «latte» non trova
       «cioccolatte». Il testo e' in parole separate da uno spazio, cosi' lo spazio davanti fa da inizio. */
    s._q = " " + piega([s.desc, s.prodotto, s.forn].filter(Boolean).join(" ")).replace(/[^a-z0-9]+/g, " ") + " ";
    s._d = piega(s.desc);
    voci.push(s);
  }
  IDX = { per, voci, unita };
  return IDX;
}
const prezzoGiorno = righe => { const r = M.rigaMediana(righe); return r.totale / r.qty; };
/* L'ultimo prezzo pagato in quell'unita': la riga che copre meta' della merce dell'ultimo giorno, cioe'
   un prezzo scritto davvero in fattura (come «ultimo» in Articoli). */
function prezzoDi(s, um) {
  const b = s && s.px[um];
  if (!b || !b.righe.length) return null;
  const r = M.rigaMediana(b.righe);
  return { p: r.totale / r.qty, d: b.d, r };
}
/* Il prezzo che c'era a quella data: l'ultimo del giorno di acquisto fino a `al`; se il prodotto non era
   ancora stato comprato, il suo primo prezzo (cosi' la composizione resta la stessa in tutto il periodo). */
function prezzoAl(s, um, al) {
  const st = s && s.px[um] && s.px[um].st;
  if (!st || !st.length) return null;
  let v = st[0];
  for (const x of st) { if (x[0] > al) break; v = x; }
  return { p: v[1], d: v[0] };
}
/* I riferimenti da proporre come ingrediente sono quelli ARRIVATI negli ultimi 30 giorni (D-149), contati
   dall'ultimo giorno dei dati. Cio' che e' gia' in una distinta continua a funzionare. */
const GG_RECENTE = 30;
function sogliaRecente() {
  const e = D.meta && D.meta.periodo && D.meta.periodo.a;
  if (!e) return "";
  const d = M.dparse(e); d.setDate(d.getDate() - GG_RECENTE);
  return M.isoD(d);
}
/* I prodotti che contengono tutte le parole: prima il cibo e le bevande, poi chi comincia con la prima
   parola, poi i piu' recenti, poi i piu' comprati. Senza `tutti` solo quelli comprati di recente. */
function cercaProdotti(testo, lim, tutti) {
  const parole = piega(testo).split(/\s+/).map(p => p.replace(/[^a-z0-9]+/g, " ").trim()).filter(Boolean);
  if (!parole.length) return [];
  const soglia = tutti ? "" : sogliaRecente();
  const tt = indice().voci.filter(s => s.ultD >= soglia && parole.every(p => s._q.indexOf(" " + p) >= 0));
  const p0 = parole[0];
  tt.sort((a, b) => ORD_MACRO(a.macro) - ORD_MACRO(b.macro) || A_PESO(b.umUlt) - A_PESO(a.umUlt)
    || (b._d.indexOf(p0) === 0) - (a._d.indexOf(p0) === 0)
    || (a.ultD < b.ultD ? 1 : a.ultD > b.ultD ? -1 : 0) || b.tot - a.tot);
  return lim ? tt.slice(0, lim) : tt;
}
const vecchio = d => !!d && D.meta && D.meta.periodo && D.meta.periodo.a
  && (M.dparse(D.meta.periodo.a) - M.dparse(d)) / 864e5 > GG_VECCHIO;

/* ------------------------------------------------------------------ stato */
const S = {
  srv: { lista: null, pronto: true, errore: null, caricando: false, quando: 0,
    bench: null, benchPronto: true, archivioPronto: false,   // il benchmark scelto a mano (D-123) e se la sua tabella c'e'
    benchG: {}, vuoti: [], gruppiPronto: true },             // i benchmark dei singoli gruppi, i gruppi senza distinte e se la loro tabella c'e' (12/11)
  bed: null,                 // il benchmark in modifica: { testo, errore, corso }
  vista: "elenco",
  ed: null,                  // la distinta aperta: copia di lavoro, campi numerici come li scrive la persona
  ultimaDistinta: null,
  ingredienteAttivo: null,
  stato: { fase: "pulita" }, // pulita | sporca | salvo | ok | ko | nome | schema
  base: null, baseServer: null, nomeSbloccato: false, coda: Promise.resolve(),
  rincariTutti: false,       // l'elenco dei rincari: le prime 8 o tutte
  rincariApri: false,        // i rincari si vedono solo a richiesta (Walter, 09/11): all'apertura della sezione sono nascosti
  sposta: null,              // la distinta che si sta spostando in un altro gruppo: { id, g, nuovo, errore, corso }
  q: "",                     // ricerca nell'elenco
  solo: null,                // "completare": l'elenco mostra solo le distinte da completare (D-185)
  cerca: { q: "", aperto: false, ev: 0, per: null },   // ricerca dell'ingrediente; per = riga da sostituire
  imp: null,                 // importazione dal foglio
  msg: null,                 // { ok, testo } esito dell'ultima azione sull'elenco
  rin: null,                 // il gruppo in cambio di nome/emoji: { da, nome, emoji, errore, corso }
  /* dove si cerca (D-121): "*" in tutti i gruppi, o la chiave di un gruppo solo */
  dove: "*",
  chiusiQ: new Set(),        // i gruppi chiusi durante una ricerca: valgono finche' la ricerca non cambia
  /* I GRUPPI APERTI (Walter, 12/11: «se espando una categoria l'altra si chiude; di default devono partire tutte chiuse»). Si ricordano QUELLI APERTI,
     non quelli chiusi: all'apertura della sezione e' tutto chiuso, e aprirne uno non tocca gli altri. Vale per questa visita, non si ricorda fra una
     visita e l'altra. */
  aperti: new Set(),
  /* i gruppi spuntati per la media aggregata (12/11): per chiave. Li ricorda il browser. */
  lista: (() => {
    try { const a = JSON.parse(localStorage.getItem(K_LISTA) || "[]"); return new Set(Array.isArray(a) ? a.filter(x => typeof x === "string") : []); }
    catch (e) { return new Set(); }
  })(),
  nuovoGr: null,             // il gruppo che si sta creando: { nome, errore, corso }
  bg: null,                  // il benchmark di un gruppo in modifica dalla tabella: { k, testo, errore, corso }
  infoFc: false,             // la «i» del riquadro del food cost: distanza dal benchmark e media del periodo (16/11)
  graficoApri: false,        // il grafico dell’andamento si vede solo a richiesta (12/11)
  /* l'ordine dell'elenco, dentro ogni gruppo: colonna e verso. Lo ricorda il browser. */
  ord: (() => {
    try {
      const o = JSON.parse(localStorage.getItem(K_ORD) || "null");
      if (o && COLONNE.some(c => c[0] === o.k) && (o.dir === 1 || o.dir === -1)) return o;
    } catch (e) {}
    return { k: "fc", dir: -1 };
  })(),
};
const vuota = () => ({ id: null, versione: null, nome: "", sezione: "", prezzo: "", iva: 10, resa: "1", resa_um: "PORZ", quantita_calcolo: "", persone_per_porzione: "1", righe: [] });
const nomeModificabile = ed => !ed.id || S.nomeSbloccato;
/* Dal server alla copia di lavoro: i numeri diventano testo nel formato dei campi. */
function inEditor(d) {
  const resa = d.resa == null ? 1 : d.resa;
  const quantita = d.quantita_calcolo ?? 1;
  const inGrammi = d.resa_um === "KG" && (quantita < 1 || (d.quantita_calcolo == null && resa < 1));
  const mostra = n => quantitaNelCampo(inGrammi ? Math.round(n * 1000) : n);
  return { id: d.id || null, versione: d.versione || null, nome: d.nome || "", sezione: d.sezione || "",
    prezzo: inCampo(d.prezzo), iva: d.iva == null ? 10 : Number(d.iva), resa: mostra(resa), quantita_calcolo: mostra(quantita),
    resa_um: inGrammi ? "G" : d.resa_um || "PORZ", persone_per_porzione: String(personeDi(d)), creato: d.creato || null, modificato: d.modificato || null, modificato_da: d.modificato_da || null,
    archiviata: d.archiviata || null, archiviata_da: d.archiviata_da || null,
    righe: (d.righe || []).map(r => {
      /* l'unita' della quantita' e' della famiglia del prezzo (D-187): g/kg al kg, ml/cl/l al litro, il conteggio altrimenti.
         Una quantita' scritta in un'altra unita' di peso o volume (D-118/D-119: tutto in grammi) si porta a quella di base,
         stesso numero di sempre (1 ml = 1 g); un conteggio senza il suo prezzo al pezzo resta com'e' e la riga lo segnala */
      let um = r.um;
      if (r.t === "dis") { const dd = lista().find(x => x.id === r.id); um = dd ? umResa(dd) : "KG"; }
      let q = r.q, u = r.u;
      /* le distinte di D-119 avevano TUTTO in grammi (1 ml = 1 g): un liquido salvato «5 g» si riapre «5 ml», stesso numero e stesso
         costo, cosi' non si legge mai «OLIO 5 g»; un solido salvato in ml, in g. Le unita' del peso giusto non si toccano. */
      if (A_PESO(um) && u && G_DI[u] != null && famU(u) !== famUm(um)) { const g = aGrammi(q, u); if (g != null) { q = g; u = canUm(um) === "LT" ? "ml" : "g"; } }
      // Non arrotondare 0,125 kg a 0,13: cambierebbero il costo e il fabbisogno alla riapertura.
      return Object.assign({}, r, { q: quantitaNelCampo(q), u: u || uDefault(um),
        scarto: (() => { const v = r.t === "acq" && r.forn && r.desc ? M.scartoProdotto(r.desc, r.forn) : null; return v != null ? inCampo(v) : r.scarto ? inCampo(r.scarto) : ""; })(), p: r.t === "man" || (r.t === "acq" && r.p != null) ? inCampo(r.p) : undefined });
    }) };
}
/* Dalla copia di lavoro al corpo per /api/foodcost: chiavi a lista chiusa, numeri veri. */
/* D-231: tab, a capo e simili nei testi presi dalla fattura non devono bloccare il salvataggio (il server li rifiuterebbe): uno spazio. */
const senzaCtrl = s => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
function perServer(ed) {
  const n = v => { const x = numIt(v); return x == null ? null : x; };
  return { azione: "salva", id: ed.id, versione: ed.versione, nome: ed.nome.trim(), sezione: gruppoCanonico(ed.sezione, ed.id),
    prezzo: n(ed.prezzo), iva: Number(ed.iva), resa: resaValore(ed), resa_um: umResa(ed),
    quantita_calcolo: ed.resa_um === "PORZ" ? null : inUnitaBase(ed.quantita_calcolo, ed.resa_um),
    persone_per_porzione: ed.resa_um === "PORZ" && String(ed.persone_per_porzione ?? "").trim() !== "" ? n(ed.persone_per_porzione) ?? 0 : 1,
    righe: ed.righe.map(r => {
      const o = { t: r.t };
      if (r.nome && String(r.nome).trim()) o.nome = String(r.nome).trim();
      if (r.t === "acq") { o.forn = senzaCtrl(r.forn); o.desc = senzaCtrl(r.desc); o.um = senzaCtrl(r.um); if (n(r.p) != null) o.p = n(r.p); }
      else if (r.t === "sot") { o.forn = senzaCtrl(r.forn); o.desc = senzaCtrl(r.desc); o.taglio = senzaCtrl(r.taglio); o.um = "KG"; }
      else if (r.t === "man") { o.um = r.um; if (n(r.p) != null) o.p = n(r.p); }
      else o.id = r.id;
      if (n(r.q) != null) o.q = n(r.q);
      if (r.u) o.u = r.u;
      if (n(r.scarto)) o.scarto = n(r.scarto);
      return o;
    }) };
}
const CAMPI_BLOCCO = {
  testata: ["nome", "sezione", "resa", "resa_um", "quantita_calcolo", "persone_per_porzione"],
  prezzi: ["prezzo", "iva"],
  ingredienti: ["righe"],
};
const copia = v => JSON.parse(JSON.stringify(v));
const campiBlocco = (ed, blocco) => Object.fromEntries(CAMPI_BLOCCO[blocco].map(k => [k, ed[k]]));
const baseEditor = () => S.base || vuota();
const bloccoSporco = (blocco, ed = S.ed) => !!ed && JSON.stringify(campiBlocco(ed, blocco)) !== JSON.stringify(campiBlocco(baseEditor(), blocco));
const bozzaSporca = () => Object.keys(CAMPI_BLOCCO).some(k => bloccoSporco(k));
function mettiInEditor(d) {
  S.baseServer = d ? copia(d) : null;
  S.base = d ? inEditor(d) : null;
  S.ed = d ? copia(S.base) : vuota();
  S.nomeSbloccato = false;
}

function leggiBozza() {
  try {
    const b = JSON.parse(localStorage.getItem(K_BOZZA) || "null");
    if (b && b.ed && typeof b.ed.nome === "string" && Array.isArray(b.ed.righe)) {
      const ed = b.ed;
      if (!ed.id && !ed.resa_um) { ed.resa_um = "PORZ"; ed.resa = "1"; }
      if (ed.quantita_calcolo == null && ed.resa_um && ed.resa_um !== "PORZ") ed.quantita_calcolo = ed.resa_um === "G" ? "1000" : "1";
      return ed;
    }
  } catch (e) {}
  return null;
}
/* Memoria del browser: in navigazione privata lancia, e una bozza che non si ricorda non deve fermare
   la sezione. */
function salvaBozza(ed) { ed = ed || S.ed; try { if (ed) localStorage.setItem(K_BOZZA, JSON.stringify({ ed })); } catch (e) {} }
function togliBozza() { try { localStorage.removeItem(K_BOZZA); } catch (e) {} }
(function () {
  const b = leggiBozza();
  if (b && PUO) { S.ed = Object.assign(vuota(), b); S.vista = "distinta"; S.stato = { fase: "sporca" }; }
})();

/* ------------------------------------------------------------------ server */
function api(metodo, query, corpo) {
  const opt = { method: metodo, credentials: "same-origin", headers: { "Accept": "application/json" } };
  if (corpo) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(corpo); }
  return fetch(API + (query || ""), opt).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => {
      if (!r.ok) { const e = new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status); e.status = r.status; throw e; }
      return j;
    });
  });
}
/* Le distinte si rileggono entrando nella sezione (al massimo ogni 30 s): cio' che ha salvato un altro
   dispositivo arriva senza un «Aggiorna». */
function carica(forza) {
  const R = S.srv;
  if (R.caricando || (!forza && R.lista && Date.now() - R.quando < 30000)) return;
  /* D-230: se il server risponde le stesse cose di prima non si ridisegna (la distinta che si sta scrivendo non perde ricerca e cursore) */
  const eraErrore = !!R.errore;
  let uguale = false;
  R.caricando = true; R.errore = null;
  api("GET").then(j => {
    const firmaJ = JSON.stringify(j);
    if (R.lista && firmaJ === R.firma) { uguale = true; R.quando = Date.now(); return; }
    R.firma = firmaJ;
    // Una lettura partita prima di Salva non può riportare indietro la versione.
    R.lista = (Array.isArray(j.distinte) ? j.distinte : []).map(d => S.base?.id === d.id && S.base.versione > d.versione
      ? (R.lista || []).find(x => x.id === d.id && x.versione === S.base.versione) || d : d);
    R.pronto = j.pronto !== false;
    R.bench = j.benchmark && j.benchmark.fc > 0 ? j.benchmark : null;
    R.benchPronto = j.benchmark_pronto !== false;
    R.archivioPronto = j.archivio_pronto === true;
    R.benchG = j.benchmark_gruppi && typeof j.benchmark_gruppi === "object" ? j.benchmark_gruppi : {};
    R.vuoti = Array.isArray(j.gruppi_vuoti) ? j.gruppi_vuoti : [];
    R.gruppiPronto = j.gruppi_pronto !== false;
    R.quando = Date.now();
    /* la distinta aperta e non toccata, salvata nel frattempo altrove: si prende quella */
    const ed = S.ed;
    if (ed && ed.id) {
      const d = R.lista.find(x => x.id === ed.id);
      if (d && !S.base) { S.base = inEditor(d); S.baseServer = copia(d); } // la bozza mantiene la sua versione per il controllo conflitti
      else if (d && d.versione > ed.versione && sincInModifica() === false) mettiInEditor(d);
    }
  }).catch(e => { R.errore = e.message || String(e); })
    .then(() => {
      R.caricando = false;
      if (!(uguale && !eraErrore && !R.errore)) {
        if (S.ed && el("fc-k-costo") && sincInModifica()) { dipingiCalcoli(); dipingiStato(); }
        else dipingi();
      }
    });
}
const lista = () => S.srv.lista || [];
/* L'ARCHIVIO (D-125). Walter, 13/10: «permettere di disattivare (NON eliminare) il preparato, che finira' in
   archivio». Una distinta in archivio resta com'era (si apre, si modifica, si riattiva, e se e' ingrediente
   di un'altra continua a darle il suo costo), ma non sta nell'elenco, nei riquadri, nel food cost medio, nel
   confronto col benchmark, nei suggerimenti e nella ricerca degli ingredienti. */
const attive = () => lista().filter(d => !d.archiviata);
const inArchivio = () => lista().filter(d => d.archiviata);
/* I riferimenti tra distinte e gli acquisti leggono solo ricette confermate. */
function distintaDi(id) {
  return lista().find(d => d.id === id) || null;
}
function aggiornaLista(d) {
  const R = S.srv;
  if (!R.lista) R.lista = [];
  const i = R.lista.findIndex(x => x.id === d.id);
  if (i >= 0) R.lista[i] = d; else R.lista.push(d);
  R.lista.sort((a, b) => a.nome.localeCompare(b.nome, "it"));
}

/* ------------------------------------------------------------------ calcolo */
const umResa = d => (d.resa_um === "G" ? "KG" : d.resa_um || "PORZ");
function personeDi(d) {
  const n = numIt(d.persone_per_porzione);
  return umResa(d) === "PORZ" && Number.isInteger(n) && n >= 1 && n <= 5000 ? n : 1;
}
/* LO SCARTO DEL PRODOTTO E' UNO SOLO (Walter, 12/11: «% scarto automatico su tutte le distinte per il prodotto, che avra' sempre la stessa % su ogni distinta»).
   Un prodotto comprato (descrizione + fornitore) ha la sua percentuale, ricordata sul server; ogni distinta che lo usa la applica, anche quella dove
   era stata scritta diversa: cambiarla in una distinta la cambia in tutte. Fa eccezione la riga della distinta APERTA mentre la si scrive: vale quello
   che c'e' nel campo (vale per tutte solo dopo Salva ingredienti). Senza uno scarto ricordato vale quello della riga. */
const inEditorRiga = rg => !!(S.ed && S.ed.righe && S.ed.righe.indexOf(rg) >= 0);
function scartoEff(rg) {
  if (rg && rg.t === "acq" && rg.forn && rg.desc && !inEditorRiga(rg) && !S.base?.righe.includes(rg)) {
    const v = M.scartoProdotto(rg.desc, rg.forn);
    if (v != null) return v;
  }
  return numIt(rg && rg.scarto) || 0;
}
/* Il costo di una riga: prezzo per unita', costo, e il perche' se non si calcola. */
function costoRiga(rg, visti, al, ricette) {
  const o = { p: null, um: rg.um, costo: null, problema: null, avviso: null };
  if (ricette) {
    if (rg.t === "dis") { o.dist = ricette.get(rg.id); if (o.dist) o.um = umResa(o.dist); }
    if (rg.t === "sot") o.um = "KG";
  } else if (rg.t === "acq") {
    const s = indice().per.get(chiaveProd(rg.forn, rg.desc));
    /* il prezzo scritto a mano (D-149) vince sull'ultima fattura, e vale a qualunque data */
    const pm = numIt(rg.p);
    if (!s && pm == null) o.problema = "non si trova più nelle fatture";
    else {
      if (s) o.s = s;
      const px = s ? (al ? prezzoAl(s, rg.um, al) : prezzoDi(s, rg.um)) : null;
      if (px) { o.pAuto = px.p; o.d = px.d; o.r = px.r; }
      if (pm != null) { o.p = pm; o.manuale = true; }
      else if (!px) o.problema = "ora si compra a " + umTxt(s.umUlt) + ": scegli di nuovo il prodotto";
      else { o.p = px.p; if (!al && vecchio(px.d)) o.avviso = "prezzo di più di 6 mesi fa"; }
    }
  } else if (rg.t === "sot") {
    /* D-232: il costo al kg del taglio = costo al kg dell'intero (ultima fattura) × valore / somma(resa/100 × valore), le rese scelte nella scheda
       dell'articolo del prodotto. Se la divisione e' cambiata o tolta lo dice invece di inventare un costo. */
    o.um = "KG";
    const s = indice().per.get(chiaveProd(rg.forn, rg.desc));
    const tagli = M.sottoprodotti(rg.desc, rg.forn), mio = tagli.find(t => piega(t.nome) === piega(rg.taglio));
    const px = s ? (al ? prezzoAl(s, "KG", al) : prezzoDi(s, "KG")) : null;
    if (s) o.s = s;
    if (!s) o.problema = "il prodotto non si trova più nelle fatture";
    else if (!mio) o.problema = "«" + rg.taglio + "» non è più fra i sottoprodotti di " + rg.desc + ": si decide nella scheda dell’articolo";
    else if (!px) o.problema = "il prodotto intero non si compra più al kg: scegli di nuovo il prodotto";
    else {
      const k = M.costoSottoprodotti(tagli, px.p).find(t => piega(t.nome) === piega(rg.taglio));
      if (k) { o.p = k.costoKg; o.d = px.d; o.r = px.r; o.taglioDi = { resa: mio.resa, valore: mio.valore, intero: px.p }; if (!al && vecchio(px.d)) o.avviso = "prezzo dell’intero di più di 6 mesi fa"; }
      else o.problema = "il costo del sottoprodotto non si calcola";
    }
  } else if (rg.t === "man") {
    o.p = numIt(rg.p);
    if (o.p == null) o.problema = "manca il costo";
  } else if (rg.t === "dis") {
    const d = distintaDi(rg.id);
    if (!d) o.problema = "la distinta non c'è più";
    else if (visti.has(d.id)) o.problema = "giro: la distinta contiene sé stessa";
    else {
      const c = calcola(d, visti, al);
      o.dist = d; o.um = umResa(d); o.p = c.unita;
      if (c.unita == null) o.problema = "la distinta non ha ancora un costo";
      else if (c.incompleta) o.avviso = "la distinta «" + d.nome + "» è incompleta";
      else if (d.archiviata) o.avviso = "la distinta «" + d.nome + "» è in archivio: il suo costo conta lo stesso";
    }
  }
  /* LA QUANTITA' E L'UNITA' DEL PREZZO (D-187): al kg si conta a g o kg, al litro a ml, cl o l, il resto a conteggio (pz, ct, cf…).
     `lordo` e `netto` restano nell'unita' scritta (`uq`); `gu` = grammi per unita' (peso/volume), 1 per il conteggio. */
  const pax = paxRiga(rg), n = numIt(rg.q);
  // PAX ripartisce una porzione del preparato o un'unità del prezzo della bevanda.
  // Da qui in avanti costo, netto, lordo e fabbisogno usano la stessa quantità effettiva.
  const sc = scartoEff(rg), uq = pax ? uDefault(o.um) : rg.u || uDefault(o.um), gu = fattoreQ(uq, o.um);
  const qn = pax ? (paxValido(n) ? 1 / n : null) : n;
  o.uq = uq; o.gu = gu;
  if (!o.problema && pax && qn == null) o.problema = "Indica un numero intero da 1 a 5000 PAX";
  if (!o.problema && qn == null) o.problema = "manca la quantità";
  if (!o.problema && gu == null) {
    /* D-189: ogni unita' delle fatture si puo' scegliere, ma pz, cf, ct… non si convertono in peso (o fra loro) senza sapere quanto
       pesa o quanti ne contiene uno: lo dice, non lo indovina. Si indica nella scheda dell'articolo. */
    o.convProblema = true;
    const logica = A_PESO(o.um) ? (canUm(o.um) === "KG" ? "g, kg, ml, cl o lt" : "lt, cl, ml, g o kg") : contaTxt(o.um);
    o.problema = "quantità in " + uTxt(uq) + ", ma il costo è " + (A_PESO(o.um) ? "al " : "a ") + umTxt(o.um) + ": per contarlo così serve sapere "
      + (A_PESO(o.um) ? "quanto pesa (o contiene) un " + uTxt(uq) : "quanto pesa o contiene un " + umTxt(o.um) + " (o quanti " + uTxt(uq) + " sono)")
      + " (si indica in Articoli), oppure scrivi la quantità in " + logica;
  }
  o.incrocio = !!(gu != null && A_PESO(o.um) && famU(uq) !== famUm(o.um));      // peso contato in volume o il contrario (1 ml = 1 g)
  if (!o.problema && (sc < 0 || sc >= 100)) o.problema = "lo scarto va da 0 a 99%";
  /* LORDO (D-123, rivisto in D-149). La quantita' scritta e' quella che va nel piatto (netta); lo scarto e' una percentuale
     SUL NETTO e si aggiunge: lordo = netto × (1 + scarto%). Walter, 19/10: «quando modifico lo scarto, il lordo fa netto +
     Prima era netto / (1 − scarto%), la formula del foglio Excel (111,1 g): un foglio importato con scarto torna ora un poco
     sotto il suo totale, e l'anteprima lo dice. */
  if (qn != null && gu != null && sc >= 0 && sc < 100) { o.netto = qn; o.lordo = qn * (1 + sc / 100); }
  if (!o.problema) o.costo = A_PESO(o.um) ? o.p * (o.lordo * gu) / 1000 : o.p * o.lordo;
  return o;
}
/* `unita` è il costo tecnico; `fattore` ripartisce fra PAX o scala alla quantità richiesta. */
function calcola(d, visti, al) {
  const v = new Set(visti || []);
  if (d.id) v.add(d.id);
  const righe = (d.righe || []).map(rg => costoRiga(rg, v, al));
  let tot = 0;
  for (const c of righe) if (c.costo != null) tot += c.costo;
  const resa = resaDi(d);
  const unita = righe.length && (d !== S.ed || !erroreResaTecnica(d)) ? tot / resa : null;
  const prezzo = numIt(d.prezzo), iva = d.iva == null ? 10 : Number(d.iva);
  const netto = prezzo != null && prezzo > 0 ? prezzo / (1 + iva / 100) : null;
  const scala = umResa(d) === "PORZ" ? 1 / personeDi(d) : inUnitaBase(d.quantita_calcolo, d.resa_um) ?? 1;
  const fattore = d === S.ed && erroreResa(d) ? null : scala / resa;
  const costoCalcolato = unita == null || fattore == null ? null : tot * fattore;
  return { righe, tot, resa, unita, fattore, costoCalcolato, prezzo: prezzo > 0 ? prezzo : null, iva, netto,
    fc: netto && costoCalcolato != null ? costoCalcolato / netto * 100 : null,
    molt: prezzo > 0 && costoCalcolato > 0 ? prezzo / costoCalcolato : null,
    margine: netto && costoCalcolato != null ? netto - costoCalcolato : null,
    incompleta: righe.some(c => c.problema || c.avviso && c.dist), problemi: righe.filter(c => c.problema).length };
}
/* Il food cost medio dei piatti col prezzo di vendita, la distinta aperta com'e' adesso: un'informazione
   (e una proposta per il benchmark), non una soglia. */
function mediaMenu(elenco) {
  let s = 0, n = 0;
  for (const d of elenco || attive()) { const c = calcola(distintaDi(d.id)); if (c.fc != null) { s += c.fc; n++; } }
  return { n, valore: n ? s / n : null };
}
/* ------------------------------------------------------------------ rincari e storico (D-149) */
/* Walter, 19/10: «aggiornamento automatico del prezzo del prodotto sull'ultima fattura ricevuta, con ALERT su
   aumento del food-cost, in % ed €, collegato sempre all'arco temporale, con storico food cost in relazione
   alle vendite». Il periodo e' quello in alto. Il costo di una distinta a una data e' calcolato coi prezzi di
   fattura in vigore quel giorno (`prezzoAl`); i prezzi scritti a mano non cambiano. Nessuna soglia
   inventata (D-120): e' un alert ogni volta che il costo sale, di quanto sale lo dice il numero. */
function periodoFc() {
  const r = M.range(0);
  return r && r.gg && r.from <= r.to ? { da: r.from, a: r.to } : null;
}
/* L'ANDAMENTO DI UNA DISTINTA parte da quando e' stata creata, non dal periodo in alto (Walter, 31/10: «il costo ricetta base (storico) deve
   partire dalla data in cui ho creato la distinta»): nella distinta la barra del periodo e' spenta. Finisce all'ultimo giorno dei dati.
   Una distinta creata dopo l'ultima fattura ha un giorno solo. Senza la data di creazione (server vecchio, distinta mai salvata) vale il
   periodo in alto, com'era. */
function periodoStorico(ed) {
  const fine = D.meta && D.meta.periodo && D.meta.periodo.a;
  const t = ed && ed.creato ? new Date(ed.creato) : null;
  if (!fine || !t || isNaN(t.getTime())) return periodoFc();
  const da = M.isoD(t);
  return da >= fine ? { da, a: da } : { da, a: fine };
}
const segno = v => (v > 0 ? "+" : v < 0 ? "−" : "");
const eurS = v => segno(v) + eur2(Math.abs(v));
const pctS = v => segno(v) + M.pct(Math.abs(v), 1);
/* Il confronto fra due date per una distinta: costo, food cost, e gli ingredienti che hanno spinto. */
function confronto(d, per) {
  const c0 = calcola(d, null, per.da), c1 = calcola(d, null, per.a);
  if (c0.costoCalcolato == null || c1.costoCalcolato == null || !(c0.costoCalcolato > 0)) return null;
  const dE = c1.costoCalcolato - c0.costoCalcolato;
  const ing = [];
  c1.righe.forEach((x, i) => {
    const y = c0.righe[i];
    if (!y || x.costo == null || y.costo == null || x.p == null || y.p == null) return;
    const dd = (x.costo - y.costo) * c1.fattore;
    if (Math.abs(dd) < 0.00005) return;
    const rg = d.righe[i];
    ing.push({ nome: rg.nome || rg.desc || (x.dist && x.dist.nome) || "ingrediente", dE: dd, dP: y.p > 0 ? (x.p / y.p - 1) * 100 : null, p0: y.p, p1: x.p, um: x.um });
  });
  ing.sort((a, b) => b.dE - a.dE);
  return { c0, c1, dE, dP: dE / c0.costoCalcolato * 100, fc0: c0.fc, fc1: c1.fc, ing };
}
function dipingiRincari() {
  const box = el("fc-rincari");
  if (!box) return;
  const per = periodoFc(), dd = attive();
  if (!per || !dd.length) { box.innerHTML = ""; return; }
  /* A RICHIESTA (Walter, 09/11: «iniziare a minimizzare le informazioni, mostrate solo su richiesta»): all'apertura c'e' solo il tasto, e il
     confronto dei prezzi si calcola quando lo si apre */
  if (!S.rincariApri) {
    box.innerHTML = "<div style='margin:0 0 12px'><button type='button' class='btn fc-mini' data-fc='rincari-apri' aria-expanded='false'"
      + " title='Le distinte che costano di più rispetto all’inizio del periodo in alto'>⚠️ Mostra i rincari nel periodo</button></div>";
    return;
  }
  const tutte = dd.map(d => ({ d, k: confronto(d, per) })).filter(x => x.k);
  const su = tutte.filter(x => r2(x.k.dP) > 0).sort((a, b) => b.k.dP - a.k.dP);
  const giu = tutte.filter(x => r2(x.k.dP) < 0).length;
  const titolo = "dal " + dIT(per.da) + " al " + dIT(per.a) + " <span class='fc-sub' style='display:inline'>(periodo in alto)</span>";
  const chiudi = "<button type='button' class='btn fc-mini' data-fc='rincari-apri' aria-expanded='true' style='float:right'>Nascondi i rincari</button>";
  let h = "<div class='card fc-blocco fc-rinc" + (su.length ? " fc-rinc-su" : "") + "'>" + chiudi + "<h3>Rincari nel periodo · " + titolo + "</h3>";
  if (!su.length) {
    h += "<div class='sd'>" + (tutte.length ? "Nessuna distinta costa di più di " + dIT(per.da) + "." + (giu ? " " + M.num(giu) + (giu === 1 ? " costa" : " costano") + " di meno." : "")
      : "Nessuna distinta ha prezzi di fattura da confrontare in questo periodo.") + "</div></div>";
    box.innerHTML = h;
    return;
  }
  const somma = su.reduce((t, x) => t + x.k.dE, 0);
  h += "<div class='fc-rinc-t'>⚠️ <b>" + M.num(su.length) + (su.length === 1 ? " distinta costa" : " distinte costano") + " di più</b> rispetto a "
    + esc(dIT(per.da)) + " · in media " + pctS(su.reduce((t, x) => t + x.k.dP, 0) / su.length)
    + (su.every(x => baseCalcolo(x.d) === baseCalcolo(su[0].d)) ? " (" + eurS(somma / su.length) + " " + baseCalcolo(su[0].d) + ")" : "")
    + (giu ? " · " + M.num(giu) + (giu === 1 ? " costa" : " costano") + " di meno" : "") + "</div>"
    + "<div class='tw'><table class='rsp fc-tab'><thead><tr><th data-lab='Distinta'>Distinta</th><th data-lab='Costo prima'>Costo prima</th><th data-lab='Costo ora'>Costo ora</th>"
    + "<th data-lab='Aumento'>Aumento</th><th data-lab='Food cost %'>Food cost %</th><th data-lab='Chi lo ha spinto'>Chi lo ha spinto</th></tr></thead><tbody>"
    + su.slice(0, S.rincariTutti ? su.length : 8).map(({ d, k }) => {
      const um = " " + esc(baseCalcolo(d));
      return "<tr data-fc='apri' data-id='" + d.id + "' class='" + classeDistinta(d.id) + "' tabindex='0'><td data-lab='Distinta'><b>" + esc(d.nome) + "</b></td>"
        + "<td data-lab='Costo prima'>" + eur2(k.c0.costoCalcolato) + um + "</td><td data-lab='Costo ora'>" + eur2(k.c1.costoCalcolato) + um + "</td>"
        + "<td data-lab='Aumento' class='dn'><b>" + pctS(k.dP) + "</b><span class='fc-sub dn'>" + eurS(k.dE) + um + "</span></td>"
        + "<td data-lab='Food cost %'>" + (k.fc1 == null ? "<span class='fl'>—</span>" : (k.fc0 != null ? M.pct(k.fc0, 2) + " → " : "") + "<b>" + M.pct(k.fc1, 2) + "</b>") + "</td>"
        + "<td data-lab='Chi lo ha spinto'>" + k.ing.filter(x => x.dE > 0).slice(0, 3).map(x => esc(x.nome) + " <span class='dn'>" + (x.dP != null ? pctS(x.dP) : "") + "</span>"
          + "<span class='fc-sub'>" + eurU(x.p0, x.um) + " → " + eurU(x.p1, x.um) + "</span>").join("<div class='fc-sp'></div>") + "</td></tr>";
    }).join("") + "</tbody></table></div>"
    + (su.length > 8 ? "<button type='button' class='btn fc-mini' data-fc='rincari-tutti'>" + (S.rincariTutti ? "Mostra le prime 8" : "Mostra tutte le " + M.num(su.length)) + "</button>" : "");
  box.innerHTML = h + "</div>";
}
/* IL GRAFICO DEL FOOD COST (D-151). Walter, 19/10: «il grafico deve mostrare la percentuale quando clicco o
   passo sul mouse sul disegno, e i pallini devono indicare il momento in cui e' cambiato il food cost».
   Un SVG a gradini (il costo resta fermo finche' un prezzo di fattura non lo sposta): un pallino per ogni
   GIORNO in cui un prezzo di fattura ha cambiato il costo della ricetta, e sul disegno il mouse (o il dito, o
   le frecce da tastiera) fa comparire la percentuale di quel giorno. Su un pallino dice anche cosa e' cambiato.
   Ogni valore del grafico sta anche nell'elenco «Le N variazioni» sotto, per chi non passa col mouse. */
const SVG_H = 190, ML = 50, MR = 14, MT = 14, MB = 26, SNAP_PX = 14;
const giorniTra = (a, b) => Math.round((M.dparse(b) - M.dparse(a)) / 864e5);
const piuGiorni = (iso, n) => { const t = M.dparse(iso); t.setDate(t.getDate() + n); return M.isoD(t); };
/* sull'asse: «21 ago», e con l'anno («21 ago 25») se il periodo e' lungo, se no inizio e fine di 12 mesi si leggono uguali */
const dAsse = (iso, gg) => M.dLabel(iso) + (gg > 300 ? " " + iso.slice(2, 4) : "");
const nPunti = v => M.num(Math.abs(v), 2) + (Math.abs(v) === 1 ? " punto" : " punti");
/* I giorni in cui un prezzo di fattura puo' aver spostato il costo: ogni giorno d'acquisto degli ingredienti
   col prezzo di fattura (non scritto a mano), anche quelli dentro le distinte usate come ingrediente. */
function dateCambi(d, per, visti, out) {
  const v = new Set(visti || []);
  if (d.id) v.add(d.id);
  for (const rg of d.righe || []) {
    if (rg.t === "acq" && numIt(rg.p) == null) {
      const s = indice().per.get(chiaveProd(rg.forn, rg.desc)), st = s && s.px[rg.um] && s.px[rg.um].st;
      for (const x of st || []) if (x[0] > per.da && x[0] <= per.a) out.add(x[0]);
    } else if (rg.t === "sot") {
      /* il costo di un taglio cambia quando cambia il prezzo al kg dell'intero (D-232) */
      const s = indice().per.get(chiaveProd(rg.forn, rg.desc)), st = s && s.px.KG && s.px.KG.st;
      for (const x of st || []) if (x[0] > per.da && x[0] <= per.a) out.add(x[0]);
    } else if (rg.t === "dis" && !v.has(rg.id)) {
      const dd = distintaDi(rg.id);
      if (dd) dateCambi(dd, per, v, out);
    }
  }
  return out;
}
/* Il costo all'inizio del periodo e un punto per ogni giorno in cui il costo e' davvero cambiato, con cio'
   che l'ha cambiato (ingrediente, prezzo prima e dopo). */
function puntiStorico(ed, per) {
  const date = [...dateCambi(ed, per, null, new Set())].sort();
  const pts = [];
  let prec = null;
  for (const d of [per.da].concat(date)) {
    const c = calcola(ed, null, d);
    if (c.costoCalcolato == null) continue;
    const p = { d, n: giorniTra(per.da, d), c, costo: c.costoCalcolato, fc: c.fc, cambio: null };
    if (prec) {
      if (Math.abs(p.costo - prec.costo) < 1e-9) continue;
      const ing = [];
      c.righe.forEach((x, i) => {
        const y = prec.c.righe[i], rg = ed.righe[i];
        if (y && rg && x.p != null && y.p != null && Math.abs(x.p - y.p) > 1e-9)
          ing.push({ nome: rg.nome || rg.desc || (x.dist && x.dist.nome) || "ingrediente", p0: y.p, p1: x.p, um: x.um });
      });
      p.cambio = { dE: p.costo - prec.costo, dFc: c.fc != null && prec.fc != null ? c.fc - prec.fc : null, ing };
    }
    pts.push(p); prec = p;
  }
  return pts;
}
/* Il riquadro che segue il mouse. Il testo entra con textContent: i nomi vengono dalle fatture. */
function tipRiempi(tip, righe) {
  tip.textContent = "";
  for (const [cls, t] of righe) { const d = document.createElement("div"); d.className = cls; d.textContent = t; tip.appendChild(d); }
}
function tipPosiziona(tip, box, x, W) {
  tip.hidden = false;
  /* x e' nelle misure del disegno (viewBox): se la colonna e' cambiata di larghezza dopo il disegno si riporta ai pixel */
  const w = tip.offsetWidth || 190, bw = box.clientWidth || W;
  x = x * bw / W;
  let l = x + 14;
  if (l + w > bw) l = x - w - 14;
  tip.style.left = Math.max(0, l) + "px";
  tip.style.top = "6px";
}
/* Mouse, dito e tastiera sullo stesso SVG: `pick(x)` dice cosa c'e' sotto il puntatore, `draw(it)` lo mostra
   (null = nascondi), `tutti` e' l'elenco che le frecce percorrono. */
function legaTip(svg, W, pick, draw, tutti) {
  const q = e => { const r = svg.getBoundingClientRect(); return (e.clientX - r.left) * (r.width ? W / r.width : 1); };
  let k = -1;
  const vai = e => { const it = pick(q(e)); if (it) draw(it); };
  svg.addEventListener("pointermove", e => { if (e.pointerType !== "touch") vai(e); });
  svg.addEventListener("pointerdown", vai);
  svg.addEventListener("pointerleave", e => { if (e.pointerType !== "touch") draw(null); });
  svg.addEventListener("blur", () => draw(null));
  const fuori = e => { if (!svg.isConnected) document.removeEventListener("pointerdown", fuori); else if (!svg.contains(e.target)) draw(null); };
  document.addEventListener("pointerdown", fuori);
  svg.addEventListener("keydown", e => {
    if (e.key === "Escape") { draw(null); return; }
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    k = e.key === "Home" ? 0 : e.key === "End" ? tutti.length - 1
      : Math.max(0, Math.min(tutti.length - 1, (k < 0 ? (e.key === "ArrowRight" ? -1 : tutti.length) : k) + (e.key === "ArrowRight" ? 1 : -1)));
    draw(tutti[k]);
  });
}
function graficoFc(w, pts, per, haPrezzo, gg, d) {
  const W = w.clientWidth || 640, H = SVG_H, iw = W - ML - MR, ih = H - MT - MB;
  const X = d => ML + (d + 0.5) / (gg + 1) * iw;
  const val = p => (haPrezzo ? p.fc : p.costo);
  const vv = pts.map(val);
  let lo = Math.min(...vv), hi = Math.max(...vv);
  if (hi - lo < 1e-9) { const m = haPrezzo ? 1 : Math.max(0.05, hi * 0.05); lo -= m; hi += m; }
  const pad = (hi - lo) * 0.14;
  lo = Math.max(0, lo - pad); hi += pad;
  const Y = v => MT + ih - (v - lo) / (hi - lo) * ih;
  const fmt = haPrezzo ? (v => M.num(v, 1) + "%") : (v => M.eur(v, 2));
  const f1 = v => v.toFixed(1);
  let g = "";
  for (let i = 0; i <= 4; i++) {
    const v = lo + (hi - lo) * i / 4, y = Math.round(Y(v)) + 0.5;
    g += "<line class='g' x1='" + ML + "' x2='" + (W - MR) + "' y1='" + y + "' y2='" + y + "'/>"
      + "<text x='" + (ML - 7) + "' y='" + y + "' text-anchor='end' dominant-baseline='middle'>" + esc(fmt(v)) + "</text>";
  }
  for (let i = 0; i <= 4; i++) {
    const d = Math.round(gg * i / 4);
    g += "<text x='" + f1(X(d)) + "' y='" + (H - 7) + "' text-anchor='" + (i === 0 ? "start" : i === 4 ? "end" : "middle") + "'>"
      + esc(dAsse(piuGiorni(per.da, d), gg)) + "</text>";
  }
  let path = "M" + f1(X(pts[0].n)) + "," + f1(Y(val(pts[0])));
  for (let i = 1; i < pts.length; i++) path += " H" + f1(X(pts[i].n)) + " V" + f1(Y(val(pts[i])));
  path += " H" + f1(X(gg));
  const dots = pts.slice(1).map(p => "<circle class='dot' cx='" + f1(X(p.n)) + "' cy='" + f1(Y(val(p))) + "' r='5'/>").join("");
  w.innerHTML = "<svg class='fc-svg' viewBox='0 0 " + W + " " + H + "' width='100%' tabindex='0' role='img'"
    + " aria-label='Food cost nel periodo: " + (pts.length - 1) + " variazioni. Frecce sinistra e destra per scorrerle.'>"
    + g + "<path class='ln' d='" + path + "'/>"
    + "<line class='xh' id='fc-xh' y1='" + MT + "' y2='" + (MT + ih) + "' hidden/>"
    + dots + "<circle class='pt' id='fc-pt' r='5.5' hidden/></svg><div class='fc-tip' id='fc-tip1' hidden></div>";
  const svg = w.querySelector("svg"), tip = w.querySelector(".fc-tip"), xh = svg.querySelector("#fc-xh"), pt = svg.querySelector("#fc-pt");
  const sotto = d => { let i = 0; for (let j = 0; j < pts.length; j++) if (pts[j].n <= d) i = j; return i; };
  const pick = xv => {
    const d = Math.max(0, Math.min(gg, Math.round((xv - ML) / iw * (gg + 1) - 0.5)));
    let best = null;
    for (let i = 1; i < pts.length; i++) { const dx = Math.abs(X(pts[i].n) - xv); if (dx <= SNAP_PX && (!best || dx < best.dx)) best = { i, dx }; }
    return best ? { i: best.i, d: pts[best.i].n, snap: true } : { i: sotto(d), d, snap: false };
  };
  const draw = it => {
    if (!it) { tip.hidden = true; xh.setAttribute("hidden", ""); pt.setAttribute("hidden", ""); return; }
    const p = pts[it.i], x = X(it.d);
    xh.removeAttribute("hidden"); xh.setAttribute("x1", f1(x)); xh.setAttribute("x2", f1(x));
    pt.removeAttribute("hidden"); pt.setAttribute("cx", f1(x)); pt.setAttribute("cy", f1(Y(val(p))));
    const r = [["td", dIT(piuGiorni(per.da, it.d))], ["tv", haPrezzo ? M.pct(p.fc, 2) : eur2(p.costo)],
      ["td", eur2(p.costo) + " " + baseCalcolo(d)]];
    if (p.cambio && (it.snap || it.d === p.n)) {
      const su = p.cambio.dE > 0;
      r.push([su ? "tc su" : "tc giu", (su ? "▲ " : "▼ ") + (p.cambio.dFc != null ? (su ? "+" : "−") + nPunti(p.cambio.dFc) + " · " : "") + eurS(p.cambio.dE) + " " + baseCalcolo(d)]);
      for (const x2 of p.cambio.ing.slice(0, 3)) r.push(["ti", x2.nome + ": " + eurU(x2.p0, x2.um) + " → " + eurU(x2.p1, x2.um)]);
    } else r.push(["td", it.i === 0 && it.d === 0 ? "valore a inizio periodo" : "invariato dal " + dIT(piuGiorni(per.da, p.n))]);
    tipRiempi(tip, r);
    tipPosiziona(tip, w, x, W);
  };
  legaTip(svg, W, pick, draw, pts.map((p, i) => ({ i, d: p.n, snap: true })));
}
/* Gli incassi del locale nello stesso asse del tempo, a barre; passando sopra una barra, il suo tratto e il totale. */
function graficoIncassi(w, bk, per, gg) {
  const W = w.clientWidth || 640, H = SVG_H, iw = W - ML - MR, ih = H - MT - MB;
  const S1 = gg + 1, XS = d => ML + d / S1 * iw;       // inizio dello spazio del giorno d
  const max = Math.max(...bk.map(b => b.v), 1) * 1.08;
  const Y = v => MT + ih - v / max * ih;
  const f1 = v => v.toFixed(1);
  let g = "";
  for (let i = 0; i <= 4; i++) {
    const v = max * i / 4, y = Math.round(Y(v)) + 0.5;
    g += "<line class='g' x1='" + ML + "' x2='" + (W - MR) + "' y1='" + y + "' y2='" + y + "'/>"
      + "<text x='" + (ML - 7) + "' y='" + y + "' text-anchor='end' dominant-baseline='middle'>" + esc(M.kEur(v)) + "</text>";
  }
  for (let i = 0; i <= 4; i++) {
    const d = Math.round(gg * i / 4);
    g += "<text x='" + f1(ML + (d + 0.5) / S1 * iw) + "' y='" + (H - 7) + "' text-anchor='" + (i === 0 ? "start" : i === 4 ? "end" : "middle") + "'>"
      + esc(dAsse(piuGiorni(per.da, d), gg)) + "</text>";
  }
  const barre = bk.map((b, i) => "<rect class='bar' data-i='" + i + "' x='" + f1(XS(b.a) + 1) + "' y='" + f1(Y(b.v)) + "' width='" + f1(Math.max(1, XS(b.z + 1) - XS(b.a) - 2))
    + "' height='" + f1(Math.max(0, Y(0) - Y(b.v))) + "' rx='3'/>").join("");
  w.innerHTML = "<svg class='fc-svg' viewBox='0 0 " + W + " " + H + "' width='100%' tabindex='0' role='img'"
    + " aria-label='Incassi del locale nel periodo, in " + bk.length + " tratti. Frecce sinistra e destra per scorrerli.'>" + g + barre + "</svg>"
    + "<div class='fc-tip' hidden></div>";
  const svg = w.querySelector("svg"), tip = w.querySelector(".fc-tip");
  const pick = xv => { const i = bk.findIndex(b => xv >= XS(b.a) && xv <= XS(b.z + 1)); return i < 0 ? null : { i }; };
  const draw = it => {
    svg.querySelectorAll(".bar.on").forEach(r => r.classList.remove("on"));
    if (!it) { tip.hidden = true; return; }
    const b = bk[it.i], r = svg.querySelector(".bar[data-i='" + it.i + "']");
    if (r) r.classList.add("on");
    tipRiempi(tip, [["td", "dal " + dIT(piuGiorni(per.da, b.a)) + " al " + dIT(piuGiorni(per.da, b.z))], ["tv", M.eur(b.v, 0)], ["td", "incassi del locale, imponibile"]]);
    tipPosiziona(tip, w, (XS(b.a) + XS(b.z + 1)) / 2, W);
  };
  legaTip(svg, W, pick, draw, bk.map((b, i) => ({ i })));
}
/* Lo storico si ridisegna alla conferma o quando si apre la distinta, non durante l'anteprima. */
function dipingiStorico() {
  const box = el("fc-storico"), ed = S.base;
  if (!box) return;
  /* la media del periodo nel riquadro del food cost: si riempie qui, dove il calcolo dei giorni c'e' gia' (e a pausa dalla digitazione) */
  const media = t => { const m = el("fc-k-media"); if (m) m.innerHTML = t; };
  media("");
  const per = periodoStorico(ed);
  if (!ed || !per || !ed.righe.length) { box.innerHTML = ""; return; }
  const k = confronto(ed, per);
  if (!k) { box.innerHTML = ""; return; }
  const gg = Math.max(0, giorniTra(per.da, per.a));
  const pts = puntiStorico(ed, per);
  if (!pts.length) { box.innerHTML = ""; return; }
  const haPrezzo = pts.every(p => p.fc != null);
  const nCamb = pts.length - 1;
  const bnc = benchmark(chiaveGruppo(ed.sezione));
  /* media pesata sui giorni: il food cost di ogni punto vale fino al cambio dopo (l'ultimo fino alla fine del periodo) */
  let fcMedio = null;
  if (haPrezzo) {
    let sp = 0, sg = 0;
    pts.forEach((p, i) => { const g = (i + 1 < pts.length ? pts[i + 1].n : gg + 1) - p.n; if (g > 0) { sp += p.fc * g; sg += g; } });
    fcMedio = sg ? sp / sg : null;
  }
  if (fcMedio != null) media("<span title='Ogni food cost pesa per i giorni in cui è rimasto in vigore'>Media del periodo, dal " + esc(dIT(per.da)) + " al " + esc(dIT(per.a))
    + ": <b>" + esc(M.pct(fcMedio, 2)) + "</b></span>");
  /* IL GRAFICO E' CHIUSO (Walter, 12/11: «non deve essere mostrato subito ma chiuso»): il titolo e' un riquadro che si apre; sotto, i numeri e i grafici.
     Resta aperto o chiuso come lo si e' lasciato mentre si scrive la distinta (S.graficoApri), ma ogni distinta aperta parte chiusa. */
  let h = "<details class='fc-st-box' id='fc-st-box'" + (S.graficoApri ? " open" : "") + "><summary><h3>Andamento dalla creazione · dal " + esc(dIT(per.da)) + " al " + esc(dIT(per.a))
    + "</h3><span class='fc-st-sum fl'>" + (k.fc0 != null && k.fc1 != null ? "food cost " + M.pct(k.fc0, 2) + " → " + M.pct(k.fc1, 2) + " · " : "") + "clic per vedere il grafico</span></summary>"
    + "<div class='fc-st-kpi'>"
    + "<span>Costo " + esc(baseCalcolo(ed)) + " <b>" + eur2(k.c0.costoCalcolato) + " → " + eur2(k.c1.costoCalcolato) + "</b> <span class='" + (r2(k.dP) > 0 ? "dn" : r2(k.dP) < 0 ? "up" : "fl") + "'>"
    + (r2(k.dP) === 0 ? "invariato" : pctS(k.dP) + " · " + eurS(k.dE)) + "</span></span>"
    + (k.fc0 != null && k.fc1 != null ? "<span>Food cost <b>" + M.pct(k.fc0, 2) + " → " + M.pct(k.fc1, 2) + "</b></span>" : "")
    + (bnc != null && k.fc1 != null ? "<span>Benchmark <b>" + M.pct(bnc, 2) + "</b> · food cost ora <b class='" + (r2(k.fc1) > bnc ? "dn" : "up") + "'>" + M.pct(k.fc1, 2) + "</b></span>" : "")
    + (fcMedio != null ? "<span title='Media dei giorni dalla creazione: ogni food cost pesa per i giorni in cui è rimasto in vigore'>Media dalla creazione <b>" + M.pct(fcMedio, 2) + "</b></span>" : "")
    + "</div>"
    + "<div class='fc-sub'>Con il POS la media sarà ponderata sulle quantità vendute del piatto.</div>";
  if (r2(k.dP) > 0) {
    const su = k.ing.filter(x => x.dE > 0).slice(0, 4);
    h += "<div class='fc-rinc-t'>⚠️ Il food cost è salito" + (su.length ? ": " + su.map(x => esc(x.nome) + (x.dP != null ? " " + pctS(x.dP) : "")
      + " (" + eurU(x.p0, x.um) + " → " + eurU(x.p1, x.um) + ")").join(" · ") : "") + "</div>";
  }
  h += "<div class='fc-st-g'><div class='fc-st-t'>" + (haPrezzo ? "Food cost %" : "Costo ricetta (€) — scrivi il prezzo di vendita per vedere il food cost %")
    + " · " + (nCamb ? "ogni pallino è un giorno in cui un prezzo di fattura ha cambiato il costo" : "nessun prezzo di fattura è cambiato dalla creazione")
    + "</div><div class='fc-st-w' id='fc-g1'></div></div>";
  if (nCamb) {
    h += "<details class='fc-st-det'><summary>Le " + M.num(nCamb) + (nCamb === 1 ? " variazione" : " variazioni") + " dalla creazione, una per una</summary>"
      + "<div class='tw'><table class='rsp fc-tab'><thead><tr><th data-lab='Giorno'>Giorno</th><th data-lab='Costo ricetta'>Costo ricetta</th>"
      + (haPrezzo ? "<th data-lab='Food cost %'>Food cost %</th>" : "") + "<th data-lab='Cosa è cambiato'>Cosa è cambiato</th></tr></thead><tbody>"
      + pts.slice(1).map((p, i) => {
        const pr = pts[i], su = p.cambio.dE > 0;
        return "<tr><td data-lab='Giorno'>" + esc(dIT(p.d)) + "</td><td data-lab='Costo ricetta'>" + eur2(pr.costo) + " → <b>" + eur2(p.costo) + "</b>"
          + "<span class='fc-sub " + (su ? "dn" : "up") + "'>" + (su ? "▲ " : "▼ ") + eurS(p.cambio.dE) + "</span></td>"
          + (haPrezzo ? "<td data-lab='Food cost %'>" + M.pct(pr.fc, 2) + " → <b>" + M.pct(p.fc, 2) + "</b></td>" : "")
          + "<td data-lab='Cosa è cambiato'>" + p.cambio.ing.map(x => esc(x.nome) + " <span class='fc-sub'>" + eurU(x.p0, x.um) + " → " + eurU(x.p1, x.um) + "</span>").join("") + "</td></tr>";
      }).join("") + "</tbody></table></div></details>";
  }
  let bk = null;
  if (M.haRicavi) {
    const nb = Math.max(2, Math.min(12, gg + 1));
    bk = [];
    for (let j = 0; j < nb; j++) {
      const z = Math.min(gg, Math.round((gg + 1) * (j + 1) / nb) - 1), a = j ? bk[j - 1].z + 1 : 0;
      if (z >= a) bk.push({ a, z, v: 0 });
    }
    for (const x of D.ricavi) {
      if (x.data < per.da || x.data > per.a) continue;
      const n = giorniTra(per.da, x.data), b = bk.find(y => n >= y.a && n <= y.z);
      if (b) b.v += x.imponibile || 0;
    }
    h += "<div class='fc-st-g'><div class='fc-st-t'>Incassi del locale (€, imponibile) in ogni tratto del periodo</div><div class='fc-st-w' id='fc-g2'></div></div>"
      + "<div class='fc-sub'>Gli incassi sono quelli di tutto il locale: i piatti venduti per distinta arrivano con il POS.</div>";
  } else h += "<div class='fc-sub'>Gli incassi non ci sono ancora (manca il POS): il confronto con le vendite si attiva appena arrivano.</div>";
  h += "</details>";
  box.innerHTML = h;
  /* i grafici si disegnano misurando la larghezza: dentro un riquadro chiuso misurerebbe 0. Si disegnano all'apertura (e subito se e' gia' aperto). */
  const disegna = () => { try {
    graficoFc(el("fc-g1"), pts, per, haPrezzo, gg, ed);
    if (bk) graficoIncassi(el("fc-g2"), bk, per, gg);
  } catch (e) { /* un grafico che non si disegna non ferma la distinta */ } };
  const bx = el("fc-st-box");
  if (bx) {
    if (bx.open) disegna();
    bx.addEventListener("toggle", () => { S.graficoApri = bx.open; if (bx.open) disegna(); });
  }
}

/* IL BENCHMARK SI SCEGLIE A MANO (D-123). Walter, 13/10: «il benchmark del food cost si sceglie a mano con
   clic, non automaticamente la media delle distinte; fissare a 2 cifre decimali il confronto benchmark vs
   food cost attuale». Finche' nessuno lo sceglie non c'e', e nessun colore giudica. Il confronto e' fra i
   due numeri arrotondati al centesimo di punto: 28,00% contro 28,004% e' «uguale», non «sopra». */
const r2 = v => Math.round(v * 100) / 100;
const benchmarkMenu = () => (S.srv.bench && S.srv.bench.fc > 0 ? r2(S.srv.bench.fc) : null);
/* IL BENCHMARK PER GRUPPO (Walter, 12/11: «possibilita' di modificare il food cost di benchmark per ogni gruppo a mano, direttamente nella tabella»).
   Un gruppo con il suo benchmark usa quello; senza, vale quello di tutto il menu. \`k\` = la chiave del gruppo; senza \`k\` e' il benchmark del menu. */
const benchmarkGruppo = k => { const b = k && S.srv.benchG ? S.srv.benchG[k] : null; return b && b.fc > 0 ? r2(b.fc) : null; };
const benchmark = k => { const g = benchmarkGruppo(k); return g != null ? g : benchmarkMenu(); };
const fascia = (fc, b) => (fc == null || b == null ? "" : r2(fc) > b ? "a" : "g");
/* Il metro del colore nel riquadro del food cost della distinta (Walter, 28/11): la MEDIA del food cost del suo gruppo (la distinta stessa compresa).
   Verde se e' pari o sotto, rosso se sopra. Se il gruppo ha una distinta sola la media non dice niente: vale il benchmark (`b`), se c'e'. */
function rifGruppo(ed, b) {
  const k = chiaveGruppo(ed.sezione), g = attive().filter(d => chiaveGruppo(d.sezione) === k);
  const m = g.length > 1 ? mediaMenu(g).valore : null;
  return m == null ? b : r2(m);
}
const pillFc = (fc, b) => (fc == null ? "<span class='fl'>—</span>"
  : "<span class='pill " + fascia(fc, b) + "'>" + M.pct(fc, 2) + "</span>");
/* la distanza dal benchmark, in punti, a due decimali: «+1,23 punti», «−0,50 punti», «uguale» */
function distanza(fc, b) {
  const d = r2(r2(fc) - b);
  return d === 0 ? "uguale al benchmark" : M.num(Math.abs(d), 2) + (d > 0 ? " punti sopra il benchmark" : " punti sotto il benchmark");
}
/* Il prezzo di vendita (IVA inclusa) che porta il piatto a quel food cost. */
const prezzoPer = (c, fc) => (c.costoCalcolato > 0 && fc > 0 ? c.costoCalcolato / (fc / 100) * (1 + c.iva / 100) : null);
/* IL GRUPPO (D-120) e' il titolo del foglio Excel (PIZZE, ANTIPASTI…) con davanti, se si e' scelta, la sua
   emoji: «🍕 Pizze» sta scritto cosi' nel campo `sezione` di ogni distinta del gruppo. Due scritture con la
   stessa chiave (senza emoji, a meno di maiuscole e spazi) sono lo stesso gruppo: un file nuovo che dice
   «PIZZE» finisce in «🍕 Pizze». La stessa regola sta in api/_rotte/foodcost.js (rinomina e cestino). */
const RE_EMO = /^(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200d\ufe0f\u20e3]+\s*)+/u;
const pulisciGruppo = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
const emojiDi = s => { const m = RE_EMO.exec(pulisciGruppo(s)); return m ? m[0].trim() : ""; };
const nomeGruppo = s => pulisciGruppo(s).replace(RE_EMO, "").trim();
const chiaveGruppo = s => nomeGruppo(s).toLowerCase();
/* La scrittura che il gruppo ha gia' (la piu' usata fra le sue distinte): chi scrive «pizze» nel campo, o
   importa un foglio che si chiama PIZZE, entra in «🍕 Pizze» invece di aprire un gruppo gemello. */
function gruppoCanonico(s, tranneId) {
  const k = chiaveGruppo(s);
  if (!k) return null;
  const conta = new Map();
  for (const d of lista()) if (d.id !== tranneId && chiaveGruppo(d.sezione) === k) {
    const l = pulisciGruppo(d.sezione);
    conta.set(l, (conta.get(l) || 0) + 1);
  }
  if (!conta.size) return conPizza(pulisciGruppo(s).slice(0, MAX_GRUPPO));
  return conPizza([...conta.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "it"))[0][0]);
}
/* L'UNICA EMOJI DI DEFAULT (D-121). Walter, 12/10: «se nel nome del gruppo nota "pizz*" (e non altro)
   come emoji default mette icona pizza». Un gruppo senza emoji con una parola che comincia per «pizz»
   (PIZZE, Pizzeria, Pizze rosse) prende 🍕; nessun altro nome ne prende una da solo. Un'emoji scelta
   vince sempre. */
const conPizza = s => (!s || emojiDi(s) || !/(^|[^a-z])pizz/.test(piega(nomeGruppo(s))) ? s : "🍕 " + s);
/* Le emoji da scegliere per un gruppo: cucina, pizzeria, bar. */
const EMOJI = ["🍕", "🍝", "🥗", "🍔", "🥩", "🍗", "🐟", "🦐", "🐙", "🦪", "🍣", "🥟", "🍲", "🥘", "🍳", "🧀",
  "🥖", "🍞", "🥪", "🌮", "🍟", "🍰", "🍨", "🍮", "🧁", "🍓", "🍋", "☕", "🍹", "🍸", "🍷", "🍺", "🥤", "🧊"];
/* Chi contiene chi: una distinta non puo' entrare in una che la contiene gia' (giro). */
function contiene(d, id, visti) {
  visti = visti || new Set();
  if (!d || visti.has(d.id)) return false;
  visti.add(d.id);
  for (const r of d.righe || []) if (r.t === "dis" && (r.id === id || contiene(distintaDi(r.id), id, visti))) return true;
  return false;
}

/* ------------------------------------------------------------------ salvataggio */
/* La bozza vive nel browser. Salva conferma tutta la distinta in una richiesta. */
function cambiato(annullato) {
  if (!S.ed) return;
  const sporca = bozzaSporca();
  if (S.stato.fase !== "salvo") S.stato = { fase: sporca ? "sporca" : "pulita", annullato };
  if (sporca) salvaBozza(); else togliBozza();
  dipingiConfronto();
  dipingiStato();
}
function puoSalvare() {
  const ed = S.ed;
  return !!ed && S.stato.fase !== "salvo" && S.srv.pronto && !S.srv.caricando && (!ed.id || !!S.base) && bozzaSporca();
}
function salva() {
  const ed = S.ed;
  if (!puoSalvare()) return S.coda;
  const invio = copia(ed);
  if (!invio.nome.trim()) { S.stato = { fase: "nome" }; dipingiStato(); return S.coda; }
  const errore = erroreResa(invio);
  if (errore) { S.stato = { fase: "resa", msg: errore }; dipingiStato(); return S.coda; }
  const corpo = perServer(invio);
  const ingredientiModificati = bloccoSporco("ingredienti", invio);
  // Conserva i valori originali dei blocchi non toccati (es. unità storiche e scarti).
  if (S.baseServer && S.baseServer.versione === invio.versione) for (const [k, campi] of Object.entries(CAMPI_BLOCCO)) {
    if (!bloccoSporco(k, invio)) for (const campo of campi) corpo[campo] = S.baseServer[campo];
  }
  if (ingredientiModificati && window.SCARTO_OK !== false) {
    const precedenti = new Map(baseEditor().righe.filter(r => r.t === "acq").map(r => [chiaveProd(r.forn, r.desc), numIt(r.scarto) || 0]));
    corpo.scarti = corpo.righe.filter(r => r.t === "acq" && (r.scarto || 0) !== (precedenti.get(chiaveProd(r.forn, r.desc)) ?? M.scartoProdotto(r.desc, r.forn) ?? 0))
      .map(r => [r.desc, r.forn, r.scarto || 0]);
  }
  S.stato = { fase: "salvo" };
  dipingiStato();
  S.coda = S.coda.then(() => {
    return api("POST", "", corpo).then(j => {
      const d = j.distinta;
      for (const r of j.scarti_scritti || []) M.scartoScritto(r);
      aggiornaLista(d);
      if (S.ed !== ed) return;
      // Allinea la base allo snapshot inviato, senza perdere modifiche fatte durante l'attesa.
      ed.id = d.id; ed.versione = d.versione; ed.creato = d.creato || ed.creato || null; ed.modificato = d.modificato; ed.modificato_da = d.modificato_da;
      S.baseServer = copia(d);
      S.base = { ...invio, id: ed.id, versione: ed.versione, creato: ed.creato, nome: d.nome };
      S.nomeSbloccato = ed.nome !== invio.nome;
      if (!S.nomeSbloccato) {
        ed.nome = d.nome;
        const nome = el("fc-nome");
        if (nome) nome.value = ed.nome;
      }
      S.stato = { fase: bozzaSporca() ? "sporca" : "ok" };
      if (bozzaSporca()) salvaBozza(); else togliBozza();
    }).catch(e => {
      if (S.ed === ed) { S.stato = { fase: "ko", msg: e.message, conflitto: e.status === 409 && /salvata/.test(e.message) }; salvaBozza(); }
    }).then(() => { if (S.ed === ed) { dipingiCalcoli(); dipingiStorico(); dipingiStato(); } });
  });
  return S.coda;
}

function puoAnnullare(blocco) {
  return !!S.ed && S.stato.fase !== "salvo" && (!S.ed.id || !!S.base)
    && (bloccoSporco(blocco) || (blocco === "testata" && S.nomeSbloccato));
}
function annullaBlocco(blocco) {
  if (!Object.hasOwn(CAMPI_BLOCCO, blocco) || !puoAnnullare(blocco)) return;
  const ed = S.ed;
  Object.assign(ed, copia(campiBlocco(baseEditor(), blocco)));
  let focus;
  if (blocco === "testata") {
    S.nomeSbloccato = false;
    const nome = el("fc-nome");
    nome.value = ed.nome;
    el("fc-sez").value = ed.sezione;
    el("fc-resa-um").value = ed.resa_um;
    el("fc-resa").value = ed.resa;
    el("fc-persone").value = ed.persone_per_porzione;
    el("fc-resa-fisica").value = ed.resa_um && ed.resa_um !== "PORZ" ? ed.quantita_calcolo : "";
    focus = ed.id ? el("fc-nome-matita") : nome;
  } else if (blocco === "prezzi") {
    el("fc-prezzo").value = ed.prezzo;
    el("fc-iva").value = ed.iva;
    focus = el("fc-k-prezzo-lab");
  } else {
    clearTimeout(T_SUGG);
    S.ingredienteAttivo = null;
    S.cerca = { q: "", aperto: false, ev: 0, per: null };
    el("fc-cerca").value = "";
    dipingiAgg(); dipingiRighe(); dipingiSug();
    focus = el("fc-ingredienti-titolo");
  }
  dipingiCalcoli();
  cambiato(blocco);
  focus?.focus({ preventScroll: true });
}

/* ================================================================== VISTA */
/* LA SINCRONIA (D-224): le distinte salvate da un altro computer compaiono nell'elenco. carica() non tocca la distinta aperta e non salvata. */
/* ORDINI DI SERVIZIO (D-243). Walter, 13/11: «generare l'ordine necessario per la festa prendendo i dati dal food cost: articoli e quantita' necessari, aggiungendo
   il numero delle persone». Qui si calcola la LISTA DELLA SPESA di una distinta per un certo numero di porzioni, con gli STESSI conti del Food cost (`costoRiga`:
   scarto del prodotto, unita' della fattura, prezzo dell'ultima fattura o scritto a mano), cosi' la spesa di una festa e il costo di un piatto non possono divergere.
     fattore    = porzioni richieste / resa della distinta (una ricetta per 10 porzioni, 25 porzioni = 2,5 volte ogni riga)
     un prodotto comprato → quantita' LORDA (col suo scarto) nell'unita' di acquisto della fattura: kg o lt per quello al peso, il conteggio (pz, cf, ct…) per il resto
     una distinta usata come ingrediente (l'impasto) → si scende dentro e si sommano i suoi prodotti, non compare come riga
     un sottoprodotto (taglio di una mezzena) → si compra l'INTERO: quantita' del taglio / resa del taglio, al prezzo dell'intero
     un ingrediente scritto a mano (senza fornitore) → compare con il suo nome e senza fornitore: la cucina lo vede, ma non ha un prezzo di fattura da cui comprare
   Cio' che non si calcola (quantita' mancante, prodotto che non si compra piu' a quell'unita', giro fra distinte) non sparisce: finisce in `problemi`, col nome. */
const LISTA_PROF_MAX = 6;
const quantitaPreparato = (sub, lordo, gu, fattore) => A_PESO(umResa(sub)) ? lordo * gu / 1000 * fattore : lordo * fattore;
function fabbisognoDi(d, porz, visti, acc, per, prof) {
  const f = porz / resaDi(d);
  /* `acc.albero` (facoltativo): la stessa discesa, ma ricordata come albero «piatto → preparato → ingrediente» con le quantita' per QUESTA festa (D-311) */
  const nodo = n => { if (acc.albero) acc.albero.push(n); return n; };
  const v = new Set(visti); if (d.id) v.add(d.id);
  for (const rg of d.righe || []) {
    const c = costoRiga(rg, v, null, acc.ricette);
    const nome = rg.nome || rg.desc || (c.dist && c.dist.nome) || "ingrediente";
    const dove = d.nome === per ? "" : " (in «" + d.nome + "»)";
    if (rg.t === "dis") {
      const sub = c.dist || (!acc.ricette && distintaDi(rg.id));
      if (!sub) { acc.problemi.push(nome + dove + ": la distinta non c'è più"); nodo({ nome, distinta: true, problema: "la distinta non c'è più" }); continue; }
      if (v.has(sub.id) || prof >= LISTA_PROF_MAX) { const problema = v.has(sub.id) ? "giro fra distinte" : "distinte dentro distinte troppo in fondo"; acc.problemi.push("«" + sub.nome + "»" + dove + ": " + problema); nodo({ nome: sub.nome, distinta: true, problema }); continue; }
      if (c.lordo == null || c.gu == null) { const problema = c.problema || "quantità non calcolabile"; acc.problemi.push("«" + sub.nome + "»" + dove + ": " + problema); nodo({ nome: sub.nome, distinta: true, problema }); continue; }
      /* quanto serve della sotto-distinta, nella sua unita' di resa: porzioni, kg o lt */
      const serve = quantitaPreparato(sub, c.lordo, c.gu, f);
      const nd = nodo({ nome: sub.nome, preparato: true, q: serve, unita: uTxt(uDefault(umResa(sub))), figli: [] });
      const prima = acc.albero; if (acc.albero) acc.albero = nd.figli;
      fabbisognoDi(sub, serve, v, acc, per, prof + 1);
      acc.albero = prima;
      continue;
    }
    if (c.lordo == null || c.gu == null) { acc.problemi.push(nome + dove + ": " + (c.problema || "quantità non calcolabile")); nodo({ nome, problema: c.problema || "quantità non calcolabile" }); continue; }
    if (rg.t === "sot") {
      if (acc.ricette) { nodo({ nome: rg.taglio || nome, q: c.netto * c.gu / 1000 * f, unita: "kg", nota: rg.desc }); continue; }
      if (!c.taglioDi) { acc.problemi.push(nome + dove + ": " + (c.problema || "il taglio non si calcola")); continue; }
      const kgTaglio = c.lordo * c.gu / 1000 * f, kgIntero = kgTaglio / (c.taglioDi.resa / 100);
      if (!(kgIntero > 0) || !isFinite(kgIntero)) { acc.problemi.push(nome + dove + ": quantità zero o mancante nella distinta, non è nella lista"); continue; }
      acc.righe.push({ descrizione: rg.desc, fornitore: rg.forn, unita: "kg", quantita: kgIntero, costo: kgIntero * c.taglioDi.intero, per: per + " · taglio «" + rg.taglio + "»" });
      nodo({ nome: rg.desc, fornitore: rg.forn, q: kgIntero, unita: "kg", nota: "taglio «" + rg.taglio + "»" });
      continue;
    }
    const peso = A_PESO(c.um);
    const q = peso ? c.lordo * c.gu / 1000 * f : c.lordo * f;
    const unita = peso ? (canUm(c.um) === "LT" ? "lt" : "kg") : contaTxt(c.um);
    if (c.problema) acc.avvisi.push(nome + dove + ": " + c.problema);
    /* una quantita' a zero (ingrediente senza quantita' scritta) o non numerica non e' una riga da comprare: il server rifiuterebbe TUTTA la lista per colpa sua */
    if (!(q > 0) || !isFinite(q)) {
      /* la riga RESTA in lista, evidenziata, con la quantita' da compilare (minimo scrivibile 0,001, vedi genera() in views_servizio.js) */
      acc.problemi.push(nome + dove + ": quantità mancante nella distinta. È in lista, in giallo: scrivi tu la quantità");
      acc.righe.push({ descrizione: rg.t === "acq" ? rg.desc : (rg.nome || nome), fornitore: rg.t === "acq" ? rg.forn : "", unita, quantita: 0, costo: null, per: "⚠ quantità mancante nella distinta · " + per + dove, mancante: true });
      nodo({ nome: rg.t === "acq" ? rg.desc : (rg.nome || nome), fornitore: rg.t === "acq" ? rg.forn : "", q: 0, unita, problema: "quantità mancante nella distinta" });
      continue;
    }
    acc.righe.push({ descrizione: rg.t === "acq" ? rg.desc : (rg.nome || nome), fornitore: rg.t === "acq" ? rg.forn : "", unita, quantita: q,
      costo: c.costo == null ? null : c.costo * f, per });
    nodo({ nome: acc.ricette ? nome : rg.t === "acq" ? rg.desc : (rg.nome || nome), fornitore: rg.t === "acq" ? rg.forn : "", q: acc.ricette ? c.netto * f : q,
      unita: acc.ricette ? uTxt(c.uq) : unita, costo: c.costo == null ? null : c.costo * f });
  }
}
/** La lista della spesa di `porzioni` porzioni (o kg, lt) della distinta `id`, aggiunta ad `acc` ({ righe, problemi, avvisi }). */
function fabbisogno(id, porzioni, per, acc, { perPersone = false } = {}) {
  acc = acc || { righe: [], problemi: [], avvisi: [] };
  const d = acc.ricette ? acc.ricette.get(id) : distintaDi(id);
  if (!d) { acc.problemi.push("la distinta " + id + " non c'è più"); return acc; }
  if (!(porzioni > 0)) return acc;
  // I coperti vengono convertiti solo alla radice. Le sotto-distinte ricevono unità tecniche.
  fabbisognoDi(d, perPersone ? porzioni / personeDi(d) : porzioni, new Set(), acc, per || d.nome, 0);
  return acc;
}
/** L'albero degli ingredienti di `porzioni` porzioni della distinta `id`: [{ nome, preparato, q, unita, fornitore, costo, problema, figli }], fino all'ingrediente (D-311). */
function ingredienti(id, porzioni, { perPersone = false, ricette = null } = {}) {
  const acc = { righe: [], problemi: [], avvisi: [], albero: [], ricette };
  fabbisogno(id, porzioni, null, acc, { perPersone });
  return acc.albero;
}
/* I prezzi delle fatture: una unita' o un peso scelti a mano in Articoli dopo l'ultima apertura cambierebbero la lista, quindi l'indice si rifa' a ogni generazione. */
const rifaiIndice = () => { IDX = null; };
/* Una sola conversione per anteprima, spesa e stampa. Per le portate a porzioni il
 * lotto della ricetta copre resa tecnica × PAX per porzione; per kg/l/pz vale la quota per coperto. */
function misuraServizio(id, coperti, r, ricette) {
  const d = ricette ? ricette.get(id) : distintaDi(id);
  if (!d) return null;
  const um = umResa(d), resa = resaDi(d), pax = um === "PORZ" ? (r.pax || personeDi(d)) : null;
  const q = pax ? (r.pax ? 1 : r.q || 1) * coperti / pax : (r.q || 1) * coperti;
  return { q, um, pax, resa, fattore: q / resa };
}
/* Solo i riferimenti diretti a distinte: gli ingredienti non sono portate e non
 * vanno mostrati qui. Nessuna nuova riga d'ordine: la composizione resta nella ricetta. */
function portateServizio(id, fattore, ricette) {
  const leggi = ricette ? k => ricette.get(Number(k)) : distintaDi;
  const d = leggi(id);
  const visti = new Set([id]);
  return (d?.righe || []).filter(r => r.t === "dis").map(r => {
    const sub = leggi(r.id), nome = r.nome || sub?.nome || "Distinta collegata";
    if (!sub || visti.has(sub.id)) return { nome, problema: !sub ? "Distinta non disponibile" : "Riferimento circolare" };
    const c = costoRiga(r, visti, null, new Map([[sub.id, sub]]));
    const um = umResa(sub), pax = um === "PORZ" ? personeDi(sub) : null;
    const paxRigaImpostati = paxRiga(r) && paxValido(numIt(r.q)) ? numIt(r.q) : null;
    return { id: sub.id, nome, um, resa: resaDi(sub), pax, paxRicetta: pax ? pax * resaDi(sub) : null, paxRiga: paxRigaImpostati,
      q: c.lordo > 0 && c.gu != null ? quantitaPreparato(sub, c.lordo, c.gu, fattore) : null,
      problema: c.lordo > 0 && c.gu != null ? null : c.problema || "Quantità da verificare" };
  });
}
/** Le distinte che si possono mettere in un menu: attive, per gruppo e nome. `pronto` = le ha lette dal server (serve il permesso del Food cost). */
const distinteDelMenu = () => attive().map(d => ({ id: d.id, nome: d.nome, sezione: d.sezione || "", resa: numIt(d.resa) || 1, resa_um: umResa(d), persone: personeDi(d) }))
  .sort((a, b) => (a.sezione || "~").localeCompare(b.sezione || "~", "it") || a.nome.localeCompare(b.nome, "it"));
/** Le distinte lette dal server, una volta (e rilette dopo 30 s): ritorna una promessa. Senza il permesso del Food cost non c'e' niente da leggere. */
function assicuraDistinte(forza = false) {
  if (!PUO) return Promise.resolve(false);
  const R = S.srv;
  if (!forza && R.lista && Date.now() - R.quando < 30000) return Promise.resolve(R.pronto !== false);
  return api("GET").then(j => { R.lista = Array.isArray(j.distinte) ? j.distinte : []; R.pronto = j.pronto !== false; R.quando = Date.now(); return R.pronto; }).catch(() => false);
}
/* SINCRONIA LIVE (D-282). `inModifica`: null = nessuna distinta aperta; true = c'e' qualcosa di non salvato o una ricerca d'ingrediente in corso (il ridisegno la
   butterebbe via); false = distinta aperta ma «pulita» (salvata, nessun campo toccato): si puo' ridisegnare. Fino al 26/11 bastava la distinta aperta
   per fermare ogni aggiornamento di un collega (scarto %, benchmark, prezzi). `dopoScelte`: ridisegnando, le righe della distinta APERTA tengono il valore del
   loro campo (`scartoEff`): si portano al valore ricordato sul server e si riallinea la firma, cosi' la distinta non risulta modificata. */
function sincInModifica() {
  if (!(S.vista === "distinta" && S.ed)) return null;
  if (S.stato.fase === "salvo" || bozzaSporca() || S.nomeSbloccato) return true;
  return !!(S.cerca.aperto || S.cerca.per != null);
}
function sincDopoScelte() {
  const ed = S.ed;
  if (!(S.vista === "distinta" && ed) || sincInModifica() !== false) return;
  let toccato = false;
  for (const r of ed.righe || []) {
    if (r.t !== "acq" || !r.forn || !r.desc) continue;
    const v = M.scartoProdotto(r.desc, r.forn);
    const nuovo = v == null ? "" : inCampo(v);
    if (v != null && String(r.scarto || "") !== nuovo) { r.scarto = nuovo; toccato = true; }
  }
  if (toccato && S.base) S.base.righe = copia(ed.righe);
}
/** Per l'agente vocale (sola lettura): ogni distinta attiva ricalcolata esattamente come la scheda (stessi prezzi, scarti, unita', distinte annidate),
 *  con gli ingredienti. Nessun calcolo qui dentro: e' `calcola`/`costoRiga` della scheda, letti e basta. */
function riepilogoAgente() {
  const distinte = attive().map(d0 => {
    const d = distintaDi(d0.id), c = calcola(d);
    return { id: d.id, nome: d.nome, sezione: d.sezione || "", prezzo: c.prezzo, iva: c.iva, resa: c.resa, um: umResa(d), persone: personeDi(d),
      costo: c.costoCalcolato, fc: c.fc, margine: c.margine, incompleta: !!c.incompleta, problemi: c.problemi,
      righe: c.righe.map((r, i) => { const rg = d.righe[i] || {};
        return { nome: rg.nome || rg.desc || (r.dist && r.dist.nome) || "ingrediente", q: numIt(rg.q), u: r.uq || rg.u || null, scarto: scartoEff(rg), p: r.p, um: r.um,
          data: r.d || null, manuale: !!r.manuale, costo: r.costo, problema: r.problema || null, avviso: r.avviso || null }; }) };
  });
  return { distinte, media: mediaMenu() };
}
window.MEDUZA_FOODCOST = { riepilogoAgente, ingredienti, misuraServizio, portateServizio, personeDi: id => { const d = (lista() || []).find(x => x.id === id); return d ? personeDi(d) : 1; }, rileggi: () => { if (el("fc-root")) carica(true); }, fabbisogno, rifaiIndice, inModifica: sincInModifica, dopoScelte: sincDopoScelte, primaDiUscire: consentiUscita, distinteDelMenu, assicuraDistinte, puo: () => !!PUO };
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
/* Lasciando il Food cost per un'altra scheda: ricerca azzerata e TUTTI i gruppi richiusi (12/11): ogni visita riparte con i gruppi chiusi. */
window.MEDUZA_RICERCHE.foodcost = () => { S.q = ""; S.cerca.q = ""; S.aperti.clear(); S.chiusiQ = new Set(); };
V.foodcost = function () {
  if (!PUO) return { html: "<div class='card' style='padding:24px'>Il tuo livello non ha il permesso «Food cost — distinte».</div>" };
  IDX = null;                // le unita' possono essere cambiate in Articoli: si rilegge entrando
  return { html: "<div id='fc-root'></div>", after: function () {
    const root = el("fc-root");
    if (!root) return;
    aggancia(root);
    dipingi();
    carica(false);
  }};
};

/* un gruppo scelto che non c'e' piu' (rinominato altrove, svuotato, cancellato): si torna a tutti */
function doveValido() {
  if (S.dove !== "*" && !attive().some(d => chiaveGruppo(d.sezione) === S.dove) && !(S.srv.vuoti || []).some(v => v.chiave === S.dove)) S.dove = "*";
}
function dipingi() {
  const root = el("fc-root");
  if (!root) return;
  /* dentro una distinta la scelta del periodo non serve (l'andamento parte dalla sua creazione): la barra si spegne; fuori torna. views2.js la
     rimette a ogni cambio di scheda. */
  const pb = document.getElementById("perbox");
  if (pb) pb.style.display = S.vista === "distinta" && S.ed ? "none" : "";
  root.innerHTML = S.vista === "distinta" && S.ed ? htmlEditor() : htmlElenco();
  if (S.vista === "distinta" && S.ed) { dipingiRighe(); dipingiCalcoli(); dipingiStorico(); dipingiStato(); dipingiSug(); }
  else { window.removeEventListener("beforeunload", avvisaChiusura); dipingiRincari(); dipingiKpi(); dipingiLista(); dipingiImporta(); dipingiArchivio(); }
  misuraFisso();
}

/* ------------------------------------------------------------------ elenco */
function htmlElenco() {
  const R = S.srv, dd = attive();
  let h = "";
  if (!R.pronto) h += "<div class='note'>Il salvataggio delle distinte si attiva con l'aggiornamento del database. "
    + "Intanto il calcolo funziona: la distinta che scrivi resta in questo browser.</div>";
  if (R.errore) h += "<div class='note'>✗ Le distinte salvate non si leggono: " + esc(R.errore)
    + " <button type='button' class='btn fc-mini' data-fc='ricarica'>Riprova</button></div>";
  if (S.msg) h += "<div class='fc-msg " + (S.msg.ok ? "up" : "dn") + "'>" + (S.msg.ok ? "✓ " : "✗ ") + esc(S.msg.testo) + "</div>";

  if (!dd.length && !S.imp) {
    /* Le due strade, e nient'altro: e' la prima cosa che si fa qui. */
    return h + (R.caricando && !R.lista ? "<div class='card' style='padding:24px'><div class='spinner'></div></div>"
      : "<div class='fc-vie'>"
      + "<button type='button' class='card fc-via' data-fc='importa'><b>Importa dal foglio Excel</b>"
      + "<span>Carichi il file (o incolli le celle) e ogni ricetta diventa una distinta: INGREDIENTI, COSTO / KG O PEZZO, "
      + "SCARTO %, GRAMMI PER PORZIONE e PREZZO VENDITA, come nel foglio.</span></button>"
      + "<button type='button' class='card fc-via' data-fc='nuova'><b>Crea una distinta qui</b>"
      + "<span>Scrivi il nome del piatto, aggiungi i prodotti che compri (prodotto e fornitore) con la quantità: "
      + "il food cost si calcola mentre scrivi.</span></button></div>") + "<div id='fc-archivio'></div>";
  }

  doveValido();
  if (dd.length) h += "<div id='fc-kpi'>" + kpiHtml() + "</div><div id='fc-rincari'></div>";
  /* D-186: ferme restano SOLO la barra di ricerca e i nomi delle colonne (i riquadri scorrono): la barra e' qui, sola, e la tabella
     sta nel riquadro sotto */
  h += barraRicerca() + (S.nuovoGr ? formGruppoNuovo() : "") + "<div class='card fc-blocco'><div id='fc-imp'></div><div id='fc-lista'></div></div><div id='fc-archivio'></div>";
  return h;
}
/* I RIQUADRI IN ALTO SEGUONO I GRUPPI SPUNTATI (Walter, 16/11: «adattare i risultati alla riga in alto, che non deve piu' contenere sempre tutti i dati ma solo
   quelli selezionati; tutti, quando non viene selezionato nulla»). Con uno o piu' flag «lista» contano le distinte di quei gruppi; senza flag, quelle del gruppo
   scelto in «Solo in…» (09/11) o, se non c'e', tutto il menu. Il benchmark e' uno solo per il menu; ogni distinta si confronta con quello del suo gruppo. */
function gruppiRiquadri() {
  const k = [...S.lista].filter(x => gruppiElenco().some(g => g.k === x));
  return k;
}
function kpiHtml() {
  const dd = attive();
  if (!dd.length) return "";
  const sel = gruppiRiquadri();
  const vis = sel.length ? dd.filter(d => sel.indexOf(chiaveGruppo(d.sezione)) >= 0)
    : S.dove === "*" ? dd : dd.filter(d => chiaveGruppo(d.sezione) === S.dove);
  const cc = vis.map(d => ({ d, c: calcola(d) }));
  const mm = mediaMenu(vis), b = benchmarkMenu();
  /* ogni distinta si confronta col benchmark del SUO gruppo (12/11), se ce l'ha, altrimenti con quello del menu */
  const sopra = cc.filter(x => { const bx = benchmark(chiaveGruppo(x.d.sezione)); return bx != null && x.c.fc != null && r2(x.c.fc) > bx; }).length;
  const haBenchmark = b != null || Object.keys(S.srv.benchG || {}).length > 0;
  const daFare = cc.filter(daCompletare).length;
  const nGr = new Set(dd.map(d => chiaveGruppo(d.sezione)).filter(Boolean)).size;
  const nomiG = sel.length ? gruppiElenco().filter(g => sel.indexOf(g.k) >= 0).map(g => g.k ? conPizza(g.nome) : "Senza gruppo")
    : S.dove !== "*" ? gruppiElenco().filter(g => g.k === S.dove).map(g => g.k ? conPizza(g.nome) : "Senza gruppo") : [];
  const filtrato = nomiG.length > 0;
  const card = V._card;
  return (sel.length ? "<div class='fc-sub fc-kpi-sel'>I riquadri contano solo i gruppi spuntati: <b>" + nomiG.map(esc).join(", ") + "</b> "
      + "<button type='button' class='fc-link' data-fc='lista-svuota'>mostra tutti</button></div>" : "")
    + "<div class='grid fc-k5 fc-k5-mini'>"
    + card("Distinte", M.num(vis.length), "<span class='fl'>" + M.num(mm.n) + " con prezzo di vendita"
      + (filtrato ? " · su " + M.num(dd.length) + " in tutto" : nGr ? " · " + M.num(nGr) + (nGr === 1 ? " gruppo" : " gruppi") : "") + "</span>")
    + card("Food cost medio", mm.valore == null ? "—" : M.pct(mm.valore, 2),
      "<span class='fl'>" + (mm.n ? "media dei " + M.num(mm.n) + " piatti col prezzo" : "nessun piatto col prezzo") + (filtrato ? (sel.length > 1 ? " dei gruppi scelti" : " del gruppo") : "") + "</span>")
    + cardBenchmark(mm)
    + card("Sopra il benchmark", !haBenchmark ? "—" : M.num(sopra), !haBenchmark ? "<span class='fl'>scegli prima il benchmark</span>" : "")
    + cardDaCompletare(daFare)
    + "</div>";
}
/* Ridisegna solo i riquadri in alto (un flag «lista» e' cambiato): niente ridisegno dell'elenco, il cursore e le righe aperte restano */
function dipingiKpi() {
  const box = el("fc-kpi");
  if (box) { box.innerHTML = kpiHtml(); misuraFisso(); }
}
/* L'altezza della barra ferma: i nomi delle colonne si agganciano subito sotto di lei (`--fc-barra-h`, come `--ft-kpi-h` in Fatture).
   Sotto gli 860px la barra non e' ferma e le colonne non si vedono (schedine): 0. */
function misuraFisso() {
  const f = document.querySelector("#fc-root .fc-fisso");
  const largo = window.matchMedia ? window.matchMedia("(min-width:861px)").matches : false;
  const px = f && largo ? f.offsetHeight + "px" : "0px";
  if (document.documentElement.style.getPropertyValue("--fc-barra-h") !== px) document.documentElement.style.setProperty("--fc-barra-h", px);
  /* i 5 riquadri della home restano fermi in alto: la barra di ricerca e le colonne si agganciano sotto di loro */
  const kp = document.getElementById("fc-kpi");
  const kh = kp && largo ? kp.offsetHeight + "px" : "0px";
  if (document.documentElement.style.getPropertyValue("--fc-kpi-h") !== kh) document.documentElement.style.setProperty("--fc-kpi-h", kh);
}
/* Una distinta da completare: senza ingredienti, o con un ingrediente senza costo o senza quantità (D-185: la lista si apre da qui) */
const daCompletare = x => x.c.incompleta || !x.d.righe.length;
/* Il riquadro «Da completare» (D-185): cliccabile. Con qualcosa da fare e' un tasto che filtra l'elenco sulle sole distinte con un
   problema e dice, per ognuna, quale ingrediente e perche'; senza, e' un riquadro come gli altri. */
function cardDaCompletare(n) {
  if (!n) return V._card("Da completare", "0", "<span class='fl'>tutte complete</span>");
  const on = S.solo === "completare";
  return "<button type='button' class='card kpi fc-bench fc-completa" + (on ? " fc-completa-on" : "") + "' data-fc='solo-completare' aria-pressed='" + (on ? "true" : "false") + "'"
    + " title='" + (on ? "Torna a tutte le distinte" : "Mostra solo le distinte da completare e dove sono i problemi") + "'>"
    + "<div class='lab'>Da completare</div><div class='val'>" + M.num(n) + "</div><div class='dl'><span class='dn'>manca un costo o la quantità</span> · "
    + "<span class='fc-link-t'>" + (on ? "clic per tornare a tutte" : "clic per vedere dove") + "</span></div></button>";
}
/* La barra di ricerca e dei pulsanti dell'elenco: ferma in alto con i riquadri (D-185) */
function barraRicerca() {
  return "<div class='fc-fisso'><div class='fc-barra'>"
    /* CREA ▸ DISTINTA | GRUPPO (Walter, 12/11): un solo pulsante, due cose da creare */
    + "<details class='fc-crea' id='fc-crea'><summary class='btn fc-pri' aria-haspopup='true'>+ Crea</summary>"
    + "<div class='fc-crea-m' role='menu'>"
    + "<button type='button' role='menuitem' data-fc='nuova'><b>Distinta</b><span>un piatto con i suoi ingredienti</span></button>"
    + "<button type='button' role='menuitem' data-fc='gruppo-nuovo'><b>Gruppo</b><span>una categoria per raccogliere le distinte (Pizze, Antipasti…)</span></button>"
    + "</div></details>"
    + "<button type='button' class='btn' data-fc='importa'>Importa dal foglio Excel</button>"
    + "<input type='text' id='fc-q' placeholder='Cerca piatto, gruppo o ingrediente…' autocomplete='off' value='" + esc(S.q) + "'>"
    /* la ricerca vale in tutti i gruppi o in uno solo (D-121) */
    + (gruppiElenco().length > 1 ? "<select id='fc-dove' class='fc-dove' aria-label='Dove cercare'>"
      + "<option value='*'" + (S.dove === "*" ? " selected" : "") + ">In tutti i gruppi</option>"
      + gruppiElenco().map(g => "<option value='g:" + esc(g.k) + "'" + (S.dove === g.k ? " selected" : "") + ">Solo in "
        + esc(g.k ? g.nome : "Senza gruppo") + "</option>").join("") + "</select>" : "")
    /* sul telefono le intestazioni della tabella non si vedono: l'ordine si sceglie da qui */
    + "<select id='fc-ord-m' class='fc-ord-m' aria-label='Ordina per'>" + COLONNE.map(([k, lab]) =>
      [[k === "nome" ? 1 : -1], [k === "nome" ? -1 : 1]].map(([dir]) => "<option value='" + k + ":" + dir + "'"
        + (S.ord.k === k && S.ord.dir === dir ? " selected" : "") + ">" + esc(lab) + (k === "nome" ? (dir === 1 ? " A→Z" : " Z→A")
        : dir === -1 ? " dal più alto" : " dal più basso") + "</option>").join("")).join("") + "</select>"
    + "</div></div>";
}

/* La scheda del benchmark (D-123): un clic la apre, si scrive il food cost di riferimento (o si prende la
   media di oggi come proposta), «Salva». Vale per tutto il menu e per tutti i dispositivi. */
function cardBenchmark(mm) {
  const b = benchmarkMenu(), R = S.srv, E = S.bed;
  if (E) return "<div class='card kpi fc-bench fc-bench-on'><div class='lab'>Benchmark</div>"
    + "<div class='fc-bench-f'><input type='text' id='fc-bench-in' inputmode='decimal' autocomplete='off' placeholder='es. 28,00'"
    + " aria-label='Benchmark del food cost, in percentuale' value='" + esc(E.testo) + "'> %</div>"
    + "<div class='fc-bench-az'><button type='button' class='btn fc-salva' data-fc='bench-salva'" + (E.corso ? " disabled" : "") + ">"
    + (E.corso ? "Salvo…" : "Salva") + "</button>"
    + (mm.valore != null ? "<button type='button' class='btn fc-mini' data-fc='bench-media' title='Scrive nel campo la media di oggi; si salva con «Salva»'>"
      + "la media: " + M.pct(r2(mm.valore), 2) + "</button>" : "")
    + (b != null ? "<button type='button' class='btn fc-mini' data-fc='bench-togli'>Togli</button>" : "")
    + "<button type='button' class='btn fc-mini' data-fc='bench-annulla'>Annulla</button></div>"
    + (E.errore ? "<div class='fc-sub dn'>✗ " + esc(E.errore) + "</div>" : "") + "</div>";
  return "<button type='button' class='card kpi fc-bench' data-fc='bench-apri'" + (R.benchPronto ? "" : " disabled")
    + " title='" + (b == null ? "Clic per scegliere il benchmark" : "Clic per cambiare il benchmark") + "'>"
    + "<div class='lab'>Benchmark</div><div class='val'>" + (b == null ? "—" : M.pct(b, 2)) + "</div><div class='dl'>"
    + (!R.benchPronto ? "<span class='fl'>si sceglie dopo l'aggiornamento del database</span>"
      : b == null ? "<span class='fc-link-t'>non scelto: clic per sceglierlo</span>"
      : "<span class='fl'>scelto · clic per cambiarlo</span>")
    + "</div></button>";
}
function salvaBenchmark(valore) {
  const E = S.bed;
  if (!E || E.corso) return;
  let fc = null;
  if (valore !== null) {
    const v = numIt(E.testo);
    if (v == null || !(v > 0 && v <= 100)) { E.errore = "scrivi un food cost fra 0 e 100 (es. 28,50)"; dipingi(); return; }
    fc = r2(v);
  }
  E.corso = true; E.errore = null;
  dipingi();
  return api("POST", "", { azione: "benchmark", fc }).then(j => {
    S.srv.bench = j.benchmark && j.benchmark.fc > 0 ? j.benchmark : null;
    S.bed = null;
    S.msg = { ok: true, testo: fc == null ? "Benchmark tolto." : "Benchmark: " + M.pct(fc, 2) + "." };
  }).catch(e => { if (S.bed === E) { E.corso = false; E.errore = e.message; } })
    .then(() => dipingi());
}
/* IL BENCHMARK DI UN GRUPPO (12/11): lo stesso invio del benchmark del menu, col campo \`gruppo\`. */
function salvaBenchGruppo(valore) {
  const E = S.bg;
  if (!E || E.corso) return;
  let fc = null;
  if (valore !== null) {
    const v = numIt(E.testo);
    if (v == null || !(v > 0 && v <= 100)) { E.errore = "scrivi un food cost fra 0 e 100 (es. 28,50)"; dipingiLista(); const i = el("fc-bg-in"); if (i) i.focus(); return; }
    fc = r2(v);
  }
  E.corso = true; E.errore = null;
  dipingiLista();
  const k = E.k;
  return api("POST", "", { azione: "benchmark", gruppo: k, fc }).then(j => {
    if (!S.srv.benchG) S.srv.benchG = {};
    if (j.benchmark && j.benchmark.fc > 0) S.srv.benchG[k] = j.benchmark; else delete S.srv.benchG[k];
    S.bg = null;
    S.msg = { ok: true, testo: fc == null ? "Benchmark del gruppo tolto: torna quello del menu." : "Benchmark del gruppo: " + M.pct(fc, 2) + "." };
  }).catch(e => { if (S.bg === E) { E.corso = false; E.errore = e.message; } })
    .then(() => dipingi());
}
/* CREARE UN GRUPPO (12/11): si scrive il nome (e volendo l'emoji) e nasce vuoto, pronto per ricevere distinte. */
function formGruppoNuovo() {
  const N = S.nuovoGr;
  return "<div class='fc-rin card fc-gn'><div class='fc-rin-r'>"
    + "<label for='fc-gn-n'><b>Nuovo gruppo</b></label>"
    + "<input type='text' id='fc-gn-n' maxlength='" + MAX_GRUPPO + "' autocomplete='off' placeholder='Nome del gruppo (es. Antipasti)' value='" + esc(N.nome) + "'>"
    + "<button type='button' class='btn fc-pri fc-mini' data-fc='gn-salva'" + (N.corso ? " disabled" : "") + ">" + (N.corso ? "Creo…" : "Crea il gruppo") + "</button>"
    + "<button type='button' class='btn fc-mini' data-fc='gn-annulla'>Annulla</button></div>"
    + (S.srv.gruppiPronto ? "" : "<div class='fc-sub dn'>I gruppi senza distinte si attivano dopo l’aggiornamento del database: per ora un gruppo nasce con la sua prima distinta.</div>")
    + (N.errore ? "<div class='fc-sub dn'>✗ " + esc(N.errore) + "</div>" : "") + "</div>";
}
function creaGruppo() {
  const N = S.nuovoGr;
  if (!N || N.corso) return;
  const nome = pulisciGruppo(N.nome);
  if (!chiaveGruppo(nome)) { N.errore = "scrivi il nome del gruppo"; dipingi(); const i = el("fc-gn-n"); if (i) i.focus(); return; }
  if (nome.length > MAX_GRUPPO) { N.errore = "il nome è troppo lungo (massimo " + MAX_GRUPPO + " caratteri)"; dipingi(); return; }
  const k = chiaveGruppo(nome);
  if (gruppiElenco().some(g => g.k === k)) { N.errore = "il gruppo «" + nomeGruppo(nome) + "» c’è già"; dipingi(); const i = el("fc-gn-n"); if (i) i.focus(); return; }
  N.corso = true; N.errore = null;
  dipingi();
  return api("POST", "", { azione: "gruppo-nuovo", nome: conPizza(nome) }).then(j => {
    S.srv.vuoti = Array.isArray(j.gruppi_vuoti) ? j.gruppi_vuoti : S.srv.vuoti;
    S.srv.gruppiPronto = true;
    S.aperti.add(k);
    S.nuovoGr = null;
    S.msg = { ok: true, testo: "Gruppo «" + conPizza(nome) + "» creato. Ora puoi creare le distinte al suo interno, o spostarcele." };
  }).catch(e => {
    if (e.status === 503) S.srv.gruppiPronto = false;
    if (S.nuovoGr === N) { N.corso = false; N.errore = e.message; }
  }).then(() => dipingi());
}
/* I gruppi che ci sono, A→Z per nome (senza emoji), «Senza gruppo» in fondo, ciascuno con la sua scrittura. */
function gruppiElenco() {
  const m = new Map();
  for (const d of attive()) {
    const k = chiaveGruppo(d.sezione);
    if (!m.has(k)) m.set(k, { k, nome: gruppoCanonico(d.sezione) || "" });
  }
  /* i gruppi creati e ancora vuoti (12/11) si scelgono come gli altri: per cercare, per spostarci una distinta, per aprirli */
  for (const v of S.srv.vuoti || []) if (v && v.chiave && !m.has(v.chiave)) m.set(v.chiave, { k: v.chiave, nome: conPizza(v.nome), vuoto: true });
  return [...m.values()].sort((a, b) => (a.k === "") - (b.k === "") || a.k.localeCompare(b.k, "it"));
}
function salvaLista() { try { localStorage.setItem(K_LISTA, JSON.stringify([...S.lista])); } catch (e) {} }
/* UN GRUPPO SENZA DISTINTE (12/11): creato con «Crea ▸ Gruppo» e ancora vuoto. Esiste solo se la distinta non lo nomina gia'. */
const gruppiVuoti = () => (S.srv.vuoti || []).filter(v => v && v.chiave && !attive().some(d => chiaveGruppo(d.sezione) === v.chiave));
/* L'ordine dentro ogni gruppo: la colonna scelta, i vuoti sempre in fondo, a parita' A→Z. */
function ordina(rr) {
  const col = COLONNE.find(c => c[0] === S.ord.k) || COLONNE[4], dir = S.ord.dir;
  return rr.sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null || vb == null) return (va == null) - (vb == null) || a.d.nome.localeCompare(b.d.nome, "it");
    const c = typeof va === "string" ? va.localeCompare(vb, "it") : va - vb;
    return c * dir || a.d.nome.localeCompare(b.d.nome, "it");
  });
}
const CESTINO = "<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>"
  + "<path d='M3 6h18'/><path d='M8 6V4h8v2'/><path d='M19 6l-1 14H6L5 6'/><path d='M10 11v6'/><path d='M14 11v6'/></svg>";

/* IL BENCHMARK DI UN GRUPPO, modificabile a mano nella riga del gruppo (12/11). Chiuso: «Benchmark 28,00% · cambia» (o «uguale al menu» / «scegli»).
   Aperto: un campo e Salva / Togli / Annulla. Senza benchmark proprio il gruppo usa quello di tutto il menu, e lo dice. */
function benchGruppoHtml(k, proprio, effettivo) {
  const E = S.bg && S.bg.k === k ? S.bg : null, R = S.srv;
  if (E) return "<div class='fc-bg fc-bg-on'><label for='fc-bg-in'>Benchmark del gruppo</label>"
    + "<input type='text' id='fc-bg-in' inputmode='decimal' autocomplete='off' placeholder='es. 28,00' aria-label='Benchmark del food cost di questo gruppo, in percentuale' value='" + esc(E.testo) + "'> %"
    + "<button type='button' class='btn fc-salva' data-fc='bg-salva'" + (E.corso ? " disabled" : "") + ">" + (E.corso ? "Salvo…" : "Salva") + "</button>"
    + (proprio != null ? "<button type='button' class='btn fc-mini' data-fc='bg-togli' title='Il gruppo torna a usare il benchmark di tutto il menu'>Togli</button>" : "")
    + "<button type='button' class='btn fc-mini' data-fc='bg-annulla'>Annulla</button>"
    + (E.errore ? "<span class='fc-sub dn'>✗ " + esc(E.errore) + "</span>" : "") + "</div>";
  return "<div class='fc-bg'><span class='fl'>Benchmark</span> "
    + (proprio != null ? "<b>" + M.pct(proprio, 2) + "</b>" : effettivo != null ? "<span class='fl'>" + M.pct(effettivo, 2) + " (quello del menu)</span>" : "<span class='fl'>non scelto</span>")
    + " <button type='button' class='fc-link' data-fc='bg-apri' data-k='" + esc(k) + "'" + (R.benchPronto ? "" : " disabled")
    + " title='Scrivi a mano il food cost di riferimento di questo gruppo'>" + (proprio != null ? "cambia" : "scegli") + "</button></div>";
}
function dipingiLista() {
  const box = el("fc-lista");
  if (!box) return;
  const parole = piega(S.q).split(/\s+/).filter(Boolean);
  doveValido();
  /* mentre si cerca (o si guarda un gruppo solo) i gruppi si vedono aperti; chiuderne uno vale per questa
     ricerca. Altrimenti (12/11) sono TUTTI CHIUSI e si apre solo quello che si clicca: aprirne uno non chiude gli altri */
  const cercando = !!parole.length || S.dove !== "*";
  const soloC = S.solo === "completare";
  const cc = attive().filter(d => S.dove === "*" || chiaveGruppo(d.sezione) === S.dove).map(d => ({ d, c: calcola(d),
    q: piega([d.nome, d.sezione].concat((d.righe || []).map(r => [r.nome, r.desc, r.forn].join(" "))).join(" ")) }))
    .filter(x => parole.every(p => x.q.indexOf(p) >= 0))
    .filter(x => !soloC || daCompletare(x));
  /* la striscia del filtro: dice che si vedono solo le distinte da completare e lo toglie */
  const nota = soloC ? "<div class='fc-solo'><span><b>Solo le distinte da completare</b> · per ognuna, sotto il nome, l'ingrediente e cosa manca. "
    + "Un clic sulla distinta la apre.</span><button type='button' class='btn fc-mini' data-fc='solo-completare'>Mostra tutte</button></div>" : "";
  /* i gruppi creati e ancora vuoti si vedono anche senza distinte: sono il punto da cui si comincia (12/11) */
  const vuotiVisibili = gruppiVuoti().filter(v => (S.dove === "*" || S.dove === v.chiave) && !soloC && !parole.length);
  if (!cc.length && !vuotiVisibili.length) { box.innerHTML = nota + (attive().length ? "<div class='sd' style='margin:10px 0'>" + (soloC ? "Nessuna distinta da completare" + (parole.length || S.dove !== "*" ? " con questa ricerca" : "") + "."
    : "Nessuna distinta corrisponde alla ricerca"
    + (S.dove !== "*" ? " in questo gruppo" : "") + ".</div>") : ""); return; }
  /* PER GRUPPO (D-120): il titolo del foglio Excel (PIZZE, ANTIPASTI…). Gruppi A→Z, «Senza gruppo» in
     fondo; il conto delle distinte e' sul gruppo intero, anche con una ricerca attiva: e' quello che il
     cestino cancella. */
  const tutti = new Map();
  for (const d of attive()) { const k = chiaveGruppo(d.sezione); tutti.set(k, (tutti.get(k) || 0) + 1); }
  const gruppi = new Map();
  for (const x of cc) {
    const k = chiaveGruppo(x.d.sezione);
    let g = gruppi.get(k);
    if (!g) gruppi.set(k, g = { k, nome: String(x.d.sezione || "").trim().replace(/\s+/g, " "), rr: [] });
    g.rr.push(x);
  }
  for (const v of vuotiVisibili) if (!gruppi.has(v.chiave)) gruppi.set(v.chiave, { k: v.chiave, nome: v.nome, rr: [], vuoto: true });
  const gg = [...gruppi.values()].sort((a, b) => (a.k === "") - (b.k === "") || a.k.localeCompare(b.k, "it"));
  const th = COLONNE.map(([k, lab]) => {
    const on = S.ord.k === k;
    return "<th data-lab='" + esc(lab) + "'" + (on ? " aria-sort='" + (S.ord.dir === 1 ? "ascending" : "descending") + "'" : "") + ">"
      + "<button type='button' class='fc-ord" + (on ? " on" : "") + "' data-fc='ordina' data-k='" + k + "' title='Ordina per " + esc(lab.toLowerCase()) + "'>"
      + esc(lab) + "<span class='fc-fr' aria-hidden='true'>" + (on ? (S.ord.dir === 1 ? "▲" : "▼") : "↕") + "</span></button></th>";
  }).join("");
  let corpo = "";
  for (const g of gg) {
    const fcG = g.rr.map(x => x.c.fc).filter(v => v != null);
    const n = g.vuoto ? 0 : tutti.get(g.k) || g.rr.length;
    const bG = benchmarkGruppo(g.k), bEff = benchmark(g.k);
    const titolo = g.k ? conPizza(g.nome) : "Senza gruppo";
    const inCambio = S.rin && chiaveGruppo(S.rin.da) === g.k;
    /* chiuso = solo l'intestazione (D-121); con una ricerca o con «Solo in» il gruppo si vede aperto, e
       quando si smette torna com'era */
    const chiuso = cercando ? S.chiusiQ.has(g.k) : !S.aperti.has(g.k);
    corpo += "<tr class='fc-grp" + (chiuso ? " fc-chiuso" : "") + "'><td colspan='" + COLONNE.length + "' data-lab=''><div class='fc-grp-r'>"
      + (inCambio ? formGruppo() : (g.k ? "<label class='fc-lista-c' title='Mostra nei riquadri in alto solo i gruppi spuntati'><input type='checkbox' data-fc-lista='" + esc(g.k) + "'" + (S.lista.has(g.k) ? " checked" : "")
        + " aria-label='Mostra " + esc(titolo) + " nei riquadri in alto'><span>lista</span></label>" : "")
      + "<button type='button' class='fc-grp-t' data-fc='gruppo-apri' data-k='" + esc(g.k) + "'"
      + " aria-expanded='" + (chiuso ? "false" : "true") + "' title='" + (chiuso ? "Apri" : "Chiudi") + " il gruppo'>"
      + "<span class='fc-chev' aria-hidden='true'></span><b>" + esc(titolo) + "</b><span class='fc-sub'>"
      + (g.vuoto ? "nessuna distinta ancora" : parole.length ? M.num(g.rr.length) + (g.rr.length === 1 ? " trovata su " : " trovate su ") + M.num(n) : M.num(n) + (n === 1 ? " distinta" : " distinte"))
      + (fcG.length ? " · food cost medio " + M.pct(fcG.reduce((s, v) => s + v, 0) / fcG.length, 1) : "") + "</span></button>"
      + "<span class='fc-grp-az'><button type='button' class='fc-ico' data-fc='rinomina-gruppo' data-g='" + esc(g.nome) + "'"
      + " title='" + (g.k ? "Cambia nome ed emoji del gruppo «" + esc(titolo) + "»" : "Dai un gruppo a queste distinte") + "'"
      + " aria-label='" + (g.k ? "Cambia nome ed emoji del gruppo " + esc(titolo) : "Dai un gruppo alle distinte senza gruppo") + "'>" + MATITA + "</button>"
      + "<button type='button' class='fc-ico fc-cestino' data-fc='elimina-gruppo' data-g='" + esc(g.nome) + "'"
      + " title='Elimina il gruppo «" + esc(titolo) + "» e le sue " + M.num(n) + " distinte'"
      + " aria-label='Elimina il gruppo " + esc(titolo) + "'>" + CESTINO + "</button></span>") + "</div>"
      + (g.k ? benchGruppoHtml(g.k, bG, bEff) : "") + "</td></tr>";
    if (chiuso) continue;
    for (const { d, c } of ordina(g.rr)) {
      corpo += "<tr data-fc='apri' data-id='" + d.id + "' class='" + classeDistinta(d.id) + "' tabindex='0'>"
        + "<td data-lab='Distinta'><b>" + esc(d.nome) + "</b>"
        + "<button type='button' class='fc-ico fc-sposta' data-fc='sposta-apri' data-id='" + d.id + "' title='Sposta «" + esc(d.nome) + "» in un altro gruppo, o in uno nuovo'"
        + " aria-label='Sposta " + esc(d.nome) + " in un altro gruppo'>📂</button>"
        + (c.incompleta || !d.righe.length ? " <span class='pill m' title='" + esc(c.problemi ? c.problemi + " ingredienti senza costo o quantità" : "da completare") + "'>da completare</span>" : "")
        + (soloC ? problemiDi(d, c) : "")
        + "<span class='fc-sub'>" + M.num(d.righe.length) + (d.righe.length === 1 ? " ingrediente" : " ingredienti")
        + (d.resa !== 1 || d.resa_um !== "PORZ" ? " · ricetta per " + esc(resaTxt(d.resa, d.resa_um)) : "") + "</span>"
        + (S.sposta && S.sposta.id === d.id ? formSposta() : "") + "</td>"
        + "<td data-lab='Costo ricetta'>" + (c.costoCalcolato == null ? "—" : eur2(c.costoCalcolato) + " " + esc(baseCalcolo(d))) + "</td>"
        + "<td data-lab='Prezzo vendita'>" + (c.prezzo == null ? "<span class='fl'>—</span>" : eur2(c.prezzo) + " " + esc(baseCalcolo(d))) + "</td>"
        + "<td data-lab='Moltiplicatore'>" + (c.molt == null ? "—" : M.num(c.molt, 2)) + "</td>"
        + "<td data-lab='Food cost %'>" + pillFc(c.fc, bEff) + "</td></tr>";
    }
  }
  box.innerHTML = nota + "<div class='tw'><table class='rsp fc-tab'><thead><tr>" + th + "</tr></thead><tbody>" + corpo + "</tbody></table></div>";
}
/* Dove sono i problemi di una distinta (D-185): una riga per ingrediente con cosa manca, e se la distinta e' vuota lo dice */
function problemiDi(d, c) {
  if (!d.righe.length) return "<span class='fc-prob'>nessun ingrediente: aprila e aggiungine</span>";
  const li = [];
  d.righe.forEach((rg, i) => {
    const x = c.righe[i];
    if (!x) return;
    const nome = rg.nome || rg.desc || (x.dist && x.dist.nome) || "ingrediente " + (i + 1);
    if (x.problema) li.push("<li><b>" + esc(nome) + "</b>: " + esc(x.problema) + "</li>");
    else if (x.avviso && x.dist) li.push("<li><b>" + esc(nome) + "</b>: " + esc(x.avviso) + "</li>");
  });
  return li.length ? "<ul class='fc-probl'>" + li.join("") + "</ul>" : "";
}
/* SPOSTARE UNA DISTINTA IN UN ALTRO GRUPPO, O IN UNO NUOVO (Walter, 09/11: «inserire e spostare, riorganizzando i food cost in categorie»).
   Il gruppo e' il campo `sezione` della distinta: spostarla e' riscriverlo, con lo stesso salvataggio dell'editor (stessa versione, stesso audit).
   Un gruppo nuovo nasce cosi', scrivendone il nome. Il form sta sotto il nome della distinta; i suoi campi non aprono la distinta. */
function formSposta() {
  const X = S.sposta, gg = gruppiElenco();
  const nuovo = X.g === "__nuovo__";
  return "<div class='fc-sp-form' data-fc='ferma'><label class='fc-sp-l'>Sposta in "
    + "<select id='fc-sp-g' aria-label='Gruppo di destinazione'>"
    + gg.map(g => "<option value='g:" + esc(g.k) + "'" + (X.g === g.k ? " selected" : "") + ">" + esc(g.k ? conPizza(g.nome) : "Senza gruppo") + "</option>").join("")
    + (gg.some(g => g.k === "") ? "" : "<option value='g:'" + (X.g === "" ? " selected" : "") + ">Senza gruppo</option>")
    + "<option value='__nuovo__'" + (nuovo ? " selected" : "") + ">✍️ Nuovo gruppo…</option></select></label>"
    + (nuovo ? " <input type='text' id='fc-sp-n' maxlength='" + MAX_GRUPPO + "' autocomplete='off' placeholder='Nome del nuovo gruppo (es. Primi)' value='" + esc(X.nuovo) + "'>" : "")
    + " <button type='button' class='btn fc-pri fc-mini' data-fc='sposta-salva'" + (X.corso ? " disabled" : "") + ">" + (X.corso ? "Sposto…" : "Sposta") + "</button>"
    + " <button type='button' class='btn fc-mini' data-fc='sposta-annulla'>Annulla</button>"
    + (X.errore ? "<div class='fc-sub dn'>✗ " + esc(X.errore) + "</div>" : "") + "</div>";
}
function spostaApri(id) {
  const d = lista().find(x => x.id === id);
  if (!d) return;
  S.sposta = { id, g: chiaveGruppo(d.sezione), nuovo: "", errore: null, corso: false };
  S.msg = null;
  dipingiLista();
  const sel = el("fc-sp-g");
  if (sel) sel.focus();
}
function spostaSalva() {
  const X = S.sposta;
  if (!X || X.corso) return;
  const d = lista().find(x => x.id === X.id);
  if (!d) { S.sposta = null; dipingiLista(); return; }
  let dest;                                     // il gruppo di arrivo, come si scrive nel campo `sezione`
  if (X.g === "__nuovo__") {
    dest = pulisciGruppo(X.nuovo);
    if (!chiaveGruppo(dest)) { X.errore = "scrivi il nome del nuovo gruppo"; dipingiLista(); return; }
    if (dest.length > MAX_GRUPPO) { X.errore = "il nome è troppo lungo (massimo " + MAX_GRUPPO + " caratteri)"; dipingiLista(); return; }
    dest = gruppoCanonico(dest);                // se esiste gia' (anche con un'altra emoji) si entra in quello
  } else {
    const g = gruppiElenco().find(x => x.k === X.g);
    dest = g ? (g.nome || null) : null;
  }
  if (chiaveGruppo(dest) === chiaveGruppo(d.sezione)) { S.sposta = null; dipingiLista(); return; }
  X.corso = true; X.errore = null;
  dipingiLista();
  const ed = inEditor(d);
  ed.sezione = dest || "";
  return api("POST", "", perServer(ed)).then(j => {
    aggiornaLista(j.distinta);
    S.sposta = null;
    const k = chiaveGruppo(dest);
    S.aperti.add(k);
    S.chiusiQ.delete(k);
    S.msg = { ok: true, testo: "«" + d.nome + "» spostata in " + (k ? "«" + conPizza(dest) + "»" : "«Senza gruppo»") + "." };
  }).catch(e => { if (S.sposta === X) { X.corso = false; X.errore = e.message; } })
    .then(() => dipingi());
}
function cambiaOrdine(k, dir) {
  if (dir == null) dir = S.ord.k === k ? -S.ord.dir : (k === "nome" ? 1 : -1);
  S.ord = { k, dir };
  try { localStorage.setItem(K_ORD, JSON.stringify(S.ord)); } catch (e) {}
  const m = el("fc-ord-m");
  if (m) m.value = k + ":" + dir;
  dipingiLista();
}
const MATITA = "<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>"
  + "<path d='M12 20h9'/><path d='M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z'/></svg>";
/* Nome ed emoji del gruppo (D-120), al posto dell'intestazione: l'emoji si sceglie con un clic, il nome
   si scrive; Invio salva, Esc lascia com'era. Vale per tutte le distinte del gruppo. */
function formGruppo() {
  const R = S.rin;
  return "<div class='fc-rin'><div class='fc-rin-r'>"
    + "<span class='fc-rin-e' aria-hidden='true'>" + esc(R.emoji || "·") + "</span>"
    + "<input type='text' id='fc-rin-n' maxlength='118' autocomplete='off' placeholder='Nome del gruppo (es. Pizze)' value='" + esc(R.nome) + "'>"
    + "<button type='button' class='btn fc-salva' data-fc='rin-salva'" + (R.corso ? " disabled" : "") + ">" + (R.corso ? "Salvo…" : "Salva") + "</button>"
    + "<button type='button' class='btn fc-mini' data-fc='rin-annulla'>Annulla</button></div>"
    + "<div class='fc-emo' role='group' aria-label='Emoji del gruppo'>"
    + "<button type='button' class='fc-emo-b" + (R.emoji ? "" : " on") + "' data-fc='emoji' data-e='' title='Nessuna emoji'>—</button>"
    + EMOJI.map(e => "<button type='button' class='fc-emo-b" + (R.emoji === e ? " on" : "") + "' data-fc='emoji' data-e='" + e + "' aria-label='" + e + "'>" + e + "</button>").join("")
    + "</div>" + (R.errore ? "<div class='fc-sub dn'>✗ " + esc(R.errore) + "</div>" : "") + "</div>";
}
function salvaGruppo() {
  const R = S.rin;
  if (!R || R.corso) return;
  const nome = pulisciGruppo(R.nome).replace(RE_EMO, "");
  if (!nome) { R.errore = "il gruppo ha bisogno di un nome"; dipingiLista(); return; }
  const a = conPizza((R.emoji ? R.emoji + " " : "") + nome);
  R.corso = true; R.errore = null;
  dipingiLista();
  return api("POST", "", { azione: "gruppo", da: R.da, a }).then(j => {
    for (const d of j.distinte || []) aggiornaLista(d);
    /* chiuso e «Solo in» seguono il gruppo col nome nuovo */
    const k0 = chiaveGruppo(R.da), k1 = chiaveGruppo(a);
    if (S.aperti.delete(k0)) S.aperti.add(k1);
    if (S.lista.delete(k0)) { S.lista.add(k1); salvaLista(); }
    if (S.srv.benchG && S.srv.benchG[k0] && !S.srv.benchG[k1]) { S.srv.benchG[k1] = S.srv.benchG[k0]; delete S.srv.benchG[k0]; }
    S.srv.vuoti = (S.srv.vuoti || []).map(v => v.chiave === k0 ? { chiave: k1, nome: a } : v);
    if (S.dove === k0) S.dove = k1;
    S.rin = null;
    S.msg = { ok: true, testo: "Gruppo «" + a + "» salvato." };
    dipingi();
  }).catch(e => { if (S.rin === R) { R.corso = false; R.errore = e.message; dipingiLista(); } });
}
/* Il cestino del gruppo: tutte le sue distinte, in una volta sola, dopo averlo chiesto. */
function eliminaGruppo(nome) {
  const k = chiaveGruppo(nome), dd = attive().filter(d => chiaveGruppo(d.sezione) === k);
  const vuoto = !dd.length && (S.srv.vuoti || []).some(v => v.chiave === k);      // un gruppo creato e ancora senza distinte (12/11)
  if (!dd.length && !vuoto) return;
  const etich = k ? "«" + nome + "»" : "«Senza gruppo»";
  if (!window.confirm(vuoto ? "Eliminare il gruppo " + etich + "? È vuoto: non ha distinte."
    : "Eliminare il gruppo " + etich + " e le sue " + dd.length + (dd.length === 1 ? " distinta" : " distinte") + "? Non si torna indietro.")) return;
  return api("DELETE", "?gruppo=" + encodeURIComponent(k ? nome : "")).then(j => {
    S.srv.lista = lista().filter(d => d.archiviata || chiaveGruppo(d.sezione) !== k);
    S.aperti.delete(k);
    if (S.lista.delete(k)) salvaLista();
    if (S.srv.benchG) delete S.srv.benchG[k];
    S.srv.vuoti = (S.srv.vuoti || []).filter(v => v.chiave !== k);
    if (S.dove === k) S.dove = "*";
    const n = j && j.cancellate != null ? j.cancellate : dd.length;
    S.msg = { ok: true, testo: vuoto ? "Gruppo " + etich + " eliminato." : "Gruppo " + etich + " eliminato: " + n + (n === 1 ? " distinta." : " distinte.") };
  }).catch(e => { S.msg = { ok: false, testo: "Gruppo " + etich + " non eliminato: " + e.message }; })
    .then(() => dipingi());
}

/* ------------------------------------------------------------------ editor */
const NOMI_BLOCCO = { testata: "dati della distinta", prezzi: "prezzo e IVA", ingredienti: "ingredienti" };
const annullaHtml = blocco => "<button type='button' class='btn fc-annulla' data-fc='annulla-blocco' data-blocco='" + blocco
  + "' aria-label='Annulla modifiche: " + NOMI_BLOCCO[blocco] + "' disabled>Annulla</button>";
function htmlEditor() {
  const ed = S.ed;
  const sezioni = [...new Set(lista().map(d => gruppoCanonico(d.sezione)).filter(Boolean))].sort((a, b) => nomeGruppo(a).localeCompare(nomeGruppo(b), "it"));
  const porzioni = ed.resa_um === "PORZ", fisica = !!ed.resa_um && !porzioni;
  return "<div class='fc-nav'><button type='button' class='btn fc-mini' data-fc='indietro'>← Tutte le distinte</button>"
    + "<span id='fc-stato' class='fc-stato' role='status'></span>"
    + "<button type='button' class='btn fc-salva' id='fc-salva-distinta' data-fc='salva-distinta' aria-label='Salva tutta la distinta' disabled>Salva</button></div>"
    + (ed.archiviata ? "<div class='note fc-arch-n'>In archivio: non conta nell'elenco, nei riquadri né nel confronto col benchmark. <button type='button' class='btn fc-mini fc-pri' data-fc='riattiva'>Riattiva</button></div>" : "")
    + "<div class='card fc-testa'>"
    + "<div class='fc-campo fc-testa-nome'><label class='fc-campo-lab' for='fc-nome'>Nome</label>"
    + "<div class='fc-nome-r'><input type='text' id='fc-nome' class='fc-nome' maxlength='120' autocomplete='off' placeholder='Nome del piatto (es. Pizza margherita)' value='" + esc(ed.nome) + "'" + (nomeModificabile(ed) ? "" : " readonly tabindex='-1'") + ">"
    + "<button type='button' id='fc-nome-matita' class='fc-ico fc-nome-modifica' data-fc='modifica-nome' aria-controls='fc-nome' aria-label='Modifica nome della distinta' title='Modifica nome della distinta'" + (ed.id ? "" : " hidden") + ">" + MATITA + "</button></div></div>"
    + "<div class='fc-testa-r'>"
    + "<label class='fc-campo'><span>Gruppo</span><input type='text' id='fc-sez' list='fc-sezioni' maxlength='120' autocomplete='off' placeholder='es. Pizze' value='" + esc(ed.sezione) + "'></label>"
    + "<datalist id='fc-sezioni'>" + sezioni.map(s => "<option value='" + esc(s) + "'>").join("") + "</datalist>"
    + "<label class='fc-campo'><span>Unità della ricetta</span><select id='fc-resa-um' required>"
    + "<option value='' disabled" + (!ed.resa_um ? " selected" : "") + ">Scegli unità</option>"
    + UNITA_RICETTA.map(([um, nome]) => "<option value='" + um + "'" + (um === ed.resa_um ? " selected" : "") + ">" + nome + "</option>").join("") + "</select></label>"
    + "<label class='fc-campo' id='fc-campo-resa'" + (fisica ? "" : " hidden") + "><span id='fc-resa-fisica-lab'>Quantità da calcolare</span>"
    + "<input type='text' id='fc-resa-fisica' inputmode='decimal' value='" + esc(fisica ? ed.quantita_calcolo : "") + "'></label>"
    + "<label class='fc-campo' id='fc-campo-persone'" + (porzioni ? "" : " hidden") + "><span>Quantità</span>"
    + "<input type='number' id='fc-persone' min='1' max='5000' step='1' inputmode='numeric' required aria-describedby='fc-persone-aiuto' value='" + esc(ed.persone_per_porzione ?? "1") + "'>"
    + "<span class='fc-sub' id='fc-persone-aiuto'>Che condividono una porzione</span></label>"
    + "</div><div class='fc-annulla-testata'>" + annullaHtml("testata") + "</div>"
    + "<details class='fc-resa-tecnica'" + (ed.resa_um ? "" : " hidden") + "><summary>Resa tecnica della preparazione</summary>"
    + "<div class='fc-resa-form'><label class='fc-campo'><span id='fc-resa-lab'>Quantità prodotta</span><input type='text' id='fc-resa' inputmode='decimal' value='" + esc(ed.resa) + "'></label></div>"
    + "<span class='fc-sub'>Serve anche quando usi questa preparazione come ingrediente in un’altra distinta.</span></details></div>"

    /* D-170: l'andamento del food cost sta SOPRA i numeri */
    + "<div class='card fc-blocco' id='fc-storico'></div>"
    /* I cinque riquadri della distinta seguono lo scorrimento degli ingredienti. */
    + "<div class='fc-kpi fc-kpi-distinta' role='region' aria-label='Riepilogo della distinta'>"
    + "<div class='card fc-k'><div class='lab'>Costo ricetta</div><span class='fc-ini' id='fc-k-costo-ini'></span><div class='v' id='fc-k-costo'>—</div><div class='s' id='fc-k-costo-s'></div><div class='fc-k-salvato' id='fc-k-costo-base'></div></div>"
    + "<div class='card fc-k'><div class='lab'>Moltiplicatore</div><div class='v' id='fc-k-molt'>—</div><div class='fc-k-salvato' id='fc-k-molt-base'></div></div>"
    + "<div class='card fc-k fc-k-fc' id='fc-k-fc-c'><div class='lab'>Food cost <button type='button' class='fo-i fc-i" + (S.infoFc ? " on" : "") + "' data-fc='info-fc' aria-expanded='" + (S.infoFc ? "true" : "false") + "' aria-controls='fc-k-info' title='Distanza dal benchmark, margine e media del periodo'>i</button></div><span class='fc-ini' id='fc-k-ini'></span><div class='v' id='fc-k-fc'>—</div>"
    /* LE DUE RIGHE LUNGHE STANNO DIETRO LA «i» (Walter, 16/11): distanza dal benchmark e margine, media del periodo */
    + "<div class='fc-k-salvato' id='fc-k-fc-base'></div><div class='fc-info' id='fc-k-info'" + (S.infoFc ? "" : " hidden") + "><div class='s' id='fc-k-fc-s'></div><div class='s fc-media' id='fc-k-media'></div></div></div>"
    + "<div class='card fc-k'><div class='lab' id='fc-k-prezzo-lab' tabindex='-1'>Prezzo vendita</div><div class='v fc-k-in'><input type='text' id='fc-prezzo' inputmode='decimal' aria-labelledby='fc-k-prezzo-lab' placeholder='0,00' value='" + esc(ed.prezzo) + "'> €</div>"
    + "<div class='s'>IVA <select id='fc-iva' aria-label='IVA inclusa nel prezzo'>" + IVE.map(v => "<option value='" + v + "'" + (Number(ed.iva) === v ? " selected" : "") + ">" + v + "%</option>").join("") + "</select> inclusa</div>"
    + "<div class='fc-k-salvato' id='fc-k-prezzo-base'></div><div class='fc-k-annulla'>" + annullaHtml("prezzi") + "</div></div>"
    + "<div class='card fc-k'><div class='lab' id='fc-k-netto-lab'>Prezzo netto</div><div class='v' id='fc-k-netto'>—</div><div class='s'>senza IVA</div><div class='fc-k-salvato' id='fc-k-netto-base'></div></div>"
    + "</div>"

    + "<div class='card fc-blocco'><div class='fc-blocco-testa'><h3 id='fc-ingredienti-titolo' tabindex='-1'>Ingredienti</h3>" + annullaHtml("ingredienti") + "</div>"
    + "<div class='fc-righe' id='fc-righe'></div>"
    + "<div class='fc-agg'><div class='fc-cerca'>"
    + "<input type='text' id='fc-cerca' role='combobox' aria-autocomplete='list' aria-expanded='false' aria-controls='fc-sug'"
    + " autocomplete='off' spellcheck='false' value='" + esc(S.cerca.q) + "' placeholder='" + esc(phCerca()) + "'>"
    + "<div id='fc-sug' class='fc-sug' role='listbox' hidden></div></div>"
    + "<button type='button' class='btn fc-mini' data-fc='a-mano'>+ Ingrediente con costo a mano</button>"
    + (S.cerca.per != null ? "<button type='button' class='btn fc-mini' data-fc='annulla-cambio'>Annulla la sostituzione</button>" : "")
    + "</div></div>"

    + "<div class='fc-azioni'>"
    + "<button type='button' class='btn' data-fc='duplica'>Duplica</button>"
    + (ed.id && !ed.archiviata ? "<button type='button' class='btn' data-fc='archivia'" + (S.srv.archivioPronto ? "" : " disabled title='Si attiva dopo l’aggiornamento del database'")
      + " title='La distinta va in archivio: resta, si riattiva quando serve'>Disattiva (in archivio)</button>" : "")
    + "<button type='button' class='btn fc-rosso' data-fc='elimina'>Elimina distinta</button></div>";
}
function phCerca() {
  const rg = S.cerca.per != null && S.ed ? S.ed.righe[S.cerca.per] : null;
  return rg ? "Sostituisci «" + (rg.nome || rg.desc || "") + "»: cerca prodotto o fornitore…"
    : "+ Aggiungi ingrediente: cerca fra i prodotti arrivati negli ultimi 30 giorni (nome o fornitore)…";
}
const simboloResa = { G: "g", KG: "kg", LT: "l", PZ: "pz" };
const baseCalcolo = d => {
  if (!d.resa_um) return "";
  if (umResa(d) === "PORZ") return "per persona";
  const q = numIt(d.quantita_calcolo);
  if (d !== S.ed && d.resa_um === "KG" && q > 0 && q < 1) return "per " + Math.round(q * 1000) + " g";
  return q > 0 ? "per " + quantitaNelCampo(q) + " " + simboloResa[d.resa_um] : d === S.ed ? "" : "per " + simboloResa[d.resa_um];
};
const etichettaQ = () => ("Netto " + baseCalcolo(S.ed)).trim();

function dipingiRighe() {
  const box = el("fc-righe"), ed = S.ed;
  if (!box || !ed) return;
  if (!ed.righe.length) {
    box.innerHTML = "<div class='sd fc-vuoto'>Nessun ingrediente. Cerca qui sotto un prodotto che compri (per esempio «mozzarella»): "
      + "lo scegli col suo fornitore, scrivi la quantità (l'unità segue la fattura: g, ml, pezzi…) e il costo si calcola.</div>";
    return;
  }
  box.innerHTML = "<div class='fc-riga fc-th'><span>Ingrediente</span><span>Costo unitario</span><span>Scarto %</span>"
    + "<span id='fc-th-q'>" + esc(etichettaQ()) + "</span>"
    + "<span id='fc-th-costo'>Costo " + esc(baseCalcolo(ed)) + "</span><span></span></div>"
    + ed.righe.map((rg, i) => rigaHtml(rg, i)).join("")
    + "<div class='fc-riga fc-tot'><span id='fc-tot-lab'>Costo ricetta intera</span><span id='fc-tot'></span></div>";
}
function rigaHtml(rg, i) {
  const c = costoRiga(rg, new Set(S.ed.id ? [S.ed.id] : []));
  const um = c.um || rg.um;
  const litri = "";      // D-187: al litro si scrive in ml, cl o l: niente piu' «1 l contato come 1 kg»
  const da = " data-r='" + i + "'";
  let nome, prezzo;
  if (rg.t === "acq") {
    /* il nome si puo' cambiare anche su una riga collegata (importata dal foglio): scrivendo, sotto compaiono i prodotti delle fatture che
       gli somigliano (`suggerimento`) e un clic ricollega la riga. Il nome e' solo l'etichetta; il prodotto resta quello della fattura. */
    nome = "<input type='text' data-fc-in='nome'" + da + " maxlength='200' placeholder='Nome dell’ingrediente' value='" + esc(rg.nome || rg.desc) + "'>"
      + "<span class='fc-sub'>" + esc(rg.nome && rg.nome !== rg.desc ? rg.desc + " · " + rg.forn : rg.forn) + "</span>"
      + "<span class='fc-sugg' id='fc-s-" + i + "'></span>"
      + "<button type='button' class='fc-link' data-fc='cambia'" + da + ">cambia prodotto</button>";
    const fattura = c.r ? M.linkFattura(c.r.sdi, c.r.descrizione || c.r.prodotto, esc(dIT(c.d))) : esc(dIT(c.d));
    if (rg.p !== undefined) {
      /* prezzo scritto a mano (D-149): quello della fattura resta accanto, per confronto */
      prezzo = "<span class='fc-in2'><input type='text' data-fc-in='p'" + da + " inputmode='decimal' placeholder='0,00' value='" + esc(rg.p) + "'>"
        + "<span class='fc-u'>€/" + esc(umTxt(rg.um)) + "</span></span>"
        + "<span class='fc-sub'>prezzo scritto a mano" + (c.pAuto != null ? " · " + eurU(c.pAuto, um) + " del " + fattura : "") + "</span>"
        + "<button type='button' class='fc-link' data-fc='prezzo-auto'" + da + ">torna all’ultima fattura</button>" + litri;
    } else prezzo = c.p == null ? "<span class='fl'>—</span>"
      : "<b>" + eur2(c.p) + "</b><span class='fc-sub'>" + fattura + "</span>" + litri
        + "<button type='button' class='fc-link' data-fc='prezzo-man'" + da + ">modifica prezzo</button>"
        /* un prodotto a conteggio (cartoni, pezzi…): quanto pesa o quanti ml contiene si indica nella scheda dell'articolo (D-188) */
        + (!A_PESO(um) ? "<button type='button' class='fc-link' data-fc='apri-art'" + da + " title='Apre la scheda dell’articolo: ⚖️ Scegli unità e quantità'>quanto pesa un " + esc(contaTxt(um)) + "?</button>" : "");
  } else if (rg.t === "sot") {
    nome = "<b>" + esc(rg.nome || rg.taglio) + "</b><span class='fc-sub'>sottoprodotto di " + esc(rg.desc) + " · " + esc(rg.forn) + "</span>"
      + "<button type='button' class='fc-link' data-fc='apri-art' data-r='" + i + "' title='Apre la scheda dell’articolo: lì si dividono i sottoprodotti'>cambia la divisione</button>";
    const fattura = c.r ? M.linkFattura(c.r.sdi, c.r.descrizione || c.r.prodotto, esc(dIT(c.d))) : (c.d ? esc(dIT(c.d)) : "");
    prezzo = c.p == null ? "<span class='fl'>—</span>"
      : "<b>" + eur2(c.p) + "</b><span class='fc-sub'>" + (c.taglioDi ? M.nfmt(c.taglioDi.resa, 0, 2) + "% dell’intero a " + eurU(c.taglioDi.intero, "KG") + (fattura ? " · " + fattura : "") : "") + "</span>";
  } else if (rg.t === "man") {
    nome = "<input type='text' data-fc-in='nome'" + da + " maxlength='200' placeholder='Nome dell’ingrediente' value='" + esc(rg.nome) + "'>"
      + "<span class='fc-sub'>costo scritto a mano</span><span class='fc-sugg' id='fc-s-" + i + "'>" + suggerimento(rg, i) + "</span>";
    /* l'unita' del prezzo a mano si sceglie: al kg, al litro, al pezzo (D-187); la quantita' la segue */
    /* l'unita' del costo a mano (€/kg, €/lt, €/pz…): kg, lt e TUTTE le altre delle fatture (D-189), piu' quella gia' scelta */
    const ums = ["KG", "LT", "PZ"];
    if (ums.indexOf(canUm(rg.um)) < 0 && ums.indexOf(rg.um) < 0) ums.push(rg.um);
    prezzo = "<span class='fc-in2'><input type='text' data-fc-in='p'" + da + " inputmode='decimal' placeholder='0,00' value='" + esc(rg.p) + "'>"
      + "<select data-fc-in='um'" + da + " aria-label='Unità del costo'>" + ums.map(x => "<option value='" + esc(x) + "'" + (x === canUm(rg.um) || x === rg.um ? " selected" : "") + ">€/"
        + esc(umTxt(x)) + "</option>").join("") + "</select></span>" + litri;
  } else {
    const d = c.dist;
    nome = "<b>" + esc(d ? d.nome : rg.nome || "Distinta") + "</b><span class='fc-sub'>distinta"
      + (d ? " · ricetta per " + esc(resaTxt(resaDi(d), umResa(d))) : "") + "</span>"
      + (d && d !== S.ed ? "<button type='button' class='fc-link' data-fc='apri-dis' data-id='" + d.id + "'>apri</button>" : "");
    prezzo = c.p == null ? "<span class='fl'>—</span>" : "<b>" + eur2(c.p) + "</b><span class='fc-sub'>dalla distinta</span>" + litri;
  }
  const preparato = rg.t === "dis", pax = paxRiga(rg), conPax = puoUsarePax(rg, c.s) || pax, uC = rg.u || uDefault(um);
  const opzQ = preparato ? [...new Set(["pax", "porz", "kg", "l", uDefault(um)].filter(Boolean))] : [...(conPax ? ["pax"] : []), ...unitaQ(um)];
  if (rg.u && opzQ.indexOf(rg.u) < 0) opzQ.push(rg.u);   // una distinta salvata in g, ml… non cambia di nascosto
  const uOk = opzQ.indexOf(uC) >= 0;
  const qLab = pax ? "Persone che condividono" : preparato ? "Quantità usata" : "Totale ricetta";
  const qta = "<b class='fc-netto-persona' id='fc-q-unit-" + i + "'>—</b><span class='fc-sub' id='fc-q-lab-" + i + "'>" + qLab + "</span>"
    + "<span class='fc-in2" + (conPax ? " fc-q-preparato" : "") + "'><input type='text' data-fc-in='q'" + da + " inputmode='" + (pax ? "numeric" : "decimal") + "' aria-labelledby='fc-q-lab-" + i + "' placeholder='" + (pax ? "1" : "0") + "' value='" + esc(rg.q) + "'>"
    + "<select data-fc-in='u'" + da + " aria-label='Unità della quantità' title='" + (preparato ? "PAX divide una porzione o unità del preparato" : conPax ? "PAX divide un’unità di acquisto (es. un litro o un pezzo) fra più persone" : "Scegli l’unità in cui scrivi la quantità") + "'>" + (uOk ? "" : "<option value='' selected>— unità —</option>")
    + opzQ.map(x => {
      const compatibile = !preparato || x === "pax" || x === uC || (fattoreQ(x, um) != null && (!A_PESO(um) || famU(x) === famUm(um)));
      return "<option value='" + esc(x) + "'" + (x === uC ? " selected" : "") + (compatibile ? "" : " disabled") + ">" + esc(x === "pax" ? "PAX" : preparato && x === "porz" ? "Porzioni" : preparato && x === "l" ? "l" : uTxt(x)) + "</option>";
    }).join("") + "</select></span>";
  return "<div class='fc-riga" + (S.cerca.per === i ? " fc-cambio" : "") + (S.ingredienteAttivo === i ? " fc-riga-attiva" : "") + "'" + da + ">"
    + "<span class='fc-c-nome' data-lab='Ingrediente'>" + nome + "</span>"
    + "<span data-lab='Costo unitario'>" + prezzo + "</span>"
    + "<span data-lab='Scarto %'><input type='text' data-fc-in='scarto'" + da + " inputmode='decimal' placeholder='0' value='" + esc(rg.scarto) + "'"
      + (rg.t === "acq" ? " title='Dopo Salva ingredienti, lo scarto vale anche nelle altre distinte che usano questo prodotto'" : "") + ">"
      + (rg.t === "acq" ? "<span class='fc-sub fc-sc-t'>Condiviso dopo il salvataggio</span>" : "") + "</span>"
    + "<span data-fc-netto data-lab='" + esc(etichettaQ()) + "'>" + qta + "</span>"
    + "<span data-lab='Costo " + esc(baseCalcolo(S.ed)) + "' id='fc-c-" + i + "' class='fc-costo'></span>"
    + "<button type='button' class='fc-x' data-fc='togli'" + da + " aria-label='Togli " + esc(rg.nome || rg.desc || "ingrediente") + "' title='Togli'>✕</button>"
    + "</div>";
}
/* Sotto una riga a mano: il prodotto comprato che le somiglia di piu', col suo ultimo prezzo. Un clic e
   la riga segue le fatture, con la stessa quantita' e lo stesso scarto. */
const SUG_RIGHE = 6;
function suggerimento(rg, i) {
  const nome = String(rg.nome || "").trim();
  if (nome.length < 2) return "";
  /* una riga gia' collegata a un prodotto: si propone solo se il nome e' stato cambiato, e non il prodotto che ha gia' */
  if (rg.t === "acq" && piega(nome) === piega(rg.desc)) return "";
  /* una distinta che si chiama come l'ingrediente (l'IMPASTO del foglio): e' lei, col suo costo */
  const dis = rg.t === "acq" ? null : attive().find(d => d.id !== S.ed.id && piega(d.nome) === piega(nome) && !(S.ed.id && contiene(d, S.ed.id)));
  if (dis) {
    const c = calcola(dis);
    return "↳ c'è la distinta <b>" + esc(dis.nome) + "</b>" + (c.unita != null ? " · " + eurU(c.unita, umResa(dis)) : "")
      + " <button type='button' class='fc-link' data-fc='usa-dis' data-r='" + i + "' data-id='" + dis.id + "'>usa la distinta</button>";
  }
  /* TUTTI i prodotti delle fatture, anche quelli comprati da piu' di 30 giorni (Walter, 31/10: i riferimenti devono apparire man mano che
     scrivo): i recenti per primi (e' l'ordine di `cercaProdotti`), i datati con la data dell'ultimo acquisto */
  const mio = rg.t === "acq" ? chiaveProd(rg.forn, rg.desc) : null;
  const tutti = cercaProdotti(nome, 0, true).filter(s => chiaveProd(s.forn, s.desc) !== mio);
  if (!tutti.length) return "";
  const soglia = sogliaRecente(), parte = tutti.slice(0, SUG_RIGHE);
  return "<span class='fc-sg-t'>↳ nelle fatture:</span>" + parte.map(s => {
    const px = prezzoDi(s, s.umUlt);
    return "<span class='fc-sg-r'><b>" + esc(s.desc) + "</b> · " + esc(s.forn) + (px ? " · " + eurU(px.p, s.umUlt) : "")
      + (s.ultD < soglia ? " <span class='fc-sub' style='display:inline'>(ultimo acquisto " + esc(dIT(s.ultD)) + ")</span>" : "")
      + " <button type='button' class='fc-link' data-fc='usa' data-r='" + i + "' data-k='" + esc(s.k) + "'>usa questo prezzo</button></span>";
  }).join("")
    + (tutti.length > parte.length ? "<span class='fc-sg-r'><button type='button' class='fc-link' data-fc='cambia' data-r='" + i + "'>altri " + M.num(tutti.length - parte.length) + "…</button></span>" : "");
}

/* I numeri che cambiano mentre si scrive: riquadri in alto, costo di ogni riga, totale. I campi non si
   ridisegnano, se no il cursore salterebbe via. */
function dipingiCalcoli() {
  const ed = S.ed;
  if (!ed || !el("fc-k-costo")) return;
  const c = calcola(ed);
  const set = (id, h) => { const x = el(id); if (x) x.innerHTML = h; };
  const perU = baseCalcolo(ed), fattore = c.fattore;
  set("fc-k-costo", eur2(c.costoCalcolato));
  set("fc-k-costo-s", esc(perU));
  set("fc-k-netto", c.netto == null ? "—" : eur2(c.netto));
  set("fc-k-netto-lab", "Prezzo netto " + esc(perU));
  set("fc-k-prezzo-lab", "Prezzo vendita " + esc(perU));
  set("fc-k-molt", c.molt == null ? "—" : M.num(c.molt, 2));
  set("fc-k-fc", c.fc == null ? "—" : M.pct(c.fc, 2));
  /* il metro e' il benchmark scelto a mano (D-123), confrontato al centesimo di punto */
  const b = benchmark(chiaveGruppo(ed.sezione)), bT = b == null ? "" : M.pct(b, 2);
  set("fc-k-fc-s", c.fc == null
    ? "scrivi il prezzo di vendita" + (b != null && c.costoCalcolato > 0 ? " · per stare nel benchmark (" + bT + ") almeno " + eur2(prezzoPer(c, b)) : "")
    : b == null ? ""
    : r2(c.fc) > b ? distanza(c.fc, b) + " (" + bT + "): per tornarci il prezzo dovrebbe essere almeno " + eur2(prezzoPer(c, b))
    : distanza(c.fc, b) + " (" + bT + ") · margine " + eur2(c.margine) + " " + perU);
  /* LA PARTENZA (Walter, 09/11): in alto a destra del riquadro del food cost la percentuale che la distinta aveva al giorno della creazione, e
     in quello del costo il costo di allora. Solo per una distinta con la sua data di creazione: senza, «partenza» non vorrebbe dire niente. */
  const c0 = (() => {
    const base = S.base, per = base?.righe.length && base.creato ? periodoStorico(base) : null;
    const x = per ? calcola(base, null, per.da) : null;
    return x && x.unita != null ? { c: x, da: per.da } : null;
  })();
  const partenza = (v, lab) => v == null ? "" : "<span title='" + esc(lab + " al giorno della creazione, " + dIT(c0.da)) + "'>iniziale <b>" + esc(v) + "</b></span>";
  set("fc-k-costo-ini", c0 && c0.c.costoCalcolato != null ? partenza(eur2(c0.c.costoCalcolato), "Costo della ricetta " + perU) : "");
  set("fc-k-ini", c0 && c0.c.fc != null ? partenza(M.pct(c0.c.fc, 2), "Food cost") : "");
  const k = el("fc-k-fc-c");
  const fa = fascia(c.fc, rifGruppo(ed, b));
  if (k) k.className = "card fc-k fc-k-fc" + (fa ? " fc-" + fa : "");
  set("fc-th-q", esc(etichettaQ()));
  set("fc-th-costo", "Costo " + esc(perU));
  el("fc-righe").querySelectorAll("[data-fc-netto]").forEach(e => { e.dataset.lab = etichettaQ(); });
  const perPersone = ed.resa_um === "PORZ";
  el("fc-campo-persone").hidden = !perPersone;
  el("fc-campo-resa").hidden = !ed.resa_um || perPersone;
  const suffisso = simboloResa[ed.resa_um] ? " (" + simboloResa[ed.resa_um] + ")" : "";
  el("fc-resa-fisica-lab").textContent = "Quantità da calcolare" + suffisso;
  el("fc-resa-lab").textContent = perPersone ? "Porzioni prodotte" : "Quantità prodotta" + suffisso;
  el("fc-resa").closest("details").hidden = !ed.resa_um;
  c.righe.forEach((x, i) => {
    const netto = x.netto == null || fattore == null ? null : x.netto * fattore;
    set("fc-q-unit-" + i, netto == null ? "—" : esc((netto > 0 && netto < 0.01 ? "<0,01" : M.nfmt(netto, 0, 2)) + " " + uTxt(x.uq)));
    const quota = x.costo != null && c.tot > 0 ? x.costo / c.tot * 100 : 0;
    el("fc-c-" + i).dataset.lab = "Costo " + perU;
    set("fc-c-" + i, x.problema ? "<span class='fc-prob'>" + esc(x.problema) + "</span>"
        + (x.problema === "manca il costo" ? suggerisciCosto(ed.righe[i], i) : "")
        + (x.convProblema && ed.righe[i].t === "acq" ? "<button type='button' class='fc-link' data-fc='apri-art' data-r='" + i + "'>apri l’articolo e indica quanto pesa</button>" : "")
      : "<b>" + eur2(fattore == null ? null : x.costo * fattore) + "</b><span class='fc-bar' title='" + M.pct(quota, 0) + "% del costo'><i style='width:" + Math.min(100, quota).toFixed(1) + "%'></i></span>"
        + (x.avviso ? "<span class='fc-prob'>" + esc(x.avviso) + "</span>" : ""));
    if (x.incrocio) el("fc-q-unit-" + i).title = "Conversione peso/volume: 1 ml = 1 g";
    else el("fc-q-unit-" + i).removeAttribute("title");
  });
  set("fc-tot-lab", "Costo totale " + esc(perU));
  set("fc-tot", "<b>" + eur2(c.costoCalcolato) + "</b>" + (fattore !== 1 && c.righe.length ? "<span class='fc-sub'>Ricetta intera: " + eur2(c.tot) + "</span>" : "")
    + (c.problemi ? "<span class='fc-prob'>" + c.problemi + (c.problemi === 1 ? " ingrediente" : " ingredienti") + " senza costo: il totale è incompleto</span>" : ""));
  dipingiConfronto();
}
function dipingiConfronto() {
  const c = S.base && bozzaSporca() ? calcola(S.base) : null;
  const valori = c ? [eur2(c.costoCalcolato), M.num(c.molt, 2), M.pct(c.fc, 2), eur2(c.prezzo) + " · IVA " + c.iva + "%", eur2(c.netto)] : [];
  ["costo", "molt", "fc", "prezzo", "netto"].forEach((k, i) => {
    const box = el("fc-k-" + k + "-base"), testo = c ? "Salvato: " + valori[i] : "";
    if (box && box.textContent !== testo) box.textContent = testo;
  });
}
/* IL COSTO CHE MANCA, SUGGERITO DAL GRUPPO (D-121). Walter, 12/10: «se olio in una pizza manca, si vede
   la media di quel nome prodotto (o similari) nel resto del gruppo e si suggerisce il valore, ma di default
   deve mancare: e' solo un suggerimento che con un clic si applica». Si guardano le ALTRE distinte dello
   stesso gruppo: prima gli ingredienti col nome uguale (a meno di maiuscole, accenti e parole come «di»),
   e solo se non ce n'e' nessuno i simili, cioe' quelli in cui un nome sta tutto dentro l'altro (OLIO e
   OLIO EVO). Ognuno col suo costo al kg com'e' oggi: a mano, dall'ultima fattura, o della distinta. Media
   semplice; si dice su quante distinte e con quali nomi. Il costo resta vuoto finche' non si preme «usa». */
const VUOTE = new Set(["di", "da", "e", "ed", "il", "la", "lo", "le", "gli", "i", "al", "alla", "allo", "del", "della",
  "dello", "dei", "delle", "con", "in", "per", "a"]);
const paroleNome = s => piega(s).replace(/[^a-z0-9]+/g, " ").split(" ").filter(w => w && !VUOTE.has(w));
const dentro = (a, b) => a.length > 0 && a.every(w => b.indexOf(w) >= 0);
function costoDalGruppo(rg) {
  const ed = S.ed, mie = paroleNome(rg && rg.nome);
  if (!ed || !mie.length) return null;
  const k = chiaveGruppo(ed.sezione), io = mie.join(" ");
  const uguali = [], simili = [];
  for (const d of attive()) {
    if (d.id === ed.id || chiaveGruppo(d.sezione) !== k) continue;
    for (const r of d.righe || []) {
      const nomi = [r.nome, r.t === "acq" ? r.desc : null].map(paroleNome).filter(n => n.length);
      const ug = nomi.some(n => n.join(" ") === io);
      if (!ug && !nomi.some(n => dentro(mie, n) || dentro(n, mie))) continue;
      const c = costoRiga(r, new Set([d.id]));
      if (c.p == null || !A_PESO(c.um)) continue;
      (ug ? uguali : simili).push({ p: c.p, d: d.nome, nome: r.nome || r.desc });
    }
  }
  const base = uguali.length ? uguali : simili;
  if (!base.length) return null;
  return { p: base.reduce((s, x) => s + x.p, 0) / base.length, simili: !uguali.length,
    distinte: [...new Set(base.map(x => x.d))], nomi: [...new Set(base.map(x => String(x.nome).trim()))] };
}
function suggerisciCosto(rg, i) {
  const s = costoDalGruppo(rg);
  if (!s) return "";
  const p = M.r2(s.p), n = s.distinte.length, g = gruppoCanonico(S.ed.sezione);
  return "<span class='fc-sugg' title='" + esc((g ? "Gruppo «" + g + "»" : "Distinte senza gruppo") + ": " + s.distinte.join(", ")) + "'>"
    + (g ? "media del gruppo" : "media senza gruppo") + ": <b>" + eurU(p, "KG") + "</b>"
    + " <span class='fl'>(" + (s.simili ? "simili: " : "") + esc(s.nomi.slice(0, 3).join(", ")) + (s.nomi.length > 3 ? "…" : "")
    + " · " + M.num(n) + (n === 1 ? " distinta" : " distinte") + ")</span>"
    + " <button type='button' class='fc-link' data-fc='usa-media' data-r='" + i + "' data-p='" + p + "'"
    + " title='Scrive " + esc(inCampo(p)) + " €/kg come costo di questo ingrediente'>usa</button></span>";
}
function dipingiStato() {
  const box = el("fc-stato"), ed = S.ed;
  if (!box || !ed) return;
  const f = S.stato.fase;
  box.className = "fc-stato" + (f === "ko" || f === "schema" ? " dn" : f === "ok" ? " up" : "");
  const sporca = bozzaSporca();
  const msg = f === "salvo" ? "Salvataggio…"
    : S.stato.annullato ? "Modifiche annullate: " + NOMI_BLOCCO[S.stato.annullato] + (sporca ? " · altre modifiche in anteprima" : "")
    : f === "sporca" ? "Anteprima · modifiche non salvate"
    : f === "nome" ? (nomeModificabile(ed) ? "Scrivi il nome della distinta" : "Usa la matitina e scrivi il nome della distinta")
    : f === "resa" ? esc(S.stato.msg) + " per salvare la distinta"
    : f === "schema" ? "Non si salva ancora: il database va aggiornato. La distinta resta in questo browser."
    : f === "ko" ? "Salvataggio non riuscito: " + esc(S.stato.msg || "")
      + (S.stato.conflitto ? " <button type='button' class='btn fc-mini' data-fc='rileggi'>Prendi la versione salvata</button>" : "")
    : ed.id ? "✓ Salvata"
    : "Nuova distinta";
  if (box._messaggio !== msg) { box.innerHTML = msg; box._messaggio = msg; }
  const nome = el("fc-nome"), matita = el("fc-nome-matita");
  if (nome) { nome.readOnly = !nomeModificabile(ed); nome.tabIndex = nome.readOnly ? -1 : 0; }
  if (matita) matita.hidden = !ed.id;
  const salvaTutto = el("fc-salva-distinta");
  salvaTutto.disabled = !puoSalvare();
  salvaTutto.textContent = f === "salvo" ? "Salvo…" : "Salva";
  for (const b of el("fc-root").querySelectorAll("[data-fc='annulla-blocco']")) b.disabled = !puoAnnullare(b.dataset.blocco);
  window[sporca || f === "salvo" ? "addEventListener" : "removeEventListener"]("beforeunload", avvisaChiusura);
}
function avvisaChiusura(e) {
  if (!bozzaSporca() && S.stato.fase !== "salvo") return;
  e.preventDefault(); e.returnValue = true;
}

/* ------------------------------------------------------------------ ricerca dell'ingrediente */
const SUG_MAX = 40;
function proposte() {
  const q = S.cerca.q.trim();
  if (q.length < 2) return [];
  const ed = S.ed, parole = piega(q).split(/\s+/).filter(Boolean);
  /* le altre distinte (semilavorati: impasto, sughi), tranne questa e quelle che la contengono */
  const dis = attive().filter(d => d.id !== ed.id && !(ed.id && contiene(d, ed.id))
    && parole.every(p => piega(d.nome + " " + (d.sezione || "")).indexOf(p) >= 0))
    .slice(0, 8).map(d => ({ tipo: "dis", d }));
  /* solo i riferimenti arrivati negli ultimi 30 giorni (D-149); gli altri si contano, non si mostrano */
  const tutti = cercaProdotti(q, 0, true), soglia = sogliaRecente();
  const rec = tutti.filter(s => s.ultD >= soglia);
  S.cerca.vecchi = tutti.length - rec.length;
  const vecchi = tutti.filter(s => s.ultD < soglia);
  /* con il clic su «N prodotti più vecchi» (S.cerca.vecchiSi) i datati si aggiungono in coda, e si scelgono come gli altri */
  const prod = rec.slice(0, SUG_MAX).map(s => ({ tipo: "acq", s }))
    .concat(S.cerca.vecchiSi ? vecchi.slice(0, SUG_MAX).map(s => ({ tipo: "acq", s, datato: true })) : []);
  /* D-232: i SOTTOPRODOTTI dei prodotti divisi (polpa di pistola…), cercati per nome del taglio e del prodotto */
  const tagli = [];
  /* si scorrono i prodotti DIVISI (non quelli che la ricerca ha trovato per il nome: «polpa» non e' nel nome della pistola) */
  if (M.sottoprodotti && Array.isArray(window.SOTTOPRODOTTI_DB) && window.SOTTOPRODOTTI_DB.length) {
    for (const s of indice().voci) {
      if (tagli.length >= 8) break;
      if (!M.sottoprodottiAmmessi(s.desc) || !s.umUlt) continue;
      for (const t of M.sottoprodotti(s.desc, s.forn)) if (tagli.length < 8 && parole.every(p => piega(t.nome + " " + s.desc + " " + s.forn).indexOf(p) >= 0)) tagli.push({ tipo: "sot", s, t });
    }
  }
  return dis.concat(tagli).concat(prod).concat([{ tipo: "man", nome: q }]);
}
function dipingiSug() {
  const box = el("fc-sug"), inp = el("fc-cerca");
  if (!box) return;
  const pp = S.cerca.aperto ? proposte() : [];
  if (inp) inp.setAttribute("aria-expanded", pp.length ? "true" : "false");
  if (!S.cerca.aperto || S.cerca.q.trim().length < 2) {
    box.hidden = !(S.cerca.aperto && S.cerca.q.trim().length);
    box.innerHTML = box.hidden ? "" : "<div class='fc-sub' style='padding:8px 10px'>Scrivi almeno due lettere.</div>";
    return;
  }
  if (S.cerca.ev >= pp.length) S.cerca.ev = 0;
  const nAcq = pp.filter(x => x.tipo === "acq").length;
  let h = "", gruppo = null;
  pp.forEach((x, i) => {
    if (x.tipo !== gruppo) {
      gruppo = x.tipo;
      if (x.tipo === "dis") h += "<div class='fc-gr'>Le tue distinte</div>";
      if (x.tipo === "sot") h += "<div class='fc-gr'>Sottoprodotti</div>";
      if (x.tipo === "acq") h += "<div class='fc-gr'>Prodotti comprati" + (nAcq >= SUG_MAX ? " — i primi " + SUG_MAX + ", scrivi per restringere" : "") + "</div>";
    }
    const on = i === S.cerca.ev ? " on" : "";
    if (x.tipo === "dis") {
      const c = calcola(x.d);
      h += "<div class='fc-opt" + on + "' role='option' data-opt='" + i + "'><span><b>" + esc(x.d.nome) + "</b>"
        + "<span class='fc-sub'>distinta · ricetta per " + esc(resaTxt(x.d.resa, x.d.resa_um))
        + (umResa(x.d) === "PORZ" ? " · inserisci quante porzioni usi" : "") + "</span></span>"
        + "<span class='fc-opt-p'>" + (c.unita == null ? "—" : eurU(c.unita, umResa(x.d))) + "</span></div>";
    } else if (x.tipo === "sot") {
      const px = prezzoDi(x.s, "KG"), k = px ? M.costoSottoprodotti(M.sottoprodotti(x.s.desc, x.s.forn), px.p).find(y => piega(y.nome) === piega(x.t.nome)) : null;
      h += "<div class='fc-opt" + on + "' role='option' data-opt='" + i + "'><span><b>" + esc(x.t.nome) + "</b>"
        + "<span class='fc-sub'>" + esc(x.s.desc) + " · " + esc(x.s.forn) + " · " + esc(M.nfmt(x.t.resa, 0, 2)) + "% dell’intero</span></span>"
        + "<span class='fc-opt-p'>" + (k ? eurU(k.costoKg, "KG") : "—") + "</span></div>";
    } else if (x.tipo === "acq") {
      const s = x.s, px = prezzoDi(s, s.umUlt);
      h += "<div class='fc-opt" + on + (x.datato ? " fc-datato" : "") + "' role='option' data-opt='" + i + "'><span><b>" + esc(s.desc) + "</b>"
        + "<span class='fc-sub'>" + esc(s.forn) + (s.grp || s.sub ? " · " + esc(s.grp || s.sub) : "")
        + (x.datato ? " · ultimo acquisto " + esc(dIT(s.ultD)) : "")
        + (A_PESO(s.umUlt) ? "" : " · si compra a " + esc(umTxt(s.umUlt)) + ": la quantità si conta in " + esc(contaTxt(s.umUlt))) + "</span></span>"
        + "<span class='fc-opt-p'>" + (px ? eurU(px.p, s.umUlt) + "<span class='fc-sub'>" + esc(dIT(px.d)) + "</span>" : "—") + "</span></div>";
    } else {
      h += "<div class='fc-opt fc-opt-m" + on + "' role='option' data-opt='" + i + "'><span>+ «" + esc(x.nome) + "» con costo scritto a mano</span></div>";
    }
  });
  if (!nAcq) h = "<div class='fc-sub' style='padding:8px 10px'>Nessun prodotto arrivato negli ultimi " + GG_RECENTE + " giorni corrisponde.</div>" + h;
  if (S.cerca.vecchi) {
    const n = S.cerca.vecchi, uno = n === 1;
    /* la riga si clicca (data-fc): mostra i datati in lista, o li nasconde di nuovo */
    h += "<div class='fc-vecchi' role='button' tabindex='-1' data-fc='" + (S.cerca.vecchiSi ? "nascondi-vecchi" : "mostra-vecchi") + "'>"
      + (S.cerca.vecchiSi ? "Nascondi i prodotti con acquisti più vecchi di " + GG_RECENTE + " giorni"
        : "Mostra " + M.num(n) + (uno ? " prodotto" : " prodotti") + " con acquisti più vecchi di " + GG_RECENTE + " giorni") + "</div>";
  }
  box.hidden = false;
  box.innerHTML = h;
  const on = box.querySelector(".fc-opt.on");
  if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
}
/* Scelta di un ingrediente: aggiunge o sostituisce una riga nella bozza. */
function scartoRicordato(r) {
  return r.t === "acq" ? inCampo(M.scartoProdotto(r.desc, r.forn)) : "";
}
function scegli(x) {
  const ed = S.ed;
  if (!ed || !x) return;
  let nuova;
  if (x.tipo === "acq") nuova = { t: "acq", forn: x.s.forn, desc: x.s.desc, um: x.s.umUlt };
  else if (x.tipo === "sot") nuova = { t: "sot", forn: x.s.forn, desc: x.s.desc, taglio: x.t.nome, um: "KG", nome: x.t.nome };
  else if (x.tipo === "dis") nuova = { t: "dis", id: x.d.id, nome: x.d.nome };
  else nuova = { t: "man", nome: x.nome, um: "KG", p: "" };
  const per = S.cerca.per;
  /* D-314: PAX per preparati e bevande; gli altri ingredienti partono nell'unità di acquisto. */
  nuova.u = puoUsarePax(nuova, x.s) ? "pax" : uDefault(nuova.um);
  if (per != null && ed.righe[per]) {
    const vecchia = ed.righe[per];
    /* sostituendo un prodotto la quantita' resta solo se l'unita' e' la stessa: 100 g d'olio non diventano 100 ml di altro */
    /* …o se e' della stessa famiglia del nuovo prezzo (g o kg al kg; ml, cl o lt al litro): la riga del foglio in «100 g» tiene i suoi
       100 g anche se l'unita' proposta da sola ora e' il kg (28/10) */
    if (nuova.u !== "pax" && vecchia.u && vecchia.u !== nuova.u && fattoreQ(vecchia.u, nuova.um || "KG") != null && famU(vecchia.u) === famU(nuova.u)) nuova.u = vecchia.u;
    nuova.q = vecchia.u === nuova.u ? vecchia.q : nuova.t === "acq" && nuova.u === "pax" ? "1" : ""; nuova.scarto = vecchia.scarto;
    /* sostituendo il prodotto lo scarto della riga resta se c'e'; se la riga non ne aveva, si propone quello ricordato per il NUOVO prodotto */
    if (!nuova.scarto) nuova.scarto = scartoRicordato(nuova);
    if (vecchia.nome && x.tipo === "acq") nuova.nome = vecchia.nome;
    ed.righe[per] = nuova;
  } else {
    if (ed.righe.length >= MAX_RIGHE) return;
    nuova.q = nuova.t === "acq" && nuova.u === "pax" ? "1" : ""; nuova.scarto = scartoRicordato(nuova);
    ed.righe.push(nuova);
  }
  const dove = per != null ? per : ed.righe.length - 1;
  S.cerca = { q: "", aperto: false, ev: 0, per: null };
  const inp = el("fc-cerca");
  if (inp) { inp.value = ""; inp.placeholder = phCerca(); }
  dipingiAgg(); dipingiRighe(); dipingiCalcoli(); dipingiSug();
  cambiato();
  /* il prossimo gesto e' scrivere la quantita' (o il nome, per una riga a mano senza nome) */
  const q = document.querySelector("[data-fc-in='" + (nuova.t === "man" && !nuova.nome ? "nome" : nuova.t === "man" && !nuova.p ? "p" : "q") + "'][data-r='" + dove + "']");
  if (q) q.focus();
}
/* La barra sotto gli ingredienti, quando si entra o si esce da una sostituzione. */
function dipingiAgg() {
  const box = document.querySelector("#fc-root .fc-agg");
  if (!box) return;
  const ann = box.querySelector("[data-fc='annulla-cambio']");
  if (S.cerca.per != null && !ann) box.insertAdjacentHTML("beforeend", "<button type='button' class='btn fc-mini' data-fc='annulla-cambio'>Annulla la sostituzione</button>");
  if (S.cerca.per == null && ann) ann.remove();
  const inp = el("fc-cerca");
  if (inp) inp.placeholder = phCerca();
}

/* ------------------------------------------------------------------ azioni */
const classeDistinta = id => "fc-apri" + (S.ultimaDistinta === id ? " fc-distinta-attiva" : "");
function evidenziaIngrediente(el) {
  const riga = el.closest(".fc-riga[data-r]");
  if (!riga) return;
  S.ingredienteAttivo = Number(riga.dataset.r);
  riga.parentElement.querySelector(".fc-riga-attiva")?.classList.remove("fc-riga-attiva");
  riga.classList.add("fc-riga-attiva");
}
function apri(id) {
  const d = lista().find(x => x.id === id);
  if (!d || !consentiUscita()) return;
  S.ultimaDistinta = id; S.ingredienteAttivo = null;
  mettiInEditor(d); togliBozza();
  S.stato = { fase: "pulita" }; S.vista = "distinta"; S.msg = null; S.graficoApri = false;
  S.cerca = { q: "", aperto: false, ev: 0, per: null };
  dipingi();
  const r = el("fc-root");
  if (r && r.scrollIntoView) r.scrollIntoView({ block: "start" });
}
function nuova(nome) {
  if (!consentiUscita()) return;
  mettiInEditor(null); togliBozza(); S.ed.nome = nome || "";
  S.ingredienteAttivo = null;
  /* se si sta guardando un gruppo, la distinta nuova nasce li' (si cambia dal campo «Gruppo») */
  if (S.dove !== "*") { const g = gruppiElenco().find(x => x.k === S.dove); if (g && g.nome) S.ed.sezione = g.nome; }
  S.stato = { fase: "nome" }; S.vista = "distinta"; S.msg = null; S.imp = null; S.graficoApri = false;
  S.cerca = { q: "", aperto: false, ev: 0, per: null };
  dipingi();
  const n = nome ? el("fc-cerca") : el("fc-nome");
  if (n) n.focus();
}
function consentiUscita(conserva) {
  if (!S.ed) return true;
  if (S.stato.fase === "salvo") return false;
  if (!bozzaSporca()) return true;
  return window.confirm(conserva === true
    ? "Hai modifiche non salvate. Uscire e tenere la bozza solo in questo browser?"
    : "Hai modifiche non salvate. Vuoi scartarle e continuare?");
}
function esci() {
  if (!consentiUscita()) return;
  togliBozza();
  S.ed = S.base = S.baseServer = null; S.nomeSbloccato = false; S.vista = "elenco"; S.stato = { fase: "pulita" };
  window.removeEventListener("beforeunload", avvisaChiusura);
  S.cerca = { q: "", aperto: false, ev: 0, per: null };
  dipingi();
}
function nomeLibero(base) {
  const usati = new Set(lista().map(d => d.nome.toLowerCase()));
  let n = base + " (copia)", k = 2;
  while (usati.has(n.toLowerCase())) n = base + " (copia " + k++ + ")";
  return n;
}
function duplica() {
  const ed = S.ed;
  if (!ed || !ed.nome.trim() || !consentiUscita()) return;
  const c = copia(S.base || ed);
  c.id = null; c.versione = null; c.creato = null; c.modificato = c.modificato_da = null;
  c.archiviata = c.archiviata_da = null;
  c.nome = nomeLibero(c.nome.trim());
  S.ed = c; S.base = S.baseServer = null; S.nomeSbloccato = false; S.msg = null;
  dipingi();
  cambiato();
  const nome = el("fc-nome");
  nome?.focus(); nome?.select();
}
function elimina() {
  const ed = S.ed;
  if (!ed || S.stato.fase === "salvo") return;
  if (!window.confirm("Eliminare la distinta «" + (ed.nome || "senza nome") + "»? Non si torna indietro.")) return;
  togliBozza();
  if (!ed.id) { S.ed = S.base = S.baseServer = null; S.vista = "elenco"; S.stato = { fase: "pulita" }; dipingi(); return; }
  S.coda = S.coda.then(() => api("DELETE", "?id=" + ed.id).then(() => {
    S.srv.lista = lista().filter(d => d.id !== ed.id);
    S.msg = { ok: true, testo: "«" + ed.nome + "» eliminata." };
    if (S.ed === ed) { S.ed = S.base = S.baseServer = null; S.vista = "elenco"; S.stato = { fase: "pulita" }; }
  }).catch(e => {
    if (S.ed === ed) S.stato = { fase: "ko", msg: e.message };
  }).then(() => dipingi()));
}
/* Il server ha una versione piu' nuova (salvata da un altro dispositivo): si prende quella. */
function rileggi() {
  const ed = S.ed;
  if (!ed || !ed.id || !consentiUscita()) return;
  api("GET").then(j => {
    S.srv.lista = j.distinte || [];
    const d = S.srv.lista.find(x => x.id === ed.id);
    togliBozza();
    if (d) { mettiInEditor(d); S.stato = { fase: "pulita" }; }
    else { S.ed.id = null; S.base = S.baseServer = null; S.ed.versione = null; S.ed.creato = null; cambiato(); }
    dipingi();
  }).catch(e => { S.stato = { fase: "ko", msg: e.message }; dipingiStato(); });
}

/* ------------------------------------------------------------------ eventi */
let T_SUGG = null;
function aggancia(root) {
  if (root._fc) return;
  root._fc = true;
  window.addEventListener("resize", misuraFisso);
  root.addEventListener("click", e => {
    evidenziaIngrediente(e.target);
    const opt = e.target.closest(".fc-opt");
    if (opt) { scegli(proposte()[Number(opt.dataset.opt)]); return; }
    const b = e.target.closest("[data-fc]");
    if (!b || b.disabled) return;
    /* un link (la fattura) dentro una riga cliccabile apre il link, non la distinta */
    if (e.target.closest("a") && b.dataset.fc === "apri") return;
    const az = b.dataset.fc, i = b.dataset.r != null ? Number(b.dataset.r) : null, ed = S.ed;
    if (az === "apri") apri(Number(b.dataset.id));
    else if (az === "solo-completare") { S.solo = S.solo === "completare" ? null : "completare"; S.chiusiQ = new Set(); dipingi(); const l = el("fc-lista"); if (S.solo && l && l.scrollIntoView) l.scrollIntoView({ block: "nearest" }); }
    else if (az === "nuova") { const cr = el("fc-crea"); if (cr) cr.open = false; nuova(); }
    else if (az === "importa") { S.imp = { testo: "", gruppo: "", blocchi: null, errore: null, file: null, corso: false }; S.msg = null; dipingi(); const t = el("fc-imp-t"); if (t) t.focus(); }
    else if (az === "indietro") esci();
    else if (az === "modifica-nome" && ed?.id) {
      const n = el("fc-nome");
      if (n) { S.nomeSbloccato = true; n.readOnly = false; n.tabIndex = 0; n.focus(); n.select(); dipingiStato(); }
    }
    else if (az === "salva-distinta") salva();
    else if (az === "annulla-blocco") annullaBlocco(b.dataset.blocco);
    else if (az === "ricarica") carica(true);
    else if (az === "rileggi") rileggi();
    else if (az === "duplica") duplica();
    else if (az === "elimina") elimina();
    else if (az === "apri-dis") apri(Number(b.dataset.id));
    else if (az === "togli" && ed && ed.righe[i]) {
      ed.righe.splice(i, 1);
      S.ingredienteAttivo = null;
      if (S.cerca.per === i) S.cerca.per = null; else if (S.cerca.per > i) S.cerca.per--;
      dipingiAgg(); dipingiRighe(); dipingiCalcoli(); cambiato();
    } else if (az === "cambia" && ed && ed.righe[i]) {
      const rg = ed.righe[i];
      S.cerca = { q: rg.nome || (rg.desc ? String(rg.desc).split(/\s+/).slice(0, 2).join(" ") : ""), aperto: true, ev: 0, per: i };
      dipingiRighe(); dipingiCalcoli(); dipingiAgg();
      const inp = el("fc-cerca");
      if (inp) { inp.value = S.cerca.q; inp.focus(); }
      dipingiSug();
    } else if (az === "annulla-cambio") { S.cerca = { q: "", aperto: false, ev: 0, per: null }; const inp = el("fc-cerca"); if (inp) inp.value = ""; dipingiAgg(); dipingiRighe(); dipingiCalcoli(); dipingiSug(); }
    else if (az === "usa" && ed && ed.righe[i]) {
      const s = indice().per.get(b.dataset.k);
      if (s) { S.cerca.per = i; scegli({ tipo: "acq", s }); }
    } else if (az === "mostra-vecchi" || az === "nascondi-vecchi") {
      S.cerca.vecchiSi = az === "mostra-vecchi"; S.cerca.aperto = true; S.cerca.ev = 0;
      dipingiSug();
      const inp = el("fc-cerca"); if (inp) inp.focus();
    } else if (az === "rincari-apri") { S.rincariApri = !S.rincariApri; dipingiRincari();
    } else if (az === "rincari-tutti") { S.rincariTutti = !S.rincariTutti; dipingiRincari();
    } else if ((az === "prezzo-man" || az === "prezzo-auto") && ed && ed.righe[i] && ed.righe[i].t === "acq") {
      const rg = ed.righe[i];
      if (az === "prezzo-man") { const c = costoRiga(rg, new Set(ed.id ? [ed.id] : [])); rg.p = inCampo(c.pAuto != null ? M.r2(c.pAuto) : 0); }
      else delete rg.p;
      dipingiRighe(); dipingiCalcoli(); cambiato();
      const inp = document.querySelector("[data-fc-in='p'][data-r='" + i + "']");
      if (inp && az === "prezzo-man") { inp.focus(); if (inp.select) inp.select(); }
    } else if (az === "usa-media" && ed && ed.righe[i] && ed.righe[i].t === "man") {
      /* il suggerimento del gruppo diventa il costo della riga solo qui, col clic (D-121) */
      const rg = ed.righe[i];
      rg.p = inCampo(Number(b.dataset.p));
      if (canUm(rg.um) !== "KG") { rg.um = "KG"; rg.u = uDefault(rg.um); dipingiRighe(); }      // il suggerimento e' al kg
      const inp = document.querySelector("[data-fc-in='p'][data-r='" + i + "']");
      if (inp) inp.value = rg.p;
      dipingiCalcoli();
      cambiato();
    } else if (az === "apri-art" && ed && ed.righe[i] && window.MEDUZA_APRI_ARTICOLO) {
      const rg = ed.righe[i], sv = indice().per.get(chiaveProd(rg.forn, rg.desc));
      if (!(sv && window.MEDUZA_APRI_ARTICOLO({ prodotto: sv.prodotto, fornitore: rg.forn })) && !window.MEDUZA_APRI_ARTICOLO({ prodotto: rg.desc, fornitore: rg.forn })) b.title = "Questo articolo non si trova negli ultimi acquisti";
    } else if (az === "usa-dis" && ed && ed.righe[i]) {
      const d = lista().find(x => x.id === Number(b.dataset.id));
      if (d) { S.cerca.per = i; scegli({ tipo: "dis", d }); }
    } else if (az === "a-mano") scegli({ tipo: "man", nome: S.cerca.q.trim() });
    else if (az === "imp-chiudi") { S.imp = null; dipingi(); }
    else if (az === "ordina") cambiaOrdine(b.dataset.k);
    else if (az === "archivia" && ed && ed.id) archivia(ed, true);
    else if (az === "riattiva" && ed && ed.id) archivia(ed, false);
    else if (az === "riattiva-id") { const d = lista().find(x => x.id === Number(b.dataset.id)); if (d) archivia(d, false); }
    else if (az === "bench-apri") {
      const v = benchmarkMenu();
      S.bed = { testo: v == null ? "" : M.num(v, 2), errore: null, corso: false };
      S.msg = null;
      dipingi();
      const inp = el("fc-bench-in");
      if (inp) { inp.focus(); if (inp.select) inp.select(); }
    } else if (az === "bench-media" && S.bed) {
      const m = mediaMenu().valore;
      if (m != null) { S.bed.testo = M.num(r2(m), 2); const inp = el("fc-bench-in"); if (inp) { inp.value = S.bed.testo; inp.focus(); } }
    } else if (az === "bench-salva") salvaBenchmark();
    else if (az === "bench-togli") salvaBenchmark(null);
    else if (az === "bench-annulla") { S.bed = null; dipingi(); }
    else if (az === "gruppo-apri") {
      const k = b.dataset.k, cercando = !!S.q.trim() || S.dove !== "*";
      /* aprire o chiudere un gruppo non tocca gli altri (12/11); durante una ricerca i gruppi sono aperti e si chiude a mano */
      if (cercando) { if (S.chiusiQ.has(k)) S.chiusiQ.delete(k); else S.chiusiQ.add(k); }
      else if (S.aperti.has(k)) S.aperti.delete(k); else S.aperti.add(k);
      dipingiLista();
    }
    else if (az === "gruppo-nuovo") {
      const cr = el("fc-crea"); if (cr) cr.open = false;
      S.nuovoGr = { nome: "", errore: null, corso: false }; S.msg = null; dipingi();
      const n = el("fc-gn-n"); if (n) n.focus();
    }
    else if (az === "gn-salva") creaGruppo();
    else if (az === "gn-annulla") { S.nuovoGr = null; dipingi(); }
    else if (az === "bg-apri") {
      const k = b.dataset.k, v = benchmarkGruppo(k);
      S.bg = { k, testo: v == null ? "" : M.num(v, 2), errore: null, corso: false }; dipingiLista();
      const i = el("fc-bg-in"); if (i) { i.focus(); if (i.select) i.select(); }
    }
    else if (az === "bg-salva") salvaBenchGruppo();
    else if (az === "bg-togli") salvaBenchGruppo(null);
    else if (az === "bg-annulla") { S.bg = null; dipingiLista(); }
    else if (az === "grafico-apri") { S.graficoApri = !S.graficoApri; }
    else if (az === "info-fc") { S.infoFc = !S.infoFc; const i = el("fc-k-info"); if (i) i.hidden = !S.infoFc; b.classList.toggle("on", S.infoFc); b.setAttribute("aria-expanded", S.infoFc ? "true" : "false"); }
    else if (az === "lista-svuota") { S.lista.clear(); salvaLista(); dipingiKpi(); dipingiLista(); }
    else if (az === "elimina-gruppo") eliminaGruppo(b.dataset.g);
    else if (az === "sposta-apri") spostaApri(Number(b.dataset.id));
    else if (az === "sposta-salva") spostaSalva();
    else if (az === "sposta-annulla") { S.sposta = null; dipingiLista(); }
    else if (az === "rinomina-gruppo") {
      S.rin = { da: b.dataset.g, nome: nomeGruppo(b.dataset.g), emoji: emojiDi(conPizza(b.dataset.g)), errore: null, corso: false };
      S.msg = null;
      dipingiLista();
      const n = el("fc-rin-n");
      if (n) n.focus();
    } else if (az === "emoji" && S.rin) { S.rin.emoji = b.dataset.e; dipingiLista(); const n = el("fc-rin-n"); if (n) n.focus(); }
    else if (az === "rin-salva") salvaGruppo();
    else if (az === "rin-annulla") { S.rin = null; dipingiLista(); }
    else if (az === "imp-vai") importa();
    else if (az === "imp-file") { const f = el("fc-imp-f"); if (f) f.click(); }
  });
  root.addEventListener("keydown", e => {
    if (e.target.id === "fc-cerca") {
      const pp = S.cerca.aperto ? proposte() : [];
      if (e.key === "ArrowDown" && pp.length) { e.preventDefault(); S.cerca.ev = (S.cerca.ev + 1) % pp.length; dipingiSug(); }
      else if (e.key === "ArrowUp" && pp.length) { e.preventDefault(); S.cerca.ev = (S.cerca.ev - 1 + pp.length) % pp.length; dipingiSug(); }
      else if (e.key === "Enter" && pp.length) { e.preventDefault(); scegli(pp[S.cerca.ev]); }
      else if (e.key === "Escape") { S.cerca.aperto = false; dipingiSug(); }
      return;
    }
    if (e.target.id === "fc-nome" && S.ed && nomeModificabile(S.ed)) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.target.value = S.ed.nome = baseEditor().nome;
        S.nomeSbloccato = false;
        cambiato();
        if (S.ed.id) el("fc-nome-matita")?.focus();
      } else if (e.key === "Enter") {
        e.preventDefault(); const b = el("fc-salva-distinta"); if (b && !b.disabled) b.focus();
      }
      return;
    }
    if (e.target.id === "fc-bench-in") {
      if (e.key === "Enter") { e.preventDefault(); salvaBenchmark(); }
      else if (e.key === "Escape") { S.bed = null; dipingi(); }
      return;
    }
    if (e.target.id === "fc-sp-n") {
      if (e.key === "Enter") { e.preventDefault(); spostaSalva(); }
      else if (e.key === "Escape") { S.sposta = null; dipingiLista(); }
      return;
    }
    if (e.target.id === "fc-gn-n") {
      if (e.key === "Enter") { e.preventDefault(); creaGruppo(); }
      else if (e.key === "Escape") { S.nuovoGr = null; dipingi(); }
      return;
    }
    if (e.target.id === "fc-bg-in") {
      if (e.key === "Enter") { e.preventDefault(); salvaBenchGruppo(); }
      else if (e.key === "Escape") { S.bg = null; dipingiLista(); }
      return;
    }
    if (e.target.id === "fc-rin-n") {
      if (e.key === "Enter") { e.preventDefault(); salvaGruppo(); }
      else if (e.key === "Escape") { S.rin = null; dipingiLista(); }
      return;
    }
    const r = e.target.closest && e.target.closest("tr.fc-apri");
    if (r && (e.key === "Enter" || e.key === " ") && e.target === r) { e.preventDefault(); apri(Number(r.dataset.id)); }
  });
  root.addEventListener("focusin", e => { evidenziaIngrediente(e.target); if (e.target.id === "fc-cerca") { S.cerca.aperto = true; dipingiSug(); } });
  root.addEventListener("focusout", e => {
    if (e.target.id !== "fc-cerca") return;
    /* il clic su una proposta arriva dopo il blur: si chiude un attimo dopo */
    setTimeout(() => { if (document.activeElement !== el("fc-cerca")) { S.cerca.aperto = false; dipingiSug(); } }, 150);
  });
  root.addEventListener("mousedown", e => { if (e.target.closest(".fc-opt, .fc-vecchi")) e.preventDefault(); });
  root.addEventListener("input", e => {
    const t = e.target, ed = S.ed;
    if (t.id === "fc-q") { S.q = t.value; S.chiusiQ = new Set(); dipingiLista(); dipingiArchivio(); return; }
    if (t.id === "fc-rin-n" && S.rin) { S.rin.nome = t.value; return; }
    if (t.id === "fc-sp-n" && S.sposta) { S.sposta.nuovo = t.value; return; }
    if (t.id === "fc-bench-in" && S.bed) { S.bed.testo = t.value; return; }
    if (t.id === "fc-bg-in" && S.bg) { S.bg.testo = t.value; return; }
    if (t.id === "fc-gn-n" && S.nuovoGr) { S.nuovoGr.nome = t.value; return; }
    if (t.id === "fc-imp-g" && S.imp) { S.imp.gruppo = t.value; clearTimeout(T_SUGG); T_SUGG = setTimeout(dipingiImportaGruppi, 250); return; }
    if (t.id === "fc-cerca") {
      /* i prodotti piu' vecchi si aprono col clic su «Mostra N prodotti» e valgono per QUELLA ricerca: scrivendone un'altra
         tornano nascosti (D-168), altrimenti restavano in lista per tutte le ricerche seguenti */
      if (t.value !== S.cerca.q) S.cerca.vecchiSi = false;
      S.cerca.q = t.value; S.cerca.aperto = true; S.cerca.ev = 0; dipingiSug(); return;
    }
    if (t.id === "fc-imp-t") { S.imp.testo = t.value; clearTimeout(T_SUGG); T_SUGG = setTimeout(leggiTesto, 250); return; }
    if (!ed) return;
    if (t.id === "fc-nome") { if (nomeModificabile(ed)) { ed.nome = t.value; cambiato(); } return; }
    if (t.id === "fc-sez") { ed.sezione = t.value; dipingiCalcoli(); cambiato(); return; }
    if (t.id === "fc-prezzo") { ed.prezzo = t.value; dipingiCalcoli(); cambiato(); return; }
    if (t.id === "fc-persone") {
      ed.persone_per_porzione = t.validity.badInput ? "0" : t.value;
      dipingiCalcoli(); cambiato(); return;
    }
    if (t.id === "fc-resa" || t.id === "fc-resa-fisica") {
      ed[t.id === "fc-resa" ? "resa" : "quantita_calcolo"] = t.value;
      dipingiCalcoli(); cambiato(); return;
    }
    const campo = t.dataset && t.dataset.fcIn, i = Number(t.dataset && t.dataset.r);
    if (!campo || !ed.righe[i] || t.tagName === "SELECT") return;
    ed.righe[i][campo] = t.value;
    dipingiCalcoli();
    if (campo === "nome") {
      clearTimeout(T_SUGG);
      T_SUGG = setTimeout(() => { const s = el("fc-s-" + i); if (s && S.ed === ed && ed.righe[i]) s.innerHTML = suggerimento(ed.righe[i], i); }, 120);
      cambiato();
      return;
    }
    cambiato();
  });
  root.addEventListener("change", e => {
    const t = e.target, ed = S.ed;
    if (t.id === "fc-imp-f") { leggiFile(t.files && t.files[0]); t.value = ""; return; }
    if (t.id === "fc-sp-g" && S.sposta) {
      S.sposta.g = t.value === "__nuovo__" ? "__nuovo__" : t.value.slice(2); S.sposta.errore = null;
      dipingiLista();
      const n = el("fc-sp-n"); if (n) n.focus();
      return;
    }
    if (t.dataset && t.dataset.fcLista != null) {
      if (t.checked) S.lista.add(t.dataset.fcLista); else S.lista.delete(t.dataset.fcLista);
      salvaLista(); dipingiKpi(); return;
    }
    if (t.id === "fc-ord-m") { const [k, dir] = t.value.split(":"); cambiaOrdine(k, Number(dir)); return; }
    if (t.id === "fc-dove") { S.dove = t.value === "*" ? "*" : t.value.slice(2); S.chiusiQ = new Set(); dipingi(); return; }
    if (t.dataset && t.dataset.scelta != null && S.imp && S.imp.blocchi) { S.imp.blocchi[Number(t.dataset.scelta)].scelta = t.value; dipingiImporta(); return; }
    if (t.dataset && t.dataset.imp != null && S.imp && S.imp.blocchi) { S.imp.blocchi[Number(t.dataset.imp)].scegli = t.checked; dipingiImporta(); return; }
    if (!ed) return;
    /* il valore si rilegge anche qui: il riempimento automatico del browser non sempre manda «input» */
    if (t.id === "fc-nome") { if (nomeModificabile(ed)) { ed.nome = t.value; cambiato(); } return; }
    if (t.id === "fc-sez") { ed.sezione = t.value; dipingiCalcoli(); cambiato(); return; }
    if (t.id === "fc-prezzo") { ed.prezzo = t.value; dipingiCalcoli(); cambiato(); return; }
    if (t.id === "fc-iva") { ed.iva = Number(t.value); dipingiCalcoli(); cambiato(); return; }
    if (t.id === "fc-persone") { ed.persone_per_porzione = t.validity.badInput ? "0" : t.value; dipingiCalcoli(); cambiato(); return; }
    if (t.id === "fc-resa" || t.id === "fc-resa-fisica") { ed[t.id === "fc-resa" ? "resa" : "quantita_calcolo"] = t.value; dipingiCalcoli(); cambiato(); return; }
    if (t.id === "fc-resa-um" && UNITA_RICETTA.some(([um]) => um === t.value)) {
      const prima = ed.resa_um, valore = resaValore(ed), quantita = inUnitaBase(ed.quantita_calcolo, prima);
      const stessoPeso = ["G", "KG"].includes(prima) && ["G", "KG"].includes(t.value);
      const converti = n => quantitaNelCampo(t.value === "G" && n != null ? Math.round(n * 1000) : n);
      ed.resa_um = t.value;
      ed.resa = stessoPeso ? converti(valore) : converti(1);
      ed.quantita_calcolo = stessoPeso ? converti(quantita) : "";
      el("fc-resa").value = ed.resa;
      el("fc-resa-fisica").value = ed.quantita_calcolo;
      dipingiCalcoli(); cambiato(); return;
    }
    const campo = t.dataset && t.dataset.fcIn, i = Number(t.dataset && t.dataset.r);
    if (!campo || !ed.righe[i]) return;
    if (t.tagName === "INPUT") { ed.righe[i][campo] = t.value; dipingiCalcoli(); cambiato(); }
    /* D-187: l'unita' della quantita' (g/kg, ml/cl/l, conteggio) e quella del costo di una riga a mano (€/kg, €/l, €/pz) */
    else if (campo === "u" && t.value) {
      const rg = ed.righe[i];
      rg.u = t.value;
      if (rg.t === "dis" || (rg.t === "acq" && t.querySelector("option[value='pax']"))) {
        const pax = paxRiga(rg), input = root.querySelector("[data-fc-in='q'][data-r='" + i + "']");
        el("fc-q-lab-" + i).textContent = pax ? "Persone che condividono" : rg.t === "dis" ? "Quantità usata" : "Totale ricetta";
        if (input) {
          input.inputMode = pax ? "numeric" : "decimal";
          input.placeholder = pax ? "1" : "0";
        }
        // Non ricostruire il menu mentre lo si usa con la tastiera.
      } else dipingiRighe();
      dipingiCalcoli(); cambiato();
    }
    else if (campo === "um" && t.value) {
      const r = ed.righe[i];
      r.um = t.value;
      if (famU(r.u) !== famUm(r.um) && contaTxt(r.um) !== r.u) r.u = uDefault(r.um);     // cambia la famiglia: la quantita' riparte dall'unita' logica
      dipingiRighe(); dipingiCalcoli(); cambiato();
    }
  });
}

/* ================================================================== IMPORTAZIONE DAL FOGLIO */
/* Il foglio del cliente, una ricetta per blocco: il nome in alto (accanto «COSTO RICETTA» e il
   totale), poi la riga INGREDIENTI · COSTO / KG O PEZZO · SCARTO % · GRAMMI PER PORZIONE · COSTO TOT.
   PER INGREDIENTE · MOLTIPLICATORE · PREZZO VENDITA · PREZZO NETTO · FOOD COST %, poi gli ingredienti.
   Una ricetta per foglio o piu' ricette una sotto l'altra: ogni riga INGREDIENTI apre un blocco.
   Le colonne si riconoscono dal nome, non dalla posizione. */
const TC = v => (v == null ? "" : String(v).trim());
const PC = v => piega(TC(v));
function colonne(row) {
  const c = {};
  row.forEach((v, j) => {
    const t = PC(v);
    if (!t) return;
    if (c.nome == null && /^ingredient/.test(t)) c.nome = j;
    else if (/costo/.test(t) && /tot/.test(t)) { if (c.tot == null) c.tot = j; }
    else if (c.costo == null && /(costo|prezzo)/.test(t) && /(kg|kilo|chilo|pezzo|unit|litro)/.test(t)) c.costo = j;
    else if (c.scarto == null && /(scarto|sfrido|calo)/.test(t)) c.scarto = j;
    else if (c.qta == null && /(gramm|quantit|dose|peso|qta)/.test(t)) c.qta = j;
    else if (c.vendita == null && /prezzo/.test(t) && /(vendita|menu|listino)/.test(t)) c.vendita = j;
    else if (c.netto == null && /netto/.test(t)) c.netto = j;
    else if (c.fc == null && /food\s*cost/.test(t)) c.fc = j;
  });
  return c;
}
/* Il primo numero della riga dopo la colonna j (il totale accanto a «COSTO RICETTA»). */
function numDopo(row, j) {
  for (let k = j + 1; k < row.length; k++) { const n = numIt(row[k]); if (n != null) return n; if (TC(row[k])) return null; }
  return null;
}
function blocchiDa(grid, nomeFoglio) {
  const teste = [];
  for (let i = 0; i < grid.length; i++) {
    const row = grid[i] || [];
    if (!row.some(v => /^ingredient/.test(PC(v)))) continue;
    const c = colonne(row);
    if (c.nome != null && c.costo != null && c.qta != null) teste.push([i, c]);
  }
  const out = [];
  let fineDiPrima = -1, gruppoFoglio = null;
  teste.forEach(([h, c], b) => {
    const fine = b + 1 < teste.length ? teste[b + 1][0] : grid.length;
    const ingr = row => row && TC(row[c.nome]) && (numIt(row[c.costo]) != null || numIt(row[c.qta]) != null);
    /* il nome sta in una delle quattro righe sopra l'intestazione, e non e' un ingrediente del blocco prima */
    let nome = null, costoFile = null, rigaNome = h;
    for (let i = h - 1; i >= Math.max(0, h - 4); i--) {
      const row = grid[i] || [];
      if (b > 0 && ingr(row)) break;
      for (let j = 0; j < row.length; j++) {
        const t = TC(row[j]), p = PC(row[j]);
        if (!t) continue;
        if (/costo\s*ricetta/.test(p)) { if (costoFile == null) costoFile = numDopo(row, j); continue; }
        if (nome == null && numIt(t) == null && !/(food\s*cost|costo|prezzo)/.test(p)) { nome = t; rigaNome = i; }
      }
      if (nome) break;
    }
    /* IL GRUPPO SCRITTO NEL FOGLIO (D-123). Walter, 13/10: «il nome del gruppo deve prenderlo tutto
       automaticamente dal file Excel». Una riga con un testo solo (niente numeri), fra la fine della ricetta
       di prima e il nome di questa — «PIZZE» sopra MARGHERITA — e' il gruppo di questa ricetta e di quelle
       che seguono, finche' non ne arriva un'altra. Senza, vale il foglio o il file (daFile). */
    for (let i = rigaNome - 1; i > fineDiPrima; i--) {
      const piene = (grid[i] || []).map(TC).filter(Boolean);
      if (piene.length === 1 && numIt(piene[0]) == null && !/(ingredient|costo|prezzo|food\s*cost|scarto|gramm)/.test(piega(piene[0]))) {
        gruppoFoglio = piene[0].replace(/\s+/g, " ").slice(0, MAX_GRUPPO);
        break;
      }
    }
    const righe = [];
    let prezzo = null, netto = null, fcFile = null;
    for (let i = h + 1; i < fine; i++) {
      const row = grid[i] || [];
      if (prezzo == null && c.vendita != null) { const v = numIt(row[c.vendita]); if (v > 0) prezzo = v; }
      if (netto == null && c.netto != null) { const v = numIt(row[c.netto]); if (v > 0) netto = v; }
      if (fcFile == null && c.fc != null) { const v = numIt(row[c.fc]); if (v > 0) fcFile = v <= 1.5 ? v * 100 : v; }
      if (!ingr(row)) continue;
      const p = numIt(row[c.costo]), q = numIt(row[c.qta]), tot = c.tot != null ? numIt(row[c.tot]) : null;
      let sc = c.scarto != null ? numIt(row[c.scarto]) : null;
      /* La lettura che rifa' il COSTO TOT. del foglio: lo scarto scritto come 10 o come 10% (0,1), la
         quantita' in grammi (la colonna lo dice) o in kg. Senza totale nel foglio, grammi e scarto
         come scritti. */
      let u = "g";
      if (tot != null && p != null && q != null) {
        let meglio = null;
        for (const sx of [sc || 0, (sc || 0) * 100]) for (const [ux, f] of [["g", 0.001], ["kg", 1]]) {
          if (sx >= 100) continue;
          const d = Math.abs(p * q * f / (1 - sx / 100) - tot);
          if (!meglio || d < meglio.d - 1e-9) meglio = { d, sx, ux };
        }
        if (meglio) { sc = meglio.sx; u = meglio.ux; }
      }
      /* sempre in grammi (D-119): un foglio scritto in kg si moltiplica */
      righe.push({ nome: TC(row[c.nome]), p, q: q != null && u === "kg" ? q * 1000 : q, scarto: sc && sc > 0 && sc < 100 ? sc : null, u: "g", tot });
      fineDiPrima = i;
    }
    let iva = 10;
    if (prezzo && netto && netto < prezzo) {
      const x = (prezzo / netto - 1) * 100;
      const vicina = IVE.find(v => Math.abs(v - x) < 0.6);
      iva = vicina != null ? vicina : Math.round(x * 10) / 10;
    }
    if (costoFile == null && righe.length && righe.every(r => r.tot != null)) costoFile = righe.reduce((s, r) => s + r.tot, 0);
    out.push({ nome: nome || (teste.length === 1 && nomeFoglio ? nomeFoglio : "Distinta " + (out.length + 1)),
      righe, prezzo, iva, costoFile, fcFile, gruppoFoglio });
    fineDiPrima = Math.max(fineDiPrima, h);
  });
  return out;
}
/* Il blocco del foglio come distinta: ogni ingrediente col suo costo «a mano» al kg, come nel foglio. */
const daBlocco = bl => ({ id: null, nome: String(bl.nome).slice(0, 120), sezione: bl.gruppo ? pulisciGruppo(bl.gruppo).slice(0, MAX_GRUPPO) : null,
  prezzo: bl.prezzo, iva: bl.iva,
  resa: 1, resa_um: "PORZ", righe: bl.righe.slice(0, MAX_RIGHE).map(r => {
    const o = { t: "man", nome: r.nome.slice(0, 200), um: "KG", q: r.q, u: r.u };
    if (r.p != null) o.p = r.p;
    if (r.scarto) o.scarto = r.scarto;
    return o;
  }) });

/* Le celle copiate da Excel arrivano separate da tabulazioni; un CSV da virgole o punti e virgola. */
function grigliaTesto(t) {
  const righe = String(t || "").replace(/\r\n?/g, "\n").split("\n");
  const tab = righe.some(r => r.indexOf("\t") >= 0);
  if (tab) return righe.map(r => r.split("\t"));
  const sep = (t.match(/;/g) || []).length >= (t.match(/,/g) || []).length ? ";" : ",";
  return righe.map(r => {
    const out = []; let cur = "", q = false;
    for (let i = 0; i < r.length; i++) {
      const ch = r[i];
      if (q) { if (ch === '"' && r[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === sep) { out.push(cur); cur = ""; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  });
}

/* ----- il file: .xlsx (Excel) e .ods (LibreOffice/Calc) sono archivi zip di XML. Si leggono qui,
   senza librerie: l'indice dello zip, poi ogni file decompresso dal browser (DecompressionStream). */
async function inflate(dati) {
  if (typeof DecompressionStream === "undefined") throw new Error("questo browser non sa aprire il file: copia le celle dal foglio e incollale qui sotto");
  const ds = new DecompressionStream("deflate-raw");
  const w = ds.writable.getWriter();
  w.write(dati).catch(() => {}); w.close().catch(() => {});
  const r = ds.readable.getReader(), parti = [];
  let n = 0;
  for (;;) { const x = await r.read(); if (x.done) break; parti.push(x.value); n += x.value.length; }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parti) { out.set(p, o); o += p.length; }
  return out;
}
function zip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let fine = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { fine = i; break; }
  if (fine < 0) throw new Error("non è un file .xlsx né .ods: salvalo in uno dei due formati, o copia le celle e incollale qui sotto");
  const n = dv.getUint16(fine + 10, true);
  let off = dv.getUint32(fine + 16, true);
  const voci = new Map(), dec = new TextDecoder("utf-8");
  for (let k = 0; k < n && off + 46 <= u8.length; k++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const ln = dv.getUint16(off + 28, true), le = dv.getUint16(off + 30, true), lc = dv.getUint16(off + 32, true);
    voci.set(dec.decode(u8.subarray(off + 46, off + 46 + ln)),
      { metodo: dv.getUint16(off + 10, true), csize: dv.getUint32(off + 20, true), loc: dv.getUint32(off + 42, true) });
    off += 46 + ln + le + lc;
  }
  return {
    ha: nome => voci.has(nome),
    leggi: async nome => {
      const v = voci.get(nome);
      if (!v) return null;
      const l = v.loc, inizio = l + 30 + dv.getUint16(l + 26, true) + dv.getUint16(l + 28, true);
      const dati = u8.subarray(inizio, inizio + v.csize);
      if (v.metodo === 0) return dec.decode(dati);
      if (v.metodo !== 8) throw new Error("il file usa una compressione che non so leggere");
      return dec.decode(await inflate(dati));
    },
  };
}
const xml = s => new DOMParser().parseFromString(s, "application/xml");
const MAX_R = 5000, MAX_C = 60;
const colIdx = ref => { const m = /^([A-Z]+)/.exec(ref || ""); if (!m) return -1; let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
async function fogliXlsx(z) {
  const wb = xml(await z.leggi("xl/workbook.xml"));
  const rels = xml((await z.leggi("xl/_rels/workbook.xml.rels")) || "<r/>");
  const dove = {};
  for (const r of rels.getElementsByTagName("Relationship")) dove[r.getAttribute("Id")] = r.getAttribute("Target");
  const ssT = await z.leggi("xl/sharedStrings.xml"), ss = [];
  if (ssT) for (const si of xml(ssT).getElementsByTagName("si")) ss.push([...si.getElementsByTagName("t")].map(t => t.textContent).join(""));
  const fogli = [];
  for (const sh of wb.getElementsByTagName("sheet")) {
    let t = dove[sh.getAttribute("r:id")];
    if (!t) continue;
    t = t.replace(/^\//, "");
    if (!/^xl\//.test(t)) t = "xl/" + t;
    const txt = await z.leggi(t);
    if (!txt) continue;
    const grid = [];
    for (const row of xml(txt).getElementsByTagName("row")) {
      const ri = row.getAttribute("r") ? Number(row.getAttribute("r")) - 1 : grid.length;
      if (!(ri >= 0) || ri >= MAX_R) continue;
      const cells = [];
      for (const c of row.getElementsByTagName("c")) {
        const ci = c.getAttribute("r") ? colIdx(c.getAttribute("r")) : cells.length;
        if (ci < 0 || ci >= MAX_C) continue;
        const ty = c.getAttribute("t"), v = c.getElementsByTagName("v")[0];
        cells[ci] = ty === "s" ? (v ? ss[Number(v.textContent)] : null)
          : ty === "inlineStr" ? [...c.getElementsByTagName("t")].map(x => x.textContent).join("")
          : ty === "str" || ty === "e" ? (v ? v.textContent : null)
          : ty === "b" ? (v ? v.textContent === "1" : null)
          : (v ? Number(v.textContent) : null);
      }
      grid[ri] = cells;
    }
    fogli.push({ nome: sh.getAttribute("name"), grid });
  }
  return fogli;
}
async function fogliOds(z) {
  const doc = xml(await z.leggi("content.xml"));
  const fogli = [];
  for (const tb of doc.getElementsByTagName("table:table")) {
    const grid = [];
    for (const row of tb.getElementsByTagName("table:table-row")) {
      if (grid.length >= MAX_R) break;
      const cells = [];
      for (const c of row.children) {
        if (c.localName !== "table-cell" && c.localName !== "covered-table-cell") continue;
        const ty = c.getAttribute("office:value-type");
        const v = ty === "float" || ty === "percentage" || ty === "currency" ? Number(c.getAttribute("office:value"))
          : ty === "boolean" ? c.getAttribute("office:boolean-value") === "true"
          : ([...c.getElementsByTagName("text:p")].map(p => p.textContent).join("\n") || null);
        const rep = Number(c.getAttribute("table:number-columns-repeated")) || 1;
        for (let k = 0; k < rep && cells.length < MAX_C; k++) cells.push(v);
        if (cells.length >= MAX_C) break;
      }
      const vuota = cells.every(v => v == null || v === "");
      const rep = Number(row.getAttribute("table:number-rows-repeated")) || 1;
      for (let k = 0; k < rep && grid.length < MAX_R; k++) grid.push(vuota ? [] : cells);
    }
    fogli.push({ nome: tb.getAttribute("table:name"), grid });
  }
  return fogli;
}
/* Un file intero: tutti i fogli, tutti i blocchi. */
async function daFile(buf, nomeFile) {
  if (/\.(csv|txt|tsv)$/i.test(nomeFile || "")) return blocchiDa(grigliaTesto(new TextDecoder("utf-8").decode(buf)), null)
    .map(bl => Object.assign(bl, { gruppo: bl.gruppoFoglio || titoloFile(nomeFile) }));
  if (/\.xls$/i.test(nomeFile || "")) throw new Error("il formato .xls vecchio non si legge: salva il file come .xlsx, o copia le celle e incollale qui sotto");
  const z = zip(buf);
  const fogli = z.ha("xl/workbook.xml") ? await fogliXlsx(z) : z.ha("content.xml") ? await fogliOds(z) : null;
  if (!fogli) throw new Error("non è un file .xlsx né .ods");
  /* IL GRUPPO (D-120) e' il titolo del file («PIZZE.xlsx» → PIZZE). Un foglio con un nome suo (non
     «Foglio1», e non il nome della sua unica ricetta) e' un gruppo a se': un file del menu con i fogli
     PIZZE e ANTIPASTI da' due gruppi. */
  const titolo = titoloFile(nomeFile), out = [];
  for (const f of fogli) {
    const bb = blocchiDa(f.grid, f.nome), fn = pulisciGruppo(f.nome).slice(0, MAX_GRUPPO);
    const suo = !!fn && !/^(foglio|sheet|tabella|feuil|hoja|blatt)\s*\d*$/i.test(fn)
      && !bb.some(b => chiaveGruppo(b.nome) === chiaveGruppo(fn));
    for (const bl of bb) { bl.gruppo = bl.gruppoFoglio || (suo ? fn : titolo); out.push(bl); }
  }
  return out;
}
const titoloFile = n => pulisciGruppo(String(n || "").replace(/\.[a-z0-9]{2,4}$/i, "").replace(/_+/g, " ")).slice(0, MAX_GRUPPO) || null;
/* Il gruppo con cui entra ogni ricetta: quello scritto nel campo, se no quello del file; nella scrittura
   che il gruppo ha gia' (con la sua emoji). */
const gruppoImport = x => gruppoCanonico(S.imp && S.imp.gruppo && S.imp.gruppo.trim() ? S.imp.gruppo : x.bl.gruppo);
function dipingiImportaGruppi() {
  if (!S.imp || !S.imp.blocchi) return;
  S.imp.blocchi.forEach((x, i) => { const g = el("fc-imp-g-" + i); if (g) g.textContent = gruppoImport(x) || "senza gruppo"; });
}
/* DI BASE SI AGGIUNGE TUTTO (D-125). Walter, 13/10: «di base ogni prodotto aggiunto con un file si aggiunge. E
   se il nome e' uguale? Mandi l'alert, poi il cliente sceglie». Ogni ricetta del file e' spuntata. Se il nome
   c'e' gia' (anche in archivio) o torna due volte nel file, la riga lo dice e chiede: sostituire quella che
   c'e', aggiungerla con un nome nuovo («MARGHERITA (2)»), o lasciarla fuori. Finche' non si sceglie per
   tutte, «Importa» aspetta: niente si sovrascrive ne' si scarta da solo. */
function preparaBlocchi(bb) {
  const nomi = new Map(lista().map(d => [d.nome.toLowerCase(), d]));
  const usati = new Set(lista().map(d => d.nome.toLowerCase()).concat(bb.map(bl => String(bl.nome).slice(0, 120).toLowerCase())));
  const visti = new Set();
  return bb.map(bl => {
    const d = daBlocco(bl), k = d.nome.toLowerCase(), esiste = nomi.get(k) || null, doppio = visti.has(k);
    visti.add(k);
    const conflitto = esiste ? "esiste" : doppio ? "doppio" : null;
    let nomeNuovo = null;
    if (conflitto) {
      let i = 2;
      while (usati.has((d.nome + " (" + i + ")").toLowerCase())) i++;
      nomeNuovo = d.nome + " (" + i + ")";
      usati.add(nomeNuovo.toLowerCase());
    }
    return { bl, d, c: calcola(d), esiste, doppio, conflitto, nomeNuovo, scelta: null, scegli: d.righe.length > 0, esito: null };
  });
}
function leggiTesto() {
  const I = S.imp;
  if (!I) return;
  I.file = null;
  if (!I.testo.trim()) { I.blocchi = null; I.errore = null; dipingiImporta(); return; }
  const bb = blocchiDa(grigliaTesto(I.testo), null);
  for (const bl of bb) bl.gruppo = bl.gruppoFoglio || null;
  I.blocchi = bb.length ? preparaBlocchi(bb) : null;
  I.errore = bb.length ? null : "non trovo la riga INGREDIENTI · COSTO / KG O PEZZO · GRAMMI PER PORZIONE: copia anche l'intestazione del foglio";
  dipingiImporta();
}
function leggiFile(f) {
  const I = S.imp;
  if (!f || !I) return;
  I.file = f.name; I.errore = null; I.blocchi = null; I.leggo = true;
  dipingiImporta();
  return Promise.resolve(f.arrayBuffer()).then(buf => daFile(buf, f.name)).then(bb => {
    I.blocchi = bb.length ? preparaBlocchi(bb) : null;
    if (!bb.length) I.errore = "nel file non trovo nessuna riga INGREDIENTI · COSTO / KG O PEZZO · GRAMMI PER PORZIONE";
  }).catch(e => { I.errore = e.message || String(e); }).then(() => { I.leggo = false; dipingiImporta(); });
}
function dipingiImporta() {
  const box = el("fc-imp");
  if (!box) return;
  const I = S.imp;
  if (!I) { box.innerHTML = ""; return; }
  let h = "<div class='fc-imp'><h3>Importa dal foglio Excel</h3>"
    + "<div class='hint'>Ogni ricetta come nel tuo foglio: il nome in alto, poi la riga <b>INGREDIENTI · COSTO / KG O PEZZO · SCARTO % · "
    + "GRAMMI PER PORZIONE</b> e il <b>PREZZO VENDITA</b>. Una ricetta per foglio, o più ricette una sotto l'altra. "
    + "I costi restano quelli del foglio; dopo, ogni ingrediente si collega con un clic al prodotto comprato e segue le fatture.</div>"
    + "<div class='fc-barra'><button type='button' class='btn fc-pri' data-fc='imp-file'>Scegli il file (.xlsx, .ods)</button>"
    + "<input type='file' id='fc-imp-f' accept='.xlsx,.ods,.csv,.txt' hidden>"
    + (I.file ? "<span class='fc-sub' style='display:inline'>" + esc(I.file) + (I.leggo ? " — lo leggo…" : "") + "</span>" : "")
    + "</div>"
    + "<label class='fl2' for='fc-imp-t'>oppure copia le celle nel foglio e incollale qui</label>"
    + "<textarea id='fc-imp-t' rows='4' spellcheck='false' placeholder='MARGHERITA\t\tCOSTO RICETTA\t1.70&#10;INGREDIENTI\tCOSTO / KG O PEZZO\tSCARTO %\tGRAMMI PER PORZIONE …'>" + esc(I.testo) + "</textarea>";
  if (I.errore) h += "<div class='fc-msg dn'>✗ " + esc(I.errore) + "</div>";
  if (I.blocchi) {
    const n = I.blocchi.filter(x => x.scegli && !x.esito).length, md = benchmarkMenu();
    const conf = I.blocchi.filter(x => x.scegli && !x.esito && x.conflitto), mancano = conf.filter(x => !x.scelta).length;
    const gruppi = [...new Set(lista().map(d => gruppoCanonico(d.sezione)).filter(Boolean))];
    const dalFile = [...new Set(I.blocchi.map(x => x.bl.gruppo).filter(Boolean))];
    h += "<label class='fc-campo fc-imp-gr'><span>Gruppo</span><input type='text' id='fc-imp-g' list='fc-imp-gruppi' maxlength='120' autocomplete='off'"
      + " placeholder='" + esc(dalFile.length ? "dal file: " + dalFile.join(", ") : "es. Pizze") + "' value='" + esc(I.gruppo || "") + "'></label>"
      + "<datalist id='fc-imp-gruppi'>" + gruppi.map(g => "<option value='" + esc(g) + "'>").join("") + "</datalist>"
      + "<div class='fc-imp-t'>" + M.num(I.blocchi.length) + (I.blocchi.length === 1 ? " ricetta trovata" : " ricette trovate") + "</div>"
      + (conf.length ? "<div class='note fc-imp-alert'>⚠ <b>" + M.num(conf.length) + (conf.length === 1 ? " ricetta ha" : " ricette hanno")
        + " un nome già usato</b> (da una distinta che c'è già, anche in archivio, o due volte nel file): per ognuna scegli se sostituire, "
        + "aggiungere con un altro nome o lasciare fuori. Le altre si aggiungono.</div>" : "")
      + "<div class='fc-imp-l'>" + I.blocchi.map((x, i) => {
        const c = x.c, ok = x.bl.costoFile != null && Math.abs(c.tot - x.bl.costoFile) < 0.006;
        return "<div class='fc-imp-r" + (x.scegli ? " on" : "") + (x.conflitto && x.scegli && !x.esito ? " fc-imp-conf" : "") + "'>"
          + "<input type='checkbox' data-imp='" + i + "' aria-label='Importa " + esc(x.d.nome) + "'" + (x.scegli ? " checked" : "")
          + (x.esito || I.corso || !x.d.righe.length ? " disabled" : "") + ">"
          + "<span class='fc-imp-n'><b>" + esc(x.d.nome) + "</b> <span class='fc-sez' id='fc-imp-g-" + i + "'>" + esc(gruppoImport(x) || "senza gruppo") + "</span>"
          + "<span class='fc-sub'>" + M.num(x.d.righe.length) + " ingredienti"
          + (x.d.righe.length ? ": " + esc(x.d.righe.map(r => r.nome).slice(0, 6).join(", ")) + (x.d.righe.length > 6 ? "…" : "") : "") + "</span>"
          + (x.conflitto && x.scegli && !x.esito ? sceltaNome(x, i) : "")
          + (x.esito ? "<span class='fc-sub " + (x.esito.ok ? "up" : "dn") + "'>" + (x.esito.ok ? "✓ " + esc(x.esito.testo || "importata") : "✗ " + esc(x.esito.msg)) + "</span>" : "")
          + "</span><span class='fc-imp-d'>costo " + eur2(c.unita)
          + (x.bl.costoFile != null ? "<span class='fc-sub " + (ok ? "up" : "dn") + "'>" + (ok ? "✓ come nel foglio" : "⚠ nel foglio " + eur2(x.bl.costoFile)) + "</span>" : "")
          + "</span><span class='fc-imp-d'>" + (c.prezzo != null ? eur2(c.prezzo) + " · " : "") + pillFc(c.fc, md) + "</span></div>";
      }).join("") + "</div>"
      + "<div class='fc-barra'><button type='button' class='btn fc-pri' data-fc='imp-vai'" + (n && !I.corso && !mancano ? "" : " disabled") + ">"
      + (I.corso ? "Importo…" : mancano ? "Scegli per " + M.num(mancano) + (mancano === 1 ? " ricetta" : " ricette") + " col nome già usato"
        : "Importa " + M.num(n) + (n === 1 ? " distinta" : " distinte")) + "</button>"
      + "<button type='button' class='btn' data-fc='imp-chiudi'>" + (I.blocchi.some(x => x.esito && x.esito.ok) ? "Chiudi" : "Annulla") + "</button></div>";
  } else h += "<div class='fc-barra'><button type='button' class='btn' data-fc='imp-chiudi'>Annulla</button></div>";
  box.innerHTML = h + "</div>";
}
/* ------------------------------------------------------------------ archivio (D-125) */
/* Disattiva o riattiva. Dall'editor: disattivata, si torna all'elenco e si dice dove ritrovarla. */
function archivia(d, si) {
  const ed = S.ed && S.ed.id === d.id ? S.ed : null;
  if (ed && !consentiUscita()) return;
  return S.coda.then(() => api("POST", "", { azione: "archivia", id: d.id, archivia: si })).then(j => {
    aggiornaLista(j.distinta);
    if (ed && S.ed === ed) {
      togliBozza(); S.stato = { fase: "pulita" };
      if (si) { S.ed = S.base = S.baseServer = null; S.vista = "elenco"; }
      else mettiInEditor(j.distinta);
    }
    S.msg = { ok: true, testo: si ? "«" + d.nome + "» è in archivio: la ritrovi in fondo, in «Archivio»." : "«" + d.nome + "» è di nuovo attiva." };
  }).catch(e => { S.msg = { ok: false, testo: "«" + d.nome + "» non " + (si ? "disattivata" : "riattivata") + ": " + e.message }; })
    .then(() => dipingi());
}
function dipingiArchivio() {
  const box = el("fc-archivio");
  if (!box) return;
  const parole = piega(S.q).split(/\s+/).filter(Boolean);
  const aa = inArchivio().filter(d => parole.every(p => piega(d.nome + " " + (d.sezione || "")).indexOf(p) >= 0))
    .sort((a, b) => String(b.archiviata).localeCompare(String(a.archiviata)));
  if (!inArchivio().length) { box.innerHTML = ""; return; }
  box.innerHTML = "<details class='card fc-blocco fc-arch'" + (S.archAperto ? " open" : "") + "><summary><b>Archivio</b> <span class='fc-sub' style='display:inline'>"
    + M.num(inArchivio().length) + (inArchivio().length === 1 ? " distinta disattivata" : " distinte disattivate")
    + " · non contano nell'elenco né nei confronti</span></summary>"
    + (aa.length ? "<div class='fc-arch-l'>" + aa.map(d => "<div class='fc-arch-r'>"
      + "<button type='button' class='fc-link fc-arch-nome' data-fc='apri' data-id='" + d.id + "'><b>" + esc(d.nome) + "</b></button>"
      + (d.sezione ? " <span class='fc-sez'>" + esc(gruppoCanonico(d.sezione)) + "</span>" : "")
      + "<span class='fc-sub'>in archivio</span>"
      + "<button type='button' class='btn fc-mini' data-fc='riattiva-id' data-id='" + d.id + "'>Riattiva</button></div>").join("") + "</div>"
      : "<div class='sd' style='margin:8px 0 0'>Nessuna distinta in archivio corrisponde alla ricerca.</div>")
    + "</details>";
  const det = box.querySelector("details");
  if (det) det.addEventListener("toggle", () => { S.archAperto = det.open; });
}
/* La scelta per una ricetta col nome gia' usato (D-125). */
function sceltaNome(x, i) {
  const opz = (x.conflitto === "esiste" ? [["sostituisci", "Sostituisci quella che c'è" + (x.esiste.archiviata ? " (è in archivio: torna attiva)" : "")]] : [])
    .concat([["rinomina", "Aggiungi come «" + x.nomeNuovo + "»"], ["salta", "Non importarla"]]);
  return "<span class='fc-sub dn'>⚠ " + (x.conflitto === "esiste" ? "c'è già una distinta «" + esc(x.esiste.nome) + "»" + (x.esiste.archiviata ? ", in archivio" : "")
    : "il nome torna due volte nel file") + ": cosa faccio?</span><span class='fc-scelte' role='radiogroup' aria-label='Nome già usato'>"
    + opz.map(([v, lab]) => "<label class='fc-scelta'><input type='radio' name='fc-sc-" + i + "' data-scelta='" + i + "' value='" + v + "'"
      + (x.scelta === v ? " checked" : "") + "> " + esc(lab) + "</label>").join("") + "</span>";
}
/* Una alla volta, in fila: chi c'era gia' (spuntato) si riscrive al suo id. */
function importa() {
  const I = S.imp;
  if (!I || !I.blocchi || I.corso) return;
  if (!S.srv.pronto) { I.errore = "il salvataggio delle distinte non è ancora attivo: il database va aggiornato"; dipingiImporta(); return; }
  I.corso = true;
  dipingiImporta();
  if (I.blocchi.some(x => x.scegli && !x.esito && x.conflitto && !x.scelta)) { I.corso = false; dipingiImporta(); return; }
  const conti = { nuove: 0, sostituite: 0, rinominate: 0, saltate: 0 };
  const giro = I.blocchi.filter(x => x.scegli && !x.esito).reduce((p, x) => p.then(() => {
    if (x.conflitto && x.scelta === "salta") { x.esito = { ok: true, testo: "lasciata fuori" }; conti.saltate++; return; }
    x.d.sezione = gruppoImport(x);
    const corpo = perServer(inEditor(x.d));
    const sost = x.conflitto === "esiste" && x.scelta === "sostituisci", rin = x.conflitto && x.scelta === "rinomina";
    if (sost) { corpo.id = x.esiste.id; corpo.versione = x.esiste.versione; }
    if (rin) corpo.nome = x.nomeNuovo;
    return api("POST", "", corpo).then(j => {
      aggiornaLista(j.distinta);
      /* sostituita una distinta in archivio: torna attiva, e' quella che si e' appena scelta */
      if (sost && x.esiste.archiviata) return api("POST", "", { azione: "archivia", id: j.distinta.id, archivia: false }).then(k => aggiornaLista(k.distinta));
    }).then(() => {
      x.esito = { ok: true, testo: sost ? "sostituita" : rin ? "aggiunta come «" + x.nomeNuovo + "»" : "importata" };
      if (sost) conti.sostituite++; else if (rin) conti.rinominate++; else conti.nuove++;
    }).catch(e => { x.esito = { ok: false, msg: e.message }; });
  }), Promise.resolve());
  return giro.then(() => {
    I.corso = false;
    const fatte = conti.nuove + conti.sostituite + conti.rinominate;
    const dett = [conti.sostituite ? conti.sostituite + " sostituite" : "", conti.rinominate ? conti.rinominate + " con un nome nuovo" : "",
      conti.saltate ? conti.saltate + " lasciate fuori" : ""].filter(Boolean).join(", ");
    S.msg = { ok: true, testo: (fatte === 1 ? "Importata 1 distinta" : "Importate " + fatte + " distinte") + (dett ? " (" + dett + ")." : ".") };
    if (I.blocchi.every(x => !x.scegli || (x.esito && x.esito.ok))) S.imp = null;
    dipingi();
  });
}

/* per le prove (check_foodcost.js): i conti e la lettura del foglio, senza passare dallo schermo */
V._foodcost = { numIt, calcola, confronto, puntiStorico, periodoFc, periodoStorico, periodoStorico, prezzoAl, sogliaRecente, indice, blocchiDa, grigliaTesto, daFile, daBlocco, cercaProdotti, chiaveGruppo, gruppoCanonico, mediaMenu, daCompletare, problemiDi, unitaQ, unitaFatture, uDefault, contaTxt, canUm, uTxt, stato: () => S };
})();
