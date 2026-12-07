/* MEDUZA — Documentazione HACCP (D-280, Walter 23/11).
 *
 * «La scheda ricevimento materie prime va fatta per ogni prodotto in Articoli: quando arriva la fattura di un ordine acquistato dalla sezione Ordini la
 * scheda deve essere compilata in automatico. Permettine creazione/modifica/stampa in ogni scheda prodotto. Gli altri documenti vanno in una sezione
 * "Documentazione" in HACCP.»
 *
 * DUE INGRESSI.
 *   1. window.MEDUZA_RICEVIMENTO (usato da views3.js): il pulsante «📋 Ricevimento» nella scheda di un articolo apre le sue schede di ricevimento
 *      (quelle nate da sole dalla fattura e quelle scritte a mano): crea, modifica, stampa, annulla.
 *   2. window.MEDUZA_HACCP_DOC (usato da views_tracciabilita.js): la vista «Documentazione» dentro HACCP, con tre fogli come gli allegati cartacei del
 *      manuale: Scheda ricevimento materie prime (tutte), Scheda rintracciabilità prodotti (ricavata dalle schede di ricevimento), Scheda controllo
 *      infestanti (roditori, insetti striscianti, lampade per insetti volanti). Ognuno si stampa con l'intestazione del locale.
 *
 * Dati: /api/haccp_doc (api/_rotte/haccp_doc.js). Leggere = permesso «tracciabilita», scrivere = «tracciabilita_modifica».
 */
(function () {
"use strict";
const API = "/api/haccp_doc";
const M = () => window.MEDUZA || {};
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dIT = s => (typeof s === "string" && s.length >= 10 ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "");
const oggi = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const puoLeggere = () => !M().puo || M().puo("tracciabilita");
const puoScrivere = () => !M().puo || M().puo("tracciabilita_modifica");

const CONTROLLI = [
  ["temperatura", "T° di trasporto"], ["condizioni", "Condizioni di trasporto"], ["integrita", "Integrità delle confezioni"],
  ["organolettici", "Esame dei caratteri organolettici"], ["scadenza", "Data di scadenza e T.M.C."],
];
const TIPI_STRISC = [["feromone", "con feromone"], ["collante_feromone", "collante con feromone"], ["collante_alimentare", "collante con attrattivo alimentare"]];
const STATO_LAB = { da_confermare: "da confermare", compilata: "compilata", annullata: "annullata" };
const STATO_COL = { da_confermare: "var(--warn,#d29922)", compilata: "var(--ok,#3fb950)", annullata: "var(--tx3,#8b949e)" };

function api(url, corpo) {
  const opt = { method: corpo ? "POST" : "GET", credentials: "same-origin", headers: { Accept: "application/json" } };
  if (corpo) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(corpo); }
  return fetch(url, opt).catch(() => { throw new Error("connessione non riuscita, riprova tra poco"); }).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => { if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status); return j; });
  });
}
const leggiRic = q => api(API + "?cosa=ricevimenti" + (q || ""));
const qNomi = nomi => (nomi || []).map(n => "&nome=" + encodeURIComponent(n)).join("");

/* ---------------------------------------------------------------- stile (una volta) */
function stile() {
  if (document.getElementById("hd-stile")) return;
  const s = document.createElement("style");
  s.id = "hd-stile";
  s.textContent = ".hd-ov{z-index:9500}"
    + ".hd-f label{display:block;font-size:13px;color:var(--tx2);margin:10px 0 3px}"
    + ".hd-f input[type=text],.hd-f input[type=date],.hd-f textarea,.hd-f select{width:100%;box-sizing:border-box;font:inherit;border:1px solid var(--line);border-radius:7px;padding:6px 9px;background:var(--panel);color:var(--tx)}"
    + ".hd-f textarea{min-height:56px;resize:vertical}"
    + ".hd-g2{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}@media(max-width:640px){.hd-g2{grid-template-columns:1fr}}"
    + ".hd-ctl{width:100%;border-collapse:collapse;margin-top:8px}.hd-ctl td,.hd-ctl th{border-bottom:1px solid var(--line);padding:7px 6px;text-align:left;vertical-align:middle;font-size:14px}"
    + ".hd-sn{display:inline-flex;gap:4px}.hd-sn button{font:inherit;font-size:13px;padding:4px 11px;border-radius:7px;border:1px solid var(--line);background:none;color:var(--tx2);cursor:pointer}"
    + ".hd-sn button.on[data-v=si]{border-color:var(--ok,#3fb950);color:var(--ok,#3fb950);font-weight:650}.hd-sn button.on[data-v=no]{border-color:var(--bad,#f85149);color:var(--bad,#f85149);font-weight:650}"
    + ".hd-pill{display:inline-block;font-size:12.5px;padding:2px 8px;border-radius:99px;border:1px solid currentColor;white-space:nowrap}"
    + ".hd-tab{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 12px}.hd-tab button{font:inherit;padding:6px 13px;border-radius:8px;border:1px solid var(--line);background:none;color:var(--tx2);cursor:pointer}"
    + ".hd-tab button.on{border-color:var(--acc);color:var(--acc);background:rgba(88,166,255,.08);font-weight:600}"
    + ".hd-t{width:100%;border-collapse:collapse}.hd-t th{font-size:13px;color:var(--tx2);text-align:left;padding:7px 8px;border-bottom:1px solid var(--line)}"
    + ".hd-t td{padding:8px;border-bottom:1px solid var(--line);font-size:14px;vertical-align:middle}.hd-t tr[data-hd-apri]{cursor:pointer}.hd-t tr[data-hd-apri]:hover{background:var(--hov)}"
    + ".hd-msg{font-size:13.5px;color:var(--tx2);margin-top:8px;min-height:1em}.hd-msg.ko{color:var(--bad,#f85149)}"
    + ".hd-inf td{padding:4px}.hd-inf input[type=text],.hd-inf input[type=date]{width:100%;box-sizing:border-box;font:inherit;font-size:13.5px;border:1px solid var(--line);border-radius:6px;padding:4px 6px;background:var(--panel);color:var(--tx)}"
    /* telefono: i fogli da compilare a schedina (niente colonne tagliate fuori a destra) */
    + "@media(max-width:640px){.hd-ctl thead,.hd-inf thead{display:none}"
    + ".hd-ctl tr{display:grid;grid-template-columns:1fr auto;gap:6px 10px;padding:8px 0;border-bottom:1px solid var(--line)}"
    + ".hd-ctl td{border:0;padding:0}.hd-ctl td:nth-child(3){grid-column:1/3}"
    + ".hd-inf tr{display:grid;grid-template-columns:34px 1fr 1fr;gap:5px 6px;padding:7px 0;border-bottom:1px solid var(--line)}"
    + ".hd-inf td{border:0;padding:0;align-self:center;background:none!important}.hd-inf tr>td:first-child{grid-row:1/3;font-weight:650}"
    + ".hd-inf tr>td:nth-child(2){grid-column:2/4}"
    + ".hd-inf tr.hd-lamp{grid-template-columns:96px 1fr}.hd-inf tr.hd-lamp>td:first-child{grid-row:auto;width:auto!important}.hd-inf tr.hd-lamp>td:nth-child(2){grid-column:2}}";
  document.head.appendChild(s);
}
const btn = (attr, testo, prim, extra) => "<button type='button' class='sa-btn' " + attr
  + (prim ? " style='background:var(--acc);color:var(--su-acc,#06101d);border-color:var(--acc);" + (extra || "") + "'" : extra ? " style='" + extra + "'" : "") + ">" + testo + "</button>";
const pill = st => "<span class='hd-pill' style='color:" + (STATO_COL[st] || "inherit") + "'>" + esc(STATO_LAB[st] || st) + "</span>";

/* ---------------------------------------------------------------- stampa: intestazione dell'allegato al manuale */
function testata(locale, titolo) {
  const md = locale !== "tuka";
  const az = md ? "FOODLAND s.r.l." : "SERTOURIST s.r.l. — TUKA BEACH";
  const sede = md ? "Via Porto, 27 - 76011 Bisceglie (BAT)" : "Via Vito Siciliani - 76011 Bisceglie (BAT)";
  return "<table class='tst'><tr><td colspan='4' class='nero'>ALLEGATI AL MANUALE di AUTOCONTROLLO \"H.A.C.C.P.\"</td></tr>"
    + "<tr><td class='k'>AZIENDA</td><td class='c'>" + esc(az) + "</td><td class='k'>EMISSIONE</td><td class='c' style='width:13%'>23/10/2025</td></tr>"
    + "<tr><td class='k'>SEDE OPERATIVA</td><td class='c'>" + esc(sede) + "</td><td class='k'>REV.</td><td class='c'>N. 00</td></tr></table>"
    + "<div class='tit'>" + esc(titolo) + "</div>";
}
const CSS_STAMPA = "body{font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#000;margin:0;padding:18px}"
  + "table{border-collapse:collapse;width:100%}td,th{border:1px solid #333;padding:5px 7px;vertical-align:top}"
  + ".tst .nero{background:#3a3a3a;color:#fff;font-weight:bold;text-align:center;font-size:13px}.tst .k{font-weight:bold;font-style:italic;width:16%;font-size:11px}"
  + ".tst .c{text-align:center}.tit{background:#3a3a3a;color:#fff;font-weight:bold;text-align:center;padding:6px;margin:10px 0;font-size:13px;letter-spacing:.5px}"
  + "th{background:#555;color:#fff;font-size:11px;text-align:center}.campo{border:0;border-bottom:1px solid #333;padding:6px 2px;margin-bottom:6px}"
  + ".campo b{display:inline-block;min-width:170px}.box{display:inline-block;width:12px;height:12px;border:1px solid #000;vertical-align:middle;margin:0 4px;text-align:center;line-height:12px;font-size:11px}"
  + ".pag{page-break-after:always}.pag:last-child{page-break-after:auto}.firma{margin-top:30px}"
  + "@media print{body{padding:6px}.noprint{display:none}}";
function finestraStampa(titolo, corpo) {
  const w = window.open("", "_blank", "width=900,height=760");
  if (!w) { alert("Abilita i popup per stampare."); return; }
  w.document.write("<!DOCTYPE html><html lang='it'><head><meta charset='utf-8'><title>" + esc(titolo) + "</title><style>" + CSS_STAMPA + "</style></head><body>"
    + "<div class='noprint' style='margin-bottom:10px'><button onclick='window.print()' style='font:inherit;padding:6px 14px'>Stampa</button></div>" + corpo + "</body></html>");
  w.document.close();
  w.focus();
}
const box = on => "<span class='box'>" + (on ? "✕" : "&nbsp;") + "</span>";
function foglioRicevimento(r, locale) {
  const c = r.controlli || {};
  return "<div class='pag'>" + testata(locale, "SCHEDA RICEVIMENTO MATERIE PRIME")
    + (r.stato === "annullata" ? "<p><b>SCHEDA ANNULLATA</b></p>" : r.stato !== "compilata" ? "<p><b>BOZZA — controlli non ancora confermati.</b></p>" : "")
    + "<div class='campo'><b>FORNITORE:</b> " + esc(r.fornitore) + "</div>"
    + "<div class='campo'><b>DATA RICEVIMENTO:</b> " + esc(dIT(r.data_ricevimento)) + "</div>"
    + "<div class='campo' style='min-height:40px'><b>TIPO DI MERCE IN ARRIVO:</b> " + esc(r.tipo_merce || r.prodotto)
    + (r.lotto ? " — lotto " + esc(r.lotto) : "") + (r.rif_documento ? "<br><span style='font-size:11px'>" + esc(r.rif_documento) + "</span>" : "") + "</div>"
    + "<div style='margin:10px 0 12px'><b>CONDIZIONI DI TRASPORTO:</b> Refrigerato " + box(r.trasporto === "refrigerato")
    + " &nbsp; Non Refrigerato " + box(r.trasporto === "non_refrigerato") + "</div>"
    + "<table><thead><tr><th style='width:38%'>TIPO DI CONTROLLO</th><th style='width:24%'>REGOLARITA'</th><th>NOTE IN CASO DI IRREGOLARITA'</th></tr></thead><tbody>"
    + CONTROLLI.map(([k, lab]) => { const x = c[k] || {}; return "<tr><td style='text-align:center;padding:12px'>" + esc(lab) + "</td><td style='text-align:center;padding:12px'>Si "
      + box(x.v === "si") + " &nbsp; No " + box(x.v === "no") + "</td><td>" + esc(x.nota || "") + "</td></tr>"; }).join("")
    + "<tr><td>Regolarità documenti</td><td>Sì " + box(r.doc_regolari === true) + " &nbsp; No " + box(r.doc_regolari === false) + "</td><td></td></tr></tbody></table>"
    + "<div style='margin-top:14px'><b>Provvedimenti adottati in caso di riscontro di irregolarità:</b><div style='min-height:60px;border-bottom:1px dotted #333;padding:4px 0'>"
    + esc(r.provvedimenti || "").replace(/\n/g, "<br>") + "</div></div>"
    + "<div class='firma'>L'addetto al ricevimento: <b>" + esc(r.addetto || "") + "</b> ______________________</div></div>";
}
function stampaRicevimenti(lista, locale) {
  if (!lista.length) { alert("Nessuna scheda da stampare."); return; }
  finestraStampa("Scheda ricevimento materie prime", lista.map(r => foglioRicevimento(r, locale)).join(""));
}

/* ---------------------------------------------------------------- la scheda di ricevimento: finestra di modifica */
function chiudiOv(ov) { if (ov && ov.parentNode) ov.parentNode.removeChild(ov); if (!document.querySelector(".sa-ov")) document.body.style.overflow = ""; }
function apriOv(html) {
  stile();
  document.body.insertAdjacentHTML("beforeend", "<div class='sa-ov hd-ov'><div class='sa-pan hd-f' role='dialog' aria-modal='true'>" + html + "</div></div>");
  const ovs = document.querySelectorAll(".hd-ov"), ov = ovs[ovs.length - 1];
  document.body.style.overflow = "hidden";
  ov.addEventListener("click", e => { if (e.target === ov) chiudiOv(ov); });
  const esc_ = e => { if (e.key === "Escape" && ov.isConnected) { e.stopPropagation(); chiudiOv(ov); document.removeEventListener("keydown", esc_, true); } };
  document.addEventListener("keydown", esc_, true);
  return ov;
}
/* r = scheda esistente o bozza { prodotto, fornitore }. fatto(locale) = dopo un salvataggio o un annullamento. */
function formRicevimento(r, locale, fatto) {
  const scr = puoScrivere() && r.stato !== "annullata";
  const c = r.controlli || {};
  const ro = scr ? "" : " disabled";
  const sn = (k, v) => "<span class='hd-sn' data-sn='" + k + "'>" + ["si", "no"].map(o => "<button type='button' data-v='" + o + "'" + ro
    + (v === o ? " class='on'" : "") + ">" + (o === "si" ? "Sì" : "No") + "</button>").join("") + "</span>";
  const html = "<div class='sa-h'><div class='sa-h-t'><div class='sd'>HACCP · Scheda ricevimento materie prime " + (r.id ? pill(r.stato) : "") + "</div>"
    + "<div class='sa-nome'>" + esc(r.prodotto) + "</div>"
    + (r.automatica ? "<div class='sd' style='margin-top:4px'>Scheda generata " + (r.consegna_id ? "dalla consegna registrata" : "dalla fattura dell’ordine")
      + (r.stato === "da_confermare" ? ". I Sì precompilati sono proposte: verifica gli esiti, indica il trasporto e inserisci l’addetto prima di confermare." : ".") + "</div>" : "")
    + "</div><button type='button' class='sa-x' data-hd-x aria-label='Chiudi'>✕</button></div>"
    + "<div class='hd-g2'><div><label>Fornitore</label><input type='text' data-k='fornitore' maxlength='300' value='" + esc(r.fornitore || "") + "'" + ro + "></div>"
    + "<div><label>Data ricevimento</label><input type='date' data-k='data_ricevimento' value='" + esc(r.data_ricevimento || oggi()) + "'" + ro + "></div></div>"
    + "<label>Tipo di merce in arrivo</label><textarea data-k='tipo_merce' maxlength='1000'" + ro + ">" + esc(r.tipo_merce || r.prodotto || "") + "</textarea>"
    + "<div class='hd-g2'><div><label>Lotto</label><input type='text' data-k='lotto' maxlength='200' value='" + esc(r.lotto || "") + "'" + ro + "></div>"
    + "<div><label>Riferimento fattura o DDT</label><input type='text' data-k='rif_documento' maxlength='300' value='" + esc(r.rif_documento || "") + "'" + ro + "></div></div>"
    + "<label>Condizioni di trasporto</label><select data-k='trasporto'" + ro + "><option value=''>— da indicare —</option>"
    + "<option value='refrigerato'" + (r.trasporto === "refrigerato" ? " selected" : "") + ">Refrigerato</option>"
    + "<option value='non_refrigerato'" + (r.trasporto === "non_refrigerato" ? " selected" : "") + ">Non refrigerato</option></select>"
    + "<table class='hd-ctl'><thead><tr><th>Tipo di controllo</th><th>Regolarità</th><th>Note in caso di irregolarità</th></tr></thead><tbody>"
    + CONTROLLI.map(([k, lab]) => { const x = c[k] || {}; return "<tr><td>" + esc(lab) + "</td><td>" + sn(k, x.v) + "</td><td><input type='text' data-nota='" + k
      + "' maxlength='500' placeholder='Nota se irregolare' value='" + esc(x.nota || "") + "'" + ro + " style='width:100%;box-sizing:border-box;font:inherit;border:1px solid var(--line);border-radius:6px;padding:4px 7px;background:var(--panel);color:var(--tx)'></td></tr>"; }).join("")
    + "</tbody></table>"
    + "<label>Regolarità documenti</label>" + sn("doc", r.doc_regolari === true ? "si" : r.doc_regolari === false ? "no" : null)
    + "<label>Provvedimenti adottati in caso di irregolarità</label><textarea data-k='provvedimenti' maxlength='2000'" + ro + ">" + esc(r.provvedimenti || "") + "</textarea>"
    + "<label for='hd-addetto'>Addetto al ricevimento</label><input id='hd-addetto' type='text' data-k='addetto' maxlength='200' value='" + esc(r.addetto || "") + "'" + ro + ">"
    + (scr && r.automatica ? "<label class='hd-conferma'><input type='checkbox' data-hd-verificata" + (r.stato === "compilata" ? " checked" : "") + "> Ho verificato gli esiti riportati nella scheda</label>" : "")
    + "<div style='display:flex;flex-wrap:wrap;gap:8px;margin-top:16px'>"
    + (scr ? btn("data-hd-salva", r.automatica && r.stato === "da_confermare" ? "Salva bozza" : "Salva", true) : "")
    + btn("data-hd-stampa", "🖨 Stampa")
    + (puoScrivere() && r.id && r.stato !== "annullata" ? btn("data-hd-elimina", r.automatica ? "Annulla scheda" : "Elimina", false, "color:var(--bad);border-color:var(--bad)") : "")
    + (puoScrivere() && r.stato === "annullata" ? btn("data-hd-ripristina", "Ripristina") : "")
    + "</div><div class='hd-msg' data-hd-msg></div>";
  const ov = apriOv(html), q = s => ov.querySelector(s), msg = q("[data-hd-msg]");
  const dillo = (t, ko) => { msg.textContent = t; msg.className = "hd-msg" + (ko ? " ko" : ""); };
  q("[data-hd-x]").onclick = () => chiudiOv(ov);
  ov.querySelectorAll("[data-sn] button").forEach(b => { b.onclick = () => {
    const g = b.parentNode, on = b.classList.contains("on");
    g.querySelectorAll("button").forEach(x => x.classList.remove("on"));
    if (!on) b.classList.add("on");
  }; });
  const valSn = k => { const b = ov.querySelector("[data-sn='" + k + "'] button.on"); return b ? b.dataset.v : null; };
  const leggi = () => {
    const v = k => { const e = q("[data-k='" + k + "']"); return e ? e.value : ""; };
    const ctl = {};
    CONTROLLI.forEach(([k]) => { ctl[k] = { v: valSn(k), nota: q("[data-nota='" + k + "']").value }; });
    const d = valSn("doc");
    return { prodotto: r.prodotto, fornitore: v("fornitore"), data_ricevimento: v("data_ricevimento"), tipo_merce: v("tipo_merce"), lotto: v("lotto"),
      rif_documento: v("rif_documento"), trasporto: v("trasporto") || null, controlli: ctl, doc_regolari: d == null ? null : d === "si",
      provvedimenti: v("provvedimenti"), addetto: v("addetto") };
  };
  const b = s => q(s), verifica = b("[data-hd-verificata]");
  if (verifica) verifica.onchange = () => { b("[data-hd-salva]").textContent = verifica.checked ? "Conferma e salva" : "Salva bozza"; };
  if (b("[data-hd-salva]")) b("[data-hd-salva]").onclick = function () {
    const dati = leggi(), conferma = verifica?.checked === true;
    if (conferma && (!dati.addetto.trim() || !dati.trasporto || dati.doc_regolari == null || Object.values(dati.controlli).some(c => !c.v))) {
      dillo("Per confermare, indica addetto, trasporto e l’esito di tutti i controlli.", true);
      return;
    }
    this.disabled = true; dillo("salvo…");
    api(API, { azione: "ricevimento-salva", id: r.id || undefined, ...dati, conferma })
      .then(j => { r.id = j.id; dillo("✓ salvata"); chiudiOv(ov); if (fatto) fatto(); })
      .catch(e => { this.disabled = false; dillo("non salvata: " + e.message, true); });
  };
  b("[data-hd-stampa]").onclick = () => stampaRicevimenti([r.id ? r : { ...r, ...(scr ? leggi() : {}), stato: "da_confermare" }], locale);
  if (b("[data-hd-elimina]")) b("[data-hd-elimina]").onclick = function () {
    if (!confirm(r.automatica ? "Annullare la scheda? Resta nel registro come annullata e non viene ricreata." : "Eliminare la scheda?")) return;
    this.disabled = true;
    api(API, { azione: "ricevimento-elimina", id: r.id }).then(() => { chiudiOv(ov); if (fatto) fatto(); })
      .catch(e => { this.disabled = false; dillo("non riuscito: " + e.message, true); });
  };
  if (b("[data-hd-ripristina]")) b("[data-hd-ripristina]").onclick = function () {
    this.disabled = true;
    api(API, { azione: "ricevimento-ripristina", id: r.id }).then(() => { chiudiOv(ov); if (fatto) fatto(); })
      .catch(e => { this.disabled = false; dillo("non riuscito: " + e.message, true); });
  };
}

/* righe dell'elenco, uguali nella scheda articolo e in Documentazione */
function righeRic(lista, conProdotto) {
  if (!lista.length) return "<div class='p' style='padding:14px 4px'>Nessuna scheda di ricevimento.</div>";
  return "<div class='tw'><table class='hd-t rsp'><thead><tr>" + (conProdotto ? "<th data-lab='Prodotto'>Prodotto</th>" : "") + "<th>Data</th><th data-lab='Fornitore'>Fornitore</th><th>Lotto</th><th>Fattura / DDT</th><th>Stato</th></tr></thead><tbody>"
    + lista.map(r => "<tr data-hd-apri='" + r.id + "'>" + (conProdotto ? "<td data-lab='Prodotto'><b>" + esc(r.prodotto) + "</b></td>" : "")
      + "<td data-lab='Data' style='white-space:nowrap'>" + esc(dIT(r.data_ricevimento)) + "</td>"
      + "<td data-lab='Fornitore'>" + esc(r.fornitore) + "</td><td data-lab='Lotto'><code>" + esc(r.lotto || "—") + "</code></td>"
      + "<td data-lab='Fattura / DDT'>" + esc(r.rif_documento || "—") + "</td><td data-lab='Stato'>" + pill(r.stato) + (r.automatica ? " <span style='color:var(--tx3);font-size:12.5px'>" + (r.consegna_id ? "dalla consegna" : "dalla fattura") + "</span>" : "") + "</td></tr>").join("")
    + "</tbody></table></div>";
}

/* ---------------------------------------------------------------- 1. dalla scheda di un articolo */
/* x = l'articolo di Articoli (x.nome, x.descForn = { fornitore: [descrizioni] }). Le schede si cercano per le descrizioni di fattura dell'articolo e per il nome. */
function nomiDi(x) {
  const s = new Set([x.nome]);
  for (const ds of Object.values(x.descForn || {})) for (const d of ds) s.add(d);
  return [...s].filter(Boolean).slice(0, 60);
}
function apriDaArticolo(x) {
  if (!puoLeggere()) return;
  stile();
  const nomi = nomiDi(x), forn0 = Object.keys(x.descForn || {})[0] || (x.fornitori && x.fornitori[0]) || "";
  const ov = apriOv("<div class='sa-h'><div class='sa-h-t'><div class='sd'>HACCP · Schede ricevimento materie prime</div><div class='sa-nome'>" + esc(x.nome) + "</div></div>"
    + "<button type='button' class='sa-x' data-hd-x aria-label='Chiudi'>✕</button></div><div data-hd-corpo><div class='p' style='padding:14px'>Carico…</div></div>");
  ov.querySelector("[data-hd-x]").onclick = () => chiudiOv(ov);
  const corpo = ov.querySelector("[data-hd-corpo]");
  let locale = "meduza", lista = [];
  const disegna = () => {
    corpo.innerHTML = "<div style='display:flex;flex-wrap:wrap;gap:8px;margin:12px 0'>"
      + (puoScrivere() ? btn("data-hd-nuova", "+ Nuova scheda", true) : "") + (lista.length ? btn("data-hd-tutte", "🖨 Stampa tutte (" + lista.length + ")") : "") + "</div>"
      + righeRic(lista, false);
    const n = corpo.querySelector("[data-hd-nuova]");
    if (n) n.onclick = () => formRicevimento({ prodotto: x.descForn && x.descForn[forn0] && x.descForn[forn0][0] || x.nome, fornitore: forn0, data_ricevimento: oggi(), stato: "da_confermare" }, locale, carica);
    const t = corpo.querySelector("[data-hd-tutte]");
    if (t) t.onclick = () => stampaRicevimenti(lista, locale);
    corpo.querySelectorAll("[data-hd-apri]").forEach(tr => { tr.onclick = () => { const r = lista.find(z => z.id === Number(tr.dataset.hdApri)); if (r) formRicevimento(r, locale, carica); }; });
  };
  const carica = () => leggiRic(qNomi(nomi)).then(j => {
    locale = j.locale || locale; lista = j.ricevimenti || [];
    if (j.schema_ok === false) { corpo.innerHTML = "<div class='p' style='padding:14px'>Le schede di ricevimento non sono ancora attive su questo database.</div>"; return; }
    disegna();
  }).catch(e => { corpo.innerHTML = "<div class='p' style='padding:14px;color:var(--bad)'>Non caricate: " + esc(e.message) + "</div>"; });
  carica();
}
window.MEDUZA_RICEVIMENTO = { puo: puoLeggere, apri: apriDaArticolo };

/* ---------------------------------------------------------------- 2. la Documentazione dentro HACCP */
const D = { tab: "ricevimento", stato: "", q: "", ric: null, doc: null, locale: "meduza", errore: null, schema: true };
const N_ROD = 10, POST_STR = ["A", "B", "C", "D", "E", "F"], N_LAMP = 10;
function foglioVuoto() {
  return { roditori: Array.from({ length: N_ROD }, (_, i) => ({ n: String(i + 1), tipo: "", esito: "", note: "" })),
    striscianti: POST_STR.map(p => ({ n: p, tipo: "", esito: "", note: "" })),
    lampade: Array.from({ length: N_LAMP }, (_, i) => ({ n: String(i + 1), esito: "" })), operatore: "" };
}
function normFoglio(d) {
  const v = foglioVuoto(), x = d || {};
  for (const k of ["roditori", "striscianti", "lampade"]) if (Array.isArray(x[k])) v[k] = v[k].map((r, i) => Object.assign(r, x[k][i] || {}));
  v.operatore = x.operatore || "";
  return v;
}
/* I valori proposti non diventano esiti nella rintracciabilità, neppure in stampa. */
const esitoRic = r => {
  if (r.stato === "annullata") return "Annullata";
  if (r.stato !== "compilata") return "Da confermare";
  const vs = CONTROLLI.map(([k]) => r.controlli?.[k]?.v);
  return vs.includes("no") || r.doc_regolari === false ? "Non conforme" : vs.every(Boolean) ? "Conforme" : "Da compilare";
};
/* la rintracciabilità si ricava dalle schede di ricevimento: una riga per arrivo */
function foglioRintracciabilita(lista, locale) {
  return "<div class='pag'>" + testata(locale, "SCHEDA RINTRACCIABILITÀ PRODOTTI")
    + "<table><thead><tr><th>DATA</th><th>FORNITORE</th><th>MATERIA PRIMA<br>LOTTO</th><th>REGOLARITA'<br>DOCUMENTI*</th><th>CONTROLLO</th><th>RIFERIMENTO<br>FATTURA O DDT</th></tr></thead><tbody>"
    + lista.map(r => { const doc = r.stato === "compilata" ? r.doc_regolari : null;
      return "<tr><td>" + esc(dIT(r.data_ricevimento)) + "</td><td>" + esc(r.fornitore) + "</td><td>" + esc(r.prodotto) + (r.lotto ? "<br><i>lotto " + esc(r.lotto) + "</i>" : "") + "</td>"
        + "<td style='white-space:nowrap'>SI " + box(doc === true) + " NO " + box(doc === false) + "</td>"
        + "<td>" + esc(esitoRic(r).toUpperCase()) + "</td><td>" + esc(r.rif_documento || "") + "</td></tr>"; }).join("")
    + "</tbody></table><div style='font-size:10px;margin-top:6px'>* Regolarità dei documenti di accompagnamento (fattura, DDT, etichettatura).</div></div>";
}
function foglioInfestanti(doc, locale) {
  const d = normFoglio(doc.dati), dd = esc(dIT(doc.data));
  const tipoStr = t => TIPI_STRISC.map(([k, l]) => box(t === k) + " " + esc(l)).join("<br>");
  return "<div class='pag'>" + testata(locale, "SCHEDA CONTROLLO INFESTANTI")
    + "<div class='tit' style='background:#666'>MONITORAGGIO TRAPPOLE RODITORI</div>"
    + "<table><thead><tr><th>TRAPPOLA POSTAZIONE N°</th><th>TIPO DI TRAPPOLA</th><th>DATA VERIFICA</th><th>ESITO VERIFICA*</th><th>NOTE</th></tr></thead><tbody>"
    + d.roditori.map(r => "<tr><td style='text-align:center'>" + esc(r.n) + "</td><td>" + esc(r.tipo) + "</td><td>" + dd + "</td><td>" + esc(r.esito) + "</td><td>" + esc(r.note) + "</td></tr>").join("")
    + "</tbody></table><div class='tit' style='background:#666'>MONITORAGGIO TRAPPOLE INSETTI STRISCIANTI</div>"
    + "<table><thead><tr><th>TRAPPOLA POSTAZIONE N°</th><th>TIPO DI TRAPPOLA</th><th>DATA VERIFICA</th><th>ESITO VERIFICA* (Specie e N°)</th><th>NOTE</th></tr></thead><tbody>"
    + d.striscianti.map(r => "<tr><td style='text-align:center'>" + esc(r.n) + "</td><td style='font-size:11px'>" + tipoStr(r.tipo) + "</td><td>" + dd + "</td><td>" + esc(r.esito).replace(/\n/g, "<br>") + "</td><td>" + esc(r.note) + "</td></tr>").join("")
    + "</tbody></table><div class='tit' style='background:#666'>MONITORAGGIO LAMPADE CATTURA INSETTI VOLANTI</div><table><tbody>"
    + [0, 3, 6, 9].map(i => "<tr>" + d.lampade.slice(i, i + 3).map(l => "<td style='width:33%'><b>LAMPADA " + esc(l.n) + "</b><br>Specie e N°: " + esc(l.esito).replace(/\n/g, "<br>") + "</td>").join("") + "</tr>").join("")
    + "</tbody></table><div style='font-size:10px;margin-top:6px'>* Esito verifica: indicare specie e numero di individui catturati (0 = nessuna cattura).</div>"
    + "<div class='firma'>Data verifica: <b>" + dd + "</b> &nbsp; · &nbsp; Operatore: <b>" + esc(d.operatore) + "</b> ______________________</div></div>";
}
function formInfestanti(doc, fatto) {
  const scr = puoScrivere(), ro = scr ? "" : " disabled", d = normFoglio(doc.dati);
  const PH = { tipo: "Tipo di trappola", esito: "Esito", note: "Note" };
  const inp = (sez, i, k, v, ph) => "<input type='text' data-s='" + sez + "' data-i='" + i + "' data-c='" + k + "' maxlength='300' placeholder='" + esc(ph || PH[k] || "") + "' value='" + esc(v) + "'" + ro + ">";
  const html = "<div class='sa-h'><div class='sa-h-t'><div class='sd'>HACCP · Documentazione</div><div class='sa-nome'>Scheda controllo infestanti</div></div>"
    + "<button type='button' class='sa-x' data-hd-x aria-label='Chiudi'>✕</button></div>"
    + "<div class='hd-g2'><div><label>Data verifica</label><input type='date' data-k='data' value='" + esc(doc.data || oggi()) + "'" + ro + "></div>"
    + "<div><label>Operatore</label><input type='text' data-k='operatore' maxlength='200' value='" + esc(d.operatore) + "'" + ro + "></div></div>"
    + "<div class='sh' style='margin-top:14px;font-size:15px'>Trappole roditori</div><div class='tw'><table class='hd-t hd-inf'><thead><tr><th>N°</th><th>Tipo di trappola</th><th>Esito</th><th>Note</th></tr></thead><tbody>"
    + d.roditori.map((r, i) => "<tr><td>" + esc(r.n) + "</td><td>" + inp("roditori", i, "tipo", r.tipo) + "</td><td>" + inp("roditori", i, "esito", r.esito) + "</td><td>" + inp("roditori", i, "note", r.note) + "</td></tr>").join("")
    + "</tbody></table></div><div class='sh' style='margin-top:14px;font-size:15px'>Trappole insetti striscianti</div><div class='tw'><table class='hd-t hd-inf'><thead><tr><th>Post.</th><th>Tipo</th><th>Specie e N°</th><th>Note</th></tr></thead><tbody>"
    + d.striscianti.map((r, i) => "<tr><td>" + esc(r.n) + "</td><td><select data-s='striscianti' data-i='" + i + "' data-c='tipo'" + ro + " style='font:inherit;font-size:13.5px;border:1px solid var(--line);border-radius:6px;padding:4px;background:var(--panel);color:var(--tx)'><option value=''>—</option>"
      + TIPI_STRISC.map(([k, l]) => "<option value='" + k + "'" + (r.tipo === k ? " selected" : "") + ">" + esc(l) + "</option>").join("") + "</select></td><td>"
      + inp("striscianti", i, "esito", r.esito, "Specie e N°") + "</td><td>" + inp("striscianti", i, "note", r.note) + "</td></tr>").join("")
    + "</tbody></table></div><div class='sh' style='margin-top:14px;font-size:15px'>Lampade cattura insetti volanti</div><div class='tw'><table class='hd-t hd-inf'><tbody>"
    + d.lampade.map((l, i) => "<tr class='hd-lamp'><td style='width:110px'>Lampada " + esc(l.n) + "</td><td>" + inp("lampade", i, "esito", l.esito, "Esito verifica") + "</td></tr>").join("")
    + "</tbody></table></div><div style='display:flex;flex-wrap:wrap;gap:8px;margin-top:16px'>"
    + (scr ? btn("data-hd-salva", "Salva", true) : "") + btn("data-hd-stampa", "🖨 Stampa")
    + (scr && doc.id ? btn("data-hd-elimina", "Elimina", false, "color:var(--bad);border-color:var(--bad)") : "") + "</div><div class='hd-msg' data-hd-msg></div>";
  const ov = apriOv(html), q = s => ov.querySelector(s), msg = q("[data-hd-msg]");
  const dillo = (t, ko) => { msg.textContent = t; msg.className = "hd-msg" + (ko ? " ko" : ""); };
  q("[data-hd-x]").onclick = () => chiudiOv(ov);
  const leggi = () => {
    const x = normFoglio(d);
    ov.querySelectorAll("[data-s]").forEach(e => { x[e.dataset.s][Number(e.dataset.i)][e.dataset.c] = e.value; });
    x.operatore = q("[data-k='operatore']").value;
    return { data: q("[data-k='data']").value, dati: x };
  };
  if (q("[data-hd-salva]")) q("[data-hd-salva]").onclick = function () {
    this.disabled = true; dillo("salvo…");
    const v = leggi();
    api(API, { azione: "documento-salva", tipo: "infestanti", id: doc.id || undefined, data: v.data, dati: v.dati })
      .then(() => { chiudiOv(ov); if (fatto) fatto(); }).catch(e => { this.disabled = false; dillo("non salvato: " + e.message, true); });
  };
  q("[data-hd-stampa]").onclick = () => { const v = leggi(); finestraStampa("Scheda controllo infestanti", foglioInfestanti({ data: v.data, dati: v.dati }, D.locale)); };
  if (q("[data-hd-elimina]")) q("[data-hd-elimina]").onclick = function () {
    if (!confirm("Eliminare il foglio del " + dIT(doc.data) + "?")) return;
    this.disabled = true;
    api(API, { azione: "documento-elimina", id: doc.id }).then(() => { chiudiOv(ov); if (fatto) fatto(); })
      .catch(e => { this.disabled = false; dillo("non riuscito: " + e.message, true); });
  };
}

function filtrati() {
  const q = D.q.trim().toLowerCase();
  return (D.ric || []).filter(r => !q || (r.prodotto + " " + r.fornitore + " " + (r.lotto || "")).toLowerCase().includes(q));
}
function htmlDoc() {
  let h = "<div class='hd-tab'>" + [["ricevimento", "📋 Ricevimento materie prime"], ["rintracciabilita", "🔗 Rintracciabilità prodotti"], ["infestanti", "🪤 Controllo infestanti"]]
    .map(([k, l]) => "<button type='button' data-hd-tab='" + k + "'" + (D.tab === k ? " class='on'" : "") + ">" + l + "</button>").join("") + "</div>";
  if (D.errore) return h + "<div class='p' style='color:var(--bad)'>Non caricato: " + esc(D.errore) + "</div>";
  if (!D.schema) return h + "<div class='p'>La documentazione non è ancora attiva su questo database.</div>";
  if (D.tab === "infestanti") {
    if (!D.doc) return h + "<div class='p'>Carico…</div>";
    h += "<div class='sd'>Un foglio per ogni giro di verifica: trappole roditori, trappole per insetti striscianti, lampade per insetti volanti.</div>"
      + "<div style='display:flex;gap:8px;margin:10px 0'>" + (puoScrivere() ? btn("data-hd-inf-nuovo", "+ Nuovo foglio", true) : "") + "</div>";
    if (!D.doc.length) return h + "<div class='p' style='padding:14px 4px'>Nessun foglio compilato.</div>";
    return h + "<div class='tw'><table class='hd-t'><thead><tr><th>Data verifica</th><th>Operatore</th><th></th></tr></thead><tbody>"
      + D.doc.map(d => "<tr data-hd-inf='" + d.id + "' style='cursor:pointer'><td>" + esc(dIT(d.data)) + "</td><td>" + esc((d.dati && d.dati.operatore) || "—")
        + "</td><td>" + btn("data-hd-inf-st='" + d.id + "'", "🖨 Stampa") + "</td></tr>").join("") + "</tbody></table></div>";
  }
  if (!D.ric) return h + "<div class='p'>Carico…</div>";
  const nDa = D.ric.filter(r => r.stato === "da_confermare").length, lista = filtrati();
  h += "<div class='card' style='display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end'><div style='flex:1;min-width:180px'><label style='font-size:13.5px;color:var(--tx2)'>Cerca</label><br>"
    + "<input type='text' data-hd-q placeholder='prodotto, fornitore o lotto' value='" + esc(D.q) + "' style='width:100%;box-sizing:border-box;font:inherit;border:1px solid var(--line);border-radius:6px;padding:5px 8px;background:var(--panel);color:var(--tx)'></div>"
    + "<div><label style='font-size:13.5px;color:var(--tx2)'>Stato</label><br><select data-hd-stato style='font:inherit;border:1px solid var(--line);border-radius:6px;padding:5px 8px;background:var(--panel);color:var(--tx)'>"
    + [["", "Tutte"], ["da_confermare", "Da confermare"], ["compilata", "Compilate"], ["annullata", "Annullate"]].map(([k, l]) => "<option value='" + k + "'" + (D.stato === k ? " selected" : "") + ">" + l + "</option>").join("") + "</select></div>"
    + btn("data-hd-stampa-tutte" + (lista.length ? "" : " disabled") + " title='" + (D.tab === "rintracciabilita" ? "Un foglio con le righe in elenco" : "Una scheda per ogni riga in elenco") + "'", "🖨 Stampa (" + lista.length + ")") + "</div>";
  if (D.tab === "ricevimento") {
    h += "<div class='sd'>Una scheda per prodotto a ogni consegna registrata in Ordini. I controlli partono da Sì, ma restano da verificare; il nome dell’addetto si inserisce a mano. "
      + "Una scheda nuova a mano si crea dalla scheda del prodotto in Articoli (📋 Ricevimento)." + (nDa ? " <b style='color:var(--warn,#d29922)'>" + nDa + " da confermare.</b>" : "") + "</div>";
    return h + righeRic(lista, true);
  }
  h += "<div class='sd'>Ricavata dalle schede di ricevimento del periodo: data, fornitore, materia prima e lotto, regolarità dei documenti, esito dei controlli, fattura o DDT.</div>";
  return h + "<div class='tw'><table class='hd-t rsp'><thead><tr><th data-lab='Prodotto'>Materia prima · lotto</th><th>Data</th><th data-lab='Fornitore'>Fornitore</th><th>Documenti</th><th>Controllo</th><th>Fattura / DDT</th></tr></thead><tbody>"
    + lista.map(r => { const doc = r.stato === "compilata" ? r.doc_regolari : null, esito = esitoRic(r);
      return "<tr data-hd-apri='" + r.id + "'><td data-lab='Prodotto'><b>" + esc(r.prodotto) + "</b>" + (r.lotto ? " · <code>" + esc(r.lotto) + "</code>" : "") + "</td>"
        + "<td data-lab='Data'>" + esc(dIT(r.data_ricevimento)) + "</td><td data-lab='Fornitore'>" + esc(r.fornitore) + "</td>"
        + "<td data-lab='Documenti'>" + (doc === true ? "Sì" : doc === false ? "<b style='color:var(--bad)'>No</b>" : "—") + "</td>"
        + "<td data-lab='Controllo'>" + (esito === "Non conforme" ? "<b style='color:var(--bad)'>Non conforme</b>" : esc(esito)) + "</td><td data-lab='Fattura / DDT'>" + esc(r.rif_documento || "—") + "</td></tr>"; }).join("")
    + "</tbody></table></div>";
}
function caricaDoc(el, range) {
  const ric = () => leggiRic((D.stato ? "&stato=" + D.stato : "") + (range && range.dal ? "&dal=" + range.dal : "") + (range && range.al ? "&al=" + range.al : ""))
    .then(j => { D.locale = j.locale || D.locale; D.schema = j.schema_ok !== false; D.ric = j.ricevimenti || []; });
  const doc = () => api(API + "?cosa=documenti&tipo=infestanti").then(j => { D.locale = j.locale || D.locale; D.schema = j.schema_ok !== false; D.doc = j.documenti || []; });
  D.errore = null;
  return (D.tab === "infestanti" ? doc() : ric()).catch(e => { D.errore = e.message; }).then(() => disegnaDoc(el, range));
}
function disegnaDoc(el, range) {
  if (!el.isConnected) return;
  stile();
  el.innerHTML = htmlDoc();
  const ricarica = () => caricaDoc(el, range);
  el.querySelectorAll("[data-hd-tab]").forEach(b => { b.onclick = () => { D.tab = b.dataset.hdTab; disegnaDoc(el, range); ricarica(); }; });
  const qi = el.querySelector("[data-hd-q]");
  if (qi) qi.oninput = () => { D.q = qi.value; const pos = qi.selectionStart; disegnaDoc(el, range); const n = el.querySelector("[data-hd-q]"); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} } };
  const si = el.querySelector("[data-hd-stato]");
  if (si) si.onchange = () => { D.stato = si.value; D.ric = null; disegnaDoc(el, range); ricarica(); };
  const st = el.querySelector("[data-hd-stampa-tutte]");
  if (st) st.onclick = () => { const l = filtrati(); if (D.tab === "rintracciabilita") finestraStampa("Scheda rintracciabilità prodotti", foglioRintracciabilita(l, D.locale)); else stampaRicevimenti(l, D.locale); };
  el.querySelectorAll("[data-hd-apri]").forEach(tr => { tr.onclick = () => { const r = (D.ric || []).find(z => z.id === Number(tr.dataset.hdApri)); if (r) formRicevimento(r, D.locale, ricarica); }; });
  const nf = el.querySelector("[data-hd-inf-nuovo]");
  if (nf) nf.onclick = () => formInfestanti({ data: oggi(), dati: (D.doc && D.doc[0] ? (() => { const x = normFoglio(D.doc[0].dati);
    /* il foglio nuovo riprende i tipi di trappola dell'ultimo, non gli esiti */
    x.roditori.forEach(r => { r.esito = ""; r.note = ""; }); x.striscianti.forEach(r => { r.esito = ""; r.note = ""; }); x.lampade.forEach(l => { l.esito = ""; }); return x; })() : foglioVuoto()) }, ricarica);
  el.querySelectorAll("[data-hd-inf]").forEach(tr => { tr.onclick = e => { if (e.target.closest("[data-hd-inf-st]")) return; const d = D.doc.find(z => z.id === Number(tr.dataset.hdInf)); if (d) formInfestanti(d, ricarica); }; });
  el.querySelectorAll("[data-hd-inf-st]").forEach(b => { b.onclick = e => { e.stopPropagation(); const d = D.doc.find(z => z.id === Number(b.dataset.hdInfSt)); if (d) finestraStampa("Scheda controllo infestanti", foglioInfestanti(d, D.locale)); }; });
}
/* render(el, {dal, al}): disegna la Documentazione dentro `el` e carica i dati */
window.MEDUZA_HACCP_DOC = { render: (el, range) => { if (!el) return; D.ric = D.tab === "infestanti" ? D.ric : null; disegnaDoc(el, range); caricaDoc(el, range); } };
})();
