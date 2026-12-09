(function () {
"use strict";
const M = window.MEDUZA, V = window.VIEWS = window.VIEWS || {};
const { esc, escA } = M;
const S = { cerca: "", conviene: "", ordine: "delta", pagina: 0 }, LIMITE = 30;
const nomi = { tuka: "Tuka", meduza: "Meduza" };
const unita = u => ({ KG: "kg", LT: "l", PZ: "pz" })[u] || u;
const prezzo = (n, u) => M.nfmt(n, 2, 4) + " € / " + unita(u);
const ricerca = s => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("it").trim();
const opzione = (v, t, scelto) => `<option value='${v}'${v === scelto ? " selected" : ""}>${t}</option>`;

function latoHtml(x, u) {
  const forn = x.fornitori;
  return `<strong>${esc(prezzo(x.medio, u))}</strong><small>${esc(M.nfmt(x.qty, 0, 4) + " " + unita(u))} · ${x.righe} ${x.righe === 1 ? "riga" : "righe"}</small>`
    + (forn.length === 1 ? `<small>${esc(forn[0])}</small>` : forn.length ? `<details><summary>${forn.length} fornitori</summary><ul>${forn.map(n => `<li>${esc(n)}</li>`).join("")}</ul></details>` : "");
}

function confronti(root, dati) {
  const tutti = dati.articoli, q = ricerca(S.cerca), termini = q ? q.split(/\s+/) : [];
  const righe = tutti.filter(r => (!S.conviene || r.conviene === S.conviene) && (!termini.length || (() => {
    const testo = ricerca([r.nome, ...r.tuka.fornitori, ...r.meduza.fornitori].join(" "));
    return termini.every(t => testo.includes(t));
  })()));
  const perNome = (a, b) => a.nome.localeCompare(b.nome, "it") || a.unita.localeCompare(b.unita, "it");
  righe.sort((a, b) => (S.ordine === "nome" ? 0 : S.ordine === "percentuale" ? (b.percentuale ?? -1) - (a.percentuale ?? -1) : b.delta - a.delta) || perNome(a, b));
  const pagine = Math.max(1, Math.ceil(righe.length / LIMITE));
  S.pagina = Math.min(S.pagina, pagine - 1);
  root.querySelector("#cl-risultati").innerHTML = `<p class='p sm' role='status'>${righe.length} di ${tutti.length} confronti</p>`
    + (righe.length ? `<div class='tw cl-scroll' role='region' aria-label='Confronto prezzi per articolo' tabindex='0'><table class='cl-tabella'><thead><tr>${["Articolo", "Tuka", "Meduza", "Differenza", "Costa meno a"].map(l => `<th scope='col'>${l}</th>`).join("")}</tr></thead><tbody>`
      + righe.slice(S.pagina * LIMITE, (S.pagina + 1) * LIMITE).map(r => `<tr><th scope='row'>${esc(r.nome)}</th><td>${latoHtml(r.tuka, r.unita)}</td><td>${latoHtml(r.meduza, r.unita)}</td><td><strong>${esc(prezzo(r.delta, r.unita))}</strong>${r.percentuale == null ? "" : `<small>${esc(M.nfmt(r.percentuale, 0, 2))}%</small>`}</td><td><b>${nomi[r.conviene]}</b></td></tr>`).join("")
      + "</tbody></table></div>" : `<p>${tutti.length ? "Nessun articolo corrisponde ai filtri." : "Nessun prezzo diverso per gli articoli abbinati nel periodo."}</p>`)
    + (pagine > 1 ? `<div class='cl-pagine'><button type='button' class='btn' data-cl-pagina='-1'${S.pagina === 0 ? " disabled" : ""}>Precedente</button><span tabindex='-1' data-cl-numero>Pagina ${S.pagina + 1} di ${pagine}</span><button type='button' class='btn' data-cl-pagina='1'${S.pagina === pagine - 1 ? " disabled" : ""}>Successiva</button></div>` : "");
}

function presenta(root, dati) {
  const nTuka = dati.articoli.filter(r => r.conviene === "tuka").length;
  const carta = (titolo, n) => `<div class='card'><div class='lab'>${titolo}</div><strong>${n}</strong></div>`;
  root.innerHTML = `<div class='cl-riepilogo'>${carta("Confronti con prezzi diversi", dati.articoli.length)}${carta("Costa meno a Tuka", nTuka)}${carta("Costa meno a Meduza", dati.articoli.length - nTuka)}</div>
    <details class='cl-metodo'><summary>Come sono confrontati i prezzi</summary><p>Stessa descrizione in fattura (ignorando maiuscole e spazi) e stessa unità di misura, nello stesso intervallo per entrambi i locali. I fornitori possono essere diversi. Convertiamo solo unità equivalenti, ad esempio grammi in kg; non convertiamo confezioni in pezzi o peso.</p>
    <p>Il prezzo medio è il totale netto delle righe diviso per la quantità acquistata. Non contano omaggi, note di credito o righe escluse. La differenza percentuale è calcolata sul prezzo più basso.</p>
    <p>${dati.uguali} confronti allo stesso prezzo non mostrati · ${dati.ambigui} abbinamenti scartati per codici diversi dello stesso fornitore. Descrizioni diverse non vengono abbinate.</p></details>
    <div class='cl-filtri'><label>Cerca articolo o fornitore <input type='search' id='cl-cerca' value='${escA(S.cerca)}'></label>
    <label>Costa meno a <select id='cl-locale'>${opzione("", "Entrambi", S.conviene)}${opzione("tuka", "Tuka", S.conviene)}${opzione("meduza", "Meduza", S.conviene)}</select></label>
    <label>Ordina per <select id='cl-ordine'>${opzione("delta", "Differenza per unità", S.ordine)}${opzione("percentuale", "Differenza percentuale", S.ordine)}${opzione("nome", "Nome articolo", S.ordine)}</select></label></div>
    <div id='cl-risultati'></div>`;
  const aggiorna = () => { S.pagina = 0; confronti(root, dati); };
  root.querySelector("#cl-cerca").oninput = e => { S.cerca = e.target.value; aggiorna(); };
  root.querySelector("#cl-locale").onchange = e => { S.conviene = e.target.value; aggiorna(); };
  root.querySelector("#cl-ordine").onchange = e => { S.ordine = e.target.value; aggiorna(); };
  root.onclick = e => {
    const b = e.target.closest("button[data-cl-pagina]"); if (!b || b.disabled) return;
    S.pagina += Number(b.dataset.clPagina); confronti(root, dati);
    root.querySelector("[data-cl-numero]")?.focus();
  };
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