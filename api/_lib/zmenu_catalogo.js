/* MEDUZA · il catalogo dei dati ZMenu che scarichiamo, spiegato in italiano (sezione «Dati ZMenu»).
 *
 * A cosa serve. Tony (o chi conosce la cassa) deve poter dire, voce per voce, quali dati di ZMenu servono davvero. Per
 * farlo gli si mostra l'elenco di cio' che il plugin del locale scarica (api/_rotte/zmenu.js: ANAGRAFICA e COLONNE) con
 * una spiegazione leggibile, l'esempio di un valore vero e, per le tabelle grandi, anche le colonne che OGGI non scarichiamo.
 *
 * Le descrizioni sono DEDOTTE DAI NOMI dei campi di ZMenu (nessuna documentazione ufficiale): la pagina lo dice, e chi sa
 * correggere lo scrive nella nota. Le COLONNE scaricate non sono scritte qui: arrivano da zmenu.js (una sola fonte), qui
 * c'e' solo il testo; check_zmenu_scelte.js pretende che ogni colonna scaricata abbia la sua descrizione.
 *
 * `componi` e' pura: prende cio' che c'e' sul database (struttura arrivata dal plugin, scelte fatte) e restituisce la
 * pagina gia' pronta. Niente accesso al database qui, cosi' si prova senza.
 */
"use strict";

/* Le tabelle che il plugin manda, nell'ordine in cui le si mostra. `quando`: ogni giorno = giorno per giorno; intera = riletta
   tutta a ogni giro (sono tabelle piccole). */
const TABELLE = [
  { tabella: "transactions", nome: "Scontrini (testata)", quando: "ogni giorno",
    desc: "Una riga per scontrino: quando è stato battuto, da chi, il totale, quanti coperti, in che fascia e con che servizio." },
  { tabella: "trans_articles", nome: "Righe degli scontrini", quando: "ogni giorno",
    desc: "Una riga per ogni piatto o bevanda battuto: quantità, prezzo, sconto, IVA, chi l'ha battuto e a che ora è stato ordinato e portato." },
  { tabella: "trans_tables", nome: "Tavolo di ogni scontrino", quando: "ogni giorno",
    desc: "A quale sala e a quale tavolo appartiene lo scontrino, e quando il tavolo è stato aperto." },
  { tabella: "articles", nome: "Articoli (piatti e prodotti)", quando: "intera, a ogni giro",
    desc: "L'anagrafica di tutto ciò che si può battere: codice, nome, gruppi, reparto, IVA, unità di misura." },
  { tabella: "restaurant_halls", nome: "Sale", quando: "intera, a ogni giro",
    desc: "Le sale del locale (sala principale, esterno…)." },
  { tabella: "restaurant_tables", nome: "Tavoli del locale", quando: "intera, a ogni giro",
    desc: "I tavoli di ogni sala." },
  { tabella: "groups", nome: "Gruppi dei piatti", quando: "intera, a ogni giro",
    desc: "I nomi dei gruppi e delle categorie con cui sono organizzati gli articoli (antipasti, pizze, birre…)." },
  { tabella: "production_centers", nome: "Reparti di produzione", quando: "intera, a ogni giro",
    desc: "I reparti a cui va la comanda (cucina, forno, bar…)." },
  { tabella: "operators", nome: "Operatori", quando: "intera, a ogni giro",
    desc: "Camerieri e cassieri che battono gli scontrini. Cognomi, telefoni e indirizzi non escono mai dal PC del locale." },
  { tabella: "foxmenu_time_slots", nome: "Fasce orarie", quando: "intera, a ogni giro",
    desc: "Le fasce della giornata (pranzo, cena…)." },
  { tabella: "foxmenu_service_types", nome: "Tipi di servizio", quando: "intera, a ogni giro",
    desc: "Come si serve (tavoli, bar, asporto, domicilio…)." },
  { tabella: "transaction_causals", nome: "Causali degli scontrini", quando: "intera, a ogni giro",
    desc: "I motivi particolari di uno scontrino (pranzo di lavoro, omaggio, conto diviso…)." },
  { tabella: "payments", nome: "Pagamenti", quando: "intera, a ogni giro",
    desc: "Le forme di pagamento registrate (contanti, carta…)." },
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

/* Stesso criterio del plugin (plugin_zmenu/main.py: SENSIBILE): i valori di queste colonne escono dal PC del locale come «***». */
const SENSIBILE = /pass|pwd|secret|token|iban|card|carta|cvv|(^|_)pin($|_)|mail|phone|telefon|cellul|mobile|indirizz|address|fiscal|codfisc|surname|cognome/i;

const SEP = "\u0001";
const MAX_ESEMPIO = 48;

function esempioDi(campione, nome) {
  if (!Array.isArray(campione)) return null;
  for (const r of campione) {
    if (!r || typeof r !== "object" || !(nome in r)) continue;
    const v = r[nome];
    if (v === null || v === undefined || v === "") continue;
    const t = typeof v === "object" ? JSON.stringify(v) : String(v);
    return t.length > MAX_ESEMPIO ? t.slice(0, MAX_ESEMPIO) + "…" : t;
  }
  return null;
}
const isoDi = v => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

/**
 * @param {object} p
 * @param {object[]} p.struttura    righe di zmenu_struttura {tabella, colonne:[{nome,tipo}], righe_n, campione, agg}
 * @param {object[]} p.scelte       righe di zmenu_scelta {tabella, colonna, serve, nota, chi, quando}
 * @param {object}   p.colonneScaricate  zmenu.js COLONNE: {tabella: Set(colonne)}; una tabella assente da qui si scarica per intero
 */
function componi({ struttura, scelte, colonneScaricate, scelte_ok, struttura_ok }) {
  const mS = new Map((struttura || []).map(r => [r.tabella, r]));
  const mSc = new Map((scelte || []).map(r => [r.tabella + SEP + r.colonna, r]));
  const sceltaDi = (t, c) => {
    const r = mSc.get(t + SEP + c);
    return r ? { serve: r.serve === true ? true : r.serve === false ? false : null, nota: r.nota || "", chi: r.chi || null, quando: isoDi(r.quando) } : null;
  };
  const filtrate = colonneScaricate || {};
  const tabelle = [];

  for (const T of TABELLE) {
    const s = mS.get(T.tabella);
    const colS = s && Array.isArray(s.colonne) ? s.colonne : [];
    const tipo = new Map(colS.map(c => [c.nome, c.tipo]));
    /* una colonna riservata parte gia' mascherata («***»): l'esempio non dice niente, e si dichiara */
    const riga = (nome, scaricata) => {
      const riservata = SENSIBILE.test(nome);
      return { nome, tipo: tipo.get(nome) || null, desc: (DESC[T.tabella] || {})[nome] || "", scaricata,
        riservata, esempio: s && !riservata ? esempioDi(s.campione, nome) : null, scelta: sceltaDi(T.tabella, nome) };
    };
    let colonne;
    if (filtrate[T.tabella]) {
      /* tabella filtrata dal server: scarichiamo solo alcune colonne, ordinate come nella descrizione; il resto e' "non scaricato" */
      const giu = [...filtrate[T.tabella]];
      const ordine = Object.keys(DESC[T.tabella] || {});
      giu.sort((a, b) => { const x = ordine.indexOf(a), y = ordine.indexOf(b); return (x < 0 ? 999 : x) - (y < 0 ? 999 : y); });
      const set = new Set(giu);
      colonne = giu.map(n => riga(n, true)).concat(colS.filter(c => !set.has(c.nome)).map(c => riga(c.nome, false)));
    } else {
      /* tabella intera: scarichiamo tutte le colonne che ha (le conosciamo solo dopo che il plugin ha mandato la struttura) */
      colonne = colS.map(c => riga(c.nome, true));
    }
    tabelle.push({
      tabella: T.tabella, nome: T.nome, desc: T.desc, quando: T.quando, scaricata: true,
      righe_n: s && s.righe_n != null ? Number(s.righe_n) : null, n_colonne: colonne.length,
      in_struttura: !!s, scelta: sceltaDi(T.tabella, ""), colonne,
    });
  }

  /* le altre tabelle di ZMenu: oggi non le scarichiamo. Si vedono solo nomi e tipi delle colonne (mai un esempio di valore: non le abbiamo
     mai scelte, e potrebbero contenere dati di clienti), e si puo' dire se una tabella o una colonna serve. */
  const note = new Set(TABELLE.map(t => t.tabella));
  for (const s of (struttura || [])) {
    if (note.has(s.tabella)) continue;
    const cols = Array.isArray(s.colonne) ? s.colonne : [];
    tabelle.push({
      tabella: s.tabella, nome: s.tabella, desc: "", quando: "non scaricata", scaricata: false,
      righe_n: s.righe_n != null ? Number(s.righe_n) : null, n_colonne: cols.length, in_struttura: true, scelta: sceltaDi(s.tabella, ""),
      colonne: cols.map(c => ({ nome: c.nome, tipo: c.tipo || null, desc: "", scaricata: false, riservata: SENSIBILE.test(c.nome), esempio: null, scelta: sceltaDi(s.tabella, c.nome) })),
    });
  }
  return { schema_ok: true, scelte_ok: scelte_ok !== false, struttura_ok: struttura_ok !== false, tabelle };
}

/** Le voci su cui si puo' scegliere: ogni tabella (colonna «») e ogni sua colonna elencata. */
function vociValide(stato) {
  const s = new Set();
  for (const t of stato.tabelle) { s.add(t.tabella + SEP); for (const c of t.colonne) s.add(t.tabella + SEP + c.nome); }
  return s;
}

module.exports = { TABELLE, DESC, SENSIBILE, SEP, componi, vociValide };
