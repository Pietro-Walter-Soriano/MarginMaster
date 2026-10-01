# Come si popolava l'Airtable del cliente con le RIGHE di fattura

Ricerca del 2026-08-25. **Nota di metodo:** la ricerca delegata è fallita in timeout senza produrre
output. Questo file contiene solo verifiche eseguite in prima persona, con il comando usato.
Tutto ciò che non è verificato è marcato come tale.

---

## 1. La colonna CATEGORIA non esiste nell'XML FatturaPA — verificato

Comando: download della spec OAS3 di Openapi.it (`console.openapi.com/oas/it/sdi.openapi.json`,
195 KB) e ispezione dello schema `DettaglioLinee`, che è una copertura 1:1 del blocco 2.2.1
FatturaPA.

Campi presenti in `DettaglioLinee`:
`numero_linea, tipo_cessione_prestazione, codice_articolo, descrizione, quantita, unita_misura,
data_inizio_periodo, data_fine_periodo, prezzo_unitario, sconto_maggiorazione, prezzo_totale,
aliquota_iva, ritenuta, natura, riferimento_amministrazione, altri_dati_gestionali`

Ricerca di un campo categoria/classificazione: **NESSUNO**.

Gli unici due contenitori che *potrebbero* ospitare una categoria sono generici e non
merceologici:
- `CodiceArticolo` → `codice_tipo` + `codice_valore`. È il codice che **il fornitore** usa nel
  proprio gestionale (spesso EAN o codice interno). Non è una tassonomia condivisa: due fornitori
  danno codici diversi allo stesso prodotto.
- `AltriDatiGestionali` → `tipo_dato, riferimento_testo, riferimento_numero, riferimento_data`.
  Campo libero, riempito a discrezione del fornitore. Non normalizzato.

**Conclusione, ed è il perno di tutto il ragionamento:** se in Airtable c'era una colonna
*categoria*, quella colonna **non è arrivata dall'XML**. È stata prodotta da un umano o da una
regola a valle. Non esiste una terza possibilità.

Corollario per il progetto: la categorizzazione è **lavoro nostro comunque**, con qualunque
sorgente. È esattamente il compito di `src/match.js` (L1 fornitore→conto, L2 riga→referenza).
Non stiamo replicando una feature del provider: stiamo sostituendo un umano.

---

## 2. Fatture in Cloud → Airtable via Zapier: l'integrazione esiste e passa le righe — verificato

Comando: fetch di `https://zapier.com/apps/fatture-in-cloud/integrations` e
`https://zapier.com/apps/fatture-in-cloud/integrations/airtable` (HTTP 200, ~160 KB), strip HTML,
conteggio occorrenze nei campi esposti da Zapier.

Risultati del conteggio sui campi dichiarati:
- `items_list` → **216 occorrenze**
- `measure` → 20 · `net_price` → 10 · `qty` → 8
- `line_item` / `Line item` → 0 (Zapier non usa quella nomenclatura per questa app)

Cioè: **i campi riga (nome, quantità, unità di misura, prezzo netto, IVA) sono esposti a Zapier**,
e la pagina di integrazione Fatture in Cloud ↔ Airtable esiste come coppia ufficiale.

**Limite rilevato sui trigger.** Cercando i trigger su documento, gli unici due presenti sono:
- `New Received Document Totals`
- `New Issued Document Totals`

Entrambi restituiscono **i totali**, non le righe. Le azioni (`Create Received Document`,
`Get New Received Document Totals`) manipolano `items_list`, ma il *trigger* su nuova fattura
ricevuta lavora a livello testata.

Implicazione pratica: una pipeline Zapier "arriva fattura → scrivi righe in Airtable" richiede
almeno **due step** (trigger sul documento + una chiamata che recuperi `items_list`), e in Airtable
un record per riga. Fattibile, ma non è il flusso a un click che si potrebbe immaginare.

---

## 3. Il collo di bottiglia: in Fatture in Cloud le righe esistono solo se qualcuno registra

Verificato in precedenza sulla spec OpenAPI ufficiale di Fatture in Cloud:
- `ReceivedDocument` espone `items_list` con `name, qty, measure, net_price, vat`.
- Le righe esistono **solo se il documento è registrato in forma dettagliata** (`is_detailed`).
  I documenti in stato `pending` — quelli appena arrivati dallo SdI — **non hanno righe**.
- La doc afferma esplicitamente che **non è possibile registrare un documento via API**.
- Non esiste endpoint per scaricare l'**XML** delle fatture *passive* (esiste solo per le emesse).

---

## 4. Ricostruzione più probabile della pipeline del cliente

`SdI → Fatture in Cloud → un umano registra la fattura in forma dettagliata e le assegna una
categoria di spesa → Zapier → Airtable (un record per riga)`

Perché è la spiegazione che regge meglio i fatti noti:
1. In Airtable c'erano **le righe** → servivano `qty`, `measure`, `net_price`: campi che FIC espone
   a Zapier (verificato) ma **solo dopo la registrazione dettagliata**.
2. In Airtable c'era una **categoria** → non esiste nell'XML (verificato al punto 1), esiste invece
   come *categoria di spesa* nell'atto di registrazione contabile in FIC.
3. Il cliente non sa spiegare il meccanismo → coerente con "qualcuno registrava le fatture per il
   commercialista, e un automatismo travasava". Il lavoro contabile lo vedeva come dovere fiscale,
   non come alimentazione di un database.

**Status: ipotesi solida, non certezza.** Va confermata con una domanda al cliente (vedi sotto).
Alternative non escluse: un'agenzia/consulente che aveva costruito uno script su misura; un parser
XML da PEC via Make; un altro provider con caratteristiche analoghe (Aruba non verificabile,
doc pubblica assente).

---

## 5. La notizia buona, e la buona davvero

Se la ricostruzione è giusta, **non era data entry manuale creato per Airtable**. Era **lavoro
contabile che il cliente fa comunque** (registrazione delle fatture di acquisto), con un travaso
automatico sopra. Differenza sostanziale per noi:

- Non dobbiamo convincere nessuno a iniziare a fare un lavoro nuovo.
- Il pezzo *manuale* di quella catena — dettagliare le righe e assegnare la categoria — è
  precisamente ciò che `match.js` automatizza partendo dall'XML.
- Quindi il nostro sistema non replica l'Airtable: **lo supera**, togliendo l'unico passaggio umano
  che c'era.

---

## 6. Domande al cliente che questa ricerca ha ridotto a tre

1. **Usate Fatture in Cloud?** (o: come si chiama il programma dove vedete le fatture dei
   fornitori?) → identifica il provider e quindi l'adapter.
2. **Qualcuno "registrava" le fatture di acquisto in quel programma, mettendo una categoria di
   spesa?** → conferma o smonta la ricostruzione, e dice se la categoria era umana.
3. **Chi ha costruito il collegamento con Airtable?** (voi, un consulente, il commercialista?)
   → se esiste ancora quella persona, esiste la documentazione della pipeline.

---

## Non verificato (dichiarato, non colmato)

- Make.com: moduli per fatturazione elettronica italiana → **non verificato**.
- Parser XML no-code (Parseur, Docparser, Zapier Email Parser) e loro capacità di generare record
  multipli da nodi ripetuti → **non verificato**.
- Template Airtable per contabilità italiana → **non verificato**.
- Airtable Scripting/Automations: capacità di chiamare un'API esterna e parsare XML → **non
  verificato** (irrilevante ai fini della decisione: non useremo Airtable come sorgente, D-016).
- Aruba: endpoint esistenti (rispondono 401, non 404) ma **doc pubblica assente**.
