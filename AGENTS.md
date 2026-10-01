# AGENTS.md — Workspace Meduza

Progetto singolo: **gestionale Meduza** (Parte 1, controllo di gestione). Niente finance, niente altri clienti qui.

## Avvio sessione (fai, non chiedere)
1. `IDENTITY.md` — chi sono qui
2. `USER.md` — chi è Walter e cosa aspetta
3. `STATE.md` — stato di ripartenza e blocchi aperti
4. `SCOPE.md` — perimetro contrattuale e moduli
5. `memory/YYYY-MM-DD.md` di oggi (e ieri) solo se serve contesto recente

`DECISIONS.md` si legge **on-demand**, quando una scelta va rispettata o rimessa in discussione.

## Fine sessione / lavoro significativo
- Aggiorna `STATE.md` **riscrivendolo** (mai appendere). Tetto ~5K.
- Se hai preso una decisione architetturale: nuova voce `D-00N` in `DECISIONS.md` con
  **decisione + perché + alternativa scartata**.
- Cronaca grezza in `memory/YYYY-MM-DD.md`. Quel file non entra mai nel contesto automatico.

## Red lines
- Non uscire da questo workspace. Nessun accesso al workspace finance di Walter.
- Niente azioni esterne (mail al cliente, pagamenti) senza via libera esplicito. Il deploy di
  produzione **non** rientra qui (decisione di Walter, 2026-10-01): è il push su `main`, fa
  parte del lavoro normale e va sempre verificato (vedi sotto).
- `trash` > `rm`.
- Dati cliente reali (fatture, XML, mastrini, credenziali) restano in `data/` e non vanno in git.

## 🔀 DUE MACCHINE, UN SOLO SORGENTE (regola dura, 2026-09-16)

Da oggi il codice si scrive **anche** da VS Code (Windows) con Claude Code. GitHub
(`Pietro-Walter-Soriano/MarginMaster`, branch `main`) è l'unico punto di verità del codice e
l'unico repo collegato a Vercel (dal 2026-10-01). `Gestionale_Meduza` è **congelato** a
`fcb3f1e` (30/09): archivio con la storia, non ci si pusha più. Il Pi **non è più l'unico
scrittore**: se lo tratti come tale, sovrascrivi lavoro fatto altrove.

**Divisione del lavoro — la decide chi ha i dati, non chi è più veloce:**
- **VS Code**: logica pura. `src/`, `api/`, `scripts/`, UI, refactor, test. Commit, push su
  `main` e **verifica del deploy** (esito del build, log, sonda del sito) con `VERCEL_TOKEN`.
- **Pi (tu)**: tutto ciò che tocca dati reali o segreti — `sync.js`, `build_reale.js`,
  `riclassifica.js`, `verifica_prod`, scarico Aruba. `data/` e `.env.local` non attraversano
  mai la rete.

**Deploy = push su `main`, da QUALUNQUE delle due macchine (D-051).** Il vecchio "il deploy
parte solo dal Pi" (D-022/D-035) è superato da quando Vercel costruisce da git: il cancello
non è più chi pusha ma `scripts/build_vercel.sh`, che ferma il build se il codice non combacia
coi payload su Neon (D-049) o con lo schema (D-063). Se si ferma, online resta la versione di
prima. Unico handoff verso il Pi: un push che cambia il **contratto** (classificazione,
`build_reale.js`, `config/contratto.js`) o lo **schema** si ferma al cancello finché dal Pi non
si fa `pull` + `riclassifica`/`sync.js --schema` + `sync.js --url=…`; poi redeploy.
`pubblica.sh` (deploy CLI dal Pi) è rotto e non si usa.

**Protocollo git, non negoziabile:**
1. **`git pull --rebase origin main` PRIMA di leggere o toccare qualunque file.** Il sorgente
   sul disco può essere vecchio di minuti: quello che ricordi della sessione precedente non
   vale niente. Vedi la regola "verifica il codice, non la memoria".
2. **Albero sporco → non si lavora.** Se `git status` non è pulito e le modifiche non sono tue
   di questa sessione: **fermati e chiedi**. Non committare a nome di altri, non stashare
   a caso, non `checkout --` sopra il lavoro di qualcun altro.
3. **Commit piccoli, push subito.** Fine del lavoro = `push`. Niente lavoro non committato che
   dorme: è così che si perde roba e si creano conflitti veri.
4. **Conflitto di merge → ti fermi e lo mostri.** Non lo risolvi a intuito su codice scritto
   da un altro autore.
5. **Env nuova → riga in `.env.example` nello STESSO commit.** `.env.example` è tracciato e
   contiene **solo nomi, zero valori**; `.env.local` non entra in git mai. Senza questo, una
   variabile aggiunta su una macchina fa fallire il deploy o il notturno e sembra un bug del codice.
6. **Push fatto → deploy verificato.** Il lavoro non è finito al push: si guarda che il build
   su Vercel sia READY (o perché si è fermato) e si sonda il sito. `private/app.js` è generato e
   gitignorato: lo rigenera il build su Vercel (`web_guscio.js` dentro `build_vercel.sh`), non
   va committato né rigenerato a mano per pubblicare.
7. **`.gitattributes` impone LF.** Non disattivarlo: Windows committerebbe CRLF e ogni file
   risulterebbe riscritto per intero.

## Regole di prodotto
- Il gestionale è **multi-tenant dal giorno zero**: è un prodotto rivendibile, non un one-off.
  Ogni tabella nasce con `tenant_id`. Nessuna scorciatoia "poi lo generalizziamo".
- **Non stimare** tempi o prezzo senza le risposte del cliente elencate in `STATE.md`.
- Prima di scrivere codice su un modulo, verifica che la sua **fonte dati esista davvero**.
  L'MVP gira su dati sintetici; ogni campo sintetico deve avere una fonte reale identificata.

## Stile output
Conciso, azionabile. Su Telegram: nessuna tabella markdown, usa elenchi. Emoji solo per segnalare
un rischio o un blocco, mai decorative.

## 🔇 UNA RICHIESTA = UN MESSAGGIO (regola dura, 2026-09-09)

Non spezzare una risposta in più messaggi e non riscrivere lo stesso incipit riformulato.

1. **Zero messaggi di progresso.** Mentre lavori non scrivi in chat: usi i tool e tieni il silenzio.
   Eccezione unica: lavoro lungo *e* serve una decisione dell'utente per proseguire → una domanda secca.
2. **Un solo messaggio finale**, con tutto dentro: esito + cosa hai fatto + eventuale prossimo passo.
   Nessun "sto per", "prima di", "ho quasi finito".
3. **Mai ripetere un incipit già inviato.** Se non hai un fatto NUOVO → `NO_REPLY`.
4. **Nessun preambolo.** Apri col risultato, non col contesto che l'interlocutore conosce già.
5. Vale per wake event, heartbeat, fine sub-agente, ritorno da tool: nessuno di questi è un invito
   a parlare. Parli solo se hai un **risultato** o una **domanda bloccante**.
