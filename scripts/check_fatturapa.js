/* MEDUZA — test del parser XML FatturaPA (src/fatturapa.js).
   Stessa regola di check_match.js: i casi "deve rifiutare/segnalare" pesano
   quanto quelli "deve leggere". Un dato letto male e' peggio di un dato assente,
   perche' entra nelle medie di prezzo senza farsi notare.                     */
const path = require("path");
const F = require(path.join(__dirname, "..", "src", "fatturapa.js"));
const M = require(path.join(__dirname, "..", "src", "match.js"));
const tass = require(path.join(__dirname, "..", "config", "tassonomia.json"));
const conti = require(path.join(__dirname, "..", "config", "conti.json"));

let bad = 0, n = 0;
const fail = m => { console.error("FAIL " + m); bad = 1; };
const ok = m => { n++; console.log("ok   " + m); };
const eq = (got, att, m) => {
  const a = JSON.stringify(got), b = JSON.stringify(att);
  a === b ? ok(`${m} = ${a}`) : fail(`${m}: atteso ${b}, ottenuto ${a}`);
};

/* ============================================ fixture 1: fattura di acquisto */
/* Namespace con prefisso (p:), CDATA, entita', decimali a 8 cifre, sconto di
   riga, AltriDatiGestionali, riga di spesa accessoria: tutta roba che arriva
   davvero dai fornitori food.                                                 */
const FT1 = `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="FPR12" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">
 <FatturaElettronicaHeader>
  <DatiTrasmissione>
   <IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>01879020517</IdCodice></IdTrasmittente>
   <ProgressivoInvio>00042</ProgressivoInvio>
   <FormatoTrasmissione>FPR12</FormatoTrasmissione>
   <CodiceDestinatario>KRRH6B9</CodiceDestinatario>
  </DatiTrasmissione>
  <CedentePrestatore>
   <DatiAnagrafici>
    <IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>07654321098</IdCodice></IdFiscaleIVA>
    <Anagrafica><Denominazione><![CDATA[ITTICA ADRIATICA S.R.L.]]></Denominazione></Anagrafica>
    <RegimeFiscale>RF01</RegimeFiscale>
   </DatiAnagrafici>
  </CedentePrestatore>
  <CessionarioCommittente>
   <DatiAnagrafici>
    <IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>01234567890</IdCodice></IdFiscaleIVA>
    <Anagrafica><Denominazione>MEDUZA S.R.L.</Denominazione></Anagrafica>
   </DatiAnagrafici>
  </CessionarioCommittente>
 </FatturaElettronicaHeader>
 <FatturaElettronicaBody>
  <DatiGenerali>
   <DatiGeneraliDocumento>
    <TipoDocumento>TD01</TipoDocumento>
    <Divisa>EUR</Divisa>
    <Data>2026-08-18</Data>
    <Numero>2026/FT/1187</Numero>
    <ImportoTotaleDocumento>713.62</ImportoTotaleDocumento>
    <Causale>Consegna del 18/08 &amp; resa franco</Causale>
   </DatiGeneraliDocumento>
  </DatiGenerali>
  <DatiBeniServizi>
   <DettaglioLinee>
    <NumeroLinea>1</NumeroLinea>
    <CodiceArticolo><CodiceTipo>FORN</CodiceTipo><CodiceValore>COZ-NER-20</CodiceValore></CodiceArticolo>
    <Descrizione>MOLL.BIV.VIVI CT/10</Descrizione>
    <Quantita>3.00000000</Quantita>
    <UnitaMisura>CT</UnitaMisura>
    <PrezzoUnitario>45.00000000</PrezzoUnitario>
    <PrezzoTotale>135.00000000</PrezzoTotale>
    <AliquotaIVA>10.00</AliquotaIVA>
    <AltriDatiGestionali>
     <TipoDato>LOTTO</TipoDato><RiferimentoTesto>L-2026-8812</RiferimentoTesto>
    </AltriDatiGestionali>
   </DettaglioLinee>
   <DettaglioLinee>
    <NumeroLinea>2</NumeroLinea>
    <Descrizione>GAMB.ROSSO GALLIPOLI CT</Descrizione>
    <Quantita>2.00</Quantita>
    <UnitaMisura>CT</UnitaMisura>
    <PrezzoUnitario>220.00</PrezzoUnitario>
    <ScontoMaggiorazione><Tipo>SC</Tipo><Percentuale>5.00</Percentuale></ScontoMaggiorazione>
    <PrezzoTotale>418.00</PrezzoTotale>
    <AliquotaIVA>10.00</AliquotaIVA>
   </DettaglioLinee>
   <DettaglioLinee>
    <NumeroLinea>3</NumeroLinea>
    <TipoCessionePrestazione>AC</TipoCessionePrestazione>
    <Descrizione>Trasporto refrigerato</Descrizione>
    <Quantita>1.00</Quantita>
    <UnitaMisura>NR</UnitaMisura>
    <PrezzoUnitario>25.00</PrezzoUnitario>
    <PrezzoTotale>25.00</PrezzoTotale>
    <AliquotaIVA>22.00</AliquotaIVA>
   </DettaglioLinee>
   <DatiRiepilogo>
    <AliquotaIVA>10.00</AliquotaIVA><ImponibileImporto>553.00</ImponibileImporto><Imposta>55.30</Imposta>
   </DatiRiepilogo>
   <DatiRiepilogo>
    <AliquotaIVA>22.00</AliquotaIVA><ImponibileImporto>25.00</ImponibileImporto><Imposta>5.50</Imposta>
   </DatiRiepilogo>
  </DatiBeniServizi>
 </FatturaElettronicaBody>
</p:FatturaElettronica>`;

console.log("--- 1. lettura testata e cedente");
const p1 = F.parse(FT1);
eq(p1.formato, "FPR12", "formato trasmissione");
eq(p1.cedente.nome, "ITTICA ADRIATICA S.R.L.", "cedente (da CDATA)");
eq(p1.cedente.piva, "IT07654321098", "P.IVA cedente con paese");
eq(p1.cessionario.nome, "MEDUZA S.R.L.", "cessionario");
eq(p1.trasmissione.codice_destinatario, "KRRH6B9", "codice destinatario");
eq(p1.fatture.length, 1, "numero di body");

const f1 = p1.fatture[0];
eq(f1.numero, "2026/FT/1187", "numero documento");
eq(f1.data, "2026-08-18", "data documento");
eq(f1.tipo_documento, "TD01", "tipo documento");
eq(f1.segno, 1, "segno fattura");
eq(f1.e_nota_credito, false, "non e' nota di credito");
eq(f1.causale[0], "Consegna del 18/08 & resa franco", "causale con entita' decodificata");
eq(f1.righe.length, 3, "numero righe");

console.log("--- 2. righe: decimali, sconti, codice articolo, dati gestionali");
const r1 = f1.righe[0];
eq(r1.quantita, 3, "qta con 8 decimali -> numero");
eq(r1.prezzo_unitario, 45, "prezzo unitario");
eq(r1.prezzo_totale, 135, "prezzo totale");
eq(r1.unita_misura, "CT", "unita di misura");
eq(r1.codice_articolo, { tipo: "FORN", valore: "COZ-NER-20" }, "codice articolo del fornitore");
eq(r1.altri_dati_gestionali[0].riferimento_testo, "L-2026-8812", "AltriDatiGestionali: lotto");
const r2 = f1.righe[1];
eq(r2.sconti, [{ tipo: "SC", percentuale: 5, importo: null }], "sconto di riga in percentuale");
eq(r2.prezzo_totale, 418, "prezzo totale al netto dello sconto");
eq(f1.righe[2].tipo_cessione, "AC", "riga di spesa accessoria marcata AC");

console.log("--- 3. quadratura: il parser deve accorgersi degli scostamenti");
/* Righe: 135 + 418 + 25 = 578. Riepilogo: 553 + 25 = 578. Deve quadrare. */
const av1 = F.verifica(f1);
av1.length === 0
  ? ok("fattura coerente: nessun avviso")
  : fail("avvisi inattesi su fattura corretta: " + JSON.stringify(av1));
/* La riga 2 e' il caso insidioso: 2 x 220 = 440, meno 5% = 418. Se il parser
   ignorasse lo sconto segnalerebbe un falso errore.                          */
ok("riga con sconto % non genera falso allarme di quadratura");

console.log("--- 3b. la quantita' a 3 decimali NON si arrotonda a 2 (14/11): il prezzo scritto in fattura resta quello scritto");
{
  /* «PANCETTA STUFATA» di Buonomo: 1,744 KG a 6,50 = 11,336, scritto in fattura 11,34. A 2 decimali la quantita' diventava 1,74 (1,74 x 6,50 = 11,31 ≠ 11,34):
     il PrezzoUnitario non tornava piu' col totale, veniva scartato (D-176) e nella lista dell'articolo compariva il quoziente 11,34 / 1,74 = 6,52. */
  const riga = (q, t) => "<DettaglioLinee><NumeroLinea>1</NumeroLinea><Descrizione>PANCETTA STUFATA</Descrizione><Quantita>" + q + "</Quantita><UnitaMisura>KG</UnitaMisura>"
    + "<PrezzoUnitario>6.50</PrezzoUnitario><PrezzoTotale>" + t + "</PrezzoTotale><AliquotaIVA>10.00</AliquotaIVA></DettaglioLinee>";
  const xml = r => FT1.replace(/<DettaglioLinee>[\s\S]*<\/DettaglioLinee>/, r);
  const q = (qty, tot) => F.ingerisci(xml(riga(qty, tot))).fatture[0].righe[0];
  const a1 = q("1.744", "11.34");
  eq(a1.qty, 1.744, "quantita' 1.744 resta 1,744 (non 1,74)");
  eq(a1.prezzo_unitario, 6.5, "il PrezzoUnitario scritto e' 6,50");
  ok("1,744 x 6,50 = " + (a1.qty * 6.5).toFixed(3) + " torna col totale 11,34 entro un centesimo: il prezzo scritto vale, non 11,34 / qty");
  if (Math.abs(a1.qty * a1.prezzo_unitario - a1.totale) >= 0.01) fail("il PrezzoUnitario non torna col totale: sarebbe scartato");
  for (const [qq, tt] of [["2.318", "15.07"], ["0.742", "4.82"], ["5.10", "33.15"]]) {
    const r = q(qq, tt);
    if (Math.abs(r.qty * r.prezzo_unitario - r.totale) >= 0.01) fail("qty " + qq + ": il PU scritto non torna col totale");
  }
  ok("anche 2,318 / 0,742 / 5,10 tornano: il PU scritto non viene scartato");
}

console.log("--- 4. NOTA DI CREDITO: il caso che gonfia i costi se sbagliato");
const NC = FT1
  .replace("<TipoDocumento>TD01</TipoDocumento>", "<TipoDocumento>TD04</TipoDocumento>")
  .replace("2026/FT/1187", "2026/NC/44");
const fnc = F.parse(NC).fatture[0];
eq(fnc.tipo_documento, "TD04", "tipo nota di credito");
eq(fnc.segno, -1, "segno nota di credito");
eq(fnc.e_nota_credito, true, "flag nota di credito");
const pmNC = F.perMatch(F.parse(NC));
eq(pmNC[0].righe[0].totale, -135, "riga di nota credito -> totale NEGATIVO");
eq(pmNC[0].righe[0].qty, -3, "riga di nota credito -> qta NEGATIVA");
/* Se questo test passa, un reso non gonfia il costo del periodo. E' l'errore
   piu' comune nei cruscotti fatti in fretta.                                 */

console.log("--- 5. numeri: null non e' zero");
eq(F.num(""), null, "stringa vuota -> null (non 0)");
eq(F.num("0.00"), 0, "zero esplicito -> 0");
eq(F.num("1.234,56"), 1234.56, "formato italiano con migliaia");
eq(F.num("1,234.56"), 1234.56, "formato inglese con migliaia");
eq(F.num("12,5"), 12.5, "virgola decimale");
eq(F.num("abc"), null, "non numerico -> null");

console.log("--- 6. namespace e robustezza");
eq(F.localName("p:FatturaElettronica"), "FatturaElettronica", "prefisso p: rimosso");
eq(F.localName("ns2:DettaglioLinee"), "DettaglioLinee", "prefisso ns2: rimosso");
eq(F.localName("Descrizione"), "Descrizione", "senza prefisso resta uguale");
/* Stesso documento senza prefisso e con BOM: deve dare lo stesso risultato */
const senzaPfx = "\uFEFF" + FT1.replace(/p:/g, "").replace(/ xmlns:p="[^"]*"/, "");
const fsp = F.parse(senzaPfx).fatture[0];
eq(fsp.righe.length, 3, "senza prefisso + BOM: righe lette");
eq(fsp.cedente.piva, "IT07654321098", "senza prefisso + BOM: cedente letto");

console.log("--- 7. fattura BATCH: piu' body nello stesso file");
const BATCH = FT1.replace("</p:FatturaElettronica>",
  `<FatturaElettronicaBody>
   <DatiGenerali><DatiGeneraliDocumento>
    <TipoDocumento>TD01</TipoDocumento><Data>2026-08-19</Data><Numero>2026/FT/1188</Numero>
    <ImportoTotaleDocumento>55.00</ImportoTotaleDocumento>
   </DatiGeneraliDocumento></DatiGenerali>
   <DatiBeniServizi><DettaglioLinee>
    <NumeroLinea>1</NumeroLinea><Descrizione>POLIPO FRESCO</Descrizione>
    <Quantita>4.00</Quantita><UnitaMisura>KG</UnitaMisura>
    <PrezzoUnitario>12.50</PrezzoUnitario><PrezzoTotale>50.00</PrezzoTotale><AliquotaIVA>10.00</AliquotaIVA>
   </DettaglioLinee>
   <DatiRiepilogo><AliquotaIVA>10.00</AliquotaIVA><ImponibileImporto>50.00</ImponibileImporto><Imposta>5.00</Imposta></DatiRiepilogo>
   </DatiBeniServizi>
  </FatturaElettronicaBody></p:FatturaElettronica>`);
const pb = F.parse(BATCH);
eq(pb.fatture.length, 2, "due documenti nello stesso file");
eq(pb.fatture[1].numero, "2026/FT/1188", "numero del secondo documento");
eq(pb.fatture[1].cedente.nome, "ITTICA ADRIATICA S.R.L.", "cedente condiviso nel batch");

console.log("--- 8. avvisi: il parser deve LAMENTARSI quando serve");
const ROTTA = FT1.replace("<ImponibileImporto>553.00</ImponibileImporto>", "<ImponibileImporto>900.00</ImponibileImporto>");
const avR = F.verifica(F.parse(ROTTA).fatture[0]);
avR.some(a => a.codice === "RIGHE_VS_RIEPILOGO")
  ? ok("riepilogo incoerente -> avviso RIGHE_VS_RIEPILOGO")
  : fail("riepilogo incoerente NON segnalato: " + JSON.stringify(avR));

const VUOTA = FT1.replace("<Descrizione>GAMB.ROSSO GALLIPOLI CT</Descrizione>", "<Descrizione></Descrizione>");
F.verifica(F.parse(VUOTA).fatture[0]).some(a => a.codice === "DESCRIZIONE_VUOTA")
  ? ok("descrizione vuota -> avviso DESCRIZIONE_VUOTA")
  : fail("descrizione vuota non segnalata");

const NOPIVA = FT1.replace(/<IdFiscaleIVA><IdPaese>IT<\/IdPaese><IdCodice>07654321098<\/IdCodice><\/IdFiscaleIVA>\s*/, "");
F.verifica(F.parse(NOPIVA).fatture[0]).some(a => a.codice === "CEDENTE_SENZA_ID")
  ? ok("cedente senza identificativo -> avviso CEDENTE_SENZA_ID")
  : fail("cedente senza P.IVA/CF non segnalato");

const SBILANCIATA = FT1.replace("<PrezzoTotale>135.00000000</PrezzoTotale>", "<PrezzoTotale>200.00</PrezzoTotale>");
F.verifica(F.parse(SBILANCIATA).fatture[0]).some(a => a.codice === "LINEA_NON_QUADRA")
  ? ok("qta*prezzo != totale -> avviso LINEA_NON_QUADRA")
  : fail("linea non quadrante non segnalata");

console.log("--- 9. autofatture escluse dagli acquisti");
const AUTO = FT1.replace("<TipoDocumento>TD01</TipoDocumento>", "<TipoDocumento>TD20</TipoDocumento>");
eq(F.parse(AUTO).fatture[0].e_acquisto, false, "TD20 autofattura: e_acquisto=false");
eq(f1.e_acquisto, true, "TD01: e_acquisto=true");

console.log("--- 10. CATENA COMPLETA: XML -> parser -> match.js");
const ing = F.ingerisci(FT1);
eq(ing.avvisi.length, 0, "ingestione senza avvisi");
const IDX = M.costruisci(tass);
const res = M.classificaFatture(ing.fatture, { indice: IDX, tassonomia: tass, conti });
console.log("     righe classificate: " + res.righe.length);
for (const r of res.righe) {
  console.log(`     [${r.ok ? "OK " : "   "}] "${r.riga.descrizione}" -> ${r.L2.ok ? r.L2.codice : "(no ref)"} | conto ${r.conto || "-"} (${r.conto_fonte || "-"})`);
}
const cozze = res.righe.find(r => /MOLL/.test(r.riga.descrizione));
cozze && cozze.L2.ok && cozze.L2.codice === "PSC-BIV-COZZE-NERE"
  ? ok("XML reale: MOLL.BIV.VIVI CT/10 -> PSC-BIV-COZZE-NERE")
  : fail("catena rotta sulle cozze: " + JSON.stringify(cozze && cozze.L2));
const gamb = res.righe.find(r => /GAMB/.test(r.riga.descrizione));
gamb && gamb.L2.ok
  ? ok("XML reale: GAMB.ROSSO -> " + gamb.L2.codice)
  : fail("catena rotta sui gamberi: " + JSON.stringify(gamb && gamb.L2));
/* Il trasporto NON deve finire tra le materie prime: e' una spesa accessoria. */
const tra = res.righe.find(r => /Trasporto/i.test(r.riga.descrizione));
tra && !tra.L2.ok
  ? ok("Trasporto refrigerato NON matchato come prodotto (corretto)")
  : fail("il trasporto e' stato classificato come merce: falso positivo");

console.log("--- 11. NETTO A PAGARE: il numero che il fornitore chiede davvero");
/* Difetto trovato sul corpus reale il 2026-09-12: leggevo ImportoTotaleDocumento
   e su MASSIMILIANO INGALDO dichiaravo 964,29 € contro gli 812,29 € del pannello.
   La ritenuta d'acconto NON e' un dettaglio del commercialista: e' 152 € su una
   fattura da 964, e su un anno di consulenze sposta il conto economico.
   Ogni caso qui sotto e' stato osservato su una fattura vera. */

/* 11a. senza DatiPagamento il netto non esiste nel documento: si dichiara il ripiego */
eq(f1.netto_a_pagare, 713.62, "senza DatiPagamento: netto = ImportoTotaleDocumento");
eq(f1.netto_da_totale, true, "senza DatiPagamento: netto_da_totale=true (ripiego dichiarato)");

/* 11b. ritenuta + cassa previdenziale: il caso INGALDO, 964,29 lordo -> 812,29 netto */
const RIT = FT1.replace("<Causale>", `<DatiRitenuta><TipoRitenuta>RT01</TipoRitenuta><ImportoRitenuta>152.00</ImportoRitenuta><AliquotaRitenuta>20.00</AliquotaRitenuta><CausalePagamento>A</CausalePagamento></DatiRitenuta><DatiCassaPrevidenziale><TipoCassa>TC08</TipoCassa><AlCassa>4.00</AlCassa><ImportoContributoCassa>30.40</ImportoContributoCassa></DatiCassaPrevidenziale><Causale>`)
  .replace("</DatiBeniServizi>", `</DatiBeniServizi>
  <DatiPagamento><CondizioniPagamento>TP02</CondizioniPagamento><DettaglioPagamento>
   <ModalitaPagamento>MP05</ModalitaPagamento><DataScadenzaPagamento>2026-09-02</DataScadenzaPagamento>
   <ImportoPagamento>561.62</ImportoPagamento><IBAN>IT36K0200841411000400772827</IBAN>
  </DettaglioPagamento></DatiPagamento>`);
const frit = F.parse(RIT).fatture[0];
/* L'aliquota fa parte della ritenuta letta: serve a distinguere una RT01 al 20% da
   una al 4%, cioe' a capire se il netto e' plausibile. Il test la pretende, invece di
   accettare qualunque oggetto: un campo aggiunto e non asserito e' un campo che
   domani sparisce senza che nessun collaudo se ne accorga. */
eq(frit.ritenuta, { tipo: "RT01", importo: 152, aliquota: 20 }, "ritenuta d'acconto letta");
eq(frit.importo_totale, 713.62, "ImportoTotaleDocumento resta il LORDO");
eq(frit.netto_a_pagare, 561.62, "netto = ImportoPagamento, non il lordo");
eq(frit.netto_da_totale, false, "con DatiPagamento: netto_da_totale=false");
frit.netto_a_pagare !== frit.importo_totale
  ? ok("netto e lordo sono campi DISTINTI (152 \u20ac di ritenuta non spariscono)")
  : fail("netto e lordo coincidono: la ritenuta e' stata ignorata");
eq(frit.dati_pagamento[0].iban, "IT36K0200841411000400772827", "IBAN del pagamento");
eq(frit.dati_pagamento[0].scadenza, "2026-09-02", "scadenza del pagamento");

/* 11c. rate: il netto e' la SOMMA degli ImportoPagamento, non la prima rata.
   Prendere dati_pagamento[0] darebbe 200 su 713,62: errore da -72%. */
const RATE = FT1.replace("</DatiBeniServizi>", `</DatiBeniServizi>
  <DatiPagamento><CondizioniPagamento>TP01</CondizioniPagamento>
   <DettaglioPagamento><ModalitaPagamento>MP05</ModalitaPagamento><ImportoPagamento>200.00</ImportoPagamento></DettaglioPagamento>
   <DettaglioPagamento><ModalitaPagamento>MP05</ModalitaPagamento><ImportoPagamento>300.00</ImportoPagamento></DettaglioPagamento>
  </DatiPagamento>
  <DatiPagamento><CondizioniPagamento>TP01</CondizioniPagamento>
   <DettaglioPagamento><ModalitaPagamento>MP05</ModalitaPagamento><ImportoPagamento>213.62</ImportoPagamento></DettaglioPagamento>
  </DatiPagamento>`);
const frate = F.parse(RATE).fatture[0];
eq(frate.dati_pagamento.length, 3, "tre rate su due blocchi DatiPagamento");
eq(frate.netto_a_pagare, 713.62, "netto = somma di TUTTE le rate (non la prima)");

/* 11d. arrotondamento di rata: il caso ARLIA, 65,25 lordo -> 65,24 chiesti.
   Un centesimo, ma se lo "corregge" il codice non torna piu' nulla col pannello. */
const ARR = FT1.replace("</DatiBeniServizi>", `</DatiBeniServizi>
  <DatiPagamento><DettaglioPagamento><ImportoPagamento>713.61</ImportoPagamento></DettaglioPagamento></DatiPagamento>`);
eq(F.parse(ARR).fatture[0].netto_a_pagare, 713.61, "arrotondamento di rata rispettato al centesimo");

/* 11e. NOTA DI CREDITO: il segno lo scrive il FORNITORE, non lo deduco dal TD04.
   Sul corpus reale 4 note di credito: 3 con ImportoPagamento positivo, 1 (C.S.A.)
   negativo. Forzare il segno su tutte le TD04 avrebbe rotto le altre tre. */
const NCP = NC.replace("</DatiBeniServizi>", `</DatiBeniServizi>
  <DatiPagamento><DettaglioPagamento><ImportoPagamento>-48.80</ImportoPagamento></DettaglioPagamento></DatiPagamento>`);
eq(F.parse(NCP).fatture[0].netto_a_pagare, -48.8, "nota credito con importo negativo: segno preso dal documento");
const NCPOS = NC.replace("</DatiBeniServizi>", `</DatiBeniServizi>
  <DatiPagamento><DettaglioPagamento><ImportoPagamento>84.99</ImportoPagamento></DettaglioPagamento></DatiPagamento>`);
eq(F.parse(NCPOS).fatture[0].netto_a_pagare, 84.99, "nota credito con importo positivo: NON inverto io il segno");

console.log("--- 12. sbustamento .p7m (euristico)");
const finto = Buffer.concat([Buffer.from([0x30, 0x82, 0x0a, 0x0b]), Buffer.from("SPAZZATURA-PKCS7"), Buffer.from(FT1, "utf8"), Buffer.from("FIRMA-CODA")]);
const sb = F.sbustaP7M(finto);
sb && F.parse(sb).fatture[0].numero === "2026/FT/1187"
  ? ok("XML estratto dalla busta e riletto correttamente")
  : fail("sbustamento p7m fallito");

console.log(bad ? `\nPARSER FATTURAPA: FALLITO` : `\nPARSER FATTURAPA OK — ${n} asserzioni`);
process.exit(bad);
