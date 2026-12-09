(function () {
"use strict";
const M = window.MEDUZA, V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const S = { cerca: "", conviene: "", ordine: "delta", verso: -1, pagina: 0, raggruppa: "3", percorso: ["", "", ""] }, LIMITE = 30;
const nomi = { tuka: "Tuka", meduza: "Meduza" };
const livelli = ["Categoria", "Sottocategoria", "Gruppo"];
const mancanti = ["Non classificato", "Senza sottocategoria", "Senza gruppo"];
const collatore = new Intl.Collator("it", { numeric: true, sensitivity: "base" });
const colonne = [["nome", "Articolo", r => r.nome, 1], ["tuka", "Tuka", r => r.tuka.medio, 1], ["meduza", "Meduza", r => r.meduza.medio, 1],
  ["delta", "Differenza", r => r.delta, -1], ["percentuale", "Differenza %", r => r.percentuale, -1], ["conviene", "Costa meno a", r => nomi[r.conviene], 1]];
const percorsoTxt = p => p.map((v, i) => v || mancanti[i]).join(" › ");
const percorsi = r => {
  const presenti = [r.tuka.classe, r.meduza.classe].filter(Boolean);
  return presenti.length ? presenti : [["", "", ""]];
};
const unita = u => ({ KG: "kg", LT: "l", PZ: "pz" })[u] || u;
const prezzo = (n, u) => M.nfmt(n, 2, 4) + " € / " + unita(u);
const soldi = n => M.nfmt(n, 2, 2) + " €";
const ricerca = s => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("it").trim();
const opzione = (v, t, scelto) => `<option value='${escA(v)}'${v === scelto ? " selected" : ""}>${esc(t)}</option>`;
const codice = (p, i) => JSON.stringify(p.slice(0, i + 1));
const corrisponde = (p, fino = livelli.length) => S.percorso.slice(0, fino).every((v, i) => !v || codice(p, i) === v);

function filtriClassi(root, dati) {
  const tutti = dati.articoli.flatMap(percorsi);
  for (let i = 0; i < livelli.length; i++) {
    const lista = new Map();
    for (const p of tutti) if (corrisponde(p, i)) lista.set(codice(p, i), S.percorso[i - 1] ? p[i] || mancanti[i] : percorsoTxt(p.slice(0, i + 1)));
    if (!lista.has(S.percorso[i])) S.percorso[i] = "";
    const sel = root.querySelector(`#cl-classe-${i}`);
    sel.innerHTML = opzione("", ["Tutte le categorie", "Tutte le sottocategorie", "Tutti i gruppi"][i], S.percorso[i])
      + [...lista].sort((a, b) => collatore.compare(a[1], b[1])).map(([k, l]) => opzione(k, l, S.percorso[i])).join("");
    sel.disabled = !lista.size;
  }
}

function latoHtml(x, u) {
  const forn = x.fornitori;
  return `<strong>${esc(prezzo(x.medio, u))}</strong><small>${esc(M.nfmt(x.qty, 0, 4) + " " + unita(u))} · ${x.righe} ${x.righe === 1 ? "riga" : "righe"}</small>`
    + (forn.length === 1 ? `<small>${esc(forn[0])}</small>` : forn.length ? `<details><summary>${forn.length} fornitori</summary><ul>${forn.map(n => `<li>${esc(n)}</li>`).join("")}</ul></details>` : "");
}

function grafico(a, dal, al) {
  const lati = ["tuka", "meduza"], dataMs = d => Date.parse(d + "T00:00:00Z");
  const da = dataMs(dal), giorni = dataMs(al) - da;
  let minimo = Infinity, massimo = -Infinity;
  for (const id of lati) for (const p of a[id].serie) { minimo = Math.min(minimo, p.medio); massimo = Math.max(massimo, p.medio); }
  if (!Number.isFinite(minimo)) return "<p>Nessun prezzo da rappresentare.</p>";
  const margine = (massimo - minimo || massimo || 1) * 0.10;
  const giu = Math.max(0, minimo - margine), su = massimo + margine;
  const sx = 65, dx = 642, alto = 14, basso = 177;
  const x = d => giorni ? sx + (dx - sx) * (dataMs(d) - da) / giorni : (sx + dx) / 2;
  const y = p => basso - (basso - alto) * (p - giu) / (su - giu);
  const tacche = [0, 1, 2, 3, 4].map(i => {
    const prezzo = giu + (su - giu) * i / 4, yy = y(prezzo);
    return `<line class='cl-asse' x1='${sx}' y1='${yy}' x2='${dx}' y2='${yy}'/><text x='59' y='${yy + 4}' text-anchor='end'>${esc(M.nfmt(prezzo, 2, 4))}</text>`;
  }).join("");
  const date = giorni ? [dal, al] : [dal];
  const asseDate = date.map(d => `<text x='${x(d)}' y='200' text-anchor='${giorni ? d === dal ? "start" : "end" : "middle"}'>${esc(M.dIT(d))}</text>`).join("");
  const linee = lati.map(id => {
    const serie = a[id].serie, punti = serie.map(p => `${x(p.data)},${y(p.medio)}`).join(" ");
    return `<g class='cl-${id}'><polyline points='${punti}'/>${serie.map(p => `<circle cx='${x(p.data)}' cy='${y(p.medio)}' r='3.6'><title>${esc(nomi[id] + " · " + M.dIT(p.data) + " · " + prezzo(p.medio, a.unita))}</title></circle>`).join("")}</g>`;
  }).join("");
  return `<h3>Andamento prezzi</h3><div class='cl-legenda'><span class='cl-tuka'>Tuka</span><span class='cl-meduza'>Meduza</span><span>${esc("€ / " + unita(a.unita))}</span></div>
    <svg class='cl-grafico' viewBox='0 0 650 210' role='img' aria-label='Andamento dei prezzi medi giornalieri per Tuka e Meduza'>${tacche}${asseDate}${linee}</svg>
    <p class='p sm'>Ogni punto è la media ponderata del giorno di acquisto. Le linee collegano le osservazioni, non indicano prezzi nei giorni senza acquisti.</p>`;
}

function statistiche(a) {
  const p = n => prezzo(n, a.unita), q = n => M.nfmt(n, 0, 4) + " " + unita(a.unita), intero = n => M.num(n, 0);
  const indicatori = [["medio", "Prezzo medio ponderato", p], ["minimo", "Prezzo minimo", p], ["massimo", "Prezzo massimo", p], ["mediana", "Prezzo mediano", p],
    ["ultimo", "Media dell’ultimo giorno", p], ["qty", "Quantità acquistata", q], ["spesa", "Spesa netta dell’articolo", soldi], ["righe", "Righe di fattura", intero], ["fatture", "Fatture", intero]];
  const cella = (v, fmt) => v == null ? "—" : esc(fmt(v));
  return `<h3>Statistiche del periodo</h3><div class='tw cl-stat-scroll' role='region' aria-label='Statistiche a confronto' tabindex='0'><table class='cl-stat'><thead><tr><th scope='col'>Indicatore</th><th scope='col'>Tuka</th><th scope='col'>Meduza</th><th scope='col'>Meduza − Tuka</th></tr></thead><tbody>${indicatori.map(([k, label, fmt]) => {
    const t = k === "fatture" ? a.tuka.fatture.length : a.tuka[k], m = k === "fatture" ? a.meduza.fatture.length : a.meduza[k];
    const delta = t == null || m == null ? null : Math.round((m - t) * 10000) / 10000;
    return `<tr><th scope='row'>${label}</th><td>${cella(t, fmt)}</td><td>${cella(m, fmt)}</td><td>${delta > 0 ? "+" : ""}${cella(delta, fmt)}</td></tr>`;
  }).join("")}</tbody></table></div><p class='p sm'>Minimo, massimo e mediana sono calcolati sui prezzi unitari delle singole righe. La spesa considera solo l’articolo selezionato, non il totale delle fatture.</p>`;
}

function fattureHtml(id, a) {
  const fatture = a[id].fatture;
  const lista = fatture.length ? `<ul>${fatture.map(f => {
    const q = new URLSearchParams({ sdi: f.sdi, locale: id, evid: a.nome });
    const riferimento = esc("Fattura " + (f.numero || f.sdi));
    const documento = window.MEDUZA_SESSIONE?.livello === 1 ? `<a href='/api/fattura?${escA(q.toString())}' target='_blank' rel='noopener noreferrer'>${riferimento}</a>` : `<b>${riferimento}</b>`;
    return `<li><div>${documento} <span class='p sm'>· ${esc(M.dIT(f.data))}</span></div><div>${esc(f.fornitore || "Fornitore non indicato")}</div><strong>${esc(prezzo(f.medio, a.unita))}</strong><small>${esc(M.nfmt(f.qty, 0, 4) + " " + unita(a.unita) + " · " + soldi(f.spesa))} netti per l’articolo</small></li>`;
  }).join("")}</ul>` : "<p class='p sm'>Nessun acquisto nel periodo.</p>";
  return `<div class='cl-fatture-lato'><h4 class='cl-${id}'>${nomi[id]} · ${fatture.length}</h4>${lista}</div>`;
}

function apriDettaglio(root, dati, r, origine) {
  if (!r || root.querySelector(".cl-dettaglio[open]")) return;
  let periodo = { dal: dati.dal, al: dati.al };
  let preset = M.getCustom() ? "" : M.getPer(), richiesta;
  const dialog = document.createElement("dialog"); dialog.className = "cl-dettaglio"; dialog.setAttribute("aria-labelledby", "cl-dettaglio-titolo");
  dialog.innerHTML = `<header><div class='cl-dettaglio-testata'><div><h3 id='cl-dettaglio-titolo'>${esc(r.nome)}</h3><p id='cl-periodo-attivo' aria-live='polite'></p></div><button class='btn' type='button' data-cl-chiudi autofocus>Chiudi</button></div>
    <div class='cl-periodo perrow' role='group' aria-label='Periodo del dettaglio'>
      <div class='seg'>${M.PERIODI.filter(p => p.k !== "15").map(p => `<button type='button' data-cl-periodo='${p.k}'>${esc(p.lab)}</button>`).join("")}</div>
      <button class='cal-toggle' type='button' aria-label='Scegli le date Da/A' aria-expanded='false' aria-controls='cl-dettaglio-date' data-cl-cal>
        <svg viewBox='0 0 24 24' width='20' height='20' fill='none' stroke='currentColor' stroke-width='1.7' aria-hidden='true'><rect x='3' y='5' width='18' height='16' rx='2'/><path d='M7 3v5m10-5v5M3 10h18'/></svg>
      </button>
      <form class='cal' id='cl-dettaglio-date' hidden>
        <label class='cal-campo'>Da <input type='date' name='dal' min='2000-01-01' max='2099-12-31' required></label>
        <label class='cal-campo'>A <input type='date' name='al' min='2000-01-01' max='2099-12-31' required></label>
        <button type='submit'>Applica</button>
      </form>
    </div></header><div class='cl-dettaglio-corpo'></div>`;
  root.appendChild(dialog);
  const corpo = dialog.querySelector(".cl-dettaglio-corpo"), calendario = dialog.querySelector("form"), tastoCal = dialog.querySelector("[data-cl-cal]");
  const dalCampo = calendario.elements.namedItem("dal"), alCampo = calendario.elements.namedItem("al");
  const tasti = [...dialog.querySelectorAll("[data-cl-periodo]")];
  function mostraCal(aperto) {
    calendario.hidden = !aperto;
    tastoCal.setAttribute("aria-expanded", String(aperto));
    if (aperto) { dalCampo.value = periodo.dal; alCampo.value = periodo.al; alCampo.setCustomValidity(""); dalCampo.focus(); }
  }
  function mostraPeriodo() {
    dialog.querySelector("#cl-periodo-attivo").textContent = M.dIT(periodo.dal) + " – " + M.dIT(periodo.al) + " · " + unita(r.unita);
    for (const b of tasti) {
      const attivo = b.dataset.clPeriodo === preset;
      b.classList.toggle("on", attivo); b.setAttribute("aria-pressed", String(attivo));
    }
    tastoCal.classList.toggle("on", !preset);
  }
  function cambiaPeriodo(dal, al, k) {
    const cambiato = dal !== periodo.dal || al !== periodo.al;
    periodo = { dal, al }; preset = k; mostraPeriodo();
    if (cambiato) { dialog.scrollTop = 0; carica(); }
  }
  for (const b of tasti) b.onclick = () => {
    const k = b.dataset.clPeriodo, { from, to } = M.rangePreset(k);
    mostraCal(false); cambiaPeriodo(from, to, k);
  };
  tastoCal.onclick = () => mostraCal(calendario.hidden);
  calendario.oninput = () => alCampo.setCustomValidity("");
  calendario.onsubmit = e => {
    e.preventDefault();
    if (dalCampo.value > alCampo.value) {
      alCampo.setCustomValidity("La data finale deve essere uguale o successiva a quella iniziale.");
      alCampo.reportValidity(); return;
    }
    cambiaPeriodo(dalCampo.value, alCampo.value, ""); mostraCal(false); tastoCal.focus();
  };
  dialog.querySelector("[data-cl-chiudi]").onclick = () => dialog.close();
  dialog.addEventListener("cancel", e => { if (!calendario.hidden) { e.preventDefault(); mostraCal(false); tastoCal.focus(); } });
  dialog.addEventListener("close", () => { richiesta?.abort(); dialog.remove(); if (origine?.isConnected) origine.focus({ preventScroll: true }); }, { once: true });
  dialog.showModal();
  async function carica() {
    richiesta?.abort();
    const abort = richiesta = new AbortController(), { dal, al } = periodo;
    const attiva = () => dialog.isConnected && dialog.open && !abort.signal.aborted;
    corpo.innerHTML = "<p role='status'>Caricamento di prezzi e fatture…</p>";
    try {
      const q = new URLSearchParams({ dal, al, articolo: r.nome, unita: r.unita });
      const res = await fetch("/api/confronto_locali?" + q, { credentials: "same-origin", cache: "no-store", signal: abort.signal });
      const j = await res.json();
      if (!res.ok) throw new Error(j.errore || "Dettaglio non disponibile.");
      if (!attiva()) return;
      const a = j.articolo;
      corpo.innerHTML = a
        ? grafico(a, dal, al) + `<h3>Fatture del confronto</h3><p class='p sm'>Sono incluse solo le fatture con righe dell’articolo usate nel calcolo.${window.MEDUZA_SESSIONE?.livello === 1 ? "" : " Qui trovi i riferimenti; i documenti consultabili restano nella sezione Fatture."}</p><div class='cl-fatture'>${fattureHtml("tuka", a)}${fattureHtml("meduza", a)}</div>` + statistiche(a)
        : "<p role='status'>Nessun acquisto confrontabile per questo articolo nel periodo scelto.</p>";
    } catch (e) {
      if (!attiva()) return;
      corpo.innerHTML = `<p class='note' role='alert'>${esc(e.message)}</p><button class='btn' type='button'>Riprova</button>`;
      corpo.querySelector("button").onclick = carica;
    }
  }
  mostraPeriodo(); carica();
}

function confronti(root, dati) {
  const tutti = dati.articoli, q = ricerca(S.cerca), termini = q ? q.split(/\s+/) : [];
  const righe = tutti.filter(r => {
    if ((S.conviene && r.conviene !== S.conviene) || !percorsi(r).some(p => corrisponde(p))) return false;
    if (!termini.length) return true;
    const testo = ricerca([r.nome, ...r.tuka.fornitori, ...r.meduza.fornitori, ...percorsi(r).map(percorsoTxt)].join(" "));
    return termini.every(t => testo.includes(t));
  });
  const [, , valore] = colonne.find(([id]) => id === S.ordine);
  righe.sort((a, b) => {
    const x = valore(a), y = valore(b);
    if (x == null || y == null) { if (x !== y) return x == null ? 1 : -1; }
    else {
      const d = typeof x === "number" ? x - y : collatore.compare(x, y);
      if (d) return S.verso * d;
    }
    return collatore.compare(a.nome, b.nome) || collatore.compare(a.unita, b.unita);
  });
  const sezioni = new Map(), profondita = Number(S.raggruppa);
  for (const r of righe) {
    const p = percorsi(r).find(v => corrisponde(v)).slice(0, profondita);
    const k = JSON.stringify(p);
    if (!sezioni.has(k)) sezioni.set(k, { titolo: percorsoTxt(p), righe: [] });
    sezioni.get(k).righe.push(r);
  }
  const pagine = Math.max(1, Math.ceil(righe.length / LIMITE));
  S.pagina = Math.min(S.pagina, pagine - 1);
  const inizio = S.pagina * LIMITE, fine = inizio + LIMITE;
  let offset = 0;
  const tabella = [...sezioni.values()].map(s => {
    const prima = offset; offset += s.righe.length;
    if (offset <= inizio || prima >= fine) return "";
    const gruppo = profondita ? `<tr class='cl-gruppo'><th colspan='${colonne.length}' scope='rowgroup'>${esc(s.titolo)} <small>${s.righe.length} ${s.righe.length === 1 ? "confronto" : "confronti"}</small></th></tr>` : "";
    return `<tbody>${gruppo}${s.righe.slice(Math.max(0, inizio - prima), fine - prima).map(r => {
      const t = r.tuka.classe, m = r.meduza.classe, diverso = t && m && JSON.stringify(t) !== JSON.stringify(m);
      const nota = diverso ? `<small>Tuka: ${esc(percorsoTxt(t))}</small><small>Meduza: ${esc(percorsoTxt(m))}</small>`
        : `<small>${esc(percorsoTxt(t || m || [""]))}</small>`;
      return `<tr data-cl-articolo data-cl-nome='${escA(r.nome)}' data-cl-unita='${escA(r.unita)}'><th scope='row'><button type='button' class='cl-articolo' aria-haspopup='dialog'>${esc(r.nome)}</button>${nota}</th><td>${latoHtml(r.tuka, r.unita)}</td><td>${latoHtml(r.meduza, r.unita)}</td><td><strong>${esc(prezzo(r.delta, r.unita))}</strong></td><td>${r.percentuale == null ? "—" : esc(M.nfmt(r.percentuale, 0, 2)) + "%"}</td><td><b>${nomi[r.conviene]}</b></td></tr>`;
    }).join("")}</tbody>`;
  }).join("");
  root.querySelector("#cl-risultati").innerHTML = `<p class='p sm' role='status'>${righe.length} di ${tutti.length} confronti</p>`
    + (righe.length ? `<div class='tw cl-scroll' role='region' aria-label='Confronto prezzi per articolo' tabindex='0'><table class='cl-tabella'><thead><tr>${colonne.map(([id, l]) => {
      const attiva = id === S.ordine;
      return `<th scope='col'${attiva ? ` aria-sort='${S.verso === 1 ? "ascending" : "descending"}'` : ""}><button type='button' data-cl-ordina='${id}'>${l} <span aria-hidden='true'>${attiva ? S.verso === 1 ? "↑" : "↓" : "↕"}</span></button></th>`;
    }).join("")}</tr></thead>${tabella}</table></div>` : `<p>${tutti.length ? "Nessun articolo corrisponde ai filtri." : "Nessun prezzo diverso per gli articoli abbinati nel periodo."}</p>`)
    + (pagine > 1 ? `<div class='cl-pagine'><button type='button' class='btn' data-cl-pagina='-1'${S.pagina === 0 ? " disabled" : ""}>Precedente</button><span tabindex='-1' data-cl-numero>Pagina ${S.pagina + 1} di ${pagine}</span><button type='button' class='btn' data-cl-pagina='1'${S.pagina === pagine - 1 ? " disabled" : ""}>Successiva</button></div>` : "");
}

function presenta(root, dati) {
  const nTuka = dati.articoli.filter(r => r.conviene === "tuka").length;
  const carta = (titolo, n) => `<div class='card'><div class='lab'>${titolo}</div><strong>${n}</strong></div>`;
  root.innerHTML = `<div class='cl-riepilogo'>${carta("Confronti con prezzi diversi", dati.articoli.length)}${carta("Costa meno a Tuka", nTuka)}${carta("Costa meno a Meduza", dati.articoli.length - nTuka)}</div>
    <details class='cl-metodo'><summary>Come sono confrontati i prezzi</summary><p>Stessa descrizione in fattura (ignorando maiuscole e spazi) e stessa unità di misura, nello stesso intervallo per entrambi i locali. I fornitori possono essere diversi. Convertiamo solo unità equivalenti, ad esempio grammi in kg; non convertiamo confezioni in pezzi o peso.</p>
    <p>Il prezzo medio è il totale netto delle righe diviso per la quantità acquistata. Non contano omaggi, note di credito o righe escluse. La differenza percentuale è calcolata sul prezzo più basso.</p>
    <p>${dati.uguali} confronti allo stesso prezzo non mostrati · ${dati.ambigui} abbinamenti scartati per codici diversi dello stesso fornitore. Descrizioni diverse non vengono abbinate.</p></details>
    <div class='cl-filtri'><label>Cerca articolo, fornitore o categoria <input type='search' id='cl-cerca' value='${escA(S.cerca)}'></label>
    <label>Costa meno a <select id='cl-locale'>${opzione("", "Entrambi", S.conviene)}${opzione("tuka", "Tuka", S.conviene)}${opzione("meduza", "Meduza", S.conviene)}</select></label>
    <label>Raggruppa per <select id='cl-raggruppa'>${opzione("0", "Nessun raggruppamento", S.raggruppa)}${livelli.map((l, i) => opzione(String(i + 1), l, S.raggruppa)).join("")}</select></label></div>
    <div class='cl-filtri cl-classi'>${livelli.map((l, i) => `<label>${l}<select id='cl-classe-${i}'></select></label>`).join("")}</div>
    <p class='p sm'>Clicca una riga per vedere grafico, fatture e statistiche. Clicca sulle intestazioni per ordinare. Con il raggruppamento, l’ordine vale dentro ogni sezione. Se la classificazione prevalente differisce tra i locali, vedi entrambi i percorsi.</p>
    <div id='cl-risultati'></div>`;
  const aggiorna = () => { S.pagina = 0; confronti(root, dati); };
  root.querySelector("#cl-cerca").oninput = e => { S.cerca = e.target.value; aggiorna(); };
  root.querySelector("#cl-locale").onchange = e => { S.conviene = e.target.value; aggiorna(); };
  root.querySelector("#cl-raggruppa").onchange = e => { S.raggruppa = e.target.value; aggiorna(); };
  livelli.forEach((_, i) => { root.querySelector(`#cl-classe-${i}`).onchange = e => {
    S.percorso[i] = e.target.value; S.percorso.fill("", i + 1); filtriClassi(root, dati); aggiorna();
  }; });
  root.onclick = e => {
    const riga = e.target.closest("tr[data-cl-articolo]");
    if (riga && !e.target.closest("details, a, input, select")) {
      const { clNome, clUnita } = riga.dataset;
      return apriDettaglio(root, dati, dati.articoli.find(a => a.nome === clNome && a.unita === clUnita), riga.querySelector(".cl-articolo"));
    }
    const ord = e.target.closest("button[data-cl-ordina]");
    if (ord) {
      const id = ord.dataset.clOrdina, c = colonne.find(([k]) => k === id);
      S.verso = S.ordine === id ? -S.verso : c[3]; S.ordine = id;
      const scroll = root.querySelector(".cl-scroll").scrollLeft;
      aggiorna(); root.querySelector(".cl-scroll").scrollLeft = scroll;
      root.querySelector(`[data-cl-ordina='${id}']`)?.focus({ preventScroll: true }); return;
    }
    const b = e.target.closest("button[data-cl-pagina]"); if (!b || b.disabled) return;
    S.pagina += Number(b.dataset.clPagina); confronti(root, dati);
    root.querySelector("[data-cl-numero]")?.focus();
  };
  filtriClassi(root, dati);
  confronti(root, dati);
}

V.confronto_locali = () => {
  const { from: dal, to: al } = M.range(0);
  return { html: `<p class='p'>Periodo comune: <b>${esc(M.dIT(dal))} – ${esc(M.dIT(al))}</b></p><div id='cl-root'><p role='status'>Caricamento del confronto…</p></div>`, after() {
    const root = document.getElementById("cl-root"), q = new URLSearchParams({ dal, al });
    if (!root) return;
    const attivo = () => root.isConnected && root.closest("section")?.classList.contains("on");
    async function carica() {
      root.innerHTML = "<p role='status'>Caricamento del confronto…</p>";
      try {
        const r = await fetch("/api/confronto_locali?" + q, { credentials: "same-origin", cache: "no-store" });
        const j = await r.json();
        if (!r.ok) throw new Error(j.errore || "Confronto non disponibile.");
        if (attivo()) presenta(root, j);
      } catch (e) {
        if (!attivo()) return;
        root.innerHTML = `<p class='note' role='alert'>${esc(e.message)}</p><button type='button' class='btn'>Riprova</button>`;
        root.querySelector("button").onclick = carica;
      }
    }
    S.pagina = 0;
    carica();
  } };
};
})();