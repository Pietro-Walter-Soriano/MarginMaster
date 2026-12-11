/* MEDUZA — ORDINI DI SERVIZIO (D-243, Walter 13/11).
 *
 * «Una sezione dove inserire i menu delle feste contrattualizzate: la cucina viene a conoscenza di cosa il cliente ha scelto attraverso l'ordine di servizio. Qui
 * il numero di persone e un campo note. Una sezione visibile solo al livello 1 con il costo a persona, il numero dei partecipanti, gli extra rispetto al
 * contratto e il totale. Quante feste sono state fatte, quante persone, la somma incassata per ogni festa, il totale e lo scontrino medio. Dal Food cost, gli
 * articoli e le quantita' per la festa, aggiungendo il numero delle persone: una lista della spesa da confermare con dei flag, e il totale speso in materia prima.»
 *
 * UNA PAGINA, TRE LETTORI.
 *   - La CUCINA (permesso «servizio»): l'elenco delle feste e, aperta una, il menu, le persone e le note. Mai un prezzo.
 *   - Chi COMPILA («servizio_modifica»): scrive e cambia gli ordini.
 *   - Chi fa la SPESA («servizio_spesa», dipende dal Food cost): genera la lista dalle distinte, vede quanto costa, spunta cio' che e' stato comprato.
 *   - Il LIVELLO 1: in piu' il costo a persona, gli extra, il totale e i numeri delle feste svolte. Il server NON manda questi campi a nessun altro: qui si
 *     nascondono soltanto, ma non sono nemmeno arrivati.
 *
 * D-260 (Walter, 16/11): STAMPA del foglio di servizio (data, persone, menu, note: mai un costo, neppure per chi li vede in pagina); FOOD COST dell'intera festa
 * (lista + extra) con il campo EXTRA scritto a mano; QUANTITA' della lista modificabile (il costo la segue); la lista va agli ORDINI del centro «Feste private»;
 * e un CRUSCOTTO delle feste per il livello 1: prima i numeri principali, poi cliccando si approfondisce.
 *
 * Le regole (validazione, conti, statistiche) stanno in src/ordini_servizio.js, le stesse del server. La lista della spesa si calcola qui con i conti del Food
 * cost (window.MEDUZA_FOODCOST.fabbisogno): una festa costa quanto dicono le distinte, non un calcolo parallelo.
 */
(function () {
"use strict";
const M = window.MEDUZA;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const SV = window.MEDUZA_SERVIZIO;
const API = "/api/ordini_servizio";
const economiaSeparata = () => window.MEDUZA_SESSIONE?.locale === "meduza" || dati().economia_separata === true;
const el = id => document.getElementById(id);
const eur2 = v => M.eur(v, 2);
const titoloSpesa = "<span aria-hidden='true'>🛒</span> Spesa materie prime";
const numDa = s => { const t = String(s == null ? "" : s).trim().replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."); return t !== "" && isFinite(t) ? Number(t) : NaN; };
const intDa = s => { const t = String(s == null ? "" : s).trim(); return /^\d+$/.test(t) ? Number(t) : NaN; };
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const inCampo = n => (n == null || !isFinite(n) ? "" : String(Math.round(n * 1000) / 1000).replace(".", ","));
const qRicetta = n => n > 0 ? (n < 0.001 ? "<0,001" : inCampo(n)) : "";
const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const dIT = s => (s ? M.dIT(s) : "");
const giornoDi = iso => { try { return new Date(iso + "T12:00:00").toLocaleDateString("it-IT", { weekday: "long" }); } catch (e) { return ""; } };
const UM_TXT = { PORZ: "persone", KG: "kg", LT: "lt", PZ: "pz" };
const UNITA_MENU = { PORZ: "porzioni", KG: "kg", LT: "l", PZ: "pz" };
const quotaMenu = r => r.pax ? "PAX " + r.pax + " · una porzione ogni " + r.pax + " persone" : (r.um || "PORZ") === "PORZ" ? inCampo(r.q) + " × porzione a persona" : inCampo(r.q) + " " + UM_TXT[r.um] + " a persona";

const S = {
  srv: { dati: null, errore: null, caricando: false },
  ui: { filtro: "tutte", cerca: "", sel: null, form: null, msg: null, occupato: false, anno: null, statAperto: true, spesa: null, esito: null, problemi: null, generando: false, vista: "feste", dettaglio: null, extra: null, ingAperti: new Set() },
};
Object.assign(S.ui, { spesaAperta: false, stampaAperta: false, selezione: new Set(), erroreSpesa: null, firmaSpesa: null, menuChiusi: new Set() });
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.servizio = () => { S.ui.cerca = ""; };

/* ------------------------------------------------------------------ dati */
const dati = () => S.srv.dati || { schema_ok: true, puo: {}, ordini: [] };
const ordini = () => dati().ordini || [];
const schemaOk = () => dati().schema_ok !== false;
/* i permessi li decide il server (`puo` nella risposta); prima della risposta valgono quelli della sessione */
const puo = k => { if (k === "economia" && economiaSeparata()) return false; const d = S.srv.dati; if (d && d.puo && k in d.puo) return !!d.puo[k]; return k === "modifica" ? !!M.puo("servizio_modifica") : k === "spesa" ? !!M.puo("servizio_spesa") : k === "economia" ? !!M.puo("accessi") : k === "cliente" ? !!(M.puo("servizio_cliente") || M.puo("accessi")) : k === "allestimento" ? !!(M.puo("servizio_allestimento") || M.puo("accessi")) : false; };
const ordineDi = id => ordini().find(o => o.id === id) || null;

function api(url, metodo, corpo) {
  const opt = { method: metodo, credentials: "same-origin", headers: { Accept: "application/json" } };
  if (corpo) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(corpo); }
  return fetch(url, opt).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => { if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status); return j; });
  });
}
function prendi(j) {
  S.srv.dati = { schema_ok: j.schema_ok !== false, puo: j.puo || {}, ordini: j.ordini || [], economia_separata: j.economia_separata === true };
  if (j.spesa) S.ui.spesa = j.spesa;
}
function carica(id) {
  S.srv.caricando = true;
  return api(API + (id ? "?id=" + id : ""), "GET").then(j => { prendi(j); S.srv.errore = null; })
    .catch(e => { S.srv.errore = e.message || String(e); })
    .then(() => { S.srv.caricando = false; ridisegna(); });
}
function posta(corpo) { return api(API, "POST", corpo).then(j => { prendi(j); return j; }); }

/* ------------------------------------------------------------------ l'elenco */
/* 19/11 (Walter): le schede dell'elenco sono «tutte - svolte - da svolgere». Le annullate non hanno una scheda: si vedono solo in «tutte». */
const FILTRI = [["tutte", "Tutte"], ["svolte", "Svolte"], ["programma", "Da svolgere"], ["annullate", "Annullate"]];
const dellFiltro = (o, f) => (f === "tutte" && o.stato !== "annullata") || (f === "programma" && o.stato === "confermata") || (f === "svolte" && o.stato === "svolta") || (f === "annullate" && o.stato === "annullata");
function filtrati() {
  const U = S.ui, q = piega(U.cerca).split(/\s+/).filter(Boolean);
  const l = ordini().filter(o => dellFiltro(o, U.filtro) && q.every(w => piega([o.titolo, o.cliente, o.nota, SV.menuTesto(o.menu, o.sala)].join(" ")).indexOf(w) >= 0));
  /* in programma: la piu' vicina per prima; le altre: la piu' recente */
  return l.sort((a, b) => (U.filtro === "programma" ? (a.data < b.data ? -1 : a.data > b.data ? 1 : a.id - b.id) : (a.data < b.data ? 1 : a.data > b.data ? -1 : b.id - a.id)));
}
const pillStato = o => {
  if (o.stato === "svolta") return "<span class='pill g'>Svolta</span>";
  if (o.stato === "annullata") return "<span class='pill a'>Annullata</span>";
  return o.data < oggi() ? "<span class='pill m' title='La data è passata: segnala la festa come svolta o annullata'>Da definire</span>" : "<span class='pill sv-l'>Confermata</span>";
};
const personeTxt = o => {
  const e = SV.economia(o);
  return "<b>" + M.num(o.ospiti, 0) + "</b>" + (o.ospiti !== o.ospiti_contratto ? " <span class='p sm'>(contratto " + M.num(o.ospiti_contratto, 0) + ")</span>" : "")
    + (e.extra > 0 ? " <span class='pill m'>+" + M.num(e.extra, 0) + " extra</span>" : "");
};
/* la spesa di materia prima nell'elenco: food cost della festa (lista + extra) e quanto e' gia' stato comprato */
function celladSpesa(o) {
  const fc = SV.foodCost(Object.assign({}, o, { lista_tot: o.lista_tot || 0, extra_tot: o.extra_tot || 0 }));
  if (!o.n_righe && !fc.extra) return "<span class='fl'>—</span>";
  return "<b>" + eur2(fc.tot) + "</b> <span class='p sm'>food cost" + (fc.extra ? " (extra " + eur2(fc.extra) + ")" : "") + "</span>"
    + (o.n_confermate ? "<div class='p sm'>comprato " + eur2(o.speso) + " · " + o.n_confermate + "/" + o.n_righe + " righe</div>" : "<div class='p sm'>niente ancora confermato</div>");
}
function elencoHtml() {
  const U = S.ui, tutti = ordini(), l = filtrati(), spesa = puo("spesa"), eco = puo("economia");
  const soldiSpesa = spesa && !economiaSeparata(), conta = f => tutti.filter(o => dellFiltro(o, f)).length;
  let h = "<div class='card ft-filtri'><div class='ft-barra'><input type='search' id='sv-q' placeholder='Cerca una festa, un cliente o un piatto…' autocomplete='off' value='" + escA(U.cerca) + "'></div>"
    + "<div class='sv-tabs'>" + FILTRI.map(([k, n]) => "<button type='button' class='sa-btn" + (U.filtro === k ? " on" : "") + "' data-sv='filtro' data-k='" + k + "'>" + esc(n) + " (" + conta(k) + ")</button>").join(" ") + "</div></div>";
  h += "<div class='card ft-card'><div class='tw'><table class='rsp tal'><thead><tr><th>Data</th><th>Festa</th><th>Persone</th>"
    + (eco ? "<th>Costo a persona</th><th>Totale</th>" : "") + (soldiSpesa ? "<th>Spesa materia prima</th>" : "") + "<th>Stato</th><th></th></tr></thead><tbody>"
    + l.map(o => {
      const e = SV.economia(o);
      return "<tr class='sv-r' data-sv='apri' data-id='" + o.id + "'><td data-lab='Data'><b>" + esc(dIT(o.data)) + "</b><div class='p sm'>" + esc(giornoDi(o.data)) + "</div></td>"
        + "<td data-lab='Festa'><b>" + esc(o.titolo) + "</b>" + (o.cliente ? "<div class='p sm'>" + esc(o.cliente) + "</div>" : "") + "</td>"
        + "<td data-lab='Persone'>" + personeTxt(o) + "</td>"
        + (eco ? "<td data-lab='Costo a persona'>" + (e.prezzo != null ? eur2(e.prezzo) : "<span class='fl'>—</span>") + "</td><td data-lab='Totale'>" + (e.totale != null ? "<b>" + eur2(e.totale) + "</b>" : "<span class='fl'>—</span>") + "</td>" : "")
        + (soldiSpesa ? "<td data-lab='Spesa materia prima'>" + celladSpesa(o) + "</td>" : "")
        + "<td data-lab='Stato'>" + pillStato(o) + "</td>"
        + "<td><button type='button' class='btn pv-mini' data-sv='apri' data-id='" + o.id + "'>Apri</button></td></tr>";
    }).join("")
    + (l.length ? "" : "<tr><td colspan='" + (5 + (eco ? 2 : 0) + (soldiSpesa ? 1 : 0)) + "' class='p'>" + (tutti.length ? "Nessuna festa corrisponde ai filtri." : "Nessun ordine di servizio ancora.") + "</td></tr>")
    + "</tbody></table></div></div>";
  return h;
}

/* ------------------------------------------------------------------ i numeri delle feste (solo livello 1) */
/* IL CRUSCOTTO DELLE FESTE PRIVATE (D-260, Walter 16/11). Solo livello 1. Prima le CASELLE con i numeri principali (feste, persone, incassato, scontrino medio, food cost,
   quanto resta, extra); cliccandone una si APRE il dettaglio di quel numero (le feste che lo compongono, i mesi, gli extra). Il periodo e' l'anno scelto in alto a destra
   del cruscotto, non la barra del periodo dell'app: una festa si guarda a stagione, e le feste svolte sono poche. Le feste non svolte non contano. */
const CASELLE = [["feste", "Feste fatte"], ["persone", "Persone"], ["incasso", "Incassato"], ["scontrino", "Scontrino medio"], ["fc", "Food cost"], ["resta", "Margine sulla materia prima"], ["extra", "Extra"]];
function statHtml() {
  if (!puo("economia")) return "";
  /* quali feste contano (Walter, 18/11): le svolte, le contrattualizzate non ancora svolte, o tutte e due. Le annullate non contano mai */
  const quali = S.ui.quali || "tutte", STATI_Q = { svolte: ["svolta"], contratto: ["confermata"], tutte: ["svolta", "confermata"] }[quali] || ["svolta", "confermata"];
  const svolte = ordini().filter(o => STATI_Q.indexOf(o.stato) >= 0);
  const anni = [...new Set(svolte.map(o => o.data.slice(0, 4)))].sort().reverse();
  let anno = S.ui.anno;
  if (anno == null) anno = anni.length ? (anni.indexOf(oggi().slice(0, 4)) >= 0 ? oggi().slice(0, 4) : anni[0]) : "";
  const st = SV.statistiche(ordini(), anno || null, STATI_Q), U = S.ui;
  let h = "<details class='card sv-stat' id='sv-stat'" + (U.statAperto ? " open" : "") + "><summary><b>Cruscotto feste private</b>"
    + (anni.length ? " <span class='p sm'>— solo livello 1</span>" : "") + "</summary>";
  const selQuali = "<label class='fo-c' style='max-width:260px'><span class='fl'>Feste</span><select id='sv-quali'>"
    + [["tutte", "Tutte"], ["svolte", "Svolte"], ["contratto", "Da svolgere"]].map(o => "<option value='" + o[0] + "'" + (o[0] === quali ? " selected" : "") + ">" + o[1] + "</option>").join("") + "</select></label>";
  if (!svolte.length) return h + "<div class='ft-barra' style='margin-top:10px'>" + selQuali + "</div><div class='p' style='margin-top:8px'>Nessuna festa in questa scelta: i numeri nascono dalle feste contrattualizzate o svolte.</div></details>";
  h += "<div class='ft-barra' style='margin-top:10px'>" + selQuali + "<label class='fo-c' style='max-width:180px'><span class='fl'>Anno</span><select id='sv-anno'>"
    + "<option value=''" + (!anno ? " selected" : "") + ">Tutti gli anni</option>" + anni.map(a => "<option value='" + a + "'" + (a === anno ? " selected" : "") + ">" + a + "</option>").join("") + "</select></label></div>";
  const cas = (k, lab, val, sub, tono) => "<button type='button' class='card kpi sv-cas" + (U.dettaglio === k ? " on" : "") + (tono ? " " + tono : "") + "' data-sv='cas' data-k='" + k + "' aria-pressed='" + (U.dettaglio === k) + "' title='Clicca per approfondire'>"
    + "<div class='lab'>" + esc(lab) + "</div><div class='val'>" + val + "</div><div class='dl'>" + (sub || "&nbsp;") + "</div></button>";
  h += "<div class='grid g4 sv-cas-grid'>"
    + cas("feste", quali === "svolte" ? "Feste svolte" : quali === "contratto" ? "Feste da svolgere" : "Feste (tutte)", M.num(st.feste, 0), st.senzaPrezzo ? M.num(st.senzaPrezzo, 0) + " senza prezzo" : "")
    + cas("persone", "Persone", M.num(st.persone, 0), st.feste ? "in media " + M.num(st.persone / st.feste, 0) + " a festa" : "")
    + cas("incasso", "Incassato", eur2(st.incassato), st.medioFesta != null ? "in media " + eur2(st.medioFesta) + " a festa" : "")
    + cas("scontrino", "Scontrino medio", st.medioPersona != null ? eur2(st.medioPersona) : "—", "per persona fatturata")
    + cas("fc", "Food cost", st.fc.pct != null ? M.num(st.fc.pct, 1) + " %" : "—", st.fc.feste ? eur2(st.fc.speso) + " su " + M.num(st.fc.feste, 0) + (st.fc.feste === 1 ? " festa" : " feste") : "nessuna festa con spesa e incasso")
    + cas("resta", "Margine sulla materia prima", st.fc.resta != null ? eur2(st.fc.resta) : "—", st.fc.restaPersona != null ? eur2(st.fc.restaPersona) + " a persona" : "")
    + cas("extra", "Extra", st.extraPersone ? "+" + M.num(st.extraPersone, 0) + " pers." : "—", (st.extraIncasso ? eur2(st.extraIncasso) + " incassati" : "nessuno incassato") + (st.extraMateria ? " · " + eur2(st.extraMateria) + " di spesa" : ""))
    + "</div>";
  if (U.dettaglio) h += dettaglioCasella(U.dettaglio, st);
  else h += "<div class='p sm' style='margin-top:8px'>Clicca una casella per vedere da cosa nasce il numero.</div>";
  h += "<div class='p sm' style='margin-top:8px'>Lo scontrino medio è l'incasso diviso le persone fatturate (il maggiore fra quelle del contratto e quelle presenti). Le feste senza costo a persona non contano negli incassi; "
    + "il food cost e il margine contano solo le feste che hanno sia l'incasso sia la spesa. La materia prima comprende gli extra.</div></details>";
  return h;
}
function dettaglioCasella(k, st) {
  const riga = (f, celle) => "<tr class='sv-r' data-sv='apri' data-id='" + f.id + "'><td data-lab='Data'>" + esc(dIT(f.data)) + "</td><td data-lab='Festa'><b>" + esc(f.titolo) + "</b></td>" + celle + "</tr>";
  const chiudi = "<button type='button' class='btn pv-mini' data-sv='cas' data-k='" + k + "' style='margin-left:auto'>Chiudi il dettaglio</button>";
  const tab = (titolo, head, corpo, nota) => "<div class='sv-dett'><div style='display:flex;align-items:center;gap:8px'><div class='lab'>" + esc(titolo) + "</div>" + chiudi + "</div>"
    + (nota ? "<div class='p sm' style='margin:2px 0 6px'>" + nota + "</div>" : "")
    + "<div class='tw'><table class='rsp tal'><thead><tr>" + head.map(x => "<th>" + esc(x) + "</th>").join("") + "</tr></thead><tbody>" + corpo + "</tbody></table></div></div>";
  const sn = v => (v != null ? eur2(v) : "<span class='fl'>—</span>");
  const f = st.festa.slice().reverse();
  if (k === "feste") return tab(quali === "svolte" ? "Le feste svolte" : quali === "contratto" ? "Le feste da svolgere" : "Tutte le feste (svolte e da svolgere)", ["Data", "Festa", "Persone", "Incassato"], f.map(x => riga(x, "<td data-lab='Persone'>" + M.num(x.ospiti, 0) + "</td><td data-lab='Incassato'>" + (x.totale != null ? "<b>" + eur2(x.totale) + "</b>" : "<span class='fl'>senza prezzo</span>") + "</td>")).join(""), "Clic su una festa: la apre.");
  if (k === "persone") {
    const tot = st.persone, mesi = st.mesi;
    return tab("Persone, festa per festa", ["Data", "Festa", "Da contratto", "Presenti", "Extra"], f.map(x => riga(x, "<td data-lab='Da contratto'>" + M.num(x.contratto, 0) + "</td><td data-lab='Presenti'><b>" + M.num(x.ospiti, 0) + "</b></td><td data-lab='Extra'>" + (x.extra ? "+" + M.num(x.extra, 0) : "<span class='fl'>—</span>") + "</td>")).join("")
      + "<tr class='sv-tot-r'><td></td><td><b>Totale</b></td><td></td><td><b>" + M.num(tot, 0) + "</b></td><td><b>" + (st.extraPersone ? "+" + M.num(st.extraPersone, 0) : "—") + "</b></td></tr>",
      mesi.length > 1 ? "Per mese: " + mesi.map(m => esc(meseIT(m.ym)) + " <b>" + M.num(m.persone, 0) + "</b>").join(" · ") : "");
  }
  if (k === "incasso" || k === "scontrino") return tab(k === "incasso" ? "Incassato, festa per festa" : "Scontrino medio, festa per festa", ["Data", "Festa", "Fatturate", "Incassato", "A persona"],
    f.map(x => riga(x, "<td data-lab='Fatturate'>" + M.num(x.pagati, 0) + (x.extra ? " <span class='p sm'>(+" + M.num(x.extra, 0) + " extra)</span>" : "") + "</td><td data-lab='Incassato'>" + (x.totale != null ? "<b>" + eur2(x.totale) + "</b>" : "<span class='fl'>senza prezzo</span>") + "</td><td data-lab='A persona'>" + (x.totale != null && x.pagati ? eur2(x.totale / x.pagati) : "<span class='fl'>—</span>") + "</td>")).join("")
    + "<tr class='sv-tot-r'><td></td><td><b>Totale</b></td><td><b>" + M.num(st.pagati, 0) + "</b></td><td><b>" + eur2(st.incassato) + "</b></td><td><b>" + (st.medioPersona != null ? eur2(st.medioPersona) : "—") + "</b></td></tr>",
    st.mesi.length > 1 ? "Per mese: " + st.mesi.map(m => esc(meseIT(m.ym)) + " <b>" + eur2(m.incassato) + "</b>").join(" · ") : "");
  if (k === "fc" || k === "resta") return tab(k === "fc" ? "Food cost, festa per festa" : "Cosa resta dopo la materia prima", ["Data", "Festa", "Incassato", "Materia prima", "Food cost", "Resta"],
    f.map(x => riga(x, "<td data-lab='Incassato'>" + sn(x.totale) + "</td><td data-lab='Materia prima'>" + (x.speso != null ? "<b>" + eur2(x.speso) + "</b>" + (x.extraMateria ? " <span class='p sm'>di cui extra " + eur2(x.extraMateria) + "</span>" : "") : "<span class='fl'>nessuna spesa</span>") + "</td>"
      + "<td data-lab='Food cost'>" + (x.fcPct != null ? M.num(x.fcPct, 1) + " %" : "<span class='fl'>—</span>") + "</td><td data-lab='Resta'>" + sn(x.resta) + "</td>")).join("")
    + "<tr class='sv-tot-r'><td></td><td><b>Totale (feste con incasso e spesa)</b></td><td><b>" + eur2(st.fc.incassato) + "</b></td><td><b>" + eur2(st.fc.speso) + "</b></td><td><b>" + (st.fc.pct != null ? M.num(st.fc.pct, 1) + " %" : "—") + "</b></td><td><b>" + sn(st.fc.resta) + "</b></td></tr>",
    "È la sola materia prima: non c'è ancora il costo del personale né le spese fisse della serata. Una festa senza spesa registrata o senza prezzo non entra nel totale.");
  if (k === "extra") {
    const conEx = f.filter(x => x.extra > 0 || x.extraMateria > 0);
    if (!conEx.length) return "<div class='sv-dett'><div style='display:flex;align-items:center'><div class='lab'>Extra</div>" + chiudi + "</div><div class='p'>Nessuna festa ha avuto extra: né persone oltre il contratto né acquisti oltre il preventivo.</div></div>";
    return tab("Extra, festa per festa", ["Data", "Festa", "Persone in più", "Incassato in più", "Spesa extra"], conEx.map(x => riga(x, "<td data-lab='Persone in più'>" + (x.extra ? "+" + M.num(x.extra, 0) : "<span class='fl'>—</span>") + "</td><td data-lab='Incassato in più'>" + sn(x.extraTot) + "</td><td data-lab='Spesa extra'>" + (x.extraMateria ? eur2(x.extraMateria) : "<span class='fl'>—</span>") + "</td>")).join("")
      + "<tr class='sv-tot-r'><td></td><td><b>Totale</b></td><td><b>+" + M.num(st.extraPersone, 0) + "</b></td><td><b>" + eur2(st.extraIncasso) + "</b></td><td><b>" + eur2(st.extraMateria) + "</b></td></tr>",
      "Persone in più = presenti oltre il contratto (si fatturano). Spesa extra = acquisti di materia prima fuori dal menu scritti nella festa.");
  }
  return "";
}
const MESI_IT = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const meseIT = ym => MESI_IT[+ym.slice(5, 7) - 1] + " " + ym.slice(0, 4);

/* ------------------------------------------------------------------ il foglio di servizio, da stampare (D-260) */
/* Foglio cucina: data, occasione, persone, menù, distinte e note. MAI un prezzo o un costo: il foglio si appende in cucina, e lo stesso
   foglio esce uguale per chiunque lo stampi (anche il livello 1: i soldi non sono nel foglio, si vedono a schermo). Si disegna in un riquadro a tutto schermo
   DENTRO la pagina (funziona anche su telefono e in Bluefy, dove window.open non da' una finestra), e la stampa vera la fa il browser (window.print su quel riquadro). */
const riparto = o => o.sala?.coperti ? SV.tipiMenu(o.sala, o.menu).filter(([k]) => o.sala.coperti[k] > 0).map(([k]) => nomeMenu(k, o) + ": " + M.num(o.sala.coperti[k], 0)).join(" · ") : "";
function dettagliSala(o, stampa = false) {
  if (!puo("allestimento")) return "";
  const s = SV.datiSala(o.sala, false, false, true);
  const righe = [
    ...SV.ALLESTIMENTO.filter(([k]) => s.allestimento[k]).map(([k, l]) => [l, s.allestimento[k]]),
    ...(stampa ? [] : SV.SERVIZI.filter(([k]) => s.servizi[k]?.attivo || s.servizi[k]?.nota).map(([k, l]) => [l, [s.servizi[k].attivo ? "Sì" : "No", s.servizi[k].nota].filter(Boolean).join(" · ")])),
    ...s.campi.filter(c => !stampa || c.tipo === "nota").map(c => [c.titolo, c.tipo === "flag" ? [c.attivo ? "Sì" : "No", c.nota].filter(Boolean).join(" · ") : c.nota]),
  ].filter(([, v]) => v);
  return righe.length ? (stampa ? "<h2>Allestimento e note</h2>" : "<div class='lab' style='margin-top:14px'>Allestimento e servizi</div>")
    + "<dl class='sv-sala-dati'>" + righe.map(([k, v]) => "<div><dt>" + esc(k) + "</dt><dd>" + esc(v) + "</dd></div>").join("") + "</dl>" : "";
}
const intestazioneMenu = (x, o) => [x.tipo ? nomeMenu(x.tipo, o) : "", x.sez].filter(Boolean).join(" · ");
/* Lo stesso ridimensionamento del Food cost alimenta anteprima, ingredienti e spesa. */
const personeMenu = (o, r) => SV.copertiPer(o, r.tipo);
function porzioniMenu(o, r, ricette) {
  const n = personeMenu(o, r);
  return { n, misura: r.distinta ? window.MEDUZA_FOODCOST?.misuraServizio(r.distinta, n, r, ricette) : null };
}
function ingredientiHtml(albero, n, k, pax, titolo, soloNomi = false) {
  if (!albero) return "";
  const q = x => x.q > 0 ? M.num(x.q, x.q < 1 ? 3 : 2) + " " + esc(x.unita || "") : "<b>da inserire</b>";
  const lista = nodi => "<ul class='sv-ing-l'>" + nodi.map(x => "<li class='" + (x.preparato ? "sv-ing-prep" : "") + (x.problema ? " sv-ing-no" : "") + "'><span class='sv-ing-n'>" + (x.preparato ? "▸ " : "") + esc(x.nome)
    + (x.preparato ? " <span class='pill sv-l'>preparato</span>" : "") + (x.fornitore ? " <span class='p sm'>" + esc(x.fornitore) + "</span>" : "") + (x.nota ? " <span class='p sm'>" + esc(x.nota) + "</span>" : "")
    + (x.problema ? " <span class='fl'>⚠ " + esc(x.problema) + "</span>" : "") + "</span>" + (soloNomi ? "" : "<span class='sv-ing-q'>" + q(x) + "</span>")
    + (x.figli && x.figli.length ? lista(x.figli) : "") + "</li>").join("") + "</ul>";
  const conta = function f(l) { return l.reduce((t, x) => t + (x.preparato ? f(x.figli || []) : 1), 0); }(albero);
  return "<details class='sv-ing' data-sv-ing='" + escA(k) + "'" + (S.ui.ingAperti.has(k) ? " open" : "") + "><summary>" + titolo + " · " + conta + (conta === 1 ? " prodotto" : " prodotti")
    + (soloNomi ? "" : " per " + M.num(n, 0) + (n === 1 ? " persona" : " persone") + (pax ? " · PAX " + pax : ""))
    + "</summary>" + (albero.length ? lista(albero) : "<div class='p sm'>La distinta è vuota.</div>") + "</details>";
}
const copertiCarta = n => M.num(n, 0) + (n === 1 ? " coperto" : " coperti");
const umCarta = (u, q) => u === "porz." || u === "porzioni" ? (q === 1 ? "porzione" : "porzioni") : u === "lt" ? "l" : u || "";
function nomeCarta(nome) {
  const s = String(nome).replace(/\s+/g, " ").trim();
  // Conserva il nome e i formati (es. «G 250»); non riprodurre gli estremi della fattura.
  return s.replace(/[\s,;:–—/(-]+\b(?:(?:ri[fd]\.?(?:\s+ns\.?)?\s*)?d\.?\s*d\.?\s*t\b|scadenza\b|scad[.\s:]*(?=\d)|(?:n\.?\s+)?lotto\b).*$/i, "").trim() || s;
}
function menuCucinaHtml(o) {
  const tipi = new Map();
  for (const { tipo, sez, righe } of menuRaggruppato(o)) {
    if (!tipi.has(tipo)) tipi.set(tipo, new Map());
    const gruppi = tipi.get(tipo);
    for (const r of righe) {
      const nome = sez || r.gruppo || "";
      if (!gruppi.has(nome)) gruppi.set(nome, []);
      gruppi.get(nome).push(r);
    }
  }
  return [...tipi].map(([tipo, gruppi]) => {
    const menu = tipo ? "Menù " + nomeMenu(tipo, o) : NOMI_PANNELLI.comune;
    return "<div class='fg-menu'><h2>" + esc(menu) + " <span>" + esc(copertiCarta(SV.copertiPer(o, tipo))) + "</span></h2>"
      + [...gruppi].map(([nome, righe]) => (nome ? "<h3>" + esc(nome) + "</h3>" : "")
        + "<ul class='fg-portate'>" + righe.map(r => "<li><strong>" + esc(nomeCarta(r.nome)) + "</strong>"
          + (r.portate?.length ? "<ul>" + r.portate.map(p => "<li>" + esc(nomeCarta(p)) + "</li>").join("") + "</ul>" : "") + "</li>").join("") + "</ul>").join("") + "</div>";
  }).join("");
}
function foglioHtml(o) {
  const divisione = riparto(o);
  const assegnato = o.menu?.some(r => r.tipo);
  return "<div class='fg'><div class='fg-testa'><div class='fg-data'>Scheda cucina · " + esc(giornoDi(o.data)) + " " + esc(dIT(o.data)) + "</div><h1>" + esc(o.titolo) + "</h1></div>"
    + "<div class='fg-riepilogo'><strong>" + esc(copertiCarta(o.ospiti)) + "</strong>" + (divisione ? "<span>" + esc(divisione) + "</span>" : "")
    + (o.sala?.tavoli != null ? "<span>Tavoli: <b>" + M.num(o.sala.tavoli, 0) + "</b></span>" : "") + "</div>"
    + (divisione ? "" : assegnato ? "<p class='fg-da-verificare'>Coperti per menù non impostati: completali nella scheda della festa.</p>"
      : SV.menuRimosso(o.sala, "terra") || SV.menuRimosso(o.sala, "mare") ? ""
      : "<div class='fg-riparto'><label>Menù mare <input id='fg-mare' type='number' min='0' max='" + o.ospiti + "' step='1' inputmode='numeric'><span id='fg-mare-carta' class='fg-riparto-carta'></span></label>"
    + "<label>Menù terra <input id='fg-terra' type='number' min='0' max='" + o.ospiti + "' step='1' inputmode='numeric'><span id='fg-terra-carta' class='fg-riparto-carta'></span></label></div>"
    + "<div id='fg-riparto-msg' role='status'>Indica un numero: l’altro si completa sul totale. Puoi anche lasciare entrambi vuoti e compilarli a penna.</div>")
    + (o.nota ? "<h2>Note per la cucina</h2><div class='fg-nota'>" + esc(o.nota) + "</div>" : "")
    + (menuCucinaHtml(o) || "<p class='fg-vuoto'>Il menù non è stato scritto.</p>")
    + dettagliSala(o, true)
    + "<div class='fg-pie'>Ordine di servizio · stampato il " + esc(dIT(oggi())) + "</div></div>";
}
/* LA SCHEDA PER IL CLIENTE (19/11, Walter): si stampa e si fa firmare. Anagrafica, festa, menu, importi (totale, acconto, saldo) e una riga di firma. Ha dei SOLDI e dei dati
   personali: solo il livello 1. Il foglio di cucina resta senza prezzi. */
function schedaClienteHtml(o) {
  const e = SV.economia(o), g = menuRaggruppato(o), acc = o.acconto != null ? Number(o.acconto) : null, saldo = e.totale != null && acc != null ? Math.max(0, SV.r2(e.totale - acc)) : null;
  const p = o.sala?.riservati || {};
  const rg = (lab, v) => "<tr><th>" + esc(lab) + "</th><td>" + (v ? esc(v) : "<span class='vuoto'>&nbsp;</span>") + "</td></tr>";
  return "<div class='fg'><div class='fg-testa'><div class='fg-data'>Conferma di prenotazione</div><h1>" + esc(o.titolo) + "</h1></div>"
    + "<h2>Dati del cliente</h2><table class='fg-t'>" + rg("Nome e cognome", o.cliente) + rg("Telefono", o.cliente_telefono) + rg("E-mail", o.cliente_email) + rg("Indirizzo", o.cliente_indirizzo) + "</table>"
    + "<h2>La festa</h2><table class='fg-t'>" + rg("Data", giornoDi(o.data) + " " + dIT(o.data)) + rg("Occasione", o.titolo)
    + rg("Persone da contratto", M.num(o.ospiti_contratto, 0)) + (p.festeggiato ? rg("Festeggiato", p.festeggiato) : "")
    + (riparto(o) ? rg("Coperti per menù", riparto(o)) : "") + "</table>"
    + "<h2>Menù</h2>" + (g.length ? g.map(x => "<div class='fg-sez'>" + (intestazioneMenu(x, o) ? "<h3>" + esc(intestazioneMenu(x, o)) + "</h3>" : "") + "<ul>" + x.righe.map(r => "<li>" + esc(r.nome) + "</li>").join("") + "</ul></div>").join("") : "<p class='fg-vuoto'>Menù da definire.</p>")
    + (o.nota ? "<h2>Note</h2><div class='fg-nota'>" + esc(o.nota) + "</div>" : "")
    + "<h2>Importi</h2><table class='fg-t'>" + rg("Costo a persona", e.prezzo != null ? eur2(e.prezzo) : "") + rg("Totale", e.totale != null ? eur2(e.totale) : "")
    + rg("Acconto versato", acc != null ? [eur2(acc), p.acconto_data ? dIT(p.acconto_data) : "", p.acconto_modalita].filter(Boolean).join(" · ") : "") + rg("Saldo da versare", saldo != null ? eur2(saldo) : "") + "</table>"
    + "<div class='fg-firma'><div><div class='fg-linea'></div>Luogo e data</div><div><div class='fg-linea'></div>Firma del cliente</div></div>"
    + "<div class='fg-pie'>Stampato il " + esc(dIT(oggi())) + "</div></div>";
}
const CSS_CLIENTE = ".fg-t{width:100%;border-collapse:collapse;margin:4px 0 6px}.fg-t th{width:34%;text-align:left;font-weight:600;font-size:13pt;padding:7px 8px;border:1px solid #666;background:#f3f3f3}"
  + ".fg-t td{font-size:15pt;padding:7px 8px;border:1px solid #666}.vuoto{display:inline-block;min-width:60%}"
  + ".fg-firma{display:flex;justify-content:space-between;gap:30mm;margin-top:34mm;font-size:12pt}.fg-firma>div{flex:1}.fg-linea{border-bottom:1.5px solid #000;height:14mm;margin-bottom:4px}"
  + "li{font-size:15pt}";
const CSS_CUCINA = `
body{font-size:11pt;line-height:1.35;padding:0 14mm 12mm;color:#141920}
.fg{max-width:182mm;margin:auto;overflow-wrap:anywhere}.barra{margin:0 -14mm 8mm;z-index:1}
.fg-testa{border-bottom:2px solid #141920;margin-bottom:3mm}.fg-data{font-size:10pt;font-weight:700;text-transform:uppercase;letter-spacing:.06em}
h1{font-size:23pt;margin:1mm 0}.fg-riepilogo{display:flex;gap:2mm 6mm;flex-wrap:wrap;align-items:baseline;border:1px solid #64717e;padding:2mm 3mm;margin-bottom:3mm}
.fg-riepilogo strong{font-size:18pt}.fg-riepilogo span{font-weight:600}.fg-nota{font-size:11pt;padding:2mm 3mm;border-width:1px;white-space:pre-wrap}
.fg-menu{margin:6mm 0}.fg-menu h2{display:flex;gap:2mm 4mm;flex-wrap:wrap;justify-content:space-between;align-items:baseline;border-bottom:2px solid #172b40;font-size:14pt;letter-spacing:0;margin:0 0 2mm}
.fg-menu h2 span{font-size:11pt;text-transform:none}.fg-menu h3{font-size:11pt;margin:2mm 0;text-transform:none;letter-spacing:0}
.fg-portate,.fg-portate ul{margin:0 0 2mm;padding-left:5mm}.fg-portate li{font-size:11pt;padding:.5mm 0}.fg-portate li:has(>ul)>strong{display:block;break-after:avoid}
.fg-da-verificare{font-weight:700}
@media screen and (max-width:560px){body{padding:0 10px 16px}.barra{margin:0 -10px 12px;flex-wrap:wrap}}
@media print{
  @page{size:A4 portrait;margin:12mm 13mm}body{padding:0}.fg{max-width:none}
  .fg-portate li:not(:has(ul)),.fg-testa,.fg-riepilogo{break-inside:avoid}
}`;
const CSS_FOGLIO = "*{box-sizing:border-box}html,body{margin:0;background:#fff;color:#000}body{font-family:Arial,Helvetica,sans-serif;font-size:16pt;line-height:1.35;padding:18mm 16mm}"
  + ".fg-testa{border-bottom:3px solid #000;padding-bottom:8px;margin-bottom:10px}.fg-data{font-size:14pt;text-transform:capitalize}h1{font-size:28pt;margin:2px 0}.fg-cl{font-size:15pt}"
  + ".fg-pers{display:flex;align-items:baseline;gap:12px;margin:8px 0 14px}.fg-pers span{font-size:14pt;text-transform:uppercase;letter-spacing:1px}.fg-pers b{font-size:34pt}.fg-pers small,li small{font-size:12pt;font-weight:400}"
  + ".fg-riparto{display:flex;flex-wrap:wrap;gap:8px 24px;break-inside:avoid}.fg-riparto label{display:flex;align-items:baseline;gap:8px;font-weight:600}.fg-riparto input,.fg-riparto-carta{font:inherit;width:5ch;min-width:60px;padding:2px 4px;border:0;border-bottom:1px solid #333;background:#fff;color:#000;border-radius:0}.fg-riparto-carta{display:none}#fg-riparto-msg{font-size:11pt;color:#444;margin-top:5px}.fg-riparto input:invalid{border-color:#a00}"
  + "h2{font-size:13pt;text-transform:uppercase;letter-spacing:1.5px;border-bottom:1px solid #000;padding-bottom:3px;margin:18px 0 8px}h3{font-size:13pt;text-transform:uppercase;letter-spacing:1px;margin:12px 0 2px}"
  + "ul{margin:0 0 6px;padding-left:22px}li{font-size:18pt;padding:2px 0}.fg-nota{white-space:pre-wrap;border:2px solid #000;padding:10px 12px;font-size:16pt}.fg-vuoto{font-style:italic}"
  + ".sv-sala-dati div{break-inside:avoid;margin-bottom:5px}.sv-sala-dati dt{font-weight:bold}.sv-sala-dati dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}"
  + "h2,h3{break-after:avoid}"
  + ".fg-pie{margin-top:26px;font-size:10pt;color:#444;border-top:1px solid #999;padding-top:6px}.barra{position:sticky;top:0;background:#e5e7eb;padding:8px 12px;display:flex;gap:8px;margin:-18mm -16mm 14px}"
  + ".barra button{font:inherit;font-size:14px;padding:8px 14px;border:1px solid #666;border-radius:6px;background:#fff;cursor:pointer}.barra .p{background:#111;color:#fff}"
  + "@media print{.barra,#fg-riparto-msg,.fg-riparto input{display:none}.fg-riparto-carta{display:inline-block;min-height:1.5em}body{padding:0}@page{margin:14mm}}";

function agganciaRipartoStampa(doc, totale) {
  const mare = doc.getElementById("fg-mare"), terra = doc.getElementById("fg-terra"), msg = doc.getElementById("fg-riparto-msg");
  if (!mare || !terra || !msg) return;
  const aggiorna = (campo, altro) => {
    const n = campo.valueAsNumber;
    if (campo.value === "" && !campo.validity.badInput) altro.value = "";
    else if (Number.isInteger(n) && n >= 0 && n <= totale) altro.value = String(totale - n);
    const vuoti = [mare, terra].every(e => e.value === "" && !e.validity.badInput);
    const ok = vuoti || [mare, terra].every(e => e.validity.valid && e.value !== "") && mare.valueAsNumber + terra.valueAsNumber === totale;
    doc.getElementById("fg-stampa").disabled = !ok;
    for (const e of [mare, terra]) doc.getElementById(e.id + "-carta").textContent = ok ? e.value : "";
    msg.textContent = !ok ? "Inserisci un numero intero da 0 a " + totale + "."
      : vuoti ? "Indica un numero o lascia entrambi vuoti per compilarli a penna." : "Ripartizione completa: " + totale + " persone.";
  };
  mare.addEventListener("input", () => aggiorna(mare, terra));
  terra.addEventListener("input", () => aggiorna(terra, mare));
}
function stampaFoglio(o, cliente) {
  const origine = document.activeElement;
  const html = "<!DOCTYPE html><html lang='it'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>" + esc((cliente ? "" : "Scheda cucina · ") + o.titolo + " · " + dIT(o.data)) + "</title><style>" + CSS_FOGLIO + (cliente ? CSS_CLIENTE : CSS_CUCINA) + "</style></head><body>"
    + "<div class='barra'><button id='fg-stampa' class='p' onclick='window.print()'>" + (cliente ? "Stampa" : "Stampa / Salva PDF") + "</button><button onclick='parent.postMessage(\"chiudi-foglio\",\"*\")' aria-label='Chiudi' title='Chiudi'>✕</button></div>" + (cliente ? schedaClienteHtml(o) : foglioHtml(o)) + "</body></html>";
  const vel = document.createElement("div");
  vel.id = "sv-vel-foglio";
  vel.style.cssText = "position:fixed;left:0;top:0;right:0;bottom:0;z-index:100000;background:#e5e7eb";
  const fr = document.createElement("iframe");
  fr.id = "sv-foglio-fr"; fr.title = cliente ? "Stampa per il cliente" : "Stampa per la cucina";
  fr.style.cssText = "border:0;width:100%;height:100%;display:block;background:#fff";
  vel.appendChild(fr);
  document.body.appendChild(vel);
  const chiudi = () => { window.removeEventListener("message", sentinella); if (vel.parentNode) vel.parentNode.removeChild(vel); (origine?.isConnected ? origine : el("sv-stampa"))?.focus(); };
  const sentinella = e => { if (e.source === fr.contentWindow && e.data === "chiudi-foglio") chiudi(); };
  window.addEventListener("message", sentinella);
  try { fr.contentDocument.open(); fr.contentDocument.write(html); fr.contentDocument.close(); if (!cliente) agganciaRipartoStampa(fr.contentDocument, o.ospiti);
    fr.contentDocument.addEventListener("keydown", e => { if (e.key === "Escape") chiudi(); }); fr.contentDocument.getElementById("fg-stampa")?.focus(); }
  catch (e) { chiudi(); alert("Non riesco ad aprire il foglio: " + e.message); }
  return fr;
}

/* ------------------------------------------------------------------ la festa, come la legge la cucina */
function menuRaggruppato(o) {
  const ordine = SV.SEZIONI, gruppi = new Map();
  for (const r of o.menu || []) {
    const sez = r.sez || "", tipo = r.tipo || "", k = JSON.stringify([tipo, sez]);
    if (!gruppi.has(k)) gruppi.set(k, { sez, tipo, righe: [] });
    gruppi.get(k).righe.push(r);
  }
  const pos = (l, k) => l.includes(k) ? l.indexOf(k) : 99;
  const tipi = ["", ...SV.tipiMenu(o.sala, o.menu).map(([k]) => k)];
  return [...gruppi.values()].sort((a, b) => pos(tipi, a.tipo) - pos(tipi, b.tipo) || pos(ordine, a.sez) - pos(ordine, b.sez));
}
function misuraPortata(r, coperti, misura) {
  const base = misura.pax ? (r.pax ? "PAX impostati: " : "PAX per porzione: ") + misura.pax
    + (misura.resa !== 1 ? " · Ricetta per " + qRicetta(misura.pax * misura.resa) + " PAX" : "")
    : "Quota per persona: " + inCampo(r.q) + " " + UNITA_MENU[misura.um];
  return base + (coperti > 0 ? " · " + qRicetta(misura.fattore) + "× ricetta per " + coperti + " PAX" : " · In attesa dei coperti");
}
function portateCollegateHtml(r, misura, coperti, dettaglio) {
  const FC = window.MEDUZA_FOODCOST;
  if (!misura || (!dettaglio && !FC?.puo())) return "";
  const portate = FC.portateServizio?.(r.distinta, misura.fattore, dettaglio?.ricette) || [];
  if (!portate.length) return "";
  return "<ul class='sv-portate-collegate' aria-label='Portate di " + escA(r.nome) + "'>" + portate.map((p, i) => {
    const info = [p.pax ? "Ricetta per " + qRicetta(p.paxRicetta) + " PAX · " + p.pax + " PAX per porzione" : "",
      p.paxRiga ? "PAX per unità nel menù Food cost: " + p.paxRiga : "",
      p.q > 0 ? "Da preparare: " + qRicetta(p.q) + " " + umCarta(UNITA_MENU[p.um], p.q) + " per " + coperti + " PAX del menù" : "",
      p.problema].filter(Boolean).join(" · ");
    const ingredienti = dettaglio && p.id ? ingredientiHtml(FC.ingredienti(p.id, p.q > 0 ? p.q : p.resa, { ricette: dettaglio.ricette }),
      coperti, dettaglio.chiave + "-portata-" + i, p.pax, "Ingredienti", !(p.q > 0)) : "";
    return "<li><strong>" + esc(p.nome) + "</strong>" + (info ? "<div class='sv-misura'>" + esc(info) + "</div>" : "") + ingredienti + "</li>";
  }).join("") + "</ul>";
}
function portataDettaglioHtml(o, r, i) {
  const FC = window.MEDUZA_FOODCOST, ricette = S.ui.ricette?.id === o.id ? S.ui.ricette.mappa : null;
  const { n, misura } = FC?.puo() || ricette ? porzioniMenu(o, r, ricette) : { n: personeMenu(o, r) };
  const testo = misura ? misuraPortata(r, n, misura) : [n + " PAX serviti", r.distinta && (r.pax || r.q !== 1 || (r.um || "PORZ") !== "PORZ") ? quotaMenu(r) : ""].filter(Boolean).join(" · ");
  const chiave = "ing-" + r.distinta + "-" + i;
  const portate = portateCollegateHtml(r, misura, n, { ricette, chiave });
  const albero = misura && FC.ingredienti(r.distinta, misura.q > 0 ? misura.q : misura.resa, { ricette });
  const propri = portate && albero ? albero.filter(x => !x.preparato && !x.distinta) : albero;
  return "<div class='sv-piatto'><b>" + esc(r.nome) + "</b><div class='sv-misura'>" + esc(testo) + "</div>"
    + portate + (propri && (!portate || propri.length) ? ingredientiHtml(propri, n, chiave, misura.pax, portate ? "Ingredienti comuni del menù" : "Ingredienti", !(misura.q > 0)) : "") + "</div>";
}
function dettaglioMenuHtml(o) {
  const gruppi = new Map();
  for (const x of menuRaggruppato(o)) {
    if (!gruppi.has(x.tipo)) gruppi.set(x.tipo, []);
    gruppi.get(x.tipo).push(x);
  }
  for (const [k] of SV.tipiMenu(o.sala)) if (SV.menuPersonalizzato(k) && !gruppi.has(k)) gruppi.set(k, []);
  return [...gruppi].map(([tipo, sezioni]) => {
    const k = tipo || "comune", n = sezioni.reduce((t, x) => t + x.righe.length, 0);
    return "<details class='sv-menu-pannello' data-sv-menu-vista='" + escA(k) + "'" + (S.ui.menuChiusi.has(k) ? "" : " open") + "><summary><b>"
      + esc(tipo ? nomeMenu(tipo, o) : NOMI_PANNELLI.comune) + "</b><span class='sv-menu-badge'>" + esc(copertiCarta(SV.copertiPer(o, tipo))) + "</span>"
      + "<span class='sv-menu-badge'>" + (n ? n + (n === 1 ? " portata" : " portate") : "Vuoto") + "</span></summary><div class='sv-menu-corpo'>"
      + (sezioni.map(x => "<div class='sv-sez'>" + (x.sez ? "<div class='sv-sez-t'>" + esc(x.sez) + "</div>" : "")
        + x.righe.map(r => portataDettaglioHtml(o, r, o.menu.indexOf(r))).join("") + "</div>").join("") || "<p class='p sm sv-menu-vuoto'>Nessuna pietanza inserita.</p>") + "</div></details>";
  }).join("");
}
function pulsanteSpesa(id, azione, dis) {
  const apreQui = azione === "apri-spesa" ? " aria-controls='sv-spesa' aria-expanded='" + S.ui.spesaAperta + "'" : "";
  return "<button type='button' class='btn' id='" + id + "' data-sv='" + azione + "'" + apreQui + dis + ">" + titoloSpesa + "</button>";
}
function dettaglioHtml(o) {
  const e = SV.economia(o), eco = puo("economia");
  let h = "<div style='margin:0 0 10px'><button type='button' class='btn' data-sv='elenco'>← Tutte le feste</button></div>";
  h += "<div class='card sv-festa'><div class='sv-testa'><div><div class='lab'>" + esc(dIT(o.data)) + " · " + esc(giornoDi(o.data)) + "</div><h3 style='font-size:22px;margin:2px 0'>" + esc(o.titolo) + "</h3>"
    + (o.cliente ? "<div class='p'>" + esc(o.cliente) + "</div>" : "") + "</div><div>" + pillStato(o) + "</div></div>";
  const U = S.ui, dis = U.occupato || U.generando ? " disabled" : "";
  h += "<div class='sv-azioni sv-azioni-festa' role='group' aria-label='Azioni della festa'>"
    + "<button type='button' class='btn pri' id='sv-stampa' data-sv='stampa' aria-controls='sv-scelta-stampa' aria-expanded='" + U.stampaAperta + "'" + dis + ">Stampa ▾</button>"
    + (puo("spesa") ? pulsanteSpesa("sv-apri-spesa", "apri-spesa", dis) : "")
    + (economiaSeparata() && puoContiFeste() ? "<button type='button' class='btn' data-sv='conti-festa'" + dis + ">Conti nei Centri di ricavo</button>" : "")
    + (puo("modifica") ? "<button type='button' class='btn' data-sv='modifica' title='Modifica la festa' aria-label='Modifica la festa'" + dis + ">✎ Modifica</button>"
      + (o.stato === "confermata" ? "<button type='button' class='btn sv-stato-ok' data-sv='stato' data-s='svolta'" + dis + ">Segna come svolta</button><button type='button' class='btn sv-stato-no' data-sv='stato' data-s='annullata'" + dis + ">Annulla festa</button>"
        : "<button type='button' class='btn' data-sv='stato' data-s='confermata'" + dis + ">Riapri la festa</button>") : "") + "</div>"
    + "<div id='sv-scelta-stampa' class='sv-azioni' role='group' aria-label='Scegli il documento da stampare'" + (U.stampaAperta ? "" : " hidden") + ">"
    + "<button type='button' class='btn' data-sv='stampa-cucina'" + dis + ">Per la cucina · composizione dei menù</button>"
    + (eco ? "<button type='button' class='btn' data-sv='stampa-cliente'" + dis + ">Per il cliente · conferma di prenotazione</button>" : "") + "</div>";
  if (puo("spesa")) h += "<div id='sv-spesa'" + (U.spesaAperta ? "" : " hidden") + ">" + (U.spesaAperta ? spesaHtml(o) : "") + "</div>";
  h += "<div class='sv-pers'><div class='sv-n'><b>" + M.num(o.ospiti, 0) + "</b><span>persone</span></div>"
    + "<div class='p sm'>da contratto " + M.num(o.ospiti_contratto, 0) + (e.extra > 0 ? " · <b>" + M.num(e.extra, 0) + " in più</b>" : o.ospiti < o.ospiti_contratto ? " · " + M.num(o.ospiti_contratto - o.ospiti, 0) + " in meno" : "") + "</div></div>";
  if (o.sala?.tavoli != null || riparto(o)) h += "<div class='p'>" + esc([o.sala?.tavoli != null ? "Tavoli: " + M.num(o.sala.tavoli, 0) : "", riparto(o)].filter(Boolean).join(" · ")) + "</div>";
  h += "<h4 id='sv-menu-titolo' class='lab' tabindex='-1' style='margin-top:14px'>Menù</h4>";
  if (U.ricetteErrore) h += "<div class='p sm'>Distinte non caricate. <button type='button' class='btn pv-mini' data-sv='ricarica-distinte'>Riprova</button></div>";
  h += dettaglioMenuHtml(o) || "<div class='p fl'>Il menù non è ancora stato scritto.</div>";
  if (o.nota) h += "<div class='lab' style='margin-top:14px'>Note per la cucina</div><div class='sv-nota'>" + esc(o.nota) + "</div>";
  h += dettagliSala(o);
  h += "</div>";
  if (eco) h += contiHtml(o, e);
  if (puo("cliente")) h += riservatiHtml(o);
  return h;
}
function riservatiHtml(o) {
  const p = o.sala?.riservati || {}, dati = [], eco = puo("economia");
  if (eco && o.acconto != null) dati.push(["Acconto", [eur2(o.acconto), p.acconto_data && dIT(p.acconto_data), p.acconto_modalita].filter(Boolean).join(" · ")]);
  const festeggiato = [p.festeggiato, p.festeggiato_telefono, p.festeggiato_email].filter(Boolean).join(" · ");
  if (festeggiato) dati.push(["Festeggiato", festeggiato]);
  const cliente = [o.cliente_telefono, o.cliente_email, o.cliente_indirizzo].filter(Boolean).join(" · ");
  if (cliente) dati.push(["Contatti cliente", cliente]);
  for (const a of p.referenti || []) dati.push([a.ruolo || "Referente", [a.nome, a.telefono, a.email, a.indirizzo].filter(Boolean).join(" · ")]);
  if (eco) for (const [k, lab] of SV.RISERVATI) if (p[k]?.costo != null || p[k]?.modalita) dati.push([lab, [p[k].costo != null ? eur2(p[k].costo) : "", p[k].modalita].filter(Boolean).join(" · ")]);
  return dati.length ? "<div class='card'><div class='lab'>Contatti" + (eco ? " e pagamenti" : "") + "</div><dl class='sv-sala-dati'>"
    + dati.map(([k, v]) => "<div><dt>" + esc(k) + "</dt><dd>" + esc(v) + "</dd></div>").join("") + "</dl></div>" : "";
}
/* i conti della festa: il costo a persona, gli extra e il totale */
function contiHtml(o, e) {
  if (e.prezzo == null) return "<div class='card'><div class='lab'>Conti della festa · solo livello 1</div><div class='p' style='margin-top:6px'>Il costo a persona non è stato scritto: <b>Modifica</b> la festa e aggiungilo per vedere il totale.</div></div>";
  return "<div class='card'><div class='lab'>Conti della festa · solo livello 1</div>" + totaleHtml(e, o) + "</div>";
}
function totaleHtml(e, o) {
  const pm = o && o.sala && o.sala.prezzi, cp = o && o.sala && o.sala.coperti;
  const menu = e.perMenu && pm && cp ? SV.tipiMenu(o.sala, o.menu).filter(([k]) => cp[k] > 0 && pm[k] > 0).map(([k]) => "<tr><td>" + esc(nomeMenu(k, o)) + " <span class='p sm'>" + M.num(cp[k], 0) + " × " + eur2(pm[k]) + "</span></td><td>" + eur2(cp[k] * pm[k]) + "</td></tr>").join("") : "";
  return "<table class='sv-conti'><tbody>"
    + (menu || "<tr><td>Costo a persona</td><td>" + eur2(e.prezzo) + "</td></tr>")
    + "<tr><td>Da contratto <span class='p sm'>" + M.num(e.pagati - e.extra, 0) + " persone</span></td><td>" + eur2(e.base) + "</td></tr>"
    + "<tr><td>Extra <span class='p sm'>" + M.num(e.extra, 0) + (e.extra === 1 ? " persona" : " persone") + "</span></td><td>" + (e.extra ? eur2(e.extraTot) : "<span class='fl'>—</span>") + "</td></tr>"
    + "<tr class='sv-tot-r'><td><b>Totale</b></td><td><b>" + eur2(e.totale) + "</b></td></tr></tbody></table>";
}

/* ------------------------------------------------------------------ la lista della spesa */
const ordinabile = r => !!r.fornitore?.trim() && !r.confermata && !r.in_ordini_il && !SV.quantitaMancante(r);
const mandaSelezione = n => "Manda agli Ordini (" + n + ")";
const mandaFornitore = n => "Manda selezione (" + n + ")";
const rigaStoricaSenzaQ = r => (r.confermata || r.in_ordini_il) && SV.quantitaMancante(r);
const contestoSpesa = r => (r.per || "").replace(/(?:Quantità da verificare: |⚠\s*)?quantità mancante nella distinta\s*(?:[·,;]\s*)?/gi, "").replace(/[\s·,;]+$/, "");
function righeSpesaVisibili(righe) {
  const correnti = new Map(), storico = new Map();
  for (const r of righe) {
    const k = SV.chiaveRiga(r);
    if (rigaStoricaSenzaQ(r)) {
      if (!storico.has(k)) storico.set(k, { id: r.id, inviato: false });
      const s = storico.get(k);
      s.inviato ||= !!r.in_ordini_il;
    } else if (!correnti.has(k) || (!r.in_ordini_il && !r.confermata)) correnti.set(k, r.id);
  }
  const perRiga = new Map([...storico].map(([k, s]) => [correnti.get(k) ?? s.id, s]));
  return { visibili: righe.filter(r => !rigaStoricaSenzaQ(r) || perRiga.has(r.id)), perRiga };
}
function spesaHtml(o) {
  const sp = S.ui.spesa && S.ui.spesa.id === o.id ? S.ui.spesa : null, U = S.ui, scrive = puo("spesa") && o.stato !== "annullata";
  const colleg = (o.menu || []).filter(r => r.distinta).length;
  let h = "<div class='sv-spesa-pannello'><h4 id='sv-spesa-titolo' tabindex='-1'>" + titoloSpesa + "</h4>";
  h += "<p class='sd'>Quantità calcolate dalle distinte per i coperti di ciascun menù.</p>";
  if (riparto(o)) h += "<p class='sd'><b>Coperti:</b> " + esc(riparto(o)) + "</p>";
  if (U.generando && !sp) return h + "<p role='status'>Calcolo della spesa…</p></div>";
  if (U.erroreSpesa) h += "<p class='note' role='status'>" + esc(U.erroreSpesa) + " <button type='button' class='btn pv-mini' data-sv='riprova-spesa'>Riprova</button></p>";
  if (U.esito) h += "<div class='ok-msg'>" + esc(U.esito) + "</div>";
  const righe = sp ? sp.righe : [];
  const problemi = [...new Set(U.problemi || [])].filter(p => !p.includes("È in lista, in giallo:"));
  if (problemi.length) h += "<details class='note'><summary><b>Da controllare · " + problemi.length + (problemi.length === 1 ? " avviso" : " avvisi") + "</b></summary><ul>" + problemi.slice(0, 12).map(p => "<li>" + esc(p) + "</li>").join("") + (problemi.length > 12 ? "<li>… e altri " + (problemi.length - 12) + "</li>" : "") + "</ul></details>";
  const { visibili, perRiga } = righeSpesaVisibili(righe);
  const costi = !economiaSeparata(), conti = () => costi ? foodCostHtml(o, visibili, scrive) : "";
  if (!colleg && !righe.length) return h + "<div class='note'>Nessuna portata è collegata a una distinta. Collega le distinte nella scheda della festa per generare la lista.</div>" + conti() + "</div>";
  const cambiati = o.spesa_da_rigenerare === true || (o.spesa_ospiti != null && o.spesa_ospiti !== o.ospiti);
  h += "<h5 class='sv-lista-titolo' id='sv-lista-titolo'>Lista della spesa</h5>";
  if (!righe.length) return h + "<p class='p fl'>Nessun prodotto da mostrare.</p>" + conti() + "</div>";
  const conf = visibili.filter(r => r.confermata), da = visibili.filter(r => !r.confermata);
  const somma = l => l.reduce((t, r) => t + (r.costo || 0), 0), senza = l => l.filter(r => r.costo == null).length;
  const inOrd = visibili.filter(r => r.in_ordini_il || perRiga.get(r.id)?.inviato), daOrd = visibili.filter(ordinabile);
  const selezionate = daOrd.filter(r => U.selezione.has(r.id)).length;
  const bloccato = cambiati || U.generando || U.occupato || !!U.erroreSpesa;
  h += "<div class='sv-spesa-barra'><div class='sv-tot-spesa'><div><div class='lab'>Da comprare</div><b>" + da.length + (da.length === 1 ? " riga" : " righe") + "</b>" + (costi ? " · " + eur2(somma(da)) + (senza(da) ? " <span class='p sm'>+ " + senza(da) + " senza prezzo</span>" : "") : "") + "</div>"
    + "<div><div class='lab'>" + (costi ? "Confermato · speso" : "Comprato") + "</div><b>" + conf.length + (conf.length === 1 ? " riga" : " righe") + "</b>" + (costi ? " · <b class='up'>" + eur2(somma(conf)) + "</b>" + (senza(conf) ? " <span class='p sm'>+ " + senza(conf) + " senza prezzo</span>" : "") : "") + "</div>"
    + (inOrd.length ? "<div class='sv-passaggio-ordini p sm'>" + inOrd.length + (inOrd.length === 1 ? " prodotto già in Ordini" : " prodotti già in Ordini") + " · Feste private</div>" : "") + "</div>";
  const apriLista = inOrd.length && window.MEDUZA_ORDINI?.puoAprireListaFeste();
  if (scrive || apriLista) h += "<div class='sv-spesa-azioni' role='group' aria-label='Azioni lista della spesa'>"
    + (apriLista ? "<button type='button' class='btn out' data-sv='vai-ordini'>Apri lista in Ordini →</button>" : "")
    + (scrive ? "<button type='button' class='btn pri' data-sv='ordini-selezionati'" + (!selezionate || bloccato ? " disabled" : "") + ">" + mandaSelezione(selezionate) + "</button>" : "") + "</div>";
  h += "</div>";
  if (cambiati && !U.erroreSpesa) h += "<p class='sd' role='status'>Aggiornamento della lista in corso. Le righe manuali, comprate o già inviate restano invariate.</p>";
  h += "<div class='sv-spesa-scroll' role='region' aria-labelledby='sv-lista-titolo' tabindex='0'><table class='sv-spesa-tab' aria-labelledby='sv-lista-titolo'><thead><tr>" + (scrive ? "<th scope='col' class='sv-spesa-check'><label><input type='checkbox' id='sv-seleziona-tutti'" + (daOrd.length && selezionate === daOrd.length ? " checked" : "") + (!daOrd.length || bloccato ? " disabled" : "") + "> Seleziona tutti</label></th>" : "")
    + "<th scope='col' data-lab='Prodotto'>Prodotto</th><th scope='col' data-lab='Quantità'>Quantità</th>" + (costi ? "<th scope='col' data-lab='Costo'>Costo</th>" : "") + "<th scope='col' data-lab='Per'>Per</th><th scope='col' class='sv-spesa-check'>Comprato</th></tr></thead><tbody>";
  let forn = null;
  for (const r of visibili) {
    if (r.fornitore !== forn) {
      forn = r.fornitore;
      const g = visibili.filter(x => x.fornitore === forn);
      const pronte = g.filter(ordinabile), nSel = pronte.filter(r => U.selezione.has(r.id)).length;
      h += "<tr class='sv-forn'><td colspan='" + (4 + Number(scrive) + Number(costi)) + "'><div class='sv-forn-barra'><div><b>" + esc(forn || "Senza fornitore (ingredienti scritti a mano)") + "</b> <span class='p sm'>" + g.length + (g.length === 1 ? " riga" : " righe") + (costi ? " · " + eur2(somma(g)) : "") + "</span></div>"
        + (scrive && pronte.length ? "<button type='button' class='btn out' data-sv='ordini-fornitore' data-f='" + escA(forn) + "'" + (!nSel ? " hidden" : "") + (!nSel || bloccato ? " disabled" : "") + " title='Manda la selezione di " + escA(forn) + " agli Ordini'>" + mandaFornitore(nSel) + "</button>" : "") + "</div></td></tr>";
    }
    const qMod = scrive && !r.in_ordini_il && !r.confermata;
    const manca = SV.quantitaMancante(r);
    const storico = perRiga.get(r.id);
    h += "<tr class='" + (manca ? "sv-manca" : r.confermata ? "sv-ok" : "") + "'>" + (scrive ? "<td class='sv-spesa-check'><input type='checkbox' data-sv-sel='" + r.id + "'" + (ordinabile(r) && U.selezione.has(r.id) ? " checked" : "") + (!ordinabile(r) || bloccato ? " disabled" : "") + " aria-label='Seleziona per Ordini: " + escA(r.descrizione) + "'></td>" : "")
      + "<td data-lab='Prodotto'><b>" + esc(r.descrizione) + "</b>" + (r.ricevuta_il ? " <span class='pill sv-l'>Ricevuto in Ordini · " + esc(dIT(r.ricevuta_il)) + "</span>"
        : (r.confermata && r.confermata_da ? "<div class='p sm'>preso il " + esc(M.dtIT ? M.dtIT(r.confermata_il) : "") + "</div>" : "") + (r.in_ordini_il && !manca ? " <span class='pill sv-l'>negli Ordini</span>" : ""))
      + (storico ? " <span class='sv-storico p sm'>" + (storico.inviato ? "Invio precedente da verificare" : "Acquisto precedente da verificare") + "</span>" : "") + "</td>"
      + "<td data-lab='Quantità'>" + (qMod ? "<span class='sv-qm'><input type='text' inputmode='decimal' class='sv-qin' data-sv-q='" + r.id + "' value='" + (manca ? "" : escA(inCampo(r.quantita))) + "' placeholder='" + (manca ? "Inserisci" : "quanto?") + "' maxlength='10' aria-label='" + (manca ? "Inserisci quantità di " : "Quantità di ") + escA(r.descrizione) + "'" + (U.occupato || U.generando ? " disabled" : "") + "> " + esc(r.unita) + "</span>"
        : manca ? "Da verificare" : esc(inCampo(r.quantita)) + " " + esc(r.unita)) + (r.manuale ? " <span class='p sm' title='Quantità scritta a mano: resta invariata negli aggiornamenti'>✎</span>" : "") + "</td>"
      + (costi ? "<td data-lab='Costo'>" + (manca ? "—" : r.costo != null ? eur2(r.costo) : "<span class='fl' title='Costo non disponibile per questo prodotto'>senza prezzo</span>") + "</td>" : "")
      + "<td data-lab='Per' class='p sm'>" + esc(contestoSpesa(r)) + "</td>"
      + "<td class='sv-spesa-check'><input type='checkbox' data-sv-chk='" + r.id + "'" + (r.confermata ? " checked" : "") + (!scrive || bloccato || manca || r.ricevuta_il ? " disabled" : "") + " aria-label='Comprato: " + escA(r.descrizione) + (r.ricevuta_il ? " (consegna registrata in Ordini)" : "") + "'></td></tr>";
  }
  return h + "</tbody></table></div>"
    + (o.spesa_il ? "<div class='p sm' style='margin-top:6px'>Ultimo calcolo: " + esc(M.dtIT ? M.dtIT(o.spesa_il) : "") + " per " + M.num(o.spesa_ospiti, 0) + " persone." + (costi ? " I costi sono ai prezzi dell’ultima fattura di quel momento." : "") + "</div>" : "") + conti() + "</div>";
}

/* IL FOOD COST DELL'INTERA FESTA (D-260): la lista della spesa (da comprare + comprata) piu' gli EXTRA scritti a mano. Con il costo a persona (livello 1) anche la
   percentuale sull'incasso. Gli extra sono un elenco di «cosa» + «quanto»: «50 cocktail in piu' rispetto al preventivo — 180 €». */
function foodCostHtml(o, righe, scrive) {
  const U = S.ui, ex = U.extra && U.extra.id === o.id ? U.extra.righe : (o.extra || []).map(x => ({ descrizione: x.descrizione, importo: inCampo(x.importo) }));
  const listaTot = righe.length ? righe.reduce((t, r) => t + (r.costo || 0), 0) : (o.lista_tot || 0);
  const extraTot = ex.reduce((t, x) => t + (numDa(x.importo) > 0 ? numDa(x.importo) : 0), 0);
  const fc = SV.foodCost({ lista_tot: listaTot, extra_tot: extraTot, ospiti: o.ospiti, speso: righe.length ? righe.filter(r => r.confermata).reduce((t, r) => t + (r.costo || 0), 0) : o.speso,
    n_senza_prezzo: righe.length ? righe.filter(r => r.costo == null).length : o.n_senza_prezzo, prezzo_persona: o.prezzo_persona, ospiti_contratto: o.ospiti_contratto });
  const eco = puo("economia");
  let h = "<div class='sv-fc'><div class='lab'>Food cost della festa</div><div class='grid g4'>"
    + kpi("Food cost totale", eur2(fc.tot), fc.perPersona != null ? eur2(fc.perPersona) + " a persona" : "")
    + kpi("Lista della spesa", eur2(fc.lista), righe.length ? righe.length + (righe.length === 1 ? " prodotto" : " prodotti") : "da generare")
    + kpi("Extra", eur2(fc.extra), ex.length ? ex.length + (ex.length === 1 ? " voce" : " voci") + " scritte a mano" : "nessuno")
    + (eco ? kpi("Sull'incasso", fc.pct != null ? M.num(fc.pct, 1) + " %" : "—", fc.incasso != null ? "su " + eur2(fc.incasso) : "senza costo a persona") : kpi("Già speso", eur2(fc.speso), "confermato + extra"))
    + "</div>" + (fc.senzaPrezzo ? "<div class='p sm'>" + fc.senzaPrezzo + (fc.senzaPrezzo === 1 ? " prodotto non ha" : " prodotti non hanno") + " un prezzo di fattura: il food cost è per difetto.</div>" : "");
  h += "<div class='sv-extra'><div class='lab' style='margin-top:10px'>Extra · acquisti oltre il preventivo</div>"
    + "<div class='p sm' style='margin:0 0 6px'>Una spesa di materia prima fuori dal menu: scrivi cos'è e quanto è costata (es. «50 cocktail in più rispetto al preventivo»). Entra nel food cost e nella materia prima spesa.</div>";
  if (!ex.length && !scrive) h += "<div class='fl'>Nessun extra.</div>";
  h += ex.map((x, i) => scrive
    ? "<div class='sv-ex-r'><input type='text' data-sv-ex='d' data-i='" + i + "' value='" + escA(x.descrizione) + "' maxlength='120' placeholder='Cos&rsquo;è' aria-label='Descrizione dell&rsquo;extra'>"
      + "<input type='text' inputmode='decimal' data-sv-ex='i' data-i='" + i + "' value='" + escA(x.importo) + "' maxlength='10' placeholder='€' aria-label='Importo dell&rsquo;extra'><button type='button' class='btn pv-mini' data-sv='extra-togli' data-i='" + i + "' title='Togli' aria-label='Togli questo extra'>✕</button></div>"
    : "<div class='sv-ex-r'><span>" + esc(x.descrizione) + "</span><b>" + eur2(numDa(x.importo)) + "</b></div>").join("");
  if (scrive) h += "<div class='sv-azioni' style='margin-top:6px'><button type='button' class='btn pv-mini' data-sv='extra-aggiungi'>+ Aggiungi un extra</button>"
    + (U.extra && U.extra.id === o.id ? "<button type='button' class='btn' data-sv='extra-salva'" + (U.occupato ? " disabled" : "") + ">Salva gli extra</button><button type='button' class='btn' data-sv='extra-annulla'>Annulla</button>" : "") + "</div>"
    + (U.extra && U.extra.id === o.id && U.extra.errore ? "<div class='note'>" + esc(U.extra.errore) + "</div>" : "");
  return h + "</div></div>";
}
const kpi = (lab, val, sub) => "<div class='card kpi'><div class='lab'>" + esc(lab) + "</div><div class='val'>" + val + "</div><div class='dl'>" + (sub ? esc(sub) : "&nbsp;") + "</div></div>";

async function aggiornaSpesa({ apertura = false } = {}) {
  const FC = window.MEDUZA_FOODCOST;
  const U = S.ui, id = U.sel;
  if (!U.spesaAperta || !id || U.generando || U.occupato || U.form || !puo("spesa")) return false;
  const prima = JSON.stringify([ordineDi(id), U.spesa, U.problemi, U.erroreSpesa]);
  let aggiorna = apertura;
  U.generando = true;
  if (apertura) { U.firmaSpesa = null; U.erroreSpesa = null; ridisegna(); }
  const radice = el("sv-root");
  const ancora = () => !!radice?.isConnected && window.MEDUZA_TAB?.() === "servizio" && U.sel === id && U.spesaAperta && !U.form;
  try {
    const j = await api(API + "?id=" + id, "GET");
    if (!ancora() || (!apertura && spesaInModifica())) return false;
    const o = (j.ordini || []).find(x => x.id === id);
    if (!o || o.stato === "annullata" || !j.puo?.spesa) { prendi(j); return false; }
    if (!FC?.puo() || !await FC.assicuraDistinte(true)) throw new Error("Non riesco a leggere le distinte del Food cost.");
    if (!ancora() || (!apertura && spesaInModifica())) return false;
    prendi(j);
    FC.rifaiIndice();
    const acc = { righe: [], problemi: [], avvisi: [] };
    for (const r of o.menu || []) {
      const { n, misura } = porzioniMenu(o, r);
      if (!(n > 0)) continue;
      if (misura) FC.fabbisogno(r.distinta, misura.q, r.nome + (r.tipo ? " · " + nomeMenu(r.tipo, o) : ""), acc);
      else acc.problemi.push(r.nome + (r.distinta ? ": distinta non disponibile." : ": distinta non collegata."));
    }
    const righe = acc.righe.map(r => ({ descrizione: r.descrizione, fornitore: r.fornitore || "", unita: r.unita || "", quantita: r.mancante ? 0.001 : r.quantita, costo: r.mancante || r.costo == null || !isFinite(r.costo) ? null : r.costo, per: r.per }));
    const corpo = { azione: "spesa-genera", id, ospiti: o.ospiti, menu_firma: SV.firmaMenu(o), righe };
    const firma = () => JSON.stringify([corpo, U.spesa]);
    if (U.firmaSpesa !== firma() || o.spesa_da_rigenerare) {
      const calcolo = await api(API, "POST", corpo);
      if (!ancora()) return false;
      prendi(calcolo); U.firmaSpesa = firma();
    }
    U.problemi = acc.problemi.concat(acc.avvisi); U.erroreSpesa = null;
    const validi = new Set((U.spesa?.righe || []).filter(ordinabile).map(r => r.id));
    U.selezione = new Set([...U.selezione].filter(id => validi.has(id)));
    return true;
  } catch (err) {
    if (ancora()) { U.erroreSpesa = err.message || String(err); U.firmaSpesa = null; }
    return false;
  } finally {
    U.generando = false;
    aggiorna ||= prima !== JSON.stringify([ordineDi(id), U.spesa, U.problemi, U.erroreSpesa]);
    if (ancora() && aggiorna && (!spesaInModifica() || apertura)) ridisegna();
  }
}
/* D-260: manda righe della lista agli Ordini del centro «Feste private» */
async function agliOrdini(fornitore) {
  const U = S.ui; if (U.occupato || U.generando || U.sel == null || !U.selezione.size) return;
  const id = U.sel;
  const firma = () => JSON.stringify((U.spesa?.righe || []).filter(r => ordinabile(r) && U.selezione.has(r.id) && (fornitore == null || r.fornitore === fornitore)).map(r => [r.id, r.quantita, r.unita, r.costo]));
  const prima = firma();
  if (!await aggiornaSpesa() || U.sel !== id || !U.spesaAperta) return;
  if (prima !== firma()) { U.msg = { ok: false, testo: "La lista è cambiata. Ricontrolla i prodotti e le quantità prima di inviare." }; return ridisegna(); }
  const righe = JSON.parse(prima).map(([id]) => id);
  if (!righe.length) return;
  U.occupato = true;
  ridisegna();
  const corpo = { azione: "spesa-ordini", id, righe, menu_firma: SV.firmaMenu(ordineDi(id)),
    attese: JSON.parse(prima).map(([id, quantita, unita]) => ({ id, quantita, unita: unita || "" })) };
  return posta(corpo).then(j => {
    const e = j.esito || {};
    U.selezione = new Set([...U.selezione].filter(id => (U.spesa?.righe || []).some(r => r.id === id && ordinabile(r))));
    U.msg = { ok: true, testo: M.num(e.inviate, 0) + (e.inviate === 1 ? " prodotto mandato" : " prodotti mandati") + " alla lista di «" + (e.centro || "Feste private") + "» in Ordini"
      + (e.centro_creato ? " (il centro è stato creato ora)" : "") + (e.gia ? "; " + M.num(e.gia, 0) + " c'erano già" : "") + (e.senza_fornitore ? "; " + M.num(e.senza_fornitore, 0) + " senza fornitore (scritti a mano) non si possono ordinare" : "")
      + (e.per_unita ? "; " + M.num(e.per_unita, 0) + " con un'unità diversa da quella già in lista: cambiala da Ordini" : "") + "." };
    if (window.MEDUZA_ORDINI && window.MEDUZA_ORDINI.carica) { try { window.MEDUZA_ORDINI.carica(true); } catch (x) { /* la pagina Ordini si rilegge da sola entrandoci */ } }
  }).catch(err => { U.msg = { ok: false, testo: "Non mandato agli Ordini: " + err.message }; })
    .finally(() => { U.occupato = false; ridisegna(); });
}
/* D-260: la quantita' di una riga scritta a mano; il server ricalcola il costo (stesso prezzo unitario) e la riga non si tocca piu' rigenerando */
function cambiaQuantita(idRiga, testo) {
  const U = S.ui; if (U.occupato || U.generando || U.sel == null) return;
  const r = U.spesa && U.spesa.righe.find(x => x.id === idRiga); if (!r) return;
  const q = numDa(testo);
  if (!(q > 0)) { U.msg = { ok: false, testo: "Quantità non valida: scrivi un numero maggiore di zero." }; return ridisegna(); }
  if (!SV.quantitaMancante(r) && Math.abs(q - r.quantita) < 0.0005) return;
  U.occupato = true;
  return posta({ azione: "spesa-quantita", id: U.sel, riga: idRiga, quantita: q }).then(() => { U.msg = null; })
    .catch(err => { U.msg = { ok: false, testo: "Quantità non salvata: " + err.message }; })
    .finally(() => { U.occupato = false; ridisegna(); });
}
function flag(righe, tutte, confermata) {
  const U = S.ui; if (U.occupato || U.generando || U.sel == null) return;
  U.occupato = true;
  const corpo = { azione: "spesa-flag", id: U.sel, confermata };
  if (tutte) corpo.tutte = true; else corpo.righe = righe;
  return posta(corpo).then(() => { U.msg = null; }).catch(err => { U.msg = { ok: false, testo: "Non salvato: " + err.message }; })
    .finally(() => { U.occupato = false; ridisegna(); });
}

/* ------------------------------------------------------------------ il modulo di una festa */
const salaForm = s => {
  const a = SV.datiSala(s, true), r = a.riservati;
  return { tavoli: a.tavoli ?? "", coperti: { ...a.coperti }, nomi_menu: { ...a.nomi_menu }, menu_rimossi: [...(a.menu_rimossi || [])], prezzi: Object.fromEntries(SV.tipiMenu(a).map(([k]) => [k, inCampo(a.prezzi?.[k])])), allestimento: { ...a.allestimento },
    servizi: Object.fromEntries(SV.SERVIZI.map(([k]) => [k, { ...a.servizi[k] }])), campi: a.campi.map(c => ({ ...c })),
    riservati: { ...r, referenti: (r.referenti || []).map(x => ({ ...x })), ...Object.fromEntries(SV.RISERVATI.map(([k]) => [k, { ...r[k], costo: inCampo(r[k]?.costo) }])) } };
};
const statoMenu = () => ({ aperti: new Set(), opzioniAperte: new Set(), cerca: {}, messaggi: {}, aggiunta: null, avviso: "" });
const vuoto = () => ({ id: null, data: "", titolo: "", cliente: "", cliente_email: "", cliente_telefono: "", cliente_indirizzo: "", acconto: "", stato: "confermata", ospiti_contratto: "", ospiti: "", prezzo: "", nota: "", menu: [], pannelli: statoMenu(), sala: salaForm(), errore: "" });
const daOrdine = o => ({ id: o.id, data: o.data, titolo: o.titolo, cliente: o.cliente || "", stato: o.stato, ospiti_contratto: String(o.ospiti_contratto), ospiti: String(o.ospiti),
  alphaStorico: o.alpha_storico === true || SV.alphaInUso(o.sala, o.menu),
  prezzo: o.prezzo_persona != null ? inCampo(o.prezzo_persona) : "", cliente_email: o.cliente_email || "", cliente_telefono: o.cliente_telefono || "", cliente_indirizzo: o.cliente_indirizzo || "",
  acconto: o.acconto != null ? inCampo(o.acconto) : "", nota: o.nota || "", menu: (o.menu || []).map(r => ({ sez: r.sez || "", nome: r.nome, distinta: r.distinta || null, q: inCampo(r.q), pax: r.pax ? String(r.pax) : "", um: r.um || "PORZ", tipo: r.tipo || "" })), pannelli: statoMenu(), sala: salaForm(o.sala), errore: "" });
const distinte = () => { const FC = window.MEDUZA_FOODCOST; try { return FC && FC.puo() ? FC.distinteDelMenu() : []; } catch (e) { return []; } };
const distNome = id => { const d = distinte().find(x => x.id === id); return d ? d.nome : ""; };
const menuDelForm = F => SV.tipiMenu(F.sala, F.menu, F.alphaStorico);
function leggiForm() {
  const F = S.ui.form; if (!F) return null;
  const v = id => { const e = el("sv-" + id); return e ? e.value : null; };
  for (const k of ["data", "titolo", "cliente", "cliente_email", "cliente_telefono", "cliente_indirizzo", "acconto", "stato", "nota"]) { const x = v(k); if (x != null) F[k] = x; }
  const oc = v("oc"), op = v("op"), pr = v("prezzo");
  if (oc != null) F.ospiti_contratto = oc; if (op != null) F.ospiti = op; if (pr != null) F.prezzo = pr;
  F.menu.forEach((r, i) => {
    if (v("m-" + i + "-pax") === "" && r.pax) r.q = "1";
    for (const k of ["sez", "q", "pax", "tipo"]) { const x = v("m-" + i + "-" + k); if (x != null) r[k] = x; }
  });
  for (const e of document.querySelectorAll("#sv-form [data-sv-menu-form]")) {
    const k = e.dataset.svMenuForm;
    e.open ? F.pannelli.aperti.add(k) : F.pannelli.aperti.delete(k);
    const txt = v("pick-" + k); if (txt != null) F.pannelli.cerca[k] = txt;
  }
  for (const e of document.querySelectorAll("#sv-form [data-sv-portata-opzioni]")) {
    const r = F.menu[Number(e.dataset.svPortataOpzioni)];
    if (r) e.open ? F.pannelli.opzioniAperte.add(r) : F.pannelli.opzioniAperte.delete(r);
  }
  const s = F.sala, p = s.riservati;
  const leggi = (obj, k, id) => { const x = el("sv-" + id); if (x) obj[k] = x.type === "checkbox" ? x.checked : x.value; };
  leggi(s, "tavoli", "tavoli");
  for (const [k] of menuDelForm(F)) { leggi(s.coperti, k, "cop-" + k); leggi(s.prezzi, k, "mp-" + k); leggi(s.nomi_menu, k, "nome-menu-" + k); }
  if (F.pannelli.aggiunta) leggi(F.pannelli.aggiunta, "nome", "nuovo-menu-nome");
  for (const [k] of SV.ALLESTIMENTO) leggi(s.allestimento, k, "all-" + k);
  for (const [k] of SV.SERVIZI) for (const f of ["attivo", "nota"]) leggi(s.servizi[k], f, "serv-" + k + "-" + f);
  s.campi.forEach((r, i) => { for (const f of ["titolo", "tipo", "attivo", "nota"]) leggi(r, f, "campo-" + i + "-" + f); });
  for (const k of ["festeggiato", "festeggiato_telefono", "festeggiato_email", "acconto_data", "acconto_modalita"]) leggi(p, k, k);
  for (const [k] of SV.RISERVATI) for (const f of ["costo", "modalita"]) leggi(p[k], f, "priv-" + k + "-" + f);
  p.referenti.forEach((r, i) => { for (const f of ["nome", "ruolo", "telefono", "email", "indirizzo"]) leggi(r, f, "ref-" + i + "-" + f); });
  return F;
}
function daForm(F) {
  const oc = intDa(F.ospiti_contratto), op = String(F.ospiti).trim() === "" ? null : intDa(F.ospiti);
  const menu = F.menu.filter(r => String(r.nome || "").trim() !== "" || r.distinta).map(r => ({ sez: r.sez || "", nome: String(r.nome || "").trim() || distNome(r.distinta), distinta: r.distinta || null,
    q: String(r.q).trim() === "" ? 1 : numDa(r.q), ...((r.um || "PORZ") === "PORZ" && r.distinta && String(r.pax || "").trim() !== "" ? { pax: intDa(r.pax) } : {}), um: r.um || "PORZ", tipo: r.tipo || "" }));
  const s = F.sala, tipi = menuDelForm(F), coperti = tipi.map(([k]) => String(s.coperti[k] ?? "").trim());
  const sala = { tavoli: s.tavoli === "" ? null : intDa(s.tavoli), ...(puo("allestimento") ? { allestimento: s.allestimento, servizi: s.servizi, campi: s.campi } : {}), nomi_menu: s.nomi_menu, menu_rimossi: s.menu_rimossi,
    coperti: ripartizionePresente(menu, coperti) ? Object.fromEntries(tipi.flatMap(([k], i) => (k === "alpha" || SV.menuPersonalizzato(k)) && !coperti[i] ? [] : [[k, coperti[i] === "" ? 0 : intDa(coperti[i])]])) : null };
  const x = { data: F.data, titolo: F.titolo, cliente: F.cliente, stato: F.stato, ospiti_contratto: oc, ospiti: op, menu, nota: F.nota, sala };
  if (puo("cliente")) {
    x.cliente_email = F.cliente_email || null; x.cliente_telefono = F.cliente_telefono || null; x.cliente_indirizzo = F.cliente_indirizzo || null;
    sala.riservati = { festeggiato: s.riservati.festeggiato, festeggiato_telefono: s.riservati.festeggiato_telefono, festeggiato_email: s.riservati.festeggiato_email, referenti: s.riservati.referenti };
  }
  if (puo("economia")) {
    const pz = tipi.map(([k]) => String(s.prezzi[k] ?? "").trim());
    sala.prezzi = pz.some(Boolean) ? Object.fromEntries(tipi.map(([k], i) => [k, pz[i] === "" ? null : numDa(pz[i])])) : null;
    const p = String(F.prezzo).trim(); x.prezzo_persona = p === "" ? null : numDa(p);
    const ac = String(F.acconto == null ? "" : F.acconto).trim(); x.acconto = ac === "" ? null : numDa(ac);
    sala.riservati = { ...sala.riservati, ...s.riservati, ...Object.fromEntries(SV.RISERVATI.map(([k]) => [k, { ...s.riservati[k], costo: s.riservati[k].costo.trim() === "" ? null : numDa(s.riservati[k].costo) }])) };
  }
  return x;
}
/* Ogni pannello cerca nella stessa lista Food cost: gruppi interi oppure singole distinte. */
const NOME_MENU = g => g.nome || "(senza gruppo)";
function gruppiMenu(dd) {
  const m = new Map();
  for (const d of dd) { const k = d.sezione || ""; if (!m.has(k)) m.set(k, { k, nome: d.sezione || "", dist: [] }); m.get(k).dist.push(d); }
  return [...m.values()].filter(g => g.nome).sort((a, b) => a.nome.localeCompare(b.nome, "it"));
}
const etMenu = g => "🍽 MENÙ · " + NOME_MENU(g) + " (" + g.dist.length + (g.dist.length === 1 ? " portata" : " portate") + ")";
const etPiatto = d => (d.sezione ? d.sezione + " · " : "") + d.nome;
function pickOpzioni(dd) {
  return gruppiMenu(dd).map(g => "<option value='" + escA(etMenu(g)) + "'>").join("") + dd.map(d => "<option value='" + escA(etPiatto(d)) + "'>").join("");
}
/* la sezione del menu di una portata: dal nome del gruppo se e' una sezione nota (Antipasti, Primi…), altrimenti dal nome della distinta, altrimenti vuota */
function sezioneDi(d) {
  const noto = t => SV.SEZIONI.find(x => piega(x) === piega(t || ""));
  const dalNome = noto(String(d.sezione || "").replace(/^[^A-Za-zÀ-ÿ]+/, "").trim()) || SV.SEZIONI.find(x => x !== "Altro" && new RegExp("\\b" + piega(x).replace(/i$/, "[io]") + "\\b").test(piega(d.nome)));
  return dalNome || "";
}
const rigaDa = (d, tipo) => ({ sez: sezioneDi(d), nome: d.nome, distinta: d.id, q: "1", pax: "", um: d.resa_um || "PORZ", tipo });
const nomeMenu = (tipo, o) => {
  const base = tipo === "alpha" ? "Alpha" : SV.TIPI_MENU.find(([k]) => k === tipo)?.[1] || "Tutti i coperti", nome = SV.nomeSceltoMenu(o, tipo);
  if (SV.menuPersonalizzato(tipo)) return nome || "Menù personalizzato";
  return nome && piega(nome) !== piega(base) ? base + " · " + nome : base;
};
const opzioni = (v, valori) => valori.map(([k, nome]) => "<option value='" + escA(k) + "'" + (k === v ? " selected" : "") + ">" + esc(nome) + "</option>").join("");
const tipiForm = F => [...(SV.menuRimosso(F.sala, "comune") ? [] : [["", NOMI_PANNELLI.comune]]),
  ...menuDelForm(F).map(([k, l]) => [k, SV.menuPersonalizzato(k) ? l : nomeMenu(k, F)])];
/* il testo scelto nella tendina -> aggiunge una portata o l'intero menu; null se non e' una voce della lista */
function aggiungiDaTesto(testo, tipo) {
  const U = S.ui, dd = distinte(), t = String(testo || "").trim();
  if (!t || !U.form || !tipiForm(U.form).some(([k]) => k === tipo)) return null;
  const gm = gruppiMenu(dd).find(g => etMenu(g) === t);
  if (gm) {
    const gia = new Set(U.form.menu.filter(r => (r.tipo || "") === tipo).map(r => r.distinta).filter(Boolean));
    const nuove = gm.dist.filter(d => !gia.has(d.id)).map(d => rigaDa(d, tipo));
    if (U.form.menu.length + nuove.length > SV.MAX_RIGHE_MENU) return { errore: "La festa può contenere al massimo " + SV.MAX_RIGHE_MENU + " portate." };
    U.form.menu.push.apply(U.form.menu, nuove);
    return { tipo: "menu", n: nuove.length, saltate: gm.dist.length - nuove.length, nome: NOME_MENU(gm) };
  }
  const d = dd.find(x => etPiatto(x) === t) || dd.find(x => piega(x.nome) === piega(t));
  if (!d) return null;
  if (U.form.menu.some(r => r.distinta === d.id && (r.tipo || "") === tipo)) return { tipo: "piatto", n: 0, saltate: 1, nome: d.nome };
  if (U.form.menu.length >= SV.MAX_RIGHE_MENU) return { errore: "La festa può contenere al massimo " + SV.MAX_RIGHE_MENU + " portate." };
  U.form.menu.push(rigaDa(d, tipo));
  return { tipo: "piatto", n: 1, saltate: 0, nome: d.nome };
}
function aggiungiAlPannello(k) {
  if (S.ui.occupato || !el("sv-pick-" + k)) return;
  const F = leggiForm(); if (!F) return;
  const r = aggiungiDaTesto(F.pannelli.cerca[k], k === "comune" ? "" : k);
  F.pannelli.messaggi[k] = r?.errore || (!r ? "Scegli una pietanza o un menù dall’elenco Food cost."
    : r.tipo === "menu" ? r.n + (r.n === 1 ? " portata aggiunta" : " portate aggiunte") + " da «" + r.nome + "»" + (r.saltate ? " · " + r.saltate + " già presenti" : "")
      : r.n ? "Aggiunto: " + r.nome : "«" + r.nome + "» è già in questo menù.");
  if (r && !r.errore) F.pannelli.cerca[k] = "";
  ridisegna(); el("sv-pick-" + k)?.focus({ preventScroll: true });
}
function confermaNuovoMenu() {
  const F = leggiForm(); if (!F?.pannelli.aggiunta || S.ui.occupato) return;
  const nome = SV.normalizzaNomeMenu(F.pannelli.aggiunta.nome);
  const usati = new Set([...SV.nomiMenuRiservati(menuDelForm(F).some(([k]) => k === "alpha")), ...Object.values(F.sala.nomi_menu).map(SV.normalizzaNomeMenu)].map(SV.chiaveNomeMenu));
  const troppi = SV.tipiMenu(F.sala).filter(([k]) => SV.menuPersonalizzato(k)).length >= SV.MAX_MENU_PERSONALIZZATI;
  const errore = !nome ? "Scrivi un nome per il menù (max 80 caratteri)." : usati.has(SV.chiaveNomeMenu(nome)) ? "Questo nome è già in uso." : troppi ? "Hai raggiunto il limite di menù personalizzati." : "";
  if (errore) {
    el("sv-nuovo-menu-errore").textContent = errore;
    const campo = el("sv-nuovo-menu-nome"); campo.setAttribute("aria-invalid", "true"); campo.focus();
    return;
  }
  let k;
  do { k = "extra-" + Array.from(window.crypto.getRandomValues(new Uint8Array(6)), n => n.toString(16).padStart(2, "0")).join(""); }
  while (Object.hasOwn(F.sala.nomi_menu, k));
  F.sala.nomi_menu[k] = nome;
  F.pannelli.aggiunta = null;
  F.pannelli.avviso = "Menù «" + nome + "» aggiunto.";
  F.pannelli.aperti.add(k);
  ridisegna(); el("sv-cop-" + k)?.focus();
}
function rimuoviMenu(k) {
  if (S.ui.occupato) return;
  const F = leggiForm(); if (!F) return;
  const tipo = k === "comune" ? "" : k, tipi = tipiForm(F);
  if (!tipi.some(([id]) => id === tipo)) return;
  const nome = k === "comune" ? NOMI_PANNELLI.comune : nomeMenu(tipo, F);
  const portate = F.menu.filter(r => (r.tipo || "") === tipo), coperti = tipo ? intDa(F.sala.coperti[k]) || 0 : 0;
  if (portate.length || coperti || String(F.sala.prezzi[k] || "").trim()) {
    const effetti = [portate.length ? portate.length + (portate.length === 1 ? " portata" : " portate") : "", coperti ? copertiCarta(coperti) + (coperti === 1 ? " assegnato" : " assegnati") : "", F.sala.prezzi[k] ? "il prezzo del menù" : ""].filter(Boolean);
    if (!window.confirm("Rimuovere «" + nome + "» da questa festa?\n\nVerranno rimossi: " + effetti.join(", ") + "." + (coperti ? " Riassegna i coperti rimasti senza menù prima di salvare, se usi ancora menù dedicati." : "") + "\n\nLe modifiche si applicano al salvataggio. Gli ordini già inviati restano invariati.")) return;
  }
  const cancellate = new Set(portate);
  F.menu = F.menu.filter(r => !cancellate.has(r));
  for (const r of portate) F.pannelli.opzioniAperte.delete(r);
  for (const m of [F.sala.nomi_menu, F.sala.coperti, F.sala.prezzi, F.pannelli.cerca, F.pannelli.messaggi]) delete m[k];
  if (!SV.menuPersonalizzato(k)) F.sala.menu_rimossi.push(k);
  F.pannelli.aperti.delete(k);
  F.pannelli.avviso = "«" + nome + "» rimosso dalla bozza. Salva la festa per confermare.";
  const ordine = tipi.map(([id]) => id || "comune"), i = ordine.indexOf(k);
  const vicino = ordine[i + 1] || ordine[i - 1];
  ridisegna(); (el("sv-rimuovi-menu-" + vicino) || el("sv-aggiungi-menu") || el("sv-menu-ripristina")?.querySelector("summary"))?.focus({ preventScroll: true });
}
function ripristinaMenu(k) {
  const F = leggiForm();
  if (!F || S.ui.occupato || k === "alpha" || !SV.menuRimosso(F.sala, k)) return;
  F.sala.menu_rimossi = F.sala.menu_rimossi.filter(id => id !== k);
  F.pannelli.aperti.add(k);
  F.pannelli.avviso = "«" + NOMI_PANNELLI[k] + "» ripristinato come pannello vuoto.";
  ridisegna(); (el("sv-cop-" + k) || el("sv-rimuovi-menu-" + k))?.focus();
}
function annullaNuovoMenu() {
  const F = leggiForm(); if (!F) return;
  F.pannelli.aggiunta = null;
  ridisegna(); el("sv-aggiungi-menu")?.focus({ preventScroll: true });
}
function pannelliSala(F, eco, campo) {
  const s = F.sala, p = s.riservati;
  const area = (id, titolo, val, max = 400, dis = false) => "<label class='fo-c'><span class='fl'>" + esc(titolo) + "</span><textarea id='sv-" + id + "' rows='2' maxlength='" + max + "'" + (dis ? " disabled placeholder='Spunta per scrivere la nota'" : "") + ">" + esc(val || "") + "</textarea></label>";
  const flag = (id, titolo, val, nota) => "<label><input type='checkbox' id='sv-" + id + "' data-sv-nota-flag='sv-" + nota + "' aria-controls='sv-" + nota + "'" + (val ? " checked" : "") + "> " + esc(titolo) + "</label>";
  const del = (azione, i, nome) => "<button type='button' class='btn pv-mini' data-sv='" + azione + "' data-i='" + i + "' aria-label='Rimuovi " + nome + "'>✕</button>";
  let h = "";
  if (puo("allestimento")) {
  h += "<fieldset class='sv-blocco'><legend>Allestimento</legend><div class='ft-griglia'>" + SV.ALLESTIMENTO.map(([k, l]) => area("all-" + k, l, s.allestimento[k])).join("") + "</div></fieldset>";
  h += "<fieldset class='sv-blocco'><legend>Musica e servizi</legend><div class='ft-griglia'>" + SV.SERVIZI.map(([k, l]) => "<div>" + flag("serv-" + k + "-attivo", l, s.servizi[k].attivo, "serv-" + k + "-nota") + area("serv-" + k + "-nota", "Dettagli · " + l, s.servizi[k].nota, 400, !s.servizi[k].attivo) + "</div>").join("") + "</div></fieldset>";
  h += "<fieldset class='sv-blocco'><legend>Campi personalizzati</legend><div class='p sm'>Aggiungi un flag o una nota con titolo per questa festa.</div>"
    + s.campi.map((r, i) => {
      const id = "campo-" + i + "-";
      return "<div class='sv-sottoblocco'><div class='ft-griglia'>" + campo(id + "titolo", "Titolo", r.titolo, " maxlength='80'")
        + "<label class='fo-c'><span class='fl'>Tipo</span><select id='sv-" + id + "tipo' data-sv-tipo-campo>" + opzioni(r.tipo, [["flag", "Flag"], ["nota", "Nota titolata"]]) + "</select></label></div>"
        + (r.tipo === "flag" ? flag(id + "attivo", "Attivo", r.attivo, id + "nota") : "") + area(id + "nota", r.tipo === "flag" ? "Dettagli (facoltativi)" : "Nota", r.nota, 600, r.tipo === "flag" && !r.attivo) + del("campo-togli", i, "campo") + "</div>";
    }).join("") + (s.campi.length < 24 ? "<button type='button' class='btn pv-mini' data-sv='campo-aggiungi'>+ Aggiungi campo</button>" : "") + "</fieldset>";
  }
  const metodo = " list='sv-metodi' maxlength='60'";
  if (eco) h += "<datalist id='sv-metodi'><option value='Contanti'><option value='Carta/POS'><option value='Bonifico'><option value='Assegno'><option value='Altro'></datalist>"
    + "<fieldset class='sv-blocco'><legend>Acconto e costi riservati · livello 1</legend><div class='ft-griglia'>"
    + campo("acconto", "Acconto versato (€)", F.acconto, " inputmode='decimal' placeholder='es. 200,00'")
    + "<label class='fo-c'><span class='fl'>Data acconto</span><input type='date' id='sv-acconto_data' value='" + escA(p.acconto_data || "") + "'></label>"
    + campo("acconto_modalita", "Modalità di pagamento acconto", p.acconto_modalita, metodo)
    + SV.RISERVATI.map(([k, l]) => campo("priv-" + k + "-costo", "Costo " + l + " (€)", p[k].costo, " inputmode='decimal'") + campo("priv-" + k + "-modalita", "Pagamento " + l, p[k].modalita, metodo)).join("")
    + "</div><div class='p sm'>I costi di DJ e cocktail sono informazioni interne, non modificano il prezzo del contratto.</div></fieldset>";
  if (!puo("cliente")) return h;
  return h + "<fieldset class='sv-blocco'><legend>Festeggiato e referenti</legend><div class='ft-griglia'>" + campo("festeggiato", "Nome del festeggiato", p.festeggiato, " maxlength='160'")
    + campo("festeggiato_telefono", "Telefono del festeggiato", p.festeggiato_telefono, " inputmode='tel' maxlength='40'")
    + campo("festeggiato_email", "E-mail del festeggiato", p.festeggiato_email, " inputmode='email' maxlength='120'") + "</div>"
    + p.referenti.map((a, i) => {
      const id = "ref-" + i + "-";
      return "<div class='sv-sottoblocco'><div class='ft-griglia'>" + campo(id + "nome", "Nome e cognome", a.nome, " maxlength='160'")
        + campo(id + "ruolo", "Ruolo (es. madre, padre, tutore)", a.ruolo, " maxlength='60'") + campo(id + "telefono", "Telefono", a.telefono, " inputmode='tel' maxlength='40'")
        + campo(id + "email", "E-mail", a.email, " inputmode='email' maxlength='120'") + campo(id + "indirizzo", "Indirizzo", a.indirizzo, " maxlength='200'") + "</div>" + del("ref-togli", i, "referente") + "</div>";
    }).join("") + (p.referenti.length < 8 ? "<button type='button' class='btn pv-mini' data-sv='ref-aggiungi'>+ Aggiungi genitore o referente</button>" : "") + "</fieldset>";
}
const NOMI_PANNELLI = { terra: "Menù Terra", mare: "Menù Mare", baby: "Menù Baby", alpha: "Alpha", comune: "Menù unico" };
function rigaMenuHtml(r, i, dd, F) {
  const distinta = dd.find(d => d.id === r.distinta), id = "sv-m-" + i;
  const quota = r.distinta && ((r.um || "PORZ") === "PORZ"
    ? "<label class='fo-c'>PAX per porzione (eccezione per questa festa)<input type='text' id='" + id + "-pax' value='" + escA(r.pax || "") + "' inputmode='numeric' maxlength='4' placeholder='" + (distinta?.persone || 1) + "'><span class='p sm'>Se vuoto, usa i PAX della distinta.</span></label>"
    : "<label class='fo-c'>Quantità a persona (" + esc(UNITA_MENU[r.um]) + ")<input type='text' id='" + id + "-q' value='" + escA(r.q) + "' inputmode='decimal' maxlength='8'></label>");
  return "<div class='sv-riga'><div class='sv-portata-testa'><div class='sv-piatto'><b>" + esc(r.nome) + "</b>"
    + "<div class='sv-misura' id='" + id + "-misura'>" + (r.distinta ? "" : "Distinta non collegata") + "</div></div>"
    + "<button type='button' class='btn pv-mini' data-sv='togli-riga' data-i='" + i + "' aria-label='Togli " + escA(r.nome) + "'>✕</button></div>"
    + "<div class='sv-portate-anteprima' id='" + id + "-portate'></div>"
    + "<details class='sv-portata-opzioni' data-sv-portata-opzioni='" + i + "'" + (F.pannelli.opzioniAperte.has(r) ? " open" : "") + "><summary>Opzioni portata</summary><div class='sv-menu-campi'>"
    + "<label class='fo-c'>Sezione<input type='text' id='" + id + "-sez' list='sv-sez-l' value='" + escA(r.sez) + "' placeholder='Es. Primi' maxlength='60' autocomplete='off'></label>"
    + "<label class='fo-c'>Sposta in<select id='" + id + "-tipo' data-sv-sposta-portata='" + i + "'>" + opzioni(r.tipo || "", tipiForm(F)) + "</select></label>"
    + (quota || "") + "</div></details></div>";
}
function menuPersoneHtml(F, dd, FC, eco) {
  const s = F.sala, tipi = menuDelForm(F), ripristinabili = s.menu_rimossi.filter(k => k !== "alpha"), raggiunto = tipi.filter(([k]) => SV.menuPersonalizzato(k)).length >= SV.MAX_MENU_PERSONALIZZATI;
  return "<div class='sv-menu-editor'><div class='sv-menu-intro'><h4>Menù della festa</h4><span id='sv-mp-stato' class='sv-mp-stato' role='status'></span>"
    + "<button type='button' id='sv-aggiungi-menu' class='btn' data-sv='nuovo-menu'" + (raggiunto || F.pannelli.aggiunta ? " disabled" : "") + ">+ Aggiungi menù</button></div>"
    + (puo("spesa") ? "<div class='sv-azioni sv-menu-spesa'>" + pulsanteSpesa("sv-menu-spesa", "menu-spesa", S.ui.occupato ? " disabled" : "") + "</div>" : "")
    + (raggiunto ? "<p class='p sm'>Puoi aggiungere fino a " + SV.MAX_MENU_PERSONALIZZATI + " menù personalizzati per festa.</p>" : "")
    + (F.pannelli.aggiunta ? "<div class='sv-menu-nuovo'><div class='sv-menu-cerca'><label class='fo-c'>Nome del nuovo menù<input type='text' id='sv-nuovo-menu-nome' maxlength='80' value='" + escA(F.pannelli.aggiunta.nome) + "' placeholder='Es. Vegetariano' aria-describedby='sv-nuovo-menu-errore' autocomplete='off'></label>"
      + "<button type='button' class='btn pri' data-sv='conferma-nuovo-menu'>Crea menù</button><button type='button' class='btn' data-sv='annulla-nuovo-menu'>Annulla</button></div><div id='sv-nuovo-menu-errore' class='p sm' role='alert'></div></div>" : "")
    + "<div class='p sm' role='status'>" + esc(F.pannelli.avviso) + "</div>"
    + "<p class='p sm'>Apri un menù, indica i suoi coperti e aggiungi le pietanze. Le quantità seguono i PAX delle distinte del Food cost.</p>"
    + (!FC ? "<p class='note'>Per aggiungere pietanze serve il permesso «Food cost — distinte».</p>" : "")
    + [...tipi, ...(SV.menuRimosso(s, "comune") ? [] : [[""]])].map(([tipo]) => {
      const k = tipo || "comune", personalizzato = SV.menuPersonalizzato(k);
      const righe = F.menu.map((r, i) => [r, i]).filter(([r]) => (r.tipo || "") === tipo);
      const campi = tipo ? "<div class='sv-menu-campi'><label class='fo-c'>Nome del menù<input type='text' id='sv-nome-menu-" + k + "' value='" + escA(s.nomi_menu[k] || "") + "' maxlength='80' placeholder='Es. Menù 14/12' autocomplete='off'></label>"
        + "<label class='fo-c'>Coperti (PAX)<input type='text' id='sv-cop-" + k + "' value='" + escA(s.coperti[k] ?? "") + "' inputmode='numeric' maxlength='4' placeholder='0' autocomplete='off'></label>"
        + (eco ? "<label class='fo-c'>Costo a persona (€)<input type='text' id='sv-mp-" + k + "' value='" + escA(s.prezzi[k] ?? "") + "' inputmode='decimal' maxlength='9' placeholder='Es. 45,00' autocomplete='off'></label>" : "") + "</div>"
        : "<p class='p sm'>Solo per portate servite a tutti o per una festa con un unico menù. I coperti sono quelli dell’intera festa.</p>";
      const cerca = FC ? "<div class='sv-menu-cerca'><label class='fo-c'>Cerca pietanza o menù intero<input type='text' id='sv-pick-" + k + "' data-sv-pick='" + k + "' list='sv-pick-l' autocomplete='off' value='" + escA(F.pannelli.cerca[k] || "") + "' placeholder='Cerca nel Food cost…'></label>"
        + "<button type='button' class='btn' data-sv='aggiungi-menu' data-k='" + k + "'>Aggiungi portate</button></div>" : "";
      return "<div class='sv-menu-riga'><details class='sv-menu-pannello' data-sv-menu-form='" + k + "'" + (F.pannelli.aperti.has(k) ? " open" : "") + "><summary><b id='sv-tipo-badge-" + k + "'>" + esc(personalizzato ? s.nomi_menu[k] : NOMI_PANNELLI[k]) + "</b>"
        + (personalizzato ? "" : "<span class='sv-menu-nome' id='sv-nome-badge-" + k + "'></span>") + "<span class='sv-menu-badge' id='sv-cop-badge-" + k + "'></span><span class='sv-menu-badge'>" + (righe.length ? righe.length + (righe.length === 1 ? " portata" : " portate") : "Vuoto") + "</span></summary>"
        + "<div class='sv-menu-corpo'>" + campi + cerca + "<div class='p sm' role='status'>" + esc(F.pannelli.messaggi[k] || "") + "</div>"
        + (righe.length ? "<div class='sv-menu'>" + righe.map(([r, i]) => rigaMenuHtml(r, i, dd, F)).join("") + "</div>" : "<p class='p sm sv-menu-vuoto'>Nessuna pietanza inserita.</p>") + "</div></details>"
        + "<button type='button' class='btn sv-menu-rimuovi' id='sv-rimuovi-menu-" + k + "' data-sv='rimuovi-menu' data-k='" + k + "' title='Rimuovi da questa festa' aria-label='Rimuovi " + escA(tipo ? nomeMenu(tipo, F) : NOMI_PANNELLI.comune) + " da questa festa'" + (S.ui.occupato ? " disabled" : "") + ">×</button></div>";
    }).join("")
    + (ripristinabili.length ? "<details class='sv-menu-ripristina' id='sv-menu-ripristina'><summary>Ripristina pannelli preimpostati</summary><div>"
      + ripristinabili.map(k => "<button type='button' id='sv-ripristina-menu-" + k + "' class='btn pv-mini' data-sv='ripristina-menu' data-k='" + k + "'>" + esc(NOMI_PANNELLI[k]) + "</button>").join("") + "</div></details>" : "")
    + (FC ? "<datalist id='sv-pick-l'>" + pickOpzioni(dd) + "</datalist>" : "")
    + "<datalist id='sv-sez-l'>" + SV.SEZIONI.map(s => "<option value='" + escA(s) + "'>").join("") + "</datalist></div>";
}
const ripartizionePresente = (menu, coperti) => coperti.some(x => x && intDa(x) !== 0) || (coperti.some(Boolean) && menu.some(r => r.tipo));
function aggiornaMenuPersone() {
  const st = el("sv-mp-stato"); if (!st || !S.ui.form) return;
  const F = leggiForm(), oc = intDa(F.ospiti_contratto), op = String(F.ospiti).trim() === "" ? oc : intDa(F.ospiti);
  const tipi = menuDelForm(F), n = tipi.map(([k]) => String(F.sala.coperti[k] ?? "").trim()), ins = ripartizionePresente(F.menu, n);
  const somma = n.reduce((t, x) => t + (intDa(x) || 0), 0), tot = isFinite(op) ? op : null;
  let testo = "", cls = "";
  if (!ins) testo = "Coperti per menù non assegnati";
  else if (n.some(x => x && !(intDa(x) <= SV.MAX_OSPITI))) { testo = "Verifica i coperti dei menù"; cls = "no"; }
  else if (tot == null) testo = M.num(somma, 0) + " persone assegnate";
  else if (somma === tot) { testo = "✓ " + M.num(somma, 0) + " di " + M.num(tot, 0) + " persone assegnate"; cls = "ok"; }
  else { testo = (somma < tot ? "mancano " + M.num(tot - somma, 0) : M.num(somma - tot, 0) + " in più") + " · " + M.num(somma, 0) + " di " + M.num(tot, 0); cls = "no"; }
  st.textContent = testo; st.className = "sv-mp-stato " + cls;
  for (const [k] of [...tipi, ...(SV.menuRimosso(F.sala, "comune") ? [] : [["comune"]])]) {
    const nome = String(F.sala.nomi_menu[k] || "").trim(), badge = el("sv-nome-badge-" + k);
    if (badge) badge.textContent = nome;
    else el("sv-tipo-badge-" + k).textContent = nome || "Menù personalizzato";
    el("sv-rimuovi-menu-" + k)?.setAttribute("aria-label", "Rimuovi " + (k === "comune" ? NOMI_PANNELLI.comune : nomeMenu(k, F)) + " da questa festa");
    const raw = String(F.sala.coperti[k] ?? "").trim(), q = k === "comune" ? tot : intDa(raw);
    el("sv-cop-badge-" + k).textContent = q != null && q <= SV.MAX_OSPITI ? M.num(q, 0) + " PAX" : raw ? "PAX non validi" : "PAX da indicare";
  }
  const etichette = new Map(tipiForm(F));
  for (const option of document.querySelectorAll("#sv-form [data-sv-sposta-portata] option")) {
    const t = etichette.get(option.value); if (t && option.textContent !== t) option.textContent = t;
  }
  const copertiValidi = v => Number.isInteger(v) && v >= 0 && v <= SV.MAX_OSPITI ? v : 0;
  const x = { ospiti: copertiValidi(tot), sala: { coperti: Object.fromEntries(tipi.map(([k], i) => [k, copertiValidi(intDa(n[i]))])) } };
  F.menu.forEach((r, i) => {
    if (!r.distinta) return;
    const campo = el("sv-m-" + i + "-misura"), sotto = el("sv-m-" + i + "-portate"), pax = r.pax ? intDa(r.pax) : null, q = numDa(r.q);
    if (!campo) return;
    const errore = r.pax && !(pax >= 1 && pax <= SV.MAX_OSPITI) ? "PAX non validi" : !pax && !(q > 0) ? "Quantità a persona non valida" : "";
    const portata = { ...r, q: errore ? 1 : q, pax: errore ? null : pax };
    const { n: coperti, misura } = porzioniMenu(x, portata);
    campo.textContent = errore || (misura ? misuraPortata(portata, coperti, misura) : "Distinta non disponibile");
    sotto.innerHTML = portateCollegateHtml(r, errore && misura ? { ...misura, fattore: 0 } : misura, coperti);
  });
}
function formHtml() {
  const F = S.ui.form, eco = puo("economia"), dd = distinte(), FC = window.MEDUZA_FOODCOST && window.MEDUZA_FOODCOST.puo();
  const campo = (id, lab, v, extra) => "<label class='fo-c'><span class='fl'>" + esc(lab) + "</span><input type='text' id='sv-" + id + "' value='" + escA(v == null ? "" : v) + "' autocomplete='off'" + (extra || "") + "></label>";
  let h = "<div class='card sv-form' id='sv-form'><div class='lab'>" + (F.id ? "Modifica la festa" : "Nuova festa") + "</div><div class='ft-griglia' style='margin-top:8px'>"
    + "<label class='fo-c'><span class='fl'>Data</span><input type='date' id='sv-data' value='" + escA(F.data) + "'></label>"
    + campo("titolo", "Occasione (es. «Compleanno 18 anni»)", F.titolo, " maxlength='160'")
    + campo("cliente", "Cliente / intestatario", F.cliente, " maxlength='160'")
    + (puo("cliente") ? campo("cliente_telefono", "Telefono del cliente", F.cliente_telefono, " inputmode='tel' maxlength='40'")
      + campo("cliente_email", "E-mail del cliente", F.cliente_email, " inputmode='email' maxlength='120'")
      + campo("cliente_indirizzo", "Indirizzo del cliente", F.cliente_indirizzo, " maxlength='200'") : "")
    + campo("oc", "Persone da contratto", F.ospiti_contratto, " inputmode='numeric' maxlength='4'")
    + campo("op", "Coperti presenti (vuoto = come da contratto)", F.ospiti, " inputmode='numeric' maxlength='4'")
    + "</div><div class='ft-griglia' style='margin-top:10px'>"
    + campo("tavoli", "Numero di tavoli", F.sala.tavoli, " inputmode='numeric' maxlength='4'")
    + (eco ? campo("prezzo", "Costo a persona (€) · solo livello 1", F.prezzo, " inputmode='decimal' placeholder='es. 45,00'") : "") + "</div>";
  if (eco) h += "<div class='sv-live' id='sv-tot'></div>";
  h += menuPersoneHtml(F, dd, FC, eco);
  h += pannelliSala(F, eco, campo);
  h += "<label class='fo-c' style='margin-top:10px'><span class='fl'>Note per la cucina</span><textarea id='sv-nota' rows='4' maxlength='2000'>" + esc(F.nota) + "</textarea></label>"
    + "<div style='margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center'><button type='button' class='btn' data-sv='salva'" + (S.ui.occupato ? " disabled" : "") + ">Salva</button>"
    + "<button type='button' class='btn' data-sv='annulla'>Annulla</button>"
    + (F.id ? "<button type='button' class='btn' data-sv='elimina' style='margin-left:auto'>Elimina</button>" : "") + "</div>"
    + "<div class='p sm' id='sv-esito' role='status' tabindex='-1'>" + esc(F.errore || "") + "</div></div>";
  return h;
}
/* i conti che si vedono mentre si scrive (solo livello 1) */
function aggiornaTot() {
  const box = el("sv-tot"); if (!box || !S.ui.form) return;
  const F = leggiForm(), oc = intDa(F.ospiti_contratto), op = String(F.ospiti).trim() === "" ? oc : intDa(F.ospiti), pr = numDa(F.prezzo);
  if (!(oc >= 1) || isNaN(op)) { box.innerHTML = ""; return; }
  const tipi = menuDelForm(F);
  const sala = { nomi_menu: F.sala.nomi_menu, coperti: Object.fromEntries(tipi.map(([k]) => [k, intDa(F.sala.coperti[k]) || 0])), prezzi: Object.fromEntries(tipi.map(([k]) => [k, numDa(F.sala.prezzi[k]) || null])) };
  const e = SV.economia({ ospiti_contratto: oc, ospiti: op, prezzo_persona: pr > 0 ? pr : null, sala });
  box.innerHTML = e.prezzo == null ? "<div class='p sm'>Scrivi il costo a persona per vedere il totale.</div>"
    : totaleHtml(e, { sala }) + (op < oc ? "<div class='p sm'>Partecipano meno persone del contratto: si fattura il contratto (" + M.num(oc, 0) + ").</div>" : "");
}

/* ------------------------------------------------------------------ pagina */
function corpo() {
  const U = S.ui;
  if (!schemaOk()) return "<div class='note'>⚠️ Gli ordini di servizio non sono ancora attivi su questo database: manca lo schema (lo applica il server con «sync.js --schema»). Finché non è fatto la pagina resta vuota.</div>";
  let h = "";
  if (S.srv.errore) h += "<div class='note'>⚠️ " + esc(S.srv.errore) + "</div>";
  if (U.msg) h += "<div id='sv-msg' role='status'><div class='" + (U.msg.ok ? "ok-msg" : "note") + "'>" + esc(U.msg.testo) + "</div></div>";
  if (U.form && puo("modifica")) return h + formHtml();
  const o = U.sel != null ? ordineDi(U.sel) : null;
  if (o) return h + dettaglioHtml(o);
  if (puo("modifica")) h += "<div style='margin:0 0 10px'><button type='button' class='btn' data-sv='nuovo'>+ Nuova festa</button></div>";
  return h + statHtml() + elencoHtml();
}
const spesaInModifica = () => !!document.activeElement?.matches("#sv-spesa input[type='text'], #sv-spesa textarea, #sv-spesa select");
function azzeraFesta() {
  Object.assign(S.ui, { sel: null, form: null, spesa: null, spesaAperta: false, stampaAperta: false, firmaSpesa: null, erroreSpesa: null,
    selezione: new Set(), esito: null, problemi: null, extra: null, ingAperti: new Set(), menuChiusi: new Set(), ricette: null, ricetteErrore: false });
}
async function caricaDistinteFesta(id) {
  const U = S.ui, o = ordineDi(id), FC = window.MEDUZA_FOODCOST;
  if (!FC || !o?.menu.some(r => r.distinta)) return;
  const radice = el("sv-root");
  const ancoraQui = () => !!radice?.isConnected && U.sel === id && !U.form;
  if (FC.puo() && await FC.assicuraDistinte()) {
    if (ancoraQui()) { U.ricette = null; U.ricetteErrore = false; FC.rifaiIndice(); ridisegna(); }
    return;
  }
  if (!ancoraQui()) return;
  try {
    const j = await api(API + "?id=" + id + "&ricette=1", "GET");
    if (!Array.isArray(j.ricette)) throw new Error("Distinte non disponibili.");
    if (ancoraQui()) { U.ricette = { id, mappa: new Map(j.ricette.map(r => [r.id, r])) }; U.ricetteErrore = false; }
  } catch { if (ancoraQui()) U.ricetteErrore = true; }
  if (ancoraQui()) ridisegna();
}
function sincronizzaServizio() {
  const U = S.ui;
  if (!el("sv-root") || window.MEDUZA_TAB?.() !== "servizio" || U.form || U.extra || U.occupato || spesaInModifica() || el("sv-vel-foglio")) return;
  if (U.spesaAperta) return aggiornaSpesa();
}
async function apriListaSpesa({ scorri = false } = {}) {
  const U = S.ui, id = U.sel;
  U.spesaAperta = true;
  await aggiornaSpesa({ apertura: true });
  if (U.sel !== id || !U.spesaAperta || U.form) return;
  const titolo = el("sv-spesa-titolo");
  titolo?.focus({ preventScroll: true });
  if (scorri) titolo?.scrollIntoView?.({ block: "start" });
}
function ridisegna() {
  const box = el("sv-corpo"); if (!box) return;
  const y = window.scrollY || 0, attivo = document.activeElement, f = attivo?.id;
  const selezioneRiga = attivo?.dataset?.svSel;
  const x = box.querySelector(".sv-spesa-scroll")?.scrollLeft || 0;
  box.innerHTML = corpo();
  const scroll = box.querySelector(".sv-spesa-scroll");
  if (scroll) { scroll.scrollLeft = x; if (attivo?.classList.contains("sv-spesa-scroll")) scroll.focus({ preventScroll: true }); }
  const seleziona = el("sv-seleziona-tutti");
  if (seleziona) seleziona.indeterminate = !seleziona.checked && (S.ui.spesa?.righe || []).some(r => ordinabile(r) && S.ui.selezione.has(r.id));
  if (S.ui.form) { aggiornaTot(); aggiornaMenuPersone(); }
  if (f && el(f) && el(f).tagName === "INPUT" && el(f).type === "search") { const i = el(f); i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (e) { /* senza cursore */ } }
  else if (f && /^(sv-stampa|sv-apri-spesa|sv-seleziona-tutti)$/.test(f)) el(f)?.focus({ preventScroll: true });
  else if (selezioneRiga) [...box.querySelectorAll("[data-sv-sel]")].find(x => x.dataset.svSel === selezioneRiga)?.focus({ preventScroll: true });
  if (y > 0 && (window.scrollY || 0) !== y) window.scrollTo(0, y);
}
V.servizio = function () {
  const h = "<div id='sv-root'><div id='sv-corpo'><div class='p fl'>Carico gli ordini di servizio…</div></div></div>";
  return { html: h, after: function () {
    if (!el("sv-root")) return;
    aggancia(el("sv-root"));
    carica(S.ui.spesaAperta ? S.ui.sel : null);
    /* le distinte servono al modulo e alla lista della spesa: si leggono in anticipo, se il permesso c'e' */
    const FC = window.MEDUZA_FOODCOST;
    if (FC && FC.puo()) FC.assicuraDistinte().then(() => { if (S.ui.form) { leggiForm(); ridisegna(); } });
  } };
};

function aggancia(root) {
  if (root.dataset.agganciato) return;
  root.dataset.agganciato = "1";
  const timer = setInterval(() => {
    if (!root.isConnected || window.MEDUZA_TAB?.() !== "servizio") return clearInterval(timer);
    if (!document.hidden) sincronizzaServizio();
  }, 15000);
  root.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.isComposing && e.target.matches("[data-sv-q]")) { e.preventDefault(); e.target.blur(); return; }
    if (e.key === "Enter" && !e.isComposing && e.target.dataset?.svPick) { e.preventDefault(); aggiungiAlPannello(e.target.dataset.svPick); return; }
    if (!e.isComposing && e.target.id === "sv-nuovo-menu-nome") {
      if (e.key === "Enter") { e.preventDefault(); confermaNuovoMenu(); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); annullaNuovoMenu(); return; }
    }
    if (e.key === "Escape" && S.ui.stampaAperta && e.target.closest("#sv-scelta-stampa, #sv-stampa")) {
      e.stopPropagation(); S.ui.stampaAperta = false; ridisegna(); el("sv-stampa")?.focus();
    }
  });
  let t = null;
  root.addEventListener("input", e => {
    const id = e.target.id;
    /* gli extra si scrivono nella memoria della pagina: il salvataggio parte da «Salva gli extra» */
    if (e.target.dataset && e.target.dataset.svEx && S.ui.extra) { const x = S.ui.extra.righe[Number(e.target.dataset.i)]; if (x) x[e.target.dataset.svEx === "d" ? "descrizione" : "importo"] = e.target.value; return; }
    if (id === "sv-q") { S.ui.cerca = e.target.value; clearTimeout(t); t = setTimeout(ridisegna, 150); return; }
    if (id === "sv-nuovo-menu-nome") { e.target.removeAttribute("aria-invalid"); el("sv-nuovo-menu-errore").textContent = ""; return; }
    if (S.ui.form && /^(sv-(oc|op|prezzo)$|sv-(cop|mp|nome-menu)-|sv-m-\d+-(pax|q)$)/.test(id || "")) { aggiornaTot(); aggiornaMenuPersone(); }
  });
  root.addEventListener("toggle", e => { if (e.target.id === "sv-stat") S.ui.statAperto = e.target.open;
    if (e.target.dataset?.svIng) e.target.open ? S.ui.ingAperti.add(e.target.dataset.svIng) : S.ui.ingAperti.delete(e.target.dataset.svIng);
    if (e.target.dataset?.svMenuVista) e.target.open ? S.ui.menuChiusi.delete(e.target.dataset.svMenuVista) : S.ui.menuChiusi.add(e.target.dataset.svMenuVista);
  }, true);
  root.addEventListener("change", e => {
    const id = e.target.id, U = S.ui;
    if (id === "sv-quali") { U.quali = e.target.value; return ridisegna(); }
    if (id === "sv-anno") { U.anno = e.target.value; return ridisegna(); }
    if (id === "sv-seleziona-tutti" || e.target.dataset?.svSel != null) {
      const checked = e.target.checked;
      if (id === "sv-seleziona-tutti") U.selezione = new Set(checked ? (U.spesa?.righe || []).filter(ordinabile).map(r => r.id) : []);
      else { const rid = Number(e.target.dataset.svSel); if (checked) U.selezione.add(rid); else U.selezione.delete(rid); }
      const t = el("sv-seleziona-tutti"), n = (U.spesa?.righe || []).filter(ordinabile).length;
      t.checked = n > 0 && U.selezione.size === n; t.indeterminate = U.selezione.size > 0 && U.selezione.size < n;
      if (id === "sv-seleziona-tutti") root.querySelectorAll("[data-sv-sel]:enabled").forEach(x => { x.checked = checked; });
      const blocco = U.occupato || U.generando || !!U.erroreSpesa || !!ordineDi(U.sel)?.spesa_da_rigenerare;
      const b = root.querySelector("[data-sv='ordini-selezionati']");
      b.disabled = !U.selezione.size || blocco;
      b.textContent = mandaSelezione(U.selezione.size);
      for (const b of root.querySelectorAll("[data-sv='ordini-fornitore']")) {
        const n = (U.spesa?.righe || []).filter(r => r.fornitore === b.dataset.f && ordinabile(r) && U.selezione.has(r.id)).length;
        b.hidden = !n;
        b.disabled = !n || blocco;
        b.textContent = mandaFornitore(n);
      }
      return;
    }
    if (e.target.dataset && e.target.dataset.svChk != null) { return flag([Number(e.target.dataset.svChk)], false, e.target.checked); }
    if (e.target.dataset && e.target.dataset.svQ != null) { return cambiaQuantita(Number(e.target.dataset.svQ), e.target.value); }
    if (e.target.dataset?.svNotaFlag && U.form) {
      const nota = el(e.target.dataset.svNotaFlag);
      if (nota) { nota.disabled = !e.target.checked; nota.placeholder = nota.disabled ? "Spunta per scrivere la nota" : ""; }
      return;
    }
    if (e.target.hasAttribute("data-sv-tipo-campo") && U.form) { leggiForm(); return ridisegna(); }
    if (e.target.dataset?.svSpostaPortata != null && U.form) {
      const F = leggiForm(), r = F.menu[Number(e.target.dataset.svSpostaPortata)];
      if (!r) return;
      const k = r.tipo || "comune";
      F.pannelli.aperti.add(k);
      ridisegna();
      el(id)?.focus();
    }
  });
  root.addEventListener("click", e => {
    const U = S.ui, t2 = e.target.closest("[data-sv]");
    if (!t2) return;
    /* una riga dell'elenco si apre da qualunque punto, ma non da un tasto o un campo che ha il suo compito */
    const a = t2.dataset.sv;
    if (a === "conti-festa" && puoContiFeste()) {
      FS.sel = U.sel;
      window.MEDUZA_NAV("centri-ricavo");
      return el("cr-feste-titolo")?.scrollIntoView?.({ block: "start" });
    }
    if (a === "apri") {
      if (U.occupato) return;
      const id = Number(t2.dataset.id); azzeraFesta(); U.sel = id; U.msg = null;
      ridisegna(); window.scrollTo && window.scrollTo(0, 0);
      caricaDistinteFesta(id);
      return;
    }
    if (a === "ricarica-distinte") return caricaDistinteFesta(U.sel);
    if (a === "filtro") { U.filtro = t2.dataset.k; return ridisegna(); }
    if (a === "cas") { U.dettaglio = U.dettaglio === t2.dataset.k ? null : t2.dataset.k; return ridisegna(); }
    if (a === "stampa") { U.stampaAperta = !U.stampaAperta; ridisegna(); (U.stampaAperta ? root.querySelector("[data-sv='stampa-cucina']") : el("sv-stampa"))?.focus(); return; }
    if (a === "stampa-cliente") { const o = ordineDi(U.sel); if (o && puo("economia") && !el("sv-vel-foglio")) stampaFoglio(o, true); return; }
    if (a === "stampa-cucina") {
      const o = ordineDi(U.sel); if (!o || U.occupato || U.generando || el("sv-vel-foglio")) return;
      U.occupato = true; t2.disabled = true;
      return api(API + "?id=" + o.id + "&ricette=1&stampa=1", "GET").then(j => {
        if (!Array.isArray(j.menu)) throw new Error("Composizione dei menù non disponibile.");
        if (U.sel === o.id && el("sv-root") === root) stampaFoglio({ ...o, ospiti: j.ospiti, menu: j.menu,
          sala: { tavoli: o.sala?.tavoli, coperti: j.coperti, nomi_menu: j.nomi_menu, menu_rimossi: j.menu_rimossi, ...j.dati_allestimento } }, false);
      }).catch(err => { U.msg = { ok: false, testo: "Stampa cucina: " + err.message }; ridisegna(); })
        .finally(() => { U.occupato = false; t2.disabled = false; });
    }
    if (a === "apri-spesa" || a === "riprova-spesa") {
      if (!puo("spesa") || U.occupato || U.generando) return;
      if (a === "apri-spesa" && U.spesaAperta) { U.spesaAperta = false; ridisegna(); el("sv-apri-spesa")?.focus(); return; }
      return apriListaSpesa();
    }
    if (a === "vai-ordini") return window.MEDUZA_ORDINI?.apriListaFeste();
    if (a === "ordini-selezionati") return agliOrdini();
    if (a === "ordini-fornitore") return agliOrdini(t2.dataset.f);
    if (a === "extra-aggiungi" || a === "extra-togli" || a === "extra-annulla" || a === "extra-salva") {
      const o = ordineDi(U.sel); if (!o || U.generando || U.occupato) return;
      if (a === "extra-annulla") { U.extra = null; return ridisegna(); }
      if (!U.extra || U.extra.id !== o.id) U.extra = { id: o.id, righe: (o.extra || []).map(x => ({ descrizione: x.descrizione, importo: inCampo(x.importo) })), errore: "" };
      if (a === "extra-aggiungi") { U.extra.righe.push({ descrizione: "", importo: "" }); return ridisegna(); }
      if (a === "extra-togli") { U.extra.righe.splice(Number(t2.dataset.i), 1); return ridisegna(); }
      if (U.occupato) return;
      const righe = U.extra.righe.filter(x => String(x.descrizione).trim() !== "" || String(x.importo).trim() !== "").map(x => ({ descrizione: String(x.descrizione).trim(), importo: numDa(x.importo) }));
      const v = SV.validaExtra(righe);
      if (v.errore) { U.extra.errore = "⚠ " + v.errore; return ridisegna(); }
      U.occupato = true;
      return posta({ azione: "spesa-extra", id: o.id, extra: v.extra }).then(() => { U.extra = null; U.msg = { ok: true, testo: "Extra salvati." }; })
        .catch(err => { if (U.extra) U.extra.errore = "⚠ non salvati: " + err.message; }).then(() => carica(o.id)).then(() => { U.occupato = false; ridisegna(); });
    }
    if (a === "elenco") { azzeraFesta(); U.msg = null; return ridisegna(); }
    if (["nuovo", "modifica", "salva", "menu-spesa", "elimina", "stato"].includes(a) && !puo("modifica")) return;
    if (a === "nuovo") { azzeraFesta(); U.form = vuoto(); U.msg = null; return ridisegna(); }
    if (a === "modifica") {
      const o = ordineDi(U.sel);
      if (o && !U.occupato && !U.generando) {
        U.form = daOrdine(o); U.msg = null; ridisegna();
        U.form.firmaIniziale = JSON.stringify(daForm(U.form));
      }
      return;
    }
    if (a === "annulla") { U.form = null; return ridisegna(); }
    if (["campo-aggiungi", "campo-togli", "ref-aggiungi", "ref-togli"].includes(a) && U.form) {
      const ref = a.startsWith("ref-");
      if (!(ref ? puo("cliente") : puo("allestimento"))) return;
      const s = leggiForm().sala, l = ref ? s.riservati.referenti : s.campi;
      if (a.endsWith("togli")) l.splice(Number(t2.dataset.i), 1);
      else if (l.length < (ref ? 8 : 24)) l.push(ref ? { nome: "", ruolo: "" } : { titolo: "", tipo: "nota", attivo: false, nota: "" });
      ridisegna();
      if (a.endsWith("aggiungi")) el("sv-" + (ref ? "ref-" : "campo-") + (l.length - 1) + (ref ? "-nome" : "-titolo"))?.focus();
      return;
    }
    if (a === "nuovo-menu" && U.form && !U.occupato) {
      const F = leggiForm();
      F.pannelli.aggiunta = { nome: "" }; F.pannelli.avviso = "";
      ridisegna(); el("sv-nuovo-menu-nome")?.focus(); return;
    }
    if (a === "annulla-nuovo-menu" && U.form) return annullaNuovoMenu();
    if (a === "conferma-nuovo-menu" && U.form) return confermaNuovoMenu();
    if (a === "rimuovi-menu" && U.form) return rimuoviMenu(t2.dataset.k);
    if (a === "ripristina-menu" && U.form) return ripristinaMenu(t2.dataset.k);
    if (a === "aggiungi-menu" && U.form) return aggiungiAlPannello(t2.dataset.k);
    if (a === "togli-riga" && U.form) {
      const F = leggiForm(), [r] = F.menu.splice(Number(t2.dataset.i), 1);
      if (r) F.pannelli.opzioniAperte.delete(r);
      return ridisegna();
    }
    if ((a === "salva" || a === "menu-spesa") && U.form) {
      const apriSpesa = a === "menu-spesa";
      if (U.occupato || (apriSpesa && (!puo("spesa") || U.generando))) return;
      const F = leggiForm();
      if (F.pannelli.aggiunta) {
        el("sv-nuovo-menu-errore").textContent = "Crea il nuovo menù o annulla prima di salvare la festa.";
        el("sv-nuovo-menu-nome").focus(); return;
      }
      const x = daForm(F);
      if (apriSpesa && F.id && JSON.stringify(x) === F.firmaIniziale) {
        U.form = null;
        return apriListaSpesa({ scorri: true });
      }
      const v = SV.valida(x, { prezzo: puo("economia"), cliente: puo("cliente"), allestimento: puo("allestimento"), alphaConPrezzo: F.alphaStorico });
      if (v.errore) { F.errore = "⚠ " + v.errore; ridisegna(); if (apriSpesa) el("sv-esito")?.focus(); return; }
      if (apriSpesa && !window.confirm("Salvare la festa e aprire la lista della spesa aggiornata?")) return;
      U.occupato = true; F.errore = "salvo…"; ridisegna();
      const corpoP = Object.assign({ azione: "ordine", id: F.id || undefined, menu_personalizzati: true }, v.ordine);
      if (!puo("economia")) delete corpoP.prezzo_persona;
      return posta(corpoP).then(async j => {
        U.form = null; U.sel = j.id || F.id || null; U.msg = { ok: true, testo: "Festa salvata." };
        U.menuChiusi.clear(); U.ingAperti.clear(); U.ricette = null; U.ricetteErrore = false;
        if (U.sel && puo("spesa")) await carica(U.sel);
        if (U.sel) await caricaDistinteFesta(U.sel);
      })
        .catch(err => { F.errore = "⚠ non salvata: " + err.message; }).then(async () => {
          U.occupato = false; ridisegna();
          if (apriSpesa) { if (!U.form && U.sel && puo("spesa")) return apriListaSpesa({ scorri: true }); el("sv-esito")?.focus(); }
          if (!U.form && U.spesaAperta) await aggiornaSpesa({ apertura: true });
          if (!U.form && ordineDi(U.sel)?.menu.length) el("sv-menu-titolo")?.focus();
        });
    }
    if (a === "elimina" && U.form && U.form.id) {
      if (U.occupato || !confirm("Eliminare questa festa e la sua lista della spesa? Non si può rifare (si può annullare dal Registro modifiche per 15 giorni).")) return;
      U.occupato = true; const F = U.form;
      return posta({ azione: "ordine-elimina", id: F.id }).then(() => { U.form = null; U.sel = null; U.msg = { ok: true, testo: "Festa eliminata." }; })
        .catch(err => { F.errore = "⚠ non eliminata: " + err.message; }).then(() => { U.occupato = false; ridisegna(); });
    }
    if (a === "stato") {
      if (U.occupato || U.generando || U.sel == null) return;
      const stato = t2.dataset.s;
      if (stato === "annullata" && !confirm("Annullare la festa? I prodotti già mandati agli Ordini non vengono ritirati automaticamente.")) return;
      U.occupato = true; ridisegna();
      return posta({ azione: "ordine-stato", id: U.sel, stato }).then(() => { U.msg = { ok: true, testo: "Festa " + SV.NOME_STATO[stato].toLowerCase() + "." }; })
        .catch(err => { U.msg = { ok: false, testo: "Non cambiato: " + err.message }; }).then(() => { U.occupato = false; ridisegna(); });
    }
  });
}

const puoContiFeste = () => {
  const s = window.MEDUZA_SESSIONE;
  return s?.locale === "meduza" && s.fonte !== "chat" && (s.livello === 1 || s.fonte === "env") && M.puo("cassa") && M.puo("accessi");
};
const FS = { sel: null, dati: null, richiesta: null, stato: "tutte", edit: null, occupato: false };
const API_FESTE = API + "?economia=1";
const festeRoot = () => document.querySelector("#s-centri-ricavo.on #cr-feste");
const moneta = x => x == null ? "—" : eur2(x);
const rigaConti = (lab, v) => "<tr><th scope='row'>" + esc(lab) + "</th><td class='n'>" + moneta(v) + "</td></tr>";
const inputEuro = (lab, name, n) => "<label><span>" + esc(lab) + "</span><input name='" + escA(name) + "' type='text' inputmode='decimal' maxlength='14' value='" + escA(inCampo(n)) + "'></label>";
const inputTesto = (lab, name, v, max = 60, tipo = "text") => "<label><span>" + esc(lab) + "</span><input name='" + escA(name) + "' type='" + tipo + "' maxlength='" + max + "' value='" + escA(v || "") + "'></label>";
function quadroFesta(o) {
  const e = SV.economia(o), fc = SV.foodCost(o), p = o.sala?.riservati || {};
  const stimato = o.n_righe > 0 || fc.extra > 0 ? fc.tot : null;
  const speso = o.n_confermate > 0 || fc.extra > 0 ? fc.speso : null;
  const margine = e.totale != null && speso != null && !o.n_senza_costo ? SV.r2(e.totale - speso) : null;
  return "<h4>" + esc(o.titolo) + "</h4><p class='sm'>" + esc(dIT(o.data)) + " · " + M.num(o.ospiti_contratto) + " a contratto · " + M.num(o.ospiti) + " coperti registrati</p>"
    + "<table class='st-t' aria-label='Economia della festa'><tbody>" + rigaConti("Valore da contratto", e.base) + rigaConti("Extra per presenze", e.extraTot)
    + rigaConti("Totale calcolato", e.totale) + rigaConti("Acconto registrato", o.acconto) + rigaConti("Saldo da contratto", e.totale == null ? null : Math.max(0, SV.r2(e.totale - (o.acconto || 0))))
    + rigaConti("Food cost stimato della lista (extra inclusi)", stimato) + rigaConti("Materia prima confermata (extra inclusi)", speso)
    + rigaConti("Margine sulla materia prima, da totale calcolato", margine)
    + SV.RISERVATI.map(([k, lab]) => p[k]?.costo == null ? "" : rigaConti("Costo " + lab + " (separato dal margine)", p[k].costo)).join("") + "</tbody></table>"
    + (o.n_senza_prezzo || o.spesa_da_rigenerare ? "<p class='note'>Lista da verificare: ci sono prezzi mancanti o coperti e menù da aggiornare.</p>" : "")
    + (o.extra?.length ? "<p class='sm'>Extra materia prima: " + o.extra.map(x => esc(x.descrizione) + " · " + moneta(x.importo)).join("; ") + "</p>" : "")
    + "<p class='sm'>Il totale è calcolato dal contratto e dalle presenze: non è un incasso verificato, né un consuntivo contabile.</p>"
    + "<div class='sv-azioni'><button type='button' class='btn pri' data-cr-festa='modifica'>Modifica importi</button> <button type='button' class='btn' data-cr-festa='stampa'>Stampa conferma cliente</button></div>";
}
function editorFesta(o) {
  const p = o.sala?.riservati || {};
  return "<h4>Modifica importi · " + esc(o.titolo) + "</h4><form class='cr-festa-form'>"
    + "<fieldset><legend>Contratto e acconto</legend>" + inputEuro("Prezzo a persona (€)", "prezzo", o.prezzo_persona)
    + (o.sala?.coperti ? SV.tipiMenu(o.sala, o.menu).map(([k, nome]) => inputEuro("Prezzo " + (SV.nomeSceltoMenu(o, k) || nome) + " (€)", "menu-" + k, o.sala.prezzi?.[k])).join("") : "")
    + inputEuro("Acconto (€)", "acconto", o.acconto) + inputTesto("Data acconto", "acconto_data", p.acconto_data, 10, "date") + inputTesto("Modalità acconto", "acconto_modalita", p.acconto_modalita) + "</fieldset>"
    + "<fieldset><legend>Altri costi</legend>" + SV.RISERVATI.map(([k, lab]) => inputEuro("Costo " + lab + " (€)", "costo-" + k, p[k]?.costo) + inputTesto("Pagamento " + lab, "modo-" + k, p[k]?.modalita)).join("") + "</fieldset>"
    + "<fieldset><legend>Extra materia prima</legend><div class='cr-extra'>" + (o.extra || []).map(x => rigaExtraFesta(x)).join("") + "</div>"
    + "<button type='button' class='btn pv-mini' data-cr-festa='extra'>Aggiungi extra</button></fieldset>"
    + "<div class='sv-azioni'><button type='submit' class='btn pri'>Salva importi</button> <button type='button' class='btn' data-cr-festa='annulla'>Annulla</button></div>"
    + "<p class='sm' role='status' tabindex='-1'></p></form>";
}
function rigaExtraFesta(x = {}) {
  return "<div class='cr-extra-riga'>" + inputTesto("Descrizione", "extra-desc", x.descrizione, 120) + inputEuro("Importo (€)", "extra-imp", x.importo)
    + "<button type='button' class='btn pv-mini' data-cr-festa='rimuovi' aria-label='Rimuovi questa spesa extra'>Rimuovi</button></div>";
}
const sceltaFesta = () => FS.dati?.ordini?.find(o => o.id === FS.sel);
function mostraFeste(root) {
  const box = root.querySelector(".cr-feste-corpo"), d = FS.dati;
  if (!d || FS.edit) return;
  if (d.schema_ok === false) { box.textContent = "Dati delle feste non disponibili."; return; }
  const tutte = d.ordini || [], l = tutte.filter(o => o.stato !== "annullata" && (FS.stato === "tutte" || o.stato === FS.stato));
  const o = sceltaFesta(), st = SV.statistiche(l, null, ["confermata", "svolta"]);
  const confrontabili = SV.statistiche(l.filter(x => !x.n_senza_costo), null, ["confermata", "svolta"]).fc;
  const info = [["Feste", M.num(st.feste)], ["Coperti registrati", M.num(st.persone)], ["Valore calcolato delle feste", st.conPrezzo ? moneta(st.incassato) : "—"],
    ["Materia prima confermata", st.conSpesa ? moneta(st.speso) : "—"],
    ["Food cost sul totale calcolato", confrontabili.pct == null ? "—" : M.num(confrontabili.pct, 1) + "%"],
    ["Margine sulla materia prima", moneta(confrontabili.resta)]];
  box.innerHTML = "<dl class='cam-kpi cr-kpi'>" + info.map(([lab, v]) => "<div class='card'><dt>" + lab + "</dt><dd>" + v + "</dd></div>").join("") + "</dl>"
    + "<p class='sm'>Food cost % e margine includono solo le feste con totale calcolato e costi confermati valorizzati. Gli extra di materia prima sono inclusi.</p>"
    + "<label class='fo-c'><span>Mostra feste</span><select data-cr-feste-filtro>" + [["tutte", "Svolte e da svolgere"], ["svolta", "Svolte"], ["confermata", "Da svolgere"]]
      .map(([k, t]) => "<option value='" + k + "'" + (k === FS.stato ? " selected" : "") + ">" + t + "</option>").join("") + "</select></label>"
    + (l.length ? "<div class='cr-feste-tab'><table class='st-t'><thead><tr><th scope='col'>Festa</th><th scope='col' class='n'>Totale calcolato</th></tr></thead><tbody>" + l.map(x => "<tr><th scope='row'><button type='button' class='btn pv-mini' data-cr-festa='apri' data-id='" + x.id + "' aria-pressed='" + (x === o) + "'>" + esc(x.titolo) + "</button> <small>" + esc(dIT(x.data)) + " · " + esc(SV.NOME_STATO[x.stato]) + "</small></th><td class='n'>" + moneta(SV.economia(x).totale) + "</td></tr>").join("") + "</tbody></table></div>"
      : "<p class='sm'>Nessuna festa per questa scelta.</p>")
    + (o && l.includes(o) ? "<div class='cr-festa-dettaglio' tabindex='-1'>" + quadroFesta(o) + "</div>" : "");
}
function caricaFeste(root) {
  const richiesta = FS.richiesta = {}, stato = root.querySelector(".cr-feste-stato");
  stato.textContent = "Caricamento delle feste…";
  root.querySelector("[data-cr-festa='riprova']").hidden = true;
  return api(API_FESTE, "GET").then(j => {
    if (FS.richiesta !== richiesta || !root.isConnected) return;
    if (!Array.isArray(j.ordini)) throw Error("Risposta non valida");
    FS.dati = j;
    stato.textContent = "";
    mostraFeste(root);
  }).catch(() => {
    if (FS.richiesta !== richiesta || !root.isConnected) return;
    stato.textContent = "Feste non caricate.";
    root.querySelector("[data-cr-festa='riprova']").hidden = false;
  });
}
function salvaFestaUI(root, form) {
  const o = sceltaFesta(); if (!o || FS.occupato) return;
  const f = new FormData(form), t = k => String(f.get(k) || "").trim(), n = k => t(k) ? numDa(t(k)) : null;
  const prezzi = o.sala?.coperti ? Object.fromEntries(SV.tipiMenu(o.sala, o.menu).map(([k]) => [k, n("menu-" + k)])) : {};
  const riservati = { acconto_data: t("acconto_data"), acconto_modalita: t("acconto_modalita"), ...Object.fromEntries(SV.RISERVATI.map(([k]) => [k, { costo: n("costo-" + k), modalita: t("modo-" + k) }])) };
  const extra = [...form.querySelectorAll(".cr-extra-riga")].map(r => ({ descrizione: r.querySelector("[name=extra-desc]").value.trim(), valore: r.querySelector("[name=extra-imp]").value.trim() }))
    .filter(x => x.descrizione || x.valore).map(x => ({ descrizione: x.descrizione, importo: numDa(x.valore) }));
  const prezzo_persona = n("prezzo"), acconto = n("acconto"), stato = form.querySelector("[role=status]");
  if ([prezzo_persona, acconto, ...Object.values(prezzi), ...SV.RISERVATI.map(([k]) => riservati[k].costo), ...extra.map(x => x.importo)].some(Number.isNaN)) {
    stato.textContent = "Controlla gli importi inseriti."; stato.focus(); return;
  }
  FS.occupato = true;
  form.querySelectorAll("button").forEach(b => b.disabled = true); stato.textContent = "Salvataggio…";
  api(API_FESTE, "POST", { azione: "salva-economia", id: o.id, prezzo_persona, acconto, prezzi, riservati, extra }).then(j => {
    if (!root.isConnected) return;
    FS.dati = j; FS.edit = null; mostraFeste(root);
    root.querySelector(".cr-feste-stato").textContent = "Importi salvati.";
    root.querySelector("[data-cr-festa='modifica']")?.focus();
  }).catch(e => {
    if (form.isConnected) { stato.textContent = e.message; stato.focus(); form.querySelectorAll("button").forEach(b => b.disabled = false); }
  }).finally(() => { FS.occupato = false; });
}
function montaFeste(host) {
  if (!host || !puoContiFeste()) return;
  host.innerHTML = "<div class='card cr-feste' id='cr-feste' role='region' aria-labelledby='cr-feste-titolo'><h3 id='cr-feste-titolo' tabindex='-1'>Feste private</h3>"
    + "<p class='sm'>Contratti, acconti e costi degli eventi registrati in Ordini di servizio. Il prospetto include tutte le date ed è separato dai totali ZMenu: i contratti non vengono sommati alla cassa.</p>"
    + "<p class='sm cr-feste-stato' role='status'></p><button type='button' class='btn pv-mini' data-cr-festa='riprova' hidden>Riprova</button><div class='cr-feste-corpo'></div></div>";
  const root = host.firstElementChild;
  root.addEventListener("change", e => {
    if (e.target.hasAttribute("data-cr-feste-filtro") && !FS.edit) { FS.stato = e.target.value; FS.sel = null; mostraFeste(root); root.querySelector("[data-cr-feste-filtro]")?.focus(); }
  });
  root.addEventListener("submit", e => { if (e.target.matches(".cr-festa-form")) { e.preventDefault(); salvaFestaUI(root, e.target); } });
  root.addEventListener("click", e => {
    const b = e.target.closest("[data-cr-festa]"); if (!b || FS.occupato) return;
    const a = b.dataset.crFesta;
    if (a === "riprova") return caricaFeste(root);
    if (a === "apri") { if (FS.edit) return; FS.sel = Number(b.dataset.id); mostraFeste(root); root.querySelector(".cr-festa-dettaglio")?.focus(); return; }
    const o = sceltaFesta(), box = root.querySelector(".cr-festa-dettaglio"); if (!o || !box) return;
    if (a === "modifica") { FS.edit = o.id; root.querySelector("[data-cr-feste-filtro]").disabled = true; box.innerHTML = editorFesta(o); box.querySelector("input")?.focus(); }
    if (a === "annulla") { FS.edit = null; mostraFeste(root); root.querySelector("[data-cr-festa='modifica']")?.focus(); }
    if (a === "stampa") { if (!el("sv-vel-foglio")) stampaFoglio(o, true); }
    if (a === "extra") { const l = box.querySelector(".cr-extra"); l.insertAdjacentHTML("beforeend", rigaExtraFesta()); l.lastElementChild.querySelector("input")?.focus(); }
    if (a === "rimuovi") { b.closest(".cr-extra-riga")?.remove(); box.querySelector("[data-cr-festa='extra']")?.focus(); }
  });
  FS.stato = "tutte"; FS.edit = null; FS.dati = null; caricaFeste(root);
}
window.MEDUZA_FESTE_RICAVI = { monta: montaFeste, esci: () => {
  if (FS.occupato || el("sv-vel-foglio")) return false;
  if (FS.edit && !confirm("Uscire senza salvare gli importi della festa?")) return false;
  FS.sel = null; FS.richiesta = null; FS.dati = null; FS.edit = null; return true;
}, inModifica: () => !!festeRoot() && !!(FS.edit || FS.occupato || el("sv-vel-foglio")) };
window.MEDUZA_SERVIZIO_UI = { sincronizza: sincronizzaServizio, esci: azzeraFesta,
  inModifica: () => !!el("sv-root") && !!(S.ui.form || S.ui.extra || S.ui.occupato || S.ui.generando || el("sv-vel-foglio")), _stato: S, _filtrati: filtrati };
})();
