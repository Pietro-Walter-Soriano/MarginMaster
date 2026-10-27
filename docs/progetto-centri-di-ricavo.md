# Centri di ricavo, lista della spesa, ordini e consegne — documento di progetto

Stato: **proposta, da approvare** (24/10/2026). Nessuna riga di codice scritta.
Quando Walter approva, diventa una voce `D-17x` in `DECISIONS.md` e si parte dalla Fase 1.

---

## 1. La richiesta, in breve

1. **Centri di ricavo** (pizzeria, braceria, drink, cucina…): ogni acquisto finisce nel suo centro.
2. Ogni **articolo** dice a quale centro appartiene; gli articoli **promiscui** (es. pomodoro pelato:
   pizzeria e cucina) si dividono **a quantità o percentuale** fra più centri. Si cambia a mano in
   ogni momento dalla scheda dell'articolo. Il sistema **impara** da solo dove va cosa.
3. **Budget per centro** e per voce (farina, pelato, …) nel periodo: di base è la spesa del
   **periodo precedente**, personalizzabile in euro o in percentuale. È un benchmark per centro.
4. **Lista della spesa / carrello** stile supermercato online: il sistema suggerisce cosa riordinare,
   ogni centro compila la sua lista, la lista diventa un messaggio **WhatsApp** al fornitore. Tutto
   si deve poter fare **anche dall'agente** (bot).
5. Gli ordini dei centri **dicono già la ripartizione**: se la pizzeria ordina 10 pelati e la cucina
   10, quei 20 pelati sono 10 + 10.
6. La ripartizione diventa definitiva **alla consegna**: arriva tutto, oppure manca qualcosa, oppure
   arriva meno (ordinate X, arrivate Y). È la consegna validata che imputa la quantità ai centri.

---

## 2. Cosa c'è già (verificato sul codice di `origin/main`, 24/10)

| Pezzo | Dove | Cosa ci serve |
|---|---|---|
| Classificazione macro › categoria › sottocategoria › gruppo, spostamento a mano | `config/merceologia.json`, `classe_manuale` (D-144, D-167) | base per le **regole di default** («carne → braceria») |
| Chiave articolo = descrizione + fornitore, applicata alla lettura | `applicaClassi` / `urChiave` in `src/app.js` | stessa chiave per la **ripartizione per articolo** |
| Rubrica fornitori con WhatsApp/e-mail, link `wa.me`, storico invii, «inviata» a mano | modulo Preventivi, `api/_rotte/preventivi.js` (D-108, D-109) | **riuso** per l'invio degli ordini |
| Periodi e «periodo precedente» (stesso arco) | `perGg()`, `M.nomePrec()` (D-172, D-174) | base del **budget di default** |
| Permessi per livello e per persona, audit su ogni scrittura | `api/_lib/permessi.js` (D-072, D-148) | nuovi permessi del modulo |
| Bot con le stesse API e gli stessi permessi del sito | D-147, D-166 | «tutto anche dall'agente» |

**Cosa NON c'è, e pesa:**

- 🔴 **Nessuna giacenza.** `build_reale.js` dichiara `giacenza: null`: si conoscono i carichi
  (fatture), non gli scarichi (servono POS + ricette). Quindi oggi **il «sottoscorta» non si può
  calcolare**. Vedi §6.
- 🔴 **Nessun ricavo per centro.** I ricavi per reparto stanno nel POS, che non abbiamo (domanda 1
  aperta da agosto). Senza, i «centri di ricavo» sono **centri di costo con budget**: spesa e
  scostamenti sì, margine per centro no.
- 🟠 **Nessun invio automatico.** Per scelta (D-108) il gestionale non spedisce niente: apre WhatsApp
  e la persona preme «invia». L'invio automatico dall'agente è una decisione nuova (§7).
- ⚠️ **Parola già usata.** `config/centri.json` e `src/centro.js` chiamano «centro» il **locale
  fisico** (Tuka / Meduza), oggi diventato tenant (D-165). Qui si parla di **reparti dentro un
  locale**: nel codice si chiameranno `reparto` (tabelle e funzioni), a schermo «Centri di ricavo»,
  per non mescolare i due concetti.

---

## 3. Il principio che regge tutto: da dove viene la ripartizione

Una riga di fattura (es. 20 pelati, 48 €) va divisa fra i centri. La ripartizione si decide
**in cascata**, dal segnale più forte al più debole, e la riga porta con sé **quale** segnale l'ha
decisa (come fa già `centro.js` per i locali):

1. **Consegna validata** — la persona che ha ricevuto la merce ha confermato «10 pizzeria, 10 cucina».
   È il dato più vero: l'ha visto chi c'era.
2. **Ordine** — la consegna non è ancora validata, ma l'ordine dice chi ha chiesto cosa.
3. **Ripartizione a mano dell'articolo** — scritta nella scheda articolo («pelato: 60% pizzeria,
   40% cucina»).
4. **Ripartizione appresa** — media delle ultime consegne validate di quell'articolo (§5.5).
5. **Regola di categoria** — «Carne → Braceria», «Farina → Pizzeria», «Bevande → Drink».
6. **Non ripartito** — nessun segnale: la riga **resta visibile come non ripartita**, si conta e si
   dichiara. Non si spalma a caso: un numero inventato sembra vero.

Ogni livello è facoltativo e si può correggere a mano in qualsiasi momento; la correzione a mano
del singolo acquisto (livello 1/3) vince sempre sulle stime (4/5).

---

## 4. Le cose che l'utente vede

### 4.1 Centri di ricavo (impostazioni)
- Elenco dei centri del locale: nome, emoji, ordine, attivo/archiviato (mai cancellato: lo storico
  resta). Di partenza: **Pizzeria, Braceria, Cucina, Drink** (da confermare, §9).
- **Regole di default** per macro/categoria/sottocategoria: «tutta la categoria Carne va alla
  Braceria», «Farina 00: 100% Pizzeria». Si impostano una volta e coprono la maggior parte degli
  articoli.

### 4.2 Scheda articolo → «Centri»
Nuovo riquadro nella scheda già esistente (pannello pieno, D-133):
- ripartizione attuale e **da dove viene** («dalla regola Carne», «appresa da 6 consegne», «a mano»);
- cursori o caselle **per percentuale o per quantità** (somma sempre 100%); «Torna all'automatica»;
- storico per centro: quanto ne ha preso ciascuno nel periodo.
- Spostamento multiplo come in D-167: più articoli → stessa ripartizione con un'azione sola.

### 4.3 Vista «Centri di ricavo»
Per ogni centro, nel periodo scelto in alto:
- **spesa** totale e per voce (stesso albero macro › categoria › …), quota sul totale;
- **budget** e **scostamento** (€ e %), verde/rosso;
- quota **non ripartita** del periodo, sempre visibile in testa (quanto della spesa non sa ancora
  dove va);
- confronto col periodo precedente (riuso del motore di D-171/D-174).

### 4.4 Budget per centro
- Una tabella per centro: voce (categoria o articolo) × budget del periodo.
- **Di default** il budget è la spesa dello **stesso arco del periodo precedente**, già ripartita.
- Si cambia in tre modi: **importo in €**, **variazione %** sul precedente (es. «farina +5%»),
  **quota %** del budget totale del centro (es. «farina = 30% della pizzeria»). Si scrive solo
  dove serve: il resto resta automatico e si vede che è automatico.
- Alert: «Pizzeria: farina al 92% del budget a metà mese».

### 4.5 Lista della spesa (carrello)
- Una lista **per centro** («Lista pizzeria», «Lista cucina»), sempre aperta e modificabile, come un
  carrello online: cerca articolo, + / −, quantità e unità, nota.
- In cima i **suggerimenti** («da riordinare», §6) con «Aggiungi».
- Gli articoli vengono dallo stesso indice di Articoli (`V._indiceArticoli`), quindi ognuno ha già il
  suo **fornitore abituale**; si può cambiare fornitore per riga.
- **«Prepara ordini»**: raccoglie le liste aperte di tutti i centri e le raggruppa **per fornitore**
  (pizzeria 10 pelati + cucina 10 pelati = **20 pelati** nel messaggio al fornitore). Anteprima del
  messaggio, poi «WhatsApp» / «E-mail» / «Copia testo» come in Preventivi.
- Il messaggio al fornitore riporta il **totale** per prodotto (al fornitore non interessa il centro);
  la divisione per centro resta nel gestionale. Opzione: righe separate per centro, se il fornitore
  prepara colli distinti.

### 4.6 Consegna
All'arrivo della merce, da telefono, chi riceve apre l'ordine e conferma riga per riga:
- **tutto arrivato** → un tocco, «Conferma consegna»;
- **arrivato meno / niente** → scrive la quantità arrivata; la divisione fra i centri si
  **propone in proporzione all'ordinato** (ordinati 10+10, arrivati 15 → 7,5 + 7,5) e si corregge a
  mano («la cucina ne ha bisogno subito: 5 pizzeria, 10 cucina»);
- **arrivato in più / non ordinato** → «+ Riga non ordinata», con il centro;
- facoltativi: numero del DDT, foto della bolla, nota.
- La parte non arrivata resta **in attesa** sull'ordine («mancano 5 pelati») oppure si chiude come
  «non consegnata».
- **Chi valida non vede i prezzi**: la consegna è un lavoro di magazzino, non contabile (vedi §8).

### 4.7 Abbinamento con la fattura
La fattura elettronica arriva giorni dopo la consegna. Il notturno/la lettura cercano, per ogni riga
di fattura, la consegna validata **stesso fornitore + stesso articolo (chiave) + data vicina**
(finestra da definire, es. 15 gg). Trovata: l'importo della riga si divide con le **proporzioni della
consegna** (anche se la fattura dice una quantità diversa). Non trovata: si scende la cascata del §3.
Una vista «Consegne senza fattura / fatture senza consegna» mostra i buchi.

---

## 5. Dati (multi-tenant: ogni tabella ha `tenant_id`)

Tutte sono **input umano**, non si rigenerano: vanno nell'elenco «non rigenerabile» di `STATE.md` e
nel backup.

| Tabella | Contenuto |
|---|---|
| `reparto` | id, nome, emoji, ordine, attivo |
| `reparto_regola` | livello (macro/categoria/sottocategoria/gruppo), valore, reparto, quota |
| `reparto_articolo` | descrizione + fornitore (chiave articolo), reparto, quota — la ripartizione **a mano** |
| `reparto_budget` | reparto, periodo, voce (livello + valore, o articolo), modo (`euro`/`var_pct`/`quota_pct`), valore |
| `lista_riga` | reparto, chiave articolo, fornitore scelto, quantità, unità, nota — il carrello aperto |
| `ordine` | fornitore (rubrica), stato (`bozza`/`inviato`/`parziale`/`consegnato`/`chiuso`), canale, aperto/inviato da e quando |
| `ordine_riga` | ordine, reparto, chiave articolo, quantità ordinata, unità |
| `consegna` | ordine, data, validata da e quando, DDT, nota |
| `consegna_riga` | consegna, ordine_riga (o nulla se non ordinata), reparto, quantità arrivata |
| `fornitore_contatto` | P.IVA del fornitore delle fatture ↔ voce di rubrica (WhatsApp/e-mail) |

Note:
- **Rubrica unica.** Oggi `preventivo_fornitore` è la rubrica degli «altri fornitori» e non ha la
  P.IVA. Per ordinare ai fornitori abituali serve legare la rubrica alla P.IVA delle fatture: o una
  colonna `piva` in `preventivo_fornitore`, o la tabella `fornitore_contatto`. Proposta: colonna
  `piva` facoltativa, una rubrica sola per Preventivi e Ordini.
- **Quote** sempre normalizzate a 100% lato server; arrotondamenti delle quantità al pezzo dove
  l'unità è a pezzi.
- **Dove si applica**: come `classe_manuale` (D-144), la ripartizione si calcola **alla lettura**
  (nel client per le viste, in una funzione condivisa `src/reparto.js` testabile con jsdom), così
  Articoli, Budget e grafici la vedono senza toccare il contratto del notturno. Il CE notturno per
  ora non la legge (come già per `classe_manuale`).

### 5.5 Come «impara»
- Ogni consegna validata è un esempio: «pelato, fornitore X → 50% pizzeria, 50% cucina».
- La **ripartizione appresa** di un articolo è la media, pesata per quantità, delle **ultime N
  consegne** (proposta: 8, o ultimi 90 giorni), più peso alle recenti.
- Si mostra **solo con abbastanza esempi** (proposta: ≥ 3 consegne); sotto, vale la regola di
  categoria.
- Non è intelligenza artificiale: è una media dichiarata, si vede su quante consegne si basa e si
  sovrascrive a mano. Un'evoluzione con un modello vero ha senso solo dopo mesi di consegne reali.

---

## 6. Il «sottoscorta» senza giacenza 🔴

Il cliente chiede «il sistema suggerisce quando vede sottoscorta». Oggi la giacenza non esiste
(carichi sì, scarichi no). Tre strade, in ordine di costo:

| Strada | Come | Pro | Contro |
|---|---|---|---|
| **A. Ritmo di riordino** (proposta per partire) | dallo storico acquisti di ogni articolo si calcola ogni quanti giorni si compra e quanto; se dall'ultimo acquisto è passato ~quel tempo → «di solito lo riordini ora» | zero lavoro per il personale, funziona da subito con le fatture | è una **stima**: va chiamata «da riordinare (stima)», non «sottoscorta» |
| **B. Conta + scorta minima** | per gli articoli critici si scrive una scorta minima; il personale conta periodicamente (anche dal bot: «pelati: 12»); giacenza = ultima conta + consegne dopo − consumo stimato | giacenza vera dove serve | richiede la conta, disciplina del personale |
| **C. Scarico da POS + ricette** | vendite × distinte (food cost D-118) | giacenza teorica completa | ⛔ bloccato dal POS (domanda 1) |

Proposta: **A subito, B per pochi articoli critici scelti dal cliente, C quando arriva il POS.**
La parola «sottoscorta» compare solo dove c'è una conta (B) o lo scarico (C).

---

## 7. Invio al fornitore e agente

- **Tutto dall'agente.** Ogni azione è un'API (`/api/reparti`, `/api/lista`, `/api/ordini`,
  `/api/consegne`), con gli stessi permessi e lo stesso audit del sito (D-147). Il bot fa:
  «aggiungi 20 farine alla lista pizzeria», «cosa c'è nella lista cucina?», «cosa devo riordinare?»,
  «prepara l'ordine per X», «sono arrivati 15 pelati invece di 20», «quanto ha speso la braceria
  questo mese rispetto al budget?». Gli strumenti del bot stanno nella skill fuori da git.
- **Invio WhatsApp: decisione per Walter** (cambia D-108, che dice «il gestionale non spedisce
  niente»):

| Opzione | Come | Costo/rischio |
|---|---|---|
| **1. Link `wa.me`** (come oggi in Preventivi) — proposta per la Fase 3 | il sito o il bot preparano il link col testo, la persona preme «invia» dal suo telefono | zero costi, nessuna credenziale sul server; non è «automatico» |
| **2. WhatsApp Business Cloud API (Meta)** | il numero del locale diventa account business verificato; l'agente invia davvero | verifica aziendale Meta, messaggi «template» approvati per scrivere per primi, costo a conversazione, numero dedicato; da valutare con il cliente |
| **3. WhatsApp non ufficiale** (sessione web collegata) | l'agente usa un WhatsApp «agganciato» | ⚠️ contro i termini di WhatsApp, rischio blocco del numero del locale: **sconsigliato** |

In ogni caso, **prima dell'invio una conferma umana** («Invio a X: 20 pelati, 20 farine. Confermi?»):
un ordine partito per errore costa merce vera.

---

## 8. Permessi (nuovi, in `api/_lib/permessi.js`)

| Permesso | Cosa | Dipende da |
|---|---|---|
| `reparti` | vedere spesa e budget per centro | `contabili` |
| ~~`reparti_modifica`~~ | **tolto il 27/10 (D-191)**: Walter vuole un permesso solo per tutta la sezione, chi accede può fare tutto | — |
| `lista` | compilare la lista del proprio centro | — (senza prezzi) |
| `ordini` | preparare e inviare gli ordini ai fornitori | `lista` |
| `consegne` | registrare e validare le consegne | — (senza prezzi) |

Più, se serve, **centri visibili per persona** (come le categorie visibili di D-167): il pizzaiolo
vede solo la lista Pizzeria.
⚠️ Lista e consegne servono anche a chi **non** ha i dati contabili: le loro API restituiscono
articoli e quantità **senza prezzi né spese**, non il payload di `/api/dati` (che è tutto-o-niente,
vedi commento in `permessi.js`).

---

## 9. Domande da chiudere prima di scrivere codice

1. **Quali centri?** Il testo dice «4 centri» e ne elenca 3 (pizzeria, braceria, drink); nell'esempio
   compare la **cucina**. Sono Pizzeria, Braceria, Cucina, Drink? Lido, eventi, bar del lido sono
   centri a parte o restano fuori (Tuka è un altro tenant)?
2. **Budget «in percentuale»**: percentuale **in più/meno sul periodo precedente**, o **quota del
   budget del centro**? (Il progetto le prevede entrambe; quale serve davvero?)
3. **Periodo del budget**: mese? settimana? stagione? Il «precedente» è il mese prima o lo stesso
   mese dell'anno prima (per un locale stagionale cambia tutto, cfr. D-174)?
4. **Consegna parziale**: la divisione proposta in proporzione all'ordinato va bene, o c'è un centro
   che ha la precedenza?
5. **Chi riceve la merce** e con che telefono? È la persona che valida (permesso `consegne`).
6. **Fornitori**: chi sono quelli a cui si ordina via WhatsApp, e chi ha i loro numeri? Ordinano anche
   per telefono/agente del fornitore (allora l'ordine si registra a mano)?
7. **Invio automatico**: link `wa.me` (subito, gratis) o WhatsApp Business API (costo e verifica)? 
8. **Sottoscorta**: va bene partire con la stima del ritmo di riordino? Quali articoli meritano la
   conta (strada B)?
9. **POS** (domanda aperta da agosto): senza, niente ricavi né margine per centro.

---

## 10. Fasi

Ogni fase è utile da sola e va in produzione da sola (push su `main`, deploy verificato).

| Fase | Contenuto | Dipende da | Ingombro |
|---|---|---|---|
| **1. Centri e ripartizione** | tabelle `reparto`, `reparto_regola`, `reparto_articolo`; regole di categoria; riquadro «Centri» nella scheda articolo; vista spesa per centro con «non ripartito» | domande 1 | medio |
| **2. Budget** | `reparto_budget`; default = periodo precedente; € / % ; scostamenti e alert | Fase 1, domande 2-3 | medio |
| **3. Lista e ordini** | carrello per centro, «Prepara ordini» per fornitore, link WhatsApp/e-mail (riuso Preventivi), rubrica con P.IVA, strumenti del bot | Fase 1, domanda 6 | grande |
| **4. Consegne** | conferma totale/parziale/extra da telefono, divisione proposta e correggibile, ordine in attesa; abbinamento con la fattura | Fase 3, domande 4-5 | grande |
| **5. Apprendimento** | ripartizione appresa dalle consegne, con conteggio esempi | Fase 4 + qualche settimana di consegne | piccolo |
| **6. Da riordinare** | stima dal ritmo (A); conta e scorta minima per pochi articoli (B) | Fase 3, domanda 8 | medio |
| **7. Invio automatico** | solo se Walter sceglie l'opzione 2 del §7 | decisione + account Meta | medio, più burocrazia Meta |

Schema: ogni fase con tabelle nuove si ferma al cancello di build (4/5) finché dal Pi non si lancia
`sync.js --schema --url=…` (D-063). Il contratto di classificazione non cambia: nessun
`riclassifica` necessario.

Test: un `check_reparti.js` (quote, cascata, consegna parziale, abbinamento fattura, permessi senza
prezzi) e un `check_ordini.js` (carrello, raggruppamento per fornitore, testo del messaggio, link),
sul modello di `check_preventivi.js`.

---

## 11. Rischi

- **Disciplina d'uso.** Tutto il valore dipende dal fatto che il personale compili liste e validi le
  consegne. Se non lo fa, si torna alle regole di categoria: il sistema degrada, non si rompe.
  Per questo la consegna deve stare in **un tocco** quando arriva tutto.
- **Ordini fuori dal sistema** (telefonate, agente del fornitore): la fattura arriva senza ordine →
  vale la ripartizione dell'articolo. Serve «registra ordine fatto a voce».
- **Abbinamento fattura ↔ consegna** sbagliato quando le descrizioni del fornitore cambiano: si vede
  nella vista dei buchi e si corregge a mano.
- **Promessa al cliente**: finché le fasi non sono in produzione, «sottoscorta», «invio automatico» e
  «margine per centro» non si promettono (regola di AGENTS.md).
