# Openapi.it — API "Invoice" (2026): fatture + CORRISPETTIVI
Verificato in prima persona il 2026-08-25. Fonti scaricate e contate, non sintesi di grounding.

## Fonti primarie
- `https://openapi.it/prodotti/fatturazione-elettronica` (pagina prodotto, HTTP 200)
- `https://console.openapi.com/oas/it/invoice.openapi.json` → **297.207 B, 29 paths**, `info.version 1.1.1`,
  servers `https://invoice.openapi.com` + `https://test.invoice.openapi.com`
- `https://console.openapi.com/oas/it/sdi.openapi.json` → 195.345 B, 17 paths (**servizio precedente**, quello
  già analizzato in `provider_sdi.md`: JSON con `DettaglioLinee` 1:1)
- Listino: `https://console.openapi.com/apis/invoice/pricing` (HTTP 200, pubblico, senza login)
- `receipts.openapi.json` → **404**: gli scontrini non sono un servizio separato, stanno dentro `Invoice`.

⚠️ Due spec coesistono: **`sdi`** (vecchio, righe già in JSON) e **`invoice`** (nuovo, XML originale +
corrispettivi). Non sono lo stesso prodotto. Da chiarire con il vendor quale resta supportato.

## La notizia: i CORRISPETTIVI sono nella stessa API
`POST /IT-e-receipts` — *"Crea una nuova ricevuta elettronica (Corrispettivo)"*, emessa tramite
**Store (PEM)** e **registratore di cassa** registrati nella configurazione.
`GET /IT-e-receipts` con filtri `store_id`, `cr_id`, `cashier_id`, `document_date`, `status`, `type`.
`GET /IT-e-receipts/{id}/returnable-items` per i resi.

### `EReceiptItem` — è il tracciato che serve al food cost
Campi obbligatori: `quantity`, `description`, `unit_price` (lordo IVA, 2 decimali).
Altri: `type` (`goods|service`), `vat_rate_code` (enum aliquote + N1..N6), `discount`, `surcharge`,
`prepaid_or_voucher`, `complimentary` (omaggio), `simplified_vat_allocation` (ventilazione IVA).

### `POSTEReceipt` — pagamenti separati per tipo
`cash_payment_amount`, `electronic_payment_amount`, **`ticket_restaurant_payment_amount` +
`ticket_restaurant_quantity`**, `services_uncollected_amount`, `goods_uncollected_amount`,
`rounding_up` (DL 50/2017, solo se contanti unico mezzo).
`store_id` / `cr_id` / `cashier_id` con controllo di proprietà (403 se non autorizzato).

**Perché conta:** riga con quantità + descrizione + prezzo + cassiere + punto vendita è **esattamente**
ciò che manca per D3 (coperti, scontrino medio, mix referenze, performance camerieri) e per gli
**scarichi** di D1 (food cost). `ticket_restaurant_*` separato è dato che in un lido serve davvero.
`cashier_id` = M9. `store_id` = i 6 centri di lavoro, se mappati su store diversi.

## ⚠️ Il ribaltamento architetturale, ed è il punto che decide tutto
Questi endpoint sono **POST: emettono**. Non leggono da un POS esistente.
Usarli significa che **il gestionale diventa il registratore di cassa** (modello PEM/PEL:
il PEM è l'app di vendita, il PEL firma e trasmette all'AdE). Non è più "leggere dati";
è **assumersi la responsabilità fiscale dell'emissione dello scontrino**.
Conseguenze da mettere in contratto prima di qualsiasi entusiasmo:
- se il servizio è giù, il locale **non può incassare**
- la soluzione software va **certificata** secondo le specifiche AdE (spec. aggiornate 7/8/2026)
- serve il **collegamento RT/soluzione software ↔ POS di pagamento** (obbligo dal 1/1/2026, servizio web
  attivo dal 5/3/2026)
- responsabilità, assistenza e orari di un ristorante non sono quelli di un gestionale d'ufficio

## ⚠️ Non è disponibile oggi
Dalla doc `POST /IT-configurations`, letterale: `e_receipts` *"attualmente limitato all'**ambiente TEST**"*
e i campi store/cash_register *"sono obbligatori per il **prossimo** nuovo servizio E-RECEIPTS ... che sarà
disponibile **non appena verranno rilasciate le API dell'Agenzia delle Entrate**"*.
⛔ Vale la regola già fissata: **nessuna stima e nessuna data ancorata al rilascio di un servizio AdE.**
In contratto sta come evoluzione, mai come requisito con data.

Nota: `POST /IT-receipts` (**Smart Receipt**) è cosa diversa e **già viva** — ricevuta digitale per
**vendite online** senza RT. Non copre la cassa del locale.

## Fatture passive
`supplier_invoice: true` in configurazione + webhook evento `supplier_invoice`.
`GET /IT-invoices/{id}` con **`Content-Type: application/xml`** → *"restituisce il file XML originale
della fattura"*. È la forma giusta per noi: D-017 (XML FatturaPA canonico) resta intatto, le righe le
estrae `src/fatturapa.js`.
`POST /IT-invoices_import` accetta XML grezzo o base64, dedup su `sdi_id` + chiavi aziendali:
**è la porta d'ingresso per gli ZIP dei download massivi**, se si vuole storico e flusso nello stesso archivio.
`POST /IT-invoices_validate` — validazione struttura, **gratis** 1000/giorno.

### Codice destinatario di Openapi: `PIC7CPS`
Dichiarato sulla pagina prodotto e nella doc: per ricevere le passive va **registrato il loro codice
destinatario presso l'AdE**. Quindi la via Openapi **tocca** la registrazione dell'indirizzo telematico
del cliente — è l'atto che avevo classificato come rischioso. Con `0000000` in giro non c'è nulla da
sovrascrivere, ma resta un atto sull'AdE, non una configurazione nostra.
→ `PIC7CPS` va aggiunto a `research/codici_destinatario.md`.

## Prezzi (pubblici, per singola richiesta, wallet)
A pagamento: `POST /IT-e-receipts` **0,013 → 0,0034** in abbonamento (−73,85%) ·
`POST /IT-invoices` 0,049 → 0,0154 · `POST /IT-invoices_import` 0,049 (nessuno sconto) ·
`POST /IT-receipts` 0,019 → 0,009 · `POST /IT-store` 0,100 (100/giorno gratis) ·
`POST /IT-configurations` 1,00 per azienda (10/giorno gratis) · **IT stores 9,00** · `POST /IT-cashiers` 0,010.
Gratis di fatto (0,001 con free tier): **`GET /IT-invoices` 1000/giorno**, `GET /IT-e-receipts` 1000/giorno,
`GET /IT-receipts` 1440/giorno, `GET`/`PATCH`/`DELETE /IT-configurations` 1440/giorno, `GET /IT-cashiers`.
Nessun canone fisso. Rate limit dichiarato 10.000 req/min.

**Ordine di grandezza per Meduza:** ~40.000 scontrini/anno → 520 €/anno a listino base,
**136 €/anno** in abbonamento. Le letture per il cruscotto **non costano**. È irrisorio rispetto a un RT
per centro di lavoro. Il costo qui non è il prezzo: è la responsabilità fiscale.

## Contorno multi-tenant, e qui è un vantaggio strutturale
`POST /IT-configurations` è **per `fiscal_id`**, con `stores` e `cash_registers` annidati, e
`GET /IT-configurations` elenca tutte le aziende dell'account. Modello 1 account → N partite IVA → N punti
vendita → N casse. **Combacia con il nostro `tenant_id` dal giorno zero.** Se rivendiamo il gestionale,
questa è la forma giusta. Copre anche il caso SERTOURIST/più P.IVA emerso oggi.
Multi-paese presente (FR/DE/WW + `FR-ereporting`): irrilevante per Meduza, non per un prodotto.

## Verdetto
1. **Come provider SDI per le passive: confermato buono**, e ora anche meglio — XML originale in GET,
   import per lo storico, validate gratis, sandbox. Resta la classifica di `provider_sdi.md`, con Aruba
   davanti solo se il cliente **è già lì** (zero atti presso l'AdE).
2. **Come rimpiazzo del POS: strada reale, non oggi, e non è una decisione tecnica.** È un cambio di
   perimetro e di responsabilità che decide **Walter**, non io. Da tenere come opzione documentata,
   non da promettere.
3. **Non cambia il bloccante n.1**: sapere dove arrivano oggi le fatture di Meduza.

## Da fare
- Aggiungere `PIC7CPS` a `codici_destinatario.md`
- Sandbox `test.invoice.openapi.com`: configurazione con `e_receipts: true` + `supplier_invoice: true`,
  emettere un e-receipt finto e verificare se il **GET** restituisce le righe come le ho lette nello schema
- Chiedere al vendor: `sdi` vs `invoice`, quale è supportato; e stato reale della certificazione PEM/PEL
- Verificare in prima persona le specifiche tecniche AdE del 7/8/2026 (soluzione software) prima di
  scrivere una riga su questa strada
