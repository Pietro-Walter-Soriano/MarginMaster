# Richiesta dati al cliente — 26/08/2026

Contesto: Aruba confermato, P.IVA unica, adapter+parser pronti e collaudati.
Tre richieste in ordine di impatto. Escluse volutamente: mastrini/software commercialista,
quota di variabilità dei costi, allocazione costi sui 6 centri → sono decisioni da prendere a voce,
non dati da chiedere per iscritto. In lista sembrerebbero compiti e diluirebbero le due richieste
che sbloccano davvero.

---

Oggetto: Meduza — tre cose per accendere il cruscotto sui dati veri

Ciao Tony,

il motore è pronto e gira già su dati di prova: legge le fatture elettroniche, le classifica per
conto e per prodotto e alimenta il cruscotto. Per accenderlo sui vostri numeri veri mi servono tre
cose. Le metto in ordine: la prima da sola sblocca metà del lavoro.

**1) Le credenziali del "servizio web" di Aruba**

Avete confermato Aruba, ed è la notizia migliore possibile: si legge direttamente da lì, senza
toccare nulla sul portale dell'Agenzia delle Entrate.

Mi servono username e password del **servizio web** (web service) dell'utenza Aruba Fatturazione
Elettronica. Attenzione: non sono necessariamente le stesse con cui entrate nel pannello. Se non le
trovate, le fornisce Aruba su richiesta, oppure le ha chi vi ha configurato la fatturazione
elettronica.

Con quelle faccio **una sola verifica in lettura** — non scarico e non modifico niente — e in due
minuti so:

- se su questa utenza l'accesso ai dati è già attivo. Su alcuni piani va abilitato: è una richiesta
  ad Aruba, oppure una delega che il vostro commercialista può fare in pochi minuti;
- **fino a quando indietro arriva il vostro archivio.** Questo è il punto che vale più di tutti: se
  Aruba conserva anche gli anni passati, lo storico lo prendiamo da lì e non serve nessun'altra
  procedura.

Se preferite non mandare credenziali per iscritto, l'alternativa è uno **screenshot del pannello
Aruba, sezione fatture ricevute, con il filtro data portato il più indietro possibile**. Mi dà quasi
le stesse risposte.

**2) Quale registratore di cassa / POS usate, e come esporta**

Le fatture dei fornitori mi dicono tutto quello che spendete. Ma quello che **incassate** sono
scontrini, e quelli esistono solo dentro la cassa. Senza il POS il cruscotto vede i costi e non i
ricavi: mostrerebbe una perdita che non esiste. E non vede coperti, scontrino medio e mix dei
piatti — e senza sapere cosa è stato venduto, il food cost non si calcola.

Mi serve: marca e modello (o nome del software del gestionale di sala) e se esiste una funzione di
**esportazione** dei dati (Excel/CSV) o un collegamento verso l'esterno. Se avete il contatto
dell'assistenza della cassa, è la via più rapida: due domande e si chiude.

**3) Un nome, per due lavori diversi**

- **Compilare le ricette dei piatti** — quali ingredienti e quanti grammi. È un lavoro una volta
  sola, stimo 80-150 piatti. Serve chi conosce la cucina, non chi conosce i computer.
- **Dieci minuti a settimana** per guardare la lista dei prodotti che il sistema non ha riconosciuto
  e dire cos'è ciascuno. Questo invece è per sempre, ed è la cosa che tiene onesto il food cost nel
  tempo.

Sono due persone diverse, e devono stare da voi: nessuno da fuori può sapere che "CT DA 10" è una
cassa di pomodori da 10 kg.

Poi, quando c'è tempo e senza fretta: l'elenco dei prodotti che comprate **a collo o a cassa con i
chili o i pezzi che contengono** (es. "cassa pomodori = 10 kg"). In fattura non è scritto, e senza
quel dato i costi per porzione restano approssimati.

I punti 1 e 2 sono quelli che tengono fermo tutto il resto. Se mi arriva anche solo il punto 1, parto
subito.

---

## Note per Walter (non per il cliente)

- Le credenziali del servizio web sono **dato fiscale di un terzo**: farle arrivare su canale
  decente, non in chiaro via mail. E chiarire chi le detiene e con che delega.
- Se torna **403**, non è un problema tecnico: è utenza Base senza delega → upgrade Premium oppure
  delega dal commercialista (gratis se lui è già su Premium). Da dire subito, altrimenti sembra un
  nostro inciampo.
- Non ho messo in lista mastrini, quota di variabilità e allocazione costi sui 6 centri. Le prime due
  sono roba da commercialista, la terza è una **decisione di business** — decide quale centro sembra
  perdere soldi. Se il cliente chiude i DJ set, quella scelta non deve nascere da una nostra
  chiave di riparto messa a caso in un elenco.
- Da dire a voce quando si guarda il cruscotto: **mese verde ≠ soldi in banca** (competenza, non
  cassa).
