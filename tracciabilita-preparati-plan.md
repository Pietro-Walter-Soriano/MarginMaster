# Piano — Modulo Tracciabilità Preparati (Passo 1)

## Panoramica

Aggiungere al cruscotto Meduza un modulo **Tracciabilità Preparati** che consente al personale di cucina di:

1. Creare una **scheda di preparazione** (es. "Brodo di pesce 20/09/2026") con generazione automatica del numero di lotto interno.
2. Associare a ogni scheda le **materie prime usate**, pescando da DB Neon i lotti fornitore presenti nelle fatture (campo `AltriDatiGestionali/TipoDato=LOTTO` in XML Aruba).
3. Consultare e stampare le schede per i controlli igienico-sanitari.

**Fuori scope (Passo 2):** scarichi di magazzino, FIFO, giacenze per lotto. Si pianificherà in seguito.

**Non impatta** `payload_cache`, `build_reale.js`, né le finestre esistenti: i dati di tracciabilità vivono in tabelle proprie e vengono serviti da API dedicate.

---

## Architettura dati

### Tabelle nuove (da aggiungere in `scripts/schema.sql`)

```
preparazione           → testata scheda (1 preparazione = 1 lotto interno)
preparazione_ingrediente → righe materia prima della scheda
```

**`preparazione`**
- `tenant_id`, `id` (ULID o bigserial), `lotto_interno` (generato, es. "2026-0920-BROD")
- `nome` (es. "Brodo di pesce"), `data_prep` (date), `note` (text)
- `chi` (utente), `creato` (timestamptz)

**`preparazione_ingrediente`**
- `tenant_id`, `preparazione_id` (FK → preparazione)
- `n` (posizione)
- `descrizione` (text — nome materia prima)
- `qty` (numeric), `unita` (text)
- `id_sdi` + `n_riga` (FK opzionale → riga — se collegato a una riga fattura)
- `lotto_fornitore` (text — lotto estratto dalla fattura o inserito manualmente)
- `note` (text)

### Estrazione lotto fatture

Il campo lotto è già letto dal parser `src/aruba.js` ma deliberatamente non propagato al DB (D-009, perché magazzino e scarichi non erano pronti). Ora va propagato alla tabella `riga`.

**Opzione scelta:** aggiungere colonna `lotto text` alla tabella `riga` + propagarla in `scripts/sync.js` durante l'ingest.

---

## Generazione lotto interno

Schema: `AAA-GG-MM, NOME PRODOTTO`
- `AAA` = ultime 3 cifre dell'anno (es. "026" per 2026)
- `GG-MM` = giorno-mese (es. "20-09")
- `NOME PRODOTTO` = nome descrittivo, editabile dallo chef (es. "BRODO DI PESCE AL FINOCCHIETTO")

Esempio: `026-20-09, BRODO DI PESCE`

Il lotto viene generato automaticamente al salvataggio come default, ma **data e nome sono modificabili dallo chef** prima (e dopo) il salvataggio. Se due schede hanno lo stesso lotto generato automaticamente, il sistema aggiunge un suffisso `(2)`, `(3)` ecc., ma lo chef può sempre sovrascrivere manualmente.

Il lotto viene generato lato server al momento dell'INSERT, poi esposto nell'UI per eventuale modifica.

---

## Sottotask

---

### ST-1 — Schema DB: nuove tabelle + colonna lotto su riga

**Status:** `[ ] pending`

**Intent**
Aggiungere le tabelle `preparazione` e `preparazione_ingrediente` e la colonna `lotto` sulla tabella `riga` esistente. Tutto idempotente (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS) per non rompere il DB in produzione.

**Expected Outcomes**
- `scripts/schema.sql` contiene le due nuove tabelle e l'ALTER TABLE su `riga`.
- `node scripts/sync.js --url=…` applicato su un DB esistente NON produce errori.

**Todo List**
1. In `scripts/schema.sql`, dopo la definizione di `riga`, aggiungere `ALTER TABLE riga ADD COLUMN IF NOT EXISTS lotto text;`
2. Aggiungere la tabella `preparazione` con i campi descritti sopra.
3. Aggiungere la tabella `preparazione_ingrediente` con FK a `preparazione`.
4. Aggiungere indici: `preparazione_data_idx (tenant_id, data_prep)`, `prep_ing_prep_idx (tenant_id, preparazione_id)`.

**Relevant Context**
- Seguire il pattern già in uso: `ALTER TABLE … ADD COLUMN IF NOT EXISTS` per retrocompatibilità (righe 138, 154 di `scripts/schema.sql`).
- Nessuna migrazione separata: il `schema.sql` è dichiarativo e idempotente per scelta del progetto.
- `tenant_id` su ogni tabella, senza eccezioni (AGENTS.md).

---

### ST-2 — Propagare lotto XML → colonna `riga.lotto` in sync.js

**Status:** `[ ] pending`

**Intent**
Fare in modo che `scripts/sync.js`, quando inserisce o aggiorna una riga, scriva anche il lotto estratto dall'XML (campo `AltriDatiGestionali/TipoDato=LOTTO/RiferimentoTesto`) nella colonna `riga.lotto`.

**Expected Outcomes**
- Dopo un `sync.js` su dati Aruba, le righe che hanno il lotto nell'XML mostrano il valore in `riga.lotto`.
- Le righe senza lotto in XML hanno `riga.lotto = NULL` (non stringa vuota).
- Il lotto viene incluso nel payload di sync senza modificare la struttura del payload `payload_cache` (il modulo di tracciabilità legge direttamente dal DB, non dal payload).

**Todo List**
1. In `src/aruba.js` (o nel parser XML usato da sync), verificare dove viene estratto `AltriDatiGestionali/TipoDato=LOTTO` e assicurarsi che il valore venga esposto nell'oggetto riga restituito (campo `lotto`).
2. In `scripts/sync.js`, aggiungere `lotto` alla lista dei campi nell'upsert della tabella `riga` (sia nell'INSERT che nel ON CONFLICT DO UPDATE).
3. Verificare con `check_aruba.js` che il test del lotto L26A0812 passi con il nuovo campo.

**Relevant Context**
- `src/aruba.js` riga 86 di `check_aruba.js`: l'XML contiene già `<TipoDato>LOTTO</TipoDato><RiferimentoTesto>L26A0812</RiferimentoTesto>`.
- La decisione D-009 bloccava la propagazione perché "lotto senza consumo è inutile". Ora il consumo è la scheda preparazione, quindi il blocco decade — annotare in DECISIONS.md come D-059 o il numero successivo.
- `scripts/sync.js` usa batch upsert con LOTTO_F=500 e LOTTO_R=1000: aggiungere `lotto` al set di colonne aggiornate.

---

### ST-3 — API: CRUD schede preparazione

**Status:** `[ ] pending`

**Intent**
Creare due endpoint serverless che gestiscono le schede di tracciabilità:
- `GET /api/preparazioni` — lista schede (con filtro data)
- `POST /api/preparazioni` — crea nuova scheda + genera lotto interno
- `GET /api/preparazioni/[id]` — dettaglio singola scheda con ingredienti
- `PUT /api/preparazioni/[id]` — aggiorna scheda (ingredienti, note)
- `DELETE /api/preparazioni/[id]` — cancella scheda (solo se non ha ingredienti o force=true)

Endpoint ausiliario:
- `GET /api/materie_prime?q=testo&dal=&al=` — suggeritore materie prime: cerca nelle righe fattura per descrizione, restituisce descrizione + lotto + data fattura.

**Expected Outcomes**
- Un `POST /api/preparazioni` con `{nome: "Brodo di pesce", data_prep: "2026-09-20", ingredienti: [...]}` restituisce `{id, lotto_interno: "2026-0920-BROD"}`.
- `GET /api/materie_prime?q=branzino` restituisce le righe fattura che matchano, con il lotto fornitore se presente.
- Tutti gli endpoint passano il controllo auth cookie HMAC esistente.

**Todo List**
1. Creare `api/preparazioni.js` per la lista+creazione (GET/POST su `/api/preparazioni`).
2. Implementare la logica di generazione lotto interno: `AAA-GG-MM, NOME` + suffisso `(2)` se collisione; lotto esposto e modificabile dopo creazione.
3. Creare `api/preparazione.js` per dettaglio+update+delete (GET/PUT/DELETE su `/api/preparazione?id=…`).
4. Creare `api/materie_prime.js` — ricerca full-text su `riga.descrizione` con JOIN a `fattura` per data+fornitore, espone `lotto` dalla colonna aggiunta in ST-2.
5. Aggiornare `vercel.json` se necessario per aggiungere le rotte (verificare se le rotte API sono già automatiche o richiedono config).

**Relevant Context**
- Pattern da seguire: `api/prezzi_base.js` e `api/impatto_reale.js` per struttura, auth, error handling.
- Helper da riusare: `api/_lib/auth.js` (`utenteDi`, `config`, `headerBase`), `api/_lib/db.js` (`pool`).
- Tenant default: `'meduza'` (come in tutti gli endpoint esistenti).
- Vercel: le route `/api/*.js` sono automaticamente serverless, non serve config esplicita.

---

### ST-4 — Vista UI "Tracciabilità" nel cruscotto

**Status:** `[ ] pending`

**Intent**
Aggiungere la voce **Tracciabilità** al menu di navigazione del cruscotto e implementare la vista in un nuovo file `src/views_tracciabilita.js`. La vista ha due sezioni:
1. **Lista schede** — tabella con filtro range data (da/a) + ricerca per nome, pulsante "Nuova scheda".
2. **Form scheda** — creazione/modifica con lista ingredienti dinamica e suggeritore materie prime.

**Expected Outcomes**
- Il menu del cruscotto mostra la voce "Tracciabilità" accanto alle altre.
- Cliccando "Tracciabilità" si vede la lista delle schede esistenti.
- Il form di creazione permette di scegliere gli ingredienti con autocomplete (chiama `/api/materie_prime?q=…`).
- Dopo il salvataggio, la scheda mostra il lotto interno generato.
- La vista è stampabile (bottone "Stampa scheda") per uso cartaceo in caso di ispezione.

**Todo List**
1. Creare `src/views_tracciabilita.js` con le funzioni `V.tracciabilita()` (lista con filtro range data da/a + ricerca nome) e `V.tracciabilitaForm(id)` (form).
2. Aggiungere la voce "Tracciabilità" al `<nav>` in `private/cruscotto.html`.
3. In `src/app.js` (o `src/cockpit.js`), registrare la nuova vista nel router delle tab.
4. Implementare il suggeritore materie prime con debounce su input (fetch `/api/materie_prime?q=`).
5. Implementare stampa scheda fedele al formato HACCP cartaceo (Mod 9.01): intestazione azienda, "Registro tracciabilità", data preparazione, prodotto+lotto interno, tabella (Materie Prime | Lotto | Quantità utilizzata | Firma addetto), firma responsabile HACCP a fondo pagina. CSS `@media print` nasconde nav/header/form.
6. Il campo **lotto interno** è editabile dallo chef nell'UI: pre-compilato con il valore generato (`AAA-GG-MM, NOME`), modificabile liberamente prima e dopo il salvataggio.
7. Aggiungere `src/views_tracciabilita.js` al build (`scripts/web_build.js` o equivalente).

**Relevant Context**
- Il pattern di una vista è in `src/views1.js` e `src/views2.js`: la funzione restituisce `{html: h}` e l'app la inietta in `#viste`.
- Il routing tab è in `src/app.js` o `src/cockpit.js` — trovare dove vengono registrate le voci di menu prima di modificare.
- La vista deve funzionare anche senza dati (primo accesso): mostrare "Nessuna scheda ancora" + CTA.
- Stile: usare le classi CSS esistenti (`card`, `tbl`, `grid`, `sh`, `sd`, `btn`) — nessun CSS nuovo se possibile.
- La vista chiama le proprie API (`/api/preparazioni`, `/api/materie_prime`) con fetch, NON usa il payload `DATA` (che è dati contabili).

---

### ST-5 — DECISIONS.md: archiviare la revisione di D-009

**Status:** `[ ] pending`

**Intent**
Documentare che la decisione D-009 ("lotto non propagato") viene parzialmente revocata: il lotto viene ora scritto in `riga.lotto` per supportare il modulo tracciabilità. Il payload `payload_cache` continua a non esporre il lotto (invarianza per le finestre esistenti).

**Expected Outcomes**
- Nuova voce in `DECISIONS.md` (D-059 o numero successivo) che documenta: cosa cambia, perché, cosa resta invariato.

**Todo List**
1. Leggere l'ultima voce di `DECISIONS.md` per determinare il numero progressivo corretto.
2. Aggiungere la voce con: decisione ("lotto ora in `riga.lotto`"), perché (scheda tracciabilità), alternativa scartata ("non propagare" resta valida per il payload ma non per il DB), invarianza (`payload_cache` non cambia).

**Relevant Context**
- D-009 è in `DECISIONS.md`.
- Il pattern voce: `## D-0NN — Titolo sintetico` seguita da Decisione / Perché / Alternativa scartata.

---

## Flusso complessivo

```mermaid
flowchart TD
    A[Cuoco apre Tracciabilità] --> B[Lista schede esistenti]
    B --> C[Click Nuova scheda]
    C --> D[Form: nome + data prep]
    D --> E[Digita ingrediente → autocomplete]
    E --> F[GET /api/materie_prime?q=...]
    F --> G[DB: riga.descrizione + riga.lotto JOIN fattura]
    G --> H[Cuoco seleziona riga fattura]
    H --> I[Aggiunge qty/unita manualmente]
    I --> J[Salva scheda]
    J --> K[POST /api/preparazioni]
    K --> L[Genera lotto interno es. 026-20-09 BRODO DI PESCE]
    L --> M[Scheda salvata con lotto]
    M --> N[Stampa scheda per archivio fisico]
```

---

## Note e vincoli

- **Multi-tenant:** `tenant_id` su ogni tabella, ogni query filtra per tenant.
- **Auth:** Nessun endpoint senza cookie HMAC. Stessa sessione del cruscotto.
- **Dati reali:** Le materie prime vengono cercate nelle fatture reali su DB Neon — non nel payload sintetico.
- **Lotto fornitore assente:** Se `riga.lotto` è NULL, il suggeritore mostra la riga senza lotto. Il cuoco può digitare il lotto manualmente dall'etichetta fisica del prodotto.
- **Lotto interno editabile:** generato automaticamente come default (`AAA-GG-MM, NOME`), ma data e nome descrittivo sono modificabili dallo chef in qualsiasi momento (campo libero).
- **Lista schede:** filtro range data (da/a) + ricerca testuale per nome prodotto.
- **Stampa:** layout fedele al "Registro tracciabilità" cartaceo (Mod 9.01 HACCP): intestazione, tabella con colonna firma addetto, firma responsabile HACCP in fondo.
- **Nessun impatto su payload_cache:** Le tabelle nuove sono indipendenti. `build_reale.js` e `sync.js` (tranne la propagazione lotto) non cambiano struttura.
- **Stampa:** CSS `@media print` minimo, sufficiente per uso in ispezione. Non è un PDF professionale.
