/* MEDUZA — Setup (D-209): il posto dove si modifica ogni cosa che il gestionale ha imparato.
 *
 * Walter, 31/10: «una sezione apposita chiamata Setup dove poter modificare ogni cosa, e automaticamente memorizzare la regola per le
 * fatture successive».
 *
 * NIENTE DI NUOVO DA IMPARARE: ogni scelta fatta qui usa le stesse tabelle e le stesse rotte di Articoli (/api/prezzi_base) e vale per
 * descrizione + fornitore (o per nome di voce), quindi vale da sola anche per le fatture che arriveranno. Cinque parti:
 *   1. Struttura: macro, categorie, sottocategorie e gruppi, ognuno con ✎ nome, 😀 emoji, 🗑 elimina (i prodotti vanno dove scegli tu).
 *   2. Voci eliminate: ↩ Ripristina toglie la regola di rinvio.
 *   3. Cestino dei prodotti: 30 giorni per ripristinarli.
 *   4. Prodotti spostati a mano: ↩ Torna all'automatica.
 *   5. Unità scelte a mano: si cambiano o si tolgono.
 *   6. Ordini (D-251): dopo quanti giorni un prodotto inviato e non arrivato e' «in ritardo» (0 = mai). Parla con /api/ordini, non con /api/prezzi_base.
 * Tutto il lavoro vero e' in app.js (memoria) e prezzi_base.js (database); qui si disegna e si aggancia. Permesso: quello dei benchmark.
 */
(function () {
"use strict";
const M = window.MEDUZA;
const V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const PUO = (() => { const s = window.MEDUZA_SESSIONE; return !s || s.livello === 1; })();      // D-312: Setup solo livello 1
const el = id => document.getElementById(id);
const nm = (liv, voce, padre) => M.nomeVoce(liv, voce, padre);
const piega = s => String(s == null ? "" : s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const SEL = "font:inherit;font-size:13.5px;padding:4px 6px;border-radius:5px;border:1px solid var(--line);background:var(--sa-bg);color:var(--tx);max-width:100%";
const LIMITE = 60;

const S = { cerca: "", qR: "", mostra: { classi: LIMITE, unita: LIMITE }, ritardo: { v: null, errore: "", caricando: false, salvando: false, esito: "" } };
/* I GIORNI DI RITARDO degli ordini (D-251, Walter 15/11): «se lasciato a 0, nessun prodotto sara' mai in ritardo». Il valore sta in /api/ordini (una riga per locale): si legge
   quando si apre Setup e si scrive col pulsante. Chi non puo' ordinare ne' consegnare ma ha il permesso di Setup lo legge e lo scrive lo stesso. */
function leggiRitardo() {
  const R = S.ritardo;
  if (R.caricando || R.v != null) return;
  R.caricando = true; R.errore = "";
  fetch("/api/ordini", { credentials: "same-origin", headers: { Accept: "application/json" } })
    .then(r => { if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); } return r.json().catch(() => ({})).then(j => { if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status); return j; }); })
    .then(j => { R.v = Number.isInteger(j.giorni_ritardo) ? j.giorni_ritardo : 3; if (j.schema_ok === false) R.errore = "Gli ordini non sono ancora attivi su questo database."; })
    .catch(e => { R.errore = (e && e.message) || String(e); })
    .then(() => { R.caricando = false; const b = el("st-ritardo-c"); if (b) b.innerHTML = ritardoHtml(); });
}
function ritardoHtml() {
  const R = S.ritardo;
  if (R.v == null) return R.errore ? "<div class='note'>⚠️ " + esc(R.errore) + " <button type='button' class='sa-btn' data-st-ritardo='ricarica'>Riprova</button></div>" : "<div class='sd'>Carico…</div>";
  return "<div style='display:flex;flex-wrap:wrap;gap:10px 14px;align-items:flex-end'>"
    + "<label style='display:flex;flex-direction:column;gap:3px;font-size:12.5px;color:var(--tx3)'>Giorni dall’invio<input type='number' min='0' max='60' step='1' inputmode='numeric' id='st-ritardo-g' value='" + escA(String(R.v)) + "' style='width:96px;" + "font:inherit;font-size:16px;padding:7px 9px;border-radius:7px;border:1px solid var(--line);background:var(--sa-bg);color:var(--tx)'" + (PUO ? "" : " disabled") + "></label>"
    + (PUO ? "<button type='button' class='sa-btn on' data-st-ritardo='salva'" + (R.salvando ? " disabled" : "") + ">" + (R.salvando ? "Salvo…" : "Salva") + "</button>" : "")
    + "<span class='sm' id='st-ritardo-e' role='status'>" + esc(R.esito || "") + "</span></div>"
    + "<div class='sd' style='margin-top:8px'>" + (R.v === 0 ? "<b>Nessun ritardo:</b> con 0 nessun prodotto è mai considerato «in ritardo»; resta «in transito» finché non arriva." : "Un prodotto inviato e non ancora arrivato è «in ritardo» (rosso) dopo <b>" + R.v + (R.v === 1 ? " giorno" : " giorni") + "</b> dall’invio dell’ordine. I parziali restano gialli.") + "</div>";
}
window.MEDUZA_RICERCHE = window.MEDUZA_RICERCHE || {};
window.MEDUZA_RICERCHE.setup = () => { S.cerca = ""; S.qR = ""; S.mostra = { classi: LIMITE, unita: LIMITE }; };

function post(corpo) {
  return fetch("/api/prezzi_base", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) })
    .then(function (r) {
      if (r.status === 401) { location.href = "/"; throw new Error("sessione scaduta"); }
      return r.json().then(function (j) { return { ok: r.ok && j && j.ok, j: j }; });
    }).then(function (e) { if (!e.ok) throw new Error((e.j && e.j.errore) || "salvataggio non riuscito"); return e.j; });
}
const dis = () => (PUO ? "" : " disabled title='Sola lettura per il tuo livello'");

/* ------------------------------------------------------------------ 1. la struttura */
/* il livello che sta sotto: cosa si aggiunge con il ➕ di una riga */
const FIGLIO = { macro: { liv: "categoria", art: "una categoria", nome: "categoria" }, categoria: { liv: "sottocategoria", art: "una sottocategoria", nome: "sottocategoria" },
  sottocategoria: { liv: "gruppo", art: "un gruppo", nome: "gruppo" } };
const eCreataQui = (liv, voce, padre) => M.eCreata(liv, liv === "macro" || liv === "categoria" ? "" : padre, voce);
const ETICHETTA = { macro: "della macro", categoria: "della categoria", sottocategoria: "della sottocategoria", gruppo: "del gruppo" };
const emoDi = (liv, voce) => (liv === "macro" ? M.emoMacro(voce) : liv === "categoria" ? M.emoCat(voce) : liv === "sottocategoria" ? M.emoSub(voce) : M.emoGrp(voce)) || "";
/* una riga: ▸ emoji nome  [😀] [✎] [🗑]. `figli` = HTML dei figli (se ce ne sono la riga e' un <details>) */
function nodo(liv, voce, padre, figli, n) {
  const nome = nm(liv, voce, padre), emo = emoDi(liv, voce);
  const q = piega(nome + " " + voce);
  const bott = "<span class='st-az'>"
    + "<button type='button' class='sa-btn st-b' data-st='emoji'" + dis() + " title='Cambia l’emoji " + ETICHETTA[liv] + "' aria-label='Emoji'>" + (emo || "😀") + "</button>"
    + "<button type='button' class='sa-btn st-b' data-st='nome'" + dis() + " title='Cambia il nome " + ETICHETTA[liv] + "' aria-label='Nome'>✏️</button>"
    + (FIGLIO[liv] ? "<button type='button' class='sa-btn st-b' data-st='aggiungi'" + dis() + " title='Aggiungi " + FIGLIO[liv].art + "' aria-label='Aggiungi'>➕</button>" : "")
    + (eCreataQui(liv, voce, padre) ? "<button type='button' class='sa-btn st-b' data-st='togli'" + dis() + " title='Togli: l’hai creata tu da Setup' aria-label='Togli'>✖</button>"
      : liv === "macro" ? "" : "<button type='button' class='sa-btn st-b' data-st='elimina'" + dis() + " title='Elimina: scegli dove vanno i prodotti' aria-label='Elimina'>🗑</button>")
    + "</span>";
  const testa = "<span class='st-nome'>" + esc((emo ? emo + " " : "") + nome) + (nome !== voce ? " <span class='p sm'>(di sistema: " + esc(voce) + ")</span>" : "")
    + (n != null ? " <span class='p sm'>· " + n + "</span>" : "") + "</span>" + bott;
  const attr = " data-liv='" + liv + "' data-voce='" + escA(voce) + "' data-padre='" + escA(padre || "") + "' data-q='" + escA(q) + "'";
  if (figli) return "<details class='st-n lv-" + liv + "'" + attr + "><summary class='st-row'>" + testa + "</summary><div class='st-k'>" + figli + "</div></details>";
  return "<div class='st-n st-leaf'" + attr + "><div class='st-row'>" + testa + "</div></div>";
}
function struttura() {
  const A = M.alberoClassi();
  const perM = new Map();
  /* tutte le macro, anche quelle senza categorie (create da Setup, o del config senza prodotti): sono il punto da cui si aggiunge */
  for (const m of (M.MACRO_ORDINE || [])) if (m !== M.MACRO_NC) perM.set(m, []);
  for (const c of A) { if (!perM.has(c.macro)) perM.set(c.macro, []); perM.get(c.macro).push(c); }
  return [...perM.entries()].map(([m, cats]) => nodo("macro", m, "", cats.map(c =>
    nodo("categoria", c.c, "", c.subs.map(s =>
      nodo("sottocategoria", s.s, c.c, s.gruppi.map(g => nodo("gruppo", g, s.s, "", null)).join(""), s.gruppi.length ? s.gruppi.length + (s.gruppi.length === 1 ? " gruppo" : " gruppi") : null)
    ).join(""), c.subs.length + (c.subs.length === 1 ? " sottocategoria" : " sottocategorie"))
  ).join(""), cats.length + (cats.length === 1 ? " categoria" : " categorie"))).join("");
}

/* le voci create da Setup che stanno DENTRO una voce (anche create), dal fondo: prima i gruppi, poi le sottocategorie, poi le categorie. Servono a «Togli»:
   una categoria creata con dentro sottocategorie vuote si toglie in una volta sola. */
function vociCreateDentro(liv, voce) {
  const cr = M.creaLista();
  const cats = liv === "macro" ? cr.filter(e => e[0] === "categoria" && e[3] === voce).map(e => e[2]) : liv === "categoria" ? [voce] : [];
  const subs = liv === "sottocategoria" ? [voce] : cr.filter(e => e[0] === "sottocategoria" && cats.indexOf(e[1]) >= 0).map(e => e[2]);
  const grp = cr.filter(e => e[0] === "gruppo" && subs.indexOf(e[1]) >= 0).map(e => ({ livello: "gruppo", voce: e[2], padre: e[1] }));
  const sot = liv === "sottocategoria" ? [] : cr.filter(e => e[0] === "sottocategoria" && cats.indexOf(e[1]) >= 0).map(e => ({ livello: "sottocategoria", voce: e[2], padre: e[1] }));
  const cat = liv === "macro" ? cr.filter(e => e[0] === "categoria" && e[3] === voce).map(e => ({ livello: "categoria", voce: e[2], padre: "" })) : [];
  return grp.concat(sot, cat);
}
/* ------------------------------------------------------------------ 2. voci eliminate */
const LIV_IT = { categoria: "Categoria", sottocategoria: "Sottocategoria", gruppo: "Gruppo" };
function eliminateHtml() {
  const L = M.elimElenco();
  if (!L.length) return "<div class='p sm'>Nessuna voce eliminata.</div>";
  return "<div class='tw'><table class='rsp tal'><thead><tr><th>Voce eliminata</th><th>I prodotti vanno in</th><th></th></tr></thead><tbody>"
    + L.map((x, i) => "<tr><td data-lab='Voce eliminata'><b>" + esc(LIV_IT[x.livello]) + "</b> · " + esc((x.padre ? x.padre + " › " : "") + x.voce) + "</td>"
      + "<td data-lab='I prodotti vanno in'>" + (x.dest.c === "Non classificato" && x.dest.s === "Non classificato" ? "<span class='fl'>era vuota: nessun prodotto da spostare</span>"
        : esc(x.dest.c + " › " + x.dest.s + (x.dest.g ? " › " + x.dest.g : ""))) + "</td>"
      + "<td><button type='button' class='sa-btn' data-st-rip-el='" + i + "'" + dis() + ">↩ Ripristina</button><span class='p sm' data-st-esito></span></td></tr>").join("")
    + "</tbody></table></div>";
}

/* ------------------------------------------------------------------ 3. cestino dei prodotti */
function cestinoHtml() {
  const tutte = M.cestinoVoci(), vive = tutte.filter(v => !v.scaduto), scadute = tutte.length - vive.length;
  if (!vive.length) return "<div class='p sm'>Il cestino è vuoto" + (scadute ? " (" + scadute + " già eliminati dopo 30 giorni)" : "") + ".</div>";
  return "<div class='tw'><table class='rsp tal'><thead><tr><th>Prodotto</th><th>Fornitore</th><th>Rimasti</th><th></th></tr></thead><tbody>"
    + vive.map((v, i) => "<tr><td data-lab='Prodotto'>" + esc(v.descrizione) + "</td><td data-lab='Fornitore'>" + esc(v.fornitore) + "</td>"
      + "<td data-lab='Rimasti'>" + (v.giorni === 1 ? "ultimo giorno" : v.giorni + " giorni") + "</td>"
      + "<td><button type='button' class='sa-btn' data-st-rip-ce='" + i + "'" + dis() + ">↩ Ripristina</button><span class='p sm' data-st-esito></span></td></tr>").join("")
    + "</tbody></table></div>" + (scadute ? "<div class='p sm'>" + scadute + " già eliminati dopo 30 giorni.</div>" : "");
}

/* ------------------------------------------------------------------ 4. prodotti spostati a mano */
const classi = () => (Array.isArray(window.CLASSI_MAN_DB) ? window.CLASSI_MAN_DB : []).filter(e => e && e[0] && e[1] && e[2]);
function classiHtml() {
  const q = piega(S.qR).split(/\s+/).filter(Boolean);
  const tutte = classi(), vis = tutte.filter(e => !q.length || q.every(w => piega(e.slice(0, 5).join(" ")).indexOf(w) >= 0));
  if (!tutte.length) return "<div class='p sm'>Nessun prodotto spostato a mano.</div>";
  const parte = vis.slice(0, S.mostra.classi);
  return "<div class='tw'><table class='rsp tal'><thead><tr><th>Prodotto</th><th>Fornitore</th><th>Messo in</th><th></th></tr></thead><tbody>"
    + parte.map(e => "<tr><td data-lab='Prodotto'>" + esc(e[0]) + "</td><td data-lab='Fornitore'>" + esc(e[1]) + "</td>"
      + "<td data-lab='Messo in'>" + esc(e[2] + " › " + e[3] + (e[4] ? " › " + e[4] : "")) + "</td>"
      + "<td><button type='button' class='sa-btn' data-st-cl='" + tutte.indexOf(e) + "'" + dis() + ">↩ Automatica</button><span class='p sm' data-st-esito></span></td></tr>").join("")
    + (vis.length ? "" : "<tr><td colspan='4' class='p'>Nessun prodotto corrisponde.</td></tr>") + "</tbody></table></div>"
    + (vis.length > parte.length ? "<button type='button' class='btn pv-mini' data-st-altre='classi'>Mostra altri " + Math.min(LIMITE, vis.length - parte.length) + " (ne restano " + (vis.length - parte.length) + ")</button>" : "");
}

/* ------------------------------------------------------------------ 5. unità scelte a mano */
const unitaMan = () => (Array.isArray(window.UNITA_MAN_DB) ? window.UNITA_MAN_DB : []).filter(e => e && e[0] && e[1] && e[2]);
function unitaHtml() {
  const q = piega(S.qR).split(/\s+/).filter(Boolean);
  const tutte = unitaMan(), vis = tutte.filter(e => !q.length || q.every(w => piega(e.join(" ")).indexOf(w) >= 0));
  if (!tutte.length) return "<div class='p sm'>Nessuna unità scelta a mano.</div>";
  const parte = vis.slice(0, S.mostra.unita), base = M.unitaScelte();
  return "<div class='tw'><table class='rsp tal'><thead><tr><th>Prodotto</th><th>Fornitore</th><th>Unità</th></tr></thead><tbody>"
    + parte.map(e => {
      const tutteU = base.concat(base.indexOf(e[2]) < 0 ? [e[2]] : []);
      return "<tr><td data-lab='Prodotto'>" + esc(e[0]) + "</td><td data-lab='Fornitore'>" + esc(e[1]) + "</td><td data-lab='Unità'>"
        + "<select data-st-um='" + unitaMan().indexOf(e) + "' style='" + SEL + "'" + dis() + ">"
        + tutteU.map(u => "<option" + (u === e[2] ? " selected" : "") + ">" + esc(u) + "</option>").join("")
        + "<option value='__togli__'>Togli: torna senza unità</option></select> <span class='p sm' data-st-esito></span></td></tr>";
    }).join("")
    + (vis.length ? "" : "<tr><td colspan='3' class='p'>Nessuna unità corrisponde.</td></tr>") + "</tbody></table></div>"
    + (vis.length > parte.length ? "<button type='button' class='btn pv-mini' data-st-altre='unita'>Mostra altre " + Math.min(LIMITE, vis.length - parte.length) + " (ne restano " + (vis.length - parte.length) + ")</button>" : "");
}

/* ------------------------------------------------------------------ 0. centri di costo */
const EMO_CENTRI = ["🍕", "🍝", "🍳", "🥗", "🍔", "🌮", "🍣", "🥐", "🍰", "🍦", "☕", "🍺", "🍷", "🍹", "🥂", "🎉", "🛵", "🏨", "🛒", "🏖️", "🍽️", "🔥", "⭐", "🎶"];
const RC_ = () => window.MEDUZA_REPARTI;
const centriTutti = () => (RC_() && RC_().tutti ? RC_().tutti() : []);
const palette = () => "<span class='st-pal'>" + EMO_CENTRI.map(e => "<button type='button' class='sa-btn st-b' data-st-pal='" + e + "' title='Usa " + e + "'>" + e + "</button>").join("") + "</span>";
function centriHtml() {
  const R = RC_();
  if (!R) return "<div class='p sm'>I centri non sono disponibili.</div>";
  if (!R.schemaOk()) return "<div class='p sm'>Carico i centri…</div>";
  const riga = r => "<div class='st-cr' data-st-c='" + r.id + "' style='display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0;" + (r.attivo ? "" : "opacity:.6") + "'>"
    + "<input type='text' data-st-ce maxlength='8' value='" + escA(r.emoji || "") + "' placeholder='🙂' aria-label='Emoji' style='" + SEL + ";width:56px;text-align:center;font-size:18px'" + dis() + ">"
    + "<input type='text' data-st-cn maxlength='60' value='" + escA(r.nome) + "' aria-label='Nome del centro' style='" + SEL + ";width:220px'" + dis() + ">"
    + "<details style='display:inline-block'><summary class='sa-btn st-b' style='list-style:none;cursor:pointer'>😀 Scegli</summary>" + palette() + "</details>"
    + "<button type='button' class='sa-btn on' data-st-csalva" + dis() + ">Salva</button>"
    + (r.attivo ? "<button type='button' class='sa-btn' data-st-carch='0'" + dis() + " title='Toglie il centro dalle liste; lo storico resta'>🗑 Elimina</button>"
      : "<span class='p sm'>eliminato</span><button type='button' class='sa-btn' data-st-carch='1'" + dis() + ">↩ Riattiva</button>")
    + "<span class='p sm' data-st-esito></span></div>";
  return centriTutti().map(riga).join("")
    + (PUO ? "<div class='st-cr' data-st-cnuovo style='display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:12px;padding-top:10px;border-top:1px solid var(--line)'>"
      + "<input type='text' data-st-ce maxlength='8' placeholder='🙂' aria-label='Emoji del nuovo centro' style='" + SEL + ";width:56px;text-align:center;font-size:18px'>"
      + "<input type='text' data-st-cn maxlength='60' placeholder='Nome del nuovo centro' aria-label='Nome del nuovo centro' style='" + SEL + ";width:220px'>"
      + "<details style='display:inline-block'><summary class='sa-btn st-b' style='list-style:none;cursor:pointer'>😀 Scegli</summary>" + palette() + "</details>"
      + "<button type='button' class='sa-btn on' data-st-ccrea>➕ Crea centro</button><span class='p sm' data-st-esito></span></div>" : "");
}

/* ------------------------------------------------------------------ pagina */
const sez = (id, titolo, nota, corpo, aperta) => "<details class='dt' id='" + id + "'" + (aperta ? " open" : "") + " style='margin-top:12px'><summary>" + titolo + "</summary>"
  + "<div class='dtb'><div class='hint' style='margin:0 0 8px'>" + nota + "</div>" + corpo + "</div></details>";
V.setup = function () {
  const manca = [];
  if (window.NOMI_OK === false) manca.push("i nomi");
  if (window.EMOJI_OK === false) manca.push("le emoji");
  if (window.ELIMINATE_OK === false) manca.push("l’eliminazione delle categorie");
  if (window.CESTINO_OK === false) manca.push("il cestino");
  const avviso = manca.length ? "<div class='note'>⚠️ Non sono ancora attivi " + manca.join(", ") + ": manca lo schema sul database (lo applica il server con «sync.js --schema»).</div>" : "";
  const nCest = M.cestinoVoci().filter(v => !v.scaduto).length, nEl = M.elimElenco().length;
  const h = "<div id='st-root'>" + avviso
    + "<div class='card' style='padding:14px 16px'><div class='sd' style='margin:0'>Ogni scelta che fai qui <b>vale da sola anche per le fatture che arriveranno</b>: "
    + "si ricorda per nome della voce, o per descrizione e fornitore del prodotto. Le fatture non si toccano mai. Vale per tutti i dispositivi.</div></div>"
    + sez("st-centri", "🏪 Centri di costo · nome ed emoji", "Crea, rinomina, cambia l’emoji o elimina un centro: compare subito in «Centri di costo», Ordini e ovunque si scelga un centro. "
      + "Un centro eliminato si archivia (lo storico delle divisioni resta leggibile) e si può riattivare. Al massimo 8 centri attivi.",
      "<div id='st-centri-c'>" + centriHtml() + "</div>", true)
    + sez("st-struttura", "🌳 Struttura · macro, categorie, sottocategorie e gruppi",
      "✎ cambia il nome (solo come si legge: benchmark, centri e permessi restano gli stessi) · 😀 cambia l’emoji · 🗑 elimina: scegli tu dove vanno i prodotti.",
      "<div class='ft-barra' style='margin-bottom:8px'><input type='search' id='st-q' placeholder='Cerca una categoria, sottocategoria o gruppo…' autocomplete='off' value='" + escA(S.cerca) + "'></div>"
      + (PUO ? "<div style='margin-bottom:8px'><button type='button' class='sa-btn on' data-st-nuova-macro>➕ Nuova macro</button></div>" : "")
      + "<div id='st-albero'>" + struttura() + "</div>", true)
    + sez("st-elim", "🗑 Voci eliminate · " + nEl, "Il prodotto non sparisce: va dove hai scelto, anche per le fatture nuove. Ripristina e torna dov’era.", eliminateHtml(), nEl > 0)
    + sez("st-cest", "🗑 Cestino dei prodotti · " + nCest, "Un prodotto cestinato esce da Articoli, prezzi e alert. Per 30 giorni lo ripristini; dopo resta escluso per sempre.", cestinoHtml(), nCest > 0)
    + sez("st-classi", "📂 Prodotti spostati a mano · " + classi().length, "Messi in un’altra categoria dalla scheda del prodotto o dalla selezione multipla. «Automatica» li rimette dove li mette il gestionale.",
      "<div class='ft-barra' style='margin-bottom:8px'><input type='search' id='st-qr' placeholder='Cerca un prodotto o un fornitore…' autocomplete='off' value='" + escA(S.qR) + "'></div><div id='st-classi-c'>" + classiHtml() + "</div>")
    + sez("st-um", "📏 Unità scelte a mano · " + unitaMan().length, "Per i prodotti la cui fattura non dice l’unità. Si cambia o si toglie; vale per le fatture nuove con la stessa descrizione dello stesso fornitore.",
      "<div id='st-um-c'>" + unitaHtml() + "</div>")
    + sez("st-ritardo", "🚚 Ordini · quando un prodotto è «in ritardo»", "Dopo quanti giorni dall’invio un prodotto non ancora arrivato diventa rosso («in ritardo») nelle Consegne e in «In transito». <b>0 = mai.</b> Vale per questo locale.",
      "<div id='st-ritardo-c'>" + ritardoHtml() + "</div>")
    + "</div>";
  return { html: h, after: function () { const r = el("st-root"); if (r) { aggancia(r); leggiRitardo(); } } };
};

/* ------------------------------------------------------------------ i clic */
function aggancia(root) {
  const P = V._sp;                                     // le tendine di categoria di Articoli (views3.js)
  const chiudiPannelli = () => root.querySelectorAll("[data-st-box]").forEach(b => b.remove());
  const rinfresca = () => window.MEDUZA_RENDER_TIENI();
  const esito = (b, t) => { const s = b.parentElement && b.parentElement.querySelector("[data-st-esito]"); if (s) s.textContent = t; };

  /* ricerca nella struttura: si nasconde cio' che non c'entra, si aprono i rami con una corrispondenza */
  const q = el("st-q");
  const filtra = () => {
    S.cerca = q.value;
    const w = piega(q.value).split(/\s+/).filter(Boolean), nodi = root.querySelectorAll("#st-albero .st-n");
    if (!w.length) { nodi.forEach(n => { n.hidden = false; }); return; }
    nodi.forEach(n => { n.hidden = true; });
    nodi.forEach(n => {
      if (!w.every(x => n.dataset.q.indexOf(x) >= 0)) return;
      n.hidden = false;
      for (let p = n.parentElement; p && p !== root; p = p.parentElement) if (p.classList && p.classList.contains("st-n")) { p.hidden = false; p.open = true; }
    });
  };
  if (q) { q.addEventListener("input", filtra); if (q.value) filtra(); }
  const qr = el("st-qr");
  if (qr) qr.addEventListener("input", function () {
    S.qR = qr.value; S.mostra.classi = LIMITE; S.mostra.unita = LIMITE;
    el("st-classi-c").innerHTML = classiHtml(); el("st-um-c").innerHTML = unitaHtml();
  });

  root.addEventListener("change", function (e) {
    const sel = e.target.closest && e.target.closest("select[data-st-um]");
    if (!sel) return;
    const r = unitaMan()[+sel.dataset.stUm];
    if (!r) return;
    sel.disabled = true;
    post({ unita_man: [{ descrizione: r[0], fornitore: r[1], unita: sel.value === "__togli__" ? null : sel.value }] })
      .then(j => { M.unitaManualeScritta(j.scritto); rinfresca(); },
        err => { sel.disabled = false; esito(sel, "⚠ non salvato: " + (err && err.message ? err.message : "errore")); });
  });

  root.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" || !e.target.closest) return;
    const i = e.target.closest("[data-st-in]");
    if (i) { e.preventDefault(); const ok = i.closest("[data-st-box]").querySelector("[data-st-ok]"); if (ok) ok.click(); }
  });

  /* i centri: stesso stato della pagina Centri, quindi ogni scrittura si vede li' subito */
  const cBox = () => el("st-centri-c");
  const cRidisegna = () => { const c = cBox(); if (c) c.innerHTML = centriHtml(); };
  if (window.MEDUZA_REPARTI && window.MEDUZA_REPARTI.carica) window.MEDUZA_REPARTI.carica(false).then(cRidisegna);
  root.addEventListener("click", function (e) {
    const rb = e.target.closest && e.target.closest("[data-st-ritardo]");
    if (rb) {
      const R = S.ritardo, box = el("st-ritardo-c");
      if (rb.dataset.stRitardo === "ricarica") { R.v = null; R.errore = ""; if (box) box.innerHTML = ritardoHtml(); return leggiRitardo(); }
      if (R.salvando) return;
      const inp = el("st-ritardo-g"), t = inp ? String(inp.value).trim() : "";
      const n = /^\d+$/.test(t) ? Number(t) : NaN;
      if (!(n >= 0 && n <= 60)) { R.esito = "⚠ scrivi un numero intero da 0 a 60 (0 = mai in ritardo)"; if (el("st-ritardo-e")) el("st-ritardo-e").textContent = R.esito; return; }
      R.salvando = true; R.esito = ""; if (box) box.innerHTML = ritardoHtml();
      fetch("/api/ordini", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ azione: "ritardo", giorni: n }) })
        .then(r => r.json().catch(() => ({})).then(j => { if (!r.ok) throw new Error(j && j.errore ? j.errore : "il server ha risposto " + r.status); return j; }))
        .then(j => {
          R.v = Number.isInteger(j.giorni_ritardo) ? j.giorni_ritardo : n; R.esito = "✓ Salvato";
          /* la pagina Ordini, se e' gia' stata aperta, rilegge subito: il ritardo cambia i colori delle Consegne */
          if (window.MEDUZA_ORDINI && window.MEDUZA_ORDINI.carica) window.MEDUZA_ORDINI.carica(true);
        })
        .catch(err => { R.esito = "⚠ non salvato: " + err.message; })
        .then(() => { R.salvando = false; const b = el("st-ritardo-c"); if (b) b.innerHTML = ritardoHtml(); });
      return;
    }
    const t = e.target.closest && e.target.closest("button");
    if (!t || !root.contains(t) || t.disabled) return;
    const rigaC = t.closest(".st-cr");
    if (rigaC) {
      const R = window.MEDUZA_REPARTI, em = rigaC.querySelector("[data-st-ce]"), nm_ = rigaC.querySelector("[data-st-cn]");
      const fallito = err => { t.disabled = false; esito(t, "⚠ " + (err && err.message ? err.message : "errore")); };
      if (t.hasAttribute("data-st-pal")) { em.value = t.dataset.stPal; const d = t.closest("details"); if (d) d.open = false; return; }
      const emoji = em ? em.value.trim() : "";
      if (emoji && (/[A-Za-z0-9\s]/.test(emoji) || emoji.length > 16)) return esito(t, "⚠ l’emoji è solo un’icona");
      if (t.hasAttribute("data-st-ccrea")) {
        const nome = nm_.value.replace(/\s+/g, " ").trim();
        if (!nome) return esito(t, "⚠ scrivi il nome");
        t.disabled = true;
        R.scrivi({ azione: "reparto", nome, emoji: emoji || null }).then(cRidisegna, fallito);
        return;
      }
      if (t.hasAttribute("data-st-csalva")) {
        const nome = nm_.value.replace(/\s+/g, " ").trim();
        if (!nome) return esito(t, "⚠ scrivi il nome");
        t.disabled = true;
        R.scrivi({ azione: "reparto", id: +rigaC.dataset.stC, nome, emoji: emoji || null }).then(() => { cRidisegna(); const c = cBox().querySelector("[data-st-c='" + rigaC.dataset.stC + "'] [data-st-esito]"); if (c) c.textContent = "✓ salvato"; }, fallito);
        return;
      }
      if (t.hasAttribute("data-st-carch")) {
        const on = t.dataset.stCarch === "1";
        if (!on && !confirm("Eliminare «" + nm_.value + "»? Sparisce dalle liste e dai nuovi acquisti; lo storico delle divisioni resta e puoi riattivarlo quando vuoi.")) return;
        t.disabled = true;
        R.scrivi({ azione: "reparto", id: +rigaC.dataset.stC, attivo: on }).then(cRidisegna, fallito);
        return;
      }
    }

    /* le tabelle: ripristini e «mostra altri» */
    if (t.hasAttribute("data-st-altre")) { S.mostra[t.dataset.stAltre] += LIMITE; (t.dataset.stAltre === "classi" ? el("st-classi-c").innerHTML = classiHtml() : el("st-um-c").innerHTML = unitaHtml()); return; }
    if (t.hasAttribute("data-st-rip-el")) {
      const x = M.elimElenco()[+t.dataset.stRipEl];
      if (!x) return;
      t.disabled = true;
      post({ voci_elim: [{ azione: "ripristina", livello: x.livello, padre: x.padre, voce: x.voce }] })
        .then(j => { M.elimScritte(j.scritto); rinfresca(); }, err => { t.disabled = false; esito(t, "⚠ " + (err && err.message ? err.message : "errore")); });
      return;
    }
    if (t.hasAttribute("data-st-rip-ce")) {
      const v = M.cestinoVoci().filter(y => !y.scaduto)[+t.dataset.stRipCe];
      if (!v) return;
      t.disabled = true;
      post({ cestino: [{ azione: "ripristina", descrizione: v.descrizione, fornitore: v.fornitore }] })
        .then(j => { M.cestinoScritto(j.scritto); M.ricaricaVista(); }, err => { t.disabled = false; esito(t, "⚠ " + (err && err.message ? err.message : "errore")); });
      return;
    }
    if (t.hasAttribute("data-st-cl")) {
      const r = classi()[+t.dataset.stCl];
      if (!r) return;
      t.disabled = true;
      post({ classi_man: [{ descrizione: r[0], fornitore: r[1], categoria: null }] })
        .then(j => { M.classiManualiScritte(j.scritto); rinfresca(); }, err => { t.disabled = false; esito(t, "⚠ " + (err && err.message ? err.message : "errore")); });
      return;
    }

    if (t.hasAttribute("data-st-nuova-macro")) {
      e.preventDefault();
      const alb = el("st-albero");
      if (alb.previousElementSibling && alb.previousElementSibling.matches("[data-st-box]")) { chiudiPannelli(); return; }
      chiudiPannelli();
      apriPannello(null, alb, "macro-nuova", P);
      return;
    }
    /* la struttura: ✎ 😀 ➕ ✖ 🗑 aprono un pannello sotto la riga */
    const azione = t.dataset.st;
    const n = t.closest(".st-n");
    if (azione && n) {
      e.preventDefault(); e.stopPropagation();             // un tasto dentro la riga non deve aprire o chiudere il ramo
      const riga = n.querySelector(":scope > .st-row"), gia = n.querySelector(":scope > [data-st-box]") || (riga && riga.nextElementSibling && riga.nextElementSibling.matches && riga.nextElementSibling.matches("[data-st-box]") ? riga.nextElementSibling : null);
      const era = gia && gia.dataset.stBox === azione;
      chiudiPannelli();
      if (era) return;
      apriPannello(n, riga, azione, P);
    }
  });

  function apriPannello(n, riga, azione, P, nonVuota) {
    const liv = n ? n.dataset.liv : "", voce = n ? n.dataset.voce : "", padre = n ? n.dataset.padre : "";
    const box = document.createElement("div");
    box.setAttribute("data-st-box", azione);
    box.style.cssText = "margin:8px 0 8px 18px;padding:10px 12px;border:1px solid var(--acc);border-radius:8px;background:var(--sa-k)";
    const bott = ok => "<div class='ed-az'><button type='button' class='sa-btn on' data-st-ok style='background:#238636;border-color:#238636;color:#fff'>" + ok + "</button>"
      + "<button type='button' class='sa-btn' data-st-no>Annulla</button></div>";
    const st = () => box.querySelector("[data-st-msg]");
    const err = m => { box.querySelectorAll("button,input,select").forEach(x => { x.disabled = false; }); st().textContent = "⚠ " + m; };
    const occupato = () => { box.querySelectorAll("button,input,select").forEach(x => { x.disabled = true; }); st().textContent = "salvo…"; };
    const chiudi = () => box.remove();
    const fine = () => { box.remove(); rinfresca(); };

    if (azione === "nome") {
      const ora = nm(liv, voce, padre), scelto = ora !== voce;
      box.innerHTML = "<div style='font-size:13.5px;margin-bottom:6px'><b>Cambia il nome " + ETICHETTA[liv] + "</b>" + (scelto ? " · di sistema: <b>" + esc(voce) + "</b>" : "") + "</div>"
        + "<div class='ed-r'><div class='ed-c'><input type='text' data-st-in maxlength='80' value='" + escA(ora) + "' style='" + SEL + ";width:100%;box-sizing:border-box' aria-label='Nuovo nome'></div>" + bott("Salva") + "</div>"
        + (scelto ? "<button type='button' class='sa-btn' data-st-reset style='margin-top:6px'>Nome di sistema</button>" : "") + "<div class='p sm' style='margin-top:6px' data-st-msg></div>";
      const manda = nome => { occupato(); post({ nomi: [{ livello: liv, padre: liv === "sottocategoria" ? padre : undefined, voce, nome }] }).then(j => { M.nomiScritti(j.scritto); fine(); }, x => err(x.message)); };
      box.addEventListener("click", function (ev) {
        const b = ev.target.closest("button"); if (!b) return;
        if (b.hasAttribute("data-st-no")) return chiudi();
        if (b.hasAttribute("data-st-reset")) return manda(null);
        if (!b.hasAttribute("data-st-ok")) return;
        const nome = box.querySelector("[data-st-in]").value.replace(/\s+/g, " ").trim();
        if (!nome) return err("scrivi il nome");
        if (nome === ora) return chiudi();
        manda(nome === voce ? null : nome);
      });
    } else if (azione === "emoji") {
      const ora = emoDi(liv, voce);
      box.innerHTML = "<div style='font-size:13.5px;margin-bottom:6px'><b>Emoji " + ETICHETTA[liv] + "</b> · " + esc(nm(liv, voce, padre)) + "</div>"
        + "<div class='ed-r'><div class='ed-c'><input type='text' data-st-in maxlength='8' value='" + escA(ora) + "' placeholder='😀' style='" + SEL + ";width:80px;text-align:center;font-size:18px' aria-label='Emoji'>"
        + " <span class='p sm'>Scrivi o incolla un’emoji (su Windows: tasto Windows + punto).</span></div>" + bott("Salva") + "</div>"
        + "<button type='button' class='sa-btn' data-st-reset style='margin-top:6px'>Torna a quella di prima</button><div class='p sm' style='margin-top:6px' data-st-msg></div>";
      const manda = emoji => { occupato(); post({ emoji: [{ livello: liv, voce, emoji }] }).then(j => { M.emojiScritte(j.scritto); fine(); }, x => err(x.message)); };
      box.addEventListener("click", function (ev) {
        const b = ev.target.closest("button"); if (!b) return;
        if (b.hasAttribute("data-st-no")) return chiudi();
        if (b.hasAttribute("data-st-reset")) return manda(null);
        if (!b.hasAttribute("data-st-ok")) return;
        const v = box.querySelector("[data-st-in]").value.trim();
        if (!v) return err("scrivi un’emoji");
        if (/[A-Za-z0-9\s]/.test(v) || v.length > 16) return err("solo un’icona, senza lettere o numeri");
        manda(v);
      });
    } else if (azione === "macro-nuova" || azione === "aggiungi") {
      /* crea una macro (dall'alto) o il figlio della riga: nome, emoji e, per una categoria, la macro e' quella della riga */
      const f = azione === "macro-nuova" ? { liv: "macro", nome: "macro" } : FIGLIO[liv];
      const macroDi = azione === "aggiungi" && liv === "macro" ? voce : null;
      box.innerHTML = "<div style='font-size:13.5px;margin-bottom:6px'><b>Nuov" + (f.liv === "macro" ? "a macro" : f.liv === "gruppo" ? "o gruppo" : "a " + f.nome) + "</b>"
        + (azione === "aggiungi" ? " in «" + esc(nm(liv, voce, padre)) + "»" : "") + "</div>"
        + "<div class='ed-r'><div class='ed-c'><input type='text' data-st-in maxlength='120' placeholder='Nome' style='" + SEL + ";width:100%;box-sizing:border-box' aria-label='Nome'>"
        + " <input type='text' data-st-emo maxlength='8' placeholder='😀' title='Emoji (facoltativa)' aria-label='Emoji' style='" + SEL + ";width:56px;text-align:center'>"
        + (f.liv === "macro" ? "<div style='margin-top:8px'><label class='p sm'>Si comporta come: <select data-st-comp style='" + SEL + "'>"
          + "<option value=''>Solo spesa (come Utenze, Manutenzioni)</option>"
          + "<option value='FOOD'>FOOD · cibo: kg, peso dalla descrizione, benchmark, food cost</option>"
          + "<option value='BEVERAGE'>BEVERAGE · bevande: litri, benchmark, food cost</option>"
          + "<option value='ATTREZZATURE E MATERIALI'>ATTREZZATURE E MATERIALI · benchmark dei prezzi</option>"
          + "</select></label><div class='p sm'>Da qui in poi la macro è trattata esattamente come quella scelta. Dopo averla creata aggiungi le categorie con il ➕.</div></div>" : "")
        + "</div>" + bott("Crea") + "</div>"
        + "<div class='p sm' style='margin-top:6px' data-st-msg></div>";
      box.addEventListener("click", function (ev) {
        const b = ev.target.closest("button"); if (!b) return;
        if (b.hasAttribute("data-st-no")) return chiudi();
        if (!b.hasAttribute("data-st-ok")) return;
        const nomeN = box.querySelector("[data-st-in]").value.replace(/\s+/g, " ").trim();
        const emo = box.querySelector("[data-st-emo]").value.trim();
        if (!nomeN) return err("scrivi il nome");
        if (/^non classificat/i.test(nomeN)) return err("«Non classificato» non si crea");
        if (emo && (/[A-Za-z0-9\s]/.test(emo) || emo.length > 16)) return err("l’emoji è solo un’icona, senza lettere o numeri");
        const v = { azione: "crea", livello: f.liv, voce: nomeN };
        if (f.liv === "categoria") v.macro = macroDi;
        if (f.liv === "macro") v.comporta = box.querySelector("[data-st-comp]").value || undefined;
        if (f.liv === "sottocategoria" || f.liv === "gruppo") v.padre = voce;
        occupato();
        post({ voci_nuove: [v] })
          .then(j => { M.creaScritte(j.scritto); return emo && window.EMOJI_OK !== false ? post({ emoji: [{ livello: f.liv, voce: nomeN, emoji: emo }] }).then(k => M.emojiScritte(k.scritto)).catch(function () { /* l'icona e' un di piu' */ }) : null; })
          .then(fine, x => err(x.message));
      });
    } else if (azione === "togli") {
      /* D-239: si toglie anche con dentro altre voci create da Setup, purche' siano vuote: partono nella stessa richiesta, dal fondo */
      const dentro = vociCreateDentro(liv, voce);
      box.innerHTML = "<div style='font-size:13.5px;margin-bottom:6px'><b>Togli «" + esc(nm(liv, voce, padre)) + "»</b> · l’hai creata tu da Setup</div>"
        + "<div class='ed-r'><div class='ed-c'><span class='p sm'>Non si cancella niente dalle fatture."
        + (dentro.length ? " Si tolgono anche le " + dentro.length + (dentro.length === 1 ? " voce" : " voci") + " create qui dentro, se sono vuote." : " Si toglie solo se non ha più niente dentro.") + "</span></div>" + bott("Togli") + "</div>"
        + "<div class='p sm' style='margin-top:6px' data-st-msg></div>";
      box.addEventListener("click", function (ev) {
        const b = ev.target.closest("button"); if (!b) return;
        if (b.hasAttribute("data-st-no")) return chiudi();
        if (!b.hasAttribute("data-st-ok")) return;
        occupato();
        const catena = dentro.concat([{ livello: liv, voce, padre }]).map(e => ({ azione: "togli", livello: e.livello, voce: e.voce, padre: e.livello === "macro" || e.livello === "categoria" ? undefined : e.padre }));
        post({ voci_nuove: catena })
          .then(j => { M.creaScritte(j.scritto); fine(); }, x => err(x.message));
      });
    } else {
      /* elimina: dove vanno i prodotti. Una voce VUOTA (nessuna fattura dentro) non ha prodotti da spostare: si elimina e basta (D-239) */
      if (!nonVuota && M.voceVuota(liv, padre, voce)) {
        /* D-259: cosa porta via con se' (sottocategorie e gruppi, tutti senza prodotti) */
        const alb = M.alberoClassi().find(c => c.c === (liv === "categoria" ? voce : padre));
        const subs = liv === "categoria" ? (alb ? alb.subs : []) : alb ? alb.subs.filter(s => s.s === voce) : [];
        const nSub = liv === "categoria" ? subs.length : 0, nGr = subs.reduce((t, s) => t + s.gruppi.length, 0);
        const dentro = (nSub ? " e le sue " + nSub + (nSub === 1 ? " sottocategoria" : " sottocategorie") : "") + (nGr ? (nSub ? " con " : " e i suoi ") + nGr + (nGr === 1 ? " gruppo" : " gruppi") : "");
        box.innerHTML = "<div style='font-size:13.5px;margin-bottom:6px'><b>Elimina " + esc(LIV_IT[liv].toLowerCase()) + " «" + esc(nm(liv, voce, padre)) + "»</b> · è vuota</div>"
          + "<div class='ed-r'><div class='ed-c'><span class='p sm'>Non ha nessun prodotto dentro: non c’è niente da spostare. " + (dentro ? "Si eliminano insieme" + esc(dentro) + " (nessuno ha prodotti). " : "")
          + "Sparisce dall’albero e dalle liste; si può ripristinare da «Voci eliminate».</span></div>" + bott("Elimina") + "</div>"
          + "<div class='p sm' style='margin-top:4px' data-st-msg></div>";
        box.addEventListener("click", function (ev) {
          const b = ev.target.closest("button"); if (!b) return;
          if (b.hasAttribute("data-st-no")) return chiudi();
          if (!b.hasAttribute("data-st-ok")) return;
          occupato();
          post({ voci_elim: [{ azione: "elimina", livello: liv, padre: liv === "categoria" ? undefined : padre, voce, vuota: true }] })
            .then(j => { M.elimScritte(j.scritto); fine(); }, x => {
              /* D-259: a schermo e' vuota ma il server ha righe che qui non si vedono (fatture fuori dal periodo caricato): si passa alla scelta della destinazione */
              if (/non è vuota/.test(x.message)) { box.remove(); apriPannello(n, riga, azione, P, true); const m = n && n.querySelector("[data-st-box] [data-st-msg]"); if (m) m.textContent = "ℹ️ Ha prodotti di fatture non caricate in questo periodo: scegli dove vanno."; return; }
              err(x.message);
            });
        });
      } else {
      if (!P) return;
      box.innerHTML = "<div style='font-size:13.5px;margin-bottom:6px'><b>Elimina " + esc(LIV_IT[liv].toLowerCase()) + " «" + esc(nm(liv, voce, padre)) + "»</b> · scegli dove vanno i suoi prodotti</div>"
        + "<div class='ed-r'><div class='ed-c'>" + P.tendineHtml("") + "</div>" + bott("Elimina") + "</div>"
        + "<div class='p sm' style='margin-top:6px'>I prodotti, anche quelli delle fatture che arriveranno, vanno nella destinazione scelta. Si può ripristinare da «Voci eliminate».</div>"
        + "<div class='p sm' style='margin-top:4px' data-st-msg></div>";
      const T = P.agganciaTendine(box, null);
      box.addEventListener("click", function (ev) {
        const b = ev.target.closest("button"); if (!b) return;
        if (b.hasAttribute("data-st-no")) return chiudi();
        if (!b.hasAttribute("data-st-ok")) return;
        const v = T.leggi();
        if (v.errore) return err(v.errore);
        occupato();
        post({ voci_elim: [{ azione: "elimina", livello: liv, padre: liv === "categoria" ? undefined : padre, voce,
          dest: { categoria: v.c, sottocategoria: v.s, gruppo: v.g, macro: v.macro } }] })
          .then(j => { M.elimScritte(j.scritto); return P.salvaEmojiNuove(v.emo); })
          .then(fine, x => err(x.message));
      });
      }
    }
    if (!n) riga.insertAdjacentElement("beforebegin", box);
    else if (riga) riga.insertAdjacentElement("afterend", box); else n.appendChild(box);
    if (n && n.tagName === "DETAILS") n.open = true;
    const i = box.querySelector("[data-st-in]"); if (i) { i.focus(); i.select(); } else if (P && azione === "elimina") T0(box);
  }
  function T0(box) { const s = box.querySelector("[data-sp-cat]"); if (s) s.focus(); }
}
})();
