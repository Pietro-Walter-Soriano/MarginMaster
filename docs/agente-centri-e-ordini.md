# Agente MarginMaster — centri di ricavo, liste, ordini e consegne (D-191)

Cosa deve poter fare l'agente da chat, come lo fa, e dove deve fermarsi a chiedere conferma.
Questo file sta nel repo perché è la specifica; **gli strumenti e le istruzioni dell'agente stanno sul Pi, fuori da git**
(`~/.openclaw/marginmaster/…`) e li installa l'agente di Walter (D-166): io non ho accesso e non li tocco.

## Come l'agente parla con il gestionale

Stesse API del sito, stessa autorizzazione (D-147): header `x-mdz-bot` (chiave `MEDUZA_BOT_KEY`) e `x-mdz-telegram`
(il codice Telegram di chi scrive, passato da OpenClaw: l'agente non può sceglierlo). Il permesso è **uno solo**,
`reparti`, per tutta la sezione: chi ce l'ha può leggere e scrivere tutto qui sotto. Chi non ce l'ha riceve 403 e
l'agente deve dirlo («non hai accesso ai centri di ricavo») senza provare altre strade.

Ogni scrittura lascia la riga nel registro modifiche con `fonte = chat`.

| Rotta | Uso |
|---|---|
| `GET /api/reparti` | centri, regole di divisione, divisioni per prodotto, budget, consegne e ordini (righe piatte) |
| `POST /api/reparti` | `reparto`, `regola`, `articolo`, `budget` |
| `GET /api/ordini` | numeri dei fornitori, lista della spesa, ordini aperti e ultimi conclusi, con le loro consegne |
| `POST /api/ordini` | `contatto`, `riga-aggiungi`, `riga-modifica`, `riga-togli`, `ordine-crea`, `ordine-testo`, `ordine-inviato`, `ordine-chiudi`, `ordine-riapri`, `ordine-elimina`, `consegna`, `consegna-elimina` |

Il formato esatto dei corpi è nei commenti in testa a `api/_rotte/reparti.js` e `api/_rotte/ordini.js`.

## Cosa deve saper fare (frasi tipo → chiamata)

**Lista della spesa** (nessuna conferma: è un carrello, si corregge)
- «Aggiungi 20 farine alla lista pizzeria» → `riga-aggiungi` (centro = Pizzeria; prodotto e fornitore: vedi sotto)
- «Togli i pelati dalla lista della cucina» → `riga-togli`
- «Quanto ho in lista per la braceria?» / «Cosa c'è da ordinare a Rossi?» → `GET /api/ordini`, `lista`
- «Cosa devo riordinare?» → l'agente NON ha un calcolo suo: legge `GET /api/ordini` e `GET /api/reparti` e propone ciò che
  la pagina «Ordini e consegne» mostra come suggerito (ritmo d'acquisto). Lo dice sempre come **stima**, mai «sottoscorta».

**Ordini** (conferma esplicita prima di creare l'ordine; l'agente NON invia nulla da solo)
- «Prepara l'ordine per Rossi» → mostra il riepilogo («20 pelati: 10 pizzeria + 10 cucina, 12 passata») e chiede
  «Creo l'ordine?». Alla conferma: `ordine-crea` con `fornitore` e `testo` (messaggio al fornitore, vedi sotto).
- poi dà il **link WhatsApp già pronto** (`https://wa.me/<numero>?text=<testo>`) e dice «Aprilo e premi invia».
  Non dice mai «inviato». Quando la persona scrive «l'ho mandato» → `ordine-inviato` con `inviato: true`.
- «Salva il numero di Rossi: 333 123 4567» → `contatto`. Senza numero l'agente lo chiede e lo salva, poi prosegue.

**Consegne** (conferma esplicita prima di registrare: cambia a chi va la spesa)
- «Sono arrivati 15 pelati invece di 20» → legge l'ordine aperto di quel fornitore, propone la divisione **in proporzione
  a quanto ordinato da ogni centro** («7,5 alla pizzeria e 7,5 alla cucina»), chiede «Registro la consegna?» e alla conferma
  manda `consegna`. Se la persona corregge («5 pizzeria, 10 cucina») usa quei numeri.
- «È arrivato tutto» → `consegna` con le quantità ordinate, per centro.
- «Il resto non arriva» → `ordine-chiudi` (con il motivo, se lo dice).
- Merce non ordinata → riga senza `ordine_riga`, con `descrizione`, `unita`, centro e quantità.
- «Cosa manca dall'ordine di Rossi?» → `GET /api/ordini`: per ogni prodotto ordinato, arrivato, mancante.

**Centri e budget** (conferma per tutto ciò che cambia a chi va la spesa o il budget)
- «Dividi tutta la carne alla braceria» → `regola` (livello `categoria`, voce `Carne`, quote `[{reparto, quota: 100}]`)
- «Il pelato è 60% pizzeria e 40% cucina» → `articolo` (serve la coppia descrizione + fornitore **come in fattura**)
- «Budget della pizzeria 4.000 € al mese» → `budget` (modo `euro`); «farina +5%» → `var_pct`; «farina il 30% del budget
  della pizzeria» → `quota_pct`.
- «Quanto ha speso la braceria questo mese?» / «Siamo nel budget?» → l'agente legge `GET /api/reparti` e **non rifà i
  calcoli a mano**: la divisione della spesa è fatta dal browser (cascata consegna › ordine › scelta a mano › abitudine ›
  regola › non ripartito). Per questo l'agente deve **rimandare alla pagina «Centri di ricavo»** per i numeri, oppure usare
  uno script di calcolo che importa `src/reparti_calc.js` e replica la cascata. Finché non c'è, dichiara di non avere il
  numero e indica la pagina: non inventa cifre.

## Regole fisse (non negoziabili)

1. **Mai inviare un messaggio al fornitore.** Il gestionale non spedisce (D-108) e la scelta del cliente è «manuale»: l'agente
   dà il link `wa.me`, la persona preme invia. Nessuna sessione WhatsApp non ufficiale.
2. **Conferma prima di scrivere** ciò che non si corregge con un tocco: creare un ordine, registrare una consegna, chiudere
   un ordine, dividere una categoria o un prodotto, scrivere un budget. La lista della spesa è l'eccezione.
3. **Prodotto e fornitore sempre come in fattura.** Per aggiungere un prodotto alla lista l'agente deve scegliere fra quelli
   realmente comprati (stessa lista della pagina); se ce ne sono più di uno simili chiede quale. Non inventa descrizioni.
4. **Quantità sempre numeri maggiori di zero.** Una quantità a zero toglie la riga: lo dice.
5. **Non dice «sottoscorta» e non dice «giacenza».** Non esistono: manca la cassa. Dice «di solito lo riordini ogni N giorni».
6. **Una divisione somma sempre 100.** Se la persona dice 60/30 l'agente lo segnala e chiede il resto, non arrotonda.
7. **Chi valida la consegna non vede i prezzi.** L'agente, nel riepilogo di una consegna, non cita importi.
8. **Se l'API risponde 403, 503 o `schema_ok: false`** lo riferisce com'è: «non hai il permesso» / «gli ordini non sono ancora
   attivi sul database». Non ritenta con altri mezzi.

## Il messaggio al fornitore

Lo stesso che compone la pagina (`MEDUZA_REPCALC.messaggioOrdine`):

```
Buongiorno Rossi srl,
vorremmo ordinare:

1. POMODORO PELATO — 20 CT
2. PASSATA — 12 CT

Grazie, Meduza Pizza Grill & Club
```

I prodotti dei vari centri sono **sommati** (10 + 10 = 20): al fornitore non interessa chi ha chiesto cosa. Il numero per
`wa.me` si normalizza così: solo cifre; un numero scritto all'italiano (3xx… o 0xx…) prende il prefisso 39; con `+` o `00`
resta com'è.

## Cosa serve installare sul Pi (lo fa l'agente di Walter)

- uno strumento `mm-ordini` (GET/POST su `/api/ordini`) e uno `mm-centri` (GET/POST su `/api/reparti`), sul modello di
  `mm-collega`: leggono `MEDUZA_BOT_KEY` e il codice Telegram da dove già li leggono gli altri strumenti;
- le istruzioni di questo file nelle istruzioni dell'agente **di chi ha il permesso `reparti`** (non nell'entry con pieno
  dominio di Walter da copiare per i nuovi utenti, vedi `enable-user.md` e D-166);
- il caso «cosa manca / quanto ha speso» richiede lo script di calcolo di cui sopra, **non ancora scritto**: è l'unico pezzo
  della richiesta «tutto anche dall'agente» che oggi rimanda alla pagina.
