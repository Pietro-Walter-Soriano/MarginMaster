# Provider SDI italiani — le API espongono le RIGHE di fattura?

Ricerca del 2026-08-25. Obiettivo: ottenere via API le **fatture passive** con il
**dettaglio righe** (blocco FatturaPA `2.2.1 DettaglioLinee`: NumeroLinea, Descrizione,
Quantita, UnitaMisura, PrezzoUnitario, PrezzoTotale, AliquotaIVA) per calcolare le
variazioni di prezzo per prodotto in un ristorante.

**Nota sul metodo**: `web_search` non era disponibile; i motori di ricerca (DuckDuckGo,
Bing, Mojeek) hanno risposto con captcha/blocco. Tutte le prove qui sotto vengono da
**fetch diretto di documentazione ufficiale, sitemap e file OpenAPI/spec macchina**.
Dove non ho trovato prova pubblica, è scritto **non verificato**.

---

## 1. Fatture in Cloud (TeamSystem) — ✅ RIGHE DISPONIBILI (strutturate)

Fonte primaria: la spec OpenAPI ufficiale nel repo GitHub del vendor
(`https://github.com/fattureincloud/openapi-fattureincloud`), file `openapi.yaml` +
`models/schemas/*.yaml`. Server API: `https://api-v2.fattureincloud.it`.

### 1.1 API per le fatture ricevute — SÌ
Endpoint (da `openapi.yaml`, righe 1855-2461):
- `GET /c/{company_id}/received_documents` — *"Lists the received documents."* (`listReceivedDocuments`)
- `GET /c/{company_id}/received_documents/{document_id}` — *"Gets the specified document."* (`getReceivedDocument`)
- `GET /c/{company_id}/received_documents/pending` — documenti arrivati dallo SDI e **non ancora registrati** (`listPendingReceivedDocuments`)
- `GET /c/{company_id}/received_documents/pending/{document_id}` (`getPendingReceivedDocument`)
- `GET /c/{company_id}/received_documents/totals`, `.../{document_id}/totals`, `.../info`

URL: https://raw.githubusercontent.com/fattureincloud/openapi-fattureincloud/master/openapi.yaml
Reference navigabile: https://developers.fattureincloud.it/api-reference/

### 1.2 Righe o solo testata? — **RIGHE STRUTTURATE, SÌ** (questo è il punto cruciale)
Lo schema `ReceivedDocument` contiene il campo `items_list`, array di
`ReceivedDocumentItemsListItem`.

URL: https://raw.githubusercontent.com/fattureincloud/openapi-fattureincloud/master/models/schemas/ReceivedDocument.yaml
```yaml
  items_list:
    type: array
    nullable: true
    items:
      $ref: ./ReceivedDocumentItemsListItem.yaml
```
Campi di ogni riga —
URL: https://raw.githubusercontent.com/fattureincloud/openapi-fattureincloud/master/models/schemas/ReceivedDocumentItemsListItem.yaml
```yaml
  id / product_id
  code:      "Received document item product code"
  name:      "Received document item product name"
  measure:   "Received document item measure"          <- UnitaMisura
  net_price: "Received document item product net price" <- PrezzoUnitario (netto)
  category:  "Received document item product category"
  qty:       "Received document item quantity"          <- Quantita
  vat:       $ref VatType.yaml                          <- AliquotaIVA
  stock, deductibility_vat_percentage
```
Mappatura vs FatturaPA: `name`→Descrizione, `qty`→Quantita, `measure`→UnitaMisura,
`net_price`→PrezzoUnitario, `vat`→AliquotaIVA. **Manca** un `PrezzoTotale` esplicito di
riga (si ricalcola `qty * net_price`) e manca `NumeroLinea`.

⚠️ **Caveat importanti** (rischio reale sul progetto):
- Nello schema `ReceivedDocument` esiste il flag `is_detailed: "Received document has items"`.
  Negli esempi ufficiali di risposta di `listReceivedDocuments` le spese hanno
  `is_detailed: false` e `items_list: null` (openapi.yaml righe ~9175, 9219, 9292, 9355).
  Quindi **le righe esistono solo se il documento è stato registrato in forma dettagliata**:
  non è garantito che ogni fattura passiva arrivi con le righe popolate.
- Per ottenere `items_list` bisogna chiedere il fieldset giusto: parametro `fieldset`
  con enum `basic | detailed | fic_view` (openapi.yaml righe 5650-5660), più `fields`.
- Lo schema `PendingReceivedDocument` (documenti "Da registrare", cioè appena arrivati
  dallo SDI) **NON ha `items_list`**: ha solo testata + `attachment_url` + `payments_list`
  + `extracted_data`. Le righe compaiono solo dopo la registrazione come `ReceivedDocument`.
  URL: https://raw.githubusercontent.com/fattureincloud/openapi-fattureincloud/master/models/schemas/PendingReceivedDocument.yaml

### 1.3 XML originale della fattura passiva? — ❌ NO
L'endpoint XML esiste **solo per i documenti emessi**:
`GET /c/{company_id}/issued_documents/{document_id}/e_invoice/xml` —
*"Downloads the e-invoice in XML format."* (openapi.yaml righe 1787-1817).
Non esiste alcun endpoint equivalente sotto `received_documents`: cercando "xml" in
tutto `openapi.yaml` gli unici match sono `issued_documents/.../e_invoice/xml` e
`xml_verify`. Per le passive c'è solo `attachment_url` / `attachment_preview_url`
(file allegato, tipicamente PDF/XML caricato, campo `[Temporary][Read Only]`).
`POST /received_documents/attachment` serve a **caricare**, non a scaricare.

### 1.4 Auth — OAuth2 (3 metodi)
Da `openapi.yaml` righe 5587-5627: `OAuth2AuthenticationCodeFlow`, authorizationCode,
`tokenUrl: https://api-v2.fattureincloud.it/oauth/token`. Scope rilevanti:
`received_documents:r` (lettura) e `received_documents:a` (scrittura).
Metodi supportati (https://developers.fattureincloud.it/docs/authentication/):
OAuth 2.0 Authorization Code Flow, OAuth 2.0 Device Code Flow, **Manual Authentication**.
La Manual Authentication è la via rapida per un uso mono-azienda: l'utente collega
l'app dal pannello (Impostazioni → Applicazioni collegate), incolla il Client ID,
sceglie aziende e permessi e ottiene un token che **non scade mai** (revocabile).
URL: https://developers.fattureincloud.it/docs/authentication/manual-authentication/

### 1.5 Piano a pagamento / accreditamento?
*"The APIs are automatically enabled for all Fatture in Cloud users... The APIs are
included in all of the Fatture in Cloud plans, even in our free Trial license."*
Ma: *"if a certain feature is not included in your current plan... it will also be
unavailable through our APIs"* e il metodo Send E-Invoice richiede un piano a pagamento.
Non serve accreditamento come intermediario SDI.
URL: https://developers.fattureincloud.it/docs/basics/activation/
Prezzi listino (https://www.fattureincloud.it/costo/): Forfettari €4/mese, Standard
€12/mese (144€+IVA/anno), Premium €21/mese, Premium Plus €29/mese, Complete €51/mese.
⚠️ Da verificare su quale piano cade la registrazione automatica degli acquisti
elettronici + il registro acquisti dettagliato (esiste una pagina prodotto
"registro-acquisti" e "Report acquisti e vendite" citato nei piani alti).

Quote API (https://developers.fattureincloud.it/docs/basics/limits-and-quotas/):
1.000 req/ora, 40.000 req/mese per coppia company-app, 300 req/5 minuti.

### 1.6 Webhook — SÌ
Notification types rilevanti (https://developers.fattureincloud.it/docs/guides/pending-documents/):
- `it.fattureincloud.webhooks.received_documents.create` — *"When a new Received Document is created, including the documents registered automatically"*
- `it.fattureincloud.webhooks.received_documents.e_invoices.receive` — *"When a new Pending Received Document is inserted"*
Con registrazione automatica attiva e riuscita → `received_documents.create`; se
fallisce o è disattivata → `e_invoices.receive`. La doc dice esplicitamente
*"Avoid Polling!!!"*. Gestione subscription via `/c/{company_id}/subscriptions`.
Nota: *"It is not possible to register the documents using APIs"* — la registrazione
(pending → spesa con righe) va fatta con le funzioni di FIC, non via API.
Elenco eventi: https://developers.fattureincloud.it/docs/webhooks/notification-types/

### 1.7 Zapier / Make — Zapier SÌ (ufficiale)
Connettore ufficiale annunciato dal team FIC (13/12/2023), in beta, gratuito
(*"free for use for everybody"*, costi eventuali solo lato Zapier).
URL: https://developers.fattureincloud.it/blog/zapier/
Repo: https://github.com/fattureincloud/fattureincloud-zapier
Sulla pagina Zapier compaiono azioni su Received Documents (es. "Delete Received
Document Attachment", "Get New Received Document Totals") e trigger webhook
"Receive Enriched Event" / "Receive Raw Event".
URL: https://zapier.com/apps/fatture-in-cloud/integrations
Make: **non verificato** (make.com risponde 403 con challenge JS).

---

## 2. A-Cube — ✅ XML COMPLETO + JSON con dettaglio_linee (migliore per il nostro scopo)

Docs: https://docs.acubeapi.com/ — API Italia: `it.api.acubeapi.com`,
sandbox `api-sandbox.acubeapi.com`.

### 2.1 API fatture ricevute — SÌ
- `GET /invoices` — *"Retrieves the collection of Invoice resources."*
  URL: https://docs.acubeapi.com/documentation/api/gov-it/api-invoices-get-collection
- `GET /invoices/{uuid}` — *"Retrieves a Invoice resource."*
  URL: https://docs.acubeapi.com/documentation/api/gov-it/api-invoices-get-item
- Le passive si abilitano per azienda: *"To enable the receiving of incoming invoices
  for a company you will need to enable `supplier_invoice_enabled` flag for the related
  BusinessRegistryConfiguration entry"* (`PUT /business-registry-configurations/{id}`).
  URL: https://docs.acubeapi.com/documentation/italy/gov-it/invoices/receiving-invoice
- Filtri e paginazione (30 doc/pagina, Hydra):
  https://docs.acubeapi.com/documentation/italy/gov-it/invoices/searching-for-documents

### 2.2 Righe o solo testata? — **XML COMPLETO, SÌ** (punto cruciale risolto)
Citazione da `GET /invoices/{uuid}`:
> *"You can get an invoice in many different formats just specifying a different Accept header:
> `application/json`, default, you get some metadata information together with the json payload
> that represent the invoice — `application/xml`, you get the XML format — `text/html` ... —
> `application/pdf` ... — `application/octet-stream`, get the raw file (P7M or XML format)"*

Quindi si ottiene **l'XML FatturaPA integrale**, cioè tutto `DettaglioLinee` così com'è.
Anche il P7M originale: *"When A-Cube receives a P7M signed file, the XML is extracted and
made available via API. By the way you can retrieve the original file using the API call
GET /invoices/{uuid} specifing the header Accept: application/octet-stream"*.

Il formato JSON è la trasposizione snake_case della FatturaPA (*"The difference between
the XML and JSON format is only in the field naming. The XML format requires PascalCase
while the JSON format snake_case"*), e include le righe. Esempio ufficiale dal sandbox:
```json
"dati_beni_servizi": { "dettaglio_linee": [ {
    "numero_linea": 1, "descrizione": "Descrizione articolo",
    "prezzo_unitario": "10.00", "prezzo_totale": "10.00", "aliquota_iva": "22.00" } ],
  "dati_riepilogo": [ { "aliquota_iva": "22.00", "imponibile_importo": "10.00", "imposta": "2.20" } ] }
```
URL: https://docs.acubeapi.com/documentation/italy/gov-it/sandbox/sim-supplier-invoice
URL: https://docs.acubeapi.com/documentation/italy/gov-it/invoices/composing-invoice

### 2.3 Auth — JWT (email+password → Bearer, 24h)
`POST https://common.api.acubeapi.com/login` con `{"email","password","environment":"sandbox|production"}`
→ `{"token": "..."}`. *"The token you receive is a JWT token that lasts 24 hours.
It is good practice to request only one JWT token every 24 hours"*. Poi
`Authorization: Bearer <token>`. Esiste anche HTTP Signature per i webhook.
URL: https://docs.acubeapi.com/documentation/common/authentication

### 2.4 Piano / accreditamento
Serve registrare il **Codice Destinatario di A-Cube** sul portale Fatture e Corrispettivi
dell'Agenzia delle Entrate (procedura documentata passo passo) — questo è il prerequisito
per ricevere le passive. Nessun accreditamento nostro come intermediario.
URL: https://docs.acubeapi.com/documentation/italy/gov-it/invoices/receiving-invoice
Prezzo: **non pubblico**. Modello ad abbonamento annuale (anno solare, pro-rata),
prezzo in funzione di servizio + volume operazioni/anno + numero legal entities;
*"please contact sales@a-cube.io"*.
URL: https://docs.acubeapi.com/documentation/common/business-model
Sandbox disponibile (`api-sandbox.acubeapi.com`).

### 2.5 Webhook — SÌ, evento dedicato alle passive
Evento **`supplier-invoice`**: *"an invoice is received from SDI"*.
Payload: `{"invoice": {"uuid","filename","created_at","payload": <Invoice JSON>}}` —
quindi **la fattura arriva già nel body del webhook**, non serve nemmeno una GET.
Retry: 15 tentativi ogni 300s con back-off 1.25 (~10 ore). Sicurezza via secret token
(header o query) o verifica firma. Retrigger manuale: `POST /invoices/{id}/notify`.
URL: https://docs.acubeapi.com/documentation/italy/gov-it/webhooks
Simulazione in sandbox: `POST /simulate/supplier-invoice`.

### 2.6 Zapier / Make — **non verificato**
Nella sitemap dei connettori documentati compaiono solo Business Central, Stripe e
Transfer/Peppol: https://docs.acubeapi.com/documentation/connectors/
Nessuna prova pubblica di integrazione Zapier o Make ufficiale.

### 2.7 Bonus utile: Invoice Extract (PDF → XML FatturaPA)
Per i fornitori che mandano PDF invece di FatturaPA (o esteri):
`POST /invoice-extract` (multipart file PDF) → `GET /invoice-extract/{uuid}` (stato) →
`GET /invoice-extract/{uuid}/result` (XML o JSON). *"The AI algorithm extracts the invoice
detail lines and these will be converted into detail lines of the XML invoice"*.
Sandbox limitato a 10 conversioni; prodotto a pagamento da attivare (sales@a-cube.io).
URL: https://docs.acubeapi.com/documentation/italy/gov-it/invoices/invoice-extract

---

## 3. Openapi.it (console.openapi.com) — ✅ XML COMPLETO + righe, prezzo PUBBLICO

Servizio "Fatturazione Elettronica SDI". Produzione `https://sdi.openapi.it`,
sandbox `https://test.sdi.openapi.it`. Rate limit dichiarato 10.000 req/min.
Docs: https://developers.openapi.it/categories/trust_and_eid_services/sdi
Spec OAS3 (verificata scaricandola): https://console.openapi.com/oas/it/sdi.openapi.json

### 3.1 API fatture ricevute — SÌ
Path dalla spec OAS3 (`title: SDI 1.0.0`):
- `GET /invoices` — collection, con filtri ricchi
- `GET /invoices/{uuid}` — *"Recuperare la risorsa Fattura. Ottenere una fattura in application/json per impostazione predefinita"*
- `GET /invoices_download/{uuid}` — download nei vari formati
- `GET /invoices_notifications/{uuid}`
- `POST /supplier_invoice_imports` — import fatture passive già transitate dallo SDI
- `POST /simulate/{type}` — simulazione (es. supplier-invoice) in sandbox
Filtri disponibili su `GET /invoices` (dalla spec): `invoiceDate[before|after|strictly_*]`,
`createdAt[...]`, `sender`, `sender.businessName`, `sender.businessVatNumberCode`,
`recipient.*`, `invoiceNumber`, `marking`, `type`, `downloaded`, `signed`, `toPa`, `page`.
Il ciclo passivo si abilita configurando l'azienda (`/business_registry_configurations`)
e la callback `supplier-invoice`; prerequisito: registrare il codice destinatario in AdE.

### 3.2 Righe o solo testata? — **RIGHE + XML, SÌ**
Nella spec OAS3 esistono gli schemi `DettaglioLinee`, `FatturaPADettaglioLinee-read`,
`FatturaPADettaglioLinee-write`, `FatturaPADatiBeniServizi-read`.
Proprietà di `FatturaPADettaglioLinee-read` (estratte dal JSON scaricato):
```
numero_linea, tipo_cessione_prestazione, codice_articolo, descrizione, quantita,
unita_misura, data_inizio_periodo, data_fine_periodo, prezzo_unitario,
sconto_maggiorazione, prezzo_totale, aliquota_iva, ritenuta, natura,
riferimento_amministrazione, altri_dati_gestionali
```
→ **copertura 1:1 del blocco 2.2.1 DettaglioLinee**, il set più completo tra tutti i provider.
E `GET /invoices_download/{uuid}` risponde in `application/xml`, `text/html`,
`application/pdf`, `application/octet-stream`: *"È possibile ottenere una fattura in molti
formati diversi, semplicemente specificando un'intestazione diversa di Accept:
application/xml, si ottiene il formato XML ... application/octet-stream, si ottiene il
file grezzo (formato P7M o XML)"*.
⚠️ Nota: lo schema di risposta di `GET /invoices/{uuid}` in JSON mostra un campo
`payload` (stringa) + `sender`/`recipient` strutturati; il dettaglio righe si ottiene
in modo sicuro dall'XML di `/invoices_download/{uuid}` (o parsando `payload`).

### 3.3 Auth — OAuth2 / Bearer token con scopes
Token generabile da console o via API OAuth, con data di scadenza e scopes per limitare
le azioni (*"Imposta una data di scadenza e aggiungi una serie di Scopes"*).
Uso: `Authorization: Bearer <token>`. 21 scopes in produzione per il servizio SDI.

### 3.4 Prezzo — **PUBBLICO** (il vantaggio principale)
Listino ufficiale: "Electronic Invoicing - Italy" → **€0,07 per singola chiamata**,
**da €0,022 con abbonamento**, delivery in tempo reale.
URL: https://openapi.it/en/per-call-prices
Dal pricing del prodotto "Invoice": `POST /IT-invoices` base €0,049 / best €0,0154.
URL: https://console.openapi.com/apis/invoice/pricing
Sandbox gratuita: *"Offriamo inoltre un ambiente di Sandbox dove puoi sperimentare
tutte le API gratuitamente"*. Modello a consumo su wallet o abbonamento — nessun
canone fisso obbligatorio, si paga quello che si usa.

### 3.5 Webhook — SÌ
Configurabili via `POST /api_configurations` con evento **`supplier-invoice`**
(esplicitamente *"(fattura passiva)"*), oltre a `customer-invoice`,
`customer-notification`, `legal-storage-missing-vat`, `legal-storage-receipt`.
*"In questo modo riceverai una chiamata con l'oggetto fattura direttamente all'url da te fornito."*

### 3.6 Zapier / Make — **non verificato** per il servizio SDI
Il sito espone Postman e GitHub, e un "MCP" nel menu Resources, ma non ho trovato
pagina di integrazione Zapier/Make ufficiale per l'API SDI.

---

## 4. Aruba Fatturazione Elettronica — ⚠️ API ESISTE, documentazione pubblica NON TROVATA

### 4.1 / 4.2 Endpoint e righe
Gli endpoint REST **esistono e sono attivi**, verificato per probe HTTP (il 401
"Unauthorized" prova che la route esiste; un path inesistente dà 404):
```
https://ws.fatturazioneelettronica.aruba.it/services/invoice/in/getInvoice            -> 401
https://ws.fatturazioneelettronica.aruba.it/services/invoice/in/findByUsernameAndDates -> 401
https://ws.fatturazioneelettronica.aruba.it/services/invoice/out/getInvoice           -> 401
https://ws.fatturazioneelettronica.aruba.it/services/invoice/upload                   -> 401
https://ws.fatturazioneelettronica.aruba.it/services/rest/                            -> 404
```
La nomenclatura `/services/invoice/**in**/...` (in = ciclo passivo, ricevute) e
`findByUsernameAndDates` è coerente con un'API di ricerca fatture ricevute per intervallo
di date. Auth: host dedicato `https://auth.fatturazioneelettronica.aruba.it/auth/signin`
(risponde 415 "Content type '' not supported" a POST senza content-type → endpoint reale,
attende un JSON/form; probabile flusso username/password → token, in stile OAuth2 password
grant). Ho interrotto il probing dopo un **429 rate limit**: non ho forzato oltre.

**Se le API restituiscono le righe: NON VERIFICATO.** Non ho trovato prova pubblica.
Cosa ho escluso concretamente:
- `https://fatturazioneelettronica.aruba.it/apidoc/` e `/apidoc/index.html` → HTTP 200
  ma contenuto = **pagina default di nginx** ("Welcome to nginx!"), nessuna doc.
- `doc.fatturazioneelettronica.aruba.it`, `api.fatturazioneelettronica.aruba.it`,
  `developers.aruba.it` → **NXDOMAIN**.
- `/apidoc/swagger.json`, `/apidoc/api.html`, `/developers`, `/sviluppatori`, `/ws`, `/api` → 404.
- Sitemap di `guide.aruba.it` (384 KB, 607 pagine sotto `soluzioni-fatturazione-elettronica`)
  scandagliata: **nessuna pagina** con "webservice", "API", "sviluppatori" o "integrazione"
  relativa alla fatturazione elettronica. Solo guide d'uso del pannello.
- Wayback CDX su `ws.fatturazioneelettronica.aruba.it` → solo `/` e `/robots.txt`.

Congettura ragionevole (non provata): trattandosi di un servizio che consegna il file
ricevuto dallo SDI, è probabile che `getInvoice` restituisca l'XML/P7M completo — e quindi
le righe. **Ma va confermato con Aruba o con un account di test.**

### 4.3 Auth — probabile token via `auth/signin`; dettagli **non verificati**.
### 4.4 Piano/prezzo — **non verificato** (la doc API sembra riservata a clienti/partner).
### 4.5 Webhook — **non verificato**, nessuna prova pubblica.
### 4.6 Zapier/Make — **non verificato**.

**Verdetto operativo su Aruba**: costo di scoperta alto, zero documentazione pubblica.
Da considerare solo se il cliente è *già* su Aruba; in quel caso serve chiedere a loro
il PDF/Swagger delle API (esiste, ma è dietro richiesta).

---

## 5. TeamSystem / Agyo (Digital Hub) — ⚠️ NON VERIFICATO (portale dietro login)

- `https://developers.teamsystem.com` redirige a `https://development.teamsystem.com`
  ("TeamSystem Development Portal"), che è una SPA JavaScript (Backstage) senza contenuto
  server-side; `/sitemap.xml` restituisce l'HTML dell'app, `robots.txt` è vuoto.
- L'API catalog interno risponde **401** (`/api/catalog`) → **accesso riservato**,
  serve registrazione come developer/partner.
- `agyo.io` ora **redirige a** `https://www.teamsystem.com/store/ts-digital-invoice/`
  (il prodotto è stato riassorbito in TS Digital Invoice).
- `docs.agyo.io`, `developers.agyo.io`, `apidoc.agyo.io`, `interoperabilita.agyo.io`,
  `api.agyo.io`, `sdi.agyo.io`, `api.tsdigital.it` → 404 o NXDOMAIN.
- Wayback CDX su `agyo.io*` → nessuna pagina di documentazione API archiviata.

**Nessuna prova pubblica su righe, auth, prezzi, webhook. Non verificato.**
Nota: Fatture in Cloud **è** TeamSystem (footer: *"Fatture in Cloud è un prodotto di
TeamSystem S.p.A."*), quindi per il gruppo TeamSystem la via documentata e accessibile
è quella di FIC (sezione 1), non Agyo/Digital Hub.

---

## 6. Zucchetti / Fatture Digitali — ⚠️ NON VERIFICATO

- `www.fatturedigitali.it` e `api.fatturedigitali.it` → **connessione non risolta / nessuna
  risposta** (codice 000).
- `www.zucchetti.it` risponde 200 ma non ho trovato un portale API pubblico per il
  ciclo passivo FatturaPA.
- Il servizio "Legalinvoice" (prodotto Zucchetti rivenduto da Openapi.it) compare ancora
  nel menu di `developers.openapi.it` come *"Web service that allows you to activate an
  account for electronic invoicing"*, **ma tutte le sue pagine di documentazione sono 404**
  (`/services/legalinvoice`, `/categories/trust_and_eid_services/legalinvoice`,
  `console.openapi.com/apis/legalinvoice/*`). Sembra dismesso o non più documentato.
  Comunque la descrizione ("attivare un account") suggerisce provisioning, non lettura righe.

**Non verificato.** Nessuna prova pubblica di API REST con dettaglio righe.

---

## TABELLA COMPARATIVA (elenco)

**Fatture in Cloud (TeamSystem)**
- API passive: SÌ — `GET /c/{id}/received_documents[/{doc_id}]` + `/pending`
- Righe: SÌ, strutturate (`items_list`) — ma solo se doc registrato in dettaglio (`is_detailed`), e assenti sui `pending`
- XML originale passive: NO (solo per le emesse)
- Campi riga: name, qty, measure, net_price, vat, code, category (manca numero_linea e prezzo_totale)
- Auth: OAuth2 (code flow / device code / manual token non scadente)
- Costo: incluso in tutti i piani, anche trial; piani da €4/mese (Forfettari) a €51/mese (Complete)
- Webhook: SÌ (`received_documents.create`, `received_documents.e_invoices.receive`)
- Zapier: SÌ ufficiale e gratuito — Make: non verificato
- Limiti: 1.000 req/h, 40.000 req/mese, 300 req/5min

**A-Cube**
- API passive: SÌ — `GET /invoices`, `GET /invoices/{uuid}` (+ flag `supplier_invoice_enabled`)
- Righe: SÌ — XML FatturaPA integrale via `Accept: application/xml`, oppure JSON con `dettaglio_linee`
- XML originale passive: SÌ (anche P7M grezzo via `application/octet-stream`)
- Campi riga: tutti quelli FatturaPA (è l'XML originale)
- Auth: JWT Bearer 24h da `POST common.api.acubeapi.com/login`
- Costo: NON pubblico, abbonamento annuale su volumi, contattare sales@a-cube.io; sandbox disponibile
- Webhook: SÌ, `supplier-invoice` **con la fattura già nel payload**; retry ~10h; firma/secret
- Zapier/Make: non verificato (connettori documentati: Business Central, Stripe, Peppol)
- Extra: Invoice Extract PDF→XML con estrazione righe via AI (a pagamento)

**Openapi.it**
- API passive: SÌ — `GET /invoices`, `GET /invoices/{uuid}`, `GET /invoices_download/{uuid}`
- Righe: SÌ — schema `FatturaPADettaglioLinee-read` completo + XML via `/invoices_download`
- XML originale passive: SÌ (`application/xml`, `application/octet-stream`)
- Campi riga: numero_linea, codice_articolo, descrizione, quantita, unita_misura, prezzo_unitario, sconto_maggiorazione, prezzo_totale, aliquota_iva, ritenuta, natura, altri_dati_gestionali → copertura più completa
- Auth: Bearer token con scopes e scadenza (OAuth)
- Costo: **PUBBLICO** — €0,07/chiamata, da €0,022 con abbonamento; sandbox gratuita; pay-per-use su wallet
- Webhook: SÌ, evento `supplier-invoice` ("fattura passiva") via `/api_configurations`
- Zapier/Make: non verificato
- Limiti: 10.000 req/min dichiarati

**Aruba**
- API passive: endpoint esistenti e attivi (401), es. `/services/invoice/in/getInvoice`, `findByUsernameAndDates`
- Righe: NON VERIFICATO
- Auth: `auth.fatturazioneelettronica.aruba.it/auth/signin` (risponde, dettagli non verificati)
- Costo/webhook/Zapier: NON VERIFICATO
- Documentazione pubblica: ASSENTE (`/apidoc/` è un nginx vuoto, sottodomini doc inesistenti)

**TeamSystem / Agyo (Digital Hub)**
- Tutto NON VERIFICATO — portale developer dietro login, API catalog 401, domini agyo.io dismessi

**Zucchetti / Fatture Digitali**
- Tutto NON VERIFICATO — domini non raggiungibili, pagine Legalinvoice 404

---

## VERDETTO

**Per l'MVP: Fatture in Cloud. Per il prodotto multi-tenant rivendibile: Openapi.it (o A-Cube).**

Ragionamento in due tempi, perché i due obiettivi divergono:

**1) Openapi.it è tecnicamente il migliore per il nostro caso d'uso.** È l'unico che mette
insieme le tre cose che ci servono: righe complete (schema `FatturaPADettaglioLinee-read`
con *tutti* i campi che ci interessano, compresi `unita_misura`, `prezzo_totale` e
`sconto_maggiorazione` — quest'ultimo serve davvero, i fornitori food fanno sconti di riga),
XML originale scaricabile, e **prezzo pubblico a consumo (€0,07/chiamata, da €0,022)** senza
canone fisso né trattativa commerciale. Un ristorante con ~150 fatture passive/mese sta
sotto i 15 €/mese. Sandbox gratuita per sviluppare subito. Per un prodotto multi-tenant è
il modello di costo più sano: scala linearmente col numero di clienti, nessun minimo annuale.

**2) A-Cube è la scelta tecnicamente più elegante, ma il prezzo è opaco.** Il webhook
`supplier-invoice` consegna la fattura **dentro il payload**: zero polling, zero GET di
follow-up, latenza minima. Ha anche Invoice Extract per i fornitori che mandano PDF — un
problema reale nella ristorazione. Ma richiede abbonamento annuale a listino non pubblico
con trattativa (sales@a-cube.io): incompatibile con "parto adesso e valido l'MVP", e un
rischio se il costo fisso va spalmato su pochi tenant iniziali.

**3) Fatture in Cloud è il più facile da avviare ma il più debole sul dato.** Vantaggi:
API incluse in tutti i piani (anche trial gratuito), OAuth2 con token manuale non scadente
(un `curl` e sei operativo), Zapier ufficiale, e — se il cliente ristoratore *già usa* FIC —
zero attrito, nessun cambio di codice destinatario presso l'AdE. Svantaggi che pesano molto
sul controllo di gestione: **non dà l'XML delle passive**, le righe arrivano solo se il
documento è stato *registrato in forma dettagliata* (`is_detailed`), i `pending` non hanno
righe affatto, e la registrazione **non è automatizzabile via API** (lo dice la doc:
*"It is not possible to register the documents using APIs"*). Tradotto: rischiamo un
gestionale che dipende da un passaggio manuale del cliente dentro FIC. Inoltre mancano
`numero_linea` e `prezzo_totale` di riga.

**Raccomandazione operativa**, coerente con la regola di workspace "prima di scrivere
codice su un modulo, verifica che la sua fonte dati esista davvero":
- Progettare l'ingestion su **XML FatturaPA come formato canonico interno** (parser di
  `DettaglioLinee`). È l'unico modo per non legarsi a un provider: sia Openapi.it sia
  A-Cube sia (probabilmente) Aruba danno l'XML.
- Aprire subito la **sandbox gratuita Openapi.it** e validare end-to-end con
  `POST /simulate/supplier-invoice` → webhook → `GET /invoices_download/{uuid}` in XML.
  Costo di verifica: zero.
- Chiedere un preventivo ad A-Cube in parallelo (è una mail), per avere il confronto.
- Usare FIC **solo** come sorgente opportunistica se il cliente è già lì, sapendo che le
  righe possono mancare: in quel caso `items_list` è un bonus, non la fonte primaria.

⚠️ **Blocco da risolvere prima di scrivere codice**: per ricevere le passive via
Openapi.it o A-Cube bisogna cambiare il **codice destinatario** del ristorante presso
l'Agenzia delle Entrate (o registrare quello del provider). È un'azione sul cliente, con
impatto sul suo commercialista, e va concordata esplicitamente — non è una scelta tecnica
che possiamo fare da soli. Alternativa senza toccare l'AdE: leggere le fatture dal
provider che il cliente **già** usa (qui FIC vince, con i limiti detti sopra).

---

# ADDENDUM 2026-08-25 (post-attivazione web_search) — CORREZIONE SU ARUBA

## Autocorrezione

Nella prima stesura Aruba era marcata **"non verificato — doc pubblica assente"**. **Era sbagliato.**
La doc pubblica esiste, è completa e non richiede login:

- IT: `https://fatturazioneelettronica.aruba.it/apidoc/docs.html` (HTTP 200, 509 KB)
- EN: `https://fatturazioneelettronica.aruba.it/apidoc/docs_EN.html` (HTTP 200, 505 KB)

Non l'avevo trovata perché `/apidoc/` (senza `docs.html`) restituisce una pagina nginx vuota e i
sottodomini doc sono NXDOMAIN. Senza motore di ricerca era ineluttabile. Con la search: prima query.

## Trappola in cui il grounding stava per farmi cadere

Gemini affermava che Aruba "espone DettaglioLinee via API", citando aruba.it. **Falso, o almeno
fuorviante.** Verificato in prima persona sull'HTML scaricato:

- `DettaglioLinee` → **4 occorrenze, tutte nella tabella degli errori di validazione SDI**
  (codici 00411, 00413, 00444, 00445). Sono le regole di scarto del SdI, non campi di risposta API.
- `Quantita` → **0 occorrenze**. `PrezzoUnitario` → **0 occorrenze**.

**Aruba NON restituisce le righe come JSON strutturato.** Lezione operativa: il grounding trova la
pagina giusta e sbaglia l'interpretazione. Va sempre riletto il documento.

## Ma il verdetto su Aruba è comunque POSITIVO, e per un motivo migliore

Sezione 9 della doc, "Find Invoices Received" — endpoint verificati:

- `GET /services/invoice/in/findByUsername` (paginato, `page`/`size`, `totalPages`/`totalElements`)
- `GET /services/invoice/in/getByFilename?filename=...&includePdf=true&includeFile=true`
- `GET /services/invoice/in/getZipByFilename`
- `GET /services/invoice/in/{invoiceId}`
- `GET /services/invoice/in/getByIdSdi?idSdi=...`
- `GET /services/invoice/in/getInvoiceWithUnsignedFile` (XML **senza** busta di firma: comodissimo)
- `GET /services/invoice/in/pdd` (pacchetto di conservazione)

Campo di risposta decisivo (citazione letterale dalla tabella "Response fields"):

> `content[].file`  String  **File in Base64 format**

Cioè Aruba consegna **il file XML integrale** (`.xml.p7m`) in base64, più i metadati di testata
(`sender`/`receiver` con `description`, `countryCode`, `vatCode`, `fiscalCode`; `invoiceType`
`FPR12`, `idSdi`, `creationDate`, `invoices[].number`, `invoices[].invoiceDate`).

**Per noi è la forma migliore, non la peggiore.** D-016 fissa l'XML FatturaPA come formato canonico
interno: un provider che ci dà l'XML grezzo è esattamente ciò che serve. Le righe le estrae il
nostro parser, con la nostra semantica, senza passare per l'interpretazione di un terzo. E
`getInvoiceWithUnsignedFile` risparmia lo scarto della busta CAdES.

Auth: Bearer token da `POST /auth/signin` (+ `refresh`). Nessuna query string ammessa per
l'autenticazione (fix 1.3.1).

## Due modalità, e una conta più dell'altra per noi

**PULL (quella che useremo):** `findByUsername` paginato + `getByFilename`. Non richiede alcuna
infrastruttura pubblica. Gira da questo Pi dietro NAT senza esporre niente. ✅

**PUSH (callback):** Aruba invia `createInvoice (POST)` con il campo `invoiceXmlBase64` — la fattura
nel payload, zero polling. Ma richiede che *noi* pubblichiamo un Web Service accreditato su porta
80/443, con `Authorization` a static API-key concordata. IP di origine dei callback da whitelistare:
`46.37.19.5`, `46.37.19.6`, `62.149.180.5`, `62.149.180.6`, `217.61.9.4`. Retry: 10 tentativi ogni
3 ore. **Rimandato:** esporre un endpoint pubblico è una decisione di sicurezza, non una comodità.

## Requisito commerciale — ✅ VERIFICATO su doc primaria (26/08)

Fonte: `fatturazioneelettronica.aruba.it/apidoc/docs.html` e `/apidoc/v2/docs.html`, §1 Introduzione,
frase identica in entrambe le versioni:

> "I Web Services della Fatturazione Elettronica di Aruba sono a disposizione delle **utenze Premium**
> o **utenze base a loro collegate mediante delega**."

Quindi: la delega **non crea** il permesso, lo prende in prestito da un'utenza che ce l'ha già.
Base→Base non abilita nulla. Due sole vie: Premium, oppure Base delegata **a una Premium**.

**Il token resta quello dell'utenza Base delegante.** §7.3.5 "Logica di conteggio": *"Se un utente
Base delega un utente Premium e l'invio avviene con il token dell'utente Base, il conteggio viene
attribuito al Tier dell'utente Premium delegato."* → non serve chiedere credenziali a un terzo.
⚠️ La frase è nel capitolo del ciclo **attivo**; per la lettura passive è inferenza coerente, la
conferma la dà `A.sonda()` al primo tentativo.

**Nomi esatti dei permessi API** (§14 Specifica callback): *"Le utenze connesse in delega ad account
Premium, che hanno a questa concesso i permessi **"Web Service Ciclo Attivo"** e **"Web Service Ciclo
Passivo"**…"*. A noi serve il **Passivo**. Nota la direzione: è il Base che concede permessi alla
Premium. Se questi due permessi non compaiono nel pannello del cliente, non c'è Premium a monte.

### ⭐ Multicedenti = onboarding già scritto da Aruba
`GET /auth/multicedenti`, `GET /auth/multicedenteById`, `POST /api/v2/multicedenti/report`:
*"elenco completo dei cedenti dell'utente Premium relativo al token"*, con `parentUsername` =
utenza Premium padre. **Una Premium nostra regge N clienti Base deleganti.** Per un prodotto
rivendibile è LA strada: un login nostro, i clienti restano Base, `tenant_id` già presente dal
giorno zero. L'alternativa (un set di credenziali per cliente da farsi consegnare, custodire e
ruotare) muore al terzo cliente.

**Costo Premium: NON verificato.** Le pagine di listino Aruba in nota rispondono 404
(`aruba.it/fatturazione-elettronica*.aspx`, `guide.aruba.it/fatturazione-elettronica*`). Non
scrivere una cifra al cliente: la chiede lui ad Aruba insieme all'abilitazione. Info commerciali
Aruba PEC: **0575 05077**.

## Supervisore360 — ❌ NON è la scorciatoia (verificato 26/08)

Ipotesi di Walter: il commercialista è Base ma con **Supervisore360** (gratuito) potrebbe fornire le
API. **Falso, per quanto documentato.** Fonti lette in prima persona:
`guide.arubabusiness.it/supervisore360/caratteristiche-del-servizio-supervisore360`,
`guide.pec.it/supervisore360/faq/deleghe-fatturazione-elettronica.aspx`,
`guide.pec.it/supervisore360/deleghe-commercialista`, `pec.it/supervisore360.aspx`.

1. **È un pannello web, non un tier.** *"gestire da un'unica interfaccia WEB per conto dei loro
   clienti"*. Elenco chiuso dei permessi delegabili: **lettura** (sempre attivo),
   **creazione/modifica fatture**, **modifica banche**, **invio fatture**, **gestione configurazione
   del servizio**. Non c'è "Web Service Ciclo Passivo": esattamente il permesso che serve a noi.
2. **La direzione è opposta alla nostra.** Supervisore360 dà al *commercialista* accesso al pannello
   del *cliente*. Non aggiunge potenza al token del cliente — che è ciò che ci serve.
3. **Le due doc non si toccano mai:** "Supervisore360" compare **0 volte** nella doc API (v1 e v2);
   "web service" compare **0 volte** nelle guide Supervisore360. Due prodotti disgiunti.
4. **Da dove nasce l'equivoco (plausibile):** *"I commercialisti che avevano attivo il servizio
   Fatturazione Elettronica per Commercialisti **passano a Supervisore360**"*. Il vecchio account
   "per Commercialisti" era multi-cliente, e chi ne parla online lo confonde con il multicedenti
   Premium. Sono cose diverse.

⚠️ Onestà sulla forza della prova: Aruba **non scrive** da nessuna parte "Supervisore360 non dà le
API". È argomento dal silenzio + elenco chiuso dei permessi. Prova definitiva a costo zero: nel
pannello del cliente, alla voce delega/permessi, **c'è o non c'è "Web Service Ciclo Passivo"**.

## TeamSystem / TS Digital Invoice — parzialmente sbloccato

Esistono pagine prodotto dedicate alle API (`teamsystem.com/store/ts-digital-invoice/funzionalita/api/`)
e risulta la possibilità di configurare **callback per le "fatture fornitore"** ricevendo l'oggetto
fattura su un URL. Il download XML delle passive esiste dal pannello. **Ma la doc tecnica completa
non è pubblica**: TeamSystem la fornisce su richiesta in fase di integrazione. Status: **plausibile,
non verificabile dall'esterno.** Se Meduza è su TeamSystem, si apre un ticket commerciale.

## Classifica aggiornata (chi dà l'XML delle passive)

1. **Aruba** — XML base64 via pull, doc pubblica completa, nessun endpoint da esporre. Se il cliente
   è già qui, è la strada a minor frizione in assoluto: **zero modifiche presso l'AdE**.
2. **Openapi.it** — XML + righe già parsate in JSON, listino pubblico, sandbox gratis. Migliore per
   il multi-tenant e per sviluppare adesso senza il cliente.
3. **A-Cube** — XML nel payload del webhook, ottimo tecnicamente, listino da negoziare.
4. **Fatture in Cloud** — righe solo dopo registrazione manuale, nessun XML per le passive. Il più
   facile da avviare, il più fragile su cui costruire.
5. **TeamSystem** — probabile ma non documentato pubblicamente.
6. **Zucchetti** — nessuna prova pubblica trovata. Resta **non verificato**.
