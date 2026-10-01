/* MEDUZA — generatore di corpus fatture passive REALISTICHE con VERITA' A TERRA.

   A che serve, dato che check_match.js e' gia' verde:
   check_match.js prova che il motore fa quello che ho deciso debba fare. Non prova
   che le soglie siano tarate giuste, perche' le descrizioni di quel test le ho
   scritte io conoscendo l'algoritmo. E' un test di regressione, non una misura.

   Qui invece genero descrizioni SPORCHE per deformazione meccanica degli alias —
   abbreviazioni, marca in coda, codice articolo davanti, collo, refusi — e per
   ognuna dichiaro il codice referenza ATTESO. Cioe' la verita' a terra.

   PERCHE' LA VERITA' A TERRA E' IL PUNTO:
   Senza di lei si misura solo la COPERTURA (quante righe hanno matchato), che e'
   la metrica che inganna: si alza abbassando la soglia, e cosi' si comprano match
   sbagliati. Un match MANCATO costa lavoro manuale (la riga finisce in coda, si
   vede). Un match SBAGLIATO costa una decisione errata sul food cost e NON si
   vede: il gambero rosso finito su "Branzino" fa un prezzo/kg plausibile.
   I due errori non sono simmetrici, quindi non si possono ottimizzare insieme.

   I DECOY sono metà del valore di questo file: righe costruite per NON dovere
   matchare (gamberi sgusciati cotti, mozzarella di bufala, parmigiano 36 mesi).
   Un motore che le accetta ha copertura piu' alta ed e' peggio.               */

const path = require("path");
const tass = require(path.join(__dirname, "..", "config", "tassonomia.json"));

/* PRNG deterministico (mulberry32): il corpus deve essere identico a ogni run,
   altrimenti la ricalibrazione delle soglie inseguirebbe il rumore.          */
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];

/* ============================================================ fornitori
   Ragioni sociali costruite per esercitare le regole_fornitore di conti.json
   (token ITTICA/CASEIFICIO/MOLINO/...). `atteso_conto` = verita' a terra L1.  */
const FORNITORI = [
  { nome: "ITTICA ADRIATICA S.R.L.",              piva: "04512980721", conto: "MAT-FOOD",     cat: ["Pesce"] },
  { nome: "PESCHERIA DEL GARGANO SNC",            piva: "03877110718", conto: "MAT-FOOD",     cat: ["Pesce"] },
  { nome: "CASEIFICIO PUGLIESE SOC.COOP.",        piva: "05123440726", conto: "MAT-FOOD",     cat: ["Latticini"] },
  { nome: "MOLINO DE VITA S.P.A.",                piva: "01998760713", conto: "MAT-FOOD",     cat: ["Farine"] },
  { nome: "ORTOFRUTTA BISCEGLIE DI LOPS & C.",    piva: "06233150729", conto: "MAT-FOOD",     cat: ["Ortofrutta", "Grassi e oli"] },
  { nome: "CARNI SCELTE DEL SUD S.R.L.",          piva: "04001220724", conto: "MAT-FOOD",     cat: ["Carne"] },
  { nome: "BEVERAGE DISTRIBUZIONE PUGLIA SRL",    piva: "07112340725", conto: "MAT-BEV",      cat: ["Bevande"] },
  { nome: "CANTINE DEL LEVANTE S.A.G.L.",         piva: "05990010723", conto: "MAT-BEV",      cat: ["Vini"] },
  { nome: "PULIMAX FORNITURE IGIENE S.R.L.",      piva: "03555670727", conto: "MAT-NONFOOD",  cat: ["Non food"] },
];

/* Fornitori di SERVIZI/UTENZE: righe che non sono merce da tassonomia.
   Servono a provare che il motore NON le forza su una referenza food e che il
   conto arriva comunque dal fornitore (L1 da solo). Sono la meta' delle fatture
   passive vere di un ristorante e nel corpus non possono mancare.            */
const FORNITORI_SERVIZI = [
  { nome: "ENERGIA PUGLIA MERCATO LIBERO S.P.A.", piva: "02298940729", conto: "UTE-ENERGIA",
    righe: ["ENERGIA ELETTRICA F1 CONSUMI PERIODO", "QUOTA POTENZA IMPEGNATA", "ONERI DI SISTEMA ASOS", "TRASPORTO E GESTIONE CONTATORE"] },
  { nome: "ITALGAS RETI DISTRIBUZIONE S.P.A.",    piva: "01207320719", conto: "UTE-GAS",
    righe: ["GAS METANO USO COTTURA SMC", "QUOTA FISSA DISTRIBUZIONE GAS", "IMPOSTA DI CONSUMO GAS"] },
  { nome: "ACQUEDOTTO PUGLIESE S.P.A.",           piva: "00347000721", conto: "UTE-ACQUA",
    righe: ["FORNITURA ACQUA POTABILE MC", "QUOTA FISSA FOGNATURA", "DEPURAZIONE"] },
  { nome: "STUDIO TRIBUTARIO ASSOCIATO SRL",      piva: "06788230720", conto: "SER-COMMERC",
    righe: ["COMPETENZE PROFESSIONALI TENUTA CONTABILITA", "ELABORAZIONE CEDOLINI PAGA", "DICHIARAZIONE IVA ANNUALE"] },
  { nome: "CLIMA IMPIANTI MANUTENZIONI SRL",      piva: "04456670726", conto: "SER-MANUT",
    righe: ["MANUTENZIONE ORDINARIA IMPIANTO FRIGO", "SOSTITUZIONE COMPRESSORE CELLA", "DIRITTO DI CHIAMATA TECNICO"] },
  { nome: "REGISTRATORI TELEMATICI SOFTWARE SRL", piva: "03211980728", conto: "SER-SOFTWARE",
    righe: ["CANONE ANNUO GESTIONALE CASSA", "ASSISTENZA REGISTRATORE TELEMATICO RT"] },
];

/* ==================================================== deformazioni sporche
   Ogni deformazione imita un modo REALE in cui i fornitori scrivono. Non sono
   rumore casuale: sono i pattern che ho visto nelle fatture vere (Openapi
   sandbox + esempi ufficiali AdE + fixture DAC del 25/08).                   */

const MARCHE = ['"AAA"', "SELEZ.", "PRIMO PREZZO", "LINEA HORECA", "BIO", "IGP", "MARCA NOSTRA"];

function abbrevia(s) {
  /* Tronca le parole lunghe e ci mette il punto: `MOZZARELLA FIORDILATTE`
     -> `MOZZAR.FIORDIL.`  E' lo stile dei gestionali dei fornitori, che hanno
     il campo descrizione a 40 caratteri. */
  return s.split(" ").map(w => (w.length > 6 ? w.slice(0, 6) + "." : w)).join(" ").replace(/\. /g, ".");
}
function refuso(r, s) {
  /* Scambia due lettere adiacenti in una parola lunga: il classico errore di
     data entry. Deve restare riconoscibile: se il motore lo perde, e' un dato
     su quanto e' fragile, non un bug del corpus. */
  const p = s.split(" ");
  const i = p.findIndex(w => w.length > 5);
  if (i < 0) return s;
  const w = p[i], j = 2 + Math.floor(r() * (w.length - 3));
  p[i] = w.slice(0, j) + w[j + 1] + w[j] + w.slice(j + 2);
  return p.join(" ");
}
const DEFORMAZIONI = [
  { nome: "alias-nudo",     f: (r, a) => a },
  { nome: "abbreviata",     f: (r, a) => abbrevia(a) },
  { nome: "marca-in-coda",  f: (r, a) => a + " " + pick(r, MARCHE) },
  { nome: "codice-davanti", f: (r, a) => "ART." + (1000 + Math.floor(r() * 8999)) + " " + a },
  { nome: "collo-in-coda",  f: (r, a) => a + " " + pick(r, ["CT/6", "CASSA 5KG", "CT 10KG", "CONF.12", "SACCO 25KG"]) },
  { nome: "refuso",         f: (r, a) => refuso(r, a) },
  { nome: "grammatura",     f: (r, a) => a + " GR" + pick(r, ["800", "500", "1000"]) + "SG" },
  { nome: "tutto-attaccato",f: (r, a) => a.replace(/ /g, ".") },
];

/* ================================================================= decoy
   Costruiti dai token_esclusi della tassonomia: prodotti che ASSOMIGLIANO a una
   referenza ma sono un'altra cosa, quindi `atteso: null`. Se il motore li
   accetta, la copertura sale e il food cost si sporca. */
function decoys() {
  const out = [];
  for (const ref of tass.referenze) {
    for (const escl of (ref.token_esclusi || [])) {
      const base = ref.alias[0];
      out.push({ descrizione: (base + " " + escl).replace(/\s+/g, " ").trim(), atteso: null,
                 perche: `${ref.codice} + token escluso "${escl}"`, categoria: ref.categoria });
    }
  }
  /* Prodotti food plausibili ma semplicemente ASSENTI dalla tassonomia: e' il
     caso piu' frequente in assoluto in produzione (22 referenze non coprono un
     menu). Devono finire in coda con un motivo, non su una referenza vicina. */
  const fuori = ["CAPESANTE SGUSCIATE", "PANE CARASAU", "PISTACCHIO DI BRONTE GRANELLA",
    "GUANCIALE STAGIONATO", "CAFFE MISCELA BAR KG", "ZUCCHERO BUSTINE", "LIMONI DI SORRENTO",
    "FUNGHI PORCINI SURGELATI", "SALE MARINO GROSSO", "ACETO BALSAMICO IGP",
    "STRACCIATELLA DI BURRATA", "GAMBERI ARGENTINI L2", "TONNO PINNE GIALLE LOMBO"];
  for (const d of fuori) out.push({ descrizione: d, atteso: null, perche: "fuori tassonomia", categoria: null });
  return out;
}

/* ========================================================= corpus di righe */
function righeCorpus(seed) {
  const r = rng(seed || 20260911);
  const out = [];
  for (const ref of tass.referenze) {
    for (const d of DEFORMAZIONI) {
      const alias = pick(r, ref.alias);
      out.push({
        descrizione: d.f(r, alias), atteso: ref.codice, deformazione: d.nome,
        categoria: ref.categoria, um: ref.um_canonica,
        unita: pick(r, Object.keys(ref.conv || { KG: 1 })),
      });
    }
  }
  for (const d of decoys()) out.push(Object.assign({ deformazione: "decoy", unita: "KG" }, d));
  return out;
}

/* ============================================================ XML FatturaPA
   Genero XML veri (namespace AdE, FPR12) e non oggetti JSON di comodo: la
   catena da provare e' `aruba.js -> fatturapa.js -> match.js`, e fatturapa.js
   deve digerire XML. Un mock JSON salterebbe il pezzo piu' fragile.          */
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const d8 = n => n.toFixed(8);

function linea(i, rg) {
  const q = rg.qty, pu = rg.prezzo, pt = +(q * pu).toFixed(2);
  return `   <DettaglioLinee>
    <NumeroLinea>${i}</NumeroLinea>${rg.tipo_cessione ? `
    <TipoCessionePrestazione>${rg.tipo_cessione}</TipoCessionePrestazione>` : ""}${rg.codice_articolo ? `
    <CodiceArticolo><CodiceTipo>FORN</CodiceTipo><CodiceValore>${esc(rg.codice_articolo)}</CodiceValore></CodiceArticolo>` : ""}
    <Descrizione><![CDATA[${rg.descrizione}]]></Descrizione>
    <Quantita>${d8(q)}</Quantita>${rg.unita ? `<UnitaMisura>${esc(rg.unita)}</UnitaMisura>` : ""}
    <PrezzoUnitario>${d8(pu)}</PrezzoUnitario><PrezzoTotale>${d8(pt)}</PrezzoTotale>
    <AliquotaIVA>${d8(rg.iva)}</AliquotaIVA>${rg.lotto ? `
    <AltriDatiGestionali><TipoDato>LOTTO</TipoDato><RiferimentoTesto>${esc(rg.lotto)}</RiferimentoTesto></AltriDatiGestionali>` : ""}
   </DettaglioLinee>`;
}

function fatturaXml(f) {
  const riep = {};
  for (const rg of f.righe) {
    const pt = +(rg.qty * rg.prezzo).toFixed(2);
    riep[rg.iva] = +((riep[rg.iva] || 0) + pt).toFixed(2);
  }
  const tot = Object.entries(riep).reduce((s, [al, imp]) => s + imp + +(imp * al / 100).toFixed(2), 0);
  return `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="FPR12" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">
 <FatturaElettronicaHeader>
  <DatiTrasmissione>
   <IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>${f.piva}</IdCodice></IdTrasmittente>
   <ProgressivoInvio>${f.prog}</ProgressivoInvio><FormatoTrasmissione>FPR12</FormatoTrasmissione>
   <CodiceDestinatario>${f.destinatario || "KRRH6B9"}</CodiceDestinatario>
  </DatiTrasmissione>
  <CedentePrestatore>
   <DatiAnagrafici>
    <IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>${f.piva}</IdCodice></IdFiscaleIVA>
    <Anagrafica><Denominazione>${esc(f.fornitore)}</Denominazione></Anagrafica>
    <RegimeFiscale>RF01</RegimeFiscale>
   </DatiAnagrafici>
   <Sede><Indirizzo>VIA DEL PORTO</Indirizzo><CAP>70052</CAP><Comune>BISCEGLIE</Comune><Provincia>BT</Provincia><Nazione>IT</Nazione></Sede>
  </CedentePrestatore>
  <CessionarioCommittente>
   <DatiAnagrafici>
    <IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>${f.pivaCliente || "08411150728"}</IdCodice></IdFiscaleIVA>
    <Anagrafica><Denominazione>MEDUZA S.R.L.</Denominazione></Anagrafica>
   </DatiAnagrafici>
   <Sede><Indirizzo>LUNGOMARE</Indirizzo><CAP>70052</CAP><Comune>BISCEGLIE</Comune><Provincia>BT</Provincia><Nazione>IT</Nazione></Sede>
  </CessionarioCommittente>
 </FatturaElettronicaHeader>
 <FatturaElettronicaBody>
  <DatiGenerali><DatiGeneraliDocumento>
   <TipoDocumento>${f.tipo || "TD01"}</TipoDocumento><Divisa>EUR</Divisa>
   <Data>${f.data}</Data><Numero>${esc(f.numero)}</Numero>
   <ImportoTotaleDocumento>${tot.toFixed(2)}</ImportoTotaleDocumento>
  </DatiGeneraliDocumento></DatiGenerali>
  <DatiBeniServizi>
${f.righe.map((rg, i) => linea(i + 1, rg)).join("\n")}
${Object.entries(riep).map(([al, imp]) =>
  `   <DatiRiepilogo><AliquotaIVA>${d8(+al)}</AliquotaIVA><ImponibileImporto>${imp.toFixed(2)}</ImponibileImporto><Imposta>${(imp * al / 100).toFixed(2)}</Imposta></DatiRiepilogo>`).join("\n")}
  </DatiBeniServizi>
  <DatiPagamento><CondizioniPagamento>TP02</CondizioniPagamento>
   <DettaglioPagamento><ModalitaPagamento>MP05</ModalitaPagamento><ImportoPagamento>${tot.toFixed(2)}</ImportoPagamento></DettaglioPagamento>
  </DatiPagamento>
 </FatturaElettronicaBody>
</p:FatturaElettronica>`;
}

/* ================================================= assemblaggio delle fatture
   Le righe del corpus vengono distribuite ai fornitori COERENTI (il pesce dal
   pescivendolo), perche' e' cosi' in produzione e perche' altrimenti non si
   proverebbe mai la correzione "categoria del prodotto batte fornitore".
   Ma non tutte: una quota va di proposito al fornitore SBAGLIATO (l'olio dal
   fornitore di ortofrutta e' un caso vero, gia' in check_match).             */
function generaCorpus(opz) {
  const o = opz || {};
  const r = rng(o.seed || 20260911);
  const righe = righeCorpus(o.seed);
  const perFornitore = new Map(FORNITORI.map(f => [f.nome, []]));

  for (const rg of righe) {
    let cands = FORNITORI.filter(f => rg.categoria && f.cat.indexOf(rg.categoria) >= 0);
    if (!cands.length) cands = FORNITORI;                 // decoy e fuori-tassonomia: a chiunque
    if (r() < 0.12) cands = FORNITORI;                     // 12% al fornitore incoerente
    perFornitore.get(pick(r, cands).nome).push(rg);
  }

  const fatture = [];
  let prog = 0;
  /* 12 mesi di fatture: ogni fornitore fattura ogni ~2 settimane, righe a lotti
     di 4-8 come in una bolla vera. Il prezzo oscilla nel tempo (stagionalita'):
     serve per avere una serie storica su cui il cruscotto possa dire qualcosa. */
  for (const F of FORNITORI) {
    const mie = perFornitore.get(F.nome);
    let i = 0, giorno = 0;
    while (i < mie.length) {
      const n = 4 + Math.floor(r() * 5);
      const fetta = mie.slice(i, i + n); i += n;
      const dt = new Date(Date.UTC(2025, 8, 15 + giorno * 14 + Math.floor(r() * 3)));
      giorno++;
      if (!fetta.length) break;
      const righeF = fetta.map((rg, k) => ({
        descrizione: rg.descrizione,
        qty: +(1 + r() * 20).toFixed(2),
        prezzo: +(1.2 + r() * 22).toFixed(2),
        unita: rg.unita, iva: rg.categoria === "Non food" ? 22 : (r() < 0.75 ? 10 : 22),
        codice_articolo: r() < 0.4 ? "F" + (100 + Math.floor(r() * 899)) : null,
        lotto: r() < 0.3 ? "L" + dt.toISOString().slice(2, 10).replace(/-/g, "") : null,
        _atteso: rg.atteso, _deformazione: rg.deformazione, _perche: rg.perche || null,
      }));
      /* spesa accessoria: TipoCessionePrestazione=AC. Non e' merce, non deve
         finire in coda come "prodotto non riconosciuto". */
      if (r() < 0.35) righeF.push({ descrizione: "Trasporto e consegna", qty: 1, prezzo: 15,
        unita: null, iva: 22, tipo_cessione: "AC", _atteso: null, _deformazione: "accessoria" });
      prog++;
      fatture.push({
        fornitore: F.nome, piva: F.piva, atteso_conto: F.conto,
        data: dt.toISOString().slice(0, 10),
        numero: `${dt.getUTCFullYear()}/${String(prog).padStart(5, "0")}`,
        prog: String(prog).padStart(5, "0"), righe: righeF, tipo: "TD01",
      });
    }
  }

  /* Utenze e servizi: 12 mesi ciascuno. Sono ~40% delle fatture passive vere. */
  for (const S of FORNITORI_SERVIZI) {
    for (let m = 0; m < 12; m++) {
      const dt = new Date(Date.UTC(2025, 8 + m, 5 + Math.floor(r() * 5)));
      prog++;
      fatture.push({
        fornitore: S.nome, piva: S.piva, atteso_conto: S.conto,
        data: dt.toISOString().slice(0, 10),
        numero: `${dt.getUTCFullYear()}/S${String(prog).padStart(5, "0")}`,
        prog: String(prog).padStart(5, "0"), tipo: "TD01",
        righe: S.righe.map(d => ({
          descrizione: d, qty: +(1 + r() * 400).toFixed(2), prezzo: +(0.15 + r() * 3).toFixed(4),
          unita: null, iva: 22, _atteso: null, _deformazione: "servizio", _servizio: true,
        })),
      });
    }
  }

  /* Nota di credito (TD04): il segno deve invertirsi. Un reso non registrato
     come negativo gonfia il food cost e nessuno se ne accorge. */
  const base = fatture.find(f => f.righe.length >= 2 && f.atteso_conto === "MAT-FOOD");
  if (base) {
    prog++;
    fatture.push(Object.assign({}, base, {
      tipo: "TD04", numero: `2026/NC${prog}`, prog: String(prog).padStart(5, "0"),
      data: "2026-03-20", righe: base.righe.slice(0, 2).map(x => Object.assign({}, x)),
      _nota_credito: true,
    }));
  }

  fatture.sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0)); // recenti prima, come Aruba
  return { fatture, fornitori: FORNITORI, fornitoriServizi: FORNITORI_SERVIZI };
}

/** Indice verita' a terra: descrizione normalizzata -> codice atteso (o null).
 *  Chiave = descrizione grezza, perche' e' l'unico ponte con l'XML: dopo il giro
 *  su FatturaPA le righe tornano identificate solo dalla descrizione.        */
function veritaATerra(corpus) {
  const m = new Map();
  for (const f of corpus.fatture)
    for (const rg of f.righe)
      m.set(rg.descrizione, { atteso: rg._atteso || null, deformazione: rg._deformazione,
        perche: rg._perche || null, servizio: !!rg._servizio, accessoria: rg.tipo_cessione === "AC" });
  return m;
}

module.exports = { generaCorpus, veritaATerra, fatturaXml, righeCorpus, decoys,
                   FORNITORI, FORNITORI_SERVIZI, DEFORMAZIONI, rng };

if (require.main === module) {
  const c = generaCorpus();
  const righe = c.fatture.reduce((s, f) => s + f.righe.length, 0);
  const vt = veritaATerra(c);
  let conAtteso = 0, senza = 0;
  for (const v of vt.values()) (v.atteso ? conAtteso++ : senza++);
  console.log(`CORPUS: ${c.fatture.length} fatture, ${righe} righe`);
  console.log(`  fornitori merce ${c.fornitori.length} + servizi ${c.fornitoriServizi.length}`);
  console.log(`  descrizioni distinte ${vt.size} (con referenza attesa ${conAtteso}, da rifiutare ${senza})`);
  console.log(`  periodo ${c.fatture[c.fatture.length - 1].data} -> ${c.fatture[0].data}`);
  const x = fatturaXml(c.fatture[0]);
  console.log(`  XML prima fattura: ${x.length} byte, ${c.fatture[0].righe.length} righe`);
}
