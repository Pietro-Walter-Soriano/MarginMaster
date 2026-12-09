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
      return `<tr data-cl-articolo><th scope='row'>${esc(r.nome)}${nota}</th><td>${latoHtml(r.tuka, r.unita)}</td><td>${latoHtml(r.meduza, r.unita)}</td><td><strong>${esc(prezzo(r.delta, r.unita))}</strong></td><td>${r.percentuale == null ? "—" : esc(M.nfmt(r.percentuale, 0, 2)) + "%"}</td><td><b>${nomi[r.conviene]}</b></td></tr>`;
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
    <p class='p sm'>Clicca sulle intestazioni per ordinare. Con il raggruppamento, l’ordine vale dentro ogni sezione. I filtri cercano nella classificazione più frequente per ciascun locale; se i percorsi differiscono, li vedi entrambi.</p>
    <div id='cl-risultati'></div>`;
  const aggiorna = () => { S.pagina = 0; confronti(root, dati); };
  root.querySelector("#cl-cerca").oninput = e => { S.cerca = e.target.value; aggiorna(); };
  root.querySelector("#cl-locale").onchange = e => { S.conviene = e.target.value; aggiorna(); };
  root.querySelector("#cl-raggruppa").onchange = e => { S.raggruppa = e.target.value; aggiorna(); };
  livelli.forEach((_, i) => { root.querySelector(`#cl-classe-${i}`).onchange = e => {
    S.percorso[i] = e.target.value; S.percorso.fill("", i + 1); filtriClassi(root, dati); aggiorna();
  }; });
  root.onclick = e => {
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