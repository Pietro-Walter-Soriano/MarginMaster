# MEDUZA — STATE (≤5K, sempre caricato. Riscritto, non appeso)
**Cosa è:** gestionale + cruscotto di controllo per Meduza (Bisceglie). Prodotto **consegnabile e utilizzabile**, multi-tenant dal giorno zero. Solo **Parte 1 — Controllo di gestione**.
> Il *perché* sta in `DECISIONS.md` (170 voci), il perimetro in `SCOPE.md`. Qui sta solo **ciò che serve per ripartire**.

## Stato (2026-10-22)
- **D-170 Solo vista:** HACCP senza colonna Ingredienti e più stretto; Food cost con il grafico **sopra** i numeri; Articoli: «Valori per intervallo» → **«Variazioni prodotti»** (prodotti saliti di prezzo, tutti cliccabili); barra dello spostamento multiplo **in alto a destra, fissa, arancione** (era nascosta dal `backdrop-filter` della sezione: ora sta nel body).
- **D-169 Articoli, prestazioni:** colori alterni e barra di selezione si rifanno solo a apertura/chiusura rami e uso dei filtri (spunta 29→8 ms). Resta il ridisegno completo (200–300 ms), da misurare in Chrome vero.
- **D-172 Articoli — solo vista:** il segno prezzi di macro/categoria dice **«rispetto ai 30 giorni / al trimestre… precedente»** (`M.nomePrec()`, unico punto); nella riga di macro e categoria **«incide sul venduto per X%»** (acquisti ÷ venduto, entrambi senza IVA; «n/d» senza ricavi).
- **D-171 Fatture — solo vista:** nuovi riquadri **«Pagate»** e **«Scadute e non pagate»**; «Ricevute» mostra la **% sul fatturato** (n/d senza ricavi); il confronto si chiama «Rispetto al trimestre/semestre/… precedente» e ha il **totale in grande** con sotto differenza in € e % (verde/rosso).
- **D-168 Fatture/Food cost — solo vista:** «Ricevute» e «Da pagare» mostrano il **periodo** (non «N fatture»); in tabella niente P.IVA né «N righe»; IVA e Stato **centrate**. Food cost: i prodotti più vecchi di 30 gg compaiono solo al clic su «Mostra N prodotti» **e solo per quella ricerca** (cambiando testo tornano nascosti).
- **D-167 Categorie visibili + spostamento multiplo — solo codice, nessun handoff:** (1) in Articoli una **casella per articolo** (e per tabella) e una **barra in basso** con le tendine di «Sposta»: più articoli in un'altra categoria con **una sola azione** (stesso `classi_man` di D-144, permesso `prezzi_base`). (2) In Accessi **«Categorie visibili per livello»** (2 e 3) e, in «Permessi» di una persona, le sue: id `cat:<nome>` in `permesso_livello`/`permesso_utente` (nessuna riga = si vede; la persona vince sul livello; LV1 sempre tutto). Le nascoste escono dal payload in `app.js` (`mascheraCategorie`): **maschera di lettura, non un segreto** (il payload è uno solo, come D-129). `check_categorie` 41, `check_accessi` 228.
- **D-165 Due locali (Tuka/Meduza), un sito — ATTIVO dal 21/10:** Neon ha `tuka` (8.092 fatture) e `meduza` (IT08966550728, 1.393 fatture dal 05/09/2025, caricato dal Pi alle 13:20). Selettore, `/api/locale`, `accesso_locale`, colonna «Locali» in Accessi online; `check_accessi` 217 OK. Dati Pi in `data/tuka/…` e `data/meduza/…` (symlink `data/reale`/`data/aruba` = Tuka). Il timer notturno lancia `notturno_tutti.sh` (stato per tenant in `tmp/notturno.<id>.stato.json`). `build_reale.js`/`sync.js` accettano `--tenant` (prima i payload di un secondo locale uscivano coi dati di Tuka). Cancello di build e stato notturno aggregato ora su tutti i tenant. Provato in browser vero; titolo, logo e `meta.locale` seguono il locale. **Resta:** login ancora «Tuka»; schermate `tmp/shot/` da guardare. 🔴 **SD del Pi: errori I/O 21/10 12:46** (un `fatture.json` con 8 MB di zeri, rigenerato): backup/sostituzione da valutare. Backup Neon `data/backup/neon-pre-d165-20261021-1222.ndjson.gz`. Check già rossi senza il diff: `check_fatture`, `check_foodcost`, `check_deploy`, `check_dati`, `check_veloce`.
- **D-164 Articoli, grafici:** niente più date sovrapposte né pallino fermo: l'SVG ha solo la forma, data e importo compaiono in **un suggerimento** al passaggio del mouse, il clic non lascia nulla.
- **D-163 Fatture:** «Trovate» → **«Ricevute»**; tolto il periodo ripetuto; nuovo **riquadro della variazione** (euro e %) del totale rispetto al periodo precedente, a parità di filtri, con le date complete di anno.
- **D-162 Fatture:** P.IVA del fornitore nella tabella, riga **pagata tutta verde**. 🔴 **IVA a 0%: causa trovata** (`riclassifica.js` non portava `aliquota_iva` sulle righe): sul Pi `pull` + `riclassifica.js --tutto` + `sync.js --url=…` per averla.
- **D-161:** in Articoli l'intestazione della tabella non copre più la prima riga (`overflow:clip` sulle cornici, non `hidden`).
- **D-160:** la barra del periodo ha **sempre la stessa altezza** (niente più sfarfallio a inizio pagina) e `--mdz-barra` è la sua altezza; il titolo «Acquisti per merceologia» di Articoli **non è più fermo** (restano fermi barra e filtri).
- **D-159 Articoli:** barra del periodo, titolo e **filtri (ricerca, fornitore, ordine, categorie) sempre fermi in alto** mentre si scorre.
- **D-158 Articoli:** anche le **macro sono tessere** (grafico in piccolo, categorie e articoli) e vale la **fisarmonica**: aprendo una voce si chiude quella aperta prima dello stesso livello e la voce va al centro. **D-157 Accessi:** nel registro filtri e intestazione (più alta) restano fermi in alto, scorre la pagina.
- **D-156 Articoli, tessere:** le categorie sono **riquadri grandi su più righe** (griglia) con spesa, quota, quantità, articoli e sottocategorie, la sottocategoria che pesa di più, il segno dei prezzi e un **grafico dell'andamento nel periodo** (max 14 intervalli, data+importo al passaggio); aperta, la tessera prende la riga e mostra la matrioska. Solo vista, nessun handoff verso il Pi.
- **D-155 Articoli e notturno:** (1) freccia «▾» su «Articolo» in ogni tabella: scelta fra ordine **per spesa** e **alfabetico**; l'alfabetico vale anche per i rami (categorie, sottocategorie, gruppi, zone: Gambero / Gambero panato / rosa / rosso / viola stanno vicini; macro e voci di lavoro restano ferme). (2) Il **notturno legge le fatture escluse** (`sync.js` le legge da `fattura_esclusa` e le passa a `build_reale.js --escluse=`): gli alert «Tutte le variazioni» non usano più la fattura sbagliata. 🔴 **Contratto cambiato (`6de4862c0ebe`)**: sul Pi `pull` + `riclassifica` + `sync.js --url=…` (il push si ferma al 5/5 finché non c'è).
- **D-154 Articoli:** (1) **fatture escluse dai prezzi** (scheda articolo › «Fatture di questo articolo» › «Escludi» + motivo, «Rimetti» dall'elenco «Escluse dai prezzi»): la fattura non è più un prezzo (minimo, medio, benchmark, grafici, food cost) ma la spesa resta; tabella `fattura_esclusa`, permesso `prezzi_base`. (2) La **macro non ha più la quantità**. (3) Nel riquadro di macro e categoria il **confronto dei prezzi col periodo precedente** (paniere fisso, grafico a due linee in %, copertura sempre dichiarata). (4) **Matrioska**: sottocategoria nella sua cornice dentro la categoria. Schema applicato dal Pi, online dal 20/10.
- **D-152/153 Accessi:** registro = solo «dove → valore nuovo», intestazione e filtri fermi, scorre solo la lista; Utenti con l'occhio, tutto nella larghezza dello schermo.
- **D-151 Food cost, grafico:** SVG a gradini con un pallino per ogni giorno in cui un prezzo di fattura ha cambiato il costo; al passaggio/clic/tocco/tastiera la % di quel giorno (e cosa è cambiato); elenco «Le N variazioni» per chi non usa il mouse.
- **D-150 Fatture:** cercando un articolo, etichetta gialla col percorso (macro › categoria › sottocategoria › gruppo) e, aprendo la fattura dal fornitore, le righe trovate evidenziate di giallo (`/api/fattura?evid=…&cerca=…`).
- **D-149 Food cost:** prezzo di fattura modificabile a mano per riga («modifica prezzo» / «torna all'ultima fattura»); ricerca ingredienti letterale e solo riferimenti arrivati negli ultimi 30 gg; **scarto sul netto** (lordo = netto × (1+scarto%): la Margherita del foglio ora 1,69 €); «Rincari nel periodo» (elenco) e «Andamento nel periodo» + incassi (distinta), tutto dalle fatture. ⚠️ Manca: alert del mattino su Telegram, vendite per piatto (POS).
- **D-148 Permessi personali:** in Accessi «Permessi» su ogni utente LV2/LV3 = flag-list sua sopra il livello (tabella `permesso_utente`, solo eccezioni; ↺ = torna al livello). Schema applicato dal Pi, online dal 16/10.
- **D-145:** testi più grandi in proporzione (+12% fino a 16px, +6% sopra; stampe ed etichette invariate). In Fatture niente filtro «Date»: le date le decide il periodo in alto, live («Tutto» = archivio intero), resta «Data di».
- **D-146:** in Fatture il nome del fornitore apre la fattura (niente «📄 Apri», il clic non filtra); resta «⬇ XML».
- **D-144 «📂 Sposta»:** dalla scheda dell'articolo il prodotto va in un'altra categoria › sottocategoria › gruppo, anche nuovi (tendine con «➕ Nuova…», macro per la categoria nuova), per descrizione + fornitore; tabella `classe_manuale`, applicata alla lettura (`applicaClassi`). Online dal 15/10 (schema applicato, contratto `1250ed61f882`). Il notturno (classe contabile, CE) non la legge ancora.
- **D-143 Gamberi:** gruppi Gambero panato / rosso / rosa / viola / Gambero (parola di gambero E colore, in ogni forma: ROSSI, RED…) e undici zone (Argentina = ARG/AR, Mediterraneo = ARA/MED/FAO 37/Mazara…); senza zona, o con due, «➕ Altro» del gruppo (`zona_altro`), non «non riconosciuta». Motore dei gruppi con `gruppi` (AND). Correzioni dal diff reale (panati, Atlantico argentino, MEDIT/SICIL/LOCALE/ARS, panciotti e frittelline fuori dai crostacei): riclassificato e online dal 15/10 (contratto `0031f96ddc0a`). Aperto: tartare/carpacci di gambero (~4.000 €) insieme al gambero intero, Walter decide se separarli.
- **D-142 Benchmark automatico:** minimo degli **ultimi 12 mesi** fino alla fine del periodo (`benchFin`), online. Micro-categorie del cibo a grana fine (269 → 476 regole: Patate fritte / Crocchè / Purè, Calamaro / Totano, bufala / fiordilatte, pasta secca per formato…) e crocchè/patate fritte tolte dalle patate fresche. Riclassificato dal Pi, online dal 15/10 (contratto `5a4e657bb54a`).
- **D-141 Fatture:** scheda nuova (archivio di tutte le fatture da `/api/fatture`: ricerca anche nei prodotti, filtri, ordini, CSV, «📄 Apri» dall'XML) e segno «pagata» a mano in `fattura_pagamento` (permesso nuovo `pagamenti`, LV2/LV3 no di default). Schema applicato dal Pi, online dal 15/10.
- **D-140:** «Unità di misura mancante» sul periodo, prodotti che aprono la scheda; il modulo Tracciabilità si chiama **HACCP** (chiave `tracciabilita` invariata).
- **D-139:** il pezzo singolo è «UNITÀ» (non il PZ della fattura): «24 unità per PZ»; «in fattura» + «misurato in»; voci di «Peso da scegliere» senza righe e spesa.
- **D-137/138:** «Peso da scegliere» col periodo, prodotto → scheda, pesi in kg; cambiare periodo non chiude le tendine né sposta lo scroll.
- **D-136:** il cibo si conta anche in PZ/LT (conteggi letti in descrizione, «PZ · 30 PZ per NR») o col peso scritto a mano (campo «A mano» in scheda e in «Peso da scegliere»; il «KG 🔒» non c'è più, resta l'avviso); «K2.5»/«2,5 K» = kg. Schema applicato dal Pi (`peso_manuale.a_unita`), online dal 14/10.
- **D-131…D-135:** scheda articolo a pannello pieno, resta aperta ai ridisegni (`MEDUZA_RIAPRI_SCHEDA`), si chiude con ✕/Esc; la barra del periodo sta sopra e si usa.
- **D-129:** totali per categoria «•••» senza il permesso `totali_categorie` (LV2/LV3 di default); il singolo prodotto resta.
- **D-128/D-130:** scheda abbattimento (abbattimento › scadenza, spunta per riga), etichetta -18 con «Data decongelamento» **a penna** (unica eccezione a D-105). **D-126/127:** divisione gestionali, pannello `data/divisione/` sul Pi (porta 8788).
- **D-118…D-123 Food cost:** distinte come il foglio Excel, import da file, benchmark a mano.
- **D-125:** distinte in archivio; import con scelta sui nomi già usati. **🔴 Sul Pi: `pull` + `sync.js --schema --url=…`** (colonne `distinta.archiviata*`): finché non ci sono ogni push si ferma al 4/5.
- **D-114…D-117:** cibo in KG col peso letto; apertura a 12 mesi. **D-113:** massimi a mano **da cancellare sul Pi** (`cancella_massimi.js`). **D-107:** rotta API nuova = file in `api/_rotte/` + riga in `ROTTE`.
- ⚠️ **Bicchieri Cartaria Leuci (0,39→0,54) da verificare sul Pi.** Non classificato 2,2%; da confermare: Brooklyn, pizze di Simple, TORRENTE LOCONE, Teloni Sinisi.
- **Accessi (D-072/073/074):** LV1 dirigente, LV2/LV3 con 9 permessi + eccezioni per persona (D-148). **Walter entra con `meduza`**. **Tony NON è su Neon.** ⚠️ Schede di tracciabilità prima del 30/09: date forse spostate di un giorno.
- «Da chiamare» ancora sbagliato in `alertAlti` del Cruscotto e nella spia del cockpit (D-077).
- **Notturno:** `meduza-notturno.timer` (03:15), esito in `tmp/notturno.stato.json`; >26 h → cartello rosso.
- **Perimetro:** `tenant_id = 'meduza'`, `tenant.piva = IT08411150728`.

## Come si tocca la produzione
```
cd /home/pi/.openclaw/workspace-meduza
set -a && . ./.env.local && set +a                    # SENZA, $DATABASE_URL_UNPOOLED e' vuota
node scripts/sync.js --schema --url="$DATABASE_URL_UNPOOLED"   # tabelle nuove (idempotente)
node scripts/sync.js --url="$DATABASE_URL_UNPOOLED"   # dati (~50s)
git push origin main                                  # codice: pubblica da sé (D-051)
```
- **Contratto** (`7701f60175bd`): push (fermo al 5/5) → Pi: `pull` + `check_merceo` + `riclassifica` + `diff_merceo.js` + `sync --url` → redeploy. **Schema:** push (fermo al 4/5) → Pi: `pull` + `sync.js --schema --url=…` → redeploy.
- VS Code non ha `data/` né credenziali DB: `python scripts/seed.py` + i `check_*` jsdom; a vista Chrome headless in iframe (`tmp/shot_*.js`).

## Architettura dati
- **Pi = fonte di verità** (XML → `data/reale/`); Neon = copia che serve il web.
- **Non rigenerabile (input umano): `correzione`, `fattura_pagamento`, `prezzi_base`, `abbattimento_riga`, `unita_riferimento`, `zona_manuale`, `classe_manuale`, `unita_manuale`, `peso_manuale`, `distinta`, `foodcost_benchmark`, `preparazione*`, `preventivo_*`, `utente`, `permesso_livello`, `audit`.**
- Unità della riga: fattura → a mano (D-093) / gruppo (D-097) → KG col peso (D-114) o PZ/LT scelti (D-136, `kgU` = fattore), tutto alla lettura nel client; la fattura resta su `umFatt`/`qtyFatt`/`umConv`.
- Permessi: controllo in `A.accesso()` di ogni API, il client nasconde soltanto. Periodi: i giorni li conta solo `perGg()`.
- Classificazione: macro › categoria › sottocategoria › gruppo › zona › referenza. Decide `priorita`. Zona a mano vince.

## Aperti
- **🔴 `scripts/pubblica.sh` rotto**: la rotta è `git push`. Da riparare o cancellare.
- **Backup:** `backup_correzione.js` salva solo `correzione`; il resto dell'input umano no, e sta sullo stesso Pi.
- ⚠️ **Vercel Hobby = solo uso non commerciale**: serve Pro (20 $/mese + IVA). Decide Walter.
- Accessi: LV2/LV3 non cambiano da soli la password; `?tenant=` accettato da alcune API.
- Benchmark: il minimo è una riga sola (fragile → p10?); crocchè di patate e alla mortadella ancora insieme; Pane, Farina 00, IV gamma, Filetti e tranci larghi (la fattura non dice di più). Peso: il magazzino resta nell'unità della fattura; LT non diventa KG (nel food cost 1 l = 1 kg).
- Check rossi già prima: `check_tabelle`, `check_tracciabilita` (1), `smoke.js`; `check_veloce` «avvio < 100 ms» a volte (lentezza macchina); `check_mobile`/`check_peso_payload`/`check_periodo` solo sul Pi.

## Credenziali e note a Walter
- `meduza` = accesso permanente, password in `data/segreti/gate.txt` (Pi). `data/segreti/utenze.txt`: da cancellare.
- 🔴 **Da revocare**: token Openapi produzione, PAT GitHub `admin:true`, credenziali Aruba, PAT fine-grained VS Code.
- **`mese verde ≠ soldi in banca`** (competenza, non cassa): da dire a voce.

## Repo e domande al cliente
`Pietro-Walter-Soriano/MarginMaster` (`main` = produzione). `git pull --rebase` PRIMA di toccare file. Sul Pi i comandi li lancia Walter.
1. **POS: quale, con che export/API?** ⛔ Senza: food cost per piatto sì (D-118), margine sui piatti venduti no. 2. Chi compila le ricette? 3. Kg per collo delle `CT` senza peso in descrizione (D-114 legge quelli scritti). 4. Quota di variabilità. 5-6. Mastrini e commercialista. 7. Costi condivisi. 8. Scadenza. **Nei dati:** Paparella n.54/55 del 07/09, 900 € l'una, stesso proforma n.38.
