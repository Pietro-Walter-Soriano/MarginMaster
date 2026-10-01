/* MEDUZA — pannello Accessi (D-072). Lo vede solo il livello 1.
 *
 * Non usa il payload DATA: legge e scrive /api/accessi.
 *   GET  — utenti, catalogo dei permessi, matrice per livello
 *   POST — crea / modifica / password / permessi
 *
 * OGNI SALVATAGGIO RIDISEGNA DALLA RISPOSTA DEL SERVER, non da cio' che si e' cliccato:
 * l'API restituisce lo stato riletto dal database. Se il salvataggio non va, la casella
 * torna com'era e il motivo resta scritto; una casella spuntata che il database non ha
 * sarebbe un permesso che Tony crede tolto e che invece c'e' ancora.
 *
 * Le regole (chi puo' cosa, niente auto-declassamento, lunghezza password) stanno nel
 * server. Qui si ripetono solo per non offrire un clic che verrebbe rifiutato.
 */
(function () {
"use strict";
const V = window.VIEWS = window.VIEWS || {};
const M = window.MEDUZA;
/* Escape COMPLETO, apici compresi: M.esc non li tocca, e qui i nomi (testo libero scritto
   dal dirigente) finiscono anche dentro attributi. */
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dtIT = M && M.dtIT ? M.dtIT : s => String(s || "");

const S = {
  dati: null, errore: null, caricando: false, occupato: false,
  msg: null,                 // { ok, html } ultimo esito, a schermo finche' non se ne produce un altro
  form: { nome: "", username: "", livello: "3", password: "", usernameAMano: false },
  edit: null,                // la scheda "Modifica" aperta: { username, nome, nuovo, password, pwOrig }
  vedi: {},                  // username -> true: password mostrata in chiaro (solo account di emergenza)
  reg: { aperto: false, righe: null, caricando: false, errore: null },   // registro modifiche (D-074)
};

/* ------------------------------------------------------------------ helper */
function api(metodo, corpo) {
  const opt = { method: metodo, credentials: "same-origin", headers: { "Accept": "application/json" } };
  if (corpo) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(corpo); }
  return fetch("/api/accessi", opt).then(r => {
    if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
    return r.json().catch(() => ({})).then(j => {
      if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status);
      return j;
    });
  });
}

/* Password proposta: 12 caratteri senza quelli che si confondono a voce o a mano
   (0/O, 1/l/I), a gruppi di 4. La si detta a una persona in cucina: deve potersi leggere.
   Solo crypto.getRandomValues: senza, il campo resta vuoto e la si scrive a mano —
   Math.random non e' un generatore di password. */
function generaPassword() {
  const c = window.crypto;
  if (!c || !c.getRandomValues) return "";
  const ALF = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = new Uint32Array(12);
  c.getRandomValues(b);
  let s = "";
  for (let i = 0; i < b.length; i++) s += ALF[b[i] % ALF.length];
  return s.slice(0, 4) + "-" + s.slice(4, 8) + "-" + s.slice(8, 12);
}

/* "Mario Rossi" -> "mario.rossi": lo username si propone dal nome finche' non lo si tocca. */
function usernameDa(nome) {
  return String(nome).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .trim().replace(/\s+/g, ".").replace(/[^a-z0-9._-]/g, "").replace(/^[._-]+/, "").slice(0, 32);
}

function sezione() { return document.getElementById("s-accessi"); }
function visibile() { const s = sezione(); return !!(s && s.classList.contains("on")); }

/* Ridisegna SOLO questa sezione, e solo se e' quella aperta: una risposta che arriva dopo
   un cambio di scheda non deve ridisegnare la pagina sotto le mani di chi sta scrivendo
   in un'altra vista. */
function dipingi() {
  if (!visibile()) return;
  const s = sezione();
  s.innerHTML = contenuto();
  aggancia();
}

function carica() {
  S.caricando = true;
  api("GET").then(d => { S.dati = d; S.errore = null; })
    .catch(e => { S.errore = e.message; })
    .then(() => { S.caricando = false; dipingi(); });
}

/** Un POST. Ritorna una promessa di true/false; l'esito va in S.msg. */
function posta(corpo, esito) {
  if (S.occupato) return Promise.resolve(false);
  S.occupato = true;
  S.msg = null;
  dipingi();
  return api("POST", corpo).then(j => {
    S.msg = { ok: true, html: esito };
    if (j.rilettura_fallita) carica();       // salvato, ma la rilettura no: si rilegge a parte
    else S.dati = j;
    return true;
  }).catch(e => {
    S.msg = { ok: false, html: "Non salvato: " + esc(e.message) };
    return false;
  }).then(r => { S.occupato = false; dipingi(); return r; });
}

/* ------------------------------------------------------------------ disegno */
const NOMI_LIV = { 1: "Livello 1 · dirigente", 2: "Livello 2", 3: "Livello 3" };

function contenuto() {
  let h = "<div class='sh'>Accessi<span class='mod'>solo livello 1</span></div>"
    + "<div class='sd'>Chi entra nel gestionale e cosa vede. Ogni modifica vale dal clic "
    + "successivo della persona: non serve che esca e rientri.</div>";

  if (S.caricando && !S.dati) return h + "<div class='card' style='padding:28px;text-align:center'>Carico…</div>";
  if (S.errore && !S.dati)
    return h + "<div class='card' style='color:var(--bad);padding:16px'>" + esc(S.errore)
      + " <button class='btn' id='acc-riprova' style='margin-left:10px'>Riprova</button></div>";
  const d = S.dati;
  if (!d) return h;
  const io = d.io || {};

  if (io.fonte === "env") {
    h += "<div class='note'>Sei entrato con l'account di assistenza <b>" + esc(io.utente) + "</b>: "
      + "fai tutto quello che fa un livello 1 e in più vedi la <b>password</b> di ciascuno, nella colonna "
      + "che compare solo a te. <b>Modifica</b> cambia nome, utente e password di chiunque, anche dei "
      + "livelli 1. Usa le password proposte (↻): una scelta a mano potrebbe essere quella che la "
      + "persona usa anche altrove, e qui resterebbe leggibile.</div>";
  }

  if (S.msg) {
    h += "<div class='card' role='status' style='margin-bottom:14px;border-left:3px solid "
      + (S.msg.ok ? "var(--ok)" : "var(--bad)") + "'>" + S.msg.html + "</div>";
  }

  h += tabellaUtenti(d, io) + formNuovo(d) + matricePermessi(d) + registro() + comeFunziona();
  return h;
}

function tabellaUtenti(d, io) {
  const ut = d.utenti || [];
  let h = "<div class='sh'>Utenti</div>";
  if (!ut.length) {
    return h + "<div class='card' style='padding:20px;text-align:center'>Nessun utente ancora. "
      + "Crea il primo qui sotto.</div>";
  }
  const dis = S.occupato ? " disabled" : "";
  const env = io.fonte === "env";
  h += "<div class='card'><div class='tw'><table class='rsp'><thead><tr>"
    + "<th>Nome</th><th>Utente</th>" + (env ? "<th>Password</th>" : "")
    + "<th>Livello</th><th>Stato</th><th>Ultimo accesso</th><th>Ultima modifica</th><th></th>"
    + "</tr></thead><tbody>";
  for (const u of ut) {
    const io_ = io.fonte === "db" && u.username === io.utente;
    const liv = "<select data-acc-liv='" + esc(u.username) + "'" + dis
      + (io_ ? " disabled title='Non puoi cambiare il tuo livello'" : "") + ">"
      + [1, 2, 3].map(l => "<option value='" + l + "'" + (u.livello === l ? " selected" : "") + ">"
        + esc(NOMI_LIV[l]) + "</option>").join("") + "</select>";
    const stato = u.attivo ? "<span class='pill g'>attivo</span>" : "<span class='pill a'>disattivato</span>";
    const azioni = "<span style='display:inline-flex;gap:6px;flex-wrap:wrap;justify-content:flex-end'>"
      + "<button class='btn' data-acc-mod='" + esc(u.username) + "'" + dis + ">Modifica</button>"
      + (io_ ? "" : "<button class='btn' data-acc-att='" + esc(u.username) + "' data-v='" + (u.attivo ? "0" : "1")
        + "'" + dis + ">" + (u.attivo ? "Disattiva" : "Riattiva") + "</button>")
      + "</span>";
    h += "<tr" + (u.attivo ? "" : " style='opacity:.6'") + ">"
      + "<td data-lab=''>" + esc(u.nome) + (io_ ? " <span class='mod'>sei tu</span>" : "") + "</td>"
      + "<td data-lab='Utente'><span class='mono'>" + esc(u.username) + "</span></td>"
      + (env ? "<td data-lab='Password'>" + cellaPassword(u) + "</td>" : "")
      + "<td data-lab='Livello'>" + liv + "</td>"
      + "<td data-lab='Stato'>" + stato + "</td>"
      + "<td data-lab='Ultimo accesso'>" + (u.ultimo_accesso ? esc(dtIT(String(u.ultimo_accesso))) : "mai") + "</td>"
      /* Chi ha toccato per ultimo questo account (D-074). `aggiornato_da` e' vuoto sugli
         account creati prima che la colonna esistesse: si dice, non si inventa. */
      + "<td data-lab='Ultima modifica'>" + (u.aggiornato_da
          ? esc(u.aggiornato_da) + "<div class='sm' style='color:var(--tx3)'>"
            + esc(u.aggiornato ? dtIT(String(u.aggiornato)) : "") + "</div>"
          : "<span style='color:var(--tx3)'>—</span>") + "</td>"
      + "<td data-lab=''>" + azioni + "</td></tr>";
  }
  return h + "</tbody></table></div></div>" + schedaModifica(d, io);
}

/* Solo per l'account di emergenza: il server manda `password` solo a lui. Nascosta finche'
   non si clicca, perche' il pannello si apre anche con qualcuno accanto. */
function cellaPassword(u) {
  if (u.password == null)
    return "<span class='sm' style='color:var(--tx3)' title='Impostata prima che le password si potessero "
      + "rileggere, o con un segreto diverso: scrivine una nuova da Modifica'>non disponibile</span>";
  const aperta = !!S.vedi[u.username];
  return "<span class='mono'>" + (aperta ? esc(u.password) : "••••••••") + "</span>"
    + "<button class='btn' data-acc-vedi='" + esc(u.username) + "' style='margin-left:8px'>"
    + (aperta ? "Nascondi" : "Mostra") + "</button>";
}

/* "Modifica": nome, utente e password di una persona, salvati insieme (tutto o niente, lato
   server). Per l'account di emergenza la password parte da quella attuale; per il LV1 del
   database parte vuota = "non cambiarla", perche' lui non la puo' leggere. */
function schedaModifica(d, io) {
  const e = S.edit;
  if (!e) return "";
  const u = (d.utenti || []).find(x => x.username === e.username);
  if (!u) { S.edit = null; return ""; }
  const io_ = io.fonte === "db" && u.username === io.utente;
  const campo = "font:inherit;width:100%;box-sizing:border-box";
  const dis = S.occupato ? " disabled" : "";
  return "<div class='card' id='acc-e-card' style='margin-top:12px;border-left:3px solid var(--acc)'>"
    + "<div style='font-weight:600;margin-bottom:10px'>Modifica " + esc(u.nome) + "</div>"
    + "<div style='display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px'>"
    + "<div><label class='fl2' for='acc-e-nome'>Nome e cognome</label>"
    + "<input type='text' id='acc-e-nome' maxlength='60' autocomplete='off' value='" + esc(e.nome) + "' style='" + campo + "'></div>"
    + "<div><label class='fl2' for='acc-e-user'>Utente (per entrare)</label>"
    + "<input type='text' id='acc-e-user' maxlength='32' autocomplete='off' autocapitalize='none' spellcheck='false' value='"
    + esc(e.nuovo) + "' style='" + campo + "'" + (io_ ? " disabled title='Il tuo utente lo cambia un altro livello 1'" : "") + "></div>"
    + "<div><label class='fl2' for='acc-e-pw'>Password (almeno " + (d.min_password || 10) + " caratteri)</label>"
    + "<span style='display:flex;gap:6px'><input type='text' id='acc-e-pw' maxlength='200' autocomplete='off' spellcheck='false' value='"
    + esc(e.password) + "' placeholder='vuota = non cambiarla' style='" + campo + "' class='mono'>"
    + "<button class='btn' id='acc-e-gen' type='button' title='Proponi una password nuova'>↻</button></span></div>"
    + "</div>"
    + "<div style='margin-top:12px;display:flex;gap:12px;align-items:center;flex-wrap:wrap'>"
    + "<button class='btn' id='acc-e-salva' style='background:var(--acc);color:var(--su-acc,#06101d);border:0;font-weight:600'"
    + dis + ">Salva</button>"
    + "<button class='btn' id='acc-e-annulla' type='button'>Annulla</button>"
    + "<span class='sm' style='color:var(--tx3)'>Cambiare utente o password chiude subito le sessioni aperte di "
    + esc(u.nome) + ".</span></div></div>";
}

function formNuovo(d) {
  const f = S.form;
  if (!f.password) f.password = generaPassword();
  const campo = "font:inherit;width:100%;box-sizing:border-box";
  const dis = S.occupato ? " disabled" : "";
  return "<div class='sh'>Nuovo utente</div>"
    + "<div class='card'><div style='display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px'>"
    + "<div><label class='fl2' for='acc-n-nome'>Nome e cognome</label>"
    + "<input type='text' id='acc-n-nome' maxlength='60' autocomplete='off' value='" + esc(f.nome) + "' style='" + campo + "'></div>"
    + "<div><label class='fl2' for='acc-n-user'>Utente (per entrare)</label>"
    + "<input type='text' id='acc-n-user' maxlength='32' autocomplete='off' autocapitalize='none' spellcheck='false' value='"
    + esc(f.username) + "' style='" + campo + "'></div>"
    + "<div><label class='fl2' for='acc-n-liv'>Livello</label>"
    + "<select id='acc-n-liv' style='" + campo + "'>"
    + [3, 2, 1].map(l => "<option value='" + l + "'" + (String(l) === f.livello ? " selected" : "") + ">"
      + esc(NOMI_LIV[l]) + "</option>").join("") + "</select></div>"
    + "<div><label class='fl2' for='acc-n-pw'>Password (almeno " + (d.min_password || 10) + " caratteri)</label>"
    + "<span style='display:flex;gap:6px'><input type='text' id='acc-n-pw' maxlength='200' autocomplete='off' spellcheck='false' value='"
    + esc(f.password) + "' style='" + campo + "' class='mono'>"
    + "<button class='btn' id='acc-n-gen' type='button' title='Proponi un’altra password'>↻</button></span></div>"
    + "</div>"
    + "<div style='margin-top:12px;display:flex;gap:12px;align-items:center;flex-wrap:wrap'>"
    + "<button class='btn' id='acc-n-crea' style='background:var(--acc);color:var(--su-acc,#06101d);border:0;font-weight:600'"
    + dis + ">Crea utente</button>"
    + "<span class='sm' style='color:var(--tx3)'>La password si vede solo adesso: comunicala di persona. "
    + "Se si perde, se ne imposta una nuova.</span></div></div>";
}

function matricePermessi(d) {
  const cat = d.catalogo || [];
  const liv = d.livelli || {};
  const quanti = l => (d.utenti || []).filter(u => u.livello === l && u.attivo).length;
  const nomeDi = id => { const p = cat.find(x => x.id === id); return p ? p.nome : id; };
  const dis = S.occupato ? " disabled" : "";
  let h = "<div class='sh'>Cosa vede ogni livello</div>"
    + "<div class='sd'>Il livello 1 ha sempre tutto e non si può limitare. Le caselle dei livelli 2 e 3 "
    + "si salvano al clic.</div>"
    + "<div class='card'><div class='tw'><table class='rsp'><thead><tr><th>Permesso</th>"
    + "<th style='text-align:center'>Livello 1</th>"
    + "<th style='text-align:center'>Livello 2 <span class='sm'>(" + quanti(2) + " attivi)</span></th>"
    + "<th style='text-align:center'>Livello 3 <span class='sm'>(" + quanti(3) + " attivi)</span></th>"
    + "</tr></thead><tbody>";
  for (const p of cat) {
    h += "<tr><td data-lab=''><b>" + esc(p.nome) + "</b><div class='sm' style='color:var(--tx3);margin-top:3px'>"
      + esc(p.desc) + "</div></td>"
      + "<td data-lab='Livello 1' style='text-align:center'><input type='checkbox' checked disabled "
      + "title='Il livello 1 ha sempre tutto'></td>";
    for (const l of [2, 3]) {
      const L = liv[l] || { effettivi: {}, salvati: {}, dettagli: {} };
      const eff = !!(L.effettivi && L.effettivi[p.id]);
      const bloccato = p.dipende && !(L.effettivi && L.effettivi[p.dipende]);
      const det = L.dettagli && L.dettagli[p.id];
      const tit = bloccato ? "Richiede «" + nomeDi(p.dipende) + "»"
        : det ? "Modificato da " + (det.da || "?") + " il " + dtIT(String(det.aggiornato))
        : "Valore predefinito";
      h += "<td data-lab='Livello " + l + "' style='text-align:center'>"
        + "<input type='checkbox' data-acc-perm='" + esc(p.id) + "' data-liv='" + l + "'"
        + (eff ? " checked" : "") + (bloccato ? " disabled" : dis) + " title='" + esc(tit) + "'"
        + " aria-label='" + esc(p.nome + " — livello " + l) + "'>"
        + (bloccato ? "<div class='sm' style='color:var(--tx3)'>richiede «" + esc(nomeDi(p.dipende)) + "»</div>" : "")
        + "</td>";
    }
    h += "</tr>";
  }
  return h + "</tbody></table></div></div>";
}

/* ------------------------------------------------- registro modifiche (D-074)
 * Ogni scrittura che arriva dal gestionale lascia una riga, e qui si legge. Sta nel pannello
 * Accessi e non in una scheda a se': i campi `da`/`a` contengono prezzi e fornitori, quindi
 * chi legge il registro sta leggendo dati contabili. Metterlo altrove vorrebbe dire aggirare
 * il permesso «Dati contabili» passando dalla finestra.
 *
 * Si carica SOLO all'apertura del riquadro: sono le ultime 100 scritture del tenant, e
 * chiederle a ogni ridisegno del pannello sarebbe una richiesta in piu' per una tabella che
 * si consulta quando serve. */
const NOMI_ENT = {
  preparazione: "Scheda di tracciabilità", prezzi_base: "Prezzo di riferimento",
  utente: "Utente", permesso: "Permessi di un livello",
};
const CAMPI_IT = {
  nome: "Nome", data_prep: "Data preparazione", lotto_interno: "Lotto interno", note: "Note",
  allergeni: "Allergeni", conservazione: "Conservazione", ingredienti: "Numero di ingredienti",
  password: "Password", livello: "Livello", attivo: "Attivo", username: "Utente",
  prezzo: "Prezzo", unita: "Unità", nota: "Promemoria",
  contabili: "Dati contabili", promemoria: "Promemoria", prezzi_base: "Prezzi base",
  tracciabilita: "Tracciabilità — vedere", tracciabilita_modifica: "Tracciabilità — compilare",
};
const AZIONI = { crea: "ha creato", modifica: "ha modificato", cancella: "ha cancellato" };

function valAudit(v) {
  if (v === null || v === undefined || v === "") return "<i style='color:var(--tx3)'>(vuoto)</i>";
  if (Array.isArray(v)) return v.length ? esc(v.join(", ")) : "<i style='color:var(--tx3)'>(nessuno)</i>";
  if (v === true) return "sì";
  if (v === false) return "no";
  return esc(String(v));
}

function registro() {
  let h = "<div class='sh'>Registro modifiche</div>"
    + "<div class='sd'>Ogni salvataggio fatto dal gestionale, con chi l'ha fatto e cosa ha "
    + "cambiato. Non si può correggere né cancellare: è un registro, non un promemoria.</div>";
  const aperto = S.reg.aperto;
  h += "<div class='card'><button class='btn' id='acc-reg-t'>"
    + (aperto ? "Nascondi" : "Mostra le ultime modifiche") + "</button>";
  if (!aperto) return h + "</div>";
  if (S.reg.caricando && !S.reg.righe) return h + "<div style='padding:14px 0'>Carico…</div>";
  if (S.reg.errore) return h + "<div style='padding:14px 0;color:var(--bad)'>" + esc(S.reg.errore) + "</div>";
  const r = S.reg.righe || [];
  if (!r.length) return h + "<div style='padding:14px 0;color:var(--tx3)'>Nessuna modifica registrata.</div>";
  h += "<div class='tw' style='margin-top:12px'><table class='rsp'><thead><tr>"
    + "<th>Quando</th><th>Chi</th><th>Cosa</th><th>Che cosa è cambiato</th>"
    + "</tr></thead><tbody>";
  for (const x of r) {
    const campi = x.campi && typeof x.campi === "object" ? Object.keys(x.campi) : [];
    const det = campi.length
      ? campi.map(k => "<div>" + esc(CAMPI_IT[k] || k) + ": " + valAudit(x.campi[k].da)
          + " <span style='color:var(--tx3)'>→</span> <b>" + valAudit(x.campi[k].a) + "</b></div>").join("")
      : "<span style='color:var(--tx3)'>—</span>";
    h += "<tr><td data-lab='Quando' style='white-space:nowrap'>" + esc(dtIT(String(x.quando))) + "</td>"
      + "<td data-lab='Chi'>" + esc(x.chi)
      + (x.fonte === "env" ? " <span class='mod'>assistenza</span>" : "") + "</td>"
      + "<td data-lab='Cosa'>" + esc(AZIONI[x.azione] || x.azione) + " · "
      + esc(NOMI_ENT[x.entita] || x.entita)
      + (x.etichetta ? "<div class='sm' style='color:var(--tx3)'>" + esc(x.etichetta) + "</div>" : "")
      + "</td>"
      + "<td data-lab='Che cosa è cambiato' class='sm'>" + det + "</td></tr>";
  }
  return h + "</tbody></table></div></div>";
}

function caricaRegistro() {
  S.reg.caricando = true;
  fetch("/api/audit?limite=100", { credentials: "same-origin" })
    .then(r => {
      if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
      return r.json().catch(() => ({})).then(j => {
        if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status);
        return j;
      });
    })
    .then(j => { S.reg.righe = j.righe || []; S.reg.errore = null; })
    .catch(e => { S.reg.errore = "Registro non disponibile: " + e.message; })
    .then(() => { S.reg.caricando = false; dipingi(); });
}

function comeFunziona() {
  return "<div class='sh'>Da sapere</div><div class='card sm' style='font-size:12.5px;line-height:1.6'>"
    + "<b>«Dati contabili» è un blocco unico.</b> Cruscotto, Articoli, Alert, Confronto, "
    + "Promemoria e le altre schede contabili leggono gli stessi numeri: chi ne vede una li riceve tutti "
    + "(fatturato, costi, margini, prezzi dei fornitori). Per questo non si concedono una per una.<br>"
    + "<b>Nessun utente si cancella</b>: si disattiva. Il suo nome resta sulle schede di tracciabilità "
    + "che ha compilato, e una scheda HACCP firmata da nessuno non va bene.<br>"
    + "<b>Cambiare utente o password</b>, o <b>disattivare</b>, chiude subito le sessioni aperte di quella "
    + "persona, anche su un telefono dimenticato acceso.</div>";
}

/* ------------------------------------------------------------------ azioni */
function aggancia() {
  const s = sezione();
  if (!s) return;
  const reg = document.getElementById("acc-reg-t");
  if (reg) reg.onclick = () => {
    S.reg.aperto = !S.reg.aperto;
    /* Si ricarica ogni volta che si apre, non solo la prima: un registro mostrato dalla
       cache di dieci minuti prima nasconderebbe proprio la modifica che si sta cercando. */
    if (S.reg.aperto) { S.reg.righe = null; dipingi(); caricaRegistro(); }
    else dipingi();
  };

  const rip = document.getElementById("acc-riprova");
  if (rip) rip.onclick = () => { S.errore = null; carica(); dipingi(); };
  if (!S.dati) return;

  const nome = document.getElementById("acc-n-nome"), user = document.getElementById("acc-n-user");
  const livN = document.getElementById("acc-n-liv"), pw = document.getElementById("acc-n-pw");
  /* Il form vive in S.form: un salvataggio della matrice ridisegna la sezione, e senza
     questo cancellerebbe cio' che si stava scrivendo. */
  if (nome) nome.oninput = () => {
    S.form.nome = nome.value;
    if (!S.form.usernameAMano && user) { S.form.username = usernameDa(nome.value); user.value = S.form.username; }
  };
  if (user) user.oninput = () => { S.form.username = user.value; S.form.usernameAMano = !!user.value; };
  if (livN) livN.onchange = () => { S.form.livello = livN.value; };
  if (pw) pw.oninput = () => { S.form.password = pw.value; };
  const gen = document.getElementById("acc-n-gen");
  if (gen) gen.onclick = () => { S.form.password = generaPassword(); if (pw) pw.value = S.form.password; };

  const crea = document.getElementById("acc-n-crea");
  if (crea) crea.onclick = () => {
    const f = S.form, l = +f.livello, username = f.username.trim().toLowerCase(), pass = f.password;
    if (!f.nome.trim() || !username) { S.msg = { ok: false, html: "Servono nome e utente." }; return dipingi(); }
    if (pass.length < (S.dati.min_password || 10)) {
      S.msg = { ok: false, html: "La password deve avere almeno " + (S.dati.min_password || 10) + " caratteri." };
      return dipingi();
    }
    /* Una conferma annullata deve dirlo: senza messaggio il clic sembra andato, e se il
       browser blocca le finestre di conferma confirm() risponde "no" senza mostrare niente. */
    if (l === 1 && !confirm(f.nome.trim() + " sarà livello 1: vedrà tutto e potrà gestire gli accessi di tutti, anche i tuoi. Confermi?")) {
      S.msg = { ok: false, html: "Non creato: la conferma è stata annullata. Se la domanda non è comparsa, "
        + "il browser blocca le finestre di conferma di questo sito: riattivale e riprova." };
      return dipingi();
    }
    const env = S.dati.io && S.dati.io.fonte === "env";
    const esito = "Creato <b>" + esc(f.nome.trim()) + "</b> (" + esc(NOMI_LIV[l]) + "). Entra con utente "
      + "<b class='mono'>" + esc(username) + "</b> e password <b class='mono'>" + esc(pass) + "</b> "
      + (env ? "— la ritrovi nella colonna Password." : "— comunicala di persona, qui non si rivedrà.");
    posta({ azione: "crea", nome: f.nome.trim(), username, livello: l, password: pass }, esito).then(ok => {
      if (!ok) return;
      S.form = { nome: "", username: "", livello: f.livello, password: "", usernameAMano: false };
      dipingi();
    });
  };

  s.querySelectorAll("[data-acc-liv]").forEach(el => el.onchange = () => {
    const u = (S.dati.utenti || []).find(x => x.username === el.dataset.accLiv);
    const l = +el.value;
    if (!u) return;
    if (l === 1 && !confirm(u.nome + " diventerà livello 1: vedrà tutto e potrà gestire gli accessi di tutti, anche i tuoi. Confermi?")) {
      el.value = String(u.livello);
      return;
    }
    posta({ azione: "modifica", username: u.username, livello: l },
      esc(u.nome) + " ora è " + esc(NOMI_LIV[l]).toLowerCase() + ".");
  });

  s.querySelectorAll("[data-acc-att]").forEach(el => el.onclick = () => {
    const u = (S.dati.utenti || []).find(x => x.username === el.dataset.accAtt);
    if (!u) return;
    const attiva = el.dataset.v === "1";
    if (!attiva && !confirm("Disattivare " + u.nome + "? Esce subito dal gestionale e non può rientrare finché non lo riattivi.")) return;
    posta({ azione: "modifica", username: u.username, attivo: attiva },
      esc(u.nome) + (attiva ? " è di nuovo attivo." : " è disattivato: le sue sessioni sono chiuse."));
  });

  s.querySelectorAll("[data-acc-vedi]").forEach(el => el.onclick = () => {
    S.vedi[el.dataset.accVedi] = !S.vedi[el.dataset.accVedi];
    dipingi();
  });

  s.querySelectorAll("[data-acc-mod]").forEach(el => el.onclick = () => {
    const u = (S.dati.utenti || []).find(x => x.username === el.dataset.accMod);
    if (!u) return;
    const pw = u.password != null ? u.password : "";
    S.edit = { username: u.username, nome: u.nome, nuovo: u.username, password: pw, pwOrig: pw };
    S.msg = null;
    dipingi();
    const c = document.getElementById("acc-e-card");
    if (c && c.scrollIntoView) c.scrollIntoView({ block: "nearest" });
  });

  const eNome = document.getElementById("acc-e-nome"), eUser = document.getElementById("acc-e-user");
  const ePw = document.getElementById("acc-e-pw");
  if (eNome) eNome.oninput = () => { S.edit.nome = eNome.value; };
  if (eUser) eUser.oninput = () => { S.edit.nuovo = eUser.value; };
  if (ePw) ePw.oninput = () => { S.edit.password = ePw.value; };
  const eGen = document.getElementById("acc-e-gen");
  if (eGen) eGen.onclick = () => { S.edit.password = generaPassword(); if (ePw) ePw.value = S.edit.password; };
  const eAnn = document.getElementById("acc-e-annulla");
  if (eAnn) eAnn.onclick = () => { S.edit = null; dipingi(); };
  const eSalva = document.getElementById("acc-e-salva");
  if (eSalva) eSalva.onclick = () => {
    const e = S.edit, io = S.dati.io || {};
    const u = (S.dati.utenti || []).find(x => x.username === e.username);
    if (!u) { S.edit = null; return dipingi(); }
    const nome = e.nome.trim(), nuovo = e.nuovo.trim().toLowerCase(), pass = e.password;
    const min = S.dati.min_password || 10;
    if (!nome || !nuovo) { S.msg = { ok: false, html: "Servono nome e utente." }; return dipingi(); }
    const corpo = { azione: "modifica", username: u.username };
    if (nome !== u.nome) corpo.nome = nome;
    if (nuovo !== u.username) corpo.nuovo_username = nuovo;
    if (pass !== "" && pass !== e.pwOrig) {
      if (pass.length < min) { S.msg = { ok: false, html: "La password deve avere almeno " + min + " caratteri." }; return dipingi(); }
      corpo.password = pass;
    }
    if (Object.keys(corpo).length === 2) {
      S.edit = null;
      S.msg = { ok: true, html: "Niente da salvare: " + esc(u.nome) + " è rimasto com'era." };
      return dipingi();
    }
    const parti = [];
    if (corpo.nome) parti.push("nome <b>" + esc(nome) + "</b>");
    if (corpo.nuovo_username) parti.push("utente <b class='mono'>" + esc(nuovo) + "</b>");
    if (corpo.password) parti.push("password <b class='mono'>" + esc(pass) + "</b>");
    const se = io.fonte === "db" && u.username === io.utente;
    const esito = "Salvato per " + esc(u.nome) + ": " + parti.join(", ") + "."
      + (corpo.nuovo_username || corpo.password
        ? (se ? " Le tue sessioni sugli altri dispositivi sono chiuse." : " Le sue sessioni aperte sono chiuse: rientra con i dati nuovi.")
        : "")
      + (corpo.password ? (io.fonte === "env" ? " La password resta nella colonna Password." : " Comunicala di persona: qui non si rivedrà.") : "");
    posta(corpo, esito).then(ok => { if (ok) { S.edit = null; dipingi(); } });
  };

  s.querySelectorAll("[data-acc-perm]").forEach(el => el.onchange = () => {
    const id = el.dataset.accPerm, l = +el.dataset.liv, v = el.checked;
    const p = (S.dati.catalogo || []).find(x => x.id === id);
    /* L'unico permesso che si conferma e' quello che apre i numeri: e' l'unico clic che
       non si "disfa" togliendolo dopo — chi ha visto i margini li ha visti. */
    if (id === "contabili" && v && !confirm("Il livello " + l + " vedrà fatturato, costi, margini e prezzi dei fornitori. Confermi?")) {
      el.checked = false;
      return;
    }
    posta({ azione: "permessi", livello: l, permessi: { [id]: v } },
      "Livello " + l + ": «" + esc(p ? p.nome : id) + "» " + (v ? "concesso" : "tolto") + ".");
  });
}

V.accessi = function () {
  if (!S.dati && !S.caricando) carica();
  return { html: contenuto(), after: aggancia };
};
})();
