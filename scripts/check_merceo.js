#!/usr/bin/env node
/* MEDUZA · stadio di pipeline per il LIVELLO 0 (merceologia).
 *
 *   node scripts/check_merceo.js
 *
 * Verifica tre cose diverse, e sono diverse per un motivo:
 *   1. il config e' valido (token non vuoti, classi dichiarate);
 *   2. su un banco di casi SCRITTI A MANO la categoria e' quella giusta,
 *      compresi i decoy che una classificazione a substring sbaglia
 *      ("POLPETTE" non e' polpo, "DECORATA" non e' orata);
 *   3. sul CORPUS REALE la copertura in euro supera la soglia.
 *
 * Il punto 2 senza il punto 3 e' un test che si autoconferma; il punto 3 senza
 * il punto 2 non vede i falsi positivi, perche' una riga classificata male
 * conta come coperta. Servono entrambi.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const MER = require(path.join(ROOT, "src", "merceologia.js"));

const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "merceologia.json"), "utf8"));

/* Soglia sulla copertura in EURO della merce+nonfood sul corpus reale. Non e'
 * un gusto: sotto questo valore la vista "acquisti per categoria" mostra una
 * fetta "Non classificato" che la rende inutile come strumento di decisione. */
const SOGLIA_EURO = 92;
const SOGLIA_RIGHE = 85;

let ko = 0;
const fallito = m => { console.error("  ✗ " + m); ko++; };
const ok = m => console.log("  ✓ " + m);

/* ------------------------------------------------------------- 1. il config */
console.log("\n[1] config/merceologia.json");
const err = MER.valida(CFG);
if (err.length) { err.forEach(fallito); }
else ok(CFG.regole.length + " regole valide, " + Object.keys(CFG.classi).length + " classi dichiarate");

let C = null;
try { C = MER.classificatore(CFG); }
catch (e) { fallito(e.message); }
if (!C) { console.error("\n✗ MERCEOLOGIA KO: config non compilabile"); process.exit(1); }

/* --------------------------------------------------------- 2. banco di casi */
/* Ogni caso e' una descrizione REALE presa da data/reale (o un decoy costruito
 * per rompere una scorciatoia). `[desc, categoria, sottocategoria, classe]`.
 * `null` come categoria = deve restare non classificato.                     */
const CASI = [
  // la richiesta esplicita di Walter: il polpo e' Pesce > Molluschi cefalopodi
  ["POLPO SENEGAL T6(0.8/1.2)EL DIABL S **OCTOPUS VULGARIS", "Pesce", "Molluschi cefalopodi", "merce"],
  ["POLPO CONGELATO IQF T6 MAURITANIA (OCC) - 12KG", "Pesce", "Molluschi cefalopodi", "merce"],
  ["POLPO FR.CT/6", "Pesce", "Molluschi cefalopodi", "merce"],
  ["CALAMARO PUL INDIA U/10 IQF GR800SG **UROTEUTHIS DUVACELI", "Pesce", "Molluschi cefalopodi", "merce"],
  ["SEPPIA PULITA CONGELATA 100/200 IQF (CTC) - 5 KG", "Pesce", "Molluschi cefalopodi", "merce"],
  ["NERO DI SEPPIA IN VASO - 500G", "Pesce", "Molluschi cefalopodi", "merce"],
  // decoy: la scorciatoia "contiene POLP" li prenderebbe tutti e tre
  ["POLPETTE 15 GR CARNE TRAD. P. FORNO 3X1000 GR", "Carne", "Preparati di carne", "merce"],
  ["POLPACHEF FINE 5 KG (FALDA DA 3 PEZZI)", "Drogheria", "Condimenti e salse", "merce"],

  ["COZZE O MITILI - ALLEVATO ITALIA  - (MSM) - PESO VAR.", "Pesce", "Molluschi bivalvi", "merce"],
  ["MOLL.BIV.VIVI CT/10", "Pesce", "Molluschi bivalvi", "merce"],
  ["OSTRICA CONCAVA CAL.3 FRANCIA 3 KG **CRASSOSTREA GIGAS", "Pesce", "Molluschi bivalvi", "merce"],
  ["GAMBERO ROSSO DI GALLIPOLI", "Pesce", "Crostacei", "merce"],
  ["MAZZ.CODE SG/DEV.36/40P D G750SG **LITOPENAEUS VANNAMEI", "Pesce", "Crostacei", "merce"],
  ["SCAMPI IRL C/T PORCUPIN21/30K3SG CB **NEPHROPS NORVEGICUS", "Pesce", "Crostacei", "merce"],
  ["SPIGOLA INTERO FRESCO GRECIA 1000/1500 (BSS) - Peso var.", "Pesce", "Pesce fresco", "merce"],
  ["ROMBO CHIODATO INTERO FRESCO SPAGNA 1000/1500 (TUR)", "Pesce", "Pesce fresco", "merce"],
  ["SALMONE NORVEGIA A FILETTI TRIM C 1/1,4KG IVP X7KG C.", "Pesce", "Pesce lavorato e filetti", "merce"],
  ["FIL.TONNO A PINNE GIALLE DECONGELATO ATP", "Pesce", "Pesce lavorato e filetti", "merce"],
  ["ACCIUGHE FILETTO CANTABRICHE CALVISIUS 50G", "Pesce", "Conserve e specialita ittiche", "merce"],

  ["REALE BOV ADULTO CUORE LEG KG2/3,5 F IE", "Carne", "Bovino", "merce"],
  ["MACINATO BOV. SCOTTONA S/V", "Carne", "Bovino", "merce"],
  ["POLLO COTOLETTE MILANES GR200 KG3 C DIA", "Carne", "Avicolo", "merce"],
  ["COPPA SUINO S/O KG2/3 S/V C", "Carne", "Salumi e suino", "merce"],
  ["SALAME T.MILANO 1/2SV SORRENTI", "Carne", "Salumi e suino", "merce"],

  ["CUOR DI BURRATA AFF. VASC. 1KG", "Latticini", "Paste filate", "merce"],
  ["FIOR DI LATTE 167 G VASC.1KG", "Latticini", "Paste filate", "merce"],
  ["GRANA PADANO 1/8 (PESO 4/5KG)", "Latticini", "Formaggi stagionati", "merce"],
  ["BURRO 125 G", "Latticini", "Latte, panna e burro", "merce"],
  // decoy: "LATTE DI MANDORLA" non e' latte
  ["LATTE DI MANDORLA ML. 1000 LABADIA", "Bevande", "Succhi, te e latti vegetali", "merce"],

  ["INSALATA ICEBERG", "Ortofrutta", "Ortaggi da foglia", "merce"],
  ["MISTICANZA", "Ortofrutta", "Ortaggi da foglia", "merce"],
  ["DATTERINO GIALLO IN SUCCO 800G", "Drogheria", "Conserve e scatolame", "merce"],
  ["LIMONI", "Ortofrutta", "Frutta", "merce"],
  ["ANGURIA", "Ortofrutta", "Frutta", "merce"],
  // decoy: il limone dentro un gelato non e' frutta fresca
  ["DELIZIA LIMONE MONO 12PZ 110GR SAL DE RISO", "Gelateria e dessert", "Dessert pronti", "merce"],
  ["LEMONISSIMO X36", "Gelateria e dessert", "Gelato confezionato", "merce"],
  ["MAGNUM BOMBONIERA X 28", "Gelateria e dessert", "Gelato confezionato", "merce"],

  ["SEMOLA RIMACINATA 100% ITA 1KG", "Farine e pasta", "Farine e semole", "merce"],
  ["FUSILLONE- RIF. D.D.T. N.402 DEL 14/08/2026", "Farine e pasta", "Pasta fresca", "merce"],
  ["PANE DI MONTAGNA", "Pane e prodotti da forno", "Pane e focacce", "merce"],
  ["PANZEROTTINI POM/MOZ FORNO F.", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["CORNETTO CLASSICO X 24", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],

  ["BIRRA ALHAMBRA LAGER CL 33", "Bevande", "Birre", "merce"],
  ["ROSATO DI NEGROAMARO DOMODO IGP PUGL IA CL. 75", "Bevande", "Vini e spumanti", "merce"],
  ["COCA COLA LT 1.5", "Bevande", "Bibite e soft drink", "merce"],
  ["MISCELA CAFFÈ EXTRABAR // LOTTO CRT/158", "Bevande", "Caffe", "merce"],
  ["GIN BEEFEATER LT 1", "Bevande", "Liquori e distillati", "merce"],
  ["IL MARCHESE: 500 ML OLIO E.V.O. PRODOTTO ITALIANO.", "Drogheria", "Grassi e oli", "merce"],
  ["MAIONESE GASTRONOMICA 5KG HEIN", "Drogheria", "Condimenti e salse", "merce"],
  ["PEPE NERO MACINATO BS GR500 ITALDROGHE", "Drogheria", "Sale, zucchero e spezie", "merce"],

  ["TOVAGLIOLO 25X25 NERO PZ.100", "Materiali", "Monouso e packaging", "nonfood"],
  ["CANDEGGINA PROF. PIU' LT.4", "Materiali", "Materiale di consumo", "nonfood"],
  ["TOVAGLIA ROTONDA DIAM. 300", "Materiali", "Tessile e lavanderia", "nonfood"],
  ["CANDELA GALLEGGIANTE CM4.5 PZ20 PANNA", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["VITI TIRAFONDI TE 8X60 + RONDELLE", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["NC3MXX-BAG CONNETTORE XLR3 MASCHIO - NERO", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],

  // i 4 difetti misurati sul reale: qui devono NON essere merce
  ["SPESA PER LA VENDITA DI ENERGIA ELETTRICA - ENERGIA FASCIA F1", "Utenze", "Energia elettrica", "utenza"],
  ["FORNITURA GAS - IMPORTO ALIQUOTA ORDINARIA 22%", "Utenze", "Gas", "utenza"],
  ["QUOTA VARIABILE DEPURAZIONE", "Utenze", "Acqua e fognatura", "utenza"],
  ["TIM SENZA LIMITI XDSL 200MEGA 01/07/26 - 31/07/26", "Utenze", "Telefonia e connettivita", "utenza"],
  ["MEDIA BUYING // MEDIA BUYING ATTIVITÀ DI WEB MARKETING PER T", "Marketing e comunicazione", "Marketing e pubblicita", "servizio"],
  ["ELABORAZIONE CEDOLINI LUGLIO 2026", "Servizi", "Consulenze e paghe", "servizio"],
  ["CANONE DI NOLEGGIO HE541JB ALFA ROMEO JUNIOR 1.2 145CV", "Servizi", "Noleggi", "servizio"],
  ["BALLO SM FESTE PRIVATE E CIRCOLI", "Servizi", "Diritti e quote associative", "servizio"],
  ["FRIGOVETRINA KLIMAITALIA EKG 390 VG BLACK MATR. 02032026103", "Attrezzature", "Cucina, bar e impianti", "cespite"],
  ["INTEGRAZIONE/AUTOFATTURA TD17 ACQUISTO SERVIZI UE. CEDENTE", "Partite finanziarie", "Autofattura integrazione", "finanziario"],
  ["OMESSI SCONTI", "Partite finanziarie", "Sconti e bonus", "finanziario"],
  ["Costo Doc", "Partite finanziarie", "Spese accessorie", "finanziario"],

  /* ═════ FORMA CONTRO INGREDIENTE: il banco di `priorita` (23/09, D-062) ═════
   * Tutti casi REALI presi da data/reale. Prima del 23/09 la categoria la decideva la
   * POSIZIONE della regola nel file: il caso che ha aperto il filo e' il primo qui sotto,
   * segnalato da Walter. Ognuna di queste righe fallisce se qualcuno riordina le regole,
   * abbassa una priorita' o riallarga un token: e' questo che impedisce al difetto di
   * tornare in silenzio. Il criterio: LA FORMA DEL PRODOTTO BATTE L'INGREDIENTE/GUSTO. */
  ["VASETTO GELATO AL FIORDILATTE VAR. ALLA FRAGOLA, TIMO E LIMONE SENZA GLUTINE E SENZA LATTOSIO",
    "Gelateria e dessert", "Gelato confezionato", "merce"],
  ["GELATO FIORDILATTE 3KG", "Gelateria e dessert", "Gelato confezionato", "merce"],
  ["GELATO MANTECATO FIORDILATTE SENZA GLUTINE", "Gelateria e dessert", "Gelato confezionato", "merce"],
  ["RICOTTA E PERA MONO 12PZ 170GR SAL DE RISO", "Gelateria e dessert", "Dessert pronti", "merce"],
  ["CREMA CAFFE SL  BUSTA DA 1 Kg CT* 16 PZ", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["PANINETTI AL LATTE      NEW GR. 27   PZ  150", "Pane e prodotti da forno", "Pane e focacce", "merce"],
  ["PANINO HAMBURGER PRETAGLIATO GR. 85   PZ 50", "Pane e prodotti da forno", "Pane e focacce", "merce"],
  ["CROISSANT DRITTO BURRO GR. 60 -PRONTOFORNO", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["MG CROIS. BURRO VUOTO", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["THE AL LIMONE BIO PLOSE cl. 25", "Bevande", "Succhi, te e latti vegetali", "merce"],
  /* Il controcanto, e vale quanto i casi sopra: la priorita' NON deve rendere la gelateria
   * un buco nero che si mangia i latticini veri. Se questi cadono, le esclusioni sono
   * sbagliate o una priorita' e' stata alzata a caso. */
  ["MOZZARELLA FIORDILATTE KG 1", "Latticini", "Paste filate", "merce"],
  ["CUOR DI BURRATA VASC. 1 KG", "Latticini", "Paste filate", "merce"],
  ["CUOR DI PISTACCHIO KG 1", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["DATTERINO GIALLO IN SUCCO 800G", "Drogheria", "Conserve e scatolame", "merce"],
  ["DATTERINI GIALLI SUCCO 12X400GR \"LA CASARECCIA\"", "Drogheria", "Conserve e scatolame", "merce"],
  ["SUCCO DI ARANCIA LT 1", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["TORTINO PATATE GRATIN PREM G100PZ20", "Ortofrutta", "Ortaggi da radice e tuberi", "merce"],
  ["COZZE o MITILI - ALLEVATO ITALIA (TARANTO)  - (MSM) (Treccia) Peso var.",
    "Pesce", "Molluschi bivalvi", "merce"],
  ["MAZZANCOLLA TROPICALE ECUADOR BIKINI 20/30 12X900GR PESO NETTO", "Pesce", "Crostacei", "merce"],
  ["RIBEYE BOVINO URUGUAY THE BLACK/ SAN ALBERTO", "Carne", "Bovino", "merce"],
  ["MENTA IN VASO", "Ortofrutta", "Aromi ed erbe", "merce"],
  ["MENTA LABADIA ml. 1000", "Bevande", "Succhi, te e latti vegetali", "merce"],

  /* La natura CONTABILE batte la merceologia (priorita 20): un cespite resta un cespite
   * anche se la riga nomina acciaio, verniciatura o un acconto. Contava 36.436 € di opere
   * che finivano in Partite finanziarie perche' la descrizione comincia con "Acconto". */
  ["KIT DI MONTAGGIO PER OMBRELLONE DI PAGLIA DIAMETRO CM 210",
    "Attrezzature", "Arredo e attrezzature di spiaggia", "cespite"],
  ["BANCO REFRIGERATO A 3 ANTE L.150X75X75H CIAM\nCOMPLETO DI GRIGLIE DI FONDO",
    "Attrezzature", "Cucina, bar e impianti", "cespite"],

  /* ═════ JOLLY TROPPO CORTI: la famiglia "ORATA dentro DECORATA" (23/09) ═════
   * Difetti PREESISTENTI trovati mentre misuravo `priorita`, non causati da lei: `POLIP*`
   * agganciava 71 righe di POLIPROPILENE (1.193 € di contenitori gastronorm classificati
   * come polpo) e `MAZZ*` prendeva mazzi di fiori, mazzette e mazzuoli. Un jolly di 4-5
   * lettere non e' un token, e' un prefisso: aggancia in silenzio e nessuno lo vede,
   * perche' una riga in categoria plausibile non somiglia a un errore. */
  ["SAM\\ POLIPROP. BACINELLA GASTRONORM 1/1 CM.53X32,5X20", "Materiali", "Monouso e packaging", "nonfood"],
  ["SAM\\ ANELLO DISTANZIATORE POLIPROPILENE ART. 47605-23", "Materiali", "Monouso e packaging", "nonfood"],
  /* Non e' packaging (e' una cima nautica) ma nemmeno un polpo, che e' dove finiva prima:
     `POLIPROP*` resta un po' largo su questa riga da 1 € in tutto lo storico. Lo dichiaro
     invece di inseguirlo: restringerlo ulteriormente costerebbe un token per una riga,
     e la classe `nonfood` e' comunque quella giusta. */
  ["TRECCIA POLIPROPILEN", "Materiali", "Monouso e packaging", "nonfood"],
  ["MAZZO ORTENSIA X5 CM43", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["MAZZO LUMINOSO C/720 LUCI CM290 (IM6)", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["MAZZETTO ERBA", "Ortofrutta", "Aromi ed erbe", "merce"],
  ["MAZZ.TROP.C/T10/15SELVAG G700X12SG **LITOPENAEUS V", "Pesce", "Crostacei", "merce"],

  /* ═════ TOKEN CHE NON HA MAI AGGANCIATO IL PRODOTTO GIUSTO (23/09) ═════
   * `COPERTURA` stava nei semilavorati di gelateria. Su 59.435 righe: 455 forme lo
   * contengono e NESSUNA e' gelateria — sono voci di bolletta elettrica e teli per
   * strutture. Con `priorita` sarebbe diventato rumore che VINCE, quindi e' stato rimosso
   * e sostituito dalle forme esplicite. Le bollette arrivavano nella categoria giusta per
   * un token sbagliato, cioe' per caso: ora ci arrivano per un token loro. */
  ["Componente a copertura degli squilibri del sistema di perequazione",
    "Utenze", "Energia elettrica", "utenza"],
  ["Corrispettivo a copertura dei costi delle unita' essenziali per la sicurezza",
    "Utenze", "Energia elettrica", "utenza"],
  ["COPERTURA CIOCCOLATO FONDENTE KG 5", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["N. 15 TELI DI COPERTURA PER VS STRUTTURE", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["VILEDA mocio ricarica", "Materiali", "Materiale di consumo", "nonfood"],
  /* D-070 (28/09): cinque prodotti cambiano casa su richiesta del cliente. Ogni spostamento
   * ha accanto il suo controcanto: quello che NON deve muoversi con lui. */
  ["TAGLIOLINE AL NERO DI SEPPIA KG. 1.5", "Farine e pasta", "Pasta fresca", "merce"],
  ["TAGLIOLINI DI SEPPIA IQF KG 1", "Pesce", "Molluschi cefalopodi", "merce"],
  ["SEPPIA A TAGLIOLINI IQF KG 1", "Pesce", "Molluschi cefalopodi", "merce"],
  ["CALAMARATA GR450 F OROGIALLO", "Farine e pasta", "Pasta fresca", "merce"],
  ["CALAMARI INTERI IQF KG 1", "Pesce", "Molluschi cefalopodi", "merce"],
  ["PATATA DIPPERS C/BUCCIA", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["PATATE DIPPERS C/BUCCIA", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["PATATE STEAKHOUSE10MM 2,5KG", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["PATATE NOVELLE KG 10", "Ortofrutta", "Ortaggi da radice e tuberi", "merce"],
  ["DATTERINO GIALLO SUCCO 800G", "Drogheria", "Conserve e scatolame", "merce"],
  ["DATTERINO ROSSO KG 3", "Ortofrutta", "Ortaggi da frutto", "merce"],
  ["POMODORINI CILIEGINI IN SUCCO 400G", "Ortofrutta", "Ortaggi da frutto", "merce"],
  /* D-078 (30/09): 23 correzioni del cliente, scritte come regole perche' valgano anche per
   * le fatture future. Le descrizioni sono quelle della richiesta (le vere le verifica lo
   * stadio [3b] sul Pi). Sotto, i controcanti: cio' che NON deve muoversi con loro. */
  ["TONNO BUSTA 1KG SCUDO", "Drogheria", "Conserve e scatolame", "merce"],
  ["TONNO RIVIERA OLIO D'OLIVA", "Drogheria", "Conserve e scatolame", "merce"],
  ["FILETTO D'OMBRINA ATLANTICO 1000/2000 CINA", "Pesce", "Pesce surgelato", "merce"],
  ["FILETTO OMBRINA BOCCAD 500/1000 VERITAS SG * ARGYROSOMUS REGIUS", "Pesce", "Pesce surgelato", "merce"],
  ["FILETTO ORATA C/P 160/200 KG5 IQF.", "Pesce", "Pesce surgelato", "merce"],
  ["FIL.ORATA C/P 160/200 KG5 IQF", "Pesce", "Pesce surgelato", "merce"],
  ["FIL. OMBRINA ATLANTICO 1000/2000", "Pesce", "Pesce surgelato", "merce"],
  ["ALGA WAKAME 10PZ X 1KG", "Ortofrutta", "Ortofrutta lavorata e IV gamma", "merce"],
  ["CORNETTI SALATI", "Pane e prodotti da forno", "Pane e focacce", "merce"],
  ["FA COR REB CEREALI VUOTO", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["TART. TONDA", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["FESA DI TACCHINO", "Carne", "Preparati di carne", "merce"],
  ["TACCHINO FESA ARROSTO", "Carne", "Preparati di carne", "merce"],
  ["GRAN MILANESE", "Carne", "Avicolo", "merce"],
  ["SCRIGNI DI BURRATA", "Farine e pasta", "Pasta surgelata", "merce"],
  ["CHIOCCIOLINE", "Drogheria", "Snack e frutta secca", "merce"],
  ["ACETO DI VINO BIANCO", "Drogheria", "Condimenti e salse", "merce"],
  ["ACETO DI VINO BIANCO PET DA 1LT RIBATTI", "Drogheria", "Condimenti e salse", "merce"],
  ["OLIO EXTRAVERGINE DI OLIVA RIBATTI 5LT", "Drogheria", "Grassi e oli", "merce"],
  ["KIONAS YOGURT GRECO CORATO CENTRO BIANCO 0% 15 GR", "Latticini", "Latte, panna e burro", "merce"],
  ["CRODINO", "Bevande", "Bibite e soft drink", "merce"],
  ["BICCHIERI GRAPPA E AMARO", "Bevande", "Bibite e soft drink", "merce"],
  ["PORTA CAFFE' IN CARTONCINO", "Materiali", "Monouso e packaging", "nonfood"],
  ["PORTACAFFÈ DA PZ15", "Materiali", "Monouso e packaging", "nonfood"],
  ["KIT CAMPARI SODA", "Materiali", "Monouso e packaging", "nonfood"],
  ["SOIA DRINK", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["POP CHIPS TRASPARENTI CIUFFO GR 50", "Drogheria", "Snack e frutta secca", "merce"],
  ["MOP ATTACCO VITE", "Materiali", "Materiale di consumo", "nonfood"],
  ["HENDRICK'S GIN GRAN CABARET CL 70", "Bevande", "Liquori e distillati", "merce"],
  ["FIL.TONNO A PINNE GIALLE DECONGELATO ATP", "Pesce", "Pesce lavorato e filetti", "merce"],
  ["TONNO ROSSO FRESCO TRANCIO", "Pesce", "Pesce lavorato e filetti", "merce"],
  ["ORATA INTERA FRESCA GRECIA 400/600", "Pesce", "Pesce fresco", "merce"],
  ["FILETTI DI ORATA", "Pesce", "Pesce lavorato e filetti", "merce"],
  ["ALGA NORI 10 FOGLI", "Pesce", "Conserve e specialita ittiche", "merce"],
  ["TARTELLETTE FROLLA 6CM", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["FESA DI VITELLO", "Carne", "Bovino", "merce"],
  ["VINO BIANCO FALANGHINA IGT 75CL", "Bevande", "Vini e spumanti", "merce"],
  ["GRAPPA BIANCA NONINO 70CL", "Bevande", "Liquori e distillati", "merce"],
  ["BICCHIERI PLASTICA 200CC 50PZ", "Materiali", "Monouso e packaging", "nonfood"],
  ["CAFFE IN GRANI 1KG", "Bevande", "Caffe", "merce"],
  ["CAMPARI BITTER 1LT", "Bevande", "Liquori e distillati", "merce"],
  ["VITE AUTOFILETTANTE 4X40", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["SERATA CABARET 12/08", "Servizi", "Eventi e spettacolo", "servizio"],
  /* era null (controcanto delle pop chips, D-078: CHIPS da solo non e' uno snack); dal 04/10, D-085,
     le gocce di cioccolato sono un semilavorato di pasticceria, e resta vero che non sono snack */
  ["GOCCE DI CIOCCOLATO CHOCOLATE CHIPS", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["GELATO ALLO YOGURT 2,5KG", "Gelateria e dessert", "Gelato confezionato", "merce"],
  /* D-079 (03/10): richieste del cliente. Macro ATTREZZATURE E MATERIALI (Attrezzature = ex
   * Cespiti, Materiali = ex Non food), macro MARKETING E COMUNICAZIONE, sottocategoria
   * Materiale di consumo, la spiaggia tutta in un posto, ricotta e pecora salata fuori dai
   * cespiti. Accanto a ogni spostamento il suo controcanto. */
  ["RICOTTA SALATA DI PECORA KG 1,5 MATR", "Latticini", "Formaggi freschi e spalmabili", "merce"],
  ["PECORA SALATA", "Latticini", "Formaggi freschi e spalmabili", "merce"],
  ["RICOTTA DI PECORA", "Latticini", "Formaggi freschi e spalmabili", "merce"],
  ["MOZZARELLA PERLINE 1KG", "Latticini", "Paste filate", "merce"],
  ["PERLINE ABETE 12X95", "Attrezzature", "Legname e strutture", "cespite"],
  ["CARNE DI PECORA KG 2", null, null, null],
  ["DETERSIVO PAVIMENTI LT 5", "Materiali", "Materiale di consumo", "nonfood"],
  ["CARTA IGIENICA 10 ROTOLI", "Materiali", "Materiale di consumo", "nonfood"],
  ["SCOPA CON MANICO", "Materiali", "Materiale di consumo", "nonfood"],
  ["SACCHI NERI 70X110", "Materiali", "Materiale di consumo", "nonfood"],
  ["DETERSIVO LAVASTOVIGLIE LT 5", "Materiali", "Materiale di consumo", "nonfood"],
  ["SALE PER LAVASTOVIGLIE KG 10", "Materiali", "Materiale di consumo", "nonfood"],
  ["BRILLANTANTE LAVASTOVIGLIE TANICA 10 KG", "Materiali", "Materiale di consumo", "nonfood"],
  ["LAVASTOVIGLIE A CAPOTTA CON DOSATORE DETERSIVO MATR. 2210", "Attrezzature", "Cucina, bar e impianti", "cespite"],
  ["SALE FINO IODATO KG 1", "Drogheria", "Sale, zucchero e spezie", "merce"],
  ["SACCHETTI SOTTOVUOTO 20X30", "Materiali", "Monouso e packaging", "nonfood"],
  ["TELI MARE 100X180 BLU", "Attrezzature", "Arredo e attrezzature di spiaggia", "nonfood"],
  ["COPRILETTINO IN SPUGNA", "Attrezzature", "Arredo e attrezzature di spiaggia", "nonfood"],
  ["POUF SACCO POLIESTERE", "Attrezzature", "Arredo e attrezzature di spiaggia", "nonfood"],
  ["SDRAIE IN ALLUMINIO", "Attrezzature", "Arredo e attrezzature di spiaggia", "cespite"],
  ["PORTAOMBRELLONE ZINCATO", "Attrezzature", "Arredo e attrezzature di spiaggia", "cespite"],
  ["NOLEGGIO OMBRELLONI STAGIONE", "Servizi", "Noleggi", "servizio"],
  ["TELI BAGNO 70X140", "Materiali", "Tessile e lavanderia", "nonfood"],
  ["N. 4 TELI DI COPERTURA PVC", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["VOLANTINI A5 FRONTE RETRO 1000 PZ", "Marketing e comunicazione", "Grafica e stampa", "servizio"],
  ["GESTIONE SOCIAL MEDIA AGOSTO", "Marketing e comunicazione", "Marketing e pubblicita", "servizio"],
  ["STAMPANTE FISCALE EPSON FP81", "Attrezzature", "Informatica e POS", "cespite"],
  /* D-085 (04/10): i 119 articoli che il cliente ha trovato in «Non classificato» sui 12 mesi,
   * con le descrizioni copiate dal gestionale (sono quelle vere). Sotto, i controcanti: le parole
   * nuove che NON devono prendersi altro (le cime del lido, la serata di pizzica, il caffe' «aroma»,
   * i carciofi sott'olio, le rape rosse). «PLOSE» e «CIME» nudi sono descrizioni esatte (config `esatte`). */
  ["AERO GRANDA VAP cl. 33 GLUTEN FREE", "Bevande", "Birre", "merce"],
  ["ALCHERMES LT.2 20°", "Bevande", "Liquori e distillati", "merce"],
  ["Anis de Saigon scatola 20 filtri", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["Cherry Chic scatola 20 filtri", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["COCKTAIL SAN PELLEGRINO cl. 20", "Bevande", "Bibite e soft drink", "merce"],
  ["DIESUS BARBIERI cl. 70", "Bevande", "Liquori e distillati", "merce"],
  ["Golden Chamomile scatola 20 filtri te", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["GRAN COLLEZIONE CINZANO cl. 75", "Bevande", "Vini e spumanti", "merce"],
  ["Lord Grey sc. 20 filtri", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["Oriental Harmony scatola 20 filtri", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["PINK GRAPEFRUIT ALPEX cl. 20", "Bevande", "Bibite e soft drink", "merce"],
  ["PLOSE", "Bevande", "Acque minerali", "merce"],
  ["POLIGNANO FELLINE cl. 75 PUGLIA ROSA TO", "Bevande", "Vini e spumanti", "merce"],
  ["SAN BENEDETTO ACQUA LIBERA CL 50 SPORT", "Bevande", "Acque minerali", "merce"],
  ["SANBITTER BIANCO 4 x 10 bt", "Bevande", "Bibite e soft drink", "merce"],
  ["SANBITTER ROSSO 4 x 10 bt", "Bevande", "Bibite e soft drink", "merce"],
  ["SERENA WINES", "Bevande", "Vini e spumanti", "merce"],
  ["SORSI DI PIZZICA BIANCO cl. 75", "Bevande", "Vini e spumanti", "merce"],
  ["SORSI DI PIZZICA ROSSO cl. 75", "Bevande", "Vini e spumanti", "merce"],
  ["Spicy Sun scatola 20 filtri", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["Tantric Peach scatola 20 filtri te", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["B.A. COPERTINA SPALLA F IRL CONNOR", "Carne", "Bovino", "merce"],
  ["B.A. GIRELLO S/V F IRL CONNOR", "Carne", "Bovino", "merce"],
  ["B.A. GUANCE GR750X4 S/V F SCOZIA", "Carne", "Bovino", "merce"],
  ["B.A. REALE CUORE ANGUS IRLANDA S/V", "Carne", "Bovino", "merce"],
  ["B.A. REALE CUORE AUSTRAL.G.FED SV", "Carne", "Bovino", "merce"],
  ["BACON FETTE AFFUM RE GIULIO KG1 ATM", "Carne", "Salumi e suino", "merce"],
  ["BOTTARG. MUGGINE G130/170 SMERALDA P3", "Pesce", "Conserve e specialita ittiche", "merce"],
  ["CODE C1 C/T LANZAL ARG.2KG BL SG.", "Pesce", "Crostacei", "merce"],
  ["COTECHINO PRECOTTO VECCHI G500 SV", "Carne", "Salumi e suino", "merce"],
  ["FILETTO MARTINESE", "Carne", "Salumi e suino", "merce"],
  ["MISTO MARE SURGELATO CONGELATO 3kg", "Pesce", "Pesce surgelato", "merce"],
  ["PAGRO ROSA 2000/3000 NZ KG10 PV C", "Pesce", "Pesce fresco", "merce"],
  ["SALSICCIA ZAMPINA CF. MAXI", "Carne", "Preparati di carne", "merce"],
  ["SGALLINELLA (AMO) INTERO FRESCO ITALIA", "Pesce", "Pesce fresco", "merce"],
  ["SPIANATA DOLCE T.ROMANA K2,0PV S/V", "Carne", "Salumi e suino", "merce"],
  ["CACIO CAVALLO KG.1,30CA.", "Latticini", "Formaggi stagionati", "merce"],
  ["MASCARPONE 250GR STERILGARDA", "Latticini", "Formaggi freschi e spalmabili", "merce"],
  ["MASCARPONE 40% LAT.IT GR500 PREGIS", "Latticini", "Formaggi freschi e spalmabili", "merce"],
  ["MASCARPONE 500GR STERILGARDA", "Latticini", "Formaggi freschi e spalmabili", "merce"],
  ["MASCARPONE 500GR VIRGILIO", "Latticini", "Formaggi freschi e spalmabili", "merce"],
  ["ALBICOCCA 35% SEC 6KG HALTA", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["AMARENA 16/18 LATT.400GR TOSCH", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["AMARENE OPALINA FABBRI X 600 GR", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["BIETOLE PULITE", "Ortofrutta", "Ortaggi da foglia", "merce"],
  ["CACHI / CACO MELA", "Ortofrutta", "Frutta", "merce"],
  ["CARCIOFI / CARCIOFI PULITI", "Ortofrutta", "Ortaggi da frutto", "merce"],
  ["CASTAGNE", "Ortofrutta", "Frutta", "merce"],
  ["CAVOLFIORE VERDE 1^", "Ortofrutta", "Ortaggi da frutto", "merce"],
  ["CICORIE / CICORIE PUNTARELLE", "Ortofrutta", "Ortaggi da foglia", "merce"],
  ["CIME", "Ortofrutta", "Ortaggi da foglia", "merce"],
  ["CLEMENTINI", "Ortofrutta", "Frutta", "merce"],
  ["DORATELLE 4X1KG SPIRITO CONTADINO", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["ERBA CIPOLLINA ALTASFERA 70G FOGLIE VASO", "Ortofrutta", "Aromi ed erbe", "merce"],
  ["FAGIOLINI", "Ortofrutta", "Ortaggi da frutto", "merce"],
  ["FAVE S.", "Ortofrutta", "Ortaggi da frutto", "merce"],
  ["FINOCCHIETTO", "Ortofrutta", "Aromi ed erbe", "merce"],
  ["FRUTTI DEL CAPPERO B.CHEF VV1700ML", "Drogheria", "Condimenti e salse", "merce"],
  ["FRUTTI DI BOSCO", "Ortofrutta", "Frutta", "merce"],
  ["FRUTTI DI BOSCO 4 GUSTI KG.1", "Ortofrutta", "Frutta", "merce"],
  ["FRUTTI BOSCO MISTI 6X1KG ASIAGO", "Ortofrutta", "Frutta", "merce"],
  ["LENTICCHIE", "Drogheria", "Conserve e scatolame", "merce"],
  ["MISTO BOSCO CON LAMPONI 5 X 1 KG", "Ortofrutta", "Frutta", "merce"],
  ["PINOLI SGUSCIATI AURORA KG1", "Drogheria", "Snack e frutta secca", "merce"],
  ["PISELLI FINISSIMI KG2,5 S GREENS", "Ortofrutta", "Ortofrutta lavorata e IV gamma", "merce"],
  ["PRUGNE", "Ortofrutta", "Frutta", "merce"],
  ["RAPE / RAPE PULITE", "Ortofrutta", "Ortaggi da foglia", "merce"],
  ["SPONSALI / SPONSALI PULITI", "Ortofrutta", "Ortaggi da radice e tuberi", "merce"],
  ["TOPINAMBUR", "Ortofrutta", "Ortaggi da radice e tuberi", "merce"],
  ["VERDURE CONDIRISO O/G ARCO K1,7", "Drogheria", "Conserve e scatolame", "merce"],
  ["ZUCCA", "Ortofrutta", "Ortaggi da frutto", "merce"],
  ["ASSORTIMENTO MINI DIAMANTI GR. 30", "Pane e prodotti da forno", "Pane e focacce", "merce"],
  ["BARCHETTE MIGNON CACAO KG.2", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["BISC MCVITIES GR400 DIGESTIVE", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["BLINIS MINI 180 PZ 4GR 4CM TRAITEUR", "Pane e prodotti da forno", "Pane e focacce", "merce"],
  ["CELIA APERIMIX 10PZ 140GR S/GLUTINE SENZA LATTOSIO", "Drogheria", "Snack e frutta secca", "merce"],
  ["CESTINI FROLLA RETT CIOCC MM73 PZ162 HUG", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["DOLCE MONACA KG.1", "Gelateria e dessert", "Dessert pronti", "merce"],
  ["FAGOTTINOPIU' CR. DI NOCCIOLE GR.90", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["MINI SOFFICI TONDI GR. 30", "Pane e prodotti da forno", "Pane e focacce", "merce"],
  ["P.SEM BAR S.O.CHEF K1 PENNET.R72P12", "Farine e pasta", "Pasta secca e riso", "merce"],
  ["P.SEM D.CEC FOOD KG1 M.MANICHE R136", "Farine e pasta", "Pasta secca e riso", "merce"],
  ["PANDORO CELLOPHANE PINETA GR.750", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["PANETTONE CELLOPHANE PINETA GR.800", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["PASTA FILLO 12 X 450 GR", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["PASTA MISTA 82 GAROFALO 500G", "Farine e pasta", "Pasta secca e riso", "merce"],
  ["PUCCIA VALLEFIORITA 230G CLASSICA", "Pane e prodotti da forno", "Pane e focacce", "merce"],
  ["PURE PFANNI KG.4", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["RAVIOLI ALLA BORRAGINE KG. 3", "Farine e pasta", "Pasta fresca", "merce"],
  ["SAVARE' GRANDE PZ.100", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["SAVOIARDI SACC.400GR ELLEDI'", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["SAVOIARDI VICENZOVO G400", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["SUSHI SUGOI 32PZ ATM", "Pesce", "Pesce lavorato e filetti", "merce"],
  ["VINTERSAGA bisc zenz", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["AROMA DOLCI CRESCO VANIGLIA KG 1", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["AROMA MAMBO DRY 70 LT.2", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["CIOC CARAMELLO SALATO BOX*15BST*30g", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["CIOCCOLATA COOKIE BOX*15BST*30g", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["CIOCCOLATA FONDENTE BOX*15*30g", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["CIOCCOLATA GIANDUJA BOX*15*30g", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["CIOCCOLATO BIANCO EMILIA KG.1", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["CIOCCOLATO BLOC ICAM KG1 FONDENTE 50%", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["COLORANTE ORO PERLATO ML.250", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["COLORANTE VELLY NERO ML 250", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["COLORANTE VELLY ROSSO 250ML", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["CONFETTURA MENZ&GASSER 2K ALBIC. SECCHIO", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["DARK CHOCOLATE CHUNKS", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["FA COR VEG ELIXIR GUAVA", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["FONDENTE EMILIA 400GR ZAINI", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["FONDENTE EMILIA 70% 1KG ZAINI", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["FUMO IN POLVERE-SMOKE POWDER-500 GR", "Drogheria", "Sale, zucchero e spezie", "merce"],
  ["GELESPESSA GOMA XANTANA 500GR", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["GOCCE CIOC.FONDEN.EMILIA 48% CACAO K1", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["MARGARINA HALTA 1KG IPSA", "Drogheria", "Grassi e oli", "merce"],
  ["MODECORGEL 1 KG", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["PARFAIT DEBIC LT1x6", "Latticini", "Latte, panna e burro", "merce"],
  ["STACCANTE MAIZENA STACCAFACILE 500ML SPR", "Drogheria", "Grassi e oli", "merce"],
  ["TOPPING ARCO -ZABAIONE- GR.750", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["VANILLINA PURA GR50 (BST 50X2) ARPA", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["CEDRATA BIO PLOSE cl. 27,5", "Bevande", "Bibite e soft drink", "merce"],
  ["ACQUA PLOSE NATURALE CL 75", "Bevande", "Acque minerali", "merce"],
  ["CIME DI ORMEGGIO 12MM", null, null, null],
  ["CIME DI RAPA", "Ortofrutta", "Ortaggi da foglia", "merce"],
  ["FIORI DI ZUCCA", "Ortofrutta", "Ortaggi da frutto", "merce"],
  ["CARCIOFI SOTT'OLIO 1KG", "Drogheria", "Conserve e scatolame", "merce"],
  ["POMODORI SECCHI SOTT'OLIO", "Drogheria", "Conserve e scatolame", "merce"],
  ["ALBICOCCHE FRESCHE", "Ortofrutta", "Frutta", "merce"],
  ["AROMA BAR MISCELA CAFFE 1KG", "Bevande", "Caffe", "merce"],
  ["MARMELLATA MONOPORZIONE ALBICOCCA", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["GELATO AMARENA 2,5KG", "Gelateria e dessert", "Gelato confezionato", "merce"],
  ["SERATA PIZZICA LIVE", null, null, null],
  ["SPIANATA SARDA", null, null, null],
  ["CESTI NATALIZI", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["CODICE PROMO", null, null, null],
  ["RAPE ROSSE", "Ortofrutta", "Ortaggi da radice e tuberi", "merce"],
  ["FAVE SECCHE", "Drogheria", "Conserve e scatolame", "merce"],
  ["RAVIOLI DI CERNIA", "Farine e pasta", "Pasta fresca", "merce"],
  ["B.A. MACINATO", "Carne", "Bovino", "merce"],
  /* D-086 (04/10): i 109 articoli che il cliente ha trovato in «Non classificato» sui 24 mesi
   * (descrizioni copiate dal gestionale). Le pizze, l'acqua e i dolci di Simple e I Masanielli scritti con
   * una parola sola sono descrizioni esatte. Sotto, i controcanti: la bolletta dell'acqua, l'orzo perlato,
   * le margherite fiori, le code di rana, i buoni pasto, la colla. */
  ["15 box te e infusi come da menu atlantide", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["ACQUA 1L.", "Bevande", "Acque minerali", "merce"],
  ["ACQUA 75CL NATURALE", "Bevande", "Acque minerali", "merce"],
  ["ACQUA ORSINI 75CL", "Bevande", "Acque minerali", "merce"],
  ["AMSA AMARETTO DI SARONNO Lt.1", "Bevande", "Liquori e distillati", "merce"],
  ["BIANCA DEL GARGANO", "Bevande", "Birre", "merce"],
  ["BJORNE 0,20", "Bevande", "Birre", "merce"],
  ["CASA1 CACHACA SAGATIBA Lt 1", "Bevande", "Liquori e distillati", "merce"],
  ["CHABLIS GRAND REGNARD cl. 75", "Bevande", "Vini e spumanti", "merce"],
  ["CHGRRE CHABLIS GRAND REGNARD cl. 75", "Bevande", "Vini e spumanti", "merce"],
  ["CHLI50 CHAMBORD LIQUEUR cl. 50", "Bevande", "Liquori e distillati", "merce"],
  ["CO1 COINTREAU Lt.1", "Bevande", "Liquori e distillati", "merce"],
  ["FRIZZANTE", "Bevande", "Acque minerali", "merce", "SIMPLE SRL"],
  ["HB 0,25 OKTOBERFEST", "Bevande", "Birre", "merce"],
  ["MEBIDE MENTA BIANCA DE KUYPER cl 70", "Bevande", "Liquori e distillati", "merce"],
  ["MIME1 MIDORI MELON Lt 1", "Bevande", "Liquori e distillati", "merce"],
  ["NATURALE", "Bevande", "Acque minerali", "merce", "SIMPLE SRL"],
  ["ORBRQU70 ORANGE BRANDY QUAGLIA cl. 70", "Bevande", "Liquori e distillati", "merce"],
  ["ORZO BIO BST*200G CT*10", "Bevande", "Caffe", "merce"],
  ["ORZO BIO BST*300G CT*30", "Bevande", "Caffe", "merce"],
  ["PIGRTHHE PINK GRAPEFRUIT THOMAS HENRY ml.200", "Bevande", "Bibite e soft drink", "merce"],
  ["POTARU70 PORTO TAYLOR RUBY cl. 75", "Bevande", "Vini e spumanti", "merce"],
  ["PRIMUS 0,40", "Bevande", "Birre", "merce"],
  ["ASADO FLAP", "Carne", "Bovino", "merce"],
  ["BRISKET CANADA", "Carne", "Bovino", "merce"],
  ["COSTATINE DI AGNELLO ADULTO", "Carne", "Agnello e altre carni", "merce"],
  ["FILETTO MAIALINO", "Carne", "Salumi e suino", "merce"],
  ["FILETTO SUIN NAZ G450/550 P5 SV", "Carne", "Salumi e suino", "merce"],
  ["LATTERINI IQF BLU MARES 1 KG", "Pesce", "Pesce fresco", "merce"],
  ["PR.CRUDO DOLCE RISERVA FERRARINI ADD.S/O", "Carne", "Salumi e suino", "merce"],
  /* D-099 (08/10): la mortadella come ripieno non fa salume (trovati nel diff dei gruppi sul reale) */
  ["CROCCHE' MORTADELLA E PROVOLA PF 25GR 2.5KG DERADO FS", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["PANZEROTTINI PREFRIT. ART. KG5 ALLA MORTADELLA RIP.MORTADELLA GR.30", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["SPIEDINI MISTI // CARNE VITELLO, MAIALE ,MORTADELLA E WURSTEL", "Carne", "Preparati di carne", "merce"],
  ["MORTAD.BOL.IGP BEDESCHI 1/2 K3 S/V", "Carne", "Salumi e suino", "merce"],
  ["QUADRI ALLA BRACIOLA 3SSANTI KG0,5X8 CONG.", "Farine e pasta", "Pasta surgelata", "merce"],
  ["RIBEYE ARGENTINA FRIMSA S/V", "Carne", "Bovino", "merce"],
  ["RIBEYE ARGENTINA S/V", "Carne", "Bovino", "merce"],
  ["RIBEYE OLANDA PREMIUM", "Carne", "Bovino", "merce"],
  ["RIBEYE OLANDA S/V", "Carne", "Bovino", "merce"],
  ["RIBEYE POLONIA", "Carne", "Bovino", "merce"],
  ["RIBEYE PREMIUM EXTRA S/V", "Carne", "Bovino", "merce"],
  ["RIBEYE SEL. MFC", "Carne", "Bovino", "merce"],
  ["SALICORNIA DRD CONGELATA", "Ortofrutta", "Ortaggi da foglia", "merce"],
  ["SALM.RITAGLI SOCKEYE SELVAGGIO G500", "Pesce", "Pesce lavorato e filetti", "merce"],
  ["TONNETTO STRIATO O.G.SIREN.BS KG.1", "Drogheria", "Conserve e scatolame", "merce"],
  ["CILIEGIE", "Ortofrutta", "Frutta", "merce"],
  ["CILIEGIE FERROVIA", "Ortofrutta", "Frutta", "merce"],
  ["CIPOLLE ROSSE DI TROPEA", "Ortofrutta", "Ortaggi da radice e tuberi", "merce"],
  ["GRANA PAD.DOP 1/32 D/CASALE KG1 SV", "Latticini", "Formaggi stagionati", "merce"],
  ["LAMPONE ROSSO IQF K1X6 C", "Ortofrutta", "Frutta", "merce"],
  ["LOTI", "Ortofrutta", "Frutta", "merce"],
  ["NOCCIOLE PELATE TOSTATE ITALIA 1KG", "Drogheria", "Snack e frutta secca", "merce"],
  ["NOCCIOLE TOSTATE PELATE 1kg", "Drogheria", "Snack e frutta secca", "merce"],
  ["PANOCCHIA", "Ortofrutta", "Ortaggi da frutto", "merce"],
  ["PASSION FRUIT", "Ortofrutta", "Frutta", "merce"],
  ["PHILADELPHIA 1,65KG", "Latticini", "Formaggi freschi e spalmabili", "merce"],
  ["POMPELMO", "Ortofrutta", "Frutta", "merce"],
  ["RADICCHIO", "Ortofrutta", "Ortaggi da foglia", "merce"],
  ["SLX VALERIANELLA GR.80", "Ortofrutta", "Ortaggi da foglia", "merce"],
  ["VERDURE GRIGLIATE", "Ortofrutta", "Ortofrutta lavorata e IV gamma", "merce"],
  ["3 pasti", "Servizi", "Pasti e ristorazione", "servizio"],
  ["ANTIPASTI DI STAGIONE X2", "Servizi", "Pasti e ristorazione", "servizio"],
  ["CALZONE FRITTO", "Piatti pronti", "Pizze e piatti pronti", "merce"],
  ["CAPPELLONI N°37 IL PASTAIO 450 G", "Farine e pasta", "Pasta fresca", "merce"],
  ["CENA AZIENDALE", "Servizi", "Pasti e ristorazione", "servizio"],
  ["DIAVOLA", "Piatti pronti", "Pizze e piatti pronti", "merce", "SIMPLE SRL"],
  ["DISINVOLTA", "Piatti pronti", "Pizze e piatti pronti", "merce", "SIMPLE SRL"],
  ["FLACO BURGER", "Piatti pronti", "Pizze e piatti pronti", "merce", "SIMPLE SRL"],
  ["FRITTATINA AUTUNNO", "Piatti pronti", "Pizze e piatti pronti", "merce"],
  ["MAFFEI CAPPELLONI 100%ITA G450", "Farine e pasta", "Pasta fresca", "merce"],
  ["MARGHERITA", "Piatti pronti", "Pizze e piatti pronti", "merce", "SIMPLE SRL"],
  ["MENU FAVOLOSO", "Servizi", "Pasti e ristorazione", "servizio"],
  ["MENU FISSO", "Servizi", "Pasti e ristorazione", "servizio"],
  ["MENU' PRANZO 2 COPERTI", "Servizi", "Pasti e ristorazione", "servizio"],
  ["ORECCHIET.BARIVEC.MAFFEI 900G SELEZ.CHEF", "Farine e pasta", "Pasta fresca", "merce"],
  ["PATATA DIP", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["PRIMO CHEF", "Servizi", "Pasti e ristorazione", "servizio"],
  ["RANA FETTUCCI.SFOGLIAGRE.GR250", "Farine e pasta", "Pasta fresca", "merce"],
  ["REGINA MARGH", "Piatti pronti", "Pizze e piatti pronti", "merce", "SIMPLE SRL"],
  ["SCIALATELLI MAFFEI 700G SELEZ. CHEF", "Farine e pasta", "Pasta fresca", "merce"],
  ["STROZZAPRETI MAFFEI 900G SELEZ.CHEF", "Farine e pasta", "Pasta fresca", "merce"],
  ["TRANESE", "Piatti pronti", "Pizze e piatti pronti", "merce", "SIMPLE SRL"],
  ["BACI CARAMELLATO G100 PERUGINA", "Drogheria", "Snack e frutta secca", "merce"],
  ["BOCCACCIO CROCCANTE AMARENA 10PZ 130GR ANNUNZIATA", "Gelateria e dessert", "Gelato confezionato", "merce"],
  ["BROOKLYN", "Drogheria", "Snack e frutta secca", "merce", "PANDA ITALIA SRL"],
  ["CHAPEAU SEMPLICE X50", "Gelateria e dessert", "Gelato confezionato", "merce"],
  ["CHEES F BOSCO", "Gelateria e dessert", "Dessert pronti", "merce"],
  ["COLOMBA BALOCCO 750G GOC/C.MIL/INT.LATTA", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["COR CER FICO/MAND VEG G80P40 MB FDA", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["CROCCANTE ALL'AMARENA SENZA GLUTINE E SENZA LATTOSIO", "Gelateria e dessert", "Gelato confezionato", "merce"],
  ["DOCI", "Piatti pronti", "Pizze e piatti pronti", "merce", "I MASANIELLI SRLS"],
  ["FROLLIDEA 10 CF X 1 KG", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["LINGOTTO AL CIOCCOLATO E CARAMELLO SALATO (10 PZ X 3 CF)", "Gelateria e dessert", "Dessert pronti", "merce"],
  ["MINI CUBI ASSORTITI GR. 30 PZ 90", "Pane e prodotti da forno", "Pane e focacce", "merce"],
  ["MINI HOT-DOG GR. 20/25", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["MINI TRENDY ROTONDO SALATO PZ 96(D.", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["PRANZOTTINI PIZZ.MOZZ/POM K1 ARCO C", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["RUSTICO MINI MIX GR. 40 (3CF X 25 PZ)", "Pane e prodotti da forno", "Fritti e panificati surgelati", "merce"],
  ["SOLERO EXOTIC X 25", "Gelateria e dessert", "Gelato confezionato", "merce"],
  ["AROMA NAT.VANIG.BACCA EMU.KG.1", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["BISQUISIT KG.15", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["BLITZ KG.6", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["BRODO DI PESCE S/GLUT.KNORR GR 550", "Drogheria", "Condimenti e salse", "merce"],
  ["BRODO FRUTTI DI MARE GR 570 KNORR", "Drogheria", "Condimenti e salse", "merce"],
  ["CUKICREAM GIANDUIA 2558/B KG.5", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["DOLCIFICANTE DIETOR 80 BUSTE", "Drogheria", "Sale, zucchero e spezie", "merce"],
  ["DOPPIO CONCENTR.POM. ARCO GR800NET", "Drogheria", "Conserve e scatolame", "merce"],
  ["GELATINA AN. FOGLI ORO KG.1", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["GELATINA COLLA PESCE FOGLI KG.1", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["MIELE MILLEFIORI(CEE/NOCEE) VASO K1", "Drogheria", "Sale, zucchero e spezie", "merce"],
  ["MINESTRONE VERDURE GF CAMPAGK2,5X4S", "Ortofrutta", "Ortofrutta lavorata e IV gamma", "merce"],
  ["PANATURA TIPO PANKO SECCHIO 1,5KG", "Farine e pasta", "Farine e semole", "merce"],
  ["RENO CONCERTO FOND 58% (36-38)", "Gelateria e dessert", "Semilavorati e decorazioni", "merce"],
  ["ACQUA OSSIGENATA 1L", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["CONSUMO ACQUA 75 MC", null, null, null],
  ["ORZO PERLATO 1KG", "Farine e pasta", "Pasta secca e riso", "merce"],
  ["MARGHERITE GIALLE MAZZO", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["CODE DI RANA", "Pesce", "Pesce lavorato e filetti", "merce"],
  ["CONCENTRATO DI POMODORO 400G", "Drogheria", "Conserve e scatolame", "merce"],
  ["BUONI PASTO", null, null, null],
  ["COLLA VINILICA", null, null, null],
  ["VINO FRIZZANTE", "Bevande", "Vini e spumanti", "merce"],
  ["CENA SPETTACOLO", "Servizi", "Eventi e spettacolo", "servizio"],
  ["CAPRETTO INTERO", "Carne", "Agnello e altre carni", "merce"],
  /* D-087 (05/10): «DOC» della pizzeria I Masanielli e' la pizza DOC (esatta valida solo per lei,
   * comunque si scriva il nome); la stessa parola da un altro fornitore no. Le pizze di Simple
   * valgono solo per Simple: MARGHERITA dal fioraio non e' una pizza. QUOTA FISSA ACQUA e' l'acqua. */
  ["DOC", "Piatti pronti", "Pizze e piatti pronti", "merce", "I MASANIELLI SRLS"],
  ["DOC", "Piatti pronti", "Pizze e piatti pronti", "merce", "I Masanielli S.r.l.s."],
  ["DOC", null, null, null, "ENOTECA ROSSI SRL"],
  ["MARGHERITA", null, null, null, "FIORAIO BIANCHI"],
  ["MARGHERITA", "Piatti pronti", "Pizze e piatti pronti", "merce", "Simple S.r.l."],
  ["QUOTA FISSA ACQUA", "Utenze", "Acqua e fognatura", "utenza"],
  ["QUOTA FISSA", "Utenze", "Energia elettrica", "utenza"],
  /* D-088 (05/10): le pizze delle altre due pizzerie (esatte con un elenco di fornitori) e la lista
   * del cliente di articoli finiti in Non classificato, adattata alle voci della classificazione.
   * Sotto ogni gruppo, i controcanti: monouso che resta monouso, commissioni che restano commissioni. */
  ["DIAVOLA", "Piatti pronti", "Pizze e piatti pronti", "merce", "FUSCOS SAS"],
  ["MARGHERITA", "Piatti pronti", "Pizze e piatti pronti", "merce", "I MASANIELLI SRLS"],
  ["IMPASTATRICE DIGITALE PLANET 2000W 7L", "Attrezzature", "Cucina, bar e impianti", "cespite"],
  ["PLANETARIA 7 LT 2000W", "Attrezzature", "Cucina, bar e impianti", "cespite"],
  ["COLTELLO DA TAVOLA OTTOCENTO", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["FORCHETTINE DOLCE INGLESE", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["SET 6 CUCCHIAINI MOKA ABERT SPOT", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["PALA FORATA PER LASAGNE", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["FORCHETTONE INOX", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["PINZA PER CROSTACEI + ROMPINOCI", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["PINZA LEVALISCHE INOX 15 CM", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["SQUAMAPESCE CON LAMA DENTATA", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["AFFETTATARTUFI IN LEGNO D'ULIVO", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["ANTIPASTIERA IN MELAMINA VERDE", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["PIATTO OVALE TIERRA", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["CIOTOLA TIERRA", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["OLIERA SPRAY 90 ML", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["AFFILACOLTELLI IN ACCIAIO INOX", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["FORCHETTINA DOLCE PLASTICA BIANCA 100 PZ", "Materiali", "Monouso e packaging", "nonfood"],
  ["CUCCHIAINI ECO IN LEGNO 200 PZ", "Materiali", "Monouso e packaging", "nonfood"],
  ["TAVOLO BIRRERIA PIEGHEVOLE IN PLASTICA 180X70 CM", "Attrezzature", "Arredo e complementi", "nonfood"],
  ["SCAFFALE TEMPO 60 CM", "Attrezzature", "Arredo e complementi", "nonfood"],
  ["SEGGIOLONE ANTILOP SEDUTA E GAMBE", "Attrezzature", "Arredo e complementi", "nonfood"],
  ["BASTONE PER TENDE HUGAD", "Attrezzature", "Arredo e complementi", "nonfood"],
  ["SUPPORTI PER TENDE BETYDLIG", "Attrezzature", "Arredo e complementi", "nonfood"],
  ["TERMINALE PER BASTONE RAFFIG", "Attrezzature", "Arredo e complementi", "nonfood"],
  ["GRUCCE NERE SPRUTTIG", "Attrezzature", "Arredo e complementi", "nonfood"],
  ["ZERBINO TRAMPA 60X90 CM", "Attrezzature", "Arredo e complementi", "nonfood"],
  ["TELONE IMPERMEABILE SU MISURA 255X243 CM", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["TELONI COPERTURA 150X50", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["VERNICE UNIVER DYACRISIL BASE NEUTRA", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["IMPERATA CYLINDRICA RED BARON", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["TRACHELOSPERMUM JASMINOIDES", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["LANTANA SELLOWIANA", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["ABELIA EDWARD GOUCHER", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["AGAPANTHUS AFRICANUS", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["ESCALLONIA RED DREAM", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["WESTRINGIA FRUTICOSA", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["FIORIERA RETTANGOLARE ANTHEA 100 CM", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["SOTTOFIORIERA ANTHEA 60", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["SOTTOVASO NAXOS 48 CM", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["CANNICCIO BIG 150X300", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["ARELLA CANNA PASSANTE TAIM 150X300", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["LANTERNA PORTACANDELA 21X27 CM", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["CANDELA HOSTAGILLE", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["CANDELINE FENOMEN", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["FEATHERS PAMPAS", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["RAMI MITSUMATA", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["FELCI ARTIFICIALI", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["GHIRLANDA DI EUCALIPTO", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["CHAMAEROPS MINI", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["CESTI IN LEGNO", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["RETE IN POLICOTONE DECORATIVA", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["VASI POTICHE AMALIA", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["SALVADANAIO DECORATO", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["CAMPANELLINO DA TAVOLO", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["BOTTIGLIETTA LANCIA STELLE FILANTI", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["NASTRI DI RASO", "Materiali", "Allestimento e fioristeria", "nonfood"],
  ["LAMPADA SCOMPONIBILE BIANCA", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["SERIE DI LUCI LED DA ESTERNO 180 LED", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["CAVO ELETTRICO H05VV-F 3G1,5 MMQ", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["PRESA SESTUPLA", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["MULTIPRESA 5 USCITE 3 MT", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["ADATTATORI SPINA", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["SPINA 2P+T", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["GETTONIERA MULTIMONETA MOD. 600F", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["MOSTRINA PER GETTONIERA E DISPLAY", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["SET 4 PULSANTI RETROILLUMINATI LED", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["MOUSE WIRELESS", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["BATTERIE VARTA ZINCO-CARBONIO", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["SMERIGLIATRICE 1200W", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["LEVIGATRICE ORBITALE 150/430W", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["LAME PER SEGA CIRCOLARE 48 DENTI", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["CUTTER 18 MM", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["CLEVACHIODI 50 CM", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["FORBICI DA ELETTRICISTA", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["SET CHIAVI INGLESI", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["PORTAINSERTI MAGNETICI", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["INSERTI TORX T20", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["DISCHI ABRASIVI VELCRO", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["DISCO DA TAGLIO PER FERRO", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["CARTA VETRATA GRANA 60", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["COPRIPAVIMENTO BULLONATO 3 MM", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["MANIGLIA MILANO IN ALLUMINIO", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["TASSELLI NYLON SB9", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["BULLONI ZINCATI", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["COLLARI PER TUBI", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["PIASTRA METALLICA", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["REGOLATORE PER SUPERFICI", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["RUOTE PIVOTTANTI GOMMA", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["GANCI A MURO", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["GANCIO FERMAPERSIANE", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["TENDITORE 2 OCCHI", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["FASCETTE DI CABLAGGIO", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["CLIP PER CINTINI", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["LUCCHETTO START 40 MM", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["FERMAPORTA", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["ELEMENTI PER RADIATORE", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["CATENE DA NEVE", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["TALLONETTE", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["VALVOLA CO2", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["GUARNIZIONE MANOMETRO", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["GRASSO CATENA WD40 SPECIALIST MOTO", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["DISOSSIDANTE REMOZ", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["AREXONS SVITOL SPRAY", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["ANTIRUGGINE ELIOMARE 110", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["SCHIUMA POLIURETANICA TYTAN RAPIDA", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["SIGILLANTE POLIMAX HIGH TACK", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["ACQUARAGIA FIDEA 022", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["PENNELLESSA MOD. 100 MAURER", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["RULLI PERLON MICROFIBRA", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["RUOTE TRICOLORE 500G", null, null, null],
  ["ESTINTORE A SCHIUMA 6L OMOLOGATO", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["ESTINTORE 6 KG OMOLOGATO", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["PIANTANA PORTA ESTINTORI", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["CAPPUCCIO DI PROTEZIONE PER ESTINTORI", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["PEZZI DI RICAMBIO PER ESTINTORI", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["BOMBOLA OSSIGENO COMPRESSO 110 BAR 0,95 L", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["PULSOSSIMETRO DA DITO OXY-2", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["PALLONE RIANIMAZIONE AMBU MONOUSO", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["ACQUA BIDISTILLATA F.U. PURA AIESI 10 L", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["CEROTTI MEDIPRESTERIL TNT", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["BENDE MEDICAZIONE MEDIPRESTERIL 6X400 CM", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["GARZE MEDIPRESTERIL 36X40 CM", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["RETE TUBOLARE DA POLSO", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["GHIACCIO ISTANTANEO 2 BUSTE", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["COTONE IDROFILO F.U. 100 G", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["CREMA FISIOCREM TRAUMALENE 50 ML", "Materiali", "Sicurezza e medicale", "nonfood"],
  ["REVISIONE ESTINTORI CO2 5 KG", "Manutenzioni", "Manutenzioni e assistenza", "servizio"],
  ["MANUTENZIONE STRAORDINARIA ESTINTORI 6L", "Manutenzioni", "Manutenzioni e assistenza", "servizio"],
  ["RICARICA ESTINTORE 6 KG", "Manutenzioni", "Manutenzioni e assistenza", "servizio"],
  ["SOSTITUZIONE FILTRI ACQUA TECNOFONTE", "Manutenzioni", "Manutenzioni e assistenza", "servizio"],
  ["INTERVENTO DI DERATTIZZAZIONE", "Servizi", "Pulizie e disinfestazione", "servizio"],
  ["DUPLICATO CHIAVI", "Manutenzioni", "Manutenzioni e assistenza", "servizio"],
  ["ANALISI DI LABORATORIO ROUTINE CHIMICA", "Manutenzioni", "Manutenzioni e assistenza", "servizio"],
  ["CARTUCCIA DETERGENTE GREEN", "Materiali", "Materiale di consumo", "nonfood"],
  ["SUPERFOAM VF3 20 L", "Materiali", "Materiale di consumo", "nonfood"],
  ["INSETTICIDA ULTRAKILL TERMINATOR RTU 2.0", "Materiali", "Materiale di consumo", "nonfood"],
  ["SPUGNA GOMMA MAGICA", "Materiali", "Materiale di consumo", "nonfood"],
  ["PALETTA IN FERRO", "Materiali", "Materiale di consumo", "nonfood"],
  ["BIDONI INDUSTRIALI NERI 75 L", "Materiali", "Materiale di consumo", "nonfood"],
  ["STURALAVANDINO PER CUCINE", "Materiali", "Materiale di consumo", "nonfood"],
  ["RIMUOVI ODORI DAGLI SCARICHI", "Materiali", "Materiale di consumo", "nonfood"],
  ["DEODORANTE PER AMBIENTI FRESCO BUCATO", "Materiali", "Materiale di consumo", "nonfood"],
  ["PIROTTINO ROYAL 1", "Materiali", "Monouso e packaging", "nonfood"],
  ["CARTA GIORNALE ALIMENTARE NEWSPAPER 30X40 500 PZ", "Materiali", "Monouso e packaging", "nonfood"],
  ["FOGLI HD 25X37 CM", "Materiali", "Monouso e packaging", "nonfood"],
  ["VASCHETTE ALLUMINIO PER TORTE 100 PZ", "Materiali", "Monouso e packaging", "nonfood"],
  ["STAMPO PANETTONE ALTO RIGIDO 750 G", "Materiali", "Monouso e packaging", "nonfood"],
  ["CARTA MERLETTATA PER DOLCI 250 PZ", "Materiali", "Monouso e packaging", "nonfood"],
  ["VASSOI GOGO ROTONDI NERI", "Materiali", "Monouso e packaging", "nonfood"],
  ["VASSOI STELLINO", "Materiali", "Monouso e packaging", "nonfood"],
  ["MINI MEDORO 9,5 CM", "Materiali", "Monouso e packaging", "nonfood"],
  ["SPIEDINI IN LEGNO 100 PZ", "Materiali", "Monouso e packaging", "nonfood"],
  ["SPADA BAMBOO 100 PZ", "Materiali", "Monouso e packaging", "nonfood"],
  /* D-096 (07/10): richieste del cliente */
  ["SPADA IN BAMBOO 12 CM", "Materiali", "Monouso e packaging", "nonfood"],
  ["SPADE IN BAMBOO CF.100", "Materiali", "Monouso e packaging", "nonfood"],
  ["CARTUCCIA DETER.GREEN", "Materiali", "Materiale di consumo", "nonfood"],
  ["SPAGO DA COTTURA BIANCO 1 KG", "Materiali", "Monouso e packaging", "nonfood"],
  ["SACCHETTI SHOPPER BIOCOMPOSTABILI 35X65 500 PZ", "Materiali", "Monouso e packaging", "nonfood"],
  ["SPAGO IN CANAPA 500 G", "Materiali", "Monouso e packaging", "nonfood"],
  ["PANETTONE CLASSICO 1 KG", "Pane e prodotti da forno", "Colazione e pasticceria da forno", "merce"],
  ["CARTUCCIA TONER COMPATIBILE HP", "Materiali", "Cancelleria e ufficio", "nonfood"],
  ["LIBRO GIORNALE 400 FOGLI", "Materiali", "Cancelleria e ufficio", "nonfood"],
  ["BUSTE ARGENTO 16X25 CM", "Materiali", "Cancelleria e ufficio", "nonfood"],
  ["RACCOGLITORE A LEVA D.8", "Materiali", "Cancelleria e ufficio", "nonfood"],
  ["BLOCCO BUONI DI CONSEGNA 12X17", "Materiali", "Cancelleria e ufficio", "nonfood"],
  ["CARTA PER STAMPANTE A4 80G 500 FOGLI", "Materiali", "Cancelleria e ufficio", "nonfood"],
  ["BUSTE CON FORATURA UNIVERSALE A4", "Materiali", "Cancelleria e ufficio", "nonfood"],
  ["PORTADOCUMENTI 7 CM", "Materiali", "Cancelleria e ufficio", "nonfood"],
  ["MATITE TRIANGOLARI HB CON GOMMINO", "Materiali", "Cancelleria e ufficio", "nonfood"],
  ["REGISTRAZIONE DOMINIO WORDPRESS", "Servizi", "Software e abbonamenti", "servizio"],
  ["CANONE PEC ARUBA SERTOURISTSRL@PEC.IT", "Servizi", "Software e abbonamenti", "servizio"],
  ["SERVIZIO FATTURAZIONE ELETTRONICA DIMENSIONE", "Servizi", "Software e abbonamenti", "servizio"],
  ["COMUNICAZIONE PEC C.C.I.A.A.", "Partite finanziarie", "Spese accessorie", "finanziario"],
  ["CONSEGNA ELENCHI TELEFONICI TIM", "Utenze", "Telefonia e connettivita", "utenza"],
  ["IMPOSTA DI REGISTRO", "Partite finanziarie", "Imposte, tasse e bolli", "finanziario"],
  ["TASSA ARCHIVIO", "Partite finanziarie", "Imposte, tasse e bolli", "finanziario"],
  ["MARCA DA BOLLO VIRTUALE", "Partite finanziarie", "Imposte, tasse e bolli", "finanziario"],
  ["BOLLO VIRTUALE ACQUEDOTTO PUGLIESE", "Partite finanziarie", "Imposte, tasse e bolli", "finanziario"],
  ["SPESE SCIA", "Partite finanziarie", "Imposte, tasse e bolli", "finanziario"],
  ["CITY TAX", "Partite finanziarie", "Imposte, tasse e bolli", "finanziario"],
  ["VERBALE SANZIONE ALD AUTOMOTIVE", "Partite finanziarie", "Imposte, tasse e bolli", "finanziario"],
  ["TASSE DI SERVIZIO SUMUP GIUGNO 2026", "Partite finanziarie", "Spese accessorie", "finanziario"],
  ["TARIFFE E OPZIONI PRENOTAZIONE RYANAIR", "Partite finanziarie", "Spese accessorie", "finanziario"],
  ["PARCHEGGIO AEROPORTO LA PERLA DEL SUR", "Partite finanziarie", "Spese accessorie", "finanziario"],
  ["QUOTA FIPE", "Servizi", "Diritti e quote associative", "servizio"],
  ["DOR INCASSI COMPLEMENTARI", "Servizi", "Diritti e quote associative", "servizio"],
  ["DICHIARAZIONE DEI REDDITI", "Servizi", "Onorari e prestazioni professionali", "servizio"],
  ["INVII TELEMATICI 1 TRIMESTRE", "Servizi", "Onorari e prestazioni professionali", "servizio"],
  ["ONERI CHIUSURA CONTRATTI DI LOCAZIONE", "Servizi", "Noleggi", "servizio"],
  ["STAMPA MENU COMUNIONE PERSONALIZZATI 14 PZ", "Marketing e comunicazione", "Grafica e stampa", "servizio"],
  ["ADESIVI PROMOZIONALI IN PVC BIANCO 74 PZ", "Marketing e comunicazione", "Grafica e stampa", "servizio"],
  ["PANNELLO IN FOREX 120X80", "Marketing e comunicazione", "Insegne e segnaletica", "servizio"],
  ["ADESIVI QUADRO ELETTRICO SOTTO TENSIONE", "Marketing e comunicazione", "Insegne e segnaletica", "servizio"],
  ["PANNELLI SEGNALETICI VARI", "Marketing e comunicazione", "Insegne e segnaletica", "servizio"],
  ["SEGNALETICA DA UFFICIO", "Marketing e comunicazione", "Insegne e segnaletica", "servizio"],
  ["SEGNALI ADESIVI INOX BAGNO DONNA", "Marketing e comunicazione", "Insegne e segnaletica", "servizio"],
  /* D-088, secondo giro: dal resoconto del Pi. La targa dell'auto a noleggio non e' segnaletica; l'arredo
   * fatto su misura e' un cespite, lo scaffale in kit no; le casse audio vanno con mixer e console. */
  ["Gruppo Richiesto: B / B / GRUPPO B Data inizio: 30-08-2024 | Targa: GT633ZR | Conducente: ROSSI MARIO", "Servizi", "Noleggi", "servizio"],
  ["CARTELLI AVVISI IN POLIONDA F.TO A4 CON FORI", "Marketing e comunicazione", "Insegne e segnaletica", "servizio"],
  ["Si rimette fattura per fornitura e montaggio di moduli porta bicchieri con mensole in lamiera bucata", "Attrezzature", "Arredo e complementi", "cespite"],
  ["scaffali porta bicchieri realizzati con tubolare e ripiani in lamiera bucata", "Attrezzature", "Arredo e complementi", "cespite"],
  ["REALIZZAZIONE MOBILE POSTAZIONE DJ", "Attrezzature", "Arredo e complementi", "cespite"],
  ["REALIZZAZIONE DI 11 TAVOLINETTI", "Attrezzature", "Arredo e complementi", "cespite"],
  ["MOBILE BANCO", "Attrezzature", "Arredo e complementi", "cespite"],
  ["BANCHI DA COCKTAIL CON RUOTE", "Attrezzature", "Arredo e complementi", "cespite"],
  ["SCAFFALE IN KIT 100X40 2 MT.H", "Attrezzature", "Arredo e complementi", "nonfood"],
  ["REALIZZAZIONE APP MOBILE", null, null, null],
  ["CLA406.2A White", "Attrezzature", "Cucina, bar e impianti", "cespite"],
  ["VXS8W - Coppia - Bianche", "Attrezzature", "Cucina, bar e impianti", "cespite"],
  ["ART 935-A", "Attrezzature", "Cucina, bar e impianti", "cespite"],
  ["ART 912A", "Attrezzature", "Cucina, bar e impianti", "cespite"],
  ["XMV 4280", "Attrezzature", "Cucina, bar e impianti", "cespite"],
  ["Sub 8003 AS II", "Attrezzature", "Cucina, bar e impianti", "cespite"],
  ["OTTOCENTO COLTELLO TAVOLA ART4201", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["0005RINSENSHINE RINSE N SHINE ..", "Materiali", "Materiale di consumo", "nonfood"],
  ["SALVIETT. IMBEVUTE LEMON LEONE- CM 9X7 L", "Materiali", "Materiale di consumo", "nonfood"],
  ["0001SPLUBRINOX LUBRINOX .", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["Cima 3 Legnoli bianca diametro 18 mm", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["LAMPADARI IN LEGNO", "Materiali", "Audio, luci e ricambi tecnici", "nonfood"],
  ["(ROUTINE)", "Manutenzioni", "Manutenzioni e assistenza", "servizio"],
  ["Dichiarazioni dei redditi", "Servizi", "Onorari e prestazioni professionali", "servizio"],
  ["DIREZIONE ARTISTICA EVENTI GIUGNO 2021", "Servizi", "Eventi e spettacolo", "servizio"],
  ["Installazione e formazione", "Servizi", "Software e abbonamenti", "servizio"],
  ["Spese varie al 30.06.2026", "Partite finanziarie", "Spese accessorie", "finanziario"],
  ["2.50.", "Attrezzature", "Arredo e attrezzature di spiaggia", "cespite", "TELONI SINISI S.N.C."],
  ["NI CM (L)255 X (H)243 CADAUNO;", "Attrezzature", "Arredo e attrezzature di spiaggia", "cespite", "TELONI SINISI S.N.C."],
  ["2.50.", null, null, null, "BAR ROSSI"],
  /* D-088, terzo giro: dal diff_merceo del Pi, righe che il secondo giro spostava da una voce gia'
   * giusta (onorari del commercialista, vernici, opere) o lasciava senza voce (rondella, stecchi). */
  ["Onorario per la tenuta delle vs scritture contabili e paghe, invii telematici", "Servizi", "Onorari e prestazioni professionali", "servizio"],
  ["PRIMO ACCONTO INVII TELEMATICI 2° SEMESTRE 2023", "Partite finanziarie", "Acconti e anticipi", "finanziario"],
  ["SMALTO ANTIRUGGINE BIANCO 0,750", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["SPRAY SMALTO AREXONS TINTE RAL 400 ML", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["FONDO COPROMACCHIA TYTAN 400 ML", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["PENNELLO PER PITTURA C/M. BLU 3", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["TYTAN SILICONE UNIVERSALE 1.0 TRASPARENTE", "Materiali", "Materiali edili e metalli", "nonfood"],
  ["RONDELLA PIANA 10X20 ZINCATA STV", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["del: 18-GIU-24 Matricola: 2 GANCIO A MURO ZINCAT", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["10750 FASCETTA ACCIAIO 18-32", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["FORBICI ACCIAIO CM. 20 UFFICIO", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["102 3/4 FILTRO PER VALVOLA DI FONDO 3/4", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["BULLONI TT 6X100 ZINCATI 100PZ", "Materiali", "Ferramenta e manutenzione", "nonfood"],
  ["SPIEDINO BANDIERA BAMBU 15CM BYO 100PZ", "Materiali", "Monouso e packaging", "nonfood"],
  ["REALIZZAZIONE E POSA IN OPERA DI MOBILE DI SERVIZIO CON ANTE IN LEGNO", "Manutenzioni", "Opere e migliorie", "cespite"],
  ["IBC\\ PIATTO BIANCO IN MELAMINA D. CM. 30 ART. ME-1643-3006", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["VASSOIO MELAMINA SHOW PLA BIANCO 70X20", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["OTTOCENTO DZ.FORCHETTINA DOLCE ART.2114", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["SCAFFALE IN KIT 80X40X200 GRIGIO CHIARO", "Attrezzature", "Arredo e complementi", "nonfood"],
  ["Cartello antincendio 12x14,5 cm Cartelli Segnalatori Pulsante allarme", "Marketing e comunicazione", "Insegne e segnaletica", "servizio"],
  ["CANONE SERVIZIO FATTURAZIONE ELETTRONICA", "Servizi", "Software e abbonamenti", "servizio"],
  /* D-080 (03/10): dal resoconto della coerenza col fornitore sul reale. Righe senza regola che
   * il fornitore deduceva male, e utensili che finivano fra vini, gelati e materiali edili. */
  ["SPESE BANCARIE", "Partite finanziarie", "Spese accessorie", "finanziario"],
  ["COMMISIONE SOLLECITI", "Partite finanziarie", "Spese accessorie", "finanziario"],
  ["Oneri di istruttoria integrati", "Partite finanziarie", "Spese accessorie", "finanziario"],
  ["CACIOTTA DOLCEROSA", "Latticini", "Formaggi freschi e spalmabili", "merce"],
  ["CACIORICOTTA G", "Latticini", "Formaggi freschi e spalmabili", "merce"],
  ["DISPENCER PLASTICO CREAMI", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["STA\\ SECCHIELLO CHAMPAGNE IN ACCIAIO H. 21 AR", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["ILS\\ PORZIONATORE GELATO D44 ACCIAIO INOX ART", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["FJJA\\ FRUSTA X PASTICCERIA INH SILICONE CM.6X", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["ABE\\ MOLLA INSALATA LONG. CM. 27 ACCIAIO INOX", "Attrezzature", "Utensili e piccola attrezzatura", "nonfood"],
  ["PENTOLA CUOCIPASTA 40 LT", "Attrezzature", "Cucina, bar e impianti", "cespite"],
  ["CHAMPAGNE MOET BRUT 75CL", "Bevande", "Vini e spumanti", "merce"],
  ["CAFFE SHAKERATO", "Bevande", "Caffe", "merce"],
];

console.log("\n[2] banco merceologico (" + CASI.length + " casi, decoy inclusi)");
let casiKo = 0;
for (const [desc, cat, sub, cls, forn] of CASI) {
  const e = C.classifica(desc, { totale: 10, fornitore: forn });
  if (cat === null) {
    if (e.ok) { fallito('"' + desc.slice(0, 44) + '" dovrebbe restare non classificato, invece → ' + e.categoria); casiKo++; }
    continue;
  }
  if (!e.ok) { fallito('"' + desc.slice(0, 44) + '" NON classificato, atteso ' + cat + " > " + sub); casiKo++; continue; }
  if (e.categoria !== cat || e.sottocategoria !== sub || e.classe !== cls) {
    fallito('"' + desc.slice(0, 44) + '" → ' + e.categoria + " > " + e.sottocategoria + " [" + e.classe
      + "] · atteso " + cat + " > " + sub + " [" + cls + "] (regola #" + e.regola + ")");
    casiKo++;
  }
}
if (!casiKo) ok(CASI.length + " casi corretti su categoria, sottocategoria e classe");

/* -------------------------------------- 2b. QUARTO LIVELLO: banco dei gruppi */
/* Stessa logica del banco L0, un livello piu' sotto: `[desc, sottocategoria, gruppo]`.
 * La sottocategoria e' l'INDICE del gruppo, quindi va passata: prima di confrontare
 * il gruppo, il test verifica che L0 abbia davvero messo la riga in quella
 * sottocategoria. Senza questo controllo un gruppo "giusto" potrebbe essere
 * calcolato dentro una sottocategoria sbagliata e il test resterebbe verde.
 * `null` come gruppo = deve restare senza gruppo (fallback), non indovinato. */
const CASI_G = [
  ["POLPO SENEGAL T6(0.8/1.2)EL DIABL S **OCTOPUS VULGARIS", "Molluschi cefalopodi", "Polpo"],
  ["CALAMARO PUL INDIA U/10 IQF GR800SG **UROTEUTHIS DUVACELI", "Molluschi cefalopodi", "Calamaro"],
  ["SEPPIA PULITA CONGELATA 100/200 IQF (CTC) - 5 KG", "Molluschi cefalopodi", "Seppia"],
  ["GAMBERO ARGENTINO DEVENATO SGUSCIATO 10/20 6X800GR", "Crostacei", "Gambero"],
  ["MAZZANCOLLA TROP. SGUSC. 26/30 ALL.ECUADOR", "Crostacei", "Mazzancolla"],
  ["SCAMPI 10/15  PORCUPINE", "Crostacei", "Scampi"],
  ["COZZE NERE // COZZE NERE", "Molluschi bivalvi", "Cozze e mitili"],
  ["VONGOLE VERACI", "Molluschi bivalvi", "Vongole"],
  ["OSTRICHE CONCAVE", "Molluschi bivalvi", "Ostriche"],
  /* decoy del quarto livello: dentro Crostacei nessuna regola deve prendere una
     mazzancolla per un gambero solo perche' entrambe contengono "GAMB"?  qui il
     rischio e' l'ordine delle regole, ed e' esattamente cio' che il banco fissa. */
  ["CANOCCHIE NOSTRANE", "Crostacei", "Canocchie"],
  ["GIN BEEFEATER LT 1", "Liquori e distillati", "Gin"],
  ["APERITIVO GAMONDI Lt.1", "Liquori e distillati", "Aperitivi e bitter"],
  ["BIRRA ALHAMBRA LAGER CL 33", "Birre", "Birra in bottiglia"],
  ["FUSTO BIRRA DOLOMITI PILS LEONARDO lt 24", "Birre", "Fusti alla spina"],
  ["ROSATO DI NEGROAMARO DOMODO IGP PUGL IA CL. 75", "Vini e spumanti", "Vino rosato"],
  /* il difetto trovato misurando i gruppi: CUVEE PRESTIGE e' uno spumante, non un
     dessert. Il caso resta qui perche' un token generico rimesso in "Dessert pronti"
     lo farebbe tornare, e questa volta si vedrebbe subito. */
  ["CUVEE PRESTIGE EXTRA DRY DE BERNARD MILLESIMATO cl. 75", "Vini e spumanti", "Spumanti e champagne"],
  ["CEDRATA BIO PLOSE cl. 27,5", "Bibite e soft drink", "Aranciate e agrumi"],
  ["TE' AL LIMONE BIO PLOSE cl. 27.5", "Succhi, te e latti vegetali", "Te freddo e infusi"],
  ["ACQUA NATURALE RECOARO cl. 50 PET", "Acque minerali", "Acqua naturale"],
  ["IL MARCHESE: 500 ML OLIO E.V.O. PRODOTTO ITALIANO.", "Grassi e oli", "Olio extravergine"],
  ["OLIO DI SEMI DI GIRASOLE PET 5 LT", "Grassi e oli", "Olio di semi"],
  ["MAIONESE GASTRONOMICA 5KG HEIN", "Condimenti e salse", "Maionese"],
  ["PEPE NERO MACINATO BS GR500 ITALDROGHE", "Sale, zucchero e spezie", "Pepe"],
  ["PANZEROTTINI POM/MOZ FORNO F.", "Fritti e panificati surgelati", "Panzerotti"],
  ["CORNETTO CLASSICO X 24", "Colazione e pasticceria da forno", "Cornetti e croissant"],
  ["SEMOLA RIMACINATA 100% ITA 1KG", "Farine e semole", "Semola"],
  ["TOVAGLIOLO 25X25 NERO PZ.100", "Monouso e packaging", "Tovaglioli e tovagliato"],
  ["VITI TIRAFONDI TE 8X60 + RONDELLE", "Ferramenta e manutenzione", "Viteria e minuteria"],
  ["ELABORAZIONE CEDOLINI LUGLIO 2026", "Consulenze e paghe", "Paghe e personale"],
  ["QUOTA VARIABILE DEPURAZIONE", "Acqua e fognatura", "Fognatura e depurazione"],
  // D-070 (28/09): il gruppo segue la casa nuova
  ["TAGLIOLINE AL NERO DI SEPPIA KG. 1.5", "Pasta fresca", "Tagliolini"],
  ["CALAMARATA GR450 F OROGIALLO", "Pasta fresca", "Calamarata"],
  ["PATATA DIPPERS C/BUCCIA", "Fritti e panificati surgelati", "Patate fritte"],
  ["PATATE STEAKHOUSE10MM 2,5KG", "Fritti e panificati surgelati", "Patate fritte"],
  ["DATTERINO GIALLO IN SUCCO 800G", "Conserve e scatolame", "Datterino in scatola"],
  /* D-078 (30/09) */
  ["TONNO BUSTA 1KG SCUDO", "Conserve e scatolame", "Tonno e pesce in scatola"],
  ["FILETTO D'OMBRINA ATLANTICO 1000/2000 CINA", "Pesce surgelato", "Ombrina"],
  ["FILETTO ORATA C/P 160/200 KG5 IQF.", "Pesce surgelato", "Orata"],
  ["ALGA WAKAME 10PZ X 1KG", "Ortofrutta lavorata e IV gamma", "Alghe"],
  ["FA COR REB CEREALI VUOTO", "Colazione e pasticceria da forno", "Cornetti e croissant"],
  ["TART. TONDA", "Semilavorati e decorazioni", "Tartellette e basi"],
  ["GRAN MILANESE", "Avicolo", "Cotoletta di pollo"],
  ["SCRIGNI DI BURRATA", "Pasta surgelata", "Pasta ripiena"],
  ["CHIOCCIOLINE", "Snack e frutta secca", "Patatine e chips"],
  ["POP CHIPS TRASPARENTI CIUFFO GR 50", "Snack e frutta secca", "Patatine e chips"],
  ["SOIA DRINK", "Succhi, te e latti vegetali", "Latti vegetali"],
  ["KIT CAMPARI SODA", "Monouso e packaging", "Piatti e bicchieri"],
  ["PORTA CAFFE' IN CARTONCINO", "Monouso e packaging", "Contenitori da asporto"],
  ["HENDRICK'S GIN GRAN CABARET CL 70", "Liquori e distillati", "Gin"],
  /* D-098 (08/10): micro-categorie dei salumi chieste dal cliente. Il crudo nazionale sta nel
     crudo; il jamon e la mortadella prima del crudo, che altrimenti li prenderebbe (CRUDO,
     GRAN RISERVA). Il cotto resta cotto. */
  ["CRUDO NAZIONALE S/O", "Salumi e suino", "Prosciutto crudo"],
  ["PR.CRUDO DOLCE RISERVA FERRARINI ADD.S/O", "Salumi e suino", "Prosciutto crudo"],
  ["PROSCIUTTO CRUDO DI PARMA 18 MESI", "Salumi e suino", "Prosciutto crudo"],
  ["JAMON IBERICO DE BELLOTA", "Salumi e suino", "Jamon iberico"],
  ["PROSCIUTTO CRUDO IBERICO PATA NEGRA", "Salumi e suino", "Jamon iberico"],
  ["MORTADELLA BOLOGNA IGP GRAN RISERVA", "Salumi e suino", "Mortadella"],
  ["MORTADELLA C/PISTACCHIO KG 6", "Salumi e suino", "Mortadella"],
  ["PROSCIUTTO COTTO ALTA QUALITA", "Salumi e suino", "Prosciutto cotto"],
  /* il serrano e' un crudo, non un iberico: farebbe da benchmark all'iberico */
  ["JAMON SERRANO G.RISERVA", "Salumi e suino", "Prosciutto crudo"],
  ["JAMON CEBO DE CAMPO IBERICO G100SV", "Salumi e suino", "Jamon iberico"],
  ["MORTAD.BOL.IGP BEDESCHI 1/2 K3 S/V", "Salumi e suino", "Mortadella"],
  ["CROCCHE' MORTADELLA E PROVOLA PF 25GR 2.5KG DERADO FS", "Fritti e panificati surgelati", "Crocchè"],
  ["PANZEROTTINI ROMAGNOLA-MORTADELLA P/FRN GR. 400", "Fritti e panificati surgelati", "Panzerotti"],
  /* D-142 (15/10): micro-categorie a grana fine, ognuna col suo benchmark. Patate e crocchè non stanno
     insieme; la crocchè di patate e' una crocchè, la bufala non e' un fiordilatte, l'affumicato non e'
     il salmone fresco, il gambero rosso non e' l'argentino, i fusilli non sono gli spaghetti. */
  ["PATATE FRITTE SURGELATE 9X9 2,5KG", "Fritti e panificati surgelati", "Patate fritte"],
  ["CROCCHETTE DI PATATE 2,5KG", "Fritti e panificati surgelati", "Crocchè"],
  ["CROCCHE' DI PATATE GR.30", "Fritti e panificati surgelati", "Crocchè"],
  ["MOZZARELLA DI BUFALA CAMPANA DOP GR 250", "Paste filate", "Mozzarella di bufala"],
  ["MOZZARELLA FIOR DI LATTE GR 100", "Paste filate", "Fiordilatte"],
  ["STRACCIATELLA DI BURRATA KG 1", "Paste filate", "Stracciatella"],
  ["SALMONE AFFUMICATO NORVEGESE AFFETTATO", "Pesce lavorato e filetti", "Salmone affumicato"],
  ["GAMBERO ROSSO DI MAZARA 1A", "Crostacei", "Gambero rosso"],
  ["TOTANO PULITO ANELLI", "Molluschi cefalopodi", "Totano"],
  ["FUSILLI DE CECCO N.34 KG 3", "Pasta secca e riso", "Fusilli"],
  ["SPAGHETTI N.12 KG 5", "Pasta secca e riso", "Spaghetti"],
  /* D-143, dal diff reale (15/10): il gambero ripieno non e' un crostaceo, il panato «RED» non e' un gambero rosso */
  ["PANCIOTTI CAPPESANTE-GAMBERI MARE KG. 2", "Pasta surgelata", "Pasta ripiena"],
  ["FRITTELLINE MURGIAMARE (GAMBERI E ZUCCHINE ) 5 BS X 1 KG", "Fritti e panificati surgelati", "Frittelle"],
  ["GAMBERO RED PANATO 4X800GR PACIFIC WEST", "Crostacei", "Gambero panato"],
  ["GAMBERO KURO PANATO 4X800GR PACIFIC WEST", "Crostacei", "Gambero panato"],
];

let G = null;
try { G = MER.classificatoreGruppi(CFG); }
catch (e) { fallito(e.message); }

if (G) {
  console.log("\n[2b] banco dei GRUPPI (" + CASI_G.length + " casi · " + G.idx.n + " regole)");
  let gKo = 0;
  for (const [desc, sub, grp] of CASI_G) {
    const e0 = C.classifica(desc, { totale: 10 });
    /* Il gruppo vive dentro la sottocategoria: se L0 sbaglia il contenitore, il
       gruppo non e' verificabile e il caso e' fallito, non "da ignorare". */
    if (!e0.ok || e0.sottocategoria !== sub) {
      fallito('"' + desc.slice(0, 40) + '" L0 → ' + (e0.ok ? e0.sottocategoria : "non classificato")
        + ", attesa sottocategoria " + sub + " (il gruppo non è verificabile)");
      gKo++; continue;
    }
    const eg = G.classifica(desc, e0.sottocategoria);
    if (grp === null) {
      if (eg.ok) { fallito('"' + desc.slice(0, 40) + '" doveva restare senza gruppo, invece → ' + eg.gruppo); gKo++; }
      continue;
    }
    if (!eg.ok) { fallito('"' + desc.slice(0, 40) + '" nessun gruppo, atteso ' + grp + " (" + eg.motivo + ")"); gKo++; continue; }
    if (eg.gruppo !== grp) {
      fallito('"' + desc.slice(0, 40) + '" → gruppo ' + eg.gruppo + ", atteso " + grp
        + " (regola #" + eg.regola + " dentro " + sub + ")");
      gKo++;
    }
  }
  if (!gKo) ok(CASI_G.length + " casi corretti su gruppo, dentro la sottocategoria attesa");

  /* Ogni gruppo deve avere un'emoji: la validazione del config lo pretende gia',
     ma qui si controlla anche che il DIZIONARIO appiattito che va alla vista sia
     completo. Un gruppo senza icona a schermo sembrerebbe un dato mancante. */
  const senzaEmo = CFG.gruppi.regole.filter(R => !R.emoji).map(R => R.gruppo);
  if (senzaEmo.length) fallito("gruppi senza emoji: " + senzaEmo.join(", "));
  else ok(new Set(CFG.gruppi.regole.map(R => R.gruppo)).size + " gruppi distinti, tutti con emoji");

  /* MACRO: ordine dichiarato e completo. Una macro presente nella mappa ma non
     nell'ordine finirebbe in fondo alla vista senza che nessuno l'abbia deciso. */
  const mac = new Set(Object.values((CFG.macro && CFG.macro.mappa) || {}));
  if (CFG.macro && CFG.macro.non_classificato) mac.add(CFG.macro.non_classificato);
  const ord = new Set((CFG.macro && CFG.macro.ordine) || []);
  const fuoriOrdine = [...mac].filter(m => !ord.has(m));
  const ordFantasma = [...ord].filter(m => !mac.has(m));
  if (fuoriOrdine.length) fallito("macro non presenti in `macro.ordine`: " + fuoriOrdine.join(", "));
  else if (ordFantasma.length) fallito("`macro.ordine` cita macro inesistenti: " + ordFantasma.join(", "));
  else ok("macro.ordine completo: " + (CFG.macro.ordine || []).join(" › "));
}

/* ------------------- 2c. IL MECCANISMO, non i singoli casi (23/09, D-062) */
/* I banchi sopra fissano ~110 righe reali. Ma un banco di casi protegge solo i casi che
 * contiene: il difetto che Walter ha trovato (il gelato al fiordilatte finito in Latticini)
 * esisteva perche' la categoria la decideva la POSIZIONE della regola nel file. Qui si
 * verificano le proprieta' STRUTTURALI che rendono quel difetto impossibile, cosi' il
 * controllo vale anche per le righe che nessuno ha ancora pensato di scrivere. */
console.log("\n[2c] proprieta strutturali del motore");
{
  /* (a) L'ORDINE DELLE REGOLE NON DEVE CONTARE. Questo e' IL test: si rimescolano le
   * regole e si richiede che la classificazione non cambi su tutto il banco. Se qualcuno
   * domani risolve una collisione spostando una regola piu' in alto invece di dichiarare
   * una `priorita`, questo test diventa rosso. Le regole `solo_se_zero` (righe tecniche)
   * restano al loro posto: dipendono dall'importo, non dalla merceologia. */
  const mescola = (arr, seed) => {
    const a = arr.slice(); let s = seed;
    const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  let instabili = 0;
  for (const seed of [7, 91, 4242]) {
    const cfgMix = JSON.parse(JSON.stringify(CFG));
    const fisse = cfgMix.regole.filter(r => r.solo_se_zero);
    const mobili = mescola(cfgMix.regole.filter(r => !r.solo_se_zero), seed);
    cfgMix.regole = fisse.concat(mobili);
    let Cmix = null;
    try { Cmix = MER.classificatore(cfgMix); } catch (e) { fallito("config non compilabile dopo shuffle: " + e.message); break; }
    for (const [desc, cat, sub, , forn] of CASI) {
      if (cat === null) continue;
      const a = C.classifica(desc, { totale: 10, fornitore: forn }), b = Cmix.classifica(desc, { totale: 10, fornitore: forn });
      if (a.categoria !== b.categoria || a.sottocategoria !== b.sottocategoria) {
        if (instabili < 6) fallito('ordine-dipendente (seed ' + seed + '): "' + desc.slice(0, 40)
          + '" → ' + b.categoria + " > " + b.sottocategoria + " invece di " + cat + " > " + sub
          + " · serve una `priorita`, non una riga spostata");
        instabili++;
      }
    }
  }
  if (!instabili) ok("classificazione stabile su 3 rimescolamenti delle regole: l'ordine non decide piu");
  else fallito(instabili + " esiti dipendono dall'ordine delle regole");

  /* (b) JOLLY TROPPO CORTI: la famiglia "ORATA dentro DECORATA". Un prefisso di 4 lettere
   * o meno aggancia mezzo vocabolario (`POLIP*` prendeva POLIPROPILENE, `MAZZ*` i mazzi di
   * fiori). Sotto i 5 caratteri si pretende una dichiarazione esplicita, cosi' nessuno ne
   * aggiunge uno per distrazione. */
  /* Whitelist: ognuno MISURATO sul corpus, non ammesso per comodita'.
   * POLP*  -> 531 righe di polpo (135.192 EUR); POLPETTE/POLPA/POLPACHEF sono gia'
   *           esclusi per nome nella regola stessa: tiene il 99% del valore.
   * COZZ*  -> 402 righe, TUTTE cozze (12.979 EUR): zero falsi positivi su 59.435 righe.
   * FP81* NC3* NP3* -> codici articolo di fornitore (registratore Epson, connettori XLR),
   *           non parole di lingua: il jolly copre le varianti di sigla (NC3FXX, NP3XB). */
  const CORTI_AMMESSI = new Set(["NS*", "CO*", "TE*", "POLP*", "COZZ*", "FP81*", "NC3*", "NP3*"]);
  const corti = [];
  for (const r of CFG.regole)
    for (const t of (r.any || []))
      if (t.endsWith("*") && t.replace(/\*$/, "").replace(/[^A-Z]/gi, "").length < 5 && !CORTI_AMMESSI.has(t))
        corti.push(t + " (" + r.sottocategoria + ")");
  if (corti.length) fallito("jolly sotto 5 lettere, agganciano troppo: " + corti.join(", ")
    + " · vedi POLIP*/MAZZ* rimossi il 23/09");
  else ok("nessun jolly piu corto di 5 lettere fuori dalla whitelist");

  /* (c) Ogni `priorita` e ogni `non` va MOTIVATO nel config. Una priorita' senza il perche'
   * e' un numero che il prossimo lettore non sa se puo' toccare: e' cosi' che una regola
   * viene "sistemata" e un difetto torna. */
  const muti = CFG.regole.filter(r => r.priorita && !r.priorita_perche).map(r => r.sottocategoria);
  if (muti.length) fallito("`priorita` senza `priorita_perche`: " + muti.join(", "));
  else ok(CFG.regole.filter(r => r.priorita).length + " regole con priorita, tutte motivate nel config");
}

/* --------------------------- 2d. COERENZA COL FORNITORE (03/10, D-079) */
/* Il cliente: «CARTARIA non puo' mai fornire cibo; se un fornitore ha solo prodotti FOOD &
 * BEVERAGE, un suo prodotto non puo' finire altrove». Qui il meccanismo, su fornitori finti
 * con descrizioni vere: cosa sposta, cosa NON sposta, e quando non ha abbastanza prove per
 * decidere. Il resoconto sul corpus vero e' lo stadio [3d]. */
console.log("\n[2d] coerenza col fornitore");
{
  const riga = (forn, piva, desc, tot) => {
    const e = C.classifica(desc, { totale: tot });
    return { descrizione: desc, totale: tot, fornitore: forn, piva,
      categoria: e.ok ? e.categoria : null, sottocategoria: e.ok ? e.sottocategoria : null,
      classe: e.ok ? e.classe : null, regola: e.regola || null, fonte: e.ok ? "regola" : null };
  };
  const tante = (n, forn, piva, desc, tot) => Array.from({ length: n }, () => riga(forn, piva, desc, tot));
  const R = [];
  const segna = (nome, r) => { r._caso = nome; R.push(r); return r; };
  /* caseificio: solo latticini, una sola sottocategoria */
  R.push(...tante(10, "CASEIFICIO DI PROVA SRL", "IT01111111111", "MOZZARELLA FIORDILATTE KG 1", 30));
  R.push(...tante(3, "CASEIFICIO DI PROVA SRL", "IT01111111111", "NODINI DI GIOIA", 12));
  segna("caseificio · trasporto", riga("CASEIFICIO DI PROVA SRL", "IT01111111111", "SPESE DI TRASPORTO", 15));
  segna("caseificio · senza regola, zero euro", riga("CASEIFICIO DI PROVA SRL", "IT01111111111", "FRESELLA INTEGRALE", 0));
  segna("caseificio · senza regola", riga("CASEIFICIO DI PROVA SRL", "IT01111111111", "FRESELLA INTEGRALE", 8));
  /* grossista alimentare: F&B, piu' sottocategorie */
  for (const d of ["GRANA PADANO 1/8 (PESO 4/5KG)", "OLIO EXTRAVERGINE DI OLIVA RIBATTI 5LT", "PASTA DI SEMOLA KG 1",
    "COCA COLA LT 1.5", "CACIOCAVALLO PODOLICO", "TARALLI ALL OLIO"])
    R.push(...tante(2, "INGROSSO ALIMENTARI DI PROVA", "03333333333", d, 20));
  segna("grossista · olio per friggitrice", riga("INGROSSO ALIMENTARI DI PROVA", "03333333333", "OLIO PER FRIGGITRICE LT 10", 25));
  segna("grossista · senza regola", riga("INGROSSO ALIMENTARI DI PROVA", "03333333333", "FRESELLA INTEGRALE", 8));
  /* cartaria: solo materiali, con la P.IVA scritta nei due modi */
  R.push(...tante(10, "CARTARIA DI PROVA SRL", "02222222222", "TOVAGLIOLI 33X33 BIANCHI", 10));
  R.push(...tante(10, "CARTARIA DI PROVA SRL", "IT02222222222", "TOVAGLIOLI 33X33 BIANCHI", 10));
  segna("cartaria · busta zucchero", riga("CARTARIA DI PROVA SRL", "02222222222", "BUSTA ZUCCHERO 1KG", 4));
  segna("cartaria · zucchero in bustine", riga("CARTARIA DI PROVA SRL", "02222222222", "ZUCCHERO BUSTINE 5G", 4));
  segna("cartaria · bicchieri grappa (D-078)", riga("CARTARIA DI PROVA SRL", "02222222222", "BICCHIERI GRAPPA E AMARO", 4));
  segna("cartaria · senza regola", riga("CARTARIA DI PROVA SRL", "02222222222", "PIATTI PIANI CARTA 100PZ", 6));
  /* distributore di bevande: F&B */
  R.push(...tante(12, "BEVANDE DI PROVA SRL", "04444444444", "COCA COLA LT 1.5", 18));
  segna("bevande · kit Campari soda (D-078)", riga("BEVANDE DI PROVA SRL", "04444444444", "KIT CAMPARI SODA", 9));
  segna("bevande · bicchieri di plastica", riga("BEVANDE DI PROVA SRL", "04444444444", "BICCHIERI PLASTICA 200CC 50PZ", 9));
  /* misto: meta' e meta', nessun profilo */
  R.push(...tante(6, "CASH AND CARRY DI PROVA", "05555555555", "COCA COLA LT 1.5", 18));
  R.push(...tante(6, "CASH AND CARRY DI PROVA", "05555555555", "TOVAGLIOLI 33X33 BIANCHI", 10));
  segna("misto · olio per friggitrice", riga("CASH AND CARRY DI PROVA", "05555555555", "OLIO PER FRIGGITRICE LT 10", 25));
  /* poche righe: nessun profilo */
  R.push(...tante(5, "PICCOLO FORNITORE DI PROVA", "06666666666", "MOZZARELLA FIORDILATTE KG 1", 30));
  /* D-080: un'utenza con tre righe lette male come materiale non e' un fornitore di materiali.
     Utenze e servizi stanno nel denominatore; trasporto e sconti (classi neutre) no. */
  R.push(...tante(30, "ACQUEDOTTO DI PROVA SPA", "08888888888", "QUOTA FISSA ACQUA", 15));
  R.push(...tante(10, "ACQUEDOTTO DI PROVA SPA", "08888888888", "TUBAZIONE ZINCATA DN 50", 15));
  segna("acquedotto · senza regola", riga("ACQUEDOTTO DI PROVA SPA", "08888888888", "RECUPERO MOROSITA PRATICA", 9));
  R.push(...tante(15, "CASEIFICIO DI PROVA SRL", "IT01111111111", "SPESE DI TRASPORTO", 5));
  segna("piccolo · olio per friggitrice", riga("PICCOLO FORNITORE DI PROVA", "06666666666", "OLIO PER FRIGGITRICE LT 10", 25));
  /* senza P.IVA: vale il nome */
  R.push(...tante(12, "Panificio  di Prova", null, "PANE DI MONTAGNA", 5));
  segna("panificio senza P.IVA · senza regola", riga("PANIFICIO DI PROVA", "", "FRESELLA INTEGRALE", 3));

  const copia = JSON.stringify(R);
  const idx = C.idx;
  const { profili, esiti } = MER.coerenzaFornitori(R, idx, CFG);
  if (JSON.stringify(R) !== copia) fallito("coerenzaFornitori ha scritto sulle righe: deve solo restituire esiti");
  const P = k => profili.get(k) || {};
  const per = new Map(esiti.map(e => [R[e.i], e]));
  const caso = nome => R.find(r => r._caso === nome);
  const esito = nome => per.get(caso(nome)) || null;
  let k2 = 0;
  const atteso = (cond, msg) => { if (cond) return; fallito(msg); k2++; };

  atteso(P("P:01111111111").famiglia === "FOOD & BEVERAGE" && P("P:01111111111").sotto
    && P("P:01111111111").sotto.sottocategoria === "Paste filate",
    "profilo del caseificio: FOOD & BEVERAGE, quasi solo Paste filate (" + JSON.stringify(P("P:01111111111")) + ")");
  atteso(P("P:02222222222").famiglia === "ATTREZZATURE E MATERIALI" && P("P:02222222222").righe === 23,
    "la cartaria e' una sola anche con la P.IVA scritta IT02222222222 e 02222222222 (" + P("P:02222222222").righe + " righe)");
  atteso(P("P:05555555555").famiglia === null, "il cash and carry che vende meta' e meta' non ha profilo");
  atteso(P("P:06666666666").famiglia === null, "6 righe non bastano per un profilo (min_righe)");
  atteso(P("P:08888888888").famiglia === null && !esito("acquedotto · senza regola"),
    "l'acquedotto con 10 righe di materiale su 40 non ha profilo e non deduce niente (D-080)");
  {
    /* controprova: utenze e servizi fuori dal denominatore = il comportamento del primo giro */
    const vecchio = JSON.parse(JSON.stringify(CFG));
    vecchio.fornitori.classi_neutre = ["finanziario", "tecnica", "utenza", "servizio"];
    const v = MER.coerenzaFornitori(R, MER.costruisci(vecchio), vecchio);
    atteso(v.profili.get("P:08888888888").famiglia === "ATTREZZATURE E MATERIALI"
      && v.esiti.some(x => R[x.i] === caso("acquedotto · senza regola")),
      "controprova: contando solo merce e materiali l'acquedotto risulterebbe di materiali e dedurrebbe la riga ignota");
  }
  atteso(P("P:01111111111").famiglia === "FOOD & BEVERAGE" && P("P:01111111111").righe === 13,
    "le 16 righe di trasporto del caseificio non contano: classe neutra (righe nel denominatore: " + P("P:01111111111").righe + ")");
  atteso(P("N:PANIFICIO DI PROVA").famiglia === "FOOD & BEVERAGE", "senza P.IVA vale il nome, normalizzato");

  let e = esito("grossista · olio per friggitrice");
  atteso(e && e.tipo === "famiglia" && e.categoria === "Drogheria" && e.sottocategoria === "Grassi e oli" && e.classe === "merce"
    && e.da.classe === "cespite",
    "OLIO PER FRIGGITRICE dal grossista alimentare: da cespite (FRIGGITRICE) a Drogheria › Grassi e oli (" + JSON.stringify(e) + ")");
  e = esito("cartaria · busta zucchero");
  atteso(e && e.categoria === "Materiali" && e.sottocategoria === "Monouso e packaging",
    "BUSTA ZUCCHERO dalla cartaria: la cartaria non vende cibo, la busta e' monouso (" + JSON.stringify(e) + ")");
  atteso(!esito("cartaria · zucchero in bustine"),
    "ZUCCHERO BUSTINE dalla cartaria resta drogheria: nessuna regola dei materiali lo legge, il profilo non inventa");
  atteso(!esito("cartaria · bicchieri grappa (D-078)"), "BICCHIERI GRAPPA E AMARO resta fra le bibite: e' una richiesta del cliente (blocca_fornitore)");
  atteso(!esito("bevande · kit Campari soda (D-078)"), "KIT CAMPARI SODA dal distributore di bevande resta monouso (blocca_fornitore)");
  atteso(!esito("bevande · bicchieri di plastica"), "i bicchieri di plastica del distributore di bevande restano monouso");
  atteso(!esito("caseificio · trasporto"), "le spese di trasporto del caseificio non si toccano (partita finanziaria)");
  atteso(!esito("misto · olio per friggitrice") && !esito("piccolo · olio per friggitrice"),
    "senza profilo (misto, o troppo poche righe) non si sposta niente");
  e = esito("caseificio · senza regola");
  atteso(e && e.tipo === "dedotta" && e.sottocategoria === "Paste filate",
    "una riga senza regola dal caseificio prende Paste filate, dichiarata dedotta (" + JSON.stringify(e) + ")");
  atteso(!esito("caseificio · senza regola, zero euro"), "una riga a zero euro non si deduce (va fra le righe tecniche)");
  atteso(!esito("grossista · senza regola"), "dal grossista con tante sottocategorie una riga senza regola resta non classificata");
  e = esito("cartaria · senza regola");
  atteso(e && e.categoria === "Materiali" && e.sottocategoria === "Monouso e packaging",
    "PIATTI PIANI CARTA dalla cartaria: dedotto monouso");
  e = esito("panificio senza P.IVA · senza regola");
  atteso(e && e.sottocategoria === "Pane e focacce", "il panificio senza P.IVA deduce Pane e focacce");
  atteso(esiti.every(x => x.motivo && x.motivo.length > 20), "ogni esito porta il suo motivo leggibile");
  atteso(esiti.length === 5, "5 esiti in tutto, nessuno in piu' (" + esiti.length + ")");

  /* senza blocco `fornitori` nel config la coerenza non gira */
  const senza = JSON.parse(JSON.stringify(CFG)); delete senza.fornitori;
  atteso(!MER.coerenzaFornitori(R, MER.costruisci(senza), senza).esiti.length, "senza `fornitori` in config: nessun esito");
  /* config incoerente: rifiutato a lettura */
  const rotto = JSON.parse(JSON.stringify(CFG));
  rotto.fornitori.soglia_famiglia = 0.5; rotto.fornitori.famiglie.X = ["FOOD", "MACRO FANTASMA"];
  const ev = MER.valida(rotto).join(" | ");
  atteso(/soglia_famiglia/.test(ev) && /MACRO FANTASMA/.test(ev) && /due famiglie/.test(ev),
    "config `fornitori` incoerente rifiutato: soglia 0,5, macro inesistente, macro in due famiglie (" + ev.slice(0, 160) + ")");
  /* le richieste del cliente del 30/09 portano tutte il blocco */
  const senzaBlocco = CFG.regole.filter(r => /D-078/.test(r.priorita_perche || "") && r.blocca_fornitore !== true);
  atteso(!senzaBlocco.length, "ogni regola D-078 ha blocca_fornitore (" + senzaBlocco.map(r => r.sottocategoria).join(", ") + ")");
  if (!k2) ok("coerenza col fornitore: " + esiti.length + " esiti attesi su " + R.length + " righe di 9 fornitori, controcanti compresi");
}

/* ---------------------- 2e. DESCRIZIONI ESATTE indicate dal cliente (04/10, D-085) */
console.log("\n[2e] descrizioni esatte (config `esatte`)");
{
  let k3 = 0;
  const atteso = (c, msg) => { if (c) return; fallito(msg); k3++; };
  const e = C.classifica("PLOSE", { totale: 5 }), e2 = C.classifica("  plose ", { totale: 5 });
  atteso(e.ok && e.esatta && e.sottocategoria === "Acque minerali" && e.regola === null,
    "«PLOSE» nudo e' l'acqua, per descrizione esatta (" + JSON.stringify(e) + ")");
  atteso(e2.esatta, "la chiave e' normalizzata: «  plose » e' la stessa descrizione");
  atteso(!C.classifica("CEDRATA BIO PLOSE cl. 27,5", { totale: 5 }).esatta, "una descrizione piu' lunga non e' l'esatta");
  atteso(!MER.classifica("PLOSE", C.idx, { totale: 5, filtro: () => true }).esatta,
    "nella rilettura per famiglia (coerenza col fornitore) le esatte non entrano");
  const rotto = JSON.parse(JSON.stringify(CFG));
  rotto.esatte.voci.PROVA = { categoria: "Bevande", sottocategoria: "Bevande inventate", classe: "merce" };
  const ev = MER.valida(rotto).join(" | ");
  atteso(/Bevande inventate/.test(ev) && /perche/.test(ev), "un'esatta in una sottocategoria che non esiste, o senza perche', e' rifiutata (" + ev.slice(0, 120) + ")");
  if (!k3) ok(Object.keys(CFG.esatte.voci).length + " descrizioni esatte: vincono, sono normalizzate, non entrano nella coerenza, si validano");
}

/* --------------------------------------- 2f. QUINTO LIVELLO: banco delle ZONE (D-089) */
/* `[desc, gruppo, zona]`, con la zona di fallback dove la descrizione non basta. Il gruppo si
 * controlla prima della zona per la stessa ragione di [2b]: una zona giusta dentro un gruppo
 * sbagliato e' un caso fallito, non un verde. I decoy: Mauritius non e' Mauritania, due paesi
 * nella stessa riga non sono una zona, un calamaro non ha zone finche' nessuno gliele da'. */
if (G) {
  const ZF = CFG.gruppi.zona_fallback;
  const CASI_Z = [
    ["POLPO SENEGAL T6(0.8/1.2)EL DIABL S **OCTOPUS VULGARIS", "Polpo", "Senegal"],
    ["POLPO CONGELATO IQF T6 MAURITANIA (OCC) - 12KG", "Polpo", "Mauritania"],
    ["POLPO T6 MAROCCO", "Polpo", "Marocco"],
    ["POLPO DEL MAROCCO T7 KG 10", "Polpo", "Marocco"],
    ["OCTOPUS VULGARIS MOROCCO T5", "Polpo", "Marocco"],
    ["POLPO FR.CT/6", "Polpo", ZF],
    ["POLPO NOSTRANO", "Polpo", ZF],
    ["POLPO MAURITIUS T5", "Polpo", ZF],
    ["POLPO MAROCCO/MAURITANIA T6", "Polpo", ZF],
    ["CALAMARO PUL INDIA U/10 IQF GR800SG **UROTEUTHIS DUVACELI", "Calamaro", null],
    /* D-090 (05/10): le descrizioni vere del Pi rimaste senza zona al primo giro */
    ["POLPO T7(500/800) SENEG EL DIABLO S **OCTOPUS VULGARIS", "Polpo", "Senegal"],
    ["POLPO T6 MA IQF 500/800 (octopus vulgaris)  Fao 34", "Polpo", "Marocco"],
    ["POLPO T6 MA ELPATRON 800/1200 IQF KG12 CONG", "Polpo", "Marocco"],
    ["POLPO BKN MIX MA VASC KG7,5 C", "Polpo", "Marocco"],
    ["POLPO TUNISIA T6 IQF", "Polpo", "Tunisia"],
    ["POLPO RICCIO GAMBIA T6 KG. 8", "Polpo", "Gambia"],
    ["POLPO INDOPACIFICO 40/60 (octopus vulgaris)", "Polpo", "Indopacifico"],
    ["PEPITE DI POLPO CONGELATE OCTOPUS VULGARIS OCC PESC FAO 37.2.2 M", "Polpo", "Mediterraneo"],
    /* la marca non decide (Walter, 05/10): El Diablo senza paese resta da assegnare a mano */
    ["POLPO EL DIABLO (0,8/1,2KG)VASCH SG **OCTOPUS VULGARIS", "Polpo", ZF],
    /* FAO 34 copre Senegal, Mauritania e Marocco insieme: non e' una zona */
    ["POLPO FAO34 800/1200 IQF 1X10KG OCTOPUS VULGARIS (OCC)", "Polpo", ZF],
    /* D-143 (15/10): gamberi per colore e per zona, sigle comprese. «arg.»/«ar.» = Argentina, ARA = Mediterraneo;
       il colore in qualunque punto e forma (ROSSI, RED); l'argentino senza colore e' un Gambero dell'Argentina. */
    ["GAMBERO ARGENTINO DEVENATO SGUSCIATO 10/20 6X800GR", "Gambero", "Argentina"],
    ["GAMB. ARG. L2 2KG", "Gambero", "Argentina"],
    ["GAMBERI AR. 20/30", "Gambero", "Argentina"],
    ["GAMBERO ROSSO ARA 1A", "Gambero rosso", "Mediterraneo"],
    ["GAMBERI ROSSI MAZARA", "Gambero rosso", "Mediterraneo"],
    ["GAMBERONI RED ARGENTINA", "Gambero rosso", "Argentina"],
    ["GAMBERO ARGENTINO ROSSO", "Gambero rosso", "Argentina"],
    ["GAMB.ROSSO MEDITERRANEO", "Gambero rosso", "Mediterraneo"],
    ["GAMBERO ROSA MED", "Gambero rosa", "Mediterraneo"],
    ["GAMBERI VIOLA SICILIA", "Gambero viola", "Mediterraneo"],
    ["GAMBERONE INDIA 16/20", "Gambero", "India"],
    /* senza zona, o con due, il gambero va in «Altro» del suo gruppo, non in «non riconosciuta» (Walter, 15/10) */
    ["GAMBERO ROSSO SURGELATO", "Gambero rosso", "Altro"],
    ["GAMBERO ROSSO ARG MEDITERRANEO", "Gambero rosso", "Altro"],
    ["GAMBERONI 16/20 IQF", "Gambero", "Altro"],
    ["GAMBERI ROSA SGUSCIATI", "Gambero rosa", "Altro"],
    /* dal diff reale (15/10): l'Atlantico argentino, MEDIT., SICIL, LOCALE, ARS, ARISTAEMORPHA scritto male */
    ["GAMBERO ATLANTICO N. 1 (ARG.)", "Gambero", "Argentina"],
    ["GAMBERO ATLANTICO (ARG. L1)", "Gambero", "Argentina"],
    ["GAMBERO ROSS 2 MEDIT.31/40PZ 1KG V **ARISTAEMORPHA FOLIAC", "Gambero rosso", "Mediterraneo"],
    ["GAMB ROSSO VERITAS 2 25/35 SICIL K1 **ARISTAEMORPHA FOLIAC", "Gambero rosso", "Mediterraneo"],
    ["GAMBERO ROSSO LOCALE III CONGEATO (ARS)", "Gambero rosso", "Mediterraneo"],
    ["TARTARE DI GAMBERO ROSA MEDIT 80GR. GELO", "Gambero rosa", "Mediterraneo"],
    ["GAMBERO ATL. ARG. L1 CONG.(pleoticus muelleri) Fao 41", "Gambero", "Argentina"],
    /* la mazzancolla non e' un gambero e non ha zone */
    ["MAZZANCOLLA TROP. SGUSC. 26/30 ALL.ECUADOR", "Mazzancolla", null],
  ];
  console.log("\n[2f] banco delle ZONE (" + CASI_Z.length + " casi)");
  let zKo = 0;
  for (const [desc, grp, zona] of CASI_Z) {
    const e0 = C.classifica(desc, { totale: 10 });
    const eg = e0.ok ? G.classifica(desc, e0.sottocategoria) : null;
    if (!eg || eg.gruppo !== grp) {
      fallito('"' + desc.slice(0, 40) + '" → gruppo ' + (eg ? eg.gruppo : "nessuno") + ", atteso " + grp
        + " (la zona non è verificabile)"); zKo++; continue;
    }
    if (eg.zona !== zona) {
      fallito('"' + desc.slice(0, 40) + '" → zona ' + eg.zona + ", attesa " + zona); zKo++; continue;
    }
    if ((zona === ZF) === eg.zona_ok) {
      fallito('"' + desc.slice(0, 40) + '" zona_ok=' + eg.zona_ok + " con zona " + eg.zona); zKo++;
    }
  }
  if (!zKo) ok(CASI_Z.length + " casi corretti su zona, dentro il gruppo atteso");

  /* Il config delle zone si rifiuta a lettura, come quello dei gruppi. */
  const rotto = JSON.parse(JSON.stringify(CFG));
  const Rp = rotto.gruppi.regole.find(R => R.zone);
  Rp.zone.push({ zona: ZF, any: ["NOSTRANO"] }, { zona: "Senegal", any: [] });
  delete Rp.zone_perche;
  const ez = MER.validaGruppi(rotto).join(" | ");
  if (/come `zona_fallback`/.test(ez) && /nome ripetuto/.test(ez) && /nessun token/.test(ez) && /zone_perche/.test(ez))
    ok("zone incoerenti rifiutate a lettura (fallback come zona, nome ripetuto, zona senza token, senza perche')");
  else fallito("validaGruppi non rifiuta zone incoerenti: " + (ez || "nessun errore"));
  const senzaFb = JSON.parse(JSON.stringify(CFG));
  delete senzaFb.gruppi.zona_fallback;
  if (/zona_fallback/.test(MER.validaGruppi(senzaFb).join(" | "))) ok("zone senza `gruppi.zona_fallback` rifiutate");
  else fallito("zone accettate senza `gruppi.zona_fallback`");
  /* D-143: `gruppi` (gambero E rosso) si valida come nelle regole L0 */
  const gRotto = JSON.parse(JSON.stringify(CFG));
  const Rg = gRotto.gruppi.regole.find(R => R.gruppi && R.zone);
  const Rg2 = gRotto.gruppi.regole.find(R => R.gruppi && R.zone && R !== Rg);
  Rg.gruppi = [[]]; Rg2.gruppi = [["  "]];
  Rg.zona_altro = ZF; Rg2.zona_altro = "Argentina";
  const eg2 = MER.validaGruppi(gRotto).join(" | ");
  if (/`gruppi` deve essere/.test(eg2) && /token vuoto/.test(eg2)) ok("`gruppi` vuoto o con token vuoti rifiutato a lettura");
  else fallito("validaGruppi non rifiuta `gruppi` malformati: " + (eg2 || "nessun errore"));
  if (/`zona_altro` si chiama come `zona_fallback`/.test(eg2) && /`zona_altro` si chiama come una delle sue zone/.test(eg2))
    ok("`zona_altro` uguale al fallback o a una zona rifiutata a lettura");
  else fallito("validaGruppi non rifiuta `zona_altro` incoerente: " + (eg2 || "nessun errore"));
}

/* --------------------------- 3. corpus reale: copertura in euro e in righe */
console.log("\n[3] corpus reale");
const fReale = path.join(ROOT, "data", "reale", "fatture.json");
if (!fs.existsSync(fReale)) {
  console.log("  ⚠ data/reale/fatture.json assente: salto la misura sul reale");
  console.log("    (lo stadio resta valido, ma la copertura NON e' verificata)");
} else {
  const ING = JSON.parse(fs.readFileSync(fReale, "utf8"));
  const righe = [];
  for (const f of ING.fatture || []) for (const r of f.righe || []) righe.push(r);
  const cop = MER.copertura(righe, CFG);

  console.log("  righe " + cop.righe_totali + " · euro " + cop.euro_totali.toLocaleString("it-IT"));
  for (const c of cop.per_classe) {
    const q = cop.euro_totali ? (100 * c.euro / cop.euro_totali).toFixed(1) : "n/d";
    console.log("    " + String(c.classe).padEnd(20) + String(c.righe).padStart(5) + " righe  "
      + c.euro.toLocaleString("it-IT").padStart(12) + " €  " + q + "%");
  }
  const cE = cop.copertura_euro_pct, cR = cop.copertura_righe_pct;
  if (cE == null || cE < SOGLIA_EURO) fallito("copertura euro " + cE + "% < soglia " + SOGLIA_EURO + "%");
  else ok("copertura euro " + cE + "% ≥ " + SOGLIA_EURO + "%");
  if (cR == null || cR < SOGLIA_RIGHE) fallito("copertura righe " + cR + "% < soglia " + SOGLIA_RIGHE + "%");
  else ok("copertura righe " + cR + "% ≥ " + SOGLIA_RIGHE + "%");

  if (cop.coda.length) {
    console.log("\n  prime 15 non classificate (per euro) — sono la lista di lavoro del config:");
    for (const g of cop.coda.slice(0, 15))
      console.log("    " + g.euro.toFixed(2).padStart(10) + " € x" + String(g.n).padStart(3) + "  "
        + String(g.descrizione).slice(0, 68));
  }

  /* [3b] D-078: le correzioni del cliente sulle descrizioni VERE. Il banco [2] usa i nomi
   * come li ha scritti lui ("Orara", "Scrigni durata"): qui le righe reali si cercano con un
   * selettore PIU' LARGO della regola (ogni gruppo = almeno un token) e devono finire dove ha
   * chiesto. Nessuna riga trovata, o una riga trovata e non spostata, e' un FAIL che mostra
   * la descrizione vera: e' cosi' che si scopre un nome scritto diversamente in fattura,
   * prima di pubblicare, invece di una correzione che non si applica e nessuno se ne accorge. */
  console.log("\n[3b] correzioni chieste dal cliente (D-078), sulle descrizioni reali");
  const FIL = ["FILETT*", "FIL"];
  const SPOST = [
    ["tonno Scudo", [["TONNO"], ["SCUDO"]], "Drogheria", "Conserve e scatolame"],
    ["tonno Riviera", [["TONNO"], ["RIVIERA"]], "Drogheria", "Conserve e scatolame"],
    ["filetto d'ombrina atlantico", [["OMBRIN*"], ["ATLANTIC*"], FIL], "Pesce", "Pesce surgelato"],
    ["filetto d'ombrina boccadoro", [["OMBRIN*"], ["BOCCAD*", "ARGYROSOMUS"], FIL], "Pesce", "Pesce surgelato"],
    ["filetto d'orata IQF", [["ORATA", "ORARA"], ["IQF"], FIL], "Pesce", "Pesce surgelato"],
    ["alga wakame", [["WAKAME"]], "Ortofrutta", "Ortofrutta lavorata e IV gamma"],
    ["cornetti salati", [["CORNETTI SALATI", "CORNETTO SALATO"]], "Pane e prodotti da forno", "Pane e focacce"],
    ["FA COR REB", [["COR REB"]], "Pane e prodotti da forno", "Colazione e pasticceria da forno"],
    ["tartelletta tonda", [["TART", "TARTEL*"], ["TONDA", "TONDE"]], "Gelateria e dessert", "Semilavorati e decorazioni"],
    ["fesa di tacchino", [["FESA"], ["TACCHIN*"]], "Carne", "Preparati di carne"],
    ["Gran Milanese", [["GRAN MILANESE", "GRAND MILANESE"]], "Carne", "Avicolo"],
    ["scrigni", [["SCRIGN*"]], "Farine e pasta", "Pasta surgelata"],
    ["chioccioline", [["CHIOCCIOLINE"]], "Drogheria", "Snack e frutta secca"],
    ["aceto di vino", [["ACETO"], ["VINO"]], "Drogheria", "Condimenti e salse"],
    ["yogurt greco", [["YOGURT", "YOGHURT"], ["GRECO"]], "Latticini", "Latte, panna e burro"],
    ["Crodino", [["CRODINO"]], "Bevande", "Bibite e soft drink"],
    ["bicchieri grappa e amaro", [["BICCHIER*"], ["GRAPPA", "AMARO", "AMARI"]], "Bevande", "Bibite e soft drink"],
    ["porta caffe", [["PORTA CAFFE", "PORTACAFFE*"]], "Materiali", "Monouso e packaging"],
    ["kit Campari soda", [["KIT"], ["CAMPARI"]], "Materiali", "Monouso e packaging"],
    ["soia drink", [["SOIA", "SOY*"], ["DRINK", "BEVANDA"]], "Bevande", "Succhi, te e latti vegetali"],
    ["pop chips", [["CHIPS", "POPCHIPS"], ["POP", "POI", "CIUFFO", "TRASPARENT*", "POPCHIPS"]], "Drogheria", "Snack e frutta secca"],
    ["mop", [["MOP"]], "Materiali", "Materiale di consumo"],
    ["Hendrick's", [["HENDRICK*"]], "Bevande", "Liquori e distillati"],
    /* D-079 (03/10) */
    ["pecora salata (D-079)", [["PECORA"], ["SALATA", "SALATE"]], "Latticini", "Formaggi freschi e spalmabili"],
  ];
  /* Una voce per descrizione e per "totale a zero": le regole solo_se_zero la trattano diversa. */
  const viste = new Map();
  for (const r of righe) {
    const k = String(r.descrizione || "") + "\u0000" + (Number(r.totale) ? 1 : 0);
    if (!viste.has(k)) viste.set(k, r);
  }
  for (const [nome, sel, cat, sub] of SPOST) {
    const hit = [...viste.values()].filter(r => {
      const n = MER.norm(r.descrizione), p = n ? n.split(" ") : [];
      return sel.every(g => g.some(t => MER.agganciaToken(n, p, t)));
    });
    if (!hit.length) {
      fallito(nome + ": nessuna riga reale col selettore " + JSON.stringify(sel) + " — in fattura il nome e' scritto diverso");
      continue;
    }
    const male = hit.map(r => [r, C.classifica(r.descrizione, { totale: r.totale })])
      .filter(([, e]) => e.categoria !== cat || e.sottocategoria !== sub);
    if (!male.length) {
      ok(nome + ": " + hit.length + (hit.length === 1 ? " descrizione" : " descrizioni") + " → " + cat + " › " + sub
        + "  (es. " + String(hit[0].descrizione).slice(0, 48) + ")");
      continue;
    }
    fallito(nome + ": " + male.length + " di " + hit.length + " NON vanno in " + cat + " › " + sub);
    for (const [r, e] of male.slice(0, 8))
      console.log("      " + String(r.descrizione).slice(0, 62) + "  → " + (e.categoria || "non classificato")
        + (e.sottocategoria ? " › " + e.sottocategoria : ""));
  }

  /* [3c] D-079: cio' che NON deve piu' stare in un posto, sulle descrizioni vere. Il cliente
   * ha visto ricotta e pecora salata fra i cespiti; il detersivo per la lavastoviglie ci
   * finiva per la parola LAVASTOVIGLIE. Qui non si chiede DOVE vadano (quello lo dice il
   * banco), ma che nessuna riga vera resti dove il cliente l'ha trovata sbagliata. */
  console.log("\n[3c] dove il cliente ha trovato righe fuori posto (D-079), sulle descrizioni reali");
  const VIETATI = [
    ["ricotta e pecora fra le Attrezzature", [["RICOTTA*", "PECORA"]], [], "Attrezzature"],
    ["detersivi fra le Attrezzature", [["DETERSIV*", "DETERGENT*", "BRILLANTANT*"]],
      ["DOSATOR*", "POMPA", "POMPE", "MATR"], "Attrezzature"],
  ];
  for (const [nome, sel, salvo, cat] of VIETATI) {
    const fuori = [...viste.values()].filter(r => {
      const n = MER.norm(r.descrizione), p = n ? n.split(" ") : [];
      return sel.every(g => g.some(t => MER.agganciaToken(n, p, t))) && !salvo.some(t => MER.agganciaToken(n, p, t));
    }).map(r => [r, C.classifica(r.descrizione, { totale: r.totale })]).filter(([, e]) => e.categoria === cat);
    if (!fuori.length) { ok(nome + ": nessuna"); continue; }
    fallito(nome + ": " + fuori.length + " descrizioni vere ancora in " + cat);
    for (const [r, e] of fuori.slice(0, 8))
      console.log("      " + String(r.descrizione).slice(0, 62) + "  → " + e.categoria + " › " + e.sottocategoria);
  }

  /* [3d] D-079: cosa farebbe la coerenza col fornitore su queste fatture. SOLO RESOCONTO, non
   * blocca: e' la lista da far guardare al cliente prima di pubblicare (gli stessi numeri li
   * stampa riclassifica.js, che e' chi li applica davvero, lessico AI compreso). */
  console.log("\n[3d] coerenza col fornitore sul corpus reale (resoconto, non blocca)");
  const base = [];
  for (const f of ING.fatture || []) for (const r of f.righe || []) {
    const e = C.classifica(r.descrizione, { totale: r.totale, fornitore: f.fornitore });
    base.push({ descrizione: r.descrizione, totale: r.totale, fornitore: f.fornitore, piva: f.piva,
      categoria: e.ok ? e.categoria : null, sottocategoria: e.ok ? e.sottocategoria : null,
      classe: e.ok ? e.classe : null, regola: e.regola || null, fonte: e.ok ? "regola" : null });
  }
  const co = MER.coerenzaFornitori(base, C.idx, CFG);
  const fam = {};
  for (const p of co.profili.values()) if (p.famiglia) fam[p.famiglia] = (fam[p.famiglia] || 0) + 1;
  console.log("  fornitori con un profilo: " + (Object.entries(fam).map(([k, v]) => v + " " + k).join(" · ") || "nessuno")
    + " (su " + co.profili.size + ")");
  for (const tipo of ["famiglia", "dedotta"]) {
    const es = co.esiti.filter(x => x.tipo === tipo);
    const eur = es.reduce((t, x) => t + (Number(base[x.i].totale) || 0), 0);
    console.log("  " + (tipo === "famiglia" ? "spostate di famiglia" : "dedotte dal fornitore") + ": " + es.length
      + " righe, " + eur.toFixed(2) + " €");
    const g = new Map();
    for (const x of es) {
      const r = base[x.i], k = r.descrizione + "\u0000" + x.categoria + "\u0000" + x.sottocategoria;
      const a = g.get(k) || { r, x, n: 0, eur: 0 }; a.n++; a.eur += Number(r.totale) || 0; g.set(k, a);
    }
    for (const a of [...g.values()].sort((p, q) => Math.abs(q.eur) - Math.abs(p.eur)).slice(0, 15))
      console.log("    " + a.eur.toFixed(2).padStart(10) + " € x" + String(a.n).padStart(3) + "  "
        + String(a.r.descrizione).slice(0, 44).padEnd(44) + " "
        + (a.x.da ? a.x.da.categoria + " → " : "→ ") + a.x.categoria + " › " + a.x.sottocategoria
        + "  (" + String(a.r.fornitore || "").slice(0, 24) + ")");
  }

  /* [3e] D-089: le ZONE sulle descrizioni vere. Blocca su una cosa sola: una riga del gruppo che
   * nomina un paese (selettore piu' largo delle regole: SENEG*, MAURIT*, MAROC*, MOROC*) e non
   * ne prende la zona. Il resto e' il resoconto da leggere prima di pubblicare: quanto pesa
   * ogni zona e quali descrizioni restano senza, cioe' i token che mancano. Le descrizioni di
   * polpo finite fuori dal gruppo Polpo si elencano: «quanti polpi» deve contarle tutte. */
  console.log("\n[3e] zone sulle descrizioni reali (D-089)");
  const ZF = CFG.gruppi.zona_fallback;
  /* [selettore largo, eccezioni]: MAURITIUS e' un'altra origine, non una Mauritania abbreviata */
  const LARGO = { Senegal: [["SENEG*"], []], Mauritania: [["MAURIT*"], ["MAURITIUS"]],
    Marocco: [["MAROC*", "MOROC*"], []], Tunisia: [["TUNIS*"], []], Gambia: [["GAMBI*"], []],
    Indopacifico: [["INDOPAC*"], []], Mediterraneo: [["MEDITERR*"], []] };
  const perZ = new Map(), senza = new Map(), fuori = new Map();
  let zFail = 0;
  for (const r of viste.values()) {
    const n = MER.norm(r.descrizione), p = n ? n.split(" ") : [];
    const e = C.classifica(r.descrizione, { totale: r.totale });
    const eg = e.ok && G ? G.classifica(r.descrizione, e.sottocategoria) : null;
    const polpo = ["POLP*", "POLIPO", "POLIPI", "POLIPETT*", "OCTOPUS"].some(t => MER.agganciaToken(n, p, t))
      && !["POLPETT*", "POLPA", "POLPACHEF", "POLIPROP*"].some(t => MER.agganciaToken(n, p, t));
    if (polpo && (!eg || eg.gruppo !== "Polpo")) fuori.set(r.descrizione, e.ok
      ? e.categoria + " › " + e.sottocategoria + (eg && eg.gruppo ? " › " + eg.gruppo : "") : "non classificato");
    if (!eg || eg.zona == null) continue;
    const a = perZ.get(eg.zona) || { n: 0 }; a.n++; perZ.set(eg.zona, a);
    if (eg.zona === ZF) senza.set(r.descrizione, eg.zona_motivo);
    for (const [z, [sel, salvo]] of Object.entries(LARGO))
      if (sel.some(t => MER.agganciaToken(n, p, t)) && !salvo.some(t => MER.agganciaToken(n, p, t))
        && eg.zona !== z && !/piu' zone/.test(eg.zona_motivo || "")) {
        fallito('"' + String(r.descrizione).slice(0, 60) + '" nomina ' + z + " ma va in " + eg.zona); zFail++;
      }
  }
  if (!perZ.size) fallito("nessuna riga reale con una zona: il quinto livello non aggancia niente");
  else console.log("  descrizioni distinte per zona: " + [...perZ].map(([z, a]) => z + " " + a.n).join(" · "));
  if (!zFail && perZ.size) ok("ogni descrizione che nomina un paese ne prende la zona");
  if (senza.size) {
    console.log("  in «" + ZF + "» (" + senza.size + " descrizioni, prime 25):");
    for (const [d, m] of [...senza].slice(0, 25)) console.log("    " + String(d).slice(0, 64) + "  · " + m);
  }
  if (fuori.size) {
    console.log("  descrizioni di polpo FUORI dal gruppo Polpo (" + fuori.size + ", non contano nei polpi):");
    for (const [d, dove] of [...fuori].slice(0, 25)) console.log("    " + String(d).slice(0, 56).padEnd(56) + " → " + dove);
  } else ok("tutte le descrizioni di polpo stanno nel gruppo Polpo");
}

console.log("");
if (ko) { console.error("✗ MERCEOLOGIA KO — " + ko + " asserzioni fallite"); process.exit(1); }
console.log("MERCEOLOGIA OK — " + CFG.regole.length + " regole, " + CASI.length + " casi");
