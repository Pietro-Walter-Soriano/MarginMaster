(function () {
"use strict";
const M = window.MEDUZA, V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M, API = "/api/dipendenti", BLOCCO = 1048576;
const TIPI = { busta_paga: "Busta paga", contratto: "Contratto", mansionario: "Mansionario", video: "Video" };
const SCHEDE = { persone: "Anagrafica e mansioni", file: "Documenti e video", turni: "Turni settimanali" };
const CAMPI = [["nome", "Nome", 100], ["cognome", "Cognome", 100], ["qualifica", "Qualifica", 100], ["reparto", "Reparto", 100], ["email", "E-mail", 160, "email"], ["telefono", "Telefono", 40, "tel"], ["assunto_il", "Data di assunzione", 10, "date"]];
const gg = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const lunedi = () => { const d = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }); return gg(d, -((new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7)); };
const fmt = new Intl.DateTimeFormat("it-IT", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const dataIt = d => fmt.format(new Date(d + "T00:00:00Z"));
const ora = n => String(Math.floor(n % 1440 / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
const ore = n => Math.floor(n / 60) + " h" + (n % 60 ? " " + n % 60 + " m" : "");
const euro = n => M.eur(n / 100, 2);
const nome = p => p.nome + " " + p.cognome;
const vuoto = () => ({ tab: "persone", persone: null, archivio: false, scelto: "", file: null, turni: null, settimana: lunedi(), form: null, attesa: false, scrive: false, errore: "", esito: "" });
let S = vuoto();
const radice = () => document.getElementById("dip-root");
const persona = id => (S.persone || []).find(p => String(p.id) === String(id));
const btn = (a, t, opt = "", classe = "") => `<button type='button' class='btn ${classe}' data-dip='${a}' ${opt}>${t}</button>`;
async function api(query = "", corpo) {
  const r = await fetch(API + query, corpo ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) } : { credentials: "same-origin", cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.errore || "Operazione non riuscita (" + r.status + ").");
  return j;
}
async function carica(aggiorna = false) {
  const u = S;
  u.attesa = true; u.errore = ""; disegna();
  try {
    if (!u.persone || aggiorna) u.persone = (await api()).persone;
    if (!u.persone.some(p => String(p.id) === u.scelto)) u.scelto = String((u.persone.find(p => p.attivo) || u.persone[0])?.id || "");
    if (u.tab === "file") u.file = u.scelto ? (await api("?file=" + encodeURIComponent(u.scelto))).file : [];
    if (u.tab === "turni") u.turni = (await api("?settimana=" + encodeURIComponent(u.settimana))).turni;
  } catch (e) { u.errore = e.message; }
  finally { u.attesa = false; if (S === u) disegna(); }
}
function anagrafica() {
  const persone = S.persone.filter(p => p.attivo !== S.archivio), nArchivio = S.persone.filter(p => !p.attivo).length;
  return `<div class='dip-comandi'>${btn("nuovo", "+ Nuovo dipendente", "", "pri")}${(nArchivio || S.archivio) ? btn("archivio", S.archivio ? "Torna agli attivi" : `Archiviati (${nArchivio})`) : ""}</div>`
    + (!persone.length ? `<p>${S.archivio ? "Nessun dipendente archiviato." : "Nessun dipendente attivo."}</p>` : `<div class='dip-carte'>${persone.map(p => `<article class='card dip-persona'>
      <div class='dip-comandi'><h3>${esc(nome(p))}</h3><span class='pill'>${p.attivo ? "Attivo" : "Archiviato"}</span></div>
      <p>${esc([p.qualifica, p.reparto].filter(Boolean).join(" · ") || "Qualifica e reparto non indicati")}</p>
      <p class='p sm'>Paga oraria: <strong>${p.paga_centesimi == null ? "Non impostata" : euro(p.paga_centesimi) + "/h"}</strong></p>
      ${p.mansioni ? `<p class='dip-mansioni'>${esc(p.mansioni)}</p>` : ""}
      <div class='dip-comandi'>${btn("persona", "Modifica", `data-id='${escA(p.id)}'`)}${btn("apri-file", "Documenti e video", `data-id='${escA(p.id)}'`)}</div></article>`).join("")}</div>`);
}
function formPersona(p) {
  return `<form class='card dip-form' data-dip-form='persona'><h3>${p.id ? "Modifica anagrafica" : "Nuovo dipendente"}</h3>
    <div class='dip-campi'>${CAMPI.map(([k,l,max,t]) => `<label>${l}<input type='${t || "text"}' name='${k}' maxlength='${max}' value='${escA(p[k] || "")}' ${k === "nome" || k === "cognome" ? "required" : ""}></label>`).join("")}
    <label>Paga oraria (€)<input name='paga_oraria' inputmode='decimal' maxlength='8' placeholder='Es. 12,50' value='${p.paga_centesimi == null ? "" : (p.paga_centesimi / 100).toFixed(2).replace(".", ",")}'></label>
    <label>Stato<select name='attivo'><option value='true'>Attivo</option><option value='false' ${p.attivo === false ? "selected" : ""}>Archiviato</option></select></label></div>
    <label>Mansioni<textarea name='mansioni' maxlength='3000' rows='4'>${esc(p.mansioni || "")}</textarea></label>
    <div class='dip-comandi'><button class='btn pri'>Salva anagrafica</button>${btn("annulla", "Annulla")}${p.id ? btn("elimina-persona", "Elimina dipendente", "", "dip-elimina") : ""}</div></form>`;
}
function documenti() {
  if (!S.persone.length) return "<p>Crea un’anagrafica prima di allegare documenti o video.</p>";
  const opzioni = S.persone.map(p => `<option value='${escA(p.id)}' ${String(p.id) === S.scelto ? "selected" : ""}>${esc(nome(p))}${p.attivo ? "" : " (archiviato)"}</option>`).join("");
  return `<div class='dip-comandi'><label>Dipendente<select id='dip-persona'>${opzioni}</select></label>${btn("carica-file", "+ Carica file", "", "pri")}</div>`
    + (S.form?.tipo === "file" ? `<form class='card dip-form' data-dip-form='file'><h3>Carica in ${esc(nome(persona(S.scelto)))}</h3>
    <div class='dip-campi'><label>Tipo<select name='tipo'>${Object.entries(TIPI).map(([k,l]) => `<option value='${k}'>${l}</option>`).join("")}</select></label>
    <label id='dip-periodo'>Mese della busta paga<input type='month' name='periodo' required></label></div>
    <label>File<input type='file' name='file' accept='.pdf,application/pdf' required></label>
    <p class='p sm' id='dip-formato'>PDF fino a 3 MiB.</p><div class='dip-comandi'><button class='btn pri'>Carica file</button>${btn("annulla", "Annulla")}</div><div id='dip-progresso' role='status'></div></form>` : "")
    + (!S.file?.length ? "<p>Nessun documento o video caricato per questa persona.</p>" : `<ul class='dip-files'>${S.file.map(f => `<li><div><strong>${TIPI[f.tipo]}</strong>${f.periodo ? " · " + esc(f.periodo.split("-").reverse().join("/")) : ""}<div class='p sm'>${esc(f.nome)} · ${M.num(Number(f.dimensione) / BLOCCO, 2)} MiB</div></div>
      <div class='dip-comandi'><a class='btn' href='${API}?scarica=${escA(f.id)}' download>Scarica</a>${btn("elimina-file", "Rimuovi", `data-id='${escA(f.id)}'`)}</div></li>`).join("")}</ul>`);
}
function matrice() {
  const giorni = Array.from({ length: 7 }, (_, i) => gg(S.settimana, i)), turni = S.turni || [];
  const celle = new Map(), presenti = new Set();
  for (const t of turni) { const k = t.dipendente_id + "/" + t.giorno; if (!celle.has(k)) celle.set(k, []); celle.get(k).push(t); presenti.add(String(t.dipendente_id)); }
  const ps = S.persone.filter(p => p.attivo || presenti.has(String(p.id)));
  const testata = `<div class='dip-comandi'><div class='dip-comandi'>${btn("prima", "←", "aria-label='Settimana precedente'")}${btn("oggi", "Questa settimana")}${btn("dopo", "→", "aria-label='Settimana successiva'")}</div><strong id='dip-settimana'>${esc(dataIt(giorni[0]) + " – " + dataIt(giorni[6]) + " " + giorni[6].slice(0, 4))}</strong></div>`;
  return testata + (S.form?.tipo === "turno" ? formTurno() : "") + (!ps.length ? "<p>Nessun dipendente attivo da pianificare.</p>" : `<div class='dip-scroll' tabindex='0' role='region' aria-label='Matrice turni'><table class='dip-turni' aria-labelledby='dip-settimana'><thead><tr><th scope='col'>Dipendente</th>${giorni.map(d => `<th scope='col'>${esc(dataIt(d))}</th>`).join("")}<th scope='col'>Riepilogo</th></tr></thead><tbody>
    ${ps.map(p => { let pianificati = 0, effettivi = 0, minutiTariffa = 0, nonRegistrati = 0, senzaPaga = 0, registrati = 0; const td = giorni.map(d => {
      const ts = celle.get(p.id + "/" + d) || [], opt = `data-persona='${escA(p.id)}' data-giorno='${d}'`;
      return `<td>${ts.map(t => { pianificati += t.fine - t.inizio; const orario = ora(t.inizio) + "–" + ora(t.fine) + (t.fine >= 1440 ? " +1" : "");
        if (t.lavorati_min == null) nonRegistrati++;
        else { registrati++; effettivi += t.lavorati_min; if (t.lavorati_min > 0 && t.paga_centesimi == null) senzaPaga++; else minutiTariffa += t.lavorati_min * (t.paga_centesimi || 0); }
        const stato = t.lavorati_min == null ? "Ore da registrare" : t.lavorati_min === 0 ? "Non lavorato" : ore(t.lavorati_min) + " lavorate";
        return btn("mod-turno", esc(orario) + (t.reparto ? `<small>${esc(t.reparto)}</small>` : "") + `<small>${stato}</small>`, `${opt} data-id='${escA(t.id)}' aria-label='Modifica turno di ${escA(nome(p))}, ${escA(dataIt(d))}, ${orario}: ${stato}'`, "dip-turno"); }).join("")}
        ${p.attivo ? btn("nuovo-turno", "+", `${opt} aria-label='Aggiungi turno per ${escA(nome(p))}, ${escA(dataIt(d))}'`, "dip-add") : ""}</td>`;
    }).join("");
    const parziale = nonRegistrati || senzaPaga;
    const importo = registrati > senzaPaga ? euro(Math.floor((minutiTariffa + 30) / 60)) : "—";
    return `<tr><th scope='row'>${esc(nome(p))}${p.reparto ? `<small>${esc(p.reparto)}</small>` : ""}${p.attivo ? "" : "<small>Archiviato</small>"}</th>${td}<td class='dip-totali'><small>Pianificate: ${ore(pianificati)}</small><span>Lavorate: ${registrati ? ore(effettivi) : "—"}</span><strong>Paga${parziale && importo !== "—" ? " parziale" : ""}: ${importo}</strong>${nonRegistrati ? `<small>${nonRegistrati} da registrare</small>` : ""}${senzaPaga ? `<small>${senzaPaga} senza tariffa</small>` : ""}</td></tr>`;
    }).join("")}</tbody></table></div><p class='p sm'>La paga base somma solo le ore registrate per i turni che iniziano nella settimana. +1 indica fine turno il giorno seguente.</p>`);
}
function formTurno() {
  const { p, d, t } = S.form;
  return `<form class='card dip-form' data-dip-form='turno'><h3>${t ? "Modifica turno" : "Aggiungi turno"} · ${esc(nome(p))} · ${esc(dataIt(d))}</h3>
    <div class='dip-campi'><label>Inizio previsto<input type='time' name='inizio' value='${t ? ora(t.inizio) : ""}' required></label><label>Fine prevista<input type='time' name='fine' value='${t ? ora(t.fine) : ""}' required></label>
    <label>Reparto<input name='reparto' maxlength='100' value='${escA(t?.reparto || p.reparto || "")}'></label>
    <label>Ore lavorate (ore:minuti)<input name='ore_lavorate' maxlength='5' placeholder='Es. 7:30' value='${t?.lavorati_min == null ? "" : ora(t.lavorati_min)}' aria-describedby='dip-ore-nota'></label></div>
    <p class='p sm' id='dip-ore-nota'>Inserisci le ore effettive al netto delle pause, 0:00 se non lavorato, o lascia vuoto se non ancora registrate. ${t?.paga_centesimi != null ? "Tariffa del turno: " + euro(t.paga_centesimi) + "/h." : p.paga_centesimi == null ? "Paga oraria non impostata: aggiungila in anagrafica, poi salva di nuovo il turno." : "Tariffa attuale: " + euro(p.paga_centesimi) + "/h."}</p>
    <div class='dip-comandi'><button class='btn pri'>Salva turno</button>${btn("annulla", "Annulla")}${t ? btn("togli-turno", "Rimuovi turno") : ""}</div></form>`;
}
function disegna(focus) {
  const root = radice(); if (!root) return;
  const x = root.querySelector(".dip-scroll")?.scrollLeft || 0;
  root.innerHTML = `<div class='dip-comandi dip-schede' role='group' aria-label='Gestione dipendenti'>${Object.entries(SCHEDE).map(([k,t]) => btn("tab", t, `data-tab='${k}' aria-pressed='${S.tab === k}'`)).join("")}</div>
    <div id='dip-esito' role='status'>${esc(S.esito)}</div><div id='dip-errore' role='alert'>${esc(S.errore)}</div>`
    + (S.attesa ? "<p role='status'>Caricamento…</p>" : S.errore ? btn("riprova", "Riprova") : !S.persone ? "" : S.tab === "persone" ? (S.form ? formPersona(S.form.p) : anagrafica()) : S.tab === "file" ? documenti() : matrice());
  const scroll = root.querySelector(".dip-scroll"); if (scroll) scroll.scrollLeft = x;
  if (focus) root.querySelector(focus)?.focus();
}
const formSporco = () => S.form && radice()?.querySelector("form")?.dataset.sporco === "1";
const lascia = () => !S.scrive && (!formSporco() || window.confirm("Scartare le modifiche non salvate?"));
function errore(msg) { const b = radice()?.querySelector("#dip-errore"); if (b) b.textContent = msg; }
async function salva(fn, msg, aggiorna = false) {
  if (S.scrive || S.attesa) return;
  const u = S, root = radice(); u.scrive = true; errore("");
  const bloccati = [...root.querySelectorAll("button:enabled, input:enabled, textarea:enabled, select:enabled")];
  bloccati.forEach(el => { el.disabled = true; });
  try { await fn(); u.esito = msg; u.form = null; await carica(aggiorna); }
  catch (e) { errore(e.message); }
  finally { u.scrive = false; bloccati.forEach(el => { el.disabled = false; }); }
}
const inBase64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = () => no(new Error("Non riesco a leggere il file.")); r.readAsDataURL(blob); });
async function caricaFile(d) {
  const f = d.get("file"), tipo = d.get("tipo"), dipendente = S.scelto, video = tipo === "video";
  if (!f?.name || !f.size) throw new Error("Scegli un file da caricare.");
  const mime = /\.pdf$/i.test(f.name) ? "application/pdf" : /\.mp4$/i.test(f.name) ? "video/mp4" : /\.webm$/i.test(f.name) ? "video/webm" : "";
  if (video ? !mime.startsWith("video/") : mime !== "application/pdf") throw new Error("Scegli un file del formato indicato.");
  const max = video ? 32 : 3;
  if (f.size > max * BLOCCO) throw new Error("Il file supera il limite di " + max + " MiB.");
  const { id } = await api("", { azione: "file-inizia", dipendente, tipo, periodo: d.get("periodo"), nome: f.name, dimensione: f.size, mime });
  function progresso(txt) { const p = radice()?.querySelector("#dip-progresso"); if (p) p.textContent = txt; }
  try {
    for (let posizione = 0; posizione < f.size; posizione += BLOCCO) {
      const fine = Math.min(posizione + BLOCCO, f.size);
      progresso("Caricamento «" + f.name + "» · " + Math.floor(posizione / f.size * 100) + "%");
      const base64 = await inBase64(f.slice(posizione, fine));
      await api("", { azione: "file-blocco", dipendente, id, posizione, base64 });
    }
  } catch (e) {
    const r = await api("", { azione: "file-elimina", dipendente, id, soloBozza: true }).catch(() => null);
    if (!r?.completo) throw e;
  } finally { progresso(""); }
}
function aggancia(root) {
  root.addEventListener("input", e => { const f = e.target.closest("form"); if (f) f.dataset.sporco = "1"; });
  root.addEventListener("change", e => {
    const el = e.target;
    if (el.form?.dataset.dipForm) el.form.dataset.sporco = "1";
    if (el.id === "dip-persona") {
      if (!lascia()) { el.value = S.scelto; return; }
      S.scelto = el.value; S.form = null; S.esito = ""; return carica();
    }
    if (el.name === "tipo" && el.form?.dataset.dipForm === "file") {
      const periodo = el.form.elements.periodo, video = el.value === "video";
      periodo.required = el.value === "busta_paga"; periodo.closest("label").hidden = !periodo.required;
      el.form.elements.file.value = "";
      el.form.elements.file.accept = video ? ".mp4,.webm,video/mp4,video/webm" : ".pdf,application/pdf";
      root.querySelector("#dip-formato").textContent = video ? "MP4 o WebM fino a 32 MiB." : "PDF fino a 3 MiB.";
    }
  });
  root.addEventListener("submit", e => {
    const f = e.target; if (!f.dataset.dipForm) return; e.preventDefault();
    const d = new FormData(f), c = Object.fromEntries(d);
    if (f.dataset.dipForm === "persona") { const p = S.form.p;
      return salva(() => api("", { ...c, attivo: c.attivo === "true", azione: "persona", id: p.id, versione: p.versione }), "Anagrafica salvata.", true); }
    if (f.dataset.dipForm === "file") return salva(() => caricaFile(d), "File caricato.");
    const { p, d: giorno, t } = S.form;
    return salva(() => api("", { ...c, azione: "turno", dipendente: p.id, giorno, id: t?.id, versione: t?.versione }), "Turno salvato.");
  });
  root.addEventListener("click", e => {
    const b = e.target.closest("[data-dip]"); if (!b || S.scrive || S.attesa) return;
    const { dip: a, tab, id, persona: pid, giorno: d } = b.dataset;
    if (a === "tab" && tab === S.tab) return;
    if (!["togli-turno", "elimina-persona"].includes(a) && !lascia()) return;
    S.esito = "";
    if (a === "riprova") return carica(true);
    if (a === "tab" || a === "apri-file") { S.tab = tab || "file"; if (id) S.scelto = id; S.form = null; return carica(); }
    if (a === "prima" || a === "oggi" || a === "dopo") { S.settimana = a === "oggi" ? lunedi() : gg(S.settimana, a === "prima" ? -7 : 7); S.form = null; return carica(); }
    if (a === "annulla") { S.form = null; return disegna(); }
    if (a === "archivio") { S.archivio = !S.archivio; return disegna("[data-dip='archivio']"); }
    if (a === "nuovo" || a === "persona") { S.form = { tipo: "persona", p: persona(id) || {} }; return disegna("[name='nome']"); }
    if (a === "elimina-persona") {
      const p = S.form?.p;
      if (p?.id && window.confirm(`Eliminare l’anagrafica di ${nome(p)}? L’azione è irreversibile. Se ci sono documenti o turni, usa Archiviato.`))
        return salva(() => api("", { azione: "persona-elimina", id: p.id, versione: p.versione }), "Dipendente eliminato.", true);
      return;
    }
    if (a === "carica-file") { S.form = { tipo: "file" }; return disegna("[name='tipo']"); }
    if (a === "nuovo-turno" || a === "mod-turno") { S.form = { tipo: "turno", p: persona(pid), d, t: S.turni?.find(t => String(t.id) === id) }; return disegna("[name='inizio']"); }
    if (a === "elimina-file" && window.confirm("Rimuovere il file dall’archivio attivo? Le copie di backup non vengono modificate.")) return salva(() => api("", { azione: "file-elimina", id, dipendente: S.scelto }), "File rimosso dall’archivio.");
    if (a === "togli-turno" && window.confirm("Rimuovere questo turno?")) { const { p, d: giorno, t } = S.form; return salva(() => api("", { azione: "turno-elimina", id: t.id, versione: t.versione, dipendente: p.id, giorno }), "Turno rimosso."); }
  });
}
V.dipendenti = () => window.MEDUZA_SESSIONE?.livello !== 1 ? { html: "" } : { html: "<div id='dip-root'></div>", after() { aggancia(radice()); carica(); } };
window.MEDUZA_DIPENDENTI = { esci() { if (!lascia()) return false; S = vuoto(); radice()?.remove(); return true; } };
})();