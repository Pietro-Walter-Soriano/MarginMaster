# Gestionale Meduza — Parte 1, Controllo di gestione

Gestionale e cruscotto di controllo per un ristorante/lido con **6 centri di lavoro**
(ristorante, pizzeria, lido, feste, DJ set, bar). Nato su un cliente singolo, progettato
come **prodotto multi-tenant dal giorno zero**: ogni tabella nasce con `tenant_id`,
nessuna scorciatoia "poi lo generalizziamo".

Perimetro: **solo controllo di gestione**. Marketing e HACCP sono fuori.

---

## Com'è fatto

```
src/            sorgenti dell'applicazione (concatenati da scripts/seed.py)
  app.js        modello dati (M)
  views1..3.js  viste (V)
  cockpit.js    cruscotto a 4 quadranti
  match.js      motore di classificazione fatture → conti/referenze (UMD: Node + browser)
  fatturapa.js  parser XML FatturaPA (FPR12)
  aruba.js      client di sola lettura per i Web Service Aruba (ciclo passivo)
  cruscotto.html  shell della pagina

scripts/        build, test, sonde
  seed.py            genera i dati sintetici e concatena src/ nel file unico
  geometry.js        controlli di layout
  probe_cockpit.js   controlli sul cruscotto
  smoke.js           13 tab x 6 periodi
  check_recon.js     riconciliazione contabile
  check_match.js     91 asserzioni sul motore di classificazione
  check_dati.js      23 asserzioni su /api/dati (gate, gzip, fonte dichiarata)
  check_freschezza.js  il cartello "dati non aggiornati" reso in jsdom, non grepputo
  gen_fatture_aruba.js  genera XML FatturaPA realistici + verità a terra
  bench_aruba.js        banco di prova del motore sul corpus generato
  aruba_client.js       client OIDC direct grant (rotta 1 di ingestione)
  aruba_probe.js        sonda del pannello web (rotta 3, fallback)
  sdi_fetch.py          adapter provider SDI (sandbox)

config/
  conti.json      piano dei conti + fonte dichiarata per ogni voce
  tassonomia.json referenze merce, alias, token obbligatori/esclusi
```

L'MVP dimostrativo è un **file HTML singolo** (~1,9 MB): doppio click, zero server,
zero rete. Vincolo di progetto: su `file://` la `fetch()` è bloccata, quindi i dati
sono inlinati nel bundle.

## Build e test

```bash
python3 scripts/seed.py && node scripts/geometry.js && node scripts/probe_cockpit.js \
  && node scripts/smoke.js && node scripts/check_recon.js && node scripts/check_match.js
```

> Su Windows l'eseguibile si chiama **`python`**, non `python3`: la riga qui sopra copiata
> alla lettera risponde *"Python was not found"*. Non serve altro — dal 17/09 `seed.py`
> dichiara `encoding="utf-8"` su ogni lettura e scrittura, quindi non vuole piu' `PYTHONUTF8=1`
> davanti (prima moriva con `UnicodeDecodeError: 'charmap' codec` alla lettura del template).

Tutti gli stadi devono passare: `GEOMETRIA OK` · `COCKPIT OK` · `SMOKE OK` ·
`RICONCILIAZIONE OK` · `MATCH OK`. I conteggi (tab, periodi, asserzioni) **non** si
riportano qui: un numero fisso in un file sempre letto invecchia in silenzio e la volta
dopo si legge come uno stato attuale. Erano rimasti a `6 periodi` e `91 asserzioni`
quando le misure di oggi dicono 7 e 112. Il numero vero lo stampa il test.

Banco di prova del classificatore:

```bash
node scripts/bench_aruba.js [--griglia] [--persi]
```

120 fatture XML generate con seed fisso (corpus identico a ogni run), 484 righe,
267 descrizioni distinte, 8 deformazioni reali dei nomi prodotto più decoy.
Esito corrente: **0 errori gravi, richiamo 96,1%, precisione 100%**.

## Ingestione fatture

Le fatture passive arrivano come **XML FatturaPA dal provider SDI del cliente**, non da
scraping e non dalle API dell'Agenzia delle Entrate (che servono solo a verificare
CF/P.IVA). Quattro rotte, in ordine di preferenza:

1. **Client JSON su OIDC direct grant** — `scripts/aruba_client.js`. Nessun browser,
   token Bearer, ~200 ms per chiamata, non si rompe ai deploy del frontend.
2. **Ibrida** — un login interattivo, token intercettato, poi JSON con refresh.
3. **Scraping DOM** — solo se il download non è raggiungibile via API. La più fragile.
4. **Export ZIP manuale** — rete di sicurezza, sempre valida.

Il filtro è sempre sulla **data di ricezione**, mai sulla data documento, con finestra
mobile ≥ 30 giorni e dedup per `IdSdI`/filename: una fattura differita su DDT può
comparire settimane dopo l'operazione, e un filtro "da ieri" la perderebbe restando verde.

## Principi non negoziabili

- **Mai un numero che finge una fonte.** Se il dato non c'è si scrive `n/d`.
- **Un falso positivo è peggio di nessun match.** Ogni riga dubbia va in coda con il
  motivo in italiano, ordinata per euro.
- **Una sola fonte dichiarata per voce di costo**, altrimenti lo stesso euro entra due
  volte e i test restano verdi.
- **Multi-tenant dal giorno zero.**
- **L'ispezione visiva propone, la misura decide.**

## Sicurezza

Nessuna credenziale, nessun token e nessun dato fiscale reale è in questo repository:
`data/` e ogni `*.xml` fuori dai fixture sono esclusi da git. I client dei provider fanno
**solo GET** e non espongono endpoint di invio, accettazione o cancellazione.

## Demo online (Vercel)

    node scripts/web_guscio.js     # dist/ -> private/cruscotto.html: il GUSCIO, senza dati
    node scripts/check_web.js      # asserzioni sull'accesso
    node scripts/check_dati.js     # /api/dati: cookie, gzip, fonte, finestre ammesse
    node scripts/check_freschezza.js   # l'avviso "dati vecchi" compare davvero (jsdom)
    node scripts/web_hash.js --genera   # genera utente/password/segreto per Vercel
    bash  scripts/pubblica.sh      # deploy del CODICE (i dati passano da sync.js)

Architettura: `api/gate.js` e' l'**unico** ingresso (login, logout, cruscotto).
`vercel.json` instrada ogni percorso verso il gate. L'HTML sta in `private/`,
**fuori dalla web root**: non esiste una cartella `public/`, perche' Vercel
servirebbe lo statico prima di eseguire la funzione.

**I dati non sono piu' dentro l'HTML** (D-035): il guscio arriva vuoto e chiede
`GET /api/dati?finestra=…`, che legge `payload_cache` su Neon. Cambiare i dati non
richiede un deploy: `node scripts/sync.js --url="$DATABASE_URL_UNPOOLED"`. Il deploy
serve solo quando cambia il codice. `scripts/web_build.js` resta la rotta
**single-file** (dati cotti nell'HTML): utile offline, non e' la rotta di produzione.

Variabili richieste (nessun default: se mancano, la demo risponde 503):

| variabile | cosa |
|---|---|
| `MEDUZA_USER` | nome utente |
| `MEDUZA_PASS_HASH` | scrypt con salt, mai la password in chiaro |
| `MEDUZA_COOKIE_SECRET` | >=32 char; cambiarlo chiude tutte le sessioni |

| `DATABASE_URL` | Neon via pooler, letta da `api/_lib/db.js` |

`scripts/web_build.js` (rotta single-file) rifiuta di copiare un HTML con P.IVA fuori
dalla whitelist del generatore o con marcatori di provenienza reale: con dati veri il
build si rompe di proposito, perche' a quel punto serve un backend con auth per tenant
(D-022). Quel backend adesso esiste ed e' la rotta servita da database: la guardia
"fonte dichiarata o niente" vive in `sync.js` (scrittura) e in `api/dati.js` (lettura).
