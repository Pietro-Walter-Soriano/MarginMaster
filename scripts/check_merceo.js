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

  ["TOVAGLIOLO 25X25 NERO PZ.100", "Non food", "Monouso e packaging", "nonfood"],
  ["CANDEGGINA PROF. PIU' LT.4", "Non food", "Detergenza e igiene", "nonfood"],
  ["TOVAGLIA ROTONDA DIAM. 300", "Non food", "Tessile e lavanderia", "nonfood"],
  ["CANDELA GALLEGGIANTE CM4.5 PZ20 PANNA", "Non food", "Allestimento e fioristeria", "nonfood"],
  ["VITI TIRAFONDI TE 8X60 + RONDELLE", "Non food", "Ferramenta e manutenzione", "nonfood"],
  ["NC3MXX-BAG CONNETTORE XLR3 MASCHIO - NERO", "Non food", "Audio, luci e ricambi tecnici", "nonfood"],

  // i 4 difetti misurati sul reale: qui devono NON essere merce
  ["SPESA PER LA VENDITA DI ENERGIA ELETTRICA - ENERGIA FASCIA F1", "Utenze", "Energia elettrica", "utenza"],
  ["FORNITURA GAS - IMPORTO ALIQUOTA ORDINARIA 22%", "Utenze", "Gas", "utenza"],
  ["QUOTA VARIABILE DEPURAZIONE", "Utenze", "Acqua e fognatura", "utenza"],
  ["TIM SENZA LIMITI XDSL 200MEGA 01/07/26 - 31/07/26", "Utenze", "Telefonia e connettivita", "utenza"],
  ["MEDIA BUYING // MEDIA BUYING ATTIVITÀ DI WEB MARKETING PER T", "Servizi", "Marketing e pubblicita", "servizio"],
  ["ELABORAZIONE CEDOLINI LUGLIO 2026", "Servizi", "Consulenze e paghe", "servizio"],
  ["CANONE DI NOLEGGIO HE541JB ALFA ROMEO JUNIOR 1.2 145CV", "Servizi", "Noleggi", "servizio"],
  ["BALLO SM FESTE PRIVATE E CIRCOLI", "Servizi", "Diritti e quote associative", "servizio"],
  ["FRIGOVETRINA KLIMAITALIA EKG 390 VG BLACK MATR. 02032026103", "Cespiti", "Attrezzature", "cespite"],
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
    "Cespiti", "Arredo e attrezzature di spiaggia", "cespite"],
  ["BANCO REFRIGERATO A 3 ANTE L.150X75X75H CIAM\nCOMPLETO DI GRIGLIE DI FONDO",
    "Cespiti", "Attrezzature", "cespite"],

  /* ═════ JOLLY TROPPO CORTI: la famiglia "ORATA dentro DECORATA" (23/09) ═════
   * Difetti PREESISTENTI trovati mentre misuravo `priorita`, non causati da lei: `POLIP*`
   * agganciava 71 righe di POLIPROPILENE (1.193 € di contenitori gastronorm classificati
   * come polpo) e `MAZZ*` prendeva mazzi di fiori, mazzette e mazzuoli. Un jolly di 4-5
   * lettere non e' un token, e' un prefisso: aggancia in silenzio e nessuno lo vede,
   * perche' una riga in categoria plausibile non somiglia a un errore. */
  ["SAM\\ POLIPROP. BACINELLA GASTRONORM 1/1 CM.53X32,5X20", "Non food", "Monouso e packaging", "nonfood"],
  ["SAM\\ ANELLO DISTANZIATORE POLIPROPILENE ART. 47605-23", "Non food", "Monouso e packaging", "nonfood"],
  /* Non e' packaging (e' una cima nautica) ma nemmeno un polpo, che e' dove finiva prima:
     `POLIPROP*` resta un po' largo su questa riga da 1 € in tutto lo storico. Lo dichiaro
     invece di inseguirlo: restringerlo ulteriormente costerebbe un token per una riga,
     e la classe `nonfood` e' comunque quella giusta. */
  ["TRECCIA POLIPROPILEN", "Non food", "Monouso e packaging", "nonfood"],
  ["MAZZO ORTENSIA X5 CM43", "Non food", "Allestimento e fioristeria", "nonfood"],
  ["MAZZO LUMINOSO C/720 LUCI CM290 (IM6)", "Non food", "Allestimento e fioristeria", "nonfood"],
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
  ["N. 15 TELI DI COPERTURA PER VS STRUTTURE", "Non food", "Materiali edili e metalli", "nonfood"],
  ["VILEDA mocio ricarica", "Non food", "Detergenza e igiene", "nonfood"],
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
  ["PORTA CAFFE' IN CARTONCINO", "Non food", "Monouso e packaging", "nonfood"],
  ["PORTACAFFÈ DA PZ15", "Non food", "Monouso e packaging", "nonfood"],
  ["KIT CAMPARI SODA", "Non food", "Monouso e packaging", "nonfood"],
  ["SOIA DRINK", "Bevande", "Succhi, te e latti vegetali", "merce"],
  ["POP CHIPS TRASPARENTI CIUFFO GR 50", "Drogheria", "Snack e frutta secca", "merce"],
  ["MOP ATTACCO VITE", "Non food", "Detergenza e igiene", "nonfood"],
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
  ["BICCHIERI PLASTICA 200CC 50PZ", "Non food", "Monouso e packaging", "nonfood"],
  ["CAFFE IN GRANI 1KG", "Bevande", "Caffe", "merce"],
  ["CAMPARI BITTER 1LT", "Bevande", "Liquori e distillati", "merce"],
  ["VITE AUTOFILETTANTE 4X40", "Non food", "Ferramenta e manutenzione", "nonfood"],
  ["SERATA CABARET 12/08", "Servizi", "Eventi e spettacolo", "servizio"],
  ["GOCCE DI CIOCCOLATO CHOCOLATE CHIPS", null, null, null],
  ["GELATO ALLO YOGURT 2,5KG", "Gelateria e dessert", "Gelato confezionato", "merce"],
];

console.log("\n[2] banco merceologico (" + CASI.length + " casi, decoy inclusi)");
let casiKo = 0;
for (const [desc, cat, sub, cls] of CASI) {
  const e = C.classifica(desc, { totale: 10 });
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
  ["CALAMARO PUL INDIA U/10 IQF GR800SG **UROTEUTHIS DUVACELI", "Molluschi cefalopodi", "Calamaro e totano"],
  ["SEPPIA PULITA CONGELATA 100/200 IQF (CTC) - 5 KG", "Molluschi cefalopodi", "Seppia"],
  ["GAMBERO ARGENTINO DEVENATO SGUSCIATO 10/20 6X800GR", "Crostacei", "Gambero"],
  ["MAZZANCOLLA TROP. SGUSC. 26/30 ALL.ECUADOR", "Crostacei", "Mazzancolla"],
  ["SCAMPI 10/15  PORCUPINE", "Crostacei", "Scampi"],
  ["COZZE NERE // COZZE NERE", "Molluschi bivalvi", "Cozze e mitili"],
  ["VONGOLE VERACI", "Molluschi bivalvi", "Vongole e lupini"],
  ["OSTRICHE CONCAVE", "Molluschi bivalvi", "Ostriche"],
  /* decoy del quarto livello: dentro Crostacei nessuna regola deve prendere una
     mazzancolla per un gambero solo perche' entrambe contengono "GAMB"?  qui il
     rischio e' l'ordine delle regole, ed e' esattamente cio' che il banco fissa. */
  ["CANOCCHIE NOSTRANE", "Crostacei", "Canocchie e cicale"],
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
  ["TAGLIOLINE AL NERO DI SEPPIA KG. 1.5", "Pasta fresca", "Pasta lunga fresca"],
  ["CALAMARATA GR450 F OROGIALLO", "Pasta fresca", "Paccheri e mezzemaniche"],
  ["PATATA DIPPERS C/BUCCIA", "Fritti e panificati surgelati", "Patate fritte e crocche"],
  ["PATATE STEAKHOUSE10MM 2,5KG", "Fritti e panificati surgelati", "Patate fritte e crocche"],
  ["DATTERINO GIALLO IN SUCCO 800G", "Conserve e scatolame", "Pelati e conserve di pomodoro"],
  /* D-078 (30/09) */
  ["TONNO BUSTA 1KG SCUDO", "Conserve e scatolame", "Tonno e pesce in scatola"],
  ["FILETTO D'OMBRINA ATLANTICO 1000/2000 CINA", "Pesce surgelato", "Ombrina"],
  ["FILETTO ORATA C/P 160/200 KG5 IQF.", "Pesce surgelato", "Orata"],
  ["ALGA WAKAME 10PZ X 1KG", "Ortofrutta lavorata e IV gamma", "Alghe"],
  ["FA COR REB CEREALI VUOTO", "Colazione e pasticceria da forno", "Cornetti e croissant"],
  ["TART. TONDA", "Semilavorati e decorazioni", "Tartellette e basi"],
  ["GRAN MILANESE", "Avicolo", "Pollo"],
  ["SCRIGNI DI BURRATA", "Pasta surgelata", "Pasta ripiena"],
  ["CHIOCCIOLINE", "Snack e frutta secca", "Patatine e chips"],
  ["POP CHIPS TRASPARENTI CIUFFO GR 50", "Snack e frutta secca", "Patatine e chips"],
  ["SOIA DRINK", "Succhi, te e latti vegetali", "Latti vegetali"],
  ["KIT CAMPARI SODA", "Monouso e packaging", "Piatti e bicchieri"],
  ["PORTA CAFFE' IN CARTONCINO", "Monouso e packaging", "Contenitori da asporto"],
  ["HENDRICK'S GIN GRAN CABARET CL 70", "Liquori e distillati", "Gin"],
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
    for (const [desc, cat, sub] of CASI) {
      if (cat === null) continue;
      const a = C.classifica(desc, { totale: 10 }), b = Cmix.classifica(desc, { totale: 10 });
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
    ["porta caffe", [["PORTA CAFFE", "PORTACAFFE*"]], "Non food", "Monouso e packaging"],
    ["kit Campari soda", [["KIT"], ["CAMPARI"]], "Non food", "Monouso e packaging"],
    ["soia drink", [["SOIA", "SOY*"], ["DRINK", "BEVANDA"]], "Bevande", "Succhi, te e latti vegetali"],
    ["pop chips", [["CHIPS", "POPCHIPS"], ["POP", "POI", "CIUFFO", "TRASPARENT*", "POPCHIPS"]], "Drogheria", "Snack e frutta secca"],
    ["mop", [["MOP"]], "Non food", "Detergenza e igiene"],
    ["Hendrick's", [["HENDRICK*"]], "Bevande", "Liquori e distillati"],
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
}

console.log("");
if (ko) { console.error("✗ MERCEOLOGIA KO — " + ko + " asserzioni fallite"); process.exit(1); }
console.log("MERCEOLOGIA OK — " + CFG.regole.length + " regole, " + CASI.length + " casi");
