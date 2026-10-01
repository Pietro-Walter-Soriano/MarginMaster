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

## Ordine dei `rewrites` (è significativo)
`/api/(.*)` si mappa su se stesso **prima** del catch-all, altrimenti il catch-all
inghiottirebbe `/api/dati` e il cruscotto riceverebbe la pagina di login dentro una
`fetch` JSON. Non è un buco: `api/dati.js` verifica lo **stesso** cookie di `api/gate.js`,
quindi non esiste percorso ai dati senza autenticazione.
