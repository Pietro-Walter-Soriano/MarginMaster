# MEDUZA — STATE (≤5K, sempre caricato. Riscritto, non appeso)
**Cosa è:** gestionale + cruscotto di controllo per Meduza (Bisceglie), multi-tenant dal giorno zero. Solo **Parte 1 — Controllo di gestione**. Il *perché* sta in `DECISIONS.md` (192 voci), il perimetro in `SCOPE.md`.

## Stato (2026-10-28)
- **D-192 attivo (28/10, solo vista):** lista della spesa con **cibo e bevande prima** delle altre macro; ricerca per **inizio parola** («menta» non trova più «alimentaristi»); in **Articoli** accanto al prodotto il **carrello 🛒**: centro, quantità, unità, nota → stessa lista di Ordini e consegne.
- **D-191 in codice, 🔴 NON ancora attivo (27/10):** Centri di ricavo **parte 2**. Un solo permesso `reparti`; confronto a scelta (periodo precedente / anno prima / **previsione**); budget a quota; cascata di divisione **consegna › ordine › scelta a mano › abitudine appresa › regola › non ripartito**; nuova scheda **«Ordini e consegne»** (lista per centro, un ordine per fornitore, «Apri WhatsApp» manuale, numeri dei fornitori salvati, consegna parziale in proporzione); `reparti_calc.js` (previsione, ritmo d acquisto, apprendimento). **Per attivarlo: sul Pi `pull` + `sync.js --schema`** (sei tabelle nuove, un vincolo cambiato), poi redeploy. **Non fatti:** sottoscorta/giacenza e ricavi per centro (serve la cassa), segnalazione «fatturato e non arrivato», script di calcolo per l agente. Specifica agente: `docs/agente-centri-e-ordini.md`.
- **D-190 in codice, 🔴 NON ancora attivo (27/10):** scheda **«Centri di ricavo»** + tasto «📊 Centri» nella scheda articolo: spesa di merce divisa per reparto con la cascata prodotto › gruppo › sottocategoria › categoria › **non ripartito** (dichiarato, mai spalmato), budget = periodo precedente o eccezione a mano (€/mese o ±%). Tabelle nuove `reparto`, `reparto_regola`, `reparto_articolo`, `reparto_budget` (input umano: nel backup), rotta `/api/reparti`, permessi `reparti`/`reparti_modifica` (default spenti). **Per attivarlo: sul Pi `pull` + `sync.js --schema`**, poi redeploy (il push si ferma al 4/5). Fasi 3-7 (liste, ordini WhatsApp, consegne, apprendimento, «da riordinare») non fatte: `docs/progetto-centri-di-ricavo.md`. Domande al cliente aperte: quali centri, budget in % come, periodo, chi riceve la merce, fornitori, POS.
- **D-189 attivo (26/10, solo vista):** Food cost: nel menu dell'unità ci sono TUTTE le unità delle fatture (kg, g, lt, ml, PZ, CF, CT, NR…); le conversioni ignote (cartone→g) non si indovinano e rimandano ad Articoli. **D-188 (corregge D-187):** Food cost: il menu dell'unità c'è sempre con tutte le unità, la proposta è la più logica (g cibo, lt liquidi, conteggio della fattura); «LT.»/«Litri»/«KGM» riconosciuti. **D-187:** Food cost: la quantità segue l'unità della fattura (g/kg al kg, ml/cl/l al litro, pz/ct/cf… a conteggio); «OLIO 100 g» non si calcola e lo dice; colonne «Costo unitario / Netto / Lordo».
- **D-186 attivo (26/10, solo vista; corregge D-185):** Food cost: ferme in alto solo la barra di ricerca e i nomi delle colonne (i riquadri scorrono). **D-185:** «Da completare» è un tasto che filtra l'elenco e mostra, per ogni distinta, l'ingrediente e cosa manca.
- **D-184 attivo (26/10, solo vista):** barra del periodo senza sfondo nero, sulla stessa griglia di menu e pagina; a sinistra il riquadro «LOGO» provvisorio (`.per-logo`, da sostituire con il logo vero).
- **D-183 attivo (26/10, solo vista):** barra delle colonne UNICA per tutte le tabelle (modello: registro di Accessi, in `table.rsp thead th`); login con «Gestionale» e i loghi Tuka | Meduza. Il nome del locale «Tuka — Bisceglie» sta nel DB (`tenant.nome`): da rinominare a mano sul Pi, vedi sotto in Aperti.
- **D-182 attivo (26/10):** unità e quantità si scelgono anche per prodotti già in KG o LT (`peso_man` accetta `unita=KG`). **D-181 attivo (26/10, solo vista):** pulsante «⚖️ Scegli unità e quantità» accanto a Sposta in ogni scheda articolo, per tutte le macro (non solo cibo); fuori dal cibo niente conversione automatica. D-180 attivo dal 26/10 (schema `benchmark_scelto` applicato).
- **D-180 attivo dal 26/10:** Articoli: unità di misura anche dalla scheda; «✋ Modificati a mano» (chiusa) in Unità mancante e Peso; il benchmark si apre sempre (anche se il prodotto non è stato comprato nel periodo: scheda sui 12 mesi); **«Scegli benchmark»** sopra gruppo/zona e nella scheda (tabella nuova `benchmark_scelto`). Il notturno non lo legge ancora.
- **D-176 in codice, 🔴 NON ancora attivo (24/10):** il prezzo unitario è il **PrezzoUnitario di fattura** (`pu`, coerente col totale entro 1 cent), non totale/qty; con sconto di riga o senza dichiarato resta totale/qty (D-030). Il client usa `M.prezzoUnit`; il notturno (`puRiga`) lo usa nelle serie alert. Tolto «(N righe)» dal Confronto; in Articoli: **riquadro + scroll** sul ramo dell'articolo cliccato, **chi applica il benchmark** («min» + prezzo/unità, prodotto, fornitore, data), **parentesi «[» a colori** (sottocategoria viola, gruppo verde, zona ambra). Per attivarlo: `pull` + `riclassifica.js --tutto` (la cache non ha `pu_dich`) + sync tuka e meduza + redeploy.
- **D-175 attivo dal 24/10** («Solo riga», «Anomalie di prezzo» ≥20% dalla mediana 12 mesi, min 3 acquisti: soglie **ipotesi** da tarare; quantità piccole con decimali; clic riga → fattura).
- **D-174/D-173 solo vista:** Fatture confronta con lo stesso arco dell'anno prima; barra del periodo allineata alla griglia.
- **D-165 Due locali (Tuka/Meduza), un sito — attivo dal 21/10:** Neon ha `tuka` e `meduza` (IT08966550728); selettore, `/api/locale`, `accesso_locale`; `build_reale.js`/`sync.js` accettano `--tenant`; il timer notturno lancia `notturno_tutti.sh`. 🔴 SD del Pi: errori I/O 21/10 (un `fatture.json` di zeri, rigenerato): backup/sostituzione da valutare. Login ancora «Tuka».
- **D-170…D-172 (vista):** «Variazioni prodotti», prezzi «rispetto al periodo precedente», «incide sul venduto», Fatture «Pagate»/«Scadute», spostamento multiplo (D-167).
- **D-154/D-155 Fatture escluse dai prezzi** (tabella `fattura_esclusa`, notturno le legge); D-142 benchmark = minimo degli ultimi 12 mesi (`benchFin`); D-143 gamberi (gruppi e zone); D-141 Fatture + «pagata» a mano; D-144 «Sposta» in altra categoria (`classe_manuale`); D-148 permessi personali.
- ⚠️ **Bicchieri Cartaria Leuci (0,39→0,54) da verificare sul Pi.** Non classificato 2,2%; da confermare: Brooklyn, pizze di Simple, TORRENTE LOCONE, Teloni Sinisi.
- **Accessi:** LV1 dirigente, LV2/LV3 con permessi + eccezioni per persona. **Walter entra con `meduza`.** Tony NON è su Neon. «Da chiamare» ancora sbagliato in `alertAlti` e nella spia del cockpit (D-077).
- **Notturno:** `meduza-notturno.timer` (03:15), esito in `tmp/notturno.stato.json`; >26 h → cartello rosso.

## Come si tocca la produzione
```
cd /home/pi/.openclaw/workspace-meduza
set -a && . ./.env.local && set +a                    # SENZA, $DATABASE_URL_UNPOOLED e' vuota
node scripts/sync.js --schema --url="$DATABASE_URL_UNPOOLED"   # tabelle nuove (idempotente)
node scripts/sync.js --url="$DATABASE_URL_UNPOOLED"   # dati tuka (~50s)
node scripts/sync.js --tenant=meduza --url="$DATABASE_URL_UNPOOLED"   # dati meduza (~50s)
git push origin main                                  # codice: pubblica da sé (D-051)
```
- **Due locali = due sync:** senza `--tenant` il sync tocca solo `tuka`; `meduza` va lanciato a parte con `--tenant=meduza`. Se se ne salta uno, il cancello dati blocca il deploy.
- **Contratto cambiato:** push (fermo al 5/5) → Pi: `pull` + `riclassifica` + sync tuka e meduza → redeploy. **Schema:** push (fermo al 4/5) → Pi: `pull` + `sync.js --schema --url=…` → redeploy.
- VS Code non ha `data/` né credenziali DB: `python scripts/seed.py` + i `check_*` jsdom.

## Architettura dati
- **Pi = fonte di verità** (XML → `data/reale/`); Neon = copia che serve il web.
- **Non rigenerabile (input umano):** `reparto`, `reparto_regola`, `reparto_articolo`, `reparto_budget`, `fornitore_contatto`, `lista_riga`, `ordine`, `ordine_riga`, `consegna`, `consegna_riga`, `correzione`, `fattura_pagamento`, `fattura_esclusa`, `riga_esclusa`, `prezzi_base`, `abbattimento_riga`, `unita_riferimento`, `zona_manuale`, `classe_manuale`, `unita_manuale`, `peso_manuale`, `benchmark_scelto`, `distinta`, `foodcost_benchmark`, `preparazione*`, `preventivo_*`, `utente`, `permesso_livello`, `permesso_utente`, `audit`.
- Unità della riga: fattura → a mano (D-093) / gruppo (D-097) → KG col peso (D-114) o PZ/LT (D-136), alla lettura nel client. Permessi: controllo in `A.accesso()` di ogni API, il client nasconde soltanto. Periodi: i giorni li conta solo `perGg()`. Rotta API nuova = file in `api/_rotte/` + riga in `ROTTE` (D-107).
- Classificazione: macro › categoria › sottocategoria › gruppo › zona › referenza. Decide `priorita`.

## Aperti
- **🔴 `scripts/pubblica.sh` rotto**: la rotta è `git push`. Da riparare o cancellare.
- **Bot MarginMaster, collaudo (D-166/D-167):** Walter (505535579) pieno dominio; Tony collega utenti con `mm-collega`/`mm-inattesa` (fuori da git). Mai provato in scrittura un collegamento reale; da fare collaudo con persona vera e ruotare il token del socket exec uscito in chat.
- **Backup:** `backup_correzione.js` salva solo `correzione`; il resto dell'input umano no, e sta sullo stesso Pi.
- ⚠️ **Vercel Hobby = solo uso non commerciale**: serve Pro (20 $/mese + IVA). Decide Walter.
- Benchmark: il minimo è una riga sola (fragile → p10?); crocchè di patate e alla mortadella insieme; Pane, Farina 00, IV gamma, Filetti e tranci larghi.
- Check rossi già prima: `check_tabelle`, `check_tracciabilita` (1), `check_merceo`, `check_unita` (1: scrittura unità), `smoke.js`, `check_veloce`; `check_mobile`/`check_peso_payload`/`check_prezzi_base` solo sul Pi.

## Credenziali e note a Walter
- `meduza` = accesso permanente, password in `data/segreti/gate.txt` (Pi). `data/segreti/utenze.txt`: da cancellare.
- 🔴 **Da revocare**: token Openapi produzione, PAT GitHub `admin:true`, credenziali Aruba, PAT fine-grained VS Code.
- **`mese verde ≠ soldi in banca`** (competenza, non cassa): da dire a voce.
