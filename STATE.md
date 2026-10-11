# MEDUZA — STATE (≤5K, sempre caricato. Riscritto, non appeso)
**Cosa è:** gestionale + cruscotto di controllo per Meduza (Bisceglie). Prodotto **consegnabile e utilizzabile**, multi-tenant dal giorno zero. Solo **Parte 1 — Controllo di gestione**.
> Il *perché* sta in `DECISIONS.md` (115 voci), il perimetro in `SCOPE.md`. Qui sta solo **ciò che serve per ripartire**.

## Stato (2026-10-11)
- **D-114: il cibo si conta in KG** col peso letto nella descrizione (`applicaUnita` in app.js): «PATATE STEAKHOUSE 2.5K» a 4,30/PZ = 1,72 €/kg. Più pesi → resta come in fattura e si sceglie; senza peso → «KG 🔒» con avviso. Scheda › «⚖️ Unità di misura», Non classificato › «⚖️ Peso da scegliere», bollino «⚖ da PZ». Tabella `peso_manuale` creata sul Pi l'11/10: tutto attivo. Da guardare sul sito: quanti in «Peso da scegliere», quanti senza peso.
- **D-115:** «Tutte le variazioni di prezzo» si carica al clic sulla sezione (o con la ricerca in cima ad Alert), non all'apertura di Alert.
- **D-113:** Alert › una sezione «Benchmark» per categoria › micro-categoria, massimo = prezzo reale più alto. Massimi a mano **da cancellare sul Pi** con `cancella_massimi.js` (prova, poi `--applica`).
- **D-108…D-110:** Preventivi online (proposto: registrare le offerte ricevute). **D-107:** rotta API nuova = file in `api/_rotte/` + riga in `ROTTE`.
- ⚠️ **Bicchieri Cartaria Leuci (0,39→0,54) da verificare sul Pi.** Non classificato 2,2%; da confermare: Brooklyn, pizze di Simple, TORRENTE LOCONE, Teloni Sinisi.
- **Accessi (D-072/073/074):** LV1 dirigente, LV2/LV3 con 6 permessi. **Walter entra con `meduza`**. **Tony NON è su Neon.** ⚠️ Schede di tracciabilità prima del 30/09: date forse spostate di un giorno.
- «Da chiamare» ancora sbagliato in `alertAlti` del Cruscotto e nella spia del cockpit (D-077).
- **Notturno:** `meduza-notturno.timer` (03:15), esito in `tmp/notturno.stato.json`; >26 h senza passata → cartello rosso.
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
- VS Code non ha `data/` né credenziali DB: viste con `python scripts/seed.py` + i `check_*` jsdom; API su PGlite in `tmp/pglite` (`check_preventivi`, `check_peso`).

## Architettura dati
- **Pi = fonte di verità** (XML → `data/reale/`); Neon = copia che serve il web.
- **Non rigenerabile (input umano): `correzione`, `prezzi_base`, `abbattimento_riga`, `unita_riferimento`, `zona_manuale`, `unita_manuale`, `peso_manuale`, `preparazione*`, `preventivo_*`, `utente`, `permesso_livello`, `audit`.**
- Unità della riga: fattura → a mano (D-093) / gruppo (D-097) → KG col peso (D-114), tutto alla lettura nel client; la fattura resta su `umFatt`/`qtyFatt`/`umConv`.
- Permessi: controllo in `A.accesso()` di ogni API, il client nasconde soltanto. Periodi: i giorni li conta solo `perGg()`.
- Classificazione: macro › categoria › sottocategoria › gruppo › zona › referenza. Decide `priorita`. Zona a mano vince.

## Aperti
- **🔴 `scripts/pubblica.sh` rotto**: la rotta è `git push`. Da riparare o cancellare.
- **Backup:** `backup_correzione.js` salva solo `correzione`; il resto dell'input umano no, e sta sullo stesso Pi.
- ⚠️ **Vercel Hobby = solo uso non commerciale**: serve Pro (20 $/mese + IVA). Decide Walter.
- Accessi: LV2/LV3 non cambiano da soli la password; `?tenant=` accettato da alcune API.
- Benchmark: «Pasta secca» una micro-categoria sola; il minimo è una riga sola (fragile → p10?). Peso: magazzino e food cost restano nell'unità della fattura; LT non diventa KG.
- Check rossi già prima: `check_tabelle`, `check_tracciabilita` (1), `smoke.js`; `check_mobile`/`check_peso_payload` solo sul Pi.

## Credenziali e note a Walter
- `meduza` = accesso permanente, password in `data/segreti/gate.txt` (Pi). `data/segreti/utenze.txt`: da cancellare.
- 🔴 **Da revocare**: token Openapi produzione, PAT GitHub `admin:true`, credenziali Aruba, PAT fine-grained VS Code.
- **`mese verde ≠ soldi in banca`** (competenza, non cassa): da dire a voce.

## Repo e domande al cliente
`Pietro-Walter-Soriano/MarginMaster` (`main` = produzione). `git pull --rebase` PRIMA di toccare file. Sul Pi i comandi li lancia Walter.
1. **POS: quale, con che export/API?** ⛔ Senza: niente food cost. 2. Chi compila le ricette? 3. Kg per collo delle `CT` senza peso in descrizione (D-114 legge quelli scritti). 4. Quota di variabilità. 5-6. Mastrini e commercialista. 7. Costi condivisi. 8. Scadenza. **Nei dati:** Paparella n.54/55 del 07/09, 900 € l'una, stesso proforma n.38.
