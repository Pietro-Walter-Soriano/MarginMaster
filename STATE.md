
# MEDUZA — STATE (≤5K, sempre caricato. Riscritto, non appeso)
**Cosa è:** gestionale + cruscotto di controllo per Meduza (Bisceglie). Prodotto **consegnabile e utilizzabile**, multi-tenant dal giorno zero. Solo **Parte 1 — Controllo di gestione**.
> Il *perché* sta in `DECISIONS.md` (97 voci), il perimetro in `SCOPE.md`. Qui sta solo **ciò che serve per ripartire**.

## Stato (2026-10-07 pomeriggio)
000. ⚠️ **Committati in locale su VS Code, NON pushati** (push bloccato dai permessi): `0e085f6` D-097 (UI, contratto invariato: filtri di Articoli/Promemoria/Confronto che restano al cambio periodo, ricerca limitata al fornitore scelto, Polpo e Calamaro senza UM → KG) e `339451d` D-096 (SPADA IN BAMBOO → Monouso, DETER → detersivo; contratto **`c15daebb927e`** ⇒ build fermo al 5/5 finché il Pi non fa `pull` + `check_merceo` + `riclassifica` + `diff_merceo.js 60cdbc5` + `sync --url` con `.env.local` caricato).
00. **D-094 e D-095 in produzione** (`60cdbc5`, contratto `3e807e9a9be8`, payload 07/10 09:09). «Unità di misura mancante» solo F&B e caricata all'apertura; macro **CIBO → FOOD, BEVANDE → BEVERAGE** (diff_merceo 0 righe). `sync.js` con `--url` vuoto ora muore.
0. **D-093 in produzione** (`d26109c`, tabella `unita_manuale` su Neon, deploy READY 06/10). Articoli › Non classificato › «📏 Unità di misura mancante»: prodotti con UM vuota/N/D su tutte le fatture, tendina KG/LT/PZ/NR/CT/…; la scelta riempie `r.unita` alla lettura (fattura in `r.umFatt`), solo dove l'UM manca. Alert/benchmark del notturno non la vedono.
1. **D-092 in produzione** (`779609f`, contratto **`85e9d9d10889`**, payload 15:57): macro CIBO (ora FOOD), BEVANDE (ora BEVERAGE), ATTREZZATURE E MATERIALI, MARKETING E COMUNICAZIONE, **MANUTENZIONI** (categoria Manutenzioni = Manutenzioni e assistenza + Opere e migliorie, resta cespite), **UTENZE**, **FORNITURE GENERALI** (ex ALTRO). Pulizie e disinfestazione = sottocategoria di Servizi. diff_merceo: 210 righe spostate, 0 da/verso Non classificato. Nel diff, classificate male già da prima: «Sviluppo Web» Paparella e banchi inox Zingrillo in Manutenzioni e assistenza, «manutenzione piante» e sostituzioni pompe Zingrillo in Opere e migliorie.
2. **D-091 in produzione** (`edd5292`, colonna `preparazione.abbattimento` su Neon): conservazione +2 / -18 / ambiente; abbattimento a scelta per il +2, sempre per il -18. Stampa «Scheda di controllo prodotti abbattuti e stoccati» dal registro di Tracciabilità.
3. **UI 06/10:** Articoli = sezione unica fissa, ricerca anche per macro/categoria/sottocategoria/gruppo, via la «Coda righe non riconosciute» e il riepilogo per macro; intestazioni tabelle `sticky` vere sotto la barra; frutta e verdura tutta visibile e ordinabile (default aumento ultimo prezzo); tendina del Confronto con le scelte fisse in cima.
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
- **Non rigenerabile (input umano): `correzione`, `prezzi_base`, `unita_riferimento`, `zona_manuale`, `unita_manuale`, `preparazione*`, `utente`, `permesso_livello`, `audit`.**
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
- **In attesa di ok:** medie con UM miste (Acquisti, Confronto A/B, quantità Referenze); fix `check_periodo.js`.
- Check rossi già prima: `check_tabelle`, `check_tracciabilita` (cerca «Tracciabilità» ma `views2.js` la scrive con l'escape à), `smoke.js` (13 schede, incassi tolti con D-076): da riallineare.
- OMBRINA in due regole: decide la posizione. Base frutta e verdura = minimo (fragile → p10); L2 1,4% match sbagliati; `check_contratto.js` senza timeout.

## Credenziali e note a Walter
- `meduza` = accesso permanente, password in `data/segreti/gate.txt` (Pi). Ruotare = `web_hash.js --genera` + Vercel + redeploy. `data/segreti/utenze.txt`: da cancellare.
- 🔴 **Da revocare**: token Openapi produzione, PAT GitHub `admin:true`, credenziali Aruba, PAT fine-grained VS Code.
- **`mese verde ≠ soldi in banca`** (competenza, non cassa): da dire a voce.

## Repo e canale
`Pietro-Walter-Soriano/MarginMaster` (privato, `main` = produzione Vercel); `Gestionale_Meduza` congelato a `fcb3f1e`. `git pull --rebase` PRIMA di toccare file. Sul Pi i comandi li lancia Walter.

## Domande al cliente — blocco unico
1. **POS: quale, con che export/API?** ⛔ Senza: niente food cost. 2. **Chi compila le ricette** e la coda L2? 3. **Kg per collo** delle `CT` (serve anche ai kg di polpo). 4. Quota di variabilità (D-013). 5-6. Mastrini e commercialista. 7. Costi condivisi. 8. Scadenza attesa.
**Trovato nei dati:** Paparella n.54/55 del 07/09, 900 € l'una, stesso proforma n.38 — doppio addebito o rate non dichiarate.
