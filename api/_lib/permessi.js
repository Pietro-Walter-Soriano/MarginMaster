/* MEDUZA · cosa puo' fare ciascun livello (D-072).
 *
 * Tre livelli. LV1 e' il dirigente: vede e fa tutto, e solo lui gestisce gli accessi —
 * non e' un permesso assegnabile, e' il livello. LV2 e LV3 sono il personale: partono dai
 * DEFAULT qui sotto, e il LV1 li cambia dal pannello Accessi (tabella `permesso_livello`).
 * Sopra il livello, ogni persona puo' avere le SUE eccezioni (D-148, tabella `permesso_utente`):
 * una flag personale vince su quella del livello; senza, la persona segue il livello. Il LV1
 * non ha eccezioni: ha tutto, sempre.
 *
 * PERCHE' "DATI CONTABILI" E' UN BLOCCO UNICO E NON UN PERMESSO PER SCHEDA. Le schede
 * contabili (Cruscotto, Quadro analitico, Referenze, Alert, Confronto, Promemoria, ...)
 * leggono tutte LO STESSO payload da /api/dati: fatturato, costi, margini, prezzi dei
 * fornitori, in un colpo solo. Un permesso "vede solo il Cruscotto" sarebbe una scheda
 * nascosta con i numeri di tutte le altre gia' dentro il browser, a un F12 di distanza.
 * Si promette solo cio' che il server sa mantenere: chi ne vede una, li riceve tutti, e
 * il pannello lo dice in chiaro. Separare davvero le schede vorrebbe dire tagliare il
 * payload per vista lato server — possibile, ma e' un altro lavoro.
 *
 * LE DIPENDENZE SI APPLICANO QUI, NON NELL'INTERFACCIA. "Scrivere promemoria" senza
 * "Dati contabili" non ha senso (il promemoria vive dentro le schede contabili): il
 * permesso effettivo e' concesso E dipendenza concessa. Cosi' una combinazione assurda
 * salvata nel database non apre niente per sbaglio.
 */
"use strict";

const CATALOGO = [
  { id: "contabili", nome: "Dati contabili — vedere",
    desc: "Cruscotto, Quadro analitico, Articoli, Alert prezzi, Confronto A/B, Promemoria, "
      + "Magazzino. Sono un blocco unico: chi ne vede una riceve tutti i numeri "
      + "contabili (fatturato, costi, margini, prezzi dei fornitori).",
    dipende: null },
  { id: "confronto_locali", nome: "Prezzi Tuka vs Meduza — vedere",
    desc: "Confrontare prezzi, statistiche e riferimenti d’acquisto. Richiede accesso a entrambi i locali; non apre l’archivio delle fatture.", dipende: "contabili" },
  /* D-129 (13/10, Walter): «mascherare al livello 2, di default mascherato, i totali delle macro,
     micro e sottocategorie, ma non del singolo prodotto». E' una MASCHERA DI LETTURA, non un
     segreto: i prodotti si vedono, quindi la somma si puo' rifare a mano. Il pannello lo dice. */
  { id: "totali_categorie", nome: "Totali per categoria — vedere",
    desc: "Spesa, quantità e percentuali sommate per macro, categoria, sottocategoria e micro-categoria "
      + "(Articoli, Alert prezzi, Conto economico). Senza, al loro posto «•••»; "
      + "i prezzi e la spesa del singolo prodotto si vedono comunque, quindi è una maschera, non un segreto.",
    dipende: "contabili" },
  { id: "promemoria", nome: "Promemoria — scrivere",
    desc: "Aggiungere, modificare e cancellare i promemoria.",
    dipende: "contabili" },
  { id: "prezzi_base", nome: "Benchmark — modificare",
    desc: "Scrivere a mano il benchmark e la sua unità (Articoli), e la zona dei prodotti "
      + "che la fattura non dice. Setup (categorie, emoji, cestino, centri…) non dipende da qui: è solo del livello 1.",
    dipende: "contabili" },
  { id: "preventivi", nome: "Preventivi — chiedere ai fornitori",
    desc: "Rubrica dei fornitori a cui chiedere un prezzo e invio della lista dei prodotti via "
      + "WhatsApp o e-mail (Preventivi, e «+ Preventivo» nella scheda di un articolo).",
    dipende: "contabili" },
  /* D-308 (Walter, 07/12): «si puo' dare accesso solo a food-cost, senza "Dati contabili"». Il Food cost NON dipende piu' dai contabili: chi lo ha
     senza di loro riceve da /api/dati_foodcost (api/_rotte/dati_foodcost.js) solo le righe di acquisto di cibo e bevande (prodotto, fornitore, unita',
     quantita', importo di riga), mai fatturato, costi, margini, totali per categoria o merce non alimentare. Il server decide cosa parte, non il browser. */
  { id: "foodcost", nome: "Food cost — distinte",
    desc: "Creare, modificare, importare e cancellare le distinte base dei piatti e vederne il "
      + "costo dai prezzi pagati (Food cost). Non richiede i dati contabili: senza, vede solo i prezzi "
      + "di cibo e bevande che servono alle distinte, non fatturato, costi o margini.",
    dipende: null },
  /* D-312 (Walter, 07/12: «il liv 2 deve vedere si le fatture MA solo quelle di food&beverage»). L'ARCHIVIO FATTURE ha due permessi a scala. «Tutte» (con i contabili: sono la
     stessa fonte, D-141) e «solo cibo e bevande»: le fatture con almeno una riga di FOOD o BEVERAGE (api/_lib/famiglie_fb.js, la stessa regola del Food cost), con l'XML
     di quelle sole; il filtro lo fa il SERVER su /api/fatture e /api/fattura. NON dipende dai contabili: si puo' dare a chi vede il Food cost e nient'altro. Attenzione:
     chi ha anche i dati contabili riceve comunque il payload intero (vedi la nota in testa), quindi per lui il taglio vale per la pagina Fatture, non per le altre schede. */
  { id: "fatture_tutte", nome: "Fatture — archivio completo",
    desc: "Tutte le fatture dei fornitori, di ogni genere (affitti, utenze, consulenze…), con l'XML. Richiede i dati contabili.",
    dipende: "contabili" },
  { id: "fatture_fb", nome: "Fatture — solo cibo e bevande",
    desc: "L'archivio Fatture limitato alle fatture che hanno almeno una riga di cibo o bevande (FOOD, BEVERAGE), con il loro XML. Le altre (affitti, utenze, consulenze…) non compaiono. "
      + "Non richiede i dati contabili. Con «Fatture — archivio completo» si vedono tutte.",
    dipende: null },
  { id: "fatture_riepilogo", nome: "Fatture — vedere il riepilogo",
    desc: "Mostra i cinque riquadri: Ricevute, Da pagare, Pagate, Scadute e non pagate, Periodo precedente. "
      + "Richiede i dati contabili e non dà accesso all’archivio: elenco, documenti e filtri seguono i loro permessi.",
    dipende: "contabili" },
  /* D-141: segnare una fattura pagata cambia lo stato che leggono tutti, quindi e' un permesso a parte, come i benchmark. */
  { id: "pagamenti", nome: "Fatture — segnare pagate",
    desc: "Segnare una fattura pagata (con la data) o di nuovo da pagare, nell'archivio Fatture.",
    dipende: "contabili" },
  /* D-190/D-191: UN SOLO permesso per tutta la sezione (richiesta di Walter, 27/10: «chi accede li' puo' fare tutto, per
     ora»): spesa e budget per centro, divisioni, liste della spesa, ordini ai fornitori, consegne, previsioni. Dipende dai
     totali per categoria (D-129) perche' mostra spesa SOMMATA per categoria: chi non li vede non deve riceverli da qui. */
  { id: "reparti", nome: "Centri di costo e ordini — tutto",
    desc: "Spesa e budget per centro (pizzeria, braceria, cucina, drink…), la divisione dei prodotti tra i centri, le liste della spesa, "
      + "gli ordini ai fornitori, le consegne e le previsioni. Chi ha questo permesso può anche modificare. "
      + "Richiede i totali per categoria: mostra spesa sommata per categoria.",
    dipende: "totali_categorie" },
  /* D-217 (Walter, 03/11): «un operatore puo' avere accesso a ordina e/o consegna, a scelta». Due permessi PIU' STRETTI di «reparti»: chi ha
     «Centri di costo e ordini — tutto» li ha entrambi (la dipendenza e' in `effettivi`), quindi nessun utente di oggi perde niente. Chi ha solo
     uno dei due vede la pagina Ordini e consegne (e i centri in sola lettura, che gli servono) ma non la spesa, i budget e le divisioni dei Centri. */
  { id: "ordini_crea", nome: "Ordini — creare",
    desc: "Compilare la lista della spesa dei centri, preparare gli ordini ai fornitori e segnarli inviati, tenere i numeri WhatsApp. "
      + "Non registra le consegne. Chi ha «Centri di costo e ordini — tutto» ce l'ha già.",
    dipende: null },
  { id: "ordini_consegna", nome: "Consegne — registrare",
    desc: "Registrare la merce arrivata di un ordine (per centro) e correggere o togliere una consegna. Vede la pagina Ordini e consegne in sola lettura; "
      + "non crea ordini né liste. Chi ha «Centri di costo e ordini — tutto» ce l'ha già.",
    dipende: null },
  /* D-219 (Walter, 04/11): la sezione Scontrini, che legge i dati della cassa (ZMenu) arrivati dal PC del locale. Permesso a parte: non
     passa dal payload contabile (fatture) e mostra operatore, coperti e tavolo di ogni scontrino, quindi si concede a chi serve. */
  { id: "cassa", nome: "Cassa — vedere gli scontrini",
    desc: "Gli scontrini battuti in cassa (ZMenu), giorno per giorno: cosa è stato venduto, a che tavolo, quanti coperti, l'operatore e i totali. "
      + "Sola lettura. Non richiede i dati contabili.",
    dipende: null },
  /* Dati ZMenu (Walter, 12/11): l'elenco dei dati che scarichiamo dalla cassa, da spuntare («serve / non serve»). Chi lo vede puo' anche spuntare:
     e' una lista di scelte, non un dato sensibile. Mostra solo nomi di colonne e un esempio di valore (mai le colonne riservate). Non richiede i contabili. */
  /* D-242 (Walter, 13/11): i costi che il cassetto fiscale non vede (fitto, assicurazioni, commissioni POS, imposte, rimborsi km...). Entrano nel Conto economico
     e nel Budget, quindi sono numeri dell'azienda: si vedono solo con i dati contabili, e si scrivono con questo permesso, spento di partenza (come i pagamenti). */
  { id: "costi_extra", nome: "Altri costi di gestione — registrare",
    desc: "Registrare, modificare e togliere i costi che non passano dalle fatture (fitto, assicurazioni, commissioni POS, fatture estere, carte di credito, imposte e tasse, "
      + "rimborsi chilometrici). Compaiono nel Conto economico e nel Budget. Richiede i dati contabili.",
    dipende: "contabili" },
  /* D-243 (Walter, 13/11): gli ORDINI DI SERVIZIO, i menu delle feste contrattualizzate. Tre permessi a scala: LEGGERE (la cucina vede menu, persone e note, mai un
     prezzo), COMPILARE (scrivere gli ordini) e LISTA DELLA SPESA (generarla, vedere quanto costa la materia prima, confermare gli acquisti: i costi nascono dai prezzi
     di fattura, quindi dipende dal Food cost). Il COSTO A PERSONA, i totali e le statistiche non sono un permesso: sono del solo livello 1 (come l'IBAN dei fornitori). */
  { id: "servizio", nome: "Ordini di servizio — vedere",
    desc: "Vedere gli ordini di servizio delle feste: data, occasione, menu scelto, quante persone e le note per la cucina. Non mostra prezzi. Non richiede i dati contabili.",
    dipende: null },
  /* D-309 (Walter, 07/12): «telefono cliente ecc. presenti di default al livello 2». I CONTATTI della festa (telefono, e-mail e indirizzo del cliente, il festeggiato e i
     referenti) si vedono e si scrivono con questo permesso; prezzo, acconto e costi riservati restano del solo livello 1. Aperto di partenza al LV2, quindi gli utenti di
     quel livello lo hanno da subito (nessuna riga nel database: vale il default). */
  { id: "servizio_cliente", nome: "Ordini di servizio — contatti del cliente",
    desc: "Vedere (e, con «compilare», scrivere) telefono, e-mail e indirizzo del cliente, il festeggiato e i referenti di una festa. Non mostra prezzi, acconti o costi.",
    dipende: "servizio" },
  { id: "servizio_modifica", nome: "Ordini di servizio — compilare",
    desc: "Creare, modificare, annullare ed eliminare le feste. Per il personale si concede solo dalla scheda Permessi della singola persona.",
    dipende: "servizio", soloPersonale: true },
  { id: "servizio_allestimento", nome: "Ordini di servizio — allestimento e servizi",
    desc: "Vedere allestimento, musica, servizi e campi personalizzati, anche in stampa. Per modificarli serve anche «compilare». Per il personale si concede solo alla singola persona.",
    dipende: "servizio", soloPersonale: true },
  { id: "servizio_spesa", nome: "Ordini di servizio — lista della spesa",
    desc: "Generare la lista della spesa di una festa dalle distinte del Food cost, vedere quanto costa la materia prima e confermare gli acquisti. Richiede «Food cost — distinte».",
    dipende: "foodcost" },
  { id: "tracciabilita", nome: "Tracciabilità — vedere",
    desc: "Schede di preparazione, lotti, materie prime (senza prezzi).",
    dipende: null },
  { id: "tracciabilita_modifica", nome: "Tracciabilità — compilare",
    desc: "Creare, modificare e cancellare schede di preparazione.",
    dipende: "tracciabilita" },
];
const IDS = new Set(CATALOGO.map(p => p.id));
const LIVELLI_STAFF = [2, 3];

/* CATEGORIE VISIBILI (D-167). Oltre ai permessi del catalogo, un livello e una persona possono NASCONDERE
 * singole categorie merceologiche (Pesce, Bevande, ...). Stanno nelle stesse tabelle (`permesso_livello`,
 * `permesso_utente`) con l'id «cat:<nome>» e `concesso` = la categoria si vede: nessuna riga vale «si vede»,
 * quindi una categoria nuova e' visibile a tutti finche' il dirigente non la toglie, e nessuna tabella nuova
 * (niente handoff verso il Pi). Come i totali per categoria (D-129) e' una MASCHERA DI LETTURA, non un segreto:
 * il payload resta uno solo (vedi la nota sui contabili qui sopra) e la maschera la applica il browser. */
const PREFISSO_CAT = "cat:";
const nomeCategoriaOk = n => typeof n === "string" && n.length >= 1 && n.length <= 120 && n.trim() === n && !/[\r\n\t]/.test(n);
/** Un id di permesso valido: uno del catalogo, o «cat:<nome>». */
const validoId = id => IDS.has(id) || (typeof id === "string" && id.startsWith(PREFISSO_CAT) && nomeCategoriaOk(id.slice(PREFISSO_CAT.length)));
const eCategoria = id => typeof id === "string" && id.startsWith(PREFISSO_CAT);

/* Default decisi il 29/09 (D-072): il LV2 e' chi lavora in ufficio/sala e legge i numeri,
 * ma i benchmark — che cambiano gli alert per tutti — restano al dirigente. Il LV3 e' la
 * cucina: tracciabilita' completa, niente contabilita'. I preventivi (D-108) vanno con chi fa
 * gli acquisti in ufficio: il LV2 si', la cucina no. Il food cost (D-118) legge i prezzi pagati,
 * quindi il LV2 lo ha e la cucina no finche' il dirigente non lo apre (dal D-308 non richiede piu' i contabili). I totali per
 * categoria (D-129) partono mascherati: li apre il dirigente. Il segno «pagata» (D-141) resta al
 * dirigente finche' non lo apre: e' lo stato dei debiti verso i fornitori, non una nota di lavoro. */
const DEFAULT = {
  2: { contabili: true, confronto_locali: true, totali_categorie: false, promemoria: true, prezzi_base: false, preventivi: true, foodcost: true, fatture_tutte: false, fatture_fb: true, fatture_riepilogo: false, pagamenti: false, reparti: false, ordini_crea: false, ordini_consegna: false, cassa: false, costi_extra: false, servizio: true, servizio_cliente: true, servizio_modifica: false, servizio_allestimento: false, servizio_spesa: false, tracciabilita: true, tracciabilita_modifica: true },
  3: { contabili: false, confronto_locali: false, totali_categorie: false, promemoria: false, prezzi_base: false, preventivi: false, foodcost: false, fatture_tutte: false, fatture_fb: false, fatture_riepilogo: false, pagamenti: false, reparti: false, ordini_crea: false, ordini_consegna: false, cassa: false, costi_extra: false, servizio: true, servizio_cliente: false, servizio_modifica: false, servizio_allestimento: false, servizio_spesa: false, tracciabilita: true, tracciabilita_modifica: true },
};

const ha = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
/* «reparti» (tutto) implica i due permessi degli ordini: si applica DOPO le dipendenze, sul valore effettivo */
const IMPLICATI_DA_REPARTI = ["ordini_crea", "ordini_consegna"];

function tutti() {
  const o = {};
  for (const p of CATALOGO) o[p.id] = true;
  o.accessi = true;
  return o;
}

/** Permessi effettivi di un livello, e di una persona di quel livello. `salvati` = { permesso:
 *  bool } del livello dal database, `personali` = le eccezioni della persona (D-148), che vincono.
 *  Possono mancare, o contenere id che il codice non conosce piu': si ignorano. Le dipendenze si
 *  applicano DOPO: un «Promemoria» personale senza «Dati contabili» non apre niente. */
function effettivi(livello, salvati, personali) {
  if (livello === 1) return tutti();
  const base = DEFAULT[livello];
  if (!base) return {};                         // livello sconosciuto: niente, non "come LV3"
  const grezzo = {};
  for (const p of CATALOGO) {
    const v = ha(personali, p.id) ? personali[p.id] : p.soloPersonale ? false : ha(salvati, p.id) ? salvati[p.id] : base[p.id];
    grezzo[p.id] = v === true;
  }
  /* La dipendenza si guarda sul valore EFFETTIVO della dipendenza, non su quello grezzo: con una catena (D-190:
     reparti → totali_categorie → contabili) un anello spento deve spegnere tutti quelli dopo.
     Il catalogo elenca sempre la dipendenza prima di chi ne dipende, quindi `out` e' gia' calcolato. */
  const out = {};
  for (const p of CATALOGO) out[p.id] = grezzo[p.id] && (!p.dipende || out[p.dipende] === true);
  for (const id of IMPLICATI_DA_REPARTI) if (out.reparti === true) out[id] = true;
  out.accessi = false;
  return out;
}

/** Il valore che un livello ha quando non c'e' una riga: il default del catalogo, e «si vede» per le categorie. */
function predefinito(livello, id) {
  if (eCategoria(id)) return true;
  return !!(DEFAULT[livello] && DEFAULT[livello][id]);
}

/** I nomi delle categorie che questa persona NON vede: la sua riga vince su quella del livello, che vince sul
 *  «si vede» di partenza. Il livello 1 le vede tutte. Id sconosciuti o malformati si ignorano. */
function nascoste(livello, salvati, personali) {
  if (livello === 1 || !DEFAULT[livello]) return [];
  const chiavi = new Set();
  for (const o of [salvati, personali]) if (o && typeof o === "object") for (const k of Object.keys(o)) if (validoId(k) && eCategoria(k)) chiavi.add(k);
  const out = [];
  for (const k of chiavi) {
    const v = ha(personali, k) ? personali[k] : ha(salvati, k) ? salvati[k] : true;
    if (v === false) out.push(k.slice(PREFISSO_CAT.length));
  }
  return out.sort((a, b) => a.localeCompare(b, "it"));
}

/** Il livello 1 (o l'accesso d'emergenza): Setup e le sue scritture non sono un permesso assegnabile (D-312, Walter 07/12: «setup accessibile solo a livello 1»). */
function eLivello1(sess) { return !!sess && (sess.livello === 1 || sess.fonte === "env"); }

/** La sessione puo' `permesso`? Una sessione senza permessi non puo' niente. */
function puo(sess, permesso) {
  return !!(sess && sess.permessi && sess.permessi[permesso] === true);
}

module.exports = { CATALOGO, IDS, LIVELLI_STAFF, DEFAULT, PREFISSO_CAT, validoId, eCategoria, predefinito, nascoste,
  tutti, effettivi, puo, eLivello1 };
