/* MEDUZA · il catalogo dei dati ZMenu che scarichiamo, spiegato in italiano (sezione «Dati ZMenu»).
 *
 * A cosa serve. Chi conosce la cassa (Tony) deve dire quali dati di ZMenu ci servono davvero. La pagina e' CORTA di proposito (Walter, 12/11):
 *   1. cio' che l'app usa gia' (Scontrini e Stats) NON si mostra: e' deciso. L'elenco USATE e' ricavato da api/_rotte/vendite.js e lo controlla la prova.
 *   2. cio' che scarichiamo e NON usiamo si mostra AGGREGATO, per argomento («Documento fiscale», «Sconti e prezzi cambiati»…): una sola scelta per
 *      argomento, e i campi che lo compongono come dettaglio da aprire. Niente esempi di valori.
 *   3. le anagrafiche intere che scarichiamo e non usiamo (tavoli, gruppi, reparti, pagamenti) sono una voce ciascuna, senza elencare le colonne.
 *   4. di ogni tabella, i dati che NON scarichiamo e che nessuno sa spiegare si danno SOLO in aggregato (quanti sono, di che famiglia) con una domanda
 *      sola: «manca qualcosa?». Le altre tabelle di ZMenu (centinaia) non si mostrano.
 * Le descrizioni sono DEDOTTE DAI NOMI dei campi (nessuna documentazione ufficiale): la pagina lo dice.
 *
 * Le COLONNE scaricate non sono scritte qui (una sola fonte, api/_rotte/zmenu.js: COLONNE); qui ci sono i testi, quali sono USATE e come si raggruppano
 * le altre. check_zmenu_scelte.js pretende che ogni colonna scaricata sia o usata o in un argomento, e mai in due.
 *
 * Le scelte si salvano in `zmenu_scelta`: un argomento = (tabella «_argomento», colonna = id dell'argomento); un'anagrafica = (la sua tabella, «»);
 * i dati non scaricati di una tabella = (la tabella, «_altri»).
 *
 * `componi` e' pura: prende cio' che c'e' sul database (struttura arrivata dal plugin, scelte fatte) e restituisce la pagina gia' pronta.
 */
"use strict";

const ARGOMENTO = "_argomento", ALTRI = "_altri";

/* Le tabelle che il plugin manda. `usata`: la legge la sezione Scontrini (vendite.js). Quelle non usate sono voci a se' nella pagina. */
const TABELLE = [
  { tabella: "transactions", nome: "Scontrini (testata)", usata: true },
  { tabella: "trans_articles", nome: "Righe degli scontrini", usata: true },
  { tabella: "trans_tables", nome: "Tavolo di ogni scontrino", usata: true },
  { tabella: "articles", nome: "Articoli (piatti e prodotti)", usata: true },
  { tabella: "restaurant_halls", nome: "Sale", usata: true },
  { tabella: "operators", nome: "Operatori", usata: true },
  { tabella: "foxmenu_time_slots", nome: "Fasce orarie", usata: true },
  { tabella: "foxmenu_service_types", nome: "Tipi di servizio", usata: true },
  { tabella: "transaction_causals", nome: "Causali degli scontrini", usata: true },
  { tabella: "restaurant_tables", nome: "Tavoli del locale", usata: false,
    desc: "I tavoli di ogni sala, con il loro codice.",
    perche: "Servirebbe a leggere le vendite per tavolo e per sala (oggi leggiamo solo il numero del tavolo scritto sullo scontrino)." },
  { tabella: "groups", nome: "Gruppi dei piatti", usata: false,
    desc: "I nomi dei gruppi e delle categorie con cui sono organizzati gli articoli (antipasti, pizze, birre…).",
    perche: "Servirebbe a dare un nome ai gruppi degli articoli e a raggruppare le vendite per categoria." },
  { tabella: "production_centers", nome: "Reparti di produzione", usata: false,
    desc: "I reparti a cui va la comanda (cucina, forno, bar…).",
    perche: "Servirebbe a collegare le vendite ai centri di costo (pizzeria, braceria, bar…)." },
  { tabella: "payments", nome: "Pagamenti", usata: false,
    desc: "Le forme di pagamento registrate (contanti, carta…).",
    perche: "Servirebbe a sapere come pagano i clienti e a riconciliare gli incassi." },
];

/* Cosa significa ogni colonna che scarichiamo dalle tre tabelle grandi. */
const DESC = {
  transactions: {
    id: "Numero interno dello scontrino",
    trans_num: "Numero dello scontrino",
    split_num: "Numero della parte, quando il conto è stato diviso",
    trans_date: "Data e ora in cui è stato battuto",
    bookkeeping_date: "Giornata di cassa (la serata resta insieme anche dopo mezzanotte)",
    beginning_timestamp: "Ora in cui è stato aperto il tavolo",
    total_amount: "Totale dello scontrino",
    notprinted_amount: "Importo non stampato",
    tax_amount: "IVA dello scontrino",
    total_expenses: "Spese aggiunte (per esempio il servizio)",
    pricelevel_id: "Listino usato",
    guests_num: "Coperti",
    lines_number: "Numero di righe dello scontrino",
    till_id: "Cassa che l'ha battuto",
    shop_id: "Punto vendita",
    foxmenu_till_id: "Cassa (come la vede FoxMenu)",
    operator_id: "Operatore che ha battuto lo scontrino",
    table_operator_id: "Operatore che serviva il tavolo",
    foxmenu_cash_operator_id: "Operatore di cassa (FoxMenu)",
    transaction_causal_id: "Causale (per esempio pranzo di lavoro)",
    foxmenu_time_slot_id: "Fascia della giornata (pranzo, cena…)",
    foxmenu_service_type_id: "Tipo di servizio (tavoli, bar…)",
    foxmenu_booking_id: "Prenotazione collegata",
    foxmenu_tad_typeorder: "Tipo di ordine (asporto, domicilio)",
    foxmenu_tad_channel: "Canale da cui è arrivato l'ordine",
    fiscal_receipt: "È uno scontrino fiscale",
    fiscal_invoice: "È una fattura",
    fiscal_credit_note: "È una nota di credito",
    fiscal_bill: "È un conto non fiscale",
  },
  trans_articles: {
    transaction_id: "Scontrino a cui appartiene la riga",
    hash_code: "Identificativo della riga",
    article_id: "Articolo battuto",
    qty_weight: "Quantità o peso",
    price: "Totale della riga (non il prezzo unitario)",
    taxable_amount: "Imponibile della riga",
    vat_percent: "Aliquota IVA %",
    vat_id: "Codice IVA",
    discount: "Sconto sulla riga",
    promotion_discount: "Sconto da promozione",
    service_percent: "Percentuale di servizio",
    service: "Importo del servizio",
    reference_price: "Prezzo di listino dell'articolo",
    pricelevel_unit_price: "Prezzo unitario del listino usato",
    price_overridden: "Il prezzo è stato cambiato a mano",
    price_modification_causal_id: "Motivo del cambio prezzo",
    input_timestamp: "Ora in cui è stata battuta la riga",
    foxmenu_order_time: "Ora in cui è stata ordinata",
    foxmenu_call_time: "Ora in cui è stata chiamata in sala",
    operator_id: "Operatore che ha battuto la riga",
    till_id: "Cassa",
    foxmenu_till_id: "Cassa (FoxMenu)",
    menu_id: "Menu a cui appartiene",
    menu_order_num: "Posizione dentro il menu",
    foxmenu_combo_id: "Combinazione (menu composto)",
    foxmenu_course_order: "Portata (antipasto, primo…)",
    article_category: "Categoria dell'articolo",
    foxmenu_cost_center_id: "Centro di costo",
    foxmenu_time_slot_id: "Fascia della giornata",
    causal_id: "Causale della riga (omaggio, storno…)",
    causal_operator_id: "Operatore che ha applicato la causale",
    uom_id: "Unità di misura",
    owner_hash_code: "Lega una variante al suo piatto",
    addition_article_hash_code: "Lega un'aggiunta al suo piatto",
    supplement_article_hash_code: "Lega un supplemento al suo piatto",
    subsidized_amount: "Importo agevolato",
  },
  articles: {
    id: "Numero interno dell'articolo",
    code: "Codice",
    description: "Nome dell'articolo",
    short_description: "Nome breve",
    is_valid: "È ancora in uso",
    valid_from: "In uso dal",
    valid_to: "In uso fino al",
    group_a_id: "Gruppo A", group_b_id: "Gruppo B", group_c_id: "Gruppo C",
    group_d_id: "Gruppo D", group_e_id: "Gruppo E", group_f_id: "Gruppo F",
    abc_group_id: "Gruppo ABC",
    article_type: "Tipo di articolo",
    course_id: "Portata",
    vat1_id: "IVA 1", vat2_id: "IVA 2", vat3_id: "IVA 3", vat4_id: "IVA 4",
    production_center_id: "Reparto di produzione",
    reference_price: "Prezzo di listino",
    measure_unit: "Unità di misura",
    measure_unit_id: "Codice dell'unità di misura",
    uom_group_id: "Gruppo di unità di misura",
    non_food: "Non è cibo",
    is_addition: "È un'aggiunta",
    is_container: "È un contenitore",
    is_supplement: "È un supplemento",
    addition_article_id: "Aggiunta collegata",
    no_discount: "Non si può scontare",
    conservation_days: "Giorni di conservazione",
    traceable: "È tracciabile",
  },
};

/* COSA L'APP USA GIA' (sezione Scontrini e Stats, api/_rotte/vendite.js): non si chiede a nessuno, e' deciso. Per le tabelle piccole (decodifiche) le colonne che
   vendite.js legge davvero. check_zmenu_scelte.js controlla che ogni nome compaia in vendite.js. */
const USATE = {
  transactions: ["id", "trans_num", "split_num", "trans_date", "bookkeeping_date", "total_amount", "guests_num", "till_id", "operator_id",
    "transaction_causal_id", "foxmenu_time_slot_id", "foxmenu_service_type_id"],
  trans_articles: ["transaction_id", "hash_code", "article_id", "qty_weight", "price", "vat_percent", "discount", "input_timestamp", "foxmenu_order_time",
    "foxmenu_call_time", "owner_hash_code"],
  articles: ["id", "description"],
  trans_tables: ["transaction_id", "hall_num", "table_num", "opening_time"],
  restaurant_halls: ["id", "code", "description"],
  operators: ["id", "description"],
  foxmenu_time_slots: ["id", "description"],
  foxmenu_service_types: ["id", "description"],
  transaction_causals: ["id", "description"],
};

/* COSA SCARICHIAMO E NON USIAMO, per argomento: UNA scelta per argomento («serve / non serve»), i campi come dettaglio. Solo colonne con una spiegazione
   dedotta dal nome: le altre non si chiedono. Un argomento puo' toccare piu' tabelle: [tabella, colonna]. */
const GRUPPI = [
  { id: "fiscale", nome: "Documento fiscale",
    desc: "Se lo scontrino è fiscale, una fattura, una nota di credito o un conto non fiscale.",
    perche: "Servirebbe a separare gli incassi veri dai conti non fiscali e a trovare fatture e note di credito.",
    voci: [["transactions", "fiscal_receipt"], ["transactions", "fiscal_invoice"], ["transactions", "fiscal_credit_note"], ["transactions", "fiscal_bill"]] },
  { id: "importi", nome: "Importi, IVA e servizio",
    desc: "Oltre al totale: IVA dello scontrino, spese aggiunte, importo non stampato; e per ogni riga imponibile, codice IVA, servizio e importo agevolato.",
    perche: "Servirebbe a dividere imponibile e IVA per aliquota esatta e a sapere quanto servizio si incassa.",
    voci: [["transactions", "tax_amount"], ["transactions", "total_expenses"], ["transactions", "notprinted_amount"], ["trans_articles", "taxable_amount"],
      ["trans_articles", "vat_id"], ["trans_articles", "service"], ["trans_articles", "service_percent"], ["trans_articles", "subsidized_amount"]] },
  { id: "sconti", nome: "Sconti, promozioni e prezzi cambiati",
    desc: "Sconto da promozione, prezzo di listino, prezzo modificato a mano e il motivo della modifica.",
    perche: "Servirebbe a vedere quanto si perde in promozioni e a controllare i prezzi cambiati in cassa.",
    voci: [["trans_articles", "promotion_discount"], ["trans_articles", "reference_price"], ["trans_articles", "pricelevel_unit_price"], ["trans_articles", "price_overridden"],
      ["trans_articles", "price_modification_causal_id"], ["transactions", "pricelevel_id"]] },
  { id: "consegna", nome: "Asporto, domicilio e prenotazioni",
    desc: "Tipo e canale dell'ordine (asporto, domicilio) e prenotazione collegata.",
    perche: "Servirebbe a separare i ricavi del tavolo da quelli di asporto e delivery e a collegare le prenotazioni.",
    voci: [["transactions", "foxmenu_tad_typeorder"], ["transactions", "foxmenu_tad_channel"], ["transactions", "foxmenu_booking_id"]] },
  { id: "chi", nome: "Chi ha servito, chi ha battuto e da quale cassa",
    desc: "L'operatore che serviva il tavolo e quello di cassa; per ogni riga operatore, cassa, fascia e causale (omaggio, storno…); punto vendita.",
    perche: "Servirebbe a valutare i camerieri sul servizio al tavolo e a controllare chi fa omaggi e storni.",
    voci: [["transactions", "table_operator_id"], ["transactions", "foxmenu_cash_operator_id"], ["transactions", "shop_id"], ["transactions", "foxmenu_till_id"],
      ["trans_articles", "operator_id"], ["trans_articles", "till_id"], ["trans_articles", "foxmenu_till_id"], ["trans_articles", "causal_id"],
      ["trans_articles", "causal_operator_id"], ["trans_articles", "foxmenu_time_slot_id"]] },
  { id: "tempi", nome: "Apertura del tavolo e numero di righe",
    desc: "L'ora in cui il tavolo è stato aperto e quante righe ha lo scontrino.",
    perche: "Servirebbe a misurare quanto resta un tavolo e a leggere l'affluenza per fascia oraria.",
    voci: [["transactions", "beginning_timestamp"], ["transactions", "lines_number"]] },
  { id: "portate", nome: "Portata e menu",
    desc: "In che portata è stato ordinato il piatto (antipasto, primo…) e a quale menu o combinazione appartiene.",
    perche: "Servirebbe a leggere l'ordine delle portate e a vendere i menu composti come un solo prodotto.",
    voci: [["trans_articles", "foxmenu_course_order"], ["trans_articles", "menu_id"], ["trans_articles", "menu_order_num"], ["trans_articles", "foxmenu_combo_id"]] },
  { id: "aggiunte", nome: "Aggiunte, supplementi e contenitori",
    desc: "Il collegamento di aggiunte e supplementi al loro piatto (oltre alle varianti, che già leggiamo) e se una voce è cibo, aggiunta o contenitore.",
    perche: "Servirebbe a sapere quanto rende ogni aggiunta e a non contarla come un piatto nelle classifiche.",
    voci: [["trans_articles", "addition_article_hash_code"], ["trans_articles", "supplement_article_hash_code"], ["articles", "addition_article_id"],
      ["articles", "is_addition"], ["articles", "is_supplement"], ["articles", "is_container"], ["articles", "non_food"]] },
  { id: "categoria", nome: "Categoria, centro di costo e unità di misura",
    desc: "La categoria e il centro di costo assegnati alla riga dalla cassa, e l'unità in cui si vende (pezzo, peso, litro).",
    perche: "Servirebbe a incrociare le vendite con i centri di costo e a sommare le quantità vendute in modo corretto.",
    voci: [["trans_articles", "foxmenu_cost_center_id"], ["trans_articles", "article_category"], ["trans_articles", "uom_id"], ["articles", "measure_unit"],
      ["articles", "measure_unit_id"], ["articles", "uom_group_id"]] },
  { id: "gruppi_articolo", nome: "Gruppi e reparto del piatto",
    desc: "A quali gruppi, categoria, portata e reparto di produzione appartiene ogni piatto o prodotto.",
    perche: "Servirebbe a raggruppare le vendite per categoria (pizze, birre…) e per reparto, e a collegarle ai centri di costo.",
    voci: [["articles", "group_a_id"], ["articles", "group_b_id"], ["articles", "group_c_id"], ["articles", "group_d_id"], ["articles", "group_e_id"], ["articles", "group_f_id"],
      ["articles", "abc_group_id"], ["articles", "production_center_id"], ["articles", "course_id"], ["articles", "article_type"]] },
  { id: "listino", nome: "Prezzo di listino e IVA del piatto",
    desc: "Il prezzo di listino dell'articolo e i suoi codici IVA.",
    perche: "Servirebbe a confrontare il prezzo di listino con quello battuto e a conoscere l'IVA di ogni piatto.",
    voci: [["articles", "reference_price"], ["articles", "vat1_id"], ["articles", "vat2_id"], ["articles", "vat3_id"], ["articles", "vat4_id"]] },
  { id: "carta", nome: "Piatti ancora in carta, nome breve e codice",
    desc: "Se l'articolo è ancora in uso, fra quali date è valido, il suo codice e il nome breve.",
    perche: "Servirebbe a distinguere i piatti in carta da quelli tolti e a vedere quando sono stati introdotti.",
    voci: [["articles", "is_valid"], ["articles", "valid_from"], ["articles", "valid_to"], ["articles", "code"], ["articles", "short_description"]] },
  { id: "tracciabilita", nome: "Conservazione e tracciabilità",
    desc: "I giorni di conservazione dell'articolo, se è tracciabile e se non si può scontare.",
    perche: "Servirebbe a collegare i piatti alla tracciabilità (HACCP) e alle scadenze.",
    voci: [["articles", "conservation_days"], ["articles", "traceable"], ["articles", "no_discount"]] },
];

/* Stesso criterio del plugin (plugin_zmenu/main.py: SENSIBILE): i valori di queste colonne escono dal PC del locale come «***». */
const SENSIBILE = /pass|pwd|secret|token|iban|card|carta|cvv|(^|_)pin($|_)|mail|phone|telefon|cellul|mobile|indirizz|address|fiscal|codfisc|surname|cognome/i;

const SEP = "\u0001";
const isoDi = v => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));
const famiglia = nome => (SENSIBILE.test(nome) ? "dati riservati" : String(nome).split("_")[0].toLowerCase());

/** Le colonne che una tabella scarica (le sa il filtro del server) e quelle che conosciamo (usate o in un argomento). */
function colonneNote(tabella) {
  const s = new Set(USATE[tabella] || []);
  for (const g of GRUPPI) for (const [t, c] of g.voci) if (t === tabella) s.add(c);
  return s;
}

/**
 * @param {object[]} p.struttura  righe di zmenu_struttura {tabella, colonne:[{nome,tipo}], righe_n}
 * @param {object[]} p.scelte     righe di zmenu_scelta {tabella, colonna, serve, nota, chi, quando}
 */
function componi({ struttura, scelte, scelte_ok, struttura_ok }) {
  const mS = new Map((struttura || []).map(r => [r.tabella, r]));
  const mSc = new Map((scelte || []).map(r => [r.tabella + SEP + r.colonna, r]));
  const sceltaDi = (t, c) => {
    const r = mSc.get(t + SEP + c);
    return r ? { serve: r.serve === true ? true : r.serve === false ? false : null, nota: r.nota || "", chi: r.chi || null, quando: isoDi(r.quando) } : null;
  };
  const nomiT = new Map(TABELLE.map(t => [t.tabella, t.nome]));

  /* 1. gli argomenti: cio' che scarichiamo e non usiamo */
  const argomenti = GRUPPI.map(g => ({
    id: g.id, nome: g.nome, desc: g.desc, perche: g.perche,
    campi: g.voci.map(([t, c]) => ({ tabella: t, tabella_nome: nomiT.get(t) || t, nome: c, desc: (DESC[t] || {})[c] || "" })),
    scelta: sceltaDi(ARGOMENTO, g.id),
  }));

  /* 2. le anagrafiche intere scaricate e non usate */
  const anagrafiche = TABELLE.filter(t => !t.usata).map(t => {
    const s = mS.get(t.tabella);
    return { tabella: t.tabella, nome: t.nome, desc: t.desc, perche: t.perche, righe_n: s && s.righe_n != null ? Number(s.righe_n) : null,
      in_struttura: !!s, scelta: sceltaDi(t.tabella, "") };
  });

  /* 3. di ogni tabella che leggiamo, quanto NON conosciamo: solo aggregato (quanti, di che famiglia). Serve a capire se ci perdiamo qualcosa. */
  const altri = [];
  for (const t of TABELLE.filter(x => x.usata)) {
    const s = mS.get(t.tabella);
    if (!s || !Array.isArray(s.colonne)) continue;
    const note = colonneNote(t.tabella);
    const resto = s.colonne.map(c => c.nome).filter(n => !note.has(n));
    if (!resto.length) continue;
    const fam = new Map();
    for (const n of resto) { const f = famiglia(n); fam.set(f, (fam.get(f) || 0) + 1); }
    const ord = [...fam.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    altri.push({ tabella: t.tabella, nome: t.nome, n: resto.length, totale: s.colonne.length, righe_n: s.righe_n != null ? Number(s.righe_n) : null,
      famiglie: ord.slice(0, 6).map(([f, n]) => ({ f, n })), altre_famiglie: Math.max(0, ord.length - 6), scelta: sceltaDi(t.tabella, ALTRI) });
  }

  const usati = Object.values(USATE).reduce((a, l) => a + l.length, 0);
  return { schema_ok: true, scelte_ok: scelte_ok !== false, struttura_ok: struttura_ok !== false, usati, argomenti, anagrafiche, altri };
}

/** Le voci su cui si puo' scegliere: (tabella, colonna) come li salva `zmenu_scelta`. */
function vociValide(stato) {
  const s = new Set();
  for (const a of stato.argomenti) s.add(ARGOMENTO + SEP + a.id);
  for (const a of stato.anagrafiche) s.add(a.tabella + SEP);
  for (const a of stato.altri) s.add(a.tabella + SEP + ALTRI);
  return s;
}

module.exports = { TABELLE, DESC, USATE, GRUPPI, SENSIBILE, SEP, ARGOMENTO, ALTRI, componi, vociValide };
