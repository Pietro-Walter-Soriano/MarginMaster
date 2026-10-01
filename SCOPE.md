# MEDUZA — Cruscotto di controllo · SCOPE Parte 1
Cliente: Meduza, Bisceglie (ristorante+pizzeria+lido+eventi+bar+DJ set)
Prodotto consegnabile e utilizzabile, multi-tenant dal giorno zero.
Fonte: `Elementi_per_realizzare_Cruscotto_di_controllo_Foodland.docx`
Perimetro deciso da Walter 2026-08-21: **solo Parte 1 (Controllo di gestione)**. Escluse Parte 2 (Marketing) e Parte 3 (Utility).

## ⚠️ Il perimetro "solo Parte 1" NON è autoconsistente
Tre dipendenze attraversano il confine. Vanno chiarite con il cliente PRIMA di pianificare i moduli che ne dipendono.

| # | Requisito in Parte 1 | Dipende da | Effetto se ignorato |
|---|---|---|---|
| D1 | "alimentare il magazzino […] per poter calcolare food cost" | Food Cost + magazzino = **Parte 3** | Senza food cost non esiste margine per piatto ⇒ crolla "margine per referenza" e "margine per cameriere" |
| D2 | ~~ROAS, CAC, costo per lead~~ | — | **CHIUSA 22/08 (D-011): fuori perimetro e rimossa dal codice** su decisione di Walter. Non è più una dipendenza. |
| D3 | coperti, scontrino medio, referenze, performance camerieri | **POS/cassa del locale** (non citato nel doc) | Senza integrazione cassa metà del cruscotto è vuota |

**Conseguenza operativa:** Parte 1 "pura" = solo l'asse costi/ricavi contabile. Tutto ciò che è per-piatto, per-cameriere e per-centro-di-lavoro richiede magazzino+foodcost (D1) e POS (D3).

## Moduli Parte 1 (decomposizione)
- **M1 Ingestione contabile** — costi fissi/variabili, personale, tassazione, ammortamenti, ricavi. Periodo selezionabile (g/sett/mese/anno).
- **M2 Acquisti & fornitori** — prezzo per prodotto/fornitore/tipologia, prezzo medio, quantità, serie storica, doppia finestra di confronto periodi.
- **M3 Alert prezzi** — scostamento vs ultimo prezzo pagato (soglia da definire).
- **M4 Magazzino** — giacenze tempo reale (carichi da fattura; scarichi ⇒ vedi D1/D3).
- **M5 Analisi costi** — costo per categoria, % su costi totali, % incidenza su ricavi, contribuzione al fatturato per categoria.
- **M6 Segmentazione ricavi** — per centro di lavoro (Ristorante/Pizzeria/Lido/Feste/DJ/Bar) e per referenza, con margine. Dipende D3.
- **M7 Budget & previsionale** — bilancio di previsione auto-popolato da anno precedente, modificabile, alert scostamenti.
- **M8 Stress test scenari** — ipotesi multiple, effetto su conto economico.
- **M9 Performance camerieri** — coperti, fatturato, scontrino medio, margine. Dipende D3 + D1.
- **M10 Cruscotto visuale** — metafora "cabina di pilotaggio", indicatori per area.
- **M11 Analisi AI** — grafici e commenti su filtri liberi.

## 🔴 Rischio n.1 — "cassetto fiscale"
Il doc dà per scontato di leggere dal cassetto fiscale. **Non esiste API pubblica** per accesso di terzi: si entra con SPID/CIE/CNS o tramite delega a intermediario abilitato (di norma il commercialista). Uno scraper su portale AdE è fragile e contrattualmente esposto.
**Rotte praticabili, in ordine di preferenza:**
1. **Fatture elettroniche via SDI** attraverso provider accreditato (XML strutturato = fornitore, prodotto, quantità, prezzo, lotto). È la vera fonte per M2/M3/M4.
2. **Export periodico dei mastrini** dal software del commercialista (CSV/XML) per M1.
3. Cassetto fiscale come riconciliazione manuale, non come feed automatico.
**Da decidere con il cliente prima di sviluppare i moduli che ne dipendono.**

## ❓ Sbloccanti (senza risposte non si pianifica)
1. Quale **POS/cassa** usa Meduza? (marca/modello, esiste export o API?)
2. Chi è il **commercialista**, quale software, che export produce?
3. Provider fatture elettroniche già attivo?
4. Il locale ha già anagrafica prodotti/ricette, o va costruita?
5. Scadenza attesa.
