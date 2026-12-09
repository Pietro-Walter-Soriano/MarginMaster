/* MEDUZA · impaginazione di una fattura dal suo XML ORIGINALE (D-075).
 *
 * Riceve cio' che restituisce src/fatturapa.js parse(), cioe' il file ricevuto via SdI e
 * non le nostre righe classificate, e costruisce una pagina stampabile. E' la stessa cosa
 * che fa Aruba quando genera il suo PDF: un'impaginazione dello stesso XML. Fa fede l'XML,
 * e la pagina lo dice e lo offre da scaricare.
 *
 * OGNI CAMPO PASSA DA esc(), senza eccezioni: tutto il testo viene dal fornitore, e una
 * descrizione con "<script>" dentro e' un dato legittimo del tracciato che non deve
 * diventare codice nella pagina. La CSP di api/_rotte/fattura.js e' la seconda cintura, non la prima.
 */
"use strict";

const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const TIPI = {
  TD01: "Fattura", TD02: "Acconto/anticipo su fattura", TD03: "Acconto/anticipo su parcella",
  TD04: "Nota di credito", TD05: "Nota di debito", TD06: "Parcella",
  TD16: "Integrazione fattura reverse charge interno", TD17: "Integrazione/autofattura servizi dall'estero",
  TD18: "Integrazione acquisto beni intracomunitari", TD19: "Integrazione/autofattura beni art. 17 c. 2",
  TD20: "Autofattura per regolarizzazione", TD21: "Autofattura per splafonamento",
  TD22: "Estrazione beni da deposito IVA", TD23: "Estrazione beni da deposito IVA con versamento",
  TD24: "Fattura differita", TD25: "Fattura differita (triangolazione interna)",
  TD26: "Cessione di beni ammortizzabili", TD27: "Autoconsumo o cessione gratuita",
  TD28: "Acquisti da San Marino", TD29: "Comunicazione per omessa o irregolare fatturazione",
};
const MODALITA = {
  MP01: "Contanti", MP02: "Assegno", MP03: "Assegno circolare", MP04: "Contanti presso Tesoreria",
  MP05: "Bonifico", MP06: "Vaglia cambiario", MP07: "Bollettino bancario", MP08: "Carta di pagamento",
  MP09: "RID", MP10: "RID utenze", MP11: "RID veloce", MP12: "RIBA", MP13: "MAV",
  MP14: "Quietanza erario", MP15: "Giroconto su conti di contabilità speciale",
  MP16: "Domiciliazione bancaria", MP17: "Domiciliazione postale", MP18: "Bollettino di c/c postale",
  MP19: "SEPA Direct Debit", MP20: "SEPA Direct Debit CORE", MP21: "SEPA Direct Debit B2B",
  MP22: "Trattenuta su somme già riscosse", MP23: "PagoPA",
};
const CONDIZIONI = { TP01: "a rate", TP02: "pagamento completo", TP03: "anticipo" };

const dIT = s => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "");
/* Importi a 2 decimali; prezzi e quantita' con tutti i decimali che il fornitore ha scritto
   (fino a 8): per un controllo, il numero va mostrato com'e', non arrotondato. */
const fmt = (n, min, max) => (typeof n === "number" && isFinite(n)
  ? n.toLocaleString("it-IT", { minimumFractionDigits: min, maximumFractionDigits: max }) : "");
const eur = n => fmt(n, 2, 2);
const fine = n => fmt(n, 2, 8);

/* Stessa descrizione = stessa riga: spazi e maiuscole non contano. */
const norm = s => String(s || "").replace(/\s+/g, " ").trim().toUpperCase();

function soggetto(et, s) {
  if (!s) return "";
  const sede = s.sede || {};
  return "<div class='parte'><div class='et'>" + esc(et) + "</div>"
    + "<div><b>" + esc(s.nome || "—") + "</b></div>"
    + (s.piva ? "<div>P.IVA " + esc(s.piva) + "</div>" : "")
    + (s.cf && s.cf !== s.piva ? "<div>C.F. " + esc(s.cf) + "</div>" : "")
    + (sede.completo ? "<div>" + esc(sede.completo) + "</div>" : "")
    + (sede.cap || sede.provincia ? "<div>" + esc([sede.cap, sede.provincia].filter(Boolean).join(" ")) + "</div>" : "")
    + "</div>";
}

/* Cosa evidenziare (D-150). `evid`: una descrizione o piu' (la riga esatta, come dal Confronto prezzi);
   `cerca`: le parole di una ricerca, che evidenziano le righe la cui descrizione le contiene (anche a meta'
   parola: «polp» trova POLPO). Con piu' parole prima le righe che le hanno tutte, se nessuna le ha tutte
   quelle che ne hanno almeno una: una parola che non e' nella descrizione di nessuna riga (il fornitore, il
   numero) non toglie nulla. */
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function evidenza(evid, cerca) {
  const lista = (Array.isArray(evid) ? evid : evid ? [evid] : []).map(norm).filter(Boolean);
  const parole = piega(cerca).split(/\s+/).filter(Boolean).slice(0, 8);
  return { set: new Set(lista), parole, attiva: !!(lista.length || parole.length), testo: lista.length ? null : parole.join(" ") };
}
function righe(f, ev) {
  const rr0 = f.righe || [];
  const dp = rr0.map(r => piega(r.descrizione));
  let flag = rr0.map((r, i) => ev.set.size > 0 && ev.set.has(norm(r.descrizione)));
  if (ev.parole.length) {
    const tutte = dp.map(d => ev.parole.every(w => d.includes(w)));
    const alm = dp.map(d => ev.parole.some(w => d.includes(w)));
    const pick = tutte.some(Boolean) ? tutte : alm;
    flag = flag.map((v, i) => v || pick[i]);
  }
  let trovate = 0;
  const corpo = rr0.map((r, i) => {
    const si = flag[i];
    if (si) trovate++;
    const sconti = (r.sconti || []).map(s => (s.tipo === "MG" ? "+" : "−")
      + (s.percentuale != null ? fmt(s.percentuale, 0, 4) + "%" : fine(s.importo))).join(" ");
    const adg = (r.altri_dati_gestionali || []).map(a => [a.tipo_dato, a.riferimento_testo,
      a.riferimento_numero != null ? fmt(a.riferimento_numero, 0, 8) : null, dIT(a.riferimento_data)]
      .filter(Boolean).join(" ")).filter(Boolean);
    return "<tr" + (si ? " class='evid'" : "") + ">"
      + "<td class='n sm'>" + esc(r.numero_linea != null ? r.numero_linea : "") + "</td>"
      + "<td>" + esc(r.descrizione)
      + (r.codice_articolo && r.codice_articolo.valore ? "<div class='sm'>cod. " + esc(r.codice_articolo.valore) + "</div>" : "")
      + (r.periodo ? "<div class='sm'>periodo " + esc(dIT(r.periodo.inizio)) + " → " + esc(dIT(r.periodo.fine)) + "</div>" : "")
      + (adg.length ? "<div class='sm'>" + adg.map(esc).join(" · ") + "</div>" : "")
      + "</td>"
      + "<td class='n'>" + esc(fine(r.quantita)) + "</td>"
      + "<td class='sm'>" + esc(r.unita_misura || "") + "</td>"
      + "<td class='n'>" + esc(fine(r.prezzo_unitario)) + "</td>"
      + "<td class='n sm'>" + esc(sconti) + "</td>"
      + "<td class='n'><b>" + esc(eur(r.prezzo_totale)) + "</b></td>"
      + "<td class='n sm'>" + esc(r.natura ? r.natura : fmt(r.aliquota_iva, 0, 2) + "%") + "</td>"
      + "</tr>";
  }).join("");
  return {
    trovate,
    html: "<div class='tw'><table class='righe'><thead><tr><th class='n'>#</th><th>Descrizione</th>"
      + "<th class='n'>Q.tà</th><th>UM</th><th class='n'>Prezzo unit.</th><th class='n'>Sconti</th>"
      + "<th class='n'>Importo</th><th class='n'>IVA</th></tr></thead><tbody>"
      + (corpo || "<tr><td colspan='8' class='sm'>Il documento non ha righe di dettaglio.</td></tr>")
      + "</tbody></table></div>",
  };
}

function riepilogo(f) {
  const r = f.riepilogo || [];
  if (!r.length) return "";
  return "<table class='riep'><thead><tr><th>Aliquota / natura</th><th class='n'>Imponibile</th>"
    + "<th class='n'>Imposta</th><th>Esigibilità</th></tr></thead><tbody>"
    + r.map(x => "<tr><td>" + esc(x.natura ? x.natura : fmt(x.aliquota_iva, 0, 2) + "%") + "</td>"
      + "<td class='n'>" + esc(eur(x.imponibile)) + "</td><td class='n'>" + esc(eur(x.imposta)) + "</td>"
      + "<td class='sm'>" + esc(x.esigibilita || "") + "</td></tr>").join("")
    + "</tbody></table>";
}

function totali(f) {
  const t = [];
  if (f.importo_totale != null) t.push(["Totale documento", eur(f.importo_totale)]);
  if (f.arrotondamento) t.push(["Arrotondamento", eur(f.arrotondamento)]);
  if (f.bollo) t.push(["Bollo", eur(f.bollo)]);
  if (f.ritenuta && f.ritenuta.importo) t.push(["Ritenuta " + (f.ritenuta.tipo || ""), "−" + eur(f.ritenuta.importo)]);
  return "<table class='tot'><tbody>"
    + t.map(([a, b]) => "<tr><td>" + esc(a) + "</td><td class='n'>" + esc(b) + " €</td></tr>").join("")
    + "<tr class='fin'><td>Netto a pagare" + (f.netto_da_totale ? " <span class='sm'>(dal totale: il documento non dichiara i pagamenti)</span>" : "")
    + "</td><td class='n'>" + esc(eur(f.netto_a_pagare)) + " €</td></tr></tbody></table>";
}

function pagamenti(f) {
  const p = f.dati_pagamento || [];
  if (!p.length) return "";
  return "<div class='sez'>Pagamento</div><table><thead><tr><th>Modalità</th><th>Scadenza</th>"
    + "<th class='n'>Importo</th><th>IBAN</th></tr></thead><tbody>"
    + p.map(x => "<tr><td>" + esc(MODALITA[x.modalita] || x.modalita || "")
      + (x.condizioni ? " <span class='sm'>" + esc(CONDIZIONI[x.condizioni] || x.condizioni) + "</span>" : "") + "</td>"
      + "<td>" + esc(dIT(x.scadenza)) + "</td><td class='n'>" + esc(eur(x.importo)) + " €</td>"
      + "<td class='sm'>" + esc(x.iban || "") + "</td></tr>").join("")
    + "</tbody></table>";
}

function documento(f, i, n, ev) {
  const tipo = TIPI[f.tipo_documento] || f.tipo_documento || "Documento";
  const rr = righe(f, ev);
  const resa = f.indirizzo_resa && f.indirizzo_resa.completo;
  return {
    trovate: rr.trovate,
    html: "<section class='doc'>"
      + (n > 1 ? "<div class='sm'>Documento " + (i + 1) + " di " + n + " nello stesso file</div>" : "")
      + "<div class='tipo'>" + esc(tipo) + (f.tipo_documento ? " · " + esc(f.tipo_documento) : "") + "</div>"
      + "<h1>n. " + esc(f.numero || "—") + " del " + esc(dIT(f.data) || "—") + "</h1>"
      + "<div class='parti'>" + soggetto("Fornitore (cedente)", f.cedente) + soggetto("Cliente (cessionario)", f.cessionario) + "</div>"
      + (resa ? "<div class='sm'>Consegna: " + esc(resa) + "</div>" : "")
      + ((f.causale || []).length ? "<div class='sm'>Causale: " + esc(f.causale.join(" ")) + "</div>" : "")
      + rr.html + riepilogo(f) + totali(f) + pagamenti(f)
      + "</section>",
  };
}

const CSS = ":root{color-scheme:light}*{box-sizing:border-box}"
  + "body{margin:0;background:#eef0f3;color:#111;font:13px/1.45 -apple-system,'Segoe UI',Roboto,Arial,sans-serif}"
  + ".barra{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 16px;background:#1f2937;color:#e5e7eb;font-size:12.5px}"
  + ".barra button,.barra a{font:inherit;font-weight:600;padding:7px 14px;border-radius:6px;border:0;cursor:pointer;text-decoration:none}"
  + ".barra .pri{background:#f0883e;color:#111}.barra .sec{background:#374151;color:#e5e7eb}"
  + ".foglio{max-width:920px;margin:16px auto;background:#fff;padding:28px 32px;box-shadow:0 1px 4px rgba(0,0,0,.12)}"
  + "h1{font-size:20px;margin:2px 0 0}.tipo{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#6b7280;font-weight:700}"
  + ".parti{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:16px 0 10px}"
  + ".parte{border:1px solid #e5e7eb;border-radius:6px;padding:10px 12px}"
  + ".et,.sez{font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:#6b7280;font-weight:700;margin-bottom:4px}.sez{margin-top:14px}"
  + ".tw{overflow-x:auto}table{width:100%;border-collapse:collapse;margin:10px 0}"
  + "th{font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;color:#6b7280;text-align:left;border-bottom:1.5px solid #111;padding:5px 6px}"
  + "td{border-bottom:1px solid #e5e7eb;padding:5px 6px;vertical-align:top}"
  + ".n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.sm{font-size:11px;color:#6b7280}"
  + "tr.evid td{background:#ffe9a0}tr.evid td:first-child{box-shadow:inset 4px 0 0 #f59e0b}"
  + ".tot{margin-left:auto;width:auto;min-width:300px}.tot td{border:0;padding:3px 6px}.tot .fin td{border-top:1.5px solid #111;font-weight:700;font-size:14px}"
  + ".nota{background:#fffbeb;border:1px solid #fde68a;border-radius:6px;padding:8px 12px;margin:10px 0;font-size:12px}"
  + ".doc+.doc{margin-top:28px;padding-top:18px;border-top:2px dashed #d1d5db}"
  + ".pie{margin-top:18px;font-size:11px;color:#6b7280;border-top:1px solid #e5e7eb;padding-top:8px}"
  + "@media (max-width:640px){.foglio{padding:16px;margin:0}.parti{grid-template-columns:1fr}.tot{min-width:0;width:100%}}"
  + "@media print{body{background:#fff}.barra{display:none}.foglio{box-shadow:none;margin:0;max-width:none;padding:0}"
  + "tr.evid td{-webkit-print-color-adjust:exact;print-color-adjust:exact}@page{size:A4;margin:14mm}}";

function guscio(titolo, corpo, nonce, barra) {
  return "<!doctype html><html lang='it'><head><meta charset='utf-8'>"
    + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
    + "<meta name='robots' content='noindex,nofollow'><title>" + esc(titolo) + "</title>"
    + "<style>" + CSS + "</style></head><body>" + (barra || "")
    + "<div class='foglio'>" + corpo + "</div>"
    + (nonce ? "<script nonce='" + esc(nonce) + "'>(function(){var b=document.getElementById('stampa');"
      + "if(b)b.addEventListener('click',function(){window.print()});"
      + "var e=document.querySelector('tr.evid');if(e&&e.scrollIntoView)e.scrollIntoView({block:'center'});})();</script>" : "")
    + "</body></html>";
}

/** La pagina della fattura. `doc` = FPA.parse(xml); `meta` = { data_ricezione }. */
function pagina(o) {
  const doc = o.doc, fatture = doc.fatture || [], sdi = String(o.sdi);
  const ev = evidenza(o.evid, o.cerca), evid = Array.isArray(o.evid) ? o.evid.filter(Boolean) : o.evid ? [o.evid] : [];
  const f0 = fatture[0] || {};
  const parti = fatture.map((f, i) => documento(f, i, fatture.length, ev));
  const trovate = parti.reduce((s, p) => s + p.trovate, 0);
  const allegati = Array.isArray(o.allegati) ? o.allegati : [];
  const xmlUrl = "/api/fattura?sdi=" + encodeURIComponent(sdi) + "&formato=xml" + (o.locale ? "&locale=" + encodeURIComponent(o.locale) : "");

  const barra = "<div class='barra'><button class='pri' id='stampa' type='button'>Salva PDF</button>"
    /* Con allegati, l'XML sul database non ha il loro contenuto (D-075): il pulsante lo dice. */
    + "<a class='sec' href='" + esc(xmlUrl) + "'>" + (allegati.length ? "Scarica XML (allegati esclusi)" : "Scarica XML originale") + "</a>"
    + "<span>«Salva PDF» apre la stampa del browser: scegli <b>Salva come PDF</b>.</span></div>";

  const cosa = evid.length ? evid.slice(0, 3).map(e => "«" + esc(e) + "»").join(", ") + (evid.length > 3 ? " e altre " + (evid.length - 3) : "")
    : "«" + esc(String(o.cerca || "").trim()) + "»";
  /* una ricerca per parole che non tocca nessuna riga e' di solito un fornitore: niente avviso. Una riga
     chiesta per descrizione che manca, invece, si dice. */
  const avviso = ev.attiva && (evid.length || trovate)
    ? "<div class='nota'>" + (trovate
        ? "Evidenziat" + (trovate === 1 ? "a la riga" : "e le " + trovate + " righe") + (evid.length ? " " : " che contiene" + (trovate === 1 ? "" : "ngono") + " ") + cosa + "."
        : "Nessuna riga con la descrizione " + cosa + ": cercala nell'elenco qui sotto.") + "</div>"
    : "";
  const alleg = allegati.length
    ? "<div class='nota'>Il fornitore ha allegato al file " + (allegati.length === 1 ? "un documento" : allegati.length + " documenti")
      + " (" + allegati.map(a => esc(a.nome || "senza nome") + (a.byte ? " · " + esc(fmt(a.byte / 1024, 0, 0)) + " KB" : "")).join(", ")
      + "): è una copia di cortesia, non fa fede, e resta nell'archivio del gestionale. "
      + "Il documento fiscale è quello qui sotto.</div>"
    : "";
  const t = doc.trasmissione || {};
  const pie = "<div class='pie'>Impaginato dal gestionale dall'<b>XML originale</b> ricevuto tramite SdI "
    + "(IdSdi <b>" + esc(sdi) + "</b>" + (o.data_ricezione ? ", ricevuto il " + esc(dIT(o.data_ricezione)) : "")
    + (t.formato_trasmissione ? ", formato " + esc(t.formato_trasmissione) : "")
    + (t.id_trasmittente ? ", trasmittente " + esc(t.id_trasmittente) : "")
    + "). È lo stesso file che Aruba conserva e da cui genera il suo PDF: fa fede l'XML, "
    + "scaricabile dal pulsante in alto.</div>";

  const titolo = (TIPI[f0.tipo_documento] || "Fattura") + " " + (f0.numero || "") + " del " + (dIT(f0.data) || "")
    + (f0.cedente && f0.cedente.nome ? " — " + f0.cedente.nome : "");
  return guscio(titolo, avviso + alleg + parti.map(p => p.html).join("") + pie, o.nonce, barra);
}

/** Pagina di servizio (401, 404, ...): si apre in una scheda nuova, un JSON non lo leggerebbe nessuno. */
function avviso(titolo, testo) {
  return guscio(titolo, "<h1>" + esc(titolo) + "</h1><p>" + esc(testo) + "</p>"
    + "<p><a href='/'>Torna al gestionale</a></p>", null, "");
}

/** Nome del file XML scaricato: solo ASCII, perche' e' un'intestazione HTTP. */
function disposizione(meta, sdi) {
  const base = ["Fattura", meta && meta.numero, meta && meta.fornitore, meta && meta.data].filter(Boolean).join("_");
  const nome = (base || "Fattura_" + sdi).normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 120) || "Fattura";
  return "attachment; filename=\"" + nome + ".xml\"";
}

module.exports = { pagina, avviso, disposizione, esc, norm };
