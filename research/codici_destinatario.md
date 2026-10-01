# Codici destinatario SdI → provider

**Perché questo file esiste.** Intuizione di Walter (25/8/2026, vocale): i dati sull'Airtable del
cliente *esistevano*, quindi qualcuno li prendeva da qualche parte. Non serve chiedere al cliente il
nome del provider: **si deduce**.

## Il meccanismo

Ogni fattura elettronica ricevuta contiene nel blocco `1.1 DatiTrasmissione` il campo:

```xml
<CodiceDestinatario>XXXXXXX</CodiceDestinatario>
```

7 caratteri alfanumerici. È **l'indirizzo telematico** registrato presso l'AdE, e ogni provider
accreditato SDICoop ha il **suo** codice. Quindi:

> Il codice destinatario su una qualsiasi fattura passiva di Meduza **identifica univocamente il
> provider** attraverso cui le fatture entrano.

Non è un'inferenza: è il campo che il SdI usa per decidere dove consegnare.

### Dove si legge, in ordine di facilità
1. **Un solo XML** di una qualsiasi fattura fornitore (anche vecchia) → tag `CodiceDestinatario`
2. **PDF di cortesia** di una fattura ricevuta: molti fogli di stile lo stampano
3. Portale **Fatture e Corrispettivi** → "Registrazione dell'indirizzo telematico" (lo vede il
   cliente o il commercialista, non noi)
4. Se l'Airtable conservava un campo tipo `codice_sdi`/`destinatario`, è già lì

⚠️ Attenzione a un dettaglio che si scambia facilmente: sulle fatture **emesse** da Meduza il
`CodiceDestinatario` è quello **del cliente**. Serve quello sulle fatture **ricevute**, dove il
destinatario è Meduza.

## Tabella verificata (207 codici estratti)

Fonti incrociate: softwaresemplice.it, ilmiogestionale.com, marcopa84.it (+ conferma diretta su
guide.aruba.it per KRRH6B9). Estrazione automatica delle coppie codice↔nome, poi deduplica.

### I candidati che contano per noi

- `KRRH6B9` → **Aruba** ✅ *(confermato su guide.aruba.it)* — scenario migliore: doc pubblica, XML
  base64 in pull, zero modifiche presso AdE
- `M5UXCR1` → **Fatture in Cloud by TeamSystem** / Agyo — scenario coerente con la ricostruzione
  Airtable (§ `airtable_pipeline.md`)
- `HUE516M` → **Agyo** (TeamSystem)
- `KUPCRMI` → **Agyo**
- `SUBM70N` → **Zucchetti**
- `XL13LG4` → **Infocert**
- `W7YVJK9` → **Wolters Kluwer**
- `USA39RA` → **Day Ristoservice** ← *rilevante: fornitore di servizi al settore ristorazione*
- `BA6ET11` → Buffetti
- `5RUO82D` → Passepartout (Fattura PA)
- `USAL8PV` → Sistemi
- `MZO2A0U` → Credemtel (gruppo Banca Credem)
- `RWB54P8` → Intesa Sanpaolo
- `T9K4ZHO` → Datev Koinos
- `X2PH38J` → Bluenext
- `3G3OPYL` / `M5ITOJA` → Var Group
- `P62QHVQ` → SEAC
- `SZLUBAI` → Fattura24
- `PZIJH2V` → Register
- `G7Q6SPJ` → Entaksi
- `E06UCUD` → Unimatica
- `66OZKW1` → InfoCamere
- `A4707H7` → ARXivar / Abletech
- `XWJKNZD` → Faber System
- `QULXG4S` → FattureGB
- `W4KYJ8V` → Metodo
- `O8L2VB7` / `OLCJ82K` → Olivetti
- `ZCK6XHR` → Savino Solution
- `URSWIEX` → Digithera
- `TRTSWMZ` → Trust Technologies
- `LX4UQQ5` → Liberty Commerce / Trust Technology
- `MRCC2DY` → Memory
- `MJ1OYNU` → Ifin Sistemi
- `MJEGRSK` → Edok / Nebu
- `SKUA8Y6` → Italsoft
- `N3HJJJI` → Gespac
- `QD4YHQC` → Net4market
- `RN5Y3PI` → Federfarma · `QLDR2VY` → Profarma · `3RB98ZT` → Studiofarma *(farmacie)*
- `B66HAMY` → Confartigianato · `6RB0OU9` → CIA · `5W4A8J1` → Coldiretti *(associazioni)*

### Casi particolari
- `0000000` (sette zeri) → il cliente **non** ha registrato un indirizzo telematico: le fatture
  restano solo nell'area riservata AdE. Se troviamo questo, **non esiste nessun provider** e la
  ricostruzione Airtable va rivista da zero.
- `XXXXXXX` → fattura verso soggetto estero.
- PEC al posto del codice → il campo `CodiceDestinatario` vale `0000000` e viene compilato
  `PECDestinatario`. Anche questo è un'informazione: il tubo era una casella PEC, e un parser XML da
  PEC è uno degli scenari alternativi già annotati.

## ⚠️ Trappola nella tabella: codici quasi identici

L'estrazione ha fatto emergere gruppi che differiscono per **un solo carattere**. Sono errori di
trascrizione che circolano nelle liste online, e uno sbaglio qui **fa perdere le fatture**:

- `KRRH6B9` (Aruba) vs `KRRH689` vs `KRRH6BG` vs `KRRHOB9`
- `M5UXCR1` (FIC/TeamSystem) vs `M5UXCRA` vs `MSUXCR1` (K Link Solutions!)
- `MZO2A0U` (Credemtel, con **zero**) vs `MZO2AOU` (con **O**)
- `W7YVJK9` (Wolters Kluwer) vs `W7YUJK9` / `W7YV5K9` / `W7YVTK9` / `W7YWJK9`
- `SUBM70N` (Zucchetti) vs `SUBM70W` / `SUMN70N`
- `TRS30H9` vs `TRS3OH9` (Ksg) — 0 vs O
- `USAL8PD` vs `USAL8PV` (Sistemi)
- `WP75E2Q` / `WP76E2Q` / `WP7SE2Q` (ARCHIVIA.ONLINE)
- `P62QHVQ` (SEAC) vs `O62QHVQ`
- `U0UWT4Y` vs `UOUWT4Y`

**Regola operativa:** il codice si legge **dall'XML**, mai copiato da una lista o dettato a voce.
`0`/`O` e `1`/`I` sono indistinguibili in troppi caratteri. La tabella qui sopra serve a **leggere**
un codice trovato, **non** a scriverne uno.

## Cosa NON dice il codice destinatario

- Non dice se quel provider espone le **righe** via API → per quello vale la classifica in
  `provider_sdi.md`
- Non dice quale **piano** ha il cliente (Aruba: web service su Premium *oppure* Base + delega)
- Non dà accesso a niente: è un indirizzo pubblico, non una credenziale
- Non recupera lo **storico**: vale per il flusso, non per l'archivio (vedi `ade_canali_fatture.md`)

## Conseguenza sul blocco n.1

La domanda al cliente si trasforma, e in meglio: da *"come si chiama il programma?"* (domanda
tecnica, risposta incerta, richiede che qualcuno sappia) a **"mandaci il file XML di una fattura
fornitore qualsiasi"** (richiesta materiale, verificabile da noi, zero margine di errore).

Bonus: quello stesso XML è il primo **file reale** su cui far girare `src/fatturapa.js`, che finora
ha visto solo XML scritti da me e i 6 esempi dell'Agenzia.

Un file chiude due blocchi.

---

# ESITO — 25/8/2026 16:32: il codice è `0000000`

Walter ha mandato la **foto di una fattura reale**. Non l'XML, ma bastava: nel piè di pagina delle
righe c'è stampato letteralmente

```
(**) LA FATTURA E' INVIATA AL SDI E SARA' DISPONIBILE AL CLIENTE SECONDO LE MODALITA'
     PREVISTE DAL PROVVEDIMENTO N. 89757 DEL 30/04/2018
SDI : 0000000
```

**`0000000` = sette zeri. Nessun indirizzo telematico registrato. Nessun PEC destinatario.**

## Cosa significa, senza ammorbidirlo

Meduza **non ha (non aveva) un provider SdI di ricezione.** Le fatture passive finiscono
**solo nell'area riservata dell'Agenzia** (Fatture e Corrispettivi). Il "tubo" che cercavo da due
giorni **non esiste**.

→ **L'ipotesi della pipeline in `airtable_pipeline.md` (`SdI → Fatture in Cloud → umano → Zapier →
Airtable`) cade nel primo anello.** Non passava da Fatture in Cloud via SdI: nessun codice
destinatario lo avrebbe permesso.

## La sorgente vera dell'Airtable, ricostruita da questo documento

La fattura è una **FATT.ACC.** (fattura accompagnatoria): arriva **su carta, col furgone**, insieme
alla merce — ha `DATA PARTENZA 22/08/2025`, `ORA PARTENZA 04:00`, il luogo di carico e i lotti.
Contiene **tutto** ciò che serviva all'Airtable: descrizione, quantità, prezzo unitario, importo,
aliquota.

**Conclusione più probabile: qualcuno digitava dalla carta.** Non da un'API, non da un export. È
coerente con l'unico dato certo che avevamo (righe + colonna categoria assegnata a mano) e spiega
perché la categoria non esiste in nessun tracciato: **era un giudizio umano**.

## Conseguenze operative

1. **Niente adapter provider "esistente" da scrivere.** Non c'è nulla a cui attaccarsi oggi.
2. Per il **futuro** serve una **scelta**, non una scoperta: registrare un indirizzo telematico presso
   l'AdE (= scegliere un provider) e dare a Meduza il codice destinatario. Questo **sblocca il flusso
   in avanti** e va fatto presto: ogni giorno senza registrazione è un giorno di fatture che restano
   solo sul portale.
3. Per lo **storico**: unica via i **download massivi** da F&C (finestra 2 anni → **2024 scade il
   31/12/2026**), con l'ok del commercialista sulla presa visione. Confermato che è l'unico canale.
4. **Vantaggio inatteso:** non essendoci un provider in uso, **non c'è nessun codice destinatario da
   cambiare** → cade il rischio "cambiando provider si perdono le fatture" (il blocco che mi faceva
   frenare). La scelta del provider diventa **libera e tecnica**: vince il migliore, cioè quello che
   restituisce l'XML in pull. Classifica in `provider_sdi.md` → Aruba / Openapi.it.

## ⚠️ Riserva metodologica

`SDI : 0000000` è stampato dal sistema **del fornitore** (DAC). È il valore che *DAC* ha in anagrafica
per Meduza e che ha trasmesso al SdI. È prova forte, non assoluta: se Meduza avesse registrato
l'indirizzo telematico presso l'AdE **dopo** che DAC ha caricato l'anagrafica, il SdI avrebbe
recapitato al provider comunque (la registrazione presso l'AdE **vince** sul codice indicato in
fattura). Verifica definitiva in due modi, entrambi rapidi:
- il **file XML** della stessa fattura, oppure
- F&C → *"Registrazione dell'indirizzo telematico"*: dice se c'è un codice attivo (lo vede il cliente
  o il commercialista).

Fino ad allora la conclusione resta: **nessun provider, si digitava dalla carta.**

---

## AGGIORNAMENTO 2026-08-25 17:00 — la riserva sopra ha vinto, la conclusione era sbagliata

Walter conferma che **quando usavano Airtable il processo era AUTOMATICO**. Con fornitori che scrivono
`0000000` in anagrafica, flusso automatico verso un provider è possibile **solo** se esiste un indirizzo
telematico registrato presso l'AdE — che recapita *"indipendentemente dalle opzioni di compilazione del
CodiceDestinatario"* (vedi `ade_canali_fatture.md` §canale accreditato).

Quindi la frase finale del paragrafo precedente — *"nessun provider, si digitava dalla carta"* — è
**ritirata**. `0000000` su carta DAC prova solo l'anagrafica di DAC. Verifica definitiva: XML reale,
oppure F&C → *Registrazione dell'indirizzo telematico*.

Corollario a verbale: **fattura accompagnatoria cartacea ≠ assenza di FE**. Il foglio col furgone
accompagna la merce; la FE B2B passa dal SdI per conto suo.

## Nuovo codice verificato

- `PIC7CPS` → **Openapi.it** — dichiarato sulla pagina prodotto `openapi.it/prodotti/fatturazione-elettronica`
  e nella descrizione di `POST /IT-configurations` della spec OAS3 `invoice.openapi.json` (contato: 3
  occorrenze). Va registrato presso l'AdE per ricevere le passive tramite loro.
