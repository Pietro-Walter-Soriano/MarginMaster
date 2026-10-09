# MEDUZA — STATE (≤5K, sempre caricato. Riscritto, non appeso)
**Cosa è:** gestionale + cruscotto di controllo per Meduza (Bisceglie). Prodotto **consegnabile e utilizzabile**, multi-tenant dal giorno zero. Solo **Parte 1 — Controllo di gestione**.
> Il *perché* sta in `DECISIONS.md` (109 voci), il perimetro in `SCOPE.md`. Qui sta solo **ciò che serve per ripartire**.

## Stato (2026-10-09)
- 🔴 **D-109 pushato, build FERMO al cancello 4/5 finché dal Pi non si applica lo schema** (3 colonne nuove su `preventivo_invio`: `inviata`, `segnata`, `segnata_da`). Poi redeploy da VS Code. «Inviata» si segna a mano, default «non inviata». `M.esc` ora escapa gli apici: prima un apostrofo nel nome («OLIO D'OLIVA») troncava le chiavi di prezzi base e promemoria salvati dall'elenco di Articoli.
- ⚠️ **Chiavi troncate da cercare in `prezzi_base`** (sola lettura, Pi): `SELECT chiave, prezzo, massimo, left(note,80), chi, aggiornato FROM prezzi_base WHERE tenant_id='meduza' AND length(chiave)-length(replace(chiave,'|',''))<2`. Quelle che escono sono valori scritti su un prodotto con apostrofo: si riscrivono sull'articolo giusto, poi si decide se cancellarle.
- **D-108 Preventivi in produzione** (deploy `dpl_7Gu24…` READY 09/10, 190 colonne su 20 tabelle): prodotti del periodo → lista (q.tà, unità, nota) → rubrica fornitori → WhatsApp (`wa.me`) / e-mail (`mailto:`) dal dispositivo di chi invia; storico; «+ Preventivo» nella scheda articolo. Prezzo e fornitore di oggi mai nel messaggio. Permesso `preventivi` (LV2 sì, LV3 no). Prossimo passo proposto: registrare le offerte ricevute e confrontarle col prezzo pagato.
- **D-107:** una sola funzione Vercel (`api/gate.js`), handler in `api/_rotte/`. Rotta nuova = file in `_rotte/` + riga in `ROTTE` (`check_rotte.js`).
- **D-106** scheda abbattimento che salva ogni cella (✓/✗), tabella `abbattimento_riga`. **D-105:** nessun foglio stampato si compila a penna.
- **D-098…D-104 in produzione** (contratto **`7701f60175bd`**): benchmark automatico = minimo fra i fornitori; Alert senza soglie; zona accanto al nome; Confronto per data d'acquisto col grafico e la fattura da ogni punto; Articoli più pulito.
- ⚠️ **Bicchieri Cartaria Leuci (0,39→0,54) da verificare sul Pi**: se non escono nella tabella del benchmark, descrizione o UM cambiate fra le fatture (serie spezzata).
- Non classificato 2,2%. Da confermare col cliente: Brooklyn, pizze di Simple, TORRENTE LOCONE, Teloni Sinisi. 8.060 fatture su Neon, 4 finestre.
- **Accessi (D-072/073/074):** LV1 dirigente, LV2/LV3 con 6 permessi. **Walter entra con `meduza`**. **Tony NON è ancora su Neon.** ⚠️ Schede di tracciabilità salvate prima del 30/09: date forse spostate di un giorno, da far verificare.
- «Da chiamare» ancora sbagliato in `alertAlti` del Cruscotto e nella spia del cockpit (D-077), da correggere con ok.
- **Notturno:** `meduza-notturno.timer` (03:15), esito in `tmp/notturno.stato.json`; >26 h senza passata → cartello rosso.
- **Perimetro:** `tenant.piva = IT08411150728`, `tenant_id = 'meduza'`, `tenant.nome` = «Meduza — Bisceglie» (firma dei preventivi).

## Come si tocca la produzione
```
cd /home/pi/.openclaw/workspace-meduza
set -a && . ./.env.local && set +a                    # SENZA, $DATABASE_URL_UNPOOLED e' vuota
node scripts/sync.js --schema --url="$DATABASE_URL_UNPOOLED"   # tabelle nuove (~5 s, idempotente)
node scripts/sync.js --url="$DATABASE_URL_UNPOOLED"   # dati (~50s)
git push origin main                                  # codice: pubblica da sé (D-051)
```
- **Classificazione / contratto:** push (build fermo al 5/5) → Pi: `pull` + `check_merceo` + `riclassifica` + `diff_merceo.js <commit di prima>` + `sync --url` → redeploy. `api/_lib/contratto.json` si rigenera con `web_guscio.js` e si committa insieme.
- **Schema:** push (build fermo al 4/5) → Pi: `pull` + `sync.js --schema --url=…` → redeploy (API Vercel, `POST /v13/deployments`).
- ⚠️ Con `.env.local` caricato, `sync.js` senza `--url` va su Neon (pooler). Sul Pi sempre `--url=…`.
- Sonda: `bash scripts/sonda_prod.sh 2 24m` (Pi). VS Code non ha `data/` né credenziali DB. Viste: `python scripts/seed.py` + i `check_*` jsdom (sintetici). API su Postgres vero: PGlite in `tmp/pglite` (`check_preventivi`).

## Architettura dati
- **Pi = fonte di verità** (XML → `data/reale/`); Neon = copia che serve il web. Neon `us-east-1` accanto alle funzioni `iad1`: non spostare una sola delle due.
- **Non rigenerabile (input umano): `correzione`, `prezzi_base`, `abbattimento_riga`, `unita_riferimento`, `zona_manuale`, `unita_manuale`, `preparazione*`, `preventivo_*`, `utente`, `permesso_livello`, `audit`.**
- Permessi: controllo in `A.accesso()` di ogni API, il client nasconde soltanto. Periodi: i giorni li conta solo `perGg()`.

## Classificazione
- Livelli: macro › categoria › sottocategoria › gruppo › zona › referenza. Decide `priorita`, **mai la posizione**. Zona a mano (`zona_manuale`) vince alla lettura. Macro = lettura, classe = contabilità. Niente jolly sotto 5 lettere fuori whitelist; misurare un token sul corpus prima di aggiungerlo.

## Aperti
- **🔴 `scripts/pubblica.sh` rotto**: la rotta è `git push`. Da riparare o cancellare.
- **Backup:** `backup_correzione.js` salva solo `correzione`; il resto dell'input umano no, e `data/backup/` è sullo stesso Pi.
- ⚠️ **Vercel Hobby = solo uso non commerciale**: serve Pro (20 $/mese + IVA). Decide Walter.
- Accessi: LV2/LV3 non cambiano da soli la password; `?tenant=` accettato da alcune API.
- Benchmark: «Pasta secca» una micro-categoria sola; il minimo è una riga sola (fragile → p10?).
- In attesa di ok: medie con UM miste; fix `check_periodo.js`. Check rossi già prima: `check_tabelle`, `check_tracciabilita` (1), `check_fornitori` (2/13, massimo su fornitore accorpato), `smoke.js`; `check_mobile`/`check_peso_payload` girano solo sul Pi.
- Mod 9.01 «Firma addetto operazione» vuota (decide il cliente). OMBRINA in due regole. `check_contratto.js` senza timeout.

## Credenziali e note a Walter
- `meduza` = accesso permanente, password in `data/segreti/gate.txt` (Pi). `data/segreti/utenze.txt`: da cancellare.
- 🔴 **Da revocare**: token Openapi produzione, PAT GitHub `admin:true`, credenziali Aruba, PAT fine-grained VS Code.
- **`mese verde ≠ soldi in banca`** (competenza, non cassa): da dire a voce.

## Repo e canale
`Pietro-Walter-Soriano/MarginMaster` (privato, `main` = produzione Vercel); `Gestionale_Meduza` congelato a `fcb3f1e`. `git pull --rebase` PRIMA di toccare file. Sul Pi i comandi li lancia Walter.

## Domande al cliente — blocco unico
1. **POS: quale, con che export/API?** ⛔ Senza: niente food cost. 2. **Chi compila le ricette**? 3. **Kg per collo** delle `CT`. 4. Quota di variabilità (D-013). 5-6. Mastrini e commercialista. 7. Costi condivisi. 8. Scadenza attesa.
**Trovato nei dati:** Paparella n.54/55 del 07/09, 900 € l'una, stesso proforma n.38 — doppio addebito o rate non dichiarate.
