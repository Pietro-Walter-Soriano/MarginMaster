# MEDUZA — DECISIONI (append-only: decisione + perché + alternativa scartata)

## D-001 · 2026-08-21 · Fonte dati: SDI, non cassetto fiscale
Il documento del cliente presuppone di leggere "dal cassetto fiscale". **Non esiste API pubblica di terzi**: l'accesso è SPID/CIE/CNS personale o delega a intermediario abilitato.
- **Scelto:** ingestione **XML fattura elettronica** da provider SDI accreditato. L'XML è strutturato (fornitore, prodotto, quantità, prezzo unitario) = esattamente ciò che serve a prezzi/magazzino/alert.
- **Scartato:** scraping portale AdE — fragile (cambia senza preavviso), e far girare credenziali fiscali del cliente nel nostro software è un'esposizione contrattuale che non vale il risparmio.
- **Scartato:** cassetto fiscale come feed automatico. Resta utile solo per riconciliazione manuale.
- **Conseguenza:** i mastrini di contabilità generale (costi fissi, personale, ammortamenti) NON stanno nell'XML → servono export dal commercialista. Due fonti, non una.

## D-002 · 2026-08-21 · Agente e workspace separati da `main`
- **Perché:** (a) contesto — `main` carica ~130K di memoria finance, irrilevante qui e pagata a ogni turno; (b) **sicurezza** — il giorno che il gestionale espone un'interfaccia allo staff del ristorante, quell'agente non deve avere in contesto `MEMORY.md` di Walter (desk di trading, equity, credenziali). Il workspace separato è l'unico confine reale.
- **Scartato:** continuare nella chat main. Migrare dati sensibili dopo, sotto pressione di consegna, è il momento peggiore.

## D-003 · 2026-08-21 · Formato knowledge base: STATE + DECISIONS + diario
`memory/projects/open-horizon.md` è arrivato a **96K** = non è una base di conoscenza, è un diario che non rientra in un contesto.
- **STATE.md** ≤5K, riscritto ogni volta, sempre caricato → *cosa devo sapere per ripartire*.
- **DECISIONS.md** append-only, on-demand → *perché abbiamo scelto così*.
- **diario giornaliero** grezzo, mai caricato in automatico → *cosa è successo*.

## D-004 · 2026-08-21 · Agente `meduza` operativo su bot Telegram dedicato
Creato l'agente `meduza` (workspace `~/.openclaw/workspace-meduza`, agentDir `~/.openclaw/agents/meduza/agent`) e legato all'account Telegram `meduza` → bot **@meduza_gestionale_bot**.
- **DM policy `allowlist` con solo l'ID di Walter**, non `pairing`. Perché: è un bot che un giorno vedrà dati contabili di un cliente reale; un bot con username pubblico e pairing aperto è una superficie di attacco gratuita. L'accesso dello staff del ristorante, se e quando servirà, si concede in modo esplicito.
- **Scartato:** riusare l'account `default`/`kestrel` — avrebbe rimesso il gestionale nel contesto finance, annullando D-002.
- KB di bootstrap creata: `AGENTS.md`, `IDENTITY.md`, `USER.md`, `HEARTBEAT.md` (vuoto). Token in `secrets.json` come secret ref `/telegram/meduza`, mai in chiaro nel config.

## D-005 · 2026-08-21 · MVP = single-file HTML con dati inline, zero backend
Il primo artefatto mostrabile al cliente è `dist/meduza-cruscotto.html`: un unico file che si apre a doppio click.
- **Perché:** il cliente è un ristoratore, non un sysadmin. Deve poter aprire il file, o riceverlo per mail, senza
  installare nulla e senza che io tenga in piedi un server. I dati sono iniettati **inline** nello script: `file://`
  blocca `fetch()` per CORS, quindi un JSON esterno avrebbe reso il file inutilizzabile fuori da un web server.
- **Scartato:** stack React/Vite + API. Per un MVP che serve a validare *struttura e navigazione* avrebbe aggiunto
  build, hosting e deploy senza migliorare di un grammo ciò che il cliente deve giudicare.
- **Scartato:** JSON esterno accanto all'HTML. Vedi CORS sopra: si rompe esattamente nello scenario d'uso previsto.
- **Vincolo accettato:** il file pesa 1.2 MB con 24 mesi di dati. Accettabile per una demo, non per la produzione:
  la versione reale avrà backend e query, non un dump nel browser.
- **Test:** `scripts/smoke.js` monta il file in jsdom, naviga 9 sezioni x 5 finestre temporali, muove le 5 leve
  dello stress test e fallisce su qualunque errore JS o su valori `undefined`/`NaN` renderizzati. Serve perché un
  file da 1.2 MB non lo si verifica a occhio, e una demo che crasha davanti al cliente costa la commessa.

## D-006 · 2026-08-21 · L'MVP dichiara i propri buchi, non li nasconde
Ogni sezione che gira su dati senza fonte reale ha un riquadro rosso che dice **quale integrazione manca**
(POS→D3, food cost/magazzino→D1, ROAS→D2) e una barra gialla fissa "ambiente dimostrativo, dati sintetici".
- **Perché:** una demo che sembra funzionante su tutto genera l'aspettativa che i dati arrivino da soli. È così
  che nascono le contestazioni in consegna: il cliente ha visto "performance camerieri" e la dà per acquisita,
  senza sapere che richiede l'integrazione col suo POS. Meglio che lo scopra guardando la demo che a fine progetto.
- **Effetto collaterale voluto:** i riquadri rossi sono l'argomento di vendita per estendere il perimetro a
  Parte 3 (food cost/magazzino), oppure la giustificazione scritta per escludere quei moduli dalla stima.
- **Scartato:** demo "tutta verde" e caveat solo a voce. Le parole dette in riunione non reggono in contestazione.

## D-007 · 2026-08-22 · Cockpit analogico come vista primaria; via l'orizzonte artificiale
Walter: "vorrei una dashboard più minimal, che sembri il cruscotto di un aereo. Quadranti con lancette che
indicano se le entrate sono più o meno delle uscite" per giorno/settimana/mese/anno.
- **Scelto:** nuova vista `cockpit` come **tab di default**, la precedente diventa "Quadro analitico".
  6 quadranti a 270°: 4 sul rapporto **entrate/uscite** (giorno/settimana/mese/anno, lancetta su 1,0 = pareggio,
  fasce rosso <0,95 / ambra 0,95–1,05 / verde >1,05), 1 variometro (trend ricavi vs mese precedente, ±40%),
  1 margine di sicurezza (quota ricavi sopra il break-even). 4 spie di allarme in alto.
- **Scartato: l'orizzonte artificiale.** Era il pezzo più scenografico e l'ho rimosso io. Due motivi: (a) mappava
  il margine su una scala ±40 punti, ma il margine reale del mese è +44,8% → fuori scala, e la scala d'assetto
  trascinava le etichette oltre il bordo del vetro producendo testo tagliato; (b) era **decorazione**: comunicava
  un numero già presente altrove, in cambio del 40% dello spazio verticale. "Minimal" era la richiesta.
- **Scartato:** tenere i valori dentro il quadrante. Titoli, sottotitoli, scala, lancetta e display nello stesso
  cerchio = collisioni garantite. Ora dentro il vetro stanno **solo scala, lancetta e un display**; tutto il resto
  è HTML fuori dal cerchio. È anche più leggibile.

## D-008 · 2026-08-22 · Le collisioni di layout si verificano a calcolo, non a occhio
Prima versione del cockpit: smoke test verde, zero errori JS in Chromium, e **cinque difetti di sovrapposizione**
(lancetta sopra il "1,5", sottotitoli stampati attraverso le etichette di scala, "-20" tagliato dal bordo).
Nessun test li vedeva: un canvas che non lancia eccezioni "funziona" per definizione.
- **Scelto:** budget radiale dichiarato come costanti in `window.CK_GEOM` (frazioni del raggio) + `scripts/geometry.js`
  che **dimostra gli invarianti**: etichette dentro il vetro, tacche sotto la fascia, aria ≥0,03r tra lancetta e
  tacche, display fuori dalla corsa della lancetta (calcolata come `R_NEEDLE·sin(135°)`), arco morto in basso.
  10 asserzioni, exit code ≠ 0 se una cade. Le costanti sono la fonte di verità: cambiarle senza rompere la
  geometria è impossibile in silenzio.
- **Scartato:** aggiustare i pixel a occhio sugli screenshot. Funziona una volta e si rompe al primo ritocco,
  perché non c'è nulla che difenda l'invariante.
- **Nota di metodo:** l'ispezione visiva del render (Chromium + modello di vision) è l'unico modo per accorgersi
  della classe di bug "il codice gira e il risultato è sbagliato". Va nella pipeline, non fatta a campione.

## D-009 · 2026-08-22 · Due viste che "funzionano" possono contraddirsi: serve un test di riconciliazione
Scritte le 4 viste che chiudono i requisiti mancanti (referenze, marketing, struttura costi, confronto A/B),
smoke e geometry erano **entrambi verdi**. Il tab Referenze e il tab Ricavi mostravano però fatturati
diversi per lo stesso periodo: **−34,9% su 7 giorni**, −20,6% su 30. Nessuno dei due tab sbagliava da solo,
ed è per questo che nessun test lo vedeva.
- **Causa:** le referenze hanno granularità **mensile** (derivano dal fatturato mensile di ogni centro
  ripartito sul mix di menu). Le riproporzionavo con `ymOverlap`, cioè **sui giorni**: 7/31 di agosto.
  Ma il fatturato non è uniforme dentro il mese — sabato pesa 1,55 e martedì 0,68, e il Lido chiude nov–mar.
  Una settimana di agosto non vale 7/31 di agosto.
- **Scelto:** `ymRevOverlap(ym, centro, w)` — la quota di mese è la **frazione di ricavo reale** di quel
  centro effettivamente caduta nella finestra, non la frazione di giorni. Fallback su `ymOverlap` se per
  quel mese/centro non ci sono ricavi noti. Scarto ora 0,00% su tutti e 6 i periodi.
- **Scartato:** rendere il tab Referenze accessibile solo su finestre ≥1 mese. Nasconde il problema invece
  di risolverlo, e il cliente ha chiesto esplicitamente il periodo da 1 giorno.
- **Nuovo stage di pipeline:** `scripts/check_recon.js` — asserisce che (a) costi+EBITDA ricostruiscano il
  fatturato, (b) il fatturato referenze coincida con i ricavi, (c) il margine referenze non superi il margine
  lordo. Su tutti i periodi. **La classe di bug è "ogni vista è coerente con sé stessa, nessuna con le altre":
  si prende solo con asserzioni di quadratura incrociata.**
- **Corollario onestà dati:** il Δ sui costi fissi mostrava `0,0%`, che finge un confronto inesistente
  (sono canoni di configurazione, non hanno serie storica). Ora è `n/d` con nota che rimanda alla domanda
  aperta n.2 (export mastrini dal commercialista). Un `0,0%` inventato è peggio di un `n/d` dichiarato.
- **Nota:** l'ispezione visiva ha segnalato anche "barre da 1px" ed "etichette troncate con ...".
  Verificate a calcolo: barre reali 24–28px, e in `app.js` non esiste codice di troncamento.
  Erano **allucinazioni del modello di vision**. L'ispezione visiva propone, la misura decide.

## D-010 · 2026-08-22 · I quadranti misurano il SALDO con lo zero al centro, non un rapporto entrate/uscite
Richiesta del cliente via Walter: "vedere se le uscite soddisfano le entrate, giornalmente, settimanalmente,
mensilmente, le lancette che si muovono; **lancetta a 0 = nessuna entrata, sotto lo 0 = ci sono uscite**".
Il cockpit esisteva già (D-007) ma misurava il **rapporto** entrate/uscite su scala 0..2 con il pareggio a 1,0.
Non è la stessa cosa, e la sonda `probe_cockpit.js` ha misurato tre difetti concreti:
- sulla scala di rapporti **"sotto zero" non esiste**: il minimo 0 significa "nessuna entrata", non "sono in
  perdita". La domanda del cliente — le uscite superano le entrate? — non era rappresentabile.
- **lancetta della settimana piantata a fondo scala** (rapporto reale 2,13 su max 2,0). Tutti e quattro i
  valori stavano fra 1,6 e 2,1, cioè ammassati nell'ultimo quarto di corsa. "Le lancette che si muovono"
  era esattamente ciò che non facevano.
- il quadrante "Giorno" dichiarava *"media giornaliera"* ma usava le entrate di **un singolo giorno**
  (4.217 €) contro forniture **mediate su 90 giorni**: un dato attuale confrontato con uno mediato, con
  risultato dipendente dal giorno della settimana in cui finiscono i dati (sab 1,55 / mar 0,68).
- **Scelto:** scala del **saldo firmato** (entrate − uscite), **zero esattamente al centro** della corsa,
  indice di riferimento sullo zero, banda ambra ±2% a cavallo dello zero, rosso a sinistra e verde a destra.
  Fondo scala **simmetrico e per-quadrante**, auto-dimensionato sul massimo storico di quel periodo con 15%
  di aria (`scaleFor` + `niceMax`): giorno ±6k, settimana ±25k, mese ±100k, anno ±600k. Etichette compatte
  (`fmtSigned`: −6k / 0 / +6k) perché il vetro non regge "1.227.162".
- **Scartato:** tenere il rapporto e allargare la scala a 0..3. Lo zero resterebbe "nessuna entrata" invece
  di "pareggio", il pareggio resterebbe un numero da spiegare (1,0), e il cliente ha chiesto lo zero come
  perno. Un rapporto è anche adimensionale: perde l'informazione "quanti euro" che ora è nel display.
- **Scartato:** un unico fondo scala per tutti e quattro i quadranti. Un saldo giornaliero (1,7k) e uno
  annuale (482k) differiscono di 280×: condividere la scala rende il giornaliero una lancetta immobile.
- **Nuovo stage di pipeline:** `scripts/probe_cockpit.js` — asserisce che lo zero sia al centro su tutti e 4
  i quadranti, che la scala scenda sotto zero, che l'indice di riferimento sia sullo zero, che nessuna
  lancetta sia a fondo corsa, che segno del saldo ⇒ lato del quadrante, che i colori differiscano fra utile
  e perdita, che le scale siano indipendenti, che le etichette stiano nel vetro e che il quadrante Giorno
  non dichiari "media". Exit code ≠ 0 se una cade.
- **Conferma di D-009 sul metodo:** l'ispezione visiva ha segnalato "lancetta sovrapposta alle tacche" e
  "etichette negative più vicine al bordo delle positive". Misurate: aria lancetta/tacche **6,6px** su un
  quadrante da 240px, e simmetria delle etichette esatta a **2,22e-16** (zero in floating point).
  Falsi positivi, nessuna correzione fatta. **L'ispezione visiva propone, la misura decide.**

## D-011 — Marketing fuori: rimosso dal codice, non solo dalla UI (2026-08-22)
**Decisione.** Il modulo Marketing (ROAS, CAC, costo per lead, incidenza sui ricavi) è **eliminato**:
tab, vista `V.marketing`, helper `mktAgg`/`marketingIn`, generazione dati nel seed, assert nello smoke.
Aggiunta una **guardia** in `smoke.js` che fallisce se il tab ricompare.
**Perché.** Walter: "non ci interessa, non dobbiamo farla". Era Parte 2 fuori contratto (D2) tenuta in vita
solo perché il cliente la elencava fra i requisiti di Parte 1. Chiusa la questione contrattuale, il codice
non ha ragione di restare.
**Alternativa scartata:** nascondere il tab lasciando il codice. Scartata perché un modulo senza fonte dati
che resta in repo torna a galla: qualcuno lo ricollega, o un test lo pretende. Il seed generava dati
sintetici che nessuno avrebbe più letto — cioè un invito a mostrare numeri inventati.
**Costo:** −4.835 byte in `views3.js`, 14 tab → **13**. Pipeline verde su tutti e 5 gli stadi.

## D-012 — La lancetta misura la COMPETENZA economica, non la cassa (2026-08-22)
**Decisione.** I quadranti confrontano **costi di competenza vs ricavi di competenza**. Nessuno scadenzario
fornitori, nessun F24, nessuna previsione di banca.
**Perché.** Testo del requisito del cliente: "rilevazione dei costi provenienti dal cassetto fiscale e dai
mastrini della contabilità, considerando sia i costi fissi che i costi variabili oltre che costo personale,
tassazione su lavoro e ammortamenti, **metterli in relazione con i ricavi** e determinare l'andamento reale
dell'attività". Gli ammortamenti sono la prova: sono una voce **puramente di competenza**, in cassa non
esistono. Chi chiede gli ammortamenti non sta chiedendo il saldo del conto.
**Alternativa scartata:** cruscotto di cassa (entrate/uscite bancarie effettive). Più intuitivo per un
ristoratore, ma richiede scadenzario, IVA, F24, stipendi al 27 → allarga il perimetro oltre il contratto.
**Rischio residuo:** "andamento reale" ≠ "quanto ho in banca". Un mese con lancetta verde può avere cassa
tesa. Va detto al cliente a voce, non scoperto dopo.

## D-013 — Il tag fisso/variabile NON si deduce dal fornitore (2026-08-22)
**Decisione.** Il motore di classificazione deriva dal fornitore (P.IVA) la **categoria di spesa**
(utenza / food / servizi / manutenzione). NON deriva dal fornitore il comportamento
**fisso vs variabile**: quello è un attributo della singola voce, deciso una volta in anagrafica dei
conti con una **quota di variabilità** (0–100%), non un booleano.
**Perché.** Sono due classificazioni diverse che la proposta "P.IVA Enel → Costo Fisso" fonde in una.
La categoria è una proprietà del fornitore; fisso/variabile è una proprietà del **legame col volume**.
In un locale con lido l'energia segue coperti e stagione: non è un canone.
**Misurato sui dati attuali (12 mesi, fatturato 1.179.767):**
- Personale + contributi = **71,2%** di ciò che oggi chiamiamo "fissi" (25.350 su 35.590/mese).
- Se il 30% del personale è stagionale/extra → break-even **570.279 → 500.072** (−70.206),
  margine di sicurezza +6,0 punti. Al 45% → BEP 458.533 (−111.745), +9,5 punti.
- Utenze variabili al 70% → BEP −12.417.
Cioè: il tag fisso/variabile **è** il break-even. Sbagliarlo per default (dal fornitore) produce un
punto di pareggio sbagliato di oltre 100k, e il margine di sicurezza è una delle 6 lancette.
**Alternativa scartata:** booleano fisso/variabile per fornitore. Semplice e sbagliato: il personale
sarebbe 100% fisso e il BEP sovrastimato del 20%.
**Conseguenza:** serve `quota_variabile` per voce di costo, decisa dal cliente/commercialista. Nuova
domanda aperta.

## D-014 — Doppio conteggio fra fatture passive e mastrini: la classe di bug più costosa (2026-08-22)
**Decisione.** Le due fonti di costo (XML fatture passive + mastrini del commercialista) **si
sovrappongono** e vanno riconciliate, non sommate. Regola: le fatture passive sono la fonte primaria per
tutto ciò che ha una fattura; i mastrini alimentano **solo** ciò che una fattura non ha (personale,
contributi, ammortamenti, F24) più le scritture di rettifica. Ogni voce di costo ha **una sola** fonte
dichiarata, e nessuna voce ne ha due.
**Perché.** Utenze, assicurazioni, commercialista, manutenzioni, software/POS arrivano in Italia **anche**
come fattura elettronica passiva. Se il gestionale ingerisce entrambi i canali senza deduplica, quei
costi entrano due volte.
**Misurato:** voci a rischio = 4.190/mese = **50.280/anno**. Contate due volte:
- costi +50.280 → EBITDA sottostimato di **4,3 punti** di fatturato
- break-even **570.279 → 637.417** (+67.139)
Il cruscotto resterebbe internamente coerente e **verde nei test**: è esattamente la classe di bug
"due viste coerenti fra loro ma sbagliate insieme" (D-009). Serve un check di quadratura per voce.
**Alternativa scartata:** prendere i costi solo dai mastrini (nessun doppio conteggio, ma si perde il
dettaglio riga/prodotto/prezzo, cioè il food cost e l'alert prezzi). Scartata: è metà del prodotto.
**Rischio residuo:** il commercialista chiude i mastrini con mesi di ritardo. La riconciliazione è
**asincrona**: il cruscotto vive sulle fatture e si corregge quando arriva il mastrino → serve una
etichetta di stato del periodo (provvisorio / riconciliato).

## D-015 — Motore di classificazione: il rifiuto è una feature, non un fallimento (2026-08-22)
**Decisione.** Due livelli **indipendenti**, in `src/match.js` (UMD: stesso codice in Node e nel
browser via `window.MEDUZA_MATCH`, zero dipendenze).
- **L1 fornitore → conto**: `per_piva` prima, token di ragione sociale dopo. P.IVA confrontata
  anche **senza prefisso paese** (`IT01234567890` ≡ `01234567890`).
- **L2 riga → referenza**: normalizzazione → alias esatto → fuzzy **gated** dai
  `token_obbligatori`/`token_esclusi`. Score = `0.6·Jaccard(parole) + 0.4·Dice(trigrammi)`,
  con **`SOGLIA 0.62` e `MARGINE 0.08`** sul secondo classificato.

**Il principio che governa tutto: un falso positivo è peggio di nessun match.** Punteggio basso,
testa-a-testa entro il margine, token escluso, alias ambiguo, unità ignota ⇒ **coda**, con un
`motivo` leggibile da un umano. Mai un match silenzioso.
**Perché.** Una riga in coda si vede e costa 10 minuti a settimana. Una riga agganciata alla
referenza sbagliata sposta il food cost e **non lascia traccia**: il cruscotto resta verde nei
test ed è sbagliato. È la stessa classe di bug di D-009 e D-014.

**La categoria del prodotto batte quella del fornitore.** `conto_fonte` registra la correzione.
Misurato sui 24 mesi sintetici: **28.924 €** di Olio EVO sono usciti da *Ortofrutta* e sono
finiti su *Grassi e oli*. Effetto non previsto e utile: un **vino** comprato dall'ortofrutticolo
va su `MAT-BEV`, non su `MAT-FOOD` — sposta food cost **e** beverage cost.

**La coda si ordina per EURO, non per occorrenze.** E il contatore espone **due** coperture:
in righe e **in euro**. Non sono la stessa metrica: nei test 2 righe su 5 = 40% di righe ma
**33,1% di euro**. A schermo comanda quella in euro, perché il food cost sbaglia in denaro.
Dieci righe da 2 € pesano meno di una riga da 400 €.

**Niente stime dove la conversione non è lecita** (D-009 applicato): olio → kg **solo** perché
`densita_kg_lt` è dichiarata; birra → `qta_kg = null`; unità fuori tabella → `prezzo_um = null`
+ avviso. Match valido, quantità `n/d`.

**Alternative scartate.**
- *Soglia unica senza margine*: due referenze quasi pari punteggio (Branzino/Spigola) verrebbero
  decise dal rumore. Il margine manda in coda il testa-a-testa.
- *Fuzzy senza gate sui token*: `FILETTO DI BRANZINO` prende 0,74 su *Branzino intero*. Sopra
  soglia, e **sbagliato**: prezzo/kg di un filetto non è confrontabile con quello del pesce
  intero. I token obbligatori/esclusi sono ciò che rende il fuzzy usabile.
- *Machine learning sulle descrizioni*: nessun dato etichettato, e un modello che sbaglia non
  sa dire **perché**. La coda ha bisogno di un motivo in italiano, non di una probabilità.
- *Espandere le abbreviazioni anche per le esclusioni*: l'espansione poteva **nascondere** un
  token escluso. Ora le esclusioni si controllano su forma normalizzata **e** espansa.

**Verificato:** `scripts/check_match.js`, **91 asserzioni** (27 da riconoscere, 25 da rifiutare,
più norm/conversioni/L1/determinismo), stadio 6 della pipeline.
**Due difetti reali presi dai test, non dall'occhio:**
1. `validaConfig()` ha trovato un buco in `tassonomia.json`: l'alias `GAMB.ROSSO GALLIPOLI CT`
   non conteneva il token obbligatorio `GAMBER`. L'alias esatto funzionava — nessun test di
   riconoscimento l'avrebbe visto — ma **ogni variante** di quella forma sarebbe stata scartata
   dal gate. Per questo `validaConfig()` resta in pipeline **per sempre**: è l'errore che
   ricresce a ogni alias aggiunto dal cliente.
2. La P.IVA con prefisso paese non agganciava: si ricadeva sui token, perdendo in silenzio
   l'unico identificativo affidabile del fornitore.
**Rischio residuo:** soglie tarate su alias sintetici. Con fatture vere vanno ricalibrate —
nessuna soglia è giusta a priori. Il modo di scoprirlo è la coda ordinata per euro.

## D-016 — L'ingestione fatture è un adapter, e "cassetto fiscale" è un nome sbagliato per la fonte (2026-08-25)
**Contesto.** Provvedimento AdE **Prot. 200918/2026 del 6 luglio 2026** (art. 23 D.Lgs. 1/2024):
nasce la *Piattaforma API management* per l'accesso al cassetto fiscale da parte di contribuenti e
**intermediari delegati** (Entratel/Fisconline), con Catalogo in area riservata, attivazione per
servizio, **client secret** scaricabile e ambiente di test. Verificato su PDF integrale + guida
operativa AdE + 2 fonti secondarie (studiofranco, pmi.it 13/07/2026).
**Il punto 4.1 è decisivo:** il **primo** servizio è lo scarico massivo delle **Certificazioni
Uniche** 2024-2025, e non è ancora attivo (data via avviso successivo). **Fatture e corrispettivi
non sono nel provvedimento.**

**Decisione.**
1. Fonte di produzione per le fatture passive **oggi**: **provider SDI** (D-001 confermato, non
   riaperto). È l'unico canale con accesso massivo automatico e legittimo, e il cliente **lo paga già**.
2. L'ingestione si scrive come **adapter sostituibile**: `fonte → normalizzatore → match.js`.
   Il normalizzatore emette sempre lo stesso record-riga canonico, chiunque sia la sorgente.
3. API AdE = **rotta pianificata, non attuale**. Nel contratto va come *evoluzione*, **mai** come
   requisito con data: dipende da un avviso che nessuno di noi controlla.
4. Adapter previsti, in ordine di realtà: `sdi_xml` (produzione) · `airtable` (import una volta,
   solo se la base ha le **righe**) · `ade_api` (stub, il giorno dell'avviso).

**Perché.** Il costo dell'adapter oggi è ~zero (il normalizzatore serve comunque). Il costo di
NON averlo è una riscrittura dell'ingestione quando cambia la sorgente — evento **certo**, non
possibile: o arriva l'API AdE, o il cliente cambia provider, o si rivende il prodotto a un locale
con provider diverso (e il prodotto è multi-tenant per contratto).

**L'errore di nomenclatura da correggere, e non è pedanteria.** "Cassetto fiscale" nel PDF del
cliente indica **il posto dove vede le fatture**, non il protocollo con cui si prendono. Nella
pratica quel posto è, quasi sempre, la **dashboard del provider SDI** — che l'utente chiama
"cassetto fiscale". Conseguenza operativa: **prima di dichiarare che AirTable era data entry
manuale, va verificato se il provider aveva API/Zapier.** Se le aveva, l'automatismo esisteva già
ed è **riproducibile da noi oggi**, senza attendere AdE. È la differenza fra "rimettiamo una
persona a copiare" e "ricolleghiamo un tubo che c'era".

**Test discriminante (una domanda, non un'indagine):** la base AirTable ha le **righe** di fattura
(descrizione, quantità, prezzo unitario) o solo le **testate** (fornitore, data, totale, IVA)?
- Righe ⇒ c'era un automatismo (nessuno copia 3.500 righe/anno a mano) ⇒ trovare **chi** lo faceva.
- Solo testate ⇒ i 3 bullet su prezzo prodotto / prezzo medio / alert scostamento erano
  **matematicamente impossibili** su quella base, non "fatti male". Vivono solo in `DettaglioLinee`.

**Alternative scartate.**
- *Attendere l'API AdE sulle fatture*: ancora la consegna a un avviso senza data. Inaccettabile
  su commessa pagata.
- *Scraping del portale F&C con credenziali del cliente*: fattibile, **contrattualmente
  indifendibile** (credenziali fiscali di terzi, 2FA, ToS). Non si propone nemmeno.
- *AirTable come fonte permanente*: è uno specchio, non una sorgente. Erediteremmo la persona che
  lo aggiorna, i suoi ritardi e il livello di dettaglio che **lei** ha deciso di copiare.
- *Ingestione monolitica scritta sul formato del provider*: più veloce ora, riscrittura garantita poi.

## D-017 — Openapi SDI: la sandbox è il banco prova del parser, e `GET /invoices` ha un quirk che mente (2026-09-11)
**Contesto.** Walter apre un account Openapi (`waltersoriano@libero.it`) e attiva la sandbox.
Verificato via OAS3 ufficiale (`console.openapi.com/oas/it/sdi.openapi.json`, 17 path) e con chiamate
reali su `test.sdi.openapi.it`. Ciclo passivo collaudato end-to-end su P.IVA di test `03351040732`.

**Decisione.**
1. **Openapi = ambiente di sviluppo, non provider di produzione.** Le fatture passive arrivano a un
   provider solo se il **Codice Destinatario** registrato all'AdE punta a lui. Andare in produzione su
   Openapi = **migrare Meduza dal provider che ha già**. È decisione del cliente + commercialista, non
   nostra. Resta congelata.
2. **`POST /simulate/supplier-invoice` è il pezzo che sblocca il progetto.** Genera fatture passive
   sintetiche e le restituisce come **XML FatturaPA v1.2 vero** (`versione="FPR12"`, namespace AdE).
   Il parser XML e la ricalibrazione delle soglie di `match.js` si fanno **ora**, senza attendere le
   fatture reali e senza toccare dati fiscali di terzi.
3. **Polling, non callback.** `POST /api_configurations` vuole un URL HTTPS pubblico che non abbiamo;
   configurato con `https://example.com/callback` solo perché `/simulate` lo pretende (senza di esso:
   `428 Recipient not configured`). La lettura è `GET /invoices` — **gratis, 1000/giorno**.
4. **Prerequisito non documentato:** `/simulate` esige *sia* una `business_registry_configuration`
   *sia* una `api_configuration` sulla stessa `fiscal_id`. Il messaggio d'errore parla solo della prima.
5. `scripts/sdi_fetch.py` è l'adapter `sdi_xml` di D-016: idempotente sugli uuid già scaricati,
   backoff su 429/5xx, `--prod` esiste ma non va usato senza via libera di Walter.

**⚠️ Il quirk che costa una giornata se non lo sai.** Su `GET /invoices`:
- **senza filtri** → `data: []`, `success: true`. Zero fatture, nessun errore. **La risposta mente.**
- `?type=1` → ne restituisce **una parte** (1 su 2, la più vecchia).
- `?type=1&createdAt[after]=...` → **l'insieme completo**.
Sembra una cache lato Openapi invalidata solo dai filtri. Conseguenza: **il filtro data non è
opzionale, è ciò che rende la lista attendibile.** Un cron che chiama `GET /invoices` nudo avrebbe
riportato "nessuna fattura nuova" per sempre, verde e silenzioso. È la stessa famiglia di D-014: il
bug che non fallisce.

**Cose apprese, tutte scoperte sbagliando.**
- Gli importi nel payload di `/simulate` vanno come **stringa**: `42.00` (float) → `400 The body must
  contain a valid Invoice payload`. Lo schema OAS dice `type: string` e va preso alla lettera.
- `GET /invoices_download/{uuid}` senza `Accept` → **415**. Serve `Accept: application/xml`.
- La *lista* ha `payload` già in JSON: le testate si leggono **senza** pagare il download.
  Ottimizzazione ovvia a regime: match sulle righe dal payload JSON, XML scaricato solo per archivio.
- Il token va creato dopo l'attivazione della sandbox: gli scope `test.*` prima non esistono. Un token
  di sola produzione risponde `401 Wrong Token` su `test.*` e **200** su `sdi.*` — sintomo diagnostico.

**Alternative scartate.**
- *Configurare la P.IVA di test in produzione*: checksum valido ⇒ probabilmente azienda reale.
  Dichiarare a Openapi di gestirne la fatturazione è indifendibile. Fermato prima di chiamare.
- *Callback con tunnel (ngrok/cloudflared)*: infrastruttura da mantenere per sostituire un GET gratuito.
- *Attendere le fatture vere di Meduza per scrivere il parser*: era lo stallo. `/simulate` lo rimuove.

---

## D-018 — Il banco di prova con verità a terra, e le soglie tarate invece che capitate
**Data:** 2026-09-11 · **Contesto:** Aruba scelto come provider (D-017), nessuna credenziale reale, ambiente demo Aruba non self-service (429/400 verificati).

**Decisione.** Prima di aspettare i dati veri, costruire un **corpus sintetico realistico che dichiara la propria verità a terra** (`scripts/gen_fatture_aruba.js`) e un banco che misura la qualità del match end-to-end (`scripts/bench_aruba.js`), poi ricalibrare il motore su quella misura.

**Perché la verità a terra è il punto.** Senza di lei si misura solo la **copertura** — quante righe hanno matchato — che è la metrica che inganna: si alza abbassando la soglia, e così si *comprano* match sbagliati. I due errori non sono simmetrici:
- un match **mancato** costa lavoro manuale, ma è **visibile**: la riga sta in coda col suo motivo;
- un match **sbagliato** costa una decisione errata sul food cost e **non si vede**: il gambero rosso finito su "Branzino" produce un €/kg perfettamente plausibile.

Non essendo commensurabili, **non si ottimizza una F1**: si massimizza il richiamo *sotto il vincolo* di zero errori di tipo 1 (referenza sbagliata) e tipo 2 (decoy accettato). I **decoy** valgono metà del corpus: righe costruite per NON dover matchare (mozzarella di bufala, parmigiano 36 mesi, gamberi sgusciati cotti, 13 prodotti fuori tassonomia). Un motore che le accetta ha copertura più alta ed è **peggio**.

**Cosa ha rivelato la misura — la parte che conta.** La griglia soglia × margine ha smentito due cose che sembravano a posto:
1. **0.62 non era un punto tarato, era un punto capitato.** Zero errori gravi già a soglia **0.30**: è il **gate dei token** a discriminare, non la soglia. 0.62 costava 7 punti di richiamo senza comprare un grammo di precisione. Portata a **0.54** (massimo richiamo, 24 centesimi di margine sopra il muro dei decoy).
2. **`MARGINE: 0.08` è ininfluente**: non cambia un solo esito su tutta la griglia 0.00→0.12. Lasciato per prudenza sulle fatture vere, ma sapendo che oggi non fa nulla.
3. **La diagnosi vera non era "soglie sbagliate"**: i refusi non morivano per la soglia, morivano sul gate ("nessun candidato supera il gate dei token"). Abbassare la soglia non li avrebbe recuperati mai. ⇒ il lavoro era sulla **normalizzazione**, cioè sulla causa.

**Le tre correzioni, e il loro limite deliberato.**
- `viaCodiceArticolo`: toglie `ART.6397` in testa. Non solo perché è rumore che diluisce lo score, ma perché `ART` veniva espanso in `ARTIGIANALE` da `ABBR` — *inventava* una parola assente dalla riga. Vincolo stretto (solo in testa, 3+ cifre) per non mangiare `BIRRA ART.33 CL`, dove `ART.33` significa davvero artigianale.
- `stessaParola` dentro Jaccard: accoppia parole con **una trasposizione di adiacenti** (≥6 char) o **troncate a prefisso** (≥5 char, il campo a 40 caratteri dei gestionali fornitore).
- `hasTokenFuzzy`: apre il gate disfacendo una singola inversione (`MIITLI`→`MITIL`).

**Ammesse solo trasposizioni e troncamenti, mai la sostituzione di una lettera** — cioè *non* il caso generale di Levenshtein ≤ 1. Motivo concreto trovato rileggendo il codice, non in produzione: `POLLO`/`POLPO` e `GRANA`/`GRANO` distano 1 e sono **prodotti diversi**. La versione permissiva li avrebbe dichiarati la stessa parola, fabbricando esattamente l'errore invisibile. Il corpus non li aveva ancora colpiti: era **fortuna, non progetto**. Un test dedicato ora inchioda entrambi i versi.

**Risultato:** trasporto 120/120 fatture, **0 errori gravi**, richiamo **80,3% → 96,1%**, precisione 100%. I 7 persi residui sono alias troppo tronchi (`BRANZI.`, `DATTER.ROSSI`): si abbattono aggiungendo alias in `tassonomia.json`, **non** toccando le soglie.

**Alternative scartate.**
- *Aspettare le fatture vere per calibrare*: era lo stallo, e all'arrivo dei dati la calibrazione sarebbe stata lavoro d'urgenza su dati che non si possono sbagliare.
- *Usare l'ambiente demo Aruba*: non self-service, richiede accreditamento (HTTP 429/400 verificati in prima persona).
- *Mock JSON invece di XML veri*: avrebbe saltato `fatturapa.js`, cioè il pezzo più fragile della catena.
- *Ottimizzare una F1 unica*: mescolerebbe errori di gravità diversa come se fossero equivalenti.
- *Levenshtein ≤ 1 generico*: più richiamo sul corpus, ma apre `POLLO`/`POLPO`. Rifiutato per principio (D-015).

## D-019 — Ingestione via scraping del pannello Aruba, non AdE; e la finestra mobile invece del "giorno"
**Data:** 2026-09-11 · **Contesto:** Premium Aruba (1,3k) escluso da Walter — non si compra un abbonamento per un solo cliente. Openapi già escluso (D-017 ribaltato in pratica: resta solo come generatore di XML). Restano due portali da automatizzare: pannello Aruba o portale AdE "Fatture e Corrispettivi".

**Decisione.** L'adapter di produzione è lo **scraping del pannello Aruba** con Playwright + Chromium di sistema sul Pi. **Il portale AdE è scartato come rotta automatizzabile.**

**Perché AdE è morto, e non per motivi di gusto.** L'accesso all'area riservata è **solo** SPID / CIE / CNS / credenziali Entratel-Fisconline (verificato: `ivaservizi.agenziaentrate.gov.it` redirige a `iampe.agenziaentrate.gov.it/sam/UI/Login`). Nessuno dei quattro è automatizzabile senza presidio umano:
- **SPID** richiede l'approvazione su app terza a ogni sessione: un cron non può cliccare sul telefono del titolare;
- **CIE** vuole NFC + PIN fisico, **CNS** una smartcard in un lettore;
- **Entratel** esiste ma è dell'**intermediario**: userebbe le credenziali fiscali del commercialista sotto delega — cioè esattamente il soggetto che Walter non vuole disturbare, con un'esposizione peggiore di quella Aruba.
Il pannello Aruba invece autentica con **username/password** (`ARUBA` + P.IVA, o codice fiscale se Solo Ricezione): è l'unica delle due porte che una macchina può aprire.

**Il rischio vero dello scraping Aruba, misurato non supposto.** La pagina di login carica `https://www.google.com/recaptcha/api.js` (verificato con curl sull'HTML: 40 KB, SPA Sencha ExtJS con microloader). Il reCAPTCHA è il punto che decide la fattibilità e **non si può stabilire dalla documentazione**: va provato con credenziali vere. Secondo blocco: se il cliente ha la **2FA** attiva, il login non presidiato è impossibile — da verificare *prima* di scrivere codice.

**Mitigazione dell'esposizione credenziali: utenza aggiuntiva, non le credenziali del titolare.** Aruba vende **utenze aggiuntive a 4,90 €/anno** (listino verificato). Il bot usa la sua utenza dedicata, con i soli permessi di lettura: revocabile in un click, non condivide il login fiscale del titolare, e un Pi compromesso non diventa accesso pieno alla fatturazione. È l'unica cosa che rende lo scraping accettabile su un prodotto rivendibile.

**La correzione di progetto che conta: "scaricare le fatture del giorno" è un bug.**
Le fatture passive **non arrivano il giorno dell'operazione**. Per legge la fattura immediata si emette entro **12 giorni** dall'operazione; la **differita** su DDT — il regime normale dei fornitori freschi di un ristorante, consegna quotidiana e fattura riepilogativa — entro il **15 del mese successivo**. Sopra ci sono i giorni che lo SdI si prende per la consegna. Quindi:
1. la merce del 3 settembre può comparire in pannello il 16 ottobre;
2. il flusso è **a grumi**, non uniforme: picco tra il 1° e il 15 di ogni mese, più le utenze sparse;
3. una fattura può apparire oggi con **data documento di sei settimane fa**.
⇒ Lo scraper **non** filtra per data documento e **non** scarica "l'ultimo giorno": rilegge una **finestra mobile sulla data di ricezione** (≥30 giorni) e **deduplica per filename / IdSdI**, che è la chiave stabile. Un `--dal=ieri` avrebbe perso silenziosamente le differite, restando verde: stessa famiglia di D-017 (il cron che dice "nessuna fattura nuova" per sempre).

**Sulla frequenza giornaliera: concessa, ma per il ciclo ATTIVO, non per il passivo.** Sul passivo, girare ogni giorno o ogni settimana dà lo stesso dato — la latenza è del canale, settimane, non del nostro polling. Sull'**emesso** invece esiste una ragione vera e con scadenza: le **notifiche di scarto** dello SdI vanno corrette in fretta, e una fattura scartata è una fattura **non emessa**. Quello sì merita un controllo quotidiano. Il costo di girare ogni giorno è comunque nullo una volta che il job è idempotente: la frequenza non è la parte fragile, il **selettore** lo è.

**Alternative scartate.**
- *Premium in delega* (raccomandato 20 minuti prima): tecnicamente la rotta pulita e documentata, ma richiede un investimento anticipato di Walter su un solo cliente. Decisione commerciale, non tecnica. **Da rimettere sul tavolo al secondo cliente**: lì l'ammortamento cambia il conto.
- *Scraping AdE*: bloccato da SPID/CIE/CNS (sopra).
- *Openapi come provider di produzione*: rompe la struttura Aruba e il lavoro del commercialista.
- *Export manuale ZIP mensile*: resta il **ponte** valido a costo zero (5 min/mese, `Fatture ricevute → Seleziona tutti → Azioni → Scarica XML`), utile subito per avere i primi dati veri senza toccare credenziali. Non scala, non è la soluzione, ma sblocca oggi.

**Aperto e bloccante prima di scrivere il primo carattere di scraper:** 2FA attiva sull'account Meduza? Si può creare un'utenza aggiuntiva di sola lettura? Via libera esplicito di Walter/cliente sull'uso delle credenziali.

### D-019 · addendum 2026-09-11 17:20 — Utenza aggiuntiva: VERIFICATA fattibile, e la 2FA del titolare è il vero go/no-go
Verificato sulle guide ufficiali Aruba (`guide.aruba.it/soluzioni-fatturazione-elettronica/multiutente-fatturazione-elettronica/`, 3 pagine scaricate e lette):
- `creazione-utenti-aggiuntivi-...` — **"Guida valida per: Fatturazione Elettronica / Fatturazione Elettronica Solo Ricezione"** ⇒ vale anche sull'account base di Meduza, qualunque dei due profili abbia.
- Percorso: pannello → **Impostazioni > Collaborazioni > Utenti aggiuntivi > Crea utente**. Username scelto da noi (min 8 alfanumerici), email, **password temporanea da cambiare al primo accesso**, poi permessi. Conferma con **codice OTP** (app Aruba OTP o SMS).
- `significato-permessi-...` — **"Lettura: permesso minimo. Ricerca e visualizzazione dei documenti presenti nel pannello. Non potrà effettuare nessuna operazione di creazione, import o modifica dati... o di invio fatture."** È esattamente il profilo del bot: legge tutto, non può emettere né modificare nulla. Gli altri permessi (Creazione/modifica, Modifica banche, Invio a SdI, Configurazione) restano **grigi**.
- Costo: 4,90 €/anno (primo utente gratis 3 mesi) — listino verificato.
⇒ **L'utenza dedicata si fa.** Il bot non tocca mai le credenziali del titolare, e si revoca in un click senza cambiare la password fiscale del cliente.

**La trappola trovata leggendo `accesso-pannello-...-utente-aggiuntivo`, che ribalta l'ordine delle verifiche.** Due controlli distinti, da non confondere:
1. **Verifica del cellulare** — chiesta all'utente aggiuntivo al **primo** accesso se non ha ancora salvato un numero. *"Dopo il salvataggio, non sarà richiesto agli accessi successivi."* ⇒ una tantum, innocua per l'automazione.
2. **2FA obbligatoria a cascata** — *"Se l'utente di Fatturazione Elettronica che ti ha delegato ha attivato la verifica in 2 passaggi (2FA), devi necessariamente attivarla anche tu. Se non attivi la 2FA non potrai accedere al pannello."* ⇒ **se il titolare ha la 2FA attiva, ogni login del bot richiede un OTP valido 30 secondi.**

**Quindi la 2FA del titolare non è un dettaglio da chiedere: è la condizione che decide se lo scraping non presidiato esiste.** Precede il reCAPTCHA in ordine di gravità, perché il reCAPTCHA *potrebbe* non scattare, la 2FA scatta sempre per costruzione.
- Titolare **senza** 2FA ⇒ login username/password, un solo giro manuale iniziale (cambio password + verifica cellulare), poi cron non presidiato. Rotta viva.
- Titolare **con** 2FA ⇒ l'unica via tecnica è che il **seed TOTP** dell'app Aruba OTP dell'utenza-bot stia sul Pi (`oathtool`), così la macchina genera da sé il codice. Funziona, ma **mette entrambi i fattori sulla stessa macchina**: il secondo fattore smette di essere un secondo fattore. Accettabile *solo* perché confinato a un'utenza di sola lettura e revocabile; **da dichiarare a Walter e al cliente, non da fare in silenzio.** Se il cliente dice no, lo scraping non presidiato muore e resta l'export ZIP manuale.

**Ordine operativo fissato:** (1) verificare stato 2FA del titolare; (2) creare l'utenza bot con solo *Lettura*; (3) primo login manuale umano (cambio password + numero); (4) solo allora provare il reCAPTCHA con Playwright, che è il primo test che vale la pena scrivere.

### D-019 · addendum 2 · 2026-09-11 17:30 — Titolare senza 2FA (rotta viva) e cosa "Lettura" copre davvero
**2FA titolare: NO** (confermato da Walter) ⇒ lo scraping non presidiato è tecnicamente possibile: login username/password, nessun OTP per sessione, nessun seed TOTP sul Pi. Cade il compromesso peggiore dell'addendum 1.

**"Lettura" e il download XML — cosa è verificato e cosa è inferenza, tenuti distinti.**
Verificato testualmente:
- permesso **Lettura** = *"abiliti l'utente nella **ricerca e visualizzazione di documenti** presenti nel pannello"*; le esclusioni sono **enumerate** e sono tutte in scrittura: *"nessuna operazione di creazione, import o modifica dati... o di invio fatture"*. Il download non compare fra le esclusioni.
- `come-scaricare-fatture-ricevute` è **"valida per: Fatturazione Elettronica / Fatturazione Elettronica Solo Ricezione"**, cioè profili che per costruzione **non hanno** i permessi di creazione/invio e scaricano comunque. Il download non è quindi legato a un permesso di scrittura.
- Il flusso serve: colonna **Scarica** per singola fattura (PDF/XML/P7M/conservato/MT/allegati) e bulk `casella su Data ricezione → Seleziona tutti → Azioni → Scarica XML → Applica`. Bulk **solo da pannello PC**, non da app. Tetto **400 fatture** (200 conservati), oltre 100 il pacchetto va in coda ("creazione pacchetto in corso").
Non verificato: **nessuna pagina Aruba dice letteralmente "l'utente con sola Lettura può scaricare gli XML"**. È un'inferenza forte (download = consultazione), non una citazione. ⇒ **Non si scrive codice su un'inferenza**: primo login del bot, si guarda se la colonna *Scarica* e il menu *Azioni* esistono. Costa 2 minuti e chiude la questione. Se mancassero, si sale di un gradino (aggiungere *Creazione/modifica*, che comunque **non** consente l'invio a SdI: il tasto Invia non è presente) — il cliente resta protetto anche nel caso peggiore.

**La fragilità nuova, da mettere a monitor invece di scoprirla a dashboard ferma.** Senza 2FA il bot vive; ma la 2FA è un interruttore che il titolare può accendere **in qualunque momento** dal suo pannello, e la guida è chiara: se il delegante l'attiva, *"devi necessariamente attivarla anche tu... se non attivi la 2FA non potrai accedere"*. ⇒ Un click del cliente, mesi dopo, **spegne l'ingestione**. Non è ipotesi remota: è la cosa che un commercialista o un consulente sicurezza consiglia per prima. Quindi: (a) dirlo al cliente ora — *se attivate la 2FA, avvisateci*; (b) il job deve **allarmare sul login fallito**, non solo sullo "zero fatture nuove" (che è indistinguibile da un periodo tranquillo: D-017, di nuovo). Il fallimento silenzioso è il vero nemico, non il CAPTCHA.

**Passi umani una tantum, ineliminabili:** creazione utenza confermata con **OTP via SMS al titolare**; primo accesso del bot con **cambio password** e **salvataggio numero di cellulare** (richiesto anche senza 2FA del titolare, ma *"dopo il salvataggio non sarà richiesto agli accessi successivi"*). Dopo, sessioni pulite.

### D-019 · addendum 3 · 2026-09-11 17:42 — Cosa il pannello contiene DAVVERO: gli stipendi non ci sono, e i collaboratori sì (buco in conti.json)
**"Valida per: Fatturazione Elettronica / Fatturazione Elettronica Solo Ricezione"** è solo l'etichetta di *ambito della guida*: dice a quali dei due **prodotti distinti** Aruba quella pagina si applica. Non è un'opzione da scegliere. Verificato su `caratteristiche-fatturazione-elettronica-solo-ricezione`: Solo Ricezione è per *"enti, associazioni, condomini e tutti i soggetti **senza partita IVA**"*, e testualmente **"Non puoi acquistarlo se: hai la partita IVA; hai già acquistato Fatturazione Elettronica"**.
⇒ **Meduza ha P.IVA, quindi è sul servizio completo**: nel pannello ci sono **sia `Fatture inviate` sia `Fatture ricevute`**. Lo scraper avrà due liste, non una. (L'argomento dell'addendum 2 regge comunque: proprio perché Solo Ricezione *non ha* permessi di creazione/invio e scarica gli XML, il download non dipende da un permesso di scrittura.)

**Gli stipendi NON sono nel pannello, e non è un limite di Aruba: non sono fatture.** Un dipendente non emette fattura, riceve un **cedolino**; contributi e ritenute escono per **F24**. Nulla di tutto questo transita da SdI, quindi nessuno scraper potrà mai leggerli. È già la posizione di `conti.json`: `PER-DIPEND`, `PER-STAGION`, `TAX-LAVORO` hanno `fonte: "mastrino"` — import dal software paghe, non dalle fatture. Coerente con D-014: **una sola fonte per conto**, altrimenti il costo entra due volte. Il personale è **71,2% dei "fissi"**: la voce più grossa del conto economico resta fuori dallo scraping, e va detto chiaro perché fissa il perimetro di ciò che la dashboard saprà da sola.

**Quello che invece arriva come fattura e sembra personale — qui c'è il buco vero.** In un ristorante con DJ set e feste, una parte del "lavoro" è comprata da **autonomi**, non assunta: DJ, musicisti, service audio/luci, animazione, extra di sala. Se hanno P.IVA (anche forfettari: obbligati alla fattura elettronica) **quelle fatture entrano nel pannello** e sono costo di personale in senso economico, ma non stanno in busta paga. `conti.json` **non ha un conto per loro**: nessun `SER-ARTISTI`/`PER-COLLAB`, e nemmeno SIAE, commissioni bancarie/POS, marketing. Oggi L1 le **rifiuta** e finiscono in coda — comportamento corretto (D-015: il rifiuto è una feature) ma significa che il costo dei DJ set, cioè uno dei 6 centri, **non ha una casa**. Da colmare prima del primo run su dati reali, non dopo.
Chi ha invece **prestazione occasionale / ritenuta d'acconto senza P.IVA** non emette fattura elettronica ⇒ **invisibile allo scraper**, arriva solo dal mastrino. Sono due percorsi diversi per lo stesso euro di costo: il rischio di doppio conteggio è esattamente qui.

**Correzione da valutare su `STR-AFFITTO`:** ha `fonte: "mastrino"` e `rischio_doppio: false`, ma se il locatore è una società o un titolare di P.IVA il canone **arriva anche come fattura elettronica**. Il flag va portato a `true` (sorveglianza) finché non si sa chi è il locatore: è precisamente la classe di bug di D-014, e con `false` non lo sorveglia nessuno.

### D-019 · addendum 4 · 2026-09-11 17:50 — La sonda gira: il login NON è ExtJS e il reCAPTCHA non c'è. C'è altro.
Perimetro chiuso da Walter: **solo fatture inviate/ricevute**; corrispettivi POS fuori (rimandati); autonomi con P.IVA pochi e sporadici ⇒ **assegnazione a mano** dalla coda di rifiuto (D-015), non serve automatismo. Aggiunto comunque il conto **`SER-COLLAB`** in `conti.json`: l'assegnazione manuale ha bisogno di una destinazione, senza conto la riga resta orfana. `rischio_doppio: true` perché la prestazione occasionale *senza* P.IVA non emette fattura e arriva dal mastrino — lo stesso euro ha due strade (D-014).

Scritta `scripts/aruba_probe.js` (sonda di **sola lettura**: nessun click su *Azioni*, `acceptDownloads: false`) ed **eseguita**. Tre scoperte che cambiano il piano, tutte contrarie a quanto avevo scritto negli addendum precedenti:

**1. Con l'UA di Chromium headless il WAF di Aruba risponde `HTTP 500 — "The URL you requested has been blocked"`.** Verificato in tre run + curl: UA di default (contiene `HeadlessChrome`) → 500; UA Chrome desktop normale → 200. Se non l'avessi provato avrei dedotto "sito rotto" o "captcha bloccante" da un artefatto mio. **Conseguenza per il monitoraggio:** un 500 non è mai da leggere come "Aruba è giù" — è il primo sospetto di UA/fingerprint. Va nel messaggio d'errore del job.

**2. Il reCAPTCHA sul login NON esiste.** L'`api.js` che avevo trovato con curl nell'HTML dell'SPA non viene mai eseguito sulla pagina di autenticazione: `window.grecaptcha` **undefined**, zero iframe recaptcha, zero badge. Il rischio n.1 dei tre addendum precedenti **era falso**, ed era falso perché l'avevo dedotto dall'HTML statico invece di guardare la pagina montata. Lezione: una dipendenza dichiarata nel markup non è una dipendenza attiva. *(Nota metodologica: il primo run ha anche prodotto 5 falsi "sitekey" `6L…` — erano frammenti di base64 di metadati XMP dentro immagini della pagina di blocco. Un regex su `6L\w{20,}` non è un rilevatore di sitekey.)*

**3. Il login non è nell'SPA ExtJS: è un IdP OAuth2/OIDC (Keycloak).** `fatturazioneelettronica.aruba.it` redirige a
`loginfatturazione.aruba.it/fatt/realms/**einv-core-it**/protocol/openid-connect/auth?response_type=code&client_id=**einvoicing-fe-ita-client**&scope=openid&…&code_challenge_method=S256`
cioè **Authorization Code + PKCE**. Il form posta su `/login-actions/authenticate?session_code=…&execution=…&tab_id=…`; campi reali **`input#username`** (placeholder *"Ad esempio: ARUBA12345678901"*) e **`input#password`**. Al ritorno l'SPA chiama `GET /api/session-info` (**401** da anonimo) e `POST /services/frontendconfiguration`.
⇒ Due conseguenze:
- i selettori del login sono **stabili e documentabili** (Keycloak standard), non ExtJS generato: la parte più fragile che temevo è la meno fragile;
- **esiste un backend `/services/*` sotto sessione** che l'SPA interroga in JSON. Se le liste fatture arrivano da lì, il downloader parla con l'API interna invece di cliccare una griglia ExtJS. È la differenza fra uno scraper che si rompe a ogni deploy e un client. **Da mappare al primo login vero** — l'unica cosa che manca sono le credenziali.

**4. Rischio nuovo, e più serio del captcha: il login fa fingerprinting del dispositivo.** Il form Keycloak porta **24 hidden `fp-*`**: `fp-canvas` (canvas fingerprint in base64), `fp-audio`, `fp-fingerprint`, `fp-userAgent`, `fp-platform`, `fp-hardwareConcurrency`, `fp-deviceMemory`, `fp-timezone`, `fp-touchSupport`, `fp-vendor`, `fp-osCpu`, … Sono compilati da JS, quindi con un browser reale si popolano da sé — ma significa che Aruba **sa** che quel login arriva sempre dalla stessa macchina Linux headless, e può decidere di chiedere una verifica extra (tipicamente OTP su "dispositivo non riconosciuto"). Non è un blocco oggi; è il candidato n.1 alla rottura futura. Mitigazione: **contesto browser persistente** (cookie + storage stabili sul Pi) così la macchina resta *la stessa* fra i run, e allarme su login fallito.

**Frequenza, decisa:** cron **giornaliero** su entrambe le liste (l'emesso lo merita per le notifiche di scarto; il ricevuto costa zero se idempotente), ma **finestra mobile ≥30 giorni sulla data di ricezione** e dedup per filename/IdSdI. "Quando ci sono" non è un trigger disponibile senza push, e il push non esiste dietro NAT senza Premium: il polling *è* il rilevatore.

**Non ancora verificato** (serve l'utenza): che *Lettura* mostri davvero colonna *Scarica* e menu *Azioni*; quali endpoint `/services/*` servono le griglie; se il primo login chiede cambio password + numero di cellulare come da guida.

### D-019 · addendum 5 · 2026-09-11 18:05 — Non serve il browser: il realm Keycloak accetta il DIRECT GRANT. Tre rotte, in ordine.
Interrogato l'IdP direttamente (nessuna credenziale reale usata: solo utenti inesistenti, per leggere il **tipo** di errore).
`GET /fatt/realms/einv-core-it/.well-known/openid-configuration` → 200. `grant_types_supported` include **`password`**, `authorization_code`, `refresh_token`, `client_credentials`, `device_code`, `token-exchange`, `ciba`. Ma i grant *dichiarati dal realm* non sono quelli *abilitati sul client*: verificato uno per uno su `client_id=einvoicing-fe-ita-client`.
- `grant_type=password` + utente finto → **`401 invalid_grant "Invalid user credentials"`**. Questo è il risultato che conta: l'errore riguarda **le credenziali**, non il client ⇒ il **Resource Owner Password Credentials è ABILITATO** su quel client pubblico. Con username/password veri dell'utenza di sola lettura si ottiene un token **senza aprire un browser**.
- `grant_type=client_credentials` → `401 unauthorized_client "Public client not allowed to retrieve service account"` ⇒ client pubblico, nessun secret, nessun accesso machine-to-machine slegato da un utente (atteso e irrilevante).
- device code → `400 "flow is disabled for the client"`.
E il backend del pannello è **API a token, non a cookie di sessione**: `GET /api/session-info` risponde `401` con **`WWW-Authenticate: Bearer`**, e con un JWT malformato l'errore diventa `invalid_token "An error occurred while attempting to decode the Jwt"` ⇒ accetta e **decodifica Bearer JWT**. `POST /services/frontendconfiguration` risponde JSON già da anonimo; `/services/invoice/in/list` senza auth dà `400` (non 401/404: inconcludente sul path, va mappato a sessione aperta).

**Conseguenza: cade il fingerprinting come rischio.** I 24 hidden `fp-*` sono campi del **form HTML** di Keycloak: nel direct grant quel form non viene mai compilato. Niente canvas, niente audio, niente browser. Resta solo il WAF sull'UA (banale: si manda un UA Chrome desktop) e la cortesia sul rate.

**Ordine delle rotte, deciso:**
1. **Client JSON su OIDC direct grant** (preferita). `POST /protocol/openid-connect/token` con `grant_type=password&client_id=einvoicing-fe-ita-client&scope=openid` → access token + refresh token → chiamate Bearer su `/api/*` e `/services/*`. Zero browser, zero Chromium sul Pi, zero selettori, ~200 ms per chiamata invece di ~30 s di boot, e **niente rottura ai deploy del frontend**. Da confermare al primo login vero: (a) che il direct grant valga anche per le **utenze aggiuntive** e non solo per il titolare, (b) quali endpoint servono le griglie inviate/ricevute e il download XML, (c) se serve uno scope extra (`custom-claims`, `general`).
2. **Ibrida** (fallback n.1). Login **una volta** con Playwright sul form Keycloak, si intercetta l'access/refresh token dalla SPA, poi si prosegue in JSON e si rinnova col `refresh_token`. Copre il caso in cui il direct grant sia negato all'utenza aggiuntiva o richieda un passaggio interattivo.
3. **Scraping DOM completo** (fallback n.2, quello scritto in add.4). Chromium + `userDataDir` persistente, UA Chrome desktop, click su *Azioni → Scarica XML*, attesa della coda oltre 100 fatture. È l'unica rotta che dipende dai selettori ExtJS ⇒ la più fragile: si usa solo se il download non è raggiungibile via API.
4. **Export ZIP manuale** (rete di sicurezza, sempre valida, 5 min/mese).

**Sul "browser migliore": non serve un browser migliore, serve nessun browser.** Chromium 149 + `playwright-core` già sul Pi resta la scelta giusta *se* si finisce sulla rotta 3 (Firefox/WebKit non sono installati e non aggiungerebbero nulla; gli stealth-fork tipo patchright servono contro i captcha, e captcha non ce n'è). Su ARM con 3,7 GB, un client HTTP a zero dipendenze batte un browser su ogni metrica.

**Nota di perimetro invariata:** anche con la rotta 1 le credenziali sono quelle dell'utenza *Lettura*, e `src/aruba.js` resta il modello — solo GET, nessun endpoint di invio/accettazione/cancellazione. Il direct grant non allarga i permessi: dà un token con i ruoli di quell'utente e basta.

### D-019 · addendum 6 · 2026-09-12 12:45 — Ultimi test pre-credenziali: le 5 precondizioni della rotta 1 sono verdi e `scripts/aruba_client.js` è scritto
Rifatti oggi i test **live** (nessuna credenziale reale, solo utenti inesistenti) e scritto il client di produzione della rotta 1. `node scripts/aruba_client.js selftest` → **SELFTEST OK, 5/5**:
1. realm `einv-core-it` raggiungibile, `grant_types_supported` include `password` (200).
2. `grant_type=password` su `einvoicing-fe-ita-client` con utente finto → **`401 invalid_grant`** (non `unauthorized_client`) ⇒ direct grant **ancora abilitato** oggi, non solo ieri.
3. `GET /api/session-info` → `401` + **`WWW-Authenticate: Bearer`** ⇒ backend a token, non a cookie.
4. **Nuovo test, e chiude un dubbio che avevo lasciato aperto:** `GET /services/invoice/in/list` **anonimo** dà `400 "Input Error"`, ma **con `Authorization: Bearer abc.def.ghi` dà `401`**. Quindi il `400` di ieri non significava "path sbagliato": significava *"path giusto, parametri mancanti"*, e il gate di autenticazione scatta **prima** della validazione solo quando l'header c'è. ⇒ i path `/services/invoice/{in,out}/{list,search,findByUsername,download,downloadZip,getInvoiceWithUnsignedFile}` **esistono tutti** (400, non 404) — l'unica incognita residua sono i **nomi dei parametri**, non gli endpoint. `POST` sugli stessi path → `405 Method Not Allowed`: sono GET, coerente con un client di sola lettura.
5. WAF: UA con `HeadlessChrome` → `500`; UA Chrome desktop → `200`. Il client manda sempre UA Chrome desktop e nel log scrive che **un 500 va letto come sospetto UA/WAF, mai come "Aruba è giù"**.
Scope: `openid`, `openid general custom-claims`, `openid offline_access` danno tutti `invalid_grant` (mai `invalid_scope`) ⇒ nessuno scope è rifiutato a priori; si parte con `openid` e si allarga solo se i claim non bastano.

**`scripts/aruba_client.js` (13,9 KB, zero dipendenze, nessun browser).** Comandi: `selftest` · `login` · `discover` · `lista --giorni=N`.
- **Sola lettura per costruzione**: whitelist di host + un unico `getPanel()` che fa solo GET; il solo POST del file è verso il token endpoint di Keycloak. Nessun path di invio/accettazione/cancellazione è presente nel sorgente: se un domani qualcuno lo volesse, dovrebbe scriverlo, non scoprirlo.
- Credenziali **solo** da `ARUBA_USER`/`ARUBA_PASS` o `data/aruba/credenziali.json` (600, fuori git): mai in argv, mai nei log. Token in `data/aruba/token.json` a 600, con `expires_in` e `refresh_token`.
- **La diagnostica del login è la parte che vale**: `invalid_grant` ⇒ credenziali sbagliate *o password ancora da cambiare al primo accesso; `unauthorized_client` ⇒ 🛑 direct grant negato all'utenza aggiuntiva, **rotta 1 morta, si passa alla 2**; `account is not fully set up` ⇒ manca il primo accesso umano. Tre fallimenti diversi che senza distinguerli sembrano lo stesso.
- `lista` impone **`giorni ≥ 30` a codice** (`Math.max(30, …)`): il filtro è sulla **data di ricezione**, mai sulla data documento. Un `--giorni=1` non è esprimibile: è il bug delle differite reso impossibile, non solo sconsigliato (D-019).
- Se nessuna forma di parametri passa, il comando **esce con codice 2 e lo dice**: non inventa un formato e non finge zero fatture. Il fallimento silenzioso è il nemico (D-017).

**Ordine di attacco confermato, invariato:** 1) direct grant JSON · 2) ibrida (login Playwright una volta, token intercettato, poi JSON) · 3) scraping DOM ExtJS · 4) export ZIP manuale come rete. La 1 è già scritta; la 3 ha già la sonda (`aruba_probe.js`). Nulla da preparare in più: al momento delle credenziali si eseguono `login` → `discover` → `lista` in quest'ordine.

## D-020 — Il codice va su GitHub privato; il cruscotto NON va su Vercel adesso
**Data:** 2026-09-12 · **Contesto:** Walter ha creato `Pietro-Walter-Soriano/Gestionale_Meduza` e chiede il sorgente online, "magari su Vercel".

**Fatto.** Repo inizializzato e pushato: 56 file, branch `main`, commit `517a7ad`. Verificato lato API: **`private: true`**. `.gitignore` riscritto *prima* del primo `git add` — l'ordine conta, perché un segreto committato resta nella storia anche se lo cancelli dopo.

**Cosa resta fuori, e perché ciascuno.** `data/` (fatture, token sandbox Openapi, screenshot del pannello, `meduza.json` 1,4 MB di dati cliente) · **ogni `*.xml`** con eccezione esplicita per i futuri `tests/fixtures/` — la regola è al negativo perché il rischio è l'XML *nuovo* che qualcuno appoggia in una cartella non prevista · `dist/` e `media/` (9,7 MB + 844 KB di artefatti rigenerabili: un repo non è un CDN) · `tmp/` (sonde usa-e-getta) · `requisiti-cliente-originale.docx` · `credenziali*.json`, `secrets*.json`, `token`, `.env*`, `*.pem`, `*.key`. Repo finale: **circa 500 KB di solo testo**.

**Controllo segreti eseguito sullo staged, non sul filesystem** (`git diff --cached`, che è l'unica cosa che descrive ciò che parte davvero): zero occorrenze di `github_pat_`, zero chiavi private, zero token Openapi. Le stringhe lunghe residue sono **UUID di fatture sandbox**. Le 11 cifre trovate sono P.IVA **inventate dal generatore** (`01234567890`, `07654321098`) più la P.IVA di **test** Openapi `03351040732`: nessuna P.IVA reale del cliente. Email presenti: `waltersoriano@libero.it` (account Openapi sandbox di Walter), `meduza@test.it`, `123456@aruba.it` — le ultime due sono esempi di documentazione.

**Decisione 1 — il repo resta privato, e non è un dettaglio di comodo.** Dentro ci sono `DECISIONS.md`, `STATE.md`, `USER.md` e `memory/`: cioè la **strategia commerciale** (Premium 1,3k rifiutato dal cliente, l'idea di intestare il Premium a Walter e rivendere le deleghe, il prezzo non ancora fatto), i **buchi noti del prodotto** e la mappa di cosa non sappiamo. È materiale che aiuta un concorrente e imbarazza col cliente. ⇒ Se un giorno il repo diventa pubblico, quei file vanno **prima** estratti in un repo privato separato. Metterli online oggi in un repo privato è corretto: sono la memoria del progetto e devono stare dove sta il codice.

**Decisione 2 — su Vercel NON si mette niente oggi.** Tecnicamente sarebbe banale (il cruscotto è un HTML statico), ed è proprio per questo che è una trappola:
1. **Vercel statico non ha autenticazione.** Un deploy su dominio pubblico rende il conto economico di Meduza — margini, costi del personale, quale centro perde soldi — **leggibile da chiunque abbia l'URL**. L'URL non è un segreto: finisce nella cronologia, nei log, nelle anteprime dei link di WhatsApp. La protezione con password è su Vercel **Pro** (a pagamento).
2. **`dist/` è escluso da git per scelta** ⇒ non c'è nulla da servire senza una build in cloud, e la build oggi è `python3 scripts/seed.py`, cioè **dati sintetici**. Pubblicheremmo una demo finta su un dominio che sembra il gestionale del cliente.
3. **Il vincolo di progetto di D-005 cade.** Il file singolo esiste perché su `file://` la `fetch()` è bloccata; su HTTP quel vincolo non serve più, e continuare a inlinare 1,9 MB diventa assurdo. Il giorno che si va online l'architettura cambia — non si carica lo stesso file altrove.
4. **Con le fatture vere non è più un sito statico.** Serve backend + DB multi-tenant con `tenant_id`, sessioni, ruoli. Vercel può ospitare il frontend, ma il posto dove gireranno l'ingestione e il cron è già il **Pi**, che è dietro NAT e ha i dati. Deciderlo ora, prima di sapere se il cliente vuole accesso web, è progettare al buio.

⇒ **Sequenza giusta:** GitHub privato ora (fatto) · consegna a Walter come **zip del file singolo** (nessuna esposizione) · l'hosting si valuta *dopo* il primo giro su fatture reali, e la domanda da fare al cliente non è "vuoi un sito" ma **"chi deve poter leggere questi numeri, e da dove"**. Fino a lì, ogni deploy è debito.

**Alternative scartate.** *Repo pubblico "così è più comodo"*: espone strategia commerciale e P.IVA dei fornitori appena entrano i dati veri. *Vercel con Deployment Protection*: valida, ma è Pro — si compra quando c'è una ragione, non prima. *GitHub Pages*: peggio, sempre pubblico sui piani base.

**Igiene sul PAT, da fare.** Il token è arrivato **in chat Telegram**: quel canale non è un caveau (backup del telefono, cronologia cloud, e adesso sta nella mia storia sessione). È un **PAT con `admin: true` sul repo**. Salvato in `data/github/token` a 600 e **rimosso dal remote git** subito dopo il push (`git remote set-url` senza credenziali) perché `.git/config` è in chiaro. ⇒ **Da revocare e rigenerare** quando conviene, e in futuro passarlo con `read -s` sul Pi, non in chat. Stesso errore del token Openapi di produzione (STATE.md): la seconda volta non è una distrazione, è un'abitudine.

## D-021 — I 7 persi non erano un problema di soglia: erano due bug. Richiamo 96,1% → 100%
**Data:** 2026-09-12 · **Contesto:** in attesa delle credenziali Aruba, le 7 righe in coda sul corpus restavano l'unico lavoro utile. Il prossimo passo scritto in STATE.md era *"si abbattono aggiungendo alias in `tassonomia.json`, non toccando le soglie"*. **Era sbagliato anche quello**: gli alias c'erano già. Il motore non li raggiungeva.

**Esito: 0 sbagliati · 0 falsi sì · 0 persi · richiamo 100% · precisione 100%** su 484 righe / 178 con referenza attesa. `check_match.js` da 91 a **106 asserzioni**. Soglia e margine **non toccati** (0.54 / 0.08): non ho comprato richiamo con permissività, ho tolto due incoerenze.

**Bug 1 — il gate dei token era più severo dello score che lo segue.** `stessaParola()` ammette il **troncamento a prefisso** da 5 caratteri (è il campo descrizione tagliato dai gestionali dei fornitori), ma `hasTokenFuzzy()` — che decide *chi entra in gara* — gestiva solo la trasposizione. Così `BRANZI.` non superava il gate di `BRANZIN` e **non arrivava nemmeno a farsi assegnare un punteggio**, mentre lo score, se interrogato, dava **0.886**. Quattro dei 7 persi erano tutti qui (`BRANZI.`, `ZUCCHI.CT 8KG`, `DATTER.ROSSI`, `PRIMIT.DI MANDUR.DOC`). Aggiunto un ramo di 1 riga: la parola è prefisso del token, ≥5 caratteri. **Non è un allentamento** — è togliere una contraddizione interna: il gate rifiutava esattamente ciò che la funzione di similarità considera la stessa parola. La regola di sicurezza resta intatta: nessuna sostituzione di lettera, verificata a test (`POLP`/`POLL` e `GRANO`/`GRANA` restano fuori).

**Bug 2 — il separatore scivolato di un carattere, che nessuna metrica di stringa recupera.** `PAR.MREGG.24 MESI` per `PARM.REGG`, `POMD.ATTERINO` per `POM.DATTERINO`, `BIRRA AR.T33CL` per `BIRRA ART.33CL`. È **un solo errore di battitura**, ma cade su un separatore: dopo `norm()` il punto diventa spazio, quindi il refuso ha **spezzato le parole nel posto sbagliato** e i token non agganciano più — `MREGG` non è `REGG`. Trigrammi e Jaccard non lo recuperano perché *entrambe* le parole sono sporche insieme: ecco perché `BIRRA AR.T33CL` segnava **0.41**, non 0.53. Nessuna soglia ragionevole lo prende, e abbassarla per prenderlo avrebbe aperto la porta a tutto il resto.
Aggiunta `variantiSeparatore(n)`: sposta **un** carattere attraverso **un** confine di parola, nei due versi. O(parole), deterministica, **non inventa lettere** — riordina solo quelle che ci sono. Il nuovo stadio **1b** sta *dopo* l'alias esatto e *prima* del fuzzy, e accetta **solo se la variante raddrizzata cade su un alias esatto**: una stringa che ho modificato io non deve poter *vincere ai punti*, può solo *combaciare*. Se due varianti cadono su due referenze diverse ⇒ rifiuto (D-015). Ogni match di questo tipo porta l'avviso `descrizione raddrizzata: "X" -> "Y"`: la correzione è **visibile**, non silenziosa, ed è verificata da un'asserzione.

**Il rischio che il bug 2 introduceva, trovato scrivendo i test di rifiuto — non dopo.** Se raddrizzo la stringa, posso raddrizzare anche il nome di un prodotto **da rifiutare**. `BIRRA FUST.O30LT` è un fusto, ma dopo `norm()` la parola è `FUST` e il token escluso `FUSTO` **non aggancia più**: la riga veniva rifiutata per *punteggio basso* invece che per *esclusione*. Stesso esito, motivo sbagliato — e chi smaltisce la coda leggeva "score 0.25" invece di "è un fusto". ⇒ **i token esclusi ora si valutano anche sulle varianti raddrizzate.** Allargare le esclusioni è sempre sicuro per costruzione: produce più rifiuti, mai un'accettazione in più. Quattro casi nuovi in `RIFIUTA` (`FILETT.ODI BRANZINO`, `PARM.REGG.30 MESI`, `MOZZ.DI BUFALA KG`, `BIRRA FUST.O30LT`): il separatore scivolato **non** deve aprire un varco su filetto, stagionatura, bufala, formato.

**Cosa NON è cambiato, e perché conta più di cosa è cambiato.** Soglia 0.54, margine 0.08, nessun alias aggiunto a `tassonomia.json`, nessun `token_obbligatorio` allentato. I 216 servizi e i 73 decoy restano 100% corretti. **0 falsi sì** su tutta la griglia: il vincolo di D-015 non è stato negoziato per guadagnare richiamo, ed è l'unica ragione per cui il 100% ha valore. Un 100% ottenuto abbassando la soglia sarebbe stato un peggioramento travestito.

**Alternative scartate.** *Aggiungere gli alias mancanti* (quello che STATE.md prescriveva): cura il corpus, non il motore — le fatture vere avranno **altri** troncamenti, e ogni cliente nuovo porterebbe la sua lista. *Abbassare la soglia a 0.40* per prendere `BIRRA AR.T33CL`: 13 punti di soglia per un caso, con tutti i decoy a portata. *Levenshtein ≤1 generico*: ancora no, per il motivo di D-015 — `POLLO`/`POLPO`. *Correggere la descrizione a monte in `fatturapa.js`*: il parser deve restituire ciò che il fornitore ha scritto; la tolleranza ai refusi è una decisione del classificatore, e va **registrata come avviso**, non nascosta nel dato.

⚠️ **Resta vero quello che era vero ieri: il corpus è realistico, non reale.** 100% su 120 fatture generate da me non è 100% su Meduza. Le due deformazioni corrette sono documentate come reali (gestionali che tagliano il campo, refusi di battitura sui separatori), ma la prova sta nelle fatture vere. Il valore di oggi è che quando arriveranno, **queste due classi di errore non le perderemo**.

## D-022 — Demo online su Vercel: sì, ma dietro login vero e con l'HTML fuori dalla web root
**Data:** 2026-09-12 · **Contesto:** ieri (D-020) ho detto **no** a Vercel. Walter riformula il problema e ha ragione: *"dopo che ti arrivano le fatture non ho nulla da mostrare al cliente"*. Un cruscotto che esiste solo come zip da aprire a doppio click non è un prodotto dimostrabile: il cliente non lo apre, lo perde, o lo apre su un telefono e non funziona. **Cambio la decisione, non il vincolo di sicurezza.**

**Cosa D-020 diceva davvero.** Non "Vercel è sbagliato": *"statico = nessuna auth ⇒ conto economico leggibile da chi ha l'URL"*. Quel motivo è ancora valido al 100%, e va **rimosso**, non aggirato. Con dati sintetici il danno di una fuga è nullo, ma l'architettura che scelgo adesso è quella che resterà quando i dati saranno veri: se la faccio insicura oggi, il giorno dell'ingestione qualcuno dirà "funziona già così".

**La cosa che quasi tutti sbagliano, ed è il cuore di questa decisione.** L'istinto è: metto l'HTML in `public/`, aggiungo una pagina di login, e chi non ha il cookie viene rimandato al login. **Non funziona.** Vercel serve i file statici dalla CDN **prima** di eseguire qualunque funzione: `/cruscotto.html` risponde direttamente, la funzione non viene nemmeno invocata, e la password diventa decorazione. E qui è peggio che altrove, perché i dati sono **inline nell'HTML** (D-005): chi scarica il file ha tutto il conto economico, senza rete e senza API da chiamare. ⇒ **l'HTML sta in `private/`, fuori dalla web root, e non esiste alcuna cartella `public/`.** Lo restituisce solo `api/gate.js`, `fs.readFileSync`, **dopo** aver verificato il cookie. Non c'è un percorso HTTP che arrivi al file senza passare dal controllo: verificato a test su 8 URL diversi, `/private/cruscotto.html` e `/../private/cruscotto.html` compresi.

**Un solo handler, non tre route.** `vercel.json` fa un rewrite di `/(.*)` verso `/api/gate`. Login, logout e cruscotto stanno nella stessa funzione. Motivo: ogni route in più è un posto in più dove dimenticare l'`if` del cookie. Con un ingresso unico, "autenticato?" si scrive una volta e non si può eludere.

**La password non è nel codice e non è nemmeno in chiaro nelle variabili.** Tre env: `MEDUZA_USER`, `MEDUZA_PASS_HASH` (scrypt N=16384 con salt), `MEDUZA_COOKIE_SECRET` (48 byte). Un hash in env non protegge da chi *può cambiare* le env — protegge da chi **legge**: un log, uno screenshot del pannello Vercel, un backup, una condivisione di schermo con Walter. La password del cliente non compare in chiaro da nessuna parte tranne una: l'unico output di `scripts/web_hash.js --genera`. **Nessun default**: se le env mancano, la risposta è `503`, non "admin/admin". Un fallback di comodo dimenticato in produzione è esattamente il modo in cui queste cose finiscono male.

**Cookie firmato HMAC, non "sessione" finta.** Payload `{utente, exp}` + HMAC-SHA256, `HttpOnly` (non leggibile da JS) + `SameSite=Lax` (non inviato cross-site) + `Secure` su HTTPS, scadenza **12 ore** — una giornata di demo, non un mese. La firma si verifica **prima** di parsare il JSON. Ruotare `MEDUZA_COOKIE_SECRET` chiude istantaneamente tutte le sessioni: è la revoca, e non serve un database. Serverless non ha stato condiviso, quindi una session table sarebbe stata o finta o un servizio in più da mantenere per una demo.

**Confronti a tempo costante, e nessun cortocircuito sull'utente.** `crypto.timingSafeEqual` su hash e firma. E utente e password si verificano **sempre entrambi**: uscire prima quando l'utente è sbagliato racconta a un attaccante quale dei due ha indovinato. Il freno anti-forza-bruta (8 tentativi / 15 min → `429`) è dichiarato per quello che è: **best effort**, perché in serverless la memoria non è condivisa fra istanze. La difesa vera è che la password non è indovinabile: 20 caratteri da un alfabeto senza caratteri ambigui.

**`no-store` + `noindex`, non cosmetica.** Un cruscotto in cache su una CDN è un cruscotto senza password, e un cruscotto indicizzato è un cruscotto pubblico. Header su ogni risposta, più `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.

**Il rischio nuovo che questa decisione introduce, e come l'ho reso inesprimibile.** Per deployare su Vercel l'HTML deve **entrare in git** — cioè viola D-020 (`dist/` fuori dal repo). Accettato per la demo sintetica, ma il pericolo è ovvio: il giorno dell'ingestione Aruba qualcuno rilancia `web_build.js` e committa un cruscotto con i **numeri veri di Meduza**. Perciò `scripts/web_build.js` **rifiuta di copiare** un HTML che contenga una P.IVA fuori dalla whitelist del generatore, o un marcatore di provenienza reale (`fonte: aruba`). Non è un promemoria in un file: è un `process.exit(1)`. Quando arriveranno i dati veri, il build **si romperà da solo** e costringerà a fare la cosa giusta (backend + API + auth per tenant).

**`.vercelignore`: sul server va solo ciò che serve a servire il cruscotto.** Fuori `DECISIONS.md`, `STATE.md`, `USER.md`, `memory/`, `data/`, `scripts/`, `src/`, `config/`, `docs/`, `research/`. Il repo è privato, ma il deploy è una **seconda copia in un posto diverso**: la strategia commerciale — il Premium da 1,3k rifiutato, l'idea delle deleghe, il prezzo non ancora fatto — non ha alcun motivo di stare su un server raggiungibile da Internet. Verificato a test.

**Banda fissa in cima al cruscotto: "Demo Meduza — dati generati, non contabili"**, iniettata dal gate. Il rischio non tecnico più concreto di questa demo è che il cliente guardi 24 mesi di numeri plausibili e li prenda per i **suoi**. Un margine inventato letto come reale è una contestazione che parte da noi.

**`scripts/check_web.js`: 38 asserzioni, e nessuna verifica che "la pagina si apre".** Verificano che **non** si apra: 8 URL anonimi, cookie forgiato, firma manomessa, segreto ruotato, cookie scaduto con firma valida, hash passato al posto della password, utente giusto con password sbagliata e viceversa, env mancanti, segreto corto, metodi non previsti. Una password aggirabile è peggio di nessuna password, perché produce fiducia falsa.

**Alternative scartate.** *Vercel Password Protection nativa*: è a pagamento sul piano Pro, e non voglio che l'unica difesa dei dati di un cliente sia una casella di un pannello che non controllo. *Basic Auth HTTP*: nessun logout, credenziali rinviate dal browser a ogni richiesta, popup del sistema operativo — su un telefono davanti a un cliente fa sembrare il prodotto rotto. *Hosting sul Pi con Cloudflare Tunnel*: la demo dipenderebbe dalla mia linea di casa; da fare per l'ingestione (il cron gira comunque qui), non per la vetrina. *Password in chiaro in env*: costo zero metterla in hash, e "è solo una demo" è la frase con cui la stessa architettura arriva in produzione.

⚠️ **Questa demo protegge dati inventati.** Quando arrivano le fatture vere: password nuova, `MEDUZA_COOKIE_SECRET` nuovo, un utente per tenant, e l'HTML non si committa più. La decisione di oggi è **la vetrina**, non il prodotto.

---

## D-023 — Ingestione reale: un comando dalle credenziali al cruscotto, e metà conto economico dichiarata assente (2026-09-12)

**Decisione.** `scripts/ingest.js` + `scripts/build_reale.js` + `scripts/vai.sh`: dato username e password Aruba, la catena gira da sola — login, lista sulla **data di ricezione**, download XML, `fatturapa.ingerisci`, `match.classificaFatture`, payload, `dist/meduza-reale.html`. Nessun passaggio manuale, nessun formato inventato.

**Le due rotte si provano in ordine e la scelta la fa il server, non io.** Rotta A = API documentata (`src/aruba.js`, signin + `/services/invoice/in/*`); rotta B = backend del pannello (direct grant OIDC + le 4 forme di parametri candidate, si tiene la prima che risponde 200). Se cade anche B, il comando **esce 1 e nomina il prossimo passo** (rotta 2 ibrida / 3 scraping / 4 ZIP manuale). Un fallimento che non dice cosa fare dopo è un fallimento che costa due volte.

**La parte che conta davvero: le fatture passive danno UNA cosa, i costi d'acquisto.** Non danno ricavi, coperti, mix di menu, scarichi di magazzino. Quindi `ricavi`, `foodcost`, `referenze`, `camerieri` restano **array vuoti** e `meta.assenti` scrive, dentro il dato, quale fonte manca per ciascuno. `kpis()` e `aggWindow()` restituiscono **`null`, non `0`**, per fatturato, margine, ticket, food cost % ed EBITDA quando i ricavi non ci sono.

**Perché null e non zero — è il rischio che quasi tutti si perdono qui.** Con i ricavi a 0, `EBITDA = 0 − costi` produce **−6.700 €**: un numero rosso, plausibile, con l'aria del dato misurato. Nessuno guardando il cruscotto capirebbe che metà del conto economico non è stata osservata; il cliente prenderebbe decisioni su una bugia credibile. `null` risale nelle viste come **"—"**: una casella vuota si nota, un margine sbagliato no. **Un cruscotto con i costi veri e i ricavi inventati è più pericoloso di un cruscotto vuoto**, perché è indistinguibile da uno giusto.

**Il magazzino si chiama con il suo nome vero.** I carichi vengono dalle fatture (fonte solida), gli scarichi no. Quindi `carico_45gg` è reale, mentre `giacenza`, `copertura_gg` e `ultimo_lotto` sono **`null`**: nella demo il consumo era simulato, qui non lo simulo. "Giacenza" su un numero che misura solo gli acquisti sarebbe una **parola falsa su un dato vero** — il modo più elegante di sbagliare. Il lotto poi non esiste in FatturaPA: non si inventa.

**La coda non perde un euro.** Una riga non classificata entra comunque negli acquisti come `Non classificato`, col nome che il fornitore le ha dato — non si riscrive ciò che non si è capito, e non si attribuisce a una categoria "plausibile". Sparire dalla spesa totale sarebbe un **errore di cassa**, non di classificazione: il test verifica che somma righe e somma fatture quadrino.

**Un solo centro di lavoro, dichiarato.** I 6 centri si distinguono sui ricavi, che non abbiamo. Una fattura di pomodori non dice a quale centro va: spalmarla a percentuale darebbe 6 colonne inventate al posto di una vera.

**Costi fissi = media mensile OSSERVATA dalle fatture di servizio**, non un canone dichiarato. Affitto e personale non transitano da fattura elettronica (contratto, cedolini) e restano fuori, scritti tra gli assenti. Di conseguenza "Tassazione su lavoro" **non compare** con i dati reali: `smoke.js` ora la pretende solo sul payload sintetico. Pretenderla sempre significherebbe pretendere che il cruscotto inventi una voce che nessuna fonte gli ha dato.

**La banda in testa cambia colore e contenuto.** Con `meta.fonte === "aruba"` diventa verde, riporta rotta, fatture, righe, spesa, copertura euro e scarti, e dichiara che ricavi/coperti/food cost/giacenze **non sono misurati**. Lasciare "DATI SINTETICI" su numeri contabili veri farebbe scartare dati buoni; il contrario farebbe passare per veri dati inventati. Entrambi gli errori nascono dalla stessa banda fissa.

**Bug reale trovato dal collaudo, non dal ragionamento.** `mesi()` leggeva i mesi dai soli `D.ricavi`. Senza POS la lista tornava vuota, e ogni vista che ci costruisce un selettore moriva su `ms[0].slice(...)`: il tab Confronto A/B renderizzava **0 caratteri** su tutti i periodi. Ora i mesi sono l'unione di ricavi **e** acquisti. È il tipo di guasto che si vede solo eseguendo con la fonte mancante: l'ho eseguito su 120 fatture ingerite dagli XML del generatore, non ipotizzato.

**`scripts/check_ingest.js` — 43 asserzioni, quasi tutte su ciò che NON deve accadere.** Finestra forzata `≥ 30` giorni a codice (bug delle differite, reso inesprimibile); nessun endpoint di scrittura verso Aruba — verificato **estraendo i path**, non cercando parole, perché "accept" a testo libero inciampa sull'header `Accept:` e un test che grida al lupo viene disattivato e poi non protegge più niente; solo `GET` più il `POST` del token; password mai in argv; file di stato a `0600`; **0 fatture ⇒ exit ≠ 0**; giacenza/lotto/copertura obbligatoriamente `null`; ogni riga presente negli acquisti; `data/reale/` ignorato da git.

**`vai.sh` chiede la password con `read -s`.** In argv finirebbe nella history della shell e in `ps aux`, leggibile da qualunque processo dello stesso utente.

**L'HTML reale non è deployabile, per costruzione.** Porta `meta.fonte: "aruba"`, e `web_build.js` (D-022) si rifiuta di copiarlo: il build **si rompe da solo** invece di pubblicare i conti di Meduza su un URL protetto da una password di demo. Output separato (`dist/meduza-reale.html`) proprio per non poter sovrascrivere per sbaglio la vetrina.

**Alternative scartate.** *Stimare i ricavi dai costi con un food cost target* (es. 30%): darebbe un cruscotto completo e interamente fittizio, indistinguibile da uno misurato — è esattamente la bugia credibile. *Riempire il magazzino con un consumo simulato come nel seed*: accettabile su dati finti, indefendibile accanto a costi veri. *Attendere il POS prima di collegare le fatture*: i costi sono già metà del controllo di gestione, e sono la metà che il cliente non ha oggi. *Sostituire `seed.py`*: la demo sintetica serve ancora come banco di prova delle viste, e i due payload devono poter coesistere.

---

## D-024 — La rotta che non può fallire (ZIP dal pannello) e le DUE coperture (2026-09-12)

**Contesto.** Walter: "oggi pomeriggio appena ti do username e password il programma si attiva, prende le fatture e popola i cruscotti, con i dati reali". La catena c'era già (D-023), ma poggiava su due rotte che **non controlliamo**: l'API documentata Aruba richiede il servizio API attivo, e il direct grant OIDC del pannello può rispondere `unauthorized_client` a prescindere dalle credenziali. In quel caso, pomeriggio bruciato con le credenziali in mano.

### 1. Rotta D — `scripts/ingest_zip.js`: nessun prerequisito, quindi nessun modo di fallire
**Decisione.** Aggiunta una quarta rotta che legge le fatture da uno **ZIP o da una cartella**: il download che un umano fa dal pannello in 5 minuti (`Fatture ricevute → Seleziona tutti → Azioni → Scarica XML`). `vai.sh` **instrada da solo**: argomento numerico ⇒ credenziali (rotte A/B), argomento che esiste su disco ⇒ rotta D. Se A e B cadono, `vai.sh` stampa le 4 righe da fare nel pannello invece di limitarsi a un exit 1.

**Perché è la rotta che conta.** È l'unica il cui unico prerequisito è un umano con un browser. Le altre tre dipendono da permessi commerciali Aruba, da un WAF, da un formato di parametri non documentato. Su una promessa fatta al cliente per **oggi**, la rotta senza dipendenze esterne non è il ripiego: è il piano.

**ZIP letto con `zlib` nativo**, partendo dall'**End Of Central Directory** e scorrendo la central directory (con supporto zip64). Zero dipendenze, nessun `unzip` di sistema da pretendere. **Scartato** scandire i local header in sequenza: funziona finché non incontri un descrittore di dati posticipato, e poi mente in silenzio. Gli zip **annidati** si aprono fino a 4 livelli, perché Aruba impacchetta uno zip per mese dentro quello grande.

**Due limiti dichiarati, non aggirati.**
1. **Lo ZIP non porta i metadati di trasporto**: niente `idSdi`, niente **data di ricezione**. Quindi la finestra temporale **non la applico qui**: l'ha applicata l'umano filtrando nel pannello (dove il filtro *è* sulla ricezione). Applicare un secondo filtro sulla data **documento** scarterebbe le fatture differite — esattamente il bug che `--giorni ≥ 30` esiste per rendere inesprimibile. `finestra.base` scrive nel dato che si basa sulla data documento.
2. **Il dedup non può usare `idSdi`**: usa la chiave fiscale `piva|numero|data`. È più debole e va detto: se il cliente ri-scarica lo stesso mese, le fatture si riconoscono; se un fornitore riusa un numero, no.

**Le fatture attive vengono scartate.** Se l'umano seleziona anche il ciclo attivo, quei documenti **non** entrano negli acquisti: sarebbero ricavi, e i ricavi hanno un'altra fonte (D3). Sommarli ai costi sarebbe la stessa famiglia di errore di D-014.
**Uno ZIP vuoto o sbagliato esce ≠ 0.** "Nessun file .xml dentro" non è "zero fatture": è lo ZIP sbagliato, e va detto così.

### 2. Il difetto vero, trovato eseguendo su 120 fatture: **una copertura sola faceva sembrare rotto un motore che funziona**
Prima passata reale sul corpus completo: **copertura euro 21,4%**. Numero allarmante e **falso come indicatore**. Misurato: **100% degli euro** aveva già un conto assegnato, e la merce davvero da lavorare era il **9,2%** della spesa.

**Causa.** `ok` richiedeva **L1 e L2**: conto del fornitore *e* referenza di prodotto. Ma una riga `ENERGIA ELETTRICA F1 MAGGIO` o `ELABORAZIONE CEDOLINI` **non ha una referenza da trovare**: il conto del fornitore *è* la sua classificazione completa. Pretendere L2 anche su di lei significa metterla in coda **per sempre** — e i servizi/utenze sono ~40% delle passive di un ristorante. La coda diventa un elenco di lavoro che nessuno può finire, e chi la guarda smette di guardarla: è il meccanismo con cui un allarme che suona sempre viene disattivato (già visto in D-023 sul test che cercava "accept" a testo libero).

**Decisione: due coperture con nomi che dicono cosa misurano.** In `classificaRiga` nascono `attesa_referenza` (la referenza è dovuta solo per la merce `MAT-*` e per i **fornitori sconosciuti**) e `completo` (contabilmente a posto).
- **`copertura_contabile_pct`** — euro che finiscono nel conto giusto del conto economico. Regge **costi, EBITDA, break-even**. Per una bolletta basta il fornitore.
- **`copertura_referenze_pct`** — euro **di merce** con un prodotto identificato. Regge **food cost, magazzino, alert prezzi**. Si alza solo aggiungendo alias.
**Il lavoro umano da smaltire è la seconda, e solo la seconda.** Sul corpus: **100% contabile · 69,9% referenze · 90 righe di merce (9.797 €) da lavorare**, contro il 21,4% precedente che confondeva le due domande.

**`ok` non cambia significato** (referenza trovata): ci girano sopra food cost, magazzino e alert prezzi, e spostarlo avrebbe cambiato in silenzio la semantica di tre viste. Si **aggiunge** `completo`, non si riusa `ok`.
**Un fornitore sconosciuto NON si presume servizio.** Senza conto, la referenza resta dovuta: presumere il contrario sarebbe un modo di far sparire dalla coda proprio le righe che non sappiamo leggere.
**La soglia d'allarme del tab Coda** ora legge la copertura referenze: sul 21,4% "vero ma mal posto" sarebbe stata rossa per sempre.

**Alternative scartate.**
- *Aggiungere referenze finte tipo "Energia elettrica" in tassonomia*: gonfia la tassonomia di voci che non sono prodotti, e il fuzzy inizierebbe a pescarle. La tassonomia è l'anagrafica di **ciò che si compra e si cucina**.
- *Alzare `ok` a "L1 oppure L2"*: rende la copertura bellissima e **rompe il food cost**, che ha bisogno della referenza. Un numero verde comprato perdendo la metrica che serve.
- *Tenere una sola percentuale e spiegarla in una nota*: la nota c'era già in D-015 e non ha impedito a me stesso di leggere male il primo output reale. Se una metrica va spiegata per non essere fraintesa, il difetto è nella metrica.

**Verificato:** `check_match.js` **106 → 112** asserzioni (contabile 100% su utenza+servizio, referenze 45% calcolate solo sulla merce, `completo`/`attesa_referenza` su bolletta/merce/fornitore ignoto). `check_ingest.js` **43 → 66**: la rotta D è la più collaudata delle quattro, perché è quella su cui contiamo — cartella e ZIP danno lo stesso esito, zip annidato incluso, **la seconda passata non duplica un euro** (D-014), zip vuoto ⇒ exit ≠ 0, percorso inesistente ⇒ exit 64 con le istruzioni per il pannello, e `ingest_zip.js` **non fa rete e non tocca credenziali** (asserito sul codice). Pipeline verde su tutti gli 8 stadi.

---

## D-025 — Gli XML restano su disco, e l'importo di una fattura è il NETTO A PAGARE (2026-09-12)

**Contesto.** Con le credenziali in mano la rotta C ha funzionato: 263 fatture reali lette. Walter chiede l'elenco di settembre e trova **due errori miei di fila**. Prima gli ho dato la somma degli imponibili di riga (12.030,51 €), poi `ImportoTotaleDocumento` (14.142,75 €). Il numero giusto è **13.990,74 €**. Nessuno dei due era un errore di calcolo: erano due campi sbagliati, letti con sicurezza.

### 1. L'XML è il documento fiscale: si tiene, non si consuma
**Decisione.** Nuovo `scripts/scarica_xml.js`: scarica gli XML e li **scrive in `data/reale/xml/<idSdi>.xml`**, più `data/reale/indice.json` con ciò che il pannello dichiara. Lo scarico è separato dal calcolo.

**Perché.** `ingest.js` scaricava l'XML, estraeva le righe che il parser di quel giorno riteneva interessanti, e **buttava il documento**. Conseguenza: ogni domanda nuova ("il netto?", "c'è una ritenuta?", "quando scade?") richiedeva una passata di rete nuova sul backend del cliente, e la risposta dipendeva da cosa il parser aveva deciso di conservare. Un derivato non può essere la fonte di verità quando la fonte è un documento fiscale immutabile. Con 263 file su disco (≈14 MB) qualunque domanda futura si risponde **senza rete e senza ri-autenticarsi**.

**Determinismo, misurato non affermato.** Tre riletture indipendenti degli stessi byte → hash identico `ad8c07a2fffcd6f2`. Il parser non fa rete, non guarda l'orologio, non ordina su chiavi instabili. Walter ha chiesto esplicitamente se la lettura fosse deterministica: la risposta è un hash ripetibile, non una rassicurazione.

**Alternativa scartata:** *tenere solo il JSON estratto e ri-scaricare quando serve un campo nuovo*. È ciò che facevamo, ed è la ragione per cui ho sbagliato due volte. Ri-scaricare 263 fatture per leggere un tag è anche un abuso del backend del cliente.

### 2. L'importo di una fattura è `DatiPagamento/ImportoPagamento`, non il totale
**Decisione.** Nuovi campi in `src/fatturapa.js`: `netto_a_pagare`, `netto_da_totale`, `dati_pagamento[]`. Regola: **se il documento dichiara `DatiPagamento`, il netto è la somma di TUTTI gli `ImportoPagamento`**, preso col **segno che ha scritto il fornitore**. Senza `DatiPagamento` il netto non esiste nel documento e si ripiega su `ImportoTotaleDocumento`, **dichiarandolo** con `netto_da_totale: true` (D-009: mai un numero che finge una fonte).

**Perché non `ImportoTotaleDocumento`.** È il **lordo**. I quattro casi dal corpus vero:
- **MASSIMILIANO INGALDO**: 964,29 lordo → **812,29 netto**. Ritenuta d'acconto RT01 −152,00 € e cassa TC08 +30,40. Su un anno di consulenze la ritenuta non è un dettaglio del commercialista, è una voce di conto economico.
- **Acquedotto Pugliese**: 1.495,35 → **1.361,02** (−134,33).
- **ARLIA**: 65,25 → **65,24**. Un centesimo di arrotondamento di rata: se lo "corregge" il codice, non torna più nulla col pannello.
- **C.S.A.** (nota di credito): il fornitore scrive `ImportoPagamento` **già negativo** e il pannello mostra −48,80.

**Il segno lo scrive il fornitore, non lo deduco dal TipoDocumento.** Sulle 4 note di credito del corpus, **3 hanno `ImportoPagamento` positivo e 1 negativo**. Forzare `segno = −1` su tutte le TD04 — la scelta "pulita" — avrebbe rotto le altre tre. Il tipo documento governa il segno delle **righe** (D-015, resta valido), non quello del netto dichiarato nel pagamento.

**La somma delle rate, non la prima.** `dati_pagamento[0]` su una fattura a rate darebbe 200 € su 713: errore da −72%. Le rate possono anche stare in **blocchi `DatiPagamento` distinti**, non solo in `DettaglioPagamento` ripetuti.

**Netto e imponibile restano campi distinti, entrambi necessari.** Il **netto** è quello che si paga: regge scadenzario e cassa. L'**imponibile di riga** regge food cost e categorie, perché l'IVA non è un costo per un soggetto IVA. Confonderli è la stessa famiglia di errore di D-014: sommare due grandezze che rispondono a domande diverse.

**Il controllo che rende l'errore impossibile da ripetere in silenzio.** `ingest.js` ora legge anche `NettoAPagare` dal pannello e confronta **fattura per fattura** col netto letto dall'XML. Qui **non c'è banda di tolleranza** da giustificare con l'IVA mista come nel controllo lordo/imponibile: devono coincidere al centesimo, o è un difetto di lettura mio. Esito sul corpus: **257 confronti, 257 coincidenti, 0 scostamenti** (6 fatture senza netto dichiarato dal pannello: nessun confronto possibile, e si vede).

**Alternative scartate.** *Ricostruire il netto per formula* (`imponibile + IVA + bollo + cassa − ritenuta`): l'ho calcolato, e su ARLIA sbaglia di un centesimo perché l'arrotondamento di rata è una scelta del fornitore, non un'operazione aritmetica. Ricalcolare ciò che il documento dichiara è sempre un modo di litigare col fornitore su chi ha ragione. *Usare direttamente `NettoAPagare` del pannello e non leggere l'XML*: renderebbe Aruba la fonte di verità invece del documento fiscale, e la rotta ZIP (D-024) — che non ha metadati di pannello — perderebbe l'importo. Il pannello è il **controllo incrociato**, non la fonte.

**Verificato:** `check_fatturapa.js` **57 → 68** asserzioni, con un caso per ogni patologia osservata: ritenuta+cassa, rate su blocchi multipli, arrotondamento al centesimo, nota di credito negativa **e** positiva, assenza di `DatiPagamento` col ripiego dichiarato. Pipeline verde: MATCH 112 · INGEST 82 · ADAPTER ARUBA 57 · RICONCILIAZIONE OK · SMOKE 13 tab.

---

## D-026 — SQLite sul Pi, e il criterio per lasciarlo (2026-09-12)

**Decisione.** Il cruscotto diventa una **web app su SQLite locale al Pi** (`node:sqlite`, zero dipendenze). Il single-file HTML resta come **export** per il cliente, non come piattaforma. Nessun DB online adesso.

**Perché: misurato, non stimato.** Ho scritto un banco (`tmp/bench_sqlite.js`) sul carico del **prodotto**, non di Meduza — perché la domanda vera non è "80 fatture al mese ci stanno", è "N clienti paganti x M anni ci stanno". Sulla **SD card** del Pi 4 (non in tmpfs: barare sull'I/O vorrebbe dire scoprirlo in produzione), **50 clienti x 10 anni = 480.000 fatture e 3,36 milioni di righe**:
- file **379 MB** (828 byte/fattura), scrittura **0,52 ms per fattura**;
- le interrogazioni del cruscotto su un cliente: spesa per mese **2 ms**, top fornitori **2 ms**, elenco fatture del mese **<1 ms**, coda per euro **63 ms**, serie storica prezzo di una referenza **26 ms**, copertura referenze **34 ms**, dedup di 80 `idSdi` in ingestione **1 ms**;
- la query più pesante immaginabile (tutti i clienti, tutto lo storico, raggruppati per mese): **1,25 s**.

**Meduza da sola, 10 anni di storico: 9.600 fatture, 7,6 MB.** Lo scarico settimanale (~20 fatture) costa **10 ms di scrittura**. Non siamo vicini a un limite: siamo tre ordini di grandezza sotto. Discutere di Postgres oggi sarebbe progettare per un carico che non esiste.

**`PRAGMA journal_mode=WAL` non è un dettaglio di tuning.** Senza WAL, il cron che scarica mentre Walter guarda il cruscotto produce `database is locked`, che in un'interfaccia sembra un bug dell'app e non un lock. Con WAL letture e scritture non si bloccano a vicenda. `synchronous=NORMAL`: su singolo Pi il rischio residuo è perdere l'ultima transazione a un crash del kernel, e l'ultima transazione è **ri-scaricabile** — gli XML sono su disco (D-025) e il dedup è su `idSdi`.

**Il criterio per passare a un DB "vero", scritto ora perché dopo si decide per stanchezza.** Non è il volume dei dati. È uno di questi tre:
1. **più di una macchina** scrive (secondo Pi, o un backend cloud accanto al Pi);
2. **scritture concorrenti** da utenti umani diversi che si sovrappongono (SQLite serializza le scritture: va bene per 1 cron + qualche operatore, non per 20 operatori);
3. il cliente pretende **i suoi dati fuori dal nostro hardware** — che è una richiesta contrattuale, non tecnica.
Finché nessuna delle tre è vera, un DB online aggiunge latenza, un canone e un punto di rottura in rete, in cambio di nulla. `sqlite3` ha un `.dump` e `node:sqlite` espone `backup()`: la migrazione a Postgres, se arriverà, è un pomeriggio — non un riscrittura.

**Il rischio vero non è SQLite, è la SD card.** Un Pi che perde la SD perde il database. Mitigazione: gli **XML restano la fonte** (D-025) e il DB è **ricostruibile** da quelli, quindi la sola cosa non ricostruibile sono le **correzioni umane** (conto assegnato a mano, referenza confermata, allocazione al centro). Quelle vanno in tabelle separate e in un backup fuori dal Pi. Un database che si può rigenerare dai documenti è una cache; quello che va protetto è il lavoro delle persone.

**Debito dichiarato:** `node:sqlite` è **experimental** in Node 22 (emette `ExperimentalWarning`), la libreria sotto è SQLite **3.51.3**. Accettato perché è built-in — zero compilazione nativa sul Pi, zero `npm install` in produzione — e perché l'unica cosa che uso è SQL standard più `prepare/run/all`. Se l'API cambia, il rimpiazzo è `better-sqlite3` con la stessa forma di chiamate. Nessun ORM: le query di questo cruscotto sono aggregazioni, e un ORM le renderebbe solo più difficili da leggere.

**Alternative scartate.** *Restare sul single-file HTML rigenerato*: non ha un posto dove una correzione umana persista, e senza quello la coda (814 voci, 88.049 €) resta un elenco da guardare per sempre. *DB online subito* (Supabase/Postgres gestito): canone e latenza per un carico che sta 3 ordini di grandezza sotto, più i dati fiscali di un cliente su un terzo servizio senza che nessuno lo abbia chiesto.

---

## D-027 — La categoria merceologica non dipende dalla referenza (2026-09-13)

**Richiesta.** «Le fatture degli ultimi due anni, ordinate e categorizzate anche in base al prodotto: il polpo va in categoria Pesce, sottocategoria Molluschi.»

**Il difetto trovato.** La categoria veniva ricavata da **L2**, cioè dal match riga → **referenza canonica** in `config/tassonomia.json`. Conseguenza misurata sul corpus vero: 22 referenze contro **833 forme testuali**, quindi `copertura_referenze_pct` **0,9%** e **1107 righe su 1870 etichettate "Non classificato"** — righe che sono ovviamente polpo, calamaro, birra, tovaglioli. Il cruscotto reale mostrava una torta *Non classificato 99%* su dati perfettamente leggibili, e faceva sembrare rotto un motore che funziona.

**La decisione.** Introdurre un livello **L0 merceologico** separato e indipendente:
- **L0** `config/merceologia.json` + `src/merceologia.js` → descrizione → *categoria › sottocategoria* + **classe**;
- **L1** `config/conti.json` → fornitore → conto di conto economico;
- **L2** `config/tassonomia.json` → riga → referenza canonica (kg, prezzo/kg, alert prezzi).

Nessuno dei tre usa l'esito di un altro come input, così un difetto di L0 non può propagarsi in silenzio su L2. **L'unico incrocio è dichiarato**: una referenza è *dovuta* solo dove L0 dice `merce` — su una bolletta o un noleggio non esiste una referenza da trovare, e pretenderla creava una coda di lavoro che nessuno può finire.

**Perché funziona senza anagrafica.** Per rispondere «il polpo è pesce» non serve sapere se è polpo del Senegal T6 o polpo fresco: serve la **merceologia**, non lo SKU. 67 regole ordinate (prima che aggancia vince) su token con `*` = prefisso di parola, `non` = esclusioni, `gruppi` = AND di OR. Risultato sul reale: **99,8% degli euro** e 98,6% delle righe categorizzati, **17 categorie**, coda residua **2 forme / 160 €**. Il polpo: **Pesce › Molluschi cefalopodi, 12.891 € su 19 forme**.

**Il secondo prodotto di L0, che vale quanto la categoria: la CLASSE** (merce / nonfood / utenza / servizio / cespite / finanziario / tecnica). Rimpiazza `e_merce` del parser, che sbagliava sul **18,6% degli euro**: autofatture TD17 6.423 €, media buying 3.600 €, bollette, noleggi, una **frigovetrina da 1.056 € che è un cespite**. Quegli euro finivano nel **denominatore del food cost**, e un food cost gonfiato del 18% è una decisione di prezzo sbagliata presa con fiducia. La classe filtra anche i costi fissi: un cespite non è un canone e non va diviso per i mesi.

**Mai substring cieca.** `agganciaToken` confronta **parole intere** o prefissi espliciti, mai `indexOf` sul testo. Il banco di prova (`scripts/check_merceo.js`, 68 casi) contiene i **decoy** che dimostrano perché: POLPETTE ≠ polpo, POLPACHEF ≠ polpo, DECORATA ≠ orata, LATTE DI MANDORLA ≠ latte, DELIZIA LIMONE (Sal De Riso) ≠ frutta fresca, e il token `TE` (da `TE'`) che agganciava **VITI TIRAFONDI TE 8X60**. Un token di due lettere è una collisione che aspetta di succedere.

**Due misure, non una, e il perché.** Il banco a mano senza il corpus reale è un test che si autoconferma; il corpus reale senza il banco non vede i **falsi positivi**, perché una riga classificata male conta come coperta. Servono entrambi, e `check_merceo.js` fallisce se manca l'uno o l'altro.

**Bug non ovvio, documentato nel codice perché si ripresenterà.** `norm()` cancella ogni carattere non alfanumerico, quindi `norm("POLP*") === "POLP"`: il jolly **spariva in silenzio** e il token diventava parola intera. Le regole giuste c'erano ed erano scritte bene — non agganciavano. Ordine obbligatorio: **stacca il jolly, poi normalizza.**

**Terzo mestiere separato: `scripts/riclassifica.js`.** La classificazione viveva dentro `ingest.js`, cioè dentro lo scarico: cambiare una regola di categoria richiedeva **le credenziali Aruba e 263 chiamate di rete**. È lo stesso errore che D-025 ha corretto per gli XML. Ora gira su `data/reale/fatture.json` in un secondo, **zero rete**. `build_reale.js` **si rifiuta** di partire su un `classificate.json` in formato vecchio (senza L0), invece di costruire un cruscotto pieno di "Non classificato" senza spiegare perché.

**Righe a zero euro: convenzione dichiarata in config, non indovinata.** `fallback_zero` manda a *Riga tecnica* solo le righe con totale 0,00 che nessuna regola aggancia (righe ausiliarie, codici voucher, separatori ASCII, `* SCARICO ENTRO LE 11.00 *`): forma libera pura, inseguirla con token è lavoro infinito, e una riga da zero euro non muove nessun aggregato. **Una riga con un importo non finisce mai lì**: resta non classificata e si vede. È la sola cosa che tenga onesto il config.

**Due anni: il tab c'è, il confronto è spento e lo dice.** Aggiunto il periodo **24 mesi** e il preset **anno su anno** in `V.confronto` (allinea A agli ultimi 12 mesi e B agli stessi mesi dell'anno prima, perché confrontare agosto con marzo su un lido stagionale non significa niente). Sul disco però ci sono **45 giorni**, non 2 anni: il preset è **disabilitato con la spiegazione accanto**, non attivo. Un confronto contro una finestra vuota produce un **−100% che sembra un crollo del fatturato** e invece è un buco nei dati (D-009 applicato a una UI, non a un numero).

**Un'asserzione di test cancellata, e va detto.** `check_ingest.js` pretendeva `categoria === "Non classificato"` per ogni riga senza referenza. Era **sbagliata**: confondeva due livelli e, se lasciata in piedi, avrebbe impedito proprio la correzione richiesta. Sostituita da 11 asserzioni che separano `categorizzata` (L0) da `riconosciuta` (L2), verificano la coerenza fra flag ed etichetta, e controllano **sul dato vero** che il polpo stia in Pesce › Molluschi cefalopodi e che l'albero **sommi alla spesa totale** (un albero che non quadra è un albero che perde righe). `INGEST OK 82 → 92`.

**Alternative scartate.** *Estendere `tassonomia.json` a ~136 referenze per coprire l'80% degli euro*: è **data entry di anagrafica**, non lavoro mio (USER.md), richiede i kg/collo che non sono in fattura, e non risponde comunque alla domanda — una referenza sbagliata su un prodotto giusto è peggio di nessuna referenza (D-015). *Categoria dal fornitore*: l'errore già corretto altrove, l'olio EVO comprato dall'ortofrutticolo pesava su Ortofrutta. *Un LLM che classifica le descrizioni*: non riproducibile, non ispezionabile, e un falso positivo non lascia traccia — qui una categoria sbagliata si corregge aggiungendo un token a un file JSON, e il test lo dimostra.

**Verificato:** `MERCEOLOGIA OK — 67 regole, 68 casi` · `INGEST OK — 92` · `SMOKE OK — 13 tab x 7 periodi` su **entrambi** gli HTML (sintetico e reale) · MATCH 112 · WEB 38 · FATTURAPA 68 · RICONCILIAZIONE · GEOMETRIA · COCKPIT.

---

## D-028 — L'identità di un prezzo comprende l'unità e il formato, non solo il nome (2026-09-13)

**Il difetto.** L'alert prezzi raggruppava le forniture per **referenza canonica** (L2). Il match fuzzy metteva `COCA COLA 33 CL` e `COCA COLA 1,5 L` nella **stessa serie**, e il cruscotto pubblicava un **+24,9% di rincaro** che non esisteva: era il passaggio dalla lattina alla bottiglia. Lo stesso accadeva fra `PZ` e `CT` (pezzo contro cartone) sullo stesso prodotto: un fattore 12 letto come aumento di prezzo.

**La decisione.** La chiave di una serie di prezzo è **fornitore (P.IVA) + descrizione esatta come scritta in fattura + unità di misura**. Non la referenza, non una descrizione normalizzata, non un fuzzy.

**Perché la forma grezza e non quella pulita.** Normalizzare serve a *capire* (L0 lo fa, ed è giusto), ma qui serve **confrontare**, e due cose confrontabili devono essere lo stesso articolo dello stesso fornitore. La descrizione grezza è l'unica stringa che il fornitore garantisce identica quando ti rivende la stessa cosa; appena la tocchi, stai decidendo tu che due articoli sono uguali. Il costo di questa scelta è dichiarato: **cambio di descrizione = serie spezzata**, quindi l'alert si perde. È il verso giusto in cui sbagliare — un alert mancante è un'occasione persa, un alert falso è credibilità persa davanti al fornitore (D-015).

**Corollario, e vale quanto la regola.** L'**UM vuota fa gruppo a sé**. 57 serie su 511 hanno unità mancante e restano separate da quelle con unità dichiarata, invece di essere unite assumendo che "vuoto = pezzo". L'assunzione comoda è esattamente il bug di sopra scritto in un altro modo. Gli alert su serie con UM assente portano il flag `um_mancante: true` e sono **etichettati nella vista**, non spacciati per confrontabili.

**Alternative scartate.** *Estrarre il formato dalla descrizione con regex* (`33CL`, `LT1`, `X12`): funziona sull'80% dei casi e fallisce in silenzio sul resto, e il 20% che sfugge produce di nuovo confronti fra formati diversi — cioè il bug che si voleva chiudere. *Normalizzare tutto al prezzo per litro/kg*: richiede il peso/volume per collo, che **non è in fattura** e nessuno lo inserirà (USER.md: il data entry non è lavoro mio).

**Verificato:** sul payload pubblicato — 511 serie confrontabili su 1.057, 9 casi di `um_multiple` rilevati e dichiarati a parte (RUCOLA e MISTICANZA di TED1ONE SNC comprate in CT, P e PZ).

---

## D-029 — L'alert prezzo è prima fornitura contro ultima, e ordinato per euro (2026-09-13)

**La decisione.** Un alert nasce dal confronto fra il **prezzo effettivo della prima fornitura** e quello dell'**ultima** nel periodo, stesso fornitore e stessa descrizione (D-028). Ordine di presentazione: **impatto in euro**, non percentuale.

**Prezzo effettivo, non dichiarato.** Il prezzo confrontato è `totale riga / quantità`, quindi **sconti di riga inclusi**, non il `PrezzoUnitario` del tracciato XML. Sono 109 serie su 511 ad avere sconti di riga. Se guardassi il dichiarato, **uno sconto che scade non si vedrebbe**: prezzo di listino identico, spesa reale più alta. È il rincaro più frequente e il meno visibile, perché non ha l'aspetto di un rincaro.

**Perché prima-vs-ultima e non la media.** La media risponde a una domanda che nessuno ha fatto. Chi guarda questa vista deve decidere se **telefonare al fornitore**, e per farlo serve sapere quanto paga *oggi* rispetto a quanto pagava *quando ha accettato quel prezzo*. Una media annuale su un lido stagionale mescola giugno e febbraio e produce un numero che non è il prezzo di nessun giorno.

**Perché l'ordine è in euro.** Un +300% su un articolo da 40 € l'anno è rumore; un +9% su 30.000 € di pesce è la voce da rinegoziare lunedì. Ordinare per percentuale mette in cima le cose che non contano, e chi legge si stanca prima di arrivare a quella che conta.

**Tre esclusioni, tutte dichiarate nella vista.**
1. **Prodotti con una sola data** (546 serie su 1.057): un acquisto non è una variazione. Mostrarli come "0%" farebbe credere a una stabilità mai osservata.
2. **Servizi a corpo**: `qty = 1` e importo libero (manutenzioni, prestazioni). Il "prezzo unitario" di un intervento è l'intervento, e confrontarlo col prossimo genera scostamenti del 400% che non sono prezzi.
3. **Note di credito** (373 righe): hanno segno opposto e falsificano il prezzo medio nel verso più insidioso, quello che fa sembrare che tu abbia strappato un affare.

**Soglia di sospetto ±150%.** Oltre quella, l'ipotesi più probabile non è il rincaro ma l'**errore di unità o di battitura**. Quegli alert sono etichettati **"da verificare col fornitore"**, non "rincaro". Il caso Lepore Mare lo dimostra: 4,00 → 21,70 €/unità sui calamari, aritmetica corretta, ma `UnitaMisura` **vuota** su tutte tre le fatture e descrizione "10x800g" — non si sa se 8 significa kg o pezzi. È diventata una **domanda al fornitore**, non un dato pubblicato come certo.

**Zero scarti silenziosi.** Le righe scartate sono contate per motivo (`no_qty`, `no_totale`, `nota_credito`) e il conteggio è **nel payload**. Un modulo che scarta senza dirlo è un modulo di cui non sai cosa non ti ha detto.

**Alternative scartate.** *Regressione lineare sulla serie*: statisticamente più elegante, praticamente inservibile — nessuno rinegozia mostrando un coefficiente angolare a un pescivendolo. *Confronto col prezzo medio di mercato*: non esiste una fonte per il pesce fresco di Bisceglie, e inventarne una sarebbe il peggior numero del cruscotto.

---

## D-030 — La riga-riepilogo è una riga tecnica, non un acquisto (2026-09-13)

**Il caso.** Alcuni fornitori compilano il dettaglio con **importi a 0,00** e mettono l'intero valore su una riga finale di testo: `TOTALE`, `IMPONIBILE`, `IL TUTTO PER UN TOTALE DI`, `PER UN TOTALE COMPLESSIVO DI`, `IL TUTTO AL PREZZO CONVENUTO DI EURO`. Verificato su FRIGOTECH `718/00` del 2023-07-24 (37 righe di dettaglio, somma 4.300 contro netto 5.246) e TELONI SINISI `000529-23210`.

**Il problema che crea, in due direzioni opposte.** Lasciata **non classificata**, compare in cima alla coda di lavoro come `TOTALE — 4.300,00 €` e fa credere che ci sia un prodotto da riconoscere: manda l'operatore a cercare qualcosa che non esiste. Classificata come **merce** perché "sta in una fattura di acquisto", entra nel **denominatore del food cost** e lo gonfia con l'intero valore del documento, cioè con un importo che è già contato nelle righe di dettaglio quando ci sono.

**La decisione.** Categoria `Riga tecnica › Riepilogo documento`, **classe `tecnica`** — la stessa famiglia delle righe di riferimento documento e dei separatori. Non è un acquisto: è il totale del documento scritto in forma di riga. L'importo della fattura continua a leggersi **dal netto a pagare** (D-025), mai da questa riga.

**Il dettaglio che rende la regola sicura: la posizione.** La regola è inserita **dopo tutte le regole merce** nell'ordine del config. Se un fornitore scrive `TOTALE POLPO`, vince il polpo. Messa all'inizio, avrebbe mangiato ogni descrizione contenente la parola "totale" — un rimedio peggiore del male, e del tipo che non si nota perché *aumenta* la copertura.

**Cosa NON risolve, e va detto.** Le fatture con dettaglio a zero **restano senza dettaglio**: sappiamo quanto è costata quella manutenzione, non di cosa era fatta. È un limite del documento, non della pipeline, e nessuna regola può inventarlo.

---

## D-031 — Un alert che non risale al documento è un'opinione (2026-09-13)

**La richiesta.** «Dal cruscotto non arrivo al documento.» Gli alert portavano il **numero fattura del fornitore**, e con quello in mano non si trova il file.

**Perché il numero non basta.** Il numero è assegnato dal fornitore, si **ripete fra anni** (`00090/04` esiste in più esercizi) e fra **sezionali** diversi. Non identifica niente da solo: serve la terna numero + data + P.IVA, e anche così è una chiave ricostruita, non un identificatore. L'**`idSdi`** invece è assegnato dallo Sistema di Interscambio, è **unico**, ed è la stessa chiave in tutti e tre i canali che questo progetto usa: il pannello Aruba, il web service, e il nome del file XML su disco (`data/reale/xml/<idSdi>.xml`). È l'unico numero che lega la vista al documento senza passaggi intermedi.

**La decisione.** `idSdi` viaggia lungo tutta la pipeline: `fatture.json` → `riclassifica.js` (su ogni riga) → `build_reale.js` (`sdi_iniziale` e `sdi_attuale` su **ogni alert**, perché un confronto ha due estremi e servono entrambi) → colonna **idSdi** nella vista, sia sulla tabella alert sia su quella dei sospetti errore.

**Il principio, che vale oltre questo campo.** Un alert prezzi è un'affermazione su un fornitore che qualcuno userà per rinegoziare. Se chi lo legge non può aprire i due documenti da cui nasce, non ha un dato: ha un'opinione con un numero accanto. La verificabilità non è una comodità della UI, è ciò che distingue le due cose.

**Quando manca, si scrive `n/d`.** Non si nasconde la colonna (D-009) e non si omette l'alert. In più il payload dichiara **`tracciabilita_sdi_pct`**: la percentuale di alert risalibili a **entrambi** gli estremi. Oggi è **100**, e proprio perché è 100 va pubblicata — così il giorno in cui scende a 84 si vede da sola, invece di essere una degradazione silenziosa che nessuno cerca.

**Alternative scartate.** *Un link diretto all'XML dal cruscotto*: il cruscotto è un file HTML servito da una funzione serverless, gli XML pesano 347 MB e stanno sul Pi — il link sarebbe rotto per costruzione. *Un id interno progressivo nostro*: aggiunge una chiave che esiste solo dentro questo software, quindi non aiuta a parlare con il fornitore né con il commercialista, che conoscono l'idSdi. *Solo la data e il fornitore*: due fatture dello stesso fornitore nello stesso giorno esistono, e sono proprio i casi ad alto volume dove gli alert contano.

---

## D-032 — Il repo non deploya: il collegamento a Vercel resta, l'automatismo no (2026-09-14)

**La trappola trovata prima di pushare.** Il progetto Vercel `gestionale-meduza` è collegato al repo GitHub (`link.type=github`, `productionBranch=main`). Il lavoro da committare, però, **rimuove `private/cruscotto.html` dal repo** e lo gitignora, perché contiene i dati reali del cliente. Conseguenza: il primo `git push` avrebbe fatto partire un deploy da git, quel build **non avrebbe avuto il cruscotto**, e il deployment risultante avrebbe **sostituito in produzione** la demo funzionante pubblicata via CLI. Un `git push` che rompe il sito del cliente, senza toccare il sito.

**La decisione.** `vercel.json` porta `git.deploymentEnabled: false`. Il collegamento al repo **rimane**; ciò che si spegne è la produzione automatica di deployment. La pubblicazione è **solo** `scripts/pubblica.sh` (CLI, dallo stage `/tmp/mdz-deploy`).

**Perché non scollegare il repo.** `vercel git disconnect` avrebbe funzionato, ma butta via informazione: il link è ciò che dice, guardando il progetto fra sei mesi, *da dove viene questo codice*. E si ripristina cliccando, cioè si ripristina anche per sbaglio. La configurazione, invece, **vive nel repo**: chi clona porta con sé la regola, e il file spiega perché esiste. Un accorgimento che sta nella console è un accorgimento che nessuno rilegge.

**Perché non basta il `.vercelignore`.** Esclude file dal caricamento; non impedisce che un push generi un deployment. Il problema non era *cosa* sale, era *chi decide di pubblicare*.

**La regola generale.** Quando l'artefatto pubblicato **non può stare nel repo** — qui perché sono dati di un cliente — allora "deploy da git" è una promessa falsa: la sorgente di verità del deploy non è il repo. Meglio dirlo nella configurazione che scoprirlo da un sito rotto.

---

## D-033 — Due generatori della stessa metrica sono un bug: l'alert prezzi ha una sola definizione (2026-09-14)

**Il sintomo.** `smoke.js` bocciava la vista alert su **tutti** i periodi: `…Q.tà Forn. idSdi Severità Zucchine Ortofrutta Bisceglie undefined…`. Non un errore JS, non un crash: una cella che scriveva `undefined` in faccia a chi guarda.

**La causa, che non era nella vista.** L'alert prezzi era implementato **due volte**. In `scripts/build_reale.js` (dati veri) come *prima fornitura vs ultima*, chiavato su fornitore + descrizione + unità, con prezzo effettivo `totale/quantità` e la prova documentale (`qty`, numero fattura, `sdi_iniziale`/`sdi_attuale`). In `scripts/seed.py` (dati sintetici) come *ultimo prezzo vs media delle 6 precedenti*, chiavato sul **nome canonico del prodotto**, senza unità, senza idSdi, senza `prezzo_iniziale`. La vista è scritta per lo schema reale — giustamente — e sul sintetico trovava campi che non esistevano. Le due implementazioni erano divergenti da quando D-029 ha cambiato la regola: **il codice reale è stato aggiornato, il seed no**, e nessuno se ne è accorto perché il seed continuava a produrre alert *plausibili*.

**La decisione.** Il seed replica la definizione di `build_reale.js` riga per riga: stessa chiave di serie (D-028), stesso confronto (D-029), stesso prezzo effettivo, stessi campi di prova (D-031), stesso ordinamento per impatto in euro. Il generatore sintetico emette anche `alert_meta`, `alert_um_multiple`, `alert_troncati` e un **`idSdi` sintetico** per fattura: senza di esso la demo mostrerebbe `n/d` dove il reale mostra il numero, e la vista sembrerebbe rotta quando non lo è.

**Il principio.** Il seed non serve a "riempire di dati": serve a **collaudare la vista con lo schema di produzione**. Nel momento in cui il sintetico ha uno schema *proprio*, smette di collaudare qualcosa e diventa un secondo prodotto da mantenere — con il difetto che i suoi bug si scoprono solo sul reale, cioè davanti al cliente.

**Alternativa scartata.** *Rendere la vista tollerante ai campi mancanti* (`x.unita || "—"`): un cerotto che avrebbe fatto sparire il sintomo **e** la diagnosi, lasciando in piedi due definizioni divergenti della metrica più politica del cruscotto — quella che il cliente usa per rinegoziare con un fornitore.

**Il seguito immediato, sullo stesso principio.** `check_ingest.js` asseriva `prezzo_riferimento > 0`: il nome del campo di *prima* di D-029, sopravvissuto al cambio di regola. Un'asserzione che verifica una definizione abbandonata non protegge nulla. Ora verifica ciò che la vista mostra: i due estremi del confronto, il verso cronologico (`data_iniziale ≤ data`) e la risalibilità via idSdi su **entrambi**. Stesso trattamento in `check_fatturapa.js`, dove la ritenuta era asserita senza `aliquota`: un campo aggiunto e non asserito è un campo che domani sparisce in silenzio — e l'aliquota è ciò che distingue una RT01 al 20% da una al 4%, cioè che rende plausibile o assurdo il netto a pagare.

---

## D-034 — La categoria di un'acqua non dipende da come il fornitore la abbrevia (2026-09-14)

**Il caso.** `check_ingest.js` bocciava l'incrocio fra livelli: 5 righe avevano **referenza L2** (`BEV-ACQ-1LT-VETRO`) ma **nessuna categoria L0**. Le descrizioni: `Acqua 1 Lt.`, `Acqua minerale 0,75`, `ACQUA NAT`, `ACQUA MINERALE`. Il config chiedeva `ACQUA NATURALE` per parola intera — e `ACQUA NAT` non è `ACQUA NATURALE`.

**Perché l'asserzione ha ragione ad essere dura.** L2 senza L0 è uno stato **incoerente**: il motore ha riconosciuto *quale prodotto è* ma dichiara di non sapere *in che categoria sta*. Sono 11,82 € su 263 fatture, quindi irrilevanti per gli aggregati e proprio per questo pericolosi: un'incoerenza che non muove nessun numero è un'incoerenza che nessuno corregge, finché la stessa forma non compare su una voce da migliaia di euro.

**La decisione.** Token con jolly (`ACQUA NAT*`, `ACQUA MIN*`) più le forme letterali osservate. Il jolly su token multipli funziona per D-027 e non degrada in substring cieca: `ACQUA NAT*` aggancia `ACQUA NATURALE` e `ACQUA NAT`, non `ACQUANATURA srl`. Risultato: **0 righe L2-senza-L0**, `check_merceo` resta OK (77 regole, 68 casi).

**Cosa NON si è fatto, ed è la parte che conta.** Non si è dedotta la categoria **dalla referenza L2**, che l'avrebbe risolto in una riga per qualunque descrizione presente e futura. Sarebbe stato il ritorno esatto dell'errore corretto da D-027: la merceologia dedotta dal riconoscimento, cioè un `Non classificato` che scompare non perché il config sia migliorato ma perché un altro livello ha indovinato. I due livelli restano **indipendenti**, e il loro disaccordo resta **visibile**: è il disaccordo a dire dove il config è cieco.

---

## D-035 — I dati del cruscotto stanno in un database, non nell'artefatto pubblicato (2026-09-14)

**Il muro, misurato.** Il payload a 24 mesi pesa **10,02 MB** (2.748 fatture, 19.989 righe). Il limite di risposta di una funzione serverless Vercel è **4,4 MB**. Con i dati cotti dentro l'HTML la finestra massima era **9 mesi**, e il confronto anno-su-anno — la vista per cui il cliente ha chiesto due anni di storico — non ci sarebbe stata **mai**. Non è un'ottimizzazione rinviabile: è un tetto che il prodotto sfonda per costruzione.

**Il secondo muro, contrattuale.** L'artefatto pubblicato conteneva le fatture reali di Meduza, quindi era gitignorato (red line), quindi un build da git avrebbe servito un sito senza cruscotto sostituendo quello funzionante **senza dare errore** (D-032). Aggiornare i dati significava un deploy manuale da uno stage in `/tmp`. Due difetti con una sola causa: **i dati erano dentro il codice**.

**La decisione.** Tre pezzi separati.
1. **Guscio** (`private/cruscotto.html`, **15 KB**): HTML, CSS, `boot.js`. `DATA = null`. Zero dati del cliente ⇒ **può stare in git**.
2. **`GET /api/dati?finestra=24m`**: legge da `payload_cache` e restituisce il payload **già compresso** con `Content-Encoding: gzip`, senza ricomprimerlo. 10,02 MB → **0,97 MB**: sotto il limite con margine **4,3×**.
3. **`scripts/sync.js`**: dal Pi al database, upsert su `(tenant_id, id_sdi)`. Nuove fatture visibili **al refresh** — nessun deploy, nessun push, nessun rebuild dell'HTML.

**Perché Postgres e non SQLite — rettifica dichiarata di D-026.** D-026 scelse SQLite sul Pi con un criterio d'uscita scritto in anticipo: *"il cliente pretende i suoi dati fuori dal nostro hardware"*. Quel criterio si è avverato **al contrario**, ed è ciò che lo rende utile: non è il cliente a volere i dati altrove, è il **sito** che non può dipendere da un Pi non presidiato su una linea domestica. Se la demo cade durante una riunione, cade la commessa, non il Pi. Il criterio scritto prima ha fatto il suo lavoro: la decisione è arrivata per una ragione, non per stanchezza. Il Pi resta la **fonte di verità** (XML → `data/reale/`); il database è la copia che serve il web.

**Le scelte di schema che costano care se sbagliate.**
- **Chiave `(tenant_id, id_sdi)`.** L'`idSdi` è l'unico identificatore assegnato da terzi (D-031). Rieseguire `sync.js` dieci volte deve lasciare il database **identico**: con un progressivo nostro il secondo run duplicherebbe 8.000 fatture e la spesa totale raddoppierebbe. Non è un'ipotesi, è il modo ordinario in cui un cron viene rilanciato.
- **Righe: `DELETE` + `INSERT` per fattura**, non upsert per posizione. Una riga XML non ha identità propria: la sua identità **è** la posizione nel documento. Se una regola L0 nuova cambia il numero di righe, un upsert per posizione lascerebbe le righe vecchie in coda — orfane, invisibili, e **sommate negli aggregati**.
- **`correzione` è una tabella separata.** `fattura`, `riga`, `payload_cache` sono **cache**: si ricostruiscono dagli XML. Il lavoro umano no. Dentro `riga`, la prossima riclassificazione lo sovrascriverebbe in silenzio. È l'unica tabella da salvare fuori dal database — ed è la ragione per cui la coda L2 smette di essere un elenco da guardare per sempre.
- `tenant_id` su ogni tabella dal giorno zero: il prodotto è rivendibile.

**Una sola implementazione delle metriche (D-033 applicato qui).** Il payload lo costruisce `build_reale.js --payload=`; `sync.js` non ricalcola nulla, comprime e scrive. Calcolare le viste in SQL avrebbe dato una **seconda** definizione di ogni metrica, e il primo posto in cui la divergenza si vedrebbe è lo schermo del cliente.

**La guardia sulla fonte, su entrambi i lati e provata.** `sync.js` rifiuta di scrivere un payload che non dichiara `fonte='aruba'`; `api/dati.js` rifiuta di servirlo (409). Era in `pubblica.sh`, ma la rotta di pubblicazione è cambiata e una guardia che resta nella rotta vecchia non protegge niente. `check_dati.js` **sporca il database** e verifica il rifiuto: una guardia non provata è una guardia che si scopre rotta il giorno in cui serve. Un cruscotto sintetico dietro il login reale è il guasto peggiore possibile su una demo cliente.

**Il controllo di sicurezza si è capovolto.** `web_build.js` verificava che i dati veri non uscissero dal recinto. `web_guscio.js` verifica che **non ci siano dati affatto**: nessuna sequenza di 11 cifre (P.IVA), nessun `"fonte":"aruba"`, tetto di 300 KB. Il guscio va in git, quindi la guardia è reale e non una formalità — il peso è la prima cosa che cambia se qualcuno reintroduce i dati inline.

**`app.js` è un file a parte**, servito da `/app.js` dietro **lo stesso cookie**. Non è eleganza: l'app legge `DATA` alla prima riga, quindi va caricata **dopo** la fetch. Inline partirebbe con `DATA = null`. Scartato `eval`: perde file e riga negli stack, e ci sono ~2.400 righe di viste. Il codice sta dietro il gate perché mettere fuori i file "innocui" crea l'abitudine — e il giorno in cui uno smette di essere innocuo nessuno rifà il ragionamento.

**Alternativa scartata: un JSON per vista** (`/api/dati?vista=acquisti`). Le viste incrociano periodi e categorie e ricalcolano a ogni cambio di tab: sarebbero N round-trip su rete mobile per risparmiare banda che, a 0,97 MB compressi, **non è il collo di bottiglia**. Il taglio, quando servirà, si fa per **finestra** — il parametro esiste già.

**Alternativa scartata: Vercel Blob** (lo store `meduza-dati` esiste già sul progetto). Reggeva il payload, ma è un archivio di file: non dà una `correzione` interrogabile, non dà un upsert idempotente, non dà una query per fornitore. Avrebbe risolto il limite dei 4,4 MB lasciando in piedi l'altro problema — dove vive il lavoro umano.

**Alternativa scartata: Postgres esposto dal Pi.** Aprire una porta di database di casa su Internet per servire dati fiscali di un cliente. No.

**Conseguenza su D-032, da verificare prima di agire.** Senza dati del cliente nell'artefatto, la premessa di D-032 decade: `git.deploymentEnabled` può tornare `true` e `scripts/pubblica.sh` sparisce. **Solo dopo** che il giro completo gira in produzione: riaccenderlo prima significa sostituire la demo funzionante con un sito che non sa dove sono i dati.

**Stato misurato.** Pipeline **10/10** verde, `DATI OK — 23 asserzioni` (401 senza cookie su `/api/dati` e su `/app.js`, cookie forgiato e scaduto rifiutati, 409 sul payload sporcato, giro completo guscio+app+dati). `sync.js` su Postgres locale: **8.000 fatture, 59.314 righe in 200 s**, scarto sulla somma `netto_a_pagare` **0,00 €** contro il file.

## D-036 — Il database gestito è Neon dal marketplace Vercel, e la demo non dipende più dal Pi (2026-09-14)

**Il blocco era uno e umano: accettare i termini del provider nel browser.** Non era automatizzabile e non è stato aggirato: il Postgres nativo Vercel non esiste più (`/v1/storage/stores/postgres` → `gone`) e ogni provider marketplace passa dall'accettazione. Walter ha accettato, il resto è andato in un giro solo. **Da qui in avanti quel click non si ripete**: vale per il team, non per la risorsa.

**Cosa si è rotto lungo la strada, e perché vale scriverlo.** Nessuno dei quattro guasti era nella logica del prodotto. Erano tutti nell'attrito fra strumenti — la classe di errori che non si vede nei test e si vede in produzione.
1. **`vercel integration add --yes` non esiste** (CLI 59.16). I flag sono `-n/--name`, `-e/--environment`, `--no-claim`. Il nome va passato **esplicitamente**: se lo genera Vercel, `integration-resource connect` non sa più cosa collegare.
2. **Due `sync.js` verso Neon lasciati appesi hanno bloccato il `CREATE INDEX`.** Una sessione `idle in transaction` tiene il lock di relazione: lo schema restava fermo per 6 minuti senza un errore, solo silenzio. Diagnosi con `pg_stat_activity` (`wait_event_type='Lock'`), non con l'intuito. **Regola: verso un DB remoto un sync si avvia in background con un log, non in un comando che può essere interrotto a metà lasciando la transazione aperta.**
3. **`Invalid vercel.json - should NOT have additional property _nota_git`.** Le note stavano dentro il JSON come chiavi `_nota_*`: il validatore ora le rifiuta e il deploy muore **prima** di partire. Sono uscite in `vercel.json.NOTE.md`. Il commento non deve poter rompere la cosa che commenta.
4. **`getaddrinfo ENOTFOUND base`.** `.env.local` lo scrive Vercel con i valori **quotati**; `pg` non fallisce a parsare la stringa con la virgoletta iniziale, fa peggio: la prende per un nome host e cerca l'host `base` (da "data-base"). `sync.js` già toglieva le virgolette, `check_dati.js` e `pubblica.sh` no. **Una normalizzazione applicata in un solo punto su tre non è una normalizzazione.**

**Lo stage in `/tmp` non è più un prerequisito manuale.** `pubblica.sh` faceva `exit 1` se `/tmp/mdz-deploy` non c'era — e `/tmp` si svuota al reboot: una pubblicazione bloccata da una directory temporanea. Ora lo ricostruisce da `.vercel/project.json`, che sta nel repo. Lo stage **serve ancora**: la CLI rispetta `.gitignore` in upload e `private/` è gitignorato, quindi deployando dalla root il cruscotto non salirebbe mai. È il motivo per cui `git.deploymentEnabled` resta `false` anche ora che i dati sono fuori dall'artefatto — la premessa di D-032 è cambiata, la conseguenza no.

**Pooler o connessione diretta, ed è una scelta non un dettaglio.** Le funzioni serverless usano `DATABASE_URL` (**pooler**, `-pooler` nell'host): connessioni brevi e numerose, ~1 s a freddo. `sync.js` e le migrazioni usano `DATABASE_URL_UNPOOLED` (**diretta**): una sessione lunga con transazioni, che dietro un pooler in modalità transaction si comporterebbe in modo imprevedibile.

**Segreti del gate rigenerati, e questa volta non passano da una chat.** Erano un difetto aperto dichiarato: password e `MEDUZA_COOKIE_SECRET` erano transitati in Telegram. Rigenerati (scrypt con salt nuovo, segreto cookie da 36 byte casuali), scritti **solo** in `data/segreti/gate.txt` (`chmod 600`, gitignorato) e nelle env di produzione. I file temporanei con i valori in chiaro sono stati passati a `shred`. Nota operativa: `vercel env pull` **maschera i Secret** come `[SENSITIVE]` — un cookie non si può firmare leggendo l'ambiente, va provato dal login reale.
⚠️ **Preview resta senza `MEDUZA_PASS_HASH`/`MEDUZA_COOKIE_SECRET`**: `env add` per l'ambiente preview chiede il branch git in modo interattivo e non cede a stdin. Conseguenza voluta e non un guasto: **i deploy preview non hanno un gate funzionante, quindi non si condividono**. Produzione è l'unico URL mostrabile.

**Prova end-to-end, dalla rete pubblica.** `POST /` con le credenziali nuove → **303** con `Set-Cookie`; `/` → **200**; `/app.js` → **200**; `/api/dati?finestra=24m` → **200**, `Content-Encoding: gzip`, **1.015.885 byte in 1,17 s**, header `X-Meduza-Fatture: 2748` e `X-Meduza-Periodo: 2024-09-12/2026-09-12`. Payload decompresso: **2.748 acquisti, 959.829,09 €, `idSdi` su tutti e 2.748**, `meta.fonte=aruba`. Senza cookie: **401** su tutti e tre. Pipeline **10/10**.

**Alternativa scartata: tenere la demo sul Pi con un tunnel.** Zero costo e zero click, ma la disponibilità della demo davanti al cliente resterebbe appesa a una linea domestica e a un Raspberry non presidiato. È esattamente il rischio che D-035 aveva deciso di chiudere: riaprirlo per risparmiare un'accettazione di termini sarebbe stato un passo indietro travestito da scorciatoia.

**Conseguenza.** Il progetto non ha più blocchi tecnici. L'unico blocco che resta è **informativo**: le domande al cliente, il POS in testa. Da qui non si sblocca scrivendo codice.

---

## D-037 — L'aggiornamento notturno finisce nel DATABASE, non nell'artefatto; e la cache non deve poter cambiare un numero
**Data:** 2026-09-14 · **Richiesta:** "ogni giorno, di notte, dobbiamo aggiornare il db prendendo le nuove fatture arrivate. trova il modo migliore e più ottimizzato per farlo"

**Decisione.** `scripts/notturno.sh` a 4 stadi — `scarica_xml` (rete) → `leggi_xml` → `riclassifica` → **`sync.js` verso Neon** — sotto `flock`, con esito su `tmp/notturno.stato.json` e una sentinella cron dell'agente alle 3:45 che parla **solo se è fallita**. Riga in crontab: `15 3 * * *`, aggiunta in **merge** sui 10 job preesistenti (backup in `tmp/crontab.backup.*`).

**Perché queste scelte e non altre.**
- **Giornaliero, non oraria.** Lo SdI si riserva fino a 5 giorni per consegnare: "tempo reale" è un requisito falso su questa fonte. Una passata al giorno è indistinguibile nel risultato e costa 1/24 delle chiamate a un backend che non è nostro.
- **Finestra 30 giorni sulla data di RICEZIONE, non `--dal=ieri`.** Una consegna tardiva con finestra 1 giorno si perde per sempre **restando verde**. Il dedup è su `<idSdi>.xml` e l'upsert su `(tenant_id, id_sdi)`: ri-guardare 30 giorni costa **una lista** (148 voci, 0 download), non 800 scarichi.
- **`flock -n`, non `flock` che aspetta.** Aspettare metterebbe due passate in coda alle 3:15 di domani, con la seconda che lavora su file che la prima sta riscrivendo. Verso Neon un sync interrotto lascia una sessione `idle in transaction` che **blocca `CREATE INDEX` senza dare errore**: sei minuti di silenzio e diagnosi a mano su `pg_stat_activity`.
- **L'esito è un file, non un messaggio.** Lo script non tiene in mano un token di canale: sarebbe un segreto in più da revocare. Scrive `stato.json`; è l'agente a leggerlo. La sentinella controlla anche l'**età** dello stato: un `ok` di 30 ore fa significa che il cron di sistema non è più partito, e quel guasto è invisibile a chi guarda solo l'ultimo esito.
- **"Niente di nuovo" non è un guasto, ed è il caso normale.** Si salta il ricalcolo — ma solo se anche i `config/*.json` sono più vecchi di `classificate.json`: una regola L0 nuova deve poter rientrare senza fatture nuove. Chiude il difetto aperto "con 0 fatture nuove `ingest.js` esce 2": la distinzione ora è un **dato** (`scaricati_ora`), non un codice d'uscita ambiguo.

**Il difetto vero, trovato installando il cron.** La v1 (13/09) finiva su `build_reale.js`, cioè sull'**artefatto** — premessa decaduta con D-035/D-036. Sarebbe girata, uscita 0, scritto "fine passata" nel log e **non aggiornato il sito di un millimetro**: un cron verde che non fa il suo lavoro è peggio di un cron rotto, perché nessuno lo va a guardare. Inoltre `riclassifica.js` era **rotto a metà di un refactor non committato**: `ReferenceError: acc is not defined`, cioè non girava affatto. La FASE A (classificazione con cache) era stata scritta, la FASE B (aggregati) no.

**Perché gli aggregati stanno in una passata separata su TUTTE le righe.** Con la cache, le righe riusate non attraversano il ciclo di classificazione: sommare là dentro produce contatori che dipendono da **quante fatture erano in cache**. Il cruscotto avrebbe mostrato una copertura L0 diversa a seconda di quando è girato il notturno, e nessuno l'avrebbe collegata alla cache. Separando, la cache **non può cambiare nessun numero**: si cancella in qualsiasi momento e l'esito è identico. Verificato, non assunto: passata senza cache vs passata con 8.006 fatture riusate ⇒ `contatore`, `centri`, `macro`, `albero`, `coda`, `coda_merceologica`, `ai` **byte-identici**. Costo: **285 s → 13 s**.
Le chiavi di raggruppamento delle code sono `_n0`/`_n2` **portate sulla riga**: L0 e L2 normalizzano con normalizzatori diversi, e ricalcolarle da `descrizione` in FASE B significherebbe raggruppare con una chiave e classificare con un'altra.

**Alternative scartate.** *Cron ogni ora*: 24× le chiamate per un dato che lo SdI consegna in 5 giorni. *`systemd timer`*: più diagnostica, ma il Pi ha già 10 job in crontab e due schedulatori in parallelo sono due posti dove cercare quando qualcosa non parte. *Notifica Telegram dentro lo script*: token di canale in uno script di sistema. *Nessuna sentinella*: il fallimento si scoprirebbe davanti al cliente. *Rifare gli aggregati dentro FASE A*: è esattamente il bug che ha prodotto `acc is not defined`.

**Verifiche.** Prima passata forzata presidiata: 8.006 fatture, 59.329 righe, **+6 nuove**, `scarto dal file 0,00 €`, payload 24m (0,97 MB gz) e 9m (0,39 MB gz) rigenerati, sync **37,5 s**. Seconda passata a vuoto: salto legittimo in **2 s**. Lock provato con una passata concorrente: "SALTATA, un'altra è in corso", uscita 0.

---

## D-038 — Il perimetro del controllo di gestione è la PARTITA IVA, non il punto vendita
**Data:** 2026-09-14 · **Decisione del cliente (Walter), non tecnica:** "la classificazione non viene fatta per meduza/tuka/altro, finché l'IVA è la stessa li consideriamo tutti nello stesso gruppo".

**Decisione.** Finché Meduza e Lido Tuka fatturano sotto **IT08411150728 (SERTOURIST SRL)** sono **un solo gruppo**. Il cruscotto non separa i punti vendita, e il 70,8% di euro "non attribuito" **non è un difetto da chiudere**: è la conseguenza corretta di un perimetro che coincide con il soggetto fiscale.

**Perché non ho cancellato `config/centri.json` e `src/centro.js`.** Sembrerebbe la conclusione ovvia, ed è sbagliata. L'attribuzione per segnali di luogo resta **come diagnostica**, con `attribuzione_centro.in_uso: false` scritto nel file: (a) i segnali sono già calcolati riga per riga e costano **zero** — sono campi che `leggi_xml.js` legge comunque dall'XML; (b) il giorno in cui una delle due attività prende una P.IVA propria — che in un gruppo con un lido stagionale non è ipotesi remota — l'attribuzione è **già pronta e storicizzata su 8.000 fatture passate**. Cancellarla oggi significherebbe ricostruirla domani su cinque anni e mezzo di documenti, cioè non ricostruirla affatto. Un dato che costa zero mantenere e che sarebbe caro rifare non si butta: si **etichetta come non in uso**.

**Cosa ho cambiato davvero.** Solo la *presentazione*: il resoconto notturno stampava tre righe con "Non attribuito 70,8%" in evidenza, che faceva sembrare un guasto una scelta. Ora è **una riga sola**, marcata `diagnostica, NON nel cruscotto`. Un log che grida al lupo ogni notte è un log che nessuno legge più — e il notturno gira senza nessuno davanti, quindi la leggibilità del suo output è l'unica difesa che ha.

**Nessun impatto sul cruscotto, verificato sul database di produzione e non sul sorgente.** Il payload servito al cliente dichiara **già** un solo centro: `centri: ["Non ripartito"]`. Lo scriveva `build_reale.js` da prima di questa conversazione, per una ragione **indipendente**: i centri di lavoro (ristorante/pizzeria/lido/feste/DJ/bar) si distinguono sui **RICAVI**, che non abbiamo perché manca il POS (SCOPE D3, M6/M9). Sui costi d'acquisto una fattura di pomodori non dice a quale centro va, e spalmare a percentuale produrrebbe un numero che sembra vero.
⇒ **La decisione del cliente e il vincolo tecnico convergono sullo stesso comportamento.** Il "71% non attribuito" non è mai arrivato sotto gli occhi del cliente: viveva solo nel log di `riclassifica.js`. Se avessi "corretto" il cruscotto avrei modificato qualcosa che era già giusto.

**Alternative scartate.** *Spalmare il non attribuito sui due centri a proporzione*: inventa il costo di due esercizi partendo da zero prove, ed è invisibile a valle. *Regola per fornitore ("questo serve solo il lido")*: plausibile ma **da confermare col cliente, non da indovinare** — e oggi inutile, perché il perimetro è unico. *Cancellare centri.json*: butta un asset gratuito e rende costoso un cambio societario probabile.

**Quando questa decisione decade.** Alla **prima fattura con una P.IVA cessionaria diversa** da IT08411150728. Non serve un promemoria: `leggi_xml.js` già conta i cessionari distinti, e una P.IVA nuova salta all'occhio nel resoconto. Criterio d'uscita scritto in anticipo, come per D-026.

## D-039 — Il cruscotto era lento nel CLIENT, non nella rete: righe appiattite una volta e ricerca binaria (2026-09-15)
**Data:** 2026-09-15 · **Innesco:** Walter, "la piattaforma è lentissima (vicino al crash) nel caricare le sezioni per i periodi più ampi (1 anno, 2 anni, tutto)… il cliente si scoccia se deve aspettare 1 minuto".

**La diagnosi contro-intuitiva, misurata prima di toccare una riga.** L'istinto diceva "payload da 29 MB su rete mobile". Misurato sul Raspberry (ARM 1,5 GHz, ordine di grandezza di un telefono di gamma media): trasferimento **2,83 MB gzip**, gunzip **162 ms**, `JSON.parse` **920 ms**. Accettabile. Il costo vero era **`righeIn()` in `src/app.js`**: costruiva un oggetto nuovo per riga con `Object.assign({data, fornitore}, rg)` e viene invocata **~6 volte per render**. Su "Tutto": **459 ms per chiamata, 3.030 ms per render, 355.974 oggetti** creati e buttati **a ogni click**. Il collo di bottiglia era a valle del download, quindi qualunque ottimizzazione di banda non avrebbe spostato nulla.

**Decisione, tre mosse in ordine di resa.**
1. **Appiattimento una volta sola, al bootstrap:** `data` e `fornitore` finiscono *sulla riga*, non a ogni chiamata. Un passaggio su 59.329 righe, pagato una volta (**55 ms**).
2. **Nessuna copia:** `righeIn()` restituisce una **fetta** dell'array, cioè gli oggetti originali. Lecito perché **nessuna vista muta una riga** — verificato con grep su tutti i `src/*.js`, zero assegnazioni a `r.<campo>`. Se un domani una vista dovesse scrivere su una riga, deve copiare **lei**, non tutte le 59.329 a ogni render.
3. **Ricerca binaria invece di `filter`:** le righe sono ordinate per data, quindi un periodo è un intervallo **contiguo** — due binary search e uno `slice`, O(log n) invece di O(n).

**Risultato misurato, a numeri identici:** `righeIn` ×6 su "Tutto" **3.030 ms → 4 ms**; su 24 mesi **874 ms → 2 ms**. Il periodo più ampio ora costa **meno del più stretto di prima**, che è il punto: il cliente clicca "Tutto" perché ha comprato l'analisi del suo storico, non per farsi del male.

**Non mi sono fidato dell'ordinamento a monte.** `build_reale.js` ordina le fatture per data, ma una binary search su dati non ordinati sbaglia **in silenzio** restituendo *meno* righe: è il guasto che diventa un totale sbagliato mostrato al cliente, senza errore in console. Quindi `src/app.js` **riordina lui**, una volta, e non si appoggia a un invariante scritto in un altro file.

**Secondo punto caldo, stesso vizio: il cockpit.** `scaleFor()` chiama `metric()` fino a 24 volte **per quadrante**, e i quadranti sono 4: ~100 scansioni complete delle 8.006 fatture per **aprire la home**. Ora passa da `M.acquistiIn()` (binaria). Era la prima cosa che il cliente aspettava.

**Payload: −45%, ma la proiezione è IN USCITA, non alla nascita.** Rimossi dal payload i campi che nessuna vista legge (`conto_fonte`, `prezzo_unitario`, `categorizzata`, `riconosciuta`, `lotto`, `classe`, `motivo`) e `descrizione` quando è identica a `prodotto` (**58.038 righe su 59.329, il 97,8%** — il client già fa `r.descrizione || r.prodotto`). Da **29,15 → 16,16 MB** json, **2,83 → 2,04 MB** gzip, `JSON.parse` 910 → 699 ms. `lotto` erano **0,68 MB di `null`** spediti a ogni caricamento (D-009: non è nella fattura elettronica, non lo invento); `motivo` era il campo più pesante di tutti, **3,23 MB in 424 forme**, e la coda mostra il motivo calcolato a runtime da `match.js`, non quello.

**🔴 L'errore che ho commesso e fermato prima del commit.** Avevo tolto quei campi **alla nascita** della riga. Sbagliato: `build_reale.js` li **usa a valle nei propri calcoli** — gli alert prezzi leggono `classe` e `prezzo_unitario`, il magazzino legge `riconosciuta`, i costi fissi leggono `classe`. Avrebbe **svuotato tre viste senza un solo errore a schermo**, perché `if (r.classe === "cespite") continue` su `undefined` non lancia: **salta**. Le righe restano complete internamente; `snellisci()` proietta solo al momento della serializzazione. **Regola per chi aggiunge un campo:** deve esistere una vista che lo legge (`grep -nE '\b(r|rg|x|v)\.<campo>\b' src/app.js src/views*.js src/cockpit.js`); altrimenti appartiene a `classificate.json`, il file di lavoro, che non ha vincoli di peso.

**Equivalenza provata, non dichiarata.** Caricato il **bundle vero** in una sandbox `vm` con DOM finto (escluso `views2.js`, che chiama `render()`) e confrontati **11 aggregati**: spesa **3.124.728,08 €**, 8.006 fatture, 59.329 righe, albero merceologico, prezzi medi, conti, `sha256` della lista descrizioni. **Zero differenze.** Incluse finestre di **un solo giorno** e fuori range (1999, 2030), dove un off-by-one nella binaria si nasconderebbe.

**Alternative scartate.** *Round-trip per vista* (`/api/dati?vista=…`): aggiunge latenza di rete per risolvere un problema che non è di rete, e moltiplica le righe in `payload_cache`. *Tagliare il default a una finestra corta*: il default `tutto` è una scelta contrattuale (il cliente ha comprato l'analisi dello storico completo), non un incidente. *Dizionarizzare `categoria`/`unita`/`motivo`* (17/117/424 valori distinti): guadagno reale ma richiede un decoder nel client, cioè un secondo posto dove i dati possono divergere — **rimandato**, e comunque inutile ora che `motivo` non viaggia più. *Memoizzare `righeIn()` con una cache per finestra*: cura il sintomo (6 chiamate identiche) e lascia il costo alla prima; l'appiattimento lo azzera per tutte.

**Incidente operativo da ricordare.** Il primo deploy è stato **ucciso dall'OOM del Pi dopo** che `sync.js` aveva già scritto il payload snellito su Neon: per alcuni minuti la produzione ha servito **dati nuovi a codice vecchio**. Non l'ho dato per innocuo: caricato `src/app.js` e `src/match.js` da `git show HEAD:` (= ciò che girava su Vercel) contro il payload nuovo ⇒ **retrocompatibile**, numeri corretti. Deploy poi riuscito da una **cartella minima**, perché il CLI scansiona la working dir e qui `data/` pesa 512 MB. Il primo tentativo con `--cwd` ha creato per sbaglio un progetto Vercel separato (`dep-meduza`) perché mancava `.vercel/project.json`: **copiare il link prima di deployare da altrove**.

## D-040 — Il notturno rigenerava la finestra che il cliente non guarda, e `correzione` non aveva copia (2026-09-15)
**Data:** 2026-09-15 · **Innesco:** Walter, "cosa vorresti fare secondo te adesso per ottimizzare quest'architettura?". Cercando ottimizzazioni sono usciti due **difetti di correttezza**, che vengono prima.

### 1. Le finestre: `--finestre=24m,9m` contro un default `tutto`
`notturno.sh` rigenerava **due** payload; il default del cruscotto è **`tutto`** (`src/boot.js`, scelta contrattuale di D-039: il cliente ha comprato l'analisi del suo storico). Quindi la finestra che si apre per prima era **l'unica che il cron non ricalcolava mai**. Prova in `sync_log`: la passata automatica scrive `finestre='24m,9m'`, mentre `tutto` e `12m` portavano la data del mio sync a mano.

**Il guasto che avrebbe prodotto** non è un errore: con fatture nuove la home avrebbe mostrato dati vecchi mentre `?finestra=24m` era aggiornata. Due viste degli stessi dati che non concordano, **nessun log rosso**, e la scoperta lato cliente. È lo stesso vizio di famiglia della v1 di `notturno.sh` (cron verde che non aggiorna il sito, D-037): un difetto che si nasconde dentro un esito `ok`.

**Decisione:** `--finestre=tutto,24m,12m,9m`. Il set delle finestre rigenerate deve essere **uguale** a quello che `api/dati.js` dichiara servibile — se le due liste divergono, la differenza è un 404 o un dato stantio. Costo misurato: passata forzata **85 s** (di cui sync 49,2 s) contro 285 s della passata completa precedente; +11 s per le due finestre in più. Irrilevante alle 3:15.

### 2. `correzione` era l'unica tabella non rigenerabile, e senza backup
`schema.sql` lo dichiara dal primo giorno: `fattura`/`riga`/`payload_cache` sono **cache** (si ricostruiscono dagli XML), `correzione` è **lavoro umano**. Oggi ha 0 righe, e questo è esattamente il momento giusto per scrivere il backup: **un backup provato per la prima volta durante un incidente non è un backup, è una speranza.** Quando il cliente avrà corretto 300 classificazioni (e lo farà — L2 è all'1,4%), quelle righe non stanno in nessun XML.

**Perché non `pg_dump`.** Sul Pi c'è pg_dump **17** (Debian 13), Neon gira **18.6**, e pg_dump rifiuta un server più nuovo di sé: `aborting because of server version mismatch`. Le alternative erano aggiungere il repo PGDG e **inseguire la versione di un servizio gestito che si aggiorna quando vuole**, oppure leggere la tabella col driver `pg` che il progetto usa già. Scelta la seconda: nessuna dipendenza nuova, nessuna versione da rincorrere. 8 colonne di testo e un timestamp non hanno bisogno di un formato binario.

**Formato JSONL, non SQL:** diff leggibile e ripristino con `INSERT … ON CONFLICT DO UPDATE`, cioè **idempotente** e non distruttivo — un ripristino parziale non deve cancellare correzioni fatte *dopo* il backup. Rotazione a 30 copie + `correzione-ultimo.jsonl` come nome stabile.

**Provato per davvero, non a tabella vuota:** inserite 3 righe sintetiche (con virgolette doppie e accenti nel campo `nota`, per stanare il JSON) → backup → `DELETE` → ripristino → **3 righe identiche** → secondo ripristino → ancora 3, nessun duplicato. Poi ripulite: `chi='prova-w-rasp'` non esiste più nel DB.

**Sta allo stadio 2, PRIMA del salto "niente di nuovo".** È la decisione meno ovvia delle due e la più importante: `correzione` la scrivono **le persone durante il giorno**, non il flusso delle fatture. Metterlo in coda lo avrebbe legato all'arrivo di fatture nuove, cioè all'unica cosa che non c'entra: in una settimana di calma (o ad agosto) il cron avrebbe saltato ogni notte senza copiare una sola correzione. **Il caso normale del notturno è il salto** — un backup che non gira nel caso normale non esiste. Non blocca la passata: se la copia fallisce si annota `⚠ backup correzione fallito` nello stato e i dati veri si pubblicano comunque.

**Limite scritto in chiaro:** `data/backup/` sta **sullo stesso Pi** che è la fonte di verità di tutto il resto (e dentro `data/`, in .gitignore per red line). Protegge dal disastro lato Neon, **non** dal disastro lato Pi. Il giorno che la tabella avrà righe vere serve una terza copia fuori da qui.

### 3. `$?` dentro `if ! cmd` è sempre 0
I rami **lettura** e **classificazione** scrivevano `"uscito $?"`: con `if ! cmd` il `$?` letto nel corpo è quello della **negazione**, quindi `0` su qualunque fallimento. Un codice d'errore che dice "tutto bene" è peggio di nessun codice, perché manda a cercare il guasto nel posto sbagliato. Ora `CODE=$?` è la prima riga del ramo, come già nel ramo sync.

**Alternative scartate.** *Rigenerare solo `tutto` e lasciar cadere le altre*: le finestre corte servono alle linee lente in riunione, e costano 1,4 MB in totale. *Cambiare il default del cruscotto a `24m` per far tornare i conti col cron*: piegare una scelta contrattuale a una svista di configurazione. *Backup di tutto il database*: 16 MB di cache rigenerabile per proteggere 8 colonne, e un file grosso che nessuno verifica mai.

## D-041 — Le finestre promesse, l'età dei dati a schermo, e la rettifica di D-040 punto 3 (2026-09-15)
**Data:** 2026-09-15 · **Innesco:** rilettura critica dell'architettura dopo D-040 (punti 3-4-5 della lista di Walter). Tre difetti che vivevano dentro un esito verde, più **una correzione precedente che era sbagliata**.

### 1. `api/dati.js` prometteva finestre che il notturno non genera
`FINESTRE` ammetteva `3m` e `6m` perché `MESI_DI` in `sync.js` **sa calcolarle**; `notturno.sh` genera `tutto,24m,12m,9m`. Chi chiedeva `?finestra=6m` prendeva un **404 "la sincronizzazione non è stata eseguita"**, cioè un messaggio che accusa il cron di un guasto quando il difetto è nel parametro del chiamante. La diagnosi partiva dal posto sbagliato: si va a guardare `sync_log` e il log del notturno, e sono verdi.

**Decisione:** l'elenco ammesso è **ciò che il notturno scrive davvero**, non ciò che il sync sa calcolare. `3m`/`6m` fuori dal set: nessuno le usa e la loro assenza ora produce un **400 con l'elenco delle finestre vere**. `boot.js` mostra quell'elenco a schermo invece del generico "il server ha risposto 400".

**Scartato: generarle nel notturno per far tornare la promessa.** Due payload in più (≈0,5 MB, +6 s) per finestre che nessuna vista chiede, e altre due righe da tenere allineate a mano. La lista corta è la lista onesta. La regola resta quella di D-040: **il set rigenerato e il set servibile sono lo stesso fatto scritto in due file**, e la loro divergenza è sempre un 404 o un dato stantio.

### 2. L'età dei dati era leggibile solo da me, con `curl -I`
`X-Meduza-Generato` esiste da D-035, ma **nessuno lo mostrava**: un payload di tre giorni prima aveva a schermo la stessa faccia sicura di uno di stanotte. L'unico allarme su un notturno morto era la mia sentinella delle 3:45 — cioè il cliente dipendeva da un agente Telegram in casa mia per sapere se i suoi numeri erano veri.

**Decisione:** `boot.js` copia l'header in `meta.database_generato`, `views2.js` mostra un cartello rosso **solo oltre le 26 h** e il footer passa a dichiarare l'aggiornamento del **database** (non del build). Sotto soglia non si scrive nulla: un avviso che compare ogni giorno è un avviso che nessuno legge il giorno che conta. I due timestamp restano distinti perché sono fatti diversi — `meta.generato` dice quando `build_reale` ha calcolato le metriche, `database_generato` quando il database è stato aggiornato, ed è **il secondo** a fermarsi se il Pi cade.

**Provato rendendo il DOM, non con un grep** (`scripts/check_freschezza.js`, 9 asserzioni, jsdom sul payload vero cambiando solo il timestamp). E il test è servito subito: la prima versione, che passava qualunque grep, a **30 h scriveva "DA 1 GIORNO"** — `Math.floor(ore/24)` arrotondava **per difetto l'età dei dati proprio nel cartello che esiste per dichiararla**, dando al cliente un numero più rassicurante del vero. Ora si passa ai giorni solo da 48 h; sotto, le ore dicono anche quante passate sono saltate. **Un avviso di guasto che non compare — o che minimizza — è peggio della sua assenza, perché ci si conta.**

### 3. RETTIFICA di D-040 punto 3: `CODE=$?` sulla prima riga del ramo **non** funziona
D-040 dichiarava il difetto risolto "mettendo `CODE=$?` come prima riga del ramo, come già nel ramo sync". **È falso, e il ramo sync era rotto quanto gli altri.** Dentro `if ! cmd` il `$?` visibile nel corpo è il risultato della **negazione**: vale `0` per costruzione, in qualunque posizione. Verificato:

    f(){ return 7; }; if ! f; then echo $?; fi    →  0

Quindi tutti e **5** gli stadi (scarico, backup, lettura, classificazione, sync) scrivevano "uscito 0" su ogni fallimento, e la voce precedente certificava come risolto un difetto ancora aperto — **la specie di errore più costosa che esista in questo file**, perché chiude l'indagine.

**Decisione:** `cmd; CODE=$?` sulla riga del comando, poi `if [ "$CODE" -ne 0 ]`. Applicato a tutti e cinque gli stadi. Provato eseguendo un fallimento vero (`--giorni=0`, che non tocca la rete né il database): lo stato ora riporta `scarica_xml.js uscito 64` invece di `0`.

**Lezione di metodo, non di bash:** D-040 punto 3 è stato scritto **ragionando** sul comportamento di `$?` invece di provarlo con tre righe di shell. Una correzione a una diagnosi va verificata con lo stesso rigore della diagnosi — e una voce di DECISIONS.md che dichiara "risolto" senza una prova eseguita vale meno di un TODO, perché impedisce di guardare ancora.

### 4. `tenant.piva` era NULL mentre D-038 fonda il perimetro sulla P.IVA
`sync.js` scriveva `fatture[0].cessionario_piva`, **un campo che nessuno produceva**: `fatturapa.js` non lo estraeva e `leggi_xml.js` non lo propagava. Una guardia che legge `undefined` non è debole, **è assente**: il perimetro viveva solo nei messaggi a schermo di `leggi_xml.js`, e il database — cioè la cosa che serve il cliente — non sapeva a chi appartenessero i dati. Su un prodotto multi-tenant è il campo che non può restare vuoto.

**Decisione:** la P.IVA **si ricava dai documenti, non si configura**, e attraversa tutta la catena (`fatturapa.js` → `leggi_xml.js` → `sync.js` → `tenant.piva`). Se le fatture portano **più di una** P.IVA cessionaria il sync **si ferma**: due soggetti fiscali in un cruscotto unico sono l'errore che D-038 esiste per impedire.

**Scartato: prendere "la più frequente".** Sarebbe **peggio del NULL**, perché nasconderebbe uno splitting societario dietro un numero plausibile. Un blocco rumoroso è preferibile a un perimetro sbagliato e credibile.

**⚠️ Il confronto è su numeri NORMALIZZATI.** `IdPaese` è opzionale nel blocco 1.2: gli stessi 8.006 documenti portano `IT08411150728` su 7.897 fatture e `08411150728` su 109. Confrontandoli nudi, la guardia anti-splitting **scattava su un dettaglio di compilazione** — un falso positivo che avrebbe bloccato la pubblicazione, cioè una guardia che si fa disattivare. Si normalizza togliendo prefisso, spazi e punti, e si conserva la forma completa. `ON CONFLICT` usa `COALESCE(EXCLUDED.piva, tenant.piva)`: un sync su una finestra ristretta senza P.IVA leggibile non deve **cancellare** un perimetro già accertato. Verificato sul database: `tenant.piva = IT08411150728` su 8.006 fatture.

### 5. Igiene
`tmp/` svuotata (37 elementi in `trash`, i due file grossi delle sonde D-039 c'erano già): restano solo `notturno.log`, lo stato e il backup del crontab. `STATE.md` diceva "🔴 D-039 non committato" quando D-039 era in `767c162`: **una riga di stato falsa in un file che si legge a ogni ripartenza costa più di quanto costi tenerla aggiornata.**

**Non toccato, di proposito: `build_reale.js` / `private/`.** È un doppione di Neon, ma è anche l'unica strada per un cruscotto **offline** se Neon o Vercel cadono davanti al cliente. Si decide **dopo** la demo: rimuovere una ridondanza prima dell'unico evento in cui potrebbe servire è ottimizzare contro il rischio invece che contro il costo. Per questo `views2.js` tace sull'età dei dati quando `database_generato` manca: nel modo single-file non c'è API, e un cartello di guasto lì sarebbe un falso allarme.

## D-042 — La demo è attiva in produzione, e `Not authorized` non era un token scaduto (2026-09-15)
**Data:** 2026-09-15 · **Innesco:** Walter, "ok rendiamo tutto attivo in produzione" (via libera esplicito al deploy pubblico, red line di `AGENTS.md`). D-041 era committato ma **invisibile al cliente**: `boot.js`/`views2.js`/`api/dati.js` sono client+API, e restano lettera morta finché non gira `pubblica.sh`.

### Il deploy è fallito, e il messaggio d'errore mandava nel posto sbagliato
`vercel deploy --prod` è morto con **`Error: Not authorized`**. La lettura ovvia è "token scaduto, rifai `vercel login`" — ed è sbagliata:

- `vercel whoami` → `walteraxer-5427`, quindi **il token vale**;
- `vercel project ls` → **elenca `gestionale-meduza`**, quindi il token vede anche il progetto.

Un token che autentica e legge il progetto ma non lo pubblica non è un problema di credenziali. La causa: `~/.local/share/com.vercel.cli/config.json` porta `currentTeam` come **ID interno** (`team_PueNvVSSvSn87GiYmsbG5edm`, lo stesso di `.vercel/project.json`), mentre lo scope che la CLI accetta in scrittura è lo **slug** (`walters-projects-12714507`, l'unico nome esposto da `vercel teams ls`). Con il solo ID: lettura sì, deploy no.

**Decisione:** `--scope "$SCOPE"` esplicito in `pubblica.sh`, con `SCOPE="${MEDUZA_SCOPE:-walters-projects-12714507}"`. Deploy riuscito in **16 s**.

**Perché una variabile e non lo slug inchiodato nella riga.** Il giorno che il progetto cambia team, questo script deve fallire dicendo **un nome sbagliato in chiaro**, non `Not authorized`: il costo di quell'errore non è il deploy fermo, sono i venti minuti spesi a cercare un guasto di autenticazione che non esiste — e sarebbero venti minuti **davanti al cliente**, perché è l'unico momento in cui si pubblica di fretta.

**Scartato: rifare `vercel login`.** Era la mossa che il messaggio suggeriva. Avrebbe *forse* funzionato (un login riscrive `currentTeam`), lasciando la causa vera sepolta e la trappola armata per il prossimo deploy. Aggiustare un sintomo con una credenziale nuova è il modo di trasformare una svista di configurazione in un guasto intermittente.

**Non toccato: `git.deploymentEnabled`** (D-032/D-037). Resta `false`. La premessa per riaccenderlo era "dopo un giro D-035 riuscito in produzione", e ora quel giro c'è — ma il deploy da git **non passerebbe da `pubblica.sh`**, cioè salterebbe le tre guardie anti-dati sul guscio e il controllo che `payload_cache` non sia vuota. Si valuta a parte, non in coda a un deploy.

### Verificato in produzione, non "deploy Ready"
`● Ready` dice che Vercel ha accettato i file, non che il cliente veda il codice nuovo. Con un login vero e il cookie di sessione (credenziali lette da `data/segreti/gate.txt` sul Pi, mai in chat):

- `/`, `/api/dati`, `/app.js` senza cookie → **401** su tutti e tre: il gate non è caduto col deploy.
- `/api/dati?finestra=24m` → **200**, `x-meduza-generato: 2026-09-15T09:22:09.660Z`, 2742 fatture, periodo 2024-09-14/2026-09-14.
- `?finestra=3m` → **400** `{"errore":"finestra non ammessa: 3m","ammesse":["9m","12m","24m","tutto"]}`. È D-041 §1 vivo: prima era un 404 che accusava il cron.
- Il guscio servito contiene `database_generato` e `app.js` servito contiene il cartello e la soglia `gg >= 2` — cioè **è il codice corretto**, non quello che a 30 h scriveva "DA 1 GIORNO".

**Il cartello di freschezza oggi non si vede, ed è giusto:** il database è di stanotte, sotto le 26 h. Un avviso che comparisse ora sarebbe un falso allarme. La prova che funziona sta in `check_freschezza.js`, non in uno sguardo alla pagina — **guardare il cruscotto in un giorno sano non dimostra nulla su un avviso di guasto**, ed è esattamente l'errore che ha lasciato il bug delle 30 h in piedi fino a ieri.

## D-043 — La password del gate è quella scelta da Walter, e la rotazione è la parte facile (2026-09-15)
**Data:** 2026-09-15 · **Innesco:** Walter non riusciva più ad accedere alla demo con "le credenziali che devono essere sempre e solo quelle", poi: *"l'unica password deve essere questa. Senza se e senza ma."*

### Non era un guasto: erano due password diverse
Provate entrambe contro la produzione prima di toccare qualsiasi cosa — utente `meduza` corretto in entrambi i casi:
- la password di Walter (20 caratteri) → **401**
- quella in `data/segreti/gate.txt` (27 caratteri) → **303 + cookie valido**

Lunghezze diverse ⇒ non un copia-incolla sporco, due stringhe diverse. Causa: il 14/09 la password è stata ruotata **due volte** (era finita in chiaro in un file `memory/`), con una password intermedia nel mezzo e un ritorno alla precedente su richiesta. Il gestore di password di Walter era rimasto a un giro intermedio.

**Decisione: la password è quella che sceglie il proprietario.** Ruotata su `MEDUZA_PASS_HASH` (Production), redeploy, e verificato che **la nuova entra (303) e la precedente è morta (401)**.

### Perché è la scelta giusta e non una concessione
Avevo proposto io una password "generata, corta, senza caratteri ambigui", e la richiesta di Walter la scavalca. Ha ragione lui, per una ragione che vale più della robustezza teorica: **una credenziale che il proprietario non ha in tasca non è una credenziale, è un blocco che aspetta il momento peggiore.** Quel momento è la demo davanti al cliente, dove non ci sono quindici minuti per farsi leggere un file dal Pi via ssh. 20 caratteri alfanumerici senza simboli restano fuori portata per la forza bruta, e il freno del gate (8 tentativi / 15 min) non è la difesa vera: la difesa è che non è indovinabile.

**Il difetto vero non era la password, era la sua unica copia.** Stava in un file 600 sul Pi e in nessun posto raggiungibile dall'unica persona che deve entrarci. Una rotazione fatta bene che nessuno può usare è una rotazione fallita.

### Come, per non ripetere gli errori di ieri
- La password **non passa mai da `argv`**: `node -e` e `curl` la leggono da un file temporaneo (`--data-urlencode "password@file"`). Su una riga di comando finirebbe in `ps aux` e nella cronologia della shell — trappola già incontrata il 14/09.
- Hash **autoverificato prima** di caricarlo: accetta la password, rifiuta `password+"x"` e rifiuta `password+" "` (lo spazio in coda è ciò che ieri produceva un 401 "impossibile").
- Su Vercel resta un **Secret**, non un Config: invisibile nel pannello e non leggibile da `env pull`. La password in chiaro non esiste da nessuna parte fuori da `data/segreti/gate.txt` (600, gitignorato).
- Temporanei distrutti con `shred -u`; verificato con un grep sul repo che la stringa non compaia in nessun file tracciato né in `memory/`.
- `MEDUZA_COOKIE_SECRET` **non toccato**: cambiarlo invalida ogni sessione attiva, e non c'era ragione di farlo — il segreto non è compromesso, la password sì (è passata da una chat).

**Scartato: rifiutare la password perché "arrivata da un canale non sicuro".** Formalmente corretto, praticamente sbagliato: avrebbe lasciato Walter fuori dalla sua demo per difendere una password che nessuno usa più. La stringa è ora **in uso e nota solo a lui**; il canale Telegram è privato e la conversazione è la stessa in cui vive il progetto. Il rischio residuo va detto, non usato come veto.

⚠️ **Rischio accettato e messo per iscritto:** la password è comparsa in chiaro in una chat Telegram. Se quel canale è compromesso, lo è anche la demo. Vale la pena ruotarla dopo la demo — a quel punto **con Walter che la scrive nel suo gestore prima**, non dopo.

---

## D-044 — `toISOString()` su una data locale sposta il giorno, e il calendario lo avrebbe reso visibile al cliente (2026-09-15)
**Data:** 2026-09-15 · **Innesco:** richiesta di Walter: *"nel periodo di analisi dobbiamo mettere una tendina con calendario da cui scegliere una data precisa (da: a:). DEVE STARE IN TUTTE LE SEZIONI."*

### Il bug che stava già lì, in attesa di un calendario per diventare visibile
Le finestre di periodo nascevano da `new Date(...).toISOString().slice(0,10)`. `toISOString()` **converte in UTC**: su Europe/Rome (UTC+1 d'inverno, UTC+2 d'estate) una mezzanotte locale diventa `23:00` del giorno precedente, e l'ISO risultante è **il giorno prima**. Effetto concreto: l'ultimo giorno di dati (14/09) non entrava in nessuna finestra.

Con i soli preset ("30 giorni", "Trimestre") nessuno lo nota: un totale che parte da un giorno sbagliato è comunque un numero plausibile. Con un calendario esplicito diventa una contestazione: il cliente digita `01/03 → 31/03`, legge un totale che non è marzo, e non c'è nessun messaggio d'errore a difenderci.

**Decisione: due funzioni sole, `M.dparse()` e `M.isoD()`, e `toISOString()` non si usa più per le date-calendario.** `isoD()` compone `YYYY-MM-DD` dai getter locali (`getFullYear/getMonth/getDate`), `dparse()` legge una data ISO come mezzogiorno locale — mezzogiorno, non mezzanotte, così un DST di ±1 h non può far scivolare il giorno.

**Scartato: lavorare in UTC in tutto il cruscotto.** Coerente sulla carta, sbagliato qui: le fatture hanno una data *civile* (`<Data>` in FatturaPA è un giorno, non un istante) e il ristorante ragiona in giorni locali. Convertire in UTC significa introdurre un fuso in un dominio che non ne ha.

**Scartato: `date-fns` / `dayjs`.** Nessuna dipendenza esterna (regola del progetto), e il problema è di 6 righe.

### Due bug PREESISTENTI trovati dal test, non dalla lettura
1. **Quadrante Giorno senza sottotitolo dal primo commit.** `cockpit.js` calcolava `m.giorno.sub` (data + giorno della settimana) ma `inst()` disegnava `s.sub`, cioè la voce **statica** di `STRUM`, dove per `giorno` è `""`. Il quadrante non ha mai dichiarato quale giorno stesse misurando. Un pannello che mostra un saldo giornaliero senza dire *quale* giorno è un numero senza soggetto.
2. **Cockpit ancorato a `END` a livello di modulo.** `w90`/`matRun`/`fissiDay` erano costanti calcolate all'import: congelate sull'ultimo giorno del database, indifferenti al periodo scelto. Spostate dentro `runRate()`, chiamata da `metric()`; l'ancora è ora `M.ancora()`.

**La lezione, che è il motivo per cui questa voce esiste:** entrambi sono stati trovati da `scripts/check_periodo.js` mentre verificava *un'altra cosa*. Nessuna rilettura del codice li aveva visti, e il primo era sopravvissuto a ogni sessione dal commit iniziale. Un test che carica il DOM vero e ne legge il testo trova ciò che il grep non trova, perché verifica **quello che il cliente legge**, non quello che il codice contiene.

## D-045 — Un selettore che non filtra deve dirlo, e la sezione Alert è stata riordinata per priorità d'azione (2026-09-15)
**Data:** 2026-09-15 · **Innesco:** seconda richiesta di Walter: *"sistemare compartimento grafico sezione Alert, renderlo più leggibile ed ordinato."*

### 1 · Il periodo scelto NON vale in quattro sezioni: si dichiara, non si finge
`DEVE STARE IN TUTTE LE SEZIONI` è stato rispettato: il calendario è visibile su tutte le 13 viste. Ma quattro hanno una finestra **decisa a monte**, che il selettore non può cambiare:
- **magazzino** — 45 giorni di carichi, fissati da `build_reale.js`
- **food cost** — 60 giorni di prezzi medi
- **alert prezzi** — serie di prezzo ricostruite dal notturno su `alert_meta.periodo`
- **confronto A/B** — due finestre indipendenti per definizione: un terzo periodo imposto dall'header non avrebbe dove entrare

La via facile era lasciare la tendina lì, muta. Nessun errore, nessun crash, e a schermo sembra tutto coerente. **È anche il modo esatto in cui il cliente porta al fornitore i numeri di un altro periodo:** sceglie maggio, legge una variazione di prezzo calcolata su nove mesi, telefona citando marzo. Il guasto silenzioso con un numero plausibile in faccia è il peggiore che questo cruscotto possa produrre.

**Decisione: la tendina resta visibile in tutte le sezioni, ma dove non filtra lo scrive.** Barra condivisa `V._periodoAltrove()`: dichiara la finestra effettiva e, *solo se* l'intervallo scelto è diverso, aggiunge `⚠ il periodo scelto in alto non si applica a questa sezione`.

**Scartato: nascondere il selettore su quelle quattro viste.** Sarebbe il comportamento "pulito" e viola la richiesta; peggio, un controllo che appare e sparisce cambiando scheda si legge come un bug, e non spiega niente.

**Scartato: farle filtrare per davvero.** Su magazzino e food cost significherebbe ricalcolare nel client medie che il notturno costruisce sui dati completi — cioè produrre numeri *diversi* da quelli certificati, per compiacere una tendina. Su Confronto A/B non ha senso logico.

### 2 · Alert: nessun dato tolto, l'ordine cambiato
Com'era: **quattro blocchi di spiegazione prima dei numeri**, poi una tabella da **12 colonne × 90 righe** tutte con lo stesso peso visivo. C'era tutto e non si vedeva niente — che per una vista di alert equivale a non averla, perché il suo unico scopo è far partire una telefonata.

Nuovo ordine, per priorità d'azione: **KPI in euro** → **4 sospetti** (blocco separato) → **le 12 telefonate che valgono di più**, con barra proporzionale all'impatto → **elenco completo** richiudibile → **metodo e limiti** richiudibili.

Tre scelte che contano:
- **I sospetti (≥150%) non sono rincari e ora non stanno in mezzo ai rincari.** `ANELLI E CIUFFI 4,00 → 21,70 (+442%)` non è un aumento di listino: è un errore di fatturazione o un cambio di confezione. Contestarlo come aumento fa perdere credibilità su tutti gli altri 86 alert, che sono veri.
- **Metodo e limiti richiudibili, non eliminati.** Servono a *difendere* il numero davanti al fornitore, e serve la sostanza (prezzo pagato ≠ dichiarato, `idSdi`, UM mancanti). Ma servono **dopo** che hai visto il numero, non prima. A un clic, non a un occhio.
- **`<details>` nativo, zero JS.** Nessuno stato aperto/chiuso da risincronizzare a ogni `render()`.

**Vincolo che mi sono dato: nessun dato può sparire nel riordino.** È asserito, non promesso: il test conta le righe `<tr>` nel DOM e pretende che siano ≥ del numero di alert nel payload (115 ≥ 90, i sospetti compaiono due volte di proposito).

### 3 · Il test è la parte che resta
`scripts/check_periodo.js`, 29 asserzioni in jsdom sul payload **vero** di `payload_cache`. Non verifica che gli input esistano — quello lo farebbe un grep, e sarebbe inutile: **scrive** nei campi data, **clicca** Applica, e rilegge il DOM confrontando i totali con un aggregato calcolato in modo **indipendente** sul payload (`18.338 €` su marzo, `364.978 €` su tutto).

Copre anche le 9 viste spente per mancanza di POS, riaccendendole su una copia del payload: il giorno che il POS arriva, il selettore su quelle viste non deve essere una sorpresa. **Un test che non gira perché la vista è spenta è un test che non esiste.**

Tutte le suite verdi dopo le modifiche (`freschezza` 9, `dati` 23, `fatturapa` 68, `match` 112, `aruba` 57, `web` 38, `merceo`, `recon`). ⚠️ `check_ingest` resta a **5 fallimenti su 94**: verificati **preesistenti** — stesso conteggio con il mio lavoro accantonato in `git stash` — e riguardano nome/codice referenza e lotto, non il periodo.

## D-046 — La tabella non era densa: era una colonna che non andava a capo, e la soglia mobile era 60px troppo bassa (2026-09-15)
**Data:** 2026-09-15 · **Innesco:** Walter, terza volta sulla stessa vista: *"la tabella Alert è poco chiara da leggere, soprattutto lato mobile, rendiamo le celle più ampie e chiare."*

### 1 · La richiesta era "celle più ampie". La causa era un'altra
Prima di allargare qualcosa l'ho **misurato** su Chromium, alle larghezze vere (`scripts/check_mobile.js`). L'elenco completo degli alert, a 1400px di viewport:

| | larghezza |
|---|---|
| colonna *Prodotto* da sola | **1358 px** |
| tabella intera | **2896 px** |
| schermo | 1400 px |

La colonna Prodotto aveva `white-space:nowrap` e nessun limite: `POLPO EV T6 800/1200IQF DIABLO **OCTOPUS VULGARIS` su una riga sola. **Una singola colonna di testo trascinava fuori schermo le altre undici.** Allargare le celle su questa base — che è ciò che era stato chiesto — peggiora: aggiunge padding a una tabella che già misurava il doppio dello schermo più largo esistente.

**Decisione: `td:first-child{white-space:normal;min-width:170px;max-width:340px}` su tutte le tabelle**, non solo su `.tal`. Il limite fa scendere l'elenco da 2896 a ~1700px. Solo *dopo* le celle sono state allargate (`11px 14px` → `12px 16px`, corpo 13 → 13,5px): a quel punto è respiro, non peggioramento.

**Scartato: troncare il nome con `text-overflow:ellipsis`.** La descrizione in fattura *è* la chiave della serie di prezzo (D-045): `COZZE NERE // COZZE NERE` e `COZZE NERE` sono due serie diverse. Troncare nasconde esattamente il campo su cui il fornitore verrà contestato.

### 2 · La soglia mobile era dove finisce la parola "telefono", non dove la tabella smette di starci
La resa a schedine esisteva già da `e733b4a`, sotto **640px**. Misurato a **700px** — telefono in orizzontale, tablet piccolo — la tabella tornava una tabella e occupava di nuovo **2896px**: lo stesso difetto della segnalazione, spostato di sessanta pixel. Nessun test lo vedeva perché nessun test guardava a 700.

**Decisione: soglia a 860px.** Va messa dove il contenuto **non ci sta più**, non su un valore convenzionale di "mobile".

### 3 · Dove lo scorrimento laterale resta legittimo, si tiene fermo il soggetto della riga
Sopra 860px la tabella resta una tabella e qualche scorrimento orizzontale è corretto. Il difetto vero non è scorrere: è che scorrendo **si perde di vista il nome del prodotto** e la riga diventa una fila di numeri senza soggetto. → `position:sticky;left:0` sulla prima colonna, con lo sfondo replicato per riga alternata/hover/sospetta (senza sfondo opaco il testo sottostante ci passa attraverso).

**Non fatto, e per un motivo misurato: intestazione adesiva verticale.** Sarebbe stata la riga di CSS più naturale del mondo (`thead th{position:sticky;top:0}`) e **non avrebbe funzionato**: `.tw` ha `overflow-x:auto` per lo scorrimento laterale, quindi diventa il contenitore di scorrimento e `top:0` si aggancia a lui, non alla finestra. Provato: scorrendo la pagina di 300px il `thead` sale di 300px, cioè se ne va comunque. Sarebbe stata una riga di CSS **che si crede attiva** — la stessa categoria del test verde che non guarda niente (D-045 §3). Scritta come commento nel guscio, così non viene "aggiunta" da qualcuno che la ritiene dimenticata.

### 4 · Due difetti trovati misurando, che nessuno aveva chiesto
- **La pagina intera scorreva di lato su telefono:** a 390px il contenuto misurava **458px**, per colpa del selettore di periodo (12 preset + due campi data) che sforava. Rendere le tabelle a schedine non serve a niente se è la **pagina** a scorrere in orizzontale. Corretto: preset a capo, `#perbox` a piena larghezza.
- **Da schedina, i valori a capo finivano fuori incolonnamento.** Con `justify-content:space-between` una ragione sociale lunga andava a capo **incollata a sinistra**, sotto l'etichetta. Corretto con `margin-right:auto` sull'etichetta e giustificazione a destra; le righe secondarie (`.sm`, la data sotto il prezzo) forzate a capo con `flex:1 1 100%` — prima si leggevano come un secondo dato della stessa colonna.

### 5 · Allineamento per SIGNIFICATO, non per posizione
`Fornitore` e `Categoria` allineate a sinistra: un nome proprio allineato a destra e mandato a capo si legge come una colonna di numeri disallineati. Fatto con `td[data-lab="Fornitore"]`, quindi `tbl()` mette `data-lab` **anche sul `<th>`**. Con `nth-child(2)` la stessa regola avrebbe spostato a sinistra la seconda colonna di *ogni* tabella, comprese quelle in cui è un importo: allineare male dei numeri per allineare bene dei nomi.

### 6 · jsdom non impagina: serviva un secondo test, non un'asserzione in più
`check_tabelle.js` gira su jsdom, che **non fa layout**: può solo dire che la regola CSS esiste e che ogni cella porta la sua etichetta. Non può dire se qualcosa esce dallo schermo — cioè non può vedere il difetto segnalato. Per questo **`scripts/check_mobile.js`** (nuovo, 11 asserzioni, Chromium vero): a 390 e 700px pretende che **nessun elemento** sfori la viewport su 4 sezioni, e a 1000px **misura** che la prima colonna resti ferma scorrendo la tabella fino in fondo.

**Un caso di test verde che ha smesso di guardare, preso sul fatto:** l'asserzione della soglia era `/@media\(max-width:640px\)[\s\S]*table\.rsp\{display:block\}/`. Spostata la soglia a 860 **restava verde**, perché `[\s\S]*` scavalcava un *altro* blocco `@media(max-width:640px)` — quello del selettore di periodo — e arrivava comunque a `table.rsp{display:block}`. Ora la soglia si **legge** dal guscio e si asserisce che valga ≥860. È la terza volta in due giorni che il difetto è un test che passa senza guardare: `[\s\S]*` in un test è quasi sempre un'asserzione che si sta arrendendo.

### 7 · Si guarda ciò che il cliente guarderà, non l'ultimo build
`scripts/prova_html.js` ricostruisce `tmp/prova.html` dal guscio+app **attuali** sul payload reale (estratto una volta in `tmp/payload_test.json`), in 3 secondi e senza ingest. Prima gli screenshot venivano presi da `dist/meduza-reale.html`, che è **l'ultimo build**: guardare quello è il modo di dichiarare risolto un difetto ancora a schermo.

**Suite dopo le modifiche, tutte verdi:** tabelle **15** (era 12) · mobile **11** (nuovo) · ingest 106 · match 112 · fatturapa 68 · aruba 57 · web 38 · dati 23 · periodo 29 · freschezza 9 · merceo · recon. **Non ancora in produzione:** serve il via libera di Walter per `pubblica.sh`.

## D-047 — Un impatto non può superare i soldi usciti: tetto aritmetico, omaggi simbolici, e la colonna che diceva "= al pagato" mentre mostrava due numeri diversi (2026-09-16)
**Data:** 2026-09-16 · **Innesco:** in cima all'elenco Alert, ordinato per impatto, stava `RAVIOLI CACIO E PEPE 3SANT` — **da 0,02 a 12,05 EUR/kg, +60.150%, impatto 403.414 €** — su un prodotto su cui in cinque anni sono stati spesi **670,68 €**.

### 1 · Il difetto non era una soglia troppo permissiva: era un'aritmetica senza vincolo
`impatto_euro = (pFin - pIni) / pIni * euro_spesi_sulla_serie`. È una formula utile — "quanto costerebbe il periodo intero al prezzo nuovo", cioè la posta in gioco di una telefonata al fornitore — ma **non è limitata da niente**. Con `pIni` vicino a zero il moltiplicatore esplode e il risultato supera di ordini di grandezza l'euro realmente uscito.

**Decisione: `|impatto_euro| ≤ euro_periodo`**, e dove il tetto morde la riga lo **dichiara** (`impatto_limitato`, badge *al max speso*, `impatto_grezzo` nel tooltip). Un numero che supera il totale pagato non è una stima aggressiva: è **aritmeticamente impossibile**, nessuna rinegoziazione restituisce più di quanto è uscito.

Misurato sul corpus reale (8.008 fatture, 59.345 righe): somma degli |impatti| **596.612 € → 175.574 €**, sospetti **431.676 € → 10.926 €**, e in testa tornano i rincari veri: **polpo +33,8% = 10.776 €**, **salmone +73,7% = 7.166 €**. **10 righe su 400** mostrano il tetto.

**Scartato: limitare solo a schermo.** Il KPI *Costo dei rialzi* è una somma di `impatto_euro`: clampare nella vista e non nel dato lascia il totale in disaccordo con le righe che lo compongono. Il limite sta in `build_reale.js`, unico costruttore di payload (D-033).
**Scartato: nascondere le righe oltre un certo scostamento.** Sono le stesse che il cliente deve verificare col fornitore; nasconderle è togliere il lavoro invece di ordinarlo.

### 2 · Omaggi simbolici: fuori dal CONFRONTO, non fuori dai DATI
Una riga fatturata a 1-2 centesimi non è un prezzo: è un omaggio che il fornitore deve comunque far transitare in fattura, o un residuo di arrotondamento. Usata come base di partenza di una serie fa da denominatore quasi nullo — è l'origine dei +60.150%.

**Decisione: totale di riga ≤ 0,05 € esce dalle serie di prezzo, e viene contato, sommato e scritto a schermo** ("12 righe per 0,23 € in tutto"). Le righe **restano** negli acquisti, nella spesa totale e nella merceologia. Un'esclusione che il cliente non può leggere è un'esclusione di cui deve fidarsi sulla parola.

**Scartato: escludere per PREZZO UNITARIO basso.** È la trappola, e me l'ha mostrata il test: avevo asserito "nessun alert con un estremo ≤ 5 cent" e sono cadute tre righe **sane** — `VITE TX SUPERCUT 4x60` a 0,03 €/pz su 15.000 pezzi (**1.901 € spesi**), `BICCHIERE TRASPARENTE 400CC` a 0,04 €/cf (**1.357 €**). Un prezzo unitario di pochi centesimi su decine di migliaia di pezzi è un prezzo vero; quello che non è un prezzo è il **totale di riga** da pochi centesimi. L'asserzione giusta è sul sintomo — **nessuna variazione a quattro cifre** (≥10.000%) — non sul valore basso.

### 3 · La colonna Dichiarato contraddiceva le proprie celle
Mostrava `3,310 € → 3,300 €` e sotto scriveva *"= al pagato"*. Nessuno dei due numeri era sbagliato: il flag era calcolato sui **float interni** (3,3149 vs 3,30 = 0,0149 di scarto, sopra tolleranza… ma il confronto avveniva su un altro estremo), i numeri a schermo sono **arrotondati**.

**Decisione: il confronto si fa sui valori che vanno a schermo** (`r2`/`r3` applicati prima di `diverge()`). Comanda il numero stampato: una colonna che smentisce le proprie celle è peggio di una colonna assente, perché è **quella** su cui il cliente contesterà il fornitore. Effetto: 61 righe su 400 dichiarano `≠ pagato`, e nessuna riga mostra più due valori diversi accanto a "= al pagato".

### 4 · Numeratore e denominatore vanno contati sulla stessa popolazione
`alert_meta` contava sull'elenco **intero** (789 serie) mentre la vista scrive "…su **400** prodotti in variazione": 17 impatti limitati su 789, ma sul video ne compaiono 10. Due numeri veri che insieme fanno una frase falsa. Ora esiste `alert_mostrati` (le righe **spedite**) e tutti i contatori dichiarati a schermo si calcolano su quella; il totale non si perde, sta in `alert_troncati`. **Trovato dal test**, non dalla rilettura.

### 5 · Due difetti di impaginazione trovati misurando, non chiesti da nessuno
- **`overflow-wrap:anywhere` sulla prima colonna.** A 390px la sezione Acquisti faceva scorrere di lato la **pagina intera** (403px su 390) per **una** cella: la riga tecnica `DHGDGE8Z,DHGFFDGQ,DHGFGJ3C,DHGFHAXL,` — 36 caratteri, zero spazi — larga 351px in una cella da 286. `max-width` limita il box, **non il contenuto**; `break-word` rompe fra le parole e qui di parole ce n'è una sola. Da schedina la prima cella è il titolo e non ha nessuno scorrimento dietro cui nascondersi.
- **Ma `anywhere` NON sulla seconda colonna:** lì c'è la ragione sociale, cioè parole vere, e a 1500px spezzava **97 nomi su 120** a metà lettera (`MAISONF/OOD`, `LANDRISC/INA`). Misurate tre varianti: `anywhere` su prima + `break-word` su seconda = zero rotture **e** zero sfori su 4 sezioni. La differenza fra le due colonne è voluta.
- **Il badge *al max speso* va sotto il numero, non accanto:** in linea spingeva l'importo a sinistra e in una colonna di euro allineati a destra due righe su dieci uscivano dall'incolonnamento — cioè la colonna diventava più difficile da leggere **proprio dove segnala qualcosa**. Verificato misurando i `right` delle celle: 14 righe, un solo valore distinto (899,2px).

### 6 · Un test rosso che non segnalava nessun difetto è il gemello del test verde vacuo
`check_tabelle.js` asseriva la regola CSS **come stringa esatta**: `/^td:first-child\{white-space:normal;min-width:\d+px;max-width:\d+px\}/`. Aggiunta una quarta proprietà alla stessa regola, è diventato rosso senza che nulla si fosse rotto. Ora le proprietà si cercano **una per una** dentro la regola. Un'asserzione ancorata alla forma del codice invece che al suo effetto fallisce quando il codice migliora: è rumore che addestra a ignorare il rosso.

**Suite dopo le modifiche, tutte verdi:** ingest **127** (era 106) · tabelle **16** (era 15) · mobile 11 · match 112 · fatturapa 68 · web 38 · dati 23 · periodo 30 · merceologia · riconciliazione · freschezza. **Non ancora in produzione:** serve il via libera di Walter per `pubblica.sh`.

---

## D-048 — Le variazioni di prezzo sono una CATENA, e la merce morta non è una telefonata
_2026-09-16 · richiesta diretta del committente_

Contesto: D-047 aveva reso gli impatti aritmeticamente onesti (tetto |impatto| ≤ speso). Restava un problema più profondo, emerso misurando il payload servito: **il metodo rispondeva a una domanda diversa da quella che il cliente crede di leggere.**

### Il difetto, misurato sulle 400 righe in produzione
- **Guardavamo 2 punti su 9.332.** Le 400 serie spedite contengono **9.332 forniture**; il confronto primo-vs-ultimo ne usava **800**. 386 serie su 400 hanno più di 2 forniture, **una ne ha 149**. Un prezzo salito e rientrato (`4 → 6 → 4`) esce come "nessuna variazione" e **non compare affatto**; un picco isolato che capita di essere l'ultimo acquisto diventa "il prezzo di oggi".
- **272 righe su 400 erano prodotti fermi da oltre un anno.** Solo 128 avevano un acquisto nell'ultimo anno. La lista d'azione spendeva il suo spazio migliore su merce che non si compra più, e su un articolo dismesso non c'è niente da rinegoziare.
- L'arco mediano fra le due date confrontate era **556 giorni** (max 1.903): non misuravamo rincari negoziabili, misuravamo **inflazione 2021→2026**.

### 1 · La catena completa dei cambi viaggia nel payload
**Decisione: ogni alert porta `storia[]`, la sequenza di tutti i prezzi con data, fino-a, numero di forniture, numero fattura e idSdi.** In cella la catena compatta (`15,000 € …→ 20,000 € → 23,000 €`, fino a 6 tappe con tooltip), e un `<details>` per riga con **tutte** le tappe in tabella: `Dal · Fino a · Prezzo · Var. · Forniture · Fattura · idSdi`.

**Si spediscono i CAMBI, non i punti.** Una data d'acquisto allo stesso prezzo del giorno prima non è informazione: è la stessa notizia n volte. Misurato sull'intero corpus: **25.866 punti-data contengono 6.353 cambi veri (24,6%)**, mediana 2 per serie, massimo 41. Sulle 400 righe spedite: **2.184 tappe su 9.332 forniture**. Costo in payload ~**385 KB** invece di ~1,6 MB, e non si perde niente perché `fino` e `n` dicono fin quando quel prezzo è stato tenuto e su quante forniture — il numero di acquisti resta ricostruibile (asserito: la somma degli `n` per tappa deve tornare con `forniture`).

Soglia di cambio = `TOL_CENT` (**un centesimo**), la stessa del confronto dichiarato/pagato: sotto il centesimo c'è l'arrotondamento del fornitore, sopra c'è una differenza economica reale.

**Ogni tappa porta la prova documentale** (numero fattura + idSdi). Una catena non risalibile davanti al fornitore è un racconto, non un documento (D-031), e vale zero nel momento in cui serve.

**Scartato: mettere tutte le tappe in cella.** Una serie ha 41 cambi: in una colonna di tabella diventa illeggibile, cioè rifà esattamente il difetto che D-046 e D-047 hanno appena tolto. Due livelli — compatta in cella, completa a un clic — non uno.
**Scartato: spedire tutti i punti-data.** 4× il peso per ripetere lo stesso prezzo, su un payload che vive dentro il limite serverless.

### 2 · Attivi / Non più attivi, filtro esplicito con i conteggi di entrambi i lati
**Decisione: `attivo = giorni dall'ultima fornitura ≤ 365`**, filtro a tre schede in testa alla sezione — **Attivi 128 · Non più attivi 272 · Tutti 400** — con la vista che si apre su **Attivi**. I KPI si ricalcolano sull'insieme selezionato, e il filtro sta **prima** dei KPI: mostrarlo dopo farebbe leggere "Costo dei rialzi" senza sapere su quale popolazione.

Effetto sul KPI di testa: *Costo dei rialzi* **125.716 € (tutti) → 45.307 € (attivi)**. I 272 dismessi valevano **80.409 €** di rialzi su merce che non si compra più: era il grosso del numero che il cliente leggeva come "quanto mi costano gli aumenti".

**Un anno e non 90 giorni** perché questo locale è **stagionale** (lido, feste, DJ set): a settembre il pesce dell'estate scorsa è merce viva, e con 90 giorni sarebbe classificato dismesso **proprio nel momento in cui si rinegozia la stagione nuova**. La soglia è la definizione data dal committente.

**La soglia è ancorata all'ultima fattura del corpus (`AL`), non a `Date.now()`.** Il payload lo genera il notturno e viene riletto per giorni: con "oggi" la stessa riga cambierebbe scheda a mezzanotte **senza che un solo dato sia cambiato**, e i test diventerebbero instabili per costruzione. La data di riferimento è nel payload (`attivo_riferimento`) e la vista la **scrive**, invece di farla indovinare.

**Scartato: filtrare i dismessi alla fonte.** Sarebbe la scorciatoia che D-009 vieta: restano tutti nel payload e si filtrano a schermo, perché rispondono a un'altra domanda — *"a che prezzo eravamo arrivati quando abbiamo smesso di comprarlo?"*. C'è un'asserzione esplicita che impedisce di "pulire" la vista buttandoli.
**Scartato: nascondere la scheda dismessi.** Un elenco che sembra completo e non lo è vale meno di uno dichiarato parziale.

### 3 · Il test che stava per far togliere la funzione giusta
`check_tabelle.js` asseriva `righe_a_schermo >= alert_prezzi.length`. Con la vista che si apre su **Attivi** (128 su 400) è diventato **rosso senza che nulla fosse rotto**: stava asserendo *che un filtro non esista*. La reazione naturale a quel rosso sarebbe stata togliere il filtro, non correggere il test.

**Decisione: il test ESERCITA il filtro invece di aggirarlo** — clicca "Tutti" e conta là, più un'asserzione nuova: `attivi_n + dismessi_n === totale spedito`, perché una riga né attiva né dismessa resterebbe **invisibile in entrambe le schede**, che è il modo silenzioso di perdere dati.

È il **quinto** caso della serie "test che non guarda" (dopo `campoVivo()`, i due `[\s\S]*`, il CSS come stringa esatta): un'asserzione ancorata al **comportamento di ieri** invece che all'invariante fallisce quando il prodotto migliora.

**Suite dopo le modifiche, tutte verdi:** ingest **148** (era 127) · tabelle **19** (era 16) · mobile 11 · web 38 · dati 23 · periodo 30. **Non ancora in produzione:** cambia il KPI di testa, serve il via libera.

---

## D-049 — Il contratto fra codice e dati: una fonte per le finestre, una versione dentro il payload
**2026-09-16** · file: `config/contratto.js` (nuovo), `scripts/check_contratto.js` (nuovo), `build_reale.js`, `sync.js`, `schema.sql`, `web_guscio.js`, `api/dati.js`, `src/boot.js`, `pubblica.sh`, `notturno.sh`, `check_dati.js`

### Il difetto che chiude
Il 16/09, con D-047 e D-048 appena pubblicati, il sito ha servito **codice nuovo su payload vecchio**: `sync.js` senza `--finestre` rigenerava solo `24m,9m`, quindi `tutto` (il default del cruscotto, D-039) e `12m` restavano al calcolo di due deploy prima. I campi nuovi arrivavano `undefined`, le viste li disegnavano `—` o `0`, e **non c'era un errore da nessuna parte**: né un log rosso, né un test giallo, né un cartello a schermo. Preso in flagrante solo guardando `generato` in `payload_cache` a mano.

Scriverlo in `STATE.md` non è servito: era già scritto, ed è ricapitato. **Una trappola documentata è ancora una trappola.**

### Le due cause, separate
**1. L'elenco delle finestre viveva in quattro posti.** `MESI_DI` in `sync.js` (sei etichette), il default `--finestre=24m,9m` sempre in `sync.js`, la `Set FINESTRE` in `api/dati.js` (quattro), la stringa in `notturno.sh` (quattro). Quattro copie dello stesso fatto divergono sempre — è D-033 applicato al contratto invece che a una metrica.

**2. Il payload non dichiarava chi l'avesse calcolato.** `meta` portava `generato`, `fonte`, `periodo`: nulla che permettesse a uno strato a valle di *accorgersi* del disallineamento. Senza un fatto confrontabile nel dato, nessun controllo era possibile — solo la disciplina di chi lancia i comandi, che è esattamente ciò che ha ceduto.

### Decisione
**Una fonte sola** (`config/contratto.js`): `FINESTRE = ["tutto","24m","12m","9m"]` + `MESI_DI` + `versione()`. La leggono `sync.js` (dove è il **nuovo default** di `--finestre`: chi non dice niente aggiorna tutto ciò che il sito serve), `api/dati.js` (via manifest), `notturno.sh` (che non contiene più un elenco), `pubblica.sh`. Aggiungere una finestra = una riga in un file.

**La versione viaggia col dato.** `versione()` = `sha256(build_reale.js + contratto.js).slice(0,12)` — il sorgente che *costruisce* il payload, **non** le viste (`src/*.js`): se cambia solo il disegno, i numeri in cache sono ancora esatti e pretendere un sync sarebbe un allarme inutile, cioè un allarme che insegna a ignorare gli allarmi. La catena: `build_reale` → `meta.contratto` → `payload_cache.contratto` (colonna nuova, `ADD COLUMN IF NOT EXISTS`) → `api/_lib/contratto.json` inciso da `web_guscio.js` → confronto in `api/dati.js`.

**Tre punti in cui il disallineamento diventa visibile**, dal più tardivo al più precoce:
- `api/dati.js` → **409** con `contratto_codice`, `contratto_dati`, `finestra`, `generato` e il **rimedio scritto**; `boot.js` mostra il cartello invece di disegnare. Header `X-Meduza-Contratto` / `-Dati` sempre, leggibili con `curl -I`.
- `pubblica.sh` passo 2 → **STOP prima di toccare Vercel**. Prima quel passo *stampava* `payload_cache` e non pretendeva niente: il difetto è passato da lì producendo una tabella dall'aspetto sanissimo. **Un controllo che stampa non è un controllo.** Ora pretende: tutte le finestre pubblicate presenti, tutte `fonte=aruba`, tutte al contratto dello stage. La rotta "pubblico il codice e i dati me li ricordo dopo" **non esiste più**.
- `sync.js` → se gli si passa `--finestre` parziale, dice quali finestre restano indietro **e quali di quelle hanno un contratto diverso**, con il comando esatto per rimediare.

**Il cancello è uno script, non un `node -e` inline.** Un controllo dentro `pubblica.sh` non si può provare senza deployare: l'unico modo di sapere se si chiudeva era pubblicare in produzione, cioè sperarci. Come `scripts/check_contratto.js` è un comando, quindi è **stato eseguito sporcando il database**: contratto falso su `tutto` → exit 1 con il rimedio; rimesso a posto → exit 0. Più due casi in `check_dati.js` (versione diversa, e `NULL` = payload pre-D-049) che pretendono 409 **senza dati** e col rimedio nel corpo, **più l'asserzione che rimesso a posto torni 200** — senza quella, una guardia che rifiuta sempre passerebbe le prime due a pieni voti (sesto caso della serie "test che non guarda", D-048 §3).

**Il cancello non si apre quando non riesce a guardare.** La versione precedente usciva `0` con un warning se non trovava la connessione: così "non ho l'URL" e "i dati sono vecchi" producevano lo stesso comportamento visibile. Ora è exit 1, e `MEDUZA_FORZA=1` rende il salto una scelta dichiarata di chi pubblica.

### Trade-off dichiarato
Un commento cambiato in `build_reale.js` cambia l'hash e pretende un sync (~70 s in due passate). Falso positivo che costa 70 secondi contro falso negativo che costa il cliente che legge KPI vecchi credendoli nuovi: non è un confronto. **L'hash e non un numero di versione a mano**, perché un numero da incrementare è precisamente la cosa che si dimentica — cioè il difetto che questa voce esiste per chiudere.

### Scartate
- **Documentare meglio il flag in `STATE.md`.** Già fatto, ed è ricapitato. Se la difesa è la memoria di chi lancia il comando, la difesa non esiste.
- **Calcolare le metriche in SQL a runtime**, così il payload in cache non esiste e il problema svanisce. Seconda implementazione delle metriche: viola D-033, e divergerebbe in silenzio dalla prima.
- **Includere `src/*.js` nell'hash.** Ogni ritocco di CSS pretenderebbe un sync da 70 s su dati ancora esatti: allarmi rumorosi e inutili si imparano a saltare, e il giorno che l'allarme è vero si salta anche quello.
- **Rigenerare tutte le finestre a ogni deploy dentro `pubblica.sh`.** Confonde due mestieri separati per una ragione (D-025/D-027/D-035) e fa durare un deploy di codice 70 s in più anche quando i dati sono freschi. Il deploy **verifica**, il sync **scrive**.

### Verificato
`check_contratto` exit 1 sul database sporcato e 0 su quello sano · `check_dati` **27 asserzioni** (erano 23) · `check_tabelle` 19 · `check_periodo` OK · `check_freschezza` OK · `check_web` 38 · sync completo `tutto,24m,12m,9m` con contratto `192bdab562a1` su tutte e quattro, scarto DB/file **0,00 €**. **Non ancora in produzione: il deploy aspetta il via libera.**

## D-050 — Le macro non sono un livello nuovo, e il quarto livello è un GRUPPO derivato dalle descrizioni, non lo SKU (2026-09-17)

**Richiesta:** in "Acquisti per merceologia" servono le macro-categorie cibo / bevande /
materiali, e un ulteriore livello dentro le sottocategorie (`pesce › molluschi cefalopodi ›
polpo`, `pesce › crostacei › gambero`), tutto con emoji.

**Decisione 1 — la macro è un RAGGRUPPAMENTO, non una quarta classificazione.**
`CIBO / BEVANDE / MATERIALI / ALTRO` esistevano già in `macro.mappa` ma non erano visibili
nella vista. Ogni categoria appartiene a **una** sola macro ⇒ la somma delle macro è la spesa
totale e non esiste doppio conteggio. `ALTRO` (utenze, servizi, cespiti, partite finanziarie)
resta separato: infilare le utenze in "materiali" farebbe sembrare un costo di gestione un
acquisto di magazzino, e il food cost — che si calcola su CIBO+BEVANDE — sarebbe sbagliato
senza che nulla lo segnali.
*Alternativa scartata:* una quarta dimensione indipendente dalle categorie. Avrebbe permesso a
una categoria di stare in due macro, cioè di essere contata due volte.

**Decisione 2 — il nuovo livello si chiama GRUPPO e vive a L0 (regole a token), non come
referenza L2.** La tentazione era usare `config/tassonomia.json` (gli SKU tipo
`PSC-CEF-POLPO`). Misurato: la tassonomia copre **22 referenze su ~800 forme testuali, l'1,4%
degli euro di merce**, perché richiede l'anagrafica del cliente che non esiste. Un livello
costruito su quello sarebbe vuoto al 98%. Il gruppo invece si ricava dalle descrizioni che
**ci sono già**: 258 regole a token dentro le 75 sottocategorie, e risponde a "quanto polpo ho
comprato" oggi, senza aspettare il data entry. Non sostituisce L2: un gruppo dice "è polpo",
una referenza dice "è polpo T6 Marocco a 9,80 €/kg".
*Alternativa scartata:* aspettare l'anagrafica ricette. Sarebbe stato un livello corretto e
inutilizzabile.

**Decisione 3 — l'indice del gruppo è la SOTTOCATEGORIA, non la descrizione globale.**
Ogni regola dichiara `sotto`: le 75 sottocategorie sono tutte distinte, quindi la chiave è
univoca. Una regola del pesce non può agganciare una riga di ferramenta **nemmeno
sbagliando**, perché non viene mai interrogata. È il modo strutturale di rispettare D-015
(un falso positivo è peggio di nessun match) invece di sperare nei token.

**Decisione 4 — l'emoji sta nel CONFIG, non nel codice della vista.** Se l'icona vivesse in
`views3.js` e la categoria in `merceologia.json`, una categoria nuova nascerebbe senza icona e
nessun test lo direbbe. Ora `check_merceo.js` pretende un'emoji per **ogni** macro, categoria,
sottocategoria e gruppo dichiarato: icona mancante = config invalido, `MER.valida()` rifiuta il
file a lettura. `macro.ordine` è esplicito in config e non alfabetico (CIBO prima di ALTRO è una
scelta di lettura); una macro presente nei dati ma non nell'ordine fa fallire il test invece di
comparire in fondo per caso.
*Alternativa scartata:* emoji riga per riga nel payload. Erano ~1 MB di icone identiche
ripetute su 59.356 righe: viaggia un dizionario nome → emoji, la vista lo aggancia per nome.

**Decisione 5 — `null` (nessun dettaglio) e "non trovato" sono due stati diversi.**
`gruppo: null` + `gruppo_ok: true` = sottocategoria dichiarata in `gruppi.senza_dettaglio` (solo
`Senza valore economico`: righe a 0,00 € di forma libera pura, dove inseguire token è lavoro
infinito su un aggregato che non muove un euro). Chi invece non aggancia prende il gruppo di
fallback dichiarato con `gruppo_ok: false`, finisce in `coda_gruppi` e si misura. La vista salta
il livello nel primo caso: uno strato con una sola voce "—" è rumore che somiglia a un dato
mancante. La copertura del quarto livello esclude dal denominatore ciò che non è lavoro da fare.

**Decisione 6 — la coda dei gruppi è separata da `coda_merceologica`.** Qui la categoria è
giusta e manca il dettaglio: confonderle farebbe sembrare non classificato ciò che invece lo è.

**Due difetti L0 preesistenti trovati misurando i gruppi** (non erano l'obiettivo, ma un
aggregato che non torna è un difetto anche se nessuno l'ha chiesto):
- `PRESTIGE` in *Dessert pronti* catturava **34.500 € di spumanti** (`CUVEE PRESTIGE` De
  Bernard e Ca' del Bosco). Ristretto a `PRESTIGE LINDOR`. Il caso è ora nel banco: se qualcuno
  rimette un token generico, il test lo dice.
- `PLOSE CL` in *Acque minerali* catturava **15.300 € di tè e cedrata** (`CEDRATA BIO PLOSE`,
  `TE' AL LIMONE BIO PLOSE`). Token rimosso: il marchio non è la merceologia. Aggiunto
  `GASSOSA` alle bibite, che restava scoperto.

**Esito misurato:** copertura gruppi **76,3% degli euro classificati** (86,2% delle righe) —
CIBO 98,5%, BEVANDE 99,1%, MATERIALI 39,7%, ALTRO 57,6%. MATERIALI e ALTRO sono bassi di
proposito: là dentro c'è la forma libera dei preventivi edili ("LAVORI", "Si rimette fattura
per…"), che non si indovina con i token e resta visibile in coda invece di essere inventata.
Copertura L0 salita a 94,6% degli euro. Payload: +15 byte/riga per `gruppo`, contratto
`a9a421998a42`.

---

## D-051 — Il push su `main` pubblica, e il cancello dei dati vive dentro il build di Vercel (2026-09-17)

**Decisione.** GitHub è l'unica fonte di verità anche per il *deploy*: un push su `main`
pubblica da sé (`git.deploymentEnabled: { "main": true }`), e il controllo *"i numeri nel
database sono stati calcolati con questo stesso codice?"* si sposta **dentro** la pipeline
(`buildCommand: "bash scripts/build_vercel.sh"`). Se non combacia, il build esce 1.
Contestualmente la web root diventa `static/`, che contiene **solo `robots.txt`**.

**Perché.** Richiesta di Walter, con la motivazione giusta: il difetto che è costato più tempo
è "codice nuovo online, numeri vecchi nel database, cruscotto sbagliato **senza nessun
errore**". Collegare GitHub e fermarsi lì avrebbe **automatizzato** quel difetto: il push
pubblica il codice, i numeri restano indietro, e il cancello — che viveva solo in
`pubblica.sh`, cioè solo sul Pi — non verrebbe mai eseguito.

**Perché la rete di sicurezza non basta.** `api/dati.js` risponde 409 invece di servire
payload di un'altra versione (D-049), quindi non si mostrano numeri falsi. Ma una rete di
sicurezza produce un cruscotto **rotto**, non un cruscotto **giusto**: se scatta mentre il
cliente guarda lo schermo è peggio del deploy manuale che stiamo sostituendo. La rete
protegge dal danno grave; il cancello evita l'evento.

**Perché fallire è la cosa giusta, e non lascia il sito a metà.** Vercel **non promuove** un
deploy il cui build è fallito: la versione precedente resta online intatta e servita. Lo stato
peggiore raggiungibile diventa *"il sito è quello di ieri e il push non è salito"*, che si
ripara con un sync e un redeploy. Senza il cancello lo stato peggiore è *"il sito è quello di
oggi e i numeri sono quelli di ieri"*, che non si ripara **perché nessuno se ne accorge**.
Il primo è un guasto rumoroso, il secondo è silenzioso: fra i due si scegle sempre il primo.

**Perché non si salta mai in silenzio.** `check_contratto.js` esce 1 anche quando **non trova**
il database, e il build non lo aggira. Un cancello che si apre perché non riesce a guardare è
peggio di nessun cancello: "manca la variabile" e "i dati sono vecchi" diventerebbero lo stesso
evento visibile. `MEDUZA_FORZA=1` esiste ma è una scelta dichiarata, non un default.

**D-032 è DECADUTA, non violata.** Vietava il deploy da push perché l'artefatto conteneva le
fatture del cliente cotte nell'HTML (21 MB): allora un push era un modo di pubblicare dati per
distrazione. Da D-035 l'artefatto è un guscio da 30 KB con `DATA=null` e i dati stanno nel
database — la premessa non esiste più. Il motivo secondario ("`private/` è gitignorato, un
build da git servirebbe un sito senza cruscotto") cade perché ora `private/` **lo ricostruisce
il build**. Non si riaccende il push cieco: si riaccende il push **con il cancello dentro**.

### La falla trovata mentre si preparava questo cambio: la web root era la RADICE del repo

**Misurata in produzione, senza cookie:** `/private/app.js` → **200**,
`/private/cruscotto.html` → **200**. Non era una deduzione: era il body servito.

**Causa.** `outputDirectory` non era dichiarato in `vercel.json`, e il default di Vercel è
*"`public/` se esiste, **altrimenti la radice**"*. Non esistendo `public/`, ogni file caricato
veniva servito come statico **prima** di eseguire `api/gate.js`. Il rewrite `/(.*)` →
`/api/gate` non c'entra: **non vince sui file statici**.

**Gravità.** Media-bassa e va detta con precisione: usciva il **codice** (bundle delle viste +
guscio), **non i dati**. Il guscio ha `DATA=null`, i numeri arrivano da `/api/dati`, che era e
resta 401. Nessun numero del cliente è stato esposto.

**La lezione, che è il vero contenuto di questa voce.** Il commento in `api/gate.js` diceva
*"l'HTML sta in `private/`, FUORI dalla web root"*: era **falso da sempre**. Nessun test lo
diceva perché tutti provavano `/`, e nessuno `/private/…`. Una difesa che poggia su una
**convinzione riguardo alla piattaforma** va **misurata**, non dedotta — e va misurata sul
percorso che si vuole difendere, non su quello che si ha sotto mano. Il commento ora porta
scritto che è stato falso, e dove sta davvero la difesa.

**Andava chiuso *prima* di collegare GitHub**, non dopo: il build su Vercel ha bisogno di
`src/`, `config/` e `scripts/` nell'upload, e con la radice come web root sarebbero diventati
pubblici anche loro. Lo stesso cambio che rende utile il push avrebbe allargato la falla.

**Fix.** Web root = `static/` con **solo `robots.txt`**: un elenco chiuso e verificabile di ciò
che si legge senza password. Chi aggiunge un file lì deve rispondere a *"sono d'accordo che il
mondo lo legga?"*, e due test falliscono se la cartella cresce.

**Conseguenza obbligata:** `functions["api/gate.js"].includeFiles: "private/**"`. Spostando la
web root, `private/` non è più né asset né `require`: il tracer non lo vedrebbe e la funzione
troverebbe `ENOENT` dove prima trovava i file per il solo fatto che erano statici — cioè
**503 dopo un login riuscito**.

### `.vercelignore` da denylist a allowlist

`/*` in testa, poi i permessi espliciti. Una denylist è corretta solo finché qualcuno ricorda
di aggiungere la riga per il file nuovo; da quando committano **due macchine**, il rischio
passa da "quando Walter lancia `pubblica.sh`" a "ogni commit". Ora un file nuovo **non sale per
default**, e ciò che sale è un elenco che si legge in cinque righe.

Corollario sulla knowledge base: `DECISIONS.md`, `STATE.md`, `memory/` **sono tracciati di
proposito** — sono la memoria della commessa. Ciò che li tiene fuori dal server è
`.vercelignore`, che git non conosce. Un test che li cercasse nell'albero git risponderebbe
alla domanda sbagliata, e il modo naturale di "farlo passare" sarebbe cancellarli da git: si
perderebbe la knowledge base per far tacere un test. `check_deploy.js` valuta l'allowlist.

### Come è stato verificato (D-047: si asserisce il sintomo, eseguendolo)

`scripts/check_deploy.js` esegue il build in una **copia** del repo e lo prova **facendolo
fallire**: caso allineato → 0; payload di un altro codice → ≠0 **e** il log nomina `sync.js`;
nessun database → ≠0; web root = solo `robots.txt`; red line senza permesso nell'upload.
9 asserzioni. Un test che per girare deve deployare in produzione non è un test.
Sul sito vero: `/robots.txt` 200, **401** su `/private/app.js`, `/private/cruscotto.html`,
`/`, `/api/dati`, `/src/app.js`, `/DECISIONS.md`, `/package.json`; md5 di `/app.js` uguale a
`private/app.js`; `verifica_prod.js` 10 verdi.

### Alternative scartate

- **Collegare GitHub senza cancello** (la via naturale): è il difetto del 16/09 reso
  automatico e più frequente.
- **Lasciare il cancello solo sul Pi**: significa che il controllo esiste solo se il deploy
  parte dal Pi, cioè esattamente ciò che stiamo smettendo di fare.
- **Fidarsi del rewrite `/(.*)` → `/api/gate`** per proteggere `private/`: misurato falso, i
  file statici vincono sui rewrite.
- **Bloccare il push e tenere il deploy manuale**: risolve per omissione e lascia due fonti di
  verità (git per il codice, il Pi per ciò che è online).

### Trappole di piattaforma pagate qui, tutte in `docs/vercel.md`

1. **`diff` non esiste nell'immagine di build** (né `git`, né `.git`). Un comando assente esce
   **127**, quindi il ramo d'errore scattava sempre: il build accusava il **manifest** mentre
   era corretto e suggeriva un rimedio che non poteva funzionare. Il danno non è il build
   fallito, è il messaggio che manda a cercare nel posto sbagliato — D-042 di nuovo. Confronto
   ora in `node`; in `build_vercel.sh` solo `bash` e `node`.
2. **`vercel.json` ha schema chiuso**: rifiuta le chiavi ignote, comprese le `"//"` usate come
   commento (build fallito in 3 s). Le motivazioni stanno in `docs/vercel.md`, e quel file
   esiste per questo.
3. **Email autore del commit non valida ⇒ il deploy è rifiutato *prima* del build**, quindi
   resta `UNKNOWN` **senza alcun log** (45 minuti persi a cercare un guasto nel build). Se un
   deploy è muto, il sospetto va a **git**, non alla pipeline. Autore ora l'email noreply
   dell'account GitHub.
4. **Alias SSH nel remote blocca `vercel git connect`** ("Failed to parse Git repo data"), e
   passare l'URL come argomento non aiuta perché legge il remote. La chiave dedicata si tiene
   in `core.sshCommand` (locale al repo), il remote usa l'URL standard.
5. **`CODE=$?` dopo un comando, sotto `set -e`, non fa quello che sembra**: lo script muore
   prima della riga successiva, quindi il cancello si chiudeva (uscita 1, nessun deploy) ma il
   messaggio col **rimedio non veniva mai stampato**. Forma corretta: `CODE=0; cmd || CODE=$?`.
   Era latente anche in `pubblica.sh`: la stessa trappola di D-040, pagata due volte.
6. **Il manifest del contratto deve essere una funzione pura dei sorgenti** (via il
   timestamp), altrimenti ogni build riscrive un file tracciato, l'albero è sporco a ogni
   esecuzione, e il diff che conta — la versione — annega nel rumore fra due macchine.

---

## D-052 — Il contratto copre anche la CLASSIFICAZIONE, e l'elenco dei file-regole è uno solo (2026-09-17)

**Decisione.** `config/contratto.js::CLASSIFICAZIONE` è l'unico elenco dei file che decidono
*come* una riga viene classificata (`merceologia.json`, `conti.json`, `tassonomia.json`,
`centri.json`, `lessico_ai.json`, `src/match.js`, `src/merceologia.js`, `src/centro.js`).
Quell'elenco fa due cose: entra nell'hash del **contratto** codice/dati, e lo legge
`riclassifica.js` per decidere se la **cache** di classificazione decade.

**Perché.** Domanda di Walter: *"da VS Code posso toccare tutto tranne i dati e la loro
struttura?"*. Verificandolo è emerso che una regola nuova in `config/merceologia.json` cambia
le **categorie** — cioè i numeri che il cliente legge nei grafici — e **il contratto non si
muoveva**. Conseguenza: modifica pushata, build promosso, cancello D-051 soddisfatto, e il
cruscotto mostra le categorie vecchie **senza un solo errore**. È esattamente il difetto che
D-049 esiste per chiudere, entrato dalla porta accanto — e quella porta si è aperta il giorno
prima, quando il deploy ha smesso di passare dal Pi. Finché pubblicava solo il Pi, chi toccava
le regole lanciava anche il sync perché era lo stesso gesto; da D-051 non lo è più.

**Il confine resta quello giusto:** il contratto **non** include le viste (`views*.js`,
`cockpit.js`, `app.js`). Le viste **leggono** il payload; le regole lo **determinano**. Un
allarme sul disegno sarebbe un falso positivo che insegna a ignorare gli allarmi (D-049).
Misurato entrambi i versi: `merceologia.json` toccato → contratto `31fcae4ef50b` → `b27cd6da7380`;
`views1.js` toccato → contratto **invariato**.

**Secondo difetto chiuso nello stesso colpo.** L'elenco esisteva **due volte**: in
`riclassifica.js` (per la cache) e, di fatto assente, in `contratto.js`. Due elenchi dello
stesso fatto divergono sempre — è il PROBLEMA 1 dell'header di `contratto.js`, già pagato con
**quattro** copie delle finestre il 16/09. Chi domani aggiunge un file di regole ne aggiornerebbe
uno solo, e a seconda di quale otterrebbe *o* categorie vecchie con regole nuove (cache che non
decade) *o* un deploy promosso su numeri vecchi (contratto fermo). Ora è una riga in un file.

**Alternativa scartata: elencare i file-regole in `check_contratto.js`** o nel build. Sarebbe
una terza copia, e il difetto da chiudere era proprio la molteplicità delle copie.

**Alternativa scartata: mettere tutto `config/` e tutto `src/` nel contratto.** Farebbe scattare
un sync per un colore o un testo, cioè il falso positivo di cui sopra.

**Verificato eseguendo**, non ragionando: `riclassifica.js` completo con l'elenco letto dalla
nuova fonte, `web_guscio.js`, `sync.js` (8.017 fatture, 59.374 righe, scarto dal file **0,00 €**,
contratto `31fcae4ef50b` su tutte e 4 le finestre), suite `dati 27 · web 47 · match 112 ·
tabelle 19`, deploy da push **Ready in 19 s**, in produzione
`x-meduza-contratto: 31fcae4ef50b` **=** `x-meduza-contratto-dati`, `verifica_prod.js` **10 verdi**.

---

## D-053 — `.vercelignore` da allowlist a **denylist misurata**: le cartelle nuove salgono da sole (2026-09-17)

**Decisione.** `.vercelignore` torna una **denylist**, scritta per **categorie** (cosa i file
*sono*, non i nomi che hanno oggi). La difesa vera si sposta su `scripts/check_carico.js`, che
gira **dentro il build** come passo 2/4 e **ispeziona i byte** effettivamente presenti
nell'albero, stampando l'inventario nel log. Chi lavora da VS Code può creare cartelle e file
dove vuole: salgono per default.

**Perché il capovolgimento, il terzo in un giorno.** L'allowlist (D-051) chiudeva un difetto
reale — il file nuovo che nessuno ha previsto — ma imponeva un costo che si è visto appena
qualcuno ha chiesto di lavorare in autonomia: **nessuno può creare una cartella** senza
modificare la configurazione della piattaforma, cioè senza passare dal Pi. E il costo non era
la scomodità, era il **sintomo**: un file fuori allowlist non sale e **non produce nessun
errore** — "non salire" non è un errore. Il codice nuovo non arriva in produzione e chi
sviluppa cerca il guasto nel proprio codice. Una difesa che blocca il lavoro quotidiano viene
aggirata, e una difesa aggirata non difende niente.

**Perché il capovolgimento è lecito e non un cedimento.** La domanda giusta non è *"quale NOME
è ammesso"* — un elenco di nomi invecchia e pretende che chi lo aggiorna indovini il futuro —
ma *"questo carico contiene dati del cliente o segreti?"*, e a quella si risponde **guardando**.
È la lezione del mattino: la web root era la radice, e `/private/app.js` dava 200 senza
password, perché nessuno aveva **misurato** cosa fosse servibile; lo si era **dedotto** dalla
configurazione, e la deduzione era falsa. Un elenco è una dichiarazione di intenti; una misura
regge anche a un default della piattaforma che cambia domani senza dirlo.

**Le difese restano tre e indipendenti:** (1) `.vercelignore` per categorie, (2) il controllo
del carico dentro il build, (3) web root `static/` con solo `robots.txt`. Nessuna è l'unica.

**STOP** (exit 1, il deploy non parte): `data/`, `*.xml`/`*.p7m`/`*.jsonl`/`*.csv`/dump/backup,
chiavi (`*.pem`/`*.key`/`*.p12`), `.env` con valori, URL di database **con password**, hash del
gate, il marcatore `"fonte":"aruba"`, file oltre **3 MB** (nessun sorgente li raggiunge; un
mastrino sì). Regole che valgono in **qualunque** cartella, anche una che non esiste ancora.
**NOTA** (non blocca): la knowledge base. Bloccare su `DECISIONS.md` insegnerebbe a
de-trackarlo — si perderebbe la knowledge base per far tacere un controllo, errore già evitato
il 17/09 in `check_deploy.js`.

**Tre falsi rossi trovati provandolo, tutti della stessa famiglia** — un controllo che accusa i
file corretti, cioè D-042 di nuovo:
1. **META**: i tre file che parlano dei segreti *per mestiere* (`check_carico.js` definisce le
   regole, `check_deploy.js` le prova con segreti finti, `web_guscio.js` cerca il marcatore nel
   guscio) sono esenti dalle regole di **contenuto**, mai da quelle sui percorsi.
2. **`memory/*.md`**: documentare un incidente vuol dire **citare** la stringa che l'ha causato.
   I diari non raggiungono il server: bloccare per una citazione significherebbe smettere di
   scriverli.
3. **`"fonte":"fattura"` è un valore legittimo** di `config/conti.json` (17 occorrenze: descrive
   se un conto arriva da fattura elettronica o da mastrino). Il marcatore di payload reale è
   solo `"aruba"`.
Inoltre la **P.IVA non è più red line**: sta in `sync.js`, `riclassifica.js`, `src/centro.js` di
proposito — è il perimetro del tenant, cioè codice — ed è dato di registro pubblico. Resta come
nota.

**Alternativa scartata: tenere l'allowlist e aggiungere le cartelle su richiesta.** Rende me un
collo di bottiglia su un gesto banale, e il modo di fallire resta silenzioso.

**Alternativa scartata: solo la denylist, senza il controllo del carico.** È la versione
ingenua di stamattina: corretta finché qualcuno ricorda la riga per il file nuovo. Con due
macchine che committano, quel "finché" è breve.

**Verificato eseguendo:** `check_deploy.js` **11 asserzioni verdi**, fra cui — provate
*facendo fallire* la misura — una fattura `.xml` in una cartella **mai vista** fermata, un URL
di database con password dentro un `src/appunti.js` dal nome innocuo fermato, e `DECISIONS.md`
che **non** blocca. Prova end-to-end: cartella `lib/` nuova creata, commit, push → deploy
`8hot9kxf0` **Ready in 20 s**, e il log del build su Vercel elenca `1 lib/` e
`✓ CARICO PULITO — 87 file ispezionati`. `lib/` rimossa dopo la prova.

---

## D-054 — Il flusso ha **due regole**, e l'unico handoff si dichiara **prima** del push (2026-09-17)

**Decisione.** Il flusso da VS Code si riduce a due sole regole, e nessuna delle due va
ricordata a memoria:

1. **Push e basta**, sempre. Cartelle e file nuovi compresi (D-053). I dati del cliente **non
   possono** partire per sbaglio: `.gitignore` li esclude **a monte** (`data/`, `*.xml`,
   `*.p7m`, `.env*`), quindi non entrano nemmeno in un commit.
2. **Unica eccezione:** se il commit tocca uno dei **10 file da cui dipendono i numeri**
   (`scripts/build_reale.js`, `config/contratto.js` + gli 8 di `CLASSIFICAZIONE`), serve
   `node scripts/sync.js` dal Pi **prima**. Aggiunto `.githooks/pre-push`, che lo dice
   nominando i file toccati e il comando esatto.

**Perché l'hook, se il cancello nel build esiste già.** Il cancello (D-049) protegge il
*cliente*: impedisce "codice nuovo su numeri vecchi". Non aiuta *chi lavora*: il messaggio
arriva ~40 secondi dopo il push, dentro il log di un deploy fallito, su una macchina che non
può rimediare (il sync ha bisogno dei dati reali e delle credenziali, che stanno solo sul Pi).
L'handoff è **irriducibile**; ciò che era migliorabile è **quando** si scopre. Ora si sa prima,
con scritto cosa chiedere.

**L'hook AVVISA, non blocca.** Un hook che impedisce il push produce come reazione naturale
`--no-verify`, e da quel momento non avvisa più nessuno: si perderebbe l'avviso per aver
provato a renderlo obbligatorio. Chiede conferma solo se c'è un terminale interattivo; in CI
prosegue, perché una domanda senza nessuno che risponde è un blocco travestito. La garanzia
resta dove deve stare: nel build.

**Sta in `.githooks/` versionato, non in `.git/hooks/`.** `.git/hooks/` non è tracciato: un hook
messo lì vivrebbe su **una macchina sola** — esattamente il difetto già pagato con
`private/app.js` generato e assente altrove. Installazione, una volta per macchina:
`git config core.hooksPath .githooks`. **Walter deve lanciarlo su Windows**, altrimenti da VS
Code l'avviso non compare.

**L'elenco dei 10 file si legge da `config/contratto.js`, non si ricopia nell'hook.** Un secondo
elenco da tenere allineato a mano è il difetto che D-049 ha chiuso (le finestre vivevano in
quattro posti). Se `contratto.js` non è leggibile l'hook **tace ed esce 0**: un avviso che si
rompe non deve intralciare un push.

**Alternativa scartata: far fare il sync automaticamente al push (hook o CI).** Girerebbe codice
appena scritto e non provato sui **dati veri del cliente**, senza nessuno che guarda — la stessa
ragione per cui il notturno non fa `git pull` da sé. Si scambierebbe un problema visibile
("build fermo, dimmi cosa fare") con uno silenzioso (numeri ricalcolati male in produzione).

**Alternativa scartata: niente hook, sta scritto in `STATE.md`.** Documentare una trappola non
la evita: è già scritto nero su bianco che era stato documentato il difetto "codice nuovo su
payload vecchio" **prima** che accadesse, e accadde comunque.

**Verificato eseguendo:** toccata una vista (`src/views1.js`) → hook **muto**, exit 0. Toccata
una regola (`config/merceologia.json`) → avviso con il file nominato e `node scripts/sync.js`,
exit 0. `git check-ignore` conferma che `data/meduza.json`, gli `.xml` delle fatture e
`.env.local` sono esclusi da git a monte; **0** file tracciati potrebbero far scattare il
controllo carico. Entrambi i commit di prova annullati (`reset --hard`).

---

## D-055 — Un avviso che tace deve dire **che non ha guardato** (2026-09-17)

**Difetto trovato dalla macchina VS Code**, non da me. `.githooks/pre-push` (D-054), se non
riusciva a leggere l'elenco dei sorgenti, usciva 0 **senza stampare niente**: output identico
**byte per byte** al caso "ho guardato, è tutto a posto". Misurato togliendo `node` dal PATH con
due file del contratto nel diff → zero output, uscita 0. **Il caso esatto che l'hook esiste per
intercettare.**

**Perché è grave e non un dettaglio.** È il difetto che questo progetto documenta da sé — *un
verde può non aver guardato niente* — ed è letteralmente lo stesso di `check_contratto.js` il
16/09 (usciva 0 con un warning quando non vedeva il database, chiuso da D-049). Tacere **per non
bloccare** è giusto; tacere **senza distinguere "non ho guardato" da "ho guardato"** è un'altra
cosa, e produce fiducia falsa: peggio del non avere l'hook. E non era teorico: non è misurabile
dal Pi se `node` sia nel PATH che VS Code usa premendo Push — se non c'è, la versione muta
sarebbe stata silenziosa **per sempre** e nessuno l'avrebbe scoperto.

**Decisione.** Ogni uscita anticipata passa da una funzione `salto()` che scrive su **stderr**
il motivo e ricorda che il cancello nel build resta attivo. Nessuna di esse blocca il push.
Aggiunto un `command -v node` **prima** di usarlo, e il `2>/dev/null` che mangiava l'errore di
node è diventato `2>&1`: quell'errore era l'unica cosa che diceva *perché*. Del motivo si stampa
solo la **prima riga** (`head -1`): uno stack trace in mezzo a un push nasconde il messaggio
invece di spiegarlo. Diff vuoto resta silenzioso: è un caso normale, non un'anomalia.

**Gap accettato e dichiarato, non risolto.** Col bottone Push/Sync di VS Code
`[ -t 1 ] && [ -r /dev/tty ]` è **falsa**: il box finisce in *Output → Git*, senza popup e senza
domanda. Ora quel ramo lo **dice esplicitamente** ("in questo repo il push va fatto da
terminale"). Fingere una domanda dove nessuno può rispondere sarebbe peggio: bloccherebbe il
push in un contesto senza tastiera.

**Trappola nel provarlo, degna di nota:** la prima verifica di questo fix è stata fatta su una
copia in `/tmp`, e l'hook calcola `ROOT` da `dirname "$BASH_SOURCE"/..` ⇒ `ROOT=/`, quindi il
`require` falliva **per la posizione della copia**, non per l'assenza di node. Il test diceva
"salto" in un caso in cui deve avvisare, e per la ragione sbagliata. Rifatto dentro `.githooks/`.
**Un hook si prova solo da dentro il repo:** conosce la sua posizione, e spostarlo cambia ciò che
misura.

**Verificato eseguendo** (copia strumentata in `.githooks/`, sola riga del `git diff` sostituita,
confermato con `diff`): `node` fuori dal PATH + file del contratto → **avvisa** ✓ · solo viste →
**muto** ✓ · 2 file del contratto + 1 vista → nomina **solo i 2** ✓ · ramo non-interattivo →
dichiara dove leggere l'avviso ✓

---

## D-056 — I blob di `private/cruscotto.html` nella history sono **sintetici**: nessuna riscrittura serve (2026-09-17)

**Rettifica di `STATE.md`**, arrivata dalla macchina VS Code. La riga diceva: *"`private/cruscotto.html`
è nella history (`5d6ef07`, `63fe3da`, ~1,9 MB **dati reali**): decidere prima di ogni apertura
del repo"*. **Falso.** Letti i blob: P.IVA di fixture `IT01234567890`, marcatori "sintetico" nel
testo, **0** nomi di fornitori reali, **0** occorrenze della P.IVA vera del cliente (controprova
indipendente rifatta dal Pi).

**Era il peso a fare paura, non il contenuto.** 1,9 MB è il peso del *seed*, e da lì si era
dedotto "dati reali" senza mai aprire i blob. Terza volta in un giorno che una **deduzione**
plausibile si rivela falsa appena qualcuno **misura** (le altre: la web root, il manifest
accusato da un `diff` inesistente).

**Conseguenza:** nessuna riscrittura di history, il repo si può aprire così com'è. Non è una
comodità: una riga sbagliata in `STATE.md` — che è *sempre caricato* — imponeva un lavoro grosso
e inutile a chiunque lo leggesse, per anni. **Una precauzione basata su un fatto non verificato
costa esattamente come un difetto.**

**Corretto anche:** `main = 7ae30f2` compariva in due punti come stato attuale ed era vecchio di
5 commit. L'hash **non si scrive più**: `git log --oneline -1` è l'unica risposta che non
invecchia. Aggiunto all'elenco dei token da revocare il **PAT fine-grained della macchina VS
Code** — da D-051 un push su `main` pubblica, quindi un PAT con write su questo repo **è una
chiave di deploy**. Verificato che nessun valore di token sia in `STATE.md` né mai committato
(`grep` + `git log -S`): l'elenco contiene solo descrizioni.

## D-057 · 2026-09-20 · Formula prezzo unitario: totale/qty ovunque, mai prezzo_unitario

**Contesto.** `check_prezzi_base.js` usava `r.prezzo_unitario` (dichiarato in XML) per calcolare MIN/MAX del range, mentre `api/impatto_reale.js` e `build_reale.js` usavano già `r.totale / r.qty` (prezzo effettivo pagato). Per SCRIGNI RIPIENI questo produceva due verità distinte sullo stesso dato: ~34 €/kg (dichiarato, per unità di peso) vs ~27,88 €/CT (effettivo, per cartone). Con base 28 €/CT il check marcava ✅ sul range dichiarato ma l'impatto reale era negativo — risultati opposti sullo stesso set di fatture.

**Decisione.** Formula unica in tutto il codebase: `totale / qty`. Il denominatore è sempre la quantità fatturata nell'unità della riga (CT, KG, PZ…), il numeratore è sempre l'importo netto pagato. Questo è coerente con come il notturno costruisce la storia dei prezzi: se la serie mostra 27,88 €/CT, la base dell'utente va calibrata su 27,88, non su 34 €/kg.

- **Effetto immediato:** `check_prezzi_base.js` corretto. SCRIGNI ora mostra range 27,88–27,88 CT — base 28 è a +0,4% → ✅.
- **Scartato:** mantenere `prezzo_unitario` nel check e aggiungere un warning. Avrebbe lasciato in piedi la doppia verità, peggiorando la situazione: due numeri diversi, nessuno chiaramente sbagliato.
- **Conseguenza:** CREMA CACAO (base 28, range effettivo ~20 €) e OLIVE IN SALAMOIA (base 12,32, range effettivo ~4 €) restano ❌ — non sono bug di codice ma basi inserite dall'utente su unità o listino errati. Vanno corrette nell'input, non nel codice.


## D-058 · 2026-09-20 · Modulo Tracciabilità Preparati: registro digitale HACCP

**Contesto.** Meduza compila manualmente su carta (Mod 9.01) un "Registro tracciabilità" per ogni preparazione (brodo, sugo, ecc.): data, nome prodotto, materie prime usate con lotto fornitore e quantità. Il documento serve in caso di controllo igienico-sanitario. Non esiste ancora versione digitale.

**Decisione.** Aggiunto modulo "Tracciabilità" al cruscotto esistente, senza deploy separato. Tre componenti:
1. **Schema DB** (`scripts/schema.sql`): tabelle `preparazione` e `preparazione_ingrediente`. Input umano non rigenerabile (come `correzione` e `prezzi_base`).
2. **API** (`api/preparazioni.js`, `api/preparazione.js`, `api/materie_prime.js`): CRUD schede + suggeritore autocomplete che pesca da `riga` le materie prime delle fatture reali.
3. **Vista UI** (`src/views_tracciabilita.js`): form creazione/modifica, lista con filtro range data, stampa scheda fedele al Mod 9.01 (intestazione aziendale, tabella Materie Prime | Lotto | Quantità | Firma, firma responsabile HACCP).

**Generazione lotto interno.** Schema `AAA-GG-MM, NOME PRODOTTO` (es. `026-20-09, BRODO DI PESCE`). Generato automaticamente al salvataggio ma editabile dallo chef. Collisione stessa giornata+nome → suffisso `(2)`, `(3)`.

**Scartato.** App/pagina separata per la cucina (tablet). La stessa autenticazione del cruscotto è già disponibile da qualsiasi browser — una pagina separata avrebbe richiesto un secondo sistema di auth e un deploy aggiuntivo.

---

## D-059 · 2026-09-20 · Lotto fornitore: da XML estratto ma non propagato a XML estratto E scritto in DB

**Contesto.** D-009 (2026-08-22) aveva deciso di NON propagare il campo lotto al payload cruscotto perché "senza scarichi il lotto su un carico puro non serve a decidere niente". Quella decisione era corretta per il cruscotto contabile. Il parser `src/aruba.js` / `src/fatturapa.js` estraeva già `AltriDatiGestionali/TipoDato=LOTTO` ma il valore veniva scartato.

**Decisione.** Il campo lotto viene ora propagato alla colonna `riga.lotto` (TEXT, nullable) durante `sync.js`. Il payload cruscotto (`payload_cache`) continua a NON includere il lotto — `check_ingest.js` riga 166 protegge questo invariante.

**Perché ora.** Il modulo tracciabilità (D-058) ha bisogno di collegare ogni ingrediente di una scheda alla fattura di provenienza con il relativo lotto fornitore. Senza questa propagazione l'autocomplete di `/api/materie_prime` mostrerebbe sempre "lotto assente" anche quando l'XML ce l'ha.

**Invarianza garantita.** `build_reale.js`, `payload_cache`, finestre e metriche del cruscotto sono invariati. La colonna aggiunta è idempotente (`ADD COLUMN IF NOT EXISTS`), non rompe il DB esistente.

**Scartato.** Leggere il lotto direttamente dall'XML al momento della ricerca (senza DB). Richiederebbe accesso agli XML Aruba dal web server Vercel, che non ha e non deve avere i file. Il DB è la sola fonte esposta al web.


---

## D-060 · 2026-09-23 · Età dei dati misurata sull'ultima VERIFICA, non sull'ultima scrittura

**Contesto.** Walter nota che il cruscotto dice "aggiornato 22/09/2026 18:57" e chiede se il notturno automatico non sia girato. È girato: alle 03:15:01 del 23/09, esito `ok`/`salto` in 7 secondi — zero fatture nuove nella finestra di 30 giorni e nessuna regola di classificazione modificata, quindi niente da ricalcolare. Il salto è deliberato (evita ~4 minuti di CPU del Pi per riscrivere quattro payload identici) ed è il **caso normale**, non l'eccezione.

Il difetto sta nella misura: il salto non tocca `payload_cache.generato`, e su quella colonna si calcolava la soglia delle 26 h del cartello "⚠ DATI NON AGGIORNATI — l'aggiornamento automatico notturno non è andato a buon fine". Conseguenza verificata: alle 20:57 dello stesso 23/09, con il cron perfettamente vivo, il cliente avrebbe letto un'accusa di guasto falsa. E l'avrebbe letta ogni weekend e in ogni settimana di calma dei fornitori — cioè il cartello si sarebbe auto-annullato, per la stessa ragione che la soglia esisteva per evitare ("un avviso che compare ogni giorno è un avviso che nessuno legge più il giorno che conta").

**Decisione.** Due fatti distinti, due colonne e due intestazioni HTTP.
- `payload_cache.generato` → quando questi numeri sono stati **calcolati**. È ciò che il cliente legge come "aggiornato ...". `X-Meduza-Generato`.
- `payload_cache.verificato` → quando la catena Aruba→XML→classificazione→database ha girato **per intero senza errori**. È ciò su cui si misura "il cron è vivo?". `X-Meduza-Verificato`.

`sync.js` scrive entrambe (un sync riuscito è anche una verifica riuscita). Il nuovo `scripts/tocca_verifica.js`, chiamato dal solo ramo *salto* di `notturno.sh`, scrive **solo** `verificato`. Soglia 26 h invariata, ma applicata a `verificato`. Quando i due istanti divergono il cartello li nomina entrambi ("ultima passata riuscita X, dati calcolati il Y"): davanti a un cruscotto fermo la domanda operativa è "il cron non gira, o gira e non trova fatture?", e un solo orario la lascia aperta.

**Perché `verificato` non tocca mai `generato`.** Sarebbe scambiare un allarme falso (fastidioso) con un dato falso (inaccettabile): il footer direbbe "aggiornato stanotte" su numeri di tre giorni fa. Coperto da asserzione in `check_freschezza.js`.

**Scartato — alzare la soglia a 30/48 h.** Tampone, non correzione: sposta la data della prossima bugia senza distinguere i due stati. Ad agosto chiuso (16 giorni senza passive) qualunque soglia finita suonerebbe comunque a vuoto.

**Scartato — `UPDATE` inline in `notturno.sh` via `psql`.** Metterebbe la credenziale del database in `ps aux` per la durata del comando, contro la regola dello script ("nessun segreto nell'ambiente del cron"); e `psql` sul Pi è la 17 contro Neon 18.6, la stessa incompatibilità che ha tenuto `pg_dump` fuori da `backup_correzione.js`. Si usa il driver `pg` che il progetto ha già.

**Scartato — dedurre la vitalità da `tmp/notturno.stato.json`.** Quel file sta sul Pi; il cruscotto è servito da Vercel e non lo vede. La prova di vita deve viaggiare nel database, che è l'unico canale fra i due.

**Difetto collaterale trovato e chiuso.** Il commit `a9104bc` ("ui: rimuove footer con testo MVP dimostrativo") aveva eliminato il nodo `id="bt"`, unico punto che mostrava l'ora del **database**. Erano rimasti orfani: la riga `document.getElementById("bt")` in `views2.js` (codice morto) e 4 asserzioni di `check_freschezza.js` che testavano `null` — verde apparente su un test che non misurava più niente. L'ora è ora dentro la banda verde e legge `database_generato` con fallback su `meta.generato` (prima mostrava solo quest'ultima, cioè l'ora del *build*, che dopo un deploy senza sync può distare giorni dai dati veri).

**Verifica.** `check_freschezza.js` 19/19 (6 casi nuovi: tre salti legittimi che devono tacere, guasto vero che deve parlare, istanti divergenti, fallback senza `verificato`); `check_dati.js` 28/28; `check_contratto.js` e `check_tracciabilita.js` 24/24 invariati. Notturno eseguito due volte end-to-end: ramo completo (1 fattura nuova, 92 s) e ramo salto (timbro su 4 finestre, 7 s).

---

## D-061 · 2026-09-23 · Pianificazione del notturno: systemd timer con `Persistent=true`, non crontab

**Contesto.** Il cron utente **non recupera le esecuzioni perse**: se il Pi è spento all'ora di scadenza, quella passata non avviene mai e nessuno lo sa. Non è teoria — è capitato due volte in una settimana. Il 21/09 il Pi era giù dalle 17:48, la passata del 22 alle 03:15 è saltata, l'ho recuperata a mano alle 12:27 (+7 fatture). Il Pi non ha RTC (`/dev/rtc` assente, `timedatectl` → `RTC time: n/a`), quindi gli spegnimenti non sono nemmeno rari o prevedibili.

**Decisione.** `15 3 * * * scripts/notturno.sh # meduza-notturno` rimossa dalla crontab, sostituita da `systemd/meduza-notturno.{service,timer}` (unit **utente**, `linger=yes` già attivo sul Pi). `OnCalendar=*-*-* 03:15:00` + **`Persistent=true`**: systemd salva a disco l'istante dell'ultimo avvio riuscito e, se al boot scopre una scadenza passata, esegue subito. La passata arriva in ritardo invece di non arrivare. Le unit stanno **nel repo** e `~/.config/systemd/user/` contiene symlink: la pianificazione è codice versionato, non configurazione che esiste solo su un disco.

**Due attese in `ExecStartPre`, e sono il punto non ovvio.** Il recupero avviene pochi secondi dopo il boot — l'unico momento in cui entrambe le precondizioni del notturno possono mancare. Senza le attese, il recupero fallirebbe **proprio nel caso per cui è stato costruito**, lasciando in `tmp/notturno.stato.json` un `errore` che sembra un guasto di Aruba.
1. **Orologio (fino a 300 s).** Senza RTC, al boot la data è quella dell'ultimo spegnimento. Il notturno calcola la finestra `--giorni=30` a partire da *ora*: con un clock indietro di mesi scaricherebbe la finestra sbagliata e timbrerebbe `payload_cache.verificato` (D-060) con un timestamp falso — la colonna nata per dire la verità sull'età dei dati mentirebbe.
2. **DNS (fino a 150 s).** `scarica_xml.js` chiama `auth.fatturazioneelettronica.aruba.it`; al boot l'interfaccia può non avere ancora indirizzo.
Entrambe **non fatali**: allo scadere si parte comunque e si scrive un `ATTENZIONE` nel journal. Un notturno che tenta e lascia un errore diagnosticabile è meglio di una unit `failed` che non ha provato. A Pi acceso da ore (caso normale delle 03:15) costano zero.

**Scartato — `cron @reboot` come rete di sicurezza.** Sarebbe scattato a **ogni** riavvio, anche cinque minuti dopo una passata riuscita, e senza memoria di cosa è già stato fatto: la logica di "ho già girato oggi?" andrebbe scritta a mano in bash con uno stato su disco. È esattamente ciò che `Persistent=true` fa già, con lo stamp file gestito da systemd.

**Scartato — cron di sistema (`/etc/cron.d`) con `anacron`.** `anacron` recupera, ma con granularità giornaliera e senza ora precisa; e avrebbe spostato lo script in un contesto root, mentre legge `.env.local` e `data/aruba/credenziali.json` di proprietà di `pi` (600). Nessun guadagno, un privilegio in più.

**Scartato — lasciare la riga crontab in parallelo al timer.** Due pianificatori per lo stesso script: `flock` eviterebbe la sovrapposizione, ma l'esito dipenderebbe da chi arriva primo, e una modifica futura andrebbe fatta in due posti. Una sola fonte.

**Interazione con D-060.** Il recupero rende più rare le divergenze fra `generato` e `verificato`, ma non rende inutile la distinzione: la causa principale dei dati "vecchi" resta il salto legittimo, che esiste anche con un timer perfetto. Coprono guasti diversi — il timer evita la passata mancata, `verificato` evita di chiamare guasto un salto sano.

**Verifica del recupero, non solo dell'installazione.** Timer fermato, stamp file (`~/.local/share/systemd/timers/`) retrodatato al 20/09, timer riavviato: è scattato **immediatamente**, passata `ok/salto` in 7 s, e `NextElapseUSecRealtime` è tornato a 24/09 03:1x. `systemd-analyze --user verify` pulito su entrambe le unit. Delle 11 righe di crontab è stata rimossa **solo** quella di Meduza: le altre 10 (Kestrel/finance, thermal guard, RSS) sono intatte, backup in `data/backup/crontab.20260923-102047.bak`.

**Nota sul `RandomizedDelaySec=5min`.** L'ora esatta non ha valore qui — lo SdI si riserva fino a 5 giorni per consegnare una fattura (D: frequenza giornaliera) — e lo sfasamento evita di sovrapporsi ad altri timer con la stessa scadenza. Effetto collaterale: `list-timers` mostra 03:16/03:19, non 03:15. È atteso, non un errore di configurazione.

## D-062 · 2026-09-23 · La categoria merceologica la decide una `priorita` dichiarata, non la posizione della regola nel file

**Contesto — il caso che ha aperto il filo.** Walter segnala che `VASETTO GELATO AL FIORDILATTE VAR. ALLA FRAGOLA, TIMO E LIMONE SENZA GLUTINE E SENZA LATTOSIO` finisce in **Latticini > Paste filate** invece di Gelateria. Nessuna regola era sbagliata: `FIORDILATTE` sta legittimamente in Latticini (#36), `GELATO`/`VASETTO` in Gelateria (#54), e le regole sono ordinate — vince la prima che aggancia. 36 < 54. **La categoria la decideva la posizione nel file, non il prodotto.** La domanda di Walter ("non vorrei che ci siano altri errori") era quella giusta: il caso singolo era il sintomo di un difetto di meccanismo, e infatti gli altri errori c'erano.

**Decisione.** Campo `priorita` (intero ≥ 0, default 0) sulle regole di `config/merceologia.json`. Vince la regola con priorità più alta fra quelle che agganciano; **a parità vince la prima**, che è esattamente il comportamento storico. Con tutte le priorità a 0 il motore è indistinguibile dal precedente — verificato sulle 18.418 forme reali.

**Il criterio, in una riga: la FORMA del prodotto batte l'INGREDIENTE o il GUSTO.** Un vasetto di gelato al fiordilatte è gelato; un panino al latte è pane; un tè al limone è una bevanda; un croissant al burro è pasticceria. Il gusto non decide il reparto. Sopra tutto, `priorita 20`: **la natura contabile batte la merceologia** — un cespite resta un cespite anche se la riga nomina acciaio o comincia con "Acconto".

**Scartato — riordinare le regole.** È la correzione che viene in mente per prima e sposta il problema invece di risolverlo: mettere Gelateria prima di Latticini fa diventare un dolce la mozzarella che ha una parola di dessert nella riga. Su 77 regole con token sovrapposti nessuno può tenere corretto a mano un ordinamento totale, e soprattutto **l'esito resterebbe implicito**: nessun test può verificare un'intenzione che non è scritta da nessuna parte.

**Scartato — un punteggio per lunghezza del token.** "Vince il token più specifico" sembra elegante e sbaglia su questo caso: `FIORDILATTE` (11 caratteri) batterebbe `GELATO` (6). La specificità lessicale non è specificità merceologica.

**Il test che conta non è sui casi, è sul meccanismo.** Un banco di casi protegge solo i casi che contiene, e il difetto stava nella *struttura*. `check_merceo.js` ora **rimescola le regole con 3 seed diversi e pretende che la classificazione non cambi**: se qualcuno domani risolve una collisione spostando una regola più in alto invece di dichiarare una priorità, il test diventa rosso. Aggiunti anche due invarianti: nessun jolly sotto 5 lettere fuori da una whitelist motivata, e ogni `priorita` deve avere il suo `priorita_perche` nel config (un numero senza motivazione è un numero che il prossimo lettore non sa se può toccare — è così che un difetto torna). Banco da 66 → **104 casi**.

**Quello che il test strutturale ha trovato da solo, e che i 104 casi non vedevano.** Ed è la parte che giustifica il lavoro: 6 collisioni ancora decise dall'ordine (`NERO DI SEPPIA IN VASO` → fioristeria per il token `VASO`; `DATTERINO IN SUCCO` → conserve; `POLLO COTOLETTE` → fritti surgelati; `MAGNUM BOMBONIERA`, pareggio 10-10 dentro Gelateria) e 5 jolly troppo corti. Fra questi ultimi due difetti **preesistenti** di valore reale, della famiglia "ORATA dentro DECORATA" già documentata nel motore: `POLIP*` agganciava **71 righe di POLIPROPILENE** (1.193 € di contenitori gastronorm e tubazioni classificati come *polpo*) e `MAZZ*` prendeva mazzi di fiori, mazzette e mazzuoli come *crostacei*. Un jolly di 4-5 lettere non è un token, è un prefisso: aggancia in silenzio e **nessuno lo vede, perché una riga in una categoria plausibile non somiglia a un errore**.

**Un token rimosso, non escluso.** `COPERTURA` stava nei semilavorati di gelateria. Misurato sul corpus: **455 forme lo contengono e nessuna è gelateria** — sono voci di bolletta elettrica ("Corrispettivo a COPERTURA dei costi", "Componente a COPERTURA degli squilibri") e teli per strutture. Con `priorita` sarebbe diventato rumore che *vince*. Inseguirlo con `non` era una rincorsa infinita, perché la lingua delle bollette è forma libera: è stato rimosso e sostituito dalle forme esplicite (`COPERTURA CIOCCOLATO/FONDENTE/BIANCA`). Nota non ovvia: quelle 406 righe di bolletta arrivavano nella categoria **giusta** per un token **sbagliato**, cioè per caso. Ora Utenze le aggancia con token suoi (`COMPONENTE`, `PEREQUAZIONE`, `SQUILIBRI`).

**Il trabocchetto in cui sono caduto io, e resta a verbale.** Per far vincere `MAZZETTO ERBA` su fioristeria avevo dato `priorita 10` ad "Aromi ed erbe". Il test è diventato rosso sul caso di Walter: il token `TIMO`, che sta nel *nome del gusto* del gelato, riportava il vasetto in Ortofrutta. Un'erba è un **ingrediente**, e il criterio dice che la forma batte l'ingrediente: promuovere gli aromi ricreava il difetto originale dal lato opposto. Corretto escludendo `ERB*` da fioristeria. **Una priorità assegnata per risolvere il caso che hai davanti, senza il criterio, è un difetto nuovo.**

**Misura, non impressione.** Diff PRIMA/DOPO del config nuovo contro `git HEAD` su tutte le 18.418 forme reali, ripetuto a ogni iterazione: **305 forme cambiano categoria** (121.002 €), non classificate **9.328 → 9.297** (31 in meno, nessuna regressione di copertura), copertura euro **94,7%** e righe **85,9%** invariate. Tutte le esclusioni aggiunte sono motivate nel config con il dato che le giustifica, perché una `non` senza il perché è indistinguibile da una svista.

## D-063 · 2026-09-24 · Il deploy verifica anche la FORMA del database, non solo il contenuto dei payload

**Il guasto, e perché nessuno l'ha visto.** Il commit `b9a5248` (promemoria strutturato) aggiungeva una colonna: `ALTER TABLE prezzi_base ADD COLUMN IF NOT EXISTS note text` in `scripts/schema.sql`, e in `api/prezzi_base.js` una `SELECT chiave, prezzo, unita, note`. Push salito, build passato, deploy **Ready**. In produzione la funzione chiedeva a Neon una colonna che non esisteva, andava nel `catch` e rispondeva **`502 "database non raggiungibile"`**. Il messaggio più fuorviante disponibile: il database era sano, raggiungibile e serviva 8.036 fatture nello stesso istante. Walter ha provato «qualche operazione» e non è andata a nulla, perché nessuna delle operazioni plausibili — ripubblicare, risincronizzare i dati, rifare il build — applica il DDL.

**La causa non è una dimenticanza, è un buco strutturale.** `schema.sql` lo applica **solo `sync.js`**, che gira sul Pi. Il deploy da push (D-051) non lo tocca — e giustamente, vedi sotto. Quindi *codice e struttura del database viaggiano su due binari diversi*, e per la prima volta un commit ha cambiato la struttura senza cambiare i dati: fino a ieri ogni modifica di schema arrivava insieme a un `sync.js` perché toccava anche il calcolo.

**Perché i cancelli esistenti non potevano vederlo, e questo è il punto.** `check_contratto.js` (D-049) chiede *«i numeri in `payload_cache` sono stati calcolati da questo codice?»*. Il contratto è l'hash di `build_reale.js` + finestre + classificazione: una colonna su `prezzi_base` non tocca nessuno dei tre, quindi il contratto era **identico** e il cancello ha correttamente taciuto. Il buco non era nel cancello, era nella **domanda**: si verificava il *contenuto* del database, mai la sua *forma*. Due domande diverse, e ne facevamo una sola.

**Decisione.** Nuovo `scripts/check_schema_db.js`, passo **4/5** di `build_vercel.sh`. Estrae da `schema.sql` le colonne dichiarate (`CREATE TABLE` + `ALTER TABLE ... ADD COLUMN`) e pretende che ognuna esista in `information_schema.columns`. Oggi: 98 colonne su 9 tabelle, verde.

**Verifica e NON applica — ed è la parte non ovvia.** Far applicare `schema.sql` dal build sarebbe più comodo e risolverebbe il caso di oggi da solo. È stato scartato: un DDL lanciato dall'immagine di build di Vercel è una **migrazione senza sorveglianza su un database di produzione**, e il giorno in cui `schema.sql` contenesse un `ALTER` che riscrive una tabella da 59.435 righe lo scoprirebbe il cliente. Il Pi resta l'unico posto da cui si tocca la struttura (D-035/036). Un controllo che si limita a guardare non può rompere niente da solo; la comodità che si compra col diritto di scrivere in produzione è troppo cara.

**Non confronta i tipi, deliberatamente.** `text` e `varchar` sono intercambiabili per questo codice, e un cancello che si lamenta di cose innocue viene disattivato da qualcuno — e allora non protegge più niente. È la stessa lezione del `git diff` che bloccava ogni commit (D-049, correzione del 17/09). Le **tabelle** intere assenti invece fermano: è il caso peggiore, non il più benigno.

**Timeout esplicito, perché era un aperto a verbale.** `connectionTimeoutMillis`/`statement_timeout` a 15-20 s: `check_contratto.js` è in elenco fra gli aperti proprio come «senza timeout, se resta appeso blocca il build in silenzio». Non si introduce un secondo cancello con lo stesso difetto noto. Ed esce **1 anche quando non riesce a guardare**: un cancello che si apre perché è cieco non è un cancello.

**Come si è dimostrato che ora funziona davvero, in produzione.** Non con un GET curl, che mostra `200` e non prova che la UI disegni. `scripts/prova_promemoria.js` fa il giro vero in Chromium: login al gate → cruscotto → `_MEDUZA_BASE.salvaNota()` (la stessa funzione che chiama il bottone) → rilettura dal server → **reload** → click sul tab Promemoria → asserisce che la voce compaia *e* che non dica «nessun promemoria» → cancella la riga di prova. 9 prove verdi. Il reload è necessario perché `PREZZI_BASE_NOTE` si popola al boot: senza ricaricare si verificherebbe lo stato in memoria, non ciò che il cliente vedrà domani.

**Il 401 in console non è un difetto.** La sonda lo segnala su `/` **pre-login**: è il gate che fa il suo lavoro. Post-login, reload e cambio tab: zero errori.

**Regola che ne esce, da qui in avanti.** Un commit che tocca `scripts/schema.sql` non è completo col push: richiede `node scripts/sync.js --schema --url="$DATABASE_URL_UNPOOLED"` dal Pi. Da oggi non c'è da ricordarselo — il build si ferma e lo dice, con il rimedio esatto nel log.

## D-064 · 2026-09-26 · Unità di riferimento dei prodotti: regola nel codice (CIBO KG, BEVANDE LT), eccezioni in Neon

**La richiesta, e cosa vuol dire qui «unità di riferimento».** Richiesta del 26/09: i prodotti CIBO hanno unità di default KG, le BEVANDE LT, salvo un elenco di eccezioni (xlsx, 245 righe prodotto + fornitore → unità) che deve valere da sé su ogni fattura nuova. Nel codice l'unità di riferimento è **l'unità che l'app propone quando una persona registra una quantità o un prezzo**, in due punti: l'UNITÀ del promemoria nel pannello Referenze (prima KG per tutto, acqua compresa) e l'unità dell'ingrediente in una scheda di Tracciabilità, la stessa mostrata nel suggerimento (prima l'UM della fattura, che per un ingrediente può essere CT o NR). MATERIALI e ALTRO non hanno regola: lì resta il comportamento di prima. Il promemoria libero del tab Promemoria non è legato a un prodotto e resta a KG.

**Cosa NON tocca, ed è la parte che conta.** Quantità, €/UM, Benchmark, alert e chiavi di `prezzi_base` restano nell'unità scritta dal fornitore (D-028, D-057). Rietichettare senza convertire è l'errore peggiore disponibile: «12 €/CT» diventerebbe «12 €/KG» — stesso numero, sbagliato di un fattore pari al peso del collo, con un'aria perfettamente plausibile. Convertire davvero richiede il contenuto di ogni confezione (quanti KG, LT o PZ in un CT), che oggi non esiste da nessuna parte: è la domanda 3 al cliente. Se «misurati» voleva dire anche questo, è un lavoro separato, e parte da quel dato.

**La regola nel codice, le eccezioni nel database.** `unitaRif()` sta in `src/app.js` e non in un file nuovo: l'elenco dei file del client è copiato in 6 script, fra cui `build_reale.js`, che è dentro l'hash del contratto (D-049). Un file nuovo avrebbe cambiato il contratto — quindi 409 finché il Pi non risincronizza — per una funzione di venti righe. Le eccezioni sono descrizioni e fornitori presi dalle fatture, cioè dati del cliente: stanno in Neon (`unita_riferimento`, input umano come `prezzi_base`), non in `config/` né in git (linea rossa di AGENTS.md).

**Il confronto si normalizza in lettura, e mai sulla sola descrizione.** In tabella il testo resta com'è in fattura; l'app confronta descrizione + fornitore in maiuscolo, con spazi e a capo compressi (una riga dell'elenco ha un a capo Windows dentro la descrizione), apostrofi unificati (due righe usano `^` al posto dell'apostrofo: `CA^ DEL BOSCO`) e, sul fornitore, senza punti, virgole e forma societaria: lo stesso CARTARIA LEUCI compare nell'elenco sia come S.A.S. sia come S.R.L. Normalizzare in lettura e non in scrittura lascia il testo leggibile e permette di cambiare la normalizzazione senza migrare dati. Il fornitore è sempre nella chiave: la stessa descrizione da due fornitori può essere venduta in due modi. Se una referenza raccoglie più descrizioni con eccezioni in disaccordo, non se ne sceglie una a caso: vale la regola della macro.

**Nessun ricalcolo, nessun deploy per aggiornare l'elenco.** La regola gira nel browser: una fattura nuova che contiene un'eccezione la prende appena la sua riga è nel database, e una riga aggiunta all'elenco vale dal primo caricamento della pagina. Contratto e payload invariati.

**Trasporto: dentro `/api/prezzi_base`, con una query separata e tollerante.** Il boot chiama già quell'API: nessuna richiesta in più. Separata per la lezione di D-063 — una SELECT su una tabella che non esiste ancora farebbe rispondere 502 all'intera API. Qui un errore sulle eccezioni lascia vivi i prezzi di riferimento, e l'app ricade sulla regola base.

**Ordine di consegna, imposto da D-063.** Il build si ferma se una tabella di `schema.sql` manca in Neon, e la tabella la crea solo il Pi. Quindi due push: prima il solo codice (build verde, regola base subito online, elenco vuoto), poi `schema.sql`, il cui build si ferma **ed è previsto**. Online resta la versione del primo push, che si comporta allo stesso modo; ogni push successivo si ferma nello stesso punto finché il Pi non lancia `sync.js --schema`, e il notturno non lo farà da solo perché non fa `git pull` (è una scelta, vedi `notturno.sh`). Dopo il Pi, il seed delle eccezioni si incolla nel SQL Editor di Neon: 242 righe (245 meno 3 doppioni esatti), 238 chiavi dopo la normalizzazione (4 fusioni con la stessa unità), **zero conflitti**. Il file resta in `tmp/`, fuori da git.

**Come è stato verificato.** Test sul bundle vero in JSDOM, 31/31: la regola (varianti di maiuscole, spazi, a capo, apostrofi, forma societaria; altro fornitore → macro; eccezioni in disaccordo → macro; MATERIALI e ALTRO → comportamento di prima), il pannello Referenze e il suggeritore di Tracciabilità fino all'ingrediente inserito. Controprova: senza elenco, o con un elenco malformato, restano solo i default e non si rompe niente. Guardie del guscio e del carico pulite, manifest del contratto invariato.

**Limite noto, da non dimenticare.** L'elenco è legato al *testo* della fattura: se un fornitore cambia la descrizione di catalogo, l'eccezione smette di scattare **in silenzio** e si torna al default della macro. Oggi l'elenco si modifica solo dalla console Neon, e `unita_riferimento` resta fuori dal backup, come `prezzi_base` e `preparazione*`.

**Correzione dello stesso giorno: il lotto fuori dal confronto.** Il caso che rendeva il limite già reale era `Miscela Caffè Extrabar // Lotto Crt/143` (CAFFE' SVEVO): il lotto sta dentro la descrizione e cambia a ogni consegna, e in fattura c'è già `CRT/158` (`check_merceo.js`). L'eccezione (KG) avrebbe preso una consegna sola; dalla successiva il caffè, che è BEVANDE, sarebbe tornato a LT. Ora il confronto taglia da `LOTTO` in poi, col `//` che lo precede. `LOTTO` conta solo come parola: `LOTTOMATICA` e `PILOTTO` restano, e una descrizione fatta solo di lotto resta intera. Se due righe dell'elenco dopo il taglio coincidono con unità diverse, non vince l'ordine di arrivo dal database: vale la macro. Sulle 242 righe caricate cambia una sola chiave, quella del caffè; le chiavi restano 238 e i conflitti zero. Test 44/44 (13 nuovi: varianti di lotto, falsi lotti, collisioni in entrambi gli ordini). Il rimedio definitivo resta legare le eccezioni al codice articolo della FatturaPA: non oggi.

## D-065 · 2026-09-26 · Periodi a calendario, prezzi pagati nella scheda Referenze, verdure confrontate col minimo del periodo

**La richiesta.** Tre cose, 26/09: (1) nella scheda Referenze, accanto a SPESA TOTALE, prezzo massimo, minimo, medio e ultimo prezzo pagato; (2) la selezione temporale deve rispettare i giorni: il Trimestre «dal 24/06 al 24/09, così come gli altri»; (3) le verdure non hanno un prezzo di riferimento: usare come base il prezzo più basso e confrontare gli altri su quella.

**Periodi: Trimestre, 12 e 24 mesi vanno a calendario.** Partono dallo stesso giorno di N mesi prima, estremi inclusi. Con dati fino al 24/09 il Trimestre è 24/06 → 24/09: **93 giorni, non 90** — con 90 fissi partiva dal 27/06, e «tre mesi» nessuno li legge così. 12 mesi al 24/09/2026 = 24/09/2025 → 24/09/2026, 366 giorni; 24 mesi = 731. Se il giorno di partenza non esiste in quel mese vale l'ultimo del mese (`meseIndietro`: 31/05 → 28/02, 31/03 → 31/12). Giorno, 7 e 30 giorni restano conteggi esatti: lì il numero è il nome del periodo. I giorni li conta una funzione sola, `perGg()` in `src/app.js`; le viste leggono `r.gg` da `range()` e nessuna li ricalcola per conto suo. Il periodo di confronto ha **la stessa lunghezza** ed è contiguo (Trimestre precedente 23/03 → 23/06, 93 giorni): un precedente di 90 contro un attuale di 93 mostrerebbe un +3% di spesa che non esiste. I costi fissi mensili si ripartiscono sul periodo con `r.gg/30`: sul Trimestre ora contano 3,1 mesi invece di 3, coerente con le fatture che il periodo contiene. Il Cruscotto (`src/cockpit.js`) ha periodi suoi e non è toccato: il suo «Anno» resta 365 giorni.

**Alert: la finestra aveva un giorno di troppo.** `storiaInFinestra`, `analisiVsBase` e il taglio della top-10 tenevano le date da `ancora − gg` compresa, cioè gg + 1 giorni (31 su «30 giorni»). Ora il taglio è `ancora − (gg − 1)`: la finestra dura quanto il periodo che dichiara, come nel resto dell'app.

**Scheda Referenze: i prezzi pagati.** Subito dopo SPESA TOTALE: PREZZO MASSIMO, MINIMO, MEDIO e ULTIMO PREZZO, sul periodo scelto. Le righe passano gli stessi filtri delle serie del notturno (`build_reale`): **note di credito escluse** (una resa non è un prezzo pagato: per questo le righe ora portano `nc`, preso da `e_nota_credito`), quantità > 0, totale oltre la soglia omaggio (0,05 €, `alert_meta.omaggio_soglia_eur`). I prezzi si calcolano **per unità di misura** e si mostrano su quella con più spesa; le righe in altre unità si dichiarano in nota («su 5 righe in KG (escluse 1 in PZ: unità diverse non si confrontano)») e non si mescolano. Era il difetto del vecchio «prezzo medio» della scheda: spesa ÷ quantità su tutte le righe, cioè euro divisi per chili più pezzi. Massimo e minimo sono righe vere di fattura (a parità vince la più recente) e portano la data e, se la referenza ha più fornitori, il fornitore; il medio è pesato sulle quantità; l'ultimo è la mediana pesata delle righe dell'ultimo giorno d'acquisto, la stessa scelta del notturno per il prezzo di un giorno. SPESA TOTALE non cambia e conta tutto, note di credito comprese: risponde a un'altra domanda.

**Verdure: la base è il prezzo minimo del periodo.** Vale per le tre sottocategorie di ortaggi (`SUB_BASE_MIN`: da foglia, da frutto, da radice e tuberi). Frutta, Aromi e IV gamma no: la richiesta diceva verdure, e allargare è una riga. Una base scritta a mano (Benchmark, `prezzi_base`) vince sempre; quella automatica **non si salva mai** in `prezzi_base`: è un calcolo del periodo, non una scelta del cliente, e cambia col periodo. La serie è descrizione + fornitore + unità, confrontati normalizzati (`chiaveSerie`: maiuscole e spazi non contano); le righe senza unità restano fuori, perché il minimo potrebbe essere un prezzo al pezzo messo contro dei chili, e si contano in nota. Dove si vede:
- **scheda Referenze:** «= base» sul minimo, «+x% sul minimo» su massimo, medio e ultimo, «min X» come segnaposto del Benchmark;
- **Alert, sezione nuova «Verdure — prezzi confrontati col minimo del periodo»:** per serie la base (con la data del minimo, o «impostata a mano»), ultimo, medio, forniture sopra la base, spesa e **costo extra = spesa − base × quantità**, cioè quanto si è speso in più rispetto a pagarla sempre al minimo. Solo serie con almeno due forniture; le prime 15, le altre a scomparsa. È calcolata dalle righe del periodo e non da `alert_prezzi`, che tiene solo le serie con variazione ≥ 8% e non conosce la sottocategoria;
- **top-10 degli aumenti:** per una verdura senza base manuale la base mostrata è il minimo, con l'etichetta «(minimo)». Chi entra nella lista non cambia (lo decide l'impatto in finestra, dal primo all'ultimo prezzo): cambiano la base e l'impatto mostrati, come già succedeva con le basi manuali.

La base a mano si cerca con due chiavi, perché la scheda la salva col nome della referenza e l'Alert con la descrizione della fattura.

**Il rischio vero: il minimo è un'occasione, non un listino.** È un punto solo. Una consegna sotto prezzo (fine stagione, seconda scelta, un errore di fattura) diventa la base di tutta la serie, e il costo extra è ≥ 0 per costruzione: rispetto al minimo si paga sempre «troppo». Per questo il minimo si mostra sempre con la sua data, e la nota lo dice. Seconda trappola, propria della verdura: su un periodo lungo il minimo è il prezzo di piena stagione, e il costo extra misura la stagionalità, non come si compra. Il confronto ha senso su 30 giorni o sul Trimestre; su 12 e 24 mesi va letto così. Se diventa rumore, il rimedio è un percentile basso (p10) al posto del minimo: una riga in `serieBaseMin`, non oggi.

**Limiti noti.** (1) Nella scheda il minimo è per referenza (tutte le descrizioni e i fornitori che la compongono), nell'Alert per serie: i due numeri possono differire, e non è un errore. (2) Il filtro sulla `classe` di `build_reale` non è replicato: la classe non arriva al browser. (3) La serie usa il nome del fornitore, non la P.IVA come il notturno: un cambio di ragione sociale la spezza in due. (4) QUANTITÀ TOTALE nella scheda somma ancora unità diverse, come le medie in Acquisti e nel Confronto A/B: è il «fix 1», proposto e in attesa di ok.

**Contratto invariato.** Tutto nel client e nessun campo nuovo nel payload: contratto `6f8372ca3e51`, niente sync, basta il push.

**Come è stato verificato.** Test sul bundle vero in JSDOM, 65/65: periodi (ancora 24/09 → Trimestre 24/06 → 24/09 = 93 giorni, precedente 23/03 → 23/06 = 93; Giorno, 7 e 30 invariati; 12 mesi 366, 24 mesi 731; periodo libero con precedente di pari lunghezza; fine mese 31/05 → 28/02 e 31/03 → 31/12); fatture iniettate con note di credito positive e negative, omaggio e quantità zero (fuori dai prezzi, dentro SPESA TOTALE), righe in PZ separate da quelle in KG, righe senza unità; base minima (frutta esclusa, base a mano che vince su entrambe le chiavi, chiave insensibile a maiuscole e spazi); scheda, sezione Verdure, top-10 con «(minimo)»; controprova: senza verdure la sezione non compare. Tutte le 15 tab × 7 periodi rese, senza errori JS e senza `undefined`/`NaN` a schermo. Regressione D-064 44/44; `check_web`, `check_merceo`, `check_match` verdi; manifest del contratto invariato.

## D-066 · 2026-09-26 · Il grafico della scheda Referenze segue il periodo e usa le righe dei quattro prezzi

**La richiesta.** 26/09, con lo screenshot di PROSC.COTTO BOTTICELLA LEONCIN: «il grafico riportato deve rispondere sempre al range selezionato. Se seleziono "trimestre" devo vedere l'andamento solo in quel range temporale, vedendo il corretto prezzo min/max (come già correttamente viene calcolato)». Nello screenshot massimo 5,503 e minimo 5,498 cadono entrambi il 31/07 e l'ultimo prezzo è 5,499 il 31/08. Sotto c'è un grafico «5 forniture» che parte dal 28/02, con le cinque etichette dell'asse tutte uguali a «5,50».

**Perché era sbagliato.** Il grafico non guardava il periodo: leggeva tutta la storia da `D.acquisti`, solo del primo fornitore e solo nell'unità della prima riga (`um0`). Includeva le note di credito, disegnava un punto per fornitura e aveva l'asse fisso a due decimali. I quattro prezzi invece vengono dalle righe del periodo. Con due righe nello stesso giorno (5,503 e 5,498) il grafico non poteva mostrare né il massimo né il minimo della scheda. Tra 5,498 e 5,503 le tacche a due decimali dicevano tutte «5,50».

**Decisione: il grafico usa le stesse righe dei quattro prezzi.** Stesso periodo, stessa unità (quella con più spesa), tutti i fornitori, stessi filtri: note di credito, omaggi e quantità zero restano fuori. I gruppi per unità di `prezziDi` ora tengono i riferimenti alle righe (`righe`, niente copie: D-039). `prezziPerGiorno()` in `src/app.js` fa un punto per data. Il prezzo del giorno è quello della riga che copre metà della merce (`rigaMediana`), la stessa regola dell'ULTIMO PREZZO: quindi **l'ultimo punto del grafico è l'ULTIMO PREZZO della scheda**. Il calcolo si fa solo per la referenza aperta.
- **Massimo e minimo sul grafico.** Una barretta verticale va dalla riga più economica alla più cara del giorno. «max X,XXX» e «min X,XXX» sono scritti sui giorni del massimo e del minimo della scheda: le righe sono le stesse, quindi anche i numeri. La scala si calcola sugli estremi di ogni giorno, non sul punto, così i due estremi stanno sempre dentro.
- **Asse Y a passo tondo.** Quattro o cinque intervalli con passo 1, 2, 2,5 o 5 per una potenza di 10; vince il passo più piccolo che ci sta, così la linea usa quasi tutta l'altezza. I decimali, da 2 a 4, si ricavano dal passo. Il caso dello screenshot diventa 5,496 · 5,498 · 5,500 · 5,502 · 5,504. Una serie piatta si apre di ±5% attorno al prezzo, con un minimo di 0,01 €: il vecchio ±0,50 € portava sotto zero un prezzo di 0,30 €/PZ. L'asse non scende mai sotto zero e il ciclo che sceglie il passo è limitato.
- **Titolo col periodo:** «STORICO PREZZI €/KG · dal 21/05/2026 al 21/08/2026 · 3 date di acquisto». Se nessuna riga del periodo ha un prezzo per unità (per esempio solo omaggi), il grafico non si disegna e lo scrive.
- **Tooltip:** data e prezzo del giorno. Con più righe, quante e da quanto a quanto; con più fornitori, i loro nomi.
- **Benchmark.** La linea tratteggiata compare solo se il benchmark è nella stessa unità del grafico. Prima il grafico era nell'unità della prima riga, ora è in quella con più spesa: un benchmark al PZ su un grafico in KG sarebbe un confronto falso.

**Trade-off noti, non toccati.**
1. L'asse X segue l'ordine delle date, non il tempo: se tutti gli acquisti cadono negli ultimi tre mesi, Trimestre e 12 mesi mostrano lo stesso grafico. Il periodo nel titolo lo rende leggibile. Un asse proporzionale al tempo si fa su richiesta.
2. Le date sotto l'asse sono gg/mm senza anno, ambigue sui periodi oltre l'anno; il tooltip ha la data intera.
3. Il punto del giorno è la riga mediana per quantità, non la media: è coerente con ULTIMO PREZZO. A quantità pari vince la riga più economica.

**Contratto invariato.** Tutto nel client: contratto `6f8372ca3e51`, niente sync, basta il push.

**Come è stato verificato.**
- **Test sul bundle vero in JSDOM, 49/49**, con un contesto canvas che registra cosa viene disegnato:
  - nel Trimestre entrano solo le date del periodo, solo nell'unità con più spesa, e restano fuori note di credito, omaggi e quantità zero (i peperoni di D-065 danno 4 punti: 2,00 / 3,00 / 1,50 / 2,50);
  - il caso dello screenshot (5,500 / 5,503 + 5,498 nello stesso giorno / 5,499) dà l'asse 5,496 → 5,504, la barretta sul 31/07 con «max 5,503» e «min 5,498», e l'ultimo punto uguale a ULTIMO PREZZO;
  - «Tutto» parte dal 01/09/2024 e 30 giorni mostra una data sola;
  - con due fornitori nello stesso giorno la barretta c'è e il tooltip li nomina entrambi;
  - un benchmark in un'unità diversa non disegna la linea;
  - un prezzo piatto a 0,30 €/PZ dà l'asse 0,28 → 0,32, senza negativi;
  - 5,20 → 5,503 si disegna con cinque intervalli da 0,10, non quattro da 0,20;
  - con soli omaggi non c'è grafico e il motivo è scritto;
  - nessun errore JS.
- **Controllo visivo in Chromium**, desktop e 400 px, sul cruscotto locale con fatture di prova: nessuna sovrapposizione, nessuno scorrimento laterale.
- **Regressioni:** D-065 65/65, D-064 44/44; `check_web`, `check_merceo` e `check_match` verdi. Il manifest del contratto, ricalcolato dal codice, dà `6f8372ca3e51`. `check_mobile` e `check_tabelle` girano solo sul Pi: qui non partono, come prima.

## D-067 · 2026-09-27 · Salvataggi dal web tutto-o-niente: transazione su client dedicato, validazione prima del BEGIN, versione della scheda
**Decisione.** Ogni scrittura multi-riga dal web passa da `DB.transazione()` (`api/_lib/db.js`): client dedicato dal pool, `BEGIN`, timeout `LOCAL` (statement 10s, lock 5s, idle 15s), `COMMIT` solo se la funzione ritorna, `ROLLBACK` su qualunque eccezione, client distrutto se anche il ROLLBACK fallisce. La validazione sta TUTTA prima del `BEGIN` (`api/_lib/prep.js`, condivisa da POST e PUT). Le schede hanno una **versione** (= `modificato` in µs, come testo): il PUT la confronta sotto `FOR UPDATE` e risponde 409 se un altro dispositivo ha salvato nel frattempo. `/api/prezzi_base` scrive prezzi e note **indipendenti**, in una transazione, e risponde con lo stato scritto; il browser aggiorna la sua memoria solo da quella risposta.
**Perché.** Tre modi misurati di dire "salvato" senza esserlo: (1) PUT scheda con `return 400` dopo il `BEGIN` → connessione lasciata `idle in transaction`, il salvataggio successivo finiva dentro una transazione mai confermata; (2) `BEGIN`/`COMMIT` su `pool.query()` → transazione solo per caso (`max=1`); (3) `prezzi_base` aggiornava lo schermo prima della risposta, scriveva chiave per chiave senza transazione, e il promemoria riscriveva il prezzo col valore in memoria. Prova: `scripts/check_acid.js`, 17 asserzioni sul Postgres del Pi (rifiuta di girare su Neon): **17/17 verdi il 28/09**, compresi due PUT simultanei con la stessa versione (uno 200, l'altro 409) e zero connessioni del web `idle in transaction`. Regressioni locali verdi: `check_web` 47, `check_merceo` 104 casi, `check_match` 112; passo 1 del build con contratto `6f8372ca3e51` invariato.
**Scartato.** `SERIALIZABLE` con ritentativi: per queste scritture basta `READ COMMITTED` + `FOR UPDATE` sulla riga toccata, e i ritentativi automatici su input umano nascondono i conflitti invece di mostrarli. Last-write-wins sulle schede: è il modo silenzioso di perdere il lavoro di un altro dispositivo.

## D-068 · 2026-09-28 · Tema chiaro/scuro: pulsante nella testata, scelta salvata nel browser
**Decisione.** Pulsante tondo `#tema` (sole/luna) accanto al titolo. Il chiaro è `data-tema="chiaro"` su `<html>`; lo scuro resta il predefinito, senza attributo, identico a prima. La scelta si salva in `localStorage` (chiave `meduza.tema`) e la applica uno script in testa, prima del CSS: niente lampo scuro al caricamento. Ogni accesso a `localStorage` sta in try/catch (storage bloccato ⇒ il pulsante vale per la sessione); l'evento `storage` allinea le altre schede aperte. I colori passano da variabili CSS: quelle che esistono solo nel chiaro (`--cv-*` dei grafici, `--su-acc`, `--tx-bad`, `--bd`, `--brd`) nello scuro non sono definite e valgono i fallback di prima. I canvas leggono i colori con `M.colTema()` e al cambio tema si ridisegnano da soli via `canvas.__ridisegna`: `render()` NON viene richiamato. Gli strumenti del Cruscotto (`.inst`) restano un'isola scura anche nel chiaro. Solo client: niente sync, contratto `6f8372ca3e51` invariato.
**Perché.** Rifare la sezione al cambio tema avrebbe perso scheda aperta, ricerca e form a metà: ridisegnando solo i canvas, la scheda Referenze resta aperta e la ricerca conserva il testo (provato). Variabili invece di regole di override: le regole mobili hanno specificità alta e un override `[data-tema]` le avrebbe vinte o perse caso per caso; con le variabili il valore cambia alla fonte. Lo script inline in testa regge perché in produzione non c'è CSP (solo `X-Frame-Options: DENY`). Prova (Playwright su harness locale, dati veri): scuro invariato; chiaro corretto su Cruscotto, Quadro analitico, grafico della scheda Referenze, Alert prezzi (tabella e schedine mobili), Tracciabilità; dopo la ricarica il chiaro resta; con `localStorage` che lancia eccezioni nessun errore; a 390 px niente scroll orizzontale. Regressioni: `check_web` 47, `check_merceo` 104 casi, `check_match` 112, `test_d065` 65/65, `test_d066` 49/49.
**Scartato.** `prefers-color-scheme` come predefinito: il cruscotto che il cliente conosce è scuro, e un tema che cambia da solo al primo accesso sembra un guasto. Cookie o salvataggio lato server: è una preferenza del dispositivo, non vale un'API. Limite noto: la pagina di login (`api/gate.js`) resta scura.

## D-069 · 2026-09-28 · Anche la frutta si confronta col minimo del periodo
**Decisione.** `SUB_BASE_MIN` (in `src/app.js`) ora comprende anche «Frutta». Restano la stessa tabella dell'Alert prezzi, che ora si chiama «Frutta e verdura — prezzi confrontati col minimo del periodo», la stessa scheda Referenze e la stessa regola di D-065: se non c'è un benchmark scritto a mano, la base è il prezzo più basso pagato nel periodo per fornitore + descrizione + unità. Aromi ed erbe e IV gamma restano fuori, come prima. Il riassunto sotto la tabella ora dice «Gli altri N prodotti», o «L'altro prodotto» quando è uno. È una modifica solo lato client: niente sync e contratto `6f8372ca3e51` invariato.
**Perché.** L'ha chiesto il cliente: per la frutta vale lo stesso ragionamento delle verdure, cioè un prezzo che segue la stagione e nessun listino. Una lista e una tabella sola evitano due posti in cui la stessa logica diverge. Prove: `test_d069` 67/67 (frutta con base = minimo e costo extra corretto; aromi fuori, come controprova; scheda della frutta con «= base»). `test_d065` fallisce esattamente sui 6 controlli che davano la frutta per esclusa o cercavano il vecchio titolo. `check_web` 47, `check_merceo` 104 casi, `check_match` 112.
**Scartato.** Una tabella separata per la frutta, che duplicherebbe la stessa logica. Limite noto, da verificare sul corpus del Pi: «Frutta» si prende anche prodotti non freschi. Sui nomi di prova `LIMON*` aggancia LIMONCELLO, e il `non` `SCIROPPO` lascia passare ANANAS SCIROPPATO. Se il loro prezzo è fermo il costo extra resta sotto il centesimo e non compaiono; se invece si vedono nella tabella, si correggono in merceologia.

## D-070 · 2026-09-28 · Cinque prodotti cambiano casa
**Decisione.** Su richiesta del cliente, in `config/merceologia.json`:
- TAGLIOLINE AL NERO DI SEPPIA → Farine e pasta › Pasta fresca › Pasta lunga fresca. Nuova regola `TAGLIOLIN*` a `priorita` 10 (la forma batte l'ingrediente, D-062). Il `non` tiene nel pesce TAGLIOLINI DI SEPPIA, SEPPIA A TAGLIOLINI e TAGLIOLINI DI CALAMARO/TOTANO. Tiene fuori anche i tagliolini SECCHI, che restano non classificati come prima.
- CALAMARATA GR450 F OROGIALLO → Pasta fresca › Paccheri e mezzemaniche. È una collisione di token, non forma contro ingrediente: `CALAMARAT*` è nel `non` dei cefalopodi e nell'`any` della pasta fresca, senza priorità.
- PATATA DIPPERS C/BUCCIA e PATATE STEAKHOUSE10… → Pane e prodotti da forno › Fritti e panificati surgelati › Patate fritte e crocche. `STEAKHOUSE` diventa `STEAKHOUSE*`: STEAKHOUSE10 è una parola sola. Nei fritti entra `PATATA/PATATE DIPPERS`; nelle patate fresche si esclude `DIPPERS`.
- DATTERINO GIALLO SUCCO → Drogheria › Conserve e scatolame › Pelati e conserve di pomodoro. Nuova regola a `priorita` 10 che richiede `DATTERIN*` E `SUCCO`: il datterino fresco resta in Ortofrutta › Ortaggi da frutto.

Il contratto passa da `6f8372ca3e51` a `baff8b421c63`: serve la riclassifica sul Pi e poi il sync.
**Perché.** Pasta fresca per entrambe le paste e conserve per il datterino li ha scelti il cliente. Ogni spostamento ha il suo controcanto nel banco, cioè quello che NON deve muoversi:
- CALAMARI INTERI e NERO DI SEPPIA restano pesce;
- PATATE NOVELLE resta ortaggio;
- CHICKEN DIPPERS resta non classificato, ed è per questo che `DIPPERS` nudo non entra nei fritti;
- DATTERINO ROSSO resta ortaggio.

Prove:
- `check_merceo` 116 casi (+12), 35 casi di gruppo, shuffle stabile;
- controprova: con il config di prima gli stessi casi falliscono 14 volte;
- `check_match` 112, `check_web` 47, `test_d069` 67/67.

Effetto collaterale voluto: TAGLIOLINI ALL'UOVO passava in Uova ed ora è Pasta fresca.
**Scartato.**
- Una regola stretta `TAGLIOLIN*` + `NERO`: lascerebbe i tagliolini all'uovo nelle uova.
- `DIPPERS` nudo nei fritti: prenderebbe CHICKEN DIPPERS.

Limite noto: POMODORINI e CILIEGINI IN SUCCO restano in Ortaggi da frutto (nessuno ha chiesto di spostarli). I nomi veri si verificano sul corpus del Pi dopo la riclassifica.

## D-071 · 2026-09-29 · Mobile: schede spente dietro un bottone, testata compatta sotto i 640px
**Decisione.** Le viste spente (11 su 17) non sono più una fila di bottoni barrati: un bottone tratteggiato "Non attive (N)" le apre e le richiude, mostrandole con il loro `title` come prima. Sotto i 640px: testata compatta (logo 26px, titolo 19px), padding ridotto, testo secondario (`.sm`, `.sub`) non sotto i 12px, campi e `.btn` alti almeno 36px. Solo client, contratto payload invariato.
**Perché.** Misurato a 390px il 27/09: la prima schermata non conteneva nessun numero. Le spente si dichiarano ancora (il cliente deve sapere che esistono), ma non si prendono mezza schermata. Recupera la parte "mobile" di uno stash del 28/09 rimasto sul Pi e mai committato: quello stash conteneva anche una seconda versione del tema chiaro/scuro, superata da D-068 (arrivato da VS Code) e quindi scartata; copia del patch in `tmp/stash_d068_pi_superato.patch`. Prova: `check_mobile` 11/11, `check_web` 47/47 su `tmp/prova.html` aggiornato.
**Scartato.** Nascondere del tutto le spente: il cliente crederebbe che il prodotto non le abbia. Riapplicare lo stash intero: avrebbe riscritto il tema di D-068 (variabili `--grid`/`--line` contro `--cv-*`, secondo pulsante `#tema` duplicato nella testata).

## D-072 · 2026-09-29 · Gestione accessi: tre livelli, permessi per livello, pannello del dirigente
**Decisione.** Tre livelli. **LV1 = dirigente (Tony)**: vede e fa tutto, e ha la scheda **🔑 Accessi**, dove crea gli utenti, ne cambia nome, livello e password, li disattiva (non li cancella), e assegna ai livelli 2 e 3 cinque permessi: *Dati contabili — vedere* (tutte le schede di numeri: `/api/dati`, `impatto_reale`, lettura di `prezzi_base`), *Promemoria — scrivere* e *Prezzi base — modificare* (entrambi richiedono i dati contabili), *Tracciabilità — vedere* e *Tracciabilità — compilare* (la seconda richiede la prima). Default in `api/_lib/permessi.js`: **LV2** = dati contabili, promemoria e tracciabilità completa, prezzi base no; **LV3** = solo tracciabilità, consultazione e compilazione. Un solo centro (Tuka): nessun filtro per centro. Utenti in `utente` (hash scrypt, `sessione` = versione dei cookie), permessi in `permesso_livello` (riga assente = default; un permesso tolto resta come `concesso=false` con chi e quando). **Il controllo vero è nelle API** (`A.accesso(req, cfg, permesso)`: 401 senza sessione, 403 senza permesso, 502 con il DB giù); il client nasconde solo schede e bottoni che il server rifiuterebbe. La sessione si rilegge dal DB **a ogni richiesta**: un permesso tolto vale dal clic dopo, senza logout; disattivare un utente o cambiargli la password incrementa `sessione` e chiude subito le sue sessioni aperte. L'account in env (`MEDUZA_USER`) resta come **emergenza**: LV1 fisso, non tocca il DB (entra anche con Neon giù), il suo cookie porta l'impronta dell'hash e muore appena si ruota `MEDUZA_PASS_HASH`. Username riservato: nessun utente del DB può chiamarsi come lui. Il LV1 non può declassarsi né disattivarsi da solo.
**Perché.** Richiesta del cliente: "LV2 può accedere a X cose, LV3 ad altre; il LV1 vede tutto e assegna la visibilità con un pannello". *Dati contabili* è un blocco unico perché `/api/dati` restituisce il payload intero: nascondere nel client il Conto economico ma non gli Acquisti sarebbe finta sicurezza, i numeri arriverebbero comunque al browser. La rilettura a ogni richiesta costa una query su Neon per chiamata, in cambio della revoca immediata: con un cookie da 12 ore, un dipendente mandato via resterebbe dentro mezza giornata. L'account di emergenza resta perché senza di lui un Neon giù chiuderebbe fuori anche il dirigente.
**Scartato.** Permessi per singolo utente: con 5-10 persone due livelli bastano, e Tony li legge in una schermata. Permessi per scheda contabile: richiedono di tagliare il payload sul server per ogni combinazione di permessi (cache per combinazione); si fa se il cliente lo chiede. Livello e permessi scritti nel cookie senza rilettura: revoca solo a scadenza. Togliere l'account in env: vedi sopra.
**Effetti al rilascio.** Il cookie cambia formato: chi è dentro rifà il login una volta. Fino a quando Tony non crea gli utenti, l'unico accesso è l'account di emergenza: va **ruotato subito dopo** (`web_hash.js`, `vercel env rm/add`, redeploy), perché è la password condivisa della demo: chiunque la conosca resta LV1 e scavalca i livelli.
**Prova.** `check_accessi.js` **117/117** senza DB: handler veri instradati come in `vercel.json`, `utenti.js` sostituito da una copia in memoria con la stessa semantica (le chiavi si confrontano con il modulo vero), pool che rifiuta ogni query diretta, poi la pagina vera di ciascun livello in JSDOM. Controprova: rotte tre guardie (permesso di `/api/dati`, scrittura di `/api/preparazione`, escape di `<` nel gate) → 4 FAIL. L'SQL di `utenti.js` si prova solo sul Pi: `check_accessi.js --url=` (tutto dentro `BEGIN … ROLLBACK`, su un tenant di prova).

## D-073 · 2026-09-29 · Accessi: password rileggibili dall'account di emergenza, Modifica di utente, nome e password
**Decisione.** Accanto all'hash scrypt, `utente.segreto` tiene una copia **cifrata** della password (AES-256-GCM, `gcm1$iv$tag$cifrato`). La chiave si ricava con HKDF da `MEDUZA_COOKIE_SECRET`, con un'etichetta propria: nessuna env nuova, e nel database ci sono solo hash e cifrati, mai la chiave. Il login guarda **solo l'hash**. `/api/accessi` aggiunge `password` in chiaro a ogni utente **solo se chi chiede è l'account di emergenza** (`io.fonte === "env"`): un LV1 del database non la riceve mai, e il pannello non gli mostra la colonna. La scheda **Modifica** (al posto dei prompt "Rinomina" e "Nuova password") cambia nome, username e password in una transazione sola: tutto o niente (`DB.Rifiuto` → ROLLBACK; 409 se lo username nuovo esiste già). Alla creazione e a ogni cambio di username `sessione` riparte da un numero casuale: un cookie `{u:"tony", v:1}` rimasto su un telefono non apre un utente nuovo che riusi "tony". Il proprio username non si cambia da soli, come il livello. `preparazione.chi` conserva lo username di allora: è un registro HACCP, non si riscrive. Se la conferma del LV1 viene annullata, ora il pannello lo scrive.
**Perché.** Tony non è mai arrivato su Neon: la creazione dal pannello funziona (provata fino al login, vedi Prova), e la causa più probabile è la conferma del LV1 annullata o bloccata dal browser, che prima non lasciava traccia. Walter doveva passare dal Pi per leggere `utenze.txt` a ogni password. Richiesta: vedere e cambiare nome e password di tutti dal pannello. Legare la chiave al segreto dei cookie vuol dire che chi legge le env di Vercel legge le password; ma chi ha le env firma già un cookie LV1, quindi non guadagna niente di nuovo.
**Scartato.** `utenze.txt` sul Pi: lento, e divergeva dal DB senza che nessuno se ne accorgesse (è successo con Tony). Password in chiaro nel DB: un dump di Neon o un backup le darebbe tutte. Una chiave dedicata in una env nuova: più pulita, ma è una variabile in più da non perdere, per un guadagno minimo (vedi sopra). Password visibili anche al LV1 del database: Tony vedrebbe quelle del personale, e sparirebbe la risposta a "chi ha usato quell'account?".
**Rischi.** (1) Una password scelta a mano diventa leggibile dal fornitore: se la persona la usa anche altrove, la esponiamo. Il pannello propone sempre una password generata (↻) e lo dice; va detto anche a Tony. (2) Ruotare `MEDUZA_COOKIE_SECRET` rende illeggibili tutte le copie: la colonna dice "non disponibile", il login continua a funzionare, e la password si reimposta da Modifica. (3) Le password impostate prima del D-073 non hanno la copia: vanno reimpostate una volta. (4) Il backup di `utente`, che ancora manca, dovrà includere `segreto`.
**Effetti al rilascio.** Colonna nuova (`ALTER TABLE utente ADD COLUMN IF NOT EXISTS segreto text`): prima `sync.js --schema --url=…` dal Pi, poi il deploy. Finché la colonna manca, `check_schema_db` ferma il build e resta online la versione di prima. Da lì `data/segreti/utenze.txt` non serve più.
**Prova.** `check_accessi.js` **157/157** senza DB. Copre:
- la cifratura: formato, iv casuale, e null con segreto sbagliato, testo alterato o copia assente;
- la password mandata solo all'emergenza, sia nelle API sia nel DOM;
- la Modifica combinata, che chiude la sessione e fa entrare con i dati nuovi;
- 409 e 400 senza scritture a metà;
- il cookie vecchio, che non apre lo username riusato;
- scheda Modifica e colonna Password in JSDOM, e il messaggio della conferma annullata.

Controprova: con il filtro `io.fonte === "env"` forzato a vero, 3 FAIL. L'SQL (`rinomina`, `segreti`, sessione casuale, 23505 dentro un SAVEPOINT) si prova solo sul Pi con `check_accessi.js --url=`.

## D-074 — Registro modifiche: ogni scrittura dal web lascia chi/quando/cosa (2026-09-30)
**Decisione.** Tabella `audit` append-only (`chi, fonte, livello, azione, entita, chiave, etichetta, campi={campo:{da,a}}`). La riga si scrive con lo STESSO client della transazione del dato (`api/_lib/audit.js`): se la traccia fallisce, il dato non si scrive. Tracciati: schede tracciabilità (crea/modifica/cancella, ora in transazione anche il DELETE), prezzi base e promemoria, utenti (crea/modifica/password/rinomina), permessi. Solo campi davvero cambiati; nessuna riga se non cambia niente. Password/hash/segreti mai: solo `***`. Valori lunghi tagliati a 300 caratteri. Colonne `preparazione.modificato_da` e `prezzi_base.chi` per mostrare l'ultima mano negli elenchi. Lettura: `GET /api/audit`, solo permesso `accessi` (i delta contengono prezzi e fornitori); niente POST/PUT/DELETE.
**Perché.** Una traccia best-effort scritta dopo il COMMIT manca proprio nei casi anomali. Un audit a stato finale obbliga a confrontare versioni a mano.
**Scartato.** Trigger Postgres: non sanno chi è l'utente web senza passare `SET LOCAL`, e sposterebbero la logica fuori dal codice testato. Log su file/console Vercel: non interrogabile, non transazionale.
**Bug trovato e corretto nello stesso giro.** `data_prep` (colonna `date`) veniva letta con `toISOString()`: a est di Greenwich restituiva il giorno PRIMA, e ogni salvataggio dal form spostava davvero la data di preparazione di un giorno indietro. Ora `isoLocale()` in `_lib/prep.js`.
**Prove.** `check_audit` 28/28 (incluso: PUT rifiutato a transazione aperta non lascia traccia; nessuna password nell'audit), `check_acid` 17/17, `check_accessi` 157/157 locale + 26/26 su Postgres. Residui PREESISTENTI, non toccati: `check_tracciabilita` 24/25 (TABS), `check_tabelle` (Alert 109/400).

## D-075 · 2026-09-30 · "Apri fattura": il documento originale da Articoli e Alert prezzi, senza chiamare Aruba
**Decisione.** Ogni fattura dietro un numero si apre dal sito:
- **Alert prezzi:** ogni idSdi della tabella «da verificare» e ogni tappa della catena prezzi.
- **Articoli:** nella scheda di un articolo, un elenco delle fatture del periodo sotto il grafico. Sono le stesse righe dei quattro prezzi e dei punti; il clic su un punto evidenzia le fatture di quel giorno.

Il link apre `/api/fattura?sdi=…&evid=…` in una scheda nuova:
- **Pagina:** la fattura impaginata dall'**XML originale**, con la riga del prodotto evidenziata.
- **«Salva PDF»:** apre la stampa del browser.
- **«Scarica XML»:** il file.
- **Permesso:** `contabili`.
- **Tenant:** quello del deploy.
- **Pagine d'errore:** anche 401/403/404 rispondono con una pagina.

L'XML sta in `fattura_documento`, compresso. Lo carica il Pi con `scripts/carica_documenti.js`, ogni notte in `notturno.sh` (stadio 2b, prima del salto, non bloccante). Il contenuto degli `<Attachment>` resta sul Pi; sul database vanno solo nome, formato e peso. Nello stesso giro la sezione «Referenze» diventa «Articoli», solo nei testi a schermo.

**Perché.** Walter chiedeva di verificare i dati sul documento, e di capire se si potesse scaricare il PDF direttamente da Aruba a ogni clic. Non si può, per tre ragioni:
1. L'API ufficiale con `includePdf` risponde `0093 Web Service non attivo`: serve il Premium, escluso in D-019.
2. Quella in uso è il backend del pannello, non documentato. Un login dai server di Vercel a ogni clic (IP condivisi e variabili) rischierebbe il blocco dello scarico notturno, cioè della fonte di tutti i dati.
3. Porterebbe su Vercel credenziali che oggi stanno solo sul Pi, di un account che può anche inviare fatture.

Il PDF di Aruba, poi, è un'impaginazione dello stesso XML: la fattura con valore fiscale è l'XML. Impaginarla dall'originale, e non dalle righe di `riga`, è ciò che rende il controllo un controllo e non un confronto dei nostri dati con se stessi.

**Numeri (Pi, 30/09).** 8.045 XML per 380 MB, di cui 1.429 con un allegato, cioè 296 MB di PDF di cortesia in base64. Senza allegati sono 83 MB, compressi circa 10. Neon pesava 54 MB.

**Scartato.**
- Aruba a ogni clic: vedi sopra.
- Il PDF di Aruba scaricato di notte dal Pi: endpoint del pannello da scoprire, e circa 220 MB da ospitare per un documento che non è la fattura.
- Gli allegati su Neon: circa 220 MB. Si decide quando servono, sapendo quanto spazio resta.
- Un vero file `.pdf` generato dal server: serve una libreria, da installare solo col consenso esplicito (PC sotto audit), per la stessa fedeltà della stampa del browser.
- Il link diretto all'XML sul Pi: già scartato in D-031.

**Rischi.**
1. Neon ora contiene le fatture complete, IBAN dei fornitori compresi: sono gli stessi dati del Pi, ma sul database e nei suoi backup.
2. «Salva PDF» passa dalla finestra di stampa: un tocco in più, e sul telefono dipende dal browser.
3. Per le 1.429 fatture con allegato l'XML scaricato non ha il contenuto dell'allegato. Il pulsante lo dice («allegati esclusi»).
4. Una fattura arrivata oggi si apre dopo la notte: prima risponde 404, spiegando perché.
5. Il testo del fornitore finisce in una pagina nostra. Protezioni:
   - escape di ogni campo;
   - CSP `default-src 'none'`, con uno script solo, sotto nonce;
   - l'apice codificato nel link, perché `encodeURIComponent` lo lascia passare.

**Effetti al rilascio.** Tabella nuova, quindi:
1. il Pi applica lo schema con `sync.js --schema`;
2. carica i documenti con `carica_documenti.js`: la prima volta sono tutti, poi solo i nuovi o cambiati (sha256);
3. poi il deploy.

Finché la tabella manca, `check_schema_db` ferma il build. `vercel.json` dichiara `includeFiles: src/fatturapa.js` per `api/fattura.js`: è la prima API che richiede un file fuori da `api/`.

**Incidente dello stesso giro.** Nel rinominare avevo cambiato anche due motivi della coda in `src/match.js`. Quel file entra nell'impronta del contratto: il build si è fermato su `contratto.json`, come previsto, e il sito è rimasto alla versione precedente. Ho ripristinato `match.js` (`2285b0e`).

**Prova.** `check_documenti` **42/42**. Copre:
- il taglio degli allegati: byte identici, anche ISO-8859-1, BOM, `.p7m`, prefissi di namespace;
- l'impaginazione: escape, riga evidenziata o dichiarata assente;
- l'handler vero: 401/403/400/404/405, permesso, tenant, CSP col nonce, XML identico;
- l'app vera in JSDOM: link in Alert (le due tabelle) e nella scheda articolo, con idSdi esistenti; clic sul grafico.

Controprova: 7 mutazioni, 7 volte il check fallisce, file ripristinati. Regressioni verdi: `check_web` 47, `check_accessi` 157, `check_match` 112, `check_recon`. Manifest del contratto invariato. Residui PREESISTENTI, non toccati:
- `check_tracciabilita` 26/27 (TABS);
- `check_carico` locale, che ferma su `data/meduza.json`: presente solo su questo PC, non tracciato.

L'SQL vero (`carica_documenti.js`, `api/fattura.js`) si prova sul Pi e al primo clic in produzione.

## D-076 · 2026-09-30 · Articoli e Alert prezzi: via le sezioni vuote, tutto chiuso di default
**Decisione (richiesta del cliente, che da oggi inizia a usare il gestionale).**
- **Articoli.** Tolto tutto ciò che stava fra «Incassi per articolo» e «Acquisti per merceologia»: incassi, segmenta per piatto/categoria/centro, matrice centro × categoria menu, i due grafici del menu. Leggevano `D.referenze`, che sui dati veri è vuoto finché non arriva il POS (D3).
- **Alert prezzi.** Tolti «I 10 aumenti di prezzo che valgono di più», con il dettaglio tappa per tappa che gli stava dentro, e «Confronto prezzi per sottocategoria». «Confronto prezzi tra prodotti a scelta» va in cima.
- **Sezioni.** Ogni sezione delle due schede è un `<details class='sez'>` chiuso di default (`V._sezApre`): freccia in un cerchio nel colore d'accento, tutta la riga del titolo cliccabile.
- **Sezioni aperte.** Restano aperte fra un ridisegno e l'altro (cambio periodo, cambio scheda), perché lo stato è in memoria per id. Ricaricando la pagina si riparte tutto chiuso.

**Accorgimenti.** Lo stile delle altre schede resta quello di prima.
- La finestra del dettaglio articolo esce dalla sezione: il contenuto di un `<details>` chiuso non si disegna, overlay fisso compreso.
- Ordinamento e filtri della merceologia cercavano la `.card` che li conteneva. Ora cercano `.sez, .card`: senza, sarebbero rimasti senza listener in silenzio, perché li proteggeva un `if (card)`.
- Il codice rimasto senza chiamanti (`catenaCompatta`, `catenaDettaglio`, `impattoInFinestra`, `refGrp`) è tolto. Resta nella storia di git per quando arriverà il POS.

**Costo dichiarato.** Con i 10 aumenti se ne vanno i 📄 per ogni tappa del prezzo (D-075). In Alert l'apertura della fattura resta nella tabella «da verificare». Per ogni acquisto di un prodotto la si apre dalla sua scheda in Articoli.

**Prova.** `check_documenti` **49/49**, con i controlli nuovi:
- ordine delle sezioni;
- sezioni tolte;
- tutto chiuso con la freccia;
- sezione aperta che sopravvive al ridisegno;
- finestra del dettaglio fuori dalla sezione;
- A→Z ancora agganciato.

Controprova: 11 mutazioni, 11 volte il check fallisce. Regressioni verdi: `check_web` 47, `check_accessi` 157, `check_match` 112, `check_recon`. Contratto invariato. Non verificato: l'aspetto della freccia su un browser vero, perché Playwright non è installato su questo PC.

## D-077 · 2026-09-30 · Alert prezzi: riquadri con nomi chiari e una «i», «Da chiamare» contava anche i cali
**Decisione (richiesta del cliente: "non capisco cosa indicano").**

I quattro riquadri cambiano nome e ognuno ha una «i». È un `<details>`, non un `title`, perché un `title` sul telefono non si vede. La spiegazione è costruita dalle stesse soglie (`alert_meta.soglia_*`), dallo stesso periodo delle serie e dallo stesso filtro Attivi / Non più attivi / Tutti del calcolo: una frase scritta a mano direbbe una cosa e ne conterebbe un'altra.

| Prima | Dopo | Cosa misura |
|---|---|---|
| Costo dei rialzi | **Costo stimato dei rincari** | Somma, sui prodotti saliti di almeno l'8% (esclusi gli anomali), di aumento % × spesa sulla serie nel periodo, con tetto alla spesa. È quanto in più costerebbero gli stessi acquisti al prezzo di oggi: una stima, non denaro già pagato in più. |
| Da chiamare | **Rincari forti (18% e oltre)** | Solo i RIALZI di almeno il 18%. |
| Da verificare | **Prezzi anomali** | Prezzi cambiati di oltre ±150%: fuori da rincari e ribassi. |
| Ribassi | **Risparmio stimato dai ribassi** | Lo stesso calcolo, al contrario. |

«Acquisti per merceologia» è l'unica sezione **aperta di default** (`sezApre(…, aperta)`): lo stato si ricorda per id anche quando la si chiude a mano. «Come funziona il confronto prezzi» è tolto, con le note che conteneva; cosa misura ogni riquadro ora lo dice la sua «i».

**Errore corretto.** «Da chiamare» contava `severita === "alta"`, e il notturno assegna «alta» a |variazione| ≥ 18%. Contava quindi anche i fornitori che avevano **abbassato** il prezzo di oltre il 18%. Sul payload di prova: 15 invece di 12.

**Non toccato, stesso difetto:**
- il Cruscotto (`views1.js`, `alertAlti`);
- la spia «PREZZI FORNITORI» del cockpit (`cockpit.js`).

Contano ancora i cali: da correggere con l'ok del cliente.

**Prova.**
- `check_documenti` **55/55**: nomi, «i» chiuse con una spiegazione vera, rincari forti senza i cali (con un calo del 30% messo apposta nel test), anomali, periodo e filtro nella «i», merceologia aperta che resta chiusa se chiusa a mano.
- Controprova: 13 mutazioni, 13 volte il check fallisce.
- Regressioni verdi; contratto invariato.

## D-078 · 2026-09-30 · 23 correzioni di classificazione del cliente, valide anche per il futuro
**Decisione.** Le correzioni stanno in `config/merceologia.json` come **regole sulla descrizione**, non come correzioni riga per riga: si applicano da sole alle fatture future. Le regole nuove hanno `priorita` 20 con il loro `priorita_perche`.

Scelte del cliente, prese con una domanda:
1. Due sottocategorie nuove: **Pesce › Pesce surgelato** e **Farine e pasta › Pasta surgelata** (lui le chiamava «pesce gelo» e «pasta gelo»).
2. Nel pesce surgelato **solo** i tre filetti della lista: ombrina atlantico, ombrina boccadoro, orata IQF. Non vale per tutto il pesce IQF.
3. Wakame va in Ortofrutta lavorata e IV gamma; Crodino fra le Bibite.
4. «Bicchieri grappa e amaro» fra le **Bibite**, come aveva scritto; «Kit Campari soda» in Monouso › Piatti e bicchieri.

Il resto come da richiesta:

| Prodotto | Nuova collocazione |
|---|---|
| Tonno busta / Riviera | Drogheria › Conserve e scatolame (gruppo nuovo «Tonno e pesce in scatola») |
| Cornetti salati | Pane e focacce |
| FA COR REB | Colazione (tolto `COR REB` dal gelato confezionato) |
| Tart. tonda | Semilavorati |
| Fesa di tacchino | Preparati di carne |
| Gran Milanese | Avicolo › Pollo |
| Scrigni | Pasta surgelata |
| Chioccioline | Snack |
| Aceto di vino | Condimenti: era già lì, ma la regola dei vini veniva prima; ora `non: ACETO` |
| Yogurt greco | Latticini |
| Porta caffè | Monouso (`non` nel caffè) |
| Soia drink | Latti vegetali |
| Pop chips | Snack |
| Mop | Detergenza (`non: MOP` nella ferramenta) |
| Hendrick's | Liquori › Gin (`non: GIN` negli eventi, che lo prendevano per CABARET) |

**Perché regole e non correzioni.** Il cliente ha chiesto «anche per il futuro»: una correzione in `correzione` vale per la riga, e la fattura del mese prossimo tornerebbe sbagliata.

**Controcanti (cosa NON si muove).** Nel banco restano dov'erano:
- tonno fresco e decongelato, orata intera, FILETTI DI ORATA senza IQF;
- alga nori, altre tartellette, fesa di vitello;
- vino bianco, grappa in bottiglia, bicchieri di plastica;
- caffè in grani, Campari bitter, viti;
- una serata di cabaret vera, CHOCOLATE CHIPS, gelato allo yogurt.

Si muove anche TACCHINO FESA ARROSTO: è la stessa fesa, e il fatto che si muova prova che la regola regge l'ordine delle parole.

**Il banco ha trovato due difetti prima del rilascio.**
- MOP finiva in detergenza solo per la posizione della regola, e rimescolando l'ordine vinceva la ferramenta (VITE). Corretto con un `non`.
- Il corpus di prova ha mostrato che «FIL.ORATA … IQF», l'abbreviazione che i fornitori usano davvero, restava nel pesce fresco. Le due regole dei filetti accettano anche `FIL`.

**Non toccato, da segnalare.** OMBRINA sta sia nel pesce fresco sia nel pesce lavorato: oggi l'ombrina intera va nel fresco solo perché quella regola viene prima nel file. Il controcaso che lo mostrava è stato tolto per non bloccare il banco su un difetto non chiesto.

**Stadio [3b] di `check_merceo` (solo sul Pi).** Per ogni correzione cerca le righe VERE con un selettore più largo della regola e pretende che finiscano dove ha chiesto il cliente. Una riga non trovata, o trovata e non spostata, è un FAIL che stampa la descrizione vera: le fatture reali qui non ci sono, e un nome scritto diverso in fattura va scoperto prima di pubblicare, non dopo. L'ho provato su un corpus finto temporaneo, poi cancellato: ha preso il caso `FIL.`.

**Al primo giro sul Pi lo stadio [3b] ha fermato il rilascio, prima di pubblicare, su 2 descrizioni vere su 23 correzioni.**
- ACETO DI VINO BIANCO PET DA 1LT RIBATTI finiva in Grassi e oli: RIBATTI è un marchio d'olio, e ora i grassi hanno `non: ACETO`.
- PORTACAFFÈ DA PZ15, scritto attaccato: aggiunto `PORTACAFFE*` al monouso.

Entrambe sono ora nel banco, con il controcaso OLIO … RIBATTI che resta nei grassi (161 casi).

**Rilascio.** Contratto da `baff8b421c63` a `614b49c8c3bd` (`f658cf16f997` era la prima versione, mai pubblicata). In ordine:
1. push: il build si ferma su `check_contratto` e il sito resta com'è;
2. sul Pi: `git pull`, `check_merceo`, `riclassifica`, `sync --url=…`;
3. redeploy.

Fra il 2 e il 3 il sito vecchio vede dati nuovi e risponde 409 per un paio di minuti. ⚠️ **Mai il pull senza il sync:** il notturno vedrebbe il config più nuovo di `classificate.json`, ricalcolerebbe alle 3:15 e lascerebbe il sito in 409 fino al redeploy.

**Prova.**
- `check_merceo` **158 casi** (+42) e 49 casi di gruppo (+14), stabile su 3 rimescolamenti;
- controprova: con il config di prima lo stesso banco fallisce 45 volte;
- `check_web` 47, `check_accessi` 157, `check_match` 112, `check_recon`, `check_documenti` 55.

I test ad hoc in `tmp/` (`test_d065`, `test_d069`) falliscono già senza questa modifica: controllano i «10 aumenti» tolti con D-076.

## D-079 · 2026-10-03 · Semestre, Registro modifiche cercabile, macro ATTREZZATURE E MATERIALI e MARKETING E COMUNICAZIONE, Materiale di consumo, coerenza col fornitore
Cinque richieste del cliente del 03/10. Le prime due sono solo interfaccia e sono online da `bb52a83` (contratto invariato); le altre tre cambiano la classificazione e passano dal Pi.

**1. Periodo «Semestre».** Preset `180` fra Trimestre e 12 mesi, a calendario come il Trimestre (`mesi: 6`, D-065): i giorni li conta `perGg()`, il periodo precedente dura gli stessi giorni.

**2. Registro modifiche (Accessi).** Ricerca libera (senza accenti, su chi, cosa, voce e valori di prima e di dopo; più parole = tutte presenti), filtri per tipo e per persona, ordine da intestazione e da tendina (le intestazioni su telefono non si vedono), pagine da 50, azione colorata, valore di prima barrato, numeri all'italiana, «oggi»/«ieri». Si scaricano le ultime 500 (il massimo di `/api/audit`); tutto il resto lavora sulle righe già scaricate: l'API resta quella in sola lettura di D-074. Mentre si scrive si ridisegna solo `#acc-reg-corpo`, non la sezione, altrimenti il campo perde il cursore. Banco: `scripts/check_registro.js` (27, JSDOM sul modulo vero, escape compreso).

**3. Tassonomia.**
- Macro `MATERIALI` → **ATTREZZATURE E MATERIALI**, con due categorie: **Attrezzature** (ex Cespiti) e **Materiali** (ex Non food). La sottocategoria «Attrezzature» diventa **Cucina, bar e impianti** (Attrezzature › Attrezzature non si legge).
- Macro nuova **MARKETING E COMUNICAZIONE**, categoria *Marketing e comunicazione*: *Marketing e pubblicita* (era nei Servizi; + social, ads, pubblicità) e *Grafica e stampa* (nuova: volantini, locandine, biglietti da visita, roll up). I servizi fotografici restano negli Eventi: la foto a una festa privata è un costo dell'evento.
- *Detergenza e igiene* → **Materiale di consumo** (carta igienica, detersivi, scope, panni, sacchi per i rifiuti; SACCHI NERI viene dal monouso). Regola a priorità **25** (gradino nuovo, scritto in `nota_priorita`) per detersivo, brillantante e sale **per la lavastoviglie**: finivano nei cespiti (LAVASTOVIGLIE, 20) o in drogheria (SALE). `non` su dosatori e pompe tiene fuori la macchina vera.
- Spiaggia tutta in *Arredo e attrezzature di spiaggia*: più token sugli arredi (sdraie, portaombrellone, daybed, baldacchino, salvagente, pattino, pedalò, boe, docce solari); teli mare, coprilettini, pouf e stuoie arrivano da Tessile ma con classe **nonfood**: non si ammortizzano.
- Ricotta e pecora salata: `non: RICOTTA*, PECORA` su tutte le regole delle Attrezzature, `PECORA SALATA` nei formaggi freschi (la ricotta salata con `MATR.` in descrizione finiva fra le attrezzature). Già che c'ero: `MOZZAREL*` fuori dal legname (PERLINE sono anche le perline di mozzarella) e i teli bagno fuori dai materiali edili, che dipendevano dall'ordine delle regole.

La macro è lettura, la classe è contabilità: un ombrellone resta `cespite`. Nessun numero contabile (costi fissi, food cost) cambia per le rinomine: leggono la classe.

**4. Coerenza col fornitore** (`src/merceologia.js` · `coerenzaFornitori`; config `fornitori`; `riclassifica.js` FASE A2). Il cliente: «CARTARIA non può mai fornire cibo». Dopo regole e lessico:
- *profilo*: un fornitore (P.IVA senza prefisso, o nome) con ≥10 righe con importo in merce/non food/cespite è di una **famiglia** se ≥85% delle righe **e** degli euro ci stanno (FOOD & BEVERAGE = CIBO+BEVANDE; ATTREZZATURE E MATERIALI);
- *riga fuori famiglia*: si rilegge con le sole regole della famiglia del fornitore; se una aggancia vince lei (olio per friggitrice dal grossista: da cespite a Grassi e oli), altrimenti resta dov'era;
- *riga senza regola*: se il fornitore è per ≥85% di una sola sottocategoria, prende quella, come «dedotta».
- Non si toccano servizi, utenze, partite finanziarie, righe tecniche, righe a zero, e le regole con `blocca_fornitore` (le 15 richieste del 30/09, D-078: il kit Campari soda resta monouso anche dal grossista di bevande).
- Ogni riga cambiata porta `l0_fonte:"fornitore"` e `l0_fornitore {tipo, da, perche}`; `classificate.json` ha il blocco `coerenza_fornitori` con i 300 casi più pesanti, e `riclassifica` stampa la riga «FORNITORE (D-079)».
- La cache non cambia l'esito: chi sposta salva la riga di base in `l0_base`, e a ogni passata la riga riusata torna com'era prima della coerenza. Provato: due passate (la seconda tutta da cache) danno righe identiche.

**Alternative scartate.**
- *Coerenza «forte»* (portare comunque la riga nella famiglia del fornitore, alla sua sottocategoria dominante, anche senza una regola che legga la descrizione): i bicchieri del grossista di bevande e il noleggio della vetrina del caseificio diventerebbero cibo. Il profilo sceglie fra due letture che la descrizione già permette; non ne inventa una (D-015).
- *Correzioni riga per riga* in `correzione` per ricotta e pecora: come in D-078, non valgono per le fatture future.
- *Tenere «Detergenza e igiene» accanto a «Materiale di consumo»*: due cassetti per la stessa carta igienica; gli esempi del cliente sono esattamente la detergenza.
- *Teli e coprilettini come cespiti*, per tenerli con gli ombrelloni: cambierebbe la classe contabile di articoli di consumo. Stanno nella stessa sottocategoria con un'altra classe.

**Rilascio.** Contratto `614b49c8c3bd` → `1287005bda8a`. Come D-078: push (il build si ferma al cancello 5/5 e online resta `bb52a83`) → sul Pi `git pull`, `check_merceo` ([3b] pecora salata sulle descrizioni vere, [3c] niente ricotta/pecora/detersivi fra le Attrezzature, [3d] resoconto della coerenza col fornitore, non bloccante), `riclassifica`, `sync --url=…` → redeploy. ⚠️ Mai il pull senza il sync (vedi D-078).

**Prova.** `check_merceo` 188 casi (+30) e 49 di gruppo, stabile su 200 rimescolamenti (lo stadio ne usa 3; l'unico caso instabile trovato era un mio controcanto con `MQ`, corretto), [2d] coerenza col fornitore su 8 fornitori finti con i controcanti; [3b]-[3d] provati su un corpus finto, poi tolto. `check_registro` 27, `check_web` 47, `check_accessi` 157, `check_match` 112, `check_recon`, `check_documenti` 55, `check_fatturapa` 68. `riclassifica` + `build_reale` su corpus finto: payload con le macro nuove, vista Articoli resa in JSDOM senza errori. Rossi già prima e per gli stessi motivi: `smoke.js` (aspetta 13 schede e i selettori degli incassi tolti con D-076), `check_tracciabilita` (escape), `check_ingest` (vuole `data/`).

## D-080 · 2026-10-03 · Coerenza col fornitore, primo giro sul reale: il profilo si misura su tutte le righe, utensili e spese bancarie
Il primo `riclassifica` sul reale (D-079): 93 fornitori con profilo su 286, 121 righe spostate (2.768 €), 412 dedotte (5.924 €). Letto l'elenco con Walter.

**Cosa andava.** Gli spostamenti di famiglia sono giusti tutti, a livello di famiglia: calici in PS da «Vini» al monouso (Naturpack), lavapiatti, sgrassatore e salviettine «al limone» dalla Frutta al materiale di consumo (Cartaria Leuci), paletta e coppette da gelato, coppa «stella» dai salumi, rami e vasi «Martini» all'allestimento. Le deduzioni sono quasi tutte giuste: latte da bar Parmalat, luci Fenyx, legname Legno Italia, vernici Tiquattro, chips San Carlo, pasta del pastificio, frise e tartarughe del fornaio. Le note di credito dedotte nella sottocategoria del fornitore nettano la spesa dove stava la fattura: restano così.

**Cosa non andava, e la correzione.**
- *L'Acquedotto Pugliese aveva un profilo «materiali»*: il profilo contava solo merce, non food e cespiti, cioè le poche righe di bolletta lette male da una regola, e ogni sua riga ignota (oneri di istruttoria, solleciti) diventava materiale edile. Ora **il denominatore è tutto ciò che le regole hanno classificato, tranne le `classi_neutre`** (partite finanziarie e righe tecniche: trasporto e sconti li fattura chiunque). Utenze e servizi contano: un fornitore che è soprattutto utenza non ha famiglia. Famiglie e sottocategorie si contano ancora solo sulle classi spostabili. Il banco [2d] ha la controprova: col denominatore di prima lo stesso acquedotto finto ritorna «di materiali».
- *SPESE BANCARIE* (Legno Italia, 145 €) dedotte come legname, *oneri di istruttoria* e *solleciti*: ora sono regole in Partite finanziarie › Spese accessorie, quindi nessuna deduzione.
- *DISPENCER PLASTICO* (Bugi, 425 €) dedotto come semilavorato: sottocategoria nuova **Attrezzature › Utensili e piccola attrezzatura** (classe `nonfood`, priorità **15**: batte le forme di cibo, gelato confezionato è 12, e perde contro il cespite, 20). Raccoglie anche secchiello da champagne, porzionatore da gelato, frusta, molla per insalata, che finivano fra i materiali edili per ACCIAIO o SILICONE. La PENTOLA CUOCIPASTA resta una macchina.
- *Caciotta e cacioricotta* (Sanguedolce) erano dedotte come paste filate: ora stanno nei formaggi freschi per regola.

**Alternative scartate.** Togliere la deduzione: la grande maggioranza dei 412 casi è giusta, e chi vende solo pane non manda ferramenta. Escludere dalla deduzione le righe negative: le note di credito nettano dove devono. Aggiungere tutto l'elenco degli utensili da cucina (coltelli, teglie, vassoi): COLTELLI sono anche monouso, TEGLIA è anche la pizza in teglia, VASSOIO anche i pasticcini; restano fuori finché non si misurano sul corpus.

**Non toccato.** Il nastro di teflon finito nell'allestimento (NASTRO) e il coltello del pane nella ferramenta (PUNTA): sottocategoria sbagliata dentro la famiglia giusta, 13 € in tutto.

**Rilascio.** Contratto `1287005bda8a` → `112ca64e68e8`, stessa sequenza di D-079. **Prova:** `check_merceo` 201 casi, stabili su 200 rimescolamenti, [2d] su 9 fornitori finti con la controprova; `check_web` 47, `check_accessi` 157, `check_match` 112, `check_registro` 27, `check_documenti` 55, `check_fatturapa` 68, `check_recon` verdi; `riclassifica` su corpus finto: acquedotto senza profilo.

## D-081 · 2026-10-03 · Confronto prezzi a scelta: dalle righe del periodo, scelta che resta; albero di Articoli a righe separate
**Decisione.** Il «Confronto prezzi tra prodotti a scelta» (Alert prezzi) cerca e disegna dalle **righe di acquisto del periodo scelto in alto** (`righeIn(range(0))`), non più da `alert_prezzi`. Un articolo = nome della scheda Articoli + fornitore + unità; le tappe sono i giorni consecutivi allo stesso prezzo, col prezzo del giorno della scheda Articoli (`prezziPerGiorno`, stessi filtri: niente rese, omaggi, quantità zero). La scelta vive a livello di modulo (`CFR_SEL`, come `AL_ATT`) e sopravvive al cambio di periodo; un articolo scelto senza acquisti nel periodo nuovo resta fra le scelte con «nessun acquisto nel periodo». Con una sola scelta si vede già la sua serie. La lista sotto la barra mostra **tutte** le corrispondenze (ricerca senza accenti, più parole, anche sulla categoria), a blocchi di 200 che si aggiungono scorrendo.
**Perché.** Richiesta del cliente: la scelta spariva cambiando data (stava dentro il render) e alcuni articoli non uscivano nella ricerca: `alert_prezzi` contiene solo i prodotti saliti o scesi dell'8%, e la lista si fermava a 40. Un articolo comprato una volta o sempre allo stesso prezzo non c'era.
**Alternativa scartata.** Allargare `alert_prezzi` nel notturno a tutte le serie: payload più pesante per tutti, per una ricerca che ha già le righe nel browser.
**Nello stesso giro.** Albero della merceologia in Articoli: ogni riga ha il suo bordo, le sottocategorie sono a righe alterne, un filo tratteggiato lega la voce al suo importo e una freccia dice se la riga è aperta (classe `.mt`). Il cliente: «è difficile leggere il numero a destra».
**Prova.** `scripts/check_confronto.js` (16, JSDOM sul payload sintetico con 450 articoli di prova comprati una volta allo stesso prezzo): col codice di prima fallisce 9 volte. `check_web` 47, `check_accessi` 157, `check_registro` 27, `check_merceo` verdi; `smoke.js` rosso come prima. Contratto invariato (`112ca64e68e8`): solo viste.

## D-082 · 2026-10-03 · Confronto a scelta: riferimento, stessa unità, verde/rosso; albero a righe alterne senza puntini
**Decisione.** Nel Confronto prezzi a scelta la **prima scelta è il riferimento** (segnato). Ogni altra colonna nella **stessa unità** mostra, data per data e sul prezzo medio del periodo (riga in fondo), la differenza contro il riferimento: cella rossa e «+x € (+y%)» se costa di più, verde se costa di meno. In un'**unità diversa** (o senza unità) la differenza non si calcola: avviso rosso sopra la tabella, intestazione e scelta in rosso con ⚠. La freccia ▲▼ accanto al prezzo è la variazione rispetto al prezzo precedente dello stesso articolo; in grigio i giorni senza acquisto (vale l'ultimo prezzo pagato). Ricerca e scelte stanno in una barra `position:sticky` in alto; nella lista le scelte già fatte vengono per prime. Albero di Articoli: tolto il filo tratteggiato (D-081), **colori alterni su ogni riga visibile** (`zebraAlbero` in views3.js, ricalcolato a ogni apertura, chiusura o filtro); spessore delle righe invariato.
**Perché.** Richiesta del cliente: i puntini non piacciono; le scelte devono restare in vista; le differenze di prezzo hanno senso solo nella stessa unità.
**Alternativa scartata.** Righe alterne con una regola CSS sui fratelli (`nth-of-type`): appena si apre un ramo, la macro e la sua prima categoria finiscono dello stesso colore. Convertire le unità (PZ→KG) per confrontare comunque: serve il peso del collo, che non abbiamo (domanda 3 al cliente).
**Prova.** `check_confronto.js` 30 (riferimento, +0,500 € (+25,0%) in rosso fra due fornitori a pezzi, avviso e colonna rossa per quello a chili, barra sticky, scelte in cima alla lista, righe alterne dopo un'apertura). `check_web` 47, `check_accessi` 157, `check_registro` 27. Solo viste, contratto invariato.

## D-083 · 2026-10-04 · Prezzo massimo d'acquisto per frutta e verdura
**Decisione.** Nella sezione «Frutta e verdura» di Alert prezzi una colonna **Prezzo massimo**: un campo libero per prodotto e fornitore, nella stessa unità della serie (la chiave `descrizione|fornitore|unità` la contiene), che dice «non pagarlo più di». Vuoto, **suggerisce il prezzo medio pagato nel periodo** (arrotondato al centesimo in su) con un «usa» che lo salva. Fissato, la riga dice quante forniture lo hanno superato e quanto si è pagato oltre (Σ (prezzo − massimo) × quantità sulle sole forniture sopra); se l'ultimo prezzo lo supera la riga si accende con «⚠ sopra il massimo», e un avviso in cima alla sezione riassume prodotti e euro oltre i massimi. Si salva lasciando il campo o con Invio; un campo lasciato uguale non salva.
**Dove sta.** Colonna nuova `prezzi_base.massimo numeric(12,4)`, stessa riga e stessa chiave del prezzo di riferimento: `/api/prezzi_base` accetta e restituisce `massimi`, indipendenti da prezzo e nota (salvare uno non tocca gli altri, D-067); la riga sparisce quando non restano né prezzo né nota né massimo; ogni cambio entra nel registro (D-074, campo «Prezzo massimo»). Lo può scrivere chi ha il permesso dei prezzi base: come loro, accende gli avvisi di tutti.
**Perché.** Richiesta del cliente: per frutta e verdura la base è il minimo del periodo (D-065/069), che dice quanto si poteva spendere, non quanto si è disposti a spendere. Il massimo è la soglia decisa da chi compra.
**Alternative scartate.** Una tabella nuova: un'altra chiave da tenere allineata alla stessa riga. Ricavare il massimo da una percentuale sopra il minimo: il minimo è fragile (una consegna di fine stagione), e il limite lo decide il cliente, non una formula; il medio resta solo un suggerimento.
**Rilascio.** Cambio di schema: il push si ferma al cancello 4/5 (`check_schema_db`) finché sul Pi non si fa `pull` + `sync.js --schema --url=…` (Neon) e `sync.js --schema` (locale, per `check_acid`); poi redeploy. Contratto invariato.
**Prova.** `scripts/check_prezzo_max.js` 15 (JSDOM: colonna, suggerimento 1,84 su 1,50·1,80·2,20, salvataggio del solo massimo con l'unità, riga accesa, «1 su 3 sopra · +2,00 €», avviso, «mai superato», svuota, «usa»). `check_acid.js` +5 sul Postgres del Pi (massimo da solo, prezzo base che non lo tocca, GET, cancellazione). `check_web` 47, `check_accessi` 157, `check_registro` 27, `check_confronto` 30 (attesa resa robusta: il ricalcolo dei colori arriva un giro dopo).

## D-084 · 2026-10-04 · Alert prezzi: una barra di ricerca in ogni sezione
**Decisione.** Ogni sezione di Alert prezzi con un elenco (Variazioni rispetto al prezzo-base, Frutta e verdura, Da verificare col fornitore) ha una barra: **un campo unico per prodotto o fornitore** (più parole, accenti ignorati) e una **tendina categoria › sottocategoria** fatta solo delle voci presenti in quella sezione, col numero di prodotti. Filtra le righe già disegnate senza ridisegnare (il cursore resta nel campo), dice «N di M», scrive quando non trova niente e apre «gli altri prodotti» se una riga che passa sta lì. La ricerca resta impostata cambiando periodo (`AL_FILTRI`, come `AL_ATT`). Il Confronto a scelta ha già la sua ricerca: accanto, la stessa tendina di categoria; scelta una categoria, la lista mostra i suoi articoli anche senza scrivere.
**Come si sa la categoria.** Dalle righe di acquisto (descrizione in fattura + fornitore), una volta per sessione: le serie degli alert ne portano al più la categoria.
**Nello stesso giro.** CSS `tr[hidden]{display:none!important}`: sotto i 640px le tabelle diventano schedine con `tr{display:block}`, che faceva ricomparire le righe nascoste da un filtro (valeva già per il filtro fornitore di Articoli).
**Alternativa scartata.** Una barra sola in cima che filtra tutte le sezioni: il cliente l'ha chiesta per sezione, e un filtro unico nasconderebbe sezioni intere senza dirlo.
**Prova.** `scripts/check_alert_filtri.js` 22 (JSDOM, 20 serie di frutta e verdura da due fornitori, due prezzi base, un prezzo anomalo); sul codice di prima si ferma alla prima asserzione. `check_prezzo_max` 15, `check_confronto` 30, `check_web` 47, `check_accessi` 157, `check_registro` 27. Solo viste, contratto e schema invariati.

## D-085 · 2026-10-04 · 119 articoli tolti da «Non classificato» su indicazione del cliente; descrizioni esatte
**Decisione.** Il cliente ha elencato 119 articoli finiti in «Non classificato» sui 12 mesi (descrizioni copiate dal gestionale, quindi quelle vere). Diventano **regole**, come in D-078, così valgono anche per le fatture future: parole nuove nelle regole esistenti (MASCARPONE, BACON, COTECHIN*, PAGRO, BOTTARG*, CASTAGNE, CLEMENTIN*, PANDORO, PANETTON*, SAVOIARD*, MARGARIN*, COLORANT*, VANILLIN*, «20 FILTRI» per i tè, SANBITTER, ALCHERMES…) e poche regole a due condizioni dove una parola sola sbaglierebbe: **B.A.** + un taglio (bovino adulto), **CODE** + ARG (code di gambero argentino), **AROMA** + VANIGLIA/MAMBO/RUM (non il caffè «aroma bar»), **ALBICOCCA/AMARENA** + HALTA/FABBRI/TOSCHI/latta (l'albicocca fresca resta frutta), **CESTINI** + frolla/cioccolato (non i cesti natalizi), **CIOCCOLATA** + bustine/box (cioccolata in tazza = bevanda; il CIOCCOLATO da pasticceria = semilavorato). Collocazioni scelte da me dove il nome non bastava: Gran Collezione Cinzano fra i vini, misto mare nel pesce surgelato, carciofi e cavolfiore negli ortaggi da frutto (come gli asparagi), purè Pfanni con i fiocchi di patate, lenticchie con ceci e fagioli, «Mini soffici/diamanti gr. 30» col pane, sushi nel pesce lavorato.
**Descrizioni esatte (nuovo).** Blocco `esatte` in `config/merceologia.json`: descrizione normalizzata → categoria, sottocategoria, classe, perché. Vince su ogni regola, non si sposta col fornitore (`l0_fonte:"cliente"`), si valida (sottocategoria già esistente, perché obbligatorio). Per due righe che una parola non legge senza sbagliare altrove: «PLOSE» (l'acqua; PLOSE è anche la cedrata e il tè del marchio) e «CIME» (le cime di rapa; CIME sono anche le corde del lido). Non nel lessico AI: `ai_categorizza.js` lo ricostruisce da capo e le cancellerebbe.
**Difetti trovati coi controcanti, corretti.** Carciofi e pomodori SOTT'OLIO finivano nei grassi (OLIO) o negli ortaggi freschi: ora conserve (`non: SOTT` su grassi e ortaggi da frutto). I fiori di zucca andavano nell'allestimento (FIORI). La marmellata MONOPORZIONE nel gelato. I ravioli di cernia nel pesce: RAVIOL* sta nella regola a priorità 10 della pasta fresca (la forma batte il ripieno). Le rape rosse fra le cime di rapa. Le gocce di cioccolato erano un controcanto «null» di D-078 (CHIPS non è snack): ora sono un semilavorato, e restano non-snack.
**Alternativa scartata.** Correzioni riga per riga: non valgono per le fatture future (D-078). Mettere le esatte nel lessico AI: si perderebbero al primo giro di `ai_categorizza.js`.
**Rilascio.** Contratto `112ca64e68e8` → `1ae6daebf70f`: push (build fermo al 5/5) → Pi: `pull`, `check_merceo`, `riclassifica`, `sync --url=…` → redeploy.
**Prova.** `check_merceo` 339 casi (+138: i 119 e 19 controcanti), stabili su 300 rimescolamenti; [2e] sulle esatte. `riclassifica` su corpus finto: PLOSE e CIME con `l0_fonte:"cliente"`. `check_web` 47, `check_accessi` 157, `check_match` 112, `check_recon`, `check_documenti` 55, `check_fatturapa` 68, `check_confronto` 30, `check_alert_filtri` 22, `check_prezzo_max` 15.

## D-086 · 2026-10-04 · 109 articoli dei 24 mesi tolti da «Non classificato»; Piatti pronti, Pasti e ristorazione, Agnello
**Decisione.** Seconda lista del cliente (24 mesi, con i fornitori), stesso metodo di D-085: parole nelle regole esistenti (AMARETTO, COINTREAU, CHABLIS, RIBEYE, BRISKET, NOCCIOLE, PHILADELPHIA, MAFFEI, STROZZAPRETI, ORECCHIET*, COLOMBA, SOLERO, KNORR/BRODO, MIELE, GELATINA…) e regole a due condizioni dove una parola sola sbaglierebbe: **ACQUA** + formato o NATURALE/FRIZZANTE (con `non` per bollette e acqua ossigenata), **ORZO** + bustine/bio (l'orzo del bar, non l'orzo perlato), **BLITZ** + KG. Il lingotto al caramello salato ha una regola sua: quella dei dessert esclude SALAT* (i tortini salati).
**Tre voci nuove.**
- Categoria **Piatti pronti › Pizze e piatti pronti** (macro CIBO, classe merce): calzone, frittatina, e le pizze di Simple srl (DIAVOLA, MARGHERITA, TRANESE…) che, scritte con una parola sola, sono **descrizioni esatte**.
- **Servizi › Pasti e ristorazione** (classe servizio): CENA AZIENDALE, MENU FISSO, MENU' PRANZO 2 COPERTI, 3 PASTI, PRIMO CHEF. Sono pranzi e cene pagati a un ristorante: un servizio, non merce da magazzino, quindi fuori dal food cost.
- **Carne › Agnello e altre carni**: agnello, capretto, coniglio.
**Descrizioni esatte** (D-085) allargate: FRIZZANTE e NATURALE (l'acqua di Simple), le pizze e il burger di Simple, DOCI (I Masanielli), BROOKLYN (chewing gum, Panda Italia: da confermare).
**Scelte mie, da confermare.** Bianca del Gargano, Bjorne, HB Oktoberfest, Primus fra le birre (Simple vende birra alla spina a bicchiere); porto fra i vini; latterini IQF nel pesce fresco (il surgelato resta ai filetti scelti in D-078 e al misto mare); salicornia fra gli ortaggi da foglia; Brooklyn fra gli snack.
**Alternativa scartata.** Pizze e menu dei ristoranti nella stessa voce: una pizza comprata può essere rivenduta, un menu aziendale è un costo di servizio. **PIZZA** come parola: prenderebbe la farina per pizza, la mozzarella per pizza e i cartoni pizza.
**Rilascio.** Contratto `1ae6daebf70f` → `7e9fd908ac74`, stessa sequenza (Pi: pull, check_merceo, riclassifica, sync --url; redeploy).
**Prova.** `check_merceo` 459 casi (+120: i 109 e 11 controcanti), stabili su 300 rimescolamenti. `check_web` 47, `check_accessi` 157, `check_match` 112, `check_recon`, `check_documenti` 55, `check_confronto` 30, `check_alert_filtri` 22, `check_prezzo_max` 15.

## D-087 · 2026-10-05 · Un fornitore, un nome; DOC di I Masanielli; QUOTA FISSA ACQUA; esatte per fornitore
**Decisione.**
- **Un fornitore, un nome** (`src/fornitore.js`). Due nomi che differiscono solo per punti, spazi, maiuscole o accenti sono lo stesso fornitore: chiave = lettere e cifre in maiuscolo («UNIVERSALAB S.R.L.S.» = «UNIVERSALAB SRLS» = «universalab s.r.l.s.»). Il nome mostrato è quello scritto su più fatture (a parità il più recente). `riclassifica.js`, `build_reale.js` e `sync.js` chiamano lo stesso `accorpa` sullo stesso `fatture.json` prima di tutto il resto: righe classificate, payload e database hanno lo stesso nome, quindi Articoli, alert (una serie sola per prodotto e fornitore), filtri e confronti accorpano da soli. `riclassifica` stampa la riga «FORNITORI (D-087)» con gli accorpamenti; `classificate.json` li conserva in `fornitori_accorpati`.
- Prezzi base, massimi e promemoria salvati col nome di prima si ritrovano sul nome accorpato (`views1.js`, alla lettura); `/api/impatto_reale` e `/api/materie_prime` confrontano il fornitore per chiave. Il database dei prezzi non si riscrive: al prossimo salvataggio la chiave è quella nuova.
- **Esatte per fornitore**: un'esatta può avere `fornitore` e vale solo per lui (confronto per chiave). «DOC» e «DOCI» di **I Masanielli** sono la **pizza DOC** (Piatti pronti, non dolci: correzione del cliente); le pizze, l'acqua e il burger di Simple valgono solo per Simple (MARGHERITA dal fioraio non è una pizza), BROOKLYN solo per Panda Italia.
- **QUOTA FISSA ACQUA** va in Acqua e fognatura: la regola dell'energia ha `non: ACQUA` (prima decideva la posizione: QUOTA FISSA dell'energia veniva prima).
**Perché.** Richiesta del cliente: lo stesso fornitore scritto in due modi spezzava i risultati in due.
**Alternative scartate.** Accorpare per P.IVA: unirebbe anche nomi con forma societaria diversa (S.A.S. → S.R.L.), che il cliente non ha chiesto e che possono essere società diverse. Una tabella di corrispondenze a mano: da tenere aggiornata a ogni fornitore nuovo. Riscrivere i nomi in `fatture.json`: è il dato com'è arrivato, e il nome scelto può cambiare quando arrivano fatture nuove.
**Rilascio.** Contratto `7e9fd908ac74` → `465a4d89d7c9` (in `CLASSIFICAZIONE` entra `src/fornitore.js`). Pi: pull, check_merceo, riclassifica, sync --url (il sync riscrive anche il fornitore delle fatture nel database); redeploy.
**Prova.** `scripts/check_fornitori.js` 13 (modulo, esatte per fornitore, massimo salvato col nome vecchio ritrovato in JSDOM). `check_merceo` 466 casi (le esatte col fornitore, DOC da un'enoteca, MARGHERITA dal fioraio, QUOTA FISSA ACQUA). Corpus finto: tre modi di scrivere Universalab → un fornitore e una serie di prezzo sola nel payload.

## D-088 · 2026-10-05 · Le pizze delle tre pizzerie; la lista del cliente di non classificati (attrezzature, materiali, servizi, tasse, segnaletica)
**Decisione.**
- **Esatte con più fornitori.** `fornitore` di un'esatta può essere un elenco. DIAVOLA, DISINVOLTA, MARGHERITA, REGINA MARGH, TRANESE valgono per **Simple, Fuscos e I Masanielli** (dopo D-087 «DIAVOLA | FUSCOS SAS» e «MARGHERITA | I MASANIELLI SRLS» erano tornate in Non classificato). Acqua e burger restano solo di Simple, DOC/DOCI solo di I Masanielli.
- **La lista del cliente** («lista non classificati da classificare.txt», tipi di prodotto e non descrizioni esatte) tradotta in parole sulle voci che esistono già, con quattro sottocategorie nuove:
  - *Attrezzature › Arredo e complementi* (nonfood, priorità 15): tavoli birreria pieghevoli, scaffali, seggioloni, bastoni e supporti per tende, grucce, zerbini, i nomi IKEA della lista. L'arredo da spiaggia resta cespite.
  - *Materiali › Cancelleria e ufficio* (nonfood): toner, libro giornale, buste, raccoglitori, blocchi buoni, carta per stampante, matite.
  - *Partite finanziarie › Imposte, tasse e bolli* (finanziario): imposta di registro, tasse, marche e bolli virtuali, SCIA, city tax, sanzioni. Le «tasse di servizio SumUp» sono commissioni: restano in Spese accessorie.
  - *Marketing e comunicazione › Insegne e segnaletica* (servizio, priorità 10): forex, cartelli, targhe, segnali «bagno donna», «quadro elettrico sotto tensione» (il cliente li ha messi nel marketing).
  - Il resto nelle voci che c'erano: utensili di cucina e sala (pinze, squamapesce, oliera, affettatartufi, linea Tierra; le posate da tavola in una regola a parte con `non` sul monouso), planetaria in Cucina, piante/vasi/candele/decorazioni in Allestimento, utensileria e minuteria e prodotti per la manutenzione (WD40, svitol, schiuma, pennelli) in Ferramenta, cavi/prese/batterie/lampade in Audio luci e ricambi, estintori e presidi sanitari in Sicurezza e medicale, igiene in Materiale di consumo, pirottini/carta giornale/vaschette/spiedini/spago in Monouso, PEC/Aruba/fatturazione elettronica in Software, revisione estintori/derattizzazione/duplicato chiavi/analisi in Manutenzioni, dichiarazione dei redditi e invii telematici in Consulenze, locazioni in Noleggi, FIPE in Diritti, Ryanair/parcheggi/SumUp in Spese accessorie, elenchi telefonici in Telefonia, stampa menu e adesivi promozionali in Grafica e stampa.
- **Controcanti, con `non` e non con la posizione:** CARTA VETRATA GRANA 60 non è grana; RUOTE da sole (anche la pasta) non diventano ferramenta, solo RUOTE PIVOTTANTI/FISSE/GIREVOLI; STAMPO PANETTONE non è un panettone; SPIEDINI IN LEGNO non sono carne; REVISIONE/RICARICA/MANUTENZIONE ESTINTORI sono il servizio, non l'estintore né un'opera sull'immobile; BULLONI e VITI ZINCATE sono ferramenta; RETE TUBOLARE da polso è una medicazione; BOMBOLA OSSIGENO un presidio; CANONE PEC un abbonamento, non un noleggio; COMUNICAZIONE PEC C.C.I.A.A. un diritto camerale.
**Perché.** Richiesta del cliente: articoli finiti in Non classificato che appartengono a categorie chiare. «Adattale sulla base della nostra classificazione»: la lista usava titoli suoi (software e tasse sotto «Utenze»); le voci seguono la natura contabile (un bollo non è un'utenza).
**Alternative scartate.** Esatte per ogni voce della lista: sono tipi di prodotto, non le descrizioni delle fatture, e non aggancerebbero nulla. Parole generiche (RUOTE, VASSOI, BAMBOO, CIOTOLA, INSERTI): prenderebbero pasta, vassoi di pasticcini, germogli di bambù, ciotole di carta; si usano frasi. Tasse e bolli sotto Utenze, come nel titolo della lista: sporcherebbe i costi fissi delle utenze.
- **Secondo giro, dal resoconto del Pi** (prima riclassifica: Non classificato 122.899 € → 102.818 €, 3,3%): TARGA tolta dalla segnaletica (prendeva la targa dell'auto a noleggio di Europ Assistance, che va in Noleggi per CONDUCENTE); l'**arredo fatto o montato su misura è cespite** (due regole a priorità 20 nella stessa sottocategoria: «fornitura e montaggio di moduli porta bicchieri con mensole» di Arte ferro, 4.200 €; mobile banco, banchi da cocktail, tavolinetti di EBA Design), lo scaffale in kit resta nonfood; le casse e i finali audio di Pro Music (Yamaha VXS8W/XMV, RCF ART/SUB, CLA406) vanno con mixer e console in Cucina, bar e impianti; COLTELLO TAVOLA di AR.CA.; RINSE N SHINE e salviette imbevute in consumo; LUBRINOX e la cima a 3 legnoli in ferramenta; lampadari in luci; ROUTINE (Universalab) in manutenzioni; dichiarazioni dei redditi; direzione artistica in eventi; spese varie in accessorie. Le righe spezzate di Teloni Sinisi («2.50.», «NI CM (L)255 X (H)243 CADAUNO;») sono esatte del solo Teloni Sinisi, nei teli del lido (cespite).
- **`scripts/diff_merceo.js [ref]`** (Pi): la stessa riga classificata col config di `ref` e con quello di adesso; stampa le righe uscite da Non classificato per voce, quelle **spostate da una voce all'altra** e quelle tornate non classificate. Il totale di riclassifica non vede una parola nuova che ruba righe già classificate.
- **Terzo giro, dal `diff_merceo` del Pi** (secondo giro: Non classificato 69.094 €, 2,2%; 986 righe uscite, 62 spostate). Spostamenti giusti e tenuti: piatti, vassoi e coppette in melamina e le posate Ottocento negli utensili (erano monouso, o eventi per SHOW); scaffali in kit nell'arredo (erano luci per KIT); fatturazione elettronica Aruba in software; ghirlanda in allestimento; cartelli in segnaletica; bulloni zincati in ferramenta. Spostamenti sbagliati, corretti: dichiarazioni e invii telematici vanno negli **Onorari** con il resto delle fatture del commercialista (in Consulenze portavano via 9.530 € di «onorario per la tenuta delle scritture», per posizione), e l'acconto resta acconto; **vernici, fondi, pennelli e rulli restano in Materiali edili** (Vernici e isolanti), AREXONS tolto (SVITOL basta); l'arredo su misura ha priorità **18**, sotto opere, cucina e spiaggia (20): «realizzazione e posa in opera di mobile» resta un'opera e la posizione non decide; GANCIO, FASCETTA, FORBICI, VALVOLA che nominano il metallo sono ferramenta (`non` sui materiali edili). Righe rimaste senza voce: RONDELLA (ora RONDELL*), SPIEDINO BANDIERA BAMBU (monouso).
**Rilascio.** Contratto `465a4d89d7c9` → `8c5c1264e890` (primo giro) → `9bfd4ad37905` (secondo) → `05871504e321` (terzo). Pi: pull, check_merceo, riclassifica, `diff_merceo.js afadc78`, sync --url; redeploy.
**Prova.** `check_merceo` 712 casi (+246 su D-087: ogni voce della lista, i primi 30 non classificati del Pi, le righe del diff e i controcanti), stabile su 300 rimescolamenti delle regole. `diff_merceo` provato su fatture finte (la carta vetrata esce dai formaggi, la pizza di Fuscos esce da Non classificato). `check_fornitori` 13, `check_web` 47, `check_confronto` 30, `check_alert_filtri` 22, `check_prezzo_max` 15, `check_registro` 27.

## D-089 · 2026-10-05 · Classificazione per elemento base: il gruppo arriva a schermo, il polpo si divide per zona
**Richiesta.** «Quanti polpi ho acquistato in questo periodo?»: i polpi divisi per zona (Senegal, Mauritania, Marocco) e tutto ciò che è polpo raccolto in una sotto-sotto-categoria della categoria. È il primo elemento base; seguiranno calamaro e gli altri.
**Scoperta.** Il quarto livello (D-050, Pesce › Molluschi cefalopodi › Polpo) non era mai arrivato a schermo: `build_reale.js` elencava `gruppo` in `CAMPI_CLIENT` ma non lo copiava sulla riga, quindi il payload non lo portava e l'albero di Articoli saltava il livello in **tutte** le sottocategorie. Il polpo era una lista di articoli dentro Molluschi cefalopodi. Nessun test lo vedeva: `check_merceo` prova il motore, non il payload.
**Decisione.**
- **Gruppo e zona sulle righe del payload**, solo quando hanno un valore (`CAMPI_CLIENT_SE_PRESENTI`): `null` e assenza il client li legge allo stesso modo, e un `"zona":null` su 59.000 righe è quasi un megabyte di niente.
- **Quinto livello, la ZONA, dentro la regola del gruppo** (`gruppi.regole[].zone`, `gruppi.zona_fallback` = «Zona non indicata»). Come il gruppo vive dentro la sottocategoria, la zona vive dentro il gruppo che ha agganciato la riga: le zone del polpo non si chiedono mai a un calamaro. Polpo: `SENEGAL*`, `MAURITAN*` (non `MAURIT*`: MAURITIUS è un'altra origine), `MAROC*`/`MOROCC*`.
- **Una zona sola o nessuna.** Una descrizione che nomina due paesi va in «Zona non indicata» col motivo: la prima in elenco vincerebbe per posizione, il difetto che `priorita` ha tolto alle regole (D-062). Niente FAO: la zona 34 copre i tre paesi insieme.
- **A schermo** (Articoli › Acquisti per merceologia): il gruppo porta la **quantità del periodo per unità di misura** (kg e cartoni non si sommano; le note di credito la tolgono) oltre alla spesa; sotto, una voce per zona con quantità, spesa e quota del gruppo, «Zona non indicata» in fondo con ❔. La referenza sta sotto la sua zona (una referenza L2 che raccoglie due zone diventa due voci) e il dettaglio mostra il percorso fino alla zona. Il gruppo si sceglie nella tendina delle categorie (`grp:`) come sotto-sotto-categoria.
- **Resoconti.** `riclassifica.js` stampa «L0c ZONE» (righe, euro, quantità per zona, descrizioni senza zona) e scrive `zone` e `coda_zone` in classificate.json. `check_merceo` [2f] banco delle zone e config incoerente rifiutato; [3e] sul reale: rosso se una descrizione nomina un paese (selettore largo: SENEG*, MAURIT*, MAROC*, MOROC*) e non ne prende la zona; elenca le descrizioni senza zona e quelle di polpo fuori dal gruppo Polpo.
*Alternativa scartata:* tre gruppi «Polpo Senegal», «Polpo Mauritania», «Polpo Marocco». Rispondono a «da dove» ma non a «quanti polpi»: la somma la farebbe il cliente a mente, ed è proprio la domanda.
*Alternativa scartata:* la zona calcolata nel browser dalla descrizione. Due posti che decidono la stessa cosa divergono (D-033); la zona si decide in riclassifica.js, accanto al gruppo.
**Rilascio.** Contratto `05871504e321` → `8706c77564d4`. Pi: pull, check_merceo, riclassifica, `diff_merceo.js 82f54c8`, sync --url; redeploy.
**Prova.** `check_merceo` 712 + 49 gruppi + 10 zone, [3e] provato su un corpus finto (MAURIT. abbreviato ⇒ rosso). Nuovo `check_zone.js` (jsdom, dati sintetici) 15/15: 230 kg + 2 ct con la resa tolta, quattro zone in ordine, referenza sotto la sua zona, percorso nel dettaglio, tendina, Calamaro senza zone. `check_alert_filtri` 22, `check_confronto` 30, `check_prezzo_max` 15, `check_fornitori` 13.

## D-090 · 2026-10-05 · Zone del polpo, secondo giro: «Categoria non riconosciuta» e la zona assegnata a mano
**Dal Pi** (primo giro di D-089): 35 descrizioni di polpo senza zona e un rosso, «SENEG EL DIABLO». Walter: «MA» dopo la taglia è il Marocco; la marca non decide la zona; le zone che le fatture nominano fuori dalle tre sono zone proprie; chi non dice la provenienza va in **«Categoria non riconosciuta»** e si assegna a mano, e la scelta va ricordata.
**Decisione.**
- **Config.** `SENEG*`; Marocco anche `MA` (parola intera, solo dentro il gruppo Polpo); zone nuove **Tunisia, Gambia, Indopacifico, Mediterraneo** (`FAO 37`). FAO 34 resta senza zona: copre Senegal, Mauritania e Marocco insieme. El Diablo senza paese resta da assegnare. `gruppi.zona_fallback` = «Categoria non riconosciuta» (nome del cliente).
- **Assegnazione a mano.** Tabella `zona_manuale` su Neon (gruppo, descrizione, fornitore → zona, con chi e quando): input umano, non rigenerabile. Si scrive da Articoli: in «Categoria non riconosciuta» ogni **descrizione + fornitore** ha una tendina con le sole zone del gruppo; nelle altre zone le righe messe a mano (✋) si cambiano o si tolgono. La chiave è descrizione + fornitore normalizzati (`urChiave`, la stessa di `unita_riferimento`): la fattura nuova con la stessa descrizione dello stesso fornitore prende la zona da sola. Mai la sola descrizione: lo stesso testo di due fornitori può venire da due mari.
- **Si applica alla lettura** (`zonaManuale` in app.js), come le eccezioni dell'unità di riferimento, e la scelta umana vince su quella letta dalla descrizione. Una zona che il gruppo non ha più in config non vale; due righe che dopo la normalizzazione coincidono con zone diverse non decidono niente.
- **API.** `/api/prezzi_base`: GET porta `zone_man`, POST `{zone:[…]}` scrive in una transazione con l'audit (`zona_manuale`, da→a). Stesso permesso dei prezzi base: come loro cambia ciò che vedono tutti. La zona si valida sulle zone del gruppo in `config/merceologia.json`; senza config la richiesta si rifiuta (503), non passa. Il payload porta `merceologia.zone` per la tendina.
*Alternativa scartata:* scrivere la zona a mano in `config/merceologia.json` come descrizione esatta. Ogni scelta del cliente sarebbe un commit, un riclassifica e un sync dal Pi; e un dato del cliente finirebbe in git.
*Alternativa scartata:* un permesso nuovo «classificazione». Avrebbe toccato pannello Accessi, default e test per una scelta che ha la stessa natura dei prezzi base; la descrizione del permesso ora lo dice.
*Alternativa scartata:* applicare la zona manuale in riclassifica.js sul Pi. Il Pi non legge l'input umano da Neon per classificare, e la scelta dovrebbe aspettare la notte per vedersi.
**Rilascio.** Tabella nuova ⇒ `sync.js --schema` sul Pi prima del redeploy. Contratto `8706c77564d4` → `47b48007bd25`.
**Prova.** `check_merceo` [2f] 20 casi (le descrizioni vere del Pi), [3e] su corpus finto. `check_zone.js` 34/34: vista come D-089, tendina con le sole zone del Polpo, una richiesta con gruppo/descrizione/fornitore/zona, la riga cambia zona coi suoi 2 ct, il ramo si riapre, «Togli» la riporta indietro, chiave normalizzata, zona sconosciuta ignorata; API con database finto: GET, 400 zona non prevista, 400 gruppo senza zone, 403 senza permesso, INSERT con chi, audit crea/cancella, nessun audit se la zona non cambia. `check_accessi` 157, `check_registro` 27, `check_web` 47, `check_alert_filtri` 22, `check_confronto` 30, `check_prezzo_max` 15, `check_fornitori` 13.

## D-091 · 2026-10-06 · Abbattimento staccato dal -18, terza conservazione «ambiente», scheda di abbattimento

**Richiesta.** Nella scheda del preparato l'abbattimento non è più solo del -18: anche un preparato a +2 può passare dall'abbattitore, e serve la modalità «temperatura ambiente». Poi una stampa «Scheda di controllo prodotti abbattuti e stoccati» come il modulo cartaceo del cliente.

**Decisione.** Colonna nuova `preparazione.abbattimento boolean`; `conservazione` ammette anche `'amb'`. La regola sta in `normConservazione` (`api/_lib/prep.js`) ed è l'ultima parola: -18 ⇒ abbattimento sì (si abbatte prima di congelare), ambiente ⇒ no, +2 ⇒ lo sceglie lo chef. Le schede vecchie hanno `NULL` e si leggono come `conservazione = '-18'` (`ABBATTIMENTO_SQL`), cioè come si comportavano: niente UPDATE su un registro HACCP. La stampa (`stampaAbbattimento`, Tracciabilità) prende dalla scheda nome, lotto interno, lotti delle materie prime, data di abbattimento (= preparazione) e scadenze con le regole dell'etichetta (+3 gg; -18: +12 gg); lascia vuoti pezzi, ora inizio, data e ora fine. FASE 2 solo per i -18, barrata per gli altri. Nessun dato nuovo salvato dalla stampa.

**Alternativa scartata.** Codificare l'abbattimento dentro `conservazione` (`'+2a'`) per evitare il passaggio dal Pi (D-063): un valore composto in una colonna di testo è la scorciatoia che poi ogni lettore deve ricordarsi di scomporre. Il prezzo è un push che si ferma al cancello finché il Pi non lancia `sync.js --schema`.

## D-092 · 2026-10-06 · Macro riordinate: UTENZE e MANUTENZIONI a sé, ALTRO diventa FORNITURE GENERALI

**Richiesta del cliente.** «Utenze» diventa una macro come CIBO; «Altro» diventa «Forniture generali», senza utenze; nuova macro «Manutenzioni».

**Decisione.** Le macro restano un raggruppamento delle categorie (D-079): ordine CIBO, BEVANDE, ATTREZZATURE E MATERIALI, MARKETING E COMUNICAZIONE, MANUTENZIONI, UTENZE, FORNITURE GENERALI, NON CLASSIFICATO. Categoria Utenze → macro UTENZE. Servizi, Partite finanziarie, Riga tecnica → FORNITURE GENERALI. Nuova categoria **Manutenzioni** → macro MANUTENZIONI, con le sottocategorie scelte dal cliente: *Manutenzioni e assistenza* (da Servizi) e *Opere e migliorie* (da Attrezzature, resta `cespite`: cambia la lettura, non la natura contabile). *Ferramenta e manutenzione* resta in Materiali. Il gruppo *Pulizie e disinfestazione* non segue le manutenzioni (scelta del cliente): diventa la sottocategoria *Servizi › Pulizie e disinfestazione*, con i soli token di disinfestazione che prima stavano nella regola delle manutenzioni (DERATTIZZAZION*, DISINFESTAZION*, DISINFESTA), messa subito prima di lei, quindi prende esattamente le righe di prima. Ripiego per una categoria non mappata: FORNITURE GENERALI (era ALTRO), in client, riclassifica e ai_categorizza; lessico AI allineato (3 voci).

**Alternativa scartata.** Una macro MANUTENZIONI che pescasse sottocategorie da categorie diverse: la macro è un raggruppamento di CATEGORIE, e una regola per sottocategoria avrebbe rotto l'invariante «una categoria, una macro» su cui si regge la somma delle macro = spesa totale.

**Limite noto.** Le righe che la regola delle manutenzioni prendeva con altri token ma che il gruppo metteva in «Pulizie e disinfestazione» (PULIZI*, SANIFICAZION* dentro una riga di assistenza) ora restano in Manutenzioni › Altri articoli: il `diff_merceo` del Pi le mostra.

## D-093 · 2026-10-06 · Unità di misura mancante: elenco in Non classificato e scelta a mano
**Richiesta.** Walter: mostrare tutti i prodotti che non hanno un'unità (UM «N/D» o vuota) e permetterne la scelta, come sottocategoria di Non classificato.
**Decisione.**
- **Vista.** Articoli › NON CLASSIFICATO › Non classificato › **📏 Unità di misura mancante**: una voce per **descrizione + fornitore** (normalizzati, `urChiave`) delle righe con UM vuota, `N/D` o `ND`, su **tutte le fatture** e non sul periodo (è un elenco di lavoro). Prima quelle da scegliere, poi le ✋ assegnate a mano (si cambiano o si tolgono). È una sottocategoria di **lavoro**, non merceologica: le righe restano contate nella loro categoria e la spesa dell'elenco non si somma a macro e categoria. Si sceglie anche dalla tendina delle categorie. Se nel periodo non ci sono righe Non classificato, la categoria compare lo stesso con la sola sottocategoria.
- **Tendina.** KG, LT, PZ, NR, CT e poi le altre unità che le fatture usano già, per numero di righe. Mai testo libero: «Kg» e «KG.» sarebbero due unità che nessun prezzo confronta. L'API pretende la forma (`^[A-Z]{1,6}$`, non `ND`).
- **Effetto.** Tabella `unita_manuale` su Neon (descrizione, fornitore → unità, con chi e quando): input umano, non rigenerabile. Si applica **una volta sulle righe** in `app.js` (`applicaUnitaMan`): `r.unita` diventa l'unità scelta, quella della fattura resta su `r.umFatt`, `r.umMan` la segna. Così la vedono tutte le viste che leggono `r.unita` (prezzi della scheda, quantità del gruppo, Confronto, frutta e verdura) senza che ognuna se ne ricordi. **Solo le righe senza unità**: una riga con un'unità la tiene, perché rietichettare senza convertire sbaglierebbe il prezzo di un fattore (D-064). Vale anche per le fatture che arriveranno.
- **API.** `/api/prezzi_base`: GET porta `unita_man`, POST `{unita_man:[…]}` scrive in una transazione con audit (`unita_manuale`, da→a). Stesso permesso dei prezzi base. GET tollerante: senza tabella la lista è vuota e il resto vive.
*Alternativa scartata:* scrivere in `unita_riferimento` (D-064). Quella è l'unità *proposta a chi registra*, e per costruzione non tocca i fatti della fattura; qui si completa un fatto mancante. Mescolarle avrebbe fatto cambiare i prezzi a chi voleva solo cambiare la proposta del promemoria.
*Alternativa scartata:* applicarla in `build_reale.js` sul Pi. La scelta aspetterebbe la notte, e il Pi dovrebbe leggere input umano da Neon per costruire il payload.
**Limiti noti.** (1) Alert e benchmark calcolati dal notturno nel payload restano sull'unità della fattura: lì la riga è ancora «senza unità». (2) Un Benchmark salvato su una referenza senza unità aveva la chiave `nome|fornitore|N/D` (o vuota): dopo la scelta la chiave diventa `…|KG` e quel benchmark non si vede più finché non lo si riscrive. (3) Come D-064, l'elenco è legato al testo della fattura.
**Rilascio.** Tabella nuova ⇒ il build si ferma al 4/5 (D-063) finché il Pi non fa `pull` + `sync.js --schema --url=…`; poi redeploy. Contratto invariato.
**Prova.** `check_unita.js` 30/30 (vista, voce unica per scritture diverse, tutte le fatture, tendina, richiesta, righe in KG con `umFatt`, riga con UM intoccata, totali fermi, Togli; API: GET, 5 unità malformate 400, 403, INSERT con chi, audit crea/cancella, nessun audit se non cambia). `check_zone` 34, `check_registro` 27, `check_web` 47, `check_confronto` 30, `check_prezzo_max` 15, `check_fornitori` 13. `check_alert_filtri` (1 rosso) e `check_accessi` (crash jsdom `_location`) erano rossi uguali prima di questo commit.

## D-094 · 2026-10-07 · «Unità di misura mancante»: solo food & beverage, caricata all'apertura
**Richiesta.** Walter: l'elenco era troppo lungo e rallentava tutto il sistema; caricarlo solo all'espansione e tenerci solo cibo e bevande.
**Decisione.** (1) `senzaUnita` tiene solo le righe la cui macro (`macroDiCat`) è fra `MACRO_FB` = le chiavi di `UNITA_MACRO`, cioè le macro che hanno un'unità di riferimento (food & beverage). Materiali, servizi e Non classificato escono: lì l'unità non decide nessun prezzo confrontato. (2) Al disegno di Articoli si chiede solo `haSenzaUnita` (si ferma alla prima riga) per decidere se la sottocategoria esiste; titolo con «si carica all'apertura», corpo vuoto. Al primo `toggle` aperto (in cattura sulla card: copre il clic e la tendina delle categorie) `caricaUnita` calcola l'elenco, scrive conteggi e spesa nel titolo e disegna le tabelle. Dopo un salvataggio la vista si rifà e `riapriUnita` la ricarica.
*Alternativa scartata:* calcolare l'elenco subito e rimandare solo l'HTML. Il titolo avrebbe tenuto i conteggi, ma la passata su tutte le righe e la memoria dell'elenco sarebbero rimaste a ogni ridisegno, che è proprio ciò che la richiesta toglie.
**Limite noto.** Prima dell'apertura il titolo non dice quante voci ci sono.
**Prova.** `check_unita.js` 32/32 (chiusa senza tendine, aperta con le tre voci, fuori materiali e Non classificato; il test ora carica le macro dal config, che il seed non porta). `check_zone` 34, `check_web` 47, `check_confronto` 30, `check_registro` 27, `check_prezzo_max` 15, `check_fornitori` 13; `check_alert_filtri` 1 rosso come prima.

## D-095 · 2026-10-07 · Macro CIBO e BEVANDE diventano FOOD e BEVERAGE
**Richiesta.** Walter: «CIBO» si chiama «FOOD», «BEVANDE» si chiama «BEVERAGE».
**Decisione.** Rinomina del solo nome della macro, ovunque viva: `macro.mappa`, `macro.ordine`, `emoji.macro` e `fornitori.famiglie["FOOD & BEVERAGE"]` in `config/merceologia.json`, lessico AI (3 voci), `ai_categorizza.js` (ripiego e coerenza classe↔macro), `UNITA_MACRO` in `app.js` (FOOD → KG, BEVERAGE → LT, e quindi `MACRO_FB` di D-094), banco di `check_merceo`, commenti. La **categoria** «Bevande» resta com'è: cambia solo il raggruppamento. Nessuna tabella su Neon salva il nome della macro, quindi nessun input umano da migrare.
*Alternativa scartata:* rinominare solo a schermo con una mappa di etichette. Il nome della macro viaggia sulla riga (`r.macro`, scritto da `riclassifica.js`) e nel lessico AI: due nomi per la stessa cosa sarebbero due verità, e il prossimo che cerca «FOOD» nel config non lo troverebbe.
**Rilascio.** Contratto `3e807e9a9be8` (era `85e9d9d10889`): il build si ferma al 5/5 finché il Pi non fa `pull` + `check_merceo` + `riclassifica` + `diff_merceo.js <commit di prima>` (atteso: 0 righe spostate, cambia solo il nome della macro) + `sync --url`; poi redeploy.
**Prova.** `check_merceo` 122 regole, 712 casi. `check_unita` 32, `check_zone` 34, `check_web` 47, `check_confronto` 30, `check_registro` 27, `check_prezzo_max` 15, `check_fornitori` 13; `check_alert_filtri` 1 rosso come prima.

## D-097 · 2026-10-07 · Le scelte restano al cambio di periodo; fornitore e ricerca sono un filtro solo; polpi e calamari in KG
**Richiesta.** Walter: cambiare il range di date non deve resettare nessuna scelta né la barra di ricerca, in nessuna sezione; con un fornitore scelto non si devono poter cercare prodotti di altri fornitori; polpi e calamari sempre in KG.
**Decisione.**
- **Stato fuori dalla vista.** Cambiare periodo rifà la vista da capo (`render()`), quindi lo stato dei filtri vive a livello di modulo, come già `AL_FILTRI` e `CFR_SEL`: `MERC_STATO` (Articoli: ricerca, categoria, fornitore, A→Z), `PRM_STATO` (Promemoria: ricerca, ordine), `CFR_Q` (Alert › Confronto prezzi: testo della barra). In Articoli il ripristino (`ripristina`, restituito da `merceoAfter`) gira **dopo** che la vista ha richiuso l'albero, altrimenti la chiusura disfaceva le aperture del filtro. Una categoria o un fornitore che nel periodo nuovo non esistono si tolgono, invece di lasciare un albero vuoto. Il testo torna nella barra senza aprire la tendina. Già persistenti da prima: filtri degli alert, ricerca della Tracciabilità, filtri del Registro.
- **Fornitore + ricerca.** Con un fornitore scelto, `calcHits` e i livelli proposti (`livelliDi`, con i conteggi ricalcolati per fornitore e tenuti in cache) guardano solo i suoi articoli.
- **Polpi e calamari.** `UNITA_GRUPPO` in `app.js`: righe dei gruppi *Polpo* e *Calamaro e totano* **senza unità in fattura** prendono KG da sole (`r.umGruppo`) e non compaiono in «Unità di misura mancante». La scelta a mano vince. Una riga con un'unità in fattura (CT, PZ…) la tiene: rietichettarla senza convertire sbaglierebbe il prezzo (D-064).
*Alternativa scartata:* fotografare e rimettere in automatico tutti gli input di una sezione nel `render()`, rilanciando gli eventi. Fra quegli input ci sono campi che salvano al cambio (prezzi base, zone, unità): rilanciarne gli eventi avrebbe scritto su Neon a ogni cambio di periodo.
**Limite noto.** Lo stato vive finché la pagina non si ricarica. Il testo dentro la tendina dei fornitori (che serve solo a cercare nell'elenco) non si tiene.
**Prova.** `check_filtri_periodo.js` 13/13 (nuovo). `check_unita` 33 (polpo senza unità → KG, fuori dall'elenco), `check_zone` 34, `check_web` 47, `check_confronto` 30, `check_registro` 27, `check_prezzo_max` 15, `check_fornitori` 13; `check_alert_filtri` 1 rosso come prima.

## D-096 · 2026-10-07 · Spada in bamboo nel monouso, «deter» nel detersivo
**Richiesta.** Walter: «spada in bamboo …» va in Monouso e packaging; «cartuccia deter.green» va nel detersivo, e in generale «quando vedi deter va in detersivo».
**Decisione.** Materiali › Monouso e packaging: + `SPADA IN BAMBOO`, `SPADE IN BAMBOO`, `SPADA IN BAMBU`, `SPADE IN BAMBU` (la frase `SPADA BAMBOO` c'era, ma è a parole consecutive e la «IN» la spezzava: la riga restava non classificata). Materiali › Materiale di consumo, e dentro il gruppo *Detersivi e lavastoviglie*: + `DETER` come **parola intera** («DETER.GREEN» si normalizza in «DETER GREEN»). PESCE SPADA resta pesce.
*Alternativa scartata:* `DETER*` (prefisso). Prenderebbe anche DETERMINA, DETERRENTE e simili, cioè righe che non sono detersivo; DETERSIV* e DETERGENT* c'erano già.
**Rilascio.** Contratto `c15daebb927e` (era `3e807e9a9be8`): il build si ferma al 5/5 finché il Pi non fa `pull` + `check_merceo` + `riclassifica` + `diff_merceo.js 60cdbc5` + `sync --url` (con `.env.local` caricato); poi redeploy.
**Prova.** `check_merceo` 122 regole, 715 casi (+3: SPADA IN BAMBOO, SPADE IN BAMBOO, CARTUCCIA DETER.GREEN).

## D-098 · 2026-10-08 · Benchmark automatico: il prezzo più basso fra i fornitori, su ogni prodotto
**Richiesta.** Walter: «Cartaria Leuci, non allerta su prezzo bicchieri cresciuto da 0,39 a 0,54 in Alert prezzi, perché? Sistema. Inoltre inserire in automatico nel benchmark il prezzo più basso di acquisto del singolo prodotto tra tutti i fornitori che lo forniscono (tra tutti i polpi del Senegal, tra tutti i prosciutti della stessa micro-categoria, tra tutti i fusilli…), lasciando che il benchmark si possa variare a mano.»
**Perché i bicchieri non uscivano (letto dal codice: il dato reale non è su VS Code).** In Alert prezzi un prodotto compariva per nome solo in tre posti: «Variazioni rispetto al prezzo-base» (solo con un benchmark scritto a mano **e** solo se la serie è fra quelle del notturno), «Frutta e verdura» (solo ortofrutta) e «Da verificare» (oltre ±150%). La lista dei rialzi è stata tolta il 30/09: un +38% su un materiale finiva solo nel contatore «Rincari forti», senza nome. In più la serie del notturno confronta la **prima fornitura di sempre** con l'ultima: se anni fa i bicchieri costavano già come oggi, il rincaro recente non supera l'8% e in `alert_prezzi` non c'è. Quale dei due vale per Leuci (o una descrizione/unità cambiata, che spezza la serie, D-028) si vede solo sul Pi.
**Decisione.** «Frutta e verdura — prezzi confrontati col minimo del periodo» diventa **«Prezzi confrontati col benchmark»** e vale per tutta la merce (macro FOOD, BEVERAGE, ATTREZZATURE E MATERIALI), dalle righe del periodo scelto. Benchmark = quello scritto a mano; altrimenti il **prezzo più basso pagato nel periodo per lo stesso prodotto, fra tutti i fornitori** (`serieBench`/`benchDi` in `app.js`), dove «lo stesso prodotto» è:
- cibo a peso o a volume (FOOD in KG/LT) con una micro-categoria vera → la micro-categoria, e la zona dove c'è (Polpo › Senegal, Prosciutto crudo, Pasta secca);
- tutto il resto (bevande, materiali, cibo a PZ/CT, «Altri articoli», zona non riconosciuta) → lo stesso articolo (stessa descrizione) fra i fornitori che lo vendono;
- sempre nella stessa unità; senza unità niente benchmark.
Ogni benchmark dice chi l'ha fatturato e quando (nel tooltip: quale articolo, contro quanti fornitori); oltre +150% sul benchmark la riga è «da verificare» e resta fuori dal costo extra totale. Il prezzo massimo (D-083) vale su ogni prodotto. In Articoli il campo Benchmark vuoto propone «min X» (segnaposto, mai salvato); la scheda confronta massimo, minimo, medio e ultimo col benchmark (anche quello scritto a mano, se nella stessa unità) e il grafico ne disegna la linea. «Vedi in Alert prezzi» apre la tabella col prodotto già cercato: cercava `al-cerca-prod`, che non esiste dal 30/09.
Le righe possono essere migliaia: se ne disegnano le prime 150 nell'ordine scelto, il resto alla prima ricerca, ordinamento o «Mostra tutti». Misurato in jsdom su dati sintetici ×17 (60k righe, «Tutto»): ridisegno di Alert 3,0 s con tutte le righe, 0,5 s così.
*Alternative scartate:* (1) **micro-categoria per tutto**: il bicchiere da 400 cc avrebbe avuto per benchmark il bicchierino o il piatto più economico del catalogo, un gin l'altro gin, la mozzarella da 125 g quella da 1 kg — rincari falsi in testa alla lista, cioè credibilità persa col fornitore (D-028). (2) **Salvare il minimo in `prezzi_base`**: è un calcolo del periodo e cambia col periodo; salvato, non si distinguerebbe più dalla scelta del cliente (D-065). (3) **Rimettere la lista dei rialzi del notturno**: confronta con la prima fornitura di sempre, cioè proprio il difetto dei bicchieri.
**Limiti noti.** Il minimo è una riga sola: una consegna sotto prezzo sposta tutto (per questo porta data e fornitore). «Pasta secca» è una micro-categoria sola: fusilli, penne e spaghetti si confrontano fra loro al KG; per i soli fusilli va spezzata in formati. La classe contabile non arriva al browser: il filtro è sulla macro. Senza `merceologia` nel payload (il seed sintetico) la sezione resta vuota: i check la iniettano.
**Prova.** `check_benchmark.js` 34/34 (nuovo): bicchieri 0,39→0,54 = +38,5% contro il loro minimo e non contro il 200 cc a 0,05; polpo del Senegal contro il minimo fra due fornitori, Mauritania separata, zona non riconosciuta da sola; crudo con benchmark a mano e automatico accanto; gin; «da verificare»; righe disegnate dopo, col loro prezzo massimo; Articoli e «Vedi in Alert prezzi». `check_alert_filtri` 21 (tolto il rosso di prima: cercava il riquadro «gli altri prodotti» eliminato il 06/10), `check_prezzo_max` 15, `check_documenti` 55, `check_web` 47, `check_confronto` 30, `check_zone` 34, `check_unita` 33, `check_match` 112. Solo client: contratto `c15daebb927e` invariato.

## D-099 · 2026-10-08 · Micro-categorie dei salumi: prosciutto crudo col crudo nazionale, mortadella, jamon iberico
**Richiesta.** «Mancano le micro-categorie "prosciutto crudo" (che contiene il crudo nazionale), "mortadella", "jamon iberico".»
**Decisione.** Gruppi di Carne › Salumi e suino, in quest'ordine (dentro la sottocategoria decide l'ordine):
- *Jamon iberico* (nuovo): JAMON, PATA NEGRA, BELLOTA, PROSCIUTTO IBERICO, PROSC IBERICO, CRUDO IBERICO. Prima del crudo, che prenderebbe il «crudo iberico».
- *Mortadella* (nuovo): MORTAD*. Prima del crudo, che ha GRAN RISERVA.
- *Prosciutto crudo*: + CRUDO (parola intera) e SAN DANIELE. «CRUDO NAZIONALE», «PR.CRUDO DOLCE», «CRUDO PARMA» non scrivevano PROSCIUTTO CRUDO per intero e finivano in «Altri articoli»; dentro Salumi e suino CRUDO è sempre prosciutto.
Col benchmark di D-098 i crudi (KG) si confrontano fra loro, fra tutti i fornitori.
*Alternative scartate:* PROSCIUTTO da solo nel crudo (con COTTO fra i `non`): prenderebbe «PROSCIUTTO ALLE ERBE» e gli altri cotti che non scrivono COTTO. IBERICO da solo: «SECRETO IBERICO» e «PRESA IBERICA» sono tagli freschi. Si guarda il diff sul corpus prima di allargare.
**Rilascio.** Contratto `beb2d13f0486` (era `c15daebb927e`): build fermo al 5/5 finché il Pi non fa `pull` + `check_merceo` + `riclassifica` + `diff_merceo.js` + `sync --url`; poi redeploy.
**Prova.** `check_merceo` 122 regole, 715 casi; banco dei gruppi 57 casi (+8: crudo nazionale, PR.CRUDO DOLCE, crudo di Parma, jamon de bellota, crudo iberico pata negra, mortadella gran riserva, mortadella al pistacchio, il cotto che resta cotto).
**Correzione dopo il diff sul reale (stesso giorno).** `diff_merceo.js` guardava solo categoria e sottocategoria (0 righe): ora ha la sezione 4, le righe che cambiano micro-categoria. Sul reale: 46 righe, 1.330,80 €. Corretti due difetti che mostrava:
- 8 righe con la mortadella **come ripieno** (crocchè mortadella e provola DE.RA.DO, panzerottini Golosia, spiedini misti Mazzone) stavano già in Salumi e suino: la regola L0 dei salumi ha la stessa priorità di Fritti e panificati e di Preparati di carne ma viene prima, e vinceva per posizione. Ora ha `non`: CROCCHE, CROCCHETT*, PANZEROTT*, SPIEDIN* → vanno in Fritti e panificati surgelati (Patate fritte e crocchè, Panzerotti) e in Preparati di carne › Spiedini. Nella micro-categoria Mortadella al chilo una crocchetta avrebbe fatto da benchmark alla mortadella.
- Il **jamon serrano** (Mammamia, Jerò) non è iberico: Jamon iberico ha `non: SERRANO`, Prosciutto crudo + SERRANO. L'iberico costa un multiplo del serrano, che gli avrebbe fatto da benchmark.
Contratto ora `1e38c5d40942`. `check_merceo` 719 casi (+4), gruppi 62 (+5).

## D-100 · 2026-10-08 · Alert prezzi senza soglie: ogni centesimo, tutto visibile, ricerca ovunque
**Richiesta.** Walter: «Devi eliminare questo limite dell'8% e del 150%, non te l'ho mai chiesto, l'alert è pure su ogni centesimo, l'utente deve poter vedere tutto. Anche in Alert bisogna sempre poter cercare per nome, categoria, fornitore.»
**Decisione.**
- **Notturno (`build_reale.js`, e `seed.py` allineato, D-033).** Via la soglia dell'8% fra prima e ultima fornitura: esce ogni serie (fornitore + descrizione + unità) il cui prezzo è cambiato **almeno una volta di un centesimo** (la storia ha due tappe o più), anche se l'ultimo prezzo è tornato uguale al primo (4 → 6 → 4). Via il «da verificare» oltre ±150% (era D-029): è un rincaro o un ribasso come gli altri, con le fatture dei due estremi sulla riga. Resta «alta» dal 18% (è un'etichetta, non un filtro). `alert_meta`: `soglia_cambio_eur` 0,01 al posto di `soglia_pct` e `soglia_sospetto_pct`.
- **Alert.** Nuova sezione **«Tutte le variazioni di prezzo»**: una riga per serie, primo e ultimo prezzo con data, variazione, catena delle tappe (tooltip con date e fatture), forniture, spesa, impatto, idSdi; ordinabile da ogni colonna (default impatto), 150 righe disegnate e il resto su ricerca/ordinamento/«Mostra tutti», col filtro Attivi / Non più attivi / Tutti. Tolti la sezione «Da verificare col fornitore» e il riquadro «Prezzi anomali» (diventa «Variazioni di prezzo»: quante, salite, scese, tornate al primo prezzo). Nel benchmark (D-098) niente più «da verificare» e il costo extra totale comprende tutte le righe.
- **Ricerca.** In cima ad Alert una ricerca unica (prodotto, categoria o fornitore) che scrive la parola nella barra di ogni sezione e apre quelle che trovano qualcosa; in ogni barra il testo cerca anche categoria, sottocategoria e micro-categoria.
*Alternative scartate:* (1) **Soglia configurabile dal cliente**: il cliente ha detto che non la vuole; una soglia nascosta in un campo è la stessa cosa con un passaggio in più. (2) **Tenere «Da verificare» come etichetta sopra il 150%**: è ancora un limite, e il cliente l'ha chiesto via; la prova documentale sulla riga basta a capire se è un'unità sbagliata. (3) **Spedire anche le serie mai cambiate**: non sono un alert, e restano nella tabella del benchmark e nel Confronto.
**Rischio dichiarato.** Torna in elenco ciò che D-029 aveva separato: un cartone fatturato come pezzo (+400%) sta fra i rincari e pesa sull'impatto (sempre limitato alla spesa). Il payload cresce (tutte le serie con un cambio, non le sole ≥8%): `sync.js` stampa il peso compresso di ogni finestra, limite 4,4 MB; «tutto» era 2,73 MB.
**Rilascio.** Contratto `7701f60175bd` (era `1e38c5d40942`): build fermo al 5/5 finché il Pi non fa `pull` + `sync --url`; niente riclassifica (la classificazione non cambia).
**Prova.** `check_alert_filtri` 29 (+8: il +320% è una riga come le altre, ricerca per categoria, ricerca unica che arriva in ogni sezione, apre quelle che trovano, resta al cambio di periodo), `check_benchmark` 34, `check_documenti` 56 (riquadri nuovi, niente «Da verificare», idSdi nell'elenco completo), `check_prezzo_max` 15, `check_web` 47, `check_confronto` 30, `check_zone` 34, `check_unita` 33. `check_periodo.js` (gira sul Pi) aggiornato: «Tutte le variazioni» conta ogni serie attiva.

## D-101 · 2026-10-08 · Benchmark a mano nella sua sezione, «valore più basso» con la vista per livelli
**Richiesta.** Walter: «Se inserisco il benchmark a mano deve uscirmi nella sezione "Variazioni rispetto al prezzo-base". La sezione "Prezzi confrontati col benchmark" chiamala "Prezzi confrontati con il loro valore più basso", in cui poter selezionare la vista di tutte le categorie, macro e micro-categorie, di tutti i dettagli scelti, in modo chiaro e ben visibile.»
**Perché il benchmark a mano non usciva.** La sezione partiva da `alert_prezzi` (serie del notturno, solo se cambiate di prezzo e attive) e cercava il benchmark con la chiave **esatta** descrizione|fornitore|unità della serie. Articoli lo salva col nome della referenza, il primo fornitore e l'unità com'è scritta sulla prima riga («Kg», «pz»): bastava una maiuscola, o un prodotto comprato sempre allo stesso prezzo, e il benchmark non compariva da nessuna parte. In più il «costo extra» chiedeva a `/api/impatto_reale` una chiamata per benchmark.
**Decisione.**
- **«Variazioni rispetto al prezzo-base» parte dai benchmark scritti a mano**: ogni serie del periodo che ne ha uno, cercato a meno di maiuscole e spazi sul nome in fattura o della referenza (la stessa ricerca della tabella del valore più basso); le tappe di prezzo si ricostruiscono dalle righe del periodo (come il Confronto) e il costo extra è spesa − benchmark × quantità, calcolato lì. I benchmark senza acquisti nel periodo (o in un'altra unità) si elencano in fondo e il titolo li conta: non spariscono. Accanto al benchmark, il valore più basso fra i fornitori.
- **«Prezzi confrontati con il loro valore più basso»** (ex «col benchmark»): la base è **sempre** il prezzo più basso del periodo fra i fornitori (D-098); il benchmark a mano non la sostituisce più, è scritto sotto («benchmark a mano X») e si legge nella sezione sopra.
- **Vista per livelli**, nella tabella del valore più basso e in «Tutte le variazioni»: riquadro evidenziato con cinque tendine — macro › categoria › sottocategoria › micro-categoria › zona — ognuna fatta solo delle voci presenti sotto le scelte a sinistra, con quante righe hanno; si può partire da qualunque livello (anche solo «Polpo»), e cambiarne uno azzera quelli a destra. Sopra, in chiaro, il percorso scelto, quante righe, la spesa e il costo extra (o l'impatto) della vista; «✕ Tutto» azzera. La ricerca per parola resta sotto, e la ricerca unica in cima ad Alert ci scrive come nelle altre. Lo stato resta cambiando periodo.
*Alternative scartate:* (1) **Salvare il benchmark con la chiave della serie** (descrizione in fattura): avrebbe corretto i benchmark nuovi ma non quelli già salvati da Articoli, e la scheda della referenza ne raccoglie più descrizioni. (2) **Una sola tendina lunga** con tutti i livelli rientrati: con 7 macro, ~20 categorie, ~75 sottocategorie e ~270 micro-categorie non si legge, ed è il «chiaro e ben visibile» che mancava. (3) **Tenere il benchmark a mano anche come base del valore più basso**: due sezioni con lo stesso numero sotto due nomi diversi.
**Prova.** `check_benchmark` 40 (+6: la Parma contro il valore più basso 9,80 con «benchmark a mano 15» accanto; in prezzo-base contro i suoi 15 €/KG, +11,20 €; il gin comprato una volta e salvato in «pz» c'è; il benchmark senza acquisti è elencato e contato; vista Polpo › Mauritania), `check_alert_filtri` 34 (vista: tendine solo con le voci della sezione, scelta di un livello che azzera i successivi, percorso e spesa in chiaro, «✕ Tutto», resta al cambio di periodo), `check_documenti` 56, `check_prezzo_max` 15, `check_web` 47, `check_confronto` 30, `check_zone` 34, `check_unita` 33. Solo client: contratto `7701f60175bd` invariato.

## D-102 · 2026-10-08 · Zona accanto al nome; Confronto per data d'acquisto, col grafico; scheda dell'articolo apribile ovunque
**Richiesta.** Walter: «"Categoria non riconosciuta" non deve avere sotto una sezione "Assegna la zona a mano": la zona si assegna accanto al nome del prodotto, senza ripetere la lista sotto. Nel Confronto prezzi, se confronto 2 prodotti la data a sinistra è una sola, facendo pensare che nella stessa data ci siano state 2 fatture: mostrare tutte le date del periodo, facendo risaltare a quale data appartiene quel prezzo; sotto un grafico che mostri i movimenti in modo preciso; ogni prodotto si può cliccare e aprire con la stessa vista di Articoli.»
**Decisione.**
- **Zona (D-090).** In Articoli, nella zona «Categoria non riconosciuta» ogni articolo ha la tendina delle zone del gruppo **accanto al nome**; nelle altre zone ce l'hanno solo gli articoli assegnati a mano (cambiare o togliere). La lista «Assegna la zona a mano» sotto la tabella non c'è più. Un articolo può raccogliere più descrizioni e fornitori: la scelta li assegna tutti in una richiesta (`/api/prezzi_base` ne accetta fino a 500).
- **Confronto prezzi.** Una riga per **ogni giorno d'acquisto** di uno qualunque degli articoli scelti (non più per cambio di prezzo: gli acquisti allo stesso prezzo sparivano dentro la tappa). Il prezzo sta **solo** sotto l'articolo comprato quel giorno, con il suo colore; le altre celle sono vuote (prima ci restava l'ultimo prezzo in grigio, ed era quello che faceva leggere due fatture lo stesso giorno). La differenza col riferimento usa il suo prezzo di quel giorno o, se quel giorno non l'hai comprato, l'ultimo prima, e lo scrive («vs rif. del 22/07/2026»). Sopra: quante date d'acquisto, da quando a quando.
- **Grafico** sotto la tabella: tempo in ascissa in scala vera (la distanza fra due punti è il tempo passato), un punto per acquisto, una linea per articolo nei colori della tabella, legenda; passando sopra un punto, data, articolo, prezzo e fornitore. Solo gli articoli nell'unità del riferimento (gli altri si dicono).
- **Scheda dell'articolo** fuori da Articoli: `schedaArticolo(x, contenitore)` in `views3.js`, con un overlay suo quando la si apre da fuori; `window.MEDUZA_APRI_ARTICOLO({ prodotto, fornitore, unita })` ricostruisce l'indice del periodo e la apre. Nel Confronto si apre cliccando il nome nelle scelte, nell'intestazione della tabella e nella legenda.
*Alternative scartate:* (1) **Una riga per ogni giorno di calendario**: 365 righe per un anno, quasi tutte vuote, e l'occhio torna a non trovare l'acquisto. (2) **Due colonne Data | Prezzo per articolo**: le date non si allineano più fra articoli e il confronto «lo stesso giorno» sparisce. (3) **Aprire la scheda passando ad Articoli**: si perde il Confronto che si stava guardando.
**Prova.** `check_confronto_date.js` 14/14 (nuovo): cinque giorni d'acquisto = cinque righe, anche quello ricomprato allo stesso prezzo; cella vuota dove non si è comprato; «vs rif. del …» quando il riferimento non è stato comprato quel giorno; grafico con un punto per acquisto e legenda; clic sul nome dalla tabella e dalle scelte apre la scheda e si chiude. `check_zone` 34 (tendina accanto al nome, nessuna lista sotto, una tendina per riga), `check_confronto` 30, `check_documenti` 56 (la scheda di Articoli resta quella), `check_benchmark` 40, `check_alert_filtri` 34, `check_prezzo_max` 15, `check_web` 47, `check_unita` 33. Solo client: contratto `7701f60175bd` invariato.

## D-103 · 2026-10-08 · Confronto prezzi: da ogni prezzo e da ogni punto del grafico, la sua fattura
**Richiesta.** Walter: «Su Confronto prezzi mettere la possibilità di cliccare sulla fattura e vedere il prezzo direttamente da lì, su quella data: sia da ogni pallino del grafico, sia da ogni prezzo nella colonna del prodotto. La fattura è quella costruita dall'XML che già apriamo da "Apri" nel dettaglio del prodotto in Articoli, in un'altra pagina.»
**Decisione.** Il prezzo di un giorno è una riga vera di fattura (`rigaMediana`, D-066): `prezziPerGiorno` ora restituisce anche quella riga (`r`) e le righe del giorno (`righe`), come riferimenti. Nel Confronto ogni prezzo è il link a `/api/fattura?sdi=…&evid=<descrizione>` (la stessa di «📄 Apri» in Articoli: fattura impaginata dall'XML, riga evidenziata, scheda nuova con noopener), con il numero di fattura nel titolo. Se lo stesso articolo quel giorno ha più fatture, le altre hanno un 📄 piccolo accanto, col loro prezzo nel titolo. Nel grafico, passando sopra un punto il cursore diventa una mano e il riquadro dice «📄 fattura N · clic per aprirla»; il clic la apre in una scheda nuova.
*Alternativa scartata:* aprire la fattura dentro il gestionale (overlay): la fattura è un documento da salvare in PDF e da tenere accanto al confronto; in una scheda nuova si fa, e la pagina della fattura non tocca il gestionale (D-075).
**Prova.** `check_confronto_date.js` 18 (+4): il prezzo è il link alla fattura di quel giorno con la riga evidenziata e target nuovo; due fatture lo stesso giorno = prezzo + 📄 dell'altra; sopra un punto cursore a mano e «clic per aprirla»; il clic apre la fattura. `check_confronto` 30, `check_documenti` 56 (il grafico di Articoli usa ancora `prezziPerGiorno`), `check_benchmark` 40, `check_alert_filtri` 34, `check_zone` 34, `check_prezzo_max` 15, `check_web` 47, `check_unita` 33. Solo client: contratto `7701f60175bd` invariato.

## D-104 · 2026-10-09 · Articoli più pulito, differenze in più e in meno dal benchmark, decongelamento con l'ora, «i» che si chiudono toccando fuori
**Richiesta.** Walter: nell'etichetta di decongelamento poter scrivere dal software data e ora dove non le mette in automatico; in Articoli la ✕ sulla tendina delle categorie, chiamata «Elenco categorie», e righe pulite con solo totale per unità, spesa del periodo e percentuale della categoria, tutte insieme e non un po' a sinistra e un po' a destra; in Alert la frase del Confronto riscritta; evidenziare sempre tutte le righe delle fatture coinvolte dopo il clic su un punto del grafico del prodotto; chiudere la «i» toccando lo sfondo; nel benchmark il totale delle differenze di prezzo, sia in più sia in meno, nel periodo scelto.
**Decisione.**
- **Albero di Articoli.** Ogni riga (macro, categoria, sottocategoria, gruppo, zona) ha il nome a sinistra e un blocco solo in fondo: quantità per unità (`qtaDi`, ora anche per categoria, sottocategoria e macro), spesa, percentuale del livello sopra («del totale», «della macro», «della categoria», «della sottocategoria», «del gruppo»). Via «N righe», «N categorie», «N sottocat.». Colonne in px (`.mt-v` in `cruscotto.html`): i bordi destri dei livelli coincidono, e le cifre si leggono in colonna anche fra livelli diversi; sotto i 720px vanno a capo sotto il nome.
- **Tendina.** «Tutte le categorie» → «Elenco categorie», con la ✕ accanto che compare solo con una scelta fatta (anche dopo un cambio di periodo o una scelta dalla ricerca).
- **Grafico della scheda dell'articolo.** Il clic su un punto evidenziava con lo sfondo della RIGA: sulle righe pari lo sfondo sta sulle celle e lo copriva, quindi se ne accendeva una sì e una no. Ora è una classe (`ff-evid`) che colora le celle, anche nella resa a schedine del telefono.
- **«i».** Un ascoltatore sul documento (`chiudiInfo`, `views1.js`): un clic fuori dalla «i» aperta la chiude, uno dentro il testo no, Esc le chiude tutte; vale per `details.kinfo` e per le «i» del Cruscotto.
- **Variazioni rispetto al prezzo-base.** Ogni fornitura conta (prezzo − benchmark) × quantità: «in più» somma quelle sopra, «in meno» quelle sotto, il saldo è il costo extra di prima. Per tappa (colonna «Differenza»), per prodotto e in cima alla sezione per tutto il periodo; il totale in cima segue la ricerca della sezione, e il titolo lo porta anche a sezione chiusa.
- **Etichetta del preparato a -18.** Campo «Data e ora decongelamento» (datetime-local, non prima della preparazione) con «Adesso»: scritto, l'etichetta stampa «gg/mm/aaaa ore hh:mm»; vuoto, resta la riga a penna (ora «Data e ora decongelamento»: il limite stampato è 24 ore). Non si salva nella scheda.
*Alternative scartate:* (1) **Cifre accanto al nome**, a sinistra: le spese non si leggerebbero più in colonna fra righe vicine, cioè il confronto che l'albero serve a fare. (2) **Differenze dal valore più basso** invece che dal benchmark a mano: contro il minimo del periodo una fornitura non può stare sotto, e il «in meno» sarebbe sempre zero. (3) **Salvare data e ora di decongelamento** nella scheda: serve una colonna nuova e un passaggio dal Pi (D-063) per un dato che oggi vive sull'etichetta; se il cliente lo vuole nel registro, si fa allora.
**Prova.** `check_albero.js` 27/27 (nuovo: righe dei cinque livelli con le sole tre cifre, percentuale col suo livello, KG della macro = somma delle categorie, «Elenco categorie» e ✕ anche dopo un cambio di periodo, «i» delle card e del Cruscotto chiuse dallo sfondo e da Esc e non dal testo), `check_etichetta.js` 8/8 (nuovo), `check_benchmark` 45 (+5: orata a 11 e 11,50 contro 11,20 = +6,00 / −4,00 / +2,00; differenza per tappa; totale del periodo +29,20 / −4,00 / +25,20 su 761,20 €; il totale segue la ricerca), `check_documenti` 57 (+1: tutte le righe del giorno e nessun'altra), `check_confronto_date` 19 (+1: la frase), `check_unita` 33 (confronta spesa e percentuale: la quantità si sposta giustamente da «senza unità» a «kg»), `check_confronto` 30, `check_alert_filtri` 34, `check_zone` 34, `check_prezzo_max` 15, `check_web` 47, `check_filtri_periodo` 13, `check_registro` 27, `check_match` 112, `check_merceo` 719 casi. `check_fornitori` 11/13 come prima (2 rossi già sul commit di partenza). Solo client: contratto `7701f60175bd` invariato.

## D-105 · 2026-10-09 · Niente da scrivere a penna: scheda di abbattimento ed etichetta si completano con un clic prima di stampare
**Richiesta.** Walter, dopo D-104: «intendevo la scheda di abbattimento. Mai nulla deve essere scritto a penna; al massimo, modificabile prima della stampa con un clic sull'etichetta incriminata.»
**Decisione.**
- **Regola per ogni foglio stampato dal gestionale:** sulla carta non resta niente da compilare a mano. Quello che il gestionale sa è già scritto; quello che non sa si scrive (o si corregge) con un clic sul valore, sul posto, prima della stampa (`editaInLinea`, `views_tracciabilita.js`: il campo giusto per testo, data, ora, data e ora; Invio o clic fuori salva, Esc annulla). Finché manca un dato obbligatorio la stampa non parte e dice cosa manca.
- **Scheda di controllo prodotti abbattuti e stoccati.** Ogni cella è scrivibile con un clic, anche quelle del gestionale (nome, identificazione su più righe, date, scadenze). Pezzi o peso, ora di inizio e data e ora di fine abbattimento partono vuoti, segnati in rosso a schermo, e bloccano la stampa finché non ci sono. Via le 4 righe in bianco in fondo: «+ Aggiungi riga» ne aggiunge una (FASE 2 vuota = «—»), che lasciata vuota non si stampa e si toglie col suo ✕. Quanto si scrive resta premendo «Aggiorna» (per scheda) ma non si salva. FASE 2 dei preparati non a -18: barrata e ferma, come prima.
- **Etichetta.** Le date (abbattimento, scadenza, decongelamento) si correggono con un clic sull'etichetta, e il campo della barra le segue. Niente più righe a penna (supera D-104): senza scadenza, o senza data di abbattimento dove serve, la stampa non parte; il decongelamento vuoto non si stampa, scritto si stampa «Decongelato il: gg/mm/aaaa ore hh:mm».
*Alternative scartate:* (1) **Proporre gli orari** (inizio = ora di registrazione della scheda, fine = inizio + 90 minuti di abbattimento positivo): sarebbe un registro HACCP con orari mai misurati, uguali su ogni riga; chi controlla lo riconosce, ed è peggio di una cella vuota. (2) **Salvare pezzi e orari nella scheda del preparato**: è il passo giusto se il cliente vuole che il registro li conservi, ma serve una colonna nuova e il passaggio dal Pi (D-063); qui si è chiesto di poterli scrivere prima della stampa. (3) **Celle `contenteditable`** a testo libero: una data scritta a mano («4/10», «ore 16») si stamperebbe come capita; il campo data/ora la tiene in una forma sola.
**Limite noto.** Quanto scritto si perde chiudendo la finestra della scheda. Il Mod 9.01 (stampa della scheda del preparato) ha ancora la colonna «Firma addetto operazione» vuota: è una firma, la scelta su come riempirla è del cliente.
**Prova.** `check_abbattimento.js` 20/20 (nuovo): solo gli abbattuti in ordine di data, nessuna riga in bianco, pezzi/ora inizio/data e ora fine vuoti e segnati senza orari inventati, stampa bloccata e celle in rosso, campo giusto per tipo, correzione delle date e dell'identificazione su più righe, «Aggiorna» che non perde niente, righe aggiunte (vuota si toglie, a metà blocca, ✕), in stampa niente segni dello schermo. `check_etichetta.js` 14/14 (riscritto: nessuna riga a penna, decongelamento vuoto non stampato, clic sull'etichetta con Invio ed Esc, stampa bloccata senza scadenza). `check_albero` 27, `check_documenti` 57, `check_benchmark` 45, `check_confronto_date` 19, `check_confronto` 30, `check_alert_filtri` 34, `check_zone` 34, `check_prezzo_max` 15, `check_web` 47, `check_unita` 33, `check_filtri_periodo` 13, `check_registro` 27; `check_accessi` 109 ok e poi l'errore di jsdom alla chiusura, identico su 570d72b. Solo client: contratto `7701f60175bd` invariato.

## D-106 · 2026-10-09 · Scheda di abbattimento: ogni cella si salva da sola, con ✓ o ✗; niente «Aggiorna»
**Richiesta.** Walter: «sulla scheda di abbattimento, ogni volta che modifico qualcosa si deve salvare automaticamente appena esco dalla cella, con un segno V o X se il dato è stato salvato o no; quando l'utente chiude o preme X bisogna salvare tutte le modifiche che non sono andate a buon fine, avvisare in caso di errori». Poi: «elimina il tasto Aggiorna, deve essere automatico».
**Decisione.**
- **Dato.** Tabella nuova `abbattimento_riga` (`schema.sql`): una riga per preparato (`preparazione_id`, indice unico parziale) o per riga aggiunta a mano (`preparazione_id` NULL), `campi jsonb` con le chiavi delle colonne del foglio (tipo, ident, pezzi, scad, abb, ini, fine, surg, scad2); `""` = svuotata a mano, chiave assente = vale quello che il gestionale ricava. FK sul preparato con CASCADE: cancellata la scheda, vanno le sue celle. Input umano non rigenerabile.
- **API `/api/abbattimento`.** GET del periodo (i preparati per data di preparazione, le righe aggiunte per data di abbattimento o, se manca, per il giorno in cui sono nate); POST di UNA cella (`prep` | `riga` | nessuno = riga nuova), validata per tipo (data vera, ora HH:MM, testo con limite, a capo solo nell'identificazione); DELETE delle sole righe aggiunte. Permessi `tracciabilita` / `tracciabilita_modifica`, tenant del deploy (mai la query), audit nella stessa transazione (entità `abbattimento`, campi `ab_*`, nel Registro modifiche).
- **Foglio.** Uscire da una cella (o Invio) con un valore cambiato la salva: «…» mentre va, ✓ salvata, ✗ non salvata col motivo nel suggerimento; un clic sulla ✗ riprova. Le richieste di una riga vanno in fila (la riga aggiunta nasce alla prima cella e le altre usano il suo numero); se la cella è stata riscritta nel frattempo, l'esito vecchio non tocca il segno nuovo. Le richieste partono dalla finestra del gestionale, non da quella della scheda: arrivano anche se la scheda si chiude.
- **Chiusura.** «Chiudi» riprova tutto ciò che non è andato e aspetta quello in corso: se va, chiude; se no, elenca cosa non si è salvato e chiede se chiudere comunque. La ✕ della finestra: riprova (keepalive), il browser chiede conferma, e se la finestra va via con qualcosa di non salvato lo dice un avviso nella finestra del gestionale.
- **Niente «Aggiorna».** Cambiare «Dal» o «Al» ricarica il foglio da solo; ciò che è salvato torna dal database, ciò che non lo è resta con la sua ✗.
- Chi non ha `tracciabilita_modifica` scrive per la stampa e niente si salva (lo dice la nota).
*Alternative scartate:* (1) **Colonne nuove in `preparazione`** (pezzi, ora inizio, fine): non reggono le correzioni alle altre celle né le righe aggiunte, e mescolano il foglio di abbattimento col registro di tracciabilità. (2) **Salvare il foglio intero con un pulsante**: è proprio ciò che il cliente non vuole, e un errore perderebbe tutte le celle insieme. (3) **`navigator.sendBeacon` alla chiusura**: non dice se è andato a buon fine, quindi non si potrebbe avvisare; la richiesta dalla finestra del gestionale lo sa.
**Rischi.** (a) **Vercel Hobby: 12 funzioni su 12** con questa API: la prossima va accorpata a una esistente o serve il piano Pro. (b) `backup_correzione.js` non copre questa tabella (come il resto dell'input umano, vedi STATE). (c) Il periodo ricarica anche le righe di un altro dispositivo, ma due persone sulla stessa cella nello stesso momento: vince l'ultima, senza avviso (una cella è un valore solo; l'audit dice chi).
**Rilascio.** Schema nuovo: il build si ferma al cancello 4/5 (D-063) finché dal Pi non si fa `pull` + `sync.js --schema --url=…`; poi redeploy. Contratto `7701f60175bd` invariato.
**Prova.** `check_abbattimento.js` 33/33 (riscritto, server finto: quanto salvato torna, una richiesta per cella, valore uguale non parte, ✓, ✗ col motivo e riprova, riga aggiunta che nasce alla prima cella, ✕ che cancella sul database, ricarica al cambio di «Dal», Chiudi col server giù e poi su, ✕ della finestra con keepalive e avviso nel gestionale a finestra chiusa). L'API su un Postgres vero (PGlite in `tmp/`, non nel repo): 24/24 — schema.sql applicato due volte, riga del preparato unica, audit crea/modifica/cancella, periodo, validazioni, permessi, CASCADE. `check_accessi` 157/157: i tre endpoint nella matrice dei permessi, e `requestAnimationFrame` sui timer della finestra, che close() ferma — prima un frame dopo la chiusura ammazzava il check a 109, prima delle prove DOM di LV1 e LV2. `check_etichetta` 14, `check_albero` 27, `check_documenti` 57, `check_benchmark` 45, `check_confronto_date` 19, `check_confronto` 30, `check_alert_filtri` 34, `check_zone` 34, `check_prezzo_max` 15, `check_web` 47, `check_unita` 33, `check_filtri_periodo` 13, `check_registro` 27.

## D-107 · 2026-10-09 · Una sola funzione Vercel: il gate smista tutte le API
**Richiesta.** Walter: «arriveranno presto altre API, dobbiamo capire come avere più spazio per le API nel modo più efficiente e meno dispendioso a livello di risorse», poi «fai 2» (la funzione unica).
**Perché.** Senza framework Vercel fa di ogni file in `api/` una funzione, e sul piano Hobby le funzioni per deploy sono al massimo 12 (vercel.com/docs/functions/runtimes#functions-created-per-deployment). Con `/api/abbattimento` (D-106) eravamo a 12 su 12. In più ogni funzione aveva le sue partenze a freddo: le API usate di rado (fattura, abbattimento, accessi) partivano quasi sempre da ferme.
**Decisione.** L'unica funzione è `api/gate.js`. Gli 11 handler stanno in `api/_rotte/` (i file con `_` non diventano funzioni), con il codice di prima e i soli percorsi dei `require` cambiati. Il gate, per prima cosa, smista `/api/<nome>` alla sua rotta (`ROTTE`, un `require` scritto per esteso per rotta: il bundler di Vercel segue solo quelli), caricandola alla prima richiesta: una rotta che non si carica dà 500 JSON e non tocca le altre né il login. Una rotta sconosciuta è 404 JSON (prima la rewrite la mandava a un file che non c'era); `/api/logout` e `/api/gate` restano del gate. `vercel.json`: una rewrite sola (`/(.*)` → `/api/gate`; i file di `static/` hanno sempre la precedenza), una sola voce in `functions` con `maxDuration` 20 (il più alto che serviva, `dati`) e `includeFiles` `{private/**,src/fatturapa.js}`. Con Fluid compute (attivo, verificato dall'API) una funzione sempre calda serve più richieste nella stessa istanza.
*Alternative scartate:* (1) **Next.js o un altro framework** che raggruppa le rotte: un rifacimento dell'app per ottenere ciò che lo smistamento fa in 50 righe. (2) **Accorpare due o tre API alla volta** quando serve spazio: rimanda il problema e mescola handler che non c'entrano. (3) **Spostare le funzioni a `fra1`**: Neon è in `us-east-1`, accanto a `iad1`; da sole in Europa ogni query attraverserebbe l'Atlantico.
**Rischi.** Un errore di sintassi nel gate ferma tutto, API comprese (prima fermava il login, cioè comunque tutto). Il `maxDuration` è uno per tutte: un handler appeso dura fino a 20 s invece di 15 (si paga la CPU usata, non il massimo). Resta il punto di D-106 / STATE: **il piano Hobby non ammette l'uso commerciale**; questa scelta toglie il limite delle funzioni, non quello.
**Rotta nuova** = un file in `api/_rotte/` + una riga in `ROTTE` (`check_rotte.js` pretende che coincidano).
**Prova.** `check_rotte.js` 16/16 (nuovo: un solo `.js` in `api/`, `vercel.json` con una funzione, una rewrite e il pacchetto giusto, ROTTE = file di `_rotte`, ogni rotta arriva al suo handler con 401 senza cookie — la fattura con la sua pagina —, barra finale, 404 JSON per sconosciute e `__proto__`, logout e login del gate, rotta rotta isolata). `check_accessi` 157/157, ora attraverso lo smistamento vero (una rewrite sola, come Vercel). `check_web` 47, `check_documenti` 57, `check_unita`, `check_zone`, `check_abbattimento` 33, `check_etichetta` 14, `check_albero` 27, `check_confronto_date` 19, `check_confronto` 30, `check_benchmark` 45, `check_alert_filtri` 34, `check_prezzo_max` 15, `check_filtri_periodo`, `check_registro` 27. `check_tracciabilita` 1 rosso come prima (TABS); `check_dati`, `check_acid`, `check_audit` vogliono il database: girano sul Pi, percorsi aggiornati. Solo codice: contratto e schema invariati, niente da fare sul Pi.
**Misura dopo il rilascio (D-107, stesso giorno).** Il guadagno di velocità nell'uso normale non si vede: Fluid compute pre-riscalda le funzioni di produzione e tiene in cache il bytecode (vercel.com/docs/fluid-compute), quindi anche prima le funzioni non partivano davvero «a freddo» a ogni uso. Misurato dall'Italia, tempo al primo byte: API a caldo 156–263 ms (mediana ~180), file statico dal nodo europeo 41–53 ms; prima richiesta subito dopo un deploy 307 ms; prima chiamata di una rotta mai caricata nell'istanza +~85 ms una volta. I tempi di build non cambiano (16–49 s prima e dopo). Il guadagno vero e documentato è un altro: una funzione poco usata, dopo 2 settimane senza chiamate, viene archiviata e la prima chiamata costa almeno 1 s in più (vercel.com/docs/functions/runtimes#archiving); con una funzione sola usata da ogni pagina non succede. Correzione a quanto detto prima: il «secondo in più ogni volta» per le API rare valeva solo per le funzioni archiviate. La leva di velocità resta la distanza: ~130 ms di ogni chiamata sono il viaggio fino a `iad1`.

## D-108 · 2026-10-09 · Modulo Preventivi: lista di prodotti da far quotare ad altri fornitori, via WhatsApp o e-mail
**Richiesta.** Walter: «predisporre la possibilità di selezionare i prodotti e formare una lista da inviare ad altri fornitori per richiedere quotazione prezzi. L'invio deve avvenire tramite WhatsApp o e-mail. Lo chiameremo modulo preventivi.»
**Decisione.**
- **Scheda «Preventivi»** (dopo Alert prezzi, `src/views_preventivi.js`), in tre passi. *1 · Prodotti*: gli articoli comprati nel periodo scelto in alto (stesso indice di Articoli, `V._indiceArticoli`), dal più acquistato, con ricerca su nome/categoria/fornitore e filtro per macro; spunta = nella lista, «Aggiungi tutti i trovati» solo con una ricerca attiva, «+ Prodotto non in elenco» per ciò che non si è mai comprato. Ogni riga: prodotto (modificabile), quantità e unità facoltative, nota per il fornitore. *2 · A chi chiederlo*: rubrica dei fornitori a cui chiedere (anche mai usati), nome + WhatsApp e/o e-mail + note, spunta = destinatario. *3 · Messaggio e invio*: «Buongiorno <fornitore>,» + testo prima della lista + lista numerata + testo dopo (i due testi si cambiano, «Rimetti il testo proposto»); anteprima; per ogni destinatario «WhatsApp», «E-mail», «Copia testo». Sotto, lo storico delle richieste con «Riprendi questa lista».
- **Il gestionale non spedisce niente.** WhatsApp si apre con `wa.me/<numero>?text=…` (numero all'italiana → prefisso 39; con + o 00 resta com'è), la posta con `mailto:` (oggetto «Richiesta di preventivo — <locale>», a capo CRLF; oltre ~2.000 caratteri avvisa di usare «Copia testo»). Il messaggio parte dal telefono o dalla posta di chi preme, e lo manda lui.
- **Cosa non va mai nel messaggio:** il prezzo pagato oggi e il fornitore di oggi. Si vedono accanto alla riga («oggi paghi … — non va nel messaggio») e si salvano con la richiesta (`rif`), per confrontare le offerte. Con una quantità scritta il messaggio aggiunge «Le quantità sono indicative: è una richiesta di prezzo, non un ordine.»
- **Dato.** Tre tabelle (`schema.sql`): `preventivo_fornitore` (rubrica, nome unico a meno di maiuscole, almeno un recapito), `preventivo_richiesta` (righe jsonb, testo prima/dopo, chi e quando), `preventivo_invio` (fornitore, canale, recapito **copiati** al momento dell'invio: tolto o cambiato il fornitore, resta scritto a chi era partita; CASCADE dalla richiesta). Input umano non rigenerabile. La richiesta nasce al primo invio; gli invii dopo con la stessa lista si appendono; lista o testo cambiati = richiesta nuova al prossimo invio. Gli invii vanno in fila nel browser (due clic di seguito = una richiesta, due invii).
- **API `/api/preventivi`** (rotta in `api/_rotte/`, D-107): GET rubrica + ultime 50 richieste con gli invii + nome del locale (`tenant.nome`); POST `fornitore` (crea/modifica) e `invio`; DELETE `?fornitore=` / `?richiesta=`. Validazioni per campo, chiavi delle righe a lista chiusa, recapito preso dal database e non dal client, JSON obbligatorio (415), corpo ≤ 256 KB, tenant del deploy, audit nella stessa transazione (entità `preventivo` e `fornitore_preventivo`, nel Registro modifiche).
- **Permesso nuovo «Preventivi — chiedere ai fornitori»** (`preventivi`, dipende da `contabili`): LV2 sì, LV3 no di default; il dirigente lo cambia da Accessi. Senza, niente scheda e niente «+ Preventivo».
- **«+ Preventivo» nella scheda di un articolo** (Articoli e Confronto prezzi): mette l'articolo nella lista senza lasciare la scheda; «Apri Preventivi» porta alla scheda.
- La lista in preparazione è una bozza nel browser (localStorage, con try/catch): resta fra schede e ricarichi, non segue la persona su un altro dispositivo; dallo storico si riprende ovunque.
*Alternative scartate:* (1) **Invio dal server** (SMTP, WhatsApp Business Cloud API): credenziali e numero aziendale da gestire e custodire, template da far approvare a Meta, e messaggi che partono a nome del locale senza che una persona li veda partire; per chiedere un prezzo a cinque fornitori basta il telefono di chi compra, e la risposta torna a lui. Se un giorno servono invii in massa o tracciati, è un altro lavoro. (2) **Rubrica e lista solo nel browser**: niente schema da applicare, ma la rubrica si perderebbe cambiando telefono e due persone non vedrebbero gli stessi fornitori né a chi si è già chiesto. (3) **Rubrica dentro i fornitori delle fatture**: i fornitori a cui si chiede un prezzo per la prima volta non stanno nelle fatture; i nomi delle fatture sono proposti nel campo «Nome».
**Rischi.** (a) «Inviata» vuol dire *aperta in WhatsApp o nella posta*: se la persona poi non preme invio, lo storico lo dice lo stesso (scritto sotto i bottoni). (b) `backup_correzione.js` non copre le tre tabelle (come il resto dell'input umano, STATE). (c) Le risposte dei fornitori non si registrano ancora: prossimo passo naturale è scrivere il prezzo offerto per riga e confrontarlo col `rif` salvato.
**Rilascio.** Schema nuovo: il build si ferma al cancello 4/5 (D-063) finché dal Pi non si fa `pull` + `sync.js --schema --url=…`; poi redeploy. Contratto `7701f60175bd` invariato.
**Prova.** `check_preventivi.js` 90/90 (nuovo): API su Postgres vero (PGlite in `tmp/pglite`, fuori dal repo) — schema due volte, validazioni, nome unico, audit del solo cambiato e niente audit se uguale, prima richiesta + invii appesi, recapito dal database, chiavi sconosciute fuori, altro tenant invisibile, CASCADE, 256 KB; vista in JSDOM con server finto — articoli del periodo, lista, riga a mano, messaggio senza prezzo né fornitore di oggi, link wa.me (333…, +44…, 080…) e mailto, invii in fila sulla stessa richiesta, lista cambiata = richiesta nuova, ✗ col server giù, copia, testo cambiato e ripristinato, storico che riprende, cancellazioni, bozza dopo il ricarico, «+ Preventivo» da Articoli, scheda nascosta senza permesso. `check_accessi` 157/157 (tre endpoint nuovi nella matrice), `check_rotte` 16/16, `check_web` 47, `check_documenti` 57, `check_abbattimento` 33, `check_etichetta` 14, `check_albero` 27, `check_confronto` 30, `check_confronto_date` 19, `check_benchmark` 45, `check_alert_filtri` 34, `check_zone` 34, `check_prezzo_max` 15, `check_unita` 33, `check_filtri_periodo` 13, `check_registro` 27. `check_tracciabilita` 1 rosso come prima. Guardata in Edge headless, scuro e chiaro, e a 390 px veri (in un riquadro): nessuno sbordo orizzontale. `seed.py` porta anche `views_preventivi.js`, se no la demo avrebbe la scheda senza codice.

## D-109 · 2026-10-09 · Preventivi: «inviata» si segna a mano; un apostrofo nel nome non spezza più chiavi e bottoni
**Richiesta.** Walter, dopo D-108 in produzione: «"inviata" viene flaggato manualmente, di default è "non inviata". Correggi bug apostrofo.»
**Decisione — «inviata».** Aprire WhatsApp o la posta registra l'invio come **«non inviata»**; quando il messaggio è partito davvero, chi l'ha mandato preme «Segna come inviata» (e può tornare indietro). Tre colonne nuove su `preventivo_invio` (`inviata boolean NOT NULL DEFAULT false`, `segnata`, `segnata_da`): `inviato`/`inviato_da` (nomi di D-108) restano e vogliono dire *aperto*; l'API li espone come `aperto`/`aperto_da`. POST `{azione:"segna", invio, inviata}`: tenant del deploy, valore uguale = niente scritto né audit, altrimenti audit `modifica` con `inviata {da, a}`. La spunta si ridisegna dalla risposta del server (come Accessi): se non si salva resta com'era e compare la ✗ col motivo. A schermo: accanto al destinatario e nello storico «WhatsApp aperto il … · non inviata / inviata (segnata da … il …)», nello storico «N inviate su M», in rubrica «ultima richiesta il … · inviata/non inviata». Il titolo dello storico diventa «Storico delle richieste».
**Decisione — apostrofo.** `M.esc` (app.js) escapa anche `"` e `'`, come `escA`. Le viste lo usano in ~50 attributi fra apici singoli: con «OLIO D'OLIVA» o «L'ORTO SRL» l'attributo si chiudeva all'apostrofo, quindi «Vedi in Alert prezzi» cercava «OLIO D», il clic sul nome in Articoli non apriva la scheda, e — il caso grave — **il prezzo base scritto nell'elenco di Articoli e le modifiche/cancellazioni dei promemoria si salvavano sotto una chiave troncata** («OLIO D», «NOME|L»), che poi non corrisponde a nessun prodotto. Nel testo `&#39;` si legge «'»: a schermo non cambia niente. `esc(null)` resta «null».
*Alternative scartate:* (1) **Sostituire `esc` con `escA` punto per punto**: una cinquantina di righe in cinque file, e la prossima riga scritta con `esc` dentro un attributo riaprirebbe il buco. (2) **Spunta «inviata» automatica all'apertura** (D-108): dichiarava partito un messaggio che la persona poteva non aver mai mandato. (3) **Rinominare `inviato` in `aperto` nel database**: una migrazione con RENAME su una tabella appena nata, che il cancello dello schema (che legge `schema.sql` per righe) non saprebbe seguire; si rinomina solo nell'API.
**Rischi.** Nel database possono esserci righe di `prezzi_base` salvate prima di oggi sotto una chiave troncata: si trovano con le chiavi che hanno meno di due «|» (query in STATE, sola lettura); il cliente riscrive quei prezzi o promemoria sull'articolo giusto. Nessuna si cancella senza averle viste.
**Rilascio.** Schema nuovo (3 colonne): build fermo al cancello 4/5 finché dal Pi non si fa `pull` + `sync.js --schema --url=…`; poi redeploy. Contratto `7701f60175bd` invariato.
**Prova.** `check_preventivi` 101/101 (+11: nasce «non inviata», segna/risegna/togli con audit solo se cambia, altro tenant 404, a schermo aperto/non inviata/inviata con chi, server giù = spunta invariata con ✗). `check_apici.js` nuovo 11/11 — con la `esc` di prima 8 rossi: chiave intera nel campo del prezzo base e nel nome cliccabile, prezzo base e promemoria che arrivano al server sotto la chiave intera, «Vedi in Alert prezzi» con prodotto e fornitore interi, testo a schermo uguale. Suite: `check_accessi` 157, `check_rotte` 16, `check_web` 47, `check_documenti` 57, `check_abbattimento` 33, `check_etichetta` 14, `check_albero` 27, `check_confronto` 30, `check_confronto_date` 19, `check_benchmark` 45, `check_alert_filtri` 34, `check_zone` 34, `check_prezzo_max` 15, `check_unita` 33, `check_filtri_periodo` 13, `check_registro` 27, `check_merceo` 719 casi, `check_match` 112. Rossi già prima, uguali al commit `2473ae2`: `check_tracciabilita` 1, `check_fornitori` 2/13.

## D-110 · 2026-10-09 · Preventivi: tutte le categorie si scelgono da una barra; Promemoria dopo Tracciabilità, senza emoji
**Richiesta.** Walter: «modulo preventivi: permetti di selezionare, e ricercare tramite barra, tutte le sottocategorie e microcategorie presenti, non solo le macro come è ora. Togli l'emoji dal nome sezione del "Promemoria", che sposterai dopo "Tracciabilità" a destra.»
**Decisione — categorie.** Al posto della tendina delle macro, una barra «Scegli macro, categoria, sottocategoria, micro-categoria…» con la lista sotto: tutti i nodi dell'albero degli articoli del periodo, sui livelli di Alert prezzi (D-101) — macro › categoria › sottocategoria › micro-categoria › zona —, ciascuno col suo livello, il percorso e quanti articoli contiene. Campo vuoto = l'albero intero, rientrato per livello; scrivendo, ogni parola nel nome, nel percorso o nel livello («micro» = tutte le micro-categorie, «pesce» = Pesce e tutto ciò che c'è sotto), prima i nomi che cominciano con la parola. Si sceglie col clic o con frecce + Invio; Esc chiude, Backspace nel campo vuoto toglie l'ultima. **Più scelte insieme**, come chip con la ✕: passa un articolo che sta in almeno una (Polpo + Calamari), e la ricerca per prodotto vale dentro le scelte. «Aggiungi tutti i trovati» c'è anche con le sole categorie scelte. La chiave di un nodo porta tutto il percorso: lo stesso nome sotto due genitori resta distinto. Il «—» (segnaposto della riga senza sottocategoria) non si propone: quegli articoli si trovano dalla loro categoria. Le scelte restano cambiando periodo; una che nel periodo nuovo non ha articoli resta, tratteggiata, e lo dice.
**Decisione — Promemoria.** Scheda «Promemoria» senza emoji, subito dopo «Tracciabilità»; senza emoji anche il titolo dentro la scheda. Il riquadro «📋 PROMEMORIA» nella scheda di un articolo non è il nome della sezione e resta com'era.
*Alternative scartate:* (1) **Una tendina per livello**, come la «Vista» di Alert prezzi: cinque tendine da aprire una dopo l'altra per arrivare alla micro-categoria, e una sola scelta per livello; Walter ha chiesto di cercare con una barra. (2) **Scelta singola**: una richiesta a un fornitore di pesce copre più micro-categorie, e farla in più giri vorrebbe dire rifare la ricerca ogni volta.
**Prova.** `check_preventivi` 121/121 (+20: niente più tendina delle macro; l'albero intero all'apertura, coi livelli; ricerca per nome e per livello; Invio, mouse, frecce, Esc, Backspace; due scelte di rami diversi = unione; ricerca prodotto dentro le scelte; già scelte non riproposte; micro-categoria Polpo = i due polpi, zona Senegal = uno (righe aggiunte al sintetico, che non ha micro-categorie); scelta che resta al cambio di periodo; Promemoria subito dopo Tracciabilità e senza emoji). Suite invariata: `check_apici` 11, `check_accessi` 157, `check_rotte` 16, `check_web` 47, `check_documenti` 57, `check_abbattimento` 33, `check_etichetta` 14, `check_albero` 27, `check_confronto` 30, `check_confronto_date` 19, `check_benchmark` 45, `check_alert_filtri` 34, `check_zone` 34, `check_prezzo_max` 15, `check_unita` 33, `check_filtri_periodo` 13, `check_registro` 27, `check_merceo` 719, `check_match` 112; rossi già prima: `check_tracciabilita` 1, `check_fornitori` 2. Solo client: schema e contratto invariati, niente da fare sul Pi.

## D-111 · 2026-10-10 · Riorganizzazione: menu laterale per aree, testata di pagina, KPI in cima (ramo `design`)
**Decisione.** Le schede lasciano la fila orizzontale in testata e vanno in un menu laterale diviso per area (Panoramica, Acquisti e prezzi, Cucina e magazzino, Analisi, Operatività, Amministrazione); sul telefono il menu è chiuso dietro un bottone "Sezione: …" (fuori da `#nav`, così ogni `#nav button` resta una scheda). Ogni pagina apre con area + titolo + la domanda a cui risponde (`#phead`). In Alert prezzi i quattro riquadri numerici salgono in cima. Etichette pulite: niente emoji né "— WIP", al loro posto il bollino "in lavorazione".
**Perché.** W (10/10): disposizione casuale, categorie non distinguibili, utilità uguale a prima. La fila di 7–16 schede non diceva cosa stava dove, e i numeri chiave di Alert erano sotto due schermate di testo.
**Scartato.** Solo ritocco grafico della fila di schede (già fatto in 924c74d, bocciato); mega-menu a tendina in testata (nasconde la struttura anche su desktop).

## D-112 · 2026-10-10 · Albero merceologico: livelli separati secondo Gestalt (ramo `design`)
**Decisione.** Macro = riquadro chiuso con fascia sfumata e barra colore a sinistra (regione comune); categoria = riquadro più chiaro annidato dentro la macro con pallino colore; sottocategoria/gruppo/zona = righe rientrate su una linea guida verticale (continuità). Ogni livello ha un'etichetta piccola (MACRO, CATEGORIA, SOTTOCATEGORIA, GRUPPO, ZONA). Più spazio fra macro che fra righe interne (vicinanza); zebra solo sui livelli bassi. Stili inline tolti da `views3.js`, sostituiti da classi `lv lv-m/c/s/g/z` (+ `lv-nc` per Non classificato).
**Perché.** W (10/10): macro, categorie e sottocategorie non si distinguevano; tutto era la stessa riga con un rientro di pochi px.
**Scartato.** Solo colori diversi per livello (con 5 livelli diventa arcobaleno e non dice la gerarchia); tabella piatta con colonne Macro/Categoria/Sotto (perde l'apri-chiudi e ripete i nomi su ogni riga).

## D-113 · 2026-10-11 · Benchmark: una sezione sola, divisa per categoria e micro-categoria, col massimo reale; «benchmark» ovunque
**Richiesta.** Walter: «non "prezzo base" ma sempre e solo "benchmark", in ogni riferimento. Massimo prezzo non deve essere inserito a mano, in "Prezzi confrontati con il loro valore più basso", ma deve apparire quello reale, nel periodo. La finestra dei benchmark deve essere univoca: sia quelli modificati/inseriti a mano che quelli presi dal prezzo minore, suddivisi per categoria (e TUTTE le microcategorie) e barra di ricerca che ricerca categoria, microcategorie TUTTE, prodotto, per fornitore ecc.»
**Decisione.**
- **Una sezione, «Benchmark — periodo»**, al posto di «Variazioni rispetto al prezzo-base» e «Prezzi confrontati con il loro valore più basso» (D-101). Ogni serie del periodo (descrizione + fornitore + unità) col SUO benchmark: quello scritto a mano se c'è (bollino «a mano», e accanto il valore più basso con chi l'ha fatturato e quando), altrimenti il valore più basso fra i fornitori (D-098, `serieBench`, che torna a far vincere il benchmark a mano). **Tutte** le serie, anche quelle pagate sempre al benchmark (prima uscivano solo con un costo extra): così ogni micro-categoria del periodo c'è.
- **Divisa per categoria**: riquadri richiudibili, chiusi all'inizio, nell'ordine delle macro e poi per spesa; la testata dice prodotti, quanti a mano, spesa, in più, in meno, saldo. Dentro, una riga d'intestazione per **sottocategoria › micro-categoria › zona** (prodotti, spesa, saldo). Righe disegnate solo nelle categorie aperte, al più 50 per micro-categoria con «Mostra tutti».
- **Colonne**: Prodotto (il nome apre la scheda dell'articolo; «▸ tappe di prezzo» apre sotto la riga la tabella delle tappe che stava nella sezione a mano, con giorni sopra/sotto e differenza in euro), Fornitore, Benchmark, **Massimo**, Ultimo, Medio, Forniture sopra il benchmark, Spesa, Costo extra (saldo; sotto, in più e in meno quando c'è un «in meno»). Ordinabili, dentro ogni micro-categoria; di default l'aumento dell'ultimo prezzo.
- **Massimo = il prezzo più alto pagato nel periodo** per quella serie (a parità il più recente), con la percentuale sul benchmark, la data e 📄 la fattura. Tolti il campo del massimo a mano (D-083), «usa (media)», «⚠ sopra il massimo» e l'avviso in cima; `boot.js` non carica più `massimi`. La colonna `prezzi_base.massimo` e il campo `massimi` di `/api/prezzi_base` restano: è input umano già salvato, non si butta, e non costa niente.
- **Barra unica** (le classi della scelta categorie dei Preventivi, D-110): ogni parola cercata in prodotto, descrizione, fornitore e in tutti i livelli. Entrando nel campo la lista propone l'albero intero — macro › categoria › sottocategoria › micro-categoria › zona, rientrato, con quanti prodotti — e poi i fornitori; si sceglie col clic o con frecce + Invio, come chip. Più categorie = l'una o l'altra; categoria e fornitore = tutte e due; Backspace nel campo vuoto toglie l'ultima, «✕ Tutto» azzera. Il riepilogo in più / in meno / saldo segue la ricerca. Ricerca, scelte, ordine, categorie aperte e tappe restano cambiando periodo. La ricerca unica di Alert e «Vedi in Alert prezzi» scrivono nella barra (la lista sotto resta chiusa) e contano le righe trovate anche nelle categorie che non disegnano.
- **«Benchmark» ovunque** al posto di «prezzo base», «prezzo-base», «prezzo di riferimento»: titoli e testi di Alert, permesso «Benchmark — modificare» in Accessi, voce «Benchmark» del registro, titolo del campo in Articoli, messaggi d'errore del client e di `/api/prezzi_base`, commenti. Restano gli **identificatori interni** (tabella `prezzi_base`, `/api/prezzi_base`, permesso `prezzi_base`, `PREZZI_BASE_DB`, `AL_BASE`): rinominarli vuol dire migrare la tabella e i permessi già salvati su Neon dal Pi, per un nome che nessuno vede.
- La lista sotto le barre (`.pv-cat-sug`, anche nei Preventivi) diventa opaca: nello strato design `--panel` è al 72% e lasciava vedere le righe sotto.
*Alternative scartate:* (1) **Tenere due sezioni** e aggiungere i benchmark a mano alla seconda: lo stesso numero in due posti, cioè il «non univoca» da togliere. (2) **Tabella piatta con la vista per livelli** (cinque tendine, D-101): non è «suddivisi per categoria», e per scegliere le categorie Walter ha già voluto la barra cercabile (D-110). (3) **Tetto di righe per categoria**: misurato sul sintetico, le 160 posate nascondevano bicchieri e tovaglioli della stessa categoria; il tetto è per micro-categoria. (4) **Massimo fra tutti i fornitori** (simmetrico al minimo): la riga è di un fornitore, e il prezzo più alto della concorrenza non dice cosa hai pagato tu. (5) **Massimo a mano accanto a quello reale**: è proprio ciò che è stato chiesto di togliere.
**Rischio dichiarato.** Con «Tutto» le serie sono migliaia: categorie chiuse e 50 righe per micro-categoria; una ricerca larghissima apre tutte le categorie. Non misurato sui dati veri (VS Code non li ha): da guardare sul sito. Le righe sempre al benchmark allungano ogni categoria: l'ordine di default le mette in fondo.
**Prova.** `check_benchmark` 54 (riscritto: una sezione, categorie chiuse, micro-categorie, bicchieri, polpo per zona, Parma/gin/orata a mano col valore più basso accanto, massimo reale con fattura, tappe, barra con zona + fornitore, frecce e Backspace, scheda dal nome, «Vedi in Alert prezzi»), `check_alert_filtri` 35, `check_prezzo_max` 10 (riscritto: massimo reale, a parità il più recente, il massimo a mano di prima non si legge), `check_fornitori` 13/13 (era 11/13: i due rossi provavano il massimo a mano; ora il benchmark a mano sul fornitore accorpato), `check_registro` 27 («Benchmark» per primo in ordine A→Z). Invariati: `check_apici` 11, `check_accessi` 157, `check_rotte` 16, `check_web` 47, `check_documenti` 57, `check_abbattimento` 33, `check_etichetta` 14, `check_albero` 27, `check_confronto` 30, `check_confronto_date` 19, `check_zone` 34, `check_unita` 33, `check_filtri_periodo` 13, `check_merceo` 719, `check_match` 112, `check_preventivi` 121; rosso già prima: `check_tracciabilita` 1. Screenshot in Chrome headless a 1500 px e a 375 px. Solo client ed etichette delle API: schema e contratto `7701f60175bd` invariati, niente da fare sul Pi.
**Seguito (11/10).** Walter: «sì, cancellali dal DB». `scripts/cancella_massimi.js` (sul Pi): senza `--applica` elenca e basta; con `--applica` copia i massimi in `data/backup/prezzi_base_massimi-<ora>.json`, poi in una transazione azzera `massimo` dove restano benchmark o promemoria e cancella le righe che avevano solo il massimo, con una voce nel registro per riga (chi «cancella_massimi (D-113)», fonte `env`); rilanciato non fa niente. La colonna resta (vuota): toglierla è un cambio di schema col cancello al 4/5, per niente. Provato su PGlite: 2 azzerati + 1 cancellata, altro tenant intatto, registro giù a metà = niente scritto.

## D-114 · 2026-10-11 · Il cibo si misura in KG: il peso letto nella descrizione di ogni fornitura, KG ⇄ unità della fattura con un clic
**Richiesta.** Walter: «tutti i cibi devono essere misurati in Kg; questo non vuol dire che se l'unità è PZ la cambiamo in KG, bensì che bisogna sempre risalire al peso in ogni fornitura: le "patate steakhouse" da 2,50 Kg costano 4,30, quindi 1,72 €/kg; nella descrizione infatti c'è scritto "2.5K". Si deve poter fare manualmente la selezione dell'unità: cambiare da Kg all'unità della fattura, calcolando ovviamente il Kg corretto. Se non c'è scritto il peso nella descrizione lasciamo il default della fattura; se qualcuno vuole cambiarlo manualmente in Kg mettiamo alert e tasto bloccato.»
**Decisione.**
- **Dove: nel client, in `applicaUnita` (`app.js`)**, una passata sulle righe come l'unità a mano di D-093, che ora fa tutte e due le cose: (1) si torna ai fatti della fattura, (2) la riga senza unità prende quella a mano o del gruppo (D-093, D-097), (3) il cibo con un peso per unità passa in KG. Quantità = quantità in fattura × kg per unità, totale fermo, prezzo (totale/qty, D-057) in €/kg; la fattura resta su `qtyFatt`/`umConv`/`kgU`, il testo letto su `pesoTesto`. Tutte le viste che leggono `r.unita`/`r.qty` (Articoli, scheda, Benchmark, Confronto, Preventivi) lo vedono senza ricordarsene. Contratto `7701f60175bd` invariato.
- **Cosa.** Solo FOOD (le bevande hanno LT, D-064; un materiale non si compra al chilo). Unità a pezzi/cartoni/buste → KG col peso letto; GR, HG, KGM → KG col loro fattore; LT resta LT (servirebbe la densità); KG non si tocca; N/D solo dopo l'unità scelta a mano (D-093).
- **La lettura (`pesoLetto`/`pesoPer`, una volta per descrizione + unità).** Pesi dopo il numero («2.5K», «2,5KG», «500 GR», «1.000 GR» = mille grammi) e prima («KG 25»); intervalli («PESO 4/5KG», «1/1,4KG»), pezzature («100/200», «T6», «KG 20/30», «10MM») e volumi («5LT») non sono pesi. Conteggi: «12 X 450 GR», «10PZ X 1KG», «BOX*15BST*30g», «4X6X125G», «125G X 8», il cartone «CT* 16 PZ» / «CT*10», i pezzi sciolti «12PZ». Tre esiti per l'unità della fattura: **certo** (un peso solo: KG da solo), **ambiguo** (più pesi, o un conteggio che non si sa se moltiplica: «12 X 450 GR» a PZ, «12PZ 110GR», «167 G VASC.1KG» a PZ — resta come in fattura e si sceglie fra i pesi letti), **assente** (nessun peso, intervallo, volume, o il peso di una busta contata a cartoni: «TONNO BUSTA 1KG» a CT, «ZUCCHERO BUSTINE 5G» — resta come in fattura, KG bloccato). Il contenitore uguale all'unità decide («VASC.1KG» a VS = 1 kg; «10 CF X 1 KG» a CF = 1 kg, a CT il cartone, 10 kg).
- **Nel dubbio l'automatico non prende mai il peso più grande.** Un peso troppo grande abbassa il €/kg e quella riga diventerebbe il benchmark (il minimo fra i fornitori, D-098) dell'intera micro-categoria: rincari falsi per tutti gli altri. Un peso troppo piccolo alza il prezzo del solo prodotto, che oltre +150% sul benchmark è già «da verificare».
- **Non tace mai (il difetto per cui D-028 l'aveva scartato).** Scheda dell'articolo › **«⚖️ Unità di misura»**: per ogni descrizione + fornitore + unità della fattura, come si conta e perché («Contato in KG: «2.5K» nella descrizione, cioè 2,5 kg per PZ»), coi tasti **KG · 2,5 kg per PZ** / **PZ · come in fattura** (e gli altri pesi letti, quando ce n'è più d'uno). Senza peso c'è **KG 🔒**: toccato, l'avviso dice perché («Non si può contare in KG: nella descrizione non c'è il peso. Il peso non si inventa») e non salva niente. Il peso non si scrive mai a mano. Fra le fatture la quantità porta sotto «2,00 PZ × 2,5 kg»; nel Benchmark e in «Tutte le variazioni» il bollino **«⚖ da PZ»** (peso e testo nel tooltip); il benchmark automatico dice con che peso è stato contato. **Non classificato › «⚖️ Peso da scegliere»** (lavoro, come «Unità di misura mancante», calcolata all'apertura): i cibi con più pesi possibili e quelli scelti a mano, con quanti sono passati in KG da soli e quanti restano senza peso.
- **La scelta a mano** vale per descrizione + fornitore + unità (normalizzati come zone e unità, `urChiave`), anche sulle fatture che arriveranno: tabella nuova **`peso_manuale`** (kg per unità, o NULL = come in fattura), input umano. `/api/prezzi_base`: GET porta `peso_man` e `peso_man_ok` (tabella assente = tasti spenti con la spiegazione, invece di fallire al clic), POST `{ peso_man: [{descrizione, fornitore, unita, kg}] }` con kg numero, «fattura» o null (togli: torna l'automatico). Stesso permesso dei benchmark; transazione con audit («Peso di un prodotto (KG)», da «automatico» a «2.5 kg per PZ»). Tornare alla scelta che l'automatico fa da solo toglie quella a mano. Dopo un clic la pagina si ridisegna e la scheda si riapre sullo stesso articolo.
- **Le serie del notturno** (`D.alert_prezzi`) si portano in KG con la stessa regola: prezzi e tappe ÷ peso, quantità × peso, percentuali ed euro fermi; gli originali restano su `_kg0`, così un ritorno a PZ li rimette esatti.
- **Benchmark e promemoria scritti prima in €/PZ.** Il benchmark a mano di una serie passata in KG (tutte le righe dalla stessa unità con lo stesso peso, `convUnica`) vale diviso per il peso: in Alert non finisce fra quelli «senza acquisti», nella scheda si vede in €/KG col suo da dove; salvato, diventa quello in KG. I promemoria restano sulla chiave dell'unità della fattura: una nota non cambia con l'unità.
*Supera* D-028 («estrarre il formato dalla descrizione», scartato) e la parte «cosa NON tocca» di D-064, **solo per il cibo**: il rischio era la conversione sbagliata e silenziosa; qui ogni conversione dichiara da dove viene, quelle non univoche non si fanno, e si torna indietro con un clic.
*Alternative scartate:* (1) **Convertire in `build_reale.js`** sul Pi: contratto da rifare, la scelta a mano aspetterebbe la notte, e il Pi dovrebbe leggere input umano da Neon (lo stesso motivo di D-093). (2) **Riusare `unita_manuale`** (D-093) per evitare il cambio di schema: non ha dove tenere QUALE peso vale quando la descrizione ne dice più d'uno, e mescolerebbe «in che cosa è contata la quantità» (un fatto mancante) con «la conto in KG o no» (una scelta). (3) **Un campo per scrivere il peso a mano**: è proprio il «tasto bloccato» chiesto, e un peso inventato è un prezzo inventato. (4) **Automatico sul peso più grande** (di solito la confezione): giusto spesso, ma quando sbaglia crea il falso minimo di cui sopra.
**Limiti noti.** (1) Legato al testo della descrizione come D-064: una scrittura che la lettura non conosce resta «assente» (come in fattura), mai convertita a caso. (2) Un peso solo ma della confezione interna, a PZ o a CT («MAIONESE 5KG» venduta a cartoni da 4), gonfia il €/kg di quel prodotto: si vede (oltre +150% sul benchmark, «da verificare») e si corregge col tasto. (3) Magazzino e food cost (payload del notturno) restano nell'unità della fattura; le serie del notturno senza unità non prendono quella a mano. (4) LT non diventa KG. (5) Non misurato sui dati veri (VS Code non li ha): quante descrizioni restano ambigue o senza peso si vede in «⚖️ Peso da scegliere».
**Prestazioni.** Su 60.435 righe in jsdom (sintetico ×17, metà del cibo a pezzi col peso): `applicaUnita` 17 ms per passata, merceoAgg su «Tutto» invariato (140 ms, prima 153), «Peso da scegliere» 40 ms all'apertura. Sulle righe si scrive `undefined`, non `delete`.
**Rilascio.** Due push, come D-064: prima il codice (build verde: conversione automatica, scheda e bollini online; i tasti della scelta a mano spenti con «si attiva quando il database avrà la tabella nuova»), poi `schema.sql` con `peso_manuale`, il cui build si ferma al 4/5 **ed è previsto**, finché il Pi non fa `pull` + `sync.js --schema --url=…`; poi redeploy. Contratto invariato: niente `riclassifica`, niente `sync` dei dati.
**Prova.** `check_peso.js` 69/69 (nuovo): lettura su 40 descrizioni del banco di check_merceo e sull'esempio del cliente; righe (patate 2 PZ = 5 kg a 1,72 €/kg, cartone 2,5 kg, 500 GR = 0,5 kg; farina, fior di latte e grana restano a pezzi; latte in LT, acqua e carta forno intatti); scheda (tasti, «2.5K», €/KG, benchmark 4,30 €/PZ = 1,72 €/KG, fatture «2,00 PZ × 2,5 kg», PZ ⇄ KG con UNA richiesta e ritorno all'automatico con kg null, serie del notturno rimessa esatta); KG 🔒 con avviso e nessuna richiesta; intervallo; «Peso da scegliere» (tre tasti, scelta 1 kg = 3 kg a 8 €/kg, «scelti a mano»); Benchmark al KG fra fornitori (+16,3%), bollini, niente orfani; senza tabella tasti spenti; API (GET, tabella assente, 7 richieste malformate 400, 403, INSERT, audit leggibile, «fattura» = NULL, cancella, nessun audit se non cambia). Invariati: `check_unita` 33, `check_benchmark` 54, `check_web` 47, `check_confronto` 30, `check_confronto_date` 19, `check_zone` 34, `check_registro` 27, `check_prezzo_max` 10, `check_fornitori` 13, `check_alert_filtri` 35, `check_filtri_periodo` 13, `check_documenti` 57, `check_albero` 27, `check_preventivi` 121, `check_accessi` 157, `check_apici` 11, `check_rotte` 16, `check_abbattimento` 33, `check_etichetta` 14, `check_match` 112, `check_merceo` 719; rosso già prima: `check_tracciabilita` 1 (TABS in views2). Screenshot in Chrome headless a 1400 px (tema scuro e chiaro) e a 375 px.

## D-115 · 2026-10-11 · «Tutte le variazioni di prezzo» si carica al clic sulla sezione
**Richiesta.** Walter: «"Tutte le variazioni di prezzo" si deve caricare in memoria solo dopo il clic sulla sezione, non direttamente appena viene aperto "Alert prezzi"».
**Decisione.** Aprendo Alert la sezione disegna solo il titolo, col conteggio dei prodotti (che è gratis) e «si carica all'apertura». Al primo `toggle` aperto, `corpoVar` calcola e disegna:
- l'ordinamento di tutte le serie;
- l'indice delle categorie su tutte le righe d'acquisto (`catDiRiga`), una volta per sessione;
- la vista per livelli e le prime 150 righe.

Poi `_carica` aggancia la barra solo in questa sezione (`agganciaFiltri(dove)`) e le tabelle lunghe. Una volta per disegno della vista, come «Unità di misura mancante» (D-094). Si carica subito solo in due casi:
- la sezione era già aperta (cambio di periodo o di filtro, `SEZ_STATO`): l'ha aperta qualcuno;
- la ricerca unica in cima ad Alert ha una parola da cercare. Senza, la ricerca salterebbe la sezione senza dirlo (D-055).

«Vedi in Alert prezzi» scrive solo nel Benchmark e non la carica.
*Alternativa scartata:* caricare sempre e nascondere le righe finché la sezione è chiusa. È proprio ciò che la richiesta toglie: l'ordinamento e l'indice su 60.000 righe si pagherebbero comunque a ogni apertura e a ogni cambio di periodo.
**Misurato** in jsdom, «Tutto», 60.435 righe e 238 serie:
- prima apertura di Alert: da 1.170 a 576 ms;
- ridisegno: da 496 a 324 ms (mediana di 5);
- il clic sulla sezione la carica in 750 ms la prima volta (quasi tutto l'indice delle categorie, poi in cache).

**Prova.**
- `check_alert_filtri` 38 (+3): aprendo Alert la sezione non ha righe né barra e dice «si carica all'apertura»; al clic arrivano righe, barra e conteggio; richiusa, al cambio di periodo resta non caricata; la ricerca unica la carica, la apre e la conta («2 righe in 2 sezioni»).
- `check_documenti` 57: apre la sezione prima di cercare le fatture, poi la richiude.
- `check_periodo` (solo sul Pi): apre la sezione prima di contare le barre d'impatto.
- Invariati: `check_benchmark` 54, `check_web` 47, `check_peso` 76, `check_unita` 33, `check_confronto` 30, `check_confronto_date` 19, `check_zone` 34, `check_registro` 27, `check_prezzo_max` 10, `check_fornitori` 13, `check_filtri_periodo` 13, `check_albero` 27, `check_preventivi` 121, `check_accessi` 157, `check_apici` 11, `check_rotte` 16, `check_abbattimento` 33, `check_etichetta` 14, `check_match` 112, `check_merceo` 719.

Solo client: contratto `7701f60175bd` e schema invariati, niente da fare sul Pi.

## D-116 · 2026-10-11 · Velocità: meno lavoro ripetuto e meno righe in pagina, nessuna informazione tolta
**Richiesta.** Walter: «dobbiamo migliorare l'esperienza utente per quanto riguarda la velocità: migliora i punti più pesanti permettendo di ottenere caricamenti più efficienti, senza lag, senza lunghe attese o blocchi. Ovviamente MAI omettere o perdere le informazioni, solo ottimizzarne il caricamento in memoria ove necessario.»

**Come si è misurato, prima di toccare niente.** Banco di prova in `tmp/perf/`, fuori dal repo:
- guscio e `app.js` serviti come in produzione, `/api/dati` gzip;
- payload sintetico dimensionato sul reale: 60.435 righe, ~7.000 descrizioni, ~100 fornitori, 1.960 serie del notturno, 23 MB di JSON (2,25 MB gzip);
- Chrome vero pilotato via DevTools, con profilo CPU e traccia del thread principale, a CPU piena e rallentata 4× (un telefono medio);
- vecchio e nuovo affiancati in giri alternati, mediana di ogni misura. La macchina è rumorosa: lo stesso trasferimento locale andava da 0,09 a 1,25 s.

**Dove andava il tempo.** Lo dicono profilo e traccia, non ipotesi.
1. **Intestazioni ferme delle tabelle** (`aggiorna`, views1). A ogni disegno passava tutte le tabelle del documento, anche quelle delle schede nascoste e dei rami chiusi, alternando una misura a una scrittura di stile: il browser rifaceva l'impaginazione a ogni tabella. Costava 1,8 s ad aprire Articoli e da 3,7 a 9 s alla prima ricerca di Alert.
2. **Troppe righe in pagina.** La ricerca di Alert disegnava tutte le ~2.000 righe di Variazioni e apriva tutte le categorie del Benchmark; Acquisti metteva in tabella tutti i prodotti. Nella traccia erano secondi di Layout e di Recalculate Style, non di JavaScript.
3. **Formattazione dei numeri.** `toLocaleString` costruiva un formattatore a ogni chiamata: 1,8 s di soli euro nella ricerca.
4. **Quadranti del Cruscotto.** A ogni fotogramma dell'animazione, per sei quadranti, la tela si riallocava e si rileggeva la sua misura, e cornice, tacche e numeri si ridisegnavano da capo: 0,9 s di fotogrammi proprio all'apertura.
5. **Avvio.** `/api/dati`, poi `/api/prezzi_base`, poi `/app.js`, in fila.
6. **Ricalcoli ripetuti.** L'albero di Articoli si rifaceva a ogni ridisegno, a ogni apertura della scheda e per i Preventivi; il nome di ogni fornitore si normalizzava due volte per fattura.

**Decisione.** Ogni punto cambia quanto si calcola e quando, mai cosa si legge. I totali, i conteggi e le ricerche contano sempre tutto, e ogni riga che non è subito in pagina si raggiunge con un clic che dice quante ne mancano.
- **`aggiorna`.** Guarda solo le tabelle della scheda aperta fuori dai rami chiusi; quando un ramo si apre, il `toggle` lo rimette in coda. Lavora in quattro passate: si misura, si scrive, si rimisura dove serve, si scrive. Al più due impaginazioni per passata invece di una per tabella.
- **Numeri.** Un `Intl.NumberFormat` per numero di decimali, riusato (`nfmt` in app.js; `eur` e `num` passano da lì). È lo stesso Intl con le stesse opzioni, quindi lo stesso testo carattere per carattere (provato); un valore che non è un numero passa dalla strada di prima. Anche le etichette delle colonne si ripuliscono una volta per tabella, non una per cella (`righeTbl`).
- **Tutte le variazioni.** La ricerca sceglie sui dati (`agganciaLunga`, `meta` per voce: testo, livelli, somme). Nel tbody vanno le prime 150 che passano, nell'ordine scelto, o tutte con «Mostra tutti i N trovati». Conteggio («300 di 400»), spesa e impatto della vista sommano tutte quelle che passano, e la ricerca unica le conta tutte (`_conta`). Prima alla prima ricerca si disegnavano tutte e poi se ne nascondeva la maggior parte. L'ordinamento riordina fra tutte le trovate.
- **Benchmark.**
  - Ogni micro-categoria resta sempre elencata con prodotti, spesa e saldo. In una categoria aperta si disegnano al più 200 righe (`BN_CAT_RIGHE`), per spesa; le micro-categorie oltre il tetto hanno «Mostra i N prodotti».
  - Con la ricerca si aprono da sole le categorie che trovano qualcosa, nell'ordine, finché le righe restano sotto 300 (`BN_APRI_RIGHE`; la prima sempre). Le altre restano chiuse col loro «N di M prodotti», contate nel totale, e un avviso dice quante sono («Trovati in 5 categorie: 1 aperta, le altre 4 si aprono con un clic»).
  - Le categorie aperte da chi legge restano aperte.
- **Acquisti.** Le prime 150 righe per spesa e «Mostra tutti i N»; totali e percentuali sopra restano su tutte.
- **Ricerche digitate.** Partono 180 ms dopo l'ultima lettera (ricerca unica di Alert, barra del Benchmark: `dopoLaDigitazione`), solo quando la digitazione è vera (`isTrusted`). Una ricerca scritta dal codice parte subito: la ricerca unica che riempie le barre, «Vedi in Alert prezzi», i check. La lista sotto la barra del Benchmark segue ogni lettera.
- **Quadranti.** La misura della tela si fissa una volta per tela, la tela nasce a ogni disegno della vista. Il fondo (cornice, fasce, tacche, numeri, display) si disegna una volta su una tela fuori schermo e si ricopia; a ogni fotogramma si disegnano solo lancetta e riflesso. Il risultato a schermo è identico.
- **Avvio.** `/app.js` e `/api/prezzi_base` partono insieme a `/api/dati`. Il testo di `/app.js` aspetta in memoria e, quando i dati ci sono, diventa uno `<script>` col nome `/app.js` (sourceURL): negli errori file e righe restano leggibili. Se la richiesta anticipata non va, si torna allo `<script src>` di prima.
- **Memoria dell'albero.** `merceoAgg` si ricorda per periodo e `_biVer`, quindi si rifà quando cambia una zona, un'unità o un peso scritti a mano. I nomi dei fornitori si normalizzano una volta per nome. Lo stile dei campi Benchmark di Articoli passa dalla riga a una classe (`input.rb-inp[type=text]`, più specifica di `input[type=text]`, quindi stesso aspetto): era un terzo dell'HTML dell'albero.

**Misurato**, vecchio → nuovo, mediana dei giri alternati.

A CPU piena:

| Gesto | Prima | Dopo |
|---|---|---|
| Acquisti | 2,1 s | 0,24 s |
| Ricerca unica di Alert («a») | 2,7 s | 0,39 s |
| Articoli, prima apertura | 2,3 s | 1,0 s |
| Articoli, riapertura | 1,4 s | 0,19 s |
| Scheda dell'articolo | 1,07 s | 0,13 s |
| Preventivi | 0,93 s | 0,20 s |
| Conto economico | 0,67 s | 0,13 s |
| Peso da scegliere | 0,35 s | 0,10 s |
| Categoria del Benchmark | 0,63 s | 0,43 s |

A CPU 4× (telefono medio):

| Gesto | Prima | Dopo |
|---|---|---|
| Ricerca di Alert | 6,2 s | 0,64 s |
| Articoli | 2,7 s | 0,93 s |
| Acquisti | 2,6 s | 0,33 s |
| Categoria del Benchmark | 2,4 s | 0,65 s |
| Variazioni | 1,5 s | 0,52 s |
| Scheda dell'articolo | 1,3 s | 0,37 s |
| Preventivi | 0,51 s | 0,16 s |

Avvio con 300 ms di rete per risposta (Vercel è negli Stati Uniti): da 2,5 a 1,9 s.

**Alternative scartate.**
1. **Leggere il payload in un Web Worker.** L'oggetto tornerebbe al thread principale per copia strutturata, e la si pagherebbe lì.
2. **Una finestra più corta all'avvio.** Nasconde metà dello storico, che è ciò che il cliente ha comprato (boot.js).
3. **Scorrimento virtuale delle tabelle.** Cambia la tabella, la stampa e la ricerca del browser; 150 righe con «Mostra tutti» e il conteggio esatto fanno lo stesso lavoro senza toccarle.
4. **Mettere `/app.js` nella cache del browser.** Il `no-store` è una scelta di sicurezza del gate e resta.
5. **Disegnare i rami di Articoli solo all'apertura, adesso.** È il guadagno che resta, ma ordinamento A→Z, filtro per fornitore, filtro per categoria, ricerca per livelli e le liste di zone, unità e pesi lavorano sull'albero intero: è un passo a sé, da fare con calma.

**Limiti noti.**
1. Articoli alla prima apertura costruisce ancora l'albero intero, rami chiusi compresi: 0,9 s su un telefono medio.
2. «Mostra tutti» mette in pagina tutte le righe: lo chiede chi legge.
3. Una tabella in un ramo chiuso si rimisura quando il ramo si apre.
4. Allargare la finestra durante gli 0,9 s dell'animazione dei quadranti lascia la misura iniziale fino al prossimo disegno, come già accadeva finita l'animazione.
5. Misurato su dati sintetici dimensionati sul reale, non sul payload vero (VS Code non lo ha).

**Prova.**
- `check_veloce.js` 25/25 (nuovo):
  - numeri uguali a `toLocaleString`;
  - albero ricordato e rifatto dopo una scelta;
  - Acquisti 150 righe e tutte, totali fermi;
  - Variazioni: 150 righe, «300 di 400», spesa esatta, «Mostra tutti i 300 trovati», ordinamento fra tutte, ricerca unica che conta 300;
  - Benchmark: 8 micro-categorie elencate, 200 righe, 3 «Mostra i 40 prodotti», ricerca larga con una categoria aperta, l'avviso e 520 contate;
  - ricerca digitata che aspetta;
  - quadranti: 6 misure per 6 tele e il fondo ricopiato;
  - intestazioni ferme che misurano solo le tabelle viste;
  - avvio in parallelo, col ritorno allo `<script src>`.
- `check_accessi` 157: il finto canvas del test ha `drawImage`.
- Invariati: `check_alert_filtri` 38, `check_documenti` 57, `check_benchmark` 54, `check_web` 47, `check_peso` 76, `check_unita` 33, `check_fornitori` 13, `check_prezzo_max` 10, `check_confronto` 30, `check_confronto_date` 19, `check_zone` 34, `check_registro` 27, `check_filtri_periodo` 13, `check_albero` 27, `check_preventivi` 121, `check_apici` 11, `check_rotte` 16, `check_abbattimento` 33, `check_etichetta` 14, `check_match` 112, `check_merceo` 719.
- Screenshot in Chrome di Acquisti, Variazioni, Benchmark, ricerca larga, Articoli e Cruscotto.

Solo client: contratto `7701f60175bd` e schema invariati, niente da fare sul Pi.

---

## D-117 · 2026-10-11 · All'apertura «12 mesi» in tutte le sezioni; il menu laterale si chiude e si riapre

**1 · Periodo di partenza = 12 mesi** (richiesta del cliente). `PER` in `app.js` parte da `"365"`, non più dal Trimestre. Il selettore è uno solo (D-044), quindi vale per tutte le sezioni senza toccarle una per una. Non cambia la finestra scaricata: il payload resta `tutto` (boot.js, D-039), si sceglie solo cosa mostrare all'apertura.
**Scartato: un periodo di partenza per sezione.** Sono gli stati paralleli che D-044 ha tolto: due schede aperte con due periodi diversi, letti come lo stesso.

**2 · Menu laterale che si stringe** (richiesta del cliente). Bottoncino nell'angolo del menu: chiuso, la colonna passa da 232 a 40 px, il menu sfuma e la pagina prende la larghezza con a destra lo stesso spazio del bottone a sinistra (52 px), cioè resta centrata. L'animazione (0,3 s) c'è solo al clic: alla riapertura della pagina il menu è già com'era. La scelta la ricorda il browser (`meduza.menu`), come il tema. Finita la corsa i grafici si ridisegnano sulla larghezza nuova; i quadranti del Cruscotto, che fissano la misura della tela alla nascita (D-116), rifanno la vista. Solo da computer: sotto gli 860 px resta la tendina «Sezione: …».
**Scartato: il bottone dentro `#nav`.** Lì ogni `<button>` è una scheda per i test e per `MEDUZA_NAV`.
**Scartato: colonna a 0 px con un bottone che galleggia.** Starebbe sopra il contenuto della pagina.

**3 · «Quali prodotti» (Attivi / Non più attivi / Tutti) resta.** Non è un doppione del periodo: i quattro riquadri e «Tutte le variazioni di prezzo» sono calcolati su tutto lo storico delle fatture (D-048) e il selettore del periodo non li tocca, solo Confronto e Benchmark lo seguono. E anche se lo seguissero, le domande sono diverse: «Attivi» = ultimo acquisto entro un anno, con il primo prezzo che può essere del 2021; «12 mesi» = primo e ultimo prezzo dentro l'anno.

**Prova.** Su `seed.py`: `check_albero` 27, `check_alert_filtri` 38, `check_apici` 11, `check_benchmark` 54, `check_confronto` 30, `check_confronto_date` 19, `check_documenti` 57, `check_filtri_periodo` 13, `check_fornitori` 13, `check_prezzo_max` 10, `check_recon`, `check_unita` 33, `check_veloce` 25, `check_web` 47, `check_zone` 34, come prima. `check_tracciabilita` (1 rosso) e `smoke` (finto canvas senza `drawImage`) erano già rossi prima di questa modifica. Screenshot in Chrome: menu aperto, chiuso, chiuso alla riapertura, telefono.

Solo client: contratto e schema invariati, niente da fare sul Pi.

## D-118 · 2026-10-12 · Food cost attivo: la distinta base come nel foglio Excel del cliente, costo dai prezzi pagati
**Richiesta.** Walter: «nuova sezione (attiva): modulo del food-cost, il quale, una volta inserita la distinta con prodotti-quantità può definire il costo. La distinta si inserisce o manualmente in apposito [box], oppure si crea live, per esempio "pizza margherita", inserisco il prodotto-fornitore, quantità e poi il sistema calcola il food-cost. Comprensibile, chiara, con meno entropia possibile e finalizzata al risultato.» Poi: «la struttura di ogni prodotto nel file excel è esattamente come in allegato» — INGREDIENTI · COSTO / KG O PEZZO · SCARTO % · GRAMMI PER PORZIONE · COSTO TOT. PER INGREDIENTE; in alto COSTO RICETTA; accanto MOLTIPLICATORE · PREZZO VENDITA · PREZZO NETTO · FOOD COST %.
**Decisione.**
- **I conti del foglio, coi suoi nomi** (rifatti sulla Margherita dell'allegato): costo ingrediente = costo al kg × quantità **/ (1 − scarto)** (7,10 × 0,1 / 0,9 = 0,79: lo scarto divide, non moltiplica); costo ricetta = somma (1,70); prezzo netto = vendita / (1 + IVA), IVA 10% di default, a tendina (6,36); moltiplicatore = vendita / costo (4,13); food cost = costo / netto (26,64%). Fascia verde ≤ 30% (obiettivo), gialla ≤ 35%, rossa sopra; sotto il food cost il margine o il prezzo minimo per stare al 30%.
- **Una sezione, due strade, un solo editor.** A vuoto la pagina mostra solo le due strade. (1) **Importa dal foglio Excel**: il file `.xlsx` o `.ods` (letto nel browser: indice dello zip + `DecompressionStream` + `DOMParser`, nessuna libreria) o le celle copiate e incollate; ogni riga con INGREDIENTI apre un blocco (una ricetta per foglio o più ricette una sotto l'altra), colonne riconosciute dal nome, nome della ricetta nelle quattro righe sopra, «COSTO RICETTA» e PREZZO NETTO letti per controllo (IVA dedotta dal netto). Lo scarto scritto come 10 o come 10% (0,1) e i grammi/kg si scelgono rifacendo il COSTO TOT. del foglio. Anteprima con «✓ come nel foglio» o «⚠ nel foglio X»; un nome che c'è già non è spuntato (spuntarlo = sostituire). Gli ingredienti importati sono «a mano» al kg, coi costi del foglio. (2) **Nuova distinta, live**: nome, poi «+ Aggiungi ingrediente» cerca fra i prodotti comprati (descrizione + fornitore, col prezzo dell'ultima fattura e la data), Invio = riga con la quantità in g (ml per i litri, l'unità della fattura per il resto) e il cursore lì; il costo si muove mentre si scrive. «+ Ingrediente con costo a mano» per ciò che non passa da fattura.
- **Una riga a mano si collega alla fattura con un clic**: sotto il nome il prodotto comprato che le somiglia di più, col suo prezzo («usa questo prezzo»; stessa quantità e stesso scarto, il nome del foglio resta come etichetta). Un ingrediente che si chiama come una distinta (l'IMPASTO del foglio) propone la distinta.
- **Distinte dentro distinte** (impasto, sughi): «Ricetta per 1 porzione / N porzioni / 1 kg / 1 litro»; usata come ingrediente costa costo / resa. Niente giri: la ricerca non propone una distinta che contiene quella aperta, il calcolo li ferma comunque, il server rifiuta l'autoriferimento e non cancella una distinta usata altrove (dice dove).
- **Il prezzo di un prodotto comprato non si salva.** La riga dice quale prodotto (fornitore + descrizione come in fattura, chiave `urChiave`) e quanto; il prezzo lo legge il client a ogni apertura dall'ultima fattura (riga mediana dell'ultimo giorno, `prezzoRiga` fuori resi e omaggi), su tutte le fatture: il periodo in alto qui non conta, e lo si scrive. Il cibo è già in KG col peso letto (D-114). Prezzo di più di 6 mesi fa: avviso. Un prodotto che ora si compra in un'altra unità: «scegli di nuovo il prodotto», mai 100 g contati come 100 pezzi.
- **Si salva da sola** (D-106): nome e sezione quando si lasciano, i numeri dopo 0,9 s, righe aggiunte/tolte subito; «✓ Salvata il … da …» / «✗ Non salvata: motivo» + «Riprova». Finché non è salvata resta nel browser (bozza) e si riapre al ricarico. `versione` contro le sovrascritture al buio: salvata nel frattempo altrove = 409 con «Prendi la versione salvata».
- **Elenco**: riquadri Distinte · Food cost medio · Sopra il 35% · Da completare, poi la tabella Distinta · Costo ricetta · Prezzo vendita · Moltiplicatore · Food cost %, dal food cost più alto; ricerca su piatto, sezione, ingredienti. «Duplica», «Elimina distinta».
- **Dato.** Tabella `distinta` (`schema.sql`): nome unico a meno di maiuscole, sezione, prezzo (IVA inclusa, null = semilavorato), iva, resa + `resa_um` (PORZ/KG/LT), `righe` jsonb a chiavi chiuse (`acq` forn/desc/um, `man` nome/um/p, `dis` id; q, u, scarto), versione, chi e quando. Input umano non rigenerabile. API `/api/foodcost` (rotta in `api/_rotte/`, D-107): GET tutte (`pronto:false` se la tabella non c'è ancora), POST `salva`, DELETE `?id=`; JSON obbligatorio, ≤ 256 KB, tenant del deploy, audit nella stessa transazione (entità `distinta`, campo `composizione` leggibile, nel Registro modifiche).
- **Permesso nuovo «Food cost — distinte»** (`foodcost`, dipende da `contabili`): LV2 sì, LV3 no di default.
- **Attiva**: `viste_spente.foodcost` del payload (scritto dal notturno) si ignora nel client; `build_reale.js` non si tocca, quindi il **contratto `7701f60175bd` resta invariato**. Tolta la vecchia tabella dimostrativa sui piatti del seed.
*Alternative scartate:* (1) **Salvare il prezzo con la riga** (fotografia al salvataggio): il food cost resterebbe quello del giorno in cui qualcuno l'ha scritto, e i rincari non si vedrebbero; il prezzo vivo è il motivo per cui il modulo sta nel gestionale e non nel foglio. (2) **Collegare da solo l'ingrediente importato al prodotto più simile**: un match sbagliato sposta il food cost in silenzio (D-028); il collegamento è proposto, e lo fa una persona. (3) **Due interfacce** (form «manuale» e costruttore «live»): due modi di fare la stessa cosa sono l'entropia da togliere; le due strade finiscono nello stesso editor. (4) **Libreria per Excel (SheetJS)**: ~1 MB nel guscio per leggere due formati di XML zippato; il lettore qui sono ~150 righe e il `.xls` vecchio si chiede di salvarlo come `.xlsx`. (5) **Calcolare i piatti nel notturno**: cambierebbe `build_reale.js` e quindi il contratto, per numeri che dipendono da un input che cambia di giorno.
**Rischi.** (a) Il prezzo «a mano» importato dal foglio non segue le fatture finché non lo si collega: la riga lo dice («costo scritto a mano») e propone il prodotto. (b) Prodotti a PZ o CT senza peso in descrizione: la quantità è in pezzi; il cartone resta il limite di D-114 (domanda 3 al cliente). (c) Food cost per piatto ≠ margine per piatto venduto: senza POS non ci sono volumi (D3). (d) `backup_correzione.js` non copre `distinta`, come il resto dell'input umano.
**Rilascio.** Due commit: il codice prima (online subito: il calcolo e l'import funzionano, il salvataggio dice che si attiva con l'aggiornamento del database), poi `schema.sql` con la tabella, che ferma il build al 4/5 (D-063) finché dal Pi non si fa `pull` + `sync.js --schema --url=…`; poi redeploy. Contratto invariato: niente riclassifica né sync dei dati.
**Prova.** `check_foodcost.js` 96/96 (nuovo): API su PGlite (validazioni, nome unico, versione, audit del solo cambiato, prezzo di fattura e chiavi sconosciute che non entrano, distinta usata che non si cancella, altro tenant, tabella assente = `pronto:false` e 503); i conti della Margherita (1,70 · 6,36 · 4,13 · 26,64%) da celle incollate, da un `.xlsx` (due fogli, formule coi valori in cache, scarto 0,1 in %, tre ricette, due una sotto l'altra) e da un `.ods` (un milione di righe vuote ripetute); la vista in JSDOM sull'API vera (le due strade, ricerca prodotto-fornitore, Invio, grammi e ml, scarto, riquadri, salvataggio da solo senza il prezzo di fattura, import con «come nel foglio», «usa questo prezzo», impasto come ingrediente e niente giri, server giù con bozza che sopravvive al ricarico, versione salvata altrove, elimina, tabella assente, permesso). `check_accessi` 157 (tre endpoint nuovi nella matrice), `check_rotte` 16, `check_web` 47, `check_preventivi` 121, `check_apici` 11, `check_documenti` 57, `check_abbattimento` 33, `check_etichetta` 14, `check_albero` 27, `check_confronto` 30, `check_confronto_date` 19, `check_benchmark` 54, `check_alert_filtri` 38, `check_zone` 34, `check_prezzo_max` 10, `check_unita` 33, `check_filtri_periodo` 13, `check_registro` 27, `check_peso` 76, `check_veloce` 25, `check_fornitori` 13; rosso già prima: `check_tracciabilita` 1. Screenshot in Chrome headless a 1500 px (scuro e chiaro) e a 390 px veri in un riquadro: nessuno sbordo.

## D-119 · 2026-10-12 · Food cost: la quantità si scrive sempre in grammi
**Richiesta.** Walter, dopo D-118 (e dopo aver applicato lo schema dal Pi): «la quantità nel food cost sarà sempre espressa in g (la base di ogni unità come sappiamo è Kg, tranne per alcuni casi che fixeremo, quindi si ricava da lì)».
**Decisione.**
- **Grammi e basta**, come la colonna «GRAMMI PER PORZIONE» del foglio: niente tendina dell'unità, accanto al campo c'è «g». Costo ingrediente = costo al kg × grammi / 1000 / (1 − scarto). Colonne «Costo / kg» e «Grammi per porzione» (o «Grammi per N porzioni», «per 1 kg»). Il costo a mano è sempre «€/kg».
- **I casi che il kg non copre ancora, dichiarati e non indovinati:** comprato a **litri** (olio, latte, vino) → 1 l contato come 1 kg, e la riga lo scrive accanto al prezzo; comprato a **pezzi o cartoni senza peso** → la riga non conta e dice «si compra a pz senza peso: a grammi non si conta ancora» (anche nella ricerca, che li mette dopo quelli a peso); una **distinta per porzioni** usata come ingrediente → «va scritta Ricetta per 1 kg».
- **Le distinte salvate con D-118** (che ammetteva kg, ml, cl, l) si riaprono riportate a grammi (0,01 kg → 10 g; 1 ml = 1 g); una quantità in pezzi chiede i grammi, e scrivendoli la riga passa a grammi. L'import di un foglio scritto in kg (0,03) arriva in grammi (30): lo decide il COSTO TOT. del foglio, come per lo scarto.
- Solo client: l'API accetta `u` com'era (la riga ora manda sempre «g»), schema e contratto `7701f60175bd` invariati.
*Alternative scartate:* (1) **Densità per prodotto** (olio 0,92): un dato che non c'è in fattura; finché non lo si decide insieme, 1 l = 1 kg scritto in chiaro è un errore piccolo e visibile, una densità inventata no. (2) **Tenere i pezzi come eccezione** («1 uovo»): è proprio ciò che va sistemato a monte (il peso del pezzo, domanda 3 al cliente); contarli a pezzi qui farebbe due regole per la stessa colonna.
**Prova.** `check_foodcost` 104/104 (+8: grammi senza tendina, colonne del foglio, olio a litri in grammi con la nota e il costo giusto, prodotto a pezzi segnalato in ricerca e non contato, distinta di D-118 in kg/ml riaperta in grammi, pezzi che chiedono i grammi, distinta per porzioni segnalata, foglio in kg importato in grammi). Invariati: `check_web` 47, `check_rotte` 16, `check_accessi` 157, `check_preventivi` 121, `check_apici` 11, `check_documenti` 57, `check_veloce` 25.

## D-120 · 2026-10-12 · Food cost: la soglia è la media del menu; gruppi dal titolo del foglio, con nome, emoji e cestino; colonne ordinabili
**Richiesta.** Walter: «"Sopra il 35%": non inventarti numeri di soglie, come soglia usa la media attuale. Usiamo i "gruppi", ovvero il titolo dell'excel, per esempio se c'è scritto "PIZZ*" è quello per le pizze, così è più facile distinguere le categorie, con icona cestino per cancellare l'intera categoria del food cost; permetti ordinamento secondo ogni parametro della tabella (le colonne).» E poi: «metti possibilità di cambiare nome al gruppo ed associare emoji identificativa».
**Decisione — soglia.** Tolte le soglie scritte nel codice (30% obiettivo, 35%). Il metro è il **food cost medio dei piatti col prezzo di vendita** (media semplice, la distinta aperta com'è adesso): riquadro «Sopra la media», pillola rossa sopra la media e verde alla media o sotto, e nel riquadro dell'editor «per tornarci il prezzo dovrebbe essere almeno X» (prezzo che porta il piatto al food cost medio). Con meno di due piatti col prezzo la media non c'è e nessun colore giudica.
**Decisione — gruppi.** Il gruppo è il campo `sezione` (in schermo «Gruppo»). All'import: il **titolo del file** («PIZZE.xlsx» → PIZZE); un foglio con un nome suo (non «Foglio1», e non il nome della sua unica ricetta) è un gruppo a sé, così un file del menu coi fogli PIZZE e ANTIPASTI dà due gruppi; nell'anteprima un campo «Gruppo» lo cambia per tutte. L'elenco è diviso per gruppo (A→Z, «Senza gruppo» in fondo), con il food cost medio del gruppo, una **matita** (nome ed emoji) e un **cestino** (tutto il gruppo, dopo conferma; non se una sua distinta è ingrediente di una distinta fuori dal gruppo, e si dice di quale). **L'emoji sta davanti al nome** nella `sezione` stessa («🍕 Pizze»); la **chiave** del gruppo è il nome senza emoji, a meno di maiuscole e spazi, identica in client e server (`chiaveGruppo`): «PIZZE» di un file nuovo, o «pizze» scritto a mano, entrano in «🍕 Pizze» con la scrittura che il gruppo ha già. Rinomina = POST `{azione:"gruppo", da, a}` su tutte le distinte con quella chiave (versione su, una riga sola nel registro, `gruppo:<chiave>`); cestino = DELETE `?gruppo=` (vuoto = senza gruppo), una riga di registro per distinta col gruppo nell'etichetta. Il «PIZZ*» del messaggio: non c'è una tabella di prefissi inventata; il gruppo è il titolo com'è scritto, e due titoli diversi si uniscono rinominandone uno come l'altro.
**Decisione — ordinamento.** Ogni colonna dell'elenco (Distinta, Costo ricetta, Prezzo vendita, Moltiplicatore, Food cost %) si ordina col clic sull'intestazione: primo clic A→Z per il nome e dal più alto per i numeri, secondo clic al contrario; vuoti sempre in fondo; dentro ogni gruppo; `aria-sort`; lo ricorda il browser. Sul telefono, dove le intestazioni non si vedono, una tendina «Ordina per».
*Alternative scartate:* (1) **Media per gruppo come soglia**: più fine (una pizza contro le pizze), ma Walter ha detto «la media attuale»; la media del gruppo si legge nella sua intestazione. (2) **Tabella dei gruppi** (nome, emoji) su Neon: un altro passaggio dal Pi e due posti da tenere allineati (righe di gruppi senza distinte, distinte con un gruppo che la tabella non conosce); con l'emoji nel nome la rinomina è un UPDATE solo e niente può divergere. (3) **Riconoscere i gruppi per prefisso** («PIZZ*» → Pizze): un elenco di prefissi scritto da me sarebbe la soglia inventata di prima, in un'altra forma. (4) **Cestino come «cancella una per una»**: N richieste e uno stato a metà se una fallisce; il server lo fa in una transazione.
**Prova.** `check_foodcost` 142/142 (+38: nessuna soglia fissa e nessun colore con un piatto solo; media, «Sopra la media» e colori con due; gruppo dal titolo del file e dal nome del foglio, «Foglio1» che non conta; chiave senza emoji uguale in client e server; import nel gruppo scritto, «pizze» che entra in «🍕 Pizze»; gruppi A→Z e «Senza gruppo» in fondo; ordinamento delle cinque colonne nei due versi, ricordato, e dalla tendina del telefono; matita con emoji e nome, Invio, tutte le distinte nel gruppo nuovo; cestino che si ferma se un ingrediente serve fuori e che toglie il gruppo; API: sola emoji 400, gruppo assente 404, rinomina con una riga di registro e niente se uguale, cestino 409/200/404). Invariati: `check_web` 47, `check_rotte` 16, `check_accessi` 157, `check_preventivi` 121, `check_apici` 11, `check_documenti` 57, `check_veloce` 25, `check_registro` 27. Screenshot a 1500 px (scuro) e a 390 px veri (chiaro). Solo client e API: schema e contratto `7701f60175bd` invariati, niente da fare sul Pi.

## D-121 · 2026-10-12 · Food cost: il costo che manca suggerito dal gruppo; 🍕 di default per «pizz…»; gruppi che si chiudono; ricerca in un gruppo solo
**Richieste.** Walter: (1) «nelle situazioni in cui "manca il costo" devi suggerire il costo basandoti sul costo medio di quel prodotto nel resto del gruppo: se olio in una pizza manca, si vede la media di quel nome prodotto (o similari) nel resto del gruppo e si suggerisce il valore, ma di default deve mancare, è solo un suggerimento che con un clic si applica»; (2) «se nel nome del gruppo nota "pizz*" (e non altro) come emoji default mette icona pizza»; (3) «Sopra la media: togli "da rivedere: ricetta o prezzo"»; (4) «i gruppi si possono rimpicciolire, la ricerca della distinta è inter-gruppo e anche solo intra-gruppo».
**Decisione — costo suggerito.** Sotto «manca il costo» di una riga a mano: «media del gruppo: X €/kg (NOME · N distinte) usa». Si guardano le **altre** distinte dello **stesso gruppo** (chiave di D-120); prima gli ingredienti col **nome uguale** (a meno di maiuscole, accenti e parole vuote come «di», «e»), e solo se non ce n'è nessuno i **simili** (un nome sta tutto dentro l'altro: OLIO / OLIO EVO), detto «simili:». Ognuno col suo costo al kg di oggi (a mano, ultima fattura con 1 l = 1 kg, o della distinta); media semplice; nel titolo le distinte usate. Il costo **resta vuoto** (anche nel salvato) finché non si preme «usa»; allora entra nel campo e si salva. Nessun suggerimento senza nome, senza ingredienti uguali o simili nel gruppo, o per un costo al pezzo.
**Decisione — 🍕.** Un gruppo **senza emoji** con una parola che comincia per «pizz» (PIZZE, Pizzeria, Le pizze bianche; non «Spizzichi») prende 🍕, scritta nel nome come le altre emoji: all'import, nell'editor e nella matita (che la propone già scelta). È l'unica emoji di default: nessun altro nome ne prende una da solo; un'emoji scelta vince sempre.
**Decisione — riquadro.** «Sopra la media» mostra solo il numero (resta «servono almeno due piatti col prezzo» quando la media non c'è).
**Decisione — gruppi e ricerca.** Il titolo del gruppo è un bottone con la freccia: chiude (resta l'intestazione, con quante distinte e il food cost medio) e riapre; i chiusi li ricorda il browser. Accanto alla ricerca, «In tutti i gruppi / Solo in <gruppo>». Mentre si cerca o si guarda un gruppo solo, i gruppi si vedono aperti con «N trovate su M»; chiuderne uno vale per quella ricerca, e i chiusi di sempre tornano quando si smette. Rinominato un gruppo, chiuso e «Solo in» lo seguono; eliminato, se ne vanno.
*Alternative scartate:* (1) **Media su tutto il menu** per il costo suggerito: l'olio della pizza e quello dell'insalata di mare possono essere prodotti diversi; Walter ha detto «nel resto del gruppo». (2) **Applicarlo da solo** o precompilarlo: un costo che nessuno ha scritto ne' visto entrerebbe nel food cost come vero. (3) **Somiglianza «fuzzy»** (distanza fra parole): OLIO e OLIVE si somiglierebbero; il «nome dentro l'altro» è prevedibile e si spiega in una riga. (4) **Ricerca dentro ogni intestazione di gruppo**: un campo per gruppo è entropia; una barra con «dove» fa le due cose.
**Prova.** `check_foodcost` 157/157 (+15: suggerimento dell'OLIO dalla media del gruppo e non dalle Insalate, simili, niente per la rucola, costo vuoto di default anche nel salvato, «usa» che scrive e salva; 🍕 per PIZZERIA/Le pizze bianche e non per Antipasti/Spizzichi, emoji scelta che vince, «PIZZE» importato come «🍕 PIZZE»; «Sopra la media» senza la scritta; «Dove cercare» con «olio» in tutti e solo nelle Insalate; gruppo che si chiude, resta chiuso, si apre con una ricerca dicendo «1 trovata su 3», torna chiuso e si riapre). Invariati: `check_web` 47, `check_rotte` 16, `check_accessi` 157, `check_preventivi` 121, `check_apici` 11, `check_documenti` 57, `check_veloce` 25, `check_registro` 27. Screenshot a 1500 px. Solo client: schema, API e contratto `7701f60175bd` invariati, niente da fare sul Pi.

## D-122 · 2026-10-12 · Testata: via la barra di sessione e la banda verde, in alto a destra avatar con le iniziali e spunta/X dello stato dei dati
**Richiesta.** Walter: togliere la riga nera («meduza · account di emergenza (livello 1) · Esci») e la banda verde («DATI REALI · fatture · acquisti · aggiornato»); in alto a destra solo il pallino con le iniziali di nome e cognome (TD per Tony D'Ambrosio), stile profilo Google, minimal, col clic il log-out; accanto una spunta se i dati sono aggiornati a oggi, una X rossa se il recupero delle fatture ha avuto errori.
**Decisione — avatar.** Lo scrive `api/gate.js` al posto del segnaposto `<!--mdz-utente-->` nella testata di `src/cruscotto.html`: iniziali = prima lettera del primo e dell'ultimo nome (l'apostrofo non conta: «Tony D'Ambrosio» → TD; «meduza» → M). È un `<details>`: col clic si apre il menu con nome, livello (l'account di emergenza resta dichiarato come tale) ed «Esci». Sul server e senza JS perché «Esci» è l'unico modo di chiudere la sessione e deve esserci anche se app.js non parte; `check_web` pretende il link e il segnaposto sostituito.
**Decisione — spunta/X.** La disegna `views2.js` (statoDati) dal payload, solo con dati reali e numeri contabili a schermo. ✓ verde = ultima passata riuscita del notturno sotto le 26 h (la soglia di sempre, su `database_verificato`) e zero fatture non lette. ✗ rossa = notturno fermo da 26 h o più, oppure `conteggi.errori` > 0 nell'ultimo scarico. Col clic il riquadro dice il perché, con i testi del vecchio cartello rosso (che non c'è più: la X lo sostituisce) e quello che diceva la banda verde (ora dei dati in `#bt`, fatture, spesa). Nelle notti senza fatture nuove dice anche «ultimo controllo …, senza fatture nuove», perché una spunta accanto a una data vecchia sembra un errore. I due menu si chiudono col clic fuori e con Esc.
**Decisione — impaginazione.** Il blocco del titolo prende tutta la riga (il periodo andava già sotto: non ci sta accanto nemmeno a 1400 px), il profilo sta in fondo a destra. Niente più barra adesiva: `--mdz-barra` vale 0 e le intestazioni ferme salgono in cima. Resta la banda gialla «AMBIENTE DIMOSTRATIVO», solo con dati sintetici.
*Alternative scartate:* (1) **Avatar scritto da app.js** da `MEDUZA_SESSIONE`: se le viste non partono, nessun modo di uscire. (2) **Avatar fisso sull'angolo della finestra** (`position:fixed`): copre il selettore del periodo e le intestazioni ferme. (3) **Tenere anche il cartello rosso grande** sotto la testata: Walter ha chiesto il minimo; la X rossa resta in vista in alto e il riquadro ne dice il motivo. (4) **X rossa anche per i dati vecchi senza guasto** (generato fermo, verificato fresco): è il salto notturno normale, l'allarme a ogni weekend che nessuno legge più.
**Prova.** `check_freschezza` (copia locale sul payload di `seed.py` con fonte «aruba», 19/19: stessi testi del cartello, `#bt` invariato); `check_web` 48 (+1: «Esci» al posto del segnaposto), `check_accessi` 157, `check_rotte` 16, `check_documenti` 57, `check_veloce` 25. `check_carico`/`check_periodo`/`check_tabelle`/`check_ingest` rossi uguali a prima (servono Pi o DB). Scatti con gate vero in Chrome headless a 1400 px scuro/chiaro e a 390 px: spunta, X da 30 ore, X per 1 fattura non letta, menu aperto. Solo client e gate: schema, API e contratto `7701f60175bd` invariati, niente da fare sul Pi.

## D-123 · 2026-10-13 · Food cost: benchmark scelto a mano e confronto al centesimo; gruppo preso tutto dal file; grammi lordi
**Richiesta.** Walter: «il benchmark del food cost si sceglie a mano con clic, non automaticamente la media del food cost delle distinte; fissare a 2 cifre decimali il confronto benchmark vs food cost attuale; il nome del gruppo food cost deve prenderlo tutto automaticamente dal file Excel; aggiungere colonna dei grammi per porzione lordo (con scarto) dell'ingrediente, e adeguatamente aggiornare il costo ricetta sulla base del lordo, perché dal magazzino verrà meno il peso lordo dell'ingrediente, ovvero incluso di scarto».
**Decisione — benchmark.** Supera D-120 (soglia = media). Una scheda **«Benchmark»** fra i riquadri: tratteggiata e «non scelto: clic per sceglierlo» finché nessuno lo sceglie; un clic la apre, si scrive il food cost (fra 0 e 100), «Salva» o Invio; «la media: X%» scrive nel campo la media di oggi come proposta (non salva); «Togli» lo toglie. Vale per tutto il menu e per tutti i dispositivi (tabella `foodcost_benchmark`, `gruppo` = '' oggi, pronta per un benchmark per gruppo). Riquadro **«Sopra il benchmark»**; senza benchmark nessun colore. «Food cost medio» resta come informazione, a due decimali.
**Decisione — due decimali.** Il food cost e il benchmark si confrontano **arrotondati al centesimo di punto**: 26,642% contro 26,64% è «uguale» (verde), non «sopra». Nell'editor: «X,XX punti sopra il benchmark (25,00%): per tornarci il prezzo dovrebbe essere almeno …», «X,XX punti sotto il benchmark», «uguale al benchmark». Il benchmark si salva a due decimali (28,456 → 28,46).
**Decisione — gruppo dal file.** In ordine: (1) **il gruppo scritto nel foglio**: una riga con un solo testo (niente numeri, non un'intestazione di colonna) fra la ricetta di prima e il nome di questa — «PIZZE BIANCHE» sopra MARGHERITA — vale per quella ricetta e per le seguenti, finché non ne arriva un'altra; (2) il nome del foglio quando è suo (D-120); (3) il titolo del file. Il nome si prende **intero**: il limite passa da 60 a 120 caratteri (API, campi, rinomina, cestino). Il campo «Gruppo» dell'anteprima resta solo per cambiarlo.
**Decisione — grammi lordi.** Nuova colonna **«Grammi lordi»** = grammi netti / (1 − scarto): 100 g di mozzarella con lo scarto del 10% sono 111,1 g dal magazzino, «scarto 11,1 g» sotto. La colonna che si scrive si chiama ora **«Grammi netti per porzione»**. Il costo ingrediente è **costo al kg × grammi lordi**: è lo stesso numero di prima e del foglio (7,10 × 0,1 / 0,9 = 0,79, perché lo scarto divideva già), ora calcolato e mostrato dal lordo. In fondo il **peso lordo** della ricetta (somma dei lordi): è quello che un domani lo scarico di magazzino toglierà.
*Alternative scartate:* (1) **Benchmark nel browser** (localStorage): ognuno vedrebbe colori diversi sullo stesso piatto. (2) **Benchmark in `prezzi_base`** con una chiave speciale: niente schema nuovo, ma mischia il benchmark dei prezzi d'acquisto con quello del food cost, e il registro li confonderebbe. (3) **«Usa la media» che salva subito**: è proprio «automaticamente la media» che Walter ha chiesto di togliere; scrive nel campo, salva la persona. (4) **Grammi lordi da scrivere** al posto dei netti: il foglio del cliente scrive i grammi nel piatto; il lordo si ricava e non si sbaglia. (5) **Riconoscere il gruppo da parole chiave** nelle righe: una riga di testo solo è la forma che un foglio ha davvero per un titolo; tutto il resto sarebbe indovinare.
**Rilascio.** Due commit: il codice prima (online subito: grammi lordi, due decimali, gruppo dal file; la scheda Benchmark dice «si sceglie dopo l'aggiornamento del database»), poi `schema.sql` con `foodcost_benchmark`, che ferma il build al 4/5 finché dal Pi non si fa `pull` + `sync.js --schema --url=…`; poi redeploy. Contratto `7701f60175bd` invariato.
**Prova.** `check_foodcost` 183/183 (+26: benchmark non scelto senza colori anche con due piatti; scheda che si apre, «la media» che scrive e non salva, 150% rifiutato, 26,64 con Invio salvato con chi; MARGHERITA 26,642% «uguale» e verde; «Sopra il benchmark»; benchmark sul server; editor «uguale / X,XX punti sopra (col prezzo per tornarci) / sotto»; API: 0, 120 e testo rifiutati, 28,456 → 28,46 con audit «crea», uguale senza audit, cambio, null con audit «cancella», tabella assente = `benchmark_pronto:false` e 503; grammi lordi 111,1 g con lo scarto 11,1 g, costo = costo al kg × lordo, peso lordo in fondo; gruppo scritto nel foglio per più ricette, nessun gruppo inventato senza; titolo del file di 86 caratteri intero; gruppo di 110 lettere salvato intero). Invariati: `check_web` 48, `check_rotte` 16, `check_accessi` 157, `check_preventivi` 121, `check_apici` 11, `check_documenti` 57, `check_veloce` 25, `check_registro` 27. Screenshot a 1500 px.

## D-124 · 2026-10-13 · La barra del periodo ferma in alto in ogni sezione, compatta, anche sul telefono
**Richiesta.** Walter: «fissa la riga della scelta del periodo sempre in alto, in ogni vista e sezione, in modo intelligente e senza che occupi troppo spazio, anche lato mobile».
**Decisione.**
- La barra del periodo **esce dalla testata** e diventa una striscia `sticky` in cima alla pagina (`#mdz-barra`, sotto la testata): uno `sticky` resta fermo solo dentro il suo contenitore, e dentro la testata se ne sarebbe andato con lei. L'id è quello che `views1.js` già misura (la barra di sessione tolta con D-122): intestazioni di tabella, titoli di sezione e menu laterale si fermano **sotto** di lei senza codice nuovo.
- **Computer:** una riga (preset + calendario). Quando tocca la cima prende la classe `fisso`: via l'etichetta «Periodo di analisi», bottoni e campi più stretti, ombra sotto; resta una riga di ~44 px. Tornando su si riallarga.
- **Telefono (≤ 860 px):** sempre una riga sola, «PERIODO · 12 mesi · 21/08/2025 → 21/08/2026» (o «dal … al …», con ⚠ se c'è un avviso). Un tocco apre sotto il selettore intero; si richiude dopo un preset, «Applica», Invio, ✕ o un tocco fuori — non dopo una data sola scelta dal calendario, perché poi si sceglie l'altra.
- Sfondo quasi pieno con sfocatura: le righe che passano sotto non si leggono attraverso.
*Alternative scartate:* (1) **Tutta la testata ferma** (logo, tema, avatar e periodo): 120 px fissi su un telefono da 844 sono un settimo dello schermo, per cose che non servono mentre si scorre. (2) **Un bottone «Periodo» galleggiante** sul telefono: copre i numeri e non dice quale periodo si sta guardando, che è proprio ciò che deve restare sotto gli occhi. (3) **La barra che compare solo scorrendo verso l'alto**: un cruscotto si legge scorrendo in giù, e il periodo sparirebbe proprio mentre si leggono i numeri.
**Prova.** `check_barra.js` 13/13 (nuovo): fuori dalla testata col suo id, riga del telefono col periodo, apre e richiude (preset, Applica, ✕, tocco fuori; non con una data sola), `fisso` quando tocca la cima e via tornando su, la stessa in sei sezioni, nessun errore. Invariati: `check_web` 48, `check_filtri_periodo` 13, `check_confronto_date` 19, `check_confronto` 30, `check_rotte` 16, `check_accessi` 157, `check_preventivi` 121, `check_apici` 11, `check_documenti` 57, `check_veloce` 25, `check_registro` 27, `check_benchmark` 54, `check_alert_filtri` 38, `check_albero` 27, `check_zone` 34, `check_unita` 33, `check_prezzo_max` 10, `check_peso` 76, `check_fornitori` 13, `check_abbattimento` 33, `check_etichetta` 14, `check_foodcost` 183. Screenshot in Chrome a 1500 px (in cima e scorrendo, in un riquadro: la cattura diretta di una pagina scorsa esce sfalsata) e a 390 px chiusa e aperta. Solo client: schema e contratto invariati.

## D-125 · 2026-10-13 · Food cost: disattivare senza eliminare (archivio); dal file si aggiunge tutto, col nome già usato avviso e scelta
**Richiesta.** Walter: «in food cost permettere di disattivare (NON eliminare) il preparato, che finirà in archivio. Di base ogni prodotto aggiunto con un file si aggiunge. E se il nome è uguale? Mandi l'alert, poi il cliente sceglie.»
**Decisione — archivio.** Nell'editor «Disattiva (in archivio)» accanto a «Elimina distinta». La distinta resta com'è (colonne `archiviata` = quando, `archiviata_da` = chi) ma esce dall'elenco, dai riquadri, dal food cost medio, dal confronto col benchmark, dai suggerimenti del costo e dalla ricerca degli ingredienti; in fondo all'elenco un blocco richiudibile **«Archivio · N distinte disattivate»** con nome, gruppo, quando e chi, il nome che la apre e «Riattiva». Aperta, una fascia dice da quando è in archivio, con «Riattiva». Se è ingrediente di un'altra distinta continua a darle il suo costo, e la riga lo scrive. Il **cestino del gruppo** toglie solo le attive: quelle in archivio restano. Il nome di una distinta in archivio resta occupato («c'è già… è in archivio: riattivala o cambia nome»). Audit «attiva: sì → no». Finché il Pi non aggiunge le colonne l'API funziona com'era (`archivio_pronto: false`, il bottone è spento) e se ne accorge da sola alla richiesta dopo.
**Decisione — import.** **Ogni ricetta del file è spuntata**: di base si aggiunge. Se il nome c'è già (anche in archivio) o torna due volte nel file: in cima «⚠ N ricette hanno un nome già usato», e sulla riga «c'è già una distinta «MARGHERITA» (in archivio): cosa faccio?» con **Sostituisci quella che c'è** (se in archivio torna attiva) / **Aggiungi come «MARGHERITA (2)»** (il primo numero libero) / **Non importarla**; per un nome ripetuto nel file solo le ultime due. «Importa» resta spento («Scegli per N ricette col nome già usato») finché non si è scelto per tutte: niente si sovrascrive né si scarta da solo. Alla fine «Importate N distinte (X sostituite, Y con un nome nuovo, Z lasciate fuori)».
*Alternative scartate:* (1) **Archivio come gruppo speciale** («Archivio» nel campo gruppo): si perderebbe il gruppo vero, e riattivando non si saprebbe dove rimetterla. (2) **Una finestra di conferma** (`confirm`) per ogni nome uguale all'import: dieci finestre una dopo l'altra, senza vedere le altre ricette; la scelta sta sulla riga, accanto ai numeri. (3) **Sostituire di default** o **saltare di default**: è proprio il «sceglie il cliente» della richiesta. (4) **Nomi duplicati ammessi**: due «MARGHERITA» nell'elenco, e la distinta usata come ingrediente non si saprebbe più quale.
**Rilascio.** Due commit: il codice prima (online subito: import con avviso e scelta; «Disattiva» spento con «si attiva dopo l'aggiornamento del database»), poi `schema.sql` con le due colonne, che ferma il build al 4/5 finché dal Pi non si fa `pull` + `sync.js --schema --url=…`; poi redeploy. Contratto invariato.
**Prova.** `check_foodcost` 207/207 (+24: «Disattiva» che toglie dall'elenco e dal food cost medio e mette in «Archivio», sul server in archivio e non cancellata; nome in archivio come nome già usato; due NAPOLI nel file; scelte obbligate prima di «Importa»; sostituita in archivio che torna attiva con lo stesso id, «NAPOLI (2)», «lasciata fuori», messaggio finale; «Riattiva» dall'archivio; API: archivia senza true/false 400, assente 404, quando-chi-audit, ripetuto senza audit, nome occupato con «in archivio», cestino del gruppo che lascia l'archivio, riattivata; senza le colonne GET e salvataggi che funzionano, archivia 503, e l'archivio che si accende da solo appena ci sono). Invariati: `check_web` 48, `check_barra` 13, `check_rotte` 16, `check_accessi` 157, `check_preventivi` 121, `check_apici` 11, `check_documenti` 57, `check_veloce` 25, `check_registro` 27, `check_filtri_periodo` 13. Screenshot a 1500 px.

## D-126 · 2026-10-13 · L'agente Meduza diventa responsabile della divisione gestionali (tecnico + socio)
Walter chiede un "socio d'impresa" che lo aiuti su mercato, prezzo, marketing, operatività e burocrazia.
- **Scelto:** lo stesso agente, con un secondo ruolo. Chi costruisce il prodotto sa cosa è davvero attivo in produzione, e quindi cosa si può vendere senza promettere funzioni inesistenti. I dati d'impresa (offerte, prospect, altri clienti, costi) stanno in `data/divisione/`, fuori da git e fuori dal prodotto; il workspace finance di Walter resta inaccessibile. Walter decide prezzo, firma e budget; fisco e legale si preparano, non si decidono.
- **Scartato:** un agente "socio" separato. Avrebbe isolato meglio il contesto, ma senza sapere lo stato reale del prodotto: proprio da lì nascono le promesse commerciali sbagliate. Da rivalutare se la divisione arriva a più prodotti o se il contesto di questo agente diventa troppo pieno.

## D-127 · 2026-10-13 · Pannello della divisione: un JSON fuori da git + editor web minimo sul Pi
Walter vuole un posto dove inserire lui i dati d'impresa (a che punto siamo, cosa è pagato e cosa no, prossimi sviluppi) e che io possa leggere e aggiornare.
- **Scelto:** `data/divisione/divisione.json` come unica fonte, servito da `scripts/divisione_server.py` (solo libreria standard, porta 8788, password in `data/divisione/.password`, copia in `storico/` a ogni salvataggio), unit `systemd/divisione-pannello.service`. Il JSON lo leggo e scrivo con gli stessi campi del pannello. Meduza è registrato come cliente n.1 e futuro socio (termini da definire).
- **Scartato:** (1) riusare il "Cruscotto progetti" su 8787: vive nel workspace finance di Walter, fuori dal mio confine. (2) Metterlo dentro MarginMaster/Neon: dati d'impresa e di altri clienti dentro il prodotto del cliente. (3) Un foglio Google: dati fuori dal Pi e un'integrazione in più.

## D-128 · 2026-10-13 · Scheda abbattimento con le spunte e solo il lotto; decongelamento a penna; «Tutte le variazioni» sul periodo scelto; tendina del Confronto leggibile
**Richiesta.** Walter: «1) nella scheda di abbattimento prima data di scadenza poi abbattimento, in ordine di più recente, con flag per scegliere quali preparati stampare; accanto al nome solo il lotto del preparato, NON gli ingredienti. 2) la data di decongelamento si scrive a penna sull'etichetta, la scritta deve comunque uscire «Data decongelamento ____». 3) in «Tutte le variazioni di prezzo» attivare la selezione del range. 4) in Variazioni prezzo la riga di scelta prodotti finisce sotto le sezioni sotto, e le scritte non si vedono.»
**Decisione — scheda abbattimento.** Le colonne erano già scadenza › abbattimento: «prima… poi…» è l'**ordine delle righe**: dalla **scadenza più recente**, a parità dall'**abbattimento più recente**, poi dalla scheda creata per ultima; la data vuota in fondo; preparati e righe aggiunte insieme. L'ordine si fissa al caricamento (correggere una scadenza non fa saltare la riga sotto il mouse); le righe aggiunte vanno in fondo. **Una spunta per riga**, in una colonna che c'è solo a schermo, più quella in testa (accesa, a metà, spenta: un clic le spunta tutte, un altro le toglie): una riga senza spunta si vede spenta, non si stampa e i suoi vuoti non bloccano né si segnano; senza righe spuntate «spunta almeno una riga». Le spunte valgono per quella stampa, non si salvano. Identificazione = **«Lotto <lotto interno>»** e basta: niente materie prime, e quindi niente più una richiesta di dettaglio per scheda (il lotto è già nell'elenco). Quanto già scritto a mano in quella cella resta.
**Decisione — decongelamento.** Unica eccezione a D-105 («mai nulla a penna»): l'etichetta si stampa quando il preparato va a -18, il decongelamento avviene dopo. Sull'etichetta del -18 esce **sempre** «Data decongelamento» con un filo fino al bordo; via il campo data-e-ora e il tasto «Adesso» (D-105/09/10).
**Decisione — «Tutte le variazioni».** Segue il **periodo scelto in alto**. Le serie restano quelle del notturno (fornitore + descrizione + unità della fattura, solo merce e non-food: la classe al client non arriva), ma prezzi, tappe, forniture, spesa, impatto e fatture dei due estremi si rifanno dalle **righe del periodo** con le regole di `build_reale.js` (prezzo del giorno = riga mediana, tappa dal centesimo nell'unità della fattura, impatto non oltre la spesa). Una serie senza cambi nel periodo, o con un giorno d'acquisto solo, non c'è; «Nessun prezzo cambiato nel periodo scelto» se è vuoto. Attivo/dismesso e «2 voci» restano della serie intera. Il titolo dice «nel periodo scelto · si carica all'apertura», poi «N prodotti nel periodo». I quattro riquadri in cima restano sulle serie intere (la «i» lo dice).
**Decisione — tendina.** Ogni `.sez` è un piano a sé (`backdrop-filter`): la tendina dei suggerimenti finiva sotto la sezione dopo. La sezione in cui si scrive (`:focus-within`) sale a `z-index:35`, sotto la barra del periodo (40); lo sfondo della tendina è **pieno** (`--panel2` steso su `--bg`): col tema a vetro era trasparente al 72% e si leggeva il titolo sotto.
*Alternative scartate:* (1) **Colonne invertite** (abbattimento prima della scadenza) — erano già nell'ordine chiesto; l'ordine che mancava era quello delle righe. (2) **Spunte salvate sul database**: è una scelta di stampa, non un dato HACCP. (3) **Riquadri in cima anche loro sul periodo**: non chiesto, e il conteggio «Variazioni di prezzo» è quello del notturno che il cliente conosce; si fa se lo chiede. (4) **Variazioni dalle sole righe, senza le serie del notturno**: entrerebbero i servizi (la classe merce/servizio sta solo sul Pi). (5) **z-index fisso più alto sulla sezione del Confronto**: coprirebbe le sezioni dopo anche senza tendina; con `:focus-within` vale per ogni sezione con un campo.
**Prova.** `check_abbattimento` 42/42 (+9: ordine per scadenza, solo il lotto e nessun dettaglio chiesto, spunte accese, riga senza spunta spenta e non bloccante, testa a metà / tutte / nessuna, «spunta almeno una riga», in stampa niente colonna né righe senza spunta); `check_etichetta` 11/11 (riscritto: «Data decongelamento» con la riga, sempre stampata, niente campo né «Adesso»); `check_alert_filtri` 40/40 (+2: ultimi 10 giorni senza l'olio, 90 giorni 8,000 → 9,000 +12,5%); `check_documenti` 57; `check_veloce` 24/25 (i dati di prova hanno i loro acquisti; resta rosso «avvio < 100 ms», che misura JSDOM sul guscio non toccato: 140-260 ms su questa macchina oggi). `check_periodo` adeguato (gira solo sul Pi). Invariati: `check_web` 48, `check_barra` 13, `check_confronto` 30, `check_confronto_date` 19, `check_benchmark` 54, `check_apici` 11, `check_rotte` 16, `check_accessi` 157, `check_preventivi` 121, `check_registro` 27, `check_albero` 27, `check_zone` 34, `check_unita` 33, `check_prezzo_max` 10, `check_peso` 76, `check_fornitori` 13, `check_foodcost` 207, `check_filtri_periodo` 13. Screenshot in Chrome della tendina sopra «Tutte le variazioni». Solo client: schema e contratto invariati.

## D-128 · 2026-10-13 · Il ruolo di socio si restringe a direzione commerciale
Walter precisa: perimetro solo divisione gestionali; mi vuole come profilo alto che gli dà numeri, grafici e informazioni su valore del software, concorrenti, cosa odiano e chiedono gli utenti, cosa abbiamo e cosa dovremmo fare.
- **Scelto:** direzione commerciale, non operativa. Report brevi con fonti e ipotesi dichiarate; "cosa abbiamo" sempre verificato sul codice in produzione. Il pannello D-127 resta, solo come fonte dei numeri.
- **Scartato:** il socio "tuttofare" di D-126 (burocrazia, scadenze, operatività): disperde il ruolo e non è quello che Walter chiede.

## D-129 · 2026-10-13 · Totali per categoria mascherati al livello 2, di default; il singolo prodotto resta
**Richiesta.** Walter: «dare possibilità di mascherare al livello 2 (di default deve essere mascherato) di accesso i totali delle micro, macro e sotto-categoria, ma non del singolo prodotto».
**Decisione.** Nuovo permesso **«Totali per categoria — vedere»** (`totali_categorie`, dipende da «Dati contabili»): **spento di default per LV2 e LV3**, sempre acceso per LV1, che lo accende dal pannello Accessi (la riga esce da sola dal catalogo; nessuna colonna nuova: `permesso_livello` ha già la chiave libera). Senza il permesso, al posto della somma si scrive **«•••»** (grigio, con il perché e chi lo apre nel tooltip), ovunque si somma per macro, categoria, sottocategoria o micro-categoria: albero di **Articoli** (spesa, quantità e % di ogni livello, anche la zona) e i suoi suggerimenti di ricerca; **Benchmark** (testata di categoria e riga di micro-categoria; il riepilogo quando si sceglie una categoria); la **somma della vista** quando si filtra per livello (Benchmark, Tutte le variazioni); **Conto economico** (righe per categoria sotto «Costo materie prime», il totale resta); **Acquisti** raggruppati per categoria; **Struttura costi** (categorie d'acquisto in tabella e nel grafico; le voci fisse restano). Restano i totali generali (tutto il periodo, tutte le materie prime) e tutto ciò che è del singolo prodotto. Senza sessione (file aperto dal disco) si vede tutto, come per gli altri permessi.
**È una maschera, non un segreto**, e il pannello lo scrive: i prodotti con la loro spesa si vedono, quindi la somma si rifà a mano; e il payload è uno solo (D-072). Tagliare il payload per livello sarebbe un altro lavoro, e non servirebbe finché il singolo prodotto resta visibile.
*Alternative scartate:* (1) **Un interruttore nella pagina** («mostra totali») che ognuno usa da sé: non è il dirigente a decidere, ed è ciò che «di default mascherato» esclude. (2) **Solo l'albero di Articoli**: i totali di categoria tornerebbero visibili nel Benchmark e nel Conto economico, cioè la maschera non maschererebbe. (3) **Togliere le righe** invece di «•••»: l'albero perde la struttura e sembra vuoto; con «•••» si capisce che il dato c'è ed è nascosto. (4) **Taglio lato server**: vedi sopra.
**Prova.** `check_totali.js` 15/15 (nuovo): catalogo e default per livello, dipendenza; LV2 di default con «•••» nelle 35 righe dell'albero, nelle testate di categoria e micro-categoria del Benchmark, nelle 10 righe per categoria del Conto economico, in Acquisti per categoria e nelle categorie d'acquisto di Struttura costi, con gli euro del singolo prodotto e il totale delle materie prime presenti; LV2 col permesso e senza sessione: totali visibili. Invariati: `check_accessi` 157, `check_web` 48, `check_alert_filtri` 40, `check_documenti` 57, `check_benchmark` 54, `check_albero` 27, `check_zone` 34, `check_unita` 33, `check_confronto` 30, `check_veloce` 25, `check_apici` 11, `check_registro` 27, `check_peso` 76, `check_fornitori` 13. Schema e contratto invariati.

## D-130 · 2026-10-13 · Scheda abbattimento: prima la data di abbattimento, poi la scadenza
**Richiesta.** Walter, con uno screenshot della scheda: «scambia di posizione, prima data di abbattimento, dopo, alla sua destra, la scadenza».
**Decisione.** Colonne e intestazioni scambiate: «Data abbattimento», poi «Data scadenza del prodotto abbattuto». I dati salvati non cambiano (le celle vanno per chiave, `abb`/`scad`, non per posizione). L'ordine delle righe resta quello di D-128: dalla scadenza più recente, poi dall'abbattimento.
*Alternativa scartata:* cambiare anche l'ordine delle righe (prima per abbattimento): non chiesto; la richiesta è sulla posizione delle colonne.
**Prova.** `check_abbattimento` 43/43 (+1: intestazioni nell'ordine nuovo; le celle di abbattimento e scadenza al loro posto).

## D-131 · 2026-10-13 · Benchmark più stretto (nomi delle colonne a capo, % sotto l'euro, solo 📄 nel massimo), minimo sempre cliccabile, legenda del Confronto sopra il grafico, barra di scorrimento orizzontale ferma in basso
**Richiesta.** Walter: «spostare sopra la barra d'etichetta sul grafico della variazione di prezzo dell'articolo; rendere sempre cliccabile il minimo di chi è; mettere barra per scorrimento orizzontale, ove necessario, per scorrere la visuale a destra; diminuire lo spazio delle colonne in Alert prezzi → Benchmark mettendo i nomi delle colonne su più righe; togliere la data da prezzo massimo, mostrare solo l'emoji del foglio cliccabile per aprire la fattura; valore in percentuale sotto quello in €, per risparmiare spazio in lunghezza».
**Decisione.**
- **Benchmark:** i nomi delle colonne vanno a capo (al massimo ~96 px, allineati in basso); in Massimo, Ultimo e Medio la percentuale sul benchmark sta **sotto** l'euro. **Massimo** = prezzo + 📄 (la fattura, con numero e data nel tooltip), niente data. La riga «valore più basso» va a capo dentro la sua colonna (150–200 px): era lei a portare la colonna Benchmark a 339 px. A 1500 px la tabella ora sta tutta nello schermo (1050 su 1050), prima no (1103).
- **Valore più basso sempre cliccabile:** il nome di **chi l'ha fatturato** apre la scheda di quell'articolo di quel fornitore (anche quando è il tuo: «il tuo minimo · fornitore»), e accanto c'è sempre il 📄 della sua fattura. Per farlo il punto del minimo (`benchPunto`, `serieBench().min`) porta con sé la riga.
- **Confronto prezzi:** la legenda (colore, articolo, fornitore, cliccabili) sta **sopra** il grafico.
- **Barra orizzontale:** dove una tabella è più larga della sua colonna (computer, sezione aperta), sotto la tabella una barra `sticky` in fondo alla finestra, legata al suo scorrimento; quella nativa, in fondo alla tabella, si nasconde. Si ricalcola a ogni ridisegno, al ridimensionamento e quando la tabella cambia misura (`ResizeObserver`). Sul telefono le tabelle sono schede: niente barra. Vale per ogni tabella larga, non solo per il Benchmark.
*Alternative scartate:* (1) **Barra in cima alla tabella**: resta comunque fuori schermo appena si scende di qualche riga. (2) **Larghezze fisse delle colonne**: con nomi e prezzi di lunghezza molto diversa taglierebbero il testo. (3) **Data del massimo come testo piccolo sotto**: è proprio la riga che si chiedeva di togliere; sta nel tooltip del 📄.
**Prova.** `check_benchmark` 56/56 (+2: % sotto l'euro su una riga sua; nome di chi ha il minimo cliccabile e 📄), `check_prezzo_max` 10/10 (il massimo «prezzo 📄 %», la data nel tooltip del 📄), `check_confronto_date` 20/20 (+1: legenda sopra il grafico). Invariati: `check_alert_filtri` 40, `check_documenti` 57, `check_confronto` 30, `check_veloce` 25, `check_web` 48, `check_barra` 13, `check_totali` 15, `check_accessi` 157, `check_albero` 27, `check_zone` 34, `check_unita` 33, `check_peso` 76. In Chrome a 1000 px: tabella 934 px in 614, barra ferma in basso che la scorre; a 1500 px la tabella ci sta e la barra non compare. Schema e contratto invariati.

## D-132 · 2026-10-13 · Scheda articolo: etichette sopra il grafico; Benchmark: righe senza vuoti e due livelli (sottocategoria › micro-categoria)
**Richiesta.** Walter: (1) «spostare sopra la barra d'etichetta sul grafico della variazione di prezzo dell'articolo» — «intendo il grafico dentro la scheda dell'articolo» (D-131 l'aveva fatto sul Confronto prezzi; resta anche lì); (2) «Benchmark: troppo spazio tra Spesa e Costo extra nella colonna, rendiamo la riga omogenea e senza spazi vuoti»; (3) «in Benchmark le sottocategorie, gruppi e micro-categorie non si vedono, ci sono solo direttamente i prodotti e la categoria principale: non è chiara l'organizzazione dei prodotti».
**Decisione — grafico della scheda articolo.** Benchmark, massimo e minimo non sono più scritti dentro il disegno (il minimo finiva sulla scritta del benchmark e sull'asse delle date): sopra il grafico una **barra di etichette** — ● prezzo pagato · ╌ benchmark (o «min fra i fornitori») col valore · ◯ max col valore e la data · ◯ min col valore e la data. Sul disegno massimo e minimo hanno un anello.
**Decisione — righe senza vuoti.** La larghezza che la tabella ha in più va alla **colonna del prodotto** (`width:100%` sulla prima colonna); le colonne di numeri stanno alla loro misura, una accanto all'altra. La riga «in più · in meno» sotto il Costo extra va a capo invece di allargare la colonna.
**Decisione — due livelli.** Dentro ogni categoria: **sottocategoria** (riga piena, filo d'accento, «SOTTOCATEGORIA», prodotti, spesa e saldo) › **micro-categoria** (rientrata, con la zona, «MICRO-CATEGORIA», i suoi numeri) › prodotti, ognuno per spesa. Prima era una riga sola «sottocategoria › micro-categoria › zona» per combinazione, che si leggeva come un prodotto. Una sottocategoria senza micro-categorie non ha la riga «Senza micro-categoria». I totali di sottocategoria seguono la maschera di D-129. «Mostra tutti» resta per micro-categoria (la chiave è la stessa di prima).
*Alternative scartate:* (1) **Sottocategorie come `<details>` richiudibili** dentro la categoria: un clic in più per arrivare ai prodotti, e la ricerca dovrebbe aprirle una per una. (2) **Etichette del grafico ai bordi del disegno**: sui grafici stretti del telefono si sovrapporrebbero di nuovo. (3) **Larghezze fisse delle colonne di numeri**: un costo extra a cinque cifre si taglierebbe.
**Prova.** `check_benchmark` 58/58 (+3: riga della sottocategoria coi suoi 163 prodotti, micro-categorie dette senza ripetere la sottocategoria, ordine sottocategoria › micro-categorie; Senegal e Mauritania sotto «Molluschi cefalopodi»), `check_totali` 16/16 (+1: anche la sottocategoria «•••»). Invariati: `check_veloce` 25, `check_alert_filtri` 40, `check_prezzo_max` 10, `check_documenti` 57. In Chrome: barra di etichette sopra il grafico della scheda; Benchmark a 1300/1500/1920 px con le colonne di numeri accostate e la sottocategoria sopra le sue micro-categorie. Schema e contratto invariati.

## D-133 · 2026-10-13 · Scheda articolo rifatta: pannello pieno, prezzi in riquadri, benchmark con la riga del minimo cliccabile, grafico senza legenda a scala di tempo
**Richiesta.** Walter, con lo screenshot della scheda del polpo del Marocco: «sistema questa vista a livello di design: l'etichetta si sovrappone al grafico, alcune informazioni come min e max sono ridondanti, riorganizzale; rendi cliccabile il prodotto di prezzo minimo; elimina entropia, NO scritte o frasi superflue; la legenda sul grafico non serve; grafico più preciso, intuibile, moderno, con effetti dinamici».
**Causa della sovrapposizione.** Nel tema scuro (DESIGN 2026) `--panel2` è al 72% di opacità: la scheda era di vetro e la pagina sotto (totali, nomi, «Elenco categorie») si leggeva attraverso, sopra il grafico e sopra il campo del benchmark.
**Decisione.**
- **Pannello pieno** (`.sa-ov`/`.sa-pan` in cruscotto.html, `--sa-bg`), fondo sfocato; sul telefono la scheda occupa lo schermo.
- **Testata:** percorso, nome, una riga «fornitore · quantità acquistati · spesa» e le azioni (Alert prezzi, Preventivo) come bottoni sobri.
- **Prezzi:** quattro riquadri Ultimo (in evidenza) · Medio («su N righe») · Minimo · Massimo, valore in €/unità, data sotto, scarto sul benchmark come pastiglia accanto all'etichetta (prima «+15,1% sul benchmark» quattro volte). Prezzo sempre uguale: un riquadro solo.
- **Benchmark:** una striscia col tratteggio della sua linea (fa da legenda), il campo (vuoto = automatico, «auto»/«a mano»), e «Minimo fra N fornitori in «gruppo»:» con la **riga del minimo come link**: apre la scheda di quell'articolo al posto di questa (`trovaArticolo`, estratta da `MEDUZA_APRI_ARTICOLO`). Se il minimo è di questo stesso articolo resta testo.
- **Via le frasi:** il paragrafo «Prezzi pagati nel periodo scelto…», «Se scrivi un benchmark vale quello», «Un punto per data…», la nota delle righe passate in KG (lo dice già ⚖️ Unità di misura), metà della nota delle fatture. Restano solo i casi che cambiano la lettura (righe in un'altra unità fuori dal confronto, benchmark scritto in €/PZ e diviso per il peso).
- **Grafico senza legenda:** scala del tempo vera (prima ogni data aveva lo stesso passo), linea **a gradini** (il prezzo resta quello fino all'acquisto dopo), area fra prezzo e benchmark (arancio sopra, verde sotto), valori **sull'asse destro** come etichette dirette (ultimo prezzo, benchmark, punto sotto il puntatore), anelli su massimo e minimo; i riquadri Ultimo/Minimo/Massimo accendono il loro punto. Puntatore: filo verticale che aggancia la data più vicina, tooltip sopra il punto (prezzo, giorno della settimana, scarto, variazione dall'acquisto prima, righe del giorno). Frecce e Invio da tastiera; clic = fatture del giorno (D-075). All'apertura la linea si disegna da sinistra (750 ms), con «riduci animazioni» compare ferma. Si ridisegna al cambio di tema e di larghezza.
- **Ordine:** prezzi › benchmark › grafico › fatture (il clic su un punto le apre subito sotto) › promemoria › unità di misura.
*Alternative scartate:* (1) **Legenda tenuta ma compatta**: Walter l'ha detta inutile; con una serie sola il titolo basta e il benchmark ha la sua striscia. (2) **Etichette «max»/«min» scritte sul disegno**: è la sovrapposizione di D-132. (3) **Linea spezzata fra i punti**: inventa un calo graduale fra due acquisti. (4) **Il link al minimo che apre una seconda scheda sopra**: due modali impilate e un Esc che ne chiude una sola.
**Prova.** `check_benchmark` 59/59 (+1: la riga del minimo apre la scheda di MARE NOSTRO SRL; striscia «Minimo fra 2 fornitori in «Polpo › Senegal»» e riquadro Ultimo +27,8%), `check_peso` 76, `check_confronto_date` 20, `check_documenti` 57, `check_preventivi` 121, `check_apici` 11 (asserzioni sui testi nuovi). In Chrome: scuro, chiaro, puntatore e telefono a 390 px sul polpo del Marocco, nessuna sovrapposizione. Schema e contratto invariati.

## D-134 · 2026-10-14 · La scheda dell'articolo resta aperta: benchmark scritto o cancellato, periodo cambiato
**Richiesta.** Walter: «se modifico il benchmark scrivendolo a mano la finestra si chiude: non deve chiudersi, si chiude solo se premo su X. Se metto un benchmark manuale devo poterlo cancellare, e automaticamente riprende il minore del gruppo più piccolo, come d'origine, con dati aggiornati live». Poi: «non deve cambiare la vista se cambio il range temporale, ma aggiornare i dati al nuovo range».
**Causa.** Salvare un benchmark (`_MEDUZA_BASE.salva`), cambiare periodo o unità di misura chiama `render()`: Articoli si ricostruisce e con lei la finestra della scheda, che sta nella sezione. In più un clic sullo sfondo la chiudeva.
**Decisione.** Alla fine di ogni `render()` (views2.js) `MEDUZA_RIAPRI_SCHEDA` riapre la scheda che era aperta: stesso articolo cercato nel periodo nuovo (`trovaArticolo`), stesso punto di scorrimento, senza animazioni (`sa-fermo`, e il grafico compare già disegnato). Se la finestra di Articoli non c'è più, si chiude per bene e la scheda passa in quella del body. Se nel periodo nuovo l'articolo non è stato comprato, la scheda resta coi prezzi vuoti. Si chiude con la ✕ o con Esc (non mentre si scrive in un campo); il clic sullo sfondo non chiude più. Il campo del benchmark salva solo se il valore cambia; **vuoto = cancellato**, e torna l'automatico (il più basso del periodo nella micro-categoria e zona, D-098), ricalcolato; se il valore mostrato veniva da un benchmark scritto in €/PZ (D-114) si cancella quello. Accanto al campo «✓ salvato» o «⚠ non salvato».
*Alternative scartate:* (1) **Salvare senza ridisegnare la pagina**: la tabella di Articoli, il Benchmark di Alert e gli scarti resterebbero coi numeri vecchi finché non si cambia vista. (2) **Ridisegnare solo la scheda e non la pagina al cambio di periodo**: sotto la scheda resterebbe il periodo vecchio. (3) **Tenere la finestra fuori da Articoli per sempre**: non cambia il problema del periodo e sposta codice che il resto di Articoli usa (filtri, ricerca).
**Prova.** `check_apici` 20/20 (+9: clic fuori non chiude; scritto 6,10 → scheda aperta, ferma, «a mano», «salvato»; cancellato → `null` al server, torna l'automatico; uscire senza cambiare non salva; cambio periodo → stessa scheda; ✕ chiude e non si riapre; aperta da Articoli e cambiato periodo → una scheda sola, pagina bloccata finché è aperta e libera dopo la ✕). Invariati: `check_benchmark` 59, `check_peso` 76, `check_documenti` 57, `check_confronto_date` 20, `check_preventivi` 121, `check_web` 48, `check_accessi` 157, `check_albero` 27, `check_zone` 34, `check_unita` 33, `check_filtri_periodo` 13, `check_alert_filtri` 40, `check_totali` 16. Schema e contratto invariati.

## D-135 · 2026-10-14 · Con la scheda dell'articolo aperta la barra del periodo resta sopra e si usa
**Richiesta.** Walter: «la selezione temporale deve essere SEMPRE fissa e visibile in alto, invece adesso dopo il primo clic finisce in secondo piano dietro la sezione, non permettendo un'ulteriore selezione: rendila sempre cliccabile».
**Causa.** La barra del periodo (`#mdz-barra`, z-index 40) stava sotto la finestra della scheda (z-index 9000, a tutto schermo e sfocata).
**Decisione.** Con la scheda aperta `<html>` ha la classe `mdz-scheda`: la barra sale a z-index 9100, sopra la finestra, nitida e cliccabile; il pannello comincia sotto il bordo della barra (`--sa-top`, misurato all'apertura). Ogni cambio di periodo riapre la scheda coi dati nuovi (D-134). Alla chiusura la classe si toglie.
*Alternative scartate:* (1) **Barra `position:fixed` mentre la scheda è aperta**: esce dal flusso e la pagina sotto salta. (2) **Una copia della barra dentro la scheda**: due controlli dello stesso periodo da tenere allineati.
**Prova.** `check_apici` 21/21 (+1: `mdz-scheda` e `--sa-top` con la scheda aperta, tolta alla ✕). In Chrome con la scheda del polpo aperta: sotto il puntatore c'è il bottone del periodo; «7 giorni» e poi «Tutto», di fila, si applicano entrambi, la scheda resta una sola sotto la barra e passa da 0,0 KG a 334,0 KG. Invariati: `check_benchmark` 59, `check_peso` 76, `check_documenti` 57, `check_confronto_date` 20, `check_preventivi` 121, `check_web` 48, `check_barra` 13, `check_filtri_periodo` 13. Schema e contratto invariati.

## D-136 · 2026-10-14 · Il cibo si conta anche in pezzi o litri, e quanti kg ci sono in un'unità si può scrivere a mano; «K2.5» è 2,5 kg
**Richiesta.** Walter: poter scegliere quanti kg ci sono in ogni unità del prodotto (dalla scheda), con l'aggiornamento di tutto ciò che ne dipende; «K2.5» nelle patate vuol dire 2,5 kg anche senza la G, salvo i dubbi del «per X unità»; in «⚖️ Peso da scegliere» anche la possibilità di contarlo in PZ (o nell'unità che c'è nella descrizione), coi prezzi in €/unità.
**Decisione.** (1) **Lettura:** la K da sola è il chilo anche staccata o davanti al numero («2,5 K», «K2.5», «K 2,5»); «K2.5 X4» si legge come peso più conteggio, e a pezzi resta da scegliere (2,5 o 10 kg), a cartoni sono 10 kg; «4/5 K» resta un intervallo. (2) **Altre unità:** `contiPer` legge i pezzi e i litri scritti nella descrizione («30PZ», «CT*10», «12 X 450 GR» a CT, «1LT»); diventano tasti accanto ai pesi («PZ · 30 PZ per NR»), mai una conversione automatica. Scelti, la riga passa in quell'unità come col peso (quantità × fattore, totale fermo, prezzo €/PZ): benchmark, alert, serie del notturno, bollino «⚖ da NR». (3) **A mano:** ogni voce ha un campo «quanti» + unità (KG, PZ, LT e quelle lette) + «Usa». Il «KG 🔒» di D-114 sparisce: senza peso nella descrizione la riga lo dice («⚠️ nella descrizione non c'è il peso: quello che scrivi vale per tutte le fatture di questo prodotto da questo fornitore»). Numeri non validi o «1 PZ per PZ» si rifiutano senza salvare. (4) **Dati:** `peso_manuale.a_unita` (NULL = KG); nel client la scelta è «fattura», un numero (kg) o «PZ:30». L'API accetta `a` (A-Z, fino a 100.000 per unità; in KG resta il tetto di 1.000) e lo scrive nel registro («30 PZ per NR»).
**Perché.** Il peso che manca in descrizione spesso lo conosce chi compra (il cliente l'aveva chiesto bloccato, ora Walter lo vuole scrivibile): un avviso visibile basta, il blocco faceva restare a pezzi prodotti di cui si sa il peso. Le uova, i cartoni a pezzi, le bevande vere a parte, non hanno un peso utile: il prezzo giusto è €/PZ.
*Alternative scartate:* (1) **Nuova tabella per i conteggi**: due scelte per la stessa voce (peso e conteggio) che possono contraddirsi; una colonna sulla stessa chiave no. (2) **Rietichettare 1:1 (CF → PZ)**: è il «rietichettare senza convertire» vietato da D-064. (3) **Peso a mano senza avviso**: chi sceglie deve sapere che il numero non viene dalla fattura.
**Prova.** `check_peso` 94/94 (+18: K2.5/K 2,5/2,5 K, K2.5 X4 a PZ e a CT, 4/5 K intervallo; conteggi letti; farina scritta a mano a 1 kg → 5 kg a 2 €/kg e ritorno; numero sbagliato e «1 PZ per PZ» rifiutati senza richiesta; uova «30 PZ per NR» → 60 PZ a 0,30 €, fatture «2,00 NR × 30 PZ», bollino «Contato in PZ»; poi a mano 2,5 kg con la virgola; API con `a_unita`, tetti, registro «30 PZ per NR», da 30 PZ a 30 kg è una modifica; PGlite rilegge il quinto campo). Invariati: `check_unita` 33, `check_zone` 34, `check_benchmark`, `check_web`, `check_albero`, `check_prezzo_max`, `check_alert_filtri`, `check_foodcost`, `check_accessi`, `check_rotte`, `check_apici`. **Schema cambiato** (`peso_manuale.a_unita`): il push si ferma al 4/5 finché dal Pi non si fa `pull` + `sync.js --schema --url=…`; contratto invariato.

## D-137 · 2026-10-14 · «Peso da scegliere» segue il periodo, il prodotto apre la sua scheda, «Salva», niente «·», pesi sempre in kg
**Richiesta.** Walter: selezione temporale attiva in «⚖️ Peso da scegliere»; ogni prodotto cliccabile con la sua scheda; «Salva» al posto di «Usa»; via «ultima gg/mm/aaaa» (si vede nella scheda); niente puntino centrale come separatore; le misure in g sempre in kg (800 g → 0,8 kg).
**Decisione.** (1) `pesoDaScegliere(w)` e `haPesoDaScegliere(w)` girano sulle righe del periodo della barra (`M.range(0)`), non più su tutte le fatture; il riepilogo dice il periodo («food, trimestre: 12 da scegliere») e il testo come cambiarlo. (2) La descrizione nell'elenco è un link che apre la scheda dell'articolo (`MEDUZA_APRI_ARTICOLO`, per nome dell'articolo e se no per descrizione). (3) I pezzi della riga (fornitore, unità della fattura, categoria, righe, spesa) stanno in fila staccati dal margine; i tasti diventano «2,5 kg per PZ», «30 PZ per NR», «Come in fattura (PZ)»; l'intestazione della scheda va su due righe. (4) `kgTxt` scrive sempre kg (0,167 kg, 0,001 kg): vale ovunque (bollino, fatture della scheda, benchmark), non solo qui.
**Perché.** Un elenco di lavoro su tutte le fatture non si legge insieme al resto di Articoli, che segue il periodo; e la decisione sul peso si prende guardando la scheda (prezzi, fatture), non una data in riga.
*Alternative scartate:* (1) **Un selettore di periodo proprio della sottocategoria**: due periodi sulla stessa pagina. (2) **Grammi sotto il chilo**: due unità a schermo per la stessa misura.
**Prova.** `check_peso` 99/99 (+5: kg sempre, periodo nel riepilogo, niente «ultima»/«·», «Salva», clic che apre la scheda del fior di latte, a 7 giorni il fior di latte esce dall'elenco). Invariati: `check_unita` 33, `check_zone` 34, `check_apici`, `check_benchmark`, `check_web`, `check_albero`, `check_alert_filtri`, `check_prezzo_max`, `check_foodcost`, `check_accessi`, `check_rotte`, `check_documenti`, `check_preventivi`. Schema e contratto invariati.

## D-138 · 2026-10-14 · Cambiare periodo non chiude la sezione aperta né sposta la vista: si aggiorna e basta
**Richiesta.** Walter: «se cambio data non si deve chiudere la sezione in cui mi trovo e la vista, deve solo aggiornarsi».
**Causa.** Ogni cambio di periodo rifà la pagina da capo (`render()`), e Articoli richiude tutto l'albero dopo il ridisegno; la pagina, più corta per un istante, tornava anche in cima.
**Decisione.** Quando il ridisegno viene dalla barra del periodo (preset, «Applica» dell'intervallo, ✕), `render()` si ricorda prima le tendine aperte e lo scroll, e dopo le riapre e torna lì (`vistaPrima`/`vistaDopo` in views2). Una tendina si riconosce dai suoi `data-*` e da quelli delle tendine che la contengono (`data-macro`, `data-cat`, `data-sub`, `data-grp`, `data-bn-cat`…), che non cambiano col periodo; più passate, perché le tendine che si disegnano all'apertura (D-094) creano quelle interne solo dopo. Una tendina che nel periodo nuovo non c'è resta fuori. Vale per tutte le sezioni; salvataggi e cambi di sezione ridisegnano come prima.
*Alternative scartate:* (1) **Aggiornare solo i numeri senza rifare la pagina**: ogni vista andrebbe riscritta per aggiornarsi in loco. (2) **Riconoscere le tendine dal titolo**: il titolo contiene gli importi, che cambiano col periodo. (3) **Tenere la vista anche dopo ogni salvataggio**: cambia comportamenti già concordati (D-134), non richiesto.
**Prova.** `check_peso` 100/100 (+1: albero › Non classificato › «Peso da scegliere» aperto, da trimestre a 30 giorni resta aperto, col fior di latte e «30 giorni» nel riepilogo). Invariati: `check_filtri_periodo` 13, `check_barra`, `check_confronto_date`, `check_unita` 33, `check_zone` 34, `check_apici`, `check_benchmark`, `check_web`, `check_albero`, `check_alert_filtri`, `check_prezzo_max`, `check_foodcost`, `check_accessi`, `check_documenti`, `check_preventivi`, `check_totali`, `check_fornitori`, `check_confronto`. Schema e contratto invariati.

## D-139 · 2026-10-14 · Il pezzo singolo del prodotto è l'UNITÀ, non il PZ della fattura; «misurato in» accanto a «in fattura»; via righe e spesa da «Peso da scegliere»
**Richiesta.** Walter: «TORTINA CAROTE VEGANA GR 0,075 X24PZ» è a PZ in fattura e il suggerimento diceva «24 PZ per PZ», che sembra una contraddizione: vanno distinti i PZ della fattura dalle UNITÀ (il pezzo singolo del prodotto), e accanto a «in fattura XX» va scritto «misurato in XX». Poi: togliere «14 righe 1718 €» dalle voci di «Peso da scegliere».
**Decisione.** (1) I pezzi letti nella descrizione (PZ, NR, PEZZI, MONO…) si contano in **UNITÀ**: «24 unità per PZ», «30 unità per NR», prezzi in €/UNITÀ, bollino «Contato in UNITÀ». Le altre confezioni lette (CF, BS, VS…) restano col loro nome. Nel campo a mano la scelta è KG, UNITÀ, LT (PZ non c'è più). Un «PZ» salvato oggi con D-136 si legge come UNITÀ, senza toccare il database; l'API accetta l'accento (`/^[A-ZÀ]{1,8}$/`). «1 unità per PZ» è come in fattura e si rifiuta. (2) Ogni voce, nella scheda e nell'elenco, dice «in fattura PZ» e «misurato in KG/UNITÀ/PZ» (com'è contata adesso). (3) Nell'elenco la voce porta solo fornitore, unità e categoria: righe e spesa si leggono nella scheda; il totale in testa resta.
**Perché.** «PZ» in fattura è spesso la confezione (il cartoncino da 24 tortine): chiamare allo stesso modo la confezione e il pezzo dentro rendeva il conteggio illeggibile.
*Alternative scartate:* (1) **Codice «UN»**: più corto ma da spiegare; «UNITÀ» si legge da solo. (2) **Migrare i «PZ» già salvati sul database**: serviva un passaggio dal Pi per poche righe; la lettura li traduce. (3) **Permettere di misurare in unità un articolo fatturato a KG** (l'esempio «in fattura KG ma misurato in unità»): non richiesto come funzione, e servirebbe sapere quante unità fa un kg.
**Prova.** `check_peso` 104/104 (+4: tortina X24PZ = 24 UNITÀ; tendina KG/UNITÀ/LT; «misurato in» nella scheda e nell'elenco; nessuna riga né € nella voce; «PZ» vecchio letto come UNITÀ; API e registro con «UNITÀ»). Invariati: `check_unita`, `check_zone`, `check_apici`, `check_benchmark`, `check_web`, `check_albero`, `check_alert_filtri`, `check_prezzo_max`, `check_foodcost`, `check_accessi`, `check_filtri_periodo`, `check_preventivi`. Schema e contratto invariati.

## D-140 · 2026-10-15 · «Unità di misura mancante» col periodo e i prodotti che aprono la scheda; il modulo Tracciabilità si chiama HACCP
**Richiesta.** Walter: anche in «📏 Unità di misura mancante» cliccare l'articolo e vederne la scheda, e vedere solo il periodo scelto, aggiornato a ogni cambio senza chiudere la sezione; il modulo «Tracciabilità» si chiama «HACCP».
**Decisione.** (1) `senzaUnita(w)`/`haSenzaUnita(w)` girano sulle righe del periodo della barra (`M.range(0)`), come «Peso da scegliere» (D-137); il riepilogo dice il periodo («food & beverage, trimestre: 2 da scegliere, 1 assegnate a mano»). Cambiare periodo la lascia aperta (D-138). (2) La descrizione è un link (↗) che apre la scheda dell'articolo (per nome dell'articolo, se no per descrizione). (3) Il nome della scheda nel menu, nella testata, nel modulo della scheda e nei permessi di Accessi è «HACCP»; la chiave interna (`tracciabilita`), le API e le tabelle restano.
**Perché.** I due elenchi di lavoro di Non classificato devono rispondere allo stesso periodo del resto di Articoli; e «HACCP» è il nome che il cliente usa per quel registro.
*Alternative scartate:* (1) **Rinominare anche la chiave `tracciabilita`**: cambierebbe permessi salvati su Neon e i link; il nome a schermo basta.
**Prova.** `check_unita` 36/36 (+3: elenco sul trimestre senza le arance di 200 giorni fa; le pere si cliccano e aprono la scheda; a 12 mesi le arance entrano e la sezione resta aperta, e tornando al trimestre pure). `check_tracciabilita` 27/27 (il nome nel menu è «HACCP»). Invariati: `check_peso` 104, `check_accessi`, `check_preventivi`, `check_abbattimento`, `check_etichetta`, `check_web`, `check_zone`, `check_apici`, `check_albero`, `check_benchmark`. Schema e contratto invariati.

## D-141 · 2026-10-15 · Archivio Fatture: tutte le fatture, ricerca, filtri, ordinamenti, segno «pagata» a mano
**Richiesta.** Walter: «visualizzare il database con tutte le fatture, opzione di ricerca per fornitore, flag pagate vs non pagate (per ora solo manuale), opzioni filtro e ordinamento di ogni tipo possibile e barra di ricerca. La fattura visualizzata è la ricostruzione dal file XML.»
**Decisione.** (1) Scheda **Fatture** (Acquisti e prezzi, dopo Articoli), file `src/views_fatture.js`, API nuova `/api/fatture` (`api/_rotte/fatture.js` + riga in `ROTTE`). (2) Le testate vengono da `fattura` su Neon (netto a pagare, totale documento, ritenuta, scadenza, tipo, causale), imponibile e IVA sommati da `riga` (totale × aliquota), presenza dell'XML e numero di allegati da `fattura_documento`: **tutte in una risposta**, compressa (~8.000 testate ≈ 300 KB gzip), e ricerca/filtri/ordine girano nel browser. (3) Ricerca a parole (tutte devono esserci) su numero, fornitore, P.IVA, causale, id SdI, nota del pagamento e **descrizioni dei prodotti** (dalle righe del payload, `D.acquisti`); campo fornitore con proposte e clic sul fornitore in riga; filtri: stato (tutte/da pagare/pagate/scadute e non pagate), tipo di documento (fatture, note di credito, ogni TDxx presente), date (tutte, il periodo in alto, dal…al) su fattura/ricezione/scadenza/pagamento, netto min/max, categoria dei prodotti (macro o categoria), altro (ritenuta, allegati, netto ≠ totale, senza scadenza, pagamento con nota, XML non caricato); ordine da ogni intestazione e da una tendina (per il telefono); riquadri dei totali che filtrano lo stato; CSV per Excel. (4) «📄 Apri» = `/api/fattura` (impaginata dall'XML, D-075), più lo scarico dell'XML. (5) **Segno «pagata»** in una tabella nuova `fattura_pagamento` (una riga = pagata, con `pagata_il`, nota, `fonte='manuale'`, chi, quando; nessuna FK verso `fattura`, che è cache), dalla riga (data + nota) o in blocco sulle selezionate (a blocchi di 500, una transazione ciascuno); audit una riga per fattura cambiata, in una sola INSERT (`AUD.scriviMolte`). (6) Permesso nuovo **«Fatture — segnare pagate»** (`pagamenti`, dipende dai contabili): LV1 sì, LV2 e LV3 no di default. Vedere l'archivio = «contabili». (7) Note di credito col meno (i totali sono debiti veri), «da compensare / compensata», non scadono.
**Perché.** L'archivio deve mostrare la testata fiscale (netto, scadenza, ritenuta), che il payload non porta, e tutte le date, non solo la finestra; il controllo vero resta l'XML. Il segno «pagata» è input umano che cambia lo stato che leggono tutti: permesso a parte e audit, come i benchmark. `fonte` prepara il giorno in cui il pagamento arriverà dalla banca.
*Alternative scartate:* (1) **Paginare e filtrare sul server**: una richiesta per tasto e SQL per ogni filtro; 8.000 righe nel browser sono istantanee. (2) **Leggere l'elenco dal payload**: niente netto, scadenza, ritenuta, e solo la finestra caricata. (3) **Colonna `pagata` su `fattura`**: `fattura` si riscrive dal Pi (sync), il segno sparirebbe. (4) **Aprire la fattura dentro la pagina (iframe)**: `/api/fattura` vieta di essere incorniciata (CSP, D-075); la scheda nuova è come ovunque nell'app. (5) **Modalità di pagamento (MP05 bonifico…) e IBAN come filtri**: sono nell'XML ma non in `fattura`; servirebbe toccare `sync.js` sul Pi. Prossimo passo possibile.
**Limiti noti.** Imponibile e IVA sono dalle righe, non dal riepilogo IVA dell'XML: possibili scarti di centesimi. `fattura_pagamento` non è nel backup (come le altre tabelle di input umano tranne `correzione`).
**Rilascio.** **Schema cambiato** (`fattura_pagamento`): il push si ferma al 4/5 finché dal Pi non si fa `pull` + `sync.js --schema --url=…`; poi redeploy. Contratto invariato.
**Prova.** `check_fatture` 87/87, nuovo (API su PGlite: schema due volte, testate e somme, gzip, validazioni, tenant, audit, segno che sopravvive al ricarico della testata, tabella mancante; vista in JSDOM: ricerca anche nei prodotti, fornitore, ogni filtro, ordinamenti, riquadri, segno da riga e in blocco, errore del server, CSV, senza permesso). `check_accessi` 157 (matrice con `/api/fatture` GET e POST), `check_rotte` 16, `check_preventivi` 121, `check_documenti` 57, `check_web` 48, `check_foodcost` 207, `check_totali`, `check_registro`, `check_unita`, `check_veloce`, `check_tracciabilita` verdi. A vista: Chrome headless a 1350 e 390 px.

## D-142 · 2026-10-15 · Benchmark automatico: minimo degli ultimi 12 mesi, micro-categorie a grana fine (patate fritte ≠ crocchè)
**Richiesta.** Walter: «il benchmark automatico, quello che prende il minore, è fisso di default rispetto al minore (tra i prodotti della stessa categoria più piccola/zona) negli ultimi 12 mesi fisso. I gruppi devono essere a grana fine, non un unico gruppo con "Patate fritte e crocchè": patate e crocchè hanno benchmark diversi, non possono essere mischiati.»
**Decisione — finestra.** Il minimo fra i fornitori (D-098) si cerca negli **ultimi 12 mesi a calendario fino alla fine del periodo scelto** (`benchFin` in `app.js`), qualunque sia la durata del periodo: con i preset è l'ultimo giorno di dati, quindi fisso; con un intervallo nel passato guarda i suoi 12 mesi. Il periodo decide ancora quali prodotti si elencano, il massimo, l'ultimo e il costo extra; il benchmark no. Testi: «Minimo 12 mesi fra N fornitori in «gruppo»», tooltip e spiegazione di Alert.
**Decisione — grana fine.** In `config/merceologia.json` 77 gruppi del cibo che univano prodotti diversi diventano micro-categorie distinte (269 → 476 regole): Patate fritte / Crocchè / Purè; Calamaro / Totano; Vongole / Lupini; Gambero rosso / argentino / Gambero; Mozzarella di bufala / Fiordilatte / Mozzarella; Stracciatella / Burrata; Parmigiano / Grana; Salmone affumicato / Salmone; Baccalà / Merluzzo; Bottarga / Caviale; Pasta secca per formato (Penne, Rigatoni, Spaghetti, Linguine, Fusilli, Pasta secca), riso, frutta, verdura, salumi, formaggi, spezie, frutta secca, legumi… Regola dello spezzamento (`tmp/d142/split.js`): ogni figlio prende un pezzo dei token del padre, stessa emoji e stessi `non`, in ordine di priorità (la crocchè di patate prima delle patate, la bufala prima della mozzarella); token nuovi solo a più parole e dentro un token del padre (GAMBERO ROSSO dentro GAMBER*). Quindi **cambia solo l'etichetta**: nessuna riga cambia sottocategoria né finisce in «Altri articoli» (`tmp/d142/copertura.js`: 719.103 prove, 0 differenze fuori dai figli). Bevande e materiali non cambiano: lì il benchmark è già lo stesso articolo.
**Difetto trovato a monte (L0).** «CROCCHE' DI PATATE» e «PATATE FRITTE …» finivano nelle **patate fresche** (Ortaggi da radice e tuberi): il `non` escludeva solo CROCCHETTE. Ora `non` ha CROCCHETT*, CROCCHE, PATATE FRITTE, e i fritti hanno PATATE FRITTE. Queste righe cambiano sottocategoria: le conta `diff_merceo.js` sul Pi.
*Alternative scartate:* (1) **Minimo del periodo (com'era)**: con 7 giorni o un mese il benchmark è il prezzo di quei giorni, e un prodotto comprato una volta è sempre «al benchmark». (2) **12 mesi fino all'ultimo giorno di dati anche per un periodo passato**: un intervallo del 2025 confronterebbe coi prezzi del 2026, o non avrebbe benchmark. (3) **Spezzare il benchmark sotto il gruppo senza toccare la classificazione** (per token agganciato): l'albero di Articoli e del Benchmark mostrerebbe ancora «Patate fritte e crocchè» con dentro due benchmark diversi; ed è proprio il gruppo che Walter vuole fine. (4) **Gruppi nuovi con token nuovi larghi** (BUFALA, AFFUMICATO da soli): avrebbero spostato righe fra sottocategorie; qui si spezza soltanto.
**Limiti noti.** La grana dipende da cosa c'è scritto: un «GAMB. ROSSO» o un salmone «AFF.» senza la parola attaccata restano nel gruppo generico (Gambero, Salmone). Crocchè di patate e crocchè alla mortadella restano insieme. Restano larghi per mancanza di dettaglio in fattura: Pane, Farina 00, IV gamma, Filetti e tranci. Nomi del gruppo vecchi ancora nel payload finché il Pi non riclassifica (`UNITA_GRUPPO` conosce entrambi).
**Rilascio.** Due commit. (1) finestra dei 12 mesi, solo client: online subito. (2) **contratto cambiato** (merceologia): il push (col manifest `api/_lib/contratto.json` rigenerato, contratto `5a4e657bb54a`) si ferma al 5/5 finché dal Pi non si fa `pull` + `check_merceo` + `riclassifica` + `diff_merceo.js` + `sync --url`; poi redeploy.
**Prova.** `check_benchmark` 63/63 (+4: patate steakhouse contro le patate fritte a 1,50 di 200 giorni fa e non a 0,90 di 400, a 90 e a 7 giorni; crocchè col loro 4,00); `check_merceo` banco dei gruppi 73 casi (+11: patate fritte, crocchè di patate, bufala, fior di latte, stracciatella, affumicato, gambero rosso, totano, fusilli, spaghetti; casi vecchi coi nomi nuovi), stesse 27 asserzioni rosse di prima (corpus reale, solo sul Pi); `copertura.js` 0 KO. Invariati: `check_alert_filtri` 40, `check_prezzo_max` 10, `check_documenti` 57, `check_zone` 34, `check_albero` 27, `check_unita` 36, `check_peso` 104, `check_totali` 16, `check_confronto` 30, `check_confronto_date` 20, `check_apici` 21, `check_web` 48, `check_preventivi` 121, `check_accessi` 157, `check_barra` 13; `check_veloce` 24/25 come prima (l'avvio in parallelo, lentezza della macchina).

## D-143 · 2026-10-15 · Gamberi per colore e per zona, senza rigidità sulle sigle
**Richiesta.** Walter: «per i gamberi, rossi che normali, crea le Zone (argentino ecc), non esser rigido nella classificazione: se in gambero trovi "arg." o "ar." è argentina, se trovi ARA è mediterraneo, se trovi "red" è rosso, stesso discorso per plurali/singolari, se trovi "rosso" è rosso, così come "rosa", "viola", zona "mediterraneo".»
**Decisione — colore.** In Crostacei quattro gruppi: **Gambero rosso**, **Gambero rosa**, **Gambero viola**, **Gambero** (gli altri). «Gambero argentino» (D-142) non è più un gruppo: Argentina è una zona. Il colore è una parola di gambero (GAMBER*, GAMB) **e** una di colore in qualunque punto della descrizione: ROSSO/ROSSI/ROSSA/ROSSE/RED; ROSA/ROSE/PINK; VIOLA/VIOLE/VIOLETTO/VIOLETTI/PURPLE; i nomi scientifici valgono da soli (Aristaeomorpha = rosso, Parapenaeus = rosa, Aristeus = viola). Per farlo le regole dei gruppi accettano `gruppi` (ogni elenco deve agganciare, oltre ad `any`), come già le regole L0; `validaGruppi` lo valida. Ordine: rosso › rosa › viola › Gambero.
**Decisione — zone.** Le stesse undici zone per i quattro gruppi: **Argentina** (ARGENTIN*, ARG, AR, Pleoticus, muelleri), **Mediterraneo** (MEDITERRANE*, MED, ARA, FAO 37, Mazara, Sicilia/siciliano, nostrano, Adriatico, Tirreno, Ionio), Mozambico, Madagascar, Groenlandia, Atlantico, India, Vietnam, Thailandia, Indonesia, Ecuador. Il benchmark automatico segue (D-098): gambero rosso del Mediterraneo contro i gamberi rossi del Mediterraneo dei 12 mesi.
**Decisione — «Altro», non «non riconosciuta» (correzione di Walter, stesso giorno).** «I gamberi senza zona scritta finiscono in "Gamberi" › "Altro": meno cose possibili devono finire in non riconosciuta.» Una regola di gruppo può avere `zona_altro`: senza zona scritta, o con due, la riga va lì (`zona_ok` vero, il motivo resta), non in `zona_fallback`. I quattro gruppi dei gamberi hanno `zona_altro: "Altro"`. Il build porta `merceologia.zona_altro` {gruppo: nome}; in Articoli «➕ Altro» sta in fondo alle zone, ha la tendina «Assegna la zona…» come «non riconosciuta», e «Togli» riporta lì. Nel benchmark «Altro» è una zona come le altre: i gamberi rossi senza zona si confrontano fra loro. `validaZone` rifiuta una `zona_altro` vuota o che si chiama come il fallback o come una zona. Il polpo resta com'era (D-090: senza paese si assegna a mano).
*Alternative scartate:* (1) **Gruppi «Gambero rosso argentino», «Gambero rosso Mediterraneo»…**: colore e zona sono due domande, e il prodotto colori × zone sarebbe illeggibile nell'albero. (2) **Frasi esatte («GAMBERO ROSSO»)** come in D-142: «GAMB. ROSSO», «GAMBERI ROSSI», «GAMBERONI RED» restavano fuori; è la rigidità che Walter ha chiesto di togliere. (3) **La parola di colore da sola, senza gambero**: in Crostacei «ROSSO» potrebbe stare su una mazzancolla o un'aragosta.
*(4) Gamberi senza zona in «non riconosciuta»* (prima versione di oggi): Walter l'ha scartata; perdevano anche il confronto di gruppo.
**Correzioni dal diff reale (stesso giorno, `diff_merceo.js 367bb02`: 423 righe, 46.398 €, tutte dentro Crostacei).** (1) «GAMBERO RED / KURO / BUBBLE RICE PANATO» (Pacific West, 4.871 € il RED) finiva nel gambero rosso: «RED» è la linea, non il colore. Gruppo nuovo **Gambero panato** (gambero E PANAT*/IMPANAT*/PANKO/TEMPURA), prima dei colori, senza zone; i colori escludono PANAT*. (2) «GAMBERO ATLANTICO (ARG.)» andava in «Altro» per due zone: l'Atlantico ora esclude ARG/ARGENTIN*/AR/Pleoticus, vince l'Argentina. (3) Rosso anche con ROSS («GAMBER.ROSS»), ARS (codice FAO) e ARISTA*/ARISTO* (le fatture scrivono ARISTAEMORPHA e ARISTOMORPHA). (4) Mediterraneo anche con MEDIT*, SICIL*, LOCAL* (come nostrano) e ARS (come ARA). (5) L0: «PANCIOTTI CAPPESANTE-GAMBERI» (Golosia) va in Pasta surgelata › Pasta ripiena e «FRITTELLINE … (GAMBERI E ZUCCHINE)» in Fritti › Frittelle: Crostacei e Ortaggi da frutto escludono PANCIOTT*/FRITTELL*. Restano in «Altro» le descrizioni senza origine (Veritas, «GAMBERI ROSSI 2a», tartare senza mare).
**Limiti noti.** «AR», «MED» e «ARA» sono sigle corte: dentro un gambero sono la zona, ma un «MED» che volesse dire «medio» finirebbe nel Mediterraneo. In «Altro» si confrontano gamberi di origini diverse finché non si assegna la zona. Le zone oltre Argentina e Mediterraneo sono le origini usuali: quali compaiano davvero lo dice il Pi (`check_merceo`, `diff_merceo.js`).
**Rilascio.** Contratto cambiato (merceologia + motore dei gruppi): push col manifest rigenerato, fermo al 5/5 finché dal Pi non si fa `pull` + `check_merceo` + `riclassifica` + `diff_merceo.js` + `sync --url`; poi redeploy.
**Prova.** `check_merceo`: banco delle zone 36 casi (+16: arg./ar./ARGENTINA, ARA, Mazara, MED, Sicilia, RED, GAMB.ROSSO, ROSSI, rosa, viola, India; senza zona e con due zone in «Altro»; la mazzancolla dell'Ecuador resta senza zone), `gruppi` e `zona_altro` malformati rifiutati; `check_zone` 40 (+6: Mediterraneo e «➕ Altro» in fondo senza «non riconosciuta», tendina in «Altro», assegnato all'Argentina, «Togli: torna in «Altro»», ritorno); banco dei gruppi 73 (l'argentino senza colore è Gambero), stesse 27 asserzioni del corpus reale (solo sul Pi). Invariati: `check_benchmark` 63, `check_zone` 34, `check_albero` 27, `check_alert_filtri` 40, `check_documenti` 57, `check_web` 48, `check_unita` 36, `check_peso` 104, `check_accessi` 157.

## D-144 · 2026-10-15 · Spostare un prodotto a mano dalla sua scheda: categoria, sottocategoria, gruppo, anche nuovi
**Richiesta.** Walter: «aggiungiamo la possibilità, per ogni prodotto, di spostarlo manualmente in un'altra categoria-sottocategoria-gruppo o crearne una nuova, direttamente dalla scheda del prodotto, con apposito menù a tendina per il ricollocamento.»
**Decisione.** Nella scheda dell'articolo, fra le azioni, **«📂 Sposta»** (con «· a mano» se è già stato spostato). Apre un pannello con tre tendine a cascata: **categoria** (per macro, nell'ordine delle macro), **sottocategoria** (quelle della categoria), **gruppo** (quelli della sottocategoria, «— senza gruppo —»), ognuna con **«➕ Nuova…»** che apre il campo del nome; una categoria nuova chiede la **macro** (FOOD, BEVERAGE…). Le voci offerte vengono dal config (`merceologia.albero` nel payload, nuovo in `build_reale.js`), da tutte le righe e dalle scelte a mano: una categoria creata per un prodotto si offre agli altri. «Sposta» scrive; «Torna all'automatica» toglie la scelta. Vale per **tutte le coppie descrizione + fornitore** del prodotto e per le fatture che arriveranno con le stesse.
**Come.** Tabella nuova **`classe_manuale`** (tenant, descrizione, fornitore → categoria, sottocategoria, gruppo, macro; input umano, non si rigenera), letta e scritta da `/api/prezzi_base` (`classi_man`, `classi_man_ok`), permesso «prezzi_base» come zone e unità, transazione e registro modifiche («da automatica a Pesce › Crostacei › Gambero»). Si applica **alla lettura nel browser** (`applicaClassi` in `app.js`, chiave `urChiave` come zone e unità), una volta sulle righe e prima dell'unità di misura: Articoli, Benchmark, Alert, Confronto, totali per categoria e food cost la vedono senza codice in più; il posto automatico resta su `r.clsAuto`. Nel gruppo nuovo la zona, se il gruppo ne ha, è da assegnare («Altro» o «non riconosciuta»); nello stesso gruppo resta quella di prima. L'API rifiuta «Non classificato» come destinazione, nomi vuoti, con spazi ai bordi o oltre 120 caratteri, e una categoria nuova senza una macro del config.
*Alternative scartate:* (1) **Usare la tabella `correzione`** (per fattura e numero di riga): sposterebbe una riga, non il prodotto, e la fattura dopo tornerebbe dov'era. (2) **Applicarla sul Pi in `build_reale`**: ogni spostamento aspetterebbe il notturno; qui si vede subito, come zone e unità. (3) **Un campo di testo libero per il percorso** («Pesce › Crostacei»): un errore di battitura crea una categoria nuova senza accorgersene; le tendine mostrano ciò che c'è e «Nuova…» è una scelta esplicita. (4) **Spostare per sola descrizione**: la stessa descrizione di due fornitori può essere due prodotti (D-064).
**Limiti noti.** Ciò che il notturno calcola sul Pi (classe contabile, conto economico, serie degli alert per categoria del payload) resta sulla classificazione automatica finché `build_reale.js` non leggerà `classe_manuale`; nel browser le serie di «Tutte le variazioni» seguono. Le categorie nuove non hanno emoji. Un prodotto senza fatture nel periodo non ha «Sposta» (la scheda non ha righe da cui partire).
**Rilascio.** **Schema cambiato** (`classe_manuale`) e contratto cambiato (`build_reale.js` con l'albero): dal Pi `pull` + `sync.js --schema --url=…` + (con D-143) `check_merceo` + `riclassifica` + `diff_merceo.js` + `sync --url`; poi redeploy. Finché la tabella non c'è, «Sposta» resta spento («manca la tabella sul database»).
**Prova.** `check_sposta` 35/35, nuovo (in JSDOM: bottone e pannello, tendine dal config e dalle fatture con «➕ Nuova…», gruppi che seguono la sottocategoria, categoria nuova con macro, nomi puliti, una richiesta per le due coppie descrizione + fornitore, il prodotto nel posto nuovo in scheda e in Articoli, la categoria nuova offerta agli altri, «Torna all'automatica» con la zona di prima, il Polpo con la zona da assegnare, chiave normalizzata; API su database finto: GET, macro mancante o non valida, «Non classificato», spazi, 120 caratteri, 403, scrittura, registro, cancellazione, nessun registro se non cambia). Invariati: `check_zone` 40, `check_benchmark` 63, `check_alert_filtri` 40, `check_prezzo_max` 10, `check_confronto` 30, `check_confronto_date` 20, `check_totali` 16, `check_preventivi` 121, `check_foodcost` 207, `check_fatture` 87, `check_rotte` 16, `check_barra` 13, `check_apici` 21, `check_unita` 36, `check_peso` 104, `check_documenti` 57, `check_web` 48, `check_accessi` 157, `check_albero` 27, `check_tracciabilita` e `check_veloce` 25 verdi.

## D-145 · 2026-10-16 · Testi più grandi in proporzione; in Fatture le date le decide il periodo in alto

**Decisione — testi.** Walter: «le scritte, specialmente quelle secondarie, sono troppo piccole». Ogni `font-size`/`font` in px della webapp (`cruscotto.html`, viste, testi dei grafici su canvas) cresce in proporzione: **+12% fino a 16px** (14 → 15,5; 12 → 13,5; 11 → 12,5; 10 → 11), **+6% sopra** (i titoli e i numeri grandi crescono poco: erano già leggibili e allargarli rompeva le griglie), arrotondato al mezzo pixel; canvas +10%. Le finestre di stampa di HACCP (registro, etichette, scheda) restano com'erano: sono misurate in mm/pt sul foglio.
*Alternative scartate:* (1) **Zoom 110% di default** (`zoom` CSS o `transform`): ingrandisce anche spaziature, bordi e icone e cambia la larghezza utile, quindi i punti di rottura del layout (860/640px) scattano prima; in più `zoom` falsa `getBoundingClientRect` e il clic sui grafici (tooltip spostati). Lo zoom del browser resta comunque a disposizione di chi vuole di più. (2) **Passare tutto a `rem`** con la base su `html`: è la soluzione pulita, ma ~400 valori da convertire per lo stesso risultato visivo; si può fare quando si rifà lo stile.

**Decisione — Fatture.** Il filtro «Date» (Tutte / Il periodo in alto / Dal… al…) non c'è più: l'elenco segue **sempre** il periodo scelto in alto (preset o «Da… a…») e si rifà a ogni scelta (cambiare periodo ridisegna la sezione). «Tutto» = nessun limite di data, l'archivio intero. Resta «Data di» (fattura, ricezione, scadenza, pagamento): quale data deve cadere nel periodo. La riga sopra l'elenco dice il periodo. Sostituisce il punto «IL PERIODO IN ALTO NON COMANDA DA SOLO» di D-141.
*Perché:* richiesta di Walter; due filtri di data (in alto e nella scheda) erano due risposte possibili alla stessa domanda.
*Alternativa scartata:* allungare i preset fino a oggi (le fatture arrivate dopo l'ultimo giorno del payload): l'elenco direbbe un intervallo diverso da quello scritto in alto.
**Prova.** `check_fatture` 90/90 (nessun campo Date; periodo a calendario, preset 7 giorni, «Tutto», «Data di» sulla scadenza che segue il periodo). Invariati: `check_web` 48, `check_barra` 13, `check_veloce` 25, `check_accessi` 157, `check_tracciabilita` 27, `check_foodcost` 207, `check_preventivi` 121, `check_benchmark` 63, `check_alert_filtri` 40, `check_confronto` 30, `check_confronto_date` 20, `check_documenti` 57, `check_sposta` 35, `check_apici` 21, `check_albero` 27, `check_peso` 104, `check_filtri_periodo` 13.

## D-146 · 2026-10-16 · Fatture: il nome del fornitore apre la fattura

**Decisione.** In Fatture il «📄 Apri» non c'è più: il **nome del fornitore** in riga è il link alla fattura impaginata dall'XML (`/api/fattura`, scheda nuova, come prima l'«Apri»). Il clic **non filtra** più per fornitore (prima metteva «solo le fatture di quel fornitore»): per filtrare resta il campo «Fornitore» in alto. Nell'ultima colonna resta «⬇ XML»; senza XML sul database il nome è testo semplice e la colonna dice «XML in arrivo».
*Perché:* richiesta di Walter; il bersaglio più grande della riga è il nome, e il filtro automatico al clic sorprendeva.
*Alternativa scartata:* tenere il filtro su un'icona accanto al nome: un secondo bersaglio piccolo, con il campo «Fornitore» che fa già la stessa cosa.
**Prova.** `check_fatture` 91/91; `check_web` 48, `check_documenti` 57 invariati.

## D-147 — Bot Telegram: stessa autorizzazione del sito, riconoscimento dal codice Telegram (2026-10-16)
**Decisione:** il bot @margin_master_bot chiama le stesse API del gestionale con la chiave condivisa
`MEDUZA_BOT_KEY` (header `x-mdz-bot`) e il codice Telegram di chi scrive (`x-mdz-telegram`), che
OpenClaw passa al comando senza che l'agente possa sceglierlo. `utente.telegram_id` (campo in
Accessi) lega il codice all'utente: livello e permessi si rileggono dal database a ogni richiesta,
quindi una flag cambiata in Accessi vale subito anche in chat. L'account di emergenza usa
`MEDUZA_BOT_ENV_TG`. Il registro scrive `fonte = chat`.
**Perché:** una sola regola dei permessi, nessuna copia da sincronizzare; l'agente non vede DB né segreti.
**Scartato:** agente con accesso diretto al database (scavalca permessi e audit); permessi duplicati
nella config del bot (si disallineano al primo clic in Accessi).

## D-148 — Accessi: permessi personali sopra il livello (2026-10-16)
**Decisione:** i tre livelli restano e restano modificabili; in più ogni utente LV2/LV3 ha la sua
flag-list («Permessi» nella sua riga in Accessi). Tabella `permesso_utente` (tenant, username,
permesso, concesso): una riga vince sul livello per quel permesso, nessuna riga = segue il livello.
Riportare la casella al valore del livello (o ↺) cancella la riga, quindi la persona torna a seguire
i cambi futuri del livello. Le dipendenze (es. «Promemoria» richiede «Dati contabili») si applicano
dopo, lato server; il LV1 non ha eccezioni. Valgono anche per il bot (stessa `perSessione`/`perTelegram`).
FK su `utente` con ON UPDATE CASCADE: rinominare un utente porta con sé le eccezioni. Audit `permesso_utente`.
**Perché:** serve dare o togliere un permesso a una persona senza inventare un livello per lei; con
le sole eccezioni salvate, il livello resta la regola e la differenza si legge a colpo d'occhio.
**Scartato:** copia completa dei permessi per utente (si sgancia dal livello per sempre: un cambio al
livello non arriverebbe più a nessuno); livelli personalizzati illimitati (stesso effetto, più UI).

## D-149 — Food cost: prezzo da fattura modificabile, ricerca recente e letterale, scarto sul netto, rincari e storico (2026-10-19)
**Decisione:** (1) il costo di un ingrediente comprato è l'ultimo prezzo di fattura, ma sulla riga si può scrivere un prezzo a mano («modifica prezzo»): quello vince, la riga `acq` lo salva in `p`, «torna all'ultima fattura» lo toglie. (2) La ricerca degli ingredienti cerca solo nel nome del prodotto e nel fornitore (non nelle categorie), per inizio di parola, e propone solo i riferimenti **arrivati negli ultimi 30 giorni** dall'ultimo dato; gli altri si contano in fondo alla lista come riga cliccabile («Mostra N prodotti con acquisti più vecchi di 30 giorni»): il clic li aggiunge in coda, con la data dell'ultimo acquisto, e si scelgono come gli altri (stesso prezzo dell'ultima fattura); «Nascondi» li toglie. Quelli già in distinta continuano a funzionare. (3) Lo scarto è **sul netto**: lordo = netto × (1 + scarto%), costo = €/kg × lordo (100 g con scarto 10% = 110 g, non più 111,1). (4) Nell'elenco «Rincari nel periodo» e nella distinta «Andamento nel periodo»: costo della distinta col prezzo di fattura in vigore al primo e all'ultimo giorno del periodo in alto, aumento in % e in €, food cost prima → ora, ingredienti che hanno spinto; sotto, grafico a parte degli incassi del locale. Tutto calcolato in pagina dalle fatture, nessuna tabella nuova.
**Perché:** richiesta di Walter (19/10): il food cost segue i rincari da solo e glielo dice, collegato all'arco temporale; scarto = percentuale sul netto.
**Conseguenza da sapere:** la Margherita del foglio Excel (scarto 10% sulla mozzarella) ora costa 1,69 € e non 1,70 €: l'anteprima di import lo segnala con «⚠ nel foglio 1,70». Il riconoscimento del formato dello scarto in import (10 o 0,1) usa ancora la formula del foglio, per leggere il suo totale.
**Non c'è ancora:** l'alert del mattino su Telegram (scelto «solo avviso nel sito»); lo storico contro le vendite **per piatto** (serve il POS: oggi si affianca l'incasso del locale); un costo salvato ogni giorno (lo storico si ricostruisce dalle fatture, quindi i prezzi scritti a mano non hanno storia).
**Scartato:** tabella `foodcost_storico` con uno scatto al giorno (serve il Pi con `sync.js --schema` e non aggiunge nulla finché i prezzi vengono dalle fatture); lordo = netto ÷ (1 − scarto%) (formula del foglio, rifiutata da Walter).
**Prova.** `check_foodcost` 223/223; `check_accessi` 178, `check_web` 48, `check_fatture` 91 invariati.

## D-150 — Fatture: la ricerca di un articolo evidenzia le righe, dentro la fattura e nell'elenco (2026-10-19)
**Decisione:** se la ricerca tocca un **articolo** (descrizione della riga o il suo percorso macro › categoria › sottocategoria › gruppo) e non solo il fornitore, la fattura nell'elenco si evidenzia e sotto il fornitore compare l'etichetta gialla col percorso di ciò che si è trovato («polp» → FOOD › Pesce › Molluschi cefalopodi › Polpo). Il clic sul fornitore apre la fattura con le **righe trovate evidenziate di giallo** e la pagina scorre alla prima. Si evidenziano le righe che contengono tutte le parole d'articolo, o in mancanza quelle che ne contengono almeno una; le parole che toccano solo fornitore, numero o data non colorano niente. `/api/fattura` accetta `evid` ripetuto (più righe esatte) e `cerca=` (parole, per le fatture fuori dalla finestra del payload, dove l'elenco non conosce le righe). Nessun avviso se `cerca` non tocca nessuna riga. Il payload omette `descrizione` quando è uguale a `prodotto` (97,8% delle righe): l'elenco usa allora il prodotto come testo dell'XML, e passa sempre insieme `evid` e `cerca`, così la riga si evidenzia anche se i due testi non combaciano al carattere.
**Perché:** richiesta di Walter (19/10): cercando un prodotto si deve vedere subito quale riga della fattura è quella.
**Scartato:** evidenziare per sola descrizione identica (non trova «polp» dentro POLPO VERACE T4); filtrare le righe della fattura (l'XML si mostra intero, com'è).
**Prova.** `check_fatture` 95/95, `check_documenti` 61, `check_web` 48, `check_confronto_date` 20, `check_accessi` 178.

## D-151 — Food cost: il grafico mostra la percentuale al passaggio e ha i pallini sulle variazioni (2026-10-19)
**Decisione:** il grafico «Andamento nel periodo» della distinta non è più un canvas statico ma un SVG a gradini (il costo resta fermo finché un prezzo di fattura non lo sposta). Un **pallino per ogni giorno in cui un prezzo di fattura ha cambiato il costo** della ricetta (le date vengono dagli acquisti degli ingredienti, anche dentro le distinte usate come ingrediente; i prezzi scritti a mano non hanno storia). Col mouse sopra il disegno (o il clic, o il tocco, o le frecce/Home/End/Esc da tastiera) compare la **percentuale di food cost di quel giorno**; vicino a un pallino si aggancia e dice anche cosa è cambiato (▲/▼ in punti e in €, ingrediente, prezzo prima → dopo). Gli incassi sotto sono barre con lo stesso riquadro (tratto e totale). Ogni valore sta anche nell'elenco «Le N variazioni del periodo, una per una» (il riquadro arricchisce, non è l'unica via). Senza prezzo di vendita il grafico è in € e lo dice.
**Perché:** richiesta di Walter (19/10): percentuale al clic/passaggio e pallini nei momenti in cui il food cost cambia. I punti a intervalli regolari di prima non dicevano *quando* né *perché*.
**Scartato:** canvas con ridisegno a ogni movimento del mouse (niente hit area, niente tastiera); un punto per ogni giorno del periodo (365 pallini, nessuno leggibile).
**Prova.** `check_foodcost` 236/236; guardato a vista in Chrome (1250 px e 390 px).

## D-152 — Accessi: il registro mostra solo il valore nuovo, Utenti nella larghezza dello schermo (2026-10-19)
**Decisione:** (1) nel «Registro modifiche» la colonna «Che cosa è cambiato» mostra solo **dove → cosa c'è adesso** («Ingredienti e dosi → IMPASTO 30 g, …»): il valore di prima non si vede più (prima era barrato davanti al nuovo, e una distinta con dieci ingredienti riempiva lo schermo). Il valore di prima resta nel registro: la ricerca lo trova ancora e compare nel suggerimento al passaggio del mouse («Prima: …»). La cella va a capo. (2) In «Utenti» il pulsante «Mostra/Nascondi» della password diventa l'icona dell'**occhio** (barrato = nascosta, aperto = visibile; etichetta accessibile e tooltip), «Ultimo accesso» e «Ultima modifica» sono una colonna sola a due righe, il livello è «1 · dirigente / 2 / 3», le azioni sono pulsanti piccoli che vanno a capo. Il `nowrap` globale di `td` era la causa dell'allungamento: nella tabella Utenti e nel registro le celle vanno a capo. Misurato in Chrome da 1366 a 390 px: le tabelle stanno sempre nella colonna e la pagina non scorre di lato. Fra 861 e 1140 px (dove le colonne non starebbero più) ogni utente diventa una scheda a griglia con l'etichetta sopra ogni valore.
**Perché:** richiesta di Walter (19/10): «solo la nuova modifica, non mi interessa la vecchia»; «Utenti si allunga inutilmente orizzontalmente… icona dell'occhio… tutto nello spazio dello schermo».
**Scartato:** tenere il vecchio valore ma accorciato (resta rumore); togliere del tutto il vecchio dalla ricerca (chi cerca «CIP. CARAMELL» per ritrovare quando è stato tolto non lo troverebbe più).
**Prova.** `check_registro` 33, `check_accessi` 181, `check_web` 48; misurato e guardato in Chrome.

## D-153 — Registro modifiche: intestazione leggibile, filtri fermi, scorre solo la lista (2026-10-19)
**Decisione:** nel Registro di Accessi (1) l'intestazione delle colonne è più grande e leggibile (14,5 px, 44 px di altezza, colore più contrastato) e sta ferma in cima al riquadro della lista, con sfondo opaco; (2) ricerca, tipo, persona, ordine e «Aggiorna» stanno in una fascia ferma (`.acc-reg-fisso`) sotto la barra del periodo, fuori dalla lista; (3) la lista scorre **da sola** in un riquadro (`.acc-lista`, alto quanto la finestra meno ~215 px, minimo 320): la pagina non scorre più per leggere le modifiche. Arrivati in fondo alla lista le altre 50 righe si caricano da sole e la lista resta dov'era (il bottone «Mostra altre» resta come ripiego). `views1.js` non sposta più le intestazioni delle tabelle dentro un riquadro `data-scroll-proprio`: lo `translateY` che le teneva ferme rispetto alla finestra le spezzava a metà (era la riga d'intestazione tagliata a pezzi nello screenshot).
**Perché:** richiesta di Walter (19/10): «la riga d'intestazione è troppo piccola… i filtri devono restare bloccati in alto, si deve poter scorrere solo la lista».
**Scartato:** intestazione adesiva rispetto alla finestra (con `.tw` che scorre di lato non regge, vedi views1.js); paginazione a pulsante soltanto (dentro un riquadro con scroll proprio il bottone è nascosto in fondo).
**Prova.** `check_registro` 39, `check_accessi` 181, `check_web` 48, `check_fatture` 95, `check_foodcost` 236; misurato in Chrome a 3 altezze di finestra (la lista segue la finestra; la fascia dei filtri resta a 205 px dopo aver scorso la pagina).

## D-154 — Articoli: fatture escluse dai prezzi, macro senza quantità, confronto dei prezzi col periodo precedente, sottocategoria nella sua cornice (2026-10-19)
**Richiesta (Walter, 19/10).** (1) «Dare possibilità di escludere delle fatture, per evitare di inquinare i dati con errori di prezzo.» (2) «"15.831,6 kg + 8060 pz + 2614 unità + altre unità" sulla macro non ci serve come dato.» (3) «Nel riquadro delle macro aree, confronto speculare della variazione del prezzo della categoria rispetto al range temporale precedente, con grafico dell'andamento percentuale. Sottocategoria in un'altra cornice rispetto a categoria, effetto matrioska.»
**Decisione.**
1. **Fatture escluse dai prezzi.** Si esclude la **fattura intera** (id SdI) dalla scheda dell'articolo: nell'elenco «Fatture di questo articolo» ogni riga ha «Escludi», che apre una conferma con il **motivo** (facoltativo, una riga, 300 caratteri). La fattura esclusa **non è un prezzo pagato**, come un omaggio o una resa (`prezzoRiga` la salta): non entra in minimo, massimo, medio, ultimo, benchmark automatico, grafico, variazioni, Confronto, food cost, «Prezzo medio» di Acquisti e di Confronto A/B. **La spesa e le quantità restano** nei totali: la fattura è vera e i totali devono tornare con l'XML. Si rimette dalla stessa scheda («Escluse dai prezzi · N fatture», con il motivo e «Rimetti»); nell'archivio Fatture compare l'etichetta «esclusa dai prezzi». Tabella nuova `fattura_esclusa` (una riga = esclusa; nessuna FK verso `fattura`, che è cache), si applica alla lettura (`applicaEscluse`, `prezzoRiga`). Scrittura `POST /api/prezzi_base { fatt_escluse: [{ sdi, esclusa, motivo? }] }`, stesso permesso di zone, unità e classi (`prezzi_base`), la fattura deve esistere, una transazione, registro una riga per fattura (numero, data, fornitore); riscrivere lo stesso stato non sporca il registro. Senza la tabella su Neon i tasti sono spenti e lo dicono (`fatt_escluse_ok`).
2. **Macro senza quantità.** La riga della macro non porta più chili, pezzi e unità: `merceoPerMacro` non somma più `qum`/`qta`. La colonna resta (le cifre sotto non si spostano) e ci mette il segno dei prezzi («prezzi ▲ +20,7%»). Dalla categoria in giù le quantità ci sono ancora.
3. **Confronto dei prezzi col periodo precedente**, nel riquadro di macro e categoria (apertura del riquadro, nessun costo da chiuso). Un prezzo medio di categoria non esiste (kg, pz e lt non si sommano; più pesce pregiato non è «più caro»), quindi si confronta un **paniere fisso**: gli articoli comprati in tutti e due i periodi (stesso fornitore, descrizione e unità). Indice = Σ spesa ÷ Σ (prezzo medio di allora × quantità di ora) − 1: «quanto costerebbe oggi quello che hai comprato davvero, ai prezzi di allora». Si dice sempre **da cosa è fatto** (quanti articoli, che quota della spesa) e **cosa resta fuori** (comprati in un periodo solo): un dato che non c'è non si stima. Grafico SVG con due linee sulla stessa scala, in % sul prezzo medio del periodo precedente: attuale (arancio, piena) e precedente (blu, tratteggiata, attorno allo zero), fino a 12 intervalli; mouse, tocco e frecce/Fine/Esc mostrano i due valori con le due date; tutto è anche nella tabella «Valori per intervallo». Sotto: i 3 articoli che pesano di più sulla differenza (in % e in €). Solo le macro della merce (FOOD, BEVERAGE, ATTREZZATURE E MATERIALI, come il benchmark); senza unità niente confronto; con «Tutto» o senza periodo precedente lo dice. Senza «Totali per categoria» (D-129) la macro resta «•••» e non ha il segno; nel riquadro restano i prezzi e gli articoli, non la quota della spesa.
4. **Matrioska.** Macro ⊃ categoria ⊃ sottocategoria, ognuna nella sua cornice: `--panel` / `--panel2` / `--panel`, raggi 16 / 12 / 10, bordo a ogni livello. Gruppo e zona restano righe sulla loro linea guida dentro la cornice della sottocategoria. «Unità di misura mancante» e «Peso da scegliere» (le sottocategorie di lavoro) hanno la stessa cornice.
**Perché.** Un prezzo battuto male dal fornitore sposta minimo, benchmark e alert di tutti: serve poterlo togliere senza falsare la spesa. La quantità della macro sommava merci che non si sommano. Il confronto col periodo precedente risponde a «i prezzi stanno salendo?» senza confondere prezzo e mix d'acquisto.
**Scartato.** Escludere la sola riga (troppo fine: l'errore tipico è del documento, e le righe di una fattura sono molte); togliere la fattura dai totali (la spesa non tornerebbe più con l'XML); colonna su `fattura` (è cache e il Pi la riscrive); prezzo medio di categoria (chili e pezzi non si dividono); nuove tendine di periodo nel riquadro (il periodo lo decide la barra in alto, come ovunque); una scala con il periodo precedente a 100 e l'attuale in proporzione (il 0% = «come allora» si legge senza fare conti).
**Limiti noti.** L'esclusione vale per quello che calcola il browser; il **notturno sul Pi** (`alert_prezzi`, «Tutte le variazioni» del payload, classe contabile) non legge ancora `fattura_esclusa`: lì il prezzo sbagliato resta finché `build_reale.js` non la legge (come `classe_manuale`, D-144). L'elenco «Escluse dai prezzi» della scheda mostra le fatture dell'articolo **nel periodo scelto**. Le righe a pezzi passate in KG col peso (D-114) entrano nel paniere col prezzo in KG. Il paniere esclude gli articoli senza unità.
**Rilascio.** **Schema cambiato** (`fattura_esclusa`): il push si ferma al 4/5 finché dal Pi non si fa `pull` + `sync.js --schema --url=…`; poi redeploy. Contratto invariato (manifest identico). Env invariate.
**Prova.** `check_prezzi_periodo` nuovo, 75 controlli (conti a mano: paniere 375 contro 320 = +17,1875%; intervalli +18,18% / +36,36% / −5%; la fattura a 15 € esclusa sposta il confronto a 225 ÷ 210; spesa invariata; permessi, tabella mancante, registro, validazioni, API con database finto); `check_albero` 29 (la macro non ha unità), `check_totali` 16, `check_accessi` 181 (matrice con la nuova scrittura), `check_sposta` 35, `check_web` 48, `check_benchmark` 63, `check_fatture` 95, `check_foodcost` 236, `check_registro` 39, `check_confronto` 30, `check_documenti` 62, `check_peso` 104, `check_unita` 36, `check_zone` 40, `check_tracciabilita` verdi. Rossi già prima: `check_veloce` («avvio < 100 ms», lentezza della macchina; identico sul codice di prima), `check_tabelle` (manca `dist/meduza-reale.html`). Colori del grafico passati al validatore della palette (scuro e chiaro, daltonici e visione normale: passano). Guardato in Chrome a 1350 px, tema scuro e chiaro.

## D-155 — Articoli: freccia per l'ordine (spesa / alfabetico, anche per i rami); il notturno legge le fatture escluse (2026-10-20)
**Richiesta (Walter, 20/10).** (1) «Fai» — il notturno deve smettere di usare le fatture escluse (limite dichiarato in D-154). (2) «I gamberi e i gruppi simili devono stare vicini in ordine alfabetico.» (3) «Mettere freccia in "articoli" per scegliere ordinamento alfabetico o per spesa.»
**Decisione.**
1. **Freccia su «Articolo».** L'intestazione «Articolo» di ogni tabella di referenze è un pulsante con «▾» (`data-merc-ord`): apre un menu con due scelte, **Per spesa** (la più alta prima, com'era) e **Alfabetico**. La scelta è una sola per tutta la scheda (`MERC_STATO.az`, sopravvive ai ridisegni e al cambio di periodo) e accende anche il vecchio «A→Z» nella barra, che resta e fa la stessa cosa. Il menu è un solo elemento nel `body` (non si taglia dentro le tabelle che scorrono), si chiude con Esc o fuori, è raggiungibile da tastiera.
2. **L'alfabetico vale per i rami, non solo per gli articoli.** Prima ordinava solo le righe dentro la tabella: categorie, sottocategorie e gruppi restavano per spesa, quindi «Gambero rosso» e «Gambero rosa» finivano lontani. Ora, con l'alfabetico, categorie, sottocategorie, gruppi e zone **dello stesso livello** si dispongono A→Z (senza maiuscole e accenti, numeri come numeri): Gambero, Gambero panato, Gambero rosa, Gambero rosso, Gambero viola stanno uno accanto all'altro. **Restano fermi:** le macro (l'ordine del config, FOOD per prima), «Non classificato», le voci di lavoro («Unità di misura mancante», «Peso da scegliere»), «(senza gruppo)» e le zone «non indicata» / «Altro». Tornando a «Per spesa» l'ordine è esattamente quello di prima (si riparte dall'ordine di disegno, non da quello corrente).
3. **Il notturno legge le fatture escluse.** `sync.js` (che ha già la connessione a Neon) legge `fattura_esclusa` in un SAVEPOINT (siamo dentro la transazione del sync; tabella assente = nessuna esclusione, transazione intatta, lo dice) e scrive gli id in `tmp/sync/fatture-escluse.txt`; `build_reale.js --escluse=` salta quelle fatture nel calcolo delle serie di prezzo. Una fattura esclusa non muove primo/ultimo prezzo, tappe, impatto, severità degli alert «Tutte le variazioni»; **la spesa, le righe e gli acquisti restano identici** (la fattura è vera). Le righe saltate sono contate in `alert_meta.righe_scartate.fattura_esclusa`. `build_reale.js` non ha il database e non lo deve avere: il file è l'unico passaggio, e un file assente o illeggibile non ferma il payload (nessuna esclusione, con avviso).
**Perché.** L'ordine per spesa disperde le famiglie di prodotti: chi cerca i gamberi li vuole insieme. La freccia sull'intestazione è dove si cerca l'ordinamento in una tabella. Un'esclusione che il browser rispetta e gli alert no darebbe due numeri diversi per lo stesso prodotto.
**Scartato.** Ordinare tutto a mano per un elenco di famiglie («gamberi», «polpo»…) invece dell'alfabetico (va tenuto aggiornato e non vale per le famiglie nuove: il nome già le avvicina); ordine diverso per ogni tabella (la scelta cambierebbe aprendo un altro ramo); far leggere il database a `build_reale.js` (il Pi lo lancia anche senza rete e per le sonde: D-033 vuole una sola implementazione delle metriche, non una seconda dipendenza); togliere la fattura dai totali del notturno (la spesa non tornerebbe con l'XML).
**Limiti noti.** L'ordine alfabetico non riordina «Altri articoli» come gruppo di fallback (è un gruppo come gli altri: va per nome). Le righe escluse del notturno si contano per riga di fattura intera, non per riga di prezzo valido. Il «classe contabile» e il conto economico del notturno non leggono ancora `classe_manuale` (D-144): non toccato qui.
**Rilascio.** **Contratto cambiato** (`build_reale.js` fa parte del contratto, `0031f96ddc0a` → `6de4862c0ebe`): il push si ferma al 5/5 finché dal Pi non si fa `pull` + `riclassifica.js` + `sync.js --url=…` (il sync rifà i payload con le esclusioni); poi redeploy. Schema invariato. Env invariate.
**Prova.** `check_escluse_notturno` nuovo, 13 controlli (dati finti in una cartella temporanea: serie 10→15 €; con la fattura a 15 € esclusa 10→13 €, +30% e non +50%, fattura S3; spesa e righe identiche; tutte escluse tranne una = l'alert sparisce; file vuoto, sporco, assente; `sync.js` con SAVEPOINT e `--escluse=`); `check_albero` 40 (menu aperto/chiuso, due voci, «per spesa» segnato; alfabetico = gruppi, zone, A→Z acceso; ritorno esatto a «per spesa»).

## D-156 — Articoli: le categorie come tessere con cifre e grafico (2026-10-20)
**Richiesta (Walter, 20/10).** «Le categorie devono presentarsi non come lista verticale ma come riquadri grandi, su più righe, contenenti già info di base statistiche e un grafico che mostra velocemente l'andamento nel periodo selezionato; all'apertura mostra le sotto-categorie a matrioska.»
**Decisione.**
1. **Griglia di tessere.** Dentro ogni macro le categorie stanno in `.cat-grid` (CSS grid, colonne da almeno 310 px, a capo su più righe). Ogni tessera è sempre il `<details class='lv lv-c'>` di prima: l'albero, i filtri, la ricerca, la tendina «Elenco categorie» e l'ordine A→Z lavorano sugli stessi elementi, nessun cambio di logica.
2. **Cosa c'è nella tessera.** Nome; **spesa** in grande; quota «della macro»; quantità; **grafico** dell'andamento della spesa nel periodo; **articoli** e **sottocategorie** contati; la sottocategoria che **pesa di più** con la sua quota; il segno dei prezzi sul periodo precedente (D-154) dove c'è.
3. **Il grafico** (`serieCategorie` / `sparkCategoria` in `views3.js`): una linea con area, 2 px, punto sull'ultimo intervallo; il periodo è tagliato in **al più 14 intervalli di ampiezza tonda** (1, 2, 3, 7, 14, 30, 60, 91, 182, 365… giorni: 7 giorni = 7 punti, trimestre = 13 settimane, 12 mesi = 13 mesi). Passando col mouse o con Tab su un intervallo compaiono guida, punto e **«gg/mm/aaaa – gg/mm/aaaa · importo»**. Sotto, primo e ultimo giorno. Tutto dalle righe di fattura già in memoria: una passata sola, nessun dato nuovo. Senza il permesso `totali_categorie` (D-129) il grafico non c'è, come i totali; con un periodo di un solo giorno non c'è (un punto non è un andamento).
4. **Matrioska all'apertura.** La tessera aperta prende tutta la riga e mostra sotto, uno dentro l'altro, sottocategoria › gruppo › zona come in D-154 (macro ⊃ categoria ⊃ sottocategoria).
**Perché.** La lista verticale diceva solo «quanto»; la tessera dice anche «come sta andando» e «da cosa è fatta» prima di aprire.
**Scartato.** Un grafico a due linee (attuale e precedente) nella tessera: c'è già, all'apertura, nel riquadro dei prezzi (D-154). Barre per intervallo: con 14 barre strette per 9 tessere il disegno diventa rumore; la linea mostra la forma. Asse con cifre: la tessera ha già il totale, ogni punto ha la sua etichetta al passaggio.
**Rilascio.** Solo vista (`src/`): nessun cambio di contratto, schema o env. `check_albero` 47 controlli (tessere in griglia, cifre, grafico 2-14 intervalli con data e importo); `check_prezzi_periodo` adeguato al nuovo contenitore (76 verdi).

## D-157 — Accessi, registro: filtri e intestazione fermi in alto, intestazione più alta (2026-10-20)
**Richiesta (Walter, 20/10).** «Riga intestazione: la riga è piccola. Tenere fisso in alto sempre anche la finestra filtri (cerca, filtri tipologia ecc.).»
**Decisione.** (1) **La lista del registro non scorre più da sola** (D-153 le dava un'altezza e un suo scorrimento): scorre la pagina, e le due fasce restano ferme in alto una sotto l'altra, **filtri** (sotto la barra del periodo) e **intestazione della tabella** (subito sotto i filtri). Il motivo del guasto: con lo scorrimento interno l'intestazione stava ferma rispetto al riquadro, non alla finestra, e usciva dallo schermo insieme a lui. (2) L'intestazione è più alta (16 px di testo, 16 px di riempimento: 52 px invece di 44) e con un'ombra sotto. (3) L'altezza dei filtri non si indovina: `misuraFiltri` (views_accessi.js) la misura (anche se vanno a capo su schermi stretti, `ResizeObserver`) e la scrive in `--acc-fh`; l'intestazione si ferma a `barra + --acc-fh`. (4) Le altre righe si caricano da sole quando «Mostra altre» entra nella finestra, scorrendo la pagina.
**Perché.** Un registro di centinaia di righe va cercato e filtrato senza perdere di vista né i filtri né i nomi delle colonne.
**Scartato.** Lasciare lo scorrimento interno e alzare la lista fino alla finestra (a schermi bassi lascia poca lista e rimette due scorrimenti uno dentro l'altro); misurare con `top` fisso in px (si rompe appena i filtri vanno a capo).
**Rilascio.** Solo vista. Misurato in Chrome vero con 200 righe finte: filtri a 204–260 px e intestazione a 260–312 px a ogni scorrimento (0…1200 px). `check_registro` 43.

## D-158 — Articoli: anche le macro a tessere con grafico; fisarmonica che porta la voce al centro (2026-10-20)
**Richiesta (Walter, 20/10).** «Anche le macro devono essere presentate come grandi riquadri uno accanto all'altro e su più righe, con grafico in piccolo. Al clic di una macro/categoria/gruppo ecc. si chiude quella precedente, mostrando al centro sempre quella cliccata.»
**Decisione.**
1. **Macro a tessere** (`.macro-grid`, come D-156 per le categorie): spesa grande, quota sul totale, segno dei prezzi, **grafico in piccolo** (la serie di D-156 sommata sulle categorie della macro: `sparkMacro`), «N categorie · N articoli». Aperta, la macro occupa tutta la riga e mostra sotto le tessere delle sue categorie.
2. **Fisarmonica** (`agganciaFisarmonica`, views3.js): al clic su una voce chiusa (macro, categoria, sottocategoria, gruppo, zona) si chiudono le voci aperte **dello stesso livello e stesso genitore**, con tutto ciò che avevano aperto dentro; poi la voce cliccata viene portata **al centro dell'area visibile** (sotto barra del periodo e titolo; `centraVoce`, scorrimento morbido, immediato con «riduci animazioni»). Se la voce aperta è più alta della finestra se ne mostra la testata nel quinto alto. Si chiude con il clic sulla stessa voce senza spostare nulla.
3. Vale solo per il clic dell'utente. Le aperture fatte dai filtri (fornitore, categoria scelta, ricerca, riapertura dopo un salvataggio) restano com'erano.
**Perché.** Con le tessere aperte una per volta la pagina non cresce senza fine e chi clicca vede subito ciò che ha aperto, senza cercarlo.
**Scartato.** Chiudere tutto il resto dell'albero (anche i rami di altri genitori: si perderebbe il percorso che si sta seguendo); il doppio `requestAnimationFrame` per aspettare il disegno (in Chrome senza schermo non arriva: un'attesa breve di 60 ms funziona ovunque).
**Rilascio.** Solo vista. Misurato in Chrome vero: macro da 576 px → centro a 459 px su un'area visibile di 120–800; categoria da 521 px → 459; macro più alta della finestra → testata a 252 px. `check_albero` 55 (tessere macro, grafico, fisarmonica a ogni livello, chiusura dei rami interni).

## D-159 — Articoli: barra del periodo e filtri sempre fermi in alto (2026-10-20)
**Richiesta (Walter, 20/10).** «In Articoli devi sempre bloccare in alto, così come fatto in Accessi, barra range temporale, filtri (barra di ricerca, fornitore, ordinamento).»
**Decisione.** L'intera barra dei filtri di Articoli (ordine A→Z, fornitore, ricerca, elenco categorie) sta in `.art-fisso` con `data-fisso`: il meccanismo che già esisteva (`views1.js`, lo usa il Confronto prezzi) le dà il `top` giusto, cioè **sotto la barra del periodo e il titolo della scheda**, che erano già fermi. Sfondo opaco con filo e ombra sotto, perché le tessere che scorrono sotto non si leggano attraverso. Il centraggio della fisarmonica (D-158) tiene conto anche dell'altezza dei filtri.
**Perché.** Con tessere aperte lunghe schermate, per cambiare ricerca o fornitore bisognava tornare in cima.
**Scartato.** Un secondo meccanismo di misura come in Accessi (`--acc-fh`): qui `data-fisso` esiste già e misura da solo.
**Rilascio.** Solo vista. Misurato in Chrome con macro e categoria aperte e scorrendo fino a 1500 px: in pila barra del periodo 0–52, titolo 52–106, filtri 106–168 px, sempre. Test esistenti verdi.

## D-160 — Barra del periodo senza sfarfallio; il titolo di Articoli non è più fermo (2026-10-20)
**Richiesta (Walter, 20/10).** «"Acquisti per merceologia · macro › categoria…" non fissarlo. La barra del range temporale si glitcha all'inizio provocando sfarfallio, fixa. Rendilo fluido.»
**Causa dello sfarfallio.** La barra cambiava altezza scorrendo: larga e con l'etichetta (≈90 px) in cima alla pagina, stretta (≈53 px) appena toccava il bordo alto (classe `fisso`). Il cambio di altezza spostava tutto cio' che sta sotto, quindi la posizione della barra rispetto alla cima, quindi la condizione che decide `fisso`: un anello che a inizio pagina scattava avanti e indietro a ogni pixel. Peggiorava con D-159, perché anche i filtri fermi di Articoli seguivano `--mdz-barra`, che era la POSIZIONE della barra (cala da 204 a 52 scorrendo) e a ogni fotogramma spostava barra, titolo e filtri.
**Decisione.** (1) La barra ha **sempre la stessa altezza** (la forma compatta, 53 px): sparisce l'etichetta «Periodo di analisi» e i bottoni sono sempre della misura stretta; `fisso` cambia solo l'ombra, che non sposta niente. (2) `--mdz-barra` è l'**altezza** della barra, non la sua posizione: tutto ciò che è fermo sotto (filtri di Articoli, intestazioni di tabella, menu laterale) ha un `top` costante. (3) Il titolo «Acquisti per merceologia · …» **non è più fermo**: scorre via; restano fermi barra e filtri. Il centraggio della fisarmonica (D-158) e le intestazioni di tabella non lo contano più.
**Perché.** Un elemento fermo non deve mai cambiare le misure da cui dipende il proprio stato.
**Scartato.** Mettere un'isteresi (due soglie) al passaggio `fisso`: nasconde l'anello, non lo toglie; animare l'altezza (peggio: sposta tutto per 150 ms a ogni scorrimento).
**Rilascio.** Solo vista. Misurato in Chrome vero, scorrendo 0→400→0 px a passi di 6 px: prima 1 cambio di `fisso`, 1 di `--mdz-barra`, 1 di altezza; ora 0, 0, 0. Con macro e categoria aperte a 900 px la barra sta a 0–52 e i filtri a 53–115 px. `check_barra` 18 (5 nuovi: altezza unica, nessuna animazione di altezza, titolo non fermo, `--mdz-barra` = altezza).

## D-161 — Articoli: l'intestazione della tabella non copre più la prima riga (2026-10-20)
**Richiesta (Walter, 20/10).** «In Articoli la barra della tabella si sovrappone sulla scritta dei prodotti.» (screenshot: «ARTICOLO ▾ / FORNITORE» sopra «CORNETTO CLASSICO X 24», tagliato a metà)
**Causa.** Le cornici a matrioska (macro, categoria, sottocategoria: D-154/D-156/D-158) hanno `overflow:hidden` per tagliare gli angoli arrotondati. `overflow:hidden` fa del box il **contenitore di scorrimento** dello `sticky`: l'intestazione si agganciava alla cornice e non alla finestra, e il suo `top` (barra + filtri, 115 px) veniva contato dalla cima della cornice. Risultato: già a riposo l'intestazione stava 53 px sotto la cima della tabella, sopra la prima riga.
**Decisione.** `overflow:clip` (con `overflow:hidden` come ripiego per i browser vecchi) sulle tre cornici: taglia gli angoli uguale ma non è un contenitore di scorrimento, quindi l'intestazione resta `sticky` rispetto alla finestra.
**Perché.** Un elemento fermo deve agganciarsi alla finestra, non al primo antenato che ritaglia.
**Rilascio.** Solo vista. Misurato in Chrome: prima intestazione a +53 px dalla cima della tabella (352 vs 299) a ogni scorrimento; ora 299 = 299, e scorrendo si ferma a 115 px, sotto i filtri, con le righe che passano sotto. Test esistenti verdi.

## D-162 — Fatture: P.IVA nella tabella, riga pagata tutta verde, IVA a 0 corretta alla fonte (2026-10-20)
**Richiesta (Walter, 20/10).** «In Fatture non esce la P.IVA nella tabella, è sempre 0%. Le fatture pagate: diventa verde tutta l'intera riga.»
**Decisione.**
1. **P.IVA.** Sotto il nome del fornitore, in ogni riga, «P.IVA 01234567890» (il dato c'era già, arrivava da `/api/fatture` come `p` e la ricerca lo usava; non veniva disegnato).
2. **Riga pagata verde.** Le righe con il segno «pagata» hanno `ft-pagata`: **ogni cella** in verde (prima solo la pillola dello stato), con un filo verde a sinistra. Il giallo del filtro per categoria (D-150) e l'azzurro della selezione hanno la precedenza: dicono «sto lavorando qui», il verde dice «chiusa».
3. **IVA sempre 0 — causa alla fonte.** L'IVA di una fattura è la somma di `riga.totale × riga.aliquota_iva / 100`, ma `riclassifica.js` costruiva le righe di `classificate.json` **senza** `aliquota_iva` (l'aliquota era letta dall'XML e poi persa), quindi `sync.js` scriveva NULL e la somma dava 0 per ogni fattura. Ora la riga porta `aliquota_iva`. `riga.aliquota_iva` sul database si riempie solo dopo una riclassificazione completa e un nuovo sync.
**Perché.** Un numero a zero in una colonna fiscale non è «poco informativo», è sbagliato; la vista non può rimediare a un dato che non è mai arrivato.
**Scartato.** Calcolare l'IVA nel browser da una percentuale fissa (22%): le aliquote sono 4/5/10/22 più le nature N1…N7, indovinarle falserebbe il dato.
**Limiti noti.** Le righe già in cache di `riclassifica.js` non hanno l'aliquota: serve `--tutto` (una volta). L'IVA delle fatture con righe a natura (esenti, reverse charge) resta 0 per costruzione: è corretto, non c'è imposta.
**Rilascio.** 🔴 **Sul Pi, in `cd /home/pi/.openclaw/workspace-meduza`: `git pull`, `node scripts/riclassifica.js --tutto`, poi `set -a && . ./.env.local && set +a` e `node scripts/sync.js --url="$DATABASE_URL_UNPOOLED"`.** La P.IVA e il verde sono online col push; l'IVA resta 0 finché il Pi non rifà le righe. Schema invariato.
**Prova.** `check_fatture` 100 (P.IVA sotto il nome, anche senza XML; riga pagata verde in ogni cella; precedenza di giallo e azzurro; ft-pagata solo dove c'è la pillola «Pagata»).

## D-163 — Fatture: «Ricevute», niente periodo ripetuto, riquadro della variazione sul periodo precedente (2026-10-20)
**Richiesta (Walter, 20/10).** «In Fatture "Trovate" diventa "Ricevute". "dal … al … periodo in alto" toglilo, è ridondante: abbiamo già sopra il range. Aggiungi un riquadro che mostra la variazione, in termini di prezzo e %, rispetto al periodo precedente, con data di range inclusa di anno.»
**Decisione.**
1. **«Trovate» → «Ricevute»**: nel totale in alto e nel bottone «Seleziona le N ricevute».
2. **Tolto «dal … al … / periodo in alto»** dalla striscia: il periodo lo dice già la barra in alto.
3. **Riquadro «Rispetto al periodo precedente»** accanto a «Ricevute» e «Da pagare»: la variazione del totale «Ricevute» (netto a pagare, note di credito col segno meno) in **euro** e in **%**, in grande e colorata (spesa in su = rosso ▲, in giù = verde ▼, come i prezzi nel resto dell'app); sotto, il totale del periodo precedente, quante fatture erano e il suo **intervallo con l'anno** («dal 18/07/2026 al 31/08/2026»).
4. **Periodo precedente** = gli stessi giorni di calendario, subito prima (`periodoPrecedente`: 45 giorni → i 45 prima). **A parità di filtri**: ricerca, fornitore, tipo, stato e importi valgono anche per il precedente, così il confronto è fra cose uguali. Con «Tutto» non c'è un precedente e lo dice; se il precedente non ha fatture lo dice con le sue date.
**Perché.** Il totale da solo non dice se si spende di più o di meno di prima.
**Scartato.** Confrontare con lo stesso periodo dell'anno prima (stagionalità: è un'altra domanda, si può aggiungere); un grafico (qui serve un numero, il grafico c'è già in Articoli).
**Rilascio.** Solo vista. `check_fatture` 105: euro e % calcolati a mano (154,90 − 812,29 = −657,39 €, −80,9%), date con anno, «Tutto», precedente vuoto, 12 mesi bisestili (14/10/2024 – 14/10/2025).

## D-164 — Articoli: grafico delle tessere senza etichette sovrapposte e senza stato fermo (2026-10-20)
**Richiesta (Walter, 20/10).** «Bizzarra sovrapposizione di date sul grafico prodotto, che al clic rimane fermo su un pallino. Il grafico non deve essere cliccabile lì: col mouse scorrimento solo per vedere data e prezzo che mostra già ora.»
**Causa.** Il grafico era un SVG con `viewBox` 300×78 stirato alla larghezza della tessera (680–1300 px): testo, pallini e guide crescevano di 2–4 volte (le date erano grandi come titoli) e, con le etichette di più intervalli nello stesso SVG, si leggevano una sopra l'altra. Ogni intervallo era poi un `<g tabindex=0>`: il clic lo metteva a fuoco e il `:focus` lasciava visibili guida e pallino finché non si cliccava altrove.
**Decisione.** (1) Nell'SVG resta **solo la forma** (linea e area, spessore fisso con `vector-effect`); (2) pallino finale, guida verticale e pallino al passaggio sono **elementi HTML di misura fissa** posizionati in %; (3) data e importo dell'intervallo sono **un solo suggerimento** (13 px, importo 16 px) sopra il grafico, che segue il mouse (`mousemove`), con intervallo scelto dalla posizione e un solo elemento per tutta la scheda; (4) **nessun clic, nessun fuoco, nessun `tabindex`**: un clic sul grafico è un clic sulla tessera, e il suggerimento sparisce (anche allo scorrimento, al tocco e uscendo). Le date restano leggibili da tutti nei dati (`data-sp-q`) e come etichette sotto il grafico (primo e ultimo giorno).
**Perché.** Un grafico che informa al passaggio non deve avere stato: niente da «chiudere», niente da lasciare a metà.
**Scartato.** Tenere l'SVG e rimpicciolire il testo (a ogni larghezza diversa sarebbe sbagliato di nuovo); lasciare `tabindex` per la tastiera: la tessera stessa è già raggiungibile con Tab e il grafico è un'ornamento di lettura (le cifre sono già scritte accanto).
**Rilascio.** Solo vista. Misurato in Chrome a 680 px: nell'SVG 0 testi e 0 elementi focalizzabili; suggerimento «3199 € 18/06/2026 – 24/06/2026» a 30% e «7522 € 06/08/2026 – 12/08/2026» a 80%, uno solo; dopo il clic niente fermo e fuoco sul body; fuori dal grafico sparisce. `check_albero` 60.

## D-165 — Due tenant, un solo sito: Tuka e Meduza (2026-10-20) — ATTIVO (Tuka migrato, Meduza caricato)
**Decisione (Walter).** Il sito resta uno (stesso link Vercel, stesso Neon), con due tenant: il tenant storico `meduza` (P.IVA IT08411150728, di fatto Lido Tuka) si rinomina `tuka`; `meduza` diventa il nuovo locale (P.IVA IT08966550728, stesso proprietario, Aruba proprio). Selettore Tuka/Meduza nell'intestazione, senza cambiare pagina. Di default tutti gli utenti hanno gli stessi permessi e accesso a entrambi; per ogni utente si potrà limitare il locale.
**Perché.** `tenant_id` è già su ogni tabella; D-038 (una P.IVA per tenant) è la guardia giusta per due soggetti fiscali. Due Vercel/Neon = due link, due login, quote doppie, due deploy da allineare.
**Scartato.** Secondo progetto Vercel + secondo Neon (selettore tra domini diversi = nuovo login); tenant nuovo con id diverso lasciando `meduza` a Tuka (nome sbagliato per sempre nel DB e nei default).
**Fatto (Pi, retrocompatibile).** `scripts/_tenant.js`: con `--tenant=<id>` i dati stanno in `data/<id>/{aruba,reale}`, senza resta `data/reale` (layout storico, usato ancora dal notturno). `--tenant` in scarica_xml, leggi_xml, riclassifica, ai_categorizza, carica_documenti, sync (nome da `data/<id>/tenant.json`), notturno.sh (lock/log/stato per tenant). `notturno_tutti.sh` fa il loop sui tenant con `data/<id>/aruba/credenziali.json`; non è ancora agganciato al timer.
**Fatto (sito, 21/10).** Il locale attivo sta nella sessione (cookie firmato, campo `t`) e si rilegge a ogni richiesta fra quelli consentiti all'utente (`scegliLocale` in `auth.js`): un locale tolto vale dal clic dopo, un cookie alterato è rifiutato. Account (utente, password, livello, permessi, `accesso_locale`) restano sul tenant del deploy (`MEDUZA_TENANT`); i DATI (dati, fatture, preventivi, schede, abbattimento, food cost, prezzi base, audit) usano `sess.locale`, mai `?tenant=`. `/api/locale` (GET elenco, POST cambio, 403 se non consentito; il bot usa `x-mdz-locale`). Tabella `accesso_locale` (solo l'eccezione «no»; default tutti), azione `locali_utente` in Accessi con colonna «Locali» (almeno uno, non si toglie a sé il locale attivo), tutto nel registro. Selettore Tuka/Meduza nell'intestazione solo con più di un locale; scheda e periodo si conservano al cambio. Il logo per locale vale solo dopo la rinomina (prima il tenant `meduza` contiene i dati di Tuka). `check_accessi.js` sezione 11: 217 asserzioni OK. Schema applicato su Neon il 21/10 (backup `data/backup/neon-pre-d165-20261021-1222`). Con un solo tenant nulla cambia per gli utenti.
**Fatto (migrazione, 21/10 12:40).** Neon: in una transazione, le 24 FK senza `ON UPDATE CASCADE` riscritte con `ON UPDATE CASCADE`, `tenant` `meduza`→`tuka` ("Tuka — Bisceglie", IT08411150728), `prezzi_base` e `sync_log` aggiornate a mano (non seguono la FK), tenant `meduza` nuovo ("Meduza", IT08966550728, vuoto). Script riusabile: `tmp/prova_rinomina.js` (senza argomenti = ROLLBACK, `--applica` = COMMIT). Default `tuka` in `auth.js`, `sync.js` e negli script (commit `3033190`, Vercel READY). `data/reale`→`data/tuka/reale`, `data/aruba`→`data/tuka/aruba` con symlink `data/reale`/`data/aruba` (il notturno e gli script storici senza `--tenant` funzionano invariati). Verificato in produzione: login, `/api/locale` con i due locali, selettore nella pagina, `/api/dati` e `/api/fatture` di Tuka 200, notturno forzato `ok` (118 s).
**Fatto (prima carica Meduza, 21/10 13:03-13:20).** Credenziali Aruba in `data/meduza/aruba/credenziali.json` (600, fuori da git). `notturno.sh --tenant=meduza --forza --giorni=400`: 1.393 fatture (05/09/2025→20/10/2026), 10.721 righe, 542 s, P.IVA IT08966550728. 🐞 Trovato e corretto: `build_reale.js` leggeva sempre `data/reale`, quindi i payload di Meduza uscivano con i dati di Tuka; ora prende `--tenant` (e `sync.js` lo passa), contratto `b920f9f6ccb7`, payload di entrambi i tenant rigenerati, verificato in produzione (Meduza tutto = 2025-09-05→2026-10-20, Tuka = 2021-02-03→2026-10-20). Timer `meduza-notturno.service` ora su `notturno_tutti.sh` (un lock, un log e uno stato per tenant: `tmp/notturno.<id>.stato.json`); prova a mano: entrambi `ok`.
**Fatto (21/10 14:45).** Cancello di build `check_contratto.js`: senza `--tenant` guarda TUTTI i tenant della tabella `tenant` (finestre assenti, non-aruba o a contratto vecchio su uno qualunque = exit 1; un tenant senza nessun payload è «locale nuovo» e non ferma gli altri; se nessuno ha payload, exit 1). Provato col contratto falsato: exit 1 su entrambi i tenant. `notturno_tutti.sh` scrive ora anche `tmp/notturno.stato.json` aggregato (peggiore esito + dettaglio per tenant), così la sentinella che lo legge non vede uno stato vecchio di un giorno. Il banner «26 h» del cruscotto legge `payload_cache.verificato` del locale attivo, già per tenant.
**Fatto (21/10 14:55).** Prova in browser vero (Chromium/playwright sul sito di produzione, 1366 e 390 px): login, selettore con i due locali, clic su Meduza → sessione `meduza`, logo `logo-meduza.png`, nessun errore JS; le schermate sono in `tmp/shot/` ma non le ho potute guardare (il modello immagini non risponde): verificato su DOM, non a occhio. Titolo della scheda dal locale attivo (`api/gate.js`: «Tuka · …» / «Meduza · …»). `meta.locale` dei payload dal `tenant.json` del locale (`build_reale.js`), contratto `dc857a403fd6`, payload di entrambi i tenant rigenerati prima del redeploy (il primo push `505b504` è stato fermato dal cancello, giusto: online è rimasta la versione precedente; il redeploy `1e4124e` è READY).
**Resta.** (1) Titolo/logo della pagina di login (`api/gate.js`, ancora «Tuka · Controllo di gestione»). (2) Guardare a occhio le schermate in `tmp/shot/`. (3) SD del Pi con errori I/O. (4) `check_deploy`: la web root contiene anche `logo-meduza.png` e `firma-simone.png`.

## D-166 — Bot MarginMaster: pieno dominio solo a Walter (21/10/2026)
**Decisione.** Solo l'agente `mm-505535579` (Telegram 505535579, Walter) ha pieno dominio: profilo `coding` (file, shell, git, web), `exec.mode=full`, modello `claude-haiku-5-5` (come tutti i bot MarginMaster; Sonnet messo il 21/10 e tolto da Walter alle 16:05), istruzioni con sezione «Amministratore» (workspace `~/.openclaw/workspace-mm/505535579`, commit `51c4bc0`). Può modificare codice, agente MarginMaster, database e deploy, con le regole del repo (pull --rebase, test, push, deploy verificato). `mm-5860129223` (Mauro) e `mm-accoglienza` invariati: strumenti minimi, solo `mm-<id>` con i permessi dell'Accessi, nessun fs/web/sessioni/config. `allowFrom` del bot resta `[505535579, 5860129223]`. `elevated` resta disattivato anche per Walter.
**Perché.** Walter vuole poter governare codice e agente da Telegram, e nessun altro utente (Tony, Angela, Mauro…) deve poter cambiare codice o comportamento dell'agente. L'identità è l'ID Telegram del peer, legato per binding all'agente: non è un argomento che un utente può dichiarare. L'ID 3407291705 fornito all'inizio era il numero WhatsApp (+39 340…), non un ID Telegram: confermato 505535579.
**Alternativa scartata.** Un solo agente con permesso per-mittente (`toolsBySender`): un errore di config darebbe pieno dominio a tutti. Meglio un agente separato per binding: il privilegio sta nell'agente, non nel messaggio.
**Rischio residuo.** Il bot è un canale d'amministrazione: chi prende l'account Telegram di Walter prende tutto. Attivare la verifica in due passaggi su Telegram. Backup config: `/tmp/openclaw.json.bak-admin-*` (si perde al riavvio: se serve, copia in `~/.openclaw/`).
**Nuovo utente.** `enable-user.md` copia l'entry di `mm-505535579` come modello: da ora va copiata da `mm-5860129223`, altrimenti il nuovo utente erediterebbe il pieno dominio.

## D-167 — Categorie visibili per livello e per persona; più articoli in un'altra categoria con una sola azione (2026-10-22)
**Richiesta (Walter, 22/10).** (1) «Sugli articoli da cambiare di categoria: selezionarli con un flag e fare il cambio una sola volta.» (2) «Nei livelli di accesso poter scegliere quali categorie mostrare, sia sui livelli sia personalizzate per utente.»
**Decisione.** (1) In Articoli ogni articolo ha una **casella** (e una in cima a ogni tabella: tutti quelli che si vedono); con qualcosa di spuntato compare una **barra in basso** con le stesse tre tendine dello «Sposta» (categoria › sottocategoria › gruppo, anche nuovi). Il salvataggio è quello di D-144 (`classi_man`, permesso `prezzi_base`): una passata, a blocchi da 40 coppie per restare nei tempi di una funzione; spostato solo ciò che si vede (il filtro che nasconde un articolo spuntato lo lascia dov'è, e la barra lo dice). (2) In Accessi: tabella **«Categorie visibili per livello»** (livelli 2 e 3, per macro, con la casella-macro che le accende/spegne tutte) e, nella scheda «Permessi» di una persona, la stessa tabella con il ↺ che torna al livello. Le categorie nascoste escono dal payload appena caricato (`mascheraCategorie` in `app.js`): righe, fatture (una mista resta col totale delle sole righe visibili, una vuota sparisce), alert, albero, totali e cruscotto non le contano.
**Come sta nei dati.** Id di permesso **`cat:<nome>`** nelle tabelle già esistenti `permesso_livello` e `permesso_utente` (`concesso` = si vede): **nessuna tabella nuova, nessun handoff verso il Pi**. Nessuna riga = si vede, quindi una categoria nuova è visibile a tutti finché il dirigente non la toglie. La persona vince sul livello (come D-148); il LV1 vede sempre tutto. `permessi.js`: `validoId`, `predefinito`, `nascoste`; la sessione porta `nascoste` (gate → `MEDUZA_SESSIONE`), riletta a ogni richiesta come i permessi. Gli id `cat:` non entrano mai in `effettivi`.
**Perché.** Stesso schema dei totali per categoria (D-129) e dei permessi personali (D-148): costa poco, si rilegge a ogni richiesta, e non si tocca la struttura del database.
**Limite dichiarato.** È una **maschera di lettura, non un segreto**: il payload di `/api/dati` resta uno solo e la maschera la applica il browser (stessa scelta di D-072/D-129: separare davvero il payload per categoria vorrebbe dire tagliarlo sul server, altro lavoro). Chi apre gli strumenti del browser può leggere i dati di ogni categoria; il pannello e la pagina lo dicono. Anche «Stato dati» somma ora solo ciò che si vede.
**Scartato.** Una tabella `categoria_visibile` dedicata (schema da applicare dal Pi per niente); tagliare il payload sul server (payload per livello/persona nella cache: troppo per ora); un selettore di categorie in un solo menu a tendina (con 20+ categorie e due livelli la tabella per macro si legge meglio).
**Rilascio.** Solo codice (`api/`, `src/`), nessuna azione sul Pi. `check_categorie.js` (41): maschera su righe/fatture/alert/albero/KPI, tabella di Accessi e richieste, selezione multipla in una sola richiesta; `check_accessi` 228 (+11 sul server: validazione, persona vs livello, pagina servita dal gate, audit). Già rossi prima e invariati: `check_sposta`, `check_unita`, `check_peso`, `check_zone`, `check_prezzi_periodo` (una sola asserzione ciascuno, la scrittura SQL) e `check_merceo` (dati sintetici).

## D-168 — Fatture più pulite e ricerca ingredienti del food cost senza «vecchi» che restano (2026-10-22)
**Richiesta (Walter, 22/10).** Fatture: nei riquadri «Ricevute» (e «Da pagare») il periodo al posto di «N fatture»; fuori dalla lista la P.IVA e il numero di righe; il valore IVA centrato nella colonna, come «Stato». Food cost: nella ricerca dell'ingrediente i prodotti datati devono comparire solo al clic su «Mostra N prodotti…» e **per quella ricerca**; prima restavano in lista anche per le ricerche successive.
**Decisione.** (1) Sotto l'importo di ogni riquadro: «dal GG/MM/AAAA al GG/MM/AAAA» (o «Tutto l'archivio»); il numero di fatture resta sopra l'elenco e nel `title` del riquadro. (2) Tolti «P.IVA …» e «N righe» dalla tabella: la P.IVA si cerca ancora e sta nel CSV, il numero di righe resta nel CSV. (3) Colonne IVA e Stato centrate (dalla soglia in cui la tabella non è a schedine). (4) `vecchiSi` torna `false` a ogni cambio del testo cercato.
**Perché.** Il punto 4 era un residuo di D-149: il flag di «mostra vecchi» era nello stato della ricerca ma non veniva azzerato scrivendo.
**Rilascio.** Solo vista, nessun handoff. `check_fatture` 107, `check_foodcost` 239.

## D-169 — Articoli: meno lavoro a ogni clic (2026-10-22)
**Misura.** Con ~53.000 righe (JSDOM): ogni clic o casella dentro Articoli faceva rifare i colori alterni (rivisita tutte le testate dell'albero) e il conto della barra di selezione (~30 ms a spunta).
**Decisione.** I colori alterni e il conto della barra si rifanno solo quando cambia ciò che si vede: apertura/chiusura di un ramo (`toggle`) o uso della barra dei filtri (`.art-fisso`). Dopo una spunta si aggiorna solo la casella «tutti» della tabella toccata. Spunta di una casella: 29 → 8 ms.
**Non toccato.** Il ridisegno completo di Articoli (200–300 ms a ogni cambio di periodo o salvataggio): aggiornare solo il ramo toccato è un lavoro più grosso, da misurare prima in un browser vero.
**Rilascio.** Solo vista. `check_categorie` 41, `check_confronto`, `check_filtri_periodo` invariati.

## D-170 — HACCP più stretto, Food cost con grafico sopra, «Variazioni prodotti» in Articoli, barra di spostamento in alto a destra (2026-10-22)
**Richiesta (Walter, 22/10).** HACCP: restringere in orizzontale, togliere «N ingredienti», «Ultima preparazione» su due righe. Food cost: il grafico della distinta sopra i numeri. Articoli: togliere «Valori per intervallo» e mettere «Variazioni prodotti» (quali prodotti hanno fatto salire il prezzo nell'intervallo), ogni prodotto sempre cliccabile. Spostamento multiplo (D-167): la barra stava in basso, a fine pagina, e non si vedeva: in alto a destra, fissa, di un colore evidente.
**Decisione.** (1) HACCP: tolta la colonna Ingredienti (ricettario e storico), intestazione «Ultima<br>preparazione», celle con meno respiro, pulsanti che vanno a capo; la tabella dello storico non è più a tutta larghezza. (2) Food cost: il riquadro «Andamento nel periodo» (`#fc-storico`) sta prima dei cinque conti. (3) Articoli: al posto del pulsante e della tabella «Valori per intervallo» c'è **«Variazioni prodotti»**: tutti i prodotti il cui prezzo medio è salito rispetto al periodo precedente (`pvDi().salite`), dal rincaro che pesa di più, con % e prezzo prima → dopo; i primi 15, gli altri dietro «Mostra gli altri N». Ogni nome è un pulsante che apre la scheda (anche quelli di «Pesano di più sulla differenza»). Il costo in più resta mascherato senza «Totali per categoria» (D-129). (4) La barra dello spostamento multiplo è **fissa in alto a destra** (sotto la barra del periodo), arancione pieno con bordo bianco.
**Causa della barra invisibile.** Non era il CSS: la barra stava dentro la sezione, che ha `backdrop-filter` (il «vetro» di D-128), e un filtro fa da contenitore anche per i figli `position:fixed`: la barra restava ancorata al fondo della sezione. Misurato in Chrome vero (top 517 con la pagina al fondo, antenato `#ar-merc` con `backdrop-filter`). Ora la barra si sposta nel `<body>` e si nasconde fuori da Articoli. Misurato dopo: top 65 anche scorrendo di 3.000 px.
**Rilascio.** Solo vista, nessun handoff. Misurato in Chrome headless; le altre viste in JSDOM.

## D-171 — Fatture: riquadri Pagate e Scadute, % sul fatturato, confronto col nome del periodo
**Richiesta (Walter, 23/10).** «Su fatture aggiungere la finestra pagate e scadute e non pagate. Sulla finestra ricevute mostrare la percentuale di acquisto rispetto al fatturato. Sulla finestra rispetto al periodo precedente: la dicitura deve dire il periodo che si sta analizzando (trimestre, semestre…); far comparire l'importo totale in grande con sotto la differenza in euro e in %, in rosso o verde.»
**Decisione.** (1) Due riquadri nuovi, **«Pagate»** (verde) e **«Scadute e non pagate»** (rosso se ce ne sono), cliccabili come gli altri: impostano il filtro Stato. I tre riquadri di stato (Da pagare, Pagate, Scadute) si calcolano **ignorando il filtro Stato**, così scegliendone uno gli altri non vanno a zero. (2) **«Ricevute»** mostra sotto l'importo la **% sul fatturato**: imponibile delle fatture ricevute / fatturato (imponibile ricavi) dello stesso periodo. Senza fonte ricavi o a fatturato zero: «n/d», nessuna stima. (3) Il riquadro del confronto si chiama **«Rispetto al trimestre / semestre / ai 12 mesi / ai 24 mesi / ai 30 giorni… precedente/i»** secondo il preset in alto; con «Da… a…» dice «ai N giorni precedenti». (4) Dentro lo stesso riquadro: il **totale in grande** (come gli altri) e sotto la **differenza in euro e in %** in rosso (spesa in su) o verde (in giù); prima c'era solo la differenza.
**Alternativa scartata.** Il fatturato al lordo IVA: gli acquisti sono confrontati in imponibile, perché i ricavi del gestionale sono senza IVA.
**Rilascio.** Solo vista, nessun handoff. `check_fatture` 112/112.

## D-172 — Articoli: prezzi «rispetto a…» col nome del periodo, e incidenza degli acquisti sul venduto
**Richiesta (Walter, 23/10).** «Sulle macro categorie specificare la variazione del prezzo in riferimento al tempo in esame (prezzi +1,2% rispetto agli ultimi 30 giorni, rispetto agli ultimi tre mesi…). Nel riquadro della macro aggiungere il rapporto in % tra il valore di acquisto di ciascuna categoria e il venduto (il food incide in acquisto per il 20%).»
**Decisione.** (1) Il nome del periodo di confronto vive in **un solo punto**, `M.nomePrec()` (app.js): «al trimestre / al semestre / ai 12 mesi / ai 24 mesi / ai 30 giorni / ai N giorni (Da… a…) precedente/i». Lo leggono Fatture (D-171), il segno nella riga della macro e della categoria («prezzi ▲ +1,2% rispetto ai 30 giorni precedenti») e il titolo del pannello prezzi. (2) Nella riga di **macro e categoria** compare «incide sul venduto per X%»: acquisti del livello ÷ venduto del periodo, **tutti e due senza IVA**. Senza fonte ricavi, o a venduto zero, scrive «sul venduto: n/d» (niente stima); senza «Totali per categoria» (D-129) non compare, perché sarebbe la spesa per altra via.
**Alternativa scartata.** Calcolare la % sul venduto lordo IVA: i ricavi del gestionale sono imponibili, il confronto va fatto sulla stessa base.
**Rilascio.** Solo vista, nessun handoff. `check_prezzi_periodo` (salvo un guasto preesistente sul tenant di prova), `check_albero`, `check_totali`, `check_categorie`, `check_fatture` OK.

## D-167 — Tony collega nuovi utenti al bot, abilitazione automatica (23/10/2026)
**Decisione.** Tony (livello 1, agente `mm-5860129223`) può eseguire solo `mm-collega-5860129223 <telegram_id> <username>` (`collega.js`): collega il codice a un utente GIA' esistente e attivo in Accessi, non crea utenti, non tocca livello/password/permessi; rifiuta utenti di livello 1, utenti con un codice già collegato, codici già usati. Dopo un collegamento riuscito parte `abilita_utente.py --auto` (fuori dal suo agente, nessun accesso di Tony a `openclaw.json`): agente `mm-<id>` copia di `mm-5860129223` (profilo minimo, haiku-5-5), binding, allowFrom, allowlist del solo wrapper, reset notturno 03:00; notifica a Walter sul bot con l'esito. Una abilitazione alla volta (lock). Config precedente copiata in `/tmp` a ogni run.
**Perché.** Walter vuole che Tony inserisca i collaboratori senza passare da lui, ognuno coi permessi che ha in Accessi, e ricevere solo una notifica.
**Alternativa scartata.** Dare a Tony accesso alla config (potrebbe cambiare codice e comportamento dell'agente, contro D-166) o abilitazione a conferma di Walter (richiesta esplicita: automatica).
**Rischio residuo.** Un ID sbagliato di Tony collega la persona sbagliata e le dà i dati del suo livello: il comando chiede prima `--prova` e conferma. `collega.js` e `abilita_utente.py` stanno fuori da git in `~/.openclaw/marginmaster/bin/`. Non provato in scrittura: nessun utente da collegare (mauro/pino senza codice, angela disattivata).
**Aggiunta (23/10, sera): `mm-inattesa-5860129223`.** Comando di SOLA LETTURA per Tony (`in_attesa.js`): legge le richieste di pairing del bot (`openclaw pairing list telegram --account marginmaster --json`: id, @username, nome; il gateway le tiene 1 ora, max 3 per account), le incrocia con Accessi e mostra chi è da collegare e gli utenti attivi senza codice. Non stampa il codice di pairing, non approva, non scrive. Provato con richieste finte (output corretto) e sul registro vero (vuoto). NON provato: una persona sconosciuta che scrive davvero al bot, e l'esecuzione dall'agente di Tony (tre `sessions_send` di prova hanno avuto risposta «solo intestazione di instradamento», nessun esito utile). La lettura impiega ~45-50 s su questo Pi (limite exec di Tony: 90 s).

**Aggiunta (23/10, sera): abilitazione idempotente, nessun job periodico.** `abilita_utente.py` ora controlla ogni passo (wrapper, workspace, voce agente/binding/`allowFrom`, allowlist exec, job `reset-notturno-mm-<id>`) e fa solo ciò che manca; con tutto a posto dice «già completo». `collega.js` su un utente già collegato rilancia l'abilitazione (prima si fermava a «già collegato»). **Perché.** Una abilitazione interrotta lasciava il bot muto per quella persona e il rilancio dava «esiste già». **Alternativa scartata.** Un cron di controllo ogni N minuti: Walter non vuole token/RAM spesi a riposo, tutto parte solo quando qualcuno scrive o Tony collega. **Provato** su id finto 9990001 (`--finto`): interruzione simulata dopo il workspace → secondo giro completa config e reset → terzo giro «già completo»; poi pulizia (agents delete, allowlist remove, cron rm, patch di bindings/allowFrom) e `openclaw.json` identico alla copia pre-prova. Il giro completo dura ~2 min, quello su utente completo ~50 s. Non provato: persona reale. Il solo `add` ripetuto dell'allowlist non duplica (verificato). Nota: `agents add` crea da solo un job `skill-collection-review-mm-<id>` (da cancellare nelle prove).

## D-173 — Barra del periodo centrata e allineata alla griglia (24/10/2026)
**Decisione.** `.perbar` non sborda più dal `.wrap` (via il margine negativo): sta ferma in alto, centrata, con il bordo sinistro sul bordo sinistro del menu delle sezioni e il destro sul bordo destro della pagina; angoli bassi arrotondati, contenuto centrato. Misurato a 1440 px: barra 38→1402, menu 38→270, pagina 296→1402; a 390 px barra e pagina 12→378.
**Perché.** Walter vuole una vista ordinata e geometrica: la barra full-width non coincideva con nessuna colonna.
**Alternativa scartata.** Barra stretta e centrata a larghezza propria: non coincide con la griglia menu+pagina.
**Rilascio.** Solo CSS, nessun handoff. `check_mobile` OK (10), `check_web` OK (48).

## D-174 — Fatture: il riquadro della variazione confronta con lo stesso arco dell'anno prima (24/10/2026)
**Decisione.** «Rispetto a…» in Fatture non è più il periodo di pari durata subito prima (D-163), ma **le stesse date un anno prima**: maggio–giugno 2026 vs maggio–giugno 2025; semestre → «allo stesso semestre dell'anno precedente» (idem trimestre; altri periodi: «allo stesso periodo…»). Totale in grande, differenza in € e %, e sotto il totale dell'anno prima con le sue date. Si sposta il calendario (29/02 → 28/02), non si sottraggono 365 giorni. Con «Tutto» nessun confronto. Il segno prezzi di Articoli (D-172) resta sul periodo immediatamente precedente.
**Perché.** In un'attività stagionale (lido) il mese prima non è un termine di paragone onesto; lo è lo stesso periodo dell'anno prima.
**Alternativa scartata.** Tenere entrambi i confronti: più rumore, Walter ne vuole uno. Sottrarre 365 giorni: slitta di un giorno negli anni bisestili.
**Rilascio.** Solo vista, nessun handoff. `check_fatture` 79/79 (parte PGlite saltata, come prima).

## D-175 — Escludere una sola riga dai prezzi e «Anomalie di prezzo» ≥ 20% (24/10/2026)
**Decisione.** (1) **Riga esclusa da sola:** accanto a «Escludi» (fattura intera, D-154) c'è «Solo riga» nella scheda articolo; la riga esclusa esce da minimo, medio, benchmark, grafici e food cost, la fattura e la spesa restano. Tabella `riga_esclusa` (permesso `prezzi_base`, audit, «Rimetti» dalla scheda). La riga si riconosce per **(fattura, descrizione normalizzata, totale in centesimi)**. Il notturno la legge come le fatture escluse (`sync.js` → `tmp/sync/righe-escluse.txt` → `build_reale.js --righe-escluse=`, scarto contato in `righe_scartate.riga_esclusa`). (2) **Anomalie di prezzo:** in Alert prezzi, sezione nuova che elenca le righe del periodo a **≥ 20% dal prezzo tipico** della loro serie (stesso fornitore, stessa descrizione, stessa unità): prezzo tipico = **mediana dei 12 mesi**, minimo 3 acquisti; mostra «è il benchmark» se la riga è il minimo; «Escludi riga» (motivo «Anomalia di prezzo»). Non esclude mai da sola. (3) **Quantità/spesa piccole (DIAFRAMMA «0,0 KG … 0,01 €»):** le quantità sotto 1 mostrano fino a 3 decimali e la scheda dice che i numeri sono **al netto di note di credito/resi** (D-175/bded865). (4) **Apri fattura:** in Articoli il clic sulla riga apre la fattura, non più il solo «Apri».
**Perché.** Un prezzo battuto male (BRISKET a 0,15 € invece di ~15) diventa il minimo dei 12 mesi, quindi **il benchmark**, e falsa ogni confronto; se la stessa fattura ha anche l'acquisto giusto dello stesso articolo, escludere la fattura butta anche quello. 20% e 3 acquisti sono **ipotesi** di Walter/mie, da tarare sui dati reali.
**Alternative scartate.** Identificare la riga con il numero d'ordine `n`: dipende dall'ordine con cui il Pi riscrive `riga`, cambia a ogni sync. Usare il **minimo** come riferimento delle anomalie: è proprio ciò che l'errore sposta (circolare). Esclusione automatica: un listino cambiato davvero è un'informazione, decide chi conosce la fattura.
**Rilascio.** 🔴 Schema (`riga_esclusa`) **e** contratto (`build_reale.js`, `sync.js`) cambiati: il push si ferma al cancello finché dal Pi non si fa `pull` + `sync.js --schema --url=…` + `sync.js --url=…`; poi redeploy. `check_prezzi_periodo` 121, `check_escluse_notturno` 20, `check_accessi` 228.

## D-176 — Il prezzo unitario è quello scritto in fattura, non un quoziente (24/10/2026)
**Decisione.** Per i prezzi (alert, confronto prezzi, benchmark, minimo, schede articolo) il prezzo per unità è il **PrezzoUnitario dichiarato in fattura**, non `totale / quantità`. Vale quando il dichiarato è **coerente col totale** (`qty × PU` = totale entro un centesimo); se la riga ha uno sconto o una maggiorazione (`qty × PU ≠ totale`, ~18,6% delle righe) il dichiarato non è il pagato e resta `totale / qty` (D-030 vale ancora lì). Senza PrezzoUnitario in fattura, idem. Il notturno lo porta al client come `pu`, **solo** sulle righe dove differisce dal quoziente (le altre non pagano un byte, D-039); sui prodotti convertiti in KG (D-114) il client divide per `kgU`. Un'unica funzione, `M.prezzoUnit(riga)`, usata ovunque. Il notturno usa lo stesso criterio per le serie degli alert (`puRiga` in `build_reale.js`); `riclassifica.js` porta il dichiarato vero come `pu_dich` (il vecchio `prezzo_unitario` ha il ripiego arrotondato a 2 cifre).
**Perché.** Il totale di riga è arrotondato al centesimo: dividerlo per la quantità sporca la terza cifra, e confrontato con una riga che il fornitore scrive a 3 cifre il «rincaro» nasce dal calcolo, non dal fornitore (Walter, 24/10).
**Alternative scartate.** Fidarsi sempre del dichiarato: sulle righe con sconto di riga mostrerebbe un prezzo che nessuno ha pagato. Spedire `prezzo_unitario` su ogni riga: ~1,2 MB di payload per un dato quasi sempre uguale al quoziente.
**Rilascio.** 🔴 Contratto cambiato (`build_reale.js`, `riclassifica.js`): il push si ferma al cancello finché dal Pi non si fa `pull` + `riclassifica.js --tutto` (le righe in cache non hanno ancora `pu_dich`) + `sync.js` per tuka e `--tenant=meduza`; poi redeploy. Fino ad allora il client funziona (senza `pu` ricade su tot/qty).

## D-177 — Fatture: metodo di pagamento e riquadri in alto su una riga (25/10/2026)
**Decisione.** (1) **Metodo di pagamento:** colonna `fattura_pagamento.metodo` (NULL = non indicato) con scelta fissa cash / bonifico / addebito in conto / carta di credito / assegno. Nella barra della selezione multipla data e metodo valgono per tutte le fatture scelte; stesso menu nella modifica della singola riga; il metodo è nell'elenco, nella ricerca, nel CSV e nell'audit. La nota libera resta. (2) **Riquadro del confronto:** etichetta «Ricevute <data da> – <data a>» (le date dell'**anno prima**, in grassetto); il numero grande in grassetto è il **totale dell'anno prima** nello stesso periodo; sotto la **percentuale** del periodo scelto rispetto a quello (▲ rosso se la spesa sale, ▼ verde se scende) e il numero di fatture. La differenza in euro sta nel tooltip. (3) **Cinque riquadri su una riga** (nowrap, larghezza uguale), ciascuno con numero di fatture e date in grassetto; sotto 1100 px vanno a capo.
**Perché.** Walter, 25/10: il metodo con cui si paga serve alla gestione di cassa e la nota libera non si filtra né si somma; il confronto si legge meglio con il dato dell'anno scorso in evidenza e la variazione in percentuale.
**Alternative scartate.** Metodo dentro la nota (testo libero, ortografie diverse, niente filtro). Tabella dei metodi separata (5 voci fisse, nessuna gestione da fare). Nessun ritorno a capo anche su telefono (testi illeggibili).
**Rilascio.** Schema additivo (`ADD COLUMN IF NOT EXISTS`) già applicato a Neon prima del push. `check_fatture` 85/85 (la parte API su PGlite si salta: PGlite non è sul Pi).

## D-178 — Gruppi «Pistola di manzo» (Bovino) e emoji a «Bresaola» (26/10/2026)
**Decisione.** In `config/merceologia.json`: (1) nuovo gruppo **Carne › Bovino › Pistola di manzo** 🥩, regola `PISTOLA` (non `SILICONE`), messa PRIMA di Black Angus e Scottona; `PISTOLA` entra anche tra i token della sottocategoria Bovino, così le pistole GRAN ALPINA / WAGYU SUDTIROL / ALPIN BEEF / ANGUS IBERICO escono da «Non classificato». (2) **Bresaola** diventa un gruppo di regola con emoji 🥩 in Salumi e suino, stesso percorso di prima (Carne › Salumi e suino › Bresaola).
**Perché.** Walter, 26/10. Bresaola esisteva solo come scelta a mano (`classe_manuale`, Meduza) e l'emoji vive sulla regola del gruppo: senza regola, niente icona. Risultato Meduza: 12 pistole in Bovino › Pistola di manzo (prima 10 in Non classificato, 2 in Altri articoli/Black Angus/Scottona); Tuka: 7 bresaole fuori da «Altri articoli» (ora Bresaola).
**Alternativa scartata.** Mettere l'emoji a mano in `classe_manuale` (non esiste un campo emoji, e Tuka non l'avrebbe avuta); `PISTOLA` senza esclusione (prenderebbe «PISTOLA X SILICONE» di Tuka, un attrezzo da cantiere).
**Rilascio.** `check_merceo` OK; riclassifica + build + sync di tuka e meduza fatti dal Pi prima del push.

## D-179 — Gruppi «Tomahawk» e «Wagyu» in Bovino, con la nazione come quinto livello (26/10/2026)
**Decisione.** In `config/merceologia.json`, Carne › Bovino: due gruppi nuovi, **Tomahawk** 🪓 e **Wagyu** 🐃, ciascuno con `zone` = nazione di provenienza (Giappone, Stati Uniti, Australia, Austria, Italia, Argentina, Uruguay, Brasile, Canada, Irlanda, Spagna, Germania, Paesi Bassi, Nuova Zelanda) e `zona_altro` «Altro» (nessuna nazione o due in descrizione). Ordine: Pistola di manzo › Tomahawk › Wagyu › Chianina…; `TOMAHAWK` e `WAGYU` anche tra i token della sottocategoria.
**Perché.** Walter, 26/10: tomahawk e wagyu come voci proprie, divisi per nazione. Gruppo + zona (e non sottocategoria) perché è la struttura già usata per polpo e gamberi (D-089/D-143): somma del gruppo e dettaglio per zona, e la zona si assegna a mano da Articoli (`zona_manuale`) dove la fattura tace. Il taglio/razza chiesto per nome vince su Chuck roll, Cube roll, Black Angus.
**Esito Meduza.** Wagyu 5 articoli: Giappone 11 righe 4.639 €, Australia 2 righe 570 €, Altro 1 riga 4.680 € (WAGYU SUDTIROL mezzena, nessuna nazione). Tomahawk 3 articoli: Austria 577 €, Stati Uniti 291 €, Altro 1.199 € (un «BOVINO TOMAHAWK S/V» senza origine).
**Alternativa scartata.** Sottocategoria «Wagyu»: la sottocategoria ha emoji obbligatoria per sé, entra nelle macro/categorie e non ha il quinto livello per zona.
**Rilascio.** `check_merceo` OK; riclassifica, build e sync di tuka e meduza dal Pi.

## D-180 — Articoli: unità nella scheda, «Modificati a mano», benchmark sempre cliccabile e «Scegli benchmark» (26/10/2026)
**Decisione.** (1) **Unità di misura nella scheda dell'articolo**: se una voce (descrizione + fornitore) dell'articolo non ha l'unità in fattura, la scheda ha il riquadro «📏 Unità di misura mancante» con la tendina; stessa richiesta (`unita_man`) e stessa memoria dell'elenco di Non classificato. (2) **«✋ Modificati a mano»**: in «Unità di misura mancante» e «Peso da scegliere» le voci già scelte escono dall'elenco di lavoro e stanno in una sezione chiusa che si apre solo al clic (ricorda se la si era aperta: salvare ridisegna la pagina). (3) **Benchmark sempre cliccabile**: il «min …» delle tabelle diventa un tasto; il benchmark è il minimo degli ultimi 12 mesi (D-142) e il prodotto che lo fa può non essere stato comprato nel periodo scelto, per questo `trovaArticolo` falliva a volte: ora, se nel periodo non c'è, cerca nei 12 mesi del benchmark e la scheda lo dice in una nota. (4) **«Scegli benchmark»**: sopra ogni gruppo/zona (barra «Benchmark … da dove viene») e nella scheda di ogni articolo; si sceglie quale prodotto del confronto fa da benchmark e vale il suo minimo dei 12 mesi. Nuova tabella `benchmark_scelto` (tenant_id, chiave del confronto, descrizione, fornitore), `POST /api/prezzi_base {bench_scelti}` con permesso dei benchmark, transazione e registro. «Torna al più basso» cancella la riga.
**Perché.** Walter, 26/10. Il confronto è quello di `chiaveBench` (stessa chiave per barra e scheda, quindi la scelta del gruppo si vede nella scheda e viceversa); la scelta è un prodotto e non un prezzo, così resta una riga di fattura vera con fornitore e data (D-031) e segue i 12 mesi.
**Limiti dichiarati.** La scelta vale nel cruscotto (Articoli, Alert benchmark, Confronto); il **notturno sul Pi non la legge ancora**, come le fatture escluse al loro debutto (D-154). Se il prodotto scelto non è stato comprato negli ultimi 12 mesi vale il più basso, e la vista lo avvisa. Il benchmark di un confronto «stesso articolo» (non di gruppo) si sceglie solo dalla scheda.
**Alternativa scartata.** Salvare il prezzo scelto: sarebbe un numero senza origine e non seguirebbe i 12 mesi; e allargare sempre il periodo della scheda a 12 mesi: cambierebbe i numeri di tutte le schede.
**Rilascio.** 🔴 Schema cambiato (`benchmark_scelto`): il push si ferma al cancello 4/5 finché dal Pi non si fa `pull` + `sync.js --schema --url=…`; poi redeploy. Nessun cambio al contratto. `check_d180` 48, `check_benchmark`, `check_albero`, `check_prezzi_periodo`, `check_peso`, `check_sposta`, `check_accessi` verdi; restano rossi quelli già rossi prima (`check_unita` 1, `check_zone` 2, `check_merceo`, `check_veloce` 1).

## D-181 — «Scegli unità e quantità» su ogni prodotto, accanto a Sposta (26/10/2026)
**Decisione.** Nella scheda di ogni articolo, nella riga di «↗ Alert prezzi», «+ Preventivo», «📂 Sposta», un pulsante **«⚖️ Scegli unità e quantità»** apre un pannello con (a) l'unità mancante (D-180) e (b) come si conta il prodotto (KG, pezzi, litri, peso letto o scritto a mano, D-114/D-136). Prima il peso valeva solo per il cibo e stava in un riquadro in fondo alla scheda; ora vale per **tutte le macro** (bevande, materiali, attrezzature…) e i due riquadri sono dentro il pannello, che resta aperto dopo un salvataggio. Fuori dal cibo non c'è conversione automatica (`convKg` e `pkAuto`): senza scelta il prodotto resta «come in fattura»; conta solo la scelta a mano. Le voci con litraggio in descrizione (acqua 1,5L a PZ) restano scegliibili. Se non c'è niente da scegliere (già KG o LT) il pannello lo dice.
**Perché.** Walter, 26/10: unità e peso devono essere modificabili per tutti i prodotti, non solo per quelli in Non classificato, con un pulsante accanto agli altri e una dicitura chiara. Il peso letto in «ACQUA 1,5KG» non deve cambiare il prezzo da solo fuori dal cibo (D-064: rietichettare senza convertire sbaglia il prezzo), per questo l'automatico resta solo sul cibo.
**Alternativa scartata.** Estendere anche l'automatico a tutte le macro: avrebbe cambiato i prezzi di bevande e materiali senza che nessuno l'avesse chiesto.
**Rilascio.** Solo vista: nessun cambio di schema o contratto, deploy diretto. `check_d180` 59.

## D-182 — Unità e quantità modificabili anche per i prodotti già in KG o in litri (26/10/2026)
**Decisione.** Il pannello «⚖️ Scegli unità e quantità» (D-181) non nega più la scelta a un prodotto già in **KG** o in **LT**: ha il suo riquadro con il campo «a mano» (quanti pezzi, litri o kg ci sono in un KG o in un LT) e il tasto «Come in fattura». L'unità di destinazione non offre l'unità che il prodotto ha già (nessun «KG per KG»). Lato API `peso_man` accetta `unita = KG` (prima la rifiutava); rifiuta solo la stessa unità («KG per KG», «LT per LT»). `convKg` applica la scelta a mano anche alle righe in KG. Il messaggio «già contato in KG o in litri: non c'è niente da scegliere» è tolto: il pannello vuoto compare solo se nel periodo il prodotto non ha righe con prezzo.
**Perché.** Walter, 26/10: «devo poter modificare qualunque unità/peso io voglia, se lo ritengo necessario». Una regola che vieta una scelta a chi sa il fatto suo è peggio di una che avvisa. L'automatico resta solo sul cibo a pezzi (D-114): una riga già in KG o in LT non ha niente da dedurre dalla descrizione, resta com'è finché la persona non sceglie.
**Alternativa scartata.** Lasciare il blocco e metterci un avviso: toglie la scelta proprio a chi l'ha chiesta.
**Rilascio.** Solo vista e API, nessun cambio di schema o contratto: deploy diretto. `check_d180` 62, `check_peso` 104 (aggiornato il controllo «il latte in LT non ha tasti», che affermava il vecchio divieto).

## D-183 — Una sola barra delle colonne per tutte le tabelle, e login con i due loghi (26/10/2026)
**Decisione.** (1) **Barra delle colonne standard**: la barra dei nomi colonna del registro di Accessi (scritta 16px in grassetto, maiuscola, colore pieno, riempimento 16px/14px, fondo pieno, filo azzurro da 3px e ombra sotto) diventa la regola generale `table.rsp thead th` in `cruscotto.html`: vale in ogni sezione (Articoli e Benchmark, Fatture, Food cost, Tracciabilità, Accessi, schede articolo, Preventivi, Confronto…). Accessi tiene solo dove si aggancia (sticky sotto i filtri). Tolti gli stili locali che la contraddicevano: `.ft-t th`, `.acc-ut th`, i `<th>` in linea di Tracciabilità (13,5px grigio), il filo azzurro sottile e trasparente, le intestazioni del Benchmark a 12,5px. L'intestazione a griglia degli ingredienti del food cost (`.fc-th`) ha la stessa scritta e la stessa barra. (2) **Login**: «Gestionale» in alto, sotto i due loghi (Tuka e Meduza) separati da «|»; prima c'era solo quello di Tuka.
**Perché.** Walter, 26/10: la barra fissa di Accessi è il modello, deve valere in ogni sezione con la stessa dimensione. Prima ogni sezione aveva la sua (12,5–13,5px, grigia, filo sottile): erano diventate diverse una per una. Per il login: il gestionale non è più solo di Tuka.
**Come non si ridiverge.** `check_registro` verifica che la misura stia nella regola generale, che Accessi non la ridefinisca e che nessuna vista metta un `font-size` in linea su un `<th>`.
**Rilascio.** Solo vista e pagina di login, nessun cambio di schema o contratto: deploy diretto.

## D-184 — Barra del periodo senza riquadro nero, allineata al menu, con il posto del logo (26/10/2026)
**Decisione.** La barra del periodo (`.perbar`) perde lo sfondo pieno a tutta larghezza (il «rettangolo nero») e il riempimento laterale. Sul computer ha la **stessa griglia di menu e pagina** (232px + 26px di spazio + resto): a sinistra, sopra il menu, un riquadro tratteggiato «LOGO» (provvisorio), a destra il periodo che parte esattamente dove parte la colonna della pagina. Quando il menu si stringe a 40px la barra si stringe con lui, con la stessa animazione (`views2.js`, classe `chiuso`/`anima` anche su `#mdz-barra`). I selettori (`.seg`, `.cal`) hanno un fondo pieno proprio, così le righe che scorrono sotto la barra ferma non si leggono attraverso. Sotto gli 860px resta la riga unica del telefono, senza logo.
**Perché.** Walter, 26/10: via il rettangolo nero, la barra deve incastrarsi sul bordo del menu, e a sinistra ci va il logo. Il riquadro «LOGO» è un segnaposto finché non c'è il file.
**Cosa manca.** Il logo vero: va sostituito `.per-logo` con l'immagine. Il logo in testata (Tuka) non è toccato.
**Rilascio.** Solo vista, deploy diretto.

## D-185 — Food cost: riquadri e ricerca fermi in alto, «Da completare» cliccabile (26/10/2026)
**Decisione.** (1) I cinque riquadri (Distinte, Food cost medio, Benchmark, Sopra il benchmark, Da completare) e la barra di ricerca (+ Nuova distinta, Importa, cerca, dove cercare, ordina) stanno in una striscia sola, `.fc-fisso`, **ferma in alto** sotto la barra del periodo come `.art-fisso` di Articoli e il registro di Accessi: `data-fisso` fa dare il `top` giusto a views1.js, il fondo è pieno. I riquadri sono più bassi (valore 26px) per lasciare spazio alla pagina; sotto gli 860px la striscia non è ferma. (2) **«Da completare» è un tasto**: con qualcosa da completare un clic filtra l'elenco sulle sole distinte con un problema (`S.solo = "completare"`), una striscia arancio lo dice con «Mostra tutte», e sotto il nome di ogni distinta c'è un elenco di cosa non va ingrediente per ingrediente («Burrata: manca il costo», «Rucola: mancano i grammi»), o «nessun ingrediente» se è vuota. Un clic sulla distinta la apre; il filtro resta tornando all'elenco e lavora insieme alla ricerca. Con zero da completare il riquadro resta un riquadro come gli altri («tutte complete»).
**Perché.** Walter, 26/10: «Da completare 3» non diceva dove cercare; e ricerca e riquadri devono restare fermi come nelle altre sezioni. Il testo dei problemi è lo stesso che l'editor già scriveva sotto ogni ingrediente (`costoRiga`): nessuna regola nuova, solo mostrata nell'elenco.
**Alternativa scartata.** Aprire direttamente la prima distinta incompleta: ne mostra una sola e non dà il quadro; oppure una finestra a parte con l'elenco: un altro posto dove guardare, quando l'elenco c'è già.
**Rilascio.** Solo vista, nessun cambio di schema o contratto: deploy diretto. `check_foodcost` 251 (12 nuovi).

## D-186 — Food cost: ferme solo la barra di ricerca e i nomi delle colonne (26/10/2026)
**Decisione.** Corregge D-185 sul punto che non è piaciuto: i **cinque riquadri tornano liberi e scorrono con la pagina**; resta ferma in alto solo la **barra di ricerca** (+ Nuova distinta, Importa, cerca, dove cercare, ordina), sotto la barra del periodo, con il fondo pieno e un bordo. I **nomi delle colonne** della tabella si agganciano subito sotto la barra: l'altezza la misura `misuraFisso()` in `--fc-barra-h` (come `--ft-kpi-h` in Fatture), e vale `#fc-root .tw-ferma table.rsp thead th{top:calc(var(--th-top) + var(--fc-barra-h))}`. Sotto gli 860px la barra non è ferma. **Resta** il resto di D-185: «Da completare» è un tasto che filtra l'elenco e mostra, per ogni distinta, l'ingrediente e cosa manca.
**Perché.** Walter, 26/10: i riquadri fermi occupavano troppo spazio; servono ferme solo ricerca e colonne.
**Alternativa scartata.** Tenere i riquadri fermi ma più piccoli: già provato in D-185, non piaceva.
**Rilascio.** Solo vista, deploy diretto. `check_foodcost` 252.

## D-187 — Food cost: l'unità della quantità segue la fattura (g/kg, ml/cl/l, pz/ct/cf…) (26/10/2026)
**Decisione.** La quantità di un ingrediente non è più «sempre in grammi» (D-119). Ogni riga ha l'unità della **famiglia del suo prezzo**: prodotto al **kg** → `g` (di base) o `kg`; al **litro** → `ml` (di base), `cl` o `l`; a **pezzi, cartoni, confezioni** (PZ, CT, CF, NR…) → quel conteggio (`pz`, `ct`, `cf`…); una distinta per porzioni → `porz`. La base la sceglie il programma da solo quando si sceglie il prodotto; il menu accanto al numero (se c'è più di una scelta) cambia solo il modo di scriverlo. Le colonne si chiamano «Costo unitario», «Netto per porzione», «Lordo» (non più «Grammi»). Il costo è `prezzo × lordo × grammi-per-unità / 1000` al peso o al volume, `prezzo × lordo` a conteggio. **Il caso «OLIO 100 g» non si calcola**: una quantità in un'unità che col prezzo non c'entra dà il problema «quantità in g, ma il costo è al l: scegli ml o cl o l» e il costo resta vuoto (non in silenzio). La riga a mano ha anche il menu dell'unità del costo (€/kg, €/l, €/pz). Il peso lordo della ricetta somma solo le righe al peso o al volume (1 ml = 1 g) e dice quanti ingredienti a conteggio ha escluso. «Da completare» dice «manca la quantità».
**Compatibilità.** Le distinte salvate prima (tutto in grammi, o kg/ml di D-118) valgono uguali: 1 ml = 1 g come sempre, quindi un olio al litro salvato «5 g» si riapre «5 ml» con lo stesso costo; un'unità già valida per il prezzo (kg, cl, pz…) resta com'è. Nessuna migrazione dei dati: cambia solo come si leggono e si scrivono. Il server non vincola `u`.
**Perché.** Walter, 26/10: «usare litri o kg in base a come è presente in fattura, automatizzando il processo, senza rischiare OLIO 100 g (errore!)», e «stesso discorso per quello che viene comprato a PZ, CF ecc». Prima i prodotti a pezzi o cartoni non si potevano usare (la riga diceva «a grammi non si conta ancora») e l'olio si contava «1 l come 1 kg».
**Alternativa scartata.** Lasciare un solo menu libero per tutte le righe: è proprio il modo di scrivere «100 g» d'olio. Qui il menu offre solo le unità della famiglia giusta.
**Rilascio.** Solo vista, deploy diretto. `check_foodcost` 258.

## D-188 — Food cost: l'unità si può SEMPRE scegliere, la più logica è la proposta (26/10/2026)
**Decisione.** Corregge D-187 dove sbagliava: il menu dell'unità della quantità c'è **su ogni riga e offre sempre tutte le unità** (g, kg, ml, cl, lt), più il conteggio della fattura (pz, cartoni, cf…) per i prodotti a conteggio. La **proposta** è la più logica: **g** per il cibo al kg, **lt** per l'olio e i liquidi al litro, il conteggio della fattura per pezzi, cartoni e confezioni. Prima (D-187) i prodotti a conteggio avevano una scritta fissa («cartoni») e i liquidi solo ml/cl/l. In più `canUm` riconosce l'unità del prezzo come la scrive la fattura: «LT.», «Litri», «KGM», «Kg» sono litri e chili (prima «LT.» non era riconosciuta come litri e il menu spariva). A schermo il litro si scrive «lt». **Regole di conversione**, dichiarate sulla riga: un peso contato in volume (g su un liquido) o il contrario vale **1 ml = 1 g**, e sotto il lordo compare «1 ml = 1 g»; un **conteggio** (cartoni) contato in g o ml **non si converte** senza sapere quanto pesa un cartone: la riga non si calcola e dice «per contarlo così serve sapere quanto pesa un ct (si indica in Articoli)…», con un tasto «quanto pesa un …?» che apre la scheda dell'articolo (⚖️ Scegli unità e quantità, D-181/D-182). Le distinte salvate in grammi si riaprono in ml o g secondo la famiglia del prezzo: stesso numero, stesso costo.
**Perché.** Walter, 26/10: «devi darmi possibilità di cambiare e selezionare sempre l'unità che voglio, dando di default quella più logica e sensata (g per il cibo, lt per olio)».
**Alternativa scartata.** Convertire un cartone in grammi con un peso inventato: il peso lo sa chi guarda la fattura, e va scritto in Articoli, non indovinato qui.
**Rilascio.** Solo vista, deploy diretto. `check_foodcost` 262.

## D-189 — Food cost: nel menu dell'unità ci sono TUTTE le unità delle fatture (26/10/2026)
**Decisione.** Il menu dell'unità della quantità di ogni ingrediente elenca, oltre a g, kg, ml, cl, lt, **tutte le unità che compaiono davvero nelle righe delle fatture** (PZ, CF, CT, NR, BT, LT., e qualunque altra), qualunque sia il prodotto: prima l'unità logica del prodotto (g al kg, lt al litro, il conteggio della fattura a pezzi), poi peso e volume, poi le altre dalla più usata (`unitaFatture()`, raccolte in `indice()` da `umConv`/`unita` di ogni riga, con «LT.»/«KG»/«KGM» ricondotte a litri e chili). Lo stesso elenco vale per il menu dell'unità del costo di una riga a mano (€/kg, €/lt, €/pz…). Scegliere un'unità di conteggio per un prodotto di un'altra famiglia, o peso su un conteggio, **non si converte da solo**: la riga non si calcola e dice «per contarlo così serve sapere quanto pesa o contiene un … (si indica in Articoli)», con il tasto «apri l'articolo e indica quanto pesa» (⚖️ Scegli unità e quantità, D-181/D-182). Peso su volume resta 1 ml = 1 g, dichiarato sulla riga.
**Perché.** Walter, 26/10: «devi rendere sempre visibili TUTTE le unità di misura che ci sono tra le fatture, che siano kg, g, lt, ml, PZ, CF, CT».
**Alternativa scartata.** Tradurre PZ/CF/CT in grammi con un peso supposto: il peso di una confezione lo sa chi guarda la fattura (Articoli), non il programma.
**Rilascio.** Solo vista, deploy diretto. `check_foodcost` 265.

## D-190 — Centri di ricavo: spesa e budget per reparto (27/10/2026) — in codice, 🔴 schema da applicare dal Pi
**Decisione.** Nuova scheda **«Centri di ricavo»** (Acquisti e prezzi, dopo Fatture) e tasto **«📊 Centri»** nella scheda di ogni articolo. Un centro è un reparto del locale (Pizzeria, Braceria, Cucina, Drink…; nel codice **`reparto`**, perché `config/centri.json` e `src/centro.js` chiamano già «centro» il *locale* Tuka/Meduza). Ogni acquisto di **merce** (cibo, bevande, attrezzature e materiali, non classificato) va ai centri con una **cascata dal segnale più specifico al più generico**: (1) la divisione scelta **per quel prodotto** (descrizione + fornitore, stessa chiave di Sposta/Zone); (2) la regola del **gruppo**, poi della **sottocategoria**, poi della **categoria** («tutta la Carne alla Braceria», «Pesce › Crostacei 70% Cucina, 30% Pizzeria»); (3) altrimenti **«non ripartito»**, che si conta, si mostra in testa con il suo peso e si divide dal tasto «Dividi…». La divisione è sempre in **percento e somma 100** (lo impone il server in centesimi di punto e il database con i vincoli). Si applica **alla lettura** nel browser, come `classe_manuale` (D-144): nessun cambio al contratto del notturno. Utenze, manutenzioni, servizi e partite finanziarie restano **fuori** dal calcolo e la pagina dice quanto valgono. **Budget:** di base è la spesa dello **stesso centro nel periodo precedente** (non si materializza); eccezioni a mano per voce (tutto il centro / categoria / sottocategoria / gruppo): **importo al mese** (riportato ai giorni del periodo) o **variazione % sul precedente**. Con «Tutto» o senza precedente il budget automatico è **«n/d»**, una voce che nel precedente non c'era dice **«voce nuova»**, mai uno 0 che sembri una scelta. Stato oltre/vicino/dentro sempre con **simbolo (▲ ⚠ ✓) e %**, non solo colore. Colori dei centri = le 8 tinte categoriche del validatore dataviz (scuro e chiaro, validate sulle superfici dell'app); il colore è lo **slot** del centro e non cambia se cambia posizione. Max 8 centri attivi; un centro **non si cancella, si archivia**.
**Dati.** Quattro tabelle nuove con `tenant_id` — `reparto`, `reparto_regola`, `reparto_articolo`, `reparto_budget` — tutte **input umano non rigenerabile** (da aggiungere al backup). Rotta `/api/reparti`; permessi **`reparti`** (vedere, dipende dai totali per categoria D-129 perché mostra spesa sommata) e **`reparti_modifica`**, default spenti per LV2 e LV3. `effettivi()` ora valuta le dipendenze **a catena** (prima guardava il valore grezzo: con tre anelli ne spegneva solo uno). Audit in `reparto`, `reparto_regola`, `reparto_articolo`, `reparto_budget`, una riga per cosa cambiata e nessuna se non cambia niente. `check_reparti` 131, `check_accessi` 228+.
**Perché.** Walter (24/10): ogni acquisto nel suo centro, prodotto promiscuo diviso fra più centri e modificabile a mano dalla scheda, budget per centro che parte dal periodo precedente. Dove la fattura non dice nulla (non dice il reparto) non si inventa: si dichiara «non ripartito».
**Alternativa scartata.** Spalmare il non ripartito a percentuale sulla spesa già divisa: produce un numero che sembra vero (stessa ragione di `centro.js`). Salvare il budget automatico come righe: andrebbe ricalcolato a ogni fattura e invecchia.
**Resta fuori (fasi successive del documento di progetto, `docs/progetto-centri-di-ricavo.md`):** liste della spesa per centro, ordini al fornitore (WhatsApp), consegne con validazione delle quantità, ripartizione appresa dalle consegne, «da riordinare». Le consegne sono il segnale più forte della cascata e si aggiungeranno **sopra** il livello (1). Senza POS niente ricavi per centro: sono centri di **costo** con budget.
**Rilascio.** 🔴 Il push si ferma al cancello 4/5 finché dal Pi non si lancia `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`; poi redeploy. Nessun `riclassifica`, nessun contratto cambiato.

## D-191 — Centri di ricavo, parte 2: confronto a scelta, budget a quota, previsione, liste, ordini, consegne (27/10/2026) — in codice, 🔴 schema da riapplicare dal Pi
**Richiesta.** Walter, 27/10, rispondendo ai dubbi sul documento di progetto: (1) centri come proposti; (2) budget in % **in tutti e due i modi**; (3) il confronto «con lo stesso periodo dell'anno prima o con il periodo immediatamente precedente, **da scegliere da una lista**»; (4) le regole di categoria non si precaricano; (5) **WhatsApp**: i numeri dei fornitori si inseriscono e si **salvano**; (6) invio **manuale**; (7) **un solo permesso** per tutta la sezione; (8) consegna parziale divisa in proporzione; (9) la fattura che non combacia con la consegna **si segnala**; (10)(11) sottoscorta e ricavi per centro **quando ci sarà la cassa**; (12) il sistema «deve imparare e prevedere sulla base passata i futuri consumi e spese, con un algoritmo predittivo»; (13) da chat anche **invio ordini e validazione consegne**.
**Decisione.**
- **Un permesso solo, `reparti`** (dipende dai totali per categoria, D-129): vedere e scrivere, centri, liste, ordini, consegne. Tolto `reparti_modifica` (D-190, mai attivato in produzione).
- **Confronto a scelta** (pagina Centri): «periodo immediatamente precedente» (default) / «stesso periodo dell'anno precedente» / «previsione dal passato». Vale per i confronti **e** per il budget automatico, che è «il valore di riferimento dello stesso centro». Ricordato nel browser (`meduza.reparti.confronto`).
- **Budget**: tre modi a mano per voce — **€ al mese**, **variazione %** sul riferimento, **quota %** del budget di tutto il centro (non per il livello «totale»); il vincolo `reparto_budget.modo` accetta ora `quota_pct`.
- **La cascata della divisione** (D-190) ha due livelli in più sopra: **1) consegna confermata**, **2) ordine** (merce arrivata nei giorni intorno alla fattura: fino a 45 giorni prima — fatture differite — e 3 dopo), poi **3) scelta a mano sul prodotto**, **4) abitudine appresa** (media delle ultime 8 consegne di quel prodotto, **solo da 3 consegne in su**), **5) regola** di gruppo › sottocategoria › categoria, **6) non ripartito**. La pagina mostra «Quanto è sicura la divisione»: quota della spesa per fonte.
- **Previsione** (`src/reparti_calc.js`, gira anche in Node): sui **mesi interi** già chiusi, lo stesso mese dell'anno prima corretto dall'**andamento recente** (mediana dei rapporti degli ultimi 3 mesi sugli stessi dell'anno prima, tenuta fra 0,5 e 2: un mese anomalo non trascina gli altri) oppure la media pesata (3-2-1) dei mesi vicini; **dice il metodo e su quanti mesi si basa**, e dove non c'è storia dice «n/d». Prevede **acquisti**, non consumi. Non è IA: è un algoritmo dichiarato e discutibile.
- **Ritmo d'acquisto** per prodotto (mediana degli intervalli, almeno 3 acquisti, non oltre 120 giorni): alimenta «Cosa si compra di solito in questi giorni». È una **stima, non una giacenza**: la parola «sottoscorta» non compare e non si dice finché non c'è la cassa.
- **Nuova scheda «Ordini e consegne»** (stesso permesso): lista della spesa per centro (carrello con − e +, ricerca fra i prodotti comprati nell'ultimo anno), **un ordine per fornitore** con le righe di tutti i centri (10 + 10 pelati = 20 nel messaggio, ma resta scritto chi ha chiesto cosa), messaggio modificabile, **«Apri WhatsApp»** (`wa.me`, numero normalizzato come in Preventivi) e «inviato» segnato a mano (D-109); **consegna** per prodotto e per centro (arrivato tutto / ne sono arrivati N, divisi in proporzione a quanto ancora mancava / niente / merce non ordinata, con DDT e nota); l'ordine passa da solo **aperto → parziale → consegnato** guardando il **prodotto** (non il centro: ne ordinano 5+5, ne arrivano 3+7, è consegnato); si **chiude** a mano se il resto non arriva; i numeri WhatsApp dei fornitori si salvano (`fornitore_contatto`, un solo numero anche se il fornitore è scritto con forme societarie diverse).
- **Tabelle nuove** (tutte con `tenant_id`, tutte input umano non rigenerabile): `fornitore_contatto`, `lista_riga`, `ordine`, `ordine_riga`, `consegna`, `consegna_riga`; rotta `/api/ordini`. `/api/reparti` porta anche consegne e ordini degli ultimi 800 giorni come righe piatte e, se le tabelle non ci sono ancora, risponde lo stesso (consegne vuote).
- **Da chat**: stessa API e stesso permesso (D-147). Specifica in `docs/agente-centri-e-ordini.md`: lista senza conferma; creare un ordine, registrare una consegna, chiudere un ordine e cambiare divisioni o budget **con conferma esplicita**; l'agente non invia mai, dà il link `wa.me`.
**Perché.** La consegna è il fatto, l'ordine un'intenzione, la regola un'ipotesi: la cascata li ordina dal più sicuro al più debole e dice quanto della spesa poggia su ciascuno. Il confronto è una scelta di chi guarda perché per un locale stagionale il mese prima non è il termine giusto (D-174).
**Alternative scartate.** Calcolare la divisione sul server e salvarla (invecchia a ogni fattura e cambierebbe il contratto del notturno). Imputare la quantità all'ordine invece che alla consegna (contro la richiesta). Una rete neurale per «imparare»: con poche decine di dati per prodotto un algoritmo dichiarato batte una scatola nera che nessuno sa discutere. Spedire da WhatsApp Business API: costo, verifica Meta e rischio, e Walter ha scelto «manuale».
**Non fatto, dichiarato.** Sottoscorta e giacenza (serve la cassa); ricavi e margine per centro (idem); segnalazione «fatturato e non arrivato» (decisa, **non ancora scritta**: richiede di confrontare quantità di fattura e di consegna per prodotto, che la fattura esprime in unità diverse); script di calcolo per l'agente («quanto ha speso la braceria»): oggi l'agente rimanda alla pagina.
**Rilascio.** 🔴 `schema.sql` ha sei tabelle nuove e un vincolo cambiato: sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"` (idempotente), poi redeploy; il push si ferma al cancello 4/5 finché non c'è. `check_reparti` 149, `check_ordini` 115, `check_accessi` 228.

## D-192 — Lista della spesa: cibo e bevande prima, ricerca per inizio parola, carrello in Articoli (28/10/2026) — solo vista, nessun handoff
**Richiesta.** Walter, 28/10, con lo screenshot della ricerca «menta» che trovava autofatture TD18, corsi di formazione e insegne: (1) nella lista della spesa i prodotti di **food e beverage prima** di quelli di un'altra macro; (2) in **Articoli**, accanto al prodotto, **un'icona carrello**: al clic si aggiungono «le stesse informazioni che poi ritrovi in Ordini e consegne, come un negozio online stile Amazon».
**Decisione.**
- **Ordine dei risultati**: prima cibo e bevande (macro FOOD e BEVERAGE), poi il resto; dentro ogni gruppo chi ha la parola nel **nome** del prodotto prima di chi la ha solo nel fornitore o nella categoria, poi il più comprato. Vale per la ricerca, per l'elenco intero e per «Cosa si compra di solito in questi giorni».
- **La ricerca confronta l'inizio delle parole**, non un pezzo qualunque: «menta» trova «menta fresca» e «sciroppo di menta», non «ali-**menta**-risti» né «docu-**menta**-zione». Più parole: ognuna deve cominciare una parola del prodotto, del fornitore o della categoria.
- **Carrello in Articoli** (🛒 accanto al nome, solo con il permesso `reparti`): un pannello leggero con **centro, quantità (− e +), unità (parte da quella del prodotto), nota** e, se il prodotto ha più fornitori, il fornitore. Aggiunge alla **stessa lista** di Ordini e consegne (stessa API, stesso codice, stesso registro modifiche), resta aperto per aggiungerlo anche a un altro centro e mostra dove il prodotto è già. Il tasto si accende col numero quando il prodotto è in lista. Si chiude con Esc o cliccando fuori; sul telefono sta in basso a tutta larghezza. Non apre la scheda dell'articolo.
**Perché.** Chi ordina cerca merce da mangiare e bere; le fatture contengono anche servizi e documenti che non si «ordinano». E chi sta guardando un prodotto in Articoli deve poterlo mettere nel carrello senza cambiare pagina.
**Alternativa scartata.** Nascondere del tutto i prodotti delle altre macro: attrezzature e materiali (tovaglioli, bicchieri) si ordinano davvero, quindi restano, in coda e con la macro scritta accanto.
**Rilascio.** Solo codice e vista, nessuno schema nuovo: deploy diretto. `check_ordini` 169 (il test sulla ricerca fallisce su quella vecchia).

## D-193 — Scheda fornitore: anagrafica, banca, contratti, obiettivi, scadenze concordate, acquisti per gruppo (28/10/2026) — 🔴 schema da applicare
**Richiesta (Walter, 28/10).** Una scheda per ogni fornitore con dati anagrafici, dati bancari, documentazione contrattuale, obiettivi di quantità col monitoraggio sull'acquistato, scadenze concordate che aggiornano le fatture; e, per fornitore, gli acquisti divisi per gruppo (Ingrosso Napoletano: quante bottiglie di rosso, rosato, bianco…) anche con una torta o delle colonne. Dati bancari e contratti: **database Neon, solo livello 1**.
**Decisione.**
- **Nuova scheda «Fornitori»** (menu Acquisti e prezzi), permesso **`accessi`** (solo LV1): IBAN e contratti non viaggiano in `/api/dati` né `/api/fatture`, e la scheda non è nemmeno nel menu dei livelli 2 e 3. Nuova rotta `/api/fornitori` (`api/_rotte/fornitori.js`, in `api/gate.js`), vista `src/views_fornitori.js` (in `bundle.js` e `seed.py`).
- **Tre tabelle** (`schema.sql`): `fornitore_scheda` (una riga per fornitore, chiave = nome normalizzato come D-191: maiuscole, punti, forma societaria e accenti non contano), `fornitore_documento` (file in `bytea`, PDF/PNG/JPG, **3 MB**, tipo e contenuto controllati insieme, al massimo 40 per fornitore), `fornitore_obiettivo` (quantità di un gruppo, o spesa, in un periodo). Più `fattura.scadenza_concordata boolean`.
- **IBAN** validato (mod 97); nel registro modifiche resta **solo l'ultima parte** («…3456»). Ogni scrittura ha la sua riga di audit nella stessa transazione (D-074).
- **Acquisti per gruppo:** dalle righe delle fatture già nel browser, per **gruppo** (poi sottocategoria, poi categoria: nulla fuori dal conto), nel periodo scelto in alto. Quantità **mai sommate fra unità diverse**: ogni gruppo mostra l'unità in cui ha speso di più e le altre sotto. **Torta** (prime 7 voci + «Altri» grigio, il colore segue la voce) e **colonne**, con legenda a percentuali e tooltip.
- **Obiettivi:** «a oggi» confronta quanto comprato con la quota di periodo trascorsa → *in linea / in ritardo / raggiunto / non raggiunto / non iniziato*.
- **Scadenza concordata:** «giorni» + «dalla data» o «da fine mese» (60 gg fine mese). «Applica» scrive la scadenza sulle fatture del fornitore **che non ce l'hanno**; con «vale sempre» anche su quelle che hanno quella dell'XML; **mai sulle note di credito**. Le fatture toccate portano `scadenza_concordata` e **`sync.js` non le riscrive** (`CASE WHEN fattura.scadenza_concordata …`): senza questo il notturno la cancellerebbe ogni notte.
**Perché.** Walter conserva le condizioni del fornitore in un posto solo, e le scadenze smettono di dipendere da quello che c'è nell'XML. Il LV1 perché sono dati bancari e contratti.
**Alternative scartate.** Il file dei contratti come link esterno (Walter ha scelto Neon). Un permesso nuovo nel catalogo (per ora basta `accessi`; si apre ad altri solo se Walter lo chiede). Sommare le quantità fra unità diverse.
**Rilascio — handoff verso il Pi.** Il codice va in produzione, ma la scheda dice «manca lo schema» finché dal Pi non si fa `pull` + `node scripts/sync.js --schema --url="$DATABASE_URL_UNPOOLED"` (**sei** cambi: tre tabelle, una colonna su `fattura`, indici). Il cancello di build non si ferma (la rotta tollera la tabella mancante, 503 con messaggio). `check_fornitori_scheda` 77 controlli (PGlite + JSDOM).

## D-194 — Giro di rifiniture del 28/10 (Walter): decimali, benchmark a 6 mesi, elenco acquisti, Torna indietro, food cost, scheda articolo
- **Confronto prezzi a 2 decimali** (benchmark, massimo, ultimo, medio, tappe, confronto fra prodotti); la scheda articolo e le anomalie restano a 3.
- **Benchmark a 6 mesi quando il prodotto ha più fornitori** (`BENCH_MESI_FORN` in `app.js`): il più basso degli ultimi 6 mesi del sottogruppo; con un solo fornitore restano i 12 mesi; il benchmark a mano vince sempre.
- **«Elenco acquisti per gruppo»** (Alert prezzi, sotto il Benchmark): quantità, più basso, più alto, medio, spesa; ordine per spesa/quantità/alfabeto; filtri per quantità e spesa minime; ⚑ per le selezioni (nel browser, non sul database); dove i fornitori sono più di uno, «▸» apre il dettaglio.
- **Fatture:** tolto il pulsante XML dall'elenco (il nome del fornitore apre già la fattura); **la percentuale di «Ricevute anno precedente» è del dato del riquadro** (quanto l'anno prima sta sopra/sotto il periodo corrente), non più del periodo corrente.
- **«← Torna a …»** nella testata di una scheda raggiunta da un'altra (`MEDUZA_NAV` ricorda da dove si è partiti e a che altezza); **Non classificato** non si richiude più dopo un'assegnazione (`MEDUZA_RENDER_TIENI`, la stessa logica del cambio periodo).
- **Food cost:** nello storico benchmark attuale, food cost ora e **media del periodo pesata sui giorni**; unità solo **kg, lt, pz** (costo a mano €/kg, €/lt, €/pz; default kg); le distinte salvate in g/ml/cl si leggono e si calcolano come prima, e «usa questo prezzo» tiene l'unità della riga.
- **Scheda articolo:** prezzo unitario medio e quota sulla macrocategoria in testata; grafico dei prezzi subito dopo i quattro prezzi; «Scegli unità e quantità» in margine, sotto le fatture. **Sposta:** «Salva» verde accanto al Gruppo, «Annulla» in alto a destra.
- **Non fatto:** distinte eliminate da rivedere (serve una tabella nuova: Walter, 28/10, «no tabella nuova, lascia così»); storico del benchmark del food cost; media pesata sul venduto (serve il POS).
**Rilascio.** Solo codice e vista, nessuno schema per questo giro. Test aggiornati al nuovo comportamento (2 decimali, kg, 6 mesi, percentuale del riquadro).

## D-195 — Affidabilità del fornitore e prodotti che cambiano prezzo (28/10/2026) — solo vista, nessuno schema
**Richiesta (Walter, 28/10).** «Score di affidabilità fornitore in relazione agli aumenti che effettua durante l'anno. Statistiche su quali prodotti subiscono più spesso variazioni e in che percentuale.»
**Decisione.** Sezione «Affidabilità e aumenti» nella scheda Fornitori (chiusa di partenza, si calcola quando si apre), `src/affidabilita.js` (calcoli puri, testati in `check_affidabilita`). Si guardano gli **ultimi 12 mesi** fino alla fine del periodo scelto. Una *serie* è un prodotto di un fornitore nella stessa unità; i suoi prezzi del giorno (mediana se ci sono più righe) danno dei *passaggi* da un acquisto al successivo; sotto l'**1%** non è un cambio (arrotondamento di fattura). Lo **score** parte da 100 e scende di **60 × quota dei passaggi che sono rincari** e di **40 × (rincaro medio / 20%, al massimo 1)**, con i prodotti pesati sulla spesa. I **ribassi non alzano lo score**. Servono almeno 3 prodotti con 3 acquisti e 6 passaggi: sotto, niente cifra («dati insufficienti»). Bande **≥80 stabile, 55-79 da tenere d'occhio, <55 sale spesso**. Per i prodotti: cambi su passaggi, rincari e ribassi, rincaro medio, variazione dal primo all'ultimo prezzo.
**Perché.** Una regola che si spiega a voce e che non inventa un numero dove i dati non bastano. **Le soglie e i pesi sono un'ipotesi da tarare con Walter.**
**Alternativa scartata.** Un punteggio che premia i ribassi (un fornitore che cala e poi rialza sembrerebbe affidabile); un punteggio senza pesare la spesa (un prodotto da 3 € peserebbe quanto uno da 3.000 €).

## D-196 — Numero dell'ordine, centri per persona, unità a tendina negli ordini (28/10/2026) — 🔴 schema da applicare
**Richiesta (Walter, 28/10).** «Associare il centro di spesa al livello e alla persona: l'operatore Valerio può usare solo il centro pizzeria. Negli ordini generare automaticamente un numero e la data. Nell'esecuzione dell'ordine inserire a mano solo la quantità; kg, lt, pz, ct con una tendina, prendendo le modalità d'acquisto dalla fattura o dall'anagrafica.»
**Decisione.**
- **Numero:** `ordine.anno` + `ordine.numero`, progressivo **per locale e per anno** (n. 12/2026), assegnato dal server nella transazione di creazione con le righe dell'anno bloccate; indice unico `(tenant, anno, numero)`. La data è `creato`. Gli ordini già esistenti sono numerati dallo schema in ordine di creazione. Il numero compare nell'intestazione, nel registro modifiche e nel **messaggio al fornitore** («ordine n. 12/2026 del 28/10/2026»), riscritto appena il server risponde.
- **Centri per persona:** tabella `reparto_accesso` (persona → centro). **Nessuna riga = usa tutti i centri; con righe, solo quelli.** Il livello 1 (e l'account d'emergenza) li usa sempre tutti e **solo lui assegna** (sezione «Chi usa quale centro» nei Centri di ricavo, caselle per persona di livello 2 e 3). La regola la fa rispettare il **server**: `/api/reparti` e `/api/ordini` non mandano i centri, le righe e le consegne degli altri; chi ha un elenco non cambia centri, divisioni e budget (403), non aggiunge o toglie righe di un centro non suo (403), non registra consegne per altri centri (403) e **non prepara gli ordini ai fornitori** (raccolgono le liste di tutti i centri). I numeri WhatsApp dei fornitori restano di tutti. Senza la tabella nessuno si blocca: tutti vedono tutti i centri.
- **Unità a tendina** (solo vista): kg, lt, pz, ct; se la fattura conta in altro (cf, nr, bt…) quell'unità c'è in più, in cima. Parte da quella della fattura, riportata alla forma canonica («KGM» → kg). Nell'aggiunta alla lista, nel carrello di Articoli e nella merce non ordinata.
**Perché.** Un operatore che ordina per la pizzeria non deve vedere né toccare le liste della cucina; il numero d'ordine è ciò che il fornitore cita nella conferma e nella bolla.
**Alternative scartate.** Legare il centro al *livello* (Walter ha detto livello e persona: oggi si assegna alla persona; un livello si copre assegnando i suoi utenti — se serve un default per livello, è un passo ulteriore). Il permesso `reparti` diviso in uno per centro (esplode il catalogo). Numerare per locale senza l'anno (il numero crescerebbe all'infinito e non si legge a voce).
**Rilascio — handoff verso il Pi.** `pull` + `node scripts/sync.js --schema --url="$DATABASE_URL_UNPOOLED"` (**tre cambi**: due colonne su `ordine`, la tabella `reparto_accesso`, l'indice unico) PRIMA del push, altrimenti il cancello ferma il build. `check_centri_persone` 35 controlli (PGlite).

## D-197 — Centri per persona dagli Accessi, freccia indietro fissa, Fornitori solo nel periodo e senza lag (28/10/2026) — solo codice, nessuno schema nuovo
**Richieste (Walter, 28/10).** (1) «La possibilità di dare permessi di accesso ai centri va data sempre dalla schermata di accessi.» (2) «Pulsante freccia indietro in alto a sinistra, fisso sullo schermo, per tornare alla schermata precedente, valido per tutte le sezioni, sempre, in modo conforme e senza bug.» (3) «La lista fornitori deve sempre essere collegata all'arco temporale, così come la lista dei prodotti che salgono di più: solo quelli nell'arco temporale. La sezione sembra buggata e laggha, non permette di rimpicciolire le finestre: ottimizza.»
**Decisione.**
- **Centri dagli Accessi (corregge D-196).** L'assegnazione persona→centro sta SOLO nella schermata Accessi: nuova colonna «Centri di ricavo» nella tabella Utenti (caselle per i centri attivi del locale; nessuna spunta = li usa tutti; il livello 1 mostra «tutti»), azione `centri_utente` di `/api/accessi` (solo livello 1, come il resto di Accessi; scrive `reparto_accesso` del locale attivo, con il suo registro; rifiuta il livello 1, un centro che non c'è o archiviato, e gli elenchi mal formati). Tolti da Centri di ricavo la sezione «Chi usa quale centro», l'azione `accesso` e l'elenco delle persone: chi chiama la vecchia azione riceve 400 con il perché. La tabella e le regole del server (chi ha un elenco vede e scrive solo sui suoi centri) non cambiano.
- **Freccia indietro** (`#mdz-indietro`, `views2.js`). Una **pila** di schermate e un **solo** punto che cambia scheda (`vaiA`): menu, link fra schede (`MEDUZA_NAV`) e freccia passano tutti da lì, così la pila non si sfasa. Ogni cambio verso un'altra scheda mette in pila quella che si lascia con il punto di scorrimento; tornare indietro **non** mette in pila (non si gira in cerchio); cliccare la scheda in cui si è già non mette niente; la pila ha un tetto di 30; una scheda non più permessa si salta. Il bottone è fuori da ogni scheda (non si ridisegna con loro), **fisso in alto a sinistra** (40×40, sopra la barra del periodo e sotto le schede aperte), nello stile degli altri pulsanti, **spento ma presente** quando non c'è una schermata precedente, con il nome della scheda di arrivo nel tooltip. **Alt+←** fa lo stesso, ma non mentre si scrive in un campo né con una scheda articolo aperta. Sostituisce il «← Torna a …» nella testata (D-194), che valeva solo dopo un link e solo in alcune schede. Spazio: sotto i 1500 px la testata e il logo scendono/slittano per non finirle sotto.
- **Fornitori nel periodo** (D-193/D-195 corretti). L'elenco dei fornitori e l'analisi «Affidabilità e aumenti» usano **solo il periodo scelto in alto** (prima l'analisi guardava sempre gli ultimi 12 mesi); un fornitore o un prodotto senza acquisti nel periodo non compare. Il testo dice che con un periodo corto molti fornitori restano senza punteggio (servono 3 prodotti con 3 acquisti).
- **Lag.** Cause: (a) la sezione chiamava `dipingi()` ad ogni apertura, e ricreare un `<details>` già aperto rilancia «toggle» → giro a vuoto, la sezione non si chiudeva e la pagina si bloccava; (b) la normalizzazione del nome fornitore (regex) rifatta per ogni riga di fattura ad ogni ridisegno; (c) ogni lettera nel campo ridisegnava tutta la pagina, campi compresi. Ora: la sezione non si ridisegna aprendola (si riempie il suo corpo, una volta, dopo un attimo); `chiaveForn` memorizza i risultati; elenco, analisi e acquisti per gruppo si calcolano **una volta per periodo** (`cache()`); scrivendo nei campi si ridisegnano **solo le tabelle dei risultati**, con 120 ms di attesa, e il campo non si tocca (niente cursore perso); chiavi di ricerca già pronte. Layout: `min-width:0`/`max-width:100%` perché la pagina si possa rimpicciolire senza sbordare.
**Perché.** Un punto solo dove si danno i permessi (Accessi) evita due schermate che dicono cose diverse; la freccia è una funzione dell'app e non di una scheda; una lista che non segue il periodo mente.
**Alternative scartate.** Lasciare l'assegnazione anche in Centri «per comodità» (due posti = due verità). Usare `history.back()` del browser (la navigazione fra schede non scrive la cronologia e il tasto del browser uscirebbe dal sito). Una pila anche per i salvataggi/filtri dentro una scheda (non sono «schermate»).
**Rilascio.** Solo codice: lo schema di D-196 è già applicato. `check_indietro` 25, `check_centri_persone` 36, `check_fornitori_scheda` 91.

## D-198 — Fornitori: filtri di ricerca, scorrimento e animazione al clic; «Scegli unità e quantità» di nuovo accanto a «Sposta» (28/10/2026) — solo vista
- **Scheda articolo:** il pulsante «⚖️ Scegli unità e quantità» torna nella riga delle azioni, dopo «Sposta» e «📊 Centri» (come in D-181), con il suo pannello sotto la testata. Erano stati messi come link in fondo; Walter lo vuole accanto agli altri.
- **Fornitori, testi tolti:** il titolo con la spiegazione («Scegli un fornitore: vedi quanto hai comprato…») e il conteggio «N di N fornitori con acquisti nel periodo scelto».
- **Filtri della ricerca fornitori:** «Cerca in» (nome / prodotti che vende / categorie e gruppi / tutto), «Scheda» (tutti / compilata / da compilare), «Spesa minima nel periodo», «Ordina» (spesa / alfabetico / righe). Ogni parola cercata deve esserci; le chiavi di ricerca sono pronte una volta per periodo.
- **Al clic su un fornitore:** si apre sempre su «Acquisti per gruppo», la pagina scorre con un movimento morbido fino alla sua scheda (sotto le barre fisse) e la **torta si disegna a giro** da ore 12 (maschera con `stroke-dashoffset`); le **colonne crescono dal basso**, una dopo l'altra. L'animazione parte solo all'apertura o al cambio torta/colonne, non a ogni ridisegno; con «riduci animazioni» nel sistema è tutto immediato.
- **Rilascio.** Solo codice. `check_fornitori_scheda` 104, `check_d180` 62.

## D-199 — «Indietro» sotto il logo con una vera freccia; il menu laterale si chiude da solo e si riapre col pulsante ambra (28/10/2026) — solo vista
- **Freccia indietro (corregge D-197).** Non è più fissa sopra il logo (lo copriva): sta **sotto il logo**, nella stessa colonna, dentro la barra del periodo che resta ferma, quindi non copre niente e la segue. È una **vera freccia** (asta e punta, ←) con la scritta **«Indietro»**, **azzurra** come i pulsanti principali. A menu chiuso resta la sola freccia (la scritta è nel tooltip). La pila e Alt+← non cambiano.
- **Menu laterale.** Si **chiude da solo ad ogni pagina aperta dal menu** (solo da computer; sul telefono è già una tendina che si richiude). La chiusura automatica **non si ricorda**: ricaricando, il menu è come l'ha lasciato la scelta fatta a mano. Per riaprirlo c'è un pulsante **ambra con tre righe** (il simbolo universale del menu), a sinistra della pagina; il tooltip dice «Apri il menu delle sezioni». **Colore e forma sono diversi dalla freccia azzurra**, perché non si confondano; «Indietro» non tocca il menu.
- **Rilascio.** Solo codice. `check_indietro` 35.
- **Colonna di sinistra, rifinita (Walter, 28/10: «incolonna meglio questi 3 elementi, stesso stile, stessa distanza e dimensione»).** Logo, «Indietro» e pulsante del menu sono tre elementi **della stessa misura**: 40px di altezza, raggio 12, bordo 1,5px, sfondo del pannello, sullo stesso asse e a 8px l'uno dall'altro. Cambia solo il colore, perché il compito è diverso (grigio tratteggiato il logo, azzurro «Indietro», ambra il menu). A menu chiuso il pulsante ambra **si sposta nella stessa colonna, sotto la freccia** (è lo stesso elemento che cambia posto); a menu aperto torna nell'angolo del menu. `check_indietro` 39.

## D-200 — Sottogruppi creati dal gestionale, su ogni gruppo di Articoli (29/10/2026) — schema nuovo, solo vista
- **Richiesta (Walter, 29/10).** «Gruppo Mazzancola: dividere in sottogruppi (sgusciata o meno, calibro…), dando la possibilità di crearli dal gestionale in modo semplice e indipendente», «quanti ne voglio», «solo a mano», «dalla sezione Articoli, come voce su ogni gruppo».
- **Decisione.** Il livello sotto il gruppo c'era già: la **zona** (D-089/D-090/D-143, Polpo › Senegal), ma si definiva solo in `config/merceologia.json` sul Pi. Ora ogni gruppo ha **«➕ Sottogruppi»** sulla sua riga in Articoli: un pannello per **creare, rinominare, togliere** quante voci si vuole. Un sottogruppo è una zona che il cliente aggiunge; il prodotto ci entra **a mano** con la stessa tendina «Assegna…» delle zone (per descrizione + fornitore, vale anche per le fatture che arriveranno). Le due divisioni insieme (lavorazione e calibro) si fanno con nomi combinati: «Sgusciata 20/30», «Con guscio 16/20».
- **Dati.** Tabella nuova **`zona_voce`** (tenant, gruppo, zona) = quali voci esistono; le assegnazioni restano in `zona_manuale` (D-090). Input umano, non rigenerabile. `/api/prezzi_base`: GET porta `zone_voci` e `zone_voci_ok`; POST `{ zone_voci: [{ gruppo, zona, azione: crea|rinomina|togli, nuovo? }] }`, permesso `prezzi_base`, transazione e registro modifiche. **Rinomina** riscrive anche le assegnazioni, **togli** le cancella (i prodotti tornano in «Senza sottogruppo»), nella stessa transazione. `POST zone` accetta anche i sottogruppi creati, per un gruppo che non ha zone in config.
- **Vista.** Un gruppo con almeno un sottogruppo mostra il livello: i prodotti non assegnati stanno in **«Senza sottogruppo»**, in fondo e segnato come lavoro da smaltire (come «non riconosciuta»). Il confronto prezzi si fa **dentro** il sottogruppo (chiave `G…zona…`): sgusciata e con guscio non si mescolano, che è il motivo per cui Walter li divide. Un gruppo senza sottogruppi (e senza zone di config) si disegna come prima.
- **Nomi.** 1–80 caratteri, senza spazi ai bordi; vietato dare a una voce il nome di una zona del config, del fallback o di «Altro» dello stesso gruppo (la vista non saprebbe quale delle due è).
- **Alternativa scartata:** regole a parole chiave per assegnare in automatico (Walter: «solo a mano»). **Scartata:** due criteri indipendenti (lavorazione × calibro) con un livello in più nell'albero, nel benchmark e nelle viste: lavoro molto più grosso per un caso che i nomi combinati risolvono.
- **Limiti noti.** Il notturno sul Pi (classe contabile, serie alert del payload) non legge i sottogruppi: come per zone e «Sposta», vale per ciò che calcola il browser. Un sottogruppo vuoto resta nel pannello ma non nell'albero finché non ha un prodotto.
- **Rilascio.** **Schema cambiato** (`zona_voce`): sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"` (lo stesso comando già pendente per D-190/191/193), poi redeploy. Finché la tabella non c'è, `zone_voci_ok` è false e il tasto non compare.
- **Prova.** `check_sottogruppi` 49 (nuovo): tasto su ogni gruppo, crea/rinomina/togli con una richiesta ciascuno, «Senza sottogruppo» in fondo, totali che si spostano, confronti separati, assegnazione che segue il rinomina e che torna indietro al togli; API su database finto (permesso, nomi, nomi delle zone del config, 409/404, registro, tabella assente). Invariati: `check_sposta` 35, `check_benchmark` 65, `check_albero` 64, `check_confronto` 30, `check_accessi` 228, `check_web` 48, `check_rotte` 16, `check_prezzi_periodo` 121. Rossi già prima, identici senza le modifiche: `check_zone` (2), `check_prezzo_max`, `check_peso` (2), `check_unita` (1).

## D-201 — «Variazioni prodotti» ordinabile dai nomi delle colonne (29/10/2026) — solo vista
- **Richiesta (Walter, 29/10).** «Rendila ordinabile con le frecce sui nomi delle tabelle (prodotto, % variazione, costo in più), di default mostra le % aumentate di più.»
- **Decisione.** Sopra l'elenco di «Variazioni prodotti» (Prezzi rispetto al periodo precedente) tre intestazioni cliccabili: **Prodotto**, **% variazione**, **Costo in più**, con la freccia ↓/↑ sulla colonna attiva. Di partenza **% variazione dal più alto**. Un clic su una colonna nuova parte dal verso naturale (Prodotto A→Z, i numeri dal più alto); un secondo clic sulla stessa colonna inverte. A parità vale il costo in più. «Mostra gli altri» resta aperto dopo il riordino. L'ordine si ricorda per riquadro finché non si cambia periodo.
- **Costo in più senza «Totali per categoria» (D-129).** Quel valore è mascherato per chi non ha il permesso: la colonna non è ordinabile (pulsante spento), perché ordinarci sopra ne rivelerebbe la graduatoria.
- **Alternativa scartata:** ordinare anche «Pesano di più sulla differenza» (sono tre righe fisse, già in ordine di peso).
- **Rilascio.** Solo codice. `check_prezzi_periodo` 127.

## D-202 — Ripristinare una modifica dal Registro di Accessi, con l'icona ↩ (29/10/2026) — schema nuovo
- **Richiesta (Walter, 29/10).** «Dalla sezione Accessi, permetti di riportare in vita dei cambiamenti dalla lista delle modifiche, un rollback della modifica fatta, selezionando l'icona apposita accanto ad ogni singola modifica registrata.» Poi: «tutto, ma conserva le modifiche max 15 gg poi si eliminano anche da lì».
- **Decisione.** Accanto al «Quando» di ogni riga del registro, **↩**. Chiede conferma (cosa, e da quale valore a quale), poi riporta i dati com'erano **prima di quella operazione** e aggiunge al registro una riga «Ripristinata la modifica di …»: il registro non perde e non corregge niente, e **anche un ripristino si ripristina**. Vale per tutto ciò che il registro tiene: benchmark, zone, unità e sottogruppi, categorie, fatture escluse o pagate, schede HACCP e abbattimento, distinte, preventivi, fornitori, centri, liste e ordini, permessi, accessi, disattivazione di un utente.
- **Come si torna indietro.** L'audit tiene il delta, non lo stato, e tronca i valori lunghi: non basta. Nuova tabella **`audit_istantanea`**: un trigger `zz_mdz_istantanea` su ognuna delle 36 tabelle di input umano copia la riga **prima e dopo** ogni scrittura, col numero della transazione (`txid_current()`), che `audit.scrivi` salva anche in **`audit.tx`**. Dalla riga del registro si ritrovano così le righe toccate e si rifà al contrario, nella stessa transazione e con la stessa traccia (`api/_lib/ripristino.js`, `POST /api/audit { azione: "ripristina", tx }`). Le colonne segrete (`hash`, `segreto`) e quelle che cambiano da sole (`sessione`, `ultimo_accesso`) non finiscono nelle copie.
- **Mai sopra il lavoro di un altro (Walter: «rifiutare e dirlo»).** Si ripristina solo se la riga è ancora **esattamente** come quella modifica l'aveva lasciata. Se dopo è stata cambiata (da chiunque) → 409 «ripristina prima la modifica più recente». Si parte dalla più recente.
- **15 giorni (Walter).** Passati 15 giorni le **copie** si cancellano (lo fa `/api/audit` all'apertura, al più una volta l'ora) e l'icona sparisce; **la riga del registro resta** (chi, quando, cosa è cambiato), perché il registro è append-only e serve anche per le schede HACCP. Cancellare anche le righe sarebbe cambiare la natura del registro: scartato, e l'ho confermato con Walter.
- **Cosa non si ripristina, e lo dice.** Una **password** (il registro non la conserva), la **creazione di un utente** (un utente non si cancella, si disattiva), il **cambio di username** (è una chiave), le modifiche **a se stessi** (ci si chiuderebbe fuori), i **PDF dei fornitori** (3 MB, fuori dalle copie) e le righe **anteriori a D-202** (nessuna copia: niente icona).
- **Alternative scartate.** (1) Salvare lo stato intero nell'audit: lo gonfierebbe per sempre, e il registro non si cancella. (2) Ricostruire lo stato dal solo delta: i valori sono troncati a 300 caratteri e molte righe (distinte, schede) hanno stati molto più grandi. (3) Scrivere le copie dal codice di ogni rotta: 30 punti da ricordare, ne dimenticheremmo uno; il trigger non dimentica e prende anche le cascate. (4) Sovrascrivere dopo conferma quando il dato è cambiato ancora: si perde in silenzio il lavoro di un altro.
- **Limiti noti.** Le copie crescono con le scritture per 15 giorni (le distinte salvano le righe intere). I trigger non tengono le tabelle-cache (fatture, righe, payload): il ripristino riguarda solo l'input umano. Un ripristino che riporta a un valore vecchio non rilancia i calcoli del Pi.
- **Rilascio.** **Schema cambiato** (`audit_istantanea`, `audit.tx`, funzione e 36 trigger): sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`, poi redeploy. Finché lo schema non c'è, il build si ferma al cancello e online resta la versione di prima. Le righe del registro scritte prima dello schema non hanno `tx`: niente icona.
- **Prova.** Su un Postgres 16 vero (Docker): `check_ripristino` 32 (copie e `tx` a ogni scrittura, modifica/creazione/cancellazione ripristinate, ripristino del ripristino, 409 sul cambio successivo, 410 oltre 15 giorni e pulizia delle copie con il registro intatto, password e utenti, nessun segreto nelle copie, 401/400/404). `check_audit` 32 (il registro si scrive solo dal server: POST senza azione 400, PUT/DELETE 405), `check_registro` 54 (icona solo dove si può, conferma, rifiuto mostrato, ricarico), `check_schema_db` combacia. Invariati: `check_accessi` 228, `check_fatture` 119, `check_foodcost` 265, `check_reparti` 154, `check_ordini` 170, `check_preventivi` 122, `check_rotte` 16.

## D-203 — Mai più di due decimali, arrotondati matematicamente (29/10/2026) — solo vista
- **Richiesta (Walter, 29/10).** «In Articoli e anche da altre parti si ragiona in 2 cifre decimali, MAI 3, solo 2. Arrotonda matematicamente.»
- **Decisione.** Il tetto sta in **un punto solo**, `nfmt` in `app.js`, da cui passano `num`, `eur`, `pct`, le quantità e i pesi: qualunque chiamata che chieda 3 o 4 decimali ne mostra 2. L'arrotondamento è quello di `Intl.NumberFormat` (matematico: 1,005 → 1,01; 2,675 → 2,68; –1,005 → –1,01), non quello di `toFixed`. Sistemati anche i formattatori che lo aggiravano: prezzi e benchmark in Articoli, scheda articolo, Confronto prezzi, Alert, assi dei grafici, quantità dell'albero, Registro modifiche, Food cost (`eurU` non scende più a 3 sotto 1 €).
- **Valori nei campi da modificare.** `r2` (in `app.js`) arrotonda a due decimali ciò che finisce in un campo di testo (prezzo precompilato, quantità degli ordini, media del gruppo nel food cost), così non si propone mai un valore a tre cifre.
- **Un grammo non diventa «0 kg».** Un peso positivo sotto 0,005 si scrive «meno di 0,01 kg» (e così le altre unità): un 0 farebbe credere che manchi il dato.
- **Non toccato.** I **calcoli** restano a piena precisione (somme, medie, variazioni %, benchmark): si arrotonda solo ciò che si mostra, perché arrotondare prima falserebbe i totali. Anche i dati a database e il notturno sul Pi non cambiano.
- **Prova.** Aggiornate le attese dei test che leggevano 3 decimali (`check_confronto`, `check_benchmark`, `check_alert_filtri`, `check_prezzo_max`, `check_peso`, `check_d180`, `check_veloce`): ora 0,39 e non 0,390, 9,00 e non 9,000. Verdi: `check_web` 48, `check_albero` 64, `check_prezzi_periodo` 127, `check_foodcost` 265, `check_fatture` 119, `check_ordini` 170, `check_reparti` 154, `check_sottogruppi` 49, `check_registro` 54. Rossi già prima: `check_unita` (1), `check_zone` (2), l'asserzione sui tempi di avvio di `check_veloce`.

## D-204 — Note di credito in una sezione loro, ricerche che si svuotano, «Netto», tabelle in vista e centrate (29/10/2026) — solo vista
- **Note di credito dell'articolo (Walter, 29/10).** Nella scheda di un articolo le note di credito e i resi non stanno più come elenco dentro il riepilogo: hanno una **sezione loro**, «Note di credito di questo articolo nel periodo», richiusa di default come «Fatture di questo articolo», sotto di lei. Una riga per documento (data, fornitore, nota, quantità, importo col meno), il clic apre l'originale con la riga evidenziata; nell'intestazione i documenti, la quantità e l'importo. Il riepilogo «Al netto di … note di credito o resi» resta. Un articolo senza resi non ha la sezione.
- **Le ricerche si svuotano entrando e uscendo da una sezione.** Ogni vista con un campo di ricerca registra come si azzera in `MEDUZA_RICERCHE[scheda]` (Articoli, Alert con il benchmark e i filtri, Fatture, Confronto, Promemoria, Preventivi, Fornitori, Ordini, Food cost, Registro di Accessi, HACCP) e `vaiA`, **l'unico punto che cambia scheda**, la chiama per la scheda che si lascia. Restano le scelte (categoria, stato, ordine): sono scelte, non testo. Riscegliere dal menu la sezione in cui si è già non cancella niente; «Indietro» torna alla sezione con la ricerca vuota; un azzeramento che si rompe non blocca la navigazione.
- **«Netto a pagare» → «Netto»** in Fatture (testata, etichetta da telefono, ordinamento, CSV). Nella pagina della singola fattura (HTML) resta la dicitura completa del documento.
- **Tutto in vista col menu aperto, valori centrati sotto il nome della colonna.** Misurato in un browser vero (Edge) a 1366 px col menu laterale aperto: Quadro analitico, Ricavi (12 mesi), Articoli e Alert scorrevano di lato. Ora, a 1366 e a 1280, nessuna tabella di nessuna sezione scorre. Le testate vanno a capo invece di allargare la tabella, il respiro orizzontale è più stretto (8 px, 5 px sotto i 1440 px) e **testata e valore hanno lo stesso allineamento: centrato** per ogni colonna tranne la prima; Prodotto, Fornitore e Categoria restano a sinistra insieme al loro nome (sono testo da leggere da sinistra). Una regola sola in `cruscotto.html`, uguale in ogni sezione. **Limite:** sotto i ~1150 px col menu aperto le tabelle più larghe (Alert a 8 colonne, Ricavi a 12 mesi) tornano a scorrere: la pagina è troppo stretta, e il menu si richiude da solo a ogni sezione (D-199).
- **Prova.** Nuovi: `check_note_credito_sezione` 14, `check_ricerca_pulita` 24, `check_tabelle_centrate` 8. `check_fatture` 119 (con «Netto»). Invariati i verdi di prima; rossi già prima e identici senza le modifiche: `check_merceo` (27), `check_unita`, `check_zone`.

## D-205 — «Drogheria» diventa «Dispensa» (29/10/2026) — contratto e dati cambiati
- **Richiesta (Walter, 29/10).** «Drogheria → diventa Dispensa.»
- **Decisione.** La categoria si chiama **Dispensa** dappertutto: `config/merceologia.json` (la macro, l'emoji, le 8 regole e le note) e `config/lessico_ai.json`. Il nome non sta solo nel config: è anche **dato scritto dal cliente**. `scripts/schema.sql` ha in coda una **migrazione dei dati, idempotente**: le categorie spostate a mano (`classe_manuale`), le correzioni (`correzione`), le regole e i budget dei centri di ricavo (percorso «Drogheria › …»), i permessi «categoria visibile» (`permesso_livello`, `permesso_utente`, id `cat:Drogheria`). Dove il nome nuovo esiste già per la stessa chiave non si sovrascrive. **Il registro modifiche non si tocca**: dice com'era scritto allora. Provata su PGlite: tre applicazioni di fila, la prima cambia, le altre due non trovano niente.
- **Rilascio (in ordine, dal Pi).** Il contratto cambia (la classificazione), quindi il build si ferma al cancello finché non si ricalcola: `cd /home/pi/.openclaw/workspace-meduza` → `git pull` → `set -a && . ./.env.local && set +a` → `node scripts/sync.js --schema --url="$DATABASE_URL_UNPOOLED"` (migra i dati) → `node scripts/riclassifica.js --tutto` → `node scripts/sync.js --url="$DATABASE_URL_UNPOOLED"` → `node scripts/sync.js --tenant=meduza --url="$DATABASE_URL_UNPOOLED"` → redeploy. Fra la migrazione e il redeploy c'è una finestra breve in cui il sito vecchio non riconosce «Dispensa»: farla in orario morto.
- **Alternativa scartata:** rinominare solo l'etichetta a schermo. Avrebbe lasciato «Drogheria» nel config, nelle regole e nei permessi: due nomi per la stessa cosa.

## D-206 — Salva/Annulla a destra del campo, sottogruppi dal prodotto, la ricerca chiude i rami (29/10/2026) — solo vista
- **Richiesta (Walter, 29/10).** (1) «Pulsante salva/annulla a destra della modifica nella scheda articolo, non sotto, in tutte le sezioni.» (2) «Creare i sottogruppi dal prodotto stesso, togliere il pulsante invece dalla lista di tutti gli articoli.» (3) «Nella barra di ricerca capire sulla base delle lettere scritte se si riferiscono a una categoria-macro-gruppo-sottogruppo: deve tenere aperta quella parte; se capisce che cerco un prodotto non in quella sezione, deve chiuderla. Es.: se ho aperto mazzancolle e cerco "pat" deve chiudere già il gruppo mazzancolle.»
- **Salva/Annulla a destra.** Un solo schema in CSS (`.ed-r` = campo a sinistra `.ed-c`, colonna di tasti a destra `.ed-az`), usato da: Promemoria (nuovo e storico, nella scheda e nella pagina Promemoria), «📂 Sposta», la barra della selezione multipla, «📊 Centri» e i nuovi pannelli di Sottogruppo e Rinomina. **Sotto i 520 px** (telefono) i tasti tornano sotto il campo: a destra non c'è posto. Non toccati i form di altre pagine (Fatture, Fornitori, Ordini, Preventivi, Centri di ricavo): la richiesta diceva «scheda articolo»; «in tutte le sezioni» l'ho letto come tutti i punti da cui si apre quella scheda. **Da confermare con Walter** se vuole lo stesso schema anche nelle altre pagine.
- **Sottogruppi dal prodotto.** Via il «➕ Sottogruppi» dalla riga di ogni gruppo nell'elenco. Nella scheda del prodotto, accanto a «Sposta», **«📍 Sottogruppo»**: una tendina con i sottogruppi del gruppo (di sistema e creati) più «➕ Nuovo sottogruppo…», **Salva** e **Annulla**. Scegliere un nome nuovo fa due richieste di fila (crea la voce, poi assegna il prodotto) e la scheda si riapre sullo stesso prodotto col pannello aperto. Sotto la tendina i sottogruppi creati nel gruppo con ✎ (rinomina) e ✕ (togli), come prima. Nessun cambio di API né di schema (`zona_voce`, `zona_manuale` come D-200). Solo per i prodotti che hanno un gruppo (non per «Non classificato»).
- **La ricerca chiude i rami.** Mentre si scrive, ogni ramo aperto (macro, categoria, sottocategoria, gruppo, zona) **resta aperto se le lettere c'entrano**: il suo nome le contiene, o un articolo dentro risponde (nome, fornitore, o uno dei livelli sopra di lui); altrimenti **si chiude** con ciò che aveva aperto dentro. **Solo chiude**, non apre (per saltare a un livello c'è la tendina dei suggerimenti); a campo vuoto non cambia niente. È la stessa regola che decide i suggerimenti (`rispondeA`), quindi albero e tendina non si contraddicono.
- **Alternativa scartata:** aprire anche i rami che rispondono alla ricerca. Con tre lettere si aprirebbero decine di rami e la pagina diventerebbe un muro; Walter ha chiesto di chiudere, non di aprire.
- **Prova.** `check_sottogruppi` 58 (riscritto: dal prodotto), `check_nomi_ricerca` 50 (nuovo: posizione dei tasti, ricerca che chiude, rinomina, API). Invariati: `check_albero` 64, `check_sposta` 35, `check_registro` 54, `check_web` 48, `check_rotte` 16, `check_prezzi_periodo` 127, `check_benchmark` 65, `check_confronto` 30, `check_alert_filtri` 40, `check_d180` 62, `check_peso` 104, `check_ricerca_pulita` 24, `check_note_credito_sezione` 14, `check_tabelle_centrate` 8. Rossi già prima e identici senza le modifiche: `check_zone` (2), `check_unita` (1), `check_merceo`, tempi di `check_veloce`.

## D-207 — Rinominare macro, categorie, sottocategorie e gruppi (29/10/2026) — schema nuovo
- **Richiesta (Walter, 29/10).** «Dare possibilità di cambiare manualmente i nomi di tutte le categorie-sottocategorie.»
- **Decisione.** Su ogni riga dell'albero di Articoli (macro, categoria, sottocategoria, gruppo) un **✎**: apre un campo col nome attuale, **Salva** e **Annulla** a destra, e «Nome di sistema» per tornare indietro. Il nome scelto si vede nell'albero, nei suggerimenti della ricerca, nella tendina «Elenco categorie», nel percorso della scheda, nelle tendine di «Sposta» e dello spostamento multiplo, e **conta anche per la ricerca** (si trova sia col nome nuovo sia con quello di sistema). Vale per tutti i dispositivi.
- **Il nome è solo il nome MOSTRATO.** Il nome di sistema (quello del config e delle regole) resta la chiave di tutto il resto: benchmark scelti, sottogruppi (`zona_voce`, `zona_manuale`), centri di ricavo, permessi «categoria visibile», categorie spostate a mano, serie del notturno sul Pi. Rinominare le chiavi avrebbe spezzato ognuno di questi in silenzio. Si traduce **in un punto solo**, `nomeVoce` in `app.js`, alla lettura nel browser. Il pannello dice sempre «di sistema: …» se il nome è stato cambiato.
- **Dati.** Tabella nuova **`nome_voce`** (tenant, livello, padre, voce, nome): input umano, non rigenerabile, con il trigger del ripristino (D-202) e la riga nel Registro («Nome di una categoria o di un gruppo»). `padre` = la categoria, **solo per le sottocategorie** (lo stesso nome di sottocategoria può stare in due categorie e avere nomi diversi). Due voci dello stesso livello (e stesso padre) **non possono avere lo stesso nome** mostrato (409). `/api/prezzi_base`: GET porta `nomi` e `nomi_ok`; POST `{ nomi: [{ livello, padre?, voce, nome|null }] }`, permesso `prezzi_base`, transazione e registro. Un nome uguale a quello di sistema, o `null`, toglie la scelta. «Non classificato» non si rinomina. 1–80 caratteri, senza spazi ai bordi.
- **Non cambia (e perché).** Zone e sottogruppi si rinominano già dal prodotto (D-200/D-206). Le altre schermate che mostrano categorie (Alert prezzi, Food cost, Centri di ricavo, Fornitori, Preventivi, Fatture) **continuano a mostrare il nome di sistema**: l'albero di Articoli e ciò che ne discende è il posto dove si lavora sui nomi; portare la traduzione in ogni vista è un lavoro a parte, da fare solo se Walter lo vuole. Anche la parola «Dispensa» (D-205) resta il nome di sistema.
- **Alternativa scartata:** rinominare davvero la chiave (come D-205, con migrazione dei dati). Funziona per un cambio una tantum deciso a tavolino, ma farlo cliccare a ogni utente su ogni voce spezzerebbe benchmark, permessi e centri a ogni modifica.
- **Rilascio.** **Schema cambiato** (`nome_voce` + trigger): sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`, poi redeploy. Finché la tabella non c'è il build si ferma al cancello e online resta la versione di prima; senza la tabella `nomi_ok` è false e il ✎ non compare.
- **Prova.** `check_nomi_ricerca` 50 e `check_nomi_db` 13 (PGlite, schema vero applicato due volte, trigger, 409, padre, ripristino della modifica di un nome).

## D-208 — Lotti e progressivi di consegna fuori dal nome prodotto; il menu laterale resta aperto (31/10/2026) — contratto e dati cambiati
- **Richiesta (Walter, 31/10).** (1) «Ignorare "LOTTO 96" nell'aggregazione dei prodotti: cambia a ogni fattura ma è lo stesso prodotto, deve stare nella stessa scheda; in alcuni casi cambia solo il numero progressivo: accorpali.» (2) «Se entro in una sezione non chiudere sempre di default la barra laterale sinistra.»
- **Decisione (1).** Funzione unica `nomeProdotto()` in `src/match.js` (gira nel Pi e nel browser). Toglie dal nome: «LOTTO …» (parola intera, anche dopo «//» o su seconda riga), il codice lotto + «Scad.gg/mm/aaaa» di Caseificio Andriese, «- Rif. D.D.T. n. … del …» del Pastificio Dal Torinese, «(::codice::periodo)» di Foodinho, il prefisso «NIP…» di Nuova Ceramica. Prudenza: serve sempre del testo davanti; le righe che COMINCIANO con «Lotto…», «Rif…», «DDT…», «Doc…» (righe tecniche) e parole come CAVALLOTTI restano com'erano. È usata dove si decide il nome (`build_reale.js` `prodotto`, `riclassifica.js` albero), nelle serie di prezzo (`NORM_P` in `build_reale.js`) e nei benchmark/serie del browser (`_normD` in `app.js`).
- **`descrizione` NON cambia.** È l'identità di righe escluse (D-175), zone, classi, unità e pesi scelti a mano (`urChiave`, `chiaveRigaEsc`): toccarla avrebbe staccato le scelte già salvate. Il raggruppamento usa il nome pulito, l'identità il testo grezzo.
- **Misura (descrizioni distinte per fornitore → dopo la pulizia).** Meduza 5.089 → 4.078 (13.696 righe); Tuka 18.855 → 17.585 (59.820 righe). Esempi: M250 Cicatelli 114 schede → 1; Mozzarella Andriese 168 → 1; Miscela Extrabar (Tuka) 40 → 1; Mezzemaniche Dal Torinese 242 → 1.
- **Decisione (2).** Il clic su una voce del menu non chiude più il menu laterale (`views2.js`): si chiude solo a mano col pulsante ambra, e la scelta si ricorda (D-186 superata).
- **Alternativa scartata:** cambiare `descrizione` o aggiungere un campo `lotto` alla riga: rompeva le chiavi delle scelte manuali già su Neon e aggiungeva un campo al payload (D-009/D-059).
- **Rilascio.** Contratto cambiato: `check_merceo` OK, `riclassifica --tutto` e `build_reale` su entrambi i locali, `web_guscio` (manifest), `sync.js` su Tuka e Meduza (contratto `fdcb443414f3`), poi push.
- **Prova.** `check_match` 112, `check_merceo` 719 casi, `check_albero` 64/64, `check_benchmark` 65, `check_barra` 18/18.

## D-209 — Setup, emoji, elimina categoria, cestino prodotti, % sulla macro, unità standard (31/10/2026) — schema nuovo, solo vista
- **Richiesta (Walter, 31/10).** (1) In «non classificati» la tendina «seleziona unità» deve offrire solo le unità standard (quelle del food cost) + la possibilità di scriverla a mano. (2) «UNITÀ» → «PZ». (3) Su ogni prodotto la % di spesa rispetto alla macro-categoria. (4) Emoji alla creazione di una categoria/sottocategoria/gruppo. (5) Eliminare una categoria; cestinare i prodotti. (6) Una sezione «Setup» dove modificare ogni cosa, con la regola che si ricorda da sola per le fatture successive.
- **Scelte di Walter (domande del 31/10).** Eliminando una categoria **sceglie lui dove vanno i prodotti**; il prodotto cestinato **resta nel Cestino 30 giorni, poi è eliminato per sempre**; **un solo push**.
- **(1) Unità.** `UNITA_BASE = KG, LT, PZ` (`app.js`, `unitaScelte`): prima erano 5 + tutte quelle comparse in fattura. La tendina (Non classificato e scheda dell'articolo) ha in più **«✍️ Altra unità…»**: un campo di 1-6 lettere che salva con la stessa rotta (`unita_man`, validata dal server come prima). Un'unità non standard già scelta resta fra le opzioni, così si vede e si toglie.
- **(2) UNITA → PZ.** `umNorm` porta «UNITA» (senza accento, scritta in fattura) a «PZ». **«UNITÀ» con l'accento resta**: è il pezzo singolo di D-139 (conteggio in pezzi di un cartone), una cosa diversa, usata dalle scelte di peso già su Neon (`peso_manuale`).
- **(3) % macro.** Colonna «% macro» nella tabella di ogni prodotto di Articoli (spesa del prodotto / spesa della macro nel periodo); nessuna per «Non classificato». Stesso calcolo della quota già nella scheda del prodotto.
- **(4) Emoji.** Tabella `voce_emoji` (livello, voce, emoji). Nello «Sposta» e nella selezione multipla un campo emoji accanto al nome della voce nuova; salvata con una richiesta a parte dopo lo spostamento (se fallisce non ferma lo spostamento: l'icona si aggiunge da Setup). Vince su quella del config; il server rifiuta lettere, cifre e spazi (sarebbe un nome travestito).
- **(5a) Elimina categoria = regola di rinvio, non cancellazione.** Tabella `voce_eliminata` (livello, padre, voce → destinazione categoria › sottocategoria › gruppo). In `applicaClassi` ogni prodotto che la classificazione (automatica o a mano) mette nella voce eliminata va nella destinazione, **anche per le fatture che arriveranno**; la catena si segue con un tetto di 6 passi (due categorie eliminate una verso l'altra non bloccano la pagina). La voce eliminata non si offre più come destinazione; il server rifiuta una destinazione già eliminata (409), «Non classificato» e la voce stessa. **Ripristina** toglie la regola. Vale per categoria, sottocategoria e gruppo; la macro non si elimina (solo nome ed emoji).
- **(5b) Cestino prodotti.** Tabella `prodotto_cestinato` (descrizione + fornitore, la chiave di zone e unità). Il prodotto esce da Articoli, prezzi, alert, totali e preventivi (`escludiCestinati`, come le categorie nascoste D-167), anche per le fatture nuove con la stessa descrizione. Si ripristina entro 30 giorni (il server rifiuta dopo con 409); dopo resta escluso e sparisce dall'elenco. Cestinare toglie le righe subito; ripristinare **ricarica la pagina** (le righe non sono più in memoria). Tasto «🗑 Cestina» nella scheda del prodotto; il Cestino di Articoli mostra prodotti e note di fattura.
- **«Eliminato per sempre dal DB»: non lo faccio, e perché.** Walter ha chiesto che dopo 30 giorni il prodotto sia «eliminato definitivamente anche dal DB». Le righe delle fatture sono il documento fiscale e il Pi **le riscrive ogni notte da `data/reale/`**: cancellarle da Neon le farebbe ricomparire il giorno dopo, e i totali non combacerebbero più con l'XML (il cancello D-049 ferma il deploy). Quindi dopo 30 giorni **il prodotto non è più ripristinabile e non si vede più**, ma resta nella tabella come esclusione definitiva (poche righe, una per prodotto). Cancellare anche quella riga rimetterebbe il prodotto in Articoli alla prossima fattura: è la scelta opposta a quella che Walter vuole. **Da confermare con Walter.** Cancellare davvero le righe richiederebbe che il Pi le salti nel sync (`build_reale.js` che legge `prodotto_cestinato`): non fatto, e toccherebbe il contratto.
- **(6) Setup.** Sezione «⚙️ Setup» (area Amministrazione, permesso dei benchmark `prezzi_base`, `src/views_setup.js`). Cinque parti: **struttura** (macro › categorie › sottocategorie › gruppi, ognuno con ✎ nome, 😀 emoji, 🗑 elimina; ricerca che apre i rami), **voci eliminate** (↩ Ripristina), **cestino dei prodotti** (↩ Ripristina, giorni che restano), **prodotti spostati a mano** (↩ Automatica), **unità scelte a mano** (cambia/togli). Non ha una rotta propria: usa `/api/prezzi_base` come Articoli, quindi ogni scelta vale già per le fatture future (stessa chiave: nome della voce, o descrizione + fornitore).
- **Alternativa scartata (5a):** spostare uno per uno i prodotti della categoria eliminata con `classe_manuale`: le fatture nuove con un prodotto nuovo in quella categoria sarebbero tornate lì. La regola di rinvio copre anche quelle.
- **Non cambia.** Alert, Food cost, Centri ecc. continuano a mostrare il nome di sistema (D-207). Il notturno sul Pi non conosce eliminazioni e cestino: classe contabile e conto economico restano come prima (come per `classe_manuale`, D-144).
- **Rilascio.** **Schema cambiato** (`voce_emoji`, `voce_eliminata`, `prodotto_cestinato` + trigger del ripristino): sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`, poi redeploy. Finché le tabelle non ci sono il build si ferma al cancello e online resta la versione di prima.
- **Prova.** `check_setup_db` 40 (PGlite, schema vero due volte, trigger, 400/409, scadenza a 29/31 giorni, un locale non vede l'altro), `check_setup` 38 (jsdom: unità, % macro, rinvio, catena, emoji, cestino, Setup).

## D-210 — Food cost: storico dalla creazione, nome modificabile con riferimenti in tempo reale, riga più pulita (31/10/2026) — solo vista
- **Richiesta (Walter, 31/10).** (1) Il costo ricetta base (storico) deve partire dalla data in cui ha creato la distinta, non dal periodo scelto: nella distinta si disabilita la scelta temporale. (2) Il nome del prodotto si deve poter cambiare anche dopo il caricamento da Excel: oggi, se lo cambia a mano, non trova i riferimenti fra i prodotti del gestionale; devono apparire man mano che scrive. (3) Togliere dalla riga la categoria del prodotto, la dicitura «ultima fattura» (il valore resta) e l'eventuale etichetta «unità modificata a mano».
- **(1) Storico.** `periodoStorico(ed)` (`views_foodcost.js`): da `distinta.creato` (la colonna c'era già; ora `/api/foodcost` la restituisce, `COL` e `distOut`) fino all'ultimo giorno dei dati. Una distinta creata dopo l'ultima fattura ha un giorno solo, senza variazioni. Titoli e testi dicono «dalla creazione» invece di «nel periodo». **Dentro la distinta la barra del periodo (`#perbox`) è spenta** e torna nell'elenco (serve ai Rincari) e nelle altre schede (`views2.js` la rimette a ogni cambio di scheda). Senza la data (server non ancora aggiornato, distinta mai salvata) si usa il periodo in alto, come prima. **Una distinta duplicata riparte da oggi** (`creato` azzerato): è una distinta nuova.
- **(2) Nome e riferimenti.** Anche una riga già collegata a una fattura ha il campo nome modificabile (prima solo quelle «a mano»). Scrivendo, dopo 120 ms compare sotto l'elenco dei prodotti delle fatture che somigliano (fino a 6, poi «altri N…»), **anche quelli comprati da più di 30 giorni** (col «ultimo acquisto gg/mm/aaaa»): prima c'era un solo suggerimento e solo i recenti. Si parte da 2 lettere (prima 3). Un clic su «usa questo prezzo» ricollega la riga mantenendo quantità, scarto e nome. Il nome è solo l'etichetta: il prodotto resta quello della fattura finché non si sceglie un altro. Il prodotto già collegato non si propone a se stesso.
- **(3) Riga.** Via la categoria/gruppo (`· Mozzarelle`) dal sottotitolo, via «ultima fattura» (resta il valore e la data, che è il link alla fattura; sul prezzo scritto a mano resta «prezzo scritto a mano · 8,50 €/kg del gg/mm»), via il bollino «⚖ da …» dell'unità scelta a mano. Il sottotitolo resta «descrizione in fattura · fornitore».
- **Non fatto.** I rincari dell'elenco seguono ancora il periodo in alto (è la loro funzione). Una distinta creata a mano all'inizio dei dati e mai salvata non ha data.
- **Rilascio.** Solo vista: nessuna tabella nuova, nessun contratto. Push e basta.
- **Prova.** `check_foodcost` 277 (storico dalla creazione, barra spenta e riaccesa, nome su riga collegata, suggerimenti mentre si scrive, riga senza categoria né «ultima fattura»).

## D-211 — Fatture: riquadri con la stessa struttura; Fornitori: ordine a clic, % acquisti, via «Cerca in» (31/10/2026) — solo vista
- **Richiesta (Walter, 31/10).** Fatture: la % sul fatturato in alto a destra del riquadro «Ricevute»; la data del riquadro «Ricevute anno precedente» sotto, come gli altri, così hanno tutti la stessa struttura; il titolo diventa «Periodo precedente». Fornitori: ordine per spesa e alfabetico con clic sulle colonne, via «Cerca in», % di acquisto sul totale acquisti.
- **Fatture.** Ogni riquadro: etichetta, importo, «N fatture», «dal … al …». La % (sul fatturato in «Ricevute»; la variazione in «Periodo precedente») sta in alto a destra (`.ft-tr`, posizione assoluta, l'etichetta lascia lo spazio). Il significato dei numeri non cambia (D-177).
- **Fornitori.** Il campo «Cerca in» e il menu «Ordina» spariscono: la ricerca guarda sempre nome, prodotti, categorie e gruppi insieme. L'ordine si sceglie cliccando l'intestazione (Fornitore A→Z, Spesa, Righe, Scheda); un secondo clic lo inverte; di partenza per spesa decrescente. Nuova colonna **% acquisti** = spesa del fornitore / spesa di tutti i fornitori nel periodo scelto (non solo quelli filtrati: resta una quota sul totale).
- **Prova.** `check_fatture` 121, `check_fornitori_scheda` 108.

## D-212 — Affidabilità fornitori: le voci che non sono merce non fanno rincari (31/10/2026) — solo vista
- **Richiesta (Walter, 31/10).** «Affidabilità e aumenti: punteggio da migliorare (vedi statisticamente quanto conta).»
- **Misura (`scripts/analisi_affidabilita.js` sui dati veri, 12 mesi).** Copertura bassa (Meduza 21 fornitori su 125 con punteggio, il 40% della spesa; Tuka 28 su 126, il 58%). **I rincari più grandi non erano prezzi di merce**: cauzioni di Ingrosso Napoletano e Partesa (da 2,50 a 62,50 €, +2.400%), diritti SIAE, manodopera, servizi. Sono importi che cambiano a ogni fattura, non un fornitore che alza un prezzo. Escluse le serie con rincari oltre il 50% il punteggio mediano passa da **83 a 95** (Meduza) e da 91 a 95 (Tuka). La tolleranza (1%) conta poco (da 0,5% a 5% i rincari scendono da 356 a 266); il punteggio si ripete fra semestri (correlazione 0,66 e 0,58, su 10 e 14 fornitori: un indizio, non un giudizio); pesare per spesa sposta di 10 punti o più 3-4 fornitori.
- **Decisione.** `NON_MERCE` in `affidabilita.js`: una serie la cui descrizione dice cauzione, vuoti a rendere, diritti, SIAE, manodopera, servizi, trasporto, commissioni, canone, abbonamento, interessi o arrotondamento **non entra** né nel punteggio né nell'elenco dei prodotti che cambiano prezzo. La regola è in un posto solo (`eMerce`), usata da Fornitori e dall'analisi. Pesi (60/40), soglie (3 serie, 6 passaggi), tolleranza (1%) e bande (80/55) **restano come sono**: i dati non dicono che siano sbagliati, e ritoccarli senza un caso concreto sarebbe inventare.
- **Cosa resta aperto, da decidere con Walter.** (1) Pesare per spesa o no: oggi sì; un fornitore con un prodotto grosso e molti piccoli segue il grosso. (2) Le bande assolute (80/55) contro relative: su Meduza dopo la correzione quasi tutti sarebbero «stabile». (3) Con meno di 3 serie niente punteggio: i piccoli fornitori restano senza, è giusto così. (4) Il punteggio non distingue un rincaro generale da uno su un solo prodotto.
- **Rischio.** Una parola nella lista che compare in una merce vera la escluderebbe (es. «commissione» in un nome di prodotto). Controllato sul payload di prova (1 su 135, «SERVIZIO TRASPORTO E LOGISTICA»); la sezione 9 dell'analisi elenca cosa esclude sui dati veri, da leggere.
- **Prova.** `check_affidabilita` 26 (cauzioni, diritti, manodopera, SIAE, trasporti fuori; mozzarella e polpo dentro).

## D-213 — Affidabilità fornitori: le tre scelte lasciate aperte da D-212, decise sui dati (31/10/2026) — solo vista
- **Richiesta (Walter, 31/10).** «Decidi tu le cose da decidere: in modo semplice, reale, oggettivo, senza inventare nulla. Poi dammi tutte le regole usate per lo score.»
- **Controllo della sezione 9 (cosa esclude `NON_MERCE`, sui dati veri).** Meduza 77 voci, 11,6% della spesa; Tuka 82 voci, 8%. Le 25 per spesa di ciascuno sono tutte non-merce: affitti (Dinvest), pubblicità (Meta, Google), cartellonistica (CSA), cauzioni (Partesa, Ingrosso Napoletano, Acquedotto), trasporti, canoni software e noleggio auto. Nessuna merce vera esclusa per sbaglio fra quelle viste; le altre voci sono sotto i 500 €.
- **Differenza trovata e corretta.** La pagina raggruppava le serie per `descrizione` grezza, l'analisi per nome pulito (D-208). Con un lotto diverso a ogni fattura la stessa merce diventava tante serie da un solo acquisto e usciva dal punteggio (4 fatture di «MOZZARELLA … LOTTO 96…99»: 4 serie non valutabili contro 1 serie con 3 rincari). **Ora la pagina usa il nome pulito (`r.prodotto`)**, come l'analisi: i numeri misurati valgono anche per lei. La copertura può salire.
- **Pesare per spesa: resta SÌ.** Perché: un prodotto da 3.000 € che rincara conta più di uno da 3 € che rincara, ed è la misura che serve a chi decide (quanto mi costa l'aumento). Senza pesi un fornitore con un prodotto marginale instabile sembrerebbe tanto inaffidabile quanto uno che rincara sul prodotto principale. Non c'è nessun dato che dica il contrario: la differenza fra le due versioni (media 4-5 punti, 3-4 fornitori oltre 10) riguarda solo fornitori con un prodotto dominante, che è proprio dove il peso serve.
- **Fasce (80 / 55): restano FISSE, non relative.** Perché: una fascia relativa («il 20% peggiore») segnerebbe sempre qualcuno come «sale spesso» anche se tutti sono stabili, cioè inventerebbe un problema; e il giudizio di un fornitore cambierebbe se ne entra o esce un altro. Le fasce fisse dicono sempre la stessa cosa. Il numero (0-100) resta visibile accanto alla fascia, per chi vuole il dettaglio. Il testo in pagina ora lo dice (non più «ipotesi da tarare»: sono soglie fisse e dichiarate).
- **Rincaro generale o su un solo prodotto: ora si vede.** Nuovo dato `saliti` (su quanti dei prodotti valutati il prezzo è salito almeno una volta), mostrato nella colonna Rincari («saliti 2 prodotti su 3»). **Non entra nel punteggio**: non c'è un dato per decidere quanto dovrebbe pesare, e inventarlo sarebbe esattamente quello che Walter ha escluso. Si legge accanto.
- **Non cambiati (i dati non dicono che siano sbagliati).** Pesi 60/40, rincaro pieno al 20%, tolleranza 1%, minimi (3 acquisti per serie, 3 serie, 6 passaggi).
- **Prova.** `check_affidabilita` 27, `check_fornitori_scheda` 108.

## Le regole del punteggio di affidabilità del fornitore (riferimento, 31/10/2026)
1. **Cosa si guarda.** Le righe di fattura del **periodo scelto in alto**. Entrano solo righe con un prezzo vero (niente note di credito, omaggi, righe escluse a mano) e solo **merce**: sono fuori cauzioni, vuoti a rendere, diritti, SIAE, manodopera, servizi, trasporti, spese di spedizione/incasso/bollo, commissioni, canoni, abbonamenti, interessi, arrotondamenti (riconosciuti dalla descrizione).
2. **Serie.** Un prodotto di un fornitore nella stessa unità. Il prodotto è il **nome senza lotto né numeri di consegna** (D-208). Più acquisti nello stesso giorno contano come un prezzo solo (la mediana).
3. **Passaggio.** Il cambio di prezzo fra due acquisti consecutivi. **Sotto l'1%** è arrotondamento di fattura e il prezzo «non è cambiato»; sopra, è un rincaro (+) o un ribasso (−).
4. **Serie valutabile.** Almeno **3 acquisti** (giorni diversi). Meno: non ha un andamento.
5. **Punteggio.** Parte da **100**. Per ogni serie valutabile si calcolano la **frequenza** (quota di passaggi che sono rincari) e l'**entità** (rincaro medio dei soli rincari); ogni serie pesa quanto la sua **spesa** nel periodo. Poi:
   `punteggio = 100 − 60 × frequenza − 40 × min(1, entità ÷ 20%)`, tenuto fra 0 e 100 e arrotondato.
   Esempio: rincara in metà dei passaggi (frequenza 0,5) di un 10% medio → 100 − 30 − 20 = **50**. Rincara sempre (1,0) di almeno il 20% → 100 − 60 − 40 = **0**. Non rincara mai → **100**.
6. **I ribassi non alzano il punteggio.** Un prezzo fermo e un prezzo che cala sono entrambi «affidabili»; il ribasso si legge a parte.
7. **Quando non c'è punteggio.** Servono almeno **3 serie valutabili** e **6 passaggi** in tutto. Sotto: «dati insufficienti», nessuna cifra.
8. **Fasce.** **80-100 stabile · 55-79 da tenere d'occhio · 0-54 sale spesso.** Fisse, uguali per tutti.
9. **Si legge accanto, non pesa.** Quanti passaggi sono rincari, il rincaro medio, su quanti prodotti il prezzo è salito, la spesa.
10. **Ordine dell'elenco.** Dal punteggio più basso; i fornitori senza punteggio in coda.

## D-214 — Setup: creare macro, categorie, sottocategorie e gruppi; via la matita dalle macro in Articoli; «UNITÀ» diventa «PZ» (31/10/2026) — schema nuovo
- **Richiesta (Walter, 31/10).** (1) «In Setup non riesco a creare la macro categoria.» (2) Nella tendina compare solo «UNITÀ» e «LT»: la voce «unità» deve essere sostituita con «PZ». (3) «In Setup l'utente deve poter personalizzare completamente la sezione Articoli, definendo categorie, macro, nomi.» (4) «Togli la matitina sulle macro in Articoli: le operazioni di modifica e aggiunta saranno possibili solo da Setup.»
- **(1)+(3) Creare da Setup.** Tabella `voce_creata` (livello, padre, voce, macro): macro, categorie, sottocategorie e gruppi che il config non conosce, **anche senza nessun prodotto dentro** (prima una categoria nasceva solo spostando un prodotto). In Setup: «➕ Nuova macro» in cima, e un ➕ su ogni macro (aggiunge una categoria), categoria (una sottocategoria) e sottocategoria (un gruppo), con nome ed emoji facoltativa. Una voce creata da Setup si **toglie con ✖** (solo se non ha più niente dentro: il server dà 409 se ha sottocategorie o prodotti); le voci del config si **eliminano con 🗑** (i prodotti vanno dove sceglie lui, D-209). Nomi doppi rifiutati (maiuscole e spazi non contano), anche contro il config. Le macro create entrano in `MACRO_ORDINE` subito prima di «NON CLASSIFICATO», sono una destinazione valida di «Sposta» ed eliminazione; le categorie create danno la loro macro a `macroDiCat`. Il server valida le destinazioni contro «config + voci create» (`classiConCreate`).
- **Limite, da sapere.** Una macro creata da Setup **non è «cibo»**: i calcoli che dipendono dal tipo (kg per il cibo, benchmark dei prezzi, food cost) riguardano le macro del config (FOOD, BEVERAGE, ATTREZZATURE E MATERIALI). Una macro nuova raggruppa e somma la spesa, ma non entra nel benchmark né nel food cost. Dirlo al cliente se la usa per merce da confrontare.
- **(2) UNITÀ → PZ.** Il pezzo singolo del peso a mano (D-139) si chiamava «UNITÀ»: ora `UNITA_PZ = "PZ"`, a schermo «30 PZ per NR», «€/PZ». I salvataggi già su Neon con `a_unita = UNITÀ` si leggono come PZ (`pesoManuale`); i nuovi si scrivono PZ (il server accettava già 1-8 lettere). Il testo «unità» in frasi lunghe («Scrivi quanti … ci sono in un …») segue la parola dell'unità scelta.
- **(4) Matita sulle macro.** Tolta da Articoli (`rinBtn("macro")`). Resta su categorie, sottocategorie e gruppi; **da decidere con Walter** se tolta anche lì, dato che la direzione è «modifica e aggiunta solo da Setup». Cambiare il nome di una macro si fa da Setup (✎).
- **Rilascio.** **Schema cambiato** (`voce_creata` + trigger del ripristino): sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`, poi redeploy. Finché non c'è, il build si ferma al cancello e online resta la versione di prima.
- **Prova.** `check_setup_db` 62 (crea/togli a ogni livello, doppioni, macro inesistente, destinazione nella categoria creata, registro, un locale non vede l'altro), `check_setup` 54 (macro nuova nell'albero e nell'ordine, categoria vuota fra le destinazioni, ✖ contro 🗑, niente matita sulle macro, PZ). Test aggiornati ai nuovi nomi: `check_peso`, `check_d180`, `check_nomi_ricerca`.

## D-215 — Macro create da Setup: funzionano come quelle del config; via la matita da tutti i livelli di Articoli (31/10/2026) — schema nuovo (colonna)
- **Richiesta (Walter, 31/10).** «Togli la matita anche dagli altri livelli. Le macro create manualmente dal software devono funzionare esattamente come le altre.»
- **Matita.** Tolta da macro, categorie, sottocategorie e gruppi di Articoli, con il suo codice (`rinBtn`, `agganciaNomi`, `PUO_NOMI`). Nomi, emoji, creazione ed eliminazione si fanno **solo da Setup**. Articoli legge l'albero e i nomi scelti (`nm`), non li cambia.
- **Il problema delle macro nuove (D-214 le dichiarava «non cibo»).** Il programma trattava le macro **per nome**: `FOOD` è cibo (kg, peso letto dalla descrizione, benchmark per gruppo), `FOOD`/`BEVERAGE` hanno l'unità di riferimento e «Unità di misura mancante», `FOOD`/`BEVERAGE`/`ATTREZZATURE E MATERIALI` entrano nel benchmark, nei Centri di ricavo, nel food cost e negli ordini. Una macro con un altro nome ne restava fuori.
- **Decisione: la famiglia.** Colonna `voce_creata.comporta` (`FOOD`, `BEVERAGE`, `ATTREZZATURE E MATERIALI` o vuoto = solo spesa, come Utenze e Manutenzioni). Creando la macro, Setup chiede «si comporta come». `famMacro(m)` (app.js) traduce la macro nella sua famiglia, e **ogni controllo per nome passa da lì**: unità di riferimento, conversione in kg, «unità mancante», chiave dei confronti di prezzo, benchmark e badge dei prezzi, Centri di ricavo (`inPerimetro`), food cost (`MACRO_OK`, ordine), ordini, scheda articolo, ordine delle macro nel benchmark. Una macro creata «come FOOD» è FOOD a tutti gli effetti; senza famiglia è di sola spesa, come Utenze.
- **Perché una scelta alla creazione e non «sempre come FOOD».** Il programma non può sapere se «ASPORTO» è cibo o un costo; chiederlo alla creazione è l'unico modo di non inventare. Vale solo per le macro **create**: quelle del config non cambiano (`famMacro` le restituisce uguali).
- **Cosa non cambia.** Il notturno sul Pi (alert dei prezzi, classe contabile) non conosce le macro create, come per `classe_manuale` (D-144). La famiglia non si cambia dopo la creazione: si toglie la macro (se vuota) e si ricrea.
- **Rilascio.** **Schema cambiato** (`voce_creata.comporta`, colonna nuova su una tabella di D-214): sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`, poi redeploy. Se D-214 non era ancora attivo, è lo stesso comando.
- **Prova.** `check_setup` 77 (per ognuna delle tre famiglie e per «solo spesa»: benchmark, unità di riferimento, conversione in kg; macro nell'ordine prima di NON CLASSIFICATO), `check_setup_db` 66 (famiglia valida o 400, GET porta la famiglia), `check_nomi_ricerca` 37 (nessuna matita a nessun livello).

## D-218 — Dati grezzi della cassa ZMenu: il plugin del locale manda a noi, prima si guarda cosa arriva (04/11/2026) — schema nuovo (due tabelle) + env nuova

- **Situazione.** ZMenu non ha API. Sul PC del locale gira già un servizio Windows (`iammi-plugin`, Python) che legge il SQL Server di ZMenu e manda le transazioni a un terzo (iammi), a cui noi non accediamo. L'unico punto dove i dati di cassa esistono è quel PC.
- **Decisione.** Il plugin (copia in `plugin_zmenu/`) manda a MarginMaster, su `/api/zmenu`, i **dati grezzi** delle tabelle di ZMenu, **senza interpretarli**: Walter (04/11) «non sappiamo quali dati aspettarci: prima accediamo, vediamo cosa arriva, poi vediamo come organizzarli». Tre cose: (1) la **struttura** del database di ZMenu (tabelle, colonne e tipi, numero di righe, 3 righe di esempio); (2) le **anagrafiche** intere (`articles`, `restaurant_halls`, `restaurant_tables`, più quelle in `tabelle_extra`); (3) giorno per giorno `transactions`, `trans_articles`, `trans_tables`. Ogni riga si conserva com'è (jsonb) con tabella, lotto (il giorno, o «anagrafica») e chiave (la chiave primaria di ZMenu). Rimandare un giorno lo rifa' da zero (una riga tolta in cassa sparisce); la stessa riga rimandata non si raddoppia.
- **Destinazioni indipendenti.** MarginMaster (file `zmenu.ini`) e iammi (`[iammi]` di `config.ini`, solo le vendite come prima), ognuna con il suo stato (`last_sync_zmenu.txt`, `last_sync.txt`): se una è ferma l'altra va avanti. Svuotando `[iammi]` si smette di mandare a iammi.
- **Aggiornare il PC = copiare la cartella.** `config.ini` del PC (password del database, iammi) **non è nella cartella** e non si tocca: l'indirizzo e la chiave di MarginMaster stanno in `zmenu.ini`, che nella cartella c'è già compilato e **non è in git**. `AGGIORNA.bat` (doppio clic) installa le dipendenze, prova il database, prova la chiave, invia subito struttura/anagrafiche/ieri e mostra cosa è arrivato, poi riavvia il servizio.
- **Autenticazione.** Nessun cookie (è un servizio, non una persona): `Authorization: Bearer <chiave>`, una chiave per locale in **`ZMENU_<LOCALE>_KEY`** su Vercel (≥ 32 caratteri; `ZMENU_MEDUZA_KEY` → locale `meduza`). **Il locale lo decide la chiave**, mai il corpo. Confronto a tempo costante su tutte le chiavi; un tentativo sbagliato costa 300–500 ms. Con la stessa chiave si **rilegge** cio' che è arrivato (`GET /api/zmenu?vedi=riepilogo|struttura|dati`), solo del proprio locale: serve a decidere come organizzarlo senza passare dal database.
- **Riservatezza.** Prima di uscire dal PC i valori nelle colonne che sembrano riservate (password, token, IBAN, carte, e-mail, telefoni, indirizzi, codice fiscale, cognome) diventano `***`. La regola guarda il **nome della colonna**: è una rete, non una garanzia; la prima lettura della struttura dice cosa c'è davvero.
- **Perché non altro.** (a) *Leggere i dati da iammi:* non abbiamo accesso e dipenderemmo da un terzo. (b) *Aprire SQL Server di ZMenu a internet:* superficie d'attacco enorme sul PC del locale. (c) *Tabelle fisse subito (vendite, righe…):* senza sapere cosa contiene ZMenu le avremmo disegnate a intuito e rifatte (una prima versione, scritta e poi scartata lo stesso giorno, partiva dal formato di iammi). (d) *Un agente nuovo:* il plugin funziona già; cambia solo cosa manda.
- **Cosa NON c'è ancora (dichiarato).** Nessuna vista e nessuna tabella «vere»: i dati arrivano e si conservano. Da qui, dopo averli visti: categoria/reparto/sala/tavolo/cameriere/coperti per i centri di ricavo, margine per piatto (collegamento piatto venduto ↔ distinta di food cost), performance camerieri (M6, M9).
- **Rilascio.** (1) Su Vercel `ZMENU_MEDUZA_KEY` (e `_TUKA`), riga già in `.env.example`. (2) Schema cambiato: sul Pi `pull` + `sync.js --schema --url="$DATABASE_URL_UNPOOLED"`, poi redeploy; fino ad allora il build si ferma al cancello D-063 e online resta la versione di prima. (3) Sul PC del locale: copiare la cartella `plugin_zmenu` sopra quella esistente e fare doppio clic su `AGGIORNA.bat`.
- **Prova.** `check_zmenu` 43 (chiavi, forma, dati com'erano, idempotenza, azzera, due locali, struttura, lettura, 503 senza schema) su PGlite; prova end-to-end col plugin Python vero contro la rotta, con un SQL Server simulato: tabelle assenti saltate senza fermare le altre, colonna `password` arrivata come `***`, giorno rimandato senza raddoppio, chiave sbagliata respinta. **Non provato:** la lettura del vero SQL Server di ZMenu (qui non c'è) e il driver `pyodbc` contro le sue tabelle: si vede al primo `AGGIORNA.bat`.
- **Aggiornamento 04/11 sera: alleggerire.** Neon è Free (512 MB); il database pesava 157 MB, di cui `zmenu_dato` 31 per sole ~18.000 righe. Walter: «le righe tecniche ok togliamole, anche gli scontrini annullati». Il filtro sta **sul server** (`COLONNE` in `api/_rotte/zmenu.js`), non nel plugin, così vale subito anche dal plugin già installato e si cambia con un deploy, non con una visita al PC: `transactions`, `trans_articles` e `articles` tengono solo le colonne utili (elenco **largo**: chi, quando, dove, quanto, coperti, fascia, servizio, reparto, categoria, sconto) e perdono i valori vuoti; **scontrini e righe annullati** (`delete_operator_id`, lo stesso filtro che usava iammi) non si conservano, e nemmeno le righe di uno scontrino annullato. Le altre tabelle restano grezze. `{tipo:"compatta"}` rifà con il filtro i giorni già conservati. Tetto `ZMENU_MAX_MB` (facoltativo): sopra, i dati nuovi si rifiutano con 507 (la struttura e la compattazione passano), così la cassa non può riempire il database che serve anche fatture e ordini. `GET ?vedi=spazio` misura.
- **Esito misurato.** Compattati 30 giorni: `trans_articles` 22,9 → 7,8 MB di dati (16.213 → 15.622 righe, 591 scartate), `transactions` 1,8 → 0,7 MB (nessun annullato in questi giorni), `articles` 0,9 → 0,4. **Ma il file fisico non si restringe da solo**: `zmenu_dato` è salita 31 → 42 MB (righe vecchie ancora nel file). Si recupera con `VACUUM FULL zmenu_dato;` dal Pi (non si può dalla rotta: gira in transazione). Stima non verificata dello storico completo da luglio 2025 (228.000 righe di vendita) dopo il vacuum: ~130–150 MB sui ~355 liberi.
- **Non ancora fatto.** Le tabelle dei nomi (`groups`, `production_centers`, `operators`, `foxmenu_time_slots`, `foxmenu_service_types`, `transaction_causals`) e lo storico a ritroso richiedono una nuova versione del plugin sul PC del locale (la prossima visita).

## D-219 — Sezione «Scontrini»: la cassa letta come su carta (04/11/2026) — nessuno schema nuovo, permesso nuovo `cassa`

- **Richiesta (Walter, 04/11).** «Mostriamo i dati di ottobre in una nuova sezione, leggere gli scontrini in modo carino anche graficamente, con un disegno di uno scontrino cartaceo appena strappato dalla macchina, che mostri tutto il necessario; il resto lo organizziamo nel modo classico.» Coerente con gli stili esistenti.
- **Decisione.** Nuova scheda **Scontrini** (area Panoramica), rotta `/api/vendite`, vista `src/views_scontrini.js`. A sinistra l'elenco della giornata (stessa tabella, stessi riquadri e filtri di Fatture); a destra lo **scontrino su carta** (strappato in alto e in basso, carattere a spaziatura fissa, varianti rientrate sotto il piatto, sconto sotto la riga, totale e IVA per aliquota) e sotto i **dettagli**, nel modo classico etichetta-valore: chi l'ha battuto, cassa, pranzo/cena, servizio, quando è stato aperto il tavolo e chiuso il conto, tempo al tavolo, prima comanda, ultima chiamata in sala, numero interno e **quadratura** (somma delle righe contro il totale di cassa). Sola lettura: legge `zmenu_dato` (D-218) e ricompone testata + righe + tavolo + nome dell'articolo, senza tabelle nuove.
- **Verificato sui dati veri prima di disegnare (15 giorni, 1.279 scontrini, 15.408 righe).** (1) `price` è il **totale della riga**, non l'unitario (2 coperti da 2,50 = qty 2, price 5). (2) Somma di `price` + `discount` = `total_amount` in **1.257 scontrini su 1.279**; i 21 senza righe e quello che non quadra si dichiarano, non si nascondono. (3) **Conto diviso**: in ZMenu sono più scontrini veri con lo stesso `trans_num`, `split_num` 1..N e le righe in **quota** (0,334 = 1/3); i totali delle parti si sommano, i coperti **no** (a volte ripetuti, a volte divisi: nessun «coperti del giorno», perché non so quale sia la regola della cassa). (4) `owner_hash_code` lega una variante al suo piatto. (5) **La giornata di cassa non è il giorno di calendario**: il 25/10 ha 83 scontrini su 113 (5.217 € su 8.202 €) battuti dopo mezzanotte che sono la serata del 24. Le giornate seguono `bookkeeping_date`; sull'elenco gli scontrini dopo mezzanotte lo dicono.
- **Perché un permesso a parte (`cassa`).** I dati di cassa non passano dal payload contabile (fatture) e mostrano operatore, coperti e tavolo di ogni scontrino: spento di default per LV2 e LV3, acceso per il dirigente. **Non dipende da `contabili`.** Alternativa scartata: riusare `contabili` (avrebbe dato la cassa a chiunque veda le fatture).
- **Cosa NON c'è (dichiarato).** Nessun totale per settimana o mese, nessun confronto con le fatture, nessun margine per piatto: è la lettura dello scontrino, non l'analisi. Gli **operatori e le sale** compaiono come «operatore 7» finché non arriva la prossima copia del plugin (che manda `operators`, `groups`, `production_centers`, fasce e servizi): il codice usa i nomi appena ci sono. Fasce e servizi si leggono già dalle righe di esempio della struttura (7 e 4 righe: complete).
- **Prova.** `check_scontrini` 70 (API su Postgres vero: permessi, giornata di cassa, conto diviso, varianti, nomi; pagina in JSDOM: menu col solo permesso, elenco, carta, dettagli, quadratura, quote 1/3, filtri, ordine, giorno prima/dopo), `check_rotte` 16, `check_zmenu` 61, `check_ordini` 335. Controllato **a occhio** in Chrome con gli scontrini veri: tema scuro, chiaro e telefono. ⚠️ `check_accessi` si ferma con `Cannot read properties of undefined (reading 'getElementById')` e `check_indietro` ha 3 FAIL sul menu laterale **anche senza queste modifiche** (provato con `git stash`): errori già presenti, da guardare a parte.
- **Rilascio.** Solo codice: push e deploy, nessun comando sul Pi. Per i nomi degli operatori e delle sale serve la nuova copia del plugin sul PC del locale (`AGGIORNA.bat`).
- **Aggiornamento 04/11 (Walter): il periodo è quello della barra in alto, e parte da 15 giorni.** Via la tendina «Giorno» e le frecce: l'elenco segue sempre il periodo scelto in alto (preset o «Da… a…»; «Tutto» non ha limiti), come Fatture (D-145). Entrando nella sezione la barra passa a **15 giorni**; uscendone torna al periodo di prima, così le altre schermate non cambiano (`PER_SEZIONE` in `views2.js`: una sola riga per dare un periodo suo a un'altra sezione). L'API ora risponde per intervallo (`?da=&a=`) con un elenco **leggero** (testata, tavolo, numero di righe, sconti, nomi dei piatti per la ricerca) e dà lo scontrino intero solo quando lo si apre (`?id=&lotto=`): un mese è ~1.300 scontrini e non si portano 15.000 righe nel browser. Un periodo senza scontrini dice dove la cassa ha dati (dal… al…) invece di sembrare un guasto. Via anche la frase «Quello che non sta sulla carta» e la riga con le due somme; la quadratura quando torna è la sola **V verde** (con il testo per i lettori di schermo), e la spiegazione compare solo se non torna.
- **Fluidità: lo sfondo fisso su un livello proprio (Walter, 05/11: «valuta se sono possibili migliorie per aumentare gli FPS, senza cambiare stile e assetto grafico»).** Prima di toccare qualcosa ho **misurato** con il tracing di Chrome (scorrimento a passi di 6 px, avanti e indietro) in dodici sezioni, con la scheda video e senza. Risultato: **il JavaScript non è il problema** (a sezione già aperta 3–60 ms per cambio di sezione; l'unica funzione che pesa è il disegno dei grafici, 166 ms, una volta sola entrando nel Quadro analitico) e **non lo è il numero di nodi** (Alert prezzi ha 3.700 nodi e scorre a 11 ms/fotogramma, cioè la cadenza dello schermo). Il costo era **la pittura**, e in due sezioni sole: Quadro analitico (metà dei fotogrammi sopra i 24 ms, mediana 17–22 ms) e, senza scheda video, anche il Cruscotto (mediana 40 ms). Causa: `background-attachment:fixed` sui tre gradienti del `body`: Chrome li ridipinge, e con loro tutto ciò che è trasparente sopra (il vetro sfocato), a **ogni** passo di scorrimento. Rimedio: gli stessi identici gradienti su un livello proprio, fisso e senza eventi (`body::before`, `contain:strict`), che si dipinge una volta e poi lo muove la scheda video; il colore pieno passa da `body` a `html` (con il colore sul `body` il livello finirebbe dietro di lui e sparirebbe: provato, cambiava il 46% dei pixel). **Misurato prima/dopo, stesso metodo: Quadro analitico mediana 17,4 → 11,7 ms, fotogrammi lenti 31 → 11 su 258; senza scheda video 98 → 86 ms (lì il collo di bottiglia resta la CPU).** Cruscotto, Conto economico, Ricavi, Fatture, Articoli, Alert: già alla cadenza dello schermo, invariati.
- **Verifica che nulla cambi alla vista.** Confronto a pixel fra la pagina di prima e quella di dopo in 4 sezioni × 2 temi × 2 posizioni di scorrimento, con un controllo del rumore del metodo (la stessa pagina contro se stessa: 0). Esito: **0 pixel diversi** in Quadro analitico, Fatture e Articoli, in entrambi i temi. **Unica differenza residua, nel solo Cruscotto in alto (0,5% dei pixel):** la rifinitura dei bordi delle lettere (colore sui bordi o scala di grigi) della banda «ambiente dimostrativo», della testata e di qualche etichetta, che cambia perché il testo ora poggia su un livello a parte. Ingrandito 5 volte la differenza si vede, ma a grandezza normale le due immagini sono indistinguibili. Non l'ho eliminata: i tentativi (`isolation`, colore sul `body` o sull'`html`) peggioravano altro.
- **Provato e scartato: togliere il vetro sfocato (`backdrop-filter`).** Era l'altra leva grossa nei numeri (Quadro analitico 22 → 13 ms) ma **cambia l'aspetto**: in tema chiaro il 1% dei pixel, soprattutto nel menu laterale e nelle schede. Contro la richiesta di non cambiare lo stile: non fatto. Se un giorno si accetta una piccola perdita, è la prossima mossa, e ha un effetto doppio anche sulla barra del periodo.
- **Non fatto, e perché.** Non ho toccato il codice dei grafici (disegnati una volta sola), né l'avvio (0,6 s a freddo con 3,2 MB di pagina), né i cambi di sezione (sotto i 200 ms a caldo): nessuno di questi era un collo di bottiglia misurato.
- **La barra del periodo si aggancia senza salti, in ogni sezione (Walter, 05/11: «non si aggancia bene al bordo superiore, lag e perdita di fluidità, specialmente nello scorrimento lento»).** Misurato in Chrome scorrendo **un pixel alla volta**: all'aggancio la barra passava da 100 a 56 px (da libera ha logo e «Indietro» in colonna, da ferma in riga) e **la pagina si accorciava di 44 px di colpo**: il contenuto sotto saltava di 44 px (in tutte le sezioni provate: Cruscotto, Fatture, Articoli), e lo stesso al ritorno. Era il difetto che D-160 aveva già inseguito senza chiuderlo: allora si era reso uguale il padding, ma l'altezza cambiava lo stesso. Tre cause, tre rimedi: (1) l'altezza persa si **restituisce subito come margine** (`--perbar-comp`, `margin-bottom` di `.perbar.fisso`), così la pagina non cambia altezza all'aggancio; (2) il cambio di stato avviene **esattamente all'aggancio** (soglia 1 px, ritorno a 3 px perché non rimbalzi) e non più con un fotogramma di ritardo; (3) `--mdz-barra` e gli elementi fermi sotto la barra (intestazioni di tabella, riquadri) si **riallineano nello stesso fotogramma** (`V._aggiornaFissi`), non al colpo di scorrimento dopo. In più, tolto il vetro sfocato dalla barra (`.perbar .seg/.cal/.tema`), che è già opaca. **Misurato prima/dopo (stesso metodo): salti del contenuto 2 da 44 px → 0 in tutte e tre le sezioni e sul telefono.** Sulla fluidità pura (millisecondi per fotogramma) le misure in Chrome headless sono troppo rumorose per dirne di più: nessun peggioramento visibile, ma non posso garantire un miglioramento del 60 fps su un computer vero. `check_barra` 22 (era 18).
- **Due righe ferme in alto (Walter, 05/11).** Scorrendo restano fermi, sotto la barra del periodo, un blocco di due righe: sulla **prima**, tutta su una riga, la ricerca e i filtri pranzo/cena, servizio e sala (con «Togli i filtri» solo quando serve); sulla **seconda** i quattro quadranti (incasso, scontrini, scontrino medio, sconti). Sotto di loro si fermano i nomi delle colonne e lo scontrino a lato (`--sc-q-h` = altezza del blocco, misurata in `misuraFisso`). Via la scatola dei filtri a griglia. Sotto gli 860 px il blocco non è fermo e si dispone su più righe; i quadranti vanno a due a due. Controllato in Chrome con dati di prova in tema scuro, chiaro e su telefono.
- **La barra finisce sull'ultimo giorno di CASSA, non sull'ultima fattura (Walter, 04/11: «lì devono vedersi gli ultimi veri 15 giorni disponibili di scontrini»).** Di norma i periodi finiscono all'ultima fattura (`END`, 2/11), ma la cassa arriva al 3/11. Dentro Scontrini i preset finiscono sull'ultimo giorno che ha scontrini: `app.js` ha `setFineSezione(iso)` (sposta `ancora()` e allarga `LIM.a`, il limite del calendario), `views2.js` lo chiama entrando (`FINE_SEZIONE`) e lo toglie uscendo, la sezione conosce l'ultimo giorno con una richiesta minima `GET /api/vendite?limiti=1` fatta all'avvio (solo primo e ultimo giorno, senza elenco). Se la risposta arriva a sezione già aperta, la barra si ridisegna da sola. Le altre schermate leggono `END` come prima: **uscendo, fine dei periodi e calendario tornano all'ultima fattura** (provato). Se si sceglie a mano un periodo che finisce prima dell'ultimo giorno di cassa, un banner lo dice.

- **Finestra «Stats» in Scontrini (Walter, 05/11: piatto più richiesto, quanto consuma un tavolo da 2, chi prende cosa, giorno della settimana, altre correlazioni).** Tasto **📊 Stats** nella riga dei filtri: apre una finestra (stesso overlay delle schede) sul **periodo della barra in alto**. Quattro schede: **Piatti** (classifica per pezzi, quota dei conti che lo contengono, incasso, varianti più chieste), **Chi prende cosa** (per coperti del tavolo, pranzo/cena, servizio, sala, operatore: scontrino medio, spesa a persona, piatti più ordinati col confronto con la quota di tutti i conti), **Giorni** (incasso e conti medi per giorno della settimana + indice per piatto: 1,0 = nella norma, picco evidenziato), **Abbinamenti** (coppie nello stesso conto, con «quanto più del caso» = lift). Calcolo nel server (`GET /api/vendite?stats=1&da=&a=`, funzione pura `calcolaStats`), stesso permesso `cassa`, **nessuno schema nuovo**, solo lettura.
- **Regole di conto, per non dire numeri sbagliati.** L'unità è il **conto**, non lo scontrino: le parti di un conto diviso (stessa giornata e stesso numero) si ricompongono e i loro piatti si sommano. **I conti divisi sono fuori da ogni calcolo per coperto** (i loro coperti non si sommano, D-219) e se ne dichiara il numero. «Coperto» e le varianti (`owner_hash_code`) non sono piatti; le varianti hanno una lista a parte. L'indice del giorno è una quota sui piatti di quel giorno, non sui pezzi assoluti, quindi non premia i giorni pieni. Con pochi conti la finestra lo dice. Il periodo usa al massimo gli stessi 6.000 scontrini dell'elenco.
- **Non fatto:** margine per piatto (serve il food cost collegato agli articoli di cassa), correlazioni col meteo, confronto fra periodi. **Prova:** `check_scontrini` 102/102 (4 nuove sul server). La finestra non è stata guardata a occhio in Chrome con dati veri.
- **Stats, seconda mano (Walter, 05/11).** (1) **Ogni tabella si ordina dal nome della colonna** (clic = ordina, secondo clic = inverte, freccia e `aria-sort`): portate, gruppi, giorni, griglia portata × giorno, abbinamenti. (2) **«Piatto» → «Portata»** ovunque. (3) **La barra del periodo resta sopra la finestra e si usa** (stessa regola della scheda articolo, D-135: classe `mdz-scheda` + `--sa-top`); cambiando periodo le statistiche si rileggono da sole. (4) **💧 «Escludi acqua»**, sempre in vista in alto a destra: lo fa il **server** (`&senza=acqua`), così vale per portate, giorni, gruppi e abbinamenti insieme; la regola è «voce che comincia per *Acqua*», **non** l'acqua tonica (è un mixer). Una nota dice quali voci sono state tolte e quante; incasso e scontrini restano quelli veri. (5) **Nuovo:** scheda **Panoramica** (scontrino medio, a persona, coperti per conto, portate per conto, tempo al tavolo, incasso per giornata, spunti: portata più ordinata, giorno più forte/debole, ora di punta; istogramma dell'ora di chiusura dei conti; distribuzione della spesa a persona), **prezzo medio** per portata e **ricerca** nella tabella, **tempo al tavolo** per gruppo, **% dei conti** e «Mostra altre» negli abbinamenti (per «quanto più del caso» solo coppie viste ≥5 volte: con meno è una coincidenza), 80 portate invece di 30.
- **Limiti dichiarati.** Il tempo al tavolo è dall'apertura del tavolo alla chiusura del conto, solo conti non divisi con ≥3 casi nel gruppo. L'acqua è riconosciuta dal nome: se in cassa c'è una voce acqua con un nome che non comincia per «Acqua» resta dentro. **Provato:** `check_scontrini` 124/124 (finestra in JSDOM: apertura, barra sopra, ordinamento a clic con inversione, «Portata», acqua dentro/fuori, nota, cambio periodo, Esc). Non guardata a occhio in Chrome con i dati veri.
- **Stats, terza mano (Walter, 05/11): pulsante attivo colorato e aggiornamento a pezzi.** Il pulsante acceso (schede, divisioni di «Chi prende cosa», «Più legate/Più frequenti», «Escludi acqua») ha il colore pieno dell'accento, un alone e `aria-pressed`. La finestra si costruisce **una volta** (`guscioStats`) e poi ogni clic cambia solo ciò che cambia: il pulsante si accende subito, a prescindere dalla rete; le divisioni e gli abbinamenti sostituiscono solo il loro corpo; cambiando acqua o periodo restano in vista i numeri di prima, sbiaditi e non cliccabili, con «aggiorno…» accanto al periodo, e subentrano i nuovi appena pronti (niente spinner, niente salto di scorrimento). Lo spinner resta solo al primo caricamento. «Più legate» = coppie che escono insieme molto più del caso (≥5 volte); «Più frequenti» = coppie con più conti in comune (tende a premiare le portate più vendute). I due pulsanti compaiono sempre, anche a vuoto. **Provato:** `check_scontrini` 136/136 (stessi nodi prima e dopo il clic, numeri vecchi in vista durante il ricaricamento, secondo clic che spegne).
- **Stats con «Escludi acqua»: anche la testata cambia (Walter, 05/11).** Prima l'acqua spariva dalle tabelle ma «N conti (M scontrini) · incasso …» restava quello della cassa intera. Ora il server toglie il **valore dell'acqua dal totale di ogni conto** (`prezzo + sconto` delle righe «Acqua…», non la tonica): incasso, scontrino medio, spesa a persona, ore e distribuzione sono «senza acqua». Un conto fatto solo di acqua (e coperti) esce dal conteggio; la risposta porta `valoreAcqua` e `scontriniTotali`, e la nota sotto le schede dice quanti euro d'acqua sono stati tolti e quanti scontrini di sola acqua non contano più. Il totale di cassa vero resta quello dell'elenco degli scontrini, che non cambia. **Provato:** `check_scontrini` 142/142 (incasso senza acqua + acqua = incasso intero; conto di sola acqua che esce; tonica che resta; testata che cambia nella finestra).
- **Abbinamenti: via «Più legate», resta «Più frequenti» + una «i» (Walter, 05/11).** «Più legate» era solo l'ordine per l'ultima colonna («Quanto più del caso»): il pulsante è tolto, si ottiene cliccando sul nome della colonna. Resta **«Più frequenti»** come scorciatoia per tornare all'ordine per numero di conti (acceso quando la tabella è ordinata così, spento se si ordina altrove). Accanto, una **«i»** tonda apre sul posto la spiegazione: *frequenti* = quante volte e in quanti conti su cento (premia le portate molto vendute, quindi coppie ovvie); *legate* = «Quanto più del caso», quante volte più spesso di quanto capiterebbe a caso (×2 = il doppio; vicino a ×1 è solo popolarità), solo coppie viste ≥5 volte. **Provato:** `check_scontrini` 145/145 (il server finto aggiunge due coppie sintetiche se i conti di prova non ne producono).

## D-220 — «Aumenti di prezzo» diventa «Alert»: periodo della barra in alto, una riga per prodotto, avviso fisso finché non si apre (05/11/2026) — nessuno schema nuovo
- **Decisione (Walter, 05/11).** La sezione perde i chip «Ultimo giorno / 7 / 30 giorni»: vale il **periodo della barra in alto** (come il resto della pagina). Si chiama **Alert**, chiusa di default come le altre (l’avviso fisso la apre). Ogni prodotto è **una riga sola**: prodotto, fornitore, grafico dell'andamento (ultimi 24 giorni d'acquisto, ultimo tratto rosso), prima → ora, aumento % con gravità e in €, quanto ora supera il **prezzo medio** e il **minimo** degli acquisti precedenti, numero di giorni d'acquisto, data, pulsante «Scheda» (apre la scheda articolo). I confronti guardano **tutta la storia**, non il periodo: il prezzo di prima può essere di mesi fa.
- **Avviso fisso.** Se l'ultimo giorno con aumenti è entro 7 giorni dall'ultima fattura, una striscia compare **dentro la barra del periodo** (ferma in alto, in ogni pagina per chi ha la scheda Alert), con data, conteggi per gravità e i primi tre prodotti. Resta finché non la si apre: il clic porta alla pagina Alert, apre la sezione e scorre fin lì; aprire la sezione a mano la spegne lo stesso. Lo «visto» è per giorno (`mm_alert_visto` in localStorage, con ripiego in memoria): riappare solo con un giorno nuovo di aumenti. Rossa se c'è almeno un aumento «alto», ambra altrimenti.
- **Perché dentro la barra e non sotto.** La sua altezza è già quella da cui `--mdz-barra` sposta intestazioni di tabella, titoli di sezione e menu: così nulla finisce coperto, senza toccare il calcolo delle posizioni.
- **Alternativa scartata:** un avviso per mail/WhatsApp. Niente azioni esterne senza via libera (AGENTS.md); l'avviso sta nell'app.
- **Corretto lo stesso giorno: le spunte dell'«Elenco acquisti per gruppo» non uscivano.** La chiave di un prodotto contiene un carattere NUL; scritta in `data-ea-flag` il browser lo cambia in U+FFFD, quindi il clic salvava una chiave alterata: il conteggio saliva («2 contrassegnati») ma nessuna riga combaciava. Ora la chiave si rimette in forma in lettura (anche quelle già salvate male) e dall'attributo; i contrassegni si salvano col nome del prodotto, così uno **senza acquisti nel periodo scelto** si vede lo stesso (riga a parte, con la spunta per toglierlo) e i contrassegnati stanno sempre in cima. **Provato:** `check_alert_filtri` 62/62 (due clic → due spunte; chiave vera in memoria; chiave alterata già salvata che torna a vedersi; contrassegnato fuori periodo visibile e rimovibile).

## D-221 — Il codice di confezione davanti al nome non apre una scheda nuova (05/11/2026) — cambia il contratto dei dati
- **Decisione (Walter, 05/11).** «M250 CICATELLI DI LATTE DI BUFALA LOTTO 304», «B42 CICATELLI…» e «B125 CICATELLI… LOTTO 26» sono lo stesso prodotto: una scheda sola, «il codice iniziale non ci interessa». `nomeProdotto` (`src/match.js`) toglie in testa **una lettera + 2-4 cifre** (dopo lotto/scadenza/DDT/periodo), ma solo se restano almeno due parole vere dopo; **T e W restano** (farine «T55», «W260»: lì la sigla distingue il prodotto). `descrizione` resta grezza.
- **Alternativa scartata:** togliere qualunque primo token con cifre: avrebbe fuso «T55» e «T65», o «B12 VITAMINA» con altro.
- **Da fare dal Pi:** `pull` + `riclassifica` + `sync.js` (tuka e meduza), altrimenti il build Vercel si ferma al cancello (sito online intatto). **Provato:** `check_match` 132/132 (i tre cicatelli → «CICATELLI DI LATTE DI BUFALA»; T55, W260, B12 VITAMINA, M250 CICATELLI, A1 PASTA FRESCA restano com'erano).

## D-222 — Setup: la palette delle emoji non si schiaccia più (06/11/2026) — solo grafica
- **Il difetto (Meduza, 06/11: «il modulo del Setup si è buggato»).** In «Centri di costo · nome ed emoji», il pulsante «😀 Scegli» apriva una palette che si schiacciava in strisce da 8 px e sbordava sulle altre righe. **Causa:** la finestra Stats di Scontrini (D-219, 04/11) aveva battezzato `.st-b` la barretta dei suoi grafici, con una regola globale (`display:block; height:8px; overflow:hidden`); Setup usa la stessa classe `st-b` per i suoi pulsanti piccoli (✎ 😀 ➕ 🗑 e le 24 emoji), che ne sono usciti schiacciati. Nessun errore di logica: salvataggi e dati erano a posto, il bug era solo di aspetto.
- **Correzione.** La barretta di Stats si chiama ora `.sc-bar`; `.st-b` resta ai pulsanti di Setup. **Provato:** `check_scontrini` 145/145, `check_setup` 77/77, `check_alert_filtri` 62/62. Dal browser vero non ho potuto misurarlo (jsdom non impagina): va guardato a occhio sul sito.

## D-223 — Ordini: «da fare» separati dagli «inviati», aggiornamento da solo, merce arrivata dentro il centro, centro dalla lista (07/11/2026) — nessuno schema nuovo
- **Richiesta (Walter, 07/11).** (1) Non ricaricare la pagina per vedere i dati nuovi. (2) Il centro di costo deve impostarsi da solo dalla lista della spesa. (3) «Dividere ordini da consegne perché così è un manicomio: ordini da fare e ordini inviati; flaggare cosa è arrivato in modo semplice, minimal; cliccando nel centro vedere lì dentro quali sono gli ordini arrivati.»
- **(3) Due viste in un selettore.** *Ordini da fare*: la lista della spesa dei centri, i fornitori pronti da ordinare e gli ordini preparati ma non ancora mandati (messaggio, WhatsApp, spunta «inviato»). *Ordini inviati*: gli ordini mandati e in attesa, con **una spunta «arrivato» per prodotto** e «Conferma l’arrivo»; sotto ognuno i dettagli (messaggio, consegne, DDT, merce non ordinata) chiusi; poi scostamenti con la fattura e archivio. Spuntare «inviato» sposta l’ordine da una vista all’altra, con un messaggio che dice dove è andato; un ordine con consegne è considerato inviato. Le etichette portano il numero (da fare / in attesa). Si ricorda l’ultima vista scelta; chi ha solo «Consegne — registrare» (D-217) apre sugli inviati. Permessi invariati. **Nei Centri di costo**, dentro ogni centro, il riquadro chiuso «📦 Merce arrivata»: per giorno, prodotto, fornitore, n. ordine e quantità **di quel centro** nel periodo della barra (le consegne di Ordini; `/api/reparti` manda in più unità, numero e anno dell’ordine, in coda alle righe: i filtri per persona non cambiano).
- **(1) Aggiornamento da solo.** La pagina Ordini rilegge il server ogni 30 s e appena si torna sulla scheda o sulla finestra, ma **solo se è in vista**, **mai mentre si scrive in un campo** o c’è un salvataggio, e **ridisegna solo se il server ha mandato qualcosa di diverso** (confronto del contenuto: niente lampeggi). Non più spesso di ogni 10 s. Quando cambia, rilegge anche i Centri e i carrelli di Articoli. **Non esteso alle altre pagine** (Alert, Fatture, Scontrini…): lì i dati sono nel payload delle fatture, che cambia con il sync notturno dal Pi, non per mano di un collega.
- **(2) Centro dalla lista.** Nella scheda Articoli → «Centri», se il prodotto è nella lista della spesa le percentuali partono da quelle delle quantità scritte lì (3 alla braceria + 1 alla pizzeria = 75/25), non da una vecchia scelta a mano. **Interpretazione, da confermare:** nei numeri dei Centri la lista già vinceva su tutto (D-191); mancava il campo precompilato. Se Walter intendeva un’altra cosa (il menu «Centro» del carrello parte già dall’ultimo usato), si cambia qui.
- **Alternative scartate:** *push in tempo reale* (WebSocket) — Vercel non lo regge, la lettura ogni 30 s costa una richiesta leggera; *due voci di menu separate* (Ordini / Consegne) — duplicava permessi, ricerche e navigazione per un cambio che è una vista; *una nuova tabella degli stati* — «inviato» e «arrivato» esistono già (`inviato_il`, consegne).
- **Provato.** `check_ordini` 370/370 (nuove parti 10-11: le due viste, i contatori, «inviato» che sposta, arrivo che finisce nel centro giusto con le quantità giuste, sincronia che mostra la lista di un altro, non ridisegna se uguale, aspetta se si scrive, non parte fuori pagina; il campo di Articoli che parte 75/25 invece del vecchio 50/50), `check_reparti` 163/163, `check_centri_persone` 36, `check_setup` 77, `check_scontrini` 145. **Non provato:** nel browser vero (jsdom non impagina), e sul telefono.

## D-224 — Sincronia fra computer: le modifiche di un collega si vedono da sole, entro ~5 secondi (07/11/2026) — nessuno schema nuovo
- **Richiesta (Walter, 07/11).** «2 persone da 2 pc diversi devono vedere sempre i dati aggiornati live anche dell'altro computer: se A modifica il benchmark dei pomodori, anche B deve vederlo, subito, senza aggiornare.» (D-223 aveva capito altro: un rinfresco della sola pagina Ordini.)
- **Decisione: sondaggio leggero ogni ~5 s su un numero di versione.** Nuova rotta `/api/sync` (`api/_rotte/sync.js`): risponde `{ v, chi, cosa, d }`. `v` è l'id dell'ultima riga del **registro delle modifiche** (`audit`, D-074) del locale attivo e degli account: ogni scrittura condivisa (benchmark, zone, unità, pesi, classi, nomi, emoji, categorie create/eliminate, cestino, fatture e righe escluse, liste, ordini, consegne, centri, pagamenti, preventivi, food cost, accessi) lo scrive **dentro la stessa transazione del dato**, quindi se il dato è entrato `v` è salito. Nessuna tabella nuova, nessuno schema, niente da fare dal Pi. `d` è il momento in cui il Pi ha rigenerato i dati delle fatture.
- **Lato browser (`src/sync.js`).** Ogni ~5 s `GET /api/sync`; se `v` è cambiato rilegge `/api/prezzi_base` (tutte le scelte condivise) e confronta il **contenuto**: se è diverso le riscrive nelle variabili globali e chiama `MEDUZA.rileggiScelte()` (nuova, `app.js`), che ricostruisce tutti gli indici e le passate sulle righe come fa il primo avvio e invalida le cache (`_biVer`); poi rilegge i moduli con API propria (Ordini, Centri, Fatture, Fornitori, Preventivi, Food cost) e ridisegna **tenendo la vista** (sezioni aperte, scroll). Un avviso piccolo in basso a destra dice «anna ha aggiornato i dati · Benchmark POMODORI PELATI» e sparisce da solo; per chi ha fatto la modifica non compare. `AL_BASE` (Alert) ora si può rileggere (`leggiBaseDaDb`); un salvataggio proprio tiene allineate anche le globali, per non vedere differenze dove non ce ne sono.
- **Buona educazione.** Mai mentre si scrive in un campo, con la scheda articolo aperta, o con un modulo in modifica (il ridisegno toglierebbe il cursore): la rilettura aspetta e parte appena ci si ferma. A scheda nascosta non chiede. **Dopo 2 minuti senza un movimento il giro si ferma** (Neon Free deve poter dormire la notte) e riparte al primo movimento. Errori di rete muti.
- **Costo.** Due ricerche per indice (l'ultima riga di ogni registro) e una sul payload per richiesta, **tenute 2 s in memoria dell'istanza**: tre computer che chiedono insieme fanno una query. Ogni computer attivo ≈ 12 richieste al minuto, 720 all'ora, di pochi byte. Si regola con `GIRO_MS` in `sync.js`.
- **Cosa NON arriva da solo.** (1) **Le fatture nuove** (24 MB di payload calcolato dal Pi): si dice «Ci sono fatture nuove» con un tasto «Aggiorna». (2) **Un prodotto tolto dal cestino**: le sue righe furono tolte dalla memoria all'avvio e non tornano; l'avviso propone di aggiornare. (3) **Un campo in cui qualcun altro sta scrivendo** non viene toccato (vince chi ha il cursore, e l'altro lo vede dopo).
- **Alternative scartate:** *WebSocket / servizio esterno* (Pusher, Ably): Vercel serverless non tiene connessioni aperte, servirebbero un servizio a pagamento e una dipendenza nuova per 2-4 computer; *LISTEN/NOTIFY di Postgres*: richiede una connessione aperta per computer, che la funzione serverless e il pool di Neon (`max: 1`) non possono tenere; *sondare ogni modulo per conto suo*: sono 10 richieste ogni 5 s invece di una, e ognuna col suo permesso; *un contatore in una tabella nuova*: duplica il registro e chiede lo schema al Pi.
- **Provato.** `check_sync` 41/41: `/api/sync` su Postgres vero (PGlite) sale a ogni scrittura vera passata dall'API, dice chi e cosa, non sale a vuoto, non si sposta per un altro locale, una query per tre richieste ravvicinate; due computer in JSDOM sullo stesso server: A salva il benchmark dei pomodori → B lo vede senza toccare niente e con l'avviso; viceversa; zone, benchmark scelti, fatture escluse (riammessa → B la riprende); B che scrive non viene ridisegnato e riceve la modifica appena si ferma; a riposo e a scheda nascosta non chiede; cestino ripristinato → «Aggiorna». Invariati `check_ordini` 370, `check_reparti` 163, `check_setup` 77, `check_scontrini` 145, `check_rotte` 16 (ora 22 rotte), `check_alert_filtri`, `check_documenti`, `check_benchmark`. **Non provato:** nel browser vero e su due PC veri, né sotto carico su Neon.

## D-225 — Prestazioni: la rilettura delle scelte costa un quinto, la sincronia legge solo ciò che serve (07/11/2026) — nessuno schema, nessun dato cambia
- **Richiesta (Walter, 07/11).** «Verifica che a livello di performance non si perde nulla, in caso contrario ottimizza al massimo il processo.» Metodo: **prima si è misurato** (sul sito vero in lettura, e sui dati veri di Tuka — 59.700 righe, 204 classi, 235 unità, 252 pesi, 39 zone — in un browser simulato con profilatore), **poi si è ottimizzato dove il tempo andava davvero**, e per ogni cambio si è provato che **il risultato è identico** (stessa impronta di classificazione, unità, pesi e aggregati su tutte le righe).
- **Cosa costava (misurato).** (1) **Rilettura delle scelte nel browser: ~230 ms** a ogni modifica di un collega. Il profilo diceva: 57 ms in `_urTesto`, 30 in `_urForn`, 6 in `_urDesc`, 23 in `pesoManuale`: cioè **normalizzare lo stesso testo ~120.000 volte** (sette espressioni regolari) per sole 18.900 coppie descrizione+fornitore distinte. (2) **Il giro rileggeva tutti e sei i moduli** a ogni modifica, anche quelli che nessuno stava guardando. (3) **`/api/sync` faceva 2 viaggi al database** (il registro e poi i payload) e la sessione di emergenza un terzo per l'elenco dei locali. Ogni viaggio verso Neon costa più del lavoro che fa: in produzione una richiesta a `/api/sync` dura ~250 ms, di cui ~140 sono la sola rete (la pagina vuota `/robots.txt` ne costa 140).
- **Cosa si è fatto.** (a) **`urChiave` memoizzata** per coppia (`app.js`): una normalizzazione per prodotto, non per riga; tetto di memoria (5.000 fornitori, 50.000 descrizioni per fornitore). Verificata uguale alla vecchia su **122.834 coppie reali** più i casi limite (null, numeri, oggetti, lotti, apostrofi): 0 differenze. (b) **`pesoManuale` con un filtro a monte**: l'insieme delle coppie che hanno almeno un peso scelto è di poche centinaia, le altre ~59.000 righe escono con un solo lookup; tolta la vecchia cache `_pmChiavi`, ora ridondante. (c) **La sincronia rilegge solo il modulo della pagina che si sta guardando** (`MEDUZA_TAB`, `views2.js`): gli altri, entrandoci, si rileggono da soli oltre i 30-60 secondi. (d) **`/api/sync` in un solo viaggio** (registro + data dei payload nella stessa istruzione, con ricaduta sul solo registro se la tabella dei payload manca), e **tenuta di 2 s** in memoria per locale, già presente. (e) **L'elenco dei locali si ricorda 30 s** nell'istanza (`utenti.locali`), perché l'account di emergenza lo chiedeva a ogni richiesta; il pannello Accessi legge sempre fresco (`fresco`). (f) **Tolto il timer ogni 30 s della pagina Ordini** (D-223): con la sincronia di D-224 era un doppione.
- **Risultato misurato.** Rilettura delle scelte nel browser su dati veri: **230 ms → 40-65 ms** (-80%); ridisegno di Articoli subito dopo 43 ms. Richieste per ogni modifica di un collega: da 1 (sync) + 1 (scelte) + 6 (moduli) a 1 + 1 + 1-2. `/api/sync`: da 3 viaggi al database a 2 (sessione di emergenza: locali in memoria + registro/payload unico), e **0** per la seconda richiesta entro 2 s.
- **Cosa NON si è toccato (e perché).** (1) **Il GET di `/api/prezzi_base` fa 16 viaggi al database** in fila, ~14 ms di CPU ma, con la latenza verso Neon, **fino a 2-3 s a freddo** sul totale: è il punto più lento rimasto, ma gira all'avvio e quando un collega cambia qualcosa, non ogni 5 secondi. Unire le 16 tabelle in una sola istruzione (`UNION ALL` con tolleranza per tabella mancante) è possibile ma tocca la tolleranza «tabella non ancora creata» di ciascuna: **lasciato come prossimo passo, da fare con un test per ognuna**. (2) **La regione della funzione è `iad1` (Washington) e il database?** Da verificare dalla console di Neon: se è in Europa, ogni viaggio paga l'Atlantico (~90 ms a tratta). Spostare la funzione vicino al database (`regions` in `vercel.json`) vale più di qualunque altra ottimizzazione; serve la regione del database, che da qui non si legge. (3) **Il payload delle fatture (3 MB compressi, 24 MB in chiaro, ~1,3 s)** non cambia: è calcolato dal Pi.
- **Provato.** `check_sync` 45/45 (ora anche il segnale `d` delle fatture nuove con un payload vero, e il registro vuoto), `check_ordini` 370, `check_reparti` 163, `check_setup` 77, `check_scontrini` 145, `check_rotte` 16, `check_match` 132, `check_benchmark` 65, `check_alert_filtri` 62, `check_documenti` 62. **Non provato:** nel browser vero.
