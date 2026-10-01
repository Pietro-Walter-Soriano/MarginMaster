# Canali AdE per lo scarico massivo degli XML di fattura

Ricerca del 2026-08-25. Fonti: agenziaentrate.gov.it, assistenzafe.agenziaentrate.gov.it (sito
ufficiale di assistenza del portale Fatture e Corrispettivi), fatturapa.gov.it.

Contesto già accertato a monte (non riverificato qui): il provv. AdE Prot. 200918/2026 del
6/7/2026 (art. 23 D.Lgs. 1/2024) istituisce la Piattaforma API management del cassetto fiscale,
ma il primo servizio è lo scarico massivo delle Certificazioni Uniche 2024-2025 e non è ancora
attivo. **Nessuna API fatture esiste oggi.**

---

## ⚠️ IL DATO CRITICO: LA FINESTRA DI 2 ANNI

**Gli XML integrali sono scaricabili solo fino al 31 dicembre del SECONDO anno successivo a
quello di ricezione da parte dello SdI. Dopo, restano solo i "dati fattura" — che NON contengono
le righe di dettaglio.**

Provv. 105669/2024 dell'8 marzo 2024, punto 4.1 (sostituisce la settima alinea del punto 8.1 del
provv. 433608/2022):

> "un servizio, offerto dall'Agenzia delle entrate nell'ambito del quale la stessa opera in
> qualità di titolare del trattamento dei dati personali, di consultazione e acquisizione
> puntuale dei file delle fatture elettroniche emesse e ricevute attraverso il SdI, all'interno
> di un'area riservata del sito web dell'Agenzia delle entrate. **I file delle fatture
> elettroniche correttamente trasmessi al SdI sono disponibili nella citata area riservata sino
> al 31 dicembre del secondo anno successivo a quello di ricezione da parte del SdI.** I "dati
> fattura" di cui al punto 1.2 sono disponibili fino al 31 dicembre dell'ottavo anno successivo
> a quello di presentazione della dichiarazione di riferimento;"

Guida FE dicembre 2025, stessa formulazione:

> "I file delle fatture elettroniche correttamente trasmessi al SdI rimarranno disponibili in
> consultazione nell'area riservata … sino al 31 dicembre del secondo anno successivo a quello
> di ricezione da parte del SdI. Dopo tale data, saranno consultabili solo i c.d. 'dati fattura'
> sino al 31 dicembre dell'ottavo anno successivo a quello di presentazione della dichiarazione
> di riferimento."

**Perché è letale per lo storico prezzi.** I "dati fattura" sono definiti al punto 1.2 del
provv. 433608/2022 (testo coordinato) **per esclusione proprio dei dati che ci servono**:

> "Ai fini del presente provvedimento per "dati fattura" si intendono i dati fiscalmente
> rilevanti di cui all'articolo 21 del d.P.R. n. 633 del 1972, **ad esclusione dei dati relativi
> a natura, qualità e quantità dei beni e dei servizi oggetto dell'operazione di cui al comma 2,
> lettera g)**, e alle altre disposizioni tributarie nonché i dati necessari a garantire il
> processo di fatturazione elettronica attraverso il SdI, riportati nell'allegato B, compreso il
> codice hash…"

Cioè: dopo la finestra dei 2 anni si ottengono imponibile, IVA, controparte, data, numero — **ma
non le righe articolo, non le quantità, non i prezzi unitari.** Per un modulo di controllo di
gestione che ragiona sui prezzi di acquisto, il dato scompare.

Esistono i "dati fattura integrati" (allegato C) che *includono* "natura, qualità e quantità dei
beni e dei servizi", ma il punto 12.2 li riserva al trattamento interno: "I "dati fattura
integrati" di cui al punto 1.2 sono trattati unicamente dal personale…" — non sono un servizio
di consultazione per il contribuente.

### Conseguenza operativa (2026)

Oggi (agosto 2026) sono scaricabili come XML integrale le fatture ricevute dallo SdI dal
**1° gennaio 2024** in avanti (2024 → scade 31/12/2026; 2025 → 31/12/2027; 2026 → 31/12/2028).
Tutto ciò che è **2023 e precedente è già perso** come XML sui canali AdE.

**Quindi: 1) la raccolta va avviata SUBITO e resa ricorrente, perché ogni 31 dicembre si perde
un'annata; 2) lo storico pre-2024 si può ricostruire solo da altre fonti** — conservazione
sostitutiva del cliente (AdE o provider privato), archivio del gestionale/software di fatturazione
attuale, backup PEC, mastrini/prima nota contabile (che però hanno lo stesso limite: totali, non
righe).

---

## 1. Servizio "Consultazione e acquisizione delle fatture elettroniche o dei loro duplicati informatici"

### 1a. Serve l'ADESIONE? → NO, ABOLITA dal 20 marzo 2024

Prova diretta e non ambigua. Provv. 105669/2024 dell'8 marzo 2024, punto 5:

> "**5. Adesione al servizio di consultazione e acquisizione delle fatture elettroniche o dei
> loro duplicati informatici da parte degli operatori IVA**
> 5.1. **Il punto 9 è soppresso.**"

Il punto 9 del provv. 433608/2022 era intitolato "Adesione al servizio di consultazione e
acquisizione…". È stato cancellato. Le Motivazioni dello stesso provvedimento lo spiegano:

> "L'adesione espressa era necessaria in base a quanto previsto dall'articolo 1, comma 3, del
> citato decreto legislativo n. 127 del 2015 … L'articolo 4-quinquies, comma 4, del decreto-legge
> 18 ottobre 2023, n. 145 … ha modificato la citata disposizione, eliminando la necessità di una
> espressa richiesta di consultazione … Venuto meno questo vincolo … con il presente
> provvedimento si dispone la possibilità per **tutti i contribuenti** … di avvalersi del servizio
> di consultazione e acquisizione delle fatture elettroniche e dei loro duplicati informatici più
> agevolmente, **senza la necessità di sottoscrivere un accordo di servizio**."

Decorrenza: punto 8.1 → "Le disposizioni di cui al presente provvedimento decorrono dal
**20 marzo 2024**."

Conferma per esclusione: nel testo coordinato del provv. 433608/2022 la parola "adesione"
sopravvive **solo** ai punti 7.2/7.3, che riguardano il servizio di **conservazione** (quello sì
richiede ancora adesione all'accordo di servizio).

**Cosa succedeva prima / cosa succede se non si aderisce.** Nel regime pre-2024 il non aderente
vedeva solo i "dati fattura" e non i file XML. Il regime "cancellazione dopo N giorni" (i famosi
"file cancellati entro 60 giorni dalla presa visione se non aderivi") apparteneva alla fase
2019-2021 e alle proroghe del termine di adesione — cfr. provv. Prot. 298662/2021, che riaprì il
termine al 31/12/2021 (prima 30/09/2021) garantendo agli aderenti il recupero di tutti i file dal
1° gennaio 2019. **Oggi la questione non esiste più: nessuna adesione, nessuna cancellazione
anticipata; l'unico limite è la scadenza dei 2 anni.**

⚠️ Nota: l'abolizione dell'adesione riguarda l'accesso del **titolare** in area riservata. Perché
un **intermediario** possa operare serve comunque la **delega** (punto 2 di questo documento).

### 1b. Restituisce il duplicato informatico integrale? → SÌ

Provv. 433608/2022 (testo coordinato), punto 3.4 lett. a)-b): il SdI

> "mette a disposizione, nelle rispettive aree riservate … del cedente/prestatore e del
> cessionario/committente, **un duplicato informatico della fattura elettronica**, come definito
> all'articolo 1, comma 1, lettera i) quinquies, del d.lgs. 7 marzo 2005, n. 82 [CAD]"

Il duplicato informatico ex CAD è il file identico bit-a-bit all'originale: **XML completo, righe
`DettaglioLinee` incluse**, non una rappresentazione ridotta.

Confermato dalla pagina di assistenza sullo scarico massivo:

> "A conclusione della procedura elaborativa, l'utente avrà quindi a disposizione, per ciascuna
> fattura in output: **il file XML della fattura e il file xml dei relativi Metadati**."

### 1c. Esiste il download MASSIVO via web, per intervallo di date? → SÌ, e questa è la scoperta più utile

Il portale Fatture e Corrispettivi ha, dentro la sezione **Consultazione**, una funzione
**"Consultazioni e download massivi"** con sezioni *Richieste* e *Risposte*. **Non richiede di
essere provider accreditato: è una funzione web, si usa da browser con SPID/CIE/CNS/Entratel.**

Fonte (sito ufficiale di assistenza AdE per il portale F&C):
`https://assistenzafe.agenziaentrate.gov.it/FatturazioneUIKIT/KanaFattElettr.asp?St=247,E=0000000000551487112,K=6695,Sxi=7,Case=Obj(4029),ts=FatturazioneUIKIT`
(pagina "Consultazioni e download massivi - Richieste - Fatture Elettroniche"; indice della
sezione Consultazione: `…,St=244,E=0000000000551566875,K=3795,Sxi=8,t=homeSezione,VARSET_FolderSezione=2273,…`)

Funzionamento:

> "La funzione di richiesta di consultazione massiva di fatture elettroniche consente all'utente
> di richiedere le fatture di un soggetto (l'utenza di lavoro) caricando a sistema un file XML già
> predisposto in autonomia ovvero da generare con un procedimento di "creazione di richiesta
> guidata", impostando criteri di ricerca d'interesse nell'apposita pagina web."

Criteri selezionabili: Ruolo (Cliente/Fornitore), tipologia fatture **Emesse / Ricevute / Messe a
disposizione**, tipo fattura (Tutte / B2B-B2C / PA), stato, e la data. Per le ricevute
l'intervallo può essere per data di ricezione o di emissione. Nota AdE: "per data ricezione si
intende la data di consegna della fattura ovvero di presa visione".

**LIMITI ESATTI (citazione letterale):**

> "Data; il periodo temporale relativo **non può essere superiore a 90 giorni** (inserendo una
> data di partenza, in automatico il sistema calcola i 90 giorni)"

> "L'output verrà messo a disposizione nella sezione Risposte; esso, a seconda della numerosità e
> corposità delle fatture individuate, sarà composto da uno o più file compressi, ciascuno dei
> quali potrà contenere un numero di fatture tale da **non superare la dimensione di 50 mb**.
> Affinchè la richiesta vada a buon fine, si deve verificare la seguente condizione a fronte dei
> parametri di selezione immessi: **numero massimo di fatture individuate pari a 20.000**.
> **Si possono fare al max 3 richieste al giorno per tipologia di fornitura (Fatture)**."

> "Richiesta correttamente acquisita con identificativo XXXX **L'elaborazione sarà completata al
> massimo entro 5 giorni**"

> "**I file di elaborazione rimangono a disposizione per 30 giorni** dalla data di messa a
> disposizione."
> (pagina "Risposte - File selezionato", `…,Case=Obj(4038),…`)

Riepilogo limiti: **finestra ≤ 90 giorni per richiesta · max 20.000 fatture per richiesta · ZIP
da max 50 MB ciascuno · max 3 richieste/giorno · elaborazione asincrona fino a 5 giorni · risposta
scaricabile per 30 giorni.**

Conto pratico: 90 giorni × 3 richieste/giorno ⇒ **si copre un anno intero di fatture passive in
un solo giorno di lavoro** (4 trimestri = 4 richieste, quindi 2 giorni se si resta nel limite di
3/giorno; oppure 1 giorno + 1 richiesta il giorno dopo).

**Chi è abilitato** (importante, definisce il tipo di delega necessario):

> "La funzionalità di VERIFICA ANAGRAFICA è fruibile da tutti gli utenti che hanno titolo ad
> accedere al Portale Fatture e Corrispettivi; **lo scarico massivo delle FATTURE ELETTRONICHE
> viene abilitato a chi detiene il profilo "Consultazione e acquisizione delle FE" ("delega
> full")**, lo scarico massivo delle RICEVUTE sarà possibile per gli utenti che detengono il
> profilo "Consultazione e acquisizione delle FE" ("delega full") o per quelli contestualmente
> delegati sui profili "Fatturazione…"
> (`…,St=247,E=0000000000551487112,K=6695,Sxi=7,t=chiSei.tem,Problem=Obj(4079),VARSET_idProblem=4079,…`)

⚠️ **EFFETTO COLLATERALE DA NON IGNORARE — PRESA VISIONE MASSIVA.** Scaricare le passive come
cessionario **cambia lo stato fiscale delle fatture**:

> "la fornitura di una fattura in cui l'utente sia Cliente **modifica l'eventuale stato di mancata
> consegna e ne determina la "presa visione"**"

> "A seguito della richiesta di download di uno specifico file contenuto nella "risposta"
> (prodotta a fronte di una richiesta di consultazione massiva di fatture di competenza
> dell'utente con ruolo di cessionario) **viene innescato il processo di "PRESA VISIONE
> MASSIVA"**. Il sistema … registra la data della richiesta di download del file."

La data di presa visione rileva per la detraibilità IVA delle fatture in "mancata consegna".
**Prima di lanciare download massivi sul cassetto di Meduza serve l'ok del suo commercialista.**
Non è un rischio teorico: si tocca una data fiscalmente rilevante.

---

## 2. Delega a intermediario

Riferimento vigente: **Provvedimento del Direttore AdE del 2 ottobre 2024** — "Delega unica ai
servizi online dell'Agenzia delle entrate e dell'Agenzia delle entrate-Riscossione".
`https://www.agenziaentrate.gov.it/portale/provvedimento-del-2-ottobre-2024`
Sostituisce integralmente il provv. 291241 del 5/11/2018 ("Modalità di conferimento/revoca delle
deleghe per l'utilizzo dei servizi di Fatturazione elettronica") e il provv. 92558 del 29/7/2013
sul cassetto fiscale delegato.

### Servizi delegabili (elenco esatto)

`https://www.agenziaentrate.gov.it/portale/servizi-delegabili`

> "a) la consultazione del Cassetto fiscale delegato;
> b) uno o più servizi relativi alla Fatturazione elettronica/corrispettivi telematici, ovvero:
> 1. **consultazione e acquisizione delle fatture elettroniche o dei loro duplicati informatici**,
> 2. consultazione dei dati rilevanti ai fini IVA,
> 3. registrazione dell'indirizzo telematico,
> 4. fatturazione elettronica e conservazione delle fatture elettroniche,
> 5. accreditamento e censimento dispositivi;
> c) l'acquisizione dei dati ISA e dei dati per la determinazione della proposta di concordato
> preventivo biennale;
> d) i servizi on line dell'area riservata dell'Agenzia delle entrate-Riscossione."

**Il servizio che ci serve è b)1 — quello che l'assistenza AdE chiama "delega full".**

> "**I servizi 4 e 5 del punto b) sono delegabili anche a favore di soggetti diversi dagli
> intermediari.** In questo caso (delega a soggetti diversi dagli intermediari), la delega va
> comunicata esclusivamente utilizzando le funzionalità disponibili in area riservata."

⚠️ **Vincolo strutturale per noi:** b)1 (consultazione e acquisizione FE) **NON** è nell'elenco
dei delegabili a non-intermediari. Solo b)4 e b)5 lo sono. Quindi una software house che non sia
intermediario ex art. 3 c.3 DPR 322/98 **non può ricevere la delega allo scarico massivo delle
fatture**. Chi deve operare è il cliente stesso in area riservata, oppure il suo commercialista.
Confermato dal provv. coordinato 433608/2022, punto 5.3, che riserva la consultazione/acquisizione
al titolare e "agli intermediari individuati dall'articolo 3, comma 3, del d.P.R. n. 322 del 1998,
appositamente delegati".

### Numero massimo e durata

Provv. 2/10/2024, punto 5.1 e 5.4:

> "5.1 **La delega è conferita ad un massimo di due intermediari.** In tale ipotesi, è trasmessa
> all'Agenzia delle entrate una comunicazione per ciascun intermediario delegato…"

> "5.4 **La delega scade il 31 dicembre del quarto anno successivo a quello di conferimento**,
> ferma restando la possibilità di revoca anticipata o di rinuncia."

Confermato dalla scheda web:
`https://www.agenziaentrate.gov.it/portale/delega-unica-ai-servizi-on-line-dell-agenzia-delle-entrate-e-dell-agenzia-delle-entrate-riscossione/contenuto-conferimento-e-durata-della-delega`

> "La delega può essere conferita ad un massimo di due intermediari e scade il 31 dicembre del
> quarto anno successivo a quello di conferimento."

Quindi: **max 2 intermediari per contribuente** (non "max N deleghe per intermediario" — quel
limite non esiste in questo provvedimento; il vecchio tetto di 1.000 deleghe per modulo cartaceo
del regime 2018 **non è verificato** come vigente); **durata ~4-5 anni** (31/12 del quarto anno
successivo).

Altri elementi utili:
- Contenuto minimo (punto 4 / scheda): CF e dati anagrafici di delegante e intermediario, servizi
  delegati, data di conferimento o revoca. Fac-simile ufficiale nell'Allegato 1 al provvedimento.
- Punto 6.2: il contribuente può comunicare la delega **da sé, in area riservata**, con
  funzionalità web dedicata (le deleghe così comunicate sono "immediatamente attive", punto 6.5).
  Questa è la via più rapida: non serve passare da moduli cartacei.
- Punto 7: rinnovo richiedibile dal 90° giorno prima della scadenza.
- Punto 8.2: variare un dato della delega la revoca e ne attiva una nuova.
- Punto 9.2: l'intermediario conserva le deleghe fino al decimo anno successivo a revoca/scadenza.
- **Transitorio, punto 13.1:** "Le deleghe attivate anteriormente … sono efficaci fino al giorno
  della loro scadenza originaria e comunque **non oltre il 30 giugno 2026**." Cioè tutte le deleghe
  del vecchio regime sono **già scadute** a oggi (agosto 2026): se Meduza aveva dato deleghe FE al
  commercialista sotto il provv. 2018, **vanno rifatte con il nuovo schema.** Da verificare con il
  cliente.

---

## 3. Conservazione gratuita AdE: si può riesportare massivamente? → SÌ, ma con un prezzo pesante

Il servizio di conservazione gratuita richiede **ancora** l'adesione (a differenza della
consultazione): provv. 433608/2022 coordinato, punti 7.1-7.4, con adesione all'accordo di servizio
(7.2) e possibilità di avvalersi di intermediari anche non ex art. 3 DPR 322/98 (7.3); AdE opera
come **responsabile** del trattamento.

Retroattività all'adesione (Guida FE dic. 2025):

> "Con la sottoscrizione dell'accordo è possibile portare in conservazione fatture elettroniche
> già transitate per SdI in data antecedente alla data di adesione. Se si intende utilizzare
> questa funzionalità è necessario indicare la data a partire dalla quale le fatture elettroniche
> transitate da SdI, verranno portate automaticamente in conservazione. **La data antecedente per
> il recupero di fatture già transitate per SdI non può essere inferiore al primo gennaio del
> secondo anno precedente a quello dell'adesione all'accordo di servizio.** Se non viene indicata
> una data retroattiva, verranno portate in conservazione tutte le fatture inviate a SdI a partire
> dal giorno successivo alla data di adesione."

⚠️ Quindi la conservazione **non è una macchina del tempo**: la retroattività è limitata alla
stessa finestra di ~2 anni. Aderire oggi non recupera il 2023.

### L'export esiste (obbligo AgID), ma passa dalla REVOCA

Pagina di assistenza ufficiale "Richiesta di restituzione delle fatture conservate":
`https://assistenzafe.agenziaentrate.gov.it/FatturazioneUIKIT/KanaFattElettr.asp?St=276,E=0000000000551495171,K=9785,Sxi=7,Case=Obj(5319),ts=FatturazioneUIKIT`

> "Secondo quanto previsto dalla normativa AgID in materia di conservazione ed esibizione delle
> fatture, **ogni sistema di conservazione digitale deve prevedere una funzionalità di export dei
> documenti conservati** per consentire al proprietario degli oggetti conservati di tornare in
> possesso dei propri documenti, eventualmente eliminandone ogni traccia dal sistema di
> conservazione. In questa ipotesi, anche il servizio gratuito di conservazione della fattura
> elettronica disponibile sul sito Fatture e Corrispettivi offre la possibilità di **esportare gli
> oggetti conservati** attraverso una apposita funzionalità disponibile nella sezione Fatturazione
> elettronica e Conservazione."

Il flusso però parte da un passo che va letto con attenzione — il primo step è intitolato
"**Autenticazione al servizio di revoca**":

> "L'Utente effettua, con riferimento all'Utenza di lavoro, **la richiesta di revoca del servizio
> di conservazione. L'accordo di servizio risulta Revocato.** … Viene resa disponibile all'utente
> l'area dedicata all'invio della richiesta di restituzione delle fatture conservate."

> "**Successivamente alla sottomissione della richiesta di restituzione e fino al completamento
> della stessa non si può nuovamente aderire all'accordo di conservazione e non possono essere
> inviate in conservazione nuove fatture.**"

Poi verifiche asincrone (numero di fatture conservate, quante prese in carico ma non ancora
conservate, dimensione dei pacchetti), stato "Da verificare" → "Verificata" → notifica via mail, e
infine:

> "sarà possibile avvisare l'Utente della possibilità di **scaricare i pacchetti contenenti le
> fatture direttamente dal sito Fatture e Corrispettivi** o piuttosto, **nel caso di volumi molto
> elevati di fatture da restituire, dell'opportunità di procedere allo scarico con modalità
> extra-sistema**."

**Giudizio secco:** l'export massivo dalla conservazione AdE esiste ed è l'unico canale che va
oltre la finestra dei 2 anni, ma è una procedura **one-shot, manuale, asincrona e distruttiva**
(revoca l'accordo, blocca nuove conservazioni fino a completamento). È una via di **recupero
storico una volta sola**, non un canale di alimentazione periodica del gestionale. E funziona solo
se Meduza **ha già aderito** alla conservazione AdE in passato — da verificare con il cliente:
è la prima domanda da fargli, perché è l'unica possibile fonte di XML ante-2024 dentro AdE.

Nota: esiste in parallelo la funzione "Richiedere servizio di Esibizione", che **non richiede
revoca** e resta disponibile anche ad accordo revocato ("per esprimere la conferma alla richiesta
dell'esibizione di fattura/e conservate nel sistema di conservazione dell'Agenzia delle Entrate
anche se l'accordo di servizio è stato revocato"). **Non verificato** se l'esibizione consenta
selezioni massive per intervallo di date o solo puntuali/a lotti limitati: il manuale del servizio
di conservazione (citato nella Guida FE come documento da visionare in fase di adesione, ma
disponibile solo dentro l'area autenticata) non è stato reperibile pubblicamente.

---

## 4. Servizi massivi SDICOOP (SMTS)

**Chiusa in una riga come richiesto: non esiste una variante accessibile a un contribuente o
intermediario non-provider.** La pagina AdE
(`https://www.agenziaentrate.gov.it/portale/web/guest/servizi-massivi-sdicoop`) li descrive come
"un nuovo servizio applicativo disponibile ai **provider Web-Service, già accreditati** al servizio
SdI-Cooperazione Applicativa (SdICoop)".

Precisazione utile però, dalle Specifiche Tecniche Servizi Massivi v1.5: il **canale** deve essere
di un provider accreditato, ma la **richiesta** è firmata (CAdES-BES) "dal soggetto richiedente
identificabile nello stesso titolare della partita IVA ovvero in un suo intermediario delegato", e
il titolare/intermediario delegato deve aver **censito** quel canale tramite il servizio
"Censimento canale per forniture massive" del portale F&C. Descrizione ufficiale del censimento:

> "Questo servizio consente agli utenti di comunicare il canale Web Service, già accreditato al
> Sistema di Interscambio (SdICoop), che intendono utilizzare per le richieste/trasmissioni
> massive di dati: scarico massivo di fatture elettroniche, corrispettivi telematici… Il servizio
> può essere utilizzato puntualmente per un singolo soggetto IVA, oppure può essere utilizzato
> massivamente da parte dei soggetti intermediari ex art. 3, comma 3, del D.P.R. n. 322/98,
> specificatamente delegati sul servizio, per comunicare in un'unica operazione il canale WS per
> una pluralità di soggetti IVA."

Traduzione: **si può usare SMTS "in appoggio" al canale di un provider terzo già accreditato**,
senza accreditarsi noi. Ma serve un provider accreditato disposto a farci passare sul suo canale.
Limiti SMTS dalle specifiche: intervallo per richiesta ≤ 3 mesi; max 50 archivi per richiesta
massiva; finestre di disponibilità 30 poi 15 giorni; errori 00201 "Intervallo temporale indicato
troppo ampio", 00502 "numero di file maggiore della soglia massima consentita", errore tipo 01133
per delega mancante; tetto al numero di richieste per partita IVA.

---

## 5. Un software terzo non-provider può ricevere le passive di un cliente? → SÌ, tramite indirizzo telematico

Il meccanismo esiste, è documentato e **è esattamente il modo in cui ogni software house
commerciale intercetta le fatture dei propri clienti.**

**a) Il codice destinatario nasce dall'accreditamento del canale.** Provv. 433608/2022 coordinato,
punto 2.2: per i canali web service e SFTP serve accreditamento, dopo il quale il SdI "associa al
canale telematico attivato almeno un codice numerico di 7 cifre ("codice destinatario")".
Conferma su fatturapa.gov.it (`https://www.fatturapa.gov.it/it/SistemaAccreditamento/processo-per-nuovo-accreditamento/`):

> "Affinché le fatture inviate a SDI siano recapitate correttamente al canale di ricezione, per
> ogni canale WS/SFTP sono generati dei Codici Destinatario, da 6 caratteri se il destinatario è
> una PA … oppure di 7 caratteri se il destinatario è un soggetto privato."

**b) Il punto chiave: il canale NON deve essere intestato a chi emette/riceve.**
`https://www.fatturapa.gov.it/it/SistemaAccreditamento/cose-il-sistema-di-accreditamento/`:

> "Si fa presente che sia la casella PEC che il canale telematico accreditato (SFTP o Web-Service)
> **non devono necessariamente essere intestati all'operatore che deve emettere/ricevere documenti
> elettronici**: infatti il cedente/prestatore o il cessionario/committente per la fattura
> elettronica **possono avvalersi di uno o più intermediari**."

**c) La ricezione via intermediario è espressamente prevista.** Provv. coordinato, punto 5.1:

> "Il cessionario/committente **può ricevere dal SdI le fatture elettroniche attraverso un
> intermediario**, comunicando al cedente/prestatore "l'indirizzo telematico" (codice destinatario
> o PEC) dell'intermediario stesso, o indicando tale indirizzo nel servizio di registrazione di cui
> al punto 8.1 e al punto 8.1-bis. Gli intermediari … **possono essere anche soggetti diversi da
> quelli … individuati dall'articolo 3 del d.P.R. … n. 322**"

Questa ultima frase è decisiva: per **ricevere** le fatture non serve essere intermediario
abilitato ex art. 3 c.3 (a differenza dello scarico massivo del punto 1). Basta essere
"intermediario" in senso tecnico.

**d) La registrazione dell'indirizzo telematico rende il recapito deterministico.** Punto 8.1
(servizio di registrazione dell'indirizzo telematico, PEC o codice destinatario) e punto 8.1-bis
(esteso ai non-titolari di partita IVA diversi da persona fisica):

> "Nel caso in cui il cessionario/committente abbia utilizzato il servizio, il SdI recapiterà le
> fatture elettroniche e le note di variazione a lui riferite attraverso il canale e all'indirizzo
> telematico registrati, **indipendentemente dalle opzioni di compilazione del campo
> "CodiceDestinatario"**"

Cioè: registrato l'indirizzo, **le passive arrivano lì anche se il fornitore sbaglia o mette
`0000000`**. È il singolo elemento che rende questa strada affidabile al 100%.

E "registrazione dell'indirizzo telematico" è tra i servizi delegabili (punto b)3 dell'elenco) —
ma solo a intermediari ex art. 3 c.3; in alternativa **il cliente la fa da sé in area riservata**,
che è la via normale.

**Conclusione punto 5:** un software terzo non accreditato riceve le passive **appoggiandosi al
codice destinatario (o alla PEC) di un canale accreditato di terzi** — un provider partner, un
hub/aggregatore, o una PEC dedicata gestita dal software. Il cliente registra quell'indirizzo
telematico nel servizio AdE. **Nessun accreditamento SdI necessario per noi.** ⚠️ Ma attenzione:
questo funziona **solo in avanti**, dal giorno dell'attivazione. Non recupera nulla del passato.

---

## COSA POSSIAMO FARE OGGI, LEGALMENTE

Ordinate per praticità (dalla più immediata alla più onerosa).

**1. Download massivo dal web di Fatture e Corrispettivi — FARLO SUBITO, è la mossa numero uno.**
Zero costi, zero integrazioni, zero accreditamenti, nessuna adesione da attivare. Il cliente
(o il suo commercialista con "delega full") entra con SPID, sezione Consultazione →
"Consultazioni e download massivi" → Richieste → Fatture Elettroniche, ruolo Cliente, tipologia
Ricevute, finestre di 90 giorni. In 4 richieste si copre un anno; con il tetto di 3 richieste/giorno
si porta a casa **2024+2025+2026 in circa 4 giorni di calendario**. Output: ZIP con XML integrale
+ metadati per ogni fattura. Vincoli da rispettare: ≤90 gg, ≤20.000 fatture, ZIP ≤50 MB, ≤3
richieste/giorno, attesa fino a 5 giorni, ritiro entro 30 giorni.
⚠️ Prima di lanciare: **ok scritto del commercialista sulla PRESA VISIONE MASSIVA**, che sposta la
data di presa visione delle fatture in mancata consegna.
⚠️ È un processo **manuale via browser**: non automatizzabile in modo pulito e supportato. Va
messo in calendario come task ricorrente (almeno trimestrale, e comunque **prima di ogni 31
dicembre**), non come integrazione software.

**2. Registrare l'indirizzo telematico per il flusso futuro.** Se vogliamo che il gestionale
riceva le passive di Meduza **in automatico da domani**, la strada documentata è: codice
destinatario (o PEC) di un canale accreditato — provider partner o hub — registrato dal cliente nel
servizio AdE di registrazione dell'indirizzo telematico. Da quel momento il recapito è garantito a
prescindere da cosa scrivono i fornitori nel campo `CodiceDestinatario`. Costo: contratto con un
provider. Non serve accreditarci. **Non recupera lo storico.** Va comunque fatto, perché è l'unico
modo di non dipendere per sempre dal download manuale.

**3. Verificare con il cliente se ha aderito alla conservazione gratuita AdE.** Prima domanda da
fare, prima di qualunque stima. Se sì, l'export ("Richiesta di restituzione delle fatture
conservate") è **l'unico canale AdE che può restituire XML più vecchi di 2 anni**. Ma è one-shot,
manuale, e **richiede la revoca dell'accordo di conservazione** con blocco delle nuove
conservazioni fino a fine procedura: da concordare con il commercialista, non da fare a cuor
leggero. Se invece Meduza usa un conservatore privato, l'export va chiesto a quello (fuori dal
perimetro di questa ricerca).

**4. Sistemare le deleghe.** Le deleghe FE del vecchio regime (provv. 291241/2018) sono scadute
**non oltre il 30 giugno 2026** (punto 13.1 del provv. 2/10/2024): a oggi sono tutte decadute. Se
serve che il commercialista operi lo scarico massivo, va conferita una **nuova delega unica** sul
servizio "consultazione e acquisizione delle fatture elettroniche o dei loro duplicati
informatici". Il cliente può comunicarla **da sé in area riservata** ed è immediatamente attiva
(punto 6.2/6.5). Max 2 intermediari, scadenza 31/12 del quarto anno successivo.
⚠️ **Noi (software house non intermediaria ex art. 3 c.3) non possiamo ricevere questa delega.**
Solo b)4 "fatturazione elettronica e conservazione" e b)5 "accreditamento e censimento dispositivi"
sono delegabili a non-intermediari.

**5. Appoggiarsi ai Servizi Massivi SDICOOP tramite un provider accreditato.** Tecnicamente
possibile senza accreditarci: il titolare o l'intermediario delegato censisce il canale WS di un
provider terzo ("Censimento canale per forniture massive") e le richieste massive viaggiano su
quel canale, firmate dal titolare/delegato. È l'unica via **automatizzabile** per lo scarico
massivo. Costo e dipendenza da un partner. Da valutare solo se il download manuale del punto 1
diventa insostenibile su più clienti.

**6. NON contare sulle API del cassetto fiscale.** Piattaforma creata (Prot. 200918/2026) ma primo
servizio = Certificazioni Uniche, non attivo, nessuna API fatture. Non è una strada nel breve.

### Impatto sul progetto Meduza — da dire a Walter

- Lo **storico prezzi di acquisto ante-2024 non è recuperabile dai canali AdE**. Va cercato nel
  gestionale/software di fatturazione attuale del cliente, nella sua conservazione sostitutiva, o
  nei backup PEC. Non promettere serie storiche lunghe finché non sappiamo cosa ha il cliente.
- L'alimentazione del modulo controllo di gestione dagli XML AdE è **fattibile ma semi-manuale**
  (punto 1) finché non si passa al codice destinatario (punto 2) o a SMTS via provider (punto 5).
- Ogni **31 dicembre** si perde un'annata di XML: la raccolta ha una deadline ricorrente, va scritta
  nel piano operativo.

---

## Marcato "NON VERIFICATO"

- Se la funzione "Esibizione" della conservazione AdE consenta selezioni massive per intervallo di
  date (o solo puntuali). Il Manuale del servizio di Conservazione non è pubblicamente reperibile:
  la Guida FE lo cita come documento da visionare in fase di adesione, ma è dentro l'area
  autenticata. Diverse URL ipotizzate → 404.
- Se esista un tetto al **numero di deleghe che un singolo intermediario può detenere** nel regime
  del provv. 2/10/2024. Il provvedimento fissa solo il limite di 2 intermediari *per contribuente*.
  Il vecchio tetto di 1.000 deleghe per invio cartaceo massivo del regime 2018 non è confermato
  come vigente.
- Il numero massimo esatto di richieste per partita IVA nei servizi SMTS (le specifiche menzionano
  un tetto e un codice di errore, valore numerico non estratto).
- Se il download massivo web abbia limiti ulteriori sull'**arco temporale complessivo**
  interrogabile a ritroso oltre la scadenza dei 2 anni (presumibilmente coincide, non provato).
- Se la scadenza del 30/6/2026 per le vecchie deleghe sia stata prorogata da un avviso successivo
  (punto 12.1 rinvia a un avviso di attivazione delle nuove funzionalità che non è stato reperito).

## URL di riferimento

- Guida "La fattura elettronica e i servizi gratuiti dell'Agenzia delle entrate", DICEMBRE 2025:
  `https://www.agenziaentrate.gov.it/portale/documents/d/guest/guida_fattura_elettronica_dicembre_2025`
- Provv. 433608 del 24/11/2022 + testo coordinato: `https://www.agenziaentrate.gov.it/portale/provv-24-nov-2022`
- Provv. 105669 dell'8/3/2024 (abolizione adesione, retention 2 anni): stessa pagina, allegato
- Provv. Delega unica 2/10/2024: `https://www.agenziaentrate.gov.it/portale/provvedimento-del-2-ottobre-2024`
- Servizi delegabili: `https://www.agenziaentrate.gov.it/portale/servizi-delegabili`
- Durata delega: `https://www.agenziaentrate.gov.it/portale/delega-unica-ai-servizi-on-line-dell-agenzia-delle-entrate-e-dell-agenzia-delle-entrate-riscossione/contenuto-conferimento-e-durata-della-delega`
- Servizi gratuiti FE: `https://www.agenziaentrate.gov.it/portale/web/guest/aree-tematiche/fatturazione-elettronica/fatturazione-elettronica-site-area/servizi-consultazione-e-conservaz-fatture-elettroniche`
- Servizi massivi SDICoop: `https://www.agenziaentrate.gov.it/portale/web/guest/servizi-massivi-sdicoop`
- Assistenza F&C, sezione Consultazione: `https://assistenzafe.agenziaentrate.gov.it/FatturazioneUIKIT/KanaFattElettr.asp?St=244,E=0000000000551566875,K=3795,Sxi=8,t=homeSezione,VARSET_FolderSezione=2273,ts=FatturazioneUIKIT`
- Assistenza F&C, download massivi / Fatture Elettroniche (limiti): `…,St=247,E=0000000000551487112,K=6695,Sxi=7,Case=Obj(4029),ts=FatturazioneUIKIT`
- Assistenza F&C, restituzione fatture conservate: `…,St=276,E=0000000000551495171,K=9785,Sxi=7,Case=Obj(5319),ts=FatturazioneUIKIT`
- Accreditamento SdI / codici destinatario: `https://www.fatturapa.gov.it/it/SistemaAccreditamento/processo-per-nuovo-accreditamento/` e `.../cose-il-sistema-di-accreditamento/`
- Portale Fatture e Corrispettivi: `https://ivaservizi.agenziaentrate.gov.it/portale/`
