# MEDUZA — STATE (sempre caricato; riscritto, non appeso)
**Cosa è:** gestionale + cruscotto per Meduza (Bisceglie), prodotto multi-tenant. Solo Parte 1 — Controllo di gestione.
> Il perché e le alternative stanno in `DECISIONS.md` (104 voci); perimetro in `SCOPE.md`.

## Stato (2026-10-08)
- **UI refresh, branch `v0/marginmaster-ui-redesign-a746a491` (non Production):** piano `prime-implementation` approvato; shell, navigazione drawer accessibile, cruscotto e viste operative/accessi/tracciabilità rinnovati. Nessuna modifica a schema, contratto o logica dati.
- **D-104 — preview design:** `npm run dev` genera `private/preview.html` dal seed sintetico e avvia la preview locale su 3000. Nessun file in `data/` o `dist/`. Banner esplicito; letture API solo sintetiche/empty, scritture 503; `A.accesso()` chiude le API in Vercel Preview/Development prima di leggere sessione o DB. Il gate Production resta invariato e richiede il cookie. `web_hash.js` indica credenziali solo Production.
- **Verifica:** `check_preview.js`, `smoke.js` (15 tab, 7 periodi, 0 errori JS), `bash -n`, `node --check`, `git diff --check`; browser verificato a 708×601, home e logout → home. Il server preview locale è attivo. Il build completo `build_vercel.sh` non è stato eseguito qui perché interroga il contratto/payload Neon reale; nessun dato cliente toccato.
- D-100/101/102/103: in produzione; D-103 collega prezzo/punto Confronto alla fattura. I dettagli restano in `DECISIONS.md`.

## Come si tocca la produzione
- VS Code/v0 scrive logica pura. Pi gestisce `data/`, segreti, `sync.js`, `build_reale.js`, riclassifica e verifiche sul reale. Non copiare dati o `.env.local` in questo repo.
- **Non pushare `main` senza richiesta esplicita.** `main` è la produzione Vercel; il lavoro UI/preview resta sul branch feature.
- Contratto/classificazione/schema: build fermo finché il Pi non fa pull + riclassifica/sync richiesto e redeploy. `api/_lib/contratto.json` va generato e committato con il codice quando cambia il contratto.
- Deploy Production: push `main`, poi verificare build READY, log e sonda (`scripts/sonda_prod.sh`, dal Pi).

## Architettura e regole dati
- Pi = fonte di verità XML (`data/reale/`); Neon serve il web. Dati reali e credenziali non entrano in git.
- Ogni tabella è tenant-scoped dal giorno zero. Tenant del deploy, mai `?tenant=` dell'utente.
- Input umano non rigenerabile: `correzione`, `prezzi_base`, `unita_riferimento`, `zona_manuale`, `unita_manuale`, `preparazione*`, `utente`, `permesso_livello`, `audit`.
- Permessi controllati lato API in `A.accesso()`; il client nasconde soltanto. I periodi li conta `perGg()` in `src/app.js`.
- Classificazione: macro › categoria › sottocategoria › gruppo › zona › referenza; decide `priorita`, mai la posizione. La zona a mano vince. Nessun dato sintetico è fonte per campi non identificati.

## Aperti
- **Da verificare sul Pi:** bicchieri Cartaria Leuci (0,39→0,54), assenti nel vecchio Alert; descrizione/UM potrebbe spezzare la serie.
- `scripts/pubblica.sh` è rotto: usare `git push`; valutare riparazione/rimozione. Backup `backup_correzione.js` salva solo `correzione`; altri input umani senza backup remoto.
- Accessi: LV2/LV3 non cambiano da soli password; alcune API accettano ancora `?tenant=`. Tony non è su Neon; Walter lo crea dal pannello. Registro `audit` append-only.
- `check_tabelle`, `check_periodo.js`, `check_contratto.js` hanno check rossi/timeout preesistenti, da eseguire sul Pi. «Da chiamare» in `alertAlti` e cockpit ancora da correggere con ok.
- Pasta secca è una micro-categoria unica; chiedere se separare per formato. Restano in attesa le risposte cliente su POS, ricette, kg/collo CT, variabilità, mastrini/commercialista, costi condivisi e scadenza.

## Note operative
- Tenant P.IVA in `config/contratto.js`; tenant id `meduza`.
- Credenziale login permanente gestita solo sul Pi in `data/segreti/gate.txt`; non riportare valori qui. `data/segreti/utenze.txt` da cancellare.
- Token Openapi, PAT GitHub `admin:true`, credenziali Aruba e PAT fine-grained VS Code da revocare.
- «Mese verde ≠ soldi in banca»: competenza, non cassa.

## Repo
`Pietro-Walter-Soriano/MarginMaster` (privato, `main` = Production Vercel); `Gestionale_Meduza` congelato a `fcb3f1e`. Protocollo: pull/rebase prima di leggere o modificare, albero sporco non proprio → stop, commit piccoli e push sul branch assegnato.
