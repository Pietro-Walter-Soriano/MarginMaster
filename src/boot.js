/* MEDUZA · avvio nel modo SERVITO DA DATABASE (D-035).
 *
 * Nel modo single-file i dati sono cotti nell'HTML e l'app parte da sola. Qui il
 * guscio arriva vuoto e i dati vengono chiesti a runtime, quindi l'ordine conta:
 * l'app legge `DATA` alla PRIMA riga (`const D = DATA`) e disegna subito. Percio'
 * `app.js` NON e' dentro questa pagina: viene aggiunto al DOM solo DOPO che i dati
 * sono arrivati. Se fosse un tag <script> normale, il browser lo eseguirebbe prima
 * della fetch e il cruscotto si troverebbe DATA=null.
 *
 * Perche' non `eval` del codice dell'app: un errore dentro eval perde riga e file
 * nello stack, e questo cruscotto ha 2.400 righe di viste. Un <script src> tiene
 * gli stack leggibili.
 *
 * Perche' non un JSON per vista (`/api/dati?vista=…`): le viste incrociano periodi e
 * categorie in continuazione e ricalcolano lato client a ogni cambio di tab. A 0,97 MB
 * gzip per 24 mesi, la fetta per vista aggiungerebbe N round-trip su rete mobile per
 * risparmiare banda che non e' il collo di bottiglia. Il giorno in cui il corpus
 * cresce, il taglio si fa per FINESTRA (il parametro c'e' gia'), non per vista.
 */
(function () {
"use strict";
const q = new URLSearchParams(location.search);
/* Il default e' TUTTO lo storico (2021-02-03 →), non una finestra corta.
 * Il cliente ha comprato l'analisi del suo storico: aprire il cruscotto e leggere
 * "dati 2024-09-12 → 2026-09-12" fa sembrare che i dati piu' vecchi non ci siano.
 * Un utente non sa che esiste `?finestra=`, quindi un default che nasconde meta'
 * del corpus e' un default sbagliato — non un'ottimizzazione. Costo misurato:
 * 2,83 MB gzip in 2,3 s contro 0,97 MB in 1,2 s. Un secondo, una volta, al caricamento.
 * Le finestre corte restano raggiungibili con `?finestra=24m|12m|9m` per le linee lente. */
const FIN = q.get("finestra") || "tutto";
let GEN = null;   // X-Meduza-Generato:  quando il DATABASE e' stato aggiornato
let VER = null;   // X-Meduza-Verificato: quando il notturno ha girato per intero l'ultima volta

const stato = document.getElementById("boot");

/* ATTESA E GUASTO NON SI DICONO NELLO STESSO MODO.
 * Qui c'era una sola funzione e l'attesa era una frase in un riquadro: "Carico i dati—,
 * finestra tutto". Per il secondo che passa fra l'HTML e /api/dati quello e' il primo
 * oggetto della pagina, e un riquadro di testo bordato si legge come un avviso: sembra
 * che qualcosa sia andato storto proprio mentre non e' andato storto niente. Una rotella
 * dice "sto lavorando" senza affermare nulla, e "finestra tutto" non era comunque
 * un'informazione per il cliente (e' un parametro nostro, resta nell'URL).
 * Gli ERRORI restano testo, e con il riquadro: quelli vanno letti. */
const rotella = () => {
  if (!stato) return;
  stato.classList.remove("msg");
  stato.innerHTML = "<div class='spinner'></div>";
  stato.hidden = false;
};
const dillo = (titolo, dettaglio) => {
  if (!stato) return;
  stato.classList.add("msg");
  stato.innerHTML = "<b>" + titolo + "</b>" + (dettaglio ? "<div class='bd'>" + dettaglio + "</div>" : "");
  stato.hidden = false;
};

/* IL CODICE SI SCARICA SUBITO, IN PARALLELO AI DATI; SI ESEGUE SOLO QUANDO DATA E' PRONTO (D-116).
 * Prima le tre richieste andavano in fila: /api/dati, poi /api/prezzi_base, poi /app.js, ognuna con
 * la sua attesa di rete (misurato in Chrome: /app.js partiva 1,9 s dopo l'apertura). Ora /app.js si
 * chiede appena la pagina parte e il suo testo aspetta in memoria; quando i dati ci sono, diventa
 * uno <script> col nome `/app.js` (sourceURL): negli errori file e righe restano leggibili come con
 * src. Se la richiesta anticipata non va, si torna alla strada di prima (<script src>), che dice
 * l'errore se /app.js non risponde. */
const testoApp = fetch("/app.js", { credentials: "same-origin" })
  .then(function (r) { return r.ok ? r.text() : null; })
  .catch(function () { return null; });
/* L'app si aggiunge al DOM solo quando DATA e' pronto (vedi sopra). */
function avviaApp() {
  if (stato) stato.hidden = true;
  testoApp.then(function (js) {
    const s = document.createElement("script");
    if (js) {
      s.textContent = js + "\n//# sourceURL=" + location.origin + "/app.js";
      document.body.appendChild(s);
      return;
    }
    s.src = "/app.js";
    s.onerror = function () { dillo("Non riesco a caricare l'applicazione.", "/app.js non risponde."); };
    document.body.appendChild(s);
  });
}

/* LIVELLO SENZA DATI CONTABILI (D-072). Il gate scrive i permessi nella pagina
   (window.MEDUZA_SESSIONE) proprio perche' si decida QUI, prima di chiedere /api/dati:
   chiederlo per sentirsi dire 403 metterebbe un errore a schermo davanti a chi non ha
   sbagliato niente. L'app parte con un payload VUOTO che si dichiara tale
   (meta.senza_contabili): non e' un dato finto (D-009) perche' nessuna scheda che mostra
   numeri si apre — views2.js le toglie dal menu — e la banda "dimostrativo" non compare.
   Senza MEDUZA_SESSIONE (vecchio gate, file singolo) si resta sul percorso di sempre. */
const SESS = window.MEDUZA_SESSIONE || null;
/* SOLO FOOD COST (D-308): chi ha il Food cost ma non i dati contabili riceve da /api/dati_foodcost le sole righe di acquisto di cibo e bevande. Nessuna scheda contabile
   si apre (views2.js le toglie dal menu, come per chi non ha niente) e le scelte condivise partono lo stesso, ma filtrate dal server. */
const SOLO_FC = !!(SESS && SESS.permessi && SESS.permessi.contabili !== true && SESS.permessi.foodcost === true);
if (SESS && !SOLO_FC && !(SESS.permessi && SESS.permessi.contabili === true)) {
  /* Il periodo qui non descrive dati (non ce ne sono): e' il dominio del selettore di
     periodo, che per questo livello filtra solo le schede di Tracciabilita'. Con da = a = oggi
     il periodo di default (12 mesi) si ridurrebbe a "solo oggi", e le schede di ieri sparirebbero.
     Data LOCALE, non toISOString(): fra mezzanotte e le 2 quella e' ancora ieri. */
  const n = new Date();
  const oggi = n.getFullYear() + "-" + String(n.getMonth() + 1).padStart(2, "0") + "-"
    + String(n.getDate()).padStart(2, "0");
  DATA = {
    meta: { fonte: "nessuna", senza_contabili: true, periodo: { da: "2020-01-01", a: oggi },
      assenti: {}, viste_spente: {} },
    ricavi: [], acquisti: [], referenze: [], costi_fissi: {},
  };
  avviaApp();
  return;
}

rotella();

/* I benchmark salvati dall'utente partono insieme ai dati (D-116): non dipendono da loro, e in fila
   costavano un'altra attesa di rete prima di poter disegnare. Si leggono quando i dati sono arrivati. */
const prezziBase = fetch("/api/prezzi_base", { credentials: "same-origin" })
  .then(function (r) { return r.ok ? r.json() : null; })
  .catch(function () { return null; });

fetch((SOLO_FC ? "/api/dati_foodcost" : "/api/dati") + "?finestra=" + encodeURIComponent(FIN), {
  credentials: "same-origin",
  headers: { "Accept": "application/json" },
}).then(function (r) {
  /* 401 = cookie scaduto mentre la pagina era aperta. Il rimedio e' il login, non un
     messaggio d'errore: si ricarica la radice, che e' il gate. */
  if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
  /* 403 = il livello ha perso i dati contabili DOPO che la pagina si e' aperta: la pagina
     nuova partira' dal ramo qui sopra. */
  if (r.status === 403) throw new Error("il tuo livello non vede piu' i dati contabili: ricarica la pagina");
  if (r.status === 404) throw new Error(
    "la finestra \u201c" + FIN + "\u201d non e' nel database: la sincronizzazione per quel periodo non e' stata eseguita");
  /* 400 = finestra che l'API non ammette. Il messaggio del server porta l'elenco di
     quelle vere: mostrarlo evita il giro "il sito e' rotto" per un parametro a mano. */
  if (r.status === 400) return r.json().then(function (j) {
    throw new Error((j && j.errore ? j.errore : "finestra non ammessa") +
      (j && j.ammesse ? "\u2014 ammesse: " + j.ammesse.join(", ") : ""));
  });
  /* 409 = il payload in cache l'ha calcolato un'altra versione delle metriche (D-049),
     oppure non dichiara dati reali. In entrambi i casi NON si disegna: e' esattamente il
     caso in cui il cruscotto si aprirebbe pieno di "\u2014" al posto di numeri veri e nessuno
     vedrebbe niente di rotto. Si mostra il rimedio, che e' un comando sul Pi. */
  if (r.status === 409) return r.json().then(function (j) {
    throw new Error((j && j.errore ? j.errore : "dati rifiutati dal server") +
      (j && j.contratto_dati !== undefined
        ? " (codice " + j.contratto_codice + " vs dati " + (j.contratto_dati || "assente") + ")"
        : "") +
      (j && j.rimedio ? "<br>Rimedio: <code>" + j.rimedio + "</code>" : ""));
  });
  if (!r.ok) throw new Error("il server ha risposto " + r.status);
  /* FRESCHEZZA — l'unica che il CLIENTE puo' vedere da solo.
     L'API dichiara `X-Meduza-Generato` da sempre, ma finora lo leggeva solo un mio
     `curl -I`: se il notturno muore, il cruscotto mostra i numeri di ieri con la
     stessa faccia sicura di sempre e l'unico allarme e' la mia sentinella. Un
     cruscotto vecchio che non dichiara di essere vecchio e' peggio di uno rotto:
     le decisioni si prendono comunque, su dati morti.
     Si legge dall'INTESTAZIONE e non da `meta.generato`: sono due fatti diversi.
     Quello dice quando build_reale ha calcolato le metriche, questo quando il
     DATABASE e' stato aggiornato — ed e' il secondo a fermarsi se il Pi cade. */
  GEN = r.headers.get("X-Meduza-Generato");
  /* SEPARATO da GEN, e non ricavabile da lui (23/09): nelle notti senza fatture nuove il
     notturno salta il ricalcolo per non bruciare 4 minuti di CPU per zero risultato, quindi
     `generato` NON si muove anche quando il cron e' perfettamente vivo. Usare GEN come prova
     di vita produceva un "l'aggiornamento notturno non e' andato a buon fine" falso al primo
     giorno di calma dei fornitori — cioe' ogni weekend. VER e' l'unico dato che distingue
     "nessuna fattura da aggiungere" da "il Pi e' morto". */
  VER = r.headers.get("X-Meduza-Verificato");
  return r.json();
}).then(function (d) {
  /* Niente dati finti mai, nemmeno per far vedere la pagina (D-009). Se il payload non
     dichiara la fonte, si ferma qui: un cruscotto che si apre e' piu' pericoloso di uno
     che non si apre, perche' sembra funzionare. */
  if (!d || !d.meta || !d.meta.fonte) throw new Error("payload senza meta.fonte: non lo mostro");
  if (GEN) d.meta.database_generato = GEN;
  if (VER) d.meta.database_verificato = VER;
  DATA = d;
  /* I benchmark salvati dall'utente (chiesti in parallelo, sopra), poi l'app. Il fallback
   * silenzioso (catch senza throw) e' intenzionale: se l'endpoint non risponde (prima deploy,
   * rete), il cruscotto si apre comunque senza benchmark — meglio di un blocco totale.
   * Il risultato viene messo su `window.PREZZI_BASE_DB` che views1.js legge al primo
   * render per popolare AL_BASE. */
  return prezziBase
    .then(function (pb) {
      if (pb && pb.prezzi && typeof pb.prezzi === "object") window.PREZZI_BASE_DB   = pb.prezzi;
      if (pb && pb.unita  && typeof pb.unita  === "object") window.PREZZI_BASE_UM   = pb.unita;
      if (pb && pb.note   && typeof pb.note   === "object") window.PREZZI_BASE_NOTE = pb.note;
      /* eccezioni dell'unita' di riferimento (D-064), lette da app.js `unitaRif` */
      if (pb && Array.isArray(pb.unita_rif)) window.UNITA_RIF_DB = pb.unita_rif;
      /* zone assegnate a mano (D-090), lette da app.js `zonaManuale` */
      if (pb && Array.isArray(pb.zone_man)) window.ZONE_MAN_DB = pb.zone_man;
      /* sottogruppi creati dal cliente (D-200), letti da app.js `zoneGruppo`; `zone_voci_ok` false = la tabella su
         Neon non c'e' ancora e il tasto «Sottogruppi» resta spento */
      if (pb && Array.isArray(pb.zone_voci)) window.ZONE_VOCI_DB = pb.zone_voci;
      if (pb && typeof pb.zone_voci_ok === "boolean") window.ZONE_VOCI_OK = pb.zone_voci_ok;
      /* nomi scelti dal cliente per macro, categorie, sottocategorie e gruppi (D-207), letti da app.js `nomeVoce`;
         `nomi_ok` false = la tabella su Neon non c'e' ancora e il tasto «Rinomina» resta spento */
      if (pb && Array.isArray(pb.nomi)) window.NOMI_DB = pb.nomi;
      if (pb && typeof pb.nomi_ok === "boolean") window.NOMI_OK = pb.nomi_ok;
      /* emoji scelte (D-209), voci eliminate (D-209) e cestino dei prodotti (D-209), lette da app.js; i `*_ok` false = tabella non ancora
         su Neon e i relativi tasti restano spenti */
      if (pb && Array.isArray(pb.emoji)) window.EMOJI_DB = pb.emoji;
      if (pb && typeof pb.emoji_ok === "boolean") window.EMOJI_OK = pb.emoji_ok;
      /* macro, categorie, sottocategorie e gruppi creati da Setup (D-214): [livello, padre, voce, macro|null] */
      if (pb && Array.isArray(pb.create)) window.CREATE_DB = pb.create;
      if (pb && typeof pb.create_ok === "boolean") window.CREATE_OK = pb.create_ok;
      if (pb && Array.isArray(pb.eliminate)) window.ELIMINATE_DB = pb.eliminate;
      if (pb && typeof pb.eliminate_ok === "boolean") window.ELIMINATE_OK = pb.eliminate_ok;
      if (pb && Array.isArray(pb.cestino)) window.CESTINO_DB = pb.cestino;
      if (pb && typeof pb.cestino_ok === "boolean") window.CESTINO_OK = pb.cestino_ok;
      /* unita' di misura assegnate a mano (D-093), lette da app.js `unitaManuale` */
      if (pb && Array.isArray(pb.unita_man)) window.UNITA_MAN_DB = pb.unita_man;
      /* il peso di un cibo scelto a mano (D-114), letto da app.js `pesoManuale`; `peso_man_ok` false =
         la tabella su Neon non c'e' ancora, e i tasti della scelta a mano restano spenti */
      if (pb && Array.isArray(pb.peso_man)) window.PESO_MAN_DB = pb.peso_man;
      if (pb && typeof pb.peso_man_ok === "boolean") window.PESO_MAN_OK = pb.peso_man_ok;
      /* lo scarto % ricordato per prodotto (09/11), letto da views_foodcost.js e dalla scheda dell'articolo; `scarti_ok` false = tabella non ancora creata */
      if (pb && Array.isArray(pb.scarti)) window.SCARTO_DB = pb.scarti;
      if (pb && typeof pb.scarti_ok === "boolean") window.SCARTO_OK = pb.scarti_ok;
      /* i sottoprodotti di un prodotto (D-232), letti da app.js `sottoprodotti`; `sottoprodotti_ok` false = tabella non ancora creata */
      if (pb && Array.isArray(pb.sottoprodotti)) window.SOTTOPRODOTTI_DB = pb.sottoprodotti;
      if (pb && typeof pb.sottoprodotti_ok === "boolean") window.SOTTOPRODOTTI_OK = pb.sottoprodotti_ok;
      /* i costi fuori fattura (D-242): fitto, assicurazioni, commissioni POS... letti da app.js `costiExtraIn` e dalla pagina «Costi fuori fattura» */
      if (pb && Array.isArray(pb.costi_extra)) window.COSTI_EXTRA_DB = pb.costi_extra;
      if (pb && typeof pb.costi_extra_ok === "boolean") window.COSTI_EXTRA_OK = pb.costi_extra_ok;
      /* i budget di spesa (D-263): importo al mese di un prodotto o di una voce dell'albero, letti da views3.js (scheda articolo); `budget_spesa_ok` false = tabella non ancora creata */
      if (pb && Array.isArray(pb.budget_spesa)) window.BUDGET_SPESA_DB = pb.budget_spesa;
      if (pb && typeof pb.budget_spesa_ok === "boolean") window.BUDGET_SPESA_OK = pb.budget_spesa_ok;
      if (pb && Array.isArray(pb.omaggi_articolo)) window.OMAGGI_ARTICOLO_DB = pb.omaggi_articolo;
      /* prodotti spostati a mano in un'altra categoria (D-144), letti da app.js `applicaClassi` */
      if (pb && Array.isArray(pb.classi_man)) window.CLASSI_MAN_DB = pb.classi_man;
      if (pb && typeof pb.classi_man_ok === "boolean") window.CLASSI_MAN_OK = pb.classi_man_ok;
      /* fatture escluse dai prezzi (D-154), lette da app.js `applicaEscluse`; `fatt_escluse_ok` false = la tabella
         su Neon non c'e' ancora e i tasti «Escludi» restano spenti */
      if (pb && Array.isArray(pb.fatt_escluse)) window.FATT_ESCLUSE_DB = pb.fatt_escluse;
      if (pb && typeof pb.fatt_escluse_ok === "boolean") window.FATT_ESCLUSE_OK = pb.fatt_escluse_ok;
      /* singole righe escluse (D-175): [id SdI, descrizione, centesimi, motivo|null] */
      if (pb && Array.isArray(pb.riga_escluse)) window.RIGA_ESCLUSE_DB = pb.riga_escluse;
      if (pb && typeof pb.riga_escluse_ok === "boolean") window.RIGA_ESCLUSE_OK = pb.riga_escluse_ok;
      /* benchmark scelti a mano (D-180): [chiave del confronto, descrizione, fornitore], letti da app.js `benchScelteMappa`;
         `bench_scelti_ok` false = la tabella su Neon non c'e' ancora e il tasto «Scegli benchmark» resta spento */
      if (pb && Array.isArray(pb.bench_scelti)) window.BENCH_SCELTI_DB = pb.bench_scelti;
      if (pb && typeof pb.bench_scelti_ok === "boolean") window.BENCH_SCELTI_OK = pb.bench_scelti_ok;
      avviaApp();
    });
}).catch(function (e) {
  dillo("Dati non disponibili.",
    (e && e.message ? String(e.message) : "errore sconosciuto") +
    "<br>Nessun numero viene mostrato al posto di quelli mancanti.");
});
})();
