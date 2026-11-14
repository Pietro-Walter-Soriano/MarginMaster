#!/usr/bin/env node
/* MEDUZA · test di "Apri fattura" (D-075), senza database e senza rete.
 *
 *   1. carica_documenti.prepara: toglie il CONTENUTO degli allegati e nient'altro. Un XML
 *      senza allegati esce identico byte per byte, anche in ISO-8859-1 con le accentate.
 *   2. fattura_html: impagina dall'XML, esegue l'escape di ogni campo del fornitore,
 *      evidenzia la riga chiesta e dice quando non la trova.
 *   3. api/_rotte/fattura.js, handler vero con il database finto: 401/403/400/404 come pagine,
 *      permesso "contabili", tenant del deploy e non della query, CSP col nonce, XML da
 *      scaricare identico a quello salvato.
 *   4. L'app vera in JSDOM (pagina dal gate, bundle ricostruito dai sorgenti): i link
 *      compaiono in Alert prezzi e nella scheda di un articolo, con l'apice codificato.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const http = require("http");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
let n = 0, ko = 0;
const ok = (c, m) => { n++; if (c) console.log("ok   " + m); else { ko++; console.error("FAIL " + m); } };

/* ------------------------------------------------------------------ XML di prova */
const PIVA_F = "IT11111111111", PIVA_C = "IT22222222222";
function xmlDi(o) {
  o = o || {};
  const righe = (o.righe || [
    { d: "OLIO D&apos;OLIVA EXTRAVERGINE", q: "12.00", u: "LT", p: "8.25000000", t: "99.00" },
    { d: "&lt;script&gt;alert(1)&lt;/script&gt; \"virgolette\"", q: "1.00", u: "PZ", p: "1.00", t: "1.00" },
  ]).map((r, i) => `<DettaglioLinee><NumeroLinea>${i + 1}</NumeroLinea><Descrizione>${r.d}</Descrizione>`
    + `<Quantita>${r.q}</Quantita><UnitaMisura>${r.u}</UnitaMisura><PrezzoUnitario>${r.p}</PrezzoUnitario>`
    + `<PrezzoTotale>${r.t}</PrezzoTotale><AliquotaIVA>10.00</AliquotaIVA></DettaglioLinee>`).join("");
  const all = (o.allegati || []).map(a => `<${o.pfx || ""}Allegati><NomeAttachment>${a.nome}</NomeAttachment>`
    + `<FormatoAttachment>PDF</FormatoAttachment><${o.pfx || ""}Attachment>${a.b64}</${o.pfx || ""}Attachment></${o.pfx || ""}Allegati>`).join("");
  return `<?xml version="1.0" encoding="${o.enc || "UTF-8"}"?>\n`
    + `<p:FatturaElettronica versione="FPR12" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">`
    + `<FatturaElettronicaHeader><DatiTrasmissione><IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>11111111111</IdCodice></IdTrasmittente>`
    + `<ProgressivoInvio>00001</ProgressivoInvio><FormatoTrasmissione>FPR12</FormatoTrasmissione><CodiceDestinatario>0000000</CodiceDestinatario></DatiTrasmissione>`
    + `<CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>${PIVA_F.slice(2)}</IdCodice></IdFiscaleIVA>`
    + `<Anagrafica><Denominazione>${o.forn || "OLEIFICIO &amp; FIGLI SRL"}</Denominazione></Anagrafica><RegimeFiscale>RF01</RegimeFiscale></DatiAnagrafici>`
    + `<Sede><Indirizzo>VIA ROMA</Indirizzo><NumeroCivico>1</NumeroCivico><CAP>70100</CAP><Comune>BARI</Comune><Provincia>BA</Provincia><Nazione>IT</Nazione></Sede></CedentePrestatore>`
    + `<CessionarioCommittente><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>${PIVA_C.slice(2)}</IdCodice></IdFiscaleIVA>`
    + `<Anagrafica><Denominazione>CLIENTE PROVA</Denominazione></Anagrafica></DatiAnagrafici>`
    + `<Sede><Indirizzo>VIA MARE</Indirizzo><CAP>76011</CAP><Comune>BISCEGLIE</Comune><Provincia>BT</Provincia><Nazione>IT</Nazione></Sede></CessionarioCommittente>`
    + `</FatturaElettronicaHeader><FatturaElettronicaBody><DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento>`
    + `<Divisa>EUR</Divisa><Data>2026-09-12</Data><Numero>77/A</Numero><ImportoTotaleDocumento>110.00</ImportoTotaleDocumento>`
    + `</DatiGeneraliDocumento></DatiGenerali><DatiBeniServizi>${righe}<DatiRiepilogo><AliquotaIVA>10.00</AliquotaIVA>`
    + `<ImponibileImporto>100.00</ImponibileImporto><Imposta>10.00</Imposta></DatiRiepilogo></DatiBeniServizi>`
    + `<DatiPagamento><CondizioniPagamento>TP02</CondizioniPagamento><DettaglioPagamento><ModalitaPagamento>MP05</ModalitaPagamento>`
    + `<DataScadenzaPagamento>2026-10-12</DataScadenzaPagamento><ImportoPagamento>110.00</ImportoPagamento></DettaglioPagamento></DatiPagamento>`
    + all + `</FatturaElettronicaBody></p:FatturaElettronica>`;
}
const B64 = crypto.randomBytes(3000).toString("base64");

/* ============================================================ 1. prepara */
const { prepara } = require(path.join(ROOT, "scripts", "carica_documenti.js"));
{
  const raw = Buffer.from(xmlDi(), "utf8");
  const p = prepara(raw);
  ok(p.xml.equals(raw) && p.allegati.length === 0 && !p.firmato, "senza allegati: l'XML esce identico byte per byte");

  const conA = Buffer.from(xmlDi({ allegati: [{ nome: "fattura 77.pdf", b64: B64 }] }), "utf8");
  const pa = prepara(conA);
  const s = pa.xml.toString("utf8");
  ok(!s.includes(B64.slice(0, 40)) && /<Attachment><\/Attachment>/.test(s), "con allegato: il contenuto base64 sparisce, l'elemento resta vuoto");
  ok(s === conA.toString("utf8").replace(B64, ""), "con allegato: tutto il resto del file e' identico");
  ok(pa.allegati.length === 1 && pa.allegati[0].nome === "fattura 77.pdf" && pa.allegati[0].formato === "PDF"
    && pa.allegati[0].byte === 3000, "metadati dell'allegato: nome, formato e peso esatti (3000 byte)");
  ok(/<NomeAttachment>fattura 77.pdf<\/NomeAttachment>/.test(s), "<NomeAttachment> non viene scambiato per <Attachment>");

  const ns = prepara(Buffer.from(xmlDi({ pfx: "ns2:", allegati: [{ nome: "a.pdf", b64: B64 }] }), "utf8"));
  ok(!ns.xml.toString().includes(B64.slice(0, 40)) && ns.allegati.length === 1, "prefisso di namespace (ns2:Attachment): tolto lo stesso");

  const lat = Buffer.from(xmlDi({ enc: "ISO-8859-1", forn: "CAFFÈ PERCIÒ", allegati: [{ nome: "x.pdf", b64: B64 }] }), "latin1");
  const pl = prepara(lat);
  ok(pl.xml.includes(Buffer.from([0xC8])) && pl.xml.includes(Buffer.from("CAFF\xC8 PERCI\xD2", "latin1")),
    "ISO-8859-1 con allegato: le accentate restano gli stessi byte (0xC8, 0xD2)");
  ok(Buffer.from(pl.xml.toString("latin1").replace("<Attachment></Attachment>", "<Attachment>" + B64 + "</Attachment>"), "latin1").equals(lat),
    "ISO-8859-1: rimettendo il base64 si riottiene il file originale, identico");

  const bom = Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), raw]);
  ok(prepara(bom).xml.equals(bom), "BOM UTF-8 in testa: riconosciuto come XML, file identico");
  const p7m = Buffer.concat([crypto.randomBytes(40).map(b => b & 0x7f | 0x80), raw, crypto.randomBytes(40)]);
  const pp = prepara(p7m);
  ok(pp.firmato && pp.xml.toString("utf8").startsWith("<p:FatturaElettronica"), "file firmato (.p7m): si carica l'XML estratto");
  let lanciato = false;
  try { prepara(Buffer.from("non sono una fattura")); } catch (e) { lanciato = true; }
  ok(lanciato, "un file che non e' una fattura viene rifiutato, non caricato vuoto");
  ok(zlib.gunzipSync(zlib.gzipSync(pa.xml)).equals(pa.xml), "gzip andata e ritorno: identico");
}

/* ============================================================ 2. fattura_html */
const FPA = require(path.join(ROOT, "src", "fatturapa.js"));
const H = require(path.join(ROOT, "api", "_lib", "fattura_html.js"));
{
  const doc = FPA.parse(xmlDi());
  const pg = H.pagina({ doc, sdi: "40000083", evid: "olio d'oliva   extravergine", nonce: "N0NCE", allegati: [], data_ricezione: "2026-09-13" });
  ok(pg.includes("OLEIFICIO &amp; FIGLI SRL") && pg.includes("n. 77/A del 12/09/2026") && pg.includes(PIVA_F),
    "pagina: fornitore, numero, data italiana e P.IVA");
  ok(pg.includes("8,25") && pg.includes("99,00") && pg.includes("110,00") && pg.includes("Bonifico") && pg.includes("12/10/2026"),
    "pagina: prezzo unitario, importi, totale, pagamento e scadenza");
  ok(!pg.includes("<script>alert(1)") && pg.includes("&lt;script&gt;alert(1)&lt;/script&gt; &quot;virgolette&quot;"),
    "XSS: la descrizione del fornitore con <script> e virgolette arriva come testo");
  ok((pg.match(/<script/g) || []).length === 1 && pg.includes("<script nonce='N0NCE'>"), "l'unico script della pagina e' il nostro, col nonce");
  ok((pg.match(/class='evid'/g) || []).length === 1 && pg.includes("Evidenziata la riga"),
    "evidenziazione: una riga, trovata senza badare a maiuscole e spazi");
  /* D-150 · le parole cercate evidenziano le righe che le contengono, anche a meta' parola; piu' righe esatte con evid ripetuto */
  const pc = H.pagina({ doc, sdi: "1", cerca: "OLI", nonce: "x", allegati: [] });
  ok((pc.match(/class='evid'/g) || []).length === 1 && /Evidenziata la riga che contiene «OLI»/.test(pc), "cerca «oli»: evidenzia la riga dell'olio, a meta' parola, e lo dice");
  const pc2 = H.pagina({ doc, sdi: "1", cerca: "olio rossi", nonce: "x", allegati: [] });
  ok((pc2.match(/class='evid'/g) || []).length === 1, "cerca «olio rossi»: la parola che non e' in nessuna riga (il fornitore) non toglie la riga dell'olio");
  const pc3 = H.pagina({ doc, sdi: "1", cerca: "zzz", nonce: "x", allegati: [] });
  ok(!pc3.includes("class='evid'") && !pc3.includes("Nessuna riga"), "cerca una parola che non c'e' (di solito un fornitore): niente evidenziato e nessun avviso");
  const pe = H.pagina({ doc, sdi: "1", evid: ["Olio extravergine"], cerca: "oli", nonce: "x", allegati: [] });
  ok((pe.match(/class='evid'/g) || []).length === 1, "evid che non combacia + cerca: la riga si evidenzia lo stesso per le parole (descrizione del payload diversa da quella dell'XML)");
  const pm = H.pagina({ doc, sdi: "1", evid: ["OLIO D'OLIVA EXTRAVERGINE", "<script>alert(1)</script> \"virgolette\""], nonce: "x", allegati: [] });
  ok((pm.match(/class='evid'/g) || []).length === 2, "evid ripetuto: due righe esatte evidenziate insieme");
  const pg2 = H.pagina({ doc, sdi: "1", evid: "PRODOTTO CHE NON C'E'", nonce: "x", allegati: [] });
  ok(!pg2.includes("class='evid'") && pg2.includes("Nessuna riga con la descrizione"), "riga non trovata: lo dice, non evidenzia a caso");
  const pg3 = H.pagina({ doc, sdi: "1", nonce: "x", allegati: [{ nome: "cortesia.pdf", byte: 204800 }] });
  ok(pg3.includes("cortesia.pdf") && pg3.includes("200 KB") && pg3.includes("Scarica XML (allegati esclusi)"),
    "con allegati: li nomina e il pulsante dice che l'XML e' senza");
  ok(pg2.includes("Scarica XML originale") && pg2.includes("/api/fattura?sdi=1&amp;formato=xml"), "senza allegati: «Scarica XML originale»");
  const disp = H.disposizione({ numero: "77/A", fornitore: "CAFFÈ & C.", data: "2026-09-12" }, "1");
  ok(disp === 'attachment; filename="Fattura_77_A_CAFFE_C._2026-09-12.xml"', "nome del file scaricato: solo ASCII (" + disp + ")");
}

/* ============================================================ 3. api/_rotte/fattura.js */
const PASS = crypto.randomBytes(12).toString("hex");
const A = require(path.join(ROOT, "api", "_lib", "auth.js"));
process.env.MEDUZA_USER = "meduza";
process.env.MEDUZA_PASS_HASH = A.hashPassword(PASS);
process.env.MEDUZA_COOKIE_SECRET = crypto.randomBytes(32).toString("hex");
process.env.MEDUZA_TENANT = "meduza";
const DB = require(path.join(ROOT, "api", "_lib", "db.js"));
const DOCS = {
  "40000083": { xml: Buffer.from(xmlDi({ allegati: [{ nome: "c.pdf", b64: B64 }] }), "utf8"), allegati: [{ nome: "c.pdf", byte: 3000 }] },
  "50000001": { xml: Buffer.from(xmlDi({ enc: "ISO-8859-1", forn: "CAFFÈ PERCIÒ" }), "latin1"), allegati: [] },
  /* dichiara ISO-8859-1 ma i byte sono UTF-8 (file etichettato male): «SV §» deve restare «SV §», non «SV Â§» */
  "50000002": { xml: Buffer.from(xmlDi({ enc: "ISO-8859-1", righe: [{ d: "FARINA POLENTA ISTANTANEA G500 SV §", q: "1.00", u: "PZ", p: "2.00", t: "2.00" }] }), "utf8"), allegati: [] },
};
const query = [];
const poolVero = DB.pool;
DB.pool = () => ({ query: async (sql, par) => {
  query.push(par);
  const d = DOCS[par[1]];
  return { rows: d ? [{ xml_gz: zlib.gzipSync(d.xml), allegati: d.allegati, fornitore: "OLEIFICIO", numero: "77/A",
    data: "2026-09-12", data_ricezione: "2026-09-13" }] : [] };
} });
const api = require(path.join(ROOT, "api", "_rotte", "fattura.js"));
const cookieEnv = "mdz=" + A.cookieEnv(A.config(process.env));

async function chiamaApi(url, cookie, metodo) {
  const intest = {};
  const res = { statusCode: 200, setHeader: (k, v) => { intest[k.toLowerCase()] = v; }, getHeader: k => intest[k.toLowerCase()] };
  const corpo = await new Promise(fine => { res.end = b => fine(b == null ? Buffer.alloc(0) : Buffer.isBuffer(b) ? b : Buffer.from(String(b))); api({ method: metodo || "GET", url, headers: cookie ? { cookie } : {} }, res); });
  return { status: res.statusCode, h: intest, testo: corpo.toString("utf8"), corpo };
}

(async () => {
  let r = await chiamaApi("/api/fattura?sdi=40000083", null);
  ok(r.status === 401 && /text\/html/.test(r.h["content-type"]) && r.testo.includes("Sessione scaduta"),
    "senza cookie: 401, e una pagina che dice di rientrare (si apre in una scheda nuova)");

  const accVero = A.accesso;
  let chiesto = null;
  A.accesso = async (req, cfg, perm) => { chiesto = perm; return accVero(req, cfg, perm); };
  r = await chiamaApi("/api/fattura?sdi=40000083&evid=OLIO%20D%27OLIVA%20EXTRAVERGINE&tenant=altro", cookieEnv);
  ok(chiesto === "contabili", "permesso richiesto: \"contabili\", come Articoli e Alert prezzi");
  ok(r.status === 200 && r.testo.includes("n. 77/A del 12/09/2026") && r.testo.includes("class='evid'"),
    "con la sessione: 200, la fattura impaginata con la riga evidenziata");
  ok(query[query.length - 1][0] === "meduza" && query[query.length - 1][1] === "40000083",
    "tenant del deploy, non quello della query (?tenant=altro ignorato)");
  const csp = r.h["content-security-policy"] || "";
  const nonce = (csp.match(/'nonce-([^']+)'/) || [])[1];
  ok(nonce && r.testo.includes("<script nonce='" + nonce + "'>") && /default-src 'none'/.test(csp) && /frame-ancestors 'none'/.test(csp),
    "CSP: default-src 'none', nessun iframe, e l'unico script porta il nonce di questa risposta");
  ok(/no-store/.test(r.h["cache-control"] || "") && /noindex/.test(r.h["x-robots-tag"] || ""), "niente cache e niente indicizzazione");
  const r2 = await chiamaApi("/api/fattura?sdi=40000083", cookieEnv);
  const n2 = ((r2.h["content-security-policy"] || "").match(/'nonce-([^']+)'/) || [])[1];
  ok(n2 && n2 !== nonce, "il nonce cambia a ogni risposta");

  r = await chiamaApi("/api/fattura?sdi=50000001", cookieEnv);
  ok(r.status === 200 && r.testo.includes("CAFFÈ PERCIÒ"), "XML dichiarato ISO-8859-1: le accentate si leggono giuste");

  r = await chiamaApi("/api/fattura?sdi=50000002&evid=" + encodeURIComponent("FARINA POLENTA ISTANTANEA G500 SV §"), cookieEnv);
  ok(r.status === 200 && r.testo.includes("SV §") && !r.testo.includes("Â§") && /<tr class='evid'>/.test(r.testo),
    "XML che dichiara ISO-8859-1 ma e' UTF-8: «SV §» resta «SV §» e la riga si evidenzia");

  r = await chiamaApi("/api/fattura?sdi=40000083&formato=xml", cookieEnv);
  ok(r.status === 200 && r.h["content-type"] === "application/xml" && /^attachment; filename="Fattura_77_A_OLEIFICIO_2026-09-12\.xml"$/.test(r.h["content-disposition"] || "")
    && r.corpo.equals(DOCS["40000083"].xml), "formato=xml: scaricamento, nome del file, byte identici a quelli salvati");

  r = await chiamaApi("/api/fattura?sdi=99999999", cookieEnv);
  ok(r.status === 404 && r.testo.includes("non ancora disponibile"), "fattura non caricata: 404 che spiega perche'");
  r = await chiamaApi("/api/fattura?sdi=..%2Fx%27", cookieEnv);
  ok(r.status === 400, "idSdi non valido: 400 prima di toccare il database");
  r = await chiamaApi("/api/fattura?sdi=40000083", cookieEnv, "POST");
  ok(r.status === 405, "POST: 405");

  A.accesso = async () => ({ codice: 403, errore: "non autorizzato" });
  r = await chiamaApi("/api/fattura?sdi=40000083", cookieEnv);
  ok(r.status === 403 && r.testo.includes("Non autorizzato") && !r.testo.includes("77/A"), "senza \"contabili\": 403, e la fattura non esce");
  A.accesso = accVero;

  await provaDom();
  DB.pool = poolVero;
  console.log(`\n${ko ? "✗ DOCUMENTI: " + ko + " FAIL" : "DOCUMENTI OK"} — ${n} asserzioni`);
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error("✗ " + (e && e.stack || e)); process.exit(1); });

/* ============================================================ 4. l'app vera, nel DOM */
async function provaDom() {
  const distF = path.join(ROOT, "dist", "meduza-cruscotto.html");
  if (!fs.existsSync(distF) || !fs.existsSync(path.join(ROOT, "private", "cruscotto.html"))) {
    console.log("skip DOM: manca dist/meduza-cruscotto.html o private/cruscotto.html (node scripts/web_build.js)");
    return;
  }
  const { JSDOM, VirtualConsole } = require("jsdom");
  const { appJs } = require(path.join(ROOT, "scripts", "bundle.js"));
  const DATA = JSON.parse(fs.readFileSync(distF, "utf8").match(/var DATA = (\{.*\});\s*$/m)[1]);
  DATA.meta.fonte = DATA.meta.fonte || "sintetico";
  /* le macro arrivano col payload vero; il seed non le ha, e senza macro il benchmark (D-098,
     la sezione fra il Confronto e i «Da verificare») non sa che cosa e' merce */
  DATA.merceologia = Object.assign({}, DATA.merceologia || {}, { macro: { mappa: { Ortofrutta: "FOOD",
    Pesce: "FOOD", Carne: "FOOD", Latticini: "FOOD", Bevande: "BEVERAGE" }, ordine: [], non_classificato: "NON CLASSIFICATO" } });
  /* Un rialzo enorme (+275%: fino al 07/10 era «da verificare», D-100) e un rialzo con la sua catena di prezzi, costruiti qui: il
     payload sintetico non ha la storia, e senza queste due tabelle i link di Alert non
     comparirebbero, cioe' il test passerebbe senza provare niente. */
  const ult = DATA.acquisti[DATA.acquisti.length - 1].data;
  const base = { fornitore: "OLEIFICIO", unita: "LT", categoria: null, attivo: true, forniture: 2,
    data_iniziale: ult, data: ult, prezzo_iniziale: 8, prezzo_attuale: 30, qty_iniziale: 1, qty_attuale: 1,
    fattura_iniziale: "1/A", fattura_attuale: "2/A", euro_periodo: 900, impatto_euro: 700, cambi: 1, righe: 2 };
  DATA.alert_prezzi = [
    Object.assign({}, base, { prodotto: "OLIO D'OLIVA <b>X</b>", scostamento_pct: 275, severita: "alta",
      sdi_iniziale: "40000083", sdi_attuale: "40001693", storia: [] }),
    /* un CALO del 30%: severita' "alta" come nel notturno, e non deve contare fra i rincari forti */
    Object.assign({}, base, { prodotto: "SALE GROSSO", scostamento_pct: -30, severita: "alta",
      prezzo_iniziale: 1, prezzo_attuale: 0.7, impatto_euro: -200, sdi_iniziale: "70000003", sdi_attuale: "70000004", storia: [] }),
    Object.assign({}, base, { prodotto: "FARINA 00", scostamento_pct: 25, severita: "alta",
      prezzo_iniziale: 1, prezzo_attuale: 1.25, sdi_iniziale: "70000001", sdi_attuale: "70000002",
      storia: [{ d: ult, p: 1, fino: ult, n: 1, num: "1/A", sdi: "70000001" }, { d: ult, p: 1.25, fino: ult, n: 1, num: "2/A", sdi: "70000002" }] }),
  ].concat(DATA.alert_prezzi || []);
  /* D-128: «Tutte le variazioni» si rifà dalle righe del periodo scelto, quindi l'olio ha le sue due
     fatture vere nel payload (8 → 30 €/LT), dieci giorni prima dell'ultima e l'ultima */
  const dPrima = new Date(new Date(ult + "T12:00:00Z").getTime() - 10 * 864e5).toISOString().slice(0, 10);
  const rigaOlio = p => ({ descrizione: "OLIO D'OLIVA <b>X</b>", prodotto: "OLIO D'OLIVA <b>X</b>", qty: 1, totale: p, unita: "LT", categoria: null });
  DATA.acquisti.push(
    { data: dPrima, fornitore: "OLEIFICIO", idSdi: "40000083", numero: "1/A", totale: 8, righe: [rigaOlio(8)] },
    { data: ult, fornitore: "OLEIFICIO", idSdi: "40001693", numero: "2/A", totale: 30, righe: [rigaOlio(30)] });

  const gate = require(path.join(ROOT, "api", "gate.js"));
  const srv = http.createServer((q, s) => gate(q, s).catch(e => { s.statusCode = 500; s.end(String(e)); }));
  await new Promise(f => srv.listen(0, "127.0.0.1", f));
  const pagina = await new Promise((f, rif) => {
    http.get({ host: "127.0.0.1", port: srv.address().port, path: "/", headers: { Cookie: cookieEnv } }, res => {
      let b = ""; res.on("data", c => (b += c)); res.on("end", () => f(b));
    }).on("error", rif);
  });
  srv.close();

  const errori = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errori.push(e.message));
  const risposta = (status, corpo) => ({ status, ok: status >= 200 && status < 300,
    headers: { get: () => null }, json: () => Promise.resolve(JSON.parse(JSON.stringify(corpo))) });
  const dom = new JSDOM(pagina, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, url: "http://127.0.0.1/",
    beforeParse(w) {
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) =>
        k === "measureText" ? () => ({ width: 10 })
        : /Gradient$/.test(String(k)) ? () => ({ addColorStop() {} }) : () => {} , set: () => true });
      w.confirm = () => true; w.prompt = () => null; w.scrollTo = () => {};
      w.Element.prototype.scrollIntoView = () => {};     // jsdom non ha l'impaginazione (la scheda porta la vista sulla riga)
      w.fetch = url => {
        const u = String(url);
        if (u.startsWith("/api/dati")) return Promise.resolve(risposta(200, DATA));
        if (u.startsWith("/api/prezzi_base")) return Promise.resolve(risposta(200, { prezzi: {}, unita: {}, note: {}, unita_rif: [] }));
        return Promise.resolve(risposta(404, { errore: "non in questo test" }));
      };
    } });
  const w = dom.window, D = w.document;
  const attendi = async (cond, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 4000)) { if (cond()) return true; await new Promise(f => setTimeout(f, 20)); } return !!cond(); };
  await attendi(() => D.querySelector("script[src='/app.js']"), 5000);
  try { w.eval(appJs(ROOT)); } catch (e) { errori.push("bundle: " + e.message); }
  await attendi(() => D.querySelector("#nav button[data-t='alert']"), 4000);
  const vai = t => { const b = D.querySelector("#nav button[data-t='" + t + "']"); if (b) b.click(); return !!b; };
  const linkIn = sel => [...D.querySelectorAll(sel + " a[href^='/api/fattura?sdi=']")];

  ok(D.querySelector("#nav button[data-t='referenze']") && D.querySelector("#nav button[data-t='referenze']").textContent.includes("Articoli"),
    "menu: la sezione si chiama «Articoli» (chiave interna invariata)");

  vai("alert");
  /* «Tutte le variazioni di prezzo» si carica all'apertura (11/10): la si apre, come chi la legge, e
     dopo i link la si richiude (sotto si prova che le sezioni nascono chiuse) */
  await attendi(() => D.getElementById("al-var"), 2000);
  D.getElementById("al-var").open = true;
  await attendi(() => linkIn("#al-var").length, 2000);
  const la = linkIn("#s-alert");
  /* il seed ha anche lui un idSdi 40000083 (POLPO FRESCO): si cerca la riga dell'olio */
  const sosp = la.find(a => a.getAttribute("href").startsWith("/api/fattura?sdi=40000083&evid=OLIO"));
  ok(sosp && sosp.getAttribute("href") === "/api/fattura?sdi=40000083&evid=OLIO%20D%27OLIVA%20%3Cb%3EX%3C%2Fb%3E"
    && sosp.getAttribute("target") === "_blank" && /noopener/.test(sosp.getAttribute("rel") || ""),
    "Alert, tutte le variazioni: idSdi cliccabile, apice e tag codificati nell'URL, scheda nuova con noopener");
  ok(la.some(a => a.getAttribute("href").startsWith("/api/fattura?sdi=40001693")), "Alert, tutte le variazioni: anche la fattura attuale");
  ok(![...D.querySelectorAll("#s-alert b")].some(b => b.textContent === "X" && b.closest("a")), "nessun tag del fornitore diventa HTML dentro il link");
  D.getElementById("al-var").open = false;
  await new Promise(f => setTimeout(f, 60));
  vai("alert");
  await attendi(() => D.getElementById("al-var") && !D.getElementById("al-var").open, 2000);

  /* 30/09, richiesta del cliente: sezioni chiuse di default, Confronto a scelta in alto, via
     i 10 aumenti (con la catena tappa per tappa) e il Confronto per sottocategoria. */
  const sezA = [...D.querySelectorAll("#s-alert details.sez")];
  const testoA = D.getElementById("s-alert").textContent;
  ok(sezA.length >= 3 && sezA[0].id === "al-cfr" && /Confronto prezzi tra prodotti a scelta/.test(sezA[0].textContent),
    "Alert: la prima sezione e' il Confronto tra prodotti a scelta (" + sezA.map(d => d.id).join(", ") + ")");
  ok(!/aumenti di prezzo che valgono/.test(testoA) && !/Confronto prezzi per sottocategoria/.test(testoA)
    && !/Tutte le variazioni, tappa per tappa/.test(testoA) && !/Come funziona il confronto prezzi/.test(testoA),
    "Alert: tolti i 10 aumenti, la catena tappa per tappa, il confronto per sottocategoria e «Come funziona»");

  /* I quattro riquadri: nomi nuovi, una «i» ciascuno, e il conteggio dei rincari forti che
     non conta piu' i cali (il vecchio "Da chiamare" contava ogni severita' "alta"). */
  const kpi = [...D.querySelectorAll("#s-alert .kpi-i")];
  const labK = kpi.map(k => k.querySelector(".lab").textContent);
  ok(labK.join("|") === "Costo stimato dei rincari|Rincari forti (18% e oltre)|Variazioni di prezzo|Risparmio stimato dai ribassi",
    "Alert: i quattro riquadri con i nomi nuovi (" + labK.join(" | ") + ")");
  ok(kpi.length === 4 && kpi.every(k => { const s = k.querySelector("details.kinfo > summary");
      return s && s.textContent === "i" && !k.querySelector("details.kinfo").open && k.querySelector(".kinfo-t").textContent.length > 150; }),
    "ogni riquadro ha la sua «i», chiusa, con una spiegazione vera");
  const attiviK = DATA.alert_prezzi.filter(x => x.attivo !== false);
  const attesi = attiviK.filter(x => x.scostamento_pct >= 18).length;
  const vecchi = attiviK.filter(x => x.severita === "alta").length;
  const valF = kpi[1] ? kpi[1].querySelector(".val").textContent.trim() : "";
  ok(valF === String(attesi) && attesi < vecchi,
    "Rincari forti = solo i rialzi di almeno il 18% (" + valF + "; il vecchio conteggio, cali compresi, dava " + vecchi + ")");
  const valA = kpi[2] ? kpi[2].querySelector(".val").textContent.trim() : "";
  ok(valA === String(attiviK.length), "Variazioni di prezzo = tutte le serie attive, nessuna soglia (" + valA + ")");
  ok(!/Da verificare col fornitore/.test(testoA) && !/Prezzi anomali/.test(testoA),
    "Alert: niente piu' «Da verificare» e «Prezzi anomali» (D-100: nessun limite del 150%)");
  const info0 = kpi[0] ? kpi[0].querySelector(".kinfo-t").textContent : "";
  ok(/dal \d\d\/\d\d\/\d{4} al \d\d\/\d\d\/\d{4}/.test(info0) && /ultimo acquisto negli ultimi 365 giorni/.test(info0),
    "la «i» scrive il periodo vero delle serie e il filtro in uso");
  ok(sezA.every(d => !d.open) && sezA.every(d => d.querySelector(":scope > summary > .sez-f")),
    "Alert: tutte le sezioni chiuse di default, ognuna con la freccia nel titolo");
  sezA[0].open = true; sezA[0].dispatchEvent(new w.Event("toggle"));
  vai("cockpit"); vai("alert");
  await attendi(() => D.getElementById("al-cfr"), 1000);
  ok(D.getElementById("al-cfr") && D.getElementById("al-cfr").open && !D.getElementById("al-var").open,
    "una sezione aperta resta aperta quando la vista si ridisegna, le altre restano chiuse");

  vai("referenze");
  await attendi(() => D.querySelector("#s-referenze [data-ref-k]"), 2000);
  const testoR = D.getElementById("s-referenze").textContent;
  const sezR = [...D.querySelectorAll("#s-referenze .sez")];
  ok(!/Incassi per articolo/.test(testoR) && !/Margine per centro di lavoro/.test(testoR) && !D.getElementById("c-rf1"),
    "Articoli: tolte le sezioni vuote (incassi, matrice centro × categoria, grafici del menu)");
  /* 06/10: un'unica sezione, e quindi non si chiude: niente <details>, niente freccia. Via anche
     la coda delle referenze e il riepilogo per macro in fondo (ripeteva le macro dell'albero). */
  ok(sezR.length === 1 && sezR[0].id === "ar-merc" && sezR[0].tagName === "DIV" && /Acquisti per merceologia/.test(sezR[0].textContent)
    && !sezR[0].querySelector(":scope > summary, .sez-f") && !D.getElementById("ar-coda"),
    "Articoli: merceologia sempre aperta e senza freccia, niente coda delle referenze");
  ok(!/Le macro sono un raggruppamento delle categorie/.test(testoR), "Articoli: niente riepilogo per macro in fondo");
  const modaleR = D.querySelector("#s-referenze [id$='-res'].sa-ov");
  ok(modaleR && !modaleR.closest("details"), "la finestra del dettaglio articolo sta FUORI dalla sezione chiusa");
  const az = D.querySelector("#s-referenze [data-merc-sort='nome']");
  if (az) az.click();
  ok(az && /ordine di default/.test(az.title), "ordinamento A→Z ancora agganciato dentro la sezione");
  if (az) az.click();
  const riga = D.querySelector("#s-referenze [data-ref-k]");
  if (riga) riga.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await attendi(() => D.querySelector("[id$='-ff']"), 2000);
  const box = D.querySelector("details[id$='-ff']");
  /* niente pulsante «Apri»: la fattura si apre col clic sulla riga, che porta l'url in data-ff-url */
  const lf = box ? [...box.querySelectorAll("tr[data-ff-url]")] : [];
  const sdiVeri = new Set(DATA.acquisti.map(f => String(f.idSdi)));
  ok(box && /Fatture di questo articolo nel periodo/.test(box.textContent) && lf.length > 0
    && !box.querySelector("a[href^='/api/fattura?sdi=']")
    && lf.every(tr => sdiVeri.has(decodeURIComponent(tr.getAttribute("data-ff-url").match(/sdi=([^&]+)/)[1]))),
    "scheda articolo: elenco delle fatture, senza «Apri»; ogni riga apre una fattura con un idSdi che esiste nel payload (" + lf.length + " righe)");
  await new Promise(f => setTimeout(f, 80));   // il grafico si disegna in requestAnimationFrame
  const can = box && box.parentNode.querySelector("canvas");
  /* Dove cade il punto dipende da quante date ha l'articolo (una sola: al centro): si prova
     da sinistra a destra finche' un clic ne prende uno. */
  for (let x = 0; can && !box.open && x <= 600; x += 10)
    can.dispatchEvent(new w.MouseEvent("click", { bubbles: true, clientX: x }));
  const accese = box ? [...box.querySelectorAll("[data-ff-d]")].filter(tr => tr.classList.contains("ff-evid")) : [];
  ok(can && box.open && accese.length > 0, "clic su un punto del grafico: apre l'elenco ed evidenzia le fatture di quel giorno");
  /* tutte le righe di quel giorno e solo quelle (09/10: prima le righe pari restavano spente) */
  const giorno = accese.length ? accese[0].getAttribute("data-ff-d") : "";
  ok(accese.length && [...box.querySelectorAll("[data-ff-d]")].every(tr => tr.classList.contains("ff-evid") === (tr.getAttribute("data-ff-d") === giorno)),
    "evidenziate tutte le righe del giorno e nessun'altra (" + accese.length + ")");
  ok(!errori.length, "nessun errore JavaScript" + (errori.length ? " — " + errori.slice(0, 3).join(" | ") : ""));
  w.close();
}
