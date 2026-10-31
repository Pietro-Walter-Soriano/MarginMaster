# MEDUZA — STATE (≤5K, sempre caricato. Riscritto, non appeso)
**Cosa è:** gestionale + cruscotto di controllo per Meduza (Bisceglie), multi-tenant dal giorno zero. Solo **Parte 1 — Controllo di gestione**. Il *perché* sta in `DECISIONS.md` (214 voci), il perimetro in `SCOPE.md`.

## Stato (2026-10-31)
- **D-214 in codice, 🔴 NON ancora attivo (31/10):** Setup crea macro, categorie, sottocategorie e gruppi (anche vuoti, ➕ / ✖); via la matita dalle macro in Articoli; «UNITÀ» → «PZ». **Schema nuovo (`voce_creata`): sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`**, poi redeploy. Una macro creata non è «cibo»: niente benchmark né food cost. Da decidere con Walter: togliere la matita anche da categorie/sottocategorie/gruppi.
- **D-213 (31/10, solo vista):** affidabilità: la pagina ora raggruppa per nome senza lotto (come l'analisi), pesa per spesa (deciso), fasce 80/55 fisse (deciso), «saliti N prodotti su M» accanto al punteggio. Regole complete in `DECISIONS.md` D-213.
- **D-212 (31/10, solo vista):** affidabilità fornitori: cauzioni, SIAE, manodopera, servizi e trasporti **non fanno più rincari** (mediana Meduza 83→95). Pesi/soglie/bande invariati (i dati non dicono che siano sbagliati). Sul Pi: `analisi_affidabilita.js` sezione 9 = cosa viene escluso, da controllare.
- **D-211 (31/10, solo vista):** Fatture: riquadri con la stessa struttura («Periodo precedente», % in alto a destra); Fornitori: ordine a clic sulle colonne, colonna «% acquisti», via «Cerca in». 
- **D-210 (31/10, solo vista):** Food cost: lo storico di una distinta parte dalla sua **creazione** (barra del periodo spenta dentro la distinta); il nome si cambia anche sulle righe collegate da Excel, con i prodotti delle fatture che compaiono mentre si scrive; via categoria, «ultima fattura» e bollino unità dalla riga.
- **D-209 in codice, 🔴 NON ancora attivo (31/10):** **⚙️ Setup** (area Amministrazione): nomi, emoji, elimina, cestino e scelte a mano in un posto solo, e ogni scelta vale per le fatture future; tendina unità = solo KG/LT/PZ + «Altra unità…»; «UNITA» in fattura = PZ; **% macro** su ogni prodotto; emoji alla creazione di una voce; **elimina categoria** (i prodotti vanno dove sceglie Walter) e **cestino prodotti** (30 giorni). **Schema nuovo: tre tabelle (`voce_emoji`, `voce_eliminata`, `prodotto_cestinato`): sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`**, poi redeploy. ⚠️ **Da chiedere a Walter:** dopo 30 giorni il prodotto non si ripristina più ma resta nel DB come esclusione (le righe fattura non si cancellano: il Pi le riscrive ogni notte); vedi `DECISIONS.md` D-209.
- **D-208 (31/10):** lotti e progressivi di consegna fuori dal nome prodotto (`nomeProdotto` in `match.js`; `descrizione` resta grezza) + menu laterale che non si chiude più da solo. Contratto `fdcb443414f3`, Tuka e Meduza sincronizzati.
- **D-206/D-207 in codice, 🔴 D-207 NON ancora attivo (29/10):** **Salva/Annulla a destra del campo** (scheda articolo e suoi pannelli); **sottocategorie dal prodotto** («📍 Sottogruppo» nella scheda, via il tasto dall'elenco); **la ricerca chiude i rami** che non c'entrano con le lettere scritte; **✎ per rinominare** macro, categorie, sottocategorie e gruppi (solo nome mostrato, la chiave resta). **D-207 ha una tabella nuova `nome_voce`: sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`**, poi redeploy. D-206 è solo vista. Alert, Food cost, Centri ecc. mostrano ancora il nome di sistema. Da chiedere a Walter: Salva/Annulla a destra anche nelle altre pagine?
- **D-205 in codice, 🔴 NON ancora attivo (29/10):** **«Drogheria» → «Dispensa»** (config + migrazione dei dati in `schema.sql`). Il contratto cambia: **dal Pi `pull` + `sync.js --schema` + `riclassifica.js --tutto` + sync tuka e meduza**, poi redeploy. Comandi nell'ordine giusto in `DECISIONS.md` D-205.
- **D-204 attivo (29/10, solo vista):** note di credito dell'articolo in una sezione loro; le ricerche si svuotano cambiando sezione; Fatture «Netto»; tabelle in vista col menu aperto e valori centrati.
- **D-203 attivo (29/10, solo vista):** **mai più di 2 decimali** a schermo, arrotondati matematicamente (tetto in `nfmt`); i calcoli restano a piena precisione.
- **D-202 in codice, 🔴 NON ancora attivo (29/10):** **↩ Ripristina** accanto a ogni modifica del Registro di Accessi: riporta i dati com'erano prima, solo se nessuno li ha cambiati dopo; le copie durano 15 giorni, la riga del registro resta. Trigger su 36 tabelle + tabella `audit_istantanea` + colonna `audit.tx`. **Per attivarlo: sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`**, poi redeploy. Specifica: `DECISIONS.md` D-202.
- **D-200 attivo, D-201 attivo (29/10):** sottogruppi da Articoli (ora dal prodotto, D-206); «Variazioni prodotti» ordinabile dalle colonne.
- 🔴 **D-193 in codice, FERMO AL CANCELLO (28/10, `3aef463`, deploy in ERRORE: online resta `37018c7`, intatto):** scheda **«Fornitori»** (solo LV1, permesso `accessi`): anagrafica, dati bancari (IBAN validato, nel registro solo le ultime 4 cifre), documenti/contratti PDF in Neon (3 MB), obiettivi di quantità o spesa col monitoraggio sulle fatture, giorni di pagamento concordati che scrivono la scadenza sulle fatture (`fattura.scadenza_concordata`, il notturno non la riscrive), acquisti per gruppo con torta o colonne. **Per attivarlo: sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`** (tre tabelle `fornitore_*` + una colonna su `fattura`; stesso comando che serve a D-191 e D-190), poi **redeploy**. Specifica e perché: `DECISIONS.md` D-193.
- **D-196/D-197 attivi (28/10):** numero d'ordine automatico; centri per persona dagli Accessi; freccia indietro fissa (Alt+←). **D-195:** score di affidabilità (ipotesi da tarare).
- **D-194 (28/10, solo vista, pronto nello stesso push):** Confronto prezzi a 2 decimali; **benchmark = più basso degli ultimi 6 mesi quando il prodotto ha più fornitori** (`BENCH_MESI_FORN`, 12 mesi con uno solo); «Elenco acquisti per gruppo» in Alert prezzi (⚑ nel browser); Fatture senza «⬇ XML» e **% di «Ricevute anno precedente» sul dato del riquadro**; «← Torna a …» dopo un salto fra schede; Non classificato resta aperto dopo l'assegnazione; Food cost: benchmark attuale + media del periodo (pesata sui giorni) nello storico, unità solo kg/lt/pz; scheda articolo con prezzo medio, quota sulla macro, grafico in primo piano. **Non fatto:** distinte eliminate da rivedere (Walter: niente tabella nuova), storico del benchmark food cost, media pesata sul venduto (serve il POS).
- **D-192 attivo (28/10):** lista della spesa con cibo e bevande prima, ricerca per inizio parola, carrello 🛒 in Articoli.
- **D-191 / D-190 in codice, 🔴 NON ancora attivi (27/10):** Centri di ricavo (spesa e budget per reparto, divisione per categoria e prodotto) + Ordini e consegne (lista della spesa, ordine per fornitore con WhatsApp manuale, consegne). Permesso `reparti`, rotte `/api/reparti` e `/api/ordini`. **Per attivarli: sul Pi `pull` + `sync.js --schema`** (lo stesso comando di D-193), poi redeploy. Non fatti: sottoscorta/giacenza e ricavi per centro (serve la cassa). Specifica: `docs/progetto-centri-di-ricavo.md`, `docs/agente-centri-e-ordini.md`.
- **D-189…D-181 attivi (26/10, vista):** Food cost con unità che seguono la fattura; «Scegli unità e quantità» in ogni scheda articolo; barra colonne unica; «Scegli benchmark» (`benchmark_scelto`). Dettagli in `DECISIONS.md`.
- **D-176 in codice, 🔴 NON ancora attivo (24/10):** prezzo unitario = `PrezzoUnitario` di fattura (`pu`). Per attivarlo: `pull` + `riclassifica.js --tutto` + sync tuka e meduza + redeploy.
- **Già attivi:** D-175 anomalie di prezzo (soglie da tarare), D-174/173 Fatture sullo stesso arco dell'anno prima, D-170…172 variazioni e Pagate/Scadute, D-165 due locali Tuka/Meduza (dal 21/10), D-154/155 fatture escluse, D-148 permessi personali, D-144 «Sposta», D-142 benchmark 12 mesi (ora 6 con più fornitori, D-194).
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
- **Non rigenerabile (input umano):** `nome_voce`, `reparto`, `reparto_regola`, `reparto_articolo`, `reparto_budget`, `fornitore_contatto`, `zona_voce`, `reparto_accesso`, `fornitore_scheda`, `fornitore_documento`, `fornitore_obiettivo`, `lista_riga`, `ordine`, `ordine_riga`, `consegna`, `consegna_riga`, `correzione`, `audit_istantanea`, `fattura_pagamento`, `fattura_esclusa`, `riga_esclusa`, `prezzi_base`, `abbattimento_riga`, `unita_riferimento`, `zona_manuale`, `classe_manuale`, `unita_manuale`, `peso_manuale`, `benchmark_scelto`, `distinta`, `foodcost_benchmark`, `preparazione*`, `preventivo_*`, `utente`, `permesso_livello`, `permesso_utente`, `audit`.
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
