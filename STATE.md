
# MEDUZA — STATE (≤5K, sempre caricato. Riscritto, non appeso)
**Cosa è:** gestionale + cruscotto di controllo per Meduza (Bisceglie). Prodotto **consegnabile e utilizzabile**, multi-tenant dal giorno zero. Solo **Parte 1 — Controllo di gestione**.
> Il *perché* sta in `DECISIONS.md` (74 voci), il perimetro in `SCOPE.md`. Qui sta solo **ciò che serve per ripartire**.

## Stato (2026-09-30)
1. **8.045 fatture fino al 26/09**, scarto DB vs file **0,00 €**. Contratto payload **`baff8b421c63`** → **`614b49c8c3bd`** (D-078, 30/09). Neon sincronizzato il 29/09.
2. **Accessi (D-072) in produzione dal 29/09 15:10.** Tre livelli: LV1 dirigente (tutto + scheda 🔑 Accessi), LV2/LV3 con 5 permessi assegnabili (default in `api/_lib/permessi.js`). Schema su Neon; il gate legge `utente` (login sbagliato → 401, non 503). `check_accessi.js` 157/157 qui (senza DB); l'SQL si prova sul Pi con `check_accessi.js --url=…`.
3. **Cutover accessi del 29/09 a metà:** **Tony NON è su Neon** (non entra, non compare in Accessi; la creazione dal pannello funziona fino al login, D-073): va creato dal pannello dopo il rilascio del D-073. `MEDUZA_PASS_HASH` ruotato in Production e Preview (deploy `16f62c7`, la password nuova entra). **Walter entra sempre con `meduza`** (decisione del 29/09): LV1 fisso, fuori dal pannello, Tony non lo vede né lo revoca. Da dire a Tony. Da confermare: Deployment Protection attiva su Vercel (i deploy vecchi hanno dentro l'hash vecchio).
4. **Notturno:** systemd `meduza-notturno.timer` (03:15, `Persistent=true`, D-061), non crontab. 5 stadi sotto `flock`, esito in `tmp/notturno.stato.json`. Oltre 26 h senza passata riuscita → cartello rosso (soglia su `payload_cache.verificato`, D-060).
5. **Perimetro:** `tenant.piva = IT08411150728`; più di una P.IVA cessionaria ⇒ il sync si ferma. `tenant_id` = **`'meduza'`**.
6. **D-073 in produzione** (password rileggibili solo da `meduza`, Modifica utente). Resta: Walter crea Tony dal pannello.
6b. **D-074 in produzione dal 30/09 12:10** (`b396e26`): tabella `audit` append-only, scritta nella STESSA transazione del dato (`api/_lib/audit.js`). Tracciati: schede, prezzi base/promemoria, utenti, permessi. `GET /api/audit` solo LV1, niente scrittura. UI: firma + "Cosa è cambiato" sulla scheda, colonna Ultima modifica, riquadro Registro in Accessi. `check_audit.js` 28/28 (solo DB locale). **Fix incluso:** `data_prep` letta con `toISOString()` tornava il giorno prima → ogni salvataggio dal form la spostava indietro; ora `isoLocale()` in `_lib/prep.js`. ⚠️ Le schede salvate prima del 30/09 possono avere date sbagliate: da far verificare al cliente.
6c. **D-075 in produzione dal 30/09 17:02** (`ac46739`, provato da Walter): **«Apri fattura»** da Alert prezzi (idSdi «da verificare» e ogni tappa) e dalla scheda di un articolo (elenco fatture sotto il grafico, clic sul punto = fatture del giorno). `/api/fattura` impagina l'**XML originale** (non le nostre righe), «Salva PDF» = stampa del browser, «Scarica XML». Aruba non si chiama mai dal sito (API col PDF = Premium; backend del pannello = rischio per lo scarico notturno; credenziali solo sul Pi). XML in `fattura_documento`, senza il contenuto degli allegati (1.429 PDF di cortesia, ~220 MB, restano sul Pi); li carica `scripts/carica_documenti.js`, ogni notte stadio 2b di `notturno.sh`, non bloccante. Schema e 8.045 documenti su Neon (30/09). Nello stesso giro «Referenze» → «Articoli» (solo testi; già online dal 30/09 15:30). `check_documenti.js` 42/42.
6d. **D-076 (30/09): il cliente inizia a usare il gestionale.** Articoli senza le sezioni vuote degli incassi (tornano col POS); Alert senza i 10 aumenti e senza il confronto per sottocategoria, Confronto a scelta in cima; tutte le sezioni delle due schede chiuse di default (`V._sezApre`, freccia d'accento). I 📄 per tappa sono andati via coi 10 aumenti: in Alert restano su «da verificare».
6e. **D-077 (30/09):** riquadri di Alert rinominati con la «i» (Costo stimato dei rincari · Rincari forti ≥18% · Prezzi anomali · Risparmio stimato dai ribassi); **corretto «Da chiamare» che contava anche i cali ≥18%**. Stesso difetto ancora nel Cruscotto (`alertAlti`) e nella spia del cockpit: da correggere con ok. Merceologia aperta di default; tolto «Come funziona».
6f. **D-078 in produzione dal 30/09 18:56** (`e3a5a78`, riclassifica + sync dal Pi): **23 correzioni di classificazione** come regole (valgono per il futuro), sottocategorie nuove Pesce surgelato e Pasta surgelata. Contratto `614b49c8c3bd`. Per le prossime: push (build fermo) → Pi: pull + `check_merceo` (stadio [3b] sulle descrizioni vere) + `riclassifica` + `sync --url` → redeploy; mai pull senza sync. Aperto: OMBRINA in due regole (fresco e lavorato), decide la posizione.
7. In produzione e documentati in DECISIONS: unità di riferimento (D-064), periodi a calendario e prezzi per UM (D-065), grafico Articoli, ex Referenze (D-066), salvataggi tutto-o-niente con versione e 409 (D-067, `check_acid` 17/17, ora anche col registro), tema chiaro/scuro (D-068), mobile (D-071).

## Come si tocca la produzione
```
node scripts/sync.js --url="$DATABASE_URL_UNPOOLED"   # dati (~50s). SENZA --url va sul DB del Pi!
git push origin main                                  # codice: pubblica da sé (D-051)
```
- **⚠️ `sync.js` nudo scrive sul Postgres LOCALE del Pi**, non su Neon: sembra riuscito e la produzione resta indietro.
- **Classificazione:** `riclassifica.js` → `build_reale.js` → `web_guscio.js` → **`git add api/_lib/contratto.json`** → `sync.js --url=…` → `git push`. Manifest vecchio = build fermo (D-049).
- **Tabelle nuove in `schema.sql`:** prima `sync.js --schema --url=…`, poi il push; altrimenti `check_schema_db` ferma il deploy (resta online la versione prima).
- **Due URL:** `DATABASE_URL` = pooler · `DATABASE_URL_UNPOOLED` = diretta. **Sonda:** `bash scripts/sonda_prod.sh 2 24m`.
- **`check_carico` in locale è rosso per costruzione** (vede `data/` e `tmp/` gitignorati): conta quello che gira nel build.

## Architettura dati
- **Pi = fonte di verità** (XML → `data/reale/`); Neon = copia che serve il web (D-035/036).
- `schema.sql`: `tenant, fattura, riga, correzione, payload_cache, sync_log, prezzi_base, unita_riferimento, preparazione, preparazione_ingrediente, utente, permesso_livello, audit, fattura_documento`. `fattura_documento` = XML originale gzip senza contenuto degli allegati (D-075, cache: si ricarica dal Pi). `utente.segreto` = password cifrata con chiave da `MEDUZA_COOKIE_SECRET` (D-073). Colonne L0 su `riga` = `categoria`/`sottocategoria`.
- **Non rigenerabile (input umano): `correzione`, `prezzi_base`, `unita_riferimento`, `preparazione*`, `utente`, `permesso_livello`, `audit`.**
- `payload_cache`: `generato` = quando sono calcolati i numeri; `verificato` = ultima passata notturna riuscita (D-060).
- Chiave `prezzi_base` = `prodotto|fornitore|unita`. `src/boot.js`: finestra `tutto`, `DATA` è `var`. I giorni di un periodo li conta solo `perGg()` in `src/app.js` (D-065).
- **Permessi:** il controllo è in `A.accesso()` di ogni API; il client nasconde soltanto. *Dati contabili* è un blocco unico perché `/api/dati` dà il payload intero.

## Classificazione (L0) dopo D-062
- La categoria la decide `priorita`, **mai la posizione**; la forma batte l'ingrediente. `check_merceo.js` rimescola con 3 seed: spostare una regola lo fa diventare rosso.
- Niente jolly sotto 5 lettere fuori whitelist; misurare un token sul corpus prima di aggiungerlo. Coda `Non classificato` 5,3%.

## Aperti
- **🔴 `scripts/pubblica.sh` rotto** (exit 127, lo stage non copia `scripts/` e `static/`). La rotta è `git push`. Da riparare o cancellare.
- **Backup:** `backup_correzione.js` salva solo `correzione`. Fuori: `prezzi_base`, `unita_riferimento`, `preparazione*` (HACCP), **`utente` (con `segreto`), `permesso_livello`, `audit`**. `data/backup/` è sullo stesso Pi.
- **Accessi, limiti noti (D-072):** LV2/LV3 non cambiano da soli la password (lo fa il LV1); `?tenant=` ancora accettato da alcune API (rischio solo quando i tenant saranno due); copie hardcoded dell'ordine del bundle senza `views_accessi` in `build_reale.js`, `check_freschezza.js`, `check_tabelle.js`.
- **In attesa di ok:** fix medie con UM miste (Acquisti, Confronto A/B, quantità totale Referenze); fix di `check_periodo.js` (tab per `data-t`).
- **`check_tabelle.js` rosso anche prima del D-074** (Alert: 109 righe a schermo su 400 variazioni). Da indagare.
- **`check_tracciabilita.js` rosso da `dbcadaa`** (cerca `"Tracciabilità"` letterale, il sorgente usa l'escape): check fragile, non è nel build.
- **Base frutta e verdura = minimo del periodo** (D-065/069): fragile, se fa rumore → p10.
- **Unità di riferimento = proposta** (D-064): le eccezioni sono legate al testo della descrizione; rimedio vero = codice articolo FatturaPA.
- **Tracciabilità Passo 2** (magazzino FIFO per lotto): bloccato su POS (D3) e ricette (D1).
- `check_prezzi_base.js`: 2 anomalie (CREMA, OLIVE: basi sbagliate) — dati UI, non codice.
- L2 referenze 1,4% match sbagliati · copertura gruppi MATERIALI 39,7% / ALTRO 57,6% · `check_contratto.js` senza timeout · `tmp/gen_gruppi.js` da promuovere o cancellare.

## Credenziali e note a Walter
- Account di emergenza `meduza` = **accesso permanente di Walter** (LV1 fisso, non revocabile dal pannello), password in `data/segreti/gate.txt` (sul Pi, 600): non darla a nessuno. Hash su Vercel = `MEDUZA_PASS_HASH` (conta la riga **Production**; Development non serve il sito). Ruotare = `web_hash.js --genera` + Vercel + **redeploy** (il cookie di emergenza muore subito).
- **Password degli utenti del pannello (D-073):** si leggono in Accessi, colonna Password, **solo entrando con `meduza`**; si cambiano da Modifica. Nel DB ci sono hash e copia cifrata, non il chiaro. Ruotare `MEDUZA_COOKIE_SECRET` = copie illeggibili (il login regge, si reimpostano). Usare le password proposte (↻), mai quelle che la persona usa altrove. Mai password nel repo. `data/segreti/utenze.txt`: da cancellare dopo il rilascio.
- 8 tentativi falliti per IP ⇒ 429 per 15 min.
- 🔴 **Da revocare**: token Openapi produzione, PAT GitHub `admin:true`, credenziali Aruba, PAT fine-grained VS Code.
- **`mese verde ≠ soldi in banca`** (competenza, non cassa): da dire a voce.

## Repo e canale
`Pietro-Walter-Soriano/Gestionale_Meduza` privato. **Due macchine, un sorgente:** `git pull --rebase` PRIMA di toccare file. Agente su **@meduza_gestionale_bot** (DM solo Walter).

## Domande al cliente — blocco unico
1. **POS: quale, con che export/API?** ⛔ Senza: niente food cost. 2. **Chi compila le ricette** e chi smaltisce la coda L2? 3. **Kg per collo** delle `CT`. 4. Quota di variabilità (D-013). 5-6. Mastrini e commercialista. 7. Costi condivisi. 8. Scadenza attesa.
**Trovato nei dati:** Paparella n.54/55 del 07/09, 900 € l'una, stesso proforma n.38 — doppio addebito o rate non dichiarate.
