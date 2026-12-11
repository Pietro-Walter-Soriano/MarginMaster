-- MEDUZA · schema Postgres. Multi-tenant dal giorno zero (AGENTS.md): ogni tabella
-- nasce con tenant_id, nessuna scorciatoia "poi lo generalizziamo".
--
-- COSA E' RIGENERABILE E COSA NO. Distinzione che governa i backup (D-026):
--   fattura, riga, payload_cache  = CACHE. Si ricostruiscono dagli XML sul Pi.
--   fattura_documento             = CACHE anch'essa: e' l'XML stesso (D-075).
--   correzione                    = LAVORO UMANO. Non si ricostruisce da nulla.
--   (e con lei le altre tabelle segnate INPUT UMANO qui sotto, fattura_pagamento compresa)
-- Se questo database sparisce, si riesegue ingest+riclassifica+sync e torna identico,
-- tranne `correzione`. Quella tabella e' l'unica cosa da salvare fuori dal DB.
--
-- Perche' Postgres e non SQLite (rettifica dichiarata di D-026): il criterio 3 di D-026
-- ("il cliente pretende i suoi dati fuori dal nostro hardware") si e' realizzato al
-- contrario — e' il SITO che deve stare fuori dal Pi, perche' una demo cliente non puo'
-- dipendere da un Pi non presidiato e da una linea domestica. Il criterio scritto in
-- anticipo ha fatto il suo lavoro: la decisione non e' stata presa per stanchezza.

BEGIN;

CREATE TABLE IF NOT EXISTS tenant (
  tenant_id   text PRIMARY KEY,
  nome        text NOT NULL,
  piva        text,
  creato      timestamptz NOT NULL DEFAULT now()
);

-- Testata di fattura. Chiave (tenant_id, id_sdi): l'idSdi e' l'unico identificatore
-- assegnato da terzi e non ricostruito (D-031). Il numero fornitore si ripete fra anni
-- e fra sezionali, quindi come chiave sarebbe una collisione che aspetta.
CREATE TABLE IF NOT EXISTS fattura (
  tenant_id        text NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id_sdi           text NOT NULL,
  data             date NOT NULL,
  data_ricezione   date,
  numero           text,
  tipo_documento   text,
  fornitore        text,
  piva             text,
  e_nota_credito   boolean NOT NULL DEFAULT false,
  -- Il totale della fattura E' il netto a pagare (D-025), validato al centesimo su 257
  -- confronti col pannello. `importo_totale` resta accanto perche' quando i due
  -- divergono la divergenza e' un'informazione, non un errore da nascondere.
  netto_a_pagare   numeric(14,2) NOT NULL,
  importo_totale   numeric(14,2),
  ritenuta         numeric(14,2) NOT NULL DEFAULT 0,
  cessionario_nome text,
  causale          text,
  scadenza         date,
  agg              timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id_sdi)
);
CREATE INDEX IF NOT EXISTS fattura_data_idx ON fattura (tenant_id, data);
CREATE INDEX IF NOT EXISTS fattura_forn_idx ON fattura (tenant_id, piva, data);

-- Riga di dettaglio con i tre livelli di classificazione ACCANTO, non fusi (D-027):
-- L0 categoria/sottocategoria/classe · L1 conto · L2 referenza. Colonne separate
-- perche' il loro disaccordo e' cio' che dice dove il config e' cieco.
CREATE TABLE IF NOT EXISTS riga (
  tenant_id      text NOT NULL,
  id_sdi         text NOT NULL,
  n              int  NOT NULL,                -- posizione nel documento: rende la riga citabile
  descrizione    text NOT NULL,
  unita          text,                          -- vuota fa gruppo a se' negli alert (D-028)
  qty            numeric(14,4),
  totale         numeric(14,2) NOT NULL,
  prezzo_unitario numeric(16,6),
  codice_articolo text,
  aliquota_iva   numeric(6,2),
  -- L0
  categoria      text,
  sottocategoria text,
  classe         text,
  l0_fonte       text,
  -- L1
  conto          text,
  conto_fonte    text,
  -- L2
  ref_codice     text,
  ref_nome       text,
  ref_metodo     text,
  prezzo_kg      numeric(16,6),
  -- centro di lavoro: oggi "non_attribuito" su quasi tutto, e resta visibile
  centro         text,
  PRIMARY KEY (tenant_id, id_sdi, n),
  FOREIGN KEY (tenant_id, id_sdi) REFERENCES fattura (tenant_id, id_sdi) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS riga_cat_idx  ON riga (tenant_id, categoria);
CREATE INDEX IF NOT EXISTS riga_serie_idx ON riga (tenant_id, id_sdi);

-- Lotto fornitore estratto dall'XML (AltriDatiGestionali/TipoDato=LOTTO).
-- Non propagato fino a D-059 perche' senza scarichi era inutile. Ora serve
-- al modulo tracciabilita' preparati per collegare ingrediente → fattura.
-- NULL = lotto assente nell'XML (non stringa vuota).
ALTER TABLE riga ADD COLUMN IF NOT EXISTS lotto text;

-- IL LAVORO UMANO. Separato dalle righe di proposito: se stesse dentro `riga`, la
-- prossima riclassificazione lo sovrascriverebbe in silenzio. Qui una correzione
-- sopravvive a un ricarico completo, che e' l'unica ragione per cui questo DB esiste
-- invece del solito HTML rigenerato.
CREATE TABLE IF NOT EXISTS correzione (
  tenant_id  text NOT NULL,
  id_sdi     text NOT NULL,
  n          int  NOT NULL,
  campo      text NOT NULL,       -- categoria | conto | ref_codice | centro
  valore     text,
  chi        text NOT NULL,
  quando     timestamptz NOT NULL DEFAULT now(),
  nota       text,
  PRIMARY KEY (tenant_id, id_sdi, n, campo)
);

-- Payload del cruscotto per finestra temporale. E' una CACHE, e va detto perche'
-- esiste invece di calcolare le viste in SQL: il payload lo costruisce
-- `scripts/build_reale.js`, che e' l'UNICA implementazione delle metriche (D-033).
-- Una seconda implementazione in SQL divergerebbe dalla prima in silenzio, e il
-- primo posto in cui la divergenza si vedrebbe e' lo schermo del cliente.
-- Si conserva GIA' COMPRESSO: la funzione lo rimanda con Content-Encoding: gzip
-- senza toccarlo, quindi il limite di risposta serverless si misura sul gzip
-- (0,98 MB a 24 mesi) e non sui 10 MB del JSON.
CREATE TABLE IF NOT EXISTS payload_cache (
  tenant_id  text NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  finestra   text NOT NULL,                    -- '24m', '9m', 'tutto'
  generato   timestamptz NOT NULL DEFAULT now(),
  dal        date NOT NULL,
  al         date NOT NULL,
  fonte      text NOT NULL,                    -- 'aruba' = fatture vere; guardia lato API
  fatture    int  NOT NULL,
  righe      int  NOT NULL,
  byte_json  int  NOT NULL,
  -- VERSIONE DEL CONTRATTO che ha calcolato questo payload (D-049, config/contratto.js).
  -- Senza questa colonna, "il payload e' aggiornato?" si poteva rispondere solo guardando
  -- `generato` a occhio e confrontandolo con l'ora di un deploy: il 16/09 due finestre su
  -- quattro sono rimaste indietro e il sito ha servito codice nuovo su payload vecchio
  -- senza un errore da nessuna parte. Con la versione nel dato, api/dati.js risponde 409
  -- e pubblica.sh si rifiuta di deployare. Nullable per non rompere un database esistente
  -- al primo `schema.sql`: NULL significa "prodotto prima di D-049", e per i confronti
  -- vale come diverso da qualunque versione, quindi il primo sync lo sistema.
  contratto  text,
  -- ULTIMA VERIFICA RIUSCITA, che NON e' la stessa cosa di `generato` (23/09).
  -- `generato` e' quando questo payload e' stato SCRITTO. Ma il caso NORMALE del notturno
  -- e' il salto: zero fatture nuove in 30 giorni e nessuna regola cambiata, quindi niente
  -- da riscrivere e `generato` resta fermo. Misurare l'eta' dei dati su `generato`
  -- significa allora accusare di guasto un cron perfettamente vivo: il 23/09 il notturno
  -- e' girato alle 03:15 con esito ok/salto, e il cartello "DATI NON AGGIORNATI --
  -- l'aggiornamento automatico notturno non e' andato a buon fine" sarebbe comparso al
  -- cliente alle 20:57 dello stesso giorno. Un allarme che suona nei weekend e nelle
  -- settimane di calma dei fornitori e' un allarme che si impara a ignorare, e lo si
  -- ignorera' anche la notte in cui il cron e' morto davvero.
  -- Due fatti, due colonne: `generato` = eta' dei DATI, `verificato` = ultima volta che la
  -- catena Aruba->classificazione->database ha girato fino in fondo senza errori.
  -- La soglia delle 26 h sta su QUESTA. Nullable: NULL = riga prodotta prima della
  -- colonna, e chi legge ricade su `generato` (comportamento vecchio, mai un crash).
  verificato timestamptz,
  gz         bytea NOT NULL,
  PRIMARY KEY (tenant_id, finestra)
);

-- Le colonne sono nate dopo la tabella: `CREATE TABLE IF NOT EXISTS` non le aggiunge a un
-- database che esiste gia', e il sync morirebbe con "column contratto does not exist".
-- Idempotente, quindi restano qui per sempre invece di essere migrazioni da ricordare.
ALTER TABLE payload_cache ADD COLUMN IF NOT EXISTS contratto text;
ALTER TABLE payload_cache ADD COLUMN IF NOT EXISTS verificato timestamptz;

-- Riempimento all'indietro: su un database che esiste gia' le righe hanno `verificato`
-- NULL, e senza questo backfill il cruscotto ricadrebbe su `generato` fino al primo sync
-- utile -- cioe' proprio nei giorni di salto, che sono il caso che la colonna risolve.
-- L'unico valore onesto per una riga preesistente e' il momento in cui e' stata scritta.
UPDATE payload_cache SET verificato = generato WHERE verificato IS NULL;

-- Prezzi di riferimento inseriti dall'utente per gli alert variazioni.
-- NON E' UNA CACHE: e' input umano, non si rigenera dagli XML.
-- chiave = "<descrizione>|<fornitore>" — stessa chiave di alert_prezzi nel payload.
-- unita: unita di misura letta dal payload al momento del salvataggio; serve per
-- garantire che il confronto avvenga sulla stessa unita dei prezzi in fattura.
CREATE TABLE IF NOT EXISTS prezzi_base (
  tenant_id  text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  chiave     text          NOT NULL,
  prezzo     numeric(12,4) NOT NULL,
  unita      text,
  aggiornato timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, chiave)
);
-- Colonne aggiunte dopo la prima versione della tabella: idempotenti.
ALTER TABLE prezzi_base ADD COLUMN IF NOT EXISTS unita text;
-- Promemoria libero: "trovato a €X da Fornitore Y il gg/mm/aaaa"
ALTER TABLE prezzi_base ADD COLUMN IF NOT EXISTS note text;
-- PREZZO MASSIMO d'acquisto (D-083, 03/10): il limite che il cliente fissa a mano, "questo
-- prodotto di questo fornitore non deve costare piu' di". Input umano come il prezzo di
-- riferimento e con la stessa chiave (che porta l'unita'): il massimo vale sempre nella
-- stessa unita' dei prezzi in fattura. Una riga puo' avere solo il massimo (prezzo = 0).
ALTER TABLE prezzi_base ADD COLUMN IF NOT EXISTS massimo numeric(12,4);

-- ECCEZIONI dell'unita' di riferimento dei prodotti (D-064).
-- NON E' UNA CACHE: e' l'elenco scritto dal cliente, non si rigenera dagli XML.
-- La regola base non sta qui ma nel codice (src/app.js, `unitaRif`): FOOD -> KG,
-- BEVERAGE -> LT. Qui solo cio' che fa eccezione, una riga per (descrizione, fornitore)
-- COME SCRITTI IN FATTURA: il confronto normalizzato (maiuscole, spazi, apostrofi, forma
-- societaria) lo fa l'app alla lettura, cosi' il testo resta leggibile e la
-- normalizzazione puo' cambiare senza migrare i dati. Non tocca i fatti della fattura:
-- quantita' e prezzi restano nell'unita' del fornitore (D-028).
CREATE TABLE IF NOT EXISTS unita_riferimento (
  tenant_id   text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  descrizione text        NOT NULL,
  fornitore   text        NOT NULL,
  unita       text        NOT NULL,
  chi         text,
  quando      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, descrizione, fornitore)
);

-- ZONA ASSEGNATA A MANO (D-090): la provenienza di un prodotto che la fattura non dice
-- (Polpo › «Categoria non riconosciuta» → Senegal). NON E' UNA CACHE: e' la scelta del
-- cliente, non si rigenera dagli XML. Una riga per (gruppo, descrizione, fornitore) COME
-- SCRITTI IN FATTURA, come `unita_riferimento`: il confronto normalizzato lo fa l'app alla
-- lettura, cosi' la fattura nuova con la stessa descrizione dello stesso fornitore prende la
-- zona da sola. Mai sulla sola descrizione: «POLPO T6 IQF» di due fornitori puo' venire da
-- due mari diversi. La zona deve essere una di quelle del gruppo in config/merceologia.json.
CREATE TABLE IF NOT EXISTS zona_manuale (
  tenant_id   text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  gruppo      text        NOT NULL,
  descrizione text        NOT NULL,
  fornitore   text        NOT NULL,
  zona        text        NOT NULL,
  chi         text,
  quando      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, gruppo, descrizione, fornitore)
);

-- SOTTOGRUPPI CREATI DAL CLIENTE (D-200): le zone che un gruppo non ha in config/merceologia.json
-- (Mazzancolla › «Sgusciata 20/30»). NON E' UNA CACHE: e' la scelta del cliente, non si rigenera. Il
-- prodotto ci entra a mano, con `zona_manuale` (stessa tendina delle zone del Polpo); questa tabella
-- dice solo QUALI voci esistono per il gruppo, cosi' una voce vuota resta li' in attesa. Rinominarla o
-- toglierla riscrive o cancella anche le righe di `zona_manuale` di quel gruppo (nella stessa transazione).
CREATE TABLE IF NOT EXISTS zona_voce (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  gruppo    text        NOT NULL,
  zona      text        NOT NULL,
  chi       text,
  quando    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, gruppo, zona)
);

-- NOMI SCELTI DAL CLIENTE (D-207): il nome MOSTRATO di una macro, categoria, sottocategoria o gruppo. NON E' UNA CACHE: e' la scelta del
-- cliente. Il nome di sistema (`voce`, quello del config) resta la chiave di tutto il resto (benchmark scelti, sottogruppi, centri di
-- ricavo, permessi): si traduce solo alla lettura, nel browser. `padre` = la categoria, solo per le sottocategorie (lo stesso nome puo'
-- stare in due categorie); '' per gli altri livelli. Due voci dello stesso livello non hanno lo stesso nome mostrato.
CREATE TABLE IF NOT EXISTS nome_voce (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  livello   text        NOT NULL CHECK (livello IN ('macro','categoria','sottocategoria','gruppo')),
  padre     text        NOT NULL DEFAULT '',
  voce      text        NOT NULL,
  nome      text        NOT NULL,
  chi       text,
  quando    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, livello, padre, voce),
  UNIQUE (tenant_id, livello, padre, nome)
);

-- EMOJI SCELTE DAL CLIENTE (D-209): l'icona di una macro, categoria, sottocategoria o gruppo, scelta quando la voce si crea (o dopo, da Setup).
-- Vince su quella del config. Si cerca per NOME (come il dizionario del config): `padre` resta vuoto. Input umano, non una cache.
CREATE TABLE IF NOT EXISTS voce_emoji (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  livello   text        NOT NULL CHECK (livello IN ('macro','categoria','sottocategoria','gruppo')),
  padre     text        NOT NULL DEFAULT '',
  voce      text        NOT NULL,
  emoji     text        NOT NULL,
  chi       text,
  quando    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, livello, padre, voce)
);

-- VOCI CREATE DAL CLIENTE (D-214): macro, categorie, sottocategorie e gruppi che il config non conosce, creati da Setup anche senza nessun
-- prodotto dentro (una categoria creata solo da uno spostamento esiste gia' via classe_manuale). Input umano. `padre` = la categoria di una
-- sottocategoria, la sottocategoria di un gruppo; '' per macro e categorie. `macro` = la macro di appartenenza (per una macro, se stessa).
CREATE TABLE IF NOT EXISTS voce_creata (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  livello   text        NOT NULL CHECK (livello IN ('macro','categoria','sottocategoria','gruppo')),
  padre     text        NOT NULL DEFAULT '',
  voce      text        NOT NULL,
  macro     text,
  chi       text,
  quando    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, livello, padre, voce)
);

-- D-215: una macro creata da Setup si COMPORTA come una macro del config (FOOD = cibo in kg con benchmark e food cost; BEVERAGE = bevande in
-- litri; ATTREZZATURE E MATERIALI = benchmark; NULL = solo spesa, come Utenze o Manutenzioni). Il programma decideva dal nome: ora dalla famiglia.
ALTER TABLE voce_creata ADD COLUMN IF NOT EXISTS comporta text;

-- CATEGORIE, SOTTOCATEGORIE E GRUPPI ELIMINATI (D-209): non si cancella niente dalle fatture. La voce eliminata diventa una REGOLA di
-- rinvio: ogni prodotto che la classificazione (automatica o a mano) mette li' va nella destinazione scelta, anche per le fatture che
-- arriveranno. Ripristinare = togliere la regola. `padre` = la categoria, solo per una sottocategoria; '' per gli altri.
CREATE TABLE IF NOT EXISTS voce_eliminata (
  tenant_id  text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  livello    text        NOT NULL CHECK (livello IN ('categoria','sottocategoria','gruppo')),
  padre      text        NOT NULL DEFAULT '',
  voce       text        NOT NULL,
  dest_cat   text        NOT NULL,
  dest_sub   text        NOT NULL,
  dest_grp   text,
  dest_macro text,
  chi        text,
  quando     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, livello, padre, voce)
);

-- CESTINO DEI PRODOTTI (D-209): un prodotto (descrizione + fornitore, come zone e unita') cestinato esce da Articoli, prezzi, alert e
-- preventivi, anche per le fatture che arriveranno con la stessa descrizione. Per 30 giorni si ripristina dal Cestino di Articoli; dopo,
-- la voce non e' piu' ripristinabile e non si vede piu' (l'esclusione resta). Le righe delle fatture NON si cancellano: sono il documento
-- fiscale e il Pi le riscrive a ogni sync, quindi toglierle da qui tornerebbero la notte dopo e i totali non combacerebbero con l'XML.
CREATE TABLE IF NOT EXISTS prodotto_cestinato (
  tenant_id   text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  descrizione text        NOT NULL,
  fornitore   text        NOT NULL,
  prodotto    text,
  categoria   text,
  chi         text,
  quando      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, descrizione, fornitore)
);

-- CLASSIFICAZIONE SCELTA A MANO (D-144): un prodotto spostato dalla sua scheda in un'altra
-- categoria › sottocategoria › gruppo, anche nuovi. NON E' UNA CACHE: e' la scelta del cliente,
-- non si rigenera dagli XML e vince sulla classificazione automatica. Una riga per (descrizione,
-- fornitore) COME SCRITTI IN FATTURA, come `zona_manuale`: il confronto normalizzato lo fa l'app
-- alla lettura, e la fattura nuova con la stessa descrizione dello stesso fornitore va da sola
-- nello stesso posto. `gruppo` NULL = senza gruppo. `macro` serve solo a una categoria che il
-- config non conosce (nuova): dice in quale macro sta (FOOD, BEVERAGE...).
CREATE TABLE IF NOT EXISTS classe_manuale (
  tenant_id      text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  descrizione    text        NOT NULL,
  fornitore      text        NOT NULL,
  categoria      text        NOT NULL,
  sottocategoria text        NOT NULL,
  gruppo         text,
  macro          text,
  chi            text,
  quando         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, descrizione, fornitore)
);

-- FATTURA ESCLUSA DAI PREZZI (D-154): il cliente toglie una fattura dal calcolo dei prezzi (minimo, massimo,
-- medio, benchmark, grafici, variazioni, food cost) perche' ha un «errore di prezzo». La fattura e' vera: la spesa
-- e le quantita' restano nei totali. NON E' UNA CACHE: e' la scelta del cliente, non si rigenera dagli XML. Una riga
-- = esclusa; togliere la riga la rimette. Nessuna FK verso `fattura` (e' cache e si riscrive dal Pi), come
-- `fattura_pagamento`. `motivo` e' facoltativo.
CREATE TABLE IF NOT EXISTS fattura_esclusa (
  tenant_id   text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id_sdi      text        NOT NULL,
  motivo      text,
  chi         text,
  quando      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id_sdi)
);

-- RIGA ESCLUSA DAI PREZZI (D-175): come `fattura_esclusa` (D-154) ma per UNA riga: serve quando una fattura ha un
-- prezzo sbagliato su una riga e un acquisto giusto dello stesso articolo su un'altra, e escludere la fattura
-- toglierebbe anche il prezzo giusto. NON E' UNA CACHE: e' la scelta del cliente. La riga si riconosce per
-- (fattura, descrizione normalizzata maiuscola a spazi singoli, totale in centesimi) e non per posizione: la
-- posizione dipende dall'ordine con cui il Pi riscrive `riga`, il contenuto no. Due righe identiche nella stessa
-- fattura (stessa descrizione e stesso totale) hanno lo stesso prezzo e si escludono insieme. Nessuna FK verso
-- `fattura` (e' cache), come `fattura_esclusa`. `motivo` e' facoltativo.
CREATE TABLE IF NOT EXISTS riga_esclusa (
  tenant_id    text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id_sdi       text        NOT NULL,
  descrizione  text        NOT NULL,
  totale_cent  bigint      NOT NULL,
  motivo       text,
  chi          text,
  quando       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id_sdi, descrizione, totale_cent)
);

-- BENCHMARK SCELTO A MANO (D-180): in un confronto di prezzi (gruppo + zona + unita', oppure lo stesso articolo) il benchmark
-- automatico e' il prezzo piu' basso dei 12 mesi; qui la persona sceglie invece QUALE PRODOTTO (fornitore + descrizione) fa da
-- benchmark, e vale il suo minimo dei 12 mesi. NON E' UNA CACHE: e' la scelta del cliente. `chiave` e' la chiave del confronto
-- come la costruisce l'app (tipo G/A, sottocategoria, gruppo, zona, unita'; separatore «¦»), `descrizione` e `fornitore` sono
-- COME SCRITTI IN FATTURA. Una riga per confronto: sceglierne un'altra sostituisce, «torna automatico» la cancella.
CREATE TABLE IF NOT EXISTS benchmark_scelto (
  tenant_id   text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  chiave      text        NOT NULL,
  descrizione text        NOT NULL,
  fornitore   text        NOT NULL,
  chi         text,
  quando      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, chiave)
);

-- UNITA' DI MISURA ASSEGNATA A MANO (D-093): l'unita' delle righe che in fattura non ce
-- l'hanno (UM vuota o «N/D»). NON E' UNA CACHE: e' la scelta del cliente, non si rigenera
-- dagli XML. Una riga per (descrizione, fornitore) COME SCRITTI IN FATTURA, come
-- `zona_manuale`: il confronto normalizzato lo fa l'app alla lettura, e vale anche per le
-- fatture che arriveranno. Riempie un buco e basta: una riga che un'unita' ce l'ha la
-- tiene, perche' rietichettarla senza convertire sbaglierebbe il prezzo (D-064).
CREATE TABLE IF NOT EXISTS unita_manuale (
  tenant_id   text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  descrizione text        NOT NULL,
  fornitore   text        NOT NULL,
  unita       text        NOT NULL,
  chi         text,
  quando      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, descrizione, fornitore)
);

-- PESO DI UN CIBO CONTATO A PEZZI (D-114): il cibo si misura in KG, e quanto pesa un'unita'
-- della fattura (PZ, CT, buste...) lo dice la descrizione («PATATE STEAKHOUSE 2.5K»). L'app
-- lo legge da sola; qui sta solo la scelta di una PERSONA: quale dei pesi letti vale quando
-- la descrizione ne dice piu' d'uno (kg per unita'), oppure contare come in fattura (kg
-- NULL). NON E' UNA CACHE: non si rigenera dagli XML. Una riga per (descrizione, fornitore,
-- unita') COME SCRITTI IN FATTURA, come `unita_manuale`: il confronto normalizzato lo fa
-- l'app alla lettura. L'unita' e' nella chiave: lo stesso articolo a PZ e a CT pesa diverso.
CREATE TABLE IF NOT EXISTS peso_manuale (
  tenant_id   text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  descrizione text        NOT NULL,
  fornitore   text        NOT NULL,
  unita       text        NOT NULL,
  kg          numeric,
  chi         text,
  quando      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, descrizione, fornitore, unita)
);
-- NON SOLO KG (D-136): si puo' scegliere di contare in un'altra unita' letta nella descrizione o scritta a
-- mano («UOVA 30PZ» a NR = 30 PZ per NR, «PANNA 1LT» a PZ = 1 LT per PZ). Allora `kg` e' quante `a_unita`
-- per unita' della fattura; NULL = KG, com'era.
ALTER TABLE peso_manuale ADD COLUMN IF NOT EXISTS a_unita text;

-- LO SCARTO % DI UN PRODOTTO (Walter, 09/11): scritto in una distinta del Food cost, si ricorda per descrizione + fornitore COME IN FATTURA e si
-- ripropone la volta dopo; la scheda dell'articolo lo mostra con il prezzo reale al netto dello scarto. Input umano: non si rigenera dagli XML.
CREATE TABLE IF NOT EXISTS scarto_prodotto (
  tenant_id   text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  descrizione text        NOT NULL,
  fornitore   text        NOT NULL,
  scarto      numeric     NOT NULL,
  chi         text,
  quando      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, descrizione, fornitore)
);

-- I SOTTOPRODOTTI DI UN PRODOTTO (Walter, 10/11, D-232): una pistola o una mezzena si compra intera (un solo articolo in fattura) e si divide in tagli
-- scelti dalla persona, con nomi liberi: «60% lombata, 40% polpa, e picanha». Una riga per taglio, legata al prodotto per descrizione + fornitore
-- COME SCRITTI IN FATTURA (come scarto_prodotto e peso_manuale: il confronto normalizzato lo fa l'app alla lettura). `resa` = percentuale del peso
-- dell'intero (la somma non supera 100: il resto e' calo). `valore` = coefficiente facoltativo per il costo (1 = a peso; 2 = al kg vale il doppio).
-- Input umano: non si rigenera dagli XML.
CREATE TABLE IF NOT EXISTS sottoprodotto (
  tenant_id   text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  descrizione text        NOT NULL,
  fornitore   text        NOT NULL,
  nome        text        NOT NULL,
  resa        numeric     NOT NULL,
  valore      numeric     NOT NULL DEFAULT 1,
  ordine      integer     NOT NULL DEFAULT 0,
  chi         text,
  quando      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, descrizione, fornitore, nome)
);

-- Traccia delle sincronizzazioni: senza, "il sito e' aggiornato?" e' un'opinione.
CREATE TABLE IF NOT EXISTS sync_log (
  id         bigserial PRIMARY KEY,
  tenant_id  text NOT NULL,
  quando     timestamptz NOT NULL DEFAULT now(),
  fatture_in int NOT NULL DEFAULT 0,
  fatture_nuove int NOT NULL DEFAULT 0,
  righe_in   int NOT NULL DEFAULT 0,
  finestre   text,
  ms         int,
  esito      text NOT NULL
);

-- ---------------------------------------------------------------------------
-- MODULO TRACCIABILITA' PREPARATI (D-059)
-- Schede digitali HACCP: ogni preparazione (brodo, sugo, ecc.) genera un
-- numero di lotto interno e traccia le materie prime usate con relativo
-- lotto fornitore. Sostituisce il registro cartaceo Mod 9.01.
-- NON E' UNA CACHE: e' input umano, non si rigenera dagli XML.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS preparazione (
  tenant_id   text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id          bigserial   NOT NULL,
  -- Lotto interno generato automaticamente (es. "026-20-09, BRODO DI PESCE"),
  -- editabile dallo chef dopo la creazione.
  lotto_interno text      NOT NULL,
  nome        text        NOT NULL,   -- nome descrittivo del preparato
  data_prep   date        NOT NULL,   -- data di preparazione
  note        text,
  chi         text        NOT NULL,   -- utente che ha creato la scheda
  creato      timestamptz NOT NULL DEFAULT now(),
  modificato  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS preparazione_data_idx ON preparazione (tenant_id, data_prep);
CREATE INDEX IF NOT EXISTS preparazione_lotto_idx ON preparazione (tenant_id, lotto_interno);

CREATE TABLE IF NOT EXISTS preparazione_ingrediente (
  tenant_id         text        NOT NULL,
  preparazione_id   bigint      NOT NULL,
  n                 int         NOT NULL,   -- posizione nella scheda (1, 2, 3...)
  descrizione       text        NOT NULL,   -- nome materia prima
  qty               numeric(14,4),
  unita             text,
  -- Collegamento opzionale alla riga di fattura da cui proviene la materia prima.
  -- NULL se inserito manualmente (materia prima senza fattura in DB o lotto da etichetta).
  id_sdi            text,
  n_riga            int,
  -- Lotto fornitore: copiato da riga.lotto se disponibile, altrimenti inserito
  -- manualmente dal cuoco dall'etichetta fisica del prodotto.
  lotto_fornitore   text,
  note              text,
  PRIMARY KEY (tenant_id, preparazione_id, n),
  FOREIGN KEY (tenant_id, preparazione_id) REFERENCES preparazione (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS prep_ing_prep_idx ON preparazione_ingrediente (tenant_id, preparazione_id);

-- Allergeni del piatto finito (Reg. UE 1169/2011, 14 sostanze).
-- Array di codici stringa (es. '{"pesce","sedano","glutine"}').
-- NULL = non ancora compilato; array vuoto = nessun allergene dichiarato.
ALTER TABLE preparazione ADD COLUMN IF NOT EXISTS allergeni text[];

-- Modalità di conservazione del preparato: '+2' (+2°C refrigerato) o '-18' (-18°C congelato).
-- Default '+2'. Se '-18', la scheda riporta l'avviso di scongelamento a temperatura controllata.
ALTER TABLE preparazione ADD COLUMN IF NOT EXISTS conservazione text DEFAULT '+2';
-- Dal 06/10 anche 'amb' (temperatura ambiente). L'ABBATTIMENTO non coincide piu' col -18:
-- e' una scelta per il +2, obbligato per il -18 (si abbatte prima di congelare), escluso per
-- 'amb'. NULL = scheda nata prima della colonna: le API la leggono come (conservazione='-18'),
-- cioe' come si comportava allora, senza riscrivere righe di un registro HACCP.
ALTER TABLE preparazione ADD COLUMN IF NOT EXISTS abbattimento boolean;

-- Scheda di controllo prodotti abbattuti e stoccati (D-106): cio' che si scrive sul foglio prima
-- di stamparlo (D-105) — pezzi o peso, ora di inizio, data e ora di fine abbattimento, e le
-- correzioni ai dati che il foglio ricava dalla scheda del preparato. Si salva una cella alla
-- volta, appena si esce dalla cella (/api/abbattimento). Una riga per preparato
-- (`preparazione_id`) o per riga aggiunta a mano sul foglio (`preparazione_id` NULL).
-- `campi` = {colonna: valore} con le chiavi di ABB_COL in views_tracciabilita.js (tipo, ident,
-- pezzi, scad, abb, ini, fine, surg, scad2), valori stringa: "" = svuotata a mano, che non e'
-- «mai scritta» (la chiave assente lascia il valore che il gestionale ricava).
-- INPUT UMANO NON RIGENERABILE, come `preparazione`.
CREATE TABLE IF NOT EXISTS abbattimento_riga (
  tenant_id       text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id              bigserial   NOT NULL,
  preparazione_id bigint,
  campi           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  creato          timestamptz NOT NULL DEFAULT now(),
  modificato      timestamptz NOT NULL DEFAULT now(),
  modificato_da   text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, preparazione_id) REFERENCES preparazione (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS abbattimento_riga_prep_uq
  ON abbattimento_riga (tenant_id, preparazione_id) WHERE preparazione_id IS NOT NULL;

-- Lotto interno unico per tenant: e' il numero stampato su etichetta e registro HACCP, e due
-- schede con lo stesso lotto rendono ambiguo un richiamo. Lo fa rispettare l'INSERT di
-- /api/preparazioni (ON CONFLICT DO NOTHING + nuovo tentativo), non il SELECT che lo precede.
-- Blocco con EXCEPTION e non un CREATE UNIQUE INDEX secco: questo file lo applica sync.js a
-- OGNI giro, notturna compresa, prima delle fatture. Con lotti gia' duplicati in tabella
-- (input umano: da qui non si cancella niente) un indice secco fallirebbe ogni notte e
-- fermerebbe la sync delle fatture. Cosi' resta un WARNING, e l'indice nasce al primo giro
-- dopo che i duplicati sono stati sistemati a mano. ATTENZIONE: sync.js non stampa i WARNING.
-- Verifica: SELECT indexname FROM pg_indexes WHERE indexname = 'preparazione_lotto_uq';
DO $$
BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS preparazione_lotto_uq ON preparazione (tenant_id, lotto_interno);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'indice preparazione_lotto_uq NON creato (%): %', SQLSTATE, SQLERRM;
END
$$;

-- ---------------------------------------------------------------- accessi (D-072)
-- Utenti del gestionale con il loro livello: 1 = dirigente (vede tutto, gestisce gli
-- accessi), 2 e 3 = personale, con i permessi di `permesso_livello`.
-- NON E' UNA CACHE: e' input umano, lo scrive il pannello Accessi. Va nei backup.
-- L'account di emergenza (MEDUZA_USER / MEDUZA_PASS_HASH nell'ambiente Vercel) NON sta
-- qui: e' LV1 fisso e funziona anche col database giu', per non restare chiusi fuori.
-- `sessione` e' la versione delle sessioni: il cookie la porta con se', e cambiare
-- password o disattivare l'utente la incrementa, cosi' i cookie gia' emessi muoiono subito
-- invece che alla scadenza delle 12 ore.
CREATE TABLE IF NOT EXISTS utente (
  tenant_id       text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  username        text        NOT NULL,
  nome            text        NOT NULL,
  hash            text        NOT NULL,
  livello         smallint    NOT NULL CHECK (livello IN (1, 2, 3)),
  attivo          boolean     NOT NULL DEFAULT true,
  sessione        int         NOT NULL DEFAULT 1,
  creato          timestamptz NOT NULL DEFAULT now(),
  creato_da       text,
  aggiornato      timestamptz NOT NULL DEFAULT now(),
  aggiornato_da   text,
  ultimo_accesso  timestamptz,
  PRIMARY KEY (tenant_id, username)
);
-- Copia CIFRATA della password (D-073), accanto all'hash: il login usa solo l'hash, la
-- copia serve a far RILEGGERE le password all'account di emergenza dal pannello. AES-GCM
-- con una chiave ricavata da MEDUZA_COOKIE_SECRET, che sta solo nell'ambiente Vercel: chi
-- copia il database ha hash e cifrati, non le password. NULL = password impostata prima
-- del D-073: la si reimposta dal pannello.
ALTER TABLE utente ADD COLUMN IF NOT EXISTS segreto text;

-- Codice Telegram dell'utente (D-147): il bot @margin_master_bot lo riconosce da qui e gli
-- applica livello e permessi di Accessi, riletti a ogni messaggio. NULL = niente chat.
ALTER TABLE utente ADD COLUMN IF NOT EXISTS telegram_id text;
CREATE UNIQUE INDEX IF NOT EXISTS utente_telegram_uq ON utente (tenant_id, telegram_id) WHERE telegram_id IS NOT NULL;

-- Cosa puo' fare ciascun livello di personale. Una riga per (livello, permesso); una riga
-- assente vale il default scritto in api/_lib/permessi.js. Le righe non si cancellano: un
-- permesso tolto resta come `concesso = false`, cosi' si sa chi l'ha tolto e quando.
-- NON E' UNA CACHE: e' input umano. Il livello 1 non compare: vede e fa tutto, sempre.
CREATE TABLE IF NOT EXISTS permesso_livello (
  tenant_id      text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  livello        smallint    NOT NULL CHECK (livello IN (2, 3)),
  permesso       text        NOT NULL,
  concesso       boolean     NOT NULL,
  aggiornato     timestamptz NOT NULL DEFAULT now(),
  aggiornato_da  text,
  PRIMARY KEY (tenant_id, livello, permesso)
);

-- Eccezioni di UNA persona sopra il suo livello (D-148): una riga vince sul livello per quel
-- permesso, nessuna riga = la persona segue il livello. Togliere l'eccezione cancella la riga
-- (chi e quando restano nell'audit). Lo username segue i cambi di nome con ON UPDATE CASCADE.
-- NON E' UNA CACHE: e' input umano. Il livello 1 non ne ha: vede e fa tutto, sempre.
CREATE TABLE IF NOT EXISTS permesso_utente (
  tenant_id      text        NOT NULL,
  username       text        NOT NULL,
  permesso       text        NOT NULL,
  concesso       boolean     NOT NULL,
  aggiornato     timestamptz NOT NULL DEFAULT now(),
  aggiornato_da  text,
  PRIMARY KEY (tenant_id, username, permesso),
  FOREIGN KEY (tenant_id, username) REFERENCES utente (tenant_id, username) ON UPDATE CASCADE ON DELETE CASCADE
);


-- ------------------------------------------------------------- audit (D-074)
-- CHI HA SCRITTO COSA, SEMPRE. Ogni scrittura che arriva dal web lascia una riga qui,
-- dentro LA STESSA transazione del dato: se la traccia non si scrive, il dato non si
-- scrive. Una traccia "best effort" scritta dopo il COMMIT e' esattamente la traccia che
-- manca il giorno in cui serve (errore + traccia persa = nessuno sa cosa e' cambiato).
-- NON E' UNA CACHE ed e' APPEND-ONLY: non si aggiorna e non si cancella. E' l'unica
-- tabella, oltre a `correzione` e agli input umani, che non si puo' ricostruire da nulla.
--
-- `campi` = {campo: {da: ..., a: ...}} dei soli campi CAMBIATI: "cosa ha cambiato" deve
-- leggersi senza confrontare due righe a mano. Le password non entrano mai (ne' in chiaro
-- ne' in hash): si registra che sono state cambiate, non il valore.
-- `chiave` identifica la cosa toccata (id della scheda, chiave del prezzo, username):
-- testo e non FK, perche' un audit con una FK muore insieme alla riga che deve ricordare.
CREATE TABLE IF NOT EXISTS audit (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id        bigserial   NOT NULL,
  quando    timestamptz NOT NULL DEFAULT clock_timestamp(),
  chi       text        NOT NULL,   -- username (o account di emergenza)
  fonte     text        NOT NULL,   -- db | env
  livello   smallint,
  azione    text        NOT NULL,   -- crea | modifica | cancella
  entita    text        NOT NULL,   -- preparazione | prezzi_base | utente | permesso
  chiave    text        NOT NULL,
  etichetta text,                   -- nome leggibile della cosa toccata
  campi     jsonb,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS audit_quando_idx ON audit (tenant_id, quando DESC);
CREATE INDEX IF NOT EXISTS audit_cosa_idx   ON audit (tenant_id, entita, chiave, quando DESC);

-- Chi ha modificato per ultimo, sulla riga stessa: l'audit dice tutta la storia, ma
-- "ultima modifica di chi" si deve leggere senza una seconda query per ogni riga di elenco.
ALTER TABLE preparazione ADD COLUMN IF NOT EXISTS modificato_da text;
ALTER TABLE prezzi_base  ADD COLUMN IF NOT EXISTS chi text;

-- Documento ORIGINALE di ogni fattura (D-075): l'XML ricevuto via SdI, com'e' sul Pi in
-- data/reale/xml/<idSdi>.xml, compresso. Serve ad "Apri fattura" in Articoli e Alert
-- prezzi: la pagina si impagina da QUESTO file e non dalle nostre righe, altrimenti
-- "verificare i dati" vorrebbe dire confrontarli con se stessi. Il contenuto degli
-- allegati (i PDF di cortesia dei fornitori, ~220 MB su 8.000 fatture) resta sul Pi: qui
-- solo nome, formato e peso, in `allegati`. E' CACHE come fattura e riga: la ricarica
-- scripts/carica_documenti.js. Niente FK verso `fattura`: un documento non deve sparire
-- per un DELETE fatto altrove, e il Pi puo' caricarlo prima che sync.js scriva la testata.
CREATE TABLE IF NOT EXISTS fattura_documento (
  tenant_id  text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id_sdi     text        NOT NULL,
  xml_gz     bytea       NOT NULL,   -- l'XML senza il contenuto degli allegati, gzip
  sha256     text        NOT NULL,   -- del file sul Pi: uguale = non si ricarica
  byte_file  integer     NOT NULL,   -- peso del file sul Pi, allegati compresi
  allegati   jsonb       NOT NULL DEFAULT '[]',
  caricato   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id_sdi)
);

-- ---------------------------------------------------------------- preventivi (D-108)
-- Richieste di prezzo ad altri fornitori: si scelgono i prodotti, si sceglie a chi chiedere,
-- la lista parte via WhatsApp o e-mail dal telefono o dal PC di chi la manda (/api/preventivi).
-- Il gestionale non spedisce niente da se': apre WhatsApp o il programma di posta col testo
-- pronto e registra a chi e quando l'ha aperto.
-- La rubrica: i fornitori a cui chiedere, anche quelli da cui non si e' mai comprato (non
-- stanno nelle fatture). Almeno un recapito, lo pretende l'API. Il nome e' unico nel tenant a
-- meno di maiuscole: due «Rossi» nella rubrica sono la stessa persona scritta due volte.
-- INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS preventivo_fornitore (
  tenant_id     text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id            bigserial   NOT NULL,
  nome          text        NOT NULL,
  whatsapp      text,                    -- come l'ha scritto chi l'ha inserito; il link lo normalizza
  email         text,
  note          text,
  creato        timestamptz NOT NULL DEFAULT now(),
  modificato    timestamptz NOT NULL DEFAULT now(),
  modificato_da text,
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS preventivo_fornitore_nome_uq ON preventivo_fornitore (tenant_id, lower(nome));

-- Una richiesta = UNA lista di prodotti con il suo testo. Nasce al primo invio; gli invii dopo,
-- con la stessa lista, si appendono a lei. `righe` = [{k, prodotto, qta, unita, nota, rif}]:
-- `rif` e' il prezzo pagato all'ultimo acquisto quando il prodotto e' entrato nella lista
-- (p, u, f, d) e NON va mai nel messaggio: serve a confrontare le offerte che arriveranno.
-- `intro` e `chiusura` sono il testo prima e dopo la lista, come scritto quel giorno.
-- INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS preventivo_richiesta (
  tenant_id   text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id          bigserial   NOT NULL,
  righe       jsonb       NOT NULL,
  intro       text        NOT NULL DEFAULT '',
  chiusura    text        NOT NULL DEFAULT '',
  creato      timestamptz NOT NULL DEFAULT now(),
  creato_da   text,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS preventivo_richiesta_creato_idx ON preventivo_richiesta (tenant_id, creato DESC);

-- Ogni volta che una richiesta e' stata aperta in WhatsApp o nella posta per un fornitore.
-- Nome e recapito si COPIANO: cancellato o cambiato il fornitore in rubrica, resta scritto a
-- chi e a quale numero era partita. Per questo `fornitore_id` non ha FK.
CREATE TABLE IF NOT EXISTS preventivo_invio (
  tenant_id     text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id            bigserial   NOT NULL,
  richiesta_id  bigint      NOT NULL,
  fornitore_id  bigint,
  fornitore     text        NOT NULL,
  canale        text        NOT NULL,   -- whatsapp | email
  recapito      text        NOT NULL,
  inviato       timestamptz NOT NULL DEFAULT now(),
  inviato_da    text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, richiesta_id) REFERENCES preventivo_richiesta (tenant_id, id) ON DELETE CASCADE,
  CHECK (canale IN ('whatsapp', 'email'))
);
CREATE INDEX IF NOT EXISTS preventivo_invio_rich_idx ON preventivo_invio (tenant_id, richiesta_id);
-- «INVIATA» LA SEGNA A MANO chi ha mandato il messaggio (D-109): aprire WhatsApp o la posta non vuol
-- dire averlo spedito. Ogni invio nasce «non inviata»; `inviato`/`inviato_da` (nomi del 09/10)
-- dicono quando e chi l'ha APERTO, `segnata`/`segnata_da` chi ha cambiato la spunta per ultimo.
ALTER TABLE preventivo_invio ADD COLUMN IF NOT EXISTS inviata boolean NOT NULL DEFAULT false;
ALTER TABLE preventivo_invio ADD COLUMN IF NOT EXISTS segnata timestamptz;
ALTER TABLE preventivo_invio ADD COLUMN IF NOT EXISTS segnata_da text;

-- FOOD COST (D-118): la distinta base di un piatto (o di un semilavorato: impasto, sugo) come nel
-- foglio Excel del cliente: ingrediente, costo al kg o al pezzo, scarto %, grammi per porzione;
-- in fondo prezzo di vendita (IVA inclusa) e IVA, da cui prezzo netto, moltiplicatore e food cost %.
-- `righe` = [{t, ...}]: «acq» = prodotto comprato (fornitore + descrizione come in fattura + unita'
-- del prezzo: il PREZZO NON SI SALVA, lo legge il client dall'ultima fattura), «man» = prezzo
-- scritto a mano, «dis» = un'altra distinta. `resa`/`resa_um` = per quanto e' la ricetta (1 porzione,
-- 1 kg di impasto): il costo di una distinta usata come ingrediente e' costo / resa. `versione`
-- cresce a ogni salvataggio: due dispositivi sulla stessa distinta non si sovrascrivono al buio.
-- Nome unico a meno di maiuscole. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS distinta (
  tenant_id     text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id            bigserial     NOT NULL,
  nome          text          NOT NULL,
  sezione       text,                      -- sezione del menu (Pizze, Antipasti…), facoltativa
  prezzo        numeric(10,2),             -- prezzo di vendita IVA inclusa; null = semilavorato
  iva           numeric(4,1)  NOT NULL DEFAULT 10,
  resa          numeric(12,3) NOT NULL DEFAULT 1,
  resa_um       text          NOT NULL DEFAULT 'PORZ',
  righe         jsonb         NOT NULL DEFAULT '[]'::jsonb,
  versione      integer       NOT NULL DEFAULT 1,
  creato        timestamptz   NOT NULL DEFAULT now(),
  creato_da     text,
  modificato    timestamptz   NOT NULL DEFAULT now(),
  modificato_da text,
  PRIMARY KEY (tenant_id, id),
  CHECK (resa > 0),
  CHECK (resa_um IN ('PORZ', 'KG', 'LT'))
);
CREATE UNIQUE INDEX IF NOT EXISTS distinta_nome_uq ON distinta (tenant_id, lower(nome));
-- L'ARCHIVIO (D-125): una distinta si disattiva senza eliminarla. `archiviata` = quando (NULL = attiva),
-- `archiviata_da` = chi. In archivio resta tutto (si apre, si riattiva, come ingrediente costa lo stesso),
-- ma non conta nell'elenco, nei riquadri, nel food cost medio e nel confronto col benchmark.
ALTER TABLE distinta ADD COLUMN IF NOT EXISTS archiviata timestamptz;
ALTER TABLE distinta ADD COLUMN IF NOT EXISTS archiviata_da text;
-- D-294: una porzione può essere condivisa, indipendentemente dalla resa tecnica.
ALTER TABLE distinta ADD COLUMN IF NOT EXISTS persone_per_porzione integer NOT NULL DEFAULT 1 CHECK (persone_per_porzione BETWEEN 1 AND 5000);
-- D-297: lotto da valorizzare; NULL mantiene il prezzo/costo per unità delle distinte storiche.
ALTER TABLE distinta ADD COLUMN IF NOT EXISTS quantita_calcolo numeric(12,3) CHECK (quantita_calcolo BETWEEN 0.001 AND 1000000);
ALTER TABLE distinta DROP CONSTRAINT IF EXISTS distinta_resa_um_check;
ALTER TABLE distinta ADD CONSTRAINT distinta_resa_um_check CHECK (resa_um IN ('PORZ', 'KG', 'LT', 'PZ'));

-- IL BENCHMARK DEL FOOD COST (D-123), scelto a mano: il food cost % con cui si confronta ogni piatto
-- (sopra = rosso), a due decimali. `gruppo` = la chiave del gruppo (nome senza emoji, minuscolo) a cui
-- vale; '' = tutto il menu, l'unico usato oggi. Nessuna riga = nessun benchmark scelto: nessun colore.
-- INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS foodcost_benchmark (
  tenant_id     text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  gruppo        text          NOT NULL DEFAULT '',
  fc            numeric(6,2)  NOT NULL,
  modificato    timestamptz   NOT NULL DEFAULT now(),
  modificato_da text,
  PRIMARY KEY (tenant_id, gruppo),
  CHECK (fc > 0 AND fc <= 100)
);

-- I GRUPPI VUOTI DEL FOOD COST (Walter, 12/11): un gruppo di distinte (Pizze, Antipasti…) esiste perche' una distinta lo nomina nel campo `sezione`;
-- per crearne uno PRIMA di avere le distinte serve ricordarlo. `chiave` = il nome senza emoji, minuscolo (la stessa regola del client e di
-- api/_rotte/foodcost.js); `nome` = come si scrive, emoji compresa. Un gruppo creato qui resta anche quando si svuota; uno nato solo da una
-- distinta sparisce con l'ultima. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS foodcost_gruppo (
  tenant_id     text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  chiave        text        NOT NULL,
  nome          text        NOT NULL,
  creato        timestamptz NOT NULL DEFAULT now(),
  creato_da     text,
  PRIMARY KEY (tenant_id, chiave),
  CHECK (chiave <> '')
);
-- FATTURA PAGATA (D-141): il segno «pagata» dell'archivio Fatture, messo a mano. Una riga = pagata
-- (`pagata_il` e' il giorno del pagamento), nessuna riga = da pagare. `fonte` e' 'manuale' per tutte
-- oggi: c'e' perche' un domani il pagamento potra' arrivare dalla banca, e allora si dovra' sapere chi
-- l'ha detto. Niente FK verso `fattura`, come `fattura_documento`: `fattura` e' CACHE e si ricarica dal
-- Pi, il segno di una persona non deve sparire con lei. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS fattura_pagamento (
  tenant_id  text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id_sdi     text        NOT NULL,
  pagata_il  date        NOT NULL,
  nota       text,
  fonte      text        NOT NULL DEFAULT 'manuale',
  chi        text,
  quando     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id_sdi)
);

-- I PAGAMENTI DI UNA FATTURA (D-265, Walter 17/11): una fattura si puo' pagare IN PIU' VOLTE, con importi e date diversi («parziale con piu' pagamenti in date diverse»).
-- Una riga = un pagamento (data, importo, nota, metodo). La fattura e' pagata per intero quando la somma dei pagamenti arriva al suo netto; prima e' «pagata in parte». Il
-- vecchio segno «pagata» (`fattura_pagamento`, una riga per fattura) diventa un pagamento per l'intero importo alla prima scrittura che tocca quella fattura (migraLegacy,
-- api/_rotte/fatture.js); la tabella vecchia resta e si svuota da sola: niente dato perso. Niente FK verso `fattura` (e' cache, si ricarica dal Pi). INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS fattura_versamento (
  tenant_id text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id        bigserial     NOT NULL,
  id_sdi    text          NOT NULL,
  pagata_il date          NOT NULL,
  importo   numeric(14,2) NOT NULL CHECK (importo >= 0),
  nota      text,
  metodo    text,
  fonte     text          NOT NULL DEFAULT 'manuale',
  chi       text,
  quando    timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS fattura_versamento_sdi_idx ON fattura_versamento (tenant_id, id_sdi);

-- METODO DI PAGAMENTO (D-177): come e' stata pagata la fattura. Scelta fissa (cash, bonifico, addebito in
-- conto, carta di credito, assegno); NULL = non indicato (i pagamenti segnati prima di D-177). La nota libera resta.
ALTER TABLE fattura_pagamento ADD COLUMN IF NOT EXISTS metodo text;

-- ACCESSO PER LOCALE (D-165): gli account (utente, password, livello, permessi) stanno in UN solo
-- tenant (quello del deploy, MEDUZA_TENANT); `accesso_locale` dice a QUALI locali (tenant) puo' entrare
-- ciascun utente. DEFAULT = TUTTI: una riga ASSENTE vale «consentito», quindi un utente nuovo o un
-- locale nuovo sono accessibili a tutti senza scrivere niente. Si scrive solo l'ECCEZIONE
-- (`consentito = false`); rimettere «consentito» cancella la riga (chi e quando restano nell'audit).
-- Il controllo vero e' nel server a ogni richiesta; il selettore del client mostra solo i locali ammessi.
CREATE TABLE IF NOT EXISTS accesso_locale (
  tenant_id      text        NOT NULL,
  username       text        NOT NULL,
  locale         text        NOT NULL REFERENCES tenant(tenant_id) ON UPDATE CASCADE ON DELETE CASCADE,
  consentito     boolean     NOT NULL,
  aggiornato     timestamptz NOT NULL DEFAULT now(),
  aggiornato_da  text,
  PRIMARY KEY (tenant_id, username, locale),
  FOREIGN KEY (tenant_id, username) REFERENCES utente (tenant_id, username) ON UPDATE CASCADE ON DELETE CASCADE
);

-- CENTRI DI COSTO (D-190): i reparti DENTRO un locale (pizzeria, braceria, cucina, drink...). Non sono i «centri»
-- di config/centri.json, che distinguono i LOCALI (Tuka / Meduza = tenant): qui il nome tecnico e' `reparto`.
-- Tutte e quattro le tabelle sono INPUT UMANO NON RIGENERABILE (non si ricostruiscono dagli XML). Un reparto non si
-- cancella, si ARCHIVIA (`attivo = false`): lo storico delle divisioni resta leggibile. L'ordine e il colore a schermo
-- sono quelli di creazione (`id`). `colore` e' lo SLOT (0-7) della palette categorica validata: lo prende il reparto
-- alla nascita e lo tiene, cosi' il colore segue il reparto e non la sua posizione (un filtro non ridipinge i
-- superstiti). Al massimo 8 reparti ATTIVI per locale (le 8 tinte): lo impone l'API.
CREATE TABLE IF NOT EXISTS reparto (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id        bigserial   NOT NULL,
  nome      text        NOT NULL,
  emoji     text,
  colore    smallint    NOT NULL DEFAULT 0,
  attivo    boolean     NOT NULL DEFAULT true,
  creato    timestamptz NOT NULL DEFAULT now(),
  chi       text,
  quando    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS reparto_nome_uq ON reparto (tenant_id, lower(nome));

-- REGOLA DI DIVISIONE PER VOCE: «tutta la categoria Carne va alla Braceria», o «Pesce › Crostacei: 70% cucina, 30%
-- pizzeria». `livello` = categoria | sottocategoria | gruppo; `valore` = il percorso con « › » fra i livelli
-- («Carne», «Pesce › Crostacei», «Pesce › Crostacei › Gambero»), gli stessi nomi dell'albero di Articoli. Piu' righe
-- per la stessa voce = la voce e' divisa fra piu' reparti; `quota` e' in percento e le quote di una voce sommano 100
-- (lo garantisce l'API). Vince la voce piu' specifica (gruppo > sottocategoria > categoria).
CREATE TABLE IF NOT EXISTS reparto_regola (
  tenant_id  text         NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  livello    text         NOT NULL,
  valore     text         NOT NULL,
  reparto_id bigint       NOT NULL,
  quota      numeric(6,2) NOT NULL,
  chi        text,
  quando     timestamptz  NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, livello, valore, reparto_id),
  CHECK (livello IN ('categoria', 'sottocategoria', 'gruppo')),
  CHECK (quota > 0 AND quota <= 100),
  FOREIGN KEY (tenant_id, reparto_id) REFERENCES reparto (tenant_id, id) ON DELETE CASCADE
);

-- DIVISIONE SCELTA A MANO PER UN ARTICOLO (dalla sua scheda): vince sulle regole di voce. Una riga per (descrizione,
-- fornitore) COME SCRITTI IN FATTURA e per reparto, come `classe_manuale`: il confronto normalizzato lo fa l'app alla
-- lettura, e la fattura nuova con la stessa descrizione dello stesso fornitore segue da sola la stessa divisione.
CREATE TABLE IF NOT EXISTS reparto_articolo (
  tenant_id   text         NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  descrizione text         NOT NULL,
  fornitore   text         NOT NULL,
  reparto_id  bigint       NOT NULL,
  quota       numeric(6,2) NOT NULL,
  chi         text,
  quando      timestamptz  NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, descrizione, fornitore, reparto_id),
  CHECK (quota > 0 AND quota <= 100),
  FOREIGN KEY (tenant_id, reparto_id) REFERENCES reparto (tenant_id, id) ON DELETE CASCADE
);

-- Esclusione esplicita: nessuna quota e nessun centro fittizio, distinta dal ritorno all'automatica.
CREATE TABLE IF NOT EXISTS reparto_articolo_escluso (
  tenant_id   text NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  descrizione text NOT NULL,
  fornitore   text NOT NULL,
  PRIMARY KEY (tenant_id, descrizione, fornitore)
);

-- BUDGET DI UN REPARTO. Di base NON c'e' nessuna riga: il budget di una voce e' la spesa dello stesso reparto nel
-- periodo precedente (storico). Una riga e' un'eccezione scelta a mano: `modo` = 'euro' (importo AL MESE, riportato
-- ai giorni del periodo a schermo), 'var_pct' (variazione in % sulla spesa del periodo di confronto) oppure, dal D-191,
-- 'quota_pct' (quota in % del budget di tutto il centro; non per il livello 'totale'). Togliere la
-- riga riporta la voce all'automatico. `livello` = totale (voce vuota: tutto il reparto) | categoria | sottocategoria
-- | gruppo, con lo stesso percorso « › » delle regole.
CREATE TABLE IF NOT EXISTS reparto_budget (
  tenant_id  text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  reparto_id bigint        NOT NULL,
  livello    text          NOT NULL,
  voce       text          NOT NULL,
  modo       text          NOT NULL,
  valore     numeric(14,2) NOT NULL,
  chi        text,
  quando     timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, reparto_id, livello, voce),
  CHECK (livello IN ('totale', 'categoria', 'sottocategoria', 'gruppo')),
  CHECK (modo IN ('euro', 'var_pct', 'quota_pct')),
  FOREIGN KEY (tenant_id, reparto_id) REFERENCES reparto (tenant_id, id) ON DELETE CASCADE
);

-- D-191: il vincolo del budget accetta anche 'quota_pct'. Lo schema del D-190 e' gia' applicato su Neon con due valori sola:
-- si toglie il vincolo vecchio (nome automatico) e si rimette quello nuovo. Idempotente: si puo' rilanciare.
ALTER TABLE reparto_budget DROP CONSTRAINT IF EXISTS reparto_budget_modo_check;
ALTER TABLE reparto_budget DROP CONSTRAINT IF EXISTS reparto_budget_modo_ck;
ALTER TABLE reparto_budget ADD CONSTRAINT reparto_budget_modo_ck CHECK (modo IN ('euro', 'var_pct', 'quota_pct'));

-- NUMERI DEI FORNITORI (D-191): a chi si manda l'ordine su WhatsApp. Una riga per fornitore COME SCRITTO IN FATTURA (come
-- `classe_manuale`): il confronto normalizzato lo fa l'app alla lettura, e piu' scritture dello stesso fornitore con nomi
-- che dopo la normalizzazione coincidono valgono come uno. Il numero lo scrive chi ordina; il gestionale non spedisce niente
-- (D-108): apre WhatsApp col testo pronto e lo manda la persona. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS fornitore_contatto (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  fornitore text        NOT NULL,
  whatsapp  text,
  note      text,
  chi       text,
  quando    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, fornitore)
);

-- LISTA DELLA SPESA (D-191): il carrello APERTO di ogni centro. Una riga per (centro, prodotto, fornitore), prodotto e fornitore
-- COME SCRITTI IN FATTURA (cosi' la riga si aggancia a prezzi, categoria e divisione). Creare l'ordine al fornitore SVUOTA le righe
-- di quel fornitore e le sposta in `ordine_riga`. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS lista_riga (
  tenant_id   text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id          bigserial     NOT NULL,
  reparto_id  bigint        NOT NULL,
  descrizione text          NOT NULL,
  fornitore   text          NOT NULL,
  unita       text,
  quantita    numeric(14,3) NOT NULL,
  nota        text,
  chi         text,
  quando      timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (quantita > 0),
  FOREIGN KEY (tenant_id, reparto_id) REFERENCES reparto (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS lista_riga_uq ON lista_riga (tenant_id, reparto_id, descrizione, fornitore);
-- «IN PREPARAZIONE» (D-250, Walter 15/11): premere «Invia →» su un prodotto della lista (o «Invia tutto» su un centro) lo mette in preparazione: da li' si compone
-- l'ordine per fornitore (messaggio, WhatsApp / e-mail / copia). E' un segno sulla riga, non un ordine: si toglie con un clic e sopravvive al cambio di dispositivo.
ALTER TABLE lista_riga ADD COLUMN IF NOT EXISTS in_prep boolean NOT NULL DEFAULT false;
-- L'INDIRIZZO E-MAIL DEL FORNITORE (D-251): accanto al numero WhatsApp, per la modalita' d'invio «E-mail» della preparazione degli ordini (apre la posta col destinatario).
ALTER TABLE fornitore_contatto ADD COLUMN IF NOT EXISTS email text;
-- LE IMPOSTAZIONI DEGLI ORDINI, UNA RIGA PER LOCALE (D-251). `giorni_ritardo` = dopo quanti giorni dall'invio un prodotto non ancora arrivato e' «in ritardo» (rosso, nelle
-- Consegne e in «In transito»). 0 = nessun prodotto e' mai in ritardo. Si cambia da Setup. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS ordini_impostazione (
  tenant_id       text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  giorni_ritardo  smallint    NOT NULL DEFAULT 3 CHECK (giorni_ritardo BETWEEN 0 AND 60),
  chi             text,
  quando          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id)
);

-- ORDINE AL FORNITORE (D-191): nasce dal carrello di tutti i centri, UNO per fornitore. `stato` riguarda la CONSEGNA, non l'invio:
-- aperto (niente arrivato), parziale (arrivato qualcosa), consegnato (tutto), chiuso (chiuso a mano con delle mancanze). L'invio e'
-- `inviato_il`: lo segna a mano chi ha mandato il messaggio (come D-109). `testo` e' il messaggio, modificabile. INPUT UMANO.
CREATE TABLE IF NOT EXISTS ordine (
  tenant_id       text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id              bigserial   NOT NULL,
  fornitore       text        NOT NULL,
  stato           text        NOT NULL DEFAULT 'aperto',
  testo           text        NOT NULL DEFAULT '',
  creato          timestamptz NOT NULL DEFAULT now(),
  creato_da       text,
  inviato_il      timestamptz,
  inviato_da      text,
  chiuso_il       timestamptz,
  chiuso_da       text,
  motivo_chiusura text,
  PRIMARY KEY (tenant_id, id),
  CHECK (stato IN ('aperto', 'parziale', 'consegnato', 'chiuso'))
);

-- Le righe dell'ordine, PER CENTRO: e' qui che resta scritto chi ha chiesto cosa (al fornitore va il totale).
CREATE TABLE IF NOT EXISTS ordine_riga (
  tenant_id   text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id          bigserial     NOT NULL,
  ordine_id   bigint        NOT NULL,
  reparto_id  bigint        NOT NULL,
  descrizione text          NOT NULL,
  fornitore   text          NOT NULL,
  unita       text,
  quantita    numeric(14,3) NOT NULL,
  nota        text,
  PRIMARY KEY (tenant_id, id),
  CHECK (quantita > 0),
  FOREIGN KEY (tenant_id, ordine_id) REFERENCES ordine (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, reparto_id) REFERENCES reparto (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS ordine_riga_ordine_idx ON ordine_riga (tenant_id, ordine_id);

-- CONSEGNA (D-191): quello che e' ARRIVATO davvero, confermato da chi ha ricevuto la merce. Un ordine puo' avere piu' consegne
-- (il resto arriva dopo). E' il segnale piu' forte della divisione della spesa: la fattura che arriva giorni dopo si divide con
-- le proporzioni della consegna. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS consegna (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id        bigserial   NOT NULL,
  ordine_id bigint      NOT NULL,
  data      date        NOT NULL,
  ddt       text,
  nota      text,
  chi       text,
  quando    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, ordine_id) REFERENCES ordine (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS consegna_ordine_idx ON consegna (tenant_id, ordine_id);

-- Una riga per prodotto e per CENTRO. `ordine_riga_id` vuoto = merce arrivata e NON ordinata. Si registrano solo quantita > 0.
CREATE TABLE IF NOT EXISTS consegna_riga (
  tenant_id      text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id             bigserial     NOT NULL,
  consegna_id    bigint        NOT NULL,
  ordine_riga_id bigint,
  reparto_id     bigint        NOT NULL,
  descrizione    text          NOT NULL,
  fornitore      text          NOT NULL,
  unita          text,
  quantita       numeric(14,3) NOT NULL,
  PRIMARY KEY (tenant_id, id),
  CHECK (quantita > 0),
  FOREIGN KEY (tenant_id, consegna_id) REFERENCES consegna (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, ordine_riga_id) REFERENCES ordine_riga (tenant_id, id) ON DELETE SET NULL (ordine_riga_id),
  FOREIGN KEY (tenant_id, reparto_id) REFERENCES reparto (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS consegna_riga_consegna_idx ON consegna_riga (tenant_id, consegna_id);

-- La scadenza scritta dalla scheda fornitore (D-193) non va riscritta dal notturno con quella dell'XML: questo segno la protegge.
ALTER TABLE fattura ADD COLUMN IF NOT EXISTS scadenza_concordata boolean NOT NULL DEFAULT false;

-- SCHEDA FORNITORE (D-193): anagrafica, dati bancari, termine di pagamento concordato, documenti e obiettivi di acquisto. Una riga per
-- fornitore, con `chiave` = il nome normalizzato (maiuscole, punti, forma societaria e accenti non contano: stessa regola dei numeri
-- WhatsApp, D-191) e `fornitore` = come si e' scritto. DATI SENSIBILI (IBAN, contratti): li legge e li scrive solo il livello 1
-- («accessi»), ogni scrittura ha la sua riga di audit nella stessa transazione. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS fornitore_scheda (
  tenant_id      text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  chiave         text        NOT NULL,
  fornitore      text        NOT NULL,
  piva           text,
  cf             text,
  indirizzo      text,
  telefono       text,
  email          text,
  pec            text,
  sito           text,
  referente      text,
  referente_tel  text,
  note           text,
  iban           text,
  banca          text,
  intestatario   text,
  bic            text,
  pag_giorni     integer CHECK (pag_giorni IS NULL OR (pag_giorni BETWEEN 0 AND 365)),
  pag_fine_mese  boolean     NOT NULL DEFAULT false,
  pag_sempre     boolean     NOT NULL DEFAULT false,   -- true = vale anche dove la fattura ha gia' una scadenza
  pag_nota       text,
  chi            text,
  quando         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, chiave)
);

-- I documenti del fornitore (contratti, listini): il file sta qui, come bytea (tetto 3 MB, lo fa rispettare l'API).
CREATE TABLE IF NOT EXISTS fornitore_documento (
  tenant_id  text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id         bigserial   NOT NULL,
  chiave     text        NOT NULL,
  nome       text        NOT NULL,
  tipo       text        NOT NULL DEFAULT 'altro' CHECK (tipo IN ('contratto', 'listino', 'altro')),
  mime       text        NOT NULL,
  dimensione integer     NOT NULL,
  scade      date,
  contenuto  bytea       NOT NULL,
  chi        text,
  quando     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS fornitore_documento_forn_idx ON fornitore_documento (tenant_id, chiave);

-- Obiettivi di acquisto: «500 bottiglie di rosso entro dicembre», «30.000 € di spesa nell'anno». Il monitoraggio e' sulle fatture.
CREATE TABLE IF NOT EXISTS fornitore_obiettivo (
  tenant_id   text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id          bigserial     NOT NULL,
  chiave      text          NOT NULL,
  descrizione text          NOT NULL,
  grandezza   text          NOT NULL CHECK (grandezza IN ('quantita', 'spesa')),
  unita       text,
  gruppo      text,
  valore      numeric(14,2) NOT NULL CHECK (valore > 0),
  da          date          NOT NULL,
  a           date          NOT NULL,
  chi         text,
  quando      timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (a >= da)
);
CREATE INDEX IF NOT EXISTS fornitore_obiettivo_forn_idx ON fornitore_obiettivo (tenant_id, chiave);

-- D-278 (Walter, 22/11): I RESI AL FORNITORE (la mozzarella non conforme, una cassa rotta). Un reso si registra quando si decide di restituire la merce e si segue fino
-- all'accredito: «da ritirare» (il fornitore deve passare) -> «reso» (la merce e' uscita) -> «accreditato» (e' arrivata la nota di credito). `importo` e' quanto si aspetta di
-- recuperare; `credito` quanto e' stato davvero accreditato. Sono dati del fornitore, solo livello 1 come la scheda (permesso «accessi»).
CREATE TABLE IF NOT EXISTS fornitore_reso (
  tenant_id   text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id          bigserial     NOT NULL,
  chiave      text          NOT NULL,
  prodotto    text          NOT NULL,
  quantita    numeric(14,3) CHECK (quantita IS NULL OR quantita > 0),
  unita       text,
  data        date          NOT NULL,
  motivo      text,
  importo     numeric(12,2) CHECK (importo IS NULL OR importo >= 0),
  stato       text          NOT NULL DEFAULT 'da_ritirare' CHECK (stato IN ('da_ritirare','reso','accreditato')),
  credito     numeric(12,2) CHECK (credito IS NULL OR credito >= 0),
  nota        text,
  chi         text,
  quando      timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS fornitore_reso_forn_idx ON fornitore_reso (tenant_id, chiave, data);

-- NUMERO DELL'ORDINE (D-196): progressivo per locale e per ANNO (n. 12/2026), assegnato dal server alla creazione; la data e' `creato`.
-- Gli ordini gia' esistenti ricevono il numero in ordine di creazione. Idempotente: tocca solo le righe senza numero.
ALTER TABLE ordine ADD COLUMN IF NOT EXISTS anno smallint;
ALTER TABLE ordine ADD COLUMN IF NOT EXISTS numero integer;
UPDATE ordine o SET anno = x.a, numero = x.n + x.base
  FROM (SELECT q.tenant_id, q.id, q.a, row_number() OVER (PARTITION BY q.tenant_id, q.a ORDER BY q.id) AS n,
               coalesce((SELECT max(z.numero) FROM ordine z WHERE z.tenant_id = q.tenant_id AND z.anno = q.a), 0) AS base
          FROM (SELECT tenant_id, id, extract(year FROM creato AT TIME ZONE 'Europe/Rome')::smallint AS a FROM ordine WHERE numero IS NULL) q) x
 WHERE o.tenant_id = x.tenant_id AND o.id = x.id AND o.numero IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ordine_numero_uq ON ordine (tenant_id, anno, numero);

-- QUALE PERSONA USA QUALE CENTRO (D-196): «l'operatore Valerio usa solo il centro Pizzeria». Una riga = quella persona usa quel centro.
-- Chi NON ha righe usa tutti i centri; il livello 1 li usa sempre tutti. `tenant_id` e' il LOCALE dei dati (come `reparto`); lo
-- `username` e' quello degli account, senza chiave esterna perche' gli utenti stanno nel tenant degli account (D-165).
-- INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS reparto_accesso (
  tenant_id  text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  username   text        NOT NULL,
  reparto_id bigint      NOT NULL,
  chi        text,
  quando     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, username, reparto_id),
  FOREIGN KEY (tenant_id, reparto_id) REFERENCES reparto (tenant_id, id) ON DELETE CASCADE
);

-- PERMESSO SCARICO (D-290, Walter 28/11): per chi e' limitato ad alcuni centri (reparto_accesso), il livello 1 puo' accendere in Accessi un permesso a
-- tempo che gli fa vedere in Ordini (Consegne) TUTTI i centri e tutti gli ordini, finche' non scade. `scade` NULL = mai; altrimenti l'istante dopo
-- il quale non vale piu' (il server lo confronta con now() a ogni lettura: nessun job che lo spegne). Una riga per persona: riaccenderlo la sostituisce.
-- INPUT UMANO (lo scrive il pannello Accessi), va nei backup e nel registro modifiche.
CREATE TABLE IF NOT EXISTS permesso_scarico (
  tenant_id  text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  username   text        NOT NULL,
  scade      timestamptz,
  chi        text,
  quando     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, username),
  FOREIGN KEY (tenant_id, username) REFERENCES utente (tenant_id, username) ON UPDATE CASCADE ON DELETE CASCADE
);

-- COSTI FUORI FATTURA (D-242): i costi che il cassetto fiscale non vede (assicurazioni, commissioni POS, fatture estere, carte di credito, fitto,
-- imposte e tasse, rimborsi km...). Una riga = un costo con importo, data di inizio e FREQUENZA (una volta, mensile, trimestrale, semestrale,
-- annuale): il costo di un periodo e' la somma degli importi che cadono dentro (src/costi_extra.js). `fornitore` e' il nome COME SCRITTO: lo
-- aggancia alla scheda fornitore la stessa chiave normalizzata di fornitore_scheda (api/_lib/fornitore_chiave.js). INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS costo_extra (
  tenant_id   text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id          bigserial     NOT NULL,
  descrizione text          NOT NULL,
  importo     numeric(12,2) NOT NULL CHECK (importo > 0),
  frequenza   text          NOT NULL CHECK (frequenza IN ('una_volta','mensile','trimestrale','semestrale','annuale')),
  inizio      date          NOT NULL,
  fine        date,
  giorno      smallint      CHECK (giorno IS NULL OR giorno BETWEEN 1 AND 31),
  tipo        text          NOT NULL,
  voce        text,
  natura      text,
  fornitore   text,
  nota        text,
  chi         text,
  quando      timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (fine IS NULL OR fine >= inizio)
);
CREATE INDEX IF NOT EXISTS costo_extra_inizio_idx ON costo_extra (tenant_id, inizio);

-- D-260 (Walter, 16/11): le spese fuori fattura stanno in «Servizi» (macro FORNITURE GENERALI) e hanno una SOTTOCATEGORIA scelta o creata da chi le scrive
-- (Assicurazioni, POS, Carte di credito, ...). Il nome e' quello della sottocategoria di Servizi: le create nascono anche in `voce_creata` e compaiono in Setup e in Articoli.
ALTER TABLE costo_extra ADD COLUMN IF NOT EXISTS sottocategoria text;
-- D-273 (Walter, 19/11): «ogni quanto» anche da calendario, per rateizzare: la frequenza «date» e l'elenco delle date di scadenza (una per rata).
ALTER TABLE costo_extra ADD COLUMN IF NOT EXISTS date_rate date[];
DO $$ DECLARE v text; BEGIN
  FOR v IN SELECT conname FROM pg_constraint WHERE conrelid = 'costo_extra'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%frequenza%' LOOP
    EXECUTE 'ALTER TABLE costo_extra DROP CONSTRAINT ' || quote_ident(v);
  END LOOP;
  ALTER TABLE costo_extra ADD CONSTRAINT costo_extra_frequenza_chk CHECK (frequenza IN ('una_volta','mensile','trimestrale','semestrale','annuale','date'));
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'vincolo frequenza di costo_extra NON aggiornato (%): %', SQLSTATE, SQLERRM;
END $$;
-- I FILE ALLEGATI A UN COSTO (D-260): la polizza, la ricevuta, la fattura estera in PDF o una foto. Il file sta qui, come bytea (tetto 3 MB, lo fa rispettare l'API).
-- Il costo che si elimina porta via i suoi file. NON ha il trigger del ripristino (come fornitore_documento): il registro dice chi ha caricato o tolto cosa.
CREATE TABLE IF NOT EXISTS costo_extra_documento (
  tenant_id  text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id         bigserial   NOT NULL,
  costo_id   bigint      NOT NULL,
  nome       text        NOT NULL,
  mime       text        NOT NULL,
  dimensione integer     NOT NULL,
  contenuto  bytea       NOT NULL,
  chi        text,
  quando     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, costo_id) REFERENCES costo_extra (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS costo_extra_documento_costo_idx ON costo_extra_documento (tenant_id, costo_id);

-- NOTE SUGLI ARTICOLI (D-246): dalla scheda di un articolo lo si SEGNALA (flag) e finisce nella pagina «Note articoli», dove si aggiungono commenti. Una riga =
-- un articolo segnalato (una sola per nome, senza badare alle maiuscole); `stato` aperta | risolta (una nota risolta resta nell'archivio e si puo' riaprire).
-- I commenti sono righe a parte, in ordine di tempo. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS nota_articolo (
  tenant_id  text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id         bigserial   NOT NULL,
  prodotto   text        NOT NULL,
  fornitore  text,
  unita      text,
  stato      text        NOT NULL DEFAULT 'aperta' CHECK (stato IN ('aperta','risolta')),
  chi        text,
  quando     timestamptz NOT NULL DEFAULT now(),
  risolta_da text,
  risolta_il timestamptz,
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS nota_articolo_prodotto_uq ON nota_articolo (tenant_id, upper(prodotto));
CREATE TABLE IF NOT EXISTS nota_articolo_commento (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id        bigserial   NOT NULL,
  nota_id   bigint      NOT NULL,
  testo     text        NOT NULL,
  chi       text,
  quando    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, nota_id) REFERENCES nota_articolo(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS nota_articolo_commento_nota_idx ON nota_articolo_commento (tenant_id, nota_id, id);

-- SCHEDA RICEVIMENTO MATERIE PRIME (D-280, Walter 23/11): una scheda per ogni arrivo di un prodotto, come l'allegato cartaceo del manuale HACCP
-- (fornitore, data, tipo di merce, trasporto refrigerato o no, 5 controlli Si/No con note, provvedimenti, addetto). `automatica` = nata da sola quando
-- la fattura di un ordine inviato dalla sezione Ordini e' arrivata (`ordine_id`, `ordine_riga_id`, `id_sdi`, `n_riga` dicono da dove): il gestionale compila
-- quello che SA (fornitore, data, merce, lotto, riferimento fattura) e lascia i controlli vuoti: `stato` = 'da_confermare' finche' l'addetto non ha risposto
-- a tutti i controlli. Una scheda automatica non si cancella, si 'annulla' (cosi' il notturno non la ricrea). Niente chiavi esterne verso ordini e fatture:
-- le fatture sono cache rigenerabile, la scheda HACCP no. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS ricevimento (
  tenant_id        text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id               bigserial   NOT NULL,
  prodotto         text        NOT NULL,
  fornitore        text        NOT NULL DEFAULT '',
  data_ricevimento date        NOT NULL,
  tipo_merce       text        NOT NULL DEFAULT '',
  trasporto        text        CHECK (trasporto IN ('refrigerato', 'non_refrigerato')),
  controlli        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  doc_regolari     boolean,
  lotto            text,
  rif_documento    text,
  provvedimenti    text,
  addetto          text,
  stato            text        NOT NULL DEFAULT 'da_confermare' CHECK (stato IN ('da_confermare', 'compilata', 'annullata')),
  automatica       boolean     NOT NULL DEFAULT false,
  ordine_id        bigint,
  ordine_riga_id   bigint,
  id_sdi           text,
  n_riga           integer,
  chi              text,
  creato           timestamptz NOT NULL DEFAULT now(),
  modificato       timestamptz NOT NULL DEFAULT now(),
  modificato_da    text,
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ricevimento_fattura_uq ON ricevimento (tenant_id, id_sdi, n_riga) WHERE id_sdi IS NOT NULL;
CREATE INDEX IF NOT EXISTS ricevimento_data_idx ON ricevimento (tenant_id, data_ricevimento);
CREATE INDEX IF NOT EXISTS ricevimento_riga_idx ON ricevimento (tenant_id, ordine_riga_id);
-- D-320: una scheda per prodotto e consegna, anche con consegne parziali. Il riferimento resta se la consegna è annullata.
ALTER TABLE ricevimento ADD COLUMN IF NOT EXISTS consegna_id bigint;
CREATE UNIQUE INDEX IF NOT EXISTS ricevimento_consegna_uq ON ricevimento (tenant_id, consegna_id, prodotto) WHERE consegna_id IS NOT NULL;

-- DOCUMENTAZIONE HACCP (D-280): i fogli compilati che non nascono da una fattura. Oggi uno solo, `tipo = 'infestanti'` (scheda controllo infestanti: trappole
-- roditori, trappole insetti striscianti, lampade a cattura per insetti volanti). Una riga = un foglio di una data; il contenuto sta in `dati` (jsonb) perche'
-- le postazioni cambiano da locale a locale. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS haccp_documento (
  tenant_id     text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id            bigserial   NOT NULL,
  tipo          text        NOT NULL,
  data          date        NOT NULL,
  dati          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  chi           text,
  creato        timestamptz NOT NULL DEFAULT now(),
  modificato    timestamptz NOT NULL DEFAULT now(),
  modificato_da text,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS haccp_documento_tipo_idx ON haccp_documento (tenant_id, tipo, data);

-- ORDINI DI SERVIZIO (D-243): i menu delle feste contrattualizzate, letti dalla cucina. Una riga = una festa: data, occasione, cliente, quante persone da contratto e
-- quante partecipano, il menu (jsonb: [{sez, nome, distinta, q}], `distinta` = id di una distinta del Food cost, `q` = quantita' a persona) e una nota.
-- `prezzo_persona` e' il costo a persona del contratto: lo vede e lo scrive SOLO il livello 1 (lo impone api/_rotte/ordini_servizio.js). `spesa_ospiti`/`spesa_il` =
-- per quante persone e quando e' stata generata l'ultima lista della spesa. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS ordine_servizio (
  tenant_id        text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id               bigserial     NOT NULL,
  data             date          NOT NULL,
  titolo           text          NOT NULL,
  cliente          text,
  stato            text          NOT NULL DEFAULT 'confermata' CHECK (stato IN ('confermata','svolta','annullata')),
  ospiti_contratto integer       NOT NULL CHECK (ospiti_contratto >= 1),
  ospiti           integer       NOT NULL CHECK (ospiti >= 0),
  prezzo_persona   numeric(10,2) CHECK (prezzo_persona IS NULL OR prezzo_persona > 0),
  menu             jsonb         NOT NULL DEFAULT '[]'::jsonb,
  nota             text,
  spesa_ospiti     integer,
  spesa_il         timestamptz,
  creato           timestamptz   NOT NULL DEFAULT now(),
  creato_da        text,
  modificato       timestamptz   NOT NULL DEFAULT now(),
  modificato_da    text,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS ordine_servizio_data_idx ON ordine_servizio (tenant_id, data);

-- LA LISTA DELLA SPESA DI UNA FESTA (D-243): nasce dalle distinte del Food cost moltiplicate per i partecipanti (il browser la calcola, il server la tiene). Ogni riga si
-- CONFERMA (flag) in tutto o in parte: `confermata` = e' stata comprata; `costo` e' il costo di QUELLA quantita' al prezzo di fattura del momento, e per le righe
-- confermate resta com'e': e' la spesa vera della festa, anche se il prezzo cambia dopo. La somma dei `costo` confermati e' la materia prima spesa per l'evento
-- (serve ai moduli del margine). Rigenerare non tocca le righe confermate. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS servizio_spesa (
  tenant_id     text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id            bigserial     NOT NULL,
  servizio_id   bigint        NOT NULL,
  descrizione   text          NOT NULL,
  fornitore     text          NOT NULL DEFAULT '',
  unita         text          NOT NULL DEFAULT '',
  quantita      numeric(14,3) NOT NULL CHECK (quantita > 0),
  costo         numeric(12,2) CHECK (costo IS NULL OR costo >= 0),
  per           text,
  confermata    boolean       NOT NULL DEFAULT false,
  confermata_il timestamptz,
  confermata_da text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, servizio_id) REFERENCES ordine_servizio (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS servizio_spesa_servizio_idx ON servizio_spesa (tenant_id, servizio_id);

-- BUDGET DI SPESA (D-263, Walter 17/11): un importo AL MESE per un prodotto o per una voce dell'albero di Articoli (gruppo, sottocategoria, categoria, macro; la voce e' il
-- percorso con « › », es. «Carne › Bovino»). Nella scheda del prodotto si confronta con la spesa del periodo (verde / giallo / rosso). Una riga = un budget. Non e' un tetto
-- che blocca ordini: e' un segnale. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS budget_spesa (
  tenant_id text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  livello   text          NOT NULL CHECK (livello IN ('prodotto','gruppo','sottocategoria','categoria','macro')),
  voce      text          NOT NULL,
  importo   numeric(14,2) NOT NULL CHECK (importo > 0),
  chi       text,
  quando    timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, livello, voce)
);

-- D-348 (Walter, 10/12): categoria scelta a mano per una voce di cassa (nome dell'articolo ZMenu) nel Registro di cassa. Vince sul listino-lessico.
-- `chiave` = nome normalizzato col segno iniziale (+/-); `gruppo` = un gruppo del listino o «Supplementi». INPUT UMANO: backup e ripristino.
CREATE TABLE IF NOT EXISTS cassa_voce_gruppo (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  chiave    text        NOT NULL,
  nome      text        NOT NULL,
  gruppo    text        NOT NULL,
  chi       text,
  quando    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, chiave)
);

-- D-315: merce ricevuta gratis, separata dalle fatture. Il valore è sempre zero.
CREATE TABLE IF NOT EXISTS omaggio_articolo (
  tenant_id   text NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id          serial NOT NULL,
  descrizione text NOT NULL,
  fornitore   text NOT NULL,
  data        date NOT NULL,
  unita       text NOT NULL,
  quantita    numeric(11,4) NOT NULL CHECK (quantita > 0 AND quantita <= 1000000),
  PRIMARY KEY (tenant_id, id)
);

-- D-260 (Walter, 16/11). EXTRA della festa: spese di materia prima fuori dal menu, scritte a mano con una cifra e un'etichetta («50 cocktail in piu' rispetto al preventivo»):
-- [{descrizione, importo}]. Si sommano al food cost della festa. Le scrive chi ha «servizio_spesa».
ALTER TABLE ordine_servizio ADD COLUMN IF NOT EXISTS extra jsonb NOT NULL DEFAULT '[]'::jsonb;
-- D-274 (Walter, 19/11): il CLIENTE di una festa e' un'anagrafica da stampare e far firmare: e-mail, telefono, indirizzo e ACCONTO. Come il prezzo a persona sono del solo
-- livello 1 (il server non li manda agli altri e non li scrive se chi salva non lo e').
ALTER TABLE ordine_servizio ADD COLUMN IF NOT EXISTS cliente_email text;
ALTER TABLE ordine_servizio ADD COLUMN IF NOT EXISTS cliente_telefono text;
ALTER TABLE ordine_servizio ADD COLUMN IF NOT EXISTS cliente_indirizzo text;
ALTER TABLE ordine_servizio ADD COLUMN IF NOT EXISTS acconto numeric(10,2);
-- D-293: scheda operativa e dati riservati, filtrati dall'API; nessuna riscrittura delle feste storiche.
ALTER TABLE ordine_servizio ADD COLUMN IF NOT EXISTS sala jsonb NOT NULL DEFAULT '{}'::jsonb;
-- La quantita' di una riga della lista si corregge a mano (il costo la segue): `manuale` = scritta da una persona, rigenerare la lista non la tocca.
-- `in_ordini_il` = la riga e' stata mandata alla lista della spesa del centro di costo «Feste private» (Ordini): da li' segue la strada degli ordini ai fornitori.
ALTER TABLE servizio_spesa ADD COLUMN IF NOT EXISTS manuale boolean NOT NULL DEFAULT false;
ALTER TABLE servizio_spesa ADD COLUMN IF NOT EXISTS in_ordini_il timestamptz;
ALTER TABLE servizio_spesa ADD COLUMN IF NOT EXISTS in_ordini_da text;

-- INIZIO MIGRAZIONE ORIGINE SPESA NEGLI ORDINI (D-338)
-- Una riga di acquisto può sommare il fabbisogno di più feste. La bozza conserva gli stessi ID.
ALTER TABLE lista_riga ADD COLUMN IF NOT EXISTS servizio_spesa_ids bigint[] NOT NULL DEFAULT '{}';
ALTER TABLE ordine_riga ADD COLUMN IF NOT EXISTS servizio_spesa_ids bigint[] NOT NULL DEFAULT '{}';
-- FINE MIGRAZIONE ORIGINE SPESA NEGLI ORDINI

-- D-339: esito delle consegne Ordini, separato dalla spunta manuale `confermata`.
ALTER TABLE servizio_spesa ADD COLUMN IF NOT EXISTS ricevuta_il date;

-- RIPRISTINO DELLE MODIFICHE (D-202): dal Registro modifiche di Accessi, l'icona ↩ riporta i dati com'erano prima di
-- quella operazione. Il registro (`audit`) dice COSA e' cambiato; per tornare indietro serve lo stato intero delle righe,
-- che l'audit non tiene (tronca i valori lunghi e non registra le password). Lo tiene questa tabella: un trigger per ogni
-- tabella tracciata copia la riga PRIMA e DOPO di ogni scrittura, con il numero della transazione (`tx`) che e' anche in
-- `audit.tx`: cosi' una riga del registro ritrova le righe di dati che ha toccato. NON E' IL REGISTRO: dopo 15 giorni le
-- copie si cancellano (lo fa /api/audit all'apertura) e la riga del registro resta, senza l'icona. Dalle copie sono escluse
-- le colonne segrete (hash, segreto) e quelle che cambiano da sole (sessione, ultimo accesso): la password non si ripristina.
CREATE TABLE IF NOT EXISTS audit_istantanea (
  id        bigserial   PRIMARY KEY,
  tenant_id text        NOT NULL,
  tx        bigint      NOT NULL,
  tabella   text        NOT NULL,
  op        char(1)     NOT NULL,   -- I inserita | U modificata | D cancellata
  prima     jsonb,
  dopo      jsonb,
  quando    timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS audit_istantanea_tx_idx ON audit_istantanea (tx);
CREATE INDEX IF NOT EXISTS audit_istantanea_quando_idx ON audit_istantanea (quando);
-- la transazione che ha scritto la riga del registro (NULL per le righe di prima di D-202: niente icona)
ALTER TABLE audit ADD COLUMN IF NOT EXISTS tx bigint;
CREATE INDEX IF NOT EXISTS audit_tx_idx ON audit (tx);

CREATE OR REPLACE FUNCTION mdz_istantanea() RETURNS trigger AS $f$
DECLARE
  esc   text[] := string_to_array(coalesce(TG_ARGV[0], ''), ',');
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN v_old := to_jsonb(OLD) - esc; END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN v_new := to_jsonb(NEW) - esc; END IF;
  IF TG_OP = 'UPDATE' AND v_old = v_new THEN RETURN NULL; END IF;
  INSERT INTO audit_istantanea (tenant_id, tx, tabella, op, prima, dopo)
  VALUES (coalesce(v_new, v_old) ->> 'tenant_id', txid_current(), TG_TABLE_NAME, left(TG_OP, 1), v_old, v_new);
  RETURN NULL;
END
$f$ LANGUAGE plpgsql;

-- Un trigger AFTER per ogni tabella di input umano. Il nome comincia per «zz_»: i trigger di una tabella scattano in ordine
-- alfabetico, e questo deve scattare DOPO quelli delle chiavi esterne (che fanno le cancellazioni a cascata), cosi' nella
-- copia i figli vengono prima del padre e il ripristino, che rilegge al contrario, rimette prima il padre. Idempotente.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    ('omaggio_articolo', ''), ('cassa_voce_gruppo', ''),
    ('prezzi_base', ''), ('unita_riferimento', ''), ('zona_manuale', ''), ('zona_voce', ''), ('nome_voce', ''), ('voce_emoji', ''), ('voce_creata', ''), ('voce_eliminata', ''), ('prodotto_cestinato', ''), ('classe_manuale', ''),
    ('unita_manuale', ''), ('peso_manuale', ''), ('scarto_prodotto', ''), ('sottoprodotto', ''), ('fattura_esclusa', ''), ('riga_esclusa', ''), ('benchmark_scelto', ''),
    ('foodcost_benchmark', ''), ('distinta', ''), ('fattura_pagamento', ''), ('fattura_versamento', ''), ('permesso_livello', ''), ('permesso_utente', ''),
    ('accesso_locale', ''), ('utente', 'hash,segreto,sessione,ultimo_accesso'), ('fornitore_scheda', ''),
    ('fornitore_contatto', ''), ('fornitore_obiettivo', ''), ('fornitore_reso', ''), ('reparto', ''), ('reparto_regola', ''), ('reparto_articolo', ''),
    ('reparto_articolo_escluso', ''), ('reparto_budget', ''), ('reparto_accesso', ''), ('permesso_scarico', ''), ('preparazione', ''), ('preparazione_ingrediente', ''),
    ('abbattimento_riga', ''), ('preventivo_fornitore', ''), ('preventivo_richiesta', ''), ('preventivo_invio', ''),
    ('lista_riga', ''), ('ordine', ''), ('ordine_riga', ''), ('consegna', ''), ('consegna_riga', ''), ('budget_ordini', ''), ('zmenu_scelta', ''), ('foodcost_gruppo', ''), ('costo_extra', ''), ('budget_spesa', ''), ('ordine_servizio', ''), ('servizio_spesa', ''), ('ordini_impostazione', ''), ('nota_articolo', ''), ('nota_articolo_commento', ''), ('ricevimento', ''), ('haccp_documento', '')
  ) AS v(tabella, esclusi) LOOP
    IF to_regclass(t.tabella) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS zz_mdz_istantanea ON %I', t.tabella);
    EXECUTE format('CREATE TRIGGER zz_mdz_istantanea AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION mdz_istantanea(%L)',
      t.tabella, t.esclusi);
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'trigger del ripristino NON creati (%): %', SQLSTATE, SQLERRM;
END
$$;

-- D-326: personale riservato. Niente istantanee nell'audit generale.
-- INIZIO MIGRAZIONE DIPENDENTI
CREATE TABLE IF NOT EXISTS dipendente (
  tenant_id text NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  id bigserial NOT NULL,
  nome text NOT NULL,
  cognome text NOT NULL,
  email text NOT NULL DEFAULT '',
  telefono text NOT NULL DEFAULT '',
  reparto text NOT NULL DEFAULT '',
  qualifica text NOT NULL DEFAULT '',
  mansioni text NOT NULL DEFAULT '',
  assunto_il date,
  attivo boolean NOT NULL DEFAULT true,
  versione integer NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS dipendente_file (
  tenant_id text NOT NULL,
  id bigserial NOT NULL,
  dipendente_id bigint NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('busta_paga','contratto','mansionario','video')),
  nome text NOT NULL,
  mime text NOT NULL,
  periodo text,
  dimensione integer NOT NULL CHECK (dimensione BETWEEN 1 AND 33554432),
  ricevuti integer NOT NULL DEFAULT 0 CHECK (ricevuti BETWEEN 0 AND dimensione),
  caricato_il timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, dipendente_id) REFERENCES dipendente(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS dipendente_file_persona_idx ON dipendente_file(tenant_id, dipendente_id, id);

CREATE TABLE IF NOT EXISTS dipendente_file_blocco (
  tenant_id text NOT NULL,
  file_id bigint NOT NULL,
  posizione integer NOT NULL CHECK (posizione >= 0),
  contenuto bytea NOT NULL CHECK (octet_length(contenuto) BETWEEN 1 AND 1048576),
  PRIMARY KEY (tenant_id, file_id, posizione),
  FOREIGN KEY (tenant_id, file_id) REFERENCES dipendente_file(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS dipendente_turno (
  tenant_id text NOT NULL,
  id bigserial NOT NULL,
  dipendente_id bigint NOT NULL,
  giorno date NOT NULL,
  inizio integer NOT NULL CHECK (inizio BETWEEN 0 AND 1439),
  fine integer NOT NULL CHECK (fine > inizio AND fine < inizio + 1440),
  reparto text NOT NULL DEFAULT '',
  versione integer NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, dipendente_id) REFERENCES dipendente(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS dipendente_turno_giorno_idx ON dipendente_turno(tenant_id, giorno, dipendente_id);
-- FINE MIGRAZIONE DIPENDENTI

-- INIZIO MIGRAZIONE PAGA DIPENDENTI (D-327)
ALTER TABLE dipendente ADD COLUMN IF NOT EXISTS paga_centesimi integer CHECK (paga_centesimi BETWEEN 1 AND 1000000);
ALTER TABLE dipendente_turno ADD COLUMN IF NOT EXISTS lavorati_min integer CHECK (lavorati_min BETWEEN 0 AND 1439);
ALTER TABLE dipendente_turno ADD COLUMN IF NOT EXISTS paga_centesimi integer CHECK (paga_centesimi BETWEEN 1 AND 1000000);
-- FINE MIGRAZIONE PAGA DIPENDENTI

-- «DROGHERIA» DIVENTA «DISPENSA» (Walter, 29/10/2026). Il nome sta nel config (la classificazione) ma anche come DATO nelle scelte gia'
-- fatte dal cliente: regole e budget dei centri di costo (percorso con « › »), categorie spostate a mano, permessi «categoria visibile»
-- e le correzioni di categoria. Si riallineano qui, una volta: idempotente (una seconda volta non trova piu' niente da cambiare) e
-- senza toccare il registro modifiche, che resta com'era stato scritto. Se un «Dispensa» esiste gia' per la stessa chiave non si
-- sovrascrive: resta quello, e la riga vecchia si lascia dov'e'.
UPDATE classe_manuale SET categoria = 'Dispensa' WHERE categoria = 'Drogheria';
UPDATE correzione SET valore = 'Dispensa' WHERE campo = 'categoria' AND valore = 'Drogheria';
UPDATE reparto_regola r SET valore = 'Dispensa' || substr(valore, 10)
 WHERE (valore = 'Drogheria' OR valore LIKE 'Drogheria › %')
   AND NOT EXISTS (SELECT 1 FROM reparto_regola z WHERE z.tenant_id = r.tenant_id AND z.livello = r.livello
                    AND z.valore = 'Dispensa' || substr(r.valore, 10) AND z.reparto_id = r.reparto_id);
UPDATE reparto_budget b SET voce = 'Dispensa' || substr(voce, 10)
 WHERE (voce = 'Drogheria' OR voce LIKE 'Drogheria › %')
   AND NOT EXISTS (SELECT 1 FROM reparto_budget z WHERE z.tenant_id = b.tenant_id AND z.reparto_id = b.reparto_id AND z.livello = b.livello
                    AND z.voce = 'Dispensa' || substr(b.voce, 10));
UPDATE permesso_livello p SET permesso = 'cat:Dispensa' WHERE permesso = 'cat:Drogheria'
   AND NOT EXISTS (SELECT 1 FROM permesso_livello z WHERE z.tenant_id = p.tenant_id AND z.livello = p.livello AND z.permesso = 'cat:Dispensa');
UPDATE permesso_utente p SET permesso = 'cat:Dispensa' WHERE permesso = 'cat:Drogheria'
   AND NOT EXISTS (SELECT 1 FROM permesso_utente z WHERE z.tenant_id = p.tenant_id AND z.username = p.username AND z.permesso = 'cat:Dispensa');

-- BUDGET DI ACQUISTO PER CENTRO E PER MESE (Walter, 03/11/2026): «ogni anno viene stabilito un budget di spesa per centro di consumo, incrociato
-- con le vendite, sulla base dello stesso mese dell'anno precedente; chi acquista deve tenere sotto controllo quanto spende e, oltre il
-- budget, non deve piu' poter mandare l'ordine». Distinto da `reparto_budget` (D-190), che e' il budget di SPESA FATTURATA della pagina Centri,
-- per periodo. Questo e' il budget degli ORDINI: una riga per (centro, mese). `voce` e' vuota per il budget di tutto il centro; la riga per
-- prodotto (voce = «descrizione|fornitore» normalizzati) arriva con la seconda consegna. Se una riga manca il budget del mese e' «non
-- impostato» e l'ordine non si blocca: il blocco scatta solo dove qualcuno ha scritto un limite. INPUT UMANO NON RIGENERABILE.
CREATE TABLE IF NOT EXISTS budget_ordini (
  tenant_id  text          NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  reparto_id bigint        NOT NULL,
  mese       text          NOT NULL,
  voce       text          NOT NULL DEFAULT '',
  importo    numeric(14,2) NOT NULL,
  chi        text,
  quando     timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, reparto_id, mese, voce),
  CHECK (mese ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CHECK (importo >= 0),
  FOREIGN KEY (tenant_id, reparto_id) REFERENCES reparto (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS budget_ordini_mese_idx ON budget_ordini (tenant_id, mese);

-- L'ordine che ha superato il budget e' stato forzato dal livello 1: resta scritto sull'ordine, oltre che nel registro modifiche.
ALTER TABLE ordine ADD COLUMN IF NOT EXISTS sforato_da text;
ALTER TABLE ordine ADD COLUMN IF NOT EXISTS sforato_nota text;

-- DATI GREZZI DELLA CASSA ZMENU (D-218). Li manda il plugin installato sul PC del locale (Windows, legge il SQL Server di ZMenu) a
-- /api/zmenu, con una chiave per locale. NON sappiamo ancora quali dati arrivano, quindi qui non si interpreta niente: ogni riga di una
-- tabella di ZMenu si conserva cosi' com'e' (jsonb). Quando si e' visto cosa c'e', si decide come organizzarla in tabelle vere.
-- NON e' input umano: e' il dato della cassa, e il plugin lo rimanda a ogni passaggio (stessa chiave = stessa riga, mai doppia).
-- Quindi niente trigger di ripristino. `lotto` = il giorno (AAAA-MM-GG) per le tabelle che si scaricano a giorni, «anagrafica» per le altre.
CREATE TABLE IF NOT EXISTS zmenu_dato (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  tabella   text        NOT NULL,
  lotto     text        NOT NULL,
  chiave    text        NOT NULL,
  dati      jsonb       NOT NULL,
  ricevuto  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, tabella, lotto, chiave)
);
CREATE INDEX IF NOT EXISTS zmenu_dato_ricevuto_idx ON zmenu_dato (tenant_id, ricevuto);

-- Com'e' fatto il database di ZMenu: per ogni tabella le colonne (nome, tipo), quante righe ha e un campione. E' cio' che serve per
-- capire cosa chiedere alla cassa.
CREATE TABLE IF NOT EXISTS zmenu_struttura (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  tabella   text        NOT NULL,
  colonne   jsonb       NOT NULL DEFAULT '[]'::jsonb,
  righe_n   bigint,
  campione  jsonb       NOT NULL DEFAULT '[]'::jsonb,
  agg       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, tabella)
);

-- DATI ZMENU: COSA SERVE (Walter, 12/11/2026). Chi conosce la cassa (Tony) spunta, voce per voce, quali dati di ZMenu servono davvero:
-- ogni tabella e ogni colonna che scarichiamo, e anche tabelle e colonne che oggi NON scarichiamo (se servono, vanno aggiunte).
-- `colonna` vuota = la scelta e' sulla tabella intera. `serve` NULL = non deciso (la riga esiste solo per tenere una nota). Nessuna riga = non deciso.
-- INPUT UMANO NON RIGENERABILE: va nei backup e nel ripristino (trigger sotto).
CREATE TABLE IF NOT EXISTS zmenu_scelta (
  tenant_id text        NOT NULL REFERENCES tenant(tenant_id) ON DELETE CASCADE,
  tabella   text        NOT NULL,
  colonna   text        NOT NULL DEFAULT '',
  serve     boolean,
  nota      text,
  chi       text,
  quando    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, tabella, colonna)
);
-- Il trigger del ripristino subito qui: il blocco generale piu' in alto gira PRIMA che questa tabella esista.
DO $$
BEGIN
  DROP TRIGGER IF EXISTS zz_mdz_istantanea ON zmenu_scelta;
  CREATE TRIGGER zz_mdz_istantanea AFTER INSERT OR UPDATE OR DELETE ON zmenu_scelta FOR EACH ROW EXECUTE FUNCTION mdz_istantanea('');
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'trigger del ripristino di zmenu_scelta NON creato (%): %', SQLSTATE, SQLERRM;
END
$$;


-- DATI IN DIRETTA (D-281). Ogni riga del registro (`audit`, scritta nella stessa transazione del dato, D-074) e ogni payload rigenerato
-- dal notturno avvisano il server con NOTIFY: il server (server/live.js) ascolta con UNA connessione e lo inoltra ai browser collegati.
-- Il NOTIFY parte solo al COMMIT (una transazione annullata non avvisa) e i doppioni della stessa transazione Postgres li scarta: cento
-- righe di registro con un clic = un avviso. Testo: «<locale>:<cosa>». Senza nessuno in ascolto (Vercel, Neon) costa praticamente zero.
CREATE OR REPLACE FUNCTION mdz_live_avvisa() RETURNS trigger AS $f$
DECLARE cosa text := 'fatture';
BEGIN
  -- NEW.entita esiste solo su audit: plpgsql risolve i campi del record anche nel ramo non preso di un CASE
  -- (su payload_cache dava «record "new" has no field "entita"» e fermava il sync). Va letto in un IF separato.
  IF TG_TABLE_NAME = 'audit' THEN cosa := NEW.entita; END IF;
  PERFORM pg_notify('mdz_live', left(NEW.tenant_id || ':' || coalesce(cosa, ''), 200));
  RETURN NULL;
END
$f$ LANGUAGE plpgsql;
DO $$
BEGIN
  DROP TRIGGER IF EXISTS mdz_live ON audit;
  CREATE TRIGGER mdz_live AFTER INSERT ON audit FOR EACH ROW EXECUTE FUNCTION mdz_live_avvisa();
  DROP TRIGGER IF EXISTS mdz_live ON payload_cache;
  CREATE TRIGGER mdz_live AFTER INSERT OR UPDATE OF generato ON payload_cache FOR EACH ROW EXECUTE FUNCTION mdz_live_avvisa();
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'avvisi in diretta NON creati (%): %', SQLSTATE, SQLERRM;
END
$$;

COMMIT;
