
# MEDUZA — STATE (≤5K, sempre caricato. Riscritto, non appeso)
**Cosa è:** gestionale + cruscotto di controllo per Meduza (Bisceglie). Prodotto **consegnabile e utilizzabile**, multi-tenant dal giorno zero. Solo **Parte 1 — Controllo di gestione**.
> Il *perché* sta in `DECISIONS.md` (107 voci), il perimetro in `SCOPE.md`. Qui sta solo **ciò che serve per ripartire**.

## Stato (2026-10-09)
0000000000. **D-107:** una sola funzione Vercel, `api/gate.js`; gli handler stanno in `api/_rotte/` e il gate smista `/api/<nome>` (`ROTTE`). Rotta nuova = file in `_rotte/` + riga in `ROTTE` (`check_rotte.js`). Niente più tetto delle 12 funzioni. Velocità invariata nell'uso normale (Fluid pre-riscalda; API ~180 ms dall'Italia, statico ~45): evita solo il +1 s delle funzioni archiviate dopo 2 settimane.
000000000. **D-106 in produzione** (`5f68b41`, schema applicato dal Pi, deploy READY 09/10, cancello 5/5, 165 colonne su 17 tabelle): scheda abbattimento che salva ogni cella da sola (✓/✗, riprova alla chiusura, niente «Aggiorna»), tabella `abbattimento_riga` + `/api/abbattimento`.
00000000. **D-105 — regola: nessun foglio stampato si compila a penna.** Scheda abbattimento: ogni cella si scrive con un clic; pezzi, ora inizio, data/ora fine vuoti in rosso e stampa bloccata (nessun orario inventato); righe in bianco tolte, «+ Aggiungi riga». Etichetta: date corrette con un clic, decongelamento vuoto non stampato, senza scadenza non si stampa. Niente salvato nel DB (fino a D-106).
0000000. **D-104** (solo client): righe dell'albero di Articoli con sole quantità/unità, spesa e % del livello sopra, in colonne a destra; «Elenco categorie» con ✕; clic su un punto del grafico della scheda = TUTTE le righe del giorno evidenziate (prima le pari no); «i» chiuse dallo sfondo/Esc; prezzo-base con differenze in più/in meno per tappa, prodotto e periodo.
000000. **D-102** (solo client): in Articoli la zona si sceglie accanto al nome dell'articolo (via la lista «Assegna la zona a mano»); Confronto prezzi con una riga per ogni giorno d'acquisto, prezzo solo sotto l'articolo comprato, «vs rif. del …», grafico a tempo vero sotto; clic sul nome = scheda di Articoli (`MEDUZA_APRI_ARTICOLO`). **D-103**: ogni prezzo e ogni punto del grafico apre la sua fattura (scheda nuova, riga evidenziata).
00000. **D-101** (solo client, contratto `7701f60175bd`): «Variazioni rispetto al prezzo-base» parte dai benchmark scritti a mano (ricerca a meno di maiuscole/spazi, prodotti anche mai variati, quelli senza acquisti elencati); «Prezzi confrontati con il loro valore più basso» usa sempre il minimo fra i fornitori; vista per livelli (macro › categoria › sottocategoria › micro-categoria › zona) lì e in «Tutte le variazioni».
000. **D-100 in produzione** (`d2acb48`, contratto **`7701f60175bd`**, payload 08/10 10:48, deploy READY): Alert senza soglie — esce ogni serie cambiata di almeno un centesimo, niente «da verificare» oltre il 150%; sezione «Tutte le variazioni di prezzo» (ordinabile, 150 righe alla volta); ricerca unica in cima (prodotto, categoria, fornitore) e categoria cercabile in ogni barra. Peso «tutto» 2,83 MB gzip (era 2,73; limite 4,4).
0000. **D-099 in produzione** (`f44f84d`, contratto `1e38c5d40942`, payload 08/10 10:26): micro-categorie *Jamon iberico* (senza serrano), *Mortadella*, *Prosciutto crudo* + CRUDO/SAN DANIELE/SERRANO; mortadella come ripieno → Fritti e panificati / Preparati di carne. `diff_merceo.js` ha la sezione 4 (micro-categorie).
00. **D-098 in produzione** (`2500fc2`, solo client, deploy READY 08/10): Alert › «Prezzi confrontati col benchmark» su tutta la merce (era solo frutta e verdura). Benchmark = scritto a mano, altrimenti il **minimo del periodo fra tutti i fornitori**: micro-categoria + zona per FOOD a KG/LT, stesso articolo per il resto, stessa UM. Oltre +150% «da verificare». Articoli propone «min X» nel campo vuoto; «Vedi in Alert prezzi» apre la tabella già cercata. 150 righe disegnate, il resto su ricerca/ordina/«Mostra tutti».
0. ⚠️ **Bicchieri Cartaria Leuci (0,39→0,54) da verificare sul Pi**: nel vecchio Alert non comparivano per nome (lista rialzi tolta il 30/09; la serie del notturno confronta la prima fornitura di sempre). Ora escono nella tabella del benchmark; se non ci sono, la descrizione o l'UM è cambiata fra le fatture (serie spezzata) o mancano dell'unità.
1. **D-096/D-097 in produzione** (`54f8042`, contratto `c15daebb927e`, payload 07/10 11:08): spada in bamboo → Monouso, DETER → detersivo; filtri che restano al cambio periodo, Polpo/Calamaro senza UM → KG. D-094/D-095: UM mancante solo F&B; macro FOOD/BEVERAGE.
2. **D-093** (tabella `unita_manuale`), **D-092** (macro: FOOD, BEVERAGE, ATTREZZATURE E MATERIALI, MARKETING E COMUNICAZIONE, MANUTENZIONI, UTENZE, FORNITURE GENERALI), **D-091** (abbattimento +2/-18, stampa scheda abbattuti): in produzione.
3. **UI 06/10:** Articoli = sezione unica fissa, ricerca anche per macro/categoria/sottocategoria/gruppo, via la «Coda righe non riconosciute» e il riepilogo per macro; intestazioni tabelle `sticky` vere sotto la barra; tabella del benchmark ordinabile (default aumento ultimo prezzo); tendina del Confronto con le scelte fisse in cima.
4. **Ancora valido da D-088/D-089/D-090:** Non classificato 2,2%; polpo per zona con assegnazione a mano. Da confermare col cliente: Brooklyn, pizze di Simple, TORRENTE LOCONE, Teloni Sinisi. Dati: 8.060 fatture su Neon, 4 finestre.
4. **Accessi (D-072/073/074):** LV1 dirigente, LV2/LV3 con 5 permessi. **Walter entra sempre con `meduza`**. **Tony NON è ancora su Neon:** Walter lo crea dal pannello. Registro modifiche append-only (`audit`). ⚠️ Schede di tracciabilità salvate prima del 30/09: date forse spostate di un giorno (fix `isoLocale`), da far verificare.
5. «Da chiamare» ancora sbagliato in `alertAlti` del Cruscotto e nella spia del cockpit (D-077), da correggere con ok.
6. **Notturno:** systemd `meduza-notturno.timer` (03:15, D-061), 5 stadi sotto `flock`, esito in `tmp/notturno.stato.json`; >26 h senza passata riuscita → cartello rosso (D-060).
7. **Perimetro:** `tenant.piva = IT08411150728` (più di una P.IVA cessionaria ⇒ il sync si ferma), `tenant_id = 'meduza'`.

## Come si tocca la produzione
```
cd /home/pi/.openclaw/workspace-meduza
set -a && . ./.env.local && set +a                    # SENZA, $DATABASE_URL_UNPOOLED e' vuota
node scripts/sync.js --url="$DATABASE_URL_UNPOOLED"   # dati (~50s). --url vuoto ora muore (prima: DB del Pi)
git push origin main                                  # codice: pubblica da sé (D-051)
```
- **Classificazione / contratto:** push (build fermo al 5/5) → Pi: `pull` + `check_merceo` + `riclassifica` + `diff_merceo.js <commit di prima>` + `sync --url` → redeploy (API Vercel). `api/_lib/contratto.json` si rigenera con `web_guscio.js` e si committa insieme.
- **Tabelle nuove in `schema.sql`:** prima `sync.js --schema --url=…`, poi il push.
- **⚠️ Con `.env.local` caricato nell'ambiente `sync.js` senza `--url` va su Neon (pooler)**, non sul locale. Sul Pi sempre `--url=…`.
- Sonda: `bash scripts/sonda_prod.sh 2 24m` (Pi). VS Code non ha `data/` né credenziali DB: i check sul reale girano solo sul Pi. Viste: `python scripts/seed.py` + `check_zone`/`check_alert_filtri`/`check_confronto` (jsdom, sintetici).

## Architettura dati
- **Pi = fonte di verità** (XML → `data/reale/`); Neon = copia che serve il web (D-035/036).
- **Regioni (09/10):** Neon `us-east-1` (ep-damp-hall…c-12) e funzioni Vercel `iad1`: stesso datacenter. Non spostare le funzioni in `fra1` da sole: ogni query attraverserebbe l'Atlantico. In Europa solo spostando entrambi (Neon = progetto nuovo + migrazione).
- **Non rigenerabile (input umano): `correzione`, `prezzi_base`, `abbattimento_riga`, `unita_riferimento`, `zona_manuale`, `unita_manuale`, `preparazione*`, `utente`, `permesso_livello`, `audit`.**
- Permessi: controllo in `A.accesso()` di ogni API, il client nasconde soltanto.
- Periodi: i giorni li conta solo `perGg()` in `src/app.js`.

## Classificazione
- Livelli: macro › categoria › sottocategoria (L0) › **gruppo** (dentro la sottocategoria) › **zona** (dentro la regola del gruppo, D-089) › referenza. Gruppo e zona si decidono in `riclassifica.js` e viaggiano sulla riga solo se non nulli.
- Decide `priorita`, **mai la posizione**; `check_merceo` rimescola le regole. Due zone nella stessa descrizione ⇒ «Categoria non riconosciuta»; la marca non decide la zona. La zona a mano (`zona_manuale`) si applica alla lettura in `app.js` e vince.
- Macro = lettura, **classe = contabilità**. Coerenza col fornitore: profilo ≥85% su ≥10 righe.
- Niente jolly sotto 5 lettere fuori whitelist; misurare un token sul corpus prima di aggiungerlo.

## Aperti
- **🔴 `scripts/pubblica.sh` rotto**: la rotta è `git push`. Da riparare o cancellare.
- **Backup:** `backup_correzione.js` salva solo `correzione`; il resto dell'input umano no, e `data/backup/` è sullo stesso Pi.
- Accessi: LV2/LV3 non cambiano da soli la password; `?tenant=` accettato da alcune API.
- **Benchmark (D-098):** «Pasta secca» è una micro-categoria sola (fusilli/penne/spaghetti insieme): spezzarla in formati se il cliente vuole i fusilli contro i fusilli. Il minimo è una riga sola (fragile → p10?).
- **In attesa di ok:** medie con UM miste (Acquisti, Confronto A/B, quantità Referenze); fix `check_periodo.js`.
- Check rossi già prima: `check_tabelle`, `check_tracciabilita` (cerca «Tracciabilità» ma `views2.js` la scrive con l'escape à), `smoke.js` (13 schede, incassi tolti con D-076): da riallineare.
- ⚠️ **Vercel Hobby = solo uso non commerciale** (vercel.com/docs/limits/fair-use-guidelines, «Commercial usage»): il gestionale è commerciale, serve Pro (20 $/mese + IVA, 1 seat che pubblica, 20 $ di credito; funzioni illimitate). Decide Walter.
- Mod 9.01: «Firma addetto operazione» ancora vuota, decide il cliente.
- OMBRINA in due regole: decide la posizione. L2 1,4% match sbagliati; `check_contratto.js` senza timeout.

## Credenziali e note a Walter
- `meduza` = accesso permanente, password in `data/segreti/gate.txt` (Pi). Ruotare = `web_hash.js --genera` + Vercel + redeploy. `data/segreti/utenze.txt`: da cancellare.
- 🔴 **Da revocare**: token Openapi produzione, PAT GitHub `admin:true`, credenziali Aruba, PAT fine-grained VS Code.
- **`mese verde ≠ soldi in banca`** (competenza, non cassa): da dire a voce.

## Repo e canale
`Pietro-Walter-Soriano/MarginMaster` (privato, `main` = produzione Vercel); `Gestionale_Meduza` congelato a `fcb3f1e`. `git pull --rebase` PRIMA di toccare file. Sul Pi i comandi li lancia Walter.

## Domande al cliente — blocco unico
1. **POS: quale, con che export/API?** ⛔ Senza: niente food cost. 2. **Chi compila le ricette** e la coda L2? 3. **Kg per collo** delle `CT` (serve anche ai kg di polpo). 4. Quota di variabilità (D-013). 5-6. Mastrini e commercialista. 7. Costi condivisi. 8. Scadenza attesa.
**Trovato nei dati:** Paparella n.54/55 del 07/09, 900 € l'una, stesso proforma n.38 — doppio addebito o rate non dichiarate.
