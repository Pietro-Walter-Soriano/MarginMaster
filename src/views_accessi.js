/* MEDUZA — pannello Accessi (D-072). Lo vede solo il livello 1.
 *
 * Non usa il payload DATA: legge e scrive /api/accessi.
 *   GET  — utenti, catalogo dei permessi, matrice per livello
 *   POST — crea / modifica / password / permessi / permessi_utente (D-148)
 *
 * OGNI SALVATAGGIO AGGIORNA DALLA RISPOSTA DEL SERVER, non da cio' che si e' cliccato:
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
  scaricoInCorso: null,      // username del pulsante che aspetta la conferma del server
  msg: null,                 // { ok, html } ultimo esito, a schermo finche' non se ne produce un altro
  form: { nome: "", username: "", livello: "3", password: "", usernameAMano: false },
  nuovo: false,              // la finestra «+ Utente» e' aperta
  aperte: {},                // tendine aperte: mat, cat
  edit: null,                // la scheda "Modifica" aperta: { username, nome, nuovo, password, pwOrig }
  vedi: {},                  // username -> true: password mostrata in chiaro (solo account di emergenza)
  perm: null,                // username della flag-list personale aperta (D-148)
  /* registro modifiche (D-074): ricerca, filtri e ordine restano mentre si naviga nel pannello */
  reg: { aperto: false, righe: null, caricando: false, errore: null,
    q: "", tipo: "", chi: "", ord: "quando", dir: -1, mostra: 50 },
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
  const prima = s.querySelector("#acc-modale"), y = prima ? prima.scrollTop : 0;      // un clic dentro la finestra la ridisegna: resta dov'era
  s.innerHTML = contenuto();
  const dopo = s.querySelector("#acc-modale");
  if (dopo && y) dopo.scrollTop = y;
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
/* nelle tendine strette della tabella Utenti (D-152): lo spazio e' il vincolo */
const NOMI_LIV_BREVI = { 1: "1 · dirigente", 2: "2", 3: "3" };

function contenuto() {
  let h = "";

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

  h += tabellaUtenti(d, io) + matricePermessi(d) + categoriePerLivello(d) + registro();
  return h + finestraPersona(d, io) + finestraNuovo(d);
}

function tabellaUtenti(d, io) {
  const ut = d.utenti || [];
  let h = "<div class='sh' style='display:flex;align-items:center;gap:12px'>Utenti<span style='flex:1'></span>"
    + "<button class='btn ok' id='acc-n-apri' type='button'" + (S.occupato ? " disabled" : "") + ">+ Utente</button></div>";
  if (!ut.length) {
    return h + "<div class='card' style='padding:20px;text-align:center'>Nessun utente ancora. "
      + "Crea il primo con «+ Utente».</div>";
  }
  const dis = S.occupato ? " disabled" : "";
  const env = io.fonte === "env";
  const locali = d.locali || [], multi = locali.length > 1;
  const centri = d.centri || [];     // D-196, D-237: i centri di costo di tutte le societa'; la colonna c'e' solo se ce ne sono     // D-165: la colonna c'e' solo con piu' di un locale
  /* D-152. La tabella sta nella larghezza dello schermo, senza scorrere di lato: il nome e l'utente vanno a capo
     dove serve (`.acc-ut`, in cruscotto.html), l'ultimo accesso e l'ultima modifica sono una cella sola a due
     righe, lo stato e' un pallino colorato con la parola per esteso solo per gli utenti disattivati, la
     password e' una riga con l'occhio; nella colonna azioni restano solo Scarico e Modifica. */
  h += "<div class='card acc-ut-pannello'><table class='rsp acc-ut' aria-label='Utenti'><thead><tr>"
    + "<th>Nome</th><th>Utente</th>" + (env ? "<th>Password</th>" : "")
    + "<th>Livello</th>" + (multi || centri.length ? "<th class='acc-ut-centri'>" + (multi ? "Locali e centri di costo" : "Centri di costo") + "</th>" : "") + "<th>Stato</th><th>Accesso e modifica</th><th class='acc-ut-azioni'>Azioni</th>"
    + "</tr></thead><tbody>";
  for (const u of ut) {
    const io_ = io.fonte === "db" && u.username === io.utente;
    const liv = "<select data-acc-liv='" + esc(u.username) + "'" + dis
      + (io_ ? " disabled title='Non puoi cambiare il tuo livello'" : "") + ">"
      + [1, 2, 3].map(l => "<option value='" + l + "'" + (u.livello === l ? " selected" : "") + ">"
        + esc(NOMI_LIV_BREVI[l]) + "</option>").join("") + "</select>";
    const stato = u.attivo ? "<span class='pill g'>attivo</span>" : "<span class='pill a'>disattivo</span>";
    const azioni = "<span class='acc-az'>"
      + (u.livello === 1 ? "" : scaricoBtn(u, dis))
      + "<button type='button' class='btn' data-acc-mod='" + esc(u.username) + "'" + dis + " title='Modifica' aria-label='Modifica " + esc(u.nome) + "'>✏️</button>"
      + "</span>";
    /* Chi ha toccato per ultimo questo account (D-074). `aggiornato_da` e' vuoto sugli
       account creati prima che la colonna esistesse: si dice, non si inventa. */
    const quando = "<div title='Ultimo accesso'><span class='acc-et'>entrato</span> "
      + (u.ultimo_accesso ? esc(dtIT(String(u.ultimo_accesso))) : "mai") + "</div>"
      + "<div class='sm' title='Ultima modifica dell’account'><span class='acc-et'>modificato</span> "
      + (u.aggiornato_da ? esc(u.aggiornato_da) + (u.aggiornato ? " · " + esc(dtIT(String(u.aggiornato))) : "") : "—") + "</div>";
    h += "<tr" + (u.attivo ? "" : " style='opacity:.6'") + ">"
      + "<td data-lab=''>" + esc(u.nome) + (io_ ? " <span class='mod'>sei tu</span>" : "")
        + "</td>"
      + "<td data-lab='Utente'><span class='mono'>" + esc(u.username) + "</span></td>"
      + (env ? "<td data-lab='Password'>" + cellaPassword(u) + "</td>" : "")
      + "<td data-lab='Livello'>" + liv + "</td>"
      + (multi || centri.length ? "<td class='acc-ut-centri' data-lab='" + (multi ? "Locali e centri di costo" : "Centri di costo") + "'>" + riassuntoAccesso(u, locali, centri, dis, multi) + "</td>" : "")
      + "<td data-lab='Stato'>" + stato + "</td>"
      + "<td data-lab='Accesso e modifica'>" + quando + "</td>"
      + "<td class='acc-ut-azioni' data-lab=''>" + azioni + "</td></tr>";
  }
  return h + "</tbody></table></div>";
}

/* LA FINESTRA DI UNA PERSONA. La matitina apre Modifica sopra la pagina:
   accesso (nome, utente, password, Telegram), stato, locali e centri di costo, permessi. Si chiude con Annulla, X, Esc o un clic fuori. */
function riassuntoAccesso(u, locali, centri, dis, multi) {
  const mio = new Set(u.centri || []), ok = new Set(u.locali || []);
  const righe = locali.map(l => {
    const dei = centri.filter(c => c.locale === l.id), dentro = !multi || ok.has(l.id);
    let t;
    if (!dentro) t = "<span class='acc-no'>non entra</span>";
    else if (u.livello === 1 || !dei.length) t = dei.length ? "tutti i centri" : "<span class='fl'>nessun centro creato</span>";
    else { const sc = dei.filter(c => mio.has(c.id)); t = sc.length ? sc.map(c => esc((c.emoji ? c.emoji + " " : "") + c.nome)).join(", ") : "tutti i centri"; }
    return "<div class='acc-r'>" + (multi ? "<b>" + esc(l.nome) + "</b> " : "") + t + "</div>";
  });
  return "<div class='acc-acc'>" + righe.join("") + "</div>";
}

/* ACCESSO PER LOCALE (D-165, D-196, D-237; ridisegnato il 14/11). Un riquadro per locale: in alto la casella «puo' entrare in questo locale», sotto i centri di
   costo DI QUEL LOCALE come pulsanti da accendere. Cosi' «A usa la cucina del Tuka e la sala del Meduza» si legge in un colpo d'occhio, senza due colonne
   da accoppiare a mente. Le regole non cambiano:
   - nessun centro acceso in un locale = in quel locale la persona li usa TUTTI; con uno o piu' accesi, solo quelli (vede e scrive solo su quelli);
   - un locale spento non si usa: i suoi centri restano com'erano (grigi, non modificabili) e tornano buoni se il locale si riaccende;
   - non si puo' spegnere l'ultimo locale (il server lo rifiuta comunque); il livello 1 entra ovunque e usa tutti i centri.
   Con un locale solo (`multi` falso) non c'e' la casella del locale: restano i centri. */
function cellaAccesso(u, locali, centri, dis, multi) {
  const mio = new Set(u.centri || []), ok = new Set(u.locali || []);
  const uno = u.livello === 1;
  const blocchi = locali.map(l => {
    const dei = centri.filter(c => c.locale === l.id), dentro = !multi || ok.has(l.id);
    const n = dei.filter(c => mio.has(c.id)).length;
    const testa = multi
      ? "<label class='acc-sc-t'><input type='checkbox' data-acc-loc='" + esc(u.username) + "' data-l='" + esc(l.id) + "'" + (ok.has(l.id) ? " checked" : "") + (dis ? " disabled" : "") + "> "
        + esc(l.nome) + "</label>"
      : "";
    let corpo;
    if (!dei.length) corpo = multi ? "<div class='acc-hint'>nessun centro di costo creato</div>" : "";
    else if (uno) corpo = "<div class='acc-hint'>tutti i centri</div>";
    else {
      const fermi = dis || !dentro;
      corpo = "<div class='acc-chips'>" + dei.map(c =>
        "<label class='acc-chip' title='" + esc((c.emoji ? c.emoji + " " : "") + c.nome) + "'><input type='checkbox' data-acc-cen='" + esc(u.username) + "' data-c='" + c.id + "'"
        + (mio.has(c.id) ? " checked" : "") + (fermi ? " disabled" : "") + "><span>" + esc((c.emoji ? c.emoji + " " : "") + c.nome) + "</span></label>").join("") + "</div>"
        + "<div class='acc-hint'>" + (!dentro ? "locale spento: non entra" : n ? "solo " + (n === 1 ? "questo centro" : n + " di " + dei.length + " centri") : "nessuna scelta: usa tutti i centri") + "</div>";
    }
    return "<div class='acc-sc" + (dentro ? "" : " off") + "'>" + testa + corpo + "</div>";
  });
  return "<div class='acc-acc'>" + blocchi.join("") + "</div>";
}

/* IL PERMESSO SCARICO (D-290). Da acceso la persona vede tutti i centri in Ordini.
   Il camion resta uguale: rosso = spento o scaduto, verde = attivo. Stato e scadenza sono nel tooltip e nel nome accessibile.
   Il menu resta 12 ore · fino a domani sera · mai, con «Spegni» se attivo. */
const SCARICO_DURATE = [["12h", "12 ore"], ["domani", "Fino a domani sera"], ["mai", "Mai (finché non lo tolgo)"]];
/* Una mini illustrazione a campiture piene: cabina blu, vano aperto, portellone alzato e pacco sul retro.
   SVG statico, senza ID ripetuti o dipendenze da font/emoji di sistema. */
const ICONA_SCARICO = "<svg class='acc-scarico-icona' viewBox='0 0 32 32' aria-hidden='true' focusable='false'>"
  + "<ellipse cx='15.5' cy='26.5' rx='13.5' ry='1.8' fill='#17233b' opacity='.3'/>"
  + "<path d='M2 17l2.7-5.3A2 2 0 0 1 6.5 10.5H11v12H3a1.5 1.5 0 0 1-1.5-1.5v-2.8c0-.4.2-.9.5-1.2Z' fill='#478ce9'/>"
  + "<path d='M4 16.6l2-4h3.2v4Z' fill='#c4edff'/><path d='M1.5 19h3.2v1.8H1.5z' fill='#ffe39a'/>"
  + "<path d='M10 8.5A1.5 1.5 0 0 1 11.5 7h10.4v15.5H10Z' fill='#76c9fb'/>"
  + "<path d='M10 19h11.9v3.5H10Z' fill='#3d83d3'/><path d='M12 9h6.5v1.6H12z' fill='#bceaff'/>"
  + "<path d='M18.3 10h3.9v10h-3.9z' fill='#203e66'/><path d='M20.8 7.1 26.5 3.5l2 1.4-6.2 4.7-2.1-.5Z' fill='#a9e1ff'/>"
  + "<path d='M3.4 21h18.8v2.2H3.4z' fill='#254367'/><circle cx='7.3' cy='23.1' r='3.2' fill='#1b2d49'/><circle cx='18.1' cy='23.1' r='3.2' fill='#1b2d49'/>"
  + "<circle cx='7.3' cy='23.1' r='1.3' fill='#adc2d7'/><circle cx='18.1' cy='23.1' r='1.3' fill='#adc2d7'/>"
  + "<path d='m21 14 4.5-2.5 5 2.5-4.7 2.6Z' fill='#ffdc98'/><path d='m21 14 4.8 2.6v6.1L21 20.1Z' fill='#eba759'/>"
  + "<path d='m25.8 16.6 4.7-2.6v6.1l-4.7 2.6Z' fill='#c87b36'/><path d='m23 12.9 4.8 2.5 1.2-.7-4.8-2.5Z' fill='#fff1cf'/>"
  + "</svg>";
function scaricoEtichetta(sc) {
  if (!sc || !sc.valido) return sc ? "scaduto" : "spento";
  if (!sc.scade) return "non scade";
  const d = new Date(sc.scade), oggi = new Date();
  const ora = d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });
  const giorno = x => x.toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const dom = new Date(oggi.getTime() + 864e5);
  if (giorno(d) === giorno(oggi)) return "fino alle " + ora;
  if (giorno(d) === giorno(dom)) return "fino a domani " + ora;
  return "fino al " + d.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", timeZone: "Europe/Rome" });
}
function statoScarico(u) {
  const sc = u.scarico, acceso = !!(sc && sc.valido), et = scaricoEtichetta(sc);
  const etichetta = "Scarico per " + u.nome + ": " + (acceso ? "attivo, " + et : et);
  const titolo = etichetta + (acceso ? ". Vede tutti i centri in Ordini. Cambia durata o spegni." : ". Apri per attivarlo.");
  return { acceso, etichetta, titolo };
}
function scaricoBtn(u, dis) {
  const { acceso, etichetta, titolo } = statoScarico(u);
  return "<button type='button' class='btn acc-scarico " + (acceso ? "on" : "off") + "' data-acc-scarico='" + esc(u.username) + "' aria-haspopup='menu' aria-expanded='false'" + dis
    + (S.scaricoInCorso === u.username ? " aria-disabled='true'" : "") + " aria-label='" + esc(etichetta) + "' title='" + esc(titolo) + "'>"
    + ICONA_SCARICO + "</button>";
}
/* Scarico non passa da posta(): nessun ridisegno né banner sopra la tabella.
   Lo stato e la scadenza arrivano sempre dal server, anche se serve una rilettura a parte. */
async function salvaScarico(btn, u, durata) {
  if (S.occupato || S.scaricoInCorso) return;
  const nome = u.username, attivo = durata !== "spegni";
  const pulsante = () => [...(sezione()?.querySelectorAll("[data-acc-scarico]") || [])].find(el => el.dataset.accScarico === nome);
  S.scaricoInCorso = nome;
  btn.setAttribute("aria-disabled", "true");
  btn.focus({ preventScroll: true });
  let salvato = false;
  try {
    let dati = await api("POST", { azione: "scarico_utente", username: nome, attivo, scade: attivo ? durata : "mai" });
    salvato = true;
    if (dati.rilettura_fallita) dati = await api("GET");
    const aggiornato = dati.utenti?.find(x => x.username === nome);
    if (!aggiornato || !Object.prototype.hasOwnProperty.call(aggiornato, "scarico")) throw new Error("stato Scarico non disponibile");
    const corrente = S.dati?.utenti?.find(x => x.username === nome);
    if (corrente) corrente.scarico = aggiornato.scarico;
    const el = pulsante();
    if (el) {
      const { acceso, etichetta, titolo } = statoScarico(aggiornato);
      el.classList.toggle("on", acceso);
      el.classList.toggle("off", !acceso);
      el.setAttribute("aria-label", etichetta);
      el.title = titolo;
    }
  } catch (e) {
    if (visibile()) alert((salvato ? "Scarico salvato, ma non ho potuto verificare lo stato. Ricarica la pagina. " : "Scarico non salvato. ") + e.message);
  } finally {
    S.scaricoInCorso = null;
    pulsante()?.removeAttribute("aria-disabled");
  }
}
/* il menu delle durate: uno solo per pagina, ancorato al pulsante; si chiude con Esc, un clic fuori o la scelta */
let _menuScarico = null;
function chiudiMenuScarico() {
  if (!_menuScarico) return;
  const b = _menuScarico._da;
  window.removeEventListener("scroll", seguiMenuScarico, true); window.removeEventListener("resize", seguiMenuScarico);
  _menuScarico.remove(); _menuScarico = null;
  if (b) b.setAttribute("aria-expanded", "false");
}
/* il menu e' fisso nello schermo ma ANCORATO al pulsante: a ogni scorrimento (della pagina o di un contenitore) o ridimensionamento si rimette sotto di lui;
   se non c'e' spazio sotto si apre sopra; se il pulsante esce dallo schermo il menu si chiude invece di restare appeso a mezz'aria. */
function posizionaMenuScarico() {
  const m = _menuScarico; if (!m) return;
  const btn = m._da, r = btn.getBoundingClientRect(), vh = window.innerHeight, vw = window.innerWidth;
  if (!btn.isConnected || r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) return chiudiMenuScarico();
  const h = m.offsetHeight, w = m.offsetWidth;
  const sotto = r.bottom + 4, sopra = r.top - 4 - h;
  m.style.top = Math.round(sotto + h <= vh - 8 || sopra < 8 ? sotto : sopra) + "px";
  m.style.left = Math.max(8, Math.min(Math.round(r.right - w >= 8 ? r.right - w : r.left), vw - w - 8)) + "px";
}
function seguiMenuScarico() { posizionaMenuScarico(); }
function apriMenuScarico(btn, u) {
  chiudiMenuScarico();
  const acceso = !!(u.scarico && u.scarico.valido);
  const m = document.createElement("div");
  m.className = "acc-scarico-menu"; m.setAttribute("role", "menu"); m._da = btn;
  m.innerHTML = "<div class='acc-sm-t'>Vede tutti i centri in Ordini</div>"
    + SCARICO_DURATE.map(([k, t]) => "<button type='button' role='menuitem' data-d='" + k + "'>" + esc(t) + "</button>").join("")
    + (acceso ? "<button type='button' role='menuitem' class='acc-sm-off' data-d='spegni'>Spegni</button>" : "");
  document.body.appendChild(m);
  btn.setAttribute("aria-expanded", "true");
  _menuScarico = m;
  posizionaMenuScarico();
  if (_menuScarico !== m) return;
  window.addEventListener("scroll", seguiMenuScarico, true); window.addEventListener("resize", seguiMenuScarico);
  const primo = m.querySelector("button"); if (primo) primo.focus({ preventScroll: true });
  m.addEventListener("click", e => {
    const o = e.target.closest("button[data-d]"); if (!o) return;
    const d = o.dataset.d;
    chiudiMenuScarico();
    salvaScarico(btn, u, d);
  });
  m.addEventListener("keydown", e => {
    const bb = [...m.querySelectorAll("button")], i = bb.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); bb[(i + 1) % bb.length].focus({ preventScroll: true }); }
    else if (e.key === "ArrowUp") { e.preventDefault(); bb[(i - 1 + bb.length) % bb.length].focus({ preventScroll: true }); }
    else if (e.key === "Escape") { e.stopPropagation(); chiudiMenuScarico(); btn.focus({ preventScroll: true }); }
  });
}

function finestraPersona(d, io) {
  if (!S.edit && !S.perm) return "";
  const nome = S.edit ? S.edit.username : S.perm;
  const u = (d.utenti || []).find(x => x.username === nome);
  if (!u) { S.edit = null; S.perm = null; return ""; }
  const dis = S.occupato ? " disabled" : "";
  const locali = d.locali || [], centri = d.centri || [], multi = locali.length > 1;
  const sez = (id, titolo, corpo) => "<div class='acc-fs' id='" + id + "'><div class='acc-fs-t'>" + titolo + "</div>" + corpo + "</div>";
  const proprio = io.fonte === "db" && u.username === io.utente;
  return "<div class='sa-ov' id='acc-modale' role='dialog' aria-modal='true' aria-label='Modifica persona'><div class='sa-pan acc-pan'>"
    + "<div class='acc-pan-t'><div><b style='font-size:18px'>" + esc(u.nome) + "</b> <span class='mod'>" + esc(NOMI_LIV[u.livello]) + "</span></div>"
    + "<button type='button' class='btn' id='acc-m-chiudi' aria-label='Chiudi' title='Chiudi (Esc)'>✕</button></div>"
    + (S.msg ? "<div class='card' role='status' style='margin:0 0 12px;border-left:3px solid " + (S.msg.ok ? "var(--ok)" : "var(--bad)") + "'>" + S.msg.html + "</div>" : "")
    + (S.edit ? schedaModifica(d, io) : "")
    + (proprio ? "" : sez("acc-stato-box", "Stato account",
      "<button type='button' class='btn' data-acc-att='" + esc(u.username) + "' data-v='" + (u.attivo ? "0" : "1")
      + "'" + dis + ">" + (u.attivo ? "Disattiva" : "Riattiva") + "</button>"
      + " <button type='button' class='btn' data-acc-del='" + esc(u.username) + "'" + dis
      + " style='color:var(--bad)' title='Elimina questo utente per sempre'>Elimina utente</button>"))
    + (multi || centri.length ? sez("acc-centri-box", "Locali e centri di costo",
      "<div class='sm' style='color:var(--tx3);margin-bottom:8px'>Un riquadro per locale: accendi il locale in cui può entrare e, sotto, i centri di costo che usa lì. "
      + "Nessun centro acceso = in quel locale li usa tutti. Si salva al clic.</div>" + cellaAccesso(u, locali, centri, dis, multi)) : "")
    + (S.perm ? schedaPermessi(d) : "")
    + "</div></div>";
}


/* D-148: la flag-list di UNA persona. Ogni casella mostra cio' che vale per lei; cambiarla crea
   un'eccezione al suo livello, e riportarla al valore del livello la toglie (la persona torna a
   seguire il livello, anche quando il livello cambiera'). Le dipendenze restano quelle del server. */
function valoreLivello(d, livello, id) {
  if (d.catalogo?.some(p => p.id === id && p.soloPersonale)) return false;
  const L = (d.livelli || {})[livello] || { salvati: {} };
  if (L.salvati && Object.prototype.hasOwnProperty.call(L.salvati, id)) return L.salvati[id] === true;
  if (id.indexOf(PREF_CAT) === 0) return true;          // una categoria si vede finche' non la si toglie (D-167)
  return !!(d.default && d.default[livello] && d.default[livello][id]);
}

/* CATEGORIE VISIBILI (D-167). Le righe sono le categorie che esistono (config, scelte a mano, fatture: `M.categorieElenco`)
   piu' quelle gia' nascoste a qualcuno che non compaiono piu' nei dati, cosi' si possono sempre rimettere. Per macro, con
   una casella per macro che le accende o le spegne tutte. La stessa tabella serve ai livelli e alla singola persona:
   ogni colonna ha `col` (2, 3 o p), `valore(categoria)` e gli attributi `attr` delle sue caselle. */
const PREF_CAT = "cat:";
function elencoCategorie(d) {
  const m = new Map();
  for (const x of (M.categorieElenco ? M.categorieElenco() : [])) m.set(x.c, x.macro);
  const ord = M.MACRO_ORDINE || [];
  const extra = o => {
    for (const k of Object.keys(o || {})) if (k.indexOf(PREF_CAT) === 0 && !m.has(k.slice(PREF_CAT.length))) m.set(k.slice(PREF_CAT.length), "ALTRE");
  };
  for (const l of [2, 3]) extra(((d.livelli || {})[l] || {}).salvati);
  for (const u of d.utenti || []) extra(u.personali);
  const gruppi = new Map();
  for (const [c, macro] of m) { if (!gruppi.has(macro)) gruppi.set(macro, []); gruppi.get(macro).push(c); }
  const pos = k => (ord.indexOf(k) >= 0 ? ord.indexOf(k) : 99);
  return [...gruppi.entries()].sort((a, b) => pos(a[0]) - pos(b[0]) || a[0].localeCompare(b[0], "it"))
    .map(([macro, cs]) => ({ macro, cats: cs.sort((a, b) => a.localeCompare(b, "it")) }));
}
const senzaTag = t => String(t).replace(/<[^>]*>/g, "");
function tabellaCategorie(d, colonne, dis) {
  const G = elencoCategorie(d);
  if (!G.length) return "<div class='sm' style='color:var(--tx3)'>Nessuna categoria nei dati.</div>";
  let h = "<div class='tw'><table class='rsp acc-cat'><thead><tr><th>Categoria</th>"
    + colonne.map(c => "<th style='text-align:center'>" + c.titolo + "</th>").join("") + "</tr></thead><tbody>";
  for (const g of G) {
    h += "<tr class='acc-cat-m'><td data-lab=''><b>" + esc(g.macro) + "</b> <span class='sm' style='color:var(--tx3)'>" + g.cats.length
      + (g.cats.length === 1 ? " categoria" : " categorie") + "</span></td>";
    for (const c of colonne) {
      const vis = g.cats.filter(k => c.valore(k)).length;
      const nome = senzaTag(c.titolo);
      h += "<td data-lab='" + esc(nome) + "' style='text-align:center'>"
        + (c.fisso ? "" : "<input type='checkbox' " + c.attr + " data-col='" + c.col + "' data-macro-tutte='" + esc(g.macro) + "'"
          + (vis === g.cats.length ? " checked" : "") + (vis && vis < g.cats.length ? " data-misto='1'" : "") + dis
          + " title='Tutte le categorie di " + esc(g.macro) + "' aria-label='Tutte le categorie di " + esc(g.macro) + " — " + esc(nome) + "'>")
        + "</td>";
    }
    h += "</tr>";
    for (const k of g.cats) {
      h += "<tr><td data-lab=''>" + esc(k) + "</td>";
      for (const c of colonne) {
        const nome = senzaTag(c.titolo);
        h += "<td data-lab='" + esc(nome) + "' style='text-align:center'>"
          + "<input type='checkbox' " + c.attr + " data-col='" + c.col + "' data-cat-nome='" + esc(k) + "' data-macro='" + esc(g.macro) + "'"
          + (c.valore(k) ? " checked" : "") + (c.fisso ? " disabled title='Il livello 1 vede tutto'" : dis)
          + " aria-label='" + esc(k + " — " + nome) + "'></td>";
      }
      h += "</tr>";
    }
  }
  return h + "</tbody></table></div>";
}
function categoriePerLivello(d) {
  const liv = d.livelli || {};
  const dis = S.occupato ? " disabled" : "";
  const nasc = l => ((liv[l] || {}).nascoste || []).length;
  const colonne = [{ col: "1", titolo: "Livello 1", valore: () => true, attr: "", fisso: true }]
    .concat([2, 3].map(l => ({ col: String(l), titolo: "Livello " + l + (nasc(l) ? " <span class='sm'>(" + nasc(l) + " nascoste)</span>" : ""),
      valore: k => valoreLivello(d, l, PREF_CAT + k), attr: "data-acc-catliv='" + l + "'" })));
  return "<details data-acc-det='cat'" + (S.aperte.cat ? " open" : "") + " class='acc-det'><summary class='sh'>Categorie visibili per livello</summary>"
    + "<div class='sd'>Togli la spunta a una categoria per nasconderla al livello: sparisce da Articoli, Alert, "
    + "Confronto e Conto economico, con le sue fatture e i suoi totali. È una maschera di lettura, come "
    + "i totali per categoria: il livello 1 vede sempre tutto. Per una sola persona: matitina «Modifica» → «Permessi».</div>"
    + "<div class='card'>" + tabellaCategorie(d, colonne, dis) + "</div></details>";
}
/* la stessa tabella dentro la scheda «Permessi» di una persona: il livello (sola lettura) e lei */
function categoriePerPersona(d, u) {
  const dis = S.occupato ? " disabled" : "";
  const pers = u.personali || {};
  const colonne = [
    { col: "l", titolo: "Livello " + u.livello, valore: k => valoreLivello(d, u.livello, PREF_CAT + k), attr: "", fisso: true },
    { col: "p", titolo: esc(u.nome), attr: "data-acc-catpers='1'",
      valore: k => (Object.prototype.hasOwnProperty.call(pers, PREF_CAT + k) ? pers[PREF_CAT + k] === true : valoreLivello(d, u.livello, PREF_CAT + k)) }];
  const nPers = Object.keys(pers).filter(k => k.indexOf(PREF_CAT) === 0).length;
  const nasc = (u.nascoste || []).length;
  return "<div style='display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:18px 0 6px'><b>Categorie visibili</b>"
    + "<span class='sm' style='color:var(--tx3)'>" + (nasc ? nasc + (nasc === 1 ? " nascosta" : " nascoste") + " a " + esc(u.nome) : "tutte visibili") + "</span>"
    + "<span style='flex:1'></span>"
    + (nPers ? "<button class='btn' id='acc-cat-reset'" + dis + ">↺ Categorie come il livello " + u.livello + "</button>" : "") + "</div>"
    + "<div class='sm' style='color:var(--tx3);margin-bottom:8px'>Partono da quelle del livello " + u.livello
    + ". Una spunta cambiata vale solo per " + esc(u.nome) + "; riportata come il livello, torna a seguirlo.</div>"
    + tabellaCategorie(d, colonne, dis);
}
function schedaPermessi(d) {
  if (!S.perm) return "";
  const u = (d.utenti || []).find(x => x.username === S.perm);
  if (!u || u.livello === 1) { S.perm = null; return ""; }
  const cat = d.catalogo || [];
  const nomeDi = id => { const p = cat.find(x => x.id === id); return p ? p.nome : id; };
  const pers = u.personali || {}, det = u.personali_dettagli || {}, eff = u.effettivi || {};
  const dis = S.occupato ? " disabled" : "";
  let h = "<div class='card acc-fs' id='acc-pp-card' style='margin:12px 0 0;border-left:3px solid var(--acc)'>"
    + "<div style='display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:6px'>"
    + "<b>Permessi di " + esc(u.nome) + "</b><span class='mod'>" + esc(NOMI_LIV[u.livello]) + "</span>"
    + "<span style='flex:1'></span>"
    + (Object.keys(pers).length ? "<button class='btn' id='acc-pp-reset'" + dis + ">↺ Tutto come il livello " + u.livello + "</button>" : "")
    + "<button class='btn' id='acc-pp-chiudi' type='button' aria-label='Chiudi' title='Chiudi'>✕</button></div>"
    + "<div class='sm' style='color:var(--tx3);margin-bottom:8px'>Partono da quelli del livello " + u.livello
    + ". Una casella cambiata vale solo per " + esc(u.nome) + " e si salva al clic; riportata come il livello, "
    + "torna a seguirlo.</div><div class='tw'><table class='rsp'><thead><tr><th>Permesso</th>"
    + "<th style='text-align:center'>Livello " + u.livello + "</th><th style='text-align:center'>" + esc(u.nome) + "</th>"
    + "<th></th></tr></thead><tbody>";
  for (const p of cat) {
    const lv = valoreLivello(d, u.livello, p.id);
    const ha = Object.prototype.hasOwnProperty.call(pers, p.id);
    const bloccato = p.dipende && !eff[p.dipende];
    const dt = det[p.id];
    const tit = bloccato ? "Richiede «" + nomeDi(p.dipende) + "»"
      : ha ? "Personale: deciso da " + ((dt && dt.da) || "?") + (dt ? " il " + dtIT(String(dt.aggiornato)) : "")
      : "Come il livello " + u.livello;
    h += "<tr><td data-lab=''><b>" + esc(p.nome) + "</b></td>"
      + "<td data-lab='Livello " + u.livello + "' style='text-align:center;color:var(--tx3)'>" + (lv ? "sì" : "no") + "</td>"
      + "<td data-lab='" + esc(u.nome) + "' style='text-align:center'><input type='checkbox' data-acc-pu='" + esc(p.id) + "'"
      + ((ha ? pers[p.id] : lv) ? " checked" : "") + (bloccato ? " disabled" : dis) + " title='" + esc(tit) + "'"
      + " aria-label='" + esc(p.nome + " — " + u.nome) + "'>"
      + (bloccato ? "<div class='sm' style='color:var(--tx3)'>richiede «" + esc(nomeDi(p.dipende)) + "»</div>" : "") + "</td>"
      + "<td data-lab=''>" + (ha ? "<span class='pill a' title='" + esc(tit) + "'>personale</span> "
        + "<button class='btn' data-acc-pu-reset='" + esc(p.id) + "'" + dis + " title='Torna a seguire il livello'>↺</button>"
        : "<span class='sm' style='color:var(--tx3)'>come il livello</span>") + "</td></tr>";
  }
  return h + "</tbody></table></div>" + categoriePerPersona(d, u) + "</div>";
}

/* Solo per l'account di emergenza: il server manda `password` solo a lui. Nascosta finche'
   non si clicca, perche' il pannello si apre anche con qualcuno accanto. */
function cellaPassword(u) {
  if (u.password == null)
    return "<span class='sm' style='color:var(--tx3)' title='Impostata prima che le password si potessero "
      + "rileggere, o con un segreto diverso: scrivine una nuova da Modifica'>non disponibile</span>";
  const aperta = !!S.vedi[u.username];
  /* l'occhio (D-152): aperto = la password e' visibile, barrato = nascosta. Un solo tasto da 30 px al posto di «Mostra». */
  return "<span class='acc-pw'><span class='mono'>" + (aperta ? esc(u.password) : "••••••••") + "</span>"
    + "<button type='button' class='acc-occhio' data-acc-vedi='" + esc(u.username) + "' aria-pressed='" + (aperta ? "true" : "false") + "'"
    + " aria-label='" + (aperta ? "Nascondi" : "Mostra") + " la password di " + esc(u.nome) + "' title='" + (aperta ? "Nascondi" : "Mostra") + " la password'>"
    + (aperta ? OCCHIO_APERTO : OCCHIO_BARRATO) + "</button></span>";
}
const OCCHIO_APERTO = "<svg viewBox='0 0 24 24' width='18' height='18' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>"
  + "<path d='M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z'/><circle cx='12' cy='12' r='3'/></svg>";
const OCCHIO_BARRATO = "<svg viewBox='0 0 24 24' width='18' height='18' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>"
  + "<path d='M17.94 17.94A10.07 10.07 0 0 1 12 19c-7 0-11-7-11-7a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a18.5 18.5 0 0 1-2.16 3.19'/>"
  + "<path d='M14.12 14.12a3 3 0 1 1-4.24-4.24'/><line x1='1' y1='1' x2='23' y2='23'/></svg>";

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
  return "<div class='card acc-fs' id='acc-e-card' style='margin:0 0 12px;border-left:3px solid var(--acc)'>"
    + "<div class='acc-fs-t'>Accesso: nome, utente, password</div>"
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
    + "<div><label class='fl2' for='acc-e-tg'>Telegram (codice numerico, per il bot)</label>"
    + "<input type='text' id='acc-e-tg' inputmode='numeric' maxlength='20' autocomplete='off' value='"
    + esc(e.tg) + "' placeholder='vuoto = niente chat' style='" + campo + "' class='mono'></div>"
    + "</div>"
    + "<div style='margin-top:12px;display:flex;gap:12px;align-items:center;flex-wrap:wrap'>"
    + "<button class='btn' id='acc-e-salva' style='background:var(--acc);color:var(--su-acc,#06101d);border:0;font-weight:600'"
    + dis + ">Salva</button>"
    + "<button class='btn' id='acc-e-annulla' type='button'>Annulla</button>"
    + "<span class='sm' style='color:var(--tx3)'>Cambiare utente o password chiude subito le sessioni aperte di "
    + esc(u.nome) + ".</span></div></div>";
}

function finestraNuovo(d) {
  if (!S.nuovo) return "";
  return "<div class='sa-ov' id='acc-nuovo' role='dialog' aria-modal='true' aria-label='Nuovo utente'><div class='sa-pan acc-pan' style='max-width:640px'>"
    + "<div class='acc-pan-t'><b style='font-size:18px'>Nuovo utente</b>"
    + "<button type='button' class='btn' id='acc-n-chiudi' aria-label='Chiudi' title='Chiudi (Esc)'>✕</button></div>"
    + (S.msg ? "<div class='card' role='status' style='margin:0 0 12px;border-left:3px solid " + (S.msg.ok ? "var(--ok)" : "var(--bad)") + "'>" + S.msg.html + "</div>" : "")
    + formNuovo(d) + "</div></div>";
}
function formNuovo(d) {
  const f = S.form;
  if (!f.password) f.password = generaPassword();
  const campo = "font:inherit;width:100%;box-sizing:border-box";
  const dis = S.occupato ? " disabled" : "";
  return "<div><div style='display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px'>"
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
  let h = "<details data-acc-det='mat'" + (S.aperte.mat ? " open" : "") + " class='acc-det'><summary class='sh'>Cosa vede ogni livello</summary>"
    + "<div class='sd'>Il livello 1 ha sempre tutto e non si può limitare. Le caselle dei livelli 2 e 3 "
    + "si salvano al clic. Per una sola persona: matitina «Modifica» → «Permessi».</div>"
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
      if (p.soloPersonale) {
        h += "<td data-lab='Livello " + l + "' style='text-align:center'><span class='sm'>Solo per persona</span></td>";
        continue;
      }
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
  return h + "</tbody></table></div></div></details>";
}

/* ------------------------------------------------- registro modifiche (D-074, D-079)
 * Ogni scrittura che arriva dal gestionale lascia una riga, e qui si legge. Sta nel pannello
 * Accessi e non in una scheda a se': i campi `da`/`a` contengono prezzi e fornitori, quindi
 * chi legge il registro sta leggendo dati contabili. Metterlo altrove vorrebbe dire aggirare
 * il permesso «Dati contabili» passando dalla finestra.
 *
 * Si carica SOLO all'apertura del riquadro: sono le ultime 500 scritture del tenant (il
 * massimo che /api/audit concede), e chiederle a ogni ridisegno del pannello sarebbe una
 * richiesta in piu' per una tabella che si consulta quando serve.
 *
 * RICERCA, FILTRI E ORDINE (03/10, richiesta del cliente) lavorano sulle righe gia' scaricate:
 * nessuna richiesta nuova, l'API resta quella in sola lettura di D-074. Mentre si scrive nel
 * campo di ricerca si ridisegna solo l'elenco (`#acc-reg-corpo`), non la sezione: ridisegnarla
 * intera a ogni tasto toglierebbe il cursore dal campo. */
const REG_LIMITE = 500, REG_PAGINA = 50;
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.accessi = () => { S.reg.q = ""; S.reg.mostra = REG_PAGINA; };
const NOMI_ENT = {
  preparazione: "Scheda di tracciabilità", prezzi_base: "Benchmark",
  utente: "Utente", permesso: "Permessi di un livello", permesso_utente: "Permessi di una persona", zona_manuale: "Sottogruppo di un prodotto",
  unita_manuale: "Unità di misura di un prodotto", peso_manuale: "Peso o conteggio di un prodotto (KG, PZ…)", scarto_prodotto: "Scarto % di un prodotto", sottoprodotto: "Sottoprodotto di un prodotto (taglio, resa)", abbattimento: "Scheda di abbattimento",
  preventivo: "Richiesta di preventivo", fornitore_preventivo: "Fornitore della rubrica preventivi",
  distinta: "Distinta del food cost", foodcost_benchmark: "Benchmark del food cost",
  pagamento: "Pagamento di una fattura", fattura_versamento: "Pagamento di una fattura", classe_manuale: "Categoria di un prodotto", zona_voce: "Sottogruppo di un gruppo", nome_voce: "Nome di una categoria o di un gruppo", voce_emoji: "Emoji di una categoria o di un gruppo", voce_creata: "Macro, categoria o gruppo creato", voce_eliminata: "Categoria o gruppo eliminato", prodotto_cestinato: "Prodotto nel cestino", ripristino: "Ripristino di una modifica",
  fattura_esclusa: "Fattura esclusa dai prezzi",
  riga_esclusa: "Riga di fattura esclusa dai prezzi",
  benchmark_scelto: "Prodotto scelto come benchmark",
  omaggio_articolo: "Omaggio ricevuto", zmenu_scelta: "Dato ZMenu: serve o no", cassa_voce_gruppo: "Categoria di una voce di cassa", costo_extra: "Costo fuori fattura (di un fornitore)", budget_spesa: "Budget di spesa", nota_articolo: "Nota su un articolo (segnalato)", nota_articolo_commento: "Commento a una nota di articolo", ricevimento: "Scheda ricevimento materie prime", haccp_documento: "Documento HACCP (infestanti)", ordine_servizio: "Ordine di servizio (festa)", servizio_spesa: "Lista della spesa di una festa", foodcost_gruppo: "Gruppo del food cost", reparto: "Centro di costo", reparto_regola: "Divisione di una categoria tra i centri",
  reparto_articolo: "Divisione di un prodotto tra i centri", reparto_budget: "Budget di un centro",
  reparto_accesso: "Centri di costo di una persona", lista_riga: "Lista della spesa", ordine: "Ordine a un fornitore", consegna: "Consegna di merce", fornitore_reso: "Reso a un fornitore", fornitore_contatto: "Numero WhatsApp di un fornitore", fornitore_scheda: "Scheda fornitore", fornitore_documento: "Documento di un fornitore", fornitore_obiettivo: "Obiettivo di acquisto di un fornitore",
};
const CAMPI_IT = {
  nome: "Nome", data_prep: "Data preparazione", lotto_interno: "Lotto interno", note: "Note",
  allergeni: "Allergeni", conservazione: "Conservazione", ingredienti: "Numero di ingredienti",
  password: "Password", livello: "Livello", attivo: "Attivo", username: "Utente",
  prezzo: "Prezzo", benchmark: "Benchmark scelto", unita: "Unità", nota: "Promemoria", massimo: "Prezzo massimo", zona: "Sottogruppo", kg: "Come si conta",
  contabili: "Dati contabili", confronto_locali: "Prezzi Tuka vs Meduza — vedere", promemoria: "Promemoria", prezzi_base: "Benchmark", fatture_tutte: "Fatture — archivio completo", fatture_fb: "Fatture — solo cibo e bevande",
  fatture_riepilogo: "Fatture — vedere il riepilogo",
  tracciabilita: "HACCP — vedere", tracciabilita_modifica: "HACCP — compilare",
  servizio: "Ordini di servizio — vedere", servizio_cliente: "Ordini di servizio — contatti del cliente", servizio_modifica: "Ordini di servizio — compilare", servizio_allestimento: "Ordini di servizio — allestimento e servizi", servizio_spesa: "Ordini di servizio — lista della spesa",
  /* le celle della scheda di abbattimento (D-106) */
  ab_tipo: "Tipo di prodotto", ab_ident: "Identificazione", ab_pezzi: "N° pezzi o peso",
  ab_scad: "Scadenza del prodotto abbattuto", ab_abb: "Data abbattimento", ab_ini: "Ora inizio abbattimento",
  ab_fine: "Data e ora fine abbattimento", ab_surg: "Data del surgelamento", ab_scad2: "Scadenza del surgelato",
  /* preventivi (D-108): la rubrica e gli invii */
  preventivi: "Preventivi", whatsapp: "WhatsApp", email: "E-mail", fornitore: "Fornitore",
  canale: "Canale", recapito: "Recapito", prodotti: "Prodotti", inviata: "Inviata (segnata a mano)",
  /* food cost (D-118): la distinta */
  foodcost: "Food cost — distinte", sezione: "Sezione del menu", iva: "IVA %", resa: "Ricetta per",
  composizione: "Ingredienti e dosi", benchmark: "Benchmark del food cost (%)", attiva: "Attiva (fuori dall'archivio)",
  /* fatture (D-141): il segno «pagata» */
  pagamenti: "Fatture — segnare pagate", pagata: "Pagata", ripristinata: "Ripristinata",
  /* fatture escluse dai prezzi (D-154) e prodotti spostati (D-144) */
  esclusa: "Esclusa dai prezzi", motivo: "Motivo", classe: "Categoria",
  /* centri di costo (D-190) */
  reparti: "Centri di costo e ordini — tutto", ordini_crea: "Ordini — creare", ordini_consegna: "Consegne — registrare",
  emoji: "Emoji", divisione: "Divisione", budget: "Budget", righe: "Righe", merce: "Merce", inviato: "Inviato", stato: "Stato", testo: "Messaggio",
};
const AZIONI = { crea: "ha creato", modifica: "ha modificato", cancella: "ha cancellato" };
/* Etichetta e colore dell'azione: verde chi aggiunge, rosso chi toglie, neutro chi cambia. */
const AZ_PILL = { crea: ["creato", "g"], modifica: ["modificato", ""], cancella: ["cancellato", "a"] };
const ORDINI = [
  { v: "quando:-1", lab: "Più recenti prima" }, { v: "quando:1", lab: "Meno recenti prima" },
  { v: "chi:1", lab: "Persona A→Z" }, { v: "chi:-1", lab: "Persona Z→A" },
  { v: "cosa:1", lab: "Cosa A→Z" }, { v: "cosa:-1", lab: "Cosa Z→A" },
];

/* I numeri all'italiana (7,50 e non 7.5); un prezzo con due decimali e il simbolo dell'euro. */
function valAudit(v, campo) {
  if (v === null || v === undefined || v === "") return "<i style='color:var(--tx3)'>(vuoto)</i>";
  if (Array.isArray(v)) return v.length ? esc(v.join(", ")) : "<i style='color:var(--tx3)'>(nessuno)</i>";
  if (v === true) return "sì";
  if (v === false) return "no";
  if (typeof v === "number" && isFinite(v))
    return campo === "prezzo"
      ? esc(v.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })) + " €"
      : esc(v.toLocaleString("it-IT", { maximumFractionDigits: 2 }));
  return esc(String(v));
}
/* un campo del registro: il nome italiano, o «Categoria visibile · Pesce» per i permessi `cat:Pesce` (D-167) */
const nomeCampo = k => (k.indexOf("cat:") === 0 ? "Categoria visibile · " + k.slice(4) : CAMPI_IT[k] || k);
const vuoto = v => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);

/* Minuscolo e senza accenti: «qualita» trova «qualità», «MARIO» trova «Mario». */
const piega = s => String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/* Il testo in cui cerca il campo di ricerca: tutto cio' che la riga mostra, compresi i valori
   di prima e di dopo (un prezzo, un nome di fornitore, un lotto). Calcolato una volta per riga. */
function testoReg(x) {
  if (x._t != null) return x._t;
  const parti = [dtIT(String(x.quando)), x.chi, x.fonte === "env" ? "assistenza" : "",
    AZIONI[x.azione] || x.azione, (AZ_PILL[x.azione] || [])[0], NOMI_ENT[x.entita] || x.entita,
    x.etichetta, x.chiave];
  const c = x.campi && typeof x.campi === "object" ? x.campi : {};
  for (const k of Object.keys(c)) {
    parti.push(nomeCampo(k));
    for (const v of [c[k] && c[k].da, c[k] && c[k].a])
      parti.push(Array.isArray(v) ? v.join(" ") : v === true ? "sì" : v === false ? "no" : v);
  }
  return (x._t = piega(parti.filter(p => p != null && p !== "").join(" ")));
}

/* Le righe che passano ricerca e filtri, nell'ordine scelto. Ogni parola cercata deve
   comparire (in qualunque campo): «mario prezzo» = le modifiche di Mario ai prezzi.
   `quando` e' ISO in UTC, quindi l'ordine di stringa e' l'ordine nel tempo. A parita' di
   chiave resta l'ordine del server (dal piu' recente): il sort di JS e' stabile. */
function regVisibili() {
  const R = S.reg, parole = piega(R.q).split(/\s+/).filter(Boolean);
  const out = (R.righe || []).filter(x => (!R.tipo || x.entita === R.tipo) && (!R.chi || x.chi === R.chi)
    && parole.every(p => testoReg(x).indexOf(p) >= 0));
  const chiave = R.ord === "chi" ? (x => piega(x.chi))
    : R.ord === "cosa" ? (x => piega((NOMI_ENT[x.entita] || x.entita) + " " + (x.etichetta || "")))
    : (x => String(x.quando));
  return out.sort((a, b) => { const ka = chiave(a), kb = chiave(b); return (ka < kb ? -1 : ka > kb ? 1 : 0) * R.dir; });
}

/* "oggi" / "ieri" in ora italiana: e' il modo in cui si cerca una modifica appena fatta. */
function giornoRel(g) {
  const oggi = dtIT(new Date().toISOString()).slice(0, 10);
  const ieri = dtIT(new Date(Date.now() - 864e5).toISOString()).slice(0, 10);
  return g === oggi ? "oggi" : g === ieri ? "ieri" : "";
}
/* D-202: l'icona che riporta i dati com'erano prima di questa modifica. Solo dove il server dice che si puo' (`ripristinabile`:
   le copie ci sono e hanno meno di 15 giorni). Non c'e' sulle righe di ripristino stesse? C'e': anche un ripristino si ripristina. */
function bottoneRip(x) {
  if (!x.ripristinabile || x.tx == null) return "";
  return "<div><button type='button' class='acc-rip' data-acc-rip='" + esc(String(x.tx)) + "' aria-label='Ripristina questa modifica'"
    + " title='Ripristina: riporta i dati com’erano prima di questa modifica (possibile per 15 giorni)'>↩</button></div>";
}
function cellaQuando(q) {
  const t = dtIT(String(q)), g = t.slice(0, 10), o = t.slice(11), rel = giornoRel(g);
  return "<b>" + esc(rel || g) + "</b>"
    + (o || rel ? "<div class='sm' style='color:var(--tx3)'>" + esc(o) + (rel ? " · " + esc(g) : "") + "</div>" : "");
}

/* Una riga del registro. «Che cosa è cambiato» si legge campo per campo (D-152): DOVE e COSA c'e' adesso,
   «Ingredienti e dosi → IMPASTO 30 g, …», e basta. Il valore di prima non si mostra: Walter, 19/10, «solo la
   nuova modifica, non mi interessa la vecchia» (una distinta con dieci ingredienti riempiva lo schermo con la
   vecchia lista barrata). Il valore di prima resta nel registro, quindi la ricerca lo trova ancora (testoReg)
   e nel tooltip del nuovo valore c'e' scritto quale era. Una password resta mascherata dal server: qui si dice
   solo che e' cambiata. */
function rigaReg(x) {
  const c = x.campi && typeof x.campi === "object" ? x.campi : {};
  const det = Object.keys(c).map(k => {
    const v = c[k] || {};
    const lab = "<span style='color:var(--tx3)'>" + esc(nomeCampo(k)) + "</span> ";
    if (v.da === "***" && v.a === "***") return "<div class='acc-camp'>" + lab + "<span style='color:var(--tx3)'>→</span> <b>cambiata</b></div>";
    const prima = vuoto(v.da) ? "" : " title='Prima: " + esc(Array.isArray(v.da) ? v.da.join(", ") : String(v.da)).slice(0, 400) + "'";
    return "<div class='acc-camp'" + prima + ">" + lab + "<span style='color:var(--tx3)'>→</span> <b>" + valAudit(v.a, k) + "</b></div>";
  }).join("") || "<span style='color:var(--tx3)'>"
    + (x.azione === "crea" ? "voce nuova" : x.azione === "cancella" ? "voce eliminata" : "—") + "</span>";
  const az = AZ_PILL[x.azione];
  const pill = az ? "<span class='pill" + (az[1] ? " " + az[1] + "'" : "' style='background:var(--panel2);color:var(--tx2);"
    + "border:1px solid var(--line)'") + ">" + az[0] + "</span> " : esc(x.azione) + " · ";
  return "<tr><td data-lab='Quando' class='acc-quando'>" + cellaQuando(x.quando) + bottoneRip(x) + "</td>"
    + "<td data-lab='Chi'>" + esc(x.chi) + (x.fonte === "env" ? " <span class='mod'>assistenza</span>" : "")
    + (x.livello ? "<div class='sm' style='color:var(--tx3)'>livello " + esc(x.livello) + "</div>" : "") + "</td>"
    + "<td data-lab='Cosa'>" + pill + esc(NOMI_ENT[x.entita] || x.entita)
    + (x.etichetta ? "<div style='margin-top:3px;font-weight:600'>" + esc(x.etichetta) + "</div>" : "") + "</td>"
    + "<td data-lab='Che cosa è cambiato' class='acc-cambio'>" + det + "</td></tr>";
}

/* Intestazione cliccabile: un clic ordina, il secondo inverte. Su telefono le intestazioni non
   si vedono (schedine), per questo l'ordine si sceglie anche dalla tendina. */
function thOrd(k, lab) {
  const R = S.reg, on = R.ord === k;
  return "<th class='acc-th' data-acc-reg-ord='" + k + "'"
    + " title='Ordina per " + esc(lab.toLowerCase()) + "'>" + esc(lab) + " <span style='color:"
    + (on ? "var(--acc)" : "var(--tx3)") + "'>" + (on ? (R.dir < 0 ? "▼" : "▲") : "↕") + "</span></th>";
}

function regBarra(righe) {
  const R = S.reg;
  const conta = f => { const m = new Map(); for (const x of righe) { const k = f(x); m.set(k, (m.get(k) || 0) + 1); } return m; };
  const opt = (v, lab, sel) => "<option value='" + esc(v) + "'" + (sel ? " selected" : "") + ">" + esc(lab) + "</option>";
  const tipi = [...conta(x => x.entita)].sort((a, b) => b[1] - a[1]);
  const chi = [...conta(x => x.chi)].sort((a, b) => piega(a[0]) < piega(b[0]) ? -1 : 1);
  return "<div class='acc-reg-fisso'><div style='display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px'>"
    + "<input type='text' id='acc-reg-q' autocomplete='off' spellcheck='false' value='" + esc(R.q) + "'"
    + " placeholder='Cerca: persona, scheda, prodotto, valore, data…' aria-label='Cerca nel registro'"
    + " style='flex:1 1 260px;min-width:0'>"
    + "<select id='acc-reg-tipo' aria-label='Tipo di modifica'>" + opt("", "Tutti i tipi", !R.tipo)
    + tipi.map(([k, n]) => opt(k, (NOMI_ENT[k] || k) + " (" + n + ")", R.tipo === k)).join("") + "</select>"
    + "<select id='acc-reg-chi' aria-label='Chi ha fatto la modifica'>" + opt("", "Tutte le persone", !R.chi)
    + chi.map(([k, n]) => opt(k, k + " (" + n + ")", R.chi === k)).join("") + "</select>"
    + "<select id='acc-reg-ord' aria-label='Ordine'>"
    + ORDINI.map(o => opt(o.v, o.lab, o.v === R.ord + ":" + R.dir)).join("") + "</select>"
    + "<button class='btn' id='acc-reg-agg' title='Rileggi il registro dal server'>↻ Aggiorna</button>"
    + "</div></div>";
}

function regCorpo() {
  const R = S.reg, tutte = R.righe || [], vis = regVisibili();
  const filtri = !!(R.q.trim() || R.tipo || R.chi);
  let h = "<div style='display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:10px 0 6px;font-size:13.5px;color:var(--tx3)'>"
    + "<span>" + (filtri ? "<b style='color:var(--tx2)'>" + vis.length + "</b> di " : "") + tutte.length
    + (tutte.length === 1 ? " modifica" : " modifiche")
    + (tutte.length >= REG_LIMITE ? " (le ultime " + REG_LIMITE + " registrate)" : "") + "</span>"
    + (filtri ? "<button class='btn' id='acc-reg-azzera' style='padding:3px 10px;font-size:13px'>Togli i filtri</button>" : "")
    + "</div>";
  if (!vis.length) return h + "<div style='padding:14px 0;color:var(--tx3)'>Nessuna modifica corrisponde alla ricerca.</div>";
  const pag = vis.slice(0, R.mostra);
  /* D-157: la pagina scorre, filtri e intestazione restano fermi in alto (CSS `.acc-reg-fisso` e `th` sticky, sotto
     la barra del periodo). views1.js non tocca questa tabella (`data-scroll-proprio`): la ferma il CSS. */
  h += "<div class='tw acc-lista' data-scroll-proprio><table class='rsp'><thead><tr>" + thOrd("quando", "Quando") + thOrd("chi", "Chi")
    + thOrd("cosa", "Cosa") + "<th>Che cosa è cambiato</th></tr></thead><tbody>"
    + pag.map(rigaReg).join("") + "</tbody></table></div>";
  const resto = vis.length - pag.length;
  if (resto > 0) h += "<div style='margin-top:10px'><button class='btn' id='acc-reg-altre'>Mostra altre "
    + Math.min(REG_PAGINA, resto) + " · ne restano " + resto + "</button></div>";
  return h;
}

function registro() {
  let h = "<div class='sh'>Registro modifiche</div>"
    + "<div class='sd'>Ogni salvataggio fatto dal gestionale, con chi l'ha fatto e cosa ha "
    + "cambiato. Non si può correggere né cancellare: è un registro, non un promemoria.</div>";
  const aperto = S.reg.aperto;
  h += "<div class='card' id='acc-reg'><button class='btn' id='acc-reg-t'>"
    + (aperto ? "Nascondi" : "Mostra le ultime modifiche") + "</button>";
  if (!aperto) return h + "</div>";
  if (S.reg.caricando && !S.reg.righe) return h + "<div style='padding:14px 0'>Carico…</div>";
  if (S.reg.errore) return h + "<div style='padding:14px 0;color:var(--bad)'>" + esc(S.reg.errore) + "</div>";
  const r = S.reg.righe || [];
  if (!r.length) return h + "<div style='padding:14px 0;color:var(--tx3)'>Nessuna modifica registrata.</div>";
  const es = S.reg.esito;
  return h + regBarra(r) + (es ? "<div role='status' class='acc-rip-esito' style='margin:8px 0;padding:8px 12px;border-radius:8px;border:1px solid "
    + (es.ok ? "var(--ok)" : "var(--bad)") + ";font-size:14px'>" + esc(es.testo) + "</div>" : "")
    + "<div id='acc-reg-corpo'>" + regCorpo() + "</div></div>";
}

/* Ridisegna solo l'elenco: il campo di ricerca resta quello di prima, col cursore dentro. Con `tieni` la lista
   resta dov'era (caricare altre righe non deve riportarla in cima); cambiando ricerca, filtro o ordine riparte da su. */
function ridisegnaReg(tieni) {
  const c = document.getElementById("acc-reg-corpo");
  if (!c) return dipingi();
  const y = window.scrollY;
  c.innerHTML = regCorpo();
  agganciaCorpoReg();
  misuraFiltri();
  /* caricando altre righe la pagina resta dov'era; cambiando ricerca, filtro o ordine si torna all'inizio della lista */
  if (tieni) window.scrollTo(0, y);
  else { const r = document.getElementById("acc-reg"); if (r && r.getBoundingClientRect().top < 0) r.scrollIntoView(); }
}
/* L'altezza dei filtri fermi (D-157): l'intestazione della tabella si ferma subito sotto, e i filtri vanno a capo
   su schermi stretti, quindi l'altezza si misura e si rimisura se cambia. */
function misuraFiltri() {
  const f = document.querySelector("#s-accessi .acc-reg-fisso"), s = sezione();
  if (!f || !s) return;
  const px = f.offsetHeight + "px";
  if (s.style.getPropertyValue("--acc-fh") !== px) s.style.setProperty("--acc-fh", px);
  if (!f._ro && typeof ResizeObserver !== "undefined") { f._ro = new ResizeObserver(misuraFiltri); f._ro.observe(f); }
}
function agganciaRegistro() {
  const R = S.reg;
  const q = document.getElementById("acc-reg-q");
  if (q) q.oninput = () => { R.q = q.value; R.mostra = REG_PAGINA; ridisegnaReg(); };
  const sel = (id, f) => {
    const el = document.getElementById(id);
    if (el) el.onchange = () => { f(el.value); R.mostra = REG_PAGINA; ridisegnaReg(); };
  };
  sel("acc-reg-tipo", v => { R.tipo = v; });
  sel("acc-reg-chi", v => { R.chi = v; });
  sel("acc-reg-ord", v => { const p = v.split(":"); R.ord = p[0]; R.dir = +p[1] < 0 ? -1 : 1; });
  const agg = document.getElementById("acc-reg-agg");
  if (agg) agg.onclick = () => { R.righe = null; dipingi(); caricaRegistro(); };
  agganciaCorpoReg();
  misuraFiltri();
}
function agganciaCorpoReg() {
  const c = document.getElementById("acc-reg-corpo");
  if (!c) return;
  const R = S.reg;
  c.querySelectorAll("[data-acc-reg-ord]").forEach(th => th.onclick = () => {
    const k = th.dataset.accRegOrd;
    if (R.ord === k) R.dir = -R.dir;
    else { R.ord = k; R.dir = k === "quando" ? -1 : 1; }
    const o = document.getElementById("acc-reg-ord");
    if (o) o.value = R.ord + ":" + R.dir;
    ridisegnaReg();
  });
  const altre = document.getElementById("acc-reg-altre");
  if (altre) altre.onclick = () => { R.mostra += REG_PAGINA; ridisegnaReg(true); };
  /* arrivati in fondo alla lista le altre righe si caricano da sole (D-157: scorrendo la pagina) */
  if (!window._ACC_SCROLL) {
    window._ACC_SCROLL = true;
    window.addEventListener("scroll", () => {
      const a = document.getElementById("acc-reg-altre");
      if (a && a.getBoundingClientRect().top < window.innerHeight + 300) a.click();
    }, { passive: true });
  }
  /* ↩ Ripristina (D-202): chiede conferma, poi riporta i dati com'erano e ricarica il registro */
  c.querySelectorAll("[data-acc-rip]").forEach(b => b.onclick = () => ripristina(b));
  const azz = document.getElementById("acc-reg-azzera");
  if (azz) azz.onclick = () => { R.q = ""; R.tipo = ""; R.chi = ""; R.mostra = REG_PAGINA; dipingi(); };
}

function ripristina(b) {
  const tx = b.dataset.accRip, riga = (S.reg.righe || []).find(x => String(x.tx) === tx);
  if (!riga) return;
  const cosa = (NOMI_ENT[riga.entita] || riga.entita) + (riga.etichetta ? " «" + riga.etichetta + "»" : "");
  const c = riga.campi && typeof riga.campi === "object" ? riga.campi : {};
  const cambi = Object.keys(c).filter(k => c[k] && !(c[k].da === "***")).slice(0, 4)
    .map(k => nomeCampo(k) + ": " + (vuoto(c[k].a) ? "(vuoto)" : String(Array.isArray(c[k].a) ? c[k].a.join(", ") : c[k].a)).slice(0, 80)
      + " → " + (vuoto(c[k].da) ? "(vuoto)" : String(Array.isArray(c[k].da) ? c[k].da.join(", ") : c[k].da)).slice(0, 80));
  const NL = String.fromCharCode(10);
  const msg = ["Ripristinare questa modifica?", "", cosa]
    .concat(riga.azione === "crea" ? ["(era una creazione: verrà tolta)"] : riga.azione === "cancella" ? ["(era una cancellazione: verrà rimessa)"] : [])
    .concat(cambi.length ? [""].concat(cambi) : [])
    .concat(["", "La riga del registro resta, e ne viene aggiunta una che dice cosa hai ripristinato."]).join(NL);
  if (!window.confirm(msg)) return;
  document.querySelectorAll("[data-acc-rip]").forEach(e => { e.disabled = true; });
  S.reg.esito = null;
  fetch("/api/audit", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ azione: "ripristina", tx }) })
    .then(r => {
      if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
      return r.json().catch(() => ({})).then(j => { if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status); return j; });
    })
    .then(() => { S.reg.esito = { ok: true, testo: "✓ Ripristinata: " + cosa }; S.dati = null; })
    .catch(e => { S.reg.esito = { ok: false, testo: "⚠ Non ripristinata: " + e.message }; })
    .then(() => { S.reg.righe = null; dipingi(); caricaRegistro(); if (S.dati === null) carica(); });
}

function caricaRegistro() {
  S.reg.caricando = true;
  fetch("/api/audit?limite=" + REG_LIMITE, { credentials: "same-origin" })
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

/* ------------------------------------------------------------------ azioni */
document.addEventListener("click", e => { if (_menuScarico && !_menuScarico.contains(e.target)) chiudiMenuScarico(); });
function aggancia() {
  chiudiMenuScarico();
  const s = sezione();
  if (!s) return;
  const reg = document.getElementById("acc-reg-t");
  if (reg) reg.onclick = () => {
    S.reg.aperto = !S.reg.aperto;
    /* Si ricarica ogni volta che si apre, non solo la prima: un registro mostrato dalla
       cache di dieci minuti prima nasconderebbe proprio la modifica che si sta cercando. */
    if (S.reg.aperto) { S.reg.righe = null; S.reg.mostra = REG_PAGINA; dipingi(); caricaRegistro(); }
    else dipingi();
  };
  agganciaRegistro();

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

  const nApri = document.getElementById("acc-n-apri");
  if (nApri) nApri.onclick = () => { S.nuovo = true; S.edit = null; S.perm = null; S.msg = null; dipingi(); const n = document.getElementById("acc-n-nome"); if (n) n.focus(); };
  const chiudiNuovo = () => { S.nuovo = false; S.msg = null; dipingi(); };
  const nChiudi = document.getElementById("acc-n-chiudi");
  if (nChiudi) nChiudi.onclick = chiudiNuovo;
  const nOv = document.getElementById("acc-nuovo");
  if (nOv) nOv.onmousedown = e => { if (e.target === nOv) chiudiNuovo(); };
  s.querySelectorAll("details[data-acc-det]").forEach(el => el.addEventListener("toggle", () => { S.aperte[el.dataset.accDet] = el.open; }));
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
      + (env ? "— la ritrovi nella colonna Password." : "— la rivedi dalla matita (Modifica).");
    posta({ azione: "crea", nome: f.nome.trim(), username, livello: l, password: pass }, esito).then(ok => {
      if (!ok) return;
      S.form = { nome: "", username: "", livello: f.livello, password: "", usernameAMano: false };
      S.nuovo = false;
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

  s.querySelectorAll("[data-acc-loc]").forEach(el => el.onchange = () => {
    const nome = el.dataset.accLoc;
    const u = (S.dati.utenti || []).find(x => x.username === nome);
    if (!u) return;
    const nuovi = Array.from(s.querySelectorAll("[data-acc-loc]"))
      .filter(c => c.dataset.accLoc === nome && c.checked).map(c => c.dataset.l);
    if (!nuovi.length) {
      el.checked = true;
      S.msg = { ok: false, html: "Serve almeno un locale: senza, " + esc(u.nome) + " non vedrebbe niente." };
      return dipingi();
    }
    const nomi = (S.dati.locali || []).filter(l => nuovi.includes(l.id)).map(l => l.nome).join(" e ");
    posta({ azione: "locali_utente", username: nome, locali: nuovi },
      esc(u.nome) + " ora accede a: " + esc(nomi) + ".");
  });

  /* il permesso scarico: un clic sul pulsante apre il menu delle durate (si chiude con un clic fuori, con Esc o scegliendo) */
  s.querySelectorAll("[data-acc-scarico]").forEach(el => el.onclick = e => {
    e.stopPropagation();
    if (S.scaricoInCorso) return;
    if (_menuScarico && _menuScarico._da === el) return chiudiMenuScarico();
    const u = (S.dati.utenti || []).find(x => x.username === el.dataset.accScarico);
    if (u) apriMenuScarico(el, u);
  });
  s.querySelectorAll("[data-acc-cen]").forEach(el => el.onchange = () => {
    const nome = el.dataset.accCen;
    const u = (S.dati.utenti || []).find(x => x.username === nome);
    if (!u) return;
    const nuovi = Array.from(s.querySelectorAll("[data-acc-cen]")).filter(c => c.dataset.accCen === nome && c.checked).map(c => Number(c.dataset.c));
    posta({ azione: "centri_utente", username: nome, reparti: nuovi },
      nuovi.length ? esc(u.nome) + " ora usa " + esc((S.dati.centri || []).filter(c => nuovi.includes(c.id))
        .map(c => ((S.dati.centri || []).some(y => y.locale !== c.locale) ? c.locale_nome + ": " : "") + c.nome).join(", ")) + "."
        : esc(u.nome) + " ora usa tutti i centri.");
  });

  s.querySelectorAll("[data-acc-att]").forEach(el => el.onclick = () => {
    const u = (S.dati.utenti || []).find(x => x.username === el.dataset.accAtt);
    if (!u) return;
    const attiva = el.dataset.v === "1";
    if (!attiva && !confirm("Disattivare " + u.nome + "? Esce subito dal gestionale e non può rientrare finché non lo riattivi.")) return;
    posta({ azione: "modifica", username: u.username, attivo: attiva },
      esc(u.nome) + (attiva ? " è di nuovo attivo." : " è disattivo: le sue sessioni sono chiuse."));
  });

  /* D-306: eliminazione definitiva, con una conferma che dice cosa succede. */
  s.querySelectorAll("[data-acc-del]").forEach(el => el.onclick = () => {
    const u = (S.dati.utenti || []).find(x => x.username === el.dataset.accDel);
    if (!u) return;
    if (!confirm("Eliminare " + u.nome + " (" + u.username + ") per sempre? Non potrà più entrare e i suoi permessi personali spariscono. "
      + "Non si può annullare: per rimetterlo dovrai crearlo da capo.")) return;
    posta({ azione: "elimina", username: u.username }, esc(u.nome) + " è stato eliminato.").then(ok => { if (ok) { S.edit = null; S.perm = null; dipingi(); } });
  });

  s.querySelectorAll("[data-acc-vedi]").forEach(el => el.onclick = () => {
    S.vedi[el.dataset.accVedi] = !S.vedi[el.dataset.accVedi];
    dipingi();
  });

  /* La matitina apre la finestra con tutti i comandi della persona, tranne Scarico. */
  const apri = (nome, dove) => {
    const u = (S.dati.utenti || []).find(x => x.username === nome);
    if (!u) return;
    const pw = u.password != null ? u.password : "";     // D-306: ogni livello 1 la vede qui (null = copia non disponibile)
    S.edit = { username: u.username, nome: u.nome, nuovo: u.username, password: pw, pwOrig: pw, tg: u.telegram_id || "" };
    S.perm = u.livello === 1 ? null : u.username;
    S.msg = null;
    dipingi();
    const m = document.getElementById("acc-modale"), t = dove && document.getElementById(dove);
    if (m) m.scrollTop = 0;
    if (t && m) m.scrollTop = Math.max(0, t.getBoundingClientRect().top - m.getBoundingClientRect().top - 12);
  };
  const chiudiFinestra = () => { S.edit = null; S.perm = null; S.msg = null; dipingi(); };
  s.querySelectorAll("[data-acc-mod]").forEach(el => el.onclick = () => apri(el.dataset.accMod));
  s.querySelectorAll("[data-acc-centri]").forEach(el => el.onclick = () => apri(el.dataset.accCentri, "acc-centri-box"));
  const mChiudi = document.getElementById("acc-m-chiudi");
  if (mChiudi) mChiudi.onclick = chiudiFinestra;
  const mOv = document.getElementById("acc-modale");
  if (mOv) mOv.onmousedown = e => { if (e.target === mOv) chiudiFinestra(); };
  if (!window.__accEsc) {
    window.__accEsc = true;
    document.addEventListener("keydown", e => { if (e.key === "Escape" && S.nuovo && document.getElementById("acc-nuovo")) { e.preventDefault(); S.nuovo = false; S.msg = null; dipingi(); }
      else if (e.key === "Escape" && (S.edit || S.perm) && document.getElementById("acc-modale")) { e.preventDefault(); S.edit = null; S.perm = null; dipingi(); } });
  }

  const eNome = document.getElementById("acc-e-nome"), eUser = document.getElementById("acc-e-user");
  const ePw = document.getElementById("acc-e-pw");
  if (eNome) eNome.oninput = () => { S.edit.nome = eNome.value; };
  if (eUser) eUser.oninput = () => { S.edit.nuovo = eUser.value; };
  if (ePw) ePw.oninput = () => { S.edit.password = ePw.value; };
  const eTg = document.getElementById("acc-e-tg");
  if (eTg) eTg.oninput = () => { S.edit.tg = eTg.value; };
  const eGen = document.getElementById("acc-e-gen");
  if (eGen) eGen.onclick = () => { S.edit.password = generaPassword(); if (ePw) ePw.value = S.edit.password; };
  const eAnn = document.getElementById("acc-e-annulla");
  if (eAnn) eAnn.onclick = () => { S.edit = null; S.perm = null; dipingi(); };
  const eSalva = document.getElementById("acc-e-salva");
  if (eSalva) eSalva.onclick = () => {
    const e = S.edit, io = S.dati.io || {};
    const u = (S.dati.utenti || []).find(x => x.username === e.username);
    if (!u) { S.edit = null; S.perm = null; return dipingi(); }
    const nome = e.nome.trim(), nuovo = e.nuovo.trim().toLowerCase(), pass = e.password;
    const min = S.dati.min_password || 10;
    if (!nome || !nuovo) { S.msg = { ok: false, html: "Servono nome e utente." }; return dipingi(); }
    const corpo = { azione: "modifica", username: u.username };
    if (nome !== u.nome) corpo.nome = nome;
    if (nuovo !== u.username) corpo.nuovo_username = nuovo;
    const tg = String(e.tg || "").trim();
    if (tg !== (u.telegram_id || "")) corpo.telegram_id = tg;
    if (pass !== "" && pass !== e.pwOrig) {
      if (pass.length < min) { S.msg = { ok: false, html: "La password deve avere almeno " + min + " caratteri." }; return dipingi(); }
      corpo.password = pass;
    }
    if (Object.keys(corpo).length === 2) {
      S.edit = null; S.perm = null;
      S.msg = { ok: true, html: "Niente da salvare: " + esc(u.nome) + " è rimasto com'era." };
      return dipingi();
    }
    const parti = [];
    if (corpo.nome) parti.push("nome <b>" + esc(nome) + "</b>");
    if (corpo.nuovo_username) parti.push("utente <b class='mono'>" + esc(nuovo) + "</b>");
    if (corpo.telegram_id !== undefined) parti.push(tg ? "Telegram <b class='mono'>" + esc(tg) + "</b>" : "Telegram tolto");
    if (corpo.password) parti.push("password <b class='mono'>" + esc(pass) + "</b>");
    const se = io.fonte === "db" && u.username === io.utente;
    const esito = "Salvato per " + esc(u.nome) + ": " + parti.join(", ") + "."
      + (corpo.nuovo_username || corpo.password
        ? (se ? " Le tue sessioni sugli altri dispositivi sono chiuse." : " Le sue sessioni aperte sono chiuse: rientra con i dati nuovi.")
        : "")
      + (corpo.password ? (io.fonte === "env" ? " La password resta nella colonna Password." : " La rivedi dalla matita (Modifica).") : "");
    posta(corpo, esito).then(ok => { if (ok) { S.edit = null; S.perm = null; dipingi(); } });
  };

  /* D-148: la flag-list personale */
  const ppChiudi = document.getElementById("acc-pp-chiudi");
  if (ppChiudi) ppChiudi.onclick = chiudiFinestra;
  const utPerm = () => (S.dati.utenti || []).find(x => x.username === S.perm);
  const nomePerm = id => { const p = (S.dati.catalogo || []).find(x => x.id === id); return p ? p.nome : id; };
  s.querySelectorAll("[data-acc-pu]").forEach(el => el.onchange = () => {
    const u = utPerm(), id = el.dataset.accPu, v = el.checked;
    if (!u) return;
    if (id === "contabili" && v && !confirm(u.nome + " vedrà fatturato, costi, margini e prezzi dei fornitori. Confermi?")) {
      el.checked = false;
      return;
    }
    /* uguale al livello = nessuna eccezione: la persona torna a seguirlo */
    const lv = valoreLivello(S.dati, u.livello, id);
    posta({ azione: "permessi_utente", username: u.username, permessi: { [id]: v === lv ? null : v } },
      esc(u.nome) + ": «" + esc(nomePerm(id)) + "» " + (v ? "concesso" : "tolto")
      + (v === lv ? " (come il livello " + u.livello + ")." : ", solo per questa persona."));
  });
  s.querySelectorAll("[data-acc-pu-reset]").forEach(el => el.onclick = () => {
    const u = utPerm(), id = el.dataset.accPuReset;
    if (!u) return;
    posta({ azione: "permessi_utente", username: u.username, permessi: { [id]: null } },
      esc(u.nome) + ": «" + esc(nomePerm(id)) + "» torna come il livello " + u.livello + ".");
  });
  const ppReset = document.getElementById("acc-pp-reset");
  if (ppReset) ppReset.onclick = () => {
    const u = utPerm();
    if (!u) return;
    const m = {};
    for (const k of Object.keys(u.personali || {})) m[k] = null;
    if (!Object.keys(m).length) return;
    posta({ azione: "permessi_utente", username: u.username, permessi: m },
      esc(u.nome) + " segue di nuovo tutti i permessi del livello " + u.livello + ".");
  };

  /* D-167: categorie visibili. La casella di una macro e' «mista» (indeterminata) se solo alcune sue categorie si vedono. */
  s.querySelectorAll("input[data-misto]").forEach(el => { el.indeterminate = true; });
  const idCategorie = el => {
    if (!el.hasAttribute("data-macro-tutte")) return [PREF_CAT + el.dataset.catNome];
    return [...el.closest("table").querySelectorAll("input[data-cat-nome]")]
      .filter(x => x.dataset.macro === el.dataset.macroTutte && x.dataset.col === el.dataset.col)
      .map(x => PREF_CAT + x.dataset.catNome);
  };
  const quante = (ids, v) => (ids.length === 1 ? "«" + esc(ids[0].slice(PREF_CAT.length)) + "»" : ids.length + " categorie") + (v ? " visibile" : " nascosta");
  s.querySelectorAll("input[data-acc-catliv]").forEach(el => el.onchange = () => {
    const ids = idCategorie(el), l = +el.dataset.accCatliv, v = el.checked, m = {};
    for (const id of ids) m[id] = v;
    posta({ azione: "permessi", livello: l, permessi: m }, "Livello " + l + ": " + quante(ids, v) + ".");
  });
  s.querySelectorAll("input[data-acc-catpers]").forEach(el => el.onchange = () => {
    const u = utPerm();
    if (!u) return;
    const ids = idCategorie(el), v = el.checked, m = {};
    for (const id of ids) m[id] = v === valoreLivello(S.dati, u.livello, id) ? null : v;     // uguale al livello = nessuna eccezione
    posta({ azione: "permessi_utente", username: u.username, permessi: m }, esc(u.nome) + ": " + quante(ids, v) + ".");
  });
  const catReset = document.getElementById("acc-cat-reset");
  if (catReset) catReset.onclick = () => {
    const u = utPerm();
    if (!u) return;
    const m = {};
    for (const k of Object.keys(u.personali || {})) if (k.indexOf(PREF_CAT) === 0) m[k] = null;
    if (!Object.keys(m).length) return;
    posta({ azione: "permessi_utente", username: u.username, permessi: m },
      esc(u.nome) + ": le categorie tornano come il livello " + u.livello + ".");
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
