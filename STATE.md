
# MEDUZA — STATE (≤5K, sempre caricato. Riscritto, non appeso)
**Cosa è:** gestionale + cruscotto di controllo per Meduza (Bisceglie). Prodotto **consegnabile e utilizzabile**, multi-tenant dal giorno zero. Solo **Parte 1 — Controllo di gestione**.
> Il *perché* sta in `DECISIONS.md` (90 voci), il perimetro in `SCOPE.md`. Qui sta solo **ciò che serve per ripartire**.

## Stato (2026-10-05 sera)
1. **D-089 + D-090 in produzione dal 05/10 ~21:00** (`38983da`, contratto **`47b48007bd25`**, payload 20:58, `dpl_FRp8Gow…`; tabella `zona_manuale` su Neon; «tutto» 2,73 MB gz, era 2,50, per il gruppo sulle righe). Elemento base: Pesce › Molluschi cefalopodi › **Polpo › Senegal / Mauritania / Marocco / Tunisia / Gambia / Indopacifico / Mediterraneo / Categoria non riconosciuta**, con kg del periodo per unità di misura. In «Categoria non riconosciuta» la zona si assegna a mano (descrizione + fornitore, ricordata per le fatture nuove, permesso prezzi base). Scoperto e corretto: il **gruppo (D-050) non era mai arrivato nel payload** ⇒ dopo il rilascio il quarto livello compare in tutte le sottocategorie. Primo giro sul Pi: 35 descrizioni senza zona, diff_merceo 0 righe cambiate di voce. Prossimi elementi base: calamaro e gli altri, criterio da chiedere a Walter.
2. **In produzione** fino a D-088 (`203ea2e` + UI `82f54c8` del 05/10 20:36, payload 16:37): Non classificato **2,2%** (69.038 €, 4.170 righe); coerenza col fornitore (D-079), esatte del cliente anche per fornitore (D-085/087/088), un fornitore un nome (D-087), prezzo massimo frutta e verdura (D-083). Da confermare col cliente: Brooklyn (gomma o gelato?), pizze di Simple (merce o pasti del personale?), TORRENTE LOCONE «CONF. 12 BOTTIGLIE DA 0.50 LT», Teloni Sinisi cespite.
3. **Dati:** 8.059 fatture su Neon, 4 finestre.
4. **Accessi (D-072/073/074):** LV1 dirigente, LV2/LV3 con 5 permessi. **Walter entra sempre con `meduza`**. **Tony NON è ancora su Neon:** Walter lo crea dal pannello. Registro modifiche append-only (`audit`). ⚠️ Schede di tracciabilità salvate prima del 30/09: date forse spostate di un giorno (fix `isoLocale`), da far verificare.
5. «Da chiamare» ancora sbagliato in `alertAlti` del Cruscotto e nella spia del cockpit (D-077), da correggere con ok.
6. **Notturno:** systemd `meduza-notturno.timer` (03:15, D-061), 5 stadi sotto `flock`, esito in `tmp/notturno.stato.json`; >26 h senza passata riuscita → cartello rosso (D-060).
7. **Perimetro:** `tenant.piva = IT08411150728` (più di una P.IVA cessionaria ⇒ il sync si ferma), `tenant_id = 'meduza'`.

## Come si tocca la produzione
```
node scripts/sync.js --url="$DATABASE_URL_UNPOOLED"   # dati (~50s). SENZA --url va sul DB del Pi!
git push origin main                                  # codice: pubblica da sé (D-051)
```
- **Classificazione / contratto:** push (build fermo al 5/5) → Pi: `pull` + `check_merceo` + `riclassifica` + `diff_merceo.js <commit di prima>` + `sync --url` → redeploy (API Vercel). `api/_lib/contratto.json` si rigenera con `web_guscio.js` e si committa insieme.
- **Tabelle nuove in `schema.sql`:** prima `sync.js --schema --url=…`, poi il push.
- **⚠️ Con `.env.local` caricato nell'ambiente `sync.js` senza `--url` va su Neon (pooler)**, non sul locale. Sul Pi sempre `--url=…`.
- Sonda: `bash scripts/sonda_prod.sh 2 24m` (Pi). VS Code non ha `data/` né credenziali DB: i check sul reale girano solo sul Pi. Viste: `python scripts/seed.py` + `check_zone`/`check_alert_filtri`/`check_confronto` (jsdom, sintetici).

## Architettura dati
- **Pi = fonte di verità** (XML → `data/reale/`); Neon = copia che serve il web (D-035/036).
- **Non rigenerabile (input umano): `correzione`, `prezzi_base`, `unita_riferimento`, `zona_manuale`, `preparazione*`, `utente`, `permesso_livello`, `audit`.**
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
- Check rossi già prima: `check_tabelle`, `check_tracciabilita`, `smoke.js` (13 schede, incassi tolti con D-076): da riallineare.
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
