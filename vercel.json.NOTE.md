# Note su `vercel.json`

Queste note stavano **dentro** `vercel.json` come chiavi `_nota_*`. Dal 2026-09-14 il
validatore di Vercel CLI 59.16 rifiuta le proprietà aggiuntive
(`Invalid vercel.json - should NOT have additional property _nota_git`), quindi il
commento vive qui. **Non rimetterle nel JSON**: il deploy si blocca prima di partire.

## `git.deploymentEnabled: false`
Il progetto Vercel resta collegato al repo GitHub (utile per audit e per riprendere il
progetto), ma nessun push deve produrre un deploy. La pubblicazione avviene **solo via CLI**
dallo stage `/tmp/mdz-deploy` (`scripts/pubblica.sh`).

La premessa originale di D-032 — "l'artefatto pubblicato contiene i dati del cliente,
quindi il repo non può deployare" — è **decaduta** con D-035: ora l'artefatto è un guscio
da 15 KB senza un dato. Ma `private/` resta gitignorato, quindi un build da git servirebbe
un sito **senza** `cruscotto.html` e sostituirebbe la demo funzionante. Si riaccende
`deploymentEnabled` solo dopo aver committato il guscio e verificato un deploy da git.

## Una sola funzione, una sola rewrite (D-107, 09/10)
Tutto va a `api/gate.js`, che è l'**unica** funzione: pagine, `/app.js` e anche `/api/<nome>`, che il
gate smista al suo handler in `api/_rotte/` (i file che cominciano per `_` non diventano funzioni).
Prima c'era una funzione per API e `/api/(.*)` si mappava su se stesso prima del catch-all; sul
piano Hobby le funzioni per deploy sono al massimo 12 e con `/api/abbattimento` eravamo a 12.
I file veri (la web root `static/`) hanno sempre la precedenza sulle rewrite: `robots.txt` e le
immagini non passano dal gate.

- `maxDuration: 20` è il più alto che serviva prima (`dati.js`; gate e fattura 15). Si paga il
  tempo di CPU usato, non il massimo.
- `includeFiles` è un glob di node-glob: `private/**` (guscio e app, letti con `fs` dal gate) e
  `src/fatturapa.js` (lo richiede la fattura; il bundler lo seguirebbe da solo, resta per sicurezza).
- Rotta nuova = un file in `api/_rotte/` + una riga in `ROTTE` dentro `api/gate.js`
  (`scripts/check_rotte.js` controlla che coincidano).

## `git.deploymentEnabled`
Superato da D-051: dal 2026-10-01 il deploy è il push su `main`, con il cancello di
`scripts/build_vercel.sh`.
