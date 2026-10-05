/* MEDUZA · IL CONTRATTO FRA I DATI E IL CODICE. Unica fonte di verita' (D-049).
 *
 *   const C = require("../config/contratto.js");
 *   C.FINESTRE      → ["tutto","24m","12m","9m"]   le finestre PUBBLICATE
 *   C.MESI_DI[f]    → 24 | null                    quanti mesi vale l'etichetta
 *   C.versione()    → "a1b2c3d4e5f6"               chi ha calcolato il payload
 *
 * ============================ PERCHE' ESISTE QUESTO FILE ============================
 *
 * PROBLEMA 1 — L'ELENCO DELLE FINESTRE VIVEVA IN QUATTRO POSTI.
 * `MESI_DI` in sync.js (sei etichette), il default `--finestre=24m,9m` sempre in sync.js,
 * `FINESTRE` in api/dati.js (quattro), la stringa in notturno.sh (quattro). Quattro copie
 * dello stesso fatto divergono sempre, e il primo posto in cui la divergenza si vede e' lo
 * schermo del cliente: il 16/09 `tutto` e `12m` — cioe' il default del cruscotto — sono
 * rimaste indietro di due deploy mentre `24m` era aggiornata. Nessun errore da nessuna
 * parte. Aggiungere una finestra deve essere UNA riga in UN file.
 *
 * PROBLEMA 2 — IL PAYLOAD NON DICHIARAVA CHI L'AVEVA CALCOLATO.
 * `meta` portava `generato`, `fonte`, `periodo`: niente che dicesse con quale versione
 * delle metriche era stato prodotto. Quindi nessuno strato poteva accorgersi di servire
 * CODICE NUOVO SU PAYLOAD VECCHIO: i campi nuovi arrivano `undefined`, le viste li
 * disegnano come "—" o 0, e il cruscotto mente con la faccia sicura di sempre.
 * La versione viaggia col dato: build_reale la scrive in `meta.contratto`, sync la salva
 * in `payload_cache.contratto`, web_guscio la incide nell'artefatto deployato, api/dati
 * confronta e RIFIUTA. Un 409 leggibile invece di un 200 che inganna.
 *
 * ============================ COS'E' LA VERSIONE, ESATTAMENTE ============================
 * L'hash del sorgente che COSTRUISCE il payload: `scripts/build_reale.js`, unica
 * implementazione delle metriche (D-033), piu' questo file (cambia l'elenco delle
 * finestre = cambia cio' che deve esistere nel database).
 *
 * NON e' l'hash delle viste (`src/views*.js`, `src/cockpit.js`, `src/app.js`). Le viste
 * LEGGONO il payload: se cambia solo il disegno, i dati in cache sono ancora esatti e
 * pretendere un sync sarebbe un allarme inutile che insegna a ignorare gli allarmi.
 *
 * MA COMPRENDE LA CLASSIFICAZIONE (aggiunto il 17/09). Buco misurato: una regola nuova in
 * `config/merceologia.json` cambia le CATEGORIE, cioe' i numeri che il cliente legge nei
 * grafici, e il contratto NON si muoveva. Conseguenza: modifica pushata, deploy promosso,
 * cancello soddisfatto, e il cruscotto mostra le categorie vecchie senza un solo errore --
 * esattamente il difetto che questo file esiste per chiudere, entrato dalla porta accanto.
 * Erano gia' due elenchi separati: questo, e quello di `riclassifica.js` che decide quando
 * la cache decade. Due elenchi dello stesso fatto divergono sempre (PROBLEMA 1 qui sopra,
 * pagato con quattro copie delle finestre). Ora l'elenco vive QUI e `riclassifica.js` lo
 * legge: aggiungere un file di regole e' una riga in un file.
 *
 * TRADE-OFF DICHIARATO: un commento cambiato in build_reale.js cambia l'hash e pretende
 * un sync (~70 s). Costo del falso positivo: 70 secondi. Costo del falso negativo: il
 * cliente legge KPI vecchi credendoli nuovi. Non e' un confronto.
 *
 * PERCHE' L'HASH DEL FILE E NON UN NUMERO DI VERSIONE A MANO: un numero da incrementare
 * e' esattamente la cosa che si dimentica, ed e' il difetto che questo file esiste per
 * chiudere. L'hash non si dimentica.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");

/* Le finestre PUBBLICATE, in ordine di ampiezza. Questo elenco e':
 *   · cio' che `sync.js` rigenera quando non gli si dice altro,
 *   · cio' che `notturno.sh` scrive ogni notte,
 *   · cio' che `api/dati.js` ammette,
 *   · cio' che `pubblica.sh` pretende presente PRIMA di toccare Vercel.
 * `tutto` sta per primo perche' e' il default del cruscotto (D-039, src/boot.js): e' la
 * finestra che il cliente apre per prima, quindi la prima che deve essere fresca. */
const FINESTRE = ["tutto", "24m", "12m", "9m"];

/* Quanti mesi vale ogni etichetta. `null` = tutto lo storico.
 * Le etichette NON pubblicate restano qui come traduzione ammessa per un `--finestre=`
 * manuale a mano (una sonda, un test), ma non entrano in FINESTRE: cio' che il sito
 * ammette e' l'elenco pubblicato, non tutto cio' che lo script sa calcolare. */
const MESI_DI = { "3m": 3, "6m": 6, "9m": 9, "12m": 12, "24m": 24, "tutto": null };

/* I file che determinano COME le righe vengono classificate: L0 merceologia, L1 conti,
 * L2 referenze, centri di lavoro. Cambiarne uno cambia le categorie a schermo, quindi i
 * numeri: il payload va rifatto.
 *
 * QUESTO ELENCO E' LA FONTE UNICA anche per `riclassifica.js`, che se ne serve per decidere
 * se la cache di classificazione decade (59.356 righe: si ricalcola tutto o niente).
 * Prima erano due elenchi identici in due file, cioe' PROBLEMA 1 di questo header in attesa
 * di succedere: chi aggiunge un file di regole ne aggiorna uno e non l'altro, e a quel punto
 * o la cache non decade (categorie vecchie con regole nuove) o il contratto non si muove
 * (deploy promosso su dati vecchi). Percorsi relativi, cosi' l'hash non dipende da dove sta
 * il repo sul disco. */
const CLASSIFICAZIONE = [
  "config/merceologia.json", "config/conti.json", "config/tassonomia.json",
  "config/centri.json", "config/lessico_ai.json",
  "src/match.js", "src/merceologia.js", "src/centro.js",
  /* D-087: il nome di ogni fornitore nel payload (UNIVERSALAB SRLS = UNIVERSALAB S.R.L.S.) */
  "src/fornitore.js",
];

/* I sorgenti che determinano la FORMA e i NUMERI del payload. Ordine fisso: l'hash di un
 * insieme non deve dipendere da come lo si elenca. */
const SORGENTI = [
  path.join(ROOT, "scripts", "build_reale.js"),
  path.join(__filename),
  ...CLASSIFICAZIONE.map((rel) => path.join(ROOT, rel)),
];

let _cache = null;
function versione() {
  if (_cache) return _cache;
  const h = crypto.createHash("sha256");
  for (const f of SORGENTI) {
    /* Se un sorgente manca si MUORE, non si degrada a "sconosciuto": una versione
     * fittizia farebbe passare il confronto e riaprirebbe esattamente il buco che
     * questo file chiude. */
    if (!fs.existsSync(f)) {
      throw new Error(`config/contratto.js: manca il sorgente ${path.relative(ROOT, f)}, ` +
        `non posso calcolare la versione del contratto`);
    }
    h.update(path.basename(f)).update("\0").update(fs.readFileSync(f)).update("\0");
  }
  _cache = h.digest("hex").slice(0, 12);
  return _cache;
}

/* Il manifest che va DEPLOYATO accanto alle funzioni: l'artefatto in produzione non ha
 * `scripts/`, quindi non puo' ricalcolare l'hash. Lo porta scritto dentro, inciso da
 * web_guscio.js al momento del build — cioe' dallo stesso gesto che produce il codice
 * di cui dichiara la versione.
 *
 * NIENTE TIMESTAMP QUI DENTRO (rettifica del 17/09). Prima il manifest portava
 * `inciso: new Date()`, e la conseguenza era che ogni build riscriveva un file TRACCIATO
 * in git con un valore diverso: albero sporco a ogni `web_guscio.js`, cioe' esattamente la
 * condizione che AGENTS.md vieta ("albero sporco -> non si lavora") prodotta dal nostro
 * stesso build. Peggio: con il deploy da push, un file che cambia da solo e' un commit di
 * rumore fra due macchine, e il rumore nasconde il diff che conta — quello della versione.
 * Il manifest e' ora una FUNZIONE PURA dei sorgenti: stesso codice = stesso file, byte per
 * byte. Se il diff lo mostra cambiato, le metriche sono cambiate davvero, e quel commit
 * richiede anche un sync. Quando e' stato costruito lo dice git, che lo sa meglio. */
function manifest() {
  return { versione: versione(), finestre: FINESTRE };
}

module.exports = { FINESTRE, MESI_DI, CLASSIFICAZIONE, versione, manifest };
