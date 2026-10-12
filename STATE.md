# MEDUZA — STATE (≤5K, sempre caricato. Riscritto, non appeso)
**Cosa è:** gestionale + cruscotto di controllo per Meduza (Bisceglie). Prodotto **consegnabile e utilizzabile**, multi-tenant dal giorno zero. Solo **Parte 1 — Controllo di gestione**.
> Il *perché* sta in `DECISIONS.md` (121 voci), il perimetro in `SCOPE.md`. Qui sta solo **ciò che serve per ripartire**.

## Stato (2026-10-12)
- **D-118…D-121 Food cost attivo:** distinte come nel foglio Excel del cliente (costo/kg · scarto % · **grammi, sempre** · prezzo vendita → netto, moltiplicatore, food cost %; lo scarto divide). Import `.xlsx`/`.ods`/celle, o live col prodotto-fornitore e il prezzo dell'ultima fattura (mai salvato). **Gruppi** = titolo del file (o del foglio), emoji nel nome («🍕 Pizze», 🍕 da sola per «pizz…»), matita, cestino, si chiudono; ricerca in tutti o in uno; colonne ordinabili. **Soglia = food cost medio del menu**. Costo che manca: suggerita la media dello stesso ingrediente nel gruppo, applicata solo col clic. Litri = 1 kg; pezzi senza peso non contano. Da fare: provare il file Excel vero.
- **D-114:** cibo in KG col peso letto nella descrizione; Scheda › «⚖️ Unità di misura», Non classificato › «⚖️ Peso da scegliere».
- **D-115…D-117:** velocità (banco in `tmp/perf/`; resta: rami di Articoli all'apertura, 0,9 s su telefono); periodo d'apertura 12 mesi; menu laterale richiudibile.
- **D-113:** Benchmark unico; massimi a mano **da cancellare sul Pi** con `cancella_massimi.js`. **D-108…D-110:** Preventivi. **D-107:** rotta API nuova = file in `api/_rotte/` + riga in `ROTTE`.
- ⚠️ **Bicchieri Cartaria Leuci (0,39→0,54) da verificare sul Pi.** Non classificato 2,2%; da confermare: Brooklyn, pizze di Simple, TORRENTE LOCONE, Teloni Sinisi.
- **Accessi (D-072/073/074):** LV1 dirigente, LV2/LV3 con 7 permessi. **Walter entra con `meduza`**. **Tony NON è su Neon.** ⚠️ Schede di tracciabilità prima del 30/09: date forse spostate di un giorno.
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
- VS Code non ha `data/` né credenziali DB: viste con `python scripts/seed.py` + i `check_*` jsdom; API su PGlite in `tmp/pglite` (`check_preventivi`, `check_peso`, `check_foodcost`).

## Architettura dati
- **Pi = fonte di verità** (XML → `data/reale/`); Neon = copia che serve il web.
- **Non rigenerabile (input umano): `correzione`, `prezzi_base`, `abbattimento_riga`, `unita_riferimento`, `zona_manuale`, `unita_manuale`, `peso_manuale`, `distinta`, `preparazione*`, `preventivo_*`, `utente`, `permesso_livello`, `audit`.**
- Unità della riga: fattura → a mano (D-093) / gruppo (D-097) → KG col peso (D-114), tutto alla lettura nel client; la fattura resta su `umFatt`/`qtyFatt`/`umConv`.
- Permessi: controllo in `A.accesso()` di ogni API, il client nasconde soltanto. Periodi: i giorni li conta solo `perGg()`.
- Classificazione: macro › categoria › sottocategoria › gruppo › zona › referenza. Decide `priorita`. Zona a mano vince.

## Aperti
- **🔴 `scripts/pubblica.sh` rotto**: la rotta è `git push`. Da riparare o cancellare.
- **Backup:** `backup_correzione.js` salva solo `correzione`; il resto dell'input umano no, e sta sullo stesso Pi.
- ⚠️ **Vercel Hobby = solo uso non commerciale**: serve Pro (20 $/mese + IVA). Decide Walter.
- Accessi: LV2/LV3 non cambiano da soli la password; `?tenant=` accettato da alcune API.
- Benchmark: «Pasta secca» una micro-categoria sola; il minimo è una riga sola (fragile → p10?). Peso: il magazzino resta nell'unità della fattura; LT non diventa KG (nel food cost 1 l = 1 kg).
- Check rossi già prima: `check_tabelle`, `check_tracciabilita` (1), `smoke.js`; `check_mobile`/`check_peso_payload` solo sul Pi.

## Credenziali e note a Walter
- `meduza` = accesso permanente, password in `data/segreti/gate.txt` (Pi). `data/segreti/utenze.txt`: da cancellare.
- 🔴 **Da revocare**: token Openapi produzione, PAT GitHub `admin:true`, credenziali Aruba, PAT fine-grained VS Code.
- **`mese verde ≠ soldi in banca`** (competenza, non cassa): da dire a voce.

## Repo e domande al cliente
`Pietro-Walter-Soriano/MarginMaster` (`main` = produzione). `git pull --rebase` PRIMA di toccare file. Sul Pi i comandi li lancia Walter.
1. **POS: quale, con che export/API?** ⛔ Senza: food cost per piatto sì (D-118), margine sui piatti venduti no. 2. Chi compila le ricette? 3. Kg per collo delle `CT` senza peso in descrizione (D-114 legge quelli scritti). 4. Quota di variabilità. 5-6. Mastrini e commercialista. 7. Costi condivisi. 8. Scadenza. **Nei dati:** Paparella n.54/55 del 07/09, 900 € l'una, stesso proforma n.38.
