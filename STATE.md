
# MEDUZA — STATE (≤5K, sempre caricato. Riscritto, non appeso)
**Cosa è:** gestionale + cruscotto di controllo per Meduza (Bisceglie). Prodotto **consegnabile e utilizzabile**, multi-tenant dal giorno zero. Solo **Parte 1 — Controllo di gestione**.
> Il *perché* sta in `DECISIONS.md` (88 voci), il perimetro in `SCOPE.md`. Qui sta solo **ciò che serve per ripartire**.

## Stato (2026-10-05)
1. **D-079 + D-080 in produzione dal 03/10 19:37** (`2ca27b3`, contratto **`112ca64e68e8`**, payload 17:29): Semestre, Registro modifiche cercabile, macro ATTREZZATURE E MATERIALI (Attrezzature = ex Cespiti, Materiali = ex Non food) e MARKETING E COMUNICAZIONE, Materiale di consumo, Utensili e piccola attrezzatura, spiaggia unificata, ricotta/pecora fuori dai cespiti, **coerenza col fornitore** (profilo su tutte le righe tranne finanziarie e tecniche): 87 profili su 361 fornitori (62 F&B, 25 materiali), 118 righe spostate (2.759 €), 353 dedotte (9.049 €), Non classificato 4,6% (era 5,3%). Elenco in `classificate.json` · `coerenza_fornitori.esempi`.
1b. **D-083 in produzione dal 04/10 12:56** (`654d5d5`): prezzo massimo d'acquisto di frutta e verdura, colonna `prezzi_base.massimo` su Neon e sul locale del Pi, `check_acid` 22/22 sul Pi.
1c. **D-085 in produzione dal 04/10 15:06** (`efc3ae0`, contratto **`1ae6daebf70f`**, payload 13:05): 119 articoli del cliente tolti da «Non classificato», blocco `esatte` (PLOSE, CIME). Non classificato **4,3%** (134.802 €, 5.593 righe; era 4,6%), copertura L0 95,7% degli euro.
1d. **D-086 in produzione dal 04/10 15:56** (`c104abb`, contratto **`7e9fd908ac74`**, payload 13:54): 109 articoli dei 24 mesi tolti da «Non classificato»; voci nuove Piatti pronti, Servizi › Pasti e ristorazione, Carne › Agnello. Non classificato **3,9%** (122.815 €, 5.178 righe), copertura L0 96,1% degli euro. Da confermare col cliente: Brooklyn (gomma o gelato?), pizze di Simple (merce o pasti del personale?). Visto e non toccato: QUOTA FISSA ACQUA finisce in Energia elettrica.
1e. **D-087 in produzione dal 05/10 13:47** (`8740bdd`, contratto **`465a4d89d7c9`**, payload 11:45): un fornitore, un nome (`src/fornitore.js`: 44 modi di scrivere accorpati in 22 fornitori, es. MAISONFOOD SRL ← MAISONFOOD s.r.l., INGROSSO NAPOLETANO S.R.L. ← SRL); DOC di I Masanielli = pizza; QUOTA FISSA ACQUA in Acqua e fognatura; esatte per fornitore. Non classificato 3,9% (122.899 €, 5.180 righe: le +2 righe erano DIAVOLA di Fuscos e MARGHERITA di I Masanielli, sistemate in D-088).
1f. **D-088 in produzione dal 05/10 18:40** (`203ea2e`, contratto **`05871504e321`**, payload 16:37): esatte delle pizze valide per Simple, Fuscos e I Masanielli (`fornitore` può essere un elenco); la lista del cliente di non classificati tradotta in parole, con 4 sottocategorie nuove (Attrezzature › Arredo e complementi, Materiali › Cancelleria e ufficio, Partite finanziarie › Imposte, tasse e bolli, Marketing › Insegne e segnaletica); secondo giro sui primi 30 non classificati (arredo su misura = cespite, casse audio Pro Music, Teloni Sinisi); terzo giro sugli spostamenti sbagliati del diff (onorari del commercialista, vernici, opere). Non classificato **2,2%** (69.038 €, 4.170 righe; era 122.899 €). `diff_merceo afadc78`: 49 righe spostate fra voci, tutte volute, 0 tornate senza voce. Banco 712 casi. Nuovo `scripts/diff_merceo.js afadc78` sul Pi: righe spostate fra voci, da guardare prima del sync. Lasciati come stanno (Walter non sa, 05/10): TORRENTE LOCONE «CONF. 12 BOTTIGLIE DA 0.50 LT» non classificato (olio o acqua?), Teloni Sinisi cespite.
2. **Dati:** 8.059 fatture su Neon, payload delle 4 finestre del 05/10 16:37 al contratto `05871504e321`.
3. **Accessi (D-072/073/074):** LV1 dirigente, LV2/LV3 con 5 permessi. **Walter entra sempre con `meduza`** (LV1 fisso, fuori dal pannello). **Tony NON è ancora su Neon:** Walter lo crea dal pannello. Registro modifiche append-only (`audit`, stessa transazione del dato), dal 03/10 con ricerca, filtri e ordine. ⚠️ Schede di tracciabilità salvate prima del 30/09: date forse spostate di un giorno (fix `isoLocale`), da far verificare.
4. **In produzione dal 30/09:** «Apri fattura» dall'XML originale (D-075, `fattura_documento`, allegati restano sul Pi), Articoli e Alert snelliti (D-076), riquadri Alert con «i» e «Da chiamare» corretto (D-077; stesso difetto ancora in `alertAlti` del Cruscotto e nella spia del cockpit, da correggere con ok), 23 correzioni del cliente come regole (D-078).
5. **Notturno:** systemd `meduza-notturno.timer` (03:15, `Persistent=true`, D-061), 5 stadi sotto `flock`, esito in `tmp/notturno.stato.json`; >26 h senza passata riuscita → cartello rosso (D-060).
6. **Perimetro:** `tenant.piva = IT08411150728` (più di una P.IVA cessionaria ⇒ il sync si ferma), `tenant_id = 'meduza'`.

## Come si tocca la produzione
```
node scripts/sync.js --url="$DATABASE_URL_UNPOOLED"   # dati (~50s). SENZA --url va sul DB del Pi!
git push origin main                                  # codice: pubblica da sé (D-051)
```
- **Classificazione / contratto:** push (build fermo al 5/5) → Pi: `pull` + `check_merceo` + `riclassifica` + `diff_merceo.js <commit di prima>` (righe spostate fra voci: le parità che il banco non vede) + `sync --url` → redeploy (API Vercel). `api/_lib/contratto.json` si rigenera con `web_guscio.js` e si committa insieme.
- **Tabelle nuove in `schema.sql`:** prima `sync.js --schema --url=…`, poi il push (altrimenti `check_schema_db` ferma il deploy).
- **⚠️ Con `.env.local` caricato nell'ambiente (`set -a; . ./.env.local`) `sync.js` senza `--url` va su `DATABASE_URL`, cioè Neon (pooler), non sul locale** (`url()` in sync.js guarda prima l'ambiente). Sul Pi si passa sempre `--url="$DATABASE_URL_LOCAL"` o `--url="$DATABASE_URL_UNPOOLED"`. Il notturno lo fa già.
- `DATABASE_URL` = pooler · `DATABASE_URL_UNPOOLED` = diretta. Sonda: `bash scripts/sonda_prod.sh 2 24m` (Pi).
- VS Code non ha `data/` né credenziali DB: i check sul reale (`check_merceo` [3], `check_carico`, `check_ingest`) girano solo sul Pi.

## Architettura dati
- **Pi = fonte di verità** (XML → `data/reale/`); Neon = copia che serve il web (D-035/036).
- **Non rigenerabile (input umano): `correzione`, `prezzi_base`, `unita_riferimento`, `preparazione*`, `utente`, `permesso_livello`, `audit`.**
- `payload_cache`: `generato` = quando sono calcolati i numeri; `verificato` = ultima notturna riuscita.
- Permessi: controllo in `A.accesso()` di ogni API, il client nasconde soltanto. *Dati contabili* è un blocco unico.
- Periodi: i giorni li conta solo `perGg()` in `src/app.js`; preset a mesi = a calendario (Trimestre, Semestre, 12/24 mesi).

## Classificazione (L0)
- La decide `priorita`, **mai la posizione** (0 normale · 10 forma > ingrediente · 20 natura contabile · 25 consumo che nomina la macchina). `check_merceo` rimescola le regole: spostarne una lo fa diventare rosso.
- Macro = lettura, **classe = contabilità** (costi fissi e food cost leggono la classe).
- Coerenza col fornitore (D-079): profilo per famiglia ≥85% su ≥10 righe; sposta solo se una regola della famiglia giusta legge la descrizione; deduce solo da fornitori di una sottocategoria. `blocca_fornitore` sulle richieste esplicite del cliente.
- Niente jolly sotto 5 lettere fuori whitelist; misurare un token sul corpus prima di aggiungerlo.

## Aperti
- **🔴 `scripts/pubblica.sh` rotto** (exit 127): la rotta è `git push`. Da riparare o cancellare.
- **Backup:** `backup_correzione.js` salva solo `correzione`; fuori `prezzi_base`, `unita_riferimento`, `preparazione*`, `utente`, `permesso_livello`, `audit`. `data/backup/` è sullo stesso Pi.
- Accessi: LV2/LV3 non cambiano da soli la password; `?tenant=` accettato da alcune API; ordine del bundle hardcoded senza `views_accessi` in `build_reale.js`, `check_freschezza.js`, `check_tabelle.js`.
- **In attesa di ok:** medie con UM miste (Acquisti, Confronto A/B, quantità Referenze); fix `check_periodo.js`.
- Check rossi già prima: `check_tabelle` (Alert 109 righe su 400), `check_tracciabilita` (escape), `smoke.js` (aspetta 13 schede e gli incassi tolti con D-076): da riallineare.
- OMBRINA in due regole (fresco e lavorato): decide la posizione.
- Base frutta e verdura = minimo del periodo (fragile → p10); unità di riferimento = proposta (rimedio vero: codice articolo FatturaPA); Tracciabilità Passo 2 bloccata su POS e ricette; `check_prezzi_base` 2 anomalie di dati (CREMA, OLIVE); L2 1,4% match sbagliati; `check_contratto.js` senza timeout.

## Credenziali e note a Walter
- `meduza` = accesso permanente di Walter, password in `data/segreti/gate.txt` (Pi, 600). Hash = `MEDUZA_PASS_HASH` (riga Production). Ruotare = `web_hash.js --genera` + Vercel + redeploy.
- Password utenti (D-073): leggibili solo entrando con `meduza`; ruotare `MEDUZA_COOKIE_SECRET` le rende illeggibili. Usare le proposte (↻). `data/segreti/utenze.txt`: da cancellare.
- 8 login falliti per IP ⇒ 429 per 15 min.
- 🔴 **Da revocare**: token Openapi produzione, PAT GitHub `admin:true`, credenziali Aruba, PAT fine-grained VS Code.
- **`mese verde ≠ soldi in banca`** (competenza, non cassa): da dire a voce.

## Repo e canale
`Pietro-Walter-Soriano/MarginMaster` (privato, `main` = produzione Vercel); `Gestionale_Meduza` congelato a `fcb3f1e`. **Due macchine, un sorgente:** `git pull --rebase` PRIMA di toccare file. Sul Pi i comandi li lancia Walter. Bot @meduza_gestionale_bot (DM solo Walter).

## Domande al cliente — blocco unico
1. **POS: quale, con che export/API?** ⛔ Senza: niente food cost. 2. **Chi compila le ricette** e chi smaltisce la coda L2? 3. **Kg per collo** delle `CT`. 4. Quota di variabilità (D-013). 5-6. Mastrini e commercialista. 7. Costi condivisi. 8. Scadenza attesa.
**Trovato nei dati:** Paparella n.54/55 del 07/09, 900 € l'una, stesso proforma n.38 — doppio addebito o rate non dichiarate.
